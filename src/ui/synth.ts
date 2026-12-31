// Samples for the tavern's own sounds, worked out number by number, so there are
// no audio files to ship or license: voices, the fire and the bard's lute. Pure,
// so they can be tested. roomSound.ts plays them.

export type Rnd = () => number;

const TAU = Math.PI * 2;
const between = (a: number, b: number, r: number) => a + (b - a) * r;

/** Scales it so its loudest sample is `peak`. */
function normalise(x: Float32Array, peak: number): Float32Array {
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  if (top > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / top;
  return x;
}

/** A gentle low-pass, run round the loop twice so that its end still meets its start. */
function soften(x: Float32Array, rate: number, freq: number): Float32Array {
  const k = 1 - Math.exp((-TAU * freq) / rate);
  let y = 0;
  for (let i = 0; i < x.length * 2; i++) {
    y += (x[i % x.length] - y) * k;
    if (i >= x.length) x[i - x.length] = y;
  }
  return x;
}

// ------------------------------------------------------------------ voices

/** The two resonances of the mouth that make a vowel, in hertz. */
const VOWELS = { a: [700, 1150], e: [500, 1750], i: [320, 2050], o: [480, 900], u: [350, 780], uh: [520, 1300] } as const;
type Vowel = keyof typeof VOWELS;
const ANY = Object.keys(VOWELS) as Vowel[];

export interface Syllable {
  /** Seconds. */
  at: number;
  dur: number;
  vowel: Vowel;
  /** Pitch at its start and end, against the speaker's own. */
  from: number;
  to: number;
  loud: number;
  /** How much of it is breath, 0 to 1. */
  breath?: number;
}

/** Adds someone speaking to `out`, round the end if it's a loop. No words, only their tune. */
function speak(out: Float32Array, rate: number, start: number, pitch: number, syllables: readonly Syllable[], level: number, rnd: Rnd) {
  let phase = rnd();
  let [f1, f2] = VOWELS[syllables[0].vowel] as readonly [number, number];
  for (const s of syllables) {
    const n = Math.round(s.dur * rate);
    const from = Math.round((start + s.at) * rate);
    const [g1, g2] = VOWELS[s.vowel];
    const [was1, was2] = [f1, f2];
    const breath = s.breath ?? 0.06;
    let smooth = 0;
    // the resonances: two samples of memory each
    const mem = [0, 0, 0, 0];
    let [c1, c2] = [0, 0];
    const [r1, r2] = [Math.exp((-Math.PI * 90) / rate), Math.exp((-Math.PI * 130) / rate)];
    for (let i = 0; i < n; i++) {
      const t = i / n;
      if (i % 32 === 0) {
        // the mouth glides from one vowel to the next
        const glide = Math.min(1, t * 3);
        [f1, f2] = [between(was1, g1, glide), between(was2, g2, glide)];
        c1 = 2 * r1 * Math.cos((TAU * f1) / rate);
        c2 = 2 * r2 * Math.cos((TAU * f2) / rate);
      }
      phase = (phase + (pitch * between(s.from, s.to, t) * (1 + 0.012 * Math.sin((TAU * 5.3 * (from + i)) / rate))) / rate) % 1;
      smooth += (1 - 2 * phase - smooth) * 0.35;
      const x = smooth * (1 - breath) + (rnd() * 2 - 1) * breath;
      const a = x + c1 * mem[0] - r1 * r1 * mem[1];
      const b = x + c2 * mem[2] - r2 * r2 * mem[3];
      mem[1] = mem[0];
      mem[0] = a;
      mem[3] = mem[2];
      mem[2] = b;
      const swell = Math.min(1, i / (0.035 * rate), (n - i) / (0.06 * rate));
      out[(from + i) % out.length] += (a * (1 - r1) + b * (1 - r2) * 0.45) * swell * swell * s.loud * level;
    }
  }
}

/** A few syllables that rise and fall like something being said. */
function phrase(count: number, rnd: Rnd): Syllable[] {
  let at = 0;
  const asks = rnd() < 0.3;
  return Array.from({ length: count }, (_, i) => {
    const dur = between(0.1, 0.22, rnd()) * (i === count - 1 ? 1.5 : 1);
    const lilt = 1.14 - (0.24 * i) / count + between(-0.07, 0.07, rnd());
    const s: Syllable = { at, dur, vowel: ANY[Math.floor(rnd() * ANY.length)], from: lilt, to: lilt * (i === count - 1 ? (asks ? 1.25 : 0.85) : between(0.94, 1.06, rnd())), loud: between(0.6, 1, rnd()) };
    at += dur * between(0.9, 1.25, rnd());
    return s;
  });
}

const lasts = (s: readonly Syllable[]) => Math.max(...s.map((x) => x.at + x.dur));

function said(rate: number, pitch: number, syllables: Syllable[], rnd: Rnd): Float32Array {
  const out = new Float32Array(Math.ceil((lasts(syllables) + 0.05) * rate));
  speak(out, rate, 0, pitch, syllables, 1, rnd);
  return normalise(out, 0.8);
}

/** Somebody says something you can't quite make out. */
export const mumble = (rate: number, pitch: number, rnd: Rnd) => said(rate, pitch, phrase(3 + Math.floor(rnd() * 5), rnd), rnd);

/** Ha ha ha! */
export function laugh(rate: number, pitch: number, rnd: Rnd) {
  const n = 4 + Math.floor(rnd() * 3);
  return said(rate, pitch, Array.from({ length: n }, (_, i) => ({ at: i * 0.17, dur: 0.12, vowel: 'a' as const, from: 1.5 - i * 0.09, to: 1.3 - i * 0.09, loud: 1 - i * 0.1, breath: 0.3 })), rnd);
}

/** Oh no. */
export const groan = (rate: number, pitch: number, rnd: Rnd) => said(rate, pitch, [{ at: 0, dur: 0.25, vowel: 'o', from: 1.15, to: 1.2, loud: 0.8 }, { at: 0.24, dur: 0.75, vowel: 'u', from: 1.2, to: 0.75, loud: 1 }], rnd);

/** Everybody at once: hey! */
export function cheer(rate: number, rnd: Rnd): Float32Array {
  const out = new Float32Array(Math.ceil(rate * 1.7));
  for (let i = 0; i < 9; i++) {
    const long = between(0.5, 0.95, rnd());
    speak(out, rate, rnd() * 0.28, between(110, 250, rnd()), [{ at: 0, dur: 0.16, vowel: 'e', from: 1.2, to: 1.55, loud: 0.8, breath: 0.2 }, { at: 0.15, dur: long, vowel: rnd() < 0.5 ? 'e' : 'a', from: 1.55, to: 1.15, loud: 1, breath: 0.15 }], between(0.5, 1, rnd()), rnd);
  }
  return normalise(out, 0.8);
}

/** The murmur of a full room, as a loop. Far enough off that no voice stands out. */
export function murmur(rate: number, seconds: number, rnd: Rnd): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < 9; i++) {
    const pitch = i % 3 ? between(92, 140, rnd()) : between(165, 215, rnd());
    const level = between(0.45, 1, rnd());
    for (let t = rnd() * 2; t < seconds; ) {
      const words = phrase(4 + Math.floor(rnd() * 8), rnd);
      speak(out, rate, t, pitch, words, level, rnd);
      t += lasts(words) + between(0.4, 2.6, rnd());
    }
  }
  return normalise(soften(out, rate, 1500), 0.8);
}

/** A cat that likes it: a rattle some 25 times a second, stronger breathing in than out. */
export function purr(rate: number, seconds: number, rnd: Rnd): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds));
  let [phase, low, lower] = [0, 0, 0];
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const breath = Math.sin((TAU * t) / 1.1);
    phase = (phase + (breath > 0 ? 26 : 23) / rate) % 1;
    low += (rnd() * 2 - 1 - low) * 0.22;
    lower += (low - lower) * 0.02; // taking the slowest part out again
    const swell = Math.min(1, t / 0.15, (seconds - t) / 0.4);
    out[i] = (low - lower) * Math.exp(-phase * 5) * (0.55 + 0.45 * breath) * swell;
  }
  return normalise(out, 0.8);
}

// ------------------------------------------------------------------ the fire

/** A fire burning, as a loop: a low flutter, a little hiss, and wood that cracks. */
export function crackling(rate: number, seconds: number, rnd: Rnd): Float32Array {
  const n = Math.round(rate * seconds);
  const noise = () => Float32Array.from({ length: n }, () => rnd() * 2 - 1);
  const roar = normalise(soften(soften(noise(), rate, 140), rate, 260), 1);
  const hiss = soften(noise(), rate, 2600);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // whole turns round the loop, or it would jump at the end
    const t = (TAU * i) / n;
    const flutter = 0.75 + 0.15 * Math.sin(t * Math.round(seconds * 0.7)) + 0.1 * Math.sin(t * Math.round(seconds * 2.3) + 1);
    out[i] = roar[i] * 0.22 * flutter + hiss[i] * 0.02;
  }
  for (let t = 0; t < seconds; t += -Math.log(1 - rnd() * 0.999) / 5.5) {
    // mostly ticks, now and then a real crack
    const loud = 0.05 + 0.75 * rnd() ** 5;
    const decay = between(0.0015, 0.004 + loud * 0.012, rnd());
    const pitch = between(900, 3600, rnd());
    const from = Math.round(t * rate);
    for (let i = 0; i < decay * 7 * rate; i++) {
      const s = i / rate;
      out[(from + i) % n] += (Math.sin(TAU * pitch * s) * 0.5 + (rnd() * 2 - 1) * 0.6) * Math.exp(-s / decay) * loud * Math.min(1, i / 4);
    }
  }
  return normalise(out, 0.8);
}

// ------------------------------------------------------------------ the lute

export const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** A plucked gut string (Karplus and Strong's: a burst of noise going round and round, softer each time). */
export function pluck(rate: number, freq: number, seconds: number, rnd: Rnd): Float32Array {
  // the averaging below takes half a sample, and the rest of the tuning is a fraction of one
  const period = rate / freq - 0.5;
  const n = Math.floor(period - 0.2);
  const frac = period - n;
  const tune = (1 - frac) / (1 + frac);
  const string = new Float32Array(n);
  let soft = 0;
  for (let i = 0; i < n; i++) string[i] = soft += (rnd() * 2 - 1 - soft) * 0.28;
  // plucked a fifth of the way along, which takes out some of the overtones
  const pick = Math.max(1, Math.round(n / 5));
  const burst = string.map((v, i) => v - string[(i + n - pick) % n]);
  const mean = burst.reduce((a, b) => a + b, 0) / n;
  for (let i = 0; i < n; i++) string[i] = burst[i] - mean;
  const out = new Float32Array(Math.round(rate * seconds));
  // gut dies away quickly, high notes most of all
  const keep = 0.001 ** (1 / (freq * between(3, 1.5, Math.min(1, freq / 700))));
  let [last, x1, y1] = [0, 0, 0];
  for (let i = 0; i < out.length; i++) {
    const v = string[i % n];
    out[i] = v;
    const x = (v + last) * 0.5 * keep;
    last = v;
    const y = tune * (x - y1) + x1;
    x1 = x;
    y1 = y;
    string[i % n] = y;
  }
  const fade = Math.round(rate * 0.08);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return normalise(out, 0.8);
}
