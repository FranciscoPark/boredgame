// Explosion physics: thrown players and cars, landing distance, credit for what a thrown car hits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_RADIUS, THROW, VEHICLES } from '../../shared/constants.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { explode } from '../../server/sim/destruction.ts';
import { spawnVehicle } from '../../server/sim/vehicles.ts';

test('a blast throws a player away, airborne, then lands; thrown event carries the distance; never inside a wall', () => {
  const w = new TestWorld();
  const o = w.openSpot(300, 40);
  const p = w.addPlayer('p', o.x, o.y);
  p.protectT = 5; // protected: no damage, still thrown
  explode(w, o.x - 20, o.y, 70, 80, 'x', 'grenade');
  assert.ok((p.air ?? 0) > 0, 'airborne');
  assert.ok(p.vx > 200, `thrown east, vx ${p.vx}`);
  const x0 = p.x;
  w.run(1.2);
  assert.equal(p.air ?? 0, 0);
  const ev = w.ofType('thrown').find((e) => e.target === 'p');
  assert.ok(ev && ev.kind === 'player' && ev.dist > 40, 'thrown event with distance ' + JSON.stringify(ev));
  assert.ok(p.x - x0 > 40);
  assert.equal(w.collider.resolveCircle(p.x, p.y, PLAYER_RADIUS).hit, null, 'not stuck in a wall');
  assert.ok(p.x >= 0 && p.y >= 0 && p.x <= w.map.width && p.y <= w.map.height);
});

test('bigger blasts throw further (capped)', () => {
  const far = (dmg: number) => {
    const w = new TestWorld();
    const o = w.openSpot(400, 40);
    const p = w.addPlayer('p', o.x, o.y);
    p.protectT = 5;
    explode(w, o.x - 20, o.y, 90, dmg, '', 'debug');
    return Math.hypot(p.vx, p.vy);
  };
  assert.ok(far(90) > far(30));
  assert.ok(far(10000) <= THROW.playerMax + 1);
});

test('a blasted car flies, and runs over a player in its path with credit to whoever blew it up', () => {
  const w = new TestWorld();
  const o = w.openSpot(320, 50);
  const v = spawnVehicle(w, 'coupe', o.x - 120, o.y, 0);
  const victim = w.addPlayer('v', o.x - 40, o.y);
  w.addPlayer('bomber', o.x - 300, o.y + 200);
  victim.protectT = 0;
  explode(w, v.x - VEHICLES.coupe.radius - 8, v.y, 60, 120, 'bomber', 'grenade');
  assert.ok((v.air ?? 0) > 0, 'car airborne');
  assert.ok(v.vx > 120, `car thrown east, vx ${v.vx}`);
  w.run(1.5);
  const ro = w.ofType('runover').find((e) => e.target === 'v');
  assert.ok(ro, 'the flying car hit the player');
  assert.ok(w.ofType('hit').some((e) => e.target === 'v' && e.by === 'bomber'), 'credited to the bomber');
  assert.ok(w.ofType('thrown').some((e) => e.kind === 'vehicle' && e.target === v.id));
});
