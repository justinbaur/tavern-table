// Pictures for the room around the tavern table (the people are in
// roomPeople.tsx and seatArt.tsx), drawn as SVG to match the
// painting: dark outlines, warm flat colours, light from the upper left. All
// are seen from straight above, face up the screen, and are centred on 0,0 in
// the painting's original pixels. Being vectors they stay sharp at any zoom,
// and chairs can take their player's colour.

import { memo, useEffect, useState, type ReactNode } from 'react';
import { BAR, BAR_LANTERN, SHELF, TAPS, type Prop } from './roomRoutes';

export const INK = '#1d120b';
export const WOOD = '#7d5231';
export const WOOD_LIGHT = '#96683f';
/** The soft shadow right under things. A plain grey: a tinted one breaks into bands of colour where it's faint. */
const SHADOW_GREY = '#1c1c1c';
export const WOOD_DARK = '#57371f';

export function Art({ half, children, className }: { half: number; children: ReactNode; className?: string }) {
  return (
    <svg className={className} viewBox={`${-half} ${-half} ${half * 2} ${half * 2}`} stroke={INK} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      {children}
    </svg>
  );
}

/** Shading shared by every picture. Mounted once, with the room. */
export function RoomDefs() {
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <radialGradient id="room-shade" cx="0.36" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#fff2cf" stopOpacity="0.26" />
          <stop offset="0.45" stopColor="#fff2cf" stopOpacity="0" />
          <stop offset="1" stopColor="#1a0a02" stopOpacity="0.46" />
        </radialGradient>
        <radialGradient id="room-shadow">
          <stop offset="0.45" stopColor={SHADOW_GREY} stopOpacity="0.5" />
          <stop offset="1" stopColor={SHADOW_GREY} stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

/** Half the width of the pictures of people. */
export const PERSON_ART_HALF = 175;

export const SHADE = 'url(#room-shade)';
export const Shadow = ({ rx, ry, x = 10, y = 14 }: { rx: number; ry: number; x?: number; y?: number }) => <ellipse cx={x} cy={y} rx={rx} ry={ry} fill="url(#room-shadow)" stroke="none" />;

// ------------------------------------------------------------------ chairs

export const CHAIR_ART_HALF = 150;

/** `color` is the cushion's; without one the seat is bare wood. */
export const Chair = memo(function Chair({ color }: { color?: string }) {
  const back = 'M-100 84 C-60 100 60 100 100 84 L104 108 C62 128 -62 128 -104 108 Z';
  const seat = 'M-84 -80 C-40 -88 40 -88 84 -80 L94 86 C50 96 -50 96 -94 86 Z';
  return (
    <Art half={CHAIR_ART_HALF}>
      <Shadow rx={132} ry={134} />
      {[[-80, -78], [80, -78]].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r={13} fill={WOOD_DARK} />
      ))}
      <path d={seat} fill={WOOD} />
      <g fill="none" stroke={WOOD_DARK} strokeWidth={1.44}>
        <path d="M-44 -83 L-48 90 M0 -85 L0 92 M44 -83 L48 90" stroke={INK} />
        <path d="M-66 -60 C-62 -20 -70 20 -66 66 M-24 -70 C-20 -10 -28 30 -22 74 M22 -66 C26 -20 18 30 24 60 M66 -70 C62 -30 72 10 68 70" />
      </g>
      <path d={seat} fill={SHADE} />
      {color && (
        <g>
          <path d="M-66 -62 C-30 -72 30 -72 66 -62 C76 -30 78 30 72 66 C30 76 -30 76 -72 66 C-78 30 -76 -30 -66 -62 Z" fill={color} />
          <path d="M-56 -52 C-26 -60 26 -60 56 -52 C64 -26 66 26 62 56 C26 64 -26 64 -62 56 C-66 26 -64 -26 -56 -52 Z" fill="none" stroke="#fff3d6" strokeOpacity={0.45} strokeWidth={1.44} strokeDasharray="7 7" />
          <path d="M-66 -62 L-14 -8 M66 -62 L14 -8 M-72 66 L-14 10 M72 66 L14 10" stroke={INK} strokeOpacity={0.35} fill="none" />
          <path d="M-66 -62 C-30 -72 30 -72 66 -62 C76 -30 78 30 72 66 C30 76 -30 76 -72 66 C-78 30 -76 -30 -66 -62 Z" fill={SHADE} />
          <circle r={9} cy={1} fill="#d8a94a" />
        </g>
      )}
      <path d={back} fill={WOOD_LIGHT} />
      <path d="M-88 100 C-50 114 50 114 88 100" fill="none" stroke={WOOD_DARK} strokeWidth={1.44} />
      <path d={back} fill={SHADE} />
      {[-101, 101].map((x) => (
        <circle key={x} cx={x} cy={96} r={14} fill={WOOD_LIGHT} />
      ))}
      {[-101, 101].map((x) => (
        <circle key={x} cx={x - 3} cy={93} r={5} fill="#c08d58" stroke="none" />
      ))}
    </Art>
  );
});

// ------------------------------------------------------------------ furniture

/** `level` 3 is full with a head of foam, 0 is empty. */
export function Mug({ x = 0, y = 0, r = 17, turn = 0, level = 3 }: { x?: number; y?: number; r?: number; turn?: number; level?: number }) {
  const handle = `M${r * 0.8} ${-r * 0.5} C${r * 1.9} ${-r * 0.7} ${r * 1.9} ${r * 0.7} ${r * 0.8} ${r * 0.5}`;
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`} strokeWidth={1.44}>
      <path d={handle} fill="none" stroke={INK} strokeWidth={8} />
      <path d={handle} fill="none" stroke={WOOD} strokeWidth={4} />
      <circle r={r} fill={WOOD_LIGHT} />
      <circle r={r * 0.76} fill={level > 0 ? '#b8701f' : '#3a2413'} strokeWidth={1.08} />
      {level > 2 && <path d={`M${-r * 0.72} ${-r * 0.1} C${-r * 0.8} ${-r * 0.7} ${-r * 0.1} ${-r * 0.9} ${r * 0.3} ${-r * 0.66} C${r * 0.9} ${-r * 0.4} ${r * 0.8} ${r * 0.5} ${r * 0.3} ${r * 0.68} C${-r * 0.3} ${r * 0.9} ${-r * 0.8} ${r * 0.4} ${-r * 0.72} ${-r * 0.1} Z`} fill="#f1e4c8" strokeWidth={1.08} />}
      {level === 2 && <path d={`M${-r * 0.6} ${r * 0.1} C${-r * 0.6} ${-r * 0.6} ${r * 0.2} ${-r * 0.7} ${r * 0.4} ${-r * 0.4} C${r * 0.1} ${-r * 0.2} ${-r * 0.1} ${r * 0.3} ${-r * 0.6} ${r * 0.1} Z`} fill="#f1e4c8" stroke="none" />}
    </g>
  );
}

/** A mug on its way along the counter. */
export const LooseMug = () => (
  <Art half={34}>
    <Mug />
  </Art>
);

/** Coals filling the brazier, the same every time. */
const COALS = Array.from({ length: 30 }, (_, i) => {
  const [a, d] = [i * 2.4, Math.sqrt((i + 0.5) / 30) * 56];
  return { x: Math.round(Math.cos(a) * d), y: Math.round(Math.sin(a) * d), r: 9 + ((i * 7) % 5), turn: (i * 67) % 360, hot: i % 3 !== 0 };
});

const PROP_ART: Record<Prop, ReactNode> = {
  brazier: (
    <>
      <Shadow rx={104} ry={104} />
      {[45, 135, 225, 315].map((a) => (
        <path key={a} transform={`rotate(${a})`} d="M-10 -70 H10 L7 -104 H-7 Z" fill="#4b4846" />
      ))}
      <circle r={84} fill="#56524f" />
      <circle r={84} fill={SHADE} />
      <circle r={67} fill="#1d0a05" />
      <circle r={62} fill="#8f2a0a" stroke="none" />
      {COALS.map(({ x, y, r, turn, hot }) => (
        <g key={`${x}${y}`} transform={`translate(${x} ${y}) rotate(${turn}) scale(${r})`} strokeWidth={0.12}>
          <path d="M-0.9 -0.3 L-0.3 -0.9 L0.6 -0.8 L1 0 L0.6 0.8 L-0.4 0.9 L-1 0.4 Z" fill={hot ? '#7c2a10' : '#2e150d'} />
          <path d="M-0.5 -0.3 L-0.1 -0.6 L0.4 -0.5 L0.2 0 L-0.4 0.1 Z" fill={hot ? '#d9601c' : '#58230f'} stroke="none" />
        </g>
      ))}
    </>
  ),
  barrel: (
    <>
      <Shadow rx={104} ry={104} />
      <circle r={86} fill={WOOD_DARK} />
      <circle r={80} fill="none" stroke="#6d6a68" strokeWidth={8} />
      <circle r={74} fill={WOOD} />
      <path d="M-50 -54 V54 M-25 -69 V69 M0 -74 V74 M25 -69 V69 M50 -54 V54" />
      <path d="M-38 -40 C-34 -10 -42 20 -37 44 M-12 -56 C-8 -20 -16 10 -11 50 M12 -30 C16 0 8 30 13 58 M37 -44 C34 -10 42 20 38 40" stroke={WOOD_DARK} strokeWidth={1.32} fill="none" />
      <circle r={86} fill={SHADE} />
      <circle cx={13} cy={-14} r={9} fill="#c49a62" />
    </>
  ),
  crate: (
    <>
      <Shadow rx={112} ry={112} />
      <rect x={-78} y={-78} width={156} height={156} rx={5} fill={WOOD_DARK} />
      {[-62, -22, 18].map((x) => (
        <rect key={x} x={x} y={-64} width={38} height={128} fill={WOOD} />
      ))}
      <path d="M-62 48 L48 -62 L62 -48 L-48 62 Z" fill={WOOD_LIGHT} />
      <path d="M-78 -78 H78 V-60 H-78 Z M-78 60 H78 V78 H-78 Z" fill={WOOD_LIGHT} />
      <rect x={-78} y={-78} width={156} height={156} rx={5} fill={SHADE} />
      {[[-66, -69], [66, -69], [-66, 69], [66, 69]].map(([x, y]) => (
        <circle key={`${x}${y}`} cx={x} cy={y} r={3.4} fill="#8c8884" strokeWidth={0.96} />
      ))}
    </>
  ),
  sideTable: (
    <>
      <Shadow rx={172} ry={172} x={14} y={20} />
      <circle r={142} fill={WOOD_DARK} />
      <circle r={132} fill={WOOD_LIGHT} />
      <path d="M-128 -32 H128 M-128 34 H128 M-92 -94 H92 M-90 96 H90" />
      <path d="M-100 -62 C-40 -56 20 -70 96 -62 M-110 2 C-50 8 30 -6 116 2 M-90 66 C-30 72 20 60 92 68" stroke={WOOD_DARK} strokeWidth={1.32} fill="none" />
      <circle r={142} fill={SHADE} />
      <circle cx={34} cy={86} r={34} fill="#8f8b86" />
      <circle cx={34} cy={86} r={24} fill="#a8a49d" strokeWidth={1.2} />
      <path d="M16 82 C20 66 44 64 50 78 C54 94 32 104 20 96 Z" fill="#b9703a" strokeWidth={1.44} />
      <circle cx={-30} cy={-88} r={34} fill="#8f8b86" />
      <circle cx={-30} cy={-88} r={24} fill="#a8a49d" strokeWidth={1.2} />
      <path d="M-44 -94 C-36 -106 -16 -102 -14 -90 C-16 -76 -38 -74 -46 -82 Z" fill="#d9b25c" strokeWidth={1.4} />
      <path d="M-38 -94 L-30 -82 M-28 -98 L-22 -86" strokeWidth={1.2} />
      {/* the dish its candle stands on: the candle itself is in roomFires.ts */}
      <ellipse cy={5} rx={30} ry={29} fill="#6f6b66" />
      <ellipse cy={4} rx={24} ry={23} fill="#8f8b86" strokeWidth={1.2} />
    </>
  ),
  // only its foot: what burns in it is in roomFires.ts
  lantern: (
    <>
      <circle r={39} fill="#4a4644" />
      <circle r={39} fill={SHADE} />
      <circle r={31} fill="#2a1a10" strokeWidth={1.44} />
    </>
  ),
  stool: (
    <>
      <Shadow rx={64} ry={64} x={7} y={10} />
      {[0, 120, 240].map((a) => (
        <circle key={a} cx={Math.cos((a * Math.PI) / 180) * 43} cy={Math.sin((a * Math.PI) / 180) * 43} r={9} fill={WOOD_DARK} />
      ))}
      <circle r={46} fill={WOOD} />
      <path d="M-14 -44 V44 M16 -43 V43" />
      <path d="M-30 -20 C-26 0 -32 14 -28 26 M2 -30 C6 0 -2 10 3 32" stroke={WOOD_DARK} strokeWidth={1.32} fill="none" />
      <circle r={46} fill={SHADE} />
    </>
  ),
};

/** The radius each one is drawn at. */
const DRAWN: Record<Prop, number> = { brazier: 88, barrel: 88, crate: 105, sideTable: 150, stool: 52, lantern: 39 };

/** Fills a box 1.3 times its radius each way, to leave room for the shadow. */
export const Furniture = memo(function Furniture({ kind }: { kind: Prop }) {
  return <Art half={DRAWN[kind] * 1.3}>{PROP_ART[kind]}</Art>;
});

/** Room around the bar's pictures for the shadow. */
export const BAR_MARGIN = 60;
const LONG = { stroke: INK, strokeWidth: 2.9, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
/** Lines of wood grain down a board, the same every time. */
const grain = (x: number, from: number, to: number) => {
  let d = '';
  for (let y = from + 18, i = 0; y + 90 < to; y += 165, i++) d += `M${x + ((i * 7) % 11) - 5} ${y} q${i % 2 ? 7 : -7} 45 0 ${70 + ((i * 29) % 40)} `;
  return d;
};

/** The counter, seen from above: the guests' side, with its brass rail, is on the right. */
export const Counter = memo(function Counter() {
  const { w, h } = BAR;
  const m = BAR_MARGIN;
  const boards = [36, 92, 148, 204];
  return (
    <svg viewBox={`${-m} ${-m} ${w + m * 2} ${h + m * 2}`} {...LONG} aria-hidden>
      <rect x={6} y={14} width={w + 26} height={h + 22} rx={20} fill={SHADOW_GREY} fillOpacity={0.32} stroke="none" />
      <path d={`M${w + 14} 26 V${h - 26}`} stroke={INK} strokeWidth={17} />
      <path d={`M${w + 14} 26 V${h - 26}`} stroke="#b98a3c" strokeWidth={11} />
      <path d={`M${w + 11} 30 V${h - 30}`} stroke="#ecc878" strokeWidth={2.6} />
      {[60, h / 2, h - 60].map((y) => (
        <rect key={y} x={w - 6} y={y - 12} width={26} height={24} rx={5} fill="#8a6428" />
      ))}
      <rect width={w} height={h} rx={16} fill={WOOD_DARK} />
      <rect x={12} y={12} width={w - 24} height={h - 24} rx={8} fill={WOOD_LIGHT} />
      <path d={boards.slice(1).map((x) => `M${x - 28} 12 V${h - 12}`).join(' ')} strokeWidth={2.2} />
      <path d={boards.map((x) => grain(x, 12, h - 12)).join(' ')} fill="none" stroke={WOOD_DARK} strokeWidth={2.1} />
      {[0, h - 40].map((y) => (
        <g key={y}>
          <rect x={-5} y={y - (y ? -5 : 5)} width={w + 10} height={40} rx={7} fill="#56524f" />
          {[24, w - 24].map((x) => (
            <circle key={x} cx={x} cy={y + (y ? 25 : 15)} r={6.5} fill="#8c8884" strokeWidth={1.8} />
          ))}
        </g>
      ))}
      <g fill="none" stroke="#3a2413" strokeOpacity={0.35} strokeWidth={4}>
        <circle cx={96} cy={560} r={25} />
        <circle cx={74} cy={582} r={25} />
        <circle cx={92} cy={930} r={25} />
      </g>
      <g transform="translate(165 352)" strokeWidth={2.2}>
        <circle r={31} fill="#6d4526" />
        <circle r={23} fill="#3a2413" />
        {[[-8, -6], [8, -8], [0, 7], [-12, 8], [12, 6]].map(([x, y]) => (
          <ellipse key={`${x},${y}`} cx={x} cy={y} rx={8} ry={6} fill="#c8964f" strokeWidth={1.4} />
        ))}
      </g>
      <rect width={w} height={h} rx={16} fill={SHADE} />
      <g transform={`translate(${BAR_LANTERN.x - BAR.x} ${BAR_LANTERN.y - BAR.y}) scale(${BAR_LANTERN.r / DRAWN.lantern})`} strokeWidth={1.8}>
        {PROP_ART.lantern}
      </g>
    </svg>
  );
});

/** Bottles lie on their sides: seen from above, one standing up is only a ring. Outline, and where its label goes. */
const BOTTLES = {
  wine: { d: 'M4 -14 C0 -14 0 14 4 14 H60 C74 14 76 6 84 6 H108 V-6 H84 C76 -6 74 -14 60 -14 Z', neck: 108, half: 14, label: [20, 52] },
  rum: { d: 'M4 -17 C0 -17 0 17 4 17 H54 C68 17 68 7 76 7 H94 V-7 H76 C68 -7 68 -17 54 -17 Z', neck: 94, half: 17, label: [12, 46] },
  flask: { d: 'M26 -19 C-6 -19 -6 19 26 19 C46 19 50 6 62 6 H88 V-6 H62 C50 -6 46 -19 26 -19 Z', neck: 88, half: 19, label: null },
} as const;
/** On the shelf: which bottle, its colour, what's in it and the mark on its label. */
type Bottled = { kind: keyof typeof BOTTLES; y: number; glass: string; label?: string; mark?: string; x?: number };
const LYING: Bottled[] = [
  { kind: 'wine', y: 32, glass: '#4c7a45', label: '#ead9b0', mark: '#8a3a2b' },
  { kind: 'flask', y: 71, glass: '#8a4a9c' },
  { kind: 'rum', y: 111, glass: '#b06a24', label: '#e4c98f', mark: '#33241c' },
  { kind: 'wine', y: 148, glass: '#7a2c2c', label: '#f1e6d0', mark: '#b98a3c' },
  { kind: 'wine', y: 409, glass: '#2f6b72', label: '#ead9b0', mark: '#3b5f86', x: 16 },
  { kind: 'rum', y: 447, glass: '#5f7f35', label: '#d9b25c', mark: '#3f5a3a' },
  { kind: 'flask', y: 795, glass: '#3f78b0' },
  { kind: 'wine', y: 833, glass: '#c08d2e', label: '#f1e6d0', mark: '#a33a2c' },
  { kind: 'wine', y: 868, glass: '#4c7a45', label: '#ead9b0', mark: '#6b4585', x: 14 },
];

function Bottle({ kind, y, glass, label, mark, x = 18 }: Bottled) {
  const { d, neck, half: r, label: on } = BOTTLES[kind];
  return (
    <g transform={`translate(${x} ${y})`} strokeWidth={2.2}>
      <path d={d} fill={SHADOW_GREY} fillOpacity={0.4} stroke="none" transform="translate(4 6)" />
      <rect x={neck - 2} y={-4.5} width={12} height={9} rx={2.5} fill="#c49a62" />
      <path d={d} fill={glass} />
      {/* darker below, and light coming through the middle */}
      <path d={`M6 ${r * 0.45} C24 ${r * 0.75} 44 ${r * 0.75} 60 ${r * 0.4} L58 ${r - 1.5} H6 Z`} fill="#140a04" fillOpacity={0.32} stroke="none" />
      <path d={`M8 ${r * 0.1} H50`} stroke="#fff2cf" strokeOpacity={0.22} strokeWidth={r * 0.5} />
      {on && (
        <>
          <rect x={on[0]} y={-r + 1.2} width={on[1] - on[0]} height={r * 2 - 2.4} fill={label} strokeWidth={1.4} />
          <circle cx={on[0] + 11} r={5.5} fill={mark} strokeWidth={1.1} />
          <path d={`M${on[0] + 21} -6 V6 M${on[0] + 26} -8 V5`} stroke="#6d5a3c" strokeWidth={1.6} />
          <path d={`M${on[0]} ${r * 0.55} H${on[1]} V${r - 1.2} H${on[0]} Z`} fill="#140a04" fillOpacity={0.22} stroke="none" />
        </>
      )}
      {!on && <path d="M12 -2 a3 3 0 1 0 .1 0 M24 5 a2.2 2.2 0 1 0 .1 0 M33 -5 a2.6 2.6 0 1 0 .1 0" fill="#ffffff" fillOpacity={0.45} stroke="none" />}
      <path d={`M9 ${-r * 0.58} H${kind === 'flask' ? 32 : 54}`} stroke="#ffffff" strokeOpacity={0.62} strokeWidth={3.4} />
      <path d={`M${neck - 20} -2.6 H${neck - 8}`} stroke="#ffffff" strokeOpacity={0.6} strokeWidth={2.2} />
      <path d={`M${neck - 4} -7.5 V7.5`} stroke={INK} strokeWidth={7} />
      <path d={`M${neck - 4} -6.5 V6.5`} stroke={glass} strokeWidth={3} />
    </g>
  );
}

const KEG = 'M-70 -84 C-30 -104 30 -104 70 -84 C78 -40 78 40 70 84 C30 104 -30 104 -70 84 C-78 40 -78 -40 -70 -84 Z';
function Keg({ y }: { y: number }) {
  return (
    <g transform={`translate(${SHELF.w / 2 - 6} ${y})`}>
      <path d={KEG} fill={SHADOW_GREY} fillOpacity={0.4} stroke="none" transform="translate(4 9)" />
      <path d="M66 0 H96" stroke={INK} strokeWidth={20} />
      <path d="M66 0 H95" stroke="#b98a3c" strokeWidth={13} />
      <path d="M70 -4 H92" stroke="#f3d894" strokeWidth={2.6} />
      <path d="M88 -17 V17" stroke={INK} strokeWidth={13} />
      <path d="M88 -16 V16" stroke="#ecc878" strokeWidth={7} />
      <path d={KEG} fill={WOOD_LIGHT} />
      {/* one stave lighter, one darker, and their grain */}
      <path d="M-75 -52 C-30 -62 30 -62 75 -52 L77 -18 C30 -22 -30 -22 -77 -18 Z" fill="#fff2cf" fillOpacity={0.12} stroke="none" />
      <path d="M-76 18 C-30 22 30 22 76 18 L74 52 C30 62 -30 62 -74 52 Z" fill="#1a0a02" fillOpacity={0.13} stroke="none" />
      <path d="M-74 -52 C-30 -62 30 -62 74 -52 M-76 -18 C-30 -22 30 -22 76 -18 M-76 18 C-30 22 30 22 76 18 M-74 52 C-30 62 30 62 74 52" fill="none" strokeWidth={2} />
      <path d="M-30 -80 C-10 -84 8 -78 28 -82 M-28 -38 C-8 -44 12 -36 30 -42 M-32 -30 C-14 -34 0 -28 14 -32 M-30 2 C-12 -4 10 6 30 -2 M-20 11 C-4 8 8 13 22 9 M-30 36 C-10 42 6 34 28 40 M-24 74 C-6 80 10 72 26 78" fill="none" stroke={WOOD_DARK} strokeWidth={1.8} />
      {[-46, 46].map((x) => (
        <g key={x} fill="none" strokeLinecap="butt">
          <path d={`M${x} -96 C${x * 1.14} -40 ${x * 1.14} 40 ${x} 96`} strokeWidth={15} />
          <path d={`M${x} -95 C${x * 1.14} -40 ${x * 1.14} 40 ${x} 95`} stroke="#6d6a68" strokeWidth={10.5} />
          <path d={`M${x - 2.5} -90 C${x * 1.14 - 2.5} -56 ${x * 1.14 - 2.5} -30 ${x * 1.1 - 2.5} 6`} stroke="#c3c0bb" strokeOpacity={0.7} strokeWidth={2.4} />
          <circle cx={x * 1.09} cy={34} r={3.2} fill="#a7a39d" strokeWidth={1.4} />
        </g>
      ))}
      {/* the bung */}
      <circle cy={-1} r={9} fill={WOOD_DARK} strokeWidth={2} />
      <circle cy={-2} r={5.5} fill="#c49a62" strokeWidth={1.4} />
      <path d={KEG} fill={SHADE} />
    </g>
  );
}

/** The shelf behind the bar: kegs lying on their sides with their taps out, bottles, and clean mugs. */
export const Shelf = memo(function Shelf() {
  const { w, h } = SHELF;
  const m = BAR_MARGIN;
  return (
    <svg viewBox={`${-m} ${-m} ${w + m * 2} ${h + m * 2}`} {...LONG} aria-hidden>
      <rect x={4} y={12} width={w + 20} height={h + 18} rx={14} fill={SHADOW_GREY} fillOpacity={0.32} stroke="none" />
      <rect width={w} height={h} rx={8} fill={WOOD_DARK} />
      <rect x={12} y={12} width={w - 24} height={h - 24} fill="#6a4427" />
      <path d={`M${w / 2} 12 V${h - 12}`} strokeWidth={2.2} />
      <path d={`${grain(38, 12, h - 12)} ${grain(112, 12, h - 12)}`} fill="none" stroke={WOOD_DARK} strokeWidth={2.1} />
      <rect width={w} height={h} rx={8} fill={SHADE} />
      {LYING.map((b) => (
        <Bottle key={b.y} {...b} />
      ))}
      {/* mugs, washed and turned upside down */}
      {[[40, 498], [88, 492], [62, 535], [110, 532]].map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${i * 70 - 30})`} strokeWidth={2.2}>
          <circle cx={3} cy={5} r={21} fill={SHADOW_GREY} fillOpacity={0.4} stroke="none" />
          <path d="M14 -9 C36 -13 36 13 14 9" fill="none" stroke={INK} strokeWidth={11} />
          <path d="M14 -9 C36 -13 36 13 14 9" fill="none" stroke={WOOD} strokeWidth={6} />
          <circle r={20} fill={WOOD_LIGHT} />
          <circle r={20} fill="none" stroke="#6d6a68" strokeWidth={4} />
          <circle r={14.5} fill={WOOD} strokeWidth={1.6} />
          <path d="M-5 -13.5 V13.5 M5 -13.5 V13.5" strokeWidth={1.5} />
          <circle r={22} fill={SHADE} stroke="none" />
        </g>
      ))}
      {TAPS.map((y) => (
        <Keg key={y} y={y - SHELF.y} />
      ))}
    </svg>
  );
});

// ------------------------------------------------------------------ the rug

/** Dyes, long since faded. */
const DYES = { wine: '#4a1c1a', brick: '#7b3024', field: '#57211c', indigo: '#28333f', ochre: '#a57d3b', cream: '#c7ae83', green: '#3b5a4c' } as const;
/** A diamond with stepped sides, the way a loom makes them: `n` steps of `u`. */
function stepped(x: number, y: number, n: number, u: number): string {
  const rows = Array.from({ length: n * 2 - 1 }, (_, i) => i - n + 1);
  const wide = (r: number) => (n - Math.abs(r) - 0.5) * u;
  const down = rows.map((r) => `H${x + wide(r)} V${y + (r + 0.5) * u}`).join(' ');
  const up = [...rows].reverse().map((r) => `H${x - wide(r)} V${y + (r - 0.5) * u}`).join(' ');
  return `M${x} ${y - (n - 0.5) * u} ${down} ${up} Z`;
}
const across = (from: number, to: number, step: number) => {
  const n = Math.max(1, Math.round((to - from) / step));
  return Array.from({ length: n }, (_, i) => from + ((i + 0.5) * (to - from)) / n);
};
/** How deep the border's bands reach, from the edge of the rug. */
const BANDS = { teeth: 28, main: 112, checks: 122, zigzag: 142 } as const;

/** One side of the border, drawn as the top one. */
function RugSide({ long }: { long: number }) {
  const mid = (BANDS.teeth + BANDS.main) / 2;
  const [from, to] = [BANDS.main + 4, long - BANDS.main - 4];
  const big = across(from, to, 92);
  const gap = (to - from) / big.length;
  const small = big.slice(1).map((x) => x - gap / 2);
  const teeth = across(12, long - 12, 17);
  const zig = across(BANDS.checks + 3, long - BANDS.checks - 3, 13);
  return (
    <g strokeWidth={1.2}>
      <path d={teeth.map((x) => `M${x - 8.5} 9 H${x + 8.5} L${x} 25 Z`).join(' ')} fill={DYES.ochre} />
      <path d={big.map((x) => stepped(x, mid, 6, 6.6)).join(' ')} fill={DYES.brick} stroke={DYES.cream} strokeWidth={1.8} />
      <path d={big.map((x) => stepped(x, mid, 4, 6.6)).join(' ')} fill={DYES.ochre} />
      <path d={big.map((x) => stepped(x, mid, 3, 6.6)).join(' ')} fill={DYES.indigo} />
      <path d={big.map((x) => stepped(x, mid, 1, 7.5)).join(' ')} fill={DYES.cream} strokeWidth={0.8} />
      {/* between them a little tree, and a bird's foot either side */}
      <path d={small.map((x) => stepped(x, mid, 2, 6.6)).join(' ')} fill={DYES.green} />
      <path d={small.map((x) => [-1, 1].map((s) => `M${x} ${mid + s * 13} V${mid + s * 32} M${x - 11} ${mid + s * 34} V${mid + s * 25} H${x + 11} V${mid + s * 34}`).join(' ')).join(' ')} fill="none" stroke={DYES.cream} strokeWidth={3.4} strokeLinecap="butt" strokeLinejoin="miter" />
      <path d={`M${BANDS.main} ${BANDS.main + 5} H${long - BANDS.main}`} stroke={DYES.cream} strokeWidth={8} strokeDasharray="8 8" strokeLinecap="butt" />
      <path d={`M${zig.map((x, i) => `${x} ${i % 2 ? BANDS.zigzag - 5 : BANDS.checks + 5}`).join(' L')}`} fill="none" stroke={DYES.ochre} strokeWidth={3.8} strokeLinejoin="miter" />
    </g>
  );
}

/** The rug under the table: only its border and a little of the field ever show. */
export const Rug = memo(function Rug({ w, h }: { w: number; h: number }) {
  const ring = (inset: number, fill: string, line = 1.6) => <rect x={inset} y={inset} width={w - inset * 2} height={h - inset * 2} fill={fill} strokeWidth={line} />;
  const mid = (BANDS.teeth + BANDS.main) / 2;
  // only where the table doesn't cover it
  const flowers = across(BANDS.zigzag + 14, w - BANDS.zigzag - 14, 46).flatMap((x, i) =>
    across(BANDS.zigzag + 14, h - BANDS.zigzag - 14, 46).flatMap((y, j) => ((i + j) % 2 || (x > 240 && x < w - 240 && y > 240 && y < h - 240) ? [] : [[x, y] as const])),
  );
  const threads = Array.from({ length: Math.floor(h / 4.6) }, (_, i) => 3 + i * 4.6);
  return (
    <svg viewBox={`-26 0 ${w + 52} ${h}`} stroke={INK} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      {/* the ends of the warp, knotted into tassels */}
      {[[0, -1], [w, 1]].map(([x, side]) => (
        <g key={side} fill="none">
          <path d={across(4, h - 4, 15).map((y, i) => `M${x} ${y} L${x + side * 9} ${y} M${x + side * 9} ${y} l${side * 14} ${((i * 5) % 7) - 6} M${x + side * 9} ${y} l${side * (15 - (i % 3))} ${((i * 3) % 5) - 1} M${x + side * 9} ${y} l${side * 13} ${4 + (i % 4)}`).join(' ')} stroke="#b89a66" strokeWidth={2.6} />
          <path d={across(4, h - 4, 15).map((y) => `M${x + side * 9} ${y} h0.1`).join(' ')} stroke="#dcc392" strokeWidth={6.5} />
        </g>
      ))}
      {ring(0, DYES.wine)}
      {ring(BANDS.teeth, DYES.indigo)}
      {ring(BANDS.main, DYES.brick)}
      {ring(BANDS.checks, DYES.wine)}
      {ring(BANDS.zigzag, DYES.field)}
      <RugSide long={w} />
      <g transform={`translate(${w} ${h}) rotate(180)`}><RugSide long={w} /></g>
      <g transform={`translate(0 ${h}) rotate(-90)`}><RugSide long={h} /></g>
      <g transform={`translate(${w} 0) rotate(90)`}><RugSide long={h} /></g>
      {/* a star in each corner */}
      {[[mid, mid], [w - mid, mid], [mid, h - mid], [w - mid, h - mid]].map(([x, y]) => (
        <g key={`${x},${y}`} strokeWidth={1.2}>
          <rect x={x - 42} y={y - 42} width={84} height={84} fill={DYES.brick} stroke={DYES.cream} strokeWidth={2} />
          <path d={stepped(x, y, 6, 6.6)} fill={DYES.indigo} />
          <path d={`M${x} ${y - 32} L${x + 9} ${y - 9} L${x + 32} ${y} L${x + 9} ${y + 9} L${x} ${y + 32} L${x - 9} ${y + 9} L${x - 32} ${y} L${x - 9} ${y - 9} Z`} fill={DYES.ochre} />
          <path d={stepped(x, y, 2, 5)} fill={DYES.cream} />
        </g>
      ))}
      <path d={flowers.map(([x, y]) => stepped(x, y, 2, 5)).join(' ')} fill={DYES.ochre} fillOpacity={0.8} strokeWidth={0.9} />
      <path d={flowers.map(([x, y]) => `M${x - 14} ${y} h5 M${x + 9} ${y} h5 M${x} ${y - 14} v5 M${x} ${y + 9} v5`).join(' ')} stroke={DYES.green} strokeWidth={2.6} />
      {/* wool from different years, the threads, and where feet have worn it */}
      {[[0.06, 0.1, 1], [0.27, 0.07, 0], [0.45, 0.13, 1], [0.7, 0.09, 0], [0.88, 0.07, 1]].map(([y, high, light]) => (
        <rect key={y} y={h * y} width={w} height={h * high} fill={light ? '#ffdca8' : '#0d0403'} fillOpacity={light ? 0.06 : 0.13} stroke="none" />
      ))}
      <path d={threads.map((y) => `M1 ${y} H${w - 1}`).join(' ')} stroke="#120504" strokeOpacity={0.26} strokeWidth={1.3} />
      <path d={threads.map((y) => `M1 ${y + 1.9} H${w - 1}`).join(' ')} stroke="#ffe2b4" strokeOpacity={0.09} strokeWidth={1} />
    </svg>
  );
});

const planks = (() => {
  // a fixed scatter, so the floor is the same every time
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tones = ['#4b3222', '#453020', '#513726', '#402b1c', '#4a3525'];
  let out = '';
  for (let i = 0; i < 6; i++) {
    const x = i * 110;
    const joint = 120 + Math.floor(rnd() * 640);
    out += `<rect x="${x}" width="110" height="900" fill="${tones[i % 5]}"/>`;
    for (let g = 0; g < 7; g++) {
      const gx = x + 14 + rnd() * 82;
      const y = rnd() * 700;
      const l = 90 + rnd() * 150;
      out += `<path d="M${gx} ${y}q${rnd() * 10 - 5} ${l / 2} 0 ${l}" stroke="#2c1b10" stroke-width="2" fill="none" opacity=".7"/>`;
    }
    out += `<path d="M${x} 0V900M${x} ${joint}H${x + 110}" stroke="${INK}" stroke-width="4"/><path d="M${x + 4} 0V900" stroke="#7a573b" stroke-width="1.6" opacity=".45"/>`;
    for (const dx of [20, 90]) for (const dy of [-16, 16]) out += `<circle cx="${x + dx}" cy="${joint + dy}" r="4" fill="#6b6460" stroke="${INK}" stroke-width="1.5"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="660" height="900" viewBox="0 0 660 900">${out}</svg>`;
})();
/** One repeat of the floorboards. */
export const FLOOR_TILE = { w: 660, h: 900 } as const;

/** Draw an SVG into a bitmap, once, and give it back as a CSS image. */
export function bitmap(svg: string, w: number, h: number): () => Promise<string> {
  let made: Promise<string> | null = null;
  return () =>
    (made ??= (async () => {
      const img = new Image();
      img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      return `url("${canvas.toDataURL('image/webp', 0.9)}")`;
    })());
}

/** The picture once it's ready, null until then. */
export function useBitmap(make: () => Promise<string>): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    make().then((u) => here && setUrl(u), () => {});
    return () => void (here = false);
  }, [make]);
  return url;
}

/**
 * The floorboards. A bitmap, because tiling the SVG itself made panning drop
 * frames: the browser drew every board again each time.
 */
export const floorImage = bitmap(planks, FLOOR_TILE.w, FLOOR_TILE.h);
