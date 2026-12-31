// The painted tavern table, sharp at every zoom (see tableTiles.ts).

import { memo, useEffect, useState, type RefObject } from 'react';
import { useShallow } from 'zustand/react/shallow';
import base from '../assets/table/base.webp';
import { TAVERN_BG } from '../game/geometry';
import { useStore } from '../store';
import { TableFood } from './foodArt';
import { TableLife } from './TableLife';
import { visibleTiles, type Tile } from './tableTiles';

const FILES = import.meta.glob<string>('../assets/table/*/*.webp', { eager: true, query: '?url', import: 'default' });

/** Memo: the table around it renders on every step of a pan. */
export const TableArt = memo(function TableArt({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, [viewport]);
  // only re-renders when the set of tiles changes, not on every pan
  const ids = useStore(useShallow((s) => visibleTiles(s.camera, view, window.devicePixelRatio || 1).map((t) => t.id)));
  const tiles = visibleTiles(useStore.getState().camera, view, window.devicePixelRatio || 1).filter((t) => ids.includes(t.id));
  return (
    <div className="table-art" style={{ left: TAVERN_BG.x, top: TAVERN_BG.y, width: TAVERN_BG.w, height: TAVERN_BG.h }}>
      <img src={base} alt="" draggable={false} style={{ left: 0, top: 0, width: '100%', height: '100%' }} />
      {tiles.map((t) => (
        <TileImage key={t.id} t={t} />
      ))}
      <TableFood />
      <TableLife view={view} />
    </div>
  );
});

const TileImage = memo(
  function TileImage({ t }: { t: Tile }) {
    return <img src={FILES[`../assets/table/${t.id}.webp`]} alt="" draggable={false} decoding="async" style={{ left: t.x, top: t.y, width: t.w, height: t.h }} />;
  },
  (a, b) => a.t.id === b.t.id,
);
