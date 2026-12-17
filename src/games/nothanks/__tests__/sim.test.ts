import { expect, it } from 'vitest';
import { simDescribe, simGames } from '../../../core/__tests__/simrun.ts';
import { simulate } from '../../../core/simulate.ts';
import engine from '../engine.ts';

// 700 and 250 games in the full set, a fifth in the quick set (see simrun.ts).
const games = simGames(700, 5);
const bots = simGames(250);

simDescribe('nothanks', 'No Thanks! simulation', () => {
  it(`plays ${games} random games, ${games / 5} at each table size from 3 to 7, without a problem`, () => {
    const report = simulate(engine, { games, options: (g) => ({ openChips: g % 4 === 3 }) });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(games);
  });

  it(`plays ${bots} games of computer players only at five players`, () => {
    const report = simulate(engine, { games: bots, players: [5], botShare: 1, seed: 'bots' });
    expect(report.errors).toEqual([]);
    expect(report.finished).toBe(bots);
  });
});
