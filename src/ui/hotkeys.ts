import { useEffect } from 'react';
import { dieOps } from './BoardDice';
import { areaRects } from '../game/geometry';
import { isMine } from '../game/reducer';
import type { CardId } from '../game/types';
import { dispatch, useStore } from '../store';
import { aimItems, attackItems } from './menus';
import { askNumber, cardOps, libraryOps, turnOps } from './ops';

/** Cards a hotkey applies to: hovered card (or its selection), else the selection. */
function hotTargets(): CardId[] {
  const s = useStore.getState();
  const g = s.game;
  if (!g) return [];
  // hotkeys only ever act on your own cards
  const own = (id: CardId) => !!g.cards[id] && isMine(g.cards[id], s.me);
  const h = s.hoverCard && g.cards[s.hoverCard] ? s.hoverCard : null;
  if (h) return (s.selection.includes(h) ? s.selection : [h]).filter(own);
  return s.selection.filter(own);
}

/** Keys that only change what you see, so spectators have them too: log, help, glossary, fit the table, close. */
const LOOKING = new Set(['l', '?', 'G', '0', 'Escape']);

export function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (!s.game || !(s.me || LOOKING.has(e.key))) return;
      if ((e.target as Element).closest('input, textarea, select')) return;

      if (e.key === 'Escape') {
        s.set({ menu: null, prompt: null, viewer: null, showHelp: false, showSettings: false, glossary: null, selection: [] });
        return;
      }
      if (s.prompt || s.showSettings || s.glossary !== null) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: 'undo' });
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // a table die under the pointer takes R, +/− and Delete
      const die = s.hoverDie && s.game.dice?.[s.hoverDie]?.owner === s.me ? s.hoverDie : null;
      if (die) {
        const dk = { r: () => dieOps.roll(die), '+': () => dieOps.step(die, 1), '=': () => dieOps.step(die, 1), '-': () => dieOps.step(die, -1), _: () => dieOps.step(die, -1), Delete: () => dieOps.remove(die), Backspace: () => dieOps.remove(die) }[e.key];
        if (dk) {
          e.preventDefault();
          dk();
          return;
        }
      }

      const ids = hotTargets();
      const withCards = (fn: (ids: CardId[]) => void) => {
        if (ids.length) fn(ids);
      };
      const k = e.key;
      let handled = true;
      switch (k) {
        // ---- card actions
        case 't':
          withCards(cardOps.tap);
          break;
        case 'a': {
          const items = attackItems(ids);
          if (items.length === 1) items[0].onClick?.();
          else if (items.length) s.set({ menu: { x: window.innerWidth / 2, y: window.innerHeight / 2, items } });
          else if (ids.length === 1 && aimItems(ids[0]).length) s.set({ menu: { x: window.innerWidth / 2, y: window.innerHeight / 3, items: aimItems(ids[0]) } });
          else if (ids.length) s.toast(s.game.turn.active === s.me ? 'Point at your creatures to attack with them.' : 'You can attack on your own turn.', 'info');
          break;
        }
        case 'q':
          withCards(cardOps.sick);
          break;
        case 'f':
          withCards(cardOps.flip);
          break;
        case 'x':
          withCards(cardOps.transform);
          break;
        case '+':
        case '=':
          withCards((c) => cardOps.counter(c, '+1/+1', 1));
          break;
        case '-':
        case '_':
          withCards((c) => cardOps.counter(c, '+1/+1', -1));
          break;
        case 'c':
          withCards((c) => cardOps.copy(c[0]));
          break;
        case 'h':
          withCards((c) => cardOps.toZone(c, 'hand'));
          break;
        case 'g':
          withCards((c) => cardOps.toZone(c, 'graveyard'));
          break;
        case 'e':
          withCards((c) => cardOps.toZone(c, 'exile'));
          break;
        case 'k':
          withCards((c) => cardOps.toZone(c, 'library', 'top'));
          break;
        case 'b':
          withCards((c) => cardOps.toZone(c, 'library', 'bottom'));
          break;
        case 'p':
          withCards((c) => cardOps.toBattlefield(c.filter((id) => s.game!.cards[id].zone !== 'battlefield')));
          break;
        case 'r':
          withCards(cardOps.reveal);
          break;
        // ---- global
        case 'd':
          libraryOps.draw(1);
          break;
        case 'm':
          libraryOps.mill(1);
          break;
        case 'M':
          askNumber('Mill how many?', 2, libraryOps.mill);
          break;
        case 's':
          libraryOps.shuffle();
          break;
        case '/':
          libraryOps.search();
          break;
        case 'u':
          dispatch({ type: 'untapAll' });
          break;
        case 'n':
          turnOps.next();
          break;
        case 'N':
          turnOps.pass();
          break;
        case 'l':
          s.set({ showLog: !s.showLog });
          break;
        case '?':
          s.set({ showHelp: !s.showHelp });
          break;
        case 'G':
          s.set({ glossary: '', showHelp: false });
          break;
        case '0':
          s.focus('all');
          break;
        case '1':
        case '2':
        case '3':
        case '4': {
          const order = s.game.order;
          const start = order.indexOf(s.me!);
          const pid = order[(start + Number(k) - 1) % order.length];
          if (Number(k) <= order.length && areaRects(order, s.me)[pid]) s.focus(pid);
          break;
        }
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
