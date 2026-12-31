// The walls of the tavern with their windows and doors, and what stands along
// them. Everything that goes in a wall is drawn as if it were the wall at the
// top of the screen, 0,0 on its inside, with outdoors up the screen, and is then
// turned to where it belongs. Only the door leaves and the light that falls in
// move; `swing` opens a door for a moment.

import { Fragment, memo, type CSSProperties, type ReactNode } from 'react';
import { INK, SHADE, WOOD, WOOD_DARK, WOOD_LIGHT, bitmap, useBitmap } from './roomArt';
import { DOORS, ROOM, UNIT, WALL, type Door, type DoorName } from './roomRoutes';
import { SPOTS } from './roomPets';

const LINE = { stroke: INK, strokeWidth: 2.9, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
/** What you see past the walls. */
const NIGHT = '#0c0a0c';

/** Stones laid in two rows with a timber plate along the inside. */
const STONES = { w: 760, h: WALL } as const;
const stonework = (() => {
  let seed = 19;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tones = ['#544a43', '#5e534b', '#4b423c', '#675b52', '#51483f', '#5a4d48'];
  let out = `<rect width="${STONES.w}" height="${WALL}" fill="#2a211c"/>`;
  for (const [y, h] of [[3, 41], [47, 40]]) {
    // the last stone runs on into the first of the next tile, so there's no seam
    const cuts = [0];
    while (cuts[cuts.length - 1] < STONES.w - 120) cuts.push(cuts[cuts.length - 1] + 52 + rnd() * 62);
    const shift = y === 3 ? 0 : 34;
    cuts.forEach((x, i) => {
      const w = (cuts[i + 1] ?? STONES.w) - x - 4;
      const [a, b, c, d] = Array.from({ length: 4 }, () => rnd() * 5);
      const fill = tones[Math.floor(rnd() * tones.length)];
      for (const at of [x + shift, x + shift - STONES.w]) {
        if (at > STONES.w || at + w < 0) continue;
        out += `<path d="M${at + 5} ${y + a}L${at + w - 5} ${y + b}Q${at + w} ${y} ${at + w} ${y + 7}L${at + w - c} ${y + h - 6}Q${at + w - 3} ${y + h} ${at + w - 9} ${y + h}L${at + 7} ${y + h - d}Q${at} ${y + h} ${at} ${y + h - 8}L${at + a} ${y + 8}Q${at} ${y} ${at + 5} ${y + a}Z" fill="${fill}" stroke="${INK}" stroke-width="2.4"/>`;
        out += `<path d="M${at + 9} ${y + 9}L${at + w * 0.6} ${y + 8}" stroke="#a39282" stroke-opacity=".45" stroke-width="3.4" stroke-linecap="round"/><path d="M${at + w * 0.4} ${y + h * 0.62}l${8 + c * 2} ${d}" stroke="${INK}" stroke-opacity=".5" stroke-width="1.8"/>`;
      }
    });
  }
  out += `<rect x="-5" y="90" width="${STONES.w + 10}" height="${WALL - 90}" fill="#6d4526" stroke="${INK}" stroke-width="2.9"/><path d="M0 95H${STONES.w}" stroke="#b98955" stroke-opacity=".6" stroke-width="2.6"/><path d="M40 102q70 -4 150 0M300 103q90 3 190 -1M560 102q60 4 130 0" stroke="#3a2413" stroke-width="1.8" fill="none"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${STONES.w}" height="${WALL}" viewBox="0 0 ${STONES.w} ${WALL}">${out}</svg>`;
})();
export const wallImage = bitmap(stonework, STONES.w * 2, WALL * 2);

const box = (x: number, y: number, w: number, h: number): CSSProperties => ({ left: x * UNIT, top: y * UNIT, width: w * UNIT, height: h * UNIT });
/** A box around a place in a wall, turned so that outdoors is up. `up` and `down` are how far it reaches out and in. */
const inWall = ({ x, y, out }: Pick<Door, 'x' | 'y' | 'out'>, wide: number, up: number, down: number): CSSProperties => ({
  ...box(x - wide, y - up, wide * 2, up + down),
  transformOrigin: `50% ${(up / (up + down)) * 100}%`,
  transform: `rotate(${out}deg)`,
});

/** The four walls in pieces, from doorway to doorway: along the inside, `from` … `to` from the middle of the wall. */
const WALLS = ([[0, ROOM.w, ROOM.x + ROOM.w / 2, ROOM.y], [180, ROOM.w, ROOM.x + ROOM.w / 2, ROOM.y + ROOM.h], [-90, ROOM.h, ROOM.x, ROOM.y + ROOM.h / 2], [90, ROOM.h, ROOM.x + ROOM.w, ROOM.y + ROOM.h / 2]] as const).flatMap(([out, length, x, y]) => {
  const a = (out * Math.PI) / 180;
  const along = (d: Door) => (d.x - x) * Math.cos(a) + (d.y - y) * Math.sin(a);
  const gaps = Object.values(DOORS).filter((d) => d.out === out).map((d) => [along(d) - d.half, along(d) + d.half]).sort((p, q) => p[0] - q[0]);
  const edges = [-length / 2, ...gaps.flat(), length / 2];
  return Array.from({ length: edges.length / 2 }, (_, i) => {
    const [from, to] = [edges[i * 2], edges[i * 2 + 1]];
    const mid = (from + to) / 2;
    return { x: x + mid * Math.cos(a), y: y + mid * Math.sin(a), out, long: to - from };
  });
});

const WINDOWS: Pick<Door, 'x' | 'y' | 'out'>[] = [
  { x: -420, y: ROOM.y, out: 0 },
  { x: 1890, y: ROOM.y, out: 0 },
  { x: -40, y: ROOM.y + ROOM.h, out: 180 },
  { x: 2050, y: ROOM.y + ROOM.h, out: 180 },
  { x: ROOM.x + ROOM.w, y: 420, out: 90 },
];

function Window({ plant }: { plant: boolean }) {
  return (
    <svg viewBox="-170 -120 340 130" {...LINE}>
      <rect x={-150} y={-WALL} width={300} height={WALL} fill="#39424f" />
      {/* snow on the sill outside, the leaded panes, and the deep sill inside */}
      <path d={`M-150 -${WALL} H150 V-84 C110 -74 80 -90 40 -80 C0 -72 -50 -88 -90 -78 C-120 -72 -140 -80 -150 -84 Z`} fill="#c3d0e0" stroke="none" />
      <rect x={-150} y={-62} width={300} height={62} fill={WOOD} />
      <path d="M-140 -40 q80 -5 150 0 M-60 -18 q90 5 190 0" fill="none" stroke={WOOD_DARK} strokeWidth={2} />
      <path d="M-150 -66 H150" strokeWidth={17} />
      <path d="M-148 -66 H148" stroke="#9fc3dd" strokeWidth={10} />
      <path d="M-148 -69 H148" stroke="#e6f5ff" strokeWidth={3} />
      <path d="M-100 -73 V-59 M-50 -73 V-59 M0 -76 V-56 M50 -73 V-59 M100 -73 V-59" strokeWidth={5} />
      {[-1, 1].map((side) => (
        <g key={side} transform={`scale(${side} 1)`}>
          <rect x={146} y={-WALL - 4} width={18} height={WALL + 10} fill={WOOD_LIGHT} />
          {/* a curtain, drawn aside */}
          <path d="M144 -52 C130 -48 118 -54 108 -44 C102 -34 108 -20 118 -22 C128 -16 138 -22 144 -14 Z" fill="#7a2f2a" />
          <path d="M136 -48 V-20 M124 -48 V-22 M114 -44 V-26" fill="none" strokeWidth={1.8} strokeOpacity={0.6} />
        </g>
      ))}
      {plant ? (
        <g transform="translate(-34 -29)">
          <circle r={19} fill="#a35a35" />
          <circle r={14} fill="#33211a" strokeWidth={1.8} />
          {[0, 51, 103, 154, 206, 257, 309].map((a, i) => (
            <path key={a} transform={`rotate(${a})`} d={`M0 2 C-9 -8 -8 -${20 + (i % 3) * 4} 0 -${27 + (i % 3) * 4} C8 -${20 + (i % 3) * 4} 9 -8 0 2 Z`} fill={i % 2 ? '#5f7f35' : '#4c6b30'} strokeWidth={1.7} />
          ))}
        </g>
      ) : (
        <g transform="translate(40 -30)">
          <rect x={-34} y={-15} width={50} height={32} rx={3} fill="#5a2b2b" transform="rotate(-8)" />
          <rect x={-29} y={-11} width={42} height={24} fill="#e8dabb" strokeWidth={1.5} transform="rotate(4)" />
          <rect x={-30} y={-14} width={46} height={29} rx={3} fill="#2f5a56" transform="rotate(5)" />
          <path d="M-22 -9 L10 -6 M-24 9 L8 12" stroke="#d8a94a" strokeWidth={2} />
        </g>
      )}
    </svg>
  );
}

/** What's through each doorway. */
const BEYOND: Record<DoorName, ReactNode> = {
  front: (
    <>
      <ellipse cy={-150} rx={330} ry={210} fill="url(#wall-snow)" stroke="none" />
      {/* footprints, coming and going */}
      {[[-70, -150, -8], [-42, -182, -4], [-74, -214, -10], [-44, -246, -6], [66, -138, 188], [40, -172, 184], [70, -204, 190], [46, -238, 186]].map(([x, y, a]) => (
        <path key={y} transform={`translate(${x} ${y}) rotate(${a})`} d="M-9 14 C-11 0 -11 -14 0 -16 C11 -14 11 0 9 14 Z M-8 18 H8 V27 H-8 Z" fill="#5c6b80" fillOpacity={0.65} stroke="none" />
      ))}
    </>
  ),
  back: (
    <>
      <ellipse cy={-140} rx={320} ry={200} fill="url(#wall-snow)" stroke="none" opacity={0.6} />
      {[[-150, -140], [-92, -152], [-36, -138], [24, -150], [84, -138], [142, -150], [-120, -186], [-62, -192], [0, -184], [58, -194], [118, -184]].map(([x, y], i) => (
        <ellipse key={i} cx={x} cy={y} rx={27} ry={17} fill={i % 2 ? '#454955' : '#535866'} stroke="#15151b" fillOpacity={0.8} strokeOpacity={0.7} />
      ))}
    </>
  ),
  // stairs going up
  rooms: (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <rect x={-190} y={-WALL - 44 - i * 42} width={380} height={44} fill={['#6d4a2c', '#7a5433', '#6d4a2c', '#5c3e25', '#452e1c'][i]} />
          <path d={`M-186 ${-WALL - 6 - i * 42} H186`} stroke="#c49a62" strokeOpacity={0.5 - i * 0.1} strokeWidth={4} />
          <rect x={-90} y={-WALL - 44 - i * 42} width={180} height={44} fill="#5a231e" fillOpacity={0.85} strokeWidth={1.6} />
        </g>
      ))}
      <rect x={-205} y={-WALL - 240} width={410} height={240} fill="url(#wall-away)" stroke="none" />
    </>
  ),
  kitchen: (
    <>
      <rect x={-190} y={-WALL - 220} width={380} height={220} fill="#6d4030" stroke="none" />
      <path d={[0, 1, 2, 3].map((i) => `M-190 ${-WALL - 12 - i * 52} H190`).join(' ') + [0, 1, 2, 3, 4, 5].map((i) => `M${-160 + i * 64} -${WALL} V-${WALL + 220}`).join(' ')} stroke="#3a1f16" strokeWidth={3} />
      <rect x={-205} y={-WALL - 240} width={410} height={240} fill="url(#wall-away)" stroke="none" />
    </>
  ),
};

/** The doorway: what's outside, the sill, the posts and a mat. */
function Doorway({ name }: { name: DoorName }) {
  const { half } = DOORS[name];
  const outdoors = name === 'front' || name === 'back';
  return (
    <svg viewBox={`${-half - 160} -360 ${half * 2 + 320} 530`} {...LINE}>
      {BEYOND[name]}
      <rect x={-half - 4} y={-WALL} width={half * 2 + 8} height={WALL} fill={outdoors ? '#6b625a' : WOOD_DARK} />
      <path d={outdoors ? `M${-half * 0.35} -${WALL} V0 M${half * 0.42} -${WALL} V0` : `M-${half} -74 H${half} M-${half} -36 H${half}`} strokeWidth={2.2} />
      <path d={`M${-half + 14} -${WALL - 9} H${half - 14}`} stroke="#d9c7ae" strokeOpacity={0.3} strokeWidth={5} />
      {outdoors && (
        <g>
          <rect x={-128} y={26} width={256} height={112} rx={5} fill="#7b6238" />
          <rect x={-114} y={39} width={228} height={86} fill="none" stroke="#3a2a16" strokeWidth={5} />
          <path d={Array.from({ length: 30 }, (_, i) => `M${-122 + i * 8.4} 30 V134`).join(' ')} stroke="#3a2a16" strokeOpacity={0.38} strokeWidth={2} />
          <path d="M-56 84 L-28 62 L0 84 L28 62 L56 84 L28 106 L0 84 L-28 106 Z" fill="none" stroke="#3a2a16" strokeWidth={5} />
        </g>
      )}
      {[-1, 1].map((side) => (
        <g key={side} transform={`translate(${side * (half + 20)} 0)`}>
          <rect x={-24} y={-WALL - 10} width={48} height={WALL + 24} rx={5} fill={WOOD_LIGHT} />
          <path d={`M-8 -${WALL} C-4 -80 -12 -50 -7 0 M8 -${WALL - 6} C12 -70 5 -40 9 4`} fill="none" stroke={WOOD_DARK} strokeWidth={2.2} />
          <rect x={-24} y={-WALL - 10} width={48} height={WALL + 24} rx={5} fill={SHADE} />
          {[-WALL + 6, -2].map((y) => (
            <g key={y}>
              <rect x={-27} y={y - 9} width={54} height={18} rx={4} fill="#56524f" />
              <circle cy={y} r={4.6} fill="#a7a39d" strokeWidth={1.6} />
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}

/** One half of a door, seen from above: its hinge is on the left. */
const LEAF = { thick: 36, knob: 18 } as const;
const Leaf = ({ long }: { long: number }) => {
  const h = LEAF.thick / 2 + LEAF.knob;
  return (
    <svg viewBox={`-6 ${-h} ${long + 12} ${h * 2}`} {...LINE}>
      {[-1, 1].map((side) => (
        <g key={side} transform={`translate(${long - 34} ${side * 18}) scale(1 ${side})`}>
          <path d="M-13 0 C-13 15 13 15 13 0" fill="none" strokeWidth={10} />
          <path d="M-13 0 C-13 15 13 15 13 0" fill="none" stroke="#c39a4e" strokeWidth={5} />
        </g>
      ))}
      <rect y={-18} width={long} height={36} rx={4} fill="#7a4d2b" />
      <path d={`M6 -11 H${long - 6}`} stroke="#c18f5a" strokeOpacity={0.7} strokeWidth={4} />
      <path d={`M10 4 H${long * 0.6} M${long * 0.4} 11 H${long - 14}`} stroke="#4a2c18" strokeWidth={2} />
      {[22, long * 0.56].map((x) => (
        <g key={x}>
          <rect x={x} y={-20.5} width={16} height={41} rx={2} fill="#56524f" />
          <circle cx={x + 8} cy={-10} r={3.2} fill="#a7a39d" strokeWidth={1.3} />
          <circle cx={x + 8} cy={10} r={3.2} fill="#a7a39d" strokeWidth={1.3} />
        </g>
      ))}
    </svg>
  );
};

/** Here and not in styles.css, or the room's picture (roomPicture.ts) would miss it. */
const MOONLIGHT = 'radial-gradient(ellipse 50% 100% at 50% 0, rgba(150, 186, 232, 0.2), rgba(130, 166, 220, 0.08) 50%, transparent 100%)';

/** It's dark outside, as far as you can see past the walls. */
export function Night() {
  const past = WALL + 1500;
  return <div style={{ ...box(ROOM.x - past, ROOM.y - past, ROOM.w + past * 2, ROOM.h + past * 2), boxSizing: 'border-box', border: `${1500 * UNIT}px solid ${NIGHT}` }} />;
}

/** The walls and all that never moves in them. Part of a `.room-layer`. */
export const Walls = memo(function Walls() {
  const stones = useBitmap(wallImage);
  const [x, y, w, h] = [ROOM.x - WALL, ROOM.y - WALL, ROOM.w + WALL * 2, ROOM.h + WALL * 2];
  return (
    <>
      {WALLS.map((s) => (
        <div
          key={`${s.x},${s.y}`}
          style={{ ...inWall(s, s.long / 2, WALL, 0), backgroundColor: '#544a43', backgroundImage: stones ?? undefined, backgroundSize: `${STONES.w * UNIT}px ${WALL * UNIT}px` }}
        />
      ))}
      {[[x, y], [x + w - WALL, y], [x, y + h - WALL], [x + w - WALL, y + h - WALL]].map(([cx, cy]) => (
        <div key={`${cx},${cy}`} style={box(cx - 8, cy - 8, WALL + 16, WALL + 16)}>
          <svg viewBox="-63 -63 126 126" {...LINE}>
            <rect x={-60} y={-60} width={120} height={120} rx={9} fill="#5e534b" />
            <rect x={-44} y={-44} width={88} height={88} rx={6} fill="#6f6359" />
            <path d="M-36 -34 H10 M-36 -34 V4" stroke="#b3a291" strokeOpacity={0.5} strokeWidth={5} />
            <path d="M12 -10 L26 8 L20 26" fill="none" strokeWidth={1.8} strokeOpacity={0.6} />
            <rect x={-60} y={-60} width={120} height={120} rx={9} fill={SHADE} />
          </svg>
        </div>
      ))}
      {WINDOWS.map((s, i) => (
        <Fragment key={`${s.x},${s.y}`}>
          <div style={{ ...inWall(s, 260, 0, 460), background: MOONLIGHT }} />
          <div style={inWall(s, 170, 120, 10)}><Window plant={i % 2 === 0} /></div>
        </Fragment>
      ))}
      <svg width={0} height={0} style={{ width: 0, height: 0 }}>
        <defs>
          <radialGradient id="wall-snow">
            <stop offset="0" stopColor="#a9b9cf" stopOpacity="0.95" />
            <stop offset="0.5" stopColor="#74859d" stopOpacity="0.6" />
            <stop offset="1" stopColor="#39455a" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="wall-away" x1="0" x2="0" y1="1" y2="0">
            <stop offset="0" stopColor={NIGHT} stopOpacity="0" />
            <stop offset="0.9" stopColor={NIGHT} />
          </linearGradient>
        </defs>
      </svg>
      {(Object.keys(DOORS) as DoorName[]).map((name) => (
        <div key={name} style={inWall(DOORS[name], DOORS[name].half + 160, 360, 170)}><Doorway name={name} /></div>
      ))}
      <Belongings />
    </>
  );
});

/** Things along the walls, and what belongs to the animals. */
function Belongings() {
  const [cushion, , basket] = SPOTS;
  return (
    <>
      {/* coats by the front door */}
      <div style={box(930, ROOM.y - 14, 330, 74)}>
        <svg viewBox="0 -14 330 74" {...LINE}>
          <rect x={4} y={-8} width={322} height={15} rx={4} fill={WOOD_LIGHT} />
          {([['#4d6338', 48], ['#6a3331', 126], ['#33445c', 204], ['#7a5a35', 282]] as const).map(([fill, x]) => (
            <g key={x} transform={`translate(${x} 4)`}>
              <path d="M-34 2 C-38 20 -30 40 -20 47 C-12 40 -8 50 0 48 C10 52 14 42 22 46 C32 38 38 20 33 2 C20 -8 -20 -8 -34 2 Z" fill={fill} />
              <path d="M-18 4 C-22 20 -18 32 -14 42 M0 6 V44 M17 4 C21 20 18 32 15 42" fill="none" strokeWidth={1.9} strokeOpacity={0.6} />
              <path d="M-26 8 C-29 20 -25 30 -20 38" fill="none" stroke="#fff0d0" strokeOpacity={0.3} strokeWidth={5} />
              <circle cy={-3} r={6} fill="#c39a4e" strokeWidth={1.8} />
            </g>
          ))}
        </svg>
      </div>
      {/* a bench under the window */}
      <div style={box(-330, 1372, 600, 150)}>
        <svg viewBox="-10 -6 600 150" {...LINE}>
          <rect x={6} y={8} width={576} height={130} rx={8} fill="#1c1c1c" fillOpacity={0.35} stroke="none" />
          <rect width={576} height={122} rx={7} fill={WOOD_DARK} />
          <rect x={6} y={6} width={564} height={50} rx={4} fill={WOOD_LIGHT} />
          <rect x={6} y={62} width={564} height={52} rx={4} fill={WOOD} />
          <path d="M30 24 q120 -6 240 0 M300 40 q110 6 230 0 M50 84 q150 6 260 0 M340 98 q90 -6 200 0" fill="none" stroke={WOOD_DARK} strokeWidth={2.2} />
          <path d="M36 14 C70 6 150 6 178 14 C186 40 186 80 178 106 C150 114 70 114 36 106 C28 80 28 40 36 14 Z" fill="#7a2f2a" />
          <path d="M50 24 C80 18 130 18 162 24 M46 60 H170 M50 96 C80 102 130 102 162 96" fill="none" stroke="#d9b25c" strokeWidth={3} strokeOpacity={0.75} />
          <path d="M36 14 C70 6 150 6 178 14 C186 40 186 80 178 106 C150 114 70 114 36 106 C28 80 28 40 36 14 Z" fill={SHADE} />
          <rect width={576} height={122} rx={7} fill={SHADE} stroke="none" />
        </svg>
      </div>
      {/* firewood */}
      <div style={box(ROOM.x + 14, 1240, 300, 270)}>
        <svg viewBox="0 0 300 270" {...LINE}>
          <rect x={14} y={18} width={272} height={250} rx={14} fill="#1c1c1c" fillOpacity={0.4} stroke="none" />
          {[[8, 14, 0], [4, 62, 1], [12, 110, 2], [2, 158, 0], [10, 206, 1], [36, 38, 2], [24, 88, 0], [40, 136, 1], [28, 184, 2]].map(([x, y, k], i) => (
            <g key={i} transform={`translate(${x} ${y}) rotate(${[1.5, -2, 0.5][k]})`}>
              <rect width={238} height={46} rx={9} fill={['#6b4a30', '#5c3f29', '#75543a'][k]} />
              <path d="M16 13 q70 -5 130 0 M40 30 q80 6 150 -1 M170 12 l24 2" fill="none" stroke="#33200f" strokeWidth={2.4} />
              <path d="M12 7 H200" stroke="#c49a72" strokeOpacity={0.4} strokeWidth={3.6} />
              <ellipse cx={236} cy={23} rx={9} ry={21} fill="#c79a62" />
              <ellipse cx={236} cy={23} rx={4.5} ry={11} fill="none" stroke="#7d5231" strokeWidth={2} />
            </g>
          ))}
        </svg>
      </div>
      {/* the cat's cushion */}
      <div style={{ ...box(cushion.x - 125, cushion.y - 125, 250, 250) }}>
        <svg viewBox="-125 -125 250 250" {...LINE}>
          <circle cx={5} cy={9} r={112} fill="#1c1c1c" fillOpacity={0.35} stroke="none" />
          <path d="M-84 -80 C-40 -100 40 -100 84 -80 C102 -40 102 40 84 80 C40 100 -40 100 -84 80 C-102 40 -102 -40 -84 -80 Z" fill="#35574f" />
          <path d="M-68 -66 C-30 -80 30 -80 68 -66 C80 -30 80 30 68 66 C30 80 -30 80 -68 66 C-80 30 -80 -30 -68 -66 Z" fill="none" stroke="#d9b25c" strokeWidth={4} strokeDasharray="9 7" />
          <path d="M-84 -80 C-40 -100 40 -100 84 -80 C102 -40 102 40 84 80 C40 100 -40 100 -84 80 C-102 40 -102 -40 -84 -80 Z" fill={SHADE} />
          {[[-86, -82], [86, -82], [86, 82], [-86, 82]].map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={10} fill="#d9b25c" />)}
        </svg>
      </div>
      {/* the dogs' basket, and their bowls */}
      <div style={box(basket.x - 175, basket.y - 165, 480, 330)}>
        <svg viewBox="-175 -165 480 330" {...LINE}>
          <ellipse cx={8} cy={13} rx={160} ry={142} fill="#1c1c1c" fillOpacity={0.35} stroke="none" />
          <ellipse rx={158} ry={140} fill="#8a6236" />
          <ellipse rx={143} ry={125} fill="none" stroke="#c49a5e" strokeWidth={9} strokeDasharray="17 11" />
          <ellipse rx={125} ry={107} fill="#4a2c18" />
          <path d="M-112 -10 C-114 -70 -50 -98 6 -94 C70 -96 118 -56 112 4 C114 66 52 98 -6 93 C-70 96 -116 56 -112 -10 Z" fill="#8a4038" />
          <path d="M-80 -40 C-50 -30 -40 -10 -60 20 M60 -66 C40 -40 60 -20 84 -16 M30 72 C40 50 70 46 82 40" fill="none" strokeWidth={2} strokeOpacity={0.5} />
          <ellipse rx={158} ry={140} fill={SHADE} stroke="none" />
          {([[226, -66, '#5f86a5'], [240, 22, '#7a4a2a']] as const).map(([x, y, fill]) => (
            <g key={y} transform={`translate(${x} ${y})`}>
              <circle cx={3} cy={6} r={41} fill="#1c1c1c" fillOpacity={0.35} stroke="none" />
              <circle r={39} fill="#8f8b86" />
              <circle r={28} fill={fill} />
              <path d="M-16 -12 C-10 -20 2 -22 10 -18" fill="none" stroke="#ffffff" strokeOpacity={0.55} strokeWidth={4} />
              <circle r={39} fill={SHADE} stroke="none" />
            </g>
          ))}
        </svg>
      </div>
    </>
  );
}

/** The doors themselves, and the light they let in. Over the walls, under the people. */
export const Doors = memo(function Doors() {
  return (Object.keys(DOORS) as DoorName[]).map((name) => {
    const { half } = DOORS[name];
    const [long, high] = [half * UNIT, (LEAF.thick + LEAF.knob * 2) * UNIT];
    return (
      <div key={name} className={`room-door to-${name}`} data-door={name} style={inWall(DOORS[name], half, WALL, 460)}>
        <div className="door-light" style={{ left: -140 * UNIT, right: -140 * UNIT, top: WALL * UNIT, bottom: 0 }} />
        {(['left', 'right'] as const).map((side) => (
          <div key={side} className={`door-leaf ${side}`} style={{ width: long, height: high, top: (WALL / 2) * UNIT - high / 2, [side]: 0 }}>
            <Leaf long={half} />
          </div>
        ))}
      </div>
    );
  });
});

/** How long before the middle of someone is in the doorway it starts to open (a beard gets there well before that), and how long it takes to open, stays open and takes to shut. */
/** How long before anyone gets there it opens, and how long it takes to. */
export const DOOR_MS = { lead: 1300, open: 560, held: 1500, shut: 1000 } as const;
const { lead: LEAD, open: OPEN, held: HELD, shut: SHUT } = DOOR_MS;
/** Opens a door outwards for whoever is in the doorway `at` ms from now. If it's open already, it stays open longer. */
export function swing(root: HTMLElement | null, name: DoorName, at: number): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    const door = root?.querySelector(`[data-door=${name}]`);
    if (!door) return;
    const total = OPEN + HELD + SHUT;
    const move = (el: Element | null, key: 'transform' | 'opacity', open: string, bounce: string) => {
      if (!el) return;
      const now = getComputedStyle(el)[key];
      const before = el.getAnimations();
      el.animate(
        [{ [key]: now, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' }, { [key]: open, offset: OPEN / total }, { [key]: open, offset: (OPEN + HELD) / total, easing: 'cubic-bezier(0.5, 0, 0.7, 1)' }, { [key]: bounce, offset: 0.9 }, {}],
        { duration: total },
      );
      before.forEach((a) => a.cancel());
    };
    move(door.querySelector('.left'), 'transform', 'rotate(-98deg)', 'rotate(5deg)');
    move(door.querySelector('.right'), 'transform', 'rotate(98deg)', 'rotate(-5deg)');
    move(door.querySelector('.door-light'), 'opacity', '1', '0.12');
  }, Math.max(0, at - LEAD));
}
