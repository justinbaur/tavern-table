// Camera maths for touch: pinching, zooming at a point, and what part of a mat
// to show on a small screen. Pure, so it can be tested without a browser.

import { AREA_H, PLAY_REGION, areaToWorld, type AreaRect, type Rect } from '../game/geometry';

export interface Point {
  x: number;
  y: number;
}
export interface Cam extends Point {
  zoom: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Zoom to `zoom`, keeping what's under screen point `p` where it is. */
export function zoomAt(c: Cam, p: Point, zoom: number): Cam {
  const k = zoom / c.zoom;
  return { zoom, x: p.x - (p.x - c.x) * k, y: p.y - (p.y - c.y) * k };
}

/** The camera after two fingers went from `from` to `to`: the table stays under both. */
export function pinch(c: Cam, from: [Point, Point], to: [Point, Point], min: number, max: number): Cam {
  const dist = ([a, b]: [Point, Point]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const mid = ([a, b]: [Point, Point]): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const m0 = mid(from);
  const m1 = mid(to);
  const z = zoomAt(c, m0, clamp((c.zoom * dist(to)) / dist(from), min, max));
  return { ...z, x: z.x + m1.x - m0.x, y: z.y + m1.y - m0.y };
}

/** Fewest world units across, about seven cards: any wider and a phone's cards are too small to tap. */
const MIN_FRAME_W = 750;
const MARGIN = 8;

/**
 * What to show of a mat on a small screen: its card rows, without the side
 * columns (the player sheet has those). A tall screen gets the left end of the
 * rows, where cards land first, at a size you can tap; a wide one gets them whole.
 */
export function mobileFrame(area: AreaRect, vw: number, vh: number): Rect {
  const w = clamp(vw / (vh / AREA_H), MIN_FRAME_W, PLAY_REGION.w + MARGIN * 2);
  const h = PLAY_REGION.h + MARGIN * 2;
  return { ...areaToWorld(area, PLAY_REGION.x - MARGIN, PLAY_REGION.y - MARGIN, w, h), w, h };
}
