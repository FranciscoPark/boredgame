import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameMeta } from '../../src/core/meta.ts';
import { GAMES_DIR, loadGames } from '../games.ts';

const folders = readdirSync(GAMES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
  .map((d) => d.name);

describe('game folders', () => {
  it('lists the seven games of the bundle and the dev sample', () => {
    expect(folders.sort()).toEqual(expect.arrayContaining(['avalon', 'dalmuti', 'highcard', 'justone', 'marble', 'nothanks', 'sixnimmt', 'skull']));
  });

  it.each(folders)('%s: meta.ts matches its folder and the files its status needs exist', async (id) => {
    const meta = ((await import(pathToFileURL(join(GAMES_DIR, id, 'meta.ts')).href)) as { default: GameMeta }).default;
    expect(meta.id).toBe(id);
    expect(['soon', 'ready', 'dev']).toContain(meta.status);
    expect(meta.title.ko && meta.title.en && meta.blurb.ko && meta.blurb.en).toBeTruthy();
    expect(meta.players.min).toBeLessThanOrEqual(meta.players.max);
    if (meta.status !== 'soon') {
      for (const f of ['engine.ts', 'client.tsx', 'rulebook.tsx']) expect(existsSync(join(GAMES_DIR, id, f)), `${id}/${f}`).toBe(true);
    }
  });

  it('has no two games at the same place on the main page', async () => {
    const orders = await Promise.all(folders.map(async (id) => ((await import(pathToFileURL(join(GAMES_DIR, id, 'meta.ts')).href)) as { default: GameMeta }).default.order));
    expect(new Set(orders).size).toBe(orders.length);
  });

  it('discovers every engine, and its player counts match the main page', async () => {
    const games = await loadGames();
    for (const [id, engine] of games) {
      const meta = ((await import(pathToFileURL(join(GAMES_DIR, id, 'meta.ts')).href)) as { default: GameMeta }).default;
      expect([engine.minPlayers, engine.maxPlayers]).toEqual([meta.players.min, meta.players.max]);
    }
    expect(games.has('highcard')).toBe(true);
  });
});
