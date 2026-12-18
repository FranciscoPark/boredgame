// The authoritative world: owns entities, runs the fixed tick in the order documented in
// ./types.ts and builds snapshots. Transport-free: rooms.ts feeds inputs and ships the output.
// Owner: agent "engine-net".
import {
  GRENADE,
  NPC,
  PLAYER_COLORS,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  SNAPSHOT_EVERY,
  STAMINA_MAX,
  VEHICLES,
  WEAPONS,
} from '../../shared/constants.ts';
import { DYNAMIC_ID_MIN, allDestructibleIds, generateCity, type CityMap } from '../../shared/map.ts';
import { stepCharacter } from '../../shared/movement.ts';
import { CityCollider } from '../../shared/physics.ts';
import type { DebugMsg, GameEvent, MapResetMsg } from '../../shared/protocol.ts';
import { BTN, type DestructibleHp, type EntityId, type InputFrame, type PlayerId, type VehicleKind } from '../../shared/types.ts';
import { log, logErrorLimited } from '../log.ts';
import * as combat from './combat.ts';
import * as destruction from './destruction.ts';
import * as npc from './npc.ts';
import * as vehicles from './vehicles.ts';
import { RoundSystem } from './round.ts';
import * as pickups from './pickups.ts';
import * as disasters from './disasters.ts';
import * as zone from './zone.ts';
import * as heli from './heli.ts';
import * as weather from './weather.ts';
import type { WeatherKind } from '../../shared/types.ts';
import * as emotes from './emotes.ts';
import * as vaults from './vaults.ts';
import * as rampage from './rampage.ts';
import { ROUND } from './round.ts';
import type {
  CombatModule,
  DestructionModule,
  NpcModule,
  ServerNpc,
  ServerPickup,
  ServerPlayer,
  ServerProjectile,
  ServerVehicle,
  VehiclesModule,
  World as WorldApi,
} from './types.ts';

// compile-time check that the gameplay files keep the agreed signatures
const _sig: [CombatModule, VehiclesModule, DestructionModule, NpcModule] = [combat, vehicles, destruction, npc];
void _sig;

/** Frames kept queued per player (jitter buffer); more are dropped so input delay stays ~1-2 ticks. */
const INPUT_BACKLOG = 2;
/** Ticks without any input after which a player's input goes neutral. */
const INPUT_STALE_TICKS = 6;
const EDGE_BITS = BTN.DODGE | BTN.MELEE | BTN.GRENADE | BTN.RELOAD | BTN.INTERACT_PRESSED | BTN.HORN | BTN.EMOTE;
export const MAX_QUEUE = 6;
const TAU = Math.PI * 2;

export function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const ANGLE_KEYS = new Set(['aim', 'angle', 'a']);
/** JSON replacer: positions 0.1, angles wrapped + 0.01, other floats 0.01, non-finite -> 0. */
function roundReplacer(key: string, v: unknown): unknown {
  if (typeof v !== 'number') return v;
  if (!Number.isFinite(v)) return 0;
  if (Number.isInteger(v)) return v;
  if (key === 'x' || key === 'y') return r1(v);
  if (ANGLE_KEYS.has(key)) return r2(wrapAngle(v));
  return r2(v);
}

function pickPlayer(p: ServerPlayer) {
  return {
    id: p.id, name: p.name, color: p.color, x: p.x, y: p.y, vx: p.vx, vy: p.vy, aim: p.aim, hp: p.hp, life: p.life,
    downHp: p.downHp, downT: p.downT, respawnT: p.respawnT, protectT: p.protectT, stamina: p.stamina, sprinting: p.sprinting,
    dodgeT: p.dodgeT, weapon: p.weapon, ammo: p.ammo, reloadT: p.reloadT, grenades: p.grenades, grenadeT: p.grenadeT,
    vehicle: p.vehicle, seat: p.seat, reviveT: p.reviveT, healing: p.healing, kills: p.kills, deaths: p.deaths,
    revives: p.revives, chaos: p.chaos, score: p.score, host: p.host,
    special: p.special, specialAmmo: p.specialAmmo, dmgUp: p.dmgUp, speedUp: p.speedUp, armor: p.armor, streak: p.streak, air: p.air ?? 0, rampage: Math.round((p.rampage ?? 0) * 10) / 10,
    ...(p.chicken ? { chicken: true } : {}),
    ...(p.heli ? { heli: p.heli } : {}),
    ...(p.carried ? { carried: p.carried } : {}),
    ...((p.lift ?? 0) > 0 ? { lift: Math.round((p.lift ?? 0) * 100) / 100 } : {}),
  };
}
function pickVehicle(v: ServerVehicle) {
  return {
    id: v.id, kind: v.kind, x: v.x, y: v.y, angle: v.angle, vx: v.vx, vy: v.vy, steer: v.steer, hp: v.hp, cond: v.cond,
    burnT: v.burnT, seats: v.seats, skid: v.skid, color: v.color, air: v.air ?? 0, spin: v.spin ?? 0,
    ...(v.carried ? { carried: v.carried } : {}),
    ...((v.lift ?? 0) > 0 ? { lift: Math.round((v.lift ?? 0) * 100) / 100 } : {}),
  };
}
function pickNpc(n: ServerNpc) {
  return {
    id: n.id, kind: n.kind, x: n.x, y: n.y, angle: n.angle, hp: n.hp, mode: n.mode, variant: n.variant,
    ...(n.carried ? { carried: n.carried } : {}),
    ...((n.lift ?? 0) > 0 ? { lift: Math.round((n.lift ?? 0) * 100) / 100 } : {}),
  };
}
function pickProjectile(q: ServerProjectile) {
  return { id: q.id, kind: q.kind, x: q.x, y: q.y, vx: q.vx, vy: q.vy, z: q.z, owner: q.owner };
}

export interface SnapshotParts {
  /** `head + ack + tail` is the full SnapshotMsg JSON for one client. */
  head: string;
  tail: string;
  /** Raw parts, for a client that missed earlier snapshots (see catchUpSnapshot). */
  body: Record<string, unknown> & { events: GameEvent[] };
}

export interface WorldOptions {
  debug: boolean;
  seed?: number;
  label?: string; // for logs (room code)
  /** Force every round's weather (tests). Default: env CW_WEATHER if set, else random per round. */
  weather?: WeatherKind;
}

const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'rain', 'snow', 'fog', 'storm'];
function forcedWeather(opt?: WeatherKind): WeatherKind | undefined {
  const k = opt ?? (process.env.CW_WEATHER as WeatherKind | undefined);
  return k && WEATHER_KINDS.includes(k) ? k : undefined;
}

export class World implements WorldApi {
  /** Weather forced for every round (tests / CW_WEATHER), else random. */
  private forcedWeather: WeatherKind | undefined;
  map: CityMap;
  collider: CityCollider;
  time = 0;
  tick = 0;
  readonly debug: boolean;
  seed: number;
  round = 1;
  readonly label: string;

  players = new Map<PlayerId, ServerPlayer>();
  vehicles = new Map<EntityId, ServerVehicle>();
  npcs = new Map<EntityId, ServerNpc>();
  projectiles = new Map<EntityId, ServerProjectile>();
  pickups = new Map<EntityId, ServerPickup>();
  readonly destr = new Map<number, number>();

  private idCounter = DYNAMIC_ID_MIN;
  private playerCounter = 0;
  private events: GameEvent[] = [];
  private dirty = new Set<number>();
  private queues = new Map<PlayerId, InputFrame[]>();
  private acks = new Map<PlayerId, number>();
  /** Score-competition rounds; listens to every emitted event. */
  readonly rounds: RoundSystem;
  /** Set when a round's results phase is over: rooms.ts performs the reset and broadcasts it. */
  autoResetPending = false;

  constructor(opts: WorldOptions) {
    this.debug = opts.debug;
    this.label = opts.label ?? '';
    this.seed = opts.seed ?? World.randomSeed();
    this.forcedWeather = forcedWeather(opts.weather);
    this.map = generateCity(this.seed);
    this.collider = this.makeCollider(this.map);
    this.rounds = new RoundSystem(this);
    this.initModules();
  }

  static randomSeed(): number {
    return (Math.random() * 0x7fffffff) >>> 0 || 1;
  }

  rng(): number {
    return Math.random();
  }

  private makeCollider(map: CityMap): CityCollider {
    const c = new CityCollider(map);
    c.hpOf = (id) => this.destr.get(id) ?? 0;
    return c;
  }

  /** Run one gameplay call; an exception is logged (rate-limited) instead of killing the loop. */
  private safe(name: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      logErrorLimited(`${this.label}:${name}`, 5000, `[room ${this.label}] ${name} threw:`, err instanceof Error ? err.stack ?? err.message : err);
    }
  }

  private initModules(): void {
    this.destr.clear();
    // default to full hp so the collider works even if initDestructibles misbehaves
    for (const id of allDestructibleIds(this.map)) this.destr.set(id, 1);
    this.safe('destruction.initDestructibles', () => destruction.initDestructibles(this));
    this.safe('vehicles.spawnInitialVehicles', () => vehicles.spawnInitialVehicles(this));
    this.safe('npc.spawnInitialNpcs', () => npc.spawnInitialNpcs(this));
    this.safe('pickups.initPickups', () => pickups.initPickups(this));
    this.safe('vaults.reset', () => vaults.resetVaults(this));
    this.safe('rampage.reset', () => rampage.resetRampage(this));
    this.safe('disasters.reset', () => disasters.resetDisasters(this, ROUND.seconds));
    this.safe('zone.reset', () => zone.resetZone(this));
    this.safe('heli.reset', () => heli.resetHelis(this));
    this.safe('weather.reset', () => weather.resetWeather(this, this.forcedWeather));
    this.dirty.clear(); // clients get the full list in welcome / mapReset
  }

  // ---------------- World API ----------------

  /** RoundHost: the round system drops a victim's coins through this. */
  dropCoins(x: number, y: number, value: number): void {
    pickups.dropCoins(this, x, y, value);
  }

  nextId(): EntityId {
    return this.idCounter++;
  }

  emit(ev: GameEvent): void {
    this.events.push(ev);
    if (this.events.length > 4000) this.events.splice(0, this.events.length - 4000);
    // rampage first: ending one with a kill emits the 'rampage' end the round pays the bonus for
    if (this.rounds) this.safe('rampage.onEvent', () => rampage.onRampageEvent(this, ev));
    // rounds is undefined only while the constructor is still running
    if (this.rounds) this.safe('rounds.onEvent', () => this.rounds.onEvent(ev));
  }

  setDestructibleHp(id: number, hp: number): void {
    if (!Number.isFinite(hp)) return;
    if (this.destr.get(id) === hp) return;
    this.destr.set(id, hp);
    this.dirty.add(id);
  }

  playersNear(x: number, y: number, r: number): ServerPlayer[] {
    const out: ServerPlayer[] = [];
    const r2_ = r * r;
    for (const p of this.players.values()) {
      if (p.life === 'dead') continue;
      const dx = p.x - x;
      const dy = p.y - y;
      if (dx * dx + dy * dy <= r2_) out.push(p);
    }
    return out;
  }

  findFreeSpot(x: number, y: number, r: number): { x: number; y: number } {
    if (!Number.isFinite(x)) x = this.map.width / 2;
    if (!Number.isFinite(y)) y = this.map.height / 2;
    if (!Number.isFinite(r) || r <= 0) r = PLAYER_RADIUS;
    const free = (px: number, py: number) => this.collider.resolveCircle(px, py, r).hit === null;
    if (free(x, y)) return { x, y };
    const step = Math.max(4, r);
    for (let ring = 1; ring <= 60; ring++) {
      const rad = ring * step;
      const n = Math.max(8, Math.ceil((TAU * rad) / step));
      const off = ring * 0.37; // rotate each ring a bit
      for (let i = 0; i < n; i++) {
        const a = off + (i / n) * TAU;
        const px = x + Math.cos(a) * rad;
        const py = y + Math.sin(a) * rad;
        if (free(px, py)) return { x: px, y: py };
      }
    }
    const res = this.collider.resolveCircle(x, y, r);
    return { x: res.x, y: res.y };
  }

  pickSpawnPoint(): { x: number; y: number } {
    // last-minute zone: nobody respawns outside it
    if (this.rounds?.phase === 'play') {
      const z = zone.spawnInside(this, this.rounds.left);
      if (z) return z;
    }
    const spawns = this.map.spawns;
    if (!spawns.length) return this.findFreeSpot(this.map.width / 2, this.map.height / 2, PLAYER_RADIUS);
    const living = [...this.players.values()].filter((p) => p.life !== 'dead');
    let best = spawns[Math.floor(this.rng() * spawns.length)];
    if (living.length) {
      let bestScore = -Infinity;
      for (const s of spawns) {
        let d = Infinity;
        for (const p of living) d = Math.min(d, Math.hypot(p.x - s.x, p.y - s.y));
        const score = Math.min(d, 900) + this.rng() * 160;
        if (score > bestScore) { bestScore = score; best = s; }
      }
    }
    return this.findFreeSpot(best.x, best.y, PLAYER_RADIUS);
  }

  // ---------------- players ----------------

  addPlayer(name: string): ServerPlayer {
    const used = new Set([...this.players.values()].map((p) => p.color));
    let color = 0;
    while (used.has(color) && color < PLAYER_COLORS.length - 1) color++;
    const id = `p${++this.playerCounter}`;
    const p: ServerPlayer = {
      id, name, color, x: this.map.width / 2, y: this.map.height / 2, vx: 0, vy: 0, aim: 0,
      hp: PLAYER_MAX_HP, life: 'alive', downHp: 0, downT: 0, respawnT: 0, protectT: 0,
      stamina: STAMINA_MAX, sprinting: false, dodgeT: 0,
      weapon: 'blaster', ammo: WEAPONS.blaster.mag, reloadT: 0, grenades: GRENADE.maxCharges, grenadeT: 0,
      vehicle: 0, seat: 0, reviveT: 0, healing: '', kills: 0, deaths: 0, revives: 0, chaos: 0, score: 0, special: '', specialAmmo: 0, dmgUp: 0, speedUp: 0, armor: 0, streak: 0, rampage: 0, host: false,
      input: { seq: 0, mx: 0, my: 0, aim: 0, b: 0, slot: 1 },
      prevButtons: 0, dodgeCd: 0, dodgeDx: 0, dodgeDy: 0,
      fireCd: 0, meleeCd: 0, lastAttacker: '', lastAttackerAt: -999, scratch: {},
    };
    this.players.set(id, p);
    this.queues.set(id, []);
    this.acks.set(id, 0);
    this.safe('combat.respawnPlayer', () => combat.respawnPlayer(this, p));
    this.safe('rounds.addPlayer', () => this.rounds.addPlayer(id));
    this.emit({ t: 'join', id, name });
    return p;
  }

  removePlayer(id: PlayerId): void {
    const p = this.players.get(id);
    if (!p) return;
    this.safe('vehicles.ejectPlayer', () => vehicles.ejectPlayer(this, p));
    // drop references other systems may hold
    for (const v of this.vehicles.values()) {
      for (let i = 0; i < v.seats.length; i++) if (v.seats[i] === id) v.seats[i] = '';
    }
    for (const q of this.players.values()) if (q.healing === id) q.healing = '';
    this.players.delete(id);
    this.safe('rounds.removePlayer', () => this.rounds.removePlayer(id));
    this.queues.delete(id);
    this.acks.delete(id);
    this.emit({ t: 'leave', id, name: p.name });
  }

  setHost(id: PlayerId, announce: boolean): void {
    for (const p of this.players.values()) p.host = p.id === id;
    if (announce && this.players.has(id)) this.emit({ t: 'host', id });
  }

  /** Queue already-validated frames (seq strictly increasing). Oldest dropped beyond MAX_QUEUE. */
  queueInputs(id: PlayerId, frames: InputFrame[]): void {
    const q = this.queues.get(id);
    if (!q) return;
    for (const f of frames) {
      q.push(f);
      if (q.length > MAX_QUEUE) {
        const dropped = q.shift()!;
        // keep one-shot presses from a dropped frame
        q[0].b |= dropped.b & EDGE_BITS;
      }
    }
  }

  ackOf(id: PlayerId): number {
    return this.acks.get(id) ?? 0;
  }

  // ---------------- tick ----------------

  /** Advance one fixed tick. Returns snapshot parts on snapshot ticks, else null. */
  step(dt: number): SnapshotParts | null {
    this.tick++;
    this.time += dt;

    // 1. inputs
    for (const p of this.players.values()) {
      const q = this.queues.get(p.id);
      p.prevButtons = p.input.b;
      // keep the queue near empty: a client sending a little faster than 30 Hz would otherwise keep it
      // full and add a standing ~200 ms input delay. Surplus frames are dropped, their presses kept.
      while (q && q.length > INPUT_BACKLOG) {
        const old = q.shift()!;
        q[0].b |= old.b & EDGE_BITS;
      }
      const f = q && q.length ? q.shift()! : null;
      if (f) {
        p.input = f;
        this.acks.set(p.id, f.seq);
        p.scratch.inputGap = 0;
      } else {
        // no frame this tick: repeat the last one briefly (network jitter), then go neutral so a
        // hidden tab or a stalled client does not keep running and shooting
        p.scratch.inputGap = (p.scratch.inputGap ?? 0) + 1;
        p.input = p.scratch.inputGap > INPUT_STALE_TICKS ? { ...p.input, mx: 0, my: 0, b: 0 } : { ...p.input, b: p.input.b & ~EDGE_BITS };
      }
      if (p.life !== 'dead') p.aim = p.input.aim;
    }

    // 2. enter / exit (the claw helicopter first: it consumes the keys it uses)
    for (const p of this.players.values()) this.safe('heli.handleHeliInput', () => heli.handleHeliInput(this, p));
    for (const p of this.players.values()) this.safe('vehicles.handleEnterExit', () => vehicles.handleEnterExit(this, p));

    // 3. on-foot movement
    for (const p of this.players.values()) {
      if (p.vehicle !== 0 || p.life === 'dead' || heli.playerHeld(p)) continue;
      this.safe('movement', () => {
        p.grip = weather.footGrip(this); // the same rounded value the clients predict with
        stepCharacter(p, p.input, dt, this.collider, p.life === 'downed');
        if ((p.impact ?? 0) > 0 && p.dodgeT <= 0) weather.slipImpact(this, p, p.impact ?? 0);
      });
    }

    // 4. player actions
    for (const p of this.players.values()) this.safe('combat.updatePlayerActions', () => combat.updatePlayerActions(this, p, dt));
    // 5..9
    this.safe('vehicles.updateVehicles', () => vehicles.updateVehicles(this, dt));
    this.safe('npc.updateNpcs', () => npc.updateNpcs(this, dt));
    this.safe('heli.updateHelis', () => heli.updateHelis(this, dt));
    this.safe('combat.updateProjectiles', () => combat.updateProjectiles(this, dt));
    this.safe('destruction.updateDestruction', () => destruction.updateDestruction(this, dt));
    this.safe('combat.updateLife', () => combat.updateLife(this, dt));

    this.safe('pickups.updatePickups', () => pickups.updatePickups(this, dt));
    this.safe('emotes.updateEmotes', () => emotes.updateEmotes(this, dt));
    this.safe('vaults.update', () => vaults.updateVaults(this, dt));
    this.safe('rampage.update', () => rampage.updateRampage(this, dt));

    // 9b. round clock, bounty, results, automatic reset request
    // no new disaster once the last-minute zone is about to be announced
    this.safe('disasters.update', () => disasters.updateDisasters(this, dt, ROUND.seconds - this.rounds.left, this.rounds.phase === 'play' && this.rounds.left > zone.ZONE_WINDOW + 2, this.rounds.leader));
    this.safe('zone.update', () => zone.updateZone(this, dt, this.rounds.left, this.rounds.phase === 'play', this.rounds.leader));
    this.safe('weather.update', () => weather.updateWeather(this, dt, this.rounds.phase === 'play'));
    this.safe('rounds.update', () => {
      if (this.rounds.update(dt)) this.autoResetPending = true;
    });

    // 10. separation
    this.safe('separate', () => this.separate());
    this.sanitizeEntities();

    // 11. snapshot
    if (this.tick % SNAPSHOT_EVERY === 0) return this.buildSnapshot();
    return null;
  }

  /** Guard against NaN/Infinity leaking out of any system: fix players, drop broken entities. */
  private sanitizeEntities(): void {
    const ok = (o: { x: number; y: number }) => Number.isFinite(o.x) && Number.isFinite(o.y);
    for (const p of this.players.values()) {
      if (ok(p) && Number.isFinite(p.vx) && Number.isFinite(p.vy)) continue;
      logErrorLimited(`${this.label}:nan-player`, 5000, `[room ${this.label}] non-finite player state for ${p.id}; relocating`);
      const s = this.pickSpawnPoint();
      p.x = s.x; p.y = s.y; p.vx = 0; p.vy = 0;
    }
    for (const [id, v] of this.vehicles) {
      if (ok(v) && Number.isFinite(v.angle)) continue;
      logErrorLimited(`${this.label}:nan-vehicle`, 5000, `[room ${this.label}] non-finite vehicle ${id} (${v.kind}); removed`);
      for (const p of this.players.values()) if (p.vehicle === id) { p.vehicle = 0; p.seat = 0; }
      this.vehicles.delete(id);
    }
    for (const [id, n] of this.npcs) if (!ok(n)) this.npcs.delete(id);
    for (const [id, q] of this.projectiles) if (!ok(q)) this.projectiles.delete(id);
  }

  private separate(): void {
    const bodies: { o: { x: number; y: number }; r: number; moved: boolean }[] = [];
    for (const p of this.players.values()) if (p.vehicle === 0 && p.life !== 'dead' && !heli.playerHeld(p)) bodies.push({ o: p, r: PLAYER_RADIUS, moved: false });
    for (const n of this.npcs.values()) if (n.mode !== 'dead' && !heli.npcHeld(n)) bodies.push({ o: n, r: NPC[n.kind]?.radius ?? 6, moved: false });
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const dx = b.o.x - a.o.x;
        const dy = b.o.y - a.o.y;
        const min = a.r + b.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let d = Math.sqrt(d2);
        let nx = 1;
        let ny = 0;
        if (d > 1e-4) { nx = dx / d; ny = dy / d; } else { d = 0; const ang = ((i * 7 + j * 13) % 16) / 16 * TAU; nx = Math.cos(ang); ny = Math.sin(ang); }
        const push = (min - d) / 2;
        a.o.x -= nx * push; a.o.y -= ny * push;
        b.o.x += nx * push; b.o.y += ny * push;
        a.moved = b.moved = true;
      }
    }
    for (const b of bodies) {
      if (!b.moved) continue;
      const res = this.collider.resolveCircle(b.o.x, b.o.y, b.r);
      b.o.x = res.x;
      b.o.y = res.y;
    }
  }

  buildSnapshot(): SnapshotParts {
    const destr: DestructibleHp[] = [];
    for (const id of this.dirty) destr.push([id, this.destr.get(id) ?? 0]);
    this.dirty.clear();
    const body = {
      players: [...this.players.values()].map(pickPlayer),
      vehicles: [...this.vehicles.values()].map(pickVehicle),
      npcs: [...this.npcs.values()].map(pickNpc),
      projectiles: [...this.projectiles.values()].map(pickProjectile),
      destr,
      events: this.events,
      round: { ...this.rounds.info(this.round), disaster: disasters.disasterInfo(this), zone: zone.zoneInfo(this, this.rounds.left), weather: weather.weatherInfo(this) },
      vaults: vaults.vaultInfo(this),
      helis: heli.heliInfo(this),
      pickups: [...this.pickups.values()].map((k) => (k.kind === 'coin' || k.kind === 'capsuleDrop' ? { id: k.id, kind: k.kind, x: k.x, y: k.y, value: k.value } : { id: k.id, kind: k.kind, x: k.x, y: k.y })),
    };
    const json = JSON.stringify(body, roundReplacer);
    this.events = [];
    return {
      head: `{"type":"snapshot","tick":${this.tick},"time":${r2(this.time)},"ack":`,
      tail: ',' + json.slice(1),
      body,
    };
  }

  /** A snapshot for a client that skipped some: every destructible's hp plus the events it missed. */
  catchUpSnapshot(parts: SnapshotParts, ack: number, missed: GameEvent[]): string {
    const body = { ...parts.body, destr: this.destrList(), events: [...missed, ...parts.body.events] };
    return parts.head + ack + ',' + JSON.stringify(body, roundReplacer).slice(1);
  }

  destrList(): DestructibleHp[] {
    return [...this.destr.entries()].map(([id, hp]) => [id, r2(hp)]);
  }

  // ---------------- map reset ----------------

  /** Host command: a fresh best-of-three match (totals cleared, no forfeit) on a new city. */
  newMatch(by: PlayerId): MapResetMsg {
    this.rounds.requestNewMatch();
    return this.reset(by);
  }

  reset(by: PlayerId): MapResetMsg {
    this.seed = World.randomSeed();
    this.round++;
    this.map = generateCity(this.seed);
    this.collider = this.makeCollider(this.map);
    this.vehicles.clear();
    this.npcs.clear();
    this.projectiles.clear();
    this.events = [];
    this.initModules();
    for (const p of this.players.values()) {
      p.kills = 0; p.deaths = 0; p.revives = 0; p.chaos = 0;
      p.vehicle = 0; p.seat = 0; p.vx = 0; p.vy = 0; p.healing = ''; p.reviveT = 0;
      p.lastAttacker = ''; p.lastAttackerAt = -999;
      this.safe('combat.respawnPlayer', () => combat.respawnPlayer(this, p));
    }
    this.emit({ t: 'mapReset', by });
    this.autoResetPending = false;
    this.rounds.restart(this.round);
    log(`[room ${this.label}] map reset by ${by || 'round end'}: seed ${this.seed}, round ${this.round}`);
    return { type: 'mapReset', seed: this.seed, round: this.round, destr: this.destrList(), by };
  }

  // ---------------- debug ----------------

  /** Apply an already-shape-checked debug op from player `pid`. Only call when debug is on. */
  debugOp(pid: PlayerId, msg: DebugMsg): void {
    const self = this.players.get(pid);
    if (!self) return;
    const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    const m = msg as unknown as Record<string, unknown>;
    switch (msg.op) {
      case 'teleport': {
        if (!fin(m.x) || !fin(m.y)) return;
        const s = this.findFreeSpot(m.x, m.y, PLAYER_RADIUS);
        self.x = s.x; self.y = s.y; self.vx = 0; self.vy = 0;
        return;
      }
      case 'setHp': {
        if (!fin(m.hp)) return;
        if (m.hp <= 0) {
          this.safe('combat.damagePlayer', () => combat.damagePlayer(this, self, 100000, { by: '', cause: 'debug', x: self.x, y: self.y }));
        } else {
          self.hp = Math.min(PLAYER_MAX_HP, m.hp);
        }
        return;
      }
      case 'spawnHeli': {
        // a fresh claw helicopter at (x, y) (or the pad); replaces the current one
        this.safe('heli.spawn', () => {
          heli.resetHelisOnly(this);
          heli.spawnHeli(this, fin(m.x) ? m.x : undefined, fin(m.y) ? m.y : undefined);
        });
        return;
      }
      case 'spawnVehicle': {
        const kind = m.kind as VehicleKind;
        if (typeof kind !== 'string' || !Object.hasOwn(VEHICLES, kind) || !fin(m.x) || !fin(m.y)) return;
        const angle = fin(m.angle) ? m.angle : 0;
        this.safe('vehicles.spawnVehicle', () => { vehicles.spawnVehicle(this, kind, m.x as number, m.y as number, angle); });
        return;
      }
      case 'damage': {
        if (!fin(m.amount)) return;
        const amount = m.amount;
        const src = { by: pid, cause: 'debug' as const, x: self.x, y: self.y };
        const t = m.target;
        if (typeof t === 'string') {
          const p = this.players.get(t);
          if (p) this.safe('combat.damagePlayer', () => combat.damagePlayer(this, p, amount, src));
        } else if (fin(t)) {
          if (t < DYNAMIC_ID_MIN) {
            if (this.destr.has(t)) this.safe('destruction.damageDestructible', () => destruction.damageDestructible(this, t, amount, src));
          } else {
            const v = this.vehicles.get(t);
            const n = this.npcs.get(t);
            const hl = heli.helis(this).find((q) => q.id === t);
            if (hl) this.safe('heli.damageHeli', () => heli.damageHeli(this, hl, amount, pid));
            else if (v) this.safe('vehicles.damageVehicle', () => vehicles.damageVehicle(this, v, amount, src));
            else if (n) this.safe('npc.damageNpc', () => npc.damageNpc(this, n, amount, src));
          }
        }
        return;
      }
      case 'explode': {
        if (!fin(m.x) || !fin(m.y) || !fin(m.radius) || !fin(m.damage)) return;
        const radius = Math.max(0, Math.min(1000, m.radius));
        this.safe('destruction.explode', () => destruction.explode(this, m.x as number, m.y as number, radius, m.damage as number, pid, 'debug'));
        return;
      }
      case 'disaster':
        disasters.triggerDisaster(this, String(m.kind) as never, this.rounds.leader);
        break;
      case 'weather':
        if (['clear', 'rain', 'snow', 'fog', 'storm'].includes(String(m.kind))) weather.resetWeather(this, String(m.kind) as never);
        break;
      case 'lightning':
        if (fin(m.x) && fin(m.y)) weather.queueStrike(this, m.x, m.y, 'ground');
        break;
      case 'roundTime':
        this.rounds.setLeft(Number(m.seconds));
        break;
      case 'clearNpcs':
        this.safe('npc.clearNpcs', () => npc.clearNpcs(this));
        return;
    }
  }
}
