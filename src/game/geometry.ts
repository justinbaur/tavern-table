// World geometry. Card positions are stored local to their controller's area,
// so each viewer can lay the areas out with themselves at the bottom-left.
//
// Each area is a playmat in the classic Commander layout:
//
//   ┌─────────┬───────────────────────────┬────────┬─────────┐
//   │ COMMAND │ CREATURES                 │ TOKENS │ LIBRARY │
//   ├─────────┼───────────────────────────┴────────┼─────────┤
//   │         │ ARTIFACTS & ENCHANTMENTS           │ GRAVE-  │
//   │  LIFE   ├────────────────────────────────────┤  YARD   │
//   │         │ LANDS                              ├─────────┤
//   │         │                                    │  EXILE  │
//   ├─────────┴────────────────────────────────────┴─────────┤
//   │ untap · upkeep · draw · main 1 · combat · main 2 · end │
//   └────────────────────────────────────────────────────────┘

import type { PlayerId } from './types';

export const CARD_W = 100;
export const CARD_H = 140;
export const AREA_W = 1600;
export const AREA_H = 900;
export const AREA_GAP = 80;
export const GRID = 20;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Printed zones on each playmat, in area-local coordinates. */
export const MAT = {
  command: r(16, 16, 234, 220),
  life: r(16, 252, 234, 592),
  creatures: r(266, 16, 896, 268),
  tokens: r(1174, 16, 250, 268),
  other: r(266, 296, 1158, 268),
  lands: r(266, 576, 1158, 268),
  library: r(1440, 16, 144, 268),
  graveyard: r(1440, 296, 144, 268),
  exile: r(1440, 576, 144, 268),
  steps: r(16, 856, 1568, 32),
} as const;

export type Row = 'creatures' | 'other' | 'lands';

/** Height reserved for a zone's printed label. */
export const ZONE_LABEL = 34;

/** Where battlefield cards may sit: the three rows plus the token zone. */
export const PLAY_REGION: Rect = r(266, 16, 1158, 828);

/**
 * Lay out areas clockwise starting from the viewer at bottom-left:
 * 2 players stack vertically; 3–4 use a 2×2 grid.
 */
export function areaRects(order: PlayerId[], viewer: PlayerId | null): Record<PlayerId, Rect> {
  const n = order.length;
  const start = viewer ? Math.max(0, order.indexOf(viewer)) : 0;
  const rotated = order.map((_, i) => order[(start + i) % n]);
  const cell = (col: number, row: number): Rect => ({
    x: col * (AREA_W + AREA_GAP),
    y: row * (AREA_H + AREA_GAP),
    w: AREA_W,
    h: AREA_H,
  });
  const slots: Rect[] =
    n <= 1 ? [cell(0, 0)] : n === 2 ? [cell(0, 1), cell(0, 0)] : [cell(0, 1), cell(0, 0), cell(1, 0), cell(1, 1)];
  const out: Record<PlayerId, Rect> = {};
  rotated.forEach((id, i) => (out[id] = slots[i]));
  return out;
}

export function worldBounds(rects: Record<PlayerId, Rect>): Rect {
  const all = Object.values(rects);
  if (all.length === 0) return { x: 0, y: 0, w: AREA_W, h: AREA_H };
  const x1 = Math.min(...all.map((r) => r.x));
  const y1 = Math.min(...all.map((r) => r.y));
  const x2 = Math.max(...all.map((r) => r.x + r.w));
  const y2 = Math.max(...all.map((r) => r.y + r.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function clampToPlay(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.min(Math.max(x, PLAY_REGION.x), PLAY_REGION.x + PLAY_REGION.w - CARD_W),
    y: Math.min(Math.max(y, PLAY_REGION.y), PLAY_REGION.y + PLAY_REGION.h - CARD_H),
  };
}

export function snap(v: number): number {
  return Math.round(v / GRID) * GRID;
}

/** Which battlefield row a card belongs in, from its type line. */
export function rowForType(typeLine: string): Row {
  if (/\bCreature\b/.test(typeLine)) return 'creatures';
  if (/\bLand\b/.test(typeLine)) return 'lands';
  return 'other';
}

/** Top edge of the n-th line of cards inside a zone (lines overlap like a fan). */
export function lineY(zone: Rect, line: number): number {
  return zone.y + ZONE_LABEL + line * 76;
}

/**
 * First open slot in a zone, scanning left-to-right then down two staggered
 * lines. Falls back to a cascade so cards never land exactly on top of each other.
 */
export function freeSpot(zone: Rect, occupied: { x: number; y: number }[]): { x: number; y: number } {
  const step = CARD_W + 10;
  const cols = Math.max(1, Math.floor((zone.w - 24 + 10) / step));
  for (let line = 0; line < 2; line++) {
    for (let col = 0; col < cols; col++) {
      const x = zone.x + 12 + col * step;
      const y = lineY(zone, line);
      const taken = occupied.some((o) => Math.abs(o.x - x) < CARD_W * 0.6 && Math.abs(o.y - y) < CARD_H * 0.45);
      if (!taken) return { x, y };
    }
  }
  const n = occupied.filter((o) => o.x >= zone.x && o.x < zone.x + zone.w && o.y >= zone.y && o.y < zone.y + zone.h).length;
  return { x: zone.x + 12 + (n % 12) * 22, y: lineY(zone, 0) + (n % 4) * 14 };
}
