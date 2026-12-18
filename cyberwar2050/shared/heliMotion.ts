// Claw helicopter flight, shared by the server and the pilot's client prediction. A separate layer:
// no ground collision, only the map bounds. Movement keys set the wanted velocity; the helicopter
// eases toward it (a little floaty) and turns its nose along its velocity.
import { HELI } from './constants.ts';
import type { InputFrame } from './types.ts';

export interface HeliMotion {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  load: number; // speed factor from what it carries (1 = empty)
  alt: number; // 0 parked .. 1 flying; it only moves once it is half way up
}

const MARGIN = 24;

/** One tick with a pilot at the controls (take-off first, then flight). */
export function stepHeliMotion(h: HeliMotion, input: Pick<InputFrame, 'mx' | 'my'> | null, dt: number, width: number, height: number): void {
  h.alt = Math.min(1, h.alt + HELI.altRate * dt);
  const flying = h.alt > 0.5;
  let mx = input && flying ? input.mx : 0;
  let my = input && flying ? input.my : 0;
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }
  const top = HELI.speed * h.load;
  const wx = mx * top;
  const wy = my * top;
  // ease toward the wanted velocity, limited by acceleration
  const k = 1 - Math.exp(-HELI.drag * dt);
  let dvx = (wx - h.vx) * k * 4;
  let dvy = (wy - h.vy) * k * 4;
  const dv = Math.hypot(dvx, dvy);
  const maxDv = HELI.accel * dt;
  if (dv > maxDv) { dvx *= maxDv / dv; dvy *= maxDv / dv; }
  h.vx += dvx;
  h.vy += dvy;
  h.x += h.vx * dt;
  h.y += h.vy * dt;
  if (h.x < MARGIN) { h.x = MARGIN; h.vx = Math.max(0, h.vx); }
  if (h.y < MARGIN) { h.y = MARGIN; h.vy = Math.max(0, h.vy); }
  if (h.x > width - MARGIN) { h.x = width - MARGIN; h.vx = Math.min(0, h.vx); }
  if (h.y > height - MARGIN) { h.y = height - MARGIN; h.vy = Math.min(0, h.vy); }
  const sp = Math.hypot(h.vx, h.vy);
  if (sp > 12) {
    const want = Math.atan2(h.vy, h.vx);
    let d = want - h.angle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const t = HELI.turn * dt;
    h.angle += Math.max(-t, Math.min(t, d));
  }
}
