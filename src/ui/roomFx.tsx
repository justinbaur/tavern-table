// What floats over the guests: notes from the bard's lute, a sleeper's Zs, and a
// bubble with a picture of what somebody's talking about; and hearts over an
// animal being petted. Always upright on the
// screen, whichever way they sit.

import { memo, useEffect, useState, type ReactNode } from 'react';
import { Art, INK } from './roomArt';
import type { Topic } from './roomCrowd';
import { PETTING_MS } from './roomPets';

const HALF = 60;
const BRASS = '#ffdf9a';
const NOTES = ['M-7 16 V-14 L13 -19 V11', 'M3 14 V-18 C6 -10 16 -8 13 3', 'M-7 16 V-14 L13 -19 V11 M-7 -7 L13 -12'];
const HEADS = [[[-12, 17], [8, 12]], [[-2, 15]], [[-12, 17], [8, 12]]];

const TOPIC_ART: Record<Topic, ReactNode> = {
  sword: (
    <g transform="rotate(40)">
      <path d="M-3.5 8 V-19 L0 -25 L3.5 -19 V8 Z" fill="#b9c2ca" />
      <path d="M-10 8 H10" strokeWidth={6} />
      <path d="M-9 8 H9" stroke="#d9a93e" strokeWidth={3} />
      <path d="M0 11 V20" strokeWidth={6} />
      <path d="M0 11 V19" stroke="#7d5231" strokeWidth={3} />
    </g>
  ),
  dragon: (
    <>
      <path d="M-22 6 C-20 -4 -10 -6 -6 -14 L-2 -22 L4 -15 L12 -21 L13 -11 C20 -6 22 4 16 12 C14 18 6 20 0 16 C-6 18 -20 14 -22 6 Z" fill="#6f9a4a" />
      <circle cx={2} cy={-4} r={3} fill="#ffd978" strokeWidth={1.4} />
      <path d="M-18 8 C-10 12 -4 10 2 8 M-16 4 h0.1" fill="none" strokeWidth={2.4} />
    </>
  ),
  coin: (
    <>
      <circle r={17} fill="#d9a93e" />
      <circle r={11} fill="none" stroke="#8a6320" strokeWidth={2} />
      <path d="M-11 -7 C-8 -12 -3 -14 2 -14" fill="none" stroke="#fff0b4" strokeWidth={3} />
    </>
  ),
  heart: <path d="M0 18 C-26 2 -20 -18 -8 -17 C-3 -17 0 -12 0 -9 C0 -12 3 -17 8 -17 C20 -18 26 2 0 18 Z" fill="#c4473a" />,
  mug: (
    <>
      <path d="M10 -6 C24 -10 24 12 10 9" fill="none" strokeWidth={8} />
      <path d="M10 -6 C24 -10 24 12 10 9" fill="none" stroke="#7d5231" strokeWidth={4} />
      <path d="M-15 -9 H11 V17 H-15 Z" fill="#96683f" />
      <path d="M-18 -9 C-20 -19 -9 -22 -5 -17 C0 -23 9 -21 9 -16 C17 -16 16 -6 10 -7 C4 -3 -10 -3 -18 -9 Z" fill="#f6ecd2" />
    </>
  ),
  crown: <path d="M-20 13 L-22 -12 L-10 -1 L0 -19 L10 -1 L22 -12 L20 13 Z" fill="#e0b04a" />,
  skull: (
    <>
      <path d="M-17 -4 C-17 -26 17 -26 17 -4 C17 4 12 6 10 8 V16 H-10 V8 C-12 6 -17 4 -17 -4 Z" fill="#efe6d6" />
      <circle cx={-7} cy={-4} r={4.4} fill={INK} stroke="none" />
      <circle cx={7} cy={-4} r={4.4} fill={INK} stroke="none" />
      <path d="M-4 16 V10 M4 16 V10" strokeWidth={2.2} />
    </>
  ),
};

/** Over an animal that's being petted. Gone again afterwards. */
export const Hearts = memo(function Hearts({ x, y, size }: { x: number; y: number; size: number }) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const t = setTimeout(setOver, PETTING_MS, true);
    return () => clearTimeout(t);
  }, []);
  if (over) return null;
  return (
    <div className="room-fx" style={{ transform: `translate(${x}px, ${y}px)` }}>
      {[0, 1, 2].map((i) => (
        <div key={i} className="heart" style={{ width: size, height: size, ['--to' as string]: `${[-95, 25, -40][i]}%`, animationDelay: `${i * 0.28}s` }}>
          <Art half={HALF}><g transform="scale(1.7)">{TOPIC_ART.heart}</g></Art>
        </div>
      ))}
    </div>
  );
});

/** `size` is how wide one of them is, in the table's units. */
export const Floating = memo(function Floating({ x, y, size, music, sleeps, says }: { x: number; y: number; size: number; music: boolean; sleeps: boolean; says: Topic | null }) {
  const box = { width: size, height: size };
  return (
    <div className="room-fx" style={{ transform: `translate(${x}px, ${y}px)` }}>
      {music &&
        NOTES.map((note, i) => (
          <div key={i} className="note" style={{ ...box, animationDelay: `${i * -1.1}s` }}>
            <Art half={HALF}>
              <g transform="scale(1.5)">
                <path d={note} fill="none" strokeWidth={8} />
                {HEADS[i].map(([cx, cy]) => <ellipse key={cx} cx={cx} cy={cy} rx={7} ry={5} fill={BRASS} strokeWidth={2.4} transform={`rotate(-18 ${cx} ${cy})`} />)}
                <path d={note} fill="none" stroke={BRASS} strokeWidth={4} />
              </g>
            </Art>
          </div>
        ))}
      {sleeps &&
        [0, 1, 2].map((i) => (
          <div key={i} className="snore" style={{ ...box, animationDelay: `${i * -1.4}s` }}>
            <Art half={HALF}>
              <path d="M-14 -16 H14 L-14 16 H14" fill="none" strokeWidth={13} />
              <path d="M-14 -16 H14 L-14 16 H14" fill="none" stroke="#f3e6cc" strokeWidth={7} />
            </Art>
          </div>
        ))}
      {says && (
        <div key={says} className="bubble" style={{ width: size * 1.5, height: size * 1.5 }}>
          <Art half={HALF}>
            <path d="M-46 -12 C-46 -40 -26 -48 0 -48 C26 -48 46 -40 46 -12 C46 14 26 24 4 24 C-4 24 -10 24 -16 23 C-22 34 -34 42 -44 44 C-36 36 -34 26 -34 16 C-42 9 -46 0 -46 -12 Z" fill="#f3e6cc" strokeWidth={2.6} />
            <g transform="translate(0 -11)" strokeWidth={2.2}>{TOPIC_ART[says]}</g>
          </Art>
        </div>
      )}
    </div>
  );
});
