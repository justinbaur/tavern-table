// Plays whole games between AI players with no UI, network or waiting: the real
// BotDriver and HostEngine around a stub table. Used to catch stalls and
// crashes, and to compare who answers the guided questions.
//
// At a real table people carry out what a bot asks for in chat ("Alice's Bear:
// destroy it, please"). Here `judge` does the common cases and records the rest.

import { ActionError, type Action } from '../../src/game/actions';
import { HostEngine } from '../../src/game/host';
import { hasKeyword, isCommander } from '../../src/game/keywords';
import { createInitialState } from '../../src/game/reducer';
import type { Rng } from '../../src/game/resolve';
import { isOut } from '../../src/game/status';
import type { CardDef, CardId, Deck, GameState, PlayerId } from '../../src/game/types';
import { creaturesOf, threat, wiped, wipeOf } from '../../src/bot/autopilot';
import { BotDriver } from '../../src/bot/driver';
import { manaSources, manaTotal } from '../../src/bot/mana';
import { ptNums } from '../../src/bot/options';
import type { Completion, Provider } from '../../src/bot/providers';
import { frontFace, isLand } from '../../src/bot/view';

/** Who answers a seat's questions: always option 1 (as with no model), a random option, or a model. */
export type Policy = { label: string; answer: 'first' | 'random' | Provider };

export interface SimSeat {
  deck: Deck;
  policy: Policy;
}

export interface SeatStats {
  turns: number;
  attacks: number;
  /** Turns with a creature that could have attacked but no attack. */
  heldBack: number;
  /** Mana left untapped at the end of its turns, with a spell still in hand. */
  unspent: number;
  questions: number;
  /** Questions answered with something other than option 1. */
  offBook: number;
  /** Runs at card text the code can't read. */
  hardCards: number;
  /** …after which it told the table it had done nothing. */
  gaveUp: number;
  refused: number;
  modelErrors: number;
  /** Time spent waiting for a model: on questions, and on card texts (several requests each). */
  questionMs: number;
  cardMs: number;
}

export interface SimResult {
  /** Seat index, or null when nobody won. */
  winner: number | null;
  end: 'won' | 'turn limit' | 'stuck' | 'out of time';
  turns: number;
  seats: SeatStats[];
  /** Announcements the judge couldn't carry out. */
  undone: string[];
  errors: string[];
}

export function seeded(seed: number): Rng {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stands in for the Scryfall lookup: "Saproling 1/1" is a creature, "Treasure" an artifact. */
export function madeUpToken(name: string): CardDef {
  const pt = /^(.*?)\s+(\d+)\/(\d+)$/.exec(name);
  const bare = pt?.[1] || name;
  const typeLine = pt ? `Token Creature — ${bare}` : `Token Artifact — ${bare}`;
  const id = `sim-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const oracleText = bare === 'Treasure' ? '{T}, Sacrifice this token: Add one mana of any color.' : undefined;
  return { id, name: bare, layout: 'token', typeLine, cmc: 0, colorIdentity: [], images: [], isToken: true, faces: [{ name: bare, typeLine, oracleText, power: pt?.[2], toughness: pt?.[3] }] };
}

const NAMES = ['Ada', 'Bram', 'Cleo', 'Dov'];
const EMPTY: Completion = { text: '', toolCalls: [], stop: 'end' };
const nameOf = (s: GameState, id: CardId) => (s.defs[s.cards[id]?.defId] ? frontFace(s.defs[s.cards[id].defId], s.cards[id].transformed).name : '');

/** Do what a bot's chat line asks of the others. Null when it asks nothing, false when it's beyond us. */
export function judge(s: GameState, from: PlayerId, text: string, act: (as: PlayerId, a: Action) => void): boolean | null {
  const others = s.order.filter((id) => id !== from && !isOut(s.players[id]));
  const bury = (ids: CardId[], zone: 'graveyard' | 'exile' | 'hand') => {
    for (const id of ids) act(s.cards[id].controller, { type: 'move', cards: [id], to: { zone: zone !== 'hand' && isCommander(s, s.cards[id]) ? 'command' : zone } });
  };
  /** "Blood Artist (3 times): …" */
  const times = Number(/^[^:]*? \((\d+) times\)/.exec(text)?.[1] ?? 1);
  const tough = (id: CardId) => hasKeyword(s.defs[s.cards[id].defId], s.cards[id], 'Indestructible');

  const ask = /^(.+?) on (.+): (.+?) (\S+(?: and \S+)*), please do that\.$/.exec(text);
  if (ask) {
    const [, , all, effect] = ask;
    // "Ada's Bear and my Elf": the bot sees to its own
    const parts = all.split(/ and (?=my |\S+'s )/).filter((x) => !x.startsWith('my '));
    if (parts.length > 1) return parts.map((x) => judge(s, from, `It on ${x}: ${effect} ${/^\S+?(?='s )/.exec(x)?.[0] ?? x}, please do that.`, act)).every(Boolean);
    const on = parts[0] ?? '';
    const who = ask[4].split(' and ')[0];
    const pid = s.order.find((id) => s.players[id].name === who);
    if (!pid) return false;
    // a fight: as much as the bot's creature has
    const fist = /\b(damage equal to its power|fights?)\b/i.test(effect) && s.battlefield.find((id) => s.cards[id].controller === from && all.split(/ and (?=my |\S+'s )/).includes(`my ${nameOf(s, id)}`));
    const dmg = fist ? ptNums(s, s.cards[fist]).p : Number(/\bdeals? (\d+) damage\b/i.exec(effect)?.[1] ?? /\bgets -\d+\/-(\d+)/i.exec(effect)?.[1] ?? 0);
    if (on === who) {
      const loss = dmg || Number(/\bloses (\d+) life\b/i.exec(effect)?.[1] ?? 0);
      if (!loss) return false;
      act(pid, { type: 'life', player: pid, delta: -loss * times });
      return true;
    }
    const name = on.slice(who.length + 3); // "Bram's Llanowar Elves"
    const card = s.battlefield.find((id) => s.cards[id].controller === pid && nameOf(s, id) === name);
    if (!card) return false;
    if (/\bexile\b/i.test(effect)) bury([card], 'exile');
    else if (/\bdestroy\b/i.test(effect)) tough(card) || bury([card], 'graveyard');
    else if (/\breturn\b.*\bhand\b/i.test(effect)) bury([card], 'hand');
    else if (dmg) ptNums(s, s.cards[card]).t <= dmg && bury([card], 'graveyard');
    else return false;
    return true;
  }

  if (/Everyone, please move yours\.$/.test(text)) {
    bury(others.flatMap((id) => wiped(s, id, text, from).map((c) => c.id)), wipeOf(text)?.exile ? 'exile' : 'graveyard');
    return true;
  }

  // the defender's summary of a fight ("I take 3. Ada: Your Bear dies. You gain 2 (lifelink)."): the attacker
  // buries its own dead, which leaves the life
  const fight = /^(?:I (?:take|lose) .*?)?(\S+): (?:Your .+ dies\.|You gain \d+ \(lifelink\))/.exec(text);
  if (fight || /^I (take|lose) /.test(text)) {
    const gain = /\bYou gain (\d+) \(lifelink\)/.exec(text);
    const pid = fight && s.order.find((id) => s.players[id].name === fight[1]);
    if (!gain || !pid) return null;
    act(pid, { type: 'life', player: pid, delta: Number(gain[1]) });
    return true;
  }

  // "Zulaport Cutthroat: Each opponent loses 1 life…"
  if (!/^[^:!?]+: /.test(text) || /I didn't do anything|^[^:]+: I choose "/.test(text)) return null;
  const drain = /\beach (?:opponent|player) loses (\d+) life\b/i.exec(text) ?? /\bdeals? (\d+) damage to each (?:opponent|player)\b/i.exec(text);
  if (drain) {
    for (const id of others) act(id, { type: 'life', player: id, delta: -Number(drain[1]) * times });
    return true;
  }
  if (/\beach (opponent|player|other player) sacrifices (a|one) creature\b/i.test(text)) {
    for (const id of others) {
      const least = creaturesOf(s, id).sort((a, b) => threat(s, a) - threat(s, b)).slice(0, times);
      bury(least.map((c) => c.id), 'graveyard');
    }
    return true;
  }
  return false;
}

export interface SimOptions {
  seats: SimSeat[];
  seed: number;
  startingLife?: number;
  /** Turns per seat before the game is called off. */
  maxRounds?: number;
  /** Wall-clock end, as Date.now(). */
  deadline?: number;
  trace?(line: string): void;
}

export async function playGame(o: SimOptions): Promise<SimResult> {
  const rng = seeded(o.seed);
  const answers = seeded(o.seed + 1); // its own stream, so a policy that asks more doesn't change the shuffles
  const maxTurns = (o.maxRounds ?? 30) * o.seats.length;
  let clock = 1000;
  // every seat is a bot, the host's included, so four can play
  const first = createInitialState(NAMES[0], { startingLife: o.startingLife ?? 40 });
  first.players[first.hostId] = { ...first.players[first.hostId], bot: true, botVia: 'the simulator' };
  const engine = new HostEngine(first, rng, () => (clock += 1000));
  for (let i = 1; i < o.seats.length; i++) engine.apply(first.hostId, { type: 'addBot', name: NAMES[i], via: 'the simulator' });
  const order = [...engine.state.order];
  order.forEach((id, i) => engine.apply(id, { type: 'setDeck', deck: o.seats[i].deck }));

  const stats: SeatStats[] = o.seats.map(() => ({ turns: 0, attacks: 0, heldBack: 0, unspent: 0, questions: 0, offBook: 0, hardCards: 0, gaveUp: 0, refused: 0, modelErrors: 0, questionMs: 0, cardMs: 0 }));
  const seatOf = (id: PlayerId) => order.indexOf(id);
  const undone: string[] = [];
  const errors: string[] = [];
  const listeners = new Set<() => void>();
  let finish!: (end: SimResult['end']) => void;
  let over = false;
  const ended = new Promise<SimResult['end']>((r) => (finish = (end) => { over = true; r(end); }));

  const alive = () => engine.state.order.filter((id) => !isOut(engine.state.players[id]));
  const apply = (id: PlayerId, a: Action, play?: string): string | null => {
    try {
      engine.apply(id, a, play);
      return null;
    } catch (e) {
      if (e instanceof ActionError) return e.message;
      throw e;
    }
  };

  let attacked = -1; // the last turn someone attacked in
  let ready = new Set<CardId>(); // creatures that were there when the turn started
  let turn = -1;
  const act = (id: PlayerId, a: Action, play?: string): string | null => {
    if (over) return 'The game is over';
    const s = engine.state;
    const st = stats[seatOf(id)];
    if (a.type === 'passTurn' && s.turn.active === id) {
      const p = s.players[id];
      st.turns++;
      if (attacked !== s.turn.number && creaturesOf(s, id).some((c) => ready.has(c.id) && !c.tapped && ptNums(s, c).p > 0 && !hasKeyword(s.defs[c.defId], c, 'Defender'))) st.heldBack++;
      if (p.zones.hand.some((x) => !isLand(s.defs[s.cards[x].defId]))) st.unspent += manaTotal(manaSources(s, id));
    }
    const err = apply(id, a, play);
    if (err) return err;
    if (a.type === 'attack') {
      st.attacks++;
      attacked = s.turn.number;
    }
    if (a.type === 'chat') {
      if (/I didn't do anything for this/.test(a.text)) st.gaveUp++;
      const did = judge(engine.state, id, a.text, (as, x) => {
        const no = apply(as, x);
        if (no) errors.push(`judge: ${no}`);
      });
      if (did === false) undone.push(a.text);
    }
    const now = engine.state;
    if (now.turn.number !== turn) {
      turn = now.turn.number;
      ready = new Set(now.turn.active ? creaturesOf(now, now.turn.active).map((c) => c.id) : []);
    }
    if (alive().length <= 1) finish('won');
    else if (now.turn.number > maxTurns) finish('turn limit');
    else if (o.deadline && Date.now() > o.deadline) finish('out of time');
    else listeners.forEach((l) => l());
    return null;
  };

  // One driver plays every seat with one provider, so the seat is read off the prompt ("You are Ada, …").
  const router: Provider = {
    label: 'the simulator',
    local: true,
    guided: true,
    async complete(system, messages, tools, signal, opts) {
      const seat = NAMES.slice(0, order.length).findIndex((n) => system.startsWith(`You are ${n},`));
      if (seat < 0) throw new Error(`Can't tell whose question this is: ${system.slice(0, 60)}`);
      const st = stats[seat];
      const { answer } = o.seats[seat].policy;
      const picks = (opts?.schema as { properties?: { pick?: { enum?: number[] } } } | undefined)?.properties?.pick?.enum;
      if (picks) st.questions++;
      else if (messages.length === 1) st.hardCards++;
      let res = EMPTY;
      if (answer === 'random') {
        if (picks) res = { ...EMPTY, text: JSON.stringify({ pick: picks[Math.floor(answers() * picks.length)] }) };
      } else if (answer !== 'first') {
        const t0 = performance.now();
        try {
          res = await answer.complete(system, messages, tools, signal, opts);
        } catch (e) {
          st.modelErrors++;
          throw e;
        } finally {
          st[picks ? 'questionMs' : 'cardMs'] += performance.now() - t0;
        }
      }
      const pick = Number(/"pick"\s*:\s*"?(\d+)/.exec(res.text)?.[1] ?? 1);
      if (picks && pick > 1 && picks.includes(pick)) st.offBook++;
      return res;
    },
  };

  const driver = new BotDriver({
    getState: () => engine.state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    act,
    provider: () => router,
    reactions: () => 'sometimes',
    findToken: async (name) => madeUpToken(name),
    paused: () => false,
    onStatus: () => {},
    onError: (m) => errors.push(m),
    trace: (bot, line) => {
      if (!over && /→ Refused|^couldn't cast/.test(line)) stats[NAMES.indexOf(bot)].refused++;
      o.trace?.(`T${engine.state.turn.number} ${bot}: ${line}`);
    },
    // no waiting, but let timers and requests run
    sleep: () => new Promise((r) => setImmediate(r)),
  });

  engine.apply(first.hostId, { type: 'start' });
  driver.start();
  // nothing has happened for a while: the driver has lost track of whose move it is
  let last = -1;
  const watch = setInterval(() => {
    if (engine.state.seq === last) finish('stuck');
    last = engine.state.seq;
  }, 25_000);
  const end = await ended;
  clearInterval(watch);
  driver.stop();
  const left = alive();
  return { winner: end === 'won' && left.length ? seatOf(left[0]) : null, end, turns: engine.state.turn.number, seats: stats, undone, errors };
}

/** 95% Wilson interval for a win rate. */
export function winRange(wins: number, games: number): [number, number] {
  if (!games) return [0, 1];
  const z = 1.96;
  const p = wins / games;
  const mid = p + (z * z) / (2 * games);
  const half = z * Math.sqrt((p * (1 - p)) / games + (z * z) / (4 * games * games));
  const by = 1 + (z * z) / games;
  return [Math.max(0, (mid - half) / by), Math.min(1, (mid + half) / by)];
}
