// PeerJS transport. The host owns the authoritative HostEngine; clients send
// intents and apply the host's resolved actions. Signaling uses the free
// public PeerJS broker; game traffic is direct WebRTC between browsers.

import Peer, { type DataConnection } from 'peerjs';
import { ActionError, type Action, type ActionEnvelope } from '../game/actions';
import type { HostEngine, HostResult } from '../game/host';
import type { GameState, PlayerId } from '../game/types';
import { DEAD_MISSES, HOST_DEAD_MS, HOST_SILENT_MS, LinkTracker, PING_INTERVAL_MS, readRoute, sanitizeLinks, type NetLink } from './latency';
import {
  attemptOf,
  backoff,
  HOST_RX_LIMITS,
  isClientId,
  looksLikeEnvelope,
  looksLikeState,
  MAX_WATCHERS,
  messageCost,
  messageText,
  PEER_PREFIX,
  Receiver,
  sanitizeOnline,
  sanitizeWatching,
  seatKeyOf,
  send,
  type Ban,
  type ClientMsg,
  type HostMsg,
  type Watcher,
} from './protocol';

export type NetStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

const PEER_OPTS = { debug: 1 } as const;

/** Open data connections the host accepts at once (seats are capped separately). */
const MAX_CONNECTIONS = 12;
/** A connection must say hello this quickly or it is dropped. */
const HELLO_TIMEOUT_MS = 10_000;
/** Host retries for the signaling server: 2 s, 4 s, 8 s, then every 10 s, forever. */
const HOST_RETRY_BASE_MS = 2000;
const HOST_RETRY_MAX_MS = 10_000;
/** Guest retries: 1 s, 2 s, 4 s, then every 5 s, forever. */
const CLIENT_RETRY_BASE_MS = 1000;
const CLIENT_RETRY_MAX_MS = 5000;
/** A connection attempt that hasn't been welcomed this quickly is abandoned and retried. */
export const CONNECT_TIMEOUT_MS = 8000;
/** PeerJS errors about the signaling server, not about a connection to another peer. */
const SIGNALING_ERRORS = new Set(['network', 'disconnected', 'server-error', 'socket-error', 'socket-closed']);
const WATCHING = "You're watching. Chat all you like, or ask to take over an AI player's seat to play";
const BANNED = "The host doesn't want you back at this table";
/** Most characters in a hello's session id. */
const MAX_SESSION = 40;
/** Per-connection token bucket: bursts of 40 messages, 10/second sustained. */
const RATE_BURST = 40;
const RATE_PER_SEC = 10;
/** A guest that asks for the whole state again waits this long after the last copy. */
export const RESYNC_GAP_MS = 2000;
/** Most people one table keeps out; the oldest is let back in beyond that. */
const MAX_BANS = 100;
/** Connections being told "busy" at once; any more are closed without a word. */
const MAX_BUSY = 8;
/**
 * The only PeerJS serialization this app uses. The connecting side picks it, and
 * the others reassemble or parse data inside PeerJS with no size limit, before
 * our Receiver sees it. So the host refuses anything else.
 */
const SERIALIZATION = 'raw';

interface ConnInfo {
  player: PlayerId | null;
  /** A spectator's name: they get every update and can chat, but can't act. */
  watcher: string | null;
  /** What the host's own page calls this connection by. */
  id: number;
  /** A spectator's seat key, for a ban or a seat, and the AI player's seat they've asked for. */
  key: string;
  asks: PlayerId | null;
  /** hello is accepted once per connection. */
  greeted: boolean;
  /** The client session that opened this connection, and which of its attempts this is. */
  session: string;
  attempt: number;
  tokens: number;
  refilled: number;
  warned: boolean;
  /** When this guest last got the whole state for asking, and the copy it's waiting for. */
  synced: number;
  syncTimer: ReturnType<typeof setTimeout> | null;
  link: LinkTracker;
}

/** Has this connection finished joining, as a player or a spectator? */
const joined = (info: ConnInfo) => info.player !== null || info.watcher !== null;

/** Re-read each connection's route (direct or relayed) every this many pings. */
const ROUTE_EVERY = 5;

// ---------------------------------------------------------------- host

export interface HostCallbacks {
  onState(state: GameState): void;
  onStatus(status: NetStatus, message?: string): void;
  onPresence(online: PlayerId[], watching: string[]): void;
  /** Who's watching and what they ask for, and who isn't let in, whenever either changes. */
  onWatchers(watchers: Watcher[], bans: Ban[]): void;
  onNet(links: Record<PlayerId, NetLink>): void;
  onError(message: string): void;
}

export class NetHost {
  private peer: Peer | null = null;
  private conns = new Map<DataConnection, ConnInfo>();
  private closed = false;
  /** Signaling failures in a row, for the backoff. */
  private failures = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingSeq = 0;
  /** Connections turned away with "busy" that haven't closed yet. */
  private busy = 0;
  private ids = 0;

  constructor(
    readonly code: string,
    readonly engine: HostEngine,
    private cb: HostCallbacks,
    /**
     * The PeerJS token this browser always hosts this room with. The signaling
     * server hands a taken id to a socket with the matching token, so a reload
     * gets the room code back at once instead of waiting for the old one to expire.
     */
    private token?: string,
    private bans: Ban[] = [],
  ) {}

  start() {
    this.cb.onStatus('connecting');
    this.openPeer();
    if (!this.pingTimer) this.pingTimer = setInterval(() => this.pingAll(), PING_INTERVAL_MS);
  }

  private openPeer() {
    if (this.closed) return;
    const peer = new Peer(PEER_PREFIX + this.code, this.token ? { ...PEER_OPTS, token: this.token } : PEER_OPTS);
    this.peer = peer;
    peer.on('open', () => {
      if (peer !== this.peer) return;
      this.failures = 0;
      this.cb.onStatus('connected');
      this.cb.onPresence(this.online(), this.watching());
      this.tellWatchers();
    });
    peer.on('connection', (conn) => (peer === this.peer ? this.accept(conn) : conn.close()));
    // nobody calls anybody here; PeerJS has already set up a connection for it
    peer.on('call', (call) => call.close());
    // lost the signaling server; existing data channels keep working while we get it back
    peer.on('disconnected', () => peer === this.peer && this.scheduleRestart());
    peer.on('error', (err) => {
      if (peer !== this.peer) return;
      const type = (err as { type?: string }).type;
      if (type === 'peer-unavailable') return;
      if (peer.open) {
        this.cb.onStatus('connected', String(err.message ?? err));
        return;
      }
      // our previous session (e.g. before a refresh) may still hold the id for a while
      const msg = type === 'unavailable-id' ? 'Reclaiming room code…' : type === 'network' ? 'Offline — retrying…' : `${String(err.message ?? err)} — retrying…`;
      this.cb.onStatus('reconnecting', msg);
      this.scheduleRestart();
    });
  }

  /**
   * Get the signaling server back, however long it takes. A peer that opened
   * before is only disconnected and reconnects with its id (keeping its data
   * channels); one that never opened was destroyed by PeerJS and is made anew.
   */
  private scheduleRestart() {
    if (this.closed || this.restartTimer) return;
    const delay = backoff(this.failures++, HOST_RETRY_BASE_MS, HOST_RETRY_MAX_MS);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      const peer = this.peer;
      if (this.closed || !peer) return;
      if (peer.destroyed) this.openPeer();
      else if (peer.disconnected) peer.reconnect();
      // otherwise it is open, or still connecting and will report back
    }, delay);
  }

  close() {
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.pingTimer = this.restartTimer = null;
    this.peer?.destroy();
    this.cb.onStatus('closed');
  }

  /** The host's own player issues actions through here. */
  dispatch(action: Action) {
    this.run(this.engine.state.hostId, action, null);
  }

  /**
   * Act for one of this table's AI players. Only the host's own code calls this;
   * a connection's actions always run as the seat it claimed. Returns an error
   * message instead of throwing, for the bot to read.
   */
  runAs(botId: PlayerId, action: Action, play?: string): string | null {
    if (!this.engine.state.players[botId]?.bot) return 'Not an AI player';
    return this.attempt(() => this.engine.apply(botId, action, play));
  }

  /** The AI play that can still be taken back, or null. */
  lastPlay(): string | null {
    return this.engine.lastPlay();
  }

  /** Take back an AI player's last play. Returns null on success. */
  takeBack(what: string): string | null {
    return this.attempt(() => this.engine.takeBack(what));
  }

  private attempt(run: () => HostResult): string | null {
    try {
      this.broadcast(run());
      this.cb.onState(this.engine.state);
      return null;
    } catch (e) {
      if (!(e instanceof ActionError)) console.error(e);
      return e instanceof ActionError ? e.message : 'Something went wrong';
    }
  }

  online(): PlayerId[] {
    const ids = new Set<PlayerId>([this.engine.state.hostId]);
    // AI players live in the host's tab, so they're here whenever the host is
    for (const p of Object.values(this.engine.state.players)) if (p.bot) ids.add(p.id);
    for (const info of this.conns.values()) if (info.player) ids.add(info.player);
    return [...ids];
  }

  /** Spectators' names, in the order they arrived. */
  watching(): string[] {
    return [...this.conns.values()].filter((i) => i.watcher !== null).map((i) => i.watcher!);
  }

  private accept(conn: DataConnection) {
    if (conn.serialization !== SERIALIZATION) return conn.close();
    if (this.conns.size >= MAX_CONNECTIONS) this.pruneDead();
    if (this.conns.size >= MAX_CONNECTIONS) return this.turnAway(conn);
    this.conns.set(conn, { player: null, watcher: null, id: ++this.ids, key: '', asks: null, greeted: false, session: '', attempt: 0, tokens: RATE_BURST, refilled: Date.now(), warned: false, synced: -Infinity, syncTimer: null, link: new LinkTracker() });
    const rx = new Receiver<ClientMsg>((msg) => this.onMessage(conn, msg), HOST_RX_LIMITS);
    conn.on('data', (data) => rx.push(data));
    setTimeout(() => {
      const info = this.conns.get(conn);
      if (!info || joined(info)) return;
      this.conns.delete(conn);
      conn.close();
    }, HELLO_TIMEOUT_MS);
    const drop = () => {
      if (!this.conns.has(conn)) return;
      this.conns.delete(conn);
      this.presence();
    };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  /** No room: say so, and close it even if it never opens (an open attempt holds memory too). */
  private turnAway(conn: DataConnection) {
    if (this.busy >= MAX_BUSY) return conn.close();
    this.busy++;
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      this.busy--;
      conn.close();
    };
    conn.on('open', () => {
      send(conn, { t: 'reject', message: 'The table is busy — trying again…', retry: true });
      setTimeout(end, 500);
    });
    conn.on('close', end);
    conn.on('error', end);
    setTimeout(end, HELLO_TIMEOUT_MS);
  }

  /** Send the whole state to a guest that asked, at most once per RESYNC_GAP_MS. A request that comes too soon is answered late, never dropped. */
  private resync(conn: DataConnection, info: ConnInfo) {
    if (info.syncTimer) return;
    const go = () => {
      info.syncTimer = null;
      if (!this.conns.has(conn)) return;
      info.synced = Date.now();
      send(conn, { t: 'snapshot', state: this.engine.state });
    };
    const wait = info.synced + RESYNC_GAP_MS - Date.now();
    if (wait <= 0) go();
    else info.syncTimer = setTimeout(go, wait);
  }

  /** Token bucket per connection; floods are dropped with one warning. */
  private allow(info: ConnInfo, conn: DataConnection, cost: number): boolean {
    const now = Date.now();
    info.tokens = Math.min(RATE_BURST, info.tokens + ((now - info.refilled) / 1000) * RATE_PER_SEC);
    info.refilled = now;
    if (info.tokens >= cost) {
      info.tokens -= cost;
      info.warned = false;
      return true;
    }
    if (!info.warned) send(conn, { t: 'error', message: 'Slow down — too many actions at once' });
    info.warned = true;
    return false;
  }

  private onMessage(conn: DataConnection, msg: ClientMsg) {
    const info = this.conns.get(conn);
    if (!info) return;
    // echoes skip the rate limit (a busy guest shouldn't look laggy); unknown ids are ignored
    if (msg.t === 'pong') {
      info.link.pong((msg as { id?: unknown }).id, performance.now());
      return;
    }
    if (!this.allow(info, conn, messageCost(msg))) return;
    switch (msg.t) {
      case 'hello': {
        if (info.greeted) return;
        info.greeted = true;
        const { clientId, name, spectate, session, attempt } = msg as { clientId?: unknown; name?: unknown; spectate?: unknown; session?: unknown; attempt?: unknown };
        if (!isClientId(clientId)) return this.reject(conn, 'Could not join');
        info.session = typeof session === 'string' ? session.slice(0, MAX_SESSION) : '';
        info.attempt = attemptOf(attempt);
        if (spectate === true) return void this.watch(conn, clientId, typeof name === 'string' ? name : '');
        void this.hello(conn, clientId, typeof name === 'string' ? name : '');
        return;
      }
      case 'intent':
        // the action is untrusted; HostEngine validates it
        if (info.player) this.run(info.player, (msg as { action?: unknown }).action, conn);
        else if (info.watcher !== null) this.watcherIntent(info.watcher, (msg as { action?: unknown }).action, conn);
        return;
      case 'askSeat':
        if (info.watcher !== null) this.asked(conn, info, (msg as { seat?: unknown }).seat);
        return;
      case 'resync':
        if (joined(info)) this.resync(conn, info);
        return;
    }
  }

  private reject(conn: DataConnection, message: string, retry = false) {
    this.conns.delete(conn);
    send(conn, { t: 'reject', message, ...(retry ? { retry: true } : {}) });
    setTimeout(() => conn.close(), 500);
    this.presence();
  }

  /** A spectator: no seat, nothing in the game state, just the updates. */
  private async watch(conn: DataConnection, clientId: string, rawName: string) {
    const key = await seatKeyOf(clientId);
    if (!this.conns.has(conn)) return; // dropped while hashing
    const own = Object.values(this.engine.state.players).find((p) => p.seatKey === key);
    // someone who has a seat and isn't in it: watching would leave it empty for good
    if (own && ![...this.conns.values()].some((i) => i.player === own.id)) {
      if (this.engine.state.phase !== 'lobby') return this.seat(conn, own.id);
      this.run(this.engine.state.hostId, { type: 'kick', player: own.id }, conn); // nothing to lose yet, so it's free again
    }
    if (this.banned(key)) return this.reject(conn, BANNED);
    const watchers = [...this.conns.values()].filter((i) => i.watcher !== null).length;
    if (watchers >= MAX_WATCHERS) return this.reject(conn, 'Too many people are already watching this table');
    const info = this.conns.get(conn)!;
    info.watcher = rawName.trim().slice(0, 24) || 'Someone';
    info.key = key;
    send(conn, { t: 'welcome', you: null, state: this.engine.state, online: this.online(), watching: this.watching(), now: Date.now() });
    this.presence();
  }

  /** All a spectator can do is chat, under the name they came in with. */
  private watcherIntent(name: string, raw: unknown, conn: DataConnection) {
    const { type, text } = (raw ?? {}) as { type?: unknown; text?: unknown };
    if (type === 'chat') this.run(null, { type: 'watcherChat', name, text }, conn);
    else send(conn, { t: 'error', message: WATCHING });
  }

  private banned(key: string): boolean {
    return this.bans.some((b) => b.key === key);
  }

  /** A spectator wants an AI player's seat. The host decides (`answerSeat`). */
  private asked(conn: DataConnection, info: ConnInfo, seat: unknown) {
    const p = typeof seat === 'string' && Object.hasOwn(this.engine.state.players, seat) ? this.engine.state.players[seat] : null;
    if (seat !== null && !p?.bot) return send(conn, { t: 'seatDenied', message: "That seat isn't an AI player's" });
    info.asks = p?.id ?? null;
    this.tellWatchers();
  }

  private find(id: number): [DataConnection, ConnInfo] | null {
    return [...this.conns].find(([, i]) => i.id === id && i.watcher !== null) ?? null;
  }

  /** The host's answer to a spectator who asked for an AI player's seat. */
  answerSeat(id: number, yes: boolean) {
    const [conn, info] = this.find(id) ?? [];
    if (!conn || !info || info.asks === null) return;
    const seat = info.asks;
    info.asks = null;
    let denied = 'The host said no to you taking over that seat';
    if (yes) {
      try {
        const res = this.engine.apply(null, { type: 'takeSeat', player: seat, seatKey: info.key, name: info.watcher });
        this.broadcast(res);
        info.watcher = null;
        info.player = seat;
        send(conn, { t: 'welcome', you: seat, state: this.engine.state, online: this.online(), watching: this.watching(), now: Date.now() });
        this.cb.onState(this.engine.state);
        return this.presence(); // which turns down anyone else who asked for it
      } catch (e) {
        if (!(e instanceof ActionError)) console.error(e);
        denied = "You can't take over that seat right now";
        this.cb.onError(e instanceof ActionError ? e.message : 'Something went wrong');
      }
    }
    send(conn, { t: 'seatDenied', message: denied });
    this.tellWatchers();
  }

  /** Send a spectator away. They can come back, unless they're banned: then this browser can't join or watch this table again. */
  removeWatcher(id: number, ban = false) {
    const [conn, info] = this.find(id) ?? [];
    if (!conn || !info) return;
    if (!ban) return this.reject(conn, 'The host removed you from the table');
    if (!this.banned(info.key)) this.bans = [...this.bans, { key: info.key, name: info.watcher! }].slice(-MAX_BANS);
    // all their tabs
    for (const [c, i] of [...this.conns]) if (i.watcher !== null && i.key === info.key) this.reject(c, BANNED);
  }

  unban(key: string) {
    this.bans = this.bans.filter((b) => b.key !== key);
    this.tellWatchers();
  }

  /** Tell the host's own page who's watching, dropping requests for seats that aren't an AI player's any more. */
  private tellWatchers() {
    const list: Watcher[] = [];
    for (const [c, i] of this.conns) {
      if (i.watcher === null) continue;
      if (i.asks !== null && !this.engine.state.players[i.asks]?.bot) {
        i.asks = null;
        send(c, { t: 'seatDenied', message: 'That seat is taken now' });
      }
      list.push({ id: i.id, name: i.watcher, asks: i.asks });
    }
    this.cb.onWatchers(list, this.bans);
  }

  private async hello(conn: DataConnection, clientId: string, name: string) {
    const seatKey = await seatKeyOf(clientId);
    if (!this.conns.has(conn)) return; // dropped while hashing
    const find = () => Object.values(this.engine.state.players).find((p) => p.seatKey === seatKey);
    let player = find();
    if (!player) {
      if (this.banned(seatKey)) return this.reject(conn, BANNED);
      try {
        this.broadcast(this.engine.apply(null, { type: 'join', seatKey, name }));
      } catch (e) {
        return this.reject(conn, e instanceof ActionError ? e.message : 'Could not join');
      }
      player = find()!;
      this.cb.onState(this.engine.state);
    }
    this.seat(conn, player.id);
  }

  /** Link this connection to its seat, in place of any older one. */
  private seat(conn: DataConnection, id: PlayerId) {
    // the host's seat is only ever driven locally (it has no claimable key, but be explicit)
    if (id === this.engine.state.hostId) return this.reject(conn, 'Could not join');
    const mine = this.conns.get(conn)!;
    const sameSession = (other: ConnInfo) => mine.session !== '' && other.session === mine.session;
    // a late hello from an older attempt of the same session must not unseat the newer one
    for (const [c, other] of this.conns)
      if (c !== conn && other.player === id && sameSession(other) && other.attempt > mine.attempt)
        return this.reject(conn, 'Replaced by a newer connection', true);
    // otherwise the newest arrival wins: a reconnect replaces its old link, a second tab replaces the first
    for (const [c, other] of this.conns) {
      if (other.player !== id || c === conn) continue;
      this.conns.delete(c);
      send(c, sameSession(other) ? { t: 'reject', message: 'Replaced by a newer connection', retry: true } : { t: 'reject', message: 'You joined this table from another tab' });
      setTimeout(() => c.close(), 500);
    }
    mine.player = id;
    send(conn, { t: 'welcome', you: id, state: this.engine.state, online: this.online(), watching: this.watching(), now: Date.now() });
    this.presence();
  }

  private run(actor: PlayerId | null, action: unknown, conn: DataConnection | null) {
    try {
      const res = this.engine.apply(actor, action);
      this.broadcast(res);
      this.cb.onState(this.engine.state);
      const done = res.kind === 'action' ? res.env.action : null;
      if (done?.type === 'addBot') this.presence();
      if (done?.type === 'kick') {
        for (const [c, info] of this.conns) {
          if (info.player !== done.player) continue;
          this.conns.delete(c);
          send(c, { t: 'reject', message: 'You were removed from the table' });
          setTimeout(() => c.close(), 500);
        }
        this.presence();
      }
    } catch (e) {
      const message = e instanceof ActionError ? e.message : 'Something went wrong';
      if (!(e instanceof ActionError)) console.error(e);
      if (conn) send(conn, { t: 'error', message });
      else this.cb.onError(message);
    }
  }

  private broadcast(res: HostResult) {
    const msg: HostMsg = res.kind === 'action' ? { t: 'action', env: res.env } : { t: 'snapshot', state: res.state };
    for (const [c, info] of this.conns) if (joined(info)) send(c, msg);
  }

  private presence() {
    const online = this.online();
    const watching = this.watching();
    this.cb.onPresence(online, watching);
    this.tellWatchers();
    for (const [c, info] of this.conns) if (joined(info)) send(c, { t: 'presence', online, watching });
    this.shareNet();
  }

  /** One latency round: share what the last round measured, then ping every guest again. */
  private pingAll() {
    this.shareNet();
    const id = ++this.pingSeq;
    const now = performance.now();
    for (const [c, info] of this.conns) {
      if (!joined(info)) continue;
      info.link.ping(id, now);
      send(c, { t: 'ping', id });
      if (id % ROUTE_EVERY === 1 || info.link.route === null)
        void readRoute(c.peerConnection).then((r) => {
          if (r) info.link.route = r;
        });
    }
    this.pruneDead();
  }

  /**
   * Drop guests that have stopped answering pings. A link that died with the
   * network can take a long time to close by itself, and until it does it holds
   * a connection slot and shows the player as online.
   */
  private pruneDead() {
    let dropped = false;
    for (const [c, info] of this.conns) {
      if (!joined(info) || info.link.missed < DEAD_MISSES) continue;
      this.conns.delete(c);
      c.close();
      dropped = true;
    }
    if (dropped) this.presence();
  }

  private shareNet() {
    const links: Record<PlayerId, NetLink> = {};
    for (const info of this.conns.values()) if (info.player) links[info.player] = info.link.snapshot();
    this.cb.onNet(links);
    for (const [c, info] of this.conns) if (joined(info)) send(c, { t: 'net', links });
  }
}

// ---------------------------------------------------------------- client

export interface ClientCallbacks {
  /** `you` is null when spectating. */
  /** `skew`: how many ms the host's clock is ahead of ours. */
  onWelcome(you: PlayerId | null, state: GameState, online: PlayerId[], watching: string[], skew: number): void;
  onAction(env: ActionEnvelope): void;
  onSnapshot(state: GameState): void;
  onPresence(online: PlayerId[], watching: string[]): void;
  onNet(links: Record<PlayerId, NetLink>): void;
  /** True when nothing has come from the host for a while (a frozen link that hasn't dropped). */
  onHostSilent(silent: boolean): void;
  onStatus(status: NetStatus, message?: string): void;
  onError(message: string): void;
  /** The host won't give us the AI player's seat we asked for. */
  onSeatDenied(message: string): void;
  /** The host refused us (table full, game in progress, kicked). No retry. */
  onRejected(message: string): void;
}

export class NetClient {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private signalTimer: ReturnType<typeof setTimeout> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private silent = false;
  /** Failures in a row since the last welcome, for the backoff. */
  private failures = 0;
  private signalFailures = 0;
  /** The current connection has been welcomed by the host. */
  private welcomed = false;
  /** Counts the connections this session opens; sent in hello so the host can order them. */
  private attempt = 0;
  private readonly session = crypto.randomUUID();

  constructor(
    readonly code: string,
    private clientId: string,
    private name: string,
    private cb: ClientCallbacks,
    /** Watch without a seat, until the host gives us one. */
    private spectate = false,
  ) {}

  start() {
    this.cb.onStatus('connecting');
    this.connect();
    this.watchTimer = setInterval(() => this.watchHost(), 1000);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.signalTimer) clearTimeout(this.signalTimer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.clearConnectTimer();
    this.peer?.destroy();
    this.cb.onStatus('closed');
  }

  dispatch(action: Action) {
    if (this.spectate && action.type !== 'chat') this.cb.onError(WATCHING);
    else if (this.conn?.open) send(this.conn, { t: 'intent', action });
    else this.cb.onError('Not connected to the host');
  }

  /** Ask the host for an AI player's seat, or (null) stop asking. */
  askSeat(seat: PlayerId | null) {
    if (this.conn?.open) send(this.conn, { t: 'askSeat', seat });
    else this.cb.onSeatDenied('Not connected to the host');
  }

  resync() {
    if (this.conn?.open) send(this.conn, { t: 'resync' });
  }

  private connect() {
    if (this.closed) return;
    if (!this.peer || this.peer.destroyed) {
      const peer = new Peer(PEER_OPTS);
      this.peer = peer;
      peer.on('open', () => {
        if (peer !== this.peer) return;
        this.signalFailures = 0;
        // getting the signaling server back doesn't touch a working link to the host
        if (!this.linked()) this.openConn();
      });
      peer.on('error', (err) => {
        if (peer !== this.peer) return;
        const type = (err as { type?: string }).type;
        // the signaling server only matters for making a new connection
        if (this.linked() && type && SIGNALING_ERRORS.has(type)) return this.reconnectSignaling();
        const msg =
          type === 'peer-unavailable' ? 'Host not reachable — waiting for them…' : type === 'network' ? 'Offline — retrying…' : String(err.message ?? err);
        this.retry(msg);
      });
      // reconnect through a backoff, so an offline guest doesn't spin
      peer.on('disconnected', () => peer === this.peer && this.reconnectSignaling());
    } else if (this.peer.open) {
      this.openConn();
    } else if (this.peer.disconnected) {
      this.peer.reconnect();
    }
  }

  /** Connected to the host and welcomed. */
  private linked(): boolean {
    return this.welcomed && !!this.conn?.open;
  }

  /** Get the signaling server back without touching the data connection. */
  private reconnectSignaling() {
    if (this.closed || this.signalTimer) return;
    this.signalTimer = setTimeout(() => {
      this.signalTimer = null;
      const peer = this.peer;
      if (this.closed || !peer) return;
      if (peer.destroyed) {
        if (!this.linked()) this.connect();
      } else if (peer.disconnected) peer.reconnect();
    }, backoff(this.signalFailures++, CLIENT_RETRY_BASE_MS, CLIENT_RETRY_MAX_MS));
  }

  /** Forget the current connection, then close it, so its close event doesn't count as a new failure. */
  private dropConn() {
    this.clearConnectTimer();
    this.welcomed = false;
    const old = this.conn;
    this.conn = null;
    old?.close();
  }

  private clearConnectTimer() {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private openConn() {
    if (!this.peer || this.closed) return;
    this.dropConn();
    this.lastHeard = 0; // a fresh connection starts the silence clock again on its first message
    const attempt = ++this.attempt;
    const conn = this.peer.connect(PEER_PREFIX + this.code, { reliable: true, serialization: SERIALIZATION });
    this.conn = conn;
    // an abandoned connection may still deliver something (even a reject); only the current one counts
    const rx = new Receiver<HostMsg>((msg) => conn === this.conn && this.onMessage(msg));
    conn.on('open', () =>
      send(conn, { t: 'hello', clientId: this.clientId, name: this.name, attempt, session: this.session, ...(this.spectate ? { spectate: true } : {}) }),
    );
    conn.on('data', (data) => {
      // still waiting for the welcome, but the host is answering (a big snapshot can take a while)
      if (conn === this.conn && this.connectTimer) this.armConnectTimer(conn);
      rx.push(data);
    });
    conn.on('close', () => conn === this.conn && this.retry('Lost connection to the host — reconnecting…'));
    conn.on('error', () => conn === this.conn && this.retry('Connection error — reconnecting…'));
    this.armConnectTimer(conn);
  }

  /**
   * Give up on a connection the host hasn't welcomed in time. The signaling
   * server can pass our offer to a host socket that is already dead, and then
   * nothing ever answers or fails.
   */
  private armConnectTimer(conn: DataConnection) {
    this.clearConnectTimer();
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (conn === this.conn) this.retry('The host isn’t answering — retrying…');
    }, CONNECT_TIMEOUT_MS);
  }

  private retry(message: string) {
    if (this.closed) return;
    this.dropConn();
    this.cb.onStatus('reconnecting', message);
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, backoff(this.failures++, CLIENT_RETRY_BASE_MS, CLIENT_RETRY_MAX_MS));
  }

  /** Only while seated and connected: has the host gone quiet, or gone for good? */
  private watchHost() {
    const quiet = this.conn?.open && this.lastHeard > 0 ? performance.now() - this.lastHeard : 0;
    const silent = quiet > HOST_SILENT_MS;
    if (silent !== this.silent) {
      this.silent = silent;
      this.cb.onHostSilent(silent);
    }
    // don't wait for WebRTC to notice a dead link (it can take 30 s or more)
    if (quiet > HOST_DEAD_MS) this.retry('The host stopped answering — reconnecting…');
  }

  private onMessage(msg: HostMsg) {
    this.lastHeard = performance.now();
    switch (msg.t) {
      case 'ping':
        if (this.conn?.open && typeof msg.id === 'number') send(this.conn, { t: 'pong', id: msg.id });
        return;
      case 'net':
        return this.cb.onNet(sanitizeLinks(msg.links));
      case 'welcome':
        if (!looksLikeState(msg.state)) {
          this.close();
          this.cb.onRejected("That table sent something this page can't read");
          return;
        }
        this.clearConnectTimer();
        this.welcomed = true;
        this.failures = 0;
        this.cb.onStatus('connected');
        // the host has us in a seat (even if we'd just stopped asking): from now on
        // we come back as a player, or a reconnect would leave that seat empty
        if (typeof msg.you === 'string') this.spectate = false;
        this.cb.onWelcome(typeof msg.you === 'string' ? msg.you : null, msg.state, sanitizeOnline(msg.online), sanitizeWatching(msg.watching), Number.isFinite(msg.now) ? msg.now! - Date.now() : 0);
        return;
      case 'action':
        if (looksLikeEnvelope(msg.env)) this.cb.onAction(msg.env);
        return;
      case 'snapshot':
        if (looksLikeState(msg.state)) this.cb.onSnapshot(msg.state);
        return;
      case 'presence':
        return this.cb.onPresence(sanitizeOnline(msg.online), sanitizeWatching(msg.watching));
      case 'error':
        return this.cb.onError(messageText(msg.message, 'Something went wrong'));
      case 'seatDenied':
        return this.cb.onSeatDenied(messageText(msg.message, 'The host said no'));
      case 'reject':
        if (msg.retry === true) return this.retry(messageText(msg.message, 'Trying again…'));
        this.close();
        this.cb.onRejected(messageText(msg.message, 'The host turned us away'));
        return;
    }
  }
}
