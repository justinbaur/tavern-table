import { expect } from 'chai';
import { lineRoute } from '../src/bot/autopilot';
import type { Action } from '../src/game/actions';
import { createInitialState } from '../src/game/reducer';
import type { CardDef, Deck, GameState, PlayerId } from '../src/game/types';
import { cardReport, deckReport } from '../tools/ai/coverage';
import { expected, wanted } from '../tools/ai/facts';
import { rankGroups, rankPatterns, template } from '../tools/ai/patterns';
import { judge, madeUpToken, playGame, winRange, type Policy } from '../tools/ai/sim';
import { tryCard } from '../tools/ai/tryout';

const card = (name: string, typeLine: string, manaCost: string | undefined, oracleText = '', extra: Partial<CardDef> = {}): CardDef => ({
  id: name.replace(/\W/g, ''), name, layout: 'normal', typeLine, cmc: 2, colorIdentity: [], images: [], faces: [{ name, typeLine, manaCost, oracleText, power: '2', toughness: '2' }], ...extra,
});
const creature = (text: string) => cardReport(card('Test', 'Creature — Bear', '{1}{G}', text));
const sorcery = (text: string, cost = '{1}{G}') => cardReport(card('Test', 'Sorcery', cost, text));

describe('AI tools: the coverage report', () => {
  it('sorts lines by the route guided play takes', () => {
    expect(lineRoute('Draw two cards.')).to.equal('code');
    expect(lineRoute('You gain 1 life for each creature you control.')).to.equal('count');
    expect(lineRoute('Return target creature card from your graveyard to your hand.')).to.equal('regrow');
    expect(lineRoute('Destroy target creature.')).to.equal('target');
    expect(lineRoute('Destroy all creatures.')).to.equal('wipe');
    expect(lineRoute('Each opponent loses 2 life.')).to.equal('announce');
    expect(lineRoute('Scry 2.')).to.equal('skip');
    expect(lineRoute('Flashback {2}{U}')).to.equal('skip');
    expect(lineRoute('Draw two cards, then discard a card.')).to.equal('code');
    expect(lineRoute('You may sacrifice a creature. If you do, draw two cards.')).to.equal('option');
    expect(lineRoute('Take an extra turn after this one.')).to.equal('model');
    expect(lineRoute('Target player draws X cards, where X is the number of Elves they control.')).to.equal('model');
  });

  it('counts what the code does in full', () => {
    expect(creature('Flying, vigilance').how).to.equal('code');
    expect(creature('{T}: Add {G}.').how).to.equal('code');
    expect(creature('When this creature enters, draw a card.').how).to.equal('code');
    expect(creature('{2}, {T}: Draw a card.').how).to.equal('code');
    expect(creature("This creature can't be blocked.").how).to.equal('code');
    expect(sorcery('Destroy target creature.').how).to.equal('announces');
  });

  it('says why a card falls short', () => {
    const why = (r: ReturnType<typeof creature>) => [r.how, r.lines.find((l) => l.why)?.why];
    expect(why(creature('Whenever this creature blocks, draw a card.'))).to.deep.equal(['ignored', 'trigger: attacking or blocking']);
    expect(creature('Whenever this creature attacks, draw a card.').how).to.equal('code');
    expect(creature('Landfall — Whenever a land you control enters, you gain 1 life.').how).to.equal('code');
    expect(why(creature('Landfall — Whenever a land you control enters, this creature gets +2/+2 until end of turn.'))).to.deep.equal(['ignored', 'trigger: landfall']);
    expect(why(creature('Whenever equipped creature dies, draw a card.'))).to.deep.equal(['ignored', 'trigger: something dies']);
    expect(creature('Whenever another creature you control dies, draw a card.').how).to.equal('code');
    expect(creature('Afterlife 2').how).to.equal('code');
    expect(why(creature('Flying\nWard {2}'))).to.deep.equal(['ignored', 'keyword: ward']);
    expect(why(creature('Other creatures you control get +1/+1.'))).to.deep.equal(['static', 'always-on effect']);
    expect(why(creature('At the beginning of your end step, draw a card.'))).to.deep.equal(['wrong', 'done at the start of the turn, not in its step']);
    expect(creature('At the beginning of your upkeep, draw a card.').how).to.equal('code');
    expect(sorcery('Each opponent loses 2 life and you gain 2 life.').how).to.equal('announces');
    expect(why(sorcery('Each opponent loses X life. You gain life equal to the life lost this way.'))).to.deep.equal(['wrong', 'skips its own half of the effect']);
    expect(why(sorcery('Create X 1/1 white Soldier creature tokens.', '{X}{W}')).at(0)).to.equal('never');
  });

  it('judges a modal spell by the options the bot would take', () => {
    expect(sorcery('Choose one —\n• Draw two cards.\n• Creatures you control get +1/+1 until end of turn.').how).to.equal('code');
    expect(sorcery('Choose two —\n• Draw two cards.\n• Destroy target creature.\n• Take an extra turn.').how).to.equal('announces');
    expect(sorcery('Choose one —\n• Take an extra turn.\n• End the turn.').how).to.equal('never');
    expect(sorcery('Choose two target creature cards in your graveyard. Return them to your hand.').how).to.equal('wrong');
  });

  it('leaves out basics, sideboard and tokens, and ranks the reasons', () => {
    const defs = [card('Forest', 'Basic Land — Forest', undefined), card('A', 'Creature — Elf', '{G}', 'Whenever you cast a spell, untap all lands you control.'), card('B', 'Creature — Elf', '{G}', 'Ward {2}'), card('C', 'Creature — Elf', '{G}')];
    const r = deckReport({
      name: 'd',
      defs,
      entries: [
        { defId: 'Forest', qty: 20, section: 'main' },
        { defId: 'A', qty: 3, section: 'main' },
        { defId: 'B', qty: 1, section: 'commander' },
        { defId: 'C', qty: 4, section: 'side' },
      ],
    });
    expect(r.total).to.equal(4);
    expect(r.counts.ignored).to.equal(4);
    expect(r.reasons.map((x) => [x.why, x.qty])).to.deep.equal([['trigger: casting a spell', 3], ['keyword: ward', 1]]);
  });
});

const bears: Deck = {
  name: 'bears',
  defs: [card('Forest', 'Basic Land — Forest', undefined), card('Grizzly Bears', 'Creature — Bear', '{1}{G}'), card('Divination', 'Sorcery', '{2}{G}', 'Draw two cards.')],
  entries: [
    { defId: 'Forest', qty: 24, section: 'main' },
    { defId: 'GrizzlyBears', qty: 26, section: 'main' },
    { defId: 'Divination', qty: 10, section: 'main' },
  ],
};
const first: Policy = { label: 'first', answer: 'first' };
const random: Policy = { label: 'random', answer: 'random' };

describe('AI tools: the simulator', () => {
  it('plays a whole game, and the same one again from the same seed', async () => {
    const play = () => playGame({ seats: [{ deck: bears, policy: first }, { deck: bears, policy: random }], seed: 5, startingLife: 20 });
    const [a, b] = [await play(), await play()];
    expect(a.end).to.equal('won');
    expect(a.errors).to.deep.equal([]);
    expect(a.seats.every((s) => s.turns > 0 && s.refused === 0)).to.equal(true);
    expect(b).to.deep.equal(a);
  });

  it('seats four AI players and stops at the turn limit', async () => {
    const r = await playGame({ seats: Array.from({ length: 4 }, () => ({ deck: bears, policy: first })), seed: 1, maxRounds: 2 });
    expect(r).to.deep.include({ end: 'turn limit', winner: null });
    expect(r.seats).to.have.length(4);
  });

  it("asks the seat's own model, and notes when it leaves option 1", async () => {
    const asked: string[] = [];
    const model: Policy = {
      label: 'model',
      answer: {
        label: 'fake', local: true,
        complete: async (system) => {
          asked.push(system.split(',')[0]);
          return { text: '{"pick": 2}', toolCalls: [], stop: 'end' };
        },
      },
    };
    const r = await playGame({ seats: [{ deck: bears, policy: first }, { deck: bears, policy: model }], seed: 3, startingLife: 20 });
    expect(new Set(asked)).to.deep.equal(new Set(['You are Bram']));
    expect(r.seats[1].offBook).to.be.greaterThan(0);
    expect(r.seats[0].offBook).to.equal(0);
  });

  it('does what a bot asks of the others, and says when it can’t', () => {
    const s = createInitialState('Ada') as GameState;
    const ada = s.hostId;
    s.players.b = { ...s.players[ada], id: 'b', name: 'Bram' };
    s.order = [ada, 'b'];
    const elf = card('Llanowar Elves', 'Creature — Elf', '{G}');
    s.defs = { elf };
    s.cards.c1 = { id: 'c1', defId: 'elf', owner: 'b', controller: 'b', zone: 'battlefield', counters: {} } as unknown as GameState['cards'][string];
    s.battlefield = ['c1'];
    const did: [PlayerId, Action][] = [];
    const ask = (text: string) => {
      did.length = 0;
      return judge(s, ada, text, (as, a) => did.push([as, a]));
    };
    expect(ask("Murder on Bram's Llanowar Elves: Destroy target creature. Bram, please do that.")).to.equal(true);
    expect(did).to.deep.equal([['b', { type: 'move', cards: ['c1'], to: { zone: 'graveyard' } }]]);
    expect(ask("Zap on Bram's Llanowar Elves: Zap deals 1 damage to any target. Bram, please do that.")).to.equal(true);
    expect(did).to.deep.equal([]); // it has 2 toughness
    expect(ask('Zap on Bram: Zap deals 3 damage to any target. Bram, please do that.')).to.equal(true);
    expect(did).to.deep.equal([['b', { type: 'life', player: 'b', delta: -3 }]]);
    expect(ask('Drain: Each opponent loses 2 life and you gain 2 life.')).to.equal(true);
    expect(did).to.deep.equal([['b', { type: 'life', player: 'b', delta: -2 }]]);
    expect(ask('I take 3. I lose Bear. Bram: Your Llanowar Elves dies.')).to.equal(null);
    expect(ask('I take 3. Bram: You gain 3 (lifelink).')).to.equal(true);
    expect(did).to.deep.equal([['b', { type: 'life', player: 'b', delta: 3 }]]);
    expect(ask('Mind Rot: Target player discards two cards.')).to.equal(false);
    expect(ask('⚔️ I attack Bram with Bear (2/2).')).to.equal(null);
  });

  it('makes up tokens and gives sensible ranges', () => {
    expect(madeUpToken('Elf Warrior 1/1')).to.deep.include({ name: 'Elf Warrior', typeLine: 'Token Creature — Elf Warrior' });
    expect(madeUpToken('Treasure').typeLine).to.equal('Token Artifact — Treasure');
    const [lo, hi] = winRange(50, 100);
    expect(lo).to.be.closeTo(0.404, 0.005);
    expect(hi).to.be.closeTo(0.596, 0.005);
  });
});

describe('AI tools: the survey', () => {
  it('reads what a text does for its own player', () => {
    const facts = (line: string) => Object.fromEntries(Object.entries(expected(line).facts).filter(([, v]) => v));
    expect(facts('You draw two cards and lose 2 life.')).to.deep.equal({ draw: 2, life: -2 });
    expect(facts('Each player discards their hand, then draws seven cards.')).to.deep.equal({ discard: 1, draw: 7 });
    expect(facts('Each opponent loses 3 life and you gain 3 life.')).to.deep.equal({ life: 3 });
    expect(facts('Destroy target creature. Its controller creates a 3/3 green Ape creature token.')).to.deep.equal({});
    expect(facts('Search your library for up to three creature cards, put them into your graveyard, then shuffle.')).to.deep.equal({ found: 3 });
    expect(expected('Draw a card for each Elf you control.').depends.has('draw')).to.equal(true);
    expect(expected('You may draw a card.').optional.has('draw')).to.equal(true);
  });

  it('knows a legal target', () => {
    const colossus = { type: 'Legendary Artifact Creature — Golem', colors: ['B'], power: 6, toughness: 4, manaValue: 8, keywords: [], tapped: false, mine: false, commander: false };
    const wrong = (line: string) => wanted(line)!.wrong(colossus);
    expect(wrong('Destroy target creature.')).to.deep.equal([]);
    expect(wrong('Destroy target nonblack creature.')).to.deep.equal(['nonblack']);
    expect(wrong('Destroy target artifact or enchantment.')).to.deep.equal([]);
    expect(wrong('Destroy target nonland permanent with mana value 3 or less.')).to.deep.equal(['mana value 3 or less']);
    expect(wrong('Exile target creature you own, then return it.')).to.deep.equal(['its own']);
    expect(wrong('Destroy target creature with toughness 4 or greater.')).to.deep.equal([]);
    expect(wanted('Return target creature card from your graveyard to your hand.')).to.equal(null);
  });

  it('groups wordings and counts the cards each would finish', () => {
    const defs = [
      card('Elf Caller', 'Creature — Elf', '{G}', 'Whenever an opponent casts an Elf spell, draw a card.'),
      card('Goblin Caller', 'Creature — Goblin', '{R}', 'Whenever an opponent casts a Goblin spell, create a Treasure token.'),
      card('Both', 'Creature — Elf', '{G}', 'Whenever an opponent casts an Elf spell, draw a card.\nWard {2}'),
    ];
    expect(template(defs[0], '{2}{G}: Elf Caller gets +2/+2.', new Set(['Elf']))).to.equal('{M}: ~ gets +N/+N.');
    const ranked = rankPatterns(defs.map((def) => ({ def, report: cardReport(def) })), (l) => l.how);
    expect(ranked[0]).to.deep.include({ key: 'whenever an opponent casts an type spell, …', cards: ['Elf Caller', 'Both'], finishes: ['Elf Caller'] });
    expect(rankGroups(ranked)[0]).to.deep.include({ key: 'trigger: an opponent does something', finishes: ['Elf Caller', 'Goblin Caller'] });
  });

  it('plays a card and compares what happened with its text', async () => {
    const good = await tryCard(card('Visionary', 'Creature — Elf', '{1}{G}', 'When this creature enters, draw a card.\nWhen this creature dies, you gain 2 life.'));
    expect(good.did).to.deep.equal([{ phase: 'cast', text: 'draws 1' }, { phase: 'dies', text: 'its life +2' }]);
    expect(good.findings).to.deep.equal([]);
    const held = await tryCard(card('No', 'Instant', '{U}{U}', 'Counter target spell.'));
    expect(held.findings.map((f) => f.problem)).to.deep.equal(['never played']);
    const escort = await tryCard(card('Escort', 'Creature — Bird', '{1}{U}', 'When this creature enters, target creature you control gains hexproof until end of turn.'));
    expect(escort.did[0].text).to.match(/Escort on my Own/);
    expect(escort.findings).to.deep.equal([]);
  });
});
