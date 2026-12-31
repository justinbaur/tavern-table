// Where a menu goes on the screen. Pure; ContextMenu (Hud.tsx) uses it.

/** Kept free between a menu and the edge of the screen. */
const EDGE = 8;

/** In the lower half of the screen menus open upwards. */
export const opensUp = (y: number, screen: number) => y > screen / 2;

/**
 * The top of a menu that opens from `from` down, or with `up` from `to` up:
 * the pointer for the menu itself, the top and bottom of its item for a submenu.
 */
export function menuTop(from: number, to: number, height: number, up: boolean, screen: number): number {
  const top = up ? to - height : from;
  return Math.max(EDGE, Math.min(top, screen - height - EDGE));
}
