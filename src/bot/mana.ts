// Rough mana maths for the AI player: read a mana cost and pick lands to pay
// it. Lands only (no mana rocks or dorks), X counts as 0, hybrid takes either
// colour and Phyrexian takes its colour. Good enough for a casual opponent;
// a model that wants to pay some other way can say it already paid.

import type { CardDef, CardId, GameState, PlayerId } from '../game/types';
import { isLand, landColors } from './view';

export interface Cost {
  generic: number;
  /** One entry per coloured symbol: the colours that can pay it. */
  pips: string[][];
}

export function parseCost(cost: string | undefined): Cost {
  const out: Cost = { generic: 0, pips: [] };
  for (const m of (cost ?? '').matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1].toUpperCase();
    if (/^\d+$/.test(sym)) out.generic += Number(sym);
    else if (/^[WUBRGC]$/.test(sym)) out.pips.push([sym]);
    else if (sym === 'S') out.generic += 1;
    else if (sym.includes('/')) {
      // hybrid {G/W}, Phyrexian {G/P}, twobrid {2/W}
      const colors = sym.split('/').filter((x) => /^[WUBRGC]$/.test(x));
      if (colors.length) out.pips.push(colors);
      else out.generic += 1;
    }
    // X, Y, Z: zero
  }
  return out;
}

export const costValue = (c: Cost) => c.generic + c.pips.length;

export interface ManaSource {
  id: CardId;
  colors: string[];
}

/** The bot's untapped lands, with the colours each can make. */
export function untappedLands(s: GameState, me: PlayerId): ManaSource[] {
  return s.battlefield
    .map((id) => s.cards[id])
    .filter((c) => c && c.controller === me && !c.tapped && !c.faceDown && s.defs[c.defId] && isLand(s.defs[c.defId]))
    .map((c) => {
      const colors = landColors(s.defs[c.defId]);
      return { id: c.id, colors: colors.length ? colors : ['C'] };
    });
}

/** Lands that pay `cost`, or null when they can't. Uses the least flexible lands first. */
export function payWith(cost: Cost, sources: ManaSource[]): CardId[] | null {
  const pool = [...sources].sort((a, b) => a.colors.length - b.colors.length);
  const used = new Set<CardId>();
  // the pickiest symbols first
  for (const pip of [...cost.pips].sort((a, b) => a.length - b.length)) {
    const src = pool.find((p) => !used.has(p.id) && p.colors.some((c) => pip.includes(c)));
    if (!src) return null;
    used.add(src.id);
  }
  const rest = pool.filter((p) => !used.has(p.id));
  if (rest.length < cost.generic) return null;
  rest.slice(0, cost.generic).forEach((p) => used.add(p.id));
  return [...used];
}

export function manaCostOf(def: CardDef): string | undefined {
  return def.faces[0]?.manaCost;
}
