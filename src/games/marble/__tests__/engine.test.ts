import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, BANK, TO_FUND, botMove, liquidation, toll, worthOf } from '../engine.ts';
import { BOARD, CARDS, CITIES, FUND, GROUPS, ISLAND, PASS_CARD, SALARY, START_CASH, TAX, TOUR } from '../engine/board.ts';

/** A ctx whose dice come up as given (pairs in order), then random. */
const dice = (...faces: number[]) => {
  const fallback = seeded('t');
  let i = 0;
  return { random: () => (i < faces.length ? (faces[i++] - 1) / 6 + 0.01 : fallback()), now: 0 };
};
const ctx = () => ({ random: seeded('t'), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const start = (n = 3, rounds = 20): State => engine.setup(players(n), { rounds }, ctx());
/** A fresh game with some fields replaced. Money added to cash is booked as a bank flow so the books still balance. */
const game = (n: number, patch: Partial<State> = {}): State => {
  const s = { ...start(n), ...patch };
  const extra = s.cash.reduce((a, b) => a + b, 0) + s.fund - s.startMoney;
  return { ...s, bankNet: extra };
};
const own = (s: State, seat: number, space: number, level = 0, mortgaged = false): State => ({
  ...s,
  lands: s.lands.map((l, i) => (i === space ? { owner: seat, level, mortgaged } : l)),
});
const play = (s: State, seat: number, action: Action, c = ctx()): State => {
  const out = engine.act(s, seat, action, c);
  if (!out.ok) throw new Error(`${out.error} for ${JSON.stringify(action)}`);
  const problem = engine.check!(out.state);
  if (problem) throw new Error(problem);
  return out.state;
};
const refuse = (s: State, seat: number, action: unknown) => {
  const out = engine.act(s, seat, action, ctx());
  return out.ok ? 'accepted' : out.error;
};
const topCard = (s: State, id: number): State => ({ ...s, deck: [id, ...s.deck.filter((c) => c !== id)] });
const total = (s: State) => s.cash.reduce((a, b) => a + b, 0) + s.fund;

describe('the board and the deck', () => {
  it('has 32 spaces, corners in place, 22 cities in 8 groups and 16 golden keys', () => {
    expect(BOARD).toHaveLength(32);
    expect([BOARD[0].kind, BOARD[ISLAND].kind, BOARD[FUND].kind, BOARD[TOUR].kind]).toEqual(['start', 'island', 'fund', 'tour']);
    expect(CITIES).toHaveLength(22);
    expect(GROUPS.map((g) => g.length)).toEqual([2, 3, 3, 3, 3, 3, 3, 2]);
    expect(BOARD.filter((s) => s.kind === 'key')).toHaveLength(5);
    expect(CARDS).toHaveLength(16);
    expect(new Set(CITIES.map((c) => BOARD[c].code)).size).toBe(22);
    // Prices never fall along the board.
    for (let i = 1; i < CITIES.length; i++) expect(BOARD[CITIES[i]].price!).toBeGreaterThanOrEqual(BOARD[CITIES[i - 1]].price!);
  });

  it('sets up the smallest and largest table', () => {
    for (const n of [2, 6]) {
      const s = start(n);
      expect(s.cash).toEqual(Array(n).fill(START_CASH));
      expect(s.pos).toEqual(Array(n).fill(0));
      expect(engine.pending(s)).toEqual([0]);
      expect([...s.deck].sort((a, b) => a - b)).toEqual(CARDS.map((_, i) => i));
      expect(engine.check!(s)).toBeNull();
    }
  });
});

describe('moving', () => {
  it('rolls and moves, then waits for the end of the turn', () => {
    let s = play(start(3), 0, { type: 'roll' }, dice(1, 3));
    expect(s.pos[0]).toBe(4);
    expect(s.phase).toBe('buy');
    s = play(s, 0, { type: 'skip' });
    expect(s.phase).toBe('done');
    s = play(s, 0, { type: 'end' });
    expect(s.current).toBe(1);
    expect(engine.pending(s)).toEqual([1]);
  });

  it('pays the salary for passing Start, and for landing on it', () => {
    let s = topCard(game(2, { pos: [29, 0] }), 1);
    s = play(s, 0, { type: 'roll' }, dice(2, 3)); // 29 + 5 = 34 → 2 (golden key)
    expect(s.pos[0]).toBe(2);
    expect(s.log.some((e) => e.k === 'salary' && e.s === 0)).toBe(true);
    let t = game(2, { pos: [27, 0] });
    t = play(t, 0, { type: 'roll' }, dice(2, 3)); // 27 + 5 = 32 → Start
    expect(t.pos[0]).toBe(0);
    expect(t.cash[0]).toBe(START_CASH + SALARY);
  });

  it('rolls again after doubles, and three doubles send you to the island without moving', () => {
    let s = play(start(2), 0, { type: 'roll' }, dice(2, 2)); // to 4, a city
    expect(s.again).toBe(true);
    s = play(s, 0, { type: 'skip' });
    expect(s.phase).toBe('roll');
    s = play(s, 0, { type: 'roll' }, dice(3, 3)); // to 10
    s = play(s, 0, { type: 'skip' });
    expect(s.phase).toBe('roll');
    const before = s.pos[0];
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    expect(before).toBe(10);
    expect(s.pos[0]).toBe(ISLAND);
    expect(s.island[0]).toBe(0);
    expect(s.phase).toBe('done');
  });
});

describe('cities', () => {
  it('buys without building that turn, then builds step by step up to a hotel on the next visit', () => {
    let s = play(start(2), 0, { type: 'roll' }, dice(1, 3)); // NBO, price 100, house 50
    s = play(s, 0, { type: 'buy' });
    expect(s.lands[4]).toEqual({ owner: 0, level: 0, mortgaged: false });
    expect(s.cash[0]).toBe(1400);
    expect(s.phase).toBe('done'); // no building on the turn you buy
    expect(refuse(s, 0, { type: 'build' })).toBe('bad-action');
    s = play({ ...s, pos: [0, 0] }, 0, { type: 'end' }); // back to Start (no salary: nobody passes it here)
    s = play(s, 1, { type: 'roll' }, dice(1, 2));
    while (s.phase !== 'done') s = play(s, 1, botMove(s, 1));
    s = play(s, 1, { type: 'end' });
    s = play(s, 0, { type: 'roll' }, dice(1, 3)); // back on NBO
    expect(s.phase).toBe('build');
    for (let i = 1; i <= 4; i++) s = play(s, 0, { type: 'build' });
    expect(s.lands[4]!.level).toBe(4);
    expect(s.cash[0]).toBe(1400 - 4 * 50);
    expect(s.phase).toBe('done'); // a hotel is the top step
  });

  it('refuses buying without the cash', () => {
    const s = play(game(2, { cash: [50, 1500] }), 0, { type: 'roll' }, dice(1, 3));
    expect(refuse(s, 0, { type: 'buy' })).toBe('no-cash');
    expect(engine.legalActions!(s, 0)).not.toContainEqual({ type: 'buy' });
    expect(botMove(s, 0)).toEqual({ type: 'skip' });
  });

  it('charges tolls by level, doubles them for a whole group, and none when mortgaged', () => {
    let lands = own(start(2), 1, 4, 2).lands;
    expect(toll(lands, 4)).toBe(10 * 8); // NBO: 100/10 × 8
    lands = own(own({ ...start(2), lands }, 1, 5), 1, 7).lands;
    expect(toll(lands, 4)).toBe(160); // whole group doubles
    expect(toll(lands, 5)).toBe(20);
    lands = own({ ...start(2), lands }, 1, 5, 0, true).lands;
    expect(toll(lands, 5)).toBe(0);
    expect(toll(lands, 4)).toBe(160); // a mortgaged city still counts for the group
  });

  it('moves the toll from the visitor to the owner', () => {
    let s = own(start(2), 1, 4, 1);
    s = play(s, 0, { type: 'roll' }, dice(1, 3));
    expect(s.cash).toEqual([START_CASH - 30, START_CASH + 30]);
    expect(s.phase).toBe('done');
    expect(total(s)).toBe(2 * START_CASH);
  });

  it('lets the owner build on landing on an own city, but not on a mortgaged one', () => {
    let s = play(own(start(2), 0, 4, 1), 0, { type: 'roll' }, dice(1, 3));
    expect(s.phase).toBe('build');
    s = play(s, 0, { type: 'build' });
    expect(s.lands[4]!.level).toBe(2);
    const m = play(own(start(2), 0, 4, 0, true), 0, { type: 'roll' }, dice(1, 3));
    expect(m.phase).toBe('done');
  });
});

describe('selling, mortgages and debts', () => {
  it('sells buildings for half and mortgages empty cities for half, lifting for +10 %', () => {
    let s = own(own(start(2), 0, 13, 2), 0, 4);
    expect(refuse(s, 0, { type: 'mortgage', space: 13 })).toBe('has-buildings');
    s = play(s, 0, { type: 'sell', space: 13 });
    expect(s.cash[0]).toBe(START_CASH + 50);
    s = play(s, 0, { type: 'mortgage', space: 4 });
    expect(s.cash[0]).toBe(START_CASH + 100);
    expect(refuse(s, 0, { type: 'mortgage', space: 4 })).toBe('mortgaged');
    s = play(s, 0, { type: 'redeem', space: 4 });
    expect(s.cash[0]).toBe(START_CASH + 100 - 55);
    expect(refuse(s, 0, { type: 'sell', space: 4 })).toBe('no-buildings');
    expect(refuse(s, 0, { type: 'redeem', space: 4 })).toBe('not-mortgaged');
    expect(refuse(s, 1, { type: 'sell', space: 13 })).toBe('not-your-turn');
    expect(refuse(s, 0, { type: 'mortgage', space: 5 })).toBe('not-owner');
    expect(refuse(s, 0, { type: 'mortgage', space: 2 })).toBe('bad-action');
  });

  it('waits for a player who cannot pay to raise money, then pays', () => {
    let s = own(own(game(2, { cash: [20, 1500] }), 1, 4, 1), 0, 13);
    s = play(s, 0, { type: 'roll' }, dice(1, 3)); // owes 30 on NBO
    expect(s.phase).toBe('debt');
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'pay' })).toBe('no-cash');
    expect(refuse(s, 0, { type: 'bankrupt' })).toBe('can-pay');
    expect(refuse(s, 0, { type: 'redeem', space: 13 })).toBe('not-now');
    expect(botMove(s, 0)).toEqual({ type: 'mortgage', space: 13 });
    s = play(s, 0, { type: 'mortgage', space: 13 });
    s = play(s, 0, { type: 'pay' });
    expect(s.cash).toEqual([20 + 90 - 30, 1530]);
    expect(s.phase).toBe('done');
  });

  it('bankrupts a player who cannot cover the debt: the creditor gets what selling raises, the cities go back to the bank', () => {
    let s = own(own(own(game(3, { cash: [100, 1500, 1500] }), 1, 31, 4), 0, 1, 1), 0, 3, 0, true);
    s = { ...s, pos: [29, 0, 0], passHolder: 0, deck: s.deck.filter((c) => c !== PASS_CARD) };
    const before = total(s) - s.bankNet;
    s = play(s, 0, { type: 'roll' }, dice(1, 1)); // 29 + 2 = 31, HKG with a hotel: 40 × 26 = 1040
    expect(s.debts[0]).toMatchObject({ from: 0, to: 1, amount: 1040 });
    expect(liquidation(s, 0)).toBe(100 + 25 + 30); // cash, one house back, HAN mortgaged for 30; LIM already mortgaged
    expect(engine.legalActions!(s, 0)).toContainEqual({ type: 'bankrupt' });
    s = play(s, 0, { type: 'bankrupt' });
    expect(s.out[0]).toBe(true);
    expect(s.cash[0]).toBe(0);
    expect(s.cash[1]).toBe(1500 + 155);
    expect(s.lands[1]).toEqual({ owner: -1, level: 0, mortgaged: false });
    expect(s.lands[3]).toEqual({ owner: -1, level: 0, mortgaged: false });
    expect(s.passHolder).toBe(-1);
    expect(s.deck).toContain(PASS_CARD);
    expect(s.current).toBe(1);
    expect(s.phase).toBe('roll');
    expect(total(s) - s.bankNet).toBe(before);
  });

  it('ends the game when only one player is left', () => {
    let s = own(game(2, { cash: [10, 1500], pos: [29, 0] }), 1, 31, 4);
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    s = play(s, 0, { type: 'bankrupt' });
    expect(s.phase).toBe('over');
    expect(s.end).toBe('last');
    expect(engine.pending(s)).toEqual([]);
    const r = engine.result(s)!;
    expect(r.standings.map((x) => [x.seat, x.rank])).toEqual([
      [1, 1],
      [0, 2],
    ]);
  });
});

describe('corners', () => {
  it('island: pay the fine to the fund and roll, or use a pass', () => {
    let s = game(2, { pos: [ISLAND, 0], island: [0, -1] });
    expect(refuse(s, 0, { type: 'pass' })).toBe('no-pass');
    s = play(s, 0, { type: 'fine' });
    expect(s.fund).toBe(100);
    expect(s.cash[0]).toBe(1400);
    expect(s.island[0]).toBe(-1);
    expect(s.phase).toBe('roll');
    let p = game(2, { pos: [ISLAND, 0], island: [1, -1], passHolder: 0 });
    p = { ...p, deck: p.deck.filter((c) => c !== PASS_CARD) };
    p = play(p, 0, { type: 'pass' });
    expect(p.passHolder).toBe(-1);
    expect(p.deck.at(-1)).toBe(PASS_CARD);
    expect(p.island[0]).toBe(-1);
  });

  it('island: doubles take you off with no extra roll; a miss keeps you; the third miss moves you anyway', () => {
    let s = topCard(game(2, { pos: [ISLAND, 0], island: [0, -1] }), 1);
    const off = play(s, 0, { type: 'roll' }, dice(2, 2));
    expect(off.pos[0]).toBe(12);
    expect(off.again).toBe(false);
    s = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect([s.pos[0], s.island[0], s.phase]).toEqual([ISLAND, 1, 'done']);
    let last = game(2, { pos: [ISLAND, 0], island: [2, -1] });
    last = play(last, 0, { type: 'roll' }, dice(1, 2));
    expect([last.pos[0], last.island[0]]).toEqual([11, -1]);
  });

  it('landing on the island strands you', () => {
    const s = play(game(2, { pos: [5, 0] }), 0, { type: 'roll' }, dice(1, 2));
    expect([s.pos[0], s.island[0]]).toEqual([ISLAND, 0]);
  });

  it('world tour: fly anywhere next turn, the salary when passing Start', () => {
    let s = play(game(2, { pos: [21, 0] }), 0, { type: 'roll' }, dice(1, 2));
    expect(s.tour[0]).toBe(true);
    s = play(s, 0, { type: 'end' });
    s = play(s, 1, { type: 'roll' }, dice(1, 3));
    s = play(s, 1, { type: 'skip' });
    s = play(s, 1, { type: 'end' });
    expect(refuse(s, 0, { type: 'roll' })).toBe('must-fly');
    expect(refuse(s, 0, { type: 'fly', to: TOUR })).toBe('bad-space');
    expect(refuse(s, 0, { type: 'fly', to: 99 })).toBe('bad-space');
    s = play(s, 0, { type: 'fly', to: 9 });
    expect([s.pos[0], s.tour[0], s.phase]).toEqual([9, false, 'buy']);
    expect(s.cash[0]).toBe(START_CASH + SALARY);
  });

  it('the tax goes to the charity fund, and landing on the fund takes it all', () => {
    let s = play(game(2, { pos: [24, 0] }), 0, { type: 'roll' }, dice(1, 2));
    expect(s.pos[0]).toBe(27);
    expect(s.fund).toBe(TAX);
    s = play(game(2, { pos: [12, 0], fund: 300, cash: [1500, 1200] }), 0, { type: 'roll' }, dice(1, 3));
    expect(s.fund).toBe(0);
    expect(s.cash[0]).toBe(1800);
  });
});

describe('golden keys', () => {
  const draw = (id: number, patch: Partial<State> = {}, n = 3) => play(topCard(game(n, { pos: [0, 0, 0], ...patch }), id), 0, { type: 'roll' }, dice(1, 1));

  it('puts the card back under the deck, and the pass in the player\'s hand', () => {
    const s = draw(1);
    expect(s.cash[0]).toBe(START_CASH + 50);
    expect(s.deck.at(-1)).toBe(1);
    expect(s.card).toMatchObject({ id: 1, seat: 0 });
    const p = draw(PASS_CARD);
    expect(p.passHolder).toBe(0);
    expect(p.deck).not.toContain(PASS_CARD);
  });

  it('applies each effect', () => {
    expect(draw(0).cash[0]).toBe(START_CASH + SALARY); // to Start
    expect(draw(4).fund).toBe(50);
    expect(draw(6).cash[0]).toBe(START_CASH - 150);
    const rep = draw(7, own(own(start(3), 0, 4, 2), 0, 5, 4));
    expect(rep.cash[0]).toBe(START_CASH - 50 - 100);
    expect(draw(8).cash).toEqual([START_CASH + 40, START_CASH - 20, START_CASH - 20]);
    expect(draw(9).cash).toEqual([START_CASH - 60, START_CASH + 30, START_CASH + 30]);
    expect([draw(10).pos[0], draw(10).island[0]]).toEqual([ISLAND, 0]);
    expect(draw(12).pos[0]).toBe(31);
    expect(draw(13).tour[0]).toBe(true);
    const far = draw(14);
    expect([far.pos[0], far.phase]).toEqual([31, 'buy']);
    expect(draw(15, { fund: 120 }).cash[0]).toBe(START_CASH + 120);
  });

  it('ends a doubles run when the card sends you to the island', () => {
    const s = draw(10);
    expect(s.again).toBe(false);
    expect(s.phase).toBe('done');
  });

  it('a birthday makes a broke player raise money before the turn goes on', () => {
    let s = topCard(game(3, { pos: [0, 0, 0], cash: [1500, 10, 1500] }), 8);
    s = own(s, 1, 9);
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    expect(s.phase).toBe('debt');
    expect(engine.pending(s)).toEqual([1]);
    expect(s.cash[0]).toBe(1500); // debts are settled in seat order
    s = play(s, 1, { type: 'mortgage', space: 9 });
    s = play(s, 1, { type: 'pay' });
    expect(s.cash).toEqual([1540, 10 + 70 - 20, 1480]);
    expect(engine.pending(s)).toEqual([0]);
    expect(s.phase).toBe('roll'); // doubles: seat 0 rolls again
  });
});

describe('trading', () => {
  it('offers, accepts and swaps cities and cash', () => {
    let s = own(own(start(3), 0, 4), 1, 9);
    s = play(s, 0, { type: 'offer', to: 1, give: [4], get: [9], cash: 50 });
    expect(s.phase).toBe('trade');
    expect(engine.pending(s)).toEqual([1]);
    expect(refuse(s, 0, { type: 'roll' })).toBe('not-your-turn');
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[4]!.owner).toBe(1);
    expect(s.lands[9]!.owner).toBe(0);
    expect(s.cash).toEqual([1450, 1550, 1500]);
    expect(s.phase).toBe('roll');
    expect(s.trades).toBe(1);
  });

  it('keeps a mortgage with the city, returns on a decline, and caps offers per turn', () => {
    let s = own(own(start(2), 0, 4, 0, true), 1, 9);
    s = play(s, 0, { type: 'offer', to: 1, give: [4], get: [], cash: -20 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[4]).toEqual({ owner: 1, level: 0, mortgaged: true });
    expect(s.cash).toEqual([1520, 1480]);
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [9], cash: 100 });
    s = play(s, 1, { type: 'decline' });
    expect(s.lands[9]!.owner).toBe(1);
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [9], cash: 200 });
    s = play(s, 1, { type: 'decline' });
    expect(refuse(s, 0, { type: 'offer', to: 1, give: [], get: [9], cash: 300 })).toBe('too-many-offers');
  });

  it('refuses bad offers', () => {
    const s = own(own(own(start(3), 0, 4), 1, 9), 1, 10, 1);
    const offer = (o: object) => refuse(s, 0, { type: 'offer', to: 1, give: [], get: [], cash: 0, ...o });
    expect(offer({ give: [4] , to: 0 })).toBe('bad-partner');
    expect(offer({ give: [4], to: 7 })).toBe('bad-partner');
    expect(offer({})).toBe('empty-offer');
    expect(offer({ give: [9] })).toBe('not-owner');
    expect(offer({ get: [11] })).toBe('not-owner'); // nobody owns RIX
    expect(offer({ give: [4, 4] })).toBe('bad-action');
    expect(offer({ give: [4], cash: 2000 })).toBe('no-cash');
    expect(offer({ give: [4], cash: -2000 })).toBe('partner-cash');
    expect(offer({ give: [4], cash: 1.5 })).toBe('bad-action');
    expect(offer({ give: 'x' })).toBe('bad-action');
    expect(offer({ give: [2] })).toBe('bad-action');
    const out = own(game(3, { out: [false, false, true], outOrder: [2], cash: [1500, 1500, 0] }), 0, 4);
    expect(refuse(out, 0, { type: 'offer', to: 2, give: [4], get: [], cash: 0 })).toBe('bad-partner');
  });

  it('the computer accepts a fair deal and never hands over a whole group', () => {
    let s = own(own(own(start(2), 0, 1), 1, 3), 1, 9);
    const fair = play(s, 0, { type: 'offer', to: 1, give: [], get: [9], cash: 200 });
    expect(botMove(fair, 1)).toEqual({ type: 'accept' });
    const cheap = play(s, 0, { type: 'offer', to: 1, give: [], get: [9], cash: 100 });
    expect(botMove(cheap, 1)).toEqual({ type: 'decline' });
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [3], cash: 500 }); // LIM would complete seat 0's group
    expect(botMove(s, 1)).toEqual({ type: 'decline' });
  });
});

describe('trading built cities', () => {
  const worth = (s: State) => s.names.map((_, i) => worthOf(s.cash, s.lands, i));
  /** The most (or least) cash `bot` agrees to in `o`, found by halving: what a player could learn with enough offers. */
  const limit = (s: State, o: { to: number; give: number[]; get: number[] }, from: number, sign: 1 | -1) => {
    let [lo, hi] = [0, (sign === 1 ? s.cash[from] : s.cash[o.to]) + 1]; // above the payer's cash the offer is refused
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const out = engine.act(s, from, { type: 'offer', ...o, cash: sign * mid }, ctx());
      const yes = out.ok && botMove(out.state, o.to).type === 'accept';
      // sign 1: I pay `mid`, the bot wants enough (find the least); sign -1: the bot pays, it pays up to a point (find the most).
      if (sign === 1) yes ? (hi = mid) : (lo = mid);
      else yes ? (lo = mid) : (hi = mid);
    }
    return sign === 1 ? hi : lo;
  };

  it('sells a city with its buildings, at the same level, for cash', () => {
    let s = own(own(start(3), 0, 10, 2), 0, 9);
    const before = worth(s);
    s = play(s, 0, { type: 'offer', to: 1, give: [10], get: [], cash: -440 });
    expect(s.trade).toEqual({ from: 0, to: 1, give: [10], get: [], cash: -440 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[10]).toEqual({ owner: 1, level: 2, mortgaged: false });
    expect(s.cash).toEqual([1940, 1060, 1500]);
    // Worth moves with the city: land at its price, buildings at what they cost.
    expect(worth(s)).toEqual([before[0] + 440 - 340, before[1] - 440 + 340, before[2]]);
    expect(toll(s.lands, 10)).toBe(14 * 8);
    expect(s.log.at(-1)).toMatchObject({ k: 'traded', s: 0, to: 1, a: -440 });
  });

  it('buys a built city and swaps built cities both ways in one offer', () => {
    let s = own(own(own(start(2), 0, 13, 4), 1, 25, 1), 1, 26);
    const before = worth(s).reduce((a, b) => a + b, 0);
    s = play(s, 0, { type: 'offer', to: 1, give: [13], get: [25, 26], cash: 100 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[13]).toEqual({ owner: 1, level: 4, mortgaged: false });
    expect(s.lands[25]).toEqual({ owner: 0, level: 1, mortgaged: false });
    expect(s.lands[26]).toEqual({ owner: 0, level: 0, mortgaged: false });
    expect(s.cash).toEqual([1400, 1600]);
    expect(worth(s).reduce((a, b) => a + b, 0)).toBe(before); // nothing made or lost, only moved
    expect(liquidation(s, 1)).toBe(1600 + 4 * 50 + 90); // the hotel can be sold by its new owner
    s = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect(s.lands[25]!.level).toBe(1);
  });

  it('whole-group doubling follows the owner', () => {
    let s = own(own(own(start(2), 0, 9, 2), 0, 10), 1, 11, 3);
    expect(toll(s.lands, 11)).toBe(16 * 16);
    expect(toll(s.lands, 9)).toBe(14 * 8);
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [11], cash: 1000 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[11]).toEqual({ owner: 0, level: 3, mortgaged: false });
    expect(toll(s.lands, 11)).toBe(16 * 16 * 2);
    expect(toll(s.lands, 9)).toBe(14 * 8 * 2);
  });

  it('still refuses what cannot be traded or paid, and counts built-city offers against the turn', () => {
    const s = own(own(own(start(3), 0, 10, 3), 1, 15, 4), 2, 20, 2);
    const offer = (o: object) => refuse(s, 0, { type: 'offer', to: 1, give: [], get: [], cash: 0, ...o });
    expect(offer({ get: [20] })).toBe('not-owner'); // seat 2's built city cannot be asked of seat 1
    expect(offer({ give: [15] })).toBe('not-owner');
    expect(offer({ get: [15], cash: 1501 })).toBe('no-cash');
    expect(offer({ give: [10], cash: -1501 })).toBe('partner-cash');
    expect(refuse(s, 0, { type: 'mortgage', space: 10 })).toBe('has-buildings'); // a built city is never mortgaged, so a traded one never carries both
    const gone = own(game(3, { out: [false, false, true], outOrder: [2], cash: [1500, 1500, 0] }), 0, 10, 2);
    expect(refuse(gone, 0, { type: 'offer', to: 2, give: [10], get: [], cash: 0 })).toBe('bad-partner');
    let t = s;
    for (let i = 0; i < 3; i++) t = play(play(t, 0, { type: 'offer', to: 1, give: [10], get: [], cash: -1 }), 1, { type: 'decline' });
    expect(refuse(t, 0, { type: 'offer', to: 1, give: [10], get: [], cash: -1 })).toBe('too-many-offers');
    expect(t.lands[10]).toEqual({ owner: 0, level: 3, mortgaged: false });
    expect(engine.legalActions!(play(s, 0, { type: 'offer', to: 1, give: [10], get: [15], cash: 0 }), 1)).toContainEqual({ type: 'accept' });
  });

  it('the computer prices buildings and tolls: it neither gives a hotel away nor refuses a fair price', () => {
    const s = own(own(own(start(3), 0, 1), 1, 15, 4), 1, 17); // seat 1 (computer) has a hotel in VIE
    const book = 200 + 4 * 100;
    const ask = limit(s, { to: 1, give: [], get: [15] }, 0, 1);
    expect(ask).toBeGreaterThan(book); // more than land and buildings: the hotel's toll is lost to it
    expect(ask).toBeLessThan(book + 2 * toll(s.lands, 15)); // but a price a player can pay
    const cheap = play(s, 0, { type: 'offer', to: 1, give: [], get: [15], cash: book });
    expect(botMove(cheap, 1)).toEqual({ type: 'decline' });
    const fair = play(s, 0, { type: 'offer', to: 1, give: [], get: [15], cash: ask });
    expect(botMove(fair, 1)).toEqual({ type: 'accept' });
    // Selling it a built city: it pays for land, buildings and the toll it will collect, within its means.
    const mine = own(start(3), 0, 15, 3);
    const bid = limit(mine, { to: 1, give: [15], get: [] }, 0, -1);
    expect(bid).toBeGreaterThanOrEqual(200 + 3 * 100);
    expect(bid).toBeLessThanOrEqual(1500 - 100);
    expect(limit(own(start(3), 0, 15), { to: 1, give: [15], get: [] }, 0, -1)).toBeLessThan(bid); // the buildings count
  });

  it('cannot be farmed: selling a built city to the computer and buying it back costs money', () => {
    for (const [space, level] of [
      [15, 4],
      [10, 2],
      [31, 1],
      [4, 0],
    ]) {
      let s = own(start(3), 0, space, level);
      const bid = limit(s, { to: 1, give: [space], get: [] }, 0, -1);
      s = play(play(s, 0, { type: 'offer', to: 1, give: [space], get: [], cash: -bid }), 1, { type: 'accept' });
      const ask = limit(s, { to: 1, give: [], get: [space] }, 0, 1);
      expect(ask, `space ${space}`).toBeGreaterThanOrEqual(bid);
    }
  });

  it('the computer offers to buy a built city that completes its group, at no more than it is worth', () => {
    let s = own(own(own(game(2, { current: 1, phase: 'done', round: 3 }), 1, 9), 1, 10), 0, 11, 2);
    const a = botMove(s, 1);
    expect(a).toMatchObject({ type: 'offer', to: 0, give: [], get: [11] });
    const cash = (a as { cash: number }).cash;
    expect(cash).toBeGreaterThanOrEqual(160 + 2 * 100); // land and buildings at cost
    expect(cash).toBeLessThanOrEqual(160 * 1.5 + 2 * 100);
    s = play(play(s, 1, a), 0, { type: 'accept' });
    expect(s.lands[11]).toEqual({ owner: 1, level: 2, mortgaged: false });
    expect(engine.check!(s)).toBeNull();
  });
});

describe('the end', () => {
  it('stops after the round limit and ranks by total worth, bankrupt players last', () => {
    let s = own(game(3, { rounds: 10, round: 10, current: 2, phase: 'done', cash: [800, 1500, 0], out: [false, false, true], outOrder: [2] }), 0, 31, 2);
    s = play(s, 2 === s.current ? 2 : 0, { type: 'end' });
    expect(s.phase).toBe('over');
    expect(s.end).toBe('rounds');
    expect(s.round).toBe(10);
    expect(worthOf(s.cash, s.lands, 0)).toBe(800 + 400 + 400);
    const r = engine.result(s)!;
    expect(r.standings).toEqual([
      { seat: 0, rank: 1, score: 1600 },
      { seat: 1, rank: 2, score: 1500 },
      { seat: 2, rank: 3, score: 0, note: 'bankrupt' },
    ]);
    expect(r.scoreLabel).toBe('marble.score');
  });

  it('equal worth shares the place; the later bankruptcy ranks higher', () => {
    const s = game(4, { phase: 'over', end: 'rounds', cash: [1000, 1000, 0, 0], out: [false, false, true, true], outOrder: [3, 2] });
    expect(engine.result(s)!.standings.map((x) => [x.seat, x.rank])).toEqual([
      [0, 1],
      [1, 1],
      [2, 3],
      [3, 4],
    ]);
  });

  it('keeps counting rounds past the last seat', () => {
    let s = start(2);
    for (const seat of [0, 1]) {
      s = play(s, seat, { type: 'roll' }, dice(1, 2));
      if (s.phase !== 'done') s = play(s, seat, botMove(s, seat));
      while (s.phase !== 'done') s = play(s, seat, botMove(s, seat));
      s = play(s, seat, { type: 'end' });
    }
    expect([s.round, s.current]).toEqual([2, 0]);
  });
});

describe('the rulebook example', () => {
  it('plays exactly as written: Oslo with two houses, whole group, Mina mortgages Hanoi and Lima and pays 288', () => {
    // Mina is seat 0 on space 7, Jun is seat 1 and owns Oslo (2 houses), Dublin and Vienna.
    let s = game(2, { pos: [7, 0], cash: [250, 1500] });
    s = own(own(own(own(own(s, 1, 13, 2), 1, 14), 1, 15), 0, 1), 0, 3);
    s = play(s, 0, { type: 'roll' }, dice(3, 3));
    expect(s.pos[0]).toBe(13);
    expect(s.debts[0]).toMatchObject({ from: 0, to: 1, amount: 288 });
    s = play(s, 0, { type: 'mortgage', space: 1 });
    expect(s.cash[0]).toBe(280);
    expect(refuse(s, 0, { type: 'pay' })).toBe('no-cash');
    s = play(s, 0, { type: 'mortgage', space: 3 });
    s = play(s, 0, { type: 'pay' });
    expect(s.cash).toEqual([22, 1788]);
    expect(s.phase).toBe('roll');
  });
});

describe('the computer player', () => {
  it('buys early, but keeps enough to survive the biggest toll on the board', () => {
    const buyAt = (patch: Partial<State>, rival?: [number, number]) => {
      let s = game(3, { pos: [13, 0, 0], phase: 'buy', ...patch }); // OSL, price 180
      if (rival) s = own(own(s, 1, 30), 1, rival[0], rival[1]);
      return botMove(s, 0);
    };
    expect(buyAt({ cash: [1500, 1500, 1500] })).toEqual({ type: 'buy' });
    expect(buyAt({ cash: [300, 1500, 1500] })).toEqual({ type: 'buy' });
    // A hotel on Hong Kong in a whole group (2080): with 700 in hand and nothing else it would never cover that.
    expect(buyAt({ cash: [700, 1500, 1500] }, [31, 4])).toEqual({ type: 'skip' });
  });

  it('raises money the cheapest way: mortgages empty cities before selling buildings', () => {
    let s = own(own(own(game(3, { cash: [20, 1500, 1500] }), 1, 4, 1), 0, 13, 2), 0, 9);
    s = play(s, 0, { type: 'roll' }, dice(1, 3)); // owes 30 on NBO
    expect(s.phase).toBe('debt');
    expect(botMove(s, 0)).toEqual({ type: 'mortgage', space: 9 });
  });

  it('declares bankruptcy at once when selling everything cannot cover the debt', () => {
    let s = own(own(game(3, { cash: [100, 1500, 1500], pos: [29, 0, 0] }), 1, 31, 4), 0, 1, 1);
    s = play(s, 0, { type: 'roll' }, dice(1, 1)); // HKG hotel: 1040
    expect(botMove(s, 0)).toEqual({ type: 'bankrupt' });
  });

  it('values a mortgaged city at its price less the loan, and never breaks up its own group', () => {
    const s = own(own(own(start(2), 0, 1, 0, true), 0, 13), 1, 4);
    // 60 cash for a mortgaged Hanoi (worth 60 - 33 = 27 to whoever takes it): fair for seat 1? It pays 60 for 27: decline.
    const bad = play({ ...s, current: 0 }, 0, { type: 'offer', to: 1, give: [1], get: [], cash: -60 });
    expect(botMove(bad, 1)).toEqual({ type: 'decline' });
    const ok = play({ ...s, current: 0 }, 0, { type: 'offer', to: 1, give: [1], get: [], cash: -20 });
    expect(botMove(ok, 1)).toEqual({ type: 'accept' });
    const group = own(own(own(start(2), 1, 9), 1, 10), 1, 11);
    const breakUp = play(group, 0, { type: 'offer', to: 1, give: [], get: [9], cash: 600 });
    expect(botMove(breakUp, 1)).toEqual({ type: 'decline' });
  });

  it('flies from the airport to a good space, never onto a big toll', () => {
    let s = game(3, { pos: [24, 0, 0], tour: [true, false, false] });
    for (const c of CITIES) if (c !== 31) s = own(s, 1, c, 4);
    const a = botMove(s, 0);
    expect(a.type).toBe('fly');
    if (a.type === 'fly') expect(s.lands[a.to]?.owner ?? -1).not.toBe(1);
  });
});

describe('the contract', () => {
  it('hides the golden key deck order and nothing else', () => {
    const s = play(start(3), 0, { type: 'roll' }, dice(1, 1));
    for (const seat of [-1, 0, 1, 2]) {
      const v = engine.view(s, seat);
      expect(v).not.toHaveProperty('deck');
      expect(JSON.stringify(v)).not.toContain(JSON.stringify(s.deck));
      expect(JSON.stringify(v)).not.toContain(JSON.stringify(s.deck.slice(0, 4)).slice(1, -1));
      expect(v.deckCount).toBe(s.deck.length);
      expect(v.cash).toEqual(s.cash);
      expect(v.me).toBe(seat);
    }
  });

  it('refuses junk, moves out of turn and moves from the wrong phase', () => {
    const s = start(3);
    for (const junk of [null, 42, 'roll', [], {}, { type: 7 }, { type: 'nope' }]) expect(refuse(s, 0, junk)).not.toBe('accepted');
    expect(refuse(s, 1, { type: 'roll' })).toBe('not-your-turn');
    expect(refuse(s, 0, { type: 'buy' })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'fly', to: 3 })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'end' })).toBe('bad-action');
  });

  it('never changes the state it was given', () => {
    const s = own(start(3), 0, 4, 1);
    const before = JSON.stringify(s);
    for (const a of [{ type: 'roll' }, { type: 'sell', space: 4 }, { type: 'mortgage', space: 4 }, { type: 'offer', to: 1, give: [], get: [], cash: 0 }]) engine.act(s, 0, a, ctx());
    expect(JSON.stringify(s)).toBe(before);
  });

  it('the books balance: start money + bank flows = cash + fund', () => {
    const s = { ...start(3), fund: 5 };
    expect(engine.check!(s)).toMatch(/money not conserved/);
  });

  it('sanitizes host options', () => {
    expect(engine.options.sanitize({ rounds: 30 }, { rounds: 20 }, 4)).toEqual({ rounds: 30 });
    expect(engine.options.sanitize({ rounds: 0 }, { rounds: 20 }, 4)).toEqual({ rounds: 0 });
    expect(engine.options.sanitize({ rounds: 7 }, { rounds: 20 }, 4)).toEqual({ rounds: 20 });
    expect(engine.options.sanitize(null, { rounds: 10 }, 4)).toEqual({ rounds: 10 });
  });

  it('the computer always has a legal move', () => {
    const random = seeded('bot');
    for (let g = 0; g < 30; g++) {
      let s = engine.setup(players(2 + (g % 5)), { rounds: 10 }, { random, now: 0 });
      while (!engine.result(s)) {
        const seat = engine.pending(s)[0];
        const out = engine.act(s, seat, engine.bot(s, seat, { random, now: 0 }), { random, now: 0 });
        expect(out.ok).toBe(true);
        if (out.ok) s = out.state;
      }
    }
  });

  it('owes go to the right place', () => {
    expect([BANK, TO_FUND]).toEqual([-1, -2]);
  });
});
