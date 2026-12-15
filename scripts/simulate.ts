/**
 * Random-play simulation of one game's engine:
 *   npm run simulate -- <game-id> [games=500] [seed]
 * Prints what it checked and every problem found; exits 1 on any problem.
 */
import { fileURLToPath } from 'node:url';
import { simulate } from '../src/core/simulate.ts';
import { loadGames } from '../server/games.ts';

const [id, gamesArg, seed] = process.argv.slice(2);
const games = await loadGames(fileURLToPath(new URL('../src/games/', import.meta.url)));
const engine = id ? games.get(id) : undefined;
if (!engine) {
  console.error(`Usage: npm run simulate -- <game-id> [games] [seed]\nGames with an engine: ${[...games.keys()].join(', ') || '(none)'}`);
  process.exit(2);
}
const started = performance.now();
const report = simulate(engine, { games: Number(gamesArg) || 500, seed: seed || undefined });
const ms = Math.round(performance.now() - started);
console.log(`${engine.id}: ${report.finished}/${report.games} games finished, ${report.steps} steps (longest ${report.longest}) in ${ms} ms`);
for (const e of report.errors) console.log(`  PROBLEM ${e}`);
console.log(report.errors.length ? `${report.errors.length} problem(s).` : 'No problems.');
process.exit(report.errors.length ? 1 : 0);
