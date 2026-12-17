/**
 * The contract every game's rules engine implements (src/games/<id>/engine.ts,
 * default export). The room server (server/room.ts) owns seats, connections,
 * timers, computer players, persistence and results; the engine owns the rules
 * and nothing else.
 *
 * Rules an engine must keep:
 *  - Pure: act(), autoStep.run() and setup() return a new state and never
 *    mutate the one they were given. No timers, no I/O, no Math.random: all
 *    randomness comes from ctx.random.
 *  - The state is plain JSON (no classes, Maps, Sets, undefined-in-arrays,
 *    functions): rooms are saved to disk and restored after a restart.
 *  - view(state, seat) is the privacy boundary. It is the only thing a client
 *    ever receives, so it must leave out everything `seat` may not see
 *    (other hands, the deck order, secret roles, choices not yet revealed).
 *    seat -1 is a spectator: public information only.
 *  - pending(state) lists the seats the game waits for now: one seat for
 *    turn order, several for simultaneous choices, every seat for an
 *    "everyone continues" step. A finished game returns [].
 *  - bot(state, seat) returns a legal action for a pending seat. The room
 *    uses it for computer players, for a player the host handed to the
 *    computer, for an away player whose wait ran out and when a turn timer
 *    expires. It never fails.
 *  - Errors are codes (short kebab-case strings), never sentences: each
 *    client translates `err.<code>` from the game's own dictionary.
 *
 * DOM-free: imported by the Node server and the browser client.
 */
import type { Random } from './random.ts';

export interface Ctx {
  random: Random;
  /** Wall-clock ms (engines may record it; they must not depend on it for rules). */
  now: number;
}

export interface PlayerInfo {
  name: string;
  /** A computer seat from the start (not a human seat the computer stands in for). */
  isBot: boolean;
}

export type Outcome<S> = { ok: true; state: S } | { ok: false; error: string; params?: Record<string, string | number> };

export const ok = <S>(state: S): Outcome<S> => ({ ok: true, state });
export const err = <S>(error: string, params?: Record<string, string | number>): Outcome<S> => ({ ok: false, error, params });

/** One seat's place at the end of a game. Tied seats share a rank; rank 1 won. */
export interface Standing {
  seat: number;
  rank: number;
  /** The figure the ranking is by (points, bullheads, cards left…), shown on the results screen. */
  score?: number;
  /** A short code the game's dictionary translates (e.g. 'team-good'), optional. */
  note?: string;
}

/**
 * How a game ended when it was not one player (or a tie) beating the rest:
 *  - 'team': one side won together (Avalon's good or evil). Its members are the rank-1 seats.
 *  - 'coop': everyone played together against the game (Just One). Nobody beat anybody, so the
 *    room's win tally does not count it.
 * The results heading then reads `title` (and `detail` under it) instead of "X wins" / "Tie: X, Y".
 */
export interface GameOutcome {
  kind: 'team' | 'coop';
  /** Translation key (game dictionary) for the heading, e.g. 'av.win.good' or 'justone.outcome'. */
  title: string;
  /** Translation key for one line under the heading (how it was won, the rating), optional. */
  detail?: string;
  /** Params for `title` and `detail` ({score}, {name}…). */
  params?: Record<string, string | number>;
}

export interface GameResult {
  /** Every seat, best first. */
  standings: Standing[];
  /** Translation key for the score column (game dictionary), e.g. 'score.points'. */
  scoreLabel?: string;
  /** A team or cooperative ending, for the results heading. Absent: rank 1 is the winner (or the tied winners). */
  outcome?: GameOutcome;
  /** One line under the heading saying why the game ended (e.g. who went bankrupt): a translation key (game dictionary) and its params. */
  reason?: { key: string; params?: Record<string, string | number> };
}

/** Host settings for one game in the lobby. `sanitize` turns untrusted input into valid options. */
export interface GameOptions<O> {
  defaults: O;
  sanitize(raw: unknown, prev: O, players: number): O;
}

export interface GameEngine<S = any, A = any, V = any, O extends object = any> {
  /** Must equal the folder name under src/games/. */
  id: string;
  minPlayers: number;
  maxPlayers: number;
  options: GameOptions<O>;
  setup(players: PlayerInfo[], options: O, ctx: Ctx): S;
  pending(state: S): number[];
  /** `action` comes straight off the wire: validate its shape before trusting it. */
  act(state: S, seat: number, action: unknown, ctx: Ctx): Outcome<S>;
  view(state: S, seat: number): V;
  bot(state: S, seat: number, ctx: Ctx): A;
  /** Null while the game runs. */
  result(state: S): GameResult | null;
  /**
   * Steps that happen without anyone's input after a pause (reveal the picks,
   * then place them one by one…). delay() is ms until the next step or null;
   * while it is not null the room runs no computer moves or timeouts.
   */
  autoStep?: { delay(state: S): number | null; run(state: S, ctx: Ctx): S };
  /** Every legal action of a pending seat (simulation picks among them at random). Optional but recommended. */
  legalActions?(state: S, seat: number): A[];
  /** Invariant check for the simulation (cards conserved, scores add up…): a problem description or null. */
  check?(state: S): string | null;
  /**
   * Whether a new room lets seated players send each other private 1-to-1 messages (the host can
   * still switch it in the lobby or the table menu). Absent means yes. A game where secret whispers
   * would change play (hidden roles, bluffing) can say false here.
   */
  privateMessages?: boolean;
}

/** A player's text (clues, names, chat): control characters out, trimmed, capped. Empty string when nothing is left. */
export function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Standings from scores: higher (or lower, with `lowWins`) is better, equal scores share a rank. */
export function rankByScore(scores: number[], lowWins = false): Standing[] {
  const order = scores.map((score, seat) => ({ seat, score })).sort((a, b) => (lowWins ? a.score - b.score : b.score - a.score) || a.seat - b.seat);
  return order.map((o) => ({ seat: o.seat, score: o.score, rank: 1 + order.filter((p) => (lowWins ? p.score < o.score : p.score > o.score)).length }));
}
