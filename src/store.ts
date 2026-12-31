// App store: network session, replicated game state, and local UI state.

import { create } from 'zustand';
import type { Action } from './game/actions';
import { HostEngine, prepareResume } from './game/host';
import { skipAway } from './game/clock';
import { createInitialState, reduce } from './game/reducer';
import { cryptoRng } from './game/resolve';
import type { CardId, DieId, GameState, PileZone, PlayerId } from './game/types';
import { NetClient, NetHost, type NetStatus } from './net/peer';
import { newRoomCode, type Ban, type Watcher } from './net/protocol';
import type { NetLink } from './net/latency';
import type { TableTheme } from './game/geometry';
import { isMobile } from './mobile';
import { adoptSeat, clientId, closedAt, hostToken, loadActive, loadBans, loadGame, loadPrefs, markClosed, saveActive, saveBans, saveGame, savePrefs, seatId } from './storage';
import type { HostSave } from './storage';
import { BotDriver } from './bot/driver';
import { loadBotSettings, makeProvider } from './bot/providers';
import { findToken, toCardDef } from './deck/scryfall';
import type { Deck } from './game/types';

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
  /** The submenu takes the menu's place when clicked, for lists too long to fly out. */
  replace?: boolean;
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
  /** Watching without a seat: everything but the chat is read-only. */
  spectating: boolean;
  /** The names of everyone spectating this table. */
  watching: string[];
  /** Host only: the same people, with what they ask for, and who isn't let in. */
  watchers: Watcher[];
  bans: Ban[];
  /** While spectating: the AI player whose seat we've asked the host for. */
  askedSeat: PlayerId | null;
  /** How far the host's clock is ahead of this one, ms. */
  clockSkew: number;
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
  /** `card` is shown above the items on touch screens (null def: face hidden from you). */
  menu: { x: number; y: number; items: MenuItem[]; card?: { id?: CardId; defId: string | null; transformed?: boolean } } | null;
  prompt: NumberPrompt | null;
  /** The token side panel, open for making tokens under `controller`. */
  tokenPanel: { controller: PlayerId } | null;
  snap: boolean;
  showLog: boolean;
  acrossTable: boolean;
  tableTheme: TableTheme;
  /** Animate the tavern painting (ui/TableLife.tsx). */
  tableMotion: boolean;
  sounds: boolean;
  /** The tavern's own sounds (ui/roomSound.ts), and how loud, 0 to 1. */
  ambience: boolean;
  ambienceVolume: number;
  showHelp: boolean;
  /** The rules glossary: null when closed, otherwise the search it opened with. */
  glossary: string | null;
  showSettings: boolean;
  /** Host only: what each AI player is doing right now ("thinking…"). */
  botStatus: Record<PlayerId, string>;
  /** Host only: AI players hold off until resumed. */
  botsPaused: boolean;
  /** A table flip playing right now (see ui/TableFlip.tsx). */
  flipFx: { by: PlayerId | null; id: number } | null;
  focusRequest: { player: PlayerId | 'all'; n: number } | null;

  hostGame(name: string, resume?: HostSave): void;
  joinGame(code: string, name: string, spectate?: boolean): void;
  /**
   * Go back to a table: the one this tab was in before a reload (`'reload'`),
   * or the last one from Home (`'last'`). Returns false when there's nothing to rejoin.
   */
  rejoin(which: 'reload' | 'last', name?: string): boolean;
  leave(): void;
  dispatch(action: Action): void;
  toast(text: string, kind?: Toast['kind']): void;
  set(partial: Partial<Store>): void;
  focus(player: PlayerId | 'all'): void;
}

let host: NetHost | null = null;
let client: NetClient | null = null;
let bots: BotDriver | null = null;

/**
 * Host only: run an action as one of this table's AI players. Returns null on
 * success or the reason it was refused (for the bot to read).
 */
export function actAsBot(botId: PlayerId, action: Action, play?: string): string | null {
  return host ? host.runAs(botId, action, play) : 'Only the host can run AI players';
}

/** Host only: the AI play that can be taken back right now, if any. */
export const lastBotPlay = () => bots?.lastPlay() ?? null;

export function takeBackBotPlay() {
  const err = bots?.takeBack();
  if (err) useStore.getState().toast(err);
}

/** Where the configured model runs, for the notice every player sees. */
export function botVia(): string {
  const p = makeProvider(loadBotSettings());
  if (typeof p === 'string') return 'an AI model';
  return p.local ? "the host's computer" : p.label;
}

/** Host only: seat an AI player, optionally with a deck. Returns an error or null. */
export function addBot(name: string, deck: Deck | null): string | null {
  const s = useStore.getState();
  if (!host || !s.game) return 'Only the host can add AI players';
  const before = new Set(s.game.order);
  s.dispatch({ type: 'addBot', name, via: botVia() });
  const id = useStore.getState().game?.order.find((p) => !before.has(p));
  if (!id) return 'The AI player could not join';
  return deck ? actAsBot(id, { type: 'setDeck', deck }) : null;
}

/** Host only: send a spectator away, for good with `ban`. */
export const removeWatcher = (id: number, ban = false) => host?.removeWatcher(id, ban);

/** Host only: let someone banned from this table back in. */
export const unban = (key: string) => host?.unban(key);

/** Host only: may this spectator have the AI player's seat they asked for? */
export const answerSeat = (id: number, yes: boolean) => host?.answerSeat(id, yes);

/** While spectating: ask the host for an AI player's seat, or (null) stop asking. */
export function askSeat(player: PlayerId | null) {
  if (!client || !useStore.getState().spectating) return;
  useStore.setState({ askedSeat: player });
  client.askSeat(player);
}

/** Re-check what the AI players owe (after resuming or changing AI settings). */
export function pokeBots() {
  bots?.poke();
}
let toastId = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: (() => void) | null = null;

/** Write a waiting autosave now (the page is going away, e.g. a reload). */
export function flushSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  pendingSave?.();
  pendingSave = null;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', () => {
    flushSave();
    const { role, code } = useStore.getState();
    if (role === 'host' && code) markClosed(code);
  });

const prefs = loadPrefs();

/** What's remembered for next time as soon as it changes. */
const KEPT = ['snap', 'showLog', 'acrossTable', 'sounds', 'ambience', 'ambienceVolume', 'tableTheme', 'tableMotion'];

export const useStore = create<Store>((set, get) => {
  const autosave = (code: string, state: GameState) => {
    if (saveTimer) clearTimeout(saveTimer);
    pendingSave = () => saveGame(code, state);
    saveTimer = setTimeout(flushSave, 500);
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
    watchers: [],
    bans: [],
    askedSeat: null,
    clockSkew: 0,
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
    showLog: prefs.showLog && !isMobile(), // on a phone it covers the table
    acrossTable: prefs.acrossTable,
    tableTheme: prefs.tableTheme,
    tableMotion: prefs.tableMotion,
    sounds: prefs.sounds,
    ambience: prefs.ambience,
    ambienceVolume: prefs.ambienceVolume,
    showHelp: false,
    glossary: null,
    showSettings: false,
    flipFx: null,
    focusRequest: null,
    botStatus: {},
    botsPaused: false,

    hostGame(name, resume) {
      get().leave();
      const code = resume?.room ?? newRoomCode();
      // resuming (maybe in another tab): the host seat is local, so just re-key the save
      const fixed: GameState = resume ? skipAway(prepareResume(resume.state), closedAt(resume), Date.now()) : createInitialState(name, loadPrefs().gameDefaults);
      const engine = new HostEngine(fixed, cryptoRng);
      const bans = loadBans(code);
      host = new NetHost(
        code,
        engine,
        {
        onState: (s) => {
          set({ game: s });
          autosave(code, s);
        },
        onStatus: (status, msg) => set({ status, statusMsg: msg ?? null }),
        onPresence: (online, watching) => set({ online, watching }),
        onWatchers: (watchers, bans) => {
          if (bans !== get().bans) saveBans(code, bans);
          set({ watchers, bans });
        },
        onNet: (net) => set({ net }),
        onError: (m) => get().toast(m),
        },
        hostToken(code),
        bans,
      );
      set({ role: 'host', code, me: fixed.hostId, game: fixed, online: [fixed.hostId], bans, selection: [] });
      savePrefs({ name, lastRoom: { code, role: 'host', clientId: clientId() } });
      saveActive({ code, role: 'host' });
      saveGame(code, fixed);
      host.start();
      bots = new BotDriver({
        getState: () => get().game,
        subscribe: (fn) => useStore.subscribe((s, prev) => s.game !== prev.game && fn()),
        act: actAsBot,
        lastPlay: () => host?.lastPlay() ?? null,
        takeBack: (what) => host?.takeBack(what) ?? null,
        provider: () => makeProvider(loadBotSettings()),
        reactions: () => loadBotSettings().reactions,
        findToken: async (name) => {
          const c = await findToken(name);
          return c ? toCardDef(c) : null;
        },
        paused: () => get().botsPaused,
        onStatus: (bot, status) =>
          set((s) => {
            const botStatus = { ...s.botStatus };
            if (status) botStatus[bot] = status;
            else delete botStatus[bot];
            return { botStatus };
          }),
        onError: (m) => get().toast(m),
        trace: (bot, line) => console.info(`[AI ${bot}] ${line}`),
      });
      bots.start();
      get().focus('all');
    },

    joinGame(code, name, spectate = false) {
      get().leave();
      // the same identity for this room from any tab, so the seat can be reclaimed
      const id = seatId(code);
      client = new NetClient(code, id, name, {
        onWelcome: (you, state, online, watching, clockSkew) => {
          const first = get().game === null;
          const seated = you !== null && get().spectating;
          set({ me: you, game: state, online, watching, spectating: you === null, askedSeat: null, clockSkew });
          if (first) get().focus('all');
          if (!seated) return;
          // the host gave us an AI player's seat: a reload comes back to it, not to watching
          savePrefs({ lastRoom: { code, role: 'client', clientId: id } });
          saveActive({ code, role: 'client' });
          get().focus(you);
          get().toast(`You're playing now: this seat is yours`, 'info');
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
        onSeatDenied: (m) => {
          set({ askedSeat: null });
          get().toast(m, 'info');
        },
        onRejected: (m) => {
          get().leave(); // also forgets the active room, so a reload doesn't knock again
          get().toast(m);
        },
      }, spectate);
      set({ role: 'client', code, game: null, me: null, selection: [], spectating: spectate });
      savePrefs({ name, lastRoom: { code, role: 'client', clientId: id, ...(spectate ? { spectate: true } : {}) } });
      saveActive({ code, role: 'client', ...(spectate ? { spectate: true } : {}) });
      client.start();
    },

    rejoin(which, name = loadPrefs().name) {
      const room = which === 'reload' ? loadActive() : loadPrefs().lastRoom;
      if (!room || !name.trim()) return false;
      if (room.role === 'host') {
        const save = loadGame(room.code);
        if (!save) return false;
        get().hostGame(name.trim(), save);
      } else {
        // saves from before per-room seats kept the identity only in lastRoom
        const legacy = (room as { clientId?: unknown }).clientId;
        if (typeof legacy === 'string' && legacy) adoptSeat(room.code, legacy);
        get().joinGame(room.code, name.trim(), !!room.spectate);
      }
      return true;
    },

    leave() {
      const { role, code: left } = get();
      if (role === 'host' && left) markClosed(left);
      bots?.stop();
      bots = null;
      host?.close();
      client?.close();
      host = client = null;
      saveActive(null);
      set({ role: 'none', code: null, game: null, me: null, net: {}, hostSilent: false, spectating: false, watching: [], watchers: [], bans: [], askedSeat: null, clockSkew: 0, botStatus: {}, botsPaused: false, status: 'closed', statusMsg: null, viewer: null, menu: null });
    },

    dispatch(action) {
      // spectators can only chat; the UI hides the other controls, so stray hotkeys just do nothing
      if (get().spectating && action.type !== 'chat') return;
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
      if (partial.botsPaused === false) pokeBots();
      if (KEPT.some((k) => k in partial)) {
        const { snap, showLog, acrossTable, sounds, ambience, ambienceVolume, tableTheme, tableMotion } = get();
        savePrefs({ snap, showLog, acrossTable, sounds, ambience, ambienceVolume, tableTheme, tableMotion });
      }
    },

    focus(player) {
      set((s) => ({ focusRequest: { player, n: (s.focusRequest?.n ?? 0) + 1 } }));
    },
  };
});

/** Convenience: dispatch without subscribing. */
export const dispatch = (a: Action) => useStore.getState().dispatch(a);
