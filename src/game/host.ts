// Authoritative game engine run by the host. Network-agnostic so it can be
// unit-tested: feed it (actor, intent) pairs and broadcast what it returns.

import { ActionError, type Action, type ActionEnvelope } from './actions';
import { HOST_SEAT, reduce } from './reducer';
import { resolve, type Rng } from './resolve';
import type { GameState, Player, PlayerId } from './types';
import { validateIntent } from './validate';

const HISTORY_LIMIT = 40;

export type HostResult = { kind: 'action'; env: ActionEnvelope } | { kind: 'snapshot'; state: GameState };

interface HistoryEntry {
  actor: PlayerId | null;
  prev: GameState;
  /** Which of an AI player's plays this belongs to (tapping, casting and the card's effects are one play). */
  play?: string;
}

export class HostEngine {
  state: GameState;
  private history: HistoryEntry[] = [];

  constructor(
    state: GameState,
    private rng: Rng,
    private now: () => number = Date.now,
  ) {
    this.state = state;
  }

  /**
   * Apply an intent from `actor`. Throws ActionError if it is invalid.
   * `raw` is untrusted (it may come straight off the network); it is
   * validated and rebuilt before anything reads it.
   */
  apply(actor: PlayerId | null, raw: unknown, play?: string): HostResult {
    const intent = validateIntent(raw, actor);
    if (intent.type === 'undo') return this.undo(actor);
    const action = resolve(this.state, intent, actor, this.rng);
    const env: ActionEnvelope = { seq: this.state.seq + 1, actor, t: this.now(), action };
    const prev = this.state;
    this.state = reduce(prev, env);
    // going back to before it would give the seat back to the AI player
    if (intent.type === 'takeSeat') this.history = [];
    else if (prev.phase !== 'lobby' && !NOT_UNDOABLE.has(intent.type)) {
      this.history.push({ actor, prev, play });
      if (this.history.length > HISTORY_LIMIT) this.history.shift();
    }
    return { kind: 'action', env };
  }

  /** Undo the most recent action, but only if `actor` made it. */
  private undo(actor: PlayerId | null): HostResult {
    const top = this.history[this.history.length - 1];
    if (!top || top.actor !== actor) {
      throw new ActionError(top ? 'Someone else has acted since your last action' : 'Nothing to undo');
    }
    this.history.pop();
    const seq = this.state.seq + 1;
    const who = (actor && this.state.players[actor]?.name) || 'Someone';
    // The log is append-only: keep everything (including the undone line).
    this.state = {
      ...top.prev,
      seq,
      log: [...this.state.log, { seq, t: this.now(), actor, text: `${who} undid their last action`, kind: 'system', undoes: top.prev.seq + 1 }],
    };
    return { kind: 'snapshot', state: this.state };
  }

  /** Where an AI player's last play starts in the history, if nobody else has acted since. */
  private lastPlayStart(): number {
    const h = this.history;
    let i = h.length - 1;
    // what a bot does between plays (its draw, next step, passing) goes back with the play before it
    while (i >= 0 && h[i].play === undefined && h[i].actor && this.state.players[h[i].actor!]?.bot) i--;
    if (i < 0 || h[i].play === undefined) return -1;
    while (i > 0 && h[i - 1].play === h[i].play) i--;
    return i;
  }

  /** The AI play `takeBack` would undo, or null. */
  lastPlay(): string | null {
    return this.history[this.lastPlayStart()]?.play ?? null;
  }

  /** Go back to before an AI player's last play. Like undo, the log keeps everything. */
  takeBack(what: string): HostResult {
    const i = this.lastPlayStart();
    if (i < 0) throw new ActionError('There is no AI play to take back');
    const { prev, actor } = this.history[i];
    this.history.length = i;
    const seq = this.state.seq + 1;
    const name = (id: PlayerId | null) => (id && this.state.players[id]?.name) || 'Someone';
    const text = `${name(this.state.hostId)} takes back ${name(actor)}'s last play: ${what}`;
    this.state = {
      ...prev,
      seq,
      log: [...this.state.log, { seq, t: this.now(), actor: this.state.hostId, text, kind: 'system', undoes: prev.seq + 1 }],
    };
    return { kind: 'snapshot', state: this.state };
  }

  /** Replace state wholesale (e.g. resuming an autosave). Clears undo history. */
  load(state: GameState) {
    this.state = state;
    this.history = [];
  }
}

/**
 * Prepare a saved state for hosting: the host seat gets the host key, and
 * saves from before seat keys existed lose their (replicated, so leaked)
 * clientIds. Guests from such a save rejoin as new players in the lobby only.
 */
export function prepareResume(state: GameState): GameState {
  const players: Record<PlayerId, Player> = {};
  for (const [id, p] of Object.entries(state.players)) {
    const { clientId: _legacy, ...rest } = p as Player & { clientId?: string };
    const seatKey = id === state.hostId ? HOST_SEAT : typeof rest.seatKey === 'string' ? rest.seatKey : '';
    players[id] = { ...rest, seatKey };
  }
  return { ...state, players };
}

// Log-only actions: they change nothing undo could restore, and skipping them
// means someone else's chat or dice roll doesn't block your undo.
const NOT_UNDOABLE = new Set<Action['type']>(['roll', 'coin', 'chat', 'watcherChat', 'peek', 'reveal', 'revealHand', 'flipTable', 'rollDie', 'addDie']);
