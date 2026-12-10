// Scryfall API client: batch-resolve deck lines into CardDefs and search tokens.
// https://scryfall.com/docs/api — keep to ~10 requests/second.

import type { CardDef, CardFace, Deck, DeckEntry } from '../game/types';
import type { DeckLine } from './parse';

const API = 'https://api.scryfall.com';
const BATCH = 75;
const DELAY_MS = 110;

interface SfFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  image_uris?: { normal?: string };
}

export interface SfCard extends SfFace {
  id: string;
  layout: string;
  set: string;
  collector_number: string;
  cmc?: number;
  color_identity?: string[];
  card_faces?: SfFace[];
  all_parts?: { id: string; component: string; name: string }[];
}

type Identifier = { id: string } | { set: string; collector_number: string } | { name: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastRequest = 0;

async function sf<T>(path: string, init?: RequestInit): Promise<T> {
  const wait = lastRequest + DELAY_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const res = await fetch(API + path, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (res.status === 429) {
    await sleep(1000);
    return sf(path, init);
  }
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body?.details ?? `Scryfall error ${res.status}`), { status: res.status });
  return body as T;
}

function faceOf(f: SfFace): CardFace {
  return {
    name: f.name,
    manaCost: f.mana_cost || undefined,
    typeLine: f.type_line ?? '',
    oracleText: f.oracle_text || undefined,
    power: f.power,
    toughness: f.toughness,
    loyalty: f.loyalty,
  };
}

export function toCardDef(c: SfCard): CardDef {
  const faces = c.card_faces?.length ? c.card_faces.map(faceOf) : [faceOf(c)];
  const images = c.image_uris?.normal
    ? [c.image_uris.normal]
    : (c.card_faces ?? []).map((f) => f.image_uris?.normal).filter((u): u is string => !!u);
  const tokens = (c.all_parts ?? [])
    .filter((p) => p.component === 'token' && p.id !== c.id)
    .map((p) => ({ id: p.id, name: p.name }));
  return {
    id: c.id,
    name: c.name,
    layout: c.layout,
    typeLine: c.type_line ?? faces[0].typeLine,
    cmc: c.cmc ?? 0,
    colorIdentity: c.color_identity ?? [],
    faces,
    images,
    rotateOnTransform: c.layout === 'flip' || undefined,
    tokens: tokens.length ? tokens : undefined,
    isToken: ['token', 'double_faced_token', 'emblem'].includes(c.layout) || undefined,
  };
}

/** Larger image for previews. */
export function largeImage(url: string | undefined): string | undefined {
  return url?.replace('/normal/', '/large/');
}

function identifierFor(l: DeckLine): Identifier {
  if (l.scryfallId) return { id: l.scryfallId };
  if (l.set && l.collector) return { set: l.set, collector_number: l.collector };
  return { name: l.name };
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').trim();

function matches(id: Identifier, c: SfCard): boolean {
  if ('id' in id) return c.id === id.id;
  if ('set' in id) return c.set === id.set.toLowerCase() && c.collector_number === id.collector_number;
  const n = norm(id.name);
  return norm(c.name) === n || (c.card_faces ?? []).some((f) => norm(f.name) === n) || norm(c.name).startsWith(n + ' //');
}

export interface ResolveProgress {
  done: number;
  total: number;
}

export interface ResolveResult {
  deck: Deck;
  problems: string[];
}

/** Resolve parsed lines into a Deck via /cards/collection, falling back to fuzzy name lookups. */
export async function resolveDeck(
  name: string,
  lines: DeckLine[],
  onProgress?: (p: ResolveProgress) => void,
): Promise<ResolveResult> {
  const found = new Map<DeckLine, SfCard>();
  const problems: string[] = [];
  const total = lines.length;
  const report = () => onProgress?.({ done: found.size, total });
  // Name-only token lines can't use the collection endpoint: "Goblin" or
  // "Treasure" match ordinary cards or double-faced tokens. Search instead.
  const isNamedToken = (l: DeckLine) => l.section === 'token' && !l.scryfallId && !(l.set && l.collector);
  const tokenLines: DeckLine[] = lines.filter(isNamedToken);
  let pending = lines.filter((l) => !isNamedToken(l));

  // Pass 1: exact identifiers. Pass 2: retry misses by name only.
  for (const pass of [0, 1]) {
    const misses: DeckLine[] = [];
    for (let i = 0; i < pending.length; i += BATCH) {
      const chunk = pending.slice(i, i + BATCH);
      const ids = chunk.map((l) => (pass === 0 ? identifierFor(l) : { name: l.name.split(' // ')[0] }));
      const res = await sf<{ data: SfCard[] }>('/cards/collection', {
        method: 'POST',
        body: JSON.stringify({ identifiers: ids }),
      });
      chunk.forEach((l, j) => {
        const hit = res.data.find((c) => matches(ids[j], c));
        if (hit) found.set(l, hit);
        else if (l.section === 'token') tokenLines.push(l); // printing not found: search by name
        else misses.push(l);
      });
      report();
    }
    pending = misses;
    if (!pending.length) break;
  }

  for (const l of tokenLines) {
    const c = await findToken(l.name);
    if (c) found.set(l, c);
    else problems.push(`Token not found on Scryfall: ${l.source}`);
    report();
  }

  // Pass 3: fuzzy, one at a time (handles typos and odd punctuation).
  for (const l of pending) {
    try {
      const c = await sf<SfCard>(`/cards/named?fuzzy=${encodeURIComponent(l.name)}`);
      found.set(l, c);
    } catch {
      problems.push(`Not found on Scryfall: ${l.source}`);
    }
    report();
  }

  const defs = new Map<string, CardDef>();
  const entries = new Map<string, DeckEntry>();
  for (const l of lines) {
    const c = found.get(l);
    if (!c) continue;
    defs.set(c.id, toCardDef(c));
    const key = `${l.section}:${c.id}`;
    const e = entries.get(key);
    if (e) e.qty += l.qty;
    else entries.set(key, { defId: c.id, qty: l.qty, section: l.section });
  }
  return { deck: { name, entries: [...entries.values()], defs: [...defs.values()] }, problems };
}

/**
 * Find a token by name, e.g. "Treasure", "Goblin 1/1", "Spirit Token 1/1".
 * Prefers an exact single-faced token, newest printing first.
 */
export async function findToken(raw: string): Promise<SfCard | null> {
  let name = raw.trim().replace(/\s+token$/i, '');
  const pt = /\s+(\d+|\*)\/(\d+|\*)$/.exec(name);
  if (pt) name = name.slice(0, pt.index).replace(/\s+token$/i, '');
  const ptFilter = pt && pt[1] !== '*' && pt[2] !== '*' ? ` pow=${pt[1]} tou=${pt[2]}` : '';
  const queries = [
    `!"${name}" (t:token OR t:emblem)${ptFilter}`,
    `name:"${name}" (t:token OR t:emblem)${ptFilter}`,
    // helper cards like The Monarch or The Initiative aren't typed as tokens
    `!"${name}"`,
  ];
  for (const q of queries) {
    try {
      const res = await sf<{ data: SfCard[] }>(
        `/cards/search?q=${encodeURIComponent(q)}&include_extras=true&unique=cards&order=released&dir=desc`,
      );
      const exact = res.data.filter((c) => norm(c.name) === norm(name));
      return exact.find((c) => c.layout === 'token' || c.layout === 'emblem') ?? exact[0] ?? res.data[0] ?? null;
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
    }
  }
  return null;
}

const tokenCache = new Map<string, CardDef[]>();

/** Search Scryfall for tokens (or any card if `anyCard`) by name/text. */
export async function searchCards(query: string, anyCard = false): Promise<CardDef[]> {
  const q = query.trim();
  if (!q) return [];
  const key = `${anyCard}:${q.toLowerCase()}`;
  const cached = tokenCache.get(key);
  if (cached) return cached;
  const full = anyCard ? q : `${q} (t:token OR t:emblem)`;
  try {
    const res = await sf<{ data: SfCard[] }>(
      `/cards/search?q=${encodeURIComponent(full)}&include_extras=true&order=name&unique=${anyCard ? 'cards' : 'art'}`,
    );
    const defs = res.data.slice(0, 60).map(toCardDef);
    tokenCache.set(key, defs);
    return defs;
  } catch (e) {
    if ((e as { status?: number }).status === 404) return [];
    throw e;
  }
}

const byId = new Map<string, Promise<CardDef>>();

export function fetchCard(id: string): Promise<CardDef> {
  let p = byId.get(id);
  if (!p) {
    p = sf<SfCard>(`/cards/${id}`).then(toCardDef);
    p.catch(() => byId.delete(id));
    byId.set(id, p);
  }
  return p;
}
