import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simSlice, simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

/**
 * 500 random games in all (a fifth in the quick set, see simrun.ts), run as PARTS test files (sim-1.test.ts to sim-5.test.ts) so vitest spreads
 * them over its workers; together they play the same game numbers as one run of 500. Part 1 also plays
 * the computer-only games.
 */
const GAMES = simGames(500, 5);
export const PARTS = 5;

export function simPart(part: number) {
  const slice = simSlice(GAMES, PARTS, part, 'sim-dalmuti');
  simDescribe('dalmuti', 'dalmuti simulation', () => {
    it(`plays random games ${slice.first! + 1} to ${slice.first! + slice.games!} of ${GAMES} at every player count without a problem`, () => {
      const report = simulate(engine, { ...slice, options: (g) => ({ hands: [3, 5, 8][g % 3], firstTax: g % 4 !== 0 }) });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(slice.games);
    });

    const bots = simGames(100);
    if (part === 1)
      it(`plays ${bots} games of computer players only`, () => {
        const report = simulate(engine, { games: bots, botShare: 1, seed: 'bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(bots);
      });
  });
}
