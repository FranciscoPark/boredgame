import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine, { type Options } from '../engine.ts';

/**
 * 500 random games at each table size from 5 to 10, and 300 computer-only games, run as three test files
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
  describe('avalon simulation', () => {
    it.each(tables)('plays 500 random games at %i players without a problem', (n) => {
      const report = simulate(engine, { games: 500, players: [n], options, seed: `avalon-${n}` });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(500);
    });

    if (bots)
      it('plays 300 games with only the computer player', () => {
        const report = simulate(engine, { games: 300, botShare: 1, options, seed: 'avalon-bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(300);
      });
  });
}
