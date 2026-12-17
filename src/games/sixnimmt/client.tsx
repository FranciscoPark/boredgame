import { useEffect, useState } from 'react';
import type { T } from '../../ui/i18n.ts';
import { useDockLog } from '../../ui/tableChat.tsx';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { Card, Felt, Hand } from '../../ui/kit.tsx';
import { type Options, type Placement, ROW_MAX, TARGET_OPTIONS, type View, bullheads, sumBulls } from './engine.ts';
import { rulebook } from './rulebook.tsx';
import { text } from './text.ts';
import './styles.css';

/** Penalty level of a card for its corner pips: 1 bullhead, 2 or 3, 5 or 7. */
const level = (b: number) => (b >= 5 ? 3 : b >= 2 ? 2 : 1);

/** The bullheads on a card as pips in its corner. */
function Pips({ card }: { card: number }) {
  const b = bullheads(card);
  return (
    <span className={`sn-pips l${level(b)}`} aria-hidden="true">
      {Array.from({ length: b }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

function NimmtCard({ card, t, size = 'md', ...rest }: { card: number; t: T; size?: 'sm' | 'md' | 'lg'; selected?: boolean; disabled?: boolean; onClick?: () => void; testid?: string }) {
  return <Card value={card} size={size} marks={<Pips card={card} />} label={t('sixnimmt.cardLabel', { card, count: bullheads(card) })} {...rest} />;
}

const seatClass = (seat: number) => `sn-seat-${seat % 8}`;

function placedLine(p: Placement, names: string[], t: T): string {
  if (!p.took) return t('sixnimmt.placed', { name: names[p.seat], card: p.card, row: p.row + 1 });
  const count = sumBulls(p.took);
  return t(p.chose ? 'sixnimmt.choseRow' : 'sixnimmt.sixth', { name: names[p.seat], card: p.card, row: p.row + 1, count });
}

function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  // The room chat is the table's dock at the bottom right (a phone keeps the frame's own chat button). The game keeps no log
  // (only the turn just placed is shown), so the dock has the chat pill alone.
  const dock = useDockLog(null);
  const [sel, setSel] = useState<number | null>(null);
  const seated = me >= 0 && me < view.names.length;
  const picking = seated && view.phase === 'pick' && view.myPick === null;
  const choosing = seated && view.chooser === me;
  const over = view.phase === 'done' || room.phase === 'over';
  // Between rounds and at the end the score table comes first, above the rows.
  const summary = view.phase === 'roundEnd' || view.phase === 'done';
  // A new turn clears a selection that is no longer in the hand.
  useEffect(() => {
    if (sel !== null && !view.hand.includes(sel)) setSel(null);
  }, [view.hand, sel]);

  const last = view.placed[view.placed.length - 1];
  const fresh = new Set(view.placed.map((p) => p.card));
  const next = view.queue[0];

  return (
    <div className="sn" data-dock={dock || undefined} data-testid="sn" data-phase={view.phase} data-round={view.round} data-turn={view.turn}>
      <p className="sn-info" data-testid="sn-info">
        <span>{t('sixnimmt.round', { n: view.round })}</span>
        <span>{t('sixnimmt.turn', { n: Math.min(view.turn + 1, 10) })}</span>
        <span>{t('sixnimmt.target', { n: view.target })}</span>
        {view.tactical && <span>{t('sixnimmt.tacticalOn', { n: view.deckSize })}</span>}
      </p>

      <Felt label={t('sixnimmt.table')}>
        <ol className={`sn-rows ${choosing ? 'choose' : ''}`} data-testid="sn-rows">
          {view.rows.map((row, r) => {
            const bulls = sumBulls(row);
            const full = row.length >= ROW_MAX;
            const body = (
              <>
                <span className="sn-row-head">
                  <b>{t('sixnimmt.row', { n: r + 1 })}</b>
                  <span className="sn-row-bulls">{t('sixnimmt.bulls', { count: bulls })}</span>
                </span>
                <span className="sn-row-cards">
                  {row.map((c, i) => (
                    <span key={c} className={`sn-slot ${fresh.has(c) ? 'fresh' : ''}`}>
                      <NimmtCard card={c} t={t} testid={`sn-row-${r}-${i}`} />
                    </span>
                  ))}
                  {Array.from({ length: ROW_MAX - row.length }, (_, i) => (
                    <span key={`e${i}`} className="sn-slot empty" aria-hidden="true" />
                  ))}
                  <span className={`sn-slot sixth ${full ? 'armed' : ''}`} aria-hidden="true">
                    6
                  </span>
                </span>
              </>
            );
            return (
              <li key={r} className="sn-row" data-testid={`sn-row-${r}`}>
                {choosing ? (
                  <button type="button" className="sn-row-btn" onClick={() => act({ type: 'take', row: r })} data-testid={`sn-take-${r}`} aria-label={t('sixnimmt.takeRow', { n: r + 1, count: bulls })}>
                    {body}
                  </button>
                ) : (
                  <div className="sn-row-btn">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      </Felt>

      {/* Beside the rows on a wide screen (below them on a phone): what just happened, the cards being placed and the scores, or the round's table between rounds. */}
      <aside className="sn-side">
        <p className="sn-event" data-testid="sn-event" aria-live="polite">
          {view.phase === 'choose' && next
            ? choosing
              ? t('sixnimmt.youChoose', { card: next.card })
              : t('sixnimmt.theyChoose', { name: view.names[next.seat], card: next.card })
            : last
              ? placedLine(last, view.names, t)
              : view.phase === 'pick'
                ? t('sixnimmt.newRound')
                : ' '}
        </p>
        {summary ? (
          <RoundSummary view={view} me={me} act={act} t={t} over={over} />
        ) : (
          <>
            {view.queue.length > 0 && (
              <div className="sn-reveal" data-testid="sn-reveal">
                <span className="sn-label">{t('sixnimmt.revealed')}</span>
                <ol className="sn-queue">
                  {view.queue.map((q, i) => (
                    <li key={q.card} className={i === 0 ? 'next' : ''}>
                      <NimmtCard card={q.card} t={t} size="sm" testid={`sn-queue-${q.card}`} />
                      <span className="sn-tag">
                        <span className={`sn-dot ${seatClass(q.seat)}`} aria-hidden="true" />
                        <span>{view.names[q.seat]}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <Scores view={view} me={me} t={t} />
          </>
        )}
      </aside>

      {seated && !over && view.phase !== 'roundEnd' && (
        <section className="sn-mine" data-decision={picking || choosing ? 'mine' : undefined}>
          <p className={`sn-prompt ${picking || choosing ? 'on' : ''}`} data-testid="sn-prompt">
            {choosing
              ? t('sixnimmt.promptChoose')
              : picking
                ? t('sixnimmt.promptPick')
                : view.myPick !== null
                  ? t('sixnimmt.waitOthers', { card: view.myPick })
                  : view.phase === 'pick'
                    ? ''
                    : t('sixnimmt.placing')}
          </p>
          <Hand label={t('sixnimmt.hand')}>
            {view.hand.map((c) => (
              <NimmtCard key={c} card={c} t={t} selected={view.myPick === c || (picking && sel === c)} disabled={!picking} onClick={() => setSel(c)} testid={`sn-card-${c}`} />
            ))}
          </Hand>
          {picking && (
            <button type="button" className="primary sn-play" disabled={sel === null} onClick={() => sel !== null && act({ type: 'play', card: sel })} data-testid="sn-play">
              {sel === null ? t('sixnimmt.pickFirst') : t('sixnimmt.play', { card: sel })}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

/** Running totals: bullheads so far against the target, and this round's share. */
function Scores({ view, me, t }: { view: View; me: number; t: T }) {
  return (
    <section className="sn-scores" aria-label={t('sixnimmt.scores')}>
      <ol>
        {view.names.map((name, i) => (
          <li key={i} className={i === me ? 'me' : ''} data-testid={`sn-score-${i}`}>
            <span className={`sn-dot ${seatClass(i)}`} aria-hidden="true" />
            <span className="sn-name">
              {name}
              {i === me && ` (${t('lobby.you')})`}
            </span>
            <span className="sn-bar" aria-hidden="true">
              <i style={{ scale: `${Math.min(1, view.scores[i] / view.target)} 1` }} />
            </span>
            <b className="sn-total">{view.scores[i]}</b>
            {view.roundPts[i] > 0 && <span className="sn-plus">+{view.roundPts[i]}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function RoundSummary({ view, me, act, t, over }: { view: View; me: number; act: (a: unknown) => void; t: T; over: boolean }) {
  const order = view.names.map((_, i) => i).sort((a, b) => view.scores[a] - view.scores[b] || a - b);
  const waiting = view.phase === 'roundEnd' && me >= 0 && me < view.names.length && !view.ready[me];
  return (
    <section className="sn-summary" data-decision={waiting ? 'mine' : undefined} data-testid="sn-summary">
      <h2>{over ? t('sixnimmt.finalTitle', { n: view.round }) : t('sixnimmt.roundTitle', { n: view.round })}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('sixnimmt.player')}</th>
            <th scope="col">{t('sixnimmt.thisRound')}</th>
            <th scope="col">{t('sixnimmt.total')}</th>
          </tr>
        </thead>
        <tbody>
          {order.map((i) => (
            <tr key={i} className={i === me ? 'me' : ''}>
              <th scope="row">
                <span className="sn-who">
                  <span className={`sn-dot ${seatClass(i)}`} aria-hidden="true" /> {view.names[i]}
                  {i === me && ` (${t('lobby.you')})`}
                  {view.phase === 'roundEnd' && view.ready[i] && <span className="chip good">{t('sixnimmt.ready')}</span>}
                </span>
              </th>
              <td>+{view.roundPts[i]}</td>
              <td className={view.scores[i] >= view.target ? 'bust' : ''}>{view.scores[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {view.phase === 'roundEnd' &&
        (waiting ? (
          <button type="button" className="primary" onClick={() => act({ type: 'next' })} data-testid="sn-next">
            {t('sixnimmt.nextRound')}
          </button>
        ) : (
          <p className="hint">{t('sixnimmt.waitNext')}</p>
        ))}
    </section>
  );
}

function OptionsForm({ options, disabled, set, t, players }: GameOptionsProps<Options>) {
  return (
    <>
      <fieldset className="field" disabled={disabled}>
        <legend>{t('sixnimmt.optTarget')}</legend>
        <div className="seg" role="radiogroup">
          {TARGET_OPTIONS.map((n) => (
            <button key={n} role="radio" aria-checked={options.target === n} className={options.target === n ? 'on' : ''} disabled={disabled} data-testid={`sn-target-${n}`} onClick={() => set({ target: n })}>
              {n}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="check-row">
        <input type="checkbox" disabled={disabled} checked={options.tactical} data-testid="sn-tactical" onChange={(e) => set({ tactical: e.target.checked })} />
        {t('sixnimmt.optTactical', { n: Math.min(104, players * 10 + 4) })}
      </label>
    </>
  );
}

export default defineGame<View, Options>({ dock: true, Screen, Options: OptionsForm, rulebook, text });
