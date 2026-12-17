/**
 * Skull: a bluffing game of hidden discs. Every player owns three flowers
 * (roses) and one skull. Each round everyone hides discs face down on their
 * mat, then players bid how many discs they can turn over without finding a
 * skull. The highest bidder (the challenger) turns over their own discs
 * first, then picks discs from the top of other mats. Reaching the number
 * with flowers only scores a successful challenge; finding a skull costs the
 * challenger a disc for good. Two successful challenges win, or be the last
 * player with discs.
 *
 * Rules as in the published game (3 to 6 players):
 *  - Opening: every player still in the game places one disc at the same
 *    time. Then, from the round's first player in seat order, each player
 *    either adds one disc from their hand or opens the bidding. A player
 *    with no disc left in hand must bid.
 *  - Bidding: a bid is a number from 1 to the discs on all mats. In seat
 *    order each player who has not passed raises or passes; a pass is for
 *    the rest of the round. Bidding ends when everyone else has passed or a
 *    bid equals every disc on the table.
 *  - Flipping: the challenger turns over their own whole pile from the top
 *    first (stopping as soon as the bid is reached), then picks the top disc
 *    of any other mat, one at a time. A skull ends it at once.
 *  - Failure: hitting someone else's skull, the challenger loses one disc
 *    taken at random; hitting their own skull, the challenger chooses which
 *    disc to lose. Nobody else learns which disc it was. A player with no
 *    discs is out.
 *  - Next round: the challenger starts it. If the challenger was knocked
 *    out, the skull's owner starts; if they knocked themselves out with
 *    their own skull, they choose who starts.
 *  - End: a second successful challenge (host option: 1 to 3) wins; so does
 *    being the last player with discs.
 */
import { type GameEngine, type GameResult, type Standing, err, ok } from '../../core/engine.ts';
import { pick, randomInt } from '../../core/random.ts';

export type Disc = 'rose' | 'skull';

export interface Options {
  /** Successful challenges needed to win (2 in the published game). */
  wins: number;
}
export const WIN_OPTIONS = [1, 2, 3];

export type Phase =
  /** Everyone places their first disc at the same time. */
  | 'open'
  /** In turn: add a disc or open the bidding. */
  | 'place'
  /** In turn: raise or pass. */
  | 'bid'
  /** The challenger turns discs over (their own automatically, then by choice). */
  | 'flip'
  /** A pause on the flowers: the challenge succeeded. */
  | 'success'
  /** A pause on someone else's skull before the random loss. */
  | 'fail'
  /** The challenger found their own skull and chooses which disc to lose. */
  | 'lose'
  /** The challenger knocked themselves out with their own skull and chooses who starts. */
  | 'choose-start'
  | 'done';

export interface LastRound {
  challenger: number;
  bid: number;
  success: boolean;
  /** Whose skull was found (-1 on a success). */
  skullOwner: number;
  eliminated: boolean;
  /** The discs that were turned over, in order. */
  shown: { seat: number; disc: Disc }[];
}

export interface State {
  names: string[];
  wins: number;
  /** Flowers each seat still owns (on the mat and in hand). */
  roses: number[];
  /** Whether each seat still owns its skull. */
  skull: boolean[];
  /** Discs on each mat, bottom first: secret except for the flipped top ones. */
  stacks: Disc[][];
  points: number[];
  round: number;
  /** Who started this round's turn order. */
  starter: number;
  /** Whose turn it is (place, bid, flip, lose, choose-start). */
  turn: number;
  phase: Phase;
  /** Highest bid and its bidder (0 / -1 before the first bid). */
  bid: number;
  bidder: number;
  passed: boolean[];
  /** Each seat's latest bid this round (null: none yet). Public. */
  bids: (number | null)[];
  /** Discs turned over from the top of each mat this round. */
  flipped: number[];
  /** The turned-over discs in the order they were turned. Public. */
  shown: { seat: number; disc: Disc }[];
  /** Seats in the order they were knocked out. */
  out: number[];
  winner: number;
  last: LastRound | null;
  /** The disc the last losing challenger gave up: only that player may see it. */
  lostDisc: Disc | null;
}

export type Action =
  | { type: 'place'; disc: Disc }
  | { type: 'bid'; n: number }
  | { type: 'pass' }
  | { type: 'flip'; seat: number }
  | { type: 'discard'; disc: Disc }
  | { type: 'start'; seat: number };

export interface View {
  names: string[];
  wins: number;
  points: number[];
  round: number;
  phase: Phase;
  starter: number;
  turn: number;
  bid: number;
  bidder: number;
  passed: boolean[];
  bids: (number | null)[];
  /** Discs each seat still owns (how many, not which). */
  discs: number[];
  /** Discs on each mat (how many). */
  stackSizes: number[];
  flipped: number[];
  shown: State['shown'];
  /** Total discs on all mats: the highest possible bid. */
  total: number;
  out: number[];
  winner: number;
  last: LastRound | null;
  /** The viewer's own discs; null for a spectator. */
  mine: {
    roses: number;
    skull: boolean;
    /** Their own mat, bottom first. */
    stack: Disc[];
    handRoses: number;
    handSkull: boolean;
    /** The disc they lost last round, when they were the losing challenger. */
    lost: Disc | null;
  } | null;
}

const OWN_FLIP_MS = 800;
const PAUSE_MS = 2500;

export const owned = (s: State, i: number) => s.roses[i] + (s.skull[i] ? 1 : 0);
export const alive = (s: State, i: number) => owned(s, i) > 0;
const aliveSeats = (s: State) => s.names.flatMap((_, i) => (alive(s, i) ? [i] : []));
export const handOf = (s: State, i: number) => {
  const st = s.stacks[i];
  const r = st.filter((d) => d === 'rose').length;
  return { roses: s.roses[i] - r, skull: s.skull[i] && !st.includes('skull') };
};
export const totalOnMats = (s: State) => s.stacks.reduce((a, st) => a + st.length, 0);
const nextAlive = (s: State, from: number, skip: (i: number) => boolean = () => false) => {
  const n = s.names.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (alive(s, i) && !skip(i)) return i;
  }
  return from;
};
const flipsDone = (s: State) => s.shown.length;
const challengerOwnLeft = (s: State) => (s.phase === 'flip' ? s.stacks[s.bidder].length - s.flipped[s.bidder] : 0);

/** A fresh round: every disc back in hand, everyone places one. */
function newRound(s: State, starter: number): State {
  const n = s.names.length;
  return {
    ...s,
    stacks: s.names.map(() => []),
    round: s.round + 1,
    starter,
    turn: starter,
    phase: 'open',
    bid: 0,
    bidder: -1,
    passed: Array(n).fill(false),
    bids: Array(n).fill(null),
    flipped: Array(n).fill(0),
    shown: [],
  };
}

/** Bidding is over: the bidder starts turning discs over. */
const startFlip = (s: State): State => ({ ...s, phase: 'flip', turn: s.bidder });

/** After a flip: a skull ends it, reaching the bid is a success, else keep going. */
function afterFlip(s: State): State {
  const top = s.shown[s.shown.length - 1];
  if (top.disc === 'skull') {
    // Your own skull: you choose the disc you lose, straight away. Someone else's: a pause, then a random loss.
    return top.seat === s.bidder ? { ...s, phase: 'lose', turn: s.bidder } : { ...s, phase: 'fail' };
  }
  if (flipsDone(s) >= s.bid) return { ...s, phase: 'success' };
  return s;
}

function flipTop(s: State, seat: number): State {
  const st = s.stacks[seat];
  const idx = st.length - 1 - s.flipped[seat];
  const flipped = s.flipped.map((f, i) => (i === seat ? f + 1 : f));
  return afterFlip({ ...s, flipped, shown: [...s.shown, { seat, disc: st[idx] }] });
}

/** The challenger loses `disc`; then the next round, a forced choice of starter, or the end. */
function loseDisc(s: State, disc: Disc): State {
  const c = s.bidder;
  const skullOwner = s.shown[s.shown.length - 1].seat;
  const roses = s.roses.map((r, i) => (i === c && disc === 'rose' ? r - 1 : r));
  const skull = s.skull.map((k, i) => (i === c && disc === 'skull' ? false : k));
  let t: State = { ...s, roses, skull, lostDisc: disc };
  const eliminated = !alive(t, c);
  // The round is over: every disc goes back to its owner (the lost one is gone).
  t = {
    ...t,
    out: eliminated ? [...t.out, c] : t.out,
    stacks: t.stacks.map(() => []),
    flipped: t.flipped.map(() => 0),
    shown: [],
    last: { challenger: c, bid: s.bid, success: false, skullOwner, eliminated, shown: s.shown },
  };
  const left = aliveSeats(t);
  if (left.length === 1) return { ...t, phase: 'done', winner: left[0], turn: -1 };
  if (!eliminated) return newRound(t, c);
  if (skullOwner !== c) return newRound(t, skullOwner);
  return { ...t, phase: 'choose-start', turn: c };
}

const isDisc = (d: unknown): d is Disc => d === 'rose' || d === 'skull';

const engine: GameEngine<State, Action, View, Options> = {
  id: 'skull',
  minPlayers: 3,
  maxPlayers: 6,
  // Private 1-to-1 whispers would change a game of bluffing: a new room starts with them off (the host can switch them on).
  privateMessages: false,
  options: {
    defaults: { wins: 2 },
    sanitize: (raw, prev) => {
      const w = (raw as Partial<Options> | null)?.wins;
      return { wins: typeof w === 'number' && WIN_OPTIONS.includes(w) ? w : prev.wins };
    },
  },

  setup(players, options, ctx) {
    const n = players.length;
    const base: State = {
      names: players.map((p) => p.name),
      wins: options.wins,
      roses: Array(n).fill(3),
      skull: Array(n).fill(true),
      stacks: [],
      points: Array(n).fill(0),
      round: 0,
      starter: 0,
      turn: 0,
      phase: 'open',
      bid: 0,
      bidder: -1,
      passed: [],
      bids: [],
      flipped: [],
      shown: [],
      out: [],
      winner: -1,
      last: null,
      lostDisc: null,
    };
    return newRound(base, randomInt(ctx.random, n));
  },

  pending(s) {
    switch (s.phase) {
      case 'open':
        return aliveSeats(s).filter((i) => s.stacks[i].length === 0);
      case 'place':
      case 'bid':
      case 'lose':
      case 'choose-start':
        return [s.turn];
      case 'flip':
        return challengerOwnLeft(s) > 0 ? [] : [s.bidder];
      default:
        return [];
    }
  },

  act(s, seat, action) {
    if (!engine.pending(s).includes(seat)) return err('not-your-turn');
    const a = action as Partial<Record<string, unknown>> | null;
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') return err('bad-action');
    const hand = handOf(s, seat);
    switch (a.type) {
      case 'place': {
        if (s.phase !== 'open' && s.phase !== 'place') return err('not-now');
        if (!isDisc(a.disc)) return err('bad-action');
        if (a.disc === 'rose' ? hand.roses < 1 : !hand.skull) return err('not-in-hand');
        const stacks = s.stacks.map((st, i) => (i === seat ? [...st, a.disc as Disc] : st));
        if (s.phase === 'open') {
          const t = { ...s, stacks };
          return ok(aliveSeats(t).every((i) => t.stacks[i].length > 0) ? { ...t, phase: 'place' as const, turn: s.starter } : t);
        }
        return ok({ ...s, stacks, turn: nextAlive(s, seat) });
      }
      case 'bid': {
        if (s.phase !== 'place' && s.phase !== 'bid') return err('not-now');
        if (typeof a.n !== 'number' || !Number.isInteger(a.n)) return err('bad-action');
        const total = totalOnMats(s);
        if (a.n <= s.bid || a.n < 1) return err('bid-too-low');
        if (a.n > total) return err('bid-too-high');
        const passed = s.phase === 'place' ? s.passed.map(() => false) : s.passed;
        const bids = s.bids.map((b, i) => (i === seat ? (a.n as number) : b));
        const t: State = { ...s, phase: 'bid', bid: a.n, bidder: seat, passed, bids };
        if (a.n === total) return ok(startFlip(t));
        const next = nextAlive(t, seat, (i) => t.passed[i]);
        return ok(next === seat ? startFlip(t) : { ...t, turn: next });
      }
      case 'pass': {
        if (s.phase !== 'bid') return err('not-now');
        const passed = s.passed.map((p, i) => (i === seat ? true : p));
        const t: State = { ...s, passed };
        const next = nextAlive(t, seat, (i) => t.passed[i]);
        return ok(next === s.bidder ? startFlip(t) : { ...t, turn: next });
      }
      case 'flip': {
        if (s.phase !== 'flip') return err('not-now');
        const k = a.seat;
        if (typeof k !== 'number' || !Number.isInteger(k) || k < 0 || k >= s.names.length) return err('bad-action');
        if (k === seat) return err('own-first');
        if (s.flipped[k] >= s.stacks[k].length) return err('mat-empty');
        return ok(flipTop(s, k));
      }
      case 'discard': {
        if (s.phase !== 'lose') return err('not-now');
        if (!isDisc(a.disc)) return err('bad-action');
        if (a.disc === 'rose' ? s.roses[seat] < 1 : !s.skull[seat]) return err('not-in-hand');
        return ok(loseDisc(s, a.disc));
      }
      case 'start': {
        if (s.phase !== 'choose-start') return err('not-now');
        const k = a.seat;
        if (typeof k !== 'number' || !Number.isInteger(k) || k < 0 || k >= s.names.length) return err('bad-action');
        if (!alive(s, k)) return err('player-out');
        return ok(newRound(s, k));
      }
      default:
        return err('bad-action');
    }
  },

  autoStep: {
    delay(s) {
      if (s.phase === 'flip' && challengerOwnLeft(s) > 0) return OWN_FLIP_MS;
      if (s.phase === 'success' || s.phase === 'fail') return PAUSE_MS;
      return null;
    },
    run(s, ctx) {
      if (s.phase === 'flip') return flipTop(s, s.bidder);
      if (s.phase === 'success') {
        const c = s.bidder;
        const points = s.points.map((p, i) => (i === c ? p + 1 : p));
        const t: State = { ...s, points, lostDisc: null, last: { challenger: c, bid: s.bid, success: true, skullOwner: -1, eliminated: false, shown: s.shown } };
        if (points[c] >= s.wins) return { ...t, phase: 'done', winner: c, turn: -1 };
        return newRound(t, c);
      }
      if (s.phase === 'fail') {
        // The skull's owner draws one of the challenger's discs blind.
        const c = s.bidder;
        const pool: Disc[] = [...Array(s.roses[c]).fill('rose'), ...(s.skull[c] ? ['skull' as const] : [])];
        return loseDisc(s, pick(ctx.random, pool));
      }
      return s;
    },
  },

  view(s, seat) {
    const own = seat >= 0 && seat < s.names.length;
    const hand = own ? handOf(s, seat) : null;
    const loser = s.last && !s.last.success ? s.last.challenger : -1;
    return {
      names: s.names,
      wins: s.wins,
      points: [...s.points],
      round: s.round,
      phase: s.phase,
      starter: s.starter,
      turn: s.turn,
      bid: s.bid,
      bidder: s.bidder,
      passed: [...s.passed],
      bids: [...s.bids],
      discs: s.names.map((_, i) => owned(s, i)),
      stackSizes: s.stacks.map((st) => st.length),
      flipped: [...s.flipped],
      shown: s.shown.map((x) => ({ ...x })),
      total: totalOnMats(s),
      out: [...s.out],
      winner: s.winner,
      last: s.last,
      mine:
        own && hand
          ? {
              roses: s.roses[seat],
              skull: s.skull[seat],
              stack: [...s.stacks[seat]],
              handRoses: hand.roses,
              handSkull: hand.skull,
              lost: seat === loser ? s.lostDisc : null,
            }
          : null,
    };
  },

  bot(s, seat, ctx) {
    const r = ctx.random;
    const hand = handOf(s, seat);
    const mine = s.stacks[seat];
    const total = totalOnMats(s);
    const safe = mine.includes('skull') ? 0 : mine.length;
    // A guess at how many discs it could turn over: its own flowers plus a cautious share of the rest.
    const estimate = safe === 0 ? 0 : safe + Math.floor((total - safe) * 0.25 + r() * 0.9);
    const placeDisc = (): Disc => {
      if (hand.skull && !mine.includes('skull') && (hand.roses === 0 || r() < 0.4)) return 'skull';
      return hand.roses > 0 ? 'rose' : 'skull';
    };
    switch (s.phase) {
      case 'open':
        return { type: 'place', disc: placeDisc() };
      case 'place': {
        const canPlace = hand.roses > 0 || hand.skull;
        const crowded = total >= aliveSeats(s).length * 2;
        if (canPlace && (!crowded || safe === 0 || r() < 0.4)) return { type: 'place', disc: placeDisc() };
        return { type: 'bid', n: Math.max(1, Math.min(total, estimate)) };
      }
      case 'bid':
        if (s.bid + 1 <= Math.min(total, estimate)) return { type: 'bid', n: s.bid + 1 };
        // Now and then a bluff with a skull at home, to push the others higher.
        if (safe === 0 && s.bid + 1 < total && s.bid <= 2 && r() < 0.15) return { type: 'bid', n: s.bid + 1 };
        return { type: 'pass' };
      case 'flip': {
        const open = s.names.flatMap((_, i) => (i !== seat && s.flipped[i] < s.stacks[i].length ? [i] : []));
        // Players who bid probably hid flowers; then the shortest piles.
        const bidders = open.filter((i) => s.bids[i] !== null);
        const pool = bidders.length ? bidders : open;
        const least = Math.min(...pool.map((i) => s.stacks[i].length - s.flipped[i]));
        return { type: 'flip', seat: pick(r, pool.filter((i) => s.stacks[i].length - s.flipped[i] === least)) };
      }
      case 'lose':
        // Keep the skull while there are flowers to spare: it is the only way to catch a bidder.
        return { type: 'discard', disc: s.roses[seat] >= 2 || !s.skull[seat] ? 'rose' : 'skull' };
      case 'choose-start':
        return { type: 'start', seat: pick(r, aliveSeats(s)) };
      default:
        return { type: 'pass' };
    }
  },

  legalActions(s, seat) {
    if (!engine.pending(s).includes(seat)) return [];
    const hand = handOf(s, seat);
    const total = totalOnMats(s);
    const places: Action[] = [...(hand.roses > 0 ? [{ type: 'place' as const, disc: 'rose' as const }] : []), ...(hand.skull ? [{ type: 'place' as const, disc: 'skull' as const }] : [])];
    const bids: Action[] = Array.from({ length: Math.max(0, total - s.bid) }, (_, i) => ({ type: 'bid' as const, n: s.bid + 1 + i }));
    switch (s.phase) {
      case 'open':
        return places;
      case 'place':
        return [...places, ...bids];
      case 'bid':
        return [...bids, { type: 'pass' }];
      case 'flip':
        return s.names.flatMap((_, i) => (i !== seat && s.flipped[i] < s.stacks[i].length ? [{ type: 'flip' as const, seat: i }] : []));
      case 'lose':
        return [...(s.roses[seat] > 0 ? [{ type: 'discard' as const, disc: 'rose' as const }] : []), ...(s.skull[seat] ? [{ type: 'discard' as const, disc: 'skull' as const }] : [])];
      case 'choose-start':
        return aliveSeats(s).map((i) => ({ type: 'start' as const, seat: i }));
      default:
        return [];
    }
  },

  result(s): GameResult | null {
    if (s.phase !== 'done') return null;
    // The winner first; then players still in (more challenges won, then more discs); then the knocked out, last out best.
    const key = (i: number) => (i === s.winner ? 1e6 : 0) + (alive(s, i) ? 1e4 + s.points[i] * 10 + owned(s, i) : 1 + s.out.indexOf(i));
    const order = s.names.map((_, i) => i).sort((a, b) => key(b) - key(a) || a - b);
    const standings: Standing[] = order.map((seat) => ({
      seat,
      score: s.points[seat],
      rank: 1 + order.filter((o) => key(o) > key(seat)).length,
      note: seat === s.winner ? (alive(s, seat) && aliveSeats(s).length === 1 && s.points[seat] < s.wins ? 'last-standing' : 'won-challenges') : alive(s, seat) ? undefined : 'knocked-out',
    }));
    return { standings, scoreLabel: 'score.challenges' };
  },

  check(s) {
    const n = s.names.length;
    for (let i = 0; i < n; i++) {
      if (s.roses[i] < 0 || s.roses[i] > 3) return `seat ${i} owns ${s.roses[i]} flowers`;
      const st = s.stacks[i];
      const r = st.filter((d) => d === 'rose').length;
      const k = st.filter((d) => d === 'skull').length;
      if (r > s.roses[i] || k > (s.skull[i] ? 1 : 0)) return `seat ${i} has discs on the mat it does not own`;
      if (s.flipped[i] > st.length) return `seat ${i} has more flipped than placed`;
      if (!alive(s, i) && st.length) return `knocked-out seat ${i} has discs on the mat`;
      if (alive(s, i) === s.out.includes(i)) return `seat ${i} alive/out mismatch`;
      if (s.points[i] > s.wins || (s.points[i] === s.wins && s.winner !== i)) return `seat ${i} has ${s.points[i]} points`;
    }
    if (s.shown.length !== s.flipped.reduce((a, b) => a + b, 0)) return 'shown discs do not match the flip counts';
    const lost = s.names.reduce((a, _, i) => a + 4 - owned(s, i), 0);
    if (lost > s.round) return 'more discs lost than rounds played';
    if (['place', 'bid', 'flip'].includes(s.phase) && aliveSeats(s).some((i) => s.stacks[i].length === 0)) return 'a player in the round has an empty mat';
    if (['bid', 'flip', 'success', 'fail', 'lose'].includes(s.phase) && (s.bid < 1 || s.bid > totalOnMats(s) || !alive(s, s.bidder))) return `bad bid ${s.bid} by ${s.bidder}`;
    if (s.phase === 'bid' && (s.passed[s.bidder] || s.passed[s.turn] || !alive(s, s.turn))) return 'the bidder or the player to bid has passed';
    if (s.phase === 'flip' && s.shown.length >= s.bid) return 'flipping past the bid';
    if (s.phase === 'flip' && s.shown.some((x) => x.disc === 'skull')) return 'flipping after a skull';
    if (s.phase === 'flip' && s.shown.some((x) => x.seat !== s.bidder) && s.flipped[s.bidder] < s.stacks[s.bidder].length) return 'flipped another mat before the own one';
    if (s.phase === 'done' && (s.winner < 0 || !alive(s, s.winner))) return 'finished without a living winner';
    if (s.phase !== 'done' && aliveSeats(s).length < 2) return 'one player left but the game goes on';
    return null;
  },
};

export default engine;
