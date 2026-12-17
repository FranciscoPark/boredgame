/**
 * The pawns, as one layer over the board's grid, and the clock that plays a move (ui/walk.ts):
 * the dice tumble, then the pawn hops space by space. Each pawn stands just inside the ring, against
 * the inner edge of its space, so it never covers the city's code, price, flag or owner marks; on a
 * corner it stands inside the corner. Pawns sharing a space fan out two abreast in rows toward the
 * middle (three abreast in a corner), so all six stay visible.
 *
 * While a move plays, the board carries data-moving="<seat>"; when it ends the board fires a
 * `mb-settled` event (bubbling). Other layers can wait for it before showing what happened on arrival.
 */
import { type CSSProperties, type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { T } from '../../../ui/i18n.ts';
import type { View } from '../engine.ts';
import { START, isCorner } from '../engine/board.ts';
import { cellPlace } from './Board.tsx';
import { type Hop, ROLL_MS, plan } from './walk.ts';
import './tokens.css';

/* ---------------------------------------------------------------- the dice clock (shared with Dice) */

/** The roll the dice are tumbling for: `n` is its log line, `until` when it settles (performance.now()). */
let rolling: { n: number; until: number } = { n: -1, until: 0 };
const listeners = new Set<() => void>();
function startRoll(n: number) {
  rolling = { n, until: performance.now() + ROLL_MS };
  for (const l of listeners) l();
}
/** The current roll, for Dice: tumbling while performance.now() < until. */
const subscribeRoll = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const readRoll = () => rolling;
export function useRollClock(): { n: number; until: number } {
  return useSyncExternalStore(subscribeRoll, readRoll, readRoll);
}

/** True when the viewer asked for less motion: moves and rolls then show at once. */
const lessMotion = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const subscribeMotion = (cb: () => void) => {
  lessMotion?.addEventListener('change', cb);
  return () => lessMotion?.removeEventListener('change', cb);
};
const readMotion = () => !!lessMotion?.matches;
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, readMotion, () => false);
}

/* ---------------------------------------------------------------- playing a move */

interface Shown {
  pos: number[];
  /** The hop each pawn is on (for its duration and arc); null when it is not moving. */
  hop: (Hop | null)[];
  /** The pawn walking now, or -1. */
  moving: number;
  /** Bumped each time a pawn reaches or passes Start with the salary paid (the Start space glows). */
  salary: number;
}

function useMoves(v: View, board: RefObject<HTMLElement | null>): Shown {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<Shown>(() => ({ pos: [...v.pos], hop: v.pos.map(() => null), moving: -1, salary: 0 }));
  const clock = useRef({ lastN: -1, round: v.round, target: [...v.pos], timers: [] as ReturnType<typeof setTimeout>[] });
  const latest = v.log.length ? v.log[v.log.length - 1].n : 0;

  // A layout effect, so the dice start tumbling before the new view is ever painted (no flash of the result).
  useLayoutEffect(() => {
    const c = clock.current;
    // A rematch starts the log over; its line numbers may still run on from the old game's, so the round tells.
    if (v.round < c.round) c.lastN = -1;
    c.round = v.round;
    const m = plan(c.target, v, c.lastN);
    c.lastN = m.lastN;
    if (m.roll && !reduced) startRoll(m.roll.n);
    const settle = () => {
      c.timers.forEach(clearTimeout);
      c.timers = [];
      board.current?.removeAttribute('data-moving');
      board.current?.dispatchEvent(new CustomEvent('mb-settled', { bubbles: true }));
    };
    if (m.snap || reduced || !m.hops.length) {
      c.target = [...v.pos];
      // A line that moved no pawn (a purchase, a toll) lets a move already playing finish.
      if (!m.snap && !reduced && c.timers.length) return;
      settle();
      setShown((s) => ({ ...s, pos: [...v.pos], hop: v.pos.map(() => null), moving: -1 }));
      return;
    }
    // A new move: finish the one playing at once, then play this one from where it ended.
    c.timers.forEach(clearTimeout);
    c.timers = [];
    const from = c.target;
    c.target = [...v.pos];
    setShown((s) => ({ ...s, pos: [...from], hop: from.map(() => null), moving: -1 }));
    board.current?.setAttribute('data-moving', String(m.hops[0].seat));
    for (const h of m.hops) {
      c.timers.push(
        setTimeout(() => {
          setShown((s) => {
            const pos = [...s.pos];
            const hop = [...s.hop];
            pos[h.seat] = h.to;
            hop[h.seat] = h;
            return { pos, hop, moving: h.seat, salary: h.salary ? s.salary + 1 : s.salary };
          });
        }, h.at),
      );
    }
    c.timers.push(
      setTimeout(() => {
        settle();
        setShown((s) => ({ ...s, pos: [...c.target], hop: s.hop.map(() => null), moving: -1 }));
      }, m.end + 40),
    );
    // Only a new log line or a reseat plays anything; v itself changes on every view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest, v.pos.join(','), reduced]);

  useEffect(() => () => clock.current.timers.forEach(clearTimeout), []);
  return shown;
}

/* ---------------------------------------------------------------- the layer */

/** Where each pawn stands within its space: a column offset (in pawn steps) and a row (toward the middle). */
function slots(shown: Shown, v: View): Map<number, { c: number; r: number; crowd?: boolean }> {
  const out = new Map<number, { c: number; r: number; crowd?: boolean }>();
  const groups = new Map<number, number[]>();
  shown.pos.forEach((p, s) => {
    // A bankrupt pawn leaves the board, after the walk that bankrupted it.
    if (v.out[s] && s !== shown.moving) return;
    // A pawn on its way stands alone in the middle of each space it crosses: the others keep still.
    if (s === shown.moving) return void out.set(s, { c: 0, r: 0 });
    groups.set(p, [...(groups.get(p) ?? []), s]);
  });
  for (const [p, seats] of groups) {
    // Yours stands in the front row (closest to the space), then the rest in seat order; in a corner's
    // row of three it takes the middle, so its ring never hides a neighbour's number.
    seats.sort((a, b) => (a === v.me ? -1 : b === v.me ? 1 : a - b));
    const cols = isCorner(p) ? 3 : 2;
    if (cols === 3 && seats[0] === v.me && seats.length > 2) [seats[0], seats[1]] = [seats[1], seats[0]];
    seats.forEach((s, k) => {
      const r = Math.floor(k / cols);
      const inRow = Math.min(cols, seats.length - r * cols);
      // More than three in a corner stand a little smaller, so the stack keeps clear of the board's edge and the corner's name.
      out.set(s, { c: (k % cols) - (inRow - 1) / 2, r, crowd: cols === 3 && seats.length > 3 });
    });
  }
  return out;
}

/** What a pawn's position depends on: when it changes, the pawn is measured again (and hops there from where it stood). */
const placeKey = (pos: number, at: { c: number; r: number }, hop: Hop | null) => `${pos} ${at.c} ${at.r} ${hop ? `${hop.seat}.${hop.at}.${hop.to}` : '-'}`;

/**
 * The pawns' hops, played the FLIP way for the whole layer at once: after a commit that moved pawns, stop their
 * hops still playing (writes), measure the board and those pawns (reads: one layout for all of them), then
 * start each hop from where it stood (writes). Measuring pawn by pawn would force a layout per pawn, since
 * stopping one pawn's hop invalidates the layout the previous pawn's measure just paid for. The hops are stopped
 * through the Animation objects kept here, not element.getAnimations(), which itself forces a style and layout pass.
 *
 * Nothing is measured on the first draw or before the board has a size: there is no earlier position to hop
 * from, so the first measure waits for the next frame, when the browser lays the page out anyway.
 */
function useHops(layer: RefObject<HTMLElement | null>, nodes: RefObject<Map<number, HTMLElement>>, keys: Map<number, string>, hops: (Hop | null)[], reduced: boolean) {
  /** Where each pawn stood last, relative to the board and in board widths (so a resize never throws it). */
  const last = useRef(new Map<number, { x: number; y: number }>());
  /** The key each pawn was last placed for. */
  const placed = useRef(new Map<number, string>());
  /** Pawns waiting for their first measure (next frame). */
  const pending = useRef(new Set<number>());
  /** The hop each pawn is playing, to stop it without asking the element (getAnimations() forces a style and layout pass). */
  const playing = useRef(new Map<number, Animation>());
  const frame = useRef(0);
  /** Waiting for the board to get a size, when it had none at the first measure. */
  const sized = useRef<ResizeObserver | null>(null);

  useLayoutEffect(() => {
    const moved: number[] = [];
    for (const [s, k] of keys) if (placed.current.get(s) !== k) moved.push(s);
    for (const s of placed.current.keys()) if (!keys.has(s)) (placed.current.delete(s), last.current.delete(s), pending.current.delete(s), playing.current.delete(s));
    if (!moved.length) return;
    for (const s of moved) placed.current.set(s, keys.get(s)!);
    // Writes first: stop the hops still playing, so each pawn is measured where it really stands.
    for (const s of moved) {
      playing.current.get(s)?.cancel();
      playing.current.delete(s);
    }
    if (reduced) {
      // No hops to play: nothing to measure either (the first move after motion is allowed again snaps).
      for (const s of moved) last.current.delete(s);
      return;
    }
    const known = moved.filter((s) => last.current.has(s));
    for (const s of moved) if (!last.current.has(s)) pending.current.add(s);
    const measurePending = () => {
      frame.current = 0;
      const box = layer.current?.getBoundingClientRect();
      if (!box?.width) {
        // No size yet (hidden, or not laid out): measure when the board gets one, after that layout (cheap reads).
        if (layer.current && !sized.current) {
          const ro = new ResizeObserver(() => {
            if (!layer.current?.getBoundingClientRect().width) return;
            ro.disconnect();
            sized.current = null;
            measurePending();
          });
          ro.observe(layer.current);
          sized.current = ro;
        }
        return;
      }
      for (const s of pending.current) {
        const node = nodes.current.get(s);
        if (!node) continue;
        const rect = node.getBoundingClientRect();
        last.current.set(s, { x: (rect.left - box.left) / box.width, y: (rect.top - box.top) / box.width });
      }
      pending.current.clear();
    };
    if (pending.current.size && !frame.current) frame.current = requestAnimationFrame(measurePending);
    if (!known.length) return;
    // Reads: the board and every moved pawn, in one go.
    const box = layer.current?.getBoundingClientRect();
    if (!box?.width) {
      for (const s of known) (last.current.delete(s), pending.current.add(s));
      if (!frame.current) frame.current = requestAnimationFrame(measurePending);
      return;
    }
    const plays: { s: number; node: HTMLElement; dx: number; dy: number; h: number; hop: Hop | null }[] = [];
    for (const s of known) {
      const node = nodes.current.get(s);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const at = { x: (rect.left - box.left) / box.width, y: (rect.top - box.top) / box.width };
      const prev = last.current.get(s)!;
      last.current.set(s, at);
      const dx = (prev.x - at.x) * box.width;
      const dy = (prev.y - at.y) * box.width;
      if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) plays.push({ s, node, dx, dy, h: rect.height, hop: hops[s] });
    }
    // Writes: each hop from where the pawn stood.
    for (const { s, node, dx, dy, h, hop } of plays) {
      const glide = hop?.kind === 'glide';
      const lift = h * (glide ? 1.6 : 0.5);
      const a = node.animate(
        [
          { transform: `translate(${dx}px, ${dy}px)` },
          { transform: `translate(${dx / 2}px, ${dy / 2 - lift}px) scale(${glide ? 1.3 : 1.12})`, offset: 0.5 },
          { transform: 'none' },
        ],
        { duration: hop ? hop.ms : 220, easing: glide ? 'cubic-bezier(0.3, 0, 0.3, 1)' : 'ease-out' },
      );
      playing.current.set(s, a);
      a.onfinish = () => playing.current.get(s) === a && playing.current.delete(s);
    }
  });

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      sized.current?.disconnect();
    },
    [],
  );
}

export function Tokens({ view: v, t }: { view: View; t: T }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const board = useRef<HTMLElement | null>(null);
  const nodes = useRef(new Map<number, HTMLElement>());
  /** One ref callback per seat, kept across renders, so React attaches each pawn once. */
  const refs = useRef(new Map<number, (el: HTMLElement | null) => () => void>());
  const refFor = (s: number) => {
    let f = refs.current.get(s);
    if (!f) {
      f = (el) => {
        if (el) nodes.current.set(s, el);
        return () => {
          if (nodes.current.get(s) === el) nodes.current.delete(s);
        };
      };
      refs.current.set(s, f);
    }
    return f;
  };
  useLayoutEffect(() => {
    board.current = anchor.current?.closest<HTMLElement>('.mb-board') ?? null;
  }, []);
  const reduced = useReducedMotion();
  const shown = useMoves(v, board);
  const place = slots(shown, v);
  const keys = new Map<number, string>();
  for (const [s, at] of place) keys.set(s, placeKey(shown.pos[s], at, shown.hop[s]));
  useHops(board, nodes, keys, shown.hop, reduced);
  return (
    <>
      <span ref={anchor} hidden />
      {shown.salary > 0 && <span key={shown.salary} className="mb-salary" style={{ gridRow: cellPlace(START).row, gridColumn: cellPlace(START).col }} aria-hidden="true" />}
      {v.names.map((name, s) => {
        const at = place.get(s);
        if (!at) return null;
        return <Token key={s} nodeRef={refFor(s)} seat={s} name={s === v.me ? `${name} (${t('lobby.you')})` : name} pos={shown.pos[s]} c={at.c} r={at.r} crowd={!!at.crowd} mine={s === v.me} now={s === v.current} moving={s === shown.moving} />;
      })}
    </>
  );
}

function Token({ nodeRef, seat, name, pos, c, r, crowd, mine, now, moving }: { nodeRef: (el: HTMLElement | null) => () => void; seat: number; name: string; pos: number; c: number; r: number; crowd: boolean; mine: boolean; now: boolean; moving: boolean }) {
  const { row, col, side } = cellPlace(pos);
  const corner = isCorner(pos);
  return (
    <i
      ref={nodeRef}
      className={`mb-tok seat-${seat} side-${side} ${corner ? 'corner' : ''} ${crowd ? 'crowd' : ''} ${mine ? 'mine' : ''} ${now ? 'now' : ''} ${moving ? 'moving' : ''}`}
      style={{ gridRow: row, gridColumn: col, '--c': c, '--r': r } as CSSProperties}
      title={name}
      aria-hidden="true"
      data-testid={`mb-pawn-${seat}`}
      data-pos={pos}
    >
      {seat + 1}
    </i>
  );
}
