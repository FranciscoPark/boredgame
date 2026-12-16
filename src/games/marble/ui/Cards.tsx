import { useEffect, useState } from 'react';
import type { T } from '../../../ui/i18n.ts';
import { type View, toll, tollNow, useError } from '../engine.ts';
import { BOARD, CARDS, COUPON_CARD, KEEP_CARDS, MILES_CARD, PASS_CARD, SHIELD_CARD } from '../engine/board.ts';
import { spaceName } from './Board.tsx';
import { CityFlag } from './Flag.tsx';
import './cards.css';

/**
 * The golden key cards on screen: the card just drawn (with a tone tag), the choice a card asks for,
 * the cards a player keeps and their Use buttons, and the festivals running now.
 */

type Tone = 'good' | 'bad' | 'keep' | 'choice' | 'move';

/** How a card feels to the drawer, for the tag on the revealed card. */
export function cardTone(id: number): Tone {
  const k = CARDS[id]?.k;
  if (id === PASS_CARD || KEEP_CARDS.includes(id)) return 'keep';
  if (k === 'swap' || k === 'magician' || k === 'missed') return 'choice';
  if (k === 'payFund' || k === 'payBank' || k === 'repairs' || k === 'treat' || k === 'island' || k === 'poorest' || k === 'demolish' || k === 'customs' || k === 'wrongTurn') return 'bad';
  if (k === 'back' || k === 'across' || (k === 'goto' && BOARD[(CARDS[id] as { space: number }).space].kind === 'city')) return 'move';
  return 'good';
}

/** The golden key just drawn, in the middle of the board (or, `side`, in the action box on a phone, where the board is too small): while its choice is open and for a few log lines after. */
export function KeyReveal({ v, t, side = false }: { v: View; t: T; side?: boolean }) {
  if (!v.card) return null;
  const fresh = v.phase === 'card' || v.log.slice(-6).some((e) => e.k === 'card' && e.n === v.card!.n);
  if (!fresh) return null;
  const tone = cardTone(v.card.id);
  return (
    <div key={v.card.n} className={`mb-key tone-${tone} ${side ? 'side' : ''}`} data-testid={side ? 'mb-key-side' : 'mb-key'} data-card={v.card.id}>
      <span className="mb-key-label">
        {t('marble.lastKey')} · {v.names[v.card.seat]}
      </span>
      <span className="mb-key-tone">{t(`marble.tone.${tone}`)}</span>
      <strong>{t(`marble.card.${v.card.id}`)}</strong>
      <span>{t(`marble.card.${v.card.id}.text`)}</span>
    </div>
  );
}

/** The choice a golden key asks for (phase 'card'): players, cities or two ways, as buttons that fit a phone. */
export function CardChoice({ v, t, fmt, act }: { v: View; t: T; fmt: (n: number) => string; act: (a: unknown) => void }) {
  const p = v.pick;
  if (!p) return null;
  const k = CARDS[p.id].k;
  const label = (o: number) => {
    if (k === 'swap') return o < 0 ? t('marble.pick.stay') : t('marble.pick.seat', { name: v.names[o], space: spaceName(v.pos[o], t) });
    if (k === 'magician' || k === 'missed') return t(`marble.pick.${p.id}.${o}`);
    const l = v.lands[o]!;
    if (k === 'festival') return t('marble.pick.festivalCity', { city: spaceName(o, t), a: fmt(toll(v.lands, o)), b: fmt(toll(v.lands, o) * 2) });
    if (k === 'demolish') return t('marble.pick.demolishCity', { city: spaceName(o, t), level: t(`marble.lv${l.level}`) });
    return spaceName(o, t);
  };
  const city = k === 'festival' || k === 'forgive' || k === 'demolish';
  return (
    <div className="mb-pick" data-testid="mb-pick">
      <p className="mb-prompt">{t(`marble.pick.${p.id}`)}</p>
      <p className="hint">{t(`marble.card.${p.id}.text`)}</p>
      <div className={city || k === 'swap' ? 'mb-chips' : 'mb-actions'}>
        {p.options.map((o, i) => (
          <button key={o} type="button" className={city || k === 'swap' ? `mb-chip ${o < 0 ? '' : 'on-pick'}` : i === 0 ? 'primary' : ''} onClick={() => act({ type: 'choose', pick: o })} data-testid={`mb-choose-${o}`}>
            {city && <span className={`mb-swatch g${BOARD[o].group}`} />}
            {city && <CityFlag i={o} t={t} />}
            {k === 'swap' && o >= 0 && <i className={`mb-pawn seat-${o}`}>{o + 1}</i>}
            {label(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Your kept cards and when you can play them: the VIP pass on a toll you owe, the builder's coupon
 * (then a city), the air miles before you roll (then a space on the board, as at the world tour).
 */
export function KeptCards({ v, me, mine, sel, t, act, onAim }: { v: View; me: number; mine: boolean; sel: number | null; t: T; act: (a: unknown) => void; onAim: (on: boolean) => void }) {
  const [mode, setMode] = useState<'coupon' | 'miles' | null>(null);
  const hand = (me >= 0 && v.hands?.[me]) || [];
  const myTurn = mine && v.current === me && (v.phase === 'roll' || v.phase === 'done');
  // The engine's own rule for each card, so the buttons never offer what it would refuse.
  const canShield = mine && !useError(v, me, SHIELD_CARD, undefined);
  const coupons = mine ? v.lands.flatMap((_, i) => (!useError(v, me, COUPON_CARD, i) ? [i] : [])) : [];
  const canMiles = mine && !useError(v, me, MILES_CARD, (v.pos[me] + 1) % v.lands.length);
  const live = (mode === 'coupon' && coupons.length > 0) || (mode === 'miles' && canMiles) ? mode : null;
  useEffect(() => {
    if (!myTurn) setMode(null); // a choice left open does not come back next turn
  }, [myTurn]);
  useEffect(() => onAim(live === 'miles'), [live, onAim]);
  if (!hand.length) return null;
  const target = live === 'miles' && sel !== null && sel !== v.pos[me] ? sel : null;
  return (
    <div className="mb-kept" data-testid="mb-kept">
      <h4>{t('marble.kept')}</h4>
      <div className="mb-chips">
        {hand.map((c) => (
          <span key={c} className="mb-chip static mb-keepcard" title={t(`marble.card.${c}.text`)}>
            {t(`marble.card.${c}`)}
          </span>
        ))}
      </div>
      <div className="mb-actions">
        {canShield && (
          <button className="primary" onClick={() => act({ type: 'use', card: SHIELD_CARD })} data-testid="mb-use-shield">
            {t('marble.b.useShield')}
          </button>
        )}
        {coupons.length > 0 && live !== 'coupon' && (
          <button onClick={() => setMode('coupon')} data-testid="mb-use-coupon">
            {t('marble.b.useCoupon')}
          </button>
        )}
        {canMiles && live !== 'miles' && (
          <button onClick={() => setMode('miles')} data-testid="mb-use-miles">
            {t('marble.b.useMiles')}
          </button>
        )}
      </div>
      {live === 'coupon' && (
        <>
          <p className="hint">{t('marble.p.coupon')}</p>
          <div className="mb-chips">
            {coupons.map((c) => (
              <button
                key={c}
                type="button"
                className="mb-chip"
                onClick={() => {
                  act({ type: 'use', card: COUPON_CARD, space: c });
                  setMode(null);
                }}
                data-testid={`mb-coupon-${c}`}
              >
                <span className={`mb-swatch g${BOARD[c].group}`} />
                <CityFlag i={c} t={t} />
                {spaceName(c, t)}
                <small>→ {t(`marble.lv${v.lands[c]!.level + 1}`)}</small>
              </button>
            ))}
            <button type="button" className="mb-chip" onClick={() => setMode(null)}>
              {t('marble.b.cancel')}
            </button>
          </div>
        </>
      )}
      {live === 'miles' && (
        <>
          <p className="hint">{t('marble.p.miles')}</p>
          <div className="mb-actions">
            <button
              className="primary"
              disabled={target === null}
              onClick={() => {
                if (target === null) return;
                act({ type: 'use', card: MILES_CARD, space: target });
                setMode(null);
              }}
              data-testid="mb-miles-fly"
            >
              {target === null ? t('marble.flyHere') : t('marble.b.fly', { space: spaceName(target, t) })}
            </button>
            <button onClick={() => setMode(null)}>{t('marble.b.cancel')}</button>
          </div>
        </>
      )}
    </div>
  );
}

/** Festivals running now, for everyone to see (tolls doubled there). */
export function Festivals({ v, t, fmt }: { v: View; t: T; fmt: (n: number) => string }) {
  const on = (v.festival ?? []).filter((f) => v.lands[f.space]?.owner === f.seat && !v.out[f.seat]);
  if (!on.length) return null;
  return (
    <>
      {on.map((f) => (
        <p key={f.space} className="mb-festival" data-testid={`mb-festival-${f.space}`}>
          {t('marble.festivalOn', { city: spaceName(f.space, t), name: v.names[f.seat], a: fmt(tollNow(v, f.space)) })}
        </p>
      ))}
    </>
  );
}

/** Short tags for the cards a player keeps (the seat list). */
export function KeptTags({ v, seat, t }: { v: View; seat: number; t: T }) {
  return (
    <>
      {(v.hands?.[seat] ?? []).map((c) => (
        <small key={c} className="mb-tag" title={t(`marble.card.${c}`)}>
          {t(`marble.keep.${c}`)}
        </small>
      ))}
    </>
  );
}
