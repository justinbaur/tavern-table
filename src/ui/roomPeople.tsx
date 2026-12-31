// Pictures of the people in the tavern: the guests, the barmaid and the
// bartender. Same rules as roomArt.tsx (from straight above, face up the
// screen, centred on 0,0), and painted like the players in seatArt.tsx: cloth
// with folds in shadow and in the light, trims, and hands with fingers. They all
// have their own skin. The parts are separate pictures that only slide and turn
// (styles.css), so nothing has to be redrawn while they move.

import { memo, useEffect, useRef, type ReactNode } from 'react';
import { Art, INK, Mug, PERSON_ART_HALF, SHADE, Shadow, WOOD_DARK, WOOD_LIGHT } from './roomArt';
import { LAYING_MS, MUG, SIPPING_MS, TRAY_MUGS, type Doing, type Look } from './roomCrowd';
import { TRAY } from './roomRoutes';
import { Fan } from './seatArt';

const FINE = { fill: 'none', strokeWidth: 1.4 } as const;
const LIT = 'rgba(255, 238, 204, 0.27)';
const DIM = 'rgba(24, 9, 3, 0.3)';

// ------------------------------------------------------------------ cloth

const SHOULDERS = 'M-94 8 C-98 -28 -54 -44 0 -44 C54 -44 98 -28 94 8 C92 44 46 56 0 56 C-46 56 -92 44 -94 8 Z';
/** A cloak: the shoulders, and cloth trailing behind. */
const CLOAK = 'M-94 4 C-98 -30 -54 -46 0 -46 C54 -46 98 -30 94 4 C96 50 74 104 40 112 C24 104 14 118 0 116 C-14 118 -26 104 -42 112 C-76 104 -96 50 -94 4 Z';
/** One that has seen better days. */
const RAGGED = 'M-94 4 C-98 -30 -54 -46 0 -46 C54 -46 98 -30 94 4 C96 44 84 78 66 96 L58 88 L50 110 L36 100 L28 118 L14 104 L2 120 L-10 105 L-24 117 L-34 101 L-48 111 L-56 90 L-68 95 C-86 76 -96 44 -94 4 Z';

/** `trim` is a band along the hem. */
function Cloak({ color, trim, d = CLOAK }: { color: string; trim?: string; d?: string }) {
  return (
    <>
      <path d={d} fill={color} />
      {trim && (
        <>
          <path d="M-74 72 C-68 86 -57 99 -43 104 C-27 97 -14 110 0 108 C14 110 25 96 40 104 C55 99 67 86 73 72" fill="none" stroke={trim} strokeWidth={6} />
          <path d="M-71 71 C-65 83 -56 95 -43 100 C-27 93 -14 106 0 104 C14 106 25 92 40 100 C53 95 64 83 70 71" {...FINE} strokeOpacity={0.6} />
        </>
      )}
      <path
        d="M-75 2 C-86 42 -72 82 -52 107 C-57 74 -62 40 -75 2 Z M-32 26 C-41 58 -34 88 -24 109 C-19 84 -22 54 -32 26 Z M30 26 C21 56 21 86 25 109 C37 88 40 58 30 26 Z M75 2 C62 40 59 74 53 107 C74 82 86 42 75 2 Z"
        fill={DIM}
        stroke="none"
      />
      <path d="M-75 0 C-64 38 -58 72 -52 104 M-32 26 C-22 54 -20 82 -23 106 M30 26 C21 56 21 82 25 106 M75 0 C63 38 59 72 53 104 M-84 -12 C-72 -5 -62 -10 -52 -25 M84 -12 C72 -5 62 -10 52 -25" {...FINE} strokeOpacity={0.55} />
      <path d="M-62 26 C-54 52 -48 74 -43 94 M-10 60 C-12 78 -9 92 -7 104 M46 34 C49 58 46 80 41 96 M-84 -3 C-90 20 -84 42 -78 58" {...FINE} stroke={LIT} strokeWidth={5} />
      <path d={d} fill={SHADE} />
    </>
  );
}

/** Creases in a shirt or a jacket, where it's pulled round to the arms. */
const Creases = ({ lit = LIT }: { lit?: string }) => (
  <>
    <path d="M-83 -14 C-74 4 -78 22 -67 38 M-62 -30 C-56 -8 -62 18 -50 46 M83 -14 C74 4 78 22 67 38 M62 -30 C56 -8 62 18 50 46 M-26 36 C-18 44 -16 50 -15 54 M28 36 C20 44 17 50 16 54" {...FINE} strokeOpacity={0.5} />
    <path d="M-74 -20 C-67 0 -71 18 -60 36 M52 -32 C48 -8 54 16 42 42" {...FINE} stroke={lit} strokeWidth={5} />
  </>
);

/** A long feather, from its quill at 0,0 to its tip. */
function Feather({ x, y, turn, color }: { x: number; y: number; turn: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <path d="M0 4 C-10 -8 -15 -28 -10 -44 L-5 -41 L-7 -52 C-4 -62 0 -68 4 -74 C10 -62 13 -44 11 -30 L6 -30 L9 -20 C7 -10 4 -2 0 4 Z" fill={color} strokeWidth={1.44} />
      <path d="M-8 -34 L1 -24 M-9 -20 L1 -10 M-4 -50 L2 -40 M10 -36 L2 -26 M7 -14 L1 -8 M9 -50 L3 -42" {...FINE} strokeWidth={0.9} strokeOpacity={0.55} />
      <path d="M0 10 C-1 -20 0 -46 4 -70" {...FINE} strokeWidth={1.3} />
    </g>
  );
}

const dots = (at: [number, number][], r: number, fill: string) => at.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={fill} strokeWidth={0.8} />);

// ------------------------------------------------------------------ arms and hands

/** A right hand around 0,0, its fingers up the screen. */
export function Hand({ fill, x = 0, y = 0, turn = 0 }: { fill: string; x?: number; y?: number; turn?: number }) {
  const palm = 'M-14 3 C-17 -7 -9 -15 0 -14 C11 -14 16 -5 14 4 C12 13 3 16 -3 14 C-10 16 -13 9 -14 3 Z';
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <path d={palm} fill={fill} strokeWidth={1.6} />
      <path d="M-8 -9 L-10 2 M-1 -13 L-2 1 M7 -11 L6 2" {...FINE} strokeWidth={1.1} strokeOpacity={0.6} />
      <path d="M-11 7 C-15 3 -21 3 -22 8 C-21 13 -14 14 -9 11" fill={fill} strokeWidth={1.4} />
      <path d={palm} fill={SHADE} stroke="none" />
    </g>
  );
}

interface Clothes {
  /** Skin, or the glove over it. */
  hand: string;
  sleeve: string;
  cuff: string;
  /** Sleeves rolled up to the elbow. */
  bare?: boolean;
}

/** An arm resting out in front, on the bar or a table. Drawn as the right one. `held` goes between the arm and the hand. */
function Arm({ hand, sleeve, cuff, bare, held }: Clothes & { held?: ReactNode }) {
  const arm = 'M74 -6 C82 -44 72 -78 50 -96';
  return (
    <>
      <path d={arm} fill="none" strokeWidth={36} />
      <path d={arm} fill="none" stroke={bare ? hand : sleeve} strokeWidth={32} />
      <path d="M89 -22 C92 -48 84 -70 70 -86" fill="none" stroke={LIT} strokeWidth={5} />
      {bare ? (
        <>
          <path d="M74 -6 C79 -24 80 -36 78 -46" fill="none" stroke={sleeve} strokeWidth={34} />
          <path d="M61 -50 L95 -43" stroke={INK} strokeWidth={13} />
          <path d="M61 -50 L95 -43" stroke={cuff} strokeWidth={9} />
          <path d="M70 -66 l-3 -5 M78 -70 l-3 -5 M66 -76 l-4 -4 M74 -80 l-4 -4" {...FINE} strokeOpacity={0.4} strokeWidth={1.2} />
        </>
      ) : (
        <>
          <path d="M60 -34 C68 -38 80 -38 93 -32 M61 -54 C70 -52 80 -54 90 -58 M92 -14 C82 -20 74 -20 62 -16" {...FINE} strokeOpacity={0.5} />
          <path d="M47 -73 L76 -94" stroke={INK} strokeWidth={13} />
          <path d="M48 -74 L75 -93" stroke={cuff} strokeWidth={9} />
        </>
      )}
      {held}
      <Hand fill={hand} x={47} y={-98} turn={-12} />
    </>
  );
}

/** The right arm across the strings of a lute. */
function Strum({ hand, sleeve, cuff }: Clothes) {
  const arm = 'M74 -4 C94 -36 82 -66 44 -76';
  return (
    <>
      <path d={arm} fill="none" strokeWidth={34} />
      <path d={arm} fill="none" stroke={sleeve} strokeWidth={30} />
      <path d="M92 -22 C96 -44 86 -62 68 -72" fill="none" stroke={LIT} strokeWidth={5} />
      <path d="M52 -91 L58 -61" stroke={INK} strokeWidth={13} />
      <path d="M52 -90 L58 -62" stroke={cuff} strokeWidth={9} />
      <Hand fill={hand} x={32} y={-78} turn={-74} />
    </>
  );
}

/** An arm swinging as they walk: most of it is under the shoulder. Drawn as the right one. */
function Swing({ hand, sleeve, cuff, out = 0 }: Clothes & { out?: number }) {
  const arm = 'M74 10 C80 0 79 -14 74 -26';
  return (
    <g transform={`translate(${out} 0)`}>
      <path d={arm} fill="none" strokeWidth={33} />
      <path d={arm} fill="none" stroke={sleeve} strokeWidth={29} />
      <path d="M60 -22 L89 -25" stroke={INK} strokeWidth={12} />
      <path d="M61 -22 L88 -25" stroke={cuff} strokeWidth={8} />
      <Hand fill={hand} x={73} y={-39} turn={-8} />
    </g>
  );
}

// ------------------------------------------------------------------ what they do

/** Its neck up the screen. */
function Lute() {
  return (
    <>
      <path d="M-6 -20 L-5 -104 H5 L6 -20 Z" fill="#4a2c18" />
      <path d="M-5 -50 H5 M-5 -62 H5 M-5 -74 H5 M-5 -86 H5" stroke="#d8c08a" strokeWidth={1.6} />
      <path d="M-8 -103 L-10 -126 L10 -126 L8 -103 Z" fill={WOOD_DARK} />
      {[-120, -110].map((y) => (
        <path key={y} d={`M-17 ${y} H-9 M9 ${y} H17`} stroke="#ecd9a8" strokeWidth={4.5} />
      ))}
      <path d="M0 -32 C12 -30 22 -20 32 -2 C46 24 34 52 0 52 C-34 52 -46 24 -32 -2 C-22 -20 -12 -30 0 -32 Z" fill="#c4803a" />
      <path d="M0 -26 C10 -24 19 -15 28 1 C39 24 28 46 0 46 C-28 46 -39 24 -28 1 C-19 -15 -10 -24 0 -26 Z" {...FINE} stroke="#6e3e16" strokeWidth={2.4} />
      <path d="M-18 -6 C-28 10 -30 28 -20 38 M16 -8 C22 2 28 14 26 26" {...FINE} stroke="#f7c988" strokeOpacity={0.6} strokeWidth={4} />
      <circle cy={8} r={12.5} fill="#e4b468" strokeWidth={1.3} />
      <circle cy={8} r={8.5} fill="#2a160a" strokeWidth={1.2} />
      <path d="M0 0 V16 M-8 8 H8 M-6 2 L6 14 M6 2 L-6 14" stroke="#b98a4a" strokeWidth={1.3} />
      <path d="M-15 36 H15" stroke={INK} strokeWidth={7} />
      <path d="M-14 36 H14" stroke="#7a4a22" strokeWidth={3.6} />
      <path d="M-4 -104 V36 M-1.3 -104 V36 M1.3 -104 V36 M4 -104 V36" stroke="#fff0cc" strokeWidth={0.8} strokeOpacity={0.9} />
    </>
  );
}

/** Cards in hand at the start of a game; they keep a couple back. */
const HAND_SHOWN = 7;
const PIPS = ['#a8322d', '#241a16', '#a8322d', '#241a16', '#a57d3b'];
/** The cards someone has laid in front of them. The last one is still being put down. */
const Laid = ({ n }: { n: number }) =>
  Array.from({ length: n }, (_, i) => (
    <g key={i} transform={`translate(${-44 + i * 14} ${-146 + ((i * 7) % 5)}) rotate(${((i * 37) % 15) - 7})`}>
      <g className="laid-card" strokeWidth={1.2}>
        <rect x={-8} y={-12} width={16} height={24} rx={2} fill="#f0e3c6" />
        <path d="M0 -6 L4.5 0 L0 6 L-4.5 0 Z" fill={PIPS[(i * 3) % 5]} strokeWidth={0.8} />
      </g>
    </g>
  ));

const Coin = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`} strokeWidth={1.2}>
    <circle r={7.5} fill="#d9a93e" />
    <circle r={4.6} fill="none" stroke="#8a6320" strokeWidth={1.2} />
    <path d="M-4.5 -3.5 C-3 -5.5 0 -6 2 -5.6" fill="none" stroke="#fff0b4" strokeWidth={1.6} />
  </g>
);

/** Each kind of guest's own pastime: what's in front of them (`bar`: only there, the side tables have plates), and in the left hand (around 0,0). */
const SOLO: Partial<Record<Look, { table?: ReactNode; bar?: ReactNode; hand?: ReactNode; over?: ReactNode; arm?: string }>> = {
  traveller: {
    arm: 'traces',
    table: (
      <g transform="translate(-4 -132) rotate(-4)">
        <path d="M-50 -30 C-20 -34 20 -27 50 -31 L52 30 C20 26 -16 34 -51 29 Z" fill="#e2cd9c" />
        <path d="M-40 14 C-30 -6 -14 16 -2 -2 S20 -14 34 6" fill="none" stroke="#a33a2c" strokeWidth={2.4} strokeDasharray="4.5 4" />
        <path d="M30 2 l9 9 M39 2 l-9 9" stroke="#a33a2c" strokeWidth={2.6} />
        <path d="M-34 -14 l6 -9 l6 9 M-24 -14 l5 -7 l5 7 M8 18 q6 -6 12 0 t12 0 M12 -20 l3 -5 l3 5 M20 -19 l3 -5 l3 5" fill="none" stroke="#5e4a2a" strokeWidth={1.7} />
        <path d="M-52 -31 C-58 -10 -47 10 -53 30 M52 -32 C58 -10 48 12 54 31" fill="none" stroke="#c4a86c" strokeWidth={7} />
        <path d="M-55 -31 C-61 -10 -50 10 -56 30 M55 -32 C61 -10 51 12 57 31" {...FINE} />
      </g>
    ),
  },
  dwarf: {
    arm: 'munches',
    bar: (
      <g transform="translate(-22 -146)">
        <circle r={24} fill="#8f8b86" />
        <circle r={17} fill="#a8a49d" strokeWidth={1.1} />
        <path d="M-9 -5 L7 4 M-6 7 L9 -7" stroke={INK} strokeWidth={6.5} />
        <path d="M-9 -5 L7 4 M-6 7 L9 -7" stroke="#f1e6d0" strokeWidth={3.4} />
      </g>
    ),
    hand: (
      <g transform="translate(4 -20) rotate(24)">
        <path d="M0 14 V-2" stroke={INK} strokeWidth={9} />
        <path d="M0 14 V-2" stroke="#f1e6d0" strokeWidth={5} />
        <path d="M-5 0 C-16 -8 -15 -28 0 -31 C15 -28 16 -8 5 0 Z" fill="#a35a28" strokeWidth={1.5} />
        <path d="M-8 -12 C-9 -20 -5 -25 0 -26" {...FINE} stroke="#eaa864" strokeWidth={3} />
      </g>
    ),
  },
  wizard: {
    over: (
      <g transform="translate(-47 -122)">
        <circle r={34} fill="#8fe3ff" fillOpacity={0.12} stroke="none" />
        <circle r={22} fill="#8fe3ff" fillOpacity={0.25} stroke="none" />
        <circle r={11} fill="#d6f6ff" stroke="#8fe3ff" strokeWidth={2} />
        {[0, 72, 144, 216, 288].map((a, i) => (
          <path key={a} transform={`rotate(${a}) translate(0 ${i % 2 ? -26 : -19})`} d="M0 -5 L1.4 -1.4 L5 0 L1.4 1.4 L0 5 L-1.4 1.4 L-5 0 L-1.4 -1.4 Z" fill={i % 2 ? '#ffd978' : '#ffffff'} stroke="none" />
        ))}
      </g>
    ),
  },
  rogue: { over: <Coin x={-44} y={-116} /> },
  merchant: {
    arm: 'counts',
    table: (
      <g transform="translate(26 0)">
        {[[-58, -150], [-56, -153], [-54, -155], [-34, -156], [-32, -159], [-10, -152], [-8, -155], [-6, -158], [-4, -160], [14, -148]].map(([x, y]) => (
          <Coin key={`${x},${y}`} x={x} y={y} />
        ))}
      </g>
    ),
    bar: (
      <g transform="translate(26 0)">
        <path d="M-92 -132 C-104 -146 -96 -162 -84 -160 C-72 -164 -64 -148 -74 -134 C-80 -128 -88 -128 -92 -132 Z" fill="#6d4526" />
        <path d="M-90 -154 C-86 -148 -80 -148 -76 -154" {...FINE} stroke="#d9b25c" strokeWidth={2.4} />
      </g>
    ),
  },
};

// ------------------------------------------------------------------ who they are

interface Drawing extends Clothes {
  boots: string;
  /** Which arms swing when walking (both, if not said), and how much further out than usual. */
  swings?: 'both' | 'left' | 'none';
  out?: number;
  /** Under the rest; left off when they sit down. */
  behind?: ReactNode;
  body: ReactNode;
  /** On their back, over the cloak and under the head. Left off when they have it in their hands. */
  pack?: ReactNode;
  head?: ReactNode;
}

const HAT = 'M-66 -8 C-68 -44 -34 -70 2 -69 C40 -70 69 -40 67 -4 C67 34 36 58 0 57 C-36 59 -65 30 -66 -8 Z';
const HOOD = 'M-44 -4 C-47 -42 -22 -57 0 -60 C22 -57 47 -42 44 -4 C42 26 20 46 4 74 C-16 48 -42 26 -44 -4 Z';
const WIDE = 'M-102 8 C-104 -34 -58 -50 0 -50 C58 -50 104 -34 102 8 C100 52 50 66 0 66 C-50 66 -100 52 -102 8 Z';
const BUN = 'M-39 -8 C-40 -36 -20 -47 0 -46 C20 -47 40 -36 39 -8 C38 16 22 32 0 32 C-22 32 -38 16 -39 -8 Z';
/** A plait worn round the head like a crown. */
const CROWN = Array.from({ length: 17 }, (_, i) => (i * 360) / 17);

const PEOPLE: Record<Look, Drawing> = {
  barmaid: {
    boots: '#4a2c1a',
    hand: '#eebd98',
    sleeve: '#efe3cb',
    cuff: '#fff6e2',
    swings: 'none',
    body: (
      <>
        {/* sleeves, puffed at the shoulder and gathered above the wrist */}
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1)`}>
            <path d="M82 0 C92 -50 74 -88 52 -96 L34 -78 C46 -60 48 -40 46 -10 Z" fill="#efe3cb" />
            <path d="M60 -28 C66 -44 66 -60 58 -76 M76 -22 C80 -44 74 -66 64 -82" {...FINE} strokeOpacity={0.45} />
            <path d="M70 -26 C74 -44 70 -60 62 -74" {...FINE} stroke="#fffaf0" strokeOpacity={0.8} strokeWidth={5} />
            <path d="M36 -80 L55 -97" stroke={INK} strokeWidth={12} />
            <path d="M37 -81 L54 -96" stroke="#fff6e2" strokeWidth={8} />
          </g>
        ))}
        {/* skirt, apron strings and bow */}
        <path d="M-78 30 C-98 84 -52 114 -26 106 C-14 116 12 116 24 107 C52 114 98 84 78 30 Z" fill="#3f5a3a" />
        <path d="M-56 48 C-70 72 -62 94 -50 106 C-48 86 -48 66 -56 48 Z M-16 58 C-24 80 -20 96 -14 109 C-8 94 -8 76 -16 58 Z M22 58 C16 78 16 94 20 107 C30 94 32 78 22 58 Z M58 48 C50 66 48 86 50 106 C64 94 72 72 58 48 Z" fill={DIM} stroke="none" />
        <path d="M-66 54 C-74 72 -70 84 -62 92 M-36 60 C-38 80 -36 94 -32 102 M4 62 C2 80 2 96 4 107 M42 58 C40 78 38 92 38 104" {...FINE} stroke={LIT} strokeWidth={5} />
        <path d="M-56 48 C-48 66 -48 86 -50 104 M-16 58 C-8 76 -8 94 -14 108 M22 58 C16 78 16 94 20 106 M58 48 C50 66 48 86 50 104" {...FINE} strokeOpacity={0.5} />
        <path d={SHOULDERS} fill="#efe3cb" />
        <path d="M-84 -10 C-74 4 -80 20 -68 38 M-68 -26 C-58 -6 -64 16 -54 42 M84 -10 C74 4 80 20 68 38 M68 -26 C58 -6 64 16 54 42" {...FINE} strokeOpacity={0.45} />
        <path d="M-78 -16 C-68 0 -73 18 -61 38 M76 -16 C68 0 72 18 61 38" {...FINE} stroke="#fffaf0" strokeOpacity={0.75} strokeWidth={5} />
        {/* bodice, laced down the back */}
        <path d="M-44 -40 C-50 0 -46 40 -38 54 C-12 60 12 60 38 54 C46 40 50 0 44 -40 C20 -46 -20 -46 -44 -40 Z" fill="#8a3a2b" />
        <path d="M-34 -42 C-38 0 -34 36 -28 55 M34 -42 C38 0 34 36 28 55" {...FINE} stroke="#c98a4b" strokeWidth={2.6} />
        <path d="M-8 30 L8 38 M8 30 L-8 38 M-8 40 L8 48 M8 40 L-8 48" {...FINE} stroke="#f1dfb8" strokeWidth={2.2} />
        <path d={SHOULDERS} fill={SHADE} />
        <path d="M-6 60 C-14 76 -20 92 -16 104 L-7 98 C-6 84 -2 72 2 62 Z M6 60 C14 76 18 90 24 102 L13 104 C10 88 4 74 -1 62 Z" fill="#fff6e2" strokeWidth={1.44} />
        <path d="M-4 58 C-20 44 -40 50 -41 62 C-40 74 -18 74 -4 63 Z M4 58 C20 44 40 50 41 62 C40 74 18 74 4 63 Z" fill="#fff6e2" strokeWidth={1.44} />
        <path d="M-10 60 C-20 56 -28 58 -34 62 M10 60 C20 56 28 58 34 62" {...FINE} strokeOpacity={0.5} />
        <circle cy={60} r={6.5} fill="#f1e4c8" strokeWidth={1.4} />
        {/* thumbs over the rim; the fingers are under the tray */}
        <Hand fill="#eebd98" x={-50} y={-93} turn={24} />
        <g transform="scale(-1 1)"><Hand fill="#eebd98" x={-50} y={-93} turn={24} /></g>
        <g transform={`translate(0 ${-TRAY.ahead})`}>
          <circle r={56} fill={WOOD_DARK} />
          <path d="M-46 -26 A53 53 0 0 1 6 -52" {...FINE} stroke="#c49a62" strokeOpacity={0.7} strokeWidth={3} />
          <circle r={47} fill={WOOD_LIGHT} strokeWidth={1.32} />
          <path d="M-44 -16 H44 M-45 14 H45" strokeOpacity={0.6} strokeWidth={1.4} />
          <path d="M-34 -28 C-14 -24 10 -32 32 -28 M-38 -4 C-16 2 8 -8 36 -2 M-30 5 C-10 8 10 2 28 6 M-32 26 C-10 32 12 22 30 28" {...FINE} stroke={WOOD_DARK} strokeWidth={1.3} />
          <circle r={56} fill={SHADE} stroke="none" />
        </g>
        {/* copper hair, plaited round her head, and a ribbon */}
        <path d="M-7 26 C-16 38 -24 46 -20 58 L-10 52 C-8 44 -2 36 2 28 Z M5 26 C14 38 20 44 22 54 L11 54 C8 46 2 38 -2 28 Z" fill="#fff6e2" strokeWidth={1.3} />
        <path d={BUN} fill="#a4512a" />
        <path d="M0 -44 C-3 -30 -3 -18 0 -8 M-6 -30 C-14 -22 -16 -10 -8 0 M6 -30 C14 -22 16 -10 8 0 M-3 -18 C-7 -10 -6 -4 -2 2 M3 -18 C7 -10 6 -4 2 2" {...FINE} stroke="#5e2a12" strokeWidth={1.6} />
        <path d="M-12 -22 C-17 -14 -16 -6 -11 1 M12 -20 C16 -12 15 -6 12 0" {...FINE} stroke="#e39a5c" strokeOpacity={0.7} strokeWidth={3} />
        {CROWN.map((a) => (
          <g key={a} transform={`translate(0 -7) rotate(${a}) translate(0 -29)`}>
            <path d="M-8 5 C-8 -6 0 -11 8 -6 C9 3 3 9 -8 5 Z" fill="#bd6733" strokeWidth={1.3} />
            <path d="M-4 1 C-2 -4 1 -6 4 -5" {...FINE} stroke="#eda868" strokeOpacity={0.8} strokeWidth={2} />
          </g>
        ))}
        <path d={BUN} fill={SHADE} stroke="none" />
      </>
    ),
  },
  traveller: {
    boots: '#3a2616',
    hand: 'var(--w7, #c78d60)',
    sleeve: 'var(--w2, #56503a)',
    cuff: '#6d4526',
    body: (
      <>
        <Cloak color="var(--w0, #4d6338)" trim="var(--w1, #7d8a4c)" />
        {/* a blanket rolled up on their back, and its straps */}
        <path d="M-46 -38 C-50 0 -44 40 -36 72 M46 -38 C50 0 44 40 36 72" stroke={INK} strokeWidth={11} fill="none" />
        <path d="M-46 -38 C-50 0 -44 40 -36 72 M46 -38 C50 0 44 40 36 72" stroke="#6d4526" strokeWidth={7} fill="none" />
        <path d="M-66 62 C-70 72 -70 84 -64 92 C-24 100 24 100 64 92 C70 84 70 72 66 62 C24 70 -24 70 -66 62 Z" fill="var(--w8, #a5794a)" />
        <path d="M-66 74 C-24 82 24 82 67 74 M-65 84 C-24 92 24 92 66 84" {...FINE} stroke="var(--w9, #7a3427)" strokeWidth={3} />
        <path d="M-58 68 C-24 74 14 75 48 70" {...FINE} stroke="#ffe9c2" strokeOpacity={0.45} strokeWidth={4} />
        <path d="M-38 66 L-38 97 M38 66 L38 97" stroke={INK} strokeWidth={11} />
        <path d="M-38 67 L-38 96 M38 67 L38 96" stroke="#6d4526" strokeWidth={7} />
        {dots([[-38, 80], [38, 80]], 4.2, '#d8a94a')}
        <path d={HAT} fill="var(--w3, #74492a)" />
        <path d="M-59 -8 C-60 -40 -32 -62 2 -61 C36 -62 61 -36 60 -4 C60 28 32 50 0 49 C-32 51 -58 26 -59 -8 Z" {...FINE} stroke="#c49a62" strokeOpacity={0.7} strokeDasharray="5 6" />
        <path d="M-54 -28 C-46 -46 -26 -56 -6 -57 M46 24 C36 36 22 42 8 43" {...FINE} stroke="#d09c66" strokeOpacity={0.6} strokeWidth={5} />
        <path d="M-60 6 C-52 2 -48 8 -42 14 M50 -36 C46 -30 44 -24 44 -18 M-14 52 C-12 44 -14 40 -18 36" {...FINE} strokeOpacity={0.5} />
        <ellipse cx={3} cy={-1} rx={43} ry={41} fill={DIM} stroke="none" />
        <ellipse cy={-5} rx={39} ry={37} fill="var(--w4, #7d5231)" />
        <ellipse cy={-5} rx={36.5} ry={34.5} fill="none" stroke="var(--w6, #a33a2c)" strokeWidth={6.5} />
        <ellipse cy={-5} rx={32.5} ry={30.5} fill="var(--w5, #8b6039)" strokeWidth={1.3} />
        {/* a dent along the top, deepest at the front */}
        <path d="M-10 -34 C-5 -24 -6 -4 1 14 C10 -2 7 -24 12 -34 Z" fill={DIM} stroke="none" />
        <path d="M-10 -34 C-5 -24 -6 -4 1 14" {...FINE} strokeOpacity={0.7} />
        <path d="M-21 -20 C-24 -8 -21 6 -14 14 M17 -18 C20 -8 19 4 14 12" {...FINE} stroke="#d3a26a" strokeOpacity={0.6} strokeWidth={5} />
        <Feather x={31} y={10} turn={140} color="#e2dac7" />
        <circle cx={33} cy={12} r={5.4} fill="#d8a94a" strokeWidth={1.3} />
        <path d={HAT} fill={SHADE} stroke="none" />
      </>
    ),
  },
  dwarf: {
    boots: '#2f2016',
    hand: 'var(--w6, #d6946c)',
    sleeve: 'var(--w8, #6b4a33)',
    cuff: '#8f949b',
    out: 9,
    body: (
      <>
        <path d={WIDE} fill="var(--w0, #64432c)" />
        <path d="M-90 -18 C-80 -2 -84 18 -72 40 M90 -18 C80 -2 84 18 72 40" {...FINE} strokeOpacity={0.5} />
        {/* a sheepskin over leather */}
        <path d="M-68 -32 C-74 -22 -64 -14 -70 -4 C-76 6 -64 12 -70 24 C-74 36 -60 40 -58 50 C-48 62 -38 52 -28 60 C-18 70 -8 58 0 64 C10 70 18 58 28 61 C40 62 46 52 58 50 C62 40 74 36 70 24 C64 12 76 6 70 -4 C64 -14 74 -22 68 -32 C30 -46 -30 -46 -68 -32 Z" fill="var(--w1, #cdb791)" strokeWidth={1.6} />
        <path d="M-56 -20 q5 5 0 11 M-58 6 q6 4 2 11 M-50 30 q6 2 5 9 M-30 42 q6 0 7 7 M-6 44 q6 1 6 8 M20 43 q6 0 5 8 M44 30 q5 2 3 9 M52 6 q6 3 2 10 M52 -20 q5 4 1 10 M-40 14 q6 3 3 9 M36 16 q6 3 3 8" {...FINE} stroke="var(--w9, #7d6644)" strokeWidth={1.8} />
        <path d="M-62 -24 C-66 -8 -62 10 -60 24 M-44 48 C-34 50 -30 54 -20 54" {...FINE} stroke="#fff4d8" strokeOpacity={0.5} strokeWidth={5} />
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1)`}>
            <path d="M66 -36 C90 -36 106 -16 102 8 C100 26 92 38 82 42 C86 16 82 -12 66 -36 Z" fill="var(--w7, #7a5236)" />
            <path d="M74 -28 C86 -10 90 12 86 34" {...FINE} stroke="#d9b17a" strokeOpacity={0.55} strokeWidth={3} />
            {dots([[84, -22], [94, -6], [95, 12], [90, 28]], 3.2, '#c9ccd0')}
          </g>
        ))}
        <path d={WIDE} fill={SHADE} />
        {/* the beard, combed out in front into two braids */}
        <path d="M-34 -28 C-42 -56 -32 -84 -22 -92 C-14 -88 -6 -90 0 -86 C6 -90 14 -88 22 -92 C32 -84 42 -56 34 -28 Z" fill="var(--w2, #c4592a)" />
        <path d="M-24 -32 C-30 -54 -24 -74 -20 -86 M-12 -36 C-16 -56 -10 -72 -8 -86 M0 -38 V-84 M12 -36 C16 -56 10 -72 8 -86 M24 -32 C30 -54 24 -74 20 -86" {...FINE} stroke="var(--w4, #6e2a0e)" strokeWidth={1.7} />
        <path d="M-29 -44 C-32 -60 -27 -74 -23 -82 M-5 -46 C-7 -60 -5 -72 -4 -80 M18 -44 C22 -58 18 -70 15 -80" {...FINE} stroke="var(--w5, #f2a060)" strokeOpacity={0.75} strokeWidth={3} />
        {[-15, 15].map((x) => (
          <g key={x} transform={`translate(${x} -90)`}>
            <path d="M-8 2 C-12 -10 -6 -22 0 -30 C6 -22 12 -10 8 2 Z" fill="var(--w2, #c4592a)" />
            <path d="M-7 -4 L0 -9 L8 -4 M-7 -12 L0 -17 L7 -12" {...FINE} strokeWidth={1.6} />
            <path d="M-9 1 H9" stroke={INK} strokeWidth={9} />
            <path d="M-8 1 H8" stroke="#ecc878" strokeWidth={5.5} />
          </g>
        ))}
        <path d="M-26 -38 C-20 -52 -6 -52 0 -46 C6 -52 20 -52 26 -38 C14 -42 6 -40 0 -36 C-6 -40 -14 -42 -26 -38 Z" fill="var(--w3, #d96f38)" strokeWidth={1.4} />
        <path d="M-9 -42 C-8 -54 8 -54 9 -42 Z" fill="var(--w6, #d6946c)" strokeWidth={1.44} />
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1)`}>
            <path d="M36 -10 C62 -14 78 -34 76 -64 C62 -46 46 -36 30 -30 Z" fill="#eadfc3" />
            <path d="M46 -14 C48 -20 46 -26 42 -34 M57 -19 C58 -26 56 -32 52 -40 M66 -28 C66 -34 65 -40 62 -47" {...FINE} strokeOpacity={0.5} />
            <path d="M44 -28 C56 -34 66 -44 72 -54" {...FINE} stroke="#fffdf2" strokeWidth={3} />
          </g>
        ))}
        <circle cy={-6} r={41} fill="#8f949b" />
        <path d="M-28 -28 C-14 -20 -14 8 -28 18 M28 -28 C14 -20 14 8 28 18" {...FINE} strokeOpacity={0.45} />
        <circle cy={-6} r={36} fill="none" stroke="#6d7279" strokeWidth={7} />
        <circle cy={-6} r={32} fill="none" strokeWidth={1.2} />
        <path d="M0 -47 V35 M-41 -6 H41" stroke={INK} strokeWidth={14} />
        <path d="M0 -46 V34 M-40 -6 H40" stroke="#c39a4e" strokeWidth={9} />
        <path d="M-2.5 -44 V32 M-38 -8.5 H38" stroke="#f3d894" strokeWidth={2} strokeOpacity={0.8} />
        {dots([[0, -38], [0, -22], [0, 10], [0, 26], [-32, -6], [-16, -6], [16, -6], [32, -6], [-25, -31], [25, -31], [-25, 19], [25, 19]], 3, '#e8d09a')}
        <circle cy={-6} r={11} fill="#c39a4e" />
        <circle cy={-6} r={6} fill="#a33a2c" strokeWidth={1.2} />
        <path d="M-30 -20 C-27 -30 -20 -37 -11 -40" {...FINE} stroke="#fbfdff" strokeOpacity={0.8} strokeWidth={5} />
        <circle cy={-6} r={41} fill={SHADE} />
      </>
    ),
  },
  wizard: {
    boots: '#2b2036',
    hand: 'var(--w6, #ecc4a2)',
    sleeve: 'var(--w0, #4b3a78)',
    cuff: 'var(--w3, #c79a4b)',
    swings: 'left',
    behind: (
      <>
        {/* a staff with a crystal held in its roots */}
        <path d="M95 -112 C90 -70 96 -30 86 14 C84 34 88 50 84 66" stroke={INK} strokeWidth={14} fill="none" />
        <path d="M95 -112 C90 -70 96 -30 86 14 C84 34 88 50 84 66" stroke="#8a6239" strokeWidth={9} fill="none" />
        <path d="M91 -100 C88 -70 93 -40 86 -8" {...FINE} stroke="#d2a468" strokeWidth={2.6} />
        <circle cx={94} cy={-132} r={30} fill="#8fe3ff" fillOpacity={0.14} stroke="none" />
        <circle cx={94} cy={-132} r={21} fill="#8fe3ff" fillOpacity={0.24} stroke="none" />
        <path d="M94 -153 L106 -134 L94 -112 L82 -134 Z" fill="#8fe3ff" strokeWidth={1.56} />
        <path d="M94 -153 L98 -134 L94 -112 M82 -134 L98 -134 L106 -134" {...FINE} strokeWidth={1} />
        <path d="M86 -134 L93 -147" {...FINE} stroke="#ffffff" strokeWidth={2.6} />
        <path d="M95 -104 C78 -108 74 -124 82 -138 M95 -104 C112 -108 116 -124 106 -138" stroke={INK} strokeWidth={9} fill="none" />
        <path d="M95 -104 C78 -108 74 -124 82 -138 M95 -104 C112 -108 116 -124 106 -138" stroke="#8a6239" strokeWidth={5} fill="none" />
        <path d="M72 14 C82 -8 88 -24 88 -34" stroke={INK} strokeWidth={33} fill="none" />
        <path d="M72 14 C82 -8 88 -24 88 -34" stroke="var(--w0, #4b3a78)" strokeWidth={29} fill="none" />
        <Hand fill="var(--w6, #ecc4a2)" x={90} y={-46} />
      </>
    ),
    body: (
      <>
        <Cloak color="var(--w0, #4b3a78)" trim="var(--w3, #c79a4b)" />
        {/* the beard */}
        <path d="M-26 -40 C-32 -62 -20 -72 -16 -84 C-10 -82 -8 -92 -1 -98 C4 -90 10 -86 14 -82 C20 -70 32 -62 26 -40 Z" fill="#d9d6d2" strokeWidth={1.56} />
        <path d="M-16 -48 C-20 -62 -12 -72 -10 -82 M-6 -50 C-8 -66 -2 -78 -1 -90 M6 -50 C8 -64 4 -74 4 -84 M16 -48 C20 -60 12 -70 12 -78" {...FINE} stroke="#837d78" strokeWidth={1.6} />
        <path d={HAT} fill="var(--w1, #3c2d66)" transform="scale(0.92 0.95)" />
        <path d="M-55 -8 C-56 -38 -30 -57 2 -57 C34 -58 56 -34 55 -4 C55 26 30 45 0 45 C-30 46 -54 24 -55 -8 Z" {...FINE} stroke="var(--w3, #c79a4b)" strokeWidth={3} />
        <path d="M-48 -26 C-40 -42 -22 -50 -6 -51 M42 24 C32 34 18 39 6 39" {...FINE} stroke="var(--w4, #a893e0)" strokeOpacity={0.55} strokeWidth={5} />
        {([[-44, 18, 1], [43, -34, 1], [-37, -36, 0.75], [48, 8, 0.7], [-20, 40, 0.65]] as const).map(([x, y, s]) => (
          <path key={x} transform={`translate(${x} ${y}) scale(${s})`} d="M0 -9 L2.4 -2.4 L9 0 L2.4 2.4 L0 9 L-2.4 2.4 L-9 0 L-2.4 -2.4 Z" fill="#ffd978" stroke="none" />
        ))}
        {/* the tall part has sagged over backwards */}
        <path d="M-35 -10 C-32 -42 32 -42 36 -10 C40 12 36 26 28 40 C32 52 28 62 34 74 C36 84 30 94 22 96 C12 90 14 78 6 66 C-4 48 -32 26 -35 -10 Z" fill="var(--w2, #57458f)" />
        <path d="M-24 14 C-12 32 2 48 9 66 C15 78 14 88 22 94 C8 88 6 74 0 64 C-10 48 -22 32 -24 14 Z" fill={DIM} stroke="none" />
        <path d="M2 44 C12 46 22 44 30 38 M10 64 C18 66 26 64 31 60 M14 78 C20 80 28 78 34 74" {...FINE} strokeOpacity={0.6} />
        <path d="M18 8 C24 20 22 30 18 38 M22 52 C22 60 24 66 27 72" {...FINE} stroke="var(--w5, #b7a4ee)" strokeOpacity={0.6} strokeWidth={5} />
        <path d="M-35 -10 C-32 -42 32 -42 36 -10 C36 0 33 6 28 11 C30 -10 20 -22 0 -23 C-20 -22 -30 -10 -27 11 C-32 4 -35 -2 -35 -10 Z" fill="var(--w3, #c79a4b)" strokeWidth={1.5} />
        <path d="M-29 -12 C-24 -32 -10 -34 2 -34" {...FINE} stroke="#ffe9ae" strokeOpacity={0.8} strokeWidth={3} />
        <path d="M-7 -39 h14 v11 h-14 Z" fill="#8fe3ff" strokeWidth={1.4} />
        {/* a patch */}
        <path d="M4 14 L20 10 L24 26 L8 30 Z" fill="var(--w7, #7a4a63)" strokeWidth={1.2} />
        <path d="M4 14 L20 10 L24 26 L8 30 Z" {...FINE} stroke="#e8cda0" strokeWidth={1.4} strokeDasharray="2.5 4" />
        <path d={HAT} fill={SHADE} stroke="none" transform="scale(0.92 0.95)" />
      </>
    ),
  },
  rogue: {
    boots: '#1f1a18',
    hand: 'var(--w5, #7a4f35)',
    sleeve: 'var(--w4, #3b2a2a)',
    cuff: '#221815',
    body: (
      <>
        <Cloak color="var(--w0, #5a2b2b)" d={RAGGED} />
        {/* two daggers crossed on their back */}
        {[-1, 1].map((side) => (
          <g key={side} transform={`translate(${side * 2} 66) rotate(${side * 52})`}>
            <path d="M-6 -30 H6 L5 24 L0 34 L-5 24 Z" fill="#33241c" />
            <path d="M-3 -24 V22" {...FINE} stroke="#8d6d50" strokeWidth={2} />
            <path d="M-13 -31 H13" stroke={INK} strokeWidth={8} />
            <path d="M-12 -31 H12" stroke="#a9adb3" strokeWidth={4.5} />
            <path d="M0 -34 V-50" stroke={INK} strokeWidth={10} />
            <path d="M0 -35 V-49" stroke="#6d4526" strokeWidth={6.5} />
            <path d="M-3 -38 H3 M-3 -43 H3" strokeWidth={1.2} />
            <circle cy={-54} r={5.2} fill="#a9adb3" strokeWidth={1.3} />
          </g>
        ))}
        {/* a cowl round the shoulders, under the hood */}
        <path d="M-66 -34 C-80 -2 -52 34 -18 46 C-6 52 8 52 20 46 C54 34 80 -2 66 -34 C36 -48 -36 -48 -66 -34 Z" fill="var(--w1, #6a3331)" />
        <path d="M-58 -26 C-62 2 -40 28 -16 38 M58 -26 C62 2 42 26 22 38 M-48 -34 C-50 -12 -44 4 -34 16 M48 -34 C50 -12 46 4 38 14" {...FINE} strokeOpacity={0.5} />
        <path d="M-64 -18 C-62 6 -44 26 -24 36" {...FINE} stroke={LIT} strokeWidth={5} />
        <path d={HOOD} fill="var(--w2, #743b39)" />
        <path d="M-32 -30 C-18 -54 18 -54 32 -30 C20 -20 -20 -20 -32 -30 Z" fill="#160d0a" strokeWidth={1.44} />
        <path d="M-32 -30 C-20 -20 20 -20 32 -30 C24 -12 -24 -12 -32 -30 Z" fill="var(--w3, #8c4a46)" strokeWidth={1.3} />
        <path d="M-34 -14 C-32 10 -16 26 -4 52 C-10 24 -20 8 -34 -14 Z M34 -14 C24 8 14 26 8 52 C22 28 34 10 34 -14 Z" fill={DIM} stroke="none" />
        <path d="M1 -17 C4 8 4 34 3 64 M-34 -14 C-20 8 -10 24 -4 50 M34 -14 C24 8 14 24 8 50" {...FINE} strokeOpacity={0.55} />
        <path d="M-20 -12 C-14 4 -8 16 -4 28 M16 -12 C16 4 12 16 9 26 M-39 -10 C-38 6 -30 18 -24 26" {...FINE} stroke="#ffd9c0" strokeOpacity={0.3} strokeWidth={5} />
        <path d={HOOD} fill={SHADE} />
      </>
    ),
  },
  bartender: {
    boots: '#2a1d14',
    hand: '#dfa77b',
    sleeve: '#e9dfca',
    cuff: '#f6efe0',
    bare: true,
    swings: 'none',
    body: (
      <>
        <path d="M-62 -34 C-44 -58 44 -58 62 -34 C54 -10 -54 -10 -62 -34 Z" fill="#6d4526" />
        <path d="M-52 -40 C-36 -52 36 -52 52 -40" {...FINE} stroke="#b58a55" strokeDasharray="4 5" />
        <path d="M-100 6 C-104 -32 -58 -48 0 -48 C58 -48 104 -32 100 6 C98 48 50 62 0 62 C-50 62 -98 48 -100 6 Z" fill="#e9dfca" />
        <Creases lit="#fffaf0" />
        <path d="M-90 0 C-88 18 -82 32 -72 42 M92 2 C88 20 84 32 74 42 M-28 24 C-34 36 -34 48 -30 56 M30 24 C36 36 36 48 32 56" {...FINE} strokeOpacity={0.35} />
        <path d="M-50 -46 C-46 -10 -20 20 0 44 C20 20 46 -10 50 -46 M0 44 V60" fill="none" stroke={INK} strokeWidth={14} />
        <path d="M-50 -45 C-46 -10 -20 20 0 44 C20 20 46 -10 50 -45 M0 44 V58" fill="none" stroke="#6d4526" strokeWidth={10} />
        <path d="M-46 -42 C-42 -10 -18 16 -1 37 M46 -42 C42 -10 18 16 1 37" {...FINE} stroke="#c49a62" strokeDasharray="4 5" />
        <path d="M-9 34 L0 28 L9 34 L6 48 L0 52 L-6 48 Z" fill="#7c5129" />
        <circle cy={40} r={4.4} fill="#d8a94a" strokeWidth={1.2} />
        {/* a towel over the shoulder */}
        <path d="M-84 -38 C-68 -48 -52 -46 -47 -37 L-42 50 C-50 62 -72 60 -82 52 Z" fill="#f6efe0" strokeWidth={1.56} />
        <path d="M-74 -40 C-70 -10 -72 20 -70 54 M-58 -42 C-56 -8 -58 24 -54 56" {...FINE} strokeOpacity={0.35} />
        <path d="M-82 26 L-43 26 M-82 36 L-43 36" stroke="#a33a2c" strokeWidth={4} />
        <path d="M-78 55 v7 M-70 57 v7 M-62 58 v7 M-54 57 v7 M-47 54 v7" {...FINE} />
        <path d="M-100 6 C-104 -32 -58 -48 0 -48 C58 -48 104 -32 100 6 C98 48 50 62 0 62 C-50 62 -98 48 -100 6 Z" fill={SHADE} />
        {/* nose, a fine moustache, ears, and what's left of the hair */}
        <path d="M-7 -40 C-8 -56 8 -56 7 -40 Z" fill="#dfa77b" strokeWidth={1.4} />
        <path d="M0 -42 C-10 -56 -26 -54 -34 -46 C-40 -42 -46 -46 -46 -53 C-52 -44 -44 -34 -34 -36 C-22 -36 -12 -34 0 -36 C12 -34 22 -36 34 -36 C44 -34 52 -44 46 -53 C46 -46 40 -42 34 -46 C26 -54 10 -56 0 -42 Z" fill="#5a3218" strokeWidth={1.56} />
        <path d="M-8 -43 C-16 -48 -24 -47 -32 -41 M8 -43 C16 -48 24 -47 32 -41" {...FINE} stroke="#a9713f" strokeWidth={2.2} />
        <path d="M-36 -12 C-46 -18 -49 -6 -44 2 C-40 6 -36 2 -35 -2 Z M36 -12 C46 -18 49 -6 44 2 C40 6 36 2 35 -2 Z" fill="#cf9268" strokeWidth={1.4} />
        <circle cy={-6} r={38} fill="#5a3218" />
        <path d="M-36 -2 C-30 8 -28 14 -20 24 M-30 12 C-24 18 -18 24 -10 30 M36 -2 C30 8 28 14 20 24 M30 12 C24 18 18 24 10 30 M-3 22 L-2 31 M5 22 L4 31" {...FINE} stroke="#9a6236" strokeWidth={2} />
        <path d="M-31 -20 C-26 -48 26 -48 31 -20 C36 4 22 22 0 22 C-22 22 -36 4 -31 -20 Z" fill="#dfa77b" strokeWidth={1.2} />
        <path d="M-20 -38 C-8 -33 8 -33 20 -38 M-16 -32 C-6 -28 6 -28 14 -32" {...FINE} strokeOpacity={0.3} />
        <path d="M-22 -16 C-20 -26 -12 -30 -4 -30" fill="none" stroke="#fff3dc" strokeWidth={6} strokeOpacity={0.75} />
        <circle cy={-6} r={38} fill={SHADE} stroke="none" />
      </>
    ),
  },
  bard: {
    boots: '#4a2230',
    hand: 'var(--w5, #a56c43)',
    sleeve: 'var(--w1, #d9a441)',
    cuff: '#f0e6cf',
    body: (
      <>
        {/* a striped doublet, with half a cape thrown over one shoulder */}
        <path d={SHOULDERS} fill="var(--w1, #d9a441)" />
        <path d="M30 -42 C44 -14 44 24 34 54 M54 -36 C68 -12 68 20 56 47 M76 -26 C88 -8 88 16 76 36" fill="none" stroke="var(--w2, #a8322d)" strokeWidth={7} />
        <path d="M42 -40 C56 -12 56 22 46 51 M66 -31 C79 -10 79 18 67 42" {...FINE} stroke="#fff0c0" strokeOpacity={0.5} strokeWidth={3} />
        <path d="M-94 4 C-98 -30 -54 -46 -6 -46 C16 -44 34 -34 36 -14 C40 34 34 78 14 112 C0 104 -12 118 -26 110 C-38 104 -48 114 -58 102 C-82 88 -96 48 -94 4 Z" fill="var(--w0, #23656b)" />
        <path d="M-75 2 C-86 40 -76 74 -60 98 C-60 70 -62 38 -75 2 Z M-36 22 C-46 54 -40 84 -30 107 C-24 82 -26 50 -36 22 Z M8 16 C0 50 2 84 8 106 C20 82 20 46 8 16 Z" fill={DIM} stroke="none" />
        <path d="M-75 0 C-62 38 -60 68 -60 96 M-36 22 C-26 50 -24 80 -30 105 M8 16 C0 48 2 80 8 104 M-84 -12 C-72 -5 -62 -10 -52 -25" {...FINE} strokeOpacity={0.5} />
        <path d="M-56 24 C-50 50 -48 74 -47 96 M-14 40 C-18 66 -16 86 -14 102" {...FINE} stroke="#b4f0ee" strokeOpacity={0.3} strokeWidth={5} />
        <path d="M33 -30 C40 20 34 74 13 107" {...FINE} stroke="#ecc878" strokeWidth={4} />
        <path d="M-94 4 C-98 -30 -54 -46 0 -46 C54 -46 98 -30 94 4 C92 44 60 54 36 54 C32 78 26 96 14 112 C0 104 -12 118 -26 110 C-38 104 -48 114 -58 102 C-82 88 -96 48 -94 4 Z" fill={SHADE} stroke="none" />
      </>
    ),
    pack: <g transform="translate(4 44) rotate(40)"><Lute /></g>,
    head: (
      <>
        {/* dark curls under a velvet cap */}
        {([[-36, 8], [-30, 21], [-18, 30], [-4, 34], [10, 32], [24, 25], [34, 13], [-40, -6], [39, -2], [-36, -20], [35, -18]] as const).map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y}) rotate(${i * 50})`}>
            <circle r={9} fill="var(--w3, #2f1c14)" strokeWidth={1.4} />
            <path d="M-4 2 C-4 -5 4 -5 4 1 C3 4 0 4 0 1" {...FINE} stroke="var(--w4, #8a5a3c)" strokeWidth={1.6} />
          </g>
        ))}
        <path d="M-41 -12 C-44 -40 -20 -54 2 -52 C28 -54 46 -36 42 -10 C46 12 24 28 0 26 C-26 28 -44 10 -41 -12 Z" fill="var(--w2, #a8322d)" />
        <path d="M-8 -14 C-22 -22 -32 -16 -39 -6 M-6 -20 C-14 -34 -10 -44 -4 -51 M4 -18 C16 -26 26 -30 34 -34 M6 -8 C16 0 24 8 28 18 M-4 -6 C-8 8 -10 16 -14 24" {...FINE} strokeOpacity={0.5} />
        <path d="M-32 -20 C-28 -34 -18 -42 -8 -44 M12 8 C16 12 18 16 18 20 M-26 2 C-22 10 -18 14 -14 16" {...FINE} stroke="#ff9f86" strokeOpacity={0.5} strokeWidth={5} />
        <circle cy={-13} r={4.6} fill="var(--w6, #7a201d)" strokeWidth={1.3} />
        <Feather x={24} y={-30} turn={122} color="#f3ead6" />
        <circle cx={24} cy={-30} r={6.5} fill="#ecc878" strokeWidth={1.3} />
        <circle cx={24} cy={-30} r={2.6} fill="var(--w0, #23656b)" strokeWidth={0.8} />
        <path d="M-41 -12 C-44 -40 -20 -54 2 -52 C28 -54 46 -36 42 -10 C46 12 24 28 0 26 C-26 28 -44 10 -41 -12 Z" fill={SHADE} />
      </>
    ),
  },
  merchant: {
    boots: '#33202c',
    hand: 'var(--w8, #8c5a3a)',
    sleeve: 'var(--w0, #7a4a63)',
    cuff: 'var(--w2, #d9b25c)',
    body: (
      <>
        <path d="M-74 26 C-94 78 -50 108 -24 101 C-10 110 12 110 26 102 C52 108 94 78 74 26 Z" fill="var(--w1, #5d3349)" />
        <path d="M-54 48 C-66 70 -60 88 -50 101 C-46 82 -46 64 -54 48 Z M-14 56 C-22 76 -18 92 -12 105 C-6 90 -6 72 -14 56 Z M22 56 C16 74 16 90 20 103 C30 90 32 74 22 56 Z M56 48 C48 64 46 82 50 101 C62 88 68 70 56 48 Z" fill={DIM} stroke="none" />
        <path d="M-64 52 C-70 68 -66 80 -59 88 M-34 60 C-36 78 -34 90 -30 98 M40 58 C40 76 38 88 36 98" {...FINE} stroke={LIT} strokeWidth={5} />
        <path d={SHOULDERS} fill="var(--w0, #7a4a63)" />
        <Creases />
        {/* a fringed shawl */}
        <path d="M-70 -14 l-9 7 M-64 0 l-9 8 M-55 14 l-8 9 M-44 27 l-7 10 M-32 39 l-5 11 M-19 50 l-4 12 M-6 60 l-1 12 M6 60 l1 12 M19 50 l4 12 M32 39 l5 11 M44 27 l7 10 M55 14 l8 9 M64 0 l9 8 M70 -14 l9 7" stroke="#e8cf94" strokeWidth={3.4} fill="none" />
        <path d="M-76 -29 C-40 -50 40 -50 76 -29 C68 14 30 42 0 66 C-30 42 -68 14 -76 -29 Z" fill="var(--w2, #d9b25c)" strokeWidth={1.56} />
        <path d="M-62 -20 C-52 12 -22 36 0 53 C22 36 52 12 62 -20" fill="none" stroke="var(--w3, #a8322d)" strokeWidth={5} />
        <path d="M-52 -18 C-42 8 -18 28 0 42 C18 28 42 8 52 -18" {...FINE} stroke="var(--w4, #2f6b62)" strokeWidth={3} strokeDasharray="7 6" />
        {([[-50, 11, 40], [-28, 33, 40], [28, 33, -40], [50, 11, -40]] as const).map(([x, y, a]) => (
          <path key={x} transform={`translate(${x} ${y}) rotate(${a})`} d="M0 -7 L5 0 L0 7 L-5 0 Z" fill="var(--w4, #2f6b62)" strokeWidth={1.1} />
        ))}
        <path d="M-60 -31 C-50 -8 -44 2 -36 8 M62 -30 C54 -10 46 0 38 8 M-20 30 C-10 38 -4 46 0 56" {...FINE} strokeOpacity={0.35} />
        <path d={SHOULDERS} fill={SHADE} />
        <ellipse cx={-38} cy={-6} rx={4} ry={9} fill="#ecc878" strokeWidth={1.3} />
        <ellipse cx={38} cy={-6} rx={4} ry={9} fill="#ecc878" strokeWidth={1.3} />
        {/* black hair with some grey, drawn back into a bun and pinned */}
        <path d={BUN} fill="var(--w5, #33241e)" transform="translate(0 -1) scale(0.96)" />
        <path d="M-4 -44 C-26 -36 -34 -14 -26 6 C-20 18 -10 22 -3 24 M-2 -40 C-18 -28 -22 -8 -15 8 C-11 16 -6 20 -2 24 M4 -44 C26 -36 34 -14 26 6 C20 18 10 22 3 24 M2 -40 C18 -28 22 -8 15 8 C11 16 6 20 2 24 M0 -44 V20" {...FINE} stroke="#0f0806" strokeWidth={1.6} />
        <path d="M-12 -36 C-26 -26 -30 -8 -22 6 M-6 -26 C-12 -14 -12 0 -7 12" {...FINE} stroke="var(--w7, #8d6f5c)" strokeOpacity={0.75} strokeWidth={3} />
        <path d="M10 -40 C24 -30 30 -12 24 4" {...FINE} stroke="#c9c1b8" strokeOpacity={0.7} strokeWidth={3} />
        <circle cx={2} cy={29} r={22} fill={DIM} stroke="none" />
        <circle cy={26} r={20} fill="var(--w6, #3a2922)" />
        <path d="M-17 22 C-10 8 12 8 16 22 C18 36 -2 42 -8 32 C-12 24 2 18 6 26 C6 32 0 32 -1 29 M-14 34 C-6 44 12 42 17 30" {...FINE} stroke="#0f0806" strokeWidth={1.6} />
        <path d="M-12 18 C-6 12 4 11 9 15" {...FINE} stroke="#9a7a66" strokeWidth={3} />
        <circle cy={26} r={20} fill={SHADE} stroke="none" />
        <path d="M-24 10 L27 42" stroke={INK} strokeWidth={7} />
        <path d="M-24 10 L27 42" stroke="#ecc878" strokeWidth={3.6} />
        <circle cx={-26} cy={9} r={6.4} fill="var(--w4, #2f6b62)" strokeWidth={1.4} />
        <circle cx={-28} cy={7} r={1.8} fill="#c4fff0" stroke="none" />
        <path d={BUN} fill={SHADE} stroke="none" transform="translate(0 -1) scale(0.96)" />
      </>
    ),
  },
};

/**
 * What else each kind of guest may be wearing, or who else they may be, as they
 * next come in (`outfit` 1 and up; 0 is as drawn above). Each fills in the
 * colours --w0, --w1 and so on in their drawing, in this order.
 */
const WARDROBE: Partial<Record<Look, string[][]>> = {
  // cloak, hem, sleeve, hat: brim, crown, top, band; skin, blanket, its stripes
  traveller: [
    ['#3b5470', '#7f95a8', '#4a4a52', '#4d4a48', '#575452', '#666260', '#c79a4b', '#eabf9b', '#8f9a86', '#2f4a5a'],
    ['#8a5a2c', '#c9a05c', '#5b4636', '#3d4a35', '#465440', '#54644c', '#d8c7a0', '#7b4e32', '#9a4a3a', '#e0c890'],
    ['#6a5f55', '#a3937f', '#7a3a34', '#8a7450', '#96805a', '#a38d66', '#3b5f86', '#a86f48', '#5f7a6a', '#d9b25c'],
  ],
  // leather, sheepskin, beard: middle, top, lines, shine; skin, shoulders, sleeve, tufts
  dwarf: [
    ['#4a4038', '#8f8478', '#e0d9cc', '#f2ede2', '#8d857a', '#ffffff', '#c98a68', '#5b5550', '#4d5a66', '#574d44'],
    ['#5a3a2c', '#d9cdb4', '#3a2a22', '#4c382e', '#120b08', '#85695a', '#8a5a3e', '#6b3a2e', '#7a3a30', '#8f8068'],
    ['#55502f', '#b99a6a', '#d9a94a', '#eac068', '#8a6320', '#ffe6a0', '#eab795', '#6d6238', '#4a5a38', '#7a5f38'],
  ],
  // cloak, brim, hat, gold, shine: brim, hat; skin, patch
  wizard: [
    ['#7a2f3a', '#5a222e', '#94404a', '#d9b25c', '#e79a9a', '#f0b0ae', '#a8704a', '#3b5470'],
    ['#2f5f5a', '#234844', '#417a72', '#c9ccd0', '#8fd0c4', '#a6e0d6', '#f0cdb0', '#a5794a'],
    ['#5a5b66', '#44454f', '#74757f', '#8fb0d0', '#b9bccb', '#cfd2de', '#7a4d33', '#7a4a63'],
  ],
  // cloak, cowl, hood, its edge, sleeve, skin
  rogue: [
    ['#2f3a4a', '#37465a', '#40526a', '#54687f', '#26262c', '#e6b792'],
    ['#33452f', '#3c5236', '#486241', '#5b7a52', '#3a3226', '#b07850'],
    ['#4a4644', '#565150', '#64605d', '#7a7571', '#4a2a2a', '#5f3c28'],
  ],
  // cape, doublet, cap and stripes, hair, its curls, skin, the cap's button
  bard: [
    ['#7a2f4a', '#b9c4c9', '#2f5a76', '#b5702f', '#f0b56a', '#efc3a0', '#1c3a4e'],
    ['#6d6a2f', '#e0cfa0', '#4f7a3a', '#5a3420', '#a8693c', '#c58a5e', '#2c4a1e'],
    ['#3a3f7a', '#d98a4a', '#6a3a86', '#d9b96a', '#fff0b8', '#dba683', '#40205a'],
  ],
  // dress, skirt, shawl, its stripe, its diamonds, hair, bun, shine, skin
  merchant: [
    ['#3f6660', '#2c4a48', '#d8cbb0', '#3b5f86', '#a33a2c', '#8f4a26', '#9a5430', '#e0935a', '#eec4a2'],
    ['#8a5a34', '#66402a', '#4d6f8a', '#e8d9b0', '#d9b25c', '#a8a29a', '#b5afa7', '#eeeae2', '#c48c64'],
    ['#4a4a6a', '#35344e', '#b5564a', '#f0dcae', '#e0b04a', '#1d1716', '#241d1b', '#6a5a55', '#5f3b28'],
  ],
};
const dressed = (look: Look, outfit: number) => Object.fromEntries((WARDROBE[look]?.[outfit - 1] ?? []).map((c, i) => [`--w${i}`, c]));

/** Someone walking, or sitting down. */
export const Person = memo(function Person({ look, outfit = 0, sitting = false, mug = null, sips = 0, carrying = 0, doing = null, toward = 0, laid = 0, talks = false, music = false, atBar = false }: { look: Look; outfit?: number; sitting?: boolean; mug?: number | null; sips?: number; carrying?: number; doing?: Doing | null; toward?: -1 | 0 | 1; laid?: number; talks?: boolean; music?: boolean; atBar?: boolean }) {
  const arm = useRef<HTMLDivElement>(null);
  const move = (frames: Keyframe[], duration: number) => {
    const a = arm.current?.animate(frames, { duration, easing: 'ease-in-out' });
    return () => a?.cancel();
  };
  useEffect(() => {
    if (!sips) return;
    // up to the mouth, a good swallow, and back down
    const lift = 'rotate(-41deg) scale(1.05)';
    return move([{ transform: 'none' }, { transform: lift, offset: 0.27 }, { transform: lift, offset: 0.68 }, { transform: 'none' }], SIPPING_MS);
  }, [sips]);
  useEffect(() => {
    if (!laid) return;
    // across to the cards in the left hand, and one out in front
    return move([{ transform: 'none' }, { transform: 'translate(-6%, 1%) rotate(-26deg)', offset: 0.35 }, { transform: 'translate(-3%, -7%) rotate(-14deg)', offset: 0.65 }, { transform: 'none' }], LAYING_MS);
  }, [laid]);
  const { boots, swings = 'both', out, behind, body, pack, head, ...clothes } = PEOPLE[look];
  const boot = (x: number) => (
    <>
      <path d={`M${x - 16} 26 C${x - 18} -10 ${x - 14} -30 ${x} -32 C${x + 14} -30 ${x + 18} -10 ${x + 16} 26 Z`} fill={boots} />
      <path d={`M${x - 9} -14 C${x - 5} -22 ${x + 4} -22 ${x + 8} -15`} {...FINE} stroke={LIT} strokeWidth={4} />
    </>
  );
  const tends = look === 'bartender';
  const solo = doing === 'solo' ? SOLO[look] : undefined;
  const plays = doing === 'solo' && look === 'bard';
  const drink = (mug !== null || (tends && carrying > 0)) && <Mug x={MUG.right} y={-MUG.ahead} level={mug ?? 3} turn={MUG.turn} />;
  const left = tends ? ' wipes' : solo?.arm ? ` ${solo.arm}` : talks ? ' talks' : '';
  const state = [doing === 'doze' && 'dozes', doing === 'chat' && toward && (toward > 0 ? 'turns-right' : 'turns-left'), music && doing !== 'doze' && sitting && !plays && 'sways', plays && 'plays'].filter(Boolean).join(' ');
  return (
    <div className={`walker-parts ${state}`} style={dressed(look, outfit)}>
      <Art half={PERSON_ART_HALF}>
        <Shadow rx={128} ry={112} x={14} y={24} />
        {solo?.table}
        {atBar && solo?.bar}
        {doing === 'cards' && <Laid n={laid} />}
        {/* let go of, to play */}
        {plays && drink}
      </Art>
      {!sitting && (
        <>
          {/* each foot takes the arm on the other side along */}
          <Art half={PERSON_ART_HALF} className="foot left">{swings === 'both' && <Swing {...clothes} out={out} />}{boot(-32)}</Art>
          <Art half={PERSON_ART_HALF} className="foot right">{swings !== 'none' && <g transform="scale(-1 1)"><Swing {...clothes} out={out} /></g>}{boot(32)}</Art>
        </>
      )}
      {plays && <Art half={PERSON_ART_HALF}><g transform="translate(16 -76) rotate(-68) scale(0.86)"><Lute /></g></Art>}
      {(sitting || tends) && (
        <>
          <Art half={PERSON_ART_HALF} className={`arm${left}`}>
            <g transform="scale(-1 1)"><Arm {...clothes} held={solo?.hand && <g transform="translate(47 -98)">{solo.hand}</g>} /></g>
            {doing === 'cards' && <g transform="translate(0 -45)"><Fan cards={HAND_SHOWN - laid} /></g>}
            {tends && <path d="M-76 -106 C-66 -126 -34 -128 -24 -110 C-22 -92 -36 -82 -52 -84 C-68 -82 -80 -92 -76 -106 Z" fill="#f6efe0" strokeWidth={1.44} />}
          </Art>
          {solo?.over && <Art half={PERSON_ART_HALF} className={look === 'rogue' ? 'flips' : 'conjures'}>{solo.over}</Art>}
          <div ref={arm} className="arm lifts">
            <Art half={PERSON_ART_HALF} className={plays ? 'strums' : undefined}>{plays ? <Strum {...clothes} /> : <Arm {...clothes} held={drink} />}</Art>
          </div>
        </>
      )}
      <Art half={PERSON_ART_HALF} className="torso">
        {!sitting && behind}
        {body}
        {!plays && pack}
        {head}
        {look === 'barmaid' && TRAY_MUGS.slice(0, carrying).map(({ x, y, turn }) => <Mug key={turn} x={x} y={y - TRAY.ahead} turn={turn} />)}
      </Art>
    </div>
  );
});
