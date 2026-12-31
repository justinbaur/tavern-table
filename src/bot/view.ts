// The AI player's view of the game: a compact text briefing built from the
// structured state, with short handles (H3, B12…) standing in for card ids.
// Pure and deterministic, so it can be unit-tested for leaks: it shows only
// what the bot's own seat may see (no other hands, no library contents, no
// face-down cards it doesn't control).

import { ptBonus } from '../game/counters';
import { cardName } from '../game/reducer';
import { outLabel } from '../game/status';
import { STEP_LABELS, type CardDef, type CardFace, type CardId, type CardInstance, type GameState, type PlayerId } from '../game/types';

/**
 * Card numbers that stay the same for a whole bot run, so H3 played from hand
 * is B3 on the battlefield. The letter only says where the card is now.
 */
export interface HandleBook {
  num: Map<CardId, number>;
  next: number;
}

export const newBook = (): HandleBook => ({ num: new Map(), next: 0 });

export interface BotView {
  text: string;
  /** Card number → card id, for every card shown in this briefing. */
  handles: Map<number, CardId>;
  /** Player handle ("P1"…) → player id. */
  players: Map<string, PlayerId>;
}

/** How many of the newest log lines the briefing includes. */
export const LOG_LINES = 15;

/** Whether `viewer` may see this card's face. Mirrors canSee in ui/ops.ts. */
export function botCanSee(c: CardInstance, viewer: PlayerId): boolean {
  if (c.zone === 'library') return false;
  if (c.zone === 'hand') return c.owner === viewer;
  if (c.faceDown) return c.controller === viewer || c.owner === viewer;
  return true;
}

export function frontFace(def: CardDef, transformed = false): CardFace {
  return (transformed && def.faces[1]) || def.faces[0] || { name: def.name, typeLine: def.typeLine };
}

/** Every face's text, for cards like MDFCs and adventures. */
function oracle(def: CardDef): string {
  return def.faces.map((f) => f.oracleText ?? '').join('\n');
}

export const isLand = (def: CardDef) => /\bLand\b/.test(def.faces[0]?.typeLine ?? def.typeLine);
export const isInstantSpeed = (def: CardDef) =>
  def.faces.some((f) => /\bInstant\b/.test(f.typeLine) || /\bFlash\b/.test(f.oracleText ?? ''));
/** Has an activated ability, roughly: "{T}:" or a mana cost followed by a colon. */
export const hasActivated = (def: CardDef) => /\{[^}]+\}[^.:\n"]{0,40}:/.test(oracle(def)) && !/^\s*\(\{T\}: Add/.test(oracle(def));

const BASIC_COLORS: [RegExp, string][] = [
  [/\bPlains\b/, 'W'],
  [/\bIsland\b/, 'U'],
  [/\bSwamp\b/, 'B'],
  [/\bMountain\b/, 'R'],
  [/\bForest\b/, 'G'],
];

/** The colours a land can make, roughly, from its basic types and "Add {X}" text. */
export function landColors(def: CardDef): string[] {
  const out = new Set<string>();
  const face = def.faces[0];
  const type = face?.typeLine ?? def.typeLine;
  for (const [re, c] of BASIC_COLORS) if (re.test(type)) out.add(c);
  const text = face?.oracleText ?? '';
  for (const m of text.matchAll(/Add ([^.]*)/g)) {
    for (const sym of m[1].matchAll(/\{([WUBRGC])\}/g)) out.add(sym[1]);
    if (/any colou?r/.test(m[1])) ['W', 'U', 'B', 'R', 'G'].forEach((c) => out.add(c));
  }
  return [...out];
}

/** Current P/T with counters (or loyalty), or null for other cards. */
export function ptLabel(def: CardDef, c: CardInstance): string | null {
  const f = frontFace(def, c.transformed);
  if (f.power === undefined || f.toughness === undefined) return f.loyalty !== undefined ? `loyalty ${f.loyalty}` : null;
  const b = ptBonus(c.counters);
  const add = (v: string, n: number) => (/^\d+$/.test(v) ? String(Number(v) + n) : n ? `${v}${n > 0 ? '+' : ''}${n}` : v);
  return `${add(f.power, b.p)}/${add(f.toughness, b.t)}`;
}

function cardStatus(s: GameState, c: CardInstance): string {
  const bits: string[] = [];
  const def = s.defs[c.defId];
  if (def && c.zone === 'battlefield') {
    const pt = ptLabel(def, c);
    if (pt) bits.push(pt);
  }
  if (c.tapped) bits.push('tapped');
  if (c.sick) bits.push('summoning sick');
  if (c.isToken) bits.push('token');
  for (const [k, n] of Object.entries(c.counters)) if (n) bits.push(`${k} counter${n === 1 ? '' : 's'} ×${n}`);
  if (c.abilities?.length) bits.push(c.abilities.join(', '));
  return bits.length ? ` (${bits.join(', ')})` : '';
}

function glossLine(def: CardDef): string {
  const faces = def.faces.length ? def.faces : [{ name: def.name, typeLine: def.typeLine } as CardFace];
  return faces
    .map((f) => {
      const pt = f.power !== undefined ? ` ${f.power}/${f.toughness}` : f.loyalty !== undefined ? ` [loyalty ${f.loyalty}]` : '';
      const text = (f.oracleText ?? '').replace(/\s*\n\s*/g, ' / ');
      return `${f.name}${f.manaCost ? ` ${f.manaCost}` : ''} — ${f.typeLine}${pt}${text ? `. ${text}` : ''}`;
    })
    .join(' // ');
}

/**
 * Build the briefing for bot `me`. Pass the same `book` for every briefing in
 * one run so card numbers don't change under the model.
 */
export function buildView(s: GameState, me: PlayerId, opts: { logLines?: number; book?: HandleBook } = {}): BotView {
  const book = opts.book ?? newBook();
  const handles = new Map<number, CardId>();
  const players = new Map<string, PlayerId>();
  const glossary = new Map<string, CardDef>();
  const handle = (prefix: string, c: CardInstance) => {
    let k = book.num.get(c.id);
    if (k === undefined) book.num.set(c.id, (k = ++book.next));
    handles.set(k, c.id);
    return `${prefix}${k}`;
  };
  const named = (prefix: string, c: CardInstance): string => {
    const def = s.defs[c.defId];
    if (!botCanSee(c, me) || !def) return `${handle(prefix, c)} face-down card`;
    if (!def.isToken || def.faces[0]?.oracleText) glossary.set(def.id, def);
    return `${handle(prefix, c)} ${cardName(s, c)}${c.faceDown ? ' (face down)' : ''}${cardStatus(s, c)}`;
  };

  const out: string[] = [];
  const meP = s.players[me];
  const pname = (id: PlayerId | null) => (id && s.players[id]?.name) || 'nobody';
  const activeIsMe = s.turn.active === me;

  out.push(`== Game ==`);
  if (s.phase === 'playing') {
    out.push(
      `Turn ${s.turn.number}. It is ${activeIsMe ? 'YOUR' : `${pname(s.turn.active)}'s`} turn, ${STEP_LABELS[s.turn.step]} step.`,
    );
  } else out.push(`Phase: ${s.phase}.`);

  out.push('', '== Players ==');
  s.order.forEach((pid, i) => {
    const p = s.players[pid];
    const h = `P${i + 1}`;
    players.set(h, pid);
    const extra: string[] = [];
    for (const [k, v] of Object.entries(p.counters)) if (v) extra.push(`${k} ${v}`);
    for (const [src, v] of Object.entries(p.cmdDamage)) if (v) extra.push(`${v} commander damage from ${pname(src)}`);
    const out_ = outLabel(p);
    if (out_) extra.push(`OUT: ${out_}`);
    out.push(
      `${h} ${p.name}${pid === me ? ' (YOU)' : ''}${p.bot && pid !== me ? ' (AI)' : ''}: life ${p.life}, hand ${p.zones.hand.length}, library ${p.zones.library.length}${extra.length ? `, ${extra.join(', ')}` : ''}`,
    );
  });

  for (const pid of s.order) {
    const p = s.players[pid];
    const mine = pid === me;
    out.push('', `== ${mine ? 'Your' : `${p.name}'s`} board ==`);
    const bf = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === pid);
    const lands = bf.filter((c) => c.faceDown === false && s.defs[c.defId] && isLand(s.defs[c.defId]));
    const others = bf.filter((c) => !lands.includes(c));
    out.push(`Battlefield: ${others.length ? '' : 'nothing besides lands'}`);
    for (const c of others) out.push(`  ${named('B', c)}`);
    if (lands.length) out.push(`Lands: ${lands.map((c) => named('B', c)).join('; ')}`);
    const pileLine = (label: string, ids: CardId[], prefix: string, show = 4) => {
      if (!ids.length) return;
      // the top (most recent) cards are last
      const top = ids.slice(-show).reverse().map((id) => named(prefix, s.cards[id]));
      out.push(`${label} (${ids.length}): ${top.join('; ')}${ids.length > show ? '; …' : ''}`);
    };
    pileLine('Command zone', p.zones.command, 'C', 4);
    pileLine('Graveyard, newest first', p.zones.graveyard, 'G', mine ? 8 : 4);
    pileLine('Exile, newest first', p.zones.exile, 'E', 4);
  }

  if (meP) {
    out.push('', '== Your hand ==');
    if (!meP.zones.hand.length) out.push('(empty)');
    for (const id of meP.zones.hand) out.push(`  ${named('H', s.cards[id])}`);
    const lands = s.battlefield
      .map((id) => s.cards[id])
      .filter((c) => c && c.controller === me && !c.tapped && !c.faceDown && s.defs[c.defId] && isLand(s.defs[c.defId]));
    const colors = new Map<string, number>();
    for (const c of lands) for (const col of landColors(s.defs[c.defId])) colors.set(col, (colors.get(col) ?? 0) + 1);
    out.push(
      `Untapped lands: ${lands.length}${colors.size ? ` (can make ${[...colors].map(([c, k]) => `${c}×${k}`).join(' ')})` : ''}`,
    );
  }

  if (glossary.size) {
    out.push('', '== Card reference ==');
    for (const def of [...glossary.values()].sort((a, b) => a.name.localeCompare(b.name))) out.push(`- ${glossLine(def)}`);
  }

  const lines = opts.logLines ?? LOG_LINES;
  // spectators aren't in the game: what they say shouldn't sway it
  const log = s.log.filter((e) => e.from === undefined).slice(-lines);
  if (log.length) {
    out.push('', '== Recent table log (oldest first) ==');
    for (const e of log) {
      const who = e.actor ? pname(e.actor) : '';
      out.push(e.kind === 'chat' ? `${e.by ?? who} says: "${e.text}"` : `· ${e.text}`);
    }
  }

  return { text: out.join('\n'), handles, players };
}
