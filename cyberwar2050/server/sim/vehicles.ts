// Vehicles: spawning, entering/exiting, driving, ramming, burning and exploding.
// Owner: agent "gameplay". Signatures follow VehiclesModule in ./types.ts.
import {
  NPC,
  PLAYER_RADIUS,
  VEHICLE_BURN_TIME,
  VEHICLE_ENTER_RANGE,
  VEHICLE_EXPLOSION,
  VEHICLE_RESPAWN_INTERVAL,
  VEHICLE_TARGET_COUNT,
  VEHICLES,
  WRECK_TIME,
} from '../../shared/constants.ts';
import { PROP_ID_MIN, type PropKind } from '../../shared/map.ts';
import type { Actor } from '../../shared/protocol.ts';
import { BTN } from '../../shared/types.ts';
import type { VehicleKind } from '../../shared/types.ts';
import { vehicleGrip } from './weather.ts';
import { controlsFromInput, stepVehicleMotion, type DriveControls } from '../../shared/vehicleMotion.ts';
import type { DamageSource, ServerNpc, ServerPlayer, ServerVehicle, World } from './types.ts';
import { addChaos, damagePlayer } from './combat.ts';
import { damageDestructible, explode } from './destruction.ts';
import { damageNpc } from './npc.ts';

// ---- local tuning ----
const CRASH_SPEED = 60;
const CRASH_DAMAGE = 0.35; // per unit of impact speed above CRASH_SPEED
const SMASH_SPEED = 70; // small props are ploughed through above this
const SMASHABLE: ReadonlySet<PropKind> = new Set<PropKind>(['lamp', 'bin', 'bench', 'hydrant', 'crate', 'tree', 'vending']);
const BAIL_SPEED = 120;
const BAIL_DAMAGE = 8;
const RUNOVER_SPEED = 85; // closing speed above which a hit counts as a runover
const RUNOVER_MULT = 0.25;
const RUNOVER_CAP = 80;
const RUNOVER_COOLDOWN = 0.6;
const RAM_SPEED = 50;
const RAM_DAMAGE = 0.3;
const BURN_OCCUPANT_DPS = 6;
const HORN_COOLDOWN = 0.6;
const RESPAWN_MIN_PLAYER_DIST = 200;
const NO_DRIVER_BRAKE = 2.2;

interface VState {
  respawnT: number;
}
const states = new WeakMap<World, VState>();
function st(world: World): VState {
  let s = states.get(world);
  if (!s) {
    s = { respawnT: VEHICLE_RESPAWN_INTERVAL };
    states.set(world, s);
  }
  return s;
}
const lastDamager = new WeakMap<ServerVehicle, Actor>();

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function randomKind(world: World): VehicleKind {
  const r = world.rng();
  return r < 0.6 ? 'coupe' : r < 0.8 ? 'truck' : 'bike';
}

export function spawnVehicle(world: World, kind: VehicleKind, x: number, y: number, angle: number): ServerVehicle {
  const spec = VEHICLES[kind];
  const v: ServerVehicle = {
    id: world.nextId(),
    kind,
    x,
    y,
    angle,
    vx: 0,
    vy: 0,
    steer: 0,
    hp: spec.maxHp,
    cond: 'ok',
    burnT: 0,
    seats: Array.from({ length: spec.seats }, () => '' as const),
    skid: false,
    color: Math.floor(world.rng() * 6),
    wreckT: 0,
    lastDriver: '',
    scratch: {},
  };
  world.vehicles.set(v.id, v);
  return v;
}

function spotFree(world: World, x: number, y: number, r: number, minPlayerDist: number): boolean {
  const res = world.collider.resolveCircle(x, y, r);
  if (Math.abs(res.x - x) > 0.5 || Math.abs(res.y - y) > 0.5) return false;
  for (const v of world.vehicles.values()) {
    if (Math.hypot(v.x - x, v.y - y) < VEHICLES[v.kind].radius + r + 8) return false;
  }
  if (minPlayerDist > 0) {
    for (const p of world.players.values()) {
      if (p.life !== 'dead' && Math.hypot(p.x - x, p.y - y) < minPlayerDist) return false;
    }
  }
  return true;
}

function trySpawnAtRandomSpot(world: World, minPlayerDist: number): ServerVehicle | null {
  const spots = world.map.vehicleSpawns;
  if (spots.length === 0) return null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const s = spots[Math.floor(world.rng() * spots.length)];
    const kind = randomKind(world);
    if (spotFree(world, s.x, s.y, VEHICLES[kind].radius, minPlayerDist)) return spawnVehicle(world, kind, s.x, s.y, s.angle);
  }
  return null;
}

export function spawnInitialVehicles(world: World): void {
  for (const p of world.players.values()) {
    p.vehicle = 0;
    p.seat = 0;
  }
  world.vehicles.clear();
  st(world).respawnT = VEHICLE_RESPAWN_INTERVAL;
  const spots = [...world.map.vehicleSpawns];
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(world.rng() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  for (const s of spots) {
    if (world.vehicles.size >= VEHICLE_TARGET_COUNT) break;
    const kind = randomKind(world);
    if (spotFree(world, s.x, s.y, VEHICLES[kind].radius, 0)) spawnVehicle(world, kind, s.x, s.y, s.angle);
  }
}

// ---------------- seats ----------------

function placeBeside(world: World, p: ServerPlayer, v: ServerVehicle): void {
  const spec = VEHICLES[v.kind];
  const side = p.seat % 2 === 0 ? -1 : 1; // driver exits on the left
  const off = spec.width / 2 + PLAYER_RADIUS + 3;
  const px = v.x + Math.cos(v.angle + (side * Math.PI) / 2) * off;
  const py = v.y + Math.sin(v.angle + (side * Math.PI) / 2) * off;
  const s = world.findFreeSpot(px, py, PLAYER_RADIUS);
  p.x = s.x;
  p.y = s.y;
}

function leave(world: World, p: ServerPlayer, v: ServerVehicle | undefined): void {
  if (v) {
    const i = v.seats.indexOf(p.id);
    if (i >= 0) v.seats[i] = '';
    placeBeside(world, p, v);
    p.vx = v.vx;
    p.vy = v.vy;
    world.emit({ t: 'exit', vid: v.id, pid: p.id });
  }
  p.vehicle = 0;
  p.seat = 0;
}

/** Remove a player from whatever vehicle they occupy (on death, disconnect). */
export function ejectPlayer(world: World, p: ServerPlayer): void {
  if (p.vehicle === 0) return;
  leave(world, p, world.vehicles.get(p.vehicle));
}

export function handleEnterExit(world: World, p: ServerPlayer): void {
  if (!(p.input.b & BTN.INTERACT_PRESSED)) return;
  if (p.heli || p.carried || (p.lift ?? 0) > 0) return;
  if (p.life !== 'alive') return;
  if (p.vehicle !== 0) {
    const v = world.vehicles.get(p.vehicle);
    const speed = v ? Math.hypot(v.vx, v.vy) : 0;
    leave(world, p, v);
    if (v && speed > BAIL_SPEED) {
      // tuck and roll: keep some momentum, take a knock
      p.vx = v.vx * 0.55;
      p.vy = v.vy * 0.55;
      damagePlayer(world, p, BAIL_DAMAGE, { by: '', cause: 'vehicle', x: v.x, y: v.y });
    }
    return;
  }
  let best: ServerVehicle | null = null;
  let bd = Infinity;
  for (const v of world.vehicles.values()) {
    if (v.cond !== 'ok' || !v.seats.includes('')) continue;
    const d = Math.hypot(v.x - p.x, v.y - p.y);
    if (d <= VEHICLE_ENTER_RANGE + VEHICLES[v.kind].radius && d < bd) { bd = d; best = v; }
  }
  if (!best) return;
  const seat = best.seats.indexOf('');
  best.seats[seat] = p.id;
  p.vehicle = best.id;
  p.seat = seat;
  p.healing = '';
  p.sprinting = false;
  if (seat === 0) best.lastDriver = p.id;
  ridePosition(p, best);
  world.emit({ t: 'enter', vid: best.id, pid: p.id, seat });
}

function ridePosition(p: ServerPlayer, v: ServerVehicle): void {
  p.x = v.x;
  p.y = v.y;
  p.vx = v.vx;
  p.vy = v.vy;
}

// ---------------- damage ----------------

function creditOf(v: ServerVehicle): Actor {
  return lastDamager.get(v) ?? v.lastDriver;
}

export function damageVehicle(world: World, v: ServerVehicle, amount: number, src: DamageSource): void {
  if (v.cond === 'wreck' || !(amount > 0)) return;
  if (src.by !== '') lastDamager.set(v, src.by);
  v.hp = Math.max(0, v.hp - amount);
  world.emit({ t: 'hit', target: v.id, kind: 'vehicle', x: round1(v.x), y: round1(v.y), dmg: Math.round(amount), by: src.by, cause: src.cause });
  if (v.hp <= 0 && v.cond === 'ok') {
    v.cond = 'burning';
    v.burnT = VEHICLE_BURN_TIME;
    world.emit({ t: 'vehicleBurning', vid: v.id, x: round1(v.x), y: round1(v.y) });
  }
}

function blowUp(world: World, v: ServerVehicle): void {
  for (const pid of v.seats) {
    if (!pid) continue;
    const p = world.players.get(pid);
    if (p) leave(world, p, v);
  }
  v.seats = v.seats.map(() => '' as const);
  v.cond = 'wreck';
  v.burnT = 0;
  v.wreckT = WRECK_TIME;
  v.vx *= 0.2;
  v.vy *= 0.2;
  v.steer = 0;
  v.skid = false;
  const by = creditOf(v);
  addChaos(world, by, 3);
  world.emit({ t: 'vehicleDestroyed', vid: v.id, x: round1(v.x), y: round1(v.y), by });
  explode(world, v.x, v.y, VEHICLE_EXPLOSION.radius, VEHICLE_EXPLOSION.damage, by, 'vehicle');
}

// ---------------- simulation ----------------

const IDLE: DriveControls = { throttle: 0, steer: 0, handbrake: false };

export function updateVehicles(world: World, dt: number): void {
  const s = st(world);
  const list = [...world.vehicles.values()];

  for (const v of list) {
    if (v.cond === 'wreck') {
      v.wreckT -= dt;
      if (v.wreckT <= 0) world.vehicles.delete(v.id);
      // wrecks slide to a stop
      v.vx *= Math.exp(-4 * dt);
      v.vy *= Math.exp(-4 * dt);
      const r = world.collider.moveCircle(v.x, v.y, VEHICLES[v.kind].radius, v.vx * dt, v.vy * dt, true);
      v.x = r.x;
      v.y = r.y;
      continue;
    }
    if (v.cond === 'burning') {
      v.burnT -= dt;
      for (const pid of v.seats) {
        const p = pid ? world.players.get(pid) : undefined;
        if (p) damagePlayer(world, p, BURN_OCCUPANT_DPS * dt, { by: creditOf(v), cause: 'explosion', x: v.x, y: v.y });
      }
      if (v.burnT <= 0) {
        blowUp(world, v);
        continue;
      }
    }
    if (v.carried || (v.lift ?? 0) > 0) continue; // hanging from / dropped by the claw helicopter
    if ((v.scratch.hornT ?? 0) > 0) v.scratch.hornT -= dt;

    // seats: drop anyone who no longer belongs here
    for (let i = 0; i < v.seats.length; i++) {
      const pid = v.seats[i];
      if (!pid) continue;
      const p = world.players.get(pid);
      if (!p || p.vehicle !== v.id || p.life !== 'alive') v.seats[i] = '';
    }

    const driver = v.seats[0] ? world.players.get(v.seats[0]) : undefined;
    let controls = IDLE;
    if (driver) {
      controls = controlsFromInput(driver.input);
      v.lastDriver = driver.id;
      if (driver.input.b & BTN.HORN && (v.scratch.hornT ?? 0) <= 0) {
        v.scratch.hornT = HORN_COOLDOWN;
        world.emit({ t: 'horn', vid: v.id, x: round1(v.x), y: round1(v.y) });
      }
    } else {
      const f = Math.exp(-NO_DRIVER_BRAKE * dt);
      v.vx *= f;
      v.vy *= f;
      if (Math.hypot(v.vx, v.vy) < 3) { v.vx = 0; v.vy = 0; }
    }

    const preVx = v.vx;
    const preVy = v.vy;
    v.grip = vehicleGrip(world); // weather: wet / snowy tyres (clients predict with the same value)
    const res = stepVehicleMotion(v, controls, dt, world.collider);
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) {
      const f = world.findFreeSpot(world.map.width / 2, world.map.height / 2, VEHICLES[v.kind].radius);
      v.x = f.x; v.y = f.y; v.vx = 0; v.vy = 0;
    }
    if (res.hit && res.impactSpeed > 0) {
      const id = res.hit.id;
      const preSpeed = Math.hypot(preVx, preVy);
      const prop = id >= PROP_ID_MIN ? world.map.props[id - PROP_ID_MIN] : undefined;
      const by: Actor = driver ? driver.id : v.lastDriver;
      if (prop && SMASHABLE.has(prop.kind) && preSpeed > SMASH_SPEED) {
        // plough through street furniture, losing a bit of speed
        damageDestructible(world, id, 9999, { by, cause: 'vehicle', x: v.x, y: v.y });
        v.vx = preVx * 0.82;
        v.vy = preVy * 0.82;
        damageVehicle(world, v, 2, { by: '', cause: 'vehicle', x: prop.x, y: prop.y });
      } else if (res.impactSpeed > CRASH_SPEED) {
        world.emit({ t: 'crash', vid: v.id, x: round1(v.x), y: round1(v.y), speed: Math.round(res.impactSpeed) });
        const dmg = (res.impactSpeed - CRASH_SPEED) * CRASH_DAMAGE;
        damageVehicle(world, v, dmg, { by: '', cause: 'vehicle', x: v.x, y: v.y });
        if (id > 0) damageDestructible(world, id, res.impactSpeed * (id >= PROP_ID_MIN ? 0.8 : 0.4), { by, cause: 'vehicle', x: v.x, y: v.y });
      }
    }
  }

  collideVehicles(world);
  hitCharacters(world);

  // occupants ride along
  for (const v of world.vehicles.values()) {
    for (const pid of v.seats) {
      const p = pid ? world.players.get(pid) : undefined;
      if (p && p.vehicle === v.id) ridePosition(p, v);
    }
  }

  // keep the streets stocked
  s.respawnT -= dt;
  if (s.respawnT <= 0) {
    s.respawnT = VEHICLE_RESPAWN_INTERVAL;
    let usable = 0;
    for (const v of world.vehicles.values()) if (v.cond === 'ok') usable++;
    if (usable < VEHICLE_TARGET_COUNT) trySpawnAtRandomSpot(world, RESPAWN_MIN_PLAYER_DIST);
  }
}

function collideVehicles(world: World): void {
  const list = [...world.vehicles.values()];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const sa = VEHICLES[a.kind];
    if (a.carried || (a.lift ?? 0) > 0) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (b.carried || (b.lift ?? 0) > 0) continue;
      const sb = VEHICLES[b.kind];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const min = sa.radius + sb.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2) || 0.001;
      const nx = d2 === 0 ? 1 : dx / d;
      const ny = d2 === 0 ? 0 : dy / d;
      const ima = a.cond === 'wreck' ? 0.05 / sa.mass : 1 / sa.mass; // wrecks are nearly immovable
      const imb = b.cond === 'wreck' ? 0.05 / sb.mass : 1 / sb.mass;
      const pen = min - d;
      const tot = ima + imb;
      a.x -= nx * pen * (ima / tot);
      a.y -= ny * pen * (ima / tot);
      b.x += nx * pen * (imb / tot);
      b.y += ny * pen * (imb / tot);
      for (const v of [a, b]) {
        const r = world.collider.resolveCircle(v.x, v.y, VEHICLES[v.kind].radius, true);
        v.x = r.x;
        v.y = r.y;
      }
      const vrel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (vrel >= 0) continue;
      const jimp = (-(1 + 0.35) * vrel) / tot;
      a.vx -= jimp * ima * nx;
      a.vy -= jimp * ima * ny;
      b.vx += jimp * imb * nx;
      b.vy += jimp * imb * ny;
      const closing = -vrel;
      if (closing > RAM_SPEED) {
        const base = (closing - RAM_SPEED) * RAM_DAMAGE;
        const byA: Actor = a.seats[0] || a.lastDriver;
        const byB: Actor = b.seats[0] || b.lastDriver;
        world.emit({ t: 'crash', vid: a.id, x: round1((a.x + b.x) / 2), y: round1((a.y + b.y) / 2), speed: Math.round(closing) });
        damageVehicle(world, a, base * (sb.mass / sa.mass) ** 0.5, { by: byB, cause: 'vehicle', x: b.x, y: b.y });
        damageVehicle(world, b, base * (sa.mass / sb.mass) ** 0.5, { by: byA, cause: 'vehicle', x: a.x, y: a.y });
      }
    }
  }
}

function hitCharacters(world: World): void {
  for (const v of world.vehicles.values()) {
    if (v.carried || (v.lift ?? 0) > 0) continue;
    const spec = VEHICLES[v.kind];
    const speed = Math.hypot(v.vx, v.vy);
    const by: Actor = v.seats[0] || v.lastDriver;
    for (const p of world.players.values()) {
      if (p.vehicle !== 0 || p.life === 'dead' || p.heli || p.carried || (p.lift ?? 0) > 0) continue;
      const res = touch(v, spec.radius, p.x, p.y, PLAYER_RADIUS);
      if (!res) continue;
      const closing = v.vx * res.nx + v.vy * res.ny;
      if (v.cond !== 'wreck' && closing > RUNOVER_SPEED) {
        if (p.dodgeT > 0) continue; // matador
        if (world.time - (p.scratch.veh_hitAt ?? -99) < RUNOVER_COOLDOWN) continue;
        p.scratch.veh_hitAt = world.time;
        world.emit({ t: 'runover', vid: v.id, target: p.id, x: round1(p.x), y: round1(p.y) });
        damagePlayer(world, p, Math.min(RUNOVER_CAP, speed * RUNOVER_MULT), { by, cause: 'vehicle', x: v.x, y: v.y, knockback: Math.min(420, speed * 1.1) });
        v.vx *= 0.88;
        v.vy *= 0.88;
      } else {
        pushOut(world, p, res, PLAYER_RADIUS, closing);
      }
    }
    for (const n of world.npcs.values()) {
      if (n.mode === 'dead' || n.kind === 'drone') continue; // drones hover over traffic
      const r = NPC[n.kind].radius;
      const res = touch(v, spec.radius, n.x, n.y, r);
      if (!res) continue;
      const closing = v.vx * res.nx + v.vy * res.ny;
      if (v.cond !== 'wreck' && closing > RUNOVER_SPEED) {
        if (world.time - (n.scratch.veh_hitAt ?? -99) < RUNOVER_COOLDOWN) continue;
        n.scratch.veh_hitAt = world.time;
        world.emit({ t: 'runover', vid: v.id, target: n.id, x: round1(n.x), y: round1(n.y) });
        damageNpc(world, n, Math.min(RUNOVER_CAP, speed * RUNOVER_MULT * 1.5), { by, cause: 'vehicle', x: v.x, y: v.y, knockback: Math.min(420, speed * 1.1) });
        v.vx *= 0.94;
        v.vy *= 0.94;
      } else {
        pushOut(world, n, res, r, closing);
      }
    }
  }
}

function touch(v: ServerVehicle, vr: number, x: number, y: number, r: number): { nx: number; ny: number; pen: number } | null {
  const dx = x - v.x;
  const dy = y - v.y;
  const min = vr + r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min) return null;
  const d = Math.sqrt(d2);
  if (d < 0.001) {
    const a = v.angle + Math.PI / 2;
    return { nx: Math.cos(a), ny: Math.sin(a), pen: min };
  }
  return { nx: dx / d, ny: dy / d, pen: min - d };
}

function pushOut(world: World, c: ServerPlayer | ServerNpc, t: { nx: number; ny: number; pen: number }, r: number, closing: number): void {
  const res = world.collider.resolveCircle(c.x + t.nx * t.pen, c.y + t.ny * t.pen, r);
  c.x = res.x;
  c.y = res.y;
  const vn = c.vx * t.nx + c.vy * t.ny;
  const want = Math.max(0, closing);
  if (vn < want) {
    c.vx += (want - vn) * t.nx;
    c.vy += (want - vn) * t.ny;
  }
}
