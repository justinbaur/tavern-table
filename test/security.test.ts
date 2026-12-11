// Regression tests for the security audit: every peer-supplied value is
// hostile until validated. Each test replays an attack against the real engine.

import { expect } from 'chai';
import type { DataConnection } from 'peerjs';
import { ActionError } from '../src/game/actions';
import { HostEngine, prepareResume } from '../src/game/host';
import { createInitialState } from '../src/game/reducer';
import type { CardDef, Deck, GameState } from '../src/game/types';
import { isSafeImageUrl, safeImage, validateIntent } from '../src/game/validate';
import { CODE_LENGTH, HOST_RX_LIMITS, newRoomCode, Receiver, seatKeyOf, send } from '../src/net/protocol';

const IMG = 'https://cards.scryfall.io/normal/front/a/b/x.jpg';
const seat = (n: number) => n.toString(16).padStart(64, '0');

function def(id: string, extra: Partial<CardDef> = {}): CardDef {
  return { id, name: id, layout: 'normal', typeLine: 'Creature — Test', cmc: 1, colorIdentity: [], faces: [{ name: id, typeLine: 'Creature — Test' }], images: [IMG], ...extra };
}

function deck(prefix: string): Deck {
  const defs = [def(`${prefix}-a`), def(`${prefix}-b`)];
  return { name: prefix, defs, entries: [{ defId: defs[0].id, qty: 30, section: 'main' }, { defId: defs[1].id, qty: 30, section: 'main' }] };
}

function lobby() {
  const engine = new HostEngine(createInitialState('Alice'), Math.random);
  engine.apply(null, { type: 'join', seatKey: seat(1), name: 'Mallory' });
  const [host, guest] = engine.state.order;
  return { engine, host, guest };
}

function playing() {
  const t = lobby();
  t.engine.apply(t.host, { type: 'setDeck', deck: deck('h') });
  t.engine.apply(t.guest, { type: 'setDeck', deck: deck('g') });
  t.engine.apply(t.host, { type: 'start' });
  for (const id of [t.host, t.guest]) t.engine.apply(id, { type: 'keep' });
  return t;
}

/** Simulate untrusted JSON from the wire (keeps own "__proto__" keys, like the network would). */
const wire = (json: string): unknown => JSON.parse(json);

describe('security: seat identity (H1)', () => {
  it('never puts a clientId in replicated state', async () => {
    const clientId = crypto.randomUUID();
    const key = await seatKeyOf(clientId);
    expect(key).to.match(/^[0-9a-f]{64}$/);
    expect(key).to.equal(await seatKeyOf(clientId));
    const engine = new HostEngine(createInitialState('Alice'), Math.random);
    engine.apply(null, { type: 'join', seatKey: key, name: 'Bob' });
    const json = JSON.stringify(engine.state);
    expect(json).not.to.contain(clientId);
    expect(json).not.to.contain('clientId');
  });

  it('only lets the host connection handler seat players', () => {
    const { engine, guest } = lobby();
    expect(() => engine.apply(guest, { type: 'join', seatKey: seat(7), name: 'Sock puppet' })).to.throw(ActionError);
    expect(engine.state.order).to.have.length(2);
  });

  it('strips legacy clientIds from resumed saves and keeps the host seat unclaimable', () => {
    const s = createInitialState('Alice');
    const legacy = {
      ...s,
      players: { ...s.players, p1: { ...s.players.p1, clientId: 'secret-host-id' } },
    } as unknown as GameState;
    const fixed = prepareResume(legacy);
    expect(JSON.stringify(fixed)).not.to.contain('secret-host-id');
    expect(fixed.players.p1.seatKey).to.equal('host');
  });
});

describe('security: action validation (H2)', () => {
  afterEach(() => {
    for (const k of ['life', 'polluted', 'startingLife']) delete (Object.prototype as Record<string, unknown>)[k];
  });

  it('rejects prototype keys as player ids', () => {
    const { engine, guest } = playing();
    for (const player of ['__proto__', 'constructor', 'prototype', 'toString']) {
      expect(() => engine.apply(guest, { type: 'life', player, delta: 5 })).to.throw(ActionError);
    }
    expect(({} as Record<string, unknown>).life).to.equal(undefined);
  });

  it('rejects prototype keys as counter kinds and card ids', () => {
    const { engine, guest } = playing();
    const mine = engine.state.players[guest].zones.hand[0];
    expect(() => engine.apply(guest, { type: 'counter', cards: [mine], kind: '__proto__', delta: 1 })).to.throw(ActionError);
    expect(() => engine.apply(guest, { type: 'playerCounter', player: guest, kind: 'constructor', delta: 1 })).to.throw(ActionError);
    expect(() => engine.apply(guest, { type: 'tap', cards: ['__proto__'], tapped: true })).to.throw(ActionError);
  });

  it('ignores __proto__ smuggled inside settings', () => {
    const { engine, host } = lobby();
    engine.apply(host, wire('{"type":"settings","settings":{"__proto__":{"polluted":1},"startingLife":30}}'));
    expect(({} as Record<string, unknown>).polluted).to.equal(undefined);
    expect(engine.state.settings.startingLife).to.equal(30);
    expect(Object.getPrototypeOf(engine.state.settings)).to.equal(Object.prototype);
  });

  it('rejects wrong types and out-of-range numbers', () => {
    const { engine, guest } = playing();
    const life = engine.state.players[guest].life;
    for (const delta of ['5', NaN, Infinity, 1.5, 1e9, null]) {
      expect(() => engine.apply(guest, { type: 'life', player: guest, delta })).to.throw(ActionError);
    }
    expect(() => engine.apply(guest, { type: 'draw', n: '3' })).to.throw(ActionError);
    expect(() => engine.apply(guest, { type: 'draw', n: 1e7 })).to.throw(ActionError);
    expect(() => engine.apply(guest, { type: 'roll', sides: 'x' })).to.throw(ActionError);
    expect(() => engine.apply(guest, { type: 'nope' })).to.throw(ActionError);
    expect(() => engine.apply(guest, 'life')).to.throw(ActionError);
    expect(engine.state.players[guest].life).to.equal(life);
  });

  it('drops fields the host resolves itself, so clients cannot rig randomness', () => {
    expect(validateIntent({ type: 'roll', sides: 20, results: [20] }, 'p2')).to.deep.equal({ type: 'roll', sides: 20 });
    expect(validateIntent({ type: 'coin', result: 'heads' }, 'p2')).to.deep.equal({ type: 'coin' });
    expect(validateIntent({ type: 'shuffle', order: ['c1'] }, 'p2')).to.deep.equal({ type: 'shuffle' });
    expect(validateIntent({ type: 'start', firstRolls: [[{ player: 'p2', value: 20 }]], perms: {} }, 'p1')).to.deep.equal({ type: 'start' });
  });

  it('drops unknown fields', () => {
    expect(validateIntent({ type: 'tap', cards: ['c1'], tapped: true, extra: 'x' }, 'p2')).to.deep.equal({ type: 'tap', cards: ['c1'], tapped: true });
  });

  it('does not let a token overwrite a real card definition', () => {
    const { engine, guest, host } = playing();
    const victim = engine.state.cards[engine.state.players[host].zones.hand[0]].defId;
    expect(() =>
      engine.apply(guest, { type: 'createToken', controller: guest, count: 1, def: def(victim, { name: 'Pwned', isToken: true }) }),
    ).to.throw(ActionError, /in use/);
    expect(engine.state.defs[victim].name).to.equal(victim);
  });
});

describe('security: untrusted images (M1)', () => {
  it('only allows https Scryfall image hosts', () => {
    expect(isSafeImageUrl(IMG)).to.equal(true);
    expect(isSafeImageUrl('https://svgs.scryfall.io/card-symbols/W.svg')).to.equal(true);
    for (const url of [
      'https://attacker.example/beacon.gif',
      'http://cards.scryfall.io/x.jpg',
      'https://cards.scryfall.io.attacker.example/x.jpg',
      'https://evilscryfall.io/x.jpg',
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      '//cards.scryfall.io/x.jpg',
    ]) {
      expect(isSafeImageUrl(url), url).to.equal(false);
    }
    expect(safeImage('https://attacker.example/x.gif')).to.equal(undefined);
  });

  it('rejects tokens and decks that carry foreign image URLs', () => {
    const { engine, guest } = playing();
    const beacon = def('beacon', { images: ['https://attacker.example/beacon.gif'] });
    expect(() => engine.apply(guest, { type: 'createToken', controller: guest, count: 1, def: beacon })).to.throw(ActionError, /image/);
    expect(engine.state.defs.beacon).to.equal(undefined);

    const l = lobby();
    const d = deck('x');
    d.defs[0] = { ...d.defs[0], images: ['https://attacker.example/beacon.gif'] };
    expect(() => l.engine.apply(l.guest, { type: 'setDeck', deck: d })).to.throw(ActionError, /image/);
  });
});

describe('security: resource limits (M2)', () => {
  it('rejects oversized and inconsistent decks', () => {
    const { engine, guest } = lobby();
    const huge = deck('x');
    huge.entries[0] = { ...huge.entries[0], qty: 250 };
    huge.entries[1] = { ...huge.entries[1], qty: 250 };
    huge.entries.push({ defId: huge.defs[0].id, qty: 1, section: 'side' });
    expect(() => engine.apply(guest, { type: 'setDeck', deck: huge })).to.throw(ActionError, /too many/);
    const orphan = deck('y');
    orphan.entries.push({ defId: 'missing', qty: 1, section: 'main' });
    expect(() => engine.apply(guest, { type: 'setDeck', deck: orphan })).to.throw(ActionError, /missing/);
    const long = { ...deck('z'), name: 'x'.repeat(10_000) };
    expect(() => engine.apply(guest, { type: 'setDeck', deck: long })).to.throw(ActionError);
  });

  /** Capture what send() would put on a data channel. */
  function frames(msg: object): string[] {
    const out: string[] = [];
    send({ open: true, send: (d: string) => out.push(d) } as unknown as DataConnection, msg as never);
    return out;
  }

  it('reassembles chunked messages and ignores replayed chunks', () => {
    const got: unknown[] = [];
    const rx = new Receiver((m) => got.push(m), HOST_RX_LIMITS);
    const msg = { t: 'chat', text: 'x'.repeat(40_000) };
    const parts = frames(msg);
    expect(parts.length).to.be.greaterThan(1);
    rx.push(parts[0]);
    rx.push(parts[0]);
    for (const p of parts.slice(1)) rx.push(p);
    expect(got).to.deep.equal([msg]);
  });

  it('refuses chunk headers that would allocate huge buffers', () => {
    const got: unknown[] = [];
    const rx = new Receiver((m) => got.push(m), HOST_RX_LIMITS);
    rx.push('Cabc|0|99999|{"t":"x"}');
    rx.push('Cabc|5|3|x');
    rx.push('Cabc|-1|3|x');
    rx.push('C|0|2|x');
    rx.push('C__proto__|0|2|x');
    expect((rx as unknown as { partial: Map<string, unknown> }).partial.size).to.equal(0);
    expect(got).to.deep.equal([]);
  });

  it('bounds the number of half-received messages', () => {
    const rx = new Receiver(() => {}, HOST_RX_LIMITS);
    for (let i = 0; i < 1000; i++) rx.push(`Cm${i}|0|2|{`);
    expect((rx as unknown as { partial: Map<string, unknown> }).partial.size).to.be.at.most(HOST_RX_LIMITS.maxPending);
  });

  it('only delivers JSON objects with a message type', () => {
    const got: unknown[] = [];
    const rx = new Receiver((m) => got.push(m));
    for (const bad of ['Mnull', 'M[1]', 'M"x"', 'M{}', 'M{oops', 'X{"t":"x"}', 42]) rx.push(bad);
    rx.push('M{"t":"resync"}');
    expect(got).to.deep.equal([{ t: 'resync' }]);
  });
});

describe('security: room codes', () => {
  it('generates 6-character codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) expect(newRoomCode()).to.match(new RegExp(`^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{${CODE_LENGTH}}$`));
  });
});
