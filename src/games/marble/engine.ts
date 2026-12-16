/**
 * World trader: a Blue Marble / Monopoly style lap game on our own 32-space board.
 *
 * Rules (the rulebook says the same in words):
 *  - Everyone starts with 1500 at Start. Roll two dice and move clockwise.
 *    Passing or landing on Start pays a 200 salary.
 *  - Doubles: roll again after the move. The third doubles in one turn sends
 *    you straight to the desert island without moving.
 *  - An unowned city may be bought at its price. When you land on your own
 *    city again later (not on the turn you buy it) you may build, one step at
 *    a time: three houses, then a hotel. On someone else's city you pay its
 *    toll: price/10 × [1,3,8,16,26] by level, doubled when the owner holds the
 *    whole colour group; no toll on a mortgaged city.
 *  - Golden key spaces draw the top card of a 16-card deck (the card goes back
 *    under the deck; the island pass is kept until used).
 *  - Desert island (corner): you are stranded. On each of your next turns pay
 *    100 to the charity fund and roll, use a pass, or roll for doubles. Doubles
 *    take you off (no extra roll); after the third miss you leave anyway with
 *    that roll.
 *  - Charity fund (corner): fines, the tax space and some cards pay into it;
 *    landing here takes the whole fund.
 *  - World tour (corner): next turn, instead of rolling, fly to any space
 *    (passing Start pays the salary).
 *  - Money: sell building steps back to the bank for half, mortgage an empty
 *    city for half its price, lift a mortgage for the loan + 10 %. Trade
 *    cities and cash with other players on your turn: a city keeps its
 *    buildings (same level) and its mortgage when it changes hands.
 *  - Owing more than you have: raise money, then pay. If even selling
 *    everything cannot cover it you are bankrupt: everything is sold to the
 *    bank, the creditor gets what that raises, your cities return to the bank.
 *  - The game ends when one player is left, or after the host's round limit
 *    (richest total worth wins).
 */
import { type GameEngine, type GameResult, type Standing, err, ok } from '../../core/engine.ts';
import { randomInt, shuffle } from '../../core/random.ts';
import {
  BOARD,
  CARDS,
  CITIES,
  GROUPS,
  ISLAND,
  ISLAND_FINE,
  ISLAND_TRIES,
  MAX_LEVEL,
  PASS_CARD,
  SAFETY_ROUNDS,
  SALARY,
  SPACES,
  START_CASH,
  TAX,
  TOUR,
  TRADES_PER_TURN,
  baseToll,
  isCity,
  mortgageValue,
  redeemCost,
  sellValue,
} from './engine/board.ts';

export interface Options {
  /** Rounds before the richest player wins; 0 = play until one player is left. */
  rounds: number;
}
export const ROUND_OPTIONS = [10, 20, 30, 0];

export interface Land {
  /** Seat, or -1 when the bank holds it (for sale). */
  owner: number;
  /** 0 = land only, 1..3 houses, 4 = hotel. */
  level: number;
  mortgaged: boolean;
}

/** Who is owed: a seat, the bank, or the charity fund. */
export const BANK = -1;
export const TO_FUND = -2;
export type DebtWhy = 'toll' | 'tax' | 'card' | 'birthday' | 'treat';
export interface Debt {
  from: number;
  to: number;
  amount: number;
  why: DebtWhy;
  space: number;
}

export interface Offer {
  from: number;
  to: number;
  /** Cities the proposer hands over. */
  give: number[];
  /** Cities the proposer asks for. */
  get: number[];
  /** Cash: positive = the proposer pays it, negative = the other player pays it. */
  cash: number;
}

export type Phase = 'roll' | 'buy' | 'build' | 'done' | 'debt' | 'trade' | 'over';

/** One line of the public game log. `n` is a running number; other fields depend on `k`. */
export interface Ev {
  n: number;
  k: string;
  s: number;
  sp?: number;
  a?: number;
  to?: number;
  d?: number[];
  c?: number;
}

export interface State {
  names: string[];
  cash: number[];
  pos: number[];
  out: boolean[];
  /** Seats in the order they went bankrupt. */
  outOrder: number[];
  /** One entry per space; null on spaces that are not cities. */
  lands: (Land | null)[];
  fund: number;
  /** Money the bank has paid out minus what it has taken in. Every coin outside the bank: start + bankNet. */
  bankNet: number;
  startMoney: number;
  /** Golden key deck, top first. Secret. */
  deck: number[];
  /** Who holds the island pass, or -1. */
  passHolder: number;
  /** Failed doubles tries on the island, or -1 when not stranded. */
  island: number[];
  /** Flies from the world tour airport next turn. */
  tour: boolean[];
  current: number;
  phase: Phase;
  /** Doubles rolled in a row this turn. */
  doubles: number;
  /** The current player rolls again once this move is settled. */
  again: boolean;
  dice: number[] | null;
  /** Payments due, settled in order. In the debt phase the first one waits for its payer. */
  debts: Debt[];
  round: number;
  rounds: number;
  trade: Offer | null;
  /** The phase to return to after an offer is answered. */
  tradeBack: Phase;
  /** Offers made this turn. */
  trades: number;
  log: Ev[];
  seq: number;
  /** The last golden key drawn (public). */
  card: { id: number; seat: number; n: number } | null;
  /** Why the game ended. */
  end: 'last' | 'rounds' | null;
}

export type Action =
  | { type: 'roll' }
  | { type: 'fine' }
  | { type: 'pass' }
  | { type: 'fly'; to: number }
  | { type: 'buy' }
  | { type: 'build' }
  | { type: 'skip' }
  | { type: 'end' }
  | { type: 'sell'; space: number }
  | { type: 'mortgage'; space: number }
  | { type: 'redeem'; space: number }
  | { type: 'pay' }
  | { type: 'bankrupt' }
  | { type: 'offer'; to: number; give: number[]; get: number[]; cash: number }
  | { type: 'accept' }
  | { type: 'decline' };

/** Everything is public except the order of the golden key deck. */
export interface View {
  me: number;
  names: string[];
  cash: number[];
  worth: number[];
  pos: number[];
  out: boolean[];
  lands: (Land | null)[];
  fund: number;
  deckCount: number;
  passHolder: number;
  island: number[];
  tour: boolean[];
  current: number;
  phase: Phase;
  doubles: number;
  again: boolean;
  dice: number[] | null;
  debts: Debt[];
  round: number;
  rounds: number;
  trade: Offer | null;
  trades: number;
  log: Ev[];
  card: State['card'];
  end: State['end'];
}

const LOG_SIZE = 14;

/* ------------------------------------------------------------ helpers (pure, copy-on-write) */

/** A deep enough copy to change freely. */
function clone(s: State): State {
  return {
    ...s,
    cash: [...s.cash],
    pos: [...s.pos],
    out: [...s.out],
    outOrder: [...s.outOrder],
    lands: s.lands.map((l) => (l ? { ...l } : null)),
    deck: [...s.deck],
    island: [...s.island],
    tour: [...s.tour],
    dice: s.dice ? [...s.dice] : null,
    debts: s.debts.map((d) => ({ ...d })),
    trade: s.trade ? { ...s.trade, give: [...s.trade.give], get: [...s.trade.get] } : null,
    log: [...s.log],
    card: s.card ? { ...s.card } : null,
  };
}

function log(s: State, e: Omit<Ev, 'n'>) {
  s.seq += 1;
  s.log = [...s.log, { n: s.seq, ...e }].slice(-LOG_SIZE);
}

/** The bank pays `amount` to `seat` (negative: the seat pays the bank). The only place bankNet changes. */
function bank(s: State, seat: number, amount: number) {
  s.cash[seat] += amount;
  s.bankNet += amount;
}

/** Money between players and the fund. Never touches the bank. */
function transfer(s: State, from: number, to: number, amount: number) {
  if (from === TO_FUND) s.fund -= amount;
  else if (from === BANK) throw new Error('use bank()');
  else s.cash[from] -= amount;
  if (to === TO_FUND) s.fund += amount;
  else if (to === BANK) s.bankNet -= amount;
  else s.cash[to] += amount;
}

const alive = (s: State) => s.out.flatMap((o, i) => (o ? [] : [i]));
const owned = (s: State, seat: number) => CITIES.filter((c) => s.lands[c]!.owner === seat);

/** The owner holds every city of this city's group. */
export function wholeGroup(lands: (Land | null)[], space: number): boolean {
  const owner = lands[space]?.owner ?? -1;
  return owner >= 0 && GROUPS[BOARD[space].group!].every((c) => lands[c]!.owner === owner);
}

/** The toll a visitor pays on `space` now (0 when unowned or mortgaged). */
export function toll(lands: (Land | null)[], space: number): number {
  const l = lands[space];
  if (!l || l.owner < 0 || l.mortgaged) return 0;
  return baseToll(space, l.level) * (wholeGroup(lands, space) ? 2 : 1);
}

/** Cash + land at its price (half when mortgaged) + what was paid for buildings. */
export function worthOf(cash: number[], lands: (Land | null)[], seat: number): number {
  let w = cash[seat];
  for (const c of CITIES) {
    const l = lands[c]!;
    if (l.owner !== seat) continue;
    w += (l.mortgaged ? mortgageValue(c) : BOARD[c].price!) + l.level * BOARD[c].house!;
  }
  return w;
}

/** What a seat could raise by selling every building and mortgaging every city. */
export function liquidation(s: Pick<State, 'cash' | 'lands'>, seat: number): number {
  let v = s.cash[seat];
  for (const c of CITIES) {
    const l = s.lands[c]!;
    if (l.owner !== seat) continue;
    v += l.level * sellValue(c) + (l.mortgaged ? 0 : mortgageValue(c));
  }
  return v;
}

const owedBy = (s: State, seat: number) => s.debts.filter((d) => d.from === seat).reduce((a, d) => a + d.amount, 0);

/* ------------------------------------------------------------ turn flow */

function over(s: State, why: 'last' | 'rounds') {
  s.phase = 'over';
  s.end = why;
  s.debts = [];
  s.trade = null;
}

function nextTurn(s: State): State {
  const live = alive(s);
  if (live.length <= 1) {
    over(s, 'last');
    return s;
  }
  let next = s.current;
  do next = (next + 1) % s.names.length;
  while (s.out[next]);
  if (next <= s.current) s.round += 1;
  s.current = next;
  s.doubles = 0;
  s.again = false;
  s.trades = 0;
  s.dice = null;
  s.phase = 'roll';
  if ((s.rounds > 0 && s.round > s.rounds) || s.round > SAFETY_ROUNDS) {
    s.round -= 1;
    over(s, 'rounds');
  }
  return s;
}

/** The move is settled: roll again after doubles, else wait for "end turn". */
function afterMove(s: State): State {
  if (s.phase === 'over') return s;
  if (s.out[s.current]) return nextTurn(s);
  s.phase = s.again ? 'roll' : 'done';
  return s;
}

/** Pay every debt that can be paid; stop on the first that cannot (its payer must act). */
function settle(s: State): State {
  while (s.debts.length) {
    const d = s.debts[0];
    if (s.out[d.from]) {
      s.debts.shift();
      continue;
    }
    if (d.to >= 0 && s.out[d.to]) d.to = BANK;
    if (s.cash[d.from] < d.amount) {
      s.phase = 'debt';
      return s;
    }
    transfer(s, d.from, d.to, d.amount);
    log(s, { k: `pay-${d.why}`, s: d.from, to: d.to, a: d.amount, sp: d.space });
    s.debts.shift();
  }
  return afterMove(s);
}

function owe(s: State, debts: Debt[]): State {
  s.debts = [...s.debts, ...debts.filter((d) => d.amount > 0)];
  return settle(s);
}

function toIsland(s: State, seat: number) {
  s.pos[seat] = ISLAND;
  s.island[seat] = 0;
  s.tour[seat] = false;
  if (seat === s.current) s.again = false;
}

/** Move `seat` forward to `to`; passing or landing on Start pays the salary. */
function advanceTo(s: State, seat: number, to: number) {
  const from = s.pos[seat];
  if (to <= from || to === 0) {
    bank(s, seat, SALARY);
    log(s, { k: 'salary', s: seat, a: SALARY });
  }
  s.pos[seat] = to;
}

/** Resolve the space the current player now stands on. */
function land(s: State): State {
  const seat = s.current;
  const p = s.pos[seat];
  const sp = BOARD[p];
  switch (sp.kind) {
    case 'start':
      return afterMove(s);
    case 'city': {
      const l = s.lands[p]!;
      if (l.owner < 0) {
        s.phase = 'buy';
        return s;
      }
      if (l.owner === seat) {
        if (!l.mortgaged && l.level < MAX_LEVEL) {
          s.phase = 'build';
          return s;
        }
        return afterMove(s);
      }
      const amount = toll(s.lands, p);
      if (amount === 0) {
        log(s, { k: 'free', s: seat, sp: p, to: l.owner });
        return afterMove(s);
      }
      return owe(s, [{ from: seat, to: l.owner, amount, why: 'toll', space: p }]);
    }
    case 'key':
      return draw(s);
    case 'island':
      toIsland(s, seat);
      log(s, { k: 'island', s: seat });
      return afterMove(s);
    case 'fund': {
      const a = s.fund;
      if (a > 0) transfer(s, TO_FUND, seat, a);
      log(s, { k: 'fund', s: seat, a });
      return afterMove(s);
    }
    case 'tour':
      s.tour[seat] = true;
      s.again = false;
      log(s, { k: 'tour', s: seat });
      return afterMove(s);
    case 'tax':
      return owe(s, [{ from: seat, to: TO_FUND, amount: TAX, why: 'tax', space: p }]);
  }
}

function draw(s: State): State {
  const seat = s.current;
  const id = s.deck[0];
  s.deck = s.deck.slice(1);
  if (id !== PASS_CARD) s.deck.push(id);
  s.card = { id, seat, n: s.seq + 1 };
  log(s, { k: 'card', s: seat, c: id });
  const c = CARDS[id];
  const others = alive(s).filter((i) => i !== seat);
  switch (c.k) {
    case 'gain':
      bank(s, seat, c.amount);
      return afterMove(s);
    case 'payFund':
      return owe(s, [{ from: seat, to: TO_FUND, amount: c.amount, why: 'card', space: s.pos[seat] }]);
    case 'payBank':
      return owe(s, [{ from: seat, to: BANK, amount: c.amount, why: 'card', space: s.pos[seat] }]);
    case 'repairs': {
      let amount = 0;
      for (const city of owned(s, seat)) {
        const lv = s.lands[city]!.level;
        amount += lv === MAX_LEVEL ? c.hotel : lv * c.house;
      }
      return owe(s, [{ from: seat, to: BANK, amount, why: 'card', space: s.pos[seat] }]);
    }
    case 'birthday':
      return owe(s, others.map((o) => ({ from: o, to: seat, amount: c.amount, why: 'birthday' as const, space: s.pos[seat] })));
    case 'treat':
      return owe(s, others.map((o) => ({ from: seat, to: o, amount: c.amount, why: 'treat' as const, space: s.pos[seat] })));
    case 'goto':
      advanceTo(s, seat, c.space);
      return land(s);
    case 'back':
      s.pos[seat] = (s.pos[seat] - c.steps + SPACES) % SPACES;
      return land(s);
    case 'island':
      toIsland(s, seat);
      return afterMove(s);
    case 'pass':
      s.passHolder = seat;
      return afterMove(s);
  }
}

function rollDice(s: State, random: () => number): [number, number] {
  const d: [number, number] = [1 + randomInt(random, 6), 1 + randomInt(random, 6)];
  s.dice = d;
  return d;
}

function moveBy(s: State, steps: number): State {
  const seat = s.current;
  advanceTo(s, seat, (s.pos[seat] + steps) % SPACES);
  return land(s);
}

/** Sell everything, pay the creditors in order as far as it goes, hand the cities back to the bank. */
function goBankrupt(s: State, seat: number): State {
  for (const c of CITIES) {
    const l = s.lands[c]!;
    if (l.owner !== seat) continue;
    bank(s, seat, l.level * sellValue(c) + (l.mortgaged ? 0 : mortgageValue(c)));
    s.lands[c] = { owner: -1, level: 0, mortgaged: false };
  }
  for (const d of s.debts.filter((x) => x.from === seat)) {
    const to = d.to >= 0 && s.out[d.to] ? BANK : d.to;
    const a = Math.min(s.cash[seat], d.amount);
    if (a > 0) transfer(s, seat, to, a);
  }
  if (s.cash[seat] > 0) transfer(s, seat, BANK, s.cash[seat]);
  s.debts = s.debts.filter((x) => x.from !== seat);
  if (s.passHolder === seat) {
    s.passHolder = -1;
    s.deck.push(PASS_CARD);
  }
  s.out[seat] = true;
  s.outOrder.push(seat);
  s.island[seat] = -1;
  s.tour[seat] = false;
  log(s, { k: 'bankrupt', s: seat });
  if (alive(s).length <= 1) {
    over(s, 'last');
    return s;
  }
  return settle(s);
}

/* ------------------------------------------------------------ validation */

const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

/** Who may act on their own money now (sell, mortgage, redeem). */
function manager(s: State): number {
  if (s.phase === 'debt') return s.debts[0]?.from ?? -1;
  if (s.phase === 'roll' || s.phase === 'buy' || s.phase === 'done') return s.current;
  return -1;
}

function offerError(s: State, o: Offer): string | null {
  if (!isInt(o.to) || o.to < 0 || o.to >= s.names.length || o.to === o.from || s.out[o.to]) return 'bad-partner';
  if (!Array.isArray(o.give) || !Array.isArray(o.get) || o.give.length > CITIES.length || o.get.length > CITIES.length) return 'bad-action';
  if (!isInt(o.cash)) return 'bad-action';
  for (const [list, who] of [
    [o.give, o.from],
    [o.get, o.to],
  ] as const) {
    if (new Set(list).size !== list.length) return 'bad-action';
    for (const c of list) {
      if (!isInt(c) || !isCity(c)) return 'bad-action';
      if (s.lands[c]!.owner !== who) return 'not-owner';
    }
  }
  if (o.give.length + o.get.length === 0) return 'empty-offer';
  if (o.cash > 0 && s.cash[o.from] < o.cash) return 'no-cash';
  if (o.cash < 0 && s.cash[o.to] < -o.cash) return 'partner-cash';
  return null;
}

/* ------------------------------------------------------------ the engine */

const engine: GameEngine<State, Action, View, Options> = {
  id: 'marble',
  minPlayers: 2,
  maxPlayers: 6,
  options: {
    defaults: { rounds: 20 },
    sanitize: (raw, prev) => {
      const r = (raw as Partial<Options> | null)?.rounds;
      return { rounds: typeof r === 'number' && ROUND_OPTIONS.includes(r) ? r : prev.rounds };
    },
  },

  setup(players, options, ctx) {
    const n = players.length;
    return {
      names: players.map((p) => p.name),
      cash: Array(n).fill(START_CASH),
      pos: Array(n).fill(0),
      out: Array(n).fill(false),
      outOrder: [],
      lands: BOARD.map((sp) => (sp.kind === 'city' ? { owner: -1, level: 0, mortgaged: false } : null)),
      fund: 0,
      bankNet: 0,
      startMoney: START_CASH * n,
      deck: shuffle(
        ctx.random,
        CARDS.map((_, i) => i),
      ),
      passHolder: -1,
      island: Array(n).fill(-1),
      tour: Array(n).fill(false),
      current: 0,
      phase: 'roll',
      doubles: 0,
      again: false,
      dice: null,
      debts: [],
      round: 1,
      rounds: options.rounds,
      trade: null,
      tradeBack: 'roll',
      trades: 0,
      log: [],
      seq: 0,
      card: null,
      end: null,
    };
  },

  pending(s) {
    if (s.phase === 'over') return [];
    if (s.phase === 'debt') return s.debts.length ? [s.debts[0].from] : [];
    if (s.phase === 'trade') return s.trade ? [s.trade.to] : [];
    return [s.current];
  },

  act(state, seat, action, ctx) {
    if (!engine.pending(state).includes(seat)) return err('not-your-turn');
    const a = action as Partial<Action> & Record<string, unknown>;
    if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.type !== 'string') return err('bad-action');
    const s = clone(state);
    const me = seat;

    // Money management: sell a building step, mortgage, lift a mortgage.
    if (a.type === 'sell' || a.type === 'mortgage' || a.type === 'redeem') {
      if (manager(s) !== me) return err('not-now');
      const c = a.space;
      if (!isInt(c) || !isCity(c)) return err('bad-action');
      const l = s.lands[c]!;
      if (l.owner !== me) return err('not-owner');
      if (a.type === 'sell') {
        if (l.level === 0) return err('no-buildings');
        l.level -= 1;
        bank(s, me, sellValue(c));
        log(s, { k: 'sell', s: me, sp: c, a: sellValue(c) });
      } else if (a.type === 'mortgage') {
        if (l.mortgaged) return err('mortgaged');
        if (l.level > 0) return err('has-buildings');
        l.mortgaged = true;
        bank(s, me, mortgageValue(c));
        log(s, { k: 'mortgage', s: me, sp: c, a: mortgageValue(c) });
      } else {
        if (s.phase === 'debt') return err('not-now');
        if (!l.mortgaged) return err('not-mortgaged');
        if (s.cash[me] < redeemCost(c)) return err('no-cash');
        l.mortgaged = false;
        bank(s, me, -redeemCost(c));
        log(s, { k: 'redeem', s: me, sp: c, a: redeemCost(c) });
      }
      return ok(s);
    }

    switch (s.phase) {
      case 'roll': {
        if (a.type === 'offer') return offer(s, me, a);
        if (s.tour[me]) {
          if (a.type !== 'fly') return err(a.type === 'roll' ? 'must-fly' : 'bad-action');
          if (!isInt(a.to) || a.to < 0 || a.to >= SPACES || a.to === TOUR) return err('bad-space');
          s.tour[me] = false;
          s.again = false;
          s.dice = null;
          log(s, { k: 'fly', s: me, sp: a.to });
          advanceTo(s, me, a.to);
          return ok(land(s));
        }
        if (s.island[me] >= 0) {
          if (a.type === 'fine') {
            if (s.cash[me] < ISLAND_FINE) return err('no-cash');
            transfer(s, me, TO_FUND, ISLAND_FINE);
            s.island[me] = -1;
            log(s, { k: 'fine', s: me, a: ISLAND_FINE });
            return ok(s);
          }
          if (a.type === 'pass') {
            if (s.passHolder !== me) return err('no-pass');
            s.passHolder = -1;
            s.deck.push(PASS_CARD);
            s.island[me] = -1;
            log(s, { k: 'use-pass', s: me });
            return ok(s);
          }
          if (a.type !== 'roll') return err('bad-action');
          const [x, y] = rollDice(s, ctx.random);
          s.again = false;
          if (x === y || s.island[me] + 1 >= ISLAND_TRIES) {
            log(s, { k: x === y ? 'escape' : 'leave', s: me, d: [x, y] });
            s.island[me] = -1;
            return ok(moveBy(s, x + y));
          }
          s.island[me] += 1;
          log(s, { k: 'stuck', s: me, d: [x, y], a: ISLAND_TRIES - s.island[me] });
          s.phase = 'done';
          return ok(s);
        }
        if (a.type !== 'roll') return err('bad-action');
        const [x, y] = rollDice(s, ctx.random);
        if (x === y) s.doubles += 1;
        if (x === y && s.doubles >= 3) {
          log(s, { k: 'three', s: me, d: [x, y] });
          toIsland(s, me);
          return ok(afterMove(s));
        }
        s.again = x === y;
        log(s, { k: 'roll', s: me, d: [x, y] });
        return ok(moveBy(s, x + y));
      }

      case 'buy': {
        const c = s.pos[me];
        if (a.type === 'skip') {
          log(s, { k: 'pass-buy', s: me, sp: c });
          return ok(afterMove(s));
        }
        if (a.type !== 'buy') return err('bad-action');
        const price = BOARD[c].price!;
        if (s.cash[me] < price) return err('no-cash');
        bank(s, me, -price);
        s.lands[c] = { owner: me, level: 0, mortgaged: false };
        log(s, { k: 'buy', s: me, sp: c, a: price });
        return ok(afterMove(s));
      }

      case 'build': {
        const c = s.pos[me];
        if (a.type === 'skip') return ok(afterMove(s));
        if (a.type !== 'build') return err('bad-action');
        const l = s.lands[c]!;
        const cost = BOARD[c].house!;
        if (s.cash[me] < cost) return err('no-cash');
        l.level += 1;
        bank(s, me, -cost);
        log(s, { k: 'build', s: me, sp: c, a: cost, c: l.level });
        if (l.level >= MAX_LEVEL || s.cash[me] < cost) return ok(afterMove(s));
        return ok(s);
      }

      case 'done':
        if (a.type === 'offer') return offer(s, me, a);
        if (a.type !== 'end') return err('bad-action');
        return ok(nextTurn(s));

      case 'debt': {
        if (a.type === 'pay') {
          const d = s.debts[0];
          if (s.cash[me] < d.amount) return err('no-cash');
          return ok(settle(s));
        }
        if (a.type === 'bankrupt') {
          if (liquidation(s, me) >= owedBy(s, me)) return err('can-pay');
          return ok(goBankrupt(s, me));
        }
        return err('bad-action');
      }

      case 'trade': {
        const o = s.trade!;
        if (a.type === 'decline') {
          log(s, { k: 'declined', s: me, to: o.from });
        } else if (a.type === 'accept') {
          const e = offerError(s, o);
          if (e) return err(e);
          for (const c of o.give) s.lands[c]!.owner = o.to;
          for (const c of o.get) s.lands[c]!.owner = o.from;
          if (o.cash > 0) transfer(s, o.from, o.to, o.cash);
          if (o.cash < 0) transfer(s, o.to, o.from, -o.cash);
          log(s, { k: 'traded', s: o.from, to: o.to, a: o.cash });
        } else return err('bad-action');
        s.trade = null;
        s.phase = s.tradeBack;
        return ok(s);
      }
    }
    return err('not-now');
  },

  view(s, seat) {
    return {
      me: seat,
      names: s.names,
      cash: [...s.cash],
      worth: s.names.map((_, i) => (s.out[i] ? 0 : worthOf(s.cash, s.lands, i))),
      pos: [...s.pos],
      out: [...s.out],
      lands: s.lands.map((l) => (l ? { ...l } : null)),
      fund: s.fund,
      deckCount: s.deck.length,
      passHolder: s.passHolder,
      island: [...s.island],
      tour: [...s.tour],
      current: s.current,
      phase: s.phase,
      doubles: s.doubles,
      again: s.again,
      dice: s.dice ? [...s.dice] : null,
      debts: s.debts.map((d) => ({ ...d })),
      round: s.round,
      rounds: s.rounds,
      trade: s.trade ? { ...s.trade, give: [...s.trade.give], get: [...s.trade.get] } : null,
      trades: s.trades,
      log: s.log.map((e) => ({ ...e })),
      card: s.card ? { ...s.card } : null,
      end: s.end,
    };
  },

  bot: (s, seat) => botMove(s, seat),

  legalActions(s, seat) {
    if (!engine.pending(s).includes(seat)) return [];
    const out: Action[] = [];
    const manage = () => {
      if (manager(s) !== seat) return;
      const mine = owned(s, seat);
      const sell = mine.find((c) => s.lands[c]!.level > 0);
      const mort = mine.find((c) => s.lands[c]!.level === 0 && !s.lands[c]!.mortgaged);
      const red = mine.find((c) => s.lands[c]!.mortgaged && s.cash[seat] >= redeemCost(c));
      if (sell !== undefined) out.push({ type: 'sell', space: sell });
      if (mort !== undefined) out.push({ type: 'mortgage', space: mort });
      if (red !== undefined && s.phase !== 'debt') out.push({ type: 'redeem', space: red });
    };
    const sampleOffer = () => {
      if (s.trades >= TRADES_PER_TURN) return;
      const mine = owned(s, seat);
      for (const o of alive(s)) {
        if (o === seat) continue;
        const theirs = owned(s, o);
        if (mine.length && theirs.length) return void out.push({ type: 'offer', to: o, give: [mine[0]], get: [theirs[0]], cash: 0 });
        if (mine.length) return void out.push({ type: 'offer', to: o, give: [mine[0]], get: [], cash: -Math.min(s.cash[o], BOARD[mine[0]].price!) });
        if (theirs.length && s.cash[seat] > 0) return void out.push({ type: 'offer', to: o, give: [], get: [theirs[0]], cash: Math.min(s.cash[seat], BOARD[theirs[0]].price!) });
      }
    };
    switch (s.phase) {
      case 'roll':
        if (s.tour[seat]) out.push({ type: 'fly', to: 0 }, { type: 'fly', to: 31 }, { type: 'fly', to: 9 }, { type: 'fly', to: 19 });
        else if (s.island[seat] >= 0) {
          out.push({ type: 'roll' });
          if (s.cash[seat] >= ISLAND_FINE) out.push({ type: 'fine' });
          if (s.passHolder === seat) out.push({ type: 'pass' });
        } else out.push({ type: 'roll' });
        manage();
        sampleOffer();
        break;
      case 'buy':
        out.push({ type: 'skip' });
        if (s.cash[seat] >= BOARD[s.pos[seat]].price!) out.push({ type: 'buy' });
        manage();
        break;
      case 'build':
        out.push({ type: 'skip' });
        if (s.cash[seat] >= BOARD[s.pos[seat]].house!) out.push({ type: 'build' });
        break;
      case 'done':
        out.push({ type: 'end' });
        manage();
        sampleOffer();
        break;
      case 'debt':
        if (s.cash[seat] >= s.debts[0].amount) out.push({ type: 'pay' });
        if (liquidation(s, seat) < owedBy(s, seat)) out.push({ type: 'bankrupt' });
        manage();
        break;
      case 'trade':
        out.push({ type: 'decline' });
        if (!offerError(s, s.trade!)) out.push({ type: 'accept' });
        break;
    }
    return out;
  },

  result(s): GameResult | null {
    if (s.phase !== 'over') return null;
    const worth = s.names.map((_, i) => (s.out[i] ? 0 : worthOf(s.cash, s.lands, i)));
    // Players still in, by worth; then the bankrupt, the last to fall first.
    const key = (i: number) => (s.out[i] ? [0, s.outOrder.indexOf(i)] : [1, worth[i]]);
    const better = (a: number, b: number) => {
      const [x, y] = [key(a), key(b)];
      return x[0] !== y[0] ? x[0] > y[0] : x[0] === 1 ? x[1] > y[1] : x[1] > y[1];
    };
    const seats = s.names.map((_, i) => i);
    const standings: Standing[] = seats
      .map((i) => ({ seat: i, score: worth[i], rank: 1 + seats.filter((j) => better(j, i)).length, ...(s.out[i] ? { note: 'bankrupt' } : {}) }))
      .sort((a, b) => a.rank - b.rank || a.seat - b.seat);
    return { standings, scoreLabel: 'marble.score' };
  },

  check(s) {
    const total = s.cash.reduce((a, b) => a + b, 0) + s.fund;
    if (total !== s.startMoney + s.bankNet) return `money not conserved: players+fund ${total}, start ${s.startMoney} + bank flows ${s.bankNet}`;
    if (s.cash.some((c) => !Number.isInteger(c) || c < 0)) return `negative or fractional cash ${s.cash.join(',')}`;
    if (s.fund < 0) return 'negative fund';
    for (let i = 0; i < SPACES; i++) {
      const l = s.lands[i];
      if (isCity(i) !== (l !== null)) return `space ${i} land record does not match the board`;
      if (!l) continue;
      if (l.level < 0 || l.level > MAX_LEVEL) return `space ${i} level ${l.level}`;
      if (l.owner < 0 && (l.level || l.mortgaged)) return `bank-held space ${i} has buildings or a mortgage`;
      if (l.mortgaged && l.level) return `mortgaged space ${i} has buildings`;
      if (l.owner >= 0 && s.out[l.owner]) return `bankrupt seat ${l.owner} still owns ${i}`;
    }
    for (let i = 0; i < s.names.length; i++) {
      if (s.out[i] && s.cash[i] !== 0) return `bankrupt seat ${i} holds cash`;
      if (s.pos[i] < 0 || s.pos[i] >= SPACES) return `seat ${i} off the board`;
      if (s.island[i] < -1 || s.island[i] >= ISLAND_TRIES) return `seat ${i} island tries ${s.island[i]}`;
      if (s.island[i] >= 0 && s.pos[i] !== ISLAND) return `seat ${i} stranded away from the island`;
      if (s.tour[i] && s.pos[i] !== TOUR) return `seat ${i} waits to fly away from the airport`;
    }
    const cards = [...s.deck, ...(s.passHolder >= 0 ? [PASS_CARD] : [])].sort((a, b) => a - b);
    if (cards.length !== CARDS.length || cards.some((c, i) => c !== i)) return `golden key cards lost or doubled: ${cards.join(',')}`;
    if (s.passHolder >= 0 && s.out[s.passHolder]) return 'a bankrupt player holds the pass';
    if (new Set(s.outOrder).size !== s.outOrder.length || s.outOrder.some((i) => !s.out[i])) return 'bankruptcy order is wrong';
    if (s.out.filter(Boolean).length !== s.outOrder.length) return 'bankruptcy order misses a seat';
    if (s.phase === 'debt') {
      if (!s.debts.length) return 'debt phase without a debt';
      if (s.out[s.debts[0].from]) return 'a bankrupt player is asked to pay';
    } else if (s.debts.length) return `debts left outside the debt phase (${s.phase})`;
    if ((s.phase === 'trade') !== (s.trade !== null)) return 'offer and phase disagree';
    if (s.phase !== 'over') {
      if (s.out[s.current]) return 'a bankrupt player has the turn';
      if (s.out.filter((o) => !o).length < 2) return 'one player left but the game goes on';
    }
    if (s.trades > TRADES_PER_TURN) return 'too many offers this turn';
    return null;
  },
};

function offer(s: State, me: number, a: Record<string, unknown>) {
  if (s.trades >= TRADES_PER_TURN) return err<State>('too-many-offers');
  const o: Offer = { from: me, to: a.to as number, give: a.give as number[], get: a.get as number[], cash: a.cash as number };
  const e = offerError(s, o);
  if (e) return err<State>(e);
  s.trade = { ...o, give: [...o.give].sort((x, y) => x - y), get: [...o.get].sort((x, y) => x - y) };
  s.tradeBack = s.phase;
  s.phase = 'trade';
  s.trades += 1;
  log(s, { k: 'offer', s: me, to: o.to });
  return ok(s);
}

/* ------------------------------------------------------------ the computer player */

/** Cash a computer player keeps in hand at the least. */
const RESERVE = 100;
/** Rounds before the limit from which a computer player starts to take more risk. */
const ENDGAME = 8;
/** Share of the worst toll kept in cash. */
const RESERVE_SHARE = 1;
/** Share of the worst toll that selling everything must still cover after spending. */
const COVER_SHARE = 2;

/** The biggest toll a rival's city charges now: what one unlucky landing costs. */
function danger(s: State, seat: number): number {
  let most = 0;
  for (const c of CITIES) {
    const l = s.lands[c]!;
    if (l.owner >= 0 && l.owner !== seat) most = Math.max(most, toll(s.lands, c));
  }
  return most;
}

/** How a computer player sees its money: cash, what it could raise, the cash it keeps, the worst toll it must survive. */
interface Purse {
  cash: number;
  liquid: number;
  reserve: number;
  danger: number;
}

function purse(s: State, seat: number): Purse {
  // Near the round limit there are fewer turns left to land on a big toll: risk more.
  const left = s.rounds > 0 ? s.rounds - s.round + 1 : Infinity;
  const d = danger(s, seat) * Math.min(1, left / ENDGAME);
  return { cash: s.cash[seat], liquid: liquidation(s, seat), danger: d, reserve: Math.max(RESERVE, Math.round(d * RESERVE_SHARE)) };
}

/** Spending `cost` (of which `keep` could be raised again by selling or mortgaging) leaves enough cash and enough to sell. `ease` relaxes both for a city worth stretching for. */
function affordable(p: Purse, cost: number, keep: number, ease = 0): boolean {
  return p.cash >= cost && p.cash - cost >= p.reserve - ease && p.liquid - cost + keep >= p.danger * COVER_SHARE - ease;
}

/** How much a city is worth having beyond its price: completing an own group, or blocking a rival's. */
function groupPull(s: State, seat: number, c: number): number {
  const group = GROUPS[BOARD[c].group!];
  const others = group.filter((g) => g !== c);
  const owners = new Set(others.map((g) => s.lands[g]!.owner));
  if (owners.size === 1 && owners.has(seat)) return 2; // completes my group
  if (others.some((g) => s.lands[g]!.owner === seat) && !others.some((g) => s.lands[g]!.owner >= 0 && s.lands[g]!.owner !== seat)) return 1; // on the way
  if (owners.size === 1 && !owners.has(-1)) return 1; // blocks a rival's group
  return 0;
}

/** A city's value in a trade: its price, less the loan still on it, plus what its buildings cost. */
export const tradeValue = (s: State, c: number) => BOARD[c].price! - (s.lands[c]!.mortgaged ? redeemCost(c) : 0) + s.lands[c]!.level * BOARD[c].house!;

/** Rounds of tolls a computer player counts when a trade changes who collects them. */
const TOLL_ROUNDS = 8;
/** About how often one player lands on a given space in a round (some 1.2 landings a turn over 32 spaces). */
const LAND_RATE = 1 / 28;

/** The board as it would stand after the offer is accepted (buildings and mortgages stay with their city). */
const afterTrade = (s: State, o: Offer) => s.lands.map((l, i) => (l ? { ...l, owner: o.give.includes(i) ? o.to : o.get.includes(i) ? o.from : l.owner } : null));

/** The tolls a seat's cities charge now, all added up. */
const tollIncome = (lands: (Land | null)[], seat: number) => CITIES.reduce((a, c) => a + (lands[c]!.owner === seat ? toll(lands, c) : 0), 0);

/**
 * What an offer is worth to `seat` (either side of it), before the cash: the cities it gets less the cities it gives,
 * at their trade value, plus the tolls it will collect from every rival and less the tolls it will pay the other side
 * over the next rounds (buildings and whole-group doubling included). Only the board after the trade counts, so a
 * run of trades that ends where it started is worth nothing, and accepting only deals worth at least 0 cannot be farmed.
 */
function tradeGain(s: State, seat: number, o: Offer, after = afterTrade(s, o)): number {
  const other = seat === o.to ? o.from : o.to;
  const [gets, gives] = seat === o.to ? [o.give, o.get] : [o.get, o.give];
  const value = (list: number[]) => list.reduce((a, c) => a + tradeValue(s, c), 0);
  // Only whole rounds still to come: tolls the game ends before collecting count for nothing in total worth.
  const left = Math.min(TOLL_ROUNDS, s.rounds > 0 ? s.rounds - s.round : TOLL_ROUNDS);
  const collect = (tollIncome(after, seat) - tollIncome(s.lands, seat)) * (alive(s).length - 1);
  const pay = tollIncome(after, other) - tollIncome(s.lands, other);
  return value(gets) - value(gives) + (collect - pay) * left * LAND_RATE;
}

/** The cheapest way to raise money: lift the least toll per coin, mortgaging (lose 10 % later) before selling buildings (lose half). */
function cheapestRaise(s: State, seat: number): Action | null {
  let best: { a: Action; cost: number } | null = null;
  for (const c of owned(s, seat)) {
    const l = s.lands[c]!;
    let opt: { a: Action; cost: number } | null = null;
    if (l.level > 0) {
      const drop = toll(s.lands, c) - toll(s.lands.map((x, i) => (i === c ? { ...x!, level: l.level - 1 } : x)), c);
      opt = { a: { type: 'sell', space: c }, cost: 1 + drop / sellValue(c) };
    } else if (!l.mortgaged) opt = { a: { type: 'mortgage', space: c }, cost: 0.1 + toll(s.lands, c) / mortgageValue(c) };
    if (opt && (!best || opt.cost < best.cost)) best = opt;
  }
  return best?.a ?? null;
}

/** Lift a mortgage when there is plenty to spare; the city that charges the most first. */
function redeemMove(s: State, seat: number): Action | null {
  if (s.rounds > 0 && s.round >= s.rounds) return null; // worth counts a mortgaged city at its loan: lifting it now only costs the 10 %
  const p = purse(s, seat);
  const cands = owned(s, seat)
    .filter((c) => s.lands[c]!.mortgaged && affordable(p, redeemCost(c) + 100, mortgageValue(c)))
    .sort((a, b) => BOARD[b].price! - BOARD[a].price!);
  return cands.length ? { type: 'redeem', space: cands[0] } : null;
}

/** Where to fly from the airport: a city to buy or build on, the fund, or Start; never onto a rival's toll. */
function flight(s: State, seat: number): number {
  const p = purse(s, seat);
  let best = { to: 0, score: -Infinity };
  for (let to = 0; to < SPACES; to++) {
    if (to === TOUR) continue;
    let score = to < TOUR ? SALARY : 0; // flying round past Start pays the salary
    const sp = BOARD[to];
    const l = s.lands[to];
    if (sp.kind === 'city' && l) {
      if (l.owner < 0) score += affordable(p, sp.price!, mortgageValue(to), 50) ? sp.price! * (1 + groupPull(s, seat, to)) : -50;
      else if (l.owner === seat) score += !l.mortgaged && l.level < MAX_LEVEL && affordable(p, sp.house!, sellValue(to)) ? baseToll(to, l.level + 1) : 0;
      else score -= toll(s.lands, to) * 2;
    } else if (sp.kind === 'fund') score += s.fund;
    else if (sp.kind === 'tax') score -= TAX;
    else if (sp.kind === 'island') score -= 150;
    if (score > best.score) best = { to, score };
  }
  return best.to;
}

/** A sensible, never-failing move: keep a reserve sized to the tolls on the board, buy and build with it, raise money the cheapest way, accept only fair trades. */
export function botMove(s: State, seat: number): Action {
  switch (s.phase) {
    case 'trade': {
      const o = s.trade!;
      if (offerError(s, o)) return { type: 'decline' };
      const after = afterTrade(s, o);
      // Never hand the proposer a whole colour group, never break up my own.
      if (o.get.some((c) => wholeGroup(after, c) || wholeGroup(s.lands, c))) return { type: 'decline' };
      // Completing my own group is priced in: tradeGain counts the doubled tolls.
      const gain = tradeGain(s, seat, o, after) + o.cash;
      // Paying cash: keep the reserve and enough to sell to survive the worst toll, both as the board stands after the trade.
      const enough = o.cash >= 0 || affordable(purse({ ...s, lands: after }, seat), -o.cash, 0);
      return gain >= 0 && enough ? { type: 'accept' } : { type: 'decline' };
    }
    case 'debt': {
      if (s.cash[seat] >= s.debts[0].amount) return { type: 'pay' };
      // Selling everything would not cover it: the end is the same, skip the selling.
      if (liquidation(s, seat) < owedBy(s, seat)) return { type: 'bankrupt' };
      return cheapestRaise(s, seat) ?? { type: 'bankrupt' };
    }
    case 'roll': {
      if (s.tour[seat]) return { type: 'fly', to: flight(s, seat) };
      if (s.island[seat] >= 0) {
        // Out quickly while there are cities to buy; once the board is built up, the island is a safe place to wait.
        const p = purse(s, seat);
        const forSale = CITIES.filter((c) => s.lands[c]!.owner < 0).length;
        if (forSale >= 4 && p.cash - ISLAND_FINE >= p.reserve + 200) return s.passHolder === seat ? { type: 'pass' } : { type: 'fine' };
        return { type: 'roll' };
      }
      return redeemMove(s, seat) ?? { type: 'roll' };
    }
    case 'buy': {
      const c = s.pos[seat];
      const pull = groupPull(s, seat, c);
      return affordable(purse(s, seat), BOARD[c].price!, mortgageValue(c), pull * 75) ? { type: 'buy' } : { type: 'skip' };
    }
    case 'build': {
      const c = s.pos[seat];
      return affordable(purse(s, seat), BOARD[c].house!, sellValue(c)) ? { type: 'build' } : { type: 'skip' };
    }
    case 'done': {
      const red = redeemMove(s, seat);
      if (red) return red;
      // Every third round, offer to buy the one city that would complete a colour group: its trade value (buildings
      // at cost) plus half its price, but never more than the city and its tolls are worth to me.
      if (s.trades === 0 && s.round % 3 === 0) {
        const p = purse(s, seat);
        for (const group of GROUPS) {
          const missing = group.filter((c) => s.lands[c]!.owner !== seat);
          if (missing.length !== 1 || group.length < 2) continue;
          const c = missing[0];
          const l = s.lands[c]!;
          if (l.owner < 0 || !group.some((g) => s.lands[g]!.owner === seat)) continue;
          const worth = tradeGain(s, seat, { from: seat, to: l.owner, give: [], get: [c], cash: 0 });
          const cash = Math.min(Math.ceil((tradeValue(s, c) + BOARD[c].price! / 2) / 10) * 10, Math.floor(worth));
          if (cash > 0 && worth >= tradeValue(s, c) && affordable(p, cash, l.level * sellValue(c) + (l.mortgaged ? 0 : mortgageValue(c))))
            return { type: 'offer', to: l.owner, give: [], get: [c], cash };
        }
      }
      return { type: 'end' };
    }
    default:
      return { type: 'end' };
  }
}

export default engine;
