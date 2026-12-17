import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, BANK, TO_FUND, bankSaleValue, botMove, liquidation, toll, worthOf } from '../engine.ts';
import {
  BOARD,
  CARDS,
  CITIES,
  FUND,
  GROUPS,
  ISLAND,
  ISLAND_FINE,
  KEY_SPACES,
  PASS_CARD,
  SALARY,
  SIDE,
  SPACES,
  START,
  START_CASH,
  TAX,
  TAX_SPACES,
  TOUR,
  bankLandValue,
  baseToll,
  cityAt,
  isCity,
  mortgageValue,
  redeemCost,
  sellValue,
} from '../engine/board.ts';

/** A ctx whose dice come up as given (pairs in order), then random. */
const dice = (...faces: number[]) => {
  const fallback = seeded('t');
  let i = 0;
  return { random: () => (i < faces.length ? (faces[i++] - 1) / 6 + 0.01 : fallback()), now: 0 };
};
/** Two dice that add up to `n` (3..11) and are not doubles. */
const roll = (n: number) => {
  if (n < 3 || n > 11) throw new Error(`no non-doubles roll makes ${n}`);
  return n <= 7 ? dice(1, n - 1) : dice(n - 6, 6);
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

/* Spaces and sums are found from the board, so a new layout or price list does not break the tests. */

/** The space `steps` before `space` (wrapping round past Start). */
const back = (space: number, steps: number) => (space - steps + SPACES) % SPACES;
/** The first city one roll (3..11, no doubles) from Start. */
const NEAR = CITIES.find((c) => c >= 3 && c <= 11)!;
/** The dearest city on the board (the last one, if prices tie). */
const DEAREST = CITIES.reduce((a, c) => (BOARD[c].price! >= BOARD[a].price! ? c : a));
/** The group of the dearest city. */
const TOP_GROUP = GROUPS[BOARD[DEAREST].group!];
/** The first colour group of three cities, and of two. */
const TRIO = GROUPS.find((g) => g.length === 3)!;
const PAIR = GROUPS.find((g) => g.length === 2)!;
/** The first golden key space. */
const KEY = KEY_SPACES[0];
/** A money card's amount. */
const amount = (id: number) => (CARDS[id] as { amount: number }).amount;

describe('the board and the deck', () => {
  it('has 40 spaces, corners in place, 32 cities in 12 groups each on one side, 2 key spaces, 2 taxes and 32 golden keys', () => {
    expect(SPACES).toBe(4 * SIDE);
    expect(BOARD).toHaveLength(40);
    expect([START, ISLAND, FUND, TOUR]).toEqual([0, SIDE, 2 * SIDE, 3 * SIDE]);
    expect([0, 1, 2, 3].map((k) => BOARD[k * SIDE].kind)).toEqual(['start', 'island', 'fund', 'tour']);
    expect(CITIES).toHaveLength(32);
    expect(GROUPS.map((g) => g.length)).toEqual([2, 3, 3, 3, 3, 2, 3, 3, 2, 3, 3, 2]);
    // Every group sits on one side of the board (side k runs from corner k × SIDE up to the next corner).
    for (const g of GROUPS) expect(new Set(g.map((c) => Math.floor(c / SIDE))).size).toBe(1);
    expect(KEY_SPACES).toHaveLength(2);
    expect(TAX_SPACES).toHaveLength(2);
    // Every side has eight cities and one space to dodge: the keys on opposite sides, the taxes on the other two.
    expect([0, 1, 2, 3].map((k) => CITIES.filter((c) => Math.floor(c / SIDE) === k).length)).toEqual([8, 8, 8, 8]);
    expect([...KEY_SPACES, ...TAX_SPACES].map((x) => Math.floor(x / SIDE)).sort()).toEqual([0, 1, 2, 3]);
    expect(Math.floor(KEY_SPACES[1] / SIDE) - Math.floor(KEY_SPACES[0] / SIDE)).toBe(2);
    expect(CARDS).toHaveLength(32);
    expect(new Set(CITIES.map((c) => BOARD[c].code)).size).toBe(CITIES.length);
    // Moving cards never chain: no golden key faces another (17 flies across), none is three past the island (12 goes back 3).
    for (const k of KEY_SPACES) {
      expect(BOARD[(k + SPACES / 2) % SPACES].kind, `across from ${k}`).not.toBe('key');
      expect(BOARD[back(k, 3)].kind, `3 back from ${k}`).not.toBe('island');
    }
    // Prices never fall along the board.
    for (let i = 1; i < CITIES.length; i++) expect(BOARD[CITIES[i]].price!).toBeGreaterThanOrEqual(BOARD[CITIES[i - 1]].price!);
  });

  it('sets up the smallest and largest table', () => {
    for (const n of [2, 6]) {
      const s = start(n);
      expect(s.cash).toEqual(Array(n).fill(START_CASH));
      expect(s.pos).toEqual(Array(n).fill(START));
      expect(engine.pending(s)).toEqual([0]);
      expect([...s.deck].sort((a, b) => a - b)).toEqual(CARDS.map((_, i) => i));
      expect(engine.check!(s)).toBeNull();
    }
  });
});

describe('moving', () => {
  it('rolls and moves, then waits for the end of the turn', () => {
    let s = play(start(3), 0, { type: 'roll' }, roll(NEAR));
    expect(s.pos[0]).toBe(NEAR);
    expect(s.phase).toBe('buy');
    s = play(s, 0, { type: 'skip' });
    expect(s.phase).toBe('done');
    s = play(s, 0, { type: 'end' });
    expect(s.current).toBe(1);
    expect(engine.pending(s)).toEqual([1]);
  });

  it('pays the salary for passing Start, and for landing on it', () => {
    // Three spaces before Start, a roll round past it onto the first golden key (card 1: a plain dividend).
    let s = topCard(game(2, { pos: [back(START, 3), 0] }), 1);
    s = play(s, 0, { type: 'roll' }, roll(3 + KEY));
    expect(s.pos[0]).toBe(KEY);
    expect(s.log.some((e) => e.k === 'salary' && e.s === 0)).toBe(true);
    let t = game(2, { pos: [back(START, 5), 0] });
    t = play(t, 0, { type: 'roll' }, roll(5)); // five spaces before Start + 5 → Start
    expect(t.pos[0]).toBe(START);
    expect(t.cash[0]).toBe(START_CASH + SALARY);
  });

  it('rolls again after doubles, and three doubles send you to the island without moving', () => {
    // Two doubles from Start that each land on a city.
    const faces = [1, 2, 3, 4, 5, 6];
    const a = faces.find((x) => isCity(2 * x) && faces.some((y) => isCity(2 * x + 2 * y)))!;
    const b = faces.find((y) => isCity(2 * a + 2 * y))!;
    let s = play(start(2), 0, { type: 'roll' }, dice(a, a)); // to a city
    expect(s.again).toBe(true);
    s = play(s, 0, { type: 'skip' });
    expect(s.phase).toBe('roll');
    s = play(s, 0, { type: 'roll' }, dice(b, b)); // to another city
    s = play(s, 0, { type: 'skip' });
    expect(s.phase).toBe('roll');
    const before = s.pos[0];
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    expect(before).toBe(2 * a + 2 * b);
    expect(s.pos[0]).toBe(ISLAND);
    expect(s.island[0]).toBe(0);
    expect(s.phase).toBe('done');
  });
});

describe('cities', () => {
  it('buys without building that turn, then builds step by step up to a hotel on the next visit', () => {
    const { price, house } = BOARD[NEAR];
    let s = play(start(2), 0, { type: 'roll' }, roll(NEAR)); // the first city a roll can reach
    s = play(s, 0, { type: 'buy' });
    expect(s.lands[NEAR]).toEqual({ owner: 0, level: 0, mortgaged: false });
    expect(s.cash[0]).toBe(START_CASH - price!);
    expect(s.phase).toBe('done'); // no building on the turn you buy
    expect(refuse(s, 0, { type: 'build' })).toBe('bad-action');
    s = play({ ...s, pos: [START, START] }, 0, { type: 'end' }); // back to Start (no salary: nobody passes it here)
    s = play(s, 1, { type: 'roll' }, roll(CITIES.find((c) => c >= 3 && c <= 11 && c !== NEAR)!)); // seat 1 onto another city
    while (s.phase !== 'done') s = play(s, 1, botMove(s, 1));
    s = play(s, 1, { type: 'end' });
    s = play(s, 0, { type: 'roll' }, roll(NEAR)); // back on the same city
    expect(s.phase).toBe('build');
    for (let i = 1; i <= 4; i++) s = play(s, 0, { type: 'build' });
    expect(s.lands[NEAR]!.level).toBe(4);
    expect(s.cash[0]).toBe(START_CASH - price! - 4 * house!);
    expect(s.phase).toBe('done'); // a hotel is the top step
  });

  it('refuses buying without the cash', () => {
    const s = play(game(2, { cash: [BOARD[NEAR].price! - 1, START_CASH] }), 0, { type: 'roll' }, roll(NEAR));
    expect(refuse(s, 0, { type: 'buy' })).toBe('no-cash');
    expect(engine.legalActions!(s, 0)).not.toContainEqual({ type: 'buy' });
    expect(botMove(s, 0)).toEqual({ type: 'skip' });
  });

  it('charges tolls by level, doubles them for a whole group, and none when mortgaged', () => {
    const [a, b, c] = TRIO;
    let lands = own(start(2), 1, a, 2).lands;
    expect(toll(lands, a)).toBe(baseToll(a, 2)); // price/10 × TOLL_MULT[2]
    lands = own(own({ ...start(2), lands }, 1, b), 1, c).lands;
    expect(toll(lands, a)).toBe(2 * baseToll(a, 2)); // whole group doubles
    expect(toll(lands, b)).toBe(2 * baseToll(b, 0));
    lands = own({ ...start(2), lands }, 1, b, 0, true).lands;
    expect(toll(lands, b)).toBe(0);
    expect(toll(lands, a)).toBe(2 * baseToll(a, 2)); // a mortgaged city still counts for the group
  });

  it('moves the toll from the visitor to the owner', () => {
    let s = own(start(2), 1, NEAR, 1);
    s = play(s, 0, { type: 'roll' }, roll(NEAR));
    const t = baseToll(NEAR, 1);
    expect(s.cash).toEqual([START_CASH - t, START_CASH + t]);
    expect(s.phase).toBe('done');
    expect(total(s)).toBe(2 * START_CASH);
  });

  it('lets the owner build on landing on an own city, but not on a mortgaged one', () => {
    let s = play(own(start(2), 0, NEAR, 1), 0, { type: 'roll' }, roll(NEAR));
    expect(s.phase).toBe('build');
    s = play(s, 0, { type: 'build' });
    expect(s.lands[NEAR]!.level).toBe(2);
    const m = play(own(start(2), 0, NEAR, 0, true), 0, { type: 'roll' }, roll(NEAR));
    expect(m.phase).toBe('done');
  });
});

describe('selling, mortgages and debts', () => {
  it('sells buildings for half and mortgages empty cities for half, lifting for +10 %', () => {
    const [built, empty, other] = [cityAt('OSL'), cityAt('NBO'), cityAt('UIO')];
    let s = own(own(start(2), 0, built, 2), 0, empty);
    expect(refuse(s, 0, { type: 'mortgage', space: built })).toBe('has-buildings');
    s = play(s, 0, { type: 'sell', space: built });
    const sold = BOARD[built].house! / 2;
    expect(s.cash[0]).toBe(START_CASH + sold);
    s = play(s, 0, { type: 'mortgage', space: empty });
    const loan = BOARD[empty].price! / 2;
    expect(s.cash[0]).toBe(START_CASH + sold + loan);
    expect(refuse(s, 0, { type: 'mortgage', space: empty })).toBe('mortgaged');
    s = play(s, 0, { type: 'redeem', space: empty });
    expect(s.cash[0]).toBe(START_CASH + sold + loan - Math.ceil((loan * 11) / 10));
    expect(refuse(s, 0, { type: 'sell', space: empty })).toBe('no-buildings');
    expect(refuse(s, 0, { type: 'redeem', space: empty })).toBe('not-mortgaged');
    expect(refuse(s, 1, { type: 'sell', space: built })).toBe('not-your-turn');
    expect(refuse(s, 0, { type: 'mortgage', space: other })).toBe('not-owner');
    expect(refuse(s, 0, { type: 'mortgage', space: KEY })).toBe('bad-action');
  });

  it('waits for a player who cannot pay to raise money, then pays', () => {
    const osl = cityAt('OSL');
    const t = baseToll(NEAR, 1);
    let s = own(own(game(2, { cash: [t - 10, START_CASH] }), 1, NEAR, 1), 0, osl);
    s = play(s, 0, { type: 'roll' }, roll(NEAR)); // owes the toll, 10 short
    expect(s.phase).toBe('debt');
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'pay' })).toBe('no-cash');
    expect(refuse(s, 0, { type: 'bankrupt' })).toBe('can-pay');
    expect(refuse(s, 0, { type: 'redeem', space: osl })).toBe('not-now');
    expect(botMove(s, 0)).toEqual({ type: 'mortgage', space: osl });
    s = play(s, 0, { type: 'mortgage', space: osl });
    s = play(s, 0, { type: 'pay' });
    expect(s.cash).toEqual([t - 10 + mortgageValue(osl) - t, START_CASH + t]);
    expect(s.phase).toBe('done');
  });

  it('bankrupts a player who cannot cover the debt: the creditor gets what selling raises, the cities go back to the bank (playing on)', () => {
    const [han, lim] = [cityAt('HAN'), cityAt('LIM')];
    let s = own(own(own(game(3, { cash: [100, START_CASH, START_CASH], bankruptEnds: false }), 1, DEAREST, 4), 0, han, 1), 0, lim, 0, true);
    s = { ...s, pos: [back(DEAREST, 2), 0, 0], passHolder: 0, deck: s.deck.filter((c) => c !== PASS_CARD) };
    const before = total(s) - s.bankNet;
    s = play(s, 0, { type: 'roll' }, dice(1, 1)); // onto the dearest city, with a hotel
    const debt = baseToll(DEAREST, 4);
    expect(s.debts[0]).toMatchObject({ from: 0, to: 1, amount: debt });
    const raised = 100 + sellValue(han) + bankLandValue(han) + bankLandValue(lim) - mortgageValue(lim); // cash, HAN and its house sold, LIM sold less its loan
    expect(raised).toBeLessThan(debt);
    expect(liquidation(s, 0)).toBe(raised);
    expect(engine.legalActions!(s, 0)).toContainEqual({ type: 'bankrupt' });
    s = play(s, 0, { type: 'bankrupt' });
    expect(s.out[0]).toBe(true);
    expect(s.cash[0]).toBe(0);
    expect(s.cash[1]).toBe(START_CASH + raised);
    expect(s.lands[han]).toEqual({ owner: -1, level: 0, mortgaged: false });
    expect(s.lands[lim]).toEqual({ owner: -1, level: 0, mortgaged: false });
    expect(s.passHolder).toBe(-1);
    expect(s.deck).toContain(PASS_CARD);
    expect(s.current).toBe(1);
    expect(s.phase).toBe('roll');
    expect(total(s) - s.bankNet).toBe(before);
  });

  it('sells a city to the bank: the land at three quarters of its price, less the loan, buildings at half', () => {
    const [built, empty, pawned] = [cityAt('OSL'), cityAt('NBO'), cityAt('KRK')];
    let s = own(own(own(start(2), 0, built, 2), 0, empty), 0, pawned, 0, true);
    const land = (c: number) => (BOARD[c].price! * 3) / 4;
    expect(bankSaleValue(s, empty)).toBe(land(empty));
    expect(bankSaleValue(s, built)).toBe(land(built) + 2 * sellValue(built));
    expect(bankSaleValue(s, pawned)).toBe(land(pawned) - mortgageValue(pawned));
    expect(bankSaleValue(s, cityAt('HAN'))).toBe(0); // not owned
    // Liquidation: everything sold to the bank (more than mortgaging), so the bankruptcy test counts it.
    expect(liquidation(s, 0)).toBe(START_CASH + bankSaleValue(s, empty) + bankSaleValue(s, built) + bankSaleValue(s, pawned));
    expect(refuse(s, 1, { type: 'sellCity', space: empty })).toBe('not-your-turn');
    expect(refuse(s, 0, { type: 'sellCity', space: cityAt('HAN') })).toBe('not-owner');
    s = play(s, 0, { type: 'sellCity', space: built });
    s = play(s, 0, { type: 'sellCity', space: pawned });
    expect(s.cash[0]).toBe(START_CASH + land(built) + 2 * sellValue(built) + land(pawned) - mortgageValue(pawned));
    expect(s.lands[built]).toEqual({ owner: -1, level: 0, mortgaged: false });
    expect(s.lands[pawned]).toEqual({ owner: -1, level: 0, mortgaged: false });
    // Back on the market at full price: the seller may buy it again on landing (always dearer than the sale paid).
    s = { ...s, pos: [back(built, 4), 0] };
    s = play(s, 0, { type: 'roll' }, roll(4));
    expect(s.phase).toBe('buy');
    s = play(s, 0, { type: 'buy' });
    expect(s.lands[built]).toEqual({ owner: 0, level: 0, mortgaged: false });
  });

  it('a debtor sells to the bank instead of going bankrupt, and the computer mortgages first', () => {
    const [cheap, dear, rival] = [cityAt('HAN'), cityAt('OSL'), cityAt('KRK')];
    const debt = baseToll(rival, 2);
    let s = own(own(own(game(3, { cash: [100, START_CASH, START_CASH] }), 1, rival, 2), 0, cheap), 0, dear, 0, true);
    s = { ...s, pos: [back(rival, 4), 0, 0] };
    s = play(s, 0, { type: 'roll' }, roll(4));
    expect(s.phase).toBe('debt');
    // Today's rules: cash and one mortgage fall short, so this would be bankruptcy; selling to the bank covers it.
    expect(100 + mortgageValue(cheap)).toBeLessThan(debt);
    expect(liquidation(s, 0)).toBeGreaterThanOrEqual(debt);
    expect(refuse(s, 0, { type: 'bankrupt' })).toBe('can-pay');
    expect(engine.legalActions!(s, 0)).toContainEqual({ type: 'sellCity', space: dear });
    expect(botMove(s, 0)).toEqual({ type: 'mortgage', space: cheap }); // the cheapest coin first
    s = play(s, 0, { type: 'mortgage', space: cheap });
    expect(botMove(s, 0).type).toBe('sellCity');
    while (s.phase === 'debt') s = play(s, 0, botMove(s, 0));
    expect(s.out[0]).toBe(false);
    expect(s.cash[1]).toBe(START_CASH + debt);
  });

  it('bankruptcy pays the creditor what selling them raises', () => {
    const han = cityAt('HAN');
    let s = own(own(game(3, { cash: [10, START_CASH, START_CASH], bankruptEnds: false }), 1, DEAREST, 4), 0, han, 1);
    s = { ...s, pos: [back(DEAREST, 4), 0, 0] };
    s = play(s, 0, { type: 'roll' }, roll(4));
    const raised = 10 + (BOARD[han].price! * 3) / 4 + sellValue(han);
    expect(liquidation(s, 0)).toBe(raised);
    s = play(s, 0, { type: 'bankrupt' });
    expect(s.cash[1]).toBe(START_CASH + raised);
  });

  it('ends the game when only one player is left (playing on)', () => {
    let s = own(game(2, { cash: [10, START_CASH], pos: [back(DEAREST, 2), 0], bankruptEnds: false }), 1, DEAREST, 4);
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
    expect(s.fund).toBe(ISLAND_FINE);
    expect(s.cash[0]).toBe(START_CASH - ISLAND_FINE);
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
    let s = topCard(game(2, { pos: [ISLAND, 0], island: [0, -1] }), 1); // card 1 (a plain dividend) in case a roll ends on a key
    const off = play(s, 0, { type: 'roll' }, dice(2, 2));
    expect(off.pos[0]).toBe(ISLAND + 4);
    expect(off.again).toBe(false);
    s = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect([s.pos[0], s.island[0], s.phase]).toEqual([ISLAND, 1, 'done']);
    let last = topCard(game(2, { pos: [ISLAND, 0], island: [2, -1] }), 1); // card 1 (a plain dividend) in case it ends on a key
    last = play(last, 0, { type: 'roll' }, dice(1, 2));
    expect([last.pos[0], last.island[0]]).toEqual([ISLAND + 3, -1]);
  });

  it('landing on the island strands you', () => {
    const s = play(game(2, { pos: [back(ISLAND, 3), 0] }), 0, { type: 'roll' }, dice(1, 2));
    expect([s.pos[0], s.island[0]]).toEqual([ISLAND, 0]);
  });

  it('world tour: fly anywhere next turn, the salary when passing Start', () => {
    let s = play(game(2, { pos: [back(TOUR, 3), 0] }), 0, { type: 'roll' }, dice(1, 2));
    expect(s.tour[0]).toBe(true);
    s = play(s, 0, { type: 'end' });
    s = play(s, 1, { type: 'roll' }, roll(NEAR));
    s = play(s, 1, { type: 'skip' });
    s = play(s, 1, { type: 'end' });
    expect(refuse(s, 0, { type: 'roll' })).toBe('must-fly');
    expect(refuse(s, 0, { type: 'fly', to: TOUR })).toBe('bad-space');
    expect(refuse(s, 0, { type: 'fly', to: 99 })).toBe('bad-space');
    const to = CITIES.find((c) => c > ISLAND && c < TOUR)!; // a city for sale, round past Start from the airport
    s = play(s, 0, { type: 'fly', to });
    expect([s.pos[0], s.tour[0], s.phase]).toEqual([to, false, 'buy']);
    expect(s.cash[0]).toBe(START_CASH + SALARY);
  });

  it('the tax goes to the charity fund, and landing on the fund takes it all', () => {
    let s = play(game(2, { pos: [back(TAX_SPACES[0], 3), 0] }), 0, { type: 'roll' }, dice(1, 2));
    expect(s.pos[0]).toBe(TAX_SPACES[0]);
    expect(s.fund).toBe(TAX);
    // Not the richest (the tax office waits only for them: __tests__/audit.test.ts).
    s = play(game(2, { pos: [back(FUND, 4), 0], fund: 300, cash: [START_CASH - 300, START_CASH] }), 0, { type: 'roll' }, dice(1, 3));
    expect(s.fund).toBe(0);
    expect(s.cash[0]).toBe(START_CASH);
  });
});

describe('golden keys', () => {
  /** Seat 0 rolls 1 + 1 onto the first key space and draws card `id`. */
  const draw = (id: number, patch: Partial<State> = {}, n = 3) =>
    play(topCard(game(n, { pos: [back(KEY, 2), ...Array(n - 1).fill(0)], ...patch }), id), 0, { type: 'roll' }, dice(1, 1));

  it('puts the card back under the deck, and the pass in the player\'s hand', () => {
    const s = draw(1);
    expect(s.cash[0]).toBe(START_CASH + amount(1));
    expect(s.deck.at(-1)).toBe(1);
    expect(s.card).toMatchObject({ id: 1, seat: 0 });
    const p = draw(PASS_CARD);
    expect(p.passHolder).toBe(0);
    expect(p.deck).not.toContain(PASS_CARD);
  });

  it('applies each effect', () => {
    expect(draw(0).cash[0]).toBe(START_CASH + SALARY); // to Start
    expect(draw(4).fund).toBe(amount(4));
    expect(draw(6).cash[0]).toBe(START_CASH - amount(6));
    const { house, hotel } = CARDS[7] as { house: number; hotel: number };
    const [a, b] = TRIO;
    const rep = draw(7, { lands: own(own(start(3), 0, a, 2), 0, b, 4).lands }); // two houses and a hotel
    expect(rep.cash[0]).toBe(START_CASH - 2 * house - hotel);
    const gift = amount(8);
    expect(draw(8).cash).toEqual([START_CASH + 2 * gift, START_CASH - gift, START_CASH - gift]);
    const treat = amount(9);
    expect(draw(9).cash).toEqual([START_CASH - 2 * treat, START_CASH + treat, START_CASH + treat]);
    expect([draw(10).pos[0], draw(10).island[0]]).toEqual([ISLAND, 0]);
    expect(draw(12).pos[0]).toBe(back(KEY, 3));
    expect(draw(13).tour[0]).toBe(true);
    const far = draw(14); // a trip to the most expensive city
    expect([far.pos[0], far.phase]).toEqual([(CARDS[14] as { space: number }).space, 'buy']);
    expect(BOARD[far.pos[0]].price).toBe(BOARD[DEAREST].price);
    expect(draw(15, { fund: 120 }).cash[0]).toBe(START_CASH + 120);
  });

  it('ends a doubles run when the card sends you to the island', () => {
    const s = draw(10);
    expect(s.again).toBe(false);
    expect(s.phase).toBe('done');
  });

  it('a birthday makes a broke player raise money before the turn goes on', () => {
    const gift = amount(8);
    const opo = cityAt('OPO');
    const broke = gift - 10;
    let s = topCard(game(3, { pos: [back(KEY, 2), 0, 0], cash: [START_CASH, broke, START_CASH] }), 8);
    s = own(s, 1, opo);
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    expect(s.phase).toBe('debt');
    expect(engine.pending(s)).toEqual([1]);
    expect(s.cash[0]).toBe(START_CASH); // debts are settled in seat order
    s = play(s, 1, { type: 'mortgage', space: opo });
    s = play(s, 1, { type: 'pay' });
    expect(s.cash).toEqual([START_CASH + 2 * gift, broke + mortgageValue(opo) - gift, START_CASH - gift]);
    expect(engine.pending(s)).toEqual([0]);
    expect(s.phase).toBe('roll'); // doubles: seat 0 rolls again
  });
});

describe('trading', () => {
  it('offers, accepts and swaps cities and cash', () => {
    const [nbo, opo] = [cityAt('NBO'), cityAt('OPO')];
    let s = own(own(start(3), 0, nbo), 1, opo);
    s = play(s, 0, { type: 'offer', to: 1, give: [nbo], get: [opo], cash: 50 });
    expect(s.phase).toBe('trade');
    expect(engine.pending(s)).toEqual([1]);
    expect(refuse(s, 0, { type: 'roll' })).toBe('not-your-turn');
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[nbo]!.owner).toBe(1);
    expect(s.lands[opo]!.owner).toBe(0);
    expect(s.cash).toEqual([START_CASH - 50, START_CASH + 50, START_CASH]);
    expect(s.phase).toBe('roll');
    expect(s.trades).toBe(1);
  });

  it('keeps a mortgage with the city, returns on a decline, and caps offers per turn', () => {
    const [nbo, opo] = [cityAt('NBO'), cityAt('OPO')];
    let s = own(own(start(2), 0, nbo, 0, true), 1, opo);
    s = play(s, 0, { type: 'offer', to: 1, give: [nbo], get: [], cash: -20 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[nbo]).toEqual({ owner: 1, level: 0, mortgaged: true });
    expect(s.cash).toEqual([START_CASH + 20, START_CASH - 20]);
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [opo], cash: 100 });
    s = play(s, 1, { type: 'decline' });
    expect(s.lands[opo]!.owner).toBe(1);
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [opo], cash: 200 });
    s = play(s, 1, { type: 'decline' });
    expect(refuse(s, 0, { type: 'offer', to: 1, give: [], get: [opo], cash: 300 })).toBe('too-many-offers');
  });

  it('refuses bad offers', () => {
    const [nbo, opo, krk, rix] = [cityAt('NBO'), cityAt('OPO'), cityAt('KRK'), cityAt('RIX')];
    const s = own(own(own(start(3), 0, nbo), 1, opo), 1, krk, 1);
    const offer = (o: object) => refuse(s, 0, { type: 'offer', to: 1, give: [], get: [], cash: 0, ...o });
    expect(offer({ give: [nbo], to: 0 })).toBe('bad-partner');
    expect(offer({ give: [nbo], to: 7 })).toBe('bad-partner');
    expect(offer({})).toBe('empty-offer');
    expect(offer({ give: [opo] })).toBe('not-owner');
    expect(offer({ get: [rix] })).toBe('not-owner'); // nobody owns RIX
    expect(offer({ give: [nbo, nbo] })).toBe('bad-action');
    expect(offer({ give: [nbo], cash: START_CASH + 1 })).toBe('no-cash');
    expect(offer({ give: [nbo], cash: -(START_CASH + 1) })).toBe('partner-cash');
    expect(offer({ give: [nbo], cash: 1.5 })).toBe('bad-action');
    expect(offer({ give: 'x' })).toBe('bad-action');
    expect(offer({ give: [KEY] })).toBe('bad-action');
    const out = own(game(3, { out: [false, false, true], outOrder: [2], cash: [START_CASH, START_CASH, 0] }), 0, nbo);
    expect(refuse(out, 0, { type: 'offer', to: 2, give: [nbo], get: [], cash: 0 })).toBe('bad-partner');
  });

  it('the computer accepts a fair deal and never hands over a whole group', () => {
    const [mine, theirs] = PAIR; // seat 0 holds one city of a two-city group, seat 1 the other
    const opo = cityAt('OPO');
    const price = BOARD[opo].price!;
    let s = own(own(own(start(2), 0, mine), 1, theirs), 1, opo);
    const fair = play(s, 0, { type: 'offer', to: 1, give: [], get: [opo], cash: Math.ceil(price * 1.5) });
    expect(botMove(fair, 1)).toEqual({ type: 'accept' });
    const cheap = play(s, 0, { type: 'offer', to: 1, give: [], get: [opo], cash: price / 2 });
    expect(botMove(cheap, 1)).toEqual({ type: 'decline' });
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [theirs], cash: 500 }); // it would complete seat 0's group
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
    const [opo, krk] = [cityAt('OPO'), cityAt('KRK')];
    let s = own(own(start(3), 0, krk, 2), 0, opo);
    const before = worth(s);
    const book = BOARD[krk].price! + 2 * BOARD[krk].house!; // land and two houses
    const cash = book + 100;
    s = play(s, 0, { type: 'offer', to: 1, give: [krk], get: [], cash: -cash });
    expect(s.trade).toEqual({ from: 0, to: 1, give: [krk], get: [], cash: -cash });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[krk]).toEqual({ owner: 1, level: 2, mortgaged: false });
    expect(s.cash).toEqual([START_CASH + cash, START_CASH - cash, START_CASH]);
    // Worth moves with the city: land at its price, buildings at what they cost.
    expect(worth(s)).toEqual([before[0] + cash - book, before[1] - cash + book, before[2]]);
    expect(toll(s.lands, krk)).toBe(baseToll(krk, 2));
    expect(s.log.at(-1)).toMatchObject({ k: 'traded', s: 0, to: 1, a: -cash });
  });

  it('buys a built city and swaps built cities both ways in one offer', () => {
    const [osl, muc, zrh] = [cityAt('OSL'), cityAt('MUC'), cityAt('ZRH')];
    let s = own(own(own(start(2), 0, osl, 4), 1, muc, 1), 1, zrh);
    const before = worth(s).reduce((a, b) => a + b, 0);
    s = play(s, 0, { type: 'offer', to: 1, give: [osl], get: [muc, zrh], cash: 100 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[osl]).toEqual({ owner: 1, level: 4, mortgaged: false });
    expect(s.lands[muc]).toEqual({ owner: 0, level: 1, mortgaged: false });
    expect(s.lands[zrh]).toEqual({ owner: 0, level: 0, mortgaged: false });
    expect(s.cash).toEqual([START_CASH - 100, START_CASH + 100]);
    expect(worth(s).reduce((a, b) => a + b, 0)).toBe(before); // nothing made or lost, only moved
    expect(liquidation(s, 1)).toBe(START_CASH + 100 + 4 * sellValue(osl) + bankLandValue(osl)); // the hotel can be sold by its new owner
    s = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect(s.lands[muc]!.level).toBe(1);
  });

  it('whole-group doubling follows the owner', () => {
    const [a, b, c] = TRIO;
    let s = own(own(own(start(2), 0, a, 2), 0, b), 1, c, 3);
    expect(toll(s.lands, c)).toBe(baseToll(c, 3));
    expect(toll(s.lands, a)).toBe(baseToll(a, 2));
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [c], cash: 500 });
    s = play(s, 1, { type: 'accept' });
    expect(s.lands[c]).toEqual({ owner: 0, level: 3, mortgaged: false });
    expect(toll(s.lands, c)).toBe(baseToll(c, 3) * 2);
    expect(toll(s.lands, a)).toBe(baseToll(a, 2) * 2);
  });

  it('still refuses what cannot be traded or paid, and counts built-city offers against the turn', () => {
    const [krk, vie, mel] = [cityAt('KRK'), cityAt('VIE'), cityAt('MEL')];
    const s = own(own(own(start(3), 0, krk, 3), 1, vie, 4), 2, mel, 2);
    const offer = (o: object) => refuse(s, 0, { type: 'offer', to: 1, give: [], get: [], cash: 0, ...o });
    expect(offer({ get: [mel] })).toBe('not-owner'); // seat 2's built city cannot be asked of seat 1
    expect(offer({ give: [vie] })).toBe('not-owner');
    expect(offer({ get: [vie], cash: START_CASH + 1 })).toBe('no-cash');
    expect(offer({ give: [krk], cash: -(START_CASH + 1) })).toBe('partner-cash');
    expect(refuse(s, 0, { type: 'mortgage', space: krk })).toBe('has-buildings'); // a built city is never mortgaged, so a traded one never carries both
    const gone = own(game(3, { out: [false, false, true], outOrder: [2], cash: [START_CASH, START_CASH, 0] }), 0, krk, 2);
    expect(refuse(gone, 0, { type: 'offer', to: 2, give: [krk], get: [], cash: 0 })).toBe('bad-partner');
    let t = s;
    for (let i = 0; i < 3; i++) t = play(play(t, 0, { type: 'offer', to: 1, give: [krk], get: [], cash: -1 }), 1, { type: 'decline' });
    expect(refuse(t, 0, { type: 'offer', to: 1, give: [krk], get: [], cash: -1 })).toBe('too-many-offers');
    expect(t.lands[krk]).toEqual({ owner: 0, level: 3, mortgaged: false });
    expect(engine.legalActions!(play(s, 0, { type: 'offer', to: 1, give: [krk], get: [vie], cash: 0 }), 1)).toContainEqual({ type: 'accept' });
  });

  it('the computer prices buildings and tolls: it neither gives a hotel away nor refuses a fair price', () => {
    const [han, vie, yul] = [cityAt('HAN'), cityAt('VIE'), cityAt('YUL')];
    const purse = 2500; // cash enough that neither side's means cap the price
    const rich = () => game(3, { cash: [purse, purse, purse] });
    const s = own(own(own(rich(), 0, han), 1, vie, 4), 1, yul); // seat 1 (computer) has a hotel in VIE
    const book = BOARD[vie].price! + 4 * BOARD[vie].house!;
    const ask = limit(s, { to: 1, give: [], get: [vie] }, 0, 1);
    expect(ask).toBeGreaterThan(book); // more than land and buildings: the hotel's toll is lost to it
    expect(ask).toBeLessThan(book + 2 * toll(s.lands, vie)); // but a price a player can pay
    const cheap = play(s, 0, { type: 'offer', to: 1, give: [], get: [vie], cash: book });
    expect(botMove(cheap, 1)).toEqual({ type: 'decline' });
    const fair = play(s, 0, { type: 'offer', to: 1, give: [], get: [vie], cash: ask });
    expect(botMove(fair, 1)).toEqual({ type: 'accept' });
    // Selling it a built city: it pays for land, buildings and the toll it will collect, within its means.
    const mine = own(rich(), 0, vie, 3);
    const bid = limit(mine, { to: 1, give: [vie], get: [] }, 0, -1);
    expect(bid).toBeGreaterThanOrEqual(BOARD[vie].price! + 3 * BOARD[vie].house!);
    expect(bid).toBeLessThanOrEqual(purse - 100); // it keeps its cash reserve
    expect(limit(own(rich(), 0, vie), { to: 1, give: [vie], get: [] }, 0, -1)).toBeLessThan(bid); // the buildings count
  });

  it('cannot be farmed: selling a built city to the computer and buying it back costs money', () => {
    for (const [space, level] of [
      [cityAt('VIE'), 4],
      [cityAt('KRK'), 2],
      [DEAREST, 1],
      [cityAt('NBO'), 0],
    ]) {
      let s = own(start(3), 0, space, level);
      const bid = limit(s, { to: 1, give: [space], get: [] }, 0, -1);
      s = play(play(s, 0, { type: 'offer', to: 1, give: [space], get: [], cash: -bid }), 1, { type: 'accept' });
      const ask = limit(s, { to: 1, give: [], get: [space] }, 0, 1);
      expect(ask, `space ${space}`).toBeGreaterThanOrEqual(bid);
    }
  });

  it('the computer offers to buy a built city that completes its group, at no more than it is worth', () => {
    const [a, b, c] = TRIO;
    let s = own(own(own(game(2, { current: 1, phase: 'done', round: 3 }), 1, a), 1, b), 0, c, 2);
    const m = botMove(s, 1);
    expect(m).toMatchObject({ type: 'offer', to: 0, give: [], get: [c] });
    const cash = (m as { cash: number }).cash;
    const { price, house } = BOARD[c];
    expect(cash).toBeGreaterThanOrEqual(price! + 2 * house!); // land and buildings at cost
    expect(cash).toBeLessThanOrEqual(price! * 1.5 + 2 * house!);
    s = play(play(s, 1, m), 0, { type: 'accept' });
    expect(s.lands[c]).toEqual({ owner: 1, level: 2, mortgaged: false });
    expect(engine.check!(s)).toBeNull();
  });
});

describe('the end', () => {
  it('stops after the round limit and ranks by total worth, bankrupt players last', () => {
    // Seat 0 holds the dearest city with two houses and enough cash to be worth 100 more than seat 1's starting cash.
    const held = BOARD[DEAREST].price! + 2 * BOARD[DEAREST].house!;
    const cash0 = START_CASH + 100 - held;
    let s = own(game(3, { rounds: 10, round: 10, current: 2, phase: 'done', cash: [cash0, START_CASH, 0], out: [false, false, true], outOrder: [2], bankruptEnds: false }), 0, DEAREST, 2);
    s = play(s, 2 === s.current ? 2 : 0, { type: 'end' });
    expect(s.phase).toBe('over');
    expect(s.end).toBe('rounds');
    expect(s.round).toBe(10);
    expect(worthOf(s.cash, s.lands, 0)).toBe(cash0 + held);
    const r = engine.result(s)!;
    expect(r.standings).toEqual([
      { seat: 0, rank: 1, score: START_CASH + 100 },
      { seat: 1, rank: 2, score: START_CASH },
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

  it('ends at the first bankruptcy by default: the bankrupt player is last, the others by total worth', () => {
    const near = cityAt('HAN');
    // Four players; seat 0 lands on seat 2's hotel and cannot cover it. Seats 1 and 3 hold different cash.
    let s = own(own(game(4, { cash: [10, 500, START_CASH, 1500], pos: [back(DEAREST, 2), 0, 0, 0] }), 2, DEAREST, 4), 0, near, 1);
    expect(s.bankruptEnds).toBe(true);
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    const raised = 10 + sellValue(near) + bankLandValue(near);
    expect(liquidation(s, 0)).toBeLessThan(baseToll(DEAREST, 4));
    s = play(s, 0, { type: 'bankrupt' });
    // The bankruptcy itself is as before: the creditor gets what selling raised, the cities go back to the bank.
    expect(s.out).toEqual([true, false, false, false]);
    expect(s.cash[2]).toBe(START_CASH + raised);
    expect(s.lands[near]).toEqual({ owner: -1, level: 0, mortgaged: false });
    expect(s.log.at(-1)).toMatchObject({ k: 'bankrupt', s: 0 });
    // And the game is over.
    expect(s.phase).toBe('over');
    expect(s.end).toBe('bankrupt');
    expect(engine.pending(s)).toEqual([]);
    expect(engine.legalActions!(s, 1)).toEqual([]);
    const worth = [1, 2, 3].map((i) => worthOf(s.cash, s.lands, i));
    expect(worth[1]).toBeGreaterThan(worth[2]); // seat 2: cash + the hotel city; seat 3: 1500 in cash
    expect(worth[2]).toBeGreaterThan(worth[0]);
    const r = engine.result(s)!;
    expect(r.standings).toEqual([
      { seat: 2, rank: 1, score: worth[1] },
      { seat: 3, rank: 2, score: worth[2] },
      { seat: 1, rank: 3, score: 500 },
      { seat: 0, rank: 4, score: 0, note: 'bankrupt' },
    ]);
    expect(r.reason).toEqual({ key: 'marble.why.bankrupt', params: { name: 'P0' } });
    expect(engine.view(s, 1)).toMatchObject({ phase: 'over', end: 'bankrupt', bankruptEnds: true });
  });

  it('ends at the first bankruptcy even when it is not the current player who falls', () => {
    // A birthday card: everyone else pays the drawer; seat 1 cannot.
    const id = CARDS.findIndex((c) => c.k === 'birthday');
    let s = topCard(game(3, { cash: [START_CASH, 0, START_CASH], pos: [back(KEY, 3), 0, 0] }), id);
    s = play(s, 0, { type: 'roll' }, roll(3));
    expect(s.debts[0]).toMatchObject({ from: 1, to: 0 });
    s = play(s, 1, { type: 'bankrupt' });
    expect([s.phase, s.end, s.debts]).toEqual(['over', 'bankrupt', []]);
    expect(engine.result(s)!.standings.at(-1)).toMatchObject({ seat: 1, note: 'bankrupt' });
  });

  it('the host can switch it off: play goes on after a bankruptcy', () => {
    const s = engine.setup(players(3), { rounds: 20, bankruptEnds: false }, ctx());
    expect(s.bankruptEnds).toBe(false);
    expect(engine.setup(players(3), { rounds: 20 }, ctx()).bankruptEnds).toBe(true);
  });

  it('a game saved before the option plays on after a bankruptcy, as it did', () => {
    let s = own(game(3, { cash: [10, START_CASH, START_CASH], pos: [back(DEAREST, 2), 0, 0] }), 1, DEAREST, 4);
    delete (s as Partial<State>).bankruptEnds;
    s = play(s, 0, { type: 'roll' }, dice(1, 1));
    s = play(s, 0, { type: 'bankrupt' });
    expect(s.out[0]).toBe(true);
    expect([s.phase, s.current]).toEqual(['roll', 1]);
    expect(engine.result(s)).toBeNull();
    expect(engine.view(s, 1).bankruptEnds).toBe(false);
  });

  it('the check refuses a game that goes on after a bankruptcy under the rule', () => {
    const s = game(3, { cash: [START_CASH, START_CASH, 0], out: [false, false, true], outOrder: [2] });
    expect(engine.check!(s)).toMatch(/went bankrupt but the game goes on/);
    expect(engine.check!({ ...s, bankruptEnds: false })).toBeNull();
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
  it('plays exactly as written: Oslo with two houses, whole group, Mina mortgages Hanoi and Lima and pays the doubled toll', async () => {
    // The rulebook figures its example from the price list; check those figures against the constants, then play them.
    const { example: ex } = await import('../example.ts');
    const { TOLL_MULT, cityAt, mortgageValue } = await import('../engine/board.ts');
    const [oslo, hanoi, lima] = [cityAt('OSL'), cityAt('HAN'), cityAt('LIM')];
    expect([ex.oslo, ex.hanoi, ex.lima]).toEqual([oslo, hanoi, lima]);
    expect(ex.group).toEqual([cityAt('DUB'), cityAt('VIE')]);
    expect(GROUPS[BOARD[oslo].group!]).toEqual([oslo, ...ex.group]);
    expect(ex.toll).toBe((BOARD[oslo].price! / 10) * TOLL_MULT[2] * 2);
    expect([ex.loanHanoi, ex.loanLima]).toEqual([mortgageValue(hanoi), mortgageValue(lima)]);
    // The story only works if one mortgage falls short and two are enough.
    expect(ex.cash + ex.loanHanoi).toBeLessThan(ex.toll);
    expect(ex.left).toBeGreaterThanOrEqual(0);

    // Mina is seat 0, the roll short of Oslo; Jun is seat 1 and owns Oslo (2 houses), Dublin and Vienna.
    let s = game(2, { pos: [ex.from, 0], cash: [ex.cash, START_CASH] });
    s = own(s, 1, oslo, ex.level);
    for (const c of ex.group) s = own(s, 1, c);
    s = own(own(s, 0, hanoi), 0, lima);
    s = play(s, 0, { type: 'roll' }, dice(...ex.dice));
    expect(s.pos[0]).toBe(oslo);
    expect(s.debts[0]).toMatchObject({ from: 0, to: 1, amount: ex.toll });
    s = play(s, 0, { type: 'mortgage', space: hanoi });
    expect(s.cash[0]).toBe(ex.afterHanoi);
    expect(refuse(s, 0, { type: 'pay' })).toBe('no-cash');
    s = play(s, 0, { type: 'mortgage', space: lima });
    expect(s.cash[0]).toBe(ex.afterLima);
    s = play(s, 0, { type: 'pay' });
    expect(s.cash).toEqual([ex.left, START_CASH + ex.toll]);
    expect(s.phase).toBe('roll');
  });
});

describe('the computer player', () => {
  it('buys early, but keeps enough to survive the biggest toll on the board', () => {
    const osl = cityAt('OSL');
    const buyAt = (cash: number, rival = false) => {
      let s = game(3, { pos: [osl, 0, 0], phase: 'buy', cash: [cash, START_CASH, START_CASH] });
      // The rival holds the dearest group whole, with a hotel on the dearest city (its toll doubled).
      if (rival) for (const c of TOP_GROUP) s = own(s, 1, c, c === DEAREST ? 4 : 0);
      return botMove(s, 0);
    };
    const little = BOARD[osl].price! + 150; // the price, the 100 it always keeps, and a little more
    expect(buyAt(START_CASH)).toEqual({ type: 'buy' });
    expect(buyAt(little)).toEqual({ type: 'buy' });
    // With that little in hand and nothing else it would never cover a hotel on the dearest city in a whole group.
    expect(2 * baseToll(DEAREST, 4)).toBeGreaterThan(little);
    expect(buyAt(little, true)).toEqual({ type: 'skip' });
  });

  it('raises money the cheapest way: mortgages empty cities before selling buildings', () => {
    const [built, empty] = [cityAt('OSL'), cityAt('OPO')];
    const t = baseToll(NEAR, 1);
    let s = own(own(own(game(3, { cash: [t - 10, START_CASH, START_CASH] }), 1, NEAR, 1), 0, built, 2), 0, empty);
    s = play(s, 0, { type: 'roll' }, roll(NEAR)); // owes the toll, 10 short
    expect(s.phase).toBe('debt');
    expect(botMove(s, 0)).toEqual({ type: 'mortgage', space: empty });
  });

  it('declares bankruptcy at once when selling everything cannot cover the debt', () => {
    const han = cityAt('HAN');
    let s = own(own(game(3, { cash: [100, START_CASH, START_CASH], pos: [back(DEAREST, 2), 0, 0] }), 1, DEAREST, 4), 0, han, 1);
    s = play(s, 0, { type: 'roll' }, dice(1, 1)); // a hotel on the dearest city
    expect(s.debts[0]).toMatchObject({ from: 0, to: 1, amount: baseToll(DEAREST, 4) });
    expect(liquidation(s, 0)).toBeLessThan(baseToll(DEAREST, 4));
    expect(botMove(s, 0)).toEqual({ type: 'bankrupt' });
  });

  it('values a mortgaged city at its price less the loan, and never breaks up its own group', () => {
    const han = cityAt('HAN');
    const s = own(own(own(start(2), 0, han, 0, true), 0, cityAt('OSL')), 1, cityAt('NBO'));
    // A mortgaged Hanoi is worth its price less what lifting the loan costs to whoever takes it.
    const value = BOARD[han].price! - redeemCost(han);
    // Its full price for it: seat 1 would pay more than it is worth: decline.
    const bad = play({ ...s, current: 0 }, 0, { type: 'offer', to: 1, give: [han], get: [], cash: -BOARD[han].price! });
    expect(botMove(bad, 1)).toEqual({ type: 'decline' });
    const ok = play({ ...s, current: 0 }, 0, { type: 'offer', to: 1, give: [han], get: [], cash: -Math.floor(value / 2) });
    expect(botMove(ok, 1)).toEqual({ type: 'accept' });
    const [a, b, c] = TRIO;
    const group = own(own(own(start(2), 1, a), 1, b), 1, c);
    const breakUp = play(group, 0, { type: 'offer', to: 1, give: [], get: [a], cash: 600 });
    expect(botMove(breakUp, 1)).toEqual({ type: 'decline' });
  });

  it('flies from the airport to a good space, never onto a big toll', () => {
    let s = game(3, { pos: [TOUR, 0, 0], tour: [true, false, false] });
    for (const c of CITIES) if (c !== DEAREST) s = own(s, 1, c, 4);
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
    expect(refuse(s, 0, { type: 'fly', to: CITIES[0] })).toBe('bad-action');
    expect(refuse(s, 0, { type: 'end' })).toBe('bad-action');
  });

  it('never changes the state it was given', () => {
    const s = own(start(3), 0, NEAR, 1);
    const before = JSON.stringify(s);
    for (const a of [{ type: 'roll' }, { type: 'sell', space: NEAR }, { type: 'mortgage', space: NEAR }, { type: 'offer', to: 1, give: [], get: [], cash: 0 }]) engine.act(s, 0, a, ctx());
    expect(JSON.stringify(s)).toBe(before);
  });

  it('the books balance: start money + bank flows = cash + fund', () => {
    const s = { ...start(3), fund: 5 };
    expect(engine.check!(s)).toMatch(/money not conserved/);
  });

  it('sanitizes host options', () => {
    expect(engine.options.defaults).toEqual({ rounds: 20, bankruptEnds: true });
    expect(engine.options.sanitize({ rounds: 30 }, { rounds: 20 }, 4)).toEqual({ rounds: 30, bankruptEnds: true });
    expect(engine.options.sanitize({ rounds: 0 }, { rounds: 20, bankruptEnds: false }, 4)).toEqual({ rounds: 0, bankruptEnds: false });
    expect(engine.options.sanitize({ rounds: 7, bankruptEnds: false }, { rounds: 20 }, 4)).toEqual({ rounds: 20, bankruptEnds: false });
    expect(engine.options.sanitize({ rounds: 10, bankruptEnds: 'no' }, { rounds: 20, bankruptEnds: false }, 4)).toEqual({ rounds: 10, bankruptEnds: false });
    expect(engine.options.sanitize(null, { rounds: 10 }, 4)).toEqual({ rounds: 10, bankruptEnds: true });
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
