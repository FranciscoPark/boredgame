/**
 * The Great Dalmuti (Richard Garfield), for 4 to 8 players.
 *
 * Deck: 80 cards. Rank r (1..12) has r copies, plus 2 Jesters (stored as 13).
 * Lower numbers are better. A Jester alone counts as 13; played with other
 * cards it takes their rank.
 *
 * A hand: deal everything round-robin from the Greater Dalmuti. Everyone looks
 * at their hand and confirms (the "court" step); a player holding both Jesters
 * may declare a revolution there (no taxes; if they are the Greater Peon, a
 * greater revolution also reverses every rank). Then taxes: the Greater Peon's
 * two best cards go to the Greater Dalmuti and the Lesser Peon's best card to
 * the Lesser Dalmuti; each Dalmuti returns any cards of their choice. Play goes
 * around in rank order. The Greater Dalmuti leads any set of equal cards; the
 * next players must play the same number of cards of a strictly better (lower)
 * rank, or pass. A pass does not take you out of the trick. When everyone else
 * has passed in a row, the last player to play leads again (or, if they went
 * out, the next player still holding cards). When only one player has cards,
 * the hand ends; the order of going out is the next hand's ranking.
 *
 * Scoring (the optional points rule): going out with k players still holding
 * cards scores k points, so the first out scores n-1 and the last 0. After the
 * host's number of hands, the most points wins; equal points go to whoever
 * finished higher in the last hand.
 */
import { type GameEngine, type GameResult, type Standing, err, ok } from '../../core/engine.ts';
import { type Random, shuffle } from '../../core/random.ts';

export const JESTER = 13;
/** The 80 cards: rank r has r copies, then two Jesters. */
export const DECK: number[] = [...Array.from({ length: 12 }, (_, i) => Array<number>(i + 1).fill(i + 1)).flat(), JESTER, JESTER];
export const HAND_OPTIONS = [3, 5, 8];

export interface Options {
  /** Hands in a game. */
  hands: number;
  /** Collect taxes in the first hand too (the standard rule); off treats the first deal as a revolution. */
  firstTax: boolean;
}

export type Phase = 'court' | 'tax' | 'play' | 'trickEnd' | 'handEnd' | 'done';

/** One tribute: `from` (a Peon) gives `count` best cards to `to` (a Dalmuti), who gives `count` cards back. */
export interface Tax {
  from: number;
  to: number;
  count: number;
  gave: number[];
  back: number[] | null;
}

/** The set on the table: who played it, the cards, the rank it counts as and how many. */
export interface TableSet {
  by: number;
  cards: number[];
  rank: number;
  count: number;
}

/** One move in the current trick (cards null = a pass). */
export interface Move {
  seat: number;
  cards: number[] | null;
}

export interface State {
  names: string[];
  hands: number;
  firstTax: boolean;
  /** 1-based number of the hand being played. */
  handNo: number;
  /** Seats by rank: order[0] is the Greater Dalmuti, the last is the Greater Peon. Play goes in this order. */
  order: number[];
  /** Each seat's cards, sorted (13 = Jester). Secret. */
  cards: number[][];
  /** Cards played this hand. */
  pile: number[];
  phase: Phase;
  /** Court step: who has looked at their hand and confirmed. */
  ready: boolean[];
  revolt: { seat: number; greater: boolean } | null;
  taxes: Tax[];
  turn: number;
  table: TableSet | null;
  /** Passes in a row since the last play. */
  passes: number;
  trick: Move[];
  /** Seats in the order they went out this hand. */
  out: number[];
  scores: number[];
  /** The previous hand: finishing order and the points each seat got for it. */
  last: { order: number[]; points: number[] } | null;
  /** The seating draw before the first hand (each seat's drawn cards, redraws after ties). */
  draw: number[][];
}

export type Action = { type: 'ready'; revolution?: boolean } | { type: 'return'; cards: number[] } | { type: 'play'; cards: number[] } | { type: 'pass' };

export interface TaxView {
  from: number;
  to: number;
  count: number;
  done: boolean;
  /** Only for the two seats in this exchange. */
  gave: number[] | null;
  back: number[] | null;
}

/** What one seat sees: its own cards, everyone's card counts, the table, public declarations. */
export interface View {
  names: string[];
  hand: number[];
  counts: number[];
  order: number[];
  phase: Phase;
  handNo: number;
  hands: number;
  firstTax: boolean;
  table: TableSet | null;
  trick: Move[];
  turn: number;
  out: number[];
  scores: number[];
  ready: boolean[];
  revolt: State['revolt'];
  /** This seat holds both Jesters and may still declare a revolution. */
  canRevolt: boolean;
  taxes: TaxView[];
  last: State['last'];
  draw: number[][];
}

const count = (cards: number[], v: number) => cards.filter((c) => c === v).length;
const sorted = (cards: number[]) => [...cards].sort((a, b) => a - b);

/** Remove `take` (a multiset) from `cards`; null when `take` is not all there. */
export function without(cards: number[], take: number[]): number[] | null {
  const left = [...cards];
  for (const c of take) {
    const i = left.indexOf(c);
    if (i < 0) return null;
    left.splice(i, 1);
  }
  return left;
}

/** The rank a set counts as, or null when the cards are not one set (two different non-Jester ranks). Jesters alone are 13. */
export function setRank(cards: number[]): number | null {
  if (cards.length === 0) return null;
  const plain = [...new Set(cards.filter((c) => c !== JESTER))];
  if (plain.length > 1) return null;
  return plain[0] ?? JESTER;
}

/** Every distinct legal play from `hand` onto `table` (null = leading). */
export function legalPlays(hand: number[], table: TableSet | null): number[][] {
  const j = count(hand, JESTER);
  const out: number[][] = [];
  const add = (rank: number, x: number, y: number) => {
    if (table && (x + y !== table.count || rank >= table.rank)) return;
    out.push([...Array<number>(x).fill(rank), ...Array<number>(y).fill(JESTER)]);
  };
  for (let r = 1; r <= 12; r++) {
    const c = count(hand, r);
    for (let x = 1; x <= c; x++) for (let y = 0; y <= j; y++) add(r, x, y);
  }
  for (let y = 1; y <= j; y++) add(JESTER, 0, y);
  return out;
}

/** The seating draw: everyone draws, lowest is best (a Jester counts as 13); tied seats draw again among themselves. */
function drawSeats(random: Random, n: number): { order: number[]; draw: number[][] } {
  let deck = shuffle(random, DECK);
  const draw: number[][] = Array.from({ length: n }, () => []);
  const rank = (seats: number[]): number[] => {
    if (seats.length === 1) return seats;
    for (const s of seats) {
      if (deck.length === 0) deck = shuffle(random, DECK);
      draw[s].push(deck.pop()!);
    }
    const drawn = seats.map((s) => draw[s].at(-1)!);
    const groups = [...new Set(drawn)].sort((a, b) => a - b).map((v) => seats.filter((_, i) => drawn[i] === v));
    return groups.flatMap(rank);
  };
  return { order: rank(Array.from({ length: n }, (_, i) => i)), draw };
}

/** Shuffle and deal a new hand to `order` (dealt one at a time from the Greater Dalmuti), then the court step. */
function deal(s: State, order: number[], handNo: number, random: Random): State {
  const n = order.length;
  const deck = shuffle(random, DECK);
  const cards: number[][] = Array.from({ length: n }, () => []);
  deck.forEach((c, i) => cards[order[i % n]].push(c));
  return {
    ...s,
    handNo,
    order,
    cards: cards.map(sorted),
    pile: [],
    phase: 'court',
    ready: Array(n).fill(false),
    revolt: null,
    taxes: [],
    turn: order[0],
    table: null,
    passes: 0,
    trick: [],
    out: [],
  };
}

const active = (s: State) => s.order.filter((p) => s.cards[p].length > 0);

/** The next seat after `seat` in rank order that still holds cards. */
function nextActive(s: State, seat: number): number {
  const n = s.order.length;
  const at = s.order.indexOf(seat);
  for (let k = 1; k <= n; k++) {
    const p = s.order[(at + k) % n];
    if (s.cards[p].length > 0) return p;
  }
  return seat;
}

/** Everyone has confirmed their hand: apply a revolution, or collect taxes. */
function resolveCourt(s: State): State {
  const n = s.order.length;
  const play = (order: number[]): State => ({ ...s, order, phase: 'play', turn: order[0], taxes: [] });
  if (s.revolt) return play(s.revolt.greater ? [...s.order].reverse() : s.order);
  if (s.handNo === 1 && !s.firstTax) return play(s.order);
  const cards = s.cards.map((c) => [...c]);
  const taxes: Tax[] = [
    { from: s.order[n - 1], to: s.order[0], count: 2, gave: [], back: null },
    { from: s.order[n - 2], to: s.order[1], count: 1, gave: [], back: null },
  ].map((t) => {
    // The Peon's best cards: the lowest numbers. A Jester counts as 13 here, so it is never the best.
    const gave = cards[t.from].slice(0, t.count);
    cards[t.from] = cards[t.from].slice(t.count);
    cards[t.to] = sorted([...cards[t.to], ...gave]);
    return { ...t, gave };
  });
  return { ...s, cards, taxes, phase: 'tax' };
}

const isCards = (x: unknown): x is number[] => Array.isArray(x) && x.length > 0 && x.length <= 80 && x.every((c) => Number.isInteger(c) && c >= 1 && c <= JESTER);

const engine: GameEngine<State, Action, View, Options> = {
  id: 'dalmuti',
  minPlayers: 4,
  maxPlayers: 8,
  options: {
    defaults: { hands: 5, firstTax: true },
    sanitize: (raw, prev) => {
      const r = (raw ?? {}) as Partial<Options>;
      return {
        hands: typeof r.hands === 'number' && HAND_OPTIONS.includes(r.hands) ? r.hands : prev.hands,
        firstTax: typeof r.firstTax === 'boolean' ? r.firstTax : prev.firstTax,
      };
    },
  },

  setup(players, options, ctx) {
    const n = players.length;
    const { order, draw } = drawSeats(ctx.random, n);
    const base: State = {
      names: players.map((p) => p.name),
      hands: options.hands,
      firstTax: options.firstTax,
      handNo: 1,
      order,
      cards: [],
      pile: [],
      phase: 'court',
      ready: [],
      revolt: null,
      taxes: [],
      turn: order[0],
      table: null,
      passes: 0,
      trick: [],
      out: [],
      scores: Array(n).fill(0),
      last: null,
      draw,
    };
    return deal(base, order, 1, ctx.random);
  },

  pending(s) {
    if (s.phase === 'court') return s.ready.flatMap((r, i) => (r ? [] : [i]));
    if (s.phase === 'tax') return s.taxes.filter((t) => t.back === null).map((t) => t.to);
    if (s.phase === 'play') return [s.turn];
    return [];
  },

  act(s, seat, action) {
    const a = action as Record<string, unknown> | null;
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') return err('bad-action');

    if (s.phase === 'court') {
      if (a.type !== 'ready') return err('bad-action');
      if (s.ready[seat] !== false) return err('not-now');
      if (a.revolution !== undefined && typeof a.revolution !== 'boolean') return err('bad-action');
      let revolt = s.revolt;
      if (a.revolution) {
        if (count(s.cards[seat], JESTER) < 2) return err('no-revolution');
        revolt = { seat, greater: s.order[s.order.length - 1] === seat };
      }
      const ready = s.ready.map((r, i) => r || i === seat);
      const next = { ...s, ready, revolt };
      return ok(ready.every(Boolean) ? resolveCourt(next) : next);
    }

    if (s.phase === 'tax') {
      if (a.type !== 'return') return err('bad-action');
      const ti = s.taxes.findIndex((t) => t.to === seat && t.back === null);
      if (ti < 0) return err('not-now');
      const t = s.taxes[ti];
      if (!isCards(a.cards)) return err('bad-action');
      if (a.cards.length !== t.count) return err('wrong-count');
      const left = without(s.cards[seat], a.cards);
      if (!left) return err('not-in-hand');
      const back = sorted(a.cards);
      const cards = s.cards.map((c, i) => (i === seat ? left : i === t.from ? sorted([...c, ...back]) : c));
      const taxes = s.taxes.map((x, i) => (i === ti ? { ...x, back } : x));
      const done = taxes.every((x) => x.back !== null);
      return ok({ ...s, cards, taxes, phase: done ? 'play' : 'tax', turn: s.order[0] });
    }

    if (s.phase !== 'play' || s.turn !== seat) return err('not-now');

    if (a.type === 'pass') {
      if (!s.table) return err('must-lead');
      const passes = s.passes + 1;
      const trick = [...s.trick, { seat, cards: null }];
      const by = s.table.by;
      const needed = active(s).filter((p) => p !== by).length;
      if (passes >= needed) return ok({ ...s, passes, trick, phase: 'trickEnd' });
      return ok({ ...s, passes, trick, turn: nextActive(s, seat) });
    }

    if (a.type !== 'play') return err('bad-action');
    if (!isCards(a.cards)) return err('bad-action');
    const play = sorted(a.cards);
    const left = without(s.cards[seat], play);
    if (!left) return err('not-in-hand');
    const rank = setRank(play);
    if (rank === null) return err('mixed-ranks');
    if (s.table) {
      if (play.length !== s.table.count) return err('wrong-count');
      if (rank >= s.table.rank) return err('not-lower');
    }
    const cards = s.cards.map((c, i) => (i === seat ? left : c));
    let next: State = {
      ...s,
      cards,
      pile: [...s.pile, ...play],
      table: { by: seat, cards: play, rank, count: play.length },
      passes: 0,
      trick: [...s.trick, { seat, cards: play }],
      out: left.length === 0 ? [...s.out, seat] : s.out,
    };
    const still = active(next);
    if (still.length <= 1) {
      // The last player holding cards is the Greater Peon. Each player scores one point per player who went out after them.
      const out = [...next.out, ...still];
      const n = s.order.length;
      const scores = next.scores.map((sc, p) => sc + (n - 1 - out.indexOf(p)));
      return ok({ ...next, out, scores, phase: 'handEnd' });
    }
    next = { ...next, turn: nextActive(next, seat) };
    return ok(next);
  },

  autoStep: {
    delay: (s) => (s.phase === 'trickEnd' ? 1200 : s.phase === 'handEnd' ? 2000 : null),
    run(s, ctx) {
      if (s.phase === 'trickEnd') {
        const by = s.table!.by;
        const lead = s.cards[by].length > 0 ? by : nextActive(s, by);
        return { ...s, phase: 'play', table: null, trick: [], passes: 0, turn: lead };
      }
      const n = s.order.length;
      const last = { order: s.out, points: Array.from({ length: n }, (_, p) => n - 1 - s.out.indexOf(p)) };
      if (s.handNo >= s.hands) return { ...s, phase: 'done', last };
      return deal({ ...s, last }, s.out, s.handNo + 1, ctx.random);
    },
  },

  view(s, seat) {
    const involved = (t: Tax) => seat === t.from || seat === t.to;
    return {
      names: s.names,
      hand: s.cards[seat] ? [...s.cards[seat]] : [],
      counts: s.cards.map((c) => c.length),
      order: [...s.order],
      phase: s.phase,
      handNo: s.handNo,
      hands: s.hands,
      firstTax: s.firstTax,
      table: s.table,
      trick: s.trick,
      turn: s.turn,
      out: [...s.out],
      scores: [...s.scores],
      ready: [...s.ready],
      revolt: s.revolt,
      canRevolt: s.phase === 'court' && s.ready[seat] === false && count(s.cards[seat] ?? [], JESTER) === 2,
      taxes: s.taxes.map((t) => ({
        from: t.from,
        to: t.to,
        count: t.count,
        done: t.back !== null,
        gave: involved(t) ? t.gave : null,
        back: involved(t) ? t.back : null,
      })),
      last: s.last,
      draw: s.draw,
    };
  },

  bot(s, seat) {
    const hand = s.cards[seat];
    if (s.phase === 'court') {
      // Declare when it saves paying taxes (the bottom half of the table); the Greater Peon's declaration also turns the table over.
      const at = s.order.indexOf(seat);
      return { type: 'ready', revolution: count(hand, JESTER) === 2 && at >= Math.floor(s.order.length / 2) };
    }
    if (s.phase === 'tax') {
      const t = s.taxes.find((x) => x.to === seat && x.back === null)!;
      // Give back the worst plain cards, keeping Jesters.
      const plain = hand.filter((c) => c !== JESTER).sort((a, b) => b - a);
      const pickBack = [...plain, ...hand.filter((c) => c === JESTER)].slice(0, t.count);
      return { type: 'return', cards: pickBack };
    }
    const plays = legalPlays(hand, s.table);
    // Going out in one play always wins.
    const finisher = plays.find((p) => p.length === hand.length);
    if (finisher) return { type: 'play', cards: finisher };
    const jesters = (p: number[]) => count(p, JESTER);
    const rankOf = (p: number[]) => setRank(p)!;
    if (!s.table) {
      // Lead the worst rank, all of its copies, without Jesters.
      const plain = plays.filter((p) => jesters(p) === 0);
      if (plain.length === 0) return { type: 'play', cards: plays[0] };
      const worst = Math.max(...plain.map(rankOf));
      return { type: 'play', cards: Array<number>(count(hand, worst)).fill(worst) };
    }
    // Follow with the worst rank that fits, preferring not to split a group, and Jesters only near the end.
    const score = (p: number[]) => {
      const r = rankOf(p);
      const split = count(hand, r) > p.length - jesters(p) ? 1 : 0;
      return r - 20 * split - 40 * jesters(p);
    };
    const options = plays.filter((p) => jesters(p) === 0 || hand.length - p.length <= 3);
    if (options.length === 0) return { type: 'pass' };
    const best = options.reduce((a, b) => (score(b) > score(a) ? b : a));
    // Hold the very best cards back instead of spending them on a small trick early.
    if (rankOf(best) <= 2 && hand.length > 6 && s.table.rank > 6) return { type: 'pass' };
    return { type: 'play', cards: best };
  },

  legalActions(s, seat) {
    const hand = s.cards[seat] ?? [];
    if (s.phase === 'court') {
      if (s.ready[seat] !== false) return [];
      return count(hand, JESTER) === 2 ? [{ type: 'ready' }, { type: 'ready', revolution: true }] : [{ type: 'ready' }];
    }
    if (s.phase === 'tax') {
      const t = s.taxes.find((x) => x.to === seat && x.back === null);
      if (!t) return [];
      const kinds = [...new Set(hand)];
      if (t.count === 1) return kinds.map((c) => ({ type: 'return' as const, cards: [c] }));
      const pairs: Action[] = [];
      kinds.forEach((a, i) => kinds.slice(i).forEach((b) => (a !== b || count(hand, a) >= 2) && pairs.push({ type: 'return', cards: [a, b] })));
      return pairs;
    }
    if (s.phase !== 'play' || s.turn !== seat) return [];
    const plays: Action[] = legalPlays(hand, s.table).map((cards) => ({ type: 'play', cards }));
    return s.table ? [...plays, { type: 'pass' }] : plays;
  },

  result(s): GameResult | null {
    if (s.phase !== 'done') return null;
    const finish = s.last?.order ?? s.order;
    const seats = s.order.map((_, p) => p).sort((a, b) => s.scores[b] - s.scores[a] || finish.indexOf(a) - finish.indexOf(b));
    const standings: Standing[] = seats.map((seat, i) => ({ seat, rank: i + 1, score: s.scores[seat] }));
    return { standings, scoreLabel: 'score.points' };
  },

  check(s) {
    const n = s.order.length;
    if ([...s.order].sort((a, b) => a - b).some((p, i) => p !== i)) return 'order is not a permutation of the seats';
    const all = sorted([...s.cards.flat(), ...s.pile]);
    if (all.length !== 80 || all.some((c, i) => c !== DECK[i])) return 'the 80 cards are not all accounted for';
    if (s.cards.some((c) => c.some((x, k) => k > 0 && x < c[k - 1]))) return 'a hand is not sorted';
    if (new Set(s.out).size !== s.out.length) return 'a seat went out twice';
    const played = s.phase === 'handEnd' || s.phase === 'done' ? s.handNo : s.handNo - 1;
    if (s.scores.reduce((a, b) => a + b, 0) !== (played * n * (n - 1)) / 2) return 'scores do not add up to the hands played';
    if (s.phase === 'play' || s.phase === 'trickEnd') {
      if (s.out.some((p) => s.cards[p].length > 0)) return 'a seat that went out still holds cards';
      if (s.order.some((p) => s.cards[p].length === 0 && !s.out.includes(p))) return 'a seat with no cards is not out';
      if (active(s).length < 2) return 'the hand should have ended';
      if (s.phase === 'play' && s.cards[s.turn].length === 0) return 'the turn is with a seat that has no cards';
      if (s.table && s.table.count !== s.table.cards.length) return 'the table set count is wrong';
      if (s.table && setRank(s.table.cards) !== s.table.rank) return 'the table set rank is wrong';
      if (!s.table && s.passes !== 0) return 'passes counted on an empty table';
    }
    if (s.phase === 'handEnd' && s.out.length !== n) return 'the finishing order is incomplete';
    if (s.phase === 'tax' && s.taxes.length !== 2) return 'taxes should be two exchanges';
    if (s.phase === 'play' && s.pile.length === 0 && s.taxes.some((t) => t.back === null)) return 'play started before taxes were settled';
    return null;
  },
};

export default engine;
