import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simulate } from '../../../core/simulate.ts';
import engine, { type Options } from '../engine.ts';

/**
 * 500 random games at each table size from 5 to 10, and 300 computer-only games (a fifth of each in the quick set, see simrun.ts), run as three test files
 * (sim-1.test.ts to sim-3.test.ts) so vitest spreads them over its workers. Each table size keeps its own seed.
 */
// Cycle through the host options so every role and the Lady of the Lake are played.
const options = (g: number): Options => ({
  percival: g % 2 === 0,
  morgana: g % 3 !== 1,
  mordred: g % 4 >= 2,
  oberon: g % 5 >= 3,
  lady: g % 7 >= 3,
});

export function simTables(tables: number[], bots = false) {
  const games = simGames(500);
  const botGames = simGames(300);
  simDescribe('avalon', 'avalon simulation', () => {
    it.each(tables)(`plays ${games} random games at %i players without a problem`, (n) => {
      const report = simulate(engine, { games, players: [n], options, seed: `avalon-${n}` });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(games);
    });

    if (bots)
      it(`plays ${botGames} games with only the computer player`, () => {
        const report = simulate(engine, { games: botGames, botShare: 1, options, seed: 'avalon-bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(botGames);
      });
  });
}
