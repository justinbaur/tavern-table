import { expect } from 'chai';
import { BAR, BAR_LANTERN, CHAIR_BACK, CHAIR_HALF, DOORS, FURNITURE, LIGHTS, OUTSIDE, PERSON_HALF, PERSON_SCALE, PLACES, PX_PER_CM, ROOM, ROOM_CANDLES, ROUND, ROUTES, SEATS, SHELF, TABLE, TRAY, UNIT, chairAt, doorsUsed, evenly, gaze, hasRoom, inFront, journey, meet, nearestStep, placeAt, roundLegs, routeInView, routeLength, seatOf, sitterAt, sitterOf, walk } from '../src/ui/roomRoutes';
import { Crowd, FULL, HAND, MAX_GUESTS, MAX_WALKING, OUTFITS } from '../src/ui/roomCrowd';
import { PETTING_MS, PET_GAP, PET_SIZE, Pets, SPOTS, petWay } from '../src/ui/roomPets';
import { pictureWillDo, sizeFor } from '../src/ui/roomPicture';
import type { Rect } from '../src/game/geometry';
import { PILLARS, type Pt } from '../src/ui/tableProps';

const routes = Object.entries(ROUTES);
/** Points every few pixels along a walk. */
const along = (points: readonly Pt[]) => {
  const steps = walk(points);
  return steps.slice(1).flatMap((b, i) => {
    const a = steps[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 10));
    return Array.from({ length: n + 1 }, (_, k) => [a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n] as Pt);
  });
};
const from = ([x, y]: Pt, r: Rect) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));
const fromTable = (p: Pt) => from(p, TABLE);
/** Nobody can stand on these; stools are for sitting on. */
const solid = FURNITURE.filter((f) => f.kind !== 'stool');
/** Front to back, people are thinner than across the shoulders. */
const DEEP = 95;

describe('the room around the table', () => {
  it('comes with the living tavern table only', () => {
    expect(hasRoom({ tableTheme: 'tavern', tableMotion: true })).to.equal(true);
    expect(hasRoom({ tableTheme: 'plain', tableMotion: true })).to.equal(false);
    expect(hasRoom({ tableTheme: 'tavern', tableMotion: false })).to.equal(false);
  });

  it('nobody walks through the table, the furniture or the chairs people sit on', () => {
    const chairs = ([[0, 0], [1, 0], [0, 1], [1, 1]] as Pt[]).map((seat) => chairAt(seat, 'taken'));
    for (const [name, points] of routes) {
      for (const p of along(points)) {
        expect(fromTable(p), `${name} table`).to.be.at.least(PERSON_HALF);
        for (const f of solid) expect(Math.hypot(p[0] - f.x, p[1] - f.y), `${name} ${f.kind}`).to.be.at.least(PERSON_HALF + f.r - 10);
        for (const r of [BAR, SHELF]) expect(from(p, r), `${name} bar`).to.be.at.least(PERSON_HALF);
        for (const s of SEATS) expect(Math.hypot(p[0] - s.x, p[1] - s.y), `${name} someone sitting`).to.be.at.least(PERSON_HALF + DEEP);
        for (const c of chairs) {
          if (Math.abs(p[0] - c.x) < CHAIR_HALF) expect(Math.abs(p[1] - c.y), `${name} chair`).to.be.at.least(CHAIR_BACK + PERSON_HALF);
        }
      }
    }
  });

  it('is life-size next to the mugs on the table', () => {
    const cm = (px: number) => px / PX_PER_CM;
    expect(cm(PERSON_HALF * 2), 'shoulders and arms').to.be.within(45, 60);
    expect(cm(CHAIR_HALF * 2), 'chair').to.be.within(42, 55);
    const across = { barrel: [50, 70], brazier: [45, 65], crate: [45, 75], sideTable: [70, 110], stool: [30, 40], lantern: [15, 25] } as const;
    expect(cm(BAR.w), 'bar').to.be.within(35, 60);
    for (const f of FURNITURE) expect(cm(f.r * 2), f.kind).to.be.within(across[f.kind][0], across[f.kind][1]);
  });

  it('pushes in an empty chair', () => {
    expect(-chairAt([0, 0], 'empty').y).to.be.below(-chairAt([0, 0], 'taken').y);
    expect(chairAt([1, 1], 'empty').turn).to.equal(0);
    expect(chairAt([1, 0], 'empty').turn).to.equal(180);
  });

  it('seats every player in their own chair, facing their own mat', () => {
    for (const seat of PLACES) {
      const [p, chair] = [sitterAt(seat), chairAt(seat, 'taken')];
      expect(Math.hypot(p.x - chair.x, p.y - chair.y), 'on the chair').to.be.below(30);
      expect(fromTable([p.x, p.y]), 'not on the table').to.be.above(50);
      expect(p.turn).to.equal(seat[1] ? 0 : 180);
    }
    const order = ['a', 'b', 'c', 'd'];
    for (const n of [1, 2, 3, 4]) {
      const who = seatOf(order.slice(0, n), 'b', false);
      expect(PLACES.map(who).filter(Boolean).sort(), `${n} players`).to.deep.equal(order.slice(0, n));
    }
    expect(seatOf(order, 'b', false)([0, 1]), 'you sit at the near left').to.equal('b');
  });

  it('gives everyone at the table a different look, the same one on every screen', () => {
    const order = ['a', 'b', 'c', 'd'];
    const looks = (bots: string) => order.map((id) => sitterOf(order, id, (x) => bots.includes(x)));
    for (const bots of ['', 'b', 'bcd', 'ac']) expect(new Set(looks(bots)).size, `AI players: ${bots}`).to.equal(4);
    expect(looks('bcd')).to.deep.equal(['knight', 'brass', 'stone', 'wood']);
    expect(looks('abcd')[3]).to.equal('brass'); // there are three constructs
  });

  it('turns heads the right way, and no further than a neck goes', () => {
    expect(gaze([0, 1], [0, 0]), 'straight across').to.equal(0);
    expect(gaze([0, 1], [0, 1]), 'at themselves').to.equal(0);
    expect(gaze([0, 1], [1, 0]), 'across to the right').to.be.within(20, 55);
    expect(gaze([1, 1], [0, 0]), 'across to the left').to.be.within(-55, -20);
    expect(gaze([0, 1], [1, 1]), 'the neighbour').to.equal(55);
    expect(gaze([0, 0], [1, 0]), 'from the far side it is their left').to.equal(-55);
  });

  it('stands a candle on each side table', () => {
    const tables = FURNITURE.filter((f) => f.kind === 'sideTable');
    expect(ROOM_CANDLES).to.have.length(tables.length);
    ROOM_CANDLES.forEach((c, i) => {
      const p = PILLARS[c.pillar];
      for (const [x, y] of [[c.x - p.left, c.y - p.top], [c.x + p.right, c.y + p.bottom]]) expect(Math.hypot(x - tables[i].x, y - tables[i].y)).to.be.below(tables[i].r / 2);
    });
  });

  it('knows where a walk passes closest', () => {
    const { d, s } = nearestStep(walk([[0, 0], [1000, 0]]), 500, 40);
    expect(d).to.be.closeTo(40, 2);
    expect(s.at).to.be.closeTo(0.5, 0.02);
  });

  it('walks smoothly: in order, never spinning round at a corner, either way along', () => {
    for (const [name, points] of routes) {
      for (const way of [points, [...points].reverse()]) {
        const steps = walk(way);
        expect(steps[0].at, name).to.equal(0);
        expect(steps[steps.length - 1].at, name).to.be.closeTo(1, 1e-9);
        for (let i = 1; i < steps.length; i++) {
          expect(steps[i].at, name).to.be.at.least(steps[i - 1].at);
          expect(Math.abs(steps[i].turn - steps[i - 1].turn), name).to.be.below(75);
        }
      }
    }
    // facing the way they go: down from the front door, then along the top to the right
    const turns = walk(ROUTES.rooms).map((s) => s.turn);
    expect(turns[0]).to.be.closeTo(180, 1e-6);
    expect(turns[turns.length - 1]).to.be.closeTo(90, 1e-6);
  });

  it('glows only where there is a fire or a lantern to see', () => {
    for (const l of LIGHTS) expect([...FURNITURE, BAR_LANTERN].some((f) => f.x === l.x && f.y === l.y), l.kind).to.equal(true);
  });

  it('comes and goes by the doors, and never through a wall', () => {
    const inside = ([x, y]: Pt, room: number) => x >= ROOM.x + room && x <= ROOM.x + ROOM.w - room && y >= ROOM.y + room && y <= ROOM.y + ROOM.h - room;
    const ways: [string, readonly Pt[]][] = [...routes, ...SEATS.flatMap((s, i) => s.ways.map((w, j): [string, Pt[]] => [`seat ${i} way ${j}`, w])), ['to the bar', ROUND.toBar], ['away', ROUND.away]];
    for (const [name, way] of ways) {
      for (const p of along(way)) {
        if (inside(p, PERSON_HALF - 105)) continue; // front to back they're thinner
        const through = Object.values(DOORS).some((d) => Math.abs(d.out % 180 ? p[1] - d.y : p[0] - d.x) <= d.half - PERSON_HALF);
        expect(through, `${name} at ${p.map(Math.round)}`).to.equal(true);
      }
    }
    for (const f of [...FURNITURE, ...SPOTS.map((s) => ({ ...s, r: 60, kind: 'an animal' }))]) expect(inside([f.x, f.y], f.r === 60 ? 60 : f.r - 15), f.kind).to.equal(true);
    // each route uses the door at either end, at the time they get there
    const trip = journey([{ go: ROUTES.left }], 300);
    expect(doorsUsed(trip, 300)).to.deep.equal([{ door: 'front', at: (OUTSIDE / 300) * 1000 }, { door: 'back', at: trip.ms - (OUTSIDE / 300) * 1000 }]);
    expect(doorsUsed(journey(roundLegs(1000), 350), 350).map((d) => d.door)).to.deep.equal(['kitchen', 'kitchen']);
    expect(doorsUsed(journey([{ go: SEATS[0].ways[0] }], 300), 300).map((d) => d.door)).to.deep.equal(['front']);
  });

  it('gives the animals places where nobody treads on them, and ways there round everything', () => {
    const paths = [...routes.map(([, r]) => r), ...SEATS.flatMap((s) => s.ways), ...(Object.values(ROUND) as Pt[][])];
    for (const s of SPOTS) {
      for (const path of paths) for (const p of along(path)) expect(Math.hypot(p[0] - s.x, p[1] - s.y), `someone walks by ${s.x},${s.y}`).to.be.at.least(PERSON_HALF + 75);
      for (const seat of SEATS) expect(Math.hypot(seat.x - s.x, seat.y - s.y), 'a guest').to.be.at.least(PERSON_HALF + 75);
      expect(fromTable([s.x, s.y])).to.be.at.least(90);
      for (const kind of s.who) {
        const thin = 40 * PERSON_SCALE * PET_SIZE[kind];
        for (const to of SPOTS.filter((o) => o !== s && o.who.includes(kind))) {
          for (const p of along(petWay(s, to))) {
            expect(fromTable(p), `${kind} table`).to.be.at.least(thin);
            expect(from(p, BAR), `${kind} bar`).to.be.at.least(thin);
            for (const seat of SEATS) expect(Math.hypot(p[0] - seat.x, p[1] - seat.y), `${kind} guest`).to.be.at.least(PERSON_HALF + thin);
            // all but the crate the cat jumps onto
            for (const f of solid) if (f.kind !== 'crate') expect(Math.hypot(p[0] - f.x, p[1] - f.y) - f.r, `${kind} ${f.kind}`).to.be.at.least(thin - 25);
          }
        }
      }
    }
  });

  it('knows which walkways are in view', () => {
    const middle = { x: 300, y: 200, w: 500, h: 300 };
    expect(routes.some(([, r]) => routeInView(r, middle))).to.equal(false);
    expect(routes.every(([, r]) => routeInView(r, { x: -900, y: -700, w: 3200, h: 2200 }))).to.equal(true);
    expect(routeInView(ROUTES.left, { x: -48, y: 100, w: 800, h: 400 })).to.equal(true); // a shoulder
    expect(routeLength([[0, 0], [30, 0], [30, 40]])).to.equal(70);
  });

  it('leads to every seat without walking over anyone or anything', () => {
    SEATS.forEach((seat, i) => {
      for (const way of seat.ways) {
        expect(way[way.length - 1]).to.deep.equal([seat.x, seat.y]);
        for (const p of along(way)) {
          expect(fromTable(p), `seat ${i} table`).to.be.at.least(PERSON_HALF);
          expect(from(p, BAR), `seat ${i} bar`).to.be.at.least(DEEP);
          // their own table they pull right up to
          for (const f of solid) expect(Math.hypot(p[0] - f.x, p[1] - f.y) - f.r, `seat ${i} ${f.kind}`).to.be.at.least(f.kind === 'sideTable' ? 65 : PERSON_HALF - 10);
          SEATS.forEach((s, j) => j !== i && expect(Math.hypot(p[0] - s.x, p[1] - s.y), `seat ${i} past ${j}`).to.be.at.least(PERSON_HALF + DEEP));
        }
      }
    });
    for (const p of Object.values(ROUND).flatMap((r) => along(r as Pt[]))) {
      expect(fromTable(p), 'barmaid table').to.be.at.least(PERSON_HALF);
      expect(from(p, BAR), 'barmaid bar').to.be.at.least(PERSON_HALF);
      for (const f of solid) expect(Math.hypot(p[0] - f.x, p[1] - f.y) - f.r, `barmaid ${f.kind}`).to.be.at.least(PERSON_HALF - 10);
      for (const s of SEATS) expect(Math.hypot(p[0] - s.x, p[1] - s.y), 'barmaid past a seat').to.be.at.least(PERSON_HALF + DEEP);
    }
  });

  it('keeps the barmaid\'s tray off the bar, the tables and the guests, even as she turns', () => {
    const { steps } = journey(roundLegs(1000), 350);
    const r = TRAY.r * PERSON_SCALE;
    for (const p of evenly(steps, 2000)) {
      const tray = inFront(p, 0, TRAY.ahead);
      expect(from(tray, BAR), 'bar').to.be.at.least(r + 5); // the iron band sticks out a little
      expect(fromTable(tray), 'table').to.be.at.least(r);
      for (const f of solid) expect(Math.hypot(tray[0] - f.x, tray[1] - f.y) - f.r, f.kind).to.be.at.least(r);
      for (const s of SEATS) expect(Math.hypot(tray[0] - s.x, tray[1] - s.y), 'a guest').to.be.at.least(r + PERSON_HALF);
    }
    const [x, y] = ROUND.toBar[1];
    expect(from(inFront({ x, y, turn: 180 }, 0, TRAY.ahead), BAR) - r, 'close enough to fill').to.be.below(25);
  });

  it('puts walks and waits together: turns on the spot, then goes', () => {
    const trip = journey([{ go: [[0, 0], [100, 0]] }, { face: 0, hold: 500 }, { go: [[100, 0], [0, 0]] }], 100);
    expect(trip.done).to.deep.equal([1000, 1950, 3400]); // 90 degrees round takes 450 ms
    expect(trip.stops).to.deep.equal([[1000, 2400]]);
    expect(trip.ms).to.equal(3400);
    expect(placeAt(trip.steps, 1900 / 3400)).to.include({ x: 100, y: 0, turn: 0 });
    expect(placeAt(trip.steps, 1).x).to.equal(0);
    const other = journey([{ go: [[100, 300], [100, -300]] }], 200);
    expect(meet({ start: 0, ...trip }, { start: 0, ...other }, 50)).to.equal(true);
    expect(meet({ start: 0, ...trip }, { start: 5000, ...other }, 50)).to.equal(false);
  });
});

describe('the people in the tavern', () => {
  /** The same "random" numbers every time. */
  const dice = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const everything: Rect = { x: -1400, y: -800, w: 4200, h: 2400 };

  for (const seed of [3, 77, 2024]) {
    it(`come, get their drinks, drink them and go, for an hour, without getting in each other's way (${seed})`, function () {
      this.timeout(20_000); // 18,000 steps; slow on a busy computer
      const crowd = new Crowd(0, dice(seed));
      const seen = { served: new Set<number>(), left: new Set<number>(), looks: new Set<string>(), barmaid: 0, passers: 0 };
      const waiting = new Map<number, number>();
      let longest = 0;
      for (let now = 0; now <= 3_600_000; now += 200) {
        const setOff = crowd.tick(now, everything) ?? [];
        for (const p of setOff) {
          seen.looks.add(p.look);
          if (p.look === 'barmaid') seen.barmaid++;
          else if (p.seat === undefined) seen.passers++;
          else if (p.fadeOut) seen.left.add(p.id);
        }
        const seated = crowd.people.filter((p) => p.seat !== undefined);
        expect(seated.length).to.be.at.most(MAX_GUESTS);
        expect(new Set(seated.map((p) => p.seat)).size, 'one to a seat').to.equal(seated.length);
        expect(new Set(crowd.people.map((p) => p.look)).size, 'nobody is here twice').to.equal(crowd.people.length);
        expect(crowd.walking.length).to.be.at.most(MAX_WALKING);
        const places = crowd.walking.map((p) => placeAt(p.steps, Math.min(1, (now - p.start) / p.ms)));
        places.forEach((a, i) => places.slice(i + 1).forEach((b) => Math.hypot(a.x - b.x, a.y - b.y) > 270 || expect.fail(`bump at ${now}`)));
        for (const p of seated) {
          if (p.mug === FULL) seen.served.add(p.id);
          if (p.sitting && !p.mug) {
            waiting.set(p.id, (waiting.get(p.id) ?? 0) + 200);
            longest = Math.max(longest, waiting.get(p.id)!);
          } else waiting.delete(p.id);
        }
      }
      expect(seen.left.size, 'guests who left').to.be.above(40);
      for (const id of seen.left) if (id > 3) expect(seen.served.has(id), `guest ${id} got a drink`).to.equal(true);
      expect(longest, 'longest without a drink').to.be.below(110_000);
      expect(seen.barmaid, 'rounds').to.be.within(20, 150);
      expect(seen.passers).to.be.above(40);
      expect(seen.looks.size).to.equal(7); // everyone but the bartender, who's always there
    });
  }

  it('has the cat and dogs stroll from spot to spot, out of the way, and mostly stay at home', () => {
    const crowd = new Crowd(0, dice(21));
    const home = new Map(crowd.pets.all.map((p) => [p.kind, p.spot]));
    const moved = new Map<string, number>();
    let [atHome, ticks] = [0, 0];
    for (let now = 0; now < 1_800_000; now += 200) {
      crowd.tick(now, everything);
      const pets = crowd.pets.all;
      expect(new Set(pets.map((p) => p.spot)).size, 'one to a spot').to.equal(4);
      expect(pets.filter((p) => !p.resting).length).to.be.at.most(1);
      const cat = pets.find((p) => p.kind === 'cat')!;
      ticks++;
      if (cat.resting && cat.spot === home.get('cat')) atHome++;
      for (const p of pets) {
        if (p.resting) continue;
        if (p.start === now) moved.set(p.kind, (moved.get(p.kind) ?? 0) + 1);
        const a = placeAt(p.steps, Math.min(1, (now - p.start) / p.ms));
        for (const w of crowd.walking) {
          const b = placeAt(w.steps, Math.min(1, (now - w.start) / w.ms));
          if (Math.hypot(a.x - b.x, a.y - b.y) < PET_GAP - 40) expect.fail(`${w.look} trips over the ${p.kind} at ${now}`);
        }
      }
    }
    for (const kind of home.keys()) expect(moved.get(kind), kind).to.be.above(5);
    expect(atHome / ticks, 'the cat stays by the fire').to.be.above(0.5);
  });

  it('lets you pet the animals, one stroke at a time, and they stay for more', () => {
    const pets = new Pets(0, () => 0); // everyone wants to get up at 10 s
    const get = (kind: string) => pets.all.find((p) => p.kind === kind)!;
    expect(pets.stroke('hound', 9_000)).to.equal(true);
    expect(pets.stroke('hound', 9_000 + PETTING_MS - 1), 'still at it').to.equal(false);
    expect(pets.stroke('cat', 9_000), 'another one can be petted meanwhile').to.equal(true);
    expect(pets.all.map((p) => [p.kind, p.strokes])).to.deep.equal([['cat', 1], ['hound', 1], ['collie', 0], ['terrier', 0]]);
    expect(get('hound').strokedAt).to.deep.equal([SPOTS[get('hound').spot].x, SPOTS[get('hound').spot].y]);
    pets.tick(10_000, []);
    expect(pets.all.filter((p) => !p.resting).map((p) => p.kind), 'the cat would have been first').to.deep.equal(['collie']);

    // on its way: it's petted where it is by then, and walks on
    const { steps, start, ms } = get('collie');
    expect(pets.stroke('collie', start + ms / 2)).to.equal(true);
    const half = placeAt(steps, 0.5);
    expect(get('collie').strokedAt).to.deep.equal([half.x, half.y]);
    expect(get('collie').steps).to.equal(steps);
    expect(get('collie').resting).to.equal(false);
  });

  it('gives guests something to do: each on their own, or two together until one of them stops', () => {
    const crowd = new Crowd(0, dice(31));
    const seen = new Map<string, number>();
    let hands = 0;
    for (let now = 0; now < 3_600_000; now += 200) {
      const before = new Map(crowd.people.map((p) => [p.id, p]));
      crowd.tick(now, everything);
      const at = (what: string) => crowd.people.filter((p) => p.doing === what);
      for (const p of crowd.people) {
        const was = before.get(p.id);
        if (p.doing && !was?.doing) seen.set(p.doing === 'solo' ? p.look : p.doing, (seen.get(p.doing === 'solo' ? p.look : p.doing) ?? 0) + 1);
        if (!p.sitting) expect([p.doing, p.laid, p.says], `${p.look} on their feet`).to.deep.equal([null, 0, null]);
        if (was && p.sips > was.sips) expect(p.doing === 'doze' || (p.doing === 'solo' && p.look === 'bard'), `${p.look} drinks with no hand free`).to.equal(false);
        if (p.laid === HAND && was!.laid < HAND) hands++;
        expect(p.laid).to.be.at.most(HAND);
      }
      expect(at('cards').length % 2, 'cards take two').to.equal(0);
      expect(at('chat').length % 2, 'and so does a chat').to.equal(0);
      for (const p of at('cards')) {
        const other = at('cards').find((o) => o !== p && SEATS[o.seat!].y === SEATS[p.seat!].y)!;
        expect(Math.abs(p.laid - other.laid), 'in turn').to.be.at.most(1);
      }
    }
    for (const what of ['cards', 'chat', 'doze', 'traveller', 'dwarf', 'wizard', 'rogue', 'bard', 'merchant']) expect(seen.get(what) ?? 0, what).to.be.above(2);
    expect(hands, 'hands of cards played out').to.be.above(20);
  });

  it('wakes whoever has dozed off for a toast, and everyone stops when a table goes over', () => {
    const crowd = new Crowd(0, dice(4));
    let now = 0;
    while (!crowd.people.some((p) => p.doing === 'doze') && now < 7_200_000) crowd.tick((now += 200), everything);
    const sleeper = crowd.people.find((p) => p.doing === 'doze')!;
    crowd.toast(now);
    crowd.tick((now += 200), everything);
    expect(crowd.people.find((p) => p.id === sleeper.id)!.doing).to.equal(null);
    if (sleeper.mug) {
      for (let i = 0; i < 6; i++) crowd.tick((now += 200), everything);
      expect(crowd.people.find((p) => p.id === sleeper.id)!.sips, 'and they drink to it').to.equal(sleeper.sips + 1);
    }
    while (!crowd.people.some((p) => p.doing) && now < 7_200_000) crowd.tick((now += 200), everything);
    crowd.startle(now);
    crowd.tick((now += 200), everything);
    expect(crowd.people.filter((p) => p.doing)).to.deep.equal([]);
  });

  it('has guests come back as someone else', () => {
    const crowd = new Crowd(0, dice(8));
    const wore = new Map<string, number[]>();
    for (let now = 0; now < 3_600_000; now += 200) {
      for (const p of crowd.tick(now, everything) ?? []) if (p.fadeIn && p.look !== 'barmaid') wore.set(p.look, [...(wore.get(p.look) ?? []), p.outfit]);
    }
    expect(wore.size).to.equal(6);
    for (const [look, worn] of wore) {
      worn.slice(1).forEach((o, i) => expect(o, `${look} in the same clothes twice running`).to.not.equal(worn[i]));
      expect(new Set(worn).size, look).to.equal(OUTFITS);
    }
  });

  it('has the bartender take each mug to the one who asked, staying behind the bar', () => {
    const crowd = new Crowd(0, dice(5));
    let slid = 0;
    for (let now = 0; now < 900_000; now += 200) {
      const before = crowd.slides;
      crowd.tick(now, everything);
      const b = placeAt(crowd.bartender.steps, Math.min(1, crowd.bartender.ms ? (now - crowd.bartender.start) / crowd.bartender.ms : 1));
      expect(from([b.x, b.y], BAR), 'behind the counter').to.be.at.least(DEEP);
      expect(b.x).to.be.above(SHELF.x + SHELF.w + DEEP - 40);
      for (const s of crowd.slides.filter((x) => !before.includes(x))) {
        if (s.to[1] < BAR.y) continue; // onto the barmaid's tray
        const [near] = SEATS.filter((seat) => crowd.people.some((p) => p.sitting && SEATS[p.seat!] === seat)).sort((p, q) => Math.hypot(p.x - s.to[0], p.y - s.to[1]) - Math.hypot(q.x - s.to[0], q.y - s.to[1]));
        expect(Math.hypot(near.x - s.to[0], near.y - s.to[1])).to.be.below(210); // within reach of a guest
        if (near.at === 'bar') {
          expect(from(s.to, BAR)).to.equal(0);
          expect(from(s.from, BAR)).to.equal(0);
          expect(Math.abs(b.y - near.y), 'bartender is there').to.be.below(5);
          slid++;
        }
      }
    }
    expect(slid).to.be.above(5);
  });

  it('nobody sets off while you can\'t see the room, and a toast makes everyone drink', () => {
    const crowd = new Crowd(0, dice(9));
    for (let now = 0; now < 120_000; now += 200) expect(crowd.tick(now, { x: 300, y: 200, w: 500, h: 300 }) ?? []).to.deep.equal([]);
    expect(crowd.people).to.have.length(3);
    const before = crowd.people.map((p) => p.sips);
    crowd.toast(120_000);
    crowd.tick(121_000, { x: 300, y: 200, w: 500, h: 300 });
    expect(crowd.people.map((p) => p.sips)).to.deep.equal(before.map((n) => n + 1));
    expect(crowd.pets.all.map((p) => p.cheers), 'tails wag').to.deep.equal([1, 1, 1, 1]);
  });

  it('brings the barmaid round when called, and she leaves nobody at the tables with an empty mug', () => {
    const crowd = new Crowd(0, dice(11));
    crowd.callRound();
    const tray = new Set<number>();
    let empty = 0;
    for (let now = 0; now < 60_000; now += 200) {
      crowd.tick(now, everything);
      const she = crowd.people.find((p) => p.look === 'barmaid');
      if (!she) continue;
      tray.add(she.carrying);
      const dry = crowd.people.filter((p) => p.sitting && p.mug === 0 && SEATS[p.seat!].at === 'table').length;
      if (Math.abs(now - she.start - she.done[3] + 2300) < 200) empty = dry; // as she starts handing them out
      if (Math.abs(now - she.start - she.done[3]) < 100 && empty) expect(dry).to.equal(0);
    }
    expect([...tray]).to.include.members([0, 3]);
  });
});

describe("the room's pictures", () => {
  it('stand in when far out, in the size that needs shrinking least', () => {
    // one picture pixel per screen pixel at this zoom
    const even = 1 / UNIT;
    expect(pictureWillDo(even, 1, 1)).to.equal(true);
    expect(pictureWillDo(even * 1.3, 1, 1)).to.equal(false);
    // a sharper screen, or a smaller picture, needs the drawing sooner
    expect(pictureWillDo(even, 2, 1)).to.equal(false);
    expect(pictureWillDo(even, 1, 0.5)).to.equal(false);
    expect([1, 0.5, 0.25, 0.1].map((k) => sizeFor(even * k, 1, 1))).to.deep.equal([1, 0.5, 0.25, 0.25]);
    // closer in than any will do: the biggest one, while the drawing is on its way
    expect(sizeFor(even * 5, 1, 1)).to.equal(1);
  });
});
