/**
 * One game's entry on the main page (src/games/<id>/meta.ts, default export).
 * The main page and the server find games by their folders; nothing else
 * needs editing to add one.
 *
 * DOM-free.
 */

export type Lang = 'en' | 'ko';
export type Text = Record<Lang, string>;

export interface GameMeta {
  /** Must equal the folder name. */
  id: string;
  /** Position on the main page (1 = first). */
  order: number;
  /** 'soon': listed, not playable yet. 'ready': playable. 'dev': a developer sample, only listed with ?dev=1. */
  status: 'soon' | 'ready' | 'dev';
  title: Text;
  /** One or two sentences: what you do in this game. */
  blurb: Text;
  players: { min: number; max: number; best?: number };
  /** Typical length of one game, minutes. */
  minutes: { min: number; max: number };
}
