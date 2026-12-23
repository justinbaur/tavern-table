// Screen-fixed overlays: top bar, hand, mulligan bar, preview, drag ghost,
// context menu, number prompt, toasts.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { MAX_DICE, MAX_HAND, STEP_LABELS, turnSteps, type CardId } from '../game/types';
import { largeImage } from '../deck/scryfall';
import { isOut } from '../game/status';
import { safeImage } from '../game/validate';
import { dispatch, lastBotPlay, takeBackBotPlay, useStore, type MenuItem } from '../store';
import { CardBack, CardFace } from './CardFace';
import { beginCardPointer, useDrag } from './drag';
import { cardMenu, showMenu } from './menus';
import { askNumber, canSee, cardOps, libraryOps, turnOps } from './ops';

const DICE = [4, 6, 8, 10, 12, 20];
import logoMark from '../assets/logo-mark.webp';
import { NetDot, NetLabel } from './NetDot';
import { findTerm, ruleLabel } from '../rules/glossary';
import { hoverCard, useClearHoverOnUnmount } from './PlayerArea';

// ------------------------------------------------------------------ top bar

export function TopBar() {
  const code = useStore((s) => s.code);
  const status = useStore((s) => s.status);
  const statusMsg = useStore((s) => s.statusMsg);
  const turn = useStore((s) => s.game!.turn);
  const upkeep = useStore((s) => s.game!.settings.upkeep);
  const phase = useStore((s) => s.game!.phase);
  const order = useStore(useShallow((s) => s.game!.order));
  const players = useStore((s) => s.game!.players);
  const botStatus = useStore((s) => s.botStatus);
  const botsPaused = useStore((s) => s.botsPaused);
  const hasBots = useStore((s) => s.role === 'host' && Object.values(s.game!.players).some((p) => p.bot));
  const me = useStore((s) => s.me);
  const hostId = useStore((s) => s.game!.hostId);
  const snap = useStore((s) => s.snap);
  const showLog = useStore((s) => s.showLog);
  const sounds = useStore((s) => s.sounds);
  const hasPlanar = useStore((s) => s.game!.planar.deck.length > 0 || !!s.game!.planar.active);
  const set = useStore((s) => s.set);
  const tokensOpen = useStore((s) => !!s.tokenPanel);
  const canFlip = useStore((s) => s.game!.settings.tableFlip && s.game!.phase !== 'lobby');
  const spectating = useStore((s) => s.spectating);
  const watching = useStore((s) => s.watching);
  const [copied, setCopied] = useState(false);

  const copy = () => {
    if (!code) return;
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  const diceMenu = (e: React.MouseEvent) =>
    showMenu(e, [
      ...DICE.map((sides) => ({ label: `Roll d${sides}`, onClick: () => dispatch({ type: 'roll', sides }) })),
      {
        label: 'Roll several…',
        submenu: DICE.map((sides) => ({
          label: `Nd${sides}…`,
          onClick: () =>
            askNumber(`How many d${sides}? (max ${MAX_DICE})`, 2, (count) =>
              dispatch({ type: 'roll', sides, count: Math.min(MAX_DICE, count) }),
            ),
        })),
      },
      { divider: true, label: '' },
      { label: 'Flip a coin', onClick: () => dispatch({ type: 'coin' }) },
      ...(hasPlanar
        ? [
            { divider: true, label: '' },
            { label: 'Roll planar die', onClick: () => dispatch({ type: 'planarRoll' }) },
            { label: 'Planeswalk', onClick: () => dispatch({ type: 'planeswalk' }) },
          ]
        : []),
    ]);

  const moreMenu = (e: React.MouseEvent) =>
    showMenu(e, [
      { label: `${snap ? '✓ ' : ''}Snap to grid`, onClick: () => set({ snap: !snap }) },
      { label: `${showLog ? '✓ ' : ''}Show log`, hint: 'L', onClick: () => set({ showLog: !showLog }) },
      { label: `${sounds ? '✓ ' : ''}Sound effects`, onClick: () => set({ sounds: !sounds }) },
      { label: 'Settings…', onClick: () => set({ showSettings: true }) },
      { label: 'Keyboard shortcuts', hint: '?', onClick: () => set({ showHelp: true }) },
      { label: 'Rules glossary', hint: '⇧G', onClick: () => set({ glossary: '' }) },
      ...(hasBots ? [{ label: botsPaused ? '▶ Resume AI players' : '⏸ Pause AI players', onClick: () => set({ botsPaused: !botsPaused }) }] : []),
      { divider: true, label: '' },
      ...(spectating ? [] : [{ label: 'Concede', onClick: () => confirm('Concede the game?') && dispatch({ type: 'concede' }) }]),
      { label: spectating ? 'Stop watching' : 'Leave table', onClick: () => confirm('Leave this table?') && useStore.getState().leave() },
    ], true);

  const isMyTurn = turn.active === me;

  return (
    <header className="topbar">
      <div className="brand">
        <img src={logoMark} alt="" width={28} height={28} />
        <span>Tavern Table</span>
      </div>
      <button className={`room-code status-${status}`} onClick={copy} title={statusMsg ?? `Connection: ${status} — click to copy code`}>
        <span className="status-dot" />
        {copied ? 'Copied!' : code}
      </button>
      <nav className="turn-order">
        {order.map((pid) => (
          <button
            key={pid}
            className={`seat${turn.active === pid ? ' active' : ''}${isOut(players[pid]) ? ' out' : ''}`}
            style={{ ['--pc' as string]: players[pid].color }}
            onClick={() => useStore.getState().focus(pid)}
            title="Jump to this player's area"
          >
            {order.length > 1 && <NetDot pid={pid} />}
            {players[pid].bot && <span title="AI player">🤖 </span>}
            {players[pid].name}
            {pid === me && <small> (you)</small>}
            {botStatus[pid] && <small className="bot-status"> {botStatus[pid]}</small>}
            {order.length > 1 && pid !== hostId && <NetLabel pid={pid} />}
          </button>
        ))}
      </nav>
      {phase === 'playing' && (
        <div className="steps">
          <span className="turn-num">T{turn.number}</span>
          {turnSteps({ upkeep }).map((s) =>
            // your draw step waits for you: the chip draws your card
            s === 'draw' && turn.step === 'draw' && isMyTurn ? (
              <button key={s} className="step on step-draw" onClick={() => libraryOps.draw(1)} title="Draw a card for the turn">
                Draw ▸
              </button>
            ) : (
              <span key={s} className={`step${turn.step === s ? ' on' : ''}`}>
                {STEP_LABELS[s]}
              </span>
            ),
          )}
          {!spectating && (
            <>
              <button className={isMyTurn ? 'primary' : ''} onClick={turnOps.next} title="Next step (N)">
                Next ›
              </button>
              <button className={isMyTurn ? 'primary' : ''} onClick={turnOps.pass} title="Pass turn (Shift+N)">
                Pass turn »
              </button>
            </>
          )}
        </div>
      )}
      {phase === 'mulligan' && <div className="steps"><span className="step on">Mulligans</span></div>}
      <div className="spacer" />
      {watching.length > 0 && (
        <span className="watchers" title={`Watching: ${watching.join(', ')}`}>
          👁 {watching.length}
        </span>
      )}
      {spectating ? (
        <span className="tag watch-tag" title="You're watching: you see the table, not anyone's hand, and can't change anything">
          Watching
        </span>
      ) : (
        <>
          <button onClick={() => dispatch({ type: 'undo' })} title="Undo your last action (Ctrl+Z)">
            ↶ Undo
          </button>
          <TakeBackButton />
          <button
            className={tokensOpen ? 'on' : ''}
            onClick={() => set({ tokenPanel: tokensOpen ? null : me ? { controller: me } : null })}
            title="Tokens and dice to put on the table"
          >
            Tokens &amp; dice
          </button>
          {canFlip && (
            <button className="flip-btn" onClick={() => dispatch({ type: 'flipTable' })} title="Flip the table (╯°□°)╯︵ ┻━┻">
              ┻━┻
            </button>
          )}
          <button onClick={diceMenu} title="Dice, coin, planar die">
            🎲
          </button>
        </>
      )}
      <button onClick={moreMenu} title="More">
        ☰
      </button>
    </header>
  );
}

/** Host only: undo an AI player's last play, while it's still the last thing that happened. */
function TakeBackButton() {
  // the play follows from the game's history, which changes along with `game`
  const who = useStore((s) => (s.game ? s.game.players[lastBotPlay()?.bot ?? '']?.name : undefined));
  const what = useStore(() => lastBotPlay()?.what);
  if (!who || !what) return null;
  return (
    <button onClick={takeBackBotPlay} title={`Take back ${who}'s last play: ${what}`}>
      ↶ {who}'s play
    </button>
  );
}

/** Seconds since the link stopped being connected, ticking; null while connected (or closed). */
export function useOutageSeconds(): number | null {
  const down = useStore((s) => s.status !== 'connected' && s.status !== 'closed');
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!down) {
      setSince(null);
      return;
    }
    setSince(Date.now());
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [down]);
  return down && since !== null ? Math.max(0, Math.floor((now - since) / 1000)) : null;
}

/** "45s" or "2m 05s". */
export function formatOutage(sec: number): string {
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`;
}

export function ConnectionBanner() {
  const status = useStore((s) => s.status);
  const msg = useStore((s) => s.statusMsg);
  const outage = useOutageSeconds();
  if (status === 'connected' || status === 'closed') return null;
  return (
    <div className="banner" role="status">
      {msg ?? (status === 'connecting' ? 'Connecting…' : 'Reconnecting…')}
      {outage !== null && outage >= 3 && <span className="banner-time"> · still trying ({formatOutage(outage)})</span>}
    </div>
  );
}

// ------------------------------------------------------------------ hand

export function HandBar() {
  const me = useStore((s) => s.me);
  const hand = useStore(useShallow((s) => (s.me ? s.game!.players[s.me].zones.hand : [])));
  const playing = useStore((s) => s.game!.phase === 'playing');
  const over = playing ? hand.length - MAX_HAND : 0;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!me) return null;
  const cardW = 112;
  const step = hand.length > 1 ? Math.min(cardW + 6, (width - cardW - 24) / (hand.length - 1)) : cardW;
  return (
    <div className="hand-bar no-wheel" data-drop="hand" ref={ref}>
      <MulliganBar />
      {over > 0 && (
        <div className="hand-warning" role="status">
          ⚠ {hand.length} cards in hand. Discard {over} at the end of your turn (max {MAX_HAND}).
        </div>
      )}
      <div className="hand-cards" style={{ width: hand.length ? step * (hand.length - 1) + cardW : 0 }}>
        {hand.map((id, i) => (
          <HandCard key={id} id={id} index={i} left={i * step} />
        ))}
        {hand.length === 0 && <div className="hand-empty">Your hand is empty</div>}
      </div>
    </div>
  );
}

function HandCard({ id, index, left }: { id: CardId; index: number; left: number }) {
  const c = useStore((s) => s.game!.cards[id]);
  const selected = useStore((s) => s.selection.includes(id));
  const toBottom = useStore((s) => (s.me ? s.game!.players[s.me].toBottom : 0));
  const dragging = useDrag((s) => !!s.drag?.cards.includes(id));
  useClearHoverOnUnmount(id);
  if (!c) return null;
  const onClick = (ev: PointerEvent) => {
    if (toBottom > 0) dispatch({ type: 'bottomCard', card: id });
    else if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
      const s = useStore.getState();
      s.set({ selection: selected ? s.selection.filter((x) => x !== id) : [...s.selection, id] });
    }
  };
  const ids = () => {
    const sel = useStore.getState().selection;
    return sel.includes(id) ? sel.filter((x) => useStore.getState().game!.cards[x]?.zone === 'hand') : [id];
  };
  return (
    <div
      className={`card hand-card${selected ? ' selected' : ''}${dragging ? ' ghosted' : ''}${toBottom > 0 ? ' pick' : ''}`}
      style={{ left, zIndex: index }}
      data-hand-index={index}
      onPointerDown={(e) => beginCardPointer(e, { cards: ids(), primary: id, onClick })}
      onDoubleClick={() => toBottom === 0 && cardOps.toBattlefield(ids())}
      onPointerEnter={() => hoverCard(id)}
      onPointerLeave={() => hoverCard(null)}
      onContextMenu={(e) => showMenu(e, cardMenu(id))}
    >
      <CardFace defId={c.defId} />
    </div>
  );
}

function MulliganBar() {
  const phase = useStore((s) => s.game!.phase);
  const p = useStore((s) => (s.me ? s.game!.players[s.me] : null));
  const waiting = useStore(
    useShallow((s) =>
      s.game!.order.filter((id) => {
        const q = s.game!.players[id];
        return !q.conceded && (!q.kept || q.toBottom > 0);
      }),
    ),
  );
  const players = useStore((s) => s.game!.players);
  if (phase !== 'mulligan' || !p) return null;
  return (
    <div className="mulligan-bar no-pan">
      {!p.kept ? (
        <>
          <span>
            {p.mulligans === 0 ? 'Opening hand' : `Mulligan ${p.mulligans}`} — keep these {p.zones.hand.length}?
          </span>
          <button onClick={() => dispatch({ type: 'mulligan' })}>Mulligan</button>
          <button className="primary" onClick={() => dispatch({ type: 'keep' })}>
            Keep
          </button>
        </>
      ) : p.toBottom > 0 ? (
        <span>
          Click {p.toBottom === 1 ? 'a card' : `${p.toBottom} cards`} to put on the bottom of your library
        </span>
      ) : (
        <span>Waiting for {waiting.map((id) => players[id].name).join(', ')}…</span>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ preview

export function Preview() {
  const preview = useStore((s) => s.preview);
  const hovering = useStore((s) => s.hoverCard !== null);
  const def = useStore((s) => (preview ? s.game?.defs[preview.defId] : undefined));
  const dragging = useDrag((s) => !!s.drag);
  // read live so markers added while hovering show up
  const abilities = useStore(useShallow((s) => (s.hoverCard ? (s.game?.cards[s.hoverCard]?.abilities ?? []) : [])));
  if (!def || !preview || !hovering || dragging) return null;
  const img = safeImage(preview.transformed && def.images[1] ? def.images[1] : def.images[0]);
  const face = preview.transformed && def.faces[1] ? def.faces[1] : def.faces[0];
  const landscape = /\b(Plane|Phenomenon|Battle)\b/.test(def.typeLine) || def.layout === 'split';
  return (
    <div className={`preview${landscape ? ' landscape' : ''}`}>
      {img ? (
        <img
          src={largeImage(img)}
          alt={def.name}
          className={preview.transformed && def.rotateOnTransform ? 'rot180' : ''}
        />
      ) : (
        <div className="preview-text">
          <strong>{face.name}</strong> <span>{face.manaCost}</span>
          <em>{face.typeLine}</em>
          <p>{face.oracleText}</p>
        </div>
      )}
      {preview.faceDown && <div className="preview-note">Face down — hidden from others</div>}
      {abilities.length > 0 && (
        <div className="preview-abilities">
          {abilities.map((a) => {
            const term = findTerm(a);
            return (
              <span key={a} className="ability" title={term ? `${term.text} (${ruleLabel(term)})` : undefined}>
                {a}
                {term && <small className="ability-def">{term.text}</small>}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ drag ghost

export function DragLayer() {
  const drag = useDrag((s) => s.drag);
  const primary = useStore((s) => (drag ? s.game?.cards[drag.primary] : undefined));
  const visible = useStore((s) => (drag && s.game ? canSee(s.game, drag.primary, s.me) : false));
  if (!drag || !primary) return null;
  return (
    <div
      className="drag-ghost"
      style={{ left: drag.x - drag.grabX, top: drag.y - drag.grabY, width: drag.width, height: drag.width * 1.4 }}
    >
      {visible ? <CardFace defId={primary.defId} transformed={primary.transformed} /> : <CardBack />}
      {drag.cards.length > 1 && <span className="drag-count">{drag.cards.length}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ context menu

export function ContextMenu() {
  const menu = useStore((s) => s.menu);
  const set = useStore((s) => s.set);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [flip, setFlip] = useState(false);

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - r.width - 8);
    setPos({ x, y: Math.min(menu.y, window.innerHeight - r.height - 8) });
    // open submenus leftwards when there isn't room for one on the right
    setFlip(x + r.width * 2 + 8 > window.innerWidth);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.ctx-menu')) set({ menu: null });
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menu, set]);

  if (!menu) return null;
  return (
    <div
      className={`ctx-menu${flip ? ' flip' : ''}`}
      ref={ref}
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <MenuList items={menu.items} close={() => set({ menu: null })} />
    </div>
  );
}

function MenuList({ items, close }: { items: MenuItem[]; close: () => void }) {
  return (
    <ul>
      {items.map((it, i) =>
        it.divider ? (
          <li key={i} className="divider" />
        ) : (
          <li
            key={i}
            className={`${it.submenu ? 'has-sub' : ''}${it.disabled ? ' disabled' : ''}`}
            onClick={(e) => {
              if (it.submenu || it.disabled) return;
              e.stopPropagation();
              close();
              it.onClick?.();
            }}
          >
            <span>{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
            {it.submenu && <span className="arrow">›</span>}
            {it.submenu && (
              <div className="ctx-menu sub">
                <MenuList items={it.submenu} close={close} />
              </div>
            )}
          </li>
        ),
      )}
    </ul>
  );
}

// ------------------------------------------------------------------ prompt

export function NumberPromptDialog() {
  const prompt = useStore((s) => s.prompt);
  const set = useStore((s) => s.set);
  const [value, setValue] = useState('');
  useEffect(() => {
    if (prompt) setValue(prompt.value === undefined ? '' : String(prompt.value));
  }, [prompt]);
  if (!prompt) return null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = parseInt(value, 10);
    set({ prompt: null });
    if (Number.isFinite(n) && n > 0) prompt.onSubmit(n);
  };
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && set({ prompt: null })}>
      <form className="dialog small" onSubmit={submit}>
        <label>{prompt.title}</label>
        <input type="number" min={1} autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
        <div className="row end">
          <button type="button" onClick={() => set({ prompt: null })}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={!(parseInt(value, 10) > 0)}>
            OK
          </button>
        </div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ toasts

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
