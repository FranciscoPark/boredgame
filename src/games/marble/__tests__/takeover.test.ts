/**
 * Takeover proposals ("인수 제안"): after settling the toll on a rival's city, the lander may offer to buy that city
 * for at least its value (buildings included). The owner accepts, declines, or names a higher price once; after a
 * counter price the proposer accepts or declines. One proposal per landing, counted in the offers a turn.
 */
import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, botMove, takeoverCity, takeoverMin, tradeValue } from '../engine.ts';
import { BOARD, TRADES_PER_TURN, cityAt } from '../engine/board.ts';
import { readBeat, seenAfter } from '../ui/motion.ts';
import { takeoverSpot } from '../ui/takeoverSpot.ts';

const ctx = () => ({ random: seeded('t'), now: 0 });
/** Dice that come up x and y. */
const dice = (x: number, y: number) => {
  const faces = [x, y];
  let i = 0;
  const fallback = seeded('d');
  return { random: () => (i < faces.length ? (faces[i++] - 1) / 6 + 0.01 : fallback()), now: 0 };
};
const play = (s: State, seat: number, a: Action, c = ctx()): State => {
  const out = engine.act(s, seat, a, c);
  if (!out.ok) throw new Error(`${out.error} for ${JSON.stringify(a)}`);
  const problem = engine.check!(out.state);
  if (problem) throw new Error(problem);
  return out.state;
};
const refuse = (s: State, seat: number, a: Action) => {
  const out = engine.act(s, seat, a, ctx());
  return out.ok ? 'ok' : out.error;
};

const OPO = cityAt('OPO');
/** P1's Porto with 2 houses: its value (the lowest takeover price). */
const VALUE = BOARD[OPO].price! + 2 * BOARD[OPO].house!;

/** P1 owns Porto with 2 houses (bought from the bank); P0 rolls `x` + `y` onto it and pays the toll. */
function landed(x = 1, y = 3, patch: Partial<State> = {}): State {
  const s0 = engine.setup([0, 1, 2].map((i) => ({ name: `P${i}`, isBot: false })), { rounds: 20 }, ctx());
  const s: State = {
    ...s0,
    lands: s0.lands.map((l, i) => (i === OPO ? { owner: 1, level: 2, mortgaged: false } : l)),
    cash: s0.cash.map((c, i) => (i === 1 ? c - VALUE : c)),
    pos: [OPO - x - y, 0, 0],
    ...patch,
  };
  // Every coin outside the bank is the start money plus what the bank paid out (Porto and any patched cash).
  s.bankNet = s.cash.reduce((a, b) => a + b, 0) + s.fund - s.startMoney;
  return play(s, 0, { type: 'roll' }, dice(x, y));
}

describe('takeover proposal', () => {
  it('opens right after the toll, at least the city value, and an accept hands the city over with its buildings', () => {
    let s = landed();
    expect(s.phase).toBe('done');
    expect(s.log.at(-1)).toMatchObject({ k: 'pay-toll', s: 0, to: 1, sp: OPO });
    expect(takeoverCity(s, 0)).toBe(OPO);
    expect(takeoverMin(s, OPO)).toBe(VALUE);
    expect(refuse(s, 0, { type: 'takeover', cash: VALUE - 1 })).toBe('too-low');
    expect(refuse(s, 0, { type: 'takeover', cash: s.cash[0] + 1 })).toBe('no-cash');
    expect(refuse(s, 0, { type: 'takeover', cash: 1.5 } as unknown as Action)).toBe('bad-action');
    const before = [...s.cash];
    s = play(s, 0, { type: 'takeover', cash: VALUE });
    expect(s.phase).toBe('trade');
    expect(s.trade).toMatchObject({ from: 0, to: 1, give: [], get: [OPO], cash: VALUE, takeover: true });
    expect(s.trades).toBe(1);
    expect(engine.pending(s)).toEqual([1]);
    s = play(s, 1, { type: 'accept' });
    expect(s.phase).toBe('done');
    expect(s.lands[OPO]).toEqual({ owner: 0, level: 2, mortgaged: false });
    expect([s.cash[0], s.cash[1]]).toEqual([before[0] - VALUE, before[1] + VALUE]);
  });

  it('one per landing: after a decline the same city is closed, the turn goes on', () => {
    let s = play(play(landed(), 0, { type: 'takeover', cash: VALUE }), 1, { type: 'decline' });
    expect(s.phase).toBe('done');
    expect(s.lands[OPO]!.owner).toBe(1);
    expect(takeoverCity(s, 0)).toBe(-1);
    expect(refuse(s, 0, { type: 'takeover', cash: VALUE + 100 })).toBe('not-now');
    s = play(s, 0, { type: 'end' });
    expect(s.landed).toBe(-1);
  });

  it('after doubles before the next roll, but not after it', () => {
    const s = landed(2, 2);
    expect(s.phase).toBe('roll');
    expect(takeoverCity(s, 0)).toBe(OPO);
    const next = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect(takeoverCity(next, 0)).toBe(-1);
  });

  it('not while the toll is unpaid, nor with no offers left this turn, nor on a plain visit', () => {
    const poor = landed(1, 3, { cash: [10, 1000, 1000] });
    expect(poor.phase).toBe('debt');
    expect(refuse(poor, 0, { type: 'takeover', cash: VALUE })).not.toBe('ok');
    const spent = { ...landed(), trades: TRADES_PER_TURN };
    expect(refuse(spent, 0, { type: 'takeover', cash: VALUE })).toBe('too-many-offers');
    const fresh = engine.setup([0, 1].map((i) => ({ name: `P${i}`, isBot: false })), { rounds: 20 }, ctx());
    expect(refuse(fresh, 0, { type: 'takeover', cash: 100 })).toBe('not-now');
  });
});

describe('counter price', () => {
  const offered = () => play(landed(), 0, { type: 'takeover', cash: VALUE });

  it('the owner names a higher price once; the proposer then buys at it', () => {
    let s = offered();
    expect(refuse(s, 1, { type: 'counter', cash: VALUE })).toBe('too-low'); // not above the offer
    expect(refuse(s, 1, { type: 'counter', cash: s.cash[0] + 10 })).toBe('partner-cash');
    s = play(s, 1, { type: 'counter', cash: VALUE + 200 });
    expect(s.trade!.counter).toBe(VALUE + 200);
    expect(engine.pending(s)).toEqual([0]);
    expect(s.log.at(-1)).toMatchObject({ k: 'counter', s: 1, to: 0, sp: OPO, a: VALUE + 200 });
    expect(refuse(s, 0, { type: 'counter', cash: VALUE + 300 })).toBe('not-now'); // once, and only the owner
    const before = [...s.cash];
    s = play(s, 0, { type: 'accept' });
    expect(s.lands[OPO]!.owner).toBe(0);
    expect([s.cash[0], s.cash[1]]).toEqual([before[0] - VALUE - 200, before[1] + VALUE + 200]);
    expect(s.log.at(-1)).toMatchObject({ k: 'traded', s: 0, to: 1, a: VALUE + 200 });
  });

  it('the proposer may turn the counter price down: nothing moves', () => {
    let s = play(offered(), 1, { type: 'counter', cash: VALUE + 200 });
    const cash = [...s.cash];
    s = play(s, 0, { type: 'decline' });
    expect(s.phase).toBe('done');
    expect(s.lands[OPO]!.owner).toBe(1);
    expect(s.cash).toEqual(cash);
    expect(s.log.at(-1)).toMatchObject({ k: 'declined', s: 0, to: 1 });
  });

  it('only for takeovers, not for other offers', () => {
    const s = play(landed(), 0, { type: 'offer', to: 1, give: [], get: [OPO], cash: VALUE });
    expect(refuse(s, 1, { type: 'counter', cash: VALUE + 100 })).toBe('not-now');
  });

  it('legal actions list the takeover and the counter', () => {
    expect(engine.legalActions!(landed(), 0)).toContainEqual({ type: 'takeover', cash: VALUE });
    const s = offered();
    expect(engine.legalActions!(s, 1).map((a) => a.type).sort()).toEqual(['accept', 'counter', 'decline']);
    expect(engine.legalActions!(play(s, 1, { type: 'counter', cash: VALUE + 50 }), 0).map((a) => a.type).sort()).toEqual(['accept', 'decline']);
  });
});

describe('computer players on both sides', () => {
  it('an owner asked too little counters at the price it would take, and takes that price', () => {
    const low = play(landed(), 0, { type: 'takeover', cash: VALUE });
    const answer = botMove(low, 1);
    expect(answer.type).toBe('counter');
    const ask = (answer as { cash: number }).cash;
    expect(ask).toBeGreaterThan(VALUE);
    expect(ask % 10).toBe(0);
    // Offering what it asked is accepted straight away.
    const fair = play(landed(), 0, { type: 'takeover', cash: ask });
    expect(botMove(fair, 1)).toEqual({ type: 'accept' });
  });

  it('an owner never counters a price the proposer cannot pay: it declines', () => {
    const toll = landed().log.at(-1)!.a!;
    // After the toll the proposer has 5 more than the offer: no counter price above it fits.
    const low = play(landed(1, 3, { cash: [VALUE + toll + 5, 1500 - VALUE, 1500] }), 0, { type: 'takeover', cash: VALUE });
    expect(botMove(low, 1)).toEqual({ type: 'decline' });
  });

  it('a computer proposer buys at a counter price only if it is worth it', () => {
    const s = play(play(landed(), 0, { type: 'takeover', cash: VALUE }), 1, { type: 'counter', cash: VALUE + 10 });
    expect(botMove(s, 0).type).toBe('accept'); // the toll it saves is worth a little more
    const dear = play(play(landed(), 0, { type: 'takeover', cash: VALUE }), 1, { type: 'counter', cash: s.cash[0] });
    expect(botMove(dear, 0).type).toBe('decline'); // all its cash: no reserve left
  });
});

describe('saves and the screen', () => {
  it('a game saved before takeovers loads and goes on', () => {
    const old = landed() as Partial<State>;
    delete old.landed;
    const v = engine.view(old as State, 0);
    expect(v.landed).toBe(-1);
    expect(engine.check!(old as State)).toBeNull();
    const next = play(old as State, 0, { type: 'end' });
    expect(next.landed).toBe(-1);
  });

  it('the card shows for the lander only, with the toll just paid', () => {
    const s = landed();
    expect(takeoverSpot(engine.view(s, 0), 0)).toEqual({ city: OPO, owner: 1, paid: s.log.at(-1)!.a, n: s.log.at(-1)!.n });
    expect(takeoverSpot(engine.view(s, 1), 1)).toBeNull();
    expect(takeoverMin(engine.view(s, 0), OPO)).toBe(tradeValue(s, OPO));
  });

  it('a counter plays a counter card, and turning it down a refused card with the counter terms', () => {
    const offer = play(landed(), 0, { type: 'takeover', cash: VALUE });
    const countered = play(offer, 1, { type: 'counter', cash: VALUE + 200 });
    const v0 = engine.view(offer, -1);
    const v1 = engine.view(countered, -1);
    expect(readBeat(v0, v1, seenAfter(v0))!.deals).toEqual([expect.objectContaining({ kind: 'counter', a: 1, b: 0, toB: [OPO], cash: -(VALUE + 200) })]);
    const v2 = engine.view(play(countered, 0, { type: 'decline' }), -1);
    expect(readBeat(v1, v2, seenAfter(v1))!.deals).toEqual([expect.objectContaining({ kind: 'refused', a: 1, b: 0, toB: [OPO], cash: -(VALUE + 200) })]);
  });
});
