// Pointing a spell or an ability at someone: what it could be cast on, for the
// card menu, the A key and dropping a spell on an opponent's card. The list is
// a help, not a rule: what the text rules out is left out, and when the text
// can't be read everything is offered.

import { aimsOf, threat, wipeOf } from '../bot/autopilot';
import { readFilter, thingOf } from '../bot/filter';
import { ptNums } from '../bot/options';
import { isCreatureCard, spellFace } from '../game/keywords';
import { cardName, isMine } from '../game/reducer';
import { isOut } from '../game/status';
import type { CardId, CardInstance, GameState, PlayerId } from '../game/types';
import type { MenuItem } from '../store';

/** What a card's text can be pointed at. */
export interface Reach {
  /** An instant or sorcery (or its Adventure), rather than a permanent's ability. */
  spell: boolean;
  /** "target player", "each opponent", "any target". */
  players: boolean;
  /** "each opponent", "destroy all creatures": no need to pick one player. */
  everyone: boolean;
  /** Which permanents, or null for none. */
  fits: ((c: CardInstance) => boolean) | null;
}

const PLAYERS = /\b(target (player|opponent)|any (other )?target|each (of your )?(other )?(player|opponent)s?|target [\w ]+ or player|that player|defending player|target [^.]*\bspell)\b/i;
const EVERYONE = /\beach (of your )?(other )?(player|opponent)s?\b/i;

/** Null when this isn't a card you could point at anything. */
export function reachOf(game: GameState, id: CardId, me: PlayerId): Reach | null {
  const c = game.cards[id];
  const def = c && game.defs[c.defId];
  if (!def || !isMine(c, me) || c.faceDown || c.zone === 'library') return null;
  const shown = def.faces[c.transformed ? 1 : 0] ?? def.faces[0];
  const spell = !c.isToken && (c.zone === 'battlefield' ? /\b(Instant|Sorcery)\b/.test(shown?.typeLine ?? '') : !!spellFace(def));
  const faces = spell ? def.faces.filter((f) => /\b(Instant|Sorcery)\b/.test(f.typeLine)) : shown ? [shown] : [];
  const text = faces.map((f) => (f.oracleText ?? '').replace(/\([^)]*\)/g, '')).join('\n');
  // a permanent somewhere else than the table: only an Aura is cast on something
  const enchant = /^Enchant ((?!player|opponent).+)$/im.exec(text)?.[1];
  if (!spell && c.zone !== 'battlefield' && !(c.zone === 'hand' || c.zone === 'command' ? enchant : false)) return null;

  const aims = [...aimsOf(text).map((a) => a.filter), ...(enchant ? [readFilter(enchant)] : [])].filter((f) => f && f.whose !== 'mine');
  const any = /\bany (other )?target\b/i.test(text);
  const everyone = EVERYONE.test(text) || text.split('\n').some(wipeOf) || /\b(return|tap|exile|destroy) (all|each)\b/i.test(text);
  const players = everyone || PLAYERS.test(text);
  const wanted = (x: CardInstance) => {
    if (any && (isCreatureCard(game, x) || /\bPlaneswalker\b/.test(game.defs[x.defId]?.typeLine ?? ''))) return true;
    // whether something is attacking isn't on the table
    return aims.some((f) => (/\b(attacking|blocking)\b/i.test(f!.text) ? isCreatureCard(game, x) : f!.test(thingOf(game, x, me))));
  };
  if (aims.length || any) return { spell, players, everyone, fits: wanted };
  if (players) return { spell, players, everyone, fits: null };
  // a spell that can't be read: everything goes. A permanent's ability has to say something about others
  return spell ? { spell, players: true, everyone: false, fits: () => true } : null;
}

const opponents = (g: GameState, me: PlayerId) => g.order.filter((p) => p !== me && !isOut(g.players[p]));

function label(g: GameState, c: CardInstance): string {
  if (c.faceDown) return 'Face-down card 2/2';
  const { p, t } = ptNums(g, c);
  return `${cardName(g, c)}${isCreatureCard(g, c) ? ` ${p}/${t}` : ''}${c.tapped ? ' (tapped)' : ''}`;
}

/** Everyone and everything it could be pointed at, the most dangerous permanents first. */
export function aimChoices(game: GameState, id: CardId, me: PlayerId, send: (players: PlayerId[], cards: CardId[]) => void): MenuItem[] {
  const reach = game.phase === 'playing' ? reachOf(game, id, me) : null;
  if (!reach) return [];
  const foes = opponents(game, me);
  const out: MenuItem[] = [];
  if (reach.everyone && foes.length > 1) out.push({ label: 'All opponents', onClick: () => send(foes, []) });
  for (const pid of foes) {
    const name = game.players[pid].name;
    const cards = reach.fits
      ? game.battlefield
          .map((x) => game.cards[x])
          .filter((x) => x?.controller === pid && reach.fits!(x))
          .sort((a, b) => threat(game, b) - threat(game, a))
      : [];
    if (!reach.players && !cards.length) continue;
    if (out.length) out.push({ divider: true, label: '' });
    out.push(reach.players ? { label: `${game.players[pid].bot ? '🤖 ' : ''}${name}`, onClick: () => send([pid], []) } : { label: `${name}'s`, disabled: true });
    out.push(...cards.map((x) => ({ label: `${reach.players ? `${name}'s ` : ''}${label(game, x)}`, onClick: () => send([], [x.id]) })));
  }
  return out;
}
