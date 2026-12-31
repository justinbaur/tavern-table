// Plays the tavern: a fire and a murmur underneath, and over them what people
// are seen to do (roomCues.ts), each from its own place in the room. The samples
// come from synth.ts and the bard's tunes from roomTune.ts. Off by default
// (`ambience`), and quiet while the tab is hidden.

import type { Rect } from '../game/geometry';
import { CYCLES, chatter, hearing, humming, roomCues, type Cue, type Humming, type Room } from './roomCues';
import type { Look, Someone } from './roomCrowd';
import { PETTING_MS, type PetKind } from './roomPets';
import { DOORS, FURNITURE, placeAt, type DoorName } from './roomRoutes';
import { DOOR_MS } from './roomWalls';
import { BAR, EIGHTH_S, TUNE_BARS, tune, type Note } from './roomTune';
import { audio, burst, envelope, jitter, noise, sweep } from './sound';
import { cheer, crackling, groan, hertz, laugh, mumble, murmur, pluck, purr } from './synth';
import type { Pt } from './tableProps';

/** Enough for voices and a fire, and a third of the work of the full rate. The murmur is duller still. */
const RATE = 16000;
const MURMUR_RATE = 11025;
const LUTE_RATE = 24000;
/** Seconds. Different, so that together they never repeat. */
const [MURMUR_S, FIRE_S] = [19, 13];
/** How loud each is, before the player's own volume. */
const LEVEL = { fire: 0.2, murmur: 0.13, lute: 0.17, voice: 0.1, cheer: 0.2, things: 0.4 } as const;
const TICK_MS = 200;
/** Sounds are lined up this far ahead, in seconds, so a late timer isn't heard. */
const AHEAD = 0.6;
const [BAR_TALK, TABLE_TALK]: Pt[] = [[-600, 285], [2130, 390]];
const BRAZIER = FURNITURE.filter((f) => f.kind === 'brazier').map(({ x, y }): Pt => [x, y])[0];
/** Everyone's voice, in hertz. */
const PITCH: Record<Look, number> = { barmaid: 205, bartender: 105, traveller: 128, dwarf: 88, wizard: 112, rogue: 178, bard: 150, merchant: 190 };

/** How high each bark is, against the terrier's. The cat has other ways. */
const BARK: Record<PetKind, number> = { terrier: 1, collie: 0.8, hound: 0.55, cat: 1 };

/** The volume slider goes by ear, so more finely where it's quiet. Halfway is well under the turn sounds; all the way up, about level. */
export const loudness = (volume: number) => Math.max(0, Math.min(1, volume)) ** 1.4 * 4.2;

/** Somewhere in the room that sound comes from. */
interface Place {
  node: AudioNode;
  move(at: Pt): void;
  end(): void;
}

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
  place: Place;
}

let loops: { murmur: AudioBuffer; fire: AudioBuffer } | null = null;
const strings = new Map<number, AudioBuffer>();

function buffer(ac: AudioContext, data: Float32Array, rate: number): AudioBuffer {
  const b = ac.createBuffer(1, data.length, rate);
  b.getChannelData(0).set(data);
  return b;
}

/** The two loops, made once: they don't belong to a context. In two goes, so the page doesn't stand still. */
async function makeLoops(ac: AudioContext) {
  if (loops) return loops;
  const pause = () => new Promise((r) => setTimeout(r, 30));
  await pause();
  const fire = buffer(ac, crackling(RATE, FIRE_S, Math.random), RATE);
  await pause();
  return (loops ??= { fire, murmur: buffer(ac, murmur(MURMUR_RATE, MURMUR_S, Math.random), MURMUR_RATE) });
}

/** The room itself: a short, dull echo off timber. */
function echoes(ac: AudioContext): AudioBuffer {
  const hall = ac.createBuffer(2, Math.round(ac.sampleRate * 0.7), ac.sampleRate);
  for (const c of [0, 1]) {
    const d = hall.getChannelData(c);
    let y = 0;
    for (let i = 0; i < d.length; i++) d[i] = y += ((Math.random() * 2 - 1) * Math.exp((-7 * i) / d.length) - y) * 0.3;
  }
  return hall;
}

function string(ac: AudioContext, note: number): AudioBuffer {
  let b = strings.get(note);
  if (!b) strings.set(note, (b = buffer(ac, pluck(LUTE_RATE, hertz(note), note < 60 ? 2.2 : 1.6, Math.random), LUTE_RATE)));
  return b;
}

/** Seconds that the longest one-off sound rings on. */
const RINGS_S = 5;

export class RoomSound {
  private room: Room | null = null;
  private view: Rect | null = null;
  private volume = 0;
  private hidden = false;
  private out: GainNode;
  private dry: GainNode;
  private echo: GainNode;
  private timer: ReturnType<typeof setInterval>;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private fire: Loop | null = null;
  private talk: { bar: Loop; tables: Loop } | null = null;
  private stopped = false;
  /** What each guest is in the middle of, and when it's next heard. */
  private hums = new Map<number, { kind: Humming; next: number; place: Place; notes: Note[]; ends: number }>();
  /** Open doors, and what will shut them. */
  private doors = new Map<DoorName, ReturnType<typeof setTimeout>>();
  private hushedUntil = 0;

  /** Null if this browser can't. `look`: what's on screen, in the painting's pixels. */
  static start(look: () => Rect | null): RoomSound | null {
    const ac = audio();
    return ac && new RoomSound(ac, look);
  }

  private constructor(private ac: AudioContext, private look: () => Rect | null) {
    this.out = ac.createGain();
    this.out.gain.value = 0;
    // whatever happens at once, it never gets loud
    const lid = ac.createDynamicsCompressor();
    lid.threshold.value = -20;
    lid.ratio.value = 6;
    this.dry = ac.createGain();
    this.echo = ac.createGain();
    this.echo.gain.value = 0.35;
    const walls = ac.createConvolver();
    walls.buffer = echoes(ac);
    this.dry.connect(lid);
    this.echo.connect(walls).connect(lid);
    lid.connect(this.out).connect(ac.destination);

    this.view = look();
    void makeLoops(ac).then((b) => {
      if (this.stopped) return;
      this.fire = this.loop(b.fire, BRAZIER, LEVEL.fire, 0);
      // the same murmur from two places, half of it apart, so it isn't heard twice
      this.talk = { bar: this.loop(b.murmur, BAR_TALK, 0, 0), tables: this.loop(b.murmur, TABLE_TALK, 0, MURMUR_S / 2) };
    });
    this.timer = setInterval(() => this.tick(), TICK_MS);
    // browsers keep quiet until the page has been clicked, or on a phone until the finger lifts
    addEventListener('pointerup', this.wake);
    addEventListener('keydown', this.wake);
    document.addEventListener('visibilitychange', this.hide);
    this.hide();
  }

  private wake = () => void audio();
  private hide = () => {
    this.hidden = document.hidden;
    if (this.hidden) this.endHums(); // they start again when it's back
    this.setVolume(this.volume);
  };

  setVolume(volume: number) {
    this.volume = volume;
    this.out.gain.setTargetAtTime(this.hidden ? 0 : loudness(volume), this.ac.currentTime, 0.15);
  }

  /** While it isn't allowed to play yet, everything would pile up and go off at once. */
  private get mute() {
    return this.ac.state !== 'running' || this.hidden;
  }

  // ---------------------------------------------------------------- places

  private at(at: Pt): Place {
    const { ac } = this;
    const gain = ac.createGain();
    const pan = ac.createStereoPanner();
    gain.connect(pan);
    pan.connect(this.dry);
    pan.connect(this.echo);
    let first = true;
    const move = (to: Pt) => {
      if (!this.view) return;
      const h = hearing(to, this.view);
      if (first) [gain.gain.value, pan.pan.value] = [h.loud, h.pan];
      else {
        gain.gain.setTargetAtTime(h.loud, ac.currentTime, 0.12);
        pan.pan.setTargetAtTime(h.pan, ac.currentTime, 0.12);
      }
      first = false;
    };
    move(at);
    return { node: gain, move, end: () => pan.disconnect() };
  }

  /** For one sound: tidied away once it's over. */
  private once(at: Pt, level: number, seconds = RINGS_S): AudioNode {
    const place = this.at(at);
    const g = this.ac.createGain();
    g.gain.value = level;
    g.connect(place.node);
    this.later(place.end, seconds * 1000);
    return g;
  }

  private later(run: () => void, ms: number) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      run();
    }, ms);
    this.timers.add(t);
    return t;
  }

  private loop(b: AudioBuffer, at: Pt, level: number, from: number): Loop {
    const place = this.at(at);
    const gain = this.ac.createGain();
    gain.gain.value = level;
    const src = this.ac.createBufferSource();
    src.buffer = b;
    src.loop = true;
    src.connect(gain).connect(place.node);
    src.start(0, from);
    return { src, gain, place };
  }

  private play(b: AudioBuffer, out: AudioNode, at: number, level = 1) {
    const src = this.ac.createBufferSource();
    src.buffer = b;
    const g = this.ac.createGain();
    g.gain.value = level;
    src.connect(g).connect(out);
    src.start(at);
  }

  // ---------------------------------------------------------------- what happens

  /** The room as it is now. */
  follow(next: Room) {
    const cues = this.room ? roomCues(this.room, next) : [];
    this.room = next;
    if (this.mute) return;
    for (const c of cues) this.cue(c);
  }

  private cue(c: Cue) {
    const { ac } = this;
    const at = ac.currentTime + 0.02 + c.after / 1000;
    const out = this.once(c.at, c.kind === 'cheer' ? LEVEL.cheer : c.kind === 'says' ? LEVEL.voice : LEVEL.things, RINGS_S + c.after / 1000);
    switch (c.kind) {
      case 'mug':
        return mugDown(ac, out, at, 0.5);
      case 'card':
        return card(ac, out, at, 0.55);
      case 'gather':
        for (let i = 0; i < 9; i++) card(ac, out, at + 0.25 + i * jitter(0.055, 0.2), 0.3);
        return;
      case 'slide':
        burst(ac, out, at, { type: 'bandpass', freq: 750, q: 0.8, peak: 0.16, decay: c.ms / 1000 });
        return mugDown(ac, out, at + c.ms / 1000, 0.6);
      case 'pour':
        return pouring(ac, out, at, c.ms / 1000);
      case 'says': {
        const say = c.topic === 'crown' ? laugh : c.topic === 'skull' ? groan : mumble;
        return this.play(buffer(ac, say(RATE, jitter(PITCH[c.look], 0.05), Math.random), RATE), out, at);
      }
      case 'cheer':
        return this.play(buffer(ac, cheer(RATE, Math.random), RATE), out, at);
      case 'woof':
        woof(ac, out, at, BARK[c.who]);
        return woof(ac, out, at + jitter(0.34, 0.1), BARK[c.who]);
      case 'purr':
        return this.play(buffer(ac, purr(RATE, PETTING_MS / 1000, Math.random), RATE), out, at, 0.7);
    }
  }

  /** Somebody goes through a door `ms` from now (`swing` in roomWalls.tsx moves it). */
  door(name: DoorName, ms: number) {
    this.later(() => {
      const [x, y] = [DOORS[name].x, DOORS[name].y];
      const shut = this.doors.get(name);
      if (shut) clearTimeout(shut);
      else if (!this.mute) creak(this.ac, this.once([x, y], LEVEL.things), this.ac.currentTime + 0.02);
      this.doors.set(
        name,
        this.later(() => {
          this.doors.delete(name);
          if (!this.mute) thud(this.ac, this.once([x, y], LEVEL.things), this.ac.currentTime + 0.02);
        }, DOOR_MS.open + DOOR_MS.held + DOOR_MS.shut * 0.9),
      );
    }, Math.max(0, ms - DOOR_MS.lead));
  }

  /** A table goes over: a gasp, and nobody says a word for a moment. */
  startled() {
    if (this.mute) return;
    this.hushedUntil = this.ac.currentTime + 4;
    for (const at of [BAR_TALK, TABLE_TALK]) burst(this.ac, this.once(at, LEVEL.things), this.ac.currentTime + 0.35, { type: 'bandpass', freq: 1500, q: 0.7, peak: 0.12, decay: 0.5 });
  }

  // ---------------------------------------------------------------- what goes on

  private tick() {
    this.view = this.look() ?? this.view;
    const { ac, room } = this;
    if (!room || this.mute) return;
    const now = ac.currentTime;
    this.fire?.place.move(BRAZIER);
    const talk = chatter(room.people);
    const hushed = now < this.hushedUntil;
    for (const [loop, at, level] of this.talk ? ([[this.talk.bar, BAR_TALK, talk.bar], [this.talk.tables, TABLE_TALK, talk.tables]] as const) : []) {
      loop.place.move(at);
      loop.gain.gain.setTargetAtTime(hushed ? 0 : level * LEVEL.murmur, now, hushed ? 0.1 : 1.6);
    }

    const busy = new Map(room.people.map((p) => [p.id, p] as const).filter(([, p]) => humming(p)));
    for (const [id, h] of this.hums) if (!busy.has(id) || humming(busy.get(id)!) !== h.kind) this.endHum(id);
    for (const [id, p] of busy) this.hum(id, p, now);
  }

  private hum(id: number, p: Someone, now: number) {
    const kind = humming(p)!;
    const { x, y } = placeAt(p.steps, 1);
    let h = this.hums.get(id);
    if (!h) this.hums.set(id, (h = { kind, next: now + (kind === 'lute' ? 0.4 : CYCLES[kind].first), place: this.at([x, y]), notes: [], ends: 0 }));
    h.place.move([x, y]);
    if (kind === 'lute') return this.strum(h, now);
    while (h.next < now + AHEAD) {
      const g = this.ac.createGain();
      g.gain.value = LEVEL.things;
      g.connect(h.place.node);
      if (h.next > now - 0.1) HUMS[kind](this.ac, g, Math.max(now, h.next));
      h.next += CYCLES[kind].every;
    }
  }

  /** The bard's next few notes, and another tune when this one is done. */
  private strum(h: { next: number; place: Place; notes: Note[]; ends: number }, now: number) {
    if (!h.notes.length && now + AHEAD > h.ends) {
      if (h.ends) h.next = h.ends;
      h.notes = tune(Math.random).notes;
      h.ends = h.next + (TUNE_BARS + 1) * BAR * EIGHTH_S;
    }
    while (h.notes.length && h.next + h.notes[0].at * EIGHTH_S < now + AHEAD) {
      const n = h.notes.shift()!;
      const at = h.next + n.at * EIGHTH_S;
      // nobody plays quite on the beat
      if (at > now - 0.05) this.play(string(this.ac, n.note), h.place.node, Math.max(now, at + Math.random() * 0.014), n.loud * LEVEL.lute * jitter(1, 0.12));
    }
  }

  private endHum(id: number) {
    const h = this.hums.get(id);
    this.hums.delete(id);
    // let the last note ring
    if (h) this.later(h.place.end, 3000);
  }
  private endHums() {
    for (const id of [...this.hums.keys()]) this.endHum(id);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timers.forEach(clearTimeout);
    removeEventListener('pointerup', this.wake);
    removeEventListener('keydown', this.wake);
    document.removeEventListener('visibilitychange', this.hide);
    this.out.gain.setTargetAtTime(0, this.ac.currentTime, 0.08);
    setTimeout(() => {
      for (const l of [this.fire, this.talk?.bar, this.talk?.tables]) l?.src.stop();
      this.out.disconnect();
    }, 600);
  }
}

// ------------------------------------------------------------------ small sounds

type Sound = (ac: AudioContext, out: AudioNode, at: number) => void;

function mugDown(ac: AudioContext, out: AudioNode, at: number, peak: number) {
  sweep(ac, out, at, jitter(185), 80, 0.09, peak * 0.7);
  burst(ac, out, at, { type: 'lowpass', freq: 800, peak: peak * 0.5, decay: 0.05 });
}

function card(ac: AudioContext, out: AudioNode, at: number, peak: number) {
  burst(ac, out, at, { type: 'bandpass', freq: jitter(2600, 0.15), q: 0.9, peak, decay: 0.03 });
  burst(ac, out, at + 0.012, { type: 'lowpass', freq: 500, peak: peak * 0.4, decay: 0.03 });
}

/** Ale from a keg: the mug sounds higher as it fills. */
function pouring(ac: AudioContext, out: AudioNode, at: number, seconds: number) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  src.loop = true;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(420, at);
  f.frequency.exponentialRampToValueAtTime(1100, at + seconds);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.09, at + 0.12);
  g.gain.setValueAtTime(0.09, at + seconds - 0.2);
  g.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  src.connect(f).connect(g).connect(out);
  src.start(at);
  src.stop(at + seconds + 0.05);
  for (let t = 0.1; t < seconds - 0.15; t += jitter(0.13, 0.35)) {
    const up = 1 + (0.8 * t) / seconds;
    sweep(ac, out, at + t, jitter(190 * up, 0.12), jitter(400 * up, 0.12), 0.06, 0.16);
  }
}

/** Dry hinges, and the latch. */
function creak(ac: AudioContext, out: AudioNode, at: number) {
  burst(ac, out, at, { type: 'bandpass', freq: 1900, q: 3, peak: 0.3, decay: 0.03 });
  const osc = ac.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(jitter(48, 0.2), at + 0.06);
  osc.frequency.linearRampToValueAtTime(jitter(105, 0.2), at + 0.35);
  osc.frequency.linearRampToValueAtTime(jitter(70, 0.2), at + 0.62);
  const wood = ac.createBiquadFilter();
  wood.type = 'bandpass';
  wood.frequency.value = jitter(820, 0.15);
  wood.Q.value = 5;
  osc.connect(wood).connect(envelope(ac, out, at + 0.06, 0.2, 0.5, 0.12));
  osc.start(at + 0.06);
  osc.stop(at + 0.75);
}

const thud: Sound = (ac, out, at) => {
  sweep(ac, out, at, jitter(105), 45, 0.2, 0.55);
  burst(ac, out, at, { type: 'lowpass', freq: 380, peak: 0.4, decay: 0.1 });
  burst(ac, out, at + 0.05, { type: 'bandpass', freq: 1700, q: 3, peak: 0.14, decay: 0.03 });
};

/** A small ring of metal: a coin. */
function ting(ac: AudioContext, out: AudioNode, at: number, pitch: number, peak: number, decay: number) {
  for (const [ratio, level] of [[1, 1], [1.58, 0.6], [2.24, 0.35]] as const) {
    const osc = ac.createOscillator();
    osc.frequency.value = pitch * ratio;
    osc.connect(envelope(ac, out, at, peak * level, decay / ratio, 0.002));
    osc.start(at);
    osc.stop(at + decay + 0.05);
  }
}

function woof(ac: AudioContext, out: AudioNode, at: number, pitch: number) {
  const osc = ac.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(jitter(300) * pitch, at);
  osc.frequency.exponentialRampToValueAtTime(jitter(460) * pitch, at + 0.04);
  osc.frequency.exponentialRampToValueAtTime(210 * pitch, at + 0.17);
  const mouth = ac.createBiquadFilter();
  mouth.type = 'bandpass';
  mouth.frequency.value = 850 * Math.sqrt(pitch); // a bigger mouth
  mouth.Q.value = 1.4;
  osc.connect(mouth).connect(envelope(ac, out, at, 0.5, 0.17, 0.02));
  osc.start(at);
  osc.stop(at + 0.25);
  burst(ac, out, at, { type: 'bandpass', freq: 1100, q: 1, peak: 0.12, decay: 0.12 });
}

/** Once each time round, for as long as they're at it. */
const HUMS: Record<Exclude<Humming, 'lute'>, Sound> = {
  // flicked up, and caught
  coin(ac, out, at) {
    ting(ac, out, at, jitter(3300, 0.03), 0.07, 0.45);
    burst(ac, out, at + 1.08, { type: 'lowpass', freq: 900, peak: 0.12, decay: 0.03 });
  },
  coins(ac, out, at) {
    for (let i = 0; i < 1 + Math.random() * 3; i++) ting(ac, out, at + i * jitter(0.13, 0.3), jitter(2900, 0.12), 0.055, 0.12);
  },
  bite(ac, out, at) {
    for (let i = 0; i < 4; i++) burst(ac, out, at + i * jitter(0.23, 0.15), { type: 'bandpass', freq: jitter(1300, 0.3), q: 1.5, peak: 0.12, decay: 0.05 });
  },
  magic(ac, out, at) {
    const pitch = [587, 659, 880, 988, 1175][Math.floor(Math.random() * 5)] * 2;
    for (const off of [1, 1.004]) {
      const osc = ac.createOscillator();
      osc.frequency.value = pitch * off;
      osc.connect(envelope(ac, out, at, 0.022, 1.5, 0.35));
      osc.start(at);
      osc.stop(at + 2);
    }
  },
  paper(ac, out, at) {
    for (let i = 0; i < 3; i++) burst(ac, out, at + i * jitter(0.12, 0.4), { type: 'highpass', freq: jitter(2400, 0.2), peak: 0.06, decay: jitter(0.07, 0.4) });
  },
  // in through the nose, and out
  snore(ac, out, at) {
    const src = ac.createBufferSource();
    src.buffer = noise(ac);
    src.loop = true;
    const nose = ac.createBiquadFilter();
    nose.type = 'bandpass';
    nose.frequency.value = jitter(260, 0.1);
    nose.Q.value = 2;
    const rattle = ac.createGain();
    rattle.gain.value = 0.5;
    const osc = ac.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(24, at);
    osc.frequency.linearRampToValueAtTime(33, at + 1.4);
    const depth = ac.createGain();
    depth.gain.value = 0.5;
    osc.connect(depth).connect(rattle.gain);
    src.connect(nose).connect(rattle).connect(envelope(ac, out, at, 0.55, 0.6, 0.9));
    for (const n of [src, osc]) {
      n.start(at);
      n.stop(at + 1.6);
    }
    burst(ac, out, at + 2.1, { type: 'lowpass', freq: 650, peak: 0.05, decay: 1.1 });
  },
};
