import { describe, expect, it } from 'vitest';
import { simSlice, simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

/**
 * 500 random games in all, run as PARTS test files (sim-1.test.ts to sim-5.test.ts) so vitest spreads
 * them over its workers; together they play the same game numbers as one run of 500. Part 1 also plays
 * the computer-only games.
 */
const GAMES = 500;
export const PARTS = 5;

export function simPart(part: number) {
  const slice = simSlice(GAMES, PARTS, part, 'sim-dalmuti');
  describe('dalmuti simulation', () => {
    it(`plays random games ${slice.first! + 1} to ${slice.first! + slice.games!} of ${GAMES} at every player count without a problem`, () => {
      const report = simulate(engine, { ...slice, options: (g) => ({ hands: [3, 5, 8][g % 3], firstTax: g % 4 !== 0 }) });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(slice.games);
    });

    if (part === 1)
      it('plays 100 games of computer players only', () => {
        const report = simulate(engine, { games: 100, botShare: 1, seed: 'bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(100);
      });
  });
}
