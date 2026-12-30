// Pictures for the room around the tavern table, drawn as SVG to match the
// painting: dark outlines, warm flat colours, light from the upper left. All
// are seen from straight above, face up the screen, and are centred on 0,0 in
// the painting's original pixels. Being vectors they stay sharp at any zoom,
// and chairs can take their player's colour.

import { memo, useEffect, useRef, type ReactNode } from 'react';
import { MUG, TRAY_AHEAD, type Look } from './roomCrowd';
import { BAR, BAR_LANTERN, SHELF, TAPS, type Prop } from './roomRoutes';
import type { Pt } from './tableProps';

const INK = '#1d120b';
const WOOD = '#7d5231';
const WOOD_LIGHT = '#96683f';
/** The soft shadow right under things. A plain grey: a tinted one breaks into bands of colour where it's faint. */
const SHADOW_GREY = '#1c1c1c';
const WOOD_DARK = '#57371f';

function Art({ half, children, className }: { half: number; children: ReactNode; className?: string }) {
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

const SHADE = 'url(#room-shade)';
const Shadow = ({ rx, ry, x = 10, y = 14 }: { rx: number; ry: number; x?: number; y?: number }) => <ellipse cx={x} cy={y} rx={rx} ry={ry} fill="url(#room-shadow)" stroke="none" />;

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
function Mug({ x = 0, y = 0, r = 17, turn = 0, level = 3 }: { x?: number; y?: number; r?: number; turn?: number; level?: number }) {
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
    <Mug turn={-30} />
  </Art>
);

const PROP_ART: Record<Prop, ReactNode> = {
  brazier: (
    <>
      <Shadow rx={104} ry={104} />
      {[45, 135, 225, 315].map((a) => (
        <path key={a} transform={`rotate(${a})`} d="M-10 -70 H10 L7 -104 H-7 Z" fill="#4b4846" />
      ))}
      <circle r={84} fill="#56524f" />
      <circle r={84} fill={SHADE} />
      <circle r={67} fill="#2a0f07" />
      <circle r={62} fill="#a8330f" stroke="none" />
      <g fill="#e8641c" strokeWidth={1.44}>
        <path d="M-50 -14 L-28 -34 L-10 -18 L-24 6 Z M4 -52 L28 -46 L30 -22 L8 -20 Z M30 -8 L54 0 L44 26 L22 16 Z M-8 18 L14 22 L10 48 L-16 46 Z M-46 14 L-26 14 L-22 36 L-38 38 Z" />
      </g>
      <g fill="#3a1a0e" strokeWidth={1.44}>
        <path d="M-58 4 L46 -34 L50 -22 L-54 16 Z M-36 -44 L40 38 L30 46 L-46 -34 Z" />
      </g>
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
      <circle r={52} fill="#ffd27a" fillOpacity={0.22} stroke="none" />
      <path d="M-26 -4 C-30 -22 -8 -30 4 -26 C22 -26 30 -10 25 4 C28 20 10 28 -2 25 C-20 28 -28 14 -26 -4 Z" fill="#8f8b86" />
      <path d="M-15 -2 C-17 -14 -4 -18 4 -15 C15 -14 17 -2 14 5 C10 16 -4 17 -10 12 C-16 8 -15 4 -15 -2 Z" fill="#f3e2b4" strokeWidth={1.2} />
      <circle r={7} fill="#ffb53d" stroke="none" />
      <circle r={3.6} fill="#fffbe6" stroke="none" />
    </>
  ),
  lantern: (
    <>
      <circle r={50} fill="#ffd27a" fillOpacity={0.35} stroke="none" />
      <circle r={33} fill="#4a4644" />
      <circle r={25} fill="#ffdf91" strokeWidth={1.44} />
      <circle r={13} fill="#fffbe6" stroke="none" />
      <path d="M-33 0 H33 M0 -33 V33" stroke="#3a3634" strokeWidth={5} />
      <circle r={8} fill="#6d6a68" strokeWidth={1.44} />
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

const TONGUE = 'M0 -62 C16 -44 44 -46 42 -16 C62 -4 56 22 38 30 C32 56 8 50 -4 60 C-20 48 -44 52 -44 26 C-64 12 -54 -10 -42 -20 C-46 -46 -16 -40 0 -62 Z';

/** The radius each one is drawn at. */
const DRAWN: Record<Prop, number> = { brazier: 88, barrel: 88, crate: 105, sideTable: 150, stool: 52, lantern: 39 };

/** Fills a box 1.3 times its radius each way, to leave room for the shadow. */
export const Furniture = memo(function Furniture({ kind }: { kind: Prop }) {
  const r = DRAWN[kind];
  if (kind !== 'brazier') return <Art half={r * 1.3}>{PROP_ART[kind]}</Art>;
  // the flames are pictures of their own, turning and breathing over the coals
  return (
    <div className="brazier">
      <Art half={r * 1.3}>{PROP_ART[kind]}</Art>
      <Art half={r * 1.3} className="fire outer"><path d={TONGUE} fill="#f58a1f" fillOpacity={0.88} stroke="#b8420f" /></Art>
      <Art half={r * 1.3} className="fire middle"><path d={TONGUE} transform="scale(0.68) rotate(50)" fill="#ffc13d" stroke="none" /></Art>
      <Art half={r * 1.3} className="fire inner"><path d={TONGUE} transform="scale(0.36) rotate(110)" fill="#fff6cf" stroke="none" /></Art>
    </div>
  );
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

const GLASS = ['#3f7a4a', '#8a3a2b', '#c08d2e', '#3b5f86', '#6b4585', '#2f6b62'];

/** The shelf behind the bar: kegs lying on their sides with their taps out, and bottles. */
export const Shelf = memo(function Shelf() {
  const { w, h } = SHELF;
  const m = BAR_MARGIN;
  const kegs = TAPS.map((y) => y - SHELF.y);
  const bottles: { x: number; y: number; c: string; r: number }[] = [];
  for (let y = 40, i = 0; y < h - 30; y += 46, i++) {
    if (kegs.some((k) => Math.abs(k - y) < 125)) continue;
    [38, 84, 122].forEach((x, j) => (i * 5 + j * 3) % 7 && bottles.push({ x, y: y + ((i + j) % 2 ? 6 : -4), c: GLASS[(i * 2 + j) % GLASS.length], r: j === 1 ? 19 : 15 }));
  }
  return (
    <svg viewBox={`${-m} ${-m} ${w + m * 2} ${h + m * 2}`} {...LONG} aria-hidden>
      <rect x={4} y={12} width={w + 20} height={h + 18} rx={14} fill={SHADOW_GREY} fillOpacity={0.32} stroke="none" />
      <rect width={w} height={h} rx={8} fill={WOOD_DARK} />
      <rect x={12} y={12} width={w - 24} height={h - 24} fill={WOOD} />
      <path d={`M${w / 2} 12 V${h - 12}`} strokeWidth={2.2} />
      <path d={`${grain(38, 12, h - 12)} ${grain(112, 12, h - 12)}`} fill="none" stroke={WOOD_DARK} strokeWidth={2.1} />
      {bottles.map(({ x, y, c, r }) => (
        <g key={`${x},${y}`} strokeWidth={2}>
          <circle cx={x} cy={y} r={r} fill={c} />
          <path d={`M${x - r * 0.55} ${y - r * 0.2} A${r * 0.6} ${r * 0.6} 0 0 1 ${x + r * 0.1} ${y - r * 0.58}`} fill="none" stroke="#fff" strokeOpacity={0.5} strokeWidth={2.4} />
          <circle cx={x} cy={y} r={r * 0.36} fill="#c49a62" strokeWidth={1.6} />
        </g>
      ))}
      {kegs.map((y) => (
        <g key={y} transform={`translate(${w / 2 - 6} ${y})`}>
          <path d="M66 0 H96" stroke={INK} strokeWidth={20} />
          <path d="M66 0 H95" stroke="#b98a3c" strokeWidth={13} />
          <path d="M88 -17 V17" stroke={INK} strokeWidth={13} />
          <path d="M88 -16 V16" stroke="#ecc878" strokeWidth={7} />
          <path d="M-70 -84 C-30 -104 30 -104 70 -84 C78 -40 78 40 70 84 C30 104 -30 104 -70 84 C-78 40 -78 -40 -70 -84 Z" fill={WOOD_LIGHT} />
          <path d="M-74 -52 C-30 -62 30 -62 74 -52 M-76 -18 C-30 -22 30 -22 76 -18 M-76 18 C-30 22 30 22 76 18 M-74 52 C-30 62 30 62 74 52" fill="none" strokeWidth={2} />
          {[-46, 46].map((x) => (
            <path key={x} d={`M${x} -96 C${x * 1.14} -40 ${x * 1.14} 40 ${x} 96`} fill="none" stroke="#6d6a68" strokeWidth={11} />
          ))}
          <path d="M-70 -84 C-30 -104 30 -104 70 -84 C78 -40 78 40 70 84 C30 104 -30 104 -70 84 C-78 40 -78 -40 -70 -84 Z" fill={SHADE} />
        </g>
      ))}
      <rect width={w} height={h} rx={8} fill={SHADE} />
    </svg>
  );
});

/** The rug under the table: only its border ever shows. */
export const Rug = memo(function Rug({ w, h }: { w: number; h: number }) {
  const fringe = Array.from({ length: Math.floor(h / 22) }, (_, i) => 14 + i * 22);
  const diamonds = Array.from({ length: Math.floor((w - 100) / 84) }, (_, i) => 92 + i * 84);
  return (
    <svg viewBox={`-26 0 ${w + 52} ${h}`} stroke={INK} strokeWidth={1.8} strokeLinejoin="round" aria-hidden>
      <path d={fringe.map((y) => `M0 ${y} H-22 M${w} ${y} H${w + 22}`).join(' ')} stroke="#c9ab74" strokeWidth={5} />
      <rect x={0} y={2} width={w} height={h - 4} rx={8} fill="#451a18" />
      <rect x={20} y={22} width={w - 40} height={h - 44} fill="#5a231e" stroke="#a37d3c" strokeWidth={5} />
      <rect x={66} y={68} width={w - 132} height={h - 136} fill="#451a18" stroke="#a37d3c" strokeWidth={1.8} />
      <g fill="#a37d3c" strokeWidth={1.2}>
        {diamonds.flatMap((x) => [45, h - 45].map((y) => <path key={`${x},${y}`} d={`M${x} ${y - 13} l20 13 l-20 13 l-20 -13 Z`} />))}
      </g>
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
function bitmap(svg: string, w: number, h: number): () => Promise<string> {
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

/**
 * The floorboards. A bitmap, because tiling the SVG itself made panning drop
 * frames: the browser drew every board again each time.
 */
export const floorImage = bitmap(planks, FLOOR_TILE.w, FLOOR_TILE.h);

// ------------------------------------------------------------------ people

export const PERSON_ART_HALF = 175;

const SKIN = '#e2ab7c';
const SHOULDERS = 'M-94 8 C-98 -28 -54 -44 0 -44 C54 -44 98 -28 94 8 C92 44 46 56 0 56 C-46 56 -92 44 -94 8 Z';
/** A cloak: the shoulders, and cloth trailing behind. */
const CLOAK = 'M-94 4 C-98 -30 -54 -46 0 -46 C54 -46 98 -30 94 4 C96 50 74 104 40 112 C24 104 14 118 0 116 C-14 118 -26 104 -42 112 C-76 104 -96 50 -94 4 Z';
const FOLDS = 'M-58 -8 C-66 30 -58 70 -44 98 M-24 30 C-28 60 -20 84 -18 104 M26 30 C30 60 20 84 20 104 M60 -8 C68 30 60 70 46 98';

function Hand({ x, y }: { x: number; y: number }) {
  return <circle cx={x} cy={y} r={14} fill={SKIN} strokeWidth={1.56} />;
}

function Cloak({ color, clasp }: { color: string; clasp: string }) {
  return (
    <>
      <path d={CLOAK} fill={color} />
      <path d={FOLDS} fill="none" strokeOpacity={0.5} strokeWidth={1.56} />
      <path d={CLOAK} fill={SHADE} />
      <circle cy={-43} r={7} fill={clasp} strokeWidth={1.2} />
    </>
  );
}

/**
 * `sleeve` colours the arms they rest on the bar or a table, `hands` is where
 * the hands are when walking, and `behind` is drawn under the rest (left off
 * when they sit down).
 */
const PEOPLE: Record<Exclude<Look, 'cat'>, { boots: string; sleeve: string; hands?: Pt[]; behind?: ReactNode; body: ReactNode }> = {
  barmaid: {
    boots: '#4a2c1a',
    sleeve: '#efe3cb',
    hands: [],
    body: (
      <>
        <path d="M-82 0 C-92 -50 -74 -88 -52 -96 L-34 -78 C-46 -60 -48 -40 -46 -10 Z M82 0 C92 -50 74 -88 52 -96 L34 -78 C46 -60 48 -40 46 -10 Z" fill="#efe3cb" />
        <path d="M-78 30 C-96 84 -50 112 0 110 C50 112 96 84 78 30 Z" fill="#3f5a3a" />
        <path d="M-40 60 L-50 100 M0 62 V108 M40 60 L50 100" strokeOpacity={0.45} fill="none" />
        <path d={SHOULDERS} fill="#efe3cb" />
        <path d="M-44 -40 C-50 0 -46 40 -36 54 C-12 58 12 58 36 54 C46 40 50 0 44 -40 C20 -46 -20 -46 -44 -40 Z" fill="#8a3a2b" />
        <path d="M-10 58 C-34 64 -40 88 -26 92 C-14 94 -4 76 0 62 C4 76 14 94 26 92 C40 88 34 64 10 58 Z" fill="#fff6e2" strokeWidth={1.44} />
        <path d={SHOULDERS} fill={SHADE} />
        <Hand x={-48} y={-92} />
        <Hand x={48} y={-92} />
        <g transform={`translate(0 ${-TRAY_AHEAD})`}>
          <circle r={56} fill={WOOD_DARK} />
          <circle r={48} fill={WOOD_LIGHT} strokeWidth={1.32} />
          <path d="M-44 -16 H44 M-46 14 H46" strokeOpacity={0.5} strokeWidth={1.2} />
        </g>
        <circle cy={34} r={20} fill="#a4512a" />
        <path d="M-10 28 C-2 20 8 24 10 34 C8 44 -6 44 -8 36" fill="none" strokeWidth={1.32} strokeOpacity={0.6} />
        <circle cy={-6} r={39} fill="#b65c30" />
        <path d="M0 -44 V28 M-14 -40 C-26 -20 -24 8 -10 28 M14 -40 C26 -20 24 8 10 28 M-28 -30 C-38 -12 -34 8 -24 20 M28 -30 C38 -12 34 8 24 20" fill="none" strokeOpacity={0.4} strokeWidth={1.32} />
        <path d="M-37 -18 C-18 -36 18 -36 37 -18 L39 -8 C18 -26 -18 -26 -39 -8 Z" fill="#fff6e2" strokeWidth={1.44} />
        <circle cy={-6} r={39} fill={SHADE} stroke="none" />
      </>
    ),
  },
  traveller: {
    boots: '#3a2616',
    sleeve: '#4d6338',
    body: (
      <>
        <Cloak color="#4d6338" clasp="#d8a94a" />
        <ellipse cy={-6} rx={67} ry={63} fill="#7a5230" />
        <path d="M-56 -26 C-40 -52 -10 -60 14 -58" fill="none" stroke="#b98955" strokeWidth={4} strokeOpacity={0.7} />
        <ellipse cy={-4} rx={37} ry={35} fill="#8b6039" />
        <ellipse cy={-4} rx={37} ry={35} fill="none" stroke="#a33a2c" strokeWidth={6} />
        <ellipse cy={-4} rx={41} ry={39} fill="none" strokeWidth={1.44} />
        <path d="M-6 -30 C2 -16 2 6 -6 22" fill="none" strokeOpacity={0.6} />
        <path d="M36 4 C58 14 78 40 82 66 C62 60 42 38 32 16 Z" fill="#d9d2c0" strokeWidth={1.44} />
        <path d="M36 8 C54 24 68 44 78 62" fill="none" strokeWidth={1.08} />
        <ellipse cy={-6} rx={67} ry={63} fill={SHADE} />
      </>
    ),
  },
  dwarf: {
    boots: '#2f2016',
    sleeve: '#6b4a33',
    hands: [[-84, -40], [84, -40]],
    body: (
      <>
        <path d="M-102 8 C-104 -34 -58 -50 0 -50 C58 -50 104 -34 102 8 C100 52 50 66 0 66 C-50 66 -100 52 -102 8 Z" fill="#6b4a33" />
        <path d="M-88 -20 C-76 -4 -80 12 -90 30 M88 -20 C76 -4 80 12 90 30 M-60 34 C-20 48 20 48 60 34" fill="none" strokeOpacity={0.5} />
        <path d="M-66 -30 C-54 -10 -56 24 -64 44 C-30 58 30 58 64 44 C56 24 54 -10 66 -30 C30 -44 -30 -44 -66 -30 Z" fill="#c8b18c" strokeWidth={1.56} />
        <path d="M-102 8 C-104 -34 -58 -50 0 -50 C58 -50 104 -34 102 8 C100 52 50 66 0 66 C-50 66 -100 52 -102 8 Z" fill={SHADE} />
        <path d="M-32 -30 C-38 -62 -22 -92 0 -104 C22 -92 38 -62 32 -30 Z" fill="#c4592a" />
        <path d="M-14 -40 C-18 -64 -8 -80 0 -94 M14 -40 C18 -64 8 -80 0 -94" fill="none" strokeOpacity={0.55} strokeWidth={1.32} />
        <circle cy={-44} r={8} fill={SKIN} strokeWidth={1.44} />
        <path d="M-36 -10 C-62 -14 -78 -34 -76 -60 C-62 -44 -46 -34 -30 -30 Z M36 -10 C62 -14 78 -34 76 -60 C62 -44 46 -34 30 -30 Z" fill="#eadfc3" />
        <circle cy={-6} r={41} fill="#8f949b" />
        <path d="M0 -47 V35 M-41 -6 H41" stroke={INK} strokeWidth={13} />
        <path d="M0 -46 V34 M-40 -6 H40" stroke="#c39a4e" strokeWidth={8} />
        {[[0, -34], [0, 22], [-28, -6], [28, -6], [0, -6]].map(([x, y]) => (
          <circle key={`${x},${y}`} cx={x} cy={y} r={3.4} fill="#6e552a" strokeWidth={0.72} />
        ))}
        <circle cy={-6} r={41} fill={SHADE} />
      </>
    ),
  },
  wizard: {
    boots: '#2b2036',
    sleeve: '#4b3a78',
    hands: [[-74, -42], [88, -44]],
    behind: (
      <>
        <path d="M92 -126 L84 64" stroke={INK} strokeWidth={14} />
        <path d="M92 -126 L84 64" stroke="#8a6239" strokeWidth={8} />
        <circle cx={92} cy={-130} r={27} fill="#8fe3ff" fillOpacity={0.28} stroke="none" />
        <path d="M92 -148 L105 -130 L92 -112 L79 -130 Z" fill="#8fe3ff" strokeWidth={1.56} />
      </>
    ),
    body: (
      <>
        <Cloak color="#4b3a78" clasp="#8fe3ff" />
        <path d="M-22 -40 C-24 -62 -10 -78 0 -86 C10 -78 24 -62 22 -40 Z" fill="#d9d6d2" strokeWidth={1.56} />
        <circle cy={-6} r={60} fill="#3c2d66" />
        <path d="M-37 -10 C-32 -42 32 -42 37 -10 C40 24 34 48 22 86 C10 66 -34 38 -37 -10 Z" fill="#57458f" />
        <path d="M-37 -10 C-32 -42 32 -42 37 -10 C38 4 -34 6 -37 -10 Z" fill="#c79a4b" strokeWidth={1.56} />
        <path d="M-28 -12 C-22 -34 22 -34 28 -12 C24 0 -24 0 -28 -12 Z" fill="#57458f" strokeWidth={1.2} />
        {[[-40, 20], [40, -38], [6, 30], [-36, -42]].map(([x, y]) => (
          <path key={`${x},${y}`} transform={`translate(${x} ${y})`} d="M0 -8 L2.2 -2.2 L8 0 L2.2 2.2 L0 8 L-2.2 2.2 L-8 0 L-2.2 -2.2 Z" fill="#ffd978" stroke="none" />
        ))}
        <circle cy={-6} r={60} fill={SHADE} />
      </>
    ),
  },
  rogue: {
    boots: '#1f1a18',
    sleeve: '#5a2b2b',
    body: (
      <>
        <Cloak color="#5a2b2b" clasp="#a9adb3" />
        <path d="M-42 -4 C-44 -44 -20 -56 0 -58 C20 -56 44 -44 42 -4 C40 26 18 44 0 70 C-18 44 -40 26 -42 -4 Z" fill="#6d3535" />
        <path d="M-27 -36 C-16 -50 16 -50 27 -36 C16 -28 -16 -28 -27 -36 Z" fill="#160d0a" strokeWidth={1.44} />
        <path d="M0 -28 C2 0 2 34 0 62 M-26 -10 C-26 12 -14 28 -6 44 M26 -10 C26 12 14 28 6 44" fill="none" strokeOpacity={0.45} strokeWidth={1.44} />
        <path d="M-42 -4 C-44 -44 -20 -56 0 -58 C20 -56 44 -44 42 -4 C40 26 18 44 0 70 C-18 44 -40 26 -42 -4 Z" fill={SHADE} />
      </>
    ),
  },
  bartender: {
    boots: '#2a1d14',
    sleeve: '#e9dfca',
    hands: [],
    body: (
      <>
        <path d="M-62 -34 C-44 -58 44 -58 62 -34 C54 -10 -54 -10 -62 -34 Z" fill="#6d4526" />
        <path d="M-100 6 C-104 -32 -58 -48 0 -48 C58 -48 104 -32 100 6 C98 48 50 62 0 62 C-50 62 -98 48 -100 6 Z" fill="#e9dfca" />
        <path d="M-50 -46 C-46 -10 -20 20 0 44 C20 20 46 -10 50 -46 M0 44 V60" fill="none" stroke={INK} strokeWidth={13} />
        <path d="M-50 -45 C-46 -10 -20 20 0 44 C20 20 46 -10 50 -45 M0 44 V58" fill="none" stroke="#6d4526" strokeWidth={9} />
        <path d="M-82 -36 C-66 -46 -52 -44 -48 -36 L-44 48 C-52 60 -72 58 -80 50 Z" fill="#f6efe0" strokeWidth={1.56} />
        <path d="M-80 28 L-45 28 M-80 36 L-45 36" stroke="#a33a2c" strokeWidth={3} />
        <path d="M-100 6 C-104 -32 -58 -48 0 -48 C58 -48 104 -32 100 6 C98 48 50 62 0 62 C-50 62 -98 48 -100 6 Z" fill={SHADE} />
        <path d="M0 -42 C-14 -58 -34 -54 -40 -38 C-28 -40 -14 -34 0 -34 C14 -34 28 -40 40 -38 C34 -54 14 -58 0 -42 Z" fill="#5a3218" strokeWidth={1.56} />
        <circle cy={-6} r={39} fill="#5a3218" />
        <path d="M-28 -24 C-24 -46 24 -46 28 -24 C32 2 20 20 0 20 C-20 20 -32 2 -28 -24 Z" fill={SKIN} strokeWidth={1.2} />
        <path d="M-14 -30 C-8 -36 4 -36 8 -32" fill="none" stroke="#fff3dc" strokeWidth={5} strokeOpacity={0.7} />
        <circle cy={-6} r={39} fill={SHADE} stroke="none" />
      </>
    ),
  },
  bard: {
    boots: '#4a2230',
    sleeve: '#23656b',
    body: (
      <>
        <Cloak color="#23656b" clasp="#ecc878" />
        <g transform="translate(8 40) rotate(38)">
          <path d="M-7 -8 L-5 -104 H5 L7 -8 Z" fill={WOOD_DARK} />
          <path d="M-9 -118 H9 L7 -100 H-7 Z" fill={WOOD_DARK} />
          <path d="M0 -26 C30 -22 42 6 38 30 C34 56 -34 56 -38 30 C-42 6 -30 -22 0 -26 Z" fill="#c4803a" />
          <circle cy={16} r={11} fill="#2a160a" strokeWidth={1.32} />
          <path d="M-3 -100 V38 M3 -100 V38" strokeWidth={0.9} />
          <path d="M-14 40 H14" strokeWidth={4} />
        </g>
        <ellipse cy={-8} rx={43} ry={41} fill="#a8322d" />
        <path d="M-34 -22 C-20 -42 20 -44 34 -24 M-38 0 C-20 -14 22 -14 38 0" fill="none" strokeOpacity={0.45} strokeWidth={1.44} />
        <path d="M22 -30 C46 -34 66 -14 70 14 C52 14 30 0 18 -18 Z" fill="#f0e6cf" strokeWidth={1.44} />
        <path d="M22 -26 C42 -20 58 -6 67 11" fill="none" strokeWidth={1.08} />
        <circle cx={20} cy={-24} r={6} fill="#ecc878" strokeWidth={1.2} />
        <ellipse cy={-8} rx={43} ry={41} fill={SHADE} />
      </>
    ),
  },
  merchant: {
    boots: '#33202c',
    sleeve: '#7a4a63',
    body: (
      <>
        <path d="M-74 26 C-92 78 -48 106 0 104 C48 106 92 78 74 26 Z" fill="#5d3349" />
        <path d="M-38 56 L-46 94 M0 58 V102 M38 56 L46 94" strokeOpacity={0.45} fill="none" />
        <path d={SHOULDERS} fill="#7a4a63" />
        <path d="M-72 -30 C-40 -50 40 -50 72 -30 C64 14 28 40 0 64 C-28 40 -64 14 -72 -30 Z" fill="#d9b25c" strokeWidth={1.56} />
        <path d="M-58 -20 C-46 14 -20 34 0 50 C20 34 46 14 58 -20" fill="none" stroke="#a8322d" strokeWidth={4} />
        <path d={SHOULDERS} fill={SHADE} />
        <circle cy={26} r={21} fill="#2f2019" />
        <path d="M-12 20 C-4 10 10 14 12 26 C10 38 -8 38 -10 28" fill="none" stroke="#6d5140" strokeWidth={1.8} />
        <circle cy={-6} r={38} fill="#3a281f" />
        <path d="M0 -44 V14 M-12 -40 C-24 -20 -22 6 -10 20 M12 -40 C24 -20 22 6 10 20" fill="none" stroke="#6d5140" strokeWidth={1.8} />
        <path d="M-6 12 L30 40" stroke={INK} strokeWidth={6} />
        <path d="M-6 12 L30 40" stroke="#ecc878" strokeWidth={3} />
        <circle cy={-6} r={38} fill={SHADE} stroke="none" />
      </>
    ),
  },
};

const CAT_BODY = (
  <>
    <ellipse rx={27} ry={50} cy={4} fill="#d98436" />
    <path d="M-24 -14 C-12 -8 12 -8 24 -14 M-27 6 C-12 12 12 12 27 6 M-24 26 C-12 32 12 32 24 26" fill="none" stroke="#8f4a1a" strokeWidth={5} />
    <ellipse rx={27} ry={50} cy={4} fill={SHADE} />
    <path d="M-23 -58 L-22 -84 L-4 -72 Z M23 -58 L22 -84 L4 -72 Z" fill="#c5702a" />
    <ellipse cy={-56} rx={26} ry={23} fill="#e0903f" />
    <path d="M-7 -44 V-58 M0 -42 V-60 M7 -44 V-58" stroke="#8f4a1a" strokeWidth={4} />
    <path d="M-16 -74 L-38 -82 M-18 -70 L-40 -70 M16 -74 L38 -82 M18 -70 L40 -70" stroke="#f6e8cc" strokeWidth={0.96} />
    <ellipse cy={-56} rx={26} ry={23} fill={SHADE} />
    <path d="M-4 -80 H4 L0 -75 Z" fill="#d88a83" strokeWidth={0.84} />
  </>
);

/** An arm resting out in front, on the bar or a table. Drawn as the right one. */
function Arm({ color, bare }: { color: string; bare?: boolean }) {
  const arm = 'M74 -6 C82 -44 72 -78 50 -96';
  return (
    <>
      <path d={arm} fill="none" strokeWidth={36} />
      <path d={arm} fill="none" stroke={bare ? SKIN : color} strokeWidth={32} />
      {bare && <path d="M74 -6 C79 -24 80 -36 78 -46" fill="none" stroke={color} strokeWidth={34} />}
      <Hand x={48} y={-98} />
    </>
  );
}

const TRAY_MUGS: Pt[] = [[-20, -14], [21, -12], [-2, 22]];

/**
 * Someone walking, or sitting down. The parts are separate pictures that only
 * slide and turn (styles.css), so nothing has to be redrawn while they move.
 */
export const Person = memo(function Person({ look, sitting = false, mug = null, sips = 0, carrying = 0 }: { look: Look; sitting?: boolean; mug?: number | null; sips?: number; carrying?: number }) {
  const arm = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sips) return;
    // up to the mouth, a good swallow, and back down
    const lift = 'rotate(-41deg) scale(1.05)';
    const a = arm.current?.animate([{ transform: 'none' }, { transform: lift, offset: 0.27 }, { transform: lift, offset: 0.68 }, { transform: 'none' }], { duration: 2600, easing: 'ease-in-out' });
    return () => a?.cancel();
  }, [sips]);
  if (look === 'cat') {
    const paw = <ellipse rx={8} ry={14} fill="#f0dcc0" strokeWidth={1.44} />;
    return (
      <div className="walker-parts cat">
        <Art half={PERSON_ART_HALF} className="foot left"><g transform="translate(-17 -26)">{paw}</g><g transform="translate(17 40)">{paw}</g></Art>
        <Art half={PERSON_ART_HALF} className="foot right"><g transform="translate(17 -26)">{paw}</g><g transform="translate(-17 40)">{paw}</g></Art>
        <Art half={PERSON_ART_HALF} className="tail">
          <path d="M0 48 C4 74 -16 88 -6 118" fill="none" strokeWidth={17} />
          <path d="M0 48 C4 74 -16 88 -6 118" fill="none" stroke="#d98436" strokeWidth={11} />
        </Art>
        <Art half={PERSON_ART_HALF} className="torso">{CAT_BODY}</Art>
      </div>
    );
  }
  const { boots, sleeve, hands = [[-74, -42], [74, -42]], behind, body } = PEOPLE[look];
  const boot = (x: number) => <path d={`M${x - 16} 26 C${x - 18} -10 ${x - 14} -30 ${x} -32 C${x + 14} -30 ${x + 18} -10 ${x + 16} 26 Z`} fill={boots} />;
  const tends = look === 'bartender';
  return (
    <div className="walker-parts">
      <Art half={PERSON_ART_HALF}><Shadow rx={128} ry={112} x={14} y={24} /></Art>
      {!sitting && (
        <>
          <Art half={PERSON_ART_HALF} className="foot left">{boot(-32)}</Art>
          <Art half={PERSON_ART_HALF} className="foot right">{boot(32)}</Art>
        </>
      )}
      {(sitting || tends) && (
        <>
          <Art half={PERSON_ART_HALF} className={tends ? 'arm wipes' : 'arm'}>
            <g transform="scale(-1 1)"><Arm color={sleeve} bare={tends} /></g>
            {tends && <path d="M-76 -106 C-66 -126 -34 -128 -24 -110 C-22 -92 -36 -82 -52 -84 C-68 -82 -80 -92 -76 -106 Z" fill="#f6efe0" strokeWidth={1.44} />}
          </Art>
          <div ref={arm} className="arm lifts">
            <Art half={PERSON_ART_HALF}>
              <Arm color={sleeve} bare={tends} />
              {(mug !== null || (tends && carrying > 0)) && <Mug x={MUG.right} y={-MUG.ahead} level={mug ?? 3} turn={20} />}
            </Art>
          </div>
        </>
      )}
      <Art half={PERSON_ART_HALF} className="torso">
        {!sitting && behind}
        {!sitting && hands.map(([x, y]) => <Hand key={x} x={x} y={y} />)}
        {body}
        {look === 'barmaid' && TRAY_MUGS.slice(0, carrying).map(([x, y], i) => <Mug key={i} x={x} y={y - TRAY_AHEAD} turn={i * 110 - 20} />)}
      </Art>
    </div>
  );
});
