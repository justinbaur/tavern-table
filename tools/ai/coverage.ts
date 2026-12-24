// What the AI player does with each card in a deck, worked out from the same
// functions it plays with (lineRoute, playText, spareAbility…), so the report
// follows the bot as it learns new tricks. Pure; the command is
// tools/ai-coverage.ts.

import { lineRoute, roleOf, spareAbility, type LineRoute } from '../../src/bot/autopilot';
import { bySelf, entryOf, extraCost, isTurnTrigger, modesOf, ownHalf, playText, spellModes, type Modes } from '../../src/bot/effects';
import { attackEffect, castTrigger, deathTrigger, enterTrigger } from '../../src/bot/triggers';
import { manaAbility, manaCostOf, tapManaAbility } from '../../src/bot/mana';
import { frontFace, isLand } from '../../src/bot/view';
import type { CardDef, CardInstance, Deck } from '../../src/game/types';

/** From best to worst. A card is only as good as its worst line. */
export const HANDLING = ['code', 'announces', 'static', 'model', 'ignored', 'wrong', 'never'] as const;
export type Handling = (typeof HANDLING)[number];

export const MEANING: Record<Handling, string> = {
  code: 'played in full by code',
  announces: 'played, and asks the table to do the part on their cards',
  static: "played, but its always-on effect isn't in the bot's combat maths",
  model: 'some text is left to the small model',
  ignored: 'played, but some text is never looked at',
  wrong: 'some text is carried out wrongly',
  never: 'never cast',
};

export interface LineReport {
  text: string;
  how: Handling;
  /** A short reason that groups with other cards', for anything but `code`. */
  why?: string;
}

export interface CardReport {
  name: string;
  qty: number;
  how: Handling;
  lines: LineReport[];
}

/** Keywords the bot's attacks, blocks, targeting or timing read (`hasKeyword`, `isInstantSpeed`). */
const KNOWN = new Set(
  ['flying', 'reach', 'menace', 'first strike', 'double strike', 'trample', 'deathtouch', 'lifelink', 'indestructible', 'vigilance', 'haste', 'defender', 'hexproof', 'shroud', 'flash'],
);
/** Other keywords, by their first words: nothing in the bot reads them. */
const KEYWORD =
  /^(affinity|annihilator|bestow|buyback|cascade|changeling|channel|companion|convoke|crew|cumulative upkeep|cycling|\w+cycling|dash|delve|disturb|dredge|embalm|emerge|encore|equip|escape|eternalize|evoke|evolve|exalted|exploit|extort|fear|flashback|foretell|fortify|harmonize|improvise|infect|intimidate|kicker|living weapon|madness|miracle|modular|morph|multikicker|mutate|myriad|ninjutsu|offspring|outlast|overload|partner|persist|plot|protection|prowess|reconfigure|riot|scavenge|shadow|skulk|spectacle|squad|storm|sunburst|suspend|toxic|training|transmute|undying|unearth|ward|wither)\b/i;

const TRIGGER = /^(?:[A-Z][\w' ]+ — )?(when|whenever|at)\b/i;

function triggerKind(line: string): string {
  if (/^landfall|\bland you control enters|\blands? enters?\b/i.test(line)) return 'trigger: landfall';
  if (/\bdies\b|\bdie\b|put into a graveyard/i.test(line)) return 'trigger: something dies';
  if (/\bdeals? combat damage\b/i.test(line)) return 'trigger: combat damage';
  if (/\battacks?\b|\bblocks?\b/i.test(line)) return 'trigger: attacking or blocking';
  if (/\bcasts?\b/i.test(line)) return 'trigger: casting a spell';
  if (/\benters?\b/i.test(line)) return 'trigger: another permanent enters';
  if (/^(?:[^—]* — )?at the beginning\b/i.test(line)) return "trigger: a step the bot doesn't watch";
  return 'trigger: other';
}

const ROUTE: Record<LineRoute, Handling> = { skip: 'code', code: 'code', count: 'code', regrow: 'code', option: 'code', target: 'announces', wipe: 'announces', announce: 'announces', model: 'model' };

/** A line the bot does carry out, by the route it takes. */
function routed(text: string): LineReport {
  const route = lineRoute(text);
  // its own half ("…and you gain 2 life") is done when the code can work it out
  const mine = /\byou (gain|lose|draw)\b|\b(from|in) your graveyard\b/i.test(text);
  if ((route === 'announce' || route === 'target') && mine && !ownHalf(text, '').length) return { text, how: 'wrong', why: 'skips its own half of the effect' };
  const how = ROUTE[route];
  return { text, how, ...(how === 'model' ? { why: 'text the code can’t read' } : how === 'announces' ? { why: 'affects other players' } : {}) };
}

/** A "choose one": the bot takes the options it handles best, so only as many as it needs count. */
function modal(m: Modes): LineReport[] {
  const best = m.modes.map(routed).sort((a, b) => HANDLING.indexOf(a.how) - HANDLING.indexOf(b.how)).slice(0, m.pick);
  // an option it can't read is never chosen when casting
  return best.some((l) => l.how !== 'model') ? best.filter((l) => l.how !== 'model') : [{ text: m.modes.join(' / '), how: 'model', why: 'text the code can’t read' }];
}

function lineOf(def: CardDef, line: string, spell: boolean, played: string[]): LineReport | null {
  const text = line.replace(/\([^)]*\)/g, '').trim();
  if (!text) return null;
  const say = (how: Handling, why?: string): LineReport => ({ text, how, why });
  const own = (t: string): LineReport => ({ ...routed(bySelf(frontFace(def), t)), text: t });
  if (spell) return routed(text); // every line of an instant or sorcery is carried out when it's cast
  const type = frontFace(def).typeLine;

  const dies = deathTrigger(frontFace(def), text);
  if (dies) return routed(dies.effect);
  const sets = enterTrigger(frontFace(def), text) ?? castTrigger(frontFace(def), text);
  // the bot leaves these alone rather than ask the model each time
  if (sets) return routed(sets.effect).how === 'model' ? say('ignored', triggerKind(text)) : routed(sets.effect);

  const attacks = attackEffect(frontFace(def), text);
  if (attacks && !played.includes(text)) {
    const r = routed(attacks.effect);
    return r.how === 'model' ? say('ignored', triggerKind(text)) : r;
  }

  const words = text.replace(/\.$/, '').split(/[,;]\s*/).map((w) => w.trim().toLowerCase());
  if (words.every((w) => KNOWN.has(w))) return say('code');
  const odd = words.find((w) => KEYWORD.test(w));
  if (odd && words.every((w) => KNOWN.has(w) || KEYWORD.test(w))) return say('ignored', `keyword: ${KEYWORD.exec(odd)![1].toLowerCase()}`);
  if (/^enchant\b/i.test(text)) return say('code');

  if (/\benters( the battlefield)? tapped\b/i.test(text) && !TRIGGER.test(text)) {
    const e = entryOf(def);
    return e.tapped ? (e.clear ? say('code') : say('static', 'enters tapped unless… (always comes in tapped)')) : say('static', 'always-on effect');
  }
  if (/^(?!when)[^.]*\benters\b[^.]*\bwith\b[^.]*\bcounters? on it\b/i.test(text) && entryOf(def).counters.length) return say(entryOf(def).clear ? 'code' : 'static', 'enters with more counters');
  if (played.includes(text)) return own(text);
  if (isTurnTrigger(text)) {
    const r = own(text);
    return r.how === 'code' && !/^at the beginning of [^,]*\b(upkeep|draw step)\b/i.test(text) ? say('wrong', 'done at the start of the turn, not in its step') : r;
  }
  if (TRIGGER.test(text)) return say('ignored', triggerKind(text));

  const loyalty = /^\[?[+−–-]?\d+\]?:\s*(.+)/.exec(text);
  if (loyalty && /\bPlaneswalker\b/.test(type)) return own(loyalty[1]);
  if (/^\[?[+−–-]X\]?:/.test(text)) return say('ignored', 'loyalty ability with X');
  if (/^[^"]*?:\s/.test(text) && !/^[^:]*\b(when|whenever|as long as)\b/i.test(text)) {
    if (/:\s*Add\b/.test(text) && /\bfor each\b/i.test(text) && tapManaAbility(text)) return say('ignored', 'mana that grows (counted as one)');
    if (/:\s*Add\b/.test(text)) return isLand(def) || manaAbility(text) ? say('code') : say('ignored', 'mana ability with a cost');
    {
      const a = spareAbility(bySelf(frontFace(def), text));
      return a ? routed(a.text) : say('ignored', 'activated ability');
    }
  }
  if (/^[^.,:]*\bcan't (be blocked|(attack or )?block)\b/i.test(text)) return say('code');
  return say('static', 'always-on effect');
}

/** How the bot handles one card, line by line. */
export function cardReport(def: CardDef, qty = 1): CardReport {
  const face = frontFace(def);
  const spell = /\b(Instant|Sorcery)\b/.test(face.typeLine);
  const played = playText(def, { transformed: false } as CardInstance, spell);
  const lines: LineReport[] = [];
  const all = (face.oracleText ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

  const choice = spellModes(def);
  for (const l of all) {
    if (l.startsWith('•')) continue; // counted with the "choose one" line above it
    const clean = l.replace(/\([^)]*\)/g, '').trim();
    const m = spell ? /^choose\b/i.test(clean) && choice : played.includes(clean) && modesOf(face.oracleText ?? '', clean);
    if (m) {
      const options = modal(m);
      if (spell && options.every((o) => o.how === 'model')) lines.push({ text: clean, how: 'never', why: 'modal spell with no option it can read' });
      else lines.push(...options);
      continue;
    }
    const r = lineOf(def, l, spell, played);
    if (r) lines.push(r);
  }

  if (!isLand(def)) {
    const cost = manaCostOf(def);
    if (!cost) lines.push({ text: face.typeLine, how: 'never', why: 'no mana cost' });
    else if (roleOf(def) === 'hold') {
      const why = extraCost(def) === null ? 'additional cost it can’t pay' : /\{[XYZ]\}/.test(cost) ? 'X spell' : /\bcounter target\b/i.test(face.oracleText ?? '') ? 'counterspell' : /^Spree\b/m.test(face.oracleText ?? '') ? 'spree' : /\b(destroy|exile) (all|each)\b|\bcreatures? gets? -/i.test(face.oracleText ?? '') ? 'board wipe it can’t read' : /\beach player\b/i.test(face.oracleText ?? '') ? 'its own share can’t be read' : 'pump or protection spell';
      lines.push({ text: cost, how: 'never', why });
    }
  }
  if (['adventure', 'split', 'modal_dfc'].includes(def.layout) && def.faces[1]) lines.push({ text: def.faces[1].name, how: 'ignored', why: 'second half is never played' });

  const how = lines.reduce<Handling>((worst, l) => (HANDLING.indexOf(l.how) > HANDLING.indexOf(worst) ? l.how : worst), 'code');
  return { name: def.name, qty, how, lines };
}

export interface DeckReport {
  name: string;
  /** Cards counted: everything but basic lands, sideboard and tokens. */
  total: number;
  counts: Record<Handling, number>;
  cards: CardReport[];
  /** What to teach the bot next: reasons by how many cards they hold back. */
  reasons: { why: string; how: Handling; cards: string[]; qty: number }[];
}

export function deckReport(deck: Deck): DeckReport {
  const cards = deck.entries
    .filter((e) => e.section === 'main' || e.section === 'commander')
    .map((e) => ({ def: deck.defs.find((d) => d.id === e.defId)!, qty: e.qty }))
    .filter(({ def }) => def && !/\bBasic\b/.test(def.typeLine))
    .map(({ def, qty }) => cardReport(def, qty));
  const counts = Object.fromEntries(HANDLING.map((h) => [h, 0])) as Record<Handling, number>;
  const reasons = new Map<string, DeckReport['reasons'][number]>();
  for (const c of cards) {
    counts[c.how] += c.qty;
    const seen = new Set<string>();
    for (const l of c.lines) {
      if (!l.why || l.how === 'announces' || seen.has(l.why)) continue;
      seen.add(l.why);
      const r = reasons.get(l.why) ?? { why: l.why, how: l.how, cards: [], qty: 0 };
      r.cards.push(c.name);
      r.qty += c.qty;
      reasons.set(l.why, r);
    }
  }
  return { name: deck.name, total: cards.reduce((n, c) => n + c.qty, 0), counts, cards, reasons: [...reasons.values()].sort((a, b) => b.qty - a.qty || a.why.localeCompare(b.why)) };
}
