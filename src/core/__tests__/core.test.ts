import { describe, expect, it } from 'vitest';
import { type GameEngine, cleanText, err, ok, rankByScore } from '../engine.ts';
import { seeded, shuffle } from '../random.ts';
import { simulate, spectatorLeak } from '../simulate.ts';
import highcard from '../../games/highcard/engine.ts';

describe('random', () => {
  it('is deterministic per seed and shuffles without losing items', () => {
    const a = shuffle(seeded('x'), [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shuffle(seeded('x'), [1, 2, 3, 4, 5, 6, 7, 8])).toEqual(a);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const r = seeded(1);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('engine helpers', () => {
  it('ranks by score with shared places', () => {
    expect(rankByScore([3, 5, 5, 1])).toEqual([
      { seat: 1, score: 5, rank: 1 },
      { seat: 2, score: 5, rank: 1 },
      { seat: 0, score: 3, rank: 3 },
      { seat: 3, score: 1, rank: 4 },
    ]);
    expect(rankByScore([10, 2, 2], true).map((s) => [s.seat, s.rank])).toEqual([
      [1, 1],
      [2, 1],
      [0, 3],
    ]);
  });

  it('cleans player text', () => {
    expect(cleanText('  hi\u0000 there‮  ', 50)).toBe('hi there');
    expect(cleanText(42, 10)).toBe('');
    expect(cleanText('abcdef', 3)).toBe('abc');
  });
});

describe('simulate', () => {
  it('passes a correct engine', () => {
    const r = simulate(highcard, { games: 60 });
    expect(r.errors).toEqual([]);
    expect(r.finished).toBe(60);
  });

  it('catches an engine that mutates its state', () => {
    const bad: GameEngine = {
      ...highcard,
      act(s, seat, a, ctx) {
        const out = highcard.act(s, seat, a, ctx);
        if (out.ok) s.points[0] += 0.5;
        return out;
      },
    };
    expect(simulate(bad, { games: 3 }).errors.join('\n')).toMatch(/engines must be pure/);
  });

  it('catches a stuck game', () => {
    const stuck: GameEngine = { ...highcard, pending: () => [], autoStep: undefined };
    expect(simulate(stuck, { games: 1 }).errors[0]).toMatch(/stuck/);
  });

  it('catches moves out of turn and junk that are accepted', () => {
    const lax: GameEngine<{ n: number; done: boolean }> = {
      id: 'lax',
      minPlayers: 2,
      maxPlayers: 2,
      options: { defaults: {}, sanitize: () => ({}) },
      setup: () => ({ n: 0, done: false }),
      pending: (s) => (s.done ? [] : [s.n % 2]),
      act: (s) => (s.n > 20 ? err('x') : ok({ n: s.n + 1, done: s.n + 1 >= 20 })),
      view: (s) => s,
      bot: () => ({}),
      result: (s) => (s.done ? { standings: [{ seat: 0, rank: 1 }, { seat: 1, rank: 2 }] } : null),
    };
    const errors = simulate(lax, { games: 1 }).errors.join('\n');
    expect(errors).toMatch(/junk action/);
    expect(errors).toMatch(/not waiting for it/);
  });

  it('catches a broken invariant and a thrown error', () => {
    const r = simulate({ ...highcard, check: () => 'cards went missing' }, { games: 1 });
    expect(r.errors[0]).toMatch(/cards went missing/);
    const t = simulate({ ...highcard, view: () => { throw new Error('boom'); } }, { games: 1 });
    expect(t.errors[0]).toMatch(/threw Error: boom/);
  });
});

describe('spectator privacy check', () => {
  it('passes a spectator view made of what every seat sees', () => {
    const seats = [
      { hand: [3, 9], table: [20, 30], scores: [1, 2] },
      { hand: [5, 7], table: [20, 30], scores: [1, 2] },
    ];
    expect(spectatorLeak({ hand: [], table: [20, 30], scores: [1, 2], me: -1, pick: null }, seats)).toBeNull();
  });
  it('catches a value only some seats see (a hand card, a secret word)', () => {
    const seats = [
      { hand: [3, 9], word: 'apple' },
      { hand: [5, 7], word: null },
    ];
    expect(spectatorLeak({ hand: [3] }, seats)).toBe('3');
    expect(spectatorLeak({ word: 'apple' }, seats)).toBe('"apple"');
  });
  it('is part of the simulation: a leaky engine fails it', () => {
    const leaky: GameEngine<{ hands: number[][]; done: boolean }> = {
      id: 'leaky',
      minPlayers: 2,
      maxPlayers: 2,
      options: { defaults: {}, sanitize: () => ({}) },
      setup: () => ({ hands: [[1], [2]], done: false }),
      pending: (s) => (s.done ? [] : [0]),
      act: (s, seat, a) => (seat === 0 && a === 'end' ? ok({ ...s, done: true }) : err('no')),
      // The bug: a spectator gets seat 0's hand.
      view: (s, seat) => ({ hand: s.hands[seat < 0 ? 0 : seat] }),
      bot: () => 'end',
      result: (s) => (s.done ? { standings: [{ seat: 0, rank: 1 }, { seat: 1, rank: 2 }] } : null),
    };
    const report = simulate(leaky, { games: 1 });
    expect(report.errors.join('\n')).toMatch(/spectator view shows 1/);
  });
});
