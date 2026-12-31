// Pointer-based drag & drop for cards. Drop targets are any element with a
// `data-drop` attribute:
//   area:<playerId>          battlefield of that player (position from cursor)
//   pile:<playerId>:<zone>   a pile (library / graveyard / exile / command)
//   hand                     the local player's hand (index from cursor x)

import { create } from 'zustand';
import { isMine } from '../game/reducer';
import { CARD_H, CARD_W, areaRects, snap as snapTo, worldToArea } from '../game/geometry';
import type { CardId, PileZone, PlayerId } from '../game/types';
import { isMobile } from '../mobile';
import { dispatch, useStore } from '../store';
import { reachOf } from './aim';
import { aimItems } from './menus';
import { cardOps } from './ops';
import { cardTapped, claimFinger, DRAG_LIFT, TOUCH_SLOP } from './touch';

export interface DragInfo {
  cards: CardId[];
  primary: CardId;
  x: number;
  y: number;
  /** Pointer offset inside the primary card, in screen px. */
  grabX: number;
  grabY: number;
  /** Rendered width of the ghost in screen px. */
  width: number;
}

export const useDrag = create<{ drag: DragInfo | null }>(() => ({ drag: null }));

const THRESHOLD = 5;

export function beginCardPointer(
  e: React.PointerEvent,
  opts: { cards: CardId[]; primary: CardId; onClick?: (e: PointerEvent) => void },
) {
  if (e.button !== 0) return;
  e.stopPropagation();
  // other players' cards can't be picked up; a click still goes through
  // (e.g. to view their graveyard), and click actions only touch your own cards
  const s0 = useStore.getState();
  const primary = s0.game?.cards[opts.primary];
  const touch = isMobile();
  // on touch the zone viewer scrolls instead: its cards have buttons and a sheet
  const canDrag = !!primary && isMine(primary, s0.me) && !(touch && (e.target as Element).closest('.viewer'));
  if (touch && canDrag) claimFinger(e.pointerId);
  const threshold = touch ? TOUCH_SLOP : THRESHOLD;
  const lift = touch ? DRAG_LIFT : 0;
  opts = { ...opts, cards: opts.cards.filter((id) => s0.game!.cards[id] && isMine(s0.game!.cards[id], s0.me)) };
  const el = e.currentTarget as HTMLElement;
  const rect = el.getBoundingClientRect();
  const startX = e.clientX;
  const startY = e.clientY;
  const zoom = useStore.getState().camera.zoom;
  let active = false;

  const move = (ev: PointerEvent) => {
    if (!active && (!canDrag || Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold)) return;
    if (!active) {
      active = true;
      document.body.classList.add('dragging');
      useStore.getState().set({ menu: null });
    }
    // ghost is drawn at table scale so it previews the drop size
    const width = 100 * zoom;
    const scale = width / rect.width;
    useDrag.setState({
      drag: {
        cards: opts.cards,
        primary: opts.primary,
        x: ev.clientX,
        y: ev.clientY - lift,
        // on touch the card is held by its middle, above the finger
        grabX: touch ? width / 2 : (startX - rect.left) * scale,
        grabY: touch ? width * 0.7 : (startY - rect.top) * scale,
        width,
      },
    });
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    document.body.classList.remove('dragging');
    const drag = useDrag.getState().drag;
    useDrag.setState({ drag: null });
    if (active && drag) drop({ clientX: ev.clientX, clientY: ev.clientY - lift, altKey: ev.altKey }, drag);
    else if (!active) {
      if (touch) {
        // a finger that panned from someone else's card didn't tap it
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > TOUCH_SLOP) return;
        if (cardTapped(opts.primary, !!opts.onClick)) return;
      }
      opts.onClick?.(ev);
    }
  };
  const cancel = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    document.body.classList.remove('dragging');
    useDrag.setState({ drag: null });
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/**
 * Where on the table a new card dropped at a screen point would go: the
 * battlefield it's over and the card's local position there, with the card
 * centred on the point. Null if the point isn't over a battlefield.
 */
export function tableDropPoint(clientX: number, clientY: number): { controller: PlayerId; x: number; y: number } | null {
  const s = useStore.getState();
  const game = s.game;
  const viewport = document.getElementById('table-viewport');
  if (!game || !viewport) return null;
  const spec = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-drop]')?.dataset.drop;
  if (!spec?.startsWith('area:')) return null;
  const controller = spec.slice('area:'.length);
  const rect = areaRects(game.order, s.me, s.acrossTable, s.tableTheme)[controller];
  if (!rect) return null;
  const vr = viewport.getBoundingClientRect();
  const { x: cx, y: cy, zoom } = s.camera;
  let { x, y } = worldToArea(
    rect,
    (clientX - vr.left - cx) / zoom - CARD_W / 2,
    (clientY - vr.top - cy) / zoom - CARD_H / 2,
    CARD_W,
    CARD_H,
  );
  if (s.snap) {
    x = snapTo(x);
    y = snapTo(y);
  }
  return { controller, x, y };
}

function drop(ev: { clientX: number; clientY: number; altKey: boolean }, drag: DragInfo) {
  const s = useStore.getState();
  const game = s.game;
  if (!game || !s.me) return;
  const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-drop]');
  const spec = target?.dataset.drop;
  if (!spec) return;
  const [kind, a, b] = spec.split(':');

  if (kind === 'area') {
    // a spell dropped on someone else's side is cast on what it was dropped on
    const first = game.cards[drag.primary];
    if (a !== s.me && drag.cards.length === 1 && first.zone !== 'battlefield') {
      const reach = game.phase === 'playing' ? reachOf(game, drag.primary, s.me) : null;
      if (reach?.spell) {
        const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-card]')?.dataset.card;
        const hit = under ? game.cards[under] : undefined;
        if (hit && hit.controller === a && reach.fits?.(hit)) return cardOps.aim(drag.primary, [], [hit.id]);
        if (!hit && reach.players) return cardOps.aim(drag.primary, [a], []);
        // not something it can hit: show what it can
        const items = aimItems(drag.primary);
        if (items.length) s.set({ menu: { x: ev.clientX, y: ev.clientY, items } });
        else s.toast('There is nothing to cast that on.', 'info');
        return;
      }
    }
    const viewport = document.getElementById('table-viewport');
    if (!viewport) return;
    const vr = viewport.getBoundingClientRect();
    const { x: cx, y: cy, zoom } = s.camera;
    const rect = areaRects(game.order, s.me, s.acrossTable, s.tableTheme)[a];
    if (!rect) return;
    // the ghost's top-left in world space, then into the area's own frame
    const { x: wx, y: wy } = worldToArea(
      rect,
      (ev.clientX - vr.left - cx - drag.grabX) / zoom,
      (ev.clientY - vr.top - cy - drag.grabY) / zoom,
      CARD_W,
      CARD_H,
    );
    const primary = game.cards[drag.primary];
    const fromField = primary.zone === 'battlefield';
    const positions = drag.cards.map((id, i) => {
      const c = game.cards[id];
      const off =
        fromField && c.zone === 'battlefield' ? { x: c.x - primary.x, y: c.y - primary.y } : { x: i * 24, y: i * 12 };
      let x = wx + off.x;
      let y = wy + off.y;
      if (s.snap) {
        x = snapTo(x);
        y = snapTo(y);
      }
      return { x, y };
    });
    dispatch({ type: 'move', cards: drag.cards, to: { zone: 'battlefield', controller: a }, positions });
    return;
  }

  if (kind === 'pile') {
    const zone = b as PileZone;
    const index = zone === 'library' && ev.altKey ? 'bottom' : 'top';
    dispatch({ type: 'move', cards: drag.cards, to: { zone, index } });
    clearSelected(drag.cards);
    return;
  }

  if (kind === 'hand') {
    const slots = [...document.querySelectorAll<HTMLElement>('[data-hand-index]')];
    let index = slots.length;
    for (const el of slots) {
      const r = el.getBoundingClientRect();
      if (ev.clientX < r.left + r.width / 2) {
        index = Number(el.dataset.handIndex);
        break;
      }
    }
    // moving within the hand: account for the card's own removal
    const hand = game.players[s.me].zones.hand;
    const own = hand.indexOf(drag.primary);
    if (own >= 0 && own < index) index -= 1;
    dispatch({ type: 'move', cards: drag.cards, to: { zone: 'hand', index } });
    clearSelected(drag.cards);
  }
}

function clearSelected(ids: CardId[]) {
  const s = useStore.getState();
  if (ids.some((id) => s.selection.includes(id))) s.set({ selection: s.selection.filter((id) => !ids.includes(id)) });
}
