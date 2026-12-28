// Dice on the table. Mostly counters (life on a d20, +1/+1s on a d6), so
// dragging moves a die and keeps its number; double-click (or R) rolls it, the
// wheel or +/- turns its face, and the right-click menu has the rest. A die
// dropped on one of your battlefield cards sits on it and moves with it.
// Only the owner can touch a die; everyone sees them all.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { create } from 'zustand';
import { CARD_W, DIE_SIZE, MAT, PLAY_REGION, areaRects, areaToDieOnCard, dieOnCardToArea, worldToArea } from '../game/geometry';
import { MAX_BOARD_DICE, type BoardDie, type CardId, type DieId, type PlayerId } from '../game/types';
import { isMobile } from '../mobile';
import { dispatch, useStore, type MenuItem } from '../store';
import { Die } from './Dice';
import { showMenu } from './menus';
import { askNumber } from './ops';
import { claimFinger, DRAG_LIFT, TOUCH_SLOP } from './touch';

const DRAG_THRESHOLD = 4;
const WHEEL_GAP_MS = 90;
const TUMBLE_MS = 650;

// ------------------------------------------------------------------ ops

const S = () => useStore.getState();

function myDie(id: DieId): BoardDie | undefined {
  const s = S();
  const d = s.game?.dice?.[id];
  return d && d.owner === s.me ? d : undefined;
}

export const dieOps = {
  roll(id: DieId) {
    if (myDie(id)) dispatch({ type: 'rollDie', die: id });
  },
  step(id: DieId, delta: number) {
    const d = myDie(id);
    if (!d) return;
    const value = Math.min(d.sides, Math.max(1, d.value + delta));
    if (value !== d.value) dispatch({ type: 'setDie', die: id, value });
  },
  remove(id: DieId) {
    if (myDie(id)) dispatch({ type: 'removeDie', die: id });
  },
  /** Put a new die on your mat: at a spot, on a card, or (neither) in a free place by the rows. */
  add(sides: number, at?: DieDrop) {
    const s = S();
    if (!s.game || !s.me) return;
    const mine = Object.values(s.game.dice ?? {}).filter((d) => d.owner === s.me);
    if (mine.length >= MAX_BOARD_DICE) {
      s.toast(`You can have at most ${MAX_BOARD_DICE} dice on the table`);
      return;
    }
    if (at) {
      dispatch({ type: 'addDie', sides, x: at.x, y: at.y, ...(at.on ? { on: at.on } : {}) });
      return;
    }
    // loose: a row along the line between the artifact and land rows, from the left
    // (the right-hand side is where the side panel covers the mat)
    const n = mine.filter((d) => !d.on).length;
    const x = PLAY_REGION.x + 12 + (n % 10) * (DIE_SIZE + 8);
    const y = MAT.lands.y - DIE_SIZE - 4 - Math.floor(n / 10) * (DIE_SIZE + 8);
    dispatch({ type: 'addDie', sides, x, y });
  },
  /** A d6 counter on a card, stacked down its right edge below any dice already there. */
  addToCard(card: CardId, sides: number) {
    const s = S();
    const already = Object.values(s.game?.dice ?? {}).filter((d) => d.on === card).length;
    dieOps.add(sides, { on: card, x: CARD_W - DIE_SIZE * 0.7, y: -DIE_SIZE * 0.25 + already * (DIE_SIZE * 0.85) });
  },
};

export function dieMenu(id: DieId): MenuItem[] {
  const d = myDie(id);
  if (!d) return [];
  return [
    { label: `Roll the d${d.sides}`, hint: 'R / double-click', onClick: () => dieOps.roll(id) },
    { label: '+1', hint: '+ / wheel', onClick: () => dieOps.step(id, 1), disabled: d.value >= d.sides },
    { label: '−1', hint: '− / wheel', onClick: () => dieOps.step(id, -1), disabled: d.value <= 1 },
    {
      label: 'Set to…',
      onClick: () =>
        askNumber(`Set the d${d.sides} to (1–${d.sides})`, undefined, (n) => {
          const v = Math.round(n);
          if (v >= 1 && v <= d.sides) dispatch({ type: 'setDie', die: id, value: v });
          else S().toast(`A d${d.sides} goes from 1 to ${d.sides}`);
        }),
    },
    ...(d.on ? [{ label: 'Take off the card', onClick: () => detach(id) }] : []),
    { divider: true, label: '' },
    { label: 'Pick up (remove)', hint: 'Del', onClick: () => dieOps.remove(id) },
  ];
}

/** Lift a die off its card, dropping it just beside where it sat. */
function detach(id: DieId) {
  const s = S();
  const d = myDie(id);
  const c = d?.on ? s.game?.cards[d.on] : undefined;
  if (!d || !c) return;
  const at = dieOnCardToArea(c, d);
  dispatch({ type: 'moveDie', die: id, x: at.x + DIE_SIZE * 0.6, y: at.y });
}

// ------------------------------------------------------------------ dropping

/** Where a die dropped at a screen point goes: loose on your mat, or on one of your cards. */
export interface DieDrop {
  x: number;
  y: number;
  on?: CardId;
}

/**
 * The die is centred on the pointer. Returns 'theirs' over someone else's mat
 * (dice stay on your own side) and null off the table.
 */
export function dieDropAt(clientX: number, clientY: number): DieDrop | 'theirs' | null {
  const s = S();
  const game = s.game;
  const viewport = document.getElementById('table-viewport');
  if (!game || !s.me || !viewport) return null;
  // look through dice already on the table to what they sit on
  const el = document.elementsFromPoint(clientX, clientY).find((e) => !e.closest('.board-die, .die-ghost'));
  const spec = el?.closest<HTMLElement>('.area')?.dataset.drop;
  if (!spec?.startsWith('area:')) return null;
  if (spec !== `area:${s.me}`) return 'theirs';
  const rect = areaRects(game.order, s.me, s.acrossTable, s.tableTheme)[s.me];
  if (!rect) return null;
  const vr = viewport.getBoundingClientRect();
  const { x: cx, y: cy, zoom } = s.camera;
  const at = worldToArea(
    rect,
    (clientX - vr.left - cx) / zoom - DIE_SIZE / 2,
    (clientY - vr.top - cy) / zoom - DIE_SIZE / 2,
    DIE_SIZE,
    DIE_SIZE,
  );
  const cardId = el?.closest<HTMLElement>('[data-card]')?.dataset.card;
  const c = cardId ? game.cards[cardId] : undefined;
  if (c && c.zone === 'battlefield' && c.controller === s.me) return { on: c.id, ...areaToDieOnCard(c, at.x, at.y) };
  return at;
}

// ------------------------------------------------------------------ drag ghost

interface DieGhostState {
  ghost: { x: number; y: number; sides: number; value: number; color: string } | null;
  /** The die being moved (it's drawn faded in place meanwhile). */
  moving: DieId | null;
}

export const useDieDrag = create<DieGhostState>(() => ({ ghost: null, moving: null }));

/** Follows the pointer while a die is dragged, at table scale. Mounted once. */
export function DieGhost() {
  const g = useDieDrag((s) => s.ghost);
  const zoom = useStore((s) => s.camera.zoom);
  if (!g) return null;
  const size = isMobile() ? Math.max(30, DIE_SIZE * zoom) : DIE_SIZE * zoom;
  return createPortal(
    <div className="die-ghost" style={{ left: g.x - size / 2, top: g.y - size / 2 }}>
      <Die sides={g.sides} value={g.value} color={g.color} size={size} />
    </div>,
    document.body,
  );
}

/**
 * Pointer handling shared by dice on the table and the panel's new dice: a click
 * calls `onClick`, a drag shows the ghost and calls `onDrop` with where it landed.
 */
export function beginDieDrag(
  e: React.PointerEvent,
  look: { sides: number; value: number; color: string },
  opts: { moving?: DieId; onDrop: (at: DieDrop) => void; onClick?: () => void },
) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  const start = { x: e.clientX, y: e.clientY };
  const touch = isMobile();
  if (touch) claimFinger(e.pointerId);
  const threshold = touch ? TOUCH_SLOP : DRAG_THRESHOLD;
  const lift = touch ? DRAG_LIFT : 0;
  let dragging = false;
  const move = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < threshold) return;
    if (!dragging) {
      dragging = true;
      document.body.classList.add('dragging');
      useStore.getState().set({ menu: null });
    }
    useDieDrag.setState({ ghost: { x: ev.clientX, y: ev.clientY - lift, ...look }, moving: opts.moving ?? null });
  };
  const end = (ev: PointerEvent | null) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    document.body.classList.remove('dragging');
    useDieDrag.setState({ ghost: null, moving: null });
    if (!ev) return;
    if (!dragging) {
      opts.onClick?.();
      return;
    }
    const at = dieDropAt(ev.clientX, ev.clientY - lift);
    if (at === 'theirs') S().toast('Your dice stay on your own side of the table');
    else if (at) opts.onDrop(at);
  };
  const up = (ev: PointerEvent) => end(ev);
  const cancel = () => end(null);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

// ------------------------------------------------------------------ on the mat

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Every die a player owns, drawn on their mat above the cards. */
export function BoardDice({ pid }: { pid: PlayerId }) {
  const ids = useStore(useShallow((s) => Object.values(s.game!.dice ?? {}).filter((d) => d.owner === pid).map((d) => d.id)));
  return (
    <>
      {ids.map((id) => (
        <BoardDieView key={id} id={id} />
      ))}
    </>
  );
}

function BoardDieView({ id }: { id: DieId }) {
  const d = useStore((s) => s.game!.dice?.[id]);
  const host = useStore((s) => (d?.on ? s.game!.cards[d.on] : undefined));
  const color = useStore((s) => (d ? s.game!.players[d.owner]?.color : undefined) ?? '#e0a33a');
  const mine = useStore((s) => !!d && d.owner === s.me);
  const moving = useDieDrag((s) => s.moving === id);
  const tumbling = useTumble(d?.rolls ?? 0, d?.sides ?? 6);
  const lastWheel = useRef(0);
  useEffect(
    () => () => {
      if (S().hoverDie === id) S().set({ hoverDie: null });
    },
    [id],
  );
  if (!d) return null;
  const pos = d.on && host ? dieOnCardToArea(host, d) : d;
  const title = mine
    ? `d${d.sides} showing ${d.value}. Drag to move (drop on a card to put it there), double-click or R to roll, wheel or +/− to turn, right-click for more.`
    : `d${d.sides} showing ${d.value}`;

  return (
    <div
      className={`board-die no-wheel${mine ? ' mine' : ''}${moving ? ' ghosted' : ''}${tumbling !== null ? ' rolling' : ''}`}
      style={{ left: pos.x, top: pos.y, width: DIE_SIZE, height: DIE_SIZE }}
      title={title}
      onPointerDown={(e) => {
        if (!mine) {
          e.stopPropagation();
          return;
        }
        beginDieDrag(e, { sides: d.sides, value: d.value, color }, {
          moving: id,
          // no wheel, keys or right-click on touch: a tap opens the die's menu
          onClick: isMobile() ? () => showMenu(e, dieMenu(id)) : undefined,
          onDrop: (at) => dispatch({ type: 'moveDie', die: id, x: at.x, y: at.y, ...(at.on ? { on: at.on } : {}) }),
        });
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        dieOps.roll(id);
      }}
      onWheel={(e) => {
        if (!mine || e.deltaY === 0) return;
        // one step per notch: trackpads fire a stream of tiny wheel events
        const now = performance.now();
        if (now - lastWheel.current < WHEEL_GAP_MS) return;
        lastWheel.current = now;
        dieOps.step(id, e.deltaY < 0 ? 1 : -1);
      }}
      onPointerEnter={() => S().set({ hoverDie: id })}
      onPointerLeave={() => S().hoverDie === id && S().set({ hoverDie: null })}
      onContextMenu={(e) => {
        e.stopPropagation();
        showMenu(e, dieMenu(id));
      }}
    >
      <Die sides={d.sides} value={tumbling ?? d.value} color={color} size={DIE_SIZE} />
    </div>
  );
}

/** After a roll arrives, show random faces for a moment. Returns the face to show, or null when still. */
function useTumble(rolls: number, sides: number): number | null {
  const seen = useRef(rolls);
  const [face, setFace] = useState<number | null>(null);
  useEffect(() => {
    if (rolls === seen.current) return;
    seen.current = rolls;
    if (reducedMotion()) return;
    const tick = setInterval(() => setFace(1 + Math.floor(Math.random() * sides)), 70);
    const stop = setTimeout(() => {
      clearInterval(tick);
      setFace(null);
    }, TUMBLE_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(stop);
      setFace(null);
    };
  }, [rolls, sides]);
  return face;
}
