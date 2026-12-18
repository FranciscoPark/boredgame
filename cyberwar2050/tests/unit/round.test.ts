// Scoring rules and the round lifecycle (server/sim/round.ts), against a tiny fake host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POINTS, ROUND, RoundSystem, type RoundHost, type RoundPlayer } from '../../server/sim/round.ts';
import { generateCity, PROP_SPECS } from '../../shared/map.ts';
import type { GameEvent } from '../../shared/protocol.ts';

const map = generateCity(7);

function setup(n = 3) {
  const events: GameEvent[] = [];
  const players = new Map<string, RoundPlayer>();
  for (let i = 1; i <= n; i++) players.set(`p${i}`, { id: `p${i}`, name: `P${i}`, color: i - 1, score: 0, life: 'alive', x: 0, y: 0 });
  const host: RoundHost & { time: number; round: number } = { time: 0, round: 1, map, players, emit: (ev) => { events.push(ev); rs.onEvent(ev); } };
  const rs = new RoundSystem(host);
  const fire = (ev: GameEvent) => host.emit(ev);
  const score = (id: string) => players.get(id)!.score;
  return { rs, host, events, players, fire, score };
}
const P = { x: 10, y: 10 };

test('down + kill = 100, repeated kills of the same victim pay less, then nothing', () => {
  const { fire, score } = setup();
  const killOnce = () => {
    fire({ t: 'down', victim: 'p2', by: 'p1', cause: 'blaster', ...P });
    fire({ t: 'kill', victim: 'p2', by: 'p1', cause: 'blaster', ...P });
  };
  killOnce();
  assert.equal(score('p1'), POINTS.down + POINTS.kill);
  killOnce();
  assert.equal(score('p1'), 100 + 50);
  killOnce();
  killOnce();
  killOnce();
  const third = Math.round(POINTS.down * 0.25) + Math.round(POINTS.kill * 0.25);
  assert.equal(score('p1'), 100 + 50 + third, 'fourth and later kills of the same victim pay nothing');
});

test('suicide costs points but never below zero', () => {
  const { fire, score, players } = setup();
  players.get('p1')!.score = 10;
  fire({ t: 'kill', victim: 'p1', by: 'p1', cause: 'grenade', ...P });
  assert.equal(score('p1'), 0);
});

test('revive pays, but not for a friend you hurt yourself, and once per 45 s per target', () => {
  const { fire, score, host } = setup();
  fire({ t: 'revive', target: 'p2', by: 'p1', ...P });
  assert.equal(score('p1'), POINTS.revive);
  host.time = 10;
  fire({ t: 'revive', target: 'p2', by: 'p1', ...P });
  assert.equal(score('p1'), POINTS.revive, 'second revive of the same target within 45 s pays nothing');
  // p3 shoots p2, then revives: farming, no points
  fire({ t: 'hit', target: 'p2', kind: 'player', x: 0, y: 0, dmg: 10, by: 'p3', cause: 'blaster' });
  fire({ t: 'revive', target: 'p2', by: 'p3', ...P });
  assert.equal(score('p3'), 0);
});

test('healing pays 1 point per 2 hp, capped per target per minute, nothing after hurting them', () => {
  const { fire, score, host } = setup();
  for (let i = 0; i < 40; i++) fire({ t: 'heal', by: 'p1', target: 'p2', amount: 10, ...P }); // 400 hp
  assert.equal(score('p1'), POINTS.healCapPer60s);
  host.time = 61;
  fire({ t: 'heal', by: 'p1', target: 'p2', amount: 20, ...P });
  assert.equal(score('p1'), POINTS.healCapPer60s + 10);
  fire({ t: 'hit', target: 'p3', kind: 'player', x: 0, y: 0, dmg: 10, by: 'p1', cause: 'blaster' });
  fire({ t: 'heal', by: 'p1', target: 'p3', amount: 40, ...P });
  assert.equal(score('p1'), POINTS.healCapPer60s + 10, 'shoot-then-heal pays nothing');
});

test('destruction and robots score for the instigator', () => {
  const { fire, score } = setup();
  const barrel = map.props.find((p) => PROP_SPECS[p.kind].explosive)!;
  const lamp = map.props.find((p) => p.kind === 'lamp')!;
  fire({ t: 'propDestroyed', id: barrel.id, by: 'p1', ...P });
  fire({ t: 'propDestroyed', id: lamp.id, by: 'p1', ...P });
  fire({ t: 'vehicleDestroyed', vid: 100001, by: 'p1', ...P });
  fire({ t: 'buildingDestroyed', id: 3, by: 'p1', ...P });
  fire({ t: 'npcKill', id: 100002, kind: 'drone', by: 'p1', ...P });
  fire({ t: 'npcKill', id: 100003, kind: 'civ', by: 'p1', ...P });
  fire({ t: 'propDestroyed', id: lamp.id, by: '', ...P }); // nobody to credit
  assert.equal(score('p1'), POINTS.explosiveProp + POINTS.prop + POINTS.vehicle + POINTS.building + POINTS.drone);
});

test('bounty: goes to the leader once over the minimum, moves on overtake, bonus for taking them down', () => {
  const { fire, events, rs, score } = setup();
  const bounties = () => events.filter((e) => e.t === 'bounty');
  fire({ t: 'buildingDestroyed', id: 1, by: 'p1', ...P }); // 60
  assert.equal(rs.leader, '');
  fire({ t: 'buildingDestroyed', id: 2, by: 'p1', ...P }); // 120
  assert.equal(rs.leader, 'p1');
  // p2 takes the bounty holder down: kill + bounty bonus, and overtakes
  fire({ t: 'down', victim: 'p1', by: 'p2', cause: 'blaster', ...P });
  fire({ t: 'kill', victim: 'p1', by: 'p2', cause: 'blaster', ...P });
  assert.equal(score('p2'), 100 + POINTS.bountyKill);
  assert.equal(rs.leader, 'p2');
  assert.deepEqual(bounties().map((e) => e.t === 'bounty' && e.id), ['p1', 'p2']);
});

test('bounty holder earns points for staying alive', () => {
  const { fire, rs, score } = setup();
  fire({ t: 'buildingDestroyed', id: 1, by: 'p1', ...P });
  fire({ t: 'buildingDestroyed', id: 2, by: 'p1', ...P });
  const before = score('p1');
  for (let i = 0; i < 30 * 21; i++) rs.update(1 / 30);
  assert.equal(score('p1'), before + 2 * POINTS.bountyHold);
});

test('round lifecycle: play -> results with ranking and awards -> one reset request; no scoring during results', () => {
  const { fire, events, rs, score } = setup();
  fire({ t: 'buildingDestroyed', id: 1, by: 'p2', ...P });
  fire({ t: 'revive', target: 'p1', by: 'p3', ...P });
  rs.setLeft(1);
  let resets = 0;
  for (let i = 0; i < 31; i++) if (rs.update(1 / 30)) resets++;
  assert.equal(rs.phase, 'results');
  const end = events.find((e) => e.t === 'roundEnd');
  assert.ok(end && end.t === 'roundEnd');
  assert.deepEqual(end.results.map((r) => r.id), ['p3', 'p2', 'p1']);
  assert.ok(end.awards.some((a) => a.key === 'winner' && a.id === 'p3'));
  assert.ok(end.awards.some((a) => a.key === 'wrecker' && a.id === 'p2'));
  assert.ok(end.awards.some((a) => a.key === 'angel' && a.id === 'p3'));
  fire({ t: 'buildingDestroyed', id: 3, by: 'p1', ...P });
  assert.equal(score('p1'), 0, 'no points in the results phase');
  for (let i = 0; i < 30 * (ROUND.results + 1); i++) if (rs.update(1 / 30)) resets++;
  assert.equal(resets, 1, 'exactly one automatic reset request');
  rs.restart(2);
  assert.equal(rs.phase, 'play');
  assert.equal(rs.left, ROUND.seconds);
  assert.equal(score('p2'), 0);
  assert.ok(events.some((e) => e.t === 'roundStart' && e.no === 2));
});
