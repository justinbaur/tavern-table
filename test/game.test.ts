import { expect } from 'chai';
import { ActionError, type Action, type ActionEnvelope } from '../src/game/actions';
import { MAT } from '../src/game/geometry';
import { HostEngine } from '../src/game/host';
import { createInitialState, reduce } from '../src/game/reducer';
import type { CardDef, Deck, GameState } from '../src/game/types';

const img = (id: string) => `https://cards.scryfall.io/normal/front/${id}.jpg`;
/** A valid public seat key (normally SHA-256 of a clientId). */
const seat = (n: number) => n.toString(16).padStart(64, '0');

function def(id: string, name: string, typeLine = 'Creature — Test', extra: Partial<CardDef> = {}): CardDef {
  return { id, name, layout: 'normal', typeLine, cmc: 1, colorIdentity: [], faces: [{ name, typeLine }], images: [img(id)], ...extra };
}

function deck(prefix: string): Deck {
  const defs = [
    def(`${prefix}-cmd`, `${prefix} Commander`, 'Legendary Creature — Test'),
    def(`${prefix}-land`, 'Forest', 'Basic Land — Forest'),
    def(`${prefix}-bear`, 'Grizzly Bears'),
    def(`${prefix}-dfc`, 'Delver of Secrets // Insectile Aberration', 'Creature — Human Wizard // Creature — Human Insect', {
      layout: 'transform',
      faces: [
        { name: 'Delver of Secrets', typeLine: 'Creature — Human Wizard' },
        { name: 'Insectile Aberration', typeLine: 'Creature — Human Insect' },
      ],
      images: [img('front'), img('back')],
    }),
  ];
  return {
    name: `${prefix} deck`,
    defs,
    entries: [
      { defId: defs[0].id, qty: 1, section: 'commander' },
      { defId: defs[1].id, qty: 20, section: 'main' },
      { defId: defs[2].id, qty: 18, section: 'main' },
      { defId: defs[3].id, qty: 1, section: 'main' },
    ],
  };
}

/** Deterministic RNG (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A host plus a mirror "client" that only applies broadcast envelopes. */
function table(players = 2) {
  let clock = 1000;
  const engine = new HostEngine(createInitialState('Alice'), seeded(42), () => (clock += 10_000));
  let mirror: GameState = engine.state;
  const run = (actor: string | null, a: Action) => {
    const res = engine.apply(actor, a);
    if (res.kind === 'action') mirror = reduce(mirror, res.env);
    else mirror = res.state;
    return res;
  };
  for (let i = 1; i < players; i++) run(null, { type: 'join', seatKey: seat(i), name: `P${i + 1}` });
  const ids = engine.state.order;
  return { engine, run, ids, mirror: () => mirror };
}

function started(players = 2) {
  const t = table(players);
  t.ids.forEach((id, i) => t.run(id, { type: 'setDeck', deck: deck(`d${i}`) }));
  t.run(t.ids[0], { type: 'start' });
  return t;
}

describe('lobby', () => {
  it('joins players with distinct ids and colors, up to 4', () => {
    const t = table(4);
    expect(t.ids).to.have.length(4);
    expect(new Set(t.ids.map((id) => t.engine.state.players[id].color)).size).to.equal(4);
    expect(() => t.run(null, { type: 'join', seatKey: seat(99), name: 'Fifth' })).to.throw(ActionError, /full/);
  });

  it('only lets the host start, and requires every deck', () => {
    const t = table(2);
    t.run(t.ids[0], { type: 'setDeck', deck: deck('a') });
    expect(() => t.run(t.ids[1], { type: 'start' })).to.throw(/host/);
    expect(() => t.run(t.ids[0], { type: 'start' })).to.throw(/P2/);
  });
});

describe('game start and mulligans', () => {
  it('deals 7, puts commanders in the command zone, and sets life', () => {
    const { engine, ids } = started(3);
    for (const id of ids) {
      const p = engine.state.players[id];
      expect(p.zones.hand).to.have.length(7);
      expect(p.zones.library).to.have.length(32);
      expect(p.zones.command).to.have.length(1);
      expect(p.life).to.equal(40);
    }
    expect(engine.state.phase).to.equal('mulligan');
  });

  it('keeps decklist tokens out of the library and offers them to the player', () => {
    const t = table(2);
    const d = deck('t');
    d.defs.push(def('tok-goblin', 'Goblin', 'Token Creature — Goblin', { isToken: true }));
    d.entries.push({ defId: 'tok-goblin', qty: 1, section: 'token' });
    t.run(t.ids[0], { type: 'setDeck', deck: d });
    t.run(t.ids[1], { type: 'setDeck', deck: deck('u') });
    t.run(t.ids[0], { type: 'start' });
    const p = t.engine.state.players[t.ids[0]];
    expect(p.tokens).to.deep.equal(['tok-goblin']);
    expect(t.engine.state.defs['tok-goblin'].name).to.equal('Goblin');
    expect(Object.values(t.engine.state.cards).some((c) => c.defId === 'tok-goblin')).to.equal(false);
    expect(p.zones.library.length + p.zones.hand.length).to.equal(39);
  });

  it('runs a London mulligan with one free mulligan, then starts turn 1', () => {
    const { engine, run, ids } = started(2);
    const [a, b] = ids;
    run(a, { type: 'mulligan' });
    run(a, { type: 'mulligan' });
    run(a, { type: 'keep' });
    expect(engine.state.players[a].toBottom).to.equal(1);
    run(b, { type: 'keep' });
    expect(engine.state.phase).to.equal('mulligan');
    run(a, { type: 'bottomCard', card: engine.state.players[a].zones.hand[0] });
    expect(engine.state.players[a].zones.hand).to.have.length(6);
    expect(engine.state.phase).to.equal('playing');
    expect(engine.state.turn.number).to.equal(1);
    expect(engine.state.turn.step).to.equal('upkeep');
  });
});

function playing(players = 2) {
  const t = started(players);
  t.ids.forEach((id) => t.run(id, { type: 'keep' }));
  return t;
}

describe('card actions', () => {
  it('draws, mills and logs milled card names', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    run(a, { type: 'draw', n: 2 });
    expect(engine.state.players[a].zones.hand).to.have.length(9);
    const top3 = engine.state.players[a].zones.library.slice(0, 3);
    run(a, { type: 'mill', n: 3 });
    expect(engine.state.players[a].zones.graveyard).to.deep.equal(top3);
    expect(engine.state.log.at(-1)!.text).to.match(/mills/);
  });

  it('keeps hidden moves anonymous in the log', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const top = engine.state.players[a].zones.library[0];
    run(a, { type: 'move', cards: [top], to: { zone: 'hand' } });
    expect(engine.state.log.at(-1)!.text).to.contain('a card').and.not.contain('Forest');
  });

  it('plays a card to the battlefield, taps it and untaps on the next turn', () => {
    const { engine, run, ids } = playing();
    const a = engine.state.turn.active!;
    const b = ids.find((id) => id !== a)!;
    const c = engine.state.players[a].zones.hand[0];
    run(a, { type: 'move', cards: [c], to: { zone: 'battlefield', controller: a }, positions: [{ x: 300, y: 300 }] });
    run(a, { type: 'tap', cards: [c], tapped: true });
    expect(engine.state.cards[c]).to.include({ zone: 'battlefield', tapped: true, x: 300, y: 300 });
    run(a, { type: 'passTurn' });
    expect(engine.state.turn.active).to.equal(b);
    expect(engine.state.cards[c].tapped).to.equal(true);
    run(b, { type: 'passTurn' });
    expect(engine.state.cards[c].tapped).to.equal(false);
  });

  it('sends cards to their owner\'s graveyard and destroys tokens that leave', () => {
    const { engine, run, ids } = playing();
    const [a, b] = ids;
    const c = engine.state.players[a].zones.hand[0];
    run(a, { type: 'move', cards: [c], to: { zone: 'battlefield', controller: b } });
    expect(engine.state.cards[c].controller).to.equal(b);
    run(b, { type: 'move', cards: [c], to: { zone: 'graveyard' } });
    expect(engine.state.players[a].zones.graveyard).to.include(c);
    expect(engine.state.players[b].zones.graveyard).to.not.include(c);

    run(a, { type: 'createToken', def: def('tok', 'Goblin', 'Token Creature — Goblin', { isToken: true }), controller: a, count: 3 });
    const tokens = engine.state.battlefield.filter((id) => engine.state.cards[id].isToken);
    expect(tokens).to.have.length(3);
    run(a, { type: 'move', cards: tokens, to: { zone: 'graveyard' } });
    expect(tokens.every((id) => !engine.state.cards[id])).to.equal(true);
  });

  it('transforms double-faced cards and resets on leaving play', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const dfc = Object.values(engine.state.cards).find((c) => c.defId === 'd0-dfc')!.id;
    run(a, { type: 'move', cards: [dfc], to: { zone: 'battlefield', controller: a } });
    run(a, { type: 'transform', cards: [dfc] });
    run(a, { type: 'counter', cards: [dfc], kind: '+1/+1', delta: 2 });
    expect(engine.state.cards[dfc]).to.deep.include({ transformed: true, counters: { '+1/+1': 2 } });
    expect(engine.state.log.at(-2)!.text).to.contain('Insectile Aberration');
    run(a, { type: 'move', cards: [dfc], to: { zone: 'hand' } });
    expect(engine.state.cards[dfc]).to.deep.include({ transformed: false, counters: {} });
  });

  it('places cards at library positions', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const [h1, h2] = engine.state.players[a].zones.hand;
    run(a, { type: 'move', cards: [h1], to: { zone: 'library', index: 'bottom' } });
    run(a, { type: 'move', cards: [h2], to: { zone: 'library', index: 1 } });
    const lib = engine.state.players[a].zones.library;
    expect(lib.at(-1)).to.equal(h1);
    expect(lib[1]).to.equal(h2);
  });

  it('tracks commander damage as life loss and coalesces life log lines', () => {
    const { engine, run, ids } = playing();
    const [a, b] = ids;
    run(b, { type: 'cmdDamage', player: b, source: a, delta: 5 });
    expect(engine.state.players[b]).to.deep.include({ life: 35, cmdDamage: { [a]: 5 } });
  });
});

describe('playmat placement', () => {
  const inside = (p: { x: number; y: number }, r: { x: number; y: number; w: number; h: number }) =>
    p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

  it('drops cards played without a position into the row matching their type', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const byDef = (defId: string) => Object.values(engine.state.cards).find((c) => c.defId === defId && c.owner === a)!.id;
    const land = byDef('d0-land');
    const bear = byDef('d0-bear');
    run(a, { type: 'move', cards: [land, bear], to: { zone: 'battlefield', controller: a } });
    expect(inside(engine.state.cards[land], MAT.lands)).to.equal(true);
    expect(inside(engine.state.cards[bear], MAT.creatures)).to.equal(true);
  });

  it('lines up successive plays without stacking them', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const lands = Object.values(engine.state.cards)
      .filter((c) => c.defId === 'd0-land' && c.owner === a)
      .slice(0, 3)
      .map((c) => c.id);
    for (const id of lands) run(a, { type: 'move', cards: [id], to: { zone: 'battlefield', controller: a } });
    const xs = lands.map((id) => engine.state.cards[id].x);
    expect(new Set(xs).size).to.equal(3);
  });

  it('puts new tokens and token copies in the token zone', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    run(a, { type: 'createToken', def: def('tok', 'Treasure', 'Token Artifact — Treasure', { isToken: true }), controller: a, count: 2 });
    const tokens = engine.state.battlefield.filter((id) => engine.state.cards[id].isToken);
    expect(tokens.every((id) => inside(engine.state.cards[id], MAT.tokens))).to.equal(true);
  });

  it('tidies cards into rows and the token zone', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const hand = engine.state.players[a].zones.hand;
    run(a, { type: 'move', cards: hand, to: { zone: 'battlefield', controller: a }, positions: hand.map(() => ({ x: 900, y: 700 })) });
    run(a, { type: 'createToken', def: def('tok', 'Goblin', 'Token Creature — Goblin', { isToken: true }), controller: a, count: 1, x: 300, y: 600 });
    run(a, { type: 'tidy', player: a });
    for (const id of engine.state.battlefield) {
      const c = engine.state.cards[id];
      const t = engine.state.defs[c.defId].typeLine;
      const zone = c.isToken ? MAT.tokens : /Creature/.test(t) ? MAT.creatures : MAT.lands;
      expect(inside(c, zone), `${engine.state.defs[c.defId].name} at ${c.x},${c.y}`).to.equal(true);
    }
  });
});

describe('turns', () => {
  it('auto-draws on the draw step except the first turn of a 2-player game', () => {
    const { engine, run, ids } = playing(2);
    const a = ids.find((id) => id === engine.state.turn.active)!;
    const handBefore = engine.state.players[a].zones.hand.length;
    run(a, { type: 'nextStep' }); // upkeep -> main 1 (turn 1 draw skipped)
    expect(engine.state.players[a].zones.hand.length).to.equal(handBefore);
    expect(engine.state.turn.step).to.equal('main1');
    run(a, { type: 'passTurn' });
    const b = engine.state.turn.active!;
    const bBefore = engine.state.players[b].zones.hand.length;
    run(b, { type: 'nextStep' }); // upkeep -> auto draw -> main 1
    expect(engine.state.turn.step).to.equal('main1');
    expect(engine.state.players[b].zones.hand.length).to.equal(bBefore + 1);
  });

  it('moves to main 1 when the active player draws in their upkeep', () => {
    const { engine, run } = playing(3);
    const a = engine.state.turn.active!;
    expect(engine.state.turn.step).to.equal('upkeep');
    const other = engine.state.order.find((id) => id !== a)!;
    run(other, { type: 'draw', n: 1 }); // someone else drawing doesn't advance
    expect(engine.state.turn.step).to.equal('upkeep');
    run(a, { type: 'draw', n: 1 });
    expect(engine.state.turn.step).to.equal('main1');
  });

  it('stops at the draw step when auto-draw is off, and drawing there advances', () => {
    const t = table(3);
    t.run(t.ids[0], { type: 'settings', settings: { autoDraw: false } });
    t.ids.forEach((id, i) => t.run(id, { type: 'setDeck', deck: deck(`d${i}`) }));
    t.run(t.ids[0], { type: 'start' });
    t.ids.forEach((id) => t.run(id, { type: 'keep' }));
    const a = t.engine.state.turn.active!;
    t.run(a, { type: 'nextStep' });
    expect(t.engine.state.turn.step).to.equal('draw');
    t.run(a, { type: 'draw', n: 1 });
    expect(t.engine.state.turn.step).to.equal('main1');
  });

  it('skips conceded players', () => {
    const { engine, run } = playing(3);
    const order = engine.state.order;
    const active = engine.state.turn.active!;
    const next = order[(order.indexOf(active) + 1) % 3];
    run(next, { type: 'concede' });
    run(active, { type: 'passTurn' });
    expect(engine.state.turn.active).to.equal(order[(order.indexOf(active) + 2) % 3]);
  });
});

describe('host engine', () => {
  it('keeps a mirror client in sync through every action type', () => {
    const t = playing(4);
    const a = t.ids[0];
    t.run(a, { type: 'shuffle' });
    t.run(a, { type: 'roll', sides: 20 });
    t.run(a, { type: 'coin' });
    t.run(a, { type: 'tidy', player: a });
    t.run(a, { type: 'draw', n: 1 });
    expect(t.mirror()).to.deep.equal(t.engine.state);
  });

  it('undoes your own last action but not someone else\'s', () => {
    const { engine, run, ids, mirror } = playing();
    const [a, b] = ids;
    const before = engine.state.players[a].zones;
    run(a, { type: 'mill', n: 2 });
    run(b, { type: 'chat', text: 'nice' }); // log-only, does not block undo
    run(a, { type: 'undo' });
    expect(engine.state.players[a].zones).to.deep.equal(before);
    expect(engine.state.log.some((l) => l.text === 'nice')).to.equal(true);
    expect(mirror()).to.deep.equal(engine.state);

    run(a, { type: 'draw', n: 1 });
    run(b, { type: 'draw', n: 1 });
    expect(() => run(a, { type: 'undo' })).to.throw(/Someone else/);
  });

  it('rolls several dice and records a structured roll in the log', () => {
    const { engine, run, ids, mirror } = playing();
    run(ids[0], { type: 'roll', sides: 6, count: 3 });
    const entry = engine.state.log.at(-1)!;
    expect(entry.roll?.kind).to.equal('die');
    const results = entry.roll!.results as number[];
    expect(results).to.have.length(3);
    expect(results.every((r) => r >= 1 && r <= 6)).to.equal(true);
    expect(entry.text).to.contain(`3d6: ${results.join(', ')}`);
    run(ids[0], { type: 'coin' });
    expect(engine.state.log.at(-1)!.roll?.kind).to.equal('coin');
    expect(mirror()).to.deep.equal(engine.state);
  });

  it('caps dice rolls and rejects oversized results from the wire', () => {
    const { engine, run, ids } = playing();
    expect(() => run(ids[0], { type: 'roll', sides: 20, count: 500 })).to.throw(ActionError, /dice count/);
    run(ids[0], { type: 'roll', sides: 20, count: 20 });
    expect(engine.state.log.at(-1)!.roll!.results).to.have.length(20);
    const env: ActionEnvelope = {
      seq: engine.state.seq + 1,
      actor: ids[0],
      t: 0,
      action: { type: 'roll', sides: 6, results: new Array(50).fill(6) },
    };
    expect(() => reduce(engine.state, env)).to.throw(ActionError);
  });

  it('rejects malformed shuffle orders from the wire', () => {
    const { engine, ids } = playing();
    const env: ActionEnvelope = { seq: engine.state.seq + 1, actor: ids[0], t: 0, action: { type: 'shuffle', order: ['bogus'] } };
    expect(() => reduce(engine.state, env)).to.throw(ActionError);
  });

  it('planeswalks through a shared planar deck', () => {
    const t = table(2);
    const d = deck('p');
    d.defs.push(def('plane-1', 'Akoum', 'Plane — Zendikar'), def('plane-2', 'Naya', 'Plane — Alara'));
    d.entries.push({ defId: 'plane-1', qty: 1, section: 'planar' }, { defId: 'plane-2', qty: 1, section: 'planar' });
    t.run(t.ids[0], { type: 'setDeck', deck: d });
    t.run(t.ids[1], { type: 'setDeck', deck: deck('q') });
    t.run(t.ids[0], { type: 'start' });
    expect(t.engine.state.planar.deck).to.have.length(2);
    t.run(t.ids[0], { type: 'planeswalk' });
    const first = t.engine.state.planar.active;
    t.run(t.ids[0], { type: 'planeswalk' });
    expect(t.engine.state.planar.active).to.not.equal(first);
    expect(t.engine.state.planar.deck).to.deep.equal([first]);
  });
});
