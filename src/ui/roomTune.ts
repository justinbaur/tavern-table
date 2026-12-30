// What the bard plays: a jig in the old dorian mode, made up afresh each time.
// Two halves, as such tunes have (A A B A), over a bass that walks between the
// chords. Pure.

import type { Rnd } from './synth';

/** Counted in eighths, six to a bar. */
export interface Note {
  at: number;
  /** As in MIDI: 60 is middle C. */
  note: number;
  loud: number;
}
/** One of the bard's strums there and back (`guest-strums` in styles.css) is half a bar. */
export const EIGHTH_S = 1.1 / 3;
export const BAR = 6;
export const TUNE_BARS = 16;

/** D dorian. */
export const SCALE = [2, 4, 5, 7, 9, 11, 0];
/** Root and the notes of each chord, as pitch classes. */
export const CHORDS = { Dm: [2, 5, 9], C: [0, 4, 7], F: [5, 9, 0], G: [7, 11, 2], Am: [9, 0, 4] } as const;
type Chord = keyof typeof CHORDS;
const FIRST: Chord[][] = [['Dm', 'C', 'Dm', 'Am'], ['Dm', 'G', 'Dm', 'C'], ['Dm', 'Dm', 'C', 'Am']];
const SECOND: Chord[][] = [['F', 'C', 'G', 'Am'], ['F', 'C', 'Dm', 'Am'], ['Am', 'G', 'F', 'C']];
/** Lengths in a bar. */
const RHYTHMS = [[2, 1, 2, 1], [1, 1, 1, 3], [3, 2, 1], [2, 1, 3], [1, 1, 1, 2, 1], [1, 1, 1, 1, 1, 1]];
const [LOW, HIGH] = [62, 79];

export const chordsOf = (first: readonly Chord[], second: readonly Chord[]): Chord[] => [...first, ...first.slice(0, 2), 'Am', 'Dm', ...second, ...first.slice(0, 2), 'Am', 'Dm'];

export function tune(rnd: Rnd): { notes: Note[]; chords: Chord[] } {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const chords = chordsOf(pick(FIRST), pick(SECOND));
  const steps: number[] = [];
  for (let n = LOW; n <= HIGH; n++) if (SCALE.includes(n % 12)) steps.push(n);

  let now = steps.indexOf(69);
  /** One bar: a note of the chord on each of its two beats, small steps in between. */
  const bar = (chord: Chord, rhythm: readonly number[]): { at: number; note: number }[] => {
    const inChord = (i: number) => (CHORDS[chord] as readonly number[]).includes(steps[i] % 12);
    let at = 0;
    return rhythm.map((len) => {
      const reach = steps.map((_, i) => i).filter((i) => i !== now && Math.abs(i - now) <= 3 && (at % 3 || inChord(i)));
      // near is likelier than far, and it's drawn back to the middle
      const cost = (i: number) => Math.abs(i - now) + Math.abs(i - steps.length / 2) * 0.35 + rnd() * 2.4;
      now = reach.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      const n = { at, note: steps[now] };
      at += len;
      return n;
    });
  };
  const close = [{ at: 0, note: 64 }, { at: 2, note: 65 }, { at: 3, note: 62 }].map((n, i) => (i === 0 && rnd() < 0.5 ? { ...n, note: 69 } : n));

  const [r1, r2] = [pick(RHYTHMS), pick(RHYTHMS)];
  const a = chords.slice(0, 4).map((c, i) => bar(c, i % 2 ? r2 : r1));
  const answer = [a[0], a[1], bar('Am', r1), close];
  now = steps.indexOf(72); // the second half starts higher
  const r3 = pick(RHYTHMS);
  const b = chords.slice(8, 12).map((c, i) => bar(c, i === 3 ? [3, 3] : i % 2 ? r1 : r3));
  const melody = [...a, ...answer, ...b, ...answer];

  const notes = melody.flatMap((m, i): Note[] => {
    const [root, , fifth] = CHORDS[chords[i]];
    const low = (pc: number) => 45 + ((pc - 45 + 1200) % 12); // from A2 up
    const last = i === melody.length - 1;
    return [
      { at: i * BAR, note: low(root), loud: 0.62 },
      { at: i * BAR + 3, note: low(last ? root : fifth), loud: 0.45 },
      ...m.map((n) => ({ at: i * BAR + n.at, note: n.note, loud: n.at % 3 ? 0.7 : 0.95 })),
    ];
  });
  return { notes: notes.sort((x, y) => x.at - y.at), chords };
}
