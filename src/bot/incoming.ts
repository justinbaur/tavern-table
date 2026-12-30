// What a spell or ability that someone points at the AI player does to it. At
// this table everyone carries out what happens to their own cards, so the bot
// reads the card and does its own part: buries the creature, takes the damage,
// discards. Pure: `GuidedPlay.struck` carries the result out.
//
// What the text leaves to the caster (a mode, X, how much damage is for whom)
// comes back as a question for them, never as a guess. What can't be read is
// listed in `unsure`, and the bot says so.

import { spellFace } from '../game/keywords';
import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { wiped, wipeOf } from './autopilot';
import { bySelf, callsFor, fullyCovered, isIdle, modesOf, ownParts, type EffectCall } from './effects';
import { numberOf, readFilter, thingOf, type Filter } from './filter';
import { frontFace } from './view';

export type Blow =
  | { kind: 'destroy' | 'exile' | 'hand' | 'blink' | 'give' | 'shuffle'; card: CardId }
  /** Put into its owner's library: 0 is the top. */
  | { kind: 'library'; card: CardId; index: number | 'bottom' }
  /** Sacrificed, countered: indestructible doesn't help. */
  | { kind: 'bury'; card: CardId }
  | { kind: 'damage'; card: CardId; n: number; exile?: boolean }
  /** -X/-X until end of turn. */
  | { kind: 'shrink'; card: CardId; n: number }
  | { kind: 'tap'; card: CardId; tapped: boolean }
  | { kind: 'counter'; card: CardId; counter: string; n: number }
  /** An Aura that keeps it from attacking or blocking: ability markers, which the bot goes by. */
  | { kind: 'mark'; card: CardId; marks: string[] }
  | { kind: 'life'; n: number }
  /** Steps `GuidedPlay.run` knows: draw, discard, sacrifice, mill, tokens, a search. */
  | { kind: 'do'; calls: EffectCall[] }
  | { kind: 'graveyard' }
  /** "Reveals their hand. You choose a nonland card": the caster picks. */
  | { kind: 'pick'; filter: Filter | null; exile: boolean }
  /** `pay`: what it may pay to keep the spell. */
  | { kind: 'counterspell'; pay: number };

export interface Reading {
  blows: Blow[];
  /** Sentences about the bot that it can't work out. */
  unsure: string[];
  /** The caster has to say something first. */
  ask?: { kind: 'mode'; options: string[] } | { kind: 'number'; what: string };
  /** Pointed at the bot, but it only does something to a permanent. */
  needsCard?: boolean;
}

/** What the caster answered. */
export interface Answers {
  mode?: number;
  n?: number;
}

export interface Shot {
  caster: PlayerId;
  /** The bot's permanent it's pointed at… */
  card?: CardInstance;
  /** …or the bot itself. */
  me: PlayerId;
}

/** No real line is longer. The text comes from the caster's browser, so it mustn't be able to keep the host busy. */
const MAX_LINE = 600;
const strip = (l: string) =>
  l
    .slice(0, MAX_LINE)
    .replace(/\([^)]*\)/g, '')
    // "Morbid — …", but not "Choose one —"
    .replace(/^(?!Choose)[A-Z][\w' ]{2,30} — (?=[A-Z])/, '')
    .replace(/\bamong (?:any number of|one, two, or three|one or two|up to \w+) targets\b/i, 'among any target').replace(/"[^"]*"/g, '""')
    .replace(/\s+/g, ' ')
    .trim();
const TARGET = /\b(?:up to (?:one|two|three|four|five|x) |any number of |one or two |(?:two|three|four|five|six|x) |each of (?:up to (?:one|two|three) )?)*(?:another |other )*target (?!player|opponent)/gi;
const AT_PLAYER = /\b(target (player|opponent)|any (other )?target|each (of your )?(other )?(player|opponent)s?|that player|defending player|target [\w ]+ or player)\b/i;
const num = (w: string) => numberOf(w);
/** Verbs that open a sentence about the caster: "Draw a card, then…". */
const CASTER_DOES = /^(draw|create|gain|lose|put|return|search|scry|surveil|discard|sacrifice|mill|choose|untap|add|reveal|look|shuffle|exile|investigate|you)\b/i;

/** "target" phrases in a sentence that could mean this card: the best match, replaced by IT. */
function pin(s: GameState, x: string, caster: PlayerId, c: CardInstance): { text: string; fits: boolean } | null {
  const any = /\bany (other )?target\b/i.exec(x);
  const found = [...x.matchAll(TARGET)].flatMap((m) => {
    const f = readFilter(x.slice(m.index + m[0].length));
    return !f || f.card || f.spell || f.whose === 'mine' ? [] : [{ from: m.index, to: x.length - f.rest.length, fits: f.test(thingOf(s, c, caster)) }];
  });
  const at = found.find((f) => f.fits) ?? (any ? { from: any.index, to: any.index + any[0].length, fits: true } : found[0]);
  return at ? { text: `${x.slice(0, at.from)}IT${x.slice(at.to)}`.replace(/\bIT or (?:a )?(?:player|planeswalker|opponent)\b/i, 'IT').replace(/(?:target (?:(?!target )[\w ])+?(?:, and|,| and) )+IT\b/, 'IT').replace(/\bIT(?:(?:, and|,| and) target [\w ]+)+/, 'IT'), fits: at.fits } : null;
}

/** Could this line of text be the one that's meant? */
function hits(s: GameState, line: string, shot: Shot): boolean {
  const wipe = !!wipeOf(line) || /\b(return|tap) (all|each)\b/i.test(line);
  if (!shot.card) return AT_PLAYER.test(line) || wipe || /\bcounter target\b/i.test(line);
  return !!pin(s, line, shot.caster, shot.card)?.fits || /\bcounter target\b/i.test(line);
}

/** What one sentence does to the card it's pointed at. Null when it isn't about the card. */
function toCard(s: GameState, t: string, card: CardInstance): Blow[] | 'unsure' | null {
  const id = card.id;
  const one = (kind: 'destroy' | 'exile' | 'hand' | 'blink' | 'give' | 'shuffle' | 'bury'): Blow[] => [{ kind, card: id }];
  if (!/\bIT\b/.test(t)) return null;
  if (/^(if|unless|when)\b|\binstead\b/i.test(t)) return 'unsure';
  // "Destroy target creature if it has mana value 2 or less."
  const cond = / if it has (.+?)\.?$/i.exec(t);
  if (cond) {
    const f = readFilter(`permanent with ${cond[1]}`);
    if (!f?.clear || f.rest) return 'unsure';
    if (!f.test(thingOf(s, card, card.controller))) return [];
  }
  const out: Blow[] = [];
  const dmg = /\b(\d+) damage to (?:each of )?IT\b/.exec(t);
  if (dmg) out.push({ kind: 'damage', card: id, n: Number(dmg[1]) });
  const held = /^IT can't (attack or block|attack|block)(?:, and its activated abilities can't be activated)?\.?$/i.exec(t);
  if (held) return [{ kind: 'mark', card: id, marks: held[1].split(' or ').map((w) => `Can't ${w.toLowerCase()}`) }];
  const pt = /\bIT (?:each )?gets? ([+-]\d+)\/([+-]\d+)/.exec(t);
  if (pt) {
    // what helps it, or only costs power, doesn't show on the table
    if (Number(pt[2]) < 0) out.push({ kind: 'shrink', card: id, n: -Number(pt[2]) });
    return out;
  }
  const c = /\b[Pp]uts? (\w+) ([+-]\d+\/[+-]\d+|[a-z]+(?: strike)?) counters? on (?:each of )?IT\b/.exec(t);
  if (c && Number.isFinite(num(c[1]))) out.push({ kind: 'counter', card: id, counter: c[2], n: num(c[1]) });
  if (/\bdestroys? IT\b/i.test(t)) out.push(...one('destroy'));
  else if (/\bexiles? IT\b/i.test(t)) out.push(...one(/\breturns? (it|IT|that card|them)\b[^.]*\bto the battlefield\b(?![^.]*\bat the beginning\b)/.test(t) ? 'blink' : 'exile'));
  else if (/\breturns? IT to (its|their) owner's hands?\b/i.test(t)) out.push(...one('hand'));
  else if (/\bIT's (owner|controller) sacrifices it\b|\bsacrifices? IT\b/i.test(t)) out.push(...one('bury'));
  else if (/\bowner of IT shuffles it into|\bIT's owner shuffles it into|\bshuffles? IT into\b/i.test(t)) out.push(...one('shuffle'));
  else if (/\bputs? (IT|it) (on|into)\b[^.]*\blibrary\b|\bputs? (IT|it) on [^.]*\btop or bottom\b/i.test(t)) {
    const deep = /\blibrary (second|third|fourth|fifth) from the top\b/i.exec(t)?.[1];
    // the owner's choice is the bot's: the top
    out.push({ kind: 'library', card: id, index: deep ? ['second', 'third', 'fourth', 'fifth'].indexOf(deep.toLowerCase()) + 1 : /\bbottom\b/i.test(t) && !/\btop or bottom\b|\bbottom or top\b/i.test(t) ? 'bottom' : 0 });
  } else if (/\bgains? control of IT\b/i.test(t)) out.push(...one('give'));
  const turn = /\b(tap|untap) IT\b/i.exec(t);
  if (turn) out.push({ kind: 'tap', card: id, tapped: turn[1].toLowerCase() === 'tap' });
  // the damage or counters may have been all of it
  if (out.length) return out;
  // "Untap that creature. It gains haste": nothing the table shows
  if (/^IT (gains?|has|have)\b(?! control)/.test(t) || /\bprevent\b/i.test(t)) return [];
  return 'unsure';
}

/** What one sentence does to the bot as a player, with its "target player" turned into "you". Null when it isn't about the bot. */
function toMe(s: GameState, t: string, shot: Shot): Blow[] | 'unsure' | null {
  if (!/\byour?\b/.test(t)) return null;
  const c = shot.card;
  const own = c && /\byou (gain|lose)s? life equal to (?:its|IT's|that [a-z]+'s) (power|toughness|mana value)\b/i.exec(t);
  if (own) {
    const thing = thingOf(s, c, shot.caster);
    const n = own[2].toLowerCase() === 'power' ? thing.power : own[2].toLowerCase() === 'toughness' ? thing.toughness : thing.manaValue;
    return [{ kind: 'life', n: own[1].toLowerCase() === 'gain' ? n : -n }];
  }
  if (/\bexiles? (all cards from )?(your|you's) graveyard\b/i.test(t)) return [{ kind: 'graveyard' }];
  if (/^(if|unless|when)\b|\b(unless|instead|equal to|for each|where|half|that many)\b/i.test(t)) return 'unsure';
  const out: Blow[] = [];
  const dmg = /\bdeals? (\d+) damage to\b[^.]*?\byou\b/i.exec(t) ?? /\b(\d+) damage to you\b/i.exec(t);
  let rest = t;
  if (dmg) {
    out.push({ kind: 'life', n: -Number(dmg[1]) });
    rest = t.replace(/^.*?\b\d+ damage to\b[^.]*?\byou\b/i, '').replace(/^(,? and|,? then|,)\s*/i, '');
    if (!/\byou\b/.test(rest)) return out;
  }
  // a sentence without a "you" in front is about the caster
  const line = CASTER_DOES.test(rest) && !/^you\b/i.test(rest) ? `an opponent ${rest.charAt(0).toLowerCase()}${rest.slice(1)}` : rest;
  const mine = ownParts(line).filter((p) => p.replace(/[\s.,]/g, ''));
  if (!mine.length || !mine.every((p) => fullyCovered(p))) return 'unsure';
  const calls = callsFor(line, '');
  return calls.length ? [...out, { kind: 'do', calls }] : out.length ? out : null;
}

const NUMBERED: [RegExp, string][] = [
  [/\bdamage divided\b/i, 'How much of the damage is for it?'],
  [/\bdamage equal to\b|\bfights?\b/i, 'How much damage is that?'],
  [/\bX\b/, 'How much is X?'],
];

/** With the number the caster gave. */
function withNumber(text: string, n: number): string {
  return text
    .replace(/\bdeals? \w+ damage divided as you choose among\b/gi, `deals ${n} damage to`)
    .replace(/\bdeals damage equal to [^.]*? to (?=(?:up to one |another )?target|any target|each)/gi, `deals ${n} damage to `)
    .replace(/\bfights (?=(?:up to one |another )?target)/gi, `deals ${n} damage to `)
    .replace(/,? where X is [^.]*/g, '')
    .replace(/\bX\b/g, String(n));
}

/** Read what these lines do to the bot. */
function read(s: GameState, lines: string[], shot: Shot, answers: Answers): Reading {
  const out: Reading = { blows: [], unsure: [] };
  const { caster, me, card } = shot;
  const relevant = lines.filter((l) => hits(s, l, shot)).join(' ');
  const ask = NUMBERED.find(([re]) => re.test(relevant));
  if (ask && answers.n === undefined) return { ...out, ask: { kind: 'number', what: ask[1] } };
  if (answers.n !== undefined) lines = lines.map((l) => withNumber(l, answers.n!));

  // "that creature" and "its controller" speak of what an earlier sentence targeted
  let pinned = false;
  let named = false;
  for (const line of lines) {
    const counter = /\bcounter target\b[^.]*?\bspell\b[^.]*?(?:\bunless its controller pays \{(\d+)\})?\./i.exec(`${line}.`);
    if (counter) {
      out.blows.push({ kind: 'counterspell', pay: Number(counter[1] ?? 0) });
      continue;
    }
    const hand = !card && /\breveals? their hand\b.*?\byou (?:may )?choose (?:an? )?(.+? card)\b.*?\b(discards?|exiles?)\b/i.exec(line);
    if (hand && AT_PLAYER.test(line)) {
      const f = readFilter(hand[1]);
      out.blows.push({ kind: 'pick', filter: f?.clear ? f : null, exile: /exile/i.test(hand[2]) });
      continue;
    }
    const wipe = !!wipeOf(line);
    if (wipe) {
      const { exile } = wipeOf(line)!;
      for (const c of wiped(s, me, line, caster)) out.blows.push({ kind: exile ? 'exile' : /\bdestroy\b/i.test(line) ? 'destroy' : 'bury', card: c.id });
    }
    const all = /\b(return|tap) (?:all|each) /i.exec(line);
    const what = all && readFilter(line.slice(all.index + all[0].length));
    if (all && what?.clear && !what.card) {
      for (const id of s.battlefield) {
        const c = s.cards[id];
        if (c?.controller !== me || !what.test(thingOf(s, c, caster))) continue;
        out.blows.push(/^tap$/i.test(all[1]) ? { kind: 'tap', card: id, tapped: true } : { kind: 'hand', card: id });
      }
    }

    for (const raw of line.split(/(?<=\.) (?=[A-Z])/)) {
      // "if that creature would die this turn, exile it instead" is about the damage before it
      if (/^if (that|the) [\w ]+ would (die|be put into)\b.*\bexile it instead\b/i.test(raw)) {
        for (const b of out.blows) if (b.kind === 'damage') b.exile = true;
        continue;
      }
      if (/^(it|they|those creatures?|that [a-z]+) can't be regenerated\b/i.test(raw)) continue;
      // the caster is "an opponent" to the bot, so what they do for themselves is left alone
      let x = raw;
      if (card) {
        const p = pin(s, raw, caster, card);
        if (p) {
          x = p.text;
          pinned = true;
        } else if (pinned) x = x.replace(/^(it|that (creature|permanent|artifact|enchantment|planeswalker|land|token))(?= )/i, 'IT').replace(/\b(destroy|exile|tap|untap|return) (it|that (?:creature|permanent|artifact|enchantment|planeswalker|land))\b/gi, '$1 IT');
      }
      x = x.replace(/\byour\b/gi, "an opponent's").replace(/\byou\b/gi, 'an opponent');
      if (card && pinned) x = x.replace(/\b(?:its|their|IT's|that (?:creature|permanent|artifact|enchantment|planeswalker|land|spell)'s) (?:controller|owner)(?!'s| of|s)\b/gi, (m, at: number) => (/^IT's/.test(m) && /^ (?:owner|controller)? ?(?:sacrifices|shuffles|puts) (?:it|IT)\b/i.test(x.slice(at + m.length)) ? m : 'you'));
      else if (!card) {
        const before = x;
        x = x.replace(/\b(?:target (?:player|opponent)|any (?:other )?target|each (?:of an opponent's )?(?:other )?(?:player|opponent)s?|target [\w ]+? or (?:player|opponent)|defending player)\b/gi, 'you');
        if (x !== before) named = true;
        if (named) x = x.replace(/\b(that (?:player|opponent)|they)\b/gi, 'you');
      }
      // "The owner of target permanent shuffles it into their library, then draws two cards."
      if (card && pinned) x = x.replace(/^the owner of IT shuffles it into their library(?:, then|\.$)/i, 'the owner of IT shuffles it into their library. you');
      if (/\byou\b/.test(x)) x = x.replace(/\bthey\b/gi, 'you').replace(/\btheir (hand|library|graveyard)\b/gi, 'your $1').replace(/\byou's (hand|library|graveyard)\b/gi, 'your $1');

      const a = card ? toCard(s, x, card) : null;
      const b = toMe(s, x.replace(/^the owner of IT [^.]*\. (?=you)/, ''), shot);
      if (!a && !b && /\binstead\b/i.test(raw)) out.unsure.push(raw);
      for (const r of [a, b]) {
        if (r === 'unsure') {
          if (!out.unsure.includes(raw)) out.unsure.push(raw);
        } else if (r) out.blows.push(...r);
      }
    }
  }
  if (!card && !out.blows.length && !out.unsure.length && lines.some((l) => /\btarget (?!player|opponent)/i.test(l))) out.needsCard = true;
  return out;
}

/** "Destroy target creature" out of "Whenever this creature attacks, destroy target creature." and "{1}{R}: …". */
const effectOf = (l: string) => l.replace(/^(?:[A-Z][\w' ]+ — )?(?:when(?:ever)?|at)\b[^,]*, (.)/i, (_, c: string) => c.toUpperCase()).replace(/^[^:".]{1,80}: (?=[A-Z])/, '');

/** What a card pointed at the bot does to it. `cast`: the card itself, for a permanent that names itself. */
export function incoming(s: GameState, def: CardDef, cast: Pick<CardInstance, 'transformed' | 'zone'>, shot: Shot, answers: Answers = {}): Reading {
  const shown = frontFace(def, cast.transformed);
  const spell = cast.zone === 'battlefield' ? undefined : spellFace(def);
  const faces = spell ? def.faces.filter((f) => /\b(Instant|Sorcery)\b/.test(f.typeLine)) : [shown];
  const choose = (options: string[][], names = options.map((o) => o.join(' '))): Reading => {
    if (options.length === 1) return read(s, options[0], shot, answers);
    const i = answers.mode;
    return i !== undefined && options[i] ? read(s, options[i], shot, answers) : { blows: [], unsure: [], ask: { kind: 'mode', options: names } };
  };
  const split = faces.map((f) => (f.oracleText ?? '').split('\n').map((l) => strip(spell ? l : bySelf(f, l))).filter((l) => l && !(isIdle(l) && !/\bcounter target\b/i.test(l))));

  if (spell) {
    // a split card is a choice between its halves
    const halves = split.filter((ls) => ls.some((l) => hits(s, l, shot)));
    if (halves.length > 1) return choose(halves);
    const lines = halves[0] ?? split.flat();
    const text = faces.map((f) => f.oracleText ?? '').join('\n');
    const at = lines.findIndex((l) => /^choose\b/i.test(l));
    const modal = at >= 0 ? modesOf(text, lines[at]) : null;
    if (modal) {
      const modes = modal.modes.filter((m) => hits(s, m, shot));
      if (modes.length) return choose(modes.map((m) => [strip(m)]));
    }
    return read(s, lines.filter((l) => !l.startsWith('•')), shot, answers);
  }
  // an Aura is about what it's put on
  if (shot.card && /\bAura\b/.test(shown.typeLine)) {
    const lines = split.flat().filter((l) => !/^enchant\b/i.test(l)).map((l) => effectOf(l).replace(/\byou control enchanted\b/i, 'Gain control of enchanted').replace(/\benchanted (creature|permanent|artifact|land|planeswalker|enchantment)\b/gi, 'target $1'));
    return read(s, lines, shot, answers);
  }
  // a permanent: the one ability that can be meant
  const abilities = split.flat().filter((l) => hits(s, l, shot) && !l.startsWith('•')).map((l) => [effectOf(l)]);
  return abilities.length ? choose(abilities) : { blows: [], unsure: [split.flat().join(' ') || shown.typeLine] };
}

/** A spell or ability someone pointed at the bot. */
export interface Aimed {
  from: PlayerId;
  card: CardId;
  players: PlayerId[];
  cards: CardId[];
  /** The log line that says so, so an undo can be noticed. */
  seq: number;
}

/** What the bot is waiting to hear from the caster before it can go on. */
export type Question = { aim: Aimed; answers: Answers; turn: number } & (
  | { kind: 'mode'; options: string[] }
  | { kind: 'number' }
  /** Which of these cards from its hand it has to give up. */
  | { kind: 'card'; cards: { id: CardId; name: string }[]; exile: boolean }
);

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth'];

/** Read a chat line as the answer to a question: a number, an option's place, or a card's id. Null when it's about something else. */
export function answerTo(q: Question, text: string): number | CardId | null {
  const t = text.toLowerCase();
  const said = /\b(\d{1,3})\b/.exec(t)?.[1] ?? /\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/.exec(t)?.[1];
  const n = said === undefined ? NaN : numberOf(said);
  if (q.kind === 'number') return Number.isFinite(n) ? n : null;
  const names = q.kind === 'mode' ? q.options : q.cards.map((c) => c.name);
  // "the second one" isn't the first
  const place = ORDINAL.findIndex((w, i) => i < names.length && new RegExp(`\\b${w}\\b`).test(t));
  const at = place >= 0 ? place : Number.isFinite(n) && n >= 1 && n <= names.length ? n - 1 : -1;
  const words = (x: string) => x.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter((w) => w.length >= 4);
  let i = at;
  if (q.kind === 'card') i = names.findIndex((x) => t.includes(x.toLowerCase()));
  if (i < 0) {
    // a word that only one of them has
    const fits = names.flatMap((x, k) => (words(x).some((w) => new RegExp(`(^|[^\\p{L}])${w.replace(/[^\p{L}\p{N}']/gu, '')}($|[^\\p{L}])`, 'u').test(t) && !names.some((y, j) => j !== k && y !== x && words(y).includes(w))) ? [k] : []));
    if (new Set(fits.map((k) => names[k])).size === 1) i = fits[0];
  }
  if (i < 0 && q.kind === 'card') i = at;
  return i < 0 ? null : q.kind === 'card' ? q.cards[i].id : i;
}
