// App store: network session, replicated game state, and local UI state.

import { create } from 'zustand';
import type { Action } from './game/actions';
import { HostEngine, prepareResume } from './game/host';
import { createInitialState, reduce } from './game/reducer';
import { cryptoRng } from './game/resolve';
import type { CardId, DieId, GameState, PileZone, PlayerId } from './game/types';
import { NetClient, NetHost, type NetStatus } from './net/peer';
import { newRoomCode } from './net/protocol';
import type { NetLink } from './net/latency';
import type { TableTheme } from './game/geometry';
import { clientId, loadPrefs, saveGame, savePrefs } from './storage';

export type ViewerMode = 'view' | 'scry' | 'surveil' | 'search' | 'look';

export interface Viewer {
  owner: PlayerId;
  zone: PileZone;
  mode: ViewerMode;
  /** For scry/surveil/look: how many cards from the top. */
  n?: number;
  /** Cards captured when the viewer opened (so scry doesn't reveal new top cards). */
  cardIds?: CardId[];
}

export interface MenuItem {
  label: string;
  hint?: string;
  onClick?: () => void;
  submenu?: MenuItem[];
  disabled?: boolean;
  divider?: boolean;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'error' | 'info';
}

export interface Preview {
  defId: string;
  transformed?: boolean;
  /** Only the owner/controller sees face-down cards in preview. */
  faceDown?: boolean;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface NumberPrompt {
  title: string;
  /** Starting value; leave out for an empty box. */
  value?: number;
  onSubmit: (n: number) => void;
}

interface Store {
  role: 'none' | 'host' | 'client';
  code: string | null;
  status: NetStatus;
  statusMsg: string | null;
  me: PlayerId | null;
  game: GameState | null;
  online: PlayerId[];
  /** Watching without a seat: everything is read-only. */
  spectating: boolean;
  /** The names of everyone spectating this table. */
  watching: string[];
  /** Each guest's link to the host (the host's own seat has none). */
  net: Record<PlayerId, NetLink>;
  /** Client only: nothing heard from the host for a while. */
  hostSilent: boolean;
  toasts: Toast[];

  camera: Camera;
  selection: CardId[];
  preview: Preview | null;
  hoverCard: CardId | null;
  /** The table die under the pointer, for its hotkeys. */
  hoverDie: DieId | null;
  viewer: Viewer | null;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  prompt: NumberPrompt | null;
  /** The token side panel, open for making tokens under `controller`. */
  tokenPanel: { controller: PlayerId } | null;
  snap: boolean;
  showLog: boolean;
  acrossTable: boolean;
  tableTheme: TableTheme;
  sounds: boolean;
  showHelp: boolean;
  /** The rules glossary: null when closed, otherwise the search it opened with. */
  glossary: string | null;
  showSettings: boolean;
  /** A table flip playing right now (see ui/TableFlip.tsx). */
  flipFx: { by: PlayerId | null; id: number } | null;
  focusRequest: { player: PlayerId | 'all'; n: number } | null;

  hostGame(name: string, resume?: { code: string; state: GameState }): void;
  joinGame(code: string, name: string, spectate?: boolean): void;
  leave(): void;
  dispatch(action: Action): void;
  toast(text: string, kind?: Toast['kind']): void;
  set(partial: Partial<Store>): void;
  focus(player: PlayerId | 'all'): void;
}

let host: NetHost | null = null;
let client: NetClient | null = null;
let toastId = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const prefs = loadPrefs();

export const useStore = create<Store>((set, get) => {
  const autosave = (code: string, state: GameState) => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveGame(code, state), 500);
  };

  return {
    role: 'none',
    code: null,
    status: 'closed',
    statusMsg: null,
    me: null,
    game: null,
    online: [],
    spectating: false,
    watching: [],
    net: {},
    hostSilent: false,
    toasts: [],

    camera: { x: 0, y: 0, zoom: 0.5 },
    selection: [],
    preview: null,
    hoverCard: null,
    hoverDie: null,
    viewer: null,
    menu: null,
    prompt: null,
    tokenPanel: null,
    snap: prefs.snap,
    showLog: prefs.showLog,
    acrossTable: prefs.acrossTable,
    tableTheme: prefs.tableTheme,
    sounds: prefs.sounds,
    showHelp: false,
    glossary: null,
    showSettings: false,
    flipFx: null,
    focusRequest: null,

    hostGame(name, resume) {
      get().leave();
      const code = resume?.code ?? newRoomCode();
      // resuming (maybe in another tab): the host seat is local, so just re-key the save
      const fixed: GameState = resume ? prepareResume(resume.state) : createInitialState(name, loadPrefs().gameDefaults);
      const engine = new HostEngine(fixed, cryptoRng);
      host = new NetHost(code, engine, {
        onState: (s) => {
          set({ game: s });
          autosave(code, s);
        },
        onStatus: (status, msg) => set({ status, statusMsg: msg ?? null }),
        onPresence: (online, watching) => set({ online, watching }),
        onNet: (net) => set({ net }),
        onError: (m) => get().toast(m),
      });
      set({ role: 'host', code, me: fixed.hostId, game: fixed, online: [fixed.hostId], selection: [] });
      savePrefs({ name, lastRoom: { code, role: 'host', clientId: clientId() } });
      saveGame(code, fixed);
      host.start();
      get().focus('all');
    },

    joinGame(code, name, spectate = false) {
      get().leave();
      client = new NetClient(code, clientId(), name, {
        onWelcome: (you, state, online, watching) => {
          const first = get().game === null;
          set({ me: spectate ? null : you, game: state, online, watching });
          if (first) get().focus('all');
        },
        onAction: (env) => {
          const g = get().game;
          if (!g) return;
          if (env.seq !== g.seq + 1) {
            if (env.seq > g.seq + 1) client?.resync();
            return;
          }
          try {
            set({ game: reduce(g, env) });
          } catch (e) {
            console.error('Desync applying action', env, e);
            client?.resync();
          }
        },
        onSnapshot: (state) => set({ game: state }),
        onPresence: (online, watching) => set({ online, watching }),
        onNet: (net) => set({ net }),
        onHostSilent: (hostSilent) => set({ hostSilent }),
        onStatus: (status, msg) => set({ status, statusMsg: msg ?? null }),
        onError: (m) => get().toast(m),
        onRejected: (m) => {
          get().leave();
          get().toast(m);
        },
      }, spectate);
      set({ role: 'client', code, game: null, me: null, selection: [], spectating: spectate });
      savePrefs({ name, lastRoom: { code, role: 'client', clientId: clientId(), ...(spectate ? { spectate: true } : {}) } });
      client.start();
    },

    leave() {
      host?.close();
      client?.close();
      host = client = null;
      set({ role: 'none', code: null, game: null, me: null, net: {}, hostSilent: false, spectating: false, watching: [], status: 'closed', statusMsg: null, viewer: null, menu: null });
    },

    dispatch(action) {
      // spectators can't change anything; the UI hides the controls, so stray hotkeys just do nothing
      if (get().spectating) return;
      if (host) host.dispatch(action);
      else if (client) client.dispatch(action);
    },

    toast(text, kind = 'error') {
      const id = ++toastId;
      set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
      setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 4000);
    },

    set(partial) {
      set(partial);
      if ('snap' in partial || 'showLog' in partial || 'acrossTable' in partial || 'sounds' in partial || 'tableTheme' in partial) {
        const { snap, showLog, acrossTable, sounds, tableTheme } = get();
        savePrefs({ snap, showLog, acrossTable, sounds, tableTheme });
      }
    },

    focus(player) {
      set((s) => ({ focusRequest: { player, n: (s.focusRequest?.n ?? 0) + 1 } }));
    },
  };
});

/** Convenience: dispatch without subscribing. */
export const dispatch = (a: Action) => useStore.getState().dispatch(a);
