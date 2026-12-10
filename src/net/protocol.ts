// Wire protocol between peers, plus message framing. WebRTC data channels
// cap message size (~256KB in Chrome, less elsewhere) and full game snapshots
// can exceed that, so large messages are split into chunks.

import type { DataConnection } from 'peerjs';
import type { Action, ActionEnvelope } from '../game/actions';
import type { GameState, PlayerId } from '../game/types';

export type ClientMsg =
  | { t: 'hello'; clientId: string; name: string }
  | { t: 'intent'; action: Action }
  | { t: 'resync' };

export type HostMsg =
  | { t: 'welcome'; you: PlayerId; state: GameState; online: PlayerId[] }
  | { t: 'action'; env: ActionEnvelope }
  | { t: 'snapshot'; state: GameState }
  | { t: 'presence'; online: PlayerId[] }
  | { t: 'error'; message: string }
  | { t: 'reject'; message: string };

export const PEER_PREFIX = 'tavern-table-v1-';
const CHUNK = 16_000;

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newRoomCode(): string {
  const buf = new Uint32Array(5);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => CODE_CHARS[n % CODE_CHARS.length]).join('');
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

/** Reassembles framed messages arriving on one connection. */
export class Receiver<T> {
  private partial = new Map<string, string[]>();

  constructor(private onMessage: (msg: T) => void) {}

  push(data: unknown) {
    if (typeof data !== 'string' || data.length === 0) return;
    if (data[0] === 'M') {
      this.deliver(data.slice(1));
      return;
    }
    if (data[0] !== 'C') return;
    const [id, i, n] = data.slice(1).split('|', 3);
    const payload = data.slice(1 + id.length + i.length + n.length + 3);
    const parts = this.partial.get(id) ?? new Array<string>(Number(n));
    parts[Number(i)] = payload;
    this.partial.set(id, parts);
    if (parts.filter((p) => p !== undefined).length === parts.length) {
      this.partial.delete(id);
      this.deliver(parts.join(''));
    }
  }

  private deliver(json: string) {
    try {
      this.onMessage(JSON.parse(json) as T);
    } catch (e) {
      console.warn('Dropped malformed message', e);
    }
  }
}
