// Actions are the only way state changes. Clients send an action as an
// "intent"; the host fills in any random or derived fields (see resolve.ts),
// applies it with the deterministic reducer, and broadcasts the resolved
// action so every peer applies the exact same change.

import type { CardDef, CardId, Deck, DieId, FirstRollRound, PileZone, PlayerId, Settings } from './types';

export type Dest =
  | { zone: 'battlefield'; controller: PlayerId }
  | { zone: PileZone; index?: 'top' | 'bottom' | number };

export type Action =
  // ---- lobby ----
  | { type: 'join'; seatKey: string; name: string }
  | { type: 'setName'; name: string }
  | { type: 'setDeck'; deck: Deck | null }
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'kick'; player: PlayerId }
  /** Host only: seat an AI player (removed again with kick). */
  | { type: 'addBot'; name: string; via: string }
  /** A spectator takes over an AI player's seat, once the host has said yes. Only the host's own code makes these (`NetHost`), like `join`. */
  | { type: 'takeSeat'; player: PlayerId; seatKey: string; name: string }
  | { type: 'start'; perms?: Record<PlayerId, number[]>; planarPerm?: number[]; firstRolls?: FirstRollRound[] }
  // ---- mulligan ----
  | { type: 'mulligan'; order?: CardId[] }
  | { type: 'keep' }
  | { type: 'bottomCard'; card: CardId }
  // ---- cards ----
  | {
      type: 'move';
      cards: CardId[];
      to: Dest;
      positions?: { x: number; y: number }[];
      faceDown?: boolean;
    }
  | { type: 'draw'; n: number }
  | { type: 'mill'; n: number }
  | { type: 'exileTop'; n: number; faceDown?: boolean }
  | { type: 'shuffle'; order?: CardId[] }
  | { type: 'tap'; cards: CardId[]; tapped: boolean }
  | { type: 'untapAll' }
  /** Declare an attack on a player: taps the attackers (not vigilant ones) and logs who attacks whom. */
  | { type: 'attack'; cards: CardId[]; player: PlayerId }
  /**
   * Cast a spell on someone, or point an ability at them: players, permanents of
   * theirs, or both. An instant or sorcery goes to its graveyard with it.
   */
  | { type: 'aim'; card: CardId; players: PlayerId[]; cards: CardId[] }
  | { type: 'sick'; cards: CardId[]; sick: boolean }
  /** Add (on) or remove an ability marker on battlefield cards. */
  | { type: 'ability'; cards: CardId[]; ability: string; on: boolean }
  /** Remove every ability marker from battlefield cards. */
  | { type: 'clearAbilities'; cards: CardId[] }
  | { type: 'flip'; cards: CardId[] }
  | { type: 'transform'; cards: CardId[] }
  | { type: 'counter'; cards: CardId[]; kind: string; delta: number }
  | {
      type: 'createToken';
      def: CardDef;
      controller: PlayerId;
      count: number;
      x?: number;
      y?: number;
    }
  | { type: 'cloneCard'; card: CardId }
  | { type: 'tidy'; player: PlayerId; positions?: Record<CardId, { x: number; y: number }> }
  | { type: 'reveal'; cards: CardId[] }
  | { type: 'revealHand' }
  | { type: 'peek'; zone: PileZone; owner: PlayerId; kind: 'scry' | 'surveil' | 'look' | 'search' | 'view'; n?: number }
  // ---- players ----
  | { type: 'life'; player: PlayerId; delta: number }
  | { type: 'playerCounter'; player: PlayerId; kind: string; delta: number }
  | { type: 'cmdDamage'; player: PlayerId; source: PlayerId; delta: number }
  | { type: 'concede' }
  // ---- turn ----
  | { type: 'nextStep' }
  | { type: 'passTurn' }
  // ---- shared / random ----
  | { type: 'roll'; sides: number; count?: number; results?: number[] }
  | { type: 'coin'; result?: 'heads' | 'tails' }
  | { type: 'planarRoll'; result?: 'blank' | 'chaos' | 'planeswalk' }
  | { type: 'planeswalk' }
  | { type: 'chat'; text: string }
  /** A line from a spectator, who has no seat to say it from. Only the host's own code makes these (`NetHost`), like `join`. */
  | { type: 'watcherChat'; name: string; text: string }
  // ---- dice on the table (owner only) ----
  /**
   * Put a die on your mat at area-local (x, y), or on one of your battlefield
   * cards (`on`, with x/y an offset on the card). The host fills `value`:
   * a die put on a card starts at 1 (it's a counter), a loose one is rolled.
   */
  | { type: 'addDie'; sides: number; x: number; y: number; on?: CardId; value?: number }
  /** Move a die; it keeps its number. `on` attaches it to a card, leaving it out sets it loose. */
  | { type: 'moveDie'; die: DieId; x: number; y: number; on?: CardId }
  | { type: 'rollDie'; die: DieId; value?: number }
  | { type: 'setDie'; die: DieId; value: number }
  | { type: 'removeDie'; die: DieId }
  /** (╯°□°)╯︵ ┻━┻ — an animation for everyone and a log line; the board is untouched. */
  | { type: 'flipTable' }
  /**
   * Host only: put an AI player's mistake right by doing something on its board
   * for it. Only `CORRECTIONS`, and only to cards everyone can see.
   */
  | { type: 'correct'; player: PlayerId; action: Action }
  // ---- host-only meta (never reaches the reducer) ----
  | { type: 'undo' };

export type ActionType = Action['type'];

/** What the host may do on an AI player's board with `correct`. Nothing that shows hidden cards. */
export const CORRECTIONS: ReadonlySet<string> = new Set<ActionType>([
  'move', 'tap', 'untapAll', 'transform', 'counter', 'ability', 'clearAbilities', 'sick', 'createToken', 'cloneCard', 'tidy', 'draw', 'mill', 'shuffle',
]);

/** Envelope broadcast by the host. `actor` and `t` are set by the host. */
export interface ActionEnvelope {
  seq: number;
  actor: PlayerId | null;
  t: number;
  action: Action;
}

export class ActionError extends Error {}
