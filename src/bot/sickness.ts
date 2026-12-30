// Summoning sickness, for the AI players' own creatures. The table never
// enforces it for people; the bot keeps to it, and tilts its new creatures 45°
// like everyone else does, so the others can see it.

import type { Action } from '../game/actions';
import { hasKeyword, isCreatureCard } from '../game/keywords';
import type { CardId, CardInstance, GameState } from '../game/types';
import { frontFace } from './view';

/** "Creatures you control have haste", "All creatures have trample and haste." */
const GRANTS = /^((?:other )?creatures you control|all creatures) have\b[^.]*\bhaste\b/i;

/** Haste of its own, as a marker, or from something on the table that gives it to all of them. */
export function hasHaste(s: GameState, c: CardInstance): boolean {
  if (hasKeyword(s.defs[c.defId], c, 'Haste')) return true;
  return s.battlefield.some((id) => {
    const from = s.cards[id];
    const def = from && s.defs[from.defId];
    if (!def || from.faceDown) return false;
    return (frontFace(def, from.transformed).oracleText ?? '').split('\n').some((l) => {
      const m = GRANTS.exec(l.trim());
      return !!m && (/^all/i.test(m[1]) || (from.controller === c.controller && !(/^other/i.test(m[1]) && id === c.id)));
    });
  });
}

/**
 * Too new to attack or to use a {T} ability. The tilt counts too: unlike the
 * bot's own list of arrivals, it's still there after the host reloads the page.
 */
export const isSick = (s: GameState, c: CardInstance, entered: ReadonlySet<CardId>): boolean =>
  (entered.has(c.id) || !!c.sick) && isCreatureCard(s, c) && !hasHaste(s, c);

/** Permanents of the bot's that just came in: remember them, and tilt the creatures that have to wait a turn. */
export function cameIn(ctx: { state(): GameState; act(a: Action): string | null; turn: { entered: Set<CardId> } }, ids: CardId[]) {
  for (const id of ids) ctx.turn.entered.add(id);
  const s = ctx.state();
  const cards = ids.filter((id) => s.cards[id]?.zone === 'battlefield' && !s.cards[id].sick && isSick(s, s.cards[id], ctx.turn.entered));
  if (cards.length) ctx.act({ type: 'sick', cards, sick: true });
}
