/**
 * World trader golden keys: how each card does for the computer player who draws it.
 *
 *   node src/games/marble/__tests__/keys.ts [games=1000] [players=4] [rounds=20]
 *
 * prints, per card, how often it was drawn, how often its drawer went on to win
 * (fair: 1 / players) and the drawer's change in total worth over that turn.
 * A card far from the rest would decide games on its own.
 */
import { seeded } from '../../../core/random.ts';
import engine, { botMove, worthOf } from '../engine.ts';
import { CARDS } from '../engine/board.ts';
const games = Number(process.argv[2]) || 1000;
const n = Number(process.argv[3]) || 4;
const rounds = Number(process.argv[4] ?? 20);
const draws = CARDS.map(() => ({ count: 0, wins: 0, delta: 0 }));
let base = 0, seats = 0;
for (let g = 0; g < games; g++) {
  const random = seeded(`cards-${g}`);
  const ctx = { random, now: 0 };
  let s = engine.setup(Array.from({ length: n }, (_, i) => ({ name: `P${i}` })) as never, { rounds }, ctx);
  const drawn: [number, number, number][] = [];
  let pendingDraw: { seat: number; id: number; worth: number; n: number } | null = null;
  for (let step = 0; step < 100000 && s.phase !== 'over'; step++) {
    const seat = engine.pending(s)[0];
    const before = worthOf(s.cash, s.lands, s.current) ;
    const seq = s.seq;
    const r = engine.act(s, seat, botMove(s, seat), ctx);
    if (!r.ok) throw new Error(r.error);
    const card = r.state.log.find((e) => e.k === 'card' && e.n > seq);
    if (card) pendingDraw = { seat: card.s, id: card.c!, worth: before, n: card.n };
    s = r.state;
    // measure when the drawer's turn passes
    if (pendingDraw && (s.current !== pendingDraw.seat || s.phase === 'over' || s.out[pendingDraw.seat])) {
      const after = s.out[pendingDraw.seat] ? 0 : worthOf(s.cash, s.lands, pendingDraw.seat);
      drawn.push([pendingDraw.seat, pendingDraw.id, after - pendingDraw.worth]);
      pendingDraw = null;
    }
  }
  const res = engine.result(s)!;
  const win = new Set(res.standings.filter((x) => x.rank === 1).map((x) => x.seat));
  base += win.size; seats += n;
  for (const [seat, id, d] of drawn) { draws[id].count++; draws[id].delta += d; if (win.has(seat)) draws[id].wins++; }
}
console.log(`${n} players, ${rounds || 'none'} rounds, ${games} games. base win rate ${(100 * base / seats).toFixed(1)}%`);
draws.forEach((d, i) => console.log(`${String(i).padStart(2)} ${CARDS[i].k.padEnd(9)} draws ${String(d.count).padStart(5)}  drawer wins ${(100 * d.wins / Math.max(1, d.count)).toFixed(1).padStart(5)}%  turn worth Δ ${Math.round(d.delta / Math.max(1, d.count)).toString().padStart(5)}`));
