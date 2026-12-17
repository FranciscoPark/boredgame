import { describe, expect, it } from 'vitest';
import { canRollByKey } from '../ui/rollKey.ts';
import type { View } from '../engine.ts';

const v = (o: Partial<Pick<View, 'phase' | 'tour' | 'trade'>> = {}) => ({ phase: 'roll', tour: [false, false], trade: null, ...o }) as Pick<View, 'phase' | 'tour' | 'trade'>;

describe('Space rolls the dice', () => {
  it('on your own turn in the roll phase (first roll, after doubles, on the island)', () => {
    expect(canRollByKey(v(), 0, true, false)).toBe(true);
  });
  it('not on someone else turn or as a spectator', () => {
    expect(canRollByKey(v(), 0, false, false)).toBe(false);
    expect(canRollByKey(v(), -1, true, false)).toBe(false);
  });
  it.each(['buy', 'build', 'debt', 'trade', 'card', 'done', 'over'])('not while the %s decision is showing', (phase) => {
    expect(canRollByKey(v({ phase: phase as View['phase'] }), 0, true, false)).toBe(false);
  });
  it('not on the world tour, where you fly instead', () => {
    expect(canRollByKey(v({ tour: [true, false] }), 0, true, false)).toBe(false);
  });
  it('not while the trade form or the takeover card is open', () => {
    expect(canRollByKey(v(), 0, true, true)).toBe(false);
  });
});
