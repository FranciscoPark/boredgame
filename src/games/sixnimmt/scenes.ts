/**
 * The rulebook's screenshots (see src/core/scene.ts). The first four follow the
 * rulebook's example: rows ending 12, 27, 48 and 73; you play 8, Mina 29, Jun 50.
 */
import { type Scene, type SceneBuild, act, playUntil, setupGame } from '../../core/scene.ts';
import { type State, sumBulls } from './engine.ts';

const ROWS = [
  [10, 12],
  [19, 27],
  [30, 33, 41, 45, 48],
  [60, 73],
];
/** Turn 5 of round 1: six cards left in each hand, the rows above, nothing taken yet. */
function example(b: SceneBuild, phase: State['phase']): State {
  const s = setupGame<State>(b);
  const hands = [
    [8, 24, 39, 52, 81, 97],
    [17, 29, 44, 63, 70, 92],
    [50, 56, 66, 78, 85, 101],
  ];
  const used = new Set([...hands.flat(), ...ROWS.flat()]);
  // The turns already played went into the rows; the other cards sit out this round.
  const rest = Array.from({ length: 104 }, (_, i) => i + 1).filter((c) => !used.has(c));
  return { ...s, phase, turn: 4, hands, rows: ROWS.map((r) => [...r]), rest, scores: [3, 0, 5], roundPts: [0, 0, 0], taken: [[], [], []] };
}
/** The three cards of the example, face up, lowest first. */
const QUEUE = [
  { seat: 0, card: 8 },
  { seat: 1, card: 29 },
  { seat: 2, card: 50 },
];
const played = (s: State): State => ({ ...s, hands: s.hands.map((h, i) => h.filter((c) => c !== QUEUE[i].card)), queue: QUEUE.map((q) => ({ ...q })) });

export const scenes: Scene<State>[] = [
  {
    // You pick a card face down: it is selected and the button names it.
    id: 'pick',
    players: 3,
    build: (b) => ({
      ...example(b, 'pick'),
      picks: [null, 29, null],
      // Last turn's cards, still marked on the rows.
      placed: [
        { seat: 0, card: 12, row: 0, took: null, chose: false },
        { seat: 1, card: 27, row: 1, took: null, chose: false },
        { seat: 2, card: 48, row: 2, took: null, chose: false },
      ],
    }),
    clicks: ['[data-testid="sn-card-8"]'],
    clip: '.sn-mine',
  },
  {
    // The cards are shown together, lowest first; 8 is lower than every row, so you choose the row to take.
    id: 'choose',
    players: 3,
    build: (b) => ({ ...played(example(b, 'choose')), placed: [] }),
    clip: '.felt',
  },
  {
    // 50 is the sixth card of the 48 row: Jun takes the five cards.
    id: 'sixth',
    players: 3,
    build: (b) => {
      const s = played(example(b, 'pick'));
      const rows = [[8], [19, 27, 29], [50], [60, 73]];
      const took0 = [10, 12];
      const took2 = [30, 33, 41, 45, 48];
      return {
        ...s,
        turn: 5,
        rows,
        queue: [],
        placed: [
          { seat: 0, card: 8, row: 0, took: took0, chose: true },
          { seat: 1, card: 29, row: 1, took: null, chose: false },
          { seat: 2, card: 50, row: 2, took: took2, chose: false },
        ],
        taken: [took0, [], took2],
        roundPts: [sumBulls(took0), 0, sumBulls(took2)],
        scores: [3 + sumBulls(took0), 0, 5 + sumBulls(took2)],
      };
    },
    clip: '.felt',
  },
  {
    // The round is over: the table of bullheads, and Next round.
    id: 'round-end',
    players: 4,
    build: (b) => {
      const s = playUntil<State>(b, setupGame(b), (s) => s.phase === 'roundEnd');
      return act(b, act(b, s, 1, { type: 'next' }), 2, { type: 'next' });
    },
    clip: '[data-testid="sn-summary"]',
  },
];

