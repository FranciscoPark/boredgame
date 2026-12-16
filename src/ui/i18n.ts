import { useCallback, useSyncExternalStore } from 'react';
import type { Lang } from '../core/meta.ts';
import { en } from './i18n/en.ts';
import { ko } from './i18n/ko.ts';
import { resolveParticles } from './particles.ts';

/*
 * A small i18n layer, as in tilewise: one flat dictionary per language,
 * `{name}` placeholders, and an optional `_one` variant picked when
 * params.count === 1. The server and the engines never produce player-facing
 * text, only codes; every sentence a player reads is looked up here, on their
 * own client, in their own language. Each game brings its own dictionary
 * (GameClient.text), looked up before this one.
 */

export type { Lang };
export type MessageKey = keyof typeof en;
export type Params = Record<string, string | number | null | undefined>;
export type Dict = Record<string, string | undefined>;
export type GameText = Record<Lang, Dict>;

/** The switcher's order: Korean first, English second. */
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'ko', label: '한국어' },
  { id: 'en', label: 'English' },
];

const DICTS: Record<Lang, Dict> = { en, ko };
const LANG_KEY = 'boredgame.lang';
/** Korean first: a first visit is in Korean whatever the browser says; English only once the player picks it. */
export const DEFAULT_LANG: Lang = 'ko';

const isLang = (v: unknown): v is Lang => v === 'ko' || v === 'en';

/** ?lang= in the address (a shared link, a design check) wins for this tab; then the choice saved on this device; else Korean. */
export function detectLang(search: string, saved: string | null): Lang {
  const q = new URLSearchParams(search).get('lang');
  if (isLang(q)) return q;
  return isLang(saved) ? saved : DEFAULT_LANG;
}

function detect(): Lang {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LANG_KEY);
  } catch {
    /* blocked storage */
  }
  return detectLang(typeof location !== 'undefined' ? location.search : '', saved);
}

let current: Lang = typeof window === 'undefined' ? DEFAULT_LANG : detect();
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

/** The player picked a language: remembered on this device, and a ?lang= in the address no longer overrides it. */
export function setLang(lang: Lang) {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* blocked storage */
  }
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('lang')) {
    const q = new URLSearchParams(location.search);
    q.delete('lang');
    const s = q.toString();
    history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}${location.hash}`);
  }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  for (const l of listeners) l();
}

/** The first dictionary group (one language) that has the key wins; inside it, the `_one` form when count is 1. */
function lookup(groups: Dict[][], key: string, count: unknown): string | undefined {
  for (const dicts of groups) {
    if (count === 1) for (const d of dicts) if (d[`${key}_one`] !== undefined) return d[`${key}_one`];
    for (const d of dicts) if (d[key] !== undefined) return d[key];
  }
  return undefined;
}

/** Look a key up in `lang` (the game's dictionary first, then the other language as the fallback), fill in `{params}`. */
export function translate(lang: Lang, key: string, params?: Params, game?: GameText): string {
  const other: Lang = lang === 'ko' ? 'en' : 'ko';
  const chain = game ? [[game[lang], DICTS[lang]], [game[other], DICTS[other]]] : [[DICTS[lang]], [DICTS[other]]];
  let text = lookup(chain, key, params?.count);
  if (text === undefined) return key;
  if (params) text = text.replace(/\{([^{}\s]+)\}/g, (m, name) => (params[name] === undefined || params[name] === null ? m : String(params[name])));
  // Korean: 을(를), (으)로 … take the form the word before them needs, now that the values are in.
  if (lang === 'ko') text = resolveParticles(text);
  return text;
}

/** True when a key exists in the shell dictionary or the game's. */
export function hasKey(key: string, game?: GameText): boolean {
  return key in en || (!!game && (key in game.en || key in game.ko));
}

export type T = (key: MessageKey | (string & {}), params?: Params) => string;

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** The current language and a translate function bound to it (and to a game's dictionary); re-renders when the language changes. */
export function useI18n(game?: GameText): { lang: Lang; t: T; setLang: (l: Lang) => void } {
  const lang = useSyncExternalStore(subscribe, getLang, getLang);
  const t = useCallback<T>((key, params) => translate(lang, key, params, game), [lang, game]);
  return { lang, t, setLang };
}

/** Translate outside React (current language). */
export const tr: T = (key, params) => translate(current, key, params);

if (typeof document !== 'undefined') document.documentElement.lang = current;
