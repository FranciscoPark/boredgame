import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type State } from '../engine.ts';

const ctx = () => ({ random: seeded('t'), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 3, tricks = 3): State => engine.setup(players(n), { tricks }, ctx());
const act = (s: State, seat: number, card: number) => {
  const out = engine.act(s, seat, { type: 'pick', card }, ctx());
  if (!out.ok) throw new Error(out.error);
  return out.state;
};

describe('high card', () => {
  it('deals distinct hands of `tricks` cards and waits for everyone at once', () => {
    const s = start(4, 5);
    expect(s.hands.map((h) => h.length)).toEqual([5, 5, 5, 5]);
    expect(new Set(s.hands.flat()).size).toBe(20);
    expect(engine.pending(s)).toEqual([0, 1, 2, 3]);
  });

  it('hides other hands and picks until the reveal', () => {
    let s = start(3);
    s = act(s, 0, s.hands[0][0]);
    const v1 = engine.view(s, 1);
    expect(v1.hand).toEqual(s.hands[1]);
    expect(JSON.stringify(v1)).not.toContain(JSON.stringify(s.hands[0]));
    expect(v1.myPick).toBeNull();
    expect(v1.picked).toEqual([true, false, false]);
    expect(v1.shown).toBeNull();
    expect(engine.view(s, 0).myPick).toBe(s.hands[0][0]);
    expect(engine.view(s, -1).hand).toEqual([]);
    expect(engine.pending(s)).toEqual([1, 2]);
  });

  it('refuses a second pick, a card not in hand and junk', () => {
    let s = start(2);
    s = act(s, 0, s.hands[0][0]);
    expect(engine.act(s, 0, { type: 'pick', card: s.hands[0][1] }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.act(s, 1, { type: 'pick', card: s.hands[0][1] }, ctx())).toMatchObject({ ok: false, error: 'not-in-hand' });
    expect(engine.act(s, 1, { type: 'nope' }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
  });

  it('reveals, then scores the highest card, then ends after the last trick', () => {
    let s = start(2, 3);
    for (let t = 0; t < 3; t++) {
      const a = s.hands[0][0];
      const b = s.hands[1][0];
      s = act(act(s, 0, a), 1, b);
      expect(s.phase).toBe('reveal');
      expect(engine.view(s, 0).shown).toEqual([a, b]);
      expect(engine.autoStep!.delay(s)).toBe(1500);
      const before = s.points[a > b ? 0 : 1];
      s = engine.autoStep!.run(s, ctx());
      expect(s.points[a > b ? 0 : 1]).toBe(before + 1);
    }
    expect(s.phase).toBe('done');
    const r = engine.result(s)!;
    expect(r.standings[0].rank).toBe(1);
    expect(r.standings.map((x) => x.seat).sort()).toEqual([0, 1]);
  });

  it('sanitizes host options', () => {
    expect(engine.options.sanitize({ tricks: 7 }, { tricks: 5 }, 3)).toEqual({ tricks: 7 });
    expect(engine.options.sanitize({ tricks: 99 }, { tricks: 5 }, 3)).toEqual({ tricks: 5 });
    expect(engine.options.sanitize(null, { tricks: 3 }, 3)).toEqual({ tricks: 3 });
  });
});
