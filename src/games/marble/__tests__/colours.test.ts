import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GROUPS } from '../engine/board.ts';

/**
 * Every colour group on the board has its own colour (`.mb .gN` in styles.css): the band on a space, the swatch in a
 * chip, the city card, the deed and the bankruptcy ghost tiles all paint `--g`. A board with more groups than colours
 * would leave cities with no colour at all, so this fails first.
 */
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const rule = (g: number) => new RegExp(`\\.mb \\.g${g} \\{\\s*--g: oklch\\(var\\(--mb-g([dl])\\) var\\(--mb-gc\\) (\\d+)\\);`).exec(css);

describe('world trader group colours', () => {
  it('gives every group on the board a colour of its own', () => {
    const hues = GROUPS.map((_, g) => {
      const m = rule(g);
      expect(m, `group ${g} has no colour in styles.css`).not.toBeNull();
      return Number(m![2]);
    });
    expect(new Set(hues).size).toBe(GROUPS.length);
  });

  it('sets neighbouring groups (one after the other round the board) apart in hue and in lightness', () => {
    for (let g = 1; g < GROUPS.length; g++) {
      const [a, b] = [rule(g - 1)!, rule(g)!];
      const apart = Math.abs(Number(a[2]) - Number(b[2])) % 360;
      expect(Math.min(apart, 360 - apart), `groups ${g - 1} and ${g}`).toBeGreaterThanOrEqual(60);
      expect(a[1], `groups ${g - 1} and ${g}: one dark, one light`).not.toBe(b[1]);
    }
  });
});
