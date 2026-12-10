// PeerJS transport. The host owns the authoritative HostEngine; clients send
// intents and apply the host's resolved actions. Signaling uses the free
// public PeerJS broker; game traffic is direct WebRTC between browsers.

import Peer, { type DataConnection } from 'peerjs';
import { ActionError, type Action, type ActionEnvelope } from '../game/actions';
import type { HostEngine, HostResult } from '../game/host';
import type { GameState, PlayerId } from '../game/types';
import { PEER_PREFIX, Receiver, send, type ClientMsg, type HostMsg } from './protocol';

export type NetStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

const PEER_OPTS = { debug: 1 } as const;

// ---------------------------------------------------------------- host

export interface HostCallbacks {
  onState(state: GameState): void;
  onStatus(status: NetStatus, message?: string): void;
  onPresence(online: PlayerId[]): void;
  onError(message: string): void;
}

export class NetHost {
  private peer: Peer | null = null;
  private conns = new Map<DataConnection, PlayerId | null>();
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
    for (const pid of this.conns.values()) if (pid) ids.add(pid);
    return [...ids];
  }

  private accept(conn: DataConnection) {
    this.conns.set(conn, null);
    const rx = new Receiver<ClientMsg>((msg) => this.onMessage(conn, msg));
    conn.on('data', (data) => rx.push(data));
    const drop = () => {
      if (!this.conns.has(conn)) return;
      this.conns.delete(conn);
      this.presence();
    };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  private onMessage(conn: DataConnection, msg: ClientMsg) {
    switch (msg.t) {
      case 'hello':
        return this.hello(conn, msg.clientId, msg.name);
      case 'intent': {
        const actor = this.conns.get(conn);
        if (actor) this.run(actor, msg.action, conn);
        return;
      }
      case 'resync': {
        if (this.conns.get(conn)) send(conn, { t: 'snapshot', state: this.engine.state });
        return;
      }
    }
  }

  private hello(conn: DataConnection, clientId: string, name: string) {
    let player = Object.values(this.engine.state.players).find((p) => p.clientId === clientId);
    if (!player) {
      try {
        this.broadcast(this.engine.apply(null, { type: 'join', clientId, name }));
      } catch (e) {
        send(conn, { t: 'reject', message: e instanceof Error ? e.message : 'Could not join' });
        setTimeout(() => conn.close(), 500);
        return;
      }
      player = Object.values(this.engine.state.players).find((p) => p.clientId === clientId)!;
      this.cb.onState(this.engine.state);
    }
    // a second tab with the same identity replaces the first
    for (const [c, pid] of this.conns) {
      if (pid !== player.id || c === conn) continue;
      this.conns.delete(c);
      send(c, { t: 'reject', message: 'You joined this table from another tab' });
      setTimeout(() => c.close(), 500);
    }
    this.conns.set(conn, player.id);
    send(conn, { t: 'welcome', you: player.id, state: this.engine.state, online: this.online() });
    this.presence();
  }

  private run(actor: PlayerId, action: Action, conn: DataConnection | null) {
    try {
      const res = this.engine.apply(actor, action);
      this.broadcast(res);
      this.cb.onState(this.engine.state);
      if (action.type === 'kick') {
        for (const [c, pid] of this.conns) {
          if (pid !== action.player) continue;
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
    for (const [c, pid] of this.conns) if (pid) send(c, msg);
  }

  private presence() {
    const online = this.online();
    this.cb.onPresence(online);
    for (const [c, pid] of this.conns) if (pid) send(c, { t: 'presence', online });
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
