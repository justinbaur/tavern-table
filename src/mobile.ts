// The one switch between the browser version and the touch version. It asks what
// the main pointer is, never how big the window is, so a small window on a
// computer (or a laptop with a touchscreen) keeps the normal interface.
// src/ui/mobile.css is wrapped in the same query.

import { useSyncExternalStore } from 'react';

export const MOBILE_QUERY = '(pointer: coarse)';

const query = typeof matchMedia !== 'undefined' ? matchMedia(MOBILE_QUERY) : null;

export const isMobile = (): boolean => !!query?.matches;

const subscribe = (fn: () => void) => {
  query?.addEventListener('change', fn);
  return () => query?.removeEventListener('change', fn);
};

export const useMobile = (): boolean => useSyncExternalStore(subscribe, isMobile);
