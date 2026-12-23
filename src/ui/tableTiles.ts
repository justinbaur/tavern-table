// Which pieces of the table painting to show. Like a web map: one small picture
// of the whole table, and sharper tiles for the part in view once you zoom in.

import { TAVERN_BG, type Rect } from '../game/geometry';

/** The painting's levels of detail, as multiples of the original 1344 px wide art. Every tile is 1344×1512 px. */
export const TILE_LEVELS = [
  { scale: 4, cols: 4, rows: 2 },
  { scale: 8, cols: 8, rows: 4 },
] as const;

/** The whole-table picture is twice the original's size. */
const BASE_SCALE = 2;
/** World units per pixel of the original art. */
const UNIT = TAVERN_BG.w / 1344;

export interface Tile extends Rect {
  /** `4/2_1`: level, column, row. Also the file's name under src/assets/table/. */
  id: string;
}

/**
 * The tiles to draw over the base picture for a camera, blurriest level first.
 * `dpr` is the screen's pixels per CSS pixel.
 */
export function visibleTiles(camera: { x: number; y: number; zoom: number }, view: { w: number; h: number }, dpr: number): Tile[] {
  // screen pixels each original pixel is drawn on; a little stretching can't be seen
  const need = (camera.zoom * dpr * UNIT) / 1.15;
  const seen: Rect = { x: -camera.x / camera.zoom, y: -camera.y / camera.zoom, w: view.w / camera.zoom, h: view.h / camera.zoom };
  const out: Tile[] = [];
  let have: number = BASE_SCALE;
  for (const { scale, cols, rows } of TILE_LEVELS) {
    if (need <= have) break;
    have = scale;
    const w = TAVERN_BG.w / cols;
    const h = TAVERN_BG.h / rows;
    const first = (from: number, size: number) => Math.max(0, Math.floor(from / size));
    const last = (to: number, size: number, n: number) => Math.min(n - 1, Math.floor(to / size));
    for (let r = first(seen.y - TAVERN_BG.y, h); r <= last(seen.y + seen.h - TAVERN_BG.y, h, rows); r++) {
      for (let c = first(seen.x - TAVERN_BG.x, w); c <= last(seen.x + seen.w - TAVERN_BG.x, w, cols); c++) {
        out.push({ id: `${scale}/${c}_${r}`, x: c * w, y: r * h, w, h });
      }
    }
  }
  return out;
}
