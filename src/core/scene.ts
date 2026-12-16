/**
 * Rulebook screenshot scenes (src/games/<id>/scenes.ts, `scenes` export).
 *
 * A scene is one situation a rulebook explains (a row is taken, a challenge
 * fails…), built as a real engine state. scripts/rule-shots.mjs hands that
 * state to the preview sandbox (/?preview=<id>, src/ui/Preview.tsx), which
 * draws it with the game's real screen and keeps it still, and saves the
 * picture as src/games/<id>/shots/<scene>-<lang>.webp. The rulebook shows it
 * with <RuleShot> (src/ui/RuleShot.tsx).
 *
 * Scenes are deterministic: every random draw comes from `seeded(scene id)`,
 * so rerunning the script after a UI change gives the same situations.
 * A unit test (src/core/__tests__/scenes.test.ts) builds every scene and runs
 * the engine's own check() on it, so an engine change that breaks one fails
 * the tests before anyone recaptures.
 *
 * DOM-free: built in Node by the capture script and in the tests.
 */
import type { Ctx, GameEngine } from './engine.ts';
import type { Lang } from './meta.ts';
import { pick, seeded } from './random.ts';

/**
 * Player names in the pictures, per rulebook language: the names the rulebooks' examples use
 * (Mina, Jun, Sora, Theo… and 민아, 준, 소라, 테오…), so a picture can follow its example.
 * Seat 0 is usually the viewer.
 */
export const SCENE_NAMES: Record<Lang, string[]> = {
  ko: ['다나', '민아', '준', '소라', '테오', '하나', '레오', '유나', '맥스', '아리'],
  en: ['Dana', 'Mina', 'Jun', 'Sora', 'Theo', 'Hana', 'Leo', 'Yuna', 'Max', 'Ari'],
};

export interface SceneBuild<O = any> {
  engine: GameEngine<any, any, any, any>;
  /** The names of the seats, in the picture's language. */
  names: string[];
  lang: Lang;
  options: O;
  ctx: Ctx;
}

export interface Scene<S = any, O = any> {
  /** File name stem: shots/<id>-<lang>.webp. */
  id: string;
  players: number;
  /** Which SCENE_NAMES sit in the seats (default: the first `players`), to follow a rulebook example's names. */
  cast?: number[];
  /** A different spelling of a name in one language, to match that rulebook's example (Just One's Korean example calls Mina 민수). */
  rename?: Partial<Record<Lang, Record<string, string>>>;
  /** The viewer's seat (or a function of the built state); -1 is a spectator. Default 0. */
  me?: number | ((state: S) => number);
  /** Host options; the engine's defaults otherwise. A function when they follow the picture's language (Just One's word list). */
  options?: Partial<O> | ((lang: Lang) => Partial<O>);
  build(b: SceneBuild<O>): S;
  /**
   * The part of the screen to capture, as CSS selectors inside the game screen. One selector: that element.
   * Several: the box around all of them (they should sit together). Default: the whole game screen.
   */
  clip?: string | string[];
  /**
   * Instead of one box, separate parts stacked top to bottom with a small gap, for when what matters sits far apart
   * on a long screen (the table, and one player's cards further down). Each entry is a selector like `clip`.
   */
  parts?: string[];
  /** Selectors to click, in order, before the picture (pick a card, open a panel…). */
  clicks?: string[];
  /** Viewport width in CSS px (default 480: the phone layout, a little roomier). */
  width?: number;
}

/** The engine's state for a scene, in one language (same situation in every language). */
export function buildScene(engine: GameEngine, scene: Scene, lang: Lang) {
  const names = (scene.cast ?? SCENE_NAMES[lang].map((_, i) => i))
    .slice(0, scene.players)
    .map((i) => SCENE_NAMES[lang][i])
    .map((n) => scene.rename?.[lang]?.[n] ?? n);
  const own = typeof scene.options === 'function' ? scene.options(lang) : scene.options;
  const options = { ...engine.options.defaults, ...(own ?? {}) };
  const ctx: Ctx = { random: seeded(scene.id), now: 0 };
  const state = scene.build({ engine, names, lang, options, ctx });
  const me = typeof scene.me === 'function' ? scene.me(state) : (scene.me ?? 0);
  return { state, names, options, me };
}

/** A fresh game from the scene's seed. */
export const setupGame = <S>(b: SceneBuild): S => b.engine.setup(b.names.map((name) => ({ name, isBot: false })), b.options, b.ctx);

/**
 * Play on (computer moves and auto steps, seeded) until `until(state)` holds.
 * Throws if it never does, so a scene cannot silently show the wrong moment.
 */
export function playUntil<S>(b: SceneBuild, start: S, until: (s: S) => boolean, opts: { limit?: number; move?: (s: S, seat: number) => unknown } = {}): S {
  const { engine, ctx } = b;
  let s = start;
  for (let i = 0; i < (opts.limit ?? 5000); i++) {
    if (until(s)) return s;
    if (engine.result(s)) break;
    if (engine.autoStep && engine.autoStep.delay(s) != null) {
      s = engine.autoStep.run(s, ctx);
      continue;
    }
    const seats = engine.pending(s);
    if (!seats.length) break;
    const seat = pick(ctx.random, seats);
    const action = opts.move?.(s, seat) ?? engine.bot(s, seat, ctx);
    const out = engine.act(s, seat, action, ctx);
    if (!out.ok) throw new Error(`scene move refused: ${out.error}`);
    s = out.state;
  }
  if (until(s)) return s;
  throw new Error('scene: the situation never came up');
}

/** One move by `seat`; throws if the engine refuses it. */
export function act<S>(b: SceneBuild, s: S, seat: number, action: unknown): S {
  const out = b.engine.act(s, seat, action, b.ctx);
  if (!out.ok) throw new Error(`scene move refused: ${out.error}`);
  return out.state as S;
}
