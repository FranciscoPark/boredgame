import { describe, expect, it } from 'vitest';
import { simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

describe('just one simulation', () => {
  it('plays 500 random games at every player count (3 to 7), both word lists, without a problem', () => {
    const report = simulate(engine, { games: 500, options: (g) => ({ words: g % 2 ? 'en' : 'ko' }), junk: [{ type: 'clue' }, { type: 'pick', num: 9 }, { type: 'strike', index: -1, on: true }, { type: 'guess', text: '' }, { type: 'vote', right: 'yes' }] });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(500);
  });

  it('plays 300 games with computer moves only', () => {
    const report = simulate(engine, { games: 300, botShare: 1, seed: 'bots' });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(300);
  });
});
