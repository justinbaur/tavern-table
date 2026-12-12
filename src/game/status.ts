// Whether a player is still in the game. Used to skip players who are out
// when the turn passes, and to mark them on the table.

import type { Player } from './types';

/** The standard ways out of a Commander game: conceding, 0 life, 10 poison, 21 commander damage from one source. */
export type OutReason = 'conceded' | 'life' | 'poison' | 'commander damage';

export function outReason(p: Player): OutReason | null {
  if (p.conceded) return 'conceded';
  if (p.life <= 0) return 'life';
  if ((p.counters.poison ?? 0) >= 10) return 'poison';
  if (Object.values(p.cmdDamage).some((n) => n >= 21)) return 'commander damage';
  return null;
}

export const isOut = (p: Player) => outReason(p) !== null;

/** Short label for the mat and log, e.g. "out (0 life)". */
export function outLabel(p: Player): string | null {
  const why = outReason(p);
  if (!why) return null;
  if (why === 'conceded') return 'conceded';
  if (why === 'life') return `out (${p.life} life)`;
  if (why === 'poison') return 'out (10 poison)';
  return 'out (21 commander damage)';
}
