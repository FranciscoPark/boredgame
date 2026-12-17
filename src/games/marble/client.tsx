import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import type { T } from '../../ui/i18n.ts';
import { BANK, type Ev, answerer, type Offer, type Options, ROUND_OPTIONS, type View, liquidation, toll, tollNow, useError, wholeGroup } from './engine.ts';
import { BOARD, CARDS, ISLAND_FINE, ISLAND_TRIES, MAX_LEVEL, SALARY, SHIELD_CARD, TAX, TOLL_MULT, TOUR, TRADES_PER_TURN, baseToll, mortgageValue, redeemCost, sellValue } from './engine/board.ts';
import { useTableChat } from '../../ui/tableChat.tsx';
import { rulebook } from './rulebook.tsx';
import { Board, Dice, money, spaceName } from './ui/Board.tsx';
import { CardChoice, Festivals, KeptCards, KeptTags, KeyReveal } from './ui/Cards.tsx';
import { CityFlag, countryName } from './ui/Flag.tsx';
import { ARRIVAL_WAIT_MS, BROKE_MS, Cash, Fund, Stage, useFx } from './ui/Fx.tsx';
import { TakeoverAnswer, TakeoverCard } from './ui/Takeover.tsx';
import { takeoverSpot } from './ui/takeoverSpot.ts';
import { isAskForNothing, isGiveaway } from './ui/tradeGift.ts';
import { SightCard, useSight } from './ui/Sight.tsx';
import { text } from './ui/text.ts';
import './styles.css';

/** The seat the game waits for now (mirrors engine.pending). */
function actor(v: View): number {
  if (v.phase === 'over') return -1;
  if (v.phase === 'debt') return v.debts[0]?.from ?? -1;
  if (v.phase === 'trade') return v.trade ? answerer(v.trade) : -1;
  return v.current;
}

const creditor = (to: number, v: View, t: T) => (to >= 0 ? v.names[to] : to === BANK ? t('marble.bank') : t('marble.theFund'));

/** One log line in words. */
function eventText(e: Ev, v: View, t: T, lang: string): string {
  return t(`marble.e.${e.k}`, {
    name: v.names[e.s],
    to: e.to === undefined ? '' : creditor(e.to, v, t),
    a: e.a === undefined ? '' : money(e.a, lang),
    city: e.sp === undefined ? '' : spaceName(e.sp, t),
    space: e.sp === undefined ? '' : spaceName(e.sp, t),
    d: e.d ? `${e.d[0]} + ${e.d[1]}` : '',
    level: e.c === undefined ? '' : t(`marble.lv${e.c}`),
    card: e.c === undefined ? '' : t(`marble.card.${e.c}`),
    die: e.d ? String(e.d[0]) : '',
  });
}

function Screen({ view: v, room, me, act, t, lang }: GameScreenProps<View>) {
  const [sel, setSel] = useState<number | null>(null);
  const slot = useTableChat();
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const { setShown } = slot;
  const hasChat = slot.chat !== null;
  // The table counts chat lines as unread while the chat tab is not showing.
  useEffect(() => {
    setShown(hasChat && tab === 'chat');
    return () => setShown(false);
  }, [setShown, hasChat, tab]);
  const [trading, setTrading] = useState(false);
  const [aim, setAim] = useState(false);
  const onAim = useCallback((on: boolean) => {
    setAim(on);
    if (on) setSel(null); // aiming the air miles starts from a fresh pick on the board
  }, []);
  const who = actor(v);
  const mine = me >= 0 && room.phase === 'playing' && who === me;
  const manage = mine && (v.phase === 'roll' || v.phase === 'buy' || v.phase === 'done' || v.phase === 'debt');
  const flying = mine && v.phase === 'roll' && v.tour[me];
  // Close the offer form when the turn moves on.
  useEffect(() => {
    if (!(mine && (v.phase === 'roll' || v.phase === 'done'))) setTrading(false);
  }, [mine, v.phase]);
  const fmt = (n: number) => money(n, lang);
  const root = useRef<HTMLDivElement>(null);
  const fx = useFx(v, me, root, fmt);
  // 인수 제안하기: on a rival's city right after its toll, a card to propose buying it (ui/Takeover.tsx).
  const spot = mine && !trading ? takeoverSpot(v, me) : null;
  const spotKey = spot ? `${v.round}:${v.current}:${spot.city}:${spot.n}` : '';
  const [toGone, setToGone] = useState('');
  const sight = useSight(v, root, !!fx.deal);

  return (
    <div className="mb" ref={root} data-testid="mb" data-phase={v.phase} data-current={v.current} data-round={v.round}>
      <div className="mb-fx" ref={fx.layer} aria-hidden="true" />
      <div className="mb-top">
        <p className="mb-round" data-testid="mb-round">
          {v.rounds ? t('marble.round', { n: v.round, of: v.rounds }) : t('marble.roundOpen', { n: v.round })}
        </p>
        <Fund value={v.fund} t={t} fmt={fmt} />
        <Festivals v={v} t={t} fmt={fmt} />
      </div>
      <div className="mb-wrap">
        <Board
          view={v}
          t={t}
          lang={lang}
          selected={sel}
          target={flying || aim}
          onSelect={(i) => setSel(sel === i ? null : i)}
          overlay={
            <>
              <Stage deal={fx.deal} wallet={fx.wallet} marks={fx.marks} layer={fx.layer} v={v} t={t} fmt={fmt} />
              {sight.shown && <SightCard key={sight.shown.key} s={sight.shown} leaving={sight.leaving} hold={sight.hold} close={sight.close} setHold={sight.setHold} v={v} t={t} lang={lang} />}
            </>
          }
        >
          <Dice dice={v.dice} t={t} />
          {v.log.length > 0 && (
            <p className="mb-last" aria-live="polite" data-testid="mb-last">
              <CityFlag i={v.log[v.log.length - 1].sp ?? -1} t={t} />
              {eventText(v.log[v.log.length - 1], v, t, lang)}
            </p>
          )}
          <KeyReveal v={v} t={t} />
        </Board>

        <div className="mb-side">
          <section className={`mb-panel ${mine ? 'mine' : ''}`} data-testid="mb-panel" aria-live="polite">
            <KeyReveal v={v} t={t} side />
            <Controls
              v={v}
              me={me}
              mine={mine}
              sel={sel}
              act={act}
              t={t}
              fmt={fmt}
              onTrade={() => setTrading(true)}
              trading={trading}
              answer={(o) => (o.takeover ? <TakeoverAnswer key={o.counter ?? 'offer'} o={o} v={v} mine={mine} act={act} t={t} fmt={fmt} /> : null)}
            />
            {spot && toGone !== spotKey && <TakeoverCard key={spotKey} spot={spot} v={v} me={me} act={act} dismiss={() => setToGone(spotKey)} t={t} fmt={fmt} />}
            <KeptCards v={v} me={me} mine={mine} sel={sel} t={t} act={act} onAim={onAim} />
            {mine && trading && (v.phase === 'roll' || v.phase === 'done') && (
              <TradeForm
                v={v}
                me={me}
                t={t}
                fmt={fmt}
                onCancel={() => setTrading(false)}
                onSend={(o) => {
                  act({ type: 'offer', ...o });
                  setTrading(false);
                }}
              />
            )}
          </section>

          {sel !== null && <SpaceCard v={v} i={sel} me={me} manage={manage} flying={flying} act={act} t={t} fmt={fmt} onClose={() => setSel(null)} />}

          {me >= 0 && (
            <section className="mb-mine" aria-label={t('marble.myCities')}>
              <h3>{t('marble.myCities')}</h3>
              {v.lands.some((l) => l?.owner === me) ? (
                <div className="mb-chips">
                  {v.lands.map((l, i) =>
                    l?.owner === me ? (
                      <button key={i} type="button" className={`mb-chip ${sel === i ? 'on' : ''} ${l.mortgaged ? 'mortgaged' : ''}`} onClick={() => setSel(i)} aria-pressed={sel === i} data-testid={`mb-mine-${i}`}>
                        <span className={`mb-swatch g${BOARD[i].group}`} />
                        <CityFlag i={i} t={t} />
                        {BOARD[i].code}
                        {l.level > 0 && <small>{l.level === MAX_LEVEL ? 'H' : `×${l.level}`}</small>}
                      </button>
                    ) : null,
                  )}
                </div>
              ) : (
                <p className="hint">{t('marble.noCities')}</p>
              )}
            </section>
          )}

          {/* The players, then the log under them: one box that scrolls in the room left in the side column. */}
          <div className="mb-lists">
            <Ledger v={v} me={me} t={t} fmt={fmt} />

            <section className={`mb-log ${hasChat ? 'mb-tabbed' : ''}`} aria-label={t('marble.log')}>
              {hasChat ? (
                <div className="mb-tabs" role="tablist">
                  <button role="tab" aria-selected={tab === 'log'} className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')} data-testid="mb-log-tab">
                    {t('marble.log')}
                  </button>
                  <button role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')} data-testid="mb-chat-tab">
                    {t('chat.title')}
                    {slot.unread > 0 && <span className="badge">{slot.unread}</span>}
                  </button>
                </div>
              ) : (
                <h3>{t('marble.log')}</h3>
              )}
              {tab === 'chat' && hasChat ? (
                <div className="mb-chat">{slot.chat}</div>
              ) : (
                <ol data-testid="mb-log">
                  {[...v.log].reverse().map((e) => (
                    <li key={e.n}>{eventText(e, v, t, lang)}</li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The prompt and the buttons for the decision in front of this player. */
function Controls({ v, me, mine, sel, act, t, fmt, onTrade, trading, answer }: { v: View; me: number; mine: boolean; sel: number | null; act: (a: unknown) => void; t: T; fmt: (n: number) => string; onTrade: () => void; trading: boolean; answer?: (o: Offer) => ReactNode }) {
  const who = actor(v);
  if (v.phase === 'over') return <p className="mb-prompt">{v.end === 'bankrupt' ? t('marble.why.bankrupt', { name: v.names[v.out.indexOf(true)] }) : t('marble.p.over')}</p>;
  if (v.phase === 'trade' && v.trade) {
    // A takeover proposal has its own card; any other offer the plain offer box. After a counter price the proposer answers.
    const custom = answer?.(v.trade);
    const party = me === v.trade.from || me === v.trade.to;
    return (
      <>
        {!mine ? <p className="mb-prompt wait">{t(party ? 'marble.p.waitOffer' : 'marble.p.wait', { name: v.names[who] })}</p> : !custom && <p className="mb-prompt">{t('marble.p.offer', { name: v.names[v.trade.from] })}</p>}
        {custom ?? (
          <>
            <OfferView o={v.trade} v={v} t={t} fmt={fmt} />
            {mine && (
              <div className="mb-actions">
                <button className="primary" onClick={() => act({ type: 'accept' })} data-testid="mb-accept">
                  {t('marble.b.accept')}
                </button>
                <button onClick={() => act({ type: 'decline' })} data-testid="mb-decline">
                  {t('marble.b.decline')}
                </button>
              </div>
            )}
          </>
        )}
      </>
    );
  }
  if (!mine) {
    const name = who >= 0 ? v.names[who] : '';
    const city = spaceName(v.pos[v.current], t);
    const key = v.phase === 'card' ? 'waitCard' : v.phase === 'debt' ? 'waitDebt' : v.phase === 'buy' ? 'waitBuy' : v.phase === 'build' ? 'waitBuild' : v.phase === 'done' ? 'waitEnd' : v.tour[v.current] ? 'waitFly' : 'waitRoll';
    return <p className="mb-prompt wait">{t(`marble.p.${key}`, { name, city })}</p>;
  }

  const canTrade = v.trades < TRADES_PER_TURN && v.names.some((_, i) => i !== me && !v.out[i]);
  const trade = canTrade && !trading && (
    <button onClick={onTrade} data-testid="mb-trade">
      {t('marble.b.trade')}
    </button>
  );
  const here = v.pos[me];
  const cash = v.cash[me];

  switch (v.phase) {
    case 'roll': {
      if (v.tour[me]) {
        const ok = sel !== null && sel !== TOUR;
        return (
          <>
            <p className="mb-prompt">{ok ? t('marble.p.tourPick', { space: spaceName(sel, t) }) : t('marble.p.tour')}</p>
            <div className="mb-actions">
              <button className="primary" disabled={!ok} onClick={() => ok && act({ type: 'fly', to: sel })} data-testid="mb-fly">
                {ok ? t('marble.b.fly', { space: spaceName(sel, t) }) : t('marble.flyHere')}
              </button>
              {trade}
            </div>
          </>
        );
      }
      if (v.island[me] >= 0) {
        return (
          <>
            <p className="mb-prompt">{t(v.passHolder === me ? 'marble.p.island' : 'marble.p.islandNoPass', { left: ISLAND_TRIES - v.island[me], a: fmt(ISLAND_FINE) })}</p>
            <div className="mb-actions">
              <button className="primary" onClick={() => act({ type: 'roll' })} data-testid="mb-roll">
                {t('marble.b.rollIsland')}
              </button>
              <button disabled={cash < ISLAND_FINE} onClick={() => act({ type: 'fine' })} data-testid="mb-fine">
                {t('marble.b.fine', { a: fmt(ISLAND_FINE) })}
              </button>
              {v.passHolder === me && (
                <button onClick={() => act({ type: 'pass' })} data-testid="mb-pass">
                  {t('marble.b.pass')}
                </button>
              )}
              {trade}
            </div>
          </>
        );
      }
      return (
        <>
          <p className="mb-prompt">{v.again ? t('marble.p.again') : t('marble.p.roll')}</p>
          <div className="mb-actions">
            <button className="primary big" onClick={() => act({ type: 'roll' })} data-testid="mb-roll">
              {t('marble.b.roll')}
            </button>
            {trade}
          </div>
        </>
      );
    }
    case 'buy': {
      const price = BOARD[here].price!;
      return (
        <>
          <p className="mb-prompt">
            <CityFlag i={here} t={t} />
            {t('marble.p.buy', { city: spaceName(here, t), a: fmt(price) })}
          </p>
          {cash < price && <p className="hint">{t('marble.p.buyShort', { cash: fmt(cash) })}</p>}
          <div className="mb-actions">
            <button className="primary" disabled={cash < price} onClick={() => act({ type: 'buy' })} data-testid="mb-buy">
              {t('marble.b.buy', { a: fmt(price) })}
            </button>
            <button onClick={() => act({ type: 'skip' })} data-testid="mb-skip">
              {t('marble.b.skip')}
            </button>
          </div>
        </>
      );
    }
    case 'build': {
      const cost = BOARD[here].house!;
      const next = (v.lands[here]?.level ?? 0) + 1;
      return (
        <>
          <p className="mb-prompt">
            <CityFlag i={here} t={t} />
            {t('marble.p.build', { city: spaceName(here, t), level: t(`marble.lv${next}`), a: fmt(cost) })}
          </p>
          <div className="mb-actions">
            <button className="primary" disabled={cash < cost} onClick={() => act({ type: 'build' })} data-testid="mb-build">
              {t('marble.b.build', { a: fmt(cost) })}
            </button>
            <button onClick={() => act({ type: 'skip' })} data-testid="mb-skip">
              {t('marble.b.stop')}
            </button>
          </div>
        </>
      );
    }
    case 'done':
      return (
        <>
          <p className="mb-prompt">{t('marble.p.done')}</p>
          <div className="mb-actions">
            <button className="primary" onClick={() => act({ type: 'end' })} data-testid="mb-end">
              {t('marble.b.end')}
            </button>
            {trade}
          </div>
        </>
      );
    case 'card':
      return <CardChoice v={v} t={t} fmt={fmt} act={act} />;
    case 'debt': {
      const d = v.debts[0];
      const owed = v.debts.filter((x) => x.from === me).reduce((a, x) => a + x.amount, 0);
      const can = liquidation({ cash: v.cash, lands: v.lands }, me);
      const broke = can < owed;
      // A toll the VIP pass can waive: the pass comes first, ahead of paying or going bankrupt.
      const shield = !useError(v, me, SHIELD_CARD, undefined);
      return (
        <>
          <p className="mb-prompt">{shield ? t('marble.p.debtWaive', { a: fmt(d.amount), to: creditor(d.to, v, t) }) : broke ? t('marble.p.broke', { a: fmt(can) }) : t('marble.p.debt', { a: fmt(d.amount), to: creditor(d.to, v, t) })}</p>
          {!broke && <p className="hint">{t('marble.p.debtCan', { a: fmt(can) })}</p>}
          <div className="mb-actions">
            {shield && (
              <button className="primary" onClick={() => act({ type: 'use', card: SHIELD_CARD })} data-testid="mb-use-shield">
                {t('marble.b.useShield')}
              </button>
            )}
            {!broke && (
              <button className={shield ? '' : 'primary'} disabled={cash < d.amount} onClick={() => act({ type: 'pay' })} data-testid="mb-pay">
                {t('marble.b.pay', { a: fmt(d.amount) })}
              </button>
            )}
            {broke && (
              <button className="danger" onClick={() => act({ type: 'bankrupt' })} data-testid="mb-bankrupt">
                {t('marble.b.bankrupt')}
              </button>
            )}
          </div>
        </>
      );
    }
  }
  return null;
}

/** The selected space: what it is, what it earns, and (for your own city on your turn) sell / mortgage / lift. */
function SpaceCard({ v, i, me, manage, flying, act, t, fmt, onClose }: { v: View; i: number; me: number; manage: boolean; flying: boolean; act: (a: unknown) => void; t: T; fmt: (n: number) => string; onClose: () => void }) {
  const sp = BOARD[i];
  const land = v.lands[i];
  const close = (
    <button className="ghost-btn small mb-x" onClick={onClose} aria-label={t('marble.close')} data-testid="mb-card-close">
      ×
    </button>
  );
  if (sp.kind !== 'city' || !land) {
    const a = sp.kind === 'start' ? SALARY : sp.kind === 'island' ? ISLAND_FINE : TAX;
    return (
      <section className="mb-card" data-testid="mb-card">
        <header>
          <h3>{spaceName(i, t)}</h3>
          {close}
        </header>
        <p>{t(`marble.about.${sp.kind}`, { a: fmt(a) })}</p>
        {sp.kind === 'fund' && v.fund > 0 && v.taxWatch >= 0 && <p className="mb-flag">{t('marble.about.fundWatch', { name: v.names[v.taxWatch] })}</p>}
        {sp.kind === 'key' && <p className="hint">{t('marble.keys')}: {v.deckCount + (v.passHolder >= 0 ? 1 : 0)} / {CARDS.length}</p>}
      </section>
    );
  }
  const owner = land.owner;
  const mineHere = owner === me && manage;
  return (
    <section className={`mb-card ${owner >= 0 ? `owned seat-${owner}` : ''}`} data-testid="mb-card">
      <span className={`mb-band g${sp.group}`} />
      <header>
        <h3>
          <CityFlag i={i} t={t} /> {spaceName(i, t)} <small>{sp.code}</small> <small className="mb-country">{countryName(i, t)}</small>
        </h3>
        {close}
      </header>
      <p>{owner >= 0 ? t('marble.owner', { name: v.names[owner] }) : t('marble.unowned')}</p>
      {land.mortgaged && <p className="mb-flag">{t('marble.mortgaged')}</p>}
      <p className="hint">{t('marble.price', { a: fmt(sp.price!) })}</p>
      <p className="hint">{t('marble.house', { a: fmt(sp.house!) })}</p>
      <table className="mb-tolls">
        <caption>{t('marble.tollTable')}</caption>
        <tbody>
          {TOLL_MULT.map((_, lv) => (
            <tr key={lv} className={owner >= 0 && land.level === lv ? 'now' : ''}>
              <th scope="row">{t(`marble.lv${lv}`)}</th>
              <td>{fmt(baseToll(i, lv))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {owner >= 0 && (
        <>
          <p className="mb-tollnow">{t('marble.tollNow', { a: fmt(tollNow(v, i)) })}</p>
          {wholeGroup(v.lands, i) && <p className="hint">{t('marble.group')}</p>}
        </>
      )}
      {mineHere && (
        <div className="mb-actions">
          {land.level > 0 && (
            <button onClick={() => act({ type: 'sell', space: i })} data-testid="mb-sell">
              {t('marble.sell', { a: fmt(sellValue(i)) })}
            </button>
          )}
          {land.level === 0 && !land.mortgaged && (
            <button onClick={() => act({ type: 'mortgage', space: i })} data-testid="mb-mortgage">
              {t('marble.mortgage', { a: fmt(mortgageValue(i)) })}
            </button>
          )}
          {land.mortgaged && v.phase !== 'debt' && (
            <button disabled={v.cash[me] < redeemCost(i)} onClick={() => act({ type: 'redeem', space: i })} data-testid="mb-redeem">
              {t('marble.redeem', { a: fmt(redeemCost(i)) })}
            </button>
          )}
        </div>
      )}
      {flying && i !== TOUR && (
        <div className="mb-actions">
          <button className="primary" onClick={() => act({ type: 'fly', to: i })} data-testid="mb-fly-card">
            {t('marble.b.fly', { space: spaceName(i, t) })}
          </button>
        </div>
      )}
    </section>
  );
}

function Ledger({ v, me, t, fmt }: { v: View; me: number; t: T; fmt: (n: number) => string }) {
  const watched = v.fund > 0 && v.phase !== 'over' ? v.taxWatch : -1;
  return (
    <section className="mb-ledger" aria-label={t('marble.ledger')}>
      <h3>{t('marble.ledger')}</h3>
      <ol>
        {v.names.map((name, s) => {
          const cities = v.lands.filter((l) => l?.owner === s).length;
          return (
            <li key={s} className={`${s === v.current && v.phase !== 'over' ? 'now' : ''} ${v.out[s] ? 'out' : ''}`} data-testid={`mb-player-${s}`}>
              <i className={`mb-pawn seat-${s}`}>{s + 1}</i>
              <span className="mb-who">
                <strong>
                  {name}
                  {s === me && ` (${t('lobby.you')})`}
                </strong>
                <span className="mb-tags">
                  {v.out[s] ? (
                    <small className="mb-tag">{t('marble.out')}</small>
                  ) : (
                    <>
                      <small>{t('marble.cities', { count: cities })}</small>
                      {v.island[s] >= 0 && <small className="mb-tag">{t('marble.onIsland')}</small>}
                      {v.tour[s] && <small className="mb-tag">{t('marble.flying')}</small>}
                      {v.passHolder === s && <small className="mb-tag">{t('marble.hasPass')}</small>}
                      {watched === s && (
                        <small className="mb-tag audit" data-testid="mb-audit-tag">
                          {t('marble.auditTag')}
                        </small>
                      )}
                      <KeptTags v={v} seat={s} t={t} />
                    </>
                  )}
                </span>
              </span>
              <span className="mb-cash">
                <Cash seat={s} value={v.cash[s]} fmt={fmt} />
                <small>{t('marble.worth', { a: fmt(v.worth[s]) })}</small>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function OfferView({ o, v, t, fmt }: { o: Offer; v: View; t: T; fmt: (n: number) => string }) {
  const side = (who: number, cities: number[], cash: number) => (
    <div className="mb-offer-side">
      <span className="hint">{t('marble.t.gives', { name: v.names[who] })}</span>
      <div className="mb-chips">
        {cities.map((c) => (
          <span key={c} className="mb-chip static">
            <span className={`mb-swatch g${BOARD[c].group}`} />
            <CityFlag i={c} t={t} />
            {spaceName(c, t)}
            {v.lands[c]?.mortgaged && <small>{t('marble.mortgaged')}</small>}
            <CityTerms c={c} v={v} t={t} fmt={fmt} />
          </span>
        ))}
        {cash > 0 && <span className="mb-chip static">{t('marble.t.cashLine', { a: fmt(cash) })}</span>}
        {!cities.length && cash <= 0 && <span className="hint">{t('marble.t.nothing')}</span>}
      </div>
    </div>
  );
  return (
    <div className="mb-offer" data-testid="mb-offer">
      <p>{t('marble.t.offer', { from: v.names[o.from], to: v.names[o.to] })}</p>
      {side(o.from, o.give, o.cash)}
      {side(o.to, o.get, -o.cash)}
      {isGiveaway(o) && (
        <p className="hint" data-testid="mb-offer-free">
          {t('marble.t.free', { from: v.names[o.from] })}
        </p>
      )}
      {[...o.give, ...o.get].some((c) => (v.lands[c]?.level ?? 0) > 0) && <p className="hint" data-testid="mb-offer-buildings">{t('marble.t.buildings')}</p>}
    </div>
  );
}

function TradeForm({ v, me, t, fmt, onCancel, onSend }: { v: View; me: number; t: T; fmt: (n: number) => string; onCancel: () => void; onSend: (o: Omit<Offer, 'from'>) => void }) {
  const others = v.names.flatMap((_, i) => (i !== me && !v.out[i] ? [i] : []));
  const [to, setTo] = useState(others[0] ?? -1);
  const [give, setGive] = useState<number[]>([]);
  const [get, setGet] = useState<number[]>([]);
  const [amount, setAmount] = useState(0);
  const [iPay, setIPay] = useState(true);
  const tradable = (seat: number) => v.lands.flatMap((l, i) => (l && l.owner === seat ? [i] : []));
  const toggle = (list: number[], set: (x: number[]) => void, c: number) => set(list.includes(c) ? list.filter((x) => x !== c) : [...list, c]);
  const payer = iPay ? me : to;
  const cash = Math.max(0, Math.min(Math.round(amount) || 0, v.cash[payer] ?? 0));
  const ready = to >= 0 && give.length + get.length > 0;
  const offer = { to, give, get, cash: iPay ? cash : -cash };
  // A giveaway is confirmed once; any change to the form takes the question back.
  const sig = JSON.stringify(offer);
  const [askedSig, setAskedSig] = useState('');
  const asking = ready && isGiveaway(offer) && askedSig === sig;
  const gift = [...give.map((c) => spaceName(c, t)), ...(cash > 0 && iPay ? [t('marble.t.cashLine', { a: fmt(cash) })] : [])].join(', ');
  const chips = (seat: number, list: number[], set: (x: number[]) => void, id: string) => {
    const cities = tradable(seat);
    if (!cities.length) return <p className="hint">{t('marble.t.none')}</p>;
    return (
      <div className="mb-chips">
        {cities.map((c) => (
          <button key={c} type="button" className={`mb-chip ${list.includes(c) ? 'on' : ''}`} aria-pressed={list.includes(c)} onClick={() => toggle(list, set, c)} data-testid={`mb-${id}-${c}`}>
            <span className={`mb-swatch g${BOARD[c].group}`} />
            <CityFlag i={c} t={t} />
            {spaceName(c, t)}
            {v.lands[c]?.mortgaged && <small>{t('marble.mortgaged')}</small>}
            <CityTerms c={c} v={v} t={t} fmt={fmt} />
          </button>
        ))}
      </div>
    );
  };
  return (
    <div className="mb-trade" data-testid="mb-trade-form">
      <h3>{t('marble.t.title')}</h3>
      <fieldset className="field">
        <legend>{t('marble.t.with')}</legend>
        <div className="seg small" role="radiogroup">
          {others.map((o) => (
            <button
              key={o}
              role="radio"
              aria-checked={to === o}
              className={to === o ? 'on' : ''}
              onClick={() => {
                setTo(o);
                setGet([]);
              }}
              data-testid={`mb-partner-${o}`}
            >
              {v.names[o]}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="mb-trade-cols">
        <div>
          <h4>{t('marble.t.give')}</h4>
          {chips(me, give, setGive, 'give')}
        </div>
        <div>
          <h4>{t('marble.t.get')}</h4>
          {to >= 0 && chips(to, get, setGet, 'get')}
        </div>
      </div>
      <fieldset className="field">
        <legend>{t('marble.t.cash')}</legend>
        <div className="mb-cashrow">
          <div className="seg small" role="radiogroup">
            <button role="radio" aria-checked={iPay} className={iPay ? 'on' : ''} onClick={() => setIPay(true)} data-testid="mb-ipay">
              {t('marble.t.iPay')}
            </button>
            <button role="radio" aria-checked={!iPay} className={!iPay ? 'on' : ''} onClick={() => setIPay(false)} data-testid="mb-theypay">
              {t('marble.t.theyPay')}
            </button>
          </div>
          <input type="number" inputMode="numeric" min={0} step={10} max={v.cash[payer] ?? 0} value={amount} onChange={(e) => setAmount(Number(e.target.value))} aria-label={t('marble.t.cash')} data-testid="mb-cash-input" />
          <span className="hint">≤ {fmt(v.cash[payer] ?? 0)}</span>
        </div>
      </fieldset>
      {ready && isAskForNothing(offer) && (
        <p className="hint" data-testid="mb-trade-askonly">
          {t('marble.t.askOnly', { to: v.names[to] })}
        </p>
      )}
      <p className="hint">{t('marble.t.rule')}</p>
      <p className="hint">{t('marble.t.left', { count: TRADES_PER_TURN - v.trades })}</p>
      {asking ? (
        <div className="mb-confirm" role="alert" data-testid="mb-gift-confirm">
          <p>{t(cash > 0 && iPay ? 'marble.t.giftAskCash' : 'marble.t.giftAsk', { what: gift, to: v.names[to] })}</p>
          <div className="mb-confirm-actions">
            <button className="primary" autoFocus onClick={() => setAskedSig('')} data-testid="mb-gift-fix">
              {t('marble.t.giftFix')}
            </button>
            <button onClick={() => onSend(offer)} data-testid="mb-gift-send">
              {t('marble.t.giftSend')}
            </button>
          </div>
        </div>
      ) : (
        <div className="mb-actions">
          <button className="primary" disabled={!ready} onClick={() => (isGiveaway(offer) ? setAskedSig(sig) : onSend(offer))} data-testid="mb-send">
            {t('marble.b.send')}
          </button>
          <button onClick={onCancel} data-testid="mb-cancel">
            {t('marble.b.cancel')}
          </button>
        </div>
      )}
    </div>
  );
}

function OptionsForm({ options, disabled, set, t }: GameOptionsProps<Options>) {
  return (
    <>
      <fieldset className="field" disabled={disabled}>
        <legend>{t('marble.opt.rounds')}</legend>
        <div className="seg" role="radiogroup">
          {ROUND_OPTIONS.map((n) => (
            <button key={n} role="radio" aria-checked={options.rounds === n} className={options.rounds === n ? 'on' : ''} disabled={disabled} data-testid={`mb-rounds-${n}`} onClick={() => set({ rounds: n })}>
              {n ? t('marble.opt.r', { n }) : t('marble.opt.none')}
            </button>
          ))}
        </div>
        <p className="hint">{t('marble.opt.hint')}</p>
      </fieldset>
      <fieldset className="field" disabled={disabled}>
        <legend>{t('marble.opt.broke')}</legend>
        <div className="seg" role="radiogroup">
          {[true, false].map((on) => (
            <button key={String(on)} role="radio" aria-checked={(options.bankruptEnds !== false) === on} className={(options.bankruptEnds !== false) === on ? 'on' : ''} disabled={disabled} data-testid={`mb-broke-${on ? 'ends' : 'on'}`} onClick={() => set({ bankruptEnds: on })}>
              {t(on ? 'marble.opt.brokeEnds' : 'marble.opt.brokeOn')}
            </button>
          ))}
        </div>
        <p className="hint">{t('marble.opt.brokeHint')}</p>
      </fieldset>
    </>
  );
}

export default defineGame<View, Options>({
  ownChat: true,
  Screen,
  Options: OptionsForm,
  rulebook,
  text,
  // A trade offer waits on the other player and comes back: still the same turn, one cue.
  turnOwner: (v) => (v.phase === 'over' ? null : v.current),
  // A game that ends on a bankruptcy shows the move and the cities going back to the bank before the results.
  resultDelay: (v) => (v.end === 'bankrupt' || v.end === 'last' ? ARRIVAL_WAIT_MS + BROKE_MS : 0),
  resultNote: (result, seat, t) => {
    const note = result.standings.find((s) => s.seat === seat)?.note;
    return note ? t(`marble.note.${note}`) : null;
  },
});

/** What a city in a trade comes with: its building level and the toll it charges now. */
function CityTerms({ c, v, t, fmt }: { c: number; v: View; t: T; fmt: (n: number) => string }) {
  const level = v.lands[c]?.level ?? 0;
  return (
    <small className="mb-terms" data-testid={`mb-terms-${c}`} data-level={level}>
      {level > 0 ? <b>{t(`marble.lv${level}`)}</b> : t(`marble.lv${level}`)} · {t('marble.t.toll', { a: fmt(toll(v.lands, c)) })}
    </small>
  );
}
