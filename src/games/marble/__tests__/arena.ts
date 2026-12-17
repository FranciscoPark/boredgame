/**
 * World trader arena: full games between computer players (no random moves),
 * to measure how the computer player does.
 *
 *   node src/games/marble/__tests__/arena.ts [games=400]
 *
 * prints, for every player count and round option, how often and how early
 * players go bankrupt, the spread of final worth and the game length; then
 * the computer player against a "buy everything, build when possible"
 * player (what a casual human does). Used by bots.test.ts too.
 */
import type { Ctx } from '../../../core/engine.ts';
import { seeded } from '../../../core/random.ts';
import engine, { type Action, type State, ROUND_OPTIONS, botMove, tradeValue, worthOf } from '../engine.ts';
import { BOARD, CITIES, GROUPS, ISLAND_FINE, MAX_LEVEL, TRADES_PER_TURN } from '../engine/board.ts';

export type Policy = (s: State, seat: number) => Action;

/** A casual human: buys every city it can pay for, builds whenever it can, never trades. */
export const greedy: Policy = (s, seat) => {
  const mine = CITIES.filter((c) => s.lands[c]!.owner === seat);
  switch (s.phase) {
    case 'buy':
      return s.cash[seat] >= BOARD[s.pos[seat]].price! ? { type: 'buy' } : { type: 'skip' };
    case 'build':
      return s.cash[seat] >= BOARD[s.pos[seat]].house! ? { type: 'build' } : { type: 'skip' };
    case 'trade':
      return { type: 'decline' };
    case 'card':
      return botMove(s, seat); // reads the golden key card and picks sensibly; never plays kept cards
    case 'debt': {
      if (s.cash[seat] >= s.debts[0].amount) return { type: 'pay' };
      const built = mine.find((c) => s.lands[c]!.level > 0);
      if (built !== undefined) return { type: 'sell', space: built };
      const free = mine.find((c) => !s.lands[c]!.mortgaged);
      if (free !== undefined) return { type: 'mortgage', space: free };
      if (mine.length) return { type: 'sellCity', space: mine[0] }; // a casual human sells the first city on the list
      return { type: 'bankrupt' };
    }
    case 'roll': {
      if (s.tour[seat]) {
        const buy = CITIES.filter((c) => s.lands[c]!.owner < 0 && BOARD[c].price! <= s.cash[seat]).pop();
        const build = mine.filter((c) => !s.lands[c]!.mortgaged && s.lands[c]!.level < MAX_LEVEL).pop();
        return { type: 'fly', to: buy ?? build ?? 0 };
      }
      if (s.island[seat] >= 0) return s.cash[seat] >= ISLAND_FINE + 300 ? { type: 'fine' } : { type: 'roll' };
      return { type: 'roll' };
    }
    case 'done':
      return { type: 'end' };
    default:
      return { type: 'end' };
  }
};

export const bot: Policy = (s, seat) => botMove(s, seat);

const probe = { random: seeded('probe'), now: 0 };
/** The computer player `to` would accept this offer from `seat`. */
const accepts = (s: State, seat: number, o: { to: number; give: number[]; get: number[]; cash: number }) => {
  const r = engine.act(s, seat, { type: 'offer', ...o }, probe);
  return r.ok && botMove(r.state, o.to).type === 'accept';
};
/** The best cash `seat` can get (sign -1: the most the computer pays) or give (sign 1: the least it takes), or null. */
function bestCash(s: State, seat: number, o: { to: number; give: number[]; get: number[] }, sign: 1 | -1): number | null {
  const payer = sign === 1 ? seat : o.to;
  let [lo, hi] = [0, s.cash[payer]];
  if (sign === 1 ? !accepts(s, seat, { ...o, cash: hi }) : !accepts(s, seat, { ...o, cash: 0 })) return null;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const yes = accepts(s, seat, { ...o, cash: sign * mid });
    if (sign === 1) yes ? (hi = mid) : (lo = mid);
    else yes ? (lo = mid) : (hi = mid);
  }
  return sign === 1 ? hi : lo;
}

/**
 * A player out to farm the computer players through trades, knowing exactly what they accept (stronger than any
 * human, who has 3 offers a turn to find out): greedy otherwise, in the last 3 rounds it sells any city (buildings and
 * all) for more than it counts in total worth, and it buys the city that completes one of its own groups whenever it
 * keeps some cash. Selling earlier does worse: the computer pays for tolls it then collects. Selling late is the most
 * a seat can squeeze out of the computer's prices.
 */
export const trader: Policy = (s, seat) => {
  if ((s.phase === 'roll' || s.phase === 'done') && !s.tour[seat] && s.island[seat] < 0 && s.trades < TRADES_PER_TURN) {
    for (const to of s.names.map((_, i) => i)) {
      if (to === seat || s.out[to]) continue;
      const late = s.rounds > 0 && s.round > s.rounds - 3;
      for (const c of late ? CITIES.filter((x) => s.lands[x]!.owner === seat) : []) {
        const bid = bestCash(s, seat, { to, give: [c], get: [] }, -1);
        if (bid !== null && bid > tradeValue(s, c)) return { type: 'offer', to, give: [c], get: [], cash: -bid };
      }
      for (const group of GROUPS) {
        const missing = group.filter((c) => s.lands[c]!.owner !== seat);
        if (missing.length !== 1 || s.lands[missing[0]]!.owner !== to) continue;
        const ask = bestCash(s, seat, { to, give: [], get: missing }, 1);
        if (ask !== null && s.cash[seat] - ask >= 300) return { type: 'offer', to, give: [], get: missing, cash: ask };
      }
    }
  }
  return greedy(s, seat);
};

export interface GameStats {
  rounds: number;
  /** Per seat: the round it went bankrupt, or 0. */
  outRound: number[];
  worth: number[];
  /** Seats ranked first. */
  winners: number[];
  end: State['end'];
}

/** One full game; `policies[seat]` moves for each seat. */
export function playGame(policies: Policy[], rounds: number, seed: string): GameStats {
  const random = seeded(seed);
  const ctx: Ctx = { random, now: 0 };
  let s = engine.setup(
    policies.map((_, i) => ({ name: `P${i}` })) as never,
    { rounds, bankruptEnds: false }, // the balance numbers count every bankruptcy, so play goes on after one
    ctx,
  );
  const outRound = policies.map(() => 0);
  for (let step = 0; step < 100_000 && s.phase !== 'over'; step++) {
    const seat = engine.pending(s)[0];
    const r = engine.act(s, seat, policies[seat](s, seat), ctx);
    if (!r.ok) throw new Error(`seat ${seat} move refused in ${s.phase}: ${r.error}`);
    s = r.state;
    for (let i = 0; i < s.out.length; i++) if (s.out[i] && !outRound[i]) outRound[i] = s.round;
  }
  if (s.phase !== 'over') throw new Error('game did not end');
  const res = engine.result(s)!;
  return {
    rounds: s.round,
    outRound,
    worth: s.names.map((_, i) => (s.out[i] ? 0 : worthOf(s.cash, s.lands, i))),
    winners: res.standings.filter((x) => x.rank === 1).map((x) => x.seat),
    end: s.end,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const quant = (xs: number[], q: number) => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
};

export interface Summary {
  players: number;
  rounds: number;
  games: number;
  /** Share of players bankrupt by the end. */
  bankrupt: number;
  /** Share of players bankrupt within the first 20 rounds. */
  bankrupt20: number;
  /** Share of games where someone went bankrupt within 10 rounds. */
  early10: number;
  /** Median round of a bankruptcy (0 when none). */
  medianOut: number;
  /** Final worth of the players still in: 10 %, 50 %, 90 %. */
  worth: [number, number, number];
  /** Median ratio of the richest to the poorest survivor. */
  spread: number;
  /** Game length in rounds: median and max. */
  length: [number, number];
}

export function summarize(players: number, rounds: number, games: GameStats[]): Summary {
  const outs = games.flatMap((g) => g.outRound.filter((r) => r > 0));
  const seats = games.length * players;
  const alive = games.flatMap((g) => g.worth.filter((_, i) => !g.outRound[i]));
  const spreads = games
    .map((g) => g.worth.filter((_, i) => !g.outRound[i]))
    .filter((w) => w.length > 1)
    .map((w) => Math.max(...w) / Math.max(1, Math.min(...w)));
  return {
    players,
    rounds,
    games: games.length,
    bankrupt: outs.length / seats,
    bankrupt20: outs.filter((r) => r <= 20).length / seats,
    early10: games.filter((g) => g.outRound.some((r) => r > 0 && r <= 10)).length / games.length,
    medianOut: quant(outs, 0.5),
    worth: [quant(alive, 0.1), quant(alive, 0.5), quant(alive, 0.9)],
    spread: Math.round(quant(spreads, 0.5) * 10) / 10,
    length: [quant(games.map((g) => g.rounds), 0.5), Math.max(...games.map((g) => g.rounds))],
  };
}

/** All-computer games at one table size and round option. */
export function allBots(players: number, rounds: number, games: number, policy: Policy = bot): Summary {
  const list = Array.from({ length: games }, (_, g) => playGame(Array(players).fill(policy), rounds, `arena-${players}-${rounds}-${g}`));
  return summarize(players, rounds, list);
}

export interface Duel {
  players: number;
  rounds: number;
  games: number;
  /** Share of games the greedy player wins (ties count for each winner). */
  greedyWins: number;
  /** What a fair share would be: 1 / players. */
  fair: number;
  /** Share of computer players bankrupt within the game / within 20 rounds. */
  botBankrupt: number;
  botBankrupt20: number;
  greedyBankrupt: number;
  /** Median final worth: greedy player vs the best computer player. */
  greedyWorth: number;
  botWorth: number;
}

/** One greedy player (seat rotates) against computer players; `human` plays that seat instead of the greedy player when given. */
export function versusGreedy(players: number, rounds: number, games: number, policy: Policy = bot, human: Policy = greedy): Duel {
  let wins = 0;
  let botOut = 0;
  let botOut20 = 0;
  let greedyOut = 0;
  const gw: number[] = [];
  const bw: number[] = [];
  for (let g = 0; g < games; g++) {
    const seat = g % players;
    const pol = Array.from({ length: players }, (_, i) => (i === seat ? human : policy));
    const r = playGame(pol, rounds, `duel-${players}-${rounds}-${g}`);
    if (r.winners.includes(seat)) wins++;
    if (r.outRound[seat]) greedyOut++;
    for (let i = 0; i < players; i++) {
      if (i === seat || !r.outRound[i]) continue;
      botOut++;
      if (r.outRound[i] <= 20) botOut20++;
    }
    gw.push(r.worth[seat]);
    bw.push(Math.max(...r.worth.filter((_, i) => i !== seat)));
  }
  const bots = games * (players - 1);
  return {
    players,
    rounds,
    games,
    greedyWins: wins / games,
    fair: 1 / players,
    botBankrupt: botOut / bots,
    botBankrupt20: botOut20 / bots,
    greedyBankrupt: greedyOut / games,
    greedyWorth: quant(gw, 0.5),
    botWorth: quant(bw, 0.5),
  };
}

/** Share of wins by seat (seat 0 plays first) in all-computer games: the first player should not run away with it. */
export function seatWins(players: number, rounds: number, games: number, policy: Policy = bot): number[] {
  const wins = Array(players).fill(0);
  for (let g = 0; g < games; g++) {
    const r = playGame(Array(players).fill(policy), rounds, `seats-${players}-${rounds}-${g}`);
    for (const w of r.winners) wins[w] += 1 / r.winners.length;
  }
  return wins.map((w) => w / games);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const games = Number(process.argv[2]) || 400;
  const policy = process.argv[3] === 'greedy' ? greedy : bot;
  console.log(`All-computer games (${games} per row${policy === greedy ? ', every seat greedy' : ''})`);
  console.log('players rounds | bankrupt  by r20  game w/ out<=r10  median out round | worth p10/p50/p90  spread | length med/max');
  for (let n = 2; n <= 6; n++)
    for (const r of ROUND_OPTIONS) {
      const x = allBots(n, r, games, policy);
      console.log(
        `${n} ${String(r || 'none').padStart(4)} | ${pct(x.bankrupt).padStart(4)} ${pct(x.bankrupt20).padStart(5)} ${pct(x.early10).padStart(6)} ${String(x.medianOut).padStart(5)} | ${x.worth.join('/')} ${x.spread} | ${x.length.join('/')}`,
      );
    }
  console.log(`\nOne greedy "buy everything" player against computer players (${games} per row)`);
  console.log('players rounds | greedy wins (fair)  greedy bankrupt | computer bankrupt  by r20 | median worth greedy vs best computer');
  for (let n = 2; n <= 6; n++)
    for (const r of ROUND_OPTIONS) {
      const x = versusGreedy(n, r, games, policy);
      console.log(
        `${n} ${String(r || 'none').padStart(4)} | ${pct(x.greedyWins).padStart(4)} (${pct(x.fair)}) ${pct(x.greedyBankrupt).padStart(5)} | ${pct(x.botBankrupt).padStart(4)} ${pct(x.botBankrupt20).padStart(5)} | ${x.greedyWorth} vs ${x.botWorth}`,
      );
    }
  const tradeGames = Math.ceil(games / 2);
  console.log(`\nOne trader (greedy, plus selling late and buying whole groups at exactly what the computer players accept) against computer players (${tradeGames} per row)`);
  console.log('players rounds | trader wins (fair)  trader bankrupt | computer bankrupt  by r20 | median worth trader vs best computer');
  for (let n = 2; n <= 6; n++)
    for (const r of ROUND_OPTIONS.filter((x) => x > 0)) {
      const x = versusGreedy(n, r, tradeGames, policy, trader);
      console.log(
        `${n} ${String(r).padStart(4)} | ${pct(x.greedyWins).padStart(4)} (${pct(x.fair)}) ${pct(x.greedyBankrupt).padStart(5)} | ${pct(x.botBankrupt).padStart(4)} ${pct(x.botBankrupt20).padStart(5)} | ${x.greedyWorth} vs ${x.botWorth}`,
      );
    }
  console.log(`\nWins by seat, all-computer games (${games} per row; seat 1 plays first)`);
  for (const r of [20, 0])
    for (let n = 2; n <= 6; n++)
      console.log(`${n} ${String(r || 'none').padStart(4)} | ${seatWins(n, r, games, policy).map(pct).join(' ')} (fair ${pct(1 / n)})`);
}
