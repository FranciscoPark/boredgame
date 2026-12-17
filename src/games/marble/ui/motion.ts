/**
 * What moved between two views, read from the public game log: money flows (who paid whom, how much,
 * why), deals (a city bought, cities traded, an offer declined, a bankruptcy and the cities it handed
 * back), island exits and kept golden key cards played. The screen turns these into coins, popups,
 * cards and tags. Where a line does not carry it (a declined offer's terms, the cities a bankruptcy
 * cleared, who left the island) it comes from comparing the two views. Pure, so it is tested without
 * a browser.
 *
 * Only new log lines count (n above the last one seen). The first view, a rematch (the log starts
 * over), a gap (lines the log no longer holds) or a burst of many lines at once (coming back after a
 * disconnect) read as nothing new: old events never replay.
 */
import { BANK, type Ev, TO_FUND, type View } from '../engine.ts';
import { CARDS, FUND, isCity } from '../engine/board.ts';

/** A seat, or the bank, or the charity fund. */
export type Party = number | 'bank' | 'fund';

export type Why = 'salary' | 'buy' | 'build' | 'toll' | 'tax' | 'card' | 'birthday' | 'treat' | 'fund' | 'fine' | 'sell' | 'mortgage' | 'redeem' | 'trade' | 'bankrupt' | 'audit' | 'other';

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
  /**
   * 'refused': an offer turned down (b said no; nothing moved). 'counter': the owner a names a higher price for a
   * takeover (toB the city, -cash the price b would pay). 'bankrupt': a is out, toB went back to the bank.
   */
  kind: 'buy' | 'trade' | 'refused' | 'counter' | 'bankrupt';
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

/** How a player got off the desert island. */
export type ExitHow = 'fine' | 'card' | 'double' | 'leave';

/** A player who was stranded in the view before and is free in this one. */
export interface Exit {
  n: number;
  s: number;
  /** The space they left (where the moment shows). */
  sp: number;
  how: ExitHow;
  /** The kept card played, when how is 'card'. */
  card?: number;
  /** The fine paid, or the dice rolled. */
  a?: number;
  d?: number[];
}

/** A kept golden key card played from the hand (a `use-<card kind>` line). */
export interface Play {
  n: number;
  s: number;
  card: number;
}

/** A city a bankrupt player lost, as it was before it went back to the bank. */
export interface Cleared {
  sp: number;
  owner: number;
  level: number;
  mortgaged: boolean;
}

/** The tax office catching the richest player on the charity fund (an `audit` line): they owe `a`, the fund's amount. */
export interface Raid {
  n: number;
  s: number;
  a: number;
  sp: number;
}

export interface Beat {
  flows: Flow[];
  deals: Deal[];
  /** Island exits, plays of kept cards, and the cities a bankruptcy cleared (in board order). Optional so older callers and tests stay valid. */
  exits?: Exit[];
  plays?: Play[];
  cleared?: Cleared[];
  raids?: Raid[];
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
    case 'sell-city':
      return { ...base, from: 'bank', to: e.s, amount: a, why: 'sell' };
    case 'fund':
      return { ...base, from: 'fund', to: e.s, amount: a, why: 'fund' };
    case 'fine':
      return { ...base, from: e.s, to: 'fund', amount: a, why: 'fine' };
    case 'pay-audit':
      return { ...base, from: e.s, to: 'fund', amount: a, why: 'audit' };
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

/**
 * The kept card a line plays, if any. Lines named `use-<card kind>` (today `use-pass`) play the card of
 * that kind (use-pass, use-shield, use-coupon, use-miles); a line of an unknown kind may name the card in `c`. New keep-for-later cards need no change here.
 */
export function playedCard(e: Ev): number | null {
  if (!e.k.startsWith('use-')) return null;
  // The kind decides first: some lines use `c` for something else (use-coupon puts the building level there).
  const i = CARDS.findIndex((c) => c.k === e.k.slice(4));
  if (i >= 0) return i;
  return e.c !== undefined && CARDS[e.c] ? e.c : null;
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
    // The line only says who said no; the terms are the offer the view before still held.
    if (e.k === 'declined' && e.to !== undefined) {
      const o = prev.trade;
      // A counter price turned down by the proposer: the owner (e.to) offered the city for that price.
      if (o && o.counter !== undefined && o.from === e.s && o.to === e.to) deals.push({ kind: 'refused', n: e.n, a: e.to, b: e.s, toA: [], toB: [...o.get], cash: -o.counter });
      else {
        const same = o && o.from === e.to && o.to === e.s;
        deals.push({ kind: 'refused', n: e.n, a: e.to, b: e.s, toA: same ? [...o.get] : [], toB: same ? [...o.give] : [], cash: same ? o.cash : 0 });
      }
    }
    if (e.k === 'counter' && e.to !== undefined && e.sp !== undefined) deals.push({ kind: 'counter', n: e.n, a: e.s, b: e.to, toA: [], toB: [e.sp], cash: -(e.a ?? 0) });
  }

  const raids: Raid[] = fresh.flatMap((e) => (e.k === 'audit' ? [{ n: e.n, s: e.s, a: e.a ?? 0, sp: e.sp ?? FUND }] : []));
  const plays: Play[] = [];
  for (const e of fresh) {
    const card = playedCard(e);
    if (card !== null) plays.push({ n: e.n, s: e.s, card });
  }
  // Island exits come from the views (stranded before, free now); the seat's line says how.
  const exits: Exit[] = [];
  next.island.forEach((now, s) => {
    if (now >= 0 || (prev.island[s] ?? -1) < 0 || next.out[s]) return;
    const line = [...fresh].reverse().find((e) => e.s === s && (e.k === 'fine' || e.k === 'escape' || e.k === 'leave' || playedCard(e) !== null));
    const n = line?.n ?? fresh.at(-1)!.n;
    const sp = prev.pos[s];
    if (line?.k === 'fine') exits.push({ n, s, sp, how: 'fine', a: line.a });
    else if (line?.k === 'escape') exits.push({ n, s, sp, how: 'double', d: line.d });
    else if (line && playedCard(line) !== null) exits.push({ n, s, sp, how: 'card', card: playedCard(line)! });
    else exits.push({ n, s, sp, how: 'leave', d: line?.d });
  });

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
  const cleared: Cleared[] = [];
  if (broke) {
    const b = broke.s;
    // The cities that went back to the bank: owned by the bankrupt player before, by nobody now.
    next.lands.forEach((l, i) => {
      const was = prev.lands[i];
      if (l && was && isCity(i) && was.owner === b && l.owner < 0) cleared.push({ sp: i, owner: b, level: was.level, mortgaged: was.mortgaged });
    });
    deals.push({ kind: 'bankrupt', n: broke.n, a: b, b: BANK, toA: [], toB: cleared.map((c) => c.sp), cash: 0 });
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

  if (!flows.length && !deals.length && !exits.length && !plays.length && !raids.length) return null;
  return { flows, deals, deltas, exits, plays, cleared, raids };
}

/** Money that does not come from landing somewhere: it plays at once, even while a pawn is walking. */
const OFF_BOARD: ReadonlySet<Why> = new Set(['trade', 'mortgage', 'sell', 'redeem']);

/**
 * A beat in two parts: what plays at once (trades, a declined offer, mortgages, selling and lifting
 * a mortgage) and what belongs to an arrival (tolls, taxes, a purchase and its deed, golden key money,
 * salary, an island exit, a bankruptcy), which the screen holds until the pawn has arrived.
 * Either part is null when empty.
 */
export function splitBeat(b: Beat): { now: Beat | null; arrival: Beat | null } {
  const nowFlows = b.flows.filter((f) => OFF_BOARD.has(f.why));
  const nowDeals = b.deals.filter((d) => d.kind === 'trade' || d.kind === 'refused' || d.kind === 'counter');
  const now: Beat = { flows: nowFlows, deals: nowDeals, deltas: b.deltas };
  const arrival: Beat = {
    flows: b.flows.filter((f) => !OFF_BOARD.has(f.why)),
    deals: b.deals.filter((d) => !nowDeals.includes(d)),
    deltas: b.deltas,
    exits: b.exits,
    plays: b.plays,
    cleared: b.cleared,
    raids: b.raids,
  };
  const empty = (x: Beat) => !x.flows.length && !x.deals.length && !x.exits?.length && !x.plays?.length && !x.cleared?.length && !x.raids?.length;
  return { now: empty(now) ? null : now, arrival: empty(arrival) ? null : arrival };
}
