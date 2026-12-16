import type { ReactNode } from 'react';

/*
 * A screenshot in a rulebook: the game's real screen in the situation the text
 * next to it explains. The pictures are made by scripts/rule-shots.mjs from
 * src/games/<id>/scenes.ts, one per language, and listed in the generated
 * src/games/<id>/shots/index.ts. They load lazily (a rulebook opens fast on a
 * phone), keep their space while loading (width and height), and are framed
 * like a card so the fixed Paper look of the picture sits well in any theme.
 */

export interface Shot {
  src: string;
  /** Pixel size of the file (1.5 × its CSS size). */
  w: number;
  h: number;
}
export type Shots = Record<string, Shot>;

/** The scale the capture script uses: file pixels per CSS pixel. */
const SCALE = 1.5;

/** `name` is "<scene>-<lang>"; a missing picture leaves the text alone. */
export function RuleShot({ shots, name, alt, children }: { shots: Shots; name: string; alt: string; children: ReactNode }) {
  const shot = shots[name];
  if (!shot) return null;
  return (
    <figure className="rule-shot" data-testid={`shot-${name}`}>
      <img src={shot.src} width={Math.round(shot.w / SCALE)} height={Math.round(shot.h / SCALE)} alt={alt} loading="lazy" decoding="async" />
      <figcaption>{children}</figcaption>
    </figure>
  );
}
