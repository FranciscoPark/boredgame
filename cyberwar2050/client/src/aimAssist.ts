// Keyboard aiming: face where you move, and lean the aim onto the most sensible target.
// Pure (no Phaser / DOM) so it is unit tested. The result is only an aim angle that goes into the
// normal InputFrame; the server validates and simulates it like any mouse aim.
import { GRENADE, WEAPONS } from '../../shared/constants.ts';
import type { CityCollider } from '../../shared/physics.ts';
import type { NpcState, PlayerState } from '../../shared/types.ts';

export type AimUse = 'blaster' | 'blade' | 'nano' | 'grenade';

export interface AimTarget {
  kind: 'player' | 'npc';
  id: string | number;
  x: number;
  y: number;
}

export interface AimResult {
  aim: number;
  target: AimTarget | null;
}

const RANGE: Record<AimUse, number> = {
  blaster: WEAPONS.blaster.range * 0.8, // ~264: on screen and worth shooting
  blade: WEAPONS.blade.range + 22,
  nano: WEAPONS.nano.range + 10,
  grenade: (GRENADE.speed * GRENADE.fuse) * 0.75,
};
// how far off the facing direction a target may be; close targets are allowed all around
const CONE: Record<AimUse, number> = { blaster: 1.25, blade: 1.75, nano: Math.PI, grenade: 1.0 };
const CLOSE_ANY_DIR: Record<AimUse, number> = { blaster: 70, blade: 40, nano: 999, grenade: 0 };

function angDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

function clearLine(collider: CityCollider | null, x0: number, y0: number, x1: number, y1: number): boolean {
  if (!collider) return true;
  const hit = collider.raycast(x0, y0, x1, y1, 0);
  if (!hit) return true;
  // props in between are fine for blaster (they get shot), buildings are not
  return hit.id >= 5000;
}

/**
 * @param facing angle the player faces (last movement direction)
 * @param use what the aim is for
 */
export function keyboardAim(
  me: PlayerState,
  facing: number,
  use: AimUse,
  players: PlayerState[],
  npcs: NpcState[],
  collider: CityCollider | null,
  anyDirection = false,
  velOf?: (id: string | number) => { vx: number; vy: number } | null,
): AimResult {
  const range = RANGE[use];
  let best: AimTarget | null = null;
  let bestScore = Infinity;
  const consider = (t: AimTarget, priority: number) => {
    const dx = t.x - me.x;
    const dy = t.y - me.y;
    const d = Math.hypot(dx, dy);
    if (d < 1 || d > range) return;
    const off = angDiff(facing, Math.atan2(dy, dx));
    if (!anyDirection && off > CONE[use] && d > CLOSE_ANY_DIR[use]) return;
    if (!clearLine(collider, me.x, me.y, t.x, t.y)) return;
    const score = d + off * (use === 'nano' ? 10 : 90) + priority;
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  };

  if (use === 'nano') {
    // friends who need it: downed first, then the most hurt
    for (const p of players) {
      if (p.id === me.id || p.life === 'dead' || p.vehicle) continue;
      if (p.life === 'downed') consider({ kind: 'player', id: p.id, x: p.x, y: p.y }, -200);
      else if (p.hp < 100) consider({ kind: 'player', id: p.id, x: p.x, y: p.y }, -(100 - p.hp));
    }
  } else {
    for (const p of players) {
      if (p.id === me.id || p.life !== 'alive' || p.protectT > 0) continue;
      consider({ kind: 'player', id: p.id, x: p.x, y: p.y }, 0);
    }
    for (const n of npcs) {
      if (n.mode === 'dead' || n.hp <= 0) continue;
      // hostile robots first; harmless civilians only when nothing else is around
      consider({ kind: 'npc', id: n.id, x: n.x, y: n.y }, n.kind === 'civ' ? 140 : -20);
    }
  }
  const t = best as AimTarget | null;
  if (!t) return { aim: facing, target: null };
  // lead moving targets so the shot meets them (bolt speed), e.g. strafing drones
  let ax = t.x;
  let ay = t.y;
  const v = velOf?.(t.id);
  if (v && (use === 'blaster' || use === 'grenade')) {
    const speed = use === 'grenade' ? GRENADE.speed : WEAPONS.blaster.speed;
    const lead = Math.min(0.8, Math.hypot(t.x - me.x, t.y - me.y) / speed);
    ax += v.vx * lead;
    ay += v.vy * lead;
  }
  return { aim: Math.atan2(ay - me.y, ax - me.x), target: t };
}

export function useForSlot(slot: number): AimUse {
  return slot === 2 ? 'blade' : slot === 3 ? 'nano' : 'blaster';
}
