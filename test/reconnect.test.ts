import { expect } from 'chai';
import { DEAD_MISSES } from '../src/net/latency';
import { attemptOf, backoff } from '../src/net/protocol';
import { hostTable, newClientId, settle, skipLongTimers, until } from './helpers/fake-net';

describe('reconnecting to the host', () => {
  skipLongTimers();

  const hello = (clientId: string, extra: Record<string, unknown> = {}) => ({ t: 'hello', clientId, name: 'Bob', ...extra });

  it('a newer attempt from the same session replaces the old link, quietly', async () => {
    const t = hostTable();
    const id = newClientId();
    const a = t.connect();
    a.say(hello(id, { session: 's1', attempt: 1 }));
    await until(() => a.last('welcome'));
    const b = t.connect();
    b.say(hello(id, { session: 's1', attempt: 2 }));
    await until(() => b.last('welcome'));
    expect(b.last('welcome')!.you).to.equal(a.last('welcome')!.you);
    // the old link is told to retry (not "another tab"), and it's the one closed
    expect(a.last('reject')).to.include({ retry: true });
    await until(() => a.closed);
    expect(a.closed).to.equal(true);
    expect(t.engine.state.order).to.have.length(2);
  });

  it('a late hello from an older attempt does not unseat the newer one', async () => {
    const t = hostTable();
    const id = newClientId();
    const newer = t.connect();
    newer.say(hello(id, { session: 's1', attempt: 5 }));
    await until(() => newer.last('welcome'));
    const stale = t.connect();
    stale.say(hello(id, { session: 's1', attempt: 4 }));
    await until(() => stale.last('reject'));
    expect(stale.last('reject')).to.include({ retry: true });
    expect(stale.last('welcome')).to.equal(undefined);
    expect(newer.last('reject')).to.equal(undefined);
    expect(newer.closed).to.equal(false);
    // the newer link still gets the table's updates
    t.host.dispatch({ type: 'chat', text: 'still here?' });
    expect(newer.last('action')!.env.action).to.deep.equal({ type: 'chat', text: 'still here?' });
  });

  it('another tab (another session) takes the seat, and the first tab is told so for good', async () => {
    const t = hostTable();
    const id = newClientId();
    const tab1 = t.connect();
    tab1.say(hello(id, { session: 's1', attempt: 9 }));
    await until(() => tab1.last('welcome'));
    const tab2 = t.connect();
    tab2.say(hello(id, { session: 's2', attempt: 1 }));
    await until(() => tab2.last('welcome'));
    const reject = tab1.last('reject')!;
    expect(reject.message).to.match(/another tab/);
    expect(reject.retry).to.equal(undefined);
  });

  it('a seated guest reclaims their seat mid-game and gets the current state; a stranger is refused for good', async () => {
    const t = hostTable();
    const id = newClientId();
    const first = t.connect();
    first.say(hello(id));
    await until(() => first.last('welcome'));
    const seat = first.last('welcome')!.you;
    t.engine.load({ ...t.engine.state, phase: 'playing' });
    t.host.dispatch({ type: 'chat', text: 'while you were gone' });
    const back = t.connect();
    back.say(hello(id));
    await until(() => back.last('welcome'));
    const welcome = back.last('welcome')!;
    expect(welcome.you).to.equal(seat);
    expect(welcome.state.phase).to.equal('playing');
    expect(welcome.state.seq).to.equal(t.engine.state.seq);

    const stranger = t.connect();
    stranger.say(hello(newClientId()));
    await until(() => stranger.last('reject'));
    expect(stranger.last('reject')!.message).to.match(/already started/);
    expect(stranger.last('reject')!.retry).to.equal(undefined);
  });

  it('a kick is final', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say(hello(newClientId()));
    await until(() => bob.last('welcome'));
    t.host.dispatch({ type: 'kick', player: bob.last('welcome')!.you! });
    expect(bob.last('reject')!.retry).to.equal(undefined);
  });

  it('drops a guest that stops answering pings, freeing its slot', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say(hello(newClientId()));
    await until(() => bob.last('welcome'));
    const seat = bob.last('welcome')!.you!;
    for (let i = 0; i <= DEAD_MISSES; i++) t.pingRound();
    expect(bob.closed).to.equal(true);
    expect(t.host.online()).to.not.include(seat);
  });

  it('a guest that answers pings is kept', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say(hello(newClientId()));
    await until(() => bob.last('welcome'));
    for (let i = 0; i <= DEAD_MISSES * 2; i++) {
      t.pingRound();
      bob.say({ t: 'pong', id: bob.last('ping')!.id });
    }
    expect(bob.closed).to.equal(false);
  });

  it('when the table is busy, the refusal says to try again', async () => {
    const t = hostTable();
    const conns = Array.from({ length: 12 }, () => t.connect());
    const extra = t.connect();
    extra.emit('open');
    await settle();
    expect(extra.last('reject')).to.include({ retry: true });
    expect(conns.every((c) => !c.closed)).to.equal(true);
  });
});

describe('retry helpers', () => {
  it('back off by doubling, up to a cap', () => {
    expect([0, 1, 2, 3, 4, 50].map((n) => backoff(n, 1000, 5000))).to.deep.equal([1000, 2000, 4000, 5000, 5000, 5000]);
    expect(backoff(-3, 2000, 10_000)).to.equal(2000);
  });

  it('read attempt numbers defensively', () => {
    expect(attemptOf(7)).to.equal(7);
    for (const bad of [-1, 1.5, NaN, Infinity, '3', null, undefined, 2 ** 60]) expect(attemptOf(bad)).to.equal(0);
  });
});
