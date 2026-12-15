import { randomInt } from 'node:crypto';
import type { Random } from '../src/core/random.ts';

/** The server's randomness for unseeded games: node:crypto's CSPRNG, as a Random in [0, 1) with 48 bits. */
export const serverRandom: Random = () => (randomInt(0, 2 ** 24) * 2 ** 24 + randomInt(0, 2 ** 24)) / 2 ** 48;
