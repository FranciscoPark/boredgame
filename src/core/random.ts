/**
 * Randomness for game engines. Engines never call Math.random or node:crypto
 * themselves: every shuffle and coin flip goes through the `Random` the room
 * hands them (ctx.random), so a game can be replayed from a seed in tests and
 * browser checks, and is dealt from node:crypto otherwise (see server/random.ts).
 *
 * DOM-free: imported by the server, the engines and the client.
 */

/** A source of uniform numbers in [0, 1). */
export type Random = () => number;

/** 32-bit FNV-1a hash of a string (seeds from text). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A deterministic Random from a text seed (mulberry32). Tests and seeded browser checks only. */
export function seeded(seed: string | number): Random {
  let a = typeof seed === 'number' ? seed >>> 0 : hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number in [0, n). */
export function randomInt(random: Random, n: number): number {
  return Math.min(n - 1, Math.floor(random() * n));
}

/** One item of a non-empty list. */
export function pick<T>(random: Random, list: readonly T[]): T {
  return list[randomInt(random, list.length)];
}

/** A shuffled copy (Fisher-Yates). */
export function shuffle<T>(random: Random, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(random, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
