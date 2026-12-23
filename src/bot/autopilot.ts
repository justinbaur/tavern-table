// The AI player's standard plays, worked out in code: which land, which spells,
// what to remove, who to attack. Pure functions, no model.
//
// Where there is a real choice they return several reasonable options, best
// first. Bad ones are never listed: a 2B model picks the first option most of
// the time, so the list itself has to be safe, and option 1 is what gets played
// when no model answers.

import { hasKeyword } from '../game/keywords';
import { isOut } from '../game/status';
import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { callsFor, entersTapped, forEach, fullyCovered, isIdle, playText, recursion, spellModes, touchesOthers } from './effects';
import { costNow, costValue, manaCostOf, manaSources, manaTotal, parseCost, payWith, sourceOf, tapManaAbility, type Cost, type ManaSource } from './mana';
import { attackPlans, castableNow, isCreature, ptNums, type AttackPlan, type TurnMemo } from './options';
import { frontFace, isInstantSpeed, isLand } from './view';

const defOf = (s: GameState, c: CardInstance): CardDef | undefined => s.defs[c.defId];
const textOf = (def: CardDef, c?: CardInstance) => (frontFace(def, c?.transformed).oracleText ?? '').replace(/\([^)]*\)/g, '');
const costOf = (def: CardDef): Cost => parseCost(manaCostOf(def));

export const opponentsOf = (s: GameState, me: PlayerId) => s.order.filter((id) => id !== me && s.players[id] && !isOut(s.players[id]));
export const controlledBy = (s: GameState, pid: PlayerId) => s.battlefield.map((id) => s.cards[id]).filter((c) => c?.controller === pid);
export const creaturesOf = (s: GameState, pid: PlayerId) => controlledBy(s, pid).filter((c) => c.faceDown || isCreature(defOf(s, c), c));
export const powerOf = (s: GameState, pid: PlayerId) => creaturesOf(s, pid).reduce((n, c) => n + ptNums(s, c).p, 0);

// ---- what a card is for ----

/**
 * - develop: just cast it (permanents, card draw, tokens, ramp)
 * - removal: wants an opponent's permanent (or a player) as its target
 * - wipe: hits every creature
 * - modal: "choose one", decided when it's cast (`goodModes`)
 * - hold: pointless in the bot's own main phase (counterspells, pump) or beyond us (X spells)
 */
export type Role = 'develop' | 'removal' | 'wipe' | 'modal' | 'hold';

const REMOVAL =
  /\b(destroy|exile|return) (up to one )?(another )?target (?!card|spell|[^.]*\b(you control|cards?)\b)[^.]*\b(creature|permanent|artifact|enchantment|planeswalker)s?\b|\bdeals? \d+ damage to (any target|target (?!player|opponent)[^.]*)|\btarget creature gets -\d+\/-\d+/i;
const FACE = /\bdeals? (\d+) damage to (any target|target (player|opponent)|[^.]*player)/i;
const WIPE = /\b(destroy|exile) all\b|\bdamage to each creature\b|\ball creatures get -/i;
const BAD_AURA = /\benchanted (creature|permanent)\b[^.]*(can't|doesn't untap|gets -|loses)/i;

export function roleOf(def: CardDef): Role {
  const type = frontFace(def).typeLine;
  const text = textOf(def);
  if (/\{[XYZ]\}/.test(manaCostOf(def) ?? '')) return 'hold';
  if (spellModes(def)) return 'modal';
  if (/\bAura\b/.test(type)) return BAD_AURA.test(text) ? 'removal' : 'develop';
  if (!/\b(Instant|Sorcery)\b/.test(type)) return 'develop';
  if (WIPE.test(text)) return 'wipe';
  if (REMOVAL.test(text)) return 'removal';
  if (/\bcounter target\b/i.test(text)) return 'hold';
  if (/\btarget creature\b[^.]*\b(gets \+|gains?)\b/i.test(text)) return 'hold';
  return 'develop';
}

const isPermanent = (def: CardDef) => !/\b(Instant|Sorcery)\b/.test(frontFace(def).typeLine);

const isRamp = (def: CardDef) =>
  !isLand(def) && (!!tapManaAbility(frontFace(def).oracleText) || /\bsearch your library for [^.]*\b(land|forest|plains|island|swamp|mountain)\b[^.]*battlefield/i.test(textOf(def)));

// ---- lands ----

/** The land to play: whichever lets it cast the most now, then taplands when that costs nothing, then missing colours. */
export function pickLand(s: GameState, me: PlayerId, memo: TurnMemo): CardInstance | null {
  const hand = s.players[me].zones.hand.map((id) => s.cards[id]).filter((c) => c && defOf(s, c));
  const lands = hand.filter((c) => isLand(defOf(s, c)!) && !memo.banned.has(defOf(s, c)!.name));
  if (!lands.length) return null;
  const sources = manaSources(s, me, memo.entered);
  const have = new Set(controlledBy(s, me).flatMap((c) => (defOf(s, c) ? (sourceOf(c, defOf(s, c)!, new Set())?.colors ?? []) : [])));
  const pips = hand.flatMap((c) => costOf(defOf(s, c)!).pips);
  const score = (c: CardInstance) => {
    const def = defOf(s, c)!;
    const src = sourceOf(c, def, new Set());
    const tapped = entersTapped(def, false);
    const now = spellLines(s, me, memo, tapped || !src ? sources : [...sources, src])[0]?.mana ?? 0;
    const missing = pips.filter((p) => !p.some((x) => have.has(x)) && p.some((x) => src?.colors.includes(x))).length;
    return now * 100 + missing * 10 + (tapped ? 5 : 0) + (src?.colors.length ?? 0);
  };
  return lands.map((c) => ({ c, n: score(c) })).sort((a, b) => b.n - a.n)[0].c;
}

// ---- spells ----

/** One way to spend this turn's mana. */
export interface SpellLine {
  cards: CardInstance[];
  mana: number;
  score: number;
}

/** Cards it could cast right now, of the given roles, from hand and command zone. */
export function castable(s: GameState, me: PlayerId, memo: TurnMemo, roles: Role[], sources = manaSources(s, me, memo.entered)): CardInstance[] {
  const p = s.players[me];
  const main = s.turn.active === me && (s.turn.step === 'main1' || s.turn.step === 'main2');
  return [...p.zones.hand, ...p.zones.command]
    .map((id) => s.cards[id])
    .filter((c) => {
      const def = c && defOf(s, c);
      if (!def || isLand(def) || !manaCostOf(def) || memo.banned.has(def.name)) return false;
      return roles.includes(roleOf(def)) && castableNow(def, main) && !!payWith(costNow(s, c), sources);
    });
}

/** How much a spell is worth to the bot, on top of the mana it uses. */
function spellValue(s: GameState, me: PlayerId, c: CardInstance): number {
  const def = defOf(s, c)!;
  const lands = controlledBy(s, me).filter((x) => defOf(s, x) && isLand(defOf(s, x)!)).length;
  let n = 0;
  if (isRamp(def)) n += lands < 5 ? 15 : -5;
  if (isCreature(def)) {
    const f = frontFace(def);
    n += (Number(f.power) || 0) + (Number(f.toughness) || 0) / 2 + (/\bFlying\b/.test(f.oracleText ?? '') ? 2 : 0);
  } else if (playText(def, c, true).some((l) => callsFor(l, '').length)) n += 4;
  if (c.zone === 'command') n += 5;
  // "you lose 2 life" at 2 life
  const life = playText(def, c, !isPermanent(def)).flatMap((l) => callsFor(l, '')).reduce((sum, x) => sum + (x.name === 'change_life' ? Number(x.input.amount) : 0), 0);
  if (life < 0 && s.players[me].life + life <= 0) n -= 1000;
  // an Aura needs something to sit on
  if (/\bAura\b/.test(def.typeLine) && !creaturesOf(s, me).length) n -= 1000;
  return n;
}

/**
 * Sets of spells it can pay for together, best first. Only full sets: one that
 * could still fit another spell is never listed.
 */
export function spellLines(s: GameState, me: PlayerId, memo: TurnMemo, sources = manaSources(s, me, memo.entered)): SpellLine[] {
  const cards = castable(s, me, memo, ['develop'], sources)
    .map((c) => ({ c, cost: costNow(s, c), v: spellValue(s, me, c) }))
    .filter((x) => x.v > -500)
    .sort((a, b) => costValue(b.cost) * 10 + b.v - (costValue(a.cost) * 10 + a.v))
    .slice(0, 8);
  const budget = manaTotal(sources);
  const fits = new Set<number>();
  for (let m = 1; m < 1 << cards.length; m++) {
    const set = cards.filter((_, i) => m & (1 << i));
    const cost = { generic: set.reduce((n, x) => n + x.cost.generic, 0), pips: set.flatMap((x) => x.cost.pips) };
    if (costValue(cost) <= budget && payWith(cost, sources)) fits.add(m);
  }
  const seen = new Set<string>();
  return [...fits]
    .filter((m) => !cards.some((_, i) => !(m & (1 << i)) && fits.has(m | (1 << i))))
    .map((m) => {
      const set = cards.filter((_, i) => m & (1 << i));
      const mana = set.reduce((n, x) => n + costValue(x.cost), 0);
      // mana makers first, so what follows can use them
      const order = [...set].sort((a, b) => Number(isRamp(defOf(s, b.c)!)) - Number(isRamp(defOf(s, a.c)!)) || costValue(b.cost) - costValue(a.cost));
      return { cards: order.map((x) => x.c), mana, score: mana * 10 + set.reduce((n, x) => n + x.v, 0) };
    })
    .sort((a, b) => b.score - a.score)
    .filter((l) => {
      const key = l.cards.map((c) => c.defId).sort().join();
      return seen.has(key) ? false : (seen.add(key), true);
    });
}

/** The lines worth asking about: those that use nearly as much mana as the best one. */
export const closeLines = (lines: SpellLine[]) => lines.filter((l) => l.mana >= lines[0].mana - 1).slice(0, 3);

// ---- targets ----

/** Roughly how much an opponent's permanent matters. */
export function threat(s: GameState, c: CardInstance): number {
  const def = defOf(s, c);
  if (c.faceDown || !def) return 2;
  const { p, t } = ptNums(s, c);
  const body = isCreature(def, c) ? p * 1.5 + t / 2 + (hasKeyword(def, c, 'Flying') ? 2 : 0) : 1;
  return body + (c.isToken ? 0 : def.cmc / 2);
}

/** Below this it's better to keep the removal spell. */
const WORTH_REMOVING = 5;

export type Target = { card: CardInstance } | { player: PlayerId };

/** Opponents' permanents this text may target and that are worth it, best first; or a player it would finish off. */
export function targetsFor(s: GameState, me: PlayerId, text: string, minThreat = WORTH_REMOVING): Target[] {
  const foes = opponentsOf(s, me);
  const face = FACE.exec(text);
  const dead = face && foes.find((id) => s.players[id].life <= Number(face[1]));
  if (dead) return [{ player: dead }];
  const dmg = Number(/\bdeals? (\d+) damage\b/i.exec(text)?.[1] ?? /\bgets -\d+\/-(\d+)/i.exec(text)?.[1] ?? Infinity);
  const pow = /\bpower (\d+) or (less|greater)\b/i.exec(text);
  const clause = /\btarget ([^.,]*)/i.exec(text)?.[1] ?? '';
  const types = /\b(any target|permanent)\b/i.test(text) || BAD_AURA.test(text) ? null : ['creature', 'artifact', 'enchantment', 'planeswalker'].filter((x) => new RegExp(`\\b${x}`, 'i').test(clause));
  return foes
    .flatMap((id) => controlledBy(s, id))
    .filter((c) => {
      const def = defOf(s, c);
      const type = def && !c.faceDown ? frontFace(def, c.transformed).typeLine : 'Creature';
      const creature = /\bCreature\b/.test(type);
      if (def && isLand(def) && !creature) return false;
      if (types ? !types.some((x) => new RegExp(`\\b${x}\\b`, 'i').test(type)) : (Number.isFinite(dmg) || BAD_AURA.test(text)) && !creature) return false;
      if (def && !c.faceDown) {
        if (hasKeyword(def, c, 'Hexproof') || hasKeyword(def, c, 'Shroud')) return false;
        if (/\bdestroy\b/i.test(text) && hasKeyword(def, c, 'Indestructible')) return false;
      }
      const n = ptNums(s, c);
      if (creature && n.t > dmg) return false;
      if (pow && (pow[2].toLowerCase() === 'less' ? n.p > Number(pow[1]) : n.p < Number(pow[1]))) return false;
      return threat(s, c) >= minThreat;
    })
    .sort((a, b) => threat(s, b) - threat(s, a))
    .slice(0, 3)
    .map((card) => ({ card }));
}

/** Does this text need an opponent's permanent, or a player, as a target? */
export const wantsTarget = (text: string) => REMOVAL.test(text) || BAD_AURA.test(text) || FACE.test(text);

/**
 * How guided play carries out one line of card text:
 * - skip: nothing to do (an option it doesn't use, a scry)
 * - code: fully understood
 * - count: the same, times something it counts ("for each creature you control")
 * - regrow: brings back a card from its own graveyard
 * - target: picks an opponent's permanent (or a player) and asks them in chat to do it
 * - wipe: moves its own creatures and asks everyone else to
 * - announce: tells the table what should happen
 * - model: beyond the code, so the model gets a try (`hardCard`)
 *
 * The coverage report (tools/ai/coverage.ts) uses this too, so it can't drift from what the bot does.
 */
export type LineRoute = 'skip' | 'code' | 'count' | 'regrow' | 'target' | 'wipe' | 'announce' | 'model';

export function lineRoute(line: string): LineRoute {
  if (isIdle(line)) return 'skip';
  const calls = callsFor(line, '');
  if (calls.length && fullyCovered(line)) return 'code';
  const each = forEach(line);
  if (each && calls.length === 1 && fullyCovered(each.rest)) return 'count';
  if (recursion(line)) return 'regrow';
  if (wantsTarget(line)) return 'target';
  if (WIPES.test(line)) return 'wipe';
  return touchesOthers(line) ? 'announce' : 'model';
}

// ---- wiping the board ----

const WIPES = /\b(destroy|exile) all (creatures|artifacts|enchantments|planeswalkers)(?: with power (\d+) or (less|greater))?(?=[.,]|$)/i;

/** Which of a player's permanents a "destroy all …" line takes ("all creatures with power 4 or greater"), leaving out indestructible ones. */
export function wiped(s: GameState, pid: PlayerId, line: string): CardInstance[] {
  const m = WIPES.exec(line);
  if (!m) return [];
  const type = m[2].slice(0, -1);
  const hit = (c: CardInstance) => (type === 'creature' && c.faceDown ? true : new RegExp(`\\b${type}\\b`, 'i').test((!c.faceDown && defOf(s, c) && frontFace(defOf(s, c)!, c.transformed).typeLine) || ''));
  return controlledBy(s, pid)
    .filter(hit)
    .filter((c) => !m[3] || (m[4].toLowerCase() === 'less' ? ptNums(s, c).p <= Number(m[3]) : ptNums(s, c).p >= Number(m[3])))
    .filter((c) => m[1].toLowerCase() === 'exile' || !hasKeyword(defOf(s, c), c, 'Indestructible'));
}

// ---- choosing modes ----

export interface GoodMode {
  /** Its place on the card. */
  at: number;
  text: string;
  value: number;
  target?: Target;
}

/** The options of a "choose one" worth taking now, best first. `any`: it must choose, so small targets and text for the model count too. */
export function goodModes(s: GameState, me: PlayerId, modes: string[], any = false): GoodMode[] {
  const foes = opponentsOf(s, me);
  const lost = (id: PlayerId, line: string) => wiped(s, id, line).reduce((n, c) => n + threat(s, c), 0);
  const rate = (text: string): Pick<GoodMode, 'value' | 'target'> | null => {
    const calls = callsFor(text, '');
    switch (lineRoute(text)) {
      case 'code':
        return { value: calls.reduce((n, c) => n + (c.name === 'draw' ? 4 * Number(c.input.count) : c.name === 'create_token' ? 3 * Number(c.input.count) : c.name === 'search_library' ? 5 : c.name === 'change_life' ? Number(c.input.amount) / 3 : creaturesOf(s, me).length ? 2 : 0), 0) };
      case 'count':
        return { value: 4 };
      case 'regrow':
        return regrowable(s, me, recursion(text)!).length ? { value: 5 } : null;
      case 'target': {
        const target = targetsFor(s, me, text, any ? 0 : undefined)[0];
        return target ? { value: 'player' in target ? 1000 : threat(s, target.card) + 3, target } : null;
      }
      case 'wipe': {
        const gain = Math.max(0, ...foes.map((id) => lost(id, text))) - lost(me, text);
        return gain >= 5 ? { value: gain } : null;
      }
      case 'announce':
        return { value: /\bsacrifices? a creature\b/i.test(text) && !foes.some((id) => creaturesOf(s, id).length) ? 0 : 3 };
      case 'model':
        return any ? { value: 0 } : null;
      default:
        return null;
    }
  };
  return modes
    .flatMap((text, at) => {
      const r = rate(text);
      return r && (any || r.value > 0) ? [{ at, text, ...r }] : [];
    })
    .sort((a, b) => b.value - a.value);
}

/** Cards in its graveyard that "return target creature card from your graveyard…" could bring back, biggest first. */
export function regrowable(s: GameState, me: PlayerId, back: { type: string }, not?: CardId): CardInstance[] {
  const words = back.type.split(/\s+or\s+/).filter((w) => w && w !== 'permanent');
  return s.players[me].zones.graveyard
    .map((x) => s.cards[x])
    .filter((c) => {
      const type = defOf(s, c)?.typeLine ?? '';
      if (c.id === not || (back.type === 'permanent' && /\b(Instant|Sorcery)\b/.test(type))) return false;
      return !words.length || words.some((w) => w.split(' ').every((x) => new RegExp(`\\b${x}\\b`, 'i').test(type)));
    })
    .sort((a, b) => defOf(s, b)!.cmc - defOf(s, a)!.cmc);
}

/** Is a board wipe worth it: do opponents have clearly more power out? */
export const wipeWorthIt = (s: GameState, me: PlayerId) => Math.max(0, ...opponentsOf(s, me).map((id) => powerOf(s, id))) >= powerOf(s, me) + 5;

// ---- attacking ----

export interface AttackChoice {
  target: PlayerId;
  attackers: CardInstance[];
  /** Enough to finish them even if every blocker stops its best attacker. */
  lethal: boolean;
}

/** Attacks worth making, best first. One entry (or a lethal one) needs no thought. */
export function attackChoices(s: GameState, me: PlayerId, memo: TurnMemo): AttackChoice[] {
  const plans = attackPlans(s, me, memo);
  const power = (c: CardInstance) => ptNums(s, c).p;
  const all = (p: AttackPlan) => [...p.safe, ...p.risky].filter((c) => power(c) > 0);
  for (const p of plans) {
    const through = all(p).map(power).sort((a, b) => b - a).slice(p.blockers.length).reduce((a, b) => a + b, 0);
    if (through > 0 && through >= s.players[p.target].life) return [{ target: p.target, attackers: all(p), lethal: true }];
  }
  // could they kill us back? then only creatures that don't tap to attack go
  const danger = opponentsOf(s, me).reduce((n, id) => n + powerOf(s, id), 0) >= s.players[me].life;
  const goes = (c: CardInstance) => {
    const def = defOf(s, c)!;
    if (power(c) <= 0) return false;
    if (danger && !hasKeyword(def, c, 'Vigilance')) return false;
    return !(power(c) <= 1 && tapManaAbility(frontFace(def, c.transformed).oracleText)); // mana creatures stay home
  };
  return plans.map((p) => ({ target: p.target, attackers: p.safe.filter(goes), lethal: false })).filter((x) => x.attackers.length);
}

// ---- abilities ----

export interface AbilityUse {
  card: CardInstance;
  /** What it does, without the cost. */
  text: string;
  /** Loyalty change for a planeswalker, otherwise null. */
  loyalty: number | null;
  /** Sources to tap (the card itself included for {T}). */
  tap: CardId[];
}

/** Loyalty is kept as counters; the runner puts the printed number on when it arrives. */
export const loyaltyOf = (c: CardInstance) => c.counters.loyalty ?? 0;

/** Planeswalker abilities it can use, highest plus first. */
export function loyaltyAbilities(s: GameState, c: CardInstance): AbilityUse[] {
  const def = defOf(s, c);
  if (!def || c.faceDown || !/\bPlaneswalker\b/.test(frontFace(def, c.transformed).typeLine)) return [];
  const out: AbilityUse[] = [];
  for (const line of textOf(def, c).split('\n')) {
    const m = /^\s*\[?([+−–-]?)(\d+)\]?:\s*(.+)/.exec(line);
    if (!m) continue;
    const n = Number(m[2]) * (m[1] && m[1] !== '+' ? -1 : 1);
    if (loyaltyOf(c) + n >= 0) out.push({ card: c, text: m[3].trim(), loyalty: n, tap: [] });
  }
  return out.sort((a, b) => b.loyalty! - a.loyalty!);
}

/** "{2}, {T}: Draw a card.": an ability `spareAbilities` can pay for and carry out in full, or null. */
export function spareAbility(line: string): { cost: string; text: string; taps: boolean } | null {
  const m = /^\s*((?:\{[^}]+\}(?:, )?)+): (.+)/.exec(line);
  if (!m || /\{[XQE]\}/.test(m[1]) || /^Add\b/.test(m[2]) || !fullyCovered(m[2]) || !callsFor(m[2], '').length) return null;
  return { cost: m[1], text: m[2].trim(), taps: m[1].includes('{T}') };
}

/** Abilities that cost only mana and/or {T} and that we know how to carry out in full, for mana left at the end of the turn. */
export function spareAbilities(s: GameState, me: PlayerId, memo: TurnMemo): AbilityUse[] {
  const out: AbilityUse[] = [];
  for (const c of controlledBy(s, me)) {
    const def = defOf(s, c);
    if (!def || c.faceDown) continue;
    for (const line of textOf(def, c).split('\n')) {
      const a = spareAbility(line);
      if (!a) continue;
      const { taps } = a;
      if (taps && (c.tapped || (isCreature(def, c) && memo.entered.has(c.id) && !hasKeyword(def, c, 'Haste')))) continue;
      const pay = payWith(
        parseCost(a.cost.replace('{T}', '')),
        manaSources(s, me, memo.entered).filter((x: ManaSource) => !taps || x.id !== c.id),
      );
      if (pay) out.push({ card: c, text: a.text, loyalty: null, tap: taps ? [...pay, c.id] : pay });
    }
  }
  return out;
}

export const instantOnly = (s: GameState, cards: CardInstance[]) => cards.filter((c) => defOf(s, c) && isInstantSpeed(defOf(s, c)!));
