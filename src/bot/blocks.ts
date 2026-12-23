// The AI player's blocks, worked out in code: what each fight would do, and one
// or two sensible ways to block. Pure functions, no model.
//
// It knows P/T with counters and the combat keywords (flying, reach, menace,
// first and double strike, trample, deathtouch, lifelink, indestructible). It
// can't see bonuses the board doesn't show, like an anthem's.

import { hasKeyword, isCommander } from '../game/keywords';
import type { CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { creaturesOf, threat } from './autopilot';
import { canBlock, ptNums } from './options';
import { frontFace } from './view';

export interface Block {
  attacker: CardId;
  /** Empty: it was blocked, but its blockers are gone. It still deals no damage (unless it has trample). */
  blockers: CardId[];
}

export interface Outcome {
  /** Damage to the bot that isn't commander damage. */
  damage: number;
  /** Commander damage, by the commander's owner. */
  cmd: Record<PlayerId, number>;
  /** The bot's creatures that die. */
  mine: CardId[];
  /** Attackers that die. */
  theirs: CardId[];
  /** Life from lifelink: the bot's, and the attacker's. */
  gain: number;
  theirGain: number;
}

interface Fighter {
  id: CardId;
  p: number;
  left: number;
  first: boolean;
  double: boolean;
  death: boolean;
  solid: boolean;
  link: boolean;
  trample: boolean;
  dead: boolean;
}

function fighter(s: GameState, c: CardInstance): Fighter {
  const def = s.defs[c.defId];
  const has = (w: string) => hasKeyword(def, c, w);
  const { p, t } = ptNums(s, c);
  return {
    id: c.id,
    p: Math.max(0, p),
    left: t,
    first: has('First strike'),
    double: has('Double strike'),
    death: has('Deathtouch'),
    solid: has('Indestructible'),
    link: has('Lifelink'),
    trample: has('Trample'),
    dead: false,
  };
}

/** What happens if these attackers are blocked like this. */
export function fight(s: GameState, attackers: CardInstance[], blocks: Block[]): Outcome {
  const out: Outcome = { damage: 0, cmd: {}, mine: [], theirs: [], gain: 0, theirGain: 0 };
  for (const card of attackers) {
    const a = fighter(s, card);
    const block = blocks.find((b) => b.attacker === card.id);
    const bs = (block?.blockers ?? []).map((id) => fighter(s, s.cards[id]));
    let through = 0;
    // first-strike damage, then the rest
    for (const early of [true, false]) {
      const strikes = (f: Fighter) => !f.dead && (f.double || f.first === early);
      const wounds = new Map<Fighter, number>();
      const deadly = new Set<Fighter>();
      const hit = (from: Fighter, to: Fighter, n: number) => {
        if (n <= 0) return;
        wounds.set(to, (wounds.get(to) ?? 0) + n);
        if (from.death) deadly.add(to);
      };
      if (strikes(a)) {
        let n = a.p;
        if (a.link) out.theirGain += block && !bs.some((b) => !b.dead) && !a.trample ? 0 : a.p;
        const standing = bs.filter((b) => !b.dead);
        for (const [i, b] of standing.entries()) {
          const lethal = a.death ? 1 : Math.max(0, b.left);
          // the last blocker takes what's left, unless it can trample over
          const dealt = i === standing.length - 1 && !a.trample ? n : Math.min(n, lethal);
          hit(a, b, dealt);
          n -= dealt;
        }
        if (!block || a.trample) through += n;
      }
      for (const b of bs) {
        if (!strikes(b)) continue;
        hit(b, a, b.p);
        if (b.link) out.gain += b.p;
      }
      for (const [f, n] of wounds) {
        f.left -= n;
        if (!f.solid && (f.left <= 0 || deadly.has(f))) f.dead = true;
      }
    }
    if (a.dead) out.theirs.push(a.id);
    out.mine.push(...bs.filter((b) => b.dead).map((b) => b.id));
    if (through > 0) {
      if (isCommander(s, card)) out.cmd[card.owner] = (out.cmd[card.owner] ?? 0) + through;
      else out.damage += through;
    }
  }
  return out;
}

export const totalDamage = (o: Outcome) => o.damage + Object.values(o.cmd).reduce((a, b) => a + b, 0);

/** Would the bot be out after this? */
export function wouldDie(s: GameState, me: PlayerId, o: Outcome): boolean {
  const p = s.players[me];
  return totalDamage(o) >= p.life + o.gain || Object.entries(o.cmd).some(([from, n]) => (p.cmdDamage[from] ?? 0) + n >= 21);
}

export interface BlockPlan {
  blocks: Block[];
  outcome: Outcome;
}

const worth = (s: GameState, id: CardId) => threat(s, s.cards[id]) + (isCommander(s, s.cards[id]) ? 3 : 0);
const sum = (s: GameState, ids: CardId[]) => ids.reduce((n, id) => n + worth(s, id), 0);

/** Pairs, for menace and gang blocks. */
const pairs = <T>(xs: T[]): T[][] => xs.flatMap((x, i) => xs.slice(i + 1).map((y) => [x, y]));

/**
 * One or two reasonable ways to block, best first: with even-or-better trades,
 * and (when that differs) only blocks that cost nothing. If that would be
 * lethal, whatever it takes to survive is added, cheapest creatures first.
 */
export function blockPlans(s: GameState, me: PlayerId, attackers: CardInstance[], used: ReadonlySet<CardId> = new Set()): BlockPlan[] {
  const ready = creaturesOf(s, me).filter((c) => !c.tapped && !used.has(c.id)).slice(0, 14);
  const menace = (a: CardInstance) => hasKeyword(s.defs[a.defId], a, 'Menace');
  /** Every way `free` could block `a`: alone, or in twos. */
  const ways = (a: CardInstance, free: CardInstance[], gangs: boolean): CardId[][] => {
    const can = free.filter((b) => canBlock(s, a, b)).map((b) => b.id);
    return [...(menace(a) ? [] : can.map((id) => [id])), ...(menace(a) || gangs ? pairs(can) : [])];
  };
  // damage matters more the lower its life is
  const care = 5 / Math.max(5, s.players[me].life);
  const free = (blocks: Block[]) => ready.filter((c) => !blocks.some((b) => b.blockers.includes(c.id)));
  const open = (blocks: Block[]) => attackers.filter((a) => !blocks.some((b) => b.attacker === a.id));

  const build = (trades: boolean): BlockPlan => {
    const blocks: Block[] = [];
    for (;;) {
      let best: { block: Block; score: number } | null = null;
      for (const a of open(blocks)) {
        const before = totalDamage(fight(s, [a], []));
        for (const blockers of ways(a, free(blocks), trades)) {
          const block = { attacker: a.id, blockers };
          const o = fight(s, [a], [block]);
          const lost = sum(s, o.mine);
          const won = sum(s, o.theirs);
          if (lost > (trades ? won : 0)) continue;
          // a second blocker has to earn its place: tricks punish gang blocks
          const score = won - lost + (before - totalDamage(o)) * care + (o.gain - o.theirGain) * care - (blockers.length > 1 && !menace(a) ? 1.5 : 0) - sum(s, blockers) * 0.01;
          if (score > 0 && (!best || score > best.score)) best = { block, score };
        }
      }
      if (!best) break;
      blocks.push(best.block);
    }
    return survive(blocks);
  };

  /** Add chump blocks until it lives; if that isn't enough, start over blocking the biggest hits. */
  const survive = (start: Block[]): BlockPlan => {
    let fallback: BlockPlan | null = null;
    for (const base of [start, []]) {
      const blocks = [...base];
      let outcome = fight(s, attackers, blocks);
      while (wouldDie(s, me, outcome)) {
        const now = totalDamage(outcome);
        const next = open(blocks)
          .flatMap((a) => ways(a, free(blocks), false).map((blockers) => ({ attacker: a.id, blockers })))
          .map((b) => ({ b, saves: now - totalDamage(fight(s, attackers, [...blocks, b])), cost: sum(s, b.blockers) }))
          .filter((x) => x.saves > 0)
          .sort((x, y) => y.saves - x.saves || x.cost - y.cost)[0];
        if (!next) break;
        blocks.push(next.b);
        outcome = fight(s, attackers, blocks);
      }
      const plan = { blocks, outcome };
      if (!wouldDie(s, me, outcome)) return plan;
      if (!fallback || totalDamage(outcome) < totalDamage(fallback.outcome)) fallback = plan;
    }
    return fallback!;
  };

  const plans = [build(true), build(false)];
  const key = (p: BlockPlan) => p.blocks.map((b) => `${b.attacker}:${[...b.blockers].sort()}`).sort().join('|');
  if (key(plans[0]) === key(plans[1])) return [plans[0]];
  // never offer a plan that dies when the other lives
  const alive = plans.filter((p) => !wouldDie(s, me, p.outcome));
  return alive.length ? alive : [plans[0]];
}

/**
 * A chat line that declares an attack on the bot ("attack Grimble with Bear",
 * "I swing at you with everything"): the attackers, or null when it isn't one.
 * Without names it means the creatures they have tapped.
 */
export function declaredInChat(s: GameState, from: PlayerId, text: string): CardInstance[] | null {
  if (/\?\s*$/.test(text) || !/\b(attack|attacks|attacking|swing|swings|swinging)\b/i.test(text)) return null;
  if (/\b(you|he|she|they|who|if|to|not|never|no|did|should|your|his|her|their|the|an?|my|nice|good|great|that|this|last)\s+(attack|swing)/i.test(text) || /n't\b[^.]*\b(attack|swing)/i.test(text)) return null;
  const theirs = creaturesOf(s, from);
  const low = text.toLowerCase();
  const name = (c: CardInstance) => (c.faceDown || !s.defs[c.defId] ? '' : frontFace(s.defs[c.defId], c.transformed).name.toLowerCase());
  const word = (w: string) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?($|[^\\p{L}])`, 'u').test(low);
  const names = [...new Set(theirs.map(name))].filter(Boolean);
  const said = names.filter((n) => low.includes(n) || n.split(/[^\p{L}\p{N}']+/u).some((w) => w.length >= 4 && word(w) && names.filter((x) => x.includes(w)).length === 1));
  const tapped = theirs.filter((c) => c.tapped);
  if (!said.length) return /\b(everything|everyone|all)\b/i.test(text) && !tapped.length ? theirs : tapped;
  // of several copies, the tapped ones; none tapped: just one
  return said.flatMap((n) => {
    const copies = theirs.filter((c) => name(c) === n);
    const t = copies.filter((c) => c.tapped);
    return t.length ? t : copies.slice(0, 1);
  });
}
