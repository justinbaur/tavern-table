// The tavern around the painted table: floor, rug, furniture, a chair per seat
// in its player's colour, a bar, and the people in it. Shown with the painting's
// animations (`tableMotion`). roomCrowd.ts decides who does what; this draws it.
// Everyone sees their own crowd; nothing is synced. Walks are plain transform
// animations that the browser plays by itself.

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import { create } from 'zustand';
import { TAVERN_BG, areaRects, type Rect } from '../game/geometry';
import { isOut } from '../game/status';
import { useStore } from '../store';
import { BAR_MARGIN, CHAIR_ART_HALF, Chair, Counter, FLOOR_TILE, Furniture, LooseMug, PERSON_ART_HALF, Person, RoomDefs, Rug, Shelf, floorImage } from './roomArt';
import { Crowd, SPEED, type Slide, type Someone } from './roomCrowd';
import { BAR, CHAIR_SCALE, FADE, FLOOR_PAST, FURNITURE, LIGHTS, PERSON_SCALE, SHELF, TABLE, chairAt } from './roomRoutes';
import { REDUCED, passBy, subscribeReduced } from './TableLife';
import { tableEvents } from './tableEvents';
import type { Pt } from './tableProps';

const UNIT = TAVERN_BG.w / 1344;
/** How often the crowd is moved on. Movement itself is the browser's; this only starts and ends it. */
const TICK_MS = 200;
/** The barmaid does her round every few turns, thirsty guests or not. */
const ROUND_TURNS = 3;

const useRoom = create<{ people: Someone[]; bartender: Someone | null; slides: Slide[] }>(() => ({ people: [], bartender: null, slides: [] }));
const show = ({ people, bartender, slides }: Crowd) => useRoom.setState({ people, bartender, slides });

/** What's on screen, in the painting's pixels. */
function inView(viewport: HTMLElement): Rect {
  const { x, y, zoom } = useStore.getState().camera;
  const k = zoom * UNIT;
  return { x: -x / k, y: -y / k, w: viewport.clientWidth / k, h: viewport.clientHeight / k };
}

const box = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: x * UNIT, top: y * UNIT, width: w * UNIT, height: h * UNIT });
const at = (s: { x: number; y: number; turn: number }) => `translate(${s.x * UNIT}px, ${s.y * UNIT}px) rotate(${s.turn}deg)`;

const PLACES: Pt[] = [[0, 0], [1, 0], [0, 1], [1, 1]];

export function TableRoom({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const reduced = useSyncExternalStore(subscribeReduced, () => matchMedia(REDUCED).matches);
  const { people, bartender, slides } = useRoom();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const crowd = new Crowd(Date.now());
    show(crowd);
    if (reduced) return; // the regulars just sit there
    const timer = setInterval(() => {
      if (document.hidden || !viewport.current) return;
      const setOff = crowd.tick(Date.now(), inView(viewport.current));
      if (!setOff) return;
      show(crowd);
      for (const p of setOff) if (p.look !== 'cat') passBy(p.steps, p.ms, p.look === 'barmaid');
    }, TICK_MS);
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (s.game === prev.game) return;
      for (const e of tableEvents(prev.game, s.game)) {
        if (e.kind === 'turn' && s.game!.turn.number % ROUND_TURNS === 0) crowd.callRound();
        if (e.kind === 'win' || (e.kind === 'cast' && e.commander)) crowd.toast(Date.now());
        if (e.kind === 'flip') root.current?.querySelectorAll('.chair-body').forEach(topple);
      }
    });
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [reduced, viewport]);

  return (
    <div className="tavern-room" ref={root} aria-hidden>
      <Scenery />
      <div className="room-layer">
        <Chairs />
      </div>
      {bartender && <PersonView p={bartender} />}
      {people.map((p) => (
        <PersonView key={p.id} p={p} />
      ))}
      {slides.map((s) => (
        <SlideView key={s.id} s={s} />
      ))}
    </div>
  );
}

/** Table flip: the chairs are thrown back, then set right with the table. */
function topple(el: Element) {
  const side = Math.random() < 0.5 ? -1 : 1;
  const down = `translate(${side * 14}%, 30%) rotate(${side * (70 + Math.random() * 60)}deg)`;
  el.animate(
    [
      { transform: 'none', offset: 0 },
      { transform: 'none', offset: 0.11 },
      { transform: `translate(${side * 9}%, 22%) rotate(${side * 40}deg) scale(1.22)`, offset: 0.2 },
      { transform: down, offset: 0.32 },
      { transform: down, offset: 0.76 },
      { transform: 'none', offset: 1 },
    ],
    { duration: 3900, easing: 'ease-in-out' },
  );
}

function useBitmap(make: () => Promise<string>): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    make().then((u) => here && setUrl(u), () => {});
    return () => void (here = false);
  }, [make]);
  return url;
}

const DARK = 'radial-gradient(ellipse 50% 50%, rgba(255, 176, 92, 0.16), rgba(18, 10, 6, 0.25) 55%, rgba(18, 10, 6, 0.8) 80%, #120a06)';

/** How far the rug reaches past the table, and how much bigger its pattern is than drawn. */
const RUG = { x: 330, y: 330, scale: 1.6 } as const;
const FLOOR_SCALE = 1.5;

/** Never changes, so it's drawn once. */
function Scenery() {
  const boards = useBitmap(floorImage); // until it's ready the floor is just dark
  return useMemo(
    () => (
      <>
        <RoomDefs />
        <div className="room-layer">
          <div
            style={{
              ...box(-FLOOR_PAST, -FLOOR_PAST, TABLE.w + FLOOR_PAST * 2, TABLE.h + FLOOR_PAST * 2),
              backgroundImage: boards ? `${DARK}, ${boards}` : DARK,
              backgroundSize: `100% 100%, ${FLOOR_TILE.w * FLOOR_SCALE * UNIT}px ${FLOOR_TILE.h * FLOOR_SCALE * UNIT}px`,
            }}
          />
          <div style={box(-RUG.x - 26 * RUG.scale, -RUG.y, TABLE.w + (RUG.x + 26 * RUG.scale) * 2, TABLE.h + RUG.y * 2)}>
            <Rug w={(TABLE.w + RUG.x * 2) / RUG.scale} h={(TABLE.h + RUG.y * 2) / RUG.scale} />
          </div>
        </div>
        <LightPools />
        <div className="room-layer">
          {FURNITURE.map(({ kind, x, y, r, turn }) => (
            <div key={`${kind}${x},${y}`} style={{ ...box(x - r * 1.3, y - r * 1.3, r * 2.6, r * 2.6), transform: `rotate(${turn}deg)` }}>
              <Furniture kind={kind} />
            </div>
          ))}
          <div style={box(SHELF.x - BAR_MARGIN, SHELF.y - BAR_MARGIN, SHELF.w + BAR_MARGIN * 2, SHELF.h + BAR_MARGIN * 2)}>
            <Shelf />
          </div>
          <div style={box(BAR.x - BAR_MARGIN, BAR.y - BAR_MARGIN, BAR.w + BAR_MARGIN * 2, BAR.h + BAR_MARGIN * 2)}>
            <Counter />
          </div>
        </div>
      </>
    ),
    [boards],
  );
}

function Chairs() {
  const game = useStore((s) => s.game);
  const me = useStore((s) => s.me);
  const acrossTable = useStore((s) => s.acrossTable);
  if (!game) return null;
  const half = CHAIR_ART_HALF * CHAIR_SCALE;
  const rects = Object.entries(areaRects(game.order, me, acrossTable, 'tavern'));
  return PLACES.map((seat) => {
    const id = rects.find(([, r]) => +(r.x > TAVERN_BG.w / 2) === seat[0] && +(r.y > TAVERN_BG.h / 2) === seat[1])?.[0];
    const player = id ? game.players[id] : undefined;
    const spot = chairAt(seat, !player ? 'empty' : game.phase === 'playing' && isOut(player) ? 'fallen' : 'taken');
    return (
      <div key={seat.join()} className="room-chair" style={{ ...box(-half, -half, half * 2, half * 2), transform: at(spot) }}>
        <div className="chair-body">
          <Chair color={player?.color} />
        </div>
      </div>
    );
  });
}

const PersonView = memo(function PersonView({ p }: { p: Someone }) {
  const ref = useRef<HTMLDivElement>(null);
  const { steps, ms, stops, fadeIn, fadeOut, look } = p;
  useEffect(() => {
    const el = ref.current!;
    const going = el.animate(steps.map((s) => ({ transform: at(s), offset: s.at })), { duration: Math.max(1, ms), fill: 'both' });
    // out of the dark, and back into it
    const f = Math.min(0.4, ((FADE / SPEED[look]) * 1000) / Math.max(1, ms));
    const fade = el.animate([{ opacity: fadeIn ? 0 : 1 }, { opacity: 1, offset: f }, { opacity: 1, offset: 1 - f }, { opacity: fadeOut ? 0 : 1 }], { duration: Math.max(1, ms), fill: 'both' });
    // feet only move while they're going somewhere
    const stand = (yes: boolean) => el.classList.toggle('still', yes);
    stand(!ms || stops[0]?.[0] === 0);
    const timers = [...stops.flatMap(([from, to]) => [[from, true], [to, false]] as const), [ms, true] as const].map(([when, yes]) => setTimeout(stand, when, yes));
    return () => {
      [going, fade].forEach((a) => a.cancel());
      timers.forEach(clearTimeout);
    };
  }, [steps, ms, stops, fadeIn, fadeOut, look]);
  const half = PERSON_ART_HALF * PERSON_SCALE * UNIT;
  return (
    <div className="walker" ref={ref} style={{ width: half * 2, height: half * 2, marginLeft: -half, marginTop: -half, ['--stride' as string]: `${((look === 'cat' ? 100 : 133) * PERSON_SCALE) / SPEED[look]}s` }}>
      <Person look={look} sitting={p.sitting} mug={p.mug} sips={p.sips} carrying={p.carrying} />
    </div>
  );
});

/** A mug sliding to whoever ordered it, slowing down as it gets there. */
function SlideView({ s }: { s: Slide }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [from, to] = [s.from, s.to].map(([x, y]) => `translate(${x * UNIT}px, ${y * UNIT}px)`);
    const a = ref.current!.animate([{ transform: `${from} rotate(-40deg)` }, { transform: `${to} rotate(20deg)` }], { duration: s.ms, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' });
    return () => a.cancel();
  }, [s]);
  const half = 34 * PERSON_SCALE * UNIT;
  return (
    <div className="loose-mug" ref={ref} style={{ width: half * 2, height: half * 2, marginLeft: -half, marginTop: -half }}>
      <LooseMug />
    </div>
  );
}

/** Colour and strength of each light, from its middle out to where it's gone. */
const GLOW: Record<(typeof LIGHTS)[number]['kind'], [at: number, rgba: string][]> = {
  fire: [[0, '255,170,76,0.5'], [0.33, '255,146,52,0.27'], [0.57, '255,136,46,0.13'], [0.8, '255,126,40,0.04'], [1, '255,126,40,0']],
  lantern: [[0, '255,208,122,0.46'], [0.33, '255,192,100,0.25'], [0.57, '255,182,90,0.12'], [0.8, '255,172,80,0.04'], [1, '255,172,80,0']],
};
/** How far it reaches, in painting pixels. */
const GLOW_REACH = 1240;
const GLOW_PX = 128;
/** Painted once, very small, and stretched: it's all soft glow, so nothing is lost. */
function paintGlow(canvas: HTMLCanvasElement | null, kind: keyof typeof GLOW) {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  const r = GLOW_PX / 2;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  for (const [at, rgba] of GLOW[kind]) g.addColorStop(at, `rgba(${rgba})`);
  ctx.clearRect(0, 0, GLOW_PX, GLOW_PX);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, GLOW_PX, GLOW_PX);
}

/** The light the brazier and the lantern throw on the floor. Not on the painting, where it tinted the whole board. */
function LightPools() {
  const r = GLOW_REACH;
  return LIGHTS.map(({ kind, x, y }) => (
    <canvas key={kind} ref={(c) => paintGlow(c, kind)} width={GLOW_PX} height={GLOW_PX} className={`room-light from-${kind}`} style={box(x - r, y - r, r * 2, r * 2)} />
  ));
}
