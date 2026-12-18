// STUB — replaced by agent "gameplay". Signatures follow VehiclesModule in ./types.ts.
import type { DamageSource, ServerPlayer, ServerVehicle, World } from './types.ts';
import type { VehicleKind } from '../../shared/types.ts';
export function handleEnterExit(world: World, p: ServerPlayer): void { void world; void p; }
export function updateVehicles(world: World, dt: number): void { void world; void dt; }
export function damageVehicle(world: World, v: ServerVehicle, amount: number, src: DamageSource): void { void world; void src; v.hp -= amount; }
export function spawnInitialVehicles(world: World): void { void world; }
export function spawnVehicle(world: World, kind: VehicleKind, x: number, y: number, angle: number): ServerVehicle {
  const v: ServerVehicle = { id: world.nextId(), kind, x, y, angle, vx: 0, vy: 0, steer: 0, hp: 100, cond: 'ok', burnT: 0, seats: [''], skid: false, color: 0, wreckT: 0, lastDriver: '', scratch: {} };
  world.vehicles.set(v.id, v);
  return v;
}
export function ejectPlayer(world: World, p: ServerPlayer): void { void world; p.vehicle = 0; p.seat = 0; }
