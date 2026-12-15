import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine, { TARGET_OPTIONS } from '../engine.ts';

describe('6 nimmt! simulation', () => {
  it('plays 500 random games at every player count (2 to 10) without a problem', () => {
    const report = simulate(engine, {
      games: 500,
      options: (g) => ({ target: TARGET_OPTIONS[g % 3], tactical: g % 4 === 1 }),
      junk: [{ type: 'play', card: 0 }, { type: 'play', card: '5' }, { type: 'take', row: 4 }, { type: 'take', row: 1.5 }],
    });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(500);
  });

  it('plays computer-only games to the end at the default target', () => {
    const report = simulate(engine, { games: 90, botShare: 1, seed: 'bots' });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(90);
  });
});
