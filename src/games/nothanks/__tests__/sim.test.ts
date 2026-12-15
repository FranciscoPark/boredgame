import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

describe('No Thanks! simulation', () => {
  it('plays 700 random games, 100 at each table size from 3 to 7, without a problem', () => {
    const report = simulate(engine, { games: 700, options: (g) => ({ openChips: g % 4 === 3 }) });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(700);
  });

  it('plays 250 games of computer players only at five players', () => {
    const report = simulate(engine, { games: 250, players: [5], botShare: 1, seed: 'bots' });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(250);
  });
});
