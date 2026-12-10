// Floating panels: zone viewer, log + chat, token creator, planechase, help.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { fetchCard, searchCards } from '../deck/scryfall';
import type { CardDef, CardId } from '../game/types';
import { dispatch, useStore } from '../store';
import { CardBack, CardFace, CardImage } from './CardFace';
import { beginCardPointer, useDrag } from './drag';
import { cardMenu, showMenu } from './menus';
import { canSee, cardOps, libraryOps } from './ops';
import { hoverCard, useClearHoverOnUnmount } from './PlayerArea';

// ------------------------------------------------------------------ zone viewer

const MODE_TITLE = { view: 'Viewing', scry: 'Scry', surveil: 'Surveil', search: 'Searching', look: 'Looking at' } as const;

export function ZoneViewer() {
  const v = useStore((s) => s.viewer);
  const me = useStore((s) => s.me);
  const ownerName = useStore((s) => (v ? s.game!.players[v.owner]?.name : ''));
  const ids = useStore(
    useShallow((s) => {
      if (!v) return [] as CardId[];
      const zone = s.game!.players[v.owner]?.zones[v.zone] ?? [];
      if (v.cardIds) return zone.filter((id) => v.cardIds!.includes(id));
      // libraries read top-first; other piles show the most recent first
      return v.zone === 'library' ? zone : [...zone].reverse();
    }),
  );
  const defs = useStore((s) => s.game!.defs);
  const cards = useStore((s) => s.game!.cards);
  const [filter, setFilter] = useState('');
  const set = useStore((s) => s.set);

  useEffect(() => setFilter(''), [v]);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (!f) return ids;
    return ids.filter((id) => {
      const d = defs[cards[id]?.defId];
      return d && (d.name.toLowerCase().includes(f) || d.typeLine.toLowerCase().includes(f));
    });
  }, [ids, filter, defs, cards]);

  if (!v) return null;
  const close = () => set({ viewer: null });
  const whose = v.owner === me ? 'your' : `${ownerName}'s`;
  const zoneName = v.zone === 'command' ? 'command zone' : v.zone;
  const title =
    v.mode === 'view'
      ? `${whose} ${zoneName}`
      : v.mode === 'search'
        ? `${whose} library`
        : `top ${v.n} of ${whose} library`;
  const isLib = v.zone === 'library';

  const quick = (id: CardId): { label: string; run: () => void }[] => {
    const top = { label: '↑ Top', run: () => cardOps.toZone([id], 'library', 'top') };
    const bottom = { label: '↓ Bottom', run: () => cardOps.toZone([id], 'library', 'bottom') };
    const gy = { label: 'Graveyard', run: () => cardOps.toZone([id], 'graveyard') };
    const hand = { label: 'Hand', run: () => cardOps.toZone([id], 'hand') };
    const field = { label: 'Battlefield', run: () => cardOps.toBattlefield([id]) };
    switch (v.mode) {
      case 'scry':
        return [top, bottom];
      case 'surveil':
        return [top, gy];
      case 'look':
        return [top, bottom, hand];
      case 'search':
        return [hand, field, gy];
      default:
        return v.zone === 'command' ? [field, hand] : [hand, field];
    }
  };

  return (
    <div className="viewer no-wheel no-pan">
      <header>
        <strong>
          {MODE_TITLE[v.mode]} {title}
        </strong>
        <span className="muted">{ids.length} cards</span>
        {(v.mode === 'search' || (v.mode === 'view' && ids.length > 8)) && (
          <input autoFocus placeholder="Filter by name or type…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        )}
        <div className="spacer" />
        {isLib && v.mode === 'search' && v.owner === me && (
          <button
            className="primary"
            onClick={() => {
              libraryOps.shuffle();
              close();
            }}
          >
            Shuffle & close
          </button>
        )}
        <button onClick={close}>{v.mode === 'view' || v.mode === 'search' ? 'Close' : 'Done'}</button>
      </header>
      {(v.mode === 'scry' || v.mode === 'surveil') && (
        <p className="hint">Left is the top of your library. "↑ Top" puts a card on top, so click them in reverse order to arrange.</p>
      )}
      <div className="viewer-cards">
        {shown.map((id) => (
          <ViewerCard key={id} id={id} hidden={!isLib && !canSee(useStore.getState().game!, id, me)} actions={quick(id)} />
        ))}
        {shown.length === 0 && <div className="muted pad">No cards</div>}
      </div>
    </div>
  );
}

function ViewerCard({ id, hidden, actions }: { id: CardId; hidden: boolean; actions: { label: string; run: () => void }[] }) {
  const c = useStore((s) => s.game!.cards[id]);
  const dragging = useDrag((s) => !!s.drag?.cards.includes(id));
  useClearHoverOnUnmount(id);
  if (!c) return null;
  return (
    <div className={`viewer-card${dragging ? ' ghosted' : ''}`}>
      <div
        className="card"
        onPointerDown={(e) => beginCardPointer(e, { cards: [id], primary: id })}
        onPointerEnter={() => !hidden && useStore.getState().set({ hoverCard: id, preview: { defId: c.defId } })}
        onPointerLeave={() => hoverCard(null)}
        onContextMenu={(e) => showMenu(e, cardMenu(id))}
      >
        {hidden ? <CardBack /> : <CardFace defId={c.defId} />}
      </div>
      <div className="viewer-actions">
        {actions.map((a) => (
          <button key={a.label} onClick={a.run}>
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ log

export function LogPanel() {
  const show = useStore((s) => s.showLog);
  const log = useStore((s) => s.game!.log);
  const players = useStore((s) => s.game!.players);
  const defs = useStore((s) => s.game!.defs);
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const stick = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [log, show]);

  if (!show) return null;
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim()) dispatch({ type: 'chat', text });
    setText('');
  };
  const hoverDef = (defId: string | null) =>
    useStore.getState().set(defId ? { hoverCard: `log:${defId}`, preview: { defId } } : { hoverCard: null });

  return (
    <aside className="log-panel no-wheel no-pan">
      <div
        className="log-entries"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {log.map((l, i) => {
          const actor = l.actor ? players[l.actor] : undefined;
          return (
            <div key={`${l.seq}-${i}`} className={`log-entry ${l.kind ?? 'action'}`} style={{ ['--pc' as string]: actor?.color ?? '#777' }}>
              {l.kind === 'chat' && <b>{actor?.name ?? '?'}: </b>}
              {l.text}
              {l.cards && l.cards.length > 0 && (
                <span className="log-cards">
                  {[...new Set(l.cards)].map((d) => (
                    <span key={d} className="log-card" onPointerEnter={() => hoverDef(d)} onPointerLeave={() => hoverDef(null)}>
                      {defs[d]?.name ?? '?'}
                    </span>
                  ))}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <form onSubmit={send} className="chat">
        <input placeholder="Chat…" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
      </form>
    </aside>
  );
}

// ------------------------------------------------------------------ tokens

export function TokenDialog() {
  const dlg = useStore((s) => s.tokenDialog);
  const set = useStore((s) => s.set);
  const me = useStore((s) => s.me);
  const game = useStore((s) => s.game!);
  const [query, setQuery] = useState('');
  const [anyCard, setAnyCard] = useState(false);
  const [results, setResults] = useState<CardDef[]>([]);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(1);
  const [error, setError] = useState<string | null>(null);

  // tokens referenced by cards this player owns
  // tokens listed in the controller's imported decklist
  const deckTokens = useMemo(() => {
    if (!dlg) return [];
    return (game.players[dlg.controller]?.tokens ?? []).map((id) => game.defs[id]).filter((d): d is CardDef => !!d);
  }, [dlg, game.players, game.defs]);

  // tokens Scryfall says the controller's cards can make
  const related = useMemo(() => {
    if (!dlg) return [];
    const seen = new Map<string, string>();
    for (const d of deckTokens) seen.set(d.name, '');
    for (const c of Object.values(game.cards)) {
      if (c.owner !== (dlg.controller === me ? me : dlg.controller)) continue;
      for (const t of game.defs[c.defId]?.tokens ?? []) if (!seen.has(t.name)) seen.set(t.name, t.id);
    }
    return [...seen]
      .filter(([, id]) => id)
      .map(([name, id]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [dlg, game.cards, game.defs, me, deckTokens]);

  useEffect(() => {
    if (!dlg) {
      setQuery('');
      setResults([]);
      setCount(1);
      setError(null);
    }
  }, [dlg]);

  if (!dlg) return null;
  const close = () => set({ tokenDialog: null });

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await searchCards(query, anyCard);
      setResults(r);
      if (!r.length) setError('No matches');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setBusy(false);
    }
  };

  const create = (def: CardDef) => {
    dispatch({ type: 'createToken', def: { ...def, isToken: true }, controller: dlg.controller, count, x: dlg.x, y: dlg.y });
    close();
  };

  const createRelated = async (id: string) => {
    setBusy(true);
    try {
      create(await fetchCard(id));
    } catch {
      setError('Could not load that token from Scryfall');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog token-dialog no-wheel">
        <header>
          <strong>Create token for {game.players[dlg.controller]?.name}</strong>
          <div className="spacer" />
          <label className="count">
            Count <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <button onClick={close}>✕</button>
        </header>
        {deckTokens.length > 0 && (
          <div className="deck-tokens">
            <span className="muted">Your deck's tokens</span>
            <div className="token-results">
              {deckTokens.map((d) => (
                <button key={d.id} className="token-result" onClick={() => create(d)} title={d.name}>
                  <CardImage def={d} />
                </button>
              ))}
            </div>
          </div>
        )}
        {related.length > 0 && (
          <div className="related">
            <span className="muted">{deckTokens.length ? 'Also made by your cards:' : 'From your deck:'}</span>
            {related.map((t) => (
              <button key={t.id} disabled={busy} onClick={() => createRelated(t.id)}>
                {t.name}
              </button>
            ))}
          </div>
        )}
        <form onSubmit={search} className="row">
          <input autoFocus placeholder={anyCard ? 'Any card name…' : 'Token name or type, e.g. "treasure" or "1/1 soldier"'} value={query} onChange={(e) => setQuery(e.target.value)} />
          <label className="check">
            <input type="checkbox" checked={anyCard} onChange={(e) => setAnyCard(e.target.checked)} /> Any card (copies)
          </label>
          <button className="primary" disabled={busy || !query.trim()}>
            {busy ? '…' : 'Search'}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
        <div className="token-results">
          {results.map((d) => (
            <button key={d.id} className="token-result" onClick={() => create(d)} title={d.typeLine}>
              <CardImage def={d} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ planechase

export function PlanarPanel() {
  const planar = useStore((s) => s.game!.planar);
  const active = useStore((s) => (planar.active ? s.game!.cards[planar.active] : undefined));
  const [open, setOpen] = useState(true);
  if (!planar.active && planar.deck.length === 0) return null;
  return (
    <div className={`planar no-pan${open ? '' : ' collapsed'}`}>
      <header onClick={() => setOpen(!open)}>
        <strong>Planechase</strong>
        <span className="muted">{planar.deck.length} in deck</span>
        <span>{open ? '▾' : '▸'}</span>
      </header>
      {open && (
        <>
          {active ? (
            <div
              className="plane"
              onPointerEnter={() => useStore.getState().set({ hoverCard: active.id, preview: { defId: active.defId } })}
              onPointerLeave={() => hoverCard(null)}
            >
              <CardFace defId={active.defId} />
            </div>
          ) : (
            <p className="muted pad">No active plane yet.</p>
          )}
          <div className="row">
            <button onClick={() => dispatch({ type: 'planarRoll' })}>Roll planar die</button>
            <button onClick={() => dispatch({ type: 'planeswalk' })}>Planeswalk</button>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ help

const SHORTCUTS: [string, string][] = [
  ['Hover a card +', ''],
  ['T', 'Tap / untap (or click the card)'],
  ['F', 'Turn face down / up'],
  ['X', 'Transform'],
  ['+ / −', 'Add / remove a +1/+1 counter'],
  ['C', 'Create a token copy'],
  ['H / G / E', 'Move to hand / graveyard / exile'],
  ['K / B', 'Put on top / bottom of library'],
  ['P', 'Play from hand'],
  ['R', 'Reveal'],
  ['Anytime', ''],
  ['D', 'Draw a card'],
  ['M / Shift+M', 'Mill 1 / mill N'],
  ['S', 'Shuffle library'],
  ['/', 'Search library'],
  ['U', 'Untap all your permanents'],
  ['N / Shift+N', 'Next step / pass turn'],
  ['Ctrl+Z', 'Undo your last action'],
  ['1–4 / 0', 'Jump to a player (1 = you) / whole table'],
  ['L', 'Toggle log'],
  ['Esc', 'Close panels, clear selection'],
  ['Mouse', ''],
  ['Wheel', 'Zoom (trackpad: pan, pinch: zoom)'],
  ['Drag table / Space+drag / middle-drag', 'Pan'],
  ['Shift+drag table', 'Box-select cards'],
  ['Shift+click card', 'Add to selection'],
  ['Alt+drop on library', 'Put on the bottom'],
  ['Right-click', 'Card, pile and battlefield menus'],
];

export function HelpOverlay() {
  const show = useStore((s) => s.showHelp);
  const set = useStore((s) => s.set);
  if (!show) return null;
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ showHelp: false })}>
      <div className="dialog help no-wheel">
        <header>
          <strong>Keyboard & mouse</strong>
          <div className="spacer" />
          <button onClick={() => set({ showHelp: false })}>✕</button>
        </header>
        <dl>
          {SHORTCUTS.map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{v}</dd>
              </div>
            ) : (
              <h4 key={k}>{k}</h4>
            ),
          )}
        </dl>
      </div>
    </div>
  );
}
