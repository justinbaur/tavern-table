// The animals that live in the tavern: the cat, who mostly sleeps by the fire,
// and three dogs. They lie in a favourite spot for a while, now and then get up
// and stroll to another, and never sit where people walk. Pure, like
// roomCrowd.ts, which runs it.

import { LANE, TABLE, journey, meet, placeAt, type Journey, type Step } from './roomRoutes';
import type { Pt } from './tableProps';

export type PetKind = 'cat' | 'hound' | 'collie' | 'terrier';
/** How big they are drawn, next to the people. */
export const PET_SIZE: Record<PetKind, number> = { cat: 0.95, hound: 1.2, collie: 1.02, terrier: 0.8 };
/** Painting pixels per second. */
export const PET_SPEED: Record<PetKind, number> = { cat: 250, hound: 240, collie: 320, terrier: 380 };
/** How far they stay from people while walking about, middle to middle. */
export const PET_GAP = 270;
/** How long petting one takes, and how long it then stays where it is, hoping for more. */
export const PETTING_MS = 2000;
const HOPES_MS = 8000;

export type Pose = 'curl' | 'lie' | 'sit';
export interface Spot {
  x: number;
  y: number;
  /** Which way they face there. */
  turn: number;
  pose: Pose;
  who: readonly PetKind[];
  /** The way there from a junction of the walkways. */
  from: Junction;
  via?: Pt[];
}

/** Where the walkways meet. */
const M = TABLE.w / 2;
const JUNCTIONS = {
  topLeft: [LANE.left, LANE.top],
  top: [M, LANE.top],
  topRight: [LANE.right, LANE.top],
  hearth: [2880, LANE.top],
  right: [LANE.right, 390],
  bottomRight: [LANE.right, LANE.bottom],
  corner: [2600, LANE.bottom],
  mat: [1180, LANE.bottom],
  bottom: [M, LANE.bottom],
  bottomLeft: [LANE.left, LANE.bottom],
} satisfies Record<string, Pt>;
type Junction = keyof typeof JUNCTIONS;
const PATHS: [Junction, Junction][] = [
  ['topLeft', 'top'], ['top', 'topRight'], ['topRight', 'hearth'], ['topRight', 'right'], ['right', 'bottomRight'],
  ['bottomRight', 'corner'], ['bottomRight', 'mat'], ['mat', 'bottom'], ['bottom', 'bottomLeft'], ['bottomLeft', 'topLeft'],
];

/** The first four are home: their cushion, and where they start out. */
export const SPOTS: Spot[] = [
  { x: 2296, y: 390, turn: 90, pose: 'curl', who: ['cat'], from: 'right' }, // in front of the fire
  { x: 2882, y: 280, turn: 180, pose: 'lie', who: ['hound'], from: 'hearth' }, // beside it
  { x: -760, y: LANE.bottom, turn: -90, pose: 'curl', who: ['collie'], from: 'bottomLeft' }, // the basket
  { x: 1180, y: 1432, turn: -90, pose: 'lie', who: ['terrier'], from: 'mat' }, // by the back door
  { x: 2790, y: 850, turn: -20, pose: 'curl', who: ['cat'], from: 'corner', via: [[2760, 1080]] }, // on the crate
  { x: -725, y: 916, turn: 90, pose: 'lie', who: ['hound'], from: 'bottomLeft', via: [[-330, 1100], [-450, 916]] }, // at the end of the bar
  // hoping for something to fall off the table
  { x: M, y: TABLE.h + 134, turn: 0, pose: 'sit', who: ['collie', 'terrier', 'cat'], from: 'bottom' },
  { x: M, y: -134, turn: 180, pose: 'sit', who: ['collie', 'terrier', 'cat'], from: 'top' },
];
const HOME: Record<PetKind, number> = { cat: 0, hound: 1, collie: 2, terrier: 3 };

const between = (a: number, b: number, r: number) => a + (b - a) * r;
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The way from one spot to another, along the walkways. */
export function petWay(a: Spot, b: Spot): Pt[] {
  // the shortest way between two junctions: few enough to try them all
  let best: { length: number; way: Junction[] } | null = null;
  const go = (way: Junction[], length: number) => {
    const here = way[way.length - 1];
    if (best && length >= best.length) return;
    if (here === b.from) {
      best = { length, way };
      return;
    }
    for (const pair of PATHS) {
      const next = pair[0] === here ? pair[1] : pair[1] === here ? pair[0] : null;
      if (next && !way.includes(next)) go([...way, next], length + dist(JUNCTIONS[here], JUNCTIONS[next]));
    }
  };
  go([a.from], 0);
  const out = (s: Spot): Pt[] => [[s.x, s.y], ...[...(s.via ?? [])].reverse()];
  return [...out(a), ...best!.way.map((j): Pt => [...JUNCTIONS[j]]), ...out(b).reverse()];
}

export interface Pet extends Journey {
  kind: PetKind;
  start: number;
  spot: number;
  resting: boolean;
  /** Goes up when there's something to be happy about. */
  cheers: number;
  /** How often it has been petted, and where it was the last time. */
  strokes: number;
  strokedAt: Pt;
}

export class Pets {
  all: Pet[];
  private until = new Map<PetKind, number>();
  private petted = new Map<PetKind, number>();

  constructor(now: number, private rnd: () => number) {
    this.all = (Object.keys(HOME) as PetKind[]).map((kind) => {
      const { x, y, turn } = SPOTS[HOME[kind]];
      this.until.set(kind, now + between(10, 70, rnd()) * 1000);
      return { kind, start: now, spot: HOME[kind], resting: true, cheers: 0, strokes: 0, strokedAt: [x, y], ms: 0, stops: [], done: [], steps: [{ x, y, turn, at: 0 }, { x, y, turn, at: 1 }] };
    });
  }

  private set(kind: PetKind, patch: Partial<Pet>) {
    this.all = this.all.map((p) => (p.kind === kind ? { ...p, ...patch } : p));
  }

  /** A commander, or a win: tails go. */
  cheer() {
    this.all = this.all.map((p) => ({ ...p, cheers: p.cheers + 1 }));
  }

  /** Somebody pets it. One on its way somewhere enjoys it and walks on. False while it's still being petted. */
  stroke(kind: PetKind, now: number): boolean {
    if (now < (this.petted.get(kind) ?? -Infinity) + PETTING_MS) return false;
    this.petted.set(kind, now);
    const p = this.all.find((x) => x.kind === kind)!;
    const { x, y } = placeAt(p.steps, p.resting ? 1 : Math.min(1, (now - p.start) / p.ms));
    if (p.resting) this.until.set(kind, Math.max(this.until.get(kind)!, now + HOPES_MS));
    this.set(kind, { strokes: p.strokes + 1, strokedAt: [x, y] });
    return true;
  }

  /** Moves them on to `now`, keeping clear of those walking. Says whether anything changed. */
  tick(now: number, walking: readonly { start: number; ms: number; steps: Step[] }[]): boolean {
    let changed = false;
    for (const p of this.all) {
      if (p.resting || now < p.start + p.ms) continue;
      // longest at home
      const home = p.spot === HOME[p.kind];
      this.until.set(p.kind, now + (home ? between(45, 130, this.rnd()) : between(20, 50, this.rnd())) * 1000);
      this.set(p.kind, { resting: true });
      changed = true;
    }
    if (this.all.some((p) => !p.resting)) return changed; // one at a time
    const p = this.all.find((x) => now >= this.until.get(x.kind)!);
    if (!p) return changed;
    this.until.set(p.kind, now + 1500); // if the way isn't free, try again soon
    const free = SPOTS.map((_, i) => i).filter((i) => SPOTS[i].who.includes(p.kind) && !this.all.some((o) => o.spot === i));
    if (!free.length) return changed;
    // away from home there's a good chance they go back there
    const to = free.includes(HOME[p.kind]) && this.rnd() < 0.7 ? HOME[p.kind] : free[Math.floor(this.rnd() * free.length)];
    const trip = journey([{ go: petWay(SPOTS[p.spot], SPOTS[to]) }, { face: SPOTS[to].turn, hold: 150 }], PET_SPEED[p.kind], placeAt(p.steps, 1));
    if (walking.some((w) => meet({ start: now, ms: trip.ms, steps: trip.steps }, w, PET_GAP))) return changed;
    this.set(p.kind, { ...trip, start: now, spot: to, resting: false });
    return true;
  }
}
