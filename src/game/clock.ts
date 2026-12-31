// How long a game has been going. Times are the host's clock: the reducer gets
// them from the envelope, and guests correct for how far off their own clock is.

import type { GameState } from './types';

/** Milliseconds played so far (or in all, once it's over); null before the start and in saves from before there was a clock. */
export function playedFor(s: GameState, now: number): number | null {
  const { start, end } = s.clock ?? {};
  if (!Number.isFinite(start)) return null;
  return Math.max(0, (Number.isFinite(end) ? end! : now) - start!);
}

/** "4:07", "1:12:05". */
export function clockText(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const [h, m, s] = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** "under a minute", "42m", "1h 12m". */
export function durationText(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'under a minute';
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`;
}

/** The same game after being closed from `closedAt` until `now`, which doesn't count as playing. */
export function skipAway(s: GameState, closedAt: number, now: number): GameState {
  if (!s.clock || s.clock.end !== undefined || !(now > closedAt)) return s;
  return { ...s, clock: { start: s.clock.start + (now - closedAt) } };
}
