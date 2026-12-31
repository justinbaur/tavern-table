// Food on the tavern table that isn't in the painting: clam chowder in bread
// bowls, and mashed potatoes. Drawn over it, seen from the same angle: from above,
// a little from the front. FOODS in tableProps.ts says where; the steam is
// `Steam` in tableDraw.ts.

import { memo, type ReactNode } from 'react';
import { FOODS, FOOD_HALF, type Food } from './tableProps';

const INK = '#1d120b';
const THIN = { fill: 'none', strokeWidth: 0.9 } as const;

/** A light in the middle and dark towards the edge, lit from the top left like the painting. */
const Shade = ({ id, from, mid, to }: { id: string; from: string; mid: string; to: string }) => (
  <radialGradient id={id} cx="38%" cy="30%" r="75%">
    <stop offset="0" stopColor={from} />
    <stop offset="0.55" stopColor={mid} />
    <stop offset="1" stopColor={to} />
  </radialGradient>
);

const many = (at: readonly (readonly [number, number, number])[], draw: (i: number) => ReactNode) =>
  at.map(([x, y, turn], i) => (
    <g key={i} transform={`translate(${x} ${y}) rotate(${turn})`}>
      {draw(i)}
    </g>
  ));

/** The liquid lies a little below the rim, so at the back you see the inside of the loaf. */
const SOUP = 'M-34.4 -5 C-33 -14 -21 -21 -6 -22.4 C10 -23.6 30 -18 34.4 -6 C34.6 5 18 13 0 13 C-18 13 -33.6 5 -34.4 -5 Z';

const chowder = (flip = false) => (
  <>
    <defs>
      <Shade id="food-crust" from="#f7cf85" mid="#df9f4c" to="#a5601f" />
      <linearGradient id="food-soup" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#d8bf9a" />
        <stop offset="1" stopColor="#e8cfa8" />
      </linearGradient>
      <clipPath id="food-soup-edge"><path d={SOUP} /></clipPath>
    </defs>
    {/* a round loaf with its top cut off, and the scores the baker made */}
    <path d="M-45 -7 C-49 17 -34 44 -3 45 C30 47 50 22 46 -7 C43 -30 22 -41 0 -41 C-24 -41 -42 -29 -45 -7 Z" fill="url(#food-crust)" />
    {many([[-31, 18, 34], [-4, 32, 4], [14, 30, -16], [31, 19, -36]], () => <path d="M-1.6 -7.6 C4.4 -4 4.4 4 -1.6 8 C-4 3.4 -4 -3.4 -1.6 -7.6 Z" fill="#fbe7b8" strokeWidth={0.9} />)}
    <path d="M-42.5 8 C-41 14 -39.5 18 -38 21 M43 8 C42 14 40 18 38.5 21 M-24 36 C-18 40 -11 42 -6 42.4 M4 42.6 C12 42 19 40 24 37.4 M-38 -20 C-33 -29 -23 -35 -12 -37" {...THIN} stroke="#8a4a14" strokeOpacity={0.55} strokeWidth={1.4} />
    <path d="M-39.5 -8 L-37.6 -17 L-32 -23.4 L-24 -28 L-16 -32 L-6 -31.6 L2 -34 L12 -32 L21 -30 L28.6 -25.4 L36.4 -19.4 L37.6 -10.6 L40 -3 L34.6 5 L27 11.4 L18 14.6 L10 18.2 L0 17 L-10 18.4 L-18.6 14.6 L-28 11 L-34 4.4 Z" fill="#fbe9bf" strokeWidth={1.4} />
    <ellipse cy={-8.5} rx={35} ry={21.6} fill="#a8713a" strokeWidth={1.4} />
    <path d="M-30 -16 C-22 -26 -8 -29 4 -28.6 M12 -27 C20 -25 27 -21 30 -16" {...THIN} stroke="#d69a58" strokeWidth={1.8} />
    {/* the same shades and specks as the drink in the pewter jug beside it */}
    <path d={SOUP} fill="#b79a74" stroke="none" />
    <g clipPath="url(#food-soup-edge)" stroke="none">
      <path d="M-40 14 V-6 C-32 -14 -18 -18 -6 -17 L-16 14 Z" fill="#cab490" />
      <path d="M-27 16 C-29 2 -22 -9 -10 -13.6 C-3 -15.6 5 -14 10 -9 C16 -3 17 6 14 16 Z" fill="url(#food-soup)" />
      <path d="M10 -9 C15 -13.6 22 -15 27 -12.4 C31 -6 31 6 24 16 H14 C17 6 16 -3 10 -9 Z" fill="#dccbab" />
      <path d="M-34 6 C-20 15 20 15 34 6 V16 H-34 Z" fill="#f0cf9f" fillOpacity={0.45} />
      <ellipse cx={-6} cy={8.4} rx={4.2} ry={2} fill="#f0e4c6" />
    </g>
    <path d={SOUP} fill="none" strokeWidth={1.5} />
    <path d="M-22 -14.6 L-18 -15.8 M3 -17.6 C8 -14.4 13 -14 18 -15.4" {...THIN} strokeWidth={0.8} />
    <g transform={flip ? 'scale(-1 1)' : undefined}>
      {[[-15, 3.4], [-24, -2], [2, -11], [9, 5], [26, -7.6], [-9, -10]].map(([x, y]) => <ellipse key={x} cx={x} cy={y} rx={0.9} ry={0.7} fill="#3a2018" stroke="none" />)}
      <path d="M-12.6 7.4 L-13 9.4 M19.6 3 L19 5 M23.6 0.4 L26 -0.4 M-26.4 3.4 L-25.4 5" {...THIN} stroke="#a04a30" />
      {/* bubbles gathered at the edge; the ones that come and go are the jug's too (`bubbles` in FOODS) */}
      {[[-30, -2, 1.9], [-27, 0.8, 1.3], [-30.4, 1.6, 1], [29.4, 1, 1.8], [26.6, 3.2, 1.2], [-1, 10.4, 1.5], [2.2, 10.8, 1]].map(([x, y, r]) => (
        <g key={x}>
          <circle cx={x} cy={y} r={r} fill="#f3e6ca" fillOpacity={0.85} stroke="#a87f52" strokeWidth={0.6} />
          <circle cx={x - r * 0.35} cy={y - r * 0.35} r={r * 0.28} fill="#ffffff" stroke="none" />
        </g>
      ))}
      {/* and what's in it: potatoes, bacon and parsley, half sunk */}
      {many([[-11, -5, 16], [12, -10, -18], [15, 2, 30]], () => <path d="M-4.4 -3 L3 -4 L4.6 2 L-3 3.6 Z" fill="#f1cf74" strokeWidth={0.9} />)}
      {many([[-2, -14, 28], [22, -9, -40], [-20, 3, -24]], () => <path d="M-3.2 -1.4 C-1 -2.2 1 -0.6 3.2 -1.4 V1.4 C1 2.2 -1 0.6 -3.2 1.4 Z" fill="#a8402c" strokeWidth={0.7} />)}
      {many([[3, -4, 20], [-18, -11, 70], [7, -15, 0], [-15.6, -1, 100], [20, 4.6, 40], [-6, 3, 60]], () => <path d="M-2.4 0 C-1 -2.2 1 -2.2 2.4 0 C1 1.8 -1 1.8 -2.4 0 Z" fill="#5f9440" strokeWidth={0.6} />)}
    </g>
  </>
);

const MASH = (
  <>
    <defs>
      <Shade id="food-crock" from="#7fa9b5" mid="#4d7a89" to="#2b4c59" />
      <Shade id="food-mash" from="#fff6d2" mid="#f3dc9a" to="#cfa95c" />
      <Shade id="food-butter" from="#fff0a0" mid="#ffd84f" to="#eeb32c" />
    </defs>
    <path d="M-43 -4 C-43 24 -27 45 0 45 C27 45 43 24 43 -4 Z" fill="url(#food-crock)" />
    <path d="M-36 18 C-24 34 24 34 36 18" {...THIN} stroke="#e9dfc4" strokeWidth={3.4} />
    <path d="M-36 11 C-31 28 -22 36 -14 39" {...THIN} stroke="#c3dee4" strokeOpacity={0.6} strokeWidth={2.4} />
    <ellipse cy={-5} rx={43} ry={30} fill="#5b8896" />
    <ellipse cy={-4} rx={37} ry={24.5} fill="#274049" strokeWidth={1.2} />
    <path d="M-38 -14 C-33 -25 -18 -32 -2 -32" {...THIN} stroke="#c3dee4" strokeOpacity={0.8} strokeWidth={1.8} />
    {/* a wooden spoon, stuck in at the back */}
    <path d="M14 -18 L36 -45" stroke={INK} strokeWidth={8.4} />
    <path d="M14 -18 L36 -45" stroke="#b98048" strokeWidth={5.4} />
    <path d="M15 -21 L34.5 -45" stroke="#dcab72" strokeWidth={1.4} />
    {/* heaped up, with the swirls the spoon left */}
    <path d="M-36 -2 C-39 -15 -28 -19 -23 -23 C-19 -34 -7 -33 -1 -35 C9 -38 16 -30 21 -26 C31 -24 40 -14 36 -2 C34 10 20 19.5 0 19.5 C-20 19.5 -34 11 -36 -2 Z" fill="url(#food-mash)" />
    <path d="M-29 1 C-20 11 16 14 28 0 M-29 -9 C-26 -16 -20 -17 -17 -20 M22 -18 C28 -15 31 -10 30 -5 M-14 -25 C-8 -29 2 -30 8 -27" {...THIN} stroke="#b98d45" strokeWidth={1.7} />
    <path d="M-25 -6 C-23 -12 -18 -14 -14 -17 M-22 8 C-12 13 0 14 10 13" {...THIN} stroke="#fffdf0" strokeWidth={2.2} />
    {/* butter, melting down the side */}
    <path d="M-17 -10 C-16 -19 -5 -22 4 -21 C15 -21 21 -15 19 -8 C18 -4 21 1 18 5 C15 8 12 5 11 1 C6 3 0 3 -3 1 C-4 6 -8 9 -11 6 C-13 3 -10 0 -12 -2 C-15 -4 -17 -7 -17 -10 Z" fill="#f9c93c" fillOpacity={0.92} strokeWidth={1} />
    <path d="M-12 -11 C-10 -16 -4 -18 2 -18" {...THIN} stroke="#fff3b0" strokeWidth={1.6} />
    <path d="M-7 -9 L-6 -16 L7 -18 L11 -11 L10 -5 L-4 -3 Z" fill="#ffd54a" strokeWidth={1.2} />
    <path d="M-7 -9 L-6 -16 L7 -18 L11 -11 L-3 -9 Z" fill="url(#food-butter)" strokeWidth={0.9} />
    {/* chives and pepper */}
    {many([[-24, -1, 20], [-19, 9, -30], [-3, 9, 10], [9, 11, 50], [24, 4, -20], [26, -9, 70], [-19, -14, 60], [-5, -26, 15], [14, -24, -40], [3, 5, 80]], () => <path d="M-2.8 0 H2.8" stroke={INK} strokeWidth={3} />)}
    {many([[-24, -1, 20], [-19, 9, -30], [-3, 9, 10], [9, 11, 50], [24, 4, -20], [26, -9, 70], [-19, -14, 60], [-5, -26, 15], [14, -24, -40], [3, 5, 80]], () => <path d="M-2.6 0 H2.6" stroke="#6fa648" strokeWidth={1.8} />)}
    {[[-27, -7], [-13, 13], [17, 9], [29, -2], [4, -28], [-10, -21]].map(([x, y]) => <circle key={x} cx={x} cy={y} r={0.8} fill="#4a3524" stroke="none" />)}
  </>
);

const art = ({ kind, flip }: Food) => (kind === 'mash' ? MASH : chowder(flip));

/** In percent of the painting, so it goes wherever that does. */
const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/** Never changes, so it's drawn once. */
export const TableFood = memo(function TableFood() {
  return FOODS.map((food, i) => {
    const { kind, x, y, r } = food;
    const half = (r * FOOD_HALF) / 46; // the dishes are 46 or so from the middle to the edge
    return (
      <svg
        key={i}
        className="table-food"
        viewBox={`${-FOOD_HALF} ${-FOOD_HALF} ${FOOD_HALF * 2} ${FOOD_HALF * 2}`}
        style={{ left: pct(x - half, 1344), top: pct(y - half, 756), width: pct(half * 2, 1344), height: pct(half * 2, 756) }}
        stroke={INK}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        aria-hidden
      >
        <defs>
          <radialGradient id={`food-under-${kind}`}>
            <stop offset="0.6" stopColor="#1c1c1c" stopOpacity={0.5} />
            <stop offset="1" stopColor="#1c1c1c" stopOpacity={0} />
          </radialGradient>
        </defs>
        <ellipse cx={5} cy={14} rx={54} ry={44} fill={`url(#food-under-${kind})`} stroke="none" />
        {art(food)}
      </svg>
    );
  });
});
