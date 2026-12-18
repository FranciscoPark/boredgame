// Player actions (blaster, blade, nano beam, grenades, revive), projectiles, damage and life cycle.
// Owner: agent "gameplay". Signatures follow CombatModule in ./types.ts.
import {
  DOWNED_BLEED_TIME,
  DOWNED_HP,
  GRENADE,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  RESPAWN_DELAY,
  REVIVE_HP,
  REVIVE_RANGE,
  REVIVE_TIME,
  SPAWN_PROTECTION,
  STAMINA_MAX,
  VEHICLES,
  WEAPONS,
  NPC,
} from '../../shared/constants.ts';
import { BUILDING_ID_MIN, PROP_ID_MIN, PROP_SPECS } from '../../shared/map.ts';
import { angleDiff } from '../../shared/physics.ts';
import type { Actor, DamageCause } from '../../shared/protocol.ts';
import { BTN } from '../../shared/types.ts';
import type { WeaponId } from '../../shared/types.ts';
import type { DamageSource, ServerPlayer, ServerProjectile, World } from './types.ts';
import { damageDestructible, explode } from './destruction.ts';
import { damageVehicle, ejectPlayer } from './vehicles.ts';
import { alarmNpcs, damageNpc } from './npc.ts';
import { dmgMul, dropOnDeath, resetLoot } from './pickups.ts';
import { SPECIALS } from '../../shared/constants.ts';

// ---- local tuning ----
const MUZZLE = 9;
const BUILDING_BOLT_MULT = 0.35;
const BUILDING_BLADE_MULT = 0.5;
const NANO_CONE = 0.6;
const HEAL_EVENT_INTERVAL = 0.25;
const REGEN_DELAY = 5;
const REGEN_RATE = 4;
const REVIVE_DECAY = 0.6; // progress lost per second when nobody tends a downed player
const CREDIT_WINDOW = 10;
const GRENADE_GRAVITY = 420;
const GRENADE_VZ = 125;
const GRENADE_BOUNCE = 0.45;
const BOLT_ALARM_RADIUS = 90;

/** Drone hitbox: matches the hovering sprite (centre 9 above the ground point, radius 10). */
export const DRONE_HOVER = 9;
export const DRONE_HIT_R = 10;

const SLOT_WEAPON: Record<number, WeaponId> = { 1: 'blaster', 2: 'blade', 3: 'nano' };

/** Extra per-grenade state that does not fit ProjectileState. */
const grenadeVz = new WeakMap<ServerProjectile, number>();

// ---------------- helpers ----------------

export function isPlayerId(world: World, a: Actor | number): a is string {
  return typeof a === 'string' && a !== '' && world.players.has(a);
}

export function addChaos(world: World, by: Actor, n: number): void {
  if (typeof by !== 'string' || by === '') return;
  const p = world.players.get(by);
  if (p) p.chaos += n;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Distance from a point to the segment start + t*(d), returning t in [0,1] of the closest approach if within r. */
function segCircleT(x0: number, y0: number, dx: number, dy: number, cx: number, cy: number, r: number): number {
  const fx = x0 - cx;
  const fy = y0 - cy;
  const a = dx * dx + dy * dy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0; // starts inside
  if (a < 1e-9) return -1;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : -1;
}

function endProtection(p: ServerPlayer): void {
  p.protectT = 0;
}

// ---------------- damage & life ----------------

/** The one entry point for hurting a player. Handles protection, dodge i-frames, downed, kill credit. */
export function damagePlayer(world: World, p: ServerPlayer, amount: number, src: DamageSource): void {
  if (p.life === 'dead' || !(amount > 0)) return;
  if (p.protectT > 0 || p.dodgeT > 0) {
    world.emit({ t: 'blocked', target: p.id, x: round1(p.x), y: round1(p.y) });
    return;
  }
  if (src.by !== '' && src.by !== p.id) {
    p.lastAttacker = src.by;
    p.lastAttackerAt = world.time;
  }
  p.scratch.combat_lastDmgAt = world.time;
  // armour (power-up) soaks damage first
  if (p.armor > 0 && p.life === 'alive' && src.cause !== 'bleed' && src.cause !== 'debug') {
    const soak = Math.min(p.armor, amount);
    p.armor -= soak;
    amount -= soak;
    if (amount <= 0) {
      world.emit({ t: 'blocked', target: p.id, x: round1(p.x), y: round1(p.y) });
      return;
    }
  }

  if (src.knockback && p.vehicle === 0) {
    let dx = p.x - src.x;
    let dy = p.y - src.y;
    const d = Math.hypot(dx, dy);
    if (d > 0.001) { dx /= d; dy /= d; } else { const a = world.rng() * Math.PI * 2; dx = Math.cos(a); dy = Math.sin(a); }
    const k = src.knockback * (p.life === 'downed' ? 0.5 : 1);
    p.vx += dx * k;
    p.vy += dy * k;
  }
  world.emit({ t: 'hit', target: p.id, kind: 'player', x: round1(p.x), y: round1(p.y), dmg: Math.round(amount), by: src.by, cause: src.cause });

  if (p.life === 'alive') {
    p.hp -= amount;
    if (p.hp <= 0) goDown(world, p, src.by, src.cause);
  } else {
    // any real hit on a downed player finishes them (finisher)
    p.downHp = 0;
    killPlayer(world, p, src.by, src.cause, true);
  }
}

function goDown(world: World, p: ServerPlayer, by: Actor, cause: DamageCause): void {
  if (p.vehicle !== 0) ejectPlayer(world, p);
  // credit before the state change: once 'downed', creditFor would read the previous downing's attacker
  const credit = creditFor(world, p, by);
  p.hp = 0;
  p.life = 'downed';
  p.downHp = DOWNED_HP;
  p.downT = DOWNED_BLEED_TIME;
  p.reviveT = 0;
  p.reloadT = 0;
  p.healing = '';
  p.sprinting = false;
  downedBy.set(p, credit);
  world.emit({ t: 'down', victim: p.id, by: credit, cause, x: round1(p.x), y: round1(p.y) });
}

/** Who put a player down: a bleed-out (or a self-inflicted finish) still credits them. */
const downedBy = new WeakMap<ServerPlayer, Actor>();

function creditFor(world: World, p: ServerPlayer, by: Actor): Actor {
  if (by !== '' && by !== p.id) return by;
  if (p.life === 'downed') {
    const d = downedBy.get(p);
    if (d !== undefined && d !== '' && d !== p.id) return d;
  }
  if (p.lastAttacker !== '' && p.lastAttacker !== p.id && world.time - p.lastAttackerAt <= CREDIT_WINDOW) return p.lastAttacker;
  return by;
}

function killPlayer(world: World, p: ServerPlayer, by: Actor, cause: DamageCause, finisher = false): void {
  if (p.vehicle !== 0) ejectPlayer(world, p);
  const credit = creditFor(world, p, by);
  p.life = 'dead';
  p.hp = 0;
  p.downHp = 0;
  p.downT = 0;
  p.reviveT = 0;
  p.respawnT = RESPAWN_DELAY;
  p.healing = '';
  p.deaths++;
  dropOnDeath(world, p);
  if (credit !== p.id && isPlayerId(world, credit)) world.players.get(credit)!.kills++;
  world.emit({ t: 'kill', victim: p.id, by: credit, cause, x: round1(p.x), y: round1(p.y), ...(finisher && credit !== p.id ? { finisher: true } : {}) });
}

function revivePlayer(world: World, target: ServerPlayer, by: ServerPlayer): void {
  target.life = 'alive';
  target.hp = REVIVE_HP;
  target.downHp = 0;
  target.downT = 0;
  target.reviveT = 0;
  target.scratch.combat_lastDmgAt = world.time;
  by.revives++;
  world.emit({ t: 'revive', target: target.id, by: by.id, x: round1(target.x), y: round1(target.y) });
}

function addReviveProgress(world: World, target: ServerPlayer, by: ServerPlayer, amount: number): void {
  if (target.life !== 'downed') return;
  target.scratch.combat_tendTick = world.tick;
  target.reviveT = Math.min(1, target.reviveT + amount);
  if (target.reviveT >= 1) revivePlayer(world, target, by);
}

export function respawnPlayer(world: World, p: ServerPlayer): void {
  if (p.vehicle !== 0) ejectPlayer(world, p);
  const s = world.pickSpawnPoint();
  p.x = s.x;
  p.y = s.y;
  p.vx = 0;
  p.vy = 0;
  p.hp = PLAYER_MAX_HP;
  p.life = 'alive';
  p.downHp = 0;
  p.downT = 0;
  p.respawnT = 0;
  p.protectT = SPAWN_PROTECTION;
  p.stamina = STAMINA_MAX;
  p.sprinting = false;
  p.dodgeT = 0;
  p.ammo = WEAPONS.blaster.mag;
  resetLoot(p);
  p.scratch.respawnAt = world.time;
  p.reloadT = 0;
  p.grenades = GRENADE.maxCharges;
  p.grenadeT = 0;
  p.vehicle = 0;
  p.seat = 0;
  p.reviveT = 0;
  p.healing = '';
  p.fireCd = 0;
  p.meleeCd = 0;
  p.lastAttacker = '';
  p.lastAttackerAt = -999;
  p.scratch.combat_lastDmgAt = -999;
  p.scratch.combat_healAcc = 0;
  p.scratch.combat_healT = 0;
  world.emit({ t: 'respawn', id: p.id, x: round1(p.x), y: round1(p.y) });
}

export function updateLife(world: World, dt: number): void {
  for (const p of world.players.values()) {
    if (p.protectT > 0) p.protectT = Math.max(0, p.protectT - dt);
    if (p.life === 'alive') {
      const last = p.scratch.combat_lastDmgAt ?? -999;
      if (p.hp < PLAYER_MAX_HP && world.time - last >= REGEN_DELAY) p.hp = Math.min(PLAYER_MAX_HP, p.hp + REGEN_RATE * dt);
    } else if (p.life === 'downed') {
      if (p.scratch.combat_tendTick !== world.tick && p.reviveT > 0) p.reviveT = Math.max(0, p.reviveT - REVIVE_DECAY * dt);
      p.downT -= dt;
      if (p.downT <= 0) {
        p.downT = 0;
        killPlayer(world, p, '', 'bleed');
      }
    } else {
      p.respawnT -= dt;
      if (p.respawnT <= 0) respawnPlayer(world, p);
    }
  }
}

// ---------------- actions ----------------

export function updatePlayerActions(world: World, p: ServerPlayer, dt: number): void {
  p.healing = '';
  if (p.fireCd > 0) p.fireCd -= dt;
  if (p.meleeCd > 0) p.meleeCd -= dt;
  if (p.reloadT > 0) {
    p.reloadT -= dt;
    if (p.reloadT <= 0) {
      p.reloadT = 0;
      p.ammo = WEAPONS.blaster.mag;
    }
  }
  if (p.grenades < GRENADE.maxCharges) {
    if (p.grenadeT <= 0) p.grenadeT = GRENADE.rechargeTime;
    p.grenadeT -= dt;
    if (p.grenadeT <= 0) {
      p.grenades++;
      p.grenadeT = p.grenades < GRENADE.maxCharges ? GRENADE.rechargeTime : 0;
    }
  } else p.grenadeT = 0;

  const input = p.input;
  const slot = Number.isFinite(input.slot) ? Math.round(input.slot) : 1;
  // slot 4 = the found weapon (if any)
  p.weapon = slot >= 3 ? p.special || 'blaster' : SLOT_WEAPON[slot] ?? p.weapon;
  if (Number.isFinite(input.aim)) p.aim = input.aim;
  if (p.life !== 'alive') {
    p.scratch.combat_healAcc = 0;
    return;
  }
  const b = input.b;
  const driving = p.vehicle !== 0 && p.seat === 0;
  if (driving) return; // drivers drive
  const passenger = p.vehicle !== 0;

  // (friend revive was removed: a downed player gets up only by crawling onto a med kit)

  if (b & BTN.RELOAD && p.ammo < WEAPONS.blaster.mag && p.reloadT <= 0) p.reloadT = WEAPONS.blaster.reload;

  const wantsMelee = !passenger && ((b & BTN.MELEE) !== 0 || (p.weapon === 'blade' && (b & BTN.FIRE) !== 0));
  if (wantsMelee && p.meleeCd <= 0) swingBlade(world, p);

  if (b & BTN.FIRE) {
    if (p.weapon === 'blaster') fireBlaster(world, p);
    else if (p.weapon === 'shotgun' || p.weapon === 'smg' || p.weapon === 'rocket') fireSpecial(world, p);
  }
  if (p.healing === '') flushHeal(world, p);

  if (b & BTN.GRENADE && p.grenades > 0) throwGrenade(world, p);

  if (p.ammo <= 0 && p.reloadT <= 0) p.reloadT = WEAPONS.blaster.reload;
}

function nearestDowned(world: World, p: ServerPlayer, range: number): ServerPlayer | null {
  let best: ServerPlayer | null = null;
  let bd = range * range;
  for (const o of world.players.values()) {
    if (o === p || o.life !== 'downed') continue;
    const d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2;
    if (d <= bd) { bd = d; best = o; }
  }
  return best;
}

function muzzleOffset(world: World, p: ServerPlayer): number {
  if (p.vehicle === 0) return MUZZLE;
  const v = world.vehicles.get(p.vehicle);
  return v ? VEHICLES[v.kind].radius + 4 : MUZZLE;
}

function fireBlaster(world: World, p: ServerPlayer): void {
  const w = WEAPONS.blaster;
  if (p.fireCd > 0 || p.reloadT > 0 || p.ammo <= 0) return;
  endProtection(p);
  p.ammo--;
  p.fireCd = Math.max(0, p.fireCd) + w.fireInterval;
  const off = muzzleOffset(world, p);
  const x = p.x + Math.cos(p.aim) * off;
  const y = p.y + Math.sin(p.aim) * off;
  const a = p.aim + (world.rng() * 2 - 1) * w.spread;
  spawnBolt(world, 'bolt', p.id, x, y, a, w.speed, w.range / w.speed, w.damage * dmgMul(p));
  world.emit({ t: 'shot', by: p.id, x: round1(x), y: round1(y), a: Math.round(a * 1000) / 1000, weapon: 'blaster' });
  alarmNpcs(world, p.x, p.y, BOLT_ALARM_RADIUS);
  if (p.ammo <= 0) p.reloadT = w.reload;
}

/** Found weapons: shotgun spread, SMG stream, rocket. Damage scales with the damage power-up. */
function fireSpecial(world: World, p: ServerPlayer): void {
  const kind = p.weapon as 'shotgun' | 'smg' | 'rocket';
  const w = SPECIALS[kind];
  if (p.fireCd > 0 || p.specialAmmo <= 0 || p.special !== kind) return;
  endProtection(p);
  p.specialAmmo--;
  p.fireCd = Math.max(0, p.fireCd) + w.fireInterval;
  const off = muzzleOffset(world, p);
  const x = p.x + Math.cos(p.aim) * off;
  const y = p.y + Math.sin(p.aim) * off;
  const dmg = w.damage * dmgMul(p);
  for (let i = 0; i < w.pellets; i++) {
    const fan = w.pellets > 1 ? (i / (w.pellets - 1) - 0.5) * 2 * w.spread : 0;
    const a = p.aim + fan + (world.rng() * 2 - 1) * (w.pellets > 1 ? 0.04 : w.spread);
    const pr = spawnBolt(world, kind === 'rocket' ? 'rocket' : 'bolt', p.id, x, y, a, w.speed * (w.pellets > 1 ? 0.9 + world.rng() * 0.2 : 1), w.range / w.speed, dmg);
    pr.cause = kind;
  }
  world.emit({ t: 'shot', by: p.id, x: round1(x), y: round1(y), a: Math.round(p.aim * 1000) / 1000, weapon: kind });
  alarmNpcs(world, p.x, p.y, BOLT_ALARM_RADIUS);
  if (p.specialAmmo <= 0) {
    // out of ammo: the found weapon is used up
    p.special = '';
    p.weapon = 'blaster';
  }
}

/** Shared by players and drones. */
export function spawnBolt(world: World, kind: 'bolt' | 'npcBolt' | 'rocket', owner: Actor | number, x: number, y: number, a: number, speed: number, life: number, damage: number): ServerProjectile {
  const pr: ServerProjectile = {
    id: world.nextId(),
    kind,
    x,
    y,
    vx: Math.cos(a) * speed,
    vy: Math.sin(a) * speed,
    z: 0,
    owner: owner as ServerProjectile['owner'],
    life,
    damage,
    traveled: 0,
  };
  world.projectiles.set(pr.id, pr);
  return pr;
}

function swingBlade(world: World, p: ServerPlayer): void {
  const w = { ...WEAPONS.blade, damage: WEAPONS.blade.damage * dmgMul(p) };
  endProtection(p);
  p.meleeCd = w.cooldown;
  world.emit({ t: 'swing', by: p.id, x: round1(p.x), y: round1(p.y), a: Math.round(p.aim * 1000) / 1000 });
  const half = w.arc / 2;
  const src: DamageSource = { by: p.id, cause: 'blade', x: p.x, y: p.y, knockback: w.knockback };
  const inArc = (tx: number, ty: number, tr: number) => {
    const d = Math.hypot(tx - p.x, ty - p.y);
    if (d > w.range + tr) return false;
    if (d < tr + PLAYER_RADIUS) return true;
    return Math.abs(angleDiff(p.aim, Math.atan2(ty - p.y, tx - p.x))) <= half;
  };
  for (const o of world.players.values()) {
    if (o === p || o.life === 'dead' || o.vehicle !== 0) continue;
    if (inArc(o.x, o.y, PLAYER_RADIUS)) damagePlayer(world, o, w.damage, src);
  }
  for (const n of world.npcs.values()) {
    if (n.mode === 'dead') continue;
    if (inArc(n.x, n.y, NPC[n.kind].radius)) damageNpc(world, n, w.damage, src);
  }
  for (const v of world.vehicles.values()) {
    if (v.cond === 'wreck' || v.id === p.vehicle) continue;
    if (inArc(v.x, v.y, VEHICLES[v.kind].radius)) damageVehicle(world, v, w.damage, src);
  }
  const r = w.range + 10;
  const ids = world.collider.query(p.x - r, p.y - r, p.x + r, p.y + r);
  for (const id of [...ids]) {
    if (id >= PROP_ID_MIN) {
      const pr = world.map.props[id - PROP_ID_MIN];
      if (!inArc(pr.x, pr.y, PROP_SPECS[pr.kind].radius)) continue;
      world.emit({ t: 'hit', target: id, kind: 'prop', x: pr.x, y: pr.y, dmg: w.damage, by: p.id, cause: 'blade' });
      damageDestructible(world, id, w.damage, src);
    } else {
      const bd = world.map.buildings[id - BUILDING_ID_MIN];
      const cx = Math.max(bd.x, Math.min(p.x, bd.x + bd.w));
      const cy = Math.max(bd.y, Math.min(p.y, bd.y + bd.h));
      if (!inArc(cx, cy, 0)) continue;
      const dmg = w.damage * BUILDING_BLADE_MULT;
      world.emit({ t: 'hit', target: id, kind: 'building', x: round1(cx), y: round1(cy), dmg: Math.round(dmg), by: p.id, cause: 'blade' });
      damageDestructible(world, id, dmg, src);
    }
  }
}

function nanoBeam(world: World, p: ServerPlayer, dt: number): void {
  const w = WEAPONS.nano;
  let best: ServerPlayer | null = null;
  let bestScore = -Infinity;
  for (const o of world.players.values()) {
    if (o === p || o.life === 'dead') continue;
    const d = Math.hypot(o.x - p.x, o.y - p.y);
    if (d > w.range + PLAYER_RADIUS) continue;
    if (Math.abs(angleDiff(p.aim, Math.atan2(o.y - p.y, o.x - p.x))) > NANO_CONE) continue;
    if (o.life === 'alive' && o.hp >= PLAYER_MAX_HP) continue;
    // downed first, then the most hurt, then the closest
    const score = (o.life === 'downed' ? 1000 : 0) + (PLAYER_MAX_HP - o.hp) - d * 0.05;
    if (score > bestScore) { bestScore = score; best = o; }
  }
  if (!best) return;
  p.healing = best.id;
  lastHealTarget.set(p, best.id);
  if (best.life === 'downed') {
    addReviveProgress(world, best, p, (dt / REVIVE_TIME) * w.reviveMultiplier);
    return;
  }
  const amount = Math.min(PLAYER_MAX_HP - best.hp, w.healPerSec * dt);
  best.hp += amount;
  p.scratch.combat_healAcc = (p.scratch.combat_healAcc ?? 0) + amount;
  p.scratch.combat_healT = (p.scratch.combat_healT ?? 0) + dt;
  if (p.scratch.combat_healT >= HEAL_EVENT_INTERVAL) emitHeal(world, p, best);
}

function emitHeal(world: World, p: ServerPlayer, target: ServerPlayer): void {
  const acc = p.scratch.combat_healAcc ?? 0;
  if (acc >= 0.5) world.emit({ t: 'heal', by: p.id, target: target.id, amount: Math.round(acc), x: round1(target.x), y: round1(target.y) });
  p.scratch.combat_healAcc = 0;
  p.scratch.combat_healT = 0;
}

function flushHeal(world: World, p: ServerPlayer): void {
  const acc = p.scratch.combat_healAcc ?? 0;
  const target = lastHealTarget.get(p);
  if (acc >= 0.5 && target) {
    const t = world.players.get(target);
    world.emit({ t: 'heal', by: p.id, target, amount: Math.round(acc), x: round1(t ? t.x : p.x), y: round1(t ? t.y : p.y) });
  }
  p.scratch.combat_healAcc = 0;
  p.scratch.combat_healT = 0;
}
const lastHealTarget = new WeakMap<ServerPlayer, string>();

function throwGrenade(world: World, p: ServerPlayer): void {
  endProtection(p);
  p.grenades--;
  if (p.grenadeT <= 0) p.grenadeT = GRENADE.rechargeTime;
  const off = p.vehicle !== 0 ? muzzleOffset(world, p) : 8;
  let x = p.x + Math.cos(p.aim) * off;
  let y = p.y + Math.sin(p.aim) * off;
  const fixed = world.collider.resolveCircle(x, y, 2);
  x = fixed.x;
  y = fixed.y;
  const pr: ServerProjectile = {
    id: world.nextId(),
    kind: 'grenade',
    x,
    y,
    vx: Math.cos(p.aim) * GRENADE.speed + p.vx * 0.35,
    vy: Math.sin(p.aim) * GRENADE.speed + p.vy * 0.35,
    z: 6,
    owner: p.id,
    life: GRENADE.fuse,
    damage: GRENADE.damage,
    traveled: 0,
  };
  grenadeVz.set(pr, GRENADE_VZ);
  world.projectiles.set(pr.id, pr);
  world.emit({ t: 'throw', by: p.id, x: round1(x), y: round1(y), a: Math.round(p.aim * 1000) / 1000 });
}

// ---------------- projectiles ----------------

export function updateProjectiles(world: World, dt: number): void {
  for (const pr of [...world.projectiles.values()]) {
    if (pr.kind === 'grenade') updateGrenade(world, pr, dt);
    else updateBolt(world, pr, dt);
  }
}

function updateGrenade(world: World, pr: ServerProjectile, dt: number): void {
  let vz = grenadeVz.get(pr) ?? 0;
  const res = world.collider.moveCircle(pr.x, pr.y, 2, pr.vx * dt, pr.vy * dt);
  pr.traveled += Math.hypot(res.x - pr.x, res.y - pr.y);
  pr.x = res.x;
  pr.y = res.y;
  if (res.hit) {
    const vn = pr.vx * res.hit.nx + pr.vy * res.hit.ny;
    if (vn < 0) {
      pr.vx = (pr.vx - 2 * vn * res.hit.nx) * 0.6;
      pr.vy = (pr.vy - 2 * vn * res.hit.ny) * 0.6;
    }
  }
  pr.z += vz * dt;
  vz -= GRENADE_GRAVITY * dt;
  if (pr.z <= 0) {
    pr.z = 0;
    if (vz < -40) {
      vz = -vz * GRENADE_BOUNCE;
      pr.vx *= 0.7;
      pr.vy *= 0.7;
    } else {
      vz = 0;
      const f = Math.exp(-4 * dt);
      pr.vx *= f;
      pr.vy *= f;
    }
  }
  grenadeVz.set(pr, vz);
  pr.life -= dt;
  if (pr.life <= 0) {
    world.projectiles.delete(pr.id);
    explode(world, pr.x, pr.y, GRENADE.radius, pr.damage, pr.owner as Actor, 'grenade');
  }
}

function updateBolt(world: World, pr: ServerProjectile, dt: number): void {
  const dx = pr.vx * dt;
  const dy = pr.vy * dt;
  const x0 = pr.x;
  const y0 = pr.y;
  const isNpcBolt = pr.kind === 'npcBolt';
  const ownerP = typeof pr.owner === 'string' ? world.players.get(pr.owner) : undefined;
  const ownerVehicle = ownerP ? ownerP.vehicle : 0;

  let bestT = 2;
  let hitKind: 'static' | 'player' | 'npc' | 'vehicle' | '' = '';
  let hitRef: unknown = null;

  const ray = world.collider.raycast(x0, y0, x0 + dx, y0 + dy, 0);
  if (ray) {
    const len = Math.hypot(dx, dy) || 1;
    bestT = Math.hypot(ray.x - x0, ray.y - y0) / len;
    hitKind = 'static';
    hitRef = ray;
  }
  for (const p of world.players.values()) {
    if (p.life === 'dead' || p.id === pr.owner || p.dodgeT > 0) continue;
    if (p.vehicle !== 0) {
      const v = world.vehicles.get(p.vehicle);
      if (!v || v.kind !== 'bike' || p.vehicle === ownerVehicle) continue; // car bodies shield occupants
    }
    const t = segCircleT(x0, y0, dx, dy, p.x, p.y, PLAYER_RADIUS + 1);
    if (t >= 0 && t < bestT) { bestT = t; hitKind = 'player'; hitRef = p; }
  }
  if (!isNpcBolt) {
    for (const n of world.npcs.values()) {
      if (n.mode === 'dead') continue;
      let t = segCircleT(x0, y0, dx, dy, n.x, n.y, NPC[n.kind].radius + 1);
      if (n.kind === 'drone') {
        // drones are drawn hovering ~9 units above their ground point: the hitbox covers both
        const t2 = segCircleT(x0, y0, dx, dy, n.x, n.y - DRONE_HOVER, DRONE_HIT_R);
        if (t2 >= 0 && (t < 0 || t2 < t)) t = t2;
        const t3 = segCircleT(x0, y0, dx, dy, n.x, n.y, DRONE_HIT_R);
        if (t3 >= 0 && (t < 0 || t3 < t)) t = t3;
      }
      if (t >= 0 && t < bestT) { bestT = t; hitKind = 'npc'; hitRef = n; }
    }
  }
  for (const v of world.vehicles.values()) {
    if (v.id === ownerVehicle) continue;
    const t = segCircleT(x0, y0, dx, dy, v.x, v.y, VEHICLES[v.kind].radius);
    if (t >= 0 && t < bestT) { bestT = t; hitKind = 'vehicle'; hitRef = v; }
  }

  if (hitKind === '') {
    pr.x += dx;
    pr.y += dy;
    pr.traveled += Math.hypot(dx, dy);
    pr.life -= dt;
    if (pr.life <= 0) {
      world.projectiles.delete(pr.id);
      if (pr.kind === 'rocket') explode(world, pr.x, pr.y, SPECIALS.rocket.radius, pr.damage, pr.owner as Actor, 'grenade');
    }
    return;
  }
  world.projectiles.delete(pr.id);
  const hx = x0 + dx * bestT;
  const hy = y0 + dy * bestT;
  const by = pr.owner as Actor;
  if (pr.kind === 'rocket') {
    // rockets explode on whatever they touch
    explode(world, hx - Math.cos(Math.atan2(dy, dx)) * 2, hy - Math.sin(Math.atan2(dy, dx)) * 2, SPECIALS.rocket.radius, pr.damage, by, 'grenade');
    return;
  }
  const cause: DamageCause = isNpcBolt ? 'npc' : pr.cause ?? 'blaster';
  const src: DamageSource = { by, cause, x: x0, y: y0, knockback: isNpcBolt ? 40 : 55 };
  if (hitKind === 'player') damagePlayer(world, hitRef as ServerPlayer, pr.damage, src);
  else if (hitKind === 'npc') damageNpc(world, hitRef as Parameters<typeof damageNpc>[1], pr.damage, src);
  else if (hitKind === 'vehicle') damageVehicle(world, hitRef as Parameters<typeof damageVehicle>[1], pr.damage, src);
  else {
    const id = (hitRef as { id: number }).id;
    const isProp = id >= PROP_ID_MIN;
    const dmg = isProp ? pr.damage : pr.damage * BUILDING_BOLT_MULT;
    world.emit({ t: 'hit', target: id, kind: isProp ? 'prop' : 'building', x: round1(hx), y: round1(hy), dmg: Math.round(dmg * 10) / 10, by, cause });
    damageDestructible(world, id, dmg, src);
  }
}
