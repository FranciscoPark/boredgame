/**
 * The rulebook screenshots' scenes (src/games/<id>/scenes.ts, see src/core/scene.ts): each one builds a state the
 * engine itself accepts, in both languages, and every picture a rulebook shows exists. Recapture with
 * `npm run build && npm run shots` after a screen changes.
 */
import { describe, expect, it } from 'vitest';
import type { GameEngine } from '../engine.ts';
import { type Scene, buildScene } from '../scene.ts';
import type { Shots } from '../../ui/RuleShot.tsx';

const folder = (p: string) => p.split('/').at(-2)!;
const scenes = import.meta.glob<{ scenes: Scene[] }>('../../games/*/scenes.ts', { eager: true });
const engines = import.meta.glob<{ default: GameEngine }>('../../games/*/engine.ts', { eager: true });
const shots = import.meta.glob<{ shots: Shots }>('../../games/*/shots/index.ts', { eager: true });
const rulebooks = import.meta.glob<string>('../../games/*/rulebook.tsx', { eager: true, query: '?raw', import: 'default' });
const byGame = <T>(g: Record<string, T>, id: string) => Object.entries(g).find(([p]) => folder(p) === id || folder(p.replace('/shots', '')) === id)?.[1];

describe.each(Object.entries(scenes).map(([p, m]) => [folder(p), m.scenes] as const))('%s rulebook scenes', (id, list) => {
  const engine = byGame(engines, id)!.default;

  it('have distinct ids', () => {
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
  });

  it.each(list.map((s) => [s.id, s] as const))('%s builds a state the engine accepts, the same in Korean and English', (_, scene) => {
    const ko = buildScene(engine, scene, 'ko');
    const en = buildScene(engine, scene, 'en');
    for (const b of [ko, en]) {
      expect(engine.check?.(b.state) ?? null).toBeNull();
      expect(() => engine.view(b.state, b.me)).not.toThrow();
    }
    // Only the names differ between the languages (unless the options follow the language).
    if (typeof scene.options === 'function') return;
    const strip = (s: unknown, names: string[]) => JSON.stringify(s, (_k, v) => (typeof v === 'string' && names.includes(v) ? `#${names.indexOf(v)}` : v));
    expect(strip(ko.state, ko.names)).toBe(strip(en.state, en.names));
  });

  it('every picture the rulebook shows has been captured', () => {
    const index = byGame(shots, id)?.shots ?? {};
    const source = byGame(rulebooks, id) ?? '';
    const used = [...source.matchAll(/<RuleShot[^>]*\sname="([^"]+)"/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((n) => !index[n])).toEqual([]);
    // …and each scene is shown in both languages.
    for (const s of list) for (const lang of ['ko', 'en']) expect(used).toContain(`${s.id}-${lang}`);
  });
});
