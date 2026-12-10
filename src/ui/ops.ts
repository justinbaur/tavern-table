// Shared card/library operations used by context menus, hotkeys and buttons.

import type { Dest } from '../game/actions';
import type { CardId, GameState, PileZone, PlayerId } from '../game/types';
import { dispatch, useStore, type Viewer } from '../store';

const S = () => useStore.getState();
const game = (): GameState => S().game!;
const me = (): PlayerId => S().me!;

/** Cards an action should apply to: the selection if `id` is part of it. */
export function targets(id: CardId): CardId[] {
  const sel = S().selection;
  return sel.includes(id) ? sel.filter((c) => game().cards[c]) : [id];
}

export function askNumber(title: string, value: number, onSubmit: (n: number) => void) {
  S().set({ prompt: { title, value, onSubmit } });
}

export function openViewer(v: Viewer & { cardIds?: CardId[] }) {
  S().set({ viewer: v });
}

/** Whether the local player may see a card's face. */
export function canSee(s: GameState, id: CardId, viewer: PlayerId | null): boolean {
  const c = s.cards[id];
  if (!c) return false;
  if (c.zone === 'library') return false;
  if (c.zone === 'hand') return c.owner === viewer;
  if (c.faceDown) return c.controller === viewer || c.owner === viewer;
  return true;
}

export const cardOps = {
  tap(ids: CardId[]) {
    const cards = ids.map((id) => game().cards[id]).filter((c) => c?.zone === 'battlefield');
    if (!cards.length) return;
    // if any are untapped, tap them all; otherwise untap all
    const tapped = cards.some((c) => !c.tapped);
    dispatch({ type: 'tap', cards: cards.map((c) => c.id), tapped });
  },
  flip(ids: CardId[]) {
    dispatch({ type: 'flip', cards: ids });
  },
  transform(ids: CardId[]) {
    dispatch({ type: 'transform', cards: ids });
  },
  move(ids: CardId[], to: Dest, faceDown?: boolean) {
    dispatch({ type: 'move', cards: ids, to, faceDown });
    S().set({ selection: S().selection.filter((id) => !ids.includes(id)) });
  },
  toZone(ids: CardId[], zone: PileZone, index?: 'top' | 'bottom' | number) {
    cardOps.move(ids, { zone, index });
  },
  toBattlefield(ids: CardId[], faceDown = false, controller: PlayerId = me()) {
    cardOps.move(ids, { zone: 'battlefield', controller }, faceDown);
  },
  copy(id: CardId) {
    dispatch({ type: 'cloneCard', card: id });
  },
  counter(ids: CardId[], kind: string, delta: number) {
    dispatch({ type: 'counter', cards: ids, kind, delta });
  },
  reveal(ids: CardId[]) {
    dispatch({ type: 'reveal', cards: ids });
  },
};

export const libraryOps = {
  draw(n = 1) {
    dispatch({ type: 'draw', n });
  },
  mill(n = 1) {
    dispatch({ type: 'mill', n });
  },
  shuffle() {
    dispatch({ type: 'shuffle' });
  },
  exileTop(n = 1, faceDown = false) {
    dispatch({ type: 'exileTop', n, faceDown });
  },
  peekTop(kind: 'scry' | 'surveil' | 'look', n: number, owner: PlayerId = me()) {
    const lib = game().players[owner].zones.library;
    n = Math.min(n, lib.length);
    if (n <= 0) return;
    dispatch({ type: 'peek', zone: 'library', owner, kind, n });
    openViewer({ owner, zone: 'library', mode: kind, n, cardIds: lib.slice(0, n) });
  },
  search(owner: PlayerId = me()) {
    dispatch({ type: 'peek', zone: 'library', owner, kind: 'search' });
    openViewer({ owner, zone: 'library', mode: 'search' });
  },
  revealTop(owner: PlayerId = me()) {
    const top = game().players[owner].zones.library[0];
    if (top) dispatch({ type: 'reveal', cards: [top] });
  },
  topToBattlefield(faceDown = false) {
    const top = game().players[me()].zones.library[0];
    if (top) cardOps.toBattlefield([top], faceDown);
  },
  discardRandom() {
    const hand = game().players[me()].zones.hand;
    if (!hand.length) return;
    const pick = hand[Math.floor(Math.random() * hand.length)];
    cardOps.toZone([pick], 'graveyard');
  },
};
