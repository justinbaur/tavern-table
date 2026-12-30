// What just happened at the table, for the animated tavern table to react to.
// Read from two game states in a row, so nothing extra is sent to anyone.

import { isOut } from '../game/status';
import type { CardInstance, GameState, Player, PlayerId } from '../game/types';

export type TableEvent =
  | { kind: 'turn'; player: PlayerId | null }
  /** `colors` is empty for a colourless or face-down card. */
  | { kind: 'cast'; player: PlayerId; colors: string[]; commander: boolean }
  | { kind: 'life'; player: PlayerId; delta: number }
  | { kind: 'attack'; defender: PlayerId }
  | { kind: 'dice' }
  | { kind: 'flip' }
  | { kind: 'win'; player: PlayerId };

/**
 * A spell, going by where the card went: onto the battlefield from the hand or
 * command zone, or (instants and sorceries) to the graveyard. Lands don't count.
 */
function castColors(state: GameState, was: CardInstance, now: CardInstance): string[] | null {
  if (was.zone !== 'hand' && was.zone !== 'command') return null;
  const landed = now.zone === 'battlefield';
  if (!landed && now.zone !== 'graveyard') return null;
  // face down: everyone may know that something was cast, but nothing about what
  if (now.faceDown) return landed ? [] : null;
  const def = state.defs[now.defId];
  if (!def) return null;
  const type = def.faces[now.transformed ? 1 : 0]?.typeLine ?? def.typeLine;
  if (landed ? /\bLand\b/.test(type) : !/\b(Instant|Sorcery)\b/.test(type)) return null;
  return def.colorIdentity;
}

const left = (s: GameState) => s.order.filter((id) => s.players[id] && !isOut(s.players[id]));

/** The events between two states. Nothing for a jump (joining, reconnecting) or an undo. */
export function tableEvents(prev: GameState | null, next: GameState | null): TableEvent[] {
  if (!prev || !next || next.seq !== prev.seq + 1) return [];
  const fresh = next.log.filter((l) => l.seq > prev.seq);
  if (fresh.some((l) => l.undoes !== undefined)) return [];

  const out: TableEvent[] = [];
  if (fresh.some((l) => l.fx === 'tableFlip')) out.push({ kind: 'flip' });
  const rolled = Object.values(next.dice ?? {}).some((d) => d.rolls > (prev.dice?.[d.id]?.rolls ?? d.rolls));
  if (rolled || fresh.some((l) => l.roll)) out.push({ kind: 'dice' });
  if (next.phase !== 'playing') return out;

  if (prev.phase !== 'playing' || next.turn.number > prev.turn.number) out.push({ kind: 'turn', player: next.turn.active });
  for (const l of fresh) if (l.attack) out.push({ kind: 'attack', defender: l.attack.defender });

  if (next.cards !== prev.cards) {
    const casts = new Map<PlayerId, { colors: Set<string>; commander: boolean }>();
    for (const [id, now] of Object.entries(next.cards)) {
      const was = prev.cards[id];
      if (!was || was === now || was.zone === now.zone) continue;
      const colors = castColors(next, was, now);
      if (!colors) continue;
      const c = casts.get(now.owner) ?? { colors: new Set<string>(), commander: false };
      colors.forEach((x) => c.colors.add(x));
      c.commander ||= !now.faceDown && was.zone === 'command' && now.zone === 'battlefield';
      casts.set(now.owner, c);
    }
    for (const [player, c] of casts) out.push({ kind: 'cast', player, colors: [...c.colors], commander: c.commander });
  }

  if (next.players !== prev.players) {
    for (const id of next.order) {
      const delta = (next.players[id]?.life ?? 0) - (prev.players[id]?.life ?? next.players[id]?.life ?? 0);
      if (delta) out.push({ kind: 'life', player: id, delta });
    }
    const still = left(next);
    if (still.length === 1 && left(prev).length > 1) out.push({ kind: 'win', player: still[0] });
  }
  return out;
}

/** How tall a player's candles burn: 1 at their starting life, lower as it drops, 0 (blown out) once they're out. */
export function candleSize(player: Player, startingLife: number): number {
  if (isOut(player)) return 0;
  const share = player.life / Math.max(1, startingLife);
  return share >= 1 ? 1 + Math.min(0.15, (share - 1) * 0.3) : 0.45 + 0.55 * share;
}
