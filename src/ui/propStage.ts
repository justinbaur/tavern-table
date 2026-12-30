// The canvases and the clock behind everything drawn by tableDraw.ts: one small
// canvas per thing, so a frame only repaints the few that are in view. Used for
// the painted table (TableLife.tsx) and for the fires in the room (roomFires.ts).

import { TAVERN_BG } from '../game/geometry';
import { useStore } from '../store';
import type { Prop } from './tableDraw';

/** World units per pixel of the original art. */
const UNIT = TAVERN_BG.w / 1344;
/** About 30 frames a second is plenty for candlelight, and leaves the computer to the AI players. */
const FRAME_MS = 30;
/** Sharpest canvas, in pixels per original pixel (the painting itself stops at 8). */
const MAX_SCALE = 12;
/** Without movement things are drawn once, this sharp. */
const STILL_SCALE = 4;

const PICTURES = import.meta.glob<string>('../assets/table/life/*.webp', { eager: true, query: '?url', import: 'default' });
/** One of the pictures cut out of the painting by tools/table-patches.py. */
export function picture(name: string): HTMLImageElement {
  const img = new Image();
  img.alt = '';
  img.src = PICTURES[`../assets/table/life/${name}.webp`];
  return img;
}

/** Puts something at a place given in the painting's pixels. */
export const place = (el: HTMLElement | SVGElement, x: number, y: number, w: number, h: number) =>
  Object.assign(el.style, { left: `${x * UNIT}px`, top: `${y * UNIT}px`, width: `${w * UNIT}px`, height: `${h * UNIT}px` });

/** The light a flame throws around it. `set` takes how bright, 0 to 1. */
export function glow(root: HTMLElement, x: number, y: number, r: number) {
  const el = document.createElement('div');
  el.className = 'candle-light';
  place(el, x - r, y - r, r * 2, r * 2);
  root.append(el);
  let shown = -1;
  return {
    set(light: number) {
      const v = Math.round(Math.min(1, light) * 100) / 100;
      if (v !== shown) el.style.opacity = String((shown = v));
    },
  };
}

export interface Stage {
  /** Run something this many seconds from now. */
  after(seconds: number, run: () => void): void;
  stop(): void;
}

/**
 * Adds a canvas for each prop to `root` and keeps them moving. `onFrame` runs
 * after each step. With `still` they're drawn once and then left alone.
 */
export function runProps(root: HTMLElement, props: readonly Prop[], view: () => { w: number; h: number }, onFrame: (clock: number) => void, still = false): Stage {
  const items = props.map((prop) => {
    const canvas = document.createElement('canvas');
    const { x, y, w, h } = prop.rect;
    place(canvas, x, y, w, h);
    root.append(canvas);
    return { prop, canvas, ctx: canvas.getContext('2d')!, scale: 0 };
  });
  const paint = (it: (typeof items)[number], wanted: number) => {
    const { canvas, ctx, prop } = it;
    const { x, y, w, h } = prop.rect;
    const scale = Math.min(wanted, prop.maxScale ?? MAX_SCALE);
    if (it.scale !== scale) {
      it.scale = scale;
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, (-x * canvas.width) / w, (-y * canvas.height) / h);
    prop.draw(ctx);
  };

  let clock = 0;
  let queue: { at: number; run: () => void }[] = [];
  const after = (s: number, run: () => void) => void queue.push({ at: clock + s, run });

  if (still) {
    for (; clock < 3; clock += 0.03) for (const { prop } of items) prop.update(0.03, clock);
    for (const it of items) paint(it, STILL_SCALE);
    onFrame(clock);
    return { after: () => {}, stop: () => {} };
  }

  let frame = 0;
  let last = performance.now();
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    if (now - last < FRAME_MS) return;
    // after a hidden tab, carry on from where it stopped
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    clock += dt;
    if (queue.length) {
      const due = queue.filter((q) => q.at <= clock);
      if (due.length) queue = queue.filter((q) => q.at > clock);
      due.forEach((q) => q.run());
    }

    const { x: cx, y: cy, zoom } = useStore.getState().camera;
    const { w: vw, h: vh } = view();
    const k = UNIT * zoom;
    // canvas sizes go up in steps, so zooming doesn't make new ones every frame
    const scale = Math.min(MAX_SCALE, 2 ** (Math.ceil(Math.log2(k * (window.devicePixelRatio || 1)) * 2) / 2));
    for (const it of items) {
      const { x, y, w, h } = it.prop.rect;
      it.prop.update(dt, clock);
      if (cx + (x + w) * k < 0 || cy + (y + h) * k < 0 || cx + x * k > vw || cy + y * k > vh) continue;
      paint(it, scale);
    }
    onFrame(clock);
  };
  frame = requestAnimationFrame(tick);
  return { after, stop: () => cancelAnimationFrame(frame) };
}
