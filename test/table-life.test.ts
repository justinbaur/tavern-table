import { readFileSync } from 'node:fs';
import { expect } from 'chai';
import type { Action } from '../src/game/actions';
import { HostEngine } from '../src/game/host';
import { AREA_H, AREA_W, TAVERN_BG, areaRects } from '../src/game/geometry';
import { createInitialState } from '../src/game/reducer';
import type { CardDef, Deck, PlayerId } from '../src/game/types';
import { candleSize, tableEvents, type TableEvent } from '../src/ui/tableEvents';
import { FLAMES, FLAME_PAD, FOAMS, FOODS, GLINTS, PILLARS, POTIONS, RUNES } from '../src/ui/tableProps';

const def = (id: string, typeLine: string, colorIdentity: string[]): CardDef => ({
  id, name: id, layout: 'normal', typeLine, cmc: 1, colorIdentity, faces: [{ name: id, typeLine }], images: [`https://cards.scryfall.io/normal/front/${id}.jpg`],
});
const defs = [def('boss', 'Legendary Creature — Dragon', ['R', 'G']), def('bolt', 'Instant', ['R']), def('bear', 'Creature — Bear', ['G']), def('forest', 'Basic Land — Forest', ['G'])];
const deck: Deck = { name: 'd', defs, entries: [{ defId: 'boss', qty: 1, section: 'commander' }, ...['bolt', 'bear', 'forest'].map((defId) => ({ defId, qty: 20, section: 'main' as const }))] };

/** A two-player game already under way; `act` returns the events its action caused. */
function game() {
  let t = 1000;
  const engine = new HostEngine(createInitialState('Alice'), () => 0.5, () => (t += 10_000));
  engine.apply(null, { type: 'join', name: 'Bob', seatKey: '1'.padStart(64, '0') });
  const [a, b] = engine.state.order;
  const act = (who: PlayerId | null, action: Action): TableEvent[] => {
    const prev = engine.state;
    engine.apply(who, action);
    return tableEvents(prev, engine.state);
  };
  act(a, { type: 'setDeck', deck });
  act(b, { type: 'setDeck', deck });
  act(a, { type: 'start' });
  act(a, { type: 'keep' });
  const began = act(b, { type: 'keep' });
  /** A card of this kind, put in the player's hand first. */
  const inHand = (who: PlayerId, defId: string) => {
    const c = Object.values(engine.state.cards).find((x) => x.defId === defId && x.owner === who && x.zone === 'library') ?? Object.values(engine.state.cards).find((x) => x.defId === defId && x.owner === who && x.zone === 'hand')!;
    if (c.zone !== 'hand') act(who, { type: 'move', cards: [c.id], to: { zone: 'hand' } });
    return c.id;
  };
  return { engine, a, b, act, began, inHand };
}
const kinds = (e: TableEvent[]) => e.map((x) => x.kind);

describe('what the animated table reacts to', () => {
  it('sees the first turn begin, and later turns', () => {
    const g = game();
    expect(kinds(g.began)).to.include('turn');
    const active = g.engine.state.turn.active!;
    const e = g.act(active, { type: 'passTurn' });
    expect(e.find((x) => x.kind === 'turn')).to.deep.equal({ kind: 'turn', player: g.engine.state.turn.active });
  });

  it('tells a spell by its colours, and ignores lands', () => {
    const g = game();
    const to = { zone: 'battlefield' as const, controller: g.a };
    expect(g.act(g.a, { type: 'move', cards: [g.inHand(g.a, 'bear')], to })).to.deep.equal([{ kind: 'cast', player: g.a, colors: ['G'], commander: false }]);
    expect(g.act(g.a, { type: 'move', cards: [g.inHand(g.a, 'bolt')], to: { zone: 'graveyard' } })).to.deep.equal([{ kind: 'cast', player: g.a, colors: ['R'], commander: false }]);
    expect(g.act(g.a, { type: 'move', cards: [g.inHand(g.a, 'forest')], to })).to.deep.equal([]);
  });

  it('knows a commander', () => {
    const g = game();
    const boss = g.engine.state.players[g.a].zones.command[0];
    const e = g.act(g.a, { type: 'move', cards: [boss], to: { zone: 'battlefield', controller: g.a } });
    expect(e).to.deep.equal([{ kind: 'cast', player: g.a, colors: ['R', 'G'], commander: true }]);
  });

  it('never gives away a face-down card: a spell and a land look the same', () => {
    const g = game();
    const to = { zone: 'battlefield' as const, controller: g.a };
    for (const id of ['bear', 'forest']) {
      const e = g.act(g.a, { type: 'move', cards: [g.inHand(g.a, id)], to, faceDown: true });
      expect(e, id).to.deep.equal([{ kind: 'cast', player: g.a, colors: [], commander: false }]);
    }
  });

  it('sees life, dice, and the last player standing', () => {
    const g = game();
    expect(g.act(g.b, { type: 'life', player: g.b, delta: -3 })).to.deep.equal([{ kind: 'life', player: g.b, delta: -3 }]);
    expect(kinds(g.act(g.a, { type: 'roll', sides: 20, count: 1 }))).to.deep.equal(['dice']);
    expect(kinds(g.act(g.b, { type: 'concede' }))).to.include('win');
  });

  it('stays quiet for an undo, and after missing something', () => {
    const g = game();
    const before = g.engine.state;
    g.act(g.a, { type: 'life', player: g.a, delta: -5 });
    expect(g.act(g.a, { type: 'undo' })).to.deep.equal([]);
    expect(tableEvents(before, g.engine.state)).to.deep.equal([]); // two steps on
    expect(tableEvents(null, before)).to.deep.equal([]);
  });
});

describe('candles follow life', () => {
  const at = (life: number, extra = {}) => candleSize({ ...Object.values(createInitialState('A').players)[0], life, ...extra }, 40);

  it('burns lower as life drops and goes out with the player', () => {
    expect(at(40)).to.equal(1);
    expect(at(20)).to.be.within(0.6, 0.9);
    expect(at(1)).to.be.within(0.4, 0.5);
    expect(at(0)).to.equal(0);
    expect(at(40, { conceded: true })).to.equal(0);
    expect(at(400)).to.be.at.most(1.15);
  });
});

describe('the pictures match where they are drawn', () => {
  const py = readFileSync(new URL('../tools/table-patches.py', import.meta.url), 'utf8');
  const rows = (name: string) => [...py.split(`${name} = [`)[1].split('\n]')[0].split(']\n')[0].matchAll(/\(([\d., ]+)\)/g)].map((m) => m[1].split(',').map(Number));

  it('candles', () => {
    expect(rows('FLAMES')).to.deep.equal(FLAMES.map((f) => [f.x, f.y, f.h, f.hw, f.below]));
    expect(py).to.include(`pad = ${FLAME_PAD}.0`);
  });
  it('whole candles for the side tables', () => {
    expect(rows('PILLARS')).to.deep.equal(PILLARS.map((p) => [p.flame, p.left, p.top, p.right, p.bottom]));
  });
  it('foam', () => {
    expect(rows('FOAMS').map((r) => r.slice(0, 2))).to.deep.equal(FOAMS.filter((f) => f.picture !== undefined).map((f) => [f.x, f.y]));
  });
  it('food stands on the bare table, clear of the mats and of what is painted there', () => {
    const k = 1344 / TAVERN_BG.w;
    const mats = Object.values(areaRects(['a', 'b', 'c', 'd'], 'a', false, 'tavern'));
    expect(mats).to.have.length(4);
    for (const { kind, x, y, r } of FOODS) {
      const gap = (px: number, py: number) => Math.hypot(px - x, py - y) - r;
      for (const m of mats) {
        const [l, t] = [(m.x - TAVERN_BG.x) * k, (m.y - TAVERN_BG.y) * k];
        expect(gap(Math.max(l, Math.min(x, l + AREA_W * k)), Math.max(t, Math.min(y, t + AREA_H * k))), `${kind} and a mat`).to.be.above(3);
      }
      for (const f of FLAMES) expect(gap(f.x, f.y - f.h / 2), `${kind} and a flame`).to.be.above(5);
      for (const [px, py] of [...GLINTS, ...FOAMS.map((f) => [f.x + f.rx, f.y] as const)]) expect(gap(px, py), kind).to.be.above(5);
      for (const [px, py] of RUNES.flat()) expect(gap(px, py), `${kind} and a rune`).to.be.above(5);
      for (const o of FOODS) if (o.x !== x) expect(gap(o.x, o.y) - o.r, 'two dishes').to.be.above(5);
      expect(Math.min(x - r, y - r, 1344 - x - r, 756 - y - r), `${kind} and the edge of the table`).to.be.above(3);
    }
  });
  it('every seat has a candle, every colour a potion, and everything is on the table', () => {
    expect(new Set(FLAMES.map((f) => f.seat.join())).size).to.equal(4);
    expect(new Set(POTIONS.map((q) => q.mana)).size).to.equal(5);
    for (const [x, y] of [...GLINTS, ...FLAMES.map((f) => [f.x, f.y] as const)]) {
      expect(x).to.be.within(0, 1344);
      expect(y).to.be.within(0, 756);
    }
  });
});
