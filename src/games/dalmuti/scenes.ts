/**
 * The rulebook's screenshots (see src/core/scene.ts), following its example: five players in rank order Mina, Jun,
 * Sora, Theo, Hana. Mina leads two 11s, Jun plays two 10s, Sora passes, Theo plays a 6 with a Jester (two 6s),
 * and later Jun's two 3s win the trick.
 */
import { type Scene, type SceneBuild, act, playUntil, setupGame } from '../../core/scene.ts';
import { JESTER, type Options, type State } from './engine.ts';

const [MINA, JUN, SORA, THEO, HANA] = [0, 1, 2, 3, 4];
const CAST = [1, 2, 3, 4, 5];
const sorted = (c: number[]) => [...c].sort((a, b) => a - b);

/**
 * A fresh deal in the example's rank order, with the cards it needs swapped into place (hand sizes stay the same):
 * `want[seat]` = [rank, exactly how many] pairs.
 */
function dealt(b: SceneBuild<Options>, want: Record<number, [number, number][]>): State {
  const s = setupGame<State>(b);
  const cards = s.cards.map((c) => [...c]);
  const fixed = (seat: number, r: number) => want[seat]?.some(([x]) => x === r);
  for (const [seatKey, list] of Object.entries(want)) {
    const seat = Number(seatKey);
    for (const [r, k] of list) {
      // Too few: take one from a seat that does not care about that rank, give it a card nobody here cares about.
      while (cards[seat].filter((c) => c === r).length < k) {
        const from = cards.findIndex((c, i) => i !== seat && !fixed(i, r) && c.includes(r));
        const back = cards[seat].findIndex((c) => !want[seat].some(([x]) => x === c) && !fixed(from, c));
        cards[from].splice(cards[from].indexOf(r), 1, cards[seat][back]);
        cards[seat].splice(back, 1, r);
      }
      // Too many: swap the extra away for a card the other seat can spare.
      while (cards[seat].filter((c) => c === r).length > k) {
        const to = cards.findIndex((c, i) => i !== seat && !fixed(i, r) && c.some((x) => x !== r && !want[seat].some(([y]) => y === x) && !fixed(i, x)));
        const give = cards[to].findIndex((x) => x !== r && !want[seat].some(([y]) => y === x) && !fixed(to, x));
        cards[seat].splice(cards[seat].indexOf(r), 1, cards[to][give]);
        cards[to].splice(give, 1, r);
      }
    }
  }
  // The seating draw that gives this order (lowest card ranks highest).
  const draw = [[2], [4], [7], [9], [11]];
  return { ...s, order: [MINA, JUN, SORA, THEO, HANA], turn: MINA, draw, cards: cards.map(sorted) };
}
const EXAMPLE: Record<number, [number, number][]> = {
  [MINA]: [[11, 2]],
  [JUN]: [
    [10, 2],
    [3, 2],
  ],
  [THEO]: [
    [6, 1],
    [JESTER, 1],
  ],
};
/** Everyone has looked at their hand (no taxes: the first hand without them, a lobby option). */
const ready = (b: SceneBuild<Options>, s: State) => [MINA, JUN, SORA, THEO, HANA].reduce((t, seat) => act(b, t, seat, { type: 'ready' }), s);
function trick(b: SceneBuild<Options>): State {
  let s = ready(b, dealt(b, EXAMPLE));
  s = act(b, s, MINA, { type: 'play', cards: [11, 11] });
  s = act(b, s, JUN, { type: 'play', cards: [10, 10] });
  return act(b, s, SORA, { type: 'pass' });
}

export const scenes: Scene<State, Options>[] = [
  {
    // Before the taxes: you hold both Jesters, so you may call a revolution.
    id: 'revolution',
    players: 5,
    cast: CAST,
    // The Korean example spells Mina 미나.
    rename: { ko: { 민아: '미나' } },
    me: THEO,
    build: (b) => dealt(b, { [THEO]: [[JESTER, 2]] }),
  },
  {
    // Taxes: the Greater Peon's two best cards came to you, the Greater Dalmuti; choose two to give back.
    id: 'tax',
    players: 5,
    cast: CAST,
    // The Korean example spells Mina 미나.
    rename: { ko: { 민아: '미나' } },
    me: MINA,
    build: (b) => ready(b, dealt(b, { [MINA]: [[12, 3]], [THEO]: [[JESTER, 1]], [HANA]: [[JESTER, 1]] })),
    clicks: ['[data-testid="dal-card-12"]', '[data-testid="dal-card-12"]'],
  },
  {
    // Your turn on two 10s: one tap on your single 6 adds the Jester, and the pair of 6s is a legal play.
    id: 'follow',
    players: 5,
    cast: CAST,
    // The Korean example spells Mina 미나.
    rename: { ko: { 민아: '미나' } },
    me: THEO,
    options: { firstTax: false },
    build: trick,
    clicks: ['[data-testid="dal-card-6"]'],
  },
  {
    // Everyone else passed in a row after Jun's two 3s: the table is cleared and Jun leads again.
    id: 'trick-end',
    players: 5,
    cast: CAST,
    // The Korean example spells Mina 미나.
    rename: { ko: { 민아: '미나' } },
    me: JUN,
    options: { firstTax: false },
    build: (b) => {
      let s = act(b, trick(b), THEO, { type: 'play', cards: [6, JESTER] });
      s = act(b, act(b, s, HANA, { type: 'pass' }), MINA, { type: 'pass' });
      s = act(b, s, JUN, { type: 'play', cards: [3, 3] });
      for (const seat of [SORA, THEO, HANA, MINA]) s = act(b, s, seat, { type: 'pass' });
      return s;
    },
    clip: '.felt',
  },
  {
    // The hand is over: the order of going out is the next hand's ranks, and the points.
    id: 'hand-end',
    players: 5,
    cast: CAST,
    // The Korean example spells Mina 미나.
    rename: { ko: { 민아: '미나' } },
    build: (b) => playUntil<State>(b, setupGame(b), (s) => s.phase === 'handEnd'),
    clip: '.felt',
  },
];
