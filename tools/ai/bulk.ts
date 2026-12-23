// The most-played Commander cards, from Scryfall's bulk file (one download
// instead of thousands of lookups). Kept in node_modules/.cache, never in the
// repo: card text is Wizards'.

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { toCardDef, type SfCard } from '../../src/deck/scryfall';
import type { CardDef } from '../../src/game/types';

const CACHE = join(fileURLToPath(new URL('../../', import.meta.url)), 'node_modules/.cache/tavern-table-bulk');
const FILE = join(CACHE, 'oracle-cards.jsonl.gz');
const RANKED = join(CACHE, 'ranked.json');
/** More than anyone surveys; the rest of the file is rarely played. */
const KEPT = 12_000;
// a generic name: it goes to an outside service
const HEADERS = { 'User-Agent': 'mtg-deck-tool/1.0', Accept: 'application/json' };

export interface RankedCard {
  /** EDHREC's popularity rank: 1 is the most played. */
  rank: number;
  def: CardDef;
}

type BulkCard = SfCard & { edhrec_rank?: number; legalities?: Record<string, string> };

async function download() {
  console.error('Downloading the card list from Scryfall (about 25 MB)…');
  const meta = (await (await fetch('https://api.scryfall.com/bulk-data/oracle-cards', { headers: HEADERS })).json()) as { jsonl_download_uri?: string };
  const url = new URL(meta.jsonl_download_uri ?? '');
  if (url.protocol !== 'https:' || url.hostname !== 'data.scryfall.io') throw new Error(`Unexpected download address: ${url}`);
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`Scryfall answered ${res.status}`);
  await mkdir(CACHE, { recursive: true });
  await writeFile(FILE, Buffer.from(await res.arrayBuffer()));
}

/** The `n` most-played Commander-legal cards, without basic lands. `refresh` downloads the list again. */
export async function topCards(n: number, refresh = false): Promise<RankedCard[]> {
  if (refresh || !existsSync(FILE)) await download();
  if (refresh || !existsSync(RANKED)) {
    const cards = gunzipSync(await readFile(FILE))
      .toString('utf8')
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .map((l) => JSON.parse(l) as BulkCard)
      .filter((c) => c.edhrec_rank && c.legalities?.commander === 'legal' && !/\bBasic\b/.test(c.type_line ?? ''))
      .sort((a, b) => a.edhrec_rank! - b.edhrec_rank!)
      .slice(0, KEPT)
      .map((c): RankedCard => ({ rank: c.edhrec_rank!, def: { ...toCardDef(c), images: [] } }));
    await writeFile(RANKED, JSON.stringify(cards));
  }
  return (JSON.parse(await readFile(RANKED, 'utf8')) as RankedCard[]).slice(0, n);
}
