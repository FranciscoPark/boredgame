/**
 * High card: the developer sample that shows the whole game boundary in a few
 * lines. Hidden hands, a simultaneous pick, a timed reveal (autoStep), host
 * options and a ranked result. Not a game anyone needs to play.
 *
 * Rules: deal `tricks` cards to each player from 1..60. Every trick each
 * player picks a card face down; when all have picked the cards are shown
 * and the highest scores 1 point. Most points after the last trick wins;
 * equal points share the place.
 */
import { type GameEngine, type GameResult, err, ok, rankByScore } from '../../core/engine.ts';
import { pick, shuffle } from '../../core/random.ts';

export interface Options {
  tricks: number;
}
export const TRICK_OPTIONS = [3, 5, 7];

export interface State {
  names: string[];
  hands: number[][];
  /** Each seat's face-down pick this trick (secret until the reveal). */
  picks: (number | null)[];
  points: number[];
  trick: number;
  tricks: number;
  phase: 'pick' | 'reveal' | 'done';
  /** The last revealed trick, kept for everyone to see. */
  last: { cards: number[]; winner: number } | null;
}

export type Action = { type: 'pick'; card: number };

/** What one seat sees. No other hand, and no pick before the reveal. */
export interface View {
  names: string[];
  hand: number[];
  myPick: number | null;
  picked: boolean[];
  /** All picks, only while they are being shown. */
  shown: number[] | null;
  points: number[];
  trick: number;
  tricks: number;
  phase: State['phase'];
  last: State['last'];
  handCounts: number[];
}

const DECK = Array.from({ length: 60 }, (_, i) => i + 1);

const engine: GameEngine<State, Action, View, Options> = {
  id: 'highcard',
  minPlayers: 2,
  maxPlayers: 6,
  options: {
    defaults: { tricks: 5 },
    sanitize: (raw, prev) => {
      const t = (raw as Partial<Options> | null)?.tricks;
      return { tricks: typeof t === 'number' && TRICK_OPTIONS.includes(t) ? t : prev.tricks };
    },
  },

  setup(players, options, ctx) {
    const deck = shuffle(ctx.random, DECK);
    const n = players.length;
    return {
      names: players.map((p) => p.name),
      hands: players.map((_, i) => deck.slice(i * options.tricks, (i + 1) * options.tricks).sort((a, b) => a - b)),
      picks: Array(n).fill(null),
      points: Array(n).fill(0),
      trick: 0,
      tricks: options.tricks,
      phase: 'pick',
      last: null,
    };
  },

  pending: (s) => (s.phase === 'pick' ? s.picks.flatMap((p, i) => (p === null ? [i] : [])) : []),

  act(s, seat, action) {
    if (s.phase !== 'pick' || s.picks[seat] !== null) return err('not-now');
    const a = action as Partial<Action> | null;
    if (!a || a.type !== 'pick' || typeof a.card !== 'number') return err('bad-action');
    if (!s.hands[seat].includes(a.card)) return err('not-in-hand');
    const picks = s.picks.map((p, i) => (i === seat ? a.card! : p));
    return ok({ ...s, picks, phase: picks.every((p) => p !== null) ? 'reveal' : 'pick' });
  },

  autoStep: {
    // Everyone sees the cards for a moment before the trick is scored.
    delay: (s) => (s.phase === 'reveal' ? 1500 : null),
    run(s) {
      const cards = s.picks as number[];
      const winner = cards.indexOf(Math.max(...cards));
      const trick = s.trick + 1;
      return {
        ...s,
        hands: s.hands.map((h, i) => h.filter((c) => c !== cards[i])),
        picks: s.picks.map(() => null),
        points: s.points.map((p, i) => (i === winner ? p + 1 : p)),
        trick,
        phase: trick >= s.tricks ? 'done' : 'pick',
        last: { cards, winner },
      };
    },
  },

  view(s, seat) {
    return {
      names: s.names,
      hand: s.hands[seat] ? [...s.hands[seat]] : [],
      myPick: s.picks[seat] ?? null,
      picked: s.picks.map((p) => p !== null),
      shown: s.phase === 'reveal' ? [...(s.picks as number[])] : null,
      points: [...s.points],
      trick: s.trick,
      tricks: s.tricks,
      phase: s.phase,
      last: s.last,
      handCounts: s.hands.map((h) => h.length),
    };
  },

  bot: (s, seat, ctx) => ({ type: 'pick', card: pick(ctx.random, s.hands[seat]) }),

  legalActions: (s, seat) => (s.phase === 'pick' && s.picks[seat] === null ? s.hands[seat].map((card) => ({ type: 'pick' as const, card })) : []),

  result: (s): GameResult | null => (s.phase === 'done' ? { standings: rankByScore(s.points), scoreLabel: 'score.points' } : null),

  check(s) {
    const left = s.tricks - s.trick;
    if (s.hands.some((h) => h.length !== left)) return `every hand should hold ${left} cards`;
    if (s.points.reduce((a, b) => a + b, 0) !== s.trick) return 'points should add up to the tricks played';
    if (new Set(s.hands.flat()).size !== s.hands.flat().length) return 'a card is in two hands';
    return null;
  },
};

export default engine;
