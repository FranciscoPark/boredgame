/**
 * The rulebook's screenshots (see src/core/scene.ts), following its example: five players,
 * 22 is on offer with 3 chips on it, and Theo (the viewer, seat 4) already holds 23 and 24.
 */
import { type Scene, type SceneBuild, act, setupGame } from '../../core/scene.ts';
import { type State, startChips } from './engine.ts';

const THEO = 4;

/** Mid-game: the cards everyone took so far, 22 on offer, Mina, Jun and Sora each paid a chip on it. */
function example(b: SceneBuild): State {
  const s = setupGame<State>(b);
  const cards = [[6, 7, 30], [12, 33], [17, 18, 19], [15, 35], [23, 24]];
  const card = 22;
  const removed = [3, 5, 11, 14, 21, 26, 29, 32, 34];
  // The next card is 9, as in the example.
  const deck = [9, 4, 25, 8, 10, 13, 16, 20, 27, 28, 31];
  // Mina, Jun and Sora each paid one chip onto the 22: 3 chips on it.
  const chips = [11, 10, 10, 10, 11];
  const pot = startChips(5) * 5 - chips.reduce((a, c) => a + c, 0);
  return { ...s, cards, card, removed, deck, chips, pot, turn: THEO, phase: 'play', passes: 3, last: { seat: 3, kind: 'pass', card, pot } };
}

export const scenes: Scene<State>[] = [
  {
    // Your turn: pay a chip onto the card, or take it with the chips. The line above says what taking does to your total.
    id: 'decide',
    players: 5,
    me: THEO,
    build: example,
    clip: '.felt',
  },
  {
    // You took it: 22 joins 23 and 24 in one run, the chips come to you, and the next card is yours to decide on too.
    id: 'take',
    players: 5,
    me: THEO,
    build: (b) => {
      const s = act(b, example(b), THEO, { type: 'take' });
      return b.engine.autoStep!.run(s, b.ctx);
    },
    // The table, then Theo's cards further down.
    parts: ['.felt', `[data-testid="nt-player-${THEO}"]`],
  },
  {
    // No chips left: No thanks is locked, you must take.
    id: 'no-chips',
    players: 5,
    me: THEO,
    build: (b) => {
      const s = example(b);
      const chips = [...s.chips];
      const pot = s.pot + chips[THEO];
      chips[THEO] = 0;
      return { ...s, chips, pot, last: { ...s.last!, pot } };
    },
    clip: '.felt',
  },
  {
    // A card that went round a long time: past 12 chips the pile is one stack with its count on top.
    id: 'pile',
    players: 5,
    me: THEO,
    build: (b) => {
      const s = example(b);
      // The 31 is on offer instead (the 22 goes back into the deck), with 14 chips on it.
      const deck = s.deck.filter((c) => c !== 31).concat(22);
      const chips = [8, 8, 7, 7, 11];
      const pot = startChips(5) * 5 - chips.reduce((a, c) => a + c, 0);
      return { ...s, card: 31, deck, chips, pot, passes: 14, last: { seat: 3, kind: 'pass', card: 31, pot } };
    },
    clip: '.felt',
  },
  {
    // The example's end: Theo holds −9, −22, −23, −24 and −31 with 8 chips: −62 + 8 = −54.
    id: 'game-end',
    players: 5,
    me: THEO,
    build: (b) => {
      const s = example(b);
      // The rest of the deck went round: Theo took 9 and, last, 31.
      const cards = [[6, 7, 8, 30], [4, 12, 13, 33], [16, 17, 18, 19, 20], [10, 15, 25, 27, 28, 35], [9, 22, 23, 24, 31]];
      const chips = [12, 11, 12, 12, 8];
      return { ...s, cards, chips, pot: 0, card: null, deck: [], phase: 'done', turn: THEO, passes: 0, last: { seat: THEO, kind: 'take', card: 31, pot: 2 } };
    },
    // The table with the put-away cards, then Theo's total.
    parts: ['.felt', `[data-testid="nt-player-${THEO}"]`],
  },
];
