import { describe, expect, it } from 'vitest';
import { BOARD, CITIES } from '../engine/board.ts';
import { hasFlag } from '../ui/Flag.tsx';
import { text } from '../ui/text.ts';

describe('world trader flags', () => {
  it('gives every city a country with artwork and a name in both languages', () => {
    for (const i of CITIES) {
      const c = BOARD[i].country;
      expect(c, BOARD[i].code).toMatch(/^[A-Z]{2}$/);
      expect(hasFlag(c!), c).toBe(true);
      expect(text.ko[`marble.country.${c}`], c).toBeTruthy();
      expect(text.en[`marble.country.${c}`], c).toBeTruthy();
    }
  });

  it('keeps the other spaces without a country', () => {
    for (const sp of BOARD) if (sp.kind !== 'city') expect(sp.country).toBeUndefined();
  });
});
