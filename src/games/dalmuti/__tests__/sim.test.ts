import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

describe('dalmuti simulation', () => {
  it('plays 500 random games at every player count without a problem', () => {
    const report = simulate(engine, { games: 500, options: (g) => ({ hands: [3, 5, 8][g % 3], firstTax: g % 4 !== 0 }) });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(500);
  });

  it('plays 100 games of computer players only', () => {
    const report = simulate(engine, { games: 100, botShare: 1, seed: 'bots' });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(100);
  });
});
