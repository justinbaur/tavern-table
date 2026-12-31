// Pictures of the animals in the tavern (roomPets.ts decides what they do).
// Same rules as roomPeople.tsx: from straight above, face up the screen, centred
// on 0,0, and the parts that move are pictures of their own.

import { memo, useEffect, useRef, type ReactNode } from 'react';
import { REDUCED } from './TableLife';
import { Art, INK, PERSON_ART_HALF, SHADE, Shadow } from './roomArt';
import { Hand } from './roomPeople';
import { PET_SIZE, type PetKind, type Pose } from './roomPets';

const FINE = { fill: 'none', strokeWidth: 1.4 } as const;
const half = PERSON_ART_HALF;

interface Coat {
  coat: string;
  dark: string;
  light: string;
  /** Strokes in the fur where the light catches it. */
  shine: string;
  ears: 'long' | 'folded' | 'pricked' | 'cat';
  collar?: string;
}
const COATS: Record<PetKind, Coat> = {
  cat: { coat: '#d98436', dark: '#8f4a1a', light: '#f6e4c6', shine: '#ffc98a', ears: 'cat' },
  hound: { coat: '#85705c', dark: '#54443a', light: '#b5a089', shine: '#d8c4a8', ears: 'long', collar: '#8a3a2b' },
  collie: { coat: '#463b37', dark: '#2a2220', light: '#efe6d6', shine: '#a8968b', ears: 'folded', collar: '#3b5f86' },
  terrier: { coat: '#c48a4e', dark: '#5e4230', light: '#f3e2c2', shine: '#f3c890', ears: 'pricked', collar: '#3f7a4a' },
};

/** Its neck at 0,14 and its nose up the screen. */
function Head({ c, asleep }: { c: Coat; asleep?: boolean }) {
  if (c.ears === 'cat') {
    return (
      <>
        <path d="M-24 -4 L-25 -32 L-6 -19 Z M24 -4 L25 -32 L6 -19 Z" fill="#c5702a" />
        <path d="M-20 -10 L-21 -25 L-11 -18 Z M20 -10 L21 -25 L11 -18 Z" fill="#d99a88" stroke="none" />
        <path d="M-27 2 C-28 -14 -14 -23 0 -23 C14 -23 28 -14 27 2 C26 18 14 23 0 23 C-14 23 -26 18 -27 2 Z" fill={c.coat} />
        <path d="M-9 -20 C-7 -10 7 -10 9 -20 C5 -25 -5 -25 -9 -20 Z" fill={c.light} strokeWidth={1.1} />
        <path d="M-8 -4 V10 M0 -6 V14 M8 -4 V10 M-25 2 L-16 4 M25 2 L16 4" stroke={c.dark} strokeWidth={3.6} />
        <path d="M-12 -18 L-36 -25 M-13 -15 L-38 -15 M12 -18 L36 -25 M13 -15 L38 -15" stroke="#fdf3dc" strokeWidth={1} />
        {asleep ? <path d="M-17 -9 q4 -4 8 -1 M17 -9 q-4 -4 -8 -1" {...FINE} strokeWidth={2} /> : <path d="M-14 -11 l4 -3 M14 -11 l-4 -3" stroke={INK} strokeWidth={3.4} />}
        <path d="M-4 -25 H4 L0 -20 Z" fill="#d88a83" strokeWidth={0.9} />
        <path d="M-27 2 C-28 -14 -14 -23 0 -23 C14 -23 28 -14 27 2 C26 18 14 23 0 23 C-14 23 -26 18 -27 2 Z" fill={SHADE} stroke="none" />
      </>
    );
  }
  const skull = 'M-23 3 C-26 -13 -15 -21 -12 -30 C-10 -43 10 -43 12 -30 C15 -21 26 -13 23 3 C21 20 -21 20 -23 3 Z';
  const ear = {
    long: <path d="M-18 -8 C-34 -14 -46 2 -42 24 C-39 34 -29 32 -26 22 C-23 12 -18 6 -16 0 Z" fill={c.dark} />,
    folded: <path d="M-14 -10 C-24 -16 -36 -10 -37 4 C-30 6 -28 14 -21 12 C-17 6 -14 0 -14 -10 Z" fill={c.coat} />,
    pricked: <path d="M-10 -8 L-31 -21 C-33 -6 -28 6 -19 11 Z" fill={c.dark} />,
  }[c.ears];
  return (
    <>
      <path d={skull} fill={c.coat} />
      {/* a lighter muzzle, and a blaze up the forehead */}
      <path d="M-12 -28 C-10 -43 10 -43 12 -28 C10 -20 5 -18 4 -8 C3 2 2 8 0 14 C-2 8 -3 2 -4 -8 C-5 -18 -10 -20 -12 -28 Z" fill={c.light} strokeWidth={1.1} />
      {ear}
      <g transform="scale(-1 1)">{ear}</g>
      {c.ears === 'long' && <path d="M-34 4 C-36 12 -34 20 -32 25" {...FINE} stroke={c.shine} strokeOpacity={0.6} strokeWidth={2.4} />}
      <path d="M-14 6 C-10 12 -6 14 -3 15 M14 6 C11 11 8 13 5 14" {...FINE} stroke={c.shine} strokeOpacity={0.6} strokeWidth={2.4} />
      {asleep ? <path d="M-15 -15 q4 3 7 -1 M15 -15 q-4 3 -7 -1" {...FINE} strokeWidth={2} /> : dots([[-11, -16], [11, -16]], 3.1, INK)}
      <path d="M-6 -38 C-6 -43 6 -43 6 -38 C5 -34 2 -33 0 -33 C-2 -33 -5 -34 -6 -38 Z" fill="#1a1110" />
      <path d="M-3 -40 h3" stroke="#ffffff" strokeOpacity={0.6} strokeWidth={1.6} />
      <path d={skull} fill={SHADE} stroke="none" />
    </>
  );
}
const dots = (at: [number, number][], r: number, fill: string) => at.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={fill} strokeWidth={0.8} />);

const TRUNK = 'M-23 -60 C-38 -46 -36 -22 -29 0 C-26 14 -33 26 -33 42 C-32 62 -17 73 0 73 C17 73 32 62 33 42 C33 26 26 14 29 0 C36 -22 38 -46 23 -60 C14 -68 -14 -68 -23 -60 Z';
/** Shoulders to rump. */
function Trunk({ c }: { c: Coat }) {
  return (
    <>
      <path d={TRUNK} fill={c.coat} />
      {c.ears === 'cat' ? (
        <path d="M-30 -38 C-16 -30 16 -30 30 -38 M-27 -16 C-16 -8 16 -8 27 -16 M-23 6 C-14 13 14 13 23 6 M-26 28 C-16 36 16 36 26 28 M-26 50 C-12 57 12 57 26 50 M0 -50 V62" fill="none" stroke={c.dark} strokeWidth={5} />
      ) : (
        <>
          <path d="M-17 -34 C-26 -10 -24 20 -18 42 C-8 58 8 58 18 42 C24 20 26 -10 17 -34 C8 -42 -8 -42 -17 -34 Z" fill={c.dark} stroke="none" />
          {c.ears === 'folded' && <path d="M-28 -56 C-34 -42 -30 -34 -20 -30 C-8 -24 8 -24 20 -30 C30 -34 34 -42 28 -56 C16 -68 -16 -68 -28 -56 Z" fill={c.light} strokeWidth={1.2} />}
          <path d="M-24 -20 l-3 9 M-26 4 l-2 10 M-26 30 l3 9 M24 -20 l3 9 M26 4 l2 10 M26 30 l-3 9 M-8 60 l3 8 M8 60 l-3 8 M-12 -20 l1 10 M10 -8 l-1 10 M-6 12 l1 10 M8 30 l-2 9 M-14 34 l3 8" {...FINE} strokeOpacity={0.7} strokeWidth={1.7} />
        </>
      )}
      <path d="M-21 -46 C-27 -22 -24 2 -24 24 M-10 -28 C-13 -10 -12 8 -11 22" {...FINE} stroke={c.shine} strokeOpacity={0.55} strokeWidth={4} />
      <path d={TRUNK} fill={SHADE} />
      {c.collar && (
        <>
          <path d="M-21 -60 C-10 -52 10 -52 21 -60" stroke={INK} strokeWidth={11} fill="none" />
          <path d="M-21 -60 C-10 -52 10 -52 21 -60" stroke={c.collar} strokeWidth={7} fill="none" />
        </>
      )}
    </>
  );
}

/** From where it joins the body, at 0,0, down the screen. */
function Tail({ c }: { c: Coat }) {
  const d = c.ears === 'long' ? 'M0 -4 C6 20 -8 36 0 62' : c.ears === 'pricked' ? 'M0 -4 C2 8 -2 18 2 30' : 'M0 -4 C6 18 -14 36 -4 64';
  const w = c.ears === 'folded' ? 17 : c.ears === 'long' ? 9 : 11;
  return (
    <>
      <path d={d} fill="none" strokeWidth={w + 5} />
      <path d={d} fill="none" stroke={c.coat} strokeWidth={w} />
      {c.ears === 'folded' && <path d="M-7 50 C-8 56 -6 60 -4 64" fill="none" stroke={c.light} strokeWidth={w - 2} />}
      {c.ears === 'cat' && <path d="M-3 22 l7 3 M-9 34 l9 3 M-13 46 l9 1" stroke={c.dark} strokeWidth={3.6} />}
    </>
  );
}

const Paw = ({ x, y, c, turn = 0 }: { x: number; y: number; c: Coat; turn?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <path d="M-9 14 C-11 -6 -9 -17 0 -17 C9 -17 11 -6 9 14 Z" fill={c.light} strokeWidth={1.5} />
    <path d="M-3 -16 V-9 M3 -16 V-9" {...FINE} strokeWidth={1.2} />
  </g>
);

/** Round the outside of a curled-up one. */
function CurledTail({ c }: { c: Coat }) {
  const d = 'M-6 56 C-48 74 -92 46 -78 -4';
  const w = { cat: 13, folded: 20, long: 11, pricked: 12 }[c.ears];
  return (
    <>
      <path d={d} fill="none" strokeWidth={w + 5} />
      <path d={d} fill="none" stroke={c.coat} strokeWidth={w} />
      {c.ears === 'cat' ? <path d="M-34 54 l-3 13 M-54 46 l-9 10 M-69 30 l-12 5 M-74 12 l-13 0" stroke={c.dark} strokeWidth={4} /> : <path d="M-79 14 C-81 8 -80 2 -78 -4" fill="none" stroke={c.light} strokeWidth={w - 2} />}
    </>
  );
}
/** Curled up asleep: the back goes round on the right, and the head (drawn over it) lies on the hind legs. */
function Curled({ c }: { c: Coat }) {
  const body = 'M-22 -60 C22 -76 68 -46 68 2 C68 46 30 70 -10 64 C-36 60 -52 46 -52 28 C-40 10 -36 -4 -52 -20 C-54 -40 -42 -54 -22 -60 Z';
  return (
    <>
      <path d={body} fill={c.coat} />
      {c.ears === 'cat' ? (
        <path d="M-2 -60 C-5 -52 -4 -44 0 -38 M20 -59 C16 -52 16 -44 18 -36 M41 -46 C35 -40 32 -34 32 -26 M57 -24 C48 -21 42 -16 40 -8 M63 4 C54 4 46 8 42 14 M56 32 C50 30 42 30 36 34" fill="none" stroke={c.dark} strokeWidth={5.4} />
      ) : (
        <path d="M2 -62 C42 -62 62 -30 58 6 C54 38 28 54 12 50 C34 28 36 -10 2 -34 C-6 -42 -6 -56 2 -62 Z" fill={c.dark} stroke="none" />
      )}
      {c.ears === 'folded' && <path d="M-52 -22 C-54 -40 -42 -54 -22 -60 C-6 -56 0 -40 -8 -24 C-14 -10 -30 -4 -42 -6 C-44 -12 -48 -18 -52 -22 Z" fill={c.light} strokeWidth={1.4} />}
      {/* the haunch, and the feet under the chin */}
      <path d="M44 44 C46 14 14 4 -4 22" {...FINE} strokeWidth={2.2} />
      <path d="M14 38 C-4 28 -26 32 -34 42 C-32 54 -8 58 10 54 Z" fill={c.light} strokeWidth={1.5} />
      <path d="M-26 40 V48 M-19 38 V49" {...FINE} strokeWidth={1.2} />
      <path d="M8 -62 C38 -58 58 -34 59 -4" {...FINE} stroke={c.shine} strokeOpacity={0.6} strokeWidth={5} />
      <path d="M20 -40 l5 6 M32 -26 l3 8 M38 -8 l1 9 M16 -22 l5 7 M22 -4 l1 9 M4 -12 l5 7" {...FINE} stroke={c.shine} strokeOpacity={0.45} strokeWidth={2.2} />
      <path d={body} fill={SHADE} />
    </>
  );
}

const Part = ({ children, className }: { children: ReactNode; className?: string }) => <Art half={half} className={className}>{children}</Art>;

/** A gloved hand going from its crown down its neck, again and again, in the colour of whoever is petting it. */
const Stroking = ({ kind, sleeve }: { kind: PetKind; sleeve: string }) => (
  <div className="petting-hand">
    <Art half={half}>
      <g transform={`scale(${1 / PET_SIZE[kind]}) rotate(-58)`}>
        <path d="M2 22 C6 60 0 90 4 170" fill="none" strokeWidth={37} />
        <path d="M2 22 C6 60 0 90 4 170" fill="none" stroke={sleeve} strokeWidth={33} />
        <path d="M-12 46 C-4 50 6 50 16 45 M-12 74 C-2 70 8 71 18 76" {...FINE} strokeOpacity={0.5} />
        <path d="M-17 21 H20" stroke={INK} strokeWidth={13} />
        <path d="M-16 21 H19" stroke="#e8d7b0" strokeWidth={9} />
        <Hand fill="#dcb67e" />
      </g>
    </Art>
  </div>
);

/** `pose` is null while walking. `joys` goes up when the tail should go. `petted`: the sleeve of the hand that's petting it. */
export const PetArt = memo(function PetArt({ kind, pose, joys, petted }: { kind: PetKind; pose: Pose | null; joys: number; petted: string | null }) {
  const c = COATS[kind];
  const tail = useRef<HTMLDivElement>(null);
  const seen = useRef(joys);
  useEffect(() => {
    if (joys === seen.current) return;
    seen.current = joys;
    if (matchMedia(REDUCED).matches) return;
    const far = pose === 'curl' ? 9 : 24; // curled up, there's no room for more
    tail.current?.animate(Array.from({ length: 13 }, (_, i) => ({ transform: `rotate(${i % 12 === 0 ? 0 : i % 2 ? far : -far}deg)` })), { duration: 2600 });
  }, [joys]);
  const hand = petted && <Stroking kind={kind} sleeve={petted} />;
  if (pose === 'curl') {
    return (
      <div className={`walker-parts curled${petted ? ' petted' : ''}`}>
        <Part><Shadow rx={84} ry={80} x={6} y={10} /></Part>
        <div className="tail" ref={tail}><Art half={half}><CurledTail c={c} /></Art></div>
        <Part className="breathes"><Curled c={c} /></Part>
        <Part className="pet-head"><g transform="translate(-38 6) rotate(172)"><Head c={c} asleep={!petted} /></g></Part>
        {hand}
      </div>
    );
  }
  const sits = pose === 'sit';
  return (
    <div className={`walker-parts pet${sits ? ' begs' : ''}${petted ? ' petted' : ''}`}>
      <Part><Shadow rx={62} ry={sits ? 80 : 104} x={8} y={14} /></Part>
      {!pose && (
        <>
          <Part className="foot left"><Paw c={c} x={-21} y={-50} /><Paw c={c} x={21} y={44} /></Part>
          <Part className="foot right"><Paw c={c} x={21} y={-50} /><Paw c={c} x={-21} y={44} /></Part>
        </>
      )}
      {pose === 'lie' && (
        // forelegs out in front, hind legs to the side
        <Part><Paw c={c} x={-24} y={-84} turn={-6} /><Paw c={c} x={24} y={-82} turn={8} /><Paw c={c} x={-36} y={48} turn={-24} /><Paw c={c} x={36} y={48} turn={24} /></Part>
      )}
      {sits && <Part><Paw c={c} x={-15} y={-48} /><Paw c={c} x={15} y={-48} /><Paw c={c} x={-33} y={26} turn={-22} /><Paw c={c} x={33} y={26} turn={22} /></Part>}
      <div className="tail" ref={tail}>
        <Art half={half}><g transform={`translate(0 ${sits ? 50 : 68})`}><Tail c={c} /></g></Art>
      </div>
      <Part className={pose === 'lie' ? 'breathes' : 'trunk'}>
        {/* sitting up, there's less of the back to see */}
        <g transform={sits ? 'translate(0 8) scale(1.05 0.72)' : undefined}><Trunk c={c} /></g>
      </Part>
      <Part className="pet-head">
        <g transform={sits ? 'translate(0 -42) scale(1.14)' : 'translate(0 -78)'}><Head c={c} asleep={pose === 'lie' && !petted} /></g>
      </Part>
      {hand}
    </div>
  );
});
