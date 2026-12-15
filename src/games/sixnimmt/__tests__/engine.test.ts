import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type State, bullheads, deckSize, sumBulls, targetRow } from '../engine.ts';

const ctx = () => ({ random: seeded('t'), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 3, target = 66, tactical = false): State => engine.setup(players(n), { target, tactical }, ctx());
const act = (s: State, seat: number, action: unknown) => {
  const out = engine.act(s, seat, action, ctx());
  if (!out.ok) throw new Error(out.error);
  return out.state;
};
/** Run auto steps until the game waits for someone (or ends). */
const settle = (s: State) => {
  while (engine.autoStep!.delay(s) !== null) s = engine.autoStep!.run(s, ctx());
  return s;
};

/**
 * A hand-made table for 3 players, mid-round (turn 9 of 10, one card each).
 * Rows end 10, 20, 30, 40; the row ending 30 is full.
 */
function table(hands: number[][], rows: number[][], extra: Partial<State> = {}): State {
  const n = hands.length;
  const used = new Set([...hands.flat(), ...rows.flat()]);
  return {
    names: hands.map((_, i) => `P${i}`),
    target: 66,
    tactical: false,
    deckSize: 104,
    round: 1,
    turn: 10 - hands[0].length,
    phase: 'pick',
    hands,
    rows,
    rest: Array.from({ length: 104 }, (_, i) => i + 1).filter((c) => !used.has(c)),
    picks: Array(n).fill(null),
    queue: [],
    scores: Array(n).fill(0),
    roundPts: Array(n).fill(0),
    taken: hands.map(() => []),
    placed: [],
    ready: Array(n).fill(false),
    ...extra,
  };
}

describe('6 nimmt! cards', () => {
  it('has 104 cards worth 171 bullheads with the printed values', () => {
    const all = Array.from({ length: 104 }, (_, i) => i + 1);
    expect(sumBulls(all)).toBe(171);
    expect(bullheads(55)).toBe(7);
    expect([11, 22, 33, 44, 66, 77, 88, 99].map(bullheads)).toEqual([5, 5, 5, 5, 5, 5, 5, 5]);
    expect([10, 20, 50, 100].map(bullheads)).toEqual([3, 3, 3, 3]);
    expect([5, 15, 45, 65, 95].map(bullheads)).toEqual([2, 2, 2, 2, 2]);
    expect([1, 2, 54, 56, 104].map(bullheads)).toEqual([1, 1, 1, 1, 1]);
    expect(all.filter((c) => bullheads(c) === 7)).toHaveLength(1);
    expect(all.filter((c) => bullheads(c) === 5)).toHaveLength(8);
    expect(all.filter((c) => bullheads(c) === 3)).toHaveLength(10);
    expect(all.filter((c) => bullheads(c) === 2)).toHaveLength(9);
  });

  it('uses 10 × players + 4 cards with the tactical deck', () => {
    expect(deckSize(5, true)).toBe(54);
    expect(deckSize(2, true)).toBe(24);
    expect(deckSize(10, true)).toBe(104);
    expect(deckSize(3, false)).toBe(104);
  });
});

describe('6 nimmt! setup', () => {
  it.each([2, 5, 10])('deals 10 cards each and four one-card rows for %i players', (n) => {
    const s = start(n);
    expect(s.hands.every((h) => h.length === 10)).toBe(true);
    expect(s.rows.map((r) => r.length)).toEqual([1, 1, 1, 1]);
    expect(s.rest).toHaveLength(104 - 10 * n - 4);
    expect(engine.pending(s)).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(engine.check!(s)).toBeNull();
  });

  it('deals only cards 1..54 for 5 players with the tactical deck, none left over', () => {
    const s = start(5, 66, true);
    const all = [...s.hands.flat(), ...s.rows.flat()];
    expect(Math.max(...all)).toBe(54);
    expect(s.rest).toEqual([]);
  });
});

describe('6 nimmt! placing cards', () => {
  it('finds the row with the highest end below the card', () => {
    const rows = [[10], [20], [30], [40]];
    expect(targetRow(rows, 25)).toBe(1);
    expect(targetRow(rows, 41)).toBe(3);
    expect(targetRow(rows, 5)).toBe(-1);
  });

  it('places revealed cards lowest first onto the closest row', () => {
    let s = table([[45, 1], [22, 2], [35, 3]], [[10], [20], [30], [40]]);
    s = act(act(s, 0, { type: 'play', card: 45 }), 1, { type: 'play', card: 22 });
    expect(s.phase).toBe('pick');
    s = act(s, 2, { type: 'play', card: 35 });
    expect(s.phase).toBe('reveal');
    expect(s.queue.map((q) => q.card)).toEqual([22, 35, 45]);
    expect(engine.pending(s)).toEqual([]);
    s = settle(s);
    expect(s.rows).toEqual([[10], [20, 22], [30, 35], [40, 45]]);
    expect(s.placed.map((p) => [p.seat, p.row])).toEqual([[1, 1], [2, 2], [0, 3]]);
    expect(s.phase).toBe('pick');
    expect(s.turn).toBe(9);
  });

  it('a sixth card takes the five and starts the row again', () => {
    let s = table([[36, 1], [37, 2], [90, 3]], [[10], [20], [30, 31, 32, 33, 34], [40]]);
    for (const [seat, card] of [[0, 36], [1, 37], [2, 90]]) s = act(s, seat, { type: 'play', card });
    s = settle(s);
    // 36 would be the sixth card after 34: P0 takes 30..34 (30 has 3, 33 has 5, the others 1 each).
    expect(s.rows[2]).toEqual([36, 37]);
    expect(s.taken[0]).toEqual([30, 31, 32, 33, 34]);
    expect(s.roundPts[0]).toBe(3 + 1 + 1 + 5 + 1);
    expect(s.scores[0]).toBe(11);
    expect(s.placed[0]).toMatchObject({ seat: 0, card: 36, row: 2, took: [30, 31, 32, 33, 34], chose: false });
    expect(s.rows[3]).toEqual([40, 90]);
  });

  it('a card lower than every row waits for its player to choose a row, and the others wait', () => {
    let s = table([[5, 1], [25, 2], [26, 3]], [[10, 11], [20], [30, 55], [40]]);
    for (const [seat, card] of [[0, 5], [1, 25], [2, 26]]) s = act(s, seat, { type: 'play', card });
    s = settle(s);
    expect(s.phase).toBe('choose');
    expect(engine.pending(s)).toEqual([0]);
    expect(engine.view(s, 2).chooser).toBe(0);
    expect(engine.act(s, 1, { type: 'take', row: 1 }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.act(s, 0, { type: 'take', row: 4 }, ctx())).toMatchObject({ ok: false, error: 'bad-row' });
    expect(engine.act(s, 0, { type: 'take', row: -1 }, ctx())).toMatchObject({ ok: false, error: 'bad-row' });
    expect(engine.act(s, 0, { type: 'play', card: 1 }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    // The computer takes the cheapest row: [20] is 3 bullheads, [40] 3 too but [10, 11] is 8, [30, 55] 10. Equal: the shorter / first.
    expect(engine.bot(s, 0, ctx())).toEqual({ type: 'take', row: 1 });
    s = act(s, 0, { type: 'take', row: 2 });
    expect(s.rows[2]).toEqual([5]);
    expect(s.roundPts[0]).toBe(10);
    expect(s.placed[0]).toMatchObject({ chose: true, took: [30, 55], row: 2 });
    s = settle(s);
    // 25 and 26 then follow onto the row ending 20 (it is the closest below them).
    expect(s.rows[1]).toEqual([20, 25, 26]);
  });

  it('after a chosen row is taken, later cards still go to the closest end below them', () => {
    let s = table([[1, 7], [21, 8], [22, 9]], [[10], [20], [30], [40]]);
    for (const [seat, card] of [[0, 1], [1, 21], [2, 22]]) s = act(s, seat, { type: 'play', card });
    s = settle(s);
    s = act(s, 0, { type: 'take', row: 1 });
    s = settle(s);
    // Row 1 now ends 1; 21 and 22 go after 10, the highest end below them.
    expect(s.rows[1]).toEqual([1]);
    expect(s.rows[0]).toEqual([10, 21, 22]);
  });
});

describe('6 nimmt! rulebook example', () => {
  it('plays the example from the rulebook exactly as written', () => {
    // Rows end 12, 27, 48, 73; the 48 row is full. Players play 8, 29 and 50.
    let s = table([[8, 1], [29, 2], [50, 3]], [[10, 12], [27], [30, 33, 41, 45, 48], [73]]);
    for (const [seat, card] of [[0, 8], [1, 29], [2, 50]]) s = act(s, seat, { type: 'play', card });
    s = settle(s);
    expect(s.phase).toBe('choose');
    s = settle(act(s, 0, { type: 'take', row: 0 }));
    expect(s.roundPts).toEqual([4, 0, 12]);
    expect(s.rows).toEqual([[8], [27, 29], [50], [73]]);
  });
});

describe('6 nimmt! rounds and the end', () => {
  const lastTurn = (scores: number[], target = 66) =>
    table([[50], [60], [70]], [[10, 11, 12, 13, 14], [20], [30], [40]], { scores, target, turn: 9 });

  it('scores the round and waits for everyone to continue, then deals a new round', () => {
    let s = lastTurn([0, 0, 0]);
    for (const [seat, card] of [[0, 50], [1, 60], [2, 70]]) s = act(s, seat, { type: 'play', card });
    s = settle(s);
    expect(s.phase).toBe('roundEnd');
    expect(engine.result(s)).toBeNull();
    expect(engine.pending(s)).toEqual([0, 1, 2]);
    s = act(s, 1, { type: 'next' });
    expect(engine.pending(s)).toEqual([0, 2]);
    expect(engine.act(s, 1, { type: 'next' }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    s = act(act(s, 0, { type: 'next' }), 2, { type: 'next' });
    expect(s.round).toBe(2);
    expect(s.phase).toBe('pick');
    expect(s.hands.every((h) => h.length === 10)).toBe(true);
    expect(s.roundPts).toEqual([0, 0, 0]);
    expect(engine.check!(s)).toBeNull();
  });

  it('ends at the end of the round once someone reaches the target, fewest bullheads first', () => {
    // P0 plays 15: sixth card on the full row (10 has 3, 11 has 5, the rest 1 each: 11 bullheads) and passes 66.
    let s = table([[15], [60], [70]], [[10, 11, 12, 13, 14], [20], [30], [40]], { scores: [60, 20, 20], target: 66, turn: 9 });
    for (const [seat, card] of [[0, 15], [1, 60], [2, 70]]) s = act(s, seat, { type: 'play', card });
    s = settle(s);
    expect(s.phase).toBe('done');
    expect(engine.pending(s)).toEqual([]);
    const r = engine.result(s)!;
    expect(s.scores).toEqual([71, 20, 20]);
    expect(r.scoreLabel).toBe('score.bullheads');
    expect(r.standings).toEqual([
      { seat: 1, score: 20, rank: 1 },
      { seat: 2, score: 20, rank: 1 },
      { seat: 0, score: 71, rank: 3 },
    ]);
  });

  it('a host target of 33 ends sooner', () => {
    let s = lastTurn([30, 0, 0], 33);
    // Nobody takes this turn and 30 < 33: the game goes on.
    for (const [seat, card] of [[0, 50], [1, 60], [2, 70]]) s = act(s, seat, { type: 'play', card });
    expect(settle(s).phase).toBe('roundEnd');
    expect(settle({ ...s, scores: [33, 0, 0] }).phase).toBe('done');
  });
});

describe('6 nimmt! moves refused', () => {
  it('refuses a second pick, a card not in hand, junk and moves while cards are placed', () => {
    let s = start(3);
    const [a, b] = s.hands[0];
    s = act(s, 0, { type: 'play', card: a });
    expect(engine.act(s, 0, { type: 'play', card: b }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.act(s, 1, { type: 'play', card: a }, ctx())).toMatchObject({ ok: false, error: 'not-in-hand' });
    expect(engine.act(s, 1, { type: 'play', card: '3' }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, 1, null, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, 1, { type: 'take', row: 0 }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, 1, { type: 'next' }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    s = act(act(s, 1, { type: 'play', card: s.hands[1][0] }), 2, { type: 'play', card: s.hands[2][0] });
    expect(engine.act(s, 0, { type: 'play', card: b }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
  });

  it('never changes the state it was given', () => {
    const s = start(4);
    const before = JSON.stringify(s);
    act(s, 0, { type: 'play', card: s.hands[0][3] });
    engine.act(s, 0, { type: 'play', card: 999 }, ctx());
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('6 nimmt! privacy', () => {
  it('hides other hands, picks until the reveal, and the undealt cards', () => {
    let s = start(4);
    const secret = s.hands[0][4];
    s = act(s, 0, { type: 'play', card: secret });
    for (const seat of [1, 2, 3, -1]) {
      const v = engine.view(s, seat);
      const json = JSON.stringify(v);
      expect(json).not.toContain(JSON.stringify(s.hands[0]));
      expect(v.myPick).toBeNull();
      expect(v.picked).toEqual([true, false, false, false]);
      expect(v.queue).toEqual([]);
      expect(json).not.toContain('rest');
      for (const c of s.hands[0]) expect(v.hand).not.toContain(c);
    }
    expect(engine.view(s, 0).myPick).toBe(secret);
    expect(engine.view(s, 1).hand).toEqual(s.hands[1]);
    expect(engine.view(s, -1).hand).toEqual([]);
  });

  it('shows the revealed cards to everyone once all have chosen', () => {
    let s = start(3);
    const cards = s.hands.map((h) => h[0]);
    cards.forEach((card, seat) => (s = act(s, seat, { type: 'play', card })));
    const v = engine.view(s, -1);
    expect(v.queue.map((q) => q.card)).toEqual([...cards].sort((x, y) => x - y));
  });
});

describe('6 nimmt! computer player', () => {
  it('avoids the sixth card when a safe card exists', () => {
    const s = table([[35, 70], [1, 2], [3, 4]], [[10], [20], [30, 31, 32, 33, 34], [60, 61, 62]]);
    expect(engine.bot(s, 0, ctx())).toEqual({ type: 'play', card: 70 });
  });

  it('presses next round', () => {
    const s = table([[], [], []], [[10], [20], [30], [40]], { phase: 'roundEnd', turn: 9 });
    expect(engine.bot(s, 2, ctx())).toEqual({ type: 'next' });
  });
});

describe('6 nimmt! options', () => {
  it('sanitizes host options', () => {
    const d = engine.options.defaults;
    expect(d).toEqual({ target: 66, tactical: false });
    expect(engine.options.sanitize({ target: 100 }, d, 5)).toEqual({ target: 100, tactical: false });
    expect(engine.options.sanitize({ target: 65, tactical: 'yes' }, d, 5)).toEqual(d);
    expect(engine.options.sanitize({ tactical: true }, { target: 33, tactical: false }, 5)).toEqual({ target: 33, tactical: true });
    expect(engine.options.sanitize(null, d, 5)).toEqual(d);
    expect(engine.options.sanitize('x', d, 5)).toEqual(d);
  });
});
