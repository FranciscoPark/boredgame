// Owner play test "too slow": faster base pace, easy generous sprint, vehicles still clearly faster,
// robots re-tuned. Checked through the server tick (TestWorld runs the same shared stepCharacter).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NPC, SPRINT_DRAIN, SPRINT_SPEED, STAMINA_MAX, VEHICLES, WALK_SPEED } from '../../shared/constants.ts';
import { BTN } from '../../shared/types.ts';
import { TestWorld } from './helpers/testWorld.ts';

function openSpot(w: TestWorld): { x: number; y: number } {
  for (const s of w.map.spawns) {
    if (!w.collider.moveCircle(s.x, s.y, 6, 200, 0).hit) return s;
  }
  throw new Error('no open spot');
}

test('server: base pace and Shift sprint are the new faster speeds', () => {
  assert.equal(WALK_SPEED, 115);
  assert.equal(SPRINT_SPEED, 175);
  const w = new TestWorld();
  const s = openSpot(w);
  const p = w.addPlayer('p', s.x, s.y);
  p.x = s.x; p.y = s.y;
  w.hold('p', { mx: 1 }, 30);
  w.run(1);
  const walked = p.x - s.x;
  assert.ok(walked > 105 && walked <= 116, `walked ${walked.toFixed(1)} in 1 s (old pace was 82)`);
  assert.ok(Math.abs(Math.hypot(p.vx, p.vy) - WALK_SPEED) < 1e-6);
  const w2 = new TestWorld();
  const q = w2.addPlayer('q', s.x, s.y);
  q.x = s.x; q.y = s.y;
  w2.hold('q', { mx: 1, b: BTN.SPRINT }, 30);
  w2.run(1);
  assert.ok(q.sprinting, 'sprinting');
  assert.ok(Math.abs(Math.hypot(q.vx, q.vy) - SPRINT_SPEED) < 1e-6, `sprint speed ${Math.hypot(q.vx, q.vy)}`);
  assert.ok(q.x - s.x > walked * 1.35, 'sprint clearly faster than the base pace');
});

test('server: stamina lasts about 6 s of sprint and comes back quickly', () => {
  assert.ok(STAMINA_MAX / SPRINT_DRAIN >= 5.5, 'at least 5.5 s of sprint from full');
  const w = new TestWorld();
  const s = openSpot(w);
  const p = w.addPlayer('p', s.x, s.y);
  p.x = s.x; p.y = s.y;
  let sprintTicks = 0;
  for (let i = 0; i < 30 * 8; i++) {
    w.hold('p', { mx: i % 60 < 30 ? 1 : -1, b: BTN.SPRINT }, 1);
    w.step();
    if (p.sprinting) sprintTicks++;
  }
  assert.ok(sprintTicks / 30 >= 5.5, `sprinted ${(sprintTicks / 30).toFixed(1)} s`);
});

test('vehicles stay clearly faster than sprinting even with easy driving (82% cap); robots re-tuned', () => {
  for (const [k, v] of Object.entries(VEHICLES)) {
    assert.ok(v.maxSpeed * 0.82 > SPRINT_SPEED * 1.05, `${k} easy top ${v.maxSpeed * 0.82} vs sprint ${SPRINT_SPEED}`);
  }
  // robots still slower than the base pace, so you can always walk away
  assert.ok(NPC.drone.speed < WALK_SPEED && NPC.enforcer.speed < WALK_SPEED);
  assert.equal(NPC.drone.speed, 80);
  assert.equal(NPC.enforcer.speed, 70);
});
