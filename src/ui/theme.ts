import { useSyncExternalStore } from 'react';

/*
 * Three looks, each a full set of the shared design tokens (styles.css,
 * [data-theme] blocks). Every screen, the games' included, paints only with
 * those tokens, so a game gets all three for free. The choice is kept on this
 * device. index.html applies it before the first paint with the same key.
 */

export const THEMES = ['paper', 'arcade', 'rulebook'] as const;
export type ThemeId = (typeof THEMES)[number];
export const DEFAULT_THEME: ThemeId = 'paper';
const KEY = 'boredgame.theme';

const isTheme = (v: unknown): v is ThemeId => typeof v === 'string' && (THEMES as readonly string[]).includes(v);

function load(): ThemeId {
  // ?theme=<id> previews a look without saving it (design checks, screenshots).
  const q = new URLSearchParams(location.search).get('theme');
  if (isTheme(q)) return q;
  try {
    const v = localStorage.getItem(KEY);
    if (isTheme(v)) return v;
  } catch {
    /* blocked storage */
  }
  return DEFAULT_THEME;
}

let current: ThemeId = typeof window === 'undefined' ? DEFAULT_THEME : load();
const listeners = new Set<() => void>();

export function applyTheme(theme: ThemeId = current) {
  document.documentElement.dataset.theme = theme;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--color-paper').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#000');
}

export function setTheme(theme: ThemeId) {
  if (!isTheme(theme) || theme === current) return;
  current = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* blocked storage */
  }
  applyTheme(theme);
  for (const l of listeners) l();
}

export function useTheme(): ThemeId {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => current,
  );
}
