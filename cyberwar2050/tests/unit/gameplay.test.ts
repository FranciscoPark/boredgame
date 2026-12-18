import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOWNED_BLEED_TIME,
  DOWNED_HP,
  GRENADE,
  PLAYER_MAX_HP,
  RESPAWN_DELAY,
  REVIVE_HP,
  REVIVE_TIME,
  SPAWN_PROTECTION,
  TICK_DT,
  VEHICLE_BURN_TIME,
  VEHICLES,
  WEAPONS,
  MED_REVIVE_HP,
} from '../../shared/constants.ts';
import { BTN } from '../../shared/types.ts';
import { buildingStage } from '../../shared/map.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { damagePlayer } from '../../server/sim/combat.ts';
import { damageVehicle, spawnVehicle } from '../../server/sim/vehicles.ts';
import { explode } from '../../server/sim/destruction.ts';
import { spawnNpc } from '../../server/sim/npc.ts';

const ticks = (s: number) => Math.round(s / TICK_DT);

test('blaster hits a player and credits the kill after downed + finish', () => {
  const w = new TestWorld();
  const o = w.openSpot(160, 30);
  const a = w.addPlayer('a', o.x - 50, o.y);
  const b = w.addPlayer('b', o.x + 40, o.y);
  w.hold('a', { b: BTN.FIRE, aim: 0, slot: 1 }, ticks(0.5));
  w.run(0.7);
  assert.ok(w.ofType('shot').some((e) => e.by === 'a' && e.weapon === 'blaster'));
  const hits = w.ofType('hit').filter((e) => e.target === 'b');
  assert.ok(hits.length > 0, 'b was hit');
  assert.equal(hits[0].dmg, WEAPONS.blaster.damage);
  assert.ok(b.hp < PLAYER_MAX_HP);
  assert.ok(a.ammo < WEAPONS.blaster.mag);
  // keep firing until b is dead (downed, then downHp drained)
  for (let i = 0; i < 20 && b.life !== 'dead'; i++) {
    b.x = o.x + 40; b.y = o.y; b.vx = 0; b.vy = 0;
    w.hold('a', { b: BTN.FIRE, aim: 0, slot: 1 }, ticks(0.5));
    w.run(0.5);
  }
  assert.equal(b.life, 'dead');
  assert.ok(w.ofType('down').some((e) => e.victim === 'b' && e.by === 'a'));
  const kill = w.ofType('kill').find((e) => e.victim === 'b');
  assert.ok(kill);
  assert.equal(kill.by, 'a');
  assert.equal(a.kills, 1);
  assert.equal(b.deaths, 1);
});

test('spawn protection and dodge block damage', () => {
  const w = new TestWorld();
  const o = w.openSpot();
  const p = w.addPlayer('p', o.x, o.y);
  p.protectT = 1;
  damagePlayer(w, p, 50, { by: 'x', cause: 'debug', x: o.x, y: o.y });
  assert.equal(p.hp, PLAYER_MAX_HP);
  assert.equal(w.ofType('blocked').length, 1);
  p.protectT = 0;
  p.dodgeT = 0.1;
  damagePlayer(w, p, 50, { by: 'x', cause: 'debug', x: o.x, y: o.y });
  assert.equal(p.hp, PLAYER_MAX_HP);
  p.dodgeT = 0;
  damagePlayer(w, p, 30, { by: 'x', cause: 'debug', x: o.x, y: o.y });
  assert.equal(p.hp, PLAYER_MAX_HP - 30);
});

test('attacking ends spawn protection early', () => {
  const w = new TestWorld();
  const o = w.openSpot();
  const p = w.addPlayer('p', o.x, o.y);
  p.protectT = SPAWN_PROTECTION;
  w.input('p', { b: BTN.FIRE, slot: 1 });
  w.step();
  assert.equal(p.protectT, 0);
});

test('a downed player can no longer be revived by a friend; a hit on them is a finisher', () => {
  const w = new TestWorld();
  const o = w.openSpot();
  w.addPlayer('a', o.x, o.y);
  const b = w.addPlayer('b', o.x + 12, o.y);
  b.protectT = 0;
  damagePlayer(w, b, 150, { by: 'a', cause: 'debug', x: o.x, y: o.y });
  assert.equal(b.life, 'downed');
  w.hold('a', { b: BTN.INTERACT | BTN.INTERACT_PRESSED }, ticks(1));
  w.run(1);
  assert.equal(b.life, 'downed', 'holding E must not revive any more');
  damagePlayer(w, b, 5, { by: 'a', cause: 'blaster', x: o.x, y: o.y });
  assert.equal(b.life, 'dead');
  const k = w.ofType('kill').find((e) => e.victim === 'b');
  assert.ok(k && k.finisher === true && k.by === 'a');
});

test('a downed player who crawls onto a med kit gets back up', () => {
  const w = new TestWorld();
  const o = w.openSpot();
  const b = w.addPlayer('b', o.x, o.y);
  b.protectT = 0;
  damagePlayer(w, b, 150, { by: 'x', cause: 'debug', x: o.x, y: o.y });
  assert.equal(b.life, 'downed');
  w.pickups.set(999999, { id: 999999, kind: 'med', x: b.x + 4, y: b.y, spot: -1, ammo: 0, life: 30 });
  w.run(0.2);
  assert.equal(b.life, 'alive');
  assert.equal(b.hp, MED_REVIVE_HP);
  assert.ok(w.ofType('pickup').some((e) => e.kind === 'med' && e.by === 'b'));
});

test('downed player bleeds out, dies, and respawns protected', () => {
  const w = new TestWorld();
  const o = w.openSpot();
  w.addPlayer('a', o.x - 60, o.y);
  const b = w.addPlayer('b', o.x, o.y);
  damagePlayer(w, b, 120, { by: 'a', cause: 'blaster', x: o.x - 60, y: o.y });
  assert.equal(b.life, 'downed');
  w.run(DOWNED_BLEED_TIME + 0.1);
  assert.equal(b.life, 'dead');
  const kill = w.ofType('kill').find((e) => e.victim === 'b');
  assert.ok(kill);
  assert.equal(kill.cause, 'bleed');
  assert.equal(kill.by, 'a', 'bleed-out credits the last attacker');
  w.run(RESPAWN_DELAY + 0.1);
  assert.equal(b.life, 'alive');
  assert.equal(b.hp, PLAYER_MAX_HP);
  assert.ok(b.protectT > SPAWN_PROTECTION - 0.5);
  assert.ok(w.ofType('respawn').some((e) => e.id === 'b'));
});

test('grenade destroys a barrel which chain-explodes its neighbour', () => {
  const base = new TestWorld({ seed: 777 });
  const o = base.openSpot(200, 40);
  const A = { kind: 'barrel' as const, x: o.x, y: o.y };
  const B = { kind: 'barrel' as const, x: o.x + 36, y: o.y };
  const w = new TestWorld({ seed: 777, extraProps: [A, B] });
  const idA = w.map.props[w.map.props.length - 2].id;
  const idB = w.map.props[w.map.props.length - 1].id;
  const thrower = w.addPlayer('t', o.x - 90, o.y);
  // throw a grenade toward the left side of barrel A (B stays outside the grenade blast)
  thrower.aim = 0;
  w.input('t', { b: BTN.GRENADE, aim: 0 });
  w.step();
  assert.equal(w.ofType('throw').length, 1);
  assert.equal(thrower.grenades, GRENADE.maxCharges - 1);
  const g = [...w.projectiles.values()].find((p) => p.kind === 'grenade')!;
  assert.ok(g);
  // pin the grenade 30 units left of A for a deterministic blast position
  g.x = o.x - 30; g.y = o.y; g.vx = 0; g.vy = 0;
  thrower.x = o.x - 200;
  w.run(GRENADE.fuse + 1);
  const ex = w.ofType('explosion');
  assert.equal(ex[0].source, 'grenade');
  assert.ok(w.destr.get(idA)! <= 0, 'barrel A destroyed');
  assert.ok(w.destr.get(idB)! <= 0, 'barrel B destroyed by the chain');
  const props = w.ofType('propDestroyed').map((e) => e.id);
  assert.ok(props.includes(idA) && props.includes(idB));
  assert.ok(ex.filter((e) => e.source === 'prop').length >= 2, 'both barrels exploded');
  assert.ok(w.ofType('propDestroyed').every((e) => e.by === 't'), 'instigator keeps credit');
  assert.ok(thrower.chaos >= 2);
});

test('a building collapses after enough explosions', () => {
  const w = new TestWorld();
  const b = w.map.buildings.find((x) => x.kind === 'shop') ?? w.map.buildings[0];
  const p = w.addPlayer('p', 50, 50);
  let n = 0;
  while ((w.destr.get(b.id) ?? 0) > 0 && n < 100) {
    explode(w, b.x - 4, b.y + b.h / 2, GRENADE.radius, GRENADE.damage, 'p', 'grenade');
    w.run(0.3);
    n++;
  }
  assert.ok(n < 100);
  const stages = w.ofType('buildingStage').filter((e) => e.id === b.id).map((e) => e.stage);
  assert.deepEqual(stages, [1, 2, 3]);
  assert.ok(w.ofType('buildingDestroyed').some((e) => e.id === b.id && e.by === 'p'));
  assert.ok(w.ofType('explosion').some((e) => e.source === 'building'));
  assert.equal(buildingStage(w.destr.get(b.id)!, b.maxHp), 3);
  assert.ok(p.chaos >= 5);
  // collapsed buildings stop blocking
  assert.equal(w.collider.buildingAt(b.x + b.w / 2, b.y + b.h / 2), 0);
});

test('vehicle: enter, drive, exit', () => {
  const w = new TestWorld();
  const o = w.openSpot(260, 40);
  const v = spawnVehicle(w, 'coupe', o.x - 100, o.y, 0);
  const p = w.addPlayer('p', o.x - 100, o.y + 20);
  w.input('p', { b: BTN.INTERACT | BTN.INTERACT_PRESSED });
  w.step();
  assert.equal(p.vehicle, v.id);
  assert.equal(p.seat, 0);
  assert.equal(v.seats[0], 'p');
  assert.ok(w.ofType('enter').some((e) => e.pid === 'p' && e.vid === v.id && e.seat === 0));
  const x0 = v.x;
  w.hold('p', { mx: 1 }, ticks(1)); // direction driving: hold → to drive east
  w.run(1);
  assert.ok(v.x - x0 > 60, `moved ${v.x - x0}`);
  assert.equal(p.x, v.x);
  // drivers cannot shoot
  w.hold('p', { my: 1, b: BTN.FIRE, slot: 1 }, ticks(2));
  w.run(2);
  assert.equal(w.ofType('shot').length, 0);
  assert.ok(Math.hypot(v.vx, v.vy) < 100);
  w.input('p', { b: BTN.INTERACT_PRESSED });
  w.step();
  assert.equal(p.vehicle, 0);
  assert.equal(v.seats[0], '');
  assert.ok(w.ofType('exit').some((e) => e.pid === 'p'));
  assert.ok(Math.hypot(p.x - v.x, p.y - v.y) > VEHICLES.coupe.radius);
});

test('steering turns the car and handbrake makes it skid', () => {
  const w = new TestWorld();
  const o = w.openSpot(300, 40);
  const v = spawnVehicle(w, 'coupe', o.x - 120, o.y, 0);
  const p = w.addPlayer('p', o.x - 120, o.y + 20);
  w.input('p', { b: BTN.INTERACT_PRESSED });
  w.step();
  w.hold('p', { mx: 1 }, ticks(0.8));
  w.run(0.8);
  w.hold('p', { mx: 1, my: 1, b: BTN.HANDBRAKE }, ticks(0.25)); // hold ↘: the car turns to face it
  let skid = false;
  for (let i = 0; i < ticks(0.25); i++) { w.step(); skid ||= v.skid; }
  assert.ok(v.angle > 0.2, `angle ${v.angle}`);
  assert.ok(skid);
  void p;
});

test('vehicle at 0 hp burns, then explodes and hurts its occupants', () => {
  const w = new TestWorld();
  const o = w.openSpot();
  const v = spawnVehicle(w, 'coupe', o.x, o.y, 0);
  const p = w.addPlayer('p', o.x, o.y + 18);
  const shooter = w.addPlayer('s', o.x - 200, o.y - 200);
  w.input('p', { b: BTN.INTERACT_PRESSED });
  w.step();
  assert.equal(p.vehicle, v.id);
  damageVehicle(w, v, 9999, { by: 's', cause: 'blaster', x: o.x - 50, y: o.y });
  assert.equal(v.cond, 'burning');
  assert.equal(w.ofType('vehicleBurning').length, 1);
  w.run(VEHICLE_BURN_TIME + 0.2);
  assert.equal(v.cond, 'wreck');
  assert.equal(p.vehicle, 0);
  const destroyed = w.ofType('vehicleDestroyed');
  assert.equal(destroyed.length, 1);
  assert.equal(destroyed[0].by, 's');
  assert.ok(w.ofType('explosion').some((e) => e.source === 'vehicle'));
  assert.ok(w.ofType('hit').some((e) => e.target === 'p' && e.cause === 'explosion'));
  assert.ok(p.hp < 60 || p.life !== 'alive', `hp ${p.hp}`);
  assert.ok(shooter.chaos >= 3);
});

test('runover damages a pedestrian, dodging is immune', () => {
  const w = new TestWorld();
  const o = w.openSpot(260, 40);
  const v = spawnVehicle(w, 'coupe', o.x - 80, o.y, 0);
  const d = w.addPlayer('d', o.x - 80, o.y + 18);
  const victim = w.addPlayer('v', o.x + 20, o.y);
  w.input('d', { b: BTN.INTERACT_PRESSED });
  w.step();
  v.vx = 220;
  w.hold('d', { mx: Math.cos(v.angle), my: Math.sin(v.angle) }, ticks(1)); // drive the way it faces
  w.run(0.8);
  const ro = w.ofType('runover').find((e) => e.target === 'v');
  assert.ok(ro, 'runover event');
  assert.ok(victim.hp < PLAYER_MAX_HP - 30, `hp ${victim.hp}`);
  assert.ok(w.ofType('hit').some((e) => e.target === 'v' && e.cause === 'vehicle' && e.by === 'd'));
  // matador: a dodging pedestrian is not run over
  const m = w.addPlayer('m', v.x + 16, v.y);
  v.vx = 220; v.vy = 0;
  m.dodgeT = 0.5;
  w.step();
  assert.ok(!w.ofType('runover').some((e) => e.target === 'm'));
  assert.equal(m.hp, PLAYER_MAX_HP);
  void d;
});

test('drone aggroes and shoots a player', () => {
  const w = new TestWorld();
  const o = w.openSpot(280, 60, 3);
  const p = w.addPlayer('p', o.x, o.y);
  p.scratch.respawnAt = -100; // past the drones' 8 s grace for fresh spawns
  spawnNpc(w, 'drone', o.x + 100, o.y);
  for (let i = 0; i < ticks(6); i++) {
    p.x = o.x; p.y = o.y; // stand still
    w.step();
  }
  const shots = w.ofType('shot').filter((e) => e.weapon === 'npcBolt');
  assert.ok(shots.length >= 2, `shots ${shots.length}`);
  assert.ok(p.hp < PLAYER_MAX_HP, 'player took damage');
  assert.ok(w.ofType('hit').some((e) => e.target === 'p' && e.cause === 'npc'));
});

test('npcs die, give chaos, and respawn later', () => {
  const w = new TestWorld({ npcs: true });
  const total = w.npcs.size;
  assert.ok(total > 20);
  const p = w.addPlayer('p', 40, 40);
  const n = [...w.npcs.values()].find((x) => x.kind === 'civ')!;
  explode(w, n.x, n.y, 40, 500, 'p', 'debug');
  assert.equal(n.mode, 'dead');
  assert.ok(w.ofType('npcKill').some((e) => e.id === n.id && e.by === 'p'));
  assert.ok(p.chaos >= 1);
  w.run(2);
  assert.ok(!w.npcs.has(n.id));
  w.run(10);
  assert.equal(w.npcs.size, total);
});

test('60 s soak: 5 random players, npcs and vehicles, no NaN', () => {
  const w = new TestWorld({ seed: 4242, npcs: true, vehicles: true });
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
  for (const id of ids) w.addPlayer(id);
  // cluster everyone around the first vehicle so they interact
  const v0 = [...w.vehicles.values()][0];
  for (const [i, id] of ids.entries()) {
    const s = w.findFreeSpot(v0.x + (i - 2) * 25, v0.y + 20, 6);
    const p = w.players.get(id)!;
    p.x = s.x; p.y = s.y;
  }
  let rnd = 99;
  const r = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const buttons = [BTN.FIRE, BTN.SPRINT, BTN.DODGE, BTN.INTERACT, BTN.MELEE, BTN.GRENADE, BTN.RELOAD, BTN.INTERACT_PRESSED, BTN.HORN, BTN.HANDBRAKE];
  const n = ticks(60);
  let worst = 0;
  const t0 = performance.now();
  for (let t = 0; t < n; t++) {
    for (const id of ids) {
      let b = 0;
      for (const bit of buttons) if (r() < (bit === BTN.FIRE ? 0.5 : bit === BTN.INTERACT_PRESSED ? 0.02 : 0.06)) b |= bit;
      w.input(id, { mx: r() * 2 - 1, my: r() * 2 - 1, aim: r() * 7 - 3.5, b, slot: 1 + Math.floor(r() * 3) });
    }
    const s = performance.now();
    w.step();
    worst = Math.max(worst, performance.now() - s);
    for (const p of w.players.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.hp), `player ${p.id} NaN at tick ${t}`);
    for (const v of w.vehicles.values()) assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.angle) && Number.isFinite(v.hp), `vehicle NaN at ${t}`);
    for (const m of w.npcs.values()) assert.ok(Number.isFinite(m.x) && Number.isFinite(m.y), `npc NaN at ${t}`);
    for (const pr of w.projectiles.values()) assert.ok(Number.isFinite(pr.x) && Number.isFinite(pr.y), `projectile NaN at ${t}`);
    for (const e of w.events) assert.ok(!JSON.stringify(e).includes('null'), `bad event ${JSON.stringify(e)}`);
    w.events.length = 0;
  }
  const total = performance.now() - t0;
  console.log(`soak: ${n} ticks, avg ${(total / n).toFixed(3)} ms/tick, worst ${worst.toFixed(2)} ms, vehicles ${w.vehicles.size}, npcs ${w.npcs.size}`);
  assert.ok(total / n < 10);
});

test('a second downing with no attacker does not credit whoever downed the player last time', () => {
  const w = new TestWorld();
  const o = w.openSpot(160, 30);
  w.addPlayer('a', o.x, o.y);
  const b = w.addPlayer('b', o.x + 40, o.y);
  b.protectT = 0;
  damagePlayer(w, b, 150, { by: 'a', cause: 'debug', x: o.x, y: o.y });
  assert.equal(b.life, 'downed');
  // back on their feet (as a revive would), long after a's last hit
  b.life = 'alive';
  b.hp = 100;
  w.run(15);
  w.events.length = 0;
  damagePlayer(w, b, 150, { by: '', cause: 'debug', x: o.x, y: o.y });
  const down = w.events.find((e) => e.t === 'down');
  assert.ok(down && down.t === 'down');
  assert.equal(down.by, '', 'stale credit went to ' + down.by);
});
