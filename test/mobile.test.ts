import { readFileSync, readdirSync } from 'node:fs';
import { expect } from 'chai';
import { AREA_W, CARD_W, PLAY_REGION, areaRects, worldToArea } from '../src/game/geometry';
import { MOBILE_QUERY, isMobile } from '../src/mobile';
import { mobileFrame, pinch, zoomAt, type Cam, type Point } from '../src/ui/touchCamera';

const css = readFileSync(new URL('../src/ui/mobile.css', import.meta.url), 'utf8');

/** The table point under a screen point. */
const under = (c: Cam, p: Point) => ({ x: (p.x - c.x) / c.zoom, y: (p.y - c.y) / c.zoom });
const near = (a: Point, b: Point) => {
  expect(a.x).to.be.closeTo(b.x, 1e-6);
  expect(a.y).to.be.closeTo(b.y, 1e-6);
};

describe('touch version stays out of the browser version', () => {
  it('has every CSS rule inside the touch media query', () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    let head = '';
    const top: string[] = [];
    for (const ch of text) {
      if (ch === '{') {
        if (depth++ === 0) top.push(head.trim());
        head = '';
      } else if (ch === '}') {
        depth--;
        head = '';
      } else if (depth === 0) head += ch;
    }
    expect(depth).to.equal(0);
    expect(head.trim()).to.equal('');
    expect(top.length).to.be.greaterThan(0);
    for (const h of top) expect(h.startsWith(`@media ${MOBILE_QUERY}`), h).to.equal(true);
    // a comma would add a second query that could match a computer
    for (const h of top) expect(h).to.not.include(',');
  });

  it('decides in one place: no other file asks about the pointer', () => {
    const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(tsx?|css)$/.test(f));
    const asking = files.filter((f) => /pointer:\s*(coarse|fine)|hover:\s*(none|hover)/.test(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')));
    expect(asking.map((f) => f.replace(/\\/g, '/')).sort()).to.deep.equal(['mobile.ts', 'ui/mobile.css']);
  });

  it('is off without a touch screen', () => {
    expect(isMobile()).to.equal(false);
  });
});

describe('touch camera', () => {
  const cam: Cam = { x: -120, y: 40, zoom: 0.5 };

  it('zooms around a point', () => {
    const p = { x: 200, y: 300 };
    const z = zoomAt(cam, p, 1.25);
    expect(z.zoom).to.equal(1.25);
    near(under(z, p), under(cam, p));
  });

  it('keeps the table under both fingers while pinching and moving', () => {
    const from: [Point, Point] = [{ x: 100, y: 200 }, { x: 200, y: 200 }];
    const to: [Point, Point] = [{ x: 90, y: 260 }, { x: 290, y: 260 }];
    const z = pinch(cam, from, to, 0.05, 2.5);
    expect(z.zoom).to.be.closeTo(1, 1e-9);
    near(under(z, to[0]), under(cam, from[0]));
    near(under(z, to[1]), under(cam, from[1]));
  });

  it('stops at the zoom limits, even with the fingers together', () => {
    const at: [Point, Point] = [{ x: 100, y: 100 }, { x: 100, y: 100 }];
    const apart: [Point, Point] = [{ x: 0, y: 100 }, { x: 400, y: 100 }];
    expect(pinch(cam, at, apart, 0.1, 2.5).zoom).to.equal(2.5);
    expect(pinch(cam, apart, at, 0.1, 2.5).zoom).to.equal(0.1);
  });
});

describe('framing a mat on a small screen', () => {
  const order = ['a', 'b', 'c'];
  const zoom = (r: { w: number; h: number }, vw: number, vh: number) => Math.min(vw / r.w, vh / r.h);

  it('keeps cards big enough to tap on an upright phone', () => {
    const f = mobileFrame(areaRects(order, 'a').a, 390, 550);
    expect(CARD_W * zoom(f, 390, 550)).to.be.greaterThan(48);
  });

  it('shows whole rows when the screen is wide', () => {
    const f = mobileFrame(areaRects(order, 'a').a, 790, 260);
    expect(f.w).to.be.at.least(PLAY_REGION.w);
    expect(f.w).to.be.below(AREA_W);
  });

  it('starts where cards land, also on a mat turned to face its owner', () => {
    for (const across of [false, true]) {
      for (const [id, area] of Object.entries(areaRects(order, 'a', across))) {
        const f = mobileFrame(area, 390, 550);
        const local = worldToArea(area, f.x, f.y, f.w, f.h);
        expect(local.x, id).to.equal(PLAY_REGION.x - 8);
        expect(local.y, id).to.equal(PLAY_REGION.y - 8);
      }
    }
  });
});
