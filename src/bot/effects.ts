// Turning card text into next steps for the AI player. Small models cast a
// card and forget what it does, so after a play we read its oracle text for
// the common effects (tokens, card draw, counters, life, library searches)
// and spell them out as tool calls. Anything we can't map is quoted, with a
// reminder to tell the table when it affects other players.

import type { CardDef, CardInstance, GameState, PlayerId } from '../game/types';
import { frontFace, type HandleBook } from './view';

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, x: 1 };
const num = (w: string) => NUM[w.toLowerCase()] ?? (Number(w) || 1);
const COLORS = /\b(white|blue|black|red|green|colorless|colourless)\b/gi;

/** The text that matters right after a play: a spell's whole text, a permanent's "enters" abilities. */
export function playText(def: CardDef, c: CardInstance, spell: boolean): string[] {
  const text = frontFace(def, c.transformed).oracleText ?? '';
  const lines = text
    .split('\n')
    .map((l) => l.replace(/\([^)]*\)/g, '').trim()) // drop reminder text
    .filter(Boolean);
  // "Whenever another creature enters…" is about later arrivals, not this one
  return spell ? lines : lines.filter((l) => /^when(ever)?\b[^,]*\benters\b/i.test(l) && !/^whenever (another|an?|one or more)\b/i.test(l));
}

/** One tool call a card's text asks for. */
export interface EffectCall {
  name: string;
  input: Record<string, unknown>;
}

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

/** Where a "search your library" text puts the card. */
export function searchDest(text: string): 'battlefield_tapped' | 'battlefield' | 'graveyard' | 'hand' {
  const t = text.slice(Math.max(0, text.search(/\bsearch(es)? (your|their) library\b/i)));
  if (/onto the battlefield tapped/i.test(t)) return 'battlefield_tapped';
  if (/onto the battlefield/i.test(t)) return 'battlefield';
  return /into your graveyard/i.test(t) ? 'graveyard' : 'hand';
}

/** Does it come in tapped? Models set `tapped` at random, so the card's text decides ("unless…" leaves it to them). */
export function entersTapped(def: CardDef, asked: boolean): boolean {
  const line = (def.faces[0]?.oracleText ?? '').split('\n').find((l) => /\benters( the battlefield)? tapped\b/i.test(l));
  return !!line && (asked || !/\b(unless|if|may)\b/i.test(line));
}

const TOKENS = /\bcreates? (a|an|one|two|three|four|five|six|seven|x|\d+) (tapped )?((?:\d+|X)\/(?:\d+|X) )?([^.]*?) tokens?\b/gi;
const DRAW = /\bdraws? (a|an|one|two|three|four|five|x|\d+) cards?\b/i;
const COUNTERS = /\bput (a|an|one|two|three|four|five|x|\d+) ([+-]\d+\/[+-]\d+|[a-z]+) counters? on ([^.]*)/i;
const GAIN = /\byou gain (\d+|x|one|two|three|four|five) life\b/i;
/** Its own life loss: "you lose 2 life", "you draw two cards and lose 2 life". */
const LOSE = /\byou (?:draw[^.,]* and )?lose (\d+|x|one|two|three|four|five) life\b/i;
/** Someone else is the one drawing. */
const NOT_ME = /\b(its (controller|owner)|that (player|opponent)|(target|each|an) opponents?|they) (may )?draws?\b/i;

/** "Target player draws two cards and loses 2 life": the bot points it at itself. */
const forMe = (line: string) =>
  line.replace(/\btarget player draws\b([^.]*)/i, (_, rest: string) => `you draw${rest.replace(/\bloses\b/i, 'lose').replace(/\bgains\b/i, 'gain')}`);

/**
 * Lines that do nothing for the bot when the card is played: costs and options
 * it never uses (flashback, kicker), and notes about casting it.
 */
const IDLE =
  /^(flashback|(multi)?kicker|\w*cycling|split second|convoke|delve|improvise|affinity for|undaunted|entwine|escalate|buyback|overload|retrace|jump-start|foretell|madness|miracle|suspend|spectacle|surge|if this spell was kicked,)(?![^.]*\binstead\b)|^(strive — )?this spell (can't be countered|costs)\b/i;
const SEARCH = /\bsearch your library for ([^.,]*)/i;

/**
 * Do the calls from `callsFor` cover the whole line? True only when nothing but
 * filler is left once the recognised phrases are gone, so "draw two cards, then
 * discard a card" or "…if you control a Forest" is not mistaken for a plain draw.
 */
export function fullyCovered(line: string): boolean {
  if (/\bx\b/i.test(line)) return false;
  const rest = forMe(line)
    .replace(/\([^)]*\)/g, '')
    .replace(/^when(ever)? [^,]*\benters( the battlefield)?,/i, '')
    .replace(/^at the beginning of [^,]*,/i, '')
    .replace(TOKENS, '')
    .replace(/\bwith (flying|haste|trample|vigilance|lifelink|deathtouch|reach|menace|first strike|defender)((,| and) (flying|haste|trample|vigilance|lifelink|deathtouch|reach|menace|first strike|defender))*/gi, '')
    .replace(COUNTERS, '')
    .replace(LOSE, (m) => (/\bdraw/i.test(m) ? m.replace(/ and lose .*/i, '') : ''))
    .replace(DRAW, '')
    .replace(GAIN, '')
    .replace(SEARCH, '')
    .replace(/\b(scry|surveil) \d+\b/gi, '') // it leaves the cards where they are, which is allowed
    .replace(/\b(reveal|put) (it|them|that card|those cards)\b/gi, '')
    .replace(/\b(onto the battlefield( tapped)?|into your (hand|graveyard))\b/gi, '')
    .replace(/\bshuffle( your library)?\b/gi, '')
    .replace(/\b(you may|you|then|and|do so)\b/gi, '')
    .replace(/[\s.,]/g, '');
  return rest === '';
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
  if (/\b(if|unless|instead|equal to|for each|x)\b/i.test(line)) return [];
  const all = /\beach player loses (\d+) life\b/i.exec(line);
  return [...callsFor(line, h).filter((c) => c.name === 'change_life' || c.name === 'draw'), ...(all ? [{ name: 'change_life', input: { player: 'me', amount: -Number(all[1]) } }] : [])];
}

/** "…for each creature you control": what is counted, and the line without it. */
export function forEach(line: string): { other: boolean; what: string; rest: string } | null {
  const m = /\s*\bfor each (other )?([a-z]+) you control\b/i.exec(line);
  return m ? { other: !!m[1], what: m[2], rest: line.replace(m[0], '') } : null;
}

/** "return target creature card from your graveyard to your hand": which cards, and where to. */
export function recursion(line: string): { type: string; to: 'hand' | 'battlefield' } | null {
  const m = /\breturn (?:up to one )?target ([a-z ]*?)\s*card from your graveyard to (your hand|the battlefield)\b/i.exec(line);
  return m ? { type: m[1].toLowerCase(), to: /hand/i.test(m[2]) ? 'hand' : 'battlefield' } : null;
}

/** Tool calls for one line of card text (`h`: the card's handle). */
export function callsFor(line: string, h: string): EffectCall[] {
  const out: EffectCall[] = [];
  const t = forMe(line.replace(/\s+/g, ' '));
  for (const m of t.matchAll(TOKENS)) {
    const name = tokenName(`${m[3] ?? ''}${m[4]}`);
    if (name) out.push({ name: 'create_token', input: { name, count: num(m[1]) } });
  }
  const draw = DRAW.exec(t);
  if (draw && !NOT_ME.test(t)) out.push({ name: 'draw', input: { because: h, count: num(draw[1]) } });
  const counters = COUNTERS.exec(t);
  if (counters) {
    const self = /\b(it|this creature|this artifact|this permanent|this enchantment)\b|~/i.test(counters[3]) || /^(it|that creature)$/i.test(counters[3].trim());
    out.push({ name: 'add_counter', input: { card: self ? h : ANY_OF_MINE, kind: counters[2], amount: num(counters[1]) } });
  }
  const gain = GAIN.exec(t);
  if (gain) out.push({ name: 'change_life', input: { player: 'me', amount: num(gain[1]) } });
  const lose = LOSE.exec(t);
  if (lose) out.push({ name: 'change_life', input: { player: 'me', amount: -num(lose[1]) } });
  const search = SEARCH.exec(t);
  if (search) {
    const what = search[1].replace(/\b(up to )?(a|an|one|two|three|\d+)\b/i, '').replace(/\bcards?\b/gi, '').trim();
    const count = /\b(two|2)\b/i.test(search[1]) ? 2 : 1;
    out.push({ name: 'search_library', input: { because: h, find: what, ...(count > 1 ? { count } : {}) } });
  }
  return out;
}

/** Does this line affect other players (so the table needs telling)? */
export const touchesOthers = (line: string) =>
  /\b(each opponent|target opponent|target player|each (other )?player|that player|any target|target creature|target permanent|deals? \d+ damage|destroy|exile target|return target|counter target|loses? \d+ life)\b/i.test(line);

/** The tool calls a just-played card asks for. */
export const effectCalls = (def: CardDef, c: CardInstance, h: string, spell: boolean): string[] =>
  playText(def, c, spell).flatMap((l) => callsFor(l, h).map(callText));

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
    const calls = callsFor(line, `B${k}`).map(callText);
    return `B${k} ${frontFace(s.defs[c.defId], c.transformed).name}: "${line}"${calls.length ? ` → ${calls.join('; ')}` : ''}`;
  });
}
