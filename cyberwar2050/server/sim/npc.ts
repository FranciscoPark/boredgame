// NPCs: civilian service robots and two hostile machine types.
// Owner: agent "gameplay". Signatures follow NpcModule in ./types.ts.
import { NPC, PLAYER_RADIUS, TILE } from '../../shared/constants.ts';
import { Ground, groundAt, type CityMap } from '../../shared/map.ts';
import type { NpcKind, PlayerId } from '../../shared/types.ts';
import type { DamageSource, ServerNpc, ServerPlayer, World } from './types.ts';
import { addChaos, damagePlayer, isPlayerId, spawnBolt } from './combat.ts';
import { dropFromRobot } from './pickups.ts';

// ---- local tuning ----
const RESPAWN_DELAY = 10;
const RESPAWN_MIN_PLAYER_DIST = 300;
const INITIAL_MIN_SPAWN_DIST = 140; // keep hostiles away from player spawn points at round start
const CORPSE_TIME = 1.2;
const ACCEL = 9; // velocity approach rate (1/s); also how fast knockback fades
const CIV_WANDER = 140;
const FLEE_TIME = 3.5;
const RETARGET_EVERY = 0.35;
const LOSE_LOS_AFTER = 2.5;
const DRONE_KEEP = 90;
const DRONE_SPREAD = 0.16; // was 0.08
const DRONE_FIRST_SHOT = 1.4; // was 0.7
const DRONE_WINDUP = 0.5; // visible charge (mode 'attack') before each shot
const DRONE_GRACE = 8;
const DRONE_CHASE_MAX = 8; // s a drone keeps after one player
const DRONE_IGNORE = 6; // s it then leaves that player alone
const DRONE_PER_TARGET = 1; // drones that may attack the same player at once
const droneIgnore = new WeakMap<ServerNpc, { id: string; until: number }>();
/** True when this drone should leave player `id` alone (ignored after a chase, or enough drones on them). */
function droneBlocked(world: World, n: ServerNpc, id: string): boolean {
  if (rampage.get(world)) return false; // robot rampage: everyone hunts the leader
  const ig = droneIgnore.get(n);
  if (ig && ig.id === id && world.time < ig.until) return true;
  let others = 0;
  for (const o of world.npcs.values()) if (o !== n && o.kind === 'drone' && o.mode !== 'dead' && o.target === id && (o.mode === 'chase' || o.mode === 'attack')) others++;
  return others >= DRONE_PER_TARGET;
} // a freshly (re)spawned player is ignored by drones for this long
const DRONE_BOLT_RANGE = 260;
const ENF_WINDUP = 0.32;
const ENF_KNOCKBACK = 230;

interface NState {
  enabled: boolean;
  respawns: { kind: NpcKind; at: number }[];
}
const states = new WeakMap<World, NState>();
function st(world: World): NState {
  let s = states.get(world);
  if (!s) {
    s = { enabled: true, respawns: [] };
    states.set(world, s);
  }
  return s;
}

// walkable tiles by category, built once per map
const tileCache = new WeakMap<CityMap, { civ: number[]; street: number[] }>();
function tiles(map: CityMap) {
  let t = tileCache.get(map);
  if (t) return t;
  const civ: number[] = [];
  const street: number[] = [];
  for (let i = 0; i < map.ground.length; i++) {
    const g = map.ground[i];
    if (g === Ground.SIDEWALK || g === Ground.PLAZA || g === Ground.PARK || g === Ground.ALLEY) civ.push(i);
    if (g === Ground.ROAD || g === Ground.SIDEWALK || g === Ground.PLAZA) street.push(i);
  }
  t = { civ, street };
  tileCache.set(map, t);
  return t;
}

function civGround(g: number): boolean {
  return g === Ground.SIDEWALK || g === Ground.PLAZA || g === Ground.PARK || g === Ground.ALLEY;
}

function isFree(world: World, x: number, y: number, r: number): boolean {
  const res = world.collider.resolveCircle(x, y, r);
  return Math.abs(res.x - x) < 0.5 && Math.abs(res.y - y) < 0.5;
}

function findSpawnSpot(world: World, kind: NpcKind, minPlayerDist: number): { x: number; y: number } | null {
  const pool = kind === 'civ' ? tiles(world.map).civ : tiles(world.map).street;
  if (!pool.length) return null;
  const r = NPC[kind].radius;
  for (let attempt = 0; attempt < 25; attempt++) {
    const i = pool[Math.floor(world.rng() * pool.length)];
    const x = ((i % world.map.cols) + 0.5) * TILE;
    const y = (Math.floor(i / world.map.cols) + 0.5) * TILE;
    if (!isFree(world, x, y, r)) continue;
    let ok = true;
    for (const p of world.players.values()) {
      if (p.life !== 'dead' && Math.hypot(p.x - x, p.y - y) < minPlayerDist) { ok = false; break; }
    }
    if (ok && kind !== 'civ' && minPlayerDist < INITIAL_MIN_SPAWN_DIST) {
      for (const s of world.map.spawns) if (Math.hypot(s.x - x, s.y - y) < INITIAL_MIN_SPAWN_DIST) { ok = false; break; }
    }
    if (ok) return { x, y };
  }
  return null;
}

/** Spawn one npc at a given position (also used by tests). */
export function spawnNpc(world: World, kind: NpcKind, x: number, y: number): ServerNpc {
  const n: ServerNpc = {
    id: world.nextId(),
    kind,
    x,
    y,
    angle: world.rng() * Math.PI * 2 - Math.PI,
    hp: NPC[kind].maxHp,
    mode: kind === 'civ' ? 'walk' : 'idle',
    variant: Math.floor(world.rng() * 4),
    vx: 0,
    vy: 0,
    target: '',
    cd: 0,
    tx: x,
    ty: y,
    scratch: {},
  };
  world.npcs.set(n.id, n);
  return n;
}

function spawnRandom(world: World, kind: NpcKind, minPlayerDist: number): boolean {
  const s = findSpawnSpot(world, kind, minPlayerDist);
  if (!s) return false;
  spawnNpc(world, kind, s.x, s.y);
  return true;
}

export function spawnInitialNpcs(world: World): void {
  const s = st(world);
  world.npcs.clear();
  s.enabled = true;
  s.respawns = [];
  for (const kind of ['civ', 'drone', 'enforcer'] as const) {
    for (let i = 0; i < NPC[kind].count; i++) if (!spawnRandom(world, kind, 0)) s.respawns.push({ kind, at: world.time + RESPAWN_DELAY });
  }
}

export function clearNpcs(world: World): void {
  const s = st(world);
  world.npcs.clear();
  s.enabled = false;
  s.respawns = [];
}

/** Something loud happened: civilians nearby panic. */
export function alarmNpcs(world: World, x: number, y: number, radius: number): void {
  for (const n of world.npcs.values()) {
    if (n.kind !== 'civ' || n.mode === 'dead') continue;
    if (Math.hypot(n.x - x, n.y - y) > radius) continue;
    n.scratch.fleeT = FLEE_TIME * (0.8 + world.rng() * 0.4);
    n.scratch.fleeX = x;
    n.scratch.fleeY = y;
  }
}

export function damageNpc(world: World, n: ServerNpc, amount: number, src: DamageSource): void {
  if (n.mode === 'dead' || !(amount > 0)) return;
  n.hp -= amount;
  world.emit({ t: 'hit', target: n.id, kind: 'npc', x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10, dmg: Math.round(amount), by: src.by, cause: src.cause });
  if (src.knockback) {
    const dx = n.x - src.x;
    const dy = n.y - src.y;
    const d = Math.hypot(dx, dy) || 1;
    const k = src.knockback * (n.kind === 'enforcer' ? 0.5 : 1);
    n.vx += (dx / d) * k;
    n.vy += (dy / d) * k;
  }
  if (n.kind === 'civ') alarmNpcs(world, n.x, n.y, 60);
  else if (isPlayerId(world, src.by)) {
    const p = world.players.get(src.by)!;
    if (p.life === 'alive') { n.target = p.id; n.scratch.losT = world.time; }
  }
  if (n.hp <= 0) {
    n.hp = 0;
    n.mode = 'dead';
    n.vx *= 0.3;
    n.vy *= 0.3;
    n.scratch.deadT = CORPSE_TIME;
    if (n.kind !== 'civ') dropFromRobot(world, n.x, n.y);
    world.emit({ t: 'npcKill', id: n.id, kind: n.kind, by: src.by, x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 });
    addChaos(world, src.by, 1);
    const s = st(world);
    if (s.enabled) s.respawns.push({ kind: n.kind, at: world.time + RESPAWN_DELAY });
  }
}

/** No alive building between the two points (props don't block sight). */
function lineOfSight(world: World, x0: number, y0: number, x1: number, y1: number): boolean {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len / 6));
  for (let i = 1; i < steps; i++) {
    if (world.collider.buildingAt(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps)) return false;
  }
  return true;
}

function targetable(p: ServerPlayer): boolean {
  return p.life === 'alive' && p.protectT <= 0;
}

let nowT = 0;
function droneTargetable(p: ServerPlayer): boolean {
  return targetable(p) && nowT - (p.scratch.respawnAt ?? -99) > DRONE_GRACE;
}

const rampage = new WeakMap<World, string>();
/** Robot rampage disaster: every hostile robot hunts this player ('' = off). */
export function setRampageTarget(world: World, id: string): void {
  rampage.set(world, id);
}

function acquire(world: World, n: ServerNpc, range: number): void {
  const hunt = rampage.get(world);
  if (hunt) {
    const t = world.players.get(hunt);
    if (t && t.life === 'alive') {
      n.target = hunt;
      n.scratch.losT = world.time;
      return;
    }
  }
  if ((n.scratch.retargetT ?? 0) > 0) return;
  n.scratch.retargetT = RETARGET_EVERY;
  const cur = n.target ? world.players.get(n.target) : undefined;
  if (cur && targetable(cur)) {
    const d = Math.hypot(cur.x - n.x, cur.y - n.y);
    const sees = lineOfSight(world, n.x, n.y, cur.x, cur.y);
    if (sees) n.scratch.losT = world.time;
    if (d < range * 1.5 && world.time - (n.scratch.losT ?? 0) < LOSE_LOS_AFTER) return;
  }
  n.target = '';
  let best: PlayerId = '';
  let bd = range;
  for (const p of world.players.values()) {
    if (!targetable(p)) continue;
    const d = Math.hypot(p.x - n.x, p.y - n.y);
    if (d < bd && lineOfSight(world, n.x, n.y, p.x, p.y)) { bd = d; best = p.id; }
  }
  if (best && best !== cur?.id) {
    n.cd = Math.max(n.cd, n.kind === 'drone' ? DRONE_FIRST_SHOT : 0.2);
    n.scratch.losT = world.time;
  }
  n.target = best;
}

function pickWander(world: World, n: ServerNpc, civ: boolean): void {
  for (let i = 0; i < 8; i++) {
    const a = world.rng() * Math.PI * 2;
    const d = 30 + world.rng() * CIV_WANDER;
    const x = n.x + Math.cos(a) * d;
    const y = n.y + Math.sin(a) * d;
    const g = groundAt(world.map, x, y);
    if (g < 0) continue;
    if (civ ? civGround(g) : g === Ground.ROAD || g === Ground.SIDEWALK || g === Ground.PLAZA || g === Ground.PARK) {
      n.tx = x;
      n.ty = y;
      return;
    }
  }
  n.tx = n.x;
  n.ty = n.y;
}

function steer(n: ServerNpc, dx: number, dy: number, speed: number, dt: number): void {
  const d = Math.hypot(dx, dy);
  const wx = d > 0.001 ? (dx / d) * speed : 0;
  const wy = d > 0.001 ? (dy / d) * speed : 0;
  const f = 1 - Math.exp(-ACCEL * dt);
  n.vx += (wx - n.vx) * f;
  n.vy += (wy - n.vy) * f;
}

export function updateNpcs(world: World, dt: number): void {
  const s = st(world);
  if (s.enabled && s.respawns.length) {
    const due = s.respawns.filter((r) => r.at <= world.time);
    if (due.length) {
      s.respawns = s.respawns.filter((r) => r.at > world.time);
      for (const r of due) if (!spawnRandom(world, r.kind, RESPAWN_MIN_PLAYER_DIST)) s.respawns.push({ kind: r.kind, at: world.time + 2 });
    }
  }

  for (const n of [...world.npcs.values()]) {
    if (n.mode === 'dead') {
      n.scratch.deadT = (n.scratch.deadT ?? 0) - dt;
      if (n.scratch.deadT <= 0) world.npcs.delete(n.id);
      steer(n, 0, 0, 0, dt);
      move(world, n, dt);
      continue;
    }
    if (n.carried || (n.lift ?? 0) > 0) continue; // hanging from / dropped by the claw helicopter: inert
    if (n.scratch.retargetT) n.scratch.retargetT -= dt;
    if (n.kind === 'civ') updateCiv(world, n, dt);
    else if (n.kind === 'drone') updateDrone(world, n, dt);
    else updateEnforcer(world, n, dt);
    move(world, n, dt);
  }
}

function move(world: World, n: ServerNpc, dt: number): void {
  const r = NPC[n.kind].radius;
  const ox = n.x;
  const oy = n.y;
  const res = world.collider.moveCircle(n.x, n.y, r, n.vx * dt, n.vy * dt);
  n.x = res.x;
  n.y = res.y;
  if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) {
    n.x = Number.isFinite(ox) ? ox : n.tx;
    n.y = Number.isFinite(oy) ? oy : n.ty;
    n.vx = 0;
    n.vy = 0;
  }
  // stuck detector for wanderers
  const moved = Math.hypot(n.x - ox, n.y - oy);
  const wanted = Math.hypot(n.vx, n.vy) * dt;
  if (wanted > 0.5 && moved < wanted * 0.3) n.scratch.stuckT = (n.scratch.stuckT ?? 0) + dt;
  else n.scratch.stuckT = 0;
}

function updateCiv(world: World, n: ServerNpc, dt: number): void {
  const spec = NPC.civ;
  const fleeT = n.scratch.fleeT ?? 0;
  if (fleeT > 0) {
    n.scratch.fleeT = fleeT - dt;
    n.mode = 'flee';
    let dx = n.x - (n.scratch.fleeX ?? n.x);
    let dy = n.y - (n.scratch.fleeY ?? n.y);
    if ((n.scratch.stuckT ?? 0) > 0.3) { const t = dx; dx = -dy; dy = t; } // slide along walls
    if (Math.hypot(dx, dy) < 0.01) { dx = Math.cos(n.angle); dy = Math.sin(n.angle); }
    steer(n, dx, dy, spec.fleeSpeed, dt);
    n.angle = Math.atan2(n.vy, n.vx);
    return;
  }
  if (n.mode === 'idle') {
    n.cd -= dt;
    steer(n, 0, 0, 0, dt);
    if (n.cd <= 0) {
      pickWander(world, n, true);
      n.mode = 'walk';
    }
    return;
  }
  n.mode = 'walk';
  const dx = n.tx - n.x;
  const dy = n.ty - n.y;
  if (Math.hypot(dx, dy) < 6 || (n.scratch.stuckT ?? 0) > 0.8) {
    n.mode = 'idle';
    n.cd = 0.8 + world.rng() * 2.5;
    n.scratch.stuckT = 0;
    return;
  }
  steer(n, dx, dy, spec.speed, dt);
  n.angle = Math.atan2(dy, dx);
}

function updateDrone(world: World, n: ServerNpc, dt: number): void {
  const spec = NPC.drone;
  nowT = world.time;
  acquire(world, n, spec.aggroRange);
  const t = n.target ? world.players.get(n.target) : undefined;
  if (!t) {
    n.mode = n.mode === 'idle' && (n.cd -= dt) > 0 ? 'idle' : 'walk';
    if (n.mode === 'walk') {
      const dx = n.tx - n.x;
      const dy = n.ty - n.y;
      if (Math.hypot(dx, dy) < 8 || (n.scratch.stuckT ?? 0) > 0.6) {
        pickWander(world, n, false);
        n.mode = 'idle';
        n.cd = 0.5 + world.rng() * 1.5;
        steer(n, 0, 0, 0, dt);
      } else {
        steer(n, dx, dy, spec.speed * 0.6, dt);
        n.angle = Math.atan2(dy, dx);
      }
    } else steer(n, 0, 0, 0, dt);
    return;
  }
  if (!droneTargetable(t) || droneBlocked(world, n, t.id)) {
    n.target = '';
    n.scratch.chaseT = 0;
    return;
  }
  // chase limit: after DRONE_CHASE_MAX s on one player the drone gives up on them for a while
  n.scratch.chaseT = (n.scratch.chaseT ?? 0) + dt;
  if (n.scratch.chaseT > DRONE_CHASE_MAX && !rampage.get(world)) {
    droneIgnore.set(n, { id: t.id, until: world.time + DRONE_IGNORE });
    n.target = '';
    n.scratch.chaseT = 0;
    n.scratch.windT = 0;
    return;
  }
  n.mode = (n.scratch.windT ?? 0) > 0 ? 'attack' : 'chase';
  const dx = t.x - n.x;
  const dy = t.y - n.y;
  const d = Math.hypot(dx, dy) || 1;
  n.angle = Math.atan2(dy, dx);
  // keep distance and strafe
  n.scratch.strafeT = (n.scratch.strafeT ?? 0) - dt;
  if (n.scratch.strafeT <= 0 || (n.scratch.stuckT ?? 0) > 0.3) {
    n.scratch.strafeDir = world.rng() < 0.5 ? -1 : 1;
    n.scratch.strafeT = 1.2 + world.rng() * 1.6;
  }
  const radial = Math.max(-1, Math.min(1, (d - DRONE_KEEP) / 30));
  const sd = n.scratch.strafeDir ?? 1;
  // steadier: gentle strafe, and hold still while charging a shot (easier to hit back)
  const winding = (n.scratch.windT ?? 0) > 0;
  const mx = winding ? 0 : (dx / d) * radial + (-dy / d) * sd * 0.45;
  const my = winding ? 0 : (dy / d) * radial + (dx / d) * sd * 0.45;
  steer(n, mx, my, spec.speed, dt);

  n.cd -= dt;
  // wind-up: the drone glows (mode 'attack') for DRONE_WINDUP s, then fires; dodge on the glow
  if ((n.scratch.windT ?? 0) > 0) {
    n.scratch.windT -= dt;
    if (n.scratch.windT > 0) return;
    n.scratch.windT = 0;
  } else if (n.cd <= DRONE_WINDUP && n.cd > 0 && d < spec.aggroRange * 1.3) {
    n.scratch.windT = n.cd;
    n.mode = 'attack';
    return;
  }
  if (n.cd <= 0 && d < spec.aggroRange * 1.3 && lineOfSight(world, n.x, n.y, t.x, t.y)) {
    n.cd = spec.fireInterval * (0.9 + world.rng() * 0.5);
    const a = n.angle + (world.rng() * 2 - 1) * DRONE_SPREAD;
    const ox = n.x + Math.cos(a) * (spec.radius + 3);
    const oy = n.y + Math.sin(a) * (spec.radius + 3);
    spawnBolt(world, 'npcBolt', n.id, ox, oy, a, spec.boltSpeed, DRONE_BOLT_RANGE / spec.boltSpeed, spec.damage);
    world.emit({ t: 'shot', by: n.id, x: Math.round(ox * 10) / 10, y: Math.round(oy * 10) / 10, a: Math.round(a * 1000) / 1000, weapon: 'npcBolt' });
  }
}

function updateEnforcer(world: World, n: ServerNpc, dt: number): void {
  const spec = NPC.enforcer;
  // a wind-up in progress finishes regardless of targeting
  if ((n.scratch.windT ?? 0) > 0) {
    n.scratch.windT -= dt;
    steer(n, 0, 0, 0, dt);
    if (n.scratch.windT <= 0) {
      n.scratch.windT = 0;
      const t = n.target ? world.players.get(n.target) : undefined;
      if (t && t.life !== 'dead' && t.vehicle === 0) {
        const d = Math.hypot(t.x - n.x, t.y - n.y);
        if (d <= spec.meleeRange + spec.radius + PLAYER_RADIUS + 6) {
          damagePlayer(world, t, spec.damage, { by: n.id, cause: 'npc', x: n.x, y: n.y, knockback: ENF_KNOCKBACK });
        }
      }
    }
    return;
  }
  n.cd -= dt;
  acquire(world, n, spec.aggroRange);
  const t = n.target ? world.players.get(n.target) : undefined;
  if (!t) {
    n.mode = 'walk';
    const dx = n.tx - n.x;
    const dy = n.ty - n.y;
    if (Math.hypot(dx, dy) < 8 || (n.scratch.stuckT ?? 0) > 0.6) {
      pickWander(world, n, false);
      steer(n, 0, 0, 0, dt);
    } else {
      steer(n, dx, dy, spec.speed * 0.55, dt);
      n.angle = Math.atan2(dy, dx);
    }
    return;
  }
  const dx = t.x - n.x;
  const dy = t.y - n.y;
  const d = Math.hypot(dx, dy);
  n.angle = Math.atan2(dy, dx);
  if (d <= spec.meleeRange + spec.radius + PLAYER_RADIUS && t.vehicle === 0) {
    n.mode = 'attack';
    steer(n, 0, 0, 0, dt);
    if (n.cd <= 0) {
      n.cd = spec.cooldown;
      n.scratch.windT = ENF_WINDUP;
      world.emit({ t: 'swing', by: n.id, x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10, a: Math.round(n.angle * 1000) / 1000 });
    }
    return;
  }
  n.mode = 'chase';
  let mx = dx;
  let my = dy;
  if ((n.scratch.stuckT ?? 0) > 0.3) { mx = -dy; my = dx; } // sidestep obstacles
  steer(n, mx, my, spec.speed, dt);
}
