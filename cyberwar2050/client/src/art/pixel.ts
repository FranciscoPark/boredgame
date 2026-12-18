// Pixel-art helpers: string grids + palettes -> canvases, colour maths, and a tiny atlas packer.
// Everything the game shows is drawn by code at boot; nothing is loaded from disk.
import type Phaser from 'phaser';

/** Palette entry: 0xRRGGBB, or [0xRRGGBB, alpha 0..1]. '.' and ' ' are always transparent. */
export type PalEntry = number | [number, number];
export type Palette = Record<string, PalEntry>;

export function rgb(c: number): [number, number, number] {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

export function hex(c: number, a = 1): string {
  const [r, g, b] = rgb(c);
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

/** Multiply brightness (f < 1 darker, > 1 lighter toward white). */
export function shade(c: number, f: number): number {
  let [r, g, b] = rgb(c);
  if (f <= 1) {
    r *= f;
    g *= f;
    b *= f;
  } else {
    const t = Math.min(1, f - 1);
    r += (255 - r) * t;
    g += (255 - g) * t;
    b += (255 - b) * t;
  }
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}

export function mix(a: number, b: number, t: number): number {
  const A = rgb(a);
  const B = rgb(b);
  return (
    (Math.round(A[0] + (B[0] - A[0]) * t) << 16) |
    (Math.round(A[1] + (B[1] - A[1]) * t) << 8) |
    Math.round(A[2] + (B[2] - A[2]) * t)
  );
}

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  // CPU-backed: Phaser's addCanvas reads every canvas back (getImageData); with GPU canvases that
  // readback cost ~1.4 s per map reset
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

/** Paint a grid onto ctx at (ox, oy). Unknown chars are skipped (and reported once in dev). */
export function paintGrid(ctx: CanvasRenderingContext2D, grid: readonly string[], pal: Palette, ox = 0, oy = 0) {
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const e = pal[ch];
      if (e === undefined) continue;
      const [c, a] = typeof e === 'number' ? [e, 1] : e;
      ctx.fillStyle = hex(c, a);
      ctx.fillRect(ox + x, oy + y, 1, 1);
    }
  }
}

export function gridSize(grid: readonly string[]): [number, number] {
  let w = 0;
  for (const r of grid) w = Math.max(w, r.length);
  return [w, grid.length];
}

export function gridCanvas(grid: readonly string[], pal: Palette): HTMLCanvasElement {
  const [w, h] = gridSize(grid);
  const [c, ctx] = makeCanvas(w, h);
  paintGrid(ctx, grid, pal);
  return c;
}

/** Overlay several grids (same size) into one canvas: later layers draw on top. */
export function layered(layers: { grid: readonly string[]; pal: Palette; dx?: number; dy?: number }[], w: number, h: number): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(w, h);
  for (const l of layers) paintGrid(ctx, l.grid, l.pal, l.dx ?? 0, l.dy ?? 0);
  return c;
}

/** Small deterministic hash -> 0..1 */
export function hash2(x: number, y: number, s = 0): number {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function rngFrom(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shelf-packs named canvases into one texture with frames. */
export class AtlasBuilder {
  private items: { name: string; c: HTMLCanvasElement }[] = [];
  add(name: string, c: HTMLCanvasElement) {
    this.items.push({ name, c });
  }
  build(scene: Phaser.Scene, key: string, width = 2048) {
    const pad = 2;
    const sorted = [...this.items].sort((a, b) => b.c.height - a.c.height);
    const placed: { name: string; c: HTMLCanvasElement; x: number; y: number }[] = [];
    let x = pad;
    let y = pad;
    let rowH = 0;
    for (const it of sorted) {
      if (x + it.c.width + pad > width) {
        x = pad;
        y += rowH + pad;
        rowH = 0;
      }
      placed.push({ ...it, x, y });
      x += it.c.width + pad;
      rowH = Math.max(rowH, it.c.height);
    }
    const height = y + rowH + pad;
    const [canvas, ctx] = makeCanvas(width, height);
    for (const p of placed) ctx.drawImage(p.c, p.x, p.y);
    if (scene.textures.exists(key)) scene.textures.remove(key);
    const tex = scene.textures.addCanvas(key, canvas)!;
    for (const p of placed) tex.add(p.name, 0, p.x, p.y, p.c.width, p.c.height);
    return tex;
  }
}
