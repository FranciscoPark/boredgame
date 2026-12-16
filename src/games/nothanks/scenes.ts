/**
 * The rulebook's screenshots (see src/core/scene.ts), following its example: five players,
 * 22 is on offer with 3 chips on it, and Theo (the viewer, seat 4) already holds 23 and 24.
 */
import { type Scene, type SceneBuild, act, playUntil, setupGame } from '../../core/scene.ts';
import { type State, startChips } from './engine.ts';

const THEO = 4;

/** Mid-game: the cards everyone took so far, 22 on offer, Mina, Jun and Sora each paid a chip on it. */
function example(b: SceneBuild): State {
  const s = setupGame<State>(b);
  const cards = [[6, 7, 30], [12, 33], [17, 18, 19], [15, 35], [23, 24]];
  const card = 22;
  const removed = [3, 5, 11, 14, 21, 26, 29, 31, 34];
  // The next card is 9, as in the example.
  const deck = [9, 4, 25, 8, 10, 13, 16, 20, 27, 28, 32];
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
    // The end: the put-away cards are shown, every total is cards (the lowest of each run) minus chips.
    id: 'game-end',
    players: 4,
    build: (b) => playUntil<State>(b, setupGame(b), (s) => s.phase === 'done'),
    // The table with the put-away cards, then your own total.
    parts: ['.felt', '[data-testid="nt-player-0"]'],
  },
];
