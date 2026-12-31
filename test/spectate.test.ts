import { expect } from 'chai';
import { ActionError } from '../src/game/actions';
import { reduce } from '../src/game/reducer';
import { MAX_CHAT } from '../src/game/types';
import { MAX_WATCHERS, sanitizeWatching } from '../src/net/protocol';
import { hostTable, newClientId as clientId, settle, skipLongTimers, until } from './helpers/fake-net';

describe('spectators', () => {
  skipLongTimers();

  it('watch without taking a seat, and get every update', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say({ t: 'hello', clientId: clientId(), name: 'Bob' });
    await until(() => bob.last('welcome'));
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
    await until(() => late.last('reject'));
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
    eve.say({ t: 'intent', action: { type: 'life', player: t.engine.state.hostId, delta: -40 } });
    expect(t.engine.state.seq).to.equal(before);
    expect(eve.last('error')!.message).to.match(/watching/);
    // a resync is fine
    eve.say({ t: 'resync' });
    expect(eve.last('snapshot')).to.not.equal(undefined);
  });

  it('can chat, under the name they came in with', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say({ t: 'hello', clientId: clientId(), name: 'Bob' });
    await until(() => bob.last('welcome'));
    const eve = t.connect();
    eve.say({ t: 'hello', clientId: clientId(), name: 'Eve', spectate: true });
    eve.say({ t: 'intent', action: { type: 'chat', text: ' nice play ', name: 'Alice', from: 'Alice', actor: t.engine.state.hostId } });
    const line = t.engine.state.log.at(-1)!;
    expect(line).to.include({ kind: 'chat', from: 'Eve', text: 'nice play', actor: null });
    // everyone hears it, and ends up with the same log
    for (const c of [bob, eve]) expect(reduce(c.last('welcome')!.state, { ...c.last('action')!.env }).log.at(-1)).to.deep.equal(line);
    // it isn't a move, so it doesn't get in the way of an undo
    t.engine.load({ ...t.engine.state, phase: 'playing' });
    t.host.dispatch({ type: 'life', player: t.engine.state.hostId, delta: -3 });
    eve.say({ t: 'intent', action: { type: 'chat', text: 'ouch' } });
    t.host.dispatch({ type: 'undo' });
    expect(t.engine.state.players[t.engine.state.hostId].life).to.equal(40);
    expect(t.engine.state.log.some((e) => e.text === 'ouch')).to.equal(true);
  });

  it("can't fill the log, send nonsense, or be impersonated by a player", async () => {
    const t = hostTable();
    const eve = t.connect();
    eve.say({ t: 'hello', clientId: clientId(), name: 'Eve', spectate: true });
    for (let i = 0; i < 50; i++) eve.say({ t: 'intent', action: { type: 'chat', text: `spam ${i}` } });
    expect(t.engine.state.log.filter((e) => e.from).length).to.be.within(3, 6);
    expect(eve.last('error')!.message).to.match(/Slow down/);

    const mal = t.connect();
    mal.say({ t: 'hello', clientId: clientId(), name: 'Mal', spectate: true });
    const before = t.engine.state.log.length;
    for (const action of [null, 'chat', { type: 'chat' }, { type: 'chat', text: 7 }]) mal.say({ t: 'intent', action });
    expect(t.engine.state.log).to.have.length(before);
    const long = t.connect();
    long.say({ t: 'hello', clientId: clientId(), name: 'Long', spectate: true });
    long.say({ t: 'intent', action: { type: 'chat', text: 'x'.repeat(MAX_CHAT + 100) } });
    expect(t.engine.state.log.at(-1)!.text).to.have.length(MAX_CHAT);

    const forged = { type: 'watcherChat', name: 'Eve', text: 'I said this' };
    expect(() => t.engine.apply(t.engine.state.hostId, forged)).to.throw(ActionError);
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
