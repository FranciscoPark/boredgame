// City disaster events: once or twice per round, announced ahead, then a short city-wide effect.
// Each event is data (DISASTERS) plus a small handler (onStart / onEnd / onTick). To add one: add
// its entry to DISASTERS in shared/constants.ts and a handler below. They favour shaking up the
// leader, so players who are behind get a chance. Never scheduled inside the last-minute window.
import { DISASTERS, ROUND_DISASTERS } from '../../shared/constants.ts';
import type { DisasterKind, DisasterInfo } from '../../shared/types.ts';
import { BUILDING_ID_MIN } from '../../shared/map.ts';
import { damagePlayer } from './combat.ts';
import { damageDestructible, explode } from './destruction.ts';
import { setRampageTarget } from './npc.ts';
import type { World } from './types.ts';

interface Scheduled {
  at: number; // round seconds elapsed at which the warning starts
  kind: DisasterKind;
}

interface State {
  queue: Scheduled[];
  active: { kind: DisasterKind; phase: 'warn' | 'active'; left: number; x: number; y: number; r: number } | null;
}

const states = new WeakMap<World, State>();

/** The player with the highest score (the bounty holder if any), else a random living player. */
function leaderOf(world: World, leaderId: string): { id: string; x: number; y: number } | null {
  const l = leaderId ? world.players.get(leaderId) : undefined;
  if (l && l.life !== 'dead') return l;
  let best: { id: string; x: number; y: number; score: number } | null = null;
  for (const p of world.players.values()) if (p.life !== 'dead' && (!best || p.score > best.score)) best = p;
  return best;
}

// ---------------- handlers ----------------
const HANDLERS: Record<DisasterKind, { onStart?(w: World, s: NonNullable<State['active']>, leader: string): void; onEnd?(w: World, s: NonNullable<State['active']>): void }> = {
  // blackout: purely visual on the clients (screen dark, minimap off)
  blackout: {},
  // orbital strike: the zone is centred on the leader when the countdown starts; at zero it is levelled
  strike: {
    onStart(w, s, leader) {
      if (s.r > 0) return; // the zone was fixed when the warning started
      const l = leaderOf(w, leader);
      const c = l ?? w.map.spawns[Math.floor(w.rng() * w.map.spawns.length)];
      s.x = Math.round(c.x);
      s.y = Math.round(c.y);
      s.r = DISASTERS.strike.radius;
    },
    onEnd(w, s) {
      const r = s.r;
      // blasts across the zone (visual + damage to everything), then make sure it is levelled
      explode(w, s.x, s.y, r * 0.6, 160, '', 'debug');
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        explode(w, s.x + Math.cos(a) * r * 0.6, s.y + Math.sin(a) * r * 0.6, r * 0.5, 120, '', 'debug');
      }
      for (const b of w.map.buildings) {
        const cx = Math.max(b.x, Math.min(s.x, b.x + b.w));
        const cy = Math.max(b.y, Math.min(s.y, b.y + b.h));
        if (Math.hypot(cx - s.x, cy - s.y) <= r && (w.destr.get(b.id) ?? 0) > 0) {
          damageDestructible(w, b.id, 1e6, { by: '', cause: 'explosion', x: s.x, y: s.y });
        }
      }
      void BUILDING_ID_MIN;
      // whoever stayed inside dies
      for (const p of w.players.values()) {
        if (p.life === 'dead' || Math.hypot(p.x - s.x, p.y - s.y) > r) continue;
        p.protectT = 0;
        p.dodgeT = 0;
        damagePlayer(w, p, 1e6, { by: '', cause: 'explosion', x: s.x, y: s.y });
        if (p.life === 'downed') damagePlayer(w, p, 1e6, { by: '', cause: 'explosion', x: s.x, y: s.y });
      }
    },
  },
  // robot rampage: every hostile robot hunts the current leader
  rampage: {
    onStart(w, s, leader) {
      const l = leaderOf(w, leader);
      setRampageTarget(w, l ? l.id : '');
      void s;
    },
    onEnd(w) {
      setRampageTarget(w, '');
    },
  },
};

/** New round: clear and schedule ROUND_DISASTERS.count events at random times outside the last minute. */
export function resetDisasters(world: World, roundSeconds: number): void {
  const prev = states.get(world);
  if (prev?.active) HANDLERS[prev.active.kind].onEnd?.(world, prev.active);
  setRampageTarget(world, '');
  const kinds = Object.keys(DISASTERS) as DisasterKind[];
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(world.rng() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  const n = ROUND_DISASTERS.min + Math.floor(world.rng() * (ROUND_DISASTERS.max - ROUND_DISASTERS.min + 1));
  // window: from `earliest` s into the round until the event has fully ended before the last minute
  const latestEnd = roundSeconds - ROUND_DISASTERS.lastMinute;
  const queue: Scheduled[] = [];
  for (let i = 0; i < n; i++) {
    const kind = kinds[i % kinds.length];
    const span = DISASTERS[kind].warn + DISASTERS[kind].duration;
    // split the window into n slots so events do not overlap
    const slot = (latestEnd - ROUND_DISASTERS.earliest) / n;
    const lo = ROUND_DISASTERS.earliest + slot * i;
    const hi = Math.max(lo, lo + slot - span);
    queue.push({ at: Math.round(lo + world.rng() * (hi - lo)), kind });
  }
  states.set(world, { queue, active: null });
}

/** Advance; `elapsed` = round seconds elapsed (play phase only), `leader` = bounty holder or ''. */
export function updateDisasters(world: World, dt: number, elapsed: number, playing: boolean, leader: string): void {
  const st = states.get(world);
  if (!st) return;
  const a = st.active;
  if (a) {
    a.left -= dt;
    if (a.left > 0) return;
    if (a.phase === 'warn') {
      a.phase = 'active';
      a.left = DISASTERS[a.kind].duration;
      HANDLERS[a.kind].onStart?.(world, a, leader);
      world.emit({ t: 'disaster', kind: a.kind, phase: 'start', x: a.x, y: a.y, r: a.r, left: a.left });
      return;
    }
    HANDLERS[a.kind].onEnd?.(world, a);
    world.emit({ t: 'disaster', kind: a.kind, phase: 'end', x: a.x, y: a.y, r: a.r, left: 0 });
    st.active = null;
    return;
  }
  if (!playing || !st.queue.length || elapsed < st.queue[0].at) return;
  const next = st.queue.shift()!;
  st.active = { kind: next.kind, phase: 'warn', left: DISASTERS[next.kind].warn, x: 0, y: 0, r: 0 };
  // the strike zone is shown from the warning on, centred on the leader at that moment
  if (next.kind === 'strike') HANDLERS.strike.onStart?.(world, st.active, leader);
  world.emit({ t: 'disaster', kind: next.kind, phase: 'warn', x: st.active.x, y: st.active.y, r: st.active.r, left: st.active.left });
}

/** Debug / tests: start an event's warning now. */
export function triggerDisaster(world: World, kind: DisasterKind, leader: string): void {
  const st = states.get(world);
  if (!st || st.active || !(kind in DISASTERS)) return;
  st.queue.unshift({ at: 0, kind });
  updateDisasters(world, 0, 1e9, true, leader);
}

/** For snapshots: the event in progress (warning or active). */
export function disasterInfo(world: World): DisasterInfo | null {
  const a = states.get(world)?.active;
  return a ? { kind: a.kind, phase: a.phase, left: Math.max(0, Math.round(a.left * 10) / 10), x: a.x, y: a.y, r: a.r } : null;
}

/** Tests: the schedule. */
export function disasterQueue(world: World): readonly Scheduled[] {
  return states.get(world)?.queue ?? [];
}
