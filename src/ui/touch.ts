// Touch input for the game screen. Everything here is switched on by isMobile()
// (src/mobile.ts); with a mouse none of it runs.
//
//   one finger on the table   pan            tap your card        tap / untap it
//   two fingers               pan and zoom   tap any other card   its sheet: picture and actions
//   double-tap the mat        zoom in / out  hold                 what right-click does
//   drag your card            move it

import { useEffect, type RefObject } from 'react';
import { isMine } from '../game/reducer';
import type { CardId, PlayerId } from '../game/types';
import { isMobile, useMobile } from '../mobile';
import { useStore, type Camera } from '../store';
import { cardMenu } from './menus';
import { canSee } from './ops';
import { pinch, zoomAt, type Point } from './touchCamera';

const S = () => useStore.getState();

/** How far a finger may wander and still count as a tap or a hold. */
export const TOUCH_SLOP = 10;
/** Dragged things float this far above the finger, so you can see where they'll land. */
export const DRAG_LIFT = 48;
const HOLD_MS = 450;
const DOUBLE_TAP_MS = 300;
const CLOSE_UP = 0.9;

// ------------------------------------------------------------------ card sheet

/** Open a card's sheet: a readable picture plus everything right-click offers. */
export function openCardSheet(id: CardId) {
  const { game, me, set } = S();
  const c = game?.cards[id];
  if (!game || !c) return;
  // a library card can only be touched in the viewer, which shows only what you may see
  const visible = canSee(game, id, me) || c.zone === 'library';
  const items = cardMenu(id);
  if (!visible && !items.length) return;
  set({ menu: { x: 0, y: 0, items, card: { id, defId: visible ? c.defId : null, transformed: c.transformed } } });
}

export function toggleSelected(id: CardId) {
  const { selection, set } = S();
  set({ selection: selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id] });
}

/**
 * A tap on a card. Returns true if it was dealt with here, false to let the
 * card's own click action run (tap it, draw, open the pile, bottom it…).
 */
export function cardTapped(id: CardId, hasClick: boolean): boolean {
  const { game, me, selection } = S();
  const c = game?.cards[id];
  if (!game || !c) return true;
  const mine = isMine(c, me);
  const bottoming = c.zone === 'hand' && !!me && game.players[me].toBottom > 0;
  if (mine && !bottoming && selection.length && (c.zone === 'battlefield' || c.zone === 'hand')) {
    toggleSelected(id);
    return true;
  }
  if (hasClick && c.zone === 'battlefield' && mine) return false;
  if (hasClick && c.zone !== 'battlefield' && (c.zone !== 'hand' || bottoming)) return false;
  openCardSheet(id);
  return true;
}

// ------------------------------------------------------------------ one press at a time

/** The finger that is dragging a card or die, so the table doesn't pan along with it. */
let claimed: number | null = null;
/** The press became a pan or a hold: the click the browser sends after it means nothing. */
let swallowClick = false;
/** The press turned into a hold, so moving the finger afterwards does nothing. */
let held = false;

export function claimFinger(pointerId: number) {
  claimed = pointerId;
}

/** Stop whatever this press started. Card and die drags already listen for pointercancel. */
function cancelPress() {
  window.dispatchEvent(new PointerEvent('pointercancel'));
}

/**
 * Hold = right-click, everywhere on the game screen. Phones disagree about
 * sending `contextmenu` (iOS never does), so theirs is ignored and one is sent
 * from here to the existing handlers.
 */
export function useTouchGestures() {
  const mobile = useMobile();
  useEffect(() => {
    if (!mobile) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: Point = { x: 0, y: 0 };
    let byMouse = false;
    const stop = () => clearTimeout(timer);

    const down = (e: PointerEvent) => {
      stop();
      byMouse = e.pointerType === 'mouse';
      if (e.isPrimary) swallowClick = held = false;
      const at = e.target as Element;
      if (byMouse || !e.isPrimary || !at.closest('.game') || at.closest('input, textarea, select, .log-panel, .m-top, .m-tools')) return;
      start = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => {
        cancelPress();
        swallowClick = held = true;
        navigator.vibrate?.(12);
        const card = S().hoverCard;
        if (card && S().game?.cards[card]) openCardSheet(card);
        else at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y }));
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (e.isPrimary && Math.hypot(e.clientX - start.x, e.clientY - start.y) > TOUCH_SLOP) stop();
    };
    const menu = (e: MouseEvent) => {
      if (!e.isTrusted || byMouse || (e.target as Element).closest('input, textarea, .log-panel')) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const click = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', stop, true);
    window.addEventListener('pointercancel', stop, true);
    window.addEventListener('contextmenu', menu, true);
    window.addEventListener('click', click, true);
    return () => {
      stop();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', stop, true);
      window.removeEventListener('pointercancel', stop, true);
      window.removeEventListener('contextmenu', menu, true);
      window.removeEventListener('click', click, true);
    };
  }, [mobile]);
}

// ------------------------------------------------------------------ camera

/** What the table was last fitted to, so a second tap on the same seat can step back to the whole mat. */
export const seatView = { player: null as PlayerId | 'all' | null, wide: false, camera: null as Camera | null };

/** Show a seat's cards; again, without having moved since, shows their whole mat. */
export function focusSeat(player: PlayerId | 'all') {
  seatView.wide = seatView.player === player && seatView.camera === S().camera && !seatView.wide;
  seatView.player = player;
  S().focus(player);
}

/** Finger panning, pinching and double-tap on the table. */
export function useTouchCamera(ref: RefObject<HTMLDivElement | null>, limits: () => { min: number; max: number }) {
  const mobile = useMobile();
  useEffect(() => {
    const el = ref.current;
    if (!mobile || !el) return;

    // open on your own mat: the whole table is too small to play on here
    seatView.camera = null;
    seatView.wide = false;
    focusSeat(S().me ?? 'all');

    const fingers = new Map<number, Point>();
    let from = new Map<number, Point>();
    let camera = S().camera;
    let moved = false;
    let blank = false;
    let lastTap = { t: 0, x: 0, y: 0 };

    const at = (e: PointerEvent): Point => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const rebase = () => {
      camera = S().camera;
      from = new Map(fingers);
    };

    // capture, so a second finger that lands on a card pinches instead of picking it up
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || (e.target as Element).closest('.no-touch-pan')) return;
      if (fingers.size >= 2) return e.stopPropagation();
      if (fingers.size === 0) {
        moved = false;
        claimed = null;
        blank = !(e.target as Element).closest('button, input, .card, .pile, .board-die, .pet-touch');
      } else {
        e.stopPropagation();
        cancelPress();
        claimed = null;
        moved = swallowClick = true;
      }
      fingers.set(e.pointerId, at(e));
      rebase();
    };
    const move = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, at(e));
      if (held || (claimed !== null && fingers.size === 1)) return;
      const now = [...fingers.values()];
      const was = [...from.values()];
      if (now.length === 2) {
        const { min, max } = limits();
        S().set({ camera: pinch(camera, [was[0], was[1]], [now[0], now[1]], min, max) });
        return;
      }
      if (!moved) {
        if (Math.hypot(now[0].x - was[0].x, now[0].y - was[0].y) <= TOUCH_SLOP) return;
        moved = swallowClick = true;
        return rebase();
      }
      S().set({ camera: { ...camera, x: camera.x + now[0].x - was[0].x, y: camera.y + now[0].y - was[0].y } });
    };
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      rebase();
      if (!held && !moved && blank && fingers.size === 0) tapped(at(e));
    };
    const cancel = (e: PointerEvent) => {
      // (the ones cancelPress sends carry no finger's id)
      if (fingers.delete(e.pointerId)) rebase();
    };
    const tapped = (p: Point) => {
      const s = S();
      s.set({ selection: [] });
      const now = Date.now();
      const again = now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40;
      lastTap = { t: again ? 0 : now, ...p };
      if (!again) return;
      if (s.camera.zoom < CLOSE_UP * 0.8) s.set({ camera: zoomAt(s.camera, p, CLOSE_UP) });
      else {
        seatView.camera = null;
        focusSeat(seatView.player ?? 'all');
      }
    };

    // turning the phone round changes the width: frame the same seat again
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      if (seatView.player) S().focus(seatView.player);
    });
    watch.observe(el);

    el.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      watch.disconnect();
      el.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [mobile, ref]);
}

// ------------------------------------------------------------------ screen

/** Keep the screen on during a game: a phone that locks drops out of the table. */
export function useWakeLock() {
  useEffect(() => {
    if (!isMobile() || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let done = false;
    const get = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (done) void lock.release();
      } catch {
        /* low battery, or not allowed: play on without it */
      }
    };
    void get();
    // the browser lets go whenever the page is hidden
    document.addEventListener('visibilitychange', get);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', get);
      void lock?.release();
    };
  }, []);
}
