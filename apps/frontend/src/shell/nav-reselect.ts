'use client';
// The menu item of the page already shown was pressed again: Next keeps the page mounted, so a
// list page listens for this to load its data again (one new call, as a fresh opening).
import { useEffect, useRef } from 'react';

export const RESELECT_EVENT = 'tahub:nav-reselect';

export function announceReselect(href: string) {
  window.dispatchEvent(new CustomEvent(RESELECT_EVENT, { detail: href }));
}

/** Calls `onReselect` when the menu item `href` is pressed while its page is open. */
export function useNavReselect(href: string, onReselect: () => void) {
  const latest = useRef(onReselect);
  useEffect(() => {
    latest.current = onReselect;
  });
  useEffect(() => {
    const listener = (e: Event) => {
      if ((e as CustomEvent<string>).detail === href) latest.current();
    };
    window.addEventListener(RESELECT_EVENT, listener);
    return () => window.removeEventListener(RESELECT_EVENT, listener);
  }, [href]);
}
