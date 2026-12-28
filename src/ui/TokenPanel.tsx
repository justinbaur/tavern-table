// Token side panel: sits beside the table while you play. Click a token to
// create it (it lands in the row for its type), or drag it onto your own
// battlefield to create it right there.

import { useEffect, useMemo, useState } from 'react';
import { fetchCard, searchCards } from '../deck/scryfall';
import type { CardDef, PlayerId } from '../game/types';
import { isMobile } from '../mobile';
import { useStore } from '../store';
import { CardImage } from './CardFace';
import { tableDropPoint } from './drag';
import { beginDieDrag, dieOps } from './BoardDice';
import { Die } from './Dice';
import { dispatchFor } from './ops';
import { BOARD_DIE_SIDES } from '../game/types';

const DRAG_THRESHOLD = 5;

/** A token the panel can make: a def in hand, or a Scryfall id fetched on use. */
type TokenSource = { kind: 'def'; def: CardDef } | { kind: 'ref'; id: string; name: string };

interface Ghost {
  x: number;
  y: number;
  source: TokenSource;
}

export function TokenPanel() {
  const panel = useStore((s) => s.tokenPanel);
  const set = useStore((s) => s.set);
  const game = useStore((s) => s.game!);
  const zoom = useStore((s) => s.camera.zoom);
  const toast = useStore((s) => s.toast);
  const [query, setQuery] = useState('');
  const [anyCard, setAnyCard] = useState(false);
  const [results, setResults] = useState<CardDef[]>([]);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const me = useStore((s) => s.me);
  const controller = panel?.controller ?? null;
  const myColor = useStore((s) => (s.me ? s.game?.players[s.me]?.color : undefined) ?? '#e0a33a');

  // tokens listed in the controller's imported decklist
  const deckTokens = useMemo(() => {
    if (!controller) return [];
    return (game.players[controller]?.tokens ?? []).map((id) => game.defs[id]).filter((d): d is CardDef => !!d);
  }, [controller, game.players, game.defs]);

  // tokens Scryfall says the controller's cards can make (not already in the decklist)
  const related = useMemo(() => {
    if (!controller) return [];
    const seen = new Map<string, string>();
    for (const d of deckTokens) seen.set(d.name, '');
    for (const c of Object.values(game.cards)) {
      if (c.owner !== controller) continue;
      for (const t of game.defs[c.defId]?.tokens ?? []) if (!seen.has(t.name)) seen.set(t.name, t.id);
    }
    return [...seen]
      .filter(([, id]) => id)
      .map(([name, id]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [controller, game.cards, game.defs, deckTokens]);

  useEffect(() => setError(null), [controller]);

  if (!panel || !controller) return null;
  const close = () => set({ tokenPanel: null });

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

  const resolveDef = async (src: TokenSource): Promise<CardDef | null> => {
    if (src.kind === 'def') return src.def;
    try {
      return await fetchCard(src.id);
    } catch {
      toast('Could not load that token from Scryfall');
      return null;
    }
  };

  /** Create `count` of a token; with `at`, on that battlefield at that spot. */
  const create = async (src: TokenSource, at?: { controller: PlayerId; x: number; y: number }) => {
    setBusy(true);
    try {
      const def = await resolveDef(src);
      if (!def) return;
      dispatchFor(controller, { type: 'createToken', def: { ...def, isToken: true }, controller, count, x: at?.x, y: at?.y });
    } finally {
      setBusy(false);
    }
  };

  /** Click creates; dragging past a few pixels shows a ghost and creates where it's dropped. */
  const onTilePointerDown = (e: React.PointerEvent, src: TokenSource) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
      if (isMobile()) return cancel(); // the panel covers the table there: tap only
      dragging = true;
      document.body.classList.add('dragging');
      setGhost({ x: ev.clientX, y: ev.clientY, source: src });
    };
    const cancel = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      document.body.classList.remove('dragging');
      setGhost(null);
    };
    const up = (ev: PointerEvent) => {
      cancel();
      if (!dragging) {
        void create(src);
        return;
      }
      const at = tableDropPoint(ev.clientX, ev.clientY);
      if (!at) return;
      // tokens only go on your own battlefield
      if (at.controller !== controller) toast(controller === useStore.getState().me ? 'Tokens can only go on your own battlefield' : `Tokens go on ${game.players[controller]?.name}'s battlefield`);
      else void create(src, at);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel); // scrolling the panel by touch
  };

  const tile = (src: TokenSource, title: string) => (
    <button
      key={src.kind === 'def' ? src.def.id : src.id}
      className="token-result"
      title={`${title} — click to create, or drag onto your battlefield`}
      disabled={busy}
      onPointerDown={(e) => onTilePointerDown(e, src)}
    >
      {src.kind === 'def' ? <CardImage def={src.def} /> : <span className="token-ref">{src.name}</span>}
    </button>
  );

  return (
    <aside className="token-panel no-wheel no-pan">
      <header>
        <strong>Tokens &amp; dice</strong>
        <div className="spacer" />
        <button onClick={close} title="Close">
          ✕
        </button>
      </header>
      <div className="token-panel-opts">
        <label>
          Count
          <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} />
        </label>
      </div>
      <p className="muted small">
        {controller === me ? (isMobile() ? 'Tap to create.' : 'Click to create, or drag onto your battlefield.') : `🔧 Fixing ${game.players[controller]?.name}'s board: tokens you create here are theirs.`}
      </p>
      <div className="token-panel-body">
        <section>
          <h5>Dice</h5>
          <div className="dice-tray">
            {BOARD_DIE_SIDES.map((sides) => (
              <button
                key={sides}
                className="dice-tray-die"
                title={`d${sides}: click to put one on your mat, or drag it onto your mat or one of your cards`}
                onPointerDown={(e) =>
                  beginDieDrag(e, { sides, value: sides, color: myColor }, { onClick: () => dieOps.add(sides), onDrop: (at) => dieOps.add(sides, at) })
                }
              >
                <Die sides={sides} value={sides} color={myColor} size={34} />
                <span>d{sides}</span>
              </button>
            ))}
          </div>
          <p className="muted small">
            {isMobile()
              ? 'Tap one to put it on your mat. There, drag to move it (it keeps its number), or tap it to roll it or turn it. Drop one on a card to use it as a counter.'
              : 'Drag to move a die; it keeps its number. Double-click or R rolls it, the wheel or +/− turns it, right-click for more. Drop one on a card to use it as a counter.'}
          </p>
        </section>
        {deckTokens.length > 0 && (
          <section>
            <h5>From the decklist</h5>
            <div className="token-results">{deckTokens.map((d) => tile({ kind: 'def', def: d }, d.name))}</div>
          </section>
        )}
        {related.length > 0 && (
          <section>
            <h5>{deckTokens.length ? 'Also made by their cards' : 'Made by their cards'}</h5>
            <div className="token-results">{related.map((t) => tile({ kind: 'ref', id: t.id, name: t.name }, t.name))}</div>
          </section>
        )}
        <section>
          <h5>Search Scryfall</h5>
          <form onSubmit={search} className="token-search">
            <input placeholder={anyCard ? 'Any card name…' : 'e.g. "treasure" or "1/1 soldier"'} value={query} onChange={(e) => setQuery(e.target.value)} />
            <button className="primary" disabled={busy || !query.trim()}>
              {busy ? '…' : 'Search'}
            </button>
          </form>
          <label className="check">
            <input type="checkbox" checked={anyCard} onChange={(e) => setAnyCard(e.target.checked)} /> Any card (token copies)
          </label>
          {error && <p className="error">{error}</p>}
          <div className="token-results">{results.map((d) => tile({ kind: 'def', def: d }, d.typeLine))}</div>
        </section>
      </div>
      {ghost && (
        <div className="drag-ghost token-ghost" style={{ left: ghost.x - 50 * zoom, top: ghost.y - 70 * zoom, width: 100 * zoom, height: 140 * zoom }}>
          {ghost.source.kind === 'def' ? <CardImage def={ghost.source.def} /> : <span className="token-ref">{ghost.source.name}</span>}
        </div>
      )}
    </aside>
  );
}
