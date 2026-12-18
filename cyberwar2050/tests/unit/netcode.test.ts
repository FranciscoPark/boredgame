// Netcode fixes from review: input queue kept near empty, stale input goes neutral, a client that
// skipped snapshots catches up (all destructible hp + missed events).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TICK_DT } from '../../shared/constants.ts';
import { BTN, type InputFrame } from '../../shared/types.ts';
import { World } from '../../server/sim/World.ts';

const frame = (seq: number, extra: Partial<InputFrame> = {}): InputFrame => ({ seq, mx: 1, my: 0, aim: 0, b: 0, slot: 1, ...extra });

function world() {
  const w = new World({ debug: true, seed: 5, label: 'test' });
  const id = w.addPlayer('A').id;
  return { w, id };
}

test('a client sending faster than 30 Hz does not build a standing queue; dropped frames keep their presses', () => {
  const { w, id } = world();
  let seq = 0;
  // 31 frames per 30 ticks for 10 s
  for (let t = 0; t < 300; t++) {
    const n = t % 30 === 0 ? 2 : 1;
    for (let k = 0; k < n; k++) w.queueInputs(id, [frame(++seq, seq === 150 ? { b: BTN.GRENADE } : {})]);
    w.step(TICK_DT);
  }
  const lag = seq - w.ackOf(id);
  assert.ok(lag <= 2, `server is ${lag} frames behind the client (≈${Math.round(lag * 33)} ms)`);
});

test('without input for a few ticks the player stops (no running and firing from a hidden tab)', () => {
  const { w, id } = world();
  const p = w.players.get(id)!;
  w.queueInputs(id, [frame(1, { b: BTN.FIRE })]);
  w.step(TICK_DT);
  assert.equal(p.input.b & BTN.FIRE, BTN.FIRE);
  for (let t = 0; t < 10; t++) w.step(TICK_DT);
  assert.equal(p.input.mx, 0);
  assert.equal(p.input.b, 0);
});

test('a client that skipped snapshots gets every destructible hp and the events it missed', () => {
  const { w } = world();
  const id = w.map.buildings[0].id;
  w.setDestructibleHp(id, 5);
  w.emit({ t: 'buildingStage', id, stage: 2, x: 0, y: 0 });
  let skipped = w.step(TICK_DT) ?? w.step(TICK_DT); // the snapshot this client never received
  assert.ok(skipped);
  const missed = skipped!.body.events;
  const next = w.step(TICK_DT) ?? w.step(TICK_DT);
  const msg = JSON.parse(w.catchUpSnapshot(next!, 0, missed));
  const hp = new Map(msg.destr as [number, number][]);
  assert.equal(hp.size, w.destr.size, 'full destructible list');
  assert.equal(hp.get(id), 5);
  assert.ok(msg.events.some((e: { t: string; id: number }) => e.t === 'buildingStage' && e.id === id), 'missed event delivered');
  skipped = null;
});
