import { describe, expect, it } from 'vitest';
import { simSlice, simulate } from '../../../core/simulate.ts';
import engine, { ROUND_OPTIONS } from '../engine.ts';

/**
 * 500 random games in all, run as PARTS test files (sim-1.test.ts to sim-10.test.ts) so vitest spreads
 * them over its workers; together they play the same game numbers as one run of 500.
 */
const GAMES = 500;
export const PARTS = 10;

export function simPart(part: number) {
  const slice = simSlice(GAMES, PARTS, part, 'sim-marble');
  describe('world trader simulation', () => {
    it(`plays random games ${slice.first! + 1} to ${slice.first! + slice.games!} of ${GAMES} at every player count, every length, ending on the first bankruptcy or not, without a problem`, () => {
      const report = simulate(engine, { ...slice, maxSteps: 40000, options: (g) => ({ rounds: ROUND_OPTIONS[g % ROUND_OPTIONS.length], bankruptEnds: Math.floor(g / ROUND_OPTIONS.length) % 2 === 0 }) });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(slice.games);
    }, 300_000); // full games to the last player run long; CI runners are slower than a laptop
  });
}
