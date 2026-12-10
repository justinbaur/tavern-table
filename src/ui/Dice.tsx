// Dice, coin and planar-die effects. Results come from the shared log (the
// `roll` field the reducer attaches), so nothing extra is synced: every peer
// sees the same new log entry and plays the same animation locally.

import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { LogRoll, PlayerId } from '../game/types';
import { useStore } from '../store';
import { manaSymbol } from './symbols';

/** How long the last roll stays on the roller's mat. */
const MAT_MS = 30_000;
const TUMBLE_MS = 1100;
const HOLD_MS = 1300;
const EXIT_MS = 350;

interface RollFx {
  id: number;
  actor: PlayerId | null;
  roll: LogRoll;
}

interface DiceState {
  queue: RollFx[];
  /** Most recent roll per player, with the local time it arrived. */
  last: Record<PlayerId, { roll: LogRoll; at: number }>;
}

export const useDice = create<DiceState>(() => ({ queue: [], last: {} }));

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Watches the log for new rolls. Mounted once per game screen. */
export function RollWatcher() {
  const log = useStore((s) => s.game!.log);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    const maxSeq = log.length ? log[log.length - 1].seq : 0;
    if (seen.current === null) {
      // joining / reconnecting: no replay, but leave recent rolls on the mats
      const last: DiceState['last'] = {};
      const now = Date.now();
      // l.t is the host's clock; close enough to age out stale rolls
      for (const l of log) if (l.roll && l.actor && now - l.t < MAT_MS) last[l.actor] = { roll: l.roll, at: l.t };
      useDice.setState({ queue: [], last });
      seen.current = maxSeq;
      return;
    }
    const fresh = log.filter((l) => l.roll && l.seq > seen.current!);
    seen.current = Math.max(seen.current, maxSeq);
    if (!fresh.length) return;
    useDice.setState((s) => {
      const last = { ...s.last };
      for (const l of fresh) if (l.actor) last[l.actor] = { roll: l.roll!, at: Date.now() };
      return { last, queue: [...s.queue, ...fresh.map((l) => ({ id: l.seq, actor: l.actor, roll: l.roll! }))] };
    });
  }, [log]);

  useEffect(() => () => useDice.setState({ queue: [], last: {} }), []);
  return null;
}

// ------------------------------------------------------------------ shapes

const SHAPES: Record<number, string> = {
  4: '50,6 95,90 5,90',
  8: '50,4 94,50 50,96 6,50',
  10: '50,4 94,42 50,96 6,42',
  12: '50,5 95,38 78,92 22,92 5,38',
  20: '50,3 93,27 93,73 50,97 7,73 7,27',
};

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[30, 30], [70, 70]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[30, 30], [70, 30], [30, 70], [70, 70]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[30, 26], [70, 26], [30, 50], [70, 50], [30, 74], [70, 74]],
};

export function Die({ sides, value, color, size }: { sides: number; value: number; color: string; size: number }) {
  const stroke = 'rgba(0,0,0,0.55)';
  const label = (y = 50, fontSize = 34) => (
    <text x="50" y={y} textAnchor="middle" dominantBaseline="central" fontSize={fontSize} fontWeight="800" fill="#1b1305">
      {value}
    </text>
  );
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="die-svg">
      {sides === 6 ? (
        <>
          <rect x="6" y="6" width="88" height="88" rx="18" fill={color} stroke={stroke} strokeWidth="3" />
          {PIPS[value]?.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="8" fill="#1b1305" />) ?? label()}
        </>
      ) : SHAPES[sides] ? (
        <>
          <polygon points={SHAPES[sides]} fill={color} stroke={stroke} strokeWidth="3" strokeLinejoin="round" />
          {sides === 20 && <polygon points="50,24 76,68 24,68" fill="none" stroke={stroke} strokeWidth="2" opacity="0.5" />}
          {label(sides === 4 ? 66 : 50, sides === 4 ? 28 : value >= 10 ? 30 : 36)}
        </>
      ) : (
        <>
          <circle cx="50" cy="50" r="44" fill={color} stroke={stroke} strokeWidth="3" />
          {label(50, value >= 100 ? 24 : 30)}
        </>
      )}
    </svg>
  );
}

function Coin({ face, size }: { face: 'heads' | 'tails'; size: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="die-svg">
      <defs>
        <radialGradient id="coin-g" cx="35%" cy="30%">
          <stop offset="0%" stopColor="#ffe9a8" />
          <stop offset="60%" stopColor="#d9a43a" />
          <stop offset="100%" stopColor="#8a5d16" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="45" fill="url(#coin-g)" stroke="#5a3b0c" strokeWidth="3" />
      <circle cx="50" cy="50" r="36" fill="none" stroke="#7a5214" strokeWidth="2" strokeDasharray="3 4" />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" fontSize="16" fontWeight="800" fill="#4a2f08" letterSpacing="1">
        {face === 'heads' ? 'HEADS' : 'TAILS'}
      </text>
    </svg>
  );
}

function PlanarDie({ face, size }: { face: 'blank' | 'chaos' | 'planeswalk'; size: number }) {
  return (
    <div className="planar-die" style={{ width: size, height: size }}>
      {face === 'chaos' && <img src={manaSymbol('CHAOS')} alt="Chaos" draggable={false} />}
      {face === 'planeswalk' && <img src={manaSymbol('PW')} alt="Planeswalk" draggable={false} />}
    </div>
  );
}

/** Renders the faces of a roll (or random faces while tumbling). */
function Faces({ roll, color, size, tumbling }: { roll: LogRoll; color: string; size: number; tumbling?: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!tumbling) return;
    const id = setInterval(() => setTick((n) => n + 1), 90);
    return () => clearInterval(id);
  }, [tumbling]);
  const rnd = (n: number) => 1 + Math.floor(Math.random() * n);
  void tick; // re-render drives the random faces

  if (roll.kind === 'coin') {
    return <Coin face={tumbling ? (rnd(2) === 1 ? 'heads' : 'tails') : roll.results[0]} size={size} />;
  }
  if (roll.kind === 'planar') {
    const faces = ['blank', 'chaos', 'planeswalk'] as const;
    return <PlanarDie face={tumbling ? faces[rnd(3) - 1] : roll.results[0]} size={size} />;
  }
  return (
    <>
      {roll.results.map((r, i) => (
        <Die key={i} sides={roll.sides} value={tumbling ? rnd(roll.sides) : r} color={color} size={size} />
      ))}
    </>
  );
}

function describe(roll: LogRoll): { title: string; result: string } {
  if (roll.kind === 'coin') return { title: 'flipped a coin', result: roll.results[0] === 'heads' ? 'Heads' : 'Tails' };
  if (roll.kind === 'planar') {
    const r = roll.results[0];
    return { title: 'rolled the planar die', result: r === 'planeswalk' ? 'Planeswalk!' : r === 'chaos' ? 'Chaos!' : 'Blank' };
  }
  const n = roll.results.length;
  const total = roll.results.reduce((a, b) => a + b, 0);
  return { title: `rolled ${n === 1 ? 'a ' : n}d${roll.sides}`, result: n === 1 ? String(total) : `Total ${total}` };
}

// ------------------------------------------------------------------ overlay

/** Plays queued rolls one at a time over the table. Never blocks clicks. */
export function DiceOverlay() {
  const fx = useDice((s) => s.queue[0]);
  if (!fx) return null;
  return <RollAnimation key={fx.id} fx={fx} />;
}

function RollAnimation({ fx }: { fx: RollFx }) {
  const player = useStore((s) => (fx.actor ? s.game?.players[fx.actor] : undefined));
  const [phase, setPhase] = useState<'tumble' | 'land' | 'exit'>(() => (reducedMotion() ? 'land' : 'tumble'));
  const backlog = useDice((s) => s.queue.length - 1);

  useEffect(() => {
    // speed through a backlog of rolls so the table never lags behind
    const hold = backlog > 0 ? HOLD_MS / 2 : HOLD_MS;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let at = phase === 'tumble' ? TUMBLE_MS : 0;
    if (phase === 'tumble') timers.push(setTimeout(() => setPhase('land'), at));
    timers.push(setTimeout(() => setPhase('exit'), (at += hold)));
    timers.push(setTimeout(() => useDice.setState((s) => ({ queue: s.queue.filter((q) => q.id !== fx.id) })), at + EXIT_MS));
    return () => timers.forEach(clearTimeout);
  }, [phase === 'tumble']); // scheduled once per roll (phase only changes via these timers)

  const color = player?.color ?? '#e0a33a';
  const { title, result } = describe(fx.roll);
  const many = fx.roll.results.length;
  const size = many > 8 ? 56 : many > 3 ? 72 : 104;

  return (
    <div className="dice-overlay" aria-live="polite">
      <div className={`dice-card phase-${phase}`} style={{ ['--pc' as string]: color }}>
        <div className="dice-who">
          <b>{player?.name ?? 'Someone'}</b> {title}
        </div>
        <div className={`dice-faces kind-${fx.roll.kind}${phase === 'tumble' ? ' tumbling' : ''}`}>
          <Faces roll={fx.roll} color={color} size={size} tumbling={phase === 'tumble'} />
        </div>
        <div className="dice-result">{phase === 'tumble' ? '…' : result}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ mat

/** The roller's last result, sitting in their life zone for a while. */
export function MatRoll({ pid }: { pid: PlayerId }) {
  const last = useDice((s) => s.last[pid]);
  const color = useStore((s) => s.game?.players[pid]?.color ?? '#e0a33a');
  const [, force] = useState(0);
  useEffect(() => {
    if (!last) return;
    const left = MAT_MS - (Date.now() - last.at);
    if (left <= 0) return;
    const id = setTimeout(() => force((n) => n + 1), left);
    return () => clearTimeout(id);
  }, [last]);
  if (!last || Date.now() - last.at >= MAT_MS) return null;
  const { result } = describe(last.roll);
  const shown = { ...last.roll, results: last.roll.results.slice(0, 5) } as LogRoll;
  return (
    <div className="mat-roll" title="Last roll">
      <div className="mat-roll-faces">
        <Faces roll={shown} color={color} size={40} />
        {last.roll.results.length > 5 && <span className="more">+{last.roll.results.length - 5}</span>}
      </div>
      <span className="mat-roll-result">{result}</span>
    </div>
  );
}
