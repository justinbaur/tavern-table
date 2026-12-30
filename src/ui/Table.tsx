// The shared battlefield: one large world containing every player's area,
// with wheel zoom, drag-to-pan and shift-drag box selection.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AREA_W, AREA_H, CARD_H, CARD_W, areaRects, areaToWorld, tableBounds, worldBounds, type AreaRect, type Rect } from '../game/geometry';
import type { PlayerId } from '../game/types';
import { isMobile } from '../mobile';
import { useStore } from '../store';
import { PlayerArea } from './PlayerArea';
import { hasRoom } from './roomRoutes';
import { TableArt } from './TableArt';
import { TableRoom } from './TableRoom';
import { TableSeats } from './TableSeats';
import { seatView, useTouchCamera } from './touch';
import { mobileFrame } from './touchCamera';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2.5;
/** Screen space reserved for the hand bar at the bottom. */
const HAND_RESERVE = 180;
/** On touch screens the hand sits below the table, not over it. */
const handReserve = () => (isMobile() ? 0 : HAND_RESERVE);
/** Screen space left around whatever the view is fitted to (both sides together). */
const FIT_PAD = 24;
/** Fully zoomed out, the whole table takes up this share of the view, leaving a little room around it. */
const MAX_OUT_FILL = 0.85;
/** With the tavern around it, you can step back until you see the whole room, up to its walls. */
const ROOM_OUT_FILL = 0.32;

/** How far out you can zoom: just past the whole table fitting the view. */
function minZoomFor(el: HTMLElement | null): number {
  const s = useStore.getState();
  if (!el || !s.game) return MIN_ZOOM;
  const b = tableBounds(areaRects(s.game.order, s.me, s.acrossTable, s.tableTheme), s.tableTheme);
  const fits = Math.min(el.clientWidth / b.w, (el.clientHeight - handReserve()) / b.h);
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fits * (hasRoom(s) ? ROOM_OUT_FILL : MAX_OUT_FILL)));
}

export function Table() {
  const ref = useRef<HTMLDivElement>(null);
  const camera = useStore((s) => s.camera);
  const order = useStore(useShallow((s) => s.game!.order));
  const me = useStore((s) => s.me);
  const acrossTable = useStore((s) => s.acrossTable);
  const theme = useStore((s) => s.tableTheme);
  const room = useStore(hasRoom);
  const focusRequest = useStore((s) => s.focusRequest);
  const flipping = useStore((s) => s.flipFx?.id ?? null);
  const rects = useMemo(() => areaRects(order, me, acrossTable, theme), [order, me, acrossTable, theme]);
  const [box, setBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const spaceDown = useRef(false);

  const setCamera = useCallback((c: { x: number; y: number; zoom: number }) => useStore.getState().set({ camera: c }), []);

  const fit = useCallback(
    (r: Rect) => {
      const el = ref.current;
      if (!el) return;
      const vw = el.clientWidth;
      const vh = el.clientHeight - handReserve();
      const pad = isMobile() ? 0 : FIT_PAD;
      const zoom = Math.min(MAX_ZOOM, Math.max(minZoomFor(el), Math.min((vw - pad) / r.w, (vh - pad) / r.h)));
      setCamera({ zoom, x: vw / 2 - (r.x + r.w / 2) * zoom, y: vh / 2 - (r.y + r.h / 2) * zoom });
    },
    [setCamera],
  );

  // frames every mat, not the painting's wooden rim, so the cards open as large as they can
  const fitAll = useCallback(() => fit(worldBounds(rects)), [fit, rects]);

  // focus requests from hotkeys / turn tracker
  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.player === 'all') return fitAll();
    const r = rects[focusRequest.player];
    if (!r) return;
    const el = ref.current;
    if (!el || !isMobile()) return fit(r);
    fit(seatView.wide ? r : mobileFrame(r, el.clientWidth, el.clientHeight));
    seatView.camera = useStore.getState().camera;
  }, [focusRequest]);

  useTouchCamera(ref, () => ({ min: minZoomFor(ref.current), max: MAX_ZOOM }));

  // switching the table artwork moves the mats: show the whole table again
  const shownTheme = useRef(theme);
  useEffect(() => {
    if (shownTheme.current === theme) return;
    shownTheme.current = theme;
    fitAll();
  }, [theme]);

  // wheel: mouse wheel zooms around the cursor, trackpad two-finger scroll pans
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.no-wheel')) return;
      e.preventDefault();
      const c = useStore.getState().camera;
      const isZoom = e.ctrlKey || e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 50 && e.deltaX === 0 && Number.isInteger(e.deltaY));
      if (!isZoom) {
        setCamera({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY });
        return;
      }
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      const factor = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) * (e.ctrlKey ? 0.01 : 0.0015));
      const zoom = Math.min(MAX_ZOOM, Math.max(minZoomFor(el), c.zoom * factor));
      const k = zoom / c.zoom;
      setCamera({ zoom, x: px - (px - c.x) * k, y: py - (py - c.y) * k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setCamera]);

  // space-drag pans from anywhere
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as Element).closest('input, textarea')) {
        spaceDown.current = true;
        document.body.classList.add('space-pan');
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDown.current = false;
        document.body.classList.remove('space-pan');
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (isMobile()) return; // useTouchCamera
    // middle mouse or space+left pans even over cards
    if (e.button === 1 || (e.button === 0 && spaceDown.current)) {
      e.stopPropagation();
      e.preventDefault();
      startPan(e);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || isMobile()) return;
    if ((e.target as Element).closest('button, input, .card, .pile, .no-pan')) return;
    useStore.getState().set({ menu: null });
    if (e.shiftKey) startBox(e);
    else startPan(e, true);
  };

  const startPan = (e: React.PointerEvent, clearOnClick = false) => {
    const start = { x: e.clientX, y: e.clientY };
    const c0 = useStore.getState().camera;
    let moved = false;
    document.body.classList.add('panning');
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (Math.hypot(dx, dy) > 3) moved = true;
      setCamera({ ...c0, x: c0.x + dx, y: c0.y + dy });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('panning');
      if (!moved && clearOnClick) useStore.getState().set({ selection: [] });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startBox = (e: React.PointerEvent) => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    const x1 = e.clientX - r.left;
    const y1 = e.clientY - r.top;
    let cur = { x1, y1, x2: x1, y2: y1 };
    setBox(cur);
    const move = (ev: PointerEvent) => {
      cur = { x1, y1, x2: ev.clientX - r.left, y2: ev.clientY - r.top };
      setBox(cur);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setBox(null);
      selectInBox(cur);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const selectInBox = (b: { x1: number; y1: number; x2: number; y2: number }) => {
    const s = useStore.getState();
    const g = s.game!;
    const { x, y, zoom } = s.camera;
    const [bx1, bx2] = [Math.min(b.x1, b.x2), Math.max(b.x1, b.x2)];
    const [by1, by2] = [Math.min(b.y1, b.y2), Math.max(b.y1, b.y2)];
    const picked = g.battlefield.filter((id) => {
      const c = g.cards[id];
      const area = rects[c.controller];
      if (!area) return false;
      const w = areaToWorld(area, c.x, c.y, CARD_W, CARD_H);
      const sx = x + w.x * zoom;
      const sy = y + w.y * zoom;
      return sx < bx2 && sx + CARD_W * zoom > bx1 && sy < by2 && sy + CARD_H * zoom > by1;
    });
    s.set({ selection: [...new Set([...s.selection, ...picked])] });
  };

  return (
    <div
      id="table-viewport"
      ref={ref}
      className={`table-viewport${room ? ' room' : ''}${flipping !== null ? ' flipping' : ''}`}
      style={{
        // the plank texture pans and scales with the table
        ['--wx' as string]: `${camera.x}px`,
        ['--wy' as string]: `${camera.y}px`,
        ['--wz' as string]: camera.zoom,
      }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerDown={onPointerDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="world"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`, width: AREA_W, height: AREA_H }}
      >
        {room && <TableRoom viewport={ref} />}
        <div className="table-top">
          {theme === 'tavern' && <TableArt viewport={ref} />}
          {room && <TableSeats where="table" />}
          <Areas order={order} rects={rects} />
        </div>
      </div>
      {box && (
        <div
          className="select-box"
          style={{
            left: Math.min(box.x1, box.x2),
            top: Math.min(box.y1, box.y2),
            width: Math.abs(box.x2 - box.x1),
            height: Math.abs(box.y2 - box.y1),
          }}
        />
      )}
      <ZoomControls onFit={fitAll} />
    </div>
  );
}

const Areas = memo(function Areas({ order, rects }: { order: PlayerId[]; rects: Record<PlayerId, AreaRect> }) {
  return (
    <>
      {order.map((pid) => (
        <PlayerArea key={pid} pid={pid} rect={rects[pid]} />
      ))}
    </>
  );
});

function ZoomControls({ onFit }: { onFit: () => void }) {
  const zoom = useStore((s) => s.camera.zoom);
  const step = (k: number) => {
    const el = document.getElementById('table-viewport');
    const s = useStore.getState();
    const c = s.camera;
    const z = Math.min(MAX_ZOOM, Math.max(minZoomFor(el), c.zoom * k));
    const px = (el?.clientWidth ?? 0) / 2;
    const py = (el?.clientHeight ?? 0) / 2;
    s.set({ camera: { zoom: z, x: px - (px - c.x) * (z / c.zoom), y: py - (py - c.y) * (z / c.zoom) } });
  };
  return (
    <div className="zoom-controls no-pan">
      <button onClick={() => step(1 / 1.25)} title="Zoom out">−</button>
      <span>{Math.round(zoom * 100)}%</span>
      <button onClick={() => step(1.25)} title="Zoom in">+</button>
      <button onClick={onFit} title="Fit all mats (0)">⤢</button>
    </div>
  );
}
