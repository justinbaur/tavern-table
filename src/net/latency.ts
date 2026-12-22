// Link health between the host and each guest. The host pings every guest on a
// timer; the guest echoes the id straight back. Round trips and missed pings are
// tracked per connection and shared with the table, so every seat can show how
// far behind the host it is. Pure (time is passed in) so it can be unit-tested.

import type { PlayerId } from '../game/types';

/** How often the host pings each guest. */
export const PING_INTERVAL_MS = 3000;
/** Round trips kept per link. */
const SAMPLES = 10;
/** A guest that hears nothing from the host for this long treats the host as stalled. */
export const HOST_SILENT_MS = PING_INTERVAL_MS * 3;
/**
 * Silence this long means the link is dead, even if WebRTC hasn't noticed yet
 * (that can take 30 s or more). The guest drops it and reconnects; the host
 * drops a guest that has missed this many pings' worth.
 */
export const HOST_DEAD_MS = PING_INTERVAL_MS * 5;
/** Pings in a row a guest may miss before the host drops its connection. */
export const DEAD_MISSES = HOST_DEAD_MS / PING_INTERVAL_MS;

export type Route = 'direct' | 'relay';

/** What the table is told about one guest's link to the host. */
export interface NetLink {
  /** Typical round trip in ms (median of recent pings), or null before the first answer. */
  rtt: number | null;
  /** Slowest recent round trip, ms. */
  worst: number | null;
  /** Pings in a row that went unanswered. */
  missed: number;
  /** Whether WebRTC found a direct path or is going through a relay server. */
  route: Route | null;
}

export type NetQuality = 'good' | 'slow' | 'bad' | 'offline' | 'host';

/** Below this the link is green. */
export const GOOD_MS = 150;
/** Above this (or after this many missed pings) it is red. */
export const BAD_MS = 400;
export const BAD_MISSES = 3;

export class LinkTracker {
  private outstanding: { id: number; sentAt: number } | null = null;
  private samples: number[] = [];
  missed = 0;
  route: Route | null = null;

  /** Start a new ping. If the last one was never answered, it counts as missed. */
  ping(id: number, now: number) {
    if (this.outstanding) this.missed++;
    this.outstanding = { id, sentAt: now };
  }

  /** An echo arrived. Ignores ids we're not waiting on (late or forged). Returns the round trip. */
  pong(id: unknown, now: number): number | null {
    if (!this.outstanding || id !== this.outstanding.id) return null;
    const rtt = Math.max(0, now - this.outstanding.sentAt);
    this.outstanding = null;
    this.missed = 0;
    this.samples.push(rtt);
    if (this.samples.length > SAMPLES) this.samples.shift();
    return rtt;
  }

  snapshot(): NetLink {
    if (!this.samples.length) return { rtt: null, worst: null, missed: this.missed, route: this.route };
    const sorted = [...this.samples].sort((a, b) => a - b);
    return {
      rtt: Math.round(sorted[Math.floor(sorted.length / 2)]),
      worst: Math.round(sorted[sorted.length - 1]),
      missed: this.missed,
      route: this.route,
    };
  }
}

/** Colour band for a seat. */
export function netQuality(opts: { online: boolean; isHost: boolean; link?: NetLink; hostSilent?: boolean }): NetQuality {
  if (!opts.online) return 'offline';
  if (opts.isHost) return opts.hostSilent ? 'bad' : 'host';
  const l = opts.link;
  if (!l) return 'good'; // just joined, no numbers yet
  if (l.missed >= BAD_MISSES || (l.rtt !== null && l.rtt > BAD_MS)) return 'bad';
  if (l.missed > 0 || (l.rtt !== null && l.rtt >= GOOD_MS)) return 'slow';
  return 'good';
}

/** Check a `net` message from the host: a map of player id to a well-formed link. */
export function sanitizeLinks(v: unknown): Record<PlayerId, NetLink> {
  const out: Record<PlayerId, NetLink> = {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out;
  const ms = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x < 600_000 ? Math.round(x) : null);
  for (const [pid, raw] of Object.entries(v).slice(0, 16)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    out[pid] = {
      rtt: ms(r.rtt),
      worst: ms(r.worst),
      missed: typeof r.missed === 'number' && Number.isInteger(r.missed) && r.missed >= 0 ? Math.min(r.missed, 999) : 0,
      route: r.route === 'direct' || r.route === 'relay' ? r.route : null,
    };
  }
  return out;
}

/**
 * Read the connection's route from WebRTC stats: if either end of the chosen
 * candidate pair is a TURN relay, traffic goes through a relay server.
 */
export async function readRoute(pc: RTCPeerConnection | undefined): Promise<Route | null> {
  if (!pc || typeof pc.getStats !== 'function') return null;
  try {
    const stats = await pc.getStats();
    let pairId: string | undefined;
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
    });
    let pair: { localCandidateId?: string; remoteCandidateId?: string } | undefined;
    stats.forEach((s) => {
      if (s.type !== 'candidate-pair') return;
      if (pairId ? s.id === pairId : s.nominated && s.state === 'succeeded') pair = s;
    });
    if (!pair) return null;
    const type = (id?: string) => (id ? (stats.get(id) as { candidateType?: string } | undefined)?.candidateType : undefined);
    return type(pair.localCandidateId) === 'relay' || type(pair.remoteCandidateId) === 'relay' ? 'relay' : 'direct';
  } catch {
    return null;
  }
}
