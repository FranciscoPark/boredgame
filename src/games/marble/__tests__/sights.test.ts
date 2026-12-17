import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type State } from '../engine.ts';
import { BOARD, CITIES, KEY_SPACES, cityAt } from '../engine/board.ts';
import { CREDITS } from '../sights/credits.ts';
import { DECODE_WAIT_MS, SIGHTS_PER_CITY, arrivalKey, cardGate, sightFile, sightIndex, sightOf } from '../ui/sights.ts';
import saves from './saves-32.json' with { type: 'json' };

const DIR = fileURLToPath(new URL('../sights/', import.meta.url));
const players = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, isBot: false }));
/** A ctx whose dice come up as given, then seeded. */
const dice = (...faces: number[]) => {
  const fallback = seeded('s');
  let i = 0;
  return { random: () => (i < faces.length ? (faces[i++] - 1) / 6 + 0.01 : fallback()), now: 0 };
};
const start = (): State => engine.setup(players(3), { rounds: 20 }, { random: seeded('s'), now: 0 });
const act = (s: State, seat: number, action: unknown, ctx = dice()) => {
  const out = engine.act(s, seat, action, ctx);
  if (!out.ok) throw new Error(out.error);
  return out.state;
};

describe('which photo an arrival shows', () => {
  it('is the same for the same arrival, and always one of the city’s photos', () => {
    for (let n = 1; n < 400; n++)
      for (const space of CITIES) {
        const i = sightIndex({ n, space });
        expect(i).toBe(sightIndex({ n, space }));
        expect(Number.isInteger(i) && i >= 0 && i < SIGHTS_PER_CITY).toBe(true);
      }
  });

  it('spreads evenly over the five photos', () => {
    for (const space of [CITIES[0], cityAt('SEL'), cityAt('BCN')]) {
      const counts = Array(SIGHTS_PER_CITY).fill(0);
      for (let n = 1; n <= 5000; n++) counts[sightIndex({ n, space })]++;
      for (const c of counts) expect(c).toBeGreaterThan(5000 / SIGHTS_PER_CITY - 150);
      for (const c of counts) expect(c).toBeLessThan(5000 / SIGHTS_PER_CITY + 150);
    }
  });

  it('changes from one arrival to the next (no city shows one photo over and over)', () => {
    for (const space of CITIES) {
      const seen = new Set(Array.from({ length: 12 }, (_, k) => sightIndex({ n: 10 + 7 * k, space })));
      expect(seen.size, BOARD[space].code).toBeGreaterThanOrEqual(3);
    }
  });

  it('names a file of that city, and nothing for other spaces', () => {
    const s = sightOf({ n: 42, space: cityAt('SEL') })!;
    expect(s.code).toBe('SEL');
    expect(s.file).toBe(sightFile('SEL', s.index));
    expect(s.file).toMatch(/^sel-[1-5]\.webp$/);
    expect(sightOf({ n: 42, space: 0 })).toBeNull();
    expect(sightOf({ n: 42, space: KEY_SPACES[0] })).toBeNull();
  });
});

describe('the engine records arrivals', () => {
  it('starts with none', () => {
    const s = start();
    expect(s.arrival).toBeNull();
    expect(engine.view(s, 0).arrival).toBeNull();
  });

  /** Two dice (not doubles) that add up to n, 3..11. */
  const roll = (n: number) => (n <= 7 ? dice(1, n - 1) : dice(n - 6, 6));
  /** Cities a first roll from Start can reach without doubles. */
  const near = CITIES.filter((c) => c >= 3 && c <= 11);
  /** A space a first roll of doubles reaches that is not a city. */
  const notCity = [2, 4, 6, 8, 10, 12].find((k) => BOARD[k].kind !== 'city')!;

  it('records a pawn stopping on a city under the log line of the roll that moved it, for every viewer', () => {
    const c = near[0];
    const s = act(start(), 0, { type: 'roll' }, roll(c));
    expect(s.pos[0]).toBe(c);
    const r = s.log.find((e) => e.k === 'roll')!;
    expect(s.arrival).toEqual({ n: r.n, seat: 0, space: c });
    expect(engine.view(s, 1).arrival).toEqual(s.arrival);
    expect(engine.view(s, -1).arrival).toEqual(s.arrival);
  });

  it('gives each arrival its own key, and keeps the last one when a pawn stops elsewhere', () => {
    const endTurn = (s: State, seat: number) => {
      if (s.phase === 'buy' || s.phase === 'build') s = act(s, seat, { type: 'skip' });
      return s.phase === 'done' ? act(s, seat, { type: 'end' }) : s;
    };
    let s = act(start(), 0, { type: 'roll' }, roll(near[0]));
    const first = s.arrival!;
    s = endTurn(s, 0);
    s = act(s, 1, { type: 'roll' }, roll(near[1]));
    expect(s.arrival!.space).toBe(near[1]);
    expect(arrivalKey(s.arrival!)).not.toBe(arrivalKey(first));
    const before = s.arrival;
    s = endTurn(s, 1);
    s = act(s, 2, { type: 'roll' }, dice(notCity / 2, notCity / 2));
    expect(BOARD[s.pos[2]].kind).not.toBe('city');
    expect(s.arrival).toEqual(before);
  });

  it('loads a game saved before arrivals were recorded', () => {
    const old = structuredClone((saves as Record<string, unknown>).build) as State;
    expect('arrival' in old).toBe(false);
    expect(engine.view(old, 0).arrival).toBeNull();
    expect(engine.check(old)).toBeNull();
  });
});

describe('the photos', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.webp'));

  // Every city on the board has all five; no photo belongs to a city the board does not have.
  // (A city added to the board later shows no card until its photos come, but this test then asks for them.)
  it('has five per city, and no others', () => {
    const codes = new Set(CITIES.map((i) => BOARD[i].code!));
    const byCity = new Map<string, string[]>();
    for (const f of files) {
      const code = f.slice(0, 3).toUpperCase();
      expect(codes.has(code), f).toBe(true);
      byCity.set(code, [...(byCity.get(code) ?? []), f]);
    }
    for (const [code, mine] of byCity) expect(mine.sort(), code).toEqual(Array.from({ length: SIGHTS_PER_CITY }, (_, k) => sightFile(code, k)));
    expect([...byCity.keys()].sort()).toEqual([...codes].sort());
  });

  it('keeps every picture small', () => {
    for (const f of files) expect(statSync(DIR + f).size, f).toBeLessThanOrEqual(100_000);
  });

  it('credits every picture: a sight in both languages, the author, a free licence, the Commons page', () => {
    expect(CREDITS.map((c) => c.file).sort()).toEqual(files.sort());
    for (const c of CREDITS) {
      expect(c.file).toBe(sightFile(c.city, c.slot - 1));
      expect(c.ko.trim(), c.file).not.toBe('');
      expect(c.en.trim(), c.file).not.toBe('');
      expect(c.author.trim(), c.file).not.toBe('');
      expect(c.author.length, c.file).toBeLessThan(120);
      expect(c.licence, c.file).toMatch(/^(Public domain|CC0( 1\.0)?|CC BY(-SA)? \d\.\d( [a-z]{2,3})?)$/);
      expect(c.source, c.file).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(c.commons, c.file).toMatch(/^File:/);
    }
  });

  it('shows five different sights in every city, each a different picture', () => {
    expect(new Set(CREDITS.map((c) => c.commons)).size).toBe(CREDITS.length);
    for (const i of CITIES) {
      const mine = CREDITS.filter((c) => c.city === BOARD[i].code);
      if (!mine.length) continue; // a new city, photos still to come
      expect(new Set(mine.map((c) => c.en)).size, BOARD[i].code).toBe(SIGHTS_PER_CITY);
      expect(new Set(mine.map((c) => c.ko)).size, BOARD[i].code).toBe(SIGHTS_PER_CITY);
    }
  });
});

describe('when the arrival card shows (cardGate)', () => {
  // A stand-in for the browser's frames: callbacks queue until flush() runs them, like the next frame.
  let frames: (() => void)[];
  const frame = (cb: () => void) => frames.push(cb);
  const unframe = (id: number) => {
    frames[id - 1] = () => {};
  };
  const flush = () => frames.splice(0).forEach((f) => f());
  beforeEach(() => {
    frames = [];
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('never before its picture is decoded, and never in the task that settled the pawn', () => {
    const show = vi.fn();
    const g = cardGate(show, frame, unframe);
    g.ready();
    g.settle();
    flush();
    vi.advanceTimersByTime(DECODE_WAIT_MS - 1);
    flush();
    expect(show).not.toHaveBeenCalled();
    g.decoded();
    expect(show).not.toHaveBeenCalled(); // the next frame, not now
    flush();
    expect(show).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('waits for the pawn even when the picture is ready first', () => {
    const show = vi.fn();
    const g = cardGate(show, frame, unframe);
    g.ready();
    g.decoded();
    vi.advanceTimersByTime(DECODE_WAIT_MS * 10);
    flush();
    expect(show).not.toHaveBeenCalled();
    g.settle();
    flush();
    expect(show).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('a slow picture holds the card back only a moment after the pawn settles', () => {
    const show = vi.fn();
    const g = cardGate(show, frame, unframe);
    g.ready();
    vi.advanceTimersByTime(DECODE_WAIT_MS * 3); // the walk: the wait has not started
    g.settle();
    vi.advanceTimersByTime(DECODE_WAIT_MS);
    flush();
    expect(show).toHaveBeenCalledExactlyOnceWith(false);
    g.decoded();
    flush();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('a cancelled arrival never shows', () => {
    const show = vi.fn();
    const g = cardGate(show, frame, unframe);
    g.ready();
    g.decoded();
    g.settle();
    g.cancel();
    flush();
    vi.advanceTimersByTime(DECODE_WAIT_MS * 2);
    expect(show).not.toHaveBeenCalled();
  });
});
