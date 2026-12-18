// Arcade top-down car physics. Pure and deterministic: server authority + client prediction of
// the local driver. Owner: agent "gameplay".
import { THROW, VEHICLES } from './constants.ts';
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
  air?: number; // seconds airborne after a blast
  spin?: number; // rad/s while airborne
  grip?: number; // tyre grip from the weather (1 = dry; rain ~0.7, snow 0.5 -> 0.28)
}

export interface DriveControls {
  throttle: number; // -1..1, +1 = forward (legacy tank-style control, used when dirX/dirY are absent)
  steer: number; // -1..1, +1 = turn right (clockwise on screen)
  handbrake: boolean;
  /** Direction driving (default): the screen direction the player holds; the car turns to face it and drives. */
  dirX?: number;
  dirY?: number;
}

// direction driving: easy, like walking
const EASY_SPEED = 0.82; // fraction of the vehicle's top speed
const EASY_TURN = 1.6; // turn rate multiplier
const EASY_MIN_AUTHORITY = 0.45; // can turn even when nearly stopped
const EASY_BRAKE = 420; // units/s^2 when no key is held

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
  const mx = Number.isFinite(input.mx) ? clamp1(input.mx) : 0;
  const my = Number.isFinite(input.my) ? clamp1(input.my) : 0;
  return { throttle: clamp1(-my), steer: mx, handbrake: (input.b & BTN.HANDBRAKE) !== 0, dirX: mx, dirY: my };
}

/** Direction driving: turn toward the held screen direction, drive when roughly facing it, brake when nothing is held. */
function easyDrive(v: VehicleMotion, c: DriveControls, dt: number): DriveControls {
  const dx = c.dirX ?? 0;
  const dy = c.dirY ?? 0;
  const len = Math.hypot(dx, dy);
  const fwd = v.vx * Math.cos(v.angle) + v.vy * Math.sin(v.angle);
  if (len < 0.1) {
    // nothing held: brake to a stop quickly (slowly on snow)
    const r = EASY_BRAKE * Math.max(0.15, v.grip ?? 1) * dt;
    const k = Math.abs(fwd) <= r ? 0 : (Math.abs(fwd) - r) / Math.abs(fwd);
    v.vx *= k;
    v.vy *= k;
    return { throttle: 0, steer: 0, handbrake: c.handbrake };
  }
  let diff = Math.atan2(dy, dx) - v.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const spec = VEHICLES[v.kind];
  // turn the body toward the wanted direction (works at low speed too, never overshoots)
  const authority = Math.max(EASY_MIN_AUTHORITY, Math.min(1, Math.abs(fwd) / FULL_TURN_SPEED));
  const maxTurn = spec.turn * EASY_TURN * authority * dt;
  const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
  v.angle += turn;
  v.steer = clamp1(diff * 1.5);
  // throttle by how well we face the target; slow down for sharp turns
  const facing = Math.cos(diff);
  const want = spec.maxSpeed * EASY_SPEED * Math.max(0, facing);
  const throttle = Math.abs(diff) > 1.8 ? -0.6 : fwd < want ? Math.max(0.35, facing) : 0;
  return { throttle, steer: 0, handbrake: c.handbrake };
}

/** Advance one tick against static obstacles only. Mutates v. impactSpeed = speed lost into a wall this tick. */
export function stepVehicleMotion(v: VehicleMotion, c: DriveControls, dt: number, collider: CityCollider): { impactSpeed: number; hit: Hit | null } {
  const spec = VEHICLES[v.kind];
  if (v.air !== undefined && v.air > 0) {
    // blasted into the air: tumble and fly, no driving; walls bounce it back
    v.air = Math.max(0, v.air - dt);
    v.angle += (v.spin ?? 0) * dt;
    if (v.angle > Math.PI) v.angle -= Math.PI * 2;
    else if (v.angle < -Math.PI) v.angle += Math.PI * 2;
    const k = Math.exp(-THROW.airDrag * 0.6 * dt);
    v.vx *= k;
    v.vy *= k;
    v.skid = true;
    const res = collider.moveCircle(v.x, v.y, spec.radius, v.vx * dt, v.vy * dt, true);
    v.x = res.x;
    v.y = res.y;
    let impactSpeed = 0;
    if (res.hit) {
      const vn = v.vx * res.hit.nx + v.vy * res.hit.ny;
      if (vn < 0) {
        impactSpeed = -vn;
        v.vx = (v.vx - 2 * vn * res.hit.nx) * THROW.wallBounce;
        v.vy = (v.vy - 2 * vn * res.hit.ny) * THROW.wallBounce;
      }
    }
    if (v.air <= 0) v.spin = 0;
    return { impactSpeed, hit: res.hit };
  }
  const easy = c.dirX !== undefined || c.dirY !== undefined;
  if (easy) c = easyDrive(v, c, dt);
  const wg = Math.max(0.15, Math.min(1, v.grip ?? 1));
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
    if (fwd < -2) fwd = Math.min(0, fwd + spec.accel * BRAKE_FACTOR * wg * throttle * dt);
    else if (fwd < spec.maxSpeed) fwd = Math.min(spec.maxSpeed, fwd + spec.accel * (0.55 + 0.45 * wg) * throttle * dt);
  } else if (throttle < -0.01) {
    if (fwd > 2) fwd = Math.max(0, fwd + spec.accel * BRAKE_FACTOR * wg * throttle * dt);
    else if (fwd > -spec.reverse) fwd = Math.max(-spec.reverse, fwd + spec.accel * 0.6 * throttle * dt);
  } else {
    const r = ROLL_RESIST * dt;
    fwd = Math.abs(fwd) <= r ? 0 : fwd - Math.sign(fwd) * r;
  }
  fwd -= fwd * spec.drag * dt;
  if (easy) {
    const cap = spec.maxSpeed * EASY_SPEED;
    if (fwd > cap) fwd = cap;
  }
  if (c.handbrake) {
    const r = HANDBRAKE_DECEL * dt;
    fwd = Math.abs(fwd) <= r ? 0 : fwd - Math.sign(fwd) * r;
  }

  // lateral grip (handbrake cuts it -> drift)
  const grip = spec.grip * (c.handbrake ? HANDBRAKE_GRIP : easy ? 2.2 : 1) * wg; // easy: strong grip, no spinning; wet/snow: less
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
  const follow = (c.handbrake ? 0.15 : easy ? 0.85 : 0.55) * wg;
  const nfwd = v.vx * fx + v.vy * fy;
  const nlat = -v.vx * fy + v.vy * fx;
  const keptLat = nlat * (1 - follow);
  v.vx = nfwd * fx - keptLat * fy;
  v.vy = nfwd * fy + keptLat * fx;
  lat = keptLat;

  v.skid = Math.abs(lat) > SKID_LATERAL || (c.handbrake && Math.abs(fwd) > 40);

  // move against static world
  const res = collider.moveCircle(v.x, v.y, spec.radius, v.vx * dt, v.vy * dt, true);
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
      // easy: a low-speed scrape keeps sliding along the wall instead of sticking
      const keep = easy && impactSpeed < 80 ? 0.97 : WALL_FRICTION;
      v.vx = tx * keep - vn * RESTITUTION * nx;
      v.vy = ty * keep - vn * RESTITUTION * ny;
    }
  }
  if (!Number.isFinite(v.vx) || !Number.isFinite(v.vy)) { v.vx = 0; v.vy = 0; }
  return { impactSpeed, hit: res.hit };
}
