// Shared card/library operations used by context menus, hotkeys and buttons.

import type { Dest } from '../game/actions';
import { isMine } from '../game/reducer';
import { MAX_HAND, type CardId, type GameState, type PileZone, type PlayerId } from '../game/types';
import { dispatch, useStore, type Viewer } from '../store';

const S = () => useStore.getState();
const game = (): GameState => S().game!;
const me = (): PlayerId => S().me!;

/** Cards an action should apply to: the selection if `id` is part of it. */
export function targets(id: CardId): CardId[] {
  const sel = S().selection;
  const ids = sel.includes(id) ? sel.filter((c) => game().cards[c]) : [id];
  // only your own cards: other players' cards can be selected, but not acted on
  return ids.filter((c) => isMine(game().cards[c], me()));
}

export function askNumber(title: string, value: number | undefined, onSubmit: (n: number) => void) {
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

/** Warn (don't block) when you end your turn holding more than the maximum hand size. */
function warnHandSize() {
  const s = S();
  const g = s.game;
  if (!g || !s.me || g.phase !== 'playing' || g.turn.active !== s.me) return;
  const over = g.players[s.me].zones.hand.length - MAX_HAND;
  if (over > 0) s.toast(`You have ${MAX_HAND + over} cards in hand. Discard ${over} to get down to ${MAX_HAND}.`, 'info');
}

export const turnOps = {
  next() {
    // the end step is the last step, so moving on from it ends the turn
    if (S().game?.turn.step === 'end') warnHandSize();
    dispatch({ type: 'nextStep' });
  },
  pass() {
    warnHandSize();
    dispatch({ type: 'passTurn' });
  },
};

export const cardOps = {
  tap(ids: CardId[]) {
    const cards = ids.map((id) => game().cards[id]).filter((c) => c?.zone === 'battlefield');
    if (!cards.length) return;
    // A summoning-sick (45°) card counts as "not upright", like a tapped one.
    // If any are upright, tap them all. Otherwise untap the tapped ones (a sick
    // card that was tapped drops back to 45°) and straighten the sick ones.
    if (cards.some((c) => !c.tapped && !c.sick)) {
      dispatch({ type: 'tap', cards: cards.map((c) => c.id), tapped: true });
      return;
    }
    const tapped = cards.filter((c) => c.tapped).map((c) => c.id);
    const sick = cards.filter((c) => !c.tapped && c.sick).map((c) => c.id);
    if (tapped.length) dispatch({ type: 'tap', cards: tapped, tapped: false });
    if (sick.length) dispatch({ type: 'sick', cards: sick, sick: false });
  },
  /** Toggle the 45° summoning-sickness reminder: straighten them all if any are tilted. */
  sick(ids: CardId[]) {
    const cards = ids.map((id) => game().cards[id]).filter((c) => c?.zone === 'battlefield');
    if (!cards.length) return;
    dispatch({ type: 'sick', cards: cards.map((c) => c.id), sick: !cards.some((c) => c.sick) });
  },
  /** Toggle an ability marker: add it to all of them unless they all have it already. */
  ability(ids: CardId[], name: string) {
    const cards = ids.map((id) => game().cards[id]).filter((c) => c?.zone === 'battlefield');
    if (!cards.length) return;
    const key = name.toLowerCase();
    const allHave = cards.every((c) => c.abilities?.some((x) => x.toLowerCase() === key));
    dispatch({ type: 'ability', cards: cards.map((c) => c.id), ability: name, on: !allHave });
  },
  clearAbilities(ids: CardId[]) {
    dispatch({ type: 'clearAbilities', cards: ids });
  },
  flip(ids: CardId[]) {
    dispatch({ type: 'flip', cards: ids });
  },
  transform(ids: CardId[]) {
    dispatch({ type: 'transform', cards: ids });
  },
  move(ids: CardId[], to: Dest, faceDown?: boolean) {
    ids = ids.filter((id) => game().cards[id] && isMine(game().cards[id], me()));
    if (!ids.length) return;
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
