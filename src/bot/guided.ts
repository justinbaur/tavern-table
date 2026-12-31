// Guided play, for models on the host's computer: code makes the standard
// plays (autopilot.ts) and the model is asked only the open questions, each a
// short multiple-choice prompt with a few reasonable options, best first. No
// answer (server down, too slow, nonsense) means option 1, so the AI player
// always finishes its turn.
//
// Every move still goes through runTool, so the same checks apply as for a
// model that plays the turn itself.

import { MAX_CHAT, type CardDef, type CardId, type CardInstance, type GameState, type PlayerId } from '../game/types';
import {
  aimsOf,
  priceOf,
  attackChoices,
  castable,
  closeLines,
  controlledBy,
  comesIn,
  creaturesOf,
  discards,
  giveUp,
  goodModes,
  instantOnly,
  lineRoute,
  loyaltyAbilities,
  opponentsOf,
  ownTargets,
  pickLand,
  powerOf,
  regrowable,
  roleOf,
  spareAbilities,
  spellLines,
  targetsFor,
  threat,
  wayToPay,
  wiped,
  wipeOf,
  wipeWorthIt,
  type AbilityUse,
  type GoodMode,
  type SpellLine,
  type Target,
} from './autopilot';
import { hasKeyword, isCommander, spellFace } from '../game/keywords';
import { blockPlans, fight, totalDamage, type Block, type BlockPlan } from './blocks';
import { cardFates, responses } from './combat';
import { ANY_OF_MINE, bySelf, callsFor, conditionOf, extraCost, forEach, modesOf, optionOf, ownHalf, playText, recursion, spellModes, turnTriggerLines, type EffectCall, type Modes } from './effects';
import { thingOf } from './filter';
import { incoming, type Aimed, type Answers, type Blow, type Question, type Reading } from './incoming';
import { costNow, manaSources, painWith, payWith, spentWith, usable } from './mana';
import { canAttack, isCreature, ptNums, type PendingAttack } from './options';
import type { AskOptions, ChatMsg, Completion } from './providers';
import { cameIn } from './sickness';
import { arrive, runTool, tapFor, TOOLS, type ToolCall, type ToolCtx, type ToolDef } from './tools';
import { REPLY_TOKENS, conversation, mentions, plainAnswer, scene, smallTalk, spoken } from './talk';
import { attackTriggers, type Trigger } from './triggers';
import { frontFace, isLand } from './view';

export interface GuidedDeps {
  ctx: ToolCtx;
  /** One model request. Null when there is no model or it failed. */
  complete(system: string, messages: ChatMsg[], tools: ToolDef[], opts: AskOptions): Promise<Completion | null>;
  /** False once the run should end (turn over, paused, stopped). */
  live(): boolean;
  pace(): Promise<void>;
  /** Wait for the defender to settle an attack. */
  combat(a: PendingAttack): Promise<void>;
  /** After announcing blocks: give the attacker time for tricks. */
  tricks(a: IncomingAttack): Promise<void>;
  /** The next of the bot's abilities that triggered on a death, or null. Taken once. */
  nextTrigger(): Trigger | null;
  /** May it do what this chat line says happened to its cards? True once per line: two runs can be reading the same one. */
  heed(seq: number): boolean;
  trace(line: string): void;
}

/** An attack on the bot. */
export interface IncomingAttack {
  attacker: PlayerId;
  cards: CardId[];
  /** The log line that declared it, so an undo can be noticed. Absent for attacks declared in chat. */
  seq?: number;
}

/** Was the attack taken back? (Undo keeps the old log line, so look for the undo's own.) */
export const calledOff = (s: GameState, a: Pick<IncomingAttack, 'seq'>) => a.seq !== undefined && s.log.some((e) => e.undoes === a.seq);

/** The model gets at most this many tool calls to work out one unusual card. */
const HARD_CARD_STEPS = 3;
/** Triggers carried out in a row; the driver comes back for the rest. */
const TRIGGERS_AT_ONCE = 20;
/** How often one ability may trigger in a turn, so two cards that set each other off come to an end. */
const SAME_TRIGGER = 10;
const HARD_CARD_TOOLS = ['draw', 'create_token', 'add_counter', 'change_life', 'search_library', 'move_card', 'done'];

const nameOf = (s: GameState, c: CardInstance) => (s.defs[c.defId] && !c.faceDown ? frontFace(s.defs[c.defId], c.transformed).name : 'a face-down card');
const oneLine = (t: string, n = 160) => t.replace(/\s*\n\s*/g, ' / ').slice(0, n);
/** The same, for saying it in chat: nothing left out. */
const whole = (t: string) => oneLine(t, Infinity);

/** The effect without "When this creature enters," in front. */
const effectOnly = (line: string) => line.replace(/^when(ever)? [^,]*\benters( the battlefield)?, (.)/i, (_, __, ___, c: string) => c.toUpperCase());

/** "Shivan Dragon 5/5 (Flying …)" */
function describe(s: GameState, c: CardInstance): string {
  const def = s.defs[c.defId];
  if (!def || c.faceDown) return 'a face-down 2/2';
  const f = frontFace(def, c.transformed);
  const { p, t } = ptNums(s, c);
  const text = (f.oracleText ?? '').replace(/\([^)]*\)/g, '').trim();
  return `${f.name}${isCreature(def, c) ? ` ${p}/${t}` : ''}${text ? ` (${oneLine(text, 90)})` : ''}`;
}

/** The game in a few lines: all a multiple-choice question needs. Only public information. */
export function situation(s: GameState, me: PlayerId): string {
  const line = (id: PlayerId) => {
    const cr = creaturesOf(s, id);
    return `life ${s.players[id].life}, ${cr.length} creature${cr.length === 1 ? '' : 's'} with ${powerOf(s, id)} total power`;
  };
  return [`You: ${line(me)}.`, ...opponentsOf(s, me).map((id) => `${s.players[id].name}: ${line(id)}.`)].join('\n');
}

export class GuidedPlay {
  private name: string;
  /** Permanents it already asked their owner to deal with in this run: they may take a while to move them. */
  private aimed = new Set<CardId>();

  constructor(private d: GuidedDeps) {
    this.name = this.s.players[this.me].name;
  }

  private get s() {
    return this.d.ctx.state();
  }
  private get me() {
    return this.d.ctx.me;
  }

  /** A handle runTool understands (it only reads the number). */
  private h(id: CardId): string {
    const book = this.d.ctx.book;
    let k = book.num.get(id);
    if (k === undefined) book.num.set(id, (k = ++book.next));
    return `B${k}`;
  }

  private async tool(name: string, input: ToolCall['input'] = {}): Promise<string> {
    if (!this.d.live()) return 'Refused: the turn is over.';
    await this.d.pace();
    const out = await runTool({ name, input }, this.d.ctx);
    this.d.trace(`${name}(${JSON.stringify(input)}) → ${out.split('\n')[0].slice(0, 200)}`);
    return out;
  }

  private say(text: string) {
    this.d.ctx.act({ type: 'chat', text: text.slice(0, MAX_CHAT) });
  }

  /** Ask the model to choose. Option 0 is the standard play, used whenever there's no usable answer. */
  private async choose(question: string, options: string[]): Promise<number> {
    if (options.length < 2) return 0;
    const res = await this.d.complete(
      `You are ${this.name}, playing a casual game of Magic: The Gathering. Pick the option that helps you win. Answer with JSON only.`,
      [
        {
          role: 'user',
          text: `${situation(this.s, this.me)}\n\n${question}\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}\nReply {"pick": <number>}`,
        },
      ],
      [],
      {
        schema: { type: 'object', properties: { pick: { type: 'integer', enum: options.map((_, i) => i + 1) } }, required: ['pick'], additionalProperties: false },
        maxTokens: 40,
        temperature: 0.3,
      },
    );
    const pick = Number(/"pick"\s*:\s*"?(\d+)/.exec(res?.text ?? '')?.[1] ?? /^\s*(\d+)\s*$/.exec(res?.text ?? '')?.[1]);
    const i = pick >= 1 && pick <= options.length ? pick - 1 : 0;
    this.d.trace(`asked: ${question} → ${options[i]}${pick ? '' : ' (no answer, standard play)'}`);
    return i;
  }

  // ---- the turn ----

  async turn(lateAttack?: PendingAttack) {
    if (lateAttack) this.casualties(lateAttack);
    const used = this.d.ctx.turn.activated;
    for (const { card, line } of turnTriggerLines(this.s, this.me)) {
      if (!this.d.live() || used.has(`${card.id}:${line}`)) continue; // done already: the turn is being resumed
      this.use(card, `${card.id}:${line}`);
      await this.resolve(card.id, line);
    }
    await this.triggers();
    await this.main();
    await this.attack();
    await this.triggers();
    // on to main 2: mana left over, and cards drawn on the way
    while (this.d.live() && (this.s.turn.step === 'main1' || this.s.turn.step === 'combat')) {
      if (this.d.ctx.act({ type: 'nextStep' })) break;
    }
    await this.main();
    await this.abilities();
    await this.triggers();
  }

  /** Use abilities with the mana that's left; `early`: only fetch lands. */
  private async abilities(early = false) {
    const used = this.d.ctx.turn.activated;
    const key = (a: AbilityUse) => `${a.card.id}:${a.text}`;
    while (this.d.live()) {
      const a = spareAbilities(this.s, this.me, this.d.ctx.turn, early).find((x) => !used.has(key(x)));
      if (!a) return;
      await this.d.pace();
      const name = nameOf(this.s, a.card);
      this.use(a.card, key(a));
      if (tapFor(this.d.ctx, a.tap, a.spent ?? [], a.pain)) continue;
      if (a.pay?.length) await this.run(a.pay, 1, a.card.id);
      if (a.gone) this.toGraveyard([a.card.id]);
      await this.resolve(a.card.id, a.text, undefined, undefined, name);
    }
  }

  /** Carry out what triggered on creatures dying, cards arriving and spells cast. */
  async triggers() {
    for (let i = 0; i < TRIGGERS_AT_ONCE && this.d.live(); i++) {
      const t = this.d.nextTrigger();
      if (!t) return;
      const { activated } = this.d.ctx.turn;
      let n = 1;
      while (activated.has(`${t.card}:${t.effect}#${n}`)) n++;
      if (n > (t.once ? 1 : SAME_TRIGGER)) continue;
      const key = `${t.card}:${t.effect}#${n}`;
      await this.d.pace();
      this.d.ctx.begin?.(`${t.name}'s ability`, `use:${key}`);
      activated.add(key);
      await this.resolve(t.card, t.effect, undefined, t);
    }
  }

  /** Start using a card's ability: a play of its own, once per turn. */
  private use(c: CardInstance, key: string) {
    this.d.ctx.begin?.(`${nameOf(this.s, c)}'s ability`, `use:${key}`);
    this.d.ctx.turn.activated.add(key);
  }

  private async main() {
    const { ctx } = this.d;
    if (!this.d.live()) return;
    await this.land();
    await this.planeswalkers();
    // a card is tried once, so a refused play can't loop
    const tried = new Set<CardId>();
    while (this.d.live()) {
      await this.triggers();
      const spells = castable(this.s, this.me, ctx.turn, ['removal', 'wipe', 'modal']).filter((c) => !tried.has(c.id));
      const removal = spells.find((c) => roleOf(this.s.defs[c.defId]) !== 'modal' || this.modeChoices(c)[0]?.target);
      if (removal) {
        tried.add(removal.id);
        await this.interact(removal);
        continue;
      }
      const lines = spellLines(this.s, this.me, ctx.turn)
        .map((l) => ({ ...l, cards: l.cards.filter((c) => !tried.has(c.id)) }))
        .filter((l) => l.cards.length);
      if (!lines.length) {
        // modal spells with nothing to hit wait until the rest is cast
        const modal = spells.find((c) => roleOf(this.s.defs[c.defId]) === 'modal');
        if (!modal) break;
        tried.add(modal.id);
        await this.interact(modal);
        continue;
      }
      const line = await this.pickLine(closeLines(lines));
      for (const [i, c] of line.cards.entries()) {
        if (!this.d.live()) return;
        tried.add(c.id);
        // pay for this one without using up the colours the next ones need
        ctx.turn.later = line.cards.slice(i + 1).flatMap((x) => costNow(this.s, x).pips);
        await this.cast(c);
      }
      ctx.turn.later = [];
      // a land drawn or fetched on the way
      await this.land();
      await this.planeswalkers();
    }
  }

  private async land() {
    if (!this.d.live()) return;
    const land = this.d.ctx.turn.landPlayed ? null : pickLand(this.s, this.me, this.d.ctx.turn);
    if (land) {
      await this.tool('play_card', { card: this.h(land.id) });
      this.d.ctx.turn.owed.length = 0;
      const now = this.s.cards[land.id];
      if (now?.zone === 'battlefield') for (const line of playText(this.s.defs[now.defId], now, false)) await this.resolve(land.id, line);
    }
    await this.abilities(true);
  }

  private async pickLine(lines: SpellLine[]): Promise<SpellLine> {
    const label = (l: SpellLine) => `${l.cards.map((c) => `${describe(this.s, c)}`).join(' and ')} — ${l.mana} mana`;
    return lines[await this.choose('Which spells do you cast this turn?', lines.map(label))];
  }

  /** Removal and board wipes: worth it now, and on what? */
  private async interact(c: CardInstance) {
    const def = this.s.defs[c.defId];
    const what = `${frontFace(def).name} (${oneLine((frontFace(def).oracleText ?? '').trim())})`;
    if (roleOf(def) === 'wipe') {
      if (wipeWorthIt(this.s, this.me, frontFace(def).oracleText) && (await this.choose(`Cast ${what} now?`, ['Cast it', 'Hold it for later'])) === 0) await this.cast(c);
      return;
    }
    if (roleOf(def) === 'modal') return this.castModal(c);
    const targets = this.fresh(targetsFor(this.s, this.me, frontFace(def).oracleText ?? ''));
    if (!targets.length) return; // nothing worth it: keep the card
    const i = await this.choose(`You can cast ${what}. On what?`, [...targets.map((t) => this.targetLabel(t)), 'Hold it for later']);
    if (i < targets.length) await this.cast(c, targets[i]);
  }

  /** Without what it already asked someone to deal with. */
  private fresh = (ts: Target[]) => ts.filter((t) => 'player' in t || !this.aimed.has(t.card.id));

  /** The modes of a "choose one" spell worth casting it for. On others' turns before the end step, only an answer to something counts. */
  private modeChoices(c: CardInstance): GoodMode[] {
    return spellChoices(this.s, this.me, this.s.defs[c.defId]).filter((m) => !m.target || this.fresh([m.target]).length);
  }

  private async castModal(c: CardInstance) {
    const good = this.modeChoices(c);
    if (!good.length) return;
    await this.cast(c, undefined, await this.pickModes(nameOf(this.s, c), spellModes(this.s.defs[c.defId])!, good));
  }

  /** Which of the good modes: the best ones when it may choose several, otherwise the model's pick of the best three. */
  private async pickModes(name: string, m: Modes, good: GoodMode[]): Promise<GoodMode[]> {
    if (m.pick > 1) return good.slice(0, m.pick).sort((a, b) => a.at - b.at);
    const top = good.slice(0, 3);
    return [top[await this.choose(`${name}: choose one.`, top.map((g) => `${oneLine(g.text)}${g.target ? ` (on ${this.targetLabel(g.target)})` : ''}`))]];
  }

  private targetLabel(t: Target): string {
    if ('player' in t) return `${this.s.players[t.player].name} (life ${this.s.players[t.player].life})`;
    return `${this.s.players[t.card.controller]?.name}'s ${describe(this.s, t.card)}`;
  }

  private async cast(c: CardInstance, target?: Target, modes?: GoodMode[]) {
    const def = this.s.defs[c.defId];
    const face = frontFace(def);
    const spell = /\b(Instant|Sorcery)\b/.test(face.typeLine);
    const extra = extraCost(def);
    const out = await this.tool('play_card', { card: this.h(c.id) });
    const now = this.s.cards[c.id];
    if (now?.zone !== (spell ? 'graveyard' : 'battlefield')) return this.d.trace(`couldn't cast ${face.name}: ${out.split('\n')[0]}`);
    this.d.ctx.turn.owed.length = 0; // its text is carried out right here
    const way = extra && wayToPay(this.s, this.me, extra, c.id);
    if (way) await this.run([way], 1, c.id);
    if (!spell && face.loyalty && /^\d+$/.test(face.loyalty)) this.d.ctx.act({ type: 'counter', cards: [c.id], kind: 'loyalty', delta: Number(face.loyalty) });
    if (/\bAura\b/.test(face.typeLine)) {
      const mine = creaturesOf(this.s, this.me).sort((a, b) => threat(this.s, b) - threat(this.s, a))[0];
      if (target) this.announce(face.name, face.oracleText ?? '', [target]);
      else if (mine) this.say(`${face.name} goes on my ${nameOf(this.s, mine)}.`);
    }
    for (const line of playText(def, now, spell)) {
      if (line.startsWith('•')) continue; // an option of the "choose one" line above it
      if (modes && /^choose\b/i.test(line)) await this.modes(c.id, face.name, modes);
      else await this.resolve(c.id, line, /\bAura\b/.test(face.typeLine) ? undefined : target);
    }
  }

  private async modes(id: CardId, name: string, modes: GoodMode[], t?: Trigger) {
    this.say(`${name}: I choose "${modes.map((m) => whole(m.text)).join('" and "')}"`);
    for (const m of modes) {
      // "destroy target artifact" and "destroy target creature": not the same artifact creature twice
      const again = m.target && !this.fresh([m.target]).length;
      await this.resolve(id, m.text, again ? (this.fresh(targetsFor(this.s, this.me, m.text, 0))[0] ?? m.target) : m.target, t);
    }
  }

  // ---- card text ----

  /** Carry out one line of a card's text: in code when it's fully understood, by telling the table when it's theirs to do, otherwise by asking the model. */
  private async resolve(id: CardId, text: string, target?: Target, trigger?: Trigger, called?: string): Promise<void> {
    if (!this.d.live()) return;
    const c = this.s.cards[id];
    const name = trigger?.name ?? called ?? (c ? nameOf(this.s, c) : 'My card');
    const times = trigger?.times ?? 1;
    const title = times > 1 ? `${name} (${times} times)` : name;
    const depends = conditionOf(text);
    if (depends && !depends.holds(this.s, this.me, id)) return this.d.trace(`${name}: "${oneLine(text, 80)}" doesn't apply`);
    const def = c && this.s.defs[c.defId];
    // "put a counter on Elenda" is about the card itself
    const said = depends ? depends.rest : text;
    const line = def && !c.faceDown && !/\b(Instant|Sorcery)\b/.test(frontFace(def, c.transformed).typeLine) ? bySelf(frontFace(def, c.transformed), said) : said;
    const modal = def && modesOf(frontFace(def, c.transformed).oracleText ?? '', said);
    if (modal) {
      const good = goodModes(this.s, this.me, modal.modes, true);
      if (good.length) await this.modes(id, name, await this.pickModes(name, modal, good), trigger);
      return;
    }
    const calls = callsFor(line, this.h(id), trigger?.about && this.h(trigger.about));
    const route = lineRoute(line);
    if (route === 'skip') return;
    if (route === 'code') return this.run(calls, times, id);
    if (route === 'count') {
      const each = forEach(line)!;
      const type = new RegExp(`\\b${each.what}\\b`, 'i');
      const n = controlledBy(this.s, this.me).filter((x) => (!each.other || x.id !== id) && (each.what === 'permanent' || type.test(this.s.defs[x.defId]?.typeLine ?? ''))).length;
      const key = 'count' in calls[0].input ? 'count' : 'amount';
      if (n) await this.run([{ ...calls[0], input: { ...calls[0].input, [key]: n * Number(calls[0].input[key]) } }], times, id);
      return;
    }
    if (route === 'option') {
      const { pay, then } = optionOf(line)!;
      const way = wayToPay(this.s, this.me, [pay], id);
      const worth = goodModes(this.s, this.me, [then])[0]?.value ?? 0;
      if (!way || worth <= priceOf(this.s, this.me, way, id)) return this.d.trace(`${name}: it leaves "${oneLine(line, 80)}"`);
      await this.run([way], 1, id);
      return this.resolve(id, then, undefined, trigger ? { ...trigger, times: 1 } : undefined, name);
    }
    if (route === 'regrow') {
      await this.regrow(name, line, id, recursion(line)!);
      // "…to your hand. Create a Food token."
      const more = line.split(/(?<=\.) /).filter((x) => !recursion(x));
      const rest = more.filter((x) => ['announce', 'wipe', 'target'].includes(lineRoute(x))).join(' ');
      if (rest) this.say(`${name}: ${whole(rest)}`);
      return this.run(more.flatMap((x) => ownHalf(x, this.h(id))), times, id);
    }
    if (route === 'target' || target) return this.target(id, title, line, times, target);
    if (route === 'wipe') {
      const { exile } = wipeOf(line)!;
      // before the wipe: "return a creature you control to its owner's hand, then destroy all creatures"
      const [first, ...after] = line.split(/(?<=\.) /);
      await this.run(ownHalf(first, this.h(id)), 1, id);
      const mine = wiped(this.s, this.me, line, this.me, id).map((x) => x.id);
      this.say(`${name}: ${line} Everyone, please move yours.`);
      if (!exile) this.toGraveyard(mine);
      else if (mine.length) this.d.ctx.act({ type: 'move', cards: mine, to: { zone: 'exile' } });
      for (const x of after) {
        const then = x.replace(/^Then (.)/, (_, y: string) => y.toUpperCase());
        if (['code', 'count'].includes(lineRoute(then))) await this.resolve(id, then, undefined, undefined, name);
      }
      return;
    }
    if (route === 'announce') {
      const best = [...opponentsOf(this.s, this.me)].sort((a, b) => this.s.players[a].life - this.s.players[b].life)[0];
      // "target player loses 1 life": whoever is closest to losing; but good things are for itself
      const good = /\btarget player('s life total| gains| draws| creates)/i.test(line);
      const foe = /\b(target (player|opponent)|any target)\b/i.test(line) && !good && best;
      if (foe) this.announce(title, line, [{ player: foe }]);
      else this.say(`${title}${good ? ' on me' : ''}: ${effectOnly(line)}`);
      return this.run(ownHalf(line, this.h(id), opponentsOf(this.s, this.me).length), times, id);
    }
    await this.hardCard(title, line, id);
  }

  /** Text that targets permanents: choose each of them, say which, and do the bot's own part. */
  private async target(id: CardId, title: string, line: string, times: number, given?: Target) {
    const picks: Target[] = [];
    const taken = (t: Target) => 'card' in t && picks.some((p) => 'card' in p && p.card.id === t.card.id);
    let mine: CardInstance | undefined;
    let first = given;
    const aims = aimsOf(line);
    for (const aim of aims.length ? aims : [null]) {
      if (aim?.mine) {
        mine = ownTargets(this.s, this.me, aim, id).find((c) => !taken({ card: c }));
        if (mine) picks.push({ card: mine });
        continue;
      }
      let t = first;
      first = undefined;
      if (!t) {
        // an ability that's happening anyway: take the best target there is, however small
        const every = targetsFor(this.s, this.me, line, 0, aim ?? undefined).filter((x) => !taken(x));
        const all = this.fresh(every).length ? this.fresh(every) : every;
        t = all[await this.choose(`${title}: "${oneLine(line)}" On what?`, all.map((x) => this.targetLabel(x)))];
      }
      if (t) picks.push(t);
      if (t && 'player' in t) break;
    }
    if (picks.length) this.announce(title, line, picks);
    const face = /\btarget (player|opponent)\b/i.test(line) && !picks.length;
    const foe = face && [...opponentsOf(this.s, this.me)].sort((a, b) => this.s.players[a].life - this.s.players[b].life)[0];
    if (foe) this.announce(title, line, [{ player: foe }]);
    // a token of its own; "except it has haste" is for the table to remember
    if (mine && /\bcreate a (?:tapped )?token that's a copy of target\b/i.test(line) && this.s.cards[mine.id]?.zone === 'battlefield') {
      const before = new Set(this.s.battlefield);
      this.d.ctx.act({ type: 'cloneCard', card: mine.id });
      cameIn(this.d.ctx, this.s.battlefield.filter((x) => !before.has(x)));
    }
    // "exile target creature you control, then return it to the battlefield"
    if (mine && !mine.isToken && /\bexile (another )?target [^.]*\byou (control|own)\b[^.]*[.,] (then )?return (it|that card|them) to the battlefield/i.test(line)) await this.blink(mine);
    else if (mine && /\breturn (another )?target [^.]*\byou (control|own)\b[^.]* to (its|their) owner's hand/i.test(line)) this.d.ctx.act({ type: 'move', cards: [mine.id], to: { zone: 'hand' } });
    if (mine && mine.tapped && /\buntap (it|that creature|(another |up to one )?target)\b/i.test(line)) this.d.ctx.act({ type: 'tap', cards: [mine.id], tapped: false });
    return this.run(ownHalf(line, this.h(id)), times, id, mine);
  }

  /** Out and back in: it enters anew. */
  private async blink(c: CardInstance) {
    const { ctx } = this.d;
    if (ctx.act({ type: 'move', cards: [c.id], to: { zone: 'exile' } })) return;
    const def = this.s.defs[c.defId];
    const how = comesIn(this.s, this.me, def, c.id);
    if (ctx.act({ type: 'move', cards: [c.id], to: { zone: 'battlefield', controller: this.me } })) return;
    cameIn(ctx, [c.id]);
    arrive(ctx, c.id, how);
    for (const line of playText(def, this.s.cards[c.id], false)) await this.resolve(c.id, line);
  }

  /** Bring back a card from its own graveyard. */
  private async regrow(name: string, line: string, id: CardId, back: NonNullable<ReturnType<typeof recursion>>) {
    // Reanimate
    const costly = /\byou lose life equal to (its|that card's|that creature's) mana value/i.test(line);
    const price = (c: CardInstance) => (costly ? (this.s.defs[c.defId]?.cmc ?? 0) : 0);
    const picks = regrowable(this.s, this.me, back, id).filter((c) => !costly || this.s.players[this.me].life - price(c) >= 5).slice(0, 3);
    if (!picks.length) return;
    const c = picks[await this.choose(`${name}: "${oneLine(line)}" Which card?`, picks.map((x) => describe(this.s, x)))];
    await this.d.pace();
    const to = back.to === 'hand' ? ({ zone: 'hand' } as const) : ({ zone: 'battlefield', controller: this.me } as const);
    const def = this.s.defs[c.defId];
    const how = comesIn(this.s, this.me, def, c.id);
    const pay = price(c);
    if (this.d.ctx.act({ type: 'move', cards: [c.id], to })) return;
    if (pay) this.d.ctx.act({ type: 'life', player: this.me, delta: -pay });
    if (back.to !== 'battlefield') return;
    cameIn(this.d.ctx, [c.id]);
    arrive(this.d.ctx, c.id, how);
    if (def) for (const text of playText(def, this.s.cards[c.id], false)) await this.resolve(c.id, text);
  }

  /** Carry out calls from `callsFor`. `self`: the card they come from; `chosen`: its own permanent already picked as the target. */
  private async run(calls: EffectCall[], times = 1, self?: CardId, chosen?: CardInstance) {
    for (const one of calls) {
      if (!this.d.live()) return;
      const n = 'count' in one.input ? 'count' : 'amount';
      const call = times > 1 && n in one.input ? { ...one, input: { ...one.input, [n]: times * Number(one.input[n]) } } : one;
      const { ctx } = this.d;
      const count = Number(call.input.count);
      if (call.name === 'mill') {
        ctx.act({ type: 'mill', n: Math.min(count, this.s.players[this.me].zones.library.length) });
      } else if (call.name === 'discard') {
        const hand = discards(this.s, this.me, self);
        // "at random": not the ones it can best do without
        const at = call.input.random ? this.s.seq % Math.max(1, hand.length) : 0;
        const cards = [...hand.slice(at), ...hand.slice(0, at)].slice(0, count).map((c) => c.id);
        if (cards.length) ctx.act({ type: 'move', cards, to: { zone: 'graveyard' } });
      } else if (call.name === 'sacrifice' || call.name === 'bounce') {
        const cards = giveUp(this.s, this.me, call.on!, self).slice(0, count).map((c) => c.id);
        if (call.name === 'sacrifice') this.toGraveyard(cards);
        else if (cards.length) ctx.act({ type: 'move', cards, to: { zone: 'hand' } });
      } else if (call.name === 'draw' && !(self && this.s.cards[self])) {
        // a token that's gone: the draw tool wants to see the card that says so
        ctx.act({ type: 'draw', n: Math.min(10, count) });
      } else if (call.input.card === ANY_OF_MINE) {
        // counters on a creature of its choice: the biggest, or all of them when the card says so
        const fits = (c: CardInstance) => (call.on ? !(call.on.other && c.id === self) && call.on.test(thingOf(this.s, c, this.me)) : isCreature(this.s.defs[c.defId], c));
        const mine = controlledBy(this.s, this.me).filter(fits).sort((a, b) => threat(this.s, b) - threat(this.s, a));
        if (String(call.input.kind).startsWith('-')) mine.reverse();
        for (const c of call.each ? mine : chosen ? [chosen] : mine.slice(0, 1)) await this.tool(call.name, { ...call.input, card: this.h(c.id) });
      } else await this.tool(call.name, call.input);
    }
  }

  /** "Murder on Bram's Bear: destroy target creature. Bram, please do that." Names everything it picked, whoever's it is. */
  private announce(name: string, line: string, ts: Target[]) {
    const who = (t: Target) => ('player' in t ? t.player : t.card.controller);
    const p = (id: PlayerId) => this.s.players[id]?.name ?? 'someone';
    for (const t of ts) if ('card' in t && who(t) !== this.me) this.aimed.add(t.card.id);
    const on = ts.map((t) => ('player' in t ? p(t.player) : `${who(t) === this.me ? 'my' : `${p(who(t))}'s`} ${nameOf(this.s, t.card)}`));
    const others = [...new Set(ts.map(who))].filter((id) => id !== this.me).map(p);
    this.say(`${name} on ${on.join(' and ')}: ${whole(effectOnly(line))}${others.length ? ` ${others.join(' and ')}, please do that.` : ''}`);
  }

  /** Text the code can't read: a short tool run about this one card, with only the tools that could matter. */
  private async hardCard(name: string, line: string, id: CardId) {
    const { ctx } = this.d;
    const show = (cs: CardInstance[]) => cs.map((c) => `${this.h(c.id)} ${nameOf(this.s, c)}`).join('; ') || 'none';
    const hand = this.s.players[this.me].zones.hand.map((x) => this.s.cards[x]);
    const messages: ChatMsg[] = [
      {
        role: 'user',
        text: `You just used ${this.h(id)} ${name}. Its text: "${line}"\n\nYour board: ${show(controlledBy(this.s, this.me).filter((c) => !isLand(this.s.defs[c.defId])))}\nYour hand: ${show(hand)}\n\nDo only what that text says, using the tools. Mana is already paid. If its condition isn't met or no tool fits, call done.`,
      },
    ];
    let did = 0;
    for (let i = 0; i < HARD_CARD_STEPS && this.d.live(); i++) {
      const res = await this.d.complete(
        `You are ${this.name}, playing Magic: The Gathering. Carry out one card's text with the tools, then call done. Name cards by their handles, like B4.`,
        messages,
        TOOLS.filter((t) => HARD_CARD_TOOLS.includes(t.name)),
        { maxTokens: 200, temperature: 0 },
      );
      const call = res?.toolCalls[0];
      if (!res || !call || call.name === 'done' || !HARD_CARD_TOOLS.includes(call.name)) break;
      // the same call twice is a small model going in circles
      if (messages.some((m) => m.role === 'assistant' && m.toolCalls.some((c) => c.name === call.name && JSON.stringify(c.input) === JSON.stringify(call.input)))) break;
      const out = await this.tool(call.name, call.input);
      if (!/^(Refused|No |There is no|Unknown|You can't|Give|Use )/.test(out)) did++;
      messages.push({ role: 'assistant', text: res.text, toolCalls: [call] }, { role: 'tool', results: [{ id: call.id, content: out.split('\n')[0] }] });
    }
    ctx.finished.done = false;
    // be open about it, so the table can put it right
    if (!did) this.say(`${name}: "${whole(line)}" I didn't do anything for this. If I should have, the host can right-click my cards to put it right.`);
  }

  private async planeswalkers() {
    for (const pw of controlledBy(this.s, this.me)) {
      if (!this.d.live() || this.d.ctx.turn.activated.has(pw.id)) continue;
      const uses = loyaltyAbilities(this.s, pw);
      if (!uses.length) continue;
      this.use(pw, pw.id);
      const u = uses[await this.choose(`Which ability of ${nameOf(this.s, pw)} do you use?`, uses.slice(0, 4).map((x) => `${x.loyalty! >= 0 ? '+' : ''}${x.loyalty}: ${oneLine(x.text)}`))];
      if (u.loyalty) await this.tool('add_counter', { card: this.h(pw.id), kind: 'loyalty', amount: u.loyalty });
      await this.resolve(pw.id, u.text);
      // out of loyalty: it dies
      if (this.s.cards[pw.id]?.zone === 'battlefield' && !this.s.cards[pw.id].counters.loyalty) this.d.ctx.act({ type: 'move', cards: [pw.id], to: { zone: 'graveyard' } });
    }
  }

  // ---- combat ----

  private async attack() {
    const { ctx } = this.d;
    if (!this.d.live() || ctx.turn.attacked || this.s.turn.step === 'main2' || this.s.turn.step === 'end') return;
    const choices = attackChoices(this.s, this.me, ctx.turn).slice(0, 3);
    if (!choices.length) return;
    const label = (x: (typeof choices)[number]) => {
      const p = this.s.players[x.target];
      const power = x.attackers.reduce((n, c) => n + ptNums(this.s, c).p, 0);
      const blockers = creaturesOf(this.s, x.target).filter((c) => !c.tapped).length;
      return `${p.name}: life ${p.life}, ${blockers} possible blocker${blockers === 1 ? '' : 's'}; you attack for ${power}`;
    };
    const pick = choices[choices[0].lethal ? 0 : await this.choose('Who do you attack?', choices.map(label))];
    if (this.s.turn.step === 'main1') ctx.act({ type: 'nextStep' });
    // someone may have dealt with one of them in the meantime
    const ready = pick.attackers.filter((c) => this.s.cards[c.id]?.zone === 'battlefield' && this.s.cards[c.id].controller === this.me && canAttack(this.s, this.s.cards[c.id], ctx.turn));
    if (!ready.length) return;
    await this.tool('attack', { attackers: ready.map((c) => this.h(c.id)), player: `P${this.s.order.indexOf(pick.target) + 1}` });
    const a = ctx.turn.pendingAttack;
    ctx.turn.pendingAttack = null;
    if (!a) return;
    for (const t of attackTriggers(this.s, this.me, a.attackers.map((x) => x.id))) {
      const c = this.s.cards[t.card];
      if (!this.d.live() || c?.zone !== 'battlefield') continue;
      this.use(c, `${t.card}:${t.effect}`);
      await this.resolve(t.card, t.effect);
    }
    await this.d.combat(a);
    this.casualties(a);
  }

  /** Attackers the defender said died: only the bot may move them. */
  private casualties(a: PendingAttack) {
    const alive = a.attackers.filter((x) => this.s.cards[x.id]?.zone === 'battlefield');
    for (const e of responses(this.s, a, this.me)) {
      const fates = e.kind === 'chat' ? cardFates(e.text, alive) : [];
      if (fates.length && this.d.heed(e.seq)) this.applyFates(fates);
    }
  }

  /** Someone attacks the bot: choose blocks, leave time for tricks, then settle its own side of the damage. */
  async block(a: IncomingAttack) {
    const { ctx } = this.d;
    const attacking = () => a.cards.map((id) => this.s.cards[id]).filter((c) => c?.zone === 'battlefield' && c.controller === a.attacker);
    if (!attacking().length || calledOff(this.s, a)) return;
    await this.d.pace();
    const plans = blockPlans(this.s, this.me, attacking(), ctx.turn.blocked);
    const from = this.s.players[a.attacker].name;
    const i = await this.choose(`${from} attacks you with ${attacking().map((c) => describe(this.s, c)).join(', ')}. How do you block?`, plans.map((p) => this.planLabel(p)));
    if (calledOff(this.s, a)) return;
    const { blocks, outcome } = plans[i];
    const lines = blocks.map((b) => `${nameOf(this.s, this.s.cards[b.attacker])} with ${b.blockers.map((id) => nameOf(this.s, this.s.cards[id])).join(' and ')}`);
    const hurt = totalDamage(outcome);
    this.say(`🛡️ ${lines.length ? `I block ${lines.join(', and ')}.` : 'No blocks.'} ${hurt ? `That's ${hurt} damage to me.` : 'No damage gets through.'} Tricks? Say "wait".`);
    blocks.forEach((b) => b.blockers.forEach((id) => ctx.turn.blocked.add(id)));
    await this.d.tricks(a);
    if (calledOff(this.s, a)) return this.say('Attack taken back, so nothing happens.');
    this.settle(a, attacking(), blocks);
    await this.triggers();
  }

  /** "Wall 0/5 blocks Bear 2/2; you take 3, you lose nothing, they lose Bear" */
  private planLabel(p: BlockPlan): string {
    const name = (id: CardId) => nameOf(this.s, this.s.cards[id]);
    const pt = (id: CardId) => `${name(id)} ${ptNums(this.s, this.s.cards[id]).p}/${ptNums(this.s, this.s.cards[id]).t}`;
    const list = (ids: CardId[]) => ids.map(name).join(', ') || 'nothing';
    const who = p.blocks.map((b) => `${b.blockers.map(pt).join(' and ')} blocks ${pt(b.attacker)}`).join(', ') || 'No blocks';
    return `${who}; you take ${totalDamage(p.outcome)}, you lose ${list(p.outcome.mine)}, they lose ${list(p.outcome.theirs)}`;
  }

  /** Apply the bot's half (its life and creatures) with the board as it is now, and say what the attacker should do. */
  private settle(a: IncomingAttack, attackers: CardInstance[], planned: Block[]) {
    const { ctx } = this.d;
    // a blocker removed in the meantime still blocked
    const blocks = planned.map((b) => ({ ...b, blockers: b.blockers.filter((id) => this.s.cards[id]?.zone === 'battlefield' && this.s.cards[id].controller === this.me) }));
    const o = fight(this.s, attackers, blocks);
    const lost = o.mine.map((id) => nameOf(this.s, this.s.cards[id]));
    const dead = o.theirs.map((id) => `Your ${nameOf(this.s, this.s.cards[id])} dies.`);
    const from = this.s.players[a.attacker].name;
    ctx.begin?.(`its side of ${from}'s attack`);
    const said = [
      totalDamage(o) ? `I take ${totalDamage(o)}.` : '',
      lost.length ? `I lose ${lost.join(', ')}.` : '',
      dead.length || o.theirGain ? `${from}: ${[...dead, o.theirGain ? `You gain ${o.theirGain} (lifelink).` : ''].filter(Boolean).join(' ')}` : '',
    ].filter(Boolean);
    this.say(said.join(' ') || 'Nothing dies.');
    this.toGraveyard(o.mine);
    if (o.gain) ctx.act({ type: 'life', player: this.me, delta: o.gain });
    for (const [source, n] of Object.entries(o.cmd)) ctx.act({ type: 'cmdDamage', player: this.me, source, delta: n });
    if (o.damage) ctx.act({ type: 'life', player: this.me, delta: -o.damage });
  }

  /** Its creatures die; its commander goes back to the command zone instead. */
  private toGraveyard(ids: CardId[]) {
    const lead = ids.filter((id) => isCommander(this.s, this.s.cards[id]));
    const rest = ids.filter((id) => !lead.includes(id));
    if (rest.length) this.d.ctx.act({ type: 'move', cards: rest, to: { zone: 'graveyard' } });
    if (lead.length) this.d.ctx.act({ type: 'move', cards: lead, to: { zone: 'command' } });
  }

  private applyFates(fates: ReturnType<typeof cardFates>): string[] {
    const done: string[] = [];
    if (fates.length) this.d.ctx.begin?.(`moving ${fates.map((f) => f.name.replace(/ \([^)]*\)$/, '')).join(', ')}`);
    for (const f of fates) {
      if (this.s.cards[f.id]?.zone !== 'battlefield') continue;
      const to = f.to !== 'hand' && isCommander(this.s, this.s.cards[f.id]) ? 'command' : f.to;
      const where = { hand: 'my hand', exile: 'exile', graveyard: 'my graveyard', command: 'the command zone' }[to];
      if (!this.d.ctx.act({ type: 'move', cards: [f.id], to: { zone: to } })) done.push(`${f.name.replace(/ \([^)]*\)$/, '')} to ${where}`);
    }
    if (done.length) this.d.trace(`moved ${done.join(', ')}`);
    return done;
  }

  // ---- other players' turns, and chat ----

  /** Respond with something instant-speed, if there's anything worth doing. Usually needs no model at all. */
  async react() {
    const { ctx } = this.d;
    for (const c of instantOnly(this.s, castable(this.s, this.me, ctx.turn, ['removal', 'modal']))) {
      if (!this.d.live()) return;
      if (castable(this.s, this.me, ctx.turn, ['removal', 'modal']).some((x) => x.id === c.id)) await this.interact(c);
    }
    // the mana would go to waste: end of turn is when to cast these
    if (this.s.turn.step !== 'end') return;
    const line = spellLines(this.s, this.me, ctx.turn)[0];
    for (const c of line?.cards ?? []) if (this.d.live()) await this.cast(c);
  }

  /** Someone spoke to it: do what the table says happened to its cards, or just answer. A spectator (`watching`) only gets an answer. */
  async chat(from: string, text: string, seq: number, watching = false) {
    // attackers first: "your Bear dies" in a fight is the one that's fighting
    const mine = controlledBy(this.s, this.me).sort((a, b) => Number(b.tapped) - Number(a.tapped)).map((c) => ({ id: c.id, name: nameOf(this.s, c) }));
    // "I sacrifice Goblin" is about their own, unless they say the bot's name or "your"
    const fates = !watching && (mentions(text, this.name) || /\byours?\b/i.test(text)) ? cardFates(text, mine) : [];
    if (fates.length) {
      const done = this.d.heed(seq) ? this.applyFates(fates) : [];
      if (done.length) this.say(`OK: ${done.join(', ')}.`);
      return;
    }
    const known = plainAnswer(this.s, this.me, text, watching);
    if (known) return this.say(known);
    const res = await this.d.complete(
      `You are ${this.name}, an AI player with the manner of a cheerful, slightly boastful tavern regular. ${watching ? `You are in a game of Magic: The Gathering. ${from} isn't playing. They're a friend who has pulled up a chair to watch, and they're talking to you.` : `You are playing Magic: The Gathering against ${from}, and ${from} is talking to you.`}
Reply to what ${from} just said in your own words, like a friend across the table: answer the question if there is one, tease back if you're teased. Keep small talk to a sentence or two, but when ${from} asks for a story or an explanation, take all the room it needs and finish it. Plain text only, no lists. Say "I" and "my" for your side${watching ? '' : ` and "you" for ${from}'s`}. If you mention a card or a number, it must be one of these facts:

${scene(this.s, this.me)}`,
      conversation(this.s, this.me, { seq, from, text }),
      [],
      { maxTokens: REPLY_TOKENS, temperature: 0.6 },
    );
    const reply = spoken(res?.text ?? '', this.name, [from, ...this.s.order.map((id) => this.s.players[id].name)], res?.stop === 'max');
    this.say(this.givesAway(reply) || !reply ? smallTalk(from, text, seq) : reply);
  }

  /** Does this name a card that only the bot can see? */
  private givesAway(text: string): boolean {
    const low = text.toLowerCase();
    const seen = new Set(Object.values(this.s.cards).filter((c) => c.zone !== 'hand' && c.zone !== 'library' && !c.faceDown).map((c) => c.defId));
    return this.s.players[this.me].zones.hand.some((id) => {
      const def = this.s.defs[this.s.cards[id]?.defId];
      return !!def && !seen.has(def.id) && !/^Basic Land/.test(def.typeLine) && def.faces.some((f) => f.name.length > 3 && low.includes(f.name.toLowerCase()));
    });
  }

  // ---- spells and abilities pointed at it ----

  /**
   * Someone cast a spell on it or its permanents, or pointed an ability at
   * them. It does its own side, as everyone does at this table, and says what it
   * did. Returns what it has to ask the caster first, if anything.
   */
  async struck(a: Aimed, answers: Answers = {}): Promise<Question | null> {
    const { ctx } = this.d;
    // a moment to see it, and for the caster to undo it
    await this.d.pace();
    await this.d.pace();
    const card = this.s.cards[a.card];
    const def = card && this.s.defs[card.defId];
    if (!def || card.faceDown || !this.d.live()) return null;
    const name = (card.zone !== 'battlefield' && spellFace(def)?.name) || nameOf(this.s, card);
    const targets = a.cards.map((id) => this.s.cards[id]).filter((c) => c?.zone === 'battlefield' && c.controller === this.me);
    const shots = [...(a.players.includes(this.me) ? [undefined] : []), ...targets];
    if (!shots.length) return null;
    const read = shots.map((c) => ({ c, r: incoming(this.s, def, card, { caster: a.from, me: this.me, card: c }, answers) }));

    const from = this.s.players[a.from]?.name ?? 'you';
    const ask = read.find((x) => x.r.ask)?.r.ask;
    if (ask) {
      const q = { aim: a, answers, turn: this.s.turn.number };
      if (ask.kind === 'number') {
        this.say(`${name}, ${from}? ${ask.what} Tell me the number.`);
        return { ...q, kind: 'number' };
      }
      this.say(`${name}, ${from}: which one? ${ask.options.map((o, i) => `(${i + 1}) ${whole(o)}`).join(' ')}`);
      return { ...q, kind: 'mode', options: ask.options };
    }

    ctx.begin?.(`its answer to ${name}`);
    const said: string[] = [];
    let q: Question | null = null;
    for (const { c, r } of read) {
      if (r.needsCard) {
        said.push(`Which of my cards is that for? Right-click ${name} in your graveyard and pick "Aim at…".`);
        continue;
      }
      const guard = c && ['Hexproof', 'Shroud'].find((k) => hasKeyword(this.s.defs[c.defId], c, k));
      if (c && guard) {
        said.push(`My ${nameOf(this.s, c)} has ${guard.toLowerCase()}, so that can't target it. If it can after all, tell me what happens to it.`);
        continue;
      }
      const label = c && nameOf(this.s, c);
      for (const b of r.blows) {
        if (b.kind === 'pick') {
          const hand = this.s.players[this.me].zones.hand.filter((id) => this.s.defs[this.s.cards[id].defId] && (!b.filter || b.filter.test(thingOf(this.s, this.s.cards[id], this.me))));
          ctx.act({ type: 'revealHand' });
          if (!hand.length) said.push('There is nothing in my hand for you to take.');
          else {
            const cards = hand.map((id) => ({ id, name: nameOf(this.s, this.s.cards[id]) }));
            said.push(`Which one? ${[...new Set(cards.map((x) => x.name))].join(', ')}.`);
            q = { aim: a, answers, turn: this.s.turn.number, kind: 'card', cards, exile: b.exile };
          }
        } else {
          const out = await this.suffer(b, a.card);
          if (out) said.push(out);
        }
      }
      // "…4 damage instead" doesn't matter to a creature that's gone
      const gone = c && this.s.cards[c.id]?.zone !== 'battlefield';
      const unsure: Reading['unsure'] = r.unsure.filter((x) => !(gone && /\binstead\b/i.test(x)));
      if (unsure.length) said.push(`I can't work this out myself: "${whole(unsure.join(' '))}" If it does something to me, tell me, like "your ${label ?? 'Bear'} dies".`);
    }
    this.say(`${name}: ${said.join(' ') || 'nothing changes for me.'}`);
    return q;
  }

  /** The caster picked a card from its hand. */
  async handOver(q: Extract<Question, { kind: 'card' }>, id: CardId) {
    await this.d.pace();
    const c = this.s.cards[id];
    if (!this.d.live() || c?.zone !== 'hand' || c.owner !== this.me) return;
    this.d.ctx.begin?.('the card it had to give up');
    this.d.ctx.act({ type: 'move', cards: [id], to: { zone: q.exile ? 'exile' : 'graveyard' } });
    this.say(`There goes ${nameOf(this.s, this.s.cards[id])}.`);
  }

  /** Carry out one thing a spell does to it, and put it in words. */
  private async suffer(b: Blow, source: CardId): Promise<string> {
    const { ctx } = this.d;
    const c = 'card' in b ? this.s.cards[b.card] : undefined;
    if ('card' in b && (c?.zone !== 'battlefield' || c.controller !== this.me)) return '';
    const name = c ? `my ${nameOf(this.s, c)}` : '';
    const Name = name.replace(/^my/, 'My');
    const def = c && this.s.defs[c.defId];
    const move = (to: 'exile' | 'hand') => ctx.act({ type: 'move', cards: [c!.id], to: { zone: to === 'exile' && isCommander(this.s, c!) ? 'command' : to } });
    const hurt = c ? (ctx.turn.hurt.get(c.id) ?? { damage: 0, less: 0 }) : { damage: 0, less: 0 };
    const shield = () => {
      if (!c?.counters.shield) return false;
      ctx.act({ type: 'counter', cards: [c.id], kind: 'shield', delta: -1 });
      return true;
    };
    const destroy = (exile = false): string => {
      if (hasKeyword(def, c!, 'Indestructible')) return `${Name} is indestructible.`;
      if (exile) move('exile');
      else this.toGraveyard([c!.id]);
      return exile ? `${Name} is exiled.` : `${Name} dies.`;
    };

    switch (b.kind) {
      case 'destroy':
        return !hasKeyword(def, c!, 'Indestructible') && shield() ? `${Name} loses a shield counter instead.` : destroy().replace('dies', isCreature(def, c) || c!.faceDown ? 'dies' : 'is destroyed');
      case 'bury':
        this.toGraveyard([c!.id]);
        return `${Name} goes to the graveyard.`;
      case 'exile':
        move('exile');
        return `${Name} is exiled.`;
      case 'hand':
        move('hand');
        return c!.isToken ? `${Name} is gone.` : `${Name} goes back to ${c!.owner === this.me ? 'my' : `${this.s.players[c!.owner].name}'s`} hand.`;
      case 'blink':
        await this.blink(c!);
        return `${Name} is exiled and comes back.`;
      case 'give': {
        const to = this.s.cards[source]?.owner;
        if (!to) return '';
        ctx.act({ type: 'move', cards: [c!.id], to: { zone: 'battlefield', controller: to } });
        return `${this.s.players[to].name}, ${name} is yours. Hand it back if it's only for the turn.`;
      }
      case 'library':
      case 'shuffle': {
        const home = c!.owner === this.me;
        const lead = isCommander(this.s, c!);
        ctx.act({ type: 'move', cards: [c!.id], to: lead ? { zone: 'command' } : { zone: 'library', index: b.kind === 'library' ? b.index : 'top' } });
        if (b.kind === 'shuffle' && home && !lead) ctx.act({ type: 'shuffle' });
        return lead ? `${Name} goes to the command zone.` : `${Name} goes into ${home ? 'my' : "its owner's"} library.`;
      }
      case 'damage': {
        if (def && !c!.faceDown && /\bPlaneswalker\b/.test(frontFace(def, c!.transformed).typeLine)) {
          const left = Math.max(0, (c!.counters.loyalty ?? 0) - b.n);
          ctx.act({ type: 'counter', cards: [c!.id], kind: 'loyalty', delta: -Math.min(b.n, c!.counters.loyalty ?? 0) });
          if (left) return `${Name} is down to ${left} loyalty.`;
          this.toGraveyard([c!.id]);
          return `${Name} is out of loyalty.`;
        }
        if (!isCreature(def, c) && !c!.faceDown) return '';
        if (shield()) return `${Name} loses a shield counter instead.`;
        const now = { ...hurt, damage: hurt.damage + b.n };
        ctx.turn.hurt.set(c!.id, now);
        const left = ptNums(this.s, c!).t - now.less - now.damage;
        return left <= 0 ? destroy(b.exile) : `${Name} takes ${b.n} and survives with ${left} toughness left.`;
      }
      case 'shrink': {
        if (!isCreature(def, c) && !c!.faceDown) return '';
        const now = { ...hurt, less: hurt.less + b.n };
        ctx.turn.hurt.set(c!.id, now);
        const left = ptNums(this.s, c!).t - now.less;
        if (left > 0 && left - now.damage > 0) return `${Name} is down to ${left} toughness this turn.`;
        if (left > 0) return destroy();
        this.toGraveyard([c!.id]);
        return `${Name} dies.`;
      }
      case 'counter': {
        ctx.act({ type: 'counter', cards: [c!.id], kind: b.counter, delta: b.n });
        const now = this.s.cards[c!.id];
        if (now && isCreature(def, now) && ptNums(this.s, now).t - hurt.less - hurt.damage <= 0) {
          this.toGraveyard([c!.id]);
          return `${Name} dies.`;
        }
        return `${Name} gets ${b.n > 1 ? `${b.n} ` : 'a '}${b.counter} counter${b.n > 1 ? 's' : ''}.`;
      }
      case 'mark':
        for (const mark of b.marks) ctx.act({ type: 'ability', cards: [c!.id], ability: mark, on: true });
        return `${Name} can't ${b.marks.map((m) => m.replace(/^Can't /, '')).join(' or ')}. I marked it, so take the marks off if your Aura goes.`;
      case 'tap':
        if (c!.tapped === b.tapped) return `${Name} is ${b.tapped ? 'tapped' : 'untapped'} already.`;
        ctx.act({ type: 'tap', cards: [c!.id], tapped: b.tapped });
        return `${Name} is ${b.tapped ? 'tapped' : 'untapped'}.`;
      case 'life':
        if (!b.n) return '';
        ctx.act({ type: 'life', player: this.me, delta: b.n });
        return `${b.n < 0 ? `I take ${-b.n}` : `I gain ${b.n}`}, that's ${this.s.players[this.me].life} life.`;
      case 'graveyard': {
        const cards = this.s.players[this.me].zones.graveyard.slice(-300);
        if (cards.length) ctx.act({ type: 'move', cards, to: { zone: 'exile' } });
        return cards.length ? 'My graveyard is exiled.' : 'My graveyard is empty anyway.';
      }
      case 'counterspell':
        return this.countered(b.pay);
      case 'do':
        return this.ownShare(b.calls, source);
      default:
        return '';
    }
  }

  /** The last spell it cast is countered. Spells resolve at once here, so a permanent is taken off the table again. */
  private countered(pay: number): string {
    const { ctx } = this.d;
    const id = ctx.turn.cast;
    const c = id ? this.s.cards[id] : undefined;
    if (!c) return "I haven't cast anything this turn.";
    const name = nameOf(this.s, c);
    ctx.turn.cast = null;
    if (pay) {
      const cost = { generic: pay, pips: [] };
      const sources = usable(manaSources(this.s, this.me, ctx.turn.entered));
      const tap = payWith(cost, sources);
      if (tap && !tapFor(ctx, tap, spentWith(sources, tap), painWith(cost, sources, tap))) return `I pay {${pay}}, so ${name} stays.`;
    }
    if (c.zone !== 'battlefield') return `${name} has done its work already. The host can take it back with ↶ at the top.`;
    this.toGraveyard([c.id]);
    return `${name} is countered.`;
  }

  /** Draws, discards, sacrifices and so on that a spell asks of it, in words from what changed. */
  private async ownShare(calls: EffectCall[], source: CardId): Promise<string> {
    const at = () => {
      const p = this.s.players[this.me];
      return { life: p.life, hand: new Set(p.zones.hand), library: p.zones.library.length, board: controlledBy(this.s, this.me) };
    };
    const before = at();
    // its name goes with a search or a draw
    await this.run(calls.map((x) => ('because' in x.input ? { ...x, input: { ...x.input, because: this.h(source) } } : x)));
    const after = at();
    const names = (cs: (CardInstance | undefined)[]) => cs.flatMap((c) => (c ? [nameOf(this.s, c)] : [])).join(', ');
    const lost = before.board.filter((c) => !after.board.some((x) => x.id === c.id));
    const threw = [...before.hand].filter((id) => !after.hand.has(id));
    const drew = [...after.hand].filter((id) => !before.hand.has(id)).length;
    const made = after.board.filter((c) => !before.board.some((x) => x.id === c.id));
    const has = (n: string) => calls.some((x) => x.name === n);
    const out = [
      lost.length ? `I give up ${names(lost)}.` : has('sacrifice') ? 'I have nothing to sacrifice.' : '',
      threw.length ? `I discard ${names(threw.map((id) => this.s.cards[id]))}.` : has('discard') ? 'I have nothing to discard.' : '',
      drew ? `I draw ${drew}.` : '',
      has('mill') && after.library < before.library ? `I mill ${before.library - after.library}.` : '',
      made.length ? `I get ${names(made)}.` : '',
      after.life !== before.life ? `${after.life < before.life ? `I lose ${before.life - after.life}` : `I gain ${after.life - before.life}`}, that's ${after.life} life.` : '',
    ];
    return out.filter(Boolean).join(' ');
  }
}

/** The modes of a "choose one" spell worth casting it for right now, best first. */
function spellChoices(s: GameState, me: PlayerId, def: CardDef): GoodMode[] {
  const good = goodModes(s, me, spellModes(def)?.modes ?? []);
  return s.turn.active === me || s.turn.step === 'end' ? good : good.filter((m) => m.target);
}

/** Would `react` have anything to do? Checked before queueing, so most steps on others' turns cost nothing. */
export function hasResponse(s: GameState, me: PlayerId, turn: ToolCtx['turn']): boolean {
  if (instantOnly(s, castable(s, me, turn, ['removal'])).some((c) => targetsFor(s, me, frontFace(s.defs[c.defId]).oracleText ?? '').length)) return true;
  if (instantOnly(s, castable(s, me, turn, ['modal'])).some((c) => spellChoices(s, me, s.defs[c.defId]).length)) return true;
  return s.turn.step === 'end' && spellLines(s, me, turn).length > 0;
}
