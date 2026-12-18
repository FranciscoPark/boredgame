// Pickups that grow a player during a round: found weapons (slot 4), power-ups, med kits.
// Server-authoritative. Fixed spots are chosen per round from the city's spawn points; a taken
// spot pickup comes back after a timer. Crates and hostile robots sometimes drop one. On death a
// player drops the found weapon (with its ammo) where they fell and loses all power-ups, so getting
// stronger matters but a leader cannot snowball forever. Everything resets with the round.
import { BUILDING_LOOT, CAPSULE, MED_HEAL, MED_REVIVE_HP, PICKUP, PLAYER_MAX_HP, POWERUP, RAMPAGE, SPECIALS } from '../../shared/constants.ts';
import { speedMulOf } from '../../shared/movement.ts';
import type { PickupKind, SpecialWeapon } from '../../shared/types.ts';
import type { ServerPickup, ServerPlayer, World } from './types.ts';
import { explode } from './destruction.ts';

const WEAPONS: SpecialWeapon[] = ['shotgun', 'smg', 'rocket'];
const POWERS: PickupKind[] = ['dmg', 'speed', 'armor'];

interface Spot {
  x: number;
  y: number;
  group: 'weapon' | 'power' | 'med';
  respawnT: number; // > 0 while empty
}
const spots = new WeakMap<World, Spot[]>();

/** Supply capsule cycle per world: counts down to the next drop, then a warning, then the landing. */
interface CapsuleState {
  next: number; // seconds until the next warning
  falling: { x: number; y: number; left: number; marker: number } | null;
}
const capsules = new WeakMap<World, CapsuleState>();

const pick = <T>(world: World, arr: readonly T[]): T => arr[Math.floor(world.rng() * arr.length) % arr.length];

function kindFor(world: World, group: Spot['group']): PickupKind {
  return group === 'weapon' ? pick(world, WEAPONS) : group === 'power' ? pick(world, POWERS) : 'med';
}

function add(world: World, kind: PickupKind, x: number, y: number, spot: number, life: number, ammo?: number): ServerPickup {
  const p: ServerPickup = {
    id: world.nextId(),
    kind,
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    spot,
    ammo: ammo ?? (kind in SPECIALS ? SPECIALS[kind as SpecialWeapon].ammo : 0),
    life,
  };
  world.pickups.set(p.id, p);
  return p;
}

/** New round: clear everything and place the fixed spots. */
export function initPickups(world: World): void {
  world.pickups.clear();
  const cands = [...world.map.spawns];
  for (let i = cands.length - 1; i > 0; i--) {
    const j = Math.floor(world.rng() * (i + 1));
    [cands[i], cands[j]] = [cands[j], cands[i]];
  }
  const list: Spot[] = [];
  const groups: Spot['group'][] = [
    ...Array(PICKUP.weaponSpots).fill('weapon'),
    ...Array(PICKUP.powerSpots).fill('power'),
    ...Array(PICKUP.medSpots).fill('med'),
  ];
  for (let i = 0; i < groups.length && i < cands.length; i++) {
    // offset from the player spawn point so a respawning player does not stand on it
    const c = world.findFreeSpot(cands[i].x + 20, cands[i].y + 10, 5);
    list.push({ x: c.x, y: c.y, group: groups[i], respawnT: 0 });
  }
  spots.set(world, list);
  capsules.set(world, { next: CAPSULE.first, falling: null });
  list.forEach((s, i) => add(world, kindFor(world, s.group), s.x, s.y, i, Infinity));
}

/** Apply a pickup to a player. Returns false when it would do nothing (e.g. med at full health). */
export function applyPickup(p: ServerPlayer, pk: ServerPickup): boolean {
  switch (pk.kind) {
    case 'shotgun':
    case 'smg':
    case 'rocket':
      {
        const same = p.special === pk.kind;
        if (same && p.specialAmmo >= SPECIALS[pk.kind].ammo * 2) return false;
        p.specialAmmo = same ? Math.min(SPECIALS[pk.kind].ammo * 2, p.specialAmmo + pk.ammo) : pk.ammo;
        p.special = pk.kind;
        return true;
      }
    case 'dmg':
      if (p.dmgUp >= POWERUP.maxStacks) return false;
      p.dmgUp++;
      return true;
    case 'speed':
      if (p.speedUp >= POWERUP.maxStacks) return false;
      p.speedUp++;
      refreshSpeed(p);
      return true;
    case 'armor':
      if (p.armor >= POWERUP.armorMax) return false;
      p.armor = Math.min(POWERUP.armorMax, p.armor + POWERUP.armorPerPickup);
      return true;
    case 'coin':
      return true; // points are paid by the round system on the 'pickup' event
    case 'capsuleDrop':
      return false; // only a marker of where the capsule will land
    case 'capsule':
      // the strongest loot: a fully loaded RPG, armour and a damage stack
      p.special = 'rocket';
      p.specialAmmo = CAPSULE.rocketAmmo;
      p.armor = Math.min(POWERUP.armorMax, p.armor + CAPSULE.armor);
      p.dmgUp = Math.min(POWERUP.maxStacks, p.dmgUp + CAPSULE.dmgUp);
      return true;
    case 'med':
      if (p.life === 'downed') {
        // crawling onto a med kit gets a downed player back up
        p.life = 'alive';
        p.hp = MED_REVIVE_HP;
        p.downHp = 0;
        p.downT = 0;
        p.reviveT = 0;
        return true;
      }
      if (p.hp >= PLAYER_MAX_HP) return false;
      p.hp = Math.min(PLAYER_MAX_HP, p.hp + MED_HEAL);
      return true;
  }
}

export function updatePickups(world: World, dt: number): void {
  updateCapsule(world, dt);
  const list = spots.get(world) ?? [];
  // respawn taken spots
  list.forEach((s, i) => {
    if (s.respawnT <= 0) return;
    s.respawnT -= dt;
    if (s.respawnT <= 0) {
      s.respawnT = 0;
      add(world, kindFor(world, s.group), s.x, s.y, i, Infinity);
    }
  });
  for (const pk of [...world.pickups.values()]) {
    if (pk.life !== Infinity) {
      pk.life -= dt;
      if (pk.life <= 0) {
        world.pickups.delete(pk.id);
        continue;
      }
    }
    for (const p of world.players.values()) {
      if (pk.kind === 'capsuleDrop') break;
      if (p.vehicle !== 0 || p.life === 'dead' || (p.life === 'downed' && pk.kind !== 'med')) continue;
      if (p.heli || p.carried || (p.lift ?? 0) > 0) continue; // not from up in the air
      if (Math.hypot(p.x - pk.x, p.y - pk.y) > PICKUP.radius) continue;
      if (!applyPickup(p, pk)) continue;
      world.pickups.delete(pk.id);
      world.emit({ t: 'pickup', id: pk.id, kind: pk.kind, by: p.id, x: pk.x, y: pk.y, ...(pk.kind === 'coin' ? { value: pk.value ?? 0 } : {}) });
      const s = pk.spot >= 0 ? list[pk.spot] : undefined;
      if (s) s.respawnT = s.group === 'weapon' ? PICKUP.weaponRespawn : s.group === 'power' ? PICKUP.powerRespawn : PICKUP.medRespawn;
      break;
    }
  }
}

/** Supply capsule: warn everyone, grow a shadow, slam down (damaging what it lands on), wait to be claimed. */
function updateCapsule(world: World, dt: number): void {
  const st = capsules.get(world);
  if (!st) return;
  if (st.falling) {
    const f = st.falling;
    f.left -= dt;
    const marker = world.pickups.get(f.marker);
    if (marker) marker.value = Math.max(0, Math.ceil(f.left));
    if (f.left > 0) return;
    world.pickups.delete(f.marker);
    st.falling = null;
    st.next = CAPSULE.interval;
    // an unclaimed older capsule is replaced
    for (const pk of [...world.pickups.values()]) if (pk.kind === 'capsule') world.pickups.delete(pk.id);
    explode(world, f.x, f.y, CAPSULE.impactRadius, CAPSULE.impactDamage, '', 'capsule');
    add(world, 'capsule', f.x, f.y, -1, Infinity);
    world.emit({ t: 'capsuleLanded', x: Math.round(f.x), y: Math.round(f.y) });
    return;
  }
  st.next -= dt;
  if (st.next > 0) return;
  // an open spot: a random player spawn point (sidewalks, plazas), nudged free of obstacles
  const s = world.map.spawns[Math.floor(world.rng() * world.map.spawns.length) % world.map.spawns.length];
  const c = world.findFreeSpot(s.x + (world.rng() - 0.5) * 40, s.y + (world.rng() - 0.5) * 40, 14);
  const m = add(world, 'capsuleDrop', c.x, c.y, -1, CAPSULE.warn + 1);
  m.value = CAPSULE.warn;
  st.falling = { x: c.x, y: c.y, left: CAPSULE.warn, marker: m.id };
  world.emit({ t: 'capsuleIncoming', x: Math.round(c.x), y: Math.round(c.y), in: CAPSULE.warn });
}

/** Seconds until the next capsule warning (tests). */
export function capsuleState(world: World): CapsuleState | undefined {
  return capsules.get(world);
}

/** On death: drop the found weapon where the player fell, lose all power-ups. */
export function dropOnDeath(world: World, p: ServerPlayer): void {
  if (p.special && p.specialAmmo > 0) add(world, p.special, p.x, p.y, -1, PICKUP.droppedLife, p.specialAmmo);
  resetLoot(p);
}

export function resetLoot(p: ServerPlayer): void {
  p.special = '';
  p.specialAmmo = 0;
  p.dmgUp = 0;
  p.speedUp = 0;
  p.armor = 0;
  refreshSpeed(p);
  if (p.weapon === 'shotgun' || p.weapon === 'smg' || p.weapon === 'rocket') p.weapon = 'blaster';
}

/** On death the round system drops a share of the victim's score as a coin pile anyone can grab. */
export function dropCoins(world: World, x: number, y: number, value: number): void {
  if (!(value > 0)) return;
  const c = add(world, 'coin', x + (world.rng() - 0.5) * 6, y + (world.rng() - 0.5) * 6, -1, PICKUP.coinLife);
  c.value = Math.round(value);
}

/** A smashed crate sometimes holds a weapon or a power-up. */
export function dropFromCrate(world: World, x: number, y: number): void {
  if (world.rng() >= PICKUP.crateDropChance) return;
  ({ x, y } = world.findFreeSpot(x, y, 6));
  add(world, world.rng() < 0.5 ? pick(world, WEAPONS) : pick(world, POWERS), x, y, -1, PICKUP.droppedLife);
}

/** A collapsed building spills loot from its rubble: more and better the bigger it was. */
export function dropFromBuilding(world: World, b: { id: number; x: number; y: number; w: number; h: number }): void {
  const tiles = (b.w / 16) * (b.h / 16);
  const kinds: PickupKind[] = [];
  if (tiles < BUILDING_LOOT.smallTiles) {
    if (world.rng() < BUILDING_LOOT.smallChance) kinds.push(world.rng() < 0.5 ? 'med' : pick(world, POWERS));
  } else if (tiles < BUILDING_LOOT.largeTiles) {
    kinds.push(world.rng() < 0.5 ? pick(world, WEAPONS) : pick(world, POWERS));
    kinds.push(world.rng() < 0.5 ? 'med' : 'coin');
  } else {
    kinds.push(pick(world, WEAPONS), pick(world, POWERS), 'med');
    if (tiles >= BUILDING_LOOT.hugeTiles) kinds.push('coin');
  }
  if (!kinds.length) return;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const items: { id: number; kind: PickupKind; x: number; y: number }[] = [];
  kinds.forEach((kind, i) => {
    // scatter around the footprint (on the rubble or just outside it), free of obstacles
    const a = (i / kinds.length) * Math.PI * 2 + world.rng() * 0.8;
    const r = Math.max(b.w, b.h) / 2 + 6 + world.rng() * 14;
    const spot = world.findFreeSpot(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 5);
    const pk = add(world, kind, spot.x, spot.y, -1, BUILDING_LOOT.life);
    if (kind === 'coin') pk.value = Math.round(BUILDING_LOOT.coinBase + tiles / 8);
    items.push({ id: pk.id, kind, x: pk.x, y: pk.y });
  });
  world.emit({ t: 'buildingLoot', id: b.id, x: Math.round(cx), y: Math.round(cy), items });
}

/** A destroyed hostile robot sometimes drops a med kit. */
export function dropFromRobot(world: World, x: number, y: number): void {
  if (world.rng() >= PICKUP.robotMedChance) return;
  // land on reachable ground: a robot can die against a wall, a prop or a wreck
  const s = world.findFreeSpot(x, y, 6);
  add(world, 'med', s.x, s.y, -1, PICKUP.droppedLife);
}

/** Damage multiplier from power-ups and rampage. */
export function dmgMul(p: ServerPlayer): number {
  return (1 + p.dmgUp * POWERUP.dmgPerStack) * ((p.rampage ?? 0) > 0 ? RAMPAGE.damage : 1);
}

/** The one place the server sets a player's on-foot speed multiplier (power-ups x rampage). */
export function refreshSpeed(p: ServerPlayer): void {
  (p as { speedMul?: number }).speedMul = speedMulOf(p.speedUp, p.rampage ?? 0);
}
