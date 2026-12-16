import type { ReactNode } from 'react';
import type { T } from '../../../ui/i18n.ts';
import { type Land, type View, toll } from '../engine.ts';
import { BOARD, MAX_LEVEL, SPACES } from '../engine/board.ts';
import { CityFlag, countryName } from './Flag.tsx';

/** Space i on the 9 × 9 ring: Start bottom right, then left along the bottom, up, right along the top, down. */
export function cellPlace(i: number): { row: number; col: number; side: 'b' | 'l' | 't' | 'r' } {
  if (i <= 8) return { row: 9, col: 9 - i, side: 'b' };
  if (i <= 16) return { row: 9 - (i - 8), col: 1, side: 'l' };
  if (i <= 24) return { row: 1, col: 1 + (i - 16), side: 't' };
  return { row: 1 + (i - 24), col: 9, side: 'r' };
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
  const faces = dice ?? [0, 0];
  return (
    <div className={`mb-dice ${dice ? '' : 'idle'} ${dice && dice[0] === dice[1] ? 'double' : ''}`} role="img" aria-label={dice ? t('marble.dice', { a: dice[0], b: dice[1] }) : t('marble.noDice')} data-testid="mb-dice" data-dice={dice ? dice.join('') : ''}>
      {faces.map((f, k) => (
        <span key={`${k}-${f}`} className="mb-die">
          {Array.from({ length: 9 }, (_, p) => (
            <i key={p} className={(pips[f] ?? []).includes(p) ? 'on' : ''} />
          ))}
        </span>
      ))}
    </div>
  );
}

function Pips({ land, t }: { land: Land; t: T }) {
  if (land.mortgaged) return <span className="mb-mort">{t('marble.mortgaged')}</span>;
  if (!land.level) return null;
  return (
    <span className="mb-pips" aria-label={t(`marble.lv${land.level}`)}>
      {land.level === MAX_LEVEL ? <i className="hotel" /> : Array.from({ length: land.level }, (_, k) => <i key={k} />)}
    </span>
  );
}

export function Board({ view, t, lang, selected, target, onSelect, children, overlay }: { view: View; t: T; lang: string; selected: number | null; target: boolean; onSelect: (i: number) => void; children: ReactNode; overlay?: ReactNode }) {
  return (
    <div className={`mb-board ${target ? 'targeting' : ''}`} aria-label={t('marble.board')} data-testid="mb-board">
      {Array.from({ length: SPACES }, (_, i) => {
        const sp = BOARD[i];
        const { row, col, side } = cellPlace(i);
        const land = view.lands[i];
        const owner = land && land.owner >= 0 ? land.owner : -1;
        const here = view.pos.flatMap((p, s) => (p === i && !view.out[s] ? [s] : []));
        const corner = i % 8 === 0;
        const label = [
          spaceName(i, t),
          countryName(i, t),
          sp.kind === 'city' && owner < 0 ? t('marble.price', { a: money(sp.price!, lang) }) : '',
          owner >= 0 ? t('marble.owner', { name: view.names[owner] }) : '',
          owner >= 0 && land ? t(`marble.lv${land.level}`) : '',
          ...here.map((s) => view.names[s]),
        ]
          .filter(Boolean)
          .join(', ');
        return (
          <button
            key={i}
            type="button"
            className={`mb-cell ${sp.kind} side-${side} ${corner ? 'corner' : ''} ${owner >= 0 ? `owned seat-${owner}` : ''} ${selected === i ? 'sel' : ''} ${land?.mortgaged ? 'mortgaged' : ''}`}
            style={{ gridRow: row, gridColumn: col }}
            onClick={() => onSelect(i)}
            aria-label={label}
            aria-pressed={selected === i}
            data-testid={`mb-cell-${i}`}
            data-owner={owner}
          >
            {sp.kind === 'city' ? (
              <>
                <span className={`mb-band g${sp.group}`}>
                  <CityFlag i={i} t={t} />
                </span>
                <span className="mb-code">{sp.code}</span>
                <span className="mb-sub">{short(owner >= 0 ? toll(view.lands, i) : sp.price!)}</span>
                {land && <Pips land={land} t={t} />}
              </>
            ) : (
              <span className="mb-code mb-word">{t(`marble.short.${sp.kind}`)}</span>
            )}
            {here.length > 0 && (
              <span className="mb-pawns">
                {here.map((s) => (
                  <i key={s} className={`mb-pawn seat-${s} ${s === view.current ? 'now' : ''}`} data-testid={`mb-pawn-${s}`}>
                    {s + 1}
                  </i>
                ))}
              </span>
            )}
          </button>
        );
      })}
      <div className="mb-center">{children}</div>
      {overlay}
    </div>
  );
}
