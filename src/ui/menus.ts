// Context-menu builders.

import { dieOps } from './BoardDice';
import { normalizeCounterKind, parsePtKind } from '../game/counters';
import { isCreatureCard } from '../game/keywords';
import { isMine } from '../game/reducer';
import { isOut } from '../game/status';
import { ABILITY_MARKERS, MAX_DICE, type CardId, type PileZone, type PlayerId } from '../game/types';
import { isMobile } from '../mobile';
import { askSeat, dispatch, removeWatcher, unban, useStore, type MenuItem } from '../store';
import { aimChoices, reachOf } from './aim';
import { hasRoom } from './roomRoutes';
import { askNumber, canFix, cardOps, dispatchFor, fixOps, fixTargets, libraryOps, openViewer, targets, type CardOps } from './ops';

const S = () => useStore.getState();

/** `forSpectators`: a menu of local things (settings, leave) that spectators can use too. */
export function showMenu(e: { clientX: number; clientY: number; preventDefault(): void }, items: MenuItem[], forSpectators = false) {
  e.preventDefault();
  if (!items.length) return; // nothing you may do here (e.g. another player's cards)
  if (S().spectating && !forSpectators) return; // spectators can't move cards
  S().set({ menu: { x: e.clientX, y: e.clientY, items } });
}

const COUNTERS = ['+1/+1', '-1/-1', '+1/+0', '+0/+1', 'loyalty', 'charge', 'shield', 'stun', 'lore', 'time', 'oil'];

function counterMenu(ids: CardId[], ops: CardOps = cardOps): MenuItem[] {
  // counters already on the cards (e.g. +2/+0 or a custom one) get an entry too, so they can be removed
  const cards = S().game?.cards ?? {};
  const present = ids.flatMap((id) => Object.keys(cards[id]?.counters ?? {}));
  const kinds = [...new Set([...COUNTERS, ...present])];
  return [
    ...kinds.map((kind) => ({
      label: kind,
      submenu: [
        { label: 'Add 1', hint: kind === '+1/+1' ? '+' : undefined, onClick: () => ops.counter(ids, kind, 1) },
        { label: 'Remove 1', hint: kind === '+1/+1' ? '−' : undefined, onClick: () => ops.counter(ids, kind, -1) },
        { label: 'Add N…', onClick: () => askNumber(`Add how many ${kind} counters?`, undefined, (n) => ops.counter(ids, kind, n)) },
        { label: 'Remove N…', onClick: () => askNumber(`Remove how many ${kind} counters?`, undefined, (n) => ops.counter(ids, kind, -n)) },
      ],
    })),
    { divider: true, label: '' },
    {
      label: 'Other P/T counter…',
      onClick: () => {
        const input = window.prompt('Power/toughness counter, e.g. +2/+0, +0/+3, -1/-0')?.trim();
        if (!input) return;
        if (!parsePtKind(input)) {
          S().toast(`"${input}" isn't a P/T counter. Use a form like +1/+0 or -0/-2.`);
          return;
        }
        ops.counter(ids, normalizeCounterKind(input), 1);
      },
    },
    {
      label: 'Custom…',
      onClick: () => {
        const kind = window.prompt('Counter name')?.trim();
        if (kind) ops.counter(ids, kind.slice(0, 16), 1);
      },
    },
  ];
}

/** Ability markers: ✓ shows which ones every target already has; clicking toggles. */
function abilityMenu(ids: CardId[], ops: CardOps = cardOps): MenuItem[] {
  const cards = ids.map((id) => S().game?.cards[id]).filter((c) => !!c);
  const lists = cards.map((c) => (c.abilities ?? []).map((x) => x.toLowerCase()));
  const all = (name: string) => lists.length > 0 && lists.every((l) => l.includes(name.toLowerCase()));
  const some = (name: string) => lists.some((l) => l.includes(name.toLowerCase()));
  // custom markers already on these cards get entries too
  const custom = [...new Set(cards.flatMap((c) => c.abilities ?? []))].filter(
    (x) => !ABILITY_MARKERS.some((k) => k.toLowerCase() === x.toLowerCase()),
  );
  const items: MenuItem[] = [...ABILITY_MARKERS, ...custom].map((name) => ({
    label: `${all(name) ? '✓ ' : some(name) ? '– ' : ''}${name}`,
    onClick: () => ops.ability(ids, name),
  }));
  items.push(
    { divider: true, label: '' },
    {
      label: 'Custom…',
      onClick: () => {
        const name = window.prompt('Ability to mark, e.g. Protection from red')?.trim();
        if (name) ops.ability(ids, name.slice(0, 24));
      },
    },
  );
  if (lists.some((l) => l.length)) items.push({ label: 'Clear all', onClick: () => ops.clearAbilities(ids) });
  return items;
}

/** "Attack Grimble", one per opponent still in, for your creatures on your own turn. */
export function attackItems(ids: CardId[]): MenuItem[] {
  const { game, me } = S();
  if (!game || !me || game.phase !== 'playing' || game.turn.active !== me) return [];
  const creatures = ids.filter((id) => game.cards[id]?.zone === 'battlefield' && isCreatureCard(game, game.cards[id]));
  if (!creatures.length) return [];
  const many = creatures.length > 1 ? ` (${creatures.length})` : '';
  return game.order
    .filter((pid) => pid !== me && !isOut(game.players[pid]))
    .map((pid, _, all) => ({ label: `⚔️ Attack ${game.players[pid].name}${many}`, hint: all.length === 1 ? 'A' : undefined, onClick: () => cardOps.attack(creatures, pid) }));
}

/** Everyone and everything this card of yours could be cast on or pointed at. */
export function aimItems(id: CardId): MenuItem[] {
  const { game, me } = S();
  return game && me ? aimChoices(game, id, me, (players, cards) => cardOps.aim(id, players, cards)) : [];
}

/** "🎯 Cast on…", when there is something to cast it on. */
function aimEntry(ids: CardId[]): MenuItem[] {
  const { game, me } = S();
  const items = ids.length === 1 ? aimItems(ids[0]) : [];
  if (!game || !me || !items.length) return [];
  const zone = game.cards[ids[0]].zone;
  // a spell in the graveyard has been cast: this is for its next target
  const cast = zone === 'hand' || zone === 'command' || (zone === 'battlefield' && reachOf(game, ids[0], me)?.spell);
  return [{ label: cast ? '🎯 Cast on…' : '🎯 Aim at…', hint: 'A', submenu: items, replace: true }];
}

function moveMenu(ids: CardId[], from: string, ops: CardOps = cardOps): MenuItem[] {
  const items: MenuItem[] = [];
  if (from !== 'battlefield') {
    items.push({ label: 'Battlefield', onClick: () => ops.toBattlefield(ids) });
    items.push({ label: 'Battlefield (face down)', onClick: () => ops.toBattlefield(ids, true) });
  }
  if (from !== 'hand') items.push({ label: 'Hand', hint: 'H', onClick: () => ops.toZone(ids, 'hand') });
  if (from !== 'graveyard') items.push({ label: 'Graveyard', hint: 'G', onClick: () => ops.toZone(ids, 'graveyard') });
  if (from !== 'exile') {
    items.push({ label: 'Exile', hint: 'E', onClick: () => ops.toZone(ids, 'exile') });
    items.push({ label: 'Exile (face down)', onClick: () => ops.move(ids, { zone: 'exile' }, true) });
  }
  items.push({ label: 'Library — top', hint: 'K', onClick: () => ops.toZone(ids, 'library', 'top') });
  items.push({ label: 'Library — bottom', hint: 'B', onClick: () => ops.toZone(ids, 'library', 'bottom') });
  items.push({
    label: 'Library — Nth from top…',
    onClick: () => askNumber('Position from the top (1 = top)', 3, (n) => ops.toZone(ids, 'library', Math.max(0, n - 1))),
  });
  if (from !== 'command') items.push({ label: 'Command zone', onClick: () => ops.toZone(ids, 'command') });
  return items;
}

export function scryfallLink(defId: string): MenuItem | null {
  const def = S().game?.defs[defId];
  if (!def) return null;
  return {
    label: 'Open on Scryfall ↗',
    onClick: () => window.open(`https://scryfall.com/search?q=${encodeURIComponent(`!"${def.name}"`)}`, '_blank', 'noopener'),
  };
}

/** The shortcut keys only work on your own cards. */
const noHints = (items: MenuItem[]): MenuItem[] => items.map((m) => ({ ...m, hint: undefined, submenu: m.submenu && noHints(m.submenu) }));

/** Put an AI player's cards right by hand (host only). */
function fixMenu(id: CardId, bot: PlayerId): MenuItem[] {
  const game = S().game!;
  const c = game.cards[id];
  const def = game.defs[c.defId];
  const ids = fixTargets(id, bot);
  if (!ids.length) return [];
  const ops = fixOps(bot);
  const name = game.players[bot].name;
  const items: MenuItem[] = [{ label: ids.length > 1 ? `🔧 Fix ${name}'s cards (${ids.length})` : `🔧 Fix ${name}'s card`, disabled: true }];
  if (c.zone !== 'battlefield') return [...items, { label: 'Move to', submenu: moveMenu(ids, c.zone, ops).filter((m) => !/face down/.test(m.label)) }];
  items.push({ label: c.tapped || c.sick ? 'Untap' : 'Tap', onClick: () => ops.tap(ids) });
  if (def && (def.faces.length > 1 || def.rotateOnTransform)) items.push({ label: 'Transform', onClick: () => ops.transform(ids) });
  items.push(
    { label: 'Counters', submenu: counterMenu(ids, ops) },
    { label: 'Abilities', submenu: abilityMenu(ids, ops) },
    { label: 'Create token copy', onClick: () => ops.copy(id) },
    { divider: true, label: '' },
    { label: 'Move to', submenu: moveMenu(ids, 'battlefield', ops).filter((m) => !/face down/.test(m.label)) },
    {
      label: 'Give control to',
      submenu: game.order.filter((pid) => pid !== bot).map((pid) => ({ label: game.players[pid].name, onClick: () => ops.toBattlefield(ids, undefined, pid) })),
    },
  );
  return items;
}

export function cardMenu(id: CardId): MenuItem[] {
  const { game, me } = S();
  const c = game?.cards[id];
  if (!game || !c || !me) return [];
  const def = game.defs[c.defId];
  const ids = targets(id);
  const many = ids.length > 1 ? ` (${ids.length})` : '';
  const link = !c.faceDown || c.controller === me ? scryfallLink(c.defId) : null;
  // another player's card: look, don't touch (but the host may fix an AI player's)
  if (!isMine(c, me)) {
    const holder = c.zone === 'battlefield' ? c.controller : c.owner;
    const fix = canFix(holder) ? fixMenu(id, holder) : [];
    return [...noHints(fix), ...(fix.length && link ? [{ divider: true, label: '' }] : []), ...(link ? [link] : [])];
  }

  if (c.zone === 'battlefield') {
    const items: MenuItem[] = [
      ...attackItems(ids),
      // A attacks when it can
      ...(attackItems(ids).length ? noHints(aimEntry(ids)) : aimEntry(ids)),
      { label: (c.tapped || c.sick ? 'Untap' : 'Tap') + many, hint: 'T', onClick: () => cardOps.tap(ids) },
      {
        label: (c.sick ? 'Straighten (no longer summoning sick)' : 'Summoning sick (tilt 45°)') + many,
        hint: 'Q',
        onClick: () => cardOps.sick(ids),
      },
      { label: (c.faceDown ? 'Turn face up' : 'Turn face down') + many, hint: 'F', onClick: () => cardOps.flip(ids) },
    ];
    if (def && (def.faces.length > 1 || def.rotateOnTransform)) {
      items.push({ label: 'Transform' + many, hint: 'X', onClick: () => cardOps.transform(ids) });
    }
    items.push(
      { label: 'Counters', submenu: counterMenu(ids) },
      { label: 'Abilities', submenu: abilityMenu(ids) },
      {
        label: 'Put a die on it',
        submenu: [
          { label: 'd6 (starts at 1)', onClick: () => dieOps.addToCard(id, 6) },
          { label: 'd20 (starts at 1)', onClick: () => dieOps.addToCard(id, 20) },
        ],
      },
      { label: 'Create token copy', hint: 'C', onClick: () => cardOps.copy(id) },
      { divider: true, label: '' },
      { label: 'Move to', submenu: moveMenu(ids, 'battlefield') },
      {
        label: 'Give control to',
        submenu: game.order
          .filter((pid) => pid !== c.controller)
          .map((pid) => ({ label: game.players[pid].name, onClick: () => cardOps.toBattlefield(ids, undefined, pid) })),
      },
    );
    if (link) items.push({ divider: true, label: '' }, link);
    return items;
  }

  if (c.zone === 'hand') {
    const items: MenuItem[] = [
      ...aimEntry(ids),
      { label: 'Play' + many, hint: 'dbl-click', onClick: () => cardOps.toBattlefield(ids) },
      { label: 'Play face down', onClick: () => cardOps.toBattlefield(ids, true) },
      { label: 'Reveal' + many, hint: 'R', onClick: () => cardOps.reveal(ids) },
      { divider: true, label: '' },
      { label: 'Move to', submenu: moveMenu(ids, 'hand') },
    ];
    if (game.players[me].toBottom > 0) {
      items.unshift({ label: 'Put on bottom (mulligan)', onClick: () => dispatch({ type: 'bottomCard', card: id }) });
    }
    if (link) items.push({ divider: true, label: '' }, link);
    return items;
  }

  // library (in viewer), graveyard, exile, command
  const items: MenuItem[] = [...aimEntry(ids), ...moveMenu(ids, c.zone)];
  if (c.zone === 'library') items.push({ label: 'Reveal', onClick: () => cardOps.reveal([id]) });
  if (link) items.push({ divider: true, label: '' }, link);
  return items;
}

export function pileMenu(owner: PlayerId, zone: PileZone): MenuItem[] {
  const { game, me } = S();
  if (!game || !me) return [];
  const mine = owner === me;
  const view = (z: PileZone) => () => openViewer({ owner, zone: z, mode: 'view' });

  if (zone === 'library') {
    if (!mine && canFix(owner)) {
      const fix = (n: number, type: 'draw' | 'mill') => dispatchFor(owner, { type, n });
      return [
        { label: `🔧 Fix ${game.players[owner].name}'s library`, disabled: true },
        { label: 'Draw a card for them', onClick: () => fix(1, 'draw') },
        { label: 'Draw N for them…', onClick: () => askNumber('Draw how many?', 2, (n) => fix(n, 'draw')) },
        { label: 'Mill N…', onClick: () => askNumber('Mill how many?', 1, (n) => fix(n, 'mill')) },
        { label: 'Shuffle', onClick: () => dispatchFor(owner, { type: 'shuffle' }) },
      ];
    }
    // another player's library is theirs alone: no looking, searching or revealing
    if (!mine) return [];
    return [
      { label: 'Draw', hint: 'D', onClick: () => libraryOps.draw(1) },
      { label: 'Draw N…', onClick: () => askNumber('Draw how many?', 2, libraryOps.draw) },
      { label: 'Mill N…', hint: '⇧M', onClick: () => askNumber('Mill how many?', 1, libraryOps.mill) },
      { divider: true, label: '' },
      { label: 'Scry N…', onClick: () => askNumber('Scry how many?', 1, (n) => libraryOps.peekTop('scry', n)) },
      { label: 'Surveil N…', onClick: () => askNumber('Surveil how many?', 1, (n) => libraryOps.peekTop('surveil', n)) },
      { label: 'Look at top N…', onClick: () => askNumber('Look at how many?', 3, (n) => libraryOps.peekTop('look', n)) },
      { label: 'Search library', hint: '/', onClick: () => libraryOps.search() },
      { divider: true, label: '' },
      { label: 'Shuffle', hint: 'S', onClick: libraryOps.shuffle },
      { label: 'Reveal top card', onClick: () => libraryOps.revealTop() },
      { label: 'Top card → battlefield', onClick: () => libraryOps.topToBattlefield() },
      { label: 'Top card → battlefield face down', onClick: () => libraryOps.topToBattlefield(true) },
      { label: 'Exile top N…', onClick: () => askNumber('Exile how many?', 1, (n) => libraryOps.exileTop(n)) },
      { label: 'Exile top N face down…', onClick: () => askNumber('Exile how many face down?', 1, (n) => libraryOps.exileTop(n, true)) },
    ];
  }
  return [{ label: `View ${zone === 'command' ? 'command zone' : zone}`, onClick: view(zone) }];
}

const DICE = [4, 6, 8, 10, 12, 20];

/** The 🎲 button: rolls, coin, and the planar die when there are planes. */
export function diceMenu(): MenuItem[] {
  const planar = S().game?.planar;
  return [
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
    ...(planar && (planar.deck.length > 0 || planar.active)
      ? [
          { divider: true, label: '' },
          { label: 'Roll planar die', onClick: () => dispatch({ type: 'planarRoll' }) },
          { label: 'Planeswalk', onClick: () => dispatch({ type: 'planeswalk' }) },
        ]
      : []),
  ];
}

/** The ☰ button: view options, help and leaving. Spectators get it too. */
/** For a spectator: the AI players whose seat they can ask for. */
export function seatMenu(): MenuItem[] {
  const { game, askedSeat } = S();
  const name = (id: PlayerId) => game!.players[id]?.name ?? 'the AI player';
  if (askedSeat) return [{ label: `Stop asking for ${name(askedSeat)}'s seat`, onClick: () => askSeat(null) }];
  return (game?.order ?? []).filter((id) => game!.players[id].bot && !isOut(game!.players[id])).map((id) => ({ label: `Take over from 🤖 ${name(id)}`, onClick: () => askSeat(id) }));
}

export const banWatcher = (id: number, name: string) =>
  confirm(`Ban ${name} from this table? They can't watch or join it again unless you let them back in.`) && removeWatcher(id, true);

/** For the host: who's watching, and who isn't let in. */
export function watcherMenu(): MenuItem[] {
  const { watchers, bans } = S();
  return [
    ...watchers.flatMap((w): MenuItem[] => [
      { label: `👁 ${w.name}`, disabled: true },
      { label: `Remove ${w.name}`, onClick: () => removeWatcher(w.id) },
      { label: `Ban ${w.name}…`, onClick: () => void banWatcher(w.id, w.name) },
    ]),
    ...(watchers.length && bans.length ? [{ divider: true, label: '' }] : []),
    ...bans.map((b) => ({ label: `Let ${b.name} back in`, onClick: () => unban(b.key) })),
  ];
}

export function moreMenu(): MenuItem[] {
  const { snap, showLog, sounds, ambience, tableTheme, tableMotion, botsPaused, spectating, role, game, set, leave } = S();
  const hasBots = role === 'host' && Object.values(game?.players ?? {}).some((p) => p.bot);
  const seats = spectating ? seatMenu() : [];
  const watchers = role === 'host' ? watcherMenu() : [];
  return [
    { label: `${snap ? '✓ ' : ''}Snap to grid`, onClick: () => set({ snap: !snap }) },
    { label: `${showLog ? '✓ ' : ''}Show log`, hint: 'L', onClick: () => set({ showLog: !showLog }) },
    { label: `${sounds ? '✓ ' : ''}Sound effects`, onClick: () => set({ sounds: !sounds }) },
    ...(hasRoom({ tableTheme, tableMotion }) ? [{ label: `${ambience ? '✓ ' : ''}Tavern sounds`, onClick: () => set({ ambience: !ambience }) }] : []),
    { label: 'Settings…', onClick: () => set({ showSettings: true }) },
    { label: isMobile() ? 'Touch controls' : 'Keyboard shortcuts', hint: '?', onClick: () => set({ showHelp: true }) },
    { label: 'Rules glossary', hint: '⇧G', onClick: () => set({ glossary: '' }) },
    ...(hasBots ? [{ label: botsPaused ? '▶ Resume AI players' : '⏸ Pause AI players', onClick: () => set({ botsPaused: !botsPaused }) }] : []),
    ...(watchers.length ? [{ label: 'Spectators', submenu: watchers }] : []),
    ...seats,
    { divider: true, label: '' },
    ...(spectating ? [] : [{ label: 'Concede', onClick: () => confirm('Concede the game?') && dispatch({ type: 'concede' }) }]),
    { label: spectating ? 'Stop watching' : 'Leave table', onClick: () => confirm('Leave this table?') && leave() },
  ];
}

export function areaMenu(owner: PlayerId): MenuItem[] {
  const { me, game } = S();
  if (owner !== me && !canFix(owner)) return []; // hands off other players' battlefields
  const items: MenuItem[] = [
    ...(owner !== me
      ? [
          { label: `🔧 Fix ${game!.players[owner].name}'s board`, disabled: true },
          { label: 'Untap all', onClick: () => dispatchFor(owner, { type: 'untapAll' }) },
        ]
      : []),
    { label: 'Create token…', onClick: () => S().set({ tokenPanel: { controller: owner } }) },
    { label: 'Tidy battlefield', onClick: () => dispatchFor(owner, { type: 'tidy', player: owner }) },
  ];
  if (owner === me) {
    items.unshift({ label: 'Untap all', hint: 'U', onClick: () => dispatch({ type: 'untapAll' }) });
    items.push(
      { divider: true, label: '' },
      { label: 'Reveal hand', onClick: () => dispatch({ type: 'revealHand' }) },
      { label: 'Discard at random', onClick: libraryOps.discardRandom },
    );
  }
  return items;
}
