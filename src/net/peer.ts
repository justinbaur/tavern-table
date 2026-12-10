// PeerJS transport. The host owns the authoritative HostEngine; clients send
// intents and apply the host's resolved actions. Signaling uses the free
// public PeerJS broker; game traffic is direct WebRTC between browsers.

import Peer, { type DataConnection } from 'peerjs';
import { ActionError, type Action, type ActionEnvelope } from '../game/actions';
import type { HostEngine, HostResult } from '../game/host';
import type { GameState, PlayerId } from '../game/types';
import { HOST_RX_LIMITS, isClientId, PEER_PREFIX, Receiver, seatKeyOf, send, type ClientMsg, type HostMsg } from './protocol';

export type NetStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

const PEER_OPTS = { debug: 1 } as const;

/** Open data connections the host accepts at once (seats are capped separately). */
const MAX_CONNECTIONS = 8;
/** A connection must say hello this quickly or it is dropped. */
const HELLO_TIMEOUT_MS = 10_000;
/** Per-connection token bucket: bursts of 40 messages, 10/second sustained. */
const RATE_BURST = 40;
const RATE_PER_SEC = 10;

interface ConnInfo {
  player: PlayerId | null;
  /** hello is accepted once per connection. */
  greeted: boolean;
  tokens: number;
  refilled: number;
  warned: boolean;
}

// ---------------------------------------------------------------- host

export interface HostCallbacks {
  onState(state: GameState): void;
  onStatus(status: NetStatus, message?: string): void;
  onPresence(online: PlayerId[]): void;
  onError(message: string): void;
}

export class NetHost {
  private peer: Peer | null = null;
  private conns = new Map<DataConnection, ConnInfo>();
  private closed = false;
  private retries = 0;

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
      this.cb.onPresence(this.online());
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
  }

  close() {
    this.closed = true;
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

  private accept(conn: DataConnection) {
    if (this.conns.size >= MAX_CONNECTIONS) {
      conn.on('open', () => {
        send(conn, { t: 'reject', message: 'The table is busy — try again shortly' });
        setTimeout(() => conn.close(), 500);
      });
      return;
    }
    this.conns.set(conn, { player: null, greeted: false, tokens: RATE_BURST, refilled: Date.now(), warned: false });
    const rx = new Receiver<ClientMsg>((msg) => this.onMessage(conn, msg), HOST_RX_LIMITS);
    conn.on('data', (data) => rx.push(data));
    setTimeout(() => {
      if (this.conns.get(conn)?.player) return;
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
    if (!info || !this.allow(info, conn)) return;
    switch (msg.t) {
      case 'hello': {
        if (info.greeted) return;
        info.greeted = true;
        const { clientId, name } = msg as { clientId?: unknown; name?: unknown };
        if (!isClientId(clientId)) return this.reject(conn, 'Could not join');
        void this.hello(conn, clientId, typeof name === 'string' ? name : '');
        return;
      }
      case 'intent':
        // the action is untrusted; HostEngine validates it
        if (info.player) this.run(info.player, (msg as { action?: unknown }).action, conn);
        return;
      case 'resync':
        if (info.player) send(conn, { t: 'snapshot', state: this.engine.state });
        return;
    }
  }

  private reject(conn: DataConnection, message: string) {
    this.conns.delete(conn);
    send(conn, { t: 'reject', message });
    setTimeout(() => conn.close(), 500);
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
    send(conn, { t: 'welcome', you: player.id, state: this.engine.state, online: this.online() });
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
    for (const [c, info] of this.conns) if (info.player) send(c, msg);
  }

  private presence() {
    const online = this.online();
    this.cb.onPresence(online);
    for (const [c, info] of this.conns) if (info.player) send(c, { t: 'presence', online });
  }
}

// ---------------------------------------------------------------- client

export interface ClientCallbacks {
  onWelcome(you: PlayerId, state: GameState, online: PlayerId[]): void;
  onAction(env: ActionEnvelope): void;
  onSnapshot(state: GameState): void;
  onPresence(online: PlayerId[]): void;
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

  constructor(
    readonly code: string,
    private clientId: string,
    private name: string,
    private cb: ClientCallbacks,
  ) {}

  start() {
    this.cb.onStatus('connecting');
    this.connect();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.peer?.destroy();
    this.cb.onStatus('closed');
  }

  dispatch(action: Action) {
    if (this.conn?.open) send(this.conn, { t: 'intent', action });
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
    const conn = this.peer.connect(PEER_PREFIX + this.code, { reliable: true, serialization: 'raw' });
    this.conn = conn;
    const rx = new Receiver<HostMsg>((msg) => this.onMessage(msg));
    conn.on('open', () => send(conn, { t: 'hello', clientId: this.clientId, name: this.name }));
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

  private onMessage(msg: HostMsg) {
    switch (msg.t) {
      case 'welcome':
        this.cb.onStatus('connected');
        this.cb.onWelcome(msg.you, msg.state, msg.online);
        return;
      case 'action':
        return this.cb.onAction(msg.env);
      case 'snapshot':
        return this.cb.onSnapshot(msg.state);
      case 'presence':
        return this.cb.onPresence(msg.online);
      case 'error':
        return this.cb.onError(msg.message);
      case 'reject':
        this.close();
        this.cb.onRejected(msg.message);
        return;
    }
  }
}
