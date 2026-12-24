// The AI player's standard plays, worked out in code: which land, which spells,
// what to remove, who to attack. Pure functions, no model.
//
// Where there is a real choice they return several reasonable options, best
// first. Bad ones are never listed: a 2B model picks the first option most of
// the time, so the list itself has to be safe, and option 1 is what gets played
// when no model answers.

import { hasKeyword, isCommander } from '../game/keywords';
import { isOut } from '../game/status';
import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { bySelf, callsFor, conditionOf, entryOf, extraCost, forEach, fullyCovered, isIdle, optionOf, ownHalf, playText, readPayment, recursion, searchOf, spellModes, touchesOthers, unreadShare, type Payment } from './effects';
import { numberOf, readCondition, readFilter, thingDef, thingOf, type Condition, type Filter } from './filter';
import { costNow, costValue, manaAbility, manaCostOf, manaSources, manaTotal, painWith, parseCost, payWith, sourceOf, spentWith, usable, type Cost, type ManaSource } from './mana';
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
const FACE = /\bdeals? (\d+) damage to (any target|target (player|opponent)|(?!each |creature|you\b)[^.]*player)/i;
const WIPE = /\b(destroy|exile) all\b(?! [\w' ]*graveyards?\b)|\b(destroy|exile) each (nonland |non\w+ )?(permanent|creature)|\bdamage to each (non\w+ |attacking |other )?creature\b|\ball (other )?creatures get -/i;
const BAD_AURA = /\benchanted (creature|permanent)\b[^.]*(can't (?!be (blocked|the target|countered|sacrificed))|doesn't untap|gets -|loses)/i;

export function roleOf(def: CardDef): Role {
  const type = frontFace(def).typeLine;
  const text = textOf(def);
  if (/\{[XYZ]\}/.test(manaCostOf(def) ?? '') || extraCost(def) === null) return 'hold';
  if (/^Spree\b/m.test(text)) return 'hold'; // every option costs more mana
  if (spellModes(def)) return 'modal';
  if (/\bAura\b/.test(type)) return BAD_AURA.test(text) ? 'removal' : 'develop';
  if (!/\b(Instant|Sorcery)\b/.test(type)) return 'develop';
  if (text.split('\n').some(unreadShare)) return 'hold';
  // a wipe it can't read ("creatures that aren't enchanted") would leave the table guessing about its own cards
  if (WIPE.test(text)) return text.split('\n').some(wipeOf) ? 'wipe' : 'hold';
  const aims = aimsOf(text);
  if (aims.some((a) => !a.mine) || (REMOVAL.test(text) && /\bany target\b/i.test(text))) return 'removal';
  // a spell to copy, change or bounce: there is none when it acts
  if (/\bcounter target\b|\btarget (?:[\w-]+ ){0,4}spell\b/i.test(text)) return 'hold';
  if (/\btarget creature\b[^.]*\b(gets \+|gains?)\b/i.test(text)) return 'hold';
  return 'develop';
}

const isPermanent = (def: CardDef) => !/\b(Instant|Sorcery)\b/.test(frontFace(def).typeLine);

const isRamp = (def: CardDef) =>
  !isLand(def) && (!!manaAbility(frontFace(def).oracleText) || /\bsearch your library for [^.]*\b(land|forest|plains|island|swamp|mountain)\b[^.]*battlefield/i.test(textOf(def)));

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
    const tapped = comesIn(s, me, def, c.id).tapped;
    const now = spellLines(s, me, memo, tapped || !src ? sources : [...sources, src])[0]?.mana ?? 0;
    const missing = pips.filter((p) => !p.some((x) => have.has(x)) && p.some((x) => src?.colors.includes(x))).length;
    return now * 100 + missing * 10 + (tapped ? 5 : 0) + (src?.colors.length ?? 0);
  };
  return lands.map((c) => ({ c, n: score(c) })).sort((a, b) => b.n - a.n)[0].c;
}

/**
 * How a card of its own comes in right now: tapped or not, what it pays for
 * that, and with which counters. Text it can't read counts as tapped.
 */
export function comesIn(s: GameState, me: PlayerId, def: CardDef, id?: CardId): { tapped: boolean; life: number; reveal: CardId | null; counters: { kind: string; n: number }[] } {
  const e = entryOf(def);
  const out = { tapped: typeof e.tapped === 'boolean' ? e.tapped : !e.tapped.unless(s, me, id), life: 0, reveal: null as CardId | null, counters: e.counters };
  if (!out.tapped) return out;
  // with life to spare, a land that can be used at once is worth it
  if (e.life && s.players[me].life - e.life >= 10) return { ...out, tapped: false, life: e.life };
  const show = e.reveal && s.players[me].zones.hand.find((x) => x !== id && defOf(s, s.cards[x]) && e.reveal!.test(thingDef(defOf(s, s.cards[x])!)));
  return show ? { ...out, tapped: false, reveal: show } : out;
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
      return roles.includes(roleOf(def)) && castableNow(def, main) && !!payWith(costNow(s, c), usable(sources, def)) && (extraCost(def) === undefined || !!wayToPay(s, me, extraCost(def)!, c.id));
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
  const extra = extraCost(def) && wayToPay(s, me, extraCost(def)!, c.id);
  if (extra) n -= priceOf(s, me, extra, c.id);
  // "target creature you control" needs one
  if (!isPermanent(def) && playText(def, c, true).some((l) => aimsOf(l).some((a) => a.mine && !ownTargets(s, me, a, c.id).length))) n -= 1000;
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
    if (costValue(cost) <= budget && payWith(cost, usable(sources, ...set.map((x) => defOf(s, x.c))))) fits.add(m);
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

/** One "target …" in a text: what it may be, and whether the bot means one of its own. */
export interface Aim {
  filter: Filter;
  mine: boolean;
}

/** What good things look like, after or before "target creature". */
const HELPS_AFTER = /^[^.]*?\b(gets \+|gains? (?!control)|has base power|can't be blocked|phases out(?! until)|becomes? an? (artifact|creature)\b)|^\. (it|that creature|they|each of (them|those creatures)) (gets? \+|gains?|phases? out)/i;
const HELPS_BEFORE = /(\buntap (up to \w+ )?|\+\d\/\+\d counters? on (up to one )?|\bdouble the (power|toughness)[^.]* of |\+\d\/\+\d counters among [^.]*|\bcopy of |\bcopies of |\b(shield|hexproof|indestructible|flying|lifelink|deathtouch|trample|reach|vigilance|double strike|first strike) counters? on (up to one )?|\bprevent [^.]*\bdealt to |\bregenerate |\battach [^.]* to )$/i;

/** Every permanent a text targets, in order. Cards in graveyards, spells and players aren't permanents. */
export function aimsOf(text: string): Aim[] {
  const out: Aim[] = [];
  // it never pays for kicker
  const plain = text.replace(/"[^"]*"/g, '""').replace(/\bIf this spell was kicked,[^.]*\./gi, '');
  for (const m of plain.matchAll(/\b((?:an)?other )?target (?!player|opponent)/gi)) {
    const filter = readFilter(plain.slice(m.index + m[0].length));
    if (!filter || filter.card || filter.spell) continue;
    if (m[1]) filter.other = true;
    const mine = filter.whose === 'mine' || (filter.whose === 'any' && (HELPS_AFTER.test(filter.rest) || HELPS_BEFORE.test(plain.slice(0, m.index))));
    out.push({ filter, mine });
  }
  return out;
}

/** Its own permanents an aim allows, best first. */
export const ownTargets = (s: GameState, me: PlayerId, a: Aim, not?: CardId): CardInstance[] =>
  controlledBy(s, me)
    .filter((c) => !(a.filter.other && c.id === not) && a.filter.test(thingOf(s, c, me)))
    .sort((x, y) => threat(s, y) - threat(s, x));

/** Opponents' permanents this text may target and that are worth it, best first; or a player it would finish off. */
export function targetsFor(s: GameState, me: PlayerId, text: string, minThreat = WORTH_REMOVING, aim = aimsOf(text).find((a) => !a.mine)): Target[] {
  const foes = opponentsOf(s, me);
  const face = FACE.exec(text);
  const dead = face && foes.find((id) => s.players[id].life <= Number(face[1]));
  if (dead) return [{ player: dead }];
  const aura = BAD_AURA.test(text);
  if (!aim && !aura && !/\bany target\b/i.test(text)) {
    // damage only a player can take
    const weakest = face && [...foes].sort((a, b) => s.players[a].life - s.players[b].life)[0];
    return weakest ? [{ player: weakest }] : [];
  }
  // damage one of its own creatures deals is as much as its strongest has
  const fist = /\b(damage equal to its power|fights?)\b/i.test(text) ? Math.max(0, ...creaturesOf(s, me).map((c) => ptNums(s, c).p)) : Infinity;
  const shrink = /\bputs? (\w+) -1\/-1 counters? on (?:up to one )?target\b/i.exec(text);
  const dmg = Number(/\bdeals? (\d+) damage\b/i.exec(text)?.[1] ?? /\bgets -\d+\/-(\d+)/i.exec(text)?.[1] ?? (shrink ? numberOf(shrink[1]) : fist));
  const enchant = aura && /\bEnchant (.+)/i.exec(text)?.[1];
  const lands = /\bland\b/i.test(aim?.filter.text.replace(/\bnonland\b/gi, '') ?? '');
  const test = aim ? aim.filter.test : (enchant && readFilter(enchant)?.test) || (() => true);
  return foes
    .flatMap((id) => controlledBy(s, id))
    .filter((c) => {
      const def = defOf(s, c);
      const type = def && !c.faceDown ? frontFace(def, c.transformed).typeLine : 'Creature';
      const creature = /\bCreature\b/.test(type);
      if (def && isLand(def) && !creature && !lands) return false;
      if (Number.isFinite(dmg) && !creature) return false;
      if (!test(thingOf(s, c, me))) return false;
      if (def && !c.faceDown) {
        if (hasKeyword(def, c, 'Hexproof') || hasKeyword(def, c, 'Shroud')) return false;
        if (/\bdestroy\b/i.test(text) && hasKeyword(def, c, 'Indestructible')) return false;
      }
      return !(creature && ptNums(s, c).t > dmg) && threat(s, c) >= minThreat;
    })
    .sort((a, b) => threat(s, b) - threat(s, a))
    .slice(0, 3)
    .map((card) => ({ card }));
}

/** Does this text need an opponent's permanent, or a player, as a target? */
export const wantsTarget = (text: string) => REMOVAL.test(text) || BAD_AURA.test(text) || FACE.test(text) || aimsOf(text).length > 0;

/**
 * How guided play carries out one line of card text:
 * - skip: nothing to do (an option it doesn't use, a scry)
 * - code: fully understood
 * - count: the same, times something it counts ("for each creature you control")
 * - regrow: brings back a card from its own graveyard
 * - option: pays for something if that's worth it ("you may sacrifice a creature. If you do, …")
 * - target: picks the permanents (or a player) it means, names them, and asks their owners to do it
 * - wipe: moves its own permanents and asks everyone else to
 * - announce: tells the table what should happen
 * - model: beyond the code, so the model gets a try (`hardCard`)
 *
 * The coverage report (tools/ai/coverage.ts) uses this too, so it can't drift from what the bot does.
 */
export type LineRoute = 'skip' | 'code' | 'count' | 'regrow' | 'option' | 'target' | 'wipe' | 'announce' | 'model';

export function lineRoute(line: string): LineRoute {
  // a condition it can check is checked when the time comes
  const c = conditionOf(line);
  if (c) return lineRoute(c.rest);
  if (isIdle(line)) return 'skip';
  if (/\byou may (?!have\b)[^.]*\. (if|when) you do\b/i.test(line)) {
    const option = optionOf(line);
    return option && ['code', 'count', 'regrow', 'target'].includes(lineRoute(option.then)) ? 'option' : 'model';
  }
  const calls = callsFor(line, '');
  if (calls.length && fullyCovered(line)) return 'code';
  const each = forEach(line);
  if (each && calls.length === 1 && fullyCovered(each.rest)) return 'count';
  if (recursion(line)) return 'regrow';
  if (wipeOf(line)) return 'wipe';
  // "target player draws X cards" is for itself, so it has to know how many
  if (/\btarget player (draws|gains|creates)\b/i.test(line) && !ownHalf(line, '').length) return 'model';
  if (/\bbecomes? a copy of\b/i.test(line)) return 'model';
  // "put X +1/+1 counters on target creature you control", "for each of them, create a token": nobody else can do that for it
  const aims = aimsOf(line);
  if (aims.length && aims.every((a) => a.mine) && /\bX\b|\bthat many\b|\bcopy of that\b|\bcopies of\b/.test(line)) return 'model';
  if (wantsTarget(line)) return 'target';
  // a share of its own it can't work out, or a search
  if (unreadShare(line) || (!searchOf(line) && /\b(?<!may )search your library\b/i.test(line))) return 'model';
  return touchesOthers(line) ? 'announce' : 'model';
}

// ---- wiping the board ----

/** "Destroy all creatures and planeswalkers", "exile each nonland permanent with mana value 2 or less": what goes. Null for anything else. */
export function wipeOf(line: string): { exile: boolean; filter: Filter } | null {
  // damage and -X/-X kill what isn't tough enough
  const hurt = /\b(?:deals (\d+) damage to each |all (?=[^.]*? gets? -\d+\/-(\d+)))/i.exec(line);
  const hit = hurt && readFilter(line.slice(hurt.index + hurt[0].length).replace(/^other /, 'other '));
  if (hurt && hit) {
    const n = Number(hurt[1] ?? hurt[2]);
    if (!hit.clear || hit.card || !/^( and each (player|opponent|planeswalker)\b| gets? -|\.|$| until)/.test(hit.rest)) return null;
    return { exile: false, filter: { ...hit, test: (t) => hit.test(t) && /\bCreature\b/.test(t.type) && t.toughness <= n } };
  }
  const m = /\b(destroy|exile) (?:all|each) /i.exec(line);
  const filter = m && readFilter(line.slice(m.index + m[0].length));
  return m && filter && filter.clear && !filter.card && !filter.spell ? { exile: /^exile$/i.test(m[1]), filter } : null;
}

/** Which of a player's permanents such a line takes, leaving out indestructible ones. `by`: who plays it, for "creatures you don't control"; `not`: the card itself, for "all other creatures". */
export function wiped(s: GameState, pid: PlayerId, line: string, by: PlayerId = pid, not?: CardId): CardInstance[] {
  const w = wipeOf(line);
  if (!w) return [];
  return controlledBy(s, pid).filter((c) => !(w.filter.other && c.id === not) && w.filter.test(thingOf(s, c, by)) && (w.exile || !/\bdestroy\b/i.test(line) || !hasKeyword(defOf(s, c), c, 'Indestructible')));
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
  const lost = (id: PlayerId, line: string) => wiped(s, id, line, me).reduce((n, c) => n + threat(s, c), 0);
  const rate = (text: string): Pick<GoodMode, 'value' | 'target'> | null => {
    // nothing to counter when the bot acts
    if (/\bcounter target\b|\btarget (?:[\w-]+ ){0,4}spell\b/i.test(text)) return any ? { value: 0 } : null;
    const calls = callsFor(text, '');
    switch (lineRoute(text)) {
      case 'code':
        if (calls.some((c) => c.name === 'add_counter' && c.on && !controlledBy(s, me).some((x) => c.on!.test(thingOf(s, x, me))))) return any ? { value: 0 } : null;
        return { value: calls.reduce((n, c) => n + (c.name === 'draw' ? 4 * Number(c.input.count) : c.name === 'create_token' ? 3 * Number(c.input.count) : c.name === 'search_library' ? 5 : c.name === 'change_life' ? Number(c.input.amount) / 3 : c.name === 'discard' ? -2 * Math.min(3, Number(c.input.count)) : c.name === 'sacrifice' ? -4 : c.name === 'mill' || c.name === 'bounce' ? 0 : creaturesOf(s, me).length ? 2 : 0), 0) };
      case 'count':
        return { value: 4 };
      case 'option':
        return { value: 1 };
      case 'regrow':
        return regrowable(s, me, recursion(text)!).length ? { value: 5 } : null;
      case 'target': {
        // for its own creatures: only what the table can see changes anything
        if (aimsOf(text).length && aimsOf(text).every((a) => a.mine)) return aimsOf(text).every((a) => ownTargets(s, me, a).length) && (any || calls.length) ? { value: calls.length ? 2 : 0 } : null;
        const target = targetsFor(s, me, text, any ? 0 : undefined)[0];
        return target ? { value: 'player' in target ? (s.players[target.player].life <= Number(FACE.exec(text)?.[1] ?? 0) ? 1000 : Number(FACE.exec(text)?.[1] ?? 2)) : threat(s, target.card) + 3, target } : null;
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
export function regrowable(s: GameState, me: PlayerId, back: { filter: Filter }, not?: CardId): CardInstance[] {
  return s.players[me].zones.graveyard
    .map((x) => s.cards[x])
    .filter((c) => c.id !== not && defOf(s, c) && back.filter.test(thingDef(defOf(s, c)!)))
    .sort((a, b) => defOf(s, b)!.cmc - defOf(s, a)!.cmc);
}

/** Is a board wipe worth it: does an opponent lose clearly more than it does? */
export function wipeWorthIt(s: GameState, me: PlayerId, text = ''): boolean {
  const line = text.split('\n').find(wipeOf);
  if (!line) return Math.max(0, ...opponentsOf(s, me).map((id) => powerOf(s, id))) >= powerOf(s, me) + 5;
  const lost = (id: PlayerId) => wiped(s, id, line, me).reduce((n, c) => n + threat(s, c), 0);
  return Math.max(0, ...opponentsOf(s, me).map(lost)) >= lost(me) + 7;
}

// ---- giving something up ----

/** Its own permanents to sacrifice or return for a cost or an effect, the least useful first. */
export function giveUp(s: GameState, me: PlayerId, on: Filter, self?: CardId): CardInstance[] {
  const worth = (c: CardInstance) => {
    const def = defOf(s, c);
    const lands = controlledBy(s, me).filter((x) => defOf(s, x) && isLand(defOf(s, x)!)).length;
    // a tapped land first, and a source of mana only when there is plenty
    if (def && isLand(def)) return (lands > 7 ? 2 : 6) + (c.tapped ? 0 : 1);
    return threat(s, c) + (isCommander(s, c) ? 5 : 0) + (def && manaAbility(frontFace(def, c.transformed).oracleText) ? (lands > 6 ? 0 : 3) : 0);
  };
  return controlledBy(s, me)
    .filter((c) => !(on.other && c.id === self) && on.test(thingOf(s, c, me)))
    // not the card that asks for it, if there is another
    .sort((a, b) => Number(a.id === self) - Number(b.id === self) || worth(a) - worth(b));
}

/** Cards in its hand to discard, the least useful first: lands it has enough of, then what it can't use. */
export function discards(s: GameState, me: PlayerId, not?: CardId): CardInstance[] {
  const lands = controlledBy(s, me).filter((x) => defOf(s, x) && isLand(defOf(s, x)!)).length;
  const worth = (c: CardInstance) => {
    const def = defOf(s, c)!;
    if (isLand(def)) return lands >= 5 ? 0 : 6;
    return roleOf(def) === 'hold' || !manaCostOf(def) ? 1 : def.cmc > lands + 2 ? 2 : 3 + def.cmc / 4;
  };
  return s.players[me].zones.hand.map((id) => s.cards[id]).filter((c) => c && c.id !== not && defOf(s, c)).sort((a, b) => worth(a) - worth(b));
}

/** Roughly what a payment costs it, on the scale of `threat`. */
export function priceOf(s: GameState, me: PlayerId, p: Payment, self?: CardId): number {
  if (p.name === 'sacrifice') return giveUp(s, me, p.on!, self).slice(0, Number(p.input.count)).reduce((n, c) => n + threat(s, c) + (isCommander(s, c) ? 5 : 0), 0);
  if (p.name === 'discard') return 2 * Number(p.input.count);
  return -Number(p.input.amount) / 2;
}

/** The cheapest way to pay a cost that isn't mana, or null when it can't or it's too dear. */
export function wayToPay(s: GameState, me: PlayerId, ways: Payment[], self?: CardId): Payment | null {
  const can = (p: Payment) =>
    p.name === 'sacrifice'
      ? giveUp(s, me, p.on!, self).length >= Number(p.input.count)
      : p.name === 'discard'
        ? discards(s, me, self).length >= Number(p.input.count)
        : s.players[me].life + Number(p.input.amount) >= 5;
  const best = ways.filter(can).sort((a, b) => priceOf(s, me, a, self) - priceOf(s, me, b, self))[0];
  return best && priceOf(s, me, best, self) <= 5 * Math.max(1, Number(best.input.count ?? 1)) ? best : null;
}

/** Which of the cards a search may find to take. */
export function bestFinds(s: GameState, me: PlayerId, found: CardInstance[], to: 'hand' | 'graveyard' | 'battlefield' | 'battlefield_tapped' | 'top'): CardInstance[] {
  const mine = controlledBy(s, me).filter((c) => defOf(s, c));
  const hand = s.players[me].zones.hand.map((id) => s.cards[id]).filter((c) => defOf(s, c));
  const lands = mine.filter((c) => isLand(defOf(s, c)!)).length;
  const coming = lands + hand.filter((c) => isLand(defOf(s, c)!)).length;
  const have = mine.flatMap((c) => sourceOf(c, defOf(s, c)!, new Set())?.colors ?? []);
  const pips = hand.flatMap((c) => costOf(defOf(s, c)!).pips);
  const worth = (c: CardInstance) => {
    const def = defOf(s, c)!;
    if (isLand(def)) {
      const colors = sourceOf(c, def, new Set())?.colors ?? [];
      const missing = colors.filter((x) => !have.includes(x));
      return (coming < 4 ? 20 : 0) + pips.filter((p) => p.some((x) => missing.includes(x))).length * 2 + missing.length + colors.length / 10;
    }
    if (to === 'graveyard') return isCreature(def) ? def.cmc : -1;
    if (to === 'battlefield' || to === 'battlefield_tapped') return def.cmc;
    // something it can cast soon
    if (roleOf(def) === 'hold') return 0;
    return def.cmc <= lands + 2 ? 5 + def.cmc : 4 - (def.cmc - lands) / 10;
  };
  return [...found].sort((a, b) => worth(b) - worth(a));
}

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
    return !(power(c) <= 1 && manaAbility(frontFace(def, c.transformed).oracleText)); // mana creatures stay home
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
  /** Mana sources sacrificed for it. */
  spent?: CardId[];
  /** Life lost to painlands. */
  pain?: number;
  /** What else it costs. */
  pay?: Payment[];
  /** "Sacrifice this artifact" */
  gone?: boolean;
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

/** An ability the bot can pay for and carry out. */
interface Ability {
  /** Its mana cost. */
  cost: string;
  text: string;
  taps: boolean;
  gone: boolean;
  pay: Payment[];
  holds: Condition | null;
}

/** "{2}, {T}, Sacrifice this artifact: Draw a card.": an ability `spareAbilities` can use, or null. */
export function spareAbility(line: string): Ability | null {
  const m = /^\s*(?:[A-Z][\w' ]+ — )?([^":]+): (.+)/.exec(line);
  if (!m || /^Add\b/.test(m[2]) || /\{[XQE]\}/.test(m[1])) return null;
  const out: Ability = { cost: '', text: m[2].trim(), taps: false, gone: false, pay: [], holds: null };
  for (const part of m[1].split(/, /)) {
    if (/^(\{[^}]+\})+$/.test(part)) {
      if (part.includes('{T}')) out.taps = true;
      out.cost += part.replace('{T}', '');
    } else if (/^sacrifice this \w+$/i.test(part)) out.gone = true;
    else {
      const p = readPayment(part);
      if (!p) return null;
      out.pay.push(p);
    }
  }
  const only = /\s*Activate only (.+?)\.$/.exec(out.text);
  if (only) {
    out.text = out.text.slice(0, only.index);
    if (/^if /i.test(only[1])) {
      out.holds = readCondition(only[1].slice(3));
      if (!out.holds) return null;
    } else if (!/^(as a sorcery|once each turn|during your turn|as a sorcery and only once each turn)$/i.test(only[1])) return null;
  }
  const route = lineRoute(out.text);
  // only what changes something: a trick for its own creature is wasted at the end of the turn
  const useful = route === 'target' ? !aimsOf(out.text).some((a) => a.mine) : route === 'announce' ? /\beach (opponent|player)\b/i.test(out.text) : ['code', 'count', 'regrow'].includes(route);
  return useful ? out : null;
}

/** Does it only find a land ("{T}, Sacrifice this land: Search your library for a basic land card…")? */
const findsLand = (a: Ability) => {
  const x = searchOf(a.text);
  return !!x && !x.rest.replace(/[\s.]/g, '') && /^(hand|battlefield)/.test(x.to) && /\b(land|plains|island|swamp|mountain|forest)\b/i.test(x.find);
};

/**
 * Abilities worth using, best first, for mana left at the end of the turn. With
 * `early`, only fetching a land for no mana, which is best done before casting.
 */
export function spareAbilities(s: GameState, me: PlayerId, memo: TurnMemo, early = false): AbilityUse[] {
  const out: (AbilityUse & { value: number })[] = [];
  const sources = usable(manaSources(s, me, memo.entered));
  const lands = controlledBy(s, me).filter((x) => defOf(s, x) && isLand(defOf(s, x)!)).length;
  for (const c of controlledBy(s, me)) {
    const def = defOf(s, c);
    if (!def || c.faceDown) continue;
    for (const raw of textOf(def, c).split('\n')) {
      const a = spareAbility(bySelf(frontFace(def, c.transformed), raw));
      if (!a || (early && (a.cost || !a.gone || !findsLand(a))) || (a.holds && !a.holds(s, me, c.id))) continue;
      const { taps } = a;
      if (taps && (c.tapped || (isCreature(def, c) && memo.entered.has(c.id) && !hasKeyword(def, c, 'Haste')))) continue;
      const from = sources.filter((x: ManaSource) => (!taps && !a.gone) || x.id !== c.id);
      const pay = payWith(parseCost(a.cost), from);
      const ways = a.pay.map((p) => wayToPay(s, me, [p], c.id));
      if (!pay || ways.some((w) => !w)) continue;
      // giving something up has to be worth it
      const value = findsLand(a) ? (isLand(def) ? 20 : lands < 8 ? 7 : 1) : (goodModes(s, me, [a.text])[0]?.value ?? 0);
      const makesMana = isLand(def) || !!manaAbility(frontFace(def, c.transformed).oracleText);
      const price = a.pay.reduce((n, p) => n + priceOf(s, me, p, c.id), 0) + (a.gone ? (c.isToken && !isCreature(def, c) ? 0 : isLand(def) ? 5 : threat(s, c)) + (makesMana && lands < 7 && !findsLand(a) ? 5 : 0) : 0);
      if (value <= 0 || value <= price) continue;
      out.push({ card: c, text: a.text, loyalty: null, tap: taps ? [...pay, c.id] : pay, spent: spentWith(from, pay), pain: painWith(parseCost(a.cost), from, pay), pay: a.pay, gone: a.gone, value: value - price });
    }
  }
  return out.sort((a, b) => b.value - a.value).map(({ value: _, ...a }) => a);
}

export const instantOnly = (s: GameState, cards: CardInstance[]) => cards.filter((c) => defOf(s, c) && isInstantSpeed(defOf(s, c)!));
