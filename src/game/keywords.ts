// Reading keywords and commanders off cards. The table doesn't enforce rules;
// this is for conveniences like Attack leaving vigilant creatures untapped, and
// for the AI players.

import type { CardDef, CardFace, CardInstance, GameState } from './types';

const faceOf = (def: CardDef, transformed: boolean): CardFace | undefined => (transformed && def.faces[1]) || def.faces[0];

/**
 * Does the card have this keyword itself: as an ability marker, or in a keyword
 * line of its text ("Flying, vigilance")? Mentions inside a sentence don't
 * count ("destroy target creature with flying"), nor does a face-down card's text.
 */
export function hasKeyword(def: CardDef | undefined, c: Pick<CardInstance, 'transformed' | 'abilities' | 'faceDown'>, word: string): boolean {
  const want = word.toLowerCase();
  if (c.abilities?.some((a) => a.toLowerCase() === want)) return true;
  if (!def || c.faceDown) return false;
  return (faceOf(def, c.transformed)?.oracleText ?? '')
    .replace(/\([^)]*\)/g, '')
    .split(/[\n,;]/)
    .some((x) => x.trim().replace(/\.$/, '').toLowerCase() === want);
}

/** A creature right now, as far as the card says (face-down cards are 2/2 creatures). */
export const isCreatureCard = (s: Pick<GameState, 'defs'>, c: CardInstance): boolean =>
  c.faceDown || /\bCreature\b/.test((s.defs[c.defId] && (faceOf(s.defs[c.defId], c.transformed)?.typeLine ?? s.defs[c.defId].typeLine)) || '');

/** The instant or sorcery on a card: its own face, or the Adventure or back of another card. */
export const spellFace = (def: CardDef | undefined): CardFace | undefined => def?.faces.find((f) => /\b(Instant|Sorcery)\b/.test(f.typeLine));

/** Is it its owner's commander, by the deck they brought? */
export const isCommander = (s: Pick<GameState, 'players'>, c: CardInstance): boolean =>
  !c.isToken && !!s.players[c.owner]?.commanders?.includes(c.defId);
