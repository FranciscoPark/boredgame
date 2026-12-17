import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simSlice, simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

/**
 * 500 random games in all (a fifth in the quick set, see simrun.ts), run as PARTS test files (sim-1.test.ts, sim-2.test.ts) so vitest spreads
 * them over its workers; together they play the same game numbers as one run of 500. Part 2 also plays
 * the computer-only games.
 */
const GAMES = simGames(500, 2);
export const PARTS = 2;

export function simPart(part: number) {
  const slice = simSlice(GAMES, PARTS, part, 'sim-justone');
  simDescribe('justone', 'just one simulation', () => {
    it(`plays random games ${slice.first! + 1} to ${slice.first! + slice.games!} of ${GAMES} at every player count (3 to 7), both word lists, without a problem`, () => {
      const report = simulate(engine, { ...slice, options: (g) => ({ words: g % 2 ? 'en' : 'ko' }), junk: [{ type: 'clue' }, { type: 'pick', num: 9 }, { type: 'strike', index: -1, on: true }, { type: 'guess', text: '' }, { type: 'vote', right: 'yes' }] });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(slice.games);
    });

    const bots = simGames(300);
    if (part === 2)
      it(`plays ${bots} games with computer moves only`, () => {
        const report = simulate(engine, { games: bots, botShare: 1, seed: 'bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(bots);
      });
  });
}
