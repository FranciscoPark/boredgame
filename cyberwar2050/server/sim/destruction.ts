// Destructible buildings and props, explosions and chain reactions.
// Owner: agent "gameplay". Signatures follow DestructionModule in ./types.ts.
import { CHAIN_DELAY, NPC, PLAYER_RADIUS, THROW, VEHICLES } from '../../shared/constants.ts';
import { blastHelis } from './heli.ts';
import {
  BUILDING_ID_MIN,
  PROP_ID_MIN,
  PROP_SPECS,
  allDestructibleIds,
  buildingStage,
  destructibleMaxHp,
  type CityMap,
} from '../../shared/map.ts';
import type { Actor } from '../../shared/protocol.ts';
import type { DamageSource, World } from './types.ts';
import { addChaos, damagePlayer } from './combat.ts';
import { damageVehicle } from './vehicles.ts';
import { alarmNpcs, damageNpc } from './npc.ts';
import { dropFromBuilding, dropFromCrate } from './pickups.ts';

type ExplosionSource = 'grenade' | 'vehicle' | 'prop' | 'building' | 'debug' | 'capsule';

// ---- local tuning ----
const BURN_DPS = 3; // stage-2 buildings smoulder
const BURN_APPLY_EVERY = 0.5;
const COLLAPSE_DAMAGE = 22;
const VEHICLE_MULT = 1.2;
const PROP_MULT = 1.5;
const BUILDING_MULT = 3;
const MIN_FALLOFF = 0.25; // damage at the rim relative to the centre
const KNOCKBACK = 300;
const MAX_DEPTH = 3; // nested explode() calls within one call chain before deferring
const GRID = 64;

interface Pending {
  at: number;
  x: number;
  y: number;
  r: number;
  dmg: number;
  by: Actor;
  source: ExplosionSource;
}

interface DState {
  queue: Pending[];
  depth: number;
  lastBy: Map<number, Actor>;
  burnAcc: number;
}

const states = new WeakMap<World, DState>();
function st(world: World): DState {
  let s = states.get(world);
  if (!s) {
    s = { queue: [], depth: 0, lastBy: new Map(), burnAcc: 0 };
    states.set(world, s);
  }
  return s;
}

// Spatial grid of every building and prop (the collider only knows solid ones).
const grids = new WeakMap<CityMap, { cols: number; rows: number; cells: number[][] }>();
function grid(map: CityMap) {
  let g = grids.get(map);
  if (g) return g;
  const cols = Math.ceil(map.width / GRID);
  const rows = Math.ceil(map.height / GRID);
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  const ins = (id: number, x0: number, y0: number, x1: number, y1: number) => {
    const cx0 = Math.max(0, Math.floor(x0 / GRID));
    const cy0 = Math.max(0, Math.floor(y0 / GRID));
    const cx1 = Math.min(cols - 1, Math.floor(x1 / GRID));
    const cy1 = Math.min(rows - 1, Math.floor(y1 / GRID));
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) cells[cy * cols + cx].push(id);
  };
  for (const b of map.buildings) ins(b.id, b.x, b.y, b.x + b.w, b.y + b.h);
  for (const p of map.props) {
    const r = PROP_SPECS[p.kind].radius;
    ins(p.id, p.x - r, p.y - r, p.x + r, p.y + r);
  }
  g = { cols, rows, cells };
  grids.set(map, g);
  return g;
}

/** Every destructible id (alive or not) whose bounds touch the box. */
function queryAll(map: CityMap, x0: number, y0: number, x1: number, y1: number): number[] {
  const g = grid(map);
  const out = new Set<number>();
  const cx0 = Math.max(0, Math.floor(x0 / GRID));
  const cy0 = Math.max(0, Math.floor(y0 / GRID));
  const cx1 = Math.min(g.cols - 1, Math.floor(x1 / GRID));
  const cy1 = Math.min(g.rows - 1, Math.floor(y1 / GRID));
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) for (const id of g.cells[cy * g.cols + cx]) out.add(id);
  return [...out];
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function initDestructibles(world: World): void {
  const s = st(world);
  s.queue.length = 0;
  s.lastBy.clear();
  s.depth = 0;
  for (const id of allDestructibleIds(world.map)) world.setDestructibleHp(id, destructibleMaxHp(world.map, id));
}

/** Who blasted each airborne body (player id or vehicle id) – credit for what it smashes. */
const throwBy = new Map<string | number, Actor>();

/** Airborne bodies smash props they fly into; on landing emit 'thrown' with the flight distance. */
function updateThrown(world: World): void {
  const smash = (x: number, y: number, r: number, by: Actor) => {
    for (const id of queryAll(world.map, x - r - 10, y - r - 10, x + r + 10, y + r + 10)) {
      if (id < PROP_ID_MIN || !((world.destr.get(id) ?? 0) > 0)) continue;
      const pr = world.map.props[id - PROP_ID_MIN];
      if (Math.hypot(pr.x - x, pr.y - y) > r + PROP_SPECS[pr.kind].radius + 2) continue;
      damageDestructible(world, id, THROW.smashDamage, { by, cause: 'explosion', x, y });
    }
  };
  for (const p of world.players.values()) {
    if (p.scratch.throwX === undefined) continue;
    const by = throwBy.get(p.id) ?? '';
    if ((p.air ?? 0) > 0 && Math.hypot(p.vx, p.vy) > THROW.smashSpeed) smash(p.x, p.y, PLAYER_RADIUS, by);
    if ((p.air ?? 0) <= 0) {
      const dist = Math.round(Math.hypot(p.x - p.scratch.throwX, p.y - (p.scratch.throwY ?? p.y)));
      delete p.scratch.throwX;
      delete p.scratch.throwY;
      throwBy.delete(p.id);
      if (dist > 8) world.emit({ t: 'thrown', target: p.id, kind: 'player', by, dist, x: Math.round(p.x), y: Math.round(p.y) });
    }
  }
  for (const v of world.vehicles.values()) {
    if (v.scratch.throwX === undefined) continue;
    const by = throwBy.get(v.id) ?? '';
    if ((v.air ?? 0) > 0 && Math.hypot(v.vx, v.vy) > THROW.smashSpeed) smash(v.x, v.y, VEHICLES[v.kind].radius, by);
    if ((v.air ?? 0) <= 0) {
      const dist = Math.round(Math.hypot(v.x - v.scratch.throwX, v.y - (v.scratch.throwY ?? v.y)));
      delete v.scratch.throwX;
      delete v.scratch.throwY;
      throwBy.delete(v.id);
      if (dist > 8) world.emit({ t: 'thrown', target: v.id, kind: 'vehicle', by, dist, x: Math.round(v.x), y: Math.round(v.y) });
    }
  }
}

export function updateDestruction(world: World, dt: number): void {
  updateThrown(world);
  const s = st(world);
  if (s.queue.length) {
    const due = s.queue.filter((q) => q.at <= world.time);
    if (due.length) {
      s.queue = s.queue.filter((q) => q.at > world.time);
      for (const q of due) explode(world, q.x, q.y, q.r, q.dmg, q.by, q.source);
    }
  }
  // stage-2 buildings smoulder down slowly
  s.burnAcc += dt;
  if (s.burnAcc >= BURN_APPLY_EVERY) {
    const amount = BURN_DPS * s.burnAcc;
    s.burnAcc = 0;
    for (const b of world.map.buildings) {
      const hp = world.destr.get(b.id) ?? 0;
      if (hp > 0 && buildingStage(hp, b.maxHp) === 2) {
        damageDestructible(world, b.id, amount, { by: s.lastBy.get(b.id) ?? '', cause: 'explosion', x: b.x + b.w / 2, y: b.y + b.h / 2 });
      }
    }
  }
}

export function damageDestructible(world: World, id: number, amount: number, src: DamageSource): void {
  const hp = world.destr.get(id) ?? 0;
  if (!(hp > 0) || !(amount > 0)) return;
  const next = Math.max(0, hp - amount);
  world.setDestructibleHp(id, next);
  const s = st(world);
  if (src.by !== '') s.lastBy.set(id, src.by);
  const by = src.by !== '' ? src.by : (s.lastBy.get(id) ?? '');

  if (id >= PROP_ID_MIN) {
    if (next > 0) return;
    const p = world.map.props[id - PROP_ID_MIN];
    if (!p) return;
    world.emit({ t: 'propDestroyed', id, x: p.x, y: p.y, by });
    if (p.kind === 'crate') dropFromCrate(world, p.x, p.y);
    addChaos(world, by, 1);
    const ex = PROP_SPECS[p.kind].explosive;
    if (ex) {
      s.queue.push({ at: world.time + CHAIN_DELAY * (0.8 + world.rng() * 0.6), x: p.x, y: p.y, r: ex.radius, dmg: ex.damage, by, source: 'prop' });
    }
    return;
  }
  const b = world.map.buildings[id - BUILDING_ID_MIN];
  if (!b) return;
  const before = buildingStage(hp, b.maxHp);
  const after = buildingStage(next, b.maxHp);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  if (after !== before) world.emit({ t: 'buildingStage', id, stage: after, x: cx, y: cy });
  if (next <= 0) {
    world.emit({ t: 'buildingDestroyed', id, x: cx, y: cy, by });
    addChaos(world, by, 5);
    explode(world, cx, cy, Math.min(b.w, b.h) / 2 + 20, COLLAPSE_DAMAGE, by, 'building');
    // loot bursts out of the rubble: bigger buildings give more and better
    dropFromBuilding(world, b);
  }
}

export function explode(world: World, x: number, y: number, radius: number, damage: number, by: Actor, source: ExplosionSource): void {
  const s = st(world);
  if (s.depth >= MAX_DEPTH) {
    s.queue.push({ at: world.time + CHAIN_DELAY, x, y, r: radius, dmg: damage, by, source });
    return;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(radius > 0)) return;
  s.depth++;
  try {
    world.emit({ t: 'explosion', x: round1(x), y: round1(y), r: radius, by, source });
    alarmNpcs(world, x, y, radius * 2.5);
    const falloff = (dist: number) => {
      const f = 1 - Math.max(0, dist) / radius;
      return f <= 0 ? 0 : MIN_FALLOFF + (1 - MIN_FALLOFF) * f;
    };
    const cause = source === 'grenade' ? 'grenade' : source === 'debug' ? 'debug' : 'explosion';

    blastHelis(world, x, y, radius, damage, by);
    for (const p of [...world.players.values()]) {
      if (p.life === 'dead' || p.heli || p.carried || (p.lift ?? 0) > 0) continue; // up in the air
      const d = Math.hypot(p.x - x, p.y - y) - PLAYER_RADIUS;
      const f = falloff(d);
      if (f <= 0) continue;
      const shield = p.vehicle !== 0 ? 0.6 : 1;
      if (p.vehicle === 0) {
        // thrown: impulse scaled by blast strength and distance, airborne for a moment
        const imp = Math.min(THROW.playerMax, (THROW.playerBase + damage * THROW.playerPerDamage) * f);
        let dx = p.x - x;
        let dy = p.y - y;
        const dd = Math.hypot(dx, dy);
        if (dd > 0.01) { dx /= dd; dy /= dd; } else { const a = world.rng() * Math.PI * 2; dx = Math.cos(a); dy = Math.sin(a); }
        p.vx += dx * imp;
        p.vy += dy * imp;
        const air = Math.min(THROW.playerAirMax, 0.2 + (imp / THROW.playerMax) * 0.6);
        if (imp > 120 && air > (p.air ?? 0)) {
          if (!(p.air && p.air > 0)) {
            p.scratch.throwX = p.x;
            p.scratch.throwY = p.y;
          }
          p.air = air;
          throwBy.set(p.id, by);
        }
        damagePlayer(world, p, damage * f * shield, { by, cause, x, y, knockback: 0 });
      } else damagePlayer(world, p, damage * f * shield, { by, cause, x, y, knockback: KNOCKBACK * f });
    }
    for (const n of [...world.npcs.values()]) {
      if (n.mode === 'dead' || n.carried) continue;
      const f = falloff(Math.hypot(n.x - x, n.y - y) - NPC[n.kind].radius);
      if (f <= 0) continue;
      damageNpc(world, n, damage * f, { by, cause, x, y, knockback: KNOCKBACK * f });
    }
    for (const v of [...world.vehicles.values()]) {
      if (v.cond === 'wreck' || v.carried || (v.lift ?? 0) > 0) continue;
      const spec = VEHICLES[v.kind];
      const dx = v.x - x;
      const dy = v.y - y;
      const dist = Math.hypot(dx, dy);
      const f = falloff(dist - spec.radius);
      if (f <= 0) continue;
      const k = Math.min(THROW.vehicleMax, ((THROW.vehicleBase + damage * THROW.vehiclePerDamage) * f) / spec.mass);
      if (dist > 0.01) { v.vx += (dx / dist) * k; v.vy += (dy / dist) * k; }
      if (k > 120) {
        // the car is blasted into the air and tumbles; whatever it lands on is on the thrower
        if (!(v.air && v.air > 0)) {
          v.scratch.throwX = v.x;
          v.scratch.throwY = v.y;
        }
        v.air = Math.min(THROW.vehicleAirMax, 0.2 + (k / THROW.vehicleMax) * 0.5);
        v.spin = (world.rng() < 0.5 ? -1 : 1) * (3 + 6 * f);
        if (typeof by === 'string' && by !== '' && !v.seats[0]) v.lastDriver = by;
        throwBy.set(v.id, by);
      }
      damageVehicle(world, v, damage * f * VEHICLE_MULT, { by, cause, x, y });
    }
    for (const id of queryAll(world.map, x - radius, y - radius, x + radius, y + radius)) {
      if (!((world.destr.get(id) ?? 0) > 0)) continue;
      if (id >= PROP_ID_MIN) {
        const p = world.map.props[id - PROP_ID_MIN];
        const f = falloff(Math.hypot(p.x - x, p.y - y) - PROP_SPECS[p.kind].radius);
        if (f > 0) damageDestructible(world, id, damage * f * PROP_MULT, { by, cause, x, y });
      } else {
        const b = world.map.buildings[id - BUILDING_ID_MIN];
        const cx = Math.max(b.x, Math.min(x, b.x + b.w));
        const cy = Math.max(b.y, Math.min(y, b.y + b.h));
        const f = falloff(Math.hypot(cx - x, cy - y));
        if (f > 0) damageDestructible(world, id, damage * f * BUILDING_MULT, { by, cause, x, y });
      }
    }
  } finally {
    s.depth--;
  }
}
