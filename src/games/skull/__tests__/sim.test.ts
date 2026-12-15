import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine, { WIN_OPTIONS } from '../engine.ts';

describe('skull simulation', () => {
  for (const n of [3, 4, 5, 6]) {
    it(`plays 500 random games with ${n} players without a problem`, () => {
      const report = simulate(engine, { games: 500, players: [n], seed: `skull-${n}`, options: (g) => ({ wins: WIN_OPTIONS[g % WIN_OPTIONS.length] }) });
      expect(report.errors).toEqual([]);
      expect(report.finished).toBe(500);
    });
  }

  it('plays mostly computer games too (the bot never gets stuck)', () => {
    const report = simulate(engine, { games: 400, botShare: 0.9, seed: 'skull-bots' });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(400);
  });
});
