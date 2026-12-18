// Colour palettes for every sprite family. Variants are palette swaps of the same grid.
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import { shade, type Palette } from './pixel.ts';

export const OUTLINE = 0x0a0912;

export function mercPalette(colorIdx: number): Palette {
  const c = PLAYER_COLORS[colorIdx % PLAYER_COLORS.length];
  return {
    k: OUTLINE,
    c,
    C: shade(c, 1.35),
    d: shade(c, 0.58),
    a: shade(c, 0.42),
    b: 0x2b2838,
    B: 0x4a4560,
    h: 0x2c2a44,
    H: 0x5a5784,
    v: shade(c, 1.75),
    g: 0x302d40,
    m: 0x4b4e66,
    G: 0x9ba2c0,
    e: 0x52f5ff,
    E: 0xe8ffff,
    p: 0x262a3c,
    f: 0x121119,
    w: 0x2fb86a,
    W: 0x9dffc4,
    n: 0x7dff6a,
    N: 0xf0fff0,
  };
}

export const BLADE_PAL_OVERRIDE: Palette = { e: 0xff4fd8, E: 0xffe3fb };

export const PAINTS: { c: number; s: number }[] = [
  { c: 0xd8304f, s: 0x1a1a24 }, // crimson, black stripe
  { c: 0x2a8cf0, s: 0xe8f4ff }, // electric blue, white stripe
  { c: 0xf2c230, s: 0x16161e }, // taxi yellow, checker black
  { c: 0x7a4dff, s: 0x52f5ff }, // violet, cyan stripe
  { c: 0xd9dbe6, s: 0xff3cac }, // pearl, pink stripe
  { c: 0x18b58a, s: 0x0f2b2a }, // teal, dark stripe
];

export function vehiclePalette(paint: number, kind: 'coupe' | 'truck' | 'bike'): Palette {
  const p = PAINTS[paint % PAINTS.length];
  const pal: Palette = {
    k: OUTLINE,
    c: p.c,
    C: shade(p.c, 1.28),
    d: shade(p.c, 0.62),
    s: p.s,
    w: 0x18324a,
    W: 0x5aa6d0,
    t: 0x0c0c11,
    T: 0x34343f,
    R: 0xff2848,
    Y: 0xfff2b8,
    m: 0x3c4054,
    M: 0x575d77,
    n: 0x262938,
  };
  if (kind === 'truck') {
    // cargo box keeps a gunmetal armour; the stripe takes the paint colour
    pal.s = shade(p.c, 1.1);
  }
  return pal;
}

export const CIV_PALS: Palette[] = [
  { k: OUTLINE, b: 0xb8bccc, B: 0xe4e7f0, s: 0x0d1a24, e: 0x5ff8ff, t: 0x24242e },
  { k: OUTLINE, b: 0xd2702a, B: 0xf29a4a, s: 0x0d1a24, e: 0xffd23f, t: 0x24242e },
  { k: OUTLINE, b: 0x2a8f86, B: 0x49c2b4, s: 0x0d1a24, e: 0x7dff6a, t: 0x24242e },
  { k: OUTLINE, b: 0xb04a86, B: 0xe07ab4, s: 0x0d1a24, e: 0xff9bd8, t: 0x24242e },
];

export const DRONE_PAL: Palette = {
  k: OUTLINE,
  a: 0x3a3d50,
  h: 0x9aa0bd,
  o: [0xc4cbe6, 0.55],
  b: 0x232532,
  B: 0x4a4e66,
  r: 0xff2a3a,
};

export const ENFORCER_PAL: Palette = {
  k: OUTLINE,
  P: 0x2c3654,
  y: 0xffc21f,
  b: 0x1e2132,
  B: 0x3c435e,
  h: 0x11131c,
  v: 0xff2a3a,
  m: 0x6c7394,
  g: 0x2e2c3c,
};

export const LAMP_NEON = [0x5ff8ff, 0xff4fd8, 0xffcf7a, 0xb18cff];

export function propPalette(kind: string, variant: number): Palette {
  const k = OUTLINE;
  switch (kind) {
    case 'lamp': {
      const n = LAMP_NEON[variant % 4];
      return { k, m: 0x2c2e3e, M: 0x4a4d63, n, N: shade(n, 1.6), p: 0x3d4055, P: 0x6a6f8a, b: 0x2c2e3e, B: 0x464a60 };
    }
    case 'vending': {
      const c = [0xff3c6a, 0x2ad4ff, 0x7dff6a, 0xffb347][variant % 4];
      return { k, m: 0x3a3d55, M: 0x575c7a, c, s: shade(c, 0.55), b: 0x2c2f44, g: 0x7dff6a, d: 0x22243a, l: 0x9ad8ff };
    }
    case 'bin':
      return { k, m: 0x3b4a44, M: 0x5a7064, b: 0x2b3833, B: 0x3b4a44, y: 0xc9b63a };
    case 'bench':
      return { k, w: 0x5a3e2e, W: 0x7a5640, m: 0x3a3d50 };
    case 'tree': {
      const n = [0xff6ec7, 0x52f5ff, 0xffd23f, 0xb18cff][variant % 4];
      return { k, g: 0x1b4636, G: 0x286a4c, L: 0x45a06a, n, d: 0x132c25, t: 0x3a2a22, s: 0x4a4d63 };
    }
    case 'barrel':
      return { k, r: 0xb02a1c, R: 0xe2502c, m: 0x6b2316, M: 0x9a3a22, y: 0xffd23f };
    case 'tank':
      return { k, m: 0x6f7590, M: 0xb9bfd6, d: 0x8f95ad, y: 0xffc21f, F: 0xff5a2a };
    case 'transformer':
      return { k, m: 0x4a5a4e, M: 0x6a7d6f, g: 0x3a5646, G: 0x4f735c, y: 0xffd23f, d: 0x26342c };
    case 'crate':
      return { k, w: 0x6b5a3a, W: 0x8f7a52, m: 0x3d3326, d: 0x55482e };
    case 'hydrant':
      return { k, r: 0xa81e1c, R: 0xe84a3a };
    case 'kiosk': {
      const a = [0xff3cac, 0x22c4ff, 0xffb000, 0x7a4dff][variant % 4];
      return { k, a, A: 0xe8e4f0, s: shade(a, 1.45), b: 0x3a2e4a, w: 0xffc76a, W: 0xfff0c0, l: 0x22222e, m: 0x5a5e78, d: 0x2a2c3e };
    }
  }
  return { k };
}

// building facade/roof styles (index = building.style)
export interface BuildingStyle {
  wall: number;
  wallHi: number;
  wallLo: number;
  trim: number;
  roof: number;
  roofHi: number;
  roofLo: number;
  accent: number; // neon trim line
}

export const BUILDING_STYLES: BuildingStyle[] = [
  { wall: 0x2b3048, wallHi: 0x3c4363, wallLo: 0x1c2032, trim: 0x4a5274, roof: 0x353b55, roofHi: 0x4a5272, roofLo: 0x262a3e, accent: 0x22e6ff },
  { wall: 0x1e3a44, wallHi: 0x2c5260, wallLo: 0x132830, trim: 0x3a6470, roof: 0x2a4850, roofHi: 0x3c626c, roofLo: 0x1c3238, accent: 0x7dff6a },
  { wall: 0x45232e, wallHi: 0x5e3240, wallLo: 0x2e1720, trim: 0x6a3c4a, roof: 0x3c2c36, roofHi: 0x523e4a, roofLo: 0x2a1e26, accent: 0xff3cac },
  { wall: 0x2f2549, wallHi: 0x433566, wallLo: 0x1f1832, trim: 0x55427c, roof: 0x3a305a, roofHi: 0x4e4276, roofLo: 0x282040, accent: 0xb18cff },
  { wall: 0x151a2a, wallHi: 0x222a40, wallLo: 0x0d101c, trim: 0x2e3854, roof: 0x252a3c, roofHi: 0x343b52, roofLo: 0x191d2b, accent: 0x22e6ff },
  { wall: 0x3e3027, wallHi: 0x564236, wallLo: 0x2a201a, trim: 0x6a5240, roof: 0x3e372e, roofHi: 0x544a3e, roofLo: 0x2a251e, accent: 0xffb000 },
];

export const WINDOW_LIGHTS = [0xffd27a, 0xffd27a, 0x5ff8ff, 0xff6ec7, 0xdfe8ff, 0x7a9cff, 0xb18cff];
