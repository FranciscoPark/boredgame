// On-foot character movement. Pure and deterministic: the server runs it for authority and the
// client runs the very same code to predict the local player. Owner: agent "engine-net".
import {
  THROW,
  DODGE_COOLDOWN,
  DODGE_COST,
  DODGE_SPEED,
  DODGE_TIME,
  DOWNED_SPEED,
  PLAYER_RADIUS,
  POWERUP,
  RAMPAGE,
  SPRINT_DRAIN,
  SPRINT_SPEED,
  STAMINA_MAX,
  STAMINA_REGEN,
  WALK_SPEED,
} from './constants.ts';
import type { CityCollider } from './physics.ts';
import { BTN, type InputFrame } from './types.ts';

export interface CharacterMotion {
  x: number;
  y: number;
  vx: number;
  vy: number;
  stamina: number;
  /** Speed power-up multiplier (1 = none). */
  speedMul?: number;
  /** Seconds left airborne after an explosion: no control, the body flies and bounces off walls. */
  air?: number;
  sprinting: boolean;
  dodgeT: number;
  dodgeCd: number;
  dodgeDx: number;
  dodgeDy: number;
  /** Seconds until stamina starts regenerating again (optional; undefined = 0). */
  regenWait?: number;
  /** Ground grip from the weather (1 = dry, snow < 1: slow to speed up, turn and stop). */
  grip?: number;
  /** Output: speed lost into a wall this tick (snow: sliding into things hurts). */
  impact?: number;
}

/** Time to reach the target velocity from rest / to stop from full speed. */
const ACCEL_TIME = 0.07;
const STOP_TIME = 0.06;
/** Deceleration applied to speed above the current cap (knockback, end of a dodge). */
const OVERSPEED_DECEL = 1100;
const REGEN_DELAY = 0.4;

/** Normalise a movement vector the same way on client and server (length <= 1). */
/** On-foot speed multiplier from speed power-ups and rampage (server and client prediction use this). */
export function speedMulOf(speedUp: number, rampage: number): number {
  return (1 + speedUp * POWERUP.speedPerStack) * (rampage > 0 ? RAMPAGE.speed : 1);
}

export function normalizeMove(mx: number, my: number): { mx: number; my: number } {
  if (!Number.isFinite(mx)) mx = 0;
  if (!Number.isFinite(my)) my = 0;
  mx = mx < -1 ? -1 : mx > 1 ? 1 : mx;
  my = my < -1 ? -1 : my > 1 ? 1 : my;
  const l = Math.hypot(mx, my);
  if (l > 1) { mx /= l; my /= l; }
  return { mx, my };
}

/** Advance one tick. `downed` = crawling (DOWNED_SPEED, no sprint/dodge). Mutates m. */
export function stepCharacter(m: CharacterMotion, input: InputFrame, dt: number, collider: CityCollider, downed: boolean): void {
  if (m.air !== undefined && m.air > 0) {
    // thrown by a blast: ballistic flight with drag, bouncing off walls; no player control
    m.air = Math.max(0, m.air - dt);
    const k = Math.exp(-THROW.airDrag * dt);
    m.vx *= k;
    m.vy *= k;
    const res = collider.moveCircle(m.x, m.y, PLAYER_RADIUS, m.vx * dt, m.vy * dt);
    m.x = res.x;
    m.y = res.y;
    if (res.hit) {
      const vn = m.vx * res.hit.nx + m.vy * res.hit.ny;
      if (vn < 0) {
        m.vx = (m.vx - 2 * vn * res.hit.nx) * THROW.wallBounce;
        m.vy = (m.vy - 2 * vn * res.hit.ny) * THROW.wallBounce;
      }
    }
    return;
  }
  m.impact = 0;
  const { mx, my } = normalizeMove(input.mx, input.my);
  const moveLen = Math.hypot(mx, my);
  const moving = moveLen > 0.05;
  if (m.dodgeCd > 0) m.dodgeCd = Math.max(0, m.dodgeCd - dt);

  // ---- dodge start ----
  if (downed) {
    m.dodgeT = 0;
  } else if ((input.b & BTN.DODGE) !== 0 && m.dodgeT <= 0 && m.dodgeCd <= 0 && m.stamina >= DODGE_COST) {
    let dx = mx;
    let dy = my;
    if (!moving) {
      const a = Number.isFinite(input.aim) ? input.aim : 0;
      dx = Math.cos(a);
      dy = Math.sin(a);
    } else {
      dx /= moveLen;
      dy /= moveLen;
    }
    m.dodgeDx = dx;
    m.dodgeDy = dy;
    m.dodgeT = DODGE_TIME;
    m.stamina -= DODGE_COST;
    m.regenWait = REGEN_DELAY;
  }

  let sprinting = false;
  if (m.dodgeT > 0) {
    // ---- dashing: fixed velocity ----
    m.vx = m.dodgeDx * DODGE_SPEED;
    m.vy = m.dodgeDy * DODGE_SPEED;
    m.dodgeT -= dt;
    if (m.dodgeT <= 1e-9) {
      m.dodgeT = 0;
      m.dodgeCd = DODGE_COOLDOWN;
      // leave the dash at running pace instead of a long slide
      const cap = moving ? SPRINT_SPEED : WALK_SPEED;
      m.vx = m.dodgeDx * cap;
      m.vy = m.dodgeDy * cap;
    }
  } else {
    // ---- walk / sprint / crawl ----
    sprinting = !downed && moving && (input.b & BTN.SPRINT) !== 0 && m.stamina > 0;
    const speed = (downed ? DOWNED_SPEED : sprinting ? SPRINT_SPEED : WALK_SPEED) * (downed ? 1 : m.speedMul ?? 1);
    const tx = mx * speed;
    const ty = my * speed;
    const dvx = tx - m.vx;
    const dvy = ty - m.vy;
    const dv = Math.hypot(dvx, dvy);
    if (dv > 0) {
      const cur = Math.hypot(m.vx, m.vy);
      let accel = moving ? speed / ACCEL_TIME : WALK_SPEED / STOP_TIME;
      // slippery ground: the same inputs take longer to bite, so momentum carries the body on
      const grip = m.grip ?? 1;
      if (grip < 1) accel *= Math.max(0.05, grip);
      // above the cap (knockback / post-dash): bleed speed off more gently so impulses read
      if (cur > speed * 1.05 + 1) accel = Math.min(accel, OVERSPEED_DECEL);
      const maxDv = accel * dt;
      if (dv <= maxDv) { m.vx = tx; m.vy = ty; }
      else { m.vx += (dvx / dv) * maxDv; m.vy += (dvy / dv) * maxDv; }
    }
  }

  // ---- stamina ----
  if (sprinting) {
    m.stamina = Math.max(0, m.stamina - SPRINT_DRAIN * dt);
    m.regenWait = REGEN_DELAY;
  } else if ((m.regenWait ?? 0) > 0) {
    m.regenWait = Math.max(0, (m.regenWait ?? 0) - dt);
  } else if (m.stamina < STAMINA_MAX) {
    m.stamina = Math.min(STAMINA_MAX, m.stamina + STAMINA_REGEN * dt);
  }
  m.sprinting = sprinting;

  // ---- move + collide ----
  if (!Number.isFinite(m.vx)) m.vx = 0;
  if (!Number.isFinite(m.vy)) m.vy = 0;
  if (m.vx === 0 && m.vy === 0) {
    const r = collider.resolveCircle(m.x, m.y, PLAYER_RADIUS);
    m.x = r.x;
    m.y = r.y;
    return;
  }
  const res = collider.moveCircle(m.x, m.y, PLAYER_RADIUS, m.vx * dt, m.vy * dt);
  m.x = res.x;
  m.y = res.y;
  if (res.hit) {
    // remove the velocity component pointing into the obstacle (slide along walls)
    const dot = m.vx * res.hit.nx + m.vy * res.hit.ny;
    if (dot < 0) {
      m.impact = -dot;
      m.vx -= dot * res.hit.nx;
      m.vy -= dot * res.hit.ny;
      if (m.dodgeT > 0) { m.dodgeDx = m.vx / DODGE_SPEED; m.dodgeDy = m.vy / DODGE_SPEED; }
    }
  }
}
