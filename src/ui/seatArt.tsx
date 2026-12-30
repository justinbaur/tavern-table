// Pictures of the players sitting at the table: adventurers for people,
// constructs for AI players, each in their player's colour. Same rules as
// roomArt.tsx (from straight above, face up the screen, centred on 0,0).
// Everyone is in four parts (two arms, body, head) that move by themselves.

import { memo, type ReactNode } from 'react';
import { Art, INK, PERSON_ART_HALF, SHADE } from './roomArt';
import type { Sitter } from './roomRoutes';

const FINE = { fill: 'none', strokeWidth: 1.4 } as const;
/** Player colours are bright, for the mats: cloth in candlelight isn't. */
const DYE = 'rgba(46, 22, 8, 0.34)';
const LIT = 'rgba(255, 240, 208, 0.3)';

const TORSO = 'M-95 4 C-100 -28 -56 -45 0 -45 C56 -45 100 -28 95 4 C92 40 50 58 0 58 C-50 58 -92 40 -95 4 Z';
/** The cloth over someone's shoulders, with folds where it's pulled forward to the arms. */
function Cloth({ color, d = TORSO }: { color: string; d?: string }) {
  return (
    <>
      <path d={d} fill={color} stroke="none" />
      <path d={d} fill={DYE} />
      <path d="M-82 -14 C-74 6 -78 24 -66 38 M-60 -30 C-56 -6 -62 20 -48 44 M82 -14 C74 6 78 24 66 38 M60 -30 C56 -6 62 20 48 44 M-24 34 C-16 44 -14 50 -14 55 M26 34 C18 44 16 50 15 55" {...FINE} strokeOpacity={0.5} />
      <path d="M-73 -20 C-66 2 -70 20 -59 36 M50 -32 C47 -8 53 18 41 42 M-34 40 C-20 48 4 50 18 48" {...FINE} stroke={LIT} strokeWidth={4} />
    </>
  );
}

interface Parts {
  hand: string;
  sleeve: string | null;
  /** Drawn over the forearm. */
  cuff?: ReactNode;
  fingers?: ReactNode;
  body: (color: string) => ReactNode;
  head: (color: string) => ReactNode;
}

const RIVETS = (at: [number, number][], r = 2.6, fill = '#e6c98a') => at.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={fill} strokeWidth={0.8} />);
const GAUNTLET = <path d="M88 -30 C80 -48 70 -54 58 -58 L64 -40 C72 -36 78 -28 80 -18 Z" fill="#9aa0a6" strokeWidth={1.4} />;

const SITTERS: Record<Sitter, Parts> = {
  knight: {
    hand: '#8d939a',
    sleeve: '#6c7178',
    cuff: GAUNTLET,
    fingers: <path d="M39 -58 L35 -46 M46 -62 L44 -46 M54 -60 L53 -47" {...FINE} strokeWidth={1.2} />,
    body: (color) => (
      <>
        <Cloth color={color} />
        <path d="M-26 -44 L-30 54 M26 -44 L30 54" stroke="#ecc878" strokeWidth={4} fill="none" />
        <path d={TORSO} fill={SHADE} />
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1)`}>
            <path d="M50 -34 C74 -46 104 -28 102 6 C100 34 76 46 56 38 C66 14 64 -12 50 -34 Z" fill="#8d939a" />
            <path d="M60 -32 C76 -14 78 18 66 38 M74 -34 C90 -14 92 14 80 34" {...FINE} />
            <path d="M66 -30 C81 -14 84 14 73 34 M82 -28 C93 -14 95 6 90 18" {...FINE} stroke="#e8edf2" strokeOpacity={0.6} strokeWidth={3} />
            <path d="M50 -34 C74 -46 104 -28 102 6 C100 34 76 46 56 38 C66 14 64 -12 50 -34 Z" fill={SHADE} />
            {RIVETS([[62, 28], [58, -24]], 2.6, '#d9dde1')}
          </g>
        ))}
        <ellipse cy={-6} rx={45} ry={42} fill="#6c7178" />
      </>
    ),
    head: (color) => (
      <>
        <path d="M-37 -8 C-38 -36 -20 -52 0 -56 C20 -52 38 -36 37 -8 C36 20 20 36 0 38 C-20 36 -36 20 -37 -8 Z" fill="#a3a9b0" />
        <path d="M-31 -30 C-16 -46 16 -46 31 -30 L27 -23 C14 -36 -14 -36 -27 -23 Z" fill="#17120f" strokeWidth={1.2} />
        <path d="M-37 -10 C-20 -22 20 -22 37 -10 M-28 18 C-12 26 12 26 28 18" {...FINE} />
        <path d="M-26 -14 C-30 4 -22 20 -10 28" {...FINE} stroke="#eef2f5" strokeOpacity={0.75} strokeWidth={4.5} />
        <path d="M-37 -8 C-38 -36 -20 -52 0 -56 C20 -52 38 -36 37 -8 C36 20 20 36 0 38 C-20 36 -36 20 -37 -8 Z" fill={SHADE} />
        {/* a crest running over the top and down the back */}
        <path d="M0 -34 C9 -20 15 0 13 22 C19 40 12 56 2 70 C-2 58 -13 56 -14 40 C-20 24 -12 -16 0 -34 Z" fill={color} stroke="none" />
        <path d="M0 -34 C9 -20 15 0 13 22 C19 40 12 56 2 70 C-2 58 -13 56 -14 40 C-20 24 -12 -16 0 -34 Z" fill="rgba(46,22,8,0.18)" />
        <path d="M0 -28 C2 0 1 30 1 62 M-9 -6 C-6 6 -6 14 -9 24 M9 -4 C6 8 7 16 10 24 M-10 34 C-6 40 -4 46 -3 54 M11 36 C8 42 6 48 5 54" {...FINE} strokeOpacity={0.55} />
      </>
    ),
  },
  ranger: {
    hand: '#9a6844',
    sleeve: '#6f4d31',
    cuff: <path d="M89 -28 C82 -46 72 -52 62 -56 L66 -38 C73 -34 78 -26 80 -17 Z M76 -42 L70 -32 M84 -34 L77 -25" fill="#4a2f1c" strokeWidth={1.4} />,
    body: (color) => (
      <>
        <Cloth color={color} />
        {/* leather over one shoulder, and the strap and arrows of a quiver */}
        <path d="M34 -42 C70 -48 102 -28 98 6 C94 30 76 42 60 40 C66 10 56 -20 34 -42 Z" fill="#6d4526" />
        <path d="M48 -36 C70 -20 78 10 72 36 M70 -36 C86 -20 90 4 86 22" {...FINE} stroke="#c49a62" strokeDasharray="5 5" />
        <path d="M-72 -34 L48 52" stroke={INK} strokeWidth={15} />
        <path d="M-72 -34 L48 52" stroke="#54351d" strokeWidth={11} />
        <path d="M-66 -34 L44 45" {...FINE} stroke="#b58a55" strokeOpacity={0.7} strokeDasharray="4 6" />
        <path d={TORSO} fill={SHADE} />
        <g transform="translate(-52 26) rotate(-32)">
          <path d="M-13 -8 H13 L11 46 H-11 Z" fill="#6d4526" />
          {[-7, 0, 7].map((x) => (
            <path key={x} d={`M${x} -4 V-20 M${x - 4} -26 L${x} -14 L${x + 4} -26 L${x} -30 Z`} fill="#e9dfca" strokeWidth={1.2} />
          ))}
          <path d="M-13 6 H13 M-12 34 H12" {...FINE} stroke="#c49a62" />
        </g>
      </>
    ),
    head: (color) => (
      <>
        <path d="M-9 22 C-16 38 -9 48 -12 60 C-13 72 -4 84 3 90 C9 78 13 68 10 57 C14 45 14 34 10 22 Z" fill="#54301a" />
        <path d="M-10 36 L1 44 L12 35 M-12 50 L0 58 L12 49 M-11 64 L1 71 L11 62" {...FINE} strokeWidth={1.8} />
        <path d="M-7 32 L0 38 M-8 46 L-1 53 M-8 60 L-1 66" {...FINE} stroke="#a9713f" strokeOpacity={0.7} strokeWidth={3} />
        <path d="M-8 75 C-2 79 5 79 9 75" stroke={INK} strokeWidth={8} fill="none" />
        <path d="M-8 75 C-2 79 5 79 9 75" stroke={color} strokeWidth={5} fill="none" />
        {/* hair parted in the middle and drawn back into the braid */}
        <path d="M-37 -6 C-41 -34 -22 -49 0 -48 C22 -49 41 -34 37 -6 C36 14 20 28 9 33 L-9 33 C-20 28 -36 14 -37 -6 Z" fill="#64391f" />
        <path d="M-2 -47 C-26 -40 -36 -18 -29 6 C-24 18 -14 24 -6 31 M-2 -40 C-18 -30 -24 -12 -18 6 C-14 18 -8 22 -3 30 M2 -47 C26 -40 36 -18 29 6 C24 18 14 24 6 31 M2 -40 C18 -30 24 -12 18 6 C14 18 8 22 3 30 M-1 -24 C-8 -14 -10 0 -5 16 M1 -24 C8 -14 10 0 5 16" {...FINE} stroke="#331a0c" strokeOpacity={0.8} />
        <path d="M-14 -38 C-28 -28 -32 -10 -25 4 M-9 -26 C-15 -14 -15 0 -10 10 M20 -36 C28 -26 30 -14 27 -4" {...FINE} stroke="#b57a46" strokeOpacity={0.6} strokeWidth={3.4} />
        <path d="M0 -47 L0 -14" stroke="#d3a17a" strokeWidth={2.6} fill="none" />
        <path d="M-37 -20 L-46 -26 L-40 -10 Z M37 -20 L46 -26 L40 -10 Z" fill="#9a6844" strokeWidth={1.4} />
        <path d="M-37 -6 C-41 -34 -22 -49 0 -48 C22 -49 41 -34 37 -6 C36 14 20 28 9 33 L-9 33 C-20 28 -36 14 -37 -6 Z" fill={SHADE} stroke="none" />
      </>
    ),
  },
  mage: {
    hand: '#6b4630',
    sleeve: null,
    cuff: <path d="M94 -24 C88 -46 74 -56 60 -62 L62 -36 C70 -32 76 -24 78 -12 Z" fill="#d9b25c" strokeWidth={1.4} />,
    body: (color) => (
      <>
        <Cloth color={color} />
        <path d="M-46 -42 C-62 -8 -40 40 0 52 C40 40 62 -8 46 -42 C36 -46 -36 -46 -46 -42 Z" fill="#2f2844" />
        <path d="M-46 -42 C-62 -8 -40 40 0 52 C40 40 62 -8 46 -42" {...FINE} stroke="#d9b25c" strokeWidth={4} />
        <path d={TORSO} fill={SHADE} />
      </>
    ),
    head: (color) => (
      <>
        <path d="M-63 -8 C-64 -42 -34 -58 -2 -60 C34 -60 64 -40 62 -6 C62 28 34 48 2 48 C-32 50 -62 28 -63 -8 Z" fill={color} stroke="none" />
        <path d="M-63 -8 C-64 -42 -34 -58 -2 -60 C34 -60 64 -40 62 -6 C62 28 34 48 2 48 C-32 50 -62 28 -63 -8 Z" fill="rgba(30,14,18,0.5)" />
        <path d="M-52 -14 C-50 -36 -28 -50 -4 -51 M54 4 C48 26 28 40 6 41" {...FINE} stroke={LIT} strokeWidth={4} />
        <path d="M-52 10 C-46 28 -28 40 -10 42 M22 -52 C40 -46 52 -32 54 -16" {...FINE} strokeOpacity={0.5} />
        {/* the point has flopped over to one side */}
        <path d="M-34 -8 C-32 -38 32 -40 35 -8 C38 14 34 30 44 46 C52 58 62 60 70 72 C46 78 22 62 6 40 C-10 30 -32 16 -34 -8 Z" fill={color} stroke="none" />
        <path d="M-34 -8 C-32 -38 32 -40 35 -8 C38 14 34 30 44 46 C52 58 62 60 70 72 C46 78 22 62 6 40 C-10 30 -32 16 -34 -8 Z" fill={DYE} />
        <path d="M14 34 C24 32 32 28 36 22 M28 56 C36 54 42 50 45 46" {...FINE} strokeOpacity={0.6} />
        <path d="M-20 -14 C-14 -28 0 -31 10 -30 M20 10 C24 24 30 38 40 52" {...FINE} stroke={LIT} strokeWidth={5} />
        <path d="M-34 -8 C-32 -38 32 -40 35 -8 C36 2 34 8 30 13 C32 -12 22 -24 0 -25 C-20 -24 -28 -10 -24 14 C-31 6 -34 0 -34 -8 Z" fill="#d9b25c" strokeWidth={1.4} />
        <path d="M0 -40 L4 -31 L13 -31 L6 -25 L9 -16 L0 -21 L-9 -16 L-6 -25 L-13 -31 L-4 -31 Z" fill="#fff0b8" strokeWidth={1.3} />
        <path d="M-63 -8 C-64 -42 -34 -58 -2 -60 C34 -60 64 -40 62 -6 C62 28 34 48 2 48 C-32 50 -62 28 -63 -8 Z" fill={SHADE} stroke="none" />
      </>
    ),
  },
  noble: {
    hand: '#eec3a0',
    sleeve: null,
    cuff: <path d="M93 -26 C86 -46 74 -56 60 -60 L63 -38 C71 -34 77 -25 79 -14 Z" fill="#f1e6d0" strokeWidth={1.4} />,
    fingers: <circle cx={38} cy={-57} r={4.5} fill="#e35b4b" strokeWidth={1.2} />,
    body: (color) => (
      <>
        <Cloth color={color} />
        <path d={TORSO} fill={SHADE} />
        {/* a fur collar */}
        <path d="M-60 -34 C-44 -50 44 -50 60 -34 C72 -20 68 2 56 14 C52 30 36 36 28 42 C16 52 -16 52 -28 42 C-36 36 -52 30 -56 14 C-68 2 -72 -20 -60 -34 Z" fill="#efe3cb" />
        {([[-52, -14, 20], [-46, 12, -20], [-26, 32, -50], [2, 41, 90], [30, 31, 50], [48, 10, 20], [53, -16, -20]] as const).map(([x, y, a]) => (
          <path key={x} transform={`translate(${x} ${y}) rotate(${a})`} d="M0 -6 C4 0 3 5 0 7 C-3 5 -4 0 0 -6 Z" fill="#33241c" stroke="none" />
        ))}
        <path d="M-60 -34 C-44 -50 44 -50 60 -34 C72 -20 68 2 56 14 C52 30 36 36 28 42 C16 52 -16 52 -28 42 C-36 36 -52 30 -56 14 C-68 2 -72 -20 -60 -34 Z" fill={SHADE} stroke="none" />
      </>
    ),
    head: (color) => (
      <>
        <path d="M-38 -10 C-46 -30 -30 -46 -16 -46 C-6 -54 12 -52 18 -45 C34 -44 44 -28 38 -10 C46 4 34 22 24 24 C16 36 -12 36 -20 26 C-36 24 -46 6 -38 -10 Z" fill="#33211a" />
        <path d="M-30 -24 C-26 -34 -16 -36 -10 -32 M-34 0 C-32 10 -26 16 -18 16 M-8 26 C0 30 8 28 14 22 M26 14 C32 8 34 0 32 -6 M-14 -10 C-10 -2 0 2 8 -2 M4 -12 C10 -16 18 -14 20 -8" {...FINE} stroke="#87604a" strokeWidth={2.4} />
        <ellipse cy={-8} rx={34} ry={32} fill="none" strokeWidth={11} />
        <ellipse cy={-8} rx={34} ry={32} fill="none" stroke="#e0b04a" strokeWidth={7.5} />
        <path d="M-30 -20 C-24 -34 -10 -40 2 -40" {...FINE} stroke="#fff3c4" strokeWidth={3} />
        {([[0, -43], [-31, -26], [31, -26], [-32, 10], [32, 10]] as const).map(([x, y]) => (
          <path key={x} transform={`translate(${x} ${y}) rotate(${(Math.atan2(x, -y - 8) * 180) / Math.PI})`} d="M-7 4 L0 -11 L7 4 Z" fill="#e0b04a" strokeWidth={1.4} />
        ))}
        <circle cy={-41} r={4.6} fill={color} strokeWidth={1.2} />
        <path d="M-38 -10 C-46 -30 -30 -46 -16 -46 C-6 -54 12 -52 18 -45 C34 -44 44 -28 38 -10 C46 4 34 22 24 24 C16 36 -12 36 -20 26 C-36 24 -46 6 -38 -10 Z" fill={SHADE} stroke="none" />
      </>
    ),
  },
  brass: {
    hand: '#c28f3f',
    sleeve: '#a87732',
    cuff: <path d="M57 -28 L90 -34 M61 -14 L94 -14 M66 -40 L80 -54" stroke="#5b3d17" strokeWidth={4} fill="none" />,
    fingers: <path d="M38 -58 L33 -45 M47 -63 L45 -46 M56 -59 L55 -46" {...FINE} strokeWidth={1.6} />,
    body: (color) => (
      <>
        <path d={TORSO} fill="#b5833a" />
        <path d="M-40 -44 C-48 -10 -46 26 -36 56 M40 -44 C48 -10 46 26 36 56 M-94 6 C-78 2 -62 2 -46 6 M94 6 C78 2 62 2 46 6" {...FINE} />
        {/* the player's colour, as a sash */}
        <path d="M-80 -32 L-58 -42 L66 47 L46 55 Z" fill={color} strokeWidth={1.5} />
        <path d="M-80 -32 L-58 -42 L66 47 L46 55 Z" fill={DYE} stroke="none" />
        <path d="M-74 -30 L52 53" {...FINE} stroke={LIT} strokeWidth={3} />
        <path d="M-84 -10 C-86 6 -80 22 -70 32 M58 -34 C72 -30 82 -20 86 -8" {...FINE} stroke="#ffe7ac" strokeOpacity={0.7} strokeWidth={4.5} />
        {RIVETS([[-84, 14], [-62, 34], [62, -28], [84, -8], [84, 16], [-50, 46], [70, 30]])}
        <path d={TORSO} fill={SHADE} />
      </>
    ),
    head: () => (
      <>
        <path d="M-15 -36 L-18 -50 C-10 -58 10 -58 18 -50 L15 -36 Z" fill="#7c5520" />
        <g className="sitter-glow">
          <circle cx={-14} cy={-43} r={15} fill="#8fe9ff" fillOpacity={0.3} stroke="none" />
          <circle cx={14} cy={-43} r={15} fill="#8fe9ff" fillOpacity={0.3} stroke="none" />
          <circle cx={-14} cy={-43} r={7} fill="#c8f6ff" strokeWidth={1.6} />
          <circle cx={14} cy={-43} r={7} fill="#c8f6ff" strokeWidth={1.6} />
        </g>
        <circle cy={-6} r={38} fill="#c9953f" />
        <path d="M0 -44 V32 M-38 -6 H38" stroke={INK} strokeWidth={9} />
        <path d="M0 -43 V31 M-37 -6 H37" stroke="#8d6126" strokeWidth={6} />
        {RIVETS([[0, -34], [0, -20], [0, 12], [0, 26], [-29, -6], [-15, -6], [15, -6], [29, -6]], 2.4)}
        <circle cy={-6} r={12} fill="#8d6126" />
        <circle cy={-6} r={7.5} fill="#f2e3b8" strokeWidth={1.2} />
        <path d="M0 -6 L3 -11" strokeWidth={1.8} />
        <path d="M-28 -18 C-25 -28 -17 -34 -9 -36" {...FINE} stroke="#fff2cc" strokeWidth={5} strokeOpacity={0.85} />
        <circle cy={-6} r={38} fill={SHADE} />
      </>
    ),
  },
  stone: {
    hand: '#8a8780',
    sleeve: '#7b7872',
    cuff: <path d="M58 -30 L72 -22 L92 -30 M62 -12 L78 -8 L95 -12 M70 -50 L76 -40" {...FINE} strokeOpacity={0.7} strokeWidth={2} />,
    fingers: <path d="M40 -60 L38 -48 M50 -62 L50 -48" {...FINE} strokeWidth={1.8} />,
    body: (color) => (
      <>
        <path d="M-98 6 L-92 -26 L-60 -42 L-20 -46 L24 -46 L64 -40 L94 -24 L98 8 L84 38 L44 56 L-8 60 L-50 54 L-84 38 Z" fill="#8b8882" />
        <path d="M-92 -26 L-64 -8 L-84 38 M-64 -8 L-34 10 L-50 54 M94 -24 L66 -6 L84 38 M66 -6 L38 12 L44 56" {...FINE} strokeOpacity={0.7} strokeWidth={1.8} />
        <path d="M-88 -22 L-64 -12 L-40 -36 M66 -10 L88 -20" {...FINE} stroke="#d9d6cc" strokeOpacity={0.7} strokeWidth={4} />
        <path d="M-52 -43 L52 -43 L40 14 L12 24 L4 50 L-8 24 L-40 14 Z" fill={color} strokeWidth={1.6} />
        <path d="M-52 -43 L52 -43 L40 14 L12 24 L4 50 L-8 24 L-40 14 Z" fill={DYE} stroke="none" />
        <path d="M-88 2 C-92 14 -84 26 -72 26 C-66 32 -56 26 -60 18 C-54 8 -68 2 -74 6 C-78 -2 -86 -4 -88 2 Z M70 14 C62 20 66 32 76 30 C86 30 90 18 82 14 C78 8 72 8 70 14 Z" fill="#6d8443" strokeWidth={1.3} />
        <path d="M-80 10 l2 3 M-70 16 l2 3 M76 20 l2 3" {...FINE} stroke="#b5c97a" strokeWidth={3} />
        <path d="M-98 6 L-92 -26 L-60 -42 L-20 -46 L24 -46 L64 -40 L94 -24 L98 8 L84 38 L44 56 L-8 60 L-50 54 L-84 38 Z" fill={SHADE} />
      </>
    ),
    head: (color) => (
      <>
        <path d="M-34 -28 L-14 -48 L18 -48 L38 -26 L40 4 L22 30 L-14 34 L-38 10 Z" fill="#9b9891" />
        <path d="M-34 -28 L-16 -18 L-14 -48 M-16 -18 L20 -20 L18 -48 M20 -20 L38 -26 M-16 -18 L-22 12 L-38 10 M-22 12 L-14 34 M20 -20 L26 8 L40 4 M26 8 L22 30" {...FINE} strokeOpacity={0.6} strokeWidth={1.8} />
        <path d="M-28 -28 L-14 -42 M-32 -20 L-32 2 M-12 -14 L14 -16" {...FINE} stroke="#e4e1d7" strokeOpacity={0.7} strokeWidth={4} />
        <path d="M-22 -49 L-7 -49 M7 -49 L22 -49" stroke={INK} strokeWidth={9} />
        <g className="sitter-glow" fill="none">
          <path d="M-20 -49 L-9 -49 M9 -49 L20 -49" stroke="#ffd98a" strokeWidth={5} />
          <path d="M2 -14 L-8 2 L4 4 L-6 20 M-8 2 L-13 -6 M4 4 L12 12" stroke={color} strokeWidth={11} strokeOpacity={0.35} />
          <path d="M2 -14 L-8 2 L4 4 L-6 20 M-8 2 L-13 -6 M4 4 L12 12" stroke={INK} strokeWidth={6.5} />
          <path d="M2 -14 L-8 2 L4 4 L-6 20 M-8 2 L-13 -6 M4 4 L12 12" stroke={color} strokeWidth={4} />
        </g>
        <path d="M14 24 C8 32 16 40 24 34 C34 34 40 22 34 16 C30 8 18 12 14 24 Z" fill="#6d8443" strokeWidth={1.3} />
        <path d="M22 22 l2 3 M29 20 l2 3" {...FINE} stroke="#b5c97a" strokeWidth={3} />
        <path d="M-34 -28 L-14 -48 L18 -48 L38 -26 L40 4 L22 30 L-14 34 L-38 10 Z" fill={SHADE} stroke="none" />
      </>
    ),
  },
  wood: {
    hand: '#a8763f',
    sleeve: '#80532c',
    cuff: <path d="M62 -24 C72 -28 84 -30 92 -26 M66 -10 C76 -13 86 -13 94 -10 M66 -40 C72 -40 78 -44 82 -48" {...FINE} strokeWidth={2} strokeOpacity={0.75} />,
    fingers: <path d="M39 -60 L36 -46 M47 -63 L46 -46 M55 -60 L55 -47" {...FINE} strokeWidth={1.8} />,
    body: (color) => (
      <>
        <path d={TORSO} fill="#85582f" />
        <path d="M-86 -8 C-72 6 -78 22 -72 36 M-72 -24 C-58 0 -64 24 -52 46 M86 -8 C72 6 78 22 72 36 M72 -24 C58 0 64 24 52 46 M-34 30 C-28 40 -28 48 -26 54 M34 30 C28 40 28 48 26 54" {...FINE} strokeWidth={2} strokeOpacity={0.7} />
        <path d="M-79 -14 C-66 4 -71 20 -62 38 M62 -28 C50 -4 56 22 44 46" {...FINE} stroke="#d8a566" strokeOpacity={0.55} strokeWidth={4} />
        {/* a scarf */}
        <path d="M-54 -36 C-64 0 -40 36 0 40 C40 36 64 0 54 -36 C34 -46 -34 -46 -54 -36 Z" fill={color} strokeWidth={1.6} />
        <path d="M-54 -36 C-64 0 -40 36 0 40 C40 36 64 0 54 -36 C34 -46 -34 -46 -54 -36 Z" fill={DYE} stroke="none" />
        <path d="M22 32 C34 40 40 54 38 74 L16 72 C18 58 12 46 4 40 Z" fill={color} strokeWidth={1.6} />
        <path d="M22 32 C34 40 40 54 38 74 L16 72 C18 58 12 46 4 40 Z" fill={DYE} stroke="none" />
        <path d="M18 72 V80 M25 73 V81 M32 74 V82 M-46 -8 C-42 16 -22 30 0 32 M20 44 C26 52 28 60 28 68" {...FINE} strokeOpacity={0.6} />
        <path d={TORSO} fill={SHADE} />
      </>
    ),
    head: () => (
      <>
        <path d="M-37 -10 C-42 -32 -20 -46 -2 -46 C20 -48 42 -32 38 -8 C42 14 22 34 0 34 C-22 36 -42 14 -37 -10 Z" fill="#6d4526" />
        <path d="M-29 -9 C-32 -28 -14 -38 0 -38 C16 -39 32 -26 30 -7 C32 10 16 26 0 26 C-16 27 -32 10 -29 -9 Z" fill="#c4935a" strokeWidth={1.4} />
        <path d="M-20 -8 C-22 -22 -10 -29 1 -29 C13 -29 22 -20 21 -6 C22 7 11 17 0 17 C-12 17 -21 6 -20 -8 Z M-11 -7 C-12 -15 -5 -20 2 -19 C9 -19 13 -13 12 -6 C12 2 6 8 0 8 C-7 7 -11 2 -11 -7 Z M-3 -6 C-3 -9 0 -11 3 -10 M0 -38 L-2 -28 M30 -4 L21 -4 M-24 14 L-15 6" {...FINE} stroke="#7a4e28" strokeWidth={2} />
        <path d="M-23 -44 L-9 -50 M9 -50 L23 -44" stroke={INK} strokeWidth={9} />
        <g className="sitter-glow">
          <path d="M-21 -44 L-11 -48 M11 -48 L21 -44" stroke="#ffc65c" strokeWidth={5} />
        </g>
        {([[-26, 18, -130, 1], [-36, 4, -100, 0.8], [18, 26, 160, 0.9]] as const).map(([x, y, a, s]) => (
          <g key={a} transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`}>
            <path d="M0 2 C-14 -8 -13 -26 0 -38 C13 -26 14 -8 0 2 Z" fill="#6f8f3f" strokeWidth={1.5} />
            <path d="M0 0 V-32 M0 -12 L-6 -19 M0 -12 L6 -19 M0 -21 L-4 -27 M0 -21 L4 -27" {...FINE} strokeWidth={1.1} />
          </g>
        ))}
        <path d="M-37 -10 C-42 -32 -20 -46 -2 -46 C20 -48 42 -32 38 -8 C42 14 22 34 0 34 C-22 36 -42 14 -37 -10 Z" fill={SHADE} stroke="none" />
      </>
    ),
  },
};

/** Elbow out, hand on the edge of the table. Drawn as the right one. */
function SitArm({ look, color, side }: { look: Sitter; color: string; side: 1 | -1 }) {
  const { hand, sleeve, cuff, fingers } = SITTERS[look];
  const arm = 'M74 2 C88 -26 76 -46 52 -52';
  return (
    <g transform={`scale(${side} 1)`}>
      <path d={arm} fill="none" strokeWidth={36} />
      <path d={arm} fill="none" stroke={sleeve ?? color} strokeWidth={32} />
      {!sleeve && <path d={arm} fill="none" stroke={DYE} strokeWidth={32} />}
      <path d="M92 -8 C92 -26 84 -38 74 -46" fill="none" stroke={LIT} strokeWidth={4} />
      {cuff}
      <path d="M33 -50 C30 -60 38 -68 47 -67 C58 -67 63 -58 61 -49 C59 -40 50 -37 44 -39 C37 -39 34 -44 33 -50 Z" fill={hand} strokeWidth={1.6} />
      {fingers ?? <path d="M39 -62 L37 -51 M46 -66 L45 -52 M54 -64 L53 -51" {...FINE} strokeWidth={1.1} strokeOpacity={0.6} />}
      <path d="M36 -46 C32 -50 26 -50 25 -45 C26 -40 33 -39 38 -42" fill={hand} strokeWidth={1.4} />
      <path d="M33 -50 C30 -60 38 -68 47 -67 C58 -67 63 -58 61 -49 C59 -40 50 -37 44 -39 C37 -39 34 -44 33 -50 Z" fill={SHADE} stroke="none" />
    </g>
  );
}

/** More cards than this can't be told apart anyway. */
const FAN_MOST = 9;
/** The backs of the cards in their hand, fanned out. */
export function Fan({ cards }: { cards: number }) {
  const n = Math.min(FAN_MOST, cards);
  const spread = Math.min(84, n * 13);
  return Array.from({ length: n }, (_, i) => (
    <g key={i} transform={`translate(-40 -42) rotate(${n > 1 ? -spread / 2 + (spread * i) / (n - 1) : 0})`} strokeWidth={1.1}>
      <rect x={-9} y={-31} width={18} height={25} rx={2.2} fill="#5a3a22" />
      <rect x={-6.6} y={-28.6} width={13.2} height={20} rx={1.4} fill="#8a5b30" stroke="#d8a94a" strokeWidth={0.8} />
      <ellipse cy={-18.6} rx={3.4} ry={5.4} fill="#d99a4a" strokeWidth={0.7} />
    </g>
  ));
}

const half = PERSON_ART_HALF;
/** `data-part` names what TableSeats.tsx can move. */
export const SitterArt = memo(function SitterArt({ look, color, cards }: { look: Sitter; color: string; cards: number }) {
  const { body, head } = SITTERS[look];
  return (
    <div className="sitter-parts">
      <div className="sitter-arm left">
        <div data-part="left">
          <Art half={half}>
            <SitArm look={look} color={color} side={-1} />
            <Fan cards={cards} />
          </Art>
        </div>
      </div>
      <div className="sitter-arm right">
        <div data-part="right">
          <Art half={half}><SitArm look={look} color={color} side={1} /></Art>
        </div>
      </div>
      <div className="sitter-body">
        <div data-part="body">
          <Art half={half}>{body(color)}</Art>
          {look === 'brass' && <Art half={half} className="sitter-gear">{GEAR}</Art>}
        </div>
      </div>
      <div className="sitter-head">
        <div data-part="gaze">
          <div data-part="head">
            <Art half={half}>{head(color)}</Art>
          </div>
        </div>
      </div>
    </div>
  );
});

/** On the back of the brass one, turning while it thinks. */
const GEAR = (
  <g transform="translate(0 44)">
    {Array.from({ length: 8 }, (_, i) => (
      <rect key={i} x={-5} y={-27} width={10} height={12} rx={2} transform={`rotate(${i * 45})`} fill="#7c5520" />
    ))}
    <circle r={20} fill="#8d6126" />
    <circle r={13} fill="#c9953f" strokeWidth={1.3} />
    <path d="M0 -12 V12 M-12 0 H12" strokeWidth={3} />
    <circle r={4} fill="#5b3d17" strokeWidth={1.2} />
  </g>
);
