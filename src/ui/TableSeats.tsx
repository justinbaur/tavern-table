// The players themselves, sitting at the painted table. They lean in on their
// turn, turn their heads to whoever it's about, flinch when they're hit and
// slump over the edge when they're out. Nothing is synced: it all follows from
// the game state, as with the candles.
//
// They sit on top of the painting and under the mats, so their hands rest on the
// edge of the table. A table flip would take them along, so there's a second,
// invisible copy down in the room that takes over while the table is in the air.

import { memo, useEffect, useMemo } from 'react';
import { TAVERN_BG } from '../game/geometry';
import { isOut } from '../game/status';
import type { PlayerId } from '../game/types';
import { useStore } from '../store';
import { PERSON_ART_HALF } from './roomArt';
import { PERSON_SCALE, PLACES, gaze, seatOf, sitterAt, sitterOf } from './roomRoutes';
import { SitterArt } from './seatArt';
import type { TableEvent } from './tableEvents';
import type { Pt } from './tableProps';

const UNIT = TAVERN_BG.w / 1344;
/** Table flip (ui/TableFlip.tsx): everyone jumps back, and sits down again with the table on its feet. */
const FLIP_MS = 3900;
/** From this much life in one go, the others look up. */
const BIG_HIT = 5;
/** Seconds between someone at the table stirring by themselves, at least and at most. */
const STIR_S = [3.5, 9] as const;

export const TableSeats = memo(function TableSeats({ where }: { where: 'room' | 'table' }) {
  const game = useStore((s) => s.game);
  const me = useStore((s) => s.me);
  const acrossTable = useStore((s) => s.acrossTable);
  const busy = useStore((s) => s.botStatus);
  const order = game?.order;
  const who = useMemo(() => (order ? seatOf(order, me, acrossTable) : () => undefined), [order, me, acrossTable]);
  if (!game) return null;
  const playing = game.phase === 'playing';
  const active = playing ? game.turn.active : null;
  const activeSeat = PLACES.find((s) => active !== null && who(s) === active);
  const half = PERSON_ART_HALF * PERSON_SCALE * UNIT;
  return (
    <div className={`table-seats on-${where}`} aria-hidden>
      {PLACES.map((seat) => {
        const id = who(seat);
        const p = id ? game.players[id] : undefined;
        if (!p) return null;
        const spot = sitterAt(seat);
        const state = playing && isOut(p) ? 'out' : p.id === active ? 'active' : 'waiting';
        return (
          <div
            key={p.id}
            className={`sitter ${state}${busy[p.id] ? ' busy' : ''}`}
            data-sitter={p.id}
            data-seat={seat.join()}
            style={{
              width: half * 2,
              height: half * 2,
              left: spot.x * UNIT - half,
              top: spot.y * UNIT - half,
              transform: `rotate(${spot.turn}deg)`,
              // whoever's turn it is looks at their cards, the others at them
              ['--gaze' as string]: `${state === 'waiting' && activeSeat ? gaze(seat, activeSeat) * 0.6 : 0}deg`,
            }}
          >
            <SitterArt look={sitterOf(game.order, p.id, (x) => !!game.players[x]?.bot)} color={p.color} cards={state === 'out' ? 0 : p.zones.hand.length} />
          </div>
        );
      })}
    </div>
  );
});

// ------------------------------------------------------------------ movement

type Part = 'left' | 'right' | 'body' | 'gaze' | 'head';
const sitters = (where: 'room' | 'table' = 'table') => [...document.querySelectorAll<HTMLElement>(`.on-${where} [data-sitter]`)];
function move(id: PlayerId, part: Part, frames: Keyframe[], ms: number, delay = 0) {
  const el = sitters().find((x) => x.dataset.sitter === id);
  el?.querySelector(`[data-part=${part}]`)?.animate(frames, { duration: ms, delay, easing: 'ease-in-out' });
}
const REST = { transform: 'none' };
/** There, held, and back. */
const held = (transform: string, from = 0.25, to = 0.6): Keyframe[] => [REST, { transform, offset: from }, { transform, offset: to }, REST];
const seatNow = (id: PlayerId): Pt | undefined => {
  const el = sitters().find((x) => x.dataset.sitter === id);
  return el && (el.dataset.seat!.split(',').map(Number) as [number, number]);
};
const present = () => sitters().filter((el) => !el.classList.contains('out')).map((el) => el.dataset.sitter!);

function lookAt(id: PlayerId, target: PlayerId, ms: number, delay = 0) {
  const [a, b] = [seatNow(id), seatNow(target)];
  if (!a || !b || id === target) return;
  const to = { rotate: `${gaze(a, b)}deg` };
  move(id, 'gaze', [{}, { ...to, offset: 0.2 }, { ...to, offset: 0.75 }, {}], ms, delay);
}
const everyoneLooks = (target: PlayerId, ms = 2600) => present().forEach((id) => lookAt(id, target, ms, Math.random() * 350));

function flinch(id: PlayerId, strength: number) {
  const back = 1.5 + strength * 5;
  const jolt = (k: number): Keyframe[] => [
    REST,
    { transform: `translateY(${back * k}%) rotate(${-strength * 5}deg)`, offset: 0.12 },
    { transform: `translateY(${back * k * 0.7}%) rotate(${strength * 4}deg)`, offset: 0.26 },
    { transform: `translateY(${back * k * 0.8}%) rotate(${-strength * 2}deg)`, offset: 0.4 },
    REST,
  ];
  move(id, 'body', jolt(0.8), 900 + strength * 500);
  move(id, 'head', jolt(1.1), 900 + strength * 500);
  for (const part of ['left', 'right'] as const) move(id, part, held(`translateY(${back * 0.45}%)`, 0.12, 0.35), 900 + strength * 500);
}

/** Reaching out to put a card down. */
function play(id: PlayerId, big: boolean) {
  const ms = big ? 1500 : 850;
  move(id, 'right', [REST, { transform: 'translate(-1%, 5%) rotate(8deg)', offset: 0.3 }, { transform: 'translate(-3%, -3.5%) rotate(-7deg)', offset: big ? 0.45 : 0.55 }, { transform: 'translate(-3%, -3%) rotate(-7deg)', offset: 0.75 }, REST], ms);
  move(id, 'body', held(`translateY(${big ? -3 : -1.2}%) rotate(-3deg)`, 0.5, 0.7), ms);
  move(id, 'head', held(`translateY(${big ? -3.5 : -1.5}%)`, 0.5, 0.7), ms);
}

function cheer(id: PlayerId) {
  for (const [part, side] of [['left', -1], ['right', 1]] as const) {
    const up = `translate(${side * 3}%, -1%) rotate(${side * 14}deg) scale(1.1)`;
    const down = `translate(${side * 1}%, 2%) rotate(${side * 4}deg)`;
    move(id, part, [REST, ...[0.12, 0.26, 0.4, 0.54, 0.68, 0.82].map((offset, i) => ({ transform: i % 2 ? down : up, offset })), REST], 3600);
  }
  const hop = [REST, ...[0.12, 0.26, 0.4, 0.54, 0.68, 0.82].map((offset, i) => ({ transform: i % 2 ? 'none' : 'scale(1.06)', offset })), REST];
  move(id, 'body', hop, 3600);
  move(id, 'head', hop, 3600);
}

function jumpBack() {
  const swap = (el: Element, from: number, to: number) =>
    el.animate([{ opacity: from }, { opacity: to, offset: 0.001 }, { opacity: to, offset: 0.97 }, { opacity: from, offset: 0.971 }, { opacity: from }], { duration: FLIP_MS });
  sitters('table').forEach((el) => swap(el, 1, 0));
  for (const el of sitters('room')) {
    swap(el, 0, 1);
    const away = `translateY(${26 + Math.random() * 10}%) rotate(${Math.random() * 24 - 12}deg)`;
    el.querySelector('.sitter-parts')?.animate([REST, { transform: 'none', offset: 0.06 }, { transform: away, offset: 0.17 }, { transform: away, offset: 0.76 }, { transform: 'none', offset: 0.95 }, REST], { duration: FLIP_MS, easing: 'ease-in-out' });
  }
}

/** Something happened in the game. */
export function seatsReact(e: TableEvent) {
  switch (e.kind) {
    case 'cast':
      play(e.player, e.commander);
      if (e.commander) everyoneLooks(e.player, 3200);
      return;
    case 'life':
      if (e.delta < 0) flinch(e.player, Math.min(1, -e.delta / 12));
      else move(e.player, 'body', held('scale(1.035)', 0.4, 0.55), 900);
      if (e.delta <= -BIG_HIT) everyoneLooks(e.player);
      return;
    case 'attack':
      everyoneLooks(e.defender);
      // braced for it
      move(e.defender, 'body', held('translateY(2.5%) scale(0.98)', 0.2, 0.75), 2200);
      move(e.defender, 'head', held('translateY(3%)', 0.2, 0.75), 2200);
      return;
    case 'flip':
      jumpBack();
      return;
    case 'win':
      cheer(e.player);
  }
}

/** Now and then someone looks up, taps the table or sorts their cards. One at a time, so it stays calm and cheap. */
export function useStirring(on: boolean, inView: () => boolean) {
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const next = () => {
      timer = window.setTimeout(() => {
        next();
        if (document.hidden || !inView()) return;
        const here = present();
        const id = here[Math.floor(Math.random() * here.length)];
        if (!id) return;
        const others = here.filter((x) => x !== id);
        const n = Math.random();
        if (n < 0.45 && others.length) lookAt(id, others[Math.floor(Math.random() * others.length)], 2400);
        else if (n < 0.7) {
          // drumming their fingers
          move(id, 'right', [REST, ...[1, 2, 3, 4, 5, 6, 7].map((i) => ({ transform: i % 2 ? 'translateY(-0.9%) rotate(-1.5deg)' : 'none', offset: i / 8 })), REST], 1300);
        } else if (n < 0.9) {
          move(id, 'left', [REST, { transform: 'rotate(3deg) translateY(1%)', offset: 0.25 }, { transform: 'rotate(-2deg)', offset: 0.5 }, { transform: 'rotate(2deg)', offset: 0.75 }, REST], 1600);
          move(id, 'head', held('translateY(-1%) rotate(-9deg)', 0.2, 0.8), 1600);
        } else {
          // a stretch
          move(id, 'body', held('translateY(2.5%) scale(1.02)', 0.35, 0.6), 2600);
          move(id, 'head', held('translateY(3.5%) rotate(8deg)', 0.35, 0.6), 2600);
        }
      }, (STIR_S[0] + Math.random() * (STIR_S[1] - STIR_S[0])) * 1000);
    };
    next();
    return () => clearTimeout(timer);
  }, [on, inView]);
}
