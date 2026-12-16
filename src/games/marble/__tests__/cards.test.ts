import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, TO_FUND, botMove, tollNow, worthOf } from '../engine.ts';
import { BOARD, CARDS, COUPON_CARD, ISLAND, KEEP_CARDS, MILES_CARD, SALARY, SHIELD_CARD, SPACES, START_CASH, cityAt, sellValue } from '../engine/board.ts';

/**
 * The golden key cards 16..31, one test (or more) per card, with their edge cases.
 * Every move goes through engine.act and engine.check.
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
  const extra = s.cash.reduce((a, b) => a + b, 0) + s.fund - s.startMoney;
  return { ...s, bankNet: extra };
};
const own = (s: State, seat: number, space: number, level = 0, mortgaged = false): State => ({
  ...s,
  lands: s.lands.map((l, i) => (i === space ? { owner: seat, level, mortgaged } : l)),
});
const play = (s: State, seat: number, action: Action, c: { random: () => number; now: number } = ctx()): State => {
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
const id = (k: string) => CARDS.findIndex((c) => c.k === k);
const KEY = 6; // a golden key space: seat 0 stands on 3 and rolls 1 + 2 (no doubles)
/** Seat 0 rolls onto the key space at 6 and draws card `card`. */
const draw = (card: number, s: State = game(3)): State => {
  const pos = [...s.pos];
  pos[0] = KEY - 3;
  return play(topCard({ ...s, pos }, card), 0, { type: 'roll' }, dice(1, 2));
};
const lastLog = (s: State) => s.log.at(-1)!;

describe('the deck', () => {
  it('has 32 cards: the 16 classics, then 16 newer kinds, and three keepers besides the pass', () => {
    expect(CARDS).toHaveLength(32);
    expect(new Set(CARDS.slice(16).map((c) => c.k)).size).toBe(16);
    expect(KEEP_CARDS.map((c) => CARDS[c].k)).toEqual(['shield', 'coupon', 'miles']);
    expect(BOARD[KEY].kind).toBe('key');
    expect(CARDS[14]).toEqual({ k: 'goto', space: cityAt('HKG') });
  });
});

describe('cards that move you', () => {
  it('16 scouting trip: to the nearest city for sale ahead; the salary when passing Start; nothing when all are sold', () => {
    let s = draw(id('nearest'));
    expect([s.pos[0], s.phase]).toEqual([7, 'buy']);
    s = draw(id('nearest'), own(game(3), 1, 7));
    expect(s.pos[0]).toBe(9);
    const late = own(own(game(3, { pos: [26, 0, 0] }), 1, 30), 1, 31);
    s = play(topCard(late, id('nearest')), 0, { type: 'roll' }, dice(1, 2)); // 29 is a key space
    expect([s.pos[0], s.cash[0]]).toEqual([1, START_CASH + SALARY]);
    let full = game(3);
    for (const c of BOARD.flatMap((sp, i) => (sp.kind === 'city' ? [i] : []))) full = own(full, 2, c);
    s = draw(id('nearest'), full);
    expect([s.pos[0], s.phase, lastLog(s).k]).toEqual([KEY, 'done', 'card-none']);
  });

  it('17 wrong plane: to the space across the board, with the salary when that passes Start', () => {
    let s = draw(id('across'));
    expect(s.pos[0]).toBe(KEY + SPACES / 2);
    s = play(topCard(game(2, { pos: [16, 0] }), id('across')), 0, { type: 'roll' }, dice(1, 2)); // 19 → 3
    expect([s.pos[0], s.cash[0]]).toEqual([3, START_CASH + SALARY]);
  });

  it('18 seat swap: pick a player (not one stranded or about to fly) or nobody; you deal with your new space, they do not', () => {
    const base = game(4, { pos: [0, 9, ISLAND, 24], island: [-1, -1, 0, -1], tour: [false, false, false, true] });
    let s = draw(id('swap'), base);
    expect([s.phase, s.pick]).toEqual(['card', { id: id('swap'), options: [1, -1] }]);
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'choose', pick: 2 })).toBe('bad-choice');
    expect(refuse(s, 0, { type: 'roll' })).toBe('bad-action');
    expect(refuse(s, 1, { type: 'choose', pick: 1 })).toBe('not-your-turn');
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: 1 }); // Porto is for sale: worth swapping to
    const swapped = play(s, 0, { type: 'choose', pick: 1 });
    expect([swapped.pos[0], swapped.pos[1], swapped.phase]).toEqual([9, KEY, 'buy']);
    expect(swapped.log.some((e) => e.k === 'swap' && e.to === 1)).toBe(true);
    const stay = play(s, 0, { type: 'choose', pick: -1 });
    expect([stay.pos[0], stay.pos[1], stay.phase]).toEqual([KEY, 9, 'done']);
    // A rival's hotel: the computer stays put.
    expect(botMove(draw(id('swap'), own(base, 3, 9, 4)), 0)).toEqual({ type: 'choose', pick: -1 });
  });

  it('30 wrong turn: back to the nearest rival city behind you and pay its toll; no salary; nothing if there is none', () => {
    let s = draw(id('wrongTurn'), own(own(own(game(3), 1, 4), 2, 1), 1, 5, 0, true));
    expect(s.pos[0]).toBe(4); // Quito (5) is mortgaged, so Nairobi
    expect(s.cash).toEqual([START_CASH - 10, START_CASH + 10, START_CASH]);
    s = draw(id('wrongTurn'), own(game(3), 0, 4));
    expect([s.pos[0], lastLog(s).k]).toEqual([KEY, 'card-none']);
  });

  it('31 missed connection: pay 100 into the fund or go to the island; with less than 100 the island', () => {
    let s = draw(id('missed'));
    expect(s.pick!.options).toEqual([0, 1]);
    const paid = play(s, 0, { type: 'choose', pick: 0 });
    expect([paid.cash[0], paid.fund, paid.pos[0]]).toEqual([START_CASH - 100, 100, KEY]);
    const stranded = play(s, 0, { type: 'choose', pick: 1 });
    expect([stranded.pos[0], stranded.island[0], stranded.cash[0]]).toEqual([ISLAND, 0, START_CASH]);
    s = draw(id('missed'), game(3, { cash: [60, 1500, 1500] }));
    expect([s.pos[0], s.island[0], s.phase]).toEqual([ISLAND, 0, 'done']);
  });
});

describe('cards about other players', () => {
  it('19 good deed: give 100 to the poorest other player (a tie goes to whoever plays next); short of cash means the debt flow', () => {
    let s = draw(id('poorest'), game(4, { cash: [1500, 1500, 900, 900] }));
    expect(s.cash).toEqual([1400, 1500, 1000, 900]);
    s = draw(id('poorest'), own(game(3, { cash: [50, 1500, 1500] }), 0, 1));
    expect([s.phase, s.debts[0]]).toEqual(['debt', { from: 0, to: 1, amount: 100, why: 'gift', space: KEY }]);
  });

  it('20 paparazzi: the richest other player pays you 100; if you are the richest, 50 into the fund', () => {
    let s = draw(id('richest'), own(game(3), 2, 31));
    expect(s.cash).toEqual([START_CASH + 100, START_CASH, START_CASH - 100]);
    s = draw(id('richest'), own(game(3), 0, 31));
    expect([s.cash[0], s.fund]).toEqual([START_CASH - 50, 50]);
  });

  it('21 souvenir orders: every other player pays 10 per city they own; nothing when nobody owns one', () => {
    let s = draw(id('perCity'), own(own(own(game(3), 1, 1), 1, 3), 0, 4));
    expect(s.cash).toEqual([START_CASH + 20, START_CASH - 20, START_CASH]);
    s = draw(id('perCity'));
    expect(lastLog(s).k).toBe('card-none');
  });

  it('23 city festival: double toll in a city you choose until your next turn; nothing without a city', () => {
    let s = draw(id('festival'), own(own(game(3), 0, 4, 1), 0, 5, 0, true));
    expect(s.phase).toBe('done'); // only Nairobi (Quito is mortgaged): no need to ask
    expect(s.festival).toEqual([{ seat: 0, space: 4 }]);
    expect(tollNow(s, 4)).toBe(60);
    s = play(s, 0, { type: 'end' });
    s = play({ ...s, pos: [KEY, 1, 0] }, 1, { type: 'roll' }, dice(1, 2)); // seat 1 lands on Nairobi
    expect(s.cash[1]).toBe(START_CASH - 60);
    s = play(s, 1, { type: 'end' });
    s = play({ ...s, pos: [KEY, 4, 0] }, 2, { type: 'roll' }, dice(5, 6)); // seat 2 elsewhere
    s = s.phase === 'buy' ? play(s, 2, { type: 'skip' }) : s;
    s = play(s, 2, { type: 'end' });
    expect(s.festival).toEqual([]); // seat 0's turn again: the festival is over
    const two = draw(id('festival'), own(own(game(3), 0, 4, 1), 0, 5));
    expect(two.pick!.options).toEqual([4, 5]);
    expect(botMove(two, 0)).toEqual({ type: 'choose', pick: 4 });
    expect(lastLog(draw(id('festival'))).k).toBe('card-none');
  });
});

describe('cards about property', () => {
  it('25 loan forgiven: lift a mortgage free (choose when there are several); none mortgaged: the bank pays 50', () => {
    let s = draw(id('forgive'), own(game(3), 0, 4, 0, true));
    expect([s.lands[4]!.mortgaged, s.cash[0]]).toEqual([false, START_CASH]);
    s = draw(id('forgive'), own(own(game(3), 0, 4, 0, true), 0, 9, 0, true));
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: 9 });
    s = play(s, 0, { type: 'choose', pick: 9 });
    expect([s.lands[9]!.mortgaged, s.lands[4]!.mortgaged]).toEqual([false, true]);
    expect(draw(id('forgive')).cash[0]).toBe(START_CASH + 50);
  });

  it('26 redevelopment: the bank buys back one building step at half price; nothing without buildings', () => {
    let s = draw(id('demolish'), own(game(3), 0, 9, 2));
    expect([s.lands[9]!.level, s.cash[0]]).toEqual([1, START_CASH + sellValue(9)]);
    s = draw(id('demolish'), own(own(game(3), 0, 4, 1), 0, 31, 4));
    expect(s.pick!.options).toEqual([4, 31]);
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: 4 }); // loses the least toll
    s = play(s, 0, { type: 'choose', pick: 31 });
    expect(s.lands[31]!.level).toBe(3);
    expect(lastLog(draw(id('demolish'), own(game(3), 0, 4))).k).toBe('card-none');
  });

  it('29 customs check: 10 % of your cash (rounded down to 10) into the fund', () => {
    expect(draw(id('customs')).fund).toBe(150);
    expect(draw(id('customs'), game(3, { cash: [1234, 1500, 1500] })).cash[0]).toBe(1234 - 120);
    expect(lastLog(draw(id('customs'), game(3, { cash: [9, 1500, 1500] }))).k).toBe('card-none');
  });
});

describe('the gamble', () => {
  it('27 street magician: take 50, or roll one die: 4 to 6 win 200, 1 to 3 pay 100 into the fund', () => {
    const s = draw(id('magician'));
    expect(s.pick!.options).toEqual([0, 1]);
    expect(play(s, 0, { type: 'choose', pick: 0 }).cash[0]).toBe(START_CASH + 50);
    const win = play(s, 0, { type: 'choose', pick: 1 }, dice(5));
    expect([win.cash[0], lastLog(win).d]).toEqual([START_CASH + 200, [5]]);
    const lose = play(s, 0, { type: 'choose', pick: 1 }, dice(2));
    expect([lose.cash[0], lose.fund]).toEqual([START_CASH - 100, 100]);
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: 1 }); // plenty of cash: gamble
    expect(botMove(draw(id('magician'), game(3, { cash: [120, 1500, 1500] })), 0)).toEqual({ type: 'choose', pick: 0 });
  });
});

describe('cards you keep', () => {
  it('22 VIP pass: kept; on a toll you may use it (pay nothing) or pay and keep it; the card goes back under the deck', () => {
    let s = draw(SHIELD_CARD);
    expect([s.hands[0], s.deck.includes(SHIELD_CARD)]).toEqual([[SHIELD_CARD], false]);
    s = own(s, 1, 9);
    s = play(play(s, 0, { type: 'end' }), 1, { type: 'roll' }, dice(5, 6));
    s = s.phase === 'buy' ? play(s, 1, { type: 'skip' }) : s;
    s = play(play(s, 1, { type: 'end' }), 2, { type: 'roll' }, dice(5, 6));
    s = s.phase === 'buy' ? play(s, 2, { type: 'skip' }) : s;
    s = play(s, 2, { type: 'end' });
    s = play(s, 0, { type: 'roll' }, dice(1, 2)); // 6 → 9, seat 1's Porto
    expect([s.phase, s.debts[0].waive]).toEqual(['debt', true]); // waits although the toll can be paid
    expect(botMove(s, 0)).toEqual({ type: 'pay' }); // 14 is too small to spend the pass on
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: 9 })).toBe('no-card');
    const used = play(s, 0, { type: 'use', card: SHIELD_CARD });
    expect([used.cash[0], used.cash[1], used.phase, used.hands[0], used.deck.at(-1)]).toEqual([START_CASH, START_CASH, 'done', [], SHIELD_CARD]);
    const paid = play(s, 0, { type: 'pay' });
    expect([paid.cash[0], paid.phase, paid.hands[0]]).toEqual([START_CASH - 14, 'done', [SHIELD_CARD]]);
    expect(refuse(paid, 0, { type: 'use', card: SHIELD_CARD })).toBe('not-now');
  });

  it('22 VIP pass: the computer uses it on a big toll; a bankrupt holder puts it back under the deck', () => {
    let s = own(game(3, { pos: [6, 0, 0], hands: [[SHIELD_CARD], [], []] }), 1, 9, 4);
    s = { ...s, deck: s.deck.filter((c) => c !== SHIELD_CARD) };
    s = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect(botMove(s, 0)).toEqual({ type: 'use', card: SHIELD_CARD });
    let broke = own(game(3, { pos: [6, 0, 0], hands: [[SHIELD_CARD], [], []], cash: [10, 1500, 1500] }), 1, 9, 4);
    broke = { ...broke, deck: broke.deck.filter((c) => c !== SHIELD_CARD) };
    broke = play(broke, 0, { type: 'roll' }, dice(1, 2));
    broke = play(broke, 0, { type: 'bankrupt' });
    expect([broke.out[0], broke.hands[0], broke.deck.at(-1)]).toEqual([true, [], SHIELD_CARD]);
  });

  it('24 builder\'s coupon: kept; on your turn one free building step on an own city that is not mortgaged or full', () => {
    let s = draw(COUPON_CARD, own(own(own(game(3), 0, 9, 4), 0, 4, 0, true), 1, 5));
    expect(s.hands[0]).toEqual([COUPON_CARD]);
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: 9 })).toBe('bad-space'); // a hotel already
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: 4 })).toBe('mortgaged');
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: 5 })).toBe('not-owner');
    s = own(own(s, 0, 10, 1), 2, 4);
    const worth = worthOf(s.cash, s.lands, 0);
    expect(botMove(s, 0)).toEqual({ type: 'use', card: COUPON_CARD, space: 10 });
    s = play(s, 0, { type: 'use', card: COUPON_CARD, space: 10 });
    expect([s.lands[10]!.level, s.cash[0], s.phase, s.hands[0]]).toEqual([2, START_CASH, 'done', []]);
    expect(worthOf(s.cash, s.lands, 0)).toBe(worth + BOARD[10].house!);
    expect(lastLog(s)).toMatchObject({ k: 'use-coupon', sp: 10, c: 2 });
  });

  it('28 air miles: kept; on your turn fly anywhere instead of rolling (salary past Start), not while stranded', () => {
    let s = draw(MILES_CARD);
    expect(s.hands[0]).toEqual([MILES_CARD]);
    expect(refuse(s, 0, { type: 'use', card: MILES_CARD, space: 20 })).toBe('not-now'); // after the roll
    s = { ...s, phase: 'roll' as const };
    expect(refuse(s, 0, { type: 'use', card: MILES_CARD, space: KEY })).toBe('bad-space');
    s = play(s, 0, { type: 'use', card: MILES_CARD, space: 3 });
    expect([s.pos[0], s.cash[0], s.phase, s.hands[0], s.deck.at(-1)]).toEqual([3, START_CASH + SALARY, 'buy', [], MILES_CARD]);
    let island = game(3, { pos: [ISLAND, 0, 0], island: [0, -1, -1], hands: [[MILES_CARD], [], []] });
    island = { ...island, deck: island.deck.filter((c) => c !== MILES_CARD) };
    expect(refuse(island, 0, { type: 'use', card: MILES_CARD, space: 20 })).toBe('not-now');
  });
});

describe('the newer cards and the contract', () => {
  it('kept cards and festivals are public, the deck order is not', () => {
    const s = draw(SHIELD_CARD);
    const v = engine.view(s, 1);
    expect(v.hands).toEqual([[SHIELD_CARD], [], []]);
    expect(v).not.toHaveProperty('deck');
    expect(v.deckCount).toBe(CARDS.length - 1);
  });

  it('the computer and the legal moves handle every card at every table size', () => {
    for (let n = 2; n <= 6; n++)
      for (let card = 16; card < CARDS.length; card++) {
        let s = draw(card, own(own(own(game(n), 0, 4, 1), 0, 9, 0, true), 1, 5, 2));
        for (let k = 0; k < 12 && s.phase !== 'done' && s.phase !== 'over'; k++) {
          const seat = engine.pending(s)[0];
          expect(engine.legalActions!(s, seat).length).toBeGreaterThan(0);
          s = play(s, seat, botMove(s, seat));
        }
        expect(['done', 'roll', 'over']).toContain(s.phase);
      }
  });

  it('a debt from a card goes through the usual raise-money and bankruptcy flow', () => {
    let s = draw(id('poorest'), own(game(2, { cash: [60, 1500] }), 0, 4));
    expect(s.phase).toBe('debt');
    s = play(s, 0, botMove(s, 0)); // mortgage Nairobi for 50
    s = play(s, 0, botMove(s, 0));
    expect([s.cash, s.phase]).toEqual([[10, 1600], 'done']);
    let broke = draw(id('poorest'), own(game(2, { cash: [20, 1500] }), 0, 4));
    expect(botMove(broke, 0)).toEqual({ type: 'bankrupt' }); // 20 + 50 < 100
    broke = play(broke, 0, { type: 'bankrupt' });
    expect([broke.out[0], broke.phase, broke.cash[1], broke.fund]).toEqual([true, 'over', 1570, 0]);
    expect(TO_FUND).toBe(-2);
  });
});

describe('review follow-ups', () => {
  it('a game saved before the newer cards is upgraded: the new fields at once, the 16 new cards shuffled in on the first move', () => {
    const saved = () => {
      const s = game(3);
      const old = { ...s, deck: s.deck.filter((c) => c < 16) } as Record<string, unknown>;
      delete old.hands;
      delete old.festival;
      delete old.pick;
      return old as unknown as State;
    };
    const v = engine.view(saved(), 0); // a view needs no randomness: fields only
    expect([v.hands, v.festival, v.pick, v.deckCount]).toEqual([[[], [], []], [], null, 16]);
    const orders = ['a', 'b', 'c'].map((seed) => {
      const s = play(saved(), 0, { type: 'roll' }, { random: seeded(seed), now: 0 });
      return [...s.deck, ...(s.passHolder >= 0 ? [-1] : []), ...s.hands.flat().map(() => -1)];
    });
    for (const deck of orders) expect(deck).toHaveLength(CARDS.length); // play() also runs engine.check: no card lost or doubled
    // Not simply appended in id order: the new cards are spread through the deck, differently each time.
    for (const deck of orders) expect(deck.slice(-16)).not.toEqual(Array.from({ length: 16 }, (_, i) => 16 + i));
    expect(new Set(orders.map((d) => d.join())).size).toBe(3);
  });

  it('a festival ends when its city is traded away (and does not return with it)', () => {
    let s = draw(id('festival'), own(game(3), 0, 4));
    expect(s.festival).toEqual([{ seat: 0, space: 4 }]);
    s = play(s, 0, { type: 'offer', to: 1, give: [4], get: [], cash: 0 });
    s = play(s, 1, { type: 'accept' });
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [4], cash: 0 });
    expect(s.festival).toEqual([]);
  });

  it('the computer flies its air miles from where it stands: to a good city, counting the salary only when it passes Start', () => {
    let s = game(3, { pos: [5, 0, 0], hands: [[MILES_CARD], [], []] });
    s = { ...s, deck: s.deck.filter((c) => c !== MILES_CARD) };
    const move = botMove(s, 0) as { type: string; space?: number };
    expect(move.type).toBe('use');
    expect(BOARD[move.space!].kind).toBe('city');
    expect(engine.act(s, 0, move, ctx()).ok).toBe(true);
  });
});
