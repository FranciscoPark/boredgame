import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine, { ROUND_OPTIONS } from '../engine.ts';

describe('world trader simulation', () => {
  it('plays 500 random games at every player count and every length without a problem', () => {
    const report = simulate(engine, { games: 500, maxSteps: 40000, options: (g) => ({ rounds: ROUND_OPTIONS[g % ROUND_OPTIONS.length] }) });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(500);
  }, 300_000); // full games to the last player run long; CI runners are slower than a laptop
});
