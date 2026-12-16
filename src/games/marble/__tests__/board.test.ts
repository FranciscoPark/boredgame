import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type State, toll, tollNow } from '../engine.ts';
import { Board } from '../ui/Board.tsx';

/** The figure a city tile shows (its .mb-sub), read from the server-rendered board. */
function tileFigure(s: State, space: number): string {
  const html = renderToStaticMarkup(createElement(Board, { view: engine.view(s, 0), t: (k: string) => k, lang: 'en', selected: null, target: false, onSelect: () => {}, children: null }));
  const cell = html.slice(html.indexOf(`data-testid="mb-cell-${space}"`));
  return /class="mb-sub">([^<]*)</.exec(cell)![1];
}

describe('the board tile', () => {
  it('shows the toll a visitor pays now: doubled during a city festival', () => {
    const base = engine.setup([{ name: 'A' }, { name: 'B' }] as never, { rounds: 20 }, { random: seeded('t'), now: 0 });
    const lands = base.lands.map((l, i) => (i === 9 ? { owner: 1, level: 2, mortgaged: false } : l));
    const plain: State = { ...base, lands };
    expect(tileFigure(plain, 9)).toBe(String(toll(lands, 9))); // 14 × 8 = 112
    const party: State = { ...plain, festival: [{ seat: 1, space: 9 }] };
    expect(tollNow(party, 9)).toBe(2 * toll(lands, 9));
    expect(tileFigure(party, 9)).toBe(String(tollNow(party, 9))); // 224, what the card and the badge say
  });
});
