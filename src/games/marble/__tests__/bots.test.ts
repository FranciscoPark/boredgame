import { describe, expect, it } from 'vitest';
import { allBots, trader, versusGreedy } from './arena.ts';

/**
 * The computer player is measured, not just legal: full games between
 * computer players and against a "buy everything, build when possible"
 * player (what a casual human does). Full tables: `node src/games/marble/__tests__/arena.ts`.
 */
describe('world trader computer players', () => {
  it('rarely go bankrupt in the first 20 rounds at any table size', () => {
    for (let n = 2; n <= 6; n++) {
      const x = allBots(n, 20, 150);
      expect(x.bankrupt20, `${n} players`).toBeLessThanOrEqual(0.1);
      expect(x.length[0]).toBe(20);
    }
  });

  it('give a greedy player a real game: it can win, but not most of the time', () => {
    for (let n = 2; n <= 6; n++) {
      const x = versusGreedy(n, 20, 150);
      expect(x.botBankrupt20, `${n} players`).toBeLessThanOrEqual(0.12);
      expect(x.greedyWins, `${n} players`).toBeGreaterThanOrEqual(x.fair * 0.5);
      expect(x.greedyWins, `${n} players`).toBeLessThanOrEqual(Math.min(0.6, x.fair * 1.6));
    }
  });

  it('cannot be farmed through trades, even by a player who knows exactly what they accept', () => {
    for (let n = 2; n <= 6; n++) {
      const x = versusGreedy(n, 20, 150, undefined, trader);
      expect(x.botBankrupt20, `${n} players`).toBeLessThanOrEqual(0.12);
      expect(x.greedyWins, `${n} players`).toBeLessThanOrEqual(Math.min(0.6, x.fair * 1.6));
    }
  });

  it('a game to the last player still ends', () => {
    const x = allBots(4, 0, 60);
    expect(x.bankrupt).toBeGreaterThan(0.3);
  });
});
