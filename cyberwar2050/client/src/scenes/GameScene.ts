// The one gameplay scene. Per frame (see contracts.ts): input -> net.setIntent; render state;
// events -> views/fx/sfx/hud; destructible changes -> city; sync views; camera; fx/sfx/hud update.
import Phaser from 'phaser';
import { VEHICLES, WEAPONS } from '../../../shared/constants.ts';
import type { CityMap } from '../../../shared/map.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { CreateFx, EventCtx, Fx, Hud, InputIntent, NetClient, RenderState, Sfx } from '../contracts.ts';
import { createInput, type InputController } from '../input.ts';
import { Atmosphere } from '../render/Atmosphere.ts';
import { CityView } from '../render/CityView.ts';
import { EntityViews } from '../render/EntityViews.ts';

export interface HookState {
  rs: RenderState;
  events: GameEvent[];
  override: Partial<InputIntent> | null;
}

export interface GameDeps {
  net: NetClient;
  createFx: CreateFx;
  sfx: Sfx;
  hud: Hud;
  hook: HookState;
}

const EMPTY_RS: RenderState = { serverTime: 0, me: null, players: [], vehicles: [], npcs: [], projectiles: [] };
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
  private atmo!: Atmosphere;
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
    this.views.setBurning = (k, x, y, i) => this.fx.setBurning(k, x, y, i);
    this.atmo = new Atmosphere(this);
    this.ctrl = createInput(this, () => this.anchor);
    this.city.build(net.map, net.destr);
    this.hud.setMapReset(net.map);
    net.onMapReset((map) => {
      this.pendingReset = map;
    });
    net.onDisconnect((reason) => this.hud.showDisconnected(reason));
    this.ctx = this.makeCtx();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.ctrl.destroy());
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
    this.city.build(map, this.net.destr);
    this.hud.setMapReset(map);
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

    // 1. input
    let intent = this.ctrl.read();
    if (hook.override) intent = { ...intent, ...hook.override };
    net.setIntent(intent);

    // 2. render state
    const now = performance.now();
    const rs = net.getRenderState(now) ?? EMPTY_RS;
    hook.rs = rs;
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
      this.fx.onEvent(ev, this.ctx);
      this.sfx.onEvent(ev, this.ctx);
      this.hud.onEvent(ev, this.ctx);
    }
    if (hook.events.length > 2000) hook.events.splice(0, hook.events.length - 2000);

    // 4. destructibles
    for (const [id, hp] of net.drainDestrChanges()) this.city.applyDestr(id, hp);

    // 5. views + camera
    this.views.sync(rs, delta, time);
    this.updateCamera(focus, vel, speedF, delta);
    this.city.update(time, delta, this.cameras.main, focus);

    this.fx.update(delta, rs);
    this.sfx.update(rs, this.ctx);
    this.hud.update(rs, this.ctx);
    this.atmo.update(this.cameras.main, delta, time);
  }

  private localFeedback(intent: InputIntent, x: number, y: number, aim: number, ammo: number, reloadT: number, now: number) {
    if (ammo !== this.seenAmmo) {
      this.seenAmmo = ammo;
      this.localAmmo = ammo;
    }
    const weapon = SLOT_WEAPON[intent.slot] ?? 'blaster';
    const cos = Math.cos(aim);
    const sin = Math.sin(aim);
    if (intent.fire && weapon === 'blaster' && this.localAmmo > 0 && reloadT <= 0 && now - this.lastShot >= WEAPONS.blaster.fireInterval * 1000) {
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
    const targetZoom = base * (1 - 0.22 * speedF);
    if (!this.camInit) this.zoom = targetZoom;
    this.zoom += (targetZoom - this.zoom) * Math.min(1, dt * 2.5);
    cam.setZoom(this.zoom);
    cam.setBounds(-40, -110, map.width + 80, map.height + 150);

    const f = focus ?? { x: map.width / 2, y: map.height / 2 };
    const ptr = this.input.activePointer;
    let lx = (ptr.x - cam.width / 2) / this.zoom;
    let ly = (ptr.y - cam.height / 2) / this.zoom;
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
