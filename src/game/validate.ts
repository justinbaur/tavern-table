// Host-side validation of intents. Peers are untrusted: every intent is
// rebuilt here from scratch, field by field, before it reaches resolve() and
// the reducer. Anything unexpected throws ActionError and is dropped.
//
// Rebuilding (rather than checking and passing the original through) matters:
// unknown keys, including JSON-parsed "__proto__" keys, never survive.

import { CORRECTIONS, ActionError, type Action, type Dest } from './actions';
import { MAX_AIMS, MAX_CHAT, MAX_DICE, MAX_PLAYERS, PILE_ZONES, type CardDef, type CardFace, type Deck, type DeckEntry, type DeckSection, type Settings } from './types';

export const LIMITS = {
  name: 24,
  deckName: 100,
  deckEntries: 400,
  deckDefs: 400,
  deckCards: 500,
  cardsPerAction: 300,
  counterKind: 24,
  ability: 24,
  text: 200,
  oracle: 4000,
  coord: 10_000,
} as const;

const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

/** Hosts that may serve card images and symbols. */
export function isSafeImageUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 500) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'scryfall.io' || u.hostname.endsWith('.scryfall.io'));
  } catch {
    return false;
  }
}

/** Use a def's image only if it comes from Scryfall (defs arrive from peers). */
export function safeImage(url: string | undefined): string | undefined {
  return isSafeImageUrl(url) ? url : undefined;
}

// ---------------------------------------------------------------- primitives

function bad(what: string): never {
  throw new ActionError(`Invalid ${what}`);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!isObj(v)) bad(what);
  return v;
}

function str(v: unknown, max: number, what: string): string {
  if (typeof v !== 'string' || v.length > max) bad(what);
  return v;
}

function optStr(v: unknown, max: number, what: string): string | undefined {
  return v === undefined || v === null ? undefined : str(v, max, what);
}

function bool(v: unknown, what: string): boolean {
  if (typeof v !== 'boolean') bad(what);
  return v;
}

function optBool(v: unknown, what: string): boolean | undefined {
  return v === undefined ? undefined : bool(v, what);
}

function int(v: unknown, min: number, max: number, what: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) bad(what);
  return v;
}

function coord(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > LIMITS.coord) bad(what);
  return v;
}

function oneOf<T extends string>(v: unknown, options: readonly T[], what: string): T {
  if (typeof v !== 'string' || !(options as readonly string[]).includes(v)) bad(what);
  return v as T;
}

function arr(v: unknown, max: number, what: string): unknown[] {
  if (!Array.isArray(v) || v.length > max) bad(what);
  return v;
}

/** A key used to index state records: safe characters, never a reserved name. */
function key(v: unknown, re: RegExp, what: string): string {
  if (typeof v !== 'string' || !re.test(v) || RESERVED.has(v)) bad(what);
  return v;
}

const playerId = (v: unknown) => key(v, /^p\d{1,6}$/, 'player');
const cardId = (v: unknown) => key(v, /^c\d{1,7}$/, 'card');
const dieId = (v: unknown) => key(v, /^d\d{1,7}$/, 'die');
const defId = (v: unknown) => key(v, /^[A-Za-z0-9:_.-]{1,64}$/, 'card id');
const ability = (v: unknown) => {
  const k = str(v, LIMITS.ability, 'ability').trim();
  if (!k || RESERVED.has(k) || !/^[\p{L}\p{N} \-'.]+$/u.test(k)) bad('ability');
  return k;
};
const counterKind = (v: unknown) => {
  const k = str(v, LIMITS.counterKind, 'counter').trim();
  if (!k || RESERVED.has(k) || !/^[\p{L}\p{N} +\-/'.]+$/u.test(k)) bad('counter');
  return k;
};

function cardIds(v: unknown, min = 1): string[] {
  const ids = arr(v, LIMITS.cardsPerAction, 'cards').map(cardId);
  if (ids.length < min) bad('cards');
  return ids;
}

// ---------------------------------------------------------------- decks

const COLORS = ['W', 'U', 'B', 'R', 'G'] as const;
const SECTIONS: readonly DeckSection[] = ['commander', 'main', 'side', 'planar', 'token'];

function face(v: unknown): CardFace {
  const f = obj(v, 'card face');
  return {
    name: str(f.name, LIMITS.text, 'card name'),
    manaCost: optStr(f.manaCost, 100, 'mana cost'),
    typeLine: str(f.typeLine ?? '', LIMITS.text, 'type line'),
    oracleText: optStr(f.oracleText, LIMITS.oracle, 'oracle text'),
    power: optStr(f.power, 10, 'power'),
    toughness: optStr(f.toughness, 10, 'toughness'),
    loyalty: optStr(f.loyalty, 10, 'loyalty'),
  };
}

export function validateDef(v: unknown): CardDef {
  const d = obj(v, 'card');
  const faces = arr(d.faces, 8, 'card faces').map(face);
  if (!faces.length) bad('card faces');
  const images = arr(d.images, 2, 'card images').map((u) => (isSafeImageUrl(u) ? u : bad('card image')));
  const cmc = d.cmc ?? 0;
  if (typeof cmc !== 'number' || !Number.isFinite(cmc) || cmc < 0 || cmc > 1_000_000) bad('mana value');
  const out: CardDef = {
    id: defId(d.id),
    name: str(d.name, LIMITS.text, 'card name'),
    layout: str(d.layout ?? 'normal', 40, 'layout'),
    typeLine: str(d.typeLine ?? '', LIMITS.text, 'type line'),
    cmc,
    colorIdentity: [...new Set(arr(d.colorIdentity ?? [], 5, 'colors').map((c) => oneOf(c, COLORS, 'color')))],
    faces,
    images,
  };
  if (optBool(d.rotateOnTransform, 'layout')) out.rotateOnTransform = true;
  if (optBool(d.isToken, 'token flag')) out.isToken = true;
  if (d.tokens !== undefined) {
    out.tokens = arr(d.tokens, 100, 'related tokens').map((t) => {
      const o = obj(t, 'related token');
      return { id: defId(o.id), name: str(o.name, LIMITS.text, 'token name') };
    });
  }
  return out;
}

export function validateDeck(v: unknown): Deck {
  const d = obj(v, 'deck');
  const defs = arr(d.defs, LIMITS.deckDefs, 'deck').map(validateDef);
  const known = new Set(defs.map((x) => x.id));
  let cards = 0;
  const entries = arr(d.entries, LIMITS.deckEntries, 'deck').map((e): DeckEntry => {
    const o = obj(e, 'deck entry');
    const entry = { defId: defId(o.defId), qty: int(o.qty, 1, 250, 'quantity'), section: oneOf(o.section, SECTIONS, 'deck section') };
    if (!known.has(entry.defId)) bad('deck: missing card data');
    cards += entry.qty;
    return entry;
  });
  if (cards > LIMITS.deckCards) bad('deck: too many cards');
  return { name: str(d.name, LIMITS.deckName, 'deck name'), entries, defs };
}

// ---------------------------------------------------------------- actions

function dest(v: unknown): Dest {
  const d = obj(v, 'destination');
  if (d.zone === 'battlefield') return { zone: 'battlefield', controller: playerId(d.controller) };
  const zone = oneOf(d.zone, PILE_ZONES, 'zone');
  const i = d.index;
  if (i === undefined) return { zone };
  if (i === 'top' || i === 'bottom') return { zone, index: i };
  return { zone, index: int(i, 0, 1000, 'position') };
}

function settings(v: unknown): Partial<Settings> {
  const s = obj(v, 'settings');
  const out: Partial<Settings> = {};
  if (s.startingLife !== undefined) out.startingLife = int(s.startingLife, 1, 999, 'starting life');
  if (s.freeMulligan !== undefined) out.freeMulligan = bool(s.freeMulligan, 'settings');
  if (s.autoDraw !== undefined) out.autoDraw = bool(s.autoDraw, 'settings');
  if (s.upkeep !== undefined) out.upkeep = bool(s.upkeep, 'settings');
  if (s.tableFlip !== undefined) out.tableFlip = bool(s.tableFlip, 'settings');
  return out;
}

const SEAT_KEY = /^[0-9a-f]{64}$/;

/**
 * Validate and rebuild an intent. Fields the host fills in itself (shuffle
 * orders, die results, tidy positions, who goes first) are dropped here.
 * `join` is only accepted from the host's connection handling (actor null).
 */
export function validateIntent(raw: unknown, actor: string | null): Action {
  const a = obj(raw, 'action');
  const delta = (max: number) => int(a.delta, -max, max, 'amount');
  const count = (max: number) => int(a.n, 1, max, 'count');
  switch (a.type) {
    case 'join':
      if (actor !== null) bad('action');
      return { type: 'join', seatKey: key(a.seatKey, SEAT_KEY, 'seat'), name: str(a.name, 100, 'name') };
    case 'setName':
      return { type: 'setName', name: str(a.name, 100, 'name') };
    case 'setDeck':
      return { type: 'setDeck', deck: a.deck === null ? null : validateDeck(a.deck) };
    case 'settings':
      return { type: 'settings', settings: settings(a.settings) };
    case 'kick':
      return { type: 'kick', player: playerId(a.player) };
    case 'addBot':
      return { type: 'addBot', name: str(a.name, 100, 'name'), via: str(a.via, 100, 'via') };
    case 'takeSeat':
      if (actor !== null) bad('action');
      return { type: 'takeSeat', player: playerId(a.player), seatKey: key(a.seatKey, SEAT_KEY, 'seat'), name: str(a.name, 100, 'name') };
    case 'start':
    case 'mulligan':
    case 'keep':
    case 'shuffle':
    case 'untapAll':
    case 'revealHand':
    case 'concede':
    case 'nextStep':
    case 'passTurn':
    case 'flipTable':
    case 'coin':
    case 'planarRoll':
    case 'planeswalk':
    case 'undo':
      return { type: a.type };
    case 'bottomCard':
      return { type: 'bottomCard', card: cardId(a.card) };
    case 'move': {
      const cards = cardIds(a.cards);
      const out: Action = { type: 'move', cards, to: dest(a.to) };
      if (a.positions !== undefined) {
        out.positions = arr(a.positions, cards.length, 'positions').map((p) => {
          const o = obj(p, 'position');
          return { x: coord(o.x, 'position'), y: coord(o.y, 'position') };
        });
      }
      const faceDown = optBool(a.faceDown, 'face-down flag');
      if (faceDown !== undefined) out.faceDown = faceDown;
      return out;
    }
    case 'draw':
      return { type: 'draw', n: count(250) };
    case 'mill':
      return { type: 'mill', n: count(250) };
    case 'exileTop': {
      const faceDown = optBool(a.faceDown, 'face-down flag');
      return faceDown === undefined ? { type: 'exileTop', n: count(250) } : { type: 'exileTop', n: count(250), faceDown };
    }
    case 'tap':
      return { type: 'tap', cards: cardIds(a.cards), tapped: bool(a.tapped, 'tap state') };
    case 'correct': {
      const inner = obj(a.action, 'correction');
      // checked before recursing, so corrections can't be nested
      if (typeof inner.type !== 'string' || !CORRECTIONS.has(inner.type)) bad('correction');
      return { type: 'correct', player: playerId(a.player), action: validateIntent(inner, actor) };
    }
    case 'attack':
      return { type: 'attack', cards: cardIds(a.cards), player: playerId(a.player) };
    case 'aim':
      return { type: 'aim', card: cardId(a.card), players: arr(a.players, MAX_PLAYERS, 'targets').map(playerId), cards: arr(a.cards, MAX_AIMS, 'targets').map(cardId) };
    case 'sick':
      return { type: 'sick', cards: cardIds(a.cards), sick: bool(a.sick, 'summoning sickness') };
    case 'ability':
      return { type: 'ability', cards: cardIds(a.cards), ability: ability(a.ability), on: bool(a.on, 'ability') };
    case 'clearAbilities':
      return { type: 'clearAbilities', cards: cardIds(a.cards) };
    case 'flip':
      return { type: 'flip', cards: cardIds(a.cards) };
    case 'transform':
      return { type: 'transform', cards: cardIds(a.cards) };
    case 'reveal':
      return { type: 'reveal', cards: cardIds(a.cards) };
    case 'counter':
      return { type: 'counter', cards: cardIds(a.cards), kind: counterKind(a.kind), delta: delta(100) };
    case 'createToken': {
      const out: Action = {
        type: 'createToken',
        def: { ...validateDef(a.def), isToken: true },
        controller: playerId(a.controller),
        count: int(a.count, 1, 20, 'token count'),
      };
      if (a.x !== undefined || a.y !== undefined) {
        out.x = coord(a.x, 'position');
        out.y = coord(a.y, 'position');
      }
      return out;
    }
    case 'cloneCard':
      return { type: 'cloneCard', card: cardId(a.card) };
    case 'tidy':
      return { type: 'tidy', player: playerId(a.player) };
    case 'peek': {
      const out: Action = {
        type: 'peek',
        zone: oneOf(a.zone, PILE_ZONES, 'zone'),
        owner: playerId(a.owner),
        kind: oneOf(a.kind, ['scry', 'surveil', 'look', 'search', 'view'] as const, 'look'),
      };
      if (a.n !== undefined) out.n = int(a.n, 0, 250, 'count');
      return out;
    }
    case 'life':
      return { type: 'life', player: playerId(a.player), delta: delta(1000) };
    case 'playerCounter':
      return { type: 'playerCounter', player: playerId(a.player), kind: counterKind(a.kind), delta: delta(1000) };
    case 'cmdDamage':
      return { type: 'cmdDamage', player: playerId(a.player), source: playerId(a.source), delta: delta(100) };
    case 'roll': {
      const out: Action = { type: 'roll', sides: int(a.sides, 2, 1000, 'die') };
      if (a.count !== undefined) out.count = int(a.count, 1, MAX_DICE, 'dice count');
      return out;
    }
    case 'chat':
      return { type: 'chat', text: str(a.text, MAX_CHAT, 'message') };
    case 'watcherChat':
      if (actor !== null) bad('action');
      return { type: 'watcherChat', name: str(a.name, 100, 'name'), text: str(a.text, MAX_CHAT, 'message') };
    case 'addDie': {
      const out: Action = {
        type: 'addDie',
        sides: int(a.sides, 2, 100, 'die'),
        x: coord(a.x, 'position'),
        y: coord(a.y, 'position'),
      };
      if (a.on !== undefined) out.on = cardId(a.on);
      return out;
    }
    case 'moveDie': {
      const out: Action = { type: 'moveDie', die: dieId(a.die), x: coord(a.x, 'position'), y: coord(a.y, 'position') };
      if (a.on !== undefined) out.on = cardId(a.on);
      return out;
    }
    case 'rollDie':
      return { type: 'rollDie', die: dieId(a.die) };
    case 'setDie':
      return { type: 'setDie', die: dieId(a.die), value: int(a.value, 1, 100, 'die value') };
    case 'removeDie':
      return { type: 'removeDie', die: dieId(a.die) };
    default:
      bad('action');
  }
}
