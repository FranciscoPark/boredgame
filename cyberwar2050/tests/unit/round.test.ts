// Scoring rules and round lifecycle (server/sim/round.ts) against a tiny fake host.
// One-line rule: take others down and grab what they drop, chain kills for more, the last minute doubles it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POINTS, ROUND, RoundSystem, streakMult, type RoundHost, type RoundPlayer } from '../../server/sim/round.ts';
import { generateCity, PROP_SPECS } from '../../shared/map.ts';
import type { GameEvent } from '../../shared/protocol.ts';

const map = generateCity(7);
const P = { x: 10, y: 10 };

function setup(n = 3) {
  const events: GameEvent[] = [];
  const coins: { x: number; y: number; value: number }[] = [];
  const players = new Map<string, RoundPlayer>();
  for (let i = 1; i <= n; i++) players.set(`p${i}`, { id: `p${i}`, name: `P${i}`, color: i - 1, score: 0, life: 'alive', x: 0, y: 0, streak: 0 });
  const host: RoundHost & { time: number; round: number } = {
    time: 0,
    round: 1,
    map,
    players,
    emit: (ev) => {
      events.push(ev);
      rs.onEvent(ev);
    },
    dropCoins: (x, y, value) => coins.push({ x, y, value }),
  };
  const rs = new RoundSystem(host);
  const fire = (ev: GameEvent) => host.emit(ev);
  const score = (id: string) => players.get(id)!.score;
  const kill = (by: string, victim: string, finisher = false) => {
    fire({ t: 'down', victim, by, cause: 'blaster', ...P });
    fire({ t: 'kill', victim, by, cause: 'blaster', ...P, ...(finisher ? { finisher: true } : {}) });
  };
  return { rs, host, events, players, fire, score, kill, coins };
}

test('down + kill = 100, a finisher adds 30; repeated kills of the same victim pay less, then nothing', () => {
  const { score, kill, players } = setup();
  kill('p1', 'p2');
  assert.equal(score('p1'), 100);
  players.get('p1')!.streak = 0; // isolate the repeat rule from the streak multiplier
  kill('p1', 'p2', true);
  assert.equal(score('p1'), 100 + 50 + 15); // 2nd kill of the same victim: 50%, finisher 50%
  players.get('p1')!.streak = 0;
  kill('p1', 'p2');
  players.get('p1')!.streak = 0;
  const before = score('p1');
  kill('p1', 'p2');
  assert.equal(score('p1'), before, '4th kill of the same victim pays nothing');
});

test('kill streak multiplies kill points (x2 from 2 kills, x3 from 4) and resets on death', () => {
  const { score, kill, players, events } = setup(6);
  kill('p1', 'p2');
  assert.equal(score('p1'), 100);
  kill('p1', 'p3'); // streak 2 -> x2 on the kill part (down is paid before the kill)
  assert.equal(score('p1'), 100 + 30 + 70 * 2);
  assert.equal(players.get('p1')!.streak, 2);
  assert.equal(streakMult(4), 3);
  assert.ok(events.some((e) => e.t === 'streak' && e.id === 'p1' && e.mult === 2));
  kill('p4', 'p1');
  assert.equal(players.get('p1')!.streak, 0);
});

test('death drops 30% of the score as coins; picking them up pays the picker', () => {
  const { score, kill, coins, fire, players } = setup();
  kill('p1', 'p2'); // p1: 100
  kill('p3', 'p1'); // p1 dies: drops 30
  assert.equal(coins.length, 1);
  assert.equal(coins[0].value, 30);
  assert.equal(score('p1'), 70);
  players.get('p3')!.score = 0;
  fire({ t: 'pickup', id: 1, kind: 'coin', by: 'p3', x: 0, y: 0, value: 30 });
  assert.equal(score('p3'), 30);
});

test('heal and revive give no points any more; suicide costs points', () => {
  const { fire, score, players } = setup();
  fire({ t: 'revive', target: 'p2', by: 'p1', ...P });
  fire({ t: 'heal', by: 'p1', target: 'p2', amount: 50, ...P });
  assert.equal(score('p1'), 0);
  players.get('p3')!.score = 10;
  fire({ t: 'kill', victim: 'p3', by: 'p3', cause: 'grenade', ...P });
  assert.equal(score('p3'), 0);
});

test('destruction and robots give small points to the instigator', () => {
  const { fire, score } = setup();
  const barrel = map.props.find((p) => PROP_SPECS[p.kind].explosive)!;
  const lamp = map.props.find((p) => p.kind === 'lamp')!;
  fire({ t: 'propDestroyed', id: barrel.id, by: 'p1', ...P });
  fire({ t: 'propDestroyed', id: lamp.id, by: 'p1', ...P });
  fire({ t: 'vehicleDestroyed', vid: 100001, by: 'p1', ...P });
  fire({ t: 'buildingDestroyed', id: 3, by: 'p1', ...P });
  fire({ t: 'npcKill', id: 100002, kind: 'drone', by: 'p1', ...P });
  fire({ t: 'npcKill', id: 100003, kind: 'enforcer', by: 'p1', ...P });
  fire({ t: 'npcKill', id: 100004, kind: 'civ', by: 'p1', ...P });
  assert.equal(score('p1'), POINTS.explosiveProp + POINTS.prop + POINTS.vehicle + POINTS.building + POINTS.drone + POINTS.enforcer);
});

test('last minute: points are doubled (coins are not) and it is announced once', () => {
  const { rs, kill, score, events, fire } = setup();
  rs.setLeft(59);
  rs.update(0.01);
  rs.update(0.01);
  assert.equal(events.filter((e) => e.t === 'lastMinute').length, 1);
  kill('p1', 'p2');
  assert.equal(score('p1'), 200);
  fire({ t: 'pickup', id: 1, kind: 'coin', by: 'p3', x: 0, y: 0, value: 30 });
  assert.equal(score('p3'), 30);
});

test('bounty: goes to the leader over 100, moves to whoever takes them down, +150 bonus', () => {
  const { rs, kill, score } = setup();
  kill('p1', 'p3');
  assert.equal(rs.leader, 'p1');
  kill('p2', 'p1');
  assert.equal(score('p2'), 100 + POINTS.bountyKill);
  assert.equal(rs.leader, 'p2');
});

test('bounty holder earns points for staying alive', () => {
  const { rs, kill, score } = setup();
  kill('p1', 'p2');
  const before = score('p1');
  for (let i = 0; i < 30 * 21; i++) rs.update(1 / 30);
  assert.equal(score('p1'), before + 2 * POINTS.bountyHold);
});

test('round lifecycle: play -> results with ranking and awards -> one reset request; no scoring in results', () => {
  const { rs, kill, fire, events, score } = setup();
  kill('p2', 'p1');
  fire({ t: 'buildingDestroyed', id: 1, by: 'p3', ...P });
  rs.setLeft(1);
  let resets = 0;
  for (let i = 0; i < 31; i++) if (rs.update(1 / 30)) resets++;
  assert.equal(rs.phase, 'results');
  const end = events.find((e) => e.t === 'roundEnd');
  assert.ok(end && end.t === 'roundEnd');
  assert.equal(end.results[0].id, 'p2');
  assert.ok(end.awards.some((a) => a.key === 'winner' && a.id === 'p2'));
  assert.ok(end.awards.some((a) => a.key === 'wrecker' && a.id === 'p3'));
  assert.ok(!end.awards.some((a) => a.key === 'angel'));
  const s1 = score('p1');
  fire({ t: 'buildingDestroyed', id: 3, by: 'p1', ...P });
  assert.equal(score('p1'), s1, 'no points in the results phase');
  for (let i = 0; i < 30 * (ROUND.results + 1); i++) if (rs.update(1 / 30)) resets++;
  assert.equal(resets, 1);
  rs.restart(2);
  assert.equal(rs.phase, 'play');
  assert.equal(score('p2'), 0);
});

test('opening the supply capsule is worth points', async () => {
  const { CAPSULE } = await import('../../shared/constants.ts');
  const { fire, score } = setup();
  fire({ t: 'pickup', id: 1, kind: 'capsule', by: 'p2', x: 0, y: 0 });
  assert.equal(score('p2'), CAPSULE.points);
});

test('funny awards: flyer, selfKill, coinLoser, taunter, survivor', () => {
  const { rs, fire, kill, players } = setup(4);
  const aw = (key: string) => rs.results().awards.find((a) => a.key === key);
  // nothing happened yet: no fun awards (survivor needs a kill)
  for (const k of ['flyer', 'selfKill', 'coinLoser', 'taunter', 'survivor']) assert.equal(aw(k), undefined, k);

  // flyer: longest player flight, in metres (16 units = 1 m); vehicle flights do not count
  fire({ t: 'thrown', target: 'p2', kind: 'player', by: 'p1', dist: 160, ...P });
  fire({ t: 'thrown', target: 'p3', kind: 'player', by: 'p1', dist: 320, ...P });
  fire({ t: 'thrown', target: 'p2', kind: 'player', by: 'p1', dist: 96, ...P });
  fire({ t: 'thrown', target: 7, kind: 'vehicle', by: 'p4', dist: 2000, ...P });
  assert.deepEqual([aw('flyer')?.id, aw('flyer')?.value], ['p3', 20]);

  // selfKill: by === victim
  fire({ t: 'kill', victim: 'p4', by: 'p4', cause: 'grenade', ...P });
  fire({ t: 'kill', victim: 'p4', by: 'p4', cause: 'explosion', ...P });
  fire({ t: 'kill', victim: 'p3', by: 'p3', cause: 'rocket', ...P });
  assert.deepEqual([aw('selfKill')?.id, aw('selfKill')?.value], ['p4', 2]);

  // coinLoser: sum of coins dropped on death
  players.get('p2')!.score = 200;
  kill('p1', 'p2'); // p2 drops 60
  players.get('p2')!.score = 100;
  kill('p3', 'p2'); // p2 drops 30
  assert.deepEqual([aw('coinLoser')?.id, aw('coinLoser')?.value], ['p2', 90]);

  // taunter: most 'taunt' emotes (other emotes do not count)
  fire({ t: 'emote', id: 'p1', kind: 'taunt', ...P });
  fire({ t: 'emote', id: 'p3', kind: 'dance', ...P });
  fire({ t: 'emote', id: 'p3', kind: 'dance', ...P });
  assert.deepEqual([aw('taunter')?.id, aw('taunter')?.value], ['p1', 1]);

  // survivor: among players with a kill, fewest deaths (p1: 1 kill 0 deaths; p3: 1 kill 1 death); value = deaths
  assert.deepEqual([aw('survivor')?.id, aw('survivor')?.value], ['p1', 0]);
  kill('p2', 'p1');
  kill('p2', 'p4');
  // now p1 1/1, p3 1/1, p2 2 kills / 2 deaths -> p1 and p3 tie on deaths; first found with more kills wins ties
  const s = aw('survivor')!;
  assert.equal(s.value, 1);
  assert.ok(s.id === 'p1' || s.id === 'p3');
});
