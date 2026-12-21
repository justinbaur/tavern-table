// PeerJS transport. The host owns the authoritative HostEngine; clients send
// intents and apply the host's resolved actions. Signaling uses the free
// public PeerJS broker; game traffic is direct WebRTC between browsers.

import Peer, { type DataConnection } from 'peerjs';
import { ActionError, type Action, type ActionEnvelope } from '../game/actions';
import type { HostEngine, HostResult } from '../game/host';
import type { GameState, PlayerId } from '../game/types';
import { HOST_SILENT_MS, LinkTracker, PING_INTERVAL_MS, readRoute, sanitizeLinks, type NetLink } from './latency';
import { HOST_RX_LIMITS, isClientId, MAX_WATCHERS, PEER_PREFIX, Receiver, sanitizeWatching, seatKeyOf, send, type ClientMsg, type HostMsg } from './protocol';

export type NetStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

const PEER_OPTS = { debug: 1 } as const;

/** Open data connections the host accepts at once (seats are capped separately). */
const MAX_CONNECTIONS = 12;
/** A connection must say hello this quickly or it is dropped. */
const HELLO_TIMEOUT_MS = 10_000;
/** Per-connection token bucket: bursts of 40 messages, 10/second sustained. */
const RATE_BURST = 40;
const RATE_PER_SEC = 10;

interface ConnInfo {
  player: PlayerId | null;
  /** A spectator's name: they get every update but can't act. */
  watcher: string | null;
  /** hello is accepted once per connection. */
  greeted: boolean;
  tokens: number;
  refilled: number;
  warned: boolean;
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
  onNet(links: Record<PlayerId, NetLink>): void;
  onError(message: string): void;
}

export class NetHost {
  private peer: Peer | null = null;
  private conns = new Map<DataConnection, ConnInfo>();
  private closed = false;
  private retries = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingSeq = 0;

  constructor(
    readonly code: string,
    readonly engine: HostEngine,
    private cb: HostCallbacks,
  ) {}

  start() {
    this.cb.onStatus('connecting');
    const peer = new Peer(PEER_PREFIX + this.code, PEER_OPTS);
    this.peer = peer;
    peer.on('open', () => {
      this.retries = 0;
      this.cb.onStatus('connected');
      this.cb.onPresence(this.online(), this.watching());
    });
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => {
      // lost the signaling server; existing data channels keep working
      if (!this.closed && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 2000);
    });
    peer.on('error', (err) => {
      const type = (err as { type?: string }).type;
      if (type === 'unavailable-id' && !this.closed && this.retries < 15) {
        // our previous session (e.g. before a refresh) may still hold the id briefly
        this.retries++;
        this.cb.onStatus('connecting', 'Reclaiming room code…');
        peer.destroy();
        setTimeout(() => !this.closed && this.start(), 2000);
        return;
      }
      if (type === 'peer-unavailable') return;
      this.cb.onStatus(peer.open ? 'connected' : 'reconnecting', String(err.message ?? err));
    });
    if (!this.pingTimer) this.pingTimer = setInterval(() => this.pingAll(), PING_INTERVAL_MS);
  }

  close() {
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.peer?.destroy();
    this.cb.onStatus('closed');
  }

  /** The host's own player issues actions through here. */
  dispatch(action: Action) {
    this.run(this.engine.state.hostId, action, null);
  }

  online(): PlayerId[] {
    const ids = new Set<PlayerId>([this.engine.state.hostId]);
    for (const info of this.conns.values()) if (info.player) ids.add(info.player);
    return [...ids];
  }

  /** Spectators' names, in the order they arrived. */
  watching(): string[] {
    return [...this.conns.values()].filter((i) => i.watcher !== null).map((i) => i.watcher!);
  }

  private accept(conn: DataConnection) {
    if (this.conns.size >= MAX_CONNECTIONS) {
      conn.on('open', () => {
        send(conn, { t: 'reject', message: 'The table is busy — try again shortly' });
        setTimeout(() => conn.close(), 500);
      });
      return;
    }
    this.conns.set(conn, { player: null, watcher: null, greeted: false, tokens: RATE_BURST, refilled: Date.now(), warned: false, link: new LinkTracker() });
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

  /** Token bucket per connection; floods are dropped with one warning. */
  private allow(info: ConnInfo, conn: DataConnection): boolean {
    const now = Date.now();
    info.tokens = Math.min(RATE_BURST, info.tokens + ((now - info.refilled) / 1000) * RATE_PER_SEC);
    info.refilled = now;
    if (info.tokens >= 1) {
      info.tokens -= 1;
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
    if (!this.allow(info, conn)) return;
    switch (msg.t) {
      case 'hello': {
        if (info.greeted) return;
        info.greeted = true;
        const { clientId, name, spectate } = msg as { clientId?: unknown; name?: unknown; spectate?: unknown };
        if (!isClientId(clientId)) return this.reject(conn, 'Could not join');
        if (spectate === true) return this.watch(conn, typeof name === 'string' ? name : '');
        void this.hello(conn, clientId, typeof name === 'string' ? name : '');
        return;
      }
      case 'intent':
        // the action is untrusted; HostEngine validates it
        if (info.player) this.run(info.player, (msg as { action?: unknown }).action, conn);
        else if (info.watcher !== null) send(conn, { t: 'error', message: "You're watching this table, so you can't change anything" });
        return;
      case 'resync':
        if (joined(info)) send(conn, { t: 'snapshot', state: this.engine.state });
        return;
    }
  }

  private reject(conn: DataConnection, message: string) {
    this.conns.delete(conn);
    send(conn, { t: 'reject', message });
    setTimeout(() => conn.close(), 500);
    this.presence();
  }

  /** A spectator: no seat, nothing in the game state, just the updates. */
  private watch(conn: DataConnection, rawName: string) {
    const watchers = [...this.conns.values()].filter((i) => i.watcher !== null).length;
    if (watchers >= MAX_WATCHERS) return this.reject(conn, 'Too many people are already watching this table');
    const info = this.conns.get(conn)!;
    info.watcher = rawName.trim().slice(0, 24) || 'Someone';
    send(conn, { t: 'welcome', you: null, state: this.engine.state, online: this.online(), watching: this.watching() });
    this.presence();
  }

  private async hello(conn: DataConnection, clientId: string, name: string) {
    const seatKey = await seatKeyOf(clientId);
    if (!this.conns.has(conn)) return; // dropped while hashing
    const find = () => Object.values(this.engine.state.players).find((p) => p.seatKey === seatKey);
    let player = find();
    if (!player) {
      try {
        this.broadcast(this.engine.apply(null, { type: 'join', seatKey, name }));
      } catch (e) {
        return this.reject(conn, e instanceof ActionError ? e.message : 'Could not join');
      }
      player = find()!;
      this.cb.onState(this.engine.state);
    }
    // the host's seat is only ever driven locally (it has no claimable key, but be explicit)
    if (player.id === this.engine.state.hostId) return this.reject(conn, 'Could not join');
    // a second tab with the same identity replaces the first
    for (const [c, other] of this.conns) {
      if (other.player !== player.id || c === conn) continue;
      this.conns.delete(c);
      send(c, { t: 'reject', message: 'You joined this table from another tab' });
      setTimeout(() => c.close(), 500);
    }
    this.conns.get(conn)!.player = player.id;
    send(conn, { t: 'welcome', you: player.id, state: this.engine.state, online: this.online(), watching: this.watching() });
    this.presence();
  }

  private run(actor: PlayerId, action: unknown, conn: DataConnection | null) {
    try {
      const res = this.engine.apply(actor, action);
      this.broadcast(res);
      this.cb.onState(this.engine.state);
      const done = res.kind === 'action' ? res.env.action : null;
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
  onWelcome(you: PlayerId | null, state: GameState, online: PlayerId[], watching: string[]): void;
  onAction(env: ActionEnvelope): void;
  onSnapshot(state: GameState): void;
  onPresence(online: PlayerId[], watching: string[]): void;
  onNet(links: Record<PlayerId, NetLink>): void;
  /** True when nothing has come from the host for a while (a frozen link that hasn't dropped). */
  onHostSilent(silent: boolean): void;
  onStatus(status: NetStatus, message?: string): void;
  onError(message: string): void;
  /** The host refused us (table full, game in progress, kicked). No retry. */
  onRejected(message: string): void;
}

export class NetClient {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private silent = false;

  constructor(
    readonly code: string,
    private clientId: string,
    private name: string,
    private cb: ClientCallbacks,
    /** Watch without a seat. */
    readonly spectate = false,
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
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.peer?.destroy();
    this.cb.onStatus('closed');
  }

  dispatch(action: Action) {
    if (this.spectate) this.cb.onError("You're watching this table, so you can't change anything");
    else if (this.conn?.open) send(this.conn, { t: 'intent', action });
    else this.cb.onError('Not connected to the host');
  }

  resync() {
    if (this.conn?.open) send(this.conn, { t: 'resync' });
  }

  private connect() {
    if (this.closed) return;
    if (!this.peer || this.peer.destroyed) {
      this.peer = new Peer(PEER_OPTS);
      this.peer.on('open', () => this.openConn());
      this.peer.on('error', (err) => {
        const type = (err as { type?: string }).type;
        const msg = type === 'peer-unavailable' ? 'Host not reachable — waiting for them…' : String(err.message ?? err);
        this.retry(msg);
      });
      this.peer.on('disconnected', () => {
        if (!this.closed && this.peer && !this.peer.destroyed) this.peer.reconnect();
      });
    } else if (this.peer.open) {
      this.openConn();
    } else if (this.peer.disconnected) {
      this.peer.reconnect();
    }
  }

  private openConn() {
    if (!this.peer || this.closed) return;
    this.conn?.close();
    this.lastHeard = 0; // a fresh connection starts the silence clock again on its first message
    const conn = this.peer.connect(PEER_PREFIX + this.code, { reliable: true, serialization: 'raw' });
    this.conn = conn;
    const rx = new Receiver<HostMsg>((msg) => this.onMessage(msg));
    conn.on('open', () => send(conn, { t: 'hello', clientId: this.clientId, name: this.name, ...(this.spectate ? { spectate: true } : {}) }));
    conn.on('data', (data) => rx.push(data));
    conn.on('close', () => conn === this.conn && this.retry('Lost connection to the host — reconnecting…'));
    conn.on('error', () => conn === this.conn && this.retry('Connection error — reconnecting…'));
  }

  private retry(message: string) {
    if (this.closed || this.retryTimer) return;
    this.cb.onStatus('reconnecting', message);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, 3000);
  }

  /** Only while seated and connected: has the host gone quiet? */
  private watchHost() {
    const silent = !!this.conn?.open && this.lastHeard > 0 && performance.now() - this.lastHeard > HOST_SILENT_MS;
    if (silent !== this.silent) {
      this.silent = silent;
      this.cb.onHostSilent(silent);
    }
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
        this.cb.onStatus('connected');
        this.cb.onWelcome(typeof msg.you === 'string' ? msg.you : null, msg.state, msg.online, sanitizeWatching(msg.watching));
        return;
      case 'action':
        return this.cb.onAction(msg.env);
      case 'snapshot':
        return this.cb.onSnapshot(msg.state);
      case 'presence':
        return this.cb.onPresence(msg.online, sanitizeWatching(msg.watching));
      case 'error':
        return this.cb.onError(msg.message);
      case 'reject':
        this.close();
        this.cb.onRejected(msg.message);
        return;
    }
  }
}
