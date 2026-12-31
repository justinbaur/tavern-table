import { expect } from 'chai';
import { ActionError, type Action, type ActionEnvelope } from '../src/game/actions';
import { AREA_H, AREA_W, CARD_H, CARD_W, DIE_SIZE, MAT, TAVERN_BG, areaRects, tableBounds, type Rect, areaToDieOnCard, areaToWorld, dieOnCardToArea, worldToArea } from '../src/game/geometry';
import { HostEngine } from '../src/game/host';
import { normalizeCounterKind, parsePtKind, ptBonus } from '../src/game/counters';
import { clockText, durationText, playedFor, skipAway } from '../src/game/clock';
import { createInitialState, reduce } from '../src/game/reducer';
import { rollForFirst } from '../src/game/resolve';
import { visibleTiles } from '../src/ui/tableTiles';
import { MAX_BOARD_DICE, type CardDef, type Deck, type FirstRollRound, type GameState, type Settings } from '../src/game/types';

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
  it('starts a new table from the host\'s saved defaults, ignoring junk', () => {
    const s = createInitialState('Alice', JSON.parse('{"startingLife":20,"upkeep":true,"autoDraw":"yes","__proto__":{"x":1}}'));
    expect(s.settings).to.deep.equal({ startingLife: 20, freeMulligan: true, autoDraw: true, upkeep: true, tableFlip: false });
    expect(s.players[s.hostId].life).to.equal(20);
    expect(createInitialState('Bob').settings.upkeep).to.equal(false);
  });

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

describe('rolling for first player', () => {
  /** Feeds rollForFirst exact d20 faces (1–20) in order. */
  const faces = (...vals: number[]) => () => (vals.shift()! - 1) / 20 + 0.001;

  it('rolls a d20 each and re-rolls only the tied highest', () => {
    const rounds = rollForFirst(['a', 'b', 'c'], faces(17, 17, 4, 9, 12));
    expect(rounds).to.deep.equal([
      [{ player: 'a', value: 17 }, { player: 'b', value: 17 }, { player: 'c', value: 4 }],
      [{ player: 'a', value: 9 }, { player: 'b', value: 12 }],
    ]);
  });

  it('starts with the highest roller and logs every die for the table animation', () => {
    const { engine, mirror } = started(3);
    const entry = engine.state.log.find((l) => l.roll?.kind === 'first')!;
    const rounds = (entry.roll as { rounds: FirstRollRound[] }).rounds;
    expect(rounds[0].map((r) => r.player)).to.deep.equal(engine.state.order);
    const last = rounds.at(-1)!;
    const top = Math.max(...last.map((r) => r.value));
    expect(last.filter((r) => r.value === top)).to.have.length(1);
    expect(engine.state.turn.active).to.equal(last.find((r) => r.value === top)!.player);
    expect(engine.state.log.at(-1)!.text).to.match(/goes first/);
    expect(mirror()).to.deep.equal(engine.state);
  });

  it('rejects rolls that do not add up', () => {
    const t = table(2);
    t.ids.forEach((id, i) => t.run(id, { type: 'setDeck', deck: deck(`d${i}`) }));
    const [a, b] = t.ids;
    const envFor = (firstRolls: FirstRollRound[]): ActionEnvelope => ({
      seq: t.engine.state.seq + 1,
      actor: a,
      t: 0,
      action: { type: 'start', perms: { [a]: [...Array(39).keys()], [b]: [...Array(39).keys()] }, planarPerm: [], firstRolls },
    });
    const bad: FirstRollRound[][] = [
      [], // no rolls
      [[{ player: a, value: 20 }]], // someone didn't roll
      [[{ player: a, value: 5 }, { player: b, value: 5 }]], // unresolved tie
      [[{ player: a, value: 21 }, { player: b, value: 3 }]], // not a d20
      [[{ player: a, value: 9 }, { player: b, value: 3 }], [{ player: a, value: 1 }]], // a decided round wasn't last
      [[{ player: a, value: 9 }, { player: b, value: 9 }], [{ player: a, value: 2 }, { player: 'p9', value: 1 }]], // wrong re-rollers
    ];
    for (const rolls of bad) expect(() => reduce(t.engine.state, envFor(rolls)), JSON.stringify(rolls)).to.throw(ActionError);
    const ok = reduce(t.engine.state, envFor([[{ player: a, value: 9 }, { player: b, value: 9 }], [{ player: a, value: 2 }, { player: b, value: 11 }]]));
    expect(ok.turn.active).to.equal(b);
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
    // no upkeep by default, and the starting player skips their first draw
    expect(engine.state.turn.step).to.equal('main1');
  });
});

function playing(players = 2, settings: Partial<Settings> = {}) {
  const t = table(players);
  if (Object.keys(settings).length) t.run(t.ids[0], { type: 'settings', settings });
  t.ids.forEach((id, i) => t.run(id, { type: 'setDeck', deck: deck(`d${i}`) }));
  t.run(t.ids[0], { type: 'start' });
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

describe('table layout', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('seats the mats inside the tavern painting without overlapping, two players on the diagonal', () => {
    const rects = Object.values(areaRects(order, 'a', false, 'tavern'));
    for (const r of rects) {
      expect(r.x).to.be.at.least(TAVERN_BG.x);
      expect(r.y).to.be.at.least(TAVERN_BG.y);
      expect(r.x + r.w).to.be.at.most(TAVERN_BG.x + TAVERN_BG.w);
      expect(r.y + r.h).to.be.at.most(TAVERN_BG.y + TAVERN_BG.h);
    }
    const overlap = (p: Rect, q: Rect) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
    for (const [i, p] of rects.entries()) for (const q of rects.slice(i + 1)) expect(overlap(p, q)).to.equal(false);
    // you're bottom-left; a lone opponent sits top-right, across the table
    const two = areaRects(['a', 'b'], 'a', true, 'tavern');
    expect(two.a.y).to.be.above(two.b.y);
    expect(two.a.x).to.be.below(two.b.x);
    expect(two.b.flipped).to.equal(true);
    // the whole table fits the painting there, and the mats on plain wood
    expect(tableBounds(areaRects(order, 'a', false, 'tavern'), 'tavern')).to.deep.equal(TAVERN_BG);
    expect(tableBounds(areaRects(['a'], 'a'), 'plain')).to.deep.include({ w: AREA_W, h: AREA_H });
  });

  it('keeps every mat facing the viewer by default', () => {
    expect(Object.values(areaRects(order, 'b')).every((r) => !r.flipped)).to.equal(true);
  });

  it('flips the far row when viewed across the table, from any seat', () => {
    const rects = areaRects(order, 'c', true);
    const far = Object.entries(rects).filter(([, r]) => r.flipped).map(([id]) => id);
    expect(rects.c.flipped).to.equal(false);
    expect(far.sort()).to.deep.equal(['a', 'd']);
    expect(areaRects(['a', 'b'], 'a', true).b.flipped).to.equal(true);
    expect(areaRects(['a'], 'a', true).a.flipped).to.equal(false);
  });

  it('converts card positions to and from a flipped area', () => {
    const area = areaRects(['a', 'b'], 'a', true).b;
    const top = areaToWorld(area, 0, 0, CARD_W, CARD_H);
    // a card at the mat's local top-left shows at the world bottom-right
    expect(top).to.deep.equal({ x: area.x + AREA_W - CARD_W, y: area.y + AREA_H - CARD_H });
    expect(worldToArea(area, top.x, top.y, CARD_W, CARD_H)).to.deep.equal({ x: 0, y: 0 });
    const near = areaRects(['a', 'b'], 'a', true).a;
    expect(worldToArea(near, near.x + 30, near.y + 40)).to.deep.equal({ x: 30, y: 40 });
  });
});

describe('table painting tiles', () => {
  const view = { w: 1600, h: 900 };
  /** A camera centred on a world point. */
  const at = (x: number, y: number, zoom: number) => ({ zoom, x: view.w / 2 - x * zoom, y: view.h / 2 - y * zoom });
  const mid = { x: TAVERN_BG.w / 2, y: TAVERN_BG.h / 2 };
  const levels = (zoom: number, dpr = 1) => [...new Set(visibleTiles(at(mid.x, mid.y, zoom), view, dpr).map((t) => t.id.split('/')[0]))];

  it('uses sharper tiles the further in you are, and sooner on a dense screen', () => {
    expect(levels(0.25)).to.deep.equal([]); // the base picture is enough
    expect(levels(1)).to.deep.equal(['4']);
    expect(levels(2)).to.deep.equal(['4', '8']); // the blurrier ones stay underneath while the others load
    expect(levels(1, 2)).to.deep.equal(['4', '8']);
  });

  it('covers everything in view and nothing far outside it', () => {
    for (const [x, y] of [[mid.x, mid.y], [0, 0], [TAVERN_BG.w, TAVERN_BG.h], [700, 2000]]) {
      const cam = at(x, y, 2);
      const sharp = visibleTiles(cam, view, 1).filter((t) => t.id.startsWith('8/'));
      for (const [px, py] of [[0, 0], [799, 449], [1599, 899], [0, 899], [1599, 0]]) {
        const w = { x: (px - cam.x) / cam.zoom, y: (py - cam.y) / cam.zoom };
        const inside = w.x >= 0 && w.y >= 0 && w.x < TAVERN_BG.w && w.y < TAVERN_BG.h;
        expect(sharp.some((t) => w.x >= t.x && w.x < t.x + t.w && w.y >= t.y && w.y < t.y + t.h)).to.equal(inside);
      }
      expect(sharp.length).to.be.at.most(9);
    }
    expect(visibleTiles(at(-9000, -9000, 2), view, 1)).to.deep.equal([]);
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

  it('puts new tokens in the row for their type', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    run(a, { type: 'createToken', def: def('tok', 'Treasure', 'Token Artifact — Treasure', { isToken: true }), controller: a, count: 2 });
    run(a, { type: 'createToken', def: def('gob', 'Goblin', 'Token Creature — Goblin', { isToken: true }), controller: a, count: 1 });
    const of = (defId: string) => engine.state.battlefield.map((id) => engine.state.cards[id]).filter((c) => c.defId === defId);
    expect(of('tok').every((c) => inside(c, MAT.other))).to.equal(true);
    expect(of('gob').every((c) => inside(c, MAT.creatures))).to.equal(true);
  });

  it('tidies cards into type rows, tokens included, with tokens after the cards', () => {
    const { engine, run, ids } = playing();
    const a = ids[0];
    const hand = engine.state.players[a].zones.hand;
    run(a, { type: 'move', cards: hand, to: { zone: 'battlefield', controller: a }, positions: hand.map(() => ({ x: 900, y: 700 })) });
    run(a, { type: 'createToken', def: def('tok', 'Goblin', 'Token Creature — Goblin', { isToken: true }), controller: a, count: 1, x: 300, y: 600 });
    run(a, { type: 'tidy', player: a });
    for (const id of engine.state.battlefield) {
      const c = engine.state.cards[id];
      const t = engine.state.defs[c.defId].typeLine;
      const zone = /Creature/.test(t) ? MAT.creatures : MAT.lands;
      expect(inside(c, zone), `${engine.state.defs[c.defId].name} at ${c.x},${c.y}`).to.equal(true);
    }
    const creatures = engine.state.battlefield.map((id) => engine.state.cards[id]).filter((c) => inside(c, MAT.creatures));
    const goblin = creatures.find((c) => c.isToken)!;
    // the token sits after every real creature on its line
    expect(creatures.filter((c) => !c.isToken && c.y === goblin.y).every((c) => c.x < goblin.x)).to.equal(true);
  });
});

describe('turns', () => {
  it('skips the upkeep step by default and waits in the draw step for a manual draw', () => {
    const { engine, run } = playing(3);
    const a = engine.state.turn.active!;
    // 3 players: the starting player draws on turn 1, but not automatically
    expect(engine.state.players[a].zones.hand.length).to.equal(7);
    expect(engine.state.turn.step).to.equal('draw');
    run(a, { type: 'draw', n: 1 }); // drawing in the draw step moves on to main 1
    expect(engine.state.players[a].zones.hand.length).to.equal(8);
    expect(engine.state.turn.step).to.equal('main1');
    run(a, { type: 'passTurn' });
    const b = engine.state.turn.active!;
    expect(engine.state.players[b].zones.hand.length).to.equal(7);
    expect(engine.state.turn.step).to.equal('draw');
    run(b, { type: 'nextStep' }); // Next skips the draw without drawing
    expect(engine.state.players[b].zones.hand.length).to.equal(7);
    expect(engine.state.turn.step).to.equal('main1');
    // walking the steps never lands in upkeep
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      run(b, { type: 'nextStep' });
      seen.push(engine.state.turn.step);
    }
    expect(seen).to.deep.equal(['combat', 'main2', 'end', 'draw']); // end -> next player's turn opens on draw
  });

  it('can be switched to stop in the upkeep step, by the host only, mid-game too', () => {
    const { engine, run, ids, mirror } = playing(3);
    expect(() => run(ids[1], { type: 'settings', settings: { upkeep: true } })).to.throw(/host/);
    run(ids[0], { type: 'settings', settings: { upkeep: true } });
    expect(engine.state.settings.upkeep).to.equal(true);
    expect(mirror().settings.upkeep).to.equal(true);
    expect(engine.state.log.at(-1)!.text).to.match(/upkeep step on/);
    // other settings stay locked once the game has started
    expect(() => run(ids[0], { type: 'settings', settings: { startingLife: 20 } })).to.throw(/started/);
    run(engine.state.turn.active!, { type: 'passTurn' });
    expect(engine.state.turn.step).to.equal('upkeep');
  });

  it('auto-draws on the draw step except the first turn of a 2-player game', () => {
    const { engine, run, ids } = playing(2, { upkeep: true });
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
    const { engine, run } = playing(3, { upkeep: true });
    const a = engine.state.turn.active!;
    expect(engine.state.turn.step).to.equal('upkeep');
    const other = engine.state.order.find((id) => id !== a)!;
    run(other, { type: 'draw', n: 1 }); // someone else drawing doesn't advance
    expect(engine.state.turn.step).to.equal('upkeep');
    run(a, { type: 'draw', n: 1 });
    expect(engine.state.turn.step).to.equal('main1');
  });

  it('stops at the draw step when auto-draw is off, and drawing there advances', () => {
    const t = playing(3, { autoDraw: false, upkeep: true });
    const a = t.engine.state.turn.active!;
    t.run(a, { type: 'nextStep' });
    expect(t.engine.state.turn.step).to.equal('draw');
    t.run(a, { type: 'draw', n: 1 });
    expect(t.engine.state.turn.step).to.equal('main1');
  });

  it('times the game: from the start until one player is left, unless that is put right', () => {
    let now = 1_000_000;
    const engine = new HostEngine(createInitialState('Alice'), Math.random, () => now);
    const alice = engine.state.hostId;
    engine.apply(null, { type: 'join', seatKey: '1'.repeat(64), name: 'Bob' });
    const bob = engine.state.order[1];
    const cards = { name: 'x', defs: [{ id: 'f', name: 'Forest', layout: 'normal', typeLine: 'Basic Land — Forest', cmc: 0, colorIdentity: [], faces: [{ name: 'Forest', typeLine: 'Basic Land — Forest' }], images: [] }], entries: [{ defId: 'f', qty: 20, section: 'main' }] };
    for (const id of [alice, bob]) engine.apply(id, { type: 'setDeck', deck: cards });
    now += 600_000; // waiting in the lobby isn't playing
    expect(playedFor(engine.state, now)).to.equal(null);
    engine.apply(alice, { type: 'start' });
    now += 60_000;
    for (const id of [alice, bob]) engine.apply(id, { type: 'keep' });
    now += 71 * 60_000;
    expect(playedFor(engine.state, now)).to.equal(72 * 60_000);
    engine.apply(bob, { type: 'concede' });
    expect(engine.state.log.find((e) => e.text.startsWith('🏆'))!.text).to.match(/The game took 1h 12m, 1 turn\.$/);
    now += 5000;
    expect(playedFor(engine.state, now)).to.equal(72 * 60_000); // it stopped
    engine.apply(bob, { type: 'undo' });
    expect(playedFor(engine.state, now)).to.equal(72 * 60_000 + 5000);
    engine.apply(bob, { type: 'life', player: bob, delta: -40 });
    expect(engine.state.clock!.end).to.equal(now);
    engine.apply(bob, { type: 'life', player: bob, delta: 5 });
    expect(engine.state.clock).to.not.have.property('end');

    // a night with the page closed doesn't count
    const morning = now + 8 * 3_600_000;
    expect(playedFor(skipAway(engine.state, now, morning), morning)).to.equal(playedFor(engine.state, now));
    expect(skipAway(engine.state, morning, now)).to.equal(engine.state); // a clock that was set back
    expect([0, 59_000, 247_000, 4_325_000].map(clockText)).to.deep.equal(['0:00', '0:59', '4:07', '1:12:05']);
    expect([0, 59_000, 247_000, 4_325_000].map(durationText)).to.deep.equal(['under a minute', 'under a minute', '4m', '1h 12m']);
    const { clock: _none, ...old } = engine.state;
    expect(playedFor(old, now)).to.equal(null); // a save from before the timer
  });

  it('skips players who are out: 0 life, 10 poison or 21 commander damage', () => {
    const { engine, run } = playing(4);
    const order = engine.state.order;
    const active = engine.state.turn.active!;
    const seat = (k: number) => order[(order.indexOf(active) + k) % 4];
    run(active, { type: 'life', player: seat(1), delta: -40 });
    expect(engine.state.log.at(-1)!.text).to.match(/is out \(0 life\)/);
    run(active, { type: 'playerCounter', player: seat(2), kind: 'poison', delta: 10 });
    run(active, { type: 'passTurn' });
    expect(engine.state.turn.active).to.equal(seat(3));
    // 21 from one commander knocks the last opponent out too, leaving a winner
    run(seat(3), { type: 'cmdDamage', player: seat(3), source: active, delta: 21 });
    expect(engine.state.log.at(-1)!.text).to.match(new RegExp(`^🏆 ${engine.state.players[active].name} is the last one standing! The game took .+, 2 turns\\.$`));
    run(seat(3), { type: 'passTurn' });
    expect(engine.state.turn.active).to.equal(active);
  });

  it('brings a player back if their life is put right', () => {
    const { engine, run } = playing(3);
    const order = engine.state.order;
    const active = engine.state.turn.active!;
    const next = order[(order.indexOf(active) + 1) % 3];
    run(active, { type: 'life', player: next, delta: -40 });
    run(active, { type: 'life', player: next, delta: 5 }); // oops, that was a mis-click
    expect(engine.state.log.at(-1)!.text).to.match(/is back in the game/);
    run(active, { type: 'passTurn' });
    expect(engine.state.turn.active).to.equal(next);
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

describe('power/toughness counters', () => {
  it('reads asymmetric counters and writes them one canonical way', () => {
    expect(parsePtKind('+1/+0')).to.deep.equal({ p: 1, t: 0 });
    expect(parsePtKind('+0/+2')).to.deep.equal({ p: 0, t: 2 });
    expect(parsePtKind('-1/-0')).to.deep.equal({ p: -1, t: 0 });
    expect(parsePtKind('charge')).to.equal(null);
    expect(parsePtKind('1/1')).to.equal(null); // no sign: could be a name
    expect(parsePtKind('+0/+0')).to.equal(null);
    expect(normalizeCounterKind('+1/0')).to.equal('+1/+0');
    expect(normalizeCounterKind(' -1 / 0 ')).to.equal('-1/-0');
    expect(normalizeCounterKind('+2/-1')).to.equal('+2/-1');
    expect(normalizeCounterKind(' oil ')).to.equal('oil');
  });

  it('adds every P/T counter into the bonus', () => {
    expect(ptBonus({ '+1/+1': 2, '+1/+0': 3, '-0/-1': 1, charge: 4 })).to.deep.equal({ p: 5, t: 1 });
  });

  it('stacks the same counter however it was typed', () => {
    const { engine, run, ids } = playing(2);
    const bear = Object.values(engine.state.cards).find((c) => c.defId === 'd0-bear')!.id;
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    run(ids[0], { type: 'counter', cards: [bear], kind: '+1/0', delta: 1 });
    run(ids[0], { type: 'counter', cards: [bear], kind: '+1/+0', delta: 2 });
    expect(engine.state.cards[bear].counters).to.deep.equal({ '+1/+0': 3 });
    expect(engine.state.log.at(-1)!.text).to.contain('+1/+0 counters');
  });
});

describe('ability markers', () => {
  const onField = () => {
    const t = playing(2);
    const [a] = t.ids;
    const bears = Object.values(t.engine.state.cards).filter((c) => c.defId === 'd0-bear').slice(0, 2).map((c) => c.id);
    t.run(a, { type: 'move', cards: bears, to: { zone: 'battlefield', controller: a } });
    return { ...t, a, bears };
  };

  it('marks a whole selection at once, using the menu spelling, and logs it', () => {
    const { engine, run, a, bears, mirror } = onField();
    run(a, { type: 'ability', cards: bears, ability: 'trample', on: true });
    run(a, { type: 'ability', cards: [bears[0]], ability: 'Lifelink', on: true });
    expect(engine.state.cards[bears[0]].abilities).to.deep.equal(['Trample', 'Lifelink']);
    expect(engine.state.cards[bears[1]].abilities).to.deep.equal(['Trample']);
    expect(engine.state.log.at(-2)!.text).to.equal('Alice gives 2 cards trample');
    expect(engine.state.log.at(-1)!.text).to.equal('Alice gives Grizzly Bears lifelink');
    // adding one it already has changes nothing (and logs nothing)
    const before = engine.state.log.length;
    run(a, { type: 'ability', cards: [bears[0]], ability: 'TRAMPLE', on: true });
    expect(engine.state.log.length).to.equal(before);
    expect(mirror().cards[bears[0]].abilities).to.deep.equal(['Trample', 'Lifelink']);
  });

  it('removes one, clears all, and keeps custom names', () => {
    const { engine, run, a, bears } = onField();
    run(a, { type: 'ability', cards: [bears[0]], ability: 'Protection from red', on: true });
    run(a, { type: 'ability', cards: [bears[0]], ability: 'Flying', on: true });
    run(a, { type: 'ability', cards: [bears[0]], ability: 'flying', on: false });
    expect(engine.state.cards[bears[0]].abilities).to.deep.equal(['Protection from red']);
    run(a, { type: 'clearAbilities', cards: bears });
    expect(engine.state.cards[bears[0]].abilities).to.deep.equal([]);
  });

  it('drops the markers when the card leaves the battlefield', () => {
    const { engine, run, a, bears } = onField();
    run(a, { type: 'ability', cards: [bears[0]], ability: 'Haste', on: true });
    run(a, { type: 'move', cards: [bears[0]], to: { zone: 'hand' } });
    run(a, { type: 'move', cards: [bears[0]], to: { zone: 'battlefield', controller: a } });
    expect(engine.state.cards[bears[0]].abilities).to.deep.equal([]);
  });

  it('caps markers per card and rejects odd names from the wire', () => {
    const { run, a, bears } = onField();
    for (let i = 0; i < 12; i++) run(a, { type: 'ability', cards: [bears[0]], ability: `Custom ${i}`, on: true });
    expect(() => run(a, { type: 'ability', cards: [bears[0]], ability: 'One more', on: true })).to.throw(ActionError, /at most 12/);
    expect(() => run(a, { type: 'ability', cards: [bears[0]], ability: '<img src=x>', on: true })).to.throw(ActionError);
    expect(() => run(a, { type: 'ability', cards: [bears[0]], ability: '__proto__', on: true })).to.throw(ActionError);
  });
});

describe('declaring an attack', () => {
  const creature = (id: string, oracleText = '') =>
    def(id, id, 'Token Creature — Test', { isToken: true, faces: [{ name: id, typeLine: 'Token Creature — Test', power: '2', toughness: '2', oracleText }] });

  it('taps the attackers but not vigilant ones, and logs who attacks whom', () => {
    const { engine, run, ids } = playing(2);
    const [a, b] = ids;
    for (const d of [creature('Bear'), creature('Knight', 'Flying, vigilance'), creature('Hunter', 'Whenever this creature attacks a creature with vigilance, draw a card.')]) {
      run(a, { type: 'createToken', def: d, controller: a, count: 1 });
    }
    const cards = [...engine.state.battlefield];
    run(a, { type: 'attack', cards, player: b });
    expect(cards.map((id) => engine.state.cards[id].tapped)).to.deep.equal([true, false, true]);
    const entry = engine.state.log.at(-1)!;
    expect(entry.text).to.match(/attacks .* with Bear, Knight and Hunter/);
    expect(entry.attack).to.deep.equal({ defender: b, cards });
    // one undo takes it all back, and says which action it was
    run(a, { type: 'undo' });
    expect(cards.some((id) => engine.state.cards[id].tapped)).to.equal(false);
    expect(engine.state.log.at(-1)!.undoes).to.equal(entry.seq);
  });

  it("refuses other players' creatures, non-creatures, yourself and players who are out", () => {
    const { engine, run, ids } = playing(3);
    const [a, b, c] = ids;
    run(a, { type: 'createToken', def: creature('Bear'), controller: a, count: 1 });
    const bear = engine.state.battlefield[0];
    expect(() => run(b, { type: 'attack', cards: [bear], player: a })).to.throw(ActionError, /another player/);
    expect(() => run(a, { type: 'attack', cards: [bear], player: a })).to.throw(ActionError, /yourself/);
    const land = engine.state.players[a].zones.hand.find((id) => /Land/.test(engine.state.defs[engine.state.cards[id].defId].typeLine))!;
    run(a, { type: 'move', cards: [land], to: { zone: 'battlefield', controller: a } });
    expect(() => run(a, { type: 'attack', cards: [bear, land], player: b })).to.throw(ActionError, /Only creatures/);
    run(c, { type: 'concede' });
    expect(() => run(a, { type: 'attack', cards: [bear], player: c })).to.throw(ActionError, /out of the game/);
  });
});

describe('casting a spell on someone', () => {
  const token = (name: string, typeLine: string) => def(name, name, typeLine, { isToken: true, faces: [{ name, typeLine }] });
  const spell = { id: 'zap', name: 'Zap', layout: 'normal', typeLine: 'Instant', cmc: 1, colorIdentity: [], images: [], faces: [{ name: 'Zap', typeLine: 'Instant' }] };

  /** Turn a card of theirs into an instant, in their hand. */
  function withSpell(faces = spell.faces, typeLine = spell.typeLine) {
    const g = playing(3);
    const [a] = g.ids;
    const id = g.engine.state.players[a].zones.hand[0];
    const s = structuredClone(g.engine.state);
    s.defs.zap = { ...spell, typeLine, faces };
    s.cards[id].defId = 'zap';
    g.engine.load(s);
    return { ...g, id };
  }

  it('puts the spell in the graveyard and says who and what it is on; one undo takes it back', () => {
    const { engine, run, ids, id } = withSpell();
    const [a, b, c] = ids;
    run(b, { type: 'createToken', def: token('Bear', 'Token Creature — Bear'), controller: b, count: 1 });
    const bear = engine.state.battlefield[0];
    run(a, { type: 'aim', card: id, players: [c], cards: [bear] });
    expect(engine.state.cards[id].zone).to.equal('graveyard');
    const entry = engine.state.log.at(-1)!;
    expect(entry.text).to.match(/casts Zap on .* and .*'s Bear/);
    expect(entry.aim).to.deep.equal({ card: id, players: [c], cards: [bear] });
    // its next target
    run(a, { type: 'aim', card: id, players: [b], cards: [] });
    expect(engine.state.log.at(-1)!.text).to.match(/aims Zap at/);
    run(a, { type: 'undo' });
    run(a, { type: 'undo' });
    expect(engine.state.cards[id].zone).to.equal('hand');
  });

  it('exiles an Adventure, and leaves a permanent where it is', () => {
    const { engine, run, ids, id } = withSpell([{ name: 'Giant', typeLine: 'Creature — Giant' }, { name: 'Stomp', typeLine: 'Instant — Adventure' }], 'Creature — Giant // Instant — Adventure');
    const [a, b] = ids;
    run(a, { type: 'aim', card: id, players: [b], cards: [] });
    expect(engine.state.cards[id].zone).to.equal('exile');
    expect(engine.state.log.at(-1)!.text).to.match(/casts Stomp on/);
    run(a, { type: 'move', cards: [id], to: { zone: 'battlefield', controller: a } });
    run(a, { type: 'aim', card: id, players: [b], cards: [] });
    expect(engine.state.cards[id].zone).to.equal('battlefield');
    expect(engine.state.log.at(-1)!.text).to.match(/aims Zap at/);
  });

  it("refuses other people's spells, cards still in a library, hidden targets and too many of them", () => {
    const { engine, run, ids, id } = withSpell();
    const [a, b, c] = ids;
    const theirs = engine.state.players[b].zones.hand[0];
    expect(() => run(b, { type: 'aim', card: id, players: [a], cards: [] })).to.throw(ActionError, /another player/);
    expect(() => run(a, { type: 'aim', card: engine.state.players[a].zones.library[0], players: [b], cards: [] })).to.throw(ActionError, /library/);
    expect(() => run(a, { type: 'aim', card: id, players: [], cards: [theirs] })).to.throw(ActionError, /battlefield/);
    expect(() => run(a, { type: 'aim', card: id, players: [], cards: [] })).to.throw(ActionError, /target/);
    expect(() => run(a, { type: 'aim', card: id, players: [a], cards: [] })).to.throw(ActionError, /another player/);
    expect(() => run(a, { type: 'aim', card: id, players: [], cards: Array(50).fill(theirs) })).to.throw(ActionError, /targets/);
    run(c, { type: 'concede' });
    expect(() => run(a, { type: 'aim', card: id, players: [c], cards: [] })).to.throw(ActionError, /out of the game/);
    // a face-down target stays a secret
    run(b, { type: 'move', cards: [theirs], to: { zone: 'battlefield', controller: b }, faceDown: true });
    run(a, { type: 'aim', card: id, players: [], cards: [theirs] });
    const entry = engine.state.log.at(-1)!;
    expect(entry.text).to.match(/face-down card/);
    expect(entry.cards).to.deep.equal(['zap']);
  });
});

describe('hands off other players\' boards', () => {
  it('rejects acting on cards you neither own nor control', () => {
    const { engine, run, ids } = playing(2);
    const [a, b] = ids;
    const theirs = engine.state.players[b].zones.hand[0];
    run(b, { type: 'move', cards: [theirs], to: { zone: 'battlefield', controller: b } });
    for (const act of [
      { type: 'tap', cards: [theirs], tapped: true },
      { type: 'move', cards: [theirs], to: { zone: 'graveyard' } },
      { type: 'counter', cards: [theirs], kind: '+1/+1', delta: 1 },
      { type: 'ability', cards: [theirs], ability: 'Flying', on: true },
      { type: 'sick', cards: [theirs], sick: true },
      { type: 'flip', cards: [theirs] },
      { type: 'cloneCard', card: theirs },
      { type: 'reveal', cards: [engine.state.players[b].zones.library[0]] },
    ] as Action[]) {
      expect(() => run(a, act), act.type).to.throw(ActionError, /another player/);
    }
    expect(engine.state.cards[theirs]).to.include({ zone: 'battlefield', tapped: false });
  });

  it('rejects looking at their library, tidying their side, or making tokens there', () => {
    const { run, ids } = playing(2);
    const [a, b] = ids;
    expect(() => run(a, { type: 'peek', zone: 'library', owner: b, kind: 'look', n: 1 })).to.throw(ActionError, /library/);
    expect(() => run(a, { type: 'peek', zone: 'library', owner: b, kind: 'search' })).to.throw(ActionError);
    expect(() => run(a, { type: 'tidy', player: b })).to.throw(ActionError, /own battlefield/);
    const goblin = def('tok', 'Goblin', 'Token Creature — Goblin', { isToken: true });
    expect(() => run(a, { type: 'createToken', def: goblin, controller: b, count: 1 })).to.throw(ActionError, /own battlefield/);
    // public zones and your own library are fine
    run(a, { type: 'peek', zone: 'graveyard', owner: b, kind: 'view' });
    run(a, { type: 'peek', zone: 'library', owner: a, kind: 'look', n: 2 });
  });

  it('still lets you hand over your own card, and the new controller handles it', () => {
    const { engine, run, ids } = playing(2);
    const [a, b] = ids;
    const mine = engine.state.players[a].zones.hand[0];
    run(a, { type: 'move', cards: [mine], to: { zone: 'battlefield', controller: b } });
    expect(engine.state.cards[mine].controller).to.equal(b);
    // now it's theirs to tap; the owner can't touch it while they control it
    expect(() => run(a, { type: 'tap', cards: [mine], tapped: true })).to.throw(ActionError);
    run(b, { type: 'tap', cards: [mine], tapped: true });
    // life and commander damage stay open to everyone
    run(a, { type: 'life', player: b, delta: -3 });
    expect(engine.state.players[b].life).to.equal(37);
  });
});

describe("fixing an AI player's board", () => {
  function withBot() {
    const t = table(2);
    const [a, b] = t.ids;
    t.run(a, { type: 'addBot', name: 'Grimble', via: 'x' });
    const bot = t.engine.state.order[2];
    for (const id of [a, b, bot]) t.run(id, { type: 'setDeck', deck: deck(id.slice(0, 4)) });
    t.run(a, { type: 'start' });
    for (const id of [a, b, bot]) t.run(id, { type: 'keep' });
    const out = t.engine.state.players[bot].zones.hand.find((id) => t.engine.state.defs[t.engine.state.cards[id].defId].name !== 'Forest')!;
    t.run(bot, { type: 'move', cards: [out], to: { zone: 'battlefield', controller: bot } });
    const fix = (action: Action, player = bot, who = a) => t.run(who, { type: 'correct', player, action });
    return { ...t, a, b, bot, out, fix };
  }

  it('lets the host move and change its cards, says so in the log, and can be undone', () => {
    const { engine, run, mirror, a, bot, out, fix } = withBot();
    fix({ type: 'tap', cards: [out], tapped: true });
    fix({ type: 'counter', cards: [out], kind: '+1/+1', delta: 2 });
    expect(engine.state.cards[out]).to.deep.include({ tapped: true, counters: { '+1/+1': 2 } });
    fix({ type: 'move', cards: [out], to: { zone: 'graveyard' } });
    expect(engine.state.players[bot].zones.graveyard).to.deep.equal([out]);
    const entry = engine.state.log.at(-1)!;
    expect(entry.actor).to.equal(a);
    expect(entry.text).to.match(/Alice corrects: .*Grimble.*graveyard/);
    expect(mirror()).to.deep.equal(engine.state);
    run(a, { type: 'undo' });
    expect(engine.state.cards[out].zone).to.equal('battlefield');
  });

  it('draws, tidies and makes tokens for it', () => {
    const { engine, bot, fix } = withBot();
    const hand = engine.state.players[bot].zones.hand.length;
    fix({ type: 'draw', n: 1 });
    expect(engine.state.players[bot].zones.hand).to.have.length(hand + 1);
    fix({ type: 'createToken', def: def('tok', 'Goblin', 'Token Creature — Goblin', { isToken: true }), controller: bot, count: 2 });
    fix({ type: 'tidy', player: bot });
    expect(engine.state.battlefield.filter((id) => engine.state.cards[id].controller === bot)).to.have.length(3);
  });

  it("is for the host only, never on a person's board, and never reaches hidden cards", () => {
    const { engine, a, b, bot, out, fix } = withBot();
    const tap: Action = { type: 'tap', cards: [out], tapped: true };
    expect(() => fix(tap, bot, b)).to.throw(ActionError, /host/i);
    const theirs = engine.state.players[b].zones.hand[0];
    expect(() => fix({ type: 'move', cards: [theirs], to: { zone: 'graveyard' } }, b)).to.throw(ActionError, /Only AI players/);
    const { hand, library } = engine.state.players[bot].zones;
    for (const id of [hand[0], library[0]]) expect(() => fix({ type: 'move', cards: [id], to: { zone: 'graveyard' } })).to.throw(ActionError, /can't see/);
    // someone else's cards stay off limits, as they are for the bot
    const mine = engine.state.players[a].zones.command[0];
    expect(() => fix({ type: 'move', cards: [mine], to: { zone: 'exile' } })).to.throw(ActionError, /another player/);
    for (const no of [{ type: 'revealHand' }, { type: 'peek', zone: 'library', owner: bot, kind: 'look', n: 3 }, { type: 'reveal', cards: [out] }, { type: 'correct', player: bot, action: tap }, { type: 'undo' }, { type: 'concede' }]) {
      expect(() => fix(no as Action), no.type).to.throw(ActionError);
    }
  });
});

describe('table flip', () => {
  it('is off by default, and when on it only logs (the board is untouched)', () => {
    const { engine, run, ids, mirror } = playing(2);
    const [a, b] = ids;
    expect(() => run(a, { type: 'flipTable' })).to.throw(ActionError, /turned off/);
    run(a, { type: 'settings', settings: { tableFlip: true } });
    const before = { cards: engine.state.cards, players: engine.state.players, battlefield: engine.state.battlefield };
    run(b, { type: 'flipTable' });
    expect(engine.state.log.at(-1)).to.include({ fx: 'tableFlip', actor: b });
    expect(engine.state.log.at(-1)!.text).to.contain('┻━┻');
    expect({ cards: engine.state.cards, players: engine.state.players, battlefield: engine.state.battlefield }).to.deep.equal(before);
    expect(mirror()).to.deep.equal(engine.state);
  });

  it('has a cooldown so it can\'t be spammed', () => {
    // the test clock advances 10s per action, the same as the cooldown
    const { run, ids } = playing(2, { tableFlip: true });
    run(ids[0], { type: 'flipTable' });
    run(ids[1], { type: 'flipTable' }); // 10s later: allowed
    const env: ActionEnvelope = { seq: 0, actor: ids[0], t: 0, action: { type: 'flipTable' } };
    const t = playing(2, { tableFlip: true });
    t.run(ids[0], { type: 'flipTable' });
    const last = t.engine.state.log.at(-1)!;
    expect(() => reduce(t.engine.state, { ...env, seq: t.engine.state.seq + 1, t: last.t + 3000 })).to.throw(ActionError, /settling/);
  });
});

describe('summoning-sickness tilt', () => {
  const cardOf = (s: GameState, defId: string) => Object.values(s.cards).find((c) => c.defId === defId && c.zone !== 'command')!.id;

  it('is set by hand, survives taps and other players turns, and straightens on its controller untap', () => {
    const { engine, run, ids, mirror } = playing(2);
    const bear = cardOf(engine.state, 'd0-bear');
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    expect(engine.state.cards[bear].sick).to.equal(false); // nothing enters tilted on its own
    run(ids[0], { type: 'sick', cards: [bear], sick: true });
    expect(mirror().cards[bear].sick).to.equal(true);
    run(ids[0], { type: 'tap', cards: [bear], tapped: true });
    run(ids[0], { type: 'tap', cards: [bear], tapped: false });
    expect(engine.state.cards[bear].sick).to.equal(true);
    run(ids[0], { type: 'sick', cards: [bear], sick: false });
    expect(engine.state.cards[bear].sick).to.equal(false);
  });

  it("straightens at the start of its controller's turn, not anyone else's", () => {
    const { engine, run, ids, mirror } = playing(2);
    const bear = cardOf(engine.state, 'd0-bear');
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    run(ids[0], { type: 'sick', cards: [bear], sick: true });
    // pass until it is the other player's turn: the bear stays tilted
    while (engine.state.turn.active !== ids[1]) run(engine.state.turn.active!, { type: 'passTurn' });
    expect(engine.state.cards[bear].sick).to.equal(true);
    run(ids[1], { type: 'passTurn' });
    expect(engine.state.turn.active).to.equal(ids[0]);
    expect(mirror().cards[bear]).to.include({ tapped: false, sick: false });
  });

  it('straightens with Untap all', () => {
    const { engine, run, ids } = playing(2);
    const bear = cardOf(engine.state, 'd0-bear');
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    run(ids[0], { type: 'sick', cards: [bear], sick: true });
    run(ids[0], { type: 'untapAll' });
    expect(engine.state.cards[bear].sick).to.equal(false);
  });

  it('resets when the card leaves the battlefield', () => {
    const { engine, run, ids } = playing(2);
    const bear = cardOf(engine.state, 'd0-bear');
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    run(ids[0], { type: 'sick', cards: [bear], sick: true });
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'hand' } });
    expect(engine.state.cards[bear].sick).to.equal(false);
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    expect(engine.state.cards[bear].sick).to.equal(false);
  });
});

describe('dice on the table', () => {
  const cardOf = (s: GameState, defId: string) => Object.values(s.cards).find((c) => c.defId === defId && c.zone !== 'command')!.id;
  const onlyDie = (s: GameState) => Object.values(s.dice ?? {})[0];

  it('throws a loose die with a random number, and moving it keeps the number', () => {
    const { engine, run, ids, mirror } = playing(2);
    run(ids[0], { type: 'addDie', sides: 20, x: 600, y: 400, value: 20 } as Action); // a client can't pick the number
    const d = onlyDie(engine.state);
    expect(d).to.include({ owner: ids[0], sides: 20, x: 600, y: 400, rolls: 1 });
    expect(d.value).to.be.within(1, 20);
    expect(engine.state.log.at(-1)!.text).to.match(/puts a d20 on the table, rolling \d+/);
    run(ids[0], { type: 'moveDie', die: d.id, x: 900, y: 100 });
    expect(mirror().dice![d.id]).to.include({ x: 900, y: 100, value: d.value, rolls: 1 });
    // loose dice stay on the mat
    run(ids[0], { type: 'moveDie', die: d.id, x: -500, y: 9999 });
    expect(engine.state.dice![d.id]).to.include({ x: 0, y: AREA_H - DIE_SIZE });
  });

  it('rolls with the host picking the number, and sets the face by hand within the die', () => {
    const { engine, run, ids, mirror } = playing(2);
    run(ids[0], { type: 'addDie', sides: 6, x: 600, y: 400 });
    const id = onlyDie(engine.state).id;
    run(ids[0], { type: 'rollDie', die: id, value: 6 } as Action);
    expect(engine.state.dice![id].rolls).to.equal(2);
    expect(engine.state.dice![id].value).to.be.within(1, 6);
    expect(engine.state.log.at(-1)!.text).to.match(/rolls a d6: \d/);
    run(ids[0], { type: 'setDie', die: id, value: 4 });
    run(ids[0], { type: 'setDie', die: id, value: 5 });
    expect(mirror().dice![id]).to.include({ value: 5, rolls: 2 });
    expect(engine.state.log.at(-1)!.text).to.match(/turns a d6 to 5/);
    expect(engine.state.log.filter((l) => /turns a d6/.test(l.text))).to.have.length(1); // quick changes share a line
    expect(() => run(ids[0], { type: 'setDie', die: id, value: 7 })).to.throw(/only goes up to 6/);
  });

  it('sits on a card as a counter starting at 1, rides along, and is left behind when the card goes', () => {
    const { engine, run, ids, mirror } = playing(2);
    const bear = cardOf(engine.state, 'd0-bear');
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] }, positions: [{ x: 400, y: 100 }] });
    run(ids[0], { type: 'addDie', sides: 6, x: 10, y: 20, on: bear });
    const id = onlyDie(engine.state).id;
    expect(engine.state.dice![id]).to.include({ value: 1, on: bear, x: 10, y: 20 });
    expect(engine.state.log.at(-1)!.text).to.match(/puts a d6 on Grizzly Bears$/);
    // moving the card around its own battlefield keeps the die on it
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] }, positions: [{ x: 700, y: 300 }] });
    expect(engine.state.dice![id].on).to.equal(bear);
    // to the graveyard: the die stays where the card was
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'graveyard' } });
    expect(mirror().dice![id]).to.include({ x: 710, y: 320 }).and.not.have.property('on');
  });

  it('is left behind when its card changes control, and only sits on its owner’s cards', () => {
    const { engine, run, ids } = playing(2);
    const bear = cardOf(engine.state, 'd0-bear');
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[0] } });
    run(ids[0], { type: 'addDie', sides: 6, x: 0, y: 0, on: bear });
    const id = onlyDie(engine.state).id;
    run(ids[0], { type: 'move', cards: [bear], to: { zone: 'battlefield', controller: ids[1] } });
    expect(engine.state.dice![id].on).to.equal(undefined);
    // now it's theirs: neither a new die nor a moved one can go on it
    expect(() => run(ids[0], { type: 'moveDie', die: id, x: 0, y: 0, on: bear })).to.throw(/your own battlefield cards/);
    expect(() => run(ids[0], { type: 'addDie', sides: 6, x: 0, y: 0, on: bear })).to.throw(/your own battlefield cards/);
  });

  it('a token leaving the battlefield leaves its die behind', () => {
    const { engine, run, ids } = playing(2);
    run(ids[0], { type: 'createToken', def: { id: 'tok', name: 'Goblin', layout: 'token', typeLine: 'Token Creature — Goblin', cmc: 0, colorIdentity: [], faces: [{ name: 'Goblin', typeLine: 'Token Creature — Goblin' }], images: [] }, controller: ids[0], count: 1 });
    const tok = Object.values(engine.state.cards).find((c) => c.isToken)!.id;
    run(ids[0], { type: 'addDie', sides: 6, x: 0, y: 0, on: tok });
    run(ids[0], { type: 'move', cards: [tok], to: { zone: 'graveyard' } });
    expect(engine.state.cards[tok]).to.equal(undefined);
    expect(onlyDie(engine.state).on).to.equal(undefined);
  });

  it("is hands off: other players can't move, roll, set or pick up your dice", () => {
    const { engine, run, ids } = playing(2);
    run(ids[0], { type: 'addDie', sides: 20, x: 600, y: 400 });
    const id = onlyDie(engine.state).id;
    for (const a of [
      { type: 'moveDie', die: id, x: 0, y: 0 },
      { type: 'rollDie', die: id },
      { type: 'setDie', die: id, value: 3 },
      { type: 'removeDie', die: id },
    ] as Action[]) expect(() => run(ids[1], a)).to.throw(/another player's die/);
    run(ids[0], { type: 'removeDie', die: id });
    expect(engine.state.dice).to.deep.equal({});
    expect(engine.state.log.at(-1)!.text).to.match(/picks up a d20/);
  });

  it(`caps each player at ${MAX_BOARD_DICE} dice`, () => {
    const { run, ids } = playing(2);
    for (let i = 0; i < MAX_BOARD_DICE; i++) run(ids[0], { type: 'addDie', sides: 6, x: i * 50, y: 400 });
    expect(() => run(ids[0], { type: 'addDie', sides: 6, x: 0, y: 0 })).to.throw(/at most/);
    run(ids[1], { type: 'addDie', sides: 6, x: 0, y: 0 }); // the cap is per player
  });

  it('turns a die with its card when the card is tapped, and back again', () => {
    const card = { x: 400, y: 100, tapped: false };
    const off = { x: 60, y: 10 };
    const upright = dieOnCardToArea(card, off);
    expect(upright).to.deep.equal({ x: 460, y: 110 });
    const tapped = dieOnCardToArea({ ...card, tapped: true }, off);
    // tapping turns the card 90° clockwise: the top-right corner swings to the bottom-right
    expect(tapped.x).to.be.above(upright.x);
    expect(tapped.y).to.be.above(upright.y);
    const back = areaToDieOnCard({ ...card, tapped: true }, tapped.x, tapped.y);
    expect(back.x).to.be.closeTo(off.x, 1e-9);
    expect(back.y).to.be.closeTo(off.y, 1e-9);
    // a die dropped way off a card is pulled back onto it
    expect(areaToDieOnCard(card, 0, 0)).to.deep.equal({ x: -DIE_SIZE / 2, y: -DIE_SIZE / 2 });
    expect(areaToDieOnCard(card, 9999, 9999)).to.deep.equal({ x: CARD_W - DIE_SIZE / 2, y: CARD_H - DIE_SIZE / 2 });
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
    const results = (entry.roll as { results: number[] }).results;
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
    expect((engine.state.log.at(-1)!.roll as { results: number[] }).results).to.have.length(20);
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
