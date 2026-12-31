// The room's still parts as pictures. Drawing them as vectors takes the graphics
// card so long that zooming fell to 12 frames a second, and any tile that isn't
// ready in time is left empty. So each `.room-layer` in the scenery gets a
// picture of itself underneath, the way a web map has a blurry level under the
// sharp one: it stands in while you zoom and whenever it's sharp enough, and
// under the drawing it fills in for tiles that are late.

import { isMobile } from '../mobile';
import { useStore } from '../store';
import type { Rect } from '../game/geometry';
import { ROOM, UNIT } from './roomRoutes';

/** What the pictures cover, in the painting's pixels: the room, its walls and what you see through the doors. */
const REACH = 370;
const COVERS: Rect = { x: ROOM.x - REACH, y: ROOM.y - REACH, w: ROOM.w + REACH * 2, h: ROOM.h + REACH * 2 };
/** Picture pixels per pixel of the painting. Those at 1 take about 130 MB, too much for a phone. */
const pictureScale = () => (isMobile() ? 0.5 : 1);
/** How far a picture may be stretched before the drawing takes over. More can be seen. */
const STRETCH = 1.15;
/** After the last step of a zoom, the drawing comes back. */
const SETTLE_MS = 160;
/** Let the table open first: each picture takes the page about a fifth of a second. */
const WAIT_MS = 1200;

/** Safari leaves out pictures inside a picture, so the floor would have no boards. It keeps the drawings. */
const able = () => typeof navigator !== 'undefined' && !/^Apple/.test(navigator.vendor);

/** Smaller copies, for further out: shrinking a big one that far makes the rug's threads shimmer. */
const SIZES = [1, 0.5, 0.25] as const;

/** Is a picture sharp enough at this zoom? `dpr` is the screen's pixels per CSS pixel. */
export const pictureWillDo = (zoom: number, dpr: number, scale: number) => zoom * dpr * UNIT <= scale * STRETCH;

/** The smallest size that will do, or the biggest there is. */
export const sizeFor = (zoom: number, dpr: number, scale: number): number => [...SIZES].reverse().find((s) => pictureWillDo(zoom, dpr, scale * s)) ?? SIZES[0];

interface Picture {
  canvas: HTMLCanvasElement;
  size: number;
}

/** Draws one layer into canvases of each size. `defs` is the SVG with the gradients they share. */
async function draw(layer: Element, defs: Element, scale: number): Promise<Picture[]> {
  const xml = (el: Element) => new XMLSerializer().serializeToString(el);
  const [x, y, w, h] = [COVERS.x * UNIT, COVERS.y * UNIT, COVERS.w * UNIT, COVERS.h * UNIT];
  const [pw, ph] = [Math.round(COVERS.w * scale), Math.round(COVERS.h * scale)];
  // the rules that matter from styles.css, which a picture can't see
  const rules = '.room-layer>*{position:absolute}svg{display:block;width:100%;height:100%}';
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="${x} ${y} ${w} ${h}"><foreignObject x="${x}" y="${y}" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:absolute;left:${-x}px;top:${-y}px"><style>${rules}</style>${xml(layer)}</div></foreignObject>${xml(defs)}</svg>`,
  )}`;
  await img.decode();
  let from: CanvasImageSource = img;
  return SIZES.map((size) => {
    const canvas = document.createElement('canvas');
    canvas.width = pw * size;
    canvas.height = ph * size;
    canvas.getContext('2d')!.drawImage(from, 0, 0, canvas.width, canvas.height);
    canvas.className = 'room-picture';
    Object.assign(canvas.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    from = canvas;
    return { canvas, size };
  });
}

/**
 * Makes the pictures for the scenery in `root` once `ready` is, and shows them
 * whenever they'll do (`.pictured`). Without them, or until then, nothing
 * changes. Gives back how to stop.
 */
export function pictureRoom(root: HTMLElement, ready: Promise<unknown>): () => void {
  if (!able()) return () => {};
  const made: Picture[] = [];
  let stopped = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe = () => {};
  const scale = pictureScale();
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  let done = false;
  const show = (zooming: boolean) => {
    const { zoom } = useStore.getState().camera;
    const dpr = window.devicePixelRatio || 1;
    const size = sizeFor(zoom, dpr, scale);
    for (const p of made) p.canvas.style.display = p.size === size ? '' : 'none';
    root.classList.toggle('pictured', done && (zooming || pictureWillDo(zoom, dpr, scale)));
  };

  const make = async () => {
    await Promise.all([ready, pause(WAIT_MS)]);
    const defs = root.querySelector(':scope > svg')!;
    for (const layer of root.querySelectorAll(':scope > .scenery')) {
      if (stopped) return;
      const pictures = await draw(layer, defs, scale);
      if (stopped) return;
      made.push(...pictures);
      show(false);
      layer.before(...pictures.map((p) => p.canvas));
      await pause(100);
    }
    if (stopped) return;
    done = true;
    show(false);
    unsubscribe = useStore.subscribe((s, prev) => {
      if (s.camera.zoom === prev.camera.zoom) return;
      show(true);
      clearTimeout(settle);
      settle = setTimeout(show, SETTLE_MS, false);
    });
  };
  make().catch((e) => console.warn('The room stays a drawing:', e));

  return () => {
    stopped = true;
    clearTimeout(settle);
    unsubscribe();
    made.forEach((p) => p.canvas.remove());
    root.classList.remove('pictured');
  };
}
