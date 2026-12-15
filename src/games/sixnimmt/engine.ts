/**
 * 6 nimmt! (Wolfgang Kramer): 104 numbered cards, each worth 1 to 7 bullheads.
 *
 * Rules (checked against the Amigo rulebook and the BoardGameGeek summary):
 *  - Each round, everyone gets 10 cards and four cards start four rows.
 *  - Every turn all players choose a card face down at the same time; the
 *    cards are revealed together and placed one at a time, lowest first.
 *  - A card goes to the row whose last card is the highest one still below it.
 *    If it would be that row's sixth card, its player takes the five cards and
 *    the played card starts the row again.
 *  - A card lower than every row's last card: its player chooses any row,
 *    takes it, and the card starts that row.
 *  - After 10 turns the round ends. When anyone has reached the target (66 by
 *    default) at the end of a round the game ends; the fewest bullheads wins.
 *
 * Host options: the target (33, 66 or 100) and the "tactical deck" variant
 * from the rulebook (only cards 1 to 10 × players + 4, so every card is in play).
 */
import { type GameEngine, type GameResult, err, ok, rankByScore } from '../../core/engine.ts';
import { type Random, shuffle } from '../../core/random.ts';

export interface Options {
  target: number;
  tactical: boolean;
}
export const TARGET_OPTIONS = [33, 66, 100];
export const ROWS = 4;
export const ROW_MAX = 5;
export const HAND_SIZE = 10;

/** Bullheads on a card: 55 has 7, other doubles (11, 22…) 5, tens 3, other fives 2, the rest 1. */
export function bullheads(card: number): number {
  if (card === 55) return 7;
  if (card % 11 === 0) return 5;
  if (card % 10 === 0) return 3;
  if (card % 5 === 0) return 2;
  return 1;
}
export const sumBulls = (cards: number[]) => cards.reduce((a, c) => a + bullheads(c), 0);

/** Cards in play: 104, or 10 × players + 4 with the tactical deck. */
export const deckSize = (players: number, tactical: boolean) => (tactical ? Math.min(104, players * HAND_SIZE + ROWS) : 104);

/** One card put on the table: where it went and what it took. */
export interface Placement {
  seat: number;
  card: number;
  row: number;
  /** The cards its player took (a full row, or the chosen row), or null. */
  took: number[] | null;
  /** True when the card was lower than every row and its player chose the row. */
  chose: boolean;
}

export interface State {
  names: string[];
  target: number;
  tactical: boolean;
  deckSize: number;
  round: number;
  /** Turn in the round, 0..9. */
  turn: number;
  phase: 'pick' | 'reveal' | 'place' | 'choose' | 'roundEnd' | 'done';
  hands: number[][];
  rows: number[][];
  /** The cards not dealt this round (secret, unused). */
  rest: number[];
  /** Each seat's face-down choice this turn (the card stays in the hand until the reveal). */
  picks: (number | null)[];
  /** The revealed cards still to place, lowest first. */
  queue: { seat: number; card: number }[];
  /** Total bullheads, all rounds. */
  scores: number[];
  /** Bullheads taken this round. */
  roundPts: number[];
  /** The cards each seat took this round. */
  taken: number[][];
  /** Placements of the current turn so far (public). */
  placed: Placement[];
  /** Round end: who pressed "next round". */
  ready: boolean[];
}

export type Action = { type: 'play'; card: number } | { type: 'take'; row: number } | { type: 'next' };

export interface View {
  names: string[];
  target: number;
  tactical: boolean;
  deckSize: number;
  round: number;
  turn: number;
  phase: State['phase'];
  hand: number[];
  myPick: number | null;
  picked: boolean[];
  rows: number[][];
  queue: State['queue'];
  /** The seat that must choose a row now, or null. */
  chooser: number | null;
  scores: number[];
  roundPts: number[];
  takenCounts: number[];
  handCounts: number[];
  placed: Placement[];
  ready: boolean[];
}

/** The row a card goes to: the highest row end below it, or -1 when it is lower than every row. */
export function targetRow(rows: number[][], card: number): number {
  let best = -1;
  for (let r = 0; r < rows.length; r++) {
    const end = rows[r][rows[r].length - 1];
    if (end < card && (best < 0 || end > rows[best][rows[best].length - 1])) best = r;
  }
  return best;
}

function deal(s: Pick<State, 'names' | 'deckSize'>, random: Random) {
  const n = s.names.length;
  const deck = shuffle(
    random,
    Array.from({ length: s.deckSize }, (_, i) => i + 1),
  );
  const hands = Array.from({ length: n }, (_, i) => deck.slice(i * HAND_SIZE, (i + 1) * HAND_SIZE).sort((a, b) => a - b));
  const rows = deck.slice(n * HAND_SIZE, n * HAND_SIZE + ROWS).map((c) => [c]);
  const rest = deck.slice(n * HAND_SIZE + ROWS).sort((a, b) => a - b);
  return {
    hands,
    rows,
    rest,
    picks: Array<number | null>(n).fill(null),
    queue: [],
    roundPts: Array<number>(n).fill(0),
    taken: hands.map(() => [] as number[]),
    placed: [],
    ready: Array<boolean>(n).fill(false),
    turn: 0,
    phase: 'pick' as const,
  };
}

/** Put `card` of `seat` on the table (row = the chosen row when it was lower than every row). */
function place(s: State, row: number, chose: boolean): State {
  const { seat, card } = s.queue[0];
  let took: number[] | null = null;
  const rows = s.rows.map((r) => [...r]);
  if (chose || rows[row].length >= ROW_MAX) {
    took = rows[row];
    rows[row] = [card];
  } else rows[row].push(card);
  const pts = took ? sumBulls(took) : 0;
  const next: State = {
    ...s,
    rows,
    queue: s.queue.slice(1),
    scores: s.scores.map((v, i) => (i === seat ? v + pts : v)),
    roundPts: s.roundPts.map((v, i) => (i === seat ? v + pts : v)),
    taken: took ? s.taken.map((t, i) => (i === seat ? [...t, ...took!] : t)) : s.taken,
    placed: [...s.placed, { seat, card, row, took, chose }],
    phase: 'place',
  };
  if (next.queue.length) return next;
  // The turn is over.
  if (next.hands.every((h) => h.length === 0)) {
    return { ...next, phase: next.scores.some((v) => v >= next.target) ? 'done' : 'roundEnd' };
  }
  return { ...next, phase: 'pick', turn: next.turn + 1 };
}

/** A sensible card for the computer: avoid a sixth card and a forced take, prefer short rows and small gaps. */
function cardCost(s: State, card: number): number {
  const n = s.names.length;
  const r = targetRow(s.rows, card);
  if (r < 0) return Math.min(...s.rows.map(sumBulls)) + 0.5;
  const row = s.rows[r];
  if (row.length >= ROW_MAX) return sumBulls(row) + 1;
  const gap = card - row[row.length - 1];
  const crowd = Math.min(1, (gap - 1) / (2 * n));
  return ((row.length + 1) / (ROW_MAX + 1)) ** 3 * crowd * (sumBulls(row) + bullheads(card)) * 2;
}

function bestRow(rows: number[][]): number {
  let best = 0;
  for (let r = 1; r < rows.length; r++) {
    const d = sumBulls(rows[r]) - sumBulls(rows[best]);
    if (d < 0 || (d === 0 && rows[r].length < rows[best].length)) best = r;
  }
  return best;
}

const engine: GameEngine<State, Action, View, Options> = {
  id: 'sixnimmt',
  minPlayers: 2,
  maxPlayers: 10,
  options: {
    defaults: { target: 66, tactical: false },
    sanitize: (raw, prev) => {
      const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Options>;
      return {
        target: typeof o.target === 'number' && TARGET_OPTIONS.includes(o.target) ? o.target : prev.target,
        tactical: typeof o.tactical === 'boolean' ? o.tactical : prev.tactical,
      };
    },
  },

  setup(players, options, ctx) {
    const n = players.length;
    const base = { names: players.map((p) => p.name), deckSize: deckSize(n, options.tactical) };
    return {
      ...base,
      target: options.target,
      tactical: options.tactical,
      round: 1,
      scores: Array(n).fill(0),
      ...deal(base, ctx.random),
    };
  },

  pending(s) {
    if (s.phase === 'pick') return s.picks.flatMap((p, i) => (p === null ? [i] : []));
    if (s.phase === 'choose') return [s.queue[0].seat];
    if (s.phase === 'roundEnd') return s.ready.flatMap((r, i) => (r ? [] : [i]));
    return [];
  },

  act(s, seat, action, ctx) {
    if (!engine.pending(s).includes(seat)) return err('not-now');
    const a = action as Partial<{ type: string; card: unknown; row: unknown }> | null;
    if (!a || typeof a !== 'object') return err('bad-action');
    if (s.phase === 'pick') {
      if (a.type !== 'play' || typeof a.card !== 'number') return err('bad-action');
      if (!s.hands[seat].includes(a.card)) return err('not-in-hand');
      const picks = s.picks.map((p, i) => (i === seat ? (a.card as number) : p));
      if (picks.some((p) => p === null)) return ok({ ...s, picks });
      // Everyone has chosen: the cards come out of the hands and are shown together.
      const queue = picks.map((card, i) => ({ seat: i, card: card as number })).sort((x, y) => x.card - y.card);
      return ok({
        ...s,
        picks: picks.map(() => null),
        hands: s.hands.map((h, i) => h.filter((c) => c !== picks[i])),
        queue,
        placed: [],
        phase: 'reveal',
      });
    }
    if (s.phase === 'choose') {
      if (a.type !== 'take') return err('bad-action');
      if (typeof a.row !== 'number' || !Number.isInteger(a.row) || a.row < 0 || a.row >= ROWS) return err('bad-row');
      return ok(place(s, a.row, true));
    }
    // Round end: everyone presses "next round"; the last one deals.
    if (a.type !== 'next') return err('bad-action');
    const ready = s.ready.map((r, i) => r || i === seat);
    if (!ready.every(Boolean)) return ok({ ...s, ready });
    return ok({ ...s, round: s.round + 1, ...deal(s, ctx.random) });
  },

  autoStep: {
    delay: (s) => (s.phase === 'reveal' ? 1400 : s.phase === 'place' ? 900 : null),
    run(s) {
      if (s.phase === 'reveal') return { ...s, phase: 'place' };
      const r = targetRow(s.rows, s.queue[0].card);
      // Lower than every row: its player must choose (the room waits for them).
      if (r < 0) return { ...s, phase: 'choose' };
      return place(s, r, false);
    },
  },

  view(s, seat) {
    const mine = seat >= 0 && seat < s.names.length;
    return {
      names: s.names,
      target: s.target,
      tactical: s.tactical,
      deckSize: s.deckSize,
      round: s.round,
      turn: s.turn,
      phase: s.phase,
      hand: mine ? [...s.hands[seat]] : [],
      myPick: mine ? s.picks[seat] : null,
      picked: s.picks.map((p) => p !== null),
      rows: s.rows.map((r) => [...r]),
      queue: s.queue.map((q) => ({ ...q })),
      chooser: s.phase === 'choose' ? s.queue[0].seat : null,
      scores: [...s.scores],
      roundPts: [...s.roundPts],
      takenCounts: s.taken.map((t) => t.length),
      handCounts: s.hands.map((h) => h.length),
      placed: s.placed.map((p) => ({ ...p, took: p.took ? [...p.took] : null })),
      ready: [...s.ready],
    };
  },

  bot(s, seat, ctx) {
    if (s.phase === 'choose') return { type: 'take', row: bestRow(s.rows) };
    if (s.phase === 'roundEnd') return { type: 'next' };
    // A little noise so computers do not all play alike.
    const scored = s.hands[seat].map((card) => ({ card, cost: cardCost(s, card) + ctx.random() * 0.3 }));
    scored.sort((a, b) => a.cost - b.cost);
    return { type: 'play', card: scored[0].card };
  },

  legalActions(s, seat) {
    if (!engine.pending(s).includes(seat)) return [];
    if (s.phase === 'pick') return s.hands[seat].map((card) => ({ type: 'play' as const, card }));
    if (s.phase === 'choose') return Array.from({ length: ROWS }, (_, row) => ({ type: 'take' as const, row }));
    return [{ type: 'next' as const }];
  },

  result: (s): GameResult | null => (s.phase === 'done' ? { standings: rankByScore(s.scores, true), scoreLabel: 'score.bullheads' } : null),

  check(s) {
    const n = s.names.length;
    const all = [...s.hands.flat(), ...s.rows.flat(), ...s.rest, ...s.taken.flat(), ...s.queue.map((q) => q.card)];
    if (all.length !== s.deckSize || new Set(all).size !== s.deckSize) return `cards are not conserved: ${all.length} of ${s.deckSize}`;
    if (all.some((c) => !Number.isInteger(c) || c < 1 || c > s.deckSize)) return 'a card outside the deck';
    if (s.rows.length !== ROWS || s.rows.some((r) => r.length < 1 || r.length > ROW_MAX)) return 'every row holds 1 to 5 cards';
    if (s.rows.some((r) => r.some((c, i) => i > 0 && c <= r[i - 1]))) return 'a row is not rising';
    if (s.taken.some((t, i) => sumBulls(t) !== s.roundPts[i])) return 'round bullheads do not match the cards taken';
    if (s.scores.some((v, i) => v < s.roundPts[i])) return 'a total is below the round score';
    const left = s.phase === 'pick' ? HAND_SIZE - s.turn : null;
    if (left !== null && s.hands.some((h) => h.length !== left)) return `every hand should hold ${left} cards`;
    if (new Set(s.hands.map((h) => h.length)).size > 1) return 'hands differ in size';
    if (s.picks.some((p, i) => p !== null && !s.hands[i].includes(p))) return 'a pick is not in its hand';
    if ((s.phase === 'reveal' || s.phase === 'place') && s.queue.length === 0) return 'nothing to place';
    if (s.phase === 'choose' && (s.queue.length === 0 || targetRow(s.rows, s.queue[0].card) >= 0)) return 'a choice without a low card';
    if (s.queue.some((q, i) => i > 0 && q.card < s.queue[i - 1].card)) return 'cards are not placed lowest first';
    const shown = s.placed.length + s.queue.length;
    if (shown !== 0 && shown !== n) return `this turn shows ${shown} cards for ${n} players`;
    if (s.phase !== 'pick' && s.phase !== 'roundEnd' && s.phase !== 'done' && shown !== n) return 'a revealed card went missing';
    if ((s.phase === 'done' || s.phase === 'roundEnd') && s.hands.some((h) => h.length)) return 'round ended with cards in hand';
    if (s.phase === 'done' && !s.scores.some((v) => v >= s.target)) return 'game ended before the target';
    if (s.phase === 'roundEnd' && s.scores.some((v) => v >= s.target)) return 'game should have ended';
    if (s.ready.length !== n || (s.phase !== 'roundEnd' && s.ready.some(Boolean))) return 'ready flags out of place';
    return null;
  },
};

export default engine;
