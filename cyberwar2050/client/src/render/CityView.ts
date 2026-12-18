// The static city: pre-rendered ground, pseudo-3D buildings with damage stages and neon signs,
// props (intact / destroyed), night lighting (lamp pools, sign spill, fire glow) and ground decals.
import Phaser from 'phaser';
import { BUILDING_ID_MIN, PROP_ID_MIN, PROP_SPECS, VAULT_DOOR, buildingStage, vaultWalls, type Building, type CityMap, type Prop } from '../../../shared/map.ts';
import type { Fx } from '../contracts.ts';
import { RUBBLE_RISE, bloomPad, buildingHeight, drawBuilding, drawRubble, drawSign } from '../art/buildings.ts';
import { drawGround } from '../art/ground.ts';
import { LAMP_NEON } from '../art/palettes.ts';
import { hash2 } from '../art/pixel.ts';
import { ATLAS, F } from '../art/textures.ts';
import { DEPTH } from './depth.ts';

interface BuildingView {
  b: Building;
  H: number;
  stage: number;
  img: Phaser.GameObjects.Image;
  bloom: Phaser.GameObjects.Image | null;
  sign: Phaser.GameObjects.Image | null;
  signGlow: Phaser.GameObjects.Image | null;
  spill: Phaser.GameObjects.Image | null;
  fireGlow: Phaser.GameObjects.Image | null;
  flames: Phaser.GameObjects.Image[];
  keys: string[];
  alpha: number;
  flicker: number; // 0 = steady sign, else flicker seed
  interior: Phaser.GameObjects.Image | null; // vault buildings: floor and walls under the roof (baked texture)
}

interface PropView {
  p: Prop;
  img: Phaser.GameObjects.Image;
  lights: Phaser.GameObjects.Image[];
  destroyed: boolean;
  flicker: number;
}

const PROP_BASE: Record<string, number> = {
  lamp: 2,
  vending: 5,
  bin: 3,
  bench: 4,
  tree: 4,
  barrel: 4,
  tank: 9,
  transformer: 6,
  crate: 5,
  hydrant: 2,
  kiosk: 7,
};

export class CityView {
  private scene: Phaser.Scene;
  private fx: Fx | null;
  map: CityMap | null = null;
  private ground: Phaser.GameObjects.Image | null = null;
  private buildings = new Map<number, BuildingView>();
  private props = new Map<number, PropView>();
  private statics: Phaser.GameObjects.GameObject[] = [];
  private texKeys: string[] = [];
  private skids: Phaser.GameObjects.Image[] = [];
  /**
   * Fixed-depth objects (ground lights, skid/scorch decal pools: ~1200) live in their own Layers, so
   * Phaser's per-frame depth sort of the scene (re-run whenever anything moves) skips them.
   */
  private decalLayer: Phaser.GameObjects.Layer | null = null;
  private lightLayer: Phaser.GameObjects.Layer | null = null;
  private skidIdx = 0;
  private scorches: Phaser.GameObjects.Image[] = [];
  private scorchIdx = 0;
  private cullT = 0;
  private gen = 0;
  /** Vault building ids with a player inside (set by GameScene every frame). */
  occupiedVaults = new Set<number>();
  /** Thunderstorm: street lights knocked out by lightning, prop id -> time (ms) they come back. */
  private outUntil = new Map<number, number>();

  /** Lightning: lamps / neon props within r go dark for `ms`. */
  lightsOut(x: number, y: number, r: number, ms: number, nowMs: number) {
    for (const v of this.props.values()) {
      if (!v.lights.length || Math.hypot(v.p.x - x, v.p.y - y) > r) continue;
      if (!this.outUntil.has(v.p.id)) for (const l of v.lights) l.setData('a0', l.alpha).setAlpha(0.03);
      this.outUntil.set(v.p.id, nowMs + ms);
    }
  }

  /** True once a prop is destroyed. */
  destroyedProp(id: number): boolean {
    return this.props.get(id)?.destroyed ?? false;
  }

  /** True while a prop's lights are knocked out. */
  isLightOut(id: number): boolean {
    return this.outUntil.has(id);
  }
  /** Buildings not drawn yet: drawing ~140 building textures at once froze a frame for ~2 s on every
   * map reset, so they are drawn nearest-first within a small time budget per frame. */
  private pending: Building[] = [];
  private pendingDestr: Map<number, number> | null = null;
  private lastFocus: { x: number; y: number } | null = null;

  constructor(scene: Phaser.Scene, fx: Fx | null) {
    this.scene = scene;
    this.fx = fx;
  }

  setFx(fx: Fx) {
    this.fx = fx;
  }

  build(map: CityMap, destr: Map<number, number>) {
    this.clear();
    this.map = map;
    this.gen++;
    const s = this.scene;
    const gkey = `ground_${this.gen}`;
    s.textures.addCanvas(gkey, drawGround(map));
    this.texKeys.push(gkey);
    this.ground = s.add.image(0, 0, gkey).setOrigin(0, 0).setDepth(DEPTH.ground);
    this.decalLayer = s.add.layer().setDepth(DEPTH.decal + 1);
    this.lightLayer = s.add.layer().setDepth(DEPTH.groundLight);

    const f = this.lastFocus ?? { x: map.width / 2, y: map.height / 2 };
    const dist = (b: Building) => Math.hypot(b.x + b.w / 2 - f.x, b.y + b.h / 2 - f.y);
    this.pending = [...map.buildings].sort((a, b) => dist(b) - dist(a)); // nearest last (popped first)
    this.pendingDestr = destr;
    this.drainPending(30);
    for (const p of map.props) {
      const hp = destr.get(p.id) ?? PROP_SPECS[p.kind].maxHp;
      this.makeProp(p, hp <= 0);
    }
    // decal pools (ring buffers, capped)
    for (let i = 0; i < 600; i++) {
      const im = s.add.image(-100, -100, ATLAS, 'px').setDepth(DEPTH.decal + 1).setVisible(false).setTint(0x050508);
      this.decalLayer.add(im);
      this.skids.push(im);
    }
    for (let i = 0; i < 40; i++) {
      const im = s.add.image(-100, -100, 'scorch').setDepth(DEPTH.decal).setVisible(false);
      this.decalLayer.add(im);
      this.scorches.push(im);
    }
    this.cullT = 0;
  }

  /** Draw pending buildings until `budgetMs` is used up. */
  private drainPending(budgetMs: number) {
    if (!this.pending.length || !this.pendingDestr) return;
    const t0 = performance.now();
    while (this.pending.length && performance.now() - t0 < budgetMs) {
      const b = this.pending.pop()!;
      const hp = this.pendingDestr.get(b.id) ?? b.maxHp;
      this.makeBuilding(b, buildingStage(hp, b.maxHp));
    }
  }

  /** True while some buildings are still being drawn after a (re)build. */
  get building(): boolean {
    return this.pending.length > 0;
  }

  clear() {
    this.stageQ.clear();
    this.outUntil.clear();
    this.pending = [];
    this.pendingDestr = null;
    for (const v of this.buildings.values()) this.destroyBuildingObjs(v);
    for (const v of this.props.values()) {
      v.img.destroy();
      v.lights.forEach((l) => l.destroy());
    }
    for (const v of this.buildings.values()) for (const k of v.keys) this.removeTex(k);
    this.buildings.clear();
    this.props.clear();
    this.statics.forEach((o) => o.destroy());
    this.statics = [];
    this.skids.forEach((o) => o.destroy());
    this.skids = [];
    this.scorches.forEach((o) => o.destroy());
    this.scorches = [];
    this.decalLayer?.destroy();
    this.decalLayer = null;
    this.lightLayer?.destroy();
    this.lightLayer = null;
    this.ground?.destroy();
    this.ground = null;
    for (const k of this.texKeys) this.removeTex(k);
    this.texKeys = [];
  }

  private removeTex(k: string) {
    if (this.scene.textures.exists(k)) this.scene.textures.remove(k);
  }

  private destroyBuildingObjs(v: BuildingView) {
    if (v.interior) {
      const k = v.interior.texture.key;
      v.interior.destroy();
      if (this.scene.textures.exists(k)) this.scene.textures.remove(k);
    }
    v.img.destroy();
    v.bloom?.destroy();
    v.sign?.destroy();
    v.signGlow?.destroy();
    v.spill?.destroy();
    v.fireGlow?.destroy();
    v.flames.forEach((f) => f.destroy());
  }

  // ------------------------------------------------------------ buildings

  private makeBuilding(b: Building, stage: number) {
    const s = this.scene;
    const H = buildingHeight(b);
    const depth = b.y + b.h;
    const v: BuildingView = {
      interior: b.vault ? this.drawVaultInterior(b) : null,
      b,
      H,
      stage: -1,
      img: s.add.image(b.x, b.y - H, '__DEFAULT').setOrigin(0, 0).setDepth(depth),
      bloom: null,
      sign: null,
      signGlow: null,
      spill: null,
      fireGlow: null,
      flames: [],
      keys: [],
      alpha: 1,
      flicker: hash2(b.id, 3, 9) < 0.25 ? 1 + hash2(b.id, 4, 9) * 10 : 0,
    };
    const sign = drawSign(b);
    if (sign) {
      const sk = `sign_${this.gen}_${b.id}`;
      const gk = `signg_${this.gen}_${b.id}`;
      s.textures.addCanvas(sk, sign.board);
      s.textures.addCanvas(gk, sign.glow);
      v.keys.push(sk, gk);
      v.sign = s.add.image(sign.x, sign.y, sk).setOrigin(0, 0).setDepth(depth + 0.3);
      v.signGlow = s.add
        .image(sign.x - sign.glowPad, sign.y - sign.glowPad, gk)
        .setOrigin(0, 0)
        .setDepth(depth + 0.31)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setAlpha(0.9);
      v.spill = s.add
        .image(sign.spillX, sign.spillY, 'light')
        .setDepth(DEPTH.groundLight)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTint(b.sign!.color)
        .setScale(0.9, 0.55)
        .setAlpha(0.32);
      this.lightLayer?.add(v.spill);
    }
    v.fireGlow = s.add
      .image(b.x + b.w / 2, b.y + b.h, 'light')
      .setDepth(DEPTH.groundLight + 1)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setTint(0xff6a1a)
      .setScale((b.w + 60) / 128, 0.9)
      .setVisible(false);
    this.buildings.set(b.id, v);
    this.setStage(v, stage);
  }

  private setStage(v: BuildingView, stage: number) {
    if (stage === v.stage) return;
    const s = this.scene;
    const b = v.b;
    const old = v.keys.filter((k) => k.startsWith('bld'));
    v.keys = v.keys.filter((k) => !k.startsWith('bld'));
    v.bloom?.destroy();
    v.bloom = null;
    v.flames.forEach((f) => f.destroy());
    v.flames = [];
    if (stage >= 3) {
      v.interior?.setVisible(false); // walls are gone; the chest (VaultViews) stays in the rubble
      const k = `bld_${this.gen}_${b.id}_r`;
      s.textures.addCanvas(k, drawRubble(b));
      v.keys.push(k);
      v.img.setTexture(k).setPosition(b.x, b.y - RUBBLE_RISE).setDepth(b.y + 4);
      v.sign?.setVisible(false);
      v.signGlow?.setVisible(false);
      v.spill?.setVisible(false);
      v.fireGlow?.setVisible(false);
      this.fx?.setBurning(`b${b.id}`, 0, 0, 0);
    } else {
      const art = drawBuilding(b, stage, this.map?.seed ?? 0);
      const k = `bld_${this.gen}_${b.id}_${stage}`;
      s.textures.addCanvas(k, art.canvas);
      v.keys.push(k);
      v.img.setTexture(k).setPosition(b.x, b.y - v.H).setDepth(b.y + b.h);
      if (art.bloom) {
        const kb = `bld_${this.gen}_${b.id}_${stage}_b`;
        s.textures.addCanvas(kb, art.bloom);
        v.keys.push(kb);
        const pad = bloomPad(art.bloom);
        v.bloom = s.add
          .image(b.x - pad, b.y - v.H - pad, kb)
          .setOrigin(0, 0)
          .setDepth(b.y + b.h + 0.1)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setAlpha(stage >= 2 ? 0.95 : 0.7);
      }
      if (stage === 2) {
        for (const [fx, fy] of art.fires) {
          const fl = s.add
            .image(b.x + fx, b.y - v.H + fy, ATLAS, 'flame0')
            .setOrigin(0.5, 1)
            .setDepth(b.y + b.h + 0.2)
            .setBlendMode(Phaser.BlendModes.ADD);
          fl.setData('ph', Math.random() * 10);
          v.flames.push(fl);
        }
        v.fireGlow?.setVisible(true);
        const area = (b.w * b.h) / (16 * 16);
        const intensity = Math.min(1, 0.45 + area / 120);
        this.fx?.setBurning(`b${b.id}`, b.x + b.w / 2, b.y + b.h / 2 - v.H * 0.6, intensity);
      } else {
        v.fireGlow?.setVisible(false);
      }
    }
    for (const k of old) this.removeTex(k);
    v.stage = stage;
  }

  // ------------------------------------------------------------ props

  private makeProp(p: Prop, destroyed: boolean) {
    const s = this.scene;
    const base = PROP_BASE[p.kind] ?? 3;
    const img = s.add
      .image(p.x, p.y + base, ATLAS, F.prop(p.kind, p.variant, destroyed))
      .setOrigin(0.5, 1)
      .setDepth(p.y + base);
    const lights: Phaser.GameObjects.Image[] = [];
    const add = (x: number, y: number, key: string, tint: number, sx: number, sy: number, a: number, depth: number) => {
      const l = s.add.image(x, y, key).setBlendMode(Phaser.BlendModes.ADD).setTint(tint).setScale(sx, sy).setAlpha(a).setDepth(depth);
      if (depth === DEPTH.groundLight) this.lightLayer?.add(l);
      lights.push(l);
      return l;
    };
    if (p.kind === 'lamp') {
      const c = LAMP_NEON[p.variant % 4];
      add(p.x, p.y + 2, 'light', c, 0.95, 0.72, 0.42, DEPTH.groundLight);
      add(p.x, p.y + base - 23, 'glow', c, 0.75, 0.45, 0.85, p.y + base + 0.2);
    } else if (p.kind === 'vending') {
      const c = [0xff3c6a, 0x2ad4ff, 0x7dff6a, 0xffb347][p.variant % 4];
      add(p.x, p.y + 8, 'light', c, 0.36, 0.22, 0.45, DEPTH.groundLight);
    } else if (p.kind === 'kiosk') {
      add(p.x, p.y + 10, 'light', 0xffc76a, 0.6, 0.34, 0.4, DEPTH.groundLight);
    } else if (p.kind === 'transformer') {
      add(p.x, p.y - 4, 'glow', 0x7dff6a, 0.3, 0.3, 0.35, p.y + base + 0.2);
    }
    const v: PropView = { p, img, lights, destroyed, flicker: p.kind === 'lamp' && hash2(p.id, 1, 2) < 0.12 ? 1 : 0 };
    if (destroyed) lights.forEach((l) => l.setVisible(false));
    this.props.set(p.id, v);
  }

  /**
   * Floor, walls (neon edged) and the door of a vault building, drawn at ground level under the roof.
   * Baked once into a texture: a live Graphics is re-triangulated by Phaser every frame (~2400
   * commands for five vaults, the largest source of per-frame garbage in the stutter investigation).
   */
  private drawVaultInterior(b: Building): Phaser.GameObjects.Image {
    const g = this.scene.make.graphics({}, false);
    g.translateCanvas(-b.x, -b.y); // drawn in world coordinates below, baked at the texture origin
    g.fillStyle(0x15121f, 1);
    g.fillRect(b.x, b.y, b.w, b.h);
    g.fillStyle(0x1d1930, 1);
    for (let y = b.y; y < b.y + b.h; y += 16) for (let x = b.x + ((y / 16) % 2) * 16; x < b.x + b.w; x += 32) g.fillRect(x, y, 16, 16);
    for (const r of vaultWalls(b)) {
      g.fillStyle(0x2c2640, 1);
      g.fillRect(r.x, r.y, r.w, r.h);
      g.lineStyle(1, 0xffd23f, 0.55);
      g.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
    }
    // door light
    g.fillStyle(0xffd23f, 0.35);
    g.fillRect(b.x + (b.w - VAULT_DOOR) / 2, b.y + b.h - 3, VAULT_DOOR, 3);
    const key = `vint_${this.gen}_${b.id}`;
    if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    g.generateTexture(key, b.w, b.h);
    g.destroy();
    return this.scene.add.image(b.x, b.y, key).setOrigin(0, 0).setDepth(DEPTH.decal + 3);
  }

  /** A destructible's hp changed. */
  applyDestr(id: number, hp: number) {
    if (!this.map) return;
    if (id >= PROP_ID_MIN) {
      const v = this.props.get(id);
      if (!v) return;
      const destroyed = hp <= 0;
      if (destroyed !== v.destroyed) {
        v.destroyed = destroyed;
        v.img.setFrame(F.prop(v.p.kind, v.p.variant, destroyed));
        v.lights.forEach((l) => l.setVisible(!destroyed));
      }
    } else if (id >= BUILDING_ID_MIN) {
      const v = this.buildings.get(id);
      if (!v) return;
      // redrawn in update(), at most one per frame: an explosion that cracks several buildings at once
      // used to redraw and upload them all in the same frame (a whole-screen hitch)
      this.stageQ.set(id, buildingStage(hp, v.b.maxHp));
    }
  }

  private stageQ = new Map<number, number>();

  private drainStages() {
    for (const [id, stage] of this.stageQ) {
      this.stageQ.delete(id);
      const v = this.buildings.get(id);
      if (v && v.stage !== stage) {
        this.setStage(v, stage);
        return;
      }
    }
  }

  // ------------------------------------------------------------ decals

  addSkid(x: number, y: number, angle: number, alpha = 0.55) {
    if (!this.skids.length) return;
    const im = this.skids[this.skidIdx];
    this.skidIdx = (this.skidIdx + 1) % this.skids.length;
    im.setPosition(x, y).setRotation(angle).setVisible(true).setAlpha(alpha).setScale(1, 0.75);
  }

  addScorch(x: number, y: number, r: number) {
    if (!this.scorches.length) return;
    const im = this.scorches[this.scorchIdx];
    this.scorchIdx = (this.scorchIdx + 1) % this.scorches.length;
    const sc = Math.max(0.5, (r * 1.3) / 48);
    im.setPosition(x, y).setScale(sc).setRotation(Math.random() * 6.28).setVisible(true).setAlpha(0.85);
  }

  // ------------------------------------------------------------ per frame

  /** Viewport culling, sign flicker, fire glow and see-through roofs when the focus is behind them. */
  update(timeMs: number, dtMs: number, cam: Phaser.Cameras.Scene2D.Camera, focus: { x: number; y: number } | null) {
    if (focus) this.lastFocus = focus;
    this.drainPending(6);
    this.drainStages();
    const view = cam.worldView;
    const mx = 140;
    const x0 = view.x - mx;
    const y0 = view.y - mx;
    const x1 = view.right + mx;
    const y1 = view.bottom + mx * 1.6;
    this.cullT -= dtMs;
    const doCull = this.cullT <= 0;
    if (doCull) this.cullT = 100;
    const t = timeMs / 1000;

    for (const v of this.buildings.values()) {
      const b = v.b;
      const vis = b.x + b.w > x0 && b.x < x1 && b.y + b.h > y0 && b.y - v.H < y1;
      if (doCull) {
        v.img.setVisible(vis);
        v.bloom?.setVisible(vis);
        if (v.interior && v.stage < 3) v.interior.setVisible(vis);
        for (const fl of v.flames) fl.setVisible(vis);
        if (v.stage < 3) {
          v.sign?.setVisible(vis);
          v.signGlow?.setVisible(vis);
          v.spill?.setVisible(vis);
        }
      }
      if (!vis) continue;
      // see-through when the focus stands behind the building
      let target = 1;
      if (b.vault && v.stage < 3) {
        // vaults: the roof fades for whoever is inside, and is half see-through for everyone while
        // anybody is inside, so a fight in there reads fairly from outside
        const inside = focus && focus.x > b.x && focus.x < b.x + b.w && focus.y > b.y && focus.y < b.y + b.h;
        target = inside ? 0.1 : this.occupiedVaults.has(b.id) ? 0.45 : 1;
      } else if (focus && v.stage < 3) {
        const behind = focus.x > b.x - 2 && focus.x < b.x + b.w + 2 && focus.y < b.y + b.h - 2 && focus.y > b.y - v.H - 6;
        if (behind) target = 0.38;
      }
      v.alpha += (target - v.alpha) * Math.min(1, dtMs / 90);
      v.img.setAlpha(v.alpha);
      if (v.bloom) v.bloom.setAlpha((v.stage >= 2 ? 0.95 : 0.7) * v.alpha);
      if (v.signGlow && v.stage < 3) {
        let a = 0.9;
        if (v.flicker || v.stage === 2) {
          const f = Math.sin(t * (7 + v.flicker)) + Math.sin(t * 23.1 + v.flicker * 3);
          if (f > 1.55 || (v.stage === 2 && f > 0.6)) a = 0.15;
        }
        v.signGlow.setAlpha(a * v.alpha);
        v.sign?.setAlpha(Math.max(0.55, a) * v.alpha);
        v.spill?.setAlpha(0.32 * a);
      }
      if (v.stage === 2 && v.fireGlow) {
        const f = 0.55 + 0.25 * Math.sin(t * 11 + b.id) + 0.15 * Math.sin(t * 27 + b.id * 2);
        v.fireGlow.setAlpha(f);
        for (const fl of v.flames) {
          const ph = fl.getData('ph') as number;
          fl.setFrame(`flame${Math.floor(t * 10 + ph) % 3}`);
          fl.setScale(0.9 + 0.25 * Math.sin(t * 9 + ph), 1 + 0.3 * Math.sin(t * 7 + ph * 2));
          fl.setAlpha(v.alpha);
        }
      }
    }

    for (const [id, until] of this.outUntil) {
      if (timeMs < until) continue;
      this.outUntil.delete(id);
      const v = this.props.get(id);
      if (v) for (const l of v.lights) l.setAlpha((l.getData('a0') as number | undefined) ?? 0.5);
    }
    for (const v of this.props.values()) {
      const p = v.p;
      const vis = p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1;
      if (doCull) {
        v.img.setVisible(vis);
        if (!v.destroyed) v.lights.forEach((l) => l.setVisible(vis));
      }
      if (vis && v.flicker && !v.destroyed && !this.outUntil.has(p.id)) {
        const on = Math.sin(t * 13 + p.id) + Math.sin(t * 3.7 + p.id * 2) > -1.2;
        v.lights.forEach((l, i) => l.setAlpha(on ? (i === 0 ? 0.42 : 0.85) : 0.05));
      }
    }
  }
}
