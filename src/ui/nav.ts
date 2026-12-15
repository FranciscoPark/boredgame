import { useEffect, useState } from 'react';

/*
 * Screens live in the URL, so links can be shared and Back works:
 *   /                 the main page
 *   /?game=<id>       open or join a room of that game
 *   /?room=<CODE>     a room (an invite link)
 *   /?rules=<id>      a game's rulebook
 *   /?preview=<id>&screen=lobby|table|over[&steps=N]   a local sandbox of a game's screens (Preview.tsx)
 * `dev=1` and `lang=` are kept across navigation.
 */

export type Route =
  | { kind: 'preview'; id: string; screen: 'lobby' | 'table' | 'over'; steps: number }
  | { kind: 'home' } | { kind: 'game'; id: string } | { kind: 'room'; code: string } | { kind: 'rules'; id: string };

export function parseRoute(search = location.search): Route {
  const q = new URLSearchParams(search);
  const preview = q.get('preview');
  if (preview) {
    const screen = q.get('screen');
    return { kind: 'preview', id: preview, screen: screen === 'lobby' || screen === 'over' ? screen : 'table', steps: Number(q.get('steps') ?? 3) || 0 };
  }
  const room = q.get('room')?.trim().toUpperCase();
  if (room) return { kind: 'room', code: room };
  const rules = q.get('rules');
  if (rules) return { kind: 'rules', id: rules };
  const game = q.get('game');
  if (game) return { kind: 'game', id: game };
  return { kind: 'home' };
}

export function routeUrl(r: Route): string {
  const keep = new URLSearchParams(location.search);
  const q = new URLSearchParams();
  if (keep.get('dev')) q.set('dev', keep.get('dev')!);
  if (keep.get('lang')) q.set('lang', keep.get('lang')!);
  if (r.kind === 'room') q.set('room', r.code);
  if (r.kind === 'rules') q.set('rules', r.id);
  if (r.kind === 'game') q.set('game', r.id);
  const s = q.toString();
  return `/${s ? `?${s}` : ''}`;
}

const listeners = new Set<() => void>();

export function go(r: Route, replace = false) {
  const url = routeUrl(r);
  if (location.pathname + location.search !== url) history[replace ? 'replaceState' : 'pushState'](null, '', url);
  for (const l of listeners) l();
  window.scrollTo(0, 0);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseRoute);
  useEffect(() => {
    const update = () => setRoute(parseRoute());
    listeners.add(update);
    window.addEventListener('popstate', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  return route;
}

/** The tab title while a screen is shown ("<what> | boredgame"), back to the bare name when it goes. */
export function useTitle(what: string | null) {
  const title = what ? `${what} | boredgame` : 'boredgame';
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = 'boredgame';
    };
  }, [title]);
}
