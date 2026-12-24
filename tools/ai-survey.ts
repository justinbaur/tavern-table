// npm run ai:survey -- [--cards 5000] [--top 40] [--sample 30] [--json file] [--refresh]
// The most-played Commander cards: which wordings the AI player can't handle,
// and which cards it gets wrong when it really plays them.

import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { topCards } from './ai/bulk';
import { cardReport, HANDLING, MEANING, type Handling } from './ai/coverage';
import { rankGroups, rankPatterns } from './ai/patterns';
import { seeded } from './ai/sim';
import { tryCard, type Problem, type Tryout } from './ai/tryout';

const { values } = parseArgs({
  options: {
    cards: { type: 'string', default: '5000' },
    top: { type: 'string', default: '40' },
    sample: { type: 'string', default: '0' },
    seed: { type: 'string', default: '1' },
    json: { type: 'string' },
    refresh: { type: 'boolean' },
    shard: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log(`npm run ai:survey -- [options]
  --cards n    how many of the most-played Commander cards (default 5000)
  --top n      how many wordings to list (default 40)
  --sample n   show n random cards marked as fully handled, with what the bot did, to read through
  --seed n     another random sample
  --json file  write everything to a file (it has card text in it: don't commit it)
  --refresh    download the card list again`);
  process.exit(0);
}

const count = Number(values.cards);
const cards = await topCards(count, values.refresh && !values.shard);

if (values.shard) {
  // one worker's part of the cards, as JSON lines
  const [i, n] = values.shard.split('/').map(Number);
  for (let k = i; k < cards.length; k += n) process.stdout.write(`${JSON.stringify([k, await tryCard(cards[k].def)])}\n`);
  process.exit(0);
}

/** Play every card, spread over the processor's cores (leaving some for whoever is using the computer). */
async function playAll(): Promise<Tryout[]> {
  const n = Math.max(1, Math.min(8, availableParallelism() - 4));
  const out: Tryout[] = [];
  await Promise.all(
    Array.from({ length: n }, (_, i) => new Promise<void>((ok, fail) => {
      const p = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--cards', String(count), '--shard', `${i}/${n}`], { stdio: ['ignore', 'pipe', 'inherit'] });
      let text = '';
      p.stdout.setEncoding('utf8').on('data', (d: string) => (text += d));
      p.on('error', fail).on('close', (code) => {
        for (const l of text.split('\n').filter(Boolean)) {
          const [k, t] = JSON.parse(l) as [number, Tryout];
          out[k] = t;
        }
        code ? fail(new Error(`a worker stopped with code ${code}`)) : ok();
      });
    })),
  );
  return out;
}

const t0 = performance.now();
const tries = await playAll();
const all = cards.map(({ rank, def }, i) => ({ rank, def, report: cardReport(def), tried: tries[i] }));
const missing = all.filter((x) => !x.tried).length;
if (missing) throw new Error(`${missing} cards were not played`);
console.error(`Played ${all.length} cards in ${((performance.now() - t0) / 1000).toFixed(0)} s`);

const pct = (n: number, of: number) => `${String(Math.round((n / Math.max(1, of)) * 100)).padStart(3)}%`;
const few = (names: string[], n = 3) => names.slice(0, n).join(', ') + (names.length > n ? ', …' : '');

console.log(`\nHow the bot handles them (top 1000, then all ${all.length}):`);
for (const h of HANDLING) {
  const n = (xs: typeof all) => xs.filter((x) => x.report.how === h).length;
  const top = all.slice(0, 1000);
  console.log(`  ${pct(n(top), top.length)} ${pct(n(all), all.length)}  ${h.padEnd(9)} ${MEANING[h]}`);
}

const ranked = rankPatterns(all, (l) => l.how);
const place = new Map(all.map((x, i) => [x.def.name, i]));
const line = (r: (typeof ranked)[number]) => console.log(`  ${String(r.cards.length).padStart(4)} ${String(r.finishes.length).padStart(4)}  ${r.group.padEnd(8)} ${r.key.slice(0, 90)}   [${few([...r.cards].sort((a, b) => place.get(a)! - place.get(b)!))}]`);
console.log('\nWhat holds cards back (cards with it, cards it would finish):');
rankGroups(ranked).slice(0, Number(values.top)).forEach(line);
console.log('\nThe same by exact wording:');
ranked.slice(0, Number(values.top)).forEach(line);

const sure = (h: Handling) => h === 'code' || h === 'announces';
const problems = new Map<Problem, typeof all>();
for (const x of all) for (const p of new Set(x.tried.findings.map((f) => f.problem))) problems.set(p, [...(problems.get(p) ?? []), x]);
console.log('\nProblems when it played them (all cards, cards marked as handled):');
for (const [p, xs] of problems) console.log(`  ${String(xs.length).padStart(4)} ${String(xs.filter((x) => sure(x.report.how)).length).padStart(4)}  ${p}   [${few(xs.map((x) => x.def.name))}]`);

const n = Number(values.sample);
if (n) {
  const rng = seeded(Number(values.seed));
  const pool = all.filter((x) => sure(x.report.how) && x.tried.played);
  console.log(`\n${n} of the ${pool.length} cards marked as handled:`);
  for (const x of Array.from({ length: Math.min(n, pool.length) }, () => pool.splice(Math.floor(rng() * pool.length), 1)[0])) {
    console.log(`\n${x.def.name} [${x.report.how}] ${x.def.faces[0].manaCost ?? ''} ${x.def.typeLine}\n  ${(x.def.faces[0].oracleText ?? '').replace(/\n/g, '\n  ')}`);
    for (const d of x.tried.did) console.log(`    ${d.phase}: ${d.text}`);
    for (const f of x.tried.findings) console.log(`    !! ${f.problem}: ${f.detail}`);
  }
}
if (values.json) await writeFile(values.json, JSON.stringify({ cards: all, patterns: ranked }));
