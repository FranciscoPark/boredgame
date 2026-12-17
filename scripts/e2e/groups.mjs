/**
 * The browser checks come in groups that each run on their own host: `shell` (main page, rulebook, themes,
 * languages, spectators, messenger, your-turn cue) and one per game with a src/games/<id>/e2e.mjs.
 * No dependencies, so CI can list the groups before installing anything:
 *   node scripts/e2e/groups.mjs        prints them as JSON (the CI browser matrix)
 */
import { existsSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const gamesDir = new URL('../../src/games/', import.meta.url).pathname;

/** Every game that has a browser check, in folder order. */
export const gameGroups = () => readdirSync(gamesDir).filter((id) => !id.startsWith('.') && existsSync(`${gamesDir}${id}/e2e.mjs`));

export const groups = () => ['shell', ...gameGroups()];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(groups()));
