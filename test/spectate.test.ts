import { expect } from 'chai';
import type { DataConnection } from 'peerjs';
import { HostEngine } from '../src/game/host';
import { createInitialState } from '../src/game/reducer';
import { NetHost } from '../src/net/peer';
import { MAX_WATCHERS, sanitizeWatching, type HostMsg } from '../src/net/protocol';

/** A stand-in data channel: records what the host sends, and lets a test send messages to it. */
class FakeConn {
  open = true;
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
  /** Deliver a client message to the host. */
  say(msg: unknown) {
    for (const fn of this.handlers.get('data') ?? []) fn('M' + JSON.stringify(msg));
  }
  last<T extends HostMsg['t']>(t: T): Extract<HostMsg, { t: T }> | undefined {
    return [...this.sent].reverse().find((m) => m.t === t) as Extract<HostMsg, { t: T }> | undefined;
  }
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};
let ids = 0;
const clientId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

function hostTable() {
  const engine = new HostEngine(createInitialState('Alice'), Math.random);
  const presence: { online: string[]; watching: string[] }[] = [];
  const host = new NetHost('ABCDEF', engine, {
    onState: () => {},
    onStatus: () => {},
    onPresence: (online, watching) => presence.push({ online, watching }),
    onNet: () => {},
    onError: () => {},
  });
  const connect = () => {
    const c = new FakeConn();
    (host as unknown as { accept(c: DataConnection): void }).accept(c as unknown as DataConnection);
    return c;
  };
  return { engine, host, presence, connect };
}

describe('spectators', () => {
  // the host drops connections that never say hello after 10s; don't keep mocha waiting for that timer
  const realTimeout = globalThis.setTimeout;
  before(() => {
    globalThis.setTimeout = ((fn: () => void, ms?: number) => (ms && ms >= 1000 ? 0 : realTimeout(fn, ms))) as typeof setTimeout;
  });
  after(() => {
    globalThis.setTimeout = realTimeout;
  });

  it('watch without taking a seat, and get every update', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say({ t: 'hello', clientId: clientId(), name: 'Bob' });
    await settle();
    const eve = t.connect();
    eve.say({ t: 'hello', clientId: clientId(), name: 'Eve', spectate: true });
    await settle();
    const welcome = eve.last('welcome')!;
    expect(welcome.you).to.equal(null);
    expect(welcome.watching).to.deep.equal(['Eve']);
    // Eve isn't a player
    expect(t.engine.state.order).to.have.length(2);
    expect(Object.values(t.engine.state.players).map((p) => p.name)).not.to.include('Eve');
    expect(t.presence.at(-1)!.watching).to.deep.equal(['Eve']);
    expect(bob.last('presence')!.watching).to.deep.equal(['Eve']);
    // the host's moves reach her
    t.host.dispatch({ type: 'chat', text: 'hi all' });
    expect(eve.last('action')!.env.action).to.deep.equal({ type: 'chat', text: 'hi all' });
  });

  it('can join a game already in progress, which players cannot', async () => {
    const t = hostTable();
    t.engine.load({ ...t.engine.state, phase: 'playing' });
    const late = t.connect();
    late.say({ t: 'hello', clientId: clientId(), name: 'Late' });
    // joining hashes the client id first, which can take a few ticks
    for (let i = 0; i < 200 && !late.last('reject'); i++) await new Promise((r) => realTimeout(r, 5));
    expect(late.last('reject')).to.not.equal(undefined);
    const watcher = t.connect();
    watcher.say({ t: 'hello', clientId: clientId(), name: 'Eve', spectate: true });
    await settle();
    expect(watcher.last('welcome')!.state.phase).to.equal('playing');
  });

  it("can't change anything", async () => {
    const t = hostTable();
    const eve = t.connect();
    eve.say({ t: 'hello', clientId: clientId(), name: 'Eve', spectate: true });
    await settle();
    const before = t.engine.state.seq;
    eve.say({ t: 'intent', action: { type: 'chat', text: 'boo' } });
    eve.say({ t: 'intent', action: { type: 'life', player: t.engine.state.hostId, delta: -40 } });
    expect(t.engine.state.seq).to.equal(before);
    expect(eve.last('error')!.message).to.match(/watching/);
    // a resync is fine
    eve.say({ t: 'resync' });
    expect(eve.last('snapshot')).to.not.equal(undefined);
  });

  it('are capped, and leave the list when they disconnect', async () => {
    const t = hostTable();
    const conns = [];
    for (let i = 0; i < MAX_WATCHERS; i++) {
      const c = t.connect();
      c.say({ t: 'hello', clientId: clientId(), name: `W${i}`, spectate: true });
      conns.push(c);
    }
    const extra = t.connect();
    extra.say({ t: 'hello', clientId: clientId(), name: 'One too many', spectate: true });
    expect(extra.last('reject')!.message).to.match(/Too many/);
    expect(t.host.watching()).to.have.length(MAX_WATCHERS);
    // closing a channel drops it
    const first = conns[0] as unknown as { handlers: Map<string, (() => void)[]> };
    first.handlers.get('close')!.forEach((fn) => fn());
    expect(t.host.watching()).to.not.include('W0');
  });

  it('clean up spectator names sent by the host', () => {
    expect(sanitizeWatching(['  Eve ', 7, '', 'x'.repeat(50)])).to.deep.equal(['Eve', 'Someone', 'x'.repeat(24)]);
    expect(sanitizeWatching('nope')).to.deep.equal([]);
    expect(sanitizeWatching(Array(20).fill('a'))).to.have.length(MAX_WATCHERS);
  });
});
