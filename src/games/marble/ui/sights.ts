/**
 * Which photo the arrival card shows. Every city has SIGHTS_PER_CITY photos (src/games/marble/sights/,
 * credits in credits.ts there). When a pawn stops on a city the engine records the arrival
 * (State.arrival: the log line that moved it, the seat, the space); every screen hashes that into the
 * same photo, so the whole table sees one picture, picked at random-looking, and a second visit to a city
 * usually shows another sight. Nothing here draws from the server's randomness: an extra draw would shift
 * every later dice roll of a seeded game.
 *
 * Pure and DOM-free apart from loadSights (a dynamic import, so the photo list and its credits stay out of
 * the main bundle until the game screen asks for them) and decodeSight (an Image, off the page).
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

const warmed = new Map<string, Promise<void>>();
/** The pictures decoded last, held so the browser keeps their pixels for the card (a few, never all 160). */
const kept: HTMLImageElement[] = [];
const KEEP = 3;
/**
 * Fetch and decode a photo now (while the pawn walks), so the card can show it at once. A fetch alone is
 * not enough: the picture would still be decoded when it is first painted, in the card's first frames.
 * Resolves once the picture is decoded; rejects if it cannot be fetched or decoded (tried again next time).
 */
export function decodeSight(url: string): Promise<void> {
  const known = warmed.get(url);
  if (known) return known;
  if (typeof Image === 'undefined') return Promise.resolve();
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  const done =
    typeof img.decode === 'function'
      ? img.decode()
      : new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });
  const p = done.then(
    () => {
      kept.push(img);
      if (kept.length > KEEP) kept.shift();
    },
    (e) => {
      warmed.delete(url);
      throw e;
    },
  );
  warmed.set(url, p);
  return p;
}

/** The longest the card waits, once the pawn has settled, for its picture to be decoded. */
export const DECODE_WAIT_MS = 400;

/**
 * When an arrival's card may show (ui/Sight.tsx): the pawn has settled, the card's photo and credit are
 * known, and the picture is decoded, or DECODE_WAIT_MS has passed since the pawn settled (a slow network
 * then shows the card as before, loading its picture itself). Then on the next frame, never in the task
 * that settled the pawn. `show` is called at most once, with whether the picture was decoded.
 */
export function cardGate(
  show: (decoded: boolean) => void,
  frame: (cb: () => void) => number = (cb) => requestAnimationFrame(cb),
  unframe: (id: number) => void = (id) => cancelAnimationFrame(id),
) {
  let settled = false;
  let ready = false;
  let decoded = false;
  let late = false;
  let over = false;
  let wait: ReturnType<typeof setTimeout> | undefined;
  let id = 0;
  const go = () => {
    if (over || !settled || !ready || id) return;
    if (!decoded && !late) {
      wait ??= setTimeout(() => {
        late = true;
        go();
      }, DECODE_WAIT_MS);
      return;
    }
    id = frame(() => {
      over = true;
      show(decoded);
    });
  };
  return {
    settle: () => ((settled = true), go()),
    ready: () => ((ready = true), go()),
    decoded: () => ((decoded = true), clearTimeout(wait), go()),
    cancel: () => {
      over = true;
      clearTimeout(wait);
      if (id) unframe(id);
    },
  };
}
