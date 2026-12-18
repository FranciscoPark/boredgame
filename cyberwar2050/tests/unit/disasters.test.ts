// City disaster events: schedule, lifecycle, strike, rampage, reset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DISASTERS, ROUND_DISASTERS } from '../../shared/constants.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { disasterInfo, disasterQueue, resetDisasters, triggerDisaster, updateDisasters } from '../../server/sim/disasters.ts';
import { spawnNpc } from '../../server/sim/npc.ts';

const ROUND_S = 300;

test('schedule: 1-2 events per round, after the earliest time and fully ended before the last minute', () => {
  for (let seed = 1; seed < 40; seed++) {
    const w = new TestWorld({ seed });
    resetDisasters(w, ROUND_S);
    const q = disasterQueue(w);
    assert.ok(q.length >= ROUND_DISASTERS.min && q.length <= ROUND_DISASTERS.max);
    for (const e of q) {
      assert.ok(e.at >= ROUND_DISASTERS.earliest);
      assert.ok(e.at + DISASTERS[e.kind].warn + DISASTERS[e.kind].duration <= ROUND_S - ROUND_DISASTERS.lastMinute, `${e.kind} at ${e.at}`);
    }
  }
});

test('lifecycle: warn -> start -> end events at the configured times; nothing while not playing', () => {
  const w = new TestWorld();
  resetDisasters(w, ROUND_S);
  const first = disasterQueue(w)[0];
  updateDisasters(w, 0.1, first.at + 1, false, '');
  assert.equal(disasterInfo(w), null, 'no event outside the play phase');
  updateDisasters(w, 0.1, first.at + 1, true, '');
  assert.equal(disasterInfo(w)?.phase, 'warn');
  const step = (s: number) => { for (let t = 0; t < s; t += 0.1) updateDisasters(w, 0.1, first.at + 2, true, ''); };
  step(DISASTERS[first.kind].warn + 0.1);
  assert.equal(disasterInfo(w)?.phase, 'active');
  step(DISASTERS[first.kind].duration + 0.1);
  assert.equal(disasterInfo(w), null);
  const phases = w.ofType('disaster').map((e) => e.phase);
  assert.deepEqual(phases, ['warn', 'start', 'end']);
});

test('orbital strike: zone on the leader, kills whoever stays inside, spares those outside, levels buildings', () => {
  const w = new TestWorld();
  resetDisasters(w, ROUND_S);
  const o = w.openSpot(300, 40);
  const lead = w.addPlayer('lead', o.x, o.y);
  const far = w.addPlayer('far', o.x + 400, o.y);
  lead.protectT = 0; far.protectT = 0;
  triggerDisaster(w, 'strike', 'lead');
  const d = disasterInfo(w)!;
  assert.equal(d.kind, 'strike');
  assert.ok(Math.hypot(d.x - lead.x, d.y - lead.y) < 1, 'centred on the leader');
  const inZone = w.map.buildings.filter((b) => {
    const cx = Math.max(b.x, Math.min(d.x, b.x + b.w));
    const cy = Math.max(b.y, Math.min(d.y, b.y + b.h));
    return Math.hypot(cx - d.x, cy - d.y) <= d.r;
  });
  for (let t = 0; t < DISASTERS.strike.warn + DISASTERS.strike.duration + 0.3; t += 0.1) {
    lead.x = d.x; lead.y = d.y; // stays inside
    updateDisasters(w, 0.1, 100, true, 'lead');
  }
  assert.equal(lead.life, 'dead');
  assert.equal(far.life, 'alive');
  for (const b of inZone) assert.ok((w.destr.get(b.id) ?? 0) <= 0, `building ${b.id} still standing`);
});

test('robot rampage: hostile robots hunt the leader from anywhere, then stop; reset clears an active event', () => {
  const w = new TestWorld();
  resetDisasters(w, ROUND_S);
  const o = w.openSpot(300, 40);
  const lead = w.addPlayer('lead', o.x, o.y);
  lead.scratch.respawnAt = -100;
  const n = spawnNpc(w, 'enforcer', Math.min(w.map.width - 50, o.x + 600), o.y);
  triggerDisaster(w, 'rampage', 'lead');
  for (let t = 0; t < DISASTERS.rampage.warn + 1; t += 0.1) updateDisasters(w, 0.1, 100, true, 'lead');
  w.run(0.5);
  assert.equal(n.target, 'lead', 'the far robot hunts the leader');
  triggerDisaster(w, 'blackout', 'lead'); // ignored while another event runs
  assert.equal(disasterInfo(w)?.kind, 'rampage');
  resetDisasters(w, ROUND_S);
  assert.equal(disasterInfo(w), null);
});
