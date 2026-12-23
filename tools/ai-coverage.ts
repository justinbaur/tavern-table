// npm run ai:coverage -- [--cards] [--json] [deck files…]
// How much of a deck the AI player can play, and what to teach it next.

import { parseArgs } from 'node:util';
import { deckReport, HANDLING, MEANING, type DeckReport } from './ai/coverage';
import { loadDeck, sampleDecks } from './ai/decks';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { cards: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
});
if (values.help) {
  console.log('npm run ai:coverage -- [--cards] [--json] [deck files…]\n  --cards  list every card that is not played in full\n  --json   the whole report as JSON\nWithout files it reports on the sample decks in tools/decks.');
  process.exit(0);
}

const short = (names: string[], n = 4) => names.slice(0, n).join(', ') + (names.length > n ? ` +${names.length - n}` : '');

function print(r: DeckReport) {
  console.log(`\n${r.name}: ${r.total} cards (basic lands left out)`);
  for (const h of HANDLING) {
    if (r.counts[h]) console.log(`  ${String(r.counts[h]).padStart(3)}  ${String(Math.round((r.counts[h] / r.total) * 100)).padStart(3)}%  ${h.padEnd(9)}  ${MEANING[h]}`);
  }
  if (!values.cards) return;
  for (const c of r.cards.filter((x) => x.how !== 'code').sort((a, b) => HANDLING.indexOf(b.how) - HANDLING.indexOf(a.how))) {
    console.log(`\n  ${c.name} [${c.how}]`);
    for (const l of c.lines.filter((x) => x.how !== 'code')) console.log(`    ${l.how}${l.why ? ` (${l.why})` : ''}: ${l.text.slice(0, 110)}`);
  }
}

const files = positionals.length ? positionals : await sampleDecks();
const reports: DeckReport[] = [];
for (const f of files) reports.push(deckReport(await loadDeck(f)));

if (values.json) console.log(JSON.stringify(reports, null, 2));
else {
  reports.forEach(print);
  const all = new Map<string, { how: string; qty: number; cards: Set<string> }>();
  for (const r of reports) {
    for (const x of r.reasons) {
      const e = all.get(x.why) ?? { how: x.how, qty: 0, cards: new Set<string>() };
      e.qty += x.qty;
      x.cards.forEach((c) => e.cards.add(c));
      all.set(x.why, e);
    }
  }
  console.log('\nWhat holds cards back, most common first:');
  for (const [why, e] of [...all].sort((a, b) => b[1].qty - a[1].qty)) console.log(`  ${String(e.qty).padStart(3)}  ${e.how.padEnd(8)} ${why}: ${short([...e.cards])}`);
}
