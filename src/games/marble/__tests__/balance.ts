/**
 * World trader balance report: what a board change does to the length and shape of a game.
 *
 *   node src/games/marble/__tests__/balance.ts [games=200] [bot|greedy]
 *
 * For every table size (2..6) and round option it plays full all-computer games and prints:
 * game length in rounds and in turns, a minutes-equivalent for a human table (MINUTES_PER_TURN),
 * the share of players who go bankrupt, the share of games in which some colour group is completed
 * by one player at some point (and by round 10), how many groups stand complete at the end, and the
 * wins by seat (seat 1 plays first). The arena (arena.ts) measures the computer player; this
 * measures the board.
 */
import type { Ctx } from '../../../core/engine.ts';
import { seeded } from '../../../core/random.ts';
import engine, { ROUND_OPTIONS, type State } from '../engine.ts';
import { GROUPS } from '../engine/board.ts';
import { bot, greedy, type Policy } from './arena.ts';

/** A human table's turn, all in: roll, walk, read, decide, the odd trade (about 25 seconds). */
export const MINUTES_PER_TURN = 25 / 60;

export interface BoardGame {
  rounds: number;
  turns: number;
  out: number;
  /** Round a colour group was first completed by one owner, or 0. */
  firstGroup: number;
  /** Groups owned whole by one player at the end. */
  groupsAtEnd: number;
  winners: number[];
}

const wholeGroups = (s: State) => GROUPS.filter((g) => g.length > 0 && s.lands[g[0]]!.owner >= 0 && g.every((c) => s.lands[c]!.owner === s.lands[g[0]]!.owner)).length;

export function playBoardGame(policies: Policy[], rounds: number, seed: string): BoardGame {
  const random = seeded(seed);
  const ctx: Ctx = { random, now: 0 };
  let s = engine.setup(policies.map((_, i) => ({ name: `P${i}` })) as never, { rounds }, ctx);
  let turns = 1;
  let firstGroup = 0;
  for (let step = 0; step < 200_000 && s.phase !== 'over'; step++) {
    const seat = engine.pending(s)[0];
    const r = engine.act(s, seat, policies[seat](s, seat), ctx);
    if (!r.ok) throw new Error(`seat ${seat} move refused in ${s.phase}: ${r.error}`);
    if (r.state.current !== s.current && r.state.phase !== 'over') turns++;
    s = r.state;
    if (!firstGroup && wholeGroups(s) > 0) firstGroup = s.round;
  }
  if (s.phase !== 'over') throw new Error('game did not end');
  const res = engine.result(s)!;
  return { rounds: s.round, turns, out: s.out.filter(Boolean).length, firstGroup, groupsAtEnd: wholeGroups(s), winners: res.standings.filter((x) => x.rank === 1).map((x) => x.seat) };
}

const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : 0;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export interface BoardRow {
  players: number;
  rounds: number;
  games: number;
  medianRounds: number;
  medianTurns: number;
  minutes: number;
  bankrupt: number;
  anyGroup: number;
  group10: number;
  groupsAtEnd: number;
  seats: number[];
}

export function boardRow(players: number, rounds: number, games: number, policy: Policy = bot): BoardRow {
  const list = Array.from({ length: games }, (_, g) => playBoardGame(Array(players).fill(policy), rounds, `board-${players}-${rounds}-${g}`));
  const seats = Array(players).fill(0);
  for (const g of list) for (const w of g.winners) seats[w] += 1 / g.winners.length / games;
  const turns = median(list.map((g) => g.turns));
  return {
    players,
    rounds,
    games,
    medianRounds: median(list.map((g) => g.rounds)),
    medianTurns: turns,
    minutes: Math.round(turns * MINUTES_PER_TURN),
    bankrupt: mean(list.map((g) => g.out / players)),
    anyGroup: mean(list.map((g) => (g.firstGroup ? 1 : 0))),
    group10: mean(list.map((g) => (g.firstGroup && g.firstGroup <= 10 ? 1 : 0))),
    groupsAtEnd: mean(list.map((g) => g.groupsAtEnd)),
    seats,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const games = Number(process.argv[2]) || 200;
  const policy = process.argv[3] === 'greedy' ? greedy : bot;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  console.log(`World trader board: ${GROUPS.flat().length} cities in ${GROUPS.length} groups; ${games} ${process.argv[3] === 'greedy' ? 'greedy' : 'computer'} games per row`);
  console.log('players rounds | rounds turns ~min | bankrupt | group done: ever  by r10  whole at end | wins by seat (seat 1 first)');
  for (let n = 2; n <= 6; n++)
    for (const r of ROUND_OPTIONS) {
      const x = boardRow(n, r, games, policy);
      console.log(
        `${n} ${String(r || 'none').padStart(4)} | ${String(x.medianRounds).padStart(4)} ${String(x.medianTurns).padStart(5)} ${String(x.minutes).padStart(4)} | ${pct(x.bankrupt).padStart(4)} | ${pct(x.anyGroup).padStart(4)} ${pct(x.group10).padStart(5)} ${x.groupsAtEnd.toFixed(2).padStart(5)} | ${x.seats.map(pct).join(' ')} (fair ${pct(1 / n)})`,
      );
    }
}
