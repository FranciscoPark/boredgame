import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type Disc, type State, handOf, owned } from '../engine.ts';

const ctx = (seed = 't') => ({ random: seeded(seed), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 3, wins = 2): State => ({ ...engine.setup(players(n), { wins }, ctx()), starter: 0, turn: 0 });
const act = (s: State, seat: number, a: Action) => {
  const out = engine.act(s, seat, a, ctx());
  if (!out.ok) throw new Error(`${seat} ${JSON.stringify(a)}: ${out.error}`);
  return out.state;
};
const refuse = (s: State, seat: number, a: unknown) => {
  const out = engine.act(s, seat, a, ctx());
  return out.ok ? 'accepted' : out.error;
};
/** Run auto steps until the game waits for someone or ends. */
const settle = (s: State, seed = 's') => {
  const c = ctx(seed);
  while (engine.autoStep!.delay(s) !== null) s = engine.autoStep!.run(s, c);
  return s;
};
/** Everyone opens with the given disc (by seat), in seat order. */
const open = (s: State, discs: Disc[]) => discs.reduce((t, d, i) => (owned(t, i) ? act(t, i, { type: 'place', disc: d }) : t), s);

describe('skull: setup', () => {
  it('gives everyone three flowers and a skull, and waits for every opening disc at once', () => {
    for (const n of [3, 6]) {
      const s = engine.setup(players(n), { wins: 2 }, ctx());
      expect(s.roses).toEqual(Array(n).fill(3));
      expect(s.skull).toEqual(Array(n).fill(true));
      expect(s.stacks).toEqual(Array(n).fill([]));
      expect(s.phase).toBe('open');
      expect(engine.pending(s)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(s.starter).toBeGreaterThanOrEqual(0);
      expect(s.starter).toBeLessThan(n);
      expect(engine.result(s)).toBeNull();
    }
  });

  it('sanitizes host options', () => {
    expect(engine.options.sanitize({ wins: 3 }, { wins: 2 }, 4)).toEqual({ wins: 3 });
    expect(engine.options.sanitize({ wins: 1 }, { wins: 2 }, 4)).toEqual({ wins: 1 });
    expect(engine.options.sanitize({ wins: 9 }, { wins: 2 }, 4)).toEqual({ wins: 2 });
    expect(engine.options.sanitize({ wins: '2' }, { wins: 3 }, 4)).toEqual({ wins: 3 });
    expect(engine.options.sanitize(null, { wins: 2 }, 4)).toEqual({ wins: 2 });
  });
});

describe('skull: placing and bidding', () => {
  it('moves to turn order from the first player once everyone has opened', () => {
    let s = { ...start(4), starter: 2, turn: 2 };
    s = act(s, 0, { type: 'place', disc: 'rose' });
    expect(engine.pending(s)).toEqual([1, 2, 3]);
    expect(refuse(s, 0, { type: 'place', disc: 'rose' })).toBe('not-your-turn');
    s = act(act(act(s, 1, { type: 'place', disc: 'skull' }), 2, { type: 'place', disc: 'rose' }), 3, { type: 'place', disc: 'rose' });
    expect(s.phase).toBe('place');
    expect(engine.pending(s)).toEqual([2]);
    s = act(s, 2, { type: 'place', disc: 'rose' });
    expect(engine.pending(s)).toEqual([3]);
  });

  it('refuses a disc you do not have in hand, junk and bids out of range', () => {
    let s = open(start(3), ['skull', 'rose', 'rose']);
    expect(refuse(s, 0, { type: 'place', disc: 'skull' })).toBe('not-in-hand');
    expect(refuse(s, 0, { type: 'place', disc: 'gold' })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'bid', n: 0 })).toBe('bid-too-low');
    expect(refuse(s, 0, { type: 'bid', n: 4 })).toBe('bid-too-high');
    expect(refuse(s, 0, { type: 'bid', n: 1.5 })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'pass' })).toBe('not-now');
    expect(refuse(s, 0, { type: 'flip', seat: 1 })).toBe('not-now');
    expect(refuse(s, 0, null)).toBe('bad-action');
    expect(refuse(s, 0, { type: 'dance' })).toBe('bad-action');
    // Three flowers placed: no flower left.
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'place', disc: 'rose' });
    s = act(s, 2, { type: 'place', disc: 'rose' });
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'place', disc: 'rose' });
    s = act(s, 2, { type: 'place', disc: 'rose' });
    expect(s.stacks[1]).toEqual(['rose', 'rose', 'rose']);
    s = act(s, 0, { type: 'place', disc: 'rose' });
    expect(refuse(s, 1, { type: 'place', disc: 'rose' })).toBe('not-in-hand');
    expect(handOf(s, 1)).toEqual({ roses: 0, skull: true });
  });

  it('makes a player with an empty hand bid', () => {
    let s = open(start(3), ['skull', 'rose', 'rose']);
    s = { ...s, stacks: [['skull', 'rose', 'rose', 'rose'], ['rose'], ['rose']] };
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'place', disc: 'rose' })).toBe('not-in-hand');
    expect(engine.legalActions!(s, 0).every((a) => a.type === 'bid')).toBe(true);
    expect(engine.bot(s, 0, ctx()).type).toBe('bid');
  });

  it('raises in seat order, skips players who passed, and ends when all others pass', () => {
    let s = open(start(4), ['rose', 'rose', 'skull', 'rose']);
    s = act(s, 0, { type: 'bid', n: 1 });
    expect(s.phase).toBe('bid');
    expect(engine.pending(s)).toEqual([1]);
    expect(refuse(s, 1, { type: 'bid', n: 1 })).toBe('bid-too-low');
    expect(refuse(s, 1, { type: 'place', disc: 'rose' })).toBe('not-now');
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'bid', n: 2 });
    s = act(s, 3, { type: 'pass' });
    expect(engine.pending(s)).toEqual([0]);
    s = act(s, 0, { type: 'pass' });
    // Seat 1 passed before: skipped. Everyone else is out of the bidding, seat 2 challenges.
    expect(s.phase).toBe('flip');
    expect(s.bidder).toBe(2);
    expect(s.bid).toBe(2);
    expect(s.bids).toEqual([1, null, 2, null]);
  });

  it('starts flipping at once when the bid equals every disc on the table', () => {
    let s = open(start(3), ['rose', 'rose', 'rose']);
    s = act(s, 0, { type: 'bid', n: 3 });
    expect(s.phase).toBe('flip');
    expect(s.bidder).toBe(0);
  });
});

describe('skull: the challenge', () => {
  it('flips the challenger’s own pile first, by itself, top down, and stops at the bid', () => {
    let s = open(start(3), ['rose', 'rose', 'rose']);
    s = act(s, 0, { type: 'place', disc: 'skull' });
    s = act(s, 1, { type: 'place', disc: 'rose' });
    s = act(s, 2, { type: 'bid', n: 1 });
    // Everyone else passes; seat 2 flips its one flower and succeeds.
    s = act(act(s, 0, { type: 'pass' }), 1, { type: 'pass' });
    expect(engine.pending(s)).toEqual([]);
    expect(engine.autoStep!.delay(s)).toBe(800);
    s = engine.autoStep!.run(s, ctx());
    expect(s.shown).toEqual([{ seat: 2, disc: 'rose' }]);
    expect(s.phase).toBe('success');
    s = settle(s);
    expect(s.points).toEqual([0, 0, 1]);
    expect(s.phase).toBe('open');
    expect(s.starter).toBe(2);
    expect(s.stacks).toEqual([[], [], []]);
    expect(s.last).toMatchObject({ challenger: 2, success: true, bid: 1 });
  });

  it('then lets the challenger pick other mats, top disc first; not their own, not an empty one', () => {
    let s = open(start(3), ['rose', 'rose', 'skull']);
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'place', disc: 'rose' });
    s = act(s, 2, { type: 'bid', n: 1 });
    s = act(s, 0, { type: 'bid', n: 4 });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 2, { type: 'pass' });
    s = settle(s);
    expect(s.shown).toEqual([
      { seat: 0, disc: 'rose' },
      { seat: 0, disc: 'rose' },
    ]);
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'flip', seat: 0 })).toBe('own-first');
    expect(refuse(s, 0, { type: 'flip', seat: 7 })).toBe('bad-action');
    s = act(s, 0, { type: 'flip', seat: 1 });
    expect(s.phase).toBe('flip');
    expect(engine.legalActions!(s, 0)).toEqual([
      { type: 'flip', seat: 1 },
      { type: 'flip', seat: 2 },
    ]);
    s = act(s, 0, { type: 'flip', seat: 1 });
    expect(s.phase).toBe('success');
    expect(s.flipped).toEqual([2, 2, 0]);
  });

  it('refuses flipping an emptied mat', () => {
    let s = open(start(3), ['rose', 'rose', 'rose']);
    s = act(s, 0, { type: 'bid', n: 3 });
    s = settle(s);
    s = act(s, 0, { type: 'flip', seat: 1 });
    expect(refuse(s, 0, { type: 'flip', seat: 1 })).toBe('mat-empty');
  });

  it('someone else’s skull: a random disc is lost, nobody else learns which, and the challenger starts again', () => {
    let s = open(start(3), ['rose', 'skull', 'rose']);
    s = act(s, 0, { type: 'bid', n: 2 });
    s = act(act(s, 1, { type: 'pass' }), 2, { type: 'pass' });
    s = settle({ ...s });
    expect(engine.pending(s)).toEqual([0]);
    s = act(s, 0, { type: 'flip', seat: 1 });
    expect(s.phase).toBe('fail');
    expect(engine.autoStep!.delay(s)).toBe(2500);
    s = engine.autoStep!.run(s, ctx('loss'));
    expect(owned(s, 0)).toBe(3);
    expect(s.phase).toBe('open');
    expect(s.starter).toBe(0);
    expect(s.last).toMatchObject({ challenger: 0, success: false, skullOwner: 1, eliminated: false });
    const lost = s.lostDisc!;
    expect(engine.view(s, 0).mine!.lost).toBe(lost);
    for (const seat of [1, 2, -1]) {
      const v = engine.view(s, seat);
      expect(v.mine?.lost ?? null).toBeNull();
      expect(JSON.stringify(v)).not.toContain('lostDisc');
    }
    expect(engine.view(s, 1).discs).toEqual([3, 4, 4]);
  });

  it('own skull: the challenger chooses the disc to lose', () => {
    let s = open(start(3), ['skull', 'rose', 'rose']);
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'bid', n: 1 });
    s = act(s, 2, { type: 'pass' });
    s = act(s, 0, { type: 'bid', n: 3 });
    s = act(s, 1, { type: 'pass' });
    s = settle(s);
    // Own top flower, then own skull.
    expect(s.shown.map((x) => x.disc)).toEqual(['rose', 'skull']);
    expect(s.phase).toBe('lose');
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'discard', disc: 'gold' })).toBe('bad-action');
    s = act(s, 0, { type: 'discard', disc: 'skull' });
    expect(s.skull[0]).toBe(false);
    expect(s.roses[0]).toBe(3);
    expect(s.starter).toBe(0);
    expect(engine.view(s, 1).mine!.skull).toBe(true);
    expect(JSON.stringify(engine.view(s, 1))).not.toContain('"skull":false');
  });

  it('a player who loses the last disc is out; the skull owner starts the next round', () => {
    let s = open(start(3), ['rose', 'skull', 'rose']);
    s = { ...s, roses: [0, 3, 3], skull: [true, true, true], stacks: [['skull'], ['skull'], ['rose']] };
    s = act(s, 0, { type: 'bid', n: 2 });
    s = act(act(s, 1, { type: 'pass' }), 2, { type: 'pass' });
    s = settle(s);
    expect(s.phase).toBe('lose');
    s = act(s, 0, { type: 'discard', disc: 'skull' });
    expect(s.phase).toBe('choose-start');
    expect(s.out).toEqual([0]);
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'start', seat: 0 })).toBe('player-out');
    s = act(s, 0, { type: 'start', seat: 2 });
    expect(s.phase).toBe('open');
    expect(s.starter).toBe(2);
    expect(engine.pending(s)).toEqual([1, 2]);
    // Turn order skips the knocked-out seat.
    s = act(act(s, 1, { type: 'place', disc: 'rose' }), 2, { type: 'place', disc: 'rose' });
    s = act(s, 2, { type: 'place', disc: 'rose' });
    expect(engine.pending(s)).toEqual([1]);
  });

  it('knocked out by someone else’s skull: that skull’s owner starts', () => {
    let s = open(start(4), ['rose', 'skull', 'rose', 'rose']);
    s = { ...s, roses: [1, 3, 3, 3], skull: [false, true, true, true] };
    s = act(s, 0, { type: 'bid', n: 2 });
    for (const seat of [1, 2, 3]) s = act(s, seat, { type: 'pass' });
    s = settle(s);
    s = act(s, 0, { type: 'flip', seat: 1 });
    s = settle(s);
    expect(s.out).toEqual([0]);
    expect(s.starter).toBe(1);
    expect(s.phase).toBe('open');
  });

  it('the last player with discs wins', () => {
    let s = open(start(3), ['rose', 'skull', 'rose']);
    s = { ...s, roses: [1, 3, 0], skull: [false, true, true], out: [], stacks: [['rose'], ['skull'], ['skull']] };
    s = act(s, 0, { type: 'bid', n: 2 });
    s = act(act(s, 1, { type: 'pass' }), 2, { type: 'pass' });
    s = settle(s);
    s = act(s, 0, { type: 'flip', seat: 2 });
    s = settle(s);
    expect(s.out).toEqual([0]);
    // Now seat 2 is alone with seat 1; knock seat 2 out too.
    s = { ...s, roses: [0, 3, 0], skull: [false, true, true] };
    s = open(s, ['rose', 'skull', 'skull']);
    expect(s.phase).toBe('place');
    s = { ...s, turn: 2 };
    // Bidding every disc on the table starts the flip at once.
    s = act(s, 2, { type: 'bid', n: 2 });
    s = settle(s);
    s = act(s, 2, { type: 'discard', disc: 'skull' });
    expect(s.phase).toBe('done');
    expect(s.winner).toBe(1);
    expect(engine.pending(s)).toEqual([]);
    const r = engine.result(s)!;
    expect(r.standings.map((x) => [x.seat, x.rank, x.note])).toEqual([
      [1, 1, 'last-standing'],
      [2, 2, 'knocked-out'],
      [0, 3, 'knocked-out'],
    ]);
  });

  it('wins on the second successful challenge (or the host’s number)', () => {
    let s = open(start(3), ['rose', 'rose', 'rose']);
    s = { ...s, points: [1, 0, 1] };
    s = act(s, 0, { type: 'bid', n: 1 });
    s = act(act(s, 1, { type: 'pass' }), 2, { type: 'pass' });
    s = settle(s);
    expect(s.phase).toBe('done');
    expect(s.winner).toBe(0);
    const r = engine.result(s)!;
    expect(r.scoreLabel).toBe('score.challenges');
    expect(r.standings[0]).toMatchObject({ seat: 0, rank: 1, score: 2, note: 'won-challenges' });
    // Seat 2 has a point: ahead of seat 1.
    expect(r.standings.map((x) => x.seat)).toEqual([0, 2, 1]);

    let one = open(start(3, 1), ['rose', 'rose', 'rose']);
    one = act(one, 0, { type: 'bid', n: 1 });
    one = settle(act(act(one, 1, { type: 'pass' }), 2, { type: 'pass' }));
    expect(one.phase).toBe('done');
  });

  it('ties share a rank', () => {
    let s = open(start(4), ['rose', 'rose', 'rose', 'rose']);
    s = { ...s, points: [1, 0, 0, 0] };
    s = act(s, 0, { type: 'bid', n: 1 });
    for (const seat of [1, 2, 3]) s = act(s, seat, { type: 'pass' });
    s = settle(s);
    const r = engine.result(s)!;
    expect(r.standings.map((x) => x.rank)).toEqual([1, 2, 2, 2]);
  });
});

describe('skull: privacy', () => {
  it('never shows another player’s discs, mat or hand; only flipped discs', () => {
    let s = open(start(3), ['skull', 'rose', 'rose']);
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'place', disc: 'skull' });
    for (const seat of [1, 2, -1]) {
      const v = engine.view(s, seat);
      const text = JSON.stringify({ ...v, mine: null });
      // Nobody but seat 0 learns where seat 0's skull is: no disc names at all outside `mine`.
      expect(text).not.toMatch(/skull"|rose"/);
      expect(v.stackSizes).toEqual([2, 2, 1]);
      if (seat === -1) expect(v.mine).toBeNull();
    }
    expect(engine.view(s, 0).mine!.stack).toEqual(['skull', 'rose']);
    expect(engine.view(s, 1).mine!.stack).toEqual(['rose', 'skull']);
    expect(engine.view(s, 1).mine!).toMatchObject({ roses: 3, skull: true, handRoses: 2, handSkull: false });
  });

  it('keeps opening discs secret until flipped, then shows only the flipped ones', () => {
    let s = start(3);
    s = act(s, 0, { type: 'place', disc: 'skull' });
    expect(JSON.stringify({ ...engine.view(s, 1), mine: null })).not.toContain('skull"');
    s = act(act(s, 1, { type: 'place', disc: 'rose' }), 2, { type: 'place', disc: 'rose' });
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'place', disc: 'rose' });
    s = act(s, 2, { type: 'bid', n: 2 });
    s = act(act(s, 0, { type: 'pass' }), 1, { type: 'pass' });
    s = settle(s);
    s = act(s, 2, { type: 'flip', seat: 0 });
    const v = engine.view(s, 1);
    expect(v.shown).toEqual([
      { seat: 2, disc: 'rose' },
      { seat: 0, disc: 'rose' },
    ]);
    // Seat 0's skull, under the flipped flower, is still hidden.
    expect(JSON.stringify({ ...v, mine: null }).match(/skull/g)).toBeNull();
  });
});

describe('skull: computer player', () => {
  it('always returns a legal action for whoever is pending', () => {
    const random = seeded('bot');
    for (let g = 0; g < 100; g++) {
      let s = engine.setup(players(3 + (g % 4)), { wins: 2 }, { random, now: 0 });
      while (!engine.result(s)) {
        if (engine.autoStep!.delay(s) !== null) {
          s = engine.autoStep!.run(s, { random, now: 0 });
          continue;
        }
        for (const seat of engine.pending(s)) {
          const a = engine.bot(s, seat, { random, now: 0 });
          expect(engine.legalActions!(s, seat)).toContainEqual(a);
        }
        const seat = engine.pending(s)[0];
        s = act(s, seat, engine.bot(s, seat, { random, now: 0 }));
      }
    }
  });

  it('does not challenge into its own skull when it can place instead', () => {
    let s = open(start(3), ['skull', 'rose', 'rose']);
    for (let i = 0; i < 20; i++) expect(engine.bot(s, 0, ctx(`b${i}`)).type).toBe('place');
    s = act(s, 0, { type: 'place', disc: 'rose' });
    s = act(s, 1, { type: 'bid', n: 1 });
    s = act(s, 2, { type: 'pass' });
    // Raising would mean flipping its own skull: it passes (or rarely bluffs low).
    const moves = Array.from({ length: 40 }, (_, i) => engine.bot(s, 0, ctx(`p${i}`)));
    expect(moves.filter((m) => m.type === 'pass').length).toBeGreaterThan(25);
  });

  it('keeps its skull when it has flowers to spare', () => {
    let s = open(start(3), ['skull', 'rose', 'rose']);
    s = act(s, 0, { type: 'bid', n: 1 });
    s = settle(act(act(s, 1, { type: 'pass' }), 2, { type: 'pass' }));
    expect(s.phase).toBe('lose');
    expect(engine.bot(s, 0, ctx())).toEqual({ type: 'discard', disc: 'rose' });
  });
});
