import { describe, expect, it } from 'vitest';
import type { GameMeta } from '../../core/meta.ts';
import { REQUIRED_SECTIONS, type GameClient } from '../gameClient.ts';
import { en } from '../i18n/en.ts';
import { ko } from '../i18n/ko.ts';
import { DEFAULT_LANG, LANGS, detectLang, translate } from '../i18n.ts';

const metas = import.meta.glob<{ default: GameMeta }>('../../games/*/meta.ts', { eager: true });
const clients = import.meta.glob<{ default: GameClient }>('../../games/*/client.tsx', { eager: true });
const folder = (p: string) => p.split('/').at(-2)!;

describe('language', () => {
  it('is Korean for a first visit, whatever the browser says (nothing saved, no ?lang=)', () => {
    expect(DEFAULT_LANG).toBe('ko');
    expect(detectLang('', null)).toBe('ko');
    expect(detectLang('?room=ABCDE', 'fr')).toBe('ko');
  });
  it('is English once picked on this device, and ?lang= wins for the tab', () => {
    expect(detectLang('', 'en')).toBe('en');
    expect(detectLang('?lang=en', null)).toBe('en');
    expect(detectLang('?lang=ko', 'en')).toBe('ko');
    expect(detectLang('?lang=xx', 'en')).toBe('en');
  });
  it('lists Korean first in the switcher', () => {
    expect(LANGS.map((l) => l.id)).toEqual(['ko', 'en']);
  });
  it('falls back to the other language for a missing key, then to the key', () => {
    const game = { ko: { 'g.only-en': undefined }, en: { 'g.only-en': 'English only' } };
    expect(translate('ko', 'g.only-en', undefined, game)).toBe('English only');
    expect(translate('ko', 'no.such.key')).toBe('no.such.key');
    expect(translate('ko', 'results.team', { names: 'A, B' })).toBe('함께 이긴 사람: A, B');
  });
});

describe('shell dictionaries', () => {
  it('Korean has every English key', () => {
    expect(Object.keys(en).filter((k) => !(k in ko))).toEqual([]);
  });
  it('copy carries no en or em dashes (Hallmark gate 19)', () => {
    const bad = [...Object.values(en), ...Object.values(ko)].filter((v) => /[–—]/.test(v));
    expect(bad).toEqual([]);
  });
});

describe.each(Object.entries(clients).map(([p, m]) => [folder(p), m.default] as const))('%s client', (id, client) => {
  const meta = Object.entries(metas).find(([p]) => folder(p) === id)?.[1].default;

  it('is listed on the main page as ready or dev', () => {
    expect(meta && meta.status !== 'soon').toBe(true);
  });

  it.each(['ko', 'en'] as const)('rulebook (%s) has a summary and every required section', (lang) => {
    const page = client.rulebook[lang];
    expect(page.summary.length).toBeGreaterThan(20);
    const ids = page.sections.map((s) => s.id);
    for (const s of REQUIRED_SECTIONS) expect(ids).toContain(s);
    for (const s of page.sections) expect(s.title.length).toBeGreaterThan(0);
  });

  it('has the same text keys in Korean and English', () => {
    const base = (keys: string[]) => new Set(keys.filter((k) => !k.endsWith('_one')));
    const k = base(Object.keys(client.text.ko));
    const e = base(Object.keys(client.text.en));
    expect([...e].filter((x) => !k.has(x))).toEqual([]);
    expect([...k].filter((x) => !e.has(x))).toEqual([]);
  });
});
