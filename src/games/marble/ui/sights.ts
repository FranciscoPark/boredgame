/**
 * Which photo the arrival card shows. Every city has SIGHTS_PER_CITY photos (src/games/marble/sights/,
 * credits in credits.ts there). When a pawn stops on a city the engine records the arrival
 * (State.arrival: the log line that moved it, the seat, the space); every screen hashes that into the
 * same photo, so the whole table sees one picture, picked at random-looking, and a second visit to a city
 * usually shows another sight. Nothing here draws from the server's randomness: an extra draw would shift
 * every later dice roll of a seeded game.
 *
 * Pure and DOM-free apart from loadSights (a dynamic import, so the photo list and its credits stay out of
 * the main bundle until the game screen asks for them).
 */
import type { Arrival } from '../engine.ts';
import { BOARD } from '../engine/board.ts';

export const SIGHTS_PER_CITY = 5;

/** One photo and its credit (sights/credits.ts). */
export interface SightCredit {
  /** The file in src/games/marble/sights/. */
  file: string;
  /** The city's airport code. */
  city: string;
  /** 1..SIGHTS_PER_CITY. */
  slot: number;
  /** The sight's name in Korean and in English. */
  ko: string;
  en: string;
  /** The file page title on Wikimedia Commons, its author, licence and page. */
  commons: string;
  author: string;
  licence: string;
  licenceUrl: string;
  source: string;
}

/** A 32-bit integer mix (the finaliser of MurmurHash3): neighbouring inputs land far apart. */
function mix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The photo (0-based slot) an arrival shows: the same on every screen, spread evenly over the city's photos. */
export function sightIndex(a: Pick<Arrival, 'n' | 'space'>, count = SIGHTS_PER_CITY): number {
  return mix(mix(a.n + 0x9e3779b9) ^ Math.imul(a.space + 1, 0x27d4eb2f)) % count;
}

/** The file name of a city's photo, by its 0-based slot. */
export const sightFile = (code: string, index: number) => `${code.toLowerCase()}-${index + 1}.webp`;

/** The photo for an arrival on a city, or null when the space is not a city. */
export function sightOf(a: Pick<Arrival, 'n' | 'space'>): { code: string; index: number; file: string } | null {
  const code = BOARD[a.space]?.kind === 'city' ? BOARD[a.space].code : undefined;
  if (!code) return null;
  const index = sightIndex(a);
  return { code, index, file: sightFile(code, index) };
}

/** Tells arrivals apart (two arrivals never share a log line and a space). */
export const arrivalKey = (a: Arrival) => `${a.n}:${a.seat}:${a.space}`;

export interface SightBook {
  /** File name -> its built URL. */
  urls: Record<string, string>;
  /** File name -> its credit. */
  credits: Record<string, SightCredit>;
}

let book: Promise<SightBook> | null = null;
/** The photo URLs and credits, loaded once on first use. */
export function loadSights(): Promise<SightBook> {
  book ??= import('../sights/index.ts').then(
    (m) => m.book,
    (e) => {
      book = null; // a failed load (a lost connection, a redeploy) is tried again on the next arrival
      throw e;
    },
  );
  return book;
}

const warmed = new Set<string>();
/** Start fetching a photo now (while the pawn walks), so the card shows it at once. */
export function preloadSight(url: string) {
  if (warmed.has(url) || typeof Image === 'undefined') return;
  warmed.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
}
