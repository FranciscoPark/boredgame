// The one gameplay scene. Per frame (see contracts.ts): input -> net.setIntent; render state;
// events -> views/fx/sfx/hud; destructible changes -> city; sync views; camera; fx/sfx/hud update.
import Phaser from 'phaser';
import { buildingHeight } from '../art/buildings.ts';
import { VEHICLES, WEAPONS } from '../../../shared/constants.ts';
import type { CityMap } from '../../../shared/map.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { CreateFx, EventCtx, Fx, Hud, InputIntent, NetClient, RenderState, Sfx } from '../contracts.ts';
import { createInput, type InputController } from '../input.ts';
import { keyboardAim, useForSlot, type AimTarget } from '../aimAssist.ts';
import { CityCollider } from '../../../shared/physics.ts';
import { createCoach, type Coach } from '../ui/Coach.ts';
import { createRoundHud, type RoundHud } from '../ui/RoundHud.ts';
import { createPlayerArrows, type PlayerArrows } from '../ui/PlayerArrows.ts';
import { createKillCard, type KillCard } from '../ui/KillCard.ts';
import { installGestureGuard, type GestureGuard } from '../gestureGuard.ts';
import { Atmosphere } from '../render/Atmosphere.ts';
import { WeatherViews, ensureWeatherTextures } from '../render/WeatherViews.ts';
import { CLEAR_WEATHER, fogFilter, fogHidden, wetGuns, wx } from '../weatherState.ts';
import { CityView } from '../render/CityView.ts';
import { EntityViews } from '../render/EntityViews.ts';
import { PickupViews } from '../render/PickupViews.ts';
import { VaultViews } from '../render/VaultViews.ts';
import { RampageViews } from '../render/RampageViews.ts';
import { HeliViews } from '../render/HeliViews.ts';
import { EmoteViews } from '../render/EmoteViews.ts';

export interface HookState {
  rs: RenderState;
  events: GameEvent[];
  override: Partial<InputIntent> | null;
  aimMode: 'mouse' | 'keyboard';
  aimTarget: AimTarget | null;
}

export interface GameDeps {
  net: NetClient;
  createFx: CreateFx;
  sfx: Sfx;
  hud: Hud;
  hook: HookState;
}

const EMPTY_RS: RenderState = { serverTime: 0, me: null, players: [], vehicles: [], npcs: [], projectiles: [], pickups: [], vaults: [] };
const SLOT_WEAPON = ['blaster', 'blaster', 'blade', 'nano'] as const;

/** Wrap a module so one throwing method logs once instead of killing the render loop. */
function guard<T extends object>(name: string, obj: T): T {
  const reported = new Set<string>();
  return new Proxy(obj, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        try {
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        } catch (err) {
          const key = String(prop);
          if (!reported.has(key)) {
            reported.add(key);
            console.error(`[${name}.${key}]`, err);
          }
          return undefined;
        }
      };
    },
  });
}

export class GameScene extends Phaser.Scene {
  private deps!: GameDeps;
  private net!: NetClient;
  private fx!: Fx;
  private sfx!: Sfx;
  private hud!: Hud;
  private city!: CityView;
  private views!: EntityViews;
  private pickupViews!: PickupViews;
  private vaultViews!: VaultViews;
  private rampageViews!: RampageViews;
  private heliViews!: HeliViews;
  private emoteViews!: EmoteViews;
  private atmo!: Atmosphere;
  private weatherViews!: WeatherViews;
  private ctrl!: InputController;
  private pendingReset: CityMap | null = null;
  private anchor: { x: number; y: number } | null = null;
  private camX = 0;
  private camY = 0;
  private zoom = 2;
  private camInit = false;
  private lastShot = 0;
  private lastSwing = 0;
  private prevFire = false;
  private localAmmo = 0;
  private seenAmmo = -1;
  private names = new Map<number, string>();
  private ctx!: EventCtx;
  private collider!: CityCollider;
  private reticle!: Phaser.GameObjects.Graphics;
  private coach!: Coach;
  private roundHud!: RoundHud;
  private arrows!: PlayerArrows;
  private dustT = 0;
  private killCard!: KillCard;
  private slowMo = false;
  private guardG!: GestureGuard;
  private bountyG!: Phaser.GameObjects.Graphics;
  private crown!: Phaser.GameObjects.Image;
  private blackout!: Phaser.GameObjects.Image;
  private zoneG!: Phaser.GameObjects.Graphics;
  private safeG!: Phaser.GameObjects.Graphics;
  private zoneText!: Phaser.GameObjects.Text;
  private bountyTag!: Phaser.GameObjects.Text;

  constructor() {
    super('game');
  }

  init(data: GameDeps) {
    this.deps = data;
  }

  create() {
    const { net, createFx, sfx, hud } = this.deps;
    this.net = net;
    this.sfx = guard('sfx', sfx);
    this.hud = guard('hud', hud);
    this.cameras.main.setBackgroundColor('#07060d');
    this.city = new CityView(this, null);
    this.fx = guard('fx', createFx(this));
    this.city.setFx(this.fx);
    this.views = new EntityViews(this, this.city);
    this.views.myId = net.myId;
    this.pickupViews = new PickupViews(this);
    this.vaultViews = new VaultViews(this);
    this.rampageViews = new RampageViews(this);
    this.heliViews = new HeliViews(this);
    this.heliViews.setBurning = (k, x, y, i) => this.fx.setBurning(k, x, y, i);
    this.emoteViews = new EmoteViews(this);
    this.views.setBurning = (k, x, y, i) => this.fx.setBurning(k, x, y, i);
    this.views.onCluck = (x, y) => this.sfx.cluck(x, y);
    ensureWeatherTextures(this);
    this.atmo = new Atmosphere(this);
    this.weatherViews = new WeatherViews(this);
    this.ctrl = createInput(this, () => this.anchor);
    this.city.build(net.map, net.destr);
    this.heliViews.setMap(net.map);
    this.weatherViews.setMap(net.map);
    this.hud.setMapReset(net.map);
    this.makeCollider();
    this.reticle = this.add.graphics().setDepth(3900);
    const uiRoot = document.getElementById('ui') ?? document.body;
    this.coach = guard('coach', createCoach(uiRoot, net));
    this.roundHud = guard('roundHud', createRoundHud(uiRoot, net));
    this.arrows = guard('arrows', createPlayerArrows(uiRoot, net));
    (window as unknown as { __cwArrows?: PlayerArrows }).__cwArrows = this.arrows;
    this.killCard = guard('killCard', createKillCard(uiRoot));
    this.guardG = installGestureGuard(() => {
      const t = document.createElement('div');
      t.className = 'rh-toast warn';
      t.textContent = '뒤로 가기를 막았다 — 나가려면 Esc → 나가기';
      (document.querySelector('.rhud') ?? uiRoot).appendChild(t);
      setTimeout(() => t.remove(), 2600);
    });
    (window as unknown as { __cwAllowLeave?: () => void }).__cwAllowLeave = () => this.guardG.allowLeave();
    this.bountyG = this.add.graphics().setDepth(3950);
    // the leader's crown (the bounty marker): a small pixel-art crown floating over their head
    if (!this.textures.exists('cw_crown')) {
      const cv = document.createElement('canvas');
      cv.width = 15;
      cv.height = 11;
      const c2 = cv.getContext('2d')!;
      const rows = [
        '...y...y...y...',
        '..yyy.yyy.yyy..',
        '..yyy.yyy.yyy..',
        '..yyyyyyyyyyy..',
        '.yyyyyyyyyyyyy.',
        '.yyrryybbyyrry.',
        '.yyrryybbyyrry.',
        '.yyyyyyyyyyyyy.',
        '.ooooooooooooo.',
        '.ooooooooooooo.',
        '...............',
      ];
      const col: Record<string, string> = { y: '#ffd23f', r: '#ff3b4e', b: '#22e6ff', o: '#c0841a' };
      rows.forEach((r, y) => [...r].forEach((ch, x) => {
        if (ch === '.') return;
        c2.fillStyle = '#000';
        c2.fillRect(x, y + 1, 1, 1);
        c2.fillStyle = col[ch];
        c2.fillRect(x, y, 1, 1);
      }));
      this.textures.addCanvas('cw_crown', cv);
    }
    this.crown = this.add.image(0, 0, 'cw_crown').setOrigin(0.5, 1).setDepth(3951).setVisible(false);
    // blackout: darkness with a small light around the player; above the world (depth = y), below fx
    if (!this.textures.exists('cw_blackout')) {
      const S = 1800;
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const c2 = cv.getContext('2d')!;
      const grad = c2.createRadialGradient(S / 2, S / 2, 22, S / 2, S / 2, 105);
      grad.addColorStop(0, 'rgba(2,2,8,0)');
      grad.addColorStop(1, 'rgba(2,2,8,0.97)');
      c2.fillStyle = grad;
      c2.fillRect(0, 0, S, S);
      this.textures.addCanvas('cw_blackout', cv);
    }
    this.blackout = this.add.image(0, 0, 'cw_blackout').setDepth(3000).setAlpha(0).setVisible(false);
    this.zoneG = this.add.graphics().setDepth(3940);
    this.safeG = this.add.graphics().setDepth(3938);
    this.zoneText = this.add
      .text(0, 0, '', { fontFamily: 'Galmuri11, monospace', fontSize: '16px', color: '#ffffff', stroke: '#ff3b4e', strokeThickness: 3 })
      .setOrigin(0.5)
      .setResolution(4)
      .setDepth(3941)
      .setVisible(false);
    this.bountyTag = this.add
      .text(0, 0, '현상금', { fontFamily: 'Galmuri9, monospace', fontSize: '10px', color: '#ffffff', backgroundColor: '#ff3b4e', padding: { x: 3, y: 1 } })
      .setOrigin(0.5, 1)
      .setResolution(4)
      .setDepth(3951)
      .setVisible(false);
    net.onMapReset((map) => {
      this.pendingReset = map;
    });
    net.onDisconnect((reason) => this.hud.showDisconnected(reason));
    this.ctx = this.makeCtx();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.ctrl.destroy();
      this.coach.destroy();
      this.roundHud.destroy();
      this.arrows.destroy();
      this.killCard.destroy();
      this.guardG.destroy();
    });
  }

  private project = (x: number, y: number) => {
    const cam = this.cameras.main;
    const v = cam.worldView;
    const sx = (x - v.x) * cam.zoom;
    const sy = (y - v.y) * cam.zoom;
    if (sx < -40 || sy < -40 || sx > cam.width + 40 || sy > cam.height + 40) return null;
    return { x: sx, y: sy };
  };

  /** Sprinting reads: dust puffs at the feet and a slight camera pull (see updateCamera). */
  private sprintDust(rs: RenderState, dtMs: number) {
    const me = rs.me;
    if (!me || !me.sprinting || me.vehicle !== 0 || Math.hypot(me.vx, me.vy) < 120) return;
    this.dustT -= dtMs;
    if (this.dustT > 0) return;
    this.dustT = 70;
    const d = this.add
      .image(me.x - me.vx * 0.04 + (Math.random() - 0.5) * 4, me.y + 4 - me.vy * 0.04, 'softglow')
      .setTint(0xb8b0c8)
      .setAlpha(0.45)
      .setScale(0.25)
      .setDepth(me.y - 1);
    this.tweens.add({ targets: d, alpha: 0, scale: 0.6, duration: 380, onComplete: () => d.destroy() });
  }

  /** World -> screen without culling (for edge arrows). */
  private projectRaw = (x: number, y: number) => {
    const cam = this.cameras.main;
    const v = cam.worldView;
    return { x: (x - v.x) * cam.zoom, y: (y - v.y) * cam.zoom, w: cam.width, h: cam.height };
  };

  /**
   * Last-minute safe zone: a thick pulsing boundary (cyan while warning, red while shrinking) with
   * outward chevrons, and the final circle faintly dashed so players know where it ends.
   */
  private drawSafeZone(time: number) {
    const g = this.safeG;
    g.clear();
    const z = this.net.roundInfo?.phase === 'play' ? this.net.roundInfo.zone : null;
    if (!z) return;
    const warn = z.phase === 'warn';
    const col = warn ? 0x22e6ff : 0xff3b4e;
    const pulse = 0.5 + 0.5 * Math.sin(time / 180);
    g.lineStyle(10, col, 0.12 + pulse * 0.1);
    g.strokeCircle(z.x, z.y, z.r + 5);
    g.lineStyle(3, col, 0.95);
    g.strokeCircle(z.x, z.y, z.r);
    // ticks around the ring (the outside side is the danger)
    const n = Math.max(24, Math.min(96, Math.round(z.r / 14)));
    g.lineStyle(2, col, 0.7);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + time / 4000;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.lineBetween(z.x + c * (z.r + 4), z.y + s * (z.r + 4), z.x + c * (z.r + 12), z.y + s * (z.r + 12));
    }
    // final circle, dashed
    if (z.r > z.final + 4) {
      g.lineStyle(1.5, 0xffffff, 0.45);
      const m = 40;
      for (let i = 0; i < m; i += 2) {
        const a0 = (i / m) * Math.PI * 2;
        const a1 = ((i + 1) / m) * Math.PI * 2;
        g.lineBetween(z.x + Math.cos(a0) * z.final, z.y + Math.sin(a0) * z.final, z.x + Math.cos(a1) * z.final, z.y + Math.sin(a1) * z.final);
      }
    }
  }

  /** City disasters: blackout darkness around the player, orbital strike zone with its countdown. */
  private drawDisaster(rs: RenderState, time: number, delta: number) {
    const d = this.net.roundInfo?.disaster ?? null;
    const dark = d?.kind === 'blackout' && d.phase === 'active';
    const a = this.blackout.alpha + ((dark ? 1 : 0) - this.blackout.alpha) * Math.min(1, delta / 400);
    this.blackout.setAlpha(a).setVisible(a > 0.01);
    const me = rs.me;
    if (me) this.blackout.setPosition(me.x, me.y);
    const g = this.zoneG;
    g.clear();
    if (!d || d.kind !== 'strike' || d.r <= 0) {
      this.zoneText.setVisible(false);
      return;
    }
    const pulse = 0.5 + 0.5 * Math.sin(time / 120);
    g.fillStyle(0xff3b4e, 0.1 + pulse * 0.1);
    g.fillCircle(d.x, d.y, d.r);
    g.lineStyle(2, 0xff3b4e, 0.9);
    g.strokeCircle(d.x, d.y, d.r);
    g.lineStyle(1, 0xffffff, 0.5);
    g.strokeCircle(d.x, d.y, d.r * (1 - ((time / 1000) % 1)));
    const left = d.phase === 'warn' ? d.left + 10 : d.left;
    this.zoneText.setPosition(d.x, d.y).setText(`궤도 폭격 ${Math.ceil(left)}`).setVisible(true);
  }

  /** Red target ring + tag on the bounty holder, visible to everyone. */
  /** Previous match winner on a lit roof billboard of a big building near the city centre. */
  private billboard: Phaser.GameObjects.Container | null = null;
  private billboardKey = '';
  private syncBillboard(time: number) {
    const name = this.net.roundInfo?.champion ?? '';
    const map = this.net.map;
    const key = name && map ? `${map.seed}|${name}` : '';
    if (key !== this.billboardKey) {
      this.billboardKey = key;
      this.billboard?.destroy();
      this.billboard = null;
      if (key && map) {
        const cx = map.width / 2;
        const cy = map.height / 2;
        let best: (typeof map.buildings)[number] | null = null;
        let bestS = -Infinity;
        for (const b of map.buildings) {
          if (b.vault || b.w < 56 || b.h < 40) continue;
          const s = b.w * b.h - Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy) * 40;
          if (s > bestS) {
            bestS = s;
            best = b;
          }
        }
        if (best) {
          const H = buildingHeight(best);
          const x = best.x + best.w / 2;
          const y = best.y - H + best.h / 2;
          const glow = this.add.image(0, 0, 'softglow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xffd23f).setScale(best.w / 48, 0.9).setAlpha(0.55);
          const t1 = this.add
            .text(0, -7, 'CHAMPION', { fontFamily: 'Galmuri9, monospace', fontSize: '8px', color: '#1a1206', backgroundColor: '#ffd23f', padding: { x: 3, y: 1 } })
            .setOrigin(0.5)
            .setResolution(4);
          const t2 = this.add
            .text(0, 6, `👑 ${name}`, { fontFamily: 'Galmuri11, Galmuri9, monospace', fontSize: '12px', color: '#fff2a0', stroke: '#2a1a00', strokeThickness: 3, backgroundColor: '#140c24', padding: { x: 5, y: 2 } })
            .setOrigin(0.5)
            .setResolution(4);
          this.billboard = this.add.container(x, y, [glow, t1, t2]).setDepth(best.y + best.h + 0.4);
        }
      }
    }
    if (this.billboard) (this.billboard.list[0] as Phaser.GameObjects.Image).setAlpha(0.45 + 0.15 * Math.sin(time / 300));
  }

  private drawBounty(rs: RenderState, time: number) {
    const g = this.bountyG;
    g.clear();
    const info = this.net.roundInfo;
    const p = info && info.phase === 'play' && info.leader ? rs.players.find((q) => q.id === info.leader) : undefined;
    if (!p || p.life === 'dead' || (p.id !== rs.me?.id && fogHidden(p.x, p.y))) {
      this.bountyTag.setVisible(false);
      this.crown.setVisible(false);
      return;
    }
    let x = p.x;
    let y = p.y;
    if (p.vehicle) {
      const v = rs.vehicles.find((q) => q.id === p.vehicle);
      if (v) {
        x = v.x;
        y = v.y;
      }
    }
    // crown over the leader's head (bobbing), the red bounty tag above it
    const bob = Math.round(Math.sin(time / 260) * 1.5);
    const top = p.vehicle ? y - 16 : y - 20;
    this.crown.setPosition(Math.round(x), Math.round(top + bob)).setScale(1.4).setVisible(true);
    this.bountyTag.setText('1등 · 현상금').setPosition(Math.round(x), Math.round(top - 16 + bob)).setVisible(true);
  }

  /** Whoever killed the crowned player knocks the crown off: it tumbles away and fades. */
  private crownTumble(x: number, y: number) {
    const c = this.add.image(x, y - 20, 'cw_crown').setOrigin(0.5, 0.5).setScale(1.4).setDepth(3952);
    const dir = Math.random() < 0.5 ? -1 : 1;
    this.tweens.add({ targets: c, x: x + dir * 34, duration: 900, ease: 'Sine.easeOut' });
    this.tweens.add({ targets: c, y: y - 44, duration: 280, ease: 'Quad.easeOut', yoyo: false, onComplete: () => {
      this.tweens.add({ targets: c, y: y + 6, duration: 420, ease: 'Bounce.easeOut' });
    } });
    this.tweens.add({ targets: c, angle: dir * 300, duration: 800, ease: 'Quad.easeOut' });
    this.tweens.add({ targets: c, alpha: 0, delay: 1300, duration: 600, onComplete: () => c.destroy() });
  }

  /** Recent velocity of players / robots (from rendered positions) for aim-assist lead. */
  private lastPos = new Map<string | number, { x: number; y: number; t: number; vx: number; vy: number }>();
  private trackVelocities(rs: RenderState, now: number) {
    const upd = (id: string | number, x: number, y: number) => {
      const o = this.lastPos.get(id);
      if (o && now - o.t > 30) {
        const dt = (now - o.t) / 1000;
        const k = 0.5; // smooth
        o.vx = o.vx * (1 - k) + ((x - o.x) / dt) * k;
        o.vy = o.vy * (1 - k) + ((y - o.y) / dt) * k;
        o.x = x;
        o.y = y;
        o.t = now;
      } else if (!o) this.lastPos.set(id, { x, y, t: now, vx: 0, vy: 0 });
    };
    for (const p of rs.players) upd(p.id, p.x, p.y);
    for (const n of rs.npcs) upd(n.id, n.x, n.y);
    if (this.lastPos.size > 200) this.lastPos.clear();
  }
  private velOf = (id: string | number) => {
    const o = this.lastPos.get(id);
    return o ? { vx: o.vx, vy: o.vy } : null;
  };

  private makeCollider() {
    this.collider = new CityCollider(this.net.map);
    this.collider.hpOf = (id) => this.net.destr.get(id) ?? 1;
  }

  /** Keyboard aiming: face the movement direction, lean onto the best target for what is being used. */
  private applyKeyboardAim(intent: InputIntent, rs: RenderState): AimTarget | null {
    const me = rs.me;
    if (!me || me.life === 'dead') return null;
    const use = intent.grenade ? 'grenade' : intent.melee ? 'blade' : useForSlot(intent.slot);
    // a passenger is a gunner: auto-aim all around the car
    const gunner = me.vehicle !== 0 && me.seat > 0;
    const res = keyboardAim(me, this.ctrl.facing, use, rs.players, rs.npcs, this.collider, gunner, this.velOf);
    const acting = intent.fire || intent.grenade || intent.melee;
    intent.aim = acting ? res.aim : this.ctrl.facing;
    return res.target;
  }

  private drawReticle(me: RenderState['me'], target: AimTarget | null, slot: number, time: number) {
    const g = this.reticle;
    g.clear();
    if (!me || me.life !== 'alive' || this.ctrl.aimMode !== 'keyboard') return;
    const heal = slot === 3;
    const col = heal ? 0x7dff6a : 0xff3cac;
    if (me.vehicle === 0 || me.seat > 0) {
      // facing pointer: a small chevron in front of the player
      const a = this.ctrl.facing;
      const fx = me.x + Math.cos(a) * 15;
      const fy = me.y + Math.sin(a) * 15;
      g.fillStyle(0x22e6ff, 0.75);
      g.fillTriangle(fx + Math.cos(a) * 4, fy + Math.sin(a) * 4, fx + Math.cos(a + 2.4) * 3, fy + Math.sin(a + 2.4) * 3, fx + Math.cos(a - 2.4) * 3, fy + Math.sin(a - 2.4) * 3);
    }
    if (!target) return;
    const r = 9 + Math.sin(time / 120) * 1.5;
    g.lineStyle(1.5, col, 0.95);
    g.strokeCircle(target.x, target.y, r);
    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI / 2) + time / 600;
      g.lineBetween(target.x + Math.cos(a) * (r - 3), target.y + Math.sin(a) * (r - 3), target.x + Math.cos(a) * (r + 3), target.y + Math.sin(a) * (r + 3));
    }
  }

  private makeCtx(): EventCtx {
    const self = this;
    return {
      get myId() {
        return self.net.myId;
      },
      get map() {
        return self.net.map;
      },
      get rs() {
        return self.deps.hook.rs;
      },
      camera: this.cameras.main,
      posOf(actor) {
        const rs = self.deps.hook.rs;
        if (typeof actor === 'string') {
          if (!actor) return null;
          const p = rs.players.find((q) => q.id === actor);
          return p ? { x: p.x, y: p.y } : null;
        }
        const v = rs.vehicles.find((q) => q.id === actor) ?? rs.npcs.find((q) => q.id === actor);
        return v ? { x: v.x, y: v.y } : null;
      },
      nameOf(actor) {
        const rs = self.deps.hook.rs;
        if (typeof actor === 'string') {
          if (!actor) return '도시';
          return rs.players.find((q) => q.id === actor)?.name ?? actor;
        }
        return self.names.get(actor) ?? '도시';
      },
    };
  }

  private rebuild(map: CityMap) {
    this.fx.clearAll();
    this.views.clear();
    this.pickupViews.clear();
    this.vaultViews.clear();
    this.rampageViews.clear(this.fx);
    this.emoteViews.clear();
    this.heliViews.clear();
    this.city.build(map, this.net.destr);
    this.heliViews.setMap(map);
    this.weatherViews.setMap(map);
    this.hud.setMapReset(map);
    this.makeCollider();
    this.camInit = false;
  }

  update(time: number, delta: number) {
    const net = this.net;
    const hook = this.deps.hook;
    if (this.pendingReset) {
      const m = this.pendingReset;
      this.pendingReset = null;
      this.rebuild(m);
    }

    // 1. input (aim needs the latest render state for keyboard aim assist)
    const now = performance.now();
    const rsPrev = hook.rs;
    let intent = this.ctrl.read();
    let target: AimTarget | null = null;
    // weather this frame (fog hides far players from aim assist, the renderer, maps and arrows)
    wx.info = net.roundInfo?.weather ?? CLEAR_WEATHER;
    if (this.ctrl.aimMode === 'keyboard') target = this.applyKeyboardAim(intent, fogFilter(rsPrev));
    hook.aimMode = this.ctrl.aimMode;
    hook.aimTarget = target;
    if (hook.override) intent = { ...intent, ...hook.override };
    net.setIntent(intent);

    // 2. render state
    const rs = net.getRenderState(now) ?? EMPTY_RS;
    hook.rs = rs;
    wx.me = rs.me ? { x: rs.me.x, y: rs.me.y } : null;
    const vrs = fogFilter(rs);
    this.trackVelocities(rs, now);
    const me = rs.me;
    let focus: { x: number; y: number } | null = null;
    let speedF = 0;
    let vel = { x: 0, y: 0 };
    if (me) {
      focus = { x: me.x, y: me.y };
      if (me.vehicle) {
        const v = rs.vehicles.find((q) => q.id === me.vehicle);
        if (v) {
          focus = { x: v.x, y: v.y };
          vel = { x: v.vx, y: v.vy };
          speedF = Math.min(1, Math.hypot(v.vx, v.vy) / VEHICLES[v.kind].maxSpeed);
        }
      }
    }
    this.anchor = me ? { x: me.x, y: me.y } : null;
    for (const v of rs.vehicles) this.names.set(v.id, v.kind);
    for (const n of rs.npcs) this.names.set(n.id, n.kind === 'civ' ? '시민봇' : n.kind === 'drone' ? 'DRONE' : 'ENFORCER');

    // instant local feedback
    if (me && me.life === 'alive' && me.vehicle === 0) this.localFeedback(intent, me.x, me.y, me.aim, me.ammo, me.reloadT, now);
    this.prevFire = intent.fire;

    // 3. events
    const evs = net.drainEvents();
    for (const ev of evs) {
      hook.events.push(ev);
      if (ev.t !== 'mapReset') this.views.onEvent(ev);
      this.weatherViews.onEvent(ev, this.city, time);
      this.fx.onEvent(ev, this.ctx);
      this.sfx.onEvent(ev, this.ctx);
      this.hud.onEvent(ev, this.ctx);
      this.coach.onEvent(ev);
      this.pickupViews.onEvent(ev, time);
      this.roundHud.onEvent(ev);
      this.arrows.onEvent(ev);
      if (ev.t === 'score' && ev.reason === 'bountyKill') this.crownTumble(ev.x, ev.y);
      this.emoteViews.onEvent(ev);
      this.killCard.onEvent(ev, this.ctx);
    }
    if (hook.events.length > 2000) hook.events.splice(0, hook.events.length - 2000);

    // 4. destructibles
    for (const [id, hp] of net.drainDestrChanges()) this.city.applyDestr(id, hp);

    // kill card: pan + zoom toward my killer and slow the visuals for a moment (cosmetic only)
    const slow = this.killCard.active(now);
    if (slow !== this.slowMo) {
      this.slowMo = slow;
      this.tweens.timeScale = slow ? 0.35 : 1;
      this.time.timeScale = slow ? 0.35 : 1;
    }
    focus = this.killCard.focus(now) ?? focus;
    if (slow) vel = { x: 0, y: 0 };

    // 5. views + camera
    this.views.sync(vrs, delta, time);
    {
      const d = this.net.roundInfo?.disaster;
      this.heliViews.sync(rs.helis ?? [], vrs.players, delta, time, !!d && d.kind === 'blackout' && d.phase === 'active');
    }
    this.pickupViews.sync(rs.pickups ?? [], time);
    this.vaultViews.sync(rs.vaults ?? [], rs.players, time);
    // which vaults have someone inside (their roofs turn half see-through for everyone)
    this.city.occupiedVaults.clear();
    for (const b of this.net.map.buildings) {
      if (!b.vault) continue;
      if (rs.players.some((p) => p.life !== 'dead' && p.vehicle === 0 && p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h)) this.city.occupiedVaults.add(b.id);
    }
    this.emoteViews.sync(vrs, time);
    this.updateCamera(focus, vel, speedF, delta);
    this.city.update(time, delta, this.cameras.main, focus);

    this.fx.update(slow ? delta * 0.35 : delta, rs);
    this.sfx.update(rs, this.ctx);
    this.hud.update(rs, this.ctx);
    this.drawReticle(me, target, intent.slot, time);
    this.coach.update(rs, intent, this.ctrl.aimMode, now, this.project);
    this.roundHud.update(rs, now, this.projectRaw);
    this.arrows.update(vrs, this.projectRaw);
    this.sprintDust(rs, delta);
    this.drawBounty(rs, time);
    this.rampageViews.update(vrs, time, this.fx);
    this.syncBillboard(time);
    this.drawDisaster(rs, time, delta);
    this.drawSafeZone(time);
    this.atmo.update(this.cameras.main, delta, time, wx.info, vrs.vehicles);
    this.weatherViews.update(vrs, wx.info, this.cameras.main, delta, time, this.collider ?? null, this.city, this.views);
  }

  private localFeedback(intent: InputIntent, x: number, y: number, aim: number, ammo: number, reloadT: number, now: number) {
    if (ammo !== this.seenAmmo) {
      this.seenAmmo = ammo;
      this.localAmmo = ammo;
    }
    const weapon = SLOT_WEAPON[intent.slot] ?? 'blaster';
    const cos = Math.cos(aim);
    const sin = Math.sin(aim);
    // wet guns can misfire (server decides): no predicted muzzle flash, the server's shot shows it
    if (intent.fire && weapon === 'blaster' && !wetGuns() && this.localAmmo > 0 && reloadT <= 0 && now - this.lastShot >= WEAPONS.blaster.fireInterval * 1000) {
      this.lastShot = now;
      this.localAmmo--;
      this.fx.localMuzzle(x + cos * 13, y + sin * 13, aim);
      this.sfx.localShot();
    }
    const swing = intent.melee || (intent.fire && !this.prevFire && weapon === 'blade') || (intent.fire && weapon === 'blade');
    if (swing && now - this.lastSwing >= WEAPONS.blade.cooldown * 1000) {
      this.lastSwing = now;
      this.fx.localSwing(x + cos * 8, y + sin * 8, aim);
      this.sfx.localSwing();
      this.views.localSwing();
    }
  }

  private updateCamera(focus: { x: number; y: number } | null, vel: { x: number; y: number }, speedF: number, dtMs: number) {
    const cam = this.cameras.main;
    const map = this.net.map;
    const dt = Math.min(0.1, dtMs / 1000);
    const base = Math.max(1, Math.sqrt((cam.width * cam.height) / (640 * 360)));
    const me = this.deps.hook.rs.me;
    const sprintPull = me && me.sprinting && me.vehicle === 0 ? 0.95 : 1; // slight camera pull while sprinting
    const targetZoom = base * (1 - 0.22 * speedF) * sprintPull * (this.slowMo ? 1.35 : 1);
    if (!this.camInit) this.zoom = targetZoom;
    this.zoom += (targetZoom - this.zoom) * Math.min(1, dt * 2.5);
    cam.setZoom(this.zoom);
    cam.setBounds(-40, -110, map.width + 80, map.height + 150);

    const f = focus ?? { x: map.width / 2, y: map.height / 2 };
    const ptr = this.input.activePointer;
    let lx = (ptr.x - cam.width / 2) / this.zoom;
    let ly = (ptr.y - cam.height / 2) / this.zoom;
    if (this.ctrl.aimMode === 'keyboard') {
      // no pointer to look toward: look a little ahead of where the player faces
      lx = Math.cos(this.ctrl.facing) * 120;
      ly = Math.sin(this.ctrl.facing) * 120;
    }
    const ll = Math.hypot(lx, ly);
    const maxLook = 260;
    if (ll > maxLook) {
      lx = (lx / ll) * maxLook;
      ly = (ly / ll) * maxLook;
    }
    const tx = f.x + lx * 0.22 + vel.x * 0.32;
    const ty = f.y + ly * 0.22 + vel.y * 0.32;
    if (!this.camInit) {
      this.camX = tx;
      this.camY = ty;
      this.camInit = true;
    }
    const k = Math.min(1, dt * 7);
    this.camX += (tx - this.camX) * k;
    this.camY += (ty - this.camY) * k;
    cam.centerOn(this.camX, this.camY);
  }
}
