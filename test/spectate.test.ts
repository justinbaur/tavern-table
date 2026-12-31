import { expect } from 'chai';
import { ActionError } from '../src/game/actions';
import { reduce } from '../src/game/reducer';
import { MAX_CHAT } from '../src/game/types';
import { MAX_WATCHERS, sanitizeWatching } from '../src/net/protocol';
import { hostTable, newClientId as clientId, skipLongTimers, until } from './helpers/fake-net';

type Table = ReturnType<typeof hostTable>;

/** A spectator who's been let in. */
async function watcher(t: Table, name: string, id = clientId()) {
  const c = t.connect();
  c.say({ t: 'hello', clientId: id, name, spectate: true });
  await until(() => c.last('welcome') ?? c.last('reject'));
  return c;
}

/** A table with an AI player, in the lobby. */
function botTable() {
  const t = hostTable();
  t.host.dispatch({ type: 'addBot', name: 'Grimble', via: 'x' });
  const bot = t.engine.state.order.at(-1)!;
  return { ...t, bot };
}

describe('spectators', () => {
  skipLongTimers();

  it('watch without taking a seat, and get every update', async () => {
    const t = hostTable();
    const bob = t.connect();
    bob.say({ t: 'hello', clientId: clientId(), name: 'Bob' });
    await until(() => bob.last('welcome'));
    const eve = await watcher(t, 'Eve');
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
    const eve = await watcher(t, 'Eve');
    expect(eve.last('welcome')!.state.phase).to.equal('playing');
  });

  it("can't change anything", async () => {
    const t = hostTable();
    const eve = await watcher(t, 'Eve');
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
    const eve = await watcher(t, 'Eve');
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

  it("can't flood the host, send nonsense, or be impersonated by a player", async () => {
    const t = hostTable();
    const eve = await watcher(t, 'Eve');
    // they may say as much as a player, and no more
    for (let i = 0; i < 200; i++) eve.say({ t: 'intent', action: { type: 'chat', text: `spam ${i}` } });
    expect(t.engine.state.log.filter((e) => e.from).length).to.be.within(35, 45);
    expect(eve.last('error')!.message).to.match(/Slow down/);

    const mal = await watcher(t, 'Mal');
    const before = t.engine.state.log.length;
    for (const action of [null, 'chat', { type: 'chat' }, { type: 'chat', text: 7 }]) mal.say({ t: 'intent', action });
    expect(t.engine.state.log).to.have.length(before);
    const long = await watcher(t, 'Long');
    long.say({ t: 'intent', action: { type: 'chat', text: 'x'.repeat(MAX_CHAT) } });
    expect(t.engine.state.log.at(-1)!.text).to.have.length(MAX_CHAT);
    long.say({ t: 'intent', action: { type: 'chat', text: 'y'.repeat(MAX_CHAT + 1) } });
    expect(t.engine.state.log.at(-1)!.text[0]).to.equal('x');

    const forged = { type: 'watcherChat', name: 'Eve', text: 'I said this' };
    expect(() => t.engine.apply(t.engine.state.hostId, forged)).to.throw(ActionError);
  });

  it('are capped, and leave the list when they disconnect', async () => {
    const t = hostTable();
    const conns = [];
    for (let i = 0; i < MAX_WATCHERS; i++) {
      conns.push(await watcher(t, `W${i}`));
    }
    const extra = await watcher(t, 'One too many');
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

  it('can be removed by the host, and come back', async () => {
    const t = hostTable();
    const id = clientId();
    const eve = await watcher(t, 'Eve', id);
    const mal = await watcher(t, 'Mal');
    expect(t.watchers.map((w) => w.name)).to.deep.equal(['Eve', 'Mal']);
    t.host.removeWatcher(t.watchers[0].id);
    expect(eve.last('reject')).to.deep.equal({ t: 'reject', message: 'The host removed you from the table' }); // no retry: they leave
    expect(t.host.watching()).to.deep.equal(['Mal']);
    expect(mal.last('presence')!.watching).to.deep.equal(['Mal']);
    const before = t.engine.state.seq;
    eve.say({ t: 'intent', action: { type: 'chat', text: 'still here' } });
    expect(t.engine.state.seq).to.equal(before);
    expect((await watcher(t, 'Eve', id)).last('welcome')).to.not.equal(undefined);
  });

  it('stay out when banned: every tab, under any name, as a player too, until let back in', async () => {
    const t = hostTable();
    const id = clientId();
    const tabs = [await watcher(t, 'Mal', id), await watcher(t, 'Mal two', id)];
    const eve = await watcher(t, 'Eve');
    t.host.removeWatcher(t.watchers[0].id, true);
    for (const c of tabs) expect(c.last('reject')!.message).to.match(/doesn't want you back/);
    expect(t.host.watching()).to.deep.equal(['Eve']);
    expect(eve.last('reject')).to.equal(undefined);
    expect((await watcher(t, 'Nice Person', id)).last('welcome')).to.equal(undefined);
    const player = t.connect();
    player.say({ t: 'hello', clientId: id, name: 'Nice Person' });
    await until(() => player.last('reject'));
    expect(t.engine.state.order).to.have.length(1);
    // who is banned is nobody else's business
    expect(JSON.stringify([t.engine.state, eve.sent])).to.not.include('Mal"}').and.not.include(t.bans[0].key);
    expect(t.bans.map((b) => b.name)).to.deep.equal(['Mal']);
    t.host.unban(t.bans[0].key);
    expect(t.bans).to.deep.equal([]);
    expect((await watcher(t, 'Mal', id)).last('welcome')).to.not.equal(undefined);
  });

  it('take over an AI player only when the host says so', async () => {
    const t = botTable();
    t.engine.load({ ...t.engine.state, phase: 'playing' });
    const id = clientId();
    const [eve, mal] = [await watcher(t, 'Eve', id), await watcher(t, 'Mal')];
    t.host.runAs(t.bot, { type: 'chat', text: 'I am winning' });
    const seq = t.engine.state.seq;
    // not the host's seat, nor one that doesn't exist, nor by sending the action
    for (const seat of [t.engine.state.hostId, 'p99', '__proto__', 7]) {
      mal.say({ t: 'askSeat', seat });
      expect(mal.sent.at(-1)!.t).to.equal('seatDenied');
    }
    mal.say({ t: 'intent', action: { type: 'takeSeat', player: t.bot, seatKey: 'a'.repeat(64), name: 'Mal' } });
    expect(() => t.engine.apply(t.engine.state.hostId, { type: 'takeSeat', player: t.bot, seatKey: 'a'.repeat(64), name: 'Mal' })).to.throw(ActionError);
    expect(t.engine.state.seq).to.equal(seq);

    eve.say({ t: 'askSeat', seat: t.bot });
    mal.say({ t: 'askSeat', seat: t.bot });
    expect(t.watchers.map((w) => w.asks)).to.deep.equal([t.bot, t.bot]);
    expect(t.engine.state.players[t.bot].bot).to.equal(true); // asking alone does nothing
    t.host.answerSeat(t.watchers[1].id, false);
    expect(mal.sent.filter((m) => m.t === 'seatDenied').at(-1)).to.have.property('message').that.matches(/said no/);
    expect(t.engine.state.players[t.bot].bot).to.equal(true);

    mal.say({ t: 'askSeat', seat: t.bot });
    const life = t.engine.state.players[t.bot].life;
    t.host.runAs(t.bot, { type: 'life', player: t.bot, delta: -3 });
    t.host.answerSeat(t.watchers[0].id, true);
    const p = t.engine.state.players[t.bot];
    expect(p).to.include({ name: 'Eve', life: life - 3 }).and.not.have.any.keys('bot', 'botVia');
    expect(eve.last('welcome')!.you).to.equal(t.bot);
    expect(t.host.watching()).to.deep.equal(['Mal']);
    expect(mal.last('seatDenied')!.message).to.match(/taken/);
    expect(t.watchers).to.deep.equal([{ id: t.watchers[0].id, name: 'Mal', asks: null }]);
    // what Grimble said is still Grimble's
    expect(t.engine.state.log.find((e) => e.text === 'I am winning')!.by).to.equal('Grimble');
    // everyone else ends up with the same game
    expect(reduce({ ...t.engine.state, seq: 0 }, { seq: 1, actor: null, t: 0, action: { type: 'watcherChat', name: 'x', text: 'y' } }).players[t.bot].name).to.equal('Eve');

    // she plays now, the AI doesn't, and undo can't bring it back
    expect(t.host.runAs(t.bot, { type: 'life', player: t.bot, delta: -1 })).to.match(/Not an AI/);
    expect(t.host.lastPlay()).to.equal(null);
    expect(() => t.engine.apply(t.bot, { type: 'undo' })).to.throw(ActionError);
    eve.say({ t: 'intent', action: { type: 'life', player: t.bot, delta: -1 } });
    expect(t.engine.state.players[t.bot].life).to.equal(life - 4);

    // and gets the seat back after a reload, as a player
    const again = t.connect();
    again.say({ t: 'hello', clientId: id, name: 'Eve' });
    await until(() => again.last('welcome'));
    expect(again.last('welcome')!.you).to.equal(t.bot);
  });

  it("can't take over a seat from a browser that already has one", async () => {
    const t = botTable();
    const id = clientId();
    const bob = t.connect();
    bob.say({ t: 'hello', clientId: id, name: 'Bob' });
    await until(() => bob.last('welcome'));
    const eve = await watcher(t, 'Eve', id);
    eve.say({ t: 'askSeat', seat: t.bot });
    t.host.answerSeat(t.watchers[0].id, true);
    expect(eve.last('seatDenied')).to.not.equal(undefined);
    expect(t.engine.state.players[t.bot].bot).to.equal(true);
    // banning the spectator doesn't lock the player out of their own seat
    t.host.removeWatcher(t.watchers[0].id, true);
    const back = t.connect();
    back.say({ t: 'hello', clientId: id, name: 'Bob' });
    await until(() => back.last('welcome') ?? back.last('reject'));
    expect(back.last('welcome')).to.not.equal(undefined);
  });

  it('get their own seat back when they have one, instead of leaving it empty', async () => {
    const t = botTable();
    t.engine.load({ ...t.engine.state, phase: 'playing' });
    const id = clientId();
    const eve = await watcher(t, 'Eve', id);
    eve.say({ t: 'askSeat', seat: t.bot });
    t.host.answerSeat(t.watchers[0].id, true);
    // a second tab may watch while she plays in the first
    expect((await watcher(t, 'Eve', id)).last('welcome')!.you).to.equal(null);
    eve.emit('close');
    expect(t.host.online()).to.not.include(t.bot);
    const back = await watcher(t, 'Eve', id);
    expect(back.last('welcome')!.you).to.equal(t.bot);
    expect(t.host.online()).to.include(t.bot);
    t.pingRound();
    back.say({ t: 'pong', id: back.last('ping')!.id });
    t.pingRound();
    expect(back.last('net')!.links[t.bot].rtt).to.be.a('number');
    // nobody else can come in that way
    expect((await watcher(t, 'Eve')).last('welcome')!.you).to.equal(null);
  });

  it('give up their seat in the lobby by coming back to watch', async () => {
    const t = hostTable();
    const id = clientId();
    const bob = t.connect();
    bob.say({ t: 'hello', clientId: id, name: 'Bob' });
    await until(() => bob.last('welcome'));
    bob.emit('close');
    expect((await watcher(t, 'Bob', id)).last('welcome')!.you).to.equal(null);
    expect(t.engine.state.order).to.deep.equal([t.engine.state.hostId]);
    expect(t.host.watching()).to.deep.equal(['Bob']);
  });
});
