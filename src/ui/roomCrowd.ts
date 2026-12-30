// Who is in the tavern and what they're up to: people passing through, people
// who sit down for a few drinks, the bartender who pours them and the barmaid
// who carries them to the side tables. Pure: `tick` moves everything on to a
// given time, so it can be tested, and TableRoom.tsx only draws the result.
// Each player sees their own crowd; nothing is synced.

import type { Pt } from './tableProps';
import { BAR, BEHIND, ROUND, ROUTES, SEATS, TAPS, TRAY, inFront, journey, meet, placeAt, roundLegs, routeInView, type Journey, type RouteName, type Step } from './roomRoutes';
import type { Rect } from '../game/geometry';
import { PET_GAP, Pets } from './roomPets';

export type Look = 'barmaid' | 'bartender' | 'traveller' | 'dwarf' | 'wizard' | 'rogue' | 'bard' | 'merchant';
const GUESTS: Look[] = ['traveller', 'dwarf', 'wizard', 'rogue', 'bard', 'merchant'];

/** Painting pixels per second: a stroll, slower than life so it doesn't pull your eye off the cards. */
export const SPEED: Record<Look, number> = { barmaid: 350, bartender: 300, traveller: 315, dwarf: 265, wizard: 275, rogue: 375, bard: 335, merchant: 290 };

/** How many sets of clothes each kind of guest has (WARDROBE in roomPeople.tsx), so whoever comes in next looks like someone else. */
export const OUTFITS = 4;

/** On their feet at once, not counting the bartender. */
export const MAX_WALKING = 3;
export const MAX_GUESTS = 5;
/** Seconds between people coming in, at least and at most. */
const GAP_S = [5, 13] as const;
/** The share of them who stop for a drink. */
const STAYS = 0.65;
/** Seconds between sips. */
const SIP_S = [6, 15] as const;
/** From lifting the mug to when there's less in it. */
const GULP_MS = 1300;
/** They give up on being served after this. */
const PATIENCE_MS = 100_000;
/** Full, and one less with every sip. */
export const FULL = 3;
const SLIDE_MS = 750;
/** Where a mug stands for whoever is sitting: right of them and in front (as drawn), with its handle in their hand. */
export const MUG = { right: 48, ahead: 118, turn: 72 } as const;
/** Where mugs stand on the barmaid's tray, from its middle, and which way their handles point. */
export const TRAY_MUGS = [{ x: -20, y: -14, turn: -20 }, { x: 21, y: -12, turn: 90 }, { x: -2, y: 22, turn: 200 }] as const;
/** Between one mug and the next going onto it. */
const LOAD_MS = 260;

export interface Someone extends Journey {
  id: number;
  look: Look;
  /** Which of their clothes they have on, up to OUTFITS. */
  outfit: number;
  start: number;
  /** They come out of the dark at the start, or go into it at the end. */
  fadeIn: boolean;
  fadeOut: boolean;
  /** Which seat they're going to, sitting on or leaving. */
  seat?: number;
  sitting: boolean;
  /** What's in the mug in front of them; null without one. */
  mug: number | null;
  /** Goes up with every sip. */
  sips: number;
  /** Mugs on the barmaid's tray, or in the bartender's hand. */
  carrying: number;
}
export interface Slide {
  id: number;
  from: Pt;
  to: Pt;
  /** Which way the handle points when it gets there. */
  turn: number;
  ms: number;
}
/** Things the bartender is asked for: a drink for a seat, or a tray for the barmaid. */
type Order = { seat: number } | { tray: true };

/** What a guest is waiting for. Kept apart from `Someone`, as nothing of it is drawn. */
interface Mood {
  rounds: number;
  thirstySince: number | null;
  served: boolean;
  nextSip: number;
}

const between = ([a, b]: readonly [number, number], r: number) => a + (b - a) * r;
export const seatedAt = (seat: number): Step => ({ x: SEATS[seat].x, y: SEATS[seat].y, turn: SEATS[seat].face, at: 1 });
const mugOf = (seat: number): Pt => inFront(seatedAt(seat), MUG.right, MUG.ahead);
const still = (p: { x: number; y: number; turn: number }): Journey => ({ steps: [{ ...p, at: 0 }, { ...p, at: 1 }], ms: 0, stops: [], done: [] });

export class Crowd {
  people: Someone[] = [];
  bartender: Someone;
  slides: Slide[] = [];
  /** The cat and the dogs, who live here. */
  readonly pets: Pets;

  private nextId = 1;
  private moods = new Map<number, Mood>();
  private orders: Order[] = [];
  private due: { at: number; run: (now: number) => void }[] = [];
  private nextIn: number;
  private wander = 0;
  private lastLook: Look | null = null;
  private wore = new Map<Look, number>();
  private roundWanted = false;
  private changed = false;

  constructor(now: number, private rnd: () => number = Math.random) {
    this.bartender = { id: 0, look: 'bartender', outfit: 0, start: now, fadeIn: false, fadeOut: false, sitting: false, mug: null, sips: 0, carrying: 0, ...still({ x: BEHIND.x, y: 170, turn: 90 }) };
    // a few regulars are already in when you look round
    const looks = [...GUESTS].sort(() => this.rnd() - 0.5);
    [1, 3, 6].forEach((seat, i) => this.sitDown(now, looks[i], seat, 1 + i));
    this.nextIn = now + 3000;
    this.pets = new Pets(now, rnd);
  }

  /** People on their feet. */
  get walking() {
    return this.people.filter((p) => !p.sitting);
  }

  /** The barmaid does a round even if nobody is waiting. */
  callRound() {
    this.roundWanted = true;
  }

  /** Everyone with something left raises their mug. */
  toast(now: number) {
    this.due.push({
      at: now,
      run: () => {
        this.pets.cheer();
        this.changed = true;
      },
    });
    for (const p of this.people) if (p.sitting && p.mug) this.due.push({ at: now + 200 + this.rnd() * 700, run: (t) => this.sip(p.id, t) });
  }

  /**
   * Move on to `now`. `view` is what's on screen: nobody sets off where you
   * couldn't see them, and the room rests while none of it shows. Gives back who
   * set off, or null if nothing changed.
   */
  tick(now: number, view: Rect): Someone[] | null {
    this.changed = false;
    const before = new Set(this.people.filter((p) => !p.sitting).map((p) => p.steps));
    const due = this.due.filter((d) => d.at <= now).sort((a, b) => a.at - b.at);
    if (due.length) {
      this.due = this.due.filter((d) => d.at > now);
      for (const d of due) d.run(now);
    }
    if ((Object.keys(ROUTES) as RouteName[]).some((r) => routeInView(ROUTES[r], view))) {
      this.guests(now);
      this.serve(now);
      if (now >= this.nextIn) this.someoneComes(now, view);
      if (this.pets.tick(now, this.walking)) this.changed = true;
    }
    return this.changed ? this.people.filter((p) => !p.sitting && !before.has(p.steps)) : null;
  }

  private set(id: number, patch: Partial<Someone>) {
    this.changed = true;
    if (id === 0) this.bartender = { ...this.bartender, ...patch };
    else this.people = this.people.map((p) => (p.id === id ? { ...p, ...patch } : p));
  }

  private remove(id: number) {
    this.changed = true;
    this.people = this.people.filter((p) => p.id !== id);
    this.moods.delete(id);
  }

  private sitDown(now: number, look: Look, seat: number, mug: number) {
    const id = this.nextId++;
    this.people = [...this.people, { id, look, outfit: this.dress(look), start: now, fadeIn: false, fadeOut: false, seat, sitting: true, mug, sips: 0, carrying: 0, ...still(seatedAt(seat)) }];
    this.moods.set(id, { rounds: Math.floor(this.rnd() * 2), thirstySince: null, served: false, nextSip: now + between([2, 9], this.rnd()) * 1000 });
  }

  /** Something else than they had on last time they were in. */
  private dress(look: Look): number {
    const last = this.wore.get(look);
    const outfit = last === undefined ? Math.floor(this.rnd() * OUTFITS) : (last + 1 + Math.floor(this.rnd() * (OUTFITS - 1))) % OUTFITS;
    this.wore.set(look, outfit);
    return outfit;
  }

  /** Would this journey bump into anyone else on their feet, or on their paws? */
  private clear(now: number, trip: Journey, but?: number) {
    const mine = { start: now, ms: trip.ms, steps: trip.steps };
    return this.walking.every((p) => p.id === but || !meet(mine, p, 300)) && this.pets.all.every((p) => p.resting || !meet(mine, p, PET_GAP));
  }

  private setOff(now: number, look: Look, trip: Journey, more: Partial<Someone> = {}): number {
    const id = this.nextId++;
    this.changed = true;
    this.people = [...this.people, { id, look, outfit: GUESTS.includes(look) ? this.dress(look) : 0, start: now, fadeIn: true, fadeOut: true, sitting: false, mug: null, sips: 0, carrying: 0, ...trip, ...more }];
    return id;
  }

  private someoneComes(now: number, view: Rect) {
    this.nextIn = now + 1000; // if nobody can come just now, look again soon
    if (this.walking.length >= MAX_WALKING) return;
    const pick = <T,>(list: readonly T[]): T | undefined => list[Math.floor(this.rnd() * list.length)];
    const here = new Set(this.people.map((p) => p.look));
    const free = SEATS.map((_, i) => i).filter((i) => !this.people.some((p) => p.seat === i));
    const guests = this.people.filter((p) => p.seat !== undefined).length;
    const stays = this.rnd() < STAYS && guests < MAX_GUESTS;
    const look = pick(GUESTS.filter((l) => !here.has(l) && l !== this.lastLook));
    if (!look) return;
    if (stays) {
      const seat = pick(free)!;
      const way = pick(SEATS[seat].ways.filter((w) => routeInView(w, view)));
      if (!way) return;
      const trip = journey([{ go: way }, { face: SEATS[seat].face, hold: 250 }], SPEED[look]);
      if (!this.clear(now, trip)) return;
      const id = this.setOff(now, look, trip, { seat, fadeOut: false });
      this.moods.set(id, { rounds: Math.floor(this.rnd() * 3), thirstySince: null, served: false, nextSip: Infinity });
      this.due.push({
        at: now + trip.ms,
        run: (t) => {
          this.set(id, { sitting: true });
          this.moods.get(id)!.thirstySince = t;
        },
      });
    } else {
      const route = pick((Object.keys(ROUTES) as RouteName[]).filter((r) => routeInView(ROUTES[r], view)));
      if (!route) return;
      const trip = journey([{ go: this.rnd() < 0.5 ? ROUTES[route] : [...ROUTES[route]].reverse() }], SPEED[look]);
      if (!this.clear(now, trip)) return;
      const id = this.setOff(now, look, trip);
      this.due.push({ at: now + trip.ms, run: () => this.remove(id) });
    }
    this.lastLook = look;
    this.nextIn = now + between(GAP_S, this.rnd()) * 1000;
  }

  /** Those sitting down: sip, ask for another, or go. */
  private guests(now: number) {
    for (const p of this.people) {
      const mood = this.moods.get(p.id);
      if (!p.sitting || !mood) continue;
      if (mood.thirstySince !== null) {
        if (!mood.served && now - mood.thirstySince > PATIENCE_MS) this.leave(p, now);
      } else if (now >= mood.nextSip) {
        // back from a long time out of view: don't all drink at the same moment
        if (now - mood.nextSip > 2000 && p.mug) mood.nextSip = now + this.rnd() * 8000;
        else if (p.mug) this.sip(p.id, now);
        else if (mood.rounds > 0) {
          mood.rounds--;
          mood.thirstySince = now;
        } else this.leave(p, now);
      }
    }
  }

  private sip(id: number, now: number) {
    const p = this.people.find((x) => x.id === id);
    const mood = this.moods.get(id);
    if (!p?.sitting || !p.mug || !mood) return;
    mood.nextSip = now + between(SIP_S, this.rnd()) * 1000;
    this.set(id, { sips: p.sips + 1 });
    const left = p.mug - 1;
    this.due.push({ at: now + GULP_MS, run: () => this.set(id, { mug: left }) });
  }

  private leave(p: Someone, now: number) {
    if (this.walking.length >= MAX_WALKING) return;
    const ways = SEATS[p.seat!].ways;
    const trip = journey([{ go: [...ways[Math.floor(this.rnd() * ways.length)]].reverse() }], SPEED[p.look], placeAt(p.steps, 1));
    if (!this.clear(now, trip)) return; // they'll try again
    this.set(p.id, { ...trip, start: now, sitting: false, fadeIn: false, fadeOut: true, mug: null });
    this.moods.delete(p.id);
    this.due.push({ at: now + trip.ms, run: () => this.remove(p.id) });
  }

  private waiting(at: 'bar' | 'table') {
    return this.people.filter((p) => p.sitting && SEATS[p.seat!].at === at && this.moods.get(p.id)?.thirstySince != null && !this.moods.get(p.id)!.served);
  }

  private serve(now: number) {
    for (const p of this.waiting('bar')) {
      this.moods.get(p.id)!.served = true;
      this.orders.push({ seat: p.seat! });
    }
    const idle = now >= this.bartender.start + this.bartender.ms;
    if (!idle) return;
    const order = this.orders.shift();
    if (order) this.pour(now, order);
    else if (!this.sendBarmaid(now) && now > this.wander) {
      // wipes the counter somewhere else for a while
      this.wander = now + between([14, 30], this.rnd()) * 1000;
      this.tend(now, [{ to: between([BEHIND.top, BEHIND.bottom], this.rnd()), face: 90, hold: 200 }]);
    }
  }

  /** The bartender goes to each place in turn. Gives back when they've turned to it, and left it. */
  private tend(now: number, stops: { to: number; face: number; hold: number }[]): { from: number; to: number }[] {
    const from = placeAt(this.bartender.steps, 1);
    let y = from.y;
    const legs = stops.flatMap(({ to, face, hold }) => {
      const go: Pt[] = [[BEHIND.x, y], [BEHIND.x, to]];
      y = to;
      return [{ go }, { face, hold }];
    });
    const trip = journey(legs, SPEED.bartender, from);
    this.set(0, { ...trip, start: now });
    return stops.map(({ hold }, i) => ({ from: now + trip.done[i * 2 + 1] - hold, to: now + trip.done[i * 2 + 1] }));
  }

  /** Fills mugs at the nearest keg, and takes them where they're wanted. */
  private pour(now: number, order: Order): number {
    const y = placeAt(this.bartender.steps, 1).y;
    const place = 'seat' in order ? SEATS[order.seat].y : BEHIND.top;
    const tap = [...TAPS].sort((a, b) => Math.abs(a - y) + Math.abs(a - place) - Math.abs(b - y) - Math.abs(b - place))[0];
    const [poured, given] = this.tend(now, [
      { to: tap, face: -90, hold: 'seat' in order ? 1900 : 3000 },
      // towards the barmaid at the end of the bar, or straight across to a guest
      { to: Math.min(BEHIND.bottom, Math.max(BEHIND.top, place)), face: 'seat' in order ? 90 : 45, hold: 'seat' in order ? 1000 : 1700 },
    ]);
    this.due.push({ at: poured.to - 300, run: () => this.set(0, { carrying: 1 }) });
    this.due.push({
      at: given.from + 300,
      run: (t) => {
        this.set(0, { carrying: 0 });
        if ('seat' in order) this.give(t, inFront(placeAt(this.bartender.steps, 1), MUG.right, 90), order.seat);
      },
    });
    return given.from + 300;
  }

  private slide(now: number, from: Pt, to: Pt, turn: number, arrived: (now: number) => void) {
    const id = this.nextId++;
    this.changed = true;
    this.slides = [...this.slides, { id, from, to, turn, ms: SLIDE_MS }];
    this.due.push({
      at: now + SLIDE_MS,
      run: (t) => {
        this.changed = true;
        this.slides = this.slides.filter((s) => s.id !== id);
        arrived(t);
      },
    });
  }

  /** Slides a full mug over to whoever is in that seat. */
  private give(now: number, from: Pt, seat: number) {
    // sit it down on the counter's near edge, then along to them
    this.slide(now, SEATS[seat].at === 'bar' ? [Math.max(from[0], BAR.x + 40), from[1]] : from, mugOf(seat), SEATS[seat].face + MUG.turn, (t) => {
      const p = this.people.find((x) => x.seat === seat && x.sitting);
      const mood = p && this.moods.get(p.id);
      if (!p || !mood) return;
      this.set(p.id, { mug: FULL });
      Object.assign(mood, { thirstySince: null, served: false, nextSip: t + between([2, 6], this.rnd()) * 1000 });
    });
  }

  /** The bartender slides three mugs onto her tray, one after the other. */
  private load(now: number, id: number) {
    const [x, y] = ROUND.toBar[1];
    const from = inFront({ x: BEHIND.x, y: BEHIND.top, turn: 45 }, MUG.right, MUG.ahead);
    TRAY_MUGS.forEach((m, i) =>
      this.due.push({
        at: now + i * LOAD_MS,
        run: (t) => this.slide(t, from, inFront({ x, y, turn: 180 }, m.x, TRAY.ahead - m.y), 180 + m.turn, () => this.set(id, { carrying: i + 1 })),
      }),
    );
  }

  /** Off on her round with a tray, if anyone at the tables is waiting. */
  private sendBarmaid(now: number): boolean {
    if (!(this.roundWanted || this.waiting('table').length) || this.people.some((p) => p.look === 'barmaid') || this.walking.length >= MAX_WALKING) return false;
    const held = 1900; // the least time she waits at the bar
    const speed = SPEED.barmaid;
    // she comes as the bartender pours; the longest they can take, to be sure the way is clear
    if (!this.clear(now, journey(roundLegs(held + 6000), speed)) || !this.clear(now, journey(roundLegs(held), speed))) return false;
    const filled = this.pour(now, { tray: true });
    const arrives = now + journey(roundLegs(held), speed).done[0];
    const trip = journey(roundLegs(Math.max(held, filled - arrives + 1300)), speed);
    if (!this.clear(now, trip)) return true; // the bartender has them ready for next time
    this.roundWanted = false;
    const id = this.setOff(now, 'barmaid', trip);
    this.due.push({ at: Math.max(filled, arrives + 600), run: (t) => this.load(t, id) });
    this.due.push({
      at: now + trip.done[3] - 2300,
      run: (t) => {
        const tray = inFront({ x: ROUND.toTables[3][0], y: ROUND.toTables[3][1], turn: 90 }, 0, TRAY.ahead);
        // whoever asked, and anyone else she finds with an empty mug
        const asked = this.waiting('table');
        const empty = this.people.filter((p) => p.sitting && p.mug === 0 && SEATS[p.seat!].at === 'table' && !asked.includes(p));
        [...asked, ...empty].slice(0, 3).forEach((p, i) => {
          const mood = this.moods.get(p.id)!;
          mood.served = true;
          mood.thirstySince ??= t;
          this.due.push({
            at: t + i * 500,
            run: (u) => {
              const she = this.people.find((x) => x.id === id);
              if (she) this.set(id, { carrying: she.carrying - 1 });
              this.give(u, tray, p.seat!);
            },
          });
        });
      },
    });
    this.due.push({ at: now + trip.ms, run: () => this.remove(id) });
    return true;
  }
}

