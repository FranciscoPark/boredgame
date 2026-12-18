// Crown (= bounty holder) and lead-change announcements with a quiet window against ping-pong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUND, RoundSystem, type RoundHost, type RoundPlayer } from '../../server/sim/round.ts';
import { generateCity } from '../../shared/map.ts';
import type { GameEvent } from '../../shared/protocol.ts';

const map = generateCity(7);

function setup() {
  const events: GameEvent[] = [];
  const players = new Map<string, RoundPlayer>();
  for (let i = 1; i <= 3; i++) players.set(`p${i}`, { id: `p${i}`, name: `P${i}`, color: i - 1, score: 0, life: 'alive', x: 0, y: 0, streak: 0 });
  const host: RoundHost & { time: number; round: number } = {
    time: 0, round: 1, map, players,
    emit: (ev) => { events.push(ev); rs.onEvent(ev); },
  };
  const rs = new RoundSystem(host);
  // +30 per building
  const pts = (id: string, n: number) => { for (let i = 0; i < n; i++) host.emit({ t: 'buildingDestroyed', id: 1, x: 0, y: 0, by: id }); };
  const tick = (s: number) => { for (let t = 0; t < s; t += 0.1) { host.time += 0.1; rs.update(0.1); } };
  const leads = () => events.filter((e) => e.t === 'leadChange') as Extract<GameEvent, { t: 'leadChange' }>[];
  return { rs, host, events, pts, tick, leads };
}

test('first crowning is silent (bounty toast), a takeover is announced to everyone', () => {
  const { rs, pts, tick, leads } = setup();
  pts('p1', 4); // 120 >= bountyMin
  assert.equal(rs.leader, 'p1');
  tick(1);
  assert.equal(leads().length, 0, 'no lead-change banner for the first crown');
  pts('p2', 5); // 150 > 120
  assert.equal(rs.leader, 'p2');
  assert.equal(leads().length, 1);
  assert.deepEqual({ id: leads()[0].id, prev: leads()[0].prev }, { id: 'p2', prev: 'p1' });
});

test('hysteresis: trading the lead within the quiet window does not spam; the final state is announced after it', () => {
  const { rs, pts, tick, leads } = setup();
  pts('p1', 4);
  pts('p2', 5); // p2 leads: announced
  assert.equal(leads().length, 1);
  tick(1);
  pts('p1', 2); // p1 180 > p2 150: back to p1 within 1 s
  assert.equal(rs.leader, 'p1');
  assert.equal(leads().length, 1, 'no second banner inside the quiet window');
  pts('p2', 2); // p2 210: p2 again (same as the announced holder) -> nothing to say
  tick(ROUND.leadQuiet + 1);
  assert.equal(leads().length, 1, 'A->B->A inside the window says nothing');
  pts('p1', 2); // p1 240 > 210, quiet window over -> announced at once
  assert.equal(leads().length, 2);
  assert.equal(leads()[1].id, 'p1');
});

test('a takeover inside the window is announced when the window ends if it still holds', () => {
  const { rs, pts, tick, leads } = setup();
  pts('p1', 4);
  pts('p2', 5);
  tick(2);
  pts('p3', 6); // 180: p3 takes over 2 s after the last banner
  assert.equal(rs.leader, 'p3');
  assert.equal(leads().length, 1);
  tick(ROUND.leadQuiet);
  assert.equal(leads().length, 2);
  assert.deepEqual({ id: leads()[1].id, prev: leads()[1].prev }, { id: 'p3', prev: 'p2' });
});

test('killing the crowned player pays the bounty and the crown moves on; a new round clears it', () => {
  const { rs, host, pts, events } = setup();
  pts('p1', 4);
  host.emit({ t: 'kill', victim: 'p1', by: 'p2', cause: 'blaster', x: 0, y: 0 });
  assert.ok(events.some((e) => e.t === 'score' && e.reason === 'bountyKill' && e.id === 'p2'));
  rs.restart(2);
  assert.equal(rs.leader, '');
});
