// Deterministic reducer: (state, envelope) -> state. Must never use
// Math.random or Date — randomness and timestamps arrive in the envelope
// (filled in by the host's resolve step) so every peer computes the same result.

import { hasKeyword, isCreatureCard, spellFace } from './keywords';
import { original, produce, type Draft } from 'immer';
import { CORRECTIONS, ActionError, type Action, type ActionEnvelope, type Dest } from './actions';
import { normalizeCounterKind } from './counters';
import { durationText } from './clock';
import { isOut, outLabel } from './status';
import { clampDie, clampDieOffset, clampToPlay, dieOnCardToArea, freeSpot, MAT, rowForType } from './geometry';
import {
  DEFAULT_SETTINGS,
  HIDDEN_ZONES,
  ABILITY_MARKERS,
  LOG_LIMIT,
  MAX_CHAT,
  MAX_ABILITIES,
  MAX_BOARD_DICE,
  MAX_COUNTER_KINDS,
  MAX_TOKEN_KINDS,
  MAX_TOKENS,
  MID_GAME_SETTINGS,
  MAX_DICE,
  MAX_PLAYERS,
  PLAYER_COLORS,
  STEPS,
  TABLE_FLIP_COOLDOWN_MS,
  TOKEN_DEFS_KEPT,
  turnSteps,
  type BoardDie,
  type CardDef,
  type CardId,
  type CardInstance,
  type GameState,
  type LogEntry,
  type PileZone,
  type Player,
  type PlayerId,
  type FirstRollRound,
  type Settings,
  type Step,
  type ZoneName,
} from './types';

type D = Draft<GameState>;

const COALESCE_MS = 4000;

/** The host's own seat is never claimed over the network, so it has no real key. */
export const HOST_SEAT = 'host';

/** `defaults` are the host's saved preferences for new tables (see storage.ts). */
export function createInitialState(hostName: string, defaults: Partial<Settings> = {}): GameState {
  const settings = { ...DEFAULT_SETTINGS };
  applySettings(settings, defaults);
  const host = newPlayer('p1', HOST_SEAT, hostName, PLAYER_COLORS[0]);
  host.life = settings.startingLife;
  return {
    seq: 0,
    phase: 'lobby',
    hostId: host.id,
    settings,
    players: { [host.id]: host },
    order: [host.id],
    decks: { [host.id]: null },
    defs: {},
    cards: {},
    battlefield: [],
    planar: { deck: [], active: null },
    turn: { active: null, number: 0, step: 'untap' },
    nextId: 2,
    zTop: 0,
    log: [],
    dice: {},
  };
}

/** Copy known, well-typed keys only: Object.assign would honour a "__proto__" key. */
function applySettings(out: Settings, s: Partial<Settings>) {
  const { startingLife, freeMulligan, autoDraw, upkeep, tableFlip } = s;
  if (typeof startingLife === 'number' && Number.isInteger(startingLife) && startingLife >= 1 && startingLife <= 999) {
    out.startingLife = startingLife;
  }
  if (typeof freeMulligan === 'boolean') out.freeMulligan = freeMulligan;
  if (typeof autoDraw === 'boolean') out.autoDraw = autoDraw;
  if (typeof upkeep === 'boolean') out.upkeep = upkeep;
  if (typeof tableFlip === 'boolean') out.tableFlip = tableFlip;
}

function newPlayer(id: PlayerId, seatKey: string, name: string, color: string): Player {
  return {
    id,
    seatKey,
    name: name.trim().slice(0, 24) || 'Player',
    color,
    life: DEFAULT_SETTINGS.startingLife,
    counters: {},
    cmdDamage: {},
    zones: { library: [], hand: [], graveyard: [], exile: [], command: [] },
    deckName: null,
    mulligans: 0,
    kept: false,
    toBottom: 0,
    conceded: false,
  };
}

export function reduce(state: GameState, env: ActionEnvelope): GameState {
  return produce(state, (d) => {
    d.seq = env.seq;
    apply(d, env.action, env.actor, env.t);
  });
}

// ---------------------------------------------------------------- helpers

function fail(msg: string): never {
  throw new ActionError(msg);
}

/** Own-property lookup: ids come from peers, so "__proto__" & co. must miss. */
export function own<T>(rec: Record<string, T>, key: string | null | undefined): T | undefined {
  return key != null && Object.hasOwn(rec, key) ? rec[key] : undefined;
}

/** Counter names are free text, so the number of different ones is capped. */
function checkKinds(counters: Record<string, number>, kind: string, who: string) {
  if (own(counters, kind) === undefined && Object.keys(counters).length >= MAX_COUNTER_KINDS) fail(`${who} can have at most ${MAX_COUNTER_KINDS} kinds of counter`);
}

function player(d: D, id: PlayerId | null): Draft<Player> {
  const p = own(d.players, id);
  if (!p) fail('Unknown player');
  return p;
}

function card(d: D, id: CardId): Draft<CardInstance> {
  const c = own(d.cards, id);
  if (!c) fail('Unknown card');
  return c;
}

function pname(d: D, id: PlayerId | null): string {
  return own(d.players, id)?.name || 'Someone';
}

export function cardName(s: GameState | D, c: CardInstance): string {
  const def = s.defs[c.defId];
  if (!def) return 'a card';
  if (c.transformed && def.faces[1]) return def.faces[1].name;
  return def.faces.length > 1 && def.images.length > 1 ? def.faces[0].name : def.name;
}

function log(d: D, actor: PlayerId | null, t: number, text: string, extra: Partial<LogEntry> = {}) {
  const last = d.log[d.log.length - 1];
  if (extra.key && last && last.key === extra.key && last.actor === actor && t - last.t < COALESCE_MS) {
    Object.assign(last, { text, t, seq: d.seq, cards: extra.cards });
    return;
  }
  d.log.push({ seq: d.seq, t, actor, text, kind: 'action', ...extra });
  if (d.log.length > LOG_LIMIT) d.log.splice(0, d.log.length - LOG_LIMIT);
}

function isPublic(zone: ZoneName): boolean {
  return !HIDDEN_ZONES.includes(zone);
}

function zoneLabel(d: D, zone: ZoneName, owner: PlayerId, actor: PlayerId | null): string {
  const label = zone === 'command' ? 'command zone' : zone;
  if (zone === 'battlefield' || zone === 'planar') return label;
  return owner === actor ? label : `${pname(d, owner)}'s ${label}`;
}

function nameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function cardsPhrase(n: number): string {
  return n === 1 ? 'a card' : `${n} cards`;
}

function die(d: D, id: string): Draft<BoardDie> {
  const x = d.dice ? own(d.dice, id) : undefined;
  if (!x) fail('Unknown die');
  return x;
}

/** Leave any dice sitting on a card where they are, loose on the mat. */
function dropDiceOff(d: D, c: Draft<CardInstance>) {
  for (const x of Object.values(d.dice ?? {})) {
    if (x.on !== c.id) continue;
    const spot = dieOnCardToArea(c, x);
    const at = clampDie(spot.x, spot.y);
    x.x = at.x;
    x.y = at.y;
    delete x.on;
  }
}

/** A card a die may sit on: on the battlefield and controlled by the die's owner. */
function dieHost(d: D, id: CardId, owner: PlayerId): Draft<CardInstance> {
  const c = card(d, id);
  if (c.zone !== 'battlefield' || c.controller !== owner) fail('Dice can only sit on your own battlefield cards');
  return c;
}

function dieLabel(d: D, x: BoardDie): string {
  const on = x.on ? own(d.cards, x.on) : undefined;
  return `a d${x.sides}${on ? ` on ${on.faceDown ? 'a face-down card' : cardName(d, on)}` : ''}`;
}

function removeFromZone(d: D, c: Draft<CardInstance>) {
  const drop = (arr: CardId[]) => {
    const i = arr.indexOf(c.id);
    if (i >= 0) arr.splice(i, 1);
  };
  if (c.zone === 'battlefield') drop(d.battlefield);
  else if (c.zone === 'planar') {
    drop(d.planar.deck);
    if (d.planar.active === c.id) d.planar.active = null;
  } else drop(player(d, c.owner).zones[c.zone]);
}

/**
 * Where a card lands when it enters without an explicit position: the mat row
 * matching its type (face-down cards count as creatures), or the token zone.
 */
function autoSpot(d: D, c: Draft<CardInstance>, controller: PlayerId): { x: number; y: number } {
  const def = d.defs[c.defId];
  const typeLine = c.faceDown ? 'Creature' : (def?.faces[0]?.typeLine ?? def?.typeLine ?? '');
  // tokens go where their type belongs: a Goblin token with creatures, a Treasure with artifacts
  const zone = MAT[rowForType(typeLine)];
  const occupied = d.battlefield
    .map((id) => d.cards[id])
    .filter((o) => o && o.id !== c.id && o.controller === controller)
    .map((o) => ({ x: o.x, y: o.y }));
  return freeSpot(zone, occupied);
}

/** Place a card (already removed from its old zone). Returns false if a token ceased to exist. */
function place(
  d: D,
  c: Draft<CardInstance>,
  to: Dest,
  pos?: { x: number; y: number },
  faceDown?: boolean,
): boolean {
  const fromBattlefield = c.zone === 'battlefield';
  // dice ride along when a card moves about its controller's battlefield; otherwise they're left behind
  if (fromBattlefield && !(to.zone === 'battlefield' && to.controller === c.controller)) dropDiceOff(d, c);
  if (to.zone === 'battlefield') {
    if (!own(d.players, to.controller)) fail('Unknown controller');
    if (!fromBattlefield) {
      c.tapped = false;
      c.counters = {};
      c.transformed = false;
      c.faceDown = faceDown ?? false;
      c.sick = false;
      c.abilities = [];
      if (!pos) pos = autoSpot(d, c, to.controller);
    } else if (faceDown !== undefined) c.faceDown = faceDown;
    const p = clampToPlay(pos?.x ?? c.x, pos?.y ?? c.y);
    c.x = p.x;
    c.y = p.y;
    c.z = ++d.zTop;
    c.zone = 'battlefield';
    c.controller = to.controller;
    d.battlefield.push(c.id);
    return true;
  }
  if (c.isToken) {
    delete d.cards[c.id];
    return false;
  }
  c.tapped = false;
  c.sick = false;
  c.abilities = [];
  c.counters = {};
  c.transformed = false;
  c.faceDown = to.zone === 'exile' ? (faceDown ?? false) : false;
  c.controller = c.owner;
  c.zone = to.zone;
  const arr = player(d, c.owner).zones[to.zone];
  const idx = to.index ?? 'top';
  if (to.zone === 'library') {
    // library index 0 is the top
    if (idx === 'top') arr.unshift(c.id);
    else if (idx === 'bottom') arr.push(c.id);
    else arr.splice(Math.max(0, Math.min(idx, arr.length)), 0, c.id);
  } else {
    // other piles: last element is the top / most recent
    if (idx === 'top') arr.push(c.id);
    else if (idx === 'bottom') arr.unshift(c.id);
    else arr.splice(Math.max(0, Math.min(idx, arr.length)), 0, c.id);
  }
  return true;
}

function takeTop(d: D, pid: PlayerId, n: number): Draft<CardInstance>[] {
  const lib = player(d, pid).zones.library;
  return lib.slice(0, Math.max(0, n)).map((id) => card(d, id));
}

function drawCards(d: D, pid: PlayerId, n: number): number {
  const cards = takeTop(d, pid, n);
  for (const c of cards) {
    removeFromZone(d, c);
    place(d, c, { zone: 'hand' });
  }
  return cards.length;
}

function assertPermutation(order: CardId[] | undefined, ids: CardId[]): CardId[] {
  if (!order || order.length !== ids.length) fail('Invalid shuffle order');
  const set = new Set(ids);
  if (!order.every((id) => set.delete(id)) || set.size !== 0) fail('Invalid shuffle order');
  return order;
}

/** The next player still in the game after `from`, in seat order (players who are out are skipped). */
function nextActive(d: D, from: PlayerId | null): PlayerId | null {
  const alive = d.order.filter((id) => !isOut(d.players[id]));
  if (alive.length === 0) return null;
  if (!from) return alive[0];
  const start = d.order.indexOf(from);
  for (let i = 1; i <= d.order.length; i++) {
    const id = d.order[(start + i) % d.order.length];
    if (!isOut(d.players[id])) return id;
  }
  return alive[0];
}

/**
 * Log a player going out (or coming back, e.g. a mis-click undone by hand)
 * after a life, poison or commander-damage change, and call the winner when
 * one player is left standing.
 */
function noteStanding(d: D, p: Draft<Player>, wasOut: boolean, t: number) {
  if (d.phase !== 'playing') return;
  const now = isOut(p);
  if (now === wasOut) return;
  if (!now) {
    if (standing(d).length > 1) delete d.clock?.end;
    log(d, null, t, `${p.name} is back in the game`, { kind: 'system' });
    return;
  }
  log(d, null, t, `${p.name} is ${outLabel(p)}. Their turns will be skipped.`, { kind: 'system' });
  callWinner(d, t);
}

const standing = (d: D) => d.order.filter((id) => !isOut(d.players[id]));

/** Someone just went out: if that leaves one player, say so and stop the game's clock. */
function callWinner(d: D, t: number) {
  const left = standing(d);
  if (d.order.length < 2 || left.length !== 1 || d.phase === 'lobby') return;
  if (d.clock) d.clock.end = t;
  const took = d.clock ? ` The game took ${durationText(t - d.clock.start)}, ${d.turn.number} turn${d.turn.number === 1 ? '' : 's'}.` : '';
  log(d, null, t, `🏆 ${pname(d, left[0])} is the last one standing!${took}`, { kind: 'system' });
}

function beginTurn(d: D, pid: PlayerId | null, t: number) {
  d.turn.active = pid;
  d.turn.number += 1;
  d.turn.step = 'untap';
  if (!pid) return;
  for (const id of d.battlefield) {
    const c = d.cards[id];
    if (c.controller === pid) {
      c.tapped = false;
      c.sick = false; // the 45° summoning-sick tilt straightens with the untap, like a tapped card
    }
  }
  log(d, null, t, `Turn ${d.turn.number}: ${pname(d, pid)}`, { kind: 'system' });
  // without an upkeep the turn opens on the draw step, and the player draws by hand
  enterStep(d, d.settings.upkeep ? 'upkeep' : 'draw', t, false);
}

/** The step after the current one, skipping steps the settings turn off. */
function stepAfter(d: D): Step | null {
  const enabled = turnSteps(d.settings);
  for (let i = STEPS.indexOf(d.turn.step) + 1; i < STEPS.length; i++) {
    if (enabled.includes(STEPS[i])) return STEPS[i];
  }
  return null;
}

/** `autoDraw` false: arrive in the draw step without drawing (a turn that starts there). */
function enterStep(d: D, step: Step, t: number, autoDraw = true) {
  d.turn.step = step;
  if (step !== 'draw' || !d.turn.active) return;
  // the starting player skips their first draw in a 2-player game
  const skip = d.turn.number === 1 && d.order.length === 2;
  if (skip) d.turn.step = 'main1';
  else if (autoDraw && d.settings.autoDraw) {
    const n = drawCards(d, d.turn.active, 1);
    log(d, d.turn.active, t, `${pname(d, d.turn.active)} draws ${cardsPhrase(n)} for the turn`);
    d.turn.step = 'main1';
  }
}

/**
 * Check the host's first-player rolls and return the winner. Round 0 must be
 * every player; each later round exactly the players tied for the top of the
 * round before; the last round has a single highest roll.
 */
function firstFromRolls(rounds: FirstRollRound[] | undefined, order: PlayerId[]): PlayerId {
  if (!rounds?.length || rounds.length > 100) fail('Unresolved start');
  let contenders = order;
  for (const [i, round] of rounds.entries()) {
    const who = round.map((r) => r.player);
    const same = who.length === contenders.length && new Set(who).size === who.length && who.every((p) => contenders.includes(p));
    if (!same || !round.every((r) => Number.isInteger(r.value) && r.value >= 1 && r.value <= 20)) fail('Unresolved start');
    const top = Math.max(...round.map((r) => r.value));
    contenders = round.filter((r) => r.value === top).map((r) => r.player);
    // a decided round must be the last; an undecided one must not be
    if ((contenders.length === 1) !== (i === rounds.length - 1)) fail('Unresolved start');
  }
  return contenders[0];
}

/** Use the menu's spelling for known abilities ("trample" becomes "Trample"); keep custom names as typed. */
function abilityName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  return ABILITY_MARKERS.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

function maybeFinishMulligans(d: D, t: number) {
  const pending = d.order.some((id) => {
    const p = d.players[id];
    return !p.conceded && (!p.kept || p.toBottom > 0);
  });
  if (pending || d.phase !== 'mulligan') return;
  d.phase = 'playing';
  const first = d.turn.active;
  d.turn.number = 0;
  beginTurn(d, first, t);
}

function newInstance(d: D, defId: string, owner: PlayerId, zone: ZoneName, isToken = false): Draft<CardInstance> {
  const id = `c${d.nextId++}`;
  d.cards[id] = {
    id,
    defId,
    owner,
    controller: owner,
    zone,
    tapped: false,
    faceDown: false,
    transformed: false,
    counters: {},
    x: 0,
    y: 0,
    z: 0,
    isToken,
  };
  return d.cards[id];
}

/**
 * Store a card definition a player sent, and return the id it's kept under.
 * Definitions are shared by id, so one that differs from what's already there
 * gets an id of the player's own: nobody can change what another player's cards are.
 */
function addDef(d: D, def: CardDef, pid: PlayerId): string {
  const same = (id: string) => JSON.stringify({ ...own(d.defs, id), id: '' }) === JSON.stringify({ ...def, id: '' });
  if (!own(d.defs, def.id)) d.defs[def.id] = def;
  if (same(def.id)) return def.id;
  const id = `${def.id}.${pid}`;
  const mine = own(d.defs, id);
  if (mine && same(id)) return id;
  // never let a token def overwrite a real card's def (it would change cards in play)
  if (mine && !mine.isToken) fail('That card id is already in use');
  d.defs[id] = { ...def, id };
  return id;
}

/** Tokens a player made that are still out. Reads the state from before this action, which is cheaper than the draft. */
const tokensOf = (d: D, pid: PlayerId) => Object.values(original(d)!.cards).filter((c) => c.isToken && c.owner === pid);

function checkTokenRoom(d: D, pid: PlayerId, count: number) {
  if (tokensOf(d, pid).length + count > MAX_TOKENS) fail(`You can have at most ${MAX_TOKENS} tokens out. Put a counter or a die on one to stand for more`);
}

/** Forget token definitions that no card and no deck's token list uses. */
function dropUnusedTokenDefs(d: D) {
  const s = original(d)!;
  const tokens = Object.values(s.defs).filter((x) => x.isToken);
  if (tokens.length < TOKEN_DEFS_KEPT) return;
  const used = new Set([...Object.values(s.cards).map((c) => c.defId), ...Object.values(s.players).flatMap((p) => p.tokens ?? [])]);
  for (const x of tokens) if (!used.has(x.id)) delete d.defs[x.id];
}

// ---------------------------------------------------------------- ownership

/** Actions that act on specific cards; the actor must own or control every one. */
const CARD_ACTIONS = new Set<Action['type']>([
  'move',
  'tap',
  'attack',
  'flip',
  'transform',
  'counter',
  'ability',
  'clearAbilities',
  'sick',
  'reveal',
  'cloneCard',
]);

/**
 * Your cards are the ones you control on the battlefield, and the ones you
 * own everywhere else. A card someone else has stolen is theirs to handle.
 */
export function isMine(c: CardInstance, actor: PlayerId | null): boolean {
  return actor !== null && (c.zone === 'battlefield' ? c.controller : c.owner) === actor;
}

/**
 * Players only touch their own board: their own cards, their own tidy,
 * tokens under their own control, and only their own library or hand to look
 * at. (Life, player counters and commander damage stay open to anyone, and you
 * may still hand one of your cards to another player.)
 */
function assertOwnBoard(d: D, a: Action, actor: PlayerId | null) {
  if (CARD_ACTIONS.has(a.type)) {
    const ids = a.type === 'cloneCard' ? [a.card] : 'cards' in a ? a.cards : [];
    for (const id of ids) if (!isMine(card(d, id), actor)) fail("That's another player's card");
  }
  // the spell is yours; what it's pointed at needn't be
  if (a.type === 'aim' && !isMine(card(d, a.card), actor)) fail("That's another player's card");
  if (a.type === 'tidy' && a.player !== actor) fail("You can only tidy your own battlefield");
  if ((a.type === 'moveDie' || a.type === 'rollDie' || a.type === 'setDie' || a.type === 'removeDie') && die(d, a.die).owner !== actor) {
    fail("That's another player's die");
  }
  if (a.type === 'createToken' && a.controller !== actor) fail('You can only create tokens on your own battlefield');
  if (a.type === 'peek' && a.owner !== actor && (a.zone === 'library' || a.zone === 'hand')) {
    fail("You can't look at another player's library or hand");
  }
}

// ---------------------------------------------------------------- apply

function apply(d: D, a: Action, actor: PlayerId | null, t: number) {
  const me = () => player(d, actor);
  const hostOnly = () => {
    if (actor !== d.hostId) fail('Only the host can do that');
  };
  const inLobby = () => {
    if (d.phase !== 'lobby') fail('The game has already started');
  };

  assertOwnBoard(d, a, actor);

  switch (a.type) {
    // ------------------------------------------------------------ lobby
    case 'join': {
      inLobby();
      if (Object.values(d.players).some((p) => p.seatKey === a.seatKey)) return;
      if (d.order.length >= MAX_PLAYERS) fail('The table is full');
      const used = new Set(Object.values(d.players).map((p) => p.color));
      const color = PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[0];
      const p = newPlayer(`p${d.nextId++}`, a.seatKey, a.name, color);
      p.life = d.settings.startingLife;
      d.players[p.id] = p;
      d.order.push(p.id);
      d.decks[p.id] = null;
      log(d, null, t, `${p.name} joined the table`, { kind: 'system' });
      return;
    }
    case 'addBot': {
      hostOnly();
      inLobby();
      if (d.order.length >= MAX_PLAYERS) fail('The table is full');
      const used = new Set(Object.values(d.players).map((p) => p.color));
      const color = PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[0];
      const id = `p${d.nextId++}`;
      // "bot:" keys are never a SHA-256 hex digest, so no connection can claim the seat
      const p = newPlayer(id, `bot:${id}`, a.name, color);
      p.bot = true;
      p.botVia = a.via.trim().slice(0, 60) || 'an AI model';
      p.life = d.settings.startingLife;
      d.players[p.id] = p;
      d.order.push(p.id);
      d.decks[p.id] = null;
      log(d, null, t, `🤖 ${p.name} (an AI player run by ${pname(d, d.hostId)}) joined the table`, { kind: 'system' });
      return;
    }
    case 'takeSeat': {
      const p = player(d, a.player);
      if (!p.bot) fail("That seat isn't an AI player's");
      if (isOut(p)) fail(`${p.name} is out of the game`);
      if (Object.values(d.players).some((x) => x.seatKey === a.seatKey)) fail('They already have a seat at this table');
      const was = p.name;
      // what the AI player said stays its own
      for (const e of d.log) if (e.kind === 'chat' && e.actor === p.id && e.by === undefined) e.by = was;
      p.seatKey = a.seatKey;
      p.name = a.name.trim().slice(0, 24) || 'Player';
      delete p.bot;
      delete p.botVia;
      log(d, null, t, `🪑 ${p.name} takes over from 🤖 ${was}`, { kind: 'system' });
      return;
    }
    case 'setName': {
      const p = me();
      const name = a.name.trim().slice(0, 24);
      if (!name || name === p.name) return;
      log(d, null, t, `${p.name} is now ${name}`, { kind: 'system' });
      p.name = name;
      return;
    }
    case 'setDeck': {
      inLobby();
      const p = me();
      d.decks[p.id] = a.deck;
      p.deckName = a.deck?.name ?? null;
      return;
    }
    case 'settings': {
      hostOnly();
      // a few settings can change mid-game (e.g. upkeep, when an upkeep trigger lands)
      const midGame: readonly string[] = MID_GAME_SETTINGS;
      const entries = Object.entries(a.settings).filter(([, v]) => v !== undefined);
      if (entries.some(([k]) => !midGame.includes(k))) inLobby();
      const before = { ...d.settings };
      applySettings(d.settings, a.settings);
      if (d.phase === 'lobby') {
        for (const id of d.order) d.players[id].life = d.settings.startingLife;
        return;
      }
      const label = { upkeep: 'the upkeep step', tableFlip: 'table flips' };
      for (const k of MID_GAME_SETTINGS) {
        if (d.settings[k] !== before[k]) {
          log(d, actor, t, `${pname(d, actor)} turned ${label[k]} ${d.settings[k] ? 'on' : 'off'}`, { kind: 'system' });
        }
      }
      return;
    }
    case 'kick': {
      hostOnly();
      inLobby();
      if (a.player === d.hostId) fail('The host cannot leave their own table');
      const p = player(d, a.player);
      delete d.players[a.player];
      delete d.decks[a.player];
      d.order = d.order.filter((id) => id !== a.player);
      log(d, null, t, `${p.name} left the table`, { kind: 'system' });
      return;
    }
    case 'start': {
      hostOnly();
      inLobby();
      const missing = d.order.filter((id) => !d.decks[id]);
      if (missing.length) fail(`Waiting on a deck from ${nameList(missing.map((id) => pname(d, id)))}`);
      if (!a.perms) fail('Unresolved start');
      const first = firstFromRolls(a.firstRolls, d.order);
      const planarIds: CardId[] = [];
      for (const pid of d.order) {
        const deck = d.decks[pid]!;
        const ids = new Map(deck.defs.map((def) => [def.id, addDef(d, def, pid)]));
        const p = d.players[pid];
        p.life = d.settings.startingLife;
        const main: CardId[] = [];
        for (const e of deck.entries) {
          for (let i = 0; i < e.qty; i++) {
            if (e.section === 'side' || e.section === 'token') continue;
            const zone: ZoneName = e.section === 'commander' ? 'command' : e.section === 'planar' ? 'planar' : 'library';
            const c = newInstance(d, ids.get(e.defId)!, pid, zone);
            if (zone === 'command') p.zones.command.push(c.id);
            else if (zone === 'planar') planarIds.push(c.id);
            else main.push(c.id);
          }
        }
        p.tokens = [...new Set(deck.entries.filter((e) => e.section === 'token').map((e) => ids.get(e.defId)!))];
        p.commanders = [...new Set(deck.entries.filter((e) => e.section === 'commander').map((e) => ids.get(e.defId)!))];
        const perm = own(a.perms, pid);
        if (!perm || perm.length !== main.length) fail('Unresolved start');
        p.zones.library = perm.map((i) => main[i]);
      }
      if (planarIds.length) {
        const perm = a.planarPerm;
        if (!perm || perm.length !== planarIds.length) fail('Unresolved start');
        d.planar.deck = perm.map((i) => planarIds[i]);
      }
      for (const pid of d.order) drawCards(d, pid, 7);
      d.phase = 'mulligan';
      d.clock = { start: t };
      d.turn = { active: first, number: 0, step: 'untap' };
      d.decks = {};
      const rounds = a.firstRolls!;
      const text = rounds
        .map((r, i) => `${i === 0 ? 'Rolling for first' : 'Re-roll'}: ${r.map((x) => `${pname(d, x.player)} ${x.value}`).join(', ')}`)
        .join(' · ');
      log(d, null, t, text, { kind: 'system', roll: { kind: 'first', rounds: rounds.map((r) => r.map((x) => ({ ...x }))) } });
      log(d, null, t, `The game begins! ${pname(d, first)} goes first.`, { kind: 'system' });
      return;
    }

    // ------------------------------------------------------------ mulligan
    case 'mulligan': {
      const p = me();
      if (d.phase !== 'mulligan' || p.kept) fail('You cannot mulligan now');
      const all = [...p.zones.library, ...p.zones.hand];
      const order = assertPermutation(a.order, all);
      for (const id of p.zones.hand) d.cards[id].zone = 'library';
      p.zones.hand = [];
      p.zones.library = [...order];
      drawCards(d, p.id, 7);
      p.mulligans += 1;
      log(d, actor, t, `${p.name} mulligans (${p.mulligans})`);
      return;
    }
    case 'keep': {
      const p = me();
      if (d.phase !== 'mulligan' || p.kept) fail('You cannot keep now');
      p.kept = true;
      p.toBottom = Math.max(0, p.mulligans - (d.settings.freeMulligan ? 1 : 0));
      log(
        d,
        actor,
        t,
        p.toBottom ? `${p.name} keeps and will put ${cardsPhrase(p.toBottom)} on the bottom` : `${p.name} keeps ${p.zones.hand.length}`,
      );
      maybeFinishMulligans(d, t);
      return;
    }
    case 'bottomCard': {
      const p = me();
      if (p.toBottom <= 0) fail('Nothing to put on the bottom');
      const c = card(d, a.card);
      if (c.zone !== 'hand' || c.owner !== p.id) fail('That card is not in your hand');
      removeFromZone(d, c);
      place(d, c, { zone: 'library', index: 'bottom' });
      p.toBottom -= 1;
      if (p.toBottom === 0) log(d, actor, t, `${p.name} finished their mulligan with ${p.zones.hand.length} cards`);
      maybeFinishMulligans(d, t);
      return;
    }

    // ------------------------------------------------------------ cards
    case 'move': {
      const cards = a.cards.map((id) => card(d, id));
      if (cards.length === 0) return;
      const visible: string[] = [];
      const visibleDefs: string[] = [];
      let hidden = 0;
      let gone = 0;
      let quietReposition = true;
      const from = cards[0].zone;
      const fromOwner = cards[0].owner;
      cards.forEach((c, i) => {
        const wasBattlefield = c.zone === 'battlefield';
        const prevController = c.controller;
        const fromPublic = isPublic(c.zone) && !c.faceDown;
        const name = cardName(d, c);
        const defId = c.defId;
        removeFromZone(d, c);
        // place() routes non-battlefield destinations to the card's owner
        const alive = place(d, c, a.to, a.positions?.[i], a.faceDown);
        const toPublic = alive && isPublic(c.zone) && !c.faceDown;
        if (!(wasBattlefield && a.to.zone === 'battlefield' && prevController === c.controller)) quietReposition = false;
        if (!alive) gone++;
        else if (fromPublic || toPublic) {
          visible.push(name);
          visibleDefs.push(defId);
        } else hidden++;
      });
      if (quietReposition) return;
      const parts = [...visible];
      if (hidden) parts.push(cardsPhrase(hidden));
      const who = pname(d, actor);
      const toLabel =
        a.to.zone === 'battlefield'
          ? from === 'battlefield'
            ? `${pname(d, a.to.controller)}'s control`
            : a.to.controller === actor
              ? 'the battlefield'
              : `the battlefield under ${pname(d, a.to.controller)}'s control`
          : `${zoneLabel(d, a.to.zone, fromOwner, actor)}${a.to.zone === 'library' ? ` (${typeof a.to.index === 'number' ? `position ${a.to.index + 1}` : (a.to.index ?? 'top')})` : ''}`;
      if (parts.length) {
        log(d, actor, t, `${who} moves ${nameList(parts)} from ${zoneLabel(d, from, fromOwner, actor)} to ${toLabel}`, {
          cards: visibleDefs,
        });
      }
      if (gone) log(d, actor, t, `${gone === 1 ? 'A token' : `${gone} tokens`} left the battlefield and ceased to exist`, { tokensTo: a.to.zone });
      return;
    }
    case 'draw': {
      const p = me();
      const n = drawCards(d, p.id, a.n);
      log(d, actor, t, `${p.name} draws ${cardsPhrase(n)}${n < a.n ? ' — library is empty!' : ''}`, { key: `draw:${p.id}` });
      // the active player drawing in upkeep/draw is taken as their draw for the turn
      if (d.phase === 'playing' && d.turn.active === p.id && (d.turn.step === 'upkeep' || d.turn.step === 'draw')) {
        d.turn.step = 'main1';
      }
      return;
    }
    case 'mill': {
      const p = me();
      const cards = takeTop(d, p.id, a.n);
      for (const c of cards) {
        removeFromZone(d, c);
        place(d, c, { zone: 'graveyard' });
      }
      if (!cards.length) fail('Library is empty');
      log(d, actor, t, `${p.name} mills ${nameList(cards.map((c) => cardName(d, c)))}`, { cards: cards.map((c) => c.defId) });
      return;
    }
    case 'exileTop': {
      const p = me();
      const cards = takeTop(d, p.id, a.n);
      for (const c of cards) {
        removeFromZone(d, c);
        place(d, c, { zone: 'exile' }, undefined, a.faceDown);
      }
      if (!cards.length) fail('Library is empty');
      if (a.faceDown) log(d, actor, t, `${p.name} exiles the top ${cardsPhrase(cards.length)} of their library face down`);
      else
        log(d, actor, t, `${p.name} exiles ${nameList(cards.map((c) => cardName(d, c)))} from the top of their library`, {
          cards: cards.map((c) => c.defId),
        });
      return;
    }
    case 'shuffle': {
      const p = me();
      p.zones.library = [...assertPermutation(a.order, p.zones.library)];
      log(d, actor, t, `${p.name} shuffles their library`);
      return;
    }
    case 'tap': {
      const cards = a.cards.map((id) => card(d, id)).filter((c) => c.zone === 'battlefield' && c.tapped !== a.tapped);
      if (!cards.length) return;
      cards.forEach((c) => (c.tapped = a.tapped));
      const names = cards.map((c) => (c.faceDown ? 'a face-down card' : cardName(d, c)));
      log(d, actor, t, `${pname(d, actor)} ${a.tapped ? 'taps' : 'untaps'} ${nameList(names)}`, {
        cards: cards.filter((c) => !c.faceDown).map((c) => c.defId),
      });
      return;
    }
    case 'attack': {
      const p = me();
      const target = player(d, a.player);
      if (d.phase !== 'playing') fail('The game has not started');
      if (target.id === p.id) fail("You can't attack yourself");
      if (isOut(target)) fail(`${target.name} is out of the game`);
      const cards = [...new Set(a.cards)].map((id) => card(d, id));
      if (cards.some((c) => c.zone !== 'battlefield' || !isCreatureCard(d, c))) fail('Only creatures on the battlefield can attack');
      // already tapped is fine: many people tap first and then say who it's for
      for (const c of cards) if (!hasKeyword(d.defs[c.defId], c, 'Vigilance')) c.tapped = true;
      const names = cards.map((c) => (c.faceDown ? 'a face-down card' : cardName(d, c)));
      log(d, actor, t, `⚔️ ${p.name} attacks ${target.name} with ${nameList(names)}`, {
        cards: cards.filter((c) => !c.faceDown).map((c) => c.defId),
        attack: { defender: target.id, cards: cards.map((c) => c.id) },
      });
      return;
    }
    case 'aim': {
      const p = me();
      const c = card(d, a.card);
      if (d.phase !== 'playing') fail('The game has not started');
      if (c.zone === 'library') fail('That card is still in the library');
      if (c.faceDown) fail('Turn the card face up first');
      const players = [...new Set(a.players)].map((id) => player(d, id));
      const cards = [...new Set(a.cards)].map((id) => card(d, id));
      if (!players.length && !cards.length) fail('Pick a target');
      for (const x of players) {
        if (x.id === p.id) fail('Pick another player');
        if (isOut(x)) fail(`${x.name} is out of the game`);
      }
      if (cards.some((x) => x.zone !== 'battlefield' || x.id === c.id)) fail('Only other cards on the battlefield can be targeted');
      const on = [...players.map((x) => x.name), ...cards.map((x) => `${x.controller === p.id ? 'their own' : `${pname(d, x.controller)}'s`} ${x.faceDown ? 'face-down card' : cardName(d, x)}`)];
      const shown = [c.defId, ...cards.filter((x) => !x.faceDown).map((x) => x.defId)];
      const def = d.defs[c.defId];
      // on the battlefield only the side that shows counts: a creature with an Adventure is a creature
      const face = c.isToken ? undefined : spellFace(c.zone === 'battlefield' ? { ...def, faces: [def.faces[c.transformed ? 1 : 0] ?? def.faces[0]] } : def);
      const name = face?.name ?? cardName(d, c);
      // a spell that has already been cast can be pointed at one more target
      const cast = face ? c.zone !== 'graveyard' && c.zone !== 'exile' : c.zone !== 'battlefield';
      if (cast) {
        removeFromZone(d, c);
        // the creature on an Adventure card can be cast from exile later
        place(d, c, face ? { zone: /\bAdventure\b/.test(face.typeLine) ? 'exile' : 'graveyard' } : { zone: 'battlefield', controller: p.id });
      }
      log(d, actor, t, `🎯 ${p.name} ${cast ? 'casts' : 'aims'} ${name} ${cast ? 'on' : 'at'} ${nameList(on)}`, {
        cards: shown,
        aim: { card: c.id, players: players.map((x) => x.id), cards: cards.map((x) => x.id) },
      });
      return;
    }
    case 'correct': {
      hostOnly();
      const bot = player(d, a.player);
      if (!bot.bot) fail('Only AI players can be corrected');
      if (d.phase !== 'playing') fail('The game has not started');
      const fix = a.action;
      if (!CORRECTIONS.has(fix.type)) fail("That can't be done for an AI player");
      const ids = fix.type === 'cloneCard' ? [fix.card] : 'cards' in fix ? fix.cards : [];
      if (ids.some((id) => HIDDEN_ZONES.includes(card(d, id).zone) || card(d, id).faceDown)) fail("You can't see that card");
      apply(d, fix, bot.id, t);
      // the log says who really did it
      for (const e of d.log) {
        if (e.seq !== d.seq || e.actor !== bot.id) continue;
        e.actor = actor;
        e.text = `🔧 ${pname(d, actor)} corrects: ${e.text}`;
        delete e.key;
      }
      return;
    }
    case 'untapAll': {
      const p = me();
      for (const id of d.battlefield) {
        const c = d.cards[id];
        if (c.controller === p.id) {
          c.tapped = false;
          c.sick = false;
        }
      }
      log(d, actor, t, `${p.name} untaps all their permanents`);
      return;
    }
    case 'ability': {
      const name = abilityName(a.ability);
      const key = name.toLowerCase();
      const changed: Draft<CardInstance>[] = [];
      for (const id of a.cards) {
        const c = card(d, id);
        if (c.zone !== 'battlefield') continue;
        const list = c.abilities ?? [];
        const has = list.some((x) => x.toLowerCase() === key);
        if (a.on === has) continue;
        if (a.on && list.length >= MAX_ABILITIES) fail(`A card can carry at most ${MAX_ABILITIES} ability markers`);
        c.abilities = a.on ? [...list, name] : list.filter((x) => x.toLowerCase() !== key);
        changed.push(c);
      }
      if (!changed.length) return;
      const what = changed.length === 1 ? (changed[0].faceDown ? 'a face-down card' : cardName(d, changed[0])) : `${changed.length} cards`;
      const lower = name.toLowerCase();
      log(d, actor, t, a.on ? `${pname(d, actor)} gives ${what} ${lower}` : `${pname(d, actor)} removes ${lower} from ${what}`, {
        cards: changed.length === 1 && !changed[0].faceDown ? [changed[0].defId] : undefined,
      });
      return;
    }
    case 'clearAbilities': {
      const changed = a.cards.map((id) => card(d, id)).filter((c) => c.zone === 'battlefield' && c.abilities?.length);
      changed.forEach((c) => (c.abilities = []));
      if (!changed.length) return;
      const what = changed.length === 1 ? (changed[0].faceDown ? 'a face-down card' : cardName(d, changed[0])) : `${changed.length} cards`;
      log(d, actor, t, `${pname(d, actor)} clears the ability markers on ${what}`);
      return;
    }
    case 'sick': {
      // a visual reminder only, so it isn't logged
      for (const id of a.cards) {
        const c = card(d, id);
        if (c.zone === 'battlefield') c.sick = a.sick;
      }
      return;
    }
    case 'flip': {
      for (const id of a.cards) {
        const c = card(d, id);
        if (c.zone !== 'battlefield' && c.zone !== 'exile') continue;
        c.faceDown = !c.faceDown;
        log(d, actor, t, c.faceDown ? `${pname(d, actor)} turns a card face down` : `${pname(d, actor)} turns ${cardName(d, c)} face up`, {
          cards: c.faceDown ? undefined : [c.defId],
        });
      }
      return;
    }
    case 'transform': {
      for (const id of a.cards) {
        const c = card(d, id);
        const def = d.defs[c.defId];
        if (!def || (def.faces.length < 2 && !def.rotateOnTransform)) continue;
        c.transformed = !c.transformed;
        log(d, actor, t, `${pname(d, actor)} transforms ${def.faces[c.transformed ? 0 : 1]?.name ?? def.name} into ${cardName(d, c)}`, {
          cards: [c.defId],
        });
      }
      return;
    }
    case 'counter': {
      // "+1/0" and "+1/+0" are the same counter, so they stack
      const kind = normalizeCounterKind(a.kind);
      const cards = a.cards.map((id) => card(d, id));
      for (const c of cards) {
        const next = Math.max(0, (own(c.counters, kind) ?? 0) + a.delta);
        if (next > 0) checkKinds(c.counters, kind, 'A card');
        if (next === 0) delete c.counters[kind];
        else c.counters[kind] = next;
      }
      if (cards.length === 1) {
        const c = cards[0];
        log(d, actor, t, `${pname(d, actor)} sets ${kind} counters on ${c.faceDown ? 'a face-down card' : cardName(d, c)} to ${c.counters[kind] ?? 0}`, {
          key: `counter:${c.id}:${kind}`,
        });
      } else {
        log(d, actor, t, `${pname(d, actor)} ${a.delta > 0 ? 'adds' : 'removes'} ${kind} counters on ${cards.length} cards`);
      }
      return;
    }
    case 'createToken': {
      if (!own(d.players, a.controller)) fail('Unknown controller');
      // never let a token def overwrite a real card's def (it would change cards in play)
      const existing = own(d.defs, a.def.id);
      if (existing && !existing.isToken) fail('That card id is already in use');
      const count = Math.max(1, Math.min(20, a.count));
      checkTokenRoom(d, a.controller, count);
      const kinds = new Set(tokensOf(d, a.controller).map((c) => c.defId));
      if (kinds.size >= MAX_TOKEN_KINDS && !kinds.has(a.def.id) && !kinds.has(`${a.def.id}.${a.controller}`)) fail(`You can have at most ${MAX_TOKEN_KINDS} different tokens out`);
      dropUnusedTokenDefs(d);
      const defId = addDef(d, a.def, a.controller);
      const at = a.x !== undefined && a.y !== undefined ? { x: a.x, y: a.y } : null;
      for (let i = 0; i < count; i++) {
        const c = newInstance(d, defId, a.controller, 'hand', true);
        // explicit drop point fans out; otherwise each token finds a slot in the token zone
        place(d, c, { zone: 'battlefield', controller: a.controller }, at ? { x: at.x + i * 24, y: at.y + i * 12 } : undefined);
      }
      log(d, actor, t, `${pname(d, actor)} creates ${count === 1 ? 'a' : count} ${a.def.name} token${count === 1 ? '' : 's'}`, {
        cards: [defId],
      });
      return;
    }
    case 'cloneCard': {
      const src = card(d, a.card);
      if (src.zone !== 'battlefield') fail('Can only copy cards on the battlefield');
      checkTokenRoom(d, src.controller, 1);
      // created "in hand" so place() treats it as entering the battlefield
      const c = newInstance(d, src.defId, src.controller, 'hand', true);
      place(d, c, { zone: 'battlefield', controller: src.controller });
      c.transformed = src.transformed;
      log(d, actor, t, `${pname(d, actor)} creates a token copy of ${cardName(d, src)}`, { cards: [src.defId] });
      return;
    }
    case 'tidy': {
      if (!a.positions) fail('Unresolved tidy');
      for (const [id, pos] of Object.entries(a.positions)) {
        const c = own(d.cards, id);
        if (!c || c.zone !== 'battlefield' || c.controller !== a.player) continue;
        const p = clampToPlay(pos.x, pos.y);
        c.x = p.x;
        c.y = p.y;
      }
      return;
    }
    case 'reveal': {
      const cards = a.cards.map((id) => card(d, id));
      log(d, actor, t, `${pname(d, actor)} reveals ${nameList(cards.map((c) => cardName(d, c)))}`, {
        cards: cards.map((c) => c.defId),
      });
      return;
    }
    case 'revealHand': {
      const p = me();
      const cards = p.zones.hand.map((id) => card(d, id));
      log(d, actor, t, cards.length ? `${p.name} reveals their hand: ${nameList(cards.map((c) => cardName(d, c)))}` : `${p.name} reveals an empty hand`, {
        cards: cards.map((c) => c.defId),
      });
      return;
    }
    case 'peek': {
      if (a.zone !== 'library') return;
      const owner = a.owner === actor ? 'their' : `${pname(d, a.owner)}'s`;
      const text =
        a.kind === 'scry'
          ? `scries ${a.n}`
          : a.kind === 'surveil'
            ? `surveils ${a.n}`
            : a.kind === 'search'
              ? `searches ${owner} library`
              : a.kind === 'look'
                ? `looks at the top ${cardsPhrase(a.n ?? 1)} of ${owner} library`
                : `looks through ${owner} library`;
      log(d, actor, t, `${pname(d, actor)} ${text}`);
      return;
    }

    // ------------------------------------------------------------ players
    case 'life': {
      const p = player(d, a.player);
      const last = d.log[d.log.length - 1];
      const key = `life:${p.id}`;
      const base = last?.key === key && last.actor === actor && t - last.t < COALESCE_MS ? (last.base ?? p.life) : p.life;
      const wasOut = isOut(p);
      p.life += a.delta;
      log(d, actor, t, `${p.name}'s life: ${base} → ${p.life}`, { key, base });
      noteStanding(d, p, wasOut, t);
      return;
    }
    case 'playerCounter': {
      const p = player(d, a.player);
      const wasOut = isOut(p);
      const next = Math.max(0, (own(p.counters, a.kind) ?? 0) + a.delta);
      if (next > 0) checkKinds(p.counters, a.kind, 'A player');
      if (next === 0) delete p.counters[a.kind];
      else p.counters[a.kind] = next;
      log(d, actor, t, `${p.name}'s ${a.kind}: ${next}`, { key: `pc:${p.id}:${a.kind}` });
      noteStanding(d, p, wasOut, t);
      return;
    }
    case 'cmdDamage': {
      const p = player(d, a.player);
      const src = player(d, a.source);
      const prev = own(p.cmdDamage, src.id) ?? 0;
      const wasOut = isOut(p);
      const next = Math.max(0, prev + a.delta);
      p.cmdDamage[src.id] = next;
      p.life -= next - prev;
      log(d, actor, t, `${p.name} has taken ${next} commander damage from ${src.name} (life ${p.life})`, {
        key: `cmd:${p.id}:${src.id}`,
      });
      noteStanding(d, p, wasOut, t);
      return;
    }
    case 'concede': {
      const p = me();
      if (p.conceded) return;
      const wasOut = isOut(p);
      p.conceded = true;
      log(d, null, t, `${p.name} has conceded`, { kind: 'system' });
      if (!wasOut) callWinner(d, t);
      if (d.phase === 'mulligan') maybeFinishMulligans(d, t);
      else if (d.turn.active === p.id) beginTurn(d, nextActive(d, p.id), t);
      return;
    }

    // ------------------------------------------------------------ turn
    case 'nextStep': {
      if (d.phase !== 'playing') fail('The game is not in progress');
      const next = stepAfter(d);
      if (!next) beginTurn(d, nextActive(d, d.turn.active), t);
      else enterStep(d, next, t);
      return;
    }
    case 'passTurn': {
      if (d.phase !== 'playing') fail('The game is not in progress');
      beginTurn(d, nextActive(d, d.turn.active), t);
      return;
    }

    // ------------------------------------------------------------ shared
    case 'roll': {
      const results = a.results;
      if (!results?.length || results.length > MAX_DICE || !(a.sides >= 2)) fail('Unresolved roll');
      const total = results.reduce((n, r) => n + r, 0);
      const what =
        results.length === 1
          ? `a d${a.sides}: ${results[0]}`
          : `${results.length}d${a.sides}: ${results.join(', ')} (total ${total})`;
      log(d, actor, t, `${pname(d, actor)} rolls ${what}`, {
        kind: 'system',
        roll: { kind: 'die', sides: a.sides, results: [...results] },
      });
      return;
    }
    case 'coin': {
      if (!a.result) fail('Unresolved coin');
      log(d, actor, t, `${pname(d, actor)} flips a coin: ${a.result}`, {
        kind: 'system',
        roll: { kind: 'coin', results: [a.result] },
      });
      return;
    }
    case 'planarRoll': {
      if (!a.result) fail('Unresolved roll');
      log(d, actor, t, `${pname(d, actor)} rolls the planar die: ${a.result}`, {
        kind: 'system',
        roll: { kind: 'planar', results: [a.result] },
      });
      if (a.result === 'planeswalk') planeswalk(d, actor, t);
      return;
    }
    case 'planeswalk': {
      planeswalk(d, actor, t);
      return;
    }
    case 'flipTable': {
      if (!d.settings.tableFlip) fail('Table flips are turned off at this table');
      if (d.phase === 'lobby') fail('There is no table to flip yet');
      // t comes from the envelope, so the cooldown is the same on every peer
      const last = d.log.findLast((l) => l.fx === 'tableFlip');
      if (last && t - last.t < TABLE_FLIP_COOLDOWN_MS) fail('The table is still settling…');
      log(d, actor, t, `${pname(d, actor)} flips the table! (╯°□°)╯︵ ┻━┻`, { kind: 'system', fx: 'tableFlip' });
      return;
    }
    case 'addDie': {
      const p = me();
      if (d.phase === 'lobby') fail('The game has not started yet');
      if (a.value === undefined) fail('Unresolved die');
      if (!Number.isInteger(a.value) || a.value < 1 || a.value > a.sides) fail('Invalid die value');
      d.dice ??= {};
      if (Object.values(d.dice).filter((x) => x.owner === p.id).length >= MAX_BOARD_DICE) {
        fail(`You can have at most ${MAX_BOARD_DICE} dice on the table`);
      }
      const id = `d${d.nextId++}`;
      const pos = a.on ? (dieHost(d, a.on, p.id), clampDieOffset(a.x, a.y)) : clampDie(a.x, a.y);
      const x: BoardDie = { id, owner: p.id, sides: a.sides, value: a.value, x: pos.x, y: pos.y, rolls: a.on ? 0 : 1 };
      if (a.on) x.on = a.on;
      d.dice[id] = x;
      log(d, actor, t, a.on ? `${p.name} puts ${dieLabel(d, x)}` : `${p.name} puts a d${a.sides} on the table, rolling ${a.value}`);
      return;
    }
    case 'moveDie': {
      const x = die(d, a.die);
      if (a.on) {
        dieHost(d, a.on, x.owner);
        const pos = clampDieOffset(a.x, a.y);
        x.on = a.on;
        x.x = pos.x;
        x.y = pos.y;
      } else {
        const pos = clampDie(a.x, a.y);
        delete x.on;
        x.x = pos.x;
        x.y = pos.y;
      }
      return; // like nudging a card, moving a die isn't logged
    }
    case 'rollDie': {
      const x = die(d, a.die);
      if (a.value === undefined) fail('Unresolved roll');
      if (!Number.isInteger(a.value) || a.value < 1 || a.value > x.sides) fail('Invalid die value');
      x.value = a.value;
      x.rolls += 1;
      log(d, actor, t, `${pname(d, actor)} rolls ${dieLabel(d, x)}: ${a.value}`, { kind: 'system' });
      return;
    }
    case 'setDie': {
      const x = die(d, a.die);
      if (a.value > x.sides) fail(`A d${x.sides} only goes up to ${x.sides}`);
      if (a.value === x.value) return;
      x.value = a.value;
      log(d, actor, t, `${pname(d, actor)} turns ${dieLabel(d, x)} to ${a.value}`, { key: `die:${x.id}` });
      return;
    }
    case 'removeDie': {
      const x = die(d, a.die);
      log(d, actor, t, `${pname(d, actor)} picks up ${dieLabel(d, x)}`);
      delete d.dice![x.id];
      return;
    }
    case 'chat': {
      const text = a.text.trim().slice(0, MAX_CHAT);
      if (text) log(d, actor, t, text, { kind: 'chat' });
      return;
    }
    case 'watcherChat': {
      const text = a.text.trim().slice(0, MAX_CHAT);
      if (text) log(d, null, t, text, { kind: 'chat', from: a.name.trim().slice(0, 24) || 'Someone' });
      return;
    }
    case 'undo':
      fail('Undo is handled by the host');
  }
}

function planeswalk(d: D, actor: PlayerId | null, t: number) {
  if (d.planar.active) d.planar.deck.push(d.planar.active);
  const next = d.planar.deck.shift() ?? null;
  d.planar.active = next;
  if (!next) fail('There is no planar deck');
  const c = d.cards[next];
  log(d, actor, t, `${pname(d, actor)} planeswalks to ${cardName(d, c)}`, { cards: [c.defId] });
}

/** Cards in a player's pile, as instances. */
export function pile(s: GameState, pid: PlayerId, zone: PileZone): CardInstance[] {
  return (s.players[pid]?.zones[zone] ?? []).map((id) => s.cards[id]).filter(Boolean);
}
