import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import type { GameEngine } from '../src/core/engine.ts';

/** Where the games live: one folder each (src/games/<id>/). */
export const GAMES_DIR = fileURLToPath(new URL('../src/games/', import.meta.url));

/**
 * Every game this host can run: each folder under src/games/ with an
 * engine.ts whose default export is a GameEngine with the folder's name as
 * its id. Nothing to register by hand; a folder without an engine (a game
 * still "coming soon") is skipped.
 */
export async function loadGames(dir = GAMES_DIR): Promise<Map<string, GameEngine>> {
  const out = new Map<string, GameEngine>();
  for (const id of readdirSync(dir).sort()) {
    if (id.startsWith('.') || id.startsWith('_')) continue;
    const file = join(dir, id, 'engine.ts');
    if (!existsSync(file)) continue;
    const mod = (await import(pathToFileURL(file).href)) as { default?: GameEngine };
    const engine = mod.default;
    if (!engine || typeof engine.setup !== 'function') throw new Error(`src/games/${id}/engine.ts has no default-exported GameEngine`);
    if (engine.id !== id) throw new Error(`src/games/${id}/engine.ts: engine id "${engine.id}" must equal its folder name "${id}"`);
    out.set(id, engine);
  }
  return out;
}
