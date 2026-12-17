/**
 * World trader: a Blue Marble / Monopoly style lap game on our own 40-space board.
 *
 * Rules (the rulebook says the same in words):
 *  - Everyone starts with START_CASH at Start. Roll two dice and move clockwise.
 *    Passing or landing on Start pays the SALARY (the figures are in engine/board.ts).
 *  - Doubles: roll again after the move. The third doubles in one turn sends
 *    you straight to the desert island without moving.
 *  - An unowned city may be bought at its price. When you land on your own
 *    city again later (not on the turn you buy it) you may build, one step at
 *    a time: three houses, then a hotel. On someone else's city you pay its
 *    toll: price/10 × TOLL_MULT by level, doubled when the owner holds the
 *    whole colour group; no toll on a mortgaged city.
 *  - Golden key spaces draw the top card of a 32-card deck (the card goes back
 *    under the deck; the island pass and three other cards are kept until used).
 *    The newer card kinds live in their own block at the end of this file.
 *  - Desert island (corner): you are stranded. On each of your next turns pay
 *    100 to the charity fund and roll, use a pass, or roll for doubles. Doubles
 *    take you off (no extra roll); after the third miss you leave anyway with
 *    that roll.
 *  - Charity fund (corner): fines, the tax space and some cards pay into it;
 *    landing here takes the whole fund. Except the tax office: when the one
 *    richest player (total worth, strictly ahead of everyone, as it stood at the
 *    start of their turn) lands here with money in the fund, they take nothing
 *    and pay the fund's amount into it.
 *  - World tour (corner): next turn, instead of rolling, fly to any space
 *    (passing Start pays the salary).
 *  - Money: sell building steps back to the bank for half, mortgage an empty
 *    city for half its price, lift a mortgage for the loan + 10 %, or sell a
 *    city to the bank for three quarters of its price (one quarter when it is
 *    mortgaged: the bank keeps the loan), its buildings at half; the city is
 *    then for sale again at full price to whoever lands on it. Trade
 *    cities and cash with other players on your turn: a city keeps its
 *    buildings (same level) and its mortgage when it changes hands.
 *  - Owing more than you have: raise money, then pay. If even selling
 *    every city to the bank cannot cover it you are bankrupt: everything is sold
 *    to the bank, the creditor gets what that raises.
 *  - The game ends as soon as one player goes bankrupt (that player is last, the
 *    rest by total worth), or after the host's round limit (richest total worth
 *    wins). The host may switch the first rule off: play then goes on until one
 *    player is left.
 */
import { type GameEngine, type GameResult, type Standing, err, ok } from '../../core/engine.ts';
import { randomInt, shuffle } from '../../core/random.ts';
import {
  BOARD,
  type CardEffect,
  CARDS,
  CITIES,
  COUPON_CARD,
  FUND,
  KEEP_CARDS,
  KEY_SPACES,
  MILES_CARD,
  SHIELD_CARD,
  GROUPS,
  ISLAND,
  ISLAND_FINE,
  ISLAND_TRIES,
  MAX_LEVEL,
  PASS_CARD,
  SAFETY_ROUNDS,
  SALARY,
  SPACES,
  START,
  START_CASH,
  TAX,
  TOUR,
  TRADES_PER_TURN,
  bankLandValue,
  baseToll,
  cityAt,
  isCity,
  mortgageValue,
  redeemCost,
  sellValue,
} from './engine/board.ts';

export interface Options {
  /** Rounds before the richest player wins; 0 = play until one player is left. */
  rounds: number;
  /** The first bankruptcy ends the game. Absent counts as on (the default for a new room); off plays on until one player is left. */
  bankruptEnds?: boolean;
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
export type DebtWhy = 'toll' | 'tax' | 'card' | 'birthday' | 'treat' | 'gift' | 'souvenir' | 'scoop' | 'audit';
export interface Debt {
  from: number;
  to: number;
  amount: number;
  why: DebtWhy;
  space: number;
  /** A toll its payer may still waive with the VIP pass: the game waits for them even when they can pay. */
  waive?: boolean;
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
  /** A takeover proposal ("인수 제안"): the city the proposer just paid a toll on, for at least its trade value. */
  takeover?: boolean;
  /** The owner's counter price for a takeover (once): the proposer now accepts or declines it. */
  counter?: number;
}

export type Phase = 'roll' | 'buy' | 'build' | 'done' | 'debt' | 'trade' | 'over' | 'card';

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
  /** The rival's city whose toll the current player settled on this move, open to one takeover proposal; -1 none. */
  landed: number;
  log: Ev[];
  seq: number;
  /** The last golden key drawn (public). */
  card: { id: number; seat: number; n: number } | null;
  /** Why the game ended: one player left, the round limit, or (with bankruptEnds) the first bankruptcy. */
  end: 'last' | 'rounds' | 'bankrupt' | null;
  /** The first bankruptcy ends the game. Absent in a game saved before the option: it plays on, as it did. */
  bankruptEnds?: boolean;
  /** Kept golden key cards per seat (the island pass is in passHolder). Public. */
  hands: number[][];
  /** Cities whose toll is doubled by a festival card until their owner's next turn. */
  festival: Festival[];
  /** A golden key card waiting for its drawer's choice (phase 'card'). */
  pick: CardPick | null;
  /** The last time a pawn stopped on a city (public; the screens show a photo of it). Missing in older saves. */
  arrival?: Arrival | null;
  /**
   * The seat the tax office watches this turn: the one richest by total worth when the turn began, or -1 on a tie.
   * Judged at the start of the turn, so selling, lifting a mortgage or giving cities away on the way to the fund
   * cannot dodge it. Absent on the first turn of a game and in games saved before the rule: judged as things stand.
   */
  taxWatch?: number;
}

/**
 * A pawn stopping on a city: `n` is the log line that moved it there (the roll, the flight, the card), so every
 * arrival has its own, and every screen derives the same thing from it (ui/sights.ts picks the photo).
 */
export interface Arrival {
  n: number;
  seat: number;
  space: number;
}

export interface Festival {
  seat: number;
  space: number;
}
/** `options`: seats (-1 = do not swap) for a swap, spaces for a city choice, 0/1 for a two-way choice. */
export interface CardPick {
  id: number;
  options: number[];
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
  /** Sell a city (with its buildings) to the bank: see bankSaleValue. */
  | { type: 'sellCity'; space: number }
  | { type: 'pay' }
  | { type: 'bankrupt' }
  | { type: 'offer'; to: number; give: number[]; get: number[]; cash: number }
  | { type: 'takeover'; cash: number }
  | { type: 'counter'; cash: number }
  | { type: 'accept' }
  | { type: 'decline' }
  | { type: 'choose'; pick: number }
  | { type: 'use'; card: number; space?: number };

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
  landed: number;
  log: Ev[];
  card: State['card'];
  end: State['end'];
  bankruptEnds: boolean;
  hands: number[][];
  festival: Festival[];
  pick: CardPick | null;
  arrival: Arrival | null;
  /** The seat the tax office watches this turn (State.taxWatch), or -1. */
  taxWatch: number;
}

const LOG_SIZE = 14;

/** A few legal flights from the world tour for legalActions (any space but the airport is legal): Start, the dearest city, the first city past the island, the first golden key past the fund. */
const FLY_SAMPLES = [START, CITIES[CITIES.length - 1], CITIES.find((c) => c > ISLAND)!, KEY_SPACES.find((k) => k > FUND)!];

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
    hands: s.hands.map((h) => [...h]),
    festival: s.festival.map((f) => ({ ...f })),
    pick: s.pick ? { ...s.pick, options: [...s.pick.options] } : null,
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

/**
 * The seat the tax office watches: the one player strictly richest by total worth (worthOf, as the players
 * panel and the end ranking show it), or -1 on a tie for first. Landing on the charity fund, they pay the
 * fund's amount instead of taking it. `worth` per seat; seats that are out never count.
 */
export function auditTarget(worth: number[], out: boolean[]): number {
  let top = -1;
  let tie = false;
  worth.forEach((w, i) => {
    if (out[i]) return;
    if (top < 0 || w > worth[top]) {
      top = i;
      tie = false;
    } else if (w === worth[top]) tie = true;
  });
  return tie ? -1 : top;
}

/** The richest seat by total worth as things stand now (-1 on a tie). */
const richestNow = (s: State) => auditTarget(s.names.map((_, i) => worthOf(s.cash, s.lands, i)), s.out);
/** The seat the tax office watches this turn: as judged when the turn began (State.taxWatch), else as things stand. */
const audited = (s: State) => (s.taxWatch === undefined ? richestNow(s) : s.taxWatch);

/**
 * What the bank pays for city `c` as it stands (0 when nobody owns it): the land at three quarters of its price (BANK_SALE),
 * less the loan already received on it when mortgaged (never below 0), plus every building at its usual half (the same
 * as selling them one by one first, so the sale is one step and there is no cheaper way round). Selling always pays more
 * than mortgaging, so it is also the most a city can raise.
 */
export function bankSaleValue(s: Pick<State, 'lands'>, c: number): number {
  const l = s.lands[c];
  if (!l || l.owner < 0) return 0;
  return Math.max(0, bankLandValue(c) - (l.mortgaged ? mortgageValue(c) : 0)) + l.level * sellValue(c);
}

/** What a seat could raise by selling every city (buildings and all) to the bank. */
export function liquidation(s: Pick<State, 'cash' | 'lands'>, seat: number): number {
  let v = s.cash[seat];
  for (const c of CITIES) if (s.lands[c]!.owner === seat) v += bankSaleValue(s, c);
  return v;
}

const owedBy = (s: State, seat: number) => s.debts.filter((d) => d.from === seat).reduce((a, d) => a + d.amount, 0);

/* ------------------------------------------------------------ turn flow */

function over(s: State, why: NonNullable<State['end']>) {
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
  s.festival = s.festival.filter((f) => f.seat !== next);
  s.doubles = 0;
  s.again = false;
  s.trades = 0;
  s.landed = -1;
  s.dice = null;
  s.phase = 'roll';
  s.taxWatch = richestNow(s);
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
    if (d.waive && !s.hands[d.from].includes(SHIELD_CARD)) d.waive = false;
    if (s.cash[d.from] < d.amount || d.waive) {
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
  s.landed = -1;
  switch (sp.kind) {
    case 'start':
      return afterMove(s);
    case 'city': {
      s.arrival = { n: s.seq, seat, space: p };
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
      s.landed = p;
      const amount = tollNow(s, p);
      if (amount === 0) {
        log(s, { k: 'free', s: seat, sp: p, to: l.owner });
        return afterMove(s);
      }
      return owe(s, [{ from: seat, to: l.owner, amount, why: 'toll', space: p, waive: s.hands[seat].includes(SHIELD_CARD) }]);
    }
    case 'key':
      return draw(s);
    case 'island':
      toIsland(s, seat);
      log(s, { k: 'island', s: seat });
      return afterMove(s);
    case 'fund': {
      const a = s.fund;
      // The tax office: the one richest player takes nothing and pays as much as the fund holds, into it.
      if (a > 0 && audited(s) === seat) {
        log(s, { k: 'audit', s: seat, a, sp: p });
        return owe(s, [{ from: seat, to: TO_FUND, amount: a, why: 'audit', space: p }]);
      }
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
  if (id !== PASS_CARD && !KEEP_CARDS.includes(id)) s.deck.push(id);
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
    default:
      return drawMore(s, id);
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
    bank(s, seat, bankSaleValue(s, c));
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
  s.deck.push(...s.hands[seat]);
  s.hands[seat] = [];
  s.festival = s.festival.filter((f) => f.seat !== seat);
  s.out[seat] = true;
  s.outOrder.push(seat);
  s.island[seat] = -1;
  s.tour[seat] = false;
  log(s, { k: 'bankrupt', s: seat });
  if (s.bankruptEnds || alive(s).length <= 1) {
    over(s, s.bankruptEnds ? 'bankrupt' : 'last');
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
    defaults: { rounds: 20, bankruptEnds: true },
    sanitize: (raw, prev) => {
      const o = raw as Partial<Options> | null;
      const r = o?.rounds;
      const b = o?.bankruptEnds;
      return { rounds: typeof r === 'number' && ROUND_OPTIONS.includes(r) ? r : prev.rounds, bankruptEnds: typeof b === 'boolean' ? b : prev.bankruptEnds !== false };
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
      landed: -1,
      log: [],
      seq: 0,
      card: null,
      end: null,
      bankruptEnds: options.bankruptEnds !== false,
      hands: players.map(() => []),
      festival: [],
      pick: null,
      arrival: null,
    };
  },

  pending(s) {
    if (s.phase === 'over') return [];
    if (s.phase === 'debt') return s.debts.length ? [s.debts[0].from] : [];
    if (s.phase === 'trade') return s.trade ? [answerer(s.trade)] : [];
    return [s.current];
  },

  act(state, seat, action, ctx) {
    upgrade(state, ctx.random);
    if (!engine.pending(state).includes(seat)) return err('not-your-turn');
    const a = action as Partial<Action> & Record<string, unknown>;
    if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.type !== 'string') return err('bad-action');
    const s = clone(state);
    const me = seat;
    s.festival = s.festival.filter((f) => s.lands[f.space]?.owner === f.seat); // a city traded away ends its festival

    // Money management: sell a building step, mortgage, lift a mortgage, sell a city to the bank.
    if (a.type === 'sell' || a.type === 'mortgage' || a.type === 'redeem' || a.type === 'sellCity') {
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
      } else if (a.type === 'sellCity') {
        // Back on the market at full price, for anyone (the seller too) who lands on it: no cooldown is needed, since
        // buying it back always costs more than the sale paid, and more than lifting the mortgage would have.
        const value = bankSaleValue(s, c);
        s.lands[c] = { owner: BANK, level: 0, mortgaged: false };
        s.festival = s.festival.filter((f) => f.space !== c);
        if (value > 0) bank(s, me, value);
        log(s, { k: 'sell-city', s: me, sp: c, a: value });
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

    if (a.type === 'use') return useCard(s, me, a);

    switch (s.phase) {
      case 'card':
        if (a.type !== 'choose') return err('bad-action');
        return chooseCard(s, me, a.pick, ctx.random);

      case 'roll': {
        if (a.type === 'offer') return offer(s, me, a);
        if (a.type === 'takeover') return takeover(s, me, a.cash);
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
        if (a.type === 'takeover') return takeover(s, me, a.cash);
        if (a.type !== 'end') return err('bad-action');
        return ok(nextTurn(s));

      case 'debt': {
        if (a.type === 'pay') {
          const d = s.debts[0];
          if (s.cash[me] < d.amount) return err('no-cash');
          d.waive = false;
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
        if (a.type === 'counter') {
          const e = counterError(s, o, a.cash);
          if (e) return err(e);
          o.counter = a.cash as number;
          log(s, { k: 'counter', s: me, to: o.from, sp: o.get[0], a: o.counter });
          return ok(s);
        }
        // After a counter the proposer answers, at the counter price.
        const deal = terms(o);
        if (a.type === 'decline') {
          log(s, { k: 'declined', s: me, to: me === o.to ? o.from : o.to });
        } else if (a.type === 'accept') {
          const e = offerError(s, deal);
          if (e) return err(e);
          for (const c of deal.give) s.lands[c]!.owner = deal.to;
          for (const c of deal.get) s.lands[c]!.owner = deal.from;
          if (deal.cash > 0) transfer(s, deal.from, deal.to, deal.cash);
          if (deal.cash < 0) transfer(s, deal.to, deal.from, -deal.cash);
          log(s, { k: 'traded', s: deal.from, to: deal.to, a: deal.cash });
        } else return err('bad-action');
        s.trade = null;
        s.phase = s.tradeBack;
        return ok(s);
      }
    }
    return err('not-now');
  },

  view(s, seat) {
    upgrade(s);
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
      landed: s.landed,
      log: s.log.map((e) => ({ ...e })),
      card: s.card ? { ...s.card } : null,
      end: s.end,
      bankruptEnds: !!s.bankruptEnds,
      hands: s.hands.map((h) => [...h]),
      festival: s.festival.map((f) => ({ ...f })),
      pick: s.pick ? { ...s.pick, options: [...s.pick.options] } : null,
      arrival: s.arrival ? { ...s.arrival } : null,
      taxWatch: s.phase === 'over' || audited(s) < 0 || s.out[audited(s)] ? -1 : audited(s),
    };
  },

  bot: (s, seat) => botMove(upgrade(s), seat),

  legalActions(s, seat) {
    upgrade(s);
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
      if (mine.length) out.push({ type: 'sellCity', space: mine[mine.length - 1] });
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
    const sampleTakeover = () => {
      const c = takeoverCity(s, seat);
      if (c >= 0 && s.cash[seat] >= takeoverMin(s, c)) out.push({ type: 'takeover', cash: takeoverMin(s, c) });
    };
    switch (s.phase) {
      case 'roll':
        if (s.tour[seat]) out.push(...FLY_SAMPLES.map((to): Action => ({ type: 'fly', to })));
        else if (s.island[seat] >= 0) {
          out.push({ type: 'roll' });
          if (s.cash[seat] >= ISLAND_FINE) out.push({ type: 'fine' });
          if (s.passHolder === seat) out.push({ type: 'pass' });
        } else out.push({ type: 'roll' });
        manage();
        sampleOffer();
        sampleTakeover();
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
        sampleTakeover();
        break;
      case 'debt':
        if (s.cash[seat] >= s.debts[0].amount) out.push({ type: 'pay' });
        if (liquidation(s, seat) < owedBy(s, seat)) out.push({ type: 'bankrupt' });
        manage();
        break;
      case 'trade': {
        const o = s.trade!;
        out.push({ type: 'decline' });
        if (!offerError(s, terms(o))) out.push({ type: 'accept' });
        const ask = Math.max(o.cash + 1, takeoverMin(s, o.get[0] ?? -1));
        if (!counterError(s, o, ask)) out.push({ type: 'counter', cash: ask });
        break;
      }
      case 'card':
        for (const pick of s.pick!.options) out.push({ type: 'choose', pick });
        break;
    }
    out.push(...cardUses(s, seat));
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
    // The first bankruptcy ended it: say whose, under the heading.
    const broke = s.outOrder[s.outOrder.length - 1];
    return { standings, scoreLabel: 'marble.score', ...(s.end === 'bankrupt' ? { reason: { key: 'marble.why.bankrupt', params: { name: s.names[broke] } } } : {}) };
  },

  check(s) {
    upgrade(s);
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
    const cards = [...s.deck, ...(s.passHolder >= 0 ? [PASS_CARD] : []), ...s.hands.flat()].sort((a, b) => a - b);
    if (cards.length !== CARDS.length || cards.some((c, i) => c !== i)) return `golden key cards lost or doubled: ${cards.join(',')}`;
    if (s.passHolder >= 0 && s.out[s.passHolder]) return 'a bankrupt player holds the pass';
    if (new Set(s.outOrder).size !== s.outOrder.length || s.outOrder.some((i) => !s.out[i])) return 'bankruptcy order is wrong';
    if (s.out.filter(Boolean).length !== s.outOrder.length) return 'bankruptcy order misses a seat';
    if (s.phase === 'debt') {
      if (!s.debts.length) return 'debt phase without a debt';
      if (s.out[s.debts[0].from]) return 'a bankrupt player is asked to pay';
    } else if (s.debts.length) return `debts left outside the debt phase (${s.phase})`;
    if ((s.phase === 'trade') !== (s.trade !== null)) return 'offer and phase disagree';
    if (s.trade?.counter !== undefined && !(s.trade.takeover && s.trade.counter > s.trade.cash)) return 'a counter price outside a takeover, or not above the offer';
    if (s.landed >= 0 && !isCity(s.landed)) return 'landed on a space that is not a city';
    if (s.phase !== 'over') {
      if (s.out[s.current]) return 'a bankrupt player has the turn';
      if (s.out.filter((o) => !o).length < 2) return 'one player left but the game goes on';
      if (s.bankruptEnds && s.outOrder.length) return 'a player went bankrupt but the game goes on';
    }
    if (s.end === 'bankrupt' && (!s.bankruptEnds || s.outOrder.length !== 1)) return 'ended on a bankruptcy without the rule, or after more than one';
    if (s.trades > TRADES_PER_TURN) return 'too many offers this turn';
    if (s.taxWatch !== undefined && (!isInt(s.taxWatch) || s.taxWatch < -1 || s.taxWatch >= s.names.length)) return `tax office watches seat ${s.taxWatch}`;
    return checkCards(s);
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

/* ------------------------------------------------------------ takeover proposals ("인수 제안") */

/** The lowest takeover price for city `c`: its trade value (price, less a loan on it, plus its buildings). */
export const takeoverMin = (s: Pick<State, 'lands'>, c: number) => (isCity(c) ? tradeValue(s, c) : 0);

/** The rival's city `seat` may propose to take over now (-1 if none): the city whose toll it just settled on this
 * move, still there, still the rival's, no proposal made for it yet, offers left this turn. */
export function takeoverCity(s: Pick<State, 'current' | 'landed' | 'pos' | 'lands' | 'out' | 'trades' | 'phase'>, seat: number): number {
  if (seat !== s.current || (s.phase !== 'roll' && s.phase !== 'done') || s.trades >= TRADES_PER_TURN) return -1;
  const c = s.landed;
  if (c < 0 || s.pos[seat] !== c) return -1;
  const owner = s.lands[c]?.owner ?? -1;
  return owner >= 0 && owner !== seat && !s.out[owner] ? c : -1;
}

/** Propose to buy the city just landed on, for `cash` (at least its trade value). One proposal per landing; it counts as an offer. */
function takeover(s: State, me: number, cash: unknown) {
  const c = takeoverCity(s, me);
  if (c < 0) return err<State>(s.trades >= TRADES_PER_TURN ? 'too-many-offers' : 'not-now');
  if (!isInt(cash)) return err<State>('bad-action');
  if (cash < takeoverMin(s, c)) return err<State>('too-low');
  if (s.cash[me] < cash) return err<State>('no-cash');
  s.trade = { from: me, to: s.lands[c]!.owner, give: [], get: [c], cash, takeover: true };
  s.tradeBack = s.phase;
  s.phase = 'trade';
  s.trades += 1;
  s.landed = -1;
  log(s, { k: 'takeover', s: me, to: s.trade.to, sp: c, a: cash });
  return ok(s);
}

/** Who answers the offer: its partner, or after a counter price the proposer. */
export const answerer = (o: Offer) => (o.counter === undefined ? o.to : o.from);

/** The offer as it would be carried out: at the counter price once there is one. */
const terms = (o: Offer): Offer => (o.counter === undefined ? o : { ...o, cash: o.counter });

/** Why the owner cannot name `cash` as the counter price (null if they can): once per takeover, above the offer, at least the city's value, within the proposer's cash. */
function counterError(s: State, o: Offer, cash: unknown): string | null {
  if (!o.takeover || o.counter !== undefined) return 'not-now';
  if (!isInt(cash)) return 'bad-action';
  if (cash <= o.cash || cash < takeoverMin(s, o.get[0])) return 'too-low';
  if (s.cash[o.from] < cash) return 'partner-cash';
  return null;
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
    if (l.owner >= 0 && l.owner !== seat) most = Math.max(most, tollNow(s, c));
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
export const tradeValue = (s: Pick<State, 'lands'>, c: number) => BOARD[c].price! - (s.lands[c]!.mortgaged ? redeemCost(c) : 0) + s.lands[c]!.level * BOARD[c].house!;

/** Rounds of tolls a computer player counts when a trade changes who collects them. */
const TOLL_ROUNDS = 8;
/** About how often one player lands on a given space in a round: some 1.14 landings a turn (doubles roll again), spread over the board. */
const LAND_RATE = 1.14 / SPACES;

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

/**
 * The cheapest way to raise money: the least worth and toll lost per coin raised. Mortgaging (lose 10 % later, the toll
 * until it is lifted) comes before selling buildings (lose half and their toll). Selling a city to the bank loses the rest of its price, its toll for good (counted twice) and the whole-group bonus on the rest of its group, so a
 * computer player mortgages first, then sells the cities that earn least (mortgaged ones included), and keeps its buildings longest.
 */
function cheapestRaise(s: State, seat: number): Action | null {
  let best: { a: Action; cost: number } | null = null;
  const consider = (a: Action, cost: number) => {
    if (!best || cost < best.cost) best = { a, cost };
  };
  const mine = owned(s, seat);
  const tolls = (lands: (Land | null)[]) => mine.reduce((a, c) => a + toll(lands, c), 0);
  for (const c of mine) {
    const l = s.lands[c]!;
    if (l.level > 0) {
      const drop = toll(s.lands, c) - toll(s.lands.map((x, i) => (i === c ? { ...x!, level: l.level - 1 } : x)), c);
      consider({ type: 'sell', space: c }, 1 + drop / sellValue(c));
    } else if (!l.mortgaged) consider({ type: 'mortgage', space: c }, 0.1 + toll(s.lands, c) / mortgageValue(c));
    const value = bankSaleValue(s, c);
    if (value > 0) {
      const lost = (l.mortgaged ? mortgageValue(c) : BOARD[c].price!) + l.level * BOARD[c].house! - value;
      const drop = tolls(s.lands) - tolls(s.lands.map((x, i) => (i === c ? { owner: BANK, level: 0, mortgaged: false } : x)));
      consider({ type: 'sellCity', space: c }, (lost + 2 * drop) / value);
    }
  }
  return (best as { a: Action } | null)?.a ?? null;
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
      if (l.owner < 0) score += affordable(p, sp.price!, bankLandValue(to), 50) ? sp.price! * (1 + groupPull(s, seat, to)) : -50;
      else if (l.owner === seat) score += !l.mortgaged && l.level < MAX_LEVEL && affordable(p, sp.house!, sellValue(to)) ? baseToll(to, l.level + 1) : 0;
      else score -= tollNow(s, to) * 2;
    } else if (sp.kind === 'fund') score += fundFor(s, seat);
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
      // A counter price to my takeover proposal: buy at it if the city is still worth that much to me and I can spare it.
      if (o.counter !== undefined) {
        const deal = terms(o);
        if (offerError(s, deal)) return { type: 'decline' };
        const after = afterTrade(s, deal);
        const gain = tradeGain(s, seat, deal, after) - deal.cash;
        return gain >= 0 && affordable(purse({ ...s, lands: after }, seat), deal.cash, 0) ? { type: 'accept' } : { type: 'decline' };
      }
      if (offerError(s, o)) return { type: 'decline' };
      const after = afterTrade(s, o);
      // Never hand the proposer a whole colour group, never break up my own.
      if (o.get.some((c) => wholeGroup(after, c) || wholeGroup(s.lands, c))) return { type: 'decline' };
      // Completing my own group is priced in: tradeGain counts the doubled tolls.
      const gain = tradeGain(s, seat, o, after) + o.cash;
      // Paying cash: keep the reserve and enough to sell to survive the worst toll, both as the board stands after the trade.
      const enough = o.cash >= 0 || affordable(purse({ ...s, lands: after }, seat), -o.cash, 0);
      if (gain >= 0 && enough) return { type: 'accept' };
      // A takeover offered too low: name the price that would make it worth it (on the 10 grid), if the proposer has it.
      if (o.takeover) {
        const ask = Math.max(Math.ceil((o.cash - gain) / 10) * 10, Math.ceil((o.cash + 1) / 10) * 10, Math.ceil(takeoverMin(s, o.get[0]) / 10) * 10);
        if (!counterError(s, o, ask)) return { type: 'counter', cash: ask };
      }
      return { type: 'decline' };
    }
    case 'card':
      return botPick(s, seat);
    case 'debt': {
      const shield = botShield(s, seat);
      if (shield) return shield;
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
        return botUse(s, seat) ?? { type: 'roll' };
      }
      return redeemMove(s, seat) ?? botUse(s, seat) ?? { type: 'roll' };
    }
    case 'buy': {
      const c = s.pos[seat];
      const pull = groupPull(s, seat, c);
      return affordable(purse(s, seat), BOARD[c].price!, bankLandValue(c), pull * 75) ? { type: 'buy' } : { type: 'skip' };
    }
    case 'build': {
      const c = s.pos[seat];
      return affordable(purse(s, seat), BOARD[c].house!, sellValue(c)) ? { type: 'build' } : { type: 'skip' };
    }
    case 'done': {
      const red = redeemMove(s, seat) ?? botUse(s, seat);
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
          if (cash > 0 && worth >= tradeValue(s, c) && affordable(p, cash, bankSaleValue(s, c)))
            return { type: 'offer', to: l.owner, give: [], get: [c], cash };
        }
      }
      return { type: 'end' };
    }
    default:
      return { type: 'end' };
  }
}

/* ---------------------------------------------------------------- golden key cards 16..31: the newer kinds */

/** A game saved before the newer cards (a room restored from disk): add their fields and the cards missing from the deck. */
function upgrade(s: State, random?: () => number): State {
  if (s.landed === undefined) s.landed = -1; // saved before takeover proposals
  if (onOldBoard(s)) moveToBoard(s);
  if (!s.hands) {
    s.hands = s.names.map(() => []);
    s.festival = [];
    s.pick = null;
  }
  // The new cards join the deck only with the server's randomness (on the first move), shuffled in with
  // the rest, so nobody can work out the next draws from the source.
  if (random) {
    const have = new Set([...s.deck, ...(s.passHolder >= 0 ? [PASS_CARD] : []), ...s.hands.flat()]);
    const missing = CARDS.map((_, i) => i).filter((i) => !have.has(i));
    if (missing.length) s.deck = shuffle(random, [...s.deck, ...missing]);
  }
  return s;
}

/**
 * Boards a saved game may have been played on, space by space: a city by its code, other spaces by kind.
 * The 32-space board (eight to a side) came first; then a 40-space board with six golden key spaces and 28 cities,
 * until two of the keys stayed and the four other key spaces became cities. A saved game tells which board it was
 * played on by where its cities are (cityPattern).
 */
const OLD_BOARDS: string[][] = [
  'start HAN key LIM NBO UIO key TUN island OPO KRK RIX key OSL DUB VIE fund YUL KIX key MEL DXB YYZ BCN tour MUC ZRH tax SHA key SFO HKG',
  'start HAN key LIM NBO UIO TUN BKK CAI BOM island OPO key KRK RIX tax OSL key DUB VIE fund YUL KIX key MEL tax DXB key YYZ BCN tour MEX MUC ZRH key IST SHA SFO HKG SEL',
].map((b) => b.split(' '));
/** Which spaces hold a city, as a string ('c' or '-' per space): what tells the boards apart in a saved game. */
const cityPattern = (isCityAt: boolean[]) => isCityAt.map((c) => (c ? 'c' : '-')).join('');
const BOARD_PATTERN = cityPattern(BOARD.map((sp) => sp.kind === 'city'));
const onOldBoard = (s: State) => cityPattern(s.lands.map((l) => l !== null)) !== BOARD_PATTERN;

/**
 * A game saved on an older board carries on on this one (rather than finishing on the old layout, which would need
 * two boards in every screen): every city keeps its owner, buildings and mortgage under its own code, every pawn
 * stands on the same city or corner, a pawn on a golden key or the tax goes to the nearest space of that kind, and
 * the cities this board adds are for sale. Everything that names a space (offers, debts, festivals, a card's choice,
 * the log) follows. Money, cards, turn and round are untouched, so the game goes on from where it was. What the
 * new board itself changes applies from then on: its prices and tolls, and its colour groups (a pair that was a
 * whole group on the old board may now be two of three, so its tolls stop doubling until the third is bought).
 */
function moveToBoard(s: State) {
  const pattern = cityPattern(s.lands.map((l) => l !== null));
  const old = OLD_BOARDS.find((b) => cityPattern(b.map((name) => /^[A-Z]{3}$/.test(name))) === pattern);
  if (!old) throw new Error(`no way to move this ${s.lands.length}-space game to this board`);
  const near = (kind: string, i: number) => {
    const want = (i * SPACES) / old.length;
    let best = -1;
    for (let j = 0; j < SPACES; j++) if (BOARD[j].kind === kind && (best < 0 || Math.abs(j - want) < Math.abs(best - want))) best = j;
    return best;
  };
  const map = old.map((name, i) => (/^[A-Z]{3}$/.test(name) ? cityAt(name) : near(name, i)));
  const at = (i: number) => (Number.isInteger(i) && i >= 0 && i < old.length ? map[i] : i);
  const lands: (Land | null)[] = BOARD.map((sp) => (sp.kind === 'city' ? { owner: -1, level: 0, mortgaged: false } : null));
  s.lands.forEach((l, i) => {
    if (l) lands[map[i]] = l;
  });
  s.lands = lands;
  s.pos = s.pos.map(at);
  if (s.landed >= 0) s.landed = at(s.landed); // the city open to a takeover proposal (a takeover offer or counter in s.trade keeps its fields)
  s.debts = s.debts.map((d) => ({ ...d, space: at(d.space) }));
  if (s.trade) s.trade = { ...s.trade, give: s.trade.give.map(at), get: s.trade.get.map(at) };
  if (s.festival) s.festival = s.festival.map((f) => ({ ...f, space: at(f.space) }));
  if (s.pick && SPACE_PICKS.has(CARDS[s.pick.id].k)) s.pick = { ...s.pick, options: s.pick.options.map(at) };
  s.log = s.log.map((e) => (e.sp === undefined ? e : { ...e, sp: at(e.sp) }));
}
/** Golden key cards whose choice is a space (one of the drawer's cities). */
const SPACE_PICKS = new Set<CardEffect['k']>(['festival', 'forgive', 'demolish']);

/** The toll a visitor pays on `space` now, with a festival card doubling it. */
export function tollNow(s: Pick<State, 'lands' | 'festival'>, space: number): number {
  const owner = s.lands[space]?.owner ?? -1;
  const party = owner >= 0 && s.festival.some((f) => f.space === space && f.seat === owner);
  return toll(s.lands, space) * (party ? 2 : 1);
}

/** Seats other than `seat` still in, in turn order after `seat` (ties go to whoever plays next). */
function othersInOrder(s: State, seat: number): number[] {
  const n = s.names.length;
  return alive(s)
    .filter((i) => i !== seat)
    .sort((a, b) => ((a - seat + n) % n) - ((b - seat + n) % n));
}

/** Nothing to do: the card is shown and the turn goes on. */
function nothing(s: State): State {
  log(s, { k: 'card-none', s: s.current });
  return afterMove(s);
}

/** Wait for the drawer to choose; with nothing to choose from the card does nothing, with one option it just happens. */
function ask(s: State, id: number, options: number[], always = false): State {
  if (!options.length) return nothing(s);
  if (options.length === 1 && !always) return resolveCard(s, id, options[0], null);
  s.pick = { id, options };
  s.phase = 'card';
  return s;
}

function drawMore(s: State, id: number): State {
  const seat = s.current;
  const here = s.pos[seat];
  const c = CARDS[id];
  const others = othersInOrder(s, seat);
  const worth = (i: number) => worthOf(s.cash, s.lands, i);
  switch (c.k) {
    case 'nearest':
      for (let k = 1; k < SPACES; k++) {
        const to = (here + k) % SPACES;
        if (isCity(to) && s.lands[to]!.owner < 0) {
          advanceTo(s, seat, to);
          return land(s);
        }
      }
      return nothing(s);
    case 'across':
      advanceTo(s, seat, (here + SPACES / 2) % SPACES);
      return land(s);
    case 'wrongTurn':
      for (let k = 1; k < SPACES; k++) {
        const to = (here - k + SPACES) % SPACES;
        const l = s.lands[to];
        if (l && l.owner >= 0 && l.owner !== seat && tollNow(s, to) > 0) {
          s.pos[seat] = to; // backwards: no salary
          return land(s);
        }
      }
      return nothing(s);
    case 'swap':
      return ask(
        s,
        id,
        [...others.filter((o) => s.island[o] < 0 && !s.tour[o] && s.pos[o] !== ISLAND && s.pos[o] !== here), -1],
        true,
      );
    case 'poorest': {
      if (!others.length) return nothing(s);
      const to = others.reduce((a, b) => (worth(b) < worth(a) ? b : a));
      return owe(s, [{ from: seat, to, amount: c.amount, why: 'gift', space: here }]);
    }
    case 'richest': {
      if (!others.length) return nothing(s);
      const from = others.reduce((a, b) => (worth(b) > worth(a) ? b : a));
      if (worth(seat) >= worth(from)) return owe(s, [{ from: seat, to: TO_FUND, amount: c.fine, why: 'card', space: here }]);
      return owe(s, [{ from, to: seat, amount: c.amount, why: 'scoop', space: here }]);
    }
    case 'perCity': {
      const debts = others.map((o) => ({ from: o, to: seat, amount: c.amount * owned(s, o).length, why: 'souvenir' as const, space: here }));
      if (!debts.some((d) => d.amount > 0)) return nothing(s);
      return owe(s, debts);
    }
    case 'festival':
      return ask(s, id, owned(s, seat).filter((x) => !s.lands[x]!.mortgaged));
    case 'forgive': {
      const mortgaged = owned(s, seat).filter((x) => s.lands[x]!.mortgaged);
      if (mortgaged.length) return ask(s, id, mortgaged);
      bank(s, seat, c.instead);
      log(s, { k: 'forgive-none', s: seat, a: c.instead });
      return afterMove(s);
    }
    case 'demolish':
      return ask(s, id, owned(s, seat).filter((x) => s.lands[x]!.level > 0));
    case 'customs': {
      const amount = Math.floor((s.cash[seat] * c.percent) / 100 / 10) * 10;
      if (amount <= 0) return nothing(s);
      return owe(s, [{ from: seat, to: TO_FUND, amount, why: 'card', space: here }]);
    }
    case 'magician':
      return ask(s, id, [0, 1], true);
    case 'missed':
      return ask(s, id, s.cash[seat] >= c.amount ? [0, 1] : [1]);
    case 'shield':
    case 'coupon':
    case 'miles':
      s.hands[seat] = [...s.hands[seat], id];
      return afterMove(s);
    default:
      return afterMove(s);
  }
}

/** Carry out a card with the drawer's choice. `random` is there only for the magician's die. */
function resolveCard(s: State, id: number, pick: number, random: (() => number) | null): State {
  const seat = s.current;
  const c = CARDS[id];
  switch (c.k) {
    case 'swap': {
      if (pick < 0) return nothing(s);
      const mine = s.pos[seat];
      s.pos[seat] = s.pos[pick];
      s.pos[pick] = mine;
      log(s, { k: 'swap', s: seat, to: pick, sp: s.pos[seat] });
      return land(s);
    }
    case 'festival':
      s.festival = [...s.festival.filter((f) => f.seat !== seat), { seat, space: pick }];
      log(s, { k: 'festival', s: seat, sp: pick });
      return afterMove(s);
    case 'forgive':
      s.lands[pick]!.mortgaged = false;
      log(s, { k: 'forgive', s: seat, sp: pick });
      return afterMove(s);
    case 'demolish': {
      const l = s.lands[pick]!;
      l.level -= 1;
      bank(s, seat, sellValue(pick));
      log(s, { k: 'demolish', s: seat, sp: pick, a: sellValue(pick), c: l.level });
      return afterMove(s);
    }
    case 'magician': {
      if (pick === 0 || !random) {
        bank(s, seat, c.safe);
        log(s, { k: 'magic-safe', s: seat, a: c.safe });
        return afterMove(s);
      }
      const die = 1 + randomInt(random, 6);
      if (die >= 4) {
        bank(s, seat, c.win);
        log(s, { k: 'magic-win', s: seat, a: c.win, d: [die] });
        return afterMove(s);
      }
      log(s, { k: 'magic-lose', s: seat, a: c.lose, d: [die] });
      return owe(s, [{ from: seat, to: TO_FUND, amount: c.lose, why: 'card', space: s.pos[seat] }]);
    }
    case 'missed':
      if (pick === 0) return owe(s, [{ from: seat, to: TO_FUND, amount: c.amount, why: 'card', space: s.pos[seat] }]);
      toIsland(s, seat);
      log(s, { k: 'island', s: seat });
      return afterMove(s);
    default:
      return afterMove(s);
  }
}

function chooseCard(s: State, me: number, pick: unknown, random: () => number) {
  const p = s.pick;
  if (!p || me !== s.current) return err<State>('not-now');
  if (!isInt(pick) || !p.options.includes(pick)) return err<State>('bad-choice');
  s.pick = null;
  return ok(resolveCard(s, p.id, pick, random));
}

/** Why a kept card cannot be used now (null: it can). `space`: the city for the coupon, the destination for the miles. */
export function useError(s: Pick<State, 'hands' | 'debts' | 'phase' | 'current' | 'lands' | 'island' | 'tour' | 'pos'>, me: number, card: unknown, space: unknown): string | null {
  if (!isInt(card) || !s.hands[me]?.includes(card)) return 'no-card';
  if (card === SHIELD_CARD) {
    const d = s.debts[0];
    return s.phase === 'debt' && d && d.from === me && d.why === 'toll' ? null : 'not-now';
  }
  if (s.current !== me || (s.phase !== 'roll' && s.phase !== 'done')) return 'not-now';
  if (card === COUPON_CARD) {
    if (!isInt(space) || !isCity(space)) return 'bad-space';
    const l = s.lands[space]!;
    if (l.owner !== me) return 'not-owner';
    if (l.mortgaged) return 'mortgaged';
    return l.level >= MAX_LEVEL ? 'bad-space' : null;
  }
  if (card === MILES_CARD) {
    if (s.phase !== 'roll' || s.island[me] >= 0 || s.tour[me]) return 'not-now';
    return isInt(space) && space >= 0 && space < SPACES && space !== s.pos[me] ? null : 'bad-space';
  }
  return 'no-card';
}

/** Play a kept card: the VIP pass on a toll, the builder's coupon or the air miles on your turn. */
function useCard(s: State, me: number, a: Record<string, unknown>) {
  const e = useError(s, me, a.card, a.space);
  if (e) return err<State>(e);
  const card = a.card as number;
  s.hands[me] = s.hands[me].filter((c) => c !== card);
  s.deck.push(card);
  if (card === SHIELD_CARD) {
    const d = s.debts.shift()!;
    log(s, { k: 'use-shield', s: me, to: d.to, a: d.amount, sp: d.space });
    return ok(settle(s));
  }
  const to = a.space as number;
  if (card === COUPON_CARD) {
    const l = s.lands[to]!;
    l.level += 1;
    log(s, { k: 'use-coupon', s: me, sp: to, c: l.level });
    return ok(s);
  }
  s.again = false;
  s.dice = null;
  log(s, { k: 'use-miles', s: me, sp: to });
  advanceTo(s, me, to);
  return ok(land(s));
}

/** A few legal uses of kept cards (for legalActions; not every city or space). */
function cardUses(s: State, seat: number): Action[] {
  const out: Action[] = [];
  for (const card of s.hands[seat] ?? []) {
    if (card === SHIELD_CARD && !useError(s, seat, card, undefined)) out.push({ type: 'use', card });
    if (card === COUPON_CARD) {
      const c = owned(s, seat).find((x) => !useError(s, seat, card, x));
      if (c !== undefined) out.push({ type: 'use', card, space: c });
    }
    if (card === MILES_CARD) {
      const to = (s.pos[seat] + 1) % SPACES;
      if (!useError(s, seat, card, to)) out.push({ type: 'use', card, space: to });
    }
  }
  return out;
}

function checkCards(s: State): string | null {
  if (s.hands.length !== s.names.length) return 'a hand per seat';
  for (let i = 0; i < s.names.length; i++) {
    if (s.hands[i].some((c) => !KEEP_CARDS.includes(c))) return `seat ${i} keeps a card that is not a keeper`;
    if (s.out[i] && s.hands[i].length) return `bankrupt seat ${i} keeps cards`;
  }
  if (s.festival.some((f) => s.out[f.seat] || !isCity(f.space))) return 'a festival for a bankrupt seat or not on a city';
  if ((s.phase === 'card') !== (s.pick !== null)) return 'card choice and phase disagree';
  return null;
}

/* The computer player and the new cards. */

/** What the charity fund is worth to `seat` landing there now: the fund, or minus it when the tax office waits for them. */
const fundFor = (s: State, seat: number) => (audited(s) === seat ? -s.fund : s.fund);

/** How good it is for `seat` to stand on `to` right now (used for the seat swap). */
function spotValue(s: State, seat: number, to: number): number {
  const p = purse(s, seat);
  const sp = BOARD[to];
  const l = s.lands[to];
  if (sp.kind === 'city' && l) {
    if (l.owner < 0) return affordable(p, sp.price!, bankLandValue(to), 50) ? (sp.price! * (1 + groupPull(s, seat, to))) / 2 : 0;
    if (l.owner === seat) return !l.mortgaged && l.level < MAX_LEVEL && affordable(p, sp.house!, sellValue(to)) ? baseToll(to, l.level + 1) : 0;
    return -tollNow(s, to) * 2;
  }
  if (sp.kind === 'fund') return fundFor(s, seat);
  if (sp.kind === 'tax') return -TAX;
  if (sp.kind === 'tour') return 100;
  return 0;
}

function botPick(s: State, seat: number): Action {
  const p = s.pick!;
  const c = CARDS[p.id];
  const best = (score: (o: number) => number) => p.options.reduce((a, b) => (score(b) > score(a) ? b : a));
  switch (c.k) {
    case 'swap':
      return { type: 'choose', pick: best((o) => (o < 0 ? 20 : spotValue(s, seat, s.pos[o]))) };
    case 'festival':
      return { type: 'choose', pick: best((x) => toll(s.lands, x) * 1000 + BOARD[x].price!) };
    case 'forgive':
      return { type: 'choose', pick: best((x) => BOARD[x].price!) };
    case 'demolish': {
      const drop = (x: number) => toll(s.lands, x) - toll(s.lands.map((l, i) => (i === x ? { ...l!, level: l!.level - 1 } : l)), x);
      return { type: 'choose', pick: best((x) => -drop(x)) };
    }
    case 'magician': {
      const q = purse(s, seat);
      return { type: 'choose', pick: q.cash - c.lose >= q.reserve ? 1 : 0 };
    }
    case 'missed': {
      const q = purse(s, seat);
      const forSale = CITIES.filter((x) => s.lands[x]!.owner < 0).length;
      return { type: 'choose', pick: p.options.includes(0) && forSale >= 4 && q.cash - c.amount >= q.reserve ? 0 : 1 };
    }
    default:
      return { type: 'choose', pick: p.options[0] };
  }
}

/** The VIP pass: worth it on a big toll, or one that cannot be paid from cash. */
function botShield(s: State, seat: number): Action | null {
  const d = s.debts[0];
  if (useError(s, seat, SHIELD_CARD, undefined)) return null;
  const late = s.rounds > 0 && s.round >= s.rounds - 1 && d.amount >= 50;
  return d.amount >= 150 || d.amount > s.cash[seat] || late ? { type: 'use', card: SHIELD_CARD } : null;
}

/** The builder's coupon at once on the step that adds the most toll; the air miles when the flight lands somewhere good. */
function botUse(s: State, seat: number): Action | null {
  if (s.hands[seat].includes(COUPON_CARD)) {
    const gain = (x: number) => (baseToll(x, s.lands[x]!.level + 1) - baseToll(x, s.lands[x]!.level)) * (wholeGroup(s.lands, x) ? 2 : 1);
    const cands = owned(s, seat).filter((x) => !useError(s, seat, COUPON_CARD, x));
    if (cands.length) return { type: 'use', card: COUPON_CARD, space: cands.reduce((a, b) => (gain(b) > gain(a) ? b : a)) };
  }
  if (s.hands[seat].includes(MILES_CARD) && s.phase === 'roll') {
    // From where the player stands: the salary is paid when the flight passes or lands on Start.
    const value = (to: number) => spotValue(s, seat, to) + (to <= s.pos[seat] || to === 0 ? SALARY : 0);
    // Worth a card only for a really good space (a city that pays off, a fat fund); in the last round, anything better than nothing.
    const late = s.rounds > 0 && s.round >= s.rounds;
    let to = -1;
    for (let x = 0; x < SPACES; x++) {
      if (useError(s, seat, MILES_CARD, x) || (!late && spotValue(s, seat, x) < 150)) continue;
      if (to < 0 || value(x) > value(to)) to = x;
    }
    if (to >= 0 && value(to) > 0) return { type: 'use', card: MILES_CARD, space: to };
  }
  return null;
}

export default engine;
