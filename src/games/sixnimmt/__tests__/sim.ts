import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simSlice, simulate } from '../../../core/simulate.ts';
import engine, { TARGET_OPTIONS } from '../engine.ts';

/**
 * 500 random games in all (a fifth in the quick set, see simrun.ts), run as PARTS test files (sim-1.test.ts to sim-4.test.ts) so vitest spreads
 * them over its workers; together they play the same game numbers as one run of 500. Part 1 also plays
 * the computer-only games.
 */
const GAMES = simGames(500, 4);
export const PARTS = 4;

export function simPart(part: number) {
  const slice = simSlice(GAMES, PARTS, part, 'sim-sixnimmt');
  simDescribe('sixnimmt', '6 nimmt! simulation', () => {
    it(`plays random games ${slice.first! + 1} to ${slice.first! + slice.games!} of ${GAMES} at every player count (2 to 10) without a problem`, () => {
      const report = simulate(engine, {
        ...slice,
        options: (g) => ({ target: TARGET_OPTIONS[g % 3], tactical: g % 4 === 1 }),
        junk: [{ type: 'play', card: 0 }, { type: 'play', card: '5' }, { type: 'take', row: 4 }, { type: 'take', row: 1.5 }],
      });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(slice.games);
    });

    const bots = simGames(90);
    if (part === 1)
      it(`plays ${bots} computer-only games to the end at the default target`, () => {
        const report = simulate(engine, { games: bots, botShare: 1, seed: 'bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(bots);
      });
  });
}
