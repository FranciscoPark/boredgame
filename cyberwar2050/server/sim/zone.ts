// Last-minute shrinking safe zone. In the final minute (already the double-points window) a circle
// shrinks steadily toward a fair centre so all players meet for a final fight; outside it players
// take damage that grows the longer they stay out. Announced ZONE.warn seconds ahead.
//
// Rules decided here:
//  - centre: an open, reachable ground spot (no building, wall or vault) that minimises the longest
//    walk of any living player, never within ZONE.leaderAvoid of the leader when anywhere else works
//  - everyone takes the damage outside: on foot, in a vehicle (the occupants, not the car), downed
//    (it finishes them), inside a vault building (no shelter from the zone)
//  - no disaster starts once the warning is close (World passes `playing` false for disasters)
//  - respawns are placed inside the circle (World.pickSpawnPoint asks spawnInside)
import { ZONE, PLAYER_RADIUS } from '../../shared/constants.ts';
import type { ZoneInfo } from '../../shared/types.ts';
import { damagePlayer } from './combat.ts';
import type { World } from './types.ts';

interface State {
  phase: 'none' | 'warn' | 'shrink' | 'hold';
  x: number;
  y: number;
  r0: number;
  r: number;
  out: Map<string, { t: number; acc: number; tick: number }>; // per player: seconds outside, pending damage
}

const states = new WeakMap<World, State>();

function st(world: World): State {
  let s = states.get(world);
  if (!s) {
    s = { phase: 'none', x: 0, y: 0, r0: 0, r: 0, out: new Map() };
    states.set(world, s);
  }
  return s;
}

export function resetZone(world: World): void {
  states.set(world, { phase: 'none', x: 0, y: 0, r0: 0, r: 0, out: new Map() });
}

/** Seconds before the round end at which the warning starts (disasters must not start after this). */
export const ZONE_WINDOW = ZONE.lastMinute + ZONE.warn;

/** A fair centre (see header). Exported for tests. */
export function pickZoneCentre(world: World, leader: string): { x: number; y: number } {
  const living = [...world.players.values()].filter((p) => p.life !== 'dead');
  const lead = leader ? world.players.get(leader) : undefined;
  const W = world.map.width;
  const H = world.map.height;
  const margin = 160;
  let best: { x: number; y: number } | null = null;
  let bestScore = Infinity;
  for (let y = margin; y <= H - margin; y += 48) {
    for (let x = margin; x <= W - margin; x += 48) {
      // open ground with room around it (not in or against a building, wall or vault)
      if (world.collider.resolveCircle(x, y, 26).hit) continue;
      let far = 0;
      for (const p of living) far = Math.max(far, Math.hypot(p.x - x, p.y - y));
      let score = far + 0.15 * Math.hypot(x - W / 2, y - H / 2);
      if (lead && lead.life !== 'dead' && Math.hypot(lead.x - x, lead.y - y) < ZONE.leaderAvoid) score += 1e5;
      if (score < bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return best ?? world.findFreeSpot(W / 2, H / 2, 26);
}

/** `left` = seconds left in the round; `playing` = round in its play phase. */
export function updateZone(world: World, dt: number, left: number, playing: boolean, leader: string): void {
  const s = st(world);
  if (!playing) {
    if (s.phase !== 'none') resetZone(world);
    return;
  }
  if (s.phase === 'none') {
    if (left > ZONE_WINDOW) return;
    const c = pickZoneCentre(world, leader);
    s.x = c.x;
    s.y = c.y;
    let far = 0;
    for (const p of world.players.values()) if (p.life !== 'dead') far = Math.max(far, Math.hypot(p.x - c.x, p.y - c.y));
    s.r0 = Math.max(ZONE.minStartR, far + 120);
    s.r = s.r0;
    s.phase = 'warn';
    world.emit({ t: 'zone', phase: 'warn', x: s.x, y: s.y, r: Math.round(s.r0), final: ZONE.finalR, in: Math.max(0, Math.round(left - ZONE.lastMinute)) });
    return;
  }
  if (s.phase === 'warn') {
    if (left > ZONE.lastMinute) return;
    s.phase = 'shrink';
    world.emit({ t: 'zone', phase: 'start', x: s.x, y: s.y, r: Math.round(s.r0), final: ZONE.finalR, in: 0 });
  }
  const k = Math.min(1, Math.max(0, (ZONE.lastMinute - left) / ZONE.shrinkTime));
  s.r = s.r0 + (ZONE.finalR - s.r0) * k;
  if (k >= 1) s.phase = 'hold';
  // damage outside, growing with the time spent outside
  for (const p of world.players.values()) {
    if (p.life === 'dead') {
      s.out.delete(p.id);
      continue;
    }
    const outside = Math.hypot(p.x - s.x, p.y - s.y) > s.r + PLAYER_RADIUS;
    let o = s.out.get(p.id);
    if (!outside) {
      if (o) {
        o.t = Math.max(0, o.t - dt * 2);
        o.acc = 0;
        if (o.t === 0) s.out.delete(p.id);
      }
      continue;
    }
    if (!o) {
      o = { t: 0, acc: 0, tick: 0 };
      s.out.set(p.id, o);
    }
    o.t += dt;
    o.acc += Math.min(ZONE.dpsMax, ZONE.dps0 + ZONE.dpsRamp * o.t) * dt;
    o.tick += dt;
    if (o.tick >= ZONE.tickEvery) {
      o.tick = 0;
      const dmg = o.acc;
      o.acc = 0;
      // the zone ignores spawn protection and dodges (standing outside is a choice)
      p.protectT = 0;
      p.dodgeT = 0;
      damagePlayer(world, p, dmg, { by: '', cause: 'zone', x: p.x, y: p.y });
    }
  }
}

/** For snapshots. */
export function zoneInfo(world: World, left: number): ZoneInfo | null {
  const s = states.get(world);
  if (!s || s.phase === 'none') return null;
  return { phase: s.phase, x: Math.round(s.x), y: Math.round(s.y), r: Math.round(s.r), final: ZONE.finalR, left: s.phase === 'warn' ? Math.max(0, Math.round((left - ZONE.lastMinute) * 10) / 10) : 0 };
}

/**
 * Respawn placement while the zone is up: a spawn point well inside the circle (inside where it will
 * be a few seconds from now), farthest from living players; otherwise a free spot near the centre.
 */
export function spawnInside(world: World, left: number): { x: number; y: number } | null {
  const s = states.get(world);
  if (!s || s.phase === 'none') return null;
  const kSoon = Math.min(1, Math.max(0, (ZONE.lastMinute - (left - 5)) / ZONE.shrinkTime));
  const rSoon = s.phase === 'warn' ? s.r0 : s.r0 + (ZONE.finalR - s.r0) * kSoon;
  const lim = Math.max(30, rSoon * 0.75);
  const living = [...world.players.values()].filter((p) => p.life !== 'dead');
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (const sp of world.map.spawns) {
    if (Math.hypot(sp.x - s.x, sp.y - s.y) > lim) continue;
    let d = Infinity;
    for (const p of living) d = Math.min(d, Math.hypot(p.x - sp.x, p.y - sp.y));
    const score = Math.min(d, 600) + world.rng() * 60;
    if (score > bestScore) {
      bestScore = score;
      best = sp;
    }
  }
  if (best) {
    const f = world.findFreeSpot(best.x, best.y, PLAYER_RADIUS);
    if (Math.hypot(f.x - s.x, f.y - s.y) <= rSoon) return f;
  }
  // near the centre, a little off it
  const a = world.rng() * Math.PI * 2;
  const d = lim * 0.5 * world.rng();
  const f = world.findFreeSpot(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, PLAYER_RADIUS);
  if (Math.hypot(f.x - s.x, f.y - s.y) <= rSoon) return f;
  return world.findFreeSpot(s.x, s.y, PLAYER_RADIUS);
}
