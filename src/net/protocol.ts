// Wire protocol between peers, plus message framing. WebRTC data channels
// cap message size (~256KB in Chrome, less elsewhere) and full game snapshots
// can exceed that, so large messages are split into chunks.

import type { DataConnection } from 'peerjs';
import type { Action, ActionEnvelope } from '../game/actions';
import type { GameState, PlayerId } from '../game/types';
import type { NetLink } from './latency';

export type ClientMsg =
  /**
   * `spectate`: watch the table without a seat: chat, and ask for one, but nothing else.
   * `session` + `attempt`: a random id per client session and a count of the
   * connections it has opened, so the host can tell a late hello from an old
   * attempt (ignored) from a reconnect or another tab (replaces the old link).
   */
  | { t: 'hello'; clientId: string; name: string; spectate?: boolean; attempt?: number; session?: string }
  | { t: 'intent'; action: Action }
  | { t: 'resync' }
  /** A spectator asks to take over this AI player's seat, or (null) no longer wants to. */
  | { t: 'askSeat'; seat: PlayerId | null }
  | { t: 'pong'; id: number };

export type HostMsg =
  /** `you` is null for a spectator. Sent a second time, with a seat, when the host lets them take one over. */
  | { t: 'welcome'; you: PlayerId | null; state: GameState; online: PlayerId[]; watching?: string[]; /** The host's clock, for the game timer. */ now?: number }
  | { t: 'action'; env: ActionEnvelope }
  | { t: 'snapshot'; state: GameState }
  /** `watching`: the names of everyone spectating. */
  | { t: 'presence'; online: PlayerId[]; watching?: string[] }
  | { t: 'error'; message: string }
  /** The answer to `askSeat` is no; a yes is a new `welcome`. */
  | { t: 'seatDenied'; message: string }
  /** `retry`: a temporary refusal (busy, or a stale attempt). The guest keeps trying instead of leaving. */
  | { t: 'reject'; message: string; retry?: boolean }
  /** Latency probe: echo the id back as a pong. */
  | { t: 'ping'; id: number }
  /** Every guest's link to the host, keyed by player. */
  | { t: 'net'; links: Record<PlayerId, NetLink> };

export const PEER_PREFIX = 'tavern-table-v1-';
const CHUNK = 16_000;

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** 31^6 ≈ 887M codes, so guessing a live room through the broker is impractical. */
export const CODE_LENGTH = 6;

export function newRoomCode(): string {
  // rejection sampling keeps every character equally likely
  const limit = Math.floor(256 / CODE_CHARS.length) * CODE_CHARS.length;
  let out = '';
  while (out.length < CODE_LENGTH) {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (const n of buf) if (n < limit && out.length < CODE_LENGTH) out += CODE_CHARS[n % CODE_CHARS.length];
  }
  return out;
}

/** A clientId is a per-browser secret: a random UUID. */
export function isClientId(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f-]{32,40}$/i.test(v);
}

/**
 * The public, replicated form of a clientId. Peers can see every seat key but
 * can't turn one back into the clientId needed to claim the seat.
 */
export async function seatKeyOf(clientId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`tavern-table-seat:${clientId}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Most spectators one table accepts. */
export const MAX_WATCHERS = 6;

/** A spectator as the host sees them; everyone else only gets the names. */
export interface Watcher {
  id: number;
  name: string;
  /** The AI player whose seat they'd like to take over. */
  asks: PlayerId | null;
}

/** Someone the host doesn't want back at this table: their seat key, and the name they had. */
export interface Ban {
  key: string;
  name: string;
}

/** Spectator names from the host: strings only, short, and not too many. */
export function sanitizeWatching(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === 'string')
    .slice(0, MAX_WATCHERS)
    .map((x) => x.trim().slice(0, 24) || 'Someone');
}

/** A hello's attempt number: a non-negative safe integer, or 0 when missing or malformed. */
export function attemptOf(v: unknown): number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

/** Retry delay for the nth failure in a row (n from 0): doubles from `base`, capped at `max`. */
export function backoff(n: number, base: number, max: number): number {
  return Math.min(max, base * 2 ** Math.max(0, Math.min(n, 16)));
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function send(conn: DataConnection, msg: ClientMsg | HostMsg) {
  if (!conn.open) return;
  const json = JSON.stringify(msg);
  if (json.length <= CHUNK) {
    conn.send('M' + json);
    return;
  }
  const id = Math.random().toString(36).slice(2, 10);
  const n = Math.ceil(json.length / CHUNK);
  for (let i = 0; i < n; i++) conn.send(`C${id}|${i}|${n}|${json.slice(i * CHUNK, (i + 1) * CHUNK)}`);
}

/**
 * What a guest's message costs from its rate limit. Most cost 1; the ones the
 * host answers by sending everybody a lot of data cost more.
 */
export function messageCost(msg: ClientMsg): number {
  if (msg.t === 'askSeat') return 4;
  if (msg.t !== 'intent') return 1;
  const type = (msg.action as { type?: unknown } | null | undefined)?.type;
  return type === 'setDeck' ? 8 : type === 'undo' ? 4 : 1;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Is this roughly a game state? Guests check what a host sends before showing it, so a broken or hostile one can't crash the page. */
export function looksLikeState(v: unknown): v is GameState {
  if (!isObj(v) || !Number.isSafeInteger(v.seq) || !['lobby', 'mulligan', 'playing'].includes(v.phase as string)) return false;
  const { players, order, planar, turn } = v;
  if (![players, v.cards, v.defs, v.decks, v.settings, turn, planar].every(isObj) || ![order, v.battlefield, v.log].every(Array.isArray)) return false;
  return (order as unknown[]).every((id) => typeof id === 'string' && Object.hasOwn(players as object, id) && isObj((players as Record<string, unknown>)[id]));
}

/** An action envelope the reducer can be given (it throws on a bad action, which is handled). */
export const looksLikeEnvelope = (v: unknown): v is ActionEnvelope => isObj(v) && Number.isSafeInteger(v.seq) && isObj(v.action);

/** Player ids from the host. */
export const sanitizeOnline = (v: unknown): PlayerId[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 16) : []);

/** A line of text from the other side, to show in a toast. */
export const messageText = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.slice(0, 200) : fallback);

export interface ReceiverLimits {
  /** Most chunks in one message (× CHUNK chars each). */
  maxChunks: number;
  /** Most messages being reassembled at once; the oldest is dropped beyond it. */
  maxPending: number;
}

/** Guests send decks (~200KB); the host sends snapshots, which can be a few MB. */
export const HOST_RX_LIMITS: ReceiverLimits = { maxChunks: 64, maxPending: 2 };
export const CLIENT_RX_LIMITS: ReceiverLimits = { maxChunks: 1024, maxPending: 4 };

interface PendingMessage {
  parts: (string | undefined)[];
  have: number;
}

/**
 * Reassembles framed messages arriving on one connection. Frames come from
 * another browser, so every header field is checked and memory is bounded.
 * Delivered messages are only known to be JSON objects; callers validate them.
 */
export class Receiver<T> {
  private partial = new Map<string, PendingMessage>();

  constructor(
    private onMessage: (msg: T) => void,
    private limits: ReceiverLimits = CLIENT_RX_LIMITS,
  ) {}

  push(data: unknown) {
    if (typeof data !== 'string' || data.length === 0 || data.length > CHUNK + 64) return;
    if (data[0] === 'M') {
      this.deliver(data.slice(1));
      return;
    }
    if (data[0] !== 'C') return;
    const m = /^C([a-z0-9]{1,12})\|(\d{1,5})\|(\d{1,5})\|/.exec(data);
    if (!m) return;
    const [header, id] = m;
    const i = Number(m[2]);
    const n = Number(m[3]);
    if (n < 2 || n > this.limits.maxChunks || i >= n) return;
    let entry = this.partial.get(id);
    if (entry && entry.parts.length !== n) return;
    if (!entry) {
      while (this.partial.size >= this.limits.maxPending) this.partial.delete(this.partial.keys().next().value!);
      entry = { parts: new Array<string | undefined>(n).fill(undefined), have: 0 };
      this.partial.set(id, entry);
    }
    if (entry.parts[i] !== undefined) return;
    entry.parts[i] = data.slice(header.length);
    entry.have++;
    if (entry.have === n) {
      this.partial.delete(id);
      this.deliver(entry.parts.join(''));
    }
  }

  private deliver(json: string) {
    let msg: unknown;
    try {
      msg = JSON.parse(json);
    } catch {
      console.warn('Dropped malformed message');
      return;
    }
    if (typeof msg !== 'object' || msg === null || Array.isArray(msg) || typeof (msg as { t?: unknown }).t !== 'string') return;
    this.onMessage(msg as T);
  }
}
