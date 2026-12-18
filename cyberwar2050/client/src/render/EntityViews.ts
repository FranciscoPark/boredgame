// Sprites for everything that moves: players, vehicles, robots, projectiles. Created and destroyed
// by id from each RenderState; animation is derived from motion; events trigger flashes and poses.
import Phaser from 'phaser';
import { DOWNED_BLEED_TIME, NPC, PLAYER_COLORS, PLAYER_MAX_HP, VEHICLES } from '../../../shared/constants.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { NpcState, PlayerState, ProjectileState, VehicleState } from '../../../shared/types.ts';
import type { RenderState } from '../contracts.ts';
import { PAINTS } from '../art/palettes.ts';
import { ATLAS, F, MERC_PIVOT_X } from '../art/textures.ts';
import type { CityView } from './CityView.ts';
import { AIR_BIAS, DEPTH } from './depth.ts';
import { TAG_FONT } from './fonts.ts';
import { CARGO_LIFT, FLY_DEPTH } from './HeliViews.ts';

type Img = Phaser.GameObjects.Image;

interface PlayerView {
  body: Img;
  shadow: Img;
  ring: Img;
  shield: Img;
  mark: Img;
  name: Phaser.GameObjects.Text;
  lx: number;
  ly: number;
  dist: number;
  swingT: number;
  ghostT: number;
  life: string;
  seen: number;
  chicken?: Img; // forfeit costume (last place of the previous match), created on demand
  chickenOn?: boolean;
}

interface VehicleView {
  body: Img;
  shadow: Img;
  glow: Img;
  cone: Img;
  tails: [Img, Img];
  lx: number;
  ly: number;
  lastSpeed: number;
  brake: number;
  skidAcc: number;
  burnKey: string;
  burnLevel: number;
  bx: number;
  by: number;
  seen: number;
}

interface NpcView {
  body: Img;
  shadow: Img;
  eye: Img | null;
  lx: number;
  ly: number;
  dist: number;
  swingT: number;
  seen: number;
  deadT: number;
}

interface ProjView {
  body: Img;
  glow: Img;
  shadow: Img | null;
  seen: number;
}

interface Transient {
  obj: Img;
  life: number;
  max: number;
  fade: boolean;
  vy?: number;
}

const SWING_MS = 260;

function hpColor(f: number): number {
  return f > 0.6 ? 0x7dff6a : f > 0.3 ? 0xffd23f : 0xff3a4a;
}

export class EntityViews {
  private scene: Phaser.Scene;
  private city: CityView;
  myId = '';
  private players = new Map<string, PlayerView>();
  private vehicles = new Map<number, VehicleView>();
  private rsVehicles: RenderState['vehicles'] = [];
  private vehicleAt(id: number) {
    return this.rsVehicles.find((q) => q.id === id);
  }
  private npcs = new Map<number, NpcView>();
  private projs = new Map<number, ProjView>();
  private flashes = new Map<string, number>();
  /** Fog: headlight cones are drawn above the fog so they cut visible beams through it. */
  conesOverFog = false;
  private overlay: Phaser.GameObjects.Graphics;
  private beams: Phaser.GameObjects.Graphics;
  private ghosts: Img[] = [];
  private ghostIdx = 0;
  private transients: Transient[] = [];
  private frameNo = 0;
  /** a chicken-costumed player appeared or respawned (cluck) */
  onCluck: (x: number, y: number) => void = () => {};
  /** called whenever a vehicle starts/stops burning or moves while burning */
  setBurning: (key: string, x: number, y: number, intensity: number) => void = () => {};

  constructor(scene: Phaser.Scene, city: CityView) {
    this.scene = scene;
    this.city = city;
    this.overlay = scene.add.graphics().setDepth(DEPTH.overlay);
    this.beams = scene.add.graphics().setDepth(DEPTH.overlay - 1).setBlendMode(Phaser.BlendModes.ADD);
    for (let i = 0; i < 28; i++)
      this.ghosts.push(scene.add.image(0, 0, ATLAS, F.merc(0, 'blaster', 0)).setVisible(false).setBlendMode(Phaser.BlendModes.ADD));
  }

  clear() {
    for (const v of this.players.values()) this.killPlayer(v);
    for (const [id, v] of this.vehicles) this.killVehicle(id, v);
    for (const v of this.npcs.values()) this.killNpc(v);
    for (const v of this.projs.values()) this.killProj(v);
    this.players.clear();
    this.vehicles.clear();
    this.npcs.clear();
    this.projs.clear();
    this.flashes.clear();
    for (const t of this.transients) t.obj.destroy();
    this.transients = [];
    this.ghosts.forEach((g) => g.setVisible(false));
  }

  // ---------------------------------------------------------------- events

  onEvent(ev: GameEvent) {
    switch (ev.t) {
      case 'hit':
        if (ev.kind === 'player') this.flashes.set(`p:${ev.target}`, 90);
        else if (ev.kind === 'npc' || ev.kind === 'vehicle') this.flashes.set(`e:${ev.target}`, 90);
        break;
      case 'swing':
        if (typeof ev.by === 'string') {
          const v = this.players.get(ev.by);
          if (v && !(ev.by === this.myId && v.swingT > 0)) v.swingT = SWING_MS;
        } else {
          const n = this.npcs.get(ev.by);
          if (n) n.swingT = SWING_MS;
        }
        break;
      case 'npcKill': {
        const key = ev.kind === 'civ' ? 'scrap_civ' : ev.kind === 'drone' ? 'scrap_drone' : 'scrap_enforcer';
        const im = this.scene.add.image(ev.x, ev.y, ATLAS, key).setDepth(ev.y - 6).setRotation(Math.random() * 6.28);
        this.transients.push({ obj: im, life: 9000, max: 9000, fade: true });
        break;
      }
      case 'respawn': {
        const p = this.players.get(ev.id);
        const col = p ? PLAYER_COLORS[(p.body.getData('c') as number) ?? 0] : 0x52f5ff;
        const pillar = this.scene.add
          .image(ev.x, ev.y - 30, 'glow')
          .setBlendMode(Phaser.BlendModes.ADD)
          .setTint(col)
          .setScale(0.5, 4)
          .setDepth(ev.y + 1);
        this.transients.push({ obj: pillar, life: 600, max: 600, fade: true });
        break;
      }
    }
  }

  /** Instant local swing pose (prediction) for the local player. */
  localSwing() {
    const v = this.players.get(this.myId);
    if (v) v.swingT = SWING_MS;
  }

  // ---------------------------------------------------------------- per frame

  sync(rs: RenderState, dtMs: number, timeMs: number) {
    this.rsVehicles = rs.vehicles;
    this.frameNo++;
    const seen = this.frameNo;
    const dt = Math.min(0.1, dtMs / 1000);
    for (const [k, t] of this.flashes) {
      const nt = t - dtMs;
      if (nt <= 0) this.flashes.delete(k);
      else this.flashes.set(k, nt);
    }
    this.overlay.clear();
    this.beams.clear();

    for (const p of rs.players) this.syncPlayer(p, dt, dtMs, timeMs, seen);
    for (const p of rs.players) this.syncChicken(p, timeMs);
    for (const [id, v] of this.players)
      if (v.seen !== seen) {
        this.killPlayer(v);
        this.players.delete(id);
      }
    // heal beams after all players are positioned
    for (const p of rs.players) {
      if (!p.healing || p.life !== 'alive' || p.vehicle) continue;
      const t = rs.players.find((q) => q.id === p.healing);
      if (t) this.drawBeam(p, t, timeMs);
    }

    for (const v of rs.vehicles) this.syncVehicle(v, dt, timeMs, seen);
    for (const [id, v] of this.vehicles)
      if (v.seen !== seen) {
        this.killVehicle(id, v);
        this.vehicles.delete(id);
      }

    for (const n of rs.npcs) this.syncNpc(n, dt, dtMs, timeMs, seen);
    for (const [id, v] of this.npcs)
      if (v.seen !== seen) {
        this.killNpc(v);
        this.npcs.delete(id);
      }

    for (const pr of rs.projectiles) this.syncProj(pr, timeMs, seen);
    for (const [id, v] of this.projs)
      if (v.seen !== seen) {
        this.killProj(v);
        this.projs.delete(id);
      }

    // ghosts + transients
    for (const g of this.ghosts) {
      if (!g.visible) continue;
      g.alpha -= dtMs / 220;
      if (g.alpha <= 0) g.setVisible(false);
    }
    this.transients = this.transients.filter((t) => {
      t.life -= dtMs;
      if (t.life <= 0) {
        t.obj.destroy();
        return false;
      }
      if (t.fade) t.obj.setAlpha(Math.min(1, (t.life / t.max) * 2));
      if (t.vy) {
        // drifting smoke puff: rise and swell
        t.obj.y += t.vy * dtMs;
        t.obj.setScale(t.obj.scaleX + dtMs * 0.0005);
      }
      return true;
    });
  }

  // ---------------------------------------------------------------- players

  private syncPlayer(p: PlayerState, dt: number, dtMs: number, timeMs: number, seen: number) {
    let v = this.players.get(p.id);
    const ci = p.color % PLAYER_COLORS.length;
    const col = PLAYER_COLORS[ci];
    if (!v) {
      const s = this.scene;
      const isMe = p.id === this.myId;
      v = {
        body: s.add.image(p.x, p.y, ATLAS, F.merc(ci, 'blaster', 0)).setOrigin(MERC_PIVOT_X, 0.5),
        shadow: s.add.image(p.x, p.y + 3, ATLAS, 'shadow').setDepth(DEPTH.shadow).setScale(0.85, 0.8),
        ring: s.add
          .image(p.x, p.y, 'softglow')
          .setDepth(DEPTH.groundLight + 4)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setTint(col)
          .setScale(0.55, 0.42)
          .setAlpha(isMe ? 0.75 : 0.55),
        shield: s.add.image(p.x, p.y, 'shield').setBlendMode(Phaser.BlendModes.ADD).setTint(col).setVisible(false),
        mark: s.add.image(p.x, p.y, ATLAS, 'downmark').setDepth(DEPTH.overlay).setVisible(false),
        name: s.add
          .text(p.x, p.y - 14, p.name, {
            fontFamily: TAG_FONT,
            fontSize: '10px',
            color: '#' + col.toString(16).padStart(6, '0'),
            stroke: '#0a0912',
            strokeThickness: 3,
          })
          .setOrigin(0.5, 1)
          .setDepth(DEPTH.overlay)
          .setVisible(!isMe),
        lx: p.x,
        ly: p.y,
        dist: 0,
        swingT: 0,
        ghostT: 0,
        life: p.life,
        seen,
      };
      v.body.setData('c', ci);
      this.players.set(p.id, v);
    }
    v.seen = seen;
    const moved = Math.hypot(p.x - v.lx, p.y - v.ly);
    v.lx = p.x;
    v.ly = p.y;
    v.dist += moved < 40 ? moved : 0;
    v.swingT = Math.max(0, v.swingT - dtMs);
    // the driver is hidden inside; a passenger shows as a gunner standing up out of the car
    const gunner = p.vehicle !== 0 && p.seat > 0 && p.life === 'alive';
    const hidden = (p.vehicle !== 0 && !gunner) || !!p.heli; // a helicopter pilot is inside it
    v.body.setVisible(!hidden);
    v.shadow.setVisible(!hidden && p.life !== 'dead');
    v.ring.setVisible(!hidden && p.life !== 'dead').setPosition(p.x, p.y + 2);
    v.name.setVisible(!hidden && p.id !== this.myId && p.life !== 'dead');
    if (v.name.text !== p.name) v.name.setText(p.name);
    v.mark.setVisible(false);
    v.shield.setVisible(false);
    if (hidden) return;
    if (gunner) {
      const car = this.vehicleAt(p.vehicle);
      const ca = car ? car.angle : 0;
      const gx = p.x - Math.cos(ca) * 4;
      const gy = p.y - Math.sin(ca) * 4;
      v.body.setPosition(gx, gy - 3).setRotation(p.aim).setDepth(p.y + 40).setScale(0.9);
      v.shadow.setVisible(false);
      v.ring.setVisible(false);
      v.name.setPosition(Math.round(gx), Math.round(gy - 16)).setVisible(p.id !== this.myId);
      return;
    }
    v.body.setScale(1);

    const speed = moved / Math.max(0.001, dt);
    const flash = this.flashes.has(`p:${p.id}`);
    // blasted by an explosion: lift along an arc and tumble while airborne (shadow stays on the ground)
    const air = p.air ?? 0;
    const lift = air > 0 ? Math.sin(Math.min(1, air / 0.75) * Math.PI) * 16 : 0;
    // hanging from a helicopter claw / falling from it: up in the air, above the roofs, legs kicking
    const cl = (p.lift ?? 0) * CARGO_LIFT;
    v.body.setPosition(p.x, p.y - lift - cl).setDepth(cl > 0 ? FLY_DEPTH : p.y).setRotation(cl > 0 ? Math.sin(timeMs / 90) * 0.5 + Math.PI / 2 : air > 0 ? p.aim + timeMs / 55 : p.aim);
    v.shadow.setPosition(p.x + 1, p.y + 3).setScale(air > 0 ? 1 - lift / 40 : 1);
    v.name.setPosition(Math.round(p.x), Math.round(p.y - 12));
    let alpha = 1;
    if (p.life === 'alive') {
      if (v.swingT > 0) v.body.setFrame(F.swing(ci, v.swingT > SWING_MS * 0.62 ? 0 : 1));
      else {
        const walking = speed > 8;
        const f = walking ? 1 + (Math.floor(v.dist / (p.sprinting ? 7 : 5.5)) % 4) : 0;
        const fr = F.merc(ci, p.weapon, f);
        // never pick a frame that does not exist: Phaser would draw nothing (an invisible player)
        v.body.setFrame(this.scene.textures.get(ATLAS).has(fr) ? fr : F.merc(ci, 'blaster', f));
      }
      if (p.protectT > 0) {
        v.shield
          .setVisible(true)
          .setPosition(p.x, p.y)
          .setDepth(p.y + 0.5)
          .setAlpha(0.45 + 0.25 * Math.sin(timeMs / 90))
          .setScale(0.72 + 0.04 * Math.sin(timeMs / 140));
        alpha = 0.7 + 0.3 * Math.sin(timeMs / 45);
      }
      if (p.dodgeT > 0) {
        v.ghostT -= dtMs;
        if (v.ghostT <= 0) {
          v.ghostT = 28;
          const g = this.ghosts[this.ghostIdx];
          this.ghostIdx = (this.ghostIdx + 1) % this.ghosts.length;
          g.setTexture(ATLAS, v.body.frame.name)
            .setOrigin(MERC_PIVOT_X, 0.5)
            .setPosition(p.x, p.y)
            .setRotation(p.aim)
            .setDepth(p.y - 0.5)
            .setTintFill(col)
            .setAlpha(0.6)
            .setVisible(true);
        }
      }
      // hp bar over others when hurt
      if (p.id !== this.myId && p.hp < PLAYER_MAX_HP) this.bar(p.x, p.y - 12, 16, p.hp / PLAYER_MAX_HP, hpColor(p.hp / PLAYER_MAX_HP));
      if (p.id !== this.myId && p.hp < PLAYER_MAX_HP) v.name.setPosition(Math.round(p.x), Math.round(p.y - 15));
    } else if (p.life === 'downed') {
      v.body.setFrame(F.down(ci, Math.floor(v.dist / 4) % 2));
      v.body.setDepth(p.y - 2);
      const bob = Math.round(Math.sin(timeMs / 160) * 1.5);
      v.mark.setVisible(true).setPosition(Math.round(p.x), Math.round(p.y - 17 + bob));
      v.name.setPosition(Math.round(p.x), Math.round(p.y - 23));
      const g = this.overlay;
      // bleed-out timer (thin red) and revive progress (thick green)
      g.lineStyle(1, 0xff2a4a, 0.8);
      g.beginPath();
      g.arc(p.x, p.y, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, p.downT / DOWNED_BLEED_TIME), false);
      g.strokePath();
      if (p.reviveT > 0) {
        g.lineStyle(3, 0x0a0912, 0.8);
        g.beginPath();
        g.arc(p.x, p.y, 14, 0, Math.PI * 2);
        g.strokePath();
        g.lineStyle(2, 0x7dff6a, 1);
        g.beginPath();
        g.arc(p.x, p.y, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.reviveT, false);
        g.strokePath();
      }
    } else {
      v.body.setFrame(F.dead(ci));
      v.body.setDepth(p.y - 6);
      alpha = 0.85;
    }
    v.body.setAlpha(alpha);
    if (flash) v.body.setTintFill(0xffffff);
    else v.body.clearTint();
    v.life = p.life;
  }

  /**
   * Chicken costume (no gameplay effect): a fat white hen with a red comb sits over the player sprite,
   * upright and facing the aim side; it clucks when the player appears with it or respawns.
   */
  private syncChicken(p: PlayerState, timeMs: number) {
    const v = this.players.get(p.id);
    if (!v) return;
    const on = !!p.chicken && p.life !== 'dead' && v.body.visible;
    if (on && !v.chicken) {
      ensureChickenTexture(this.scene);
      v.chicken = this.scene.add.image(p.x, p.y, 'cw_chicken').setOrigin(0.5, 0.72);
    }
    if (v.chicken) {
      v.chicken.setVisible(on);
      if (on) {
        const bob = Math.abs(Math.sin(v.dist / 3)) * 1.5;
        v.chicken
          .setPosition(Math.round(v.body.x), Math.round(v.body.y - bob))
          .setDepth(v.body.depth + 0.5)
          .setFlipX(Math.cos(p.aim) < 0)
          .setAlpha(v.body.alpha);
      }
    }
    if (on && !v.chickenOn) this.onCluck(p.x, p.y);
    v.chickenOn = on;
  }

  private killPlayer(v: PlayerView) {
    v.chicken?.destroy();
    v.body.destroy();
    v.shadow.destroy();
    v.ring.destroy();
    v.shield.destroy();
    v.mark.destroy();
    v.name.destroy();
  }

  private drawBeam(a: PlayerState, b: PlayerState, timeMs: number) {
    const sx = a.x + Math.cos(a.aim) * 11;
    const sy = a.y + Math.sin(a.aim) * 11;
    const dx = b.x - sx;
    const dy = b.y - sy;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const g = this.beams;
    for (let pass = 0; pass < 2; pass++) {
      g.lineStyle(pass === 0 ? 3 : 1, pass === 0 ? 0x2fb86a : 0xc8ffd8, pass === 0 ? 0.45 : 0.95);
      g.beginPath();
      g.moveTo(sx, sy);
      const segs = Math.max(4, Math.floor(len / 8));
      for (let i = 1; i < segs; i++) {
        const t = i / segs;
        const w = Math.sin(t * 9 - timeMs / 60 + pass) * 2.2 * Math.sin(t * Math.PI);
        g.lineTo(sx + dx * t + nx * w, sy + dy * t + ny * w);
      }
      g.lineTo(b.x, b.y);
      g.strokePath();
    }
    // pulses travelling along the beam
    for (let k = 0; k < 3; k++) {
      const t = ((timeMs / 400 + k / 3) % 1 + 1) % 1;
      g.fillStyle(0xeaffea, 0.9);
      g.fillRect(Math.round(sx + dx * t) - 1, Math.round(sy + dy * t) - 1, 2, 2);
    }
    g.lineStyle(1, 0x7dff6a, 0.7);
    g.strokeCircle(b.x, b.y, 8 + Math.sin(timeMs / 80) * 1.5);
  }

  private bar(x: number, y: number, w: number, f: number, col: number) {
    const g = this.overlay;
    const x0 = Math.round(x - w / 2);
    const y0 = Math.round(y);
    g.fillStyle(0x0a0912, 0.85);
    g.fillRect(x0 - 1, y0 - 1, w + 2, 4);
    g.fillStyle(0x2a2436, 1);
    g.fillRect(x0, y0, w, 2);
    g.fillStyle(col, 1);
    g.fillRect(x0, y0, Math.max(1, Math.round(w * Math.max(0, Math.min(1, f)))), 2);
  }

  // ---------------------------------------------------------------- vehicles

  private syncVehicle(v: VehicleState, dt: number, timeMs: number, seen: number) {
    const spec = VEHICLES[v.kind];
    let vv = this.vehicles.get(v.id);
    if (!vv) {
      const s = this.scene;
      const paint = PAINTS[v.color % PAINTS.length];
      vv = {
        body: s.add.image(v.x, v.y, ATLAS, F.vehicle(v.kind, v.color % PAINTS.length, 'ok')),
        shadow: s.add
          .image(v.x, v.y, ATLAS, 'shadow')
          .setDepth(DEPTH.shadow)
          .setScale((spec.length + 4) / 16, (spec.width + 5) / 8),
        glow: s.add
          .image(v.x, v.y, 'softglow')
          .setDepth(DEPTH.groundLight + 3)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setTint(v.kind === 'truck' ? 0xffb000 : paint.s === 0x1a1a24 || paint.s === 0x16161e || paint.s === 0x0f2b2a ? paint.c : paint.s)
          .setScale((spec.length + 18) / 64, (spec.width + 16) / 64)
          .setAlpha(0.5),
        cone: s.add
          .image(v.x, v.y, 'cone')
          .setOrigin(0, 0.5)
          .setDepth(DEPTH.groundLight + 2)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setTint(0xfff0c8)
          .setAlpha(0.3)
          .setScale(v.kind === 'bike' ? 0.8 : 1.15, v.kind === 'bike' ? 0.55 : 0.75),
        tails: [
          s.add.image(v.x, v.y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff2040).setScale(0.3),
          s.add.image(v.x, v.y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff2040).setScale(0.3),
        ],
        lx: v.x,
        ly: v.y,
        lastSpeed: 0,
        brake: 0,
        skidAcc: 0,
        burnKey: `v${v.id}`,
        burnLevel: 0,
        bx: v.x,
        by: v.y,
        seen,
      };
      this.vehicles.set(v.id, vv);
    }
    vv.seen = seen;
    const speed = Math.hypot(v.vx, v.vy);
    const moved = Math.hypot(v.x - vv.lx, v.y - vv.ly);
    vv.lx = v.x;
    vv.ly = v.y;
    const sf = Math.min(1, speed / 110);
    const cos = Math.cos(v.angle);
    const sin = Math.sin(v.angle);
    const wreck = v.cond === 'wreck';
    const cond = wreck ? 'wreck' : v.cond === 'burning' || v.hp < spec.maxHp * 0.5 ? 'dmg' : 'ok';
    vv.body.setFrame(F.vehicle(v.kind, v.color % PAINTS.length, cond));
    const lean = v.steer * 0.07 * sf;
    const vair = v.air ?? 0;
    const vlift = vair > 0 ? Math.sin(Math.min(1, vair / 0.7) * Math.PI) * 14 : 0;
    const vcl = (v.lift ?? 0) * CARGO_LIFT; // hanging from a helicopter claw / falling
    vv.body.setPosition(v.x, v.y - vlift - vcl).setRotation(v.angle + lean).setDepth(vcl > 0 ? FLY_DEPTH - 1 : v.y).setScale(1 + vlift / 60);
    if (v.kind === 'bike') vv.body.setScale(1, 1 - Math.abs(v.steer) * 0.22 * sf);
    vv.shadow.setPosition(v.x + 2, v.y + 3).setRotation(v.angle);
    const flash = this.flashes.has(`e:${v.id}`);
    if (flash) vv.body.setTintFill(0xffffff);
    else if (v.cond === 'burning') vv.body.setTint(Math.sin(timeMs / 50) > 0 ? 0xffb080 : 0xff8050);
    else vv.body.clearTint();

    // lights
    const occupied = v.seats.some((s) => s !== '');
    const lightsOn = !wreck && (occupied || speed > 5);
    const half = spec.length / 2;
    vv.cone.setDepth(this.conesOverFog ? 3001 : DEPTH.groundLight + 2);
    vv.cone.setVisible(lightsOn).setPosition(v.x + cos * (half - 1), v.y + sin * (half - 1)).setRotation(v.angle);
    vv.glow.setVisible(!wreck && v.kind !== 'truck').setPosition(v.x, v.y).setRotation(v.angle);
    // brake lights glow when slowing down or reversing
    const decel = (vv.lastSpeed - speed) / Math.max(0.001, dt);
    const fwd = v.vx * cos + v.vy * sin;
    vv.brake += ((decel > 40 || fwd < -5 ? 1 : 0) - vv.brake) * Math.min(1, dt * 12);
    vv.lastSpeed = speed;
    const nx = -sin;
    const ny = cos;
    const tw = spec.width * 0.36;
    for (let i = 0; i < 2; i++) {
      const side = v.kind === 'bike' ? 0 : i === 0 ? -1 : 1;
      vv.tails[i]
        .setVisible(!wreck && (v.kind !== 'bike' || i === 0))
        .setPosition(v.x - cos * (half - 1) + nx * tw * side, v.y - sin * (half - 1) + ny * tw * side)
        .setDepth(v.y + 0.2)
        .setAlpha(0.35 + vv.brake * 0.65)
        .setScale(0.22 + vv.brake * 0.18);
    }

    // skid marks from the rear wheels
    if (v.skid && speed > 25 && !wreck) {
      vv.skidAcc += moved;
      while (vv.skidAcc > 2.5) {
        vv.skidAcc -= 2.5;
        const rx = v.x - cos * half * 0.6;
        const ry = v.y - sin * half * 0.6;
        if (v.kind === 'bike') this.city.addSkid(rx, ry, v.angle);
        else {
          const ww = spec.width * 0.42;
          this.city.addSkid(rx + nx * ww, ry + ny * ww, v.angle);
          this.city.addSkid(rx - nx * ww, ry - ny * ww, v.angle);
        }
      }
    } else vv.skidAcc = 0;

    // burning / smouldering
    const level = v.cond === 'burning' ? 1 : wreck ? 0.25 : 0;
    if (level !== vv.burnLevel || (level > 0 && Math.hypot(v.x - vv.bx, v.y - vv.by) > 3)) {
      vv.burnLevel = level;
      vv.bx = v.x;
      vv.by = v.y;
      this.setBurning(vv.burnKey, v.x, v.y, level);
    }
    // small hp bar on damaged, unoccupied-by-me vehicles
    if (!wreck && v.hp < spec.maxHp && !v.seats.includes(this.myId)) this.bar(v.x, v.y - spec.width - 2, 18, v.hp / spec.maxHp, hpColor(v.hp / spec.maxHp));
  }

  private killVehicle(_id: number, v: VehicleView) {
    if (v.burnLevel > 0) this.setBurning(v.burnKey, v.bx, v.by, 0);
    v.body.destroy();
    v.shadow.destroy();
    v.glow.destroy();
    v.cone.destroy();
    v.tails.forEach((t) => t.destroy());
  }

  // ---------------------------------------------------------------- npcs

  private syncNpc(n: NpcState, dt: number, dtMs: number, timeMs: number, seen: number) {
    let v = this.npcs.get(n.id);
    if (!v) {
      const s = this.scene;
      const frame = n.kind === 'civ' ? F.civ(n.variant % 4, 0) : n.kind === 'drone' ? F.drone(0) : F.enforcer(0);
      v = {
        body: s.add.image(n.x, n.y, ATLAS, frame),
        shadow: s.add
          .image(n.x, n.y, ATLAS, 'shadow')
          .setDepth(DEPTH.shadow)
          .setScale(n.kind === 'enforcer' ? 1.2 : n.kind === 'drone' ? 0.7 : 0.75, n.kind === 'enforcer' ? 1.3 : 0.8),
        eye:
          n.kind === 'civ'
            ? null
            : s.add
                .image(n.x, n.y, 'glow')
                .setBlendMode(Phaser.BlendModes.ADD)
                .setTint(0xff2a3a)
                .setScale(n.kind === 'drone' ? 0.35 : 0.3),
        lx: n.x,
        ly: n.y,
        dist: 0,
        swingT: 0,
        seen,
        deadT: 0,
      };
      this.npcs.set(n.id, v);
    }
    v.seen = seen;
    const moved = Math.hypot(n.x - v.lx, n.y - v.ly);
    v.lx = n.x;
    v.ly = n.y;
    v.dist += moved < 30 ? moved : 0;
    v.swingT = Math.max(0, v.swingT - dtMs);
    void dt;
    const flash = this.flashes.has(`e:${n.id}`);
    const dead = n.mode === 'dead';
    const cos = Math.cos(n.angle);
    const sin = Math.sin(n.angle);
    if (n.kind === 'drone') {
      const hover = 9 + Math.sin(timeMs / 260 + n.id) * 1.5;
      const y = dead ? n.y : n.y - hover;
      v.body.setFrame(dead ? 'scrap_drone' : F.drone(Math.floor(timeMs / 45) % 2)).setPosition(n.x, y).setRotation(n.angle).setDepth(n.y + (dead ? -4 : AIR_BIAS));
      v.shadow.setPosition(n.x, n.y + 2).setAlpha(dead ? 0 : 0.6);
      v.eye?.setVisible(!dead).setPosition(n.x + cos * 3, y + sin * 3).setDepth(n.y + AIR_BIAS + 0.1).setAlpha(n.mode === 'chase' || n.mode === 'attack' ? 0.95 : 0.55);
    } else if (n.kind === 'enforcer') {
      const atk = v.swingT > 0;
      v.body.setFrame(dead ? 'scrap_enforcer' : atk ? F.enforcer(2) : F.enforcer(moved > 0.05 ? Math.floor(v.dist / 8) % 2 : 0));
      v.body.setPosition(n.x, n.y).setRotation(n.angle).setDepth(n.y);
      v.shadow.setPosition(n.x + 1, n.y + 3).setAlpha(dead ? 0 : 1);
      v.eye?.setVisible(!dead).setPosition(n.x + cos * 1, n.y + sin * 1).setDepth(n.y + 0.1).setAlpha(0.4 + 0.3 * Math.sin(timeMs / 120));
    } else {
      v.body.setFrame(dead ? 'scrap_civ' : F.civ(n.variant % 4, moved > 0.05 ? Math.floor(v.dist / 5) % 2 : 0));
      v.body.setPosition(n.x, n.y).setRotation(n.angle).setDepth(n.y);
      v.shadow.setPosition(n.x + 1, n.y + 3).setAlpha(dead ? 0 : 1);
    }
    // hanging from a helicopter claw / falling from it
    const ncl = (n.lift ?? 0) * CARGO_LIFT;
    if (ncl > 0) {
      v.body.setPosition(n.x, v.body.y - ncl).setDepth(FLY_DEPTH).setRotation(Math.sin(timeMs / 80) * 0.6);
      v.eye?.setVisible(false);
    }
    if (dead) {
      v.deadT += dtMs;
      v.body.setAlpha(Math.max(0.3, 1 - v.deadT / 3000));
    }
    if (flash) v.body.setTintFill(0xffffff);
    else v.body.clearTint();
    if (!dead && n.kind !== 'civ') {
      const max = NPC[n.kind].maxHp;
      if (n.hp < max) this.bar(n.x, n.y - (n.kind === 'drone' ? 20 : 13), 14, n.hp / max, 0xff3a4a);
    }
  }

  private killNpc(v: NpcView) {
    v.body.destroy();
    v.shadow.destroy();
    v.eye?.destroy();
  }

  // ---------------------------------------------------------------- projectiles

  private syncProj(p: ProjectileState, timeMs: number, seen: number) {
    let v = this.projs.get(p.id);
    if (!v) {
      const s = this.scene;
      if (p.kind === 'grenade') {
        v = {
          body: s.add.image(p.x, p.y, ATLAS, 'grenade'),
          glow: s.add.image(p.x, p.y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff3030).setScale(0.3),
          shadow: s.add.image(p.x, p.y, ATLAS, 'shadow').setDepth(DEPTH.shadow).setScale(0.4, 0.5),
          seen,
        };
      } else if (p.kind === 'rocket') {
        v = {
          body: s.add.image(p.x, p.y, ATLAS, 'rocket').setScale(1.2),
          glow: s.add.image(p.x, p.y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff8a1a).setScale(0.5),
          shadow: s.add.image(p.x, p.y, ATLAS, 'shadow').setDepth(DEPTH.shadow).setScale(0.35, 0.4),
          seen,
        };
      } else {
        const red = p.kind === 'npcBolt';
        v = {
          body: s.add.image(p.x, p.y, ATLAS, red ? 'npcbolt' : 'bolt').setBlendMode(Phaser.BlendModes.ADD).setScale(1.5, 1),
          glow: s.add
            .image(p.x, p.y, 'glow')
            .setBlendMode(Phaser.BlendModes.ADD)
            .setTint(red ? 0xff2a3a : 0x22e6ff)
            .setScale(0.6, 0.35)
            .setAlpha(0.55),
          shadow: null,
          seen,
        };
      }
      this.projs.set(p.id, v);
    }
    v.seen = seen;
    if (p.kind === 'grenade') {
      const y = p.y - p.z;
      v.body.setPosition(p.x, y).setRotation(timeMs / 70).setDepth(p.y + AIR_BIAS);
      v.glow.setPosition(p.x, y).setDepth(p.y + AIR_BIAS + 0.1).setAlpha(Math.floor(timeMs / 120) % 2 ? 0.9 : 0.2);
      const sc = Math.max(0.25, 0.45 - p.z / 120);
      v.shadow?.setPosition(p.x, p.y + 1).setScale(sc, sc * 1.1);
    } else if (p.kind === 'rocket') {
      const a = Math.atan2(p.vy, p.vx);
      v.body.setPosition(p.x, p.y - 4).setRotation(a).setDepth(p.y + 12);
      const fl = 0.4 + 0.2 * Math.sin(timeMs / 25);
      v.glow.setPosition(p.x - Math.cos(a) * 7, p.y - 4 - Math.sin(a) * 7).setScale(fl).setDepth(p.y + 11);
      v.shadow?.setPosition(p.x, p.y + 2);
      this.smokeTrail(p, a, timeMs);
    } else {
      const a = Math.atan2(p.vy, p.vx);
      v.body.setPosition(p.x, p.y).setRotation(a).setDepth(p.y + 12);
      v.glow.setPosition(p.x - Math.cos(a) * 3, p.y - Math.sin(a) * 3).setRotation(a).setDepth(p.y + 11);
    }
  }

  private trailAt = new Map<number, number>();

  /** Rocket exhaust: short-lived smoke puffs dropped behind the rocket (pooled via transients). */
  private smokeTrail(p: ProjectileState, a: number, timeMs: number) {
    const last = this.trailAt.get(p.id) ?? 0;
    if (timeMs - last < 28) return;
    this.trailAt.set(p.id, timeMs);
    if (this.trailAt.size > 40) this.trailAt.clear();
    const x = p.x - Math.cos(a) * 8 + (Math.random() - 0.5) * 2;
    const y = p.y - 4 - Math.sin(a) * 8 + (Math.random() - 0.5) * 2;
    const puff = this.scene.add
      .image(x, y, 'softglow')
      .setTint(Math.random() < 0.3 ? 0x8a7a70 : 0x5a5660)
      .setScale(0.18 + Math.random() * 0.08)
      .setAlpha(0.8)
      .setDepth(p.y + 10);
    this.transients.push({ obj: puff, life: 650, max: 650, fade: true, vy: -0.01 });
    const spark = this.scene.add.image(x, y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xffb040).setScale(0.22).setDepth(p.y + 11);
    this.transients.push({ obj: spark, life: 140, max: 140, fade: true });
  }

  private killProj(v: ProjView) {
    v.body.destroy();
    v.glow.destroy();
    v.shadow?.destroy();
  }

  /** world position of an actor rendered right now (used for EventCtx.posOf fallbacks) */
  has(id: string | number): boolean {
    return typeof id === 'string' ? this.players.has(id) : this.vehicles.has(id) || this.npcs.has(id);
  }
}

/** 18x18 pixel hen (procedural, drawn once): white body, red comb and wattle, orange beak and feet. */
function ensureChickenTexture(scene: Phaser.Scene) {
  if (scene.textures.exists('cw_chicken')) return;
  const rows = [
    '..........rr......',
    '.........rrrr.....',
    '..........rr......',
    '.........wwww.....',
    '........wwwwkw....',
    '........wwwwwwoo..',
    '........wwwwwwooo.',
    '...w....wwwwwwr...',
    '..ww...wwwwwwwr...',
    '..wwwwwwwwwwww....',
    '.wwwwwwwwwwwwww...',
    '.wwwwggwwwwwwww...',
    '.wwwwwggwwwwwww...',
    '..wwwwwwwwwwww....',
    '...wwwwwwwwww.....',
    '.....oo...oo......',
    '.....o.o..o.o.....',
    '..................',
  ];
  const pal: Record<string, string> = { w: '#f4f1ea', g: '#c9c3b6', r: '#e8283c', o: '#ff9a1f', k: '#101018' };
  const cv = document.createElement('canvas');
  cv.width = 20;
  cv.height = 20;
  const c = cv.getContext('2d')!;
  // dark outline first (1 px around every filled pixel), then the colours
  c.fillStyle = '#1a1420';
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch !== '.' && c.fillRect(x, y, 3, 3)));
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      c.fillStyle = pal[ch];
      c.fillRect(x + 1, y + 1, 1, 1);
    }),
  );
  scene.textures.addCanvas('cw_chicken', cv);
}
