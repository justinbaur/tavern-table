// Host-only: fill in the random / derived parts of an intent so the
// resulting action can be applied deterministically by every peer.

import type { Action } from './actions';
import { CARD_H, CARD_W, MAT, SICK_W, lineY, rowForType, type Rect, type Row } from './geometry';
import { MAX_DICE, type CardId, type CardInstance, type FirstRollRound, type GameState, type PlayerId } from './types';

export type Rng = () => number;

export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

export function cryptoRng(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
}

export function resolve(s: GameState, a: Action, actor: PlayerId | null, rng: Rng): Action {
  const me = actor ? s.players[actor] : undefined;
  switch (a.type) {
    case 'start': {
      const perms: Record<PlayerId, number[]> = {};
      let planarCount = 0;
      for (const pid of s.order) {
        const deck = s.decks[pid];
        if (!deck) continue;
        const main = deck.entries.filter((e) => e.section === 'main').reduce((n, e) => n + e.qty, 0);
        planarCount += deck.entries.filter((e) => e.section === 'planar').reduce((n, e) => n + e.qty, 0);
        perms[pid] = shuffled(range(main), rng);
      }
      return { ...a, perms, planarPerm: shuffled(range(planarCount), rng), firstRolls: rollForFirst(s.order, rng) };
    }
    case 'mulligan':
      return me ? { ...a, order: shuffled([...me.zones.library, ...me.zones.hand], rng) } : a;
    case 'shuffle':
      return me ? { ...a, order: shuffled(me.zones.library, rng) } : a;
    case 'roll': {
      const count = Math.max(1, Math.min(MAX_DICE, Math.floor(a.count ?? 1)));
      return { ...a, results: Array.from({ length: count }, () => 1 + Math.floor(rng() * a.sides)) };
    }
    case 'coin':
      return { ...a, result: rng() < 0.5 ? 'heads' : 'tails' };
    case 'planarRoll': {
      const face = Math.floor(rng() * 6);
      return { ...a, result: face === 0 ? 'planeswalk' : face === 1 ? 'chaos' : 'blank' };
    }
    case 'tidy':
      return { ...a, positions: tidyPositions(s, a.player) };
    case 'addDie':
      // on a card it's a counter, so it starts at 1; a loose die is thrown onto the table
      return { ...a, value: a.on ? 1 : 1 + Math.floor(rng() * a.sides) };
    case 'rollDie': {
      const die = s.dice && Object.hasOwn(s.dice, a.die) ? s.dice[a.die] : undefined;
      return die ? { ...a, value: 1 + Math.floor(rng() * die.sides) } : a;
    }
    case 'correct':
      return { ...a, action: resolve(s, a.action, a.player, rng) };
    default:
      return a;
  }
}

/** Everyone rolls a d20; the tied highest re-roll until one player is on top. */
export function rollForFirst(players: PlayerId[], rng: Rng): FirstRollRound[] {
  const rounds: FirstRollRound[] = [];
  let contenders = [...players];
  while (contenders.length > 0) {
    // the reducer accepts at most 100 rounds: make the last possible one decisive
    const distinct = rounds.length === 99 ? shuffled(range(20), rng) : null;
    const round = contenders.map((player, i) => ({ player, value: 1 + (distinct ? distinct[i] : Math.floor(rng() * 20)) }));
    rounds.push(round);
    const top = Math.max(...round.map((r) => r.value));
    contenders = round.filter((r) => r.value === top).map((r) => r.player);
    if (contenders.length === 1) break;
  }
  return rounds;
}

/** Arrange a player's battlefield onto the mat by type row, tokens after the cards in each row. */
export function tidyPositions(s: GameState, pid: PlayerId): Record<CardId, { x: number; y: number }> {
  const zones: Record<Row, CardId[]> = { creatures: [], other: [], lands: [] };
  const mine = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === pid);
  for (const c of mine) {
    const def = s.defs[c.defId];
    const face = c.transformed && def?.faces[1] ? def.faces[1] : def?.faces[0];
    const key = c.faceDown ? 'creatures' : rowForType(face?.typeLine ?? def?.typeLine ?? '');
    zones[key].push(c.id);
  }
  const label = (id: CardId) => s.defs[s.cards[id].defId]?.name ?? '';
  const out: Record<CardId, { x: number; y: number }> = {};
  const tok = (id: CardId) => (s.cards[id].isToken ? 1 : 0);
  for (const key of Object.keys(zones) as Row[]) {
    const ids = zones[key].sort((a, b) => tok(a) - tok(b) || label(a).localeCompare(label(b)) || a.localeCompare(b));
    layoutZone(MAT[key], ids, (id) => footprint(s.cards[id]), out);
  }
  return out;
}

/** On-screen width of a card: tapped cards are turned 90°, summoning-sick ones 45°. */
function footprint(c: CardInstance): number {
  return c.tapped ? CARD_H : c.sick ? SICK_W : CARD_W;
}

/**
 * Lay cards left-to-right in up to two staggered lines, squeezing (overlapping)
 * when they don't fit. Rotated cards take their footprint's width.
 */
function layoutZone(zone: Rect, ids: CardId[], foot: (id: CardId) => number, out: Record<CardId, { x: number; y: number }>) {
  if (!ids.length) return;
  const maxW = zone.w - 24;
  const width = (id: CardId) => foot(id) + 10;
  const total = ids.reduce((n, id) => n + width(id), 0);
  const lines: CardId[][] = total <= maxW ? [ids] : [ids.slice(0, Math.ceil(ids.length / 2)), ids.slice(Math.ceil(ids.length / 2))];
  lines.forEach((line, li) => {
    const lineW = line.reduce((n, id) => n + width(id), 0);
    const squeeze = lineW > maxW ? (maxW - CARD_W) / (lineW - width(line[line.length - 1])) : 1;
    let x = zone.x + 12;
    for (const id of line) {
      // rotated cards are drawn around their centre; nudge so they sit in-line
      out[id] = { x: x + (foot(id) - CARD_W) / 2, y: lineY(zone, li) };
      x += width(id) * squeeze;
    }
  });
}
