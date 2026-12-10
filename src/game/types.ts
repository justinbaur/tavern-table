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
  mulligans: number;
  kept: boolean;
  /** Cards still owed to the library bottom after a London mulligan. */
  toBottom: number;
  conceded: boolean;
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
}

export interface LogEntry {
  seq: number;
  t: number;
  actor: PlayerId | null;
  text: string;
  /** Def ids referenced by the entry, rendered as hoverable thumbnails. */
  cards?: string[];
  kind?: 'chat' | 'system' | 'action';
  /** Structured outcome of a die roll / coin flip, for the table animation. */
  roll?: LogRoll;
  /** Rapid repeated changes (life clicks, counters) coalesce on this key. */
  key?: string;
  base?: number;
}

export type LogRoll =
  | { kind: 'die'; sides: number; results: number[] }
  | { kind: 'coin'; results: ('heads' | 'tails')[] }
  | { kind: 'planar'; results: ('blank' | 'chaos' | 'planeswalk')[] };

export const MAX_DICE = 20;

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
}

export const PLAYER_COLORS = ['#e0a33a', '#4fa3d9', '#c95f8f', '#5fb36b'];

export const DEFAULT_SETTINGS: Settings = {
  startingLife: 40,
  freeMulligan: true,
  autoDraw: true,
};

export const MAX_PLAYERS = 4;
export const LOG_LIMIT = 300;
