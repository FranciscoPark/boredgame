import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import type { Ev } from '../engine.ts';
import { ISLAND, KEY_SPACES, SPACES, START } from '../engine/board.ts';
import { GLIDE_MS, MAX_FRESH, ROLL_MS, WALK_MS, plan, stepMs, tumbleFaces } from '../ui/walk.ts';

const ev = (n: number, k: string, s: number, more: Partial<Ev> = {}): Ev => ({ n, k, s, ...more });
const view = (pos: number[], log: Ev[], out = pos.map(() => false)) => ({ pos, log, out });

describe('the board shows a move', () => {
  it('rolls first, then walks the roller one space at a time to where the server put it', () => {
    const m = plan([3, 0], view([10, 0], [ev(1, 'roll', 0, { d: [3, 4] })]), 0);
    expect(m.roll).toEqual({ n: 1, d: [3, 4] });
    expect(m.hops.map((h) => h.to)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(m.hops.every((h) => h.seat === 0 && h.kind === 'step')).toBe(true);
    expect(m.hops[0].at).toBe(ROLL_MS);
    expect(m.snap).toBe(false);
    expect(m.lastN).toBe(1);
  });

  it('rolls again even when the faces repeat the last roll (each roll is its own log line)', () => {
    const first = plan([0], view([7], [ev(1, 'roll', 0, { d: [3, 4] })]), 0);
    const again = plan([7], view([14], [ev(1, 'roll', 0, { d: [3, 4] }), ev(2, 'roll', 0, { d: [3, 4] })]), first.lastN);
    expect(again.roll).toEqual({ n: 2, d: [3, 4] });
    expect(again.roll!.n).not.toBe(first.roll!.n);
    expect(again.hops.map((h) => h.to)).toEqual([8, 9, 10, 11, 12, 13, 14]);
  });

  it('keeps a long walk brisk: twelve hops fit in the cap, a short walk hops at the normal pace', () => {
    const m = plan([0], view([12], [ev(1, 'roll', 0, { d: [6, 6] })]), 0);
    expect(m.hops).toHaveLength(12);
    expect(m.end - ROLL_MS).toBeLessThanOrEqual(WALK_MS);
    expect(stepMs(2)).toBe(150);
    expect(stepMs(12)).toBe(75);
  });

  it('walks around the corner past Start and marks the hop that pays the salary', () => {
    // Three spaces before Start, a 6 walks the last two spaces of the board, Start, then three more.
    const m = plan([SPACES - 3], view([3], [ev(1, 'roll', 0, { d: [1, 5] }), ev(2, 'salary', 0, { a: 200 })]), 0);
    expect(m.hops.map((h) => h.to)).toEqual([SPACES - 2, SPACES - 1, START, 1, 2, 3]);
    expect(m.hops.filter((h) => h.salary).map((h) => h.to)).toEqual([START]);
  });

  it('glides where a walk would be wrong: the third doubles to the island, a flight, a golden key', () => {
    const three = plan([5], view([ISLAND], [ev(1, 'three', 0, { d: [2, 2] })]), 0);
    expect(three.roll?.d).toEqual([2, 2]);
    expect(three.hops).toEqual([{ seat: 0, at: ROLL_MS, to: ISLAND, ms: GLIDE_MS, kind: 'glide', salary: false }]);

    const fly = plan([24], view([3], [ev(1, 'fly', 0, { sp: 3 }), ev(2, 'salary', 0, { a: 200 })]), 0);
    expect(fly.roll).toBeNull();
    expect(fly.hops).toEqual([{ seat: 0, at: 0, to: 3, ms: GLIDE_MS, kind: 'glide', salary: true }]);

    // Walk four spaces to a golden key, whose card sends the pawn back 3 spaces.
    const k = KEY_SPACES[1];
    const key = plan([k - 4], view([k - 3], [ev(1, 'roll', 0, { d: [1, 3] }), ev(2, 'card', 0, { c: 12 })]), 0);
    expect(key.hops.map((h) => [h.kind, h.to])).toEqual([['step', k - 3], ['step', k - 2], ['step', k - 1], ['step', k], ['glide', k - 3]]);
  });

  it('shows a salary on a golden key that sends the pawn around past Start', () => {
    // Two spaces before the last golden key on the board; its card sends the pawn on to space 5.
    const m = plan([KEY_SPACES.at(-1)! - 2], view([5], [ev(1, 'roll', 0, { d: [1, 1] }), ev(2, 'card', 0, { c: 1 }), ev(3, 'salary', 0, { a: 200 })]), 0);
    expect(m.hops.at(-1)).toMatchObject({ kind: 'glide', to: 5, salary: true });
  });

  it('tumbles the dice for an island roll that stays put, without moving anyone', () => {
    const m = plan([ISLAND], view([ISLAND], [ev(4, 'stuck', 0, { d: [1, 2], a: 2 })]), 3);
    expect(m.roll).toEqual({ n: 4, d: [1, 2] });
    expect(m.hops).toEqual([]);
  });

  it('never replays old moves: first view, a reconnect burst, a gap and a rematch all snap', () => {
    const log = [ev(1, 'roll', 0, { d: [1, 2] })];
    expect(plan([0], view([3], log), -1)).toMatchObject({ snap: true, roll: null, hops: [], lastN: 1 });
    const burst = Array.from({ length: MAX_FRESH + 1 }, (_, i) => ev(i + 1, 'buy', 0));
    expect(plan([0], view([0], burst), 0).snap).toBe(true);
    expect(plan([0], view([3], [ev(5, 'roll', 0, { d: [1, 2] })]), 2).snap).toBe(true);
    expect(plan([5], view([3], [ev(1, 'roll', 0, { d: [1, 2] })]), 9).snap).toBe(true);
  });

  it('still walks a pawn whose landing toll bankrupts it', () => {
    const m = plan([0, 0], view([5, 0], [ev(1, 'roll', 0, { d: [2, 3] }), ev(2, 'pay-toll', 0, { a: 900 }), ev(3, 'bankrupt', 0)], [true, false]), 0);
    expect(m.hops.map((h) => h.to)).toEqual([1, 2, 3, 4, 5]);
  });

  it('lines that move nobody play nothing', () => {
    const m = plan([4, 9], view([4, 9], [ev(1, 'roll', 0, { d: [2, 2] }), ev(2, 'buy', 0, { sp: 4 })]), 1);
    expect(m).toMatchObject({ roll: null, hops: [], snap: false, lastN: 2 });
  });

  it('every hop lands on a real space and the walk ends where the server says', () => {
    const random = seeded('walks');
    for (let i = 0; i < 500; i++) {
      const from = Math.floor(random() * SPACES);
      const d = [1 + Math.floor(random() * 6), 1 + Math.floor(random() * 6)];
      const to = (from + d[0] + d[1]) % SPACES;
      const m = plan([from], view([to], [ev(1, 'roll', 0, { d })]), 0);
      expect(m.hops.at(-1)!.to).toBe(to);
      expect(m.hops.every((h) => h.to >= 0 && h.to < SPACES)).toBe(true);
    }
  });
});

describe('the dice tumble', () => {
  it('shows varied faces, never one twice in a row, and ends on a face other than the result', () => {
    const random = seeded('tumble');
    for (let final = 1; final <= 6; final++) {
      for (let k = 0; k < 200; k++) {
        const faces = tumbleFaces(final, 8, random);
        expect(faces).toHaveLength(8);
        expect(faces.every((f) => f >= 1 && f <= 6)).toBe(true);
        expect(faces.some((f, i) => i > 0 && f === faces[i - 1])).toBe(false);
        expect(faces.at(-1)).not.toBe(final);
      }
    }
  });

  it('starts on different faces from roll to roll', () => {
    const random = seeded('starts');
    const firsts = new Set(Array.from({ length: 60 }, () => tumbleFaces(3, 8, random)[0]));
    expect(firsts.size).toBe(6);
  });
});
