/**
 * How much the per-game simulation tests (src/games/<id>/__tests__/sim*.test.ts) play.
 *
 *   npm test                  the quick set: a fifth of the games, every table size and option cycle still played
 *   SIM=full npm test         the full set: what CI runs on every push to main; run it before a risky engine change
 *   SIM_GAMES=skull,marble    only those games' simulations (CI sets it on a pull request from the files it
 *                             touches); unset or * means every game, an empty value none
 */
import { describe } from 'vitest';

export const SIM_FULL = process.env.SIM === 'full';

const list = process.env.SIM_GAMES;
const only = list === undefined || list === '*' ? null : new Set(list.split(',').filter(Boolean));

/**
 * Games to play where the full set plays `full`: a fifth of it in the quick set, rounded up to a
 * multiple of `every` (the number of table sizes a run cycles through, so each keeps an equal share).
 */
export function simGames(full: number, every = 1): number {
  if (SIM_FULL) return full;
  return Math.max(every, Math.ceil(full / 5 / every) * every);
}

/** A game's simulation block: skipped when SIM_GAMES leaves the game out. */
export function simDescribe(game: string, name: string, body: () => void) {
  (only && !only.has(game) ? describe.skip : describe)(name, body);
}
