import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, auditTarget, worthOf } from '../engine.ts';
import { FUND, SPACES, START_CASH, cityAt, mortgageValue } from '../engine/board.ts';
import { readBeat, splitBeat } from '../ui/motion.ts';

/**
 * The tax office (국세청 출동): the one richest player landing on the charity fund takes nothing and pays
 * the fund's amount into it. A tie for first takes the fund as usual; an empty fund does nothing; a bill
 * they cannot pay is an ordinary debt.
 */
const dice = (...faces: number[]) => {
  const fallback = seeded('t');
  let i = 0;
  return { random: () => (i < faces.length ? (faces[i++] - 1) / 6 + 0.01 : fallback()), now: 0 };
};
const ctx = () => ({ random: seeded('t'), now: 0 });
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
const game = (n: number, patch: Partial<State> = {}): State => {
  const s = { ...engine.setup(players(n), { rounds: 20 }, ctx()), ...patch };
  return { ...s, bankNet: s.cash.reduce((a, b) => a + b, 0) + s.fund - s.startMoney };
};
const play = (s: State, seat: number, action: Action, c = ctx()): State => {
  const out = engine.act(s, seat, action, c);
  if (!out.ok) throw new Error(`${out.error} for ${JSON.stringify(action)}`);
  const problem = engine.check!(out.state);
  if (problem) throw new Error(problem);
  return out.state;
};
/** Seat 0 rolls 1 + 3 from four spaces before the fund. */
const landOnFund = (s: State) => play({ ...s, pos: [(FUND - 4 + SPACES) % SPACES, ...s.pos.slice(1)] }, 0, { type: 'roll' }, dice(1, 3));

describe('the tax office on the charity fund', () => {
  it('the one richest player pays the fund amount into the fund instead of taking it', () => {
    const s = landOnFund(game(3, { fund: 300, cash: [START_CASH + 100, START_CASH, START_CASH] }));
    expect(s.pos[0]).toBe(FUND);
    expect(s.cash[0]).toBe(START_CASH + 100 - 300);
    expect(s.fund).toBe(600);
    expect(s.phase).toBe('done');
    const lines = s.log.slice(-2).map((e) => [e.k, e.s, e.a]);
    expect(lines).toEqual([
      ['audit', 0, 300],
      ['pay-audit', 0, 300],
    ]);
  });

  it('counts total worth, not cash: cities make a player the richest', () => {
    const city = cityAt('OSL');
    let s = game(2, { fund: 200, cash: [START_CASH - 100, START_CASH] });
    s = { ...s, lands: s.lands.map((l, i) => (i === city ? { owner: 0, level: 0, mortgaged: false } : l)) };
    expect(worthOf(s.cash, s.lands, 0)).toBeGreaterThan(worthOf(s.cash, s.lands, 1));
    s = landOnFund(s);
    expect(s.cash[0]).toBe(START_CASH - 100 - 200);
    expect(s.fund).toBe(400);
  });

  it('a tie for first takes the fund as usual', () => {
    const s = landOnFund(game(3, { fund: 300, cash: [START_CASH, START_CASH, START_CASH - 300] }));
    expect(s.cash[0]).toBe(START_CASH + 300);
    expect(s.fund).toBe(0);
    expect(s.log.some((e) => e.k === 'audit')).toBe(false);
  });

  it('an empty fund: nothing happens, not even for the richest', () => {
    const s = landOnFund(game(2, { fund: 0, cash: [START_CASH + 500, START_CASH - 500] }));
    expect(s.cash[0]).toBe(START_CASH + 500);
    expect(s.fund).toBe(0);
    expect(s.log.some((e) => e.k === 'audit')).toBe(false);
    expect(s.phase).toBe('done');
  });

  it('a bill they cannot pay from cash is an ordinary debt: mortgage, then pay', () => {
    const city = cityAt('OSL');
    const cash = 310 - mortgageValue(city); // short of 300 in cash, enough with the city mortgaged
    let s = game(2, { fund: 300, cash: [cash, 50] });
    s = { ...s, lands: s.lands.map((l, i) => (i === city ? { owner: 0, level: 0, mortgaged: false } : l)) };
    s = landOnFund(s);
    expect(s.phase).toBe('debt');
    expect(s.debts).toEqual([{ from: 0, to: -2, amount: 300, why: 'audit', space: FUND }]);
    expect(engine.pending(s)).toEqual([0]);
    s = play(s, 0, { type: 'mortgage', space: city });
    s = play(s, 0, { type: 'pay' });
    expect(s.cash[0]).toBe(10);
    expect(s.fund).toBe(600);
    expect(s.phase).toBe('done');
  });

  it('a bill they cannot pay at all bankrupts them, the fund keeps what selling raised', () => {
    let s = game(2, { fund: 300, cash: [200, 100] });
    s = landOnFund(s);
    expect(s.phase).toBe('debt');
    s = play(s, 0, { type: 'bankrupt' });
    expect(s.out[0]).toBe(true);
    expect(s.fund).toBe(500);
  });

  it('auditTarget: the single richest live seat, -1 on a tie', () => {
    expect(auditTarget([500, 300, 200], [false, false, false])).toBe(0);
    expect(auditTarget([500, 500, 200], [false, false, false])).toBe(-1);
    expect(auditTarget([900, 500, 200], [true, false, false])).toBe(1);
    expect(auditTarget([0, 0], [false, false])).toBe(-1);
  });

  it('the screen reads the raid and the money going into the fund, after the pawn arrives', () => {
    const before = game(3, { fund: 300, cash: [START_CASH + 100, START_CASH, START_CASH] });
    const after = landOnFund(before);
    const beat = readBeat(engine.view(before, 1), engine.view(after, 1), before.seq)!;
    expect(beat.raids).toEqual([{ n: expect.any(Number), s: 0, a: 300, sp: FUND }]);
    expect(beat.flows).toContainEqual(expect.objectContaining({ from: 0, to: 'fund', amount: 300, why: 'audit' }));
    const { arrival } = splitBeat(beat);
    expect(arrival?.raids).toHaveLength(1);
  });
});
