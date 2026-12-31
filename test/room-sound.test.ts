import { expect } from 'chai';
import { Crowd } from '../src/ui/roomCrowd';
import { chatter, hearing, humming, roomCues, type Cue, type Room } from '../src/ui/roomCues';
import { ROOM, SEATS, TABLE } from '../src/ui/roomRoutes';
import { BAR, CHORDS, SCALE, TUNE_BARS, tune } from '../src/ui/roomTune';
import { cheer, crackling, groan, hertz, laugh, mumble, murmur, pluck, purr } from '../src/ui/synth';

/** The same numbers every time. */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const roomOf = ({ people, bartender, slides, pets }: Crowd): Room => ({ people, bartender, slides, pets: pets.all });
const loudest = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** How strongly a sound has one pitch in it. */
const strength = (x: Float32Array, rate: number, freq: number) => {
  let [re, im] = [0, 0];
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos((2 * Math.PI * freq * i) / rate);
    im += x[i] * Math.sin((2 * Math.PI * freq * i) / rate);
  }
  return Math.hypot(re, im) / x.length;
};

describe('what you hear in the tavern', () => {
  it('goes with what people are seen to do, and with nothing else', () => {
    const crowd = new Crowd(0, dice(7));
    const heard: Cue[] = [];
    let was = roomOf(crowd);
    let [sips, cards, slides, says] = [0, 0, 0, 0];
    for (let now = 0; now < 1_800_000; now += 200) {
      if (now % 300_000 === 0) crowd.toast(now);
      crowd.tick(now, ROOM);
      const is = roomOf(crowd);
      for (const p of is.people) {
        const old = was.people.find((o) => o.id === p.id);
        if (!old) continue;
        sips += p.sips - old.sips;
        cards += Math.max(0, p.laid - old.laid);
        if (p.says && p.says !== old.says) says++;
      }
      slides += is.slides.filter((s) => !was.slides.some((o) => o.id === s.id)).length;
      heard.push(...roomCues(was, is));
      was = is;
    }
    const count = (kind: Cue['kind']) => heard.filter((c) => c.kind === kind).length;
    expect(count('mug')).to.equal(sips).and.to.be.above(50);
    expect(count('card')).to.equal(cards).and.to.be.above(20);
    expect(count('slide')).to.equal(slides).and.to.be.above(20);
    expect(count('says')).to.equal(says).and.to.be.above(20);
    expect(count('gather')).to.be.above(2);
    expect(count('pour'), 'a pour for every drink, or for three on a tray').to.be.within(slides / 3, slides);
    expect(count('cheer'), 'from the bar and the tables').to.equal(12);
    for (const c of heard) {
      expect(c.after).to.be.within(0, 20_000);
      expect(c.at[0]).to.be.within(ROOM.x, ROOM.x + ROOM.w);
      expect(c.at[1]).to.be.within(ROOM.y, ROOM.y + ROOM.h);
    }
  });

  it('has a petted dog bark and the cat purr, where they are', () => {
    const crowd = new Crowd(0, dice(3));
    const was = roomOf(crowd);
    crowd.pets.stroke('hound', 1000);
    crowd.pets.stroke('cat', 1000);
    const cues = roomCues(was, roomOf(crowd));
    expect(cues.map((c) => (c.kind === 'woof' ? c.who : c.kind))).to.have.members(['purr', 'hound']);
    for (const c of cues) expect(crowd.pets.all.map((p) => p.strokedAt)).to.deep.include(c.at);
    expect(roomCues(roomOf(crowd), roomOf(crowd)), 'once').to.deep.equal([]);
  });

  it('has something to hear from everyone who keeps busy, and sleepers only snore', () => {
    const crowd = new Crowd(0, dice(31));
    const kinds = new Set<string>();
    for (let now = 0; now < 3_600_000; now += 200) {
      crowd.tick(now, ROOM);
      for (const p of crowd.people) {
        const h = humming(p);
        if (h) kinds.add(h);
        expect(h !== null, `${p.look} ${p.doing}`).to.equal(p.doing === 'solo' || p.doing === 'doze');
      }
    }
    expect([...kinds].sort()).to.deep.equal(['bite', 'coin', 'coins', 'lute', 'magic', 'paper', 'snore']);
  });

  it('is louder up close, on the side where you see it, and never quite gone', () => {
    const bar = [SEATS[0].x, SEATS[0].y] as const;
    const over = (x: number, y: number, w: number) => ({ x: x - w / 2, y: y - w / 3.2, w, h: w / 1.6 });
    const near = hearing([...bar], over(bar[0], bar[1], 900));
    const table = hearing([...bar], over(TABLE.w / 2, TABLE.h / 2, 1500));
    const out = hearing([...bar], over(TABLE.w / 2, TABLE.h / 2, 6000));
    expect(near.loud).to.be.above(0.9);
    expect(near.pan).to.be.closeTo(0, 0.01);
    expect(table.loud).to.be.below(near.loud * 0.7);
    expect(table.pan).to.be.below(-0.5);
    expect(out.loud).to.be.below(table.loud);
    expect(out.loud).to.be.above(0.2);
  });

  it('has more talk where more people sit', () => {
    const crowd = new Crowd(0, dice(1)); // the regulars: one at the bar, two at a table
    const talk = chatter(crowd.people);
    expect(talk.tables).to.be.above(talk.bar);
    expect(chatter([]).bar).to.be.above(0); // the bartender is always there
  });
});

describe("the bard's tunes", () => {
  it('stay in the mode, rest on the chords, and come home at the end', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const { notes, chords } = tune(dice(seed));
      seen.add(notes.map((n) => n.note).join());
      expect(chords.length).to.equal(TUNE_BARS);
      for (const n of notes) {
        expect(SCALE, `tune ${seed}`).to.include(n.note % 12);
        expect(n.note).to.be.within(45, 79);
        expect(n.at).to.be.within(0, TUNE_BARS * BAR - 1);
        // on the first beat of a bar it belongs to the chord, but for the little run at the close
        const bar = Math.floor(n.at / BAR);
        if (n.at % BAR === 0 && bar !== 7 && bar !== 15) expect(CHORDS[chords[bar]] as readonly number[], `tune ${seed}, bar ${bar}`).to.include(n.note % 12);
      }
      const melody = notes.filter((n) => n.note >= 62);
      expect(melody.at(-1)!.note % 12, 'ends on D').to.equal(2);
      const leaps = melody.slice(1).map((n, i) => Math.abs(n.note - melody[i].note));
      expect(Math.max(...leaps), 'can be sung').to.be.at.most(17);
      expect(leaps.filter((l) => l <= 5).length / leaps.length).to.be.above(0.8);
    }
    expect(seen.size, 'a new one each time').to.be.above(55);
  });

  it('are in tune', () => {
    const rate = 24000;
    for (const note of [45, 50, 57, 62, 69, 74, 79]) {
      const x = pluck(rate, hertz(note), 1.5, dice(note));
      const cents = Array.from({ length: 81 }, (_, i) => i - 40);
      const at = (c: number) => strength(x, rate, hertz(note + c / 100));
      const best = cents.reduce((a, b) => (at(b) > at(a) ? b : a));
      expect(Math.abs(best), `note ${note} is ${best} cents off`).to.be.at.most(8);
      expect(rms(x.slice(-rate / 5)), 'dies away').to.be.below(rms(x.slice(0, rate / 5)) / 5);
    }
  });
});

describe('the sounds themselves', () => {
  const rate = 16000;
  const all: Record<string, Float32Array> = {
    mumble: mumble(rate, 110, dice(1)),
    laugh: laugh(rate, 180, dice(2)),
    groan: groan(rate, 90, dice(3)),
    cheer: cheer(rate, dice(4)),
    murmur: murmur(rate, 8, dice(5)),
    purr: purr(rate, 2, dice(7)),
    fire: crackling(rate, 6, dice(6)),
  };

  it('are never broken or too loud', () => {
    for (const [name, x] of Object.entries(all)) {
      expect(x.every(Number.isFinite), name).to.equal(true);
      expect(loudest(x), name).to.be.closeTo(0.8, 0.01);
      expect(Math.abs(x.reduce((a, b) => a + b, 0) / x.length), `${name} is centred`).to.be.below(0.03);
    }
  });

  it('loop without a click, and without a hole', () => {
    for (const name of ['murmur', 'fire']) {
      const x = all[name];
      const steps = Array.from(x, (v, i) => Math.abs(v - x[(i + 1) % x.length])).sort((a, b) => a - b);
      expect(Math.abs(x[x.length - 1] - x[0]), name).to.be.at.most(steps[Math.floor(steps.length * 0.999)]);
      for (let i = 0; i + rate <= x.length; i += rate) expect(rms(x.slice(i, i + rate)), `${name} at ${i / rate} s`).to.be.above(rms(x) * 0.25);
    }
  });
});
