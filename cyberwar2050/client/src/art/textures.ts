// Generates every sprite texture at boot: one packed atlas ('sprites') plus a handful of smooth
// light/overlay textures. Call generateAllTextures(scene) once (Boot scene).
import type Phaser from 'phaser';
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import type { PropKind } from '../../../shared/map.ts';
import { AtlasBuilder, gridCanvas, gridSize, hash2, layered, makeCanvas, paintGrid, rgb, type Palette } from './pixel.ts';
import {
  BLADE_PAL_OVERRIDE,
  CIV_PALS,
  DRONE_PAL,
  ENFORCER_PAL,
  PAINTS,
  mercPalette,
  propPalette,
  vehiclePalette,
} from './palettes.ts';
import {
  BIKE,
  BOLT,
  CIV_BOT,
  COUPE,
  DRONE,
  ENFORCER,
  FLAME,
  GRENADE,
  MERC_ARMS_BLADE,
  MERC_ARMS_BLASTER,
  MERC_ARMS_NANO,
  MERC_BODY,
  MERC_DEAD,
  MERC_DOWN,
  MERC_LEGS,
  MERC_SWING,
  PROP_GRIDS,
  TRUCK,
} from './sprites.ts';
import { PICKUP_SPRITES } from './pickupSprites.ts';

export const ATLAS = 'sprites';
export const MERC_W = 24;
export const MERC_H = 16;
export const MERC_PIVOT_X = 8 / 24;

// every WeaponId needs merc frames: a missing frame renders nothing (players turned invisible holding found weapons)
export const WEAPON_KEYS = ['blaster', 'blade', 'nano', 'shotgun', 'smg', 'rocket'] as const;

/** Frame-name helpers shared by the views. */
export const F = {
  merc: (c: number, w: string, f: number) => `m${c}_${w}_${f}`,
  swing: (c: number, f: number) => `m${c}_swing${f}`,
  down: (c: number, f: number) => `m${c}_down${f}`,
  dead: (c: number) => `m${c}_dead`,
  vehicle: (kind: string, paint: number, cond: 'ok' | 'dmg' | 'wreck') => `v_${kind}_${paint}_${cond}`,
  civ: (v: number, f: number) => `civ${v}_${f}`,
  drone: (f: number) => `drone_${f}`,
  enforcer: (f: number) => `enf_${f}`,
  prop: (kind: string, variant: number, destroyed: boolean) => `p_${kind}_${PROP_VARIANTS[kind] ? variant % 4 : 0}${destroyed ? '_x' : ''}`,
};

const PROP_VARIANTS: Record<string, boolean> = { lamp: true, vending: true, tree: true, kiosk: true };

// ---------------------------------------------------------------- canvas transforms

function eachPixel(c: HTMLCanvasElement, fn: (x: number, y: number, d: Uint8ClampedArray, i: number) => void) {
  const ctx = c.getContext('2d')!;
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i + 3] === 0) continue;
      fn(x, y, d, i);
    }
  ctx.putImageData(img, 0, 0);
}

function clone(c: HTMLCanvasElement): HTMLCanvasElement {
  const [o, ctx] = makeCanvas(c.width, c.height);
  ctx.drawImage(c, 0, 0);
  return o;
}

/** Dents, scratches and cracked glass. */
function damaged(src: HTMLCanvasElement, seed: number): HTMLCanvasElement {
  const c = clone(src);
  eachPixel(c, (x, y, d, i) => {
    const r = hash2(x, y, seed);
    const isGlass = d[i + 2] > d[i] + 30 && d[i + 2] > 120;
    if (isGlass && r < 0.35) {
      d[i] = d[i + 1] = d[i + 2] = r < 0.12 ? 230 : 20;
    } else if (r < 0.04) {
      d[i] *= 0.35;
      d[i + 1] *= 0.33;
      d[i + 2] *= 0.35;
    } else if (r < 0.06) {
      d[i] = Math.min(255, d[i] * 0.6 + 60);
      d[i + 1] = Math.min(255, d[i + 1] * 0.6 + 55);
      d[i + 2] = Math.min(255, d[i + 2] * 0.6 + 55);
    } else {
      d[i] *= 0.82;
      d[i + 1] *= 0.8;
      d[i + 2] *= 0.8;
    }
  });
  return c;
}

/** Burnt-out shell: charcoal, rust and a few embers; edges eaten away. */
function charred(src: HTMLCanvasElement, seed: number): HTMLCanvasElement {
  const c = clone(src);
  const w = c.width;
  const h = c.height;
  eachPixel(c, (x, y, d, i) => {
    const r = hash2(x, y, seed + 7);
    const lum = (d[i] * 0.3 + d[i + 1] * 0.55 + d[i + 2] * 0.15) / 255;
    const edge = x < 2 || y < 2 || x > w - 3 || y > h - 3;
    if (edge && r < 0.35) {
      d[i + 3] = 0;
      return;
    }
    if (r < 0.012) {
      d[i] = 255;
      d[i + 1] = 110 + Math.floor(r * 2000) % 60;
      d[i + 2] = 30;
      return;
    }
    const v = 18 + lum * 46 + r * 14;
    const rust = hash2(x >> 2, y >> 2, seed) < 0.3 ? 1 : 0;
    d[i] = v + rust * 22;
    d[i + 1] = v * 0.85 + rust * 6;
    d[i + 2] = v * 0.8;
  });
  return c;
}

/** Generic broken prop: the lower part survives with a jagged top, scorched, with chunks around. */
function wreckProp(src: HTMLCanvasElement, kind: PropKind, seed: number): HTMLCanvasElement {
  const explosive = kind === 'barrel' || kind === 'tank' || kind === 'transformer';
  const keepRows = Math.max(5, Math.round(src.height * (kind === 'tank' || kind === 'kiosk' ? 0.5 : 0.55)));
  const pad = 5;
  const w = src.width + pad * 2;
  const h = keepRows + 3;
  const [c, ctx] = makeCanvas(w, h);
  const sd = src.getContext('2d')!.getImageData(0, 0, src.width, src.height).data;
  const sy0 = src.height - keepRows;
  const out = ctx.getImageData(0, 0, w, h);
  const d = out.data;
  const put = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = 255;
  };
  if (explosive) {
    for (let y = h - 5; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (x - w / 2) / (w / 2);
        const dy = (y - (h - 2.5)) / 2.5;
        if (dx * dx + dy * dy < 1 && hash2(x, y, seed) < 0.85) put(x, y, 16, 13, 15);
      }
  }
  const burn = explosive ? 0.5 : 0.78;
  for (let x = 0; x < src.width; x++) {
    const cut = Math.floor(hash2(x >> 1, 0, seed) * keepRows * 0.6);
    for (let y = cut; y < keepRows; y++) {
      const si = ((sy0 + y) * src.width + x) * 4;
      if (sd[si + 3] === 0) continue;
      const r = hash2(x, y, seed + 1);
      let f = burn * (y === cut ? 1.25 : 1) * (r < 0.15 ? 0.6 : 1);
      if (explosive && y < cut + 3) f *= 0.55;
      let R = sd[si] * f;
      let G = sd[si + 1] * f;
      let B = sd[si + 2] * f;
      if (explosive && hash2(x, y, seed + 3) < 0.05) {
        R = 255;
        G = 120;
        B = 30;
      }
      put(x + pad, y + 3, R, G, B);
    }
  }
  // chunks (2x2) knocked off around the base
  for (let k = 0; k < 6 + Math.floor(src.width / 2); k++) {
    const x = Math.floor(hash2(k, 1, seed) * (w - 2));
    const y = h - 2 - Math.floor(hash2(k, 2, seed) * 3);
    const sx = Math.floor(hash2(k, 3, seed) * src.width);
    const sy = Math.floor(src.height * 0.2 + hash2(k, 4, seed) * src.height * 0.6);
    const si = (sy * src.width + sx) * 4;
    if (sd[si + 3] === 0) continue;
    const f = 0.7;
    put(x, y, sd[si] * f, sd[si + 1] * f, sd[si + 2] * f);
    put(x + 1, y, sd[si] * f * 1.2, sd[si + 1] * f * 1.2, sd[si + 2] * f * 1.2);
    put(x, y + 1, 10, 9, 12);
    put(x + 1, y + 1, sd[si] * f * 0.6, sd[si + 1] * f * 0.6, sd[si + 2] * f * 0.6);
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

function fallenLamp(variant: number): HTMLCanvasElement {
  const pal = propPalette('lamp', variant);
  pal.n = 0x2a2c38; // tube dead
  pal.N = 0x3a3c4a;
  const grid = [
    '..........................',
    '......................kkk.',
    '..kk.................kmMk.',
    '.kpkkkkkkkkkkkkkkkkkkknnk.',
    '.kppppppppppppppppppppkkk.',
    '..kkkkkkkkkkkkkkkkkkkk....',
    '...kbbbk..................',
    '..kbBBBbk.................',
    '..kkkkkkk.................',
  ];
  return gridCanvas(grid, pal);
}

function stump(variant: number): HTMLCanvasElement {
  const pal = propPalette('tree', variant);
  const grid = [
    '...................',
    '.....k.....kk......',
    '....kgk...kdgk.....',
    '.....k..kk..k......',
    '.......ktkk........',
    '......kkttk..kk....',
    '.....kssssssk.kgk..',
    '......kkkkkk...k...',
  ];
  const c = gridCanvas(grid, pal);
  return damaged(c, variant + 99);
}

// ---------------------------------------------------------------- smooth light textures

function radial(size: number, stops: [number, number][], steps = 0): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const r0 = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - r0) / r0;
      const dy = (y + 0.5 - r0) / r0;
      let t = Math.sqrt(dx * dx + dy * dy);
      if (t > 1) continue;
      if (steps) {
        // posterised bands with ordered dithering between them, for a pixel-art light pool
        const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][(y & 3) * 4 + (x & 3)] / 16;
        t = Math.min(1, Math.floor(t * steps + bayer * 0.9) / steps);
      }
      let a = 0;
      for (let k = 0; k < stops.length - 1; k++) {
        const [p0, a0] = stops[k];
        const [p1, a1] = stops[k + 1];
        if (t >= p0 && t <= p1) a = a0 + ((a1 - a0) * (t - p0)) / (p1 - p0 || 1);
      }
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

function addCanvasTex(scene: Phaser.Scene, key: string, c: HTMLCanvasElement) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  scene.textures.addCanvas(key, c);
}

function headlightCone(): HTMLCanvasElement {
  const w = 96;
  const h = 64;
  const [c, ctx] = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = x / w;
      const spread = 0.12 + t * 0.88;
      const dy = Math.abs(y + 0.5 - h / 2) / (h / 2);
      if (dy > spread) continue;
      const edge = 1 - dy / spread;
      const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][(y & 3) * 4 + (x & 3)] / 16;
      let a = (1 - t) * Math.min(1, edge * 2.2) * 0.9;
      a = Math.floor(a * 5 + bayer) / 5;
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.max(0, Math.round(a * 255));
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

function rainTile(): HTMLCanvasElement {
  const s = 256;
  const [c, ctx] = makeCanvas(s, s);
  for (let k = 0; k < 90; k++) {
    const x = Math.floor(hash2(k, 0, 41) * s);
    const y = Math.floor(hash2(k, 1, 41) * s);
    const len = 6 + Math.floor(hash2(k, 2, 41) * 10);
    const a = 0.25 + hash2(k, 3, 41) * 0.45;
    ctx.fillStyle = `rgba(170,200,255,${a})`;
    for (let j = 0; j < len; j++) ctx.fillRect((x + Math.floor(j / 3)) % s, (y + j) % s, 1, 1);
  }
  return c;
}

function vignette(): HTMLCanvasElement {
  const s = 256;
  const [c, ctx] = makeCanvas(s, s);
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.28, s / 2, s / 2, s * 0.72);
  g.addColorStop(0, 'rgba(6,4,16,0)');
  g.addColorStop(0.6, 'rgba(6,4,16,0.35)');
  g.addColorStop(1, 'rgba(4,2,10,0.85)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return c;
}

function scanlines(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(4, 4);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 3, 4, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.fillRect(0, 2, 4, 1);
  return c;
}

function scorch(): HTMLCanvasElement {
  const s = 48;
  const [c, ctx] = makeCanvas(s, s);
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = (x - s / 2) / (s / 2);
      const dy = (y - s / 2) / (s / 2);
      const ang = Math.atan2(dy, dx);
      const rr = 0.65 + 0.3 * Math.sin(ang * 5 + 1) * hash2(Math.floor(ang * 3), 0, 5) + hash2(x, y, 9) * 0.15;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > rr) continue;
      const i = (y * s + x) * 4;
      const v = hash2(x, y, 3) < 0.15 ? 26 : 8;
      img.data[i] = v;
      img.data[i + 1] = v * 0.9;
      img.data[i + 2] = v;
      img.data[i + 3] = Math.round(Math.min(1, (1 - d / rr) * 2.2) * 210);
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

function shieldBubble(): HTMLCanvasElement {
  const s = 34;
  const [c, ctx] = makeCanvas(s, s);
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = x + 0.5 - s / 2;
      const dy = y + 0.5 - s / 2;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > s / 2) continue;
      const i = (y * s + x) * 4;
      const rim = d > s / 2 - 1.6;
      const hexline = (x + (y >> 2) * 2) % 6 === 0 || y % 4 === 0;
      const a = rim ? 0.95 : hexline ? 0.16 + (d / (s / 2)) * 0.25 : (d / (s / 2)) ** 3 * 0.25;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------- main

export function generateAllTextures(scene: Phaser.Scene) {
  const atlas = new AtlasBuilder();

  // mercenaries
  const armsFor: Record<string, readonly string[]> = { blaster: MERC_ARMS_BLASTER, blade: MERC_ARMS_BLADE, nano: MERC_ARMS_NANO, shotgun: MERC_ARMS_BLASTER, smg: MERC_ARMS_BLASTER, rocket: MERC_ARMS_BLASTER };
  for (let ci = 0; ci < PLAYER_COLORS.length; ci++) {
    const pal = mercPalette(ci);
    const bladePal = { ...pal, ...BLADE_PAL_OVERRIDE };
    for (const w of WEAPON_KEYS) {
      for (let f = 0; f < 5; f++) {
        const legs = MERC_LEGS[[0, 1, 0, 3, 2][f]];
        atlas.add(
          F.merc(ci, w, f),
          layered(
            [
              { grid: legs, pal },
              { grid: MERC_BODY, pal },
              { grid: armsFor[w], pal: w === 'blade' ? bladePal : pal },
            ],
            MERC_W,
            MERC_H,
          ),
        );
      }
    }
    for (let f = 0; f < 2; f++)
      atlas.add(F.swing(ci, f), layered([{ grid: MERC_LEGS[0], pal }, { grid: MERC_BODY, pal }, { grid: MERC_SWING[f], pal: bladePal }], MERC_W, MERC_H));
    for (let f = 0; f < 2; f++) atlas.add(F.down(ci, f), gridCanvas(MERC_DOWN[f], pal));
    const deadPal = { ...pal, v: 0x2a2838, C: pal.c, c: pal.d };
    atlas.add(F.dead(ci), gridCanvas(MERC_DEAD, deadPal));
  }

  // vehicles
  const vgrids = { coupe: COUPE, truck: TRUCK, bike: BIKE } as const;
  for (const kind of ['coupe', 'truck', 'bike'] as const) {
    for (let p = 0; p < PAINTS.length; p++) {
      const ok = gridCanvas(vgrids[kind], vehiclePalette(p, kind));
      if (kind === 'coupe' && p === 2) {
        // taxi: checker roof light
        const ctx = ok.getContext('2d')!;
        ctx.fillStyle = '#16161e';
        for (let y = 5; y < 10; y++) for (let x = 12; x < 15; x++) if ((x + y) % 2 === 0) ctx.fillRect(x, y, 1, 1);
      }
      atlas.add(F.vehicle(kind, p, 'ok'), ok);
      atlas.add(F.vehicle(kind, p, 'dmg'), damaged(ok, p * 13 + kind.length));
      atlas.add(F.vehicle(kind, p, 'wreck'), charred(ok, p * 17 + kind.length));
    }
  }

  // robots
  for (let v = 0; v < CIV_PALS.length; v++) for (let f = 0; f < 2; f++) atlas.add(F.civ(v, f), gridCanvas(CIV_BOT[f], CIV_PALS[v]));
  for (let f = 0; f < 2; f++) atlas.add(F.drone(f), gridCanvas(DRONE[f], DRONE_PAL));
  for (let f = 0; f < 3; f++) atlas.add(F.enforcer(f), gridCanvas(ENFORCER[f], ENFORCER_PAL));
  atlas.add('scrap_civ', charred(gridCanvas(CIV_BOT[0], CIV_PALS[0]), 5));
  atlas.add('scrap_drone', charred(gridCanvas(DRONE[0], DRONE_PAL), 6));
  atlas.add('scrap_enforcer', charred(gridCanvas(ENFORCER[0], ENFORCER_PAL), 7));

  // props
  for (const kind of Object.keys(PROP_GRIDS) as PropKind[]) {
    const nv = PROP_VARIANTS[kind] ? 4 : 1;
    for (let v = 0; v < nv; v++) {
      const intact = gridCanvas(PROP_GRIDS[kind], propPalette(kind, v));
      atlas.add(F.prop(kind, v, false), intact);
      const broken = kind === 'lamp' ? fallenLamp(v) : kind === 'tree' ? stump(v) : wreckProp(intact, kind, v * 31 + kind.length);
      atlas.add(F.prop(kind, v, true), broken);
    }
  }

  for (let f = 0; f < 3; f++) atlas.add(`flame${f}`, gridCanvas(FLAME[f], { r: 0xd8301a, o: 0xff7a1a, y: 0xffc23a, Y: 0xfff4c0, d: 0x6a1a0a }));

  // projectiles
  atlas.add('bolt', gridCanvas(BOLT, { a: [0x22e6ff, 0.6], A: 0x52f5ff, W: 0xeaffff }));
  atlas.add('npcbolt', gridCanvas(BOLT, { a: [0xff2a3a, 0.6], A: 0xff5a5a, W: 0xffe0e0 }));
  for (const [name, sp] of Object.entries(PICKUP_SPRITES)) atlas.add(name, gridCanvas(sp.grid, sp.pal));
  atlas.add('grenade', gridCanvas(GRENADE, { k: 0x0a0912, g: 0x3c4a3c, G: 0x6c8a5c, r: 0xff3030 }));
  {
    const [c, ctx] = makeCanvas(4, 2);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 4, 2);
    atlas.add('px', c); // 4x2 solid, tinted for skid marks / debris / bars
  }
  {
    // npc debris chunk + spark
    const [c, ctx] = makeCanvas(3, 3);
    ctx.fillStyle = '#fff';
    ctx.fillRect(1, 0, 1, 3);
    ctx.fillRect(0, 1, 3, 1);
    atlas.add('spark', c);
  }
  {
    // downed marker: a small red cross in a ring
    const grid = ['..kkkkk..', '.kRRRRRk.', 'kRRkWkRRk', 'kRkkWkkRk', 'kRWWWWWRk', 'kRkkWkkRk', 'kRRkWkRRk', '.kRRRRRk.', '..kkkkk..', '...kRk...', '....k....'];
    atlas.add('downmark', gridCanvas(grid, { k: 0x0a0912, R: 0xff2a4a, W: 0xffffff }));
  }
  {
    // shadow ellipse
    const [c, ctx] = makeCanvas(16, 8);
    paintGrid(ctx, ['....kkkkkkkk....', '..kkkkkkkkkkkk..', '.kkkkkkkkkkkkkk.', 'kkkkkkkkkkkkkkkk', 'kkkkkkkkkkkkkkkk', '.kkkkkkkkkkkkkk.', '..kkkkkkkkkkkk..', '....kkkkkkkk....'], { k: [0x000000, 0.45] });
    atlas.add('shadow', c);
  }
  atlas.build(scene, ATLAS, 1024);

  // smooth light textures (outside the atlas, used with ADD blend and tints)
  addCanvasTex(scene, 'light', radial(128, [[0, 0.75], [0.35, 0.45], [0.7, 0.14], [1, 0]], 7));
  addCanvasTex(scene, 'glow', radial(32, [[0, 1], [0.25, 0.7], [1, 0]]));
  addCanvasTex(scene, 'softglow', radial(64, [[0, 0.6], [0.5, 0.2], [1, 0]]));
  addCanvasTex(scene, 'cone', headlightCone());
  addCanvasTex(scene, 'rain', rainTile());
  addCanvasTex(scene, 'vignette', vignette());
  addCanvasTex(scene, 'scan', scanlines());
  addCanvasTex(scene, 'scorch', scorch());
  addCanvasTex(scene, 'shield', shieldBubble());
}

/** Debug: every atlas frame name (used by the sprite-sheet preview). */
export function atlasFrameNames(scene: Phaser.Scene): string[] {
  return scene.textures.get(ATLAS).getFrameNames();
}

export { gridSize, rgb };
