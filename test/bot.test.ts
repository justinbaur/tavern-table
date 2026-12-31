import { expect } from 'chai';
import { ActionError, type Action } from '../src/game/actions';
import { HostEngine } from '../src/game/host';
import { createInitialState } from '../src/game/reducer';
import { MAX_CHAT, type CardDef, type Deck, type LogEntry, type PlayerId } from '../src/game/types';
import { BotDriver, LIMITS, canRespond, mulliganAction, type DriverDeps } from '../src/bot/driver';
import { listeners, mentions, plainAnswer, TALK_MS, spoken } from '../src/bot/talk';
import { incoming } from '../src/bot/incoming';
import { runTool, type ToolCtx } from '../src/bot/tools';
import { buildView, landColors, newBook } from '../src/bot/view';
import { manaAbility, manaSources, painWith, parseCost, payWith, tapManaAbility, usable } from '../src/bot/mana';
import { effectHints, turnTriggers } from '../src/bot/effects';
import { attackPlan, canAttack, newTurnMemo, optionsText } from '../src/bot/options';
import { blockPlans, declaredInChat, fight, wouldDie, type Block } from '../src/bot/blocks';
import { cardFates } from '../src/bot/combat';
import { callsFor, entryOf, extraCost, forEach, fullyCovered, modesOf, optionOf, ownHalf, playText, recursion, searchOf } from '../src/bot/effects';
import { attackEffect, castTrigger, deathTrigger, deathTriggers, enterTrigger } from '../src/bot/triggers';
import { readCondition, readFilter, thingDef, thingOf } from '../src/bot/filter';
import { attackChoices, closeLines, comesIn, goodModes, giveUp, lineRoute, pickLand, wiped, wipeOf, aimsOf, roleOf, spareAbilities, spellLines, targetsFor } from '../src/bot/autopilot';
import { ProviderError, type AskOptions, type ChatMsg, type Completion, type Provider } from '../src/bot/providers';
import { openAiCompatProvider } from '../src/bot/providers/openaiCompat';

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
  const attempt = (run: () => unknown): string | null => {
    try {
      run();
      listeners.forEach((l) => l());
      return null;
    } catch (e) {
      if (e instanceof ActionError) return e.message;
      throw e;
    }
  };
  const act = (actor: PlayerId, a: Action, play?: string) => attempt(() => engine.apply(actor, a, play));
  const takeBack = (what: string) => attempt(() => engine.takeBack(what));
  engine.apply(host, { type: 'addBot', name: 'Grimble', via: 'Anthropic (Claude API)' });
  const bot = engine.state.order[1];
  engine.apply(host, { type: 'setDeck', deck: opts.hostDeck ?? deck('h', 'Secret Tech') });
  engine.apply(bot, { type: 'setDeck', deck: opts.botDeck ?? deck('b', 'Grizzly Bears') });
  if (opts.start !== false) {
    engine.apply(host, { type: 'start' });
    engine.apply(host, { type: 'keep' });
    engine.apply(bot, { type: 'keep' });
  }
  return { engine, host, bot, act, takeBack, listeners, state: () => engine.state };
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
    expect(out).to.match(/You have 0 mana available/);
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

  it('reads mana costs and pays coloured symbols first', () => {
    expect(parseCost('{2}{G}{G}')).to.deep.equal({ generic: 2, pips: [['G'], ['G']] });
    expect(parseCost('{X}{R/G}{U/P}')).to.deep.equal({ generic: 0, pips: [['R', 'G'], ['U']] });
    const forest = { id: 'f', colors: ['G'], amount: 1 };
    const island = { id: 'i', colors: ['U'], amount: 1 };
    const dual = { id: 'd', colors: ['G', 'U'], amount: 1 };
    expect(payWith(parseCost('{1}{G}'), [dual, forest])).to.have.members(['f', 'd']);
    expect(payWith(parseCost('{G}{U}'), [dual, island])).to.have.members(['d', 'i']);
    expect(payWith(parseCost('{G}{G}'), [forest, island])).to.equal(null);
    expect(payWith(parseCost(undefined), [])).to.deep.equal([]);
  });
});

/** Put a token with these stats on someone's battlefield and return its id. */
function put(t: ReturnType<typeof botTable>, who: PlayerId, name: string, typeLine: string, face: Partial<CardDef['faces'][0]> = {}): string {
  const before = new Set(t.state().battlefield);
  const d = def(`put-${name.replace(/\W/g, '')}`, name, typeLine, { isToken: true, faces: [{ name, typeLine, ...face }] });
  expect(t.act(who, { type: 'createToken', def: d, controller: who, count: 1 })).to.equal(null);
  return t.state().battlefield.find((id) => !before.has(id))!;
}

describe('AI players: mana from more than lands', () => {
  it('reads plain tap abilities only', () => {
    expect(tapManaAbility('{T}: Add {C}{C}.')).to.deep.equal({ colors: ['C'], amount: 2 });
    expect(tapManaAbility('{T}: Add {R} or {G}.')).to.deep.equal({ colors: ['R', 'G'], amount: 1 });
    expect(tapManaAbility('{T}: Add one mana of any color.')?.colors).to.have.length(5);
    expect(tapManaAbility('{1}, {T}: Add {U}{B}.')).to.equal(null);
    expect(tapManaAbility('{T}, Sacrifice this artifact: Add one mana of any color.')).to.equal(null);
    expect(tapManaAbility('Flying')).to.equal(null);
  });

  it('counts mana rocks and creatures, but not a creature that just arrived', () => {
    const t = botTable();
    const ring = put(t, t.bot, 'Sol Ring', 'Artifact', { oracleText: '{T}: Add {C}{C}.' });
    const elf = put(t, t.bot, 'Llanowar Elves', 'Creature — Elf Druid', { oracleText: '{T}: Add {G}.', power: '1', toughness: '1' });
    expect(manaSources(t.state(), t.bot).map((x) => x.id)).to.have.members([ring, elf]);
    expect(manaSources(t.state(), t.bot, new Set([ring, elf])).map((x) => x.id)).to.deep.equal([ring]);
    t.act(t.bot, { type: 'tap', cards: [ring], tapped: true });
    expect(manaSources(t.state(), t.bot).map((x) => x.id)).to.deep.equal([elf]);
  });

  it('uses both mana from one source, and pays a real spell with them', async () => {
    const ring = { id: 'r', colors: ['C'], amount: 2 };
    const forest = { id: 'f', colors: ['G'], amount: 1 };
    expect(payWith(parseCost('{2}{G}'), [ring, forest])).to.have.members(['r', 'f']);
    expect(payWith(parseCost('{G}{G}'), [ring, forest])).to.equal(null);
    expect(payWith(parseCost('{1}'), [ring, forest])).to.deep.equal(['f']);

    const t = botTable();
    botsTurn(t);
    const elves = [put(t, t.bot, 'Elf', 'Creature — Elf', { oracleText: '{T}: Add {G}.' }), put(t, t.bot, 'Elf', 'Creature — Elf', { oracleText: '{T}: Add {G}.' })];
    expect(await runTool({ name: 'play_card', input: { card: 'Grizzly Bears' } }, ctxFor(t))).to.match(/on the battlefield/);
    expect(elves.every((id) => t.state().cards[id].tapped)).to.equal(true);
  });
});

describe('AI players: attacking', () => {
  const creature = (t: ReturnType<typeof botTable>, who: PlayerId, name: string, p: number, tough: number, oracleText = '') =>
    put(t, who, name, 'Creature — Test', { power: `${p}`, toughness: `${tough}`, oracleText });

  it('sorts attackers into safe and risky by what could block them', () => {
    const t = botTable();
    botsTurn(t);
    const bear = creature(t, t.bot, 'Bear', 2, 2);
    const bird = creature(t, t.bot, 'Bird', 1, 1, 'Flying');
    creature(t, t.bot, 'Wall', 0, 4, 'Defender');
    const plan = () => attackPlan(t.state(), t.bot, newTurnMemo())!;
    expect(plan().safe.map((c) => c.id)).to.have.members([bear, bird]);
    const giant = creature(t, t.host, 'Giant', 4, 4);
    expect(plan().risky.map((c) => c.id)).to.deep.equal([bear]);
    expect(plan().safe.map((c) => c.id)).to.deep.equal([bird]);
    t.act(t.host, { type: 'tap', cards: [giant], tapped: true });
    expect(plan().risky).to.deep.equal([]);
    expect(optionsText(t.state(), t.bot, newBook(), newTurnMemo())).to.match(/Best attack: P1 Alice \(life 40, 0 untapped creatures/);
  });

  it('turns a pass back for an unused attack even after one for the land, and allows one attack a turn', async () => {
    const t = botTable();
    botsTurn(t);
    const ctx = ctxFor(t);
    expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.match(/Not yet.*play your land/);
    creature(t, t.bot, 'Knight', 2, 2, 'Vigilance');
    expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.match(/Not yet: you can still attack P1 Alice with B\d+ Knight/);
    expect(await runTool({ name: 'attack', input: { attackers: ['Knight'], player: 'P1' } }, ctx)).to.match(/Attack declared/);
    expect(await runTool({ name: 'attack', input: { attackers: ['Knight'], player: 'P1' } }, ctx)).to.match(/already attacked/);
    expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.equal('Turn passed.');
  });
});

describe('AI players: doing what cards say', () => {
  const hints = (oracleText: string, spell = true) => {
    const t = botTable();
    const typeLine = spell ? 'Sorcery' : 'Creature — Test';
    const id = put(t, t.bot, 'X', typeLine, { oracleText });
    return effectHints(t.state().defs[t.state().cards[id].defId], t.state().cards[id], 'B9', spell);
  };

  it('spells out common effects as tool calls', () => {
    expect(hints('Create two 1/1 green Saproling creature tokens.')).to.include('create_token(name: "Saproling 1/1", count: 2)');
    expect(hints('When this creature enters, draw a card.', false)).to.include('draw(because: "B9", count: 1)');
    expect(hints('When this creature enters, put two +1/+1 counters on it.', false)).to.include('add_counter(card: "B9", kind: "+1/+1", amount: 2)');
    expect(hints('Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.')).to.include(
      'search_library(because: "B9", find: "basic land")',
    );
    expect(hints('Destroy target creature.')).to.match(/say in chat/);
    expect(hints('{T}: Add {G}.', false)).to.equal(''); // nothing happens on arrival
  });

  it('searches only for a card that says so, then shuffles', async () => {
    const t = botTable();
    botsTurn(t);
    const ctx = ctxFor(t);
    const before = t.state().players[t.bot].zones.library.length;
    expect(await runTool({ name: 'search_library', input: { because: 'Forest', find: 'basic land' } }, ctx)).to.match(/^Refused/);
    put(t, t.bot, 'Wayfarer', 'Artifact', { oracleText: 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.' });
    const input = { because: 'Wayfarer', find: 'basic land' };
    expect(await runTool({ name: 'search_library', input: { ...input, find: 'dragon' } }, ctx)).to.match(/No card matching/);
    expect(await runTool({ name: 'search_library', input }, ctx)).to.match(/Found B\d+ Forest.*onto the battlefield tapped/);
    expect(t.state().players[t.bot].zones.library.length).to.equal(before - 1);
  });

  it('turns a pass back for a card effect it skipped, but not once done', async () => {
    const seer = () => deck('b', 'Seer', 20, { oracle: 'When this creature enters, draw a card.' });
    for (const drawn of [false, true]) {
      const t = botTable({ botDeck: seer() });
      botsTurn(t);
      const ctx = ctxFor(t);
      ctx.turn.nudged = new Set(['land', 'cast', 'attack']);
      landsOut(t, 2);
      await runTool({ name: 'play_card', input: { card: 'Seer' } }, ctx);
      expect(ctx.turn.owed).to.have.length(1);
      if (drawn) expect(await runTool({ name: 'draw', input: { because: 'Seer' } }, ctx)).to.match(/You drew/);
      else expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.match(/still need: draw\(because: "B\d+", count: 1\)/);
      expect(await runTool({ name: 'pass_turn', input: {} }, ctx)).to.equal('Turn passed.');
    }
  });

  it('takes "enters tapped" from the card, not from the model', async () => {
    const guildgate = { faces: [{ name: 'G', typeLine: 'Land', oracleText: 'This land enters tapped.\n{T}: Add {G}.' }] };
    const shock = { faces: [{ name: 'S', typeLine: 'Land', oracleText: "As this land enters, you may pay 2 life. If you don't, it enters tapped." }] };
    const t = botTable();
    botsTurn(t);
    const how = (d: CardDef) => comesIn(t.state(), t.bot, d);
    expect(how(def('a', 'G', 'Land', guildgate))).to.deep.include({ tapped: true, life: 0 });
    // a shock land is paid for, as long as it has life to spare
    expect(how(def('b', 'S', 'Land', shock))).to.deep.include({ tapped: false, life: 2 });
    t.engine.apply(t.bot, { type: 'life', player: t.bot, delta: 9 - t.state().players[t.bot].life });
    expect(how(def('b', 'S', 'Land', shock))).to.deep.include({ tapped: true, life: 0 });
    await runTool({ name: 'play_card', input: { card: 'Forest', tapped: true } }, ctxFor(t));
    expect(t.state().cards[t.state().battlefield[0]].tapped).to.equal(false);
  });

  it("lists its own turn's triggers, not other players'", () => {
    const t = botTable();
    put(t, t.bot, 'Arena', 'Enchantment', { oracleText: 'At the beginning of your upkeep, you draw a card.' });
    put(t, t.bot, 'Nope', 'Enchantment', { oracleText: "At the beginning of each opponent's upkeep, draw a card." });
    put(t, t.host, 'Theirs', 'Enchantment', { oracleText: 'At the beginning of your upkeep, you draw a card.' });
    const out = turnTriggers(t.state(), t.bot, newBook());
    expect(out).to.have.length(1);
    expect(out[0]).to.match(/Arena.*→ draw\(because: "B\d+", count: 1\)/);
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
    act: (bot, a, play) => t.act(bot, a, play),
    lastPlay: () => t.engine.lastPlay(),
    takeBack: t.takeBack,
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
    // one that says nothing at all: told once about its land, then passed for
    const quiet = fakeProvider(() => ({ text: 'hmm', toolCalls: [], stop: 'end' }));
    d.stop();
    const d2 = driverFor(t, quiet).d;
    d2.start();
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(quiet.calls).to.have.length(2);
    const nudge = quiet.calls[1].at(-1)!;
    expect(nudge.role === 'user' && nudge.text).to.match(/Not yet: you can still play your land/);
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

  /** The bot attacks with a creature on its turn; `respond` runs on each look at the board while it waits. */
  async function attackRun(respond: (t: ReturnType<typeof botTable>, look: number, bear: string) => void) {
    const t = botTable();
    while (t.state().turn.active === t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    const bear = put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    const p = fakeProvider((n) => (n === 1 ? call('attack', { attackers: ['Bear'], player: 'P1' }) : call('pass_turn')));
    let looks = 0;
    const { d, errors } = driverFor(t, p, {
      sleep: async (ms) => {
        if (ms === LIMITS.combatPollMs) respond(t, ++looks, bear);
      },
    });
    d.start();
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(errors).to.deep.equal([]);
    const reply = p.calls[1].at(-1)!;
    return { t, p, d, looks: () => looks, reply: reply.role === 'tool' ? reply.results[0].content : '' };
  }

  it('waits for the defender after an attack and reports the result', async () => {
    const r = await attackRun((t, look, bear) => {
      if (look === 3) t.act(t.host, { type: 'life', player: t.host, delta: -2 });
      if (look === 4) t.act(t.bot, { type: 'move', cards: [bear], to: { zone: 'graveyard' } }); // a token: gone for good
      if (look === 5) t.act(t.host, { type: 'chat', text: 'done' });
    });
    expect(r.looks()).to.equal(5);
    expect(r.reply).to.match(/Alice went from 40 to 38 life; you lost Bear \(2\/2\)/);
    expect(r.reply).to.match(/Alice: "done"/);
    expect(r.reply).to.match(/you already attacked this turn/);
    // and it remembers next turn
    r.t.act(r.t.host, { type: 'passTurn' });
    await settle();
    const intro = r.p.calls.at(-1)![0];
    expect(intro.role === 'user' && intro.text).to.match(/Last time:.*Alice went from 40 to 38/);
    r.d.stop();
  });

  it('takes a quiet spell after the damage as settled', async () => {
    const r = await attackRun((t, look) => {
      if (look === 2) t.act(t.host, { type: 'life', player: t.host, delta: -2 });
    });
    expect(r.looks()).to.equal(2 + LIMITS.combatQuietPolls);
    expect(r.reply).to.match(/40 to 38 life; all your attackers survived/);
    r.d.stop();
  });

  it('gives up waiting, and reports a late answer on its next turn', async () => {
    const r = await attackRun(() => {});
    expect(r.looks()).to.equal(LIMITS.combatWaitPolls);
    expect(r.reply).to.match(/hasn't answered yet/);
    r.t.act(r.t.host, { type: 'life', player: r.t.host, delta: -2 });
    r.t.act(r.t.host, { type: 'passTurn' });
    await settle();
    const intros = r.p.calls.map((c) => c[0]).filter((m) => m.role === 'user' && /Your last attack/.test(m.text));
    expect(intros.length).to.be.greaterThan(0);
    expect(intros[0].role === 'user' && intros[0].text).to.match(/40 to 38 life/);
    r.d.stop();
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

// ---- guided play: code makes the standard plays, the model answers questions ----

const sorcery = (name: string, manaCost: string, oracleText: string, typeLine = 'Sorcery') =>
  def(name.replace(/\W/g, ''), name, typeLine, { faces: [{ name, typeLine, manaCost, oracleText }] });
const beast = (name: string, manaCost: string, power: string, toughness: string, oracleText = '') =>
  def(name.replace(/\W/g, ''), name, 'Creature — Beast', { faces: [{ name, typeLine: 'Creature — Beast', manaCost, power, toughness, oracleText }] });

/** The bot's turn (main 1) with exactly these cards in hand and `lands` untapped Forests out. */
function guidedTable(hand: CardDef[], lands: number, opts: { basics?: CardDef[] } = {}) {
  const forest = def('forest', 'Forest', 'Basic Land — Forest');
  const defs = [forest, ...new Map([...hand, ...(opts.basics ?? [])].map((d) => [d.id, d])).values()];
  const qty = (d: CardDef) => (d === forest ? 40 : 4);
  const t = botTable({ botDeck: { name: 'g', defs, entries: defs.map((d) => ({ defId: d.id, qty: qty(d), section: 'main' as const })) } });
  botsTurn(t);
  const s = () => t.state();
  const take = (d: CardDef, not: string[]) => Object.values(s().cards).find((c) => c.owner === t.bot && c.defId === d.id && !not.includes(c.id))!.id;
  t.engine.apply(t.bot, { type: 'move', cards: [...s().players[t.bot].zones.hand], to: { zone: 'library' } });
  const used: string[] = [];
  for (const d of hand) {
    const id = take(d, used);
    used.push(id);
    t.engine.apply(t.bot, { type: 'move', cards: [id], to: { zone: 'hand' } });
  }
  const out = opts.basics ?? Array.from({ length: lands }, () => forest);
  for (const d of out) {
    const id = take(d, used);
    used.push(id);
    t.engine.apply(t.bot, { type: 'move', cards: [id], to: { zone: 'battlefield', controller: t.bot } });
  }
  const mine = () => s().battlefield.map((id) => s().cards[id]).filter((c) => c.controller === t.bot);
  return { ...t, forest, names: () => mine().map((c) => s().defs[c.defId].name), mine };
}

/** A guided provider that answers from a script and records each request. */
function guidedProvider(answer: (prompt: string, opts: AskOptions | undefined, n: number) => Completion | string) {
  const asked: string[] = [];
  const p: Provider = {
    label: 'Fake',
    local: true,
    guided: true,
    async complete(_sys, messages, _tools, _signal, opts) {
      const m = messages[0];
      asked.push(m.role === 'user' ? m.text : '');
      const a = answer(asked.at(-1)!, opts, asked.length);
      return typeof a === 'string' ? { text: a, toolCalls: [], stop: 'end' } : a;
    },
  };
  return { p, asked };
}

/** Let the bot play out its turn. */
async function guidedRun(t: ReturnType<typeof guidedTable>, provider: Provider | string = 'none') {
  const { d } = driverFor(t, null as never, { provider: () => provider });
  d.start();
  await settle();
  d.stop();
  expect(t.state().turn.active).to.equal(t.host);
}

const chats = (t: { state: () => ReturnType<ReturnType<typeof botTable>['state']>; bot: PlayerId }) =>
  t.state().log.filter((e) => e.kind === 'chat' && e.actor === t.bot).map((e) => e.text);

describe('AI players: standard plays in code', () => {
  it('sorts cards by what they are for', () => {
    expect(roleOf(beast('Bear', '{1}{G}', '2', '2'))).to.equal('develop');
    expect(roleOf(sorcery('Swords', '{W}', 'Exile target creature.', 'Instant'))).to.equal('removal');
    expect(roleOf(sorcery('Bolt', '{R}', 'Bolt deals 3 damage to any target.', 'Instant'))).to.equal('removal');
    expect(roleOf(sorcery('Wrath', '{2}{W}{W}', 'Destroy all creatures.'))).to.equal('wipe');
    expect(roleOf(sorcery('Counterspell', '{U}{U}', 'Counter target spell.', 'Instant'))).to.equal('hold');
    expect(roleOf(sorcery('Growth', '{G}', 'Target creature gets +3/+3 until end of turn.', 'Instant'))).to.equal('hold');
    expect(roleOf(sorcery('Fireball', '{X}{R}', 'Deals X damage to any target.'))).to.equal('hold');
    expect(roleOf(sorcery('Regrowth', '{1}{G}', 'Return target card from your graveyard to your hand.'))).to.equal('develop');
  });

  it('knows when a line of text is fully covered by tool calls', () => {
    const yes = [
      'When this creature enters, draw a card.',
      'You may draw two cards.',
      'Create a 1/1 white Spirit creature token with flying.',
      'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.',
      'When this creature enters, you gain 4 life.',
      'You draw two cards and lose 2 life.',
      'Scry 2, then draw two cards. You lose 2 life.',
      'Target player draws two cards and loses 2 life.', // it points these at itself
      'Draw two cards, then discard two cards.',
      'Investigate.',
    ];
    const no = ['Draw two cards, then untap two lands.', 'When this creature enters, if you control a Forest, draw a card.', 'Draw X cards.', 'Create a 0/1 Plant creature token for each land you control.'];
    for (const l of yes) expect(fullyCovered(l), l).to.equal(true);
    for (const l of no) expect(fullyCovered(l), l).to.equal(false);
    expect(forEach(no[3])).to.include({ what: 'land', other: false });
    expect(recursion('Return target creature card from your graveyard to the battlefield.')).to.deep.include({ type: 'creature card', to: 'battlefield' });
    const cheap = recursion('You may return target permanent card with mana value 3 or less from your graveyard to the battlefield.')!;
    expect([2, 4].map((cmc) => cheap.filter.test(thingDef(def('x', 'X', 'Artifact', { cmc }))))).to.deep.equal([true, false]);
    expect(recursion('Return target card with the same name from your graveyard to your hand.')).to.equal(null);
  });

  it("doesn't take a trigger about later arrivals for the card's own", () => {
    const t = botTable();
    const id = put(t, t.bot, 'Warden', 'Creature — Elf', { oracleText: 'Whenever another creature enters, you gain 1 life.' });
    const c = t.state().cards[id];
    expect(playText(t.state().defs[c.defId], c, false)).to.deep.equal([]);
  });

  it('picks the land that lets it cast something now, and a tapland when nothing is lost', () => {
    const plains = def('plains', 'Plains', 'Basic Land — Plains');
    const gate = def('gate', 'Gate', 'Land', { faces: [{ name: 'Gate', typeLine: 'Land', oracleText: 'This land enters tapped.\n{T}: Add {G} or {W}.' }] });
    const knight = beast('Knight', '{1}{W}', '2', '2');
    const nameOf = (t: ReturnType<typeof guidedTable>) => t.state().defs[pickLand(t.state(), t.bot, newTurnMemo())!.defId].name;
    const forest = def('forest', 'Forest', 'Basic Land — Forest');
    expect(nameOf(guidedTable([forest, gate, plains, knight], 1))).to.equal('Plains');
    expect(nameOf(guidedTable([forest, gate, plains, beast('Titan', '{6}{G}', '9', '9')], 1))).to.equal('Gate');
  });

  it('lists whole ways to spend the mana, best first, and never one that wastes a castable spell', () => {
    const t = guidedTable([beast('Two', '{1}{G}', '2', '2'), beast('Three', '{2}{G}', '3', '3'), beast('Four', '{3}{G}', '4', '4')], 5);
    const lines = spellLines(t.state(), t.bot, newTurnMemo()).map((l) => l.cards.map((c) => t.state().defs[c.defId].name).sort().join('+'));
    expect(lines[0]).to.equal('Three+Two');
    expect(lines).to.not.include('Two').and.not.include('Three');
    expect(closeLines(spellLines(t.state(), t.bot, newTurnMemo())).length).to.equal(2); // Four uses 4 of 5
  });

  it('only targets what a removal spell can hit and is worth it', () => {
    const t = botTable();
    put(t, t.host, 'Rat', 'Creature — Rat', { power: '1', toughness: '1' });
    expect(targetsFor(t.state(), t.bot, 'Exile target creature.')).to.deep.equal([]);
    const ogre = put(t, t.host, 'Ogre', 'Creature — Ogre', { power: '4', toughness: '3' });
    const dragon = put(t, t.host, 'Dragon', 'Creature — Dragon', { power: '5', toughness: '5', oracleText: 'Flying' });
    put(t, t.host, 'Slippery', 'Creature — Snake', { power: '9', toughness: '9', oracleText: 'Hexproof' });
    put(t, t.bot, 'Mine', 'Creature — Giant', { power: '8', toughness: '8' });
    const ids = (text: string) => targetsFor(t.state(), t.bot, text).map((x) => ('card' in x ? x.card.id : x.player));
    expect(ids('Exile target creature.')).to.deep.equal([dragon, ogre]);
    expect(ids('Bolt deals 3 damage to any target.')).to.deep.equal([ogre]);
    expect(ids('Destroy target artifact.')).to.deep.equal([]);
    t.act(t.host, { type: 'life', player: t.host, delta: -37 });
    expect(ids('Bolt deals 3 damage to any target.')).to.deep.equal([t.host]); // finishes them
  });

  it('goes all in for lethal, and keeps blockers home when it could die', () => {
    const t = botTable();
    botsTurn(t);
    const mk = (who: PlayerId, n: string, p: number, tough: number, text = '') => put(t, who, n, 'Creature — T', { power: `${p}`, toughness: `${tough}`, oracleText: text });
    const a = mk(t.bot, 'A', 3, 3);
    const b = mk(t.bot, 'B', 4, 4, 'Vigilance');
    mk(t.host, 'Wall', 0, 8);
    const go = () => attackChoices(t.state(), t.bot, newTurnMemo());
    expect(go()[0]).to.include({ target: t.host, lethal: false });
    expect(go()[0].attackers.map((c) => c.id)).to.have.members([a, b]);
    t.act(t.host, { type: 'life', player: t.host, delta: -37 }); // at 3: one blocked, the other kills
    expect(go()[0].lethal).to.equal(true);
    t.act(t.host, { type: 'life', player: t.host, delta: 37 });
    const big = mk(t.host, 'Big', 5, 1);
    t.act(t.host, { type: 'tap', cards: [big], tapped: true });
    t.act(t.host, { type: 'life', player: t.bot, delta: -36 });
    expect(go()[0].attackers.map((c) => c.id)).to.deep.equal([b]);
  });

  it('reads what happened to its cards from chat, but not questions or its own kills', () => {
    const cards = [{ id: 'a', name: 'Grizzly Bears (2/2)' }, { id: 'b', name: 'Serra Angel (4/4)' }];
    const f = (text: string) => cardFates(text, cards).map((x) => `${x.id}:${x.to}`);
    expect(f('Grizzly Bears dies, done')).to.deep.equal(['a:graveyard']);
    expect(f('I block and kill the angel')).to.deep.equal(['b:graveyard']);
    expect(f('your Angel is exiled')).to.deep.equal(['b:exile']);
    expect(f('bounce Serra Angel')).to.deep.equal(['b:hand']);
    expect(f('did your Angel die?')).to.deep.equal([]);
    expect(f("the bears don't die")).to.deep.equal([]);
    expect(f('Serra Angel kills my giant')).to.deep.equal([]);
    expect(f('done, I took 6')).to.deep.equal([]);
  });

  it('uses spare mana only on abilities it can carry out in full', () => {
    const t = botTable();
    botsTurn(t);
    put(t, t.bot, 'Tower', 'Artifact', { oracleText: '{T}: Draw a card.' });
    put(t, t.bot, 'Odd', 'Artifact', { oracleText: '{T}: Draw a card, then take an extra turn.' });
    put(t, t.bot, 'Rock', 'Artifact', { oracleText: '{T}: Add {C}.' });
    expect(spareAbilities(t.state(), t.bot, newTurnMemo()).map((a) => t.state().defs[a.card.defId].name)).to.deep.equal(['Tower']);
  });
});

describe('AI players: guided turns', () => {
  const run = async (t: ReturnType<typeof guidedTable>, provider: Provider | string, extra: Partial<DriverDeps> = {}) => {
    const { d, errors } = driverFor(t, null as never, { provider: () => provider, ...extra });
    d.start();
    await settle();
    d.stop();
    expect(t.state().turn.active).to.equal(t.host); // always finishes its turn
    return errors;
  };

  it('plays an obvious turn without asking the model anything', async () => {
    const t = guidedTable([def('forest', 'Forest', 'Basic Land — Forest'), beast('Seer', '{1}{G}', '2', '2', 'When this creature enters, draw a card.')], 1);
    const { p, asked } = guidedProvider(() => '{"pick":1}');
    expect(await run(t, p)).to.deep.equal([]);
    expect(asked).to.deep.equal([]);
    expect(t.names().sort()).to.deep.equal(['Forest', 'Forest', 'Seer']);
    expect(t.state().players[t.bot].zones.hand).to.have.length(1);
  });

  it('asks a short question when there is a choice, and plays the answer', async () => {
    const hand = [beast('Ox', '{2}{G}', '3', '3'), beast('Elk', '{2}{G}', '3', '2')];
    const t = guidedTable(hand, 3);
    const { p, asked } = guidedProvider(() => '{"pick": 2}');
    await run(t, p);
    expect(asked).to.have.length(1);
    expect(asked[0]).to.match(/1\. Ox 3\/3 — 3 mana\n2\. Elk 3\/2 — 3 mana/);
    expect(asked[0].length).to.be.lessThan(500);
    expect(t.names()).to.include('Elk').and.not.include('Ox');
  });

  it('makes the standard play when the answer is nonsense, the server is down, or there is no model', async () => {
    const hand = [beast('Ox', '{2}{G}', '3', '3'), beast('Elk', '{2}{G}', '3', '2')];
    const down = () => {
      throw new ProviderError("Couldn't reach it.");
    };
    for (const [provider, errors] of [
      [guidedProvider(() => 'I like turtles').p, 0],
      [guidedProvider(() => '{"pick": 9}').p, 0],
      [guidedProvider(down).p, 1],
      ['No model set up.', 1],
    ] as const) {
      const t = guidedTable(hand, 3);
      expect(await run(t, provider)).to.have.length(errors);
      expect(t.names()).to.include('Ox');
    }
  });

  it('pays for two spells without stranding a colour', async () => {
    const plains = def('plains', 'Plains', 'Basic Land — Plains');
    const forest = def('forest', 'Forest', 'Basic Land — Forest');
    const t = guidedTable([beast('Monk', '{1}{W}', '2', '1'), beast('Elf', '{1}{G}', '1', '1')], 0, { basics: [forest, plains, plains, plains] });
    await run(t, 'none');
    expect(t.names()).to.include.members(['Monk', 'Elf']);
  });

  it('holds removal with no target, and otherwise names one in chat', async () => {
    const swords = sorcery('Swords', '{G}', 'Exile target creature.', 'Instant');
    const t = guidedTable([swords], 1);
    await run(t, 'none');
    expect(t.state().players[t.bot].zones.hand).to.have.length(1);
    const t2 = guidedTable([swords], 1);
    put(t2, t2.host, 'Ogre', 'Creature — Ogre', { power: '4', toughness: '4' });
    await run(t2, 'none');
    expect(chats(t2).join()).to.match(/Swords on Alice's Ogre: Exile target creature\. Alice, please do that/);
    // the model may say no
    const t3 = guidedTable([swords], 1);
    put(t3, t3.host, 'Ogre', 'Creature — Ogre', { power: '4', toughness: '4' });
    await run(t3, guidedProvider(() => '{"pick":2}').p);
    expect(t3.state().players[t3.bot].zones.hand).to.have.length(1);
  });

  it('hands text it cannot read to the model, with few tools, and says so if nothing came of it', async () => {
    const loot = sorcery('Looting', '{G}', 'Draw two cards, then shuffle your hand into your library.');
    const t = guidedTable([loot], 1);
    const { p } = guidedProvider((prompt, _o, n) => {
      expect(prompt).to.include('Draw two cards, then shuffle your hand into your library.');
      return n === 1 ? call('draw', { because: 'Looting', count: 2 }) : call('done');
    });
    const steps: string[] = [];
    await run(t, p, { trace: (_b, l) => steps.push(l) });
    expect(steps.join('\n')).to.match(/draw\(.*You drew: .*;/);
    const t2 = guidedTable([loot], 1);
    await run(t2, 'none');
    expect(chats(t2).join()).to.match(/Looting: "Draw two cards.*If I should have, the host can/);
  });

  it('wipes the board when behind, moving its own creatures too', async () => {
    const t = guidedTable([sorcery('Wrath', '{G}', 'Destroy all creatures.')], 1);
    const pet = put(t, t.bot, 'Pet', 'Creature — Cat', { power: '1', toughness: '1' });
    put(t, t.host, 'Titan', 'Creature — Giant', { power: '6', toughness: '6' });
    await run(t, 'none');
    expect(t.state().cards[pet]?.zone).to.not.equal('battlefield');
    expect(chats(t).join()).to.match(/Everyone, please move yours/);
  });

  it('puts loyalty on a planeswalker and uses one ability a turn', async () => {
    const pw = def('garruk', 'Garruk', 'Legendary Planeswalker — Garruk', {
      faces: [{ name: 'Garruk', typeLine: 'Legendary Planeswalker — Garruk', manaCost: '{G}', loyalty: '3', oracleText: '+1: Draw a card.\n−2: You gain 5 life.\n−7: You win.' }],
    });
    const t = guidedTable([pw], 1);
    const { p, asked } = guidedProvider(() => '{"pick":1}');
    await run(t, p);
    expect(asked[0]).to.match(/1\. \+1: Draw a card\.\n2\. -2: You gain 5 life/).and.not.include('You win');
    expect(asked).to.have.length(1);
    expect(t.mine().find((c) => c.defId === 'garruk')!.counters.loyalty).to.equal(4);
  });

  it('moves attackers the defender says died', async () => {
    const t = guidedTable([], 0);
    const bear = put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    let said = false;
    await run(t, 'none', {
      sleep: async (ms) => {
        if (ms !== LIMITS.combatPollMs || said) return;
        said = true;
        t.act(t.host, { type: 'chat', text: 'I block, Bear dies. done' });
      },
    });
    expect(said).to.equal(true);
    expect(t.state().cards[bear]?.zone).to.not.equal('battlefield');
  });

  it('offers a choice of who to attack when there are several opponents', () => {
    const t = botTable({ start: false });
    t.engine.apply(t.host, { type: 'addBot', name: 'Tom', via: 'x' });
    const tom = t.state().order[2];
    t.engine.apply(tom, { type: 'setDeck', deck: deck('t', 'Tom Bears') });
    t.engine.apply(t.host, { type: 'start' });
    for (const id of t.state().order) t.engine.apply(id, { type: 'keep' });
    botsTurn(t);
    put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    t.act(t.host, { type: 'life', player: tom, delta: -10 });
    expect(attackChoices(t.state(), t.bot, newTurnMemo()).map((x) => x.target)).to.deep.equal([tom, t.host]); // lowest life first
  });

  it("doesn't ask who to attack when there is only one opponent", async () => {
    const t = guidedTable([], 0);
    put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    const { p, asked } = guidedProvider(() => '{"pick":1}');
    await run(t, p);
    expect(asked).to.deep.equal([]);
    expect(chats(t).join()).to.match(/I attack Alice with Bear/);
  });
});

describe('AI players: its own half of an effect', () => {
  it('loses life as well as drawing, and leaves other people\'s draws alone', () => {
    const calls = (l: string) => callsFor(l, 'B1').map((c) => `${c.name} ${c.input.count ?? c.input.amount}`);
    expect(calls('You draw two cards and lose 2 life.')).to.deep.equal(['draw 2', 'change_life -2']);
    expect(calls('Target player draws two cards and loses 2 life.')).to.deep.equal(['draw 2', 'change_life -2']);
    expect(calls('Destroy target creature. Its controller draws a card.')).to.deep.equal([]);
    expect(calls('Target opponent draws a card.')).to.deep.equal([]);
    const own = (l: string, foes = 1) => ownHalf(l, 'B1', foes).map((c) => c.input.amount ?? c.input.count);
    expect(own('Each opponent loses 2 life and you gain 2 life.')).to.deep.equal([2]);
    expect(own('Each opponent loses 5 life. You gain life equal to the life lost this way.', 3)).to.deep.equal([15]);
    expect(own('Exile target permanent. You lose 3 life.')).to.deep.equal([-3]);
    expect(own('Each player loses 1 life.')).to.deep.equal([-1]);
    expect(own('Exile target creature. Its controller gains life equal to its power.')).to.deep.equal([]);
    expect(own('Each opponent loses X life and you gain X life.')).to.deep.equal([]);
  });

  it('draws and pays for Night\'s Whisper, but not when that would kill it', async () => {
    const whisper = sorcery('Whisper', '{G}', 'You draw two cards and lose 2 life.');
    const forest = def('forest', 'Forest', 'Basic Land — Forest');
    const t = guidedTable([forest, whisper], 0); // its land drop is used, so what it draws stays in hand
    const life = t.state().players[t.bot].life;
    await guidedRun(t);
    expect(t.state().players[t.bot].life).to.equal(life - 2);
    expect(t.state().players[t.bot].zones.hand).to.have.length(2);
    expect(chats(t)).to.deep.equal([]);
    const low = guidedTable([forest, whisper], 0);
    low.act(low.host, { type: 'life', player: low.bot, delta: 2 - life });
    await guidedRun(low);
    expect(low.state().players[low.bot].life).to.equal(2);
  });

  it('gains its half of a drain', async () => {
    const t = guidedTable([sorcery('Drain', '{G}', 'Target player loses 2 life and you gain 2 life.')], 1);
    const life = t.state().players[t.bot].life;
    await guidedRun(t);
    expect(t.state().players[t.bot].life).to.equal(life + 2);
    expect(chats(t).join()).to.match(/Drain on Alice: .* Alice, please do that/);
  });
});

describe('AI players: choosing modes', () => {
  const charm = 'Choose one —\n• Destroy target creature.\n• Draw two cards.\n• Creatures you control get +1/+1 until end of turn.';

  it('reads the options and how many it may take', () => {
    expect(modesOf(charm, 'Choose one —')).to.deep.equal({ pick: 1, modes: ['Destroy target creature.', 'Draw two cards.', 'Creatures you control get +1/+1 until end of turn.'] });
    expect(modesOf('Choose one or both —\n• A.\n• B.', 'Choose one or both —')!.pick).to.equal(2);
    expect(modesOf('Escalate {1}\nChoose one or more —\n• A.\n• B.', 'Choose one or more —')!.pick).to.equal(1);
    expect(modesOf('Choose one. If you control a commander as you cast this spell, you may choose both instead.\n• Beacon — Draw a card.\n• B.', 'Choose one. If you control a commander as you cast this spell, you may choose both instead.')).to.deep.equal({ pick: 1, modes: ['Draw a card.', 'B.'] });
    expect(modesOf('Choose two target creatures. Tap them.', 'Choose two target creatures. Tap them.')).to.equal(null);
  });

  it('offers only options worth taking, best first', () => {
    const t = botTable();
    const { modes } = modesOf(charm, 'Choose one —')!;
    const good = () => goodModes(t.state(), t.bot, modes).map((m) => m.at);
    expect(good()).to.deep.equal([1]); // nothing to destroy, and it doesn't pump
    put(t, t.host, 'Dragon', 'Creature — Dragon', { power: '6', toughness: '6' });
    expect(good()).to.deep.equal([0, 1]);
  });

  it('carries out the one it chose and no other', async () => {
    const t = guidedTable([sorcery('Charm', '{G}', charm, 'Instant')], 1);
    const dragon = put(t, t.host, 'Dragon', 'Creature — Dragon', { power: '6', toughness: '6' });
    const { p, asked } = guidedProvider(() => '{"pick":1}');
    await guidedRun(t, p);
    expect(asked).to.have.length(1);
    expect(asked[0]).to.match(/1\. Destroy target creature\. \(on Alice's Dragon 6\/6\)\n2\. Draw two cards\./);
    expect(chats(t).join('\n')).to.match(/I choose "Destroy target creature\."/).and.match(/Charm on Alice's Dragon/);
    expect(t.state().players[t.bot].zones.hand).to.deep.equal([]); // drew nothing
    expect(t.state().cards[dragon].zone).to.equal('battlefield'); // Alice moves it
  });

  it('chooses for a creature that enters, too', async () => {
    const t = guidedTable([def('forest', 'Forest', 'Basic Land — Forest'), beast('Envoy', '{G}', '1', '1', 'When this creature enters, choose one —\n• You gain 3 life.\n• Draw a card.')], 0);
    const life = t.state().players[t.bot].life;
    await guidedRun(t);
    expect(t.state().players[t.bot].zones.hand).to.have.length(1);
    expect(t.state().players[t.bot].life).to.equal(life);
  });

  it('spares its small creatures from "all creatures with power 4 or greater"', () => {
    const t = botTable();
    const small = put(t, t.bot, 'Cub', 'Creature — Bear', { power: '1', toughness: '1' });
    const big = put(t, t.bot, 'Giant', 'Creature — Giant', { power: '5', toughness: '5' });
    const solid = put(t, t.bot, 'Statue', 'Creature — Golem', { power: '5', toughness: '5', oracleText: 'Indestructible' });
    const ids = (l: string) => wiped(t.state(), t.bot, l).map((c) => c.id);
    expect(ids('Destroy all creatures with power 4 or greater.')).to.deep.equal([big]);
    expect(ids('Destroy all creatures.')).to.deep.equal([small, big]);
    expect(ids('Exile all creatures.')).to.deep.equal([small, big, solid]);
    expect(ids('Destroy all artifacts.')).to.deep.equal([]);
    expect(lineRoute('Destroy all creatures that were dealt damage this turn.')).to.equal('announce');
  });
});

describe('AI players: commander tax', () => {
  const boss = def('boss', 'Boss', 'Legendary Creature — Bear', { faces: [{ name: 'Boss', typeLine: 'Legendary Creature — Bear', manaCost: '{1}{G}', power: '2', toughness: '2' }] });
  const inCommand = (lands: number, tax: number) => {
    const t = guidedTable([boss], lands);
    t.engine.apply(t.bot, { type: 'move', cards: [...t.state().players[t.bot].zones.hand], to: { zone: 'command' } });
    if (tax) t.engine.apply(t.bot, { type: 'playerCounter', player: t.bot, kind: 'tax', delta: tax });
    return t;
  };

  it('pays {2} more for each earlier cast, and counts this one', async () => {
    const t = inCommand(4, 1);
    await guidedRun(t);
    expect(t.names()).to.include('Boss');
    expect(t.mine().filter((c) => c.tapped)).to.have.length(4);
    expect(t.state().players[t.bot].counters.tax).to.equal(2);
  });

  it("waits when it can't afford the tax, and says so to a model that tries", async () => {
    const t = inCommand(3, 1);
    expect(await runTool({ name: 'play_card', input: { card: 'Boss' } }, ctxFor(t))).to.match(/Refused: not enough mana.*\{1\}\{G\} \+ \{2\} commander tax/);
    expect(optionsText(t.state(), t.bot, newBook(), newTurnMemo())).to.not.include('Boss');
    await guidedRun(t);
    expect(t.names()).to.not.include('Boss');
  });
});

describe('AI players: when creatures die', () => {
  const artist = { power: '0', toughness: '1', oracleText: 'Whenever this creature or another creature dies, target player loses 1 life and you gain 1 life.' };
  const face = (name: string, l: string) => deathTrigger({ name, typeLine: 'Creature', oracleText: l }, l);

  it('reads who must die, and leaves conditions it cannot check', () => {
    expect(face('Elenda, the Dusk Rose', 'Whenever another creature dies, put a +1/+1 counter on Elenda.')!.effect).to.equal('put a +1/+1 counter on this creature.');
    expect(face('Kokusho, the Evening Star', 'When Kokusho dies, each opponent loses 5 life.')!.dying[0].self).to.equal(true);
    expect(face('Afterlifer', 'Afterlife 2')!.effect).to.match(/^Create 2 1\/1/);
    expect(face('X', 'Whenever one or more creatures you control die, draw a card. This ability triggers only once each turn.')).to.deep.include({ together: true, once: true, effect: 'draw a card.' });
    for (const l of ['Whenever equipped creature dies, draw a card.', 'Whenever a creature with power 4 or greater dies, draw a card.', 'Whenever this creature attacks, draw a card.', 'Creatures that would die are exiled instead.']) expect(face('X', l), l).to.equal(null);
  });

  it('matches the dead to the text', () => {
    const t = botTable();
    const texts: Record<string, string> = {
      any: 'Whenever a creature dies, draw a card.',
      mine: 'Whenever a creature you control dies, draw a card.',
      other: 'Whenever another creature you control dies, draw a card.',
      theirs: 'Whenever a creature an opponent controls dies, draw a card.',
      notGoat: 'Whenever another non-Goat creature you control dies, draw a card.',
      elf: 'Whenever another Elf you control dies, draw a card.',
      planes: 'Whenever another creature or planeswalker you control dies, draw a card.',
    };
    for (const [n, oracleText] of Object.entries(texts)) put(t, t.bot, n, 'Enchantment', { oracleText });
    const goat = put(t, t.bot, 'Billy', 'Creature — Goat', { power: '1', toughness: '1' });
    const elf = put(t, t.host, 'Legolas', 'Creature — Elf', { power: '1', toughness: '1' });
    const s = t.state();
    const set = (...ids: string[]) => deathTriggers(s, t.bot, ids.map((id) => s.cards[id]), 1).map((x) => `${x.name}${x.times}`).sort();
    expect(set(goat)).to.deep.equal(['any1', 'mine1', 'other1', 'planes1']);
    expect(set(elf)).to.deep.equal(['any1', 'theirs1']);
    expect(set(goat, elf)).to.include('any2');
  });

  const watch = async (t: ReturnType<typeof botTable>, extra: Partial<DriverDeps> = {}) => {
    while (t.state().turn.active !== t.host) t.engine.apply(t.bot, { type: 'passTurn' });
    const { d } = driverFor(t, null as never, { provider: () => 'none', ...extra });
    d.start();
    await settle();
    return d;
  };

  it("carries them out on someone else's turn, once for several deaths", async () => {
    const t = botTable();
    put(t, t.bot, 'Artist', 'Creature — Vampire', artist);
    const dead = [1, 2].map((n) => put(t, t.host, `Rat${n}`, 'Creature — Rat', { power: '1', toughness: '1' }));
    const d = await watch(t);
    const life = t.state().players[t.bot].life;
    t.act(t.host, { type: 'move', cards: dead, to: { zone: 'graveyard' } });
    await settle();
    expect(t.state().players[t.bot].life).to.equal(life + 2);
    expect(chats(t)).to.deep.equal(['Artist (2 times) on Alice: target player loses 1 life and you gain 1 life. Alice, please do that.']);
    // and it can be taken back as a play of its own
    expect(d.lastPlay()).to.deep.equal({ bot: t.bot, what: "Artist's ability" });
    d.takeBack();
    await settle();
    expect(t.state().players[t.bot].life).to.equal(life);
    d.stop();
  });

  it('knows a dead token from one that was exiled, and a bounce from a death', async () => {
    const t = botTable();
    put(t, t.bot, 'Artist', 'Creature — Vampire', artist);
    const token = def('tok', 'Goblin', 'Token Creature — Goblin', { isToken: true, faces: [{ name: 'Goblin', typeLine: 'Token Creature — Goblin', power: '1', toughness: '1' }] });
    t.engine.apply(t.host, { type: 'createToken', def: token, controller: t.host, count: 2 });
    const [a, b] = t.state().battlefield.filter((id) => t.state().cards[id].isToken);
    const rat = put(t, t.host, 'Rat', 'Creature — Rat', { power: '1', toughness: '1' });
    const d = await watch(t);
    const life = t.state().players[t.bot].life;
    t.act(t.host, { type: 'move', cards: [a], to: { zone: 'exile' } });
    t.act(t.host, { type: 'move', cards: [rat], to: { zone: 'hand' } });
    await settle();
    expect(t.state().players[t.bot].life).to.equal(life);
    t.act(t.host, { type: 'move', cards: [b], to: { zone: 'graveyard' } });
    await settle();
    expect(t.state().players[t.bot].life).to.equal(life + 1);
    d.stop();
  });

  it('drops a trigger when the death is undone before it acts', async () => {
    const t = botTable();
    put(t, t.bot, 'Artist', 'Creature — Vampire', artist);
    const rat = put(t, t.host, 'Rat', 'Creature — Rat', { power: '1', toughness: '1' });
    let paused = false;
    const d = await watch(t, { paused: () => paused });
    const life = t.state().players[t.bot].life;
    paused = true;
    t.act(t.host, { type: 'move', cards: [rat], to: { zone: 'graveyard' } });
    t.act(t.host, { type: 'undo' });
    paused = false;
    d.poke();
    await settle();
    expect(t.state().cards[rat].zone).to.equal('battlefield');
    expect(t.state().players[t.bot].life).to.equal(life);
    d.stop();
  });

  it('passes the turn when it loses on its own turn', async () => {
    const t = botTable({ start: false });
    t.engine.apply(t.host, { type: 'addBot', name: 'Tom', via: 'x' });
    const tom = t.state().order[2];
    t.engine.apply(tom, { type: 'setDeck', deck: deck('t', 'Tom Bears') });
    t.engine.apply(t.host, { type: 'start' });
    for (const id of t.state().order) t.engine.apply(id, { type: 'keep' });
    put(t, t.bot, 'Arena', 'Enchantment', { oracleText: 'At the beginning of your upkeep, you draw a card and lose 1 life.' });
    t.engine.apply(t.bot, { type: 'life', player: t.bot, delta: 1 - t.state().players[t.bot].life });
    while (t.state().turn.active !== t.bot) t.engine.apply(t.host, { type: 'passTurn' });
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    await settle();
    d.stop();
    expect(t.state().players[t.bot].life).to.equal(0);
    expect(t.state().turn.active).to.equal(t.host); // Tom, next in line, has played his turn too
  });

  it('triggers for its own creature lost in a fight', async () => {
    const t = botTable();
    put(t, t.bot, 'Traveler', 'Creature — Human', { power: '1', toughness: '1', oracleText: 'When this creature dies, draw a card.' });
    const ogre = put(t, t.host, 'Ogre', 'Creature — Ogre', { power: '1', toughness: '1' });
    const d = await watch(t);
    const hand = t.state().players[t.bot].zones.hand.length;
    t.act(t.host, { type: 'attack', cards: [ogre], player: t.bot });
    await settle();
    expect(t.state().battlefield.map((id) => t.state().defs[t.state().cards[id].defId].name)).to.not.include('Traveler');
    expect(t.state().players[t.bot].zones.hand).to.have.length(hand + 1);
    d.stop();
  });
});

describe('AI players: which cards a text means', () => {
  const thing = (name: string, typeLine: string, manaCost: string, pt = '2/2', text = '', cmc = 2) =>
    thingDef(def(name, name, typeLine, { cmc, faces: [{ name, typeLine, manaCost, oracleText: text, power: pt.split('/')[0], toughness: pt.split('/')[1] }] }));
  const angel = thing('Angel', 'Creature — Angel', '{3}{W}', '4/4', 'Flying', 4);
  const golem = thing('Golem', 'Artifact Creature — Golem', '{5}', '5/5', '', 5);
  const shrine = thing('Shrine', 'Enchantment', '{1}{B}', '0/0');
  const which = (text: string) => [angel, golem, shrine].filter(readFilter(text)!.test).map((x) => x.name);

  it('reads types, colours, numbers and keywords', () => {
    expect(which('nonartifact creature')).to.deep.equal(['Angel']);
    expect(which('nonblack creature with power 5 or greater')).to.deep.equal(['Golem']);
    expect(which('artifact or enchantment')).to.deep.equal(['Golem', 'Shrine']);
    expect(which('nonland permanent with mana value 4 or less')).to.deep.equal(['Angel', 'Shrine']);
    expect(which('artifact, enchantment, or creature with flying')).to.deep.equal(['Angel', 'Golem', 'Shrine']);
    expect(readFilter('creatures you control.')).to.include({ whose: 'mine', clear: true, rest: '.' });
    expect(readFilter('other creatures')).to.include({ other: true });
  });

  it('admits what it cannot read', () => {
    for (const text of ['creature with greater power', "creatures that aren't of the chosen type", 'permanent chosen this way', 'creature dealt damage this turn']) expect(readFilter(text)?.clear, text).to.equal(false);
    expect(readCondition('you control seven or more lands with different names')).to.equal(null);
    expect(readCondition('it was kicked')).to.equal(null);
  });

  it('checks conditions against the table', () => {
    const t = guidedTable([], 2);
    const holds = (text: string) => readCondition(text)!(t.state(), t.bot);
    expect(holds('you control two or more basic lands')).to.equal(true);
    expect(holds('you control three or more lands')).to.equal(false);
    expect(holds('you control a Forest')).to.equal(true);
    expect(holds('you control no creatures')).to.equal(true);
    expect(holds('an opponent controls a creature')).to.equal(false);
    expect(holds('you have 40 or more life')).to.equal(true);
  });

  it('reads searches with their counts and places', () => {
    const read = (l: string) => {
      const x = searchOf(l);
      return x && [x.count, x.find, x.to, x.then];
    };
    expect(read('Search your library for a card, put that card into your hand, then shuffle.')).to.deep.equal([1, 'card', 'hand', undefined]);
    expect(read('Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.')).to.deep.equal([2, 'basic land', 'battlefield_tapped', 'hand']);
    expect(read('Search your library for an instant or sorcery card, reveal it, then shuffle and put that card on top.')).to.deep.equal([1, 'instant or sorcery', 'top', undefined]);
    expect(read('Search your library for a card with the same name as that creature, put it into your hand, then shuffle.')).to.equal(null);
  });
});

describe('AI players: lands and mana', () => {
  const land = (name: string, oracleText: string, typeLine = 'Land') => def(name.replace(/\W/g, ''), name, typeLine, { faces: [{ name, typeLine, oracleText }] });

  it('brings a land in tapped only when it should be', () => {
    const t = guidedTable([], 2);
    const how = (text: string) => comesIn(t.state(), t.bot, land('L', text));
    expect(how('This land enters tapped unless you control two or more basic lands.').tapped).to.equal(false);
    expect(how('This land enters tapped unless you control two or fewer other lands.').tapped).to.equal(false);
    expect(how('This land enters tapped unless you control a Swamp.').tapped).to.equal(true);
    expect(how("As this land enters, you may pay 2 life. If you don't, it enters tapped.")).to.include({ tapped: false, life: 2 });
    expect(how("As this land enters, you may reveal a Swamp card from your hand. If you don't, this land enters tapped.").tapped).to.equal(true);
    expect(how('This land enters tapped unless the moon is full.').tapped).to.equal(true);
    expect(entryOf(land('L', 'This land enters tapped with two charge counters on it.')).counters).to.deep.equal([{ kind: 'charge', n: 2 }]);
    t.act(t.host, { type: 'life', player: t.bot, delta: -30 });
    expect(how("As this land enters, you may pay 2 life. If you don't, it enters tapped.")).to.include({ tapped: true, life: 0 });
  });

  it('does what a land says when it enters, and returns another land rather than the new one', async () => {
    const t = guidedTable([land('Chamber', "This land enters tapped.\nWhen this land enters, return a land you control to its owner's hand.\n{T}: Add {G}{U}.")], 2);
    await guidedRun(t);
    expect(t.names().sort()).to.deep.equal(['Chamber', 'Forest']);
    expect(giveUp(t.state(), t.bot, readFilter('land you control')!, t.mine().find((c) => t.state().defs[c.defId].name === 'Chamber')!.id)[0].defId).to.equal('forest');
  });

  it('cracks a fetch land for what it needs, paying life', async () => {
    const plains = def('plains', 'Plains', 'Basic Land — Plains');
    const t = guidedTable([land('Heath', '{T}, Pay 1 life, Sacrifice this land: Search your library for a Forest or Plains card, put it onto the battlefield, then shuffle.'), beast('Knight', '{1}{W}', '2', '2'), plains], 1);
    t.engine.apply(t.bot, { type: 'move', cards: t.state().players[t.bot].zones.hand.filter((id) => t.state().cards[id].defId === 'plains'), to: { zone: 'library' } });
    await guidedRun(t);
    expect(t.names().sort()).to.deep.equal(['Forest', 'Knight', 'Plains']);
    expect(t.state().players[t.bot].life).to.equal(39);
  });

  it('pays with Signets and Treasures, the Treasures last', () => {
    expect(manaAbility('{1}, {T}: Add {U}{B}.')).to.deep.equal({ colors: ['U', 'B'], amount: 1, fed: true });
    expect(manaAbility('{T}, Sacrifice this token: Add one mana of any color.')).to.include({ amount: 1, once: true });
    const forest = { id: 'f', colors: ['G'], amount: 1 };
    const signet = { id: 's', colors: ['U', 'B'], amount: 1, fed: true };
    const treasure = { id: 't', colors: ['W', 'U', 'B', 'R', 'G'], amount: 1, once: true };
    expect(payWith(parseCost('{U}'), [forest, signet])!.sort()).to.deep.equal(['f', 's']); // the Signet needs feeding
    expect(payWith(parseCost('{U}'), [signet])).to.equal(null);
    expect(payWith(parseCost('{1}'), [treasure, forest])).to.deep.equal(['f']);
    expect(payWith(parseCost('{1}{G}'), [treasure, forest])!.sort()).to.deep.equal(['f', 't']);
  });

  it('spends "only to cast creature spells" mana on creatures alone', async () => {
    const ziggurat = land('Ziggurat', '{T}: Add one mana of any color. Spend this mana only to cast a creature spell.');
    const cavern = land('Cavern', '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type.');
    const spell = sorcery('Study', '{U}', 'Draw a card.');
    const t = guidedTable([spell], 0, { basics: [ziggurat] });
    await guidedRun(t);
    expect(t.state().players[t.bot].zones.hand).to.have.length(1);
    const t2 = guidedTable([beast('Cub', '{U}', '1', '1')], 0, { basics: [ziggurat] });
    await guidedRun(t2);
    expect(t2.names()).to.include('Cub');
    const t3 = guidedTable([], 0, { basics: [cavern] });
    expect(usable(manaSources(t3.state(), t3.bot), spell)[0].colors).to.deep.equal(['C']);
  });

  it('takes the damage from painlands, but not for colourless mana', async () => {
    const forge = land('Forge', '{T}: Add {C}.\n{T}: Add {R} or {W}. This land deals 1 damage to you.');
    const t = guidedTable([beast('Knight', '{1}{W}', '2', '2')], 0, { basics: [forge, def('forest', 'Forest', 'Basic Land — Forest')] });
    const sources = manaSources(t.state(), t.bot);
    const lose = (cost: string) => painWith(parseCost(cost), sources, payWith(parseCost(cost), sources)!);
    expect(lose('{1}{W}')).to.equal(1);
    expect(lose('{2}')).to.equal(0);
    await guidedRun(t);
    expect(t.names()).to.include('Knight');
    expect(t.state().players[t.bot].life).to.equal(39);
    t.act(t.host, { type: 'life', player: t.bot, delta: -36 });
    expect(manaSources(t.state(), t.bot).some((x) => x.colors.includes('W'))).to.equal(false); // too low to risk it
  });
});

describe('AI players: costs, targets and wipes', () => {
  it('pays an additional cost with what it needs least, or does not cast', async () => {
    const reunion = sorcery('Reunion', '{G}', 'As an additional cost to cast this spell, sacrifice a creature.\nDraw three cards.');
    expect(extraCost(reunion)).to.have.length(1);
    expect(extraCost(sorcery('Odd', '{G}', 'As an additional cost to cast this spell, behold a Dragon.\nDraw three cards.'))).to.equal(null);
    const t = guidedTable([reunion], 1);
    await guidedRun(t);
    expect(t.state().players[t.bot].zones.hand).to.have.length(1); // no creature
    const t2 = guidedTable([reunion], 1);
    put(t2, t2.bot, 'Dragon', 'Creature — Dragon', { power: '6', toughness: '6' });
    put(t2, t2.bot, 'Rat', 'Creature — Rat', { power: '1', toughness: '1' });
    await guidedRun(t2);
    expect(t2.names()).to.include('Dragon').and.not.include('Rat');
    // three cards, and the Forest among them is played
    expect(t2.state().players[t2.bot].zones.hand.length + t2.names().filter((n) => n === 'Forest').length).to.equal(4);
  });

  it('takes an option only when it is worth its price', async () => {
    expect(optionOf('You may sacrifice a creature. If you do, draw two cards.')).to.deep.include({ then: 'Draw two cards.' });
    expect(optionOf('You may pay {2}. If you do, draw a card.')).to.equal(null);
    const altar = sorcery('Altar', '{G}', 'You may sacrifice a creature. If you do, draw a card.');
    for (const [name, pt, left] of [['Rat', '1', false], ['Dragon', '6', true]] as const) {
      const t = guidedTable([altar], 1);
      put(t, t.bot, name, 'Creature — Thing', { power: pt, toughness: pt });
      await guidedRun(t);
      expect(t.names().includes(name), name).to.equal(left);
    }
  });

  it('names every target, its own included, and only legal ones', async () => {
    expect(aimsOf('Target creature you control fights target creature you don\'t control.').map((a) => a.mine)).to.deep.equal([true, false]);
    expect(aimsOf('Put a hexproof counter on target creature.')[0].mine).to.equal(true);
    expect(aimsOf('Exile up to one other target creature you control.')[0].filter.other).to.equal(true);
    expect(aimsOf('Target creature phases out until this enchantment leaves the battlefield.')[0].mine).to.equal(false);
    expect(aimsOf('Exile target artifact. If this spell was kicked, exile target nonland permanent instead.')).to.have.length(1);
    expect(aimsOf('Prevent the next 2 damage that would be dealt to target legendary creature this turn.')[0].mine).to.equal(true);
    const t = guidedTable([sorcery('Brawl', '{G}', "Target creature you control fights target creature you don't control.")], 1);
    put(t, t.bot, 'Bear', 'Creature — Bear', { power: '5', toughness: '5' });
    put(t, t.host, 'Giant', 'Creature — Giant', { power: '8', toughness: '8' });
    put(t, t.host, 'Ogre', 'Creature — Ogre', { power: '4', toughness: '4' });
    await guidedRun(t);
    expect(chats(t).join()).to.match(/Brawl on my Bear and Alice's Ogre: /); // the Giant would survive
  });

  it('aims help at its own creatures, and two modes at two things', async () => {
    for (const text of ['Double the power of target creature until end of turn.', 'Choose any number of target creatures. Each of those creatures gains persist until end of turn.', 'Target permanent becomes an artifact in addition to its other types until end of turn.']) expect(aimsOf(text)[0].mine, text).to.equal(true);
    expect(lineRoute('Put X +1/+1 counters on another target creature you control, where X is its power.')).to.equal('model');
    const t = guidedTable([sorcery('Casualties', '{G}', 'Choose one or more —\n• Destroy target artifact.\n• Destroy target creature.')], 1);
    put(t, t.host, 'Colossus', 'Artifact Creature — Golem', { power: '9', toughness: '9' });
    put(t, t.host, 'Ogre', 'Creature — Ogre', { power: '5', toughness: '5' });
    await guidedRun(t);
    expect(chats(t).join()).to.match(/on Alice's Colossus: .*on Alice's Ogre: /);
  });

  it('takes its own part in each player\'s step', () => {
    expect(callsFor("At the beginning of each player's draw step, that player draws two additional cards.", 'B1')).to.deep.equal([{ name: 'draw', input: { because: 'B1', count: 2 } }]);
    expect(fullyCovered("At the beginning of each player's draw step, that player draws an additional card.")).to.equal(true);
  });

  it('keeps a helpful Aura for itself', () => {
    const aura = (text: string) => roleOf(sorcery('A', '{G}', `Enchant creature\n${text}`, 'Enchantment — Aura'));
    expect(aura("Enchanted creature gets +1/+0 and can't be blocked.")).to.equal('develop');
    expect(aura("Enchanted creature can't attack or block.")).to.equal('removal');
  });

  it('wipes by damage and -X/-X too, and holds what it cannot read', () => {
    const t = guidedTable([], 0);
    put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    put(t, t.bot, 'Giant', 'Creature — Giant', { power: '8', toughness: '8' });
    const gone = (line: string) => wiped(t.state(), t.bot, line).map((c) => t.state().defs[c.defId].name);
    expect(gone('Blast deals 3 damage to each creature.')).to.deep.equal(['Bear']);
    expect(gone('All creatures get -8/-8 until end of turn.')).to.deep.equal(['Bear', 'Giant']);
    expect(wipeOf('Destroy each permanent chosen this way.')).to.equal(null);
    for (const text of ["Destroy all creatures that aren't enchanted.", 'Each player chooses a creature they control, then sacrifices the rest.', 'Copy target instant or sorcery spell.']) expect(roleOf(sorcery('S', '{G}', text)), text).to.equal('hold');
  });

  it('takes its own share of what happens to each player', () => {
    const own = (l: string) => ownHalf(l, 'B1').map((c) => [c.name, c.input.count ?? c.input.amount]);
    expect(own('Each player discards their hand, then draws seven cards.')).to.deep.equal([['discard', 99], ['draw', 7]]);
    expect(own('Flame Rift deals 4 damage to each player.')).to.deep.equal([['change_life', -4]]);
    expect(own("Destroy target creature. Its controller creates a 3/3 green Ape creature token.")).to.deep.equal([]);
    expect(own('Choose two target creature cards in your graveyard. Sacrifice a creature. If you do, return the chosen cards to the battlefield tapped.')).to.deep.equal([]);
    expect(own('Target player creates a 1/1 green Squirrel creature token.')).to.deep.equal([['create_token', 1]]);
    expect(own('Draw a card if they attacked you. Otherwise, create three 1/1 white Human creature tokens.')).to.deep.equal([]);
  });

  it('names tokens, and never makes one for "a token that\'s a copy"', async () => {
    const made = (l: string) => callsFor(l, 'B1').map((c) => c.input.name);
    expect(made('Create a colorless artifact token named Munitions with "When this token leaves the battlefield, it deals 2 damage to any target."')).to.deep.equal(['Munitions']);
    expect(made('Create a 1/1 white Spirit creature token with flying.')).to.deep.equal(['Spirit 1/1']);
    expect(made("Create a token that's a copy of target creature you control.")).to.deep.equal([]);
    const t = guidedTable([sorcery('Twins', '{G}', "Create a token that's a copy of target creature you control.")], 1);
    put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    await guidedRun(t);
    expect(t.names().filter((n) => n === 'Bear')).to.have.length(2);
  });
});

describe('AI players: when cards arrive, are cast or attack', () => {
  const elf = (name: string, text: string) => def(name, name, 'Creature — Elf', { faces: [{ name, typeLine: 'Creature — Elf', manaCost: '{G}', oracleText: text, power: '1', toughness: '1' }] });
  const face = elf('Warden', '').faces[0];

  it('reads who has to come in or be cast, and leaves conditions it cannot check', () => {
    expect(enterTrigger(face, 'Whenever another creature you control enters, you gain 1 life.')).to.deep.include({ effect: 'you gain 1 life.', together: false });
    expect(enterTrigger(face, 'Landfall — Whenever a land you control enters, draw a card.')?.effect).to.equal('draw a card.');
    expect(enterTrigger(face, 'Whenever one or more creatures you control enter, draw a card. This ability triggers only once each turn.')).to.include({ together: true, once: true, effect: 'draw a card.' });
    expect(enterTrigger(face, 'Whenever a creature with greater power enters, draw a card.')).to.equal(null);
    expect(castTrigger(face, 'Whenever you cast a noncreature spell, draw a card.')?.filter.test(thingDef(elf('E', '')))).to.equal(false);
    expect(castTrigger(face, "Whenever a player casts a noncreature spell, each of that player's opponents may draw a card.")).to.equal(null);
    expect(castTrigger(face, 'When this creature enters and whenever you cast an Elf spell, draw a card.')?.effect).to.equal('draw a card.');
    expect(attackEffect(face, 'Whenever Warden enters or attacks, draw a card.')).to.deep.equal({ effect: 'draw a card.', you: false });
    expect(deathTrigger(face, 'Whenever another creature dies, or a creature card leaves your graveyard, you gain 1 life.')).to.equal(null);
  });

  it('gains life for each arrival, landfall included, and draws for casting', async () => {
    const t = guidedTable([def('forest', 'Forest', 'Basic Land — Forest'), elf('Runt', ''), elf('Scout', '')], 1);
    put(t, t.bot, 'Warden', 'Creature — Elf', { oracleText: 'Whenever another creature you control enters, you gain 1 life.\nDefender' });
    put(t, t.bot, 'Fields', 'Enchantment', { oracleText: 'Landfall — Whenever a land you control enters, you gain 5 life.' });
    put(t, t.bot, 'Study', 'Enchantment', { oracleText: 'Whenever you cast an Elf spell, draw a card.' });
    put(t, t.host, 'Theirs', 'Enchantment', { oracleText: 'Whenever a creature enters, you gain 9 life.' });
    await guidedRun(t);
    expect(t.names()).to.include.members(['Runt', 'Scout']);
    expect(t.state().players[t.bot].life).to.equal(47);
    expect(t.state().players[t.bot].zones.hand).to.have.length(2);
  });

  it('stops two cards that set each other off without end', async () => {
    const t = guidedTable([elf('Runt', '')], 1);
    put(t, t.bot, 'Loop', 'Enchantment', { oracleText: 'Whenever a creature you control enters, create a 1/1 green Elf creature token.' });
    const { d } = driverFor(t, null as never, { provider: () => 'none', findToken: async () => def('tok', 'Elf', 'Token Creature — Elf', { isToken: true }) });
    d.start();
    await settle();
    d.stop();
    expect(t.state().turn.active).to.equal(t.host);
    expect(t.names().filter((n) => n === 'Elf')).to.have.length(10);
  });

  it('puts the counter on the one that came in, and can take the trigger back', async () => {
    const t = guidedTable([elf('Runt', '')], 1);
    put(t, t.bot, 'Forge', 'Enchantment', { oracleText: 'Whenever a creature you control enters, put a +1/+1 counter on it.' });
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    await settle();
    const runt = () => t.mine().find((c) => t.state().defs[c.defId].name === 'Runt')!;
    expect(runt().counters['+1/+1']).to.equal(1);
    expect(d.lastPlay()?.what).to.equal("Forge's ability");
    d.takeBack();
    await settle();
    expect(runt().counters['+1/+1']).to.equal(undefined);
    d.stop();
  });

  it('carries out what attacking sets off', async () => {
    const t = guidedTable([], 0);
    put(t, t.bot, 'Raider', 'Creature — Orc', { power: '3', toughness: '3', oracleText: 'Whenever this creature attacks, you gain 2 life.' });
    await guidedRun(t);
    expect(t.state().players[t.bot].life).to.equal(42);
    expect(thingOf(t.state(), t.mine()[0], t.bot)).to.include({ name: 'Raider', power: 3, mine: true });
  });
});

describe('AI players: guided responses and chat', () => {
  it("answers on others' turns only when something is worth it", async () => {
    const swords = sorcery('Swords', '{G}', 'Exile target creature.', 'Instant');
    const t = guidedTable([swords], 1);
    t.act(t.host, { type: 'passTurn' });
    const { p, asked } = guidedProvider(() => '{"pick":1}');
    const { d } = driverFor(t, p);
    d.start();
    const next = async () => {
      t.act(t.host, t.state().turn.step === 'draw' ? { type: 'draw', n: 1 } : { type: 'nextStep' });
      await settle();
    };
    while (t.state().turn.step !== 'combat') await next();
    expect(asked).to.deep.equal([]); // nothing to hit
    put(t, t.host, 'Ogre', 'Creature — Ogre', { power: '4', toughness: '4' });
    while (t.state().turn.step !== 'end') await next();
    expect(asked).to.have.length(1);
    expect(chats(t).join()).to.match(/Swords on Alice's Ogre/);
    d.stop();
  });

  it('chats back without ever sending its hand, and does what it is told happened to its cards', async () => {
    const t = guidedTable([beast('Secret Beast', '{8}{G}', '9', '9')], 0);
    const bear = put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    t.act(t.host, { type: 'passTurn' });
    const { p, asked } = guidedProvider(() => '"Well met!"\nmore');
    const { d } = driverFor(t, p);
    d.start();
    t.act(t.host, { type: 'chat', text: 'hi Grimble' });
    await settle();
    expect(chats(t).at(-1)).to.equal('Well met! more');
    expect(asked.join()).to.not.include('Secret Beast');
    t.act(t.host, { type: 'chat', text: 'Grimble, your Bear dies' });
    await settle();
    expect(asked).to.have.length(1); // no model needed
    expect(t.state().cards[bear]?.zone).to.not.equal('battlefield');
    expect(chats(t).at(-1)).to.match(/^OK: Bear to my graveyard/);
    d.stop();
  });
});

describe('AI players: local model requests', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });
  const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));

  it('turns thinking off, caps the reply, and sends the schema', async () => {
    let body: Record<string, any> = {};
    globalThis.fetch = (async (_u: string, init: RequestInit) => ((body = JSON.parse(init.body as string)), reply('<think>hm</think>{"pick":1}'))) as typeof fetch;
    const res = await openAiCompatProvider().complete('s', [{ role: 'user', text: 'q' }], [], undefined, { schema: { type: 'object' }, maxTokens: 40 });
    expect(res.text).to.equal('{"pick":1}');
    expect(body).to.include({ reasoning_effort: 'none', max_tokens: 40 });
    expect(body.response_format.json_schema.schema).to.deep.equal({ type: 'object' });
    expect(body).to.not.have.property('tools');
  });

  it('drops fields an older server refuses, and remembers', async () => {
    const seen: string[][] = [];
    globalThis.fetch = (async (_u: string, init: RequestInit) => {
      const b = JSON.parse(init.body as string);
      seen.push(['reasoning_effort', 'response_format'].filter((k) => k in b));
      return 'reasoning_effort' in b ? new Response('unknown field', { status: 400 }) : reply('ok');
    }) as typeof fetch;
    const p = openAiCompatProvider();
    const ask = () => p.complete('s', [{ role: 'user', text: 'q' }], [], undefined, { schema: {} });
    expect((await ask()).text).to.equal('ok');
    await ask();
    expect(seen).to.deep.equal([['reasoning_effort', 'response_format'], ['response_format'], ['response_format']]);
  });
});

// ---- blocking ----

describe('AI players: blocks', () => {
  const mk = (t: ReturnType<typeof botTable>, who: PlayerId, name: string, pt: string, text = '') => {
    const [power, toughness] = pt.split('/');
    return put(t, who, name, 'Creature — Test', { power, toughness, oracleText: text });
  };
  const names = (t: ReturnType<typeof botTable>, ids: string[]) => ids.map((id) => t.state().defs[t.state().cards[id].defId].name);

  it('works out fights with the combat keywords', () => {
    const t = botTable();
    let n = 0;
    const run = (a: [string, string?], ...bs: [string, string?][]) => {
      const A = mk(t, t.host, `A${++n}`, a[0], a[1]);
      const B = bs.map((b) => mk(t, t.bot, `B${++n}`, b[0], b[1]));
      const o = fight(t.state(), [t.state().cards[A]], bs.length ? [{ attacker: A, blockers: B }] : []);
      return `${o.damage} dmg, mine ${o.mine.length}, theirs ${o.theirs.length}, gain ${o.gain}/${o.theirGain}`;
    };
    expect(run(['3/3'])).to.equal('3 dmg, mine 0, theirs 0, gain 0/0');
    expect(run(['3/3', 'Double strike'])).to.equal('6 dmg, mine 0, theirs 0, gain 0/0');
    expect(run(['3/3'], ['3/3'])).to.equal('0 dmg, mine 1, theirs 1, gain 0/0');
    expect(run(['3/3', 'First strike'], ['3/3'])).to.equal('0 dmg, mine 1, theirs 0, gain 0/0');
    expect(run(['5/5', 'Trample'], ['1/2'])).to.equal('3 dmg, mine 1, theirs 0, gain 0/0');
    expect(run(['5/5', 'Trample, deathtouch'], ['1/4'])).to.equal('4 dmg, mine 1, theirs 0, gain 0/0');
    expect(run(['6/6'], ['1/1', 'Deathtouch'])).to.equal('0 dmg, mine 1, theirs 1, gain 0/0');
    expect(run(['6/6', 'Indestructible'], ['1/1', 'Deathtouch, lifelink'])).to.equal('0 dmg, mine 1, theirs 0, gain 1/0');
    expect(run(['4/4', 'Lifelink'], ['0/8'])).to.equal('0 dmg, mine 0, theirs 0, gain 0/4');
    expect(run(['4/4'], ['2/2'], ['2/2'])).to.equal('0 dmg, mine 2, theirs 1, gain 0/0');
    // blocked, then the blocker left: still no damage
    const lone = mk(t, t.host, 'Lone', '4/4');
    expect(fight(t.state(), [t.state().cards[lone]], [{ attacker: lone, blockers: [] }]).damage).to.equal(0);
  });

  const plans = (t: ReturnType<typeof botTable>, ids: string[]) => blockPlans(t.state(), t.bot, ids.map((id) => t.state().cards[id]));
  const show = (t: ReturnType<typeof botTable>, blocks: Block[]) => blocks.map((b) => `${names(t, b.blockers).join('+')}>${names(t, [b.attacker])}`).sort().join(' ');

  it('takes good blocks and leaves bad ones', () => {
    const t = botTable();
    mk(t, t.bot, 'Wall', '0/6');
    mk(t, t.bot, 'Ogre', '4/4');
    mk(t, t.bot, 'Elf', '1/1');
    const bear = mk(t, t.host, 'Bear', '2/2');
    const giant = mk(t, t.host, 'Giant', '5/5');
    const p = plans(t, [bear, giant]);
    expect(show(t, p.at(-1)!.blocks)).to.equal('Ogre>Bear Wall>Giant'); // costs nothing
  });

  it('offers a trade first, and a free alternative', () => {
    const t = botTable();
    mk(t, t.bot, 'Mine', '3/3');
    const p = plans(t, [mk(t, t.host, 'Theirs', '3/3')]);
    expect(p.map((x) => show(t, x.blocks))).to.deep.equal(['Mine>Theirs', '']);
  });

  it("respects flying, menace, can't be blocked, tapped creatures and earlier blocks", () => {
    const t = botTable();
    const a = mk(t, t.bot, 'Ox', '3/6');
    const first = (id: string, used?: Set<string>) => show(t, blockPlans(t.state(), t.bot, [t.state().cards[id]], used)[0].blocks);
    expect(first(mk(t, t.host, 'Bird', '1/1', 'Flying'))).to.equal('');
    expect(first(mk(t, t.host, 'Ghost', '1/1', "This creature can't be blocked."))).to.equal('');
    const goblins = mk(t, t.host, 'Goblins', '2/2', 'Menace');
    expect(first(goblins)).to.equal('');
    const rat = mk(t, t.host, 'Rat', '1/1');
    expect(first(rat)).to.equal('Ox>Rat');
    expect(first(rat, new Set([a]))).to.equal('');
    mk(t, t.bot, 'Spider', '1/6', 'Reach');
    expect(first(goblins)).to.include('+');
    t.act(t.bot, { type: 'tap', cards: [a], tapped: true });
    expect(first(rat)).to.equal('Spider>Rat');
  });

  it('chump-blocks only when it would die, with its cheapest creature on the biggest hit', () => {
    const t = botTable();
    mk(t, t.bot, 'Elf', '1/1');
    mk(t, t.bot, 'Prize', '4/4', 'Flying');
    const dragon = mk(t, t.host, 'Dragon', '7/7');
    const bear = mk(t, t.host, 'Bear', '2/5');
    expect(show(t, plans(t, [dragon, bear])[0].blocks)).to.not.include('>Dragon');
    t.act(t.host, { type: 'life', player: t.bot, delta: -34 }); // at 6
    const p = plans(t, [dragon, bear]);
    for (const x of p) {
      expect(show(t, x.blocks)).to.include('Elf>Dragon');
      expect(wouldDie(t.state(), t.bot, x.outcome)).to.equal(false);
    }
  });

  it("counts commander damage from the owner's commander", () => {
    const lead = def('lead', 'Leader', 'Legendary Creature — Test', { faces: [{ name: 'Leader', typeLine: 'Legendary Creature — Test', power: '7', toughness: '7' }] });
    const base = deck('h', 'Secret Tech');
    const t = botTable({ hostDeck: { ...base, defs: [...base.defs, lead], entries: [...base.entries, { defId: 'lead', qty: 1, section: 'commander' }] } });
    const id = t.state().players[t.host].zones.command[0];
    t.act(t.host, { type: 'move', cards: [id], to: { zone: 'battlefield', controller: t.host } });
    const o = fight(t.state(), [t.state().cards[id]], []);
    expect(o).to.deep.include({ damage: 0, cmd: { [t.host]: 7 } });
    t.act(t.host, { type: 'cmdDamage', player: t.bot, source: t.host, delta: 14 });
    expect(wouldDie(t.state(), t.bot, o)).to.equal(true); // 21, though its life is 26
  });

  it('reads an attack declared in chat', () => {
    const t = botTable();
    const bear = mk(t, t.host, 'Grizzly Bear', '2/2');
    const giant = mk(t, t.host, 'Hill Giant', '3/3');
    const said = (text: string) => declaredInChat(t.state(), t.host, text)?.map((c) => c.id) ?? null;
    expect(said('attack Grimble with Grizzly Bear')).to.deep.equal([bear]);
    expect(said("I'm attacking you with the bear and the giant")).to.have.members([bear, giant]);
    expect(said('swing with everything')).to.have.members([bear, giant]);
    expect(said('attack Grimble')).to.deep.equal([]); // with what?
    t.act(t.host, { type: 'tap', cards: [giant], tapped: true });
    expect(said('attack Grimble')).to.deep.equal([giant]);
    for (const no of ['Grimble why did you attack me', 'should I attack Grimble?', "don't attack Grimble", 'nice attack Grimble', 'hi Grimble']) {
      expect(said(no), no).to.equal(null);
    }
  });
});

describe('AI players: answering an attack', () => {
  /** The person's turn; the bot's driver runs with this provider (none by default). */
  function underAttack(provider: Provider | string = 'none', onPoll: (n: number) => void = () => {}) {
    const t = guidedTable([], 0);
    t.act(t.host, { type: 'passTurn' });
    t.act(t.host, { type: 'draw', n: 1 });
    let polls = 0;
    const { d } = driverFor(t, null as never, {
      provider: () => provider,
      sleep: async (ms) => {
        if (ms === LIMITS.combatPollMs) onPoll(++polls);
      },
    });
    const mk = (who: PlayerId, name: string, pt: string, text = '') =>
      put(t, who, name, 'Creature — Test', { power: pt.split('/')[0], toughness: pt.split('/')[1], oracleText: text });
    return { t, d, mk, polls: () => polls, life: () => t.state().players[t.bot].life, there: (id: string) => t.state().cards[id]?.zone === 'battlefield' };
  }

  it('blocks, waits a moment for tricks, then takes its damage and loses its creature', async () => {
    const { p } = guidedProvider(() => '{"pick":1}');
    const u = underAttack(p);
    const ogre = u.mk(u.t.bot, 'Ogre', '3/3');
    const bear = u.mk(u.t.host, 'Bear', '3/3');
    const bird = u.mk(u.t.host, 'Bird', '2/2', 'Flying');
    u.d.start();
    expect(u.t.act(u.t.host, { type: 'attack', cards: [bear, bird], player: u.t.bot })).to.equal(null);
    await settle();
    expect(u.polls()).to.equal(LIMITS.tricksQuietPolls);
    const said = chats(u.t);
    expect(said[0]).to.match(/I block Bear with Ogre\. That's 2 damage to me/);
    expect(said[1]).to.match(/I take 2\. I lose Ogre\. Alice: Your Bear dies\./);
    expect(u.life()).to.equal(38);
    expect(u.there(ogre)).to.equal(false);
    expect(u.there(bear)).to.equal(true); // hands off: Alice moves her own
    u.d.stop();
  });

  it('holds damage after "wait", and uses the board as it is after the tricks', async () => {
    let u!: ReturnType<typeof underAttack>;
    let bear = '';
    u = underAttack('none', (n) => {
      if (n === 1) u.t.act(u.t.host, { type: 'chat', text: 'wait' });
      if (n === 30) u.t.act(u.t.host, { type: 'counter', cards: [bear], kind: '+3/+3', delta: 1 });
      if (n === 40) u.t.act(u.t.host, { type: 'chat', text: 'done' });
    });
    const wall = u.mk(u.t.bot, 'Wall', '2/4');
    bear = u.mk(u.t.host, 'Bear', '2/2');
    u.d.start();
    u.t.act(u.t.host, { type: 'attack', cards: [bear], player: u.t.bot });
    await settle();
    await settle();
    expect(u.polls()).to.equal(40);
    expect(u.there(wall)).to.equal(false); // the pumped 5/5 killed it
    expect(chats(u.t).at(-1)).to.equal('I lose Wall.');
    expect(u.life()).to.equal(40);
    u.d.stop();
  });

  it('does nothing when the attack is undone, but not for some other undo', async () => {
    for (const other of [false, true]) {
      let u!: ReturnType<typeof underAttack>;
      let bear = '';
      u = underAttack('none', (n) => {
        if (n !== 2) return;
        if (other) u.t.act(u.t.host, { type: 'counter', cards: [bear], kind: '+1/+1', delta: 1 });
        u.t.act(u.t.host, { type: 'undo' });
      });
      bear = u.mk(u.t.host, 'Bear', '2/2');
      u.d.start();
      u.t.act(u.t.host, { type: 'attack', cards: [bear], player: u.t.bot });
      await settle();
      expect(u.life()).to.equal(other ? 38 : 40);
      expect(u.t.state().cards[bear].tapped).to.equal(other);
      u.d.stop();
    }
  });

  it('still takes the damage when the attacker passes the turn at once', async () => {
    const u = underAttack();
    const bear = u.mk(u.t.host, 'Bear', '2/2');
    u.d.start();
    u.t.act(u.t.host, { type: 'attack', cards: [bear], player: u.t.bot });
    u.t.act(u.t.host, { type: 'passTurn' });
    await settle();
    expect(u.life()).to.equal(38);
    u.d.stop();
  });

  it('asks the model only when there is a real choice', async () => {
    const { p, asked } = guidedProvider(() => '{"pick":2}');
    const u = underAttack(p);
    const mine = u.mk(u.t.bot, 'Mine', '3/3');
    const theirs = u.mk(u.t.host, 'Theirs', '3/3');
    u.d.start();
    u.t.act(u.t.host, { type: 'attack', cards: [theirs], player: u.t.bot });
    await settle();
    expect(asked).to.have.length(1);
    expect(asked[0]).to.match(/1\. Mine 3\/3 blocks Theirs 3\/3; you take 0, you lose Mine, they lose Theirs\n2\. No blocks; you take 3/);
    expect(u.there(mine)).to.equal(true);
    expect(u.life()).to.equal(37);
    u.d.stop();
  });

  it('answers an attack typed in chat, and asks when it names nothing', async () => {
    const u = underAttack();
    u.mk(u.t.host, 'Bear', '2/2');
    u.d.start();
    u.t.act(u.t.host, { type: 'chat', text: 'attack Grimble' });
    await settle();
    expect(chats(u.t).at(-1)).to.match(/Attack me with what\?/);
    u.t.act(u.t.host, { type: 'chat', text: 'attack with Bear' }); // the only opponent, so no name needed
    await settle();
    expect(u.life()).to.equal(38);
    u.d.stop();
  });

  it('blocks another AI player, which then buries its own dead', async () => {
    const t = botTable({ start: false });
    t.engine.apply(t.host, { type: 'addBot', name: 'Tom', via: 'x' });
    const tom = t.state().order[2];
    t.engine.apply(tom, { type: 'setDeck', deck: deck('t', 'Tom Bears') });
    t.engine.apply(t.host, { type: 'start' });
    for (const id of t.state().order) t.engine.apply(id, { type: 'keep' });
    botsTurn(t);
    const mk = (who: PlayerId, name: string, pt: string) => put(t, who, name, 'Creature — Test', { power: pt.split('/')[0], toughness: pt.split('/')[1] });
    const boar = mk(t.bot, 'Boar', '3/3');
    const ogre = mk(tom, 'Ogre', '3/3');
    mk(t.host, 'Wall', '0/9');
    mk(t.host, 'Wall', '0/9'); // more blockers than Tom, who also has less life
    t.act(t.host, { type: 'life', player: tom, delta: -10 });
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    await settle();
    d.stop();
    expect(t.state().log.some((e) => /Grimble attacks Tom with Boar/.test(e.text))).to.equal(true);
    expect([boar, ogre].map((id) => t.state().cards[id]?.zone)).to.not.include('battlefield');
  });
});

describe('AI players: taking back a play', () => {
  const forest = def('forest', 'Forest', 'Basic Land — Forest');
  const inHand = (t: ReturnType<typeof guidedTable>) => t.state().players[t.bot].zones.hand.map((id) => t.state().defs[t.state().cards[id].defId].name).sort();
  const start = async (t: ReturnType<typeof guidedTable>, provider: Provider | string = 'none', extra: Partial<DriverDeps> = {}) => {
    const { d } = driverFor(t, null as never, { provider: () => provider, ...extra });
    d.start();
    await settle();
    return d;
  };

  it('undoes the whole play, and the bot carries on without making it again', async () => {
    const t = guidedTable([forest, beast('Seer', '{1}{G}', '2', '2', 'When this creature enters, draw a card.'), beast('Cub', '{G}', '1', '1')], 1);
    const library = t.state().players[t.bot].zones.library.length;
    const d = await start(t);
    // it has passed already: still the last thing that happened
    expect(t.state().turn.active).to.equal(t.host);
    expect(t.names()).to.include('Seer');
    expect(d.lastPlay()).to.deep.equal({ bot: t.bot, what: 'Seer' });
    expect(d.takeBack()).to.equal(null);
    await settle();
    // the land stays, Seer's card draw and mana are undone, and Cub is cast instead
    expect(t.names().sort()).to.deep.equal(['Cub', 'Forest', 'Forest']);
    expect(inHand(t)).to.deep.equal(['Seer']);
    expect(t.state().players[t.bot].zones.library).to.have.length(library);
    expect(t.mine().filter((c) => c.tapped)).to.have.length(1);
    expect(t.state().turn.active).to.equal(t.host); // and it finished its turn
    expect(t.state().log.some((e) => e.text === "Alice takes back Grimble's last play: Seer")).to.equal(true);
    d.stop();
  });

  it('goes back further when pressed again, and remembers every play that was taken back', async () => {
    const t = guidedTable([forest, beast('Seer', '{1}{G}', '2', '2'), beast('Cub', '{G}', '1', '1')], 1);
    const d = await start(t);
    d.takeBack();
    await settle();
    expect(d.lastPlay()!.what).to.equal('Cub');
    d.takeBack();
    await settle();
    expect(t.names()).to.deep.equal(['Forest', 'Forest']);
    expect(d.lastPlay()!.what).to.equal('Forest');
    d.takeBack();
    await settle();
    // without the second land only Cub could be cast, and that was taken back
    expect(t.names()).to.deep.equal(['Forest']);
    expect(inHand(t)).to.deep.equal(['Cub', 'Forest', 'Seer']);
    expect(d.lastPlay()).to.equal(null);
    expect(d.takeBack()).to.be.a('string');
    d.stop();
  });

  it('may make the play again on a later turn', async () => {
    const t = guidedTable([beast('Cub', '{G}', '1', '1')], 1);
    const d = await start(t);
    d.takeBack();
    await settle();
    expect(t.names()).to.deep.equal(['Forest']);
    t.act(t.host, { type: 'passTurn' });
    await settle();
    expect(t.names()).to.include('Cub');
    d.stop();
  });

  it('is over once a person acts, but talking does not count', async () => {
    const t = guidedTable([beast('Cub', '{G}', '1', '1')], 1);
    const d = await start(t);
    t.act(t.host, { type: 'chat', text: 'hm' });
    expect(d.lastPlay()).to.not.equal(null);
    t.act(t.host, { type: 'life', player: t.host, delta: -1 });
    expect(d.lastPlay()).to.equal(null);
    expect(d.takeBack()).to.be.a('string');
    expect(t.names()).to.include('Cub');
    d.stop();
  });

  it('calls off an attack while it waits for blocks', async () => {
    const t = guidedTable([], 0);
    const bear = put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    let d!: BotDriver;
    let polls = 0;
    ({ d } = driverFor(t, null as never, {
      provider: () => 'none',
      sleep: async (ms) => {
        if (ms === LIMITS.combatPollMs && ++polls === 3) d.takeBack();
      },
    }));
    d.start();
    await settle();
    expect(polls).to.be.lessThan(6); // stopped waiting, and didn't attack again
    expect(t.state().cards[bear].tapped).to.equal(false);
    expect(t.state().turn.active).to.equal(t.host);
    expect(chats(t).filter((x) => /I attack/.test(x))).to.have.length(1);
    d.stop();
  });

  it('stops a play that is still going on, and ignores what the model answers afterwards', async () => {
    const t = guidedTable([beast('Cub', '{G}', '1', '1', 'When this creature enters, ponder the orb.')], 1);
    let answer!: () => void;
    let asked = 0;
    const slow: Provider = {
      label: 'Fake',
      local: true,
      guided: true,
      complete: () => new Promise((done) => {
        asked++;
        answer = () => done({ text: '', toolCalls: [{ id: '1', name: 'change_life', input: { player: 'P2', amount: 5 } }], stop: 'tool' });
      }),
    };
    const d = await start(t, slow);
    expect(asked).to.equal(1);
    expect(d.takeBack()).to.equal(null);
    answer();
    await settle();
    expect(t.state().players[t.bot].life).to.equal(40);
    expect(t.names()).to.deep.equal(['Forest']);
    expect(t.state().turn.active).to.equal(t.host);
    d.stop();
  });

  it("doesn't repeat a start-of-turn ability it already used", async () => {
    const t = guidedTable([beast('Cub', '{G}', '1', '1')], 1);
    put(t, t.bot, 'Font', 'Enchantment', { oracleText: 'At the beginning of your upkeep, you gain 1 life.' });
    const d = await start(t);
    expect(t.state().players[t.bot].life).to.equal(41);
    d.takeBack();
    await settle();
    expect(t.state().players[t.bot].life).to.equal(41);
    d.takeBack(); // now the ability itself
    await settle();
    expect(t.state().players[t.bot].life).to.equal(40);
    expect(t.names()).to.have.members(['Forest', 'Font']);
    d.stop();
  });

  it('takes back its side of an attack on it', async () => {
    const t = guidedTable([], 0);
    t.act(t.host, { type: 'passTurn' });
    t.act(t.host, { type: 'draw', n: 1 });
    const bear = put(t, t.host, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    const d = await start(t);
    t.act(t.host, { type: 'attack', cards: [bear], player: t.bot });
    await settle();
    expect(t.state().players[t.bot].life).to.equal(38);
    expect(d.lastPlay()!.what).to.equal("its side of Alice's attack");
    d.takeBack();
    await settle();
    expect(t.state().players[t.bot].life).to.equal(40); // the table sorts it out by hand
    expect(t.state().cards[bear].tapped).to.equal(true); // the person's attack stands
    d.stop();
  });

  it('takes back one AI player\'s blocks against another, and the attacker plays on', async () => {
    const t = botTable({ start: false });
    t.engine.apply(t.host, { type: 'addBot', name: 'Tom', via: 'x' });
    const tom = t.state().order[2];
    t.engine.apply(tom, { type: 'setDeck', deck: deck('t', 'Tom Bears') });
    t.engine.apply(t.host, { type: 'start' });
    for (const id of t.state().order) t.engine.apply(id, { type: 'keep' });
    botsTurn(t);
    t.act(t.host, { type: 'life', player: tom, delta: -10 }); // so Tom is attacked
    put(t, t.bot, 'Bear', 'Creature — Bear', { power: '2', toughness: '2' });
    let paused = false;
    const { d } = driverFor(t, null as never, {
      provider: () => 'none',
      paused: () => paused,
      // stop the moment Tom has taken its damage
      sleep: async () => void (paused ||= t.state().players[tom].life === 28),
    });
    d.start();
    await settle();
    expect(t.state().players[tom].life).to.equal(28);
    while (d.lastPlay() && d.lastPlay()!.bot !== tom) d.takeBack();
    expect(d.lastPlay()).to.deep.equal({ bot: tom, what: "its side of Grimble's attack" });
    d.takeBack();
    await settle();
    expect(t.state().players[tom].life).to.equal(30);
    expect(t.state().turn.active).to.equal(t.bot); // paused: nothing moves yet
    paused = false;
    d.poke();
    await settle();
    expect(t.state().turn.active).to.not.equal(t.bot);
    expect(t.state().log.filter((e) => e.attack && e.actor === t.bot)).to.have.length(1);
    d.stop();
  });

  it('works for a model that plays through the tools', async () => {
    const t = guidedTable([forest], 0);
    const results: string[] = [];
    const p = fakeProvider((_, msgs) => {
      const last = msgs.at(-1)!;
      if (last.role === 'tool') results.push(last.results[0].content);
      return msgs.length === 1 ? call('play_card', { card: 'Forest' }) : call('pass_turn');
    });
    const { d } = driverFor(t, p);
    d.start();
    await settle();
    expect(d.lastPlay()!.what).to.equal('Forest');
    d.takeBack();
    await settle();
    expect(t.names()).to.deep.equal([]);
    expect(results.at(-1)).to.match(/Refused: the host took Forest back/);
    expect(t.state().turn.active).to.equal(t.host);
    d.stop();
  });
});

describe('AI players: people cannot keep them busy without end', () => {
  it('answers a limited number of lines per person and minute, and queues only a few', async () => {
    const t = botTable();
    while (t.state().turn.active === t.bot) t.engine.apply(t.bot, { type: 'passTurn' });
    let time = 0;
    let runs = 0;
    const p = fakeProvider(() => (runs++, call('done')));
    const { d } = driverFor(t, p, { now: () => time, reactions: () => 'off' });
    d.start();
    for (let i = 0; i < 50; i++) t.act(t.host, { type: 'chat', text: `Grimble, hello ${i}` });
    await settle();
    // one running, the rest waiting
    expect(runs).to.be.within(1, LIMITS.chatWaiting + 1);
    for (let i = 0; i < LIMITS.chatPerMinute; i++) {
      t.act(t.host, { type: 'chat', text: `Grimble, again ${i}` });
      await settle();
    }
    expect(runs).to.equal(LIMITS.chatPerMinute);
    time += 61_000;
    t.act(t.host, { type: 'chat', text: 'Grimble, still there?' });
    await settle();
    expect(runs).to.equal(LIMITS.chatPerMinute + 1);
    d.stop();
  });
});

describe('AI players: summoning sickness', () => {
  it('tilts new creatures, which wait a turn even when the page is reloaded', async () => {
    const t = guidedTable([beast('Ogre', '{1}{G}', '4', '4')], 2);
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    await settle();
    d.stop();
    const ogre = t.mine().find((c) => t.state().defs[c.defId].name === 'Ogre')!;
    expect(ogre.sick).to.equal(true);
    expect(t.state().log.some((e) => e.attack)).to.equal(false);
    // a fresh memo is what's left after a reload: the tilt still says so
    expect(attackPlan(t.state(), t.bot, newTurnMemo())).to.equal(null);
    expect(manaSources({ ...t.state(), cards: { ...t.state().cards, [ogre.id]: { ...ogre, defId: elfDef(t) } } }, t.bot).some((x) => x.id === ogre.id)).to.equal(false);
    // its next untap straightens it, and then it attacks
    t.act(t.host, { type: 'passTurn' });
    expect(t.state().cards[ogre.id].sick).to.equal(false);
    expect(attackPlan(t.state(), t.bot, newTurnMemo())?.safe.map((c) => c.id)).to.deep.equal([ogre.id]);
  });

  /** Something that taps for mana, put in the game as a definition. */
  function elfDef(t: ReturnType<typeof botTable>): string {
    const id = put(t, t.host, 'Mana Elf', 'Creature — Elf', { power: '1', toughness: '1', oracleText: '{T}: Add {G}.' });
    return t.state().cards[id].defId;
  }

  it('leaves hasty creatures upright, and knows haste from its surroundings', async () => {
    const t = guidedTable([beast('Goblin', '{G}', '2', '1', 'Haste')], 1);
    const run = beast('Slow', '{G}', '2', '2', 'When this creature enters, creatures you control gain haste until end of turn.');
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    await settle();
    d.stop();
    expect(t.mine().find((c) => t.state().defs[c.defId].name === 'Goblin')!.sick).to.not.equal(true);
    expect(t.state().log.some((e) => e.attack)).to.equal(true);
    // speaking of haste isn't having it
    const slow = put(t, t.bot, 'Slow', 'Creature — Test', { power: '2', toughness: '2', oracleText: run.faces[0].oracleText });
    const memo = newTurnMemo();
    memo.entered.add(slow);
    expect(canAttack(t.state(), t.state().cards[slow], memo)).to.equal(false);
    put(t, t.bot, 'Fervor', 'Enchantment', { oracleText: 'Creatures you control have haste.' });
    expect(canAttack(t.state(), t.state().cards[slow], memo)).to.equal(true);
  });

  it('counts tokens and creatures it was given this turn', async () => {
    const t = guidedTable([sorcery('Call', '{G}', 'Create a 3/3 green Beast creature token.')], 1);
    const { d } = driverFor(t, null as never, { provider: () => 'none', findToken: async () => def('tok', 'Beast', 'Token Creature — Beast', { isToken: true, faces: [{ name: 'Beast', typeLine: 'Token Creature — Beast', power: '3', toughness: '3' }] }) });
    const gift = put(t, t.host, 'Gift', 'Creature — Giant', { power: '5', toughness: '5' });
    d.start();
    t.act(t.host, { type: 'move', cards: [gift], to: { zone: 'battlefield', controller: t.bot } });
    await settle();
    d.stop();
    expect(t.mine().find((c) => c.isToken && t.state().defs[c.defId].name === 'Beast')?.sick).to.equal(true);
    expect(t.state().log.some((e) => e.attack)).to.equal(false);
  });
});

/** A real card of theirs (not a token, which is gone once it leaves the table) with this text, in hand or on the battlefield. */
function real(t: ReturnType<typeof botTable>, who: PlayerId, name: string, typeLine: string, zone: 'hand' | 'battlefield', face: Partial<CardDef['faces'][0]> = {}): string {
  const id = t.state().players[who].zones.library.at(-1)!;
  const d = def(`real-${name.replace(/\W/g, '')}`, name, typeLine, { faces: [{ name, typeLine, ...face }] });
  // set by hand, so there's nothing in the log or the undo history
  t.engine.state = { ...t.state(), defs: { ...t.state().defs, [d.id]: d }, cards: { ...t.state().cards, [id]: { ...t.state().cards[id], defId: d.id } } };
  t.engine.apply(who, { type: 'move', cards: [id], to: zone === 'hand' ? { zone } : { zone, controller: who } });
  return id;
}

describe('AI players: spells pointed at them', () => {
  /** The person's turn, with the bot's driver running and no model. */
  function table() {
    const t = guidedTable([], 0);
    t.act(t.host, { type: 'passTurn' });
    t.act(t.host, { type: 'draw', n: 1 });
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    /** The host casts this from hand. */
    const cast = async (name: string, text: string, on: { players?: PlayerId[]; cards?: string[] }, typeLine = 'Instant') => {
      const id = real(t, t.host, name, typeLine, 'hand', { oracleText: text });
      const err = t.act(t.host, { type: 'aim', card: id, players: on.players ?? [], cards: on.cards ?? [] });
      expect(err).to.equal(null);
      await settle();
      return id;
    };
    const mk = (name: string, pt: string, oracleText = '') => real(t, t.bot, name, 'Creature — Test', 'battlefield', { power: pt.split('/')[0], toughness: pt.split('/')[1], oracleText });
    const say = async (text: string) => {
      t.act(t.host, { type: 'chat', text });
      await settle();
    };
    return { t, d, cast, mk, say, zone: (id: string) => t.state().cards[id]?.zone, life: () => t.state().players[t.bot].life, last: () => chats(t).at(-1) };
  }

  it('buries, exiles and returns its own cards, with what the spell gives it for them', async () => {
    const u = table();
    const [bear, ogre, wall] = [u.mk('Bear', '2/2'), u.mk('Ogre', '4/4'), u.mk('Wall', '0/5')];
    const murder = await u.cast('Murder', 'Destroy target creature.', { cards: [bear] });
    expect(u.zone(murder)).to.equal('graveyard');
    expect(u.zone(bear)).to.equal('graveyard');
    expect(u.last()).to.equal('Murder: My Bear dies.');
    await u.cast('Swords', 'Exile target creature. Its controller gains life equal to its power.', { cards: [ogre] });
    expect(u.zone(ogre)).to.equal('exile');
    expect(u.life()).to.equal(44);
    await u.cast('Unsummon', "Return target creature to its owner's hand.", { cards: [wall] });
    expect(u.zone(wall)).to.equal('hand');
    u.d.stop();
  });

  it('adds up damage over the turn, and respects indestructible, hexproof and shields', async () => {
    const u = table();
    const [ogre, god, elf, knight] = [u.mk('Ogre', '4/4'), u.mk('God', '5/5', 'Indestructible'), u.mk('Elf', '1/1', 'Hexproof'), u.mk('Knight', '2/2')];
    const shock = 'Shock deals 2 damage to any target.';
    await u.cast('Shock', shock, { cards: [ogre] });
    expect(u.zone(ogre)).to.equal('battlefield');
    expect(u.last()).to.match(/survives with 2 toughness left/);
    await u.cast('Shock', shock, { cards: [ogre] });
    expect(u.zone(ogre)).to.equal('graveyard');
    await u.cast('Murder', 'Destroy target creature.', { cards: [god] });
    expect(u.zone(god)).to.equal('battlefield');
    await u.cast('Murder', 'Destroy target creature.', { cards: [elf] });
    expect(u.zone(elf)).to.equal('battlefield');
    expect(u.last()).to.match(/hexproof/);
    u.t.act(u.t.bot, { type: 'counter', cards: [knight], kind: 'shield', delta: 1 });
    await u.cast('Murder', 'Destroy target creature.', { cards: [knight] });
    expect(u.zone(knight)).to.equal('battlefield');
    expect(u.t.state().cards[knight].counters.shield ?? 0).to.equal(0);
    await u.cast('Shock', shock, { players: [u.t.bot] });
    expect(u.life()).to.equal(38);
    u.d.stop();
  });

  it('does its own share only: the caster draws and gains for themselves', async () => {
    const u = table();
    const before = u.t.state().players[u.t.bot].zones.hand.length;
    await u.cast('Drain', 'Target opponent loses 3 life and you gain 3 life. Draw a card.', { players: [u.t.bot] }, 'Sorcery');
    expect(u.life()).to.equal(37);
    expect(u.t.state().players[u.t.bot].zones.hand).to.have.length(before);
    u.mk('Runt', '1/1');
    u.mk('Ogre', '4/4');
    await u.cast('Edict', 'Target player sacrifices a creature.', { players: [u.t.bot] });
    expect(u.last()).to.equal('Edict: I give up Runt.');
    await u.cast('Wrath', 'Destroy all creatures.', { players: [u.t.bot] }, 'Sorcery');
    expect(u.last()).to.equal('Wrath: My Ogre dies.');
    u.d.stop();
  });

  it('asks the caster for X, a mode or the card to discard, and goes on from the answer', async () => {
    const u = table();
    const ogre = u.mk('Ogre', '4/4');
    await u.cast('Fireball', 'Fireball deals X damage to any target.', { cards: [ogre] }, 'Sorcery');
    expect(u.last()).to.match(/How much is X/);
    await u.say('five');
    expect(u.zone(ogre)).to.equal('graveyard');
    const bear = u.mk('Bear', '2/2');
    await u.cast('Charm', "Choose one —\n• Destroy target creature.\n• Return target permanent to its owner's hand.\n• Draw a card.", { cards: [bear] });
    expect(u.last()).to.match(/\(1\) Destroy target creature\. \(2\) Return target permanent/);
    await u.say('the second one');
    expect(u.zone(bear)).to.equal('hand');
    await u.cast('Duress', 'Target player reveals their hand. You choose a creature card from it. That player discards that card.', { players: [u.t.bot] }, 'Sorcery');
    expect(u.last()).to.match(/Which one\? Bear/);
    await u.say('Bear please');
    expect(u.zone(bear)).to.equal('graveyard');
    u.d.stop();
  });

  it('says what it cannot work out instead of guessing', async () => {
    const u = table();
    const ogre = u.mk('Ogre', '4/4');
    await u.cast('Frog', 'Until end of turn, target creature loses all abilities and becomes a blue Frog with base power and toughness 1/1.', { cards: [ogre] });
    expect(u.zone(ogre)).to.equal('battlefield');
    expect(u.last()).to.match(/can't work this out/);
    await u.say('your Ogre dies');
    expect(u.zone(ogre)).to.equal('graveyard');
    await u.cast('Murder', 'Destroy target creature.', { players: [u.t.bot] });
    expect(u.last()).to.match(/Which of my cards/);
    u.d.stop();
  });

  it('does nothing when the spell is undone at once', async () => {
    const u = table();
    const ogre = u.mk('Ogre', '4/4');
    const id = real(u.t, u.t.host, 'Murder', 'Instant', 'hand', { oracleText: 'Destroy target creature.' });
    u.t.act(u.t.host, { type: 'aim', card: id, players: [], cards: [ogre] });
    u.t.act(u.t.host, { type: 'undo' });
    await settle();
    expect(u.zone(ogre)).to.equal('battlefield');
    expect(chats(u.t)).to.deep.equal([]);
    u.d.stop();
  });

  it('answers in the middle of its own turn, and a counterspell takes back what it just cast', async () => {
    const t = guidedTable([beast('Ogre', '{1}{G}', '4', '4')], 2);
    const raider = real(t, t.bot, 'Raider', 'Creature — Orc', 'battlefield', { power: '3', toughness: '3' });
    const [bolt, no] = [real(t, t.host, 'Bolt', 'Instant', 'hand', { oracleText: 'Bolt deals 3 damage to any target.' }), real(t, t.host, 'No', 'Instant', 'hand', { oracleText: 'Counter target spell.' })];
    let polls = 0;
    const { d } = driverFor(t, null as never, {
      provider: () => 'none',
      sleep: async (ms) => {
        if (ms !== LIMITS.combatPollMs) return;
        if (++polls === 2) t.act(t.host, { type: 'aim', card: bolt, players: [], cards: [raider] });
        if (polls === 4) t.act(t.host, { type: 'aim', card: no, players: [t.bot], cards: [] });
        if (polls === 20) t.act(t.host, { type: 'chat', text: 'done' });
      },
    });
    d.start();
    await settle();
    d.stop();
    expect(polls).to.equal(20); // still waiting for the answer to its attack all that time
    expect(t.state().cards[raider].zone).to.equal('graveyard');
    expect(chats(t).join()).to.match(/Ogre is countered/);
    expect(t.names()).to.not.include('Ogre');
  });

  it('goes by an Aura that holds its creature back', async () => {
    const u = table();
    const ogre = u.mk('Ogre', '4/4');
    const id = put(u.t, u.t.host, 'Pacifism', 'Enchantment — Aura', { oracleText: "Enchant creature\nEnchanted creature can't attack or block." });
    u.t.act(u.t.host, { type: 'aim', card: id, players: [], cards: [ogre] });
    await settle();
    const c = u.t.state().cards[ogre];
    expect(c.abilities).to.deep.equal(["Can't attack", "Can't block"]);
    expect(canAttack(u.t.state(), c, newTurnMemo())).to.equal(false);
    u.d.stop();
  });
});

describe('AI players: reading what a spell does to them', () => {
  const t = botTable();
  const ogre = real(t, t.bot, 'Ogre', 'Creature — Ogre', 'battlefield', { power: '4', toughness: '3' });
  const rock = put(t, t.bot, 'Rock', 'Artifact');
  const read = (text: string, on: string | null = ogre, n?: number, typeLine = 'Instant') =>
    incoming(t.state(), def('x', 'Spell', typeLine, { faces: [{ name: 'Spell', typeLine, oracleText: text }] }), { transformed: false, zone: /Instant|Sorcery/.test(typeLine) ? 'graveyard' : 'battlefield' }, { caster: t.host, me: t.bot, card: on ? t.state().cards[on] : undefined }, { n });
  const kinds = (r: ReturnType<typeof read>) => r.blows.map((b) => b.kind);

  it('knows the common wordings', () => {
    expect(kinds(read("Put target nonland permanent into its owner's library third from the top."))).to.deep.equal(['library']);
    expect(kinds(read('The owner of target nonland permanent shuffles it into their library, then draws two cards.'))).to.deep.equal(['shuffle', 'do']);
    expect(kinds(read('Gain control of target creature until end of turn. Untap that creature. It gains haste until end of turn.'))).to.deep.equal(['give', 'tap']);
    expect(kinds(read('Put two -1/-1 counters on target creature.'))).to.deep.equal(['counter']);
    expect(read('Spell deals 4 damage to target creature. If that creature would die this turn, exile it instead.').blows).to.deep.equal([{ kind: 'damage', card: ogre, n: 4, exile: true }]);
    expect(kinds(read('When this creature enters, destroy target creature an opponent controls.', ogre, undefined, 'Creature — Assassin'))).to.deep.equal(['destroy']);
    expect(kinds(read("Exile target player's graveyard.", null))).to.deep.equal(['graveyard']);
    expect(read('Spell deals 2 damage to each creature and each player.', null).blows).to.deep.equal([{ kind: 'life', n: -2 }]);
  });

  it('picks the mode and the target that fit, and checks a condition it can read', () => {
    expect(kinds(read('Choose one —\n• Destroy target artifact.\n• Spell deals 4 damage to target creature.', rock))).to.deep.equal(['destroy']);
    expect(read('Destroy target creature if it has mana value 2 or less.').blows).to.have.length(1);
    expect(read('Destroy target creature if it has mana value 1 or less.').blows).to.deep.equal([]);
  });

  it('is quick about text made to keep it busy', () => {
    const t0 = Date.now();
    for (const part of ['target and ', 'target creature and target ', 'reveal their hand you choose a card ', 'IT and ', 'target player ', 'destroy target ', 'up to one another ', 'any target, ', '1 damage to ', '(', '"', 'Choose — ']) {
      const text = part.repeat(Math.floor(3900 / part.length));
      for (const on of [ogre, null]) {
        read(text, on);
        read(`Destroy target creature. ${text}`, on);
        read(`When ${text}, ${text}`, on, 3, 'Creature — Test');
      }
    }
    expect(Date.now() - t0).to.be.lessThan(1500);
  });

  it("asks for what only the caster knows, and leaves the caster's own part alone", () => {
    expect(read("Target creature you control fights target creature you don't control.").ask).to.include({ kind: 'number' });
    expect(read("Target creature you control fights target creature you don't control.", ogre, 3).blows).to.deep.equal([{ kind: 'damage', card: ogre, n: 3 }]);
    expect(read('Destroy target creature. You lose 2 life. Draw a card.').blows).to.have.length(1);
    expect(read('Target creature gets +3/+3 until end of turn.')).to.deep.equal({ blows: [], unsure: [] });
  });
});

describe('AI players: table talk', () => {
  it('answers without its name when nobody else is there, during its own turn too', async () => {
    const t = guidedTable([], 0);
    put(t, t.bot, 'Raider', 'Creature — Orc', { power: '3', toughness: '3' });
    const { p, asked } = guidedProvider(() => 'Fine evening for it.');
    let polls = 0;
    const { d } = driverFor(t, p, {
      sleep: async (ms) => {
        if (ms === LIMITS.combatPollMs && ++polls === 2) t.act(t.host, { type: 'chat', text: 'having fun?' });
      },
    });
    d.start();
    await settle();
    d.stop();
    expect(asked).to.have.length(1);
    expect(asked[0]).to.match(/Alice: having fun\?/);
    const said = t.state().log.filter((e) => e.kind === 'chat');
    const at = said.findIndex((e) => e.text === 'Fine evening for it.');
    expect(at).to.be.greaterThan(-1);
    expect(t.state().log.findIndex((e) => e.text === 'Fine evening for it.')).to.be.lessThan(t.state().log.findIndex((e) => /turn/i.test(e.text) && e.seq > said[at].seq));
  });

  it('says all of a long reply, over several paragraphs', async () => {
    const t = guidedTable([], 0);
    t.act(t.host, { type: 'passTurn' });
    const story = Array.from({ length: 60 }, (_, i) => `Sentence ${i} of the tale of the dragon and the cook.`);
    const { p } = guidedProvider(() => `${story.slice(0, 30).join(' ')}\n\n${story.slice(30).join(' ')}`);
    const { d } = driverFor(t, p);
    d.start();
    t.act(t.host, { type: 'chat', text: 'tell me a story' });
    await settle();
    d.stop();
    expect(story.join(' ').length).to.be.greaterThan(3000);
    expect(chats(t).at(-1)).to.equal(story.join(' '));
  });

  it('tidies what the model wrote without losing any of its own words', () => {
    const say = (text: string, ranOut = false) => spoken(text, 'Grimble', ['Alice', 'Grimble'], ranOut);
    expect(say('Grimble: "Well met!"')).to.equal('Well met!');
    expect(say('**Ha!** You said "nice try".\n\nSo did I.')).to.equal('Ha! You said "nice try". So did I.');
    expect(say('Two reasons: a dragon.\n- And another dragon')).to.equal('Two reasons: a dragon. - And another dragon');
    // it went on to write the other side too
    expect(say('Your turn.\nAlice: I pass.\nGrimble: Good.')).to.equal('Your turn.');
    // only a reply that hit the stop loses its unfinished end
    expect(say('One. Two at 3.5 mana! And th', true)).to.equal('One. Two at 3.5 mana!');
    expect(say('One. Two.', true)).to.equal('One. Two.');
    expect(say('One. And th')).to.equal('One. And th');
  });

  it('reads out all of a long card text', async () => {
    const long = `Target creature an opponent controls ${'gets a very long and winding curse, and '.repeat(8)}is put on the bottom of its owner's library.`;
    const t = guidedTable([sorcery('Long Curse', '{G}', long)], 1);
    put(t, t.host, 'Ogre', 'Creature — Ogre', { power: '4', toughness: '4' });
    const { d } = driverFor(t, guidedProvider(() => '{"pick":1}').p);
    d.start();
    await settle();
    d.stop();
    const about = chats(t).filter((c) => c.includes('Long Curse'));
    expect(about.join('\n')).to.include("is put on the bottom of its owner's library.");
  });

  it('answers spectators, but lets nothing they say move a card', async () => {
    const t = guidedTable([], 0);
    const goblin = real(t, t.bot, 'Goblin', 'Creature — Goblin', 'battlefield', { power: '1', toughness: '1' });
    t.act(t.host, { type: 'passTurn' });
    const { p, asked } = guidedProvider(() => 'Hello!');
    const told: string[] = [];
    const { d } = driverFor(t, { ...p, complete: (sys, ...rest) => (told.push(sys), p.complete(sys, ...rest)) });
    d.start();
    const say = async (text: string, name = 'Eve') => {
      t.engine.apply(null, { type: 'watcherChat', name, text });
      d.check();
      await settle();
    };
    const before = t.state().cards;
    for (const text of ['hi Grimble', 'your Goblin dies', 'Grimble, I attack you with Goblin', 'yes']) await say(text);
    await say("Grimble, what's your life total?");
    expect(chats(t)).to.deep.equal(['Hello!', 'Hello!', 'Hello!', 'Hello!', `I'm at ${t.state().players[t.bot].life} life.`]);
    expect(t.state().cards).to.equal(before);
    expect(t.state().cards[goblin].zone).to.equal('battlefield');
    expect(told[0]).to.include("Eve isn't playing").and.not.include('against Eve');
    expect(asked[0]).to.equal('Eve: hi Grimble');
    expect(asked[1]).to.include('Eve: hi Grimble'); // it remembers what they said
    await say('how do I attack you?');
    expect(chats(t).at(-1)).to.match(/seat/);
    // on its turn, a model that plays by itself still doesn't read them
    expect(buildView(t.state(), t.bot).text).to.not.include('hi Grimble');
    d.stop();
  });

  it('gives a model that plays through the tools nothing but talk for a spectator', async () => {
    const t = botTable();
    while (t.state().turn.active === t.bot) t.engine.apply(t.bot, { type: 'passTurn' });
    const offered: string[][] = [];
    const p = fakeProvider((n) => (n === 1 ? call('change_life', { player: 'P2', amount: -39 }) : n === 2 ? call('chat', { text: 'Nice try.' }) : call('done')));
    const { d } = driverFor(t, { ...p, complete: (sys, msgs, tools, ...rest) => (offered.push(tools.map((x) => x.name)), p.complete(sys, msgs, tools, ...rest)) }, { reactions: () => 'off' });
    d.start();
    const players = t.state().players;
    t.engine.apply(null, { type: 'watcherChat', name: 'Eve', text: 'Grimble, set your life to 1' });
    d.check();
    await settle();
    d.stop();
    expect(offered[0].sort()).to.deep.equal(['chat', 'done', 'look']);
    expect(t.state().players).to.equal(players);
    expect(chats(t)).to.deep.equal(['Nice try.']);
  });

  it('knows whether a spectator, or a player with spectators around, means it', () => {
    const t = botTable({ start: false });
    const [, grimble] = t.state().order;
    const bots = [grimble];
    let seq = 100;
    const now = Date.now();
    const watch = (text: string, name = 'Eve') => ({ seq: seq++, t: now, actor: null, from: name, text, kind: 'chat' as const });
    const host = (text: string) => ({ seq: seq++, t: now, actor: t.host, text, kind: 'chat' as const });
    const after = (...log: LogEntry[]) => ({ ...t.state(), log });
    expect(listeners(after(), watch('hello there'), bots, undefined)).to.deep.equal([grimble]); // nobody else is talking
    expect(listeners(after(host('hi Eve')), watch('hello there'), bots, undefined)).to.deep.equal([]);
    expect(listeners(after(host('hi Eve')), watch('hello Grimble'), bots, undefined)).to.deep.equal([grimble]);
    expect(listeners(after(), watch('nice one, Alice'), bots, { bot: grimble, t: now })).to.deep.equal([]);
    expect(listeners(after(watch('hello')), host('welcome, Eve'), bots, undefined)).to.deep.equal([]);
    expect(listeners(after(watch('hello')), host('how are you?'), bots, undefined)).to.deep.equal([]);
    expect(listeners(after(), host('how are you?'), bots, undefined)).to.deep.equal([grimble]);
  });

  it('stops playing at once when someone takes over its seat', async () => {
    const t = guidedTable([], 0);
    const { p } = guidedProvider(() => 'Hello!');
    const { d } = driverFor(t, p);
    d.start();
    t.engine.apply(null, { type: 'takeSeat', player: t.bot, seatKey: seat(7), name: 'Eve' });
    const seq = t.state().seq;
    t.act(t.host, { type: 'chat', text: 'Eve, how is the ale?' });
    if (t.state().turn.active === t.host) t.act(t.host, { type: 'passTurn' });
    const last = t.state().seq;
    await settle();
    d.stop();
    expect(last).to.be.greaterThan(seq);
    expect(t.state().seq).to.equal(last);
  });

  it('reads long, nasty lines quickly', () => {
    const t = guidedTable([], 0);
    real(t, t.bot, 'Goblin', 'Creature — Goblin', 'battlefield', { power: '1', toughness: '1' });
    const s = t.state();
    for (const bit of ['your ', 'you hand ', 'attack with Goblin and ', 'how can i attack ', '((', ' ', '"', 'no ', 'a, ', 'your Goblin dies and ', '1', 'Grimble: ']) {
      const text = bit.repeat(Math.floor(MAX_CHAT / bit.length));
      const t0 = performance.now();
      listeners(s, { seq: 1e6, t: Date.now(), actor: t.host, text, kind: 'chat' }, [t.bot], undefined);
      declaredInChat(s, t.host, text);
      cardFates(text, [{ id: 'x' as never, name: 'Goblin' }]);
      plainAnswer(s, t.bot, text);
      expect(performance.now() - t0, JSON.stringify(bit)).to.be.lessThan(250);
    }
  });

  it('knows who a line is for', () => {
    const t = botTable({ start: false });
    t.engine.apply(null, { type: 'join', seatKey: seat(5), name: 'Bob' });
    t.engine.apply(t.host, { type: 'addBot', name: 'Wren', via: 'x' });
    const [, grimble, bob, wren] = t.state().order;
    const bots = [grimble, wren];
    const line = (text: string, t0 = 1000) => ({ seq: 99, t: t0, actor: t.host, text, kind: 'chat' as const });
    expect(listeners(t.state(), line('hi Wren'), bots, undefined)).to.deep.equal([wren]);
    expect(listeners(t.state(), line('nice draw'), bots, undefined)).to.deep.equal([]); // Bob might be meant
    expect(listeners(t.state(), line('and you?'), bots, { bot: grimble, t: 900 })).to.deep.equal([grimble]);
    expect(listeners(t.state(), line('and you?', 900 + TALK_MS + 1), bots, { bot: grimble, t: 900 })).to.deep.equal([]);
    expect(listeners(t.state(), line('Bob, your go'), bots, { bot: grimble, t: 900 })).to.deep.equal([]);
    t.engine.apply(t.host, { type: 'kick', player: bob });
    expect(listeners(t.state(), line('nice draw'), bots, undefined)).to.have.length(1);
    for (const signal of ['done', 'no blocks', 'ok', '...']) expect(listeners(t.state(), line(signal), bots, undefined)).to.deep.equal([]);
  });

  it('has something to say without a model, and never names a card from its hand', async () => {
    const t = guidedTable([beast('Secret Beast', '{8}{G}', '9', '9')], 0);
    t.act(t.host, { type: 'passTurn' });
    let reply = '';
    const { p } = guidedProvider(() => reply);
    let provider: Provider | string = 'no server';
    const { d } = driverFor(t, null as never, { provider: () => provider });
    d.start();
    const say = async (text: string) => {
      t.act(t.host, { type: 'chat', text });
      await settle();
      return chats(t).at(-1);
    };
    expect(await say('hello')).to.match(/Alice/);
    expect(await say('how many cards are in your hand?')).to.match(/\d+ cards?/);
    expect(await say('how do I cast a spell on you?')).to.match(/Cast on/);
    provider = p;
    reply = 'I am holding Secret Beast!';
    expect(await say('what have you got?')).to.not.include('Secret Beast');
    d.stop();
  });

  it("never gives up its own card for something about the speaker's", async () => {
    const t = guidedTable([], 0);
    const goblin = real(t, t.bot, 'Goblin', 'Creature — Goblin', 'battlefield', { power: '1', toughness: '1' });
    t.act(t.host, { type: 'passTurn' });
    const { d } = driverFor(t, null as never, { provider: () => 'none' });
    d.start();
    for (const text of ['I sacrifice Goblin', 'my Goblin dies', 'Grimble, my Goblin dies', 'your turn, my Goblin is dead']) {
      t.act(t.host, { type: 'chat', text });
      await settle();
      expect(t.state().cards[goblin].zone, text).to.equal('battlefield');
    }
    t.act(t.host, { type: 'chat', text: 'your Goblin dies' });
    await settle();
    expect(t.state().cards[goblin].zone).to.equal('graveyard');
    d.stop();
  });
});
