// The AI player's tools: provider-neutral JSON schemas, each mapped onto the
// game's existing Actions and run as the bot (through the host engine, so the
// usual validation and hands-off rules apply). A refused move comes back to the
// model as text; nothing here throws into the UI.

import type { Action, Dest } from '../game/actions';
import { MAX_BOT_CHAT, type CardDef, type CardId, type CardInstance, type GameState, type PlayerId } from '../game/types';
import { lastSeq } from './combat';
import { bestFinds, comesIn } from './autopilot';
import { effectCalls, effectHints, searchDest, searchFor, type Place } from './effects';
import { readFilter, thingDef } from './filter';
import { costNow, manaCostOf, manaSources, manaTotal, painWith, payWith, spentWith, taxOf, usable } from './mana';
import { briefing, canAttack, castableNow, isCreature, movesLeft, optionsText, type TurnMemo } from './options';
import { cameIn, isSick } from './sickness';
import { botCanSee, frontFace, isLand, ptLabel, type HandleBook } from './view';

export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema for the input object. */
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolCtx {
  me: PlayerId;
  state(): GameState;
  /** Run an action as the bot; null on success, otherwise why it was refused. */
  act(a: Action): string | null;
  /** A new play starts: everything until the next one is taken back together. `ban` keeps it from being made again this turn. */
  begin?(what: string, ban?: string): void;
  /** It cast this card: abilities that trigger on casting. */
  cast?(card: CardId): void;
  book: HandleBook;
  /** Look a token up by name (Scryfall). */
  findToken(name: string): Promise<CardDef | null>;
  /** This turn's land drop and new arrivals (shared by every run in one turn). */
  turn: TurnMemo;
  /** Set by pass_turn / done, so the driver knows the run is over. */
  finished: { passed: boolean; done: boolean };
}

const card = { type: 'string', description: 'A card handle from the briefing, e.g. "H3" or "B12" (a card name also works).' };
const cards = { type: 'array', items: card, description: 'Card handles, e.g. ["B4", "B7"].' };

export const TOOLS: ToolDef[] = [
  { name: 'look', description: 'Get a fresh briefing of the whole game (boards, your hand, recent log).', parameters: { type: 'object', properties: {} } },
  {
    name: 'draw',
    description:
      'Draw cards because a card tells you to. NOT for your normal draw: that already happened at the start of your turn.',
    parameters: {
      type: 'object',
      properties: {
        because: { type: 'string', description: 'Handle of the card whose text says to draw, e.g. "B5".' },
        count: { type: 'integer', minimum: 1, maximum: 10, description: 'Default 1.' },
      },
      required: ['because'],
    },
  },
  {
    name: 'play_card',
    description:
      'Play a card from your hand or command zone. A land: one per turn, in your main step. A spell: this taps your lands and other mana sources to pay its mana cost for you, and refuses if you cannot afford it. Permanents go onto the battlefield; instants and sorceries go to your graveyard after you announce them.',
    parameters: {
      type: 'object',
      properties: {
        card,
        tapped: { type: 'boolean', description: 'Only for a card whose text says it may enter tapped. Leave out otherwise.' },
        already_paid: { type: 'boolean', description: 'Only if you already paid another way (e.g. with a Treasure). Default false.' },
      },
      required: ['card'],
    },
  },
  {
    name: 'search_library',
    description:
      'Search your library for cards when a card tells you to (e.g. "search your library for a basic land card"), then shuffle. They go where that card says.',
    parameters: {
      type: 'object',
      properties: {
        because: { type: 'string', description: 'Handle of the card whose text says to search your library, e.g. "G5".' },
        find: { type: 'string', description: 'What to look for: a name or type words, e.g. "basic land", "Forest", "creature", "Plains or Island".' },
        count: { type: 'integer', minimum: 1, maximum: 3, description: 'Default 1.' },
      },
      required: ['because', 'find'],
    },
  },
  { name: 'tap', description: 'Tap your cards (e.g. lands for mana, or to use a {T} ability).', parameters: { type: 'object', properties: { cards }, required: ['cards'] } },
  { name: 'untap', description: 'Untap your cards.', parameters: { type: 'object', properties: { cards }, required: ['cards'] } },
  {
    name: 'move_card',
    description: 'Move one of your cards to a zone (e.g. a creature that died goes to the graveyard).',
    parameters: {
      type: 'object',
      properties: {
        card,
        zone: { type: 'string', enum: ['battlefield', 'hand', 'graveyard', 'exile', 'command', 'library_top', 'library_bottom'] },
      },
      required: ['card', 'zone'],
    },
  },
  {
    name: 'add_counter',
    description: 'Add counters to one of your permanents (negative amount removes). Kinds like "+1/+1", "-1/-1", "loyalty", "charge".',
    parameters: {
      type: 'object',
      properties: { card, kind: { type: 'string' }, amount: { type: 'integer', minimum: -20, maximum: 20 } },
      required: ['card', 'kind', 'amount'],
    },
  },
  {
    name: 'change_life',
    description: "Change a player's life total, e.g. paying life or gaining it (negative for loss). Players defend themselves: do not apply your own combat damage to others.",
    parameters: {
      type: 'object',
      properties: { player: { type: 'string', description: 'A player handle like "P2", a name, or "me".' }, amount: { type: 'integer', minimum: -100, maximum: 100 } },
      required: ['player', 'amount'],
    },
  },
  {
    name: 'attack',
    description:
      'Declare an attack: taps your attackers (unless they have vigilance) and announces it. The defender decides blocks and applies damage themselves.',
    parameters: {
      type: 'object',
      properties: { attackers: cards, player: { type: 'string', description: 'Who to attack: a player handle like "P2" or a name.' } },
      required: ['attackers', 'player'],
    },
  },
  { name: 'chat', description: 'Say something to the table, in character.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'roll', description: 'Roll a die for everyone to see.', parameters: { type: 'object', properties: { sides: { type: 'integer', minimum: 2, maximum: 100 } }, required: ['sides'] } },
  {
    name: 'create_token',
    description: 'Create tokens under your control by name, e.g. "Treasure", "Goblin 1/1", "Soldier 1/1".',
    parameters: { type: 'object', properties: { name: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['name'] },
  },
  { name: 'next_step', description: 'Your turn only: move on to the next step (e.g. from main 1 to combat).', parameters: { type: 'object', properties: {} } },
  { name: 'pass_turn', description: 'Your turn only: end your turn. Call this when you have nothing more to do.', parameters: { type: 'object', properties: {} } },
  { name: 'done', description: "Not your turn: you're finished responding (or decided to do nothing).", parameters: { type: 'object', properties: {} } },
];

/** The tools a job needs: fewer choices help small models. */
export function toolsFor(kind: 'turn' | 'chat' | 'react'): ToolDef[] {
  const skip = kind === 'turn' ? ['done'] : ['pass_turn', 'next_step', 'attack'];
  return TOOLS.filter((t) => !skip.includes(t.name));
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const int = (v: unknown, def: number, lo: number, hi: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.trunc(n))) : def;
};

function pname(s: GameState, id: PlayerId) {
  return s.players[id]?.name ?? 'someone';
}

/** Resolve a card handle ("H3", "B12", "12") or a name the bot can see. */
export function findCard(s: GameState, ctx: Pick<ToolCtx, 'me' | 'book'>, ref: unknown): CardInstance | string {
  const r = str(ref);
  if (!r) return 'No card given';
  // models often add the name: "H1 Forest"
  const m = /^[A-Za-z]?#?(\d{1,5})$/.exec(r) ?? /^[HBGEC](\d{1,5})\b/.exec(r);
  if (m) {
    const n = Number(m[1]);
    for (const [id, k] of ctx.book.num) {
      if (k === n) {
        const c = s.cards[id];
        if (!c) return `${r} is no longer in the game`;
        if (!botCanSee(c, ctx.me) && c.owner !== ctx.me) return `You can't see ${r}`;
        return c;
      }
    }
    return `There is no card ${r}. Use the handles from the briefing.`;
  }
  // by name: your own cards first (hand, battlefield, then other piles), then anything visible
  const want = r.toLowerCase();
  const name = (c: CardInstance) => {
    const def = s.defs[c.defId];
    return def ? [def.name, ...def.faces.map((f) => f.name)].map((x) => x.toLowerCase()) : [];
  };
  const me = s.players[ctx.me];
  const pool: CardInstance[] = [
    ...me.zones.hand.map((id) => s.cards[id]),
    ...s.battlefield.map((id) => s.cards[id]).filter((c) => c.controller === ctx.me),
    ...me.zones.command.map((id) => s.cards[id]),
    ...me.zones.graveyard.map((id) => s.cards[id]),
    ...me.zones.exile.map((id) => s.cards[id]),
  ].filter(Boolean);
  const hit = pool.find((c) => name(c).includes(want)) ?? pool.find((c) => name(c).some((n) => n.startsWith(want)));
  return hit ?? `No card of yours called "${r}"`;
}

/** Resolve a player handle ("P2"), a name, or "me". */
export function findPlayer(s: GameState, me: PlayerId, ref: unknown): PlayerId | string {
  const r = str(ref).toLowerCase();
  if (!r) return 'No player given';
  if (r === 'me' || r === 'you' || r === 'myself') return me;
  const m = /^p(\d)$/.exec(r);
  if (m && s.order[Number(m[1]) - 1]) return s.order[Number(m[1]) - 1];
  const hit = s.order.find((id) => s.players[id].name.toLowerCase() === r) ?? s.order.find((id) => s.players[id].name.toLowerCase().startsWith(r));
  return hit ?? `No player "${ref}"`;
}

const isPermanentDef = (def: CardDef | undefined, transformed = false) =>
  !!def && /\b(Land|Creature|Artifact|Enchantment|Planeswalker|Battle)\b/.test(frontFace(def, transformed).typeLine);

function label(s: GameState, c: CardInstance, ctx: Pick<ToolCtx, 'book'>): string {
  const def = s.defs[c.defId];
  const k = ctx.book.num.get(c.id);
  const prefix = c.zone === 'hand' ? 'H' : c.zone === 'battlefield' ? 'B' : c.zone === 'graveyard' ? 'G' : c.zone === 'exile' ? 'E' : 'C';
  return `${k !== undefined ? `${prefix}${k} ` : ''}${def ? frontFace(def, c.transformed).name : 'a card'}`;
}

/** Give newly seen cards numbers, so a result can name them by handle. */
function number(ctx: Pick<ToolCtx, 'book'>, ids: CardId[]) {
  for (const id of ids) if (!ctx.book.num.has(id)) ctx.book.num.set(id, ++ctx.book.next);
}

function ptText(def: CardDef | undefined, c: CardInstance): string {
  const pt = def ? ptLabel(def, c) : null;
  return pt ? ` (${pt})` : '';
}

/**
 * Obvious moves still open, as a reply that turns the bot back; null when there
 * are none or it was already told (once per kind of move each turn).
 */
export function unfinished(s: GameState, ctx: Pick<ToolCtx, 'me' | 'book' | 'turn'>): string | null {
  // a played card's effect it skipped (told once, then forgotten)
  const owed = ctx.turn.owed.splice(0);
  if (owed.length) return `Not yet: cards you played this turn still need: ${owed.join('; ')}. Do that now. (If it doesn't apply, call pass_turn again.)`;
  const left = movesLeft(s, ctx.me, ctx.book, ctx.turn).filter((m) => !ctx.turn.nudged.has(m.kind));
  if (!left.length) return null;
  left.forEach((m) => ctx.turn.nudged.add(m.kind));
  const tools = [...new Set(left.map((m) => (m.kind === 'attack' ? 'attack' : 'play_card')))].join(' or ');
  return `Not yet: you can still ${left.map((m) => m.text).join('; ')}. Do that now with ${tools}. (If you really want to skip it, call pass_turn again.)`;
}

/**
 * What a card says about how it enters: tapped (`asked`: a model wants it
 * tapped), paying life not to, with counters. The card's text decides, never a
 * model. `how` is worked out before it moves, when "two or more other lands" is
 * still about the others.
 */
export function arrive(ctx: Pick<ToolCtx, 'me' | 'act'>, id: CardId, how: ReturnType<typeof comesIn>, asked = false) {
  if (how.tapped || (asked && how.life > 0)) ctx.act({ type: 'tap', cards: [id], tapped: true });
  else if (how.life) ctx.act({ type: 'life', player: ctx.me, delta: -how.life });
  else if (how.reveal) ctx.act({ type: 'reveal', cards: [how.reveal] });
  for (const c of how.counters) ctx.act({ type: 'counter', cards: [id], kind: c.kind, delta: c.n });
}

/** Tap sources for mana; Treasures are sacrificed, and painlands hurt. */
export function tapFor(ctx: Pick<ToolCtx, 'me' | 'act'>, tap: CardId[], spent: CardId[], pain = 0): string | null {
  const err = tap.length ? ctx.act({ type: 'tap', cards: tap, tapped: true }) : null;
  if (!err && spent.length) ctx.act({ type: 'move', cards: spent, to: { zone: 'graveyard' } });
  if (!err && pain) ctx.act({ type: 'life', player: ctx.me, delta: -pain });
  return err;
}

/** Run one tool call. Always resolves to text for the model. */
export async function runTool(call: Pick<ToolCall, 'name' | 'input'>, ctx: ToolCtx): Promise<string> {
  const owedBefore = [...ctx.turn.owed];
  const out = await run(call, ctx);
  // it did (or properly tried) something a card asked for: cross that off
  const i = ctx.turn.owed.findIndex((o) => owedBefore.includes(o) && o.startsWith(`${call.name}(`));
  if (i >= 0 && !out.startsWith('Refused')) ctx.turn.owed.splice(i, 1);
  return out;
}

async function run(call: Pick<ToolCall, 'name' | 'input'>, ctx: ToolCtx): Promise<string> {
  const s = ctx.state();
  const me = s.players[ctx.me];
  if (!me) return 'You are no longer at the table.';
  const input = call.input ?? {};
  const act = (a: Action, ok: string) => ctx.act(a) ?? ok;
  const myTurn = s.phase === 'playing' && s.turn.active === ctx.me;

  switch (call.name) {
    case 'look':
      return briefing(s, ctx.me, ctx.book, ctx.turn);

    case 'draw': {
      // small models love to draw again after the turn's draw: make them name a reason
      const src = findCard(s, ctx, input.because);
      const says = typeof src !== 'string' && /\bdraws?\b/i.test(s.defs[src.defId]?.faces.map((f) => f.oracleText ?? '').join(' ') ?? '');
      if (!says) {
        return "Refused: your draw for the turn already happened. Only draw when a card's text tells you to, and name that card in `because`.";
      }
      const n = int(input.count, 1, 1, 10);
      const before = new Set(me.zones.hand);
      const err = ctx.act({ type: 'draw', n });
      if (err) return `Refused: ${err}`;
      const s2 = ctx.state();
      const drawn = s2.players[ctx.me].zones.hand.filter((id) => !before.has(id));
      number(ctx, drawn);
      return drawn.length ? `You drew: ${drawn.map((id) => label(s2, s2.cards[id], ctx)).join('; ')}.` : 'Your library is empty!';
    }

    case 'play_card': {
      const c = findCard(s, ctx, input.card);
      if (typeof c === 'string') return c;
      if (c.zone === 'battlefield') return `${label(s, c, ctx)} is already on the battlefield.`;
      if (c.owner !== ctx.me) return "That isn't your card.";
      if (c.zone === 'library') return "You can't play cards from your library.";
      number(ctx, [c.id]); // played by name: the hints below need its handle
      const def = s.defs[c.defId];
      if (!def) return "You can't see that card.";
      if (ctx.turn.banned.has(def.name)) return `Refused: the host took ${def.name} back. Do something else this turn.`;
      const myMain = myTurn && (s.turn.step === 'main1' || s.turn.step === 'main2');
      if (isLand(def)) {
        if (!myTurn) return 'Refused: lands can only be played on your own turn.';
        if (!myMain) return 'Refused: play lands in a main step.';
        if (ctx.turn.landPlayed) return 'Refused: you already played a land this turn (one per turn).';
        ctx.begin?.(def.name, def.name);
        const how = comesIn(s, ctx.me, def, c.id);
        const err = ctx.act({ type: 'move', cards: [c.id], to: { zone: 'battlefield', controller: ctx.me } });
        if (err) return `Refused: ${err}`;
        ctx.turn.landPlayed = true;
        arrive(ctx, c.id, how, input.tapped === true);
        return `${label(ctx.state(), ctx.state().cards[c.id], ctx)} is on the battlefield.\n\n${optionsText(ctx.state(), ctx.me, ctx.book, ctx.turn)}`;
      }
      if (!castableNow(def, myMain)) {
        return myTurn
          ? 'Refused: creatures, sorceries and other non-instant spells are cast in a main step.'
          : "Refused: on other players' turns you can only cast instants and cards with flash.";
      }
      const tax = c.zone === 'command' ? taxOf(s, c.owner) : 0;
      const cost = `${manaCostOf(def) ?? (tax ? '' : 'nothing')}${tax ? ` + {${tax}} commander tax` : ''}`;
      const fromCommand = c.zone === 'command';
      ctx.begin?.(def.name, def.name);
      if (input.already_paid !== true) {
        const sources = usable(manaSources(s, ctx.me, ctx.turn.entered), def);
        const pay = payWith(costNow(s, c), sources, ctx.turn.later);
        if (!pay) {
          const hint =
            myMain && !ctx.turn.landPlayed && s.players[ctx.me].zones.hand.some((id) => isLand(s.defs[s.cards[id].defId]))
              ? ' Play a land first.'
              : ' Pick something cheaper, or pass_turn.';
          return `Refused: not enough mana. ${def.name} costs ${cost} and you have ${manaTotal(sources)} mana available.${hint}`;
        }
        const err = tapFor(ctx, pay, spentWith(sources, pay), painWith(costNow(s, c), sources, pay));
        if (err) return `Refused: ${err}`;
      }
      // each cast from the command zone makes the next one cost {2} more
      const taxed = () => fromCommand && ctx.act({ type: 'playerCounter', player: ctx.me, kind: 'tax', delta: 1 });
      if (isPermanentDef(def)) {
        const how = comesIn(ctx.state(), ctx.me, def, c.id);
        const err = ctx.act({ type: 'move', cards: [c.id], to: { zone: 'battlefield', controller: ctx.me } });
        if (err) return `Refused: ${err}`;
        taxed();
        cameIn(ctx, [c.id]);
        arrive(ctx, c.id, how, input.tapped === true);
        ctx.turn.cast = c.id;
        ctx.cast?.(c.id);
        const s2 = ctx.state();
        const sick = isCreature(def) && !canAttack(s2, s2.cards[c.id], ctx.turn) ? ' It just arrived, so it cannot attack this turn.' : '';
        const name = label(s2, s2.cards[c.id], ctx);
        const hints = effectHints(def, s2.cards[c.id], name.split(' ')[0], false);
        ctx.turn.owed.push(...effectCalls(def, s2.cards[c.id], name.split(' ')[0], false));
        return `${name} is on the battlefield (paid ${cost}).${sick}${hints ? `\n${hints}` : ''}\n\n${optionsText(s2, ctx.me, ctx.book, ctx.turn)}`;
      }
      // instants and sorceries: cast, resolve by hand, then the graveyard
      const err = ctx.act({ type: 'move', cards: [c.id], to: { zone: 'graveyard' } });
      if (err) return `Refused: ${err}`;
      taxed();
      ctx.turn.cast = c.id;
      ctx.cast?.(c.id);
      const s3 = ctx.state();
      const handle = label(s3, s3.cards[c.id], ctx).split(' ')[0];
      const hints = effectHints(def, s3.cards[c.id], handle, true);
      ctx.turn.owed.push(...effectCalls(def, s3.cards[c.id], handle, true));
      return `Cast ${def.name} (paid ${cost}); it's in your graveyard now.${hints ? `\n${hints}` : ' Tell the table in chat what it does.'}`;
    }

    case 'search_library': {
      const src = findCard(s, ctx, input.because);
      const text = typeof src === 'string' ? '' : (s.defs[src.defId]?.faces.map((f) => f.oracleText ?? '').join(' ') ?? '');
      if (!/\bsearch(es)? (your|their) library\b/i.test(text)) return "Refused: only search your library when a card's text tells you to, and name that card in `because`.";
      const query = str(input.find).toLowerCase().slice(0, 60);
      if (!query) return 'Say what to look for, e.g. "basic land".';
      // the card's text decides where it goes; models often leave this out
      const says = searchFor(text, query);
      const to: Place = says?.to ?? searchDest(text);
      const count = int(input.count, 1, 1, 10);
      const lib = me.zones.library.map((id) => s.cards[id]).filter((c) => c && s.defs[c.defId]);
      // "creature with mana value 3 or less"; a model's own words are looked for in the name and type
      const own = readFilter(str(input.find));
      const asked = says && says.find.toLowerCase() === str(input.find).toLowerCase() ? says.what : own?.clear && !own.rest.trim() ? own : null;
      const words = (alt: string) => alt.split(/\s+/).filter((w) => w && !['a', 'an', 'card', 'cards', 'the', 'with'].includes(w));
      const alts = query.split(/\s+or\s+|,/).map(words).filter((w) => w.length);
      const matches = lib.filter((c) => {
        const def = s.defs[c.defId];
        if (asked) return asked.test(thingDef(def));
        const hay = `${def.name} ${def.typeLine}`.toLowerCase();
        return alts.some((ws) => ws.every((w) => hay.includes(w.replace(/s$/, ''))));
      });
      const names = new Set<string>();
      const sorted = bestFinds(s, ctx.me, matches, to).filter((c) => !asked?.distinct || (!names.has(s.defs[c.defId].name) && names.add(s.defs[c.defId].name)));
      const picked = sorted.slice(0, count);
      if (!picked.length) return `No card matching "${query}" in your library. Try simpler type words like "creature" or "basic land", or move on.`;
      const groups: [Place, CardInstance[]][] = says?.then ? [[to, picked.slice(0, 1)], [says.then, picked.slice(1)]] : [[to, picked]];
      if (to === 'top') ctx.act({ type: 'shuffle' });
      for (const [place, got] of groups.filter(([, g]) => g.length)) {
        const onto = place.startsWith('battlefield');
        const how = got.map((c) => comesIn(ctx.state(), ctx.me, s.defs[c.defId], c.id));
        const dest: Dest = onto ? { zone: 'battlefield', controller: ctx.me } : place === 'top' ? { zone: 'library', index: 'top' } : { zone: place as 'hand' | 'graveyard' };
        const err = ctx.act({ type: 'move', cards: got.map((c) => c.id), to: dest });
        if (err) return `Refused: ${err}`;
        if (!onto) continue;
        got.forEach((c, i) => {
          cameIn(ctx, [c.id]);
          arrive(ctx, c.id, place === 'battlefield_tapped' ? { ...how[i], tapped: true } : how[i]);
        });
      }
      if (to !== 'top') ctx.act({ type: 'shuffle' });
      const s2 = ctx.state();
      number(ctx, picked.map((c) => c.id));
      const where: Record<Place, string> = { battlefield: 'onto the battlefield', battlefield_tapped: 'onto the battlefield tapped', hand: 'into your hand', graveyard: 'into your graveyard', top: 'on top of your library' };
      const put = groups.filter(([, g]) => g.length).map(([place, got]) => `${says?.then ? got.map((c) => label(s2, s2.cards[c.id], ctx)).join(', ') : picked.length === 1 ? 'it' : 'them'} ${where[place]}`);
      return `Found ${picked.map((c) => (to === 'top' ? s2.defs[c.defId].name : label(s2, s2.cards[c.id], ctx))).join('; ')} and put ${put.join(' and ')}. Library shuffled.`;
    }

    case 'tap':
    case 'untap': {
      const list = Array.isArray(input.cards) ? input.cards : [input.cards];
      const ids: CardId[] = [];
      for (const ref of list.slice(0, 30)) {
        const c = findCard(s, ctx, ref);
        if (typeof c === 'string') return c;
        if (c.zone !== 'battlefield' || c.controller !== ctx.me) return `${label(s, c, ctx)} isn't a permanent you control.`;
        ids.push(c.id);
      }
      if (!ids.length) return 'No cards given.';
      return act({ type: 'tap', cards: ids, tapped: call.name === 'tap' }, `${call.name === 'tap' ? 'Tapped' : 'Untapped'} ${ids.length} card${ids.length === 1 ? '' : 's'}.`);
    }

    case 'move_card': {
      const c = findCard(s, ctx, input.card);
      if (typeof c === 'string') return c;
      const zone = str(input.zone);
      const to: Dest | null =
        zone === 'battlefield'
          ? { zone: 'battlefield', controller: ctx.me }
          : zone === 'library_top'
            ? { zone: 'library', index: 'top' }
            : zone === 'library_bottom'
              ? { zone: 'library', index: 'bottom' }
              : zone === 'hand' || zone === 'graveyard' || zone === 'exile' || zone === 'command'
                ? { zone }
                : null;
      if (!to) return `Unknown zone "${zone}".`;
      if (zone === 'battlefield' && c.zone !== 'battlefield') return 'Use play_card to put a card onto the battlefield.';
      const name = label(s, c, ctx);
      return act({ type: 'move', cards: [c.id], to }, `Moved ${name} to ${zone.replace('_', ' ')}.`);
    }

    case 'add_counter': {
      const c = findCard(s, ctx, input.card);
      if (typeof c === 'string') return c;
      const kind = str(input.kind).slice(0, 30);
      const delta = int(input.amount, 1, -20, 20);
      if (!kind || !delta) return 'Give a counter kind and a non-zero amount.';
      return act({ type: 'counter', cards: [c.id], kind, delta }, `${delta > 0 ? 'Added' : 'Removed'} ${Math.abs(delta)} ${kind} on ${label(s, c, ctx)}.`);
    }

    case 'change_life': {
      const pid = findPlayer(s, ctx.me, input.player);
      if (!s.players[pid]) return pid;
      const delta = int(input.amount, 0, -100, 100);
      if (!delta) return 'Give a non-zero amount.';
      return act({ type: 'life', player: pid, delta }, `${pname(s, pid)} is at ${s.players[pid].life + delta} life.`);
    }

    case 'attack': {
      if (!myTurn) return 'You can only attack on your own turn.';
      if (s.turn.step !== 'main1' && s.turn.step !== 'combat') return 'Refused: combat is over for this turn.';
      const pid = findPlayer(s, ctx.me, input.player);
      if (!s.players[pid]) return pid;
      if (pid === ctx.me) return "You can't attack yourself.";
      const list = Array.isArray(input.attackers) ? input.attackers : [input.attackers];
      const attackers: CardInstance[] = [];
      for (const ref of list.slice(0, 30)) {
        const c = findCard(s, ctx, ref);
        if (typeof c === 'string') return c;
        const def = s.defs[c.defId];
        if (c.zone !== 'battlefield' || c.controller !== ctx.me) return `${label(s, c, ctx)} isn't yours on the battlefield.`;
        if (!def || !/\bCreature\b/.test(frontFace(def, c.transformed).typeLine)) return `${label(s, c, ctx)} isn't a creature.`;
        if (c.tapped) return `${label(s, c, ctx)} is tapped and can't attack.`;
        if (!canAttack(s, c, ctx.turn)) return `Refused: ${label(s, c, ctx)} can't attack: ${isSick(s, c, ctx.turn.entered) ? 'it came in this turn (summoning sickness)' : `it has defender or a "Can't attack" marker`}.`;
        attackers.push(c);
      }
      if (!attackers.length) return 'No attackers given.';
      if (ctx.turn.attacked) return 'Refused: you already attacked this turn (one combat per turn).';
      ctx.begin?.(`the attack on ${pname(s, pid)}`, 'attack');
      const refused = ctx.act({ type: 'attack', cards: attackers.map((c) => c.id), player: pid });
      if (refused) return `Refused: ${refused}`;
      const names = attackers.map((c) => {
        const def = s.defs[c.defId];
        return `${frontFace(def, c.transformed).name}${ptText(def, c)}`;
      });
      const err = ctx.act({
        type: 'chat',
        text: `⚔️ I attack ${pname(s, pid)} with ${names.join(', ')}.${s.players[pid].bot ? '' : ` ${pname(s, pid)}, choose your blocks and apply the damage, then say "done".`}`,
      });
      if (err) return `Refused: ${err}`;
      ctx.turn.attacked = true;
      ctx.turn.pendingAttack = { defender: pid, attackers: attackers.map((c, i) => ({ id: c.id, name: names[i] })), life: s.players[pid].life, seq: lastSeq(ctx.state()) };
      return `Attack declared against ${pname(s, pid)}. They choose blocks and apply damage; the result follows.`;
    }

    case 'chat': {
      const text = str(input.text).slice(0, MAX_BOT_CHAT);
      if (!text) return 'Nothing to say.';
      return act({ type: 'chat', text }, 'Said.');
    }

    case 'roll': {
      const sides = int(input.sides, 6, 2, 100);
      const before = lastSeq(s);
      const err = ctx.act({ type: 'roll', sides });
      if (err) return `Refused: ${err}`;
      return ctx.state().log.filter((e) => e.seq > before).map((e) => e.text).join(' ') || 'Rolled.';
    }

    case 'create_token': {
      const name = str(input.name).slice(0, 60);
      if (!name) return 'Give a token name.';
      const count = int(input.count, 1, 1, 20);
      let def: CardDef | null;
      try {
        def = await ctx.findToken(name);
      } catch {
        return 'Could not look the token up right now.';
      }
      if (!def) return `No token called "${name}" was found. Try a simpler name like "Goblin" or "Treasure".`;
      const before = new Set(s.battlefield);
      const err = ctx.act({ type: 'createToken', def, controller: ctx.me, count });
      if (err) return `Refused: ${err}`;
      cameIn(ctx, ctx.state().battlefield.filter((id) => !before.has(id)));
      return `Created ${count} ${def.name} token${count === 1 ? '' : 's'}.`;
    }

    case 'next_step': {
      if (!myTurn) return "It isn't your turn.";
      // leaving combat with a safe attack unused: point it out once
      if (s.turn.step === 'combat' && !ctx.turn.nudged.has('attack')) {
        const attack = movesLeft(s, ctx.me, ctx.book, ctx.turn).find((m) => m.kind === 'attack');
        if (attack) {
          ctx.turn.nudged.add('attack');
          return `Wait: you can still ${attack.text}. Use the attack tool now, or call next_step again to skip combat.`;
        }
      }
      const err = ctx.act({ type: 'nextStep' });
      if (err) return `Refused: ${err}`;
      const t = ctx.state().turn;
      if (t.active !== ctx.me) {
        ctx.finished.passed = true;
        return 'Your turn is over.';
      }
      return `Now in the ${t.step} step.`;
    }

    case 'pass_turn': {
      if (!myTurn) return "It isn't your turn.";
      // small models pass right after their land: turn it back once for each kind of move still open
      const open = unfinished(s, ctx);
      if (open) return open;
      const err = ctx.act({ type: 'passTurn' });
      if (err) return `Refused: ${err}`;
      ctx.finished.passed = true;
      return 'Turn passed.';
    }

    case 'done':
      ctx.finished.done = true;
      return 'OK.';

    default:
      return `Unknown tool "${call.name}".`;
  }
}
