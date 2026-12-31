// Table talk: which chat lines are meant for an AI player, what the model gets
// to see before it answers, and what the bot says when there is no model.

import { hasKeyword } from '../game/keywords';
import { isOut } from '../game/status';
import type { GameState, LogEntry, PlayerId } from '../game/types';
import { controlledBy, creaturesOf, threat } from './autopilot';
import { cardFates } from './combat';
import { ptNums } from './options';
import type { ChatMsg } from './providers';
import { frontFace } from './view';

/** How long after a bot spoke with someone their next line still counts as meant for it. */
export const TALK_MS = 2 * 60_000;

/** Does this chat line address them? Their name as a word, or @name. */
export function mentions(text: string, name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])@?${esc}($|[^\\p{L}\\p{N}])`, 'iu').test(text.toLowerCase());
}

/** Signals about how the game goes on ("done", "wait", "no blocks"): others read them, nobody needs to answer. */
const SIGNAL = /^(i'?m )?(done|ok(ay)?|k|yes|yep|no|nope|wait|hold on|hang on|go( ahead)?|pass|next|your turn|my turn|damage|resolves?|no (blocks?|tricks?|responses?)|(i )?(block|take)( (it|\d+|\w+))?)[\s.!]*$/i;

/** Who a bot last spoke with, and when. */
export interface Partner {
  bot: PlayerId;
  t: number;
}

/** Spectators, other than the one speaking, who said something lately. Only the log knows about them. */
const watchersTalking = (s: GameState, e: LogEntry): string[] => [
  ...new Set(s.log.flatMap((x) => (x.kind === 'chat' && x.from !== undefined && x.from !== e.from && x.seq < e.seq && e.t - x.t <= TALK_MS ? [x.from] : []))),
];

/**
 * Which bots a person's chat line is for. By name; without one, the bot they
 * were just talking with, or any bot when there are no other people to talk to.
 * For a spectator, and for a player with spectators around, only those who've
 * been talking count as other people: most watch in silence.
 */
export function listeners(s: GameState, e: LogEntry, bots: PlayerId[], last: Partner | undefined): PlayerId[] {
  const named = bots.filter((id) => mentions(e.text, s.players[id].name));
  if (named.length) return named;
  const watching = e.from !== undefined;
  // a spectator has no say in how the game goes on, so theirs is just talk
  if ((!watching && SIGNAL.test(e.text.trim())) || !/[\p{L}\p{N}?]/u.test(e.text)) return [];
  const players = s.order.filter((id) => id !== e.actor && !s.players[id].bot);
  const watchers = watchersTalking(s, e);
  if ([...players.map((id) => s.players[id].name), ...watchers].some((name) => mentions(e.text, name))) return [];
  const talking = (id: PlayerId) => s.log.some((x) => x.kind === 'chat' && x.actor === id && x.seq < e.seq && e.t - x.t <= TALK_MS);
  const people = [...(watching ? players.filter(talking) : players), ...watchers];
  const partner = last && bots.includes(last.bot) ? last.bot : null;
  // "your Bear dies": whoever has a Bear
  if (/\byour\b/i.test(e.text)) {
    const hit = bots.filter((id) => cardFates(e.text, controlledBy(s, id).flatMap((c) => (c.faceDown || !s.defs[c.defId] ? [] : [{ id: c.id, name: frontFace(s.defs[c.defId], c.transformed).name }]))).length);
    if (hit.length && !people.length) return [partner && hit.includes(partner) ? partner : hit[0]];
  }
  if (!people.length) return partner ? [partner] : bots.slice(e.seq % Math.max(1, bots.length)).slice(0, 1);
  if (!partner || e.t - last!.t > TALK_MS) return [];
  // someone else joined in: it's no longer just the two of them
  const between = s.log.filter((x) => x.kind === 'chat' && x.seq < e.seq && x.t >= last!.t && (x.from !== undefined ? x.from !== e.from : x.actor !== e.actor && x.actor && !s.players[x.actor]?.bot));
  return between.length ? [] : [partner];
}

/**
 * A stop for a model that never finishes, not a length to aim for: some 700
 * words. With the prompt it fits Ollama's default context of 4096 tokens.
 */
export const REPLY_TOKENS = 1000;

/**
 * What the model wrote as one chat line: all of it, without its own name in
 * front, quotes around it or markdown. Small models sometimes go on to write the
 * other side of the talk as well; that part goes. `ranOut`: it hit
 * `REPLY_TOKENS`, so end on a whole sentence.
 */
export function spoken(text: string, me: string, names: readonly string[], ranOut = false): string {
  const own = (l: string) => l.toLowerCase().startsWith(`${me.toLowerCase()}:`);
  const lines = text.split('\n').map((l) => l.replace(/\*\*|^\s*#+ /g, '').trim());
  const end = lines.findIndex((l) => !own(l) && names.some((n) => l.toLowerCase().startsWith(`${n.toLowerCase()}:`)));
  const all = (end < 0 ? lines : lines.slice(0, end))
    .map((l) => (own(l) ? l.slice(me.length + 1).trim() : l).replace(/^["“]([^"“”]*)["”]$/, '$1'))
    .filter(Boolean)
    .join(' ');
  const finished = /[.!?]["”)]?$/;
  return ranOut && !finished.test(all) ? all.replace(/^(.*[.!?]["”)]?)\s.*$/, '$1') : all;
}

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/**
 * The table as anyone could see it, for `me` to talk about: life, hand sizes and
 * what everybody has out. Never what's in a hand. Written the way it should be
 * said ("Your Dragon", "Alice's Angel"), because a small model copies the words.
 */
export function scene(s: GameState, me: PlayerId): string {
  const board = (id: PlayerId) => {
    const p = s.players[id];
    const [who, has, owns] = id === me ? ['You', 'have', 'Your'] : [p.name, 'has', `${p.name}'s`];
    if (isOut(p)) return `${who} ${id === me ? 'are' : 'is'} out of the game.`;
    const creatures = [...creaturesOf(s, id)].sort((a, b) => threat(s, b) - threat(s, a));
    const names = creatures.map((c) => {
      if (c.faceDown) return 'a face-down card';
      const { p: power, t } = ptNums(s, c);
      return `${frontFace(s.defs[c.defId], c.transformed).name} (${power}/${t}${hasKeyword(s.defs[c.defId], c, 'Flying') ? ', flies' : ''})`;
    });
    const list = names.length ? `${names.slice(0, 6).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}` : 'none';
    return `${who} ${has} ${p.life} life and ${p.zones.hand.length} cards in hand. ${owns} creatures on the table: ${list}.`;
  };
  const others = s.order.filter((id) => id !== me);
  // only what's worth talking about
  const lately = s.log.filter((e) => e.kind === 'action' && (e.attack || e.aim)).slice(-2).map((e) => clip(e.text.replace(/^\P{L}+/u, ''), 110));
  return [
    `It is ${s.turn.active === me ? 'your' : `${s.players[s.turn.active ?? '']?.name ?? 'nobody'}'s`} turn.`,
    board(me),
    ...others.map(board),
    ...(lately.length ? [`Just now: ${lately.join('. ')}.`] : []),
  ].join('\n');
}

/** The talk so far as the model should see it, ending with the line to answer. */
export function conversation(s: GameState, me: PlayerId, line: { seq: number; from: string; text: string }): ChatMsg[] {
  const out: ChatMsg[] = [];
  const lines = s.log.filter((e) => e.kind === 'chat' && (e.actor || e.from !== undefined) && e.seq < line.seq).slice(-6);
  for (const e of lines) {
    // its own calls ("🛡️ I block…", "Murder on Bear: …") aren't small talk to go on in the style of
    if (e.actor === me && /^[^\p{L}"]|^[^.!?]*: /u.test(e.text)) continue;
    const text = clip(e.text, 500);
    if (e.actor === me) out.push({ role: 'assistant', text, toolCalls: [] });
    else out.push({ role: 'user', text: `${e.from ?? e.by ?? s.players[e.actor!]?.name ?? 'Someone'}: ${text}` });
  }
  while (out[0]?.role === 'assistant') out.shift();
  out.push({ role: 'user', text: `${line.from}: ${line.text}` });
  // one message per turn of the talk: some servers insist on it
  return out.reduce<ChatMsg[]>((all, m) => {
    const prev = all.at(-1);
    if (prev?.role === 'user' && m.role === 'user') prev.text += `\n${m.text}`;
    else if (!(prev?.role === 'assistant' && m.role === 'assistant')) all.push({ ...m });
    return all;
  }, []);
}

/** Who's ahead, by life and what's on the table. */
function standing(s: GameState, me: PlayerId): string {
  const worth = (id: PlayerId) => s.players[id].life + creaturesOf(s, id).reduce((n, c) => n + threat(s, c), 0) * 1.5;
  const left = s.order.filter((id) => !isOut(s.players[id])).sort((a, b) => worth(b) - worth(a));
  const [first, second] = left;
  if (!second) return 'The game is over, I think.';
  if (worth(first) - worth(second) < 5) return 'Too close to call.';
  const p = s.players[first];
  return first === me ? `Me, I'd say, with ${p.life} life. But don't count yourself out.` : `${p.name}, I'd say, with ${p.life} life and that board.`;
}

/**
 * Questions with one right answer, answered by code: a small model gets the
 * numbers wrong, and makes up buttons that don't exist. Null for anything else.
 * `watching`: a spectator asks.
 */
export function plainAnswer(s: GameState, me: PlayerId, text: string, watching = false): string | null {
  const t = text.toLowerCase();
  const p = s.players[me];
  if (/\bhow\b|\bcan i\b|\bwhat do i (do|press|click)\b/.test(t)) {
    if (watching && (/\b(can|could|may|do) i (join|play|take over|get a seat)\b/.test(t) || /\b(attack|swing|target|cast)\b.*\b(you|yours?|bots?|ai)\b/.test(t))) return 'You need a seat for that. Ask to take over mine: pick "Take over a seat" and the host decides.';
    if (/\b(attack|swing)\b.*\b(you|bots?|ai)\b|\battack with\b/.test(t)) return 'Right-click your creatures and pick Attack, or press A. I choose my blocks after that.';
    if (/\b(target|cast)\b.*\b(you|yours?|bots?|ai|on|at|spells?|instants?|sorcer(y|ies))\b/.test(t)) return 'Drop the spell on my card or my mat, or right-click it and pick "Cast on…". I do my side of it.';
  }
  if (/\b(your|you)\b.*\bhand\b/.test(t) && /\?|\b(show|tell|list|reveal|what|which)\b/.test(t)) {
    const n = p.zones.hand.length;
    const count = `${n} card${n === 1 ? '' : 's'}`;
    return /\bhow (many|big|full)\b/.test(t) ? `I'm holding ${count}.` : n ? `Nice try! ${count}, and that's all you get.` : 'Nothing at all, as it happens.';
  }
  if (/\b(how much|what('s| is)|how many)\b.*\b(your|you)\b.*\blife\b|\blife (are you|do you)\b|\byour life( total)?\s*\?/.test(t)) return `I'm at ${p.life} life.`;
  if (/\bwho('s| is)\b.*\b(winning|ahead|in the lead)\b|\bare you winning\b|\bam i winning\b/.test(t)) return standing(s, me);
  // never let it pass itself off as a person
  if (/\b(are|r) (you|u)\b.*\b(robot|bot|ai|a\.i\.|human|real|person|machine|computer|llm|chatgpt)\b/.test(t)) return "I'm an AI player, run from the host's browser. The beer is wasted on me.";
  if (/\b(scariest|strongest|best|biggest|most dangerous)\b.*\b(your|you)\b/.test(t) && /\?/.test(t)) {
    const top = [...creaturesOf(s, me)].filter((c) => !c.faceDown).sort((a, b) => threat(s, b) - threat(s, a))[0];
    return top ? `My ${frontFace(s.defs[top.defId], top.transformed).name}, I'd say. Watch out for it.` : 'Nothing much out here yet. Give me a turn or two.';
  }
  if (/\b(whose|who's|who is) turn\b|\bis it (my|your) turn\b/.test(t) && s.turn.active) return s.turn.active === me ? "It's my turn." : `It's ${s.players[s.turn.active].name}'s turn.`;
  return null;
}

const pick = (list: string[], seed: number) => list[Math.abs(seed) % list.length];

/** An answer without a model: polite, short, and honest about how much it understood. */
export function smallTalk(from: string, text: string, seed: number): string {
  const t = text.toLowerCase();
  if (/\b(good game|gg|well played|wp)\b/.test(t)) return pick(['Good game!', `Well played, ${from}.`], seed);
  if (/\b(thanks|thank you|thx|cheers)\b/.test(t)) return pick(['Any time.', "Don't mention it."], seed);
  if (/^\W*(hi|hello|hey|howdy|greetings|good (morning|evening|day))\b/.test(t)) return pick([`Hello, ${from}!`, `Well met, ${from}.`], seed);
  if (/\b(sorry|oops|my bad)\b/.test(t)) return pick(['No harm done.', 'Happens to the best of us.'], seed);
  if (/\b(nice|good|great|lucky|wow)\b/.test(t)) return pick(['Ha! Thank you.', 'A bit of luck never hurts.'], seed);
  if (/\?\s*$/.test(t)) return pick(["Hard to say. I'd rather let the cards answer.", "You'll have to guess, friend.", "That's more than I can answer tonight."], seed);
  return pick(['Aye.', "We'll see how it plays out.", 'Drink up, the night is young.', "I'm listening."], seed);
}
