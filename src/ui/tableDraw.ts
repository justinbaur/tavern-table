// The moving things on the tavern table: each one keeps its own little
// simulation (`update`) and paints itself over the artwork (`draw`), in the
// original art's pixels. TableLife.tsx owns the canvases and the clock.

import type { Rect } from '../game/geometry';
import { FLAME_PAD, FOAM_HALF, type ALES, type FlameSpot, type Food, type FoamSpot, type PotionSpot, type Pt } from './tableProps';

type Ctx = CanvasRenderingContext2D;

const TAU = Math.PI * 2;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
/** Ease `v` toward `to`, the same at any frame rate. */
const toward = (v: number, to: number, perSec: number, dt: number) => to + (v - to) * Math.exp(-perSec * dt);
const drop = <T>(list: T[], gone: (x: T) => boolean) => {
  for (let i = list.length - 1; i >= 0; i--) if (gone(list[i])) list.splice(i, 1);
};

export interface Prop {
  /** The part of the painting it may draw on. */
  readonly rect: Rect;
  /** Big soft things needn't be drawn as sharp as the rest. */
  readonly maxScale?: number;
  update(dt: number, t: number): void;
  draw(ctx: Ctx): void;
}

// ------------------------------------------------------------------ candles

interface Speck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
}

/** Below this the flame is just a lit wick, and then nothing. */
const LIT = 0.12;
/**
 * How far a flame bends by itself, and with the air in the room, in half-widths
 * of the flame. Seen at the opening view a half-width is only about 7 pixels, so
 * much less than this can't be seen.
 */
const SWAY = 1.5;
const AIR = 1.25;
/** Any further and it would be cut off by the edge of its canvas. */
const MAX_LEAN = 3;

export class Flame implements Prop {
  readonly rect: Rect;
  /** How big it should burn (1 as painted, 0 out). Set from the player's life. */
  size = 1;
  /** Seconds it stays blown out regardless of `size`. */
  private dark = 0;
  private now = 1;
  private gust = 0;
  private flare = 0;
  private wind = 1;
  private readonly seed = rand(0, 100);
  private lean = 0;
  private curl = 0;
  private height = 1;
  private smoke: Speck[] = [];
  private smoking = 0;
  private sparks: Speck[] = [];

  constructor(readonly spot: Omit<FlameSpot, 'seat'>) {
    const w = spot.hw * 3 + 4;
    const up = spot.h * 2 + 6;
    this.rect = { x: spot.x - w, y: spot.y - up, w: w * 2, h: up + spot.below + FLAME_PAD + 1 };
  }

  /** A draught: the flame ducks and leans, then recovers. */
  blow(strength: number, wind = this.wind) {
    this.gust = Math.max(this.gust, Math.min(1, strength));
    this.wind = wind;
  }

  flareUp(strength: number) {
    this.flare = Math.max(this.flare, strength);
    for (let i = 0; i < 2 + strength * 4; i++) this.spark();
  }

  blowOut(seconds: number) {
    this.dark = seconds;
  }

  /** How much light it gives right now. */
  get light(): number {
    return this.now < LIT ? 0 : Math.min(1.5, this.now * this.height * (1 + this.flare * 0.5));
  }

  private spark() {
    const { x, y, h, hw } = this.spot;
    if (this.now < LIT || this.sparks.length > 12) return;
    this.sparks.push({ x: x + rand(-hw, hw) * 0.4, y: y - h * rand(0.5, 0.9), vx: rand(-3, 3), vy: -rand(9, 20), age: 0, life: rand(0.6, 1.4) });
  }

  update(dt: number, t: number) {
    const { x, y } = this.spot;
    const wasLit = this.now >= LIT;
    if (this.dark > 0) this.dark = Math.max(0, this.dark - dt);
    const target = this.dark > 0 ? 0 : this.size;
    this.now = toward(this.now, target, target === 0 ? 9 : 2.5, dt);
    this.gust = toward(this.gust, 0, 1.9, dt);
    this.flare = toward(this.flare, 0, 1.6, dt);
    const lit = this.now >= LIT;
    if (wasLit && !lit) this.smoking = 2.6;
    if (!wasLit && lit) this.flareUp(0.5);

    // slow sway, quicker flutter, and a shiver while the draught lasts
    const s = t + this.seed;
    const sway = Math.sin(s * 1.5) * 0.5 + Math.sin(s * 3.1 + 1) * 0.36 + Math.sin(s * 7.3) * 0.2;
    // the air in the room moves too, reaching one candle after the other
    const r = t - x / 450;
    const air = Math.sin(r * 0.9) * Math.sin(r * 0.31 + 1);
    const shiver = Math.sin(s * 23) * 0.5 + Math.sin(s * 31) * 0.3;
    const push = (sway * SWAY + air * AIR) * (1 - this.gust * 0.6) + this.gust * (this.wind * 2.4 + shiver * 0.9);
    this.lean = toward(this.lean, Math.max(-MAX_LEAN, Math.min(MAX_LEAN, push)), 14, dt);
    this.curl = toward(this.curl, this.lean, 8, dt); // the tip follows late
    const breath = 1 + Math.sin(s * 2.1) * 0.05 + Math.sin(s * 5.3 + 2) * 0.035 + Math.sin(s * 11.7) * 0.02;
    // bending over, it reaches less high
    this.height = breath * (1 - 0.05 * this.curl ** 2) * (1 - this.gust * 0.5) * (1 + this.flare * 0.35);

    if (Math.random() < dt * 0.05) this.spark();
    for (const p of this.sparks) {
      p.age += dt;
      p.x += (p.vx + Math.sin(p.age * 9 + p.life * 20) * 4) * dt;
      p.y += p.vy * dt;
    }
    drop(this.sparks, (p) => p.age > p.life);

    if (lit) this.smoking = 0;
    if (this.smoking > 0) {
      this.smoking -= dt;
      if (Math.random() < dt * 22) this.smoke.push({ x, y: y - 0.5, vx: rand(-0.6, 0.6), vy: -rand(11, 14), age: 0, life: rand(1.8, 2.6) });
    }
    for (const p of this.smoke) {
      p.age += dt;
      p.x += (p.vx + Math.sin(t * 2.2 + p.y * 0.16) * 3.2 * Math.min(1, p.age)) * dt;
      p.y += p.vy * dt;
    }
    drop(this.smoke, (p) => p.age > p.life);
  }

  draw(ctx: Ctx) {
    const { x, y } = this.spot;
    for (const p of this.smoke) {
      const k = p.age / p.life;
      ctx.fillStyle = `rgba(214,206,196,${0.2 * (1 - k) * Math.min(1, p.age * 5)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.7 + k * 2.8, 0, TAU);
      ctx.fill();
    }
    if (this.now >= LIT) this.drawFlame(ctx);
    else if (this.smoking > 0) {
      ctx.fillStyle = `rgba(255,120,50,${Math.min(1, this.smoking / 1.5) * 0.9})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.7, 0, TAU);
      ctx.fill();
    }
    for (const p of this.sparks) {
      ctx.fillStyle = `rgba(255,${Math.round(210 - 90 * (p.age / p.life))},90,${1 - p.age / p.life})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.45, 0, TAU);
      ctx.fill();
    }
  }

  private drawFlame(ctx: Ctx) {
    const { x, y, h, hw, below } = this.spot;
    const size = Math.min(1.5, this.now * this.height);
    const w = hw * 1.12 * (0.55 + 0.45 * Math.min(1.15, this.now)) * (1 - this.gust * 0.12);
    const by = y + below * 0.8;
    const tall = (h + below * 0.8) * size;
    const lean = this.lean * hw;
    const curl = this.curl * hw;

    const halo = ctx.createRadialGradient(x + lean * 0.4, by - tall * 0.42, 0, x + lean * 0.4, by - tall * 0.42, hw * 2.7);
    halo.addColorStop(0, `rgba(255,190,90,${0.34 * Math.min(1, this.now)})`);
    halo.addColorStop(1, 'rgba(255,170,70,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(this.rect.x, this.rect.y, this.rect.w, this.rect.h);

    // orange edge, yellow body, pale core, like the painted ones
    this.teardrop(ctx, x, by, w, tall, lean, curl);
    const g = ctx.createLinearGradient(0, by, 0, by - tall);
    g.addColorStop(0, 'rgba(255,236,170,0.75)');
    g.addColorStop(0.3, 'rgba(255,214,112,0.96)');
    g.addColorStop(0.7, 'rgba(248,176,68,0.97)');
    g.addColorStop(1, 'rgba(232,140,44,0.9)');
    ctx.fillStyle = g;
    ctx.fill();

    this.teardrop(ctx, x, by - tall * 0.02, w * 0.78, tall * 0.8, lean * 0.8, curl * 0.75);
    const mid = ctx.createLinearGradient(0, by, 0, by - tall * 0.8);
    mid.addColorStop(0, 'rgba(255,246,200,0.8)');
    mid.addColorStop(0.45, 'rgba(255,240,170,0.95)');
    mid.addColorStop(1, 'rgba(255,205,100,0.35)');
    ctx.fillStyle = mid;
    ctx.fill();

    this.teardrop(ctx, x, by - tall * 0.05, w * 0.5, tall * 0.5, lean * 0.5, curl * 0.4);
    ctx.fillStyle = 'rgba(255,253,232,0.85)';
    ctx.fill();

    // the wick shows through the bottom of the flame
    ctx.strokeStyle = 'rgba(92,30,12,0.75)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + 0.4);
    ctx.lineTo(x + 0.2, by + 0.4);
    ctx.stroke();
  }

  private teardrop(ctx: Ctx, x: number, by: number, w: number, h: number, lean: number, curl: number) {
    const tip = x + curl;
    ctx.beginPath();
    ctx.moveTo(x, by);
    ctx.bezierCurveTo(x + w * 0.85, by, x + w * 1.2 + lean * 0.1, by - h * 0.26, x + w * 0.78 + lean * 0.3, by - h * 0.46);
    ctx.bezierCurveTo(x + w * 0.45 + lean * 0.6, by - h * 0.66, tip + w * 0.08, by - h * 0.84, tip, by - h);
    ctx.bezierCurveTo(tip - w * 0.08, by - h * 0.84, x - w * 0.45 + lean * 0.6, by - h * 0.66, x - w * 0.78 + lean * 0.3, by - h * 0.46);
    ctx.bezierCurveTo(x - w * 1.2 + lean * 0.1, by - h * 0.26, x - w * 0.85, by, x, by);
    ctx.closePath();
  }
}

// ------------------------------------------------------------------ the brazier

interface Tongue {
  /** Where it stands in the coals, from the middle. */
  x: number;
  y: number;
  /** How high and how wide it gets. */
  h: number;
  w: number;
  /** Seconds from flaring up to burning out, and how far along it is (0…1). */
  life: number;
  k: number;
  /** Which way the tip curls, changing with this phase. */
  phase: number;
}

const TONGUES = 26;
/** How far from the middle of the coals flames still stand. */
const BED = 100;

/**
 * The fire in the brazier, in the style of the painted candles: tongues that
 * leap up out of the coals one after the other and burn out, sparks, and a
 * little smoke. All tongues share each layer of colour, so they melt into one fire.
 */
export class Blaze implements Prop {
  readonly rect: Rect;
  readonly maxScale = 2;
  private tongues: Tongue[] = [];
  private embers: { x: number; y: number; r: number; phase: number }[] = [];
  private sparks: Speck[] = [];
  private smoke: Speck[] = [];
  private heat = 0;
  private wind = 0;
  private lean = 0;
  private t = 0;

  constructor(
    private readonly x: number,
    private readonly y: number,
  ) {
    this.rect = { x: x - 205, y: y - 350, w: 410, h: 490 };
    for (let i = 0; i < TONGUES; i++) this.tongues.push(this.tongue(i, rand(0, 1)));
    for (let i = 0; i < 26; i++) {
      const [a, d] = [i * 2.4, Math.sqrt((i + 0.5) / 26) * 112];
      this.embers.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: rand(9, 20), phase: rand(0, TAU) });
    }
  }

  private tongue(i: number, k = 0): Tongue {
    // spread evenly over the bed, a little different each time
    const a = i * 2.4 + rand(-0.3, 0.3);
    const d = Math.sqrt((i + 0.5) / TONGUES) * BED;
    const mid = 1 - d / BED;
    return { x: Math.cos(a) * d, y: Math.sin(a) * d * 0.8 + 14, h: rand(66, 100) + mid * 92, w: rand(26, 36) + mid * 14, life: rand(0.8, 1.5), k, phase: rand(0, TAU) };
  }

  /** Blaze up, throwing sparks. */
  stoke(strength: number) {
    this.heat = Math.max(this.heat, strength);
    for (let i = 0; i < strength * 22; i++) this.spark();
  }

  blow(strength: number, wind: number) {
    this.wind = strength * wind;
    this.stoke(strength * 0.3);
  }

  private spark() {
    if (this.sparks.length > 60) return;
    this.sparks.push({ x: rand(-70, 70), y: rand(-80, 20), vx: rand(-16, 16), vy: -rand(70, 150) * (1 + this.heat * 0.5), age: 0, life: rand(0.7, 1.7) });
  }

  update(dt: number, t: number) {
    this.t = t;
    this.heat = toward(this.heat, 0, 0.9, dt);
    this.wind = toward(this.wind, 0, 1.4, dt);
    const air = Math.sin(t * 0.7) * Math.sin(t * 0.23 + 2);
    this.lean = toward(this.lean, air * 16 + this.wind * 60, 5, dt);
    this.tongues.forEach((f, i) => {
      f.k += dt / f.life;
      if (f.k >= 1) this.tongues[i] = this.tongue(i);
    });
    if (Math.random() < dt * (3.2 + this.heat * 14)) this.spark();
    for (const p of this.sparks) {
      p.age += dt;
      p.x += (p.vx + this.lean * 0.8 + Math.sin(p.age * 7 + p.life * 30) * 26) * dt;
      p.y += p.vy * dt;
      p.vy *= 1 - 0.35 * dt;
    }
    drop(this.sparks, (p) => p.age > p.life);
    if (Math.random() < dt * 2.4) this.smoke.push({ x: rand(-30, 30), y: -rand(110, 140), vx: rand(-5, 5), vy: -rand(38, 52), age: 0, life: rand(2.2, 3.2) });
    for (const p of this.smoke) {
      p.age += dt;
      p.x += (p.vx + this.lean * 0.7 + Math.sin(t * 1.3 + p.life * 9) * 9) * dt;
      p.y += p.vy * dt;
    }
    drop(this.smoke, (p) => p.age > p.life);
  }

  draw(ctx: Ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    for (const p of this.smoke) {
      const k = p.age / p.life;
      const r = 20 + k * 34;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, `rgba(150,146,142,${0.13 * Math.sin(k * Math.PI)})`);
      g.addColorStop(1, 'rgba(150,146,142,0)');
      ctx.fillStyle = g;
      ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }

    // the coals breathe, each in its own time
    ctx.globalCompositeOperation = 'lighter';
    for (const e of this.embers) {
      const a = 0.3 + 0.22 * Math.sin(this.t * 1.7 + e.phase) + this.heat * 0.2;
      const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, e.r);
      g.addColorStop(0, `rgba(255,150,40,${a})`);
      g.addColorStop(1, 'rgba(255,70,10,0)');
      ctx.fillStyle = g;
      ctx.fillRect(e.x - e.r, e.y - e.r, e.r * 2, e.r * 2);
    }
    const breath = 0.3 + Math.sin(this.t * 5.1) * 0.03 + Math.sin(this.t * 8.7) * 0.03 + this.heat * 0.15;
    const halo = ctx.createRadialGradient(0, -30, 10, 0, -30, 190);
    halo.addColorStop(0, `rgba(255,150,50,${breath})`);
    halo.addColorStop(0.45, `rgba(255,120,35,${breath * 0.4})`);
    halo.addColorStop(1, 'rgba(255,100,20,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(-190, -220, 380, 380);
    ctx.globalCompositeOperation = 'source-over';

    // those at the back first
    const lit = [...this.tongues].sort((a, b) => a.y - b.y);
    this.layer(ctx, lit, 1, 1, ['rgba(214,74,16,0)', 'rgba(232,96,22,0.8)', 'rgba(222,78,18,0.72)']);
    this.layer(ctx, lit, 0.76, 0.76, ['rgba(255,150,40,0)', 'rgba(255,164,48,0.92)', 'rgba(250,140,38,0.85)']);
    this.layer(ctx, lit, 0.52, 0.52, ['rgba(255,214,110,0)', 'rgba(255,220,118,0.95)', 'rgba(255,200,86,0.9)']);
    this.layer(ctx, lit.filter((f) => Math.hypot(f.x, f.y - 14) < BED * 0.75), 0.3, 0.3, ['rgba(255,250,214,0)', 'rgba(255,250,218,0.95)', 'rgba(255,244,190,0.85)']);

    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.sparks) {
      const k = p.age / p.life;
      ctx.fillStyle = `rgba(255,${Math.round(200 - 110 * k)},70,${(1 - k * k) * Math.max(0, Math.min(1, (p.y + 345) / 70))})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5 - k * 1.3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Every tongue in one colour, at a share of its width and height. */
  private layer(ctx: Ctx, tongues: Tongue[], wide: number, high: number, [foot, body, tip]: [string, string, string]) {
    for (const f of tongues) {
      // up fast, then thinner and thinner as it burns out
      const grown = f.k < 0.35 ? Math.sin((f.k / 0.35) * (Math.PI / 2)) : 1 + (f.k - 0.35) * 0.35;
      const thin = f.k < 0.5 ? 1 : 1 - (f.k - 0.5) * 1.7;
      const h = f.h * grown * high * (1 + this.heat * 0.3);
      const w = f.w * wide * Math.max(0.08, thin) * (1 + this.heat * 0.15);
      const s = this.t * 4.6 + f.phase;
      // drawn together over the middle, as fire is
      const pull = -f.x * 0.35 * grown + this.lean;
      const belly = pull * 0.35 + Math.sin(s) * w * 0.35;
      const end = pull * high + Math.sin(s - 1.1) * w * 0.9;
      const { x, y } = f;
      ctx.beginPath();
      ctx.moveTo(x - w * 0.55, y);
      ctx.bezierCurveTo(x - w * 1.25, y - h * 0.24, x + belly - w * 0.95, y - h * 0.4, x + belly - w * 0.32, y - h * 0.62);
      ctx.quadraticCurveTo(x + (belly + end) / 2 - w * 0.02, y - h * 0.8, x + end, y - h);
      ctx.quadraticCurveTo(x + (belly + end) / 2 + w * 0.42, y - h * 0.76, x + belly + w * 0.5, y - h * 0.54);
      ctx.bezierCurveTo(x + belly + w * 1.05, y - h * 0.34, x + w * 1.2, y - h * 0.2, x + w * 0.55, y);
      ctx.quadraticCurveTo(x, y + w * 0.55, x - w * 0.55, y);
      const g = ctx.createLinearGradient(0, y + w * 0.4, 0, y - h);
      g.addColorStop(0, foot);
      g.addColorStop(0.22, body);
      g.addColorStop(0.7, tip);
      g.addColorStop(1, tip);
      ctx.globalAlpha = Math.min(1, f.k * 8, (1 - f.k) * 3.2);
      ctx.fillStyle = g;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/** The lantern on the bar, from above: a flame wandering behind the glass, under its iron cage. */
export class Lantern implements Prop {
  readonly rect: Rect;
  private bright = 1;
  private gust = 0;
  private t = 0;

  constructor(
    private readonly x: number,
    private readonly y: number,
    /** Of the glass. */
    private readonly r: number,
  ) {
    this.rect = { x: x - r - 2, y: y - r - 2, w: r * 2 + 4, h: r * 2 + 4 };
  }

  get light() {
    return this.bright;
  }

  blow(strength: number) {
    this.gust = Math.max(this.gust, strength);
  }

  update(dt: number, t: number) {
    this.t = t;
    this.gust = toward(this.gust, 0, 2, dt);
    const flicker = 0.9 + Math.sin(t * 2.3) * 0.05 + Math.sin(t * 6.1 + 1) * 0.04 + Math.sin(t * 12.7) * 0.025;
    this.bright = toward(this.bright, flicker - this.gust * (0.3 + 0.2 * Math.sin(t * 21)), 16, dt);
  }

  draw(ctx: Ctx) {
    const { r, t, bright } = this;
    ctx.save();
    ctx.translate(this.x, this.y);
    const [fx, fy] = [Math.sin(t * 1.4) * r * 0.1 + Math.sin(t * 3.7) * r * 0.05, Math.cos(t * 1.1) * r * 0.08];
    const g = ctx.createRadialGradient(fx, fy, 0, 0, 0, r);
    g.addColorStop(0, `rgba(255,252,232,${bright})`);
    g.addColorStop(0.26, `rgba(255,236,166,${bright})`);
    g.addColorStop(0.6, `rgba(250,186,84,${0.92 * bright})`);
    g.addColorStop(1, `rgba(176,98,34,${0.85 * bright})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    // light caught in the glass
    ctx.strokeStyle = 'rgba(255,250,226,0.5)';
    ctx.lineWidth = r * 0.06;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, Math.PI * 1.08, Math.PI * 1.42);
    ctx.stroke();
    // the cage, and the cap with its ring
    for (const [width, colour] of [[r * 0.24, '#1d120b'], [r * 0.13, '#5a5450']] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        ctx.moveTo(Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2);
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#1d120b';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.31, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#6d6a68';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.25, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#c9a25a';
    ctx.lineWidth = r * 0.07;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.13, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
}

// ------------------------------------------------------------------ potions

const isEllipse = (b: PotionSpot['body']): b is readonly [number, number, number, number] => typeof b[0] === 'number';

function polygon(ctx: Ctx, pts: readonly Pt[]) {
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

interface Bubble {
  x: number;
  y: number;
  r: number;
  v: number;
  pop: number;
  phase: number;
}
interface Ring {
  x: number;
  y: number;
  r: number;
  age: number;
}
const RING_S = 0.45;

export class Potion implements Prop {
  readonly rect: Rect;
  private readonly mid: { x: number; y: number; r: number };
  private fizz = 0;
  private owed = 0;
  private glow = 0;
  private readonly seed = rand(0, 100);
  private bubbles: Bubble[] = [];
  private rings: Ring[] = [];

  constructor(readonly spot: PotionSpot) {
    const b = spot.body;
    const xs = isEllipse(b) ? [b[0] - b[2], b[0] + b[2]] : b.map((p) => p[0]);
    const ys = isEllipse(b) ? [b[1] - b[3], b[1] + b[3]] : b.map((p) => p[1]);
    const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const r = (Math.max(x2 - x1, y2 - y1) / 2) * 1.75;
    this.mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, r };
    this.rect = { x: this.mid.x - r, y: this.mid.y - r, w: r * 2, h: r * 2 };
  }

  stir(strength: number) {
    this.fizz = Math.min(1.4, Math.max(this.fizz, strength));
  }

  update(dt: number, t: number) {
    const { x0, x1, bottom, top } = this.spot;
    this.fizz = toward(this.fizz, 0, 0.75, dt);
    this.glow = toward(this.glow, 0.13 + Math.sin((t + this.seed) * 0.9) * 0.07 + this.fizz * 0.6, 5, dt);
    const width = x1 - x0;
    this.owed += dt * width * (0.045 + this.fizz * 0.8);
    while (this.owed > 1) {
      this.owed--;
      if (this.bubbles.length > 40) continue;
      // the bottle is round: start higher up toward its sides
      const side = rand(-1, 1);
      this.bubbles.push({
        x: (x0 + x1) / 2 + (side * width) / 2,
        y: bottom - side * side * (bottom - top) * 0.3,
        r: rand(0.5, 1.15) * (width < 16 ? 0.75 : 1),
        v: rand(5, 9) * (1 + this.fizz * 1.4),
        pop: top + rand(-2, 4),
        phase: rand(0, TAU),
      });
    }
    for (const b of this.bubbles) {
      b.y -= b.v * dt;
      b.x += Math.sin(t * 5 + b.phase) * dt * 1.6;
      b.r += dt * 0.08;
      if (b.y <= b.pop) this.rings.push({ x: b.x, y: b.y, r: b.r, age: 0 });
    }
    drop(this.bubbles, (b) => b.y <= b.pop);
    for (const r of this.rings) r.age += dt;
    drop(this.rings, (r) => r.age > RING_S);
  }

  draw(ctx: Ctx) {
    const { body, tag, rgb } = this.spot;
    const { x, y, r } = this.mid;
    ctx.save();
    if (tag) {
      ctx.beginPath();
      ctx.rect(this.rect.x, this.rect.y, this.rect.w, this.rect.h);
      polygon(ctx, tag);
      ctx.clip('evenodd');
    }
    // coloured light on the tray
    const spill = ctx.createRadialGradient(x, y, r * 0.3, x, y, r);
    spill.addColorStop(0, `rgba(${rgb},${this.glow * 0.42})`);
    spill.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = spill;
    ctx.fillRect(this.rect.x, this.rect.y, this.rect.w, this.rect.h);

    ctx.beginPath();
    if (isEllipse(body)) ctx.ellipse(body[0], body[1], body[2] * 0.92, body[3] * 0.92, 0, 0, TAU);
    else polygon(ctx, body);
    ctx.clip();
    const core = ctx.createRadialGradient(x, y + r * 0.15, 0, x, y + r * 0.15, r * 0.6);
    core.addColorStop(0, `rgba(${rgb},${Math.min(0.75, this.glow)})`);
    core.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = core;
    ctx.fillRect(this.rect.x, this.rect.y, this.rect.w, this.rect.h);

    ctx.lineWidth = 0.3;
    for (const b of this.bubbles) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.28, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fill();
    }
    for (const q of this.rings) {
      const k = q.age / RING_S;
      ctx.beginPath();
      ctx.ellipse(q.x, q.y, q.r + k * 3, (q.r + k * 3) * 0.45, 0, 0, TAU);
      ctx.strokeStyle = `rgba(255,255,255,${0.6 * (1 - k)})`;
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ------------------------------------------------------------------ drinks

/** A drink rocking in its mug after a knock: a swing that dies down. */
class Slosh {
  private power = 0;
  private clock = 0;
  start(power: number) {
    if (this.power < 0.1) this.clock = 0;
    this.power = Math.min(1.6, Math.max(this.power, power));
  }
  update(dt: number) {
    this.clock += dt;
    this.power = toward(this.power, 0, 1.3, dt);
  }
  /** -1…1 or so. */
  get swing() {
    return Math.sin(this.clock * 9.5) * this.power;
  }
}

interface Froth {
  x: number;
  y: number;
  r: number;
  age: number;
  life: number;
}
const POP_S = 0.18;

export class Foam implements Prop {
  readonly rect: Rect;
  private readonly slosh = new Slosh();
  private readonly seed = rand(0, 100);
  private froth: Froth[] = [];
  private t = 0;
  /** How far the bead has run down the drip, 0…1; negative while waiting. */
  private bead = -rand(1, 6);

  constructor(
    readonly spot: FoamSpot,
    private readonly picture: HTMLImageElement | null,
  ) {
    const [hw, hh] = FOAM_HALF;
    this.rect = { x: spot.x - hw - 1, y: spot.y - hh - 1, w: hw * 2 + 2, h: hh * 2 + 2 + (spot.drip ? 14 : 0) };
  }

  knock(power: number) {
    this.slosh.start(power);
    for (let i = 0; i < power * 7; i++) this.bubble();
  }

  private bubble() {
    if (this.froth.length > 22) return;
    const { x, y, rx, ry } = this.spot;
    const a = rand(0, TAU);
    const d = Math.sqrt(Math.random()) * 0.82;
    this.froth.push({ x: x + Math.cos(a) * d * rx, y: y + Math.sin(a) * d * ry, r: rand(0.8, 2.1), age: 0, life: rand(1.2, 3.4) });
  }

  update(dt: number, t: number) {
    this.t = t;
    this.slosh.update(dt);
    if (Math.random() < dt * 2.2) this.bubble();
    for (const b of this.froth) b.age += dt;
    drop(this.froth, (b) => b.age > b.life + POP_S);
    if (this.spot.drip) {
      this.bead += dt * (this.bead < 0 ? 1 : 0.13);
      if (this.bead > 1) this.bead = -rand(6, 18);
    }
  }

  draw(ctx: Ctx) {
    const { x, y, drip } = this.spot;
    const swing = this.slosh.swing;
    const pic = this.picture;
    if (pic?.complete && pic.naturalWidth) {
      const [hw, hh] = FOAM_HALF;
      const s = this.t + this.seed;
      const heave = 1.012 + Math.sin(s * 0.8) * 0.012 + Math.abs(swing) * 0.03;
      ctx.save();
      ctx.translate(x + Math.sin(s * 0.5) * 0.35 + swing * 2.6, y + Math.cos(s * 0.63) * 0.25 - Math.abs(swing) * 0.7);
      ctx.rotate(Math.sin(s * 0.4) * 0.008 + swing * 0.05);
      ctx.scale(heave, heave);
      ctx.drawImage(pic, -hw, -hh, hw * 2, hh * 2);
      ctx.restore();
      // only the inside moves: keep it within the painted outline
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(pic, x - hw, y - hh, hw * 2, hh * 2);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.lineWidth = 0.35;
    for (const b of this.froth) {
      const grown = Math.min(1, b.age / b.life);
      const pop = Math.max(0, (b.age - b.life) / POP_S);
      const r = b.r * (0.25 + 0.75 * Math.sqrt(grown)) * (1 + pop * 0.7);
      ctx.globalAlpha = 1 - pop;
      ctx.beginPath();
      ctx.arc(b.x + swing * 2.6, b.y, r, 0, TAU);
      if (!pop) {
        ctx.fillStyle = 'rgba(255,250,234,0.8)';
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(178,120,72,0.6)';
      ctx.stroke();
      if (!pop) {
        ctx.beginPath();
        ctx.arc(b.x + swing * 2.6 - r * 0.35, b.y - r * 0.35, r * 0.25, 0, TAU);
        ctx.fillStyle = '#fff';
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    if (drip && this.bead > 0) {
      const [[ax, ay], [bx, by]] = drip;
      const k = this.bead;
      ctx.globalAlpha = Math.min(1, k * 6, (1 - k) * 5);
      ctx.beginPath();
      ctx.ellipse(ax + (bx - ax) * k, ay + (by - ay) * k, 1.3, 1.9, 0, 0, TAU);
      ctx.fillStyle = 'rgba(255,250,232,0.95)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(178,130,84,0.5)';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

export class Ale implements Prop {
  readonly rect: Rect;
  private rings: { age: number; power: number }[] = [];

  constructor(readonly spot: (typeof ALES)[number]) {
    const { x, y, rx, ry } = spot;
    this.rect = { x: x - rx, y: y - ry, w: rx * 2, h: ry * 2 };
  }

  knock(power: number) {
    for (let i = 0; i < 3; i++) this.rings.push({ age: -i * 0.28, power: Math.min(1, power) });
  }

  update(dt: number) {
    if (Math.random() < dt * 0.07) this.rings.push({ age: 0, power: 0.45 });
    for (const r of this.rings) r.age += dt;
    drop(this.rings, (r) => r.age > 1.5);
  }

  draw(ctx: Ctx) {
    const { x, y, rx, ry } = this.spot;
    ctx.lineWidth = 0.6;
    for (const r of this.rings) {
      if (r.age <= 0) continue;
      const k = r.age / 1.5;
      ctx.beginPath();
      ctx.ellipse(x, y, rx * 0.92 * k, ry * 0.92 * k, 0, 0, TAU);
      ctx.strokeStyle = `rgba(255,214,150,${0.6 * r.power * (1 - k)})`;
      ctx.stroke();
    }
  }
}

// ------------------------------------------------------------------ steam

/** Seconds from the dish until it's gone. */
const STEAM_S = 4.5;

/** Off a hot dish: soft wisps that wander as they rise, and spread until they're gone. */
export class Steam implements Prop {
  readonly rect: Rect;
  /** It's all blur. */
  readonly maxScale = 2;
  private puffs: { age: number; x: number; sway: number; phase: number }[] = [];
  private next = 0;

  constructor(readonly spot: Food) {
    const { x, y, r } = spot;
    this.rect = { x: x - r, y: y - r * 1.9, w: r * 2, h: r * 2 };
  }

  update(dt: number) {
    for (const p of this.puffs) p.age += dt / STEAM_S;
    drop(this.puffs, (p) => p.age > 1);
    if ((this.next -= dt) > 0) return;
    this.next = rand(0.25, 0.5);
    this.puffs.push({ age: 0, x: rand(-0.35, 0.35), sway: rand(0.06, 0.16), phase: rand(0, TAU) });
  }

  draw(ctx: Ctx) {
    const { x, y, r } = this.spot;
    for (const p of this.puffs) {
      const size = r * (0.14 + p.age * 0.3);
      const px = x + r * (p.x * (1 - p.age * 0.4) + Math.sin(p.phase + p.age * 7) * p.sway);
      const py = y - r * (0.15 + p.age * 1.25);
      const g = ctx.createRadialGradient(px, py, 0, px, py, size);
      const a = 0.3 * Math.sin(Math.PI * Math.min(1, p.age * 1.05)) ** 1.5;
      g.addColorStop(0, `rgba(255,250,240,${a})`);
      g.addColorStop(1, 'rgba(255,250,240,0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - size, py - size, size * 2, size * 2);
    }
  }
}
