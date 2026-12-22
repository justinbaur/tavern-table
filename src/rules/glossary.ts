// A plain-language glossary of Magic terms used at the table. The definitions
// are our own short summaries, not Wizards of the Coast's wording; each cites
// the Comprehensive Rules section it summarises, so players can read the
// official text. Rule numbers are from the Comprehensive Rules effective
// RULES_DATE; they get renumbered over time, so re-check them when updating.

export const RULES_DATE = 'November 6, 2026';
export const RULES_URL = 'https://magic.wizards.com/en/rules';

export type GlossaryCategory = 'Turn' | 'Zones' | 'Cards' | 'Actions' | 'Keywords' | 'Counters & status' | 'Formats';

export const GLOSSARY_CATEGORIES: GlossaryCategory[] = ['Turn', 'Zones', 'Cards', 'Actions', 'Keywords', 'Counters & status', 'Formats'];

export interface GlossaryEntry {
  term: string;
  category: GlossaryCategory;
  /** Our own summary, one or two sentences. */
  text: string;
  /** Comprehensive Rules section, e.g. "702.19". */
  rule: string;
  /** Other spellings people search for. */
  aka?: string[];
  /** Related terms (must match another entry's `term`). */
  see?: string[];
}

export const GLOSSARY: GlossaryEntry[] = [
  // ---------------------------------------------------------------- turn
  { term: 'Turn', category: 'Turn', rule: '500', text: 'Each turn has five phases in order: beginning, precombat main, combat, postcombat main and ending. Players take turns in seat order.', see: ['Phase', 'Step'] },
  { term: 'Phase', category: 'Turn', rule: '500.1', text: 'One of the five big parts of a turn. Some phases are split into steps.', see: ['Turn', 'Step'] },
  { term: 'Step', category: 'Turn', rule: '500.1', text: 'A smaller part of a phase, such as the upkeep step in the beginning phase or the declare attackers step in combat.', see: ['Phase'] },
  { term: 'Beginning phase', category: 'Turn', rule: '501', text: 'The first phase of a turn: the untap, upkeep and draw steps.', see: ['Untap step', 'Upkeep step', 'Draw step'] },
  { term: 'Untap step', category: 'Turn', rule: '502', text: 'The active player untaps their permanents. Nobody can cast spells or activate abilities during it.', see: ['Untap'] },
  { term: 'Upkeep step', category: 'Turn', rule: '503', aka: ['Upkeep'], text: 'The step where "at the beginning of your upkeep" abilities trigger. Players can cast instants here.' },
  { term: 'Draw step', category: 'Turn', rule: '504', text: 'The active player draws a card. In a two-player game, the player who goes first skips the draw on their first turn.', see: ['Draw'] },
  { term: 'Main phase', category: 'Turn', rule: '505', aka: ['Main 1', 'Main 2', 'Precombat main phase', 'Postcombat main phase'], text: 'The phases before and after combat. Only here, with the stack empty, can the active player cast sorcery-speed spells and play their land for the turn.', see: ['Play', 'Sorcery'] },
  { term: 'Combat phase', category: 'Turn', rule: '506', aka: ['Combat'], text: 'The phase where creatures fight. Its steps are beginning of combat, declare attackers, declare blockers, combat damage and end of combat.', see: ['Declare attackers step', 'Declare blockers step', 'Combat damage step'] },
  { term: 'Beginning of combat step', category: 'Turn', rule: '507', text: 'The first step of combat, a last chance to act before attackers are chosen.' },
  { term: 'Declare attackers step', category: 'Turn', rule: '508', aka: ['Attack', 'Attacking'], text: 'The active player chooses which creatures attack and which player, planeswalker or battle each one attacks. Attacking taps a creature unless it has vigilance.', see: ['Summoning sickness', 'Vigilance'] },
  { term: 'Declare blockers step', category: 'Turn', rule: '509', aka: ['Block', 'Blocking'], text: 'Each defending player chooses which of their untapped creatures block, and which attacker each one blocks.', see: ['Flying', 'Reach', 'Menace'] },
  { term: 'Combat damage step', category: 'Turn', rule: '510', text: 'Attacking and blocking creatures deal damage equal to their power. Unblocked attackers damage whatever they attacked. With first or double strike, there is an extra damage step first.', see: ['First strike', 'Double strike', 'Trample'] },
  { term: 'End of combat step', category: 'Turn', rule: '511', text: 'The last step of combat. Afterwards creatures stop being attacking or blocking creatures.' },
  { term: 'Ending phase', category: 'Turn', rule: '512', text: 'The last phase of a turn: the end step, then the cleanup step.', see: ['End step', 'Cleanup step'] },
  { term: 'End step', category: 'Turn', rule: '513', text: 'The step where "at the beginning of the end step" abilities trigger. Players can still cast instants.' },
  { term: 'Cleanup step', category: 'Turn', rule: '514', text: 'The active player discards down to their maximum hand size, then damage is removed from creatures and "until end of turn" effects end.', see: ['Maximum hand size'] },
  { term: 'Priority', category: 'Turn', rule: '117', text: 'Whose chance it is to cast a spell or activate an ability. When every player passes in a row, the top of the stack resolves, or the game moves to the next step.', see: ['Stack'] },
  { term: 'State-based actions', category: 'Turn', rule: '704', text: 'Checks the game makes automatically whenever a player would get priority: for example a player at 0 life loses, and a creature with lethal damage is destroyed.' },

  // ---------------------------------------------------------------- zones
  { term: 'Library', category: 'Zones', rule: '401', aka: ['Deck'], text: 'Your draw pile, face down. Its order is hidden from everyone unless an effect lets someone look.' },
  { term: 'Hand', category: 'Zones', rule: '402', text: 'The cards you have drawn and not yet played. Only you may look at them.', see: ['Maximum hand size'] },
  { term: 'Battlefield', category: 'Zones', rule: '403', aka: ['Board', 'In play'], text: 'Where permanents are: lands, creatures, artifacts, enchantments, planeswalkers and battles.', see: ['Permanent'] },
  { term: 'Graveyard', category: 'Zones', rule: '404', aka: ['Discard pile', 'Yard'], text: 'Your discard pile, face up and in order. Destroyed, sacrificed and discarded cards and resolved instants and sorceries go here.' },
  { term: 'Stack', category: 'Zones', rule: '405', text: 'Where spells and abilities wait to resolve. The newest one resolves first. This table has no stack zone: announce spells and resolve them by hand.', see: ['Priority'] },
  { term: 'Exile', category: 'Zones', rule: '406', aka: ['Exiled'], text: 'A zone for cards removed from the game, usually face up. To exile a card is to move it there (rule 701.13), and it comes back only if an effect says so.' },
  { term: 'Command zone', category: 'Zones', rule: '408', aka: ['Command'], text: 'A zone outside the game for special objects: in Commander, your commander starts here. Emblems and the current plane also live here.', see: ['Commander'] },

  // ---------------------------------------------------------------- cards
  { term: 'Permanent', category: 'Cards', rule: '110', text: 'A card or token on the battlefield. Lands, creatures, artifacts, enchantments, planeswalkers and battles are permanent types.' },
  { term: 'Spell', category: 'Cards', rule: '112', text: 'A card on the stack. A creature card is a spell while being cast and becomes a permanent when it resolves.', see: ['Cast', 'Stack'] },
  { term: 'Token', category: 'Cards', rule: '111', text: 'A permanent made by an effect rather than a card. A token that leaves the battlefield stops existing.', see: ['Create'] },
  { term: 'Land', category: 'Cards', rule: '305', text: 'A permanent that usually taps for mana. You may play one land per turn, during your main phase with the stack empty. Playing a land is not casting a spell.', see: ['Play', 'Mana ability'] },
  { term: 'Creature', category: 'Cards', rule: '302', text: 'A permanent that can attack and block. It has power (damage dealt) and toughness (damage needed to destroy it), written as P/T.', see: ['Summoning sickness'] },
  { term: 'Artifact', category: 'Cards', rule: '301', text: 'A permanent, often colourless. Equipment and Vehicles are kinds of artifact.' },
  { term: 'Enchantment', category: 'Cards', rule: '303', text: 'A permanent with an ongoing effect. Auras are enchantments attached to another object.' },
  { term: 'Planeswalker', category: 'Cards', rule: '306', text: 'A permanent with loyalty abilities. Once per turn, at sorcery speed, you can activate one by adding or removing loyalty counters. Damage dealt to it removes loyalty.', see: ['Loyalty'] },
  { term: 'Instant', category: 'Cards', rule: '304', text: 'A spell you can cast whenever you have priority, even during another player\'s turn. It goes to the graveyard after it resolves.', see: ['Flash'] },
  { term: 'Sorcery', category: 'Cards', rule: '307', text: 'A spell you can cast only in your own main phase, with the stack empty. It goes to the graveyard after it resolves.' },
  { term: 'Battle', category: 'Cards', rule: '310', text: 'A permanent that players attack to defeat. Sieges are protected by an opponent you choose, and they flip when their defense counters run out.' },
  { term: 'Legendary', category: 'Cards', rule: '205.4', aka: ['Legend rule'], text: 'A supertype. If you control two legendary permanents with the same name, you choose one and put the other into your graveyard.' },
  { term: 'Mana cost', category: 'Cards', rule: '202.1', text: 'The symbols in a card\'s top-right corner: what you pay to cast it. {2}{G} means two mana of any kind plus one green.', see: ['Mana value'] },
  { term: 'Mana value', category: 'Cards', rule: '202.3', aka: ['CMC', 'Converted mana cost'], text: 'The total amount of mana in a mana cost, ignoring colour. {2}{G}{G} has mana value 4, and X counts as 0 except on the stack.' },
  { term: 'Color identity', category: 'Cards', rule: '903.4', aka: ['Colour identity'], text: 'In Commander: every colour in a card\'s mana cost and rules text. Your deck may only use cards within your commander\'s colour identity.', see: ['Commander'] },
  { term: 'Mana ability', category: 'Cards', rule: '605.1', text: 'An ability that adds mana, like a land\'s "{T}: Add {G}". It doesn\'t use the stack.' },
  { term: 'Activated ability', category: 'Cards', rule: '602', text: 'An ability written "cost: effect", such as "{1}, {T}: Draw a card." You choose when to activate it.' },
  { term: 'Triggered ability', category: 'Cards', rule: '603', text: 'An ability that starts with "when", "whenever" or "at", and happens on its own when its event occurs.' },
  { term: 'Static ability', category: 'Cards', rule: '604', text: 'An ability that is simply true while the card is in play, like "Creatures you control get +1/+1."' },
  { term: 'Double-faced card', category: 'Cards', rule: '712', aka: ['DFC', 'MDFC', 'Modal double-faced card'], text: 'A card with a face on each side and no back. Some transform during the game; modal ones let you choose which face to play.', see: ['Transform'] },
  { term: 'Face down', category: 'Cards', rule: '708', aka: ['Face-down', 'Morph', 'Manifest', 'Disguise'], text: 'A card on the battlefield showing its back. Without an effect saying otherwise it\'s a nameless 2/2 creature, and only its controller may look at it.' },

  // ---------------------------------------------------------------- actions
  { term: 'Tap', category: 'Actions', rule: '701.26a', text: 'Turn a permanent sideways to show it has been used, for example to make mana or to attack. A tapped creature can\'t block.', see: ['Untap'] },
  { term: 'Untap', category: 'Actions', rule: '701.26b', text: 'Turn a tapped permanent upright again. Your permanents untap in your untap step.', see: ['Untap step'] },
  { term: 'Cast', category: 'Actions', rule: '601', text: 'Pay a spell\'s cost and put it on the stack. Lands are played, not cast.', see: ['Spell', 'Play'] },
  { term: 'Play', category: 'Actions', rule: '701.18', text: 'Playing a land puts it onto the battlefield (once per turn). "Play" a spell means cast it.', see: ['Land'] },
  { term: 'Draw', category: 'Actions', rule: '121.1', text: 'Put the top card of your library into your hand. If you must draw from an empty library, you lose the next time state-based actions are checked.', see: ['Draw step'] },
  { term: 'Discard', category: 'Actions', rule: '701.9', text: 'Move a card from your hand to your graveyard.' },
  { term: 'Mill', category: 'Actions', rule: '701.17', text: 'Put the top cards of a library into its owner\'s graveyard. "Mill 3" moves three cards.' },
  { term: 'Scry', category: 'Actions', rule: '701.22', text: 'Look at the top N cards of your library, then put any of them on the bottom and the rest back on top in any order.', see: ['Surveil'] },
  { term: 'Surveil', category: 'Actions', rule: '701.25', text: 'Look at the top N cards of your library, then put any of them into your graveyard and the rest back on top in any order.', see: ['Scry'] },
  { term: 'Sacrifice', category: 'Actions', rule: '701.21', text: 'Move a permanent you control to its owner\'s graveyard. Indestructible doesn\'t stop it.' },
  { term: 'Destroy', category: 'Actions', rule: '701.8', text: 'Move a permanent to its owner\'s graveyard. Creatures with lethal damage are destroyed too. Indestructible permanents can\'t be destroyed.', see: ['Indestructible'] },
  { term: 'Counter a spell', category: 'Actions', rule: '701.6', aka: ['Countered', 'Counterspell'], text: 'Cancel a spell or ability on the stack. A countered spell goes to the graveyard without doing anything.' },
  { term: 'Create', category: 'Actions', rule: '701.7', text: 'Put a new token onto the battlefield.', see: ['Token'] },
  { term: 'Reveal', category: 'Actions', rule: '701.20', text: 'Show a card to every player, then return it to where it was.' },
  { term: 'Search', category: 'Actions', rule: '701.23', aka: ['Tutor'], text: 'Look through a hidden zone, usually your library, for a card. You may fail to find a card that has a quality the effect asks for. Shuffle afterwards if the effect says so.' },
  { term: 'Shuffle', category: 'Actions', rule: '701.24', text: 'Randomise the order of a library.' },
  { term: 'Transform', category: 'Actions', rule: '701.27', aka: ['Flip'], text: 'Turn a double-faced permanent over to its other face. It stays the same object, keeping counters and tapped state.', see: ['Double-faced card'] },
  { term: 'Mulligan', category: 'Actions', rule: '103.5', aka: ['London mulligan'], text: 'Shuffle away an opening hand you don\'t want and draw a new seven. When you keep, put one card on the bottom of your library for each mulligan you took. Commander games usually make the first mulligan free.' },
  { term: 'Concede', category: 'Actions', rule: '104.3a', text: 'Leave the game at any time. You lose, and the others keep playing.' },

  // ---------------------------------------------------------------- keywords
  { term: 'Flying', category: 'Keywords', rule: '702.9', text: 'Can\'t be blocked except by creatures with flying or reach.', see: ['Reach'] },
  { term: 'Reach', category: 'Keywords', rule: '702.17', text: 'Can block creatures with flying.', see: ['Flying'] },
  { term: 'Trample', category: 'Keywords', rule: '702.19', text: 'When blocked, it assigns lethal damage to its blockers and can deal the rest to the player or permanent it attacked.' },
  { term: 'Lifelink', category: 'Keywords', rule: '702.15', text: 'Damage it deals also makes its controller gain that much life.' },
  { term: 'Deathtouch', category: 'Keywords', rule: '702.2', text: 'Any amount of damage it deals to a creature is enough to destroy it.' },
  { term: 'Menace', category: 'Keywords', rule: '702.111', text: 'Can\'t be blocked except by two or more creatures.' },
  { term: 'First strike', category: 'Keywords', rule: '702.7', text: 'Deals its combat damage in an earlier damage step, before creatures without first strike.' },
  { term: 'Double strike', category: 'Keywords', rule: '702.4', text: 'Deals combat damage twice: once in the first-strike damage step and again in the regular one.' },
  { term: 'Vigilance', category: 'Keywords', rule: '702.20', text: 'Attacking doesn\'t tap it.' },
  { term: 'Haste', category: 'Keywords', rule: '702.10', text: 'Can attack and use {T} abilities on the turn it comes under your control.', see: ['Summoning sickness'] },
  { term: 'Hexproof', category: 'Keywords', rule: '702.11', text: 'Can\'t be the target of spells or abilities your opponents control.' },
  { term: 'Indestructible', category: 'Keywords', rule: '702.12', text: 'Isn\'t destroyed by lethal damage or "destroy" effects. It can still be sacrificed, exiled or shrunk to 0 toughness.' },
  { term: 'Ward', category: 'Keywords', rule: '702.21', text: 'When it becomes the target of an opponent\'s spell or ability, that spell or ability is countered unless its controller pays the ward cost.' },
  { term: 'Flash', category: 'Keywords', rule: '702.8', text: 'You may cast it any time you could cast an instant.', see: ['Instant'] },
  { term: 'Defender', category: 'Keywords', rule: '702.3', text: 'Can\'t attack.' },

  // ---------------------------------------------------------------- counters & status
  { term: 'Summoning sickness', category: 'Counters & status', rule: '302.6', text: 'A creature can\'t attack or use abilities with {T} in the cost unless you have controlled it continuously since the start of your most recent turn. Haste removes the restriction. At this table, tilt a card 45° (Q) as a reminder.', see: ['Haste'] },
  { term: 'Counter', category: 'Counters & status', rule: '122.1', aka: ['Counters'], text: 'A marker placed on a permanent or player that changes it or tracks something, like a +1/+1, loyalty or charge counter.' },
  { term: '+1/+1 and -1/-1 counters', category: 'Counters & status', rule: '122.3', aka: ['+1/+1 counter', '-1/-1 counter'], text: 'Each +1/+1 counter adds one to power and toughness, and each -1/-1 counter subtracts one. When a permanent has both, they cancel out in pairs.' },
  { term: 'Loyalty', category: 'Counters & status', rule: '306.5', text: 'A planeswalker\'s loyalty is the number of loyalty counters on it. It enters with its printed loyalty, and with none left it goes to the graveyard.', see: ['Planeswalker'] },
  { term: 'Poison counters', category: 'Counters & status', rule: '122.1f', aka: ['Poison', 'Infect', 'Toxic'], text: 'Counters on a player. A player with ten or more loses the game.' },
  { term: 'Life', category: 'Counters & status', rule: '119.6', aka: ['Life total'], text: 'Each player starts with a life total (40 in Commander, 20 in most other formats). A player at 0 or less life loses the game.' },
  { term: 'Maximum hand size', category: 'Counters & status', rule: '402.2', aka: ['Hand size'], text: 'Normally seven. In your cleanup step you discard down to it.', see: ['Cleanup step'] },
  { term: 'Monarch', category: 'Counters & status', rule: '726', text: 'A title a player can hold. The monarch draws an extra card at the beginning of their end step. Dealing combat damage to the monarch takes the title.' },
  { term: 'The Initiative', category: 'Counters & status', rule: '727', aka: ['Initiative', 'Undercity'], text: 'A title a player can take. It makes them venture into the Undercity, and dealing combat damage to its holder takes it.' },
  { term: 'Energy', category: 'Counters & status', rule: '107.14', aka: ['Energy counters', '{E}'], text: 'Counters a player gets and spends to pay {E} costs.' },

  // ---------------------------------------------------------------- formats
  { term: 'Commander', category: 'Formats', rule: '903', aka: ['EDH'], text: 'A multiplayer format: a 100-card singleton deck led by a legendary creature, the commander, which starts in the command zone. Players start at 40 life.', see: ['Command zone', 'Commander tax', 'Commander damage', 'Color identity'] },
  { term: 'Commander tax', category: 'Formats', rule: '903.8', text: 'Casting your commander from the command zone costs {2} more for each previous time you cast it from there this game.' },
  { term: 'Commander damage', category: 'Formats', rule: '903.10', text: 'A player who has taken 21 or more combat damage from the same commander over the game loses.' },
  { term: 'Planechase', category: 'Formats', rule: '901', text: 'A casual variant where a shared planar deck shows one plane at a time, which changes the game for everyone.', see: ['Planeswalk', 'Planar die', 'Chaos ability'] },
  { term: 'Planeswalk', category: 'Formats', rule: '701.31', text: 'In Planechase: move to the next card of the planar deck.' },
  { term: 'Planar die', category: 'Formats', rule: '901.3a', text: 'A six-sided die with a planeswalker symbol and a chaos symbol. Rolling it is free the first time in a turn and costs {1} more each time after.', see: ['Chaos ability', 'Planeswalk'] },
  { term: 'Chaos ability', category: 'Formats', rule: '311.7', text: 'A plane\'s ability that happens when the planar die shows the chaos symbol.' },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+/-]+/g, ' ').trim();

/** Entries matching a search, best matches first (term start, then term, aka, then text). */
export function searchGlossary(query: string, category: GlossaryCategory | null = null): GlossaryEntry[] {
  const q = norm(query);
  const pool = category ? GLOSSARY.filter((e) => e.category === category) : GLOSSARY;
  if (!q) return [...pool].sort((a, b) => a.term.localeCompare(b.term));
  const score = (e: GlossaryEntry) => {
    const term = norm(e.term);
    const aka = (e.aka ?? []).map(norm);
    if (term === q || aka.includes(q)) return 0;
    if (term.startsWith(q) || aka.some((a) => a.startsWith(q))) return 1;
    if (term.includes(q) || aka.some((a) => a.includes(q))) return 2;
    if (norm(e.text).includes(q)) return 3;
    return -1;
  };
  return pool
    .map((e) => [e, score(e)] as const)
    .filter(([, s]) => s >= 0)
    .sort(([a, sa], [b, sb]) => sa - sb || a.term.localeCompare(b.term))
    .map(([e]) => e);
}

/** The entry for an exact term or alias, e.g. an ability marker's name. */
export function findTerm(name: string): GlossaryEntry | undefined {
  const q = norm(name);
  return GLOSSARY.find((e) => norm(e.term) === q || (e.aka ?? []).some((a) => norm(a) === q));
}

/** The rule's anchor in the official rules: they're published as one TXT/PDF, so link the rules page. */
export function ruleLabel(e: GlossaryEntry): string {
  return `CR ${e.rule}`;
}
