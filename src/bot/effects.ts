// Turning card text into next steps for the AI player. Small models cast a
// card and forget what it does, so after a play we read its oracle text for
// the common effects (tokens, card draw, counters, life, library searches)
// and spell them out as tool calls. Anything we can't map is quoted, with a
// reminder to tell the table when it affects other players.

import type { CardDef, CardFace, CardInstance, GameState, PlayerId } from '../game/types';
import { numberOf, readCondition, readFilter, splitCondition, type Condition, type Filter } from './filter';
import { frontFace, type HandleBook } from './view';

const num = (w: string) => numberOf(w) || 1;
const COLORS = /\b(white|blue|black|red|green|colorless|colourless)\b/gi;

/** The text that matters right after a play: a spell's whole text, a permanent's "enters" abilities. */
export function playText(def: CardDef, c: CardInstance, spell: boolean): string[] {
  const text = frontFace(def, c.transformed).oracleText ?? '';
  const lines = text
    .split('\n')
    .map((l) => l.replace(/\([^)]*\)/g, '').trim()) // drop reminder text
    .filter(Boolean);
  // "Whenever another creature enters…" is about later arrivals, not this one
  return spell ? lines.filter((l) => !/^when you cast this spell\b/i.test(l)) : lines.filter((l) => /^when(ever)?\b[^,]*\benters\b/i.test(l) && !/^whenever (another|an?|one or more)\b/i.test(l));
}

/** The line with the card's own name ("Elenda", "Kokusho") replaced by "this creature" (or "this permanent"). */
export function bySelf(face: CardFace, line: string): string {
  const names = [face.name, face.name.split(/,| the | of /)[0]].filter((n) => n.length > 2);
  const self = `$1this ${/\bCreature\b/.test(face.typeLine) ? 'creature' : 'permanent'}`;
  return names.reduce((l, n) => l.replace(new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'gu'), self), line);
}

/** One tool call a card's text asks for. */
export interface EffectCall {
  /** A tool (`tools.ts`), or one of guided play's own steps: discard, sacrifice, bounce, mill (`OWN_STEPS`). */
  name: string;
  input: Record<string, unknown>;
  /** Which of its permanents or cards it's about ("each Elf you control", "sacrifice an artifact"). */
  on?: Filter;
  each?: boolean;
}

/** Steps a model has no tool for. */
const OWN_STEPS = new Set(['discard', 'sacrifice', 'bounce', 'mill']);

/** Stands in for a permanent the text leaves open ("target creature you control"). */
export const ANY_OF_MINE = '<one of your permanents>';

/** A call written out for the model, e.g. `draw(because: "B6", count: 1)`. */
export const callText = (c: EffectCall) =>
  `${c.name}(${Object.entries(c.input)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join(', ')})`;

/** Token name for create_token, e.g. "Saproling 1/1" or "Treasure". */
function tokenName(desc: string): string {
  const pt = /(\d+|X)\/(\d+|X)/.exec(desc);
  const words = desc
    .replace(/(\d+|X)\/(\d+|X)/, '')
    .replace(COLORS, '')
    .replace(/\b(and|tapped|legendary|artifact|enchantment|creature|tokens?|with|named)\b/gi, ' ')
    .replace(/[,]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const name = words.join(' ');
  return pt && !/X/.test(pt[0]) ? `${name} ${pt[0]}` : name;
}

// ---- searching ----

export type Place = 'hand' | 'graveyard' | 'battlefield' | 'battlefield_tapped' | 'top';

/** "Search your library for up to two basic land cards, put one onto the battlefield tapped and the other into your hand, then shuffle." */
export interface Search {
  count: number;
  what: Filter;
  /** Without the word "card", as `search_library` takes it. */
  find: string;
  to: Place;
  /** Where every card after the first goes, when that's somewhere else. */
  then?: Place;
  /** The line without the search. */
  rest: string;
}

const THEM = '(?:it|them|that card|those cards|the card|both cards)';
const PLACE = '(onto the battlefield(?: tapped)?|into your hand|into your graveyard)';
const placeOf = (t: string): Place => (/tapped/i.test(t) ? 'battlefield_tapped' : /battlefield/i.test(t) ? 'battlefield' : /graveyard/i.test(t) ? 'graveyard' : 'hand');

/** Read a line's search. Null when there is none, or it asks for something we can't check ("with the same name as…"). */
export function searchOf(line: string): Search | null {
  const m = /^(.*?)\b(?:you may )?search your library for (?:(up to|any number of) )?(?:(a|an|one|two|three|four|five|six|seven|ten|\d+) )?(.+)$/i.exec(line);
  if (!m) return null;
  const what = readFilter(m[4]);
  if (!what?.card || !what.clear) return null;
  const count = /^any/i.test(m[2] ?? '') ? 10 : num(m[3] ?? 'a');
  let rest = what.rest;
  let to: Place | undefined;
  let then: Place | undefined;
  const eat = (re: string) => {
    const x = new RegExp(`^(?:,? and|,|\\.)? ?(?:then )?${re}`, 'i').exec(rest);
    if (x) rest = rest.slice(x[0].length);
    return x;
  };
  for (;;) {
    if (eat(`reveal ${THEM}`)) continue;
    const split = eat(`put one ${PLACE} and the other ${PLACE}`);
    if (split) {
      [to, then] = [placeOf(split[1]), placeOf(split[2])];
      continue;
    }
    const put = eat(`put ${THEM} ${PLACE}(?: under your control)?`);
    if (put) {
      to = placeOf(put[1]);
      continue;
    }
    if (eat(`shuffle(?: your library)? and put ${THEM} on top(?: of your library)?(?: in any order)?`)) {
      to = 'top';
      continue;
    }
    if (!eat('shuffle(?: your library)?')) break;
  }
  if (!to) return null;
  const find = what.text.replace(/\bcards?\b/gi, '').replace(/\s+/g, ' ').trim() || 'card';
  return { count, what, find, to, ...(then ? { then } : {}), rest: `${m[1]}${rest}`.trim() };
}

/** The card's search this call is about. */
export function searchFor(text: string, find: string): Search | null {
  const all = text.split('\n').flatMap((l) => searchOf(clean(l)) ?? []);
  return all.find((x) => x.find.toLowerCase() === find.toLowerCase()) ?? all[0] ?? null;
}

/** Where a "search your library" text puts the card, when `searchOf` can't read it. */
export function searchDest(text: string): Place {
  const t = text.slice(Math.max(0, text.search(/\bsearch(es)? (your|their) library\b/i)));
  if (/onto the battlefield tapped/i.test(t)) return 'battlefield_tapped';
  if (/onto the battlefield/i.test(t)) return 'battlefield';
  return /into your graveyard/i.test(t) ? 'graveyard' : 'hand';
}

// ---- coming in ----

const stripped = (l: string) => l.replace(/\([^)]*\)/g, '').trim();
/** Is the line about the card itself: "This land enters…", "Minas Tirith enters…"? */
const aboutSelf = (def: CardDef, l: string) => /^(as |if [^,]*, )?this \w+\b/i.test(l) || def.faces.some((f) => l.replace(/^As /, '').startsWith(f.name.split(/,/)[0]));

/** How a card says it enters. */
export interface Entry {
  /** Always, never, or unless this holds. */
  tapped: boolean | { unless: Condition };
  /** Life it may pay to enter untapped. */
  life?: number;
  /** A card it may show from its hand to enter untapped. */
  reveal?: Filter;
  counters: { kind: string; n: number }[];
  /** False when part of it can't be read. */
  clear: boolean;
}

export function entryOf(def: CardDef): Entry {
  const out: Entry = { tapped: false, counters: [], clear: true };
  for (const raw of (def.faces[0]?.oracleText ?? '').split('\n')) {
    const l = stripped(raw);
    if (/\benters?( the battlefield)? tapped\b/i.test(l) && !/^when/i.test(l) && aboutSelf(def, l)) {
      const unless = /\btapped unless ([^.]*)/i.exec(l)?.[1];
      const when = /^if ([^,]*), /i.exec(l)?.[1];
      const pay = /\byou may pay (\d+) life\. If you don't,/i.exec(l)?.[1];
      const show = /\byou may reveal an? ([^.]*?) from your hand\. If you don't,/i.exec(l)?.[1];
      const cond = readCondition(unless ?? when ?? '');
      out.tapped = true;
      if (pay) out.life = Number(pay);
      else if (show && readFilter(show)?.clear) out.reveal = readFilter(show)!;
      else if (cond) out.tapped = { unless: unless ? cond : (s, me, id) => !cond(s, me, id) };
      else if (unless || when || show) out.clear = false; // it comes in tapped, to be fair to the others
    }
    if (/\benters\b[^.]*\bwith\b[^.]*\bcounters? on it\b/i.test(l) && !/^when/i.test(l) && aboutSelf(def, l)) {
      const c = /\bwith (a|an|\w+) ([+-]\d+\/[+-]\d+|[a-z]+) counters? on it\.?$/i.exec(l.split(/(?<=\.) /)[0]);
      if (c && !/^if\b/i.test(l) && Number.isFinite(numberOf(c[1])) && !/^additional$/i.test(c[2])) out.counters.push({ kind: c[2], n: numberOf(c[1]) });
      else out.clear = false;
    }
  }
  return out;
}

// ---- costs ----

/** One thing to pay with: mana isn't here, `mana.ts` does that. */
export type Payment = EffectCall;

/** "Sacrifice a creature", "Discard a card", "Pay 1 life". Null when it's something else. */
export function readPayment(text: string): Payment | null {
  const t = text.trim().replace(/\.$/, '');
  const life = /^pay (\d+) life$/i.exec(t);
  if (life) return { name: 'change_life', input: { player: 'me', amount: -Number(life[1]) } };
  const discard = /^discard (a|an|two|three) cards?$/i.exec(t);
  if (discard) return { name: 'discard', input: { count: num(discard[1]) } };
  const sac = /^sacrifice (a|an|another|two|three) (.+)$/i.exec(t);
  const on = sac && readFilter(sac[2]);
  if (on && on.clear && !on.rest) return { name: 'sacrifice', input: { count: num(sac[1]) }, on: { ...on, other: on.other || /^another$/i.test(sac[1]) } };
  return null;
}

/** "As an additional cost to cast this spell, …": the ways to pay it, or null when there is none it can pay. Undefined without such a cost. */
export function extraCost(def: CardDef): Payment[] | null | undefined {
  const m = /^As an additional cost to cast this spell, (.+)$/im.exec(stripped(frontFace(def).oracleText ?? '').split('\n').map(stripped).join('\n'));
  if (!m || /^you may\b/i.test(m[1])) return undefined;
  const ways = m[1].split(/ or (?=(?:discard|sacrifice|pay) )/i).flatMap((x) => readPayment(x) ?? []);
  return ways.length ? ways : null;
}

// ---- lines ----

const TOKENS = /\bcreates? (a|an|one|two|three|four|five|six|seven|x|\d+) (tapped )?((?:\d+|X)\/(?:\d+|X) )?((?:(?!\btokens?\b)[^.])*?) ?\btokens?\b(?! that's a copy| that are copies)(?: named ([^.,]+?)(?= with\b|[.,]|$))?/gi;
const DRAW = /\bdraws? (a|an|one|two|three|four|five|six|seven|eight|x|\d+) (?:additional )?cards?\b/i;
const COUNTERS = /\bput (a|an|one|two|three|four|five|x|\d+) ([+-]\d+\/[+-]\d+|first strike|double strike|[a-z]+) counters? on /i;
const GAIN = /\bgain (\d+|x|one|two|three|four|five) life\b/i;
const LOSE = /\blose (\d+|x|one|two|three|four|five) life\b/i;
const HURT = /\bdeals (\d+) damage to (?:you\b|(?:each creature and )?each player\b)/i;
const DISCARD = /\bdiscard (?:(a|an|one|two|three|four|x|\d+) cards?(?: at random)?|your hand|all the cards in your hand)(?![\w ]*:)/i;
const MILL = /\bmill (a|an|one|two|three|four|five|six|seven|eight|ten|x|\d+) cards?\b/i;
const SACRIFICE = /\bsacrifice (a|an|another|one|two|three) /i;
const BOUNCE = /\breturn (a|an|another|one|two) (?!card)/i;

/** "Target player draws two cards and loses 2 life": the bot points it at itself. In "each player's upkeep", "that player" is the bot (`turnTriggerLines`). */
const forMe = (line: string) => (/^at the beginning of each player's\b/i.test(line) ? line.replace(/\bthat player\b(?!')/gi, 'you') : line).replace(/\btarget player (?=(draws|gains|creates)\b)/i, 'you ');

/** The line without reminder text, with quoted abilities emptied (their full stops aren't ends of sentences) and "investigate" spelled out. */
const clean = (line: string) =>
  line
    .replace(/\([^)]*\)/g, '')
    .replace(/"[^"]*"/g, '""')
    .replace(/\s+/g, ' ')
    .replace(/\binvestigate\b(?: (twice))?/gi, (_, two?: string) => `create ${two ? 'two Clue tokens' : 'a Clue token'}`)
    .trim();

const TRIGGERED = /^(?:[A-Z][\w' ]+ — )?(?:when(?:ever)?|at)\b[^,]*, /i;
const VERBS = 'draws?|gains?|loses?|discards?|sacrifices?|mills?|creates?|puts?|returns?|shuffles?|search(?:es)?|exiles?|reveals?|chooses?|gets?|skips?|has|have|can|can\'t|takes?|adds?|pays?|may|also|then|then each|each';
const WHO = new RegExp(
  `\\b(you and (?:target|that) \\w+(?: each)?|each player|each (?:other player|opponent)|(?:another )?(?:target|that|defending) (?:player|opponent)|an opponent|(?:its|that [\\w' ]{1,30}?'s) (?:controller|owner)|their (?:controllers|owners)|they|you)(?= (?:${VERBS})\\b)`,
  'gi',
);

/**
 * The parts of a line that happen to the bot itself, as sentences about "you":
 * "Each player discards their hand, then draws seven cards" is one, "its
 * controller creates a token" isn't.
 */
export function ownParts(line: string): string[] {
  const text = forMe(clean(line)).replace(TRIGGERED, '');
  return text.split(/(?<=\.) /).map((sentence) => {
    let mine = true;
    let from = 0;
    let out = '';
    const keep = (to: number) => {
      if (mine) out += sentence.slice(from, to);
      from = to;
    };
    for (const m of sentence.matchAll(WHO)) {
      keep(m.index);
      mine = /^(you|each player)\b/i.test(m[1]);
      if (mine) {
        out += 'you';
        from = m.index + m[0].length;
      }
    }
    keep(sentence.length);
    return out
      .replace(/\b(draw|gain|lose|discard|sacrifice|mill|create|put|return)s\b/gi, '$1')
      .replace(/\btheir (hand|library|graveyard)\b/gi, 'your $1')
      .replace(/\bthey control\b/gi, 'you control')
      .trim();
  });
}

/**
 * Lines that do nothing for the bot when the card is played: costs and options
 * it never uses (flashback, kicker), and notes about casting it.
 */
const IDLE =
  /^as an additional cost to cast this spell,|^(flashback|(multi)?kicker|\w*cycling|split second|convoke|delve|improvise|affinity for|undaunted|entwine|escalate|buyback|overload|retrace|jump-start|foretell|madness|miracle|suspend|spectacle|surge|if this spell was kicked,)(?![^.]*\binstead\b)|^(strive — )?this spell (can't be countered|costs)\b/i;
/**
 * Do the calls from `callsFor` cover the whole line? True only when nothing but
 * filler is left once the recognised phrases are gone, so "draw two cards, then
 * discard a card" or "…if you control a Forest" is not mistaken for a plain draw.
 */
export function fullyCovered(line: string): boolean {
  const search = searchOf(clean(line));
  let text = search ? search.rest : clean(line);
  if (/\bx\b/i.test(text)) return false;
  text = forMe(text).replace(TRIGGERED, '');
  if (/\btarget player\b/i.test(line) && /\byou /.test(text)) text = text.replace(/\b(draw|gain|lose)s\b/gi, '$1');
  const took = (re: RegExp, on: boolean) => {
    const m = re.exec(text);
    if (!m) return;
    // the words saying which permanent, too
    const f = on ? readFilter(text.slice(m.index + m[0].length).replace(/^(?:each |up to one |target )+/i, '')) : null;
    if (on && !f?.clear) return;
    const after = f ? text.slice(m.index).length - f.rest.length : m[0].length;
    text = text.slice(0, m.index) + text.slice(m.index + after);
  };
  const hadTokens = new RegExp(TOKENS.source, 'i').test(text);
  text = text.replace(TOKENS, '').replace(/\bwith (flying|haste|trample|vigilance|lifelink|deathtouch|reach|menace|first strike|defender)((,| and) (flying|haste|trample|vigilance|lifelink|deathtouch|reach|menace|first strike|defender))*/gi, '');
  // the token's own card says what it can do
  if (hadTokens) text = text.replace(/\bwith ""(,? and "")*/g, '').replace(/\b(it has|they have) ""/gi, '');
  const c = counterOn(text);
  if (c?.self) text = text.replace(new RegExp(`${COUNTERS.source}(it|this \\w+|that (?:creature|permanent|token|artifact)|~)`, 'i'), '');
  else if (c?.on) took(COUNTERS, true);
  if (SACRIFICE.test(text) && stepOf(text, SACRIFICE)) took(SACRIFICE, true);
  if (BOUNCE.test(text) && stepOf(text, BOUNCE)) {
    took(BOUNCE, true);
    text = text.replace(/\bto (its|their) owner's hands?\b/i, '');
  }
  const rest = text
    .replace(DRAW, '')
    .replace(DISCARD, '')
    .replace(MILL, '')
    .replace(GAIN, '')
    .replace(LOSE, '')
    .replace(/\b(scry|surveil) \d+\b/gi, '') // it leaves the cards where they are, which is allowed
    .replace(/\b(you may|you|then|and|do so)\b/gi, '')
    .replace(/[\s.,"]/g, '');
  return rest === '';
}

/** What a "put a +1/+1 counter on …" goes on: the card itself ("it"), or permanents of its own. */
function counterOn(text: string): { kind: string; n: number; self: boolean; it: boolean; on?: Filter; each: boolean } | null {
  const m = COUNTERS.exec(text);
  if (!m) return null;
  const where = text.slice(m.index + m[0].length);
  const base = { kind: m[2], n: num(m[1]), each: /^each /i.test(where) };
  if (/^(it|this \w+|that (creature|permanent|token|artifact)|~)\b/i.test(where)) return { ...base, self: true, it: /^(it|that)\b/i.test(where) };
  const on = readFilter(where.replace(/^(?:each |up to one |target )+/i, ''));
  if (!on || on.card || on.spell || !on.clear || on.whose === 'theirs') return null;
  // a bad counter isn't meant for its own creatures, unless the card says so
  if (on.whose === 'any' && (base.each || !/^(\+|shield|indestructible|hexproof|flying|lifelink|deathtouch|trample|reach|vigilance|charge|loyalty)/i.test(m[2]))) return null;
  return { ...base, self: false, it: false, on };
}

/** "sacrifice a creature", "return a land you control to its owner's hand": what, or null when it can't be read. */
function stepOf(text: string, re: RegExp): { n: number; on: Filter } | null {
  const m = re.exec(text);
  if (!m) return null;
  const on = readFilter(text.slice(m.index + m[0].length));
  if (!on || on.card || on.spell || !on.clear || on.whose === 'theirs') return null;
  if (re === BOUNCE && (on.whose !== 'mine' || !/^ to (its|their) owner's hands?\b/i.test(on.rest))) return null;
  return { n: num(m[1]), on: { ...on, other: on.other || /^another$/i.test(m[1]) } };
}

/** Nothing to do for this line: an unused option or cost, or only a scry. */
export const isIdle = (line: string) => IDLE.test(line.trim()) || (fullyCovered(line) && !callsFor(line, '').length);

/** A "choose one —" line with its options. */
export interface Modes {
  /** How many it may choose. */
  pick: number;
  modes: string[];
}

const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/** The options under a "Choose one —" line of this card text (or null when `line` isn't one). */
export function modesOf(text: string, line: string): Modes | null {
  const m = /\bchoose (one or both|one or more|any number|up to (?:one|two|three|four|five)|one|two|three|four|five)\b/i.exec(line);
  if (!m) return null;
  const lines = text.split('\n').map((l) => l.replace(/\([^)]*\)/g, '').trim());
  const at = lines.findIndex((l) => l && l.endsWith(line.trim()));
  const modes: string[] = [];
  // an option may have a name in front: "• Prismari Charm — Draw a card."
  for (let i = at + 1; at >= 0 && lines[i]?.startsWith('•'); i++) modes.push(lines[i].replace(/^•\s*(?:[A-Z][^—.:]{0,40} — )?/, ''));
  if (!modes.length) return null;
  const how = m[1].toLowerCase();
  // each mode past the first costs extra with escalate
  const pick = how === 'one or both' ? 2 : how === 'one or more' || how === 'any number' ? (/\bescalate\b/i.test(text) ? 1 : modes.length) : COUNT[how.replace('up to ', '')];
  return { pick: Math.min(pick, modes.length), modes };
}

/** An instant or sorcery's own "choose" line. */
export const spellModes = (def: CardDef): Modes | null => {
  const f = frontFace(def);
  if (!/\b(Instant|Sorcery)\b/.test(f.typeLine)) return null;
  const text = f.oracleText ?? '';
  return text.split('\n').reduce<Modes | null>((found, l) => found ?? (/^choose\b/i.test(l) ? modesOf(text, l.replace(/\([^)]*\)/g, '').trim()) : null), null);
};

/**
 * The bot's own part of a line that is mostly for the others: "each opponent
 * loses 2 life and you gain 2 life". Empty when there is none or it depends on
 * something we can't work out. `foes`: opponents still in the game.
 */
export function ownHalf(line: string, h: string, foes = 1): EffectCall[] {
  const same = /\beach opponent loses (\d+) life\b[^.]*\. you gain life equal to the (?:total )?life lost this way/i.exec(line);
  if (same) return [{ name: 'change_life', input: { player: 'me', amount: Number(same[1]) * foes } }];
  // sentence by sentence, without those it can't work out or needn't do
  const text = clean(line);
  const sentences = text.replace(TRIGGERED, '').split(/(?<=\.) /);
  // "sacrifice a creature. If you do, …": not without the rest
  const sure = sentences.filter((x, i) => !/^if you do\b/i.test(sentences[i + 1] ?? '') && (!/\b(if|unless|instead|otherwise|equal to|for each|x|where|that many|when you do|at the beginning of|secretly|starting with you|each player who|vote|may (sacrifice|discard|pay|put))\b/i.test(x) || /^search your library/i.test(x)));
  const out = sure.length === sentences.length ? callsFor(text, h) : sure.flatMap((x) => callsFor(x, h));
  return out;
}

/** "…for each creature you control": what is counted, and the line without it. */
export function forEach(line: string): { other: boolean; what: string; rest: string } | null {
  const m = /\s*\bfor each (other )?([a-z]+) you control\b/i.exec(line);
  return m ? { other: !!m[1], what: m[2], rest: line.replace(m[0], '') } : null;
}

/** "return target creature card from your graveyard to your hand": which cards, and where to. */
export function recursion(line: string): { type: string; filter: Filter; to: 'hand' | 'battlefield' } | null {
  if (/\bif\b/i.test(line)) return null; // it depends
  const m = /\breturn (?:up to one )?(another )?target ([^.]*?\bcard\b[^.]*?) from your graveyard to (your hand|the battlefield)\b/i.exec(line);
  const filter = m && readFilter(m[2]);
  return m && filter?.clear && !filter.rest ? { type: m[2].toLowerCase(), filter, to: /hand/i.test(m[3]) ? 'hand' : 'battlefield' } : null;
}

/** What one line of card text has the bot do (`h`: the card's handle; `about`: the card a trigger speaks of as "it"). */
export function callsFor(line: string, h: string, about = h): EffectCall[] {
  const out: EffectCall[] = [];
  const parts = ownParts(line);
  const search = searchOf(clean(line));
  // in the order of the text: "discard your hand, then draw seven cards"
  const add = (at: number, call: EffectCall) => out.push(Object.assign(call, { at }));
  let start = 0;
  for (const t of parts) {
    for (const m of t.matchAll(TOKENS)) {
      const name = m[5] ? `${m[5]}${m[3] && !/X/.test(m[3]) ? ` ${m[3].trim()}` : ''}` : tokenName(`${m[3] ?? ''}${m[4]}`);
      if (name) add(start + m.index, { name: 'create_token', input: { name, count: num(m[1]) } });
    }
    const draw = DRAW.exec(t);
    if (draw) add(start + draw.index, { name: 'draw', input: { because: h, count: num(draw[1]) } });
    const c = counterOn(t);
    if (c) add(start + COUNTERS.exec(t)!.index, { name: 'add_counter', input: { card: c.self ? (c.it ? about : h) : ANY_OF_MINE, kind: c.kind, amount: c.n }, ...(c.on ? { on: c.on, each: c.each } : {}) });
    const gain = GAIN.exec(t);
    if (gain) add(start + gain.index, { name: 'change_life', input: { player: 'me', amount: num(gain[1]) } });
    const lose = LOSE.exec(t);
    if (lose) add(start + lose.index, { name: 'change_life', input: { player: 'me', amount: -num(lose[1]) } });
    const hurt = HURT.exec(t);
    if (hurt) add(start + hurt.index, { name: 'change_life', input: { player: 'me', amount: -Number(hurt[1]) } });
    const mill = MILL.exec(t);
    if (mill) add(start + mill.index, { name: 'mill', input: { count: num(mill[1]) } });
    const discard = DISCARD.exec(t);
    if (discard) add(start + discard.index, { name: 'discard', input: { count: discard[1] ? num(discard[1]) : 99, ...(/random/i.test(discard[0]) ? { random: true } : {}) } });
    for (const [name, re] of [['sacrifice', SACRIFICE], ['bounce', BOUNCE]] as const) {
      const step = stepOf(t, re);
      if (step) add(start + re.exec(t)!.index, { name, input: { count: step.n }, on: step.on });
    }
    if (search && /\bsearch your library for\b/i.test(t)) {
      add(start + t.search(/\bsearch your library for\b/i), { name: 'search_library', input: { because: h, find: search.find, ...(search.count > 1 ? { count: search.count } : {}) } });
    }
    start += t.length + 1;
  }
  return (out as (EffectCall & { at: number })[]).sort((a, b) => a.at - b.at).map(({ at: _, ...call }) => call);
}

/** "You may sacrifice a creature. If you do, draw two cards.": what to pay, and for what. Null for anything else. */
export function optionOf(line: string): { pay: Payment; then: string } | null {
  const m = /^(?:when(?:ever)?\b[^,]*, |at\b[^,]*, )?you may ([^.]+)\. (?:if|when) you do, (.+)$/i.exec(clean(line));
  const pay = m && readPayment(m[1]);
  return m && pay ? { pay, then: m[2].charAt(0).toUpperCase() + m[2].slice(1) } : null;
}

/** "Each player sacrifices …": something the bot has to do too, but can't read. */
export function unreadShare(line: string): boolean {
  return clean(line)
    .replace(TRIGGERED, '')
    .split(/(?<=\.) /)
    .some((x) => /\beach player\b/i.test(x) && !/\b(damage|counters?) (to|on) (each|every)\b/i.test(x) && !ownParts(x).every((p) => fullyCovered(p)));
}

/** The line without an "if …" the bot can check, and the check. */
export const conditionOf = splitCondition;

/** Does this line affect other players (so the table needs telling)? */
export const touchesOthers = (line: string) =>
  /\b(each opponent|target opponent|target player|each (other )?player|that player|any target|target creature|target permanent|deals? \d+ damage|destroy|exile target|return target|counter target|loses? \d+ life)\b/i.test(line);

/** The tool calls a just-played card asks for. */
export const effectCalls = (def: CardDef, c: CardInstance, h: string, spell: boolean): string[] =>
  playText(def, c, spell).flatMap((l) => callsFor(l, h).filter((x) => !OWN_STEPS.has(x.name)).map(callText));

/**
 * What to do now that card `c` (handle `h`) has been played: tool calls for the
 * effects we recognise, plus the text itself for the rest.
 */
export function effectHints(def: CardDef, c: CardInstance, h: string, spell: boolean): string {
  const lines = playText(def, c, spell);
  if (!lines.length) return '';
  const calls = effectCalls(def, c, h, spell);
  const others = lines.filter(touchesOthers);
  const out = [`Its text: "${lines.join(' ').slice(0, 400)}"`];
  if (calls.length) out.push(`Now do what it says: ${calls.join('; ')}`);
  if (others.length) out.push('It affects other players or their cards: say in chat what should happen (name the target), since you can only touch your own cards.');
  if (!calls.length && !others.length) out.push('Do what it says with your tools, or skip it if no tool fits.');
  return out.join('\n');
}

/** Beginning-of-step abilities that happen on your own turn ("each opponent's upkeep" doesn't). */
const TURN_TRIGGER =
  /^at the beginning of ((your|each|each player's) (upkeep|draw step|precombat main phase|first main phase|postcombat main phase|end step)|combat on your turn|each combat)\b/i;

/** Is this line one of those? */
export const isTurnTrigger = (line: string) => TURN_TRIGGER.test(line.trim());

/** The bot's permanents' "At the beginning of …" abilities for its own turn. */
export function turnTriggerLines(s: GameState, me: PlayerId): { card: CardInstance; line: string }[] {
  const out: { card: CardInstance; line: string }[] = [];
  for (const id of s.battlefield) {
    const c = s.cards[id];
    const def = c && s.defs[c.defId];
    if (!def || c.controller !== me || c.faceDown) continue;
    const text = frontFace(def, c.transformed).oracleText ?? '';
    for (const line of text.split('\n')) {
      if (isTurnTrigger(line)) out.push({ card: c, line: line.trim() });
    }
  }
  return out;
}

/** The same abilities written out for a model that plays the whole turn itself. */
export function turnTriggers(s: GameState, me: PlayerId, book: HandleBook): string[] {
  return turnTriggerLines(s, me).map(({ card: c, line }) => {
    let k = book.num.get(c.id);
    if (k === undefined) book.num.set(c.id, (k = ++book.next));
    const calls = callsFor(line, `B${k}`).filter((x) => !OWN_STEPS.has(x.name)).map(callText);
    return `B${k} ${frontFace(s.defs[c.defId], c.transformed).name}: "${line}"${calls.length ? ` → ${calls.join('; ')}` : ''}`;
  });
}
