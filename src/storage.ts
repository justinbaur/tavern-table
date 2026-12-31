// Browser persistence: saved decks, preferences, host autosaves.
// Every access is guarded — storage can be unavailable (private mode, quota).

import type { TableTheme } from './game/geometry';
import { DEFAULT_SETTINGS, type Deck, type GameState, type Settings } from './game/types';
import { isMobile } from './mobile';
import type { Ban } from './net/protocol';

const K = {
  decks: 'tt:decks',
  prefs: 'tt:prefs',
  save: (room: string) => `tt:save:${room}`,
  clientId: 'tt:clientId',
  seats: 'tt:seats',
  hostToken: (room: string) => `tt:hostToken:${room}`,
  closed: (room: string) => `tt:closed:${room}`,
  bans: (room: string) => `tt:bans:${room}`,
  active: 'tt:active',
};

function read<T>(store: Storage | undefined, key: string, fallback: T): T {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(store: Storage | undefined, key: string, value: unknown): boolean {
  try {
    store?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const local = typeof localStorage !== 'undefined' ? localStorage : undefined;
const session = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined;

// ---------------------------------------------------------------- decks

export interface SavedDeck {
  id: string;
  deck: Deck;
  savedAt: number;
}

export function listDecks(): SavedDeck[] {
  return read<SavedDeck[]>(local, K.decks, []).sort((a, b) => b.savedAt - a.savedAt);
}

export function saveDeck(deck: Deck, id: string = crypto.randomUUID()): SavedDeck | null {
  const saved: SavedDeck = { id, deck, savedAt: Date.now() };
  const all = listDecks().filter((d) => d.id !== id);
  return write(local, K.decks, [saved, ...all]) ? saved : null;
}

export function deleteDeck(id: string) {
  write(
    local,
    K.decks,
    listDecks().filter((d) => d.id !== id),
  );
}

// ---------------------------------------------------------------- prefs

export interface Prefs {
  name: string;
  snap: boolean;
  deckId: string | null;
  lastRoom: { code: string; role: 'host' | 'client'; clientId?: string; spectate?: boolean } | null;
  showLog: boolean;
  /** Turn the far row of mats 180° so they face their owners across the table. */
  acrossTable: boolean;
  /** Play sound effects (e.g. a chime when the turn passes). */
  sounds: boolean;
  /** The tavern's own sounds: the fire, voices, the bard. */
  ambience: boolean;
  /** How loud those are, 0 to 1. */
  ambienceVolume: number;
  /** The table under the mats: the tavern painting or plain planks. */
  tableTheme: TableTheme;
  /** Animate the tavern painting (candles, potions, drinks). */
  tableMotion: boolean;
  /** Game settings for new tables you host. */
  gameDefaults: Settings;
}

const DEFAULT_PREFS: Prefs = {
  name: '',
  snap: true,
  deckId: null,
  lastRoom: null,
  showLog: true,
  acrossTable: false,
  sounds: true,
  ambience: false,
  ambienceVolume: 0.5,
  tableTheme: 'tavern',
  tableMotion: !isMobile(), // off on phones, to save their battery
  gameDefaults: DEFAULT_SETTINGS,
};

export function loadPrefs(): Prefs {
  const saved = read<Partial<Prefs>>(local, K.prefs, {});
  // merge nested defaults too, so settings added later get their default value
  const prefs = { ...DEFAULT_PREFS, ...saved, gameDefaults: { ...DEFAULT_SETTINGS, ...saved.gameDefaults } };
  if (prefs.tableTheme !== 'tavern' && prefs.tableTheme !== 'plain') prefs.tableTheme = DEFAULT_PREFS.tableTheme;
  if (typeof prefs.ambienceVolume !== 'number' || !(prefs.ambienceVolume >= 0 && prefs.ambienceVolume <= 1)) prefs.ambienceVolume = DEFAULT_PREFS.ambienceVolume;
  return prefs;
}

export function savePrefs(p: Partial<Prefs>) {
  write(local, K.prefs, { ...loadPrefs(), ...p });
}

/**
 * Per-tab identity used to reclaim your seat after a refresh or reconnect.
 * sessionStorage keeps it distinct across tabs (handy for local testing).
 */
export function clientId(): string {
  let id = read<string | null>(session, K.clientId, null);
  if (!id) {
    id = crypto.randomUUID();
    write(session, K.clientId, id);
  }
  return id;
}

/** Most rooms whose seat identity is remembered; the oldest are forgotten first. */
const MAX_SEATS = 20;

interface SeatEntry {
  id: string;
  at: number;
}

/** Testing two seats in one browser: `?newseat` gives this tab its own identity. */
function wantsNewSeat(): boolean {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('newseat');
  } catch {
    return false;
  }
}

/**
 * The identity to join `room` with. It is remembered per room in localStorage,
 * so the same browser reclaims its seat from a new tab or after a restart.
 * With `?newseat` in the URL, the tab uses its own per-tab id and leaves the map alone.
 */
export function seatId(room: string): string {
  if (wantsNewSeat()) {
    const key = `${K.clientId}:new`;
    let id = read<string | null>(session, key, null);
    if (!id) {
      id = crypto.randomUUID();
      write(session, key, id);
    }
    return id;
  }
  const seats = read<Record<string, SeatEntry>>(local, K.seats, {});
  const id = typeof seats[room]?.id === 'string' ? seats[room].id : clientId();
  // the room just used goes first, then the rest newest first
  const others = Object.entries(seats)
    .filter(([k, v]) => k !== room && typeof v?.id === 'string')
    .sort((a, b) => b[1].at - a[1].at);
  const keep = [[room, { id, at: Date.now() }] as const, ...others].slice(0, MAX_SEATS);
  write(local, K.seats, Object.fromEntries(keep));
  return id;
}

/** Remember `id` as this browser's identity for `room`, unless one is already remembered. */
export function adoptSeat(room: string, id: string) {
  const seats = read<Record<string, SeatEntry>>(local, K.seats, {});
  if (typeof seats[room]?.id === 'string') return;
  write(local, K.seats, { ...seats, [room]: { id, at: Date.now() } });
}

/**
 * The PeerJS token this browser hosts `room` with. The signaling server lets a
 * matching token take over the room's id straight away, so a reloaded host
 * isn't locked out while the server still holds its old, dead registration.
 */
export function hostToken(room: string): string {
  let token = read<string | null>(local, K.hostToken(room), null);
  if (typeof token !== 'string' || !/^[a-z0-9]{8,32}$/.test(token)) {
    token = crypto.randomUUID().replace(/-/g, '').slice(0, 24);
    write(local, K.hostToken(room), token);
  }
  return token;
}

// ---------------------------------------------------------------- active session

/** The room this tab is in, so a reload goes straight back to it. */
export interface ActiveRoom {
  code: string;
  role: 'host' | 'client';
  spectate?: boolean;
}

export function loadActive(): ActiveRoom | null {
  const a = read<ActiveRoom | null>(session, K.active, null);
  return a && typeof a.code === 'string' && (a.role === 'host' || a.role === 'client') ? a : null;
}

export function saveActive(a: ActiveRoom | null) {
  if (a) write(session, K.active, a);
  else
    try {
      session?.removeItem(K.active);
    } catch {
      /* ignore */
    }
}

// ---------------------------------------------------------------- host autosave

export interface HostSave {
  room: string;
  state: GameState;
  savedAt: number;
}

export function saveGame(room: string, state: GameState) {
  write(local, K.save(room), { room, state, savedAt: Date.now() } satisfies HostSave);
}

export function loadGame(room: string): HostSave | null {
  return read<HostSave | null>(local, K.save(room), null);
}

/** The host's page for `room` is going away: what isn't played from here on doesn't count (`savedAt` only says when something last happened). */
export function markClosed(room: string) {
  write(local, K.closed(room), Date.now());
}

/** When the host last had this game open. */
export function closedAt(save: HostSave): number {
  const at = read<unknown>(local, K.closed(save.room), 0);
  return typeof at === 'number' ? Math.max(at, save.savedAt) : save.savedAt;
}

export function listSaves(): HostSave[] {
  const out: HostSave[] = [];
  try {
    for (let i = 0; i < (local?.length ?? 0); i++) {
      const key = local!.key(i);
      if (key?.startsWith('tt:save:')) {
        const s = read<HostSave | null>(local, key, null);
        if (s) out.push(s);
      }
    }
  } catch {
    /* storage unavailable */
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** Who the host of `room` has banned. Kept out of the game state, which everyone at the table gets. */
export function loadBans(room: string): Ban[] {
  const all = read<unknown>(local, K.bans(room), []);
  return Array.isArray(all) ? all.filter((b): b is Ban => typeof b?.key === 'string' && typeof b?.name === 'string') : [];
}

export function saveBans(room: string, bans: Ban[]) {
  if (bans.length || loadBans(room).length) write(local, K.bans(room), bans);
}

export function deleteSave(room: string) {
  try {
    local?.removeItem(K.save(room));
    local?.removeItem(K.hostToken(room));
    local?.removeItem(K.bans(room));
    local?.removeItem(K.closed(room));
  } catch {
    /* ignore */
  }
}
