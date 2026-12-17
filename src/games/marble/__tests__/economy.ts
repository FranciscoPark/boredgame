/**
 * World trader economy report: is land dear enough that nobody buys the whole board in the first laps?
 *
 *   node src/games/marble/__tests__/economy.ts [games=300] [rounds=20] [ends|on]
 *
 * A lap is one trip round the board, counted per player by the salaries they have been paid (lap 1 is before the
 * first salary). For every table size (2..6) it plays full games and prints:
 *  - afford: of the unowned cities a player lands on in laps 1-2 (and 1-3), the share it has the cash to buy,
 *    for a table of "buy everything" players (greedy) and for computer players;
 *  - cities after round 15 (about 3 laps) owned by seat 1 (who plays first) and by the last seat, computer tables;
 *  - seat 1's win share (fair = 1/players), computer and greedy tables;
 *  - the lap and round by which every city has been bought at least once;
 *  - game length in rounds and turns, the share of players bankrupt, the median round of the first bankruptcy,
 *    and the share of games where a toll bankrupts someone in their first 5 laps.
 * With `ends` the first bankruptcy ends the game (the lobby's default); without it play goes on to the last player
 * or the round limit, so every bankruptcy counts.
 * balance.ts measures the board's shape, arena.ts the computer player; this measures money against prices.
 */
import type { Ctx } from '../../../core/engine.ts';
import { seeded } from '../../../core/random.ts';
import engine, { type State } from '../engine.ts';
import { BOARD, CITIES } from '../engine/board.ts';
import { bot, greedy, type Policy } from './arena.ts';

/** About three laps: the round at which the cities each seat owns are counted. */
export const SNAPSHOT_ROUND = 15;

export interface EconGame {
  /** Unowned-city landings in laps 1-2 and 1-3: how many, and how many of them the player had the cash for. */
  land2: number;
  afford2: number;
  land3: number;
  afford3: number;
  /** Cities each seat owns at the end of SNAPSHOT_ROUND (null when the game ended sooner). */
  snapshot: number[] | null;
  /** Round and mean lap (of the players still in) when the last city was first bought, or 0. */
  soldRound: number;
  soldLap: number;
  rounds: number;
  turns: number;
  /** Per seat: round it went bankrupt, or 0. */
  outRound: number[];
  /** A toll bankrupted someone still in their first 5 laps. */
  tollOut5: boolean;
  winners: number[];
}

export function playEconGame(policies: Policy[], rounds: number, seed: string, bankruptEnds = false): EconGame {
  const ctx: Ctx = { random: seeded(seed), now: 0 };
  let s: State = engine.setup(policies.map((_, i) => ({ name: `P${i}` })) as never, { rounds, bankruptEnds }, ctx);
  const n = policies.length;
  const laps = Array(n).fill(0); // salaries paid so far
  const sold = new Set<number>();
  let seen = s.seq;
  const g: EconGame = { land2: 0, afford2: 0, land3: 0, afford3: 0, snapshot: null, soldRound: 0, soldLap: 0, rounds: 0, turns: 1, outRound: Array(n).fill(0), tollOut5: false, winners: [] };
  for (let step = 0; step < 200_000 && s.phase !== 'over'; step++) {
    const seat = engine.pending(s)[0];
    const move = policies[seat](s, seat);
    if (s.phase === 'buy' && seat === s.current) {
      const can = s.cash[seat] >= BOARD[s.pos[seat]].price! ? 1 : 0;
      if (laps[seat] < 2) {
        g.land2++;
        g.afford2 += can;
      }
      if (laps[seat] < 3) {
        g.land3++;
        g.afford3 += can;
      }
    }
    if (move.type === 'bankrupt' && s.debts[0]?.why === 'toll' && laps[seat] < 5) g.tollOut5 = true;
    const r = engine.act(s, seat, move, ctx);
    if (!r.ok) throw new Error(`seat ${seat} move refused in ${s.phase}: ${r.error}`);
    const prev = s;
    s = r.state;
    if (s.current !== prev.current && s.phase !== 'over') g.turns++;
    for (const e of s.log) if (e.n > seen && e.k === 'salary') laps[e.s]++;
    seen = s.seq;
    for (let i = 0; i < n; i++) if (s.out[i] && !g.outRound[i]) g.outRound[i] = s.round;
    if (!g.soldRound) {
      for (const c of CITIES) if (s.lands[c]!.owner >= 0) sold.add(c);
      if (sold.size === CITIES.length) {
        g.soldRound = s.round;
        const inn = laps.filter((_, i) => !s.out[i]);
        g.soldLap = inn.reduce((a, b) => a + b, 0) / inn.length + 1;
      }
    }
    if (!g.snapshot && s.round > SNAPSHOT_ROUND) g.snapshot = Array.from({ length: n }, (_, i) => CITIES.filter((c) => prev.lands[c]!.owner === i).length);
  }
  if (s.phase !== 'over') throw new Error('game did not end');
  g.rounds = s.round;
  g.winners = engine.result(s)!.standings.filter((x) => x.rank === 1).map((x) => x.seat);
  return g;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length ? a[Math.floor(a.length / 2)] : 0;
};

export interface EconRow {
  players: number;
  afford2: number;
  afford3: number;
  firstCities: number;
  lastCities: number;
  firstWins: number;
  soldLap: number;
  soldRound: number;
  /** Share of games where every city was bought at least once. */
  allSold: number;
  rounds: number;
  turns: number;
  bankrupt: number;
  firstOut: number;
  tollOut5: number;
}

export function econRow(players: number, rounds: number, games: number, policy: Policy = bot, bankruptEnds = false): EconRow {
  const list = Array.from({ length: games }, (_, i) => playEconGame(Array(players).fill(policy), rounds, `econ-${players}-${rounds}-${i}`, bankruptEnds));
  const snaps = list.flatMap((g) => (g.snapshot ? [g.snapshot] : []));
  const sum = (f: (g: EconGame) => number) => list.reduce((a, g) => a + f(g), 0);
  const outs = list.map((g) => g.outRound.filter((r) => r > 0)).filter((o) => o.length).map((o) => Math.min(...o));
  const soldOnes = list.filter((g) => g.soldRound);
  return {
    players,
    afford2: sum((g) => g.afford2) / Math.max(1, sum((g) => g.land2)),
    afford3: sum((g) => g.afford3) / Math.max(1, sum((g) => g.land3)),
    firstCities: mean(snaps.map((x) => x[0])),
    lastCities: mean(snaps.map((x) => x[players - 1])),
    firstWins: mean(list.map((g) => (g.winners.includes(0) ? 1 / g.winners.length : 0))),
    soldLap: median(soldOnes.map((g) => g.soldLap)),
    soldRound: median(soldOnes.map((g) => g.soldRound)),
    allSold: soldOnes.length / list.length,
    rounds: median(list.map((g) => g.rounds)),
    turns: median(list.map((g) => g.turns)),
    bankrupt: mean(list.map((g) => g.outRound.filter((r) => r > 0).length / players)),
    firstOut: median(outs),
    tollOut5: mean(list.map((g) => (g.tollOut5 ? 1 : 0))),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const games = Number(process.argv[2]) || 300;
  const rounds = Number(process.argv[3] ?? 20);
  const ends = process.argv[4] === 'ends';
  const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(4);
  const f1 = (x: number) => x.toFixed(1).padStart(4);
  console.log(`World trader economy: ${games} games per row, round limit ${rounds || 'none'}, ${ends ? 'the first bankruptcy ends the game' : 'play on after a bankruptcy'}`);
  console.log('who      n | afford L1-2 L1-3 | cities r15 seat1/last | seat1 wins | all sold: lap round share | rounds turns | bankrupt first-out toll-out<=L5');
  for (const [name, policy] of [
    ['computer', bot],
    ['greedy', greedy],
  ] as const)
    for (let n = 2; n <= 6; n++) {
      const x = econRow(n, rounds, games, policy, ends);
      console.log(
        `${name.padEnd(8)} ${n} |      ${pct(x.afford2)} ${pct(x.afford3)} |       ${f1(x.firstCities)} ${f1(x.lastCities)} | ${pct(x.firstWins)} (${pct(1 / n)}) | ${f1(x.soldLap)} ${String(x.soldRound).padStart(4)} ${pct(x.allSold)} | ${String(x.rounds).padStart(4)} ${String(x.turns).padStart(5)} | ${pct(x.bankrupt)} ${String(x.firstOut).padStart(4)} ${pct(x.tollOut5)}`,
      );
    }
}
