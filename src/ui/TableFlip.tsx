// Table-wide effects played locally on every peer: the (╯°□°)╯︵ ┻━┻ flip,
// driven by the shared log (entries with fx: 'tableFlip') like the dice, and
// the new-turn chime, driven by the turn number. Nothing extra is synced.

import { useEffect, useMemo, useRef } from 'react';
import { PLAYER_COLORS } from '../game/types';
import { useStore } from '../store';
import { CardBack } from './CardFace';
import { Coin, Die } from './Dice';
import { playTurnSound, soundForTurn } from './sound';

/** How long the flip (and its banner) lasts. Keep in sync with the CSS animation. */
const FLIP_MS = 3200;
/** When the table leaves the ground (in ms): the debris launches with it. */
const HEAVE_MS = 420;

/** Watches the log for new table flips. Mounted once per game screen. */
export function TableFlipWatcher() {
  const log = useStore((s) => s.game!.log);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    const maxSeq = log.length ? log[log.length - 1].seq : 0;
    // joining or reconnecting: don't replay old flips
    if (seen.current === null) {
      seen.current = maxSeq;
      return;
    }
    const fresh = log.filter((l) => l.fx === 'tableFlip' && l.seq > seen.current!);
    seen.current = Math.max(seen.current, maxSeq);
    const flip = fresh[fresh.length - 1];
    if (!flip) return;
    useStore.getState().set({ flipFx: { by: flip.actor, id: flip.seq } });
    const timer = setTimeout(() => {
      if (useStore.getState().flipFx?.id === flip.seq) useStore.getState().set({ flipFx: null });
    }, FLIP_MS);
    return () => clearTimeout(timer);
  }, [log]);

  useEffect(
    () => () => {
      // a remount (StrictMode does one in dev) starts fresh
      seen.current = null;
      useStore.getState().set({ flipFx: null });
    },
    [],
  );
  return null;
}

/** Chimes when a new turn begins (brighter if it's yours). Mounted once per game screen. */
export function TurnSoundWatcher() {
  const turn = useStore((s) => (s.game!.phase === 'playing' ? s.game!.turn.number : null));
  const active = useStore((s) => s.game!.turn.active);
  const last = useRef<number | null>(null);
  const primed = useRef(false);
  useEffect(() => {
    const prev = last.current;
    last.current = turn;
    // the first run only records where we are: joining or reconnecting stays quiet
    if (!primed.current) {
      primed.current = true;
      return;
    }
    // a new turn (including turn 1 after mulligans), never an undo going back
    if (turn === null || (prev !== null && turn <= prev)) return;
    const s = useStore.getState();
    if (!s.sounds) return;
    const name = (active && s.game?.players[active]?.name) || 'friend';
    playTurnSound(soundForTurn(turn), { mine: active === s.me, name });
  }, [turn, active]);
  return null;
}

/** The banner over the table while it flips, plus everything that was on it flying off. */
export function TableFlipBanner() {
  const fx = useStore((s) => s.flipFx);
  const name = useStore((s) => (fx?.by ? s.game?.players[fx.by]?.name : undefined));
  if (!fx) return null;
  return (
    <>
      <FlipDebris key={`debris-${fx.id}`} />
      <div className="flip-banner" key={fx.id} aria-live="polite">
        <div className="flip-face">(╯°□°)╯︵ ┻━┻</div>
        <div className="flip-who">{name ?? 'Someone'} flipped the table!</div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ debris

type DebrisKind = 'd6' | 'd20' | 'coin' | 'card';

interface Debris {
  kind: DebrisKind;
  size: number;
  color: string;
  value: number;
  /** Launch point as a fraction of the table's width / height. */
  x0: number;
  y0: number;
  /** Velocity in px/s, spin in deg/s, and a delay after the heave in ms. */
  vx: number;
  vy: number;
  spin: number;
  delay: number;
}

const GRAVITY = 2400; // px/s²
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Dice, coins and a few cards thrown up off the table, each on its own arc. */
function makeDebris(): Debris[] {
  const kinds: DebrisKind[] = [
    ...Array<DebrisKind>(7).fill('d6'),
    ...Array<DebrisKind>(5).fill('d20'),
    ...Array<DebrisKind>(9).fill('coin'),
    ...Array<DebrisKind>(5).fill('card'),
  ];
  return kinds.map((kind) => {
    // launched from along the near edge of the table, mostly upward and outward
    const x0 = rand(0.2, 0.8);
    const outward = (x0 - 0.5) * 2; // -1 (left) … 1 (right)
    return {
      kind,
      size: kind === 'card' ? rand(64, 84) : kind === 'coin' ? rand(38, 56) : rand(44, 70),
      color: PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)],
      value: kind === 'd20' ? Math.ceil(rand(0, 20)) : Math.ceil(rand(0, 6)),
      x0,
      y0: rand(0.62, 0.85),
      vx: outward * rand(200, 650) + rand(-120, 120),
      vy: -rand(1250, 1900),
      spin: rand(-900, 900),
      delay: rand(0, 160),
    };
  });
}

function FlipDebris() {
  const items = useMemo(makeDebris, []);
  const box = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const { clientWidth: w, clientHeight: h } = el;
    const start = performance.now() + HEAVE_MS;
    let frame = 0;
    // move the nodes directly: no React re-render per frame
    const tick = (now: number) => {
      let alive = false;
      items.forEach((d, i) => {
        const node = refs.current[i];
        if (!node) return;
        const t = (now - start - d.delay) / 1000;
        if (t < 0) {
          alive = true;
          return;
        }
        const x = d.x0 * w + d.vx * t;
        const y = d.y0 * h + d.vy * t + 0.5 * GRAVITY * t * t;
        if (y < h + 200) alive = true;
        // coins flip edge-over-edge as they spin; cards tumble
        const flip = d.kind === 'coin' ? ` rotateY(${d.spin * 1.6 * t}deg)` : '';
        node.style.opacity = '1';
        node.style.transform = `translate(${x - d.size / 2}px, ${y - d.size / 2}px) rotate(${d.spin * t}deg)${flip}`;
      });
      if (alive) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [items]);

  return (
    <div className="flip-debris" ref={box} aria-hidden>
      {items.map((d, i) => (
        <div key={i} className={`debris debris-${d.kind}`} ref={(n) => void (refs.current[i] = n)}>
          {d.kind === 'card' ? (
            <div className="debris-card" style={{ width: d.size, height: d.size * 1.4 }}>
              <CardBack />
            </div>
          ) : d.kind === 'coin' ? (
            <Coin face={d.value % 2 ? 'heads' : 'tails'} size={d.size} />
          ) : (
            <Die sides={d.kind === 'd20' ? 20 : 6} value={d.value} color={d.color} size={d.size} />
          )}
        </div>
      ))}
    </div>
  );
}
