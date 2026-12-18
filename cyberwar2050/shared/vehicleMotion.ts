// Arcade top-down car physics. Pure and deterministic: server authority + client prediction of
// the local driver. Owner: agent "gameplay".
import type { Hit, CityCollider } from './physics.ts';
import type { InputFrame, VehicleKind } from './types.ts';

export interface VehicleMotion {
  kind: VehicleKind;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  steer: number;
  skid: boolean;
}

export interface DriveControls {
  throttle: number; // -1..1, +1 = forward
  steer: number; // -1..1, +1 = turn right (clockwise on screen)
  handbrake: boolean;
}

/** InputFrame -> controls: my=-1 (W) is throttle +1, mx is steer, BTN.HANDBRAKE is the handbrake. */
export function controlsFromInput(input: InputFrame): DriveControls {
  // TODO(gameplay): implement
  void input;
  return { throttle: 0, steer: 0, handbrake: false };
}

/** Advance one tick against static obstacles only. Mutates v. impactSpeed = speed lost into a wall this tick. */
export function stepVehicleMotion(v: VehicleMotion, c: DriveControls, dt: number, collider: CityCollider): { impactSpeed: number; hit: Hit | null } {
  // TODO(gameplay): implement
  void v; void c; void dt; void collider;
  return { impactSpeed: 0, hit: null };
}
