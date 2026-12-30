// The fires in the room around the table: the brazier, the candles on the side
// tables and the lantern on the bar. They sway and flicker like the candles on
// the painted table, and notice what happens in the game and who walks past.

import { glow, picture, place, runProps } from './propStage';
import { BAR_LANTERN, FURNITURE, ROOM_CANDLES, nearestStep, type Step } from './roomRoutes';
import { Blaze, Flame, Lantern } from './tableDraw';
import type { TableEvent } from './tableEvents';
import { FLAMES, PILLARS } from './tableProps';

/** How far their light falls, in the painting's pixels: about to the edge of what they stand on. */
const CANDLE_GLOW = 220;
const LANTERN_GLOW = 260;
/** Of the lantern's whole width, how much is glass. */
const GLASS = 0.78;

export interface RoomFires {
  react(e: TableEvent): void;
  passBy(steps: readonly Step[], ms: number): void;
  stop(): void;
}

/** Fills `root` with them. With `still` they burn without moving. */
export function startRoomFires(root: HTMLElement, view: () => { w: number; h: number }, still: boolean): RoomFires {
  const candles = ROOM_CANDLES.map(({ pillar, x, y }) => {
    const p = PILLARS[pillar];
    const img = picture(`pillar${pillar}`);
    place(img, x - p.left, y - p.top, p.left + p.right, p.top + p.bottom);
    root.append(img);
    const { h, hw, below } = FLAMES[p.flame];
    return new Flame({ x, y, h, hw, below });
  });
  const candleGlows = candles.map(({ spot }) => glow(root, spot.x, spot.y - spot.h / 2, CANDLE_GLOW));
  const lantern = new Lantern(BAR_LANTERN.x, BAR_LANTERN.y, BAR_LANTERN.r * GLASS);
  const lanternGlow = glow(root, BAR_LANTERN.x, BAR_LANTERN.y, LANTERN_GLOW);
  const fire = FURNITURE.find((f) => f.kind === 'brazier')!;
  const blaze = new Blaze(fire.x, fire.y);

  const { after, stop } = runProps(root, [blaze, lantern, ...candles], view, () => {
    candles.forEach((c, i) => candleGlows[i].set(c.light * 0.85));
    lanternGlow.set(lantern.light);
  }, still);

  return {
    react(e) {
      if (e.kind === 'turn') {
        // the draught that crosses the table goes on into the room
        after(0, () => lantern.blow(0.5));
        after(0.7, () => {
          candles.forEach((c) => c.blow(0.7, 1));
          blaze.blow(0.7, 1);
        });
      } else if (e.kind === 'win' || (e.kind === 'cast' && e.commander)) {
        blaze.stoke(1);
        candles.forEach((c) => c.flareUp(0.8));
      } else if (e.kind === 'flip') {
        after(0.5, () => {
          blaze.stoke(1.4);
          candles.forEach((c) => c.blow(1, 1));
          lantern.blow(1);
        });
      }
    },
    passBy(steps, ms) {
      for (const c of candles) {
        const { d, s } = nearestStep(steps, c.spot.x, c.spot.y);
        if (d < 520) after((s.at * ms) / 1000, () => c.blow(0.85 - d / 800, c.spot.x > s.x ? 1 : -1));
      }
      const { d, s } = nearestStep(steps, BAR_LANTERN.x, BAR_LANTERN.y);
      if (d < 520) after((s.at * ms) / 1000, () => lantern.blow(0.35));
    },
    stop() {
      stop();
      root.replaceChildren();
    },
  };
}
