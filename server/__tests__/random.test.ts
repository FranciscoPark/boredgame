import { describe, expect, it } from 'vitest';
import { randomInt } from '../../src/core/random.ts';
import engine from '../../src/games/marble/engine.ts';
import { serverRandom } from '../random.ts';

/** Pearson chi-square of observed counts against equal expected counts. */
const chi2 = (counts: number[]) => {
  const total = counts.reduce((a, b) => a + b, 0);
  const e = total / counts.length;
  return counts.reduce((a, o) => a + (o - e) ** 2 / e, 0);
};

describe('the server dice', () => {
  it('draws from node:crypto in [0, 1) with no repeating sequence', () => {
    const xs = Array.from({ length: 2000 }, serverRandom);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(new Set(xs).size).toBe(xs.length);
  });

  // Thresholds sit far in the tail (a fair source fails them about once in ten million runs).
  it('rolls each face of a die equally often through randomInt', () => {
    const counts = Array(6).fill(0);
    for (let i = 0; i < 60000; i++) counts[randomInt(serverRandom, 6)]++;
    expect(chi2(counts)).toBeLessThan(40);
  });

  it('gives World Trader rolls that are fair per die, in sum and in doubles', () => {
    const ctx = { random: serverRandom, now: 0 };
    const players = [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: true }));
    const faces = [Array(6).fill(0), Array(6).fill(0)];
    let rolls = 0;
    let doubles = 0;
    while (rolls < 30000) {
      let s = engine.setup(players, { rounds: 30 }, ctx);
      let seen = 0;
      for (let g = 0; g < 5000 && !engine.result(s) && rolls < 30000; g++) {
        const seat = engine.pending(s)[0];
        const out = engine.act(s, seat, engine.bot!(s, seat), ctx);
        if (!out.ok) throw new Error(out.error);
        s = out.state;
        for (const e of s.log) {
          if (e.n <= seen || !e.d) continue;
          faces[0][e.d[0] - 1]++;
          faces[1][e.d[1] - 1]++;
          if (e.d[0] === e.d[1]) doubles++;
          rolls++;
        }
        seen = s.log.at(-1)?.n ?? seen;
      }
    }
    expect(chi2(faces[0])).toBeLessThan(40);
    expect(chi2(faces[1])).toBeLessThan(40);
    // Doubles: 1 in 6. Six standard deviations either side.
    const sd = Math.sqrt(rolls * (1 / 6) * (5 / 6));
    expect(Math.abs(doubles - rolls / 6)).toBeLessThan(6 * sd);
  });
});
