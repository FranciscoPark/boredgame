import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

describe('high card simulation', () => {
  it('plays 500 random games at every player count without a problem', () => {
    const report = simulate(engine, { games: 500, options: (g) => ({ tricks: [3, 5, 7][g % 3] }) });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(500);
  });
});
