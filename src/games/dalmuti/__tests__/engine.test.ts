import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { DECK, JESTER, legalPlays, setRank, type State } from '../engine.ts';

const J = JESTER;
const ctx = (seed = 't') => ({ random: seeded(seed), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 5, opts: Partial<{ hands: number; firstTax: boolean }> = {}, seed = 't'): State =>
  engine.setup(players(n), { hands: 5, firstTax: true, ...opts }, ctx(seed));
const act = (s: State, seat: number, action: unknown) => {
  const out = engine.act(s, seat, action, ctx());
  if (!out.ok) throw new Error(out.error);
  return out.state;
};
const refuse = (s: State, seat: number, action: unknown) => {
  const out = engine.act(s, seat, action, ctx());
  return out.ok ? 'accepted' : out.error;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** A play-phase state with chosen hands (the remaining cards are on the pile so `check` holds). Order = seats 0..n-1. */
function table(hands: number[][], extra: Partial<State> = {}): State {
  const n = hands.length;
  const pile = [...DECK];
  for (const c of hands.flat()) pile.splice(pile.indexOf(c), 1);
  const s: State = {
    ...start(n),
    order: Array.from({ length: n }, (_, i) => i),
    cards: hands.map((h) => [...h].sort((a, b) => a - b)),
    pile,
    phase: 'play',
    ready: Array(n).fill(true),
    taxes: [],
    turn: 0,
    table: null,
    passes: 0,
    trick: [],
    out: [],
    ...extra,
  };
  expect(engine.check!(s)).toBeNull();
  return s;
}
/** Everyone confirms the court step without a revolution. */
const confirmAll = (s: State) => s.ready.reduce((st, _, i) => (st.phase === 'court' && !st.ready[i] ? act(st, i, { type: 'ready' }) : st), s);

describe('the deck and the deal', () => {
  it('has 80 cards: r copies of each rank 1 to 12 and two Jesters', () => {
    expect(DECK).toHaveLength(80);
    for (let r = 1; r <= 12; r++) expect(DECK.filter((c) => c === r)).toHaveLength(r);
    expect(DECK.filter((c) => c === J)).toHaveLength(2);
  });

  it.each([
    [4, [20, 20, 20, 20]],
    [5, [16, 16, 16, 16, 16]],
    [6, [14, 14, 13, 13, 13, 13]],
    [7, [12, 12, 12, 11, 11, 11, 11]],
    [8, [10, 10, 10, 10, 10, 10, 10, 10]],
  ])('deals all 80 cards to %i players, extra cards to the top ranks', (n, sizes) => {
    const s = start(n);
    expect(s.order.map((p) => s.cards[p].length)).toEqual(sizes);
    expect(sum(s.cards.map((c) => c.length))).toBe(80);
    expect(engine.check!(s)).toBeNull();
    expect(s.phase).toBe('court');
    expect(engine.pending(s)).toEqual(Array.from({ length: n }, (_, i) => i));
  });

  it('seats by a draw: lower card is a higher rank, a tie is redrawn', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const s = start(8, {}, seed);
      // Compare draw by draw: the first differing card decides, lower first.
      for (let k = 1; k < 8; k++) {
        const a = s.draw[s.order[k - 1]];
        const b = s.draw[s.order[k]];
        const i = a.findIndex((x, j) => x !== b[j]);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(a[i]).toBeLessThan(b[i]);
      }
    }
  });
});

describe('court, revolution and taxes', () => {
  it('collects taxes: the Greater Peon gives the two best, the Lesser Peon the best; never a Jester', () => {
    let s = start(5);
    const [gd, ld, , lp, gp] = s.order;
    const gpHand = s.cards[gp];
    const lpHand = s.cards[lp];
    s = confirmAll(s);
    expect(s.phase).toBe('tax');
    expect(s.taxes[0]).toMatchObject({ from: gp, to: gd, count: 2, gave: gpHand.slice(0, 2), back: null });
    expect(s.taxes[1]).toMatchObject({ from: lp, to: ld, count: 1, gave: lpHand.slice(0, 1), back: null });
    expect(s.cards[gp]).toHaveLength(14);
    expect(s.cards[gd]).toHaveLength(18);
    expect(engine.pending(s).sort()).toEqual([gd, ld].sort());
    expect(engine.check!(s)).toBeNull();
  });

  it('a Peon holding Jesters still gives plain cards', () => {
    let s = table([[1, 2, 2], [3, 3, 3], [4, 4, 4], [5, J], [J, 6, 6]]);
    s = { ...s, phase: 'court', ready: Array(5).fill(false), handNo: 2 };
    s = confirmAll(s);
    expect(s.taxes[0].gave).toEqual([6, 6]);
    expect(s.taxes[1].gave).toEqual([5]);
    expect(s.cards[4]).toEqual([J]);
  });

  it('the Dalmutis give back any cards of their choice, then the Greater Dalmuti leads', () => {
    let s = confirmAll(start(5));
    const [gd, ld, , lp, gp] = s.order;
    expect(refuse(s, gd, { type: 'return', cards: [s.cards[gd][0]] })).toBe('wrong-count');
    expect(refuse(s, gd, { type: 'return', cards: [99, 1] })).toBe('bad-action');
    const missing = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, J].find((c) => !s.cards[ld].includes(c));
    if (missing) expect(refuse(s, ld, { type: 'return', cards: [missing] })).toBe('not-in-hand');
    expect(refuse(s, lp, { type: 'return', cards: [s.cards[lp][0]] })).toBe('not-now');
    expect(refuse(s, gd, { type: 'play', cards: [s.cards[gd][0]] })).toBe('bad-action');
    // The Greater Dalmuti may give back the very cards received.
    const back = s.taxes[0].gave;
    s = act(s, gd, { type: 'return', cards: back });
    expect(s.phase).toBe('tax');
    expect(engine.pending(s)).toEqual([ld]);
    const worst = s.cards[ld].at(-1)!;
    s = act(s, ld, { type: 'return', cards: [worst] });
    expect(s.phase).toBe('play');
    expect(s.turn).toBe(gd);
    expect(s.cards[gp]).toHaveLength(16);
    expect(s.cards[gd]).toHaveLength(16);
    expect(s.cards[lp]).toContain(worst);
    expect(engine.check!(s)).toBeNull();
  });

  it('the first hand is not taxed when the host turns first-hand taxes off', () => {
    const s = confirmAll(start(5, { firstTax: false }));
    expect(s.phase).toBe('play');
    expect(s.taxes).toEqual([]);
  });

  it('a revolution needs both Jesters and cancels taxes', () => {
    let s = table([[1, 2, 2], [3, 3, 3], [J, J, 4], [5, 5], [6, 6]]);
    s = { ...s, phase: 'court', ready: Array(5).fill(false), handNo: 2 };
    expect(refuse(s, 0, { type: 'ready', revolution: true })).toBe('no-revolution');
    expect(refuse(s, 0, { type: 'ready', revolution: 'yes' })).toBe('bad-action');
    expect(engine.view(s, 2).canRevolt).toBe(true);
    expect(engine.view(s, 0).canRevolt).toBe(false);
    s = act(s, 2, { type: 'ready', revolution: true });
    expect(s.revolt).toEqual({ seat: 2, greater: false });
    expect(engine.view(s, 0).revolt).toEqual({ seat: 2, greater: false });
    expect(refuse(s, 2, { type: 'ready' })).toBe('not-now');
    s = confirmAll(s);
    expect(s.phase).toBe('play');
    expect(s.taxes).toEqual([]);
    expect(s.order).toEqual([0, 1, 2, 3, 4]);
  });

  it('a greater revolution by the Greater Peon reverses every rank and cancels taxes', () => {
    let s = table([[1, 2, 2], [3, 3, 3], [4, 4], [5, 5], [J, J, 6]]);
    s = { ...s, phase: 'court', ready: Array(5).fill(false), handNo: 2 };
    s = act(s, 4, { type: 'ready', revolution: true });
    expect(s.revolt).toEqual({ seat: 4, greater: true });
    s = confirmAll(s);
    expect(s.order).toEqual([4, 3, 2, 1, 0]);
    expect(s.taxes).toEqual([]);
    expect(s.phase).toBe('play');
    expect(s.turn).toBe(4);
  });

  it('declaring is optional: the holder may just confirm and pay taxes', () => {
    let s = table([[1, 2, 2], [3, 3, 3], [4, 4], [5, 5], [J, J, 6]]);
    s = { ...s, phase: 'court', ready: Array(5).fill(false), handNo: 2 };
    s = confirmAll(s);
    expect(s.phase).toBe('tax');
    expect(s.taxes[0].gave).toEqual([6, J]);
  });
});

describe('sets and legal plays', () => {
  it('works out the rank of a set', () => {
    expect(setRank([5, 5, 5])).toBe(5);
    expect(setRank([5, J])).toBe(5);
    expect(setRank([J])).toBe(13);
    expect(setRank([J, J])).toBe(13);
    expect(setRank([5, 6])).toBeNull();
    expect(setRank([])).toBeNull();
  });

  it('lists exactly the legal plays', () => {
    // Leading: any rank, any number of its copies, with any number of Jesters added, or Jesters alone.
    const lead = legalPlays([4, 4, 7, J], null).map((p) => p.join(','));
    expect(lead.sort()).toEqual(['4', '4,13', '4,4', '4,4,13', '7', '7,13', '13'].sort());
    // Following a pair of 6: pairs of a lower rank only.
    const follow = legalPlays([4, 4, 5, 7, 7, J], { by: 1, cards: [6, 6], rank: 6, count: 2 }).map((p) => p.join(','));
    expect(follow.sort()).toEqual(['4,4', '4,13', '5,13'].sort());
    // A Jester alone is 13 and never beats anything.
    expect(legalPlays([J, J], { by: 1, cards: [12], rank: 12, count: 1 })).toEqual([]);
  });

  it('the leader must play a set; Jesters fill in; mixed ranks refused', () => {
    const s = table([[3, 5, 5, J], [6, 6, 6], [7, 7, 7], [8, 8, 8]]);
    expect(refuse(s, 0, { type: 'pass' })).toBe('must-lead');
    expect(refuse(s, 0, { type: 'play', cards: [3, 5] })).toBe('mixed-ranks');
    expect(refuse(s, 0, { type: 'play', cards: [5, 5, 5] })).toBe('not-in-hand');
    expect(refuse(s, 0, { type: 'play', cards: [] })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'play', cards: [0] })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'play', cards: [2.5] })).toBe('bad-action');
    expect(refuse(s, 1, { type: 'play', cards: [6] })).toBe('not-now');
    const t = act(s, 0, { type: 'play', cards: [J, 5, 5] });
    expect(t.table).toEqual({ by: 0, cards: [5, 5, J], rank: 5, count: 3 });
    expect(t.turn).toBe(1);
  });

  it('a follower must match the count with a strictly better rank', () => {
    let s = table([[9, 9, 2], [9, 9, 8, 8, 4], [7, 7, 7], [6, 6, 3]]);
    s = act(s, 0, { type: 'play', cards: [9, 9] });
    expect(refuse(s, 1, { type: 'play', cards: [9, 9] })).toBe('not-lower');
    expect(refuse(s, 1, { type: 'play', cards: [4] })).toBe('wrong-count');
    expect(refuse(s, 1, { type: 'play', cards: [8, 8, 9] })).toBe('mixed-ranks');
    s = act(s, 1, { type: 'play', cards: [8, 8] });
    expect(refuse(s, 2, { type: 'play', cards: [7, 7, 7] })).toBe('wrong-count');
    s = act(s, 2, { type: 'play', cards: [7, 7] });
    expect(s.table?.rank).toBe(7);
  });

  it('a player who passed may play later in the same trick', () => {
    let s = table([[12, 1], [11, 10, 5], [9, 9, 9], [8, 8, 8]]);
    s = act(s, 0, { type: 'play', cards: [12] });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'play', cards: [9] });
    s = act(s, 3, { type: 'play', cards: [8] });
    s = act(s, 0, { type: 'pass' });
    expect(s.turn).toBe(1);
    s = act(s, 1, { type: 'play', cards: [5] });
    expect(s.table).toMatchObject({ by: 1, rank: 5 });
  });

  it('the trick ends when everyone else has passed in a row; the last player leads', () => {
    let s = table([[12, 1], [11, 10], [9, 9], [8, 8]]);
    s = act(s, 0, { type: 'play', cards: [12] });
    s = act(s, 1, { type: 'play', cards: [11] });
    s = act(s, 2, { type: 'pass' });
    s = act(s, 3, { type: 'pass' });
    expect(s.phase).toBe('play');
    s = act(s, 0, { type: 'pass' });
    expect(s.phase).toBe('trickEnd');
    expect(engine.pending(s)).toEqual([]);
    expect(engine.autoStep!.delay(s)).toBe(1200);
    s = engine.autoStep!.run(s, ctx());
    expect(s).toMatchObject({ phase: 'play', table: null, turn: 1, passes: 0, trick: [] });
  });

  it('a player who goes out is skipped; if nobody beats their last set, the next player with cards leads', () => {
    let s = table([[5], [11, 10], [9, 9], [8, 8]]);
    s = act(s, 0, { type: 'play', cards: [5] });
    expect(s.out).toEqual([0]);
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'pass' });
    expect(s.phase).toBe('play');
    s = act(s, 3, { type: 'pass' });
    expect(s.phase).toBe('trickEnd');
    s = engine.autoStep!.run(s, ctx());
    expect(s.turn).toBe(1);
    // Seat 0 is out: after seat 3 the turn goes to seat 1.
    s = act(s, 1, { type: 'play', cards: [11] });
    s = act(s, 2, { type: 'play', cards: [9] });
    s = act(s, 3, { type: 'play', cards: [8] });
    expect(s.turn).toBe(1);
  });

  it('when one player is left the hand ends; points by finish; the next hand is seated by finish', () => {
    let s = table([[5], [11, 10], [4], [8, 8]], { handNo: 1, hands: 2 });
    s = act(s, 0, { type: 'play', cards: [5] }); // out first
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'play', cards: [4] }); // out second
    s = act(s, 3, { type: 'pass' });
    s = act(s, 1, { type: 'pass' });
    expect(s.phase).toBe('trickEnd');
    s = engine.autoStep!.run(s, ctx());
    expect(s.turn).toBe(3); // seat 2 went out on the last play; seat 3 is next with cards
    s = act(s, 3, { type: 'play', cards: [8, 8] }); // out third, seat 1 is left
    expect(s.phase).toBe('handEnd');
    expect(s.out).toEqual([0, 2, 3, 1]);
    expect(s.scores).toEqual([3, 0, 2, 1]);
    expect(engine.check!(s)).toBeNull();
    expect(engine.autoStep!.delay(s)).toBe(2000);
    s = engine.autoStep!.run(s, ctx());
    expect(s).toMatchObject({ phase: 'court', handNo: 2, order: [0, 2, 3, 1], turn: 0, last: { order: [0, 2, 3, 1], points: [3, 0, 2, 1] } });
    expect(engine.check!(s)).toBeNull();
  });

  it('ends after the last hand; most points wins, ties go to the better finish in the last hand', () => {
    let s = table([[5], [11, 10], [4], [8, 8]], { handNo: 2, hands: 2, scores: [0, 4, 2, 0] });
    // Hand 1 gave 6 points; make it add up.
    expect(engine.check!(s)).toBeNull();
    s = act(s, 0, { type: 'play', cards: [5] });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'play', cards: [4] });
    s = act(s, 3, { type: 'pass' });
    s = act(s, 1, { type: 'pass' });
    s = engine.autoStep!.run(s, ctx());
    s = act(s, 3, { type: 'play', cards: [8, 8] });
    s = engine.autoStep!.run(s, ctx());
    expect(s.phase).toBe('done');
    expect(engine.pending(s)).toEqual([]);
    expect(s.scores).toEqual([3, 4, 4, 1]);
    const r = engine.result(s)!;
    // Seats 1 and 2 tie on 4; seat 2 finished second in the last hand, seat 1 last.
    expect(r.standings).toEqual([
      { seat: 2, rank: 1, score: 4 },
      { seat: 1, rank: 2, score: 4 },
      { seat: 0, rank: 3, score: 3 },
      { seat: 3, rank: 4, score: 1 },
    ]);
    expect(r.scoreLabel).toBe('score.points');
  });

  it('result is null while the game runs', () => {
    expect(engine.result(start(4))).toBeNull();
  });
});

describe('privacy', () => {
  it('a view holds only its own cards', () => {
    const s = start(5);
    for (let seat = 0; seat < 5; seat++) {
      const v = engine.view(s, seat);
      expect(v.hand).toEqual(s.cards[seat]);
      expect(v.counts).toEqual(s.cards.map((c) => c.length));
      const text = JSON.stringify(v);
      for (let other = 0; other < 5; other++) if (other !== seat) expect(text).not.toContain(JSON.stringify(s.cards[other]));
      expect(text).not.toContain('"cards"');
    }
    expect(engine.view(s, -1).hand).toEqual([]);
    expect(engine.view(s, -1).canRevolt).toBe(false);
  });

  it('tax cards are known only to the two players in each exchange', () => {
    let s = confirmAll(start(5));
    const [gd, ld, mid, lp, gp] = s.order;
    s = act(s, gd, { type: 'return', cards: [s.cards[gd].at(-1)!, s.cards[gd].at(-2)!] });
    for (const seat of [gd, gp]) expect(engine.view(s, seat).taxes[0]).toMatchObject({ gave: s.taxes[0].gave, back: s.taxes[0].back, done: true });
    for (const seat of [ld, mid, lp, -1]) expect(engine.view(s, seat).taxes[0]).toMatchObject({ gave: null, back: null, done: true, count: 2 });
    expect(engine.view(s, mid).taxes[1]).toMatchObject({ gave: null, back: null, done: false });
    expect(engine.view(s, lp).taxes[1].gave).toEqual(s.taxes[1].gave);
  });

  it('who holds both Jesters stays hidden until they declare', () => {
    const s = { ...table([[1, 2, 2], [3, 3, 3], [J, J, 4], [5, 5], [6, 6]]), phase: 'court' as const, ready: Array(5).fill(false), handNo: 2 };
    expect(engine.pending(s)).toEqual([0, 1, 2, 3, 4]);
    for (const seat of [0, 1, 3, 4, -1]) expect(JSON.stringify(engine.view(s, seat))).not.toContain('"canRevolt":true');
  });
});

describe('computer player and options', () => {
  it('declares a revolution from the bottom half, not from the top', () => {
    const base = { ...table([[J, J, 1], [3, 3, 3], [4, 4], [5, 5], [6, 6]]), phase: 'court' as const, ready: Array(5).fill(false), handNo: 2 };
    expect(engine.bot(base, 0, ctx())).toEqual({ type: 'ready', revolution: false });
    const low = { ...base, cards: [[1, 6], [3, 3, 3], [4, 4], [5, 5], [6, J, J]] };
    expect(engine.bot(low, 4, ctx())).toEqual({ type: 'ready', revolution: true });
  });

  it('gives back its worst plain cards, keeping Jesters', () => {
    let s = table([[1, 2, 12, J], [3, 3, 3], [4, 4, 4], [5, 5], [6, 6, 6]]);
    s = { ...s, phase: 'court', ready: Array(5).fill(false), handNo: 2 };
    s = confirmAll(s);
    expect(engine.bot(s, 0, ctx())).toEqual({ type: 'return', cards: [12, 6] });
  });

  it('goes out when it can, leads its worst rank, and passes when nothing fits', () => {
    expect(engine.bot(table([[7, J], [3], [4], [5]]), 0, ctx())).toEqual({ type: 'play', cards: [7, J] });
    expect(engine.bot(table([[2, 9, 9, 11, 11, 11, J], [3], [4], [5]]), 0, ctx())).toEqual({ type: 'play', cards: [11, 11, 11] });
    const s = table([[12, 12, 12], [11, 11, 4, 4, 6], [3], [5]], { table: { by: 0, cards: [12, 12], rank: 12, count: 2 }, turn: 1 });
    expect(engine.bot(s, 1, ctx())).toEqual({ type: 'play', cards: [11, 11] });
  });

  it('sanitizes host options', () => {
    const d = engine.options.defaults;
    expect(d).toEqual({ hands: 5, firstTax: true });
    expect(engine.options.sanitize({ hands: 8, firstTax: false }, d, 5)).toEqual({ hands: 8, firstTax: false });
    expect(engine.options.sanitize({ hands: 99, firstTax: 'no' }, d, 5)).toEqual(d);
    expect(engine.options.sanitize(null, { hands: 3, firstTax: false }, 5)).toEqual({ hands: 3, firstTax: false });
  });
});
