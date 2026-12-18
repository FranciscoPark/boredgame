// Rampage: three kills in a row without dying (the round system's kill streak) set a player on fire.
// Faster (RAMPAGE.speed) and harder hitting (RAMPAGE.damage, in pickups.dmgMul) for RAMPAGE.time s;
// every further kill adds RAMPAGE.extend s up to RAMPAGE.maxTime. Ends on death or timeout. Whoever
// kills a rampaging player gets RAMPAGE.endBonus (paid by the round system on the 'rampage' end event).
// The streak score multiplier is unchanged: rampage rides on the same streak and adds speed, damage and
// being visible to everyone (clients mark rampaging players like the bounty).
// Server-authoritative; the state is PlayerState.rampage (seconds left) in snapshots.
import { RAMPAGE } from '../../shared/constants.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import { refreshSpeed } from './pickups.ts';
import type { ServerPlayer, World } from './types.ts';

const r1 = (n: number) => Math.round(n * 10) / 10;

function end(world: World, p: ServerPlayer, by?: string): void {
  if (!(p.rampage && p.rampage > 0)) return;
  p.rampage = 0;
  refreshSpeed(p);
  world.emit({ t: 'rampage', id: p.id, phase: 'end', left: 0, ...(by ? { by } : {}) });
}

/** Call for every event BEFORE the round system sees it (so the end bonus is paid with the kill). */
export function onRampageEvent(world: World, ev: GameEvent): void {
  if (ev.t === 'kill') {
    const v = world.players.get(ev.victim);
    const by = typeof ev.by === 'string' && ev.by && ev.by !== ev.victim && world.players.has(ev.by) ? ev.by : undefined;
    if (v) end(world, v, by);
    return;
  }
  if (ev.t === 'streak') {
    const p = world.players.get(ev.id);
    if (!p || p.life === 'dead') return;
    if (ev.n === 0) return end(world, p);
    if (ev.n < RAMPAGE.kills) return;
    const was = p.rampage ?? 0;
    if (was > 0) {
      p.rampage = Math.min(RAMPAGE.maxTime, was + RAMPAGE.extend);
      world.emit({ t: 'rampage', id: p.id, phase: 'extend', left: r1(p.rampage) });
    } else {
      p.rampage = RAMPAGE.time;
      refreshSpeed(p);
      world.emit({ t: 'rampage', id: p.id, phase: 'start', left: r1(p.rampage) });
    }
  }
}

/** Count down; end on timeout (or if the player died without a kill event). */
export function updateRampage(world: World, dt: number): void {
  for (const p of world.players.values()) {
    if (!(p.rampage && p.rampage > 0)) continue;
    if (p.life === 'dead') {
      end(world, p);
      continue;
    }
    const left = p.rampage - dt;
    if (left > 0) p.rampage = left;
    else end(world, p);
  }
}

/** New round / map reset: nobody is on a rampage. */
export function resetRampage(world: World): void {
  for (const p of world.players.values()) {
    if (p.rampage) {
      p.rampage = 0;
      refreshSpeed(p);
    }
  }
}
