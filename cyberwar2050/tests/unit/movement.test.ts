// Owner: agent "engine-net".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DODGE_COST, DODGE_SPEED, DOWNED_SPEED, PLAYER_RADIUS, SPRINT_SPEED, STAMINA_MAX, TICK_DT, WALK_SPEED } from '../../shared/constants.ts';
import { generateCity, type CityMap } from '../../shared/map.ts';
import { stepCharacter, type CharacterMotion } from '../../shared/movement.ts';
import { CityCollider } from '../../shared/physics.ts';
import { BTN, type InputFrame } from '../../shared/types.ts';

const map: CityMap = generateCity(12345);
const col = new CityCollider(map);

function freeSpot(): { x: number; y: number } {
  // a spawn point with lots of room to the east
  for (const s of map.spawns) {
    const r = col.moveCircle(s.x, s.y, PLAYER_RADIUS, 40, 0);
    if (!r.hit && !col.resolveCircle(s.x, s.y, PLAYER_RADIUS).hit) return s;
  }
  return map.spawns[0];
}
const mk = (x: number, y: number): CharacterMotion => ({ x, y, vx: 0, vy: 0, stamina: STAMINA_MAX, sprinting: false, dodgeT: 0, dodgeCd: 0, dodgeDx: 0, dodgeDy: 0 });
const f = (seq: number, mx: number, my: number, b = 0, aim = 0): InputFrame => ({ seq, mx, my, aim, b, slot: 1 });

test('walk reaches WALK_SPEED within ~3 ticks and stops quickly', () => {
  const s = freeSpot();
  const m = mk(s.x, s.y);
  for (let i = 0; i < 3; i++) stepCharacter(m, f(i, 1, 0), TICK_DT, col, false);
  assert.ok(Math.abs(Math.hypot(m.vx, m.vy) - WALK_SPEED) < 1e-6, `speed ${m.vx}`);
  for (let i = 0; i < 2; i++) stepCharacter(m, f(i, 0, 0), TICK_DT, col, false);
  assert.equal(Math.hypot(m.vx, m.vy), 0);
});

test('deterministic: same inputs -> identical state', () => {
  const s = freeSpot();
  const run = () => {
    const m = mk(s.x, s.y);
    for (let i = 0; i < 200; i++) {
      const a = i * 0.13;
      stepCharacter(m, f(i, Math.cos(a), Math.sin(a * 0.7), (i % 17 === 0 ? BTN.DODGE : 0) | (i % 3 ? BTN.SPRINT : 0), a), TICK_DT, col, false);
    }
    return m;
  };
  assert.deepEqual(run(), run());
});

test('never ends inside a building or outside the map', () => {
  const s = freeSpot();
  const m = mk(s.x, s.y);
  for (let i = 0; i < 600; i++) {
    const a = Math.floor(i / 40) * 1.1;
    stepCharacter(m, f(i, Math.cos(a), Math.sin(a), BTN.SPRINT | (i % 10 === 0 ? BTN.DODGE : 0)), TICK_DT, col, false);
    assert.equal(col.buildingAt(m.x, m.y), 0, `inside building at tick ${i}`);
    assert.ok(m.x >= PLAYER_RADIUS - 1e-6 && m.x <= map.width - PLAYER_RADIUS + 1e-6);
    assert.ok(m.y >= PLAYER_RADIUS - 1e-6 && m.y <= map.height - PLAYER_RADIUS + 1e-6);
  }
  // walking into the map edge stops there
  const e = mk(20, 20);
  for (let i = 0; i < 60; i++) stepCharacter(e, f(i, -1, 0), TICK_DT, col, false);
  assert.ok(Math.abs(e.x - PLAYER_RADIUS) < 1e-6);
  assert.ok(e.vx > -1, 'velocity into the wall removed');
});

test('sprint drains stamina, regen waits, dodge costs stamina and has cooldown', () => {
  const s = freeSpot();
  const m = mk(s.x, s.y);
  for (let i = 0; i < 10; i++) stepCharacter(m, f(i, 0, 1, BTN.SPRINT), TICK_DT, col, false);
  assert.ok(m.sprinting);
  assert.ok(m.stamina < STAMINA_MAX);
  const mm = mk(s.x, s.y);
  for (let i = 0; i < 6; i++) stepCharacter(mm, f(i, 1, 0, BTN.SPRINT), TICK_DT, col, false);
  assert.ok(Math.hypot(mm.vx, mm.vy) > WALK_SPEED && Math.hypot(mm.vx, mm.vy) <= SPRINT_SPEED + 1e-6);

  const d = mk(s.x, s.y);
  stepCharacter(d, f(1, 0, 0, BTN.DODGE, Math.PI / 2), TICK_DT, col, false); // aim south
  assert.ok(d.dodgeT > 0);
  assert.equal(d.stamina, STAMINA_MAX - DODGE_COST);
  assert.ok(Math.abs(d.vy - DODGE_SPEED) < 1e-6 && Math.abs(d.vx) < 1e-6);
  // re-press during dash / cooldown does nothing
  for (let i = 0; i < 12; i++) stepCharacter(d, f(2 + i, 0, 0, BTN.DODGE), TICK_DT, col, false);
  assert.equal(d.stamina >= STAMINA_MAX - DODGE_COST - 1e-9, true);
  assert.ok(d.dodgeCd > 0 || d.dodgeT === 0);
  // regen after the delay
  const st = d.stamina;
  for (let i = 0; i < 60; i++) stepCharacter(d, f(100 + i, 0, 0), TICK_DT, col, false);
  assert.ok(d.stamina > st);
});

test('downed crawls slowly and cannot dodge; knockback decays', () => {
  const s = freeSpot();
  const m = mk(s.x, s.y);
  for (let i = 0; i < 10; i++) stepCharacter(m, f(i, 1, 0, BTN.DODGE | BTN.SPRINT), TICK_DT, col, true);
  assert.equal(m.dodgeT, 0);
  assert.equal(m.stamina, STAMINA_MAX);
  assert.ok(Math.abs(Math.hypot(m.vx, m.vy) - DOWNED_SPEED) < 1e-6);

  const k = mk(s.x, s.y);
  k.vx = 240; // impulse from combat
  stepCharacter(k, f(1, 0, 0), TICK_DT, col, false);
  assert.ok(k.vx > 150 && k.vx < 240, `knockback after 1 tick ${k.vx}`);
  for (let i = 0; i < 15; i++) stepCharacter(k, f(2 + i, 0, 0), TICK_DT, col, false);
  assert.equal(k.vx, 0);
});
