import type { Offer } from '../engine.ts';

/** What the proposer gives and gets in an offer. `cash > 0` is the proposer paying, `cash < 0` the other player paying. */
const gives = (o: Pick<Offer, 'give' | 'cash'>) => o.give.length > 0 || o.cash > 0;
const gets = (o: Pick<Offer, 'get' | 'cash'>) => o.get.length > 0 || o.cash < 0;

/**
 * A giveaway: the proposer hands over a city or cash and asks for nothing back (no city, cash 0). Usually a
 * slip (a forgotten price), so the trade form asks once more before sending it. Still a legal offer.
 */
export function isGiveaway(o: Pick<Offer, 'give' | 'get' | 'cash'>): boolean {
  return gives(o) && !gets(o);
}

/** The mirror: the proposer asks for a city or cash and offers nothing. Legal and harmless (the other player declines), so only a hint. */
export function isAskForNothing(o: Pick<Offer, 'give' | 'get' | 'cash'>): boolean {
  return gets(o) && !gives(o);
}
