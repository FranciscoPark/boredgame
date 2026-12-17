/**
 * Random-play simulation for any game engine: many full games with random
 * legal moves, straight on the engine (no server, no browser), checking after
 * every step that the engine
 *  - never throws, and always ends within `maxSteps`;
 *  - is never stuck (nobody pending, no auto step, no result);
 *  - accepts every move it calls legal, and its own computer move (bot);
 *  - refuses moves from seats it is not waiting for, and junk actions,
 *    without changing the state it was given (purity);
 *  - keeps its own invariants (engine.check);
 *  - produces a view for every seat and for a spectator, and a state that
 *    survives a JSON round trip (rooms are saved to disk);
 *  - shows a spectator (seat -1) nothing that any seat cannot see (see spectatorLeak; on every 5th step and at the end);
 *  - ends with a result that ranks every seat exactly once.
 *
 * Used by each game's sim test (src/games/<id>/__tests__/sim.test.ts) and by
 * `npm run simulate -- <id> [games]`.
 *
 * DOM-free.
 */
import type { Ctx, GameEngine } from './engine.ts';
import { pick, randomInt, seeded } from './random.ts';

export interface SimOptions {
  /** Games to play. Default 200. */
  games?: number;
  /**
   * Number of the first game (0-based, default 0): play games first .. first+games-1. A big run can be split
   * over several test files (each with its own seed) that together cover the same game numbers, so player
   * counts and `options(game)` cycle exactly as in one long run.
   */
  first?: number;
  /** Player counts to cycle through. Default: every count from minPlayers to maxPlayers. */
  players?: number[];
  /** Lobby options per game (default: the engine's defaults). A function gets the game number. */
  options?: object | ((game: number) => object);
  seed?: string;
  /** Give up on one game after this many steps (moves + auto steps). Default 20000. */
  maxSteps?: number;
  /** Share of moves made by engine.bot instead of a random legal action (0..1). Default 0.3. */
  botShare?: number;
  /** Extra junk actions to try on a pending seat (they must all be refused). */
  junk?: unknown[];
}

export interface SimReport {
  games: number;
  finished: number;
  steps: number;
  /** Problems found, each with the game number and step: empty when everything held. */
  errors: string[];
  /** Longest game in steps. */
  longest: number;
}

const DEFAULT_JUNK: unknown[] = [null, undefined, 42, 'x', [], {}, { type: '__nope__' }];

export function simulate(engine: GameEngine, opts: SimOptions = {}): SimReport {
  const games = opts.games ?? 200;
  const counts = opts.players ?? Array.from({ length: engine.maxPlayers - engine.minPlayers + 1 }, (_, i) => engine.minPlayers + i);
  const random = seeded(opts.seed ?? `sim-${engine.id}`);
  const ctx = (): Ctx => ({ random, now: 0 });
  const maxSteps = opts.maxSteps ?? 20000;
  const botShare = opts.botShare ?? 0.3;
  const junk = [...DEFAULT_JUNK, ...(opts.junk ?? [])];
  const report: SimReport = { games, finished: 0, steps: 0, errors: [], longest: 0 };

  const first = opts.first ?? 0;
  for (let g = first; g < first + games; g++) {
    const n = counts[g % counts.length];
    const where = (step: number) => `game ${g + 1} (${n} players), step ${step}`;
    const problem = (step: number, what: string) => report.errors.push(`${where(step)}: ${what}`);
    try {
      const rawOptions = typeof opts.options === 'function' ? opts.options(g) : (opts.options ?? {});
      const options = engine.options.sanitize({ ...engine.options.defaults, ...rawOptions }, engine.options.defaults, n);
      const players = Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, isBot: i % 2 === 1 }));
      let state = engine.setup(players, options, ctx());
      let step = 0;
      let failed = false;
      for (; step < maxSteps; step++) {
        // The spectator check compares every view's values: on a sample of steps (and every finished game), to keep long games fast.
        const fault = inspect(engine, state, n, step % SPECTATOR_EVERY === 0 || !!engine.result(state));
        if (fault) {
          problem(step, fault);
          failed = true;
          break;
        }
        const result = engine.result(state);
        if (result) {
          const seats = result.standings.map((s) => s.seat).sort((a, b) => a - b);
          if (seats.length !== n || seats.some((s, i) => s !== i)) problem(step, `result must rank every seat once, got seats ${seats.join(',')}`);
          if (!result.standings.some((s) => s.rank === 1)) problem(step, 'result has no winner (rank 1)');
          if (engine.pending(state).length) problem(step, 'a finished game still waits for seats');
          report.finished++;
          break;
        }
        if (engine.autoStep && engine.autoStep.delay(state) !== null) {
          const before = JSON.stringify(state);
          const next = engine.autoStep.run(state, ctx());
          if (JSON.stringify(state) !== before) problem(step, 'autoStep.run changed the state it was given');
          state = next;
          continue;
        }
        const pending = engine.pending(state);
        if (pending.length === 0) {
          problem(step, 'stuck: no seat pending, no auto step and no result');
          failed = true;
          break;
        }
        if (pending.some((s) => !Number.isInteger(s) || s < 0 || s >= n)) problem(step, `pending lists a seat that does not exist: ${pending.join(',')}`);
        const seat = pick(random, pending);
        const before = JSON.stringify(state);

        // Junk and out-of-turn moves must be refused and must not touch the state.
        if (step % 7 === 0) {
          for (const j of junk) {
            const out = engine.act(state, seat, j, ctx());
            if (out.ok) problem(step, `junk action ${JSON.stringify(j)} was accepted`);
          }
          const idle = Array.from({ length: n }, (_, i) => i).filter((i) => !pending.includes(i));
          if (idle.length) {
            const other = pick(random, idle);
            const legalFor = engine.legalActions?.(state, seat) ?? [engine.bot(state, seat, ctx())];
            if (legalFor.length) {
              const out = engine.act(state, other, legalFor[0], ctx());
              if (out.ok) problem(step, `seat ${other} moved although the game was not waiting for it`);
            }
          }
          if (JSON.stringify(state) !== before) problem(step, 'a refused action changed the state');
        }

        const legal = engine.legalActions?.(state, seat);
        if (legal && legal.length === 0) {
          problem(step, `seat ${seat} is pending but has no legal action`);
          failed = true;
          break;
        }
        const action = !legal || random() < botShare ? engine.bot(state, seat, ctx()) : legal[randomInt(random, legal.length)];
        const out = engine.act(state, seat, action, ctx());
        if (JSON.stringify(state) !== before) problem(step, 'act changed the state it was given (engines must be pure)');
        if (!out.ok) {
          problem(step, `seat ${seat}: legal/bot action ${JSON.stringify(action)} was refused (${out.error})`);
          failed = true;
          break;
        }
        state = out.state;
      }
      report.steps += step;
      report.longest = Math.max(report.longest, step);
      if (!failed && step >= maxSteps) problem(step, `did not finish within ${maxSteps} steps`);
    } catch (e) {
      report.errors.push(`game ${g + 1} (${n} players): threw ${(e as Error).stack ?? e}`);
    }
    if (report.errors.length > 20) break;
  }
  return report;
}

/** The spectator privacy check runs on one step in this many. */
const SPECTATOR_EVERY = 5;

/** Per-step checks: views, JSON round trip, spectator privacy (when `spectator`), the engine's own invariants. A problem or null. */
function inspect(engine: GameEngine, state: unknown, n: number, spectator: boolean): string | null {
  const json = JSON.stringify(state);
  if (JSON.stringify(JSON.parse(json)) !== json) return 'state does not survive a JSON round trip';
  const views: unknown[] = [];
  for (let seat = -1; seat < n; seat++) {
    const v = engine.view(state, seat);
    if (v === undefined) return `view for seat ${seat} is undefined`;
    JSON.stringify(v);
    views.push(v);
  }
  const leak = spectator ? spectatorLeak(views[0], views.slice(1)) : null;
  if (leak) return `the spectator view shows ${leak}, which not every seat can see`;
  return engine.check?.(state) ?? null;
}

/** Every primitive value in a view (numbers, strings, booleans, null), as JSON text. */
function leaves(v: unknown, out = new Set<string>()): Set<string> {
  if (v === null || typeof v !== 'object') out.add(JSON.stringify(v) ?? 'undefined');
  else for (const x of Object.values(v)) leaves(x, out);
  return out;
}

/** Values a spectator view may hold that a seat's own view need not: "no seat" and "nothing". */
const SPECTATOR_OWN = new Set(['-1', 'null', 'undefined']);

/**
 * A spectator gets public information only. Public means every seat can see it, so every value
 * in the spectator view must also appear in each seat's view; a card only its holder sees, a role,
 * a secret word or the deck order shows up as a value some seat's view lacks. Returns the first
 * such value, or null. (A value that happens to equal a public one, like a score, is not caught:
 * each game's own privacy tests stay the precise check.)
 */
export function spectatorLeak(spectator: unknown, seatViews: unknown[]): string | null {
  const seats = seatViews.map((v) => leaves(v));
  for (const value of leaves(spectator)) {
    if (SPECTATOR_OWN.has(value)) continue;
    if (!seats.every((s) => s.has(value))) return value;
  }
  return null;
}

/**
 * Part `part` (1-based) of a `total`-game run split into `parts` equal parts, for a sim test split over
 * several files so vitest runs them on separate workers. Together the parts play the same game numbers
 * (player counts, options) as one run of `total`; part 1 keeps the run's own seed and so plays exactly
 * its first games, the others get a seed of their own.
 */
export function simSlice(total: number, parts: number, part: number, seed: string): Pick<SimOptions, 'games' | 'first' | 'seed'> {
  if (total % parts || part < 1 || part > parts) throw new Error(`simSlice: ${total} games do not split into part ${part} of ${parts}`);
  const games = total / parts;
  return { games, first: (part - 1) * games, seed: part === 1 ? seed : `${seed}/${part}` };
}
