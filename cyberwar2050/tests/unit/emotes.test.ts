// Emotes: start, cancel on attack / damage, taunt mark next to a fresh kill only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TICK_DT } from '../../shared/constants.ts';
import { BTN } from '../../shared/types.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { updateEmotes, EMOTE } from '../../server/sim/emotes.ts';
import { damagePlayer } from '../../server/sim/combat.ts';

/** World.step calls updateEmotes after pickups; TestWorld does not, so do it here. EMOTE is an edge bit. */
function step(w: TestWorld, n = 1) {
  for (let i = 0; i < n; i++) {
    w.step();
    updateEmotes(w, TICK_DT);
    for (const p of w.players.values()) p.input.b &= ~BTN.EMOTE;
  }
}
const ticks = (s: number) => Math.round(s / TICK_DT);
const emote = (w: TestWorld, id: string, kind: number, b = 0) => w.input(id, { b: BTN.EMOTE | b, emote: kind });

test('an emote starts, allows walking and ends by itself after its duration', () => {
  const w = new TestWorld();
  const o = w.openSpot(200, 40);
  const a = w.addPlayer('a', o.x, o.y);
  emote(w, 'a', 2);
  step(w);
  assert.deepEqual(w.ofType('emote').map((e) => [e.id, e.kind]), [['a', 'dance']]);
  assert.equal(a.scratch.emote_kind, 2);
  w.hold('a', { mx: 1 }, ticks(0.5));
  step(w, ticks(0.5));
  assert.equal(w.ofType('emoteEnd').length, 0, 'walking does not cancel');
  step(w, ticks(EMOTE.duration));
  assert.equal(w.ofType('emoteEnd').length, 1);
  assert.equal(a.scratch.emote_kind, 0);
});

test('attacking or taking damage cancels the emote; dead players cannot emote', () => {
  const w = new TestWorld();
  const o = w.openSpot(200, 40);
  const a = w.addPlayer('a', o.x, o.y);
  w.addPlayer('b', o.x + 60, o.y);
  emote(w, 'a', 1);
  step(w);
  w.input('a', { b: BTN.FIRE });
  step(w);
  assert.equal(w.ofType('emoteEnd').length, 1, 'fire cancels');

  emote(w, 'a', 4);
  step(w, 2);
  damagePlayer(w, a, 5, { by: 'b', cause: 'debug', x: a.x, y: a.y });
  step(w);
  assert.equal(w.ofType('emoteEnd').length, 2, 'damage cancels');

  damagePlayer(w, a, 500, { by: 'b', cause: 'debug', x: a.x, y: a.y });
  damagePlayer(w, a, 500, { by: 'b', cause: 'debug', x: a.x, y: a.y });
  assert.equal(a.life, 'dead');
  emote(w, 'a', 1);
  step(w);
  assert.equal(w.ofType('emote').length, 2, 'no emote while dead');
});

test('taunting next to a fresh kill marks it once; far away or for someone else\'s kill does not', () => {
  const w = new TestWorld();
  const o = w.openSpot(400, 40);
  const a = w.addPlayer('a', o.x, o.y);
  const b = w.addPlayer('b', o.x + 30, o.y);
  const c = w.addPlayer('c', o.x - 150, o.y);
  damagePlayer(w, b, 500, { by: 'a', cause: 'debug', x: a.x, y: a.y });
  damagePlayer(w, b, 500, { by: 'a', cause: 'debug', x: a.x, y: a.y });
  assert.equal(b.life, 'dead');
  step(w);
  // c is far away and did not kill b
  emote(w, 'c', 3);
  step(w);
  assert.equal(w.ofType('tauntMark').length, 0);
  // a taunts from far away: no mark
  a.x = o.x + 150;
  emote(w, 'a', 3);
  step(w, ticks(EMOTE.duration + 0.1));
  assert.equal(w.ofType('tauntMark').length, 0);
  // a walks back next to the body
  a.x = o.x + 20;
  emote(w, 'a', 3);
  step(w);
  const m = w.ofType('tauntMark');
  assert.equal(m.length, 1);
  assert.equal(m[0].id, 'a');
  assert.equal(m[0].victim, 'b');
  emote(w, 'a', 3);
  step(w);
  assert.equal(w.ofType('tauntMark').length, 1, 'once per victim');
  assert.equal(a.scratch.taunts, 3);
  assert.equal(c.scratch.taunts, 1);
});

test('the taunt window expires', () => {
  const w = new TestWorld();
  const o = w.openSpot(200, 40);
  const a = w.addPlayer('a', o.x, o.y);
  const b = w.addPlayer('b', o.x + 20, o.y);
  damagePlayer(w, b, 500, { by: 'a', cause: 'debug', x: a.x, y: a.y });
  damagePlayer(w, b, 500, { by: 'a', cause: 'debug', x: a.x, y: a.y });
  step(w, ticks(EMOTE.tauntWindow + 0.5));
  emote(w, 'a', 3);
  step(w);
  assert.equal(w.ofType('tauntMark').length, 0);
});
