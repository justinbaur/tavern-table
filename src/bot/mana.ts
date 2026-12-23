// Rough mana maths for the AI player: read a mana cost and pick sources to pay
// it. Sources are the bot's untapped lands plus artifacts and creatures with a
// plain "{T}: Add …" ability (Sol Ring, Llanowar Elves, Arcane Signet). Mana
// abilities with any other cost (Signets' "{1}, {T}") are left out, X counts as
// 0, hybrid takes either colour and Phyrexian takes its colour. Good enough for
// a casual opponent; a model that paid some other way can say it already paid.

import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { frontFace, isLand, landColors } from './view';

export interface Cost {
  generic: number;
  /** One entry per coloured symbol: the colours that can pay it. */
  pips: string[][];
}

export function parseCost(cost: string | undefined): Cost {
  const out: Cost = { generic: 0, pips: [] };
  for (const m of (cost ?? '').matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1].toUpperCase();
    if (/^\d+$/.test(sym)) out.generic += Number(sym);
    else if (/^[WUBRGC]$/.test(sym)) out.pips.push([sym]);
    else if (sym === 'S') out.generic += 1;
    else if (sym.includes('/')) {
      // hybrid {G/W}, Phyrexian {G/P}, twobrid {2/W}
      const colors = sym.split('/').filter((x) => /^[WUBRGC]$/.test(x));
      if (colors.length) out.pips.push(colors);
      else out.generic += 1;
    }
    // X, Y, Z: zero
  }
  return out;
}

export const costValue = (c: Cost) => c.generic + c.pips.length;

export interface ManaSource {
  id: CardId;
  /** The colours each mana from it can be (one of them per mana). */
  colors: string[];
  /** Mana it makes per tap (Sol Ring: 2). */
  amount: number;
}

const ALL = ['W', 'U', 'B', 'R', 'G'];
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/**
 * What a "{T}: Add …" ability makes, from oracle text. Only abilities whose
 * whole cost is {T}. Returns null when the card has none.
 */
export function tapManaAbility(text: string | undefined): { colors: string[]; amount: number } | null {
  if (!text) return null;
  let best: { colors: string[]; amount: number } | null = null;
  for (const line of text.split('\n')) {
    const m = /^\s*\{T\}: Add ([^.]*)/.exec(line);
    if (!m) continue;
    const add = m[1];
    let found: { colors: string[]; amount: number } | null = null;
    const any = /(one|two|three|four|five) mana of any (one )?colou?r/i.exec(add);
    if (any) found = { colors: ALL, amount: WORDS[any[1].toLowerCase()] };
    else if (/\bor\b/.test(add)) {
      // "{R} or {G}": one mana of either
      const colors = [...add.matchAll(/\{([WUBRGC])\}/g)].map((x) => x[1]);
      if (colors.length) found = { colors: [...new Set(colors)], amount: 1 };
    } else {
      // "{C}{C}", "{G}{G}" or "{G}": that many of that colour (mixed ones count as the first colour's amount)
      const syms = [...add.matchAll(/\{([WUBRGC])\}/g)].map((x) => x[1]);
      if (syms.length) found = { colors: [...new Set(syms)], amount: syms.length };
    }
    if (found && (!best || found.amount > best.amount || found.colors.length > best.colors.length)) best = found;
  }
  return best;
}

/** What a permanent taps for (also used to weigh up a land still in hand), or null. */
export function sourceOf(c: CardInstance, def: CardDef, entered: ReadonlySet<CardId>): ManaSource | null {
  const face = frontFace(def, c.transformed);
  if (isLand(def)) {
    const colors = landColors(def);
    const ability = tapManaAbility(face.oracleText);
    return { id: c.id, colors: colors.length ? colors : ['C'], amount: ability?.amount ?? 1 };
  }
  const ability = tapManaAbility(face.oracleText);
  if (!ability) return null;
  // a creature that just arrived can't use {T} abilities (summoning sickness) unless it has haste
  if (/\bCreature\b/.test(face.typeLine) && entered.has(c.id) && !/\bHaste\b/i.test(face.oracleText ?? '') && !c.abilities?.includes('Haste')) {
    return null;
  }
  return { id: c.id, ...ability };
}

/** Everything the bot could tap for mana right now. */
export function manaSources(s: GameState, me: PlayerId, entered: ReadonlySet<CardId> = new Set()): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of s.battlefield) {
    const c = s.cards[id];
    const def = c && s.defs[c.defId];
    if (!def || c.controller !== me || c.tapped || c.faceDown) continue;
    const src = sourceOf(c, def, entered);
    if (src) out.push(src);
  }
  return out;
}

/** Total mana those sources make. */
export const manaTotal = (sources: ManaSource[]) => sources.reduce((n, x) => n + x.amount, 0);

/**
 * Sources that pay `cost`, or null when they can't. Coloured symbols are paid
 * first, each from the least flexible source that fits; generic mana then uses
 * leftovers of sources already tapped, then colourless and single-colour ones,
 * keeping flexible sources for later spells. `later` holds the coloured symbols
 * of spells it means to cast next, whose colours are spent last.
 */
export function payWith(cost: Cost, sources: ManaSource[], later: string[][] = []): CardId[] | null {
  // each source as individual mana, all of which come with one tap
  const left = new Map<CardId, number>(sources.map((x) => [x.id, x.amount]));
  const used = new Set<CardId>();
  const take = (id: CardId) => {
    left.set(id, left.get(id)! - 1);
    used.add(id);
  };
  const flex = (x: ManaSource) => x.colors.length + (x.colors.includes('C') && x.colors.length === 1 ? -0.5 : 0);
  const wanted = (x: ManaSource) => Number(later.some((p) => p.some((c) => x.colors.includes(c))));
  for (const pip of [...cost.pips].sort((a, b) => a.length - b.length)) {
    const fits = sources.filter((x) => left.get(x.id)! > 0 && x.colors.some((c) => pip.includes(c)));
    if (!fits.length) return null;
    // a source already tapped first (its mana is spent either way), then the least flexible
    fits.sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || flex(a) - flex(b) || wanted(a) - wanted(b));
    take(fits[0].id);
  }
  let generic = cost.generic;
  while (generic > 0) {
    const open = sources.filter((x) => left.get(x.id)! > 0);
    if (!open.length) return null;
    const pick =
      open.find((x) => used.has(x.id)) ??
      // a multi-mana source only when its whole output is needed, so it isn't half wasted
      [...open].sort((a, b) => {
        const wasteA = Math.max(0, left.get(a.id)! - generic);
        const wasteB = Math.max(0, left.get(b.id)! - generic);
        return wasteA - wasteB || wanted(a) - wanted(b) || flex(a) - flex(b);
      })[0];
    take(pick.id);
    generic--;
  }
  return [...used];
}

/** What this card costs right now: its mana cost, plus the commander tax ({2} for each earlier cast) from the command zone. */
export function costNow(s: GameState, c: CardInstance): Cost {
  const cost = parseCost(s.defs[c.defId] && manaCostOf(s.defs[c.defId]));
  return c.zone === 'command' ? { ...cost, generic: cost.generic + taxOf(s, c.owner) } : cost;
}

/** The commander tax a player pays now. The table counts casts in the `tax` counter, one count for all their commanders. */
export const taxOf = (s: GameState, pid: PlayerId) => 2 * Math.max(0, s.players[pid]?.counters.tax ?? 0);

export function manaCostOf(def: CardDef): string | undefined {
  return def.faces[0]?.manaCost;
}
