// Guided play, for models on the host's computer: code makes the standard
// plays (autopilot.ts) and the model is asked only the open questions, each a
// short multiple-choice prompt with a few reasonable options, best first. No
// answer (server down, too slow, nonsense) means option 1, so the AI player
// always finishes its turn.
//
// Every move still goes through runTool, so the same checks apply as for a
// model that plays the turn itself.

import type { CardDef, CardId, CardInstance, GameState, PlayerId } from '../game/types';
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
import { isCommander } from '../game/keywords';
import { blockPlans, fight, totalDamage, type Block, type BlockPlan } from './blocks';
import { cardFates, responses } from './combat';
import { ANY_OF_MINE, bySelf, callsFor, conditionOf, extraCost, forEach, modesOf, optionOf, ownHalf, playText, recursion, spellModes, turnTriggerLines, type EffectCall, type Modes } from './effects';
import { thingOf } from './filter';
import { costNow } from './mana';
import { isCreature, ptNums, type PendingAttack } from './options';
import type { AskOptions, ChatMsg, Completion } from './providers';
import { arrive, runTool, tapFor, TOOLS, type ToolCall, type ToolCtx, type ToolDef } from './tools';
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
export const calledOff = (s: GameState, a: IncomingAttack) => a.seq !== undefined && s.log.some((e) => e.undoes === a.seq);

/** The model gets at most this many tool calls to work out one unusual card. */
const HARD_CARD_STEPS = 3;
/** Triggers carried out in a row; the driver comes back for the rest. */
const TRIGGERS_AT_ONCE = 20;
/** How often one ability may trigger in a turn, so two cards that set each other off come to an end. */
const SAME_TRIGGER = 10;
const HARD_CARD_TOOLS = ['draw', 'create_token', 'add_counter', 'change_life', 'search_library', 'move_card', 'done'];

const nameOf = (s: GameState, c: CardInstance) => (s.defs[c.defId] && !c.faceDown ? frontFace(s.defs[c.defId], c.transformed).name : 'a face-down card');
const oneLine = (t: string, n = 160) => t.replace(/\s*\n\s*/g, ' / ').slice(0, n);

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
    this.d.ctx.act({ type: 'chat', text: text.slice(0, 480) });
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
    this.say(`${name}: I choose "${modes.map((m) => oneLine(m.text, 120)).join('" and "')}"`);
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
      if (rest) this.say(`${name}: ${oneLine(rest)}`);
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
    if (mine && /\bcreate a (?:tapped )?token that's a copy of target\b/i.test(line) && this.s.cards[mine.id]?.zone === 'battlefield') this.d.ctx.act({ type: 'cloneCard', card: mine.id });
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
    ctx.turn.entered.add(c.id);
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
    this.d.ctx.turn.entered.add(c.id);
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
    this.say(`${name} on ${on.join(' and ')}: ${oneLine(effectOnly(line), 180)}${others.length ? ` ${others.join(' and ')}, please do that.` : ''}`);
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
    if (!did) this.say(`${name}: "${oneLine(line, 200)}" I didn't do anything for this. If I should have, the host can right-click my cards to put it right.`);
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
    await this.tool('attack', { attackers: pick.attackers.map((c) => this.h(c.id)), player: `P${this.s.order.indexOf(pick.target) + 1}` });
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
    for (const e of responses(this.s, a, this.me)) if (e.kind === 'chat') this.applyFates(cardFates(e.text, alive));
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

  /** Someone spoke to it: do what the table says happened to its cards, or just answer. */
  async chat(from: string, text: string) {
    const mine = controlledBy(this.s, this.me).map((c) => ({ id: c.id, name: nameOf(this.s, c) }));
    const done = this.applyFates(cardFates(text, mine));
    if (done.length) return this.say(`OK: ${done.join(', ')}.`);
    const res = await this.d.complete(
      `You are ${this.name}, a friendly player in a casual game of Magic: The Gathering at a tavern. Answer the other player with one short, good-humoured sentence. Don't talk about the cards in your hand.`,
      [{ role: 'user', text: `${situation(this.s, this.me)}\nIt is ${this.s.turn.active === this.me ? 'your' : `${this.s.players[this.s.turn.active ?? '']?.name ?? 'nobody'}'s`} turn.\n\n${from} says to you: "${text.slice(0, 300)}"\nYour reply:` }],
      [],
      { maxTokens: 80, temperature: 0.8 },
    );
    const reply = (res?.text ?? '').split('\n')[0].replace(/^["“]|["”]$/g, '').trim();
    if (reply) this.say(reply);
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
