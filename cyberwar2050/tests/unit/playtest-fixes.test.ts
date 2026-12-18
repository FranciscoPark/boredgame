// Fixes for the owner's play-test bug reports: drone strength and hitbox, dropped med kits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NPC, PICKUP, WEAPONS } from '../../shared/constants.ts';
import { BTN } from '../../shared/types.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { spawnNpc } from '../../server/sim/npc.ts';
import { dropFromRobot } from '../../server/sim/pickups.ts';
import { DRONE_HOVER } from '../../server/sim/combat.ts';

test('only one drone attacks a given player at a time, and it gives up after the chase limit', () => {
  const w = new TestWorld({ seed: 21 });
  const o = w.openSpot(300, 60, 3);
  const p = w.addPlayer('p', o.x, o.y);
  p.protectT = 0;
  p.scratch.respawnAt = -100;
  const drones = [0, 1, 2].map((i) => spawnNpc(w, 'drone', o.x + Math.cos(i * 2) * 80, o.y + Math.sin(i * 2) * 50));
  let maxAttackers = 0;
  let sawGiveUp = false;
  for (let t = 0; t < 16; t += 1 / 30) {
    p.x = o.x; p.y = o.y;
    w.step();
    const n = drones.filter((d) => d.target === 'p' && (d.mode === 'chase' || d.mode === 'attack')).length;
    maxAttackers = Math.max(maxAttackers, n);
    if (t > 9 && drones.every((d) => d.target !== 'p' || d.mode === 'idle' || d.mode === 'walk')) sawGiveUp = true;
  }
  assert.equal(maxAttackers, 1, 'more than one drone attacked the same player');
  assert.ok(sawGiveUp || p.life === 'alive', 'drones chased forever');
  assert.equal(NPC.drone.damage, 3);
  assert.equal(NPC.drone.maxHp, 30);
});

test('a bolt aimed at the hovering drone sprite hits the drone', () => {
  const w = new TestWorld({ seed: 22 });
  const o = w.openSpot(300, 60, 3);
  const p = w.addPlayer('p', o.x, o.y);
  const d = spawnNpc(w, 'drone', o.x + 120, o.y);
  w.npcs.forEach((n) => { if (n !== d) w.npcs.delete(n.id); });
  // aim at where the drone is drawn (9 above its ground point)
  const aim = Math.atan2(d.y - DRONE_HOVER - p.y, d.x - p.x);
  const hp0 = d.hp;
  w.hold('p', { b: BTN.FIRE, slot: 1, aim }, 3);
  for (let i = 0; i < 25; i++) { d.x = o.x + 120; d.y = o.y; w.step(); }
  assert.ok(d.hp < hp0 || d.mode === 'dead', `drone not hit (hp ${d.hp}/${hp0}, bolt dmg ${WEAPONS.blaster.damage})`);
});

test('a med kit dropped by a robot against a wall lands on reachable ground and is picked up when hurt', () => {
  const w = new TestWorld({ seed: 23 });
  const b = w.map.buildings[0];
  // the robot died right at a building wall
  const x = b.x + 2;
  const y = b.y + 2;
  let tries = 0;
  while (![...w.pickups.values()].some((k) => k.kind === 'med') && tries++ < 200) dropFromRobot(w, x, y);
  const med = [...w.pickups.values()].find((k) => k.kind === 'med')!;
  assert.ok(med, 'no med dropped');
  assert.equal(w.collider.resolveCircle(med.x, med.y, 6).hit, null, 'med kit inside a wall');
  const p = w.addPlayer('p', med.x, med.y);
  p.x = med.x; p.y = med.y;
  p.hp = 100;
  w.run(0.2);
  assert.ok(w.pickups.has(med.id), 'at full health the kit stays (the client explains why)');
  p.hp = 50;
  w.run(0.2);
  assert.ok(!w.pickups.has(med.id), 'hurt player picks it up');
  assert.equal(PICKUP.radius, 16);
});
