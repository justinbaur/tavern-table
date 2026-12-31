// Floating panels: zone viewer, log + chat, planechase, help. (Tokens: TokenPanel.tsx.)

import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { MAX_CHAT, type CardId } from '../game/types';
import { isOut } from '../game/status';
import { isMobile } from '../mobile';
import { dispatch, useStore, type ViewerMode } from '../store';
import { CardBack, CardFace } from './CardFace';
import { beginCardPointer, useDrag } from './drag';
import { cardMenu, scryfallLink, showMenu } from './menus';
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
  const split = isLib && (v.mode === 'scry' || v.mode === 'surveil' || v.mode === 'look');

  const quick = (id: CardId): { label: string; run: () => void }[] => {
    if (v.owner !== me) return []; // another player's graveyard or exile: view only
    const gy = { label: 'Graveyard', run: () => cardOps.toZone([id], 'graveyard') };
    const hand = { label: 'Hand', run: () => cardOps.toZone([id], 'hand') };
    const field = { label: 'Battlefield', run: () => cardOps.toBattlefield([id]) };
    switch (v.mode) {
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
          <input autoFocus={!isMobile()} placeholder="Filter by name or type…" value={filter} onChange={(e) => setFilter(e.target.value)} />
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
      {split ? (
        <SplitLibrary owner={v.owner} ids={ids} mine={v.owner === me} mode={v.mode} />
      ) : (
        <div className="viewer-cards">
          {shown.map((id) => (
            <ViewerCard key={id} id={id} hidden={!isLib && !canSee(useStore.getState().game!, id, me)} actions={quick(id)} />
          ))}
          {shown.length === 0 && <div className="muted pad">No cards</div>}
        </div>
      )}
    </div>
  );
}

/**
 * Scry / surveil / look: the viewed cards split by where they now sit in the library.
 * Cards still in an unbroken run from the top are "on top" (in draw order); the rest have
 * been sent to the bottom. Cards sent to the graveyard or hand drop out of the library.
 */
function SplitLibrary({ owner, ids, mine, mode }: { owner: string; ids: CardId[]; mine: boolean; mode: ViewerMode }) {
  const library = useStore(useShallow((s) => s.game!.players[owner]?.zones.library ?? []));
  const viewed = new Set(ids);
  let run = 0;
  while (run < library.length && viewed.has(library[run])) run++;
  const top = library.slice(0, run);
  const bottom = ids.filter((id) => !top.includes(id));
  // with nothing else in the library, top and bottom are the same pile
  const wholeLibrary = run === library.length;

  const toBottom = { label: '↓ Bottom', run: (id: CardId) => cardOps.toZone([id], 'library', 'bottom') };
  const toGy = { label: 'Graveyard', run: (id: CardId) => cardOps.toZone([id], 'graveyard') };
  const toHand = { label: 'Hand', run: (id: CardId) => cardOps.toZone([id], 'hand') };
  const away = mode === 'surveil' ? toGy : toBottom;

  const topActions = (id: CardId, i: number) => {
    if (!mine) return [];
    const acts: ViewerAction[] = [];
    if (i > 0) acts.push({ label: '◀', title: 'Draw this one sooner', run: () => cardOps.toZone([id], 'library', i - 1) });
    if (i < top.length - 1) acts.push({ label: '▶', title: 'Draw this one later', run: () => cardOps.toZone([id], 'library', i + 1) });
    acts.push({ label: away.label, run: () => away.run(id) });
    if (mode === 'look') acts.push({ label: toHand.label, run: () => toHand.run(id) });
    return acts;
  };
  const bottomActions = (id: CardId) => {
    if (!mine) return [];
    const acts: ViewerAction[] = [{ label: '↑ Back on top', run: () => cardOps.toZone([id], 'library', 'top') }];
    if (mode === 'look') acts.push({ label: toHand.label, run: () => toHand.run(id) });
    return acts;
  };

  return (
    <div className="viewer-split">
      <section className="lib-group lib-top">
        <h4>
          Top of library <span className="muted">· leftmost is drawn next</span>
        </h4>
        <div className="viewer-cards">
          {top.map((id, i) => (
            <ViewerCard key={id} id={id} hidden={false} badge={`${i + 1}`} actions={topActions(id, i)} />
          ))}
          {top.length === 0 && <div className="muted pad">Nothing left on top</div>}
        </div>
      </section>
      {mode !== 'surveil' && (
        <section className="lib-group lib-bottom">
          <h4>
            Bottom of library <span className="muted">· rightmost is the very bottom</span>
          </h4>
          <div className="viewer-cards">
            {bottom.map((id) => (
              <ViewerCard key={id} id={id} hidden={false} actions={bottomActions(id)} />
            ))}
            {bottom.length === 0 && (
              <div className="muted pad">
                {wholeLibrary && top.length > 1 ? 'These are the only cards in the library.' : 'Nothing sent to the bottom yet'}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

type ViewerAction = { label: string; title?: string; run: () => void };

function ViewerCard({ id, hidden, actions, badge }: { id: CardId; hidden: boolean; actions: ViewerAction[]; badge?: string }) {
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
        {badge && <span className="viewer-badge">{badge}</span>}
      </div>
      <div className="viewer-actions">
        {actions.map((a) => (
          <button key={a.label} title={a.title} onClick={a.run}>
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ log

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** When a log line happened, in the viewer's own clock format (times come from the host's clock). */
function logTime(t: number): string {
  return TIME_FMT.format(new Date(t));
}

export function LogPanel() {
  const show = useStore((s) => s.showLog);
  const log = useStore((s) => s.game!.log);
  const players = useStore((s) => s.game!.players);
  const defs = useStore((s) => s.game!.defs);
  const spectating = useStore((s) => s.spectating);
  // an AI player who'll answer here
  const talksTo = useStore((s) => Object.values(s.game!.players).find((p) => p.bot && !isOut(p))?.name);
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
  // no hovering on touch: tap a card's name to see it
  const tapDef = (defId: string) => {
    if (!isMobile()) return;
    const link = scryfallLink(defId);
    useStore.getState().set({ menu: { x: 0, y: 0, items: link ? [link] : [], card: { defId } } });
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
              <time className="log-time" dateTime={new Date(l.t).toISOString()} title={new Date(l.t).toLocaleString()}>
                {logTime(l.t)}
              </time>
              {l.kind === 'chat' &&
                (l.from !== undefined ? (
                  <b title="Watching, not playing">👁 {l.from}: </b>
                ) : (
                  <b>{actor?.bot ? '🤖 ' : ''}{actor?.name ?? '?'}: </b>
                ))}
              {l.text}
              {l.cards && l.cards.length > 0 && (
                <span className="log-cards">
                  {[...new Set(l.cards)].map((d) => (
                    <span key={d} className="log-card" onPointerEnter={() => hoverDef(d)} onPointerLeave={() => hoverDef(null)} onClick={() => tapDef(d)}>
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
        <input placeholder={spectating ? 'Chat while you watch…' : talksTo ? `Chat, or talk to ${talksTo}…` : 'Chat…'} value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_CHAT} />
      </form>
    </aside>
  );
}

// ------------------------------------------------------------------ planechase

export function PlanarPanel() {
  const planar = useStore((s) => s.game!.planar);
  const active = useStore((s) => (planar.active ? s.game!.cards[planar.active] : undefined));
  const [open, setOpen] = useState(!isMobile());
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
              onClick={() => isMobile() && useStore.getState().set({ menu: { x: 0, y: 0, items: [], card: { defId: active.defId } } })}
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
  ['A', 'Attack a player (select several creatures first), or cast a spell on someone'],
  ['Q', 'Tilt 45° as summoning sick (click or T straightens it)'],
  ['F', 'Turn face down / up'],
  ['X', 'Transform'],
  ['+ / −', 'Add / remove a +1/+1 counter'],
  ['C', 'Create a token copy'],
  ['H / G / E', 'Move to hand / graveyard / exile'],
  ['K / B', 'Put on top / bottom of library'],
  ['P', 'Play from hand'],
  ['R', 'Reveal'],
  ['Hover a die on the table +', ''],
  ['Drag', 'Move it, keeping its number (drop on your card to put it there)'],
  ['R / double-click', 'Roll it'],
  ['+ / − / wheel', 'Turn it up / down one'],
  ['Del', 'Pick it up'],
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
  ['Shift+G', 'Rules glossary'],
  ['Esc', 'Close panels, clear selection'],
  ['Mouse', ''],
  ['Wheel', 'Zoom (trackpad: pan, pinch: zoom)'],
  ['Drag table / Space+drag / middle-drag', 'Pan'],
  ['Shift+drag table', 'Box-select cards'],
  ['Shift+click card', 'Add to selection'],
  ['Alt+drop on library', 'Put on the bottom'],
  ['Right-click', 'Card, pile and battlefield menus'],
  ['Drop a spell on an opponent', 'Cast it on the card or player you drop it on. AI players do what it says'],
  ['AI players', ''],
  ['Log (L)', 'Talk to them there. With several people around, start with their name'],
  ['Right-click its cards', 'Host only. Fix a mistake: tap, move, counters… (its library and mat work too)'],
  ["↶ …'s play", 'Host only. In the top bar: take back its last play, until someone else acts'],
];

const TOUCH: [string, string][] = [
  ['Cards', ''],
  ['Tap your card', 'Tap / untap it'],
  ['Tap any other card', 'See it up close, with everything you can do with it'],
  ['Hold any card', 'The same, for your own cards on the table too'],
  ['Drag your card', 'Move it, play it, or drop it on a pile. It floats above your finger and lands where it is drawn'],
  ['Drop a spell on an opponent', 'Cast it on the card or player you drop it on. AI players do what it says'],
  ['Select several', 'On a card’s sheet: then tap more cards, and tap, attack or move them together'],
  ['Swipe your hand', 'See the rest of it, when it’s too big to fit'],
  ['The table', ''],
  ['Drag / pinch', 'Look around / zoom'],
  ['Double-tap a mat', 'Zoom in there, or back out'],
  ['Tap a name at the top', 'Go to that player. Tap it again for their whole mat'],
  ['Hold a mat or a pile', 'Its menu'],
  ['Tap a die', 'Roll it, turn it up or down, or pick it up'],
  ['Buttons', ''],
  ['Players', 'Life, counters, commander damage and piles, for everyone'],
  ['Library', 'Draw, scry, search, shuffle…'],
  ['Board', 'Untap all, tokens and dice, tidy…'],
];

export function HelpOverlay() {
  const show = useStore((s) => s.showHelp);
  const set = useStore((s) => s.set);
  if (!show) return null;
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ showHelp: false })}>
      <div className="dialog help no-wheel">
        <header>
          <strong>{isMobile() ? 'Touch controls' : 'Keyboard & mouse'}</strong>
          <div className="spacer" />
          <button onClick={() => set({ showHelp: false, glossary: '' })}>📖 Rules glossary</button>
          <button onClick={() => set({ showHelp: false })}>✕</button>
        </header>
        <dl>
          {(isMobile() ? TOUCH : SHORTCUTS).map(([k, v]) =>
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
