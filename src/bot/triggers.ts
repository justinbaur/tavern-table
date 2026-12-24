// "Whenever another creature you control dies…", "…enters…" and "Whenever you
// cast…": which of an AI player's cards trigger. Nobody announces deaths and
// arrivals at the table, so they are read from what changed on the board; casts
// come from the bot's own play_card.

import { isCommander } from '../game/keywords';
import type { CardDef, CardFace, CardId, CardInstance, GameState, LogEntry, PlayerId } from '../game/types';
import { lineRoute } from './autopilot';
import { bySelf, conditionOf } from './effects';
import { readFilter, thingDef, thingOf, type Filter } from './filter';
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
  /** The card the ability calls "it" or "that creature", when that isn't the card it belongs to. */
  about?: CardId;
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
  /** "is put into a graveyard from the battlefield": not only creatures. */
  any?: boolean;
}

const strip = (l: string) => l.replace(/\([^)]*\)/g, '').trim();

/** Read a death trigger, or null when the line is something else or names a condition we can't check. */
export function deathTrigger(face: CardFace, raw: string): DeathTrigger | null {
  const line = strip(raw);
  const afterlife = /^afterlife (\d+)$/i.exec(line);
  const self: Dying = { self: true, other: false, kinds: [], whose: 'any' };
  if (afterlife) return { dying: [self], effect: `Create ${afterlife[1]} 1/1 white and black Spirit creature tokens with flying.`, together: false, once: false };

  const m = /^(?:[A-Z][\w' ]+ — )?when(?:ever)? ([^,]+?) (?:dies|die|(?:is|are) put into a graveyard from the battlefield), (.+)$/i.exec(bySelf(face, line));
  if (!m) return null;
  if (/^or\b/i.test(m[2])) return null; // "dies, or a creature card is put into …"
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
  return { dying, effect: m[2].replace(/\s*This ability triggers only once each turn\./i, ''), together, once, ...(/^when[^,]*\bput into a graveyard\b/i.test(line) ? { any: true } : {}) };
}

const typeOf = (s: GameState, c: CardInstance) => (c.faceDown || !s.defs[c.defId] ? 'Creature' : frontFace(s.defs[c.defId], c.transformed).typeLine);

function fits(s: GameState, d: Dying, watcher: CardInstance, dead: CardInstance): boolean {
  if (d.self) return dead.id === watcher.id;
  if (d.other && dead.id === watcher.id) return false;
  if (d.whose !== 'any' && (dead.controller === watcher.controller) !== (d.whose === 'mine')) return false;
  const type = typeOf(s, dead);
  const is = (w: string) => /^permanents?$/i.test(w) || new RegExp(`\\b${w.replace(/s$/i, '')}s?\\b`, 'i').test(type);
  return d.kinds.some((words) =>
    words.every((w) => (/^nontoken$/i.test(w) ? !dead.isToken : /^tokens?$/i.test(w) ? dead.isToken : /^non-?/i.test(w) ? !is(w.replace(/^non-?/i, '')) : is(w))),
  );
}

const mortal = (s: GameState, c: CardInstance) => /\b(Creature|Planeswalker)\b/.test(typeOf(s, c));

/** Permanents that went from the battlefield to a graveyard between two states. */
export function deaths(prev: GameState, now: GameState, fresh: LogEntry[]): CardInstance[] {
  // a token is deleted wherever it goes, so the log says where that was
  const buried = fresh.some((e) => e.tokensTo === 'graveyard');
  return prev.battlefield
    .map((id) => prev.cards[id])
    .filter((c) => {
      if (!c) return false;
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
      const n = dead.filter((x) => (t.any || mortal(prev, x)) && t.dying.some((d) => fits(prev, d, c, x))).length;
      if (n) out.push({ bot, card: id, name: face.name, effect: t.effect, times: t.together || t.once ? 1 : n, once: t.once, seq });
    }
  }
  return out;
}

// ---- arrivals and casting ----

export interface Watch {
  /** What has to arrive or be cast. */
  filter: Filter;
  effect: string;
  together: boolean;
  once: boolean;
  /** "When you cast this spell" */
  self?: boolean;
}

const ONCE = /\s*This ability triggers only once each turn\.|\s*Do this only once each turn\./i;
const watch = (filter: Filter, effect: string, together: boolean): Watch => ({ filter, effect: effect.replace(ONCE, ''), together, once: ONCE.test(effect) });

/** "Whenever another creature you control enters, …". Null for the card's own arrival (`playText` reads that) and for conditions we can't check. */
export function enterTrigger(face: CardFace, raw: string): Watch | null {
  const m = /^(?:[A-Z][\w' ]+ — )?(?:when this \w+ enters and )?whenever (?:this \w+ or (?=another ))?(a|an|another|one or more) (.+?) enters?(?: the battlefield)?(?: or (?:attacks|dies))?, (.+)$/i.exec(bySelf(face, strip(raw)));
  const f = m && readFilter(m[2]);
  if (!m || !f || !f.clear || f.rest || f.card || f.spell) return null;
  return watch({ ...f, other: f.other || /^another$/i.test(m[1]) }, m[3], /^one/i.test(m[1]));
}

/** "Whenever you cast an instant or sorcery spell, …" and "When you cast this spell, …". */
export function castTrigger(face: CardFace, raw: string): Watch | null {
  const m = /^(?:[A-Z][\w' ]+ — )?(?:when this \w+ enters and )?when(?:ever)? (?:you cast(?: or copy)?|a player casts) (?:(this spell)|(?:a|an|another) (.+?)), (.+)$/i.exec(bySelf(face, strip(raw)).replace(/\bnoncreature, nonland\b/i, 'noncreature'));
  const f = m && readFilter(m[1] ? 'spell' : m[2]);
  if (!m || !f || !f.clear || f.rest || (f.card && !f.spell)) return null;
  // "each of that player's opponents may draw a card"
  if (/\bthat player/i.test(m[3])) return null;
  return { ...watch(f, m[3], false), ...(m[1] ? { self: true } : {}) };
}

/** "Whenever this creature attacks, …", "Whenever you attack, …": what to do. Null for anything else, and for text the code can't do. */
export function attackEffect(face: CardFace, raw: string): { effect: string; you: boolean } | null {
  const m = /^(?:[A-Z][\w' ]+ — )?whenever (?:this \w+ (?:enters or )?attacks(?: or (?:dies|blocks))?|(you attack)), (.+)$/i.exec(bySelf(face, strip(raw)));
  return m ? { effect: m[2].replace(ONCE, ''), you: !!m[1] } : null;
}

/** The attack abilities to carry out once these attackers are declared. */
export function attackTriggers(s: GameState, bot: PlayerId, attackers: CardId[]): { card: CardId; effect: string }[] {
  const out: { card: CardId; effect: string }[] = [];
  for (const id of s.battlefield) {
    const c = s.cards[id];
    const def = c && s.defs[c.defId];
    if (!def || c.controller !== bot || c.faceDown) continue;
    for (const line of linesOf(def, c)) {
      const a = attackEffect(frontFace(def, c.transformed), line);
      if (a && (a.you || attackers.includes(id)) && !['model', 'skip'].includes(lineRoute(a.effect))) out.push({ card: id, effect: a.effect });
    }
  }
  return out;
}

/** Does the text speak of the card that set it off ("put a +1/+1 counter on it")? */
const ABOUT = /\b(on (it|that (creature|permanent|token|artifact)))\b/i;
/** Text that needs a model isn't worth its time on every arrival or spell. */
const doable = (w: Watch) => !['model', 'skip'].includes(lineRoute(w.effect)) && (!/^if\b/i.test(w.effect) || !!conditionOf(w.effect));

/** Permanents that weren't on the battlefield before. */
export const arrivals = (prev: GameState, now: GameState): CardInstance[] => {
  const before = new Set(prev.battlefield);
  return now.battlefield.filter((id) => !before.has(id)).map((id) => now.cards[id]).filter((c) => c && !c.faceDown);
};

/** The abilities of `bot`'s cards that these arrivals set off. Cards that arrive together see each other. */
export function enterTriggers(now: GameState, bot: PlayerId, came: CardInstance[], seq: number): Trigger[] {
  const out: Trigger[] = [];
  if (!came.length) return out;
  for (const c of now.battlefield.map((id) => now.cards[id])) {
    const def = c && now.defs[c.defId];
    if (!def || c.controller !== bot || c.faceDown) continue;
    const face = frontFace(def, c.transformed);
    for (const line of linesOf(def, c)) {
      const w = enterTrigger(face, line);
      if (!w || !doable(w)) continue;
      const hits = came.filter((x) => !(w.filter.other && x.id === c.id) && w.filter.test(thingOf(now, x, bot)));
      if (!hits.length) continue;
      const base = { bot, card: c.id, name: face.name, effect: w.effect, once: w.once, seq };
      if (ABOUT.test(w.effect) && !w.together) out.push(...(w.once ? hits.slice(0, 1) : hits).map((x) => ({ ...base, times: 1, about: x.id })));
      else out.push({ ...base, times: w.together || w.once ? 1 : hits.length });
    }
  }
  return out;
}

/** What casting `card` sets off: abilities of the bot's permanents that were already there, and the spell's own. */
export function castTriggers(s: GameState, bot: PlayerId, card: CardId, seq: number): Trigger[] {
  const cast = s.cards[card];
  const spell = cast && s.defs[cast.defId];
  if (!spell) return [];
  const out: Trigger[] = [];
  const add = (c: CardInstance, own: boolean) => {
    const def = s.defs[c.defId];
    if (!def || c.faceDown) return;
    const face = frontFace(def, c.transformed);
    for (const line of linesOf(def, c)) {
      const w = castTrigger(face, line);
      if (w && doable(w) && !!w.self === own && w.filter.test(thingDef(spell))) out.push({ bot, card: c.id, name: face.name, effect: w.effect, times: 1, once: w.once, seq });
    }
  };
  add(cast, true);
  for (const id of s.battlefield) if (id !== card && s.cards[id]?.controller === bot) add(s.cards[id], false);
  return out;
}
