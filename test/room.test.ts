import { expect } from 'chai';
import { BAR, BAR_LANTERN, CHAIR_BACK, CHAIR_HALF, FURNITURE, LIGHTS, PERSON_HALF, PX_PER_CM, ROUND, ROUTES, SEATS, SHELF, TABLE, chairAt, hasRoom, journey, meet, placeAt, routeInView, routeLength, walk } from '../src/ui/roomRoutes';
import { Crowd, FULL, MAX_GUESTS, MAX_WALKING } from '../src/ui/roomCrowd';
import type { Rect } from '../src/game/geometry';
import type { Pt } from '../src/ui/tableProps';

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

  it('pushes in an empty chair and knocks over that of someone who is out', () => {
    const past = (s: 'empty' | 'taken' | 'fallen') => -chairAt([0, 0], s).y;
    expect(past('empty')).to.be.below(past('taken'));
    expect(past('taken')).to.be.below(past('fallen'));
    expect(chairAt([1, 1], 'empty').turn).to.equal(0);
    expect(chairAt([1, 0], 'empty').turn).to.equal(180);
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
    // facing the way they go: along the top to the right, then down the side
    const turns = walk(ROUTES.topRight).map((s) => s.turn);
    expect(turns[0]).to.be.closeTo(90, 1e-6);
    expect(turns[turns.length - 1]).to.be.closeTo(180, 1e-6);
  });

  it('glows only where there is a fire or a lantern to see', () => {
    for (const l of LIGHTS) expect([...FURNITURE, BAR_LANTERN].some((f) => f.x === l.x && f.y === l.y), l.kind).to.equal(true);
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
        const places = crowd.walking.filter((p) => p.look !== 'cat').map((p) => placeAt(p.steps, Math.min(1, (now - p.start) / p.ms)));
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
      expect(seen.looks.size).to.equal(8); // everyone but the bartender, who's always there
    });
  }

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
