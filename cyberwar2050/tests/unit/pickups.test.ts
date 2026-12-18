// Pickups: spawn, pick up, drop on death, round reset, new weapon damage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MED_HEAL, PICKUP, POWERUP, SPECIALS, TICK_DT } from '../../shared/constants.ts';
import { BTN } from '../../shared/types.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { initPickups } from '../../server/sim/pickups.ts';
import { damagePlayer } from '../../server/sim/combat.ts';

const ticks = (s: number) => Math.round(s / TICK_DT);

test('a round places weapon, power-up and med spots; a taken spot respawns on its timer', () => {
  const w = new TestWorld();
  initPickups(w);
  const all = [...w.pickups.values()];
  assert.equal(all.length, PICKUP.weaponSpots + PICKUP.powerSpots + PICKUP.medSpots);
  const med = all.find((p) => p.kind === 'med')!;
  const p = w.addPlayer('a', med.x + 30, med.y);
  p.hp = 50;
  p.x = med.x; p.y = med.y;
  w.run(0.1);
  assert.ok(Math.abs(p.hp - (50 + MED_HEAL)) < 1, `hp ${p.hp}`); // + a little passive regen
  assert.ok(!w.pickups.has(med.id));
  const n = w.pickups.size;
  p.x += 200; // walk away so the new one is not taken at once
  w.run(PICKUP.medRespawn + 0.5);
  assert.equal(w.pickups.size, n + 1);
});

test('weapon pickup fills slot 3; shotgun fires 7 pellets; damage power-up scales it; drop on death; loot reset', () => {
  const w = new TestWorld();
  const o = w.openSpot(200, 40);
  const a = w.addPlayer('a', o.x, o.y);
  const b = w.addPlayer('b', o.x + 40, o.y);
  a.protectT = 0; b.protectT = 0;
  w.pickups.set(900001, { id: 900001, kind: 'shotgun', x: a.x, y: a.y, spot: -1, ammo: SPECIALS.shotgun.ammo, life: 30 });
  w.pickups.set(900002, { id: 900002, kind: 'dmg', x: a.x, y: a.y, spot: -1, ammo: 0, life: 30 });
  w.run(0.1);
  w.run(0.1);
  assert.equal(a.special, 'shotgun');
  assert.equal(a.specialAmmo, SPECIALS.shotgun.ammo);
  assert.equal(a.dmgUp, 1);
  w.hold('a', { slot: 3, aim: 0, b: BTN.FIRE }, 1);
  w.step();
  const bolts = [...w.projectiles.values()].filter((q) => q.owner === 'a');
  assert.equal(bolts.length, SPECIALS.shotgun.pellets);
  assert.ok(Math.abs(bolts[0].damage - SPECIALS.shotgun.damage * (1 + POWERUP.dmgPerStack)) < 1e-9);
  assert.equal(a.specialAmmo, SPECIALS.shotgun.ammo - 1);
  w.run(0.5);
  assert.ok(b.hp < 100, 'pellets hit the target');
  // death drops the weapon where a fell and clears power-ups
  damagePlayer(w, a, 500, { by: 'b', cause: 'debug', x: a.x, y: a.y });
  damagePlayer(w, a, 500, { by: 'b', cause: 'debug', x: a.x, y: a.y });
  assert.equal(a.life, 'dead');
  assert.equal(a.special, '');
  assert.equal(a.dmgUp, 0);
  assert.ok([...w.pickups.values()].some((k) => k.kind === 'shotgun' && k.spot === -1));
  // new round: spots placed again, no drops left
  initPickups(w);
  assert.ok(![...w.pickups.values()].some((k) => k.spot === -1));
});

test('rocket explodes on impact; armour soaks damage; smg fires fast', () => {
  const w = new TestWorld();
  const o = w.openSpot(220, 40);
  const a = w.addPlayer('a', o.x, o.y);
  const b = w.addPlayer('b', o.x + 120, o.y);
  a.protectT = 0; b.protectT = 0;
  b.armor = 25;
  damagePlayer(w, b, 10, { by: 'a', cause: 'blaster', x: a.x, y: a.y });
  assert.equal(b.hp, 100);
  assert.equal(b.armor, 15);
  a.special = 'rocket'; a.specialAmmo = 2;
  w.hold('a', { slot: 3, aim: 0, b: BTN.FIRE }, 1);
  w.run(1);
  assert.ok(w.ofType('explosion').length >= 1, 'rocket exploded');
  assert.ok(b.hp < 100 || b.life !== 'alive');
  const c = w.addPlayer('c', o.x, o.y + 60);
  c.special = 'smg'; c.specialAmmo = 60;
  w.hold('c', { slot: 3, aim: Math.PI / 2, b: BTN.FIRE }, ticks(0.5));
  w.run(0.5);
  assert.ok(60 - c.specialAmmo >= 6, `smg fired ${60 - c.specialAmmo} in 0.5 s`);
});

test('supply capsule: warning at 45 s, lands 6 s later with an impact, one player claims it, resets with the round', async () => {
  const { CAPSULE } = await import('../../shared/constants.ts');
  const { capsuleState } = await import('../../server/sim/pickups.ts');
  const w = new TestWorld();
  initPickups(w);
  w.run(CAPSULE.first - 0.5);
  assert.equal(w.ofType('capsuleIncoming').length, 0);
  w.run(1);
  const inc = w.ofType('capsuleIncoming');
  assert.equal(inc.length, 1);
  assert.ok([...w.pickups.values()].some((k) => k.kind === 'capsuleDrop'), 'landing marker');
  // a player waiting on the landing zone cannot take the marker, and gets hit by the impact
  const a = w.addPlayer('a', inc[0].x + 30, inc[0].y);
  const b = w.addPlayer('b', inc[0].x - 30, inc[0].y);
  a.protectT = 0; b.protectT = 0;
  a.x = inc[0].x; a.y = inc[0].y;
  w.run(CAPSULE.warn + 0.2);
  assert.equal(w.ofType('capsuleLanded').length, 1);
  assert.ok(w.ofType('explosion').some((e) => e.source === 'capsule'), 'impact explosion');
  assert.ok(a.hp < 100 || a.life !== 'alive', 'impact hurt the player standing under it');
  // a was standing there: hurt by the impact, then the first to open it; b arriving later gets nothing
  assert.equal(a.special, 'rocket');
  assert.equal(a.specialAmmo, CAPSULE.rocketAmmo);
  assert.ok(a.armor > 0);
  b.x = inc[0].x; b.y = inc[0].y;
  w.run(0.3);
  assert.equal(b.special, '');
  assert.equal(w.ofType('pickup').filter((e) => e.kind === 'capsule').length, 1);
  assert.ok(![...w.pickups.values()].some((k) => k.kind === 'capsule'));
  // next one comes after the interval; a new round restarts the cycle
  const nx = capsuleState(w)!.next;
  assert.ok(nx > CAPSULE.interval - 2 && nx <= CAPSULE.interval, `next drop in ${nx}`);
  initPickups(w);
  assert.equal(capsuleState(w)!.next, CAPSULE.first);
  assert.ok(![...w.pickups.values()].some((k) => k.kind === 'capsule' || k.kind === 'capsuleDrop'));
});
