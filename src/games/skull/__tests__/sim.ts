import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine, { WIN_OPTIONS } from '../engine.ts';

/**
 * 500 random games at each table size from 3 to 6, and 400 mostly-computer games, run as two test files
 * (sim-1.test.ts, sim-2.test.ts) so vitest spreads them over its workers. Each table size keeps its own seed.
 */
export function simTables(tables: number[], bots = false) {
  describe('skull simulation', () => {
    for (const n of tables) {
      it(`plays 500 random games with ${n} players without a problem`, () => {
        const report = simulate(engine, { games: 500, players: [n], seed: `skull-${n}`, options: (g) => ({ wins: WIN_OPTIONS[g % WIN_OPTIONS.length] }) });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(500);
      });
    }

    if (bots)
      it('plays mostly computer games too (the bot never gets stuck)', () => {
        const report = simulate(engine, { games: 400, botShare: 0.9, seed: 'skull-bots' });
        expect(report.errors).toEqual([]);
        expect(report.finished).toBe(400);
      });
  });
}
