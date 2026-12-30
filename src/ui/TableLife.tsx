// The tavern painting comes alive: flickering candles, fizzing potions, foam
// and ale, glinting coins and glowing runes. It reacts to the game
// (tableEvents.ts) on each screen by itself; nothing is synced. Drawn over the
// painting and under the mats, on one small canvas per thing, so a frame only
// repaints the few that are in view.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { TAVERN_BG, areaRects } from '../game/geometry';
import type { GameState, PlayerId } from '../game/types';
import { useStore } from '../store';
import { evenly, type Step } from './roomRoutes';
import { candleSize, tableEvents, type TableEvent } from './tableEvents';
import { Ale, Flame, Foam, Potion, type Prop } from './tableDraw';
import { ALES, FLAMES, FLAME_PAD, FOAMS, GLINTS, POTIONS, RUNES } from './tableProps';

const PICTURES = import.meta.glob<string>('../assets/table/life/*.webp', { eager: true, query: '?url', import: 'default' });

/** World units per pixel of the original art. */
const UNIT = TAVERN_BG.w / 1344;
/** About 30 frames a second is plenty for candlelight, and leaves the computer to the AI players. */
const FRAME_MS = 30;
/** Sharpest canvas, in pixels per original pixel (the painting itself stops at 8). */
const MAX_SCALE = 12;
/** How far a candle's light falls on the wood, in original pixels. */
const GLOW_R = 95;
/** Table flip (ui/TableFlip.tsx): the table leaves the ground, and is back on its feet. */
const FLIP_HEAVE_S = 0.42;
const FLIP_BACK_S = 2.6;

export const REDUCED = '(prefers-reduced-motion: reduce)';
export const subscribeReduced = (fn: () => void) => {
  const q = matchMedia(REDUCED);
  q.addEventListener('change', fn);
  return () => q.removeEventListener('change', fn);
};

export function TableLife({ view }: { view: { w: number; h: number } }) {
  const on = useStore((s) => s.tableMotion);
  const reduced = useSyncExternalStore(subscribeReduced, () => matchMedia(REDUCED).matches);
  const root = useRef<HTMLDivElement>(null);
  const size = useRef(view);
  size.current = view;
  const run = on && !reduced;
  useEffect(() => {
    if (run && root.current) return startTableLife(root.current, () => size.current);
  }, [run]);
  return run ? <div className="table-life" ref={root} aria-hidden /> : null;
}

/** Someone walks by: the nearest candles duck in the draught, and a barmaid sets the mugs slopping. */
export let passBy: (steps: readonly Step[], ms: number, knocks: boolean) => void = () => {};

/** Fills `root` with the moving parts and runs them until the returned function is called. */
function startTableLife(root: HTMLElement, view: () => { w: number; h: number }): () => void {
  const picture = (name: string) => {
    const img = new Image();
    img.src = PICTURES[`../assets/table/life/${name}.webp`];
    return img;
  };
  const flames = FLAMES.map((f) => new Flame(f));
  const potions = POTIONS.map((p) => new Potion(p));
  const foams = FOAMS.map((f) => new Foam(f, f.picture === undefined ? null : picture(`foam${f.picture}`)));
  const ales = ALES.map((a) => new Ale(a));

  const place = (el: HTMLElement | SVGElement, x: number, y: number, w: number, h: number) =>
    Object.assign(el.style, { left: `${x * UNIT}px`, top: `${y * UNIT}px`, width: `${w * UNIT}px`, height: `${h * UNIT}px` });

  // first the candles without their painted flames, then the light, so it falls on them too
  FLAMES.forEach(({ x, y, h, hw, below }, i) => {
    const img = picture(`candle${i}`);
    img.alt = '';
    place(img, x - hw - FLAME_PAD, y - h - FLAME_PAD, (hw + FLAME_PAD) * 2, h + below + FLAME_PAD * 2);
    root.append(img);
  });
  const glows = flames.map((f) => {
    const el = document.createElement('div');
    el.className = 'candle-light';
    place(el, f.spot.x - GLOW_R, f.spot.y - f.spot.h / 2 - GLOW_R, GLOW_R * 2, GLOW_R * 2);
    root.append(el);
    return { el, shown: -1 };
  });
  const runes = RUNES.map((pts) => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x, y] = [Math.min(...xs) - 8, Math.min(...ys) - 8];
    const [w, h] = [Math.max(...xs) + 8 - x, Math.max(...ys) + 8 - y];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'table-rune');
    svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    for (const width of [9, 5.5, 3, 1.2]) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      line.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
      line.setAttribute('stroke-width', String(width));
      svg.append(line);
    }
    place(svg, x, y, w, h);
    root.append(svg);
    return svg;
  });
  const items = [...potions, ...foams, ...ales, ...flames].map((prop: Prop) => {
    const canvas = document.createElement('canvas');
    const { x, y, w, h } = prop.rect;
    place(canvas, x, y, w, h);
    root.append(canvas);
    return { prop, canvas, ctx: canvas.getContext('2d')!, scale: 0 };
  });

  // ---------------------------------------------------------------- reactions

  let clock = 0;
  let queue: { at: number; run: () => void }[] = [];
  const after = (s: number, run: () => void) => queue.push({ at: clock + s, run });

  /** Which player sits at each candle, and how high it should burn. */
  let seated: (PlayerId | null)[] = flames.map(() => null);
  const readGame = () => {
    const { game, me, acrossTable } = useStore.getState();
    if (!game) return;
    const rects = Object.entries(areaRects(game.order, me, acrossTable, 'tavern'));
    seated = flames.map(({ spot: { seat } }) => rects.find(([, r]) => +(r.x > TAVERN_BG.w / 2) === seat[0] && +(r.y > TAVERN_BG.h / 2) === seat[1])?.[0] ?? null);
    flames.forEach((f, i) => {
      const p = seated[i] ? game.players[seated[i]!] : undefined;
      const playing = game.phase === 'playing' && p;
      // the player whose turn it is gets a touch more light
      f.size = playing ? candleSize(p, game.settings.startingLife) * (game.turn.active === p.id ? 1.08 : 1) : 1;
    });
  };
  const candlesOf = (id: PlayerId | null) => flames.filter((_, i) => id !== null && seated[i] === id);

  const glint = () => {
    const [x, y] = GLINTS[Math.floor(Math.random() * GLINTS.length)];
    const el = document.createElement('div');
    el.className = 'table-glint';
    const r = 5 + Math.random() * 4;
    place(el, x - r + (Math.random() - 0.5) * 6, y - r + (Math.random() - 0.7) * 6, r * 2, r * 2);
    root.append(el);
    el.animate(
      [
        { transform: 'scale(0) rotate(0deg)', opacity: 0 },
        { transform: 'scale(1) rotate(30deg)', opacity: 0.95, offset: 0.4 },
        { transform: 'scale(0) rotate(70deg)', opacity: 0 },
      ],
      { duration: 700 + Math.random() * 400, easing: 'ease-in-out' },
    ).onfinish = () => el.remove();
  };
  const glints = (n: number, over: number) => {
    for (let i = 0; i < n; i++) after(Math.random() * over, glint);
  };
  const knock = (power: number) => [...foams, ...ales].forEach((x) => x.knock(power));
  const lightRunes = () =>
    runes.forEach((r) => r.animate([{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0.75, offset: 0.5 }, { opacity: 0 }], { duration: 3600, easing: 'ease-in-out' }));

  const react = (e: TableEvent) => {
    switch (e.kind) {
      case 'turn':
        // a draught crosses the table, then the new player's candles catch it and flare
        for (const f of flames) after((f.spot.x / 1344) * 0.45, () => f.blow(0.75, 1));
        after(1, () => candlesOf(e.player).forEach((f) => f.flareUp(0.8)));
        return;
      case 'cast':
        for (const p of potions) {
          if (!e.colors.length) p.stir(0.4);
          else if (e.colors.includes(p.spot.mana)) p.stir(1.1);
        }
        if (e.commander) lightRunes();
        return;
      case 'life':
        for (const f of candlesOf(e.player)) {
          if (e.delta < 0) f.blow(0.3 + -e.delta / 12, Math.random() < 0.5 ? -1 : 1);
          else f.flareUp(Math.min(1, 0.3 + e.delta / 12));
        }
        return;
      case 'attack':
        candlesOf(e.defender).forEach((f) => f.blow(0.6, -1));
        return;
      case 'dice':
        knock(0.8);
        glints(3, 0.6);
        return;
      case 'flip':
        after(FLIP_HEAVE_S, () => flames.forEach((f) => f.blowOut(FLIP_BACK_S - FLIP_HEAVE_S + 0.2 + (f.spot.x / 1344) * 1.1)));
        after(FLIP_BACK_S, () => {
          knock(1.6);
          potions.forEach((p) => p.stir(1));
          glints(8, 0.8);
        });
        return;
      case 'win':
        flames.forEach((f) => f.flareUp(1));
        potions.forEach((p) => p.stir(1.4));
        lightRunes();
        glints(24, 3);
    }
  };

  const passing: typeof passBy = (steps, ms, knocks) => {
    const way = evenly(steps, 48);
    const nearest = (x: number, y: number) =>
      way.reduce((best, s) => {
        const d = Math.hypot(s.x - x, s.y - y);
        return d < best.d ? { d, s } : best;
      }, { d: Infinity, s: way[0] });
    for (const f of flames) {
      const { d, s } = nearest(f.spot.x, f.spot.y);
      if (d < 700) after((s.at * ms) / 1000, () => f.blow(0.8 - d / 1000, f.spot.x > s.x ? 1 : -1));
    }
    if (!knocks) return;
    for (const m of [...foams, ...ales]) {
      const { d, s } = nearest(m.spot.x, m.spot.y);
      if (d < 330) after((s.at * ms) / 1000, () => m.knock(0.5));
    }
  };
  passBy = passing;

  let seen: GameState | null = useStore.getState().game;
  readGame();
  const unsubscribe = useStore.subscribe((s, prev) => {
    if (s.game === prev.game && s.me === prev.me && s.acrossTable === prev.acrossTable) return;
    readGame();
    if (s.game === seen) return;
    const events = tableEvents(seen, s.game);
    seen = s.game;
    events.forEach(react);
  });

  // ---------------------------------------------------------------- the clock

  let frame = 0;
  let last = performance.now();
  let nextGlint = 3;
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
    if (clock > nextGlint) {
      nextGlint = clock + 2 + Math.random() * 5;
      glint();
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
      const { canvas, ctx } = it;
      if (it.scale !== scale) {
        it.scale = scale;
        canvas.width = Math.ceil(w * scale);
        canvas.height = Math.ceil(h * scale);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, (-x * canvas.width) / w, (-y * canvas.height) / h);
      it.prop.draw(ctx);
    }
    flames.forEach((f, i) => {
      const g = glows[i];
      const light = Math.round(Math.min(1, f.light * 0.68) * 100) / 100;
      if (light !== g.shown) g.el.style.opacity = String((g.shown = light));
    });
  };
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    unsubscribe();
    if (passBy === passing) passBy = () => {};
    root.replaceChildren();
  };
}
