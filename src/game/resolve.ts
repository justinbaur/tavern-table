// Host-only: fill in the random / derived parts of an intent so the
// resulting action can be applied deterministically by every peer.

import type { Action } from './actions';
import { CARD_H, CARD_W, MAT, lineY, rowForType, type Rect, type Row } from './geometry';
import { MAX_DICE, type CardId, type GameState, type PlayerId } from './types';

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
      const first = s.order[Math.floor(rng() * s.order.length)];
      return { ...a, perms, planarPerm: shuffled(range(planarCount), rng), first };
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
    default:
      return a;
  }
}

/** Arrange a player's battlefield onto the mat: type rows, tokens in the token zone. */
export function tidyPositions(s: GameState, pid: PlayerId): Record<CardId, { x: number; y: number }> {
  const zones: Record<Row | 'tokens', CardId[]> = { creatures: [], other: [], lands: [], tokens: [] };
  const mine = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === pid);
  for (const c of mine) {
    const def = s.defs[c.defId];
    const face = c.transformed && def?.faces[1] ? def.faces[1] : def?.faces[0];
    const key = c.isToken ? 'tokens' : c.faceDown ? 'creatures' : rowForType(face?.typeLine ?? def?.typeLine ?? '');
    zones[key].push(c.id);
  }
  const label = (id: CardId) => s.defs[s.cards[id].defId]?.name ?? '';
  const out: Record<CardId, { x: number; y: number }> = {};
  for (const key of Object.keys(zones) as (Row | 'tokens')[]) {
    const ids = zones[key].sort((a, b) => label(a).localeCompare(label(b)) || a.localeCompare(b));
    layoutZone(MAT[key], ids, (id) => s.cards[id].tapped, out);
  }
  return out;
}

/**
 * Lay cards left-to-right in up to two staggered lines, squeezing (overlapping)
 * when they don't fit. Tapped cards are rotated, so they take CARD_H of width.
 */
function layoutZone(zone: Rect, ids: CardId[], tapped: (id: CardId) => boolean, out: Record<CardId, { x: number; y: number }>) {
  if (!ids.length) return;
  const maxW = zone.w - 24;
  const width = (id: CardId) => (tapped(id) ? CARD_H : CARD_W) + 10;
  const total = ids.reduce((n, id) => n + width(id), 0);
  const lines: CardId[][] = total <= maxW ? [ids] : [ids.slice(0, Math.ceil(ids.length / 2)), ids.slice(Math.ceil(ids.length / 2))];
  lines.forEach((line, li) => {
    const lineW = line.reduce((n, id) => n + width(id), 0);
    const squeeze = lineW > maxW ? (maxW - CARD_W) / (lineW - width(line[line.length - 1])) : 1;
    let x = zone.x + 12;
    for (const id of line) {
      // rotated cards are drawn around their centre; nudge so they sit in-line
      out[id] = { x: x + (tapped(id) ? (CARD_H - CARD_W) / 2 : 0), y: lineY(zone, li) };
      x += width(id) * squeeze;
    }
  });
}
