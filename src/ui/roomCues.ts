// What there is to hear in the room, worked out from what people are seen to be
// doing, and how loud it is from where you're looking. Pure: roomSound.ts makes
// the actual sounds.

import type { Rect } from '../game/geometry';
import { HAND, LAYING_MS, MUG, SIPPING_MS, type Look, type Slide, type Someone, type Topic } from './roomCrowd';
import type { Pet, PetKind } from './roomPets';
import { inFront, placeAt } from './roomRoutes';
import type { Pt } from './tableProps';

export interface Room {
  people: Someone[];
  bartender: Someone | null;
  slides: Slide[];
  pets: Pet[];
}

/** `after`: milliseconds from now, to fall together with the movement. */
export type Cue = { at: Pt; after: number } & (
  | { kind: 'mug' | 'card' | 'gather' | 'cheer' | 'purr' }
  | { kind: 'woof'; who: PetKind }
  | { kind: 'slide' | 'pour'; ms: number }
  | { kind: 'says'; look: Look; topic: Topic }
);

const where = (p: Someone): Pt => {
  const { x, y } = placeAt(p.steps, 1);
  return [x, y];
};
const facesKeg = (turn: number) => ((turn % 360) + 360) % 360 === 270;

/** What makes a sound between one state of the room and the next. */
export function roomCues(prev: Room, next: Room): Cue[] {
  if (prev === next) return [];
  const cues: Cue[] = [];
  const before = new Map(prev.people.map((p) => [p.id, p]));
  for (const p of next.people) {
    const was = before.get(p.id);
    if (!was || !p.sitting) continue;
    const at = where(p);
    if (p.sips > was.sips) cues.push({ kind: 'mug', at: inFront(placeAt(p.steps, 1), MUG.right, MUG.ahead), after: SIPPING_MS * 0.95 });
    if (p.laid > was.laid) cues.push({ kind: 'card', at, after: LAYING_MS * 0.6 });
    // both gather theirs up at once: that's one sound
    if (was.laid === HAND && !p.laid && !cues.some((c) => c.kind === 'gather')) cues.push({ kind: 'gather', at, after: 0 });
    if (p.says && p.says !== was.says) cues.push({ kind: 'says', at, after: 0, look: p.look, topic: p.says });
  }
  for (const s of next.slides) if (!prev.slides.some((o) => o.id === s.id)) cues.push({ kind: 'slide', at: s.to, after: 0, ms: s.ms });
  const b = next.bartender;
  if (b && b.ms && b.steps !== prev.bartender?.steps) {
    // standing at a keg on the way: that's where a mug gets filled
    for (const [from, to] of b.stops) {
      const spot = placeAt(b.steps, (from + to) / 2 / b.ms);
      if (facesKeg(spot.turn)) cues.push({ kind: 'pour', at: [spot.x, spot.y], after: from, ms: to - from });
    }
  }
  const cheered = next.pets.filter((p) => p.cheers > (prev.pets.find((o) => o.kind === p.kind)?.cheers ?? p.cheers));
  if (cheered.length) {
    for (const at of [[-500, 285], [2130, 390]] as Pt[]) cues.push({ kind: 'cheer', at, after: 250 });
    const dog = cheered.find((p) => p.kind === 'terrier');
    if (dog) cues.push({ kind: 'woof', who: dog.kind, at: [placeAt(dog.steps, 1).x, placeAt(dog.steps, 1).y], after: 1100 });
  }
  for (const p of next.pets) {
    if (p.strokes <= (prev.pets.find((o) => o.kind === p.kind)?.strokes ?? p.strokes)) continue;
    cues.push(p.kind === 'cat' ? { kind: 'purr', at: p.strokedAt, after: 200 } : { kind: 'woof', who: p.kind, at: p.strokedAt, after: 500 });
  }
  return cues;
}

/** What goes on for as long as they're at it. */
export type Humming = 'lute' | 'coin' | 'coins' | 'bite' | 'magic' | 'paper' | 'snore';
const SOLO: Partial<Record<Look, Humming>> = { bard: 'lute', rogue: 'coin', merchant: 'coins', dwarf: 'bite', wizard: 'magic', traveller: 'paper' };
export function humming(p: Someone): Humming | null {
  if (p.doing === 'doze') return 'snore';
  return p.doing === 'solo' ? (SOLO[p.look] ?? null) : null;
}

/** Seconds from one to the next, and to the first: the same as their movements in styles.css (`guest-flips` and so on). */
export const CYCLES: Record<Exclude<Humming, 'lute'>, { every: number; first: number }> = {
  coin: { every: 2.4, first: 0.05 },
  coins: { every: 2.6, first: 1.2 },
  bite: { every: 6.5, first: 1.2 },
  magic: { every: 1.75, first: 0.3 },
  paper: { every: 6, first: 1.6 },
  snore: { every: 4.6, first: 0.4 },
};

/** Never quite silent, however far off. */
const FAINTEST = 0.25;
/** How far off something is half as loud, in painting pixels. */
const HALF_AS_LOUD = 1400;

/** How loud something is from where you're looking (0 to 1), and how far to the left (-1) or right (1). Zooming out takes you further away. */
export function hearing([x, y]: Pt, view: Rect): { loud: number; pan: number } {
  const [dx, dy] = [x - (view.x + view.w / 2), y - (view.y + view.h / 2)];
  const far = Math.hypot(dx, dy, view.w * 0.2);
  return {
    loud: Math.max(FAINTEST, 1 / (1 + (far / HALF_AS_LOUD) ** 2)),
    pan: Math.max(-1, Math.min(1, dx / Math.max(view.w / 2, 900))) * 0.75,
  };
}

/** How much talk there is at the bar and at the side tables, 0 to 1. Sleepers don't talk. */
export function chatter(people: readonly Someone[]): { bar: number; tables: number } {
  const awake = people.filter((p) => p.sitting && p.doing !== 'doze');
  const of = (n: number) => Math.min(1, 0.3 + n * 0.25);
  return { bar: of(awake.filter((p) => where(p)[0] < 0).length), tables: of(awake.filter((p) => where(p)[0] > 0).length) };
}
