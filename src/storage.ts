// Browser persistence: saved decks, preferences, host autosaves.
// Every access is guarded — storage can be unavailable (private mode, quota).

import type { TableTheme } from './game/geometry';
import { DEFAULT_SETTINGS, type Deck, type GameState, type Settings } from './game/types';

const K = {
  decks: 'tt:decks',
  prefs: 'tt:prefs',
  save: (room: string) => `tt:save:${room}`,
  clientId: 'tt:clientId',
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
  /** The table under the mats: the tavern painting or plain planks. */
  tableTheme: TableTheme;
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
  tableTheme: 'tavern',
  gameDefaults: DEFAULT_SETTINGS,
};

export function loadPrefs(): Prefs {
  const saved = read<Partial<Prefs>>(local, K.prefs, {});
  // merge nested defaults too, so settings added later get their default value
  const prefs = { ...DEFAULT_PREFS, ...saved, gameDefaults: { ...DEFAULT_SETTINGS, ...saved.gameDefaults } };
  if (prefs.tableTheme !== 'tavern' && prefs.tableTheme !== 'plain') prefs.tableTheme = DEFAULT_PREFS.tableTheme;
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

/** Adopt a previous identity (e.g. rejoining after the browser was closed). */
export function setClientId(id: string) {
  write(session, K.clientId, id);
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

export function deleteSave(room: string) {
  try {
    local?.removeItem(K.save(room));
  } catch {
    /* ignore */
  }
}
