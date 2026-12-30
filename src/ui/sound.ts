// Tavern sound effects for a new turn, synthesised with the Web Audio API (no
// audio files to ship or license), plus the browser's own speech voice for the
// barkeep's call. Every call is best-effort: without audio support, or before
// the browser allows sound, nothing plays.

let ctx: AudioContext | null = null;

/** The page's one audio context; null where there's none. Also wakes it, so call it again on a click. */
export function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    // contexts start suspended until the page has had a click; by the time a
    // turn passes the player has clicked plenty
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

let noiseBuf: AudioBuffer | null = null;

/** One second of white noise, made once and reused for every burst. */
export function noise(ac: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
  const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return (noiseBuf = buf);
}

/** A gain node that rises fast and dies away exponentially: the shape of a hit. */
export function envelope(ac: AudioContext, out: AudioNode, at: number, peak: number, decay: number, attack = 0.004): GainNode {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  g.connect(out);
  return g;
}

/** A filtered noise burst: the "body" of knocks, thuds and pops. */
export function burst(
  ac: AudioContext,
  out: AudioNode,
  at: number,
  o: { type: BiquadFilterType; freq: number; q?: number; peak: number; decay: number },
) {
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const f = ac.createBiquadFilter();
  f.type = o.type;
  f.frequency.value = o.freq;
  f.Q.value = o.q ?? 1;
  src.connect(f).connect(envelope(ac, out, at, o.peak, o.decay));
  src.start(at, Math.random() * 0.5);
  src.stop(at + o.decay + 0.05);
}

/** A sine whose pitch slides from `from` to `to`: thumps (falling) and glugs (rising). */
export function sweep(ac: AudioContext, out: AudioNode, at: number, from: number, to: number, dur: number, peak: number) {
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + dur);
  osc.connect(envelope(ac, out, at, peak, dur));
  osc.start(at);
  osc.stop(at + dur + 0.05);
}

/** Slight variation so the same sound never plays twice exactly alike. */
export const jitter = (n: number, spread = 0.06) => n * (1 + (Math.random() * 2 - 1) * spread);

// ------------------------------------------------------------------ the sounds

/** Wood on wood: an oak tankard slammed onto a timber counter, with a little bounce. */
function woodOnWood(ac: AudioContext, out: AudioNode, at: number) {
  sweep(ac, out, at, jitter(150), 55, 0.22, 0.9); // the heavy body of the thud
  burst(ac, out, at, { type: 'lowpass', freq: 900, peak: 0.6, decay: 0.09 }); // the impact
  burst(ac, out, at, { type: 'bandpass', freq: 380, q: 3, peak: 0.35, decay: 0.18 }); // hollow wood ring
  // the tankard settles
  sweep(ac, out, at + 0.13, jitter(120), 60, 0.1, 0.25);
  burst(ac, out, at + 0.13, { type: 'lowpass', freq: 700, peak: 0.15, decay: 0.05 });
}

/** Pewter clatter: two dull metal mugs knocking, then setting down on the bar. */
function pewterClatter(ac: AudioContext, out: AudioNode, at: number) {
  // pewter is soft: muffle the ring so it's a clank, not a bell
  const dull = ac.createBiquadFilter();
  dull.type = 'lowpass';
  dull.frequency.value = 3200;
  dull.connect(out);
  const clank = (t: number, base: number, peak: number) => {
    // inharmonic partials are what make it sound like metal
    for (const [ratio, level, decay] of [
      [1, 1, 0.35],
      [2.32, 0.6, 0.22],
      [3.86, 0.4, 0.14],
      [5.4, 0.25, 0.09],
    ] as const) {
      const osc = ac.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = base * ratio;
      osc.connect(envelope(ac, dull, t, peak * level, decay, 0.002));
      osc.start(t);
      osc.stop(t + decay + 0.05);
    }
    burst(ac, dull, t, { type: 'highpass', freq: 2500, peak: peak * 0.5, decay: 0.03 });
  };
  clank(at, jitter(430), 0.28);
  clank(at + 0.075, jitter(470), 0.2);
  // one goes down on the wood
  sweep(ac, out, at + 0.24, 130, 60, 0.12, 0.35);
  clank(at + 0.24, jitter(400), 0.12);
}

/** Bung & spigot: the pop of a cask bung, then ale glugging out of the tap. */
function bungAndSpigot(ac: AudioContext, out: AudioNode, at: number) {
  // the pop
  sweep(ac, out, at, 300, 1300, 0.035, 0.5);
  burst(ac, out, at, { type: 'bandpass', freq: 1400, q: 2, peak: 0.6, decay: 0.05 });
  // the pour: a soft wash under the glugs
  const pourAt = at + 0.18;
  const src = ac.createBufferSource();
  src.buffer = noise(ac);
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 650;
  f.Q.value = 0.8;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, pourAt);
  g.gain.exponentialRampToValueAtTime(0.06, pourAt + 0.08);
  g.gain.setValueAtTime(0.06, pourAt + 0.6);
  g.gain.exponentialRampToValueAtTime(0.0001, pourAt + 0.9);
  src.connect(f).connect(g).connect(out);
  src.start(pourAt);
  src.stop(pourAt + 0.95);
  // the glugs: bubbles of air rising through the ale (rising pitch)
  let t = pourAt + 0.05;
  for (let i = 0; i < 5; i++) {
    sweep(ac, out, t, jitter(170, 0.15), jitter(420, 0.15), jitter(0.07), 0.45);
    t += jitter(0.14, 0.25);
  }
}

/** Tapping: a knuckle rapping the bar top three times (the last a touch harder). */
function knocks(ac: AudioContext, out: AudioNode, at: number) {
  [0, 0.15, 0.3].forEach((dt, i) => {
    const t = at + jitter(dt + 0.01, 0.1) - 0.01;
    const peak = i === 2 ? 0.75 : 0.55;
    sweep(ac, out, t, jitter(260), 120, 0.07, peak); // knuckle into wood
    burst(ac, out, t, { type: 'bandpass', freq: jitter(1700), q: 4, peak: peak * 0.8, decay: 0.035 }); // the rap
  });
}

// browsers load their voice list lazily: ask early so it's ready by the first call
if (typeof speechSynthesis !== 'undefined') speechSynthesis.getVoices();

const BARKEEP_CALLS = {
  mine: (name: string) => [`${name}! You're up!`, `Ale up, ${name}!`, `Your round, ${name}!`, `${name}, you're next at the bar!`],
  theirs: (name: string) => [`${name}'s round!`, `Ale up for ${name}!`, `${name}, you're up!`],
};

/**
 * The barkeep's call, spoken by the browser. Only voices that run on this
 * device are used: some browsers offer online voices, which would send the
 * text (with a player's name) to a speech service. Returns false if there's
 * no local voice, so the caller can play something else.
 */
function barkeepCall(name: string, mine: boolean, volume: number): boolean {
  if (typeof speechSynthesis === 'undefined') return false;
  const voices = speechSynthesis.getVoices().filter((v) => v.localService);
  if (!voices.length) return false;
  const voice = voices.find((v) => v.default) ?? voices.find((v) => v.lang.startsWith('en')) ?? voices[0];
  const lines = (mine ? BARKEEP_CALLS.mine : BARKEEP_CALLS.theirs)(name);
  const u = new SpeechSynthesisUtterance(lines[Math.floor(Math.random() * lines.length)]);
  u.voice = voice;
  u.rate = 1.05;
  u.pitch = 0.75; // a gruff barkeep
  u.volume = volume;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return true;
}

// ------------------------------------------------------------------ public

export const TURN_SOUNDS = ['wood', 'pewter', 'bung', 'call', 'knock'] as const;
export type TurnSound = (typeof TURN_SOUNDS)[number];

/**
 * Pick a sound for a turn. It comes from the turn number, so it's random-ish
 * from turn to turn but the whole table hears the same one.
 */
export function soundForTurn(turn: number): TurnSound {
  // murmur3's finaliser: scrambles neighbouring turn numbers into unrelated values
  const hash = (n: number) => {
    let h = (n + 0x9e3779b9) | 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
  };
  // walk forward from turn 1, each turn picking among the four sounds the
  // turn before didn't play, so a sound never repeats back to back (games are
  // a few dozen turns, so the walk is nothing)
  let current = hash(1) % TURN_SOUNDS.length;
  for (let n = 2; n <= turn; n++) {
    current = (current + 1 + (hash(n) % (TURN_SOUNDS.length - 1))) % TURN_SOUNDS.length;
  }
  return TURN_SOUNDS[current];
}

/**
 * Play a tavern sound for a new turn. `mine` plays it at full volume (it's
 * your go); someone else's turn gets the same sound, quieter. `name` is whose
 * turn it is, for the barkeep to call out.
 */
export function playTurnSound(sound: TurnSound, opts: { mine: boolean; name: string }) {
  const volume = opts.mine ? 1 : 0.45;
  if (sound === 'call' && barkeepCall(opts.name, opts.mine, volume)) return;
  const ac = audio();
  if (!ac) return;
  const out = ac.createGain();
  out.gain.value = 0.7 * volume;
  out.connect(ac.destination);
  const at = ac.currentTime + 0.02;
  // without a local voice, the call falls back to a knock on the bar
  ({ wood: woodOnWood, pewter: pewterClatter, bung: bungAndSpigot, knock: knocks, call: knocks })[sound](ac, out, at);
}
