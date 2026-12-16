/**
 * The rulebook's screenshots (see src/core/scene.ts), played out like its example: five players, seat 0 adds a
 * second disc (a skull), seat 1 opens at 2, seat 3 raises to 3 and becomes the challenger.
 */
import { type Scene, type SceneBuild, act, setupGame } from '../../core/scene.ts';
import type { Disc, State } from './engine.ts';

/** Everyone's first disc (seat 0 starts the round). */
function opened(b: SceneBuild, first: Disc[] = ['rose', 'rose', 'rose', 'rose', 'skull']): State {
  let s: State = { ...setupGame<State>(b), starter: 0, turn: 0 };
  first.forEach((disc, seat) => (s = act(b, s, seat, { type: 'place', disc })));
  return s;
}
/** Seat 0 adds its skull, seat 1 opens the bidding at 2, seat 2 passes: seat 3 to raise or pass. */
function bidding(b: SceneBuild, first?: Disc[]): State {
  let s = act(b, opened(b, first), 0, { type: 'place', disc: 'skull' });
  s = act(b, s, 1, { type: 'bid', n: 2 });
  return act(b, s, 2, { type: 'pass' });
}
/** Seat 3 bids 3, everyone else passes; its own disc is turned over by itself. */
function challenge(b: SceneBuild, first?: Disc[]): State {
  let s = act(b, bidding(b, first), 3, { type: 'bid', n: 3 });
  for (const seat of [4, 0, 1]) s = act(b, s, seat, { type: 'pass' });
  while (b.engine.autoStep!.delay(s) != null && s.phase === 'flip') s = b.engine.autoStep!.run(s, b.ctx);
  return s;
}

export const scenes: Scene<State>[] = [
  {
    // Your turn after the first discs: add a disc from your hand, or open the bidding.
    id: 'place',
    players: 5,
    build: (b) => opened(b),
  },
  {
    // Bidding: raise the bid or pass for the rest of the round.
    id: 'bid',
    players: 5,
    me: 3,
    build: (b) => bidding(b),
  },
  {
    // You are the challenger: your own disc was turned first (a flower); now pick the mats to turn.
    id: 'flip',
    players: 5,
    me: 3,
    build: (b) => act(b, challenge(b), 3, { type: 'flip', seat: 1 }),
  },
  {
    // Three flowers: the challenge succeeds.
    id: 'success',
    players: 5,
    me: 3,
    build: (b) => act(b, act(b, challenge(b), 3, { type: 'flip', seat: 1 }), 3, { type: 'flip', seat: 2 }),
  },
  {
    // Someone else's skull: the challenge fails, and its owner takes one of your discs at random.
    id: 'fail',
    players: 5,
    me: 3,
    build: (b) => act(b, act(b, challenge(b), 3, { type: 'flip', seat: 1 }), 3, { type: 'flip', seat: 0 }),
  },
  {
    // Your own skull: you choose the disc you lose.
    id: 'own-skull',
    players: 5,
    me: 3,
    build: (b) => challenge(b, ['rose', 'rose', 'rose', 'skull', 'rose']),
  },
];
