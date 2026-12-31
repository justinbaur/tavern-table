// The touch version's controls (see src/mobile.ts for when it's used). They
// replace the top bar, hand bar, context menu and hover preview; the table and
// every action underneath are the same ones the browser version uses.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { isOut, outLabel } from '../game/status';
import { MAX_HAND, STEP_LABELS, type PlayerId } from '../game/types';
import { dispatch, useStore, type MenuItem } from '../store';
import { CardBack } from './CardFace';
import { AbilityList, GameTimer, HandCard, isLandscape, LargeFace, MulliganBar, TakeBackButton } from './Hud';
import { areaMenu, attackItems, cardMenu, diceMenu, moreMenu, pileMenu, showMenu } from './menus';
import { NetDot, NetLabel } from './NetDot';
import { cardOps, libraryOps, openViewer, turnOps } from './ops';
import { PLAYER_COUNTERS } from './PlayerArea';
import { focusSeat, openCardSheet, toggleSelected } from './touch';

const S = () => useStore.getState();

const useMobileUi = create<{ hand: boolean; sheet: PlayerId | null }>(() => ({ hand: true, sheet: null }));

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const m = matchMedia(query);
      m.addEventListener('change', fn);
      return () => m.removeEventListener('change', fn);
    },
    () => matchMedia(query).matches,
  );
}

// ------------------------------------------------------------------ top

export function MobileTopBar() {
  const order = useStore(useShallow((s) => s.game!.order));
  const players = useStore((s) => s.game!.players);
  const turn = useStore((s) => s.game!.turn);
  const phase = useStore((s) => s.game!.phase);
  const me = useStore((s) => s.me);
  const code = useStore((s) => s.code);
  const botStatus = useStore((s) => s.botStatus);
  const spectating = useStore((s) => s.spectating);
  const watching = useStore((s) => s.watching.length);
  const myTurn = turn.active === me;

  const more = (e: React.MouseEvent) =>
    showMenu(
      e,
      [
        {
          label: `Copy room code (${code})`,
          onClick: () => void navigator.clipboard?.writeText(code ?? '').then(() => S().toast('Room code copied', 'info')),
        },
        ...(S().game!.settings.tableFlip && !spectating ? [{ label: 'Flip the table ┻━┻', onClick: () => dispatch({ type: 'flipTable' }) }] : []),
        ...moreMenu(),
      ],
      true,
    );

  return (
    <header className="m-top">
      <div className="m-seats">
        <button className="m-icon" onClick={more} aria-label="More">
          ☰
        </button>
        <nav>
          {order.map((pid) => (
            <button
              key={pid}
              className={`m-seat${turn.active === pid && phase === 'playing' ? ' active' : ''}${isOut(players[pid]) ? ' out' : ''}`}
              style={{ ['--pc' as string]: players[pid].color }}
              onClick={() => focusSeat(pid)}
            >
              {order.length > 1 && <NetDot pid={pid} />}
              <span className="name">
                {pid === me ? 'You' : players[pid].name}
                {players[pid].bot && botStatus[pid] && <small> {botStatus[pid]}</small>}
              </span>
              <b>{players[pid].life}</b>
            </button>
          ))}
          {order.length > 1 && (
            <button className="m-seat" onClick={() => focusSeat('all')}>
              Table
            </button>
          )}
        </nav>
      </div>
      <div className="m-turn">
        {phase === 'mulligan' ? (
          <span className="step on">Mulligans</span>
        ) : (
          <>
            <span className="muted">T{turn.number}</span>
            <span className="step on">{STEP_LABELS[turn.step]}</span>
          </>
        )}
        <GameTimer />
        {spectating && <span className="tag">Watching</span>}
        {watching > 0 && <span className="muted watch-count">👁 {watching}</span>}
        <div className="spacer" />
        {!spectating && <TakeBackButton />}
        {phase === 'playing' && !spectating && (
          <>
            {myTurn && turn.step === 'draw' && (
              <button className="primary" onClick={() => libraryOps.draw(1)}>
                Draw
              </button>
            )}
            <button className={myTurn ? 'primary' : ''} onClick={turnOps.next}>
              Next ›
            </button>
            <button className={myTurn ? 'primary' : ''} onClick={turnOps.pass}>
              Pass »
            </button>
          </>
        )}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------ hand

/** Narrowest strip of a fanned card you can still hit with a thumb; past that the hand scrolls. */
const MIN_STRIP = 38;

export function MobileHand() {
  const me = useStore((s) => s.me);
  const hand = useStore(useShallow((s) => (s.me ? s.game!.players[s.me].zones.hand : [])));
  const playing = useStore((s) => s.game!.phase === 'playing');
  const open = useMobileUi((s) => s.hand);
  // these cover the table, and need the room more
  const covered = useStore((s) => playing && (!!s.viewer || s.showLog || !!s.tokenPanel));
  const short = useMedia('(max-height: 500px)');
  const roomy = useMedia('(min-width: 700px) and (min-height: 700px)');
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const shown = !!me && (open || !playing) && !covered;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [shown]);
  if (!shown) return null;

  const cardW = short ? 62 : roomy ? 104 : 86;
  const fan = hand.length > 1 ? (width - cardW - 16) / (hand.length - 1) : cardW;
  const step = Math.min(cardW + 6, Math.max(MIN_STRIP, fan));
  const over = playing ? hand.length - MAX_HAND : 0;
  return (
    <div className="m-hand" data-drop="hand" style={{ ['--hand-w' as string]: `${cardW}px` }}>
      <MulliganBar />
      {over > 0 && <div className="m-over">⚠ Discard {over} at the end of your turn</div>}
      <div className={`m-hand-scroll${step > fan ? ' scrolls' : ''}`} ref={ref}>
        <div className="hand-cards" style={{ width: hand.length ? step * (hand.length - 1) + cardW : 0 }}>
          {hand.map((id, i) => (
            <HandCard key={id} id={id} index={i} left={i * step} />
          ))}
          {hand.length === 0 && <div className="hand-empty">Your hand is empty</div>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ tools

function Tool({ icon, label, on, dot, onClick }: { icon: string; label: string; on?: boolean; dot?: boolean; onClick: (e: React.MouseEvent) => void }) {
  return (
    <button className={on ? 'on' : ''} onClick={onClick}>
      <span className="icon">
        {icon}
        {dot && <i className="dot" />}
      </span>
      {label}
    </button>
  );
}

export function MobileTools() {
  const me = useStore((s) => s.me);
  const handSize = useStore((s) => (s.me ? s.game!.players[s.me].zones.hand.length : 0));
  const showLog = useStore((s) => s.showLog);
  const lastChat = useStore((s) => s.game!.log.findLast((l) => l.kind === 'chat' && (l.from !== undefined || l.actor !== s.me))?.seq ?? 0);
  const [seen, setSeen] = useState(lastChat);
  useEffect(() => {
    if (showLog) setSeen(lastChat);
  }, [showLog, lastChat]);
  const hand = useMobileUi((s) => s.hand);
  const sheet = useMobileUi((s) => s.sheet);
  // don't carry an open sheet into the next game
  useEffect(() => () => useMobileUi.setState({ hand: true, sheet: null }), []);

  return (
    <nav className="m-tools">
      <Tool icon="❤" label="Players" on={!!sheet} onClick={() => useMobileUi.setState({ sheet: me ?? S().game!.order[0] })} />
      {me && (
        <>
          <Tool icon="📚" label="Library" onClick={(e) => showMenu(e, pileMenu(me, 'library'))} />
          <Tool icon="▦" label="Board" onClick={(e) => showMenu(e, areaMenu(me))} />
          <Tool icon="↶" label="Undo" onClick={() => dispatch({ type: 'undo' })} />
          <Tool icon="🎲" label="Roll" onClick={(e) => showMenu(e, diceMenu())} />
        </>
      )}
      <Tool icon="💬" label="Log" on={showLog} dot={!showLog && lastChat > seen} onClick={() => S().set({ showLog: !showLog, viewer: null, tokenPanel: null })} />
      {me && <Tool icon="✋" label={`Hand ${handSize}`} on={hand} onClick={() => useMobileUi.setState({ hand: !hand })} />}
    </nav>
  );
}

/** What to do with the picked cards, while any are. */
export function SelectionBar() {
  const picked = useStore(useShallow((s) => s.selection.filter((id) => s.game!.cards[id])));
  const onTable = useStore((s) => picked.some((id) => s.game!.cards[id]?.zone === 'battlefield'));
  if (!picked.length) return null;
  const attack = attackItems(picked);
  return (
    <div className="m-picked">
      <span>{picked.length} picked</span>
      {onTable ? (
        <button onClick={() => cardOps.tap(picked)}>Tap</button>
      ) : (
        <button onClick={() => cardOps.toBattlefield(picked)}>Play</button>
      )}
      {attack.length > 0 && (
        <button onClick={(e) => (attack.length === 1 ? attack[0].onClick?.() : showMenu(e, attack))}>Attack</button>
      )}
      <button onClick={(e) => showMenu(e, cardMenu(picked[0]))}>More…</button>
      <button aria-label="Pick none" onClick={() => S().set({ selection: [] })}>
        ✕
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ sheets

/** A sheet from the bottom of the screen. Tapping outside closes it. */
function Sheet({ onClose, className = '', children }: { onClose: () => void; className?: string; children: ReactNode }) {
  // the tap that opened it can still send a click, or be half of a double-tap
  const ready = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => (ready.current = true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <div
      className="m-backdrop"
      onClickCapture={(e) => {
        if (!ready.current) e.stopPropagation();
        else if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`m-sheet ${className}`}>{children}</div>
    </div>
  );
}

/** The context menu as a sheet: submenus open in place, and a card's menu shows the card. */
export function MobileMenu() {
  const menu = useStore((s) => s.menu);
  const count = useRef(0);
  const last = useRef(menu);
  if (last.current !== menu) {
    last.current = menu;
    count.current++;
  }
  if (!menu) return null;
  return <MenuSheet key={count.current} menu={menu} />;
}

function MenuSheet({ menu }: { menu: NonNullable<ReturnType<typeof S>['menu']> }) {
  const [path, setPath] = useState<MenuItem[]>([]);
  const [big, setBig] = useState(false);
  const card = menu.card;
  const def = useStore((s) => (card?.defId ? s.game?.defs[card.defId] : undefined));
  const secret = useStore((s) => !!def && !!card?.id && !!s.game?.cards[card.id]?.faceDown);
  const pickable = useStore((s) => {
    const c = card?.id ? s.game?.cards[card.id] : undefined;
    return !!c && !!s.me && ((c.zone === 'battlefield' && c.controller === s.me) || (c.zone === 'hand' && c.owner === s.me));
  });
  const close = () => S().set({ menu: null });
  const here = path[path.length - 1];
  const items = here?.submenu ?? menu.items;

  if (big && def) {
    return (
      <div className="m-big" onClick={() => setBig(false)}>
        <LargeFace def={def} transformed={card?.transformed} />
      </div>
    );
  }
  return (
    <Sheet onClose={close} className={card && !here ? 'with-card' : ''}>
      {card && !here && (
        <div className="m-card">
          <div className={`m-card-face${def && isLandscape(def) ? ' landscape' : ''}`} onClick={() => def && setBig(true)}>
            {def ? <LargeFace def={def} transformed={card.transformed} /> : <CardBack />}
          </div>
          {secret && <div className="preview-note">Face down — hidden from others</div>}
          <AbilityList id={card.id} />
        </div>
      )}
      <div className="m-items">
        {here && (
          <button className="m-item back" onClick={() => setPath(path.slice(0, -1))}>
            ‹ {here.label}
          </button>
        )}
        {items.map((it, i) =>
          it.divider ? (
            <hr key={i} />
          ) : (
            <button
              key={i}
              className="m-item"
              disabled={it.disabled}
              onClick={() => {
                if (it.submenu) return setPath([...path, it]);
                close();
                it.onClick?.();
              }}
            >
              <span>{it.label}</span>
              {it.submenu && <span className="muted">›</span>}
            </button>
          ),
        )}
        {/* always in reach, however long the list */}
        <div className="m-foot">
          {!here && pickable && (
            <button
              className="m-item"
              onClick={() => {
                close();
                toggleSelected(card!.id!);
              }}
            >
              {S().selection.includes(card!.id!) ? 'Unpick' : 'Select several'}
            </button>
          )}
          <button className="m-item" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** Everything in a mat's side columns, at a size for fingers. */
export function PlayerSheet() {
  const pid = useMobileUi((s) => s.sheet);
  const known = useStore((s) => !!pid && !!s.game?.players[pid]);
  if (!pid || !known) return null;
  return <PlayerDetails pid={pid} />;
}

function Stepper({ value, onStep, label }: { value: number; onStep: (d: number) => void; label: string }) {
  return (
    <span className="m-stepper">
      <button aria-label={`${label}: one less`} disabled={value <= 0} onClick={() => onStep(-1)}>
        −
      </button>
      <b>{value}</b>
      <button aria-label={`${label}: one more`} onClick={() => onStep(1)}>
        +
      </button>
    </span>
  );
}

function PlayerDetails({ pid }: { pid: PlayerId }) {
  const order = useStore(useShallow((s) => s.game!.order));
  const players = useStore((s) => s.game!.players);
  const watching = useStore((s) => s.spectating);
  const commander = useStore((s) => s.game!.players[pid].zones.command[0]);
  const p = players[pid];
  const show = (sheet: PlayerId | null) => useMobileUi.setState({ sheet });
  const close = () => show(null);
  const life = (delta: number) => (
    <button disabled={watching} onClick={() => dispatch({ type: 'life', player: pid, delta })}>
      {delta > 0 ? `+${delta}` : `−${-delta}`}
    </button>
  );
  const library = pileMenu(pid, 'library');
  const board = areaMenu(pid);
  const pile = (zone: 'graveyard' | 'exile' | 'command', label: string) => (
    <button
      disabled={!p.zones[zone].length}
      onClick={() => {
        close();
        if (zone === 'command' && p.zones.command.length === 1) openCardSheet(commander);
        else {
          S().set({ showLog: false, tokenPanel: null });
          openViewer({ owner: pid, zone, mode: 'view' });
        }
      }}
    >
      {label} <b>{p.zones[zone].length}</b>
    </button>
  );
  const menu = (e: React.MouseEvent, items: MenuItem[]) => {
    close();
    showMenu(e, items);
  };

  return (
    <Sheet onClose={close} className="m-player">
      <nav className="m-tabs">
        {order.map((id) => (
          <button key={id} className={id === pid ? 'on' : ''} style={{ ['--pc' as string]: players[id].color }} onClick={() => show(id)}>
            {players[id].name}
          </button>
        ))}
      </nav>
      <div className="m-player-body">
        <div className="m-life">
          {life(-5)}
          {life(-1)}
          <span className={`value${p.life <= 0 ? ' dead' : ''}`}>{p.life}</span>
          {life(1)}
          {life(5)}
        </div>
        <p className="muted m-meta">
          <NetDot pid={pid} /> <NetLabel pid={pid} /> ✋ {p.zones.hand.length} in hand
          {outLabel(p) && <span className="tag">{outLabel(p)}</span>}
        </p>
        <div className="m-piles">
          <button disabled={!library.length} onClick={(e) => menu(e, library)}>
            Library <b>{p.zones.library.length}</b>
          </button>
          {pile('graveyard', 'Graveyard')}
          {pile('exile', 'Exile')}
          {pile('command', 'Command')}
          {board.length > 0 && <button onClick={(e) => menu(e, board)}>Board…</button>}
        </div>
        {order.length > 1 && (
          <section>
            <h5>Commander damage from</h5>
            {order
              .filter((id) => id !== pid)
              .map((id) => (
                <div key={id} className="m-line">
                  <i className="dot" style={{ background: players[id].color }} />
                  <span>{players[id].name}</span>
                  {watching ? (
                    <b>{p.cmdDamage[id] ?? 0}</b>
                  ) : (
                    <Stepper
                      label={`Commander damage from ${players[id].name}`}
                      value={p.cmdDamage[id] ?? 0}
                      onStep={(delta) => dispatch({ type: 'cmdDamage', player: pid, source: id, delta })}
                    />
                  )}
                </div>
              ))}
          </section>
        )}
        <section>
          <h5>Counters</h5>
          {PLAYER_COUNTERS.map((c) => (
            <div key={c.kind} className="m-line">
              <span>
                {c.icon} {c.title ?? c.kind}
              </span>
              {watching ? (
                <b>{p.counters[c.kind] ?? 0}</b>
              ) : (
                <Stepper
                  label={c.kind}
                  value={p.counters[c.kind] ?? 0}
                  onStep={(delta) => dispatch({ type: 'playerCounter', player: pid, kind: c.kind, delta })}
                />
              )}
            </div>
          ))}
        </section>
      </div>
      <div className="m-foot">
        <button className="m-item" onClick={close}>
          Close
        </button>
      </div>
    </Sheet>
  );
}
