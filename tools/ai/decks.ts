// Load a decklist file (any format the app imports) for the command-line tools.
// Card data comes from Scryfall through the app's own client. Looked-up decks
// are kept in node_modules/.cache, never in the repo: card text is Wizards'.

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAny } from '../../src/deck/parse';
import { resolveDeck } from '../../src/deck/scryfall';
import type { Deck } from '../../src/game/types';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CACHE = join(ROOT, 'node_modules/.cache/tavern-table-decks');
const SAMPLES = join(ROOT, 'tools/decks');

// Scryfall turns down Node's default User-Agent (browsers send their own, so the
// app needs nothing). Keep the name generic: it goes to an outside service.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  if (!String(input).startsWith('https://api.scryfall.com/')) return realFetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set('User-Agent', 'mtg-deck-tool/1.0');
  return realFetch(input, { ...init, headers });
};

/** The sample decks, used when no files are named. */
export const sampleDecks = async () => (await readdir(SAMPLES)).filter((f) => f.endsWith('.txt')).sort().map((f) => join(SAMPLES, f));

export async function loadDeck(file: string): Promise<Deck> {
  const text = await readFile(file, 'utf8');
  const name = basename(file, extname(file));
  const cached = join(CACHE, `${createHash('sha256').update(text).digest('hex').slice(0, 24)}.json`);
  try {
    return { ...(JSON.parse(await readFile(cached, 'utf8')) as Deck), name };
  } catch {
    /* not looked up yet */
  }
  const { lines, errors } = parseAny(text);
  if (!lines.length) throw new Error(`${file}: no cards found`);
  console.error(`Looking up ${lines.length} cards of ${name} on Scryfall…`);
  const { deck, problems } = await resolveDeck(name, lines);
  for (const p of [...errors, ...problems]) console.error(`  ${name}: ${p}`);
  // an incomplete deck isn't kept, so the next run tries again
  if (!problems.length) {
    await mkdir(CACHE, { recursive: true });
    await writeFile(cached, JSON.stringify(deck));
  }
  return deck;
}
