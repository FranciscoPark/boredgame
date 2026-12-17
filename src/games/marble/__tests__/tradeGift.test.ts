import { describe, expect, it } from 'vitest';
import engine, { botMove } from '../engine.ts';
import { text } from '../ui/text.ts';
import { isAskForNothing, isGiveaway } from '../ui/tradeGift.ts';
import { playGame } from './arena.ts';

describe('trade giveaways', () => {
  it('a giveaway gives a city or cash and gets nothing back', () => {
    expect(isGiveaway({ give: [11], get: [], cash: 0 })).toBe(true); // the offer from the game: a city for 0
    expect(isGiveaway({ give: [11, 14], get: [], cash: 0 })).toBe(true);
    expect(isGiveaway({ give: [11], get: [], cash: 50 })).toBe(true); // a city and cash on top, still nothing back
    expect(isGiveaway({ give: [], get: [], cash: 50 })).toBe(true); // cash for nothing
  });

  it('a price, a city or both in return is not a giveaway', () => {
    expect(isGiveaway({ give: [11], get: [], cash: -1 })).toBe(false);
    expect(isGiveaway({ give: [11], get: [], cash: -200 })).toBe(false);
    expect(isGiveaway({ give: [11], get: [5], cash: 0 })).toBe(false);
    expect(isGiveaway({ give: [11], get: [5], cash: -30 })).toBe(false);
    expect(isGiveaway({ give: [], get: [5], cash: 100 })).toBe(false); // buying a city
  });

  it('asking for something and giving nothing is the mirror, not a giveaway', () => {
    expect(isAskForNothing({ give: [], get: [5], cash: 0 })).toBe(true);
    expect(isAskForNothing({ give: [], get: [], cash: -80 })).toBe(true);
    expect(isGiveaway({ give: [], get: [5], cash: 0 })).toBe(false);
    expect(isAskForNothing({ give: [11], get: [5], cash: 0 })).toBe(false);
    expect(isAskForNothing({ give: [], get: [5], cash: 100 })).toBe(false);
    expect(isAskForNothing({ give: [11], get: [], cash: 0 })).toBe(false);
  });

  it('is only a question in the form: the engine still takes a giveaway', () => {
    const players = [{ name: 'A' }, { name: 'B' }] as never;
    const ctx = { random: Math.random, now: 0 } as never;
    const s = engine.setup(players, { rounds: 0, bankruptEnds: false }, ctx);
    s.lands[11] = { owner: 0, level: 0, mortgaged: true };
    s.phase = 'done';
    s.current = 0;
    const r = engine.act(s, 0, { type: 'offer', to: 1, give: [11], get: [], cash: 0 }, ctx);
    expect(r.ok).toBe(true);
  });

  it('computer players never make one', () => {
    let offers = 0;
    const policy = (s: Parameters<typeof botMove>[0], seat: number) => {
      const a = botMove(s, seat);
      if (a.type === 'offer') {
        offers++;
        expect(isGiveaway(a), JSON.stringify(a)).toBe(false);
      }
      return a;
    };
    for (let g = 0; g < 12; g++) playGame([policy, policy, policy, policy], 20, `gift-${g}`);
    expect(offers).toBeGreaterThan(0);
  });

  it('has the confirmation words in both languages', () => {
    for (const lang of ['en', 'ko'] as const) {
      for (const k of ['giftAsk', 'giftFix', 'giftSend', 'free', 'askOnly']) expect((text[lang] as Record<string, string>)[`marble.t.${k}`], `${lang} ${k}`).toBeTruthy();
    }
  });
});
