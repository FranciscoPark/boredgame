/**
 * Motion for money and deals: coins that fly from payer to receiver, +/- popups by the pawns, a wallet
 * toast for the viewer's own money, cash figures that count, and a signing card for purchases and
 * trades. Everything is decoration on top of the screen (pointer-events: none, aria-hidden): play never
 * waits for it. It is driven by the log lines in each new view (ui/motion.ts), so players and spectators
 * see the same thing, and nothing replays on load or reconnect.
 */
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { T } from '../../../ui/i18n.ts';
import { BANK, type View } from '../engine.ts';
import { BOARD, FUND } from '../engine/board.ts';
import { spaceName } from './Board.tsx';
import { CityFlag } from './Flag.tsx';
import { type Beat, type Deal, type Flow, type Party, readBeat, seenAfter } from './motion.ts';

/** How long a signing card stays (ms); the CSS timeline in styles.css fits inside it. */
export const DEAL_MS = 2800;
const FLIGHT_MS = 680;
const WALLET_MS = 2600;

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface WalletLine {
  id: string;
  amount: number;
  why: Flow['why'];
  /** The other side: a seat, the bank, the fund. */
  other: Party;
}

/** The viewer's own money in one beat, one line per reason and counterpart. */
export function walletLines(beat: Beat, me: number): WalletLine[] {
  if (me < 0) return [];
  const lines = new Map<string, WalletLine>();
  for (const f of beat.flows) {
    const sign = f.to === me ? 1 : f.from === me ? -1 : 0;
    if (!sign || f.from === f.to) continue;
    const other = sign > 0 ? f.from : f.to;
    const key = `${f.why}|${other}|${sign}`;
    const line = lines.get(key) ?? { id: `${f.n}-${key}`, amount: 0, why: f.why, other };
    line.amount += sign * f.amount;
    lines.set(key, line);
  }
  return [...lines.values()];
}

/**
 * Watches the view and plays what changed. Returns the layer for coins and popups (put it inside the
 * positioned root), the signing card to show and the wallet lines.
 */
export function useFx(v: View, me: number, root: RefObject<HTMLElement | null>, fmt: (n: number) => string) {
  const prev = useRef<View | null>(null);
  const seen = useRef(0);
  const layer = useRef<HTMLDivElement>(null);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [wallet, setWallet] = useState<WalletLine[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
  };
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    const before = prev.current;
    const last = seen.current;
    prev.current = v;
    seen.current = seenAfter(v);
    const beat = readBeat(before, v, last);
    // A hidden tab would bank every effect and play them all at once on return: drop them instead.
    if (!beat || (typeof document !== 'undefined' && document.hidden)) return;
    if (layer.current && root.current) fly(layer.current, root.current, beat, me, fmt, reduced());
    // The card showing stays; at most two wait behind it (the newest), so a fast run of deals never piles up.
    if (beat.deals.length) setDeals((q) => (q.length ? [q[0], ...[...q.slice(1), ...beat.deals].slice(-2)] : beat.deals.slice(-3)));
    const lines = walletLines(beat, me);
    if (lines.length) {
      setWallet((w) => [...w, ...lines].slice(-3));
      later(() => setWallet((w) => w.filter((x) => !lines.includes(x))), WALLET_MS);
    }
  }, [v]);

  const head = deals[0];
  useEffect(() => {
    if (!head) return;
    const id = setTimeout(() => setDeals((q) => q.slice(1)), DEAL_MS);
    return () => clearTimeout(id);
  }, [head]);

  return { layer, deal: head ?? null, wallet };
}

/* ---------------------------------------------------------------- coins and popups (plain DOM, no re-render) */

interface Pt {
  x: number;
  y: number;
}

function anchor(root: HTMLElement, box: DOMRect, p: Party): Pt | null {
  const el =
    p === 'bank'
      ? root.querySelector('[data-testid="mb-board"]')
      : p === 'fund'
        ? root.querySelector(`[data-testid="mb-cell-${FUND}"]`)
        : (root.querySelector(`[data-testid="mb-pawn-${p}"]`) ?? root.querySelector(`[data-testid="mb-cash-${p}"]`));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
}

/** 1 coin for small sums, up to 5 for big ones. */
const coinCount = (a: number) => Math.max(1, Math.min(5, Math.floor(Math.log10(Math.max(1, a))) + 1));

function fly(layer: HTMLElement, root: HTMLElement, beat: Beat, me: number, fmt: (n: number) => string, still: boolean) {
  const box = layer.getBoundingClientRect();
  const points = new Map<Party, Pt | null>();
  const at = (p: Party) => {
    if (!points.has(p)) points.set(p, anchor(root, box, p));
    return points.get(p)!;
  };
  const pops = new Map<string, { party: Party; amount: number; delay: number; mine: boolean }>();
  const pop = (party: Party, amount: number, delay: number) => {
    if (party === 'bank') return;
    const key = `${party}|${Math.sign(amount)}`;
    const p = pops.get(key) ?? { party, amount: 0, delay, mine: party === me };
    p.amount += amount;
    p.delay = Math.max(p.delay, delay);
    pops.set(key, p);
  };
  beat.flows.forEach((f, i) => {
    const delay = i * 140;
    const a = at(f.from);
    const b = at(f.to);
    if (a && b && !still) coins(layer, a, b, f.amount, delay);
    pop(f.from, -f.amount, delay);
    pop(f.to, f.amount, still ? delay : delay + FLIGHT_MS - 120);
  });
  const stack = new Map<string, number>();
  for (const p of pops.values()) {
    const pt = at(p.party);
    if (!pt || !p.amount) continue;
    const k = String(p.party);
    const row = stack.get(k) ?? 0;
    stack.set(k, row + 1);
    popup(layer, pt, row, p.amount, fmt, p.mine, p.party === 'fund', p.delay, still);
  }
}

function coins(layer: HTMLElement, a: Pt, b: Pt, amount: number, delay: number) {
  const n = coinCount(amount);
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const lift = Math.min(140, 30 + dist * 0.3);
  for (let k = 0; k < n; k++) {
    const el = document.createElement('i');
    el.className = 'mb-coin';
    layer.appendChild(el);
    const jx = (k - (n - 1) / 2) * 7;
    const mx = (a.x + b.x) / 2 + jx;
    const my = Math.min(a.y, b.y) - lift - k * 4;
    const at = (x: number, y: number, s: number) => `translate(${x}px, ${y}px) scale(${s})`;
    const anim = el.animate(
      [
        { transform: at(a.x, a.y, 0.4), opacity: 0 },
        { transform: at(a.x + jx, a.y - 8, 1), opacity: 1, offset: 0.14 },
        { transform: at(mx, my, 1.15), opacity: 1, offset: 0.55 },
        { transform: at(b.x, b.y, 0.8), opacity: 1, offset: 0.92 },
        { transform: at(b.x, b.y, 0.3), opacity: 0 },
      ],
      { duration: FLIGHT_MS, delay: delay + k * 60, easing: 'cubic-bezier(0.35, 0.1, 0.35, 1)', fill: 'both' },
    );
    anim.onfinish = anim.oncancel = () => el.remove();
  }
}

function popup(layer: HTMLElement, at: Pt, row: number, amount: number, fmt: (n: number) => string, mine: boolean, fund: boolean, delay: number, still: boolean) {
  const el = document.createElement('span');
  el.className = `mb-pop ${amount > 0 ? 'up' : 'down'}${mine ? ' me' : ''}${fund ? ' fund' : ''}`;
  el.textContent = `${amount > 0 ? '+' : '−'}${fmt(Math.abs(amount))}`;
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y - row * 22}px`;
  layer.appendChild(el);
  const up = (y: number, s = 1) => `translate(-50%, ${y}%) scale(${s})`;
  const frames = still
    ? [{ opacity: 0, transform: up(-120) }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.85 }, { opacity: 0, transform: up(-120) }]
    : [
        { opacity: 0, transform: up(-40, 0.6) },
        { opacity: 1, transform: up(-120, 1.15), offset: 0.14 },
        { opacity: 1, transform: up(-140, 1), offset: 0.3 },
        { opacity: 1, transform: up(-170, 1), offset: 0.78 },
        { opacity: 0, transform: up(-230, 0.95) },
      ];
  const anim = el.animate(frames, { duration: mine ? 1800 : 1500, delay, easing: 'ease-out', fill: 'both' });
  anim.onfinish = anim.oncancel = () => el.remove();
}

/* ---------------------------------------------------------------- counting figures */

/** The number to show for `value`: it runs from the old figure to the new one instead of jumping. */
export function useCount(value: number, ms = 700): number {
  const [shown, setShown] = useState(value);
  const now = useRef(value);
  useEffect(() => {
    const from = now.current;
    if (from === value) return;
    if (reduced() || document.hidden) {
      now.current = value;
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const x = Math.round(from + (value - from) * (1 - (1 - p) ** 3));
      now.current = x;
      setShown(x);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // Interrupted mid-count: now.current holds the figure on screen, and the next count starts from there.
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/** A player's cash in the ledger: counts, flashes, and shows the change for a moment. */
export function Cash({ seat, value, fmt }: { seat: number; value: number; fmt: (n: number) => string }) {
  const shown = useCount(value);
  const last = useRef(value);
  const [delta, setDelta] = useState<{ d: number; k: number } | null>(null);
  useEffect(() => {
    const d = value - last.current;
    last.current = value;
    if (!d) return;
    setDelta({ d, k: performance.now() });
    const id = setTimeout(() => setDelta(null), 1600);
    return () => clearTimeout(id);
  }, [value]);
  return (
    <strong className={`mb-cash-fig ${delta ? (delta.d > 0 ? 'up' : 'down') : ''}`} data-testid={`mb-cash-${seat}`} data-value={value}>
      {delta && (
        <small key={delta.k} className="mb-delta" aria-hidden="true">
          {delta.d > 0 ? '+' : '−'}
          {fmt(Math.abs(delta.d))}
        </small>
      )}
      {fmt(shown)}
    </strong>
  );
}

/* ---------------------------------------------------------------- the stage over the board centre */

const SIGS = [
  'M4 24 C 12 2, 22 4, 18 22 S 30 30, 38 12 S 50 6, 52 20 S 64 28, 70 12 C 74 4, 80 26, 90 18 S 104 8, 116 15',
  'M6 18 C 16 30, 20 2, 30 14 S 38 28, 46 10 C 50 2, 56 30, 64 16 S 78 6, 84 20 S 100 24, 114 8',
  'M4 20 C 10 8, 18 8, 22 20 S 28 28, 34 14 L 40 22 C 48 4, 56 4, 60 20 S 74 26, 82 12 S 98 22, 116 18',
];

function Signature({ seat, name, step }: { seat: number; name: string; step: number }) {
  return (
    <span className={`mb-sig seat-${seat}`} style={{ '--step': step } as CSSProperties}>
      <svg viewBox="0 0 120 32" aria-hidden="true">
        <path pathLength={1} d={SIGS[seat % SIGS.length]} />
      </svg>
      <small>{name}</small>
    </span>
  );
}

/** The card's lifetime, for its fade-out (styles.css). */
const life = { '--life': `${DEAL_MS}ms` } as CSSProperties;

function Deed({ d, v, t, fmt }: { d: Deal; v: View; t: T; fmt: (n: number) => string }) {
  const name = (s: number) => (s === BANK ? t('marble.bank') : (v.names[s] ?? ''));
  const city = (c: number) => (
    <span key={c} className="mb-chip static">
      <span className={`mb-swatch g${BOARD[c].group}`} />
      <CityFlag i={c} t={t} />
      {spaceName(c, t)}
    </span>
  );
  if (d.kind === 'buy') {
    const c = d.toA[0];
    return (
      <div className="mb-deed buy" style={life} data-testid="mb-deed" data-kind="buy" data-space={c}>
        <span className={`mb-band g${BOARD[c].group}`} />
        <p className="mb-deed-kicker">{t('marble.fx.deed')}</p>
        <h4>
          <CityFlag i={c} t={t} /> {spaceName(c, t)} <small>{BOARD[c].code}</small>
        </h4>
        <p className="mb-deed-terms">
          {t('marble.bank')} → {name(d.a)} · {fmt(d.cash)}
        </p>
        <div className="mb-deed-sigs">
          <Signature seat={d.a} name={name(d.a)} step={0} />
        </div>
        <span className="mb-stamp">{t('marble.fx.sold')}</span>
      </div>
    );
  }
  const side = (who: number, cities: number[], cash: number) => (
    <div className="mb-deed-side">
      <span className="mb-deed-gets">{t('marble.fx.gets', { name: name(who) })}</span>
      <div className="mb-chips">
        {cities.map(city)}
        {cash > 0 && <span className="mb-chip static">{t('marble.t.cashLine', { a: fmt(cash) })}</span>}
      </div>
    </div>
  );
  return (
    <div className="mb-deed trade" style={life} data-testid="mb-deed" data-kind="trade">
      <p className="mb-deed-kicker">{t('marble.fx.contract')}</p>
      <h4>
        {name(d.a)} ⇄ {name(d.b)}
      </h4>
      <div className="mb-deed-cols">
        {side(d.a, d.toA, -d.cash)}
        {side(d.b, d.toB, d.cash)}
      </div>
      <div className="mb-deed-sigs">
        <Signature seat={d.a} name={name(d.a)} step={0} />
        <Signature seat={d.b} name={name(d.b)} step={1} />
      </div>
      <span className="mb-stamp">{t('marble.fx.done')}</span>
    </div>
  );
}

/** Over the board centre: the wallet toast (top) and the signing card (middle). On a phone the toast is
 * docked at the foot of the screen instead: it is portalled to <body>, because the board is a size
 * container and would otherwise be the box a fixed element is placed in. */
export function Stage({ deal, wallet, v, t, fmt }: { deal: Deal | null; wallet: WalletLine[]; v: View; t: T; fmt: (n: number) => string }) {
  const other = (p: Party) => (p === 'bank' ? t('marble.bank') : p === 'fund' ? t('marble.theFund') : (v.names[p] ?? ''));
  const lines = (where: 'board' | 'dock') => (
    <div className={`mb-wallet ${where}`} data-testid={`mb-wallet-${where}`} aria-hidden="true">
      {wallet.map((w) => (
        <div key={w.id} className={`mb-wallet-line ${w.amount > 0 ? 'up' : 'down'}`}>
          <i className="mb-coin still" />
          <strong>
            {w.amount > 0 ? '+' : '−'}
            {fmt(Math.abs(w.amount))}
          </strong>
          <span>{t(w.amount > 0 ? 'marble.fx.got' : 'marble.fx.paid', { why: t(`marble.fx.${w.why}`), name: other(w.other) })}</span>
        </div>
      ))}
    </div>
  );
  if (!deal && !wallet.length) return null;
  return (
    <div className="mb-stage" aria-hidden="true">
      {wallet.length > 0 && lines('board')}
      {wallet.length > 0 && typeof document !== 'undefined' && createPortal(lines('dock'), document.body)}
      {deal && <Deed key={deal.n} d={deal} v={v} t={t} fmt={fmt} />}
    </div>
  );
}

/** The charity fund figure: counts in its own small component so the whole screen does not re-render per frame. */
export function Fund({ value, t, fmt }: { value: number; t: T; fmt: (n: number) => string }) {
  const shown = useCount(value);
  return (
    <p className="mb-fund" data-testid="mb-fund" data-value={value}>
      {t('marble.fund', { a: fmt(shown) })}
    </p>
  );
}
