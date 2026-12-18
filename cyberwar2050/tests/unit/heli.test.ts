// Claw helicopter: board, fly over buildings, grab / carry / drop (fall damage + kill credit),
// break free, shot down -> crash, vault roofs block the claw, pilot safety.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELI, PLAYER_RADIUS } from '../../shared/constants.ts';
import { heliPad, vaultBuildings } from '../../shared/map.ts';
import { BTN, type InputFrame } from '../../shared/types.ts';
import { World } from '../../server/sim/World.ts';
import { damageHeli, helis, spawnHeli, resetHelisOnly, strikeHeli } from '../../server/sim/heli.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import { damagePlayer } from '../../server/sim/combat.ts';

const DT = 1 / 30;

function setup(n = 2) {
  const w = new World({ debug: true, seed: 21, label: 'heli' });
  const ps: ReturnType<World["addPlayer"]>[] = [];
  for (let i = 0; i < n; i++) ps.push(w.addPlayer('P' + i));
  w.debugOp(ps[0].id, { op: 'clearNpcs' } as never);
  const seq = new Map<string, number>();
  const evs: GameEvent[] = [];
  const step = (inputs: Record<string, Partial<InputFrame>> = {}, ticks = 1) => {
    for (let k = 0; k < ticks; k++) {
      for (const p of ps) {
        const s = (seq.get(p.id) ?? 0) + 1;
        seq.set(p.id, s);
        const f = inputs[p.id] ?? {};
        // edge bits only on the first tick of a hold
        const b = k === 0 ? (f.b ?? 0) : (f.b ?? 0) & ~(BTN.INTERACT_PRESSED | BTN.DODGE | BTN.GRENADE | BTN.MELEE | BTN.RELOAD);
        w.queueInputs(p.id, [{ seq: s, mx: f.mx ?? 0, my: f.my ?? 0, aim: 0, b, slot: 1 }]);
      }
      const snap = w.step(DT);
      if (snap) evs.push(...snap.body.events);
    }
  };
  const press = (id: string, b: number) => step({ [id]: { b } });
  const heli = () => helis(w)[0];
  const board = (p: (typeof ps)[0]) => {
    const h = heli();
    p.x = h.x; p.y = h.y; p.protectT = 0;
    press(p.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
    step({}, 2);
    return h;
  };
  return { w, ps, step, press, heli, board, evs };
}

/** A building the size of a block between two open spots (to fly across). */
function aBuilding(w: World) {
  return w.map.buildings.find((b) => !b.vault && b.w >= 48 && b.h >= 48)!;
}

test('one helicopter parked on the pad; E boards it; the pilot cannot shoot', () => {
  const { w, ps, heli, board, evs } = setup();
  const pad = heliPad(w.map);
  assert.equal(helis(w).length, 1);
  assert.ok(Math.hypot(heli().x - pad.x, heli().y - pad.y) < 1);
  const h = board(ps[0]);
  assert.equal(h.pilot, ps[0].id);
  assert.equal(ps[0].heli, h.id);
  assert.ok(evs.some((e) => e.t === 'heli' && e.phase === 'board'));
  // no weapons up there
  const before = w.projectiles.size;
  const { step } = { step: (b: number) => { w.queueInputs(ps[0].id, [{ seq: 999, mx: 0, my: 0, aim: 0, b, slot: 1 }]); w.step(DT); } };
  step(BTN.FIRE);
  assert.equal(w.projectiles.size, before);
});

test('flies over buildings (no ground collision) and keeps to the map', () => {
  const { w, ps, step, board } = setup();
  const b = aBuilding(w);
  resetHelisOnly(w);
  const h = spawnHeli(w, b.x - 30, b.y + b.h / 2);
  board(ps[0]);
  step({ [ps[0].id]: { mx: 1 } }, 30 * 2);
  assert.ok(h.x > b.x + b.w / 2, `crossed the building: ${h.x} vs ${b.x}..${b.x + b.w}`);
  assert.equal(h.alt, 1);
  assert.ok(Math.hypot(h.vx, h.vy) > HELI.speed * 0.8, 'up to speed');
  // the pilot rides along at the point under it
  assert.ok(Math.hypot(ps[0].x - h.x, ps[0].y - h.y) < 0.01);
  step({ [ps[0].id]: { mx: 1 } }, 30 * 20);
  assert.ok(h.x <= w.map.width - 20 && h.x > w.map.width - 40, 'stops at the map edge');
});

test('grab a player, carry them (no damage), drop them: fall damage credited to the pilot', () => {
  const { w, ps, step, press, board, heli, evs } = setup(2);
  const [pilot, victim] = ps;
  const h = board(pilot);
  step({ [pilot.id]: {} }, 20); // up
  const spot = w.findFreeSpot(h.x + 2, h.y, PLAYER_RADIUS);
  victim.x = spot.x; victim.y = spot.y; victim.protectT = 0;
  h.x = spot.x; h.y = spot.y;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, Math.ceil(HELI.clawTime * 30) + 2);
  assert.equal(h.cargo, 'player');
  assert.equal(victim.carried, h.id);
  // carried: moves with it, no damage
  step({ [pilot.id]: { mx: 1 } }, 20);
  assert.ok(Math.hypot(victim.x - h.x, victim.y - h.y) < 0.01);
  w.debugOp(pilot.id, { op: 'explode', x: victim.x, y: victim.y, radius: 40, damage: 1 } as never);
  assert.equal(victim.hp, 100, 'no damage while carried');
  const hp0 = victim.hp;
  victim.hp = HELI.dropPlayer - 15; // the fall finishes them (with room for regen)
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, Math.ceil(HELI.fall * 30) + 3);
  assert.equal(victim.carried ?? 0, 0);
  assert.notEqual(victim.life, 'alive');
  assert.ok(evs.some((e) => e.t === 'down' && e.victim === victim.id && e.by === pilot.id) || evs.some((e) => e.t === 'kill' && e.victim === victim.id && e.by === pilot.id), 'pilot credited');
  void hp0;
});

test('a carried player breaks free by mashing (short fall)', () => {
  const { w, ps, step, press, board, evs } = setup(2);
  const [pilot, victim] = ps;
  const h = board(pilot);
  step({}, 20);
  victim.x = h.x; victim.y = h.y; victim.protectT = 0;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, 14);
  assert.equal(victim.carried, h.id);
  for (let i = 0; i < HELI.breakFree + 2 && victim.carried; i++) {
    press(victim.id, BTN.DODGE);
    step({}, 1);
  }
  assert.equal(victim.carried ?? 0, 0, 'free');
  assert.ok(evs.some((e) => e.t === 'heli' && e.phase === 'breakFree'));
  step({}, Math.ceil(HELI.fall * 30) + 2);
  assert.equal(victim.hp, 100 - HELI.breakFreeFall);
  assert.equal(h.load, 1);
});

test('grab a car (slows it down), drop it on a player: crush credited to the pilot', () => {
  const { w, ps, step, press, board } = setup(2);
  const [pilot, other] = ps;
  const h = board(pilot);
  step({}, 20);
  const car = [...w.vehicles.values()].find((v) => v.kind === 'truck') ?? [...w.vehicles.values()][0];
  for (const v of w.vehicles.values()) if (v !== car) w.vehicles.delete(v.id);
  h.x = car.x; h.y = car.y;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, 14);
  assert.equal(h.cargo, 'vehicle');
  assert.equal(car.carried, h.id);
  assert.ok(h.load < 0.9, `loaded ${h.load}`);
  step({ [pilot.id]: { mx: 1 } }, 30);
  assert.ok(Math.hypot(h.vx, h.vy) <= HELI.speed * h.load + 1, 'slower with the load');
  // drop it on the other player
  const spot = w.findFreeSpot(h.x, h.y, 16);
  h.x = spot.x; h.y = spot.y; h.vx = 0; h.vy = 0;
  other.x = spot.x; other.y = spot.y; other.protectT = 0;
  const hp0 = car.hp;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, Math.ceil(HELI.fall * 30) + 3);
  assert.equal(car.carried ?? 0, 0);
  assert.ok(car.hp < hp0, 'the car took the fall');
  assert.ok(other.hp <= 100 - HELI.dropCrush + 1 || other.life !== 'alive', `crushed: ${other.hp}`);
  assert.equal(other.lastAttacker, pilot.id);
});

test('a dropped barrel explodes on landing (pilot credit)', () => {
  const { w, ps, step, press, board, evs } = setup(1);
  const [pilot] = ps;
  const h = board(pilot);
  step({}, 20);
  const barrel = w.map.props.find((p) => p.kind === 'barrel' && (w.destr.get(p.id) ?? 0) > 0)!;
  h.x = barrel.x; h.y = barrel.y;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, 14);
  assert.equal(h.cargo, 'prop');
  assert.equal(h.cargoId, 'barrel');
  h.x += 120;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, Math.ceil(HELI.fall * 30) + 3);
  assert.ok(evs.some((e) => e.t === 'explosion' && Math.abs(e.x - h.x) < 40), 'boom where it landed');
});

test('the claw cannot reach into a vault building', () => {
  const { w, ps, step, press, board } = setup(2);
  const [pilot, victim] = ps;
  const h = board(pilot);
  step({}, 20);
  const vb = vaultBuildings(w.map)[0];
  const inside = { x: vb.x + vb.w / 2, y: vb.y + vb.h - 12 };
  victim.x = inside.x; victim.y = inside.y; victim.protectT = 0;
  h.x = inside.x; h.y = inside.y;
  press(pilot.id, BTN.INTERACT | BTN.INTERACT_PRESSED);
  step({}, 14);
  assert.equal(h.cargo, '');
  assert.equal(victim.carried ?? 0, 0);
});

test('shot down: falls, explodes where it lands (credit to the shooter), pilot thrown out; respawns later', () => {
  const { w, ps, step, board, evs } = setup(2);
  const [pilot, shooter] = ps;
  const h = board(pilot);
  step({}, 20);
  // bullets aimed at the pilot's ground point do not hurt them while flying
  w.debugOp(shooter.id, { op: 'explode', x: h.x + 200, y: h.y, radius: 10, damage: 1 } as never);
  damageHeli(w, h, HELI.hp - 1, shooter.id);
  assert.ok(h.hp > 0 && h.crash === 0);
  damageHeli(w, h, 5, shooter.id);
  assert.ok(h.crash > 0, 'falling');
  step({}, Math.ceil(HELI.crashTime * 30) + 2);
  assert.equal(helis(w).length, 0, 'gone');
  assert.equal(pilot.heli ?? 0, 0, 'pilot out');
  const ex = evs.find((e) => e.t === 'heli' && e.phase === 'explode') as Extract<GameEvent, { t: 'heli' }> | undefined;
  assert.ok(ex && ex.by === shooter.id);
  assert.ok(pilot.hp < 100 || pilot.life !== 'alive', 'the pilot was in the blast');
  step({}, Math.ceil(HELI.respawn * 30) + 2);
  assert.equal(helis(w).length, 1, 'a new one on the pad');
});

test('bolts hit the helicopter body up in the air, not the pilot', () => {
  const { w, ps, step, board } = setup(2);
  const [pilot, shooter] = ps;
  const h = board(pilot);
  step({}, 20);
  const hp0 = h.hp;
  // over open ground (the bolt's line must not cross a building first)
  let open = { x: h.x, y: h.y };
  for (const s of w.map.spawns) {
    if (!w.collider.raycast(s.x - 70, s.y - HELI.altPx, s.x + 10, s.y - HELI.altPx, 0)) { open = s; break; }
  }
  h.x = open.x; h.y = open.y; h.vx = 0; h.vy = 0;
  // a bolt flying through the body (drawn HELI.altPx above the point under it)
  const by = h.y - HELI.altPx;
  w.projectiles.set(999999, { id: 999999, kind: 'bolt', x: h.x - 60, y: by, vx: 430, vy: 0, z: 0, owner: shooter.id, life: 1, damage: 11, traveled: 0 } as never);
  step({}, 6);
  assert.ok(h.hp < hp0, `hit: ${h.hp}`);
  assert.equal(pilot.hp, 100);
});

test('lightning hook brings it down; Space jumps out safely', () => {
  const { w, ps, step, press, board } = setup(1);
  const [pilot] = ps;
  const h = board(pilot);
  step({}, 20);
  press(pilot.id, BTN.DODGE);
  step({}, Math.ceil(HELI.fall * 30) + 2);
  assert.equal(pilot.heli ?? 0, 0);
  assert.equal(pilot.hp, 100, 'jumping out does not hurt');
  assert.equal(pilot.lift ?? 0, 0);
  assert.ok(strikeHeli(w));
  assert.ok(h.crash > 0);
});

test('the zone still hurts the pilot; bullets and blasts do not', () => {
  const { w, ps, step, board } = setup(1);
  const [pilot] = ps;
  board(pilot);
  step({}, 20);
  pilot.protectT = 0;
  const before = pilot.hp;
  damagePlayer(w, pilot, 10, { by: '', cause: 'zone', x: 0, y: 0 });
  assert.equal(pilot.hp, before - 10);
  damagePlayer(w, pilot, 10, { by: '', cause: 'blaster', x: 0, y: 0 });
  assert.equal(pilot.hp, before - 10, 'bullets do not reach the pilot');
});

test('thunderstorm: lightning prefers the helicopter and a strike costs it 60 of 90 hp', async () => {
  const { WEATHER } = await import('../../shared/constants.ts');
  const { chooseStrike, strike } = await import('../../server/sim/weather.ts');
  const w = new World({ debug: true, seed: 3, label: 'heli-storm' });
  const p = w.addPlayer('A');
  const h = spawnHeli(w, p.x + 80, p.y);
  let hits = 0;
  let r = 1;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 400; i++) if (chooseStrike(w, rnd)?.target === 'heli') hits++;
  assert.ok(hits > 400 * 0.12, `helicopter chosen ${hits}/400`);
  const hp0 = h.hp;
  strike(w, h.x, h.y, 'heli');
  assert.equal(hp0 - h.hp, WEATHER.storm.heliDamage);
});
