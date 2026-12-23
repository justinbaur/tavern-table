// Guided play, for models on the host's computer: code makes the standard
// plays (autopilot.ts) and the model is asked only the open questions, each a
// short multiple-choice prompt with a few reasonable options, best first. No
// answer (server down, too slow, nonsense) means option 1, so the AI player
// always finishes its turn.
//
// Every move still goes through runTool, so the same checks apply as for a
// model that plays the turn itself.

import type { CardId, CardInstance, GameState, PlayerId } from '../game/types';
import {
  attackChoices,
  castable,
  closeLines,
  controlledBy,
  creaturesOf,
  instantOnly,
  loyaltyAbilities,
  opponentsOf,
  pickLand,
  powerOf,
  roleOf,
  spareAbilities,
  spellLines,
  targetsFor,
  threat,
  wantsTarget,
  wipeWorthIt,
  type SpellLine,
  type Target,
} from './autopilot';
import { hasKeyword, isCommander } from '../game/keywords';
import { blockPlans, fight, totalDamage, type Block, type BlockPlan } from './blocks';
import { cardFates, responses, type Fate } from './combat';
import { ANY_OF_MINE, callsFor, forEach, fullyCovered, playText, recursion, touchesOthers, turnTriggerLines } from './effects';
import { manaCostOf, parseCost } from './mana';
import { isCreature, ptNums, type PendingAttack } from './options';
import type { AskOptions, ChatMsg, Completion } from './providers';
import { runTool, TOOLS, type ToolCall, type ToolCtx, type ToolDef } from './tools';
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
    await this.main();
    await this.attack();
    // on to main 2: mana left over, and cards drawn on the way
    while (this.d.live() && (this.s.turn.step === 'main1' || this.s.turn.step === 'combat')) {
      if (this.d.ctx.act({ type: 'nextStep' })) break;
    }
    await this.main();
    for (const a of spareAbilities(this.s, this.me, this.d.ctx.turn)) {
      // an earlier one may have used the mana
      if (!this.d.live() || a.tap.some((id) => this.s.cards[id]?.tapped)) continue;
      const key = `${a.card.id}:${a.text}`;
      if (used.has(key)) continue;
      await this.d.pace();
      this.use(a.card, key);
      if (!this.d.ctx.act({ type: 'tap', cards: a.tap, tapped: true })) await this.resolve(a.card.id, a.text);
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
      const removal = castable(this.s, this.me, ctx.turn, ['removal', 'wipe']).find((c) => !tried.has(c.id));
      if (removal) {
        tried.add(removal.id);
        await this.interact(removal);
        continue;
      }
      const lines = spellLines(this.s, this.me, ctx.turn)
        .map((l) => ({ ...l, cards: l.cards.filter((c) => !tried.has(c.id)) }))
        .filter((l) => l.cards.length);
      if (!lines.length) break;
      const line = await this.pickLine(closeLines(lines));
      for (const [i, c] of line.cards.entries()) {
        if (!this.d.live()) return;
        tried.add(c.id);
        // pay for this one without using up the colours the next ones need
        ctx.turn.later = line.cards.slice(i + 1).flatMap((x) => parseCost(manaCostOf(this.s.defs[x.defId])).pips);
        await this.cast(c);
      }
      ctx.turn.later = [];
      // a land drawn or fetched on the way
      await this.land();
      await this.planeswalkers();
    }
  }

  private async land() {
    if (this.d.ctx.turn.landPlayed || !this.d.live()) return;
    const land = pickLand(this.s, this.me, this.d.ctx.turn);
    if (land) await this.tool('play_card', { card: this.h(land.id) });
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
      if (wipeWorthIt(this.s, this.me) && (await this.choose(`Cast ${what} now?`, ['Cast it', 'Hold it for later'])) === 0) await this.cast(c);
      return;
    }
    const targets = targetsFor(this.s, this.me, frontFace(def).oracleText ?? '');
    if (!targets.length) return; // nothing worth it: keep the card
    const i = await this.choose(`You can cast ${what}. On what?`, [...targets.map((t) => this.targetLabel(t)), 'Hold it for later']);
    if (i < targets.length) await this.cast(c, targets[i]);
  }

  private targetLabel(t: Target): string {
    if ('player' in t) return `${this.s.players[t.player].name} (this finishes them)`;
    return `${this.s.players[t.card.controller]?.name}'s ${describe(this.s, t.card)}`;
  }

  private async cast(c: CardInstance, target?: Target) {
    const def = this.s.defs[c.defId];
    const face = frontFace(def);
    const spell = /\b(Instant|Sorcery)\b/.test(face.typeLine);
    const out = await this.tool('play_card', { card: this.h(c.id) });
    const now = this.s.cards[c.id];
    if (now?.zone !== (spell ? 'graveyard' : 'battlefield')) return this.d.trace(`couldn't cast ${face.name}: ${out.split('\n')[0]}`);
    this.d.ctx.turn.owed.length = 0; // its text is carried out right here
    if (!spell && face.loyalty && /^\d+$/.test(face.loyalty)) this.d.ctx.act({ type: 'counter', cards: [c.id], kind: 'loyalty', delta: Number(face.loyalty) });
    if (/\bAura\b/.test(face.typeLine)) {
      const mine = creaturesOf(this.s, this.me).sort((a, b) => threat(this.s, b) - threat(this.s, a))[0];
      if (target) this.announce(face.name, face.oracleText ?? '', target);
      else if (mine) this.say(`${face.name} goes on my ${nameOf(this.s, mine)}.`);
      return;
    }
    for (const line of playText(def, now, spell)) await this.resolve(c.id, line, target);
  }

  // ---- card text ----

  /** Carry out one line of a card's text: in code when it's fully understood, by telling the table when it's theirs to do, otherwise by asking the model. */
  private async resolve(id: CardId, line: string, target?: Target) {
    if (!this.d.live()) return;
    const c = this.s.cards[id];
    const name = c ? nameOf(this.s, c) : 'My card';
    const calls = callsFor(line, this.h(id));
    if (calls.length && fullyCovered(line)) return this.run(calls, line);
    const each = forEach(line);
    if (each && calls.length === 1 && fullyCovered(each.rest)) {
      const type = new RegExp(`\\b${each.what}\\b`, 'i');
      const n = controlledBy(this.s, this.me).filter((x) => (!each.other || x.id !== id) && (each.what === 'permanent' || type.test(this.s.defs[x.defId]?.typeLine ?? ''))).length;
      const key = 'count' in calls[0].input ? 'count' : 'amount';
      if (n) await this.run([{ ...calls[0], input: { ...calls[0].input, [key]: n * Number(calls[0].input[key]) } }], each.rest);
      return;
    }
    const back = recursion(line);
    if (back) return this.regrow(name, line, id, back);
    if (wantsTarget(line) || target) {
      let t = target;
      if (!t) {
        // an ability that's happening anyway: take the best target there is, however small
        const all = targetsFor(this.s, this.me, line, 0);
        t = all[await this.choose(`${name}: "${oneLine(line)}" On what?`, all.map((x) => this.targetLabel(x)))];
      }
      if (t) this.announce(name, line, t);
      // "…and you gain 3 life": our own half of it
      if (!/\b(if|unless|instead|equal to)\b/i.test(line)) await this.run(calls.filter((x) => x.name === 'change_life' || x.name === 'draw'), line);
      return;
    }
    if (/\b(destroy|exile) all creatures\b/i.test(line)) {
      const to: Fate = /\bexile all/i.test(line) ? 'exile' : 'graveyard';
      this.say(`${name}: ${line} Everyone, please move yours.`);
      const mine = creaturesOf(this.s, this.me)
        .filter((x) => to === 'exile' || !hasKeyword(this.s.defs[x.defId], x, 'Indestructible'))
        .map((x) => x.id);
      if (to === 'graveyard') this.toGraveyard(mine);
      else if (mine.length) this.d.ctx.act({ type: 'move', cards: mine, to: { zone: to } });
      return;
    }
    if (touchesOthers(line)) {
      this.say(`${name}: ${effectOnly(line)}`);
      return;
    }
    await this.hardCard(name, line, id);
  }

  /** Bring back a card from its own graveyard. */
  private async regrow(name: string, line: string, id: CardId, back: { type: string; to: 'hand' | 'battlefield' }) {
    const words = back.type.split(/\s+or\s+/).filter((w) => w && w !== 'permanent');
    const picks = this.s.players[this.me].zones.graveyard
      .map((x) => this.s.cards[x])
      .filter((c) => {
        const type = this.s.defs[c.defId]?.typeLine ?? '';
        if (c.id === id || (back.type === 'permanent' && /\b(Instant|Sorcery)\b/.test(type))) return false;
        return !words.length || words.some((w) => w.split(' ').every((x) => new RegExp(`\\b${x}\\b`, 'i').test(type)));
      })
      .sort((a, b) => this.s.defs[b.defId].cmc - this.s.defs[a.defId].cmc)
      .slice(0, 3);
    if (!picks.length) return;
    const c = picks[await this.choose(`${name}: "${oneLine(line)}" Which card?`, picks.map((x) => describe(this.s, x)))];
    await this.d.pace();
    const to = back.to === 'hand' ? ({ zone: 'hand' } as const) : ({ zone: 'battlefield', controller: this.me } as const);
    if (!this.d.ctx.act({ type: 'move', cards: [c.id], to }) && back.to === 'battlefield') this.d.ctx.turn.entered.add(c.id);
  }

  private async run(calls: { name: string; input: ToolCall['input'] }[], line: string) {
    for (const call of calls) {
      if (call.input.card !== ANY_OF_MINE) {
        await this.tool(call.name, call.input);
        continue;
      }
      // counters on a creature of its choice: the biggest, or all of them when the card says so
      const mine = creaturesOf(this.s, this.me).sort((a, b) => threat(this.s, b) - threat(this.s, a));
      for (const c of /\beach creature you control\b/i.test(line) ? mine : mine.slice(0, 1)) await this.tool(call.name, { ...call.input, card: this.h(c.id) });
    }
  }

  private announce(name: string, line: string, t: Target) {
    const who = 'player' in t ? t.player : t.card.controller;
    const p = this.s.players[who]?.name ?? 'someone';
    this.say(`${name} on ${'player' in t ? p : `${p}'s ${nameOf(this.s, t.card)}`}: ${oneLine(effectOnly(line), 180)} ${p}, please do that.`);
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
    for (const c of instantOnly(this.s, castable(this.s, this.me, ctx.turn, ['removal']))) {
      if (!this.d.live()) return;
      if (castable(this.s, this.me, ctx.turn, ['removal']).some((x) => x.id === c.id)) await this.interact(c);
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

/** Would `react` have anything to do? Checked before queueing, so most steps on others' turns cost nothing. */
export function hasResponse(s: GameState, me: PlayerId, turn: ToolCtx['turn']): boolean {
  if (instantOnly(s, castable(s, me, turn, ['removal'])).some((c) => targetsFor(s, me, frontFace(s.defs[c.defId]).oracleText ?? '').length)) return true;
  return s.turn.step === 'end' && spellLines(s, me, turn).length > 0;
}
