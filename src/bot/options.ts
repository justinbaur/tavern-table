// "What you can do now": the legal-looking moves, worked out in code and put
// at the end of the briefing (and after each play), so even a very small
// model doesn't have to reason out land drops, mana, summoning sickness or
// who to attack.

import { ptBonus } from '../game/counters';
import { hasKeyword } from '../game/keywords';
import { isOut } from '../game/status';
import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { costNow, costValue, manaCostOf, manaSources, manaTotal, payWith, taxOf, usable } from './mana';
import { isSick } from './sickness';
import { buildView, frontFace, isInstantSpeed, isLand, ptLabel, type HandleBook } from './view';

export type MoveKind = 'land' | 'cast' | 'attack';

/** An attack waiting for the defender to settle blocks and damage. */
export interface PendingAttack {
  defender: PlayerId;
  /** Names are kept because a token that dies is deleted. */
  attackers: { id: CardId; name: string }[];
  /** The defender's life when the attack was declared. */
  life: number;
  /** The last log entry's `seq` when it was declared (the log itself gets trimmed). */
  seq: number;
}

/** What the bot did this turn, for the rules the board doesn't track. */
export interface TurnMemo {
  landPlayed: boolean;
  /** Kinds of move a pass_turn was already turned back for this turn. */
  nudged: Set<MoveKind>;
  /** Permanents that came under its control this turn (summoning sick). */
  entered: Set<CardId>;
  /** It declared an attack this turn. */
  attacked: boolean;
  /** Tool calls its played cards asked for that it hasn't made yet, e.g. `draw(because: "B6", count: 1)`. */
  owed: string[];
  /** Set by `attack`; the driver waits on it and reports the result. */
  pendingAttack: PendingAttack | null;
  /** Planeswalkers, triggers and abilities it already used (guided play). */
  activated: Set<string>;
  /** Creatures that already blocked this turn (guided play). */
  blocked: Set<CardId>;
  /** The last card it cast, for a counterspell. */
  cast: CardId | null;
  /** Damage on its creatures and toughness they lost until the end of the turn: the board doesn't show either. */
  hurt: Map<CardId, { damage: number; less: number }>;
  /** Coloured symbols of the spells planned after this one, so paying leaves their colours (guided play). */
  later: string[][];
  /** Plays the host took back: card names, 'attack' or `use:<activated key>`. Not made again this turn. */
  banned: Set<string>;
}

/** A copy to go back to. `banned` is shared on purpose: taking back an earlier play mustn't forget the later ones. */
export const cloneMemo = (m: TurnMemo): TurnMemo => ({
  ...m,
  nudged: new Set(m.nudged),
  entered: new Set(m.entered),
  owed: [...m.owed],
  pendingAttack: null,
  activated: new Set(m.activated),
  blocked: new Set(m.blocked),
  hurt: new Map(m.hurt),
  later: [],
});

export const newTurnMemo = (): TurnMemo => ({ landPlayed: false, nudged: new Set(), entered: new Set(), attacked: false, owed: [], pendingAttack: null, activated: new Set(), blocked: new Set(), cast: null, hurt: new Map(), later: [], banned: new Set() });

export const isCreature = (def: CardDef | undefined, c?: CardInstance) => !!def && /\bCreature\b/.test(frontFace(def, c?.transformed).typeLine);

/** Summoning sickness: a creature that came in this turn can't attack without haste. */
export function canAttack(s: GameState, c: CardInstance, memo: TurnMemo): boolean {
  const def = s.defs[c.defId];
  return isCreature(def, c) && !c.tapped && !c.faceDown && !hasKeyword(def, c, 'Defender') && !hasKeyword(def, c, "Can't attack") && !isSick(s, c, memo.entered);
}

export const castableNow = (def: CardDef, myMain: boolean) => myMain || isInstantSpeed(def);

/** Power and toughness as numbers (with P/T counters); a face-down card is a 2/2. */
export function ptNums(s: GameState, c: CardInstance): { p: number; t: number } {
  if (c.faceDown) return { p: 2, t: 2 };
  const f = frontFace(s.defs[c.defId], c.transformed);
  const b = ptBonus(c.counters);
  const n = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : 0);
  return { p: n(f.power) + b.p, t: n(f.toughness) + b.t };
}

function ref(s: GameState, book: HandleBook, c: CardInstance, prefix: string): string {
  let k = book.num.get(c.id);
  if (k === undefined) book.num.set(c.id, (k = ++book.next));
  return `${prefix}${k} ${s.defs[c.defId] ? frontFace(s.defs[c.defId], c.transformed).name : 'a card'}`;
}

export interface AttackPlan {
  target: PlayerId;
  /** Untapped creatures that could block. */
  blockers: CardInstance[];
  /** Attackers no blocker can kill while surviving. */
  safe: CardInstance[];
  /** Attackers some blocker would kill and survive. */
  risky: CardInstance[];
}

/** Could `b` block `a` at all? Knows flying, "can't be blocked" (also by small or big creatures) and "can't block". */
export function canBlock(s: GameState, a: CardInstance, b: CardInstance): boolean {
  const ad = s.defs[a.defId];
  const bd = s.defs[b.defId];
  const lines = (c: CardInstance, def: CardDef | undefined) => (c.faceDown || !def ? [] : (frontFace(def, c.transformed).oracleText ?? '').replace(/\([^)]*\)/g, '').split('\n').map((l) => l.trim()));
  if (hasKeyword(bd, b, "Can't block")) return false;
  if (lines(b, bd).some((l) => /^[^.,:]*\bcan't (attack or )?block\.?$/i.test(l))) return false;
  if (hasKeyword(ad, a, 'Flying') && !hasKeyword(bd, b, 'Flying') && !hasKeyword(bd, b, 'Reach')) return false;
  for (const l of lines(a, ad)) {
    if (/^[^.,:]*\bcan't be blocked\.?$/i.test(l)) return false;
    const m = /^[^.,:]*\bcan't be blocked by creatures with power (\d+) or (less|greater)/i.exec(l);
    if (m && (m[2].toLowerCase() === 'less' ? ptNums(s, b).p <= Number(m[1]) : ptNums(s, b).p >= Number(m[1]))) return false;
  }
  return true;
}

/** Would blocker `b` kill attacker `a` and live? */
function badBlock(s: GameState, a: CardInstance, b: CardInstance): boolean {
  if (!canBlock(s, a, b)) return false;
  const ap = ptNums(s, a);
  const bp = ptNums(s, b);
  const ad = s.defs[a.defId];
  const bd = s.defs[b.defId];
  const bKills = bp.p >= ap.t || (!!bd && !b.faceDown && hasKeyword(bd, b, 'Deathtouch') && bp.p > 0);
  const aKills = ap.p >= bp.t || (!!ad && !a.faceDown && hasKeyword(ad, a, 'Deathtouch') && ap.p > 0);
  return bKills && !aKills;
}

/**
 * Who to attack and with what: the opponent with the fewest untapped
 * blockers (then the lowest life), with each attacker marked safe or risky.
 */
export const attackPlan = (s: GameState, me: PlayerId, memo: TurnMemo): AttackPlan | null => attackPlans(s, me, memo)[0] ?? null;

/** The same for every opponent, best target first. */
export function attackPlans(s: GameState, me: PlayerId, memo: TurnMemo): AttackPlan[] {
  const ready = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === me && canAttack(s, c, memo));
  if (!ready.length) return [];
  const opponents = s.order.filter((id) => id !== me && s.players[id] && !isOut(s.players[id]));
  const blockersOf = (pid: PlayerId) =>
    s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === pid && !c.tapped && (c.faceDown || isCreature(s.defs[c.defId], c)));
  const plans = opponents.map((target) => {
    const blockers = blockersOf(target);
    const risky = ready.filter((a) => blockers.some((b) => badBlock(s, a, b)));
    return { target, blockers, risky, safe: ready.filter((a) => !risky.includes(a)) };
  });
  plans.sort((x, y) => y.safe.length - x.safe.length || x.blockers.length - y.blockers.length || s.players[x.target].life - s.players[y.target].life);
  return plans;
}

export function optionsText(s: GameState, me: PlayerId, book: HandleBook, memo: TurnMemo): string {
  const p = s.players[me];
  if (!p || s.phase !== 'playing') return '';
  const myTurn = s.turn.active === me;
  const myMain = myTurn && (s.turn.step === 'main1' || s.turn.step === 'main2');
  const hand = p.zones.hand.map((id) => s.cards[id]).filter((c) => c && s.defs[c.defId] && !memo.banned.has(s.defs[c.defId].name));
  const sources = manaSources(s, me, memo.entered);
  const mana = manaTotal(sources);
  const out = ['== What you can do now ==', `You have ${mana} mana available (untapped lands and other mana sources).`];

  if (myTurn) {
    const landsInHand = hand.filter((c) => isLand(s.defs[c.defId]));
    if (memo.landPlayed) out.push('Land: you already played your land this turn.');
    else if (!myMain) out.push('Land: you can play one in a main step.');
    else if (landsInHand.length) out.push(`Land: play one FIRST, before casting spells: ${landsInHand.map((c) => ref(s, book, c, 'H')).join('; ')}`);
    else out.push('Land: none in your hand.');
  }

  const affordable = hand
    .filter((c) => !isLand(s.defs[c.defId]) && castableNow(s.defs[c.defId], myMain))
    .filter((c) => payWith(costNow(s, c), usable(sources, s.defs[c.defId])));
  const command = p.zones.command
    .map((id) => s.cards[id])
    .filter((c) => c && s.defs[c.defId] && !memo.banned.has(s.defs[c.defId].name) && castableNow(s.defs[c.defId], myMain) && payWith(costNow(s, c), usable(sources, s.defs[c.defId])));
  const castList = [...affordable.map((c) => [c, 'H'] as const), ...command.map((c) => [c, 'C'] as const)]
    .sort(([a], [b]) => costValue(costNow(s, b)) - costValue(costNow(s, a)))
    .map(([c, pre]) => `${ref(s, book, c, pre)} ${manaCostOf(s.defs[c.defId]) ?? ''}${pre === 'C' && taxOf(s, c.owner) ? ` + {${taxOf(s, c.owner)}} commander tax` : ''}`.trim());
  out.push(castList.length ? `You can afford: ${castList.join('; ')} (play_card taps your mana sources for you)` : 'You can afford: nothing right now.');

  if (myTurn && (s.turn.step === 'main1' || s.turn.step === 'combat')) {
    const plan = memo.attacked ? null : attackPlan(s, me, memo);
    const sick = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === me && isSick(s, c, memo.entered));
    const pt = (c: CardInstance) => `${ref(s, book, c, 'B')} (${ptLabel(s.defs[c.defId], c) ?? '?'})`;
    if (memo.attacked) out.push('Attack: you already attacked this turn.');
    else if (!plan) out.push('Attack: nothing can attack.');
    else {
      const t = s.players[plan.target];
      const idx = s.order.indexOf(plan.target) + 1;
      out.push(`Best attack: P${idx} ${t.name} (life ${t.life}, ${plan.blockers.length} untapped creature${plan.blockers.length === 1 ? '' : 's'} that could block).`);
      out.push(plan.safe.length ? `Attack with: ${plan.safe.map(pt).join('; ')}` : 'Attack with: none of your creatures safely.');
      if (plan.risky.length) out.push(`Risky (a blocker would kill it and survive): ${plan.risky.map(pt).join('; ')}`);
    }
    if (sick.length) out.push(`Can't attack this turn (just arrived): ${sick.map((c) => ref(s, book, c, 'B')).join('; ')}`);
  }
  out.push(myTurn ? 'When you have nothing left to do, call pass_turn.' : 'If you do nothing, call done.');
  return out.join('\n');
}

/**
 * Obvious moves still open on the bot's own turn: a land it hasn't played, a
 * spell it can afford, or (before combat ends) a safe attack.
 */
export function movesLeft(s: GameState, me: PlayerId, book: HandleBook, memo: TurnMemo): { kind: MoveKind; text: string }[] {
  const p = s.players[me];
  if (!p || s.phase !== 'playing' || s.turn.active !== me) return [];
  const myMain = s.turn.step === 'main1' || s.turn.step === 'main2';
  const hand = p.zones.hand.map((id) => s.cards[id]).filter((c) => c && s.defs[c.defId] && !memo.banned.has(s.defs[c.defId].name));
  const sources = manaSources(s, me, memo.entered);
  const out: { kind: MoveKind; text: string }[] = [];
  const land = hand.find((c) => isLand(s.defs[c.defId]));
  if (myMain && !memo.landPlayed && land) out.push({ kind: 'land', text: `play your land ${ref(s, book, land, 'H')}` });
  const spells = hand.filter(
    (c) => !isLand(s.defs[c.defId]) && castableNow(s.defs[c.defId], myMain) && payWith(costNow(s, c), usable(sources, s.defs[c.defId])),
  );
  const commanders = p.zones.command
    .map((id) => s.cards[id])
    .filter((c) => c && s.defs[c.defId] && !memo.banned.has(s.defs[c.defId].name) && castableNow(s.defs[c.defId], myMain) && payWith(costNow(s, c), usable(sources, s.defs[c.defId])));
  const castable = [...spells.map((c) => ref(s, book, c, 'H')), ...commanders.map((c) => ref(s, book, c, 'C'))];
  if (castable.length) out.push({ kind: 'cast', text: `cast ${castable.join(' or ')}` });
  if (!memo.attacked && (s.turn.step === 'main1' || s.turn.step === 'combat')) {
    const plan = attackPlan(s, me, memo);
    if (plan?.safe.length) {
      out.push({
        kind: 'attack',
        text: `attack P${s.order.indexOf(plan.target) + 1} ${s.players[plan.target].name} with ${plan.safe.map((c) => ref(s, book, c, 'B')).join(', ')}`,
      });
    }
  }
  return out;
}

/** The full briefing: the game, then what you can do now. */
export function briefing(s: GameState, me: PlayerId, book: HandleBook, memo: TurnMemo): string {
  const opts = optionsText(s, me, book, memo);
  return `${buildView(s, me, { book }).text}${opts ? `\n\n${opts}` : ''}`;
}
