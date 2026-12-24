// Rough mana maths for the AI player: read a mana cost and pick sources to pay
// it. Sources are the bot's untapped lands plus artifacts and creatures with a
// "{T}: Add …" ability (Sol Ring, Llanowar Elves, Arcane Signet), Signets
// ("{1}, {T}") and Treasures. Mana abilities with any other cost are left out,
// X counts as 0, hybrid takes either colour and Phyrexian takes its colour. Good enough for
// a casual opponent; a model that paid some other way can say it already paid.

import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { readFilter, thingDef, type Filter } from './filter';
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
  /** Mana it makes per tap (Sol Ring: 2), less what it costs to use (a Signet: 1). */
  amount: number;
  /** It takes another source's mana to use ("{1}, {T}: Add {U}{B}"), so it can't pay alone. */
  fed?: boolean;
  /** It's sacrificed for the mana (a Treasure), so it's used last. */
  once?: boolean;
  /** Life it costs to use (a painland, City of Brass). `free`: not for colourless mana. */
  pain?: { life: number; free: boolean };
  /** "Spend this mana only to cast creature spells.": what for (null: can't tell), and the colours it makes for anything else. */
  only?: { spells: Filter | null; plain: string[] };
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

/** A mana ability of something that isn't a land: a plain one, a Signet's or a Treasure's. */
export function manaAbility(text: string | undefined): Omit<ManaSource, 'id'> | null {
  const plain = tapManaAbility(text);
  if (plain || !text) return plain;
  for (const line of text.split('\n')) {
    const m = /^\s*(\{1\}, )?\{T\}(, Sacrifice this \w+)?: (Add .*)/i.exec(line);
    const makes = m && tapManaAbility(`{T}: ${m[3]}`);
    if (!m || !makes) continue;
    const amount = makes.amount - (m[1] ? 1 : 0);
    if (amount > 0) return { colors: makes.colors, amount, ...(m[1] ? { fed: true } : {}), ...(m[2] ? { once: true } : {}) };
  }
  return null;
}

/** "{T}: Add {R} or {W}. This land deals 1 damage to you.", "{T}, Pay 1 life: Add …": what using it costs, if anything. */
function painOf(text: string | undefined): ManaSource['pain'] {
  const lines = (text ?? '').split('\n');
  const always = lines.map((l) => /^Whenever this \w+ becomes tapped, it deals (\d+) damage to you\.$/.exec(l)).find(Boolean);
  if (always) return { life: Number(always[1]), free: false };
  const hurts = (l: string) => /^\s*\{T\}: Add [^.]*\. This \w+ deals (\d+) damage to you\b/.exec(l) ?? /^\s*\{T\}, Pay (\d+) life: Add /.exec(l);
  const hurt = lines.map(hurts).find(Boolean);
  return hurt ? { life: Number(hurt[1]), free: lines.some((l) => /^\s*\{T\}: Add \{C\}\./.test(l) && !hurts(l)) } : undefined;
}

/** What a card's mana is limited to, when that goes for all of it or for its coloured mana. */
function limitOf(text: string | undefined): ManaSource['only'] {
  const adds = (text ?? '').split('\n').filter((l) => /^\s*[^"]*\{T\}[^"]*: Add /.test(l));
  const limited = adds.map((l) => /\bSpend this mana only to cast (?:an? )?([^.]*)/.exec(l)?.[1] ?? (/\bSpend this mana only\b/.test(l) ? '' : null)).find((x) => x !== null);
  if (limited === undefined) return undefined;
  const spells = readFilter(limited);
  const colors = adds.filter((l) => !/\bSpend this mana only\b/.test(l)).map((l) => tapManaAbility(l)).flatMap((x) => x?.colors ?? []);
  return { spells: spells?.spell && spells.clear && /^( or activate\b.*)?$/.test(spells.rest) ? spells : null, plain: [...new Set(colors)] };
}

/** The sources as they are for casting all of these cards; none: for abilities. */
export function usable(sources: ManaSource[], ...cards: (CardDef | undefined)[]): ManaSource[] {
  if (!sources.some((x) => x.only)) return sources;
  return sources.flatMap((x) => {
    if (!x.only || (cards.length && cards.every((d) => d && x.only!.spells?.test(thingDef(d))))) return [x];
    return x.only.plain.length ? [{ ...x, colors: x.only.plain, amount: 1 }] : [];
  });
}

/** The life lost by paying `cost` with these of the sources. */
export function painWith(cost: Cost, sources: ManaSource[], ids: CardId[]): number {
  const used = sources.filter((x) => ids.includes(x.id));
  let life = used.reduce((n, x) => n + (x.pain && !x.pain.free ? x.pain.life : 0), 0);
  // painlands only hurt for the coloured symbols nothing else can pay
  const left = new Map(used.map((x) => [x.id, x.amount]));
  for (const pip of [...cost.pips].sort((a, b) => a.length - b.length)) {
    const fits = used.filter((x) => left.get(x.id)! > 0 && x.colors.some((c) => pip.includes(c))).sort((a, b) => Number(!!a.pain?.free) - Number(!!b.pain?.free) || a.colors.length - b.colors.length)[0];
    if (!fits) continue;
    left.set(fits.id, left.get(fits.id)! - 1);
    if (fits.pain?.free && !pip.includes('C')) life += fits.pain.life;
  }
  return life;
}

/** What a permanent taps for (also used to weigh up a land still in hand), or null. */
export function sourceOf(c: CardInstance, def: CardDef, entered: ReadonlySet<CardId>): ManaSource | null {
  const face = frontFace(def, c.transformed);
  const hurt = painOf(face.oracleText);
  const only = limitOf(face.oracleText);
  const pain = { ...(hurt ? { pain: hurt } : {}), ...(only ? { only } : {}) };
  if (isLand(def)) {
    const colors = landColors(def);
    const ability = tapManaAbility(face.oracleText);
    return { id: c.id, colors: colors.length ? colors : ['C'], amount: ability?.amount ?? 1, ...pain };
  }
  const ability = manaAbility(face.oracleText);
  if (!ability) return null;
  // a creature that just arrived can't use {T} abilities (summoning sickness) unless it has haste
  if (/\bCreature\b/.test(face.typeLine) && entered.has(c.id) && !/\bHaste\b/i.test(face.oracleText ?? '') && !c.abilities?.includes('Haste')) {
    return null;
  }
  return { id: c.id, ...ability, ...pain };
}

/** Everything the bot could tap for mana right now. */
export function manaSources(s: GameState, me: PlayerId, entered: ReadonlySet<CardId> = new Set()): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of s.battlefield) {
    const c = s.cards[id];
    const def = c && s.defs[c.defId];
    if (!def || c.controller !== me || c.tapped || c.faceDown) continue;
    const src = sourceOf(c, def, entered);
    if (!src) continue;
    // close to dead, it only uses what doesn't hurt
    if (src.pain && s.players[me].life <= 5) {
      if (src.pain.free) out.push({ id: src.id, colors: ['C'], amount: src.amount });
    } else out.push(src);
  }
  return out.some((x) => !x.fed) ? out : [];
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
  const last = (x: ManaSource) => (x.once ? 2 : 0) + (x.fed ? 1 : 0);
  for (const pip of [...cost.pips].sort((a, b) => a.length - b.length)) {
    const fits = sources.filter((x) => left.get(x.id)! > 0 && x.colors.some((c) => pip.includes(c)));
    if (!fits.length) return null;
    // a source already tapped first (its mana is spent either way), then the least flexible
    fits.sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || Number(!!a.once) - Number(!!b.once) || flex(a) - flex(b) || wanted(a) - wanted(b));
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
        return Number(!!a.once) - Number(!!b.once) || wasteA - wasteB || last(a) - last(b) || wanted(a) - wanted(b) || flex(a) - flex(b);
      })[0];
    take(pick.id);
    generic--;
  }
  // a Signet needs mana from somewhere
  if ([...used].some((id) => sources.find((x) => x.id === id)!.fed) && ![...used].some((id) => !sources.find((x) => x.id === id)!.fed)) {
    const feed = sources.filter((x) => !x.fed).sort((a, b) => last(a) - last(b) || a.amount - b.amount || flex(a) - flex(b))[0];
    if (!feed) return null;
    used.add(feed.id);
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

/** The ones among these sources that are sacrificed when used for mana. */
export const spentWith = (sources: ManaSource[], ids: CardId[]): CardId[] => sources.filter((x) => x.once && ids.includes(x.id)).map((x) => x.id);
