/**
 * World trader: the board, the price list and the golden key deck. Our own
 * board (32 spaces, cities named by their airport codes), not a publisher's.
 *
 * DOM-free: imported by the engine (server) and the screen.
 */

export type SpaceKind = 'start' | 'city' | 'key' | 'island' | 'fund' | 'tour' | 'tax';

export interface Space {
  kind: SpaceKind;
  /** Cities: the airport code (shown on the board) and the dictionary key of the name is `marble.city.<code>`. */
  code?: string;
  /** Cities: colour group 0..7. */
  group?: number;
  /** Cities: the land price. */
  price?: number;
  /** Cities: the cost of one building step. */
  house?: number;
  /** Cities: the ISO 3166-1 alpha-2 code of the country the city is in (its flag, `marble.country.<code>`). */
  country?: string;
}

const city = (code: string, group: number, price: number, house: number, country: string): Space => ({ kind: 'city', code, group, price, house, country });

/** Spaces 0..31 clockwise from Start. Corners at 0, 8, 16, 24. */
export const BOARD: Space[] = [
  { kind: 'start' },
  city('HAN', 0, 60, 50, 'VN'),
  { kind: 'key' },
  city('LIM', 0, 60, 50, 'PE'),
  city('NBO', 1, 100, 50, 'KE'),
  city('UIO', 1, 100, 50, 'EC'),
  { kind: 'key' },
  city('TUN', 1, 120, 50, 'TN'),
  { kind: 'island' },
  city('OPO', 2, 140, 100, 'PT'),
  city('KRK', 2, 140, 100, 'PL'),
  city('RIX', 2, 160, 100, 'LV'),
  { kind: 'key' },
  city('OSL', 3, 180, 100, 'NO'),
  city('DUB', 3, 180, 100, 'IE'),
  city('VIE', 3, 200, 100, 'AT'),
  { kind: 'fund' },
  city('YUL', 4, 220, 150, 'CA'),
  city('KIX', 4, 220, 150, 'JP'),
  { kind: 'key' },
  city('MEL', 4, 240, 150, 'AU'),
  city('DXB', 5, 260, 150, 'AE'),
  city('YYZ', 5, 260, 150, 'CA'),
  city('BCN', 5, 280, 150, 'ES'),
  { kind: 'tour' },
  city('MUC', 6, 300, 200, 'DE'),
  city('ZRH', 6, 300, 200, 'CH'),
  { kind: 'tax' },
  city('SHA', 6, 320, 200, 'CN'),
  { kind: 'key' },
  city('SFO', 7, 350, 200, 'US'),
  city('HKG', 7, 400, 200, 'CN'),
];

export const SPACES = BOARD.length;
export const START = 0;
export const ISLAND = 8;
export const FUND = 16;
export const TOUR = 24;
export const TAX_SPACE = 27;

export const START_CASH = 1500;
export const SALARY = 200;
export const TAX = 100;
export const ISLAND_FINE = 100;
/** Failed doubles tries before you leave the island anyway (moving by the last roll). */
export const ISLAND_TRIES = 3;
/** Building steps: 1, 2, 3 houses, then a hotel (level 4). */
export const MAX_LEVEL = 4;
/** Toll = land price / 10 × this, by level; doubled when the owner holds the whole colour group. */
export const TOLL_MULT = [1, 3, 8, 16, 26];
/** Offers one player may make in one turn. */
export const TRADES_PER_TURN = 3;
/** Rounds a game with no host limit may run before the richest wins anyway (a safety stop). */
export const SAFETY_ROUNDS = 100;

export const CITIES = BOARD.flatMap((s, i) => (s.kind === 'city' ? [i] : []));
export const GROUPS = Array.from({ length: 8 }, (_, g) => CITIES.filter((i) => BOARD[i].group === g));

export const isCity = (space: number) => BOARD[space]?.kind === 'city';

/** Toll at a level (without the group bonus). */
export const baseToll = (space: number, level: number) => (BOARD[space].price! / 10) * TOLL_MULT[level];
/** What the bank lends on a city (half its price). */
export const mortgageValue = (space: number) => BOARD[space].price! / 2;
/** What it costs to lift a mortgage: the loan plus 10 %, rounded up. */
export const redeemCost = (space: number) => Math.ceil((mortgageValue(space) * 11) / 10);
/** What the bank pays back for one building step (half its cost). */
export const sellValue = (space: number) => BOARD[space].house! / 2;

/**
 * The golden key deck: 16 cards, one of each. Drawn from the top, put back at
 * the bottom, except the island pass which the player keeps until used.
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
  | { k: 'pass' };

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
  { k: 'goto', space: 31 }, // 14 a trip to the most expensive city
  { k: 'goto', space: FUND }, // 15 volunteer at the charity fund
];
export const PASS_CARD = 11;
