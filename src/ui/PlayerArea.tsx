import { memo, useEffect } from 'react';
import { NetDot, NetLabel } from './NetDot';
import { BoardDice } from './BoardDice';
import { useShallow } from 'zustand/react/shallow';
import { AREA_H, AREA_W, CARD_W, MAT, ZONE_LABEL, type AreaRect, type Rect } from '../game/geometry';
import { MAX_HAND, STEP_LABELS, turnSteps, type CardId, type GameState, type PlayerId } from '../game/types';
import { outLabel } from '../game/status';
import { dispatch, useStore } from '../store';
import { CardBack, CardImage, counterBadge, ptLabel } from './CardFace';
import { beginCardPointer, useDrag } from './drag';
import { areaMenu, cardMenu, pileMenu, showMenu } from './menus';
import { MatRoll } from './Dice';
import { cardOps, libraryOps, openViewer, targets } from './ops';
import { manaSymbol } from './symbols';

export function hoverCard(id: CardId | null) {
  const s = useStore.getState();
  if (!id) {
    if (s.hoverCard) s.set({ hoverCard: null });
    return;
  }
  const c = s.game?.cards[id];
  if (!c) return;
  const visible =
    c.zone === 'hand' ? c.owner === s.me : c.zone === 'library' ? false : !c.faceDown || c.controller === s.me || c.owner === s.me;
  s.set({
    hoverCard: id,
    preview: visible ? { defId: c.defId, transformed: c.transformed, faceDown: c.faceDown } : s.preview,
  });
}

/** Cards can unmount under the cursor (played, moved); never leave a stale hover behind. */
export function useClearHoverOnUnmount(id: CardId) {
  useEffect(
    () => () => {
      if (useStore.getState().hoverCard === id) useStore.getState().set({ hoverCard: null });
    },
    [id],
  );
}

function toggleSelect(id: CardId) {
  const s = useStore.getState();
  s.set({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] });
}

export const PlayerArea = memo(function PlayerArea({ pid, rect }: { pid: PlayerId; rect: AreaRect }) {
  const color = useStore((s) => s.game!.players[pid]?.color);
  const isActive = useStore((s) => s.game!.turn.active === pid && s.game!.phase === 'playing');
  const isMe = useStore((s) => s.me === pid);
  const identity = useStore((s) => colorIdentity(s.game!, pid));
  const cardIds = useStore(
    useShallow((s) => s.game!.battlefield.filter((id) => s.game!.cards[id]?.controller === pid)),
  );

  const onContextMenu = (e: React.MouseEvent) => {
    if ((e.target as Element).closest('.card, .pile, .command-zone, button')) return;
    e.stopPropagation();
    showMenu(e, areaMenu(pid));
  };

  return (
    <div
      className={`area mat${isActive ? ' active' : ''}${isMe ? ' mine' : ''}${rect.flipped ? ' flipped' : ''}`}
      data-drop={`area:${pid}`}
      style={{
        left: rect.x,
        top: rect.y,
        width: AREA_W,
        height: AREA_H,
        ['--pc' as string]: color,
        background: clothBackground(identity, color),
      }}
      onContextMenu={onContextMenu}
    >
      <Watermark identity={identity} />
      <Zone rect={MAT.creatures} label="Creatures" />
      <Zone rect={MAT.other} label="Artifacts & Enchantments" />
      <Zone rect={MAT.lands} label="Lands" />
      <CommandZone pid={pid} />
      <LifeZone pid={pid} identity={identity} />
      <Pile pid={pid} zone="library" />
      <Pile pid={pid} zone="graveyard" />
      <Pile pid={pid} zone="exile" />
      <StepStrip pid={pid} />
      {cardIds.map((id) => (
        <BattlefieldCard key={id} id={id} />
      ))}
      <BoardDice pid={pid} />
    </div>
  );
});

// ------------------------------------------------------------------ cloth

const WUBRG = ['W', 'U', 'B', 'R', 'G'] as const;
const MANA_TINT: Record<string, string> = {
  W: '#d9cfa8',
  U: '#2f6fb0',
  B: '#4a3d55',
  R: '#b8432f',
  G: '#2f8a4e',
};

/** The player's colour identity (WUBRG order), from every card they own. */
function colorIdentity(game: GameState, pid: PlayerId): string {
  const seen = new Set<string>();
  for (const c of Object.values(game.cards)) {
    if (c.owner !== pid) continue;
    for (const col of game.defs[c.defId]?.colorIdentity ?? []) seen.add(col);
  }
  return WUBRG.filter((c) => seen.has(c)).join('');
}

/** Neoprene-style cloth tinted by colour identity (or the seat colour if colourless). */
function clothBackground(identity: string, seat: string): string {
  const tints = identity ? [...identity].map((c) => MANA_TINT[c]) : [seat];
  const stops = tints.length === 1 ? [tints[0], tints[0]] : tints;
  const gradient = `linear-gradient(135deg, ${stops
    .map((t, i) => `color-mix(in srgb, ${t} 34%, transparent) ${Math.round((i / (stops.length - 1)) * 100)}%`)
    .join(', ')})`;
  return [
    'radial-gradient(ellipse at center, rgba(0,0,0,0) 40%, rgba(0,0,0,0.45) 100%)',
    CLOTH_NOISE,
    gradient,
    '#101816',
  ].join(', ');
}

// fine fabric grain, generated once as an SVG data URI
const CLOTH_NOISE = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>',
)}")`;

function Watermark({ identity }: { identity: string }) {
  const symbols = identity ? [...identity] : ['C'];
  const cx = MAT.other.x + MAT.other.w / 2;
  const cy = MAT.other.y + MAT.other.h / 2;
  const radius = symbols.length > 1 ? 120 : 0;
  return (
    <div className="watermark">
      {symbols.map((c, i) => {
        const a = (i / symbols.length) * Math.PI * 2 - Math.PI / 2;
        return (
          <img
            key={c}
            src={manaSymbol(c)}
            alt=""
            draggable={false}
            style={{ left: cx + Math.cos(a) * radius - 90, top: cy + Math.sin(a) * radius * 0.55 - 90 }}
          />
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ printed zones

function rectStyle(r: Rect): React.CSSProperties {
  return { left: r.x, top: r.y, width: r.w, height: r.h };
}

function Zone({ rect, label, className = '' }: { rect: Rect; label: string; className?: string }) {
  return (
    <div className={`zone ${className}`} style={rectStyle(rect)}>
      <ZoneLabel>{label}</ZoneLabel>
    </div>
  );
}

function ZoneLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="zone-label">
      <span>{children}</span>
    </div>
  );
}

function StepStrip({ pid }: { pid: PlayerId }) {
  const step = useStore((s) => (s.game!.turn.active === pid && s.game!.phase === 'playing' ? s.game!.turn.step : null));
  const upkeep = useStore((s) => s.game!.settings.upkeep);
  return (
    <div className="step-strip" style={rectStyle(MAT.steps)}>
      {turnSteps({ upkeep }).map((st, i) => (
        <span key={st} className={`mat-step${step === st ? ' on' : ''}`}>
          {i > 0 && <i className="sep">◆</i>}
          {STEP_LABELS[st]}
        </span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ life zone

export const PLAYER_COUNTERS = [
  { kind: 'poison', icon: '☠' },
  { kind: 'energy', icon: '⚡' },
  { kind: 'experience', icon: '✦' },
  { kind: 'tax', icon: '⌘', title: 'Commander tax (cast count)' },
  { kind: 'rad', icon: '☢' },
  { kind: 'tickets', icon: '🎟' },
];

function LifeZone({ pid, identity }: { pid: PlayerId; identity: string }) {
  const p = useStore((s) => s.game!.players[pid]);
  const others = useStore(useShallow((s) => s.game!.order.filter((id) => id !== pid)));
  const players = useStore((s) => s.game!.players);
  const life = (delta: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    dispatch({ type: 'life', player: pid, delta: e.shiftKey ? delta * 5 : delta });
  };
  const counter = (kind: string, delta: number) => dispatch({ type: 'playerCounter', player: pid, kind, delta });
  const addCounterMenu = (e: React.MouseEvent) =>
    showMenu(
      e,
      PLAYER_COUNTERS.map((c) => ({ label: `${c.icon} ${c.title ?? c.kind}`, onClick: () => counter(c.kind, 1) })),
    );
  const rightClick = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };

  return (
    <div className="zone life-zone no-pan" style={rectStyle(MAT.life)}>
      <ZoneLabel>Life</ZoneLabel>
      <div className="lz-name">
        <NetDot pid={pid} />
        <span className="name">
          {p.bot && <span title="AI player">🤖 </span>}
          {p.name}
        </span>
      </div>
      <NetLabel pid={pid} />
      {outLabel(p) && <div className="tag lz-conceded">{outLabel(p)}</div>}
      <div className="lz-life">
        <button onClick={life(-1)} title="−1 (shift: −5)">
          −
        </button>
        <span className={`value${p.life <= 0 ? ' dead' : ''}`}>{p.life}</span>
        <button onClick={life(1)} title="+1 (shift: +5)">
          +
        </button>
      </div>
      <div className="lz-meta">
        <span
          className={p.zones.hand.length > MAX_HAND ? 'over-hand' : ''}
          title={p.zones.hand.length > MAX_HAND ? `Cards in hand: more than ${MAX_HAND}` : 'Cards in hand'}
        >
          ✋ {p.zones.hand.length}
        </span>
        <span title="Cards in library">📚 {p.zones.library.length}</span>
      </div>
      <div className="lz-counters">
        {PLAYER_COUNTERS.filter((c) => p.counters[c.kind]).map((c) => (
          <button
            key={c.kind}
            className="chip"
            title={`${c.title ?? c.kind} — click +1, right-click −1`}
            onClick={() => counter(c.kind, 1)}
            onContextMenu={rightClick(() => counter(c.kind, -1))}
          >
            {c.icon} {p.counters[c.kind]}
          </button>
        ))}
        <button className="chip ghost" title="Add a player counter" onClick={addCounterMenu}>
          + counter
        </button>
      </div>
      {others.length > 0 && (
        <div className="lz-cmd" title="Commander damage taken — click +1, right-click −1">
          <div className="lz-sub">Commander damage</div>
          {others.map((src) => (
            <button
              key={src}
              className="cmd-row"
              style={{ ['--cc' as string]: players[src]?.color }}
              onClick={() => dispatch({ type: 'cmdDamage', player: pid, source: src, delta: 1 })}
              onContextMenu={rightClick(() => dispatch({ type: 'cmdDamage', player: pid, source: src, delta: -1 }))}
            >
              <i className="dot" />
              <span className="from">{players[src]?.name}</span>
              <b className={(p.cmdDamage[src] ?? 0) >= 21 ? 'lethal' : ''}>{p.cmdDamage[src] ?? 0}</b>
            </button>
          ))}
        </div>
      )}
      <MatRoll pid={pid} />
      <div className="lz-pips">
        {(identity ? [...identity] : ['C']).map((c) => (
          <img key={c} src={manaSymbol(c)} alt={c} draggable={false} />
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ command zone

function CommandZone({ pid }: { pid: PlayerId }) {
  const ids = useStore(useShallow((s) => s.game!.players[pid].zones.command));
  const tax = useStore((s) => s.game!.players[pid].counters.tax ?? 0);
  const inner = MAT.command.w - 24;
  const step = ids.length > 1 ? Math.min(CARD_W + 10, (inner - CARD_W) / (ids.length - 1)) : 0;
  return (
    <div
      className="zone command-zone"
      style={rectStyle(MAT.command)}
      data-drop={`pile:${pid}:command`}
      onContextMenu={(e) => {
        if ((e.target as Element).closest('.card')) return;
        e.stopPropagation();
        showMenu(e, pileMenu(pid, 'command'));
      }}
    >
      <ZoneLabel>Command{tax > 0 && <em className="tax"> · tax +{tax * 2}</em>}</ZoneLabel>
      {ids.map((id, i) => (
        <CommandCard key={id} id={id} left={12 + i * step} />
      ))}
    </div>
  );
}

function CommandCard({ id, left }: { id: CardId; left: number }) {
  const c = useStore((s) => s.game!.cards[id]);
  const def = useStore((s) => (c ? s.game!.defs[c.defId] : undefined));
  const dragging = useDrag((s) => !!s.drag?.cards.includes(id));
  useClearHoverOnUnmount(id);
  if (!c) return null;
  return (
    <div
      className={`card${dragging ? ' ghosted' : ''}`}
      style={{ left, top: ZONE_LABEL + 14 }}
      title="Double-click to cast · drag to the battlefield"
      onPointerDown={(e) => beginCardPointer(e, { cards: [id], primary: id })}
      onDoubleClick={() => cardOps.toBattlefield([id])}
      onPointerEnter={() => hoverCard(id)}
      onPointerLeave={() => hoverCard(null)}
      onContextMenu={(e) => {
        e.stopPropagation();
        showMenu(e, cardMenu(id));
      }}
    >
      <CardImage def={def} transformed={c.transformed} />
    </div>
  );
}

// ------------------------------------------------------------------ piles

const PILE_LABEL: Record<'library' | 'graveyard' | 'exile', string> = {
  library: 'Library',
  graveyard: 'Graveyard',
  exile: 'Exile',
};

function Pile({ pid, zone }: { pid: PlayerId; zone: 'library' | 'graveyard' | 'exile' }) {
  const ids = useStore(useShallow((s) => s.game!.players[pid].zones[zone]));
  const me = useStore((s) => s.me);
  const topId = zone === 'library' ? ids[0] : ids[ids.length - 1];
  const top = useStore((s) => (topId ? s.game!.cards[topId] : undefined));
  const def = useStore((s) => (top ? s.game!.defs[top.defId] : undefined));
  const mine = pid === me;
  const dragging = useDrag((s) => !!topId && s.drag?.cards.includes(topId));

  const onClick = () => {
    if (zone === 'library') {
      if (mine) libraryOps.draw(1);
    } else openViewer({ owner: pid, zone, mode: 'view' });
  };
  const hiddenTop = zone === 'library' || (top?.faceDown && top.owner !== me);

  return (
    <div
      className={`zone pile pile-${zone}`}
      style={rectStyle(MAT[zone])}
      data-drop={`pile:${pid}:${zone}`}
      onContextMenu={(e) => {
        e.stopPropagation();
        showMenu(e, pileMenu(pid, zone));
      }}
    >
      <ZoneLabel>{PILE_LABEL[zone]}</ZoneLabel>
      <div
        className={`pile-card${dragging ? ' ghosted' : ''}`}
        onPointerDown={(e) => topId && beginCardPointer(e, { cards: [topId], primary: topId, onClick })}
        onClick={() => !topId && zone !== 'library' && onClick()}
        onPointerEnter={() => topId && zone !== 'library' && hoverCard(topId)}
        onPointerLeave={() => hoverCard(null)}
        title={zone === 'library' ? (mine ? 'Click to draw · right-click for more' : 'Their library (hidden)') : 'Click to view'}
      >
        {top ? hiddenTop ? <CardBack /> : <CardImage def={def} transformed={top.transformed} /> : <div className="pile-empty" />}
        {zone === 'library' && ids.length > 1 && <div className="pile-depth" />}
      </div>
      <span className="pile-count">{ids.length}</span>
    </div>
  );
}

// ------------------------------------------------------------------ cards

/** Most ability chips drawn on a card; the rest show as "+N" (all of them are in the hover preview). */
const CHIPS_SHOWN = 4;

function AbilityChips({ abilities }: { abilities: string[] }) {
  const shown = abilities.length > CHIPS_SHOWN ? abilities.slice(0, CHIPS_SHOWN - 1) : abilities;
  const more = abilities.length - shown.length;
  return (
    <div className="abilities" title={abilities.join(' · ')}>
      {shown.map((a) => (
        <span key={a} className="ability">
          {a}
        </span>
      ))}
      {more > 0 && <span className="ability more">+{more}</span>}
    </div>
  );
}

const BattlefieldCard = memo(function BattlefieldCard({ id }: { id: CardId }) {
  const c = useStore((s) => s.game!.cards[id]);
  const def = useStore((s) => (c ? s.game!.defs[c.defId] : undefined));
  const me = useStore((s) => s.me);
  const selected = useStore((s) => s.selection.includes(id));
  const dragging = useDrag((s) => !!s.drag?.cards.includes(id));
  useClearHoverOnUnmount(id);
  if (!c) return null;
  const canPeek = c.faceDown && (c.controller === me || c.owner === me);
  const pt = c.faceDown ? null : ptLabel(def, c.transformed, c.counters);
  const counters = Object.entries(c.counters);

  return (
    <div
      className={`card bf${c.tapped ? ' tapped' : ''}${c.sick ? ' sick' : ''}${selected ? ' selected' : ''}${dragging ? ' ghosted' : ''}`}
      style={{ left: c.x, top: c.y, zIndex: c.z }}
      data-card={id}
      onPointerDown={(e) =>
        beginCardPointer(e, {
          cards: targets(id),
          primary: id,
          onClick: (ev) => (ev.shiftKey || ev.ctrlKey || ev.metaKey ? toggleSelect(id) : cardOps.tap(targets(id))),
        })
      }
      onPointerEnter={() => hoverCard(id)}
      onPointerLeave={() => hoverCard(null)}
      onContextMenu={(e) => {
        e.stopPropagation();
        showMenu(e, cardMenu(id));
      }}
    >
      {c.faceDown ? <CardBack /> : <CardImage def={def} transformed={c.transformed} />}
      {canPeek && <span className="peek" title="Face down — only you can see it">👁</span>}
      {c.isToken && <span className="token-badge">T</span>}
      {counters.length > 0 && (
        <div className="counters">
          {counters.map(([k, v]) => {
            const badge = counterBadge(k, v);
            return (
              <span key={k} className={`counter ${badge.cls}`} title={`${v} × ${k}`}>
                {badge.text}
              </span>
            );
          })}
        </div>
      )}
      {!!c.abilities?.length && <AbilityChips abilities={c.abilities} />}
      {pt && <span className="pt">{pt}</span>}
    </div>
  );
});
