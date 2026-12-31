// Core game model. Everything in GameState is plain JSON so it can be
// broadcast over the wire and autosaved to localStorage.

export type PlayerId = string;
export type CardId = string;

/** Per-player ordered zones. Index 0 of `library` is the top card. */
export type PileZone = 'library' | 'hand' | 'graveyard' | 'exile' | 'command';
export type ZoneName = PileZone | 'battlefield' | 'planar';

export const PILE_ZONES: PileZone[] = ['library', 'hand', 'graveyard', 'exile', 'command'];
export const HIDDEN_ZONES: ZoneName[] = ['library', 'hand'];

export interface CardFace {
  name: string;
  manaCost?: string;
  typeLine: string;
  oracleText?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
}

/** Static card data resolved from Scryfall, keyed by Scryfall id. */
export interface CardDef {
  id: string;
  name: string;
  layout: string;
  typeLine: string;
  cmc: number;
  colorIdentity: string[];
  faces: CardFace[];
  /** [front, back?] image URLs (Scryfall "normal" size). */
  images: string[];
  /** Flip cards (Kamigawa) rotate 180° instead of showing a back face. */
  rotateOnTransform?: boolean;
  /** Related tokens from Scryfall's all_parts. */
  tokens?: { id: string; name: string }[];
  isToken?: boolean;
}

export interface CardInstance {
  id: CardId;
  defId: string;
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  tapped: boolean;
  /**
   * Drawn turned 45° as a summoning-sickness reminder, set and cleared by hand
   * (Q / card menu). Purely visual: nothing reads it. Absent in older saves.
   */
  sick?: boolean;
  /**
   * Ability markers dropped on the card ("Trample", "Lifelink"…), e.g. when an
   * enchantment grants them. Reminders only. Absent in older saves.
   */
  abilities?: string[];
  faceDown: boolean;
  transformed: boolean;
  counters: Record<string, number>;
  /** Battlefield position, local to the controller's area. */
  x: number;
  y: number;
  z: number;
  isToken: boolean;
}

/** 'token' entries never enter the game as cards; they're offered in the token dialog. */
export type DeckSection = 'commander' | 'main' | 'side' | 'planar' | 'token';

export interface DeckEntry {
  defId: string;
  qty: number;
  section: DeckSection;
}

/** A resolved deck: card references plus the defs needed to render them. */
export interface Deck {
  name: string;
  entries: DeckEntry[];
  defs: CardDef[];
}

export interface Player {
  id: PlayerId;
  /**
   * SHA-256 of the player's secret clientId (see net/protocol.ts seatKeyOf).
   * State is replicated to every peer, so the clientId itself never goes in it.
   */
  seatKey: string;
  name: string;
  color: string;
  life: number;
  counters: Record<string, number>;
  /** Commander damage received, keyed by the source player. */
  cmdDamage: Record<PlayerId, number>;
  zones: Record<PileZone, CardId[]>;
  deckName: string | null;
  /** Token defs listed in the player's imported deck (absent in older saves). */
  tokens?: string[];
  /** Card defs of their commanders, so commander damage can be told apart (absent in older saves). */
  commanders?: string[];
  mulligans: number;
  kept: boolean;
  /** Cards still owed to the library bottom after a London mulligan. */
  toBottom: number;
  conceded: boolean;
  /**
   * An AI player: its seat can't be claimed over the network, and only the host
   * acts for it (src/bot/driver.ts). Absent for people.
   */
  bot?: boolean;
  /**
   * Where the bot's model runs, for the notice every player sees: a provider
   * label such as "Anthropic (Claude API)", or "the host's computer".
   */
  botVia?: string;
}

export const STEPS = ['untap', 'upkeep', 'draw', 'main1', 'combat', 'main2', 'end'] as const;
export type Step = (typeof STEPS)[number];

export const STEP_LABELS: Record<Step, string> = {
  untap: 'Untap',
  upkeep: 'Upkeep',
  draw: 'Draw',
  main1: 'Main 1',
  combat: 'Combat',
  main2: 'Main 2',
  end: 'End',
};

export interface Settings {
  startingLife: number;
  freeMulligan: boolean;
  autoDraw: boolean;
  /** Stop in the upkeep step each turn. Off: turns go straight from untap to draw. */
  upkeep: boolean;
  /** Show the (╯°□°)╯︵ ┻━┻ button. Purely for fun: a flip changes nothing on the board. */
  tableFlip: boolean;
}

/** Settings the host may change after the game has started (the rest are lobby-only). */
export const MID_GAME_SETTINGS = ['upkeep', 'tableFlip'] as const satisfies readonly (keyof Settings)[];

/** The steps a turn actually passes through under these settings. */
export function turnSteps(settings: Pick<Settings, 'upkeep'>): Step[] {
  return settings.upkeep ? [...STEPS] : STEPS.filter((s) => s !== 'upkeep');
}

export interface LogEntry {
  seq: number;
  t: number;
  actor: PlayerId | null;
  text: string;
  /** Def ids referenced by the entry, rendered as hoverable thumbnails. */
  cards?: string[];
  kind?: 'chat' | 'system' | 'action';
  /** The spectator who said this (`actor` is null). AI players answer them, but nothing they say moves a card. */
  from?: string;
  /** The AI player who said this, when someone has taken over its seat since. */
  by?: string;
  /** Structured outcome of a die roll / coin flip, for the table animation. */
  roll?: LogRoll;
  /** A table-wide effect to play when this entry arrives. */
  fx?: 'tableFlip';
  /** A declared attack, so an AI defender can answer it. */
  attack?: { defender: PlayerId; cards: CardId[] };
  /** A spell or ability pointed at players or their permanents, so an AI player can answer it. */
  aim?: { card: CardId; players: PlayerId[]; cards: CardId[] };
  /** On an undo line: the `seq` of the action it took back (that action's own line stays in the log). */
  undoes?: number;
  /** Where tokens that ceased to exist were headed (a token that died went to the graveyard). */
  tokensTo?: ZoneName;
  /** Rapid repeated changes (life clicks, counters) coalesce on this key. */
  key?: string;
  base?: number;
}

/** One round of the roll for first player: everyone still in contention rolls a d20. */
export type FirstRollRound = { player: PlayerId; value: number }[];

export type LogRoll =
  | { kind: 'die'; sides: number; results: number[] }
  /** Who goes first: round 0 is everyone; each later round is a re-roll between the tied highest. */
  | { kind: 'first'; rounds: FirstRollRound[] }
  | { kind: 'coin'; results: ('heads' | 'tails')[] }
  | { kind: 'planar'; results: ('blank' | 'chaos' | 'planeswalk')[] };

export const MAX_DICE = 20;
/** Most permanents one spell can be pointed at. */
export const MAX_AIMS = 10;

export interface GameState {
  seq: number;
  phase: 'lobby' | 'mulligan' | 'playing';
  hostId: PlayerId;
  settings: Settings;
  players: Record<PlayerId, Player>;
  /** Seat / turn order. */
  order: PlayerId[];
  decks: Record<PlayerId, Deck | null>;
  defs: Record<string, CardDef>;
  cards: Record<CardId, CardInstance>;
  battlefield: CardId[];
  planar: { deck: CardId[]; active: CardId | null };
  turn: { active: PlayerId | null; number: number; step: Step };
  nextId: number;
  zTop: number;
  log: LogEntry[];
  /** Dice sitting on the table (absent in older saves). */
  dice?: Record<DieId, BoardDie>;
  /** When the game began and, once one player is left, ended, by the host's clock (`game/clock.ts`). Absent in the lobby and in older saves. */
  clock?: { start: number; end?: number };
}

export type DieId = string;

/**
 * A die on the table, usually a counter (life on a d20, +1/+1s on a d6).
 * Dragging moves it and keeps its number; rolling is a separate action.
 */
export interface BoardDie {
  id: DieId;
  /** Only the owner can touch it, and it lives in the owner's area. */
  owner: PlayerId;
  sides: number;
  value: number;
  /**
   * Area-local top-left of the die. When `on` is set it's instead an offset from
   * that card's top-left, measured on the card as if it were upright, so the die
   * rides along when the card is moved, tapped or tidied.
   */
  x: number;
  y: number;
  /** A battlefield card the owner controls that the die is sitting on. */
  on?: CardId;
  /** Counts rolls, so every peer replays the tumble when it changes. */
  rolls: number;
}

export const BOARD_DIE_SIDES = [4, 6, 8, 10, 12, 20] as const;
/** Most dice one player can have on the table. */
export const MAX_BOARD_DICE = 12;

export const PLAYER_COLORS = ['#e0a33a', '#4fa3d9', '#c95f8f', '#5fb36b'];

export const DEFAULT_SETTINGS: Settings = {
  startingLife: 40,
  freeMulligan: true,
  autoDraw: true,
  upkeep: false,
  tableFlip: false,
};

/** Seconds between table flips, so it stays a moment rather than a strobe light. */
export const TABLE_FLIP_COOLDOWN_MS = 10_000;

export const MAX_PLAYERS = 4;
/** Most ability markers one card can carry. */
export const MAX_ABILITIES = 12;
/** Most kinds of counter on one card, or on one player. */
export const MAX_COUNTER_KINDS = 20;
/** Most tokens one player can have out, and most different ones among them. */
export const MAX_TOKENS = 200;
export const MAX_TOKEN_KINDS = 60;
/** With this many token definitions stored, the ones nobody uses are dropped. */
export const TOKEN_DEFS_KEPT = 200;
/** Ability markers offered in the card menu; any other name can be added as a custom one. */
export const ABILITY_MARKERS = [
  'Flying',
  'Trample',
  'Lifelink',
  'Deathtouch',
  'Menace',
  'First strike',
  'Double strike',
  'Vigilance',
  'Haste',
  'Reach',
  'Hexproof',
  'Indestructible',
  'Ward',
] as const;
/** Maximum hand size at cleanup. Only ever warned about, never enforced. */
export const MAX_HAND = 7;
export const LOG_LIMIT = 300;
/** Longest chat line, in characters: about two pages. It's only there to keep the saved game small. */
export const MAX_CHAT = 6000;
