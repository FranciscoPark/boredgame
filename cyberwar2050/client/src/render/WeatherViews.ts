// What the weather looks like (play effects are on the server; see server/sim/weather.ts).
// Everything is pooled images or tile sprites with hard caps; no big live Graphics (the stutter
// investigation found re-triangulated Graphics to be the main source of per-frame garbage).
//  - rain / storm: puddles on the roads that grow over the round and reflect neon, a wet sheen,
//    steam from muzzles, sparks and a fizzle on misfires (rain sheets and ripples: Atmosphere.ts)
//  - snow: the ground whitens as snow piles up, footprints and tyre tracks that slowly fill in,
//    breath puffs, snow shaken off by explosions (flakes: Atmosphere.ts)
//  - fog: a soft radial falloff around me that is denser in open streets, drifting patches moved by
//    the wind, lamp halos and headlight cones over the fog (hiding: weatherState.ts)
//  - storm: a telegraph at the spot, then a jagged branching bolt, a full-screen flash, a scorch,
//    and nearby street lights out for a while
import Phaser from 'phaser';
import { WEATHER } from '../../../shared/constants.ts';
import { Ground, groundAt, makeRng, PROP_ID_MIN, type CityMap } from '../../../shared/map.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { WeatherInfo } from '../../../shared/types.ts';
import type { RenderState } from '../contracts.ts';
import type { CityView } from './CityView.ts';
import type { EntityViews } from './EntityViews.ts';
import type { CityCollider } from '../../../shared/physics.ts';
import { DEPTH } from './depth.ts';

const ADD = Phaser.BlendModes.ADD;
const FOG_DEPTH = 3000; // above everything standing in the world (depth = y), below fx and HUD
const NEON = [0xff3cac, 0x22e6ff, 0xb18cff, 0xffd27a, 0x7dff6a];

// caps
const MAX_PRINTS = 360;
const MAX_TRACKS = 480;
const MAX_PUFFS = 140;
const MAX_PUDDLES = 44;
const MAX_HALOS = 24;
const MAX_CONES = 8;

interface Puff {
  img: Phaser.GameObjects.Image;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  s0: number;
  s1: number;
  a0: number;
}

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, linear = false) {
  if (scene.textures.exists(key)) return;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = scene.textures.addCanvas(key, cv);
  if (linear && t) t.setFilter(Phaser.Textures.FilterMode.LINEAR);
}

export function ensureWeatherTextures(scene: Phaser.Scene): void {
  // fog: clear around me, thick from ~WEATHER.fog.visible on (texture radius 256 = 900 world units)
  canvasTex(scene, 'cw_fog', 512, 512, (c) => {
    const R = 256;
    const u = WEATHER.fog.visible / 900; // fraction of the radius where fog is (almost) opaque
    const g = c.createRadialGradient(R, R, 0, R, R, R);
    g.addColorStop(0, 'rgba(52,56,72,0)');
    g.addColorStop(u * 0.3, 'rgba(52,56,72,0.12)');
    g.addColorStop(u * 0.65, 'rgba(52,56,72,0.55)');
    g.addColorStop(u, 'rgba(50,54,70,0.94)');
    g.addColorStop(u * 1.5, 'rgba(46,50,66,0.98)');
    g.addColorStop(1, 'rgba(46,50,66,0.98)');
    c.fillStyle = g;
    c.fillRect(0, 0, 512, 512);
  }, true);
  // fog patches: soft blobs that tile
  canvasTex(scene, 'cw_fognoise', 256, 256, (c) => {
    const rng = makeRng(77);
    for (let i = 0; i < 26; i++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const r = 20 + rng() * 50;
      for (const [ox, oy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]]) {
        const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, `rgba(150,158,180,${0.25 + rng() * 0.2})`);
        g.addColorStop(1, 'rgba(150,158,180,0)');
        c.fillStyle = g;
        c.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }, true);
  // snow cover: off-white with blue-grey drifts, tiles seamlessly
  canvasTex(scene, 'cw_snowground', 64, 64, (c) => {
    const rng = makeRng(31);
    c.fillStyle = '#dfe6f2';
    c.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 260; i++) {
      const v = rng();
      c.fillStyle = v < 0.5 ? '#cfd8e8' : v < 0.85 ? '#eef3fb' : '#b9c4d8';
      c.fillRect(Math.floor(rng() * 64), Math.floor(rng() * 64), 1 + Math.floor(rng() * 2), 1);
    }
  });
  // flakes (two parallax sheets)
  canvasTex(scene, 'cw_snow', 128, 128, (c) => {
    const rng = makeRng(5);
    for (let i = 0; i < 46; i++) {
      const s = rng() < 0.25 ? 2 : 1;
      c.fillStyle = `rgba(240,246,255,${0.55 + rng() * 0.45})`;
      c.fillRect(Math.floor(rng() * 128), Math.floor(rng() * 128), s, s);
    }
  });
  canvasTex(scene, 'cw_print', 3, 4, (c) => {
    c.fillStyle = 'rgba(70,84,110,0.9)';
    c.fillRect(0, 0, 3, 4);
    c.fillStyle = 'rgba(40,50,70,0.9)';
    c.fillRect(1, 1, 1, 2);
  });
  canvasTex(scene, 'cw_track', 2, 2, (c) => {
    c.fillStyle = 'rgba(60,72,96,0.9)';
    c.fillRect(0, 0, 2, 2);
  });
  // puddle: dark wet patch with a soft edge
  canvasTex(scene, 'cw_puddle', 48, 20, (c) => {
    const g = c.createRadialGradient(24, 10, 2, 24, 10, 24);
    g.addColorStop(0, 'rgba(8,12,26,0.85)');
    g.addColorStop(0.7, 'rgba(10,16,34,0.6)');
    g.addColorStop(1, 'rgba(10,16,34,0)');
    c.fillStyle = g;
    c.save();
    c.scale(1, 20 / 48);
    c.fillRect(0, 0, 48, 48);
    c.restore();
  }, true);
  canvasTex(scene, 'cw_white', 4, 4, (c) => {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 4, 4);
  });
}

export class WeatherViews {
  private scene: Phaser.Scene;
  private kind: WeatherInfo['kind'] = 'clear';
  private since = 0; // ms since this weather began on this client
  // snow
  private snowGround: Phaser.GameObjects.TileSprite | null = null;
  private prints: { img: Phaser.GameObjects.Image; t: number }[] = [];
  private printIdx = 0;
  private tracks: { img: Phaser.GameObjects.Image; t: number }[] = [];
  private trackIdx = 0;
  private lastStep = new Map<string | number, { x: number; y: number; side: number }>();
  private breathT = new Map<string, number>();
  // particles (breath, steam, snow puffs, sparks)
  private puffs: Puff[] = [];
  private puffIdx = 0;
  // rain
  private puddles: { dark: Phaser.GameObjects.Image; refl: Phaser.GameObjects.Image; x: number; y: number; s: number }[] = [];
  private sheen: Phaser.GameObjects.Image;
  // fog
  private fog: Phaser.GameObjects.Image;
  private fogNoise: Phaser.GameObjects.TileSprite;
  private halos: Phaser.GameObjects.Image[] = [];
  private cones: { img: Phaser.GameObjects.Image; t: number }[] = [];
  private coneIdx = 0;
  private openT = 0;
  private open = 0.5;
  private fogA = 0;
  private lamps: { id: number; x: number; y: number; c: number }[] = [];
  private haloT = 0;
  // storm
  private warns: { img: Phaser.GameObjects.Image; x: number; y: number; t: number }[] = [];
  private bolt: Phaser.GameObjects.Graphics;
  private boltT = 0;
  private flash: Phaser.GameObjects.Image;
  private flashA = 0;
  private map: CityMap | null = null;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    ensureWeatherTextures(scene);
    for (let i = 0; i < MAX_PUFFS; i++) {
      const img = scene.add.image(0, 0, 'softglow').setDepth(FOG_DEPTH - 10).setVisible(false);
      this.puffs.push({ img, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, s0: 0.1, s1: 0.2, a0: 0.5 });
    }
    this.sheen = scene.add.image(0, 0, 'cw_white').setScrollFactor(0).setDepth(DEPTH.atmosphere - 2).setBlendMode(ADD).setTint(0x1c2c58).setAlpha(0).setVisible(false);
    this.fog = scene.add.image(0, 0, 'cw_fog').setDepth(FOG_DEPTH).setVisible(false);
    this.fogNoise = scene.add.tileSprite(0, 0, 64, 64, 'cw_fognoise').setScrollFactor(0).setDepth(FOG_DEPTH + 0.5).setVisible(false);
    for (let i = 0; i < MAX_HALOS; i++) this.halos.push(scene.add.image(0, 0, 'glow').setDepth(FOG_DEPTH + 1).setBlendMode(ADD).setVisible(false));
    for (let i = 0; i < MAX_CONES; i++) this.cones.push({ img: scene.add.image(0, 0, 'cone').setOrigin(0, 0.5).setDepth(FOG_DEPTH + 1).setBlendMode(ADD).setTint(0xfff0c8).setVisible(false), t: 0 });
    for (let i = 0; i < 4; i++) this.warns.push({ img: scene.add.image(0, 0, 'glow').setDepth(FOG_DEPTH + 2).setBlendMode(ADD).setTint(0xbfe8ff).setVisible(false), x: 0, y: 0, t: 0 });
    // one-off bolt (a few line segments for ~0.2 s per strike; cleared otherwise)
    this.bolt = scene.add.graphics().setDepth(4250).setBlendMode(ADD);
    // warm up the additive line path once so the first real strike does not hitch
    this.bolt.lineStyle(1, 0xffffff, 0.01);
    this.bolt.lineBetween(-50, -50, -49, -49);
    this.boltT = 60;
    this.flash = scene.add.image(0, 0, 'cw_white').setScrollFactor(0).setDepth(DEPTH.atmosphere - 1).setBlendMode(ADD).setTint(0xdfeaff).setAlpha(0).setVisible(false);
  }

  /** New city: snow cover, puddle spots and the lamp list follow the map. */
  setMap(map: CityMap) {
    this.map = map;
    this.snowGround?.destroy();
    this.snowGround = this.scene.add.tileSprite(0, 0, map.width, map.height, 'cw_snowground').setOrigin(0, 0).setDepth(DEPTH.ground + 1).setAlpha(0).setVisible(false);
    for (const p of this.puddles) {
      p.dark.destroy();
      p.refl.destroy();
    }
    this.puddles = [];
    const rng = makeRng(map.seed ^ 0x9e11);
    for (let tries = 0; this.puddles.length < MAX_PUDDLES && tries < 4000; tries++) {
      const x = 40 + rng() * (map.width - 80);
      const y = 40 + rng() * (map.height - 80);
      if (groundAt(map, x, y) !== Ground.ROAD) continue;
      const s = 0.7 + rng() * 1.1;
      const dark = this.scene.add.image(x, y, 'cw_puddle').setDepth(DEPTH.decal + 1.5).setVisible(false).setScale(s, s * 0.9);
      const refl = this.scene.add.image(x, y, 'glow').setDepth(DEPTH.decal + 1.6).setBlendMode(ADD).setTint(NEON[Math.floor(rng() * NEON.length)]).setVisible(false);
      this.puddles.push({ dark, refl, x, y, s });
    }
    this.lamps = [];
    map.props.forEach((p, i) => {
      if (p.kind === 'lamp' || p.kind === 'vending' || p.kind === 'kiosk') this.lamps.push({ id: PROP_ID_MIN + i, x: p.x, y: p.y, c: p.kind === 'lamp' ? NEON[p.variant % 4] : 0xffc76a });
    });
    for (const t of this.prints) t.img.setVisible(false);
    for (const t of this.tracks) t.img.setVisible(false);
    this.lastStep.clear();
  }

  private puff(x: number, y: number, vx: number, vy: number, ms: number, s0: number, s1: number, a0: number, tint: number, add = false) {
    const p = this.puffs[this.puffIdx];
    this.puffIdx = (this.puffIdx + 1) % this.puffs.length;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = 0;
    p.max = ms;
    p.s0 = s0;
    p.s1 = s1;
    p.a0 = a0;
    p.img.setTint(tint).setBlendMode(add ? ADD : Phaser.BlendModes.NORMAL).setPosition(x, y).setScale(s0).setAlpha(a0).setVisible(true);
  }

  private print(x: number, y: number, rot: number) {
    if (this.prints.length < MAX_PRINTS) this.prints.push({ img: this.scene.add.image(0, 0, 'cw_print').setDepth(DEPTH.decal + 0.5), t: 0 });
    const p = this.prints[this.printIdx % this.prints.length];
    this.printIdx++;
    p.t = 0;
    p.img.setPosition(x, y).setRotation(rot).setAlpha(0.6).setVisible(true);
  }

  private track(x: number, y: number, rot: number) {
    if (this.tracks.length < MAX_TRACKS) this.tracks.push({ img: this.scene.add.image(0, 0, 'cw_track').setDepth(DEPTH.decal + 0.4), t: 0 });
    const p = this.tracks[this.trackIdx % this.tracks.length];
    this.trackIdx++;
    p.t = 0;
    p.img.setPosition(x, y).setRotation(rot).setScale(2, 1.2).setAlpha(0.55).setVisible(true);
  }

  onEvent(ev: GameEvent, city: CityView, nowMs: number) {
    const k = this.kind;
    switch (ev.t) {
      case 'shot':
        if (k === 'rain' || k === 'storm') {
          // steam off a hot barrel in the rain
          this.puff(ev.x, ev.y, Math.cos(ev.a) * 10, -14, 700, 0.12, 0.35, 0.35, 0xd8e2f0);
        }
        if (k === 'fog') this.muzzleCone(ev.x, ev.y, ev.a);
        return;
      case 'misfire':
        // click, a few sparks, a fizzle of steam: the gun is wet
        for (let i = 0; i < 4; i++) this.puff(ev.x, ev.y, Math.cos(ev.a + (Math.random() - 0.5)) * 60, Math.sin(ev.a + (Math.random() - 0.5)) * 60, 180, 0.05, 0.02, 0.9, 0xffd27a, true);
        this.puff(ev.x, ev.y, 0, -18, 900, 0.14, 0.45, 0.5, 0xd8e2f0);
        return;
      case 'explosion':
        if (k === 'snow') {
          // snow shaken off everything nearby
          for (let i = 0; i < 16; i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 40 + Math.random() * 110;
            this.puff(ev.x + Math.cos(a) * 10, ev.y + Math.sin(a) * 10, Math.cos(a) * s, Math.sin(a) * s - 20, 900 + Math.random() * 500, 0.1, 0.4, 0.75, 0xf2f6ff);
          }
        }
        return;
      case 'lightning':
        if (ev.phase === 'warn') {
          const w = this.warns.find((q) => !q.img.visible) ?? this.warns[0];
          w.x = ev.x;
          w.y = ev.y;
          w.t = 0;
          w.img.setPosition(ev.x, ev.y).setVisible(true);
        } else {
          for (const w of this.warns) if (w.img.visible && Math.hypot(w.x - ev.x, w.y - ev.y) < 4) w.img.setVisible(false);
          this.drawBolt(ev.x, ev.y);
          this.flashA = 0.85;
          city.addScorch(ev.x, ev.y, 26);
          city.lightsOut(ev.x, ev.y, WEATHER.storm.lightsRadius, WEATHER.storm.lightsOut * 1000, nowMs);
          for (let i = 0; i < 10; i++) {
            const a = Math.random() * Math.PI * 2;
            this.puff(ev.x, ev.y, Math.cos(a) * 140, Math.sin(a) * 140, 260, 0.06, 0.02, 1, 0xbfe8ff, true);
          }
        }
        return;
      default:
        return;
    }
  }

  private muzzleCone(x: number, y: number, a: number) {
    const c = this.cones[this.coneIdx];
    this.coneIdx = (this.coneIdx + 1) % this.cones.length;
    c.t = 0;
    c.img.setPosition(x, y).setRotation(a).setScale(0.9, 0.5).setAlpha(0.55).setTint(0xfff2c0).setVisible(true);
  }

  /** A jagged bolt from the sky with two branches (drawn for ~0.2 s, then cleared). */
  private drawBolt(x: number, y: number) {
    const g = this.bolt;
    g.clear();
    const seg = (x0: number, y0: number, x1: number, y1: number, n: number, jit: number, w: number) => {
      const pts: [number, number][] = [[x0, y0]];
      for (let i = 1; i < n; i++) {
        const t = i / n;
        pts.push([x0 + (x1 - x0) * t + (Math.random() - 0.5) * jit, y0 + (y1 - y0) * t + (Math.random() - 0.5) * jit * 0.3]);
      }
      pts.push([x1, y1]);
      for (const [lw, col, al] of [[w * 3, 0x6a9cff, 0.35], [w, 0xffffff, 1]] as const) {
        g.lineStyle(lw, col, al);
        g.beginPath();
        g.moveTo(pts[0][0], pts[0][1]);
        for (const p of pts) g.lineTo(p[0], p[1]);
        g.strokePath();
      }
      return pts;
    };
    const top = { x: x + (Math.random() - 0.5) * 120, y: y - 420 };
    const main = seg(top.x, top.y, x, y, 12, 40, 2.5);
    for (let b = 0; b < 2; b++) {
      const [bx, by] = main[3 + Math.floor(Math.random() * 6)];
      seg(bx, by, bx + (Math.random() - 0.5) * 120, by + 40 + Math.random() * 80, 5, 22, 1.2);
    }
    this.boltT = 380;
    this.reflash = 1;
  }
  private reflash = 0;

  update(rs: RenderState, w: WeatherInfo, cam: Phaser.Cameras.Scene2D.Camera, dtMs: number, timeMs: number, collider: CityCollider | null, city: CityView, views: EntityViews) {
    if (w.kind !== this.kind) {
      this.kind = w.kind;
      this.since = 0;
      if (w.kind !== 'snow') {
        for (const t of this.prints) t.img.setVisible(false);
        for (const t of this.tracks) t.img.setVisible(false);
      }
    }
    this.since += dtMs;
    const k = w.kind;
    const view = cam.worldView;
    const me = rs.me;
    const wet = k === 'rain' || k === 'storm';

    // ---- puffs (all weathers: steam, sparks, snow) ----
    const dt = dtMs / 1000;
    for (const p of this.puffs) {
      if (!p.img.visible) continue;
      p.life += dtMs;
      if (p.life >= p.max) {
        p.img.setVisible(false);
        continue;
      }
      const f = p.life / p.max;
      p.x += (p.vx + w.wx * 20) * dt;
      p.y += (p.vy + w.wy * 20) * dt;
      p.img.setPosition(p.x, p.y).setScale(p.s0 + (p.s1 - p.s0) * f).setAlpha(p.a0 * (1 - f));
    }

    // ---- rain: puddles grow over ~90 s, wet sheen ----
    const wetK = wet ? Math.min(1, this.since / 90000) : 0;
    for (const p of this.puddles) {
      const vis = wet && p.x > view.x - 40 && p.x < view.right + 40 && p.y > view.y - 20 && p.y < view.bottom + 20;
      p.dark.setVisible(vis);
      p.refl.setVisible(vis);
      if (!vis) continue;
      const s = p.s * (0.35 + 0.65 * wetK);
      p.dark.setScale(s, s * 0.9).setAlpha(0.35 + 0.35 * wetK);
      // the reflection shimmers with the drops
      p.refl.setScale(s * 0.55, s * 0.16).setAlpha((0.12 + 0.14 * wetK) * (0.8 + 0.2 * Math.sin(timeMs / 140 + p.x)));
    }
    if (wet) {
      this.sheen.setVisible(true).setPosition(cam.width / 2, cam.height / 2).setDisplaySize(cam.width / cam.zoom + 8, cam.height / cam.zoom + 8);
      this.sheen.setAlpha(0.06 + 0.05 * wetK);
    } else this.sheen.setVisible(false);

    // ---- snow: cover, footprints, tyre tracks, breath ----
    if (this.snowGround) {
      const on = k === 'snow';
      this.snowGround.setVisible(on);
      if (on) this.snowGround.setAlpha(0.25 + 0.6 * w.snow);
    }
    if (k === 'snow') {
      for (const p of rs.players) {
        if (p.life === 'dead' || p.vehicle !== 0 || (p.air ?? 0) > 0) continue;
        if (p.x < view.x - 60 || p.x > view.right + 60 || p.y < view.y - 60 || p.y > view.bottom + 60) continue;
        const ls = this.lastStep.get(p.id);
        if (!ls) this.lastStep.set(p.id, { x: p.x, y: p.y, side: 0 });
        else if (Math.hypot(p.x - ls.x, p.y - ls.y) > 9) {
          const a = Math.atan2(p.y - ls.y, p.x - ls.x);
          const side = ls.side ? 1 : -1;
          this.print(p.x - Math.sin(a) * 2 * side, p.y + 3 + Math.cos(a) * 2 * side, a + Math.PI / 2);
          ls.x = p.x;
          ls.y = p.y;
          ls.side = 1 - ls.side;
        }
        // breath every ~1.6 s
        const bt = (this.breathT.get(p.id) ?? Math.random() * 1600) - dtMs;
        if (bt <= 0) {
          this.breathT.set(p.id, 1400 + Math.random() * 500);
          this.puff(p.x + Math.cos(p.aim) * 5, p.y - 6 + Math.sin(p.aim) * 3, Math.cos(p.aim) * 12, -6, 900, 0.06, 0.2, 0.45, 0xf4f8ff);
        } else this.breathT.set(p.id, bt);
      }
      for (const v of rs.vehicles) {
        if (v.cond === 'wreck' || v.x < view.x - 60 || v.x > view.right + 60 || v.y < view.y - 60 || v.y > view.bottom + 60) continue;
        const ls = this.lastStep.get(v.id);
        if (!ls) {
          this.lastStep.set(v.id, { x: v.x, y: v.y, side: 0 });
          continue;
        }
        if (Math.hypot(v.x - ls.x, v.y - ls.y) < 5) continue;
        const c = Math.cos(v.angle);
        const s = Math.sin(v.angle);
        const half = v.kind === 'truck' ? 6 : v.kind === 'bike' ? 0 : 5;
        const back = v.kind === 'truck' ? 13 : 9;
        for (const side of half ? [-1, 1] : [0]) this.track(v.x - c * back - s * half * side, v.y - s * back + c * half * side, v.angle);
        ls.x = v.x;
        ls.y = v.y;
      }
    }
    // marks fill in with fresh snow (~30 s footprints, ~40 s tyre tracks)
    for (const t of this.prints) {
      if (!t.img.visible) continue;
      t.t += dtMs;
      if (t.t > 30000) t.img.setVisible(false);
      else t.img.setAlpha(0.6 * (1 - t.t / 30000));
    }
    for (const t of this.tracks) {
      if (!t.img.visible) continue;
      t.t += dtMs;
      if (t.t > 40000) t.img.setVisible(false);
      else t.img.setAlpha(0.55 * (1 - t.t / 40000));
    }

    // ---- fog ----
    const fogOn = k === 'fog';
    this.fogA += ((fogOn ? 1 : 0) - this.fogA) * Math.min(1, dtMs / 600);
    views.conesOverFog = fogOn;
    if (this.fogA > 0.01 && me) {
      // denser in open streets and parks, thinner between buildings
      this.openT -= dtMs;
      if (this.openT <= 0 && collider) {
        this.openT = 300;
        let free = 0;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          if (!collider.resolveCircle(me.x + Math.cos(a) * 70, me.y + Math.sin(a) * 70, 10).hit) free++;
        }
        this.open += (free / 8 - this.open) * 0.5;
      }
      const sc = (1800 / 512) * (1.1 - 0.2 * this.open);
      this.fog.setVisible(true).setPosition(me.x, me.y).setScale(sc).setAlpha(this.fogA);
      const z = cam.zoom;
      this.fogNoise.setVisible(true).setPosition(cam.width / 2, cam.height / 2);
      if (this.fogNoise.width !== cam.width || this.fogNoise.height !== cam.height) this.fogNoise.setSize(cam.width, cam.height);
      this.fogNoise.setScale(1 / z).setAlpha((0.3 + 0.25 * this.open) * this.fogA);
      this.fogNoise.tilePositionX = cam.scrollX * z * 0.9 - (timeMs / 1000) * w.wx * 22;
      this.fogNoise.tilePositionY = cam.scrollY * z * 0.9 - (timeMs / 1000) * w.wy * 22;
      // lamp halos bloom through the fog
      this.haloT -= dtMs;
      if (this.haloT <= 0) {
        this.haloT = 200;
        let n = 0;
        for (const l of this.lamps) {
          if (n >= this.halos.length) break;
          if (l.x < view.x - 30 || l.x > view.right + 30 || l.y < view.y - 30 || l.y > view.bottom + 30) continue;
          if (city.isLightOut(l.id) || (city.destroyedProp(l.id))) continue;
          const d = Math.hypot(l.x - me.x, l.y - me.y);
          this.halos[n++].setPosition(l.x, l.y - 14).setTint(l.c).setScale(1.3).setAlpha(Math.max(0.12, 0.42 - d / 900) * this.fogA).setVisible(true);
        }
        for (let i = n; i < this.halos.length; i++) this.halos[i].setVisible(false);
      }
    } else {
      this.fog.setVisible(false);
      this.fogNoise.setVisible(false);
      if (this.halos[0].visible) for (const h of this.halos) h.setVisible(false);
    }
    for (const c of this.cones) {
      if (!c.img.visible) continue;
      c.t += dtMs;
      if (c.t > 110) c.img.setVisible(false);
      else c.img.setAlpha(0.55 * (1 - c.t / 110));
    }

    // ---- storm: telegraphs, bolt, flash ----
    for (const wv of this.warns) {
      if (!wv.img.visible) continue;
      wv.t += dtMs;
      if (wv.t > WEATHER.storm.warn * 1000 + 200) {
        wv.img.setVisible(false);
        continue;
      }
      const f = wv.t / (WEATHER.storm.warn * 1000);
      // a crackling glow that tightens and brightens until the bolt lands
      const flick = Math.random() < 0.3 ? 0.4 : 1;
      wv.img.setScale(1.1 - 0.6 * f, (1.1 - 0.6 * f) * 0.6).setAlpha((0.25 + 0.6 * f) * flick);
    }
    if (this.boltT > 0) {
      this.boltT -= dtMs;
      if (this.boltT <= 0) this.bolt.clear();
      // real strokes flicker: bright, a dip, a second return stroke, then fading
      else this.bolt.setAlpha(this.boltT > 300 ? 1 : this.boltT > 230 ? 0.35 : this.boltT > 150 ? 1 : Math.random() < 0.5 ? 0.6 : 0.2);
      if (this.reflash && this.boltT <= 230) {
        this.reflash = 0;
        this.flashA = Math.max(this.flashA, 0.55);
      }
    }
    if (this.flashA > 0.01) {
      this.flashA *= Math.exp(-dtMs / 140);
      this.flash.setVisible(true).setPosition(cam.width / 2, cam.height / 2).setDisplaySize(cam.width / cam.zoom + 8, cam.height / cam.zoom + 8).setAlpha(this.flashA);
    } else if (this.flash.visible) this.flash.setVisible(false);
  }
}
