import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from 'react';
import type { T } from '../../../ui/i18n.ts';
import { ROLL_MS, tumbleFaces } from './walk.ts';
import { Tokens, useRollClock } from './Tokens.tsx';
import { type Land, type View, auditTarget, tollNow } from '../engine.ts';
import { BOARD, MAX_LEVEL, SIDE, SPACES, isCorner } from '../engine/board.ts';
import { CityFlag, countryName } from './Flag.tsx';

/** Grid lines across the board: a corner, SIDE − 1 spaces, a corner (11 × 11 for the 40-space board). */
export const GRID = SIDE + 1;

/** Space i on the GRID × GRID ring: Start bottom right, then left along the bottom, up, right along the top, down. */
export function cellPlace(i: number): { row: number; col: number; side: 'b' | 'l' | 't' | 'r' } {
  if (i <= SIDE) return { row: GRID, col: GRID - i, side: 'b' };
  if (i <= 2 * SIDE) return { row: GRID - (i - SIDE), col: 1, side: 'l' };
  if (i <= 3 * SIDE) return { row: 1, col: 1 + (i - 2 * SIDE), side: 't' };
  return { row: 1 + (i - 3 * SIDE), col: GRID, side: 'r' };
}

export const money = (n: number, lang: string) => n.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US');
/** A figure short enough for a board cell: 1,040 → 1.0k (the city card shows it exactly). */
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** The full name of a space in the viewer's language. */
export function spaceName(i: number, t: T): string {
  const sp = BOARD[i];
  return sp.kind === 'city' ? t(`marble.city.${sp.code}`) : t(`marble.space.${sp.kind}`);
}

/** Two dice with pips: the board's centrepiece. */
export function Dice({ dice, t }: { dice: number[] | null; t: T }) {
  const pips: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  // When anyone rolls, both dice tumble through varied faces (display only), then settle on the server's roll.
  const roll = useRollClock();
  // The tumble frame showing, for the roll it belongs to (a new roll starts again at its first frame).
  const [shownFrame, setFrame] = useState({ n: -1, k: -1 });
  const frame = shownFrame.n === roll.n ? shownFrame.k : -1;
  const final = dice ? dice.join('') : '';
  const tumble = useMemo(() => (dice ? [tumbleFaces(dice[0], TUMBLE.length), tumbleFaces(dice[1], TUMBLE.length)] : null), [roll.n, final]);
  useEffect(() => {
    const left = roll.until - performance.now();
    if (left <= 0) return setFrame({ n: roll.n, k: -1 });
    const timers = TUMBLE.map((at, k) => setTimeout(() => setFrame({ n: roll.n, k }), at * ROLL_MS - (ROLL_MS - left)));
    timers.push(setTimeout(() => setFrame({ n: roll.n, k: -1 }), left + 10));
    return () => timers.forEach(clearTimeout);
  }, [roll]);
  // Read the clock while rendering too, so a new roll never flashes its result before it tumbles.
  const rolling = tumble !== null && performance.now() < roll.until;
  const faces = rolling ? [tumble[0][Math.max(0, frame)], tumble[1][Math.max(0, frame)]] : (dice ?? [0, 0]);
  return (
    <div className={`mb-dice ${dice ? '' : 'idle'} ${rolling ? 'rolling' : ''} ${!rolling && dice && dice[0] === dice[1] ? 'double' : ''}`} role="img" aria-label={dice ? t('marble.dice', { a: dice[0], b: dice[1] }) : t('marble.noDice')} data-testid="mb-dice" data-dice={final} data-rolling={rolling ? '1' : undefined}>
      {faces.map((f, k) => (
        <span key={`${k}-${roll.n}`} className="mb-die">
          {Array.from({ length: 9 }, (_, p) => (
            <i key={p} className={(pips[f] ?? []).includes(p) ? 'on' : ''} />
          ))}
        </span>
      ))}
      {dice && (
        <b className="mb-sum" aria-hidden="true" data-testid="mb-sum">
          = {dice[0] + dice[1]}
        </b>
      )}
    </div>
  );
}
/** When each tumbling face shows, as a share of ROLL_MS: quick at first, slowing down before the dice settle. */
const TUMBLE = [0, 0.085, 0.18, 0.28, 0.39, 0.52, 0.68, 0.85];

function Pips({ land, t }: { land: Land; t: T }) {
  if (land.mortgaged || !land.level) return null;
  return (
    <span className="mb-pips" aria-label={t(`marble.lv${land.level}`)}>
      {land.level === MAX_LEVEL ? <i className="hotel" /> : Array.from({ length: land.level }, (_, k) => <i key={k} />)}
    </span>
  );
}

export function Board({ view, t, lang, selected, target, onSelect, children, overlay }: { view: View; t: T; lang: string; selected: number | null; target: boolean; onSelect: (i: number) => void; children: ReactNode; overlay?: ReactNode }) {
  // The tax office waits on the charity fund for the one richest player (only when there is a fund to lose).
  const watched = view.fund > 0 && view.phase !== 'over' ? auditTarget(view.worth, view.out) : -1;
  return (
    <div className={`mb-board ${target ? 'targeting' : ''}`} style={{ '--mb-mid': SIDE - 1 } as CSSProperties} aria-label={t('marble.board')} data-testid="mb-board">
      {Array.from({ length: SPACES }, (_, i) => {
        const sp = BOARD[i];
        const { row, col, side } = cellPlace(i);
        const land = view.lands[i];
        const owner = land && land.owner >= 0 ? land.owner : -1;
        const here = view.pos.flatMap((p, s) => (p === i && !view.out[s] ? [s] : []));
        const corner = isCorner(i);
        const label = [
          spaceName(i, t),
          countryName(i, t),
          sp.kind === 'city' && owner < 0 ? t('marble.price', { a: money(sp.price!, lang) }) : '',
          owner >= 0 ? t('marble.owner', { name: view.names[owner] }) : '',
          owner >= 0 && land ? t(`marble.lv${land.level}`) : '',
          ...here.map((s) => view.names[s]),
          sp.kind === 'fund' && watched >= 0 ? t('marble.about.fundWatch', { name: view.names[watched] }) : '',
        ]
          .filter(Boolean)
          .join(', ');
        return (
          <button
            key={i}
            type="button"
            className={`mb-cell ${sp.kind} side-${side} ${corner ? 'corner' : ''} ${owner >= 0 ? `owned seat-${owner}` : ''} ${selected === i ? 'sel' : ''} ${land?.mortgaged ? 'mortgaged' : ''} ${sp.kind === 'fund' && watched >= 0 ? 'audit' : ''}`}
            style={{ gridRow: row, gridColumn: col }}
            onClick={() => onSelect(i)}
            aria-label={label}
            aria-pressed={selected === i}
            data-testid={`mb-cell-${i}`}
            data-owner={owner}
          >
            {sp.kind === 'city' ? (
              <>
                {/* On the side columns (wide, short spaces) the band is a strip on the outer edge holding the flag and the pips. */}
                <span className={`mb-band g${sp.group}`}>
                  <CityFlag i={i} t={t} />
                  {land && (side === 'l' || side === 'r') && <Pips land={land} t={t} />}
                </span>
                <span className="mb-code">{sp.code}</span>
                {land?.mortgaged ? <span className="mb-sub mb-mort">{t('marble.mortShort')}</span> : <span className="mb-sub">{short(owner >= 0 ? tollNow(view, i) : sp.price!)}</span>}
                {land && side !== 'l' && side !== 'r' && <Pips land={land} t={t} />}
              </>
            ) : (
              <span className="mb-code mb-word">{t(`marble.short.${sp.kind}`)}</span>
            )}
            {sp.kind === 'fund' && watched >= 0 && (
              <span className="mb-watch" data-testid="mb-fund-watch" data-seat={watched} aria-hidden="true" title={t('marble.about.fundWatch', { name: view.names[watched] })}>
                🚨
              </span>
            )}
          </button>
        );
      })}
      <Tokens view={view} t={t} />
      <div className="mb-center">{children}</div>
      {overlay}
    </div>
  );
}
