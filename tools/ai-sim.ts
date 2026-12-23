// npm run ai:sim -- [options] [deck files…]
// Plays AI players against each other and reports how the games went.

import { parseArgs } from 'node:util';
import type { Deck } from '../src/game/types';
import { openAiCompatProvider } from '../src/bot/providers/openaiCompat';
import { loadDeck, sampleDecks } from './ai/decks';
import { playGame, winRange, type Policy, type SeatStats, type SimResult } from './ai/sim';

const HELP = `npm run ai:sim -- [options] [deck files…]
  --players <list>  who answers each seat's questions, 2 to 4 of: first, random, model or model:<name>
                    (default first,first; "first" is what happens with no model)
  --rounds <n>      rounds to play (default 50); a round swaps the players through every seat and deck,
                    with the same shuffles, so neither helps one of them
  --seconds <n>     start no new round after this long, and stop a running one a little later (default 45)
  --life <n>        starting life (default 40)
  --url <url>       model server (default http://localhost:11434)
  --seed <n>        first shuffle (default 1)
  --trace           print every step (use with --rounds 1)
Without files it plays the sample decks in tools/decks.`;

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    players: { type: 'string', default: 'first,first' },
    rounds: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '45' },
    life: { type: 'string', default: '40' },
    url: { type: 'string', default: 'http://localhost:11434' },
    seed: { type: 'string', default: '1' },
    trace: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
const stop = (m: string): never => {
  console.error(m);
  process.exit(1);
};
if (v.help) {
  console.log(HELP);
  process.exit(0);
}

const names = v.players.split(',').map((x) => x.trim());
if (names.length < 2 || names.length > 4) stop('Give 2 to 4 players.');
const policies: Policy[] = names.map((n) => {
  if (n === 'first' || n === 'random') return { label: n, answer: n };
  if (n !== 'model' && !n.startsWith('model:')) return stop(`Unknown player "${n}".\n\n${HELP}`);
  const model = n.slice(6) || undefined;
  return { label: n, answer: openAiCompatProvider(v.url, model) };
});
if (names.some((n) => n.startsWith('model'))) {
  // otherwise every question would quietly get option 1; the first call also loads the model
  for (const p of policies) {
    if (typeof p.answer === 'string') continue;
    await p.answer.complete('Answer with one word.', [{ role: 'user', text: 'Ready?' }], [], AbortSignal.timeout(60_000), { maxTokens: 5 }).catch((e) => stop(`${p.label} doesn't answer at ${v.url}: ${e.message}`));
  }
}

const files = positionals.length ? positionals : await sampleDecks();
const decks: Deck[] = [];
for (const f of files) decks.push(await loadDeck(f));

const n = policies.length;
const start = Date.now();
const until = start + Number(v.seconds) * 1000;
const played: { who: number[]; r: SimResult }[] = [];
const cut: typeof played = [];
let slowest = 0;
for (let round = 0; round < Number(v.rounds); round++) {
  // don't start a round that would run well past the limit
  if (round && Date.now() + slowest > until) break;
  const t0 = Date.now();
  const games = [];
  for (let k = 0; k < n; k++) {
    const who = policies.map((_, seat) => (seat + k) % n);
    const seats = who.map((p, seat) => ({ policy: policies[p], deck: decks[(seat + round) % decks.length] }));
    games.push(playGame({ seats, seed: Number(v.seed) + round * 1000, startingLife: Number(v.life), deadline: start + Number(v.seconds) * 1200, trace: v.trace ? (l) => console.log(l) : undefined }).then((r) => ({ who, r })));
    if (v.trace) await games.at(-1); // one at a time, or the lines mix
  }
  const done = await Promise.all(games);
  // half a round would favour a seat
  if (done.some((g) => g.r.end === 'out of time')) {
    cut.push(...done);
    break;
  }
  played.push(...done);
  slowest = Math.max(slowest, Date.now() - t0);
}
const speed = (sum: (k: keyof SeatStats) => number) =>
  `${(sum('questionMs') / 1000 / Math.max(1, sum('questions'))).toFixed(1)} s a question and ${(sum('cardMs') / 1000 / Math.max(1, sum('hardCards'))).toFixed(1)} s a card text (${sum('hardCards')} of them)`;
if (!played.length) {
  console.error(`No round finished in ${Math.round((Date.now() - start) / 1000)} s, so there is no win rate. Its games got to turn ${cut.map((g) => g.r.turns).join(' and ')}.`);
  for (const [p, { label }] of policies.entries()) {
    const mine = cut.map((g) => g.r.seats[g.who.indexOf(p)]);
    const sum = (k: keyof SeatStats) => mine.reduce((a, x) => a + x[k], 0);
    if (sum('questionMs') + sum('cardMs')) console.error(`  ${label}: ${sum('questions')} questions (${sum('offBook')} not option 1), ${speed(sum)}; ${sum('modelErrors')} timed out or failed`);
  }
  stop('Try a larger --seconds, or a faster model.');
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const ends = (e: SimResult['end']) => played.filter((g) => g.r.end === e).length;
console.log(`${played.length} games (${played.length / n} rounds) in ${((Date.now() - start) / 1000).toFixed(1)} s with ${decks.map((d) => d.name).join(', ')}`);
console.log(`Finished: ${ends('won')} won, ${ends('turn limit')} at the turn limit, ${ends('stuck')} stuck. ${avg(played.map((g) => g.r.turns / n)).toFixed(1)} turns each on average.`);

for (const [p, policy] of policies.entries()) {
  const mine: SeatStats[] = played.map((g) => g.r.seats[g.who.indexOf(p)]);
  const sum = (k: keyof SeatStats) => mine.reduce((a, s) => a + s[k], 0);
  const wins = played.filter((g) => g.r.winner !== null && g.who[g.r.winner] === p).length;
  const [lo, hi] = winRange(wins, played.length);
  const turns = Math.max(1, sum('turns'));
  console.log(`\nPlayer ${p + 1} (${policy.label}): won ${wins} of ${played.length}, ${pct(wins / played.length)} (likely between ${pct(lo)} and ${pct(hi)}; even would be ${pct(1 / n)})`);
  console.log(`  attacked on ${pct(sum('attacks') / turns)} of turns, held back creatures on ${pct(sum('heldBack') / turns)}; ${(sum('unspent') / turns).toFixed(1)} mana unspent per turn with spells in hand`);
  console.log(`  ${(sum('questions') / played.length).toFixed(1)} questions a game, ${pct(sum('offBook') / Math.max(1, sum('questions')))} not option 1; ${(sum('hardCards') / played.length).toFixed(1)} unreadable card texts a game, nothing done for ${sum('gaveUp')}`);
  if (sum('refused') || sum('modelErrors')) console.log(`  ${sum('refused')} refused moves, ${sum('modelErrors')} model errors`);
  if (sum('questionMs') + sum('cardMs')) console.log(`  the model took ${speed(sum)}`);
}

const tally = (xs: string[], title: string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  if (m.size) console.log(`\n${title}`);
  for (const [x, k] of [...m].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${String(k).padStart(3)}  ${x.slice(0, 140)}`);
};
tally(played.flatMap((g) => g.r.undone.map((t) => t.split(':')[0].replace(/ on .*/, '') + ':' + t.split(':').slice(1).join(':').replace(/ \S+, please do that\.$/, ''))), "Asked of the table, but the simulator couldn't do it:");
tally(played.flatMap((g) => g.r.errors), 'Errors:');
if (ends('stuck') || played.some((g) => g.r.errors.length)) process.exitCode = 1;
