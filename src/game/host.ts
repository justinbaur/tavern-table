// Authoritative game engine run by the host. Network-agnostic so it can be
// unit-tested: feed it (actor, intent) pairs and broadcast what it returns.

import { ActionError, type Action, type ActionEnvelope } from './actions';
import { reduce } from './reducer';
import { resolve, type Rng } from './resolve';
import type { GameState, PlayerId } from './types';

const HISTORY_LIMIT = 40;

export type HostResult = { kind: 'action'; env: ActionEnvelope } | { kind: 'snapshot'; state: GameState };

interface HistoryEntry {
  actor: PlayerId | null;
  prev: GameState;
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

  /** Apply an intent from `actor`. Throws ActionError if it is invalid. */
  apply(actor: PlayerId | null, intent: Action): HostResult {
    if (intent.type === 'undo') return this.undo(actor);
    const action = resolve(this.state, intent, actor, this.rng);
    const env: ActionEnvelope = { seq: this.state.seq + 1, actor, t: this.now(), action };
    const prev = this.state;
    this.state = reduce(prev, env);
    if (prev.phase !== 'lobby' && !NOT_UNDOABLE.has(intent.type)) {
      this.history.push({ actor, prev });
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
      log: [...this.state.log, { seq, t: this.now(), actor, text: `${who} undid their last action`, kind: 'system' }],
    };
    return { kind: 'snapshot', state: this.state };
  }

  /** Replace state wholesale (e.g. resuming an autosave). Clears undo history. */
  load(state: GameState) {
    this.state = state;
    this.history = [];
  }
}

// Log-only actions: they change nothing undo could restore, and skipping them
// means someone else's chat or dice roll doesn't block your undo.
const NOT_UNDOABLE = new Set<Action['type']>(['roll', 'coin', 'chat', 'peek', 'reveal', 'revealHand']);
