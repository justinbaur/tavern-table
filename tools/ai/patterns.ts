// Group card text by wording: "Whenever you cast an Elf spell, draw a card" and
// "Whenever you cast a Goblin spell, create a Treasure token" are one thing to
// teach the bot (the trigger), so they count together.

import { lineRoute } from '../../src/bot/autopilot';
import type { CardDef } from '../../src/game/types';
import type { CardReport, LineReport } from './coverage';

const NUMBERS = /\b(two|three|four|five|six|seven|eight|nine|ten|\d+)\b/gi;
const COLORS = /\b(white|blue|black|red|green|colorless|multicolored)\b/gi;
/** Subtypes that mean something of their own to the bot, so they stay as they are. */
const KEEP = /^(Treasure|Food|Clue|Blood|Map|Equipment|Aura|Vehicle|Forest|Island|Swamp|Mountain|Plains)$/;

/** Every subtype on these cards ("Elf", "Wizard"). */
const subtypes = (defs: CardDef[]) => new Set(defs.flatMap((d) => d.faces.flatMap((f) => (f.typeLine.split('—')[1] ?? '').trim().split(/\s+/))).filter((w) => w && !KEEP.test(w)));

/** The line with everything that varies from card to card taken out. */
export function template(def: CardDef, line: string, types: ReadonlySet<string>): string {
  const names = def.faces.flatMap((f) => [f.name, f.name.split(/,| the | of /)[0]]).filter((x) => x.length > 2);
  let t = line.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '"…"').trim();
  for (const x of names) t = t.split(x).join('~');
  return t
    .replace(/^[A-Z][\w' ]+ — /, '') // an ability word
    .replace(/\bthis (creature|artifact|enchantment|land|permanent|vehicle|equipment|aura|token|spell|card)\b/gi, (_, w: string) => (/spell|card/i.test(w) ? `this ${w.toLowerCase()}` : '~'))
    .replace(/(\{[^}]+\})+/g, (m) => (/^\{T\}$/.test(m) ? '{T}' : '{M}'))
    .replace(/[+−–-]\d+\/[+−–-]\d+/g, '+N/+N')
    .replace(/\b\d+\/\d+\b/g, 'N/N')
    .replace(COLORS, 'C')
    .replace(NUMBERS, 'N')
    .replace(/\b[A-Z][a-z]+\b/g, (w) => (types.has(w) || types.has(w.replace(/s$/, '')) || types.has(w.replace(/ves$/, 'f')) ? 'Type' : w))
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Pattern {
  /** What would have to be taught. */
  key: string;
  /** The rest of the line is something the bot can already carry out. */
  restKnown: boolean;
}

const known = (effect: string) => {
  const r = lineRoute(effect.charAt(0).toUpperCase() + effect.slice(1));
  return r !== 'model';
};

/** The wording that stops this line, for lines the bot doesn't fully handle. */
export function patternOf(def: CardDef, l: LineReport, types: ReadonlySet<string>): Pattern {
  const t = template(def, l.text, types);
  const why = l.why ?? '';
  if (/^keyword/.test(why)) return { key: why, restKnown: true };
  if (/^trigger|not in its step/.test(why)) {
    const m = /^((?:when|whenever|at)\b.*?), (.+)$/i.exec(t);
    // "Whenever you cast a noncreature, nonland spell, …": the effect starts after the last comma that belongs to the trigger
    const raw = /^(?:[A-Z][\w' ]+ — )?(?:when|whenever|at)\b.*?, (.+)$/i.exec(l.text.replace(/\([^)]*\)/g, ''));
    return m && raw ? { key: `${m[1].toLowerCase()}, …`, restKnown: known(raw[1]) } : { key: t, restKnown: false };
  }
  if (why === 'activated ability' || why === 'mana ability with a cost') {
    const m = /^([^"]*?): (.+)$/.exec(t);
    const raw = /^[^"]*?: (.+)$/.exec(l.text.replace(/\([^)]*\)/g, ''));
    return m && raw ? { key: `${m[1].replace(/~/g, 'this')}: …`, restKnown: /^Add\b/.test(raw[1]) || known(raw[1].replace(/\s*Activate only .*$/, '')) } : { key: t, restKnown: false };
  }
  if (why === 'text the code can’t read') {
    // the sentence that can't be read, by its opening words
    const bad = t.split(/(?<=\.)\s+/).find((x) => !known(x)) ?? t;
    const effect = bad.replace(/^(when|whenever|at)\b[^,]*, /i, '').replace(/^(then|you may|you) /i, '');
    return { key: `“${effect.split(' ').slice(0, 4).join(' ').toLowerCase()}…”`, restKnown: true };
  }
  if (why === 'always-on effect') return { key: t.split(/[.,]/)[0].split(' ').slice(0, 8).join(' ').toLowerCase(), restKnown: true };
  return { key: why || t, restKnown: true };
}

export interface Ranked {
  key: string;
  group: string;
  /** Cards with this wording. */
  cards: string[];
  /** …for which it is the only thing in the way, and the bot can do the rest of the line. */
  finishes: string[];
}

/** Wordings that would be taught together, first match wins. */
const GROUPS: [string, RegExp][] = [
  ['trigger: attacking', /^when(ever)? .*\battacks?\b.*…$/],
  ['trigger: combat damage', /^when(ever)? .*\b(combat damage|deals? damage)\b.*…$/],
  ['trigger: it casts a spell', /^when(ever)? you (cast|copy)\b.*…$/],
  ['trigger: an opponent does something', /^whenever (an opponent|a player|a creature an opponent)\b.*…$/],
  ['trigger: landfall', /^whenever (a|one or more) lands? you control enters?\b.*…$/],
  ['trigger: something else enters', /^when(ever)? .*\benters?\b.*…$/],
  ['trigger: end step and other steps', /^at the .*…$/],
  ['trigger: dies, beyond what it knows', /^when(ever)? .*\b(dies|die|graveyard)\b.*…$/],
  ['trigger: any other', /^when(ever)? .*…$/],
  ['ability: sacrifices itself', /sacrifice this\b.*: …$/i],
  ['ability: only mana and {T}', /^((\{M\}|\{T\})(, )?)+: …$/],
  ['ability: sacrifices something else', /\bsacrifice\b.*: …$/i],
  ['ability: another cost', /: …$/],
];

/** The same ranking by group. A card finished by one of the group's wordings counts as finished. */
export function rankGroups(patterns: Ranked[]): Ranked[] {
  const all = new Map<string, { group: string; cards: Set<string>; finishes: Set<string> }>();
  for (const p of patterns) {
    const key = GROUPS.find(([, re]) => re.test(p.key))?.[0] ?? p.key;
    const g = all.get(key) ?? { group: p.group, cards: new Set(), finishes: new Set() };
    p.cards.forEach((c) => g.cards.add(c));
    p.finishes.forEach((c) => g.finishes.add(c));
    all.set(key, g);
  }
  return [...all].map(([key, g]) => ({ key, group: g.group, cards: [...g.cards], finishes: [...g.finishes] })).sort((a, b) => b.cards.length - a.cards.length || a.key.localeCompare(b.key));
}

/** Every wording that holds cards back, most common first. Cards must be in order of popularity. */
export function rankPatterns(cards: { def: CardDef; report: CardReport }[], group: (l: LineReport) => string): Ranked[] {
  const all = new Map<string, Ranked>();
  const types = subtypes(cards.map((c) => c.def));
  for (const { def, report } of cards) {
    const bad = report.lines.filter((l) => l.how !== 'code' && l.how !== 'announces');
    const found = bad.map((l) => ({ l, p: patternOf(def, l, types) }));
    const keys = new Set(found.map((x) => x.p.key));
    for (const key of keys) {
      const own = found.filter((x) => x.p.key === key);
      const r = all.get(key) ?? { key, group: group(own[0].l), cards: [], finishes: [] };
      r.cards.push(def.name);
      if (keys.size === 1 && own.every((x) => x.p.restKnown)) r.finishes.push(def.name);
      all.set(key, r);
    }
  }
  return [...all.values()].sort((a, b) => b.cards.length - a.cards.length || a.key.localeCompare(b.key));
}
