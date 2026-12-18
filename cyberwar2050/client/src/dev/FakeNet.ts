// Offline stand-in for NetClient: builds the city from a seed and runs a tiny toy simulation
// (walk/drive/shoot/explode/destroy + scripted bots, robots and traffic) so the renderer can be
// iterated on without the server. Dev only; never imported by main.ts.
import type { RoundInfo } from '../../../shared/types.ts';
import {
  CHAIN_DELAY,
  DOWNED_BLEED_TIME,
  GRENADE,
  NPC,
  PLAYER_MAX_HP,
  SPRINT_SPEED,
  VEHICLES,
  WALK_SPEED,
  WEAPONS,
} from '../../../shared/constants.ts';
import { BUILDING_ID_MIN, PROP_ID_MIN, PROP_SPECS, allDestructibleIds, buildingStage, destructibleMaxHp, generateCity, type CityMap } from '../../../shared/map.ts';
import { CityCollider } from '../../../shared/physics.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { NpcState, PlayerState, ProjectileState, VehicleKind, VehicleState, WeaponId } from '../../../shared/types.ts';
import type { InputIntent, NetClient, RenderState } from '../contracts.ts';

const NAMES = ['YOU', '네온고양이', 'RAZOR', '김치펑크', 'VOLTA'];

function mkPlayer(id: string, i: number, x: number, y: number): PlayerState {
  return {
    id, name: NAMES[i], color: i, x, y, vx: 0, vy: 0, aim: 0, hp: PLAYER_MAX_HP, life: 'alive', downHp: 40, downT: 0, respawnT: 0,
    protectT: 0, stamina: 100, sprinting: false, dodgeT: 0, weapon: 'blaster', ammo: 16, reloadT: 0, grenades: 2, grenadeT: 0,
    vehicle: 0, seat: 0, reviveT: 0, healing: '', kills: 0, deaths: 0, revives: 0, chaos: 0, score: 0, special: '', specialAmmo: 0, dmgUp: 0, speedUp: 0, armor: 0, streak: 0,  host: i === 0,
  };
}

interface FakeProj extends ProjectileState {
  life: number;
  vz: number;
  dmg: number;
}

export class FakeNet implements NetClient {
  readonly myId = 'p1';
  readonly roomCode = 'DEV1';
  readonly debug = true;
  map: CityMap;
  round = 1;
  destr = new Map<number, number>();
  pingMs = 0;
  connected = true;
  roundInfo: RoundInfo | null = null;
  private collider: CityCollider;
  private intent: InputIntent | null = null;
  private players: PlayerState[] = [];
  private vehicles: VehicleState[] = [];
  private npcs: NpcState[] = [];
  private projs: FakeProj[] = [];
  private events: GameEvent[] = [];
  private changes: [number, number, number][] = [];
  private resetCbs: ((m: CityMap) => void)[] = [];
  private nextId = 100000;
  private last = 0;
  private time = 0;
  private fireCd = 0;
  private swingCd = 0;
  private prevInteract = false;
  private chain: { t: number; x: number; y: number; r: number; dmg: number }[] = [];
  private ax = 0;
  private ay = 0;
  private script = 0;
  paused = false;

  constructor(seed: number) {
    this.map = generateCity(seed);
    this.collider = new CityCollider(this.map);
    this.initDestr();
    const sp = this.centralSpawn();
    this.players = NAMES.map((_, i) => mkPlayer(`p${i + 1}`, i, sp.x, sp.y));
    this.arrange(sp.x, sp.y);
  }

  private centralSpawn() {
    const c = this.map.width / 2;
    return [...this.map.spawns].sort((a, b) => Math.hypot(a.x - c, a.y - c) - Math.hypot(b.x - c, b.y - c))[0];
  }

  private initDestr() {
    this.destr.clear();
    for (const id of allDestructibleIds(this.map)) this.destr.set(id, destructibleMaxHp(this.map, id));
    this.collider.hpOf = (id) => this.destr.get(id) ?? 0;
  }

  /** Put the cast (bots, cars, robots) around a point. */
  arrange(x: number, y: number) {
    this.ax = x;
    this.ay = y;
    const me = this.players[0];
    me.x = x;
    me.y = y;
    me.vehicle = 0;
    me.life = 'alive';
    me.reviveT = 0;
    const [p2, p3, p4, p5] = this.players.slice(1);
    Object.assign(p2, { x: x + 60, y: y - 10, weapon: 'blaster', hp: 64, life: 'alive' });
    Object.assign(p3, { x: x - 50, y: y + 30, life: 'downed', downT: 8, reviveT: 0.4, hp: 0, aim: 2.5 });
    Object.assign(p4, { x: x - 78, y: y + 6, weapon: 'nano', healing: 'p3', aim: 0.6, life: 'alive' });
    Object.assign(p5, { x: x + 30, y: y + 50, weapon: 'blade', protectT: 99, life: 'alive' });
    const free = (dx: number, dy: number) => {
      let px = x + dx;
      let py = y + dy;
      const r = this.collider.resolveCircle(px, py, 12);
      px = r.x;
      py = r.y;
      return [px, py];
    };
    this.vehicles = [];
    const mk = (kind: VehicleKind, dx: number, dy: number, angle: number, color: number, extra: Partial<VehicleState> = {}) => {
      const [px, py] = free(dx, dy);
      this.vehicles.push({
        id: this.nextId++, kind, x: px, y: py, angle, vx: 0, vy: 0, steer: 0, hp: VEHICLES[kind].maxHp, cond: 'ok', burnT: 0,
        seats: Array(VEHICLES[kind].seats).fill(''), skid: false, color, ...extra,
      });
    };
    mk('coupe', 110, 40, 0.2, 1);
    mk('truck', -130, -60, Math.PI / 2, 5);
    mk('bike', 70, 80, -0.6, 3);
    mk('coupe', -120, 90, Math.PI, 2, { cond: 'burning', hp: 0, burnT: 99 });
    mk('coupe', 160, -70, 2.4, 0, { cond: 'wreck', hp: 0 });
    mk('coupe', 0, -120, 0, 4, { seats: ['p2', ''] });
    for (const vs of this.map.vehicleSpawns.slice(0, 12)) {
      this.vehicles.push({
        id: this.nextId++, kind: (['coupe', 'coupe', 'truck', 'bike'] as const)[vs.x % 4], x: vs.x, y: vs.y, angle: vs.angle, vx: 0, vy: 0, steer: 0,
        hp: 999, cond: 'ok', burnT: 0, seats: ['', '', ''], skid: false, color: (vs.y >> 4) % 6,
      });
      const v = this.vehicles[this.vehicles.length - 1];
      v.hp = VEHICLES[v.kind].maxHp;
      v.seats = Array(VEHICLES[v.kind].seats).fill('');
    }
    this.npcs = [];
    const mkN = (kind: NpcState['kind'], dx: number, dy: number, variant: number) => {
      const [px, py] = free(dx, dy);
      this.npcs.push({ id: this.nextId++, kind, x: px, y: py, angle: Math.random() * 6, hp: NPC[kind].maxHp, mode: 'walk', variant });
    };
    for (let i = 0; i < 6; i++) mkN('civ', Math.cos(i) * 90, Math.sin(i * 1.7) * 70, i % 4);
    mkN('drone', 40, -60, 0);
    mkN('drone', -30, -90, 1);
    mkN('enforcer', 90, 20, 0);
    this.projs = [];
  }

  // ------------------------------------------------------------ NetClient

  setIntent(intent: InputIntent) {
    this.intent = intent;
  }

  getRenderState(nowMs: number): RenderState {
    const dt = this.last ? Math.min(0.05, (nowMs - this.last) / 1000) : 0;
    this.last = nowMs;
    if (!this.paused && dt > 0) this.step(dt);
    const me = this.players[0];
    return {
      serverTime: this.time,
      me,
      players: this.players,
      vehicles: this.vehicles,
      npcs: this.npcs,
      projectiles: this.projs,
      pickups: [],
      vaults: [],
    };
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  drainDestrChanges(): [number, number, number][] {
    const c = this.changes;
    this.changes = [];
    return c;
  }

  onMapReset(cb: (map: CityMap) => void) {
    this.resetCbs.push(cb);
  }

  onDisconnect() {}

  newMatch() {
    this.resetMap();
  }

  resetMap() {
    this.map = generateCity((Math.random() * 1e9) | 0);
    this.collider = new CityCollider(this.map);
    this.initDestr();
    this.round++;
    this.changes = [];
    const sp = this.centralSpawn();
    this.arrange(sp.x, sp.y);
    this.events.push({ t: 'mapReset', by: this.myId });
    for (const cb of this.resetCbs) cb(this.map);
  }

  debug_(op: Record<string, unknown>) {
    switch (op.op) {
      case 'teleport':
        this.arrange(op.x as number, op.y as number);
        break;
      case 'damage': {
        const t = op.target;
        if (typeof t === 'number' && t < 100000) this.damage(t, op.amount as number, '');
        break;
      }
      case 'explode':
        this.explode(op.x as number, op.y as number, (op.radius as number) ?? 60, (op.damage as number) ?? 60, '', 'debug');
        break;
      case 'pause':
        this.paused = !!op.on;
        break;
      case 'downMe': {
        const me = this.players[0];
        me.life = 'downed';
        me.downT = 9;
        me.reviveT = 0.6;
        break;
      }
    }
  }

  // ------------------------------------------------------------ toy simulation

  private step(dt: number) {
    this.time += dt;
    const me = this.players[0];
    const it = this.intent;
    this.fireCd -= dt;
    this.swingCd -= dt;
    if (it && me.life !== 'dead') {
      me.aim = it.aim;
      me.weapon = (['blaster', 'blaster', 'blade', 'nano'] as WeaponId[])[it.slot] ?? 'blaster';
      const interactEdge = it.interactPressed || (it.interact && !this.prevInteract);
      this.prevInteract = it.interact;
      if (me.vehicle) {
        const v = this.vehicles.find((q) => q.id === me.vehicle);
        if (!v || interactEdge) {
          if (v) {
            v.seats[0] = '';
            this.events.push({ t: 'exit', vid: v.id, pid: me.id });
            me.x = v.x - Math.sin(v.angle) * 16;
            me.y = v.y + Math.cos(v.angle) * 16;
          }
          me.vehicle = 0;
        } else {
          this.drive(v, it, dt);
          me.x = v.x;
          me.y = v.y;
        }
      } else {
        if (interactEdge) {
          const v = this.vehicles.find((q) => q.cond === 'ok' && Math.hypot(q.x - me.x, q.y - me.y) < 26 && q.seats[0] === '');
          if (v) {
            v.seats[0] = me.id;
            me.vehicle = v.id;
            this.events.push({ t: 'enter', vid: v.id, pid: me.id, seat: 0 });
          }
        }
        if (!me.vehicle) this.walk(me, it, dt);
        if (me.life === 'alive') this.combat(me, it, dt);
      }
    }
    this.scriptBots(dt);
    this.stepNpcs(dt);
    this.stepProjectiles(dt);
    for (const c of this.chain) c.t -= dt;
    for (const c of this.chain.filter((q) => q.t <= 0)) this.explode(c.x, c.y, c.r, c.dmg, '', 'prop');
    this.chain = this.chain.filter((q) => q.t > 0);
  }

  private walk(p: PlayerState, it: InputIntent, dt: number) {
    let mx = it.mx;
    let my = it.my;
    const l = Math.hypot(mx, my);
    if (l > 1) {
      mx /= l;
      my /= l;
    }
    if (it.dodge && p.dodgeT <= 0 && p.life === 'alive') p.dodgeT = 0.18;
    const sprint = it.sprint && p.life === 'alive';
    p.sprinting = sprint && l > 0;
    let speed = p.life === 'downed' ? 18 : sprint ? SPRINT_SPEED : WALK_SPEED;
    if (p.dodgeT > 0) {
      p.dodgeT -= dt;
      speed = 300;
      if (l === 0) {
        mx = Math.cos(p.aim);
        my = Math.sin(p.aim);
      }
    }
    p.vx = mx * speed;
    p.vy = my * speed;
    const r = this.collider.moveCircle(p.x, p.y, 6, p.vx * dt, p.vy * dt);
    p.x = r.x;
    p.y = r.y;
  }

  private drive(v: VehicleState, it: InputIntent, dt: number) {
    const s = VEHICLES[v.kind];
    const throttle = -it.my;
    let fwd = v.vx * Math.cos(v.angle) + v.vy * Math.sin(v.angle);
    fwd += throttle * (throttle > 0 ? s.accel : s.accel * 1.4) * dt;
    fwd -= fwd * s.drag * dt;
    fwd = Math.max(-s.reverse, Math.min(s.maxSpeed, fwd));
    v.steer += (it.mx - v.steer) * Math.min(1, dt * 10);
    v.angle += v.steer * s.turn * dt * Math.min(1, Math.abs(fwd) / 60) * Math.sign(fwd || 1) * (it.handbrake ? 1.5 : 1);
    if (it.handbrake) fwd *= 1 - dt * 1.5;
    v.vx = Math.cos(v.angle) * fwd;
    v.vy = Math.sin(v.angle) * fwd;
    v.skid = (it.handbrake && Math.abs(fwd) > 40) || (Math.abs(v.steer) > 0.7 && Math.abs(fwd) > 150);
    const r = this.collider.moveCircle(v.x, v.y, s.radius, v.vx * dt, v.vy * dt);
    if (r.hit && Math.abs(fwd) > 90) this.events.push({ t: 'crash', vid: v.id, x: r.x, y: r.y, speed: Math.abs(fwd) });
    if (r.hit) {
      v.vx *= 0.3;
      v.vy *= 0.3;
    }
    v.x = r.x;
    v.y = r.y;
    if (it.horn) this.events.push({ t: 'horn', vid: v.id, x: v.x, y: v.y });
  }

  private combat(p: PlayerState, it: InputIntent, dt: number) {
    void dt;
    if (it.reload && p.ammo < 16) p.reloadT = WEAPONS.blaster.reload;
    if (p.reloadT > 0) {
      p.reloadT -= dt;
      if (p.reloadT <= 0) p.ammo = 16;
    }
    if (it.fire && p.weapon === 'blaster' && this.fireCd <= 0 && p.ammo > 0 && p.reloadT <= 0) {
      this.fireCd = WEAPONS.blaster.fireInterval;
      p.ammo--;
      if (p.ammo === 0) p.reloadT = WEAPONS.blaster.reload;
      this.shoot(p.id, p.x, p.y, p.aim, 'bolt');
    }
    if ((it.melee || (it.fire && p.weapon === 'blade')) && this.swingCd <= 0) {
      this.swingCd = WEAPONS.blade.cooldown;
      this.events.push({ t: 'swing', by: p.id, x: p.x, y: p.y, a: p.aim });
      for (const n of this.npcs) if (Math.hypot(n.x - p.x, n.y - p.y) < 24) this.hitNpc(n, 28, p.id, 'blade');
    }
    if (it.grenade) {
      const proj: FakeProj = {
        id: this.nextId++, kind: 'grenade', x: p.x, y: p.y, vx: Math.cos(p.aim) * GRENADE.speed, vy: Math.sin(p.aim) * GRENADE.speed,
        z: 4, owner: p.id, life: GRENADE.fuse, vz: 110, dmg: GRENADE.damage,
      };
      this.projs.push(proj);
      this.events.push({ t: 'throw', by: p.id, x: p.x, y: p.y, a: p.aim });
    }
  }

  private shoot(by: string | number, x: number, y: number, a: number, kind: 'bolt' | 'npcBolt') {
    const sp = kind === 'bolt' ? WEAPONS.blaster.speed : NPC.drone.boltSpeed;
    this.projs.push({ id: this.nextId++, kind, x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, z: 0, owner: by, life: 0.8, vz: 0, dmg: 11 });
    this.events.push({ t: 'shot', by, x, y, a, weapon: kind === 'bolt' ? 'blaster' : 'npcBolt' });
  }

  private scriptBots(dt: number) {
    this.script += dt;
    const t = this.script;
    const [, p2, p3, p4, p5] = this.players;
    const me = this.players[0];
    // p2 strafes and shoots at the drones
    const px = this.ax + 60 + Math.cos(t * 0.8) * 30;
    const py = this.ay - 10 + Math.sin(t * 0.8) * 20;
    p2.vx = (px - p2.x) / dt;
    p2.vy = (py - p2.y) / dt;
    p2.x = px;
    p2.y = py;
    const drone = this.npcs.find((n) => n.kind === 'drone' && n.mode !== 'dead');
    p2.aim = drone ? Math.atan2(drone.y - p2.y, drone.x - p2.x) : t;
    if (Math.floor(t * 4) !== Math.floor((t - dt) * 4) && Math.floor(t) % 3 !== 0) this.shoot(p2.id, p2.x, p2.y, p2.aim + (Math.random() - 0.5) * 0.1, 'bolt');
    // p3 downed being revived by p4
    p3.reviveT = (t * 0.25) % 1;
    p3.downT = DOWNED_BLEED_TIME - ((t * 0.5) % DOWNED_BLEED_TIME);
    p4.aim = Math.atan2(p3.y - p4.y, p3.x - p4.x);
    // p5 dashes back and forth with the blade
    const ph = t % 2.4;
    p5.dodgeT = ph < 0.2 ? 0.1 : 0;
    const dir = Math.floor(t / 2.4) % 2 ? 1 : -1;
    if (p5.dodgeT > 0) p5.x += dir * 300 * dt;
    else p5.x += dir * -20 * dt;
    p5.aim = dir > 0 ? 0 : Math.PI;
    if (ph > 1.2 && ph - dt <= 1.2) this.events.push({ t: 'swing', by: p5.id, x: p5.x, y: p5.y, a: p5.aim });
    if (me.vehicle === 0 && me.life === 'downed') {
      me.reviveT = (t * 0.3) % 1;
    }
    // a driven coupe circles the block
    const car = this.vehicles.find((v) => v.seats[0] === 'p2' || v.seats.includes('p2'));
    if (car) {
      const a = t * 0.5;
      const nx = this.ax + Math.cos(a) * 140;
      const ny = this.ay - 40 + Math.sin(a) * 90;
      car.vx = (nx - car.x) / dt;
      car.vy = (ny - car.y) / dt;
      car.angle = Math.atan2(car.vy, car.vx);
      car.steer = 0.6;
      car.skid = Math.sin(t * 0.7) > 0.3;
      car.x = nx;
      car.y = ny;
    }
  }

  private stepNpcs(dt: number) {
    const me = this.players[0];
    for (const n of this.npcs) {
      if (n.mode === 'dead') continue;
      const spec = NPC[n.kind];
      if (n.kind === 'drone') {
        const a = this.script * 0.6 + n.id;
        n.x = this.ax + Math.cos(a) * 80;
        n.y = this.ay - 40 + Math.sin(a) * 50;
        n.angle = Math.atan2(me.y - n.y, me.x - n.x);
        n.mode = 'chase';
        if (Math.random() < dt * 0.7) this.shoot(n.id, n.x, n.y, n.angle, 'npcBolt');
        continue;
      }
      if (Math.random() < dt * 0.6) n.angle += (Math.random() - 0.5) * 2;
      const sp = n.kind === 'enforcer' ? spec.speed * 0.6 : spec.speed;
      const r = this.collider.moveCircle(n.x, n.y, spec.radius, Math.cos(n.angle) * sp * dt, Math.sin(n.angle) * sp * dt);
      if (r.hit) n.angle += Math.PI * 0.7;
      // stay near the anchor
      if (Math.hypot(r.x - this.ax, r.y - this.ay) > 160) n.angle = Math.atan2(this.ay - r.y, this.ax - r.x);
      n.x = r.x;
      n.y = r.y;
      if (n.kind === 'enforcer' && Math.random() < dt * 0.5) this.events.push({ t: 'swing', by: n.id, x: n.x, y: n.y, a: n.angle });
    }
  }

  private hitNpc(n: NpcState, dmg: number, by: string | number, cause: 'blaster' | 'blade' | 'explosion') {
    n.hp -= dmg;
    this.events.push({ t: 'hit', target: n.id, kind: 'npc', x: n.x, y: n.y, dmg, by, cause });
    if (n.hp <= 0) {
      this.events.push({ t: 'npcKill', id: n.id, kind: n.kind, by, x: n.x, y: n.y });
      const idx = this.npcs.indexOf(n);
      this.npcs.splice(idx, 1);
      // respawn later somewhere around
      setTimeout(() => {
        this.npcs.push({ ...n, id: this.nextId++, hp: NPC[n.kind].maxHp, x: this.ax + (Math.random() - 0.5) * 200, y: this.ay + (Math.random() - 0.5) * 160, mode: 'walk' });
      }, 4000);
    }
  }

  private stepProjectiles(dt: number) {
    const keep: FakeProj[] = [];
    for (const p of this.projs) {
      p.life -= dt;
      const nx = p.x + p.vx * dt;
      const ny = p.y + p.vy * dt;
      if (p.kind === 'grenade') {
        p.vz -= 260 * dt;
        p.z += p.vz * dt;
        if (p.z < 0) {
          p.z = 0;
          p.vz = -p.vz * 0.35;
          p.vx *= 0.6;
          p.vy *= 0.6;
        }
        const r = this.collider.moveCircle(p.x, p.y, 2, p.vx * dt, p.vy * dt);
        if (r.hit) {
          p.vx = -p.vx * 0.4;
          p.vy = -p.vy * 0.4;
        }
        p.x = r.x;
        p.y = r.y;
        if (p.life <= 0) {
          this.explode(p.x, p.y, GRENADE.radius, GRENADE.damage, p.owner as string, 'grenade');
          continue;
        }
        keep.push(p);
        continue;
      }
      const hit = this.collider.raycast(p.x, p.y, nx, ny, 1);
      if (hit) {
        this.events.push({ t: 'hit', target: hit.id, kind: hit.id >= PROP_ID_MIN ? 'prop' : 'building', x: hit.x, y: hit.y, dmg: p.dmg, by: p.owner, cause: 'blaster' });
        this.damage(hit.id, p.dmg, p.owner as string);
        continue;
      }
      let consumed = false;
      if (p.kind === 'bolt') {
        for (const n of this.npcs)
          if (n.mode !== 'dead' && Math.hypot(n.x - nx, n.y - ny) < NPC[n.kind].radius + 2) {
            this.hitNpc(n, p.dmg, p.owner, 'blaster');
            consumed = true;
            break;
          }
      } else {
        for (const pl of this.players)
          if (pl.life === 'alive' && pl.vehicle === 0 && Math.hypot(pl.x - nx, pl.y - ny) < 7) {
            this.events.push({ t: 'hit', target: pl.id, kind: 'player', x: nx, y: ny, dmg: 7, by: p.owner, cause: 'npc' });
            consumed = true;
            break;
          }
      }
      if (consumed || p.life <= 0) continue;
      p.x = nx;
      p.y = ny;
      keep.push(p);
    }
    this.projs = keep;
  }

  private explode(x: number, y: number, r: number, dmg: number, by: string, source: 'grenade' | 'prop' | 'debug') {
    this.events.push({ t: 'explosion', x, y, r, by, source });
    const ids = this.collider.query(x - r, y - r, x + r, y + r);
    for (const id of ids) {
      let d: number;
      if (id >= PROP_ID_MIN) {
        const p = this.map.props[id - PROP_ID_MIN];
        d = Math.hypot(p.x - x, p.y - y);
      } else {
        const b = this.map.buildings[id - BUILDING_ID_MIN];
        const cx = Math.max(b.x, Math.min(x, b.x + b.w));
        const cy = Math.max(b.y, Math.min(y, b.y + b.h));
        d = Math.hypot(cx - x, cy - y);
      }
      if (d < r) this.damage(id, dmg * (1 - d / r) * (id < PROP_ID_MIN ? 2.5 : 1), by);
    }
    // non-solid props (benches) too
    for (const p of this.map.props)
      if (!PROP_SPECS[p.kind].solid && Math.hypot(p.x - x, p.y - y) < r) this.damage(p.id, dmg, by);
    for (const n of [...this.npcs]) if (Math.hypot(n.x - x, n.y - y) < r) this.hitNpc(n, dmg, by, 'explosion');
    for (const v of this.vehicles)
      if (v.cond === 'ok' && Math.hypot(v.x - x, v.y - y) < r) {
        v.hp -= dmg;
        if (v.hp <= 0) {
          v.cond = 'burning';
          this.events.push({ t: 'vehicleBurning', vid: v.id, x: v.x, y: v.y });
        }
      }
  }

  private damage(id: number, amount: number, by: string) {
    const old = this.destr.get(id) ?? 0;
    if (old <= 0) return;
    const hp = Math.max(0, old - amount);
    this.destr.set(id, hp);
    this.changes.push([id, hp, old]);
    if (id >= PROP_ID_MIN) {
      if (hp <= 0) {
        const p = this.map.props[id - PROP_ID_MIN];
        this.events.push({ t: 'propDestroyed', id, x: p.x, y: p.y, by });
        const ex = PROP_SPECS[p.kind].explosive;
        if (ex) this.chain.push({ t: CHAIN_DELAY, x: p.x, y: p.y, r: ex.radius, dmg: ex.damage });
      }
    } else {
      const b = this.map.buildings[id - BUILDING_ID_MIN];
      const s0 = buildingStage(old, b.maxHp);
      const s1 = buildingStage(hp, b.maxHp);
      if (s1 !== s0) {
        this.events.push({ t: 'buildingStage', id, stage: s1, x: b.x + b.w / 2, y: b.y + b.h / 2 });
        if (s1 === 3) {
          this.events.push({ t: 'buildingDestroyed', id, x: b.x + b.w / 2, y: b.y + b.h / 2, by });
          this.events.push({ t: 'explosion', x: b.x + b.w / 2, y: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, by, source: 'building' });
        }
      }
    }
  }
}
