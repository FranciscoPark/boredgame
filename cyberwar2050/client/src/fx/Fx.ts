// Particles, decals, camera shake and hit punch. All particles are pooled Phaser Images from one
// procedural atlas (see textures.ts) driven by a tiny custom simulation (fake z + gravity for debris).
import Phaser from 'phaser';
import type { CreateFx, EventCtx, Fx, RenderState } from '../contracts.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import { getBuilding, getProp } from '../../../shared/map.ts';
import type { PropKind } from '../../../shared/map.ts';
import { PLAYER_COLORS } from '../../../shared/constants.ts';
import { ensureFxAtlas, FX_ATLAS } from './textures.ts';
import type { FxFrame } from './textures.ts';
import { getGore } from '../settings.ts';
import { wetGuns } from '../weatherState.ts';
import { pickupColor } from '../render/PickupViews.ts';
import type { DamageCause } from '../../../shared/protocol.ts';

/** Depths used by the fx layer. GameScene should keep world objects below FX_DEPTH.debris. */
export const FX_DEPTH = {
  decal: 3, // scorch marks / splats, just above the ground layer
  debris: 4000,
  smoke: 4100,
  glow: 4200, // additive: flames, sparks, flashes
  top: 4300, // tall smoke columns, respawn beams
} as const;

const MAX_PARTICLES = 700;
const MAX_DECALS = 60;
const MAX_BLOOD = 80; // blood pools / splatter decals (fade out after ~20 s)
const BLOOD_MS = 20000;
const BLOOD_FADE_MS = 5000;

const ADD = Phaser.BlendModes.ADD;
const NORMAL = Phaser.BlendModes.NORMAL;

interface Particle {
  img: Phaser.GameObjects.Image;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  g: number; // gravity on z (debris)
  drag: number; // velocity damping per second (0..)
  rise: number; // constant upward drift (smoke), units/s
  life: number;
  max: number;
  delay: number;
  s0: number;
  s1: number;
  a0: number;
  a1: number;
  c0: number;
  c1: number;
  vr: number;
  stretch: number; // >0: rotate to velocity and scale x by speed
  bounce: number;
  ay: number; // y scale multiplier
  ground: boolean; // when z hits 0 and bounce small -> stick (debris)
}

interface Spec {
  frame: FxFrame;
  x: number;
  y: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  g?: number;
  drag?: number;
  rise?: number;
  life: number; // ms
  delay?: number;
  s0?: number;
  s1?: number;
  a0?: number;
  a1?: number;
  c0?: number;
  c1?: number;
  rot?: number;
  vr?: number;
  stretch?: number;
  bounce?: number;
  ay?: number;
  blend?: number;
  depth?: number;
}

interface BurnSource {
  x: number;
  y: number;
  intensity: number;
  accFire: number;
  accSmoke: number;
  accEmber: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: readonly T[]): T => arr[(Math.random() * arr.length) | 0];
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function lerpColor(c0: number, c1: number, t: number): number {
  if (c0 === c1) return c0;
  const r = ((c0 >> 16) & 255) + ((((c1 >> 16) & 255) - ((c0 >> 16) & 255)) * t);
  const g = ((c0 >> 8) & 255) + ((((c1 >> 8) & 255) - ((c0 >> 8) & 255)) * t);
  const b = (c0 & 255) + (((c1 & 255) - (c0 & 255)) * t);
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

// palette
const C = {
  white: 0xffffff,
  hot: 0xfff4c2,
  yellow: 0xffd23f,
  orange: 0xff7a1a,
  red: 0xe8291c,
  deep: 0x7a1408,
  smoke: 0x3a3640,
  smokeL: 0x6a6470,
  dust: 0x9a8a78,
  dustL: 0xc8b8a0,
  concrete: 0x8a8a92,
  metal: 0x9aa4b0,
  cyan: 0x22e6ff,
  pink: 0xff3cac,
  green: 0x7dff6a,
  blood: 0xc0102a,
  bloodD: 0x5a0614,
  glass: 0xbff6ff,
  wood: 0x8a5a2e,
  leaf: 0x3fae4a,
  water: 0x5ac8ff,
  soot: 0x000000,
};

export const createFx: CreateFx = (scene) => {
  ensureFxAtlas(scene);
  const cam = () => scene.cameras.main;

  const pool: Phaser.GameObjects.Image[] = [];
  const live: Particle[] = [];
  const decals: Phaser.GameObjects.Image[] = [];
  const burning = new Map<string, BurnSource>();
  const vehicleBurn = new Map<number, BurnSource>();
  const fountains: { x: number; y: number; t: number; acc: number }[] = [];
  const grenadeAcc = new Map<number, number>();
  const blood: { img: Phaser.GameObjects.Image; life: number; a: number }[] = [];

  let shakeLeft = 0; // ms
  let shakeInt = 0;
  let kickT = 0; // ms remaining
  let kickAmp = 0;
  let baseZoom = 0;
  let destroyed = false;
  let myColor: number = C.cyan;

  scene.events.once('shutdown', () => {
    destroyed = true;
  });

  const getImg = (): Phaser.GameObjects.Image => {
    const img = pool.pop();
    if (img) {
      img.setActive(true).setVisible(true);
      return img;
    }
    return scene.add.image(0, 0, FX_ATLAS, 'px');
  };

  const release = (p: Particle) => {
    p.img.setVisible(false).setActive(false);
    pool.push(p.img);
  };

  /** Is (x,y) within the camera view plus a margin? Off-screen effects are skipped. */
  const near = (x: number, y: number, margin = 160) => {
    const v = cam().worldView;
    if (v.width === 0) return true;
    return x > v.x - margin && x < v.right + margin && y > v.y - margin && y < v.bottom + margin;
  };

  const load = () => live.length / MAX_PARTICLES;

  const spawn = (s: Spec): Particle | null => {
    if (destroyed) return null;
    if (live.length >= MAX_PARTICLES) {
      const old = live.shift();
      if (old) release(old);
    }
    const img = getImg();
    img.setFrame(s.frame);
    img.setBlendMode(s.blend ?? NORMAL);
    img.setDepth(s.depth ?? (s.blend === ADD ? FX_DEPTH.glow : FX_DEPTH.smoke));
    img.setRotation(s.rot ?? 0);
    img.setOrigin(0.5, 0.5);
    const p: Particle = {
      img,
      x: s.x,
      y: s.y,
      z: s.z ?? 0,
      vx: s.vx ?? 0,
      vy: s.vy ?? 0,
      vz: s.vz ?? 0,
      g: s.g ?? 0,
      drag: s.drag ?? 0,
      rise: s.rise ?? 0,
      life: 0,
      max: s.life,
      delay: s.delay ?? 0,
      s0: s.s0 ?? 1,
      s1: s.s1 ?? s.s0 ?? 1,
      a0: s.a0 ?? 1,
      a1: s.a1 ?? 0,
      c0: s.c0 ?? C.white,
      c1: s.c1 ?? s.c0 ?? C.white,
      vr: s.vr ?? 0,
      stretch: s.stretch ?? 0,
      bounce: s.bounce ?? 0,
      ay: s.ay ?? 1,
      ground: false,
    };
    img.setVisible(p.delay <= 0);
    applyVisual(p, 0);
    live.push(p);
    return p;
  };

  const applyVisual = (p: Particle, t: number) => {
    const img = p.img;
    img.x = p.x;
    img.y = p.y - p.z;
    const s = p.s0 + (p.s1 - p.s0) * t;
    if (p.stretch > 0) {
      const sp = Math.hypot(p.vx, p.vy - p.vz);
      img.rotation = Math.atan2(p.vy - p.vz * 0.5, p.vx);
      img.setScale(s * clamp(sp * p.stretch, 0.6, 3), s);
    } else {
      img.setScale(s, s * p.ay);
    }
    img.setAlpha(p.a0 + (p.a1 - p.a0) * t);
    img.setTint(lerpColor(p.c0, p.c1, t));
  };

  const decal = (frame: FxFrame, x: number, y: number, scale: number, tint: number, alpha: number, rot = Math.random() * Math.PI * 2) => {
    if (destroyed) return;
    let img: Phaser.GameObjects.Image;
    if (decals.length >= MAX_DECALS) {
      img = decals.shift()!;
      img.setFrame(frame);
    } else {
      img = scene.add.image(x, y, FX_ATLAS, frame);
    }
    img.setPosition(x, y).setScale(scale).setTint(tint).setAlpha(alpha).setRotation(rot).setDepth(FX_DEPTH.decal).setBlendMode(NORMAL);
    decals.push(img);
  };

  // ---------------------------------------------------------------- shake & punch

  const shake = (intensity: number, durationMs: number) => {
    if (destroyed) return;
    const i = clamp(intensity, 0, 0.03);
    if (i < 0.0006) return;
    if (shakeLeft <= 0 || i >= shakeInt * 0.8) {
      cam().shake(durationMs, i, true);
      shakeInt = i;
      shakeLeft = durationMs;
    }
  };

  const shakeAt = (x: number, y: number, strength: number, durationMs: number) => {
    const c = cam();
    const cx = c.worldView.width ? c.worldView.centerX : x;
    const cy = c.worldView.height ? c.worldView.centerY : y;
    const d = Math.hypot(x - cx, y - cy);
    const fall = clamp(1 - d / 520, 0, 1);
    shake(strength * fall * fall, durationMs);
  };

  const punch = (amp: number) => {
    if (kickT <= 0) baseZoom = cam().zoom;
    kickAmp = kickT > 0 ? Math.max(kickAmp * 0.5, amp) : amp;
    kickT = 110;
  };

  // ---------------------------------------------------------------- building blocks

  const sparks = (x: number, y: number, n: number, colors: number[], speed = 120, dir?: number, spread = Math.PI) => {
    for (let i = 0; i < n; i++) {
      const a = dir === undefined ? Math.random() * Math.PI * 2 : dir + rand(-spread, spread);
      const v = rand(speed * 0.4, speed);
      const c = pick(colors);
      spawn({
        frame: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 4, life: rand(140, 320),
        s0: rand(0.6, 1), s1: 0.3, a0: 1, a1: 0.2, c0: C.white, c1: c, blend: ADD, stretch: 0.012,
      });
    }
  };

  const bits = (x: number, y: number, n: number, colors: number[], frame: FxFrame = 'px', speed = 70, up = 70, life = 600) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(speed * 0.3, speed);
      spawn({
        frame, x, y, z: rand(1, 5), vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: rand(up * 0.4, up), g: 320, drag: 1.2,
        life: rand(life * 0.6, life * 1.3), s0: rand(0.7, 1.2), a0: 1, a1: 0.85, c0: pick(colors), rot: Math.random() * 6,
        vr: rand(-12, 12), bounce: 0.35, depth: FX_DEPTH.debris,
      });
    }
  };

  const puff = (x: number, y: number, n: number, color: number, size = 0.5, life = 900, spread = 6, speed = 16, alpha = 0.55) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(speed * 0.3, speed);
      spawn({
        frame: 'smoke', x: x + Math.cos(a) * rand(0, spread), y: y + Math.sin(a) * rand(0, spread), vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        drag: 1.2, rise: rand(4, 10), life: rand(life * 0.7, life * 1.3), s0: size * rand(0.6, 1), s1: size * rand(1.6, 2.4),
        a0: alpha, a1: 0, c0: color, c1: color, rot: Math.random() * 6, vr: rand(-0.8, 0.8),
      });
    }
  };

  const flash = (x: number, y: number, scale: number, color: number, life = 120, alpha = 1) => {
    spawn({ frame: 'soft', x, y, life, s0: scale, s1: scale * 1.3, a0: alpha, a1: 0, c0: C.white, c1: color, blend: ADD });
  };

  const ring = (x: number, y: number, r: number, color: number, life = 300, alpha = 0.9, depth: number = FX_DEPTH.glow) => {
    spawn({ frame: 'ring', x, y, life, s0: (r * 0.15) / 32, s1: r / 32, a0: alpha, a1: 0, c0: color, blend: ADD, depth });
  };

  const colorOfActor = (ctx: EventCtx, by: string | number): number | null => {
    if (typeof by === 'string' && by) {
      const p = ctx.rs.players.find((q) => q.id === by);
      if (p) return PLAYER_COLORS[p.color % PLAYER_COLORS.length];
    }
    return null;
  };

  const isRobot = (ctx: EventCtx, id: string | number) => typeof id === 'number' && ctx.rs.npcs.some((n) => n.id === id);

  // ---------------------------------------------------------------- gore

  const BLOOD_COLS = [C.blood, 0xff2040, C.bloodD, 0x9a0820];
  const full = () => getGore() === 'full';
  /** Fraction of the gore effect to use: 1 full, ~0.2 low setting; halved when the particle pool is busy. */
  const goreK = () => (full() ? 1 : 0.2) * (load() > 0.7 ? 0.5 : 1);

  /** Ground blood decal that stays ~20 s then fades. grow>0: pool spreading over grow ms. */
  const bloodDecal = (x: number, y: number, sx: number, sy: number, alpha: number, rot = Math.random() * Math.PI * 2, tint: number = C.bloodD, grow = 0) => {
    if (destroyed || !full()) return;
    let img: Phaser.GameObjects.Image;
    if (blood.length >= MAX_BLOOD) {
      img = blood.shift()!.img;
      scene.tweens.killTweensOf(img);
    } else img = scene.add.image(x, y, FX_ATLAS, 'splat').setBlendMode(NORMAL);
    img.setPosition(x, y).setRotation(rot).setTint(tint).setAlpha(alpha).setDepth(FX_DEPTH.decal);
    if (grow > 0) {
      img.setScale(sx * 0.25, sy * 0.25);
      scene.tweens.add({ targets: img, scaleX: sx, scaleY: sy, duration: grow, ease: 'Cubic.easeOut' });
    } else img.setScale(sx, sy);
    blood.push({ img, life: BLOOD_MS + rand(0, 2500), a: alpha });
  };

  /** Directional pixel blood spray: droplets fly along dir (+-spread), arc under gravity and stick. */
  const bloodSpray = (x: number, y: number, dir: number, n: number, speed: number, spread: number, up = 50) => {
    if (getGore() === 'off') return;
    for (let i = 0; i < n; i++) {
      const a = dir + rand(-spread, spread);
      const v = rand(speed * 0.3, speed);
      spawn({
        frame: Math.random() < 0.3 ? 'px4' : 'px', x: x + rand(-2, 2), y: y + rand(-2, 2), z: rand(4, 10), vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        vz: rand(up * 0.2, up), g: 340, drag: 1.5, life: rand(700, 1500), s0: rand(0.8, 1.4), a0: 1, a1: 0.8, c0: 0xff3050, c1: pick(BLOOD_COLS),
        depth: FX_DEPTH.debris,
      });
    }
    // fast mist streaks
    for (let i = 0; i < Math.ceil(n / 3); i++) {
      const a = dir + rand(-spread * 0.6, spread * 0.6);
      const v = rand(speed * 0.8, speed * 1.6);
      spawn({
        frame: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 6, life: rand(120, 260), s0: rand(0.8, 1.3), s1: 0.4,
        a0: 0.9, a1: 0, c0: 0xff4060, c1: C.blood, stretch: 0.012, depth: FX_DEPTH.debris,
      });
    }
  };

  /** Meaty chunks with bounce. */
  const gibs = (x: number, y: number, n: number, speed: number, dir?: number, spread = Math.PI) => {
    if (getGore() === 'off') return;
    for (let i = 0; i < n; i++) {
      const a = dir === undefined ? Math.random() * Math.PI * 2 : dir + rand(-spread, spread);
      const v = rand(speed * 0.35, speed);
      spawn({
        frame: pick<FxFrame>(['chip', 'px4', 'px4', 'shard']), x, y, z: rand(4, 10), vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: rand(60, 150),
        g: 320, drag: 0.9, life: rand(1400, 2400), s0: rand(1, 1.8), a0: 1, a1: 0.85, c0: pick([0xa01020, 0x7a0a18, 0xd0304a, 0x5a0614]),
        rot: Math.random() * 6, vr: rand(-14, 14), bounce: 0.3, depth: FX_DEPTH.debris,
      });
    }
  };

  /** Splatter decals scattered along the spray direction. */
  const splatterTrail = (x: number, y: number, dir: number, n: number, reach: number, size: number) => {
    for (let i = 0; i < n; i++) {
      const d = rand(4, reach);
      const a = dir + rand(-0.4, 0.4);
      const s = size * rand(0.5, 1) * (1 - (d / reach) * 0.5);
      bloodDecal(x + Math.cos(a) * d, y + Math.sin(a) * d, s * 1.4, s, rand(0.55, 0.8), a, pick([C.bloodD, 0x7a0a18]));
    }
  };

  const hitDir = (ctx: EventCtx, by: string | number, x: number, y: number): number => {
    const p = by === '' ? null : ctx.posOf(by);
    if (p && (p.x !== x || p.y !== y)) return Math.atan2(y - p.y, x - p.x);
    return Math.random() * Math.PI * 2;
  };

  const goreHit = (ctx: EventCtx, ev: { x: number; y: number; dmg: number; by: string | number; cause: DamageCause }) => {
    if (getGore() === 'off') return;
    const k = goreK();
    const dir = hitDir(ctx, ev.by, ev.x, ev.y);
    const power = clamp(ev.dmg / 25, 0.3, 1.6);
    const radial = ev.cause === 'explosion' || ev.cause === 'grenade' || ev.cause === 'rocket';
    bloodSpray(ev.x, ev.y, dir, Math.round((8 + 16 * power) * k), 70 + 80 * power, radial ? Math.PI : 0.45 + (ev.cause === 'shotgun' ? 0.3 : 0));
    // a little back-spray toward the shooter
    if (k >= 1) bloodSpray(ev.x, ev.y, dir + Math.PI, Math.round(2 + 3 * power), 40, 0.6, 30);
    flash(ev.x, ev.y, 0.35, C.red, 80);
    if (power >= 0.4) splatterTrail(ev.x, ev.y, dir, Math.round(1 + power * 2), 16 + 22 * power, 0.25 + 0.1 * power);
  };

  const goreKill = (ctx: EventCtx, ev: { x: number; y: number; by: string | number; cause: DamageCause; finisher?: boolean }) => {
    if (getGore() === 'off') return;
    const fin = !!ev.finisher;
    const m = (fin ? 1.7 : 1) * goreK();
    const N = (n: number) => Math.max(1, Math.round(n * m));
    const dir = hitDir(ctx, ev.by, ev.x, ev.y);
    const { x, y } = ev;
    switch (ev.cause) {
      case 'blade': {
        // arcing slash spray: sweep the spray direction across a 140 degree arc
        const side = dir + Math.PI / 2;
        for (let i = 0; i < 7; i++) {
          const t = i / 6 - 0.5;
          bloodSpray(x, y, dir + t * 2.4, N(5), 150, 0.15, 60);
        }
        for (let i = 0; i < 9; i++) {
          const t = i / 8 - 0.5;
          const ax = x + Math.cos(dir) * 10 + Math.cos(side) * t * 36;
          const ay = y + Math.sin(dir) * 10 + Math.sin(side) * t * 36;
          bloodDecal(ax, ay, rand(0.3, 0.45), rand(0.15, 0.22), 0.75, side + rand(-0.2, 0.2), C.bloodD);
        }
        gibs(x, y, N(5), 80, dir, 0.8);
        break;
      }
      case 'explosion':
      case 'grenade':
      case 'rocket': {
        // radial gibs
        bloodSpray(x, y, 0, N(36), 170, Math.PI, 110);
        gibs(x, y, N(18), 150);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + rand(-0.3, 0.3);
          splatterTrail(x, y, a, 1, 46, 0.45);
        }
        break;
      }
      case 'vehicle': {
        // long smear streak along the vehicle's travel
        bloodSpray(x, y, dir, N(26), 200, 0.35, 30);
        gibs(x, y, N(6), 130, dir, 0.4);
        for (let i = 0; i < 7; i++) {
          const d = i * 9;
          bloodDecal(x + Math.cos(dir) * d, y + Math.sin(dir) * d, 0.9 - i * 0.06, 0.32 - i * 0.025, 0.8 - i * 0.05, dir, i < 2 ? C.bloodD : 0x7a0a18);
        }
        break;
      }
      default: {
        // blaster / smg / shotgun / npc: directional spray + chunks
        const wide = ev.cause === 'shotgun' ? 0.7 : 0.45;
        bloodSpray(x, y, dir, N(30), 190, wide, 70);
        gibs(x, y, N(8), 120, dir, wide + 0.2);
        splatterTrail(x, y, dir, 4, 56, 0.45);
      }
    }
    // pool under the body
    bloodDecal(x, y + 2, fin ? 1.15 : 0.85, fin ? 0.8 : 0.6, 0.85, rand(-0.3, 0.3), 0x5a0010, 1600);
    if (fin) {
      bloodDecal(x + rand(-6, 6), y + rand(-4, 4), 0.6, 0.45, 0.8, Math.random() * 6, 0x7a0a18, 900);
      bloodSpray(x, y, -Math.PI / 2, N(18), 60, Math.PI, 160); // geyser
      flash(x, y, 1.4, C.red, 220, 0.7);
      shakeAt(x, y, 0.014, 260);
    }
  };

  // ---------------------------------------------------------------- composite effects

  const muzzle = (x: number, y: number, a: number, color: number) => {
    const mx = x + Math.cos(a) * 8;
    const my = y + Math.sin(a) * 8;
    flash(mx, my, 0.45, color, 70);
    spawn({ frame: 'spark', x: mx, y: my, rot: a, life: 60, s0: 1.4, s1: 0.6, a0: 1, a1: 0, c0: C.white, c1: color, blend: ADD });
    sparks(mx, my, 2, [color, C.white], 90, a, 0.35);
  };

  const slash = (x: number, y: number, a: number, color: number) => {
    const px = x + Math.cos(a) * 9;
    const py = y + Math.sin(a) * 9;
    spawn({ frame: 'slash', x: px, y: py, rot: a, life: 170, s0: 0.45, s1: 0.72, a0: 0.95, a1: 0, c0: C.white, c1: color, blend: ADD });
    spawn({ frame: 'slash', x: px, y: py, rot: a + 0.25, life: 120, s0: 0.38, s1: 0.6, a0: 0.5, a1: 0, c0: color, blend: ADD });
    for (let i = 0; i < 4; i++) {
      const aa = a + rand(-0.9, 0.9);
      spawn({
        frame: 'px', x: x + Math.cos(aa) * 16, y: y + Math.sin(aa) * 16, vx: Math.cos(aa + 1.4) * 40, vy: Math.sin(aa + 1.4) * 40,
        life: 200, a0: 1, a1: 0, c0: color, blend: ADD,
      });
    }
  };

  const explosion = (x: number, y: number, r: number, source: string) => {
    const k = clamp(r / 56, 0.5, 2);
    shakeAt(x, y, 0.006 + 0.008 * k, 260 + 140 * k);
    decal('scorch', x + rand(-3, 3), y + rand(-3, 3), (r * 0.9) / 32, C.soot, 0.55);
    if (!near(x, y, 220)) return;
    const busy = load() > 0.7 ? 0.5 : 1;
    // light flash: a wide warm light on the surroundings + a short hot core
    flash(x, y, r / 13, 0xff5a10, 300, 0.4);
    flash(x, y, r / 34, C.hot, 90, 0.9);
    // shockwave
    ring(x, y, r * 1.25, 0xffc890, 300, 0.6);
    if (k > 1) ring(x, y, r * 1.7, 0x88ccff, 460, 0.3);
    // fireball: dark smoky core (normal blend) under additive flame tongues
    const nFire = Math.round((9 + 7 * k) * busy);
    for (let i = 0; i < Math.round(nFire * 0.5); i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(6, 30) * k;
      spawn({
        frame: 'smoke', x: x + rand(-4, 4), y: y + rand(-4, 4), vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2.5, rise: 8,
        life: rand(500, 800), s0: 0.6 * k, s1: rand(1.4, 2) * k, a0: 0.9, a1: 0, c0: 0xff8a20, c1: 0x2a1410, rot: Math.random() * 6,
        depth: FX_DEPTH.smoke,
      });
    }
    for (let i = 0; i < nFire; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(14, 60) * k;
      const core = i < 3;
      spawn({
        frame: 'flame', x: x + rand(-4, 4), y: y + rand(-4, 4), vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3, rise: 10,
        life: rand(240, 520), s0: rand(0.7, 1.2) * k, s1: rand(1.4, 2.2) * k, a0: core ? 0.9 : 0.75, a1: 0,
        c0: core ? 0xffe080 : pick([0xffa020, 0xff7a10, 0xffc040]), c1: 0x901000, blend: ADD,
      });
    }
    // embers / sparks
    sparks(x, y, Math.round(14 * k * busy), [C.yellow, C.orange, C.hot], 200 * k);
    // debris with fake gravity
    const debrisColors = source === 'vehicle' ? [0x3b3f4a, 0x23262e, 0x5c6270, C.orange] : source === 'building' ? [C.concrete, 0x5a5a62, C.dust] : [0x2a2a30, 0x4a4a52, C.orange, 0x6a5a40];
    for (let i = 0; i < Math.round(12 * k * busy); i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(30, 110) * k;
      spawn({
        frame: pick<FxFrame>(['chip', 'px4', 'shard', 'px']), x, y, z: 3, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: rand(60, 150), g: 300,
        drag: 0.8, life: rand(900, 1600), s0: rand(0.8, 1.4), a0: 1, a1: 0.7, c0: C.hot, c1: pick(debrisColors), rot: Math.random() * 6,
        vr: rand(-15, 15), bounce: 0.3, depth: FX_DEPTH.debris,
      });
    }
    // lingering smoke, delayed so it appears as the fireball dies
    const nSmoke = Math.round((7 + 6 * k) * busy);
    for (let i = 0; i < nSmoke; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = rand(0, r * 0.45);
      spawn({
        frame: 'smoke', x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, vx: Math.cos(a) * rand(4, 16), vy: Math.sin(a) * rand(4, 16),
        drag: 0.6, rise: rand(6, 14), delay: rand(120, 320), life: rand(1600, 3200), s0: 0.7 * k, s1: rand(2, 3) * k, a0: 0.6, a1: 0,
        c0: 0x5a4a44, c1: C.smoke, rot: Math.random() * 6, vr: rand(-0.4, 0.4), depth: FX_DEPTH.top,
      });
    }
  };

  const propBreak = (kind: PropKind | undefined, x: number, y: number) => {
    switch (kind) {
      case 'lamp':
        flash(x, y, 0.8, C.cyan, 140);
        bits(x, y, 10, [C.glass, 0xffffff, 0x88e0ff], 'shard', 60, 90);
        sparks(x, y, 12, [C.yellow, C.cyan], 140);
        break;
      case 'vending':
        bits(x, y, 8, [C.glass, 0xffffff], 'shard', 60, 80);
        bits(x, y, 8, [0xff3cac, 0x22e6ff, 0xffd23f, 0x7dff6a], 'chip', 70, 110, 900);
        sparks(x, y, 8, [C.yellow, C.white], 110);
        puff(x, y, 3, C.smokeL, 0.4);
        break;
      case 'bin':
        bits(x, y, 12, [0x4a5a4a, 0x7a7a6a, 0xa0a080, 0x335533], 'chip', 60, 80);
        puff(x, y, 2, C.dust, 0.4);
        break;
      case 'bench':
      case 'crate':
        bits(x, y, 14, [C.wood, 0x6a4020, 0xb07a40], 'chip', 70, 90);
        puff(x, y, 3, C.dust, 0.45);
        break;
      case 'tree':
        bits(x, y, 18, [C.leaf, 0x2a7a33, 0x8ad060], 'leaf', 60, 70, 1100);
        bits(x, y, 6, [C.wood, 0x5a3a1a], 'chip', 50, 60);
        break;
      case 'hydrant':
        bits(x, y, 6, [0xd02020, 0x901010, C.metal], 'chip', 60, 80);
        fountains.push({ x, y, t: 4500, acc: 0 });
        break;
      case 'transformer':
        flash(x, y, 1.6, C.cyan, 220);
        sparks(x, y, 26, [C.cyan, 0x88aaff, C.white], 220);
        ring(x, y, 40, C.cyan, 260);
        bits(x, y, 10, [C.metal, 0x404850], 'shard', 80, 100);
        break;
      case 'kiosk':
        bits(x, y, 14, [C.glass, 0xffffff, C.pink], 'shard', 70, 90);
        bits(x, y, 8, [C.metal, 0x505860], 'chip', 70, 90);
        sparks(x, y, 10, [C.pink, C.yellow], 120);
        puff(x, y, 4, C.smokeL, 0.5);
        break;
      default:
        bits(x, y, 12, [C.metal, 0x505860, C.orange], 'shard', 80, 100);
        sparks(x, y, 8, [C.yellow, C.orange], 120);
    }
  };

  const collapse = (ctx: EventCtx, id: number, x: number, y: number) => {
    const b = getBuilding(ctx.map, id);
    const w = b ? b.w : 48;
    const h = b ? b.h : 48;
    const cx = b ? b.x + b.w / 2 : x;
    const cy = b ? b.y + b.h / 2 : y;
    shakeAt(cx, cy, 0.022, 900);
    for (let i = 0; i < 4; i++) decal('scorch', cx + rand(-w / 3, w / 3), cy + rand(-h / 3, h / 3), rand(0.8, 1.4), 0x1a1612, 0.45);
    if (!near(cx, cy, 300)) return;
    const area = (w * h) / 256;
    const n = Math.min(46, 16 + Math.round(area * 1.2));
    for (let i = 0; i < n; i++) {
      const px = cx + rand(-w / 2, w / 2);
      const py = cy + rand(-h / 2, h / 2);
      const a = Math.atan2(py - cy, px - cx) + rand(-0.4, 0.4);
      const v = rand(14, 46);
      spawn({
        frame: 'smoke', x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 0.5, rise: rand(2, 8), delay: rand(0, 500),
        life: rand(2500, 4500), s0: rand(1, 1.6), s1: rand(2.6, 4), a0: 0.75, a1: 0, c0: C.dustL, c1: C.dust, rot: Math.random() * 6,
        vr: rand(-0.3, 0.3), depth: FX_DEPTH.top,
      });
    }
    for (let i = 0; i < 28; i++) {
      const px = cx + rand(-w / 2, w / 2);
      const py = cy + rand(-h / 2, h / 2);
      const a = Math.random() * Math.PI * 2;
      const v = rand(20, 90);
      spawn({
        frame: pick<FxFrame>(['chip', 'px4', 'px']), x: px, y: py, z: rand(10, 40), vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: rand(20, 120),
        g: 300, drag: 0.8, life: rand(1200, 2000), s0: rand(1, 1.8), a0: 1, a1: 0.8, c0: pick([C.concrete, 0x6a6a72, 0x4a4a50, C.dust]),
        rot: Math.random() * 6, vr: rand(-10, 10), bounce: 0.25, depth: FX_DEPTH.debris,
      });
    }
    ring(cx, cy, Math.max(w, h) * 0.9, C.dustL, 520, 0.5, FX_DEPTH.smoke);
    flash(cx, cy, Math.max(w, h) / 14, C.orange, 300, 0.4);
  };

  const respawnBeam = (x: number, y: number, color: number) => {
    // beam image is 16x64, fading upward; stretch it tall and squeeze it thin over its life
    spawn({ frame: 'beam', x, y: y - 50, life: 650, s0: 1.2, s1: 0.2, ay: 1.6, a0: 1, a1: 0, c0: C.white, c1: color, blend: ADD, depth: FX_DEPTH.top });
    ring(x, y, 26, color, 500);
    flash(x, y, 1.1, color, 300, 0.8);
    for (let i = 0; i < 14; i++) {
      spawn({
        frame: 'px', x: x + rand(-8, 8), y: y + rand(-2, 4), vy: -rand(30, 90), life: rand(400, 800), a0: 1, a1: 0, c0: C.white, c1: color,
        blend: ADD, depth: FX_DEPTH.top,
      });
    }
  };

  const healPlus = (x: number, y: number, n: number) => {
    for (let i = 0; i < n; i++) {
      spawn({
        frame: 'plus', x: x + rand(-7, 7), y: y + rand(-6, 4), vy: -rand(14, 30), vx: rand(-4, 4), life: rand(500, 900), s0: rand(0.5, 0.8),
        s1: 0.3, a0: 1, a1: 0, c0: 0xc8ffc0, c1: C.green, blend: ADD,
      });
    }
  };

  // ---------------------------------------------------------------- events

  const onEvent = (ev: GameEvent, ctx: EventCtx) => {
    const mine = (by: unknown) => by !== '' && by === ctx.myId;
    switch (ev.t) {
      case 'shot': {
        const special = ev.weapon === 'shotgun' || ev.weapon === 'smg' || ev.weapon === 'rocket';
        if ((mine(ev.by) && !special && !wetGuns()) || !near(ev.x, ev.y)) return;
        const col = ev.weapon === 'npcBolt' ? C.red : colorOfActor(ctx, ev.by) ?? C.cyan;
        muzzle(ev.x, ev.y, ev.a, special ? C.orange : col);
        if (ev.weapon === 'shotgun') {
          flash(ev.x + Math.cos(ev.a) * 10, ev.y + Math.sin(ev.a) * 10, 0.9, C.orange, 90);
          sparks(ev.x + Math.cos(ev.a) * 10, ev.y + Math.sin(ev.a) * 10, 8, [C.yellow, C.orange, C.white], 220, ev.a, 0.35);
          puff(ev.x + Math.cos(ev.a) * 12, ev.y + Math.sin(ev.a) * 12, 2, C.smokeL, 0.35, 500);
          if (mine(ev.by)) shake(0.004, 90);
        } else if (ev.weapon === 'rocket') {
          puff(ev.x - Math.cos(ev.a) * 10, ev.y - Math.sin(ev.a) * 10, 5, C.smokeL, 0.45, 900, 4, 30);
          flash(ev.x, ev.y, 1, C.orange, 120);
          if (mine(ev.by)) shake(0.005, 120);
        }
        return;
      }
      case 'swing': {
        if (mine(ev.by) || !near(ev.x, ev.y)) return;
        slash(ev.x, ev.y, ev.a, colorOfActor(ctx, ev.by) ?? C.red);
        return;
      }
      case 'throw':
        if (near(ev.x, ev.y)) puff(ev.x, ev.y, 1, C.smokeL, 0.3, 400);
        return;
      case 'hit': {
        if (mine(ev.by) && ev.kind !== 'building' && ev.kind !== 'prop') punch(ev.kind === 'player' ? 0.035 : 0.022);
        if (!near(ev.x, ev.y)) return;
        const heavy = ev.cause === 'blade' || ev.dmg >= 25;
        const n = heavy ? 10 : 5;
        if (ev.kind === 'player') {
          if (ev.cause === 'bleed') {
            bloodSpray(ev.x, ev.y, Math.random() * 6.28, Math.max(1, Math.round(3 * goreK())), 30, Math.PI, 20);
            if (Math.random() < 0.3) bloodDecal(ev.x + rand(-5, 5), ev.y + rand(-3, 3), 0.2, 0.16, 0.7);
          } else goreHit(ctx, ev);
        } else if (ev.kind === 'npc') {
          const robot = isRobot(ctx, ev.target as number);
          sparks(ev.x, ev.y, n + 2, robot ? [C.yellow, C.cyan, C.white] : [C.yellow, C.orange], 130);
          flash(ev.x, ev.y, 0.4, C.cyan, 70);
          if (heavy) bits(ev.x, ev.y, 4, [C.metal, 0x404850], 'chip', 60, 60);
        } else if (ev.kind === 'vehicle') {
          sparks(ev.x, ev.y, n + 3, [C.yellow, C.orange, C.white], 150);
          bits(ev.x, ev.y, 2, [C.metal], 'px', 50, 50);
        } else if (ev.kind === 'building') {
          bits(ev.x, ev.y, n, [C.concrete, 0x6a6a72, C.dust], 'chip', 50, 60, 500);
          puff(ev.x, ev.y, 1, C.dustL, 0.3, 600, 2, 10, 0.5);
        } else {
          const prop = typeof ev.target === 'number' ? getProp(ctx.map, ev.target) : undefined;
          if (prop?.kind === 'tree') bits(ev.x, ev.y, n, [C.leaf, 0x2a7a33], 'leaf', 40, 50, 700);
          else if (prop?.kind === 'bench' || prop?.kind === 'crate') bits(ev.x, ev.y, n, [C.wood, 0xb07a40], 'chip', 50, 50);
          else sparks(ev.x, ev.y, n, [C.yellow, C.orange, C.white], 120);
        }
        return;
      }
      case 'heal':
        if (near(ev.x, ev.y) && Math.random() < 0.5) healPlus(ev.x, ev.y, 1);
        return;
      case 'blocked':
        if (!near(ev.x, ev.y)) return;
        spawn({ frame: 'hex', x: ev.x, y: ev.y, life: 260, s0: 0.5, s1: 0.75, a0: 0.9, a1: 0, c0: C.white, c1: C.cyan, blend: ADD });
        ring(ev.x, ev.y, 14, C.cyan, 200, 0.7);
        return;
      case 'down':
        if (ev.victim === ctx.myId) shake(0.008, 260);
        if (!near(ev.x, ev.y)) return;
        bloodSpray(ev.x, ev.y, hitDir(ctx, ev.by, ev.x, ev.y), Math.round(20 * goreK()), 120, 0.6, 60);
        ring(ev.x, ev.y, 22, C.red, 360, 0.7);
        bloodDecal(ev.x, ev.y + 2, 0.6, 0.45, 0.8, rand(-0.3, 0.3), 0x5a0010, 1200);
        return;
      case 'kill': {
        if (mine(ev.by)) punch(0.06);
        if (ev.victim === ctx.myId) shake(0.012, 380);
        if (!near(ev.x, ev.y)) return;
        goreKill(ctx, ev);
        const col = colorOfActor(ctx, ev.victim) ?? C.white;
        ring(ev.x, ev.y, 30, col, 420, 0.8);
        flash(ev.x, ev.y, 1.2, col, 180);
        sparks(ev.x, ev.y, 10, [col, C.white], 140);
        return;
      }
      case 'npcKill': {
        if (mine(ev.by)) punch(0.045);
        if (!near(ev.x, ev.y)) return;
        const big = ev.kind === 'enforcer';
        flash(ev.x, ev.y, big ? 1.6 : 1, C.cyan, 160);
        sparks(ev.x, ev.y, big ? 20 : 12, [C.yellow, C.cyan, C.white], 160);
        bits(ev.x, ev.y, big ? 14 : 8, [C.metal, 0x404850, 0x22252c, ev.kind === 'drone' ? C.pink : C.yellow], 'chip', 80, 90);
        puff(ev.x, ev.y, big ? 5 : 3, C.smoke, 0.5, 1200);
        if (ev.kind === 'drone') ring(ev.x, ev.y, 20, C.pink, 250, 0.6);
        decal('scorch', ev.x, ev.y, 0.35, C.soot, 0.4);
        return;
      }
      case 'revive':
        if (!near(ev.x, ev.y)) return;
        ring(ev.x, ev.y, 34, C.green, 500, 0.9);
        flash(ev.x, ev.y, 1.4, C.green, 260, 0.8);
        healPlus(ev.x, ev.y, 10);
        return;
      case 'respawn': {
        if (!near(ev.x, ev.y, 260)) return;
        respawnBeam(ev.x, ev.y, colorOfActor(ctx, ev.id) ?? C.cyan);
        return;
      }
      case 'crash': {
        const k = clamp(ev.speed / 200, 0.2, 1.5);
        const myVehicle = ctx.rs.me && ctx.rs.me.vehicle === ev.vid;
        if (myVehicle) shake(0.004 + 0.01 * k, 200 + 150 * k);
        else shakeAt(ev.x, ev.y, 0.004 * k, 160);
        if (!near(ev.x, ev.y)) return;
        sparks(ev.x, ev.y, Math.round(6 + 14 * k), [C.yellow, C.orange, C.white], 120 + 100 * k);
        bits(ev.x, ev.y, Math.round(3 + 6 * k), [C.metal, 0x404850, C.glass], 'shard', 60, 60);
        if (k > 0.7) puff(ev.x, ev.y, 2, C.smokeL, 0.4, 700);
        return;
      }
      case 'runover': {
        if (!near(ev.x, ev.y)) return;
        const robot = typeof ev.target === 'number';
        if (robot) {
          sparks(ev.x, ev.y, 12, [C.yellow, C.cyan], 140);
          bits(ev.x, ev.y, 8, [C.metal, 0x22252c], 'chip', 80, 70);
          decal('splat', ev.x, ev.y, 0.4, 0x101418, 0.55); // oil
        } else {
          const v = ctx.rs.vehicles.find((q) => q.id === ev.vid);
          const dir = v ? Math.atan2(v.vy, v.vx) : Math.random() * 6.28;
          bloodSpray(ev.x, ev.y, dir, Math.round(22 * goreK()), 160, 0.5, 40);
          for (let i = 0; i < 4; i++)
            bloodDecal(ev.x + Math.cos(dir) * i * 8, ev.y + Math.sin(dir) * i * 8, 0.7 - i * 0.08, 0.26, 0.75 - i * 0.08, dir);
        }
        return;
      }
      case 'horn':
        return;
      case 'vehicleBurning':
        if (!near(ev.x, ev.y)) return;
        flash(ev.x, ev.y, 1, C.orange, 200, 0.7);
        puff(ev.x, ev.y, 4, C.smoke, 0.5, 1200);
        return;
      case 'vehicleDestroyed':
        decal('scorch', ev.x, ev.y, 1.2, C.soot, 0.6);
        if (!near(ev.x, ev.y)) return;
        // big car parts on top of the generic explosion event
        for (let i = 0; i < 8; i++) {
          const a = Math.random() * Math.PI * 2;
          const v = rand(40, 120);
          spawn({
            frame: 'px4', x: ev.x, y: ev.y, z: 4, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: rand(90, 180), g: 300, drag: 0.6,
            life: rand(1400, 2200), s0: rand(1.2, 2), a0: 1, a1: 0.8, c0: C.orange, c1: 0x2a2c33, rot: Math.random() * 6, vr: rand(-14, 14),
            bounce: 0.35, depth: FX_DEPTH.debris,
          });
        }
        return;
      case 'explosion':
        explosion(ev.x, ev.y, ev.r, ev.source);
        return;
      case 'propDestroyed': {
        if (!near(ev.x, ev.y)) return;
        propBreak(getProp(ctx.map, ev.id)?.kind, ev.x, ev.y);
        return;
      }
      case 'buildingStage': {
        if (ev.stage >= 3) return; // buildingDestroyed handles the collapse
        const b = getBuilding(ctx.map, ev.id);
        shakeAt(ev.x, ev.y, 0.004 * ev.stage, 220);
        if (!near(ev.x, ev.y, 200)) return;
        const w = b?.w ?? 32;
        const h = b?.h ?? 32;
        for (let i = 0; i < 3 + ev.stage * 3; i++) {
          const px = (b ? b.x : ev.x - 16) + Math.random() * w;
          const py = (b ? b.y : ev.y - 16) + Math.random() * h;
          puff(px, py, 1, C.dustL, 0.6, 1400, 4, 12, 0.6);
          bits(px, py, 3, [C.concrete, C.dust], 'chip', 40, 60);
        }
        return;
      }
      case 'buildingDestroyed':
        collapse(ctx, ev.id, ev.x, ev.y);
        return;
      case 'pickup': {
        if (!near(ev.x, ev.y)) return;
        const col = pickupColor(ev.kind);
        ring(ev.x, ev.y, 22, col, 320, 0.9);
        ring(ev.x, ev.y, 34, C.white, 420, 0.4);
        flash(ev.x, ev.y, 0.9, col, 160, 0.8);
        for (let i = 0; i < 10; i++) {
          spawn({
            frame: ev.kind === 'med' ? 'plus' : 'px', x: ev.x + rand(-8, 8), y: ev.y + rand(-4, 4), vx: rand(-12, 12), vy: -rand(30, 80),
            drag: 1.5, life: rand(450, 800), s0: ev.kind === 'med' ? 0.6 : 1, s1: 0.3, a0: 1, a1: 0, c0: C.white, c1: col, blend: ADD, depth: FX_DEPTH.top,
          });
        }
        return;
      }
      case 'mapReset':
        clearAll();
        return;
      default:
        return;
    }
  };

  // ---------------------------------------------------------------- per frame

  const emitBurn = (b: BurnSource, dt: number, spreadX: number, spreadY: number, budget: number) => {
    const I = b.intensity;
    b.accFire += dt * 26 * I * budget;
    b.accSmoke += dt * 7 * I * budget;
    b.accEmber += dt * 4 * I * budget;
    while (b.accFire >= 1) {
      b.accFire -= 1;
      spawn({
        frame: 'flame', x: b.x + rand(-spreadX, spreadX), y: b.y + rand(-spreadY, spreadY), vx: rand(-5, 5), vy: -rand(14, 34),
        life: rand(300, 650), s0: rand(0.45, 0.8) * (0.7 + I * 0.3), s1: 0.15, a0: 0.7, a1: 0, c0: pick([0xffb030, 0xff8a1a, 0xffd050]), c1: 0xa01000, blend: ADD,
      });
    }
    while (b.accSmoke >= 1) {
      b.accSmoke -= 1;
      spawn({
        frame: 'smoke', x: b.x + rand(-spreadX, spreadX), y: b.y + rand(-spreadY, spreadY) - 8, vx: rand(4, 12), vy: -rand(10, 22),
        drag: 0.2, life: rand(1500, 2600), s0: rand(0.5, 0.8), s1: rand(1.6, 2.6) * (0.8 + I * 0.2), a0: 0.5, a1: 0, c0: 0x2a2428,
        c1: C.smokeL, rot: Math.random() * 6, vr: rand(-0.5, 0.5), depth: FX_DEPTH.top,
      });
    }
    while (b.accEmber >= 1) {
      b.accEmber -= 1;
      spawn({
        frame: 'px', x: b.x + rand(-spreadX, spreadX), y: b.y + rand(-spreadY, spreadY), vx: rand(-14, 14), vy: -rand(30, 70), life: rand(500, 1000),
        a0: 1, a1: 0, c0: C.yellow, c1: C.red, blend: ADD,
      });
    }
  };

  const updateParticles = (dt: number) => {
    let w = 0;
    for (let i = 0; i < live.length; i++) {
      const p = live[i];
      if (p.delay > 0) {
        p.delay -= dt * 1000;
        if (p.delay <= 0) p.img.setVisible(true);
        live[w++] = p;
        continue;
      }
      p.life += dt * 1000;
      if (p.life >= p.max) {
        release(p);
        continue;
      }
      if (p.drag > 0) {
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.x += p.vx * dt;
      p.y += (p.vy - p.rise) * dt;
      if (p.g > 0 && !p.ground) {
        p.vz -= p.g * dt;
        p.z += p.vz * dt;
        if (p.z <= 0) {
          p.z = 0;
          if (p.bounce > 0 && p.vz < -40) {
            p.vz = -p.vz * p.bounce;
            p.vx *= 0.6;
            p.vy *= 0.6;
            p.vr *= 0.5;
          } else {
            p.ground = true;
            p.vx *= 0.2;
            p.vy *= 0.2;
            p.vr = 0;
          }
        }
      } else if (p.ground) {
        p.vx *= Math.max(0, 1 - 6 * dt);
        p.vy *= Math.max(0, 1 - 6 * dt);
      }
      p.img.rotation += p.vr * dt;
      applyVisual(p, p.life / p.max);
      live[w++] = p;
    }
    live.length = w;
  };

  const update = (dtMs: number, rs: RenderState) => {
    if (destroyed) return;
    const dt = Math.min(dtMs, 100) / 1000;
    if (rs.me) myColor = PLAYER_COLORS[rs.me.color % PLAYER_COLORS.length];
    const budget = load() > 0.8 ? 0.35 : load() > 0.6 ? 0.65 : 1;

    // vehicles: flames when burning, smoke on wrecks
    const seen = new Set<number>();
    for (const v of rs.vehicles) {
      if (v.cond === 'ok') continue;
      seen.add(v.id);
      let b = vehicleBurn.get(v.id);
      if (!b) {
        b = { x: v.x, y: v.y, intensity: 0, accFire: 0, accSmoke: 0, accEmber: 0 };
        vehicleBurn.set(v.id, b);
      }
      b.x = v.x;
      b.y = v.y;
      if (!near(v.x, v.y, 60)) continue;
      if (v.cond === 'burning') {
        b.intensity = 1.2;
        emitBurn(b, dt, 6, 4, budget);
      } else {
        // wreck: smouldering smoke column, occasional flicker
        b.accSmoke += dt * 3 * budget;
        while (b.accSmoke >= 1) {
          b.accSmoke -= 1;
          spawn({
            frame: 'smoke', x: v.x + rand(-5, 5), y: v.y + rand(-4, 4), vx: rand(3, 9), vy: -rand(8, 16), drag: 0.2, life: rand(1800, 2800),
            s0: 0.4, s1: rand(1.5, 2.2), a0: 0.45, a1: 0, c0: 0x1e1c22, c1: C.smokeL, rot: Math.random() * 6, vr: rand(-0.4, 0.4), depth: FX_DEPTH.top,
          });
        }
        if (Math.random() < dt * 2) {
          spawn({ frame: 'flame', x: v.x + rand(-5, 5), y: v.y + rand(-3, 3), vy: -18, life: 300, s0: 0.4, s1: 0.1, a0: 0.8, a1: 0, c0: C.yellow, c1: C.red, blend: ADD });
        }
      }
    }
    for (const id of vehicleBurn.keys()) if (!seen.has(id)) vehicleBurn.delete(id);

    // buildings and anything else registered via setBurning
    for (const b of burning.values()) {
      if (!near(b.x, b.y, 80)) continue;
      const s = 6 + 8 * b.intensity;
      emitBurn(b, dt, s, s * 0.7, budget);
    }

    // hydrant fountains
    for (let i = fountains.length - 1; i >= 0; i--) {
      const f = fountains[i];
      f.t -= dtMs;
      if (f.t <= 0) {
        fountains.splice(i, 1);
        continue;
      }
      if (!near(f.x, f.y)) continue;
      f.acc += dt * 40 * budget * Math.min(1, f.t / 1500);
      while (f.acc >= 1) {
        f.acc -= 1;
        spawn({
          frame: 'px', x: f.x + rand(-1, 1), y: f.y, z: 2, vx: rand(-20, 20), vy: rand(-20, 20), vz: rand(70, 120), g: 260, life: 900,
          a0: 0.9, a1: 0.3, c0: 0xd8f4ff, c1: C.water, blend: ADD,
        });
      }
    }

    // grenade fuse sparkle
    for (const pr of rs.projectiles) {
      if (pr.kind !== 'grenade') continue;
      const acc = (grenadeAcc.get(pr.id) ?? 0) + dt * 30;
      if (acc >= 1 && near(pr.x, pr.y)) {
        spawn({ frame: 'px', x: pr.x, y: pr.y - pr.z - 2, vx: rand(-10, 10), vy: rand(-20, 0), life: 220, a0: 1, a1: 0, c0: C.yellow, c1: C.red, blend: ADD });
      }
      grenadeAcc.set(pr.id, acc % 1);
    }
    if (grenadeAcc.size > 32) {
      const ids = new Set(rs.projectiles.map((p) => p.id));
      for (const id of grenadeAcc.keys()) if (!ids.has(id)) grenadeAcc.delete(id);
    }

    updateParticles(dt);

    // blood decals: hold ~20 s, then fade over 5 s
    let bw = 0;
    for (let i = 0; i < blood.length; i++) {
      const b = blood[i];
      b.life -= dtMs;
      if (b.life <= 0) {
        scene.tweens.killTweensOf(b.img);
        b.img.destroy();
        continue;
      }
      if (b.life < BLOOD_FADE_MS) b.img.setAlpha((b.a * b.life) / BLOOD_FADE_MS);
      blood[bw++] = b;
    }
    blood.length = bw;

    // shake bookkeeping
    if (shakeLeft > 0) {
      shakeLeft -= dtMs;
      if (shakeLeft <= 0) shakeInt = 0;
    }
    // hit punch: a tiny zoom kick that eases back
    if (kickT > 0) {
      kickT -= dtMs;
      const c = cam();
      if (kickT <= 0) {
        c.setZoom(baseZoom);
        kickAmp = 0;
      } else {
        const t = kickT / 110;
        c.setZoom(baseZoom * (1 + kickAmp * Math.sin(t * Math.PI) * t));
      }
    }
  };

  const clearAll = () => {
    for (const p of live) release(p);
    live.length = 0;
    for (const d of decals) d.destroy();
    decals.length = 0;
    for (const b of blood) {
      scene.tweens.killTweensOf(b.img);
      b.img.destroy();
    }
    blood.length = 0;
    burning.clear();
    vehicleBurn.clear();
    fountains.length = 0;
    grenadeAcc.clear();
  };

  const fx: Fx = {
    onEvent,
    update,
    shake,
    localMuzzle(x, y, angle) {
      muzzle(x, y, angle, myColor);
    },
    localSwing(x, y, angle) {
      slash(x, y, angle, myColor);
    },
    setBurning(key, x, y, intensity) {
      if (intensity <= 0) {
        burning.delete(key);
        return;
      }
      const b = burning.get(key);
      if (b) {
        b.x = x;
        b.y = y;
        b.intensity = intensity;
      } else burning.set(key, { x, y, intensity, accFire: Math.random(), accSmoke: Math.random(), accEmber: 0 });
    },
    clearAll,
  };
  return fx;
};

