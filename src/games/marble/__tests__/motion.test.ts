import { describe, expect, it } from 'vitest';
import { pick, seeded } from '../../../core/random.ts';
import engine, { type State, type View } from '../engine.ts';
import { CARDS, KEEP_CARDS, PASS_CARD } from '../engine/board.ts';
import { type Beat, MAX_FRESH, playedCard, readBeat, seenAfter, splitBeat } from '../ui/motion.ts';
import { walletLines } from '../ui/Fx.tsx';

/** Plays real games (bots and random legal moves) and hands every consecutive pair of spectator views to `see`. */
function play(games: number, see: (prev: View, next: View, beat: Beat | null) => void) {
  const random = seeded('fx');
  const ctx = () => ({ random, now: 0 });
  for (let g = 0; g < games; g++) {
    const n = 2 + (g % 4);
    let s: State = engine.setup(
      Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: true })),
      { rounds: 0 },
      ctx(),
    );
    let prev = engine.view(s, -1);
    for (let step = 0; step < 4000 && !engine.result(s); step++) {
      const seat = engine.pending(s)[0];
      const legal = engine.legalActions!(s, seat);
      const a = random() < 0.5 ? engine.bot(s, seat, ctx()) : pick(random, legal);
      const out = engine.act(s, seat, a, ctx());
      if (!out.ok) continue;
      s = out.state;
      const next = engine.view(s, -1);
      see(prev, next, readBeat(prev, next, seenAfter(prev)));
      prev = next;
    }
  }
}

describe('world trader motion: reading the log', () => {
  it('every cash change on screen comes with flows that add up to it, and nothing else moves', () => {
    const kinds = new Set<string>();
    let beats = 0;
    play(60, (prev, next, beat) => {
      const fresh = next.log.filter((e) => e.n > seenAfter(prev)).length;
      const deltas = next.cash.map((c, i) => c - prev.cash[i]);
      if (!beat) {
        // Nothing is skipped silently: a step with no beat moved no money (or was a burst too big to show).
        if (fresh <= MAX_FRESH) expect(deltas.every((d) => d === 0)).toBe(true);
        return;
      }
      beats += 1;
      expect(beat.deltas).toEqual(deltas);
      const net = next.cash.map(() => 0);
      let fund = 0;
      for (const f of beat.flows) {
        expect(f.amount).toBeGreaterThan(0);
        kinds.add(f.why);
        if (typeof f.from === 'number') net[f.from] -= f.amount;
        if (typeof f.to === 'number') net[f.to] += f.amount;
        if (f.from === 'fund') fund -= f.amount;
        if (f.to === 'fund') fund += f.amount;
      }
      expect(net).toEqual(deltas);
      expect(fund).toBe(next.fund - prev.fund);
      for (const d of beat.deals) {
        kinds.add(`deal-${d.kind}`);
        if (d.kind === 'buy' || d.kind === 'trade') {
          for (const c of d.toA) expect(next.lands[c]!.owner).toBe(d.a);
          for (const c of d.toB) expect(next.lands[c]!.owner).toBe(d.b);
        }
        if (d.kind === 'trade') expect(d.toA.length + d.toB.length).toBeGreaterThan(0);
        if (d.kind === 'refused') {
          // Nothing moved, and the card shows the offer that was on the table: after a takeover's counter price,
          // the owner (a) offering the city for that price to the proposer (b), who said no.
          expect(next.lands).toEqual(prev.lands);
          if (prev.trade?.counter !== undefined) expect(prev.trade).toMatchObject({ from: d.b, to: d.a, get: d.toB, give: d.toA, counter: -d.cash });
          else expect(prev.trade).toMatchObject({ from: d.a, to: d.b, get: d.toA, give: d.toB, cash: d.cash });
        }
        if (d.kind === 'counter') expect(next.trade).toMatchObject({ from: d.b, to: d.a, get: d.toB, takeover: true, counter: -d.cash });
        if (d.kind === 'bankrupt') {
          expect(next.out[d.a]).toBe(true);
          expect(d.toB).toEqual(beat.cleared!.map((c) => c.sp));
          for (const c of beat.cleared!) {
            expect(prev.lands[c.sp]).toMatchObject({ owner: d.a, level: c.level });
            expect(next.lands[c.sp]!.owner).toBe(-1);
          }
          // Every city the player held before went back.
          expect(prev.lands.filter((l) => l?.owner === d.a).length).toBe(d.toB.length);
        }
      }
      for (const e of beat.exits ?? []) {
        kinds.add(`exit-${e.how}`);
        expect(prev.island[e.s]).toBeGreaterThanOrEqual(0);
        expect(next.island[e.s]).toBe(-1);
        expect(e.sp).toBe(prev.pos[e.s]);
        if (e.how === 'card') expect(next.passHolder).not.toBe(e.s);
      }
      for (const p of beat.plays ?? []) kinds.add(`play-${p.card}`);
    });
    expect(beats).toBeGreaterThan(100);
    for (const k of ['salary', 'buy', 'build', 'toll', 'tax', 'card', 'fund', 'fine', 'deal-buy', 'deal-trade', 'deal-refused', 'deal-bankrupt', 'bankrupt', 'exit-fine', 'exit-card', 'exit-double', 'exit-leave', `play-${PASS_CARD}`, ...KEEP_CARDS.map((c) => `play-${c}`)]) expect(kinds, k).toContain(k);
  }, 120_000);

  it('the first view, a rematch, a gap and a burst show nothing (old events never replay)', () => {
    const random = seeded('fx-replay');
    const ctx = () => ({ random, now: 0 });
    let s: State = engine.setup(
      ['A', 'B'].map((name) => ({ name, isBot: true })),
      { rounds: 0 },
      ctx(),
    );
    const views: View[] = [engine.view(s, -1)];
    while (views.at(-1)!.log.length < 14) {
      const seat = engine.pending(s)[0];
      const out = engine.act(s, seat, engine.bot(s, seat, ctx()), ctx());
      if (out.ok) views.push(engine.view((s = out.state), -1));
    }
    const last = views.at(-1)!;
    expect(readBeat(null, last, 0)).toBeNull(); // loading the room mid-game
    expect(readBeat(views[0], last, seenAfter(last))).toBeNull(); // nothing newer than what was seen
    expect(readBeat(last, views[0], seenAfter(last))).toBeNull(); // a rematch starts the log over
    const gap = { ...last, log: last.log.slice(-3) };
    expect(readBeat(views[0], gap, gap.log[0].n - 2)).toBeNull(); // lines lost in between
    const burst = { ...last, cash: last.cash.map((c) => c + 1) };
    expect(readBeat(views[0], burst, seenAfter(views[0]))).toBeNull(); // coming back after a disconnect
  });

  it("sums the viewer's own money per reason for the wallet toast", () => {
    const beat: Beat = {
      deltas: [40, -20, -20],
      deals: [],
      flows: [
        { from: 1, to: 0, amount: 20, why: 'birthday', n: 5 },
        { from: 2, to: 0, amount: 20, why: 'birthday', n: 6 },
      ],
    };
    expect(walletLines(beat, 0).map((l) => [l.amount, l.why, l.other])).toEqual([
      [20, 'birthday', 1],
      [20, 'birthday', 2],
    ]);
    expect(walletLines(beat, 1).map((l) => l.amount)).toEqual([-20]);
    expect(walletLines(beat, -1)).toEqual([]);
  });

  it('reads a kept card from any use-<kind> line, so new keep-for-later cards need no change', () => {
    expect(playedCard({ n: 1, k: 'use-pass', s: 0 })).toBe(PASS_CARD);
    expect(CARDS[PASS_CARD].k).toBe('pass');
    expect(playedCard({ n: 1, k: 'use-whatever', s: 0, c: 3 })).toBe(3);
    for (const c of KEEP_CARDS) expect(playedCard({ n: 1, k: `use-${CARDS[c].k}`, s: 0, c: 2 })).toBe(c); // c is not the card here
    expect(playedCard({ n: 1, k: 'use-nothing-like-it', s: 0 })).toBeNull();
    expect(playedCard({ n: 1, k: 'fine', s: 0 })).toBeNull();
  });

  it('plays trades and money moves at once, and holds what belongs to an arrival for the pawn', () => {
    const beat: Beat = {
      deltas: [0, 0],
      flows: [
        { from: 0, to: 1, amount: 50, why: 'toll', n: 3, sp: 5 },
        { from: 'bank', to: 0, amount: 40, why: 'mortgage', n: 4, sp: 7 },
        { from: 1, to: 0, amount: 30, why: 'trade', n: 5 },
      ],
      deals: [
        { kind: 'buy', n: 6, a: 0, b: -1, toA: [5], toB: [], cash: 100 },
        { kind: 'refused', n: 7, a: 0, b: 1, toA: [], toB: [], cash: 10 },
      ],
      exits: [{ n: 8, s: 1, sp: 8, how: 'double', d: [2, 2] }],
    };
    const { now, arrival } = splitBeat(beat);
    expect(now!.flows.map((f) => f.why)).toEqual(['mortgage', 'trade']);
    expect(now!.deals.map((d) => d.kind)).toEqual(['refused']);
    expect(arrival!.flows.map((f) => f.why)).toEqual(['toll']);
    expect(arrival!.deals.map((d) => d.kind)).toEqual(['buy']);
    expect(arrival!.exits).toHaveLength(1);
    expect(splitBeat({ deltas: [], flows: [beat.flows[1]], deals: [] }).arrival).toBeNull();
    expect(splitBeat({ deltas: [], flows: [beat.flows[0]], deals: [] }).now).toBeNull();
  });
});
