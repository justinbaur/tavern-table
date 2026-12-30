// The room around the tavern table: where the furniture stands and where
// people walk. Pure, so it can be tested. Like tableProps.ts, everything is in
// the painting's original pixels, with the table itself at 0,0 – 1344,756.

import { TAVERN_BG, areaRects, type Rect, type TableTheme } from '../game/geometry';
import type { PlayerId } from '../game/types';
import type { Pt } from './tableProps';

/** One of the painting's pixels, in the table's own units. */
export const UNIT = TAVERN_BG.w / 1344;
export const TABLE: Rect = { x: 0, y: 0, w: 1344, h: 756 };
/** The floor, up to the inside of the walls. */
export const ROOM: Rect = { x: -1290, y: -760, w: 4300, h: 2276 };
/** How thick the walls are. */
export const WALL = 110;

/**
 * Sizes follow the mugs painted on the table, about 60 px (10 cm) across, so
 * 6 px is a centimetre: shoulders 50 cm, a chair 47, a barrel 53, a side
 * table 80, the bar 40 deep. The pictures in roomArt.tsx are drawn smaller and scaled by these.
 */
export const PX_PER_CM = 6;
export const PERSON_SCALE = 1.6;
export const CHAIR_SCALE = 1.5;

/** The room belongs to the painted table, and has the same switch as its animations. */
export const hasRoom = (s: { tableTheme: TableTheme; tableMotion: boolean }) => s.tableTheme === 'tavern' && s.tableMotion;

// ------------------------------------------------------------------ furniture

/** Middle of each seat along the table's long sides. */
const SEAT_X = [367.5, 975.5] as const;
/** Half a chair's width, and from its middle to the outside of its back. */
export const CHAIR_HALF = 100 * CHAIR_SCALE;
export const CHAIR_BACK = 124 * CHAIR_SCALE;

/** How far the chair's middle is from the table's edge: with someone in it, and pushed in. */
const PULLED = { taken: 62, empty: -10 } as const;

export interface ChairSpot {
  x: number;
  y: number;
  /** Degrees; at 0 the sitter faces up the screen. */
  turn: number;
}

/** The four seats, as column and row. */
export const PLACES: readonly Pt[] = [[0, 0], [1, 0], [0, 1], [1, 1]];

/** Which player sits where, on this player's screen. */
export function seatOf(order: PlayerId[], me: PlayerId | null, acrossTable: boolean): (seat: Pt) => PlayerId | undefined {
  const rects = Object.entries(areaRects(order, me, acrossTable, 'tavern'));
  return ([col, row]) => rects.find(([, r]) => +(r.x > TAVERN_BG.w / 2) === col && +(r.y > TAVERN_BG.h / 2) === row)?.[0];
}

/** The chair at a seat: pulled up, or pushed in. */
export function chairAt([col, row]: Pt, state: keyof typeof PULLED): ChairSpot {
  const out = PULLED[state];
  const askew = state === 'taken' ? (col ? -4 : 5) : 0;
  return { x: SEAT_X[col], y: row ? TABLE.h + out : -out, turn: (row ? 0 : 180) + askew };
}

/** From the table's edge to the middle of whoever sits at it: their hands just reach the wood in front of the mat. */
const SITS = 78;
/** Where the player at a seat sits, straight up to the table. */
export const sitterAt = ([col, row]: Pt): ChairSpot => ({ x: SEAT_X[col], y: row ? TABLE.h + SITS : -SITS, turn: row ? 0 : 180 });

/** Who that is: an adventurer for a person, a construct for an AI player. Drawn in seatArt.tsx. */
export type Sitter = 'knight' | 'ranger' | 'mage' | 'noble' | 'brass' | 'stone' | 'wood';
export const ADVENTURERS = ['knight', 'ranger', 'mage', 'noble'] as const satisfies readonly Sitter[];
export const CONSTRUCTS = ['brass', 'stone', 'wood'] as const satisfies readonly Sitter[];

/** Everyone at the table looks different, and the same on every screen: it goes by the seating order. */
export function sitterOf(order: readonly string[], id: string, isBot: (id: string) => boolean): Sitter {
  const bot = isBot(id);
  const n = order.filter((x) => isBot(x) === bot).indexOf(id);
  const kinds: readonly Sitter[] = bot ? CONSTRUCTS : ADVENTURERS;
  return kinds[Math.max(0, n) % kinds.length];
}

/** How far someone turns their head at most, in degrees. */
const NECK = 55;
/** How far the player at one seat turns their head to look at another. */
export function gaze(from: Pt, to: Pt): number {
  const [a, b] = [sitterAt(from), sitterAt(to)];
  if (a.x === b.x && a.y === b.y) return 0;
  const turn = (Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI - a.turn;
  const short = ((((turn + 180) % 360) + 360) % 360) - 180;
  return Math.max(-NECK, Math.min(NECK, short));
}

/** The bar, along the left of the room: the counter, and the shelf of kegs and bottles behind it. */
export const BAR: Rect = { x: -850, y: -245, w: 240, h: 1045 };
export const SHELF: Rect = { x: -1270, y: -245, w: 150, h: 920 };
/** Where the kegs lie on the shelf. */
export const TAPS = [40, 420] as const;
/** The bartender's side: the line they walk up and down, and how far. */
export const BEHIND = { x: -960, top: -90, bottom: 630 } as const;

/** Somewhere to sit for a while. */
export interface Seat {
  at: 'bar' | 'table';
  x: number;
  y: number;
  /** Which way they face once sat down. */
  face: number;
  /** The ways in from the dark, each ending on the stool. */
  ways: Pt[][];
}
const TABLE_R = 240;
const TABLES_AT: Pt[] = [[2130, 60], [2130, 720]];
/** From the middle of a side table to someone sitting at it. */
const TUCKED = 310;

export type Prop = 'brazier' | 'barrel' | 'crate' | 'sideTable' | 'stool' | 'lantern';

// ------------------------------------------------------------------ walking

/** Half the width of the widest person. */
export const PERSON_HALF = 104 * PERSON_SCALE;
/** Walkways: past the backs of the chairs, and close by the table's short sides. */
export const LANE = { top: -426, bottom: TABLE.h + 426, left: -182, right: TABLE.w + 182 } as const;
/** The barmaid's tray, as drawn: how far she holds it in front of her, and half its width. */
export const TRAY = { ahead: 112, r: 57 } as const;
/** Where she stands at the end of the bar: her tray comes right up to the counter, not over it. */
const AT_BAR = BAR.y - 16 - (TRAY.ahead + TRAY.r) * PERSON_SCALE;

/** The street, the yard, the stairs up to the rooms, and the kitchen. */
export type DoorName = 'front' | 'back' | 'rooms' | 'kitchen';
export interface Door {
  /** The middle of the doorway, on the inside of the wall. */
  x: number;
  y: number;
  /** Which way out is, in degrees clockwise from up the screen. */
  out: 0 | 90 | 180 | -90;
  /** Half as wide as the doorway. */
  half: number;
}
const MIDDLE = TABLE.w / 2;
export const DOORS: Record<DoorName, Door> = {
  front: { x: MIDDLE, y: ROOM.y, out: 0, half: 200 },
  back: { x: MIDDLE, y: ROOM.y + ROOM.h, out: 180, half: 200 },
  rooms: { x: ROOM.x + ROOM.w, y: LANE.top, out: 90, half: 195 },
  kitchen: { x: ROOM.x, y: AT_BAR, out: -90, half: 190 },
};
/** How far outside people start out and end up, out of sight. */
export const OUTSIDE = 420;
const outside = (name: DoorName): Pt => {
  const { x, y, out } = DOORS[name];
  const a = (out * Math.PI) / 180;
  return [Math.round(x + Math.sin(a) * OUTSIDE), Math.round(y - Math.cos(a) * OUTSIDE)];
};
const FRONT: Pt[] = [outside('front'), [MIDDLE, LANE.top]];
const BACK: Pt[] = [outside('back'), [MIDDLE, LANE.bottom]];
const ROOMS = outside('rooms');

/** The doors someone goes through on a journey, and how many ms in they're in the doorway. */
export function doorsUsed({ steps, ms }: { steps: readonly Step[]; ms: number }, speed: number): { door: DoorName; at: number }[] {
  const through = (OUTSIDE / speed) * 1000;
  return (Object.keys(DOORS) as DoorName[]).flatMap((door) => {
    const [x, y] = outside(door);
    const here = (s: Step) => Math.hypot(s.x - x, s.y - y) < 5;
    return [...(here(steps[0]) ? [{ door, at: through }] : []), ...(here(steps[steps.length - 1]) ? [{ door, at: ms - through }] : [])];
  });
}

const barSeat = (y: number): Seat => ({ at: 'bar', x: -500, y, face: -90, ways: [[FRONT, LANE.top], [BACK, LANE.bottom]].map(([door, lane]) => [...(door as Pt[]), [LANE.left, lane as number], [LANE.left, y], [-500, y]]) });
const tableSeats = ([x, y]: Pt, door: Pt[]): Seat[] => {
  const lane = door[1][1];
  const rooms: Pt[][] = lane === LANE.top ? [[ROOMS]] : [];
  return [
    { at: 'table', x: x - TUCKED, y, face: 90, ways: [door, ...rooms].map((from) => [...from, [LANE.right, lane], [LANE.right, y], [x - TUCKED, y]]) },
    { at: 'table', x: x + TUCKED, y, face: -90, ways: [door, ...rooms].map((from) => [...from, [x + TUCKED, lane], [x + TUCKED, y]]) },
  ];
};
export const SEATS: Seat[] = [...[-60, 285, 630].map(barSeat), ...tableSeats(TABLES_AT[0], FRONT), ...tableSeats(TABLES_AT[1], BACK)];

/** In the order they're drawn: stools go under the tables. */
export const FURNITURE: { kind: Prop; x: number; y: number; r: number; turn: number }[] = [
  ...SEATS.map((s, i) => ({ kind: 'stool' as const, x: s.x, y: s.y, r: 108, turn: i * 37 })),
  ...TABLES_AT.map(([x, y], i) => ({ kind: 'sideTable' as const, x, y, r: TABLE_R, turn: i * 180 })),
  { kind: 'brazier', x: 2570, y: 390, r: 176, turn: 0 },
  { kind: 'barrel', x: 2835, y: 1340, r: 160, turn: 12 },
  { kind: 'crate', x: 2790, y: 850, r: 160, turn: -9 },
  { kind: 'barrel', x: -1122, y: 850, r: 160, turn: 70 },
];
/** The candles on the side tables: which cut-out (PILLARS in tableProps.ts), and the top of the wick. */
export const ROOM_CANDLES = TABLES_AT.map(([x, y], pillar) => ({ pillar, x, y: y - 16 }));
/** Stands on the counter, between two guests and clear of the bartender's cloth. */
export const BAR_LANTERN = { x: -682, y: 455, r: 62 } as const;

/**
 * The barmaid's round: out of the kitchen, tray filled at the end of the bar, then along the top and
 * down to a spot between the side tables, where she can reach both, and back to the kitchen.
 * She backs out to where `away` starts first, so she doesn't turn with her tray over a table or a guest.
 */
export const ROUND = {
  toBar: [outside('kitchen'), [BAR.x + BAR.w / 2, AT_BAR]],
  toTables: [[BAR.x + BAR.w / 2, AT_BAR], [LANE.right, AT_BAR], [LANE.right, 390], [1890, 390]],
  away: [[LANE.right, 390], [LANE.right, AT_BAR], outside('kitchen')],
} satisfies Record<string, Pt[]>;

/** For those only passing through: from one door to another. */
export type RouteName = 'left' | 'right' | 'rooms' | 'roomsBack';
export const ROUTES: Record<RouteName, Pt[]> = {
  left: [...FRONT, [LANE.left, LANE.top], [LANE.left, LANE.bottom], ...[...BACK].reverse()],
  right: [...FRONT, [LANE.right, LANE.top], [LANE.right, LANE.bottom], ...[...BACK].reverse()],
  rooms: [...FRONT, ROOMS],
  roomsBack: [...BACK, [LANE.right, LANE.bottom], [LANE.right, LANE.top], ROOMS],
};

export interface Step {
  x: number;
  y: number;
  /** Degrees clockwise from facing up the screen. Never jumps, so it can be animated. */
  turn: number;
  /** 0…1 along the way, going by distance. */
  at: number;
}

const CORNER = 210;
/** A walk along the points with rounded corners, as steps to animate through. */
export function walk(points: readonly Pt[]): Step[] {
  const path: Pt[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, c, b] = [points[i - 1], points[i], points[i + 1]];
    // half of a short side at most, if there's another corner at the end of it
    const near = (p: Pt, end: boolean): Pt => {
      const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
      const r = Math.min(CORNER, end ? d : d / 2);
      return [c[0] + ((p[0] - c[0]) / d) * r, c[1] + ((p[1] - c[1]) / d) * r];
    };
    const [p, q] = [near(a, i === 1), near(b, i === points.length - 2)];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const mix = (n: 0 | 1) => (1 - t) ** 2 * p[n] + 2 * t * (1 - t) * c[n] + t * t * q[n];
      path.push([mix(0), mix(1)]);
    }
  }
  path.push(points[points.length - 1]);

  const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  let gone = 0;
  let turn = 0;
  return path.map(([x, y], i) => {
    const [from, to] = i ? [path[i - 1], path[i]] : [path[0], path[1]];
    const heading = (Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI;
    turn = i ? turn + ((((heading - turn) % 360) + 540) % 360) - 180 : heading;
    if (i) gone += lengths[i - 1];
    return { x, y, turn, at: Math.min(1, gone / total) };
  });
}

/** The nearest way of writing `turn` to `from`, so nobody spins the long way round. */
const nearest = (turn: number, from: number) => from + ((((turn - from) % 360) + 540) % 360) - 180;

export type Leg = { go: readonly Pt[] } | { face: number; hold: number } | { back: Pt };
export interface Journey {
  steps: Step[];
  ms: number;
  /** When they stand still, from and to, in ms from the start. */
  stops: [number, number][];
  /** When each leg is done, in ms from the start. A `hold` starts once they've turned. */
  done: number[];
}
/** How long it takes to turn right round on the spot. */
const ABOUT_MS = 900;
/** How much slower they step backwards. */
const BACKWARDS = 1.8;

/** Walks and waits one after the other, turning on the spot in between, timed at `speed` pixels a second. */
export function journey(legs: readonly Leg[], speed: number, from?: { x: number; y: number; turn: number }): Journey {
  const out: { x: number; y: number; turn: number; ms: number }[] = from ? [{ x: from.x, y: from.y, turn: from.turn, ms: 0 }] : [];
  const stops: [number, number][] = [];
  const done: number[] = [];
  let ms = 0;
  const still = (length: number, turn: number) => {
    const last = out[out.length - 1];
    if (length <= 0) return;
    const [stop] = stops.slice(-1);
    if (stop && stop[1] === ms) stop[1] = ms + length;
    else stops.push([ms, ms + length]);
    ms += length;
    out.push({ x: last.x, y: last.y, turn, ms });
  };
  const face = (to: number) => {
    const last = out[out.length - 1];
    const turn = nearest(to, last.turn);
    if (Math.abs(turn - last.turn) > 1) still((Math.abs(turn - last.turn) / 180) * ABOUT_MS, turn);
  };
  for (const leg of legs) {
    if ('go' in leg) {
      const length = routeLength(leg.go);
      if (length > 1) {
        const steps = walk(leg.go);
        if (out.length) face(steps[0].turn);
        const shift = out.length ? out[out.length - 1].turn - steps[0].turn : 0;
        const time = (length / speed) * 1000;
        for (const s of steps.slice(out.length ? 1 : 0)) out.push({ x: s.x, y: s.y, turn: s.turn + shift, ms: ms + s.at * time });
        ms += time;
      }
    } else if ('back' in leg) {
      const last = out[out.length - 1];
      ms += (Math.hypot(leg.back[0] - last.x, leg.back[1] - last.y) / speed) * 1000 * BACKWARDS;
      out.push({ x: leg.back[0], y: leg.back[1], turn: last.turn, ms });
    } else {
      face(leg.face);
      still(leg.hold, out[out.length - 1].turn);
    }
    done.push(ms);
  }
  const steps = out.map((s) => ({ x: s.x, y: s.y, turn: s.turn, at: ms ? Math.min(1, s.ms / ms) : 0 }));
  if (ms) steps[steps.length - 1].at = 1;
  return { steps, ms, stops, done };
}

/** The barmaid's whole round, waiting that long at the bar. */
export const roundLegs = (wait: number): Leg[] => [{ go: ROUND.toBar }, { face: 180, hold: wait }, { go: ROUND.toTables }, { face: 90, hold: 2600 }, { back: ROUND.away[0] }, { go: ROUND.away }];

/** Where they are, `t` from 0 to 1 along. */
export function placeAt(steps: readonly Step[], t: number): Step {
  let i = 0;
  while (i < steps.length - 2 && steps[i + 1].at < t) i++;
  const [a, b] = [steps[i], steps[i + 1] ?? steps[i]];
  const k = b.at > a.at ? Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at))) : 1;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, turn: a.turn + (b.turn - a.turn) * k, at: t };
}

/** Do two journeys, each with the time it starts, ever come closer than `gap`? */
export function meet(a: { start: number; ms: number; steps: Step[] }, b: { start: number; ms: number; steps: Step[] }, gap: number): boolean {
  for (let t = Math.max(a.start, b.start); t <= Math.min(a.start + a.ms, b.start + b.ms); t += 150) {
    const [p, q] = [placeAt(a.steps, (t - a.start) / a.ms), placeAt(b.steps, (t - b.start) / b.ms)];
    if (Math.hypot(p.x - q.x, p.y - q.y) < gap) return true;
  }
  return false;
}

/** Where something held out in front is: `right` and `ahead` of someone, in the pixels people are drawn in. */
export function inFront(p: { x: number; y: number; turn: number }, right: number, ahead: number): Pt {
  const a = (p.turn * Math.PI) / 180;
  const [r, f] = [right * PERSON_SCALE, ahead * PERSON_SCALE];
  return [p.x + r * Math.cos(a) + f * Math.sin(a), p.y + r * Math.sin(a) - f * Math.cos(a)];
}

export const routeLength = (points: readonly Pt[]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);

/** Does any of the route, a person wide, fall inside the rectangle? */
export function routeInView(points: readonly Pt[], r: Rect): boolean {
  return points.slice(1).some(([bx, by], i) => {
    const [ax, ay] = points[i]; // legs are always straight across or straight up
    return Math.max(ax, bx) + PERSON_HALF > r.x && Math.min(ax, bx) - PERSON_HALF < r.x + r.w && Math.max(ay, by) + PERSON_HALF > r.y && Math.min(ay, by) - PERSON_HALF < r.y + r.h;
  });
}

/** The same walk in small even steps. */
export const evenly = (steps: readonly Step[], n = 28): Step[] => Array.from({ length: n + 1 }, (_, k) => placeAt(steps, k / n));

/** Where a walk comes closest to a point, and how close. */
export function nearestStep(steps: readonly Step[], x: number, y: number): { d: number; s: Step } {
  return evenly(steps, 48).reduce(
    (best, s) => {
      const d = Math.hypot(s.x - x, s.y - y);
      return d < best.d ? { d, s } : best;
    },
    { d: Infinity, s: steps[0] },
  );
}

// ------------------------------------------------------------------ light

/** What lights the floor. */
export const LIGHTS: readonly { x: number; y: number; kind: 'fire' | 'lantern' }[] = [
  { x: 2570, y: 390, kind: 'fire' }, // the brazier
  { x: BAR_LANTERN.x, y: BAR_LANTERN.y, kind: 'lantern' }, // on the bar
];

/** Outside it's dark: people appear, and disappear, over this many pixels on the way to a doorway. */
export const FADE = 240;
