// Rampage (server/sim/rampage.ts) through the real World: start on the 3rd kill in a row, extension
// capped, end on timeout or death, the end bonus, speed and damage multipliers, reset on a new round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POWERUP, RAMPAGE, WALK_SPEED } from '../../shared/constants.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import { World } from '../../server/sim/World.ts';
import { dmgMul } from '../../server/sim/pickups.ts';
import { speedMulOf } from '../../shared/movement.ts';

function setup(n = 5) {
  const w = new World({ debug: true, seed: 5, label: 'test' });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(w.addPlayer(`P${i}`).id);
  const log: GameEvent[] = [];
  const emit = w.emit.bind(w);
  w.emit = (ev: GameEvent) => {
    log.push(ev);
    emit(ev);
  };
  const P = (id: string) => w.players.get(id)!;
  const kill = (by: string, victim: string) => w.emit({ t: 'kill', victim, by, cause: 'blaster', x: P(victim).x, y: P(victim).y } as GameEvent);
  const evs = (t: string) => log.filter((e) => e.t === t) as Extract<GameEvent, { t: 'rampage' }>[];
  return { w, ids, P, kill, evs, log };
}

test('rampage starts on the 3rd kill in a row, not before', () => {
  const { ids, P, kill, evs } = setup();
  const [a, b, c, d] = ids;
  kill(a, b);
  kill(a, c);
  assert.equal(P(a).rampage ?? 0, 0, 'two kills are only the x2 streak');
  kill(a, d);
  assert.equal(P(a).streak, 3);
  assert.equal(P(a).rampage, RAMPAGE.time);
  const start = evs('rampage').find((e) => e.phase === 'start');
  assert.ok(start && start.id === a);
});

test('each further kill extends, capped at maxTime', () => {
  const { ids, P, kill } = setup();
  const [a, b, c, d, e] = ids;
  kill(a, b); kill(a, c); kill(a, d);
  kill(a, e);
  assert.equal(P(a).rampage, Math.min(RAMPAGE.maxTime, RAMPAGE.time + RAMPAGE.extend));
  for (let i = 0; i < 4; i++) kill(a, [b, c, d, e][i]);
  assert.equal(P(a).rampage, RAMPAGE.maxTime);
});

test('ends on timeout (streak multiplier is untouched)', () => {
  const { w, ids, P, kill, evs } = setup();
  const [a, b, c, d] = ids;
  kill(a, b); kill(a, c); kill(a, d);
  w.debugOp(a, { type: 'debug', op: 'clearNpcs' } as never); // no robot may kill anyone during the wait
  for (let t = 0; t < RAMPAGE.time + 0.5; t += 1 / 30) {
    for (const p of w.players.values()) p.protectT = 5;
    w.step(1 / 30);
  }
  assert.equal(P(a).rampage, 0);
  assert.ok(evs('rampage').some((e) => e.phase === 'end' && e.id === a && !e.by));
  assert.equal(P(a).streak, 3, 'the kill streak (score multiplier) keeps going until death');
});

test('killing a rampaging player ends it and pays the end bonus to the killer', () => {
  const { ids, P, kill, evs, log } = setup();
  const [a, b, c, d, e] = ids;
  kill(a, b); kill(a, c); kill(a, d);
  const before = P(e).score;
  kill(e, a);
  assert.equal(P(a).rampage, 0);
  const end = evs('rampage').find((x) => x.phase === 'end');
  assert.ok(end && end.id === a && end.by === e);
  const bonus = log.find((x) => x.t === 'score' && x.id === e && x.reason === 'rampageEnd') as Extract<GameEvent, { t: 'score' }> | undefined;
  assert.ok(bonus, 'rampageEnd score event');
  assert.equal(bonus!.pts, RAMPAGE.endBonus);
  assert.ok(P(e).score - before >= RAMPAGE.endBonus);
});

test('dying without a killer ends it with no bonus', () => {
  const { ids, P, kill, evs } = setup();
  const [a, b, c, d] = ids;
  kill(a, b); kill(a, c); kill(a, d);
  kill(a, a); // self-kill
  assert.equal(P(a).rampage, 0);
  assert.ok(evs('rampage').some((x) => x.phase === 'end' && !x.by));
});

test('server applies the speed and damage multipliers while rampaging', () => {
  const { w, ids, P, kill } = setup();
  const [a, b, c, d] = ids;
  const base = dmgMul(P(a));
  kill(a, b); kill(a, c); kill(a, d);
  assert.ok(Math.abs(dmgMul(P(a)) - base * RAMPAGE.damage) < 1e-9);
  assert.equal((P(a) as { speedMul?: number }).speedMul, RAMPAGE.speed);
  assert.equal(speedMulOf(1, 5), (1 + POWERUP.speedPerStack) * RAMPAGE.speed, 'client prediction uses the same formula');
  // walk east for 1 s through the server tick
  const p = P(a);
  p.protectT = 0;
  p.vehicle = 0;
  // start on an open stretch (random spawns can face a wall)
  const open = w.map.spawns.find((s0) => !w.collider.moveCircle(s0.x, s0.y, 6, 220, 0).hit);
  assert.ok(open, 'an open spawn');
  p.x = open.x;
  p.y = open.y;
  const x0 = p.x;
  for (let i = 0; i < 30; i++) {
    w.queueInputs(a, [{ seq: i + 1, mx: 1, my: 0, aim: 0, b: 0, slot: 1 }]);
    w.step(1 / 30);
  }
  const v = Math.hypot(p.vx, p.vy);
  assert.ok(Math.abs(v - WALK_SPEED * RAMPAGE.speed) < 1, `speed ${v.toFixed(1)} (blocked? moved ${(p.x - x0).toFixed(1)})`);
});

test('a new round clears every rampage', () => {
  const { w, ids, P, kill } = setup();
  const [a, b, c, d] = ids;
  kill(a, b); kill(a, c); kill(a, d);
  assert.ok((P(a).rampage ?? 0) > 0);
  w.reset('');
  assert.equal(P(a).rampage, 0);
  assert.equal((P(a) as { speedMul?: number }).speedMul, 1);
});
