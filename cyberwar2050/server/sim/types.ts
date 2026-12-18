// The contract between the world/engine (World.ts) and the gameplay systems
// (combat.ts, vehicles.ts, destruction.ts, npc.ts). Owner: orchestrator.
//
// Tick order inside World.step(dt) — every system function is called exactly here:
//   1. World: pop one queued InputFrame per player into p.input (repeat last if queue empty,
//      but with all *edge* bits (DODGE, MELEE, GRENADE, RELOAD, INTERACT_PRESSED, HORN) cleared)
//   2. vehicles.handleEnterExit(world, p)          for every player (INTERACT_PRESSED edge)
//   3. World: on-foot movement (shared/movement.ts stepCharacter) for players with vehicle === 0
//   4. combat.updatePlayerActions(world, p, dt)    for every player (weapons, grenade, heal, revive)
//   5. vehicles.updateVehicles(world, dt)          driving (driver's input), collisions, ram, burning
//   6. npc.updateNpcs(world, dt)                   wander, flee, hostile AI, npc spawning
//   7. combat.updateProjectiles(world, dt)
//   8. destruction.updateDestruction(world, dt)    queued chain explosions, wreck cleanup
//   9. combat.updateLife(world, dt)                downed bleed-out, respawn timers, protection, regen
//  10. World: separate overlapping characters (players/npcs push each other apart)
//  11. World: every SNAPSHOT_EVERY ticks build + send snapshots, clear dirty sets and events
//
// World.reset() (map reset) and World creation call, in order:
//   destruction.initDestructibles(world) -> vehicles.spawnInitialVehicles(world) -> npc.spawnInitialNpcs(world)
// and spawn every player via combat.respawnPlayer(world, p).

import type { CityMap } from '../../shared/map.ts';
import type { CityCollider } from '../../shared/physics.ts';
import type { DamageCause, GameEvent, Actor } from '../../shared/protocol.ts';
import type {
  EntityId,
  InputFrame,
  NpcState,
  PlayerId,
  PickupState,
  PlayerState,
  ProjectileState,
  VehicleState,
} from '../../shared/types.ts';

export interface ServerPlayer extends PlayerState {
  input: InputFrame; // the frame being applied this tick
  prevButtons: number; // buttons of the previous applied frame (for edges systems derive themselves)
  // movement bookkeeping (owned by movement.ts)
  dodgeCd: number;
  dodgeDx: number;
  dodgeDy: number;
  // combat bookkeeping (owned by combat.ts)
  fireCd: number;
  meleeCd: number;
  lastAttacker: Actor;
  lastAttackerAt: number;
  // free-form per-system scratch space; systems namespace their keys, e.g. scratch.combat_x
  scratch: Record<string, number>;
  grip?: number; // weather ground grip fed to stepCharacter (not sent; clients get it from RoundInfo.weather)
  impact?: number; // stepCharacter output: speed lost into a wall this tick
}

export interface ServerVehicle extends VehicleState {
  grip?: number; // weather tyre grip fed to stepVehicleMotion
  wreckT: number; // seconds left before a wreck despawns
  lastDriver: PlayerId | ''; // credit for kills by explosion / ramming
  scratch: Record<string, number>;
}

export interface ServerNpc extends NpcState {
  vx: number;
  vy: number;
  target: PlayerId | '';
  cd: number;
  tx: number; // wander target
  ty: number;
  scratch: Record<string, number>;
}

export interface ServerProjectile extends ProjectileState {
  life: number; // seconds left
  damage: number;
  cause?: DamageCause; // what hit events say (default: blaster / npc)
  traveled: number;
}

export interface ServerPickup extends PickupState {
  spot: number; // index of the fixed spot it belongs to, -1 for a drop
  ammo: number; // weapons: ammo left (a dropped weapon keeps its ammo)
  life: number; // drops vanish when this runs out (Infinity for spot pickups)
}

export interface DamageSource {
  by: Actor; // who gets credit
  cause: DamageCause;
  x: number; // origin of the damage, for knockback direction
  y: number;
  knockback?: number; // impulse strength in units/s
}

export interface World {
  readonly map: CityMap;
  readonly collider: CityCollider; // hpOf is wired to the destructible hp table
  readonly time: number; // sim seconds since room creation
  readonly tick: number;
  readonly debug: boolean;
  rng(): number; // non-deterministic is fine on the server

  players: Map<PlayerId, ServerPlayer>;
  vehicles: Map<EntityId, ServerVehicle>;
  npcs: Map<EntityId, ServerNpc>;
  projectiles: Map<EntityId, ServerProjectile>;
  pickups: Map<EntityId, ServerPickup>;
  /** hp of every building and prop by map id. Write only through setDestructibleHp. */
  readonly destr: Map<number, number>;

  nextId(): EntityId; // unique ids >= DYNAMIC_ID_MIN
  emit(ev: GameEvent): void;
  setDestructibleHp(id: number, hp: number): void; // marks it dirty for the next snapshot
  /** Players on foot or in vehicles, alive or downed, within r of (x,y). */
  playersNear(x: number, y: number, r: number): ServerPlayer[];
  /** A free spot (no static overlap) near the requested point for a circle of radius r. */
  findFreeSpot(x: number, y: number, r: number): { x: number; y: number };
  /** Pick a respawn point far from other living players. */
  pickSpawnPoint(): { x: number; y: number };
}

// ---- function signatures each gameplay file must export (checked by World.ts imports) ----
export type CombatModule = {
  updatePlayerActions(world: World, p: ServerPlayer, dt: number): void;
  updateProjectiles(world: World, dt: number): void;
  updateLife(world: World, dt: number): void;
  /** The one entry point for hurting a player. Handles protection, dodge i-frames, downed, kill credit. */
  damagePlayer(world: World, p: ServerPlayer, amount: number, src: DamageSource): void;
  respawnPlayer(world: World, p: ServerPlayer): void;
};

export type VehiclesModule = {
  handleEnterExit(world: World, p: ServerPlayer): void;
  updateVehicles(world: World, dt: number): void;
  damageVehicle(world: World, v: ServerVehicle, amount: number, src: DamageSource): void;
  spawnInitialVehicles(world: World): void;
  spawnVehicle(world: World, kind: VehicleState['kind'], x: number, y: number, angle: number): ServerVehicle;
  /** Remove a player from whatever vehicle they occupy (on death, disconnect). */
  ejectPlayer(world: World, p: ServerPlayer): void;
};

export type DestructionModule = {
  initDestructibles(world: World): void;
  updateDestruction(world: World, dt: number): void;
  damageDestructible(world: World, id: number, amount: number, src: DamageSource): void;
  /** Radial damage to everything (players, npcs, vehicles, props, buildings) + 'explosion' event. */
  explode(world: World, x: number, y: number, radius: number, damage: number, by: Actor, source: 'grenade' | 'vehicle' | 'prop' | 'building' | 'debug' | 'capsule'): void;
};

export type NpcModule = {
  spawnInitialNpcs(world: World): void;
  updateNpcs(world: World, dt: number): void;
  damageNpc(world: World, n: ServerNpc, amount: number, src: DamageSource): void;
  /** Stops all npc spawning and removes current npcs (debug op clearNpcs). */
  clearNpcs(world: World): void;
};
