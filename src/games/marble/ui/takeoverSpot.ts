/*
 * "인수 제안하기": when you land on a rival's city and settle its toll, a card offers to buy that city, right there.
 * The rules live in the engine (engine.ts: takeoverCity, takeoverMin, the 'takeover' and 'counter' actions); this is
 * what the screen needs on top: where the card shows, the toll just paid, and prices on the 10 grid.
 */
import { takeoverCity } from '../engine.ts';
import type { View } from '../engine.ts';

/** Log lines that start a move: a toll before one of them was paid on an earlier move. */
const MOVES = new Set(['roll', 'escape', 'leave', 'fly', 'three', 'stuck']);

export interface Spot {
  city: number;
  owner: number;
  /** The toll just paid there (0 when the VIP pass waived it or the city charged none). */
  paid: number;
}

/** The rival's city `me` may propose to take over now, with the toll paid there; null when there is none. */
export function takeoverSpot(v: View, me: number): Spot | null {
  const city = me >= 0 ? takeoverCity(v, me) : -1;
  if (city < 0) return null;
  let paid = 0;
  for (let i = v.log.length - 1; i >= 0; i--) {
    const e = v.log[i];
    if (e.s !== me) continue;
    if (MOVES.has(e.k)) break;
    if (e.k === 'pay-toll' && e.sp === city) {
      paid = e.a ?? 0;
      break;
    }
  }
  return { city, owner: v.lands[city]!.owner, paid };
}

export const up10 = (n: number) => Math.ceil(n / 10) * 10;
export const down10 = (n: number) => Math.floor(n / 10) * 10;

/** The price as a multiple of the city's value, to one decimal. */
export const ratio = (cash: number, value: number) => (value > 0 ? Math.round((cash / value) * 10) / 10 : 0);
