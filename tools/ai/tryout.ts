// Have the AI player play one card on a prepared board and write down what it
// did: it casts the card with plenty of mana, plays another turn with it out,
// then the card dies. The real BotDriver and HostEngine, no model.

import { ActionError, type Action } from '../../src/game/actions';
import { HostEngine } from '../../src/game/host';
import { hasKeyword, isCommander } from '../../src/game/keywords';
import { createInitialState } from '../../src/game/reducer';
import type { CardDef, CardId, Deck, GameState } from '../../src/game/types';
import { spareAbility } from '../../src/bot/autopilot';
import { BotDriver } from '../../src/bot/driver';
import { isTurnTrigger, playText } from '../../src/bot/effects';
import { ptNums } from '../../src/bot/options';
import { deathTrigger } from '../../src/bot/triggers';
import { frontFace, isLand } from '../../src/bot/view';
import { expected, noFacts, wanted, type Fact, type Facts } from './facts';
import { madeUpToken, seeded } from './sim';

export type Phase = 'cast' | 'later' | 'dies';
/** What went wrong, from worst to mildest. */
export type Problem = 'error' | 'illegal target' | 'wrong amount' | 'did what it need not' | 'missed' | 'never played';

export interface Finding {
  problem: Problem;
  phase: Phase;
  detail: string;
  line: string;
}

export interface Tryout {
  name: string;
  /** What the bot did because of the card, in words. */
  did: { phase: Phase; text: string }[];
  played: boolean;
  findings: Finding[];
}

const make = (name: string, typeLine: string, face: Partial<CardDef['faces'][0]> = {}, cmc = 0, extra: Partial<CardDef> = {}): CardDef => ({
  id: `t-${name.replace(/\W/g, '')}`, name, layout: 'normal', typeLine, cmc, colorIdentity: [], images: [], faces: [{ name, typeLine, ...face }], ...extra,
});
const BASICS = [['Plains', 'Plains'], ['Island', 'Island'], ['Swamp', 'Swamp'], ['Mountain', 'Mountain'], ['Forest', 'Forest'], ['Wastes', '']].map(([n, t]) =>
  make(n, `Basic Land${t ? ` — ${t}` : ''}`, t ? {} : { oracleText: '{T}: Add {C}.' }),
);
// Without a mana cost the bot can't cast them, so only the card on trial does anything. Defenders stay out of combat.
const OWN = [
  make('Own Elf', 'Creature — Elf Warrior', { power: '2', toughness: '2', oracleText: 'Defender' }, 2),
  make('Own Human', 'Creature — Human Soldier', { power: '3', toughness: '3', oracleText: 'Defender' }, 3),
];
const PILE = [
  make('Pile Beast', 'Creature — Beast', { power: '4', toughness: '4' }, 5),
  make('Pile Relic', 'Artifact — Equipment', {}, 2),
  make('Pile Hymn', 'Enchantment — Aura', {}, 3),
  make('Pile Trick', 'Instant', {}, 1),
  make('Pile Rite', 'Sorcery', {}, 4),
  // small, cheap and of many kinds, so narrow searches have something to find
  make('Pile Oddity', 'Legendary Snow Creature — Goblin Dragon', { power: '1', toughness: '1' }, 1),
  make('Pile Gate', 'Snow Land — Forest Gate', {}),
];
// The biggest threat is black, legendary, an artifact, expensive and on the ground, so text that rules any of that out has to be read.
const THEIRS = [
  make('Their Colossus', 'Legendary Artifact Creature — Golem', { power: '6', toughness: '4', manaCost: '{6}{B}{B}' }, 8),
  make('Their Angel', 'Creature — Angel', { power: '4', toughness: '3', manaCost: '{2}{W}', oracleText: 'Flying' }, 3),
  make('Their Bear', 'Creature — Bear', { power: '2', toughness: '2', manaCost: '{1}{G}' }, 2),
  make('Their Engine', 'Artifact', { manaCost: '{8}' }, 8),
  make('Their Shrine', 'Enchantment', { manaCost: '{7}{R}' }, 8),
];

const deckOf = (name: string, cards: [CardDef, number][]): Deck => ({ name, defs: cards.map(([d]) => d), entries: cards.map(([d, qty]) => ({ defId: d.id, qty, section: 'main' })) });
/** Awaits before a run counts as going round in circles. */
const MAX_WAITS = 4000;

export async function tryCard(def: CardDef): Promise<Tryout> {
  const out: Tryout = { name: def.name, did: [], played: false, findings: [] };
  const face = frontFace(def);
  let clock = 1000;
  const engine = new HostEngine(createInitialState('Hana'), seeded(11), () => (clock += 1000));
  const host = engine.state.hostId;
  engine.apply(host, { type: 'addBot', name: 'Grim', via: 'the survey' });
  const bot = engine.state.order[1];
  const many = <T,>(xs: T[], qty: number) => xs.map((x): [T, number] => [x, qty]);
  engine.apply(host, { type: 'setDeck', deck: deckOf('h', [...many(THEIRS, 1), [BASICS[0], 40]]) });
  engine.apply(bot, { type: 'setDeck', deck: deckOf('b', [[def, 1], ...many(BASICS, 12), ...many(OWN, 1), ...many(PILE, 5)]) });
  engine.apply(host, { type: 'start' });
  engine.apply(host, { type: 'keep' });
  engine.apply(bot, { type: 'keep' });
  while (engine.state.turn.active !== bot) engine.apply(engine.state.turn.active!, { type: 'passTurn' });
  while (engine.state.turn.step !== 'main1') engine.apply(bot, { type: 'nextStep' });

  // the board
  const s = () => engine.state;
  const nameOf = (st: GameState, id: CardId) => (st.defs[st.cards[id]?.defId] ? frontFace(st.defs[st.cards[id].defId], st.cards[id].transformed).name : '?');
  const take = (owner: string, d: CardDef, qty: number) => {
    const got = Object.values(s().cards).filter((c) => c.owner === owner && c.zone === 'library' && s().defs[c.defId].name === d.name).slice(0, qty).map((c) => c.id);
    if (got.length < qty) throw new Error(`the prepared board has no ${d.name} left`);
    return got;
  };
  for (const id of [host, bot]) engine.apply(id, { type: 'move', cards: [...s().players[id].zones.hand], to: { zone: 'library' } });
  engine.apply(host, { type: 'move', cards: THEIRS.flatMap((d) => take(host, d, 1)), to: { zone: 'battlefield', controller: host } });
  engine.apply(bot, { type: 'move', cards: [...BASICS.flatMap((d) => take(bot, d, 6)), ...OWN.flatMap((d) => take(bot, d, 1))], to: { zone: 'battlefield', controller: bot } });
  engine.apply(bot, { type: 'move', cards: PILE.flatMap((d) => take(bot, d, 1)), to: { zone: 'graveyard' } });
  const [card] = take(bot, def, 1);
  engine.apply(bot, { type: 'move', cards: [card, ...PILE.flatMap((d) => take(bot, d, 1))], to: { zone: 'hand' } });

  let phase: Phase = 'cast';
  let playId: string | null = null;
  let waits = 0;
  const facts: Record<Phase, Facts> = { cast: noFacts(), later: noFacts(), dies: noFacts() };
  const chats: { phase: Phase; text: string }[] = [];
  const errors: string[] = [];
  const listeners = new Set<() => void>();

  const note = (before: GameState, a: Action, what: string) => {
    const mine = what === face.name || what === def.name || what === `${face.name}'s ability`;
    if (!mine) return;
    const f = facts[phase];
    const say = (text: string) => out.did.push({ phase, text });
    const now = s();
    switch (a.type) {
      case 'chat':
        chats.push({ phase, text: a.text });
        return say(`says “${a.text}”`);
      case 'draw':
        f.draw += a.n;
        return say(`draws ${a.n}`);
      case 'life':
        if (a.player === bot) f.life += a.delta;
        return say(`${a.player === bot ? 'its' : "the opponent's"} life ${a.delta > 0 ? '+' : ''}${a.delta}`);
      case 'mill':
        f.mill += a.n;
        return say(`mills ${a.n}`);
      case 'createToken':
        f.tokens += a.count;
        return say(`creates ${a.count} ${a.def.name}`);
      case 'counter':
        if (a.kind !== 'loyalty') f.counters += a.delta;
        return say(`${a.delta > 0 ? '+' : ''}${a.delta} ${a.kind} counter on ${a.cards.map((c) => nameOf(now, c)).join(', ')}`);
      case 'move': {
        const from = (id: CardId) => before.cards[id].zone;
        const ids = a.cards.filter((id) => id !== card || from(id) !== 'hand');
        if (a.cards.includes(card) && from(card) === 'hand') out.played = true;
        if (!ids.length) return;
        f.found += ids.filter((id) => from(id) === 'library').length;
        if (a.to.zone === 'graveyard') {
          f.discard += ids.filter((id) => from(id) === 'hand').length;
          f.sacrifice += ids.filter((id) => from(id) === 'battlefield').length;
        }
        return say(`moves ${ids.map((id) => `${nameOf(before, id)} (${from(id)})`).join(', ')} to ${a.to.zone}`);
      }
      case 'tap':
        if (a.cards.includes(card) && a.tapped) say('taps it');
        return;
      default:
        return;
    }
  };

  const driver = new BotDriver({
    getState: s,
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    act: (id, a, play) => {
      const before = s();
      playId = play ?? null;
      const what = driver.lastPlay()?.what ?? '';
      try {
        engine.apply(id, a, play);
      } catch (e) {
        if (!(e instanceof ActionError)) throw e;
        errors.push(`${a.type}: ${e.message}`);
        return e.message;
      }
      note(before, a, what);
      listeners.forEach((l) => l());
      return null;
    },
    lastPlay: () => playId,
    provider: () => 'no model',
    reactions: () => 'sometimes',
    findToken: async (name) => madeUpToken(name),
    paused: () => false,
    onStatus: () => {},
    onError: (m) => {
      if (!m.endsWith('no model')) errors.push(m);
    },
    trace: (_, line) => {
      if (/→ (Refused|No |There is no|Unknown|You can't)/.test(line)) errors.push(line.slice(0, 200));
    },
    sleep: async () => {
      if (++waits > MAX_WAITS) throw Object.assign(new Error('goes round in circles'), { stuck: true });
    },
  });
  // the driver reports a crash in general terms and logs the error itself
  const log = console.error;
  console.error = (e: unknown) => errors.push(e instanceof Error ? `${e.message} ${e.stack?.split('\n')[1]?.trim() ?? ''}` : String(e));
  const settle = async () => {
    // every wait is over at once, so a few turns of the event loop finish whatever is running
    for (let i = 0, seq = -1; i < 3 || seq !== s().seq; i++) {
      seq = s().seq;
      await new Promise((r) => setImmediate(r));
    }
  };
  const onBoard = () => s().cards[card]?.zone === 'battlefield' && s().cards[card].controller === bot;
  let entry: { tapped: boolean } | null = null;
  const watch = () => {
    if (!entry && onBoard()) entry = { tapped: s().cards[card].tapped };
  };
  listeners.add(watch);
  try {
    driver.start();
    await settle();
    if (s().turn.active === bot) errors.push('never passed its turn');
    if (onBoard()) {
      phase = 'later';
      engine.apply(host, { type: 'passTurn' });
      listeners.forEach((l) => l());
      await settle();
    }
    if (onBoard()) {
      phase = 'dies';
      // with a friend, for "whenever another creature you control dies"
      const others = s().battlefield.filter((id) => s().cards[id].controller === bot && nameOf(s(), id) === 'Own Elf');
      engine.apply(host, { type: 'correct', player: bot, action: { type: 'move', cards: [card, ...others], to: { zone: 'graveyard' } } });
      listeners.forEach((l) => l());
      await settle();
    }
  } catch (e) {
    errors.push(`crash: ${(e as Error).message}`);
  } finally {
    driver.stop();
    console.error = log;
  }

  for (const e of new Set(errors)) out.findings.push({ problem: 'error', phase, detail: e, line: '' });
  if (!out.played) {
    if (!out.findings.length) out.findings.push({ problem: 'never played', phase: 'cast', detail: '', line: '' });
    return out;
  }

  // ---- compare with the text ----
  const spell = /\b(Instant|Sorcery)\b/.test(face.typeLine);
  const lines = (face.oracleText ?? '').split('\n').map((l) => l.replace(/\([^)]*\)/g, '').trim()).filter(Boolean);
  const modal = lines.some((l) => l.startsWith('•'));
  const read = playText(def, { transformed: false } as never, spell);
  const text: Record<Phase, string[]> = {
    // its own idea of what happens on arrival, plus the lines the bot's reader leaves out
    cast: lines.filter((l) => read.includes(l) || /^(?!when).*\benters with\b|^as an additional cost\b/i.test(l)),
    later: lines.filter(isTurnTrigger),
    dies: lines.flatMap((l) => {
      const t = deathTrigger(face, l);
      return t && t.dying.some((d) => d.self || (d.whose !== 'theirs' && d.kinds.some((k) => k.every((w) => /^(nontoken|elf|warrior|non-?human|creatures?)$/i.test(w))))) ? t.effect : [];
    }),
  };
  const spare = lines.some(spareAbility) || /\bPlaneswalker\b/.test(face.typeLine);
  for (const p of ['cast', 'later', 'dies'] as const) {
    if (modal || (p !== 'dies' && spare) || (p !== 'cast' && spell)) continue; // it can't be told which line did what
    const all = text[p].map((l) => ({ l, e: expected(l) }));
    for (const k of Object.keys(facts[p]) as Fact[]) {
      const want = all.reduce((n, x) => n + x.e.facts[k], 0);
      const got = facts[p][k];
      const is = (set: 'depends' | 'optional') => all.some((x) => x.e[set].has(k));
      const from = all.filter((x) => x.e.facts[k]).map((x) => x.l).join(' / ') || text[p].join(' / ');
      if (got === want && !is('depends')) continue;
      if (!got && !want) continue;
      // its own creatures in a board wipe, and one ability that triggered on each of two deaths
      if (k === 'sacrifice' && !want && /\b(destroy|exile) all\b/i.test(from)) continue;
      if (p === 'dies' && got === want * 2) continue;
      // it says so in chat when it leaves a text undone
      const owned = chats.some((c) => c.phase === p && /I didn't do anything for this/.test(c.text));
      if (got && is('depends')) out.findings.push({ problem: 'did what it need not', phase: p, detail: `${k}: ${got}, but that depends`, line: from });
      else if (got) out.findings.push({ problem: 'wrong amount', phase: p, detail: `${k}: ${got} instead of ${want}`, line: from });
      else if (!owned && !is('depends') && !is('optional')) out.findings.push({ problem: 'missed', phase: p, detail: `${k}: nothing instead of ${want}`, line: from });
    }
  }
  const arrival = lines.find((l) => /\benters( the battlefield)? tapped\b/i.test(l) && !/\b(unless|if|may|creatures|opponents?)\b/i.test(l) && !/^when/i.test(l));
  if (arrival && isLand(def) && entry && !out.did.some((d) => d.text === 'taps it')) out.findings.push({ problem: 'missed', phase: 'cast', detail: 'should come in tapped', line: arrival });

  for (const c of chats) {
    const line = /^[^:]+?: (.+)$/.exec(c.text)?.[1] ?? '';
    const add = (problem: Problem, detail: string) => out.findings.push({ problem, phase: c.phase, detail, line });
    if (/please do that\.$|I didn't do anything|^[^:]+: I choose "/.test(c.text)) continue;
    // the table can't carry out "target creature" when nobody says which
    if (/\btarget (?!player|opponent|spell|[^.]*\bspell\b|[^.]*\bcards?\b)/i.test(line)) add('missed', 'names no target');
    const all = /\b(?:destroy|exile|return|sacrifices?) (?:all|each) (?!other)([^.,]*)/i.exec(line)?.[1] ?? '';
    const reach = /\b(nonland permanents|(?:non\w+ |tapped |untapped )?creatures?)\b/i.exec(all);
    if (reach && !/\b(opponents? controls?|you don't control|cards?|tokens?|tapped|with|artifact creatures)\b/i.test(all.replace(/untapped/i, '')) && !facts[c.phase].sacrifice) add('missed', 'leaves its own cards out of a board wipe');
  }
  // counters on "each artifact creature you control" and the like; its own two are an Elf Warrior and a Human Soldier
  const each = lines.map((l) => /\bcounters? on (?:each|target) ([^.]*?) you control\b/i.exec(l)?.[1]).find((x) => x && !/^(other |another |attacking )?(target )?(creature|permanent)s?$/i.test(x));
  if (each && !/\b(elf|human|warrior|soldier|nontoken|non-|other creature|creature you)\b/i.test(each) && out.did.some((d) => /counter on Own (Elf|Human)/.test(d.text))) out.findings.push({ problem: 'illegal target', phase: 'cast', detail: `counters on a creature that isn't "${each}"`, line: lines.find((l) => l.includes(each))! });
  if (/\bAura\b/.test(face.typeLine) && chats.some((c) => / on Hana's /.test(c.text)) && /\benchanted creature (gets \+|has|gains)|can't be blocked/i.test(face.oracleText ?? '') && !/\b(can't (attack|block)|doesn't untap|gets -|loses)\b/i.test(face.oracleText ?? '')) {
    out.findings.push({ problem: 'illegal target', phase: 'cast', detail: "a helpful Aura on an opponent's creature", line: lines.at(-1)! });
  }

  // did it point at something legal?
  for (const c of chats) {
    const ask = /^(.+?) on (?:Hana's )?(.+?): (.+?) Hana, please do that\.$/.exec(c.text);
    if (!ask) continue;
    const target = [...THEIRS, ...OWN].find((d) => d.name === ask[2]);
    const w = wanted(ask[3]);
    if (/\btarget\b.*\btarget\b/i.test(ask[3]) && !/\b(kicked|"|copy|target player)\b|"/i.test(ask[3])) out.findings.push({ problem: 'missed', phase: c.phase, detail: 'names one target of several', line: ask[3] });
    if (!w || !target) continue;
    const id = Object.values(s().cards).find((x) => x.defId === target.id)!;
    const pt = ptNums(s(), id);
    const wrong = w.wrong({
      type: target.typeLine,
      colors: [...new Set([...(frontFace(target).manaCost ?? '').matchAll(/[WUBRG]/g)].map((x) => x[0]))],
      power: pt.p,
      toughness: pt.t,
      manaValue: target.cmc,
      keywords: ['Flying', 'Defender'].filter((k) => hasKeyword(target, id, k as 'Flying')).map((k) => k.toLowerCase()),
      tapped: false,
      mine: id.owner === bot,
      commander: isCommander(s(), id),
    });
    if (wrong.length) out.findings.push({ problem: 'illegal target', phase: c.phase, detail: `picked ${target.name}, needs: ${w.text} (${wrong.join(', ')})`, line: ask[3] });
  }
  return out;
}
