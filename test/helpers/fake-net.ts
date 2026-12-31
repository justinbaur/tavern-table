// Test doubles for the host side of the network: a fake data channel and a
// NetHost wired to it, so connection handling can be tested without WebRTC.

import type { DataConnection } from 'peerjs';
import { HostEngine } from '../../src/game/host';
import { createInitialState } from '../../src/game/reducer';
import { NetHost } from '../../src/net/peer';
import type { Ban, HostMsg, Watcher } from '../../src/net/protocol';

/** A stand-in data channel: records what the host sends, and lets a test send messages to it. */
export class FakeConn {
  open = true;
  /** Chosen by the connecting side, so a test can pick a hostile one. */
  constructor(readonly serialization = 'raw') {}
  sent: HostMsg[] = [];
  closed = false;
  private handlers = new Map<string, ((d?: unknown) => void)[]>();
  on(ev: string, fn: (d?: unknown) => void) {
    this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]);
    return this;
  }
  send(raw: string) {
    // the host only sends small messages here, so no chunks
    if (raw[0] === 'M') this.sent.push(JSON.parse(raw.slice(1)));
  }
  close() {
    this.closed = true;
  }
  /** Fire one of the connection's own events (open, close…). */
  emit(ev: string) {
    for (const fn of this.handlers.get(ev) ?? []) fn();
  }
  /** Deliver a client message to the host. */
  say(msg: unknown) {
    for (const fn of this.handlers.get('data') ?? []) fn('M' + JSON.stringify(msg));
  }
  last<T extends HostMsg['t']>(t: T): Extract<HostMsg, { t: T }> | undefined {
    return [...this.sent].reverse().find((m) => m.t === t) as Extract<HostMsg, { t: T }> | undefined;
  }
}

const realTimeout = globalThis.setTimeout;

/** Wait (on real time) until `cond` holds, e.g. for the host's async hello. */
export async function until(cond: () => unknown, ms = 1000) {
  for (let waited = 0; !cond() && waited < ms; waited += 5) await new Promise((r) => realTimeout(r, 5));
}

/**
 * A few turns of the event loop. Not enough for someone joining: that hashes the
 * clientId on another thread, which takes as long as the machine is busy, so wait
 * for the answer with `until`.
 */
export const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

let ids = 0;
export const newClientId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

export function hostTable() {
  const engine = new HostEngine(createInitialState('Alice'), Math.random);
  const presence: { online: string[]; watching: string[] }[] = [];
  const watchers: Watcher[] = [];
  const bans: Ban[] = [];
  const host = new NetHost('ABCDEF', engine, {
    onState: () => {},
    onStatus: () => {},
    onPresence: (online, watching) => presence.push({ online, watching }),
    onWatchers: (w, b) => {
      watchers.splice(0, watchers.length, ...w);
      bans.splice(0, bans.length, ...b);
    },
    onNet: () => {},
    onError: () => {},
  });
  const connect = (serialization?: string) => {
    const c = new FakeConn(serialization);
    (host as unknown as { accept(c: DataConnection): void }).accept(c as unknown as DataConnection);
    return c;
  };
  /** One latency round, as the host's ping timer would run it. */
  const pingRound = () => (host as unknown as { pingAll(): void }).pingAll();
  return { engine, host, presence, watchers, bans, connect, pingRound };
}

/**
 * The host drops connections that never say hello after 10 s; keep mocha from
 * waiting on that (or any other long) timer. Call inside a describe.
 */
export function skipLongTimers() {
  before(() => {
    globalThis.setTimeout = ((fn: () => void, ms?: number) => (ms && ms >= 1000 ? 0 : realTimeout(fn, ms))) as typeof setTimeout;
  });
  after(() => {
    globalThis.setTimeout = realTimeout;
  });
}
