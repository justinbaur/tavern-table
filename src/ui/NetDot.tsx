// A seat's connection dot: coloured by how far behind the host it is, with the
// round trip next to it and the details on hover. The host is the reference point
// (every move goes through it), so its own seat shows "host" instead of a number.

import type { PlayerId } from '../game/types';
import { BAD_MISSES, HOST_SILENT_MS, netQuality } from '../net/latency';
import { useStore } from '../store';

function useNetInfo(pid: PlayerId) {
  const online = useStore((s) => s.online.includes(pid));
  const isHost = useStore((s) => s.game?.hostId === pid);
  const link = useStore((s) => s.net[pid]);
  // only a guest can notice the host going quiet
  const hostSilent = useStore((s) => s.role === 'client' && s.hostSilent);
  const bot = useStore((s) => !!s.game?.players[pid]?.bot);
  const q = netQuality({ online, isHost, link, hostSilent });
  // an AI player lives in the host's browser: it's as connected as the host
  if (bot) {
    return {
      q: !online ? q : hostSilent ? ('bad' as const) : ('good' as const),
      title: 'An AI player, run from the host\'s browser',
      label: 'AI',
    };
  }

  let title: string;
  let label: string | null = null;
  if (q === 'offline') title = 'Disconnected';
  else if (isHost) {
    title = hostSilent
      ? `No word from the host for over ${HOST_SILENT_MS / 1000}s. Their connection may have frozen.`
      : 'Host: every move goes through this seat, so pings are measured to here.';
    label = hostSilent ? 'no reply' : 'host';
  } else if (!link || link.rtt === null) {
    title = link?.missed ? `Connected, but ${link.missed} ping${link.missed > 1 ? 's' : ''} unanswered` : 'Connected · measuring…';
    label = !link?.missed ? null : link.missed >= BAD_MISSES ? 'no reply' : 'waiting…';
  } else {
    const lines = [`Ping to host: ${link.rtt} ms (slowest recent ${link.worst} ms)`];
    if (link.missed) lines.push(`${link.missed} ping${link.missed > 1 ? 's' : ''} unanswered in a row`);
    if (link.route === 'direct') lines.push('Direct connection');
    if (link.route === 'relay') lines.push('Relayed through a TURN server, which is usually slower');
    title = lines.join('\n');
    // while pings go unanswered the last round trip is stale, so don't show it
    label = link.missed >= BAD_MISSES ? 'no reply' : link.missed > 0 ? 'waiting…' : `${link.rtt} ms`;
  }

  if (label && link?.route === 'relay' && !isHost) label += ' · relayed';
  return { q, title, label };
}

/** The coloured dot. */
export function NetDot({ pid }: { pid: PlayerId }) {
  const { q, title } = useNetInfo(pid);
  return <span className={`presence${q !== 'offline' ? ' on' : ''} q-${q}`} title={title} />;
}

/** The round trip as text ("42 ms", "host", "no reply"), for under a name. */
export function NetLabel({ pid }: { pid: PlayerId }) {
  const { q, title, label } = useNetInfo(pid);
  if (!label) return null;
  return (
    <span className={`net-ms q-${q}`} title={title}>
      {label}
    </span>
  );
}
