// Pixel grids for world pickups and the rocket projectile. Palettes live next to each grid.
import type { Palette } from './pixel.ts';

const K = 0x0a0912;

export const PICKUP_SPRITES: Record<string, { grid: string[]; pal: Palette }> = {
  // supply capsule: armoured drop pod with a gold stripe and a beacon light
  pk_capsule: {
    grid: [
      '.....kkkkkk.....',
      '....kwwrrwwk....',
      '...kMMMMMMMMk...',
      '..kMMMMMMMMMMk..',
      '..kMYYYYYYYYMk..',
      '..kMMMMMMMMMMk..',
      '..kmmmmmmmmmmk..',
      '..kmYYYYYYYYmk..',
      '..kmmmmmmmmmmk..',
      '...kmmmmmmmmk...',
      '..kk.kkkkkk.kk..',
      '.kk..........kk.',
    ],
    pal: { k: K, M: 0xc8d0dc, m: 0x6a7280, Y: 0xffd23f, w: 0xffffff, r: 0xff3b4e },
  },
  // landing zone target
  pk_capsuleDrop: {
    grid: [
      '....rrrrrrrr....',
      '..rr........rr..',
      '.r.....rr.....r.',
      '.r.....rr.....r.',
      'r......rr......r',
      'r..rrrrrrrrrr..r',
      'r......rr......r',
      '.r.....rr.....r.',
      '.r.....rr.....r.',
      '..rr........rr..',
      '....rrrrrrrr....',
    ],
    pal: { r: 0xff3b4e },
  },
  pk_shotgun: {
    grid: [
      'kkkkkkkkkkkk....',
      'kMMMMMMMMMMMkk..',
      'kmmmmmmmmmmkwwkk',
      '.kkokkkkkkkwwwwk',
      '...kk.....kwwwwk',
      '...........kkkk.',
    ],
    pal: { k: K, M: 0xc8d0dc, m: 0x6a7280, w: 0x8a5a2e, o: 0xff7a1a },
  },
  pk_smg: {
    grid: [
      '..kkkkkkkkk..',
      'kkMMMMMMMMMk.',
      'kmmmmmmmmmmkk',
      '.kkkmkkkomkk.',
      '...kmk..kk...',
      '...kmk.......',
      '...kkk.......',
    ],
    pal: { k: K, M: 0xb0b8c8, m: 0x4a5260, o: 0xff7a1a },
  },
  pk_rocket: {
    grid: [
      '.kkkkkkkkkkkkkk.',
      'kGGGGGGGGGGGGGrk',
      'kgggggggggggggrk',
      'kgggggggggggggrk',
      '.kkkkkkkkkkkkkk.',
      '....kmk..kmk....',
      '....kkk..kkk....',
    ],
    pal: { k: K, G: 0x8aa070, g: 0x4a5a3c, r: 0xff7a1a, m: 0x6a7280 },
  },
  pk_dmg: {
    grid: [
      '.k.k.k.k.',
      'kRRRRRRRk',
      'kRrrWrrRk',
      'kRrWWWrRk',
      'kRrrWrrRk',
      'kRrrWrrRk',
      'kRRRRRRRk',
      '.k.k.k.k.',
    ],
    pal: { k: K, R: 0xff3a3a, r: 0xa01020, W: 0xffe0e0 },
  },
  pk_speed: {
    grid: [
      '....k....',
      '...kBk...',
      '..kBWBk..',
      '.kBBkBBk.',
      'kBBk.kBBk',
      '...kBk...',
      '..kBWBk..',
      '.kBBkBBk.',
      'kBBk.kBBk',
    ],
    pal: { k: K, B: 0x2a9aff, W: 0xd0f0ff },
  },
  pk_armor: {
    grid: [
      'kkkkkkkkk',
      'kSSSSSSSk',
      'kSsssssSk',
      'kSsMMMsSk',
      'kSsMsMsSk',
      'kSsssssSk',
      '.kSsssSk.',
      '..kSsSk..',
      '...kSk...',
      '....k....',
    ],
    pal: { k: K, S: 0xc8d4e4, s: 0x6a7a90, M: 0x22e6ff },
  },
  pk_med: {
    grid: [
      '...kkkkk...',
      '...k...k...',
      'kkkkkkkkkkk',
      'kWWWWCWWWWk',
      'kWWWCCCWWWk',
      'kWCCCCCCCWk',
      'kWWWCCCWWWk',
      'kWWWWCWWWWk',
      'kwwwwwwwwwk',
      'kkkkkkkkkkk',
    ],
    pal: { k: K, W: 0xf4f8ff, w: 0xa8b4c4, C: 0x22e6ff },
  },
  pk_coin: {
    grid: [
      '..kkkkk..',
      '.kYYYYYk.',
      'kYYyyyYYk',
      'kYyWYYyYk',
      'kYyYYYyYk',
      'kYyYYYyYk',
      'kYYyyyYYk',
      '.kYYYYYk.',
      '..kkkkk..',
    ],
    pal: { k: K, Y: 0xffd23f, y: 0xb08010, W: 0xfff8d0 },
  },
  rocket: {
    grid: [
      'kk.......',
      'kRkkkkkk.',
      'kRMMMMMRW',
      'kRkkkkkk.',
      'kk.......',
    ],
    pal: { k: K, R: 0xff7a1a, M: 0xc8d0dc, W: 0xff3a3a },
  },
};
