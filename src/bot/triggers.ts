// "When this creature dies…" and "Whenever another creature you control dies…":
// which of an AI player's cards trigger when creatures die. Nobody announces
// deaths at the table, so they are read from what changed on the board.

import { isCommander } from '../game/keywords';
import type { CardDef, CardFace, CardId, CardInstance, GameState, LogEntry, PlayerId } from '../game/types';
import { frontFace } from './view';

/** An ability waiting to be carried out. */
export interface Trigger {
  bot: PlayerId;
  /** The card it belongs to (maybe dead itself, or a token that no longer exists). */
  card: CardId;
  name: string;
  /** What to do, without the "When … dies," in front. */
  effect: string;
  /** How often it triggered at once. */
  times: number;
  /** "This ability triggers only once each turn." */
  once: boolean;
  /** The game's `seq` when it happened, so an undo can drop it. */
  seq: number;
}

/** One thing that can die for a trigger: what it must be, and whose. */
interface Dying {
  self: boolean;
  other: boolean;
  /** Each alternative is a list of words that must all fit ("nontoken", "Elf", "creature"). */
  kinds: string[][];
  whose: 'any' | 'mine' | 'theirs';
}

export interface DeathTrigger {
  dying: Dying[];
  effect: string;
  /** "Whenever one or more creatures die": once however many there were. */
  together: boolean;
  once: boolean;
}

const strip = (l: string) => l.replace(/\([^)]*\)/g, '').trim();

/** The line with the card's own name ("Elenda", "Kokusho") replaced by "this creature". */
function bySelf(face: CardFace, line: string): string {
  const names = [face.name, face.name.split(/,| the | of /)[0]].filter((n) => n.length > 2);
  return names.reduce((l, n) => l.replace(new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'gu'), '$1this creature'), line);
}

/** Read a death trigger, or null when the line is something else or names a condition we can't check. */
export function deathTrigger(face: CardFace, raw: string): DeathTrigger | null {
  const line = strip(raw);
  const afterlife = /^afterlife (\d+)$/i.exec(line);
  const self: Dying = { self: true, other: false, kinds: [], whose: 'any' };
  if (afterlife) return { dying: [self], effect: `Create ${afterlife[1]} 1/1 white and black Spirit creature tokens with flying.`, together: false, once: false };

  const m = /^(?:[A-Z][\w' ]+ — )?when(?:ever)? ([^,]+?) (?:dies|die|(?:is|are) put into a graveyard from the battlefield), (.+)$/i.exec(bySelf(face, line));
  if (!m) return null;
  const subject = m[1].replace(/ enters or$/i, '');
  if (/\b(with|dealt|enchanted|equipped|named|blocking|attacking|enters)\b/i.test(subject)) return null;
  const parts = subject.split(/ or (?=(?:another|an?|one or more) )/i);
  const whose: Dying['whose'] = / you control$/i.test(subject) ? 'mine' : / (an opponent controls|your opponents control|you don't control)$/i.test(subject) ? 'theirs' : 'any';
  const dying: Dying[] = [];
  let together = false;
  for (const part of parts) {
    if (/^this (creature|permanent|artifact|enchantment|token)$/i.test(part)) {
      dying.push(self);
      continue;
    }
    const p = /^(another|an?|one or more)( other)? (.+?)(?: (?:you control|an opponent controls|your opponents control|you don't control))?$/i.exec(part);
    if (!p) return null;
    if (/^one/i.test(p[1])) together = true;
    dying.push({ self: false, other: !!p[2] || /^another$/i.test(p[1]), kinds: p[3].split(/ or /i).map((k) => k.split(/\s+/)), whose });
  }
  const once = /\btriggers only once each turn\b/i.test(m[2]);
  return { dying, effect: m[2].replace(/\s*This ability triggers only once each turn\./i, ''), together, once };
}

const typeOf = (s: GameState, c: CardInstance) => (c.faceDown || !s.defs[c.defId] ? 'Creature' : frontFace(s.defs[c.defId], c.transformed).typeLine);

function fits(s: GameState, d: Dying, watcher: CardInstance, dead: CardInstance): boolean {
  if (d.self) return dead.id === watcher.id;
  if (d.other && dead.id === watcher.id) return false;
  if (d.whose !== 'any' && (dead.controller === watcher.controller) !== (d.whose === 'mine')) return false;
  const type = typeOf(s, dead);
  const is = (w: string) => new RegExp(`\\b${w.replace(/s$/i, '')}s?\\b`, 'i').test(type);
  return d.kinds.some((words) =>
    words.every((w) => (/^nontoken$/i.test(w) ? !dead.isToken : /^tokens?$/i.test(w) ? dead.isToken : /^non-?/i.test(w) ? !is(w.replace(/^non-?/i, '')) : is(w))),
  );
}

/** Creatures and planeswalkers that went from the battlefield to a graveyard between two states. */
export function deaths(prev: GameState, now: GameState, fresh: LogEntry[]): CardInstance[] {
  // a token is deleted wherever it goes, so the log says where that was
  const buried = fresh.some((e) => e.tokensTo === 'graveyard');
  return prev.battlefield
    .map((id) => prev.cards[id])
    .filter((c) => {
      if (!c || !/\b(Creature|Planeswalker)\b/.test(typeOf(prev, c))) return false;
      const after = now.cards[c.id];
      if (!after) return c.isToken && buried;
      // a commander's owner puts it straight in the command zone
      return after.zone === 'graveyard' || (after.zone === 'command' && isCommander(prev, c));
    });
}

const linesOf = (def: CardDef, c: CardInstance) => (frontFace(def, c.transformed).oracleText ?? '').split('\n');

/** The abilities of `bot`'s cards that these deaths set off. Cards that died together see each other. */
export function deathTriggers(prev: GameState, bot: PlayerId, dead: CardInstance[], seq: number): Trigger[] {
  const out: Trigger[] = [];
  if (!dead.length) return out;
  for (const id of prev.battlefield) {
    const c = prev.cards[id];
    const def = c && prev.defs[c.defId];
    if (!def || c.controller !== bot || c.faceDown) continue;
    const face = frontFace(def, c.transformed);
    for (const line of linesOf(def, c)) {
      const t = deathTrigger(face, line);
      if (!t) continue;
      const n = dead.filter((x) => t.dying.some((d) => fits(prev, d, c, x))).length;
      if (n) out.push({ bot, card: id, name: face.name, effect: t.effect, times: t.together || t.once ? 1 : n, once: t.once, seq });
    }
  }
  return out;
}
