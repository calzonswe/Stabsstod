// Light or dark theme.
//
// The theme is the `data-theme` attribute on <html>; index.css redefines the
// colours for "dark". Until the user has chosen with the switch, the app
// follows the device. The choice belongs to the device (localStorage), like
// the browser's own setting, and is kept at logout.
import { useEffect, useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'stabsstod:theme';
const listeners = new Set<() => void>();
let current: Theme = 'light';
// Screens with their own fixed colours that are open right now.
let ownColors = 0;
let stopFollowing: (() => void) | null = null;

function storedTheme(): Theme | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null; // storage blocked: follow the device
  }
}

function deviceQuery(): MediaQueryList | null {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
}

function show(): void {
  document.documentElement.dataset.theme = ownColors > 0 ? 'light' : current;
}

function change(next: Theme): void {
  current = next;
  show();
  for (const listener of listeners) listener();
}

/** Call once before the first render, so the page never flashes the wrong theme. */
export function initTheme(): void {
  stopFollowing?.();
  const query = deviceQuery();
  const follow = () => change(storedTheme() ?? (query?.matches ? 'dark' : 'light'));
  query?.addEventListener('change', follow);
  stopFollowing = () => query?.removeEventListener('change', follow);
  follow();
}

export function setTheme(next: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch (err) {
    console.warn('The theme choice could not be saved on this device:', err);
  }
  change(next);
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

/** For a screen designed in fixed colours (the wall display): no recolouring while open. */
export function useOwnColors(): void {
  useEffect(() => {
    ownColors += 1;
    show();
    return () => {
      ownColors -= 1;
      show();
    };
  }, []);
}
