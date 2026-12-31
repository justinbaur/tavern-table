// The tavern around the painted table: floor, rug, furniture, a chair per seat
// in its player's colour with the player in it (TableSeats.tsx), a bar, and the people. Shown with the painting's
// animations (`tableMotion`). roomCrowd.ts decides who does what; this draws it.
// Everyone sees their own crowd; nothing is synced. Walks are plain transform
// animations that the browser plays by itself.

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import { create } from 'zustand';
import type { Rect } from '../game/geometry';
import { useStore } from '../store';
import { BAR_MARGIN, CHAIR_ART_HALF, Chair, Counter, FLOOR_TILE, Furniture, LooseMug, PERSON_ART_HALF, RoomDefs, Rug, Shelf, floorImage, useBitmap } from './roomArt';
import { PetArt } from './petArt';
import { Person } from './roomPeople';
import { Crowd, SPEED, type Slide, type Someone } from './roomCrowd';
import { PETTING_MS, PET_SIZE, PET_SPEED, SPOTS, type Pet, type PetKind } from './roomPets';
import { BAR, CHAIR_SCALE, FADE, FURNITURE, LIGHTS, PERSON_SCALE, PLACES, ROOM, SEATS, SHELF, TABLE, UNIT, chairAt, doorsUsed, seatOf, type Journey } from './roomRoutes';
import { Floating, Hearts } from './roomFx';
import { Doors, Night, Walls, swing, wallImage } from './roomWalls';
import { RoomSound } from './roomSound';
import { startRoomFires } from './roomFires';
import { pictureRoom } from './roomPicture';
import { REDUCED, passBy, subscribeReduced } from './TableLife';
import { TableSeats, seatsReact, useStirring } from './TableSeats';
import { tableEvents } from './tableEvents';
import { TOUCH_SLOP } from './touch';

/** How often the crowd is moved on. Movement itself is the browser's; this only starts and ends it. */
const TICK_MS = 200;
/** How wide a note or a Z is, in the painting's pixels. */
const FLOATING = 96;
/** The barmaid does her round every few turns, thirsty guests or not. */
const ROUND_TURNS = 3;

const useRoom = create<{ people: Someone[]; bartender: Someone | null; slides: Slide[]; pets: Pet[] }>(() => ({ people: [], bartender: null, slides: [], pets: [] }));
const show = ({ people, bartender, slides, pets }: Crowd) => useRoom.setState({ people, bartender, slides, pets: pets.all });

/** What's on screen, in the painting's pixels. */
function inView(viewport: HTMLElement): Rect {
  const { x, y, zoom } = useStore.getState().camera;
  const k = zoom * UNIT;
  return { x: -x / k, y: -y / k, w: viewport.clientWidth / k, h: viewport.clientHeight / k };
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const box = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: x * UNIT, top: y * UNIT, width: w * UNIT, height: h * UNIT });
const at = (s: { x: number; y: number; turn: number }) => `translate(${s.x * UNIT}px, ${s.y * UNIT}px) rotate(${s.turn}deg)`;

/** Memo: the table around it renders on every step of a pan. */
export const TableRoom = memo(function TableRoom({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const reduced = useSyncExternalStore(subscribeReduced, () => matchMedia(REDUCED).matches);
  const { people, bartender, slides, pets } = useRoom();
  const root = useRef<HTMLDivElement>(null);
  const fires = useRef<HTMLDivElement>(null);
  const living = useRef<Crowd | null>(null);
  const stroke = useCallback((kind: PetKind) => {
    if (living.current?.pets.stroke(kind, Date.now())) show(living.current);
  }, []);
  const tableShows = useCallback(() => !!viewport.current && overlap(inView(viewport.current), TABLE), [viewport]);
  useStirring(!reduced, tableShows);
  const sound = useRoomSound(viewport);
  const music = people.some((p) => p.look === 'bard' && p.doing === 'solo');

  useEffect(() => {
    const burning = startRoomFires(fires.current!, () => ({ w: viewport.current?.clientWidth ?? 0, h: viewport.current?.clientHeight ?? 0 }), reduced);
    const crowd = (living.current = new Crowd(Date.now()));
    show(crowd);
    if (reduced) return burning.stop; // the regulars just sit there
    let doors: ReturnType<typeof setTimeout>[] = [];
    const timer = setInterval(() => {
      if (document.hidden || !viewport.current) return;
      const setOff = crowd.tick(Date.now(), sound.current ? ROOM : inView(viewport.current)); // if you can hear them, they go on when you can't see them
      if (!setOff) return;
      show(crowd);
      for (const p of setOff) {
        const used = doorsUsed(p, SPEED[p.look]);
        doors = [...doors.slice(-12), ...used.map(({ door, at }) => swing(root.current, door, at))];
        for (const { door, at } of used) sound.current?.door(door, at);
        passBy(p.steps, p.ms, p.look === 'barmaid');
        burning.passBy(p.steps, p.ms);
      }
    }, TICK_MS);
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (s.game === prev.game) return;
      for (const e of tableEvents(prev.game, s.game)) {
        burning.react(e);
        seatsReact(e);
        if (e.kind === 'turn' && s.game!.turn.number % ROUND_TURNS === 0) crowd.callRound();
        if (e.kind === 'win' || (e.kind === 'cast' && e.commander)) crowd.toast(Date.now());
        if (e.kind === 'flip') sound.current?.startled();
        if (e.kind === 'flip') crowd.startle(Date.now() + 500);
        if (e.kind === 'flip') root.current?.querySelectorAll('.chair-body').forEach(topple);
      }
    });
    return () => {
      clearInterval(timer);
      doors.forEach(clearTimeout);
      unsubscribe();
      burning.stop();
    };
  }, [reduced, viewport, sound]);

  useEffect(() => pictureRoom(root.current!, Promise.all([floorImage(), wallImage()])), []);

  return (
    <div className="tavern-room" ref={root} aria-hidden>
      <Scenery />
      <div className="table-life" ref={fires} />
      <div className="room-layer">
        <Chairs />
      </div>
      <TableSeats where="room" />
      <Doors />
      {pets.map((p) => (
        <PetView key={p.kind} p={p} onPet={stroke} />
      ))}
      {bartender && <PersonView p={bartender} />}
      {people.map((p) => (
        <PersonView key={p.id} p={p} music={music} />
      ))}
      {slides.map((s) => (
        <SlideView key={s.id} s={s} />
      ))}
      {people.map((p) => {
        const plays = p.look === 'bard' && p.doing === 'solo';
        const sleeps = p.doing === 'doze';
        if (!plays && !sleeps && !p.says) return null;
        const { x, y } = p.steps[p.steps.length - 1];
        return <Floating key={p.id} x={x * UNIT} y={y * UNIT} size={FLOATING * UNIT} music={plays} sleeps={sleeps} says={p.says} />;
      })}
      {pets.map((p) => p.strokes > 0 && <Hearts key={`${p.kind}${p.strokes}`} x={p.strokedAt[0] * UNIT} y={p.strokedAt[1] * UNIT} size={FLOATING * UNIT} />)}
    </div>
  );
});

/** The room's sounds, while the player wants them. They follow what the room shows. */
function useRoomSound(viewport: RefObject<HTMLDivElement | null>) {
  const on = useStore((s) => s.ambience);
  const volume = useStore((s) => s.ambienceVolume);
  const sound = useRef<RoomSound | null>(null);
  useEffect(() => {
    if (!on) return;
    const s = RoomSound.start(() => (viewport.current ? inView(viewport.current) : null));
    if (!s) return;
    sound.current = s;
    s.follow(useRoom.getState());
    const unsubscribe = useRoom.subscribe((room) => s.follow(room));
    return () => {
      unsubscribe();
      s.stop();
      sound.current = null;
    };
  }, [on, viewport]);
  useEffect(() => sound.current?.setVolume(volume), [on, volume]);
  return sound;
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

/** Lit from the middle, darker along the walls. */
const DARK = [
  ...['bottom', 'top', 'right', 'left'].map((to) => `linear-gradient(to ${to}, rgba(14, 7, 4, 0.6), transparent ${to === 'bottom' || to === 'top' ? 11 : 6}%)`),
  'radial-gradient(ellipse 72% 78%, rgba(255, 176, 92, 0.16), rgba(18, 10, 6, 0.2) 52%, rgba(18, 10, 6, 0.55))',
];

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
        <Night />
        <div className="room-layer scenery">
          <div
            style={{
              ...box(ROOM.x, ROOM.y, ROOM.w, ROOM.h),
              backgroundColor: '#33221a',
              backgroundImage: [...DARK, ...(boards ? [boards] : [])].join(', '),
              backgroundSize: [...DARK.map(() => '100% 100%'), `${FLOOR_TILE.w * FLOOR_SCALE * UNIT}px ${FLOOR_TILE.h * FLOOR_SCALE * UNIT}px`].slice(0, boards ? undefined : DARK.length).join(', '),
            }}
          />
          <div style={box(-RUG.x - 26 * RUG.scale, -RUG.y, TABLE.w + (RUG.x + 26 * RUG.scale) * 2, TABLE.h + RUG.y * 2)}>
            <Rug w={(TABLE.w + RUG.x * 2) / RUG.scale} h={(TABLE.h + RUG.y * 2) / RUG.scale} />
          </div>
        </div>
        <LightPools />
        <div className="room-layer scenery">
          <Walls />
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
  const who = seatOf(game.order, me, acrossTable);
  return PLACES.map((seat) => {
    const id = who(seat);
    const player = id ? game.players[id] : undefined;
    const spot = chairAt(seat, player ? 'taken' : 'empty');
    return (
      <div key={seat.join()} className="room-chair" style={{ ...box(-half, -half, half * 2, half * 2), transform: at(spot) }}>
        <div className="chair-body">
          <Chair color={player?.color} />
        </div>
      </div>
    );
  });
}

/** Plays a journey on an element. Gives back how to stop. */
function play(el: HTMLElement, { steps, ms, stops }: Journey): () => void {
  const going = el.animate(steps.map((s) => ({ transform: at(s), offset: s.at })), { duration: Math.max(1, ms), fill: 'both' });
  // feet only move while they're going somewhere
  const stand = (yes: boolean) => el.classList.toggle('still', yes);
  stand(!ms || stops[0]?.[0] === 0);
  const timers = [...stops.flatMap(([from, to]) => [[from, true], [to, false]] as const), [ms, true] as const].map(([when, yes]) => setTimeout(stand, when, yes));
  return () => {
    going.cancel();
    timers.forEach(clearTimeout);
  };
}

const PersonView = memo(function PersonView({ p, music = false }: { p: Someone; music?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { steps, ms, stops, done, fadeIn, fadeOut, look } = p;
  useEffect(() => {
    const el = ref.current!;
    const stop = play(el, { steps, ms, stops, done });
    // out of the dark, and back into it
    const f = Math.min(0.4, ((FADE / SPEED[look]) * 1000) / Math.max(1, ms));
    const fade = el.animate([{ opacity: fadeIn ? 0 : 1 }, { opacity: 1, offset: f }, { opacity: 1, offset: 1 - f }, { opacity: fadeOut ? 0 : 1 }], { duration: Math.max(1, ms), fill: 'both' });
    return () => {
      stop();
      fade.cancel();
    };
  }, [steps, ms, stops, done, fadeIn, fadeOut, look]);
  const half = PERSON_ART_HALF * PERSON_SCALE * UNIT;
  return (
    <div className="walker" ref={ref} style={{ width: half * 2, height: half * 2, marginLeft: -half, marginTop: -half, ['--stride' as string]: `${(133 * PERSON_SCALE) / SPEED[look]}s` }}>
      <Person look={look} outfit={p.outfit} sitting={p.sitting} mug={p.mug} sips={p.sips} carrying={p.carrying} doing={p.doing} toward={p.toward} laid={p.laid} talks={p.says !== null} music={music} atBar={p.seat !== undefined && SEATS[p.seat].at === 'bar'} />
    </div>
  );
});

/** Whoever is only watching has no colour of their own. */
const PLAIN_SLEEVE = '#7a6a58';

/** The one thing in the room you can click: it likes to be petted. */
const PetView = memo(function PetView({ p, onPet }: { p: Pet; onPet: (kind: PetKind) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { steps, ms, stops, done, kind } = p;
  useEffect(() => play(ref.current!, { steps, ms, stops, done }), [steps, ms, stops, done]);
  const sleeve = useStore((s) => (s.me && s.game?.players[s.me]?.color) || PLAIN_SLEEVE);
  const [petted, setPetted] = useState(false);
  const strokes = useRef(p.strokes);
  useEffect(() => {
    if (p.strokes === strokes.current) return;
    strokes.current = p.strokes;
    setPetted(true);
    const t = setTimeout(setPetted, PETTING_MS, false);
    return () => clearTimeout(t);
  }, [p.strokes]);
  const pressed = useRef({ x: 0, y: 0 });
  const size = PERSON_SCALE * PET_SIZE[kind];
  const half = PERSON_ART_HALF * size * UNIT;
  const pose = p.resting ? SPOTS[p.spot].pose : null;
  return (
    <div className="walker is-pet" ref={ref} style={{ width: half * 2, height: half * 2, marginLeft: -half, marginTop: -half, ['--stride' as string]: `${(100 * size) / PET_SPEED[kind]}s` }}>
      <PetArt kind={kind} pose={pose} joys={p.cheers + p.strokes} petted={petted ? sleeve : null} />
      <div
        className={`pet-touch${pose === 'curl' ? ' round' : ''}`}
        title={`Pet the ${kind}`}
        onPointerDown={(e) => (pressed.current = { x: e.clientX, y: e.clientY })}
        // dragging the table along by it isn't petting
        onClick={(e) => Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) <= TOUCH_SLOP && onPet(kind)}
      />
    </div>
  );
});

/** A mug sliding to whoever ordered it, slowing down as it gets there. */
function SlideView({ s }: { s: Slide }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [from, to] = [s.from, s.to].map(([x, y]) => `translate(${x * UNIT}px, ${y * UNIT}px)`);
    const a = ref.current!.animate([{ transform: `${from} rotate(${s.turn - 60}deg)` }, { transform: `${to} rotate(${s.turn}deg)` }], { duration: s.ms, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' });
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
