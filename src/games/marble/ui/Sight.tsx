/**
 * The arrival card: when a pawn stops on a city, a postcard of one of that city's sights pops up in the
 * middle of the board, for everyone at the table. It waits until the pawn has walked there (mb-settled, as
 * the arrival effects in ui/Fx.tsx do), closes by itself after a couple of seconds or on a tap, and only
 * covers the board's centre (the dice and the last line), never the buttons beside or below the board, so
 * play never waits for it. Which photo: ui/sights.ts. The picture is fetched while the pawn walks.
 */
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import type { T } from '../../../ui/i18n.ts';
import type { Arrival, View } from '../engine.ts';
import { ARRIVAL_WAIT_MS } from './Fx.tsx';
import { CityFlag, countryName } from './Flag.tsx';
import { spaceName } from './Board.tsx';
import { plan } from './walk.ts';
import { type SightCredit, arrivalKey, loadSights, preloadSight, sightOf } from './sights.ts';
import './sight.css';

/** How long the card stays (ms) unless tapped away; the CSS timeline in sight.css fits inside it. */
export const SIGHT_MS = 2800;
/** Its exit, at the end of SIGHT_MS or after a tap. */
const OUT_MS = 260;

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface Shown {
  key: string;
  arrival: Arrival;
  url: string;
  credit: SightCredit | undefined;
}

/**
 * Watches the view for a new arrival (State.arrival) and returns the card to show. The first view (a load, a
 * reconnect) shows nothing: only arrivals seen happening do. `busy` (a signing card on the board) closes it.
 */
export function useSight(v: View, root: RefObject<HTMLElement | null>, busy: boolean) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [hold, setHold] = useState(false);
  const last = useRef<string | null | undefined>(undefined);
  const busyNow = useRef(busy);
  busyNow.current = busy;
  /** The arrival waiting for its walk to end: the newest log line when it came, and how to drop it. */
  const pending = useRef<{ n: number; cancel: () => void } | null>(null);
  const prev = useRef<View | null>(null);
  const latest = v.log.at(-1)?.n ?? 0;

  // A new move while an arrival still waits for its walk: the pawn layer jumps that walk to its end without
  // mb-settled, and showing the old city now, over someone else's move, would mislead. Drop it.
  useEffect(() => {
    const before = prev.current;
    prev.current = v;
    const p = pending.current;
    if (!p || !before || p.n === latest) return;
    if (plan(before.pos, v, before.log.at(-1)?.n ?? 0).hops.length) p.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest]);

  useEffect(() => {
    const a = v.arrival ?? null;
    const key = a ? arrivalKey(a) : null;
    const first = last.current === undefined;
    if (key === last.current) return;
    last.current = key;
    if (first || !a || !key || (typeof document !== 'undefined' && document.hidden)) return;
    const sight = sightOf(a);
    if (!sight) return;
    pending.current?.cancel();
    let cancelled = false;
    let unhook = () => {};
    const cancel = () => {
      cancelled = true;
      unhook();
      if (pending.current?.cancel === cancel) pending.current = null;
    };
    const board = root.current?.querySelector<HTMLElement>('[data-testid="mb-board"]');
    // The walk is playing (the pawn layer set data-moving before this effect ran): fetch the picture now,
    // show the card when the pawn gets there.
    let settled = !board?.hasAttribute('data-moving') || reduced();
    let ready: Shown | null = null;
    const show = () => {
      if (cancelled || !settled || !ready) return;
      pending.current = pending.current?.cancel === cancel ? null : pending.current;
      // A signing card holds the board's centre: this arrival goes without its photo rather than flash by.
      if (busyNow.current) return;
      setLeaving(false);
      setHold(false);
      setShown(ready);
    };
    loadSights().then(
      (book) => {
        const url = book.urls[sight.file];
        if (!url) return; // a city without photos yet (one the board has just gained): no card
        preloadSight(url);
        ready = { key, arrival: a, url, credit: book.credits[sight.file] };
        show();
      },
      () => {},
    );
    pending.current = { n: latest, cancel };
    if (!settled && board) {
      const go = () => {
        unhook();
        settled = true;
        show();
      };
      const timer = setTimeout(go, ARRIVAL_WAIT_MS);
      board.addEventListener('mb-settled', go);
      unhook = () => {
        board.removeEventListener('mb-settled', go);
        clearTimeout(timer);
      };
    }
    // Only a new arrival matters; the view changes on every action. The wait outlives this effect on purpose
    // (it ends on mb-settled, a new arrival, a new move or unmount).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.arrival?.n, v.arrival?.seat, v.arrival?.space]);

  useEffect(() => () => pending.current?.cancel(), []);

  // Leaving: on its own after SIGHT_MS (a pointer resting on the card pauses it, and its countdown with it;
  // moving away gives it a short moment more), or at once when a signing card takes the board's centre.
  const held = useRef(false);
  useEffect(() => {
    if (!shown || (hold && !busy)) {
      if (hold) held.current = true;
      return;
    }
    const id = setTimeout(() => setLeaving(true), busy ? 0 : held.current ? 900 : SIGHT_MS - OUT_MS);
    return () => clearTimeout(id);
  }, [shown, hold, busy]);
  useEffect(() => {
    held.current = false;
  }, [shown]);
  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setShown(null), OUT_MS);
    return () => clearTimeout(id);
  }, [leaving]);

  return { shown, leaving, hold, close: () => setLeaving(true), setHold };
}

/** The postcard over the board's centre. Tap to close; a mouse resting on it keeps it up (to read or follow the credit). */
export function SightCard({ s, leaving, hold, close, setHold, v, t, lang }: { s: Shown; leaving: boolean; hold: boolean; close: () => void; setHold: (on: boolean) => void; v: View; t: T; lang: string }) {
  const { arrival: a, credit: c } = s;
  const name = c ? (lang === 'ko' ? c.ko : c.en) : '';
  const other = c ? (lang === 'ko' ? c.en : c.ko) : '';
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="mb-sight-stage" data-testid="mb-sight-stage">
      <figure
        className={`mb-sight ${leaving ? 'leaving' : ''} ${loaded ? 'loaded' : ''} ${hold ? 'held' : ''}`}
        style={{ '--sight-ms': `${SIGHT_MS}ms` } as CSSProperties}
        data-testid="mb-sight"
        data-city={c?.city}
        data-file={c?.file}
        aria-label={t('marble.sight.label', { city: spaceName(a.space, t), sight: name })}
        onClick={close}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setHold(true)}
        onPointerLeave={() => setHold(false)}
      >
        <div className="mb-sight-photo">
          <img src={s.url} alt={name} width={800} height={533} decoding="async" onLoad={() => setLoaded(true)} />
          <span className={`mb-sight-who seat-${a.seat}`}>
            <i className="mb-sight-pin" aria-hidden="true" />
            {t('marble.sight.arrived', { name: v.names[a.seat] ?? '' })}
          </span>
        </div>
        <figcaption>
          <span className="mb-sight-where">
            <CityFlag i={a.space} t={t} />
            <strong>{spaceName(a.space, t)}</strong>
            <small>{countryName(a.space, t)}</small>
          </span>
          {c && (
            <span className="mb-sight-name">
              <b>{name}</b>
              <small lang={lang === 'ko' ? 'en' : 'ko'}>{other}</small>
            </span>
          )}
        </figcaption>
        {c && (
          <a className="mb-sight-credit" href={c.source} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} data-testid="mb-sight-credit">
            {t('marble.sight.credit', { author: c.author, licence: c.licence })}
          </a>
        )}
        <button type="button" className="mb-sight-close" onClick={close} aria-label={t('marble.sight.close')}>
          ×
        </button>
      </figure>
    </div>
  );
}
