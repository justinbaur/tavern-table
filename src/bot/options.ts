// "What you can do now": the legal-looking moves, worked out in code and put
// at the end of the briefing (and after each play), so even a very small
// model doesn't have to reason out land drops, mana or summoning sickness.

import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
import { costValue, manaCostOf, parseCost, payWith, untappedLands } from './mana';
import { buildView, frontFace, isInstantSpeed, isLand, ptLabel, type HandleBook } from './view';

/** What the bot did this turn, for the rules the board doesn't track. */
export interface TurnMemo {
  landPlayed: boolean;
  /** pass_turn was already turned back once this turn because moves were left. */
  nudged: boolean;
  /** Permanents that came under its control this turn (summoning sick). */
  entered: Set<CardId>;
}

export const newTurnMemo = (): TurnMemo => ({ landPlayed: false, nudged: false, entered: new Set() });

export const isCreature = (def: CardDef | undefined, c?: CardInstance) => !!def && /\bCreature\b/.test(frontFace(def, c?.transformed).typeLine);

export function hasKeyword(def: CardDef, c: CardInstance, word: string): boolean {
  return new RegExp(`\\b${word}\\b`, 'i').test(frontFace(def, c.transformed).oracleText ?? '') || !!c.abilities?.some((a) => a.toLowerCase() === word.toLowerCase());
}

/** Summoning sickness: a creature that came in this turn can't attack without haste. */
export function canAttack(s: GameState, c: CardInstance, memo: TurnMemo): boolean {
  const def = s.defs[c.defId];
  return isCreature(def, c) && !c.tapped && !c.faceDown && (!memo.entered.has(c.id) || hasKeyword(def, c, 'Haste'));
}

export const castableNow = (def: CardDef, myMain: boolean) => myMain || isInstantSpeed(def);

function ref(s: GameState, book: HandleBook, c: CardInstance, prefix: string): string {
  let k = book.num.get(c.id);
  if (k === undefined) book.num.set(c.id, (k = ++book.next));
  return `${prefix}${k} ${s.defs[c.defId] ? frontFace(s.defs[c.defId], c.transformed).name : 'a card'}`;
}

export function optionsText(s: GameState, me: PlayerId, book: HandleBook, memo: TurnMemo): string {
  const p = s.players[me];
  if (!p || s.phase !== 'playing') return '';
  const myTurn = s.turn.active === me;
  const myMain = myTurn && (s.turn.step === 'main1' || s.turn.step === 'main2');
  const hand = p.zones.hand.map((id) => s.cards[id]).filter((c) => c && s.defs[c.defId]);
  const lands = untappedLands(s, me);
  const out = ['== What you can do now ==', `You have ${lands.length} untapped land${lands.length === 1 ? '' : 's'}.`];

  if (myTurn) {
    const landsInHand = hand.filter((c) => isLand(s.defs[c.defId]));
    if (memo.landPlayed) out.push('Land: you already played your land this turn.');
    else if (!myMain) out.push('Land: you can play one in a main step.');
    else if (landsInHand.length) out.push(`Land: play one FIRST, before casting spells: ${landsInHand.map((c) => ref(s, book, c, 'H')).join('; ')}`);
    else out.push('Land: none in your hand.');
  }

  const affordable = hand
    .filter((c) => !isLand(s.defs[c.defId]) && castableNow(s.defs[c.defId], myMain))
    .filter((c) => payWith(parseCost(manaCostOf(s.defs[c.defId])), lands));
  const command = p.zones.command
    .map((id) => s.cards[id])
    .filter((c) => c && s.defs[c.defId] && castableNow(s.defs[c.defId], myMain) && payWith(parseCost(manaCostOf(s.defs[c.defId])), lands));
  const castList = [...affordable.map((c) => [c, 'H'] as const), ...command.map((c) => [c, 'C'] as const)]
    .sort(([a], [b]) => costValue(parseCost(manaCostOf(s.defs[b.defId]))) - costValue(parseCost(manaCostOf(s.defs[a.defId]))))
    .map(([c, pre]) => `${ref(s, book, c, pre)} ${manaCostOf(s.defs[c.defId]) ?? ''}`.trim());
  out.push(castList.length ? `You can afford: ${castList.join('; ')} (play_card taps the lands for you)` : 'You can afford: nothing right now.');

  if (myTurn && (s.turn.step === 'main1' || s.turn.step === 'combat')) {
    const attackers = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === me && canAttack(s, c, memo));
    const sick = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === me && memo.entered.has(c.id) && isCreature(s.defs[c.defId], c) && !canAttack(s, c, memo));
    out.push(
      attackers.length
        ? `Can attack: ${attackers.map((c) => `${ref(s, book, c, 'B')} (${ptLabel(s.defs[c.defId], c) ?? '?'})`).join('; ')}`
        : 'Can attack: nothing.',
    );
    if (sick.length) out.push(`Can't attack this turn (just arrived): ${sick.map((c) => ref(s, book, c, 'B')).join('; ')}`);
  }
  out.push(myTurn ? 'When you have nothing left to do, call pass_turn.' : 'If you do nothing, call done.');
  return out.join('\n');
}

/**
 * Obvious moves still open on the bot's own turn: a land it hasn't played, a
 * spell it can afford, or (before combat ends) a creature that can attack.
 */
export function movesLeft(s: GameState, me: PlayerId, book: HandleBook, memo: TurnMemo): string[] {
  const p = s.players[me];
  if (!p || s.phase !== 'playing' || s.turn.active !== me) return [];
  const myMain = s.turn.step === 'main1' || s.turn.step === 'main2';
  const hand = p.zones.hand.map((id) => s.cards[id]).filter((c) => c && s.defs[c.defId]);
  const lands = untappedLands(s, me);
  const out: string[] = [];
  const land = hand.find((c) => isLand(s.defs[c.defId]));
  if (myMain && !memo.landPlayed && land) out.push(`play your land ${ref(s, book, land, 'H')}`);
  const spells = hand.filter(
    (c) => !isLand(s.defs[c.defId]) && castableNow(s.defs[c.defId], myMain) && payWith(parseCost(manaCostOf(s.defs[c.defId])), lands),
  );
  const commanders = p.zones.command
    .map((id) => s.cards[id])
    .filter((c) => c && s.defs[c.defId] && castableNow(s.defs[c.defId], myMain) && payWith(parseCost(manaCostOf(s.defs[c.defId])), lands));
  const castable = [...spells.map((c) => ref(s, book, c, 'H')), ...commanders.map((c) => ref(s, book, c, 'C'))];
  if (castable.length) out.push(`cast ${castable.join(' or ')}`);
  if (s.turn.step === 'main1' || s.turn.step === 'combat') {
    const ready = s.battlefield.map((id) => s.cards[id]).filter((c) => c && c.controller === me && canAttack(s, c, memo));
    if (ready.length) out.push(`attack with ${ready.map((c) => ref(s, book, c, 'B')).join(', ')}`);
  }
  return out;
}

/** The full briefing: the game, then what you can do now. */
export function briefing(s: GameState, me: PlayerId, book: HandleBook, memo: TurnMemo): string {
  const opts = optionsText(s, me, book, memo);
  return `${buildView(s, me, { book }).text}${opts ? `\n\n${opts}` : ''}`;
}
