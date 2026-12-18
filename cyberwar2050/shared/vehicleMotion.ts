// Arcade top-down car physics. Pure and deterministic: server authority + client prediction of
// the local driver. Owner: agent "gameplay".
import { VEHICLES } from './constants.ts';
import type { Hit, CityCollider } from './physics.ts';
import { BTN } from './types.ts';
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

const STEER_RATE = 7; // how fast the wheel follows the input (per second)
const BRAKE_FACTOR = 1.8; // braking is stronger than accelerating
const ROLL_RESIST = 28; // units/s^2 coasting deceleration
const HANDBRAKE_GRIP = 0.16; // fraction of grip left with the handbrake on
const HANDBRAKE_DECEL = 70;
const SKID_LATERAL = 40;
const RESTITUTION = 0.3;
const WALL_FRICTION = 0.85; // tangential speed kept after scraping a wall
const FULL_TURN_SPEED = 70; // below this speed steering authority fades out

function clamp1(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

/** InputFrame -> controls: my=-1 (W) is throttle +1, mx is steer, BTN.HANDBRAKE is the handbrake. */
export function controlsFromInput(input: InputFrame): DriveControls {
  const t = Number.isFinite(input.my) ? -input.my : 0;
  const s = Number.isFinite(input.mx) ? input.mx : 0;
  return { throttle: clamp1(t), steer: clamp1(s), handbrake: (input.b & BTN.HANDBRAKE) !== 0 };
}

/** Advance one tick against static obstacles only. Mutates v. impactSpeed = speed lost into a wall this tick. */
export function stepVehicleMotion(v: VehicleMotion, c: DriveControls, dt: number, collider: CityCollider): { impactSpeed: number; hit: Hit | null } {
  const spec = VEHICLES[v.kind];
  const throttle = clamp1(c.throttle);

  // steering wheel follows input smoothly
  const target = clamp1(c.steer);
  const ds = target - v.steer;
  const maxDs = STEER_RATE * dt;
  v.steer += ds > maxDs ? maxDs : ds < -maxDs ? -maxDs : ds;

  let fx = Math.cos(v.angle);
  let fy = Math.sin(v.angle);
  let fwd = v.vx * fx + v.vy * fy;
  let lat = -v.vx * fy + v.vy * fx; // + = sliding to the right of the facing

  // longitudinal
  if (throttle > 0.01) {
    if (fwd < -2) fwd = Math.min(0, fwd + spec.accel * BRAKE_FACTOR * throttle * dt);
    else if (fwd < spec.maxSpeed) fwd = Math.min(spec.maxSpeed, fwd + spec.accel * throttle * dt);
  } else if (throttle < -0.01) {
    if (fwd > 2) fwd = Math.max(0, fwd + spec.accel * BRAKE_FACTOR * throttle * dt);
    else if (fwd > -spec.reverse) fwd = Math.max(-spec.reverse, fwd + spec.accel * 0.6 * throttle * dt);
  } else {
    const r = ROLL_RESIST * dt;
    fwd = Math.abs(fwd) <= r ? 0 : fwd - Math.sign(fwd) * r;
  }
  fwd -= fwd * spec.drag * dt;
  if (c.handbrake) {
    const r = HANDBRAKE_DECEL * dt;
    fwd = Math.abs(fwd) <= r ? 0 : fwd - Math.sign(fwd) * r;
  }

  // lateral grip (handbrake cuts it -> drift)
  const grip = spec.grip * (c.handbrake ? HANDBRAKE_GRIP : 1);
  lat *= Math.exp(-grip * dt);
  if (Math.abs(lat) < 0.5) lat = 0;

  // steering: authority grows with speed, inverts in reverse; handbrake tightens the turn
  const authority = Math.min(1, Math.abs(fwd) / FULL_TURN_SPEED);
  const dir = fwd < 0 ? -1 : 1;
  const turn = spec.turn * v.steer * authority * dir * (c.handbrake ? 1.35 : 1);
  v.angle += turn * dt;
  if (v.angle > Math.PI) v.angle -= Math.PI * 2;
  else if (v.angle < -Math.PI) v.angle += Math.PI * 2;

  // velocity stays in world space: the car turns and the old velocity becomes lateral slip,
  // which grip bleeds off next tick. Rebuild from the pre-turn frame.
  v.vx = fwd * fx - lat * fy;
  v.vy = fwd * fy + lat * fx;
  // a little of the forward speed follows the nose immediately (keeps it from feeling icy)
  fx = Math.cos(v.angle);
  fy = Math.sin(v.angle);
  const follow = c.handbrake ? 0.15 : 0.55;
  const nfwd = v.vx * fx + v.vy * fy;
  const nlat = -v.vx * fy + v.vy * fx;
  const keptLat = nlat * (1 - follow);
  v.vx = nfwd * fx - keptLat * fy;
  v.vy = nfwd * fy + keptLat * fx;
  lat = keptLat;

  v.skid = Math.abs(lat) > SKID_LATERAL || (c.handbrake && Math.abs(fwd) > 40);

  // move against static world
  const res = collider.moveCircle(v.x, v.y, spec.radius, v.vx * dt, v.vy * dt);
  v.x = res.x;
  v.y = res.y;
  let impactSpeed = 0;
  if (res.hit) {
    const { nx, ny } = res.hit;
    const vn = v.vx * nx + v.vy * ny;
    if (vn < 0) {
      impactSpeed = -vn;
      const tx = v.vx - vn * nx;
      const ty = v.vy - vn * ny;
      v.vx = tx * WALL_FRICTION - vn * RESTITUTION * nx;
      v.vy = ty * WALL_FRICTION - vn * RESTITUTION * ny;
    }
  }
  if (!Number.isFinite(v.vx) || !Number.isFinite(v.vy)) { v.vx = 0; v.vy = 0; }
  return { impactSpeed, hit: res.hit };
}
