// Parse decklists into card references, before Scryfall resolution.
// Supports pasted text (Arena / MTGO / Moxfield / ManaBox text exports)
// and ManaBox CSV exports.

import type { DeckSection } from '../game/types';

export interface DeckLine {
  qty: number;
  name: string;
  set?: string;
  collector?: string;
  scryfallId?: string;
  section: DeckSection;
  /** Original source line, for error messages. */
  source: string;
}

export interface ParseResult {
  lines: DeckLine[];
  errors: string[];
}

const SECTIONS: Record<string, DeckSection | 'ignore'> = {
  commander: 'commander',
  commanders: 'commander',
  'command zone': 'commander',
  deck: 'main',
  main: 'main',
  maindeck: 'main',
  'main deck': 'main',
  mainboard: 'main',
  library: 'main',
  sideboard: 'side',
  side: 'side',
  companion: 'side',
  maybeboard: 'side',
  maybe: 'side',
  considering: 'side',
  planes: 'planar',
  planar: 'planar',
  'planar deck': 'planar',
  planechase: 'planar',
  about: 'ignore',
  tokens: 'token',
  token: 'token',
  'tokens & emblems': 'token',
  emblems: 'token',
  // card-type groupings (ManaBox's default export, Moxfield's "Creatures (19)") are all main deck
  creature: 'main',
  creatures: 'main',
  artifact: 'main',
  artifacts: 'main',
  enchantment: 'main',
  enchantments: 'main',
  instant: 'main',
  instants: 'main',
  sorcery: 'main',
  sorceries: 'main',
  planeswalker: 'main',
  planeswalkers: 'main',
  battle: 'main',
  battles: 'main',
  land: 'main',
  lands: 'main',
  other: 'main',
  spells: 'main',
};

function sectionHeader(line: string): DeckSection | 'ignore' | null {
  // ManaBox's default text export wraps headings in brackets: "[COMMANDER]", "[LANDS]"
  const bracketed = /^\[([^\]]*)\]$/.exec(line);
  const key = (bracketed ? bracketed[1] : line)
    .replace(/^(\/\/|#)\s*/, '')
    .replace(/\{[^}]*\}/g, '') // Archidekt-style tags: "Commander{top}"
    .replace(/:$/, '')
    .replace(/\s*\(\d+\)$/, '')
    .trim()
    .toLowerCase();
  // an unknown bracketed heading is a grouping of its own (a custom category): main deck
  return SECTIONS[key] ?? (bracketed ? 'main' : null);
}

// "1x Sol Ring (C21) 263 *F*", "Sol Ring", "2 Fire // Ice (MH2) 290"
const LINE_RE = /^(?:(\d+)\s*x?\s+)?(.+?)(?:\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([^\s*]+))?)?((?:\s+\*[A-Za-z]+\*)*)\s*$/;

export function parseText(text: string): ParseResult {
  const lines: DeckLine[] = [];
  const errors: string[] = [];
  let section: DeckSection | 'ignore' = 'main';
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) {
      // some ManaBox exports leave out "// DECK": a gap after the commander starts the deck
      if (section === 'commander' && lines.at(-1)?.section === 'commander') section = 'main';
      continue;
    }
    const header = sectionHeader(line);
    if (header) {
      section = header;
      continue;
    }
    if (line.startsWith('//') || line.startsWith('#')) continue;
    if (section === 'ignore') continue;
    let lineSection: DeckSection = section;
    if (/^SB:\s*/i.test(line)) {
      lineSection = 'side';
      line = line.replace(/^SB:\s*/i, '');
    }
    const m = LINE_RE.exec(line);
    if (!m) {
      errors.push(`Couldn't read: "${raw.trim()}"`);
      continue;
    }
    const [, qty, name, set, collector, flags] = m;
    if (/\*CMDR\*/i.test(flags ?? '')) lineSection = 'commander';
    lines.push({
      qty: qty ? parseInt(qty, 10) : 1,
      name: name.trim(),
      set: set?.toLowerCase(),
      collector,
      section: lineSection,
      source: raw.trim(),
    });
  }
  return { lines, errors };
}

/** RFC 4180-ish CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

function boardToSection(value: string): DeckSection | 'ignore' {
  const v = value.trim().toLowerCase();
  if (!v) return 'main';
  if (v.includes('commander')) return 'commander';
  if (v.includes('side') || v.includes('maybe') || v.includes('companion')) return 'side';
  if (v.includes('plan')) return 'planar';
  if (v.includes('token') || v.includes('emblem')) return 'token';
  return 'main';
}

/** ManaBox CSV: Name, Set code, Collector number, Quantity, Scryfall ID, (Board) ... */
export function parseManaboxCsv(text: string): ParseResult {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  const errors: string[] = [];
  if (rows.length < 2) return { lines: [], errors: ['The CSV file has no card rows'] };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iName = col('name', 'card name');
  const iSet = col('set code', 'set', 'edition code');
  const iNum = col('collector number', 'card number', 'number');
  const iQty = col('quantity', 'qty', 'count');
  const iId = col('scryfall id', 'scryfall_id');
  const iBoard = header.findIndex((h) => /board|category|section/.test(h));
  if (iName < 0) return { lines: [], errors: ['The CSV file has no "Name" column'] };
  const lines: DeckLine[] = [];
  for (const r of rows.slice(1)) {
    const name = r[iName]?.trim();
    if (!name) continue;
    const section = iBoard >= 0 ? boardToSection(r[iBoard] ?? '') : 'main';
    if (section === 'ignore') continue;
    const qty = iQty >= 0 ? parseInt(r[iQty], 10) : 1;
    lines.push({
      qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
      name,
      set: iSet >= 0 ? r[iSet]?.trim().toLowerCase() || undefined : undefined,
      collector: iNum >= 0 ? r[iNum]?.trim() || undefined : undefined,
      scryfallId: iId >= 0 ? r[iId]?.trim() || undefined : undefined,
      section,
      source: r.join(','),
    });
  }
  return { lines, errors };
}

/** Guess the format from content: CSV if the first line looks like a header row. */
export function parseAny(text: string): ParseResult {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0].toLowerCase();
  if (first.includes(',') && /\bname\b/.test(first) && /quantity|set code|scryfall/.test(first)) {
    return parseManaboxCsv(text);
  }
  return parseText(text);
}
