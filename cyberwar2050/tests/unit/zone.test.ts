// Last-minute shrinking zone: lifecycle, damage outside, fair centre, respawn inside, no disaster in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZONE, PLAYER_RADIUS } from '../../shared/constants.ts';
import { World } from '../../server/sim/World.ts';
import { ZONE_WINDOW, pickZoneCentre, zoneInfo } from '../../server/sim/zone.ts';
import { disasterInfo } from '../../server/sim/disasters.ts';
import type { GameEvent } from '../../shared/protocol.ts';

function setup(n = 3) {
  const w = new World({ debug: true, seed: 11, label: 'zone' });
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(w.addPlayer('P' + i));
  const evs: GameEvent[] = [];
  const step = (s: number) => {
    for (let t = 0; t < s; t += 1 / 30) {
      const snap = w.step(1 / 30);
      if (snap) evs.push(...snap.body.events);
    }
  };
  // npcs out of the way
  w.debugOp(ps[0].id, { op: 'clearNpcs' } as never);
  return { w, ps, evs, step };
}

test('warns ZONE.warn s before the last minute, shrinks over ZONE.shrinkTime, then holds at the final radius', () => {
  const { w, evs, step } = setup();
  w.rounds.setLeft(ZONE_WINDOW + 1);
  step(0.5);
  assert.equal(zoneInfo(w, w.rounds.left), null, 'not before the window');
  step(1);
  const z1 = zoneInfo(w, w.rounds.left)!;
  assert.equal(z1.phase, 'warn');
  assert.ok(evs.some((e) => e.t === 'zone' && e.phase === 'warn'));
  step(ZONE.warn);
  const z2 = zoneInfo(w, w.rounds.left)!;
  assert.equal(z2.phase, 'shrink');
  assert.ok(evs.some((e) => e.t === 'zone' && e.phase === 'start'));
  const r0 = z2.r;
  step(ZONE.shrinkTime / 2);
  const z3 = zoneInfo(w, w.rounds.left)!;
  assert.ok(z3.r < r0 && z3.r > ZONE.finalR, `half way ${z3.r}`);
  step(ZONE.shrinkTime / 2 + 1);
  const z4 = zoneInfo(w, w.rounds.left)!;
  assert.equal(z4.phase, 'hold');
  assert.equal(z4.r, ZONE.finalR);
  assert.equal(z4.x, z1.x);
});

test('centre is open ground, not on the leader, and the starting circle holds everyone', () => {
  const { w, ps } = setup();
  for (const p of ps) p.protectT = 0;
  const c = pickZoneCentre(w, ps[0].id);
  assert.equal(w.collider.resolveCircle(c.x, c.y, 20).hit, null, 'centre is free of buildings / walls');
  assert.ok(Math.hypot(ps[0].x - c.x, ps[0].y - c.y) >= ZONE.leaderAvoid, 'not on top of the leader');
  w.rounds.setLeft(ZONE_WINDOW - 0.5);
  w.step(1 / 30);
  const z = zoneInfo(w, w.rounds.left)!;
  for (const p of ps) assert.ok(Math.hypot(p.x - z.x, p.y - z.y) < z.r, 'everyone starts inside');
});

test('outside: damage that grows with time spent out; inside: none; it can finish a downed player', () => {
  const { w, ps, step } = setup(2);
  w.rounds.setLeft(ZONE.lastMinute - ZONE.shrinkTime - 1); // already at the final circle
  step(0.1);
  const z = zoneInfo(w, w.rounds.left)!;
  const [a, b] = ps;
  a.protectT = 0; b.protectT = 0;
  // a: at the centre; b: far outside
  Object.assign(a, w.findFreeSpot(z.x, z.y, PLAYER_RADIUS));
  const far = w.findFreeSpot(z.x > 1024 ? 150 : 1900, z.y > 1024 ? 150 : 1900, PLAYER_RADIUS);
  b.x = far.x; b.y = far.y;
  w.rounds.setLeft(50);
  const hp0 = b.hp;
  step(1);
  const lost1 = hp0 - b.hp;
  assert.equal(a.hp, 100, 'inside takes nothing');
  assert.ok(lost1 >= ZONE.dps0 * 0.5 && lost1 < 20, `first second ${lost1}`);
  const hp1 = b.hp;
  step(1);
  const lost2 = hp1 - b.hp;
  assert.ok(lost2 > lost1, `escalates: ${lost1} then ${lost2}`);
  step(8);
  assert.notEqual(b.life, 'alive', 'staying out kills');
});

test('respawns land inside the circle while the zone is up', () => {
  const { w, ps, step } = setup(4);
  w.rounds.setLeft(ZONE.lastMinute - ZONE.shrinkTime + 5); // near the final circle
  step(0.1);
  for (let i = 0; i < 20; i++) {
    const s = w.pickSpawnPoint();
    const z = zoneInfo(w, w.rounds.left)!;
    assert.ok(Math.hypot(s.x - z.x, s.y - z.y) <= z.r, `spawn ${i} outside: ${Math.round(Math.hypot(s.x - z.x, s.y - z.y))} > ${z.r}`);
    assert.equal(w.collider.resolveCircle(s.x, s.y, PLAYER_RADIUS).hit, null);
  }
  void ps;
});

test('no disaster starts during the zone; the zone ends with the round and resets', () => {
  const { w, ps, step } = setup();
  w.rounds.setLeft(ZONE_WINDOW - 1);
  step(0.2);
  w.debugOp(ps[0].id, { op: 'disaster', kind: 'rampage' } as never);
  // the debug trigger may queue it, but the scheduled ones must not start now: check none is active after
  // a scheduled one would have been due (queue items are all before the window by construction)
  step(1);
  const d = disasterInfo(w);
  assert.ok(!d || d.kind === 'rampage', 'only the debug-forced one (if any)');
  w.rounds.setLeft(0.05);
  step(0.2);
  assert.equal(w.rounds.phase, 'results');
  assert.equal(zoneInfo(w, w.rounds.left), null, 'gone in the results phase');
});
