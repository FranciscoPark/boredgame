import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

// 500 games in the full set, a fifth in the quick set (see simrun.ts).
const games = simGames(500);

simDescribe('highcard', 'high card simulation', () => {
  it(`plays ${games} random games at every player count without a problem`, () => {
    const report = simulate(engine, { games, options: (g) => ({ tricks: [3, 5, 7][g % 3] }) });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(games);
  });
});
