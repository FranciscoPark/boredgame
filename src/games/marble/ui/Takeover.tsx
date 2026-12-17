/*
 * "인수 제안하기" on screen (the rules: engine.ts, takeover proposals).
 * The lander: a card in the side box, under the buttons (so on a phone it sits right under the board), that offers
 * to buy the city just paid for. The price starts at the minimum (the city's value with buildings) and is set with a
 * slider, ±10 steps or by typing it. The owner: a takeover card with sell / keep / name a higher price (once); after
 * a counter price the proposer buys at it or walks away. Nothing covers the board (arrival photo, signing card).
 */
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import type { T } from '../../../ui/i18n.ts';
import { type Offer, type View, takeoverMin, toll, wholeGroup } from '../engine.ts';
import { BOARD } from '../engine/board.ts';
import { spaceName } from './Board.tsx';
import { CityFlag } from './Flag.tsx';
import { type Spot, ratio, up10 } from './takeoverSpot.ts';
import './takeover.css';

type Fmt = (n: number) => string;
type Act = (a: unknown) => void;

/** The city as a title deed: flag, name and code, and one line under it. */
function Deed({ c, line, t }: { c: number; line: ReactNode; t: T }) {
  return (
    <div className="mb-to-deed">
      <CityFlag i={c} t={t} className="big" />
      <div>
        <b>
          {spaceName(c, t)} <small>{BOARD[c].code}</small>
        </b>
        <span>{line}</span>
      </div>
    </div>
  );
}

/** A price between `min` and `max`: a slider for the rough amount, ±10 and a box to type the exact one. */
function PricePicker({ min, max, top, value, set, label, t, fmt, value0 }: { min: number; max: number; top: number; value: number; set: (n: number) => void; label: string; t: T; fmt: Fmt; value0: number }) {
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  const r = ratio(value, value0);
  return (
    <div className="mb-to-picker">
      <div className="mb-to-exact">
        <button type="button" disabled={value - 10 < min} onClick={() => set(clamp(value - 10))} aria-label={t('marble.to.less')} data-testid="mb-takeover-less">
          −10
        </button>
        <label>
          <span className="sr-only">{label}</span>
          <input type="number" inputMode="numeric" min={min} max={max} step={10} value={value} onChange={(e) => set(Math.round(Number(e.target.value)) || 0)} onBlur={() => set(clamp(value))} data-testid="mb-takeover-price" />
        </label>
        <button type="button" disabled={value + 10 > max} onClick={() => set(clamp(value + 10))} aria-label={t('marble.to.more')} data-testid="mb-takeover-more">
          +10
        </button>
        <small className={r >= 1 ? 'up' : 'down'}>{t('marble.to.ratio', { r })}</small>
      </div>
      <input type="range" min={min} max={Math.max(min, top, value)} step={10} value={value} onChange={(e) => set(Number(e.target.value))} aria-label={label} data-testid="mb-takeover-slider" />
      <span className="mb-to-scale">
        <small>{t('marble.to.min', { a: fmt(min) })}</small>
        <small>{t('marble.to.afford', { a: fmt(max) })}</small>
      </span>
    </div>
  );
}

/** The lander's card: propose to take over the city whose toll was just settled. */
export function TakeoverCard({ spot, v, me, act, dismiss, t, fmt }: { spot: Spot; v: View; me: number; act: Act; dismiss: () => void; t: T; fmt: Fmt }) {
  const c = spot.city;
  // The engine's bounds exactly (the value and the cash need not be on the 10 grid); the slider steps by 10 from the value.
  const value = takeoverMin(v, c);
  const min = value;
  const cash = v.cash[me];
  const max = cash;
  const [price, setPrice] = useState(min);
  const ok = price >= value && price <= cash;
  const l = v.lands[c]!;
  return (
    <section className="mb-to-card" data-testid="mb-takeover-card" aria-label={t('marble.to.ask')}>
      <span className={`mb-band g${BOARD[c].group}`} />
      <p className="mb-to-kicker">{spot.paid > 0 ? t('marble.to.afterToll', { a: fmt(spot.paid) }) : t('marble.to.afterFree')}</p>
      <h3 className="mb-to-ask">{t('marble.to.ask')}</h3>
      <Deed
        c={c}
        t={t}
        line={
          <>
            <i className={`mb-pawn seat-${spot.owner}`}>{spot.owner + 1}</i> {t('marble.to.owner', { name: v.names[spot.owner] })}
          </>
        }
      />
      <dl className="mb-to-facts">
        <div>
          <dt>{t('marble.to.buildings')}</dt>
          <dd>{t(`marble.lv${l.level}`)}</dd>
        </div>
        <div>
          <dt>{t('marble.to.tollNow')}</dt>
          <dd>
            {fmt(toll(v.lands, c))}
            {wholeGroup(v.lands, c) && <small> ×2</small>}
          </dd>
        </div>
        <div>
          <dt>{t('marble.to.minShort')}</dt>
          <dd>{fmt(value)}</dd>
        </div>
      </dl>
      {max >= min ? (
        <PricePicker min={min} max={max} top={Math.min(max, up10(value * 3))} value={price} set={setPrice} label={t('marble.to.price')} t={t} fmt={fmt} value0={value} />
      ) : (
        <p className="mb-to-warn" data-testid="mb-takeover-short">
          {t('marble.to.short', { a: fmt(value), cash: fmt(cash) })}
        </p>
      )}
      <div className="mb-actions">
        <button className="primary" disabled={!ok || max < min} onClick={() => act({ type: 'takeover', cash: price })} data-testid="mb-takeover-send">
          {t('marble.to.send', { a: fmt(price) })}
        </button>
        <button onClick={dismiss} data-testid="mb-takeover-dismiss">
          {t('marble.to.notNow')}
        </button>
      </div>
    </section>
  );
}

/**
 * A takeover proposal as everyone sees it. `mine`: this viewer answers now, the owner (sell, keep, or name a
 * higher price once) or, after a counter price, the proposer (buy at it or not).
 */
export function TakeoverAnswer({ o, v, mine, act, t, fmt }: { o: Offer; v: View; mine: boolean; act: Act; t: T; fmt: Fmt }) {
  const c = o.get[0];
  const value = takeoverMin(v, c);
  const countered = o.counter !== undefined;
  const price = o.counter ?? o.cash;
  // The engine's bounds: above the offer, at least the value, within the proposer's cash; start on the 10 grid where it fits.
  const lo = Math.max(value, o.cash + 1);
  const hi = v.cash[o.from];
  const canCounter = mine && !countered && lo <= hi;
  const [asking, setAsking] = useState(false);
  const [ask, setAsk] = useState(up10(lo) <= hi ? up10(lo) : lo);
  // The side box scrolls when the card is taller than its room (a short window, a phone): bring the price and its buttons into view.
  const askBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asking) askBox.current?.scrollIntoView({ block: 'nearest' });
  }, [asking]);
  return (
    <div className="mb-to-answer" data-testid="mb-offer" data-takeover={c} data-counter={o.counter}>
      <span className={`mb-band g${BOARD[c].group}`} />
      <p className="mb-to-kicker">{t('marble.to.kicker', { name: v.names[o.from] })}</p>
      {mine && <p className="mb-prompt">{countered ? t('marble.to.countered', { name: v.names[o.to], a: fmt(price) }) : t('marble.to.wants', { name: v.names[o.from] })}</p>}
      <Deed c={c} t={t} line={`${t(`marble.lv${v.lands[c]!.level}`)} · ${t('marble.t.toll', { a: fmt(toll(v.lands, c)) })}`} />
      <div className="mb-to-bar" style={{ '--r': Math.min(1, ratio(price, value) / 2) } as CSSProperties}>
        <span className="mb-to-bar-mark" />
        <small>{t('marble.to.valueA', { a: fmt(value) })}</small>
        <b>{countered ? t('marble.to.counterA', { a: fmt(price), r: ratio(price, value) }) : t('marble.to.offerA', { a: fmt(price), r: ratio(price, value) })}</b>
      </div>
      {countered && <p className="hint">{t('marble.to.wasOffer', { a: fmt(o.cash) })}</p>}
      {v.lands[c]!.level > 0 && <p className="hint">{t('marble.t.buildings')}</p>}
      {mine && !asking && (
        <div className="mb-actions">
          <button className="primary" onClick={() => act({ type: 'accept' })} data-testid="mb-accept">
            {countered ? t('marble.to.buy', { a: fmt(price) }) : t('marble.to.sell', { a: fmt(price) })}
          </button>
          <button onClick={() => act({ type: 'decline' })} data-testid="mb-decline">
            {countered ? t('marble.to.pass') : t('marble.to.keep')}
          </button>
          {canCounter && (
            <button onClick={() => setAsking(true)} data-testid="mb-counter">
              {t('marble.to.counter')}
            </button>
          )}
        </div>
      )}
      {mine && asking && (
        <div className="mb-to-ask-box" ref={askBox} data-testid="mb-counter-form">
          <PricePicker min={lo} max={hi} top={hi} value={ask} set={setAsk} label={t('marble.to.counterPrice')} t={t} fmt={fmt} value0={value} />
          <p className="hint">{t('marble.to.once', { name: v.names[o.from] })}</p>
          <div className="mb-actions">
            <button className="primary" disabled={ask < lo || ask > v.cash[o.from]} onClick={() => act({ type: 'counter', cash: ask })} data-testid="mb-counter-send">
              {t('marble.to.counterSend', { a: fmt(ask) })}
            </button>
            <button onClick={() => setAsking(false)}>{t('marble.b.cancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
