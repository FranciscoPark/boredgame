import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, TO_FUND, botMove, tollNow, worthOf } from '../engine.ts';
import {
  BOARD,
  CARDS,
  CITIES,
  COUPON_CARD,
  ISLAND,
  KEEP_CARDS,
  KEY_SPACES,
  MILES_CARD,
  SALARY,
  SHIELD_CARD,
  SPACES,
  START,
  START_CASH,
  TOUR,
  baseToll,
  cityAt,
  isCity,
  bankLandValue,
  mortgageValue,
  sellValue,
} from '../engine/board.ts';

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
/** A golden key with a city three spaces behind it (seat 0 stands there and rolls 1 + 2, no doubles) and a city just ahead. */
const KEY = KEY_SPACES.find((k) => isCity(k - 3) && isCity(k + 1))!;
/** The last golden key on the board: only cities lie between it and Start. */
const LAST_KEY = KEY_SPACES.at(-1)!;
/** Cities ahead of KEY, nearest first; cities behind it, nearest first. */
const AHEAD = CITIES.filter((c) => c > KEY);
const BEHIND = CITIES.filter((c) => c < KEY).reverse();
/** A card's figure (its amount, fine, percent...), so the tests follow the deck when it is retuned. */
const fig = (k: string, field = 'amount') => (CARDS[id(k)] as unknown as Record<string, number>)[field];
const OPO = cityAt('OPO');
const KRK = cityAt('KRK');
const HAN = cityAt('HAN');
const LIM = cityAt('LIM');
const NBO = cityAt('NBO');
const UIO = cityAt('UIO');
const SEL = cityAt('SEL');
/** Seat 0 rolls onto the key space KEY and draws card `card`. */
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
    expect([BOARD[KEY].kind, KEY < SPACES / 2]).toEqual(['key', true]); // on the near half: across stays ahead of Start
    expect(CARDS[14]).toEqual({ k: 'goto', space: SEL });
    expect(Math.max(...CITIES.map((c) => BOARD[c].price!))).toBe(BOARD[SEL].price); // the most expensive city
  });
});

describe('cards that move you', () => {
  it('16 scouting trip: to the nearest city for sale ahead; the salary when passing Start; nothing when all are sold', () => {
    let s = draw(id('nearest'));
    expect([s.pos[0], s.phase]).toEqual([AHEAD[0], 'buy']);
    s = draw(id('nearest'), own(game(3), 1, AHEAD[0]));
    expect(s.pos[0]).toBe(AHEAD[1]);
    // Every city after the last golden key is sold: the trip goes on past Start to the first city.
    let late = game(3, { pos: [LAST_KEY - 3, 0, 0] });
    for (const c of CITIES.filter((x) => x > LAST_KEY)) late = own(late, 1, c);
    s = play(topCard(late, id('nearest')), 0, { type: 'roll' }, dice(1, 2));
    expect([s.pos[0], s.cash[0]]).toEqual([CITIES[0], START_CASH + SALARY]);
    let full = game(3);
    for (const c of CITIES) full = own(full, 2, c);
    s = draw(id('nearest'), full);
    expect([s.pos[0], s.phase, lastLog(s).k]).toEqual([KEY, 'done', 'card-none']);
  });

  it('17 wrong plane: to the space across the board, with the salary when that passes Start', () => {
    let s = draw(id('across'));
    expect(s.pos[0]).toBe(KEY + SPACES / 2);
    // From the last golden key, on the far half of the board, across means around past Start.
    s = play(topCard(game(2, { pos: [LAST_KEY - 3, 0] }), id('across')), 0, { type: 'roll' }, dice(1, 2));
    expect(isCity(LAST_KEY - SPACES / 2)).toBe(true); // a city for sale: nothing to pay there
    expect([s.pos[0], s.cash[0]]).toEqual([LAST_KEY - SPACES / 2, START_CASH + SALARY]);
  });

  it('18 seat swap: pick a player (not one stranded or about to fly) or nobody; you deal with your new space, they do not', () => {
    const base = game(4, { pos: [START, OPO, ISLAND, TOUR], island: [-1, -1, 0, -1], tour: [false, false, false, true] });
    let s = draw(id('swap'), base);
    expect([s.phase, s.pick]).toEqual(['card', { id: id('swap'), options: [1, -1] }]);
    expect(engine.pending(s)).toEqual([0]);
    expect(refuse(s, 0, { type: 'choose', pick: 2 })).toBe('bad-choice');
    expect(refuse(s, 0, { type: 'roll' })).toBe('bad-action');
    expect(refuse(s, 1, { type: 'choose', pick: 1 })).toBe('not-your-turn');
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: 1 }); // Porto is for sale: worth swapping to
    const swapped = play(s, 0, { type: 'choose', pick: 1 });
    expect([swapped.pos[0], swapped.pos[1], swapped.phase]).toEqual([OPO, KEY, 'buy']);
    expect(swapped.log.some((e) => e.k === 'swap' && e.to === 1)).toBe(true);
    const stay = play(s, 0, { type: 'choose', pick: -1 });
    expect([stay.pos[0], stay.pos[1], stay.phase]).toEqual([KEY, OPO, 'done']);
    // A rival's hotel: the computer stays put.
    expect(botMove(draw(id('swap'), own(base, 3, OPO, 4)), 0)).toEqual({ type: 'choose', pick: -1 });
  });

  it('30 wrong turn: back to the nearest rival city behind you and pay its toll; no salary; nothing if there is none', () => {
    // Seat 1 owns the nearest city behind (mortgaged: no toll) and the next one; seat 2 one further back.
    const before = own(own(own(game(3), 1, BEHIND[1]), 2, BEHIND[2]), 1, BEHIND[0], 0, true);
    const toll = tollNow(before, BEHIND[1]);
    let s = draw(id('wrongTurn'), before);
    expect(s.pos[0]).toBe(BEHIND[1]); // the nearest one is mortgaged, so the one behind it
    expect(toll).toBe(baseToll(BEHIND[1], 0));
    expect(s.cash).toEqual([START_CASH - toll, START_CASH + toll, START_CASH]);
    s = draw(id('wrongTurn'), own(game(3), 0, BEHIND[0]));
    expect([s.pos[0], lastLog(s).k]).toEqual([KEY, 'card-none']);
  });

  it('31 missed connection: pay 100 into the fund or go to the island; with less than 100 the island', () => {
    const fare = fig('missed');
    let s = draw(id('missed'));
    expect(s.pick!.options).toEqual([0, 1]);
    const paid = play(s, 0, { type: 'choose', pick: 0 });
    expect([paid.cash[0], paid.fund, paid.pos[0]]).toEqual([START_CASH - fare, fare, KEY]);
    const stranded = play(s, 0, { type: 'choose', pick: 1 });
    expect([stranded.pos[0], stranded.island[0], stranded.cash[0]]).toEqual([ISLAND, 0, START_CASH]);
    s = draw(id('missed'), game(3, { cash: [fare - 40, 1500, 1500] }));
    expect([s.pos[0], s.island[0], s.phase]).toEqual([ISLAND, 0, 'done']);
  });
});

describe('cards about other players', () => {
  it('19 good deed: give 100 to the poorest other player (a tie goes to whoever plays next); short of cash means the debt flow', () => {
    const gift = fig('poorest');
    let s = draw(id('poorest'), game(4, { cash: [1500, 1500, 900, 900] }));
    expect(s.cash).toEqual([1500 - gift, 1500, 900 + gift, 900]);
    s = draw(id('poorest'), own(game(3, { cash: [gift / 2, 1500, 1500] }), 0, HAN));
    expect([s.phase, s.debts[0]]).toEqual(['debt', { from: 0, to: 1, amount: gift, why: 'gift', space: KEY }]);
  });

  it('20 paparazzi: the richest other player pays you 100; if you are the richest, 50 into the fund', () => {
    const [scoop, fine] = [fig('richest'), fig('richest', 'fine')];
    let s = draw(id('richest'), own(game(3), 2, SEL));
    expect(s.cash).toEqual([START_CASH + scoop, START_CASH, START_CASH - scoop]);
    s = draw(id('richest'), own(game(3), 0, SEL));
    expect([s.cash[0], s.fund]).toEqual([START_CASH - fine, fine]);
  });

  it('21 souvenir orders: every other player pays 10 per city they own; nothing when nobody owns one', () => {
    const each = fig('perCity');
    let s = draw(id('perCity'), own(own(own(game(3), 1, HAN), 1, LIM), 0, NBO));
    expect(s.cash).toEqual([START_CASH + 2 * each, START_CASH - 2 * each, START_CASH]);
    s = draw(id('perCity'));
    expect(lastLog(s).k).toBe('card-none');
  });

  it('23 city festival: double toll in a city you choose until your next turn; nothing without a city', () => {
    const party = 2 * baseToll(NBO, 1);
    let s = draw(id('festival'), own(own(game(3), 0, NBO, 1), 0, UIO, 0, true));
    expect(s.phase).toBe('done'); // only Nairobi (Quito is mortgaged): no need to ask
    expect(s.festival).toEqual([{ seat: 0, space: NBO }]);
    expect(tollNow(s, NBO)).toBe(party);
    s = play(s, 0, { type: 'end' });
    s = play({ ...s, pos: [KEY, NBO - 3, 0] }, 1, { type: 'roll' }, dice(1, 2)); // seat 1 lands on Nairobi
    expect(s.cash[1]).toBe(START_CASH - party);
    s = play(s, 1, { type: 'end' });
    s = play({ ...s, pos: [KEY, NBO, 0] }, 2, { type: 'roll' }, dice(5, 6)); // seat 2 elsewhere
    s = s.phase === 'buy' ? play(s, 2, { type: 'skip' }) : s;
    s = play(s, 2, { type: 'end' });
    expect(s.festival).toEqual([]); // seat 0's turn again: the festival is over
    const two = draw(id('festival'), own(own(game(3), 0, NBO, 1), 0, UIO));
    expect(two.pick!.options).toEqual([NBO, UIO]);
    expect(botMove(two, 0)).toEqual({ type: 'choose', pick: NBO });
    expect(lastLog(draw(id('festival'))).k).toBe('card-none');
  });
});

describe('cards about property', () => {
  it('25 loan forgiven: lift a mortgage free (choose when there are several); none mortgaged: the bank pays 50', () => {
    let s = draw(id('forgive'), own(game(3), 0, NBO, 0, true));
    expect([s.lands[NBO]!.mortgaged, s.cash[0]]).toEqual([false, START_CASH]);
    s = draw(id('forgive'), own(own(game(3), 0, NBO, 0, true), 0, OPO, 0, true));
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: OPO }); // the dearer loan
    s = play(s, 0, { type: 'choose', pick: OPO });
    expect([s.lands[OPO]!.mortgaged, s.lands[NBO]!.mortgaged]).toEqual([false, true]);
    expect(draw(id('forgive')).cash[0]).toBe(START_CASH + fig('forgive', 'instead'));
  });

  it('26 redevelopment: the bank buys back one building step at half price; nothing without buildings', () => {
    let s = draw(id('demolish'), own(game(3), 0, OPO, 2));
    expect([s.lands[OPO]!.level, s.cash[0]]).toEqual([1, START_CASH + sellValue(OPO)]);
    s = draw(id('demolish'), own(own(game(3), 0, NBO, 1), 0, SEL, 4));
    expect(s.pick!.options).toEqual([NBO, SEL]);
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: NBO }); // loses the least toll
    s = play(s, 0, { type: 'choose', pick: SEL });
    expect(s.lands[SEL]!.level).toBe(3);
    expect(lastLog(draw(id('demolish'), own(game(3), 0, NBO))).k).toBe('card-none');
  });

  it('29 customs check: 10 % of your cash (rounded down to 10) into the fund', () => {
    const due = (cash: number) => Math.floor((cash * fig('customs', 'percent')) / 100 / 10) * 10;
    expect(draw(id('customs')).fund).toBe(due(START_CASH));
    expect(draw(id('customs'), game(3, { cash: [1234, 1500, 1500] })).cash[0]).toBe(1234 - due(1234));
    expect(lastLog(draw(id('customs'), game(3, { cash: [9, 1500, 1500] }))).k).toBe('card-none');
  });
});

describe('the gamble', () => {
  it('27 street magician: take 50, or roll one die: 4 to 6 win 200, 1 to 3 pay 100 into the fund', () => {
    const [safe, prize, loss] = [fig('magician', 'safe'), fig('magician', 'win'), fig('magician', 'lose')];
    const s = draw(id('magician'));
    expect(s.pick!.options).toEqual([0, 1]);
    expect(play(s, 0, { type: 'choose', pick: 0 }).cash[0]).toBe(START_CASH + safe);
    const win = play(s, 0, { type: 'choose', pick: 1 }, dice(5));
    expect([win.cash[0], lastLog(win).d]).toEqual([START_CASH + prize, [5]]);
    const lose = play(s, 0, { type: 'choose', pick: 1 }, dice(2));
    expect([lose.cash[0], lose.fund]).toEqual([START_CASH - loss, loss]);
    expect(botMove(s, 0)).toEqual({ type: 'choose', pick: 1 }); // plenty of cash: gamble
    expect(botMove(draw(id('magician'), game(3, { cash: [loss + 20, 1500, 1500] })), 0)).toEqual({ type: 'choose', pick: 0 });
  });
});

describe('cards you keep', () => {
  it('22 VIP pass: kept; on a toll you may use it (pay nothing) or pay and keep it; the card goes back under the deck', () => {
    let s = draw(SHIELD_CARD);
    expect([s.hands[0], s.deck.includes(SHIELD_CARD)]).toEqual([[SHIELD_CARD], false]);
    s = own(s, 1, OPO);
    s = play(play(s, 0, { type: 'end' }), 1, { type: 'roll' }, dice(3, 4)); // seats 1 and 2 walk from Start, clear of Porto
    s = s.phase === 'buy' ? play(s, 1, { type: 'skip' }) : s;
    s = play(play(s, 1, { type: 'end' }), 2, { type: 'roll' }, dice(3, 4));
    s = s.phase === 'buy' ? play(s, 2, { type: 'skip' }) : s;
    s = play(s, 2, { type: 'end' });
    const toll = baseToll(OPO, 0);
    s = play({ ...s, pos: [OPO - 3, ...s.pos.slice(1)] }, 0, { type: 'roll' }, dice(1, 2)); // onto seat 1's Porto
    expect([s.phase, s.debts[0].waive]).toEqual(['debt', true]); // waits although the toll can be paid
    expect(botMove(s, 0)).toEqual({ type: 'pay' }); // a bare city's toll is too small to spend the pass on
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: OPO })).toBe('no-card');
    const used = play(s, 0, { type: 'use', card: SHIELD_CARD });
    expect([used.cash[0], used.cash[1], used.phase, used.hands[0], used.deck.at(-1)]).toEqual([START_CASH, START_CASH, 'done', [], SHIELD_CARD]);
    const paid = play(s, 0, { type: 'pay' });
    expect([paid.cash[0], paid.phase, paid.hands[0]]).toEqual([START_CASH - toll, 'done', [SHIELD_CARD]]);
    expect(refuse(paid, 0, { type: 'use', card: SHIELD_CARD })).toBe('not-now');
  });

  it('22 VIP pass: the computer uses it on a big toll; a bankrupt holder puts it back under the deck', () => {
    let s = own(game(3, { pos: [OPO - 3, 0, 0], hands: [[SHIELD_CARD], [], []] }), 1, OPO, 4);
    s = { ...s, deck: s.deck.filter((c) => c !== SHIELD_CARD) };
    s = play(s, 0, { type: 'roll' }, dice(1, 2));
    expect(botMove(s, 0)).toEqual({ type: 'use', card: SHIELD_CARD });
    let broke = own(game(3, { pos: [OPO - 3, 0, 0], hands: [[SHIELD_CARD], [], []], cash: [10, 1500, 1500] }), 1, OPO, 4);
    broke = { ...broke, deck: broke.deck.filter((c) => c !== SHIELD_CARD) };
    broke = play(broke, 0, { type: 'roll' }, dice(1, 2));
    broke = play(broke, 0, { type: 'bankrupt' });
    expect([broke.out[0], broke.hands[0], broke.deck.at(-1)]).toEqual([true, [], SHIELD_CARD]);
  });

  it('24 builder\'s coupon: kept; on your turn one free building step on an own city that is not mortgaged or full', () => {
    let s = draw(COUPON_CARD, own(own(own(game(3), 0, OPO, 4), 0, NBO, 0, true), 1, UIO));
    expect(s.hands[0]).toEqual([COUPON_CARD]);
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: OPO })).toBe('bad-space'); // a hotel already
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: NBO })).toBe('mortgaged');
    expect(refuse(s, 0, { type: 'use', card: COUPON_CARD, space: UIO })).toBe('not-owner');
    s = own(own(s, 0, KRK, 1), 2, NBO);
    const worth = worthOf(s.cash, s.lands, 0);
    expect(botMove(s, 0)).toEqual({ type: 'use', card: COUPON_CARD, space: KRK });
    s = play(s, 0, { type: 'use', card: COUPON_CARD, space: KRK });
    expect([s.lands[KRK]!.level, s.cash[0], s.phase, s.hands[0]]).toEqual([2, START_CASH, 'done', []]);
    expect(worthOf(s.cash, s.lands, 0)).toBe(worth + BOARD[KRK].house!);
    expect(lastLog(s)).toMatchObject({ k: 'use-coupon', sp: KRK, c: 2 });
  });

  it('28 air miles: kept; on your turn fly anywhere instead of rolling (salary past Start), not while stranded', () => {
    let s = draw(MILES_CARD);
    expect(s.hands[0]).toEqual([MILES_CARD]);
    expect(refuse(s, 0, { type: 'use', card: MILES_CARD, space: OPO })).toBe('not-now'); // after the roll
    s = { ...s, phase: 'roll' as const };
    expect(refuse(s, 0, { type: 'use', card: MILES_CARD, space: KEY })).toBe('bad-space');
    s = play(s, 0, { type: 'use', card: MILES_CARD, space: LIM }); // behind the key: around past Start
    expect([s.pos[0], s.cash[0], s.phase, s.hands[0], s.deck.at(-1)]).toEqual([LIM, START_CASH + SALARY, 'buy', [], MILES_CARD]);
    let island = game(3, { pos: [ISLAND, 0, 0], island: [0, -1, -1], hands: [[MILES_CARD], [], []] });
    island = { ...island, deck: island.deck.filter((c) => c !== MILES_CARD) };
    expect(refuse(island, 0, { type: 'use', card: MILES_CARD, space: OPO })).toBe('not-now');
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
        let s = draw(card, own(own(own(game(n), 0, NBO, 1), 0, OPO, 0, true), 1, UIO, 2));
        for (let k = 0; k < 12 && s.phase !== 'done' && s.phase !== 'over'; k++) {
          const seat = engine.pending(s)[0];
          expect(engine.legalActions!(s, seat).length).toBeGreaterThan(0);
          s = play(s, seat, botMove(s, seat));
        }
        expect(['done', 'roll', 'over']).toContain(s.phase);
      }
  });

  it('a debt from a card goes through the usual raise-money and bankruptcy flow', () => {
    const gift = fig('poorest');
    const loan = mortgageValue(NBO);
    let s = draw(id('poorest'), own(game(2, { cash: [gift - loan + 10, 1500] }), 0, NBO));
    expect(s.phase).toBe('debt');
    s = play(s, 0, botMove(s, 0)); // mortgage Nairobi
    s = play(s, 0, botMove(s, 0));
    expect([s.cash, s.phase]).toEqual([[10, 1500 + gift], 'done']);
    const short = gift - loan - 30;
    let broke = draw(id('poorest'), own(game(2, { cash: [short, 1500] }), 0, NBO));
    expect(botMove(broke, 0)).toEqual({ type: 'bankrupt' }); // cash + Nairobi sold to the bank < the gift
    broke = play(broke, 0, { type: 'bankrupt' });
    expect([broke.out[0], broke.phase, broke.cash[1], broke.fund]).toEqual([true, 'over', 1500 + short + bankLandValue(NBO), 0]);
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
    let s = draw(id('festival'), own(game(3), 0, NBO));
    expect(s.festival).toEqual([{ seat: 0, space: NBO }]);
    s = play(s, 0, { type: 'offer', to: 1, give: [NBO], get: [], cash: 0 });
    s = play(s, 1, { type: 'accept' });
    s = play(s, 0, { type: 'offer', to: 1, give: [], get: [NBO], cash: 0 });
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
