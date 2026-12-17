import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { T } from '../../ui/i18n.ts';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { Felt } from '../../ui/kit.tsx';
import { useDockLog } from '../../ui/tableChat.tsx';
import { type Disc, type Options, type View, WIN_OPTIONS } from './engine.ts';
import { rulebook } from './rulebook.tsx';
import { text } from './text.ts';
import './styles.css';

/** A drawn flower or skull: simple shapes of our own, painted with currentColor. */
function Glyph({ disc }: { disc: Disc }) {
  return disc === 'rose' ? (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="sk-glyph">
      {[0, 72, 144, 216, 288].map((a) => (
        <ellipse key={a} cx="12" cy="7" rx="3.6" ry="4.6" transform={`rotate(${a} 12 12)`} />
      ))}
      <circle cx="12" cy="12" r="3" className="sk-heart" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="sk-glyph">
      <path d="M12 3c-4.7 0-8 3.2-8 7.4 0 2.6 1.3 4.4 3 5.4V19a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3.2c1.7-1 3-2.8 3-5.4C20 6.2 16.7 3 12 3Z" />
      <circle cx="8.8" cy="11" r="2" className="sk-heart" />
      <circle cx="15.2" cy="11" r="2" className="sk-heart" />
      <path d="M11 15.2h2l-1-2Z" className="sk-heart" />
    </svg>
  );
}

/** One disc: face down (a back), or face up with its glyph. */
function DiscChip({ disc, label, small, mine }: { disc: Disc | null; label: string; small?: boolean; mine?: boolean }) {
  return (
    <span className={`sk-disc ${disc ? `up ${disc}` : 'down'} ${small ? 'small' : ''} ${mine ? 'mine' : ''}`} role="img" aria-label={label}>
      {disc && <Glyph disc={disc} />}
    </span>
  );
}

/*
 * How the mats tile the board: the column count that gives the biggest discs in the space there is.
 * The disc size itself is CSS (styles.css, .sk-mats); these constants mirror its formula, so the
 * choice made here is the one CSS then draws. One column lays each mat out as a row (name, pile,
 * points side by side), which is what a phone's short wide board wants.
 */
const GAP = 12; // --space-sm
const DISC_MAX = 128;
const STACK_W = 3.45; // a full pile of four overlapping discs, in disc widths
const STACK_PAD_W = 28; // mat padding and border, across
const STACK_PAD_H = 88; // name line, points line, padding and gaps, down
const ROW_GAP = 8; // --space-xs
const ROW_PAD_W = 220; // name and points beside the pile
const ROW_PAD_H = 12;
const MAT_MIN_W = 150; // narrower and a mat's name and status no longer fit side by side
type BoardLayout = { cols: number; rows: number; row: boolean };
function pickLayout(n: number, w: number, h: number): BoardLayout {
  let best: BoardLayout & { d: number } = { cols: Math.min(n, 2), rows: Math.ceil(n / 2), row: false, d: -Infinity };
  for (let cols = n; cols >= 1; cols--) {
    const rows = Math.ceil(n / cols);
    if (cols > 1 && (w - (cols - 1) * GAP) / cols < MAT_MIN_W) continue;
    const d = Math.min(DISC_MAX, ((w - (cols - 1) * GAP) / cols - STACK_PAD_W) / STACK_W, (h - (rows - 1) * GAP) / rows - STACK_PAD_H);
    // Near-equal sizes: the grid with fewer empty cells wins (2x2 over 3+1).
    const empty = (c: number, r: number) => c * r - n;
    if (d > best.d + 2 || (d > best.d - 2 && empty(cols, rows) < empty(best.cols, best.rows))) best = { cols, rows, row: false, d };
  }
  const d = Math.min(72, (w - ROW_PAD_W) / STACK_W, (h - (n - 1) * ROW_GAP) / n - ROW_PAD_H);
  if (d > best.d + 0.5) best = { cols: 1, rows: n, row: true, d };
  return best;
}
function useBoardLayout(n: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<BoardLayout>({ cols: n, rows: 1, row: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const next = pickLayout(n, el.offsetWidth, el.offsetHeight);
      setLayout((l) => (l.cols === next.cols && l.row === next.row && l.rows === next.rows ? l : { cols: next.cols, rows: next.rows, row: next.row }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [n]);
  return [ref, layout] as const;
}

const discName = (t: T, d: Disc) => t(d === 'rose' ? 'skull.rose' : 'skull.skull');

function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  const v = view;
  const playing = room.phase === 'playing';
  const pendingMe = playing && me >= 0 && !!room.seats[me]?.pending;
  const isOut = (i: number) => v.out.includes(i);
  const challenger = v.bidder;
  const minBid = Math.max(1, v.bid + 1);
  const [bid, setBid] = useState(minBid);
  // Each new decision starts from the lowest legal bid.
  useEffect(() => setBid(minBid), [minBid, v.round]);
  const canBid = pendingMe && (v.phase === 'place' || v.phase === 'bid') && minBid <= v.total;
  const flipping = pendingMe && v.phase === 'flip';
  const shownOf = (i: number) => v.shown.filter((x) => x.seat === i).map((x) => x.disc);
  const skullHit = v.shown.find((x) => x.disc === 'skull');
  const mine = v.mine;
  const [boardRef, layout] = useBoardLayout(v.names.length);
  // No log to show (only the last round's result), so the table's dock has the room chat pill alone; a phone keeps the frame's chat button.
  const dock = useDockLog(null);

  // The one-line prompt for whoever must decide now; else what the table is doing.
  let prompt: string;
  if (v.phase === 'done') prompt = t('skull.over', { name: v.names[v.winner] });
  else if (v.phase === 'success') prompt = t('skull.success', { name: v.names[challenger], n: v.bid });
  else if (v.phase === 'fail') prompt = t('skull.fail', { name: v.names[challenger], owner: v.names[skullHit?.seat ?? 0] });
  else if (pendingMe)
    prompt =
      v.phase === 'open'
        ? t('skull.p.open')
        : v.phase === 'place'
          ? mine && (mine.handRoses > 0 || mine.handSkull)
            ? t('skull.p.place')
            : t('skull.p.mustBid')
          : v.phase === 'bid'
            ? t('skull.p.bid', { n: v.bid, name: v.names[challenger] })
            : v.phase === 'flip'
              ? t('skull.p.flip', { left: v.bid - v.shown.length })
              : v.phase === 'lose'
                ? t('skull.p.lose')
                : t('skull.p.start');
  else if (v.phase === 'open') prompt = mine && mine.stack.length ? t('skull.w.open') : t('skull.w.openWatch');
  else if (v.phase === 'flip') prompt = t('skull.w.flip', { name: v.names[challenger], n: v.bid, done: v.shown.length });
  else if (v.phase === 'lose') prompt = t('skull.w.lose', { name: v.names[challenger] });
  else if (v.phase === 'choose-start') prompt = t('skull.w.start', { name: v.names[challenger] });
  else if (v.phase === 'bid') prompt = t('skull.w.bid', { n: v.bid, name: v.names[challenger] });
  else prompt = t('skull.w.place', { name: v.names[v.turn] });

  const last = v.last;
  const lastLine =
    last && v.phase === 'open'
      ? last.success
        ? t('skull.last.won', { name: v.names[last.challenger], n: last.bid })
        : last.eliminated
          ? last.skullOwner === last.challenger
            ? t('skull.last.ownOut', { name: v.names[last.challenger] })
            : t('skull.last.out', { name: v.names[last.challenger], owner: v.names[last.skullOwner] })
          : last.skullOwner === last.challenger
            ? t('skull.last.own', { name: v.names[last.challenger] })
            : t('skull.last.lost', { name: v.names[last.challenger], owner: v.names[last.skullOwner] })
      : null;

  return (
    <div className="sk" data-dock={dock || undefined} data-testid="sk" data-phase={v.phase} data-round={v.round}>
      <div className="sk-head">
        <p className="sk-round">{t('skull.round', { n: v.round })}</p>
        <p className="sk-meta">
          <span data-testid="sk-total">{t('skull.total', { count: v.total })}</span>
          {v.bid > 0 && (
            <span className="sk-bid" data-testid="sk-bid">
              {t('skull.highBid', { n: v.bid, name: v.names[challenger] })}
            </span>
          )}
          <span>{t('skull.goal', { count: v.wins })}</span>
        </p>
      </div>

      <p className={`sk-prompt ${pendingMe ? 'you' : ''} ${v.phase === 'fail' ? 'bad' : v.phase === 'success' ? 'good' : ''}`} data-testid="sk-prompt" aria-live="polite">
        {prompt}
      </p>
      {lastLine && (
        <p className="hint" data-testid="sk-last">
          {lastLine}
          {mine?.lost && last && !last.success && last.challenger === me && ` ${t('skull.youLost', { disc: discName(t, mine.lost) })}`}
        </p>
      )}

      <Felt label={t('skull.table')}>
        <div className="sk-board" ref={boardRef}>
        <ul className={`sk-mats ${layout.row ? 'row' : ''}`} style={{ '--cols': layout.cols, '--rows': layout.rows } as CSSProperties}>
          {v.names.map((name, i) => {
            const size = v.stackSizes[i];
            const up = shownOf(i);
            const down = size - v.flipped[i];
            const target = flipping && i !== me && down > 0;
            const own = i === me && mine;
            const discs: { disc: Disc | null; mine?: boolean }[] = [];
            // Bottom first: hidden discs (your own show their face to you), then the flipped ones on top.
            for (let k = 0; k < down; k++) discs.push(own ? { disc: mine.stack[k], mine: true } : { disc: null });
            for (const d of [...up].reverse()) discs.push({ disc: d });
            const status = isOut(i)
              ? t('skull.out')
              : v.phase === 'open'
                ? size > 0
                  ? t('skull.placed')
                  : t('skull.placing')
                : v.passed[i] && (v.phase === 'bid' || v.phase === 'flip')
                  ? t('skull.passed')
                  : v.bids[i] !== null
                    ? t('skull.bidOf', { n: v.bids[i]! })
                    : null;
            const body = (
              <>
                <span className="sk-mat-top">
                  <span className={`sk-seat c${i % 8}`} aria-hidden="true" />
                  <span className="sk-name">
                    {name}
                    {i === me && <small> ({t('lobby.you')})</small>}
                  </span>
                  {target ? <span className="sk-flip-cue">{t('skull.flipCue')}</span> : status && <span className={`sk-status ${isOut(i) ? 'out' : ''}`}>{status}</span>}
                </span>
                <span className="sk-pile" data-testid={`sk-pile-${i}`} data-size={size}>
                  {discs.length ? (
                    discs.map((d, k) => (
                      <DiscChip key={k} disc={d.disc} mine={d.mine} label={d.disc ? discName(t, d.disc) + (d.mine ? ` (${t('skull.hidden')})` : '') : t('skull.faceDown')} />
                    ))
                  ) : (
                    <span className="sk-empty">{isOut(i) ? '' : t('skull.noDiscs')}</span>
                  )}
                </span>
                <span className="sk-mat-foot">
                  <span className="sk-points" aria-label={t('skull.pointsOf', { count: v.points[i] })}>
                    {Array.from({ length: v.wins }, (_, k) => (
                      <span key={k} className={`sk-pip ${k < v.points[i] ? 'on' : ''}`} />
                    ))}
                  </span>
                  <span className="sk-own" data-testid={`sk-owned-${i}`}>
                    {t('skull.owns', { count: v.discs[i] })}
                  </span>
                </span>
              </>
            );
            const cls = `sk-mat ${i === challenger && ['flip', 'success', 'fail', 'lose'].includes(v.phase) ? 'challenger' : ''} ${i === v.turn && playing && (v.phase === 'place' || v.phase === 'bid') ? 'turn' : ''} ${isOut(i) ? 'is-out' : ''} ${skullHit?.seat === i ? 'hit' : ''}`;
            return (
              <li key={i} className={cls} data-testid={`sk-mat-${i}`}>
                {target ? (
                  <button className="sk-mat-btn" onClick={() => act({ type: 'flip', seat: i })} data-testid={`sk-flip-${i}`} aria-label={t('skull.flipOf', { name })}>
                    {body}
                  </button>
                ) : (
                  <div className="sk-mat-box">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
        </div>
        {v.shown.length > 0 && (
          <div className="sk-shown" data-testid="sk-shown">
            <span className="sk-shown-label">{t('skull.flipped', { done: v.shown.length, n: v.bid })}</span>
            <span className="sk-shown-row">
              {v.shown.map((x, k) => (
                <DiscChip key={k} disc={x.disc} small label={`${v.names[x.seat]}: ${discName(t, x.disc)}`} />
              ))}
            </span>
          </div>
        )}
      </Felt>

      {mine && playing && !isOut(me) && (
        <section className="sk-me" data-decision={pendingMe ? 'mine' : undefined} aria-label={t('skull.yourDiscs')}>
          <div className="sk-hand" data-testid="sk-hand">
            <span className="sk-hand-label">{t('skull.inHand')}</span>
            {mine.handRoses + (mine.handSkull ? 1 : 0) === 0 && <span className="hint">{t('skull.handEmpty')}</span>}
            {Array.from({ length: mine.handRoses }, (_, k) => (
              <DiscChip key={`r${k}`} disc="rose" label={t('skull.rose')} />
            ))}
            {mine.handSkull && <DiscChip disc="skull" label={t('skull.skull')} />}
          </div>

          {pendingMe && (v.phase === 'open' || v.phase === 'place') && (mine.handRoses > 0 || mine.handSkull) && (
            <div className="sk-actions">
              <button className="sk-place" disabled={mine.handRoses < 1} onClick={() => act({ type: 'place', disc: 'rose' })} data-testid="sk-place-rose">
                <DiscChip disc="rose" small label="" /> {t('skull.placeRose')}
              </button>
              <button className="sk-place" disabled={!mine.handSkull} onClick={() => act({ type: 'place', disc: 'skull' })} data-testid="sk-place-skull">
                <DiscChip disc="skull" small label="" /> {t('skull.placeSkull')}
              </button>
            </div>
          )}

          {canBid && (
            <div className="sk-actions sk-bidbar">
              <div className="sk-stepper" role="group" aria-label={t('skull.bidLabel')}>
                <button className="sk-step" onClick={() => setBid((b) => Math.max(minBid, b - 1))} disabled={bid <= minBid} aria-label={t('skull.less')} data-testid="sk-less">
                  −
                </button>
                <output className="sk-bidnum" data-testid="sk-bidnum" aria-live="polite">
                  {bid}
                </output>
                <button className="sk-step" onClick={() => setBid((b) => Math.min(v.total, b + 1))} disabled={bid >= v.total} aria-label={t('skull.more')} data-testid="sk-more">
                  +
                </button>
              </div>
              <button className="primary" onClick={() => act({ type: 'bid', n: bid })} data-testid="sk-bid-go">
                {v.phase === 'place' ? t('skull.startBid', { n: bid }) : t('skull.raise', { n: bid })}
              </button>
              {v.phase === 'bid' && (
                <button onClick={() => act({ type: 'pass' })} data-testid="sk-pass">
                  {t('skull.pass')}
                </button>
              )}
            </div>
          )}
          {pendingMe && v.phase === 'bid' && !canBid && (
            <div className="sk-actions">
              <button onClick={() => act({ type: 'pass' })} data-testid="sk-pass">
                {t('skull.pass')}
              </button>
            </div>
          )}

          {pendingMe && v.phase === 'lose' && (
            <div className="sk-actions">
              <button disabled={mine.roses < 1} onClick={() => act({ type: 'discard', disc: 'rose' })} data-testid="sk-lose-rose">
                <DiscChip disc="rose" small label="" /> {t('skull.loseRose')}
              </button>
              <button disabled={!mine.skull} onClick={() => act({ type: 'discard', disc: 'skull' })} data-testid="sk-lose-skull">
                <DiscChip disc="skull" small label="" /> {t('skull.loseSkull')}
              </button>
            </div>
          )}

        </section>
      )}
      {mine && playing && isOut(me) && <p className="hint">{t('skull.youOut')}</p>}
      {/* Knocked out by your own skull: you still choose who starts, so this sits outside your (now empty) discs. */}
      {pendingMe && v.phase === 'choose-start' && (
        <div className="sk-actions" data-decision="mine" role="group" aria-label={t('skull.p.start')}>
          {v.names.map((name, i) =>
            isOut(i) ? null : (
              <button key={i} onClick={() => act({ type: 'start', seat: i })} data-testid={`sk-start-${i}`}>
                {name}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function OptionsForm({ options, disabled, set, t }: GameOptionsProps<Options>) {
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{t('skull.winsOption')}</legend>
      <div className="seg" role="radiogroup">
        {WIN_OPTIONS.map((w) => (
          <button key={w} role="radio" aria-checked={options.wins === w} className={options.wins === w ? 'on' : ''} disabled={disabled} data-testid={`sk-wins-${w}`} onClick={() => set({ wins: w })}>
            {w}
          </button>
        ))}
      </div>
      <small className="hint">{t('skull.winsHint')}</small>
    </fieldset>
  );
}

export default defineGame<View, Options>({
  Screen,
  Options: OptionsForm,
  dock: true,
  rulebook,
  text,
  resultNote: (result, seat, t) => {
    const note = result.standings.find((s) => s.seat === seat)?.note;
    return note ? t(`skull.note.${note}`) : null;
  },
});
