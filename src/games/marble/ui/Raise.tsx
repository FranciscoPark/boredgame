/**
 * Raising money: what a player does with their cities when they need cash. Two places use these pieces:
 *  - the city card (CityActions): 저당 잡히기 / 저당 풀기, 은행에 팔기 and 건물 팔기, each with one line on what happens;
 *  - the debt panel (RaisePanel): one row per city with the two moves that matter, and what is still owed.
 * Selling a city for good asks first (SellSure). Every number comes from the view (bankSaleValue and the board's price
 * list), never from a copy of the rule, and every move is the engine's own action: mortgage, redeem, sell, sellCity.
 */
import { type ReactNode, useState } from 'react';
import type { T } from '../../../ui/i18n.ts';
import { type View, bankSaleValue } from '../engine.ts';
import { BOARD, mortgageValue, redeemCost, sellValue } from '../engine/board.ts';
import { spaceName } from './Board.tsx';
import { CityFlag } from './Flag.tsx';

type Fmt = (n: number) => string;
type Act = (a: unknown) => void;
interface Ctx {
  v: View;
  me: number;
  act: Act;
  t: T;
  fmt: Fmt;
}

/** The legal moves on one city of mine, as the buttons show them: the amount, and the reason when one is not allowed now. */
export interface Moves {
  mortgaged: boolean;
  level: number;
  /** Mortgage (when not mortgaged) or lift (when mortgaged). */
  loan: { kind: 'mortgage' | 'redeem'; amount: number; off: string | null };
  sellCity: { amount: number };
  building: { amount: number; off: string | null };
}

export function movesOf(v: View, me: number, i: number, t: T, fmt: Fmt): Moves {
  const l = v.lands[i]!;
  const debt = v.phase === 'debt';
  return {
    mortgaged: l.mortgaged,
    level: l.level,
    loan: l.mortgaged
      ? { kind: 'redeem', amount: redeemCost(i), off: debt ? t('marble.m.redeemDebt') : v.cash[me] < redeemCost(i) ? t('marble.m.redeemCash', { a: fmt(redeemCost(i)) }) : null }
      : { kind: 'mortgage', amount: mortgageValue(i), off: l.level > 0 ? t('marble.m.noMortgageBuildings') : null },
    sellCity: { amount: bankSaleValue(v, i) },
    building: { amount: sellValue(i), off: l.level > 0 ? null : t('marble.m.noBuildings') },
  };
}

const sellLine = (m: Moves, i: number, t: T, fmt: Fmt) =>
  m.mortgaged ? t('marble.m.sellCityMortgaged', { a: fmt(mortgageValue(i)) }) : m.level > 0 ? t('marble.m.sellCityBuildings', { n: m.level }) : t('marble.m.sellCityLine');

/** The question before a city goes for good: the city, the amount, one clear yes and a no. */
function SellSure({ i, amount, act, no, t, fmt }: { i: number; amount: number; act: Act; no: () => void; t: T; fmt: Fmt }) {
  return (
    <div className="mb-sure" role="alertdialog" aria-label={t('marble.m.confirmTitle', { city: spaceName(i, t) })} data-testid="mb-sure">
      <p className="mb-sure-title">{t('marble.m.confirmTitle', { city: spaceName(i, t) })}</p>
      <p>{t('marble.m.confirmBody', { a: fmt(amount) })}</p>
      <div className="mb-sure-actions">
        <button autoFocus onClick={no} data-testid="mb-sell-no">
          {t('marble.m.confirmNo')}
        </button>
        <button className="danger" onClick={() => act({ type: 'sellCity', space: i })} data-testid="mb-sell-yes">
          {t('marble.m.confirmYes', { a: fmt(amount) })}
        </button>
      </div>
    </div>
  );
}

/** The city card's three actions, each a button with its amount and one line (or the reason it is off). */
export function CityActions({ v, me, i, act, t, fmt }: Ctx & { i: number }) {
  const [sure, setSure] = useState(false);
  const m = movesOf(v, me, i, t, fmt);
  if (sure) return <SellSure i={i} amount={m.sellCity.amount} act={act} no={() => setSure(false)} t={t} fmt={fmt} />;
  const row = (key: string, label: string, sign: string, amount: number, line: string, off: string | null, go: () => void, extra = '') => (
    <li key={key} className={off ? 'off' : ''}>
      <button className={extra} disabled={!!off} onClick={go} data-testid={`mb-${key}`}>
        <span>{label}</span>
        {!off && (
          <b>
            {sign}
            {fmt(amount)}
          </b>
        )}
      </button>
      <p>{off ?? line}</p>
    </li>
  );
  return (
    <ul className="mb-acts" data-testid="mb-acts">
      {m.loan.kind === 'redeem'
        ? row('redeem', t('marble.m.redeem'), '−', m.loan.amount, t('marble.m.redeemLine', { a: fmt(m.loan.amount) }), m.loan.off, () => act({ type: 'redeem', space: i }))
        : row('mortgage', t('marble.m.mortgage'), '+', m.loan.amount, t('marble.m.mortgageLine', { a: fmt(redeemCost(i)) }), m.loan.off, () => act({ type: 'mortgage', space: i }))}
      {row('sell-city', t('marble.m.sellCity'), '+', m.sellCity.amount, sellLine(m, i, t, fmt), null, () => setSure(true), 'sell')}
      {row('sell', t('marble.m.sellBuilding'), '+', m.building.amount, t('marble.m.sellBuildingLine'), m.building.off, () => act({ type: 'sell', space: i }))}
    </ul>
  );
}

/** The debt panel: what is owed, what is left to raise, a row per city, and the buttons that settle it. */
export function RaisePanel({ v, me, act, t, fmt, title, broke, can, buttons }: Ctx & { title: string; broke: boolean; can: number; buttons: ReactNode }) {
  const d = v.debts[0];
  const cash = v.cash[me];
  const short = Math.max(0, d.amount - cash);
  const [asking, setAsking] = useState<number | null>(null);
  const cities = v.lands.flatMap((l, i) => (l?.owner === me ? [i] : []));
  return (
    <div className="mb-raise" data-testid="mb-raise">
      <header className="mb-raise-head">
        <p className="mb-prompt">{title}</p>
        {!broke && (
          <p className="mb-raise-sum" data-testid="mb-short" data-short={short}>
            {t('marble.m.have', { a: fmt(cash) })} · {short > 0 ? <b className="bad">{t('marble.m.short', { a: fmt(short) })}</b> : <b className="good">{t('marble.m.enough')}</b>}
          </p>
        )}
        {!broke && (
          <div className="mb-meter" role="progressbar" aria-valuemin={0} aria-valuemax={d.amount} aria-valuenow={Math.min(cash, d.amount)}>
            <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, cash / d.amount))})` }} />
          </div>
        )}
      </header>
      {broke ? (
        <p className="mb-raise-pad hint">{t('marble.p.broke', { a: fmt(can) })}</p>
      ) : (
        <ul className="mb-rrows">
          {cities.map((i) => (
            <Row key={i} v={v} me={me} i={i} act={act} t={t} fmt={fmt} asking={asking === i} ask={(on) => setAsking(on ? i : null)} />
          ))}
        </ul>
      )}
      <footer className="mb-raise-foot">{buttons}</footer>
    </div>
  );
}

function Row({ v, me, i, act, t, fmt, asking, ask }: Ctx & { i: number; asking: boolean; ask: (on: boolean) => void }) {
  const l = v.lands[i]!;
  const m = movesOf(v, me, i, t, fmt);
  const sp = BOARD[i];
  const first =
    l.level > 0 ? (
      <Opt id={`building-${i}`} label={t('marble.m.sellBuilding')} sign="+" amount={m.building.amount} line={t('marble.m.rowBuilding')} go={() => act({ type: 'sell', space: i })} fmt={fmt} />
    ) : l.mortgaged ? (
      <Opt id={`redeem-${i}`} label={t('marble.m.redeem')} sign="−" amount={m.loan.amount} line={t('marble.m.rowRedeem')} off go={() => {}} fmt={fmt} />
    ) : (
      <Opt
        id={`mortgage-${i}`}
        label={t('marble.m.mortgage')}
        sign="+"
        amount={m.loan.amount}
        line={t('marble.m.rowMortgage', { a: fmt(redeemCost(i)) })}
        go={() => act({ type: 'mortgage', space: i })}
        fmt={fmt}
      />
    );
  const sellText = l.mortgaged ? t('marble.m.rowSellMortgaged', { a: fmt(mortgageValue(i)) }) : l.level > 0 ? t('marble.m.rowSellBuildings', { n: l.level }) : t('marble.m.rowSell');
  return (
    <li className={`mb-rrow ${l.mortgaged ? 'mortgaged' : ''} ${asking ? 'asking' : ''}`} data-testid={`mb-row-${i}`}>
      <div className="mb-rrow-body">
        <div className="mb-rrow-head">
          <span className="mb-who-city">
            <span className={`mb-swatch g${sp.group}`} />
            <CityFlag i={i} t={t} />
            <b>{spaceName(i, t)}</b>
          </span>
          <small>{l.mortgaged ? t('marble.mortgaged') : l.level > 0 ? t(`marble.lv${l.level}`) : t('marble.m.price', { a: fmt(sp.price!) })}</small>
        </div>
        {asking ? (
          <SellSure i={i} amount={m.sellCity.amount} act={act} no={() => ask(false)} t={t} fmt={fmt} />
        ) : (
          <div className="mb-two">
            {first}
            <Opt id={`sell-city-${i}`} label={t('marble.m.sellCity')} sign="+" amount={m.sellCity.amount} line={sellText} go={() => ask(true)} fmt={fmt} cls="sell" />
          </div>
        )}
      </div>
    </li>
  );
}

function Opt({
  id,
  label,
  sign,
  amount,
  line,
  go,
  fmt,
  off,
  cls = '',
}: {
  id: string;
  label: string;
  sign: string;
  amount: number;
  line: string;
  go: () => void;
  fmt: Fmt;
  off?: boolean;
  cls?: string;
}) {
  return (
    <div className={`mb-opt ${off ? 'off' : ''}`}>
      <button className={cls} disabled={off} onClick={go} data-testid={`mb-raise-${id}`}>
        <span>{label}</span>
        {!off && (
          <b>
            {sign}
            {fmt(amount)}
          </b>
        )}
      </button>
      <small>{line}</small>
    </div>
  );
}
