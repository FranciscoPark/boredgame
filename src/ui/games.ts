import type { GameMeta } from '../core/meta.ts';
import type { GameClient } from './gameClient.ts';

/*
 * Auto-discovery of the games on the client: every src/games/<id>/meta.ts is
 * listed on the main page (by `order`), and every src/games/<id>/client.tsx
 * is loaded on demand when a room of that game opens. Adding a game never
 * edits this file.
 */

const metaModules = import.meta.glob<{ default: GameMeta }>('../games/*/meta.ts', { eager: true });
const clientModules = import.meta.glob<{ default: GameClient }>('../games/*/client.tsx');

const folderOf = (path: string) => path.split('/').at(-2)!;

export const GAMES: GameMeta[] = Object.entries(metaModules)
  .map(([path, m]) => {
    if (m.default.id !== folderOf(path)) console.error(`${path}: meta id "${m.default.id}" must equal the folder name`);
    return m.default;
  })
  .sort((a, b) => a.order - b.order);

export const gameMeta = (id: string): GameMeta | undefined => GAMES.find((g) => g.id === id);

/** True when the game has a client screen in this build. */
export const hasClient = (id: string) => Object.keys(clientModules).some((p) => folderOf(p) === id);

const cache = new Map<string, Promise<GameClient>>();
export function loadClient(id: string): Promise<GameClient> {
  let p = cache.get(id);
  if (!p) {
    const entry = Object.entries(clientModules).find(([path]) => folderOf(path) === id);
    p = entry ? entry[1]().then((m) => m.default) : Promise.reject(new Error(`no client for ${id}`));
    cache.set(id, p);
  }
  return p;
}

/** Developer samples (status 'dev') are listed only with ?dev=1. */
export const showDev = () => new URLSearchParams(location.search).get('dev') === '1';
