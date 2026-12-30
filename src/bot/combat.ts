// What came of the AI player's attack. Combat is settled by hand: the defender
// picks blocks, changes life and moves cards, so the result is read back from
// what changed on the board and in the log.

import type { CardId, GameState, LogEntry, PlayerId } from '../game/types';
import type { PendingAttack } from './options';

/** The newest log entry's number. Unlike an index, it survives the log being trimmed. */
export const lastSeq = (s: GameState) => s.log[s.log.length - 1]?.seq ?? 0;

/** Log lines about the attack: the defender's own (anyone's, when the defender is an AI and people settle it for them). */
export function responses(s: GameState, a: PendingAttack, me: PlayerId): LogEntry[] {
  const botDefender = !!s.players[a.defender]?.bot;
  return s.log.filter((e) => e.seq > a.seq && e.actor && e.actor !== me && (botDefender || e.actor === a.defender));
}

/** Did they say they've finished? */
export const saidDone = (s: GameState, a: PendingAttack, me: PlayerId) =>
  responses(s, a, me).some((e) => e.kind === 'chat' && /\bdone\b/i.test(e.text) && !/\b(not|isn't|aren't|n't) (yet )?done\b/i.test(e.text));

/** Changes whenever the defender does something about the attack; compare two to spot activity. */
export function combatFingerprint(s: GameState, a: PendingAttack, me: PlayerId): string {
  const r = responses(s, a, me);
  const alive = a.attackers.filter((x) => s.cards[x.id]?.zone === 'battlefield').length;
  return `${s.players[a.defender]?.life}|${alive}|${r.length}|${r[r.length - 1]?.seq ?? 0}`;
}

/** The result in words. `settled` is false when nobody had answered by the time we stopped waiting. */
export function describeCombat(s: GameState, a: PendingAttack, me: PlayerId, settled: boolean): string {
  const d = s.players[a.defender];
  if (!d) return 'Attack result: the defender left the game.';
  const lost = a.attackers.filter((x) => s.cards[x.id]?.zone !== 'battlefield').map((x) => x.name);
  const lines = responses(s, a, me).slice(-6);
  if (!settled && d.life === a.life && !lost.length && !lines.length) {
    return `Attack result: ${d.name} hasn't answered yet. Carry on with your turn; don't change their life yourself.`;
  }
  const life = d.life === a.life ? `${d.name}'s life did not change (${d.life})` : `${d.name} went from ${a.life} to ${d.life} life`;
  const mine = lost.length ? `you lost ${lost.join(', ')}` : 'all your attackers survived';
  const said = lines.map((e) => (e.kind === 'chat' ? `${s.players[e.actor!]?.name ?? 'someone'}: "${e.text.slice(0, 120)}"` : e.text.slice(0, 120)));
  return `Attack result: ${life}; ${mine}.${said.length ? ` What happened: ${said.join(' / ')}` : ''}`;
}

export type Fate = 'graveyard' | 'exile' | 'hand';

const NOT = /\b(not|isn't|doesn't|didn't|don't|won't|never|survives?|lives|instead of)\b|n't\b/i;
/** "I will kill your Bear next turn", "if your Bear dies…": it hasn't happened. */
const PLAN = /\b(will|going to|gonna|next turn|soon|if|when|could|can|might|may|would|want|wanna|try|trying|hope|before|until|later|let me)\b|'(ll|d)\b/i;
/** "your Bear dies", "Bear is exiled": the card comes before the word. */
const HAPPENS: [RegExp, Fate][] = [
  [/\b(dies|died|die|dead|destroyed|killed|sacrificed)\b|\bto (the|your|its owner's) graveyard\b/i, 'graveyard'],
  [/\bexiled\b|\b(to|into|in) exile\b/i, 'exile'],
  [/\bbounced\b|\b(to|into) (your|its owner's) hand\b/i, 'hand'],
];
/** "I kill your Bear", "exile Bear": the card comes after the word. */
const DOES: [RegExp, Fate][] = [
  [/\b(kills?|destroys?|eats?|sacrifice|sac|sacs)\b/i, 'graveyard'],
  [/\bexiles?\b/i, 'exile'],
  [/\bbounces?\b/i, 'hand'],
];

/**
 * What a player's chat line says happened to the AI player's cards. Nobody else
 * may move them, so "your Bear dies" is how the table tells it. Read in code
 * because small models get it wrong; questions and negations don't count.
 */
export function cardFates(text: string, cards: { id: CardId; name: string }[]): { id: CardId; name: string; to: Fate }[] {
  if (/\?\s*$/.test(text)) return [];
  const out = new Map<CardId, { id: CardId; name: string; to: Fate }>();
  const lower = cards.map((c) => ({ ...c, key: c.name.toLowerCase().replace(/ \([^)]*\)$/, '') }));
  for (const clause of text.split(/[.;!\n]|,(?! and)|\bbut\b/i)) {
    if (NOT.test(clause) || PLAN.test(clause)) continue;
    const low = clause.toLowerCase();
    // the full name, or one longer word of it that fits no other card here ("the Angel died")
    const at = (key: string): number => {
      const whole = low.indexOf(key);
      if (whole >= 0) return whole;
      const word = key
        .split(/[^\p{L}\p{N}']+/u)
        .find((w) => w.length >= 4 && new RegExp(`(^|[^\\p{L}])${w}($|[^\\p{L}])`, 'u').test(low) && new Set(lower.filter((x) => x.key.includes(w)).map((x) => x.key)).size === 1);
      return word ? low.indexOf(word) : -1;
    };
    const named = new Set<string>();
    for (const c of lower) {
      // one mention is one card, even with two copies out
      if (named.has(c.key) || out.has(c.id)) continue;
      const i = at(c.key);
      if (i < 0) continue;
      const before = clause.slice(0, i);
      const after = clause.slice(i);
      // "my Bear dies" is about theirs
      if (/\bmy (?:[\w']+ )?$/i.test(before)) continue;
      const to = HAPPENS.find(([re]) => re.test(after))?.[1] ?? DOES.find(([re]) => re.test(before))?.[1];
      if (!to) continue;
      named.add(c.key);
      out.set(c.id, { id: c.id, name: c.name, to });
    }
  }
  return [...out.values()];
}
