/**
 * World trader: the board, the price list and the golden key deck. Our own
 * board (40 spaces, cities named by their airport codes), not a publisher's.
 *
 * DOM-free: imported by the engine (server) and the screen.
 */

export type SpaceKind = 'start' | 'city' | 'key' | 'island' | 'fund' | 'tour' | 'tax';

export interface Space {
  kind: SpaceKind;
  /** Cities: the airport code (shown on the board) and the dictionary key of the name is `marble.city.<code>`. */
  code?: string;
  /** Cities: colour group 0..11. */
  group?: number;
  /** Cities: the land price. */
  price?: number;
  /** Cities: the cost of one building step. */
  house?: number;
  /** Cities: the ISO 3166-1 alpha-2 code of the country the city is in (its flag, `marble.country.<code>`). */
  country?: string;
}

const city = (code: string, group: number, price: number, house: number, country: string): Space => ({ kind: 'city', code, group, price, house, country });
const KEY: Space = { kind: 'key' };
const TAX_SP: Space = { kind: 'tax' };

/**
 * Spaces 0..39 clockwise from Start, ten to a side, corners at 0, 10, 20, 30 (SIDE). Every side holds eight cities in
 * three colour groups (a pair and two trios) and one space to dodge: a golden key on the first and third sides, the
 * tax on the second and fourth, so the two keys sit on opposite sides and the two taxes too. Every colour group stays
 * on one side and the price rises around the board. The two keys do not face each other across the board (card 17
 * flies you across) and neither is three spaces past the island (card 12 sends you back three).
 */
export const BOARD: Space[] = [
  { kind: 'start' },
  city('HAN', 0, 60, 50, 'VN'),
  city('LIM', 0, 60, 50, 'PE'),
  city('NBO', 1, 100, 50, 'KE'),
  KEY,
  city('UIO', 1, 100, 50, 'EC'),
  city('TUN', 1, 120, 50, 'TN'),
  city('BKK', 2, 140, 100, 'TH'),
  city('CAI', 2, 140, 100, 'EG'),
  city('BOM', 2, 160, 100, 'IN'),
  { kind: 'island' },
  city('OPO', 3, 180, 100, 'PT'),
  city('KRK', 3, 180, 100, 'PL'),
  city('RIX', 3, 200, 100, 'LV'),
  TAX_SP,
  city('OSL', 4, 220, 150, 'NO'),
  city('DUB', 4, 220, 150, 'IE'),
  city('VIE', 4, 240, 150, 'AT'),
  city('USN', 5, 260, 150, 'KR'),
  city('PHL', 5, 260, 150, 'US'),
  { kind: 'fund' },
  city('YUL', 6, 280, 150, 'CA'),
  city('KIX', 6, 280, 150, 'JP'),
  KEY,
  city('MEL', 6, 300, 150, 'AU'),
  city('DXB', 7, 320, 200, 'AE'),
  city('YYZ', 7, 320, 200, 'CA'),
  city('BCN', 7, 340, 200, 'ES'),
  city('SWN', 8, 360, 200, 'KR'),
  city('CJU', 8, 360, 200, 'KR'),
  { kind: 'tour' },
  city('MEX', 9, 380, 200, 'MX'),
  city('MUC', 9, 380, 200, 'DE'),
  city('ZRH', 9, 400, 200, 'CH'),
  TAX_SP,
  city('IST', 10, 420, 200, 'TR'),
  city('SHA', 10, 420, 200, 'CN'),
  city('SFO', 10, 440, 200, 'US'),
  city('HKG', 11, 460, 200, 'CN'),
  city('SEL', 11, 500, 200, 'KR'),
];

export const SPACES = BOARD.length;
/** Spaces on one side of the square board, counting one corner. */
export const SIDE = SPACES / 4;
const corner = (kind: SpaceKind, k: number) => {
  if (BOARD[k * SIDE]?.kind !== kind) throw new Error(`corner ${k} of the board is not ${kind}`);
  return k * SIDE;
};
export const START = corner('start', 0);
export const ISLAND = corner('island', 1);
export const FUND = corner('fund', 2);
export const TOUR = corner('tour', 3);
/** The four corners: Start, the island, the fund, the world tour. */
export const isCorner = (space: number) => space % SIDE === 0;
export const TAX_SPACES = BOARD.flatMap((s, i) => (s.kind === 'tax' ? [i] : []));
export const KEY_SPACES = BOARD.flatMap((s, i) => (s.kind === 'key' ? [i] : []));

export const START_CASH = 1000;
export const SALARY = 300;
export const TAX = 100;
export const ISLAND_FINE = 100;
/** Failed doubles tries before you leave the island anyway (moving by the last roll). */
export const ISLAND_TRIES = 3;
/** Building steps: 1, 2, 3 houses, then a hotel (level 4). */
export const MAX_LEVEL = 4;
/** Toll = land price / 10 × this, by level; doubled when the owner holds the whole colour group. */
export const TOLL_MULT = [1, 4, 10, 20, 32];
/** Offers one player may make in one turn. */
export const TRADES_PER_TURN = 3;
/** Rounds a game with no host limit may run before the richest wins anyway (a safety stop). */
export const SAFETY_ROUNDS = 100;

export const CITIES = BOARD.flatMap((s, i) => (s.kind === 'city' ? [i] : []));
export const GROUPS = Array.from({ length: Math.max(...CITIES.map((i) => BOARD[i].group!)) + 1 }, (_, g) => CITIES.filter((i) => BOARD[i].group === g));

export const isCity = (space: number) => BOARD[space]?.kind === 'city';

/** Toll at a level (without the group bonus). */
export const baseToll = (space: number, level: number) => (BOARD[space].price! / 10) * TOLL_MULT[level];
/** What the bank lends on a city (half its price). */
export const mortgageValue = (space: number) => BOARD[space].price! / 2;
/** What it costs to lift a mortgage: the loan plus 10 %, rounded up. */
export const redeemCost = (space: number) => Math.ceil((mortgageValue(space) * 11) / 10);
/** What the bank pays back for one building step (half its cost). */
export const sellValue = (space: number) => BOARD[space].house! / 2;
/** The share of its price (percent) the bank pays for a city sold back to it: three quarters; one quarter once the loan on a mortgaged city is kept. */
export const BANK_SALE = 75;
/** What the bank pays for the bare land of a city (three quarters of its price, rounded down). */
export const bankLandValue = (space: number) => Math.floor((BOARD[space].price! * BANK_SALE) / 100);

/* ---------------------------------------------------------------- the second half of the deck (cards 16..31) */

/** The space of the city with this airport code (so card effects survive a bigger board). */
export function cityAt(code: string): number {
  const i = BOARD.findIndex((s) => s.code === code);
  if (i < 0) throw new Error(`no city ${code}`);
  return i;
}

/** Card kinds beyond simple money and moves: moving by a rule, other players, property, keep-for-later, a gamble. */
export type MoreCardEffect =
  | { k: 'nearest' } // advance to the nearest city for sale
  | { k: 'across' } // fly to the space opposite on the board
  | { k: 'swap' } // swap places with a player you choose (or not)
  | { k: 'wrongTurn' } // back to the nearest rival city behind you, pay its toll
  | { k: 'poorest'; amount: number } // give the poorest other player this much
  | { k: 'richest'; amount: number; fine: number } // the richest other player pays you; if you are the richest, pay the fund `fine`
  | { k: 'perCity'; amount: number } // every other player pays you this much per city they own
  | { k: 'festival' } // tolls double in one of your cities until your next turn
  | { k: 'forgive'; instead: number } // lift one mortgage free; none: the bank pays `instead`
  | { k: 'demolish' } // the bank buys back one building step of yours (half price)
  | { k: 'customs'; percent: number } // pay this share of your cash into the fund
  | { k: 'magician'; safe: number; win: number; lose: number } // take `safe`, or roll one die: 4-6 win, 1-3 pay the fund
  | { k: 'missed'; amount: number } // pay the fund, or go to the island
  | { k: 'shield' } // keep: when you owe a toll, pay nothing
  | { k: 'coupon' } // keep: on your turn, one free building step
  | { k: 'miles' }; // keep: on your turn, fly anywhere instead of rolling

const MORE_CARDS: MoreCardEffect[] = [
  { k: 'nearest' }, // 16 scouting trip
  { k: 'across' }, // 17 wrong plane
  { k: 'swap' }, // 18 seat swap
  { k: 'poorest', amount: 100 }, // 19 good deed
  { k: 'richest', amount: 100, fine: 50 }, // 20 paparazzi
  { k: 'perCity', amount: 10 }, // 21 souvenir orders
  { k: 'shield' }, // 22 VIP pass (keep)
  { k: 'festival' }, // 23 city festival
  { k: 'coupon' }, // 24 builder's coupon (keep)
  { k: 'forgive', instead: 50 }, // 25 loan forgiven
  { k: 'demolish' }, // 26 redevelopment
  { k: 'magician', safe: 50, win: 200, lose: 100 }, // 27 street magician
  { k: 'miles' }, // 28 air miles (keep)
  { k: 'customs', percent: 10 }, // 29 customs check
  { k: 'wrongTurn' }, // 30 wrong turn
  { k: 'missed', amount: 100 }, // 31 missed connection
];

/**
 * The golden key deck: 32 cards, one of each. Drawn from the top, put back at
 * the bottom, except the cards a player keeps until used (KEEP_CARDS).
 */
export type CardEffect =
  | { k: 'gain'; amount: number }
  | { k: 'payFund'; amount: number }
  | { k: 'payBank'; amount: number }
  | { k: 'repairs'; house: number; hotel: number }
  | { k: 'birthday'; amount: number }
  | { k: 'treat'; amount: number }
  | { k: 'goto'; space: number }
  | { k: 'back'; steps: number }
  | { k: 'island' }
  | { k: 'pass' }
  | MoreCardEffect;

export const CARDS: CardEffect[] = [
  { k: 'goto', space: START }, // 0 a direct flight home: advance to Start
  { k: 'gain', amount: 50 }, // 1 bank dividend
  { k: 'gain', amount: 100 }, // 2 lottery
  { k: 'gain', amount: 150 }, // 3 scholarship
  { k: 'payFund', amount: 50 }, // 4 speeding fine
  { k: 'payFund', amount: 100 }, // 5 hospital bill
  { k: 'payBank', amount: 150 }, // 6 school fees
  { k: 'repairs', house: 25, hotel: 100 }, // 7 repairs
  { k: 'birthday', amount: 20 }, // 8 your birthday: everyone pays you
  { k: 'treat', amount: 30 }, // 9 you treat everyone
  { k: 'island' }, // 10 shipwreck: straight to the island
  { k: 'pass' }, // 11 island escape pass (keep)
  { k: 'back', steps: 3 }, // 12 missed the stop: back 3 spaces
  { k: 'goto', space: TOUR }, // 13 to the world tour airport
  { k: 'goto', space: cityAt('SEL') }, // 14 a trip to the most expensive city
  { k: 'goto', space: FUND }, // 15 volunteer at the charity fund
  ...MORE_CARDS,
];
export const PASS_CARD = 11;

/* The new cards' seats in the deck, looked up by kind. */
const cardOf = (k: CardEffect['k']) => CARDS.findIndex((c) => c.k === k);
export const SHIELD_CARD = cardOf('shield');
export const COUPON_CARD = cardOf('coupon');
export const MILES_CARD = cardOf('miles');
/** Cards a player keeps until used (besides the island pass, which has its own seat: passHolder). */
export const KEEP_CARDS = [SHIELD_CARD, COUPON_CARD, MILES_CARD];
