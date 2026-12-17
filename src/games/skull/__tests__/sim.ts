import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simulate } from '../../../core/simulate.ts';
import engine, { WIN_OPTIONS } from '../engine.ts';

/**
 * 500 random games at each table size from 3 to 6, and 400 mostly-computer games (a fifth of each in the quick set, see simrun.ts), run as two test files
 * (sim-1.test.ts, sim-2.test.ts) so vitest spreads them over its workers. Each table size keeps its own seed.
 */
export function simTables(tables: number[], bots = false) {
  const games = simGames(500);
  const botGames = simGames(400);
  simDescribe('skull', 'skull simulation', () => {
    for (const n of tables) {
      it(`plays ${games} random games with ${n} players without a problem`, () => {
        const report = simulate(engine, { games, players: [n], seed: `skull-${n}`, options: (g) => ({ wins: WIN_OPTIONS[g % WIN_OPTIONS.length] }) });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(games);
      });
    }

    if (bots)
      it(`plays ${botGames} mostly computer games too (the bot never gets stuck)`, () => {
        const report = simulate(engine, { games: botGames, botShare: 0.9, seed: 'skull-bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(botGames);
      });
  });
}
