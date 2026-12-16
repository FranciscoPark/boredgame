/**
 * Chips you can see: the pile on the card on offer, your own chips, and the motion between them.
 *
 * Everything here is display only, driven by the views the server already sends. A pass is a view
 * where the same card is still on offer with one chip more on it; a take is a view where the card
 * that was on offer is gone and `last` says who took it. Only a change seen while the screen is
 * open plays: the first view after a load or a reconnect just draws the table as it is. The flying
 * pieces sit on a layer that ignores the pointer and is hidden from screen readers, so play never
 * waits for them. With prefers-reduced-motion nothing travels: the pile and the counts just update.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { num } from '../../ui/number.ts';
import type { View } from './engine.ts';

/** Chips drawn one by one up to this many (three stacks of four); above it the compact stack with a number. */
export const DRAWN_MAX = 12;
const PER_STACK = 4;
const FLIGHT_MS = 560;
/** Most chips drawn flying from the pile to a taker; the rest arrive with the count. */
const FLY_MAX = 6;

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A pile of chip tokens: stacks of four side by side, up to DRAWN_MAX, or one stack with the count
 * on top when there are more. `arriving` marks the newest chip, which pops in when the flying one lands.
 */
export function Pile({ n, label, testid, arriving = false, size = 'md' }: { n: number; label: string; testid?: string; arriving?: boolean; size?: 'md' | 'sm' }) {
  const compact = n > DRAWN_MAX;
  const drawn = compact ? PER_STACK + 1 : n;
  const stacks: number[][] = [];
  for (let i = 0; i < drawn; i++) {
    const s = compact ? 0 : Math.floor(i / PER_STACK);
    (stacks[s] ??= []).push(i);
  }
  return (
    <span className={`nt-pile ${size} ${compact ? 'compact' : ''} ${n === 0 ? 'empty' : ''}`} role="img" aria-label={label} data-testid={testid} data-count={n}>
      {n === 0 && <span className="nt-token ghost" />}
      {stacks.map((stack, s) => (
        <span key={s} className="nt-stack">
          {stack.map((i, h) => (
            <span key={i} className={`nt-token ${arriving && !compact && i === n - 1 ? 'arriving' : ''}`} style={{ zIndex: h + 1 }}>
              {compact && i === drawn - 1 ? n : null}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

interface Pt {
  x: number;
  y: number;
}

const centre = (el: Element | null, box: DOMRect): Pt | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
};

/** Where a seat's chips are on screen: your own pile for you, the chip by your name for everyone else. */
const seatChips = (root: HTMLElement, seat: number, me: number) =>
  (seat === me ? root.querySelector('[data-testid="nt-my-pile"]') : null) ?? root.querySelector(`[data-testid="nt-chips-${seat}"]`);

function fly(layer: HTMLElement, cls: string, from: Pt, to: Pt, delay: number, content?: string): Animation {
  const el = document.createElement('span');
  el.className = cls;
  if (content) el.textContent = content;
  layer.appendChild(el);
  const lift = Math.min(90, Math.hypot(to.x - from.x, to.y - from.y) / 3);
  const at = (p: Pt, dy = 0, scale = 1) => `translate(${p.x}px, ${p.y + dy}px) translate(-50%, -50%) scale(${scale})`;
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const anim = el.animate(
    [
      { transform: at(from), opacity: 0 },
      { transform: at(from, 0, 1.1), opacity: 1, offset: 0.12 },
      { transform: at(mid, -lift, 1.15), opacity: 1, offset: 0.5 },
      { transform: at(to, 0, 1), opacity: 1 },
    ],
    { duration: FLIGHT_MS, delay, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'both' },
  );
  anim.addEventListener('finish', () => el.remove());
  anim.addEventListener('cancel', () => el.remove());
  return anim;
}

/** What the screen should hold back while chips are in the air. */
export interface ChipFx {
  /** The pot's newest chip is the one flying in: draw it as arriving. */
  arriving: boolean;
  /** A taker's chip count before the pile lands, shown until it does: seat and count. */
  lag: { seat: number; chips: number } | null;
}

/**
 * Watches the views and flies chips: one from the passer to the pile on a pass; the pile and the card
 * to the taker on a take. Returns the layer to render inside `root` and what to hold back meanwhile.
 */
export function useChipFx(view: View, me: number, root: RefObject<HTMLElement | null>) {
  const layer = useRef<HTMLDivElement>(null);
  const prev = useRef<View | null>(null);
  // Where the pile and the card on offer were last drawn: by the time a take is seen they are gone.
  const spots = useRef<{ pot: DOMRect | null; card: DOMRect | null }>({ pot: null, card: null });
  const [fx, setFx] = useState<ChipFx>({ arriving: false, lag: null });
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
  };
  /** Run `fn` once, when the flight lands (or after `ms` at the latest, should the animation never finish). */
  const landed = (anim: Animation, fn: () => void, ms: number) => {
    let done = false;
    const once = () => {
      if (!done) (done = true), fn();
    };
    anim.addEventListener('finish', once);
    anim.addEventListener('cancel', once);
    later(once, ms);
  };
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  // A layout effect, so the held-back state is in place before the new view is painted.
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = view;
    const box = root.current?.getBoundingClientRect();
    const was = spots.current;
    const keep = () => {
      const r = root.current;
      spots.current = {
        pot: r?.querySelector('[data-testid="nt-pot-pile"]')?.getBoundingClientRect() ?? null,
        card: r?.querySelector('[data-testid="nt-card"]')?.getBoundingClientRect() ?? null,
      };
    };
    if (!before || !box || !root.current || !layer.current || (typeof document !== 'undefined' && document.hidden)) return keep();
    const last = view.last;
    const passed = last?.kind === 'pass' && before.card !== null && view.card === before.card && view.pot === before.pot + 1;
    const took = last?.kind === 'take' && before.card !== null && view.card === null && last.card === before.card;
    if ((!passed && !took) || reduced()) return keep();
    const r = root.current;
    const l = layer.current;
    if (passed) {
      const from = seatChips(r, last.seat, me);
      const to = centre(r.querySelector('[data-testid="nt-pot-pile"] .nt-token:last-child') ?? r.querySelector('[data-testid="nt-pot-pile"]'), box);
      const start = centre(from, box);
      if (start && to) {
        const anim = fly(l, 'nt-fly-chip', start, to, 0);
        setFx((f) => ({ ...f, arriving: true }));
        // The CSS pop (styles.css) starts as the chip lands and takes 240 ms.
        landed(anim, () => later(() => setFx((f) => ({ ...f, arriving: false })), 300), 4000);
      }
    } else {
      const seat = last.seat;
      const target = centre(seatChips(r, seat, me), box);
      const potAt = was.pot && { x: was.pot.left + was.pot.width / 2 - box.left, y: was.pot.top + was.pot.height / 2 - box.top };
      const cardAt = was.card && { x: was.card.left + was.card.width / 2 - box.left, y: was.card.top + was.card.height / 2 - box.top };
      const runs = centre(r.querySelector(`[data-testid="nt-player-${seat}"] .nt-runs`) ?? r.querySelector(`[data-testid="nt-player-${seat}"]`), box);
      if (cardAt && runs) fly(l, 'nt-fly-card', cardAt, runs, 0, num(-last.card));
      const n = Math.min(FLY_MAX, before.pot);
      if (potAt && target && n > 0) {
        let lastChip: Animation | null = null;
        for (let i = 0; i < n; i++) lastChip = fly(l, 'nt-fly-chip', { x: potAt.x + (i % 3) * 6 - 6, y: potAt.y - i * 3 }, target, 60 + i * 70);
        // The taker's count goes up when the chips land, where it can be seen (yours, or everyone's when open).
        const shown = seat === me ? before.myChips : (before.chips?.[seat] ?? null);
        if (shown !== null && lastChip) {
          setFx((f) => ({ ...f, lag: { seat, chips: shown } }));
          landed(lastChip, () => setFx((f) => ({ ...f, lag: null })), 4000);
        }
      }
    }
    keep();
  }, [view]);

  return { layer, fx };
}
