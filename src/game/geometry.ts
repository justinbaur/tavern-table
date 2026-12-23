// World geometry. Card positions are stored local to their controller's area,
// so each viewer can lay the areas out with themselves at the bottom-left.
//
// Each area is a playmat in the classic Commander layout:
//
//   ┌─────────┬────────────────────────────────────┬─────────┐
//   │ COMMAND │ CREATURES                          │ LIBRARY │
//   ├─────────┼────────────────────────────────────┼─────────┤
//   │         │ ARTIFACTS & ENCHANTMENTS           │ GRAVE-  │
//   │  LIFE   ├────────────────────────────────────┤  YARD   │
//   │         │ LANDS                              ├─────────┤
//   │         │                                    │  EXILE  │
//   ├─────────┴────────────────────────────────────┴─────────┤
//   │ untap · (upkeep) · draw · main 1 · combat · main 2 · end │
//   └────────────────────────────────────────────────────────┘
//
// With the "across the table" view, mats in the far row are turned 180° so
// they face their owner, as they would on a real table. Card positions stay
// in the owner's (unrotated) frame: use areaToWorld / worldToArea to convert.

import type { PlayerId } from './types';

export const CARD_W = 100;
export const CARD_H = 140;
export const AREA_W = 1600;
export const AREA_H = 900;
export const AREA_GAP = 80;
export const GRID = 20;
/** Side of a die on the table, in area units. */
export const DIE_SIZE = 44;
/** Width a card turned 45° (summoning sick) takes up: (w + h) · cos 45°. */
export const SICK_W = Math.round((CARD_W + CARD_H) * Math.SQRT1_2);

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An area's place in the world, and whether it is drawn turned 180°. */
export interface AreaRect extends Rect {
  flipped: boolean;
}

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Printed zones on each playmat, in area-local coordinates. */
export const MAT = {
  command: r(16, 16, 234, 220),
  life: r(16, 252, 234, 592),
  creatures: r(266, 16, 1158, 268),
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

/** Where battlefield cards may sit: the three rows. */
export const PLAY_REGION: Rect = r(266, 16, 1158, 828);

/**
 * Lay out areas clockwise starting from the viewer at bottom-left:
 * 2 players stack vertically; 3–4 use a 2×2 grid. With `acrossTable`, the
 * far row is flipped to face the viewer from the other side.
 */
export function areaRects(
  order: PlayerId[],
  viewer: PlayerId | null,
  acrossTable = false,
  theme: TableTheme = 'plain',
): Record<PlayerId, AreaRect> {
  const n = order.length;
  const start = viewer ? Math.max(0, order.indexOf(viewer)) : 0;
  const rotated = order.map((_, i) => order[(start + i) % n]);
  const tavern = theme === 'tavern';
  const cell = (col: number, row: number): AreaRect => ({
    ...(tavern ? tavernSeat(col, row) : { x: col * (AREA_W + AREA_GAP), y: row * (AREA_H + AREA_GAP) }),
    w: AREA_W,
    h: AREA_H,
    // row 0 is the far side of the table once there is a near side
    flipped: acrossTable && n > 1 && row === 0,
  });
  // two players face each other: stacked on the plain table, across the diagonal of the tavern's four seats
  const two = tavern ? [cell(0, 1), cell(1, 0)] : [cell(0, 1), cell(0, 0)];
  const slots: AreaRect[] =
    n <= 1 ? [tavern ? cell(0, 1) : cell(0, 0)] : n === 2 ? two : [cell(0, 1), cell(0, 0), cell(1, 0), cell(1, 1)];
  const out: Record<PlayerId, AreaRect> = {};
  rotated.forEach((id, i) => (out[id] = slots[i]));
  return out;
}

// ---------------------------------------------------------------- table artwork

/** The table drawn under the mats: plain planks, or the tavern table painting. */
export type TableTheme = 'tavern' | 'plain';

/**
 * The tavern painting (src/assets/table/, see tableArt.ts) is measured in its original
 * 1344×756 pixels: four recessed seats, columns at x 152–583 and 760–1191, rows
 * at y 31–283 and 470–724. It's scaled so a mat fills a seat with a small rim
 * of the recess showing around it.
 */
const TAVERN_PX = { w: 1344, h: 756, cols: [152, 760], rows: [31, 470], seatW: 431, seatH: 253 } as const;
const TAVERN_RIM_PX = 6;
const TAVERN_SCALE = AREA_W / (TAVERN_PX.seatW - TAVERN_RIM_PX * 2);

/** Where the tavern painting sits in the world. */
export const TAVERN_BG: Rect = r(0, 0, TAVERN_PX.w * TAVERN_SCALE, TAVERN_PX.h * TAVERN_SCALE);

/** A mat centred in one of the painting's seats. */
function tavernSeat(col: number, row: number): { x: number; y: number } {
  const cx = (TAVERN_PX.cols[col] + TAVERN_PX.seatW / 2) * TAVERN_SCALE;
  const cy = (TAVERN_PX.rows[row] + TAVERN_PX.seatH / 2) * TAVERN_SCALE;
  return { x: Math.round(cx - AREA_W / 2), y: Math.round(cy - AREA_H / 2) };
}

/** The whole table, which limits how far out you can zoom: the painting, or just the mats on plain wood. */
export function tableBounds(rects: Record<PlayerId, Rect>, theme: TableTheme): Rect {
  return theme === 'tavern' ? TAVERN_BG : worldBounds(rects);
}

/**
 * World position of the top-left corner of a w×h box placed at local (x, y)
 * in an area. In a flipped area the box's far corner becomes its top-left.
 */
export function areaToWorld(area: AreaRect, x: number, y: number, w = 0, h = 0): { x: number; y: number } {
  return area.flipped
    ? { x: area.x + AREA_W - x - w, y: area.y + AREA_H - y - h }
    : { x: area.x + x, y: area.y + y };
}

/** Inverse of areaToWorld: local position of a w×h box whose top-left is at world (x, y). */
export function worldToArea(area: AreaRect, x: number, y: number, w = 0, h = 0): { x: number; y: number } {
  return area.flipped
    ? { x: AREA_W - (x - area.x) - w, y: AREA_H - (y - area.y) - h }
    : { x: x - area.x, y: y - area.y };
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

// ---------------------------------------------------------------- dice on cards

/** How far a card is drawn turned, clockwise in degrees (tapped beats summoning sick). */
export function cardTurn(c: { tapped: boolean; sick?: boolean }): number {
  return c.tapped ? 90 : c.sick ? 45 : 0;
}

function rotate(x: number, y: number, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}

/** Keep a die's offset on the card: its centre stays over the (upright) card. */
export function clampDieOffset(x: number, y: number): { x: number; y: number } {
  const h = DIE_SIZE / 2;
  return { x: Math.min(Math.max(x, -h), CARD_W - h), y: Math.min(Math.max(y, -h), CARD_H - h) };
}

/** Area-local top-left of a die sitting on a card, following the card's turn. */
export function dieOnCardToArea(
  card: { x: number; y: number; tapped: boolean; sick?: boolean },
  off: { x: number; y: number },
): { x: number; y: number } {
  const h = DIE_SIZE / 2;
  // the card turns about its centre; turn the die's centre with it
  const p = rotate(off.x + h - CARD_W / 2, off.y + h - CARD_H / 2, cardTurn(card));
  return { x: card.x + CARD_W / 2 + p.x - h, y: card.y + CARD_H / 2 + p.y - h };
}

/** Inverse of dieOnCardToArea: the offset for a die whose top-left is at area (x, y). */
export function areaToDieOnCard(card: { x: number; y: number; tapped: boolean; sick?: boolean }, x: number, y: number): { x: number; y: number } {
  const h = DIE_SIZE / 2;
  const p = rotate(x + h - (card.x + CARD_W / 2), y + h - (card.y + CARD_H / 2), -cardTurn(card));
  return clampDieOffset(p.x + CARD_W / 2 - h, p.y + CARD_H / 2 - h);
}

/** Keep a loose die on its owner's mat. */
export function clampDie(x: number, y: number): { x: number; y: number } {
  return { x: Math.min(Math.max(x, 0), AREA_W - DIE_SIZE), y: Math.min(Math.max(y, 0), AREA_H - DIE_SIZE) };
}
