// The tavern painting comes alive: flickering candles, fizzing potions, foam
// and ale, glinting coins and glowing runes. It reacts to the game
// (tableEvents.ts) on each screen by itself; nothing is synced. Drawn over the
// painting and under the mats; propStage.ts has the canvases and the clock.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { GameState, PlayerId } from '../game/types';
import { useStore } from '../store';
import { glow, picture, place, runProps } from './propStage';
import { nearestStep, seatOf, type Step } from './roomRoutes';
import { candleSize, tableEvents, type TableEvent } from './tableEvents';
import { Ale, Flame, Foam, Potion, Steam } from './tableDraw';
import { ALES, FLAMES, FLAME_PAD, FOAMS, FOODS, GLINTS, POTIONS, RUNES } from './tableProps';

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
  const flames = FLAMES.map((f) => new Flame(f));
  const potions = POTIONS.map((p) => new Potion(p));
  const foams = [...FOAMS, ...FOODS.flatMap((f) => f.bubbles ?? [])].map((f) => new Foam(f, f.picture === undefined ? null : picture(`foam${f.picture}`)));
  const ales = ALES.map((a) => new Ale(a));

  // first the candles without their painted flames, then the light, so it falls on them too
  FLAMES.forEach(({ x, y, h, hw, below }, i) => {
    const img = picture(`candle${i}`);
    place(img, x - hw - FLAME_PAD, y - h - FLAME_PAD, (hw + FLAME_PAD) * 2, h + below + FLAME_PAD * 2);
    root.append(img);
  });
  const glows = flames.map(({ spot }) => glow(root, spot.x, spot.y - spot.h / 2, GLOW_R));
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
  let nextGlint = 3;
  const { after, stop } = runProps(root, [...potions, ...foams, ...ales, ...FOODS.map((f) => new Steam(f)), ...flames], view, (clock) => {
    if (clock > nextGlint) {
      nextGlint = clock + 2 + Math.random() * 5;
      glint();
    }
    flames.forEach((f, i) => glows[i].set(f.light * 0.68));
  });

  // ---------------------------------------------------------------- reactions

  /** Which player sits at each candle, and how high it should burn. */
  let seated: (PlayerId | null)[] = flames.map(() => null);
  const readGame = () => {
    const { game, me, acrossTable } = useStore.getState();
    if (!game) return;
    const who = seatOf(game.order, me, acrossTable);
    seated = FLAMES.map(({ seat }) => who(seat) ?? null);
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
    for (const f of flames) {
      const { d, s } = nearestStep(steps, f.spot.x, f.spot.y);
      if (d < 700) after((s.at * ms) / 1000, () => f.blow(0.8 - d / 1000, f.spot.x > s.x ? 1 : -1));
    }
    if (!knocks) return;
    for (const m of [...foams, ...ales]) {
      const { d, s } = nearestStep(steps, m.spot.x, m.spot.y);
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

  return () => {
    stop();
    unsubscribe();
    if (passBy === passing) passBy = () => {};
    root.replaceChildren();
  };
}
