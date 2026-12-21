// The AI player's tools: provider-neutral JSON schemas, each mapped onto the
// game's existing Actions and run as the bot (through the host engine, so the
// usual validation and hands-off rules apply). A refused move comes back to the
// model as text; nothing here throws into the UI.

import type { Action, Dest } from '../game/actions';
import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { manaCostOf, parseCost, payWith, untappedLands } from './mana';
import { briefing, canAttack, castableNow, isCreature, movesLeft, optionsText, type TurnMemo } from './options';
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
      'Play a card from your hand or command zone. A land: one per turn, in your main step. A spell: this taps lands to pay its mana cost for you, and refuses if you cannot afford it. Permanents go onto the battlefield; instants and sorceries go to your graveyard after you announce them.',
    parameters: {
      type: 'object',
      properties: {
        card,
        tapped: { type: 'boolean', description: 'Enter tapped.' },
        already_paid: { type: 'boolean', description: 'Only if you already paid with other mana (e.g. tapped a mana rock). Default false.' },
      },
      required: ['card'],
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
  { name: 'chat', description: 'Say something to the table (short, in character).', parameters: { type: 'object', properties: { text: { type: 'string', maxLength: 300 } }, required: ['text'] } },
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
  const m = /^[A-Za-z]?#?(\d{1,5})$/.exec(r);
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

/** Run one tool call. Always resolves to text for the model. */
export async function runTool(call: Pick<ToolCall, 'name' | 'input'>, ctx: ToolCtx): Promise<string> {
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
      const def = s.defs[c.defId];
      if (!def) return "You can't see that card.";
      const myMain = myTurn && (s.turn.step === 'main1' || s.turn.step === 'main2');
      if (isLand(def)) {
        if (!myTurn) return 'Refused: lands can only be played on your own turn.';
        if (!myMain) return 'Refused: play lands in a main step.';
        if (ctx.turn.landPlayed) return 'Refused: you already played a land this turn (one per turn).';
        const err = ctx.act({ type: 'move', cards: [c.id], to: { zone: 'battlefield', controller: ctx.me } });
        if (err) return `Refused: ${err}`;
        ctx.turn.landPlayed = true;
        return `${label(ctx.state(), ctx.state().cards[c.id], ctx)} is on the battlefield.\n\n${optionsText(ctx.state(), ctx.me, ctx.book, ctx.turn)}`;
      }
      if (!castableNow(def, myMain)) {
        return myTurn
          ? 'Refused: creatures, sorceries and other non-instant spells are cast in a main step.'
          : "Refused: on other players' turns you can only cast instants and cards with flash.";
      }
      const cost = manaCostOf(def);
      if (input.already_paid !== true) {
        const lands = untappedLands(s, ctx.me);
        const pay = payWith(parseCost(cost), lands);
        if (!pay) {
          const hint =
            myMain && !ctx.turn.landPlayed && s.players[ctx.me].zones.hand.some((id) => isLand(s.defs[s.cards[id].defId]))
              ? ' Play a land first.'
              : ' Pick something cheaper, or pass_turn.';
          return `Refused: not enough mana. ${def.name} costs ${cost ?? 'nothing'} and you have ${lands.length} untapped land${lands.length === 1 ? '' : 's'}.${hint}`;
        }
        if (pay.length) {
          const err = ctx.act({ type: 'tap', cards: pay, tapped: true });
          if (err) return `Refused: ${err}`;
        }
      }
      if (isPermanentDef(def)) {
        const err = ctx.act({ type: 'move', cards: [c.id], to: { zone: 'battlefield', controller: ctx.me } });
        if (err) return `Refused: ${err}`;
        ctx.turn.entered.add(c.id);
        if (input.tapped === true) ctx.act({ type: 'tap', cards: [c.id], tapped: true });
        const s2 = ctx.state();
        const sick = isCreature(def) && !canAttack(s2, s2.cards[c.id], ctx.turn) ? ' It just arrived, so it cannot attack this turn.' : '';
        return `${label(s2, s2.cards[c.id], ctx)} is on the battlefield (paid ${cost ?? 'nothing'}).${sick}\n\n${optionsText(s2, ctx.me, ctx.book, ctx.turn)}`;
      }
      // instants and sorceries: cast, resolve by hand, then the graveyard
      const err = ctx.act({ type: 'move', cards: [c.id], to: { zone: 'graveyard' } });
      if (err) return `Refused: ${err}`;
      return `Cast ${def.name} (paid ${cost ?? 'nothing'}); it's in your graveyard now. Do what it says with your other tools, or tell the table in chat if it affects them.`;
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
        if (!canAttack(s, c, ctx.turn)) return `Refused: ${label(s, c, ctx)} came in this turn (summoning sickness) and can't attack.`;
        attackers.push(c);
      }
      if (!attackers.length) return 'No attackers given.';
      const vigilant = (c: CardInstance) => {
        const def = s.defs[c.defId];
        return /\bVigilance\b/.test(frontFace(def, c.transformed).oracleText ?? '') || !!c.abilities?.includes('Vigilance');
      };
      const toTap = attackers.filter((c) => !vigilant(c)).map((c) => c.id);
      if (toTap.length) {
        const err = ctx.act({ type: 'tap', cards: toTap, tapped: true });
        if (err) return `Refused: ${err}`;
      }
      const names = attackers.map((c) => {
        const def = s.defs[c.defId];
        return `${frontFace(def, c.transformed).name}${ptText(def, c)}`;
      });
      const err = ctx.act({ type: 'chat', text: `⚔️ I attack ${pname(s, pid)} with ${names.join(', ')}. Blocks and damage are up to you!` });
      return err ? `Refused: ${err}` : `Attack declared against ${pname(s, pid)}. They handle blocks and damage. Wait for the result in the log before acting on it.`;
    }

    case 'chat': {
      const text = str(input.text).slice(0, 300);
      if (!text) return 'Nothing to say.';
      return act({ type: 'chat', text }, 'Said.');
    }

    case 'roll': {
      const sides = int(input.sides, 6, 2, 100);
      const before = s.log.length;
      const err = ctx.act({ type: 'roll', sides });
      if (err) return `Refused: ${err}`;
      return ctx.state().log.slice(before).map((e) => e.text).join(' ') || 'Rolled.';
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
      for (const id of ctx.state().battlefield) if (!before.has(id)) ctx.turn.entered.add(id);
      return `Created ${count} ${def.name} token${count === 1 ? '' : 's'}.`;
    }

    case 'next_step': {
      if (!myTurn) return "It isn't your turn.";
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
      // small models pass right after their land: turn it back once if there's more to do
      const left = movesLeft(s, ctx.me, ctx.book, ctx.turn);
      if (left.length && !ctx.turn.nudged) {
        ctx.turn.nudged = true;
        return `Not yet: you can still ${left.join('; ')}. Do that now with play_card${left.some((l) => l.startsWith('attack')) ? ' or attack' : ''}. (If you really want to skip it, call pass_turn again.)`;
      }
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
