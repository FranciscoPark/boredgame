/**
 * What moved between two views, read from the public game log: money flows (who paid whom, how much,
 * why) and deals (a city bought, cities traded). The screen turns these into coins, popups and a
 * signing card. Pure, so it is tested without a browser.
 *
 * Only new log lines count (n above the last one seen). The first view, a rematch (the log starts
 * over), a gap (lines the log no longer holds) or a burst of many lines at once (coming back after a
 * disconnect) read as nothing new: old events never replay.
 */
import { BANK, type Ev, TO_FUND, type View } from '../engine.ts';
import { CARDS, isCity } from '../engine/board.ts';

/** A seat, or the bank, or the charity fund. */
export type Party = number | 'bank' | 'fund';

export type Why = 'salary' | 'buy' | 'build' | 'toll' | 'tax' | 'card' | 'birthday' | 'treat' | 'fund' | 'fine' | 'sell' | 'mortgage' | 'redeem' | 'trade' | 'bankrupt' | 'other';

export interface Flow {
  from: Party;
  to: Party;
  amount: number;
  why: Why;
  /** The log line it came from (a key for the screen). */
  n: number;
  /** The space it happened on, when the line names one. */
  sp?: number;
}

export interface Deal {
  kind: 'buy' | 'trade';
  n: number;
  /** Buyer, or the proposer of a trade. */
  a: number;
  /** BANK for a purchase, the other player for a trade. */
  b: number;
  /** Cities that went from b to a (the bought city, or what the proposer received). */
  toA: number[];
  /** Cities that went from a to b. */
  toB: number[];
  /** Cash a paid b (negative: b paid a); the price for a purchase. */
  cash: number;
}

export interface Beat {
  flows: Flow[];
  deals: Deal[];
  /** Each seat's cash change, straight from the two views. */
  deltas: number[];
}

/** More new lines than one action makes: a reconnect or a tab that slept. Skip them. */
export const MAX_FRESH = 10;

const party = (to: number | undefined): Party => (to === undefined || to === BANK ? 'bank' : to === TO_FUND ? 'fund' : to);

/** The flow (if any) one log line stands for. */
export function flowOf(e: Ev): Flow | null {
  const a = e.a ?? 0;
  const base = { n: e.n, sp: e.sp };
  switch (e.k) {
    case 'salary':
      return { ...base, from: 'bank', to: e.s, amount: a, why: 'salary' };
    case 'buy':
    case 'build':
    case 'redeem':
      return { ...base, from: e.s, to: 'bank', amount: a, why: e.k };
    case 'sell':
    case 'mortgage':
      return { ...base, from: 'bank', to: e.s, amount: a, why: e.k };
    case 'fund':
      return { ...base, from: 'fund', to: e.s, amount: a, why: 'fund' };
    case 'fine':
      return { ...base, from: e.s, to: 'fund', amount: a, why: 'fine' };
    case 'pay-toll':
    case 'pay-tax':
    case 'pay-card':
    case 'pay-birthday':
    case 'pay-treat':
      return { ...base, from: e.s, to: party(e.to), amount: a, why: e.k.slice(4) as Why };
    // Golden keys 16..31: payments between players, and the bank paying out.
    case 'pay-gift':
    case 'pay-souvenir':
    case 'pay-scoop':
      return { ...base, from: e.s, to: party(e.to), amount: a, why: 'card' };
    case 'magic-safe':
    case 'magic-win':
    case 'forgive-none':
    case 'demolish':
      return { ...base, from: 'bank', to: e.s, amount: a, why: 'card' };
    case 'traded':
      if (!a || e.to === undefined) return null;
      return a > 0 ? { ...base, from: e.s, to: e.to, amount: a, why: 'trade' } : { ...base, from: e.to, to: e.s, amount: -a, why: 'trade' };
    case 'card': {
      const c = e.c === undefined ? undefined : CARDS[e.c];
      return c?.k === 'gain' ? { ...base, sp: undefined, from: 'bank', to: e.s, amount: c.amount, why: 'card' } : null;
    }
  }
  return null;
}

const maxN = (v: View) => v.log.at(-1)?.n ?? 0;

/** Where the reader stands after `next`: the last log line it has seen. */
export const seenAfter = maxN;

/**
 * The beat between two views, or null when there is nothing to show. `seen` is the last log line
 * already shown (seenAfter of the view before).
 */
export function readBeat(prev: View | null, next: View, seen: number): Beat | null {
  if (!prev || prev.names.length !== next.names.length) return null;
  const top = maxN(next);
  if (top <= seen) return null; // nothing new, or a rematch started the log over
  const fresh = next.log.filter((e) => e.n > seen);
  if (!fresh.length || fresh[0].n !== seen + 1 || fresh.length > MAX_FRESH) return null;

  const flows: Flow[] = [];
  const deals: Deal[] = [];
  for (const e of fresh) {
    const f = flowOf(e);
    if (f && f.amount > 0) flows.push(f);
    if (e.k === 'buy' && e.sp !== undefined) deals.push({ kind: 'buy', n: e.n, a: e.s, b: BANK, toA: [e.sp], toB: [], cash: e.a ?? 0 });
    if (e.k === 'traded' && e.to !== undefined) {
      const a = e.s;
      const b = e.to;
      const moved = (from: number, to: number) => next.lands.flatMap((l, i) => (l && isCity(i) && prev.lands[i]?.owner === from && l.owner === to ? [i] : []));
      deals.push({ kind: 'trade', n: e.n, a, b, toA: moved(b, a), toB: moved(a, b), cash: e.a ?? 0 });
    }
  }

  // The cash the views show is the truth. What the lines do not explain (a bankruptcy pays its
  // creditors without a line each) becomes flows too, so every change on screen has a motion.
  const deltas = next.cash.map((c, s) => c - (prev.cash[s] ?? c));
  const explained = deltas.map(() => 0);
  for (const f of flows) {
    if (typeof f.from === 'number') explained[f.from] -= f.amount;
    if (typeof f.to === 'number') explained[f.to] += f.amount;
  }
  const rest = deltas.map((d, s) => d - explained[s]);
  const broke = fresh.find((e) => e.k === 'bankrupt');
  const n = fresh.at(-1)!.n;
  if (broke) {
    const b = broke.s;
    const payouts: Flow[] = [];
    // What the fund gained beyond the lines came out of the bankrupt player too.
    let fund = next.fund - prev.fund;
    for (const f of flows) fund += (f.from === 'fund' ? f.amount : 0) - (f.to === 'fund' ? f.amount : 0);
    if (fund > 0) {
      payouts.push({ from: b, to: 'fund', amount: fund, why: 'bankrupt', n });
      rest[b] += fund;
    }
    rest.forEach((r, s) => {
      if (s === b || r <= 0) return;
      payouts.push({ from: b, to: s, amount: r, why: 'bankrupt', n });
      rest[b] += r;
      rest[s] = 0;
    });
    // In order: the bank buys everything back first, then the creditors are paid from it.
    if (rest[b] > 0) flows.push({ from: 'bank', to: b, amount: rest[b], why: 'bankrupt', n });
    if (rest[b] < 0) payouts.push({ from: b, to: 'bank', amount: -rest[b], why: 'bankrupt', n });
    rest[b] = 0;
    flows.push(...payouts);
  }
  rest.forEach((r, s) => {
    if (r > 0) flows.push({ from: 'bank', to: s, amount: r, why: broke?.s === s ? 'bankrupt' : 'other', n });
    if (r < 0) flows.push({ from: s, to: 'bank', amount: -r, why: broke?.s === s ? 'bankrupt' : 'other', n });
  });

  if (!flows.length && !deals.length) return null;
  return { flows, deals, deltas };
}
