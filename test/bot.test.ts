import { expect } from 'chai';
import { ActionError, type Action } from '../src/game/actions';
import { HostEngine } from '../src/game/host';
import { createInitialState } from '../src/game/reducer';
import type { CardDef, Deck, PlayerId } from '../src/game/types';
import { BotDriver, LIMITS, canRespond, mentions, mulliganAction, trimHistory, type DriverDeps } from '../src/bot/driver';
import { runTool, type ToolCtx } from '../src/bot/tools';
import { buildView, landColors, newBook } from '../src/bot/view';
import { parseCost, payWith } from '../src/bot/mana';
import { newTurnMemo, optionsText } from '../src/bot/options';
import type { ChatMsg, Completion, Provider } from '../src/bot/providers';

const img = (id: string) => `https://cards.scryfall.io/normal/front/${id}.jpg`;
const seat = (n: number) => n.toString(16).padStart(64, '0');

function def(id: string, name: string, typeLine: string, extra: Partial<CardDef> = {}): CardDef {
  return { id, name, layout: 'normal', typeLine, cmc: 2, colorIdentity: [], faces: [{ name, typeLine, ...extra.faces?.[0] }], images: [img(id)], ...extra };
}

/** A deck of `lands` Forests and the rest one named spell, so names say where cards came from. */
function deck(prefix: string, spell: string, lands = 20, opts: { spellType?: string; oracle?: string } = {}): Deck {
  const typeLine = opts.spellType ?? 'Creature — Bear';
  const defs = [
    def(`${prefix}-land`, 'Forest', 'Basic Land — Forest'),
    def(`${prefix}-spell`, spell, typeLine, {
      faces: [{ name: spell, typeLine, manaCost: '{1}{G}', oracleText: opts.oracle, power: '2', toughness: '2' }],
    }),
  ];
  return {
    name: `${prefix} deck`,
    defs,
    entries: [
      { defId: defs[0].id, qty: lands, section: 'main' as const },
      { defId: defs[1].id, qty: 40 - lands, section: 'main' as const },
    ].filter((e) => e.qty > 0),
  };
}

function seeded(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Host "Alice" (a person) plus one AI player; started and past mulligans unless `start` is false. */
function botTable(opts: { start?: boolean; botDeck?: Deck; hostDeck?: Deck } = {}) {
  let clock = 1000;
  const engine = new HostEngine(createInitialState('Alice'), seeded(7), () => (clock += 1000));
  const host = engine.state.hostId;
  const listeners: (() => void)[] = [];
  const act = (actor: PlayerId, a: Action): string | null => {
    try {
      engine.apply(actor, a);
      listeners.forEach((l) => l());
      return null;
    } catch (e) {
      if (e instanceof ActionError) return e.message;
      throw e;
    }
  };
  engine.apply(host, { type: 'addBot', name: 'Grimble', via: 'Anthropic (Claude API)' });
  const bot = engine.state.order[1];
  engine.apply(host, { type: 'setDeck', deck: opts.hostDeck ?? deck('h', 'Secret Tech') });
  engine.apply(bot, { type: 'setDeck', deck: opts.botDeck ?? deck('b', 'Grizzly Bears') });
  if (opts.start !== false) {
    engine.apply(host, { type: 'start' });
    engine.apply(host, { type: 'keep' });
    engine.apply(bot, { type: 'keep' });
  }
  return { engine, host, bot, act, listeners, state: () => engine.state };
}

/** Put `n` Forests from the bot's hand onto its battlefield (as if played on earlier turns). */
function landsOut(t: ReturnType<typeof botTable>, n: number) {
  const s = t.state();
  const ids = s.players[t.bot].zones.hand.filter((id) => s.defs[s.cards[id].defId].name === 'Forest').slice(0, n);
  t.engine.apply(t.bot, { type: 'move', cards: ids, to: { zone: 'battlefield', controller: t.bot } });
}

function ctxFor(t: ReturnType<typeof botTable>): ToolCtx {
  return {
    me: t.bot,
    state: t.state,
    act: (a) => t.act(t.bot, a),
    book: newBook(),
    findToken: async (name) => def('tok', name, 'Token Creature — Goblin'),
    turn: newTurnMemo(),
    finished: { passed: false, done: false },
  };
}

/** Make it the bot's turn, in main 1. */
function botsTurn(t: ReturnType<typeof botTable>) {
  while (t.state().turn.active !== t.bot) t.engine.apply(t.host, { type: 'passTurn' });
  if (t.state().turn.step === 'draw') t.engine.apply(t.bot, { type: 'draw', n: 1 });
}

describe('AI players: seats', () => {
  it('lets only the host add one, in the lobby, and marks it as a bot', () => {
    const t = botTable({ start: false });
    const p = t.state().players[t.bot];
    expect(p.bot).to.equal(true);
    expect(p.botVia).to.equal('Anthropic (Claude API)');
    expect(p.seatKey).to.match(/^bot:/);
    expect(t.state().log.at(-1)?.text).to.match(/🤖 Grimble/);
    expect(() => t.engine.apply(t.bot, { type: 'addBot', name: 'X', via: '' })).to.throw(ActionError);
    t.engine.apply(t.host, { type: 'start' });
    expect(() => t.engine.apply(t.host, { type: 'addBot', name: 'Late', via: '' })).to.throw(ActionError);
  });

  it("can't be claimed by joining with its seat key, and is removed with kick", () => {
    const t = botTable({ start: false });
    expect(() => t.engine.apply(null, { type: 'join', seatKey: `bot:${t.bot}`, name: 'Sneaky' })).to.throw(ActionError);
    t.engine.apply(null, { type: 'join', seatKey: seat(5), name: 'Bob' });
    expect(t.state().order).to.have.length(3);
    t.engine.apply(t.host, { type: 'kick', player: t.bot });
    expect(t.state().players[t.bot]).to.equal(undefined);
  });

  it('fills the table up to four, bots included', () => {
    const t = botTable({ start: false });
    t.engine.apply(t.host, { type: 'addBot', name: 'Two', via: 'x' });
    t.engine.apply(t.host, { type: 'addBot', name: 'Three', via: 'x' });
    expect(() => t.engine.apply(t.host, { type: 'addBot', name: 'Four', via: 'x' })).to.throw(ActionError, /full/);
  });
});

describe('AI players: the briefing', () => {
  it("never shows another player's hand or any library", () => {
    const t = botTable();
    const s = t.state();
    // the host's deck is all Forests and "Secret Tech"; none of it is public yet
    const v = buildView(s, t.bot);
    expect(v.text).not.to.include('Secret Tech');
    expect(v.text).to.include('Grizzly Bears'); // its own hand
    expect(v.text).to.match(/Alice: life 40, hand 7, library 33/);
    // its own library's order isn't in it either: no card numbers past hand + board
    expect(v.handles.size).to.equal(7);
  });

  it('hides face-down cards it does not control, and shows public ones', () => {
    const t = botTable();
    const hostHand = t.state().players[t.host].zones.hand;
    const tech = hostHand.find((id) => t.state().defs[t.state().cards[id].defId].name === 'Secret Tech')!;
    t.engine.apply(t.host, { type: 'move', cards: [tech], to: { zone: 'battlefield', controller: t.host }, faceDown: true });
    let v = buildView(t.state(), t.bot);
    expect(v.text).not.to.include('Secret Tech');
    expect(v.text).to.match(/B\d+ face-down card/);
    t.engine.apply(t.host, { type: 'flip', cards: [tech] });
    v = buildView(t.state(), t.bot);
    expect(v.text).to.include('Secret Tech (2/2)');
    expect(v.text).to.include('== Card reference ==');
  });

  it('keeps card numbers across briefings in one run', () => {
    const t = botTable();
    const book = newBook();
    const v1 = buildView(t.state(), t.bot, { book });
    const id = t.state().players[t.bot].zones.hand[0];
    const n = book.num.get(id)!;
    expect(v1.text).to.include(`H${n} `);
    t.engine.apply(t.bot, { type: 'move', cards: [id], to: { zone: 'battlefield', controller: t.bot } });
    const v2 = buildView(t.state(), t.bot, { book });
    expect(v2.text).to.include(`B${n} `);
  });

  it("reads a land's colours", () => {
    expect(landColors(def('a', 'Forest', 'Basic Land — Forest'))).to.deep.equal(['G']);
    expect(landColors(def('b', 'City of Brass', 'Land', { faces: [{ name: 'City of Brass', typeLine: 'Land', oracleText: '{T}: Add one mana of any color.' }] }))).to.have.length(5);
    expect(landColors(def('c', 'Llanowar Wastes', 'Land', { faces: [{ name: 'Llanowar Wastes', typeLine: 'Land', oracleText: '{T}: Add {C}.\n{T}: Add {B} or {G}.' }] }))).to.have.members(['C', 'B', 'G']);
  });
});

describe('AI players: tools', () => {
  it('plays a land and a creature, taps, and refuses to touch other boards', async () => {
    const t = botTable();
    botsTurn(t);
    const ctx = ctxFor(t);
    landsOut(t, 1);
    buildView(t.state(), t.bot, { book: ctx.book });
    expect(await runTool({ name: 'play_card', input: { card: 'Forest' } }, ctx)).to.match(/on the battlefield/);
    expect(await runTool({ name: 'play_card', input: { card: 'grizzly' } }, ctx)).to.match(/Grizzly Bears is on the battlefield/);
    // the bears tapped both lands; untap one and tap it by hand
    const forest = t.state().battlefield.find((id) => t.state().cards[id].controller === t.bot && t.state().defs[t.state().cards[id].defId].name === 'Forest')!;
    buildView(t.state(), t.bot, { book: ctx.book });
    const n = ctx.book.num.get(forest);
    expect(await runTool({ name: 'untap', input: { cards: [`B${n}`] } }, ctx)).to.equal('Untapped 1 card.');
    expect(await runTool({ name: 'tap', input: { cards: [`B${n}`] } }, ctx)).to.equal('Tapped 1 card.');
    expect(t.state().cards[forest].tapped).to.equal(true);
    // a host card it can see: still not its to tap
    const hostLand = t.state().players[t.host].zones.hand.find((id) => t.state().defs[t.state().cards[id].defId].name === 'Forest')!;
    t.engine.apply(t.host, { type: 'move', cards: [hostLand], to: { zone: 'battlefield', controller: t.host } });
    buildView(t.state(), t.bot, { book: ctx.book });
    const h = ctx.book.num.get(hostLand);
    expect(await runTool({ name: 'tap', input: { cards: [`B${h}`] } }, ctx)).to.match(/isn't a permanent you control/);
    expect(t.state().cards[hostLand].tapped).to.equal(false);
    expect(await runTool({ name: 'tap', input: { cards: ['B999'] } }, ctx)).to.match(/There is no card B999/);
  });

  it('sends instants and sorceries to the graveyard', async () => {
    const t = botTable({ botDeck: deck('b', 'Giant Growth', 20, { spellType: 'Instant' }) });
    botsTurn(t);
    const ctx = ctxFor(t);
    landsOut(t, 2);
    expect(await runTool({ name: 'play_card', input: { card: 'Giant Growth' } }, ctx)).to.match(/graveyard/);
    expect(t.state().players[t.bot].zones.graveyard).to.have.length(1);
  });

  it('attacks by tapping and announcing, but only on its turn', async () => {
    const t = botTable();
    const ctx = ctxFor(t);
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    const bear = t.state().players[t.bot].zones.hand.find((id) => t.state().defs[t.state().cards[id].defId].name === 'Grizzly Bears')!;
    t.engine.apply(t.bot, { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: t.bot } });
    buildView(t.state(), t.bot, { book: ctx.book });
    const b = `B${ctx.book.num.get(bear)}`;
    expect(await runTool({ name: 'attack', input: { attackers: [b], player: 'P1' } }, ctx)).to.match(/own turn/);
    botsTurn(t);
    expect(await runTool({ name: 'attack', input: { attackers: [b], player: 'Alice' } }, ctx)).to.match(/Attack declared/);
    expect(t.state().cards[bear].tapped).to.equal(true);
    const chat = t.state().log.filter((e) => e.kind === 'chat').at(-1)!;
    expect(chat.actor).to.equal(t.bot);
    expect(chat.text).to.match(/I attack Alice with Grizzly Bears \(2\/2\)/);
    expect(await runTool({ name: 'attack', input: { attackers: [b], player: 'Alice' } }, ctx)).to.match(/tapped and can't attack/);
  });

  it('draws by name, creates tokens, and passes the turn', async () => {
    const t = botTable();
    botsTurn(t);
    const ctx = ctxFor(t);
    // no extra draws without a card that says so
    expect(await runTool({ name: 'draw', input: {} }, ctx)).to.match(/already happened/);
    expect(await runTool({ name: 'draw', input: { because: 'Forest' } }, ctx)).to.match(/already happened/);
    expect(await runTool({ name: 'create_token', input: { name: 'Goblin', count: 2 } }, ctx)).to.equal('Created 2 Goblin tokens.');
    expect(await runTool({ name: 'change_life', input: { player: 'me', amount: -2 } }, ctx)).to.match(/38 life/);
    // a Forest is still in hand: the first pass is turned back, the second goes through
    expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.match(/^Not yet: you can still play your land H\d+ Forest/);
    expect(t.state().turn.active).to.equal(t.bot);
    expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.equal('Turn passed.');
    expect(ctx.finished.passed).to.equal(true);
    expect(t.state().turn.active).to.equal(t.host);
    expect(await runTool({ name: 'next_step', input: {} }, ctx)).to.match(/isn't your turn/);
  });
});

describe('AI players: rules the tools enforce', () => {
  const growthDeck = () => deck('b', 'Grizzly Bears', 20);

  it('plays one land per turn, and only in a main step of its own turn', async () => {
    const t = botTable({ botDeck: growthDeck() });
    const ctx = ctxFor(t);
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    expect(await runTool({ name: 'play_card', input: { card: 'Forest' } }, ctx)).to.match(/own turn/);
    botsTurn(t);
    expect(await runTool({ name: 'play_card', input: { card: 'Forest' } }, ctx)).to.match(/on the battlefield/);
    expect(await runTool({ name: 'play_card', input: { card: 'Forest' } }, ctx)).to.match(/already played a land/);
    expect(await runTool({ name: 'move_card', input: { card: 'Forest', zone: 'battlefield' } }, ctx)).to.match(/Use play_card/);
  });

  it('pays for spells by tapping lands, and refuses what it cannot afford', async () => {
    const t = botTable({ botDeck: growthDeck() });
    botsTurn(t);
    const ctx = ctxFor(t);
    // Grizzly Bears costs {1}{G}: no lands yet
    expect(await runTool({ name: 'play_card', input: { card: 'Grizzly Bears' } }, ctx)).to.match(/not enough mana.*Play a land first/s);
    // a second Forest from an earlier turn, plus this turn's land drop
    const forests = () => t.state().players[t.bot].zones.hand.filter((id) => t.state().defs[t.state().cards[id].defId].name === 'Forest');
    t.engine.apply(t.bot, { type: 'move', cards: [forests()[0]], to: { zone: 'battlefield', controller: t.bot } });
    await runTool({ name: 'play_card', input: { card: 'Forest' } }, ctx);
    const out = await runTool({ name: 'play_card', input: { card: 'Grizzly Bears' } }, ctx);
    expect(out).to.match(/Grizzly Bears is on the battlefield \(paid \{1\}\{G\}\)\. It just arrived/);
    expect(out).to.match(/You have 0 untapped lands/);
    const mine = t.state().battlefield.map((id) => t.state().cards[id]).filter((c) => c.controller === t.bot);
    expect(mine.filter((c) => c.tapped)).to.have.length(2);
    // and it can't attack the turn it arrived
    const bear = mine.find((c) => t.state().defs[c.defId].name === 'Grizzly Bears')!;
    expect(await runTool({ name: 'attack', input: { attackers: [`B${ctx.book.num.get(bear.id)}`], player: 'P1' } }, ctx)).to.match(/summoning sickness/);
  });

  it('turns back a pass after only a land when a spell is affordable', async () => {
    const t = botTable({ botDeck: growthDeck() });
    botsTurn(t);
    const ctx = ctxFor(t);
    landsOut(t, 1);
    await runTool({ name: 'play_card', input: { card: 'Forest' } }, ctx);
    const out = await runTool({ name: 'pass_turn', input: {} }, ctx);
    expect(out).to.match(/Not yet: you can still cast H\d+ Grizzly Bears/);
    expect(await runTool({ name: 'play_card', input: { card: 'Grizzly Bears' } }, ctx)).to.match(/on the battlefield/);
    // nothing affordable or ready now (the bears just arrived), so passing works
    expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.equal('Turn passed.');
  });

  it('lists what it can do now: the land first, affordable spells, ready attackers', () => {
    const t = botTable({ botDeck: growthDeck() });
    botsTurn(t);
    const memo = newTurnMemo();
    const text = optionsText(t.state(), t.bot, newBook(), memo);
    expect(text).to.match(/Land: play one FIRST.*H\d+ Forest/);
    expect(text).to.match(/You can afford: nothing/);
    expect(text).to.match(/call pass_turn/);
  });

  it("keeps a local model's history short, in whole rounds", () => {
    const msgs: ChatMsg[] = [{ role: 'user', text: 'brief' }];
    for (let i = 0; i < 10; i++) {
      msgs.push({ role: 'assistant', text: `a${i}`, toolCalls: [] });
      msgs.push({ role: 'tool', results: [{ id: `${i}`, content: `r${i}` }] });
    }
    trimHistory(msgs, 4);
    expect(msgs).to.have.length(9);
    expect(msgs[0]).to.deep.equal({ role: 'user', text: 'brief' });
    expect(msgs[1]).to.include({ role: 'assistant', text: 'a6' });
    expect(msgs[8].role).to.equal('tool');
  });

  it('reads mana costs and pays coloured symbols first', () => {
    expect(parseCost('{2}{G}{G}')).to.deep.equal({ generic: 2, pips: [['G'], ['G']] });
    expect(parseCost('{X}{R/G}{U/P}')).to.deep.equal({ generic: 0, pips: [['R', 'G'], ['U']] });
    const forest = { id: 'f', colors: ['G'] };
    const island = { id: 'i', colors: ['U'] };
    const dual = { id: 'd', colors: ['G', 'U'] };
    expect(payWith(parseCost('{1}{G}'), [dual, forest])).to.have.members(['f', 'd']);
    expect(payWith(parseCost('{G}{U}'), [dual, island])).to.have.members(['d', 'i']);
    expect(payWith(parseCost('{G}{G}'), [forest, island])).to.equal(null);
    expect(payWith(parseCost(undefined), [])).to.deep.equal([]);
  });
});

describe('AI players: decisions in code', () => {
  it('keeps 2–5 lands, otherwise mulligans once', () => {
    const lands = (n: number) => {
      const t = botTable({ start: false, botDeck: deck('b', 'Grizzly Bears', n === 0 ? 0 : n === 7 ? 40 : 20) });
      t.engine.apply(t.host, { type: 'start' });
      return t;
    };
    const mixed = lands(3);
    expect(mulliganAction(mixed.state(), mixed.bot)).to.deep.equal({ type: 'keep' });
    const none = lands(0);
    expect(mulliganAction(none.state(), none.bot)).to.deep.equal({ type: 'mulligan' });
    none.engine.apply(none.bot, { type: 'mulligan' });
    expect(mulliganAction(none.state(), none.bot)).to.deep.equal({ type: 'keep' });
    const flood = lands(7);
    expect(mulliganAction(flood.state(), flood.bot)).to.deep.equal({ type: 'mulligan' });
  });

  it('only offers a response with open mana and something instant-speed', () => {
    const t = botTable({ botDeck: deck('b', 'Giant Growth', 20, { spellType: 'Instant' }) });
    expect(canRespond(t.state(), t.bot)).to.equal(false); // no lands out
    const land = t.state().players[t.bot].zones.hand.find((id) => t.state().defs[t.state().cards[id].defId].name === 'Forest')!;
    t.engine.apply(t.bot, { type: 'move', cards: [land], to: { zone: 'battlefield', controller: t.bot } });
    expect(canRespond(t.state(), t.bot)).to.equal(true);
    t.engine.apply(t.bot, { type: 'tap', cards: [land], tapped: true });
    expect(canRespond(t.state(), t.bot)).to.equal(false);
  });

  it('notices its name in chat', () => {
    expect(mentions('hey Grimble, nice play', 'Grimble')).to.equal(true);
    expect(mentions('@grimble?', 'Grimble')).to.equal(true);
    expect(mentions('grimbles are great', 'Grimble')).to.equal(false);
    expect(mentions('Old Tom, your go', 'Old Tom')).to.equal(true);
  });
});

/** A provider that replays scripted tool calls and records what it was sent. */
function fakeProvider(script: (n: number, msgs: ChatMsg[]) => Completion): Provider & { calls: ChatMsg[][] } {
  const calls: ChatMsg[][] = [];
  return {
    label: 'Fake',
    local: true,
    calls,
    async complete(_system, messages) {
      calls.push([...messages]);
      return script(calls.length, messages);
    },
  };
}

const call = (name: string, input: Record<string, unknown> = {}): Completion => ({
  text: '',
  toolCalls: [{ id: `t${Math.random()}`, name, input }],
  stop: 'tool',
});

function driverFor(t: ReturnType<typeof botTable>, provider: Provider, extra: Partial<DriverDeps> = {}) {
  const errors: string[] = [];
  const d = new BotDriver({
    getState: t.state,
    subscribe: (fn) => {
      t.listeners.push(fn);
      return () => t.listeners.splice(t.listeners.indexOf(fn), 1);
    },
    act: (bot, a) => t.act(bot, a),
    provider: () => provider,
    reactions: () => 'sometimes',
    findToken: async () => null,
    paused: () => false,
    onStatus: () => {},
    onError: (m) => errors.push(m),
    sleep: async () => {},
    ...extra,
  });
  return { d, errors };
}

const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

describe('AI players: the driver', () => {
  it('draws for the turn, plays it out, and passes', async () => {
    const t = botTable();
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    const p = fakeProvider((n) => (n === 1 ? call('play_card', { card: 'Forest' }) : call('pass_turn')));
    const { d, errors } = driverFor(t, p);
    d.start();
    const handBefore = t.state().players[t.bot].zones.hand.length;
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(errors).to.deep.equal([]);
    expect(t.state().turn.active).to.equal(t.host);
    expect(p.calls).to.have.length(2);
    // drew one, played one
    expect(t.state().players[t.bot].zones.hand.length).to.equal(handBefore);
    const first = p.calls[0][0];
    expect(first.role === 'user' && first.text).to.match(/It's your turn/);
    d.stop();
  });

  it('passes for a model that stops early or runs past the cap', async () => {
    const t = botTable();
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    // a model that only ever looks
    const p = fakeProvider(() => call('look'));
    const { d } = driverFor(t, p);
    d.start();
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(p.calls).to.have.length(LIMITS.turnSteps);
    expect(t.state().turn.active).to.equal(t.host);
    // one that says nothing at all
    const quiet = fakeProvider(() => ({ text: 'hmm', toolCalls: [], stop: 'end' }));
    d.stop();
    const d2 = driverFor(t, quiet).d;
    d2.start();
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(quiet.calls).to.have.length(1);
    expect(t.state().turn.active).to.equal(t.host);
    d2.stop();
  });

  it('answers a chat mention from a person', async () => {
    const t = botTable();
    const p = fakeProvider((n) => (n === 1 ? call('chat', { text: 'Cheers!' }) : call('done')));
    const { d } = driverFor(t, p);
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    d.start();
    t.act(t.host, { type: 'chat', text: 'good luck Grimble' });
    await settle();
    const last = t.state().log.filter((e) => e.kind === 'chat').at(-1)!;
    expect(last.actor).to.equal(t.bot);
    expect(last.text).to.equal('Cheers!');
    expect(p.calls).to.have.length(2);
    d.stop();
  });

  it("offers a response on others' turns only when it could respond", async () => {
    const t = botTable({ botDeck: deck('b', 'Giant Growth', 20, { spellType: 'Instant' }) });
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    const p = fakeProvider(() => call('done'));
    const { d } = driverFor(t, p);
    d.start();
    const toCombat = () => {
      while (t.state().turn.step !== 'combat') t.act(t.host, t.state().turn.step === 'draw' ? { type: 'draw', n: 1 } : { type: 'nextStep' });
    };
    toCombat();
    await settle();
    expect(p.calls).to.have.length(0); // no open mana yet
    t.act(t.host, { type: 'passTurn' }); // the bot's turn: the fake passes at once (done isn't pass_turn, so the driver passes)
    await settle();
    expect(t.state().turn.active).to.equal(t.host);
    const land = t.state().players[t.bot].zones.hand.find((id) => t.state().defs[t.state().cards[id].defId].name === 'Forest')!;
    t.act(t.bot, { type: 'move', cards: [land], to: { zone: 'battlefield', controller: t.bot } });
    const before = p.calls.length;
    toCombat();
    await settle();
    expect(p.calls.length).to.equal(before + 1);
    const intro = p.calls.at(-1)![0];
    expect(intro.role === 'user' && intro.text).to.match(/combat step\. You have open mana/);
    d.stop();
  });

  it('does nothing while paused, and plays mulligans without a model', async () => {
    const t = botTable({ start: false });
    let paused = true;
    const p = fakeProvider(() => call('pass_turn'));
    const { d } = driverFor(t, p, { paused: () => paused });
    d.start();
    t.act(t.host, { type: 'start' });
    await settle();
    expect(t.state().players[t.bot].kept).to.equal(false);
    paused = false;
    d.poke();
    await settle();
    expect(t.state().players[t.bot].kept).to.equal(true);
    d.stop();
  });

  it('reports a missing provider once and passes its turns', async () => {
    const t = botTable();
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    const { d, errors } = driverFor(t, null as never, { provider: () => 'Add a Claude API key.' });
    d.start();
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(t.state().turn.active).to.equal(t.host);
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(errors).to.deep.equal(['AI player: Add a Claude API key.']);
    d.stop();
  });
});

