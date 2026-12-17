/**
 * How the board shows a move: the dice tumble, then the pawn hops space by space to where the server
 * already put it. Display only: the server has decided everything, so nothing here waits on or delays
 * an action. Pure (no DOM, no React), so it is tested without a browser; ui/Tokens.tsx plays it.
 *
 * Read from the public game log. Only lines above the last one seen count. The first view, a rematch
 * (the log starts over), a gap (lines the log no longer holds) or a burst of many lines (coming back
 * after a disconnect) snap the pawns into place: old moves never replay.
 */
import type { Ev, View } from '../engine.ts';
import { ISLAND, SPACES, START } from '../engine/board.ts';

/** The dice tumble this long before they settle on the server's roll. */
export const ROLL_MS = 650;
/** One hop when the walk is short. */
export const STEP_MS = 150;
/** A whole walk never takes longer than this: a 12 hops at 75 ms each. */
export const WALK_MS = 900;
/** A move that is not a walk (flying from the tour, shipwrecked, a golden key) glides in one arc. */
export const GLIDE_MS = 520;
/** More new lines than one action makes: a reconnect or a tab that slept. Snap instead. */
export const MAX_FRESH = 10;

/** Log lines that carry a dice roll. */
/** Log lines of a dice roll (each starts a move of the current player). */
export const ROLLS: ReadonlySet<string> = new Set(['roll', 'escape', 'leave', 'stuck', 'three']);
/** Rolls that walk the roller forward by the sum. */
const WALKS = new Set(['roll', 'escape', 'leave']);

export interface Hop {
  seat: number;
  /** When it starts, in ms from the view's arrival. */
  at: number;
  /** The space it ends on. */
  to: number;
  /** How long the hop takes. */
  ms: number;
  kind: 'step' | 'glide';
  /** Start pays the salary on this hop (the pawn reaches or passes Start). */
  salary: boolean;
}

export interface Motion {
  /** The newest roll in these lines: the dice tumble, then settle on `d`. `n` tells rolls apart (the same faces twice still roll). */
  roll: { n: number; d: number[] } | null;
  hops: Hop[];
  /** When the last hop ends (ms). */
  end: number;
  /** The newest log line now seen. */
  lastN: number;
  /** Nothing to play: put every pawn where the view says. */
  snap: boolean;
}

/** Hop duration for a walk of `steps` spaces: brisk when short, capped in total when long. */
export const stepMs = (steps: number) => Math.min(STEP_MS, Math.floor(WALK_MS / Math.max(1, steps)));

/**
 * The motion between the pawns as shown (`from`, where the last motion ends) and view `v`.
 * `lastN` is the newest log line already played; -1 before the first view.
 */
export function plan(from: readonly number[], v: Pick<View, 'log' | 'pos' | 'out'>, lastN: number): Motion {
  const latest = v.log.length ? v.log[v.log.length - 1].n : 0;
  const fresh = v.log.filter((e) => e.n > lastN);
  const snap = (): Motion => ({ roll: null, hops: [], end: 0, lastN: latest, snap: true });
  if (lastN < 0 || latest < lastN || fresh.length > MAX_FRESH || (fresh.length > 0 && fresh[0].n !== lastN + 1)) return snap();
  if (from.length !== v.pos.length) return snap();

  const cur = [...from];
  const hops: Hop[] = [];
  let t = 0;
  let roll: Motion['roll'] = null;
  // Salary lines per seat, to show the ones a walk or a flight did not already cross Start for.
  const salaries = new Map<number, number>();
  const crossed = new Map<number, number>();
  const glide = (seat: number, to: number, salary: boolean) => {
    hops.push({ seat, at: t, to, ms: GLIDE_MS, kind: 'glide', salary });
    if (salary) crossed.set(seat, (crossed.get(seat) ?? 0) + 1);
    t += GLIDE_MS;
    cur[seat] = to;
  };

  for (const e of fresh as Ev[]) {
    if (e.k === 'salary') salaries.set(e.s, (salaries.get(e.s) ?? 0) + 1);
    if (ROLLS.has(e.k) && e.d?.length === 2) {
      roll = { n: e.n, d: [...e.d] };
      t += ROLL_MS;
    }
    // A pawn walks even when the toll at the end bankrupts it, so everyone sees where it landed.
    if (WALKS.has(e.k) && e.d?.length === 2) {
      const steps = e.d[0] + e.d[1];
      const ms = stepMs(steps);
      for (let k = 1; k <= steps; k++) {
        const to = (cur[e.s] + k) % SPACES;
        hops.push({ seat: e.s, at: t, to, ms, kind: 'step', salary: to === START });
        if (to === START) crossed.set(e.s, (crossed.get(e.s) ?? 0) + 1);
        t += ms;
      }
      cur[e.s] = (cur[e.s] + steps) % SPACES;
    } else if (e.k === 'three') {
      glide(e.s, ISLAND, false);
    } else if (e.k === 'fly' && e.sp !== undefined) {
      glide(e.s, e.sp, e.sp <= cur[e.s] || e.sp === START);
    }
  }
  // Anything else that moved a pawn (a golden key: go to, go back, the island) glides there last.
  for (let s = 0; s < v.pos.length; s++) {
    if (v.out[s] || cur[s] === v.pos[s]) continue;
    glide(s, v.pos[s], (salaries.get(s) ?? 0) > (crossed.get(s) ?? 0));
  }
  return { roll, hops, end: t, lastN: latest, snap: false };
}

/**
 * Faces to show while the dice tumble: varied, never the same face twice in a row, and the last one
 * differs from the result so the settle reads as a change. Display only (Math.random is fine here:
 * the result itself is the server's).
 */
export function tumbleFaces(final: number, count: number, random: () => number = Math.random): number[] {
  const out: number[] = [];
  let prev = 0;
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    let f = prev;
    while (f === prev || (last && f === final)) f = 1 + Math.floor(random() * 6);
    out.push(f);
    prev = f;
  }
  return out;
}
