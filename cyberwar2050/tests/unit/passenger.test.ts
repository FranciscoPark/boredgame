// Riding together: the passenger shoots (driver cannot), passenger kills are theirs, both are thrown
// out when the car explodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_RADIUS, VEHICLE_BURN_TIME } from '../../shared/constants.ts';
import { BTN } from '../../shared/types.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { damagePlayer } from '../../server/sim/combat.ts';
import { damageVehicle, spawnVehicle } from '../../server/sim/vehicles.ts';

function setup() {
  const w = new TestWorld();
  const o = w.openSpot(260, 40);
  const v = spawnVehicle(w, 'coupe', o.x, o.y, 0);
  const d = w.addPlayer('d', o.x - 20, o.y);
  const g = w.addPlayer('g', o.x - 20, o.y + 4);
  const t = w.addPlayer('t', o.x + 80, o.y);
  for (const p of [d, g, t]) p.protectT = 0;
  w.hold('d', { b: BTN.INTERACT | BTN.INTERACT_PRESSED }, 1);
  w.step();
  w.hold('g', { b: BTN.INTERACT | BTN.INTERACT_PRESSED }, 1);
  w.step();
  return { w, v, d, g, t };
}

test('a friend rides along as the gunner; the passenger can shoot, the driver cannot', () => {
  const { w, v, d, g, t } = setup();
  assert.equal(d.vehicle, v.id);
  assert.equal(d.seat, 0);
  assert.equal(g.vehicle, v.id);
  assert.equal(g.seat, 1);
  w.hold('d', { b: BTN.FIRE, slot: 1, aim: 0 }, 10);
  w.hold('g', { b: BTN.FIRE, slot: 1, aim: Math.atan2(t.y - v.y, t.x - v.x) }, 10);
  w.run(0.6);
  const shots = w.ofType('shot');
  assert.ok(!shots.some((e) => e.by === 'd'), 'driver shot');
  assert.ok(shots.some((e) => e.by === 'g'), 'passenger did not shoot');
  assert.ok(w.ofType('hit').some((e) => e.target === 't' && e.by === 'g'), 'passenger hit the target');
});

test('a kill by the passenger is credited to the passenger', () => {
  const { w, v, t, g } = setup();
  t.hp = 5;
  w.hold('g', { b: BTN.FIRE, slot: 1, aim: Math.atan2(t.y - v.y, t.x - v.x) }, 30);
  w.run(1);
  damagePlayer(w, t, 5, { by: 'g', cause: 'blaster', x: g.x, y: g.y }); // finish if only downed
  const k = w.ofType('kill').find((e) => e.victim === 't');
  assert.ok(k && k.by === 'g', 'kill credit ' + JSON.stringify(k));
  assert.equal(g.kills, 1);
});

test('when the car explodes both riders are thrown out to free spots', () => {
  const { w, v, d, g } = setup();
  damageVehicle(w, v, 9999, { by: 't', cause: 'blaster', x: v.x, y: v.y });
  w.run(VEHICLE_BURN_TIME + 0.5);
  assert.equal(d.vehicle, 0);
  assert.equal(g.vehicle, 0);
  for (const p of [d, g]) {
    if (p.life === 'dead') continue;
    assert.equal(w.collider.resolveCircle(p.x, p.y, PLAYER_RADIUS).hit, null, `${p.id} stuck in a wall`);
  }
  assert.ok(Math.hypot(d.x - g.x, d.y - g.y) > 1 || d.life === 'dead' || g.life === 'dead', 'riders on top of each other');
});
