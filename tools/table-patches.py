#!/usr/bin/env python3
"""Cut the small pictures the animated tavern table needs out of the painting.

    python3 tools/table-patches.py        (needs Pillow and numpy)

Reads the 8x tiles in src/assets/table/8/ and writes src/assets/table/life/:
  candle<n>.webp  the candle with its painted flame removed, so a moving flame
                  can be drawn over it (and smoke when it's out)
  pillar<n>.webp  a whole unlit candle cut out along its ink outline, for the
                  side tables in the room
  foam<n>.webp    just the foam of a mug, cut to its outline, so it can heave

Positions are in the original art's 1344x756 pixels and must match FLAMES and
FOAMS in src/ui/tableProps.ts, which place these pictures. Run it again if the
painting changes.
"""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent / 'src/assets/table'
OUT = ROOT / 'life'
SCALE = 8  # tile pixels per original pixel

# x, y of the wick's top; the flame's height above it and its half width; how far it hangs below
FLAMES = [
    (629.1, 215.7, 21.5, 5.6, 4.0),
    (486.6, 324.0, 22.5, 6.2, 3.2),
    (448.3, 370.5, 18.0, 4.9, 1.6),
    (354.8, 391.4, 26.5, 6.8, 1.6),
    (942.9, 332.2, 26.0, 6.6, 4.0),
    (983.6, 378.4, 21.0, 6.0, 3.2),
    (712.0, 501.1, 22.6, 6.2, 3.2),
]
# which of those stand alone, and the box around the whole candle: left, top, right, bottom of the wick
PILLARS = [(0, 31, 21, 33, 54), (6, 35, 23, 35, 56)]
# centre of the foam
FOAMS = [(80.4, 183.9, 27.5, 24.0), (1256.7, 82.2, 27.5, 24.0), (1267.6, 517.9, 27.5, 24.0)]


def painting() -> Image.Image:
    im = Image.new('RGB', (8 * 1344, 4 * 1512))
    for c in range(8):
        for r in range(4):
            im.paste(Image.open(ROOT / f'8/{c}_{r}.webp').convert('RGB'), (c * 1344, r * 1512))
    return im


def unlit(im: Image.Image, x: float, y: float, h: float, hw: float, below: float) -> Image.Image:
    """Fill the flame in from the wood and wax on either side of it, row by row (the grain runs across)."""
    pad = 3.0  # original pixels kept around the flame, faded out at the edge
    box = [round(v * SCALE) for v in (x - hw - pad, y - h - pad, x + hw + pad, y + below + pad)]
    a = np.asarray(im.crop(box)).astype(float)
    rows, cols, _ = a.shape
    edge = 10
    left = a[:, :edge].mean(axis=1, keepdims=True)
    right = a[:, -edge:].mean(axis=1, keepdims=True)
    t = np.linspace(0, 1, cols)[None, :]
    # the candle's rim can be higher on one side: follow it across instead of straight over
    lo = round((pad + h * 0.35) * SCALE)
    hi = round((pad + h * 0.95) * SCALE)
    rim_l = lo + int(left[lo:hi, 0].mean(axis=1).argmin())
    rim_r = lo + int(right[lo:hi, 0].mean(axis=1).argmin())
    y_at = np.arange(rows)[:, None].astype(float)
    off = np.abs(y_at - (rim_l + (rim_r - rim_l) * t)) / SCALE
    slope = (rim_r - rim_l) * np.clip(1.6 - off / 2.5, 0, 1)
    row_l = np.clip(np.rint(y_at - slope * t), 0, rows - 1).astype(int)
    row_r = np.clip(np.rint(y_at + slope * (1 - t)), 0, rows - 1).astype(int)
    fill = left[row_l, 0] * (1 - t[..., None]) + right[row_r, 0] * t[..., None]
    # the wick stays: it's the dark part near the middle, at the bottom
    lum = a.mean(axis=2)
    wick = np.zeros((rows, cols))
    top = round((h + pad - 1.5) * SCALE)
    mid = cols // 2
    span = round(2.6 * SCALE)
    wick[top:, mid - span : mid + span] = np.clip((150 - lum[top:, mid - span : mid + span]) / 50, 0, 1)
    out = fill * (1 - wick[..., None]) + a * wick[..., None]
    alpha = Image.new('L', (cols, rows), 0)
    m = round(1.2 * SCALE)
    ImageDraw.Draw(alpha).rounded_rectangle((m, m, cols - m, rows - m), radius=2 * SCALE, fill=255)
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.45 * SCALE))
    img = Image.fromarray(out.clip(0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(0.8))
    img.putalpha(alpha)
    return img


def pillar(im: Image.Image, n: int, left: float, top: float, right: float, bottom: float) -> Image.Image:
    """The candle without its flame, and nothing of the table: whatever can be reached from the edge without crossing the ink."""
    x, y, h, hw, below = FLAMES[n]
    pad = 3.0
    whole = im.copy()
    out = unlit(im, x, y, h, hw, below)
    whole.paste(out, (round((x - hw - pad) * SCALE), round((y - h - pad) * SCALE)), out)
    crop = whole.crop([round(v * SCALE) for v in (x - left, y - top, x + right, y + bottom)])
    ink = (np.asarray(crop).astype(int).max(axis=2) < 96).astype('uint8') * 255
    # close the small gaps where the flame crossed the outline
    m = Image.fromarray(ink).filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9)).copy()
    big = Image.new('L', (m.width + 2, m.height + 2), 0)
    big.paste(m, (1, 1))
    ImageDraw.floodfill(big, (0, 0), 200)
    kept = np.where(np.asarray(big) == 200, 0, 255).astype('uint8')[1:-1, 1:-1]
    # drop lines of the table that touch it, then keep only the piece the wick is in
    kept = Image.fromarray(kept).filter(ImageFilter.MinFilter(25)).filter(ImageFilter.MaxFilter(25)).copy()
    ImageDraw.floodfill(kept, (round(left * SCALE), round((top + 8) * SCALE)), 128)
    inside = np.asarray(kept) == 128
    # its shadow is as dark as the ink: keep the wax, and no more around it than the ink is thick
    a = np.asarray(crop).astype(int)
    wax = Image.fromarray(((a.max(axis=2) > 150) & inside).astype('uint8') * 255).filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7))
    reach = np.asarray(wax.filter(ImageFilter.MaxFilter(17)).filter(ImageFilter.MaxFilter(5))) > 0
    alpha = Image.fromarray((inside & reach).astype('uint8') * 255).filter(ImageFilter.GaussianBlur(1.4))
    crop.putalpha(alpha)
    return crop.resize((crop.width // 2, crop.height // 2), Image.LANCZOS)


def foam(im: Image.Image, x: float, y: float, rx: float, ry: float) -> Image.Image:
    """Everything cream-coloured that connects to the middle, holes filled, edge pulled in off the outline."""
    box = [round(v * SCALE) for v in (x - rx, y - ry, x + rx, y + ry)]
    crop = im.crop(box)
    a = np.asarray(crop).astype(int)
    cream = ((a[..., 0] > 178) & (a[..., 2] > 118)).astype('uint8') * 255
    m = Image.fromarray(cream).filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))
    m = m.copy()
    seed = (crop.width // 2, crop.height // 2)
    ImageDraw.floodfill(m, seed, 128)
    solid = Image.fromarray(np.where(np.asarray(m) == 128, 255, 0).astype('uint8'))
    # fill the marks drawn on the foam: whatever the outside can't reach
    big = Image.new('L', (solid.width + 2, solid.height + 2), 0)
    big.paste(solid, (1, 1))
    ImageDraw.floodfill(big, (0, 0), 200)
    solid = Image.fromarray(np.where(np.asarray(big) == 200, 0, 255).astype('uint8')).crop((1, 1, solid.width + 1, solid.height + 1))
    alpha = solid.filter(ImageFilter.MinFilter(15)).filter(ImageFilter.GaussianBlur(5))
    crop.putalpha(alpha)
    return crop


def main() -> None:
    OUT.mkdir(exist_ok=True)
    im = painting()
    for i, f in enumerate(FLAMES):
        unlit(im, *f).save(OUT / f'candle{i}.webp', quality=88)
    for i, f in enumerate(PILLARS):
        pillar(im, *f).save(OUT / f'pillar{i}.webp', quality=88)
    for i, f in enumerate(FOAMS):
        foam(im, *f).save(OUT / f'foam{i}.webp', quality=84)
    for p in sorted(OUT.iterdir()):
        print(p.name, Image.open(p).size, p.stat().st_size)


if __name__ == '__main__':
    main()
