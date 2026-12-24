// Reading which cards a text means: "nonartifact creature with power 2 or less
// you control", "basic Swamp, Mountain, or Forest card", and conditions such as
// "you control two or more other lands". Everything that picks cards by their
// text (targets, wipes, searches, costs, triggers) goes through `readFilter`, so
// they all understand the same words. What it can't read it says so (`clear`).

import { hasKeyword, isCommander } from '../game/keywords';
import { isOut } from '../game/status';
import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { ptNums } from './options';
import { frontFace } from './view';

const NUM: Record<string, number> = { a: 1, an: 1, another: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, thirteen: 13, twenty: 20 };
/** "two" or "2"; NaN for anything else, "X" included. */
export const numberOf = (w: string) => NUM[w.toLowerCase()] ?? (/^\d+$/.test(w) ? Number(w) : NaN);

/** What a filter looks at: a card in the game, or one still in a library. */
export interface Thing {
  name: string;
  type: string;
  colors: string[];
  power: number;
  toughness: number;
  manaValue: number;
  token: boolean;
  tapped: boolean;
  commander: boolean;
  /** Whose it is, for "you control". Null when that doesn't matter (a card in a library). */
  mine: boolean | null;
  has(keyword: string): boolean;
}

const colorsOf = (def: CardDef) => [...new Set([...(def.faces[0]?.manaCost ?? '').matchAll(/[WUBRG]/g)].map((m) => m[0]))];
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

export function thingOf(s: GameState, c: CardInstance, me: PlayerId): Thing {
  const def = s.defs[c.defId];
  const { p, t } = ptNums(s, c);
  const hidden = c.faceDown || !def;
  const mine = (c.zone === 'battlefield' ? c.controller : c.owner) === me;
  if (hidden) return { name: '', type: 'Creature', colors: [], power: p, toughness: t, manaValue: 0, token: !!c.isToken, tapped: !!c.tapped, commander: false, mine, has: () => false };
  const f = frontFace(def, c.transformed);
  return { name: f.name, type: f.typeLine, colors: colorsOf(def), power: p, toughness: t, manaValue: c.isToken ? 0 : def.cmc, token: !!c.isToken, tapped: !!c.tapped, commander: isCommander(s, c), mine, has: (k) => hasKeyword(def, c, cap(k) as never) };
}

/** A card by its definition alone, for searches and spells. */
export function thingDef(def: CardDef): Thing {
  const f = frontFace(def);
  const n = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : 0);
  return { name: f.name, type: f.typeLine, colors: colorsOf(def), power: n(f.power), toughness: n(f.toughness), manaValue: def.cmc, token: false, tapped: false, commander: false, mine: null, has: (k) => new RegExp(`(^|\\n|, )${k}\\b`, 'i').test(f.oracleText ?? '') };
}

type Test = (t: Thing) => boolean;

export interface Filter {
  test: Test;
  /** The words it was read from. */
  text: string;
  whose: 'mine' | 'theirs' | 'any';
  /** "another creature", "other lands": leaves out the card that says so. */
  other: boolean;
  /** It speaks of cards ("creature card") or spells, not permanents. */
  card: boolean;
  spell: boolean;
  /** "with different names" */
  distinct: boolean;
  /** False when a condition on it ("with greater power") couldn't be read. */
  clear: boolean;
  /** What follows it. */
  rest: string;
}

const COLOR: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const KIND = /^(creature|artifact|enchantment|planeswalker|land|battle|instant)s?$|^(sorcery|sorceries)$/i;
const typed = (w: string): Test => {
  const re = new RegExp(`\\b${w}\\b`, 'i');
  return (t) => re.test(t.type);
};
/** "Elves" → "Elf", "Goblins" → "Goblin", and "Plains" as it is. */
const single = (w: string) => (/^(Plains|Cyclops|Pegasus|Fungus|Octopus|Sphinx|Homunculus|Locus|Citizens?)$/.test(w) ? w.replace(/^Citizens$/, 'Citizen') : w.replace(/lves$/, 'lf').replace(/([^aeiou])ies$/, '$1y').replace(/(?<=[sx]|ch)es$/, '').replace(/s$/, ''));

/** Adjectives that go for every alternative: "basic Swamp or Forest card". */
const SHARED = /^(basic|legendary|snow|nontoken|nonbasic|nonlegendary|tapped|untapped)$/i;

function wordTest(w: string): Test | 'head' | null {
  const low = w.toLowerCase();
  if (/^(cards?|spells?)$/.test(low)) return 'head';
  if (/^permanents?$/.test(low)) return (t) => !/\b(Instant|Sorcery)\b/.test(t.type);
  if (/^tokens?$/.test(low)) return (t) => t.token;
  const kind = KIND.exec(w);
  if (kind) return typed(kind[2] ? 'Sorcery' : kind[1]);
  if (/^(basic|legendary|snow)$/.test(low)) return typed(low);
  if (low === 'colorless') return (t) => !t.colors.length;
  if (low === 'multicolored') return (t) => t.colors.length > 1;
  if (low === 'historic') return (t) => /\b(Legendary|Artifact|Saga)\b/.test(t.type);
  if (low === 'tapped') return (t) => t.tapped;
  if (low === 'untapped') return (t) => !t.tapped;
  if (low === 'attacking' || low === 'blocking') return () => false; // nobody is, when the bot acts
  if (/^commanders?$/.test(low)) return (t) => t.commander;
  if (COLOR[low]) return (t) => t.colors.includes(COLOR[low]);
  const non = /^non-?([a-z]+)$/i.exec(w);
  if (non) {
    const inner = wordTest(/^[A-Z]/.test(non[1]) ? non[1] : non[1].toLowerCase());
    return typeof inner === 'function' ? (t) => !inner(t) : null;
  }
  // a subtype: "Elf", "Equipment"
  return /^[A-Z][a-z]+(-[A-Z]?[a-z]+)?$/.test(w) && !/^(You|Your|Then|Put|If|It|Each|Target|This|That|Until|Its)$/.test(w) ? typed(single(w)) : null;
}

const compare = (have: (t: Thing) => number, n: number, how: string | undefined): Test => (how === 'less' ? (t) => have(t) <= n : how === 'greater' ? (t) => have(t) >= n : (t) => have(t) === n);
const STAT: Record<string, (t: Thing) => number> = { power: (t) => t.power, toughness: (t) => t.toughness, 'mana value': (t) => t.manaValue };

/**
 * Read a description of cards from the start of `text` ("creature an opponent
 * controls. Its controller…"), without the "a" or "target" in front. Null when
 * it doesn't start with one.
 */
export function readFilter(text: string): Filter | null {
  let at = 0;
  const eat = (re: RegExp) => {
    const m = re.exec(text.slice(at));
    if (m) at += m[0].length;
    return m;
  };
  const out: Filter = { test: () => true, text: '', whose: 'any', other: false, card: false, spell: false, distinct: false, clear: true, rest: '' };
  if (eat(/^(another|other) /i)) out.other = true;

  const shared: Test[] = [];
  const any: Test[][] = [[]];
  let words = 0;
  let head = false;
  for (;;) {
    const m = /^ ?([A-Za-z][A-Za-z-]*)/.exec(text.slice(at));
    const w = m && wordTest(m[1]);
    if (!m || !w) {
      // on to the next alternative, if there is one
      const link = words && /^(?:, (?:and\/or|or|and) |, | and\/or | or | and )(?:(?:a|an|another|other|all) )?(?=([A-Za-z][A-Za-z-]*))/.exec(text.slice(at));
      if (!link || !wordTest(link[1])) break;
      at += link[0].length;
      any.push([]);
      continue;
    }
    at += m[0].length;
    words++;
    if (/^cards?$/i.test(m[1])) out.card = true;
    if (/^spells?$/i.test(m[1])) out.spell = true;
    if (w === 'head' || KIND.test(m[1]) || /^(permanents?|tokens?|commanders?)$/i.test(m[1]) || /^[A-Z]/.test(m[1])) head = true;
    if (w === 'head') continue;
    if (any.length === 1 && SHARED.test(m[1])) shared.push(w);
    else any.at(-1)!.push(w);
  }
  if (!words || !head) return null;

  const more: Test[] = [];
  // "artifact, enchantment, or creature with flying": only the creature has to fly
  const lastOnly = any.length > 1 && /\b(or|and) creatures?$/i.test(text.slice(0, at));
  const ofLast = (f: Test): Test => (lastOnly ? (t) => f(t) || any.slice(0, -1).some((all) => all.every((g) => g(t))) : f);
  for (;;) {
    if (eat(/^ (?:that )?you (control|own)\b/i)) out.whose = 'mine';
    else if (eat(/^ (an opponent controls|your opponents control|opponents control|you don't control|target opponent controls|that player controls|defending player controls|an opponent owns)\b/i)) out.whose = 'theirs';
    else if (eat(/^ (they control|on the battlefield|of (their|your|its controller's) choice)\b/i)) continue;
    else if (eat(/^ with different names\b/i)) out.distinct = true;
    else {
      const stat = eat(/^ with (?:base )?(power or toughness|power|toughness|mana value) (?:equal to )?(\d+)(?: or (less|greater))?(?![\w+])/i);
      if (stat) {
        const [, what, n, how] = stat;
        const tests = what.toLowerCase().split(' or ').map((x) => compare(STAT[x], Number(n), how));
        const stats: Test = (t) => tests.some((f) => f(t));
        more.push(/value/i.test(what) ? stats : ofLast(stats));
        continue;
      }
      const cost = eat(/^ with mana cost \{(\d+)\}(?: or \{(\d+)\})?/i);
      if (cost) {
        more.push((t) => !t.colors.length && [cost[1], cost[2]].some((x) => x !== undefined && t.manaValue === Number(x)));
        continue;
      }
      const kw = eat(/^ (with|without) (flying|reach|trample|haste|vigilance|lifelink|deathtouch|defender|menace|flash|first strike|double strike|hexproof|indestructible)\b/i);
      if (kw) {
        const want = kw[1].toLowerCase() === 'with';
        more.push(ofLast((t) => t.has(kw[2]) === want));
        continue;
      }
      const not = eat(/^ (?:that aren't|that isn't) (legendary|tokens?|basic|creatures?|artifacts?|white|blue|black|red|green)\b/i);
      const no = not && wordTest(not[1]);
      if (typeof no === 'function') {
        more.push((t) => !no(t));
        continue;
      }
      break;
    }
  }
  out.rest = text.slice(at);
  // a condition it doesn't know
  if (/^,? ?(with|without|that|that's|of the chosen|other than|whose|from among|dealt|named|among|which|blocked by|attached to|chosen|that (?:was|were))\b|^ (\w+ ){1,3}this way\b/i.test(out.rest)) out.clear = false;
  out.text = text.slice(0, at).trim();
  out.test = (t) =>
    (out.whose === 'any' || t.mine === null || t.mine === (out.whose === 'mine')) && shared.every((f) => f(t)) && any.some((all) => all.every((f) => f(t))) && more.every((f) => f(t));
  return out;
}

// ---- conditions ----

export type Condition = (s: GameState, me: PlayerId, self?: CardId) => boolean;

/** "you control two or more basic lands": null when it can't be read (or checked from the table). */
export function readCondition(text: string): Condition | null {
  const t = text.trim().replace(/\.$/, '');
  const all = (s: GameState, pid: PlayerId) => s.battlefield.map((id) => s.cards[id]).filter((c) => c?.controller === pid);
  const foes = (s: GameState, me: PlayerId) => s.order.filter((id) => id !== me && !isOut(s.players[id]));
  const enough = (n: number, want: number, how: string | undefined) => (/^(more|greater)$/i.test(how ?? '') ? n >= want : /^(fewer|less)$/i.test(how ?? '') ? n <= want : n === want);

  const control = /^(you|an opponent|your opponents) controls? (?:(no|at least|exactly) )?(?:(\w+) or (more|fewer) |(\w+) )?(.+)$/i.exec(t);
  if (control) {
    const [, who, sign, n1, how, n2, tail] = control;
    // "you control more lands than…" is another matter
    const word = n1 ?? n2;
    const count = word === undefined ? NaN : numberOf(word);
    const article = /^(a|an|another)$/i.test(n2 ?? '');
    const what = sign?.toLowerCase() === 'no' ? [n2, tail].filter(Boolean).join(' ') : `${n2 && /^another$/i.test(n2) ? 'another ' : ''}${tail}`;
    const f = readFilter(what);
    if (f && !f.card && !f.spell && !f.distinct && f.clear && !f.rest && (sign?.toLowerCase() === 'no' || Number.isFinite(count))) {
      return (s, me, self) => {
        const of = (pid: PlayerId) => all(s, pid).filter((c) => !(f.other && c.id === self) && f.test({ ...thingOf(s, c, me), mine: null })).length;
        const fits = (n: number) => (sign?.toLowerCase() === 'no' ? n === 0 : enough(n, count, how ?? (sign?.toLowerCase() === 'exactly' ? undefined : article || sign || !how ? 'more' : undefined)));
        if (/^you$/i.test(who)) return fits(of(me));
        if (/^an opponent$/i.test(who)) return foes(s, me).some((id) => fits(of(id)));
        return fits(foes(s, me).reduce((n, id) => n + of(id), 0));
      };
    }
  }
  const than = /^an opponent controls more (lands|creatures) than you$/i.exec(t);
  if (than) {
    const f = readFilter(than[1])!;
    const of = (s: GameState, pid: PlayerId) => all(s, pid).filter((c) => f.test(thingOf(s, c, pid))).length;
    return (s, me) => foes(s, me).some((id) => of(s, id) > of(s, me));
  }
  const opponents = /^you have (\w+) or more opponents$/i.exec(t);
  if (opponents && numberOf(opponents[1])) return (s, me) => foes(s, me).length >= numberOf(opponents[1]);
  const life = /^(you have|an opponent has|a player has) (\w+) or (more|less) life$/i.exec(t);
  if (life && Number.isFinite(numberOf(life[2]))) {
    return (s, me) => (/^you/i.test(life[1]) ? [me] : /^an/i.test(life[1]) ? foes(s, me) : [me, ...foes(s, me)]).some((id) => enough(s.players[id].life, numberOf(life[2]), life[3]));
  }
  const hand = /^you have (?:(no)|(\w+) or (more|fewer)|fewer than (\w+)) cards in (?:your )?hand$/i.exec(t);
  if (hand) {
    const n = hand[1] ? 0 : hand[4] ? numberOf(hand[4]) - 1 : numberOf(hand[2]);
    if (Number.isFinite(n)) return (s, me) => enough(s.players[me].zones.hand.length, n, hand[1] ? undefined : hand[4] ? 'fewer' : hand[3]);
  }
  if (/^it's your first, second, or third turn of the game$/i.test(t)) return (s) => s.turn.number <= 3 * s.order.length;
  if (/^it's your turn$/i.test(t)) return (s, me) => s.turn.active === me;
  return null;
}

/** "When this creature enters, if you control an artifact, draw a card.": the condition, and the line without it. */
export function splitCondition(line: string): { holds: Condition; rest: string } | null {
  const m = /^((?:when|whenever|at)\b[^,]*, )?if ([^,]+), (?!instead\b)(.+)$/i.exec(line);
  const holds = m && readCondition(m[2]);
  return m && holds ? { holds, rest: m[1] ? m[1] + m[3] : m[3].charAt(0).toUpperCase() + m[3].slice(1) } : null;
}
