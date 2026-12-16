import { describe, expect, it } from 'vitest';
import { rankByScore } from '../../../core/engine.ts';
import { seeded } from '../../../core/random.ts';
import engine, { type State, cardPoints, runs, startChips, total } from '../engine.ts';

const ctx = (seed = 't') => ({ random: seeded(seed), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 3, openChips = false, seed = 't'): State => engine.setup(players(n), { openChips }, ctx(seed));
const act = (s: State, seat: number, type: 'pass' | 'take') => {
  const out = engine.act(s, seat, { type }, ctx());
  if (!out.ok) throw new Error(out.error);
  return out.state;
};
/** Take, then let the next card turn up. */
const take = (s: State, seat: number) => {
  const next = act(s, seat, 'take');
  return next.phase === 'flip' ? engine.autoStep!.run(next, ctx()) : next;
};

describe('No Thanks! setup', () => {
  it('uses cards 3 to 35, puts 9 away and offers one', () => {
    const s = start(5);
    expect(s.removed).toHaveLength(9);
    expect(s.deck).toHaveLength(23);
    expect(s.card).not.toBeNull();
    const all = [...s.deck, ...s.removed, s.card!].sort((a, b) => a - b);
    expect(all).toEqual(Array.from({ length: 33 }, (_, i) => i + 3));
    expect(engine.check!(s)).toBeNull();
  });

  it.each([
    [3, 11],
    [4, 11],
    [5, 11],
    [6, 9],
    [7, 7],
  ])('%i players start with %i chips each', (n, chips) => {
    const s = start(n);
    expect(startChips(n)).toBe(chips);
    expect(s.chips).toEqual(Array(n).fill(chips));
    expect(s.pot).toBe(0);
    expect(engine.pending(s)).toEqual([s.turn]);
  });

  it('deals differently with another seed and picks a first player at random', () => {
    const firsts = new Set(Array.from({ length: 40 }, (_, i) => start(5, false, `s${i}`).turn));
    expect(firsts.size).toBeGreaterThan(2);
    expect(start(5, false, 'a').deck).not.toEqual(start(5, false, 'b').deck);
  });
});

describe('No Thanks! scoring', () => {
  it('finds runs and counts only their lowest card', () => {
    expect(runs([30, 27, 29, 28, 33])).toEqual([[27, 28, 29, 30], [33]]);
    expect(cardPoints([27, 28, 29, 30])).toBe(27);
    expect(cardPoints([3, 5, 7])).toBe(15);
    expect(cardPoints([])).toBe(0);
    expect(cardPoints([10, 11, 13, 14, 15, 35])).toBe(10 + 13 + 35);
  });

  it('counts cards as minus and chips as plus (the Korean edition), so a total is usually below zero', () => {
    expect(total([27, 28, 29, 30], 8)).toBe(-19);
    expect(total([], 11)).toBe(11);
    expect(total([35], 0)).toBe(-35);
  });
});

describe('No Thanks! turns', () => {
  it('a pass pays one chip onto the card and moves the turn on', () => {
    let s = start(3);
    const first = s.turn;
    s = act(s, first, 'pass');
    expect(s.pot).toBe(1);
    expect(s.chips[first]).toBe(10);
    expect(s.turn).toBe((first + 1) % 3);
    expect(s.last).toMatchObject({ seat: first, kind: 'pass', pot: 1 });
  });

  it('a take collects the card and the chips; the same player decides on the next card', () => {
    let s = start(4);
    const a = s.turn;
    const b = (a + 1) % 4;
    const card = s.card!;
    s = act(act(s, a, 'pass'), b, 'pass');
    s = act(s, (a + 2) % 4, 'take');
    expect(s.phase).toBe('flip');
    expect(s.card).toBeNull();
    expect(engine.pending(s)).toEqual([]);
    expect(engine.autoStep!.delay(s)).toBe(900);
    expect(s.cards[(a + 2) % 4]).toEqual([card]);
    expect(s.chips[(a + 2) % 4]).toBe(13);
    expect(s.last).toMatchObject({ kind: 'take', card, pot: 2 });
    const top = s.deck[0];
    s = engine.autoStep!.run(s, ctx());
    expect(s.card).toBe(top);
    expect(s.turn).toBe((a + 2) % 4);
    expect(engine.pending(s)).toEqual([(a + 2) % 4]);
  });

  it('a player with no chips must take', () => {
    let s = start(3);
    s = { ...s, chips: s.chips.map((c, i) => (i === s.turn ? 0 : c)), pot: 0 };
    // Keep the chip total right for check(): the chips went onto a card earlier.
    expect(engine.act(s, s.turn, { type: 'pass' }, ctx())).toMatchObject({ ok: false, error: 'no-chips' });
    expect(engine.legalActions!(s, s.turn)).toEqual([{ type: 'take' }]);
    expect(engine.bot(s, s.turn, ctx())).toEqual({ type: 'take' });
  });

  it('refuses out-of-turn moves, junk, and moves during the flip', () => {
    let s = start(3);
    const other = (s.turn + 1) % 3;
    expect(engine.act(s, other, { type: 'take' }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.act(s, s.turn, { type: 'steal' }, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, s.turn, null, ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    expect(engine.act(s, s.turn, 'take', ctx())).toMatchObject({ ok: false, error: 'bad-action' });
    s = act(s, s.turn, 'take');
    expect(engine.act(s, s.turn, { type: 'take' }, ctx())).toMatchObject({ ok: false, error: 'not-now' });
    expect(engine.legalActions!(s, s.turn)).toEqual([]);
  });

  it('ends when the last card is taken, with no flip', () => {
    let s = start(3);
    let guard = 0;
    while (s.phase !== 'done' && guard++ < 100) s = take(s, s.turn);
    expect(s.phase).toBe('done');
    expect(s.deck).toEqual([]);
    expect(s.cards.flat()).toHaveLength(24);
    expect(engine.pending(s)).toEqual([]);
    expect(engine.autoStep!.delay(s)).toBeNull();
    expect(engine.check!(s)).toBeNull();
  });
});

describe('No Thanks! result', () => {
  const finished = (cards: number[][], chips: number[]): State => ({ ...start(cards.length), deck: [], card: null, pot: 0, phase: 'done', cards, chips });

  it('ranks the highest total first: chips plus, cards minus', () => {
    const s = finished([[27, 28, 29, 30], [3, 5], [35]], [8, 2, 20]);
    // totals: 8-27=-19, 2-8=-6, 20-35=-15
    const r = engine.result(s)!;
    expect(r.standings.map((x) => [x.seat, x.score, x.rank, x.note])).toEqual([
      [1, -6, 1, '8/2'],
      [2, -15, 2, '35/20'],
      [0, -19, 3, '27/8'],
    ]);
    expect(r.scoreLabel).toBe('score.nothanks');
  });

  it('picks the same winners and places as the old rule (card points minus chips, lowest wins)', () => {
    const random = seeded('ranks');
    for (let n = 0; n < 300; n++) {
      const seats = 3 + Math.floor(random() * 5);
      const cards = Array.from({ length: seats }, () => [...new Set(Array.from({ length: Math.floor(random() * 7) }, () => 3 + Math.floor(random() * 33)))].sort((a, b) => a - b));
      const chips = Array.from({ length: seats }, () => Math.floor(random() * 25));
      const old = rankByScore(
        cards.map((h, i) => cardPoints(h) - chips[i]),
        true,
      );
      const now = engine.result(finished(cards, chips))!.standings;
      expect(now.map((x) => [x.seat, x.rank])).toEqual(old.map((x) => [x.seat, x.rank]));
      expect(now.map((x) => x.score)).toEqual(old.map((x) => 0 - x.score! || 0));
    }
  });

  it('a room saved before the sign change (state only, no totals in it) loads with minus totals and the same winner', () => {
    // A finished game exactly as the old server wrote it to disk: cards and chips, no scores.
    const saved = JSON.parse(JSON.stringify(finished([[20, 21, 35], [4, 16], [7, 34]], [5, 3, 8]))) as State;
    const r = engine.result(saved)!;
    expect(r.standings.map((x) => [x.seat, x.score, x.rank])).toEqual([
      [1, -17, 1],
      [2, -33, 2],
      [0, -50, 3],
    ]);
    expect(engine.view(saved, 0).scores).toEqual([-50, -17, -33]);
  });

  it('equal totals share the place', () => {
    const r = engine.result(finished([[10], [12], [20]], [0, 2, 0]))!;
    expect(
      r.standings
        .filter((x) => x.rank === 1)
        .map((x) => x.seat)
        .sort(),
    ).toEqual([0, 1]);
    expect(r.standings.find((x) => x.seat === 2)!.rank).toBe(3);
  });

  it('has no result while play goes on', () => {
    expect(engine.result(start(3))).toBeNull();
  });
});

describe('No Thanks! privacy', () => {
  it('hides other chip counts, the deck and the put-away cards', () => {
    let s = start(5);
    s = act(s, s.turn, 'take');
    s = engine.autoStep!.run(s, ctx());
    // Give each seat a distinctive chip count so a leak would show.
    s = { ...s, chips: [3, 17, 9, 14, 12] };
    for (let seat = -1; seat < 5; seat++) {
      const v = engine.view(s, seat);
      const json = JSON.stringify(v);
      expect(v.chips).toBeNull();
      expect(v.removed).toBeNull();
      expect(v.scores).toBeNull();
      expect(v.myChips).toBe(seat >= 0 ? s.chips[seat] : null);
      expect(v.deckLeft).toBe(s.deck.length);
      expect(json).not.toContain(JSON.stringify(s.removed));
      expect(json).not.toContain(JSON.stringify(s.deck));
      expect(json).not.toContain(JSON.stringify(s.chips));
      expect(json).not.toContain('"deck"');
      for (const c of s.removed) expect([...v.cards.flat(), v.card]).not.toContain(c);
    }
  });

  it('shows chip counts to everyone with the open variant, and everything at the end', () => {
    const s = start(4, true);
    expect(engine.view(s, 1).chips).toEqual([11, 11, 11, 11]);
    let e = start(3);
    let guard = 0;
    while (e.phase !== 'done' && guard++ < 100) e = take(e, e.turn);
    const v = engine.view(e, -1);
    expect(v.chips).toEqual(e.chips);
    expect(v.removed).toHaveLength(9);
    expect(v.scores).toEqual(e.cards.map((h, i) => total(h, e.chips[i])));
  });
});

describe('No Thanks! computer player', () => {
  it('passes on a big empty card with plenty of chips and takes a card that pays for itself', () => {
    const s = start(3);
    const seat = s.turn;
    expect(engine.bot({ ...s, card: 34, pot: 0 }, seat, ctx())).toEqual({ type: 'pass' });
    expect(engine.bot({ ...s, card: 6, pot: 4 }, seat, ctx())).toEqual({ type: 'take' });
  });

  it('takes a card next to its own run once it has gone round, or when a rival could use it', () => {
    const s = start(3);
    const seat = s.turn;
    const cards = s.cards.map((h, i) => (i === seat ? [20] : h));
    expect(engine.bot({ ...s, cards, card: 21, pot: 0, passes: 0 }, seat, ctx())).toEqual({ type: 'pass' });
    expect(engine.bot({ ...s, cards, card: 21, pot: 3, passes: 3 }, seat, ctx())).toEqual({ type: 'take' });
    const rival = cards.map((h, i) => (i === (seat + 1) % 3 ? [22] : h));
    expect(engine.bot({ ...s, cards: rival, card: 21, pot: 0, passes: 0 }, seat, ctx())).toEqual({ type: 'take' });
  });
});

describe('No Thanks! options', () => {
  it('sanitizes host options', () => {
    expect(engine.options.sanitize({ openChips: true }, { openChips: false }, 5)).toEqual({ openChips: true });
    expect(engine.options.sanitize({ openChips: 'yes' }, { openChips: false }, 5)).toEqual({ openChips: false });
    expect(engine.options.sanitize(null, { openChips: true }, 5)).toEqual({ openChips: true });
  });
});
