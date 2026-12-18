// Best of three: round scores add up, a ceremony after round 3 names the winner and the last place,
// who wears the chicken costume for round 1 of the next match. Mid-match joiners start at 0 and are
// not eligible for the forfeit; the host's new-match command clears everything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MATCH } from '../../shared/constants.ts';
import { RoundSystem, type RoundHost, type RoundPlayer } from '../../server/sim/round.ts';
import { generateCity } from '../../shared/map.ts';
import type { GameEvent } from '../../shared/protocol.ts';

const map = generateCity(7);

function setup(ids: string[]) {
  const events: GameEvent[] = [];
  const players = new Map<string, RoundPlayer>();
  const host: RoundHost & { time: number; round: number } = {
    time: 0,
    round: 1,
    map,
    players,
    emit: (ev) => {
      events.push(ev);
      rs.onEvent(ev);
    },
  };
  const rs = new RoundSystem(host);
  const join = (id: string) => {
    players.set(id, { id, name: id.toUpperCase(), color: players.size, score: 0, life: 'alive', x: 0, y: 0, streak: 0 });
    rs.addPlayer(id);
  };
  ids.forEach(join);
  /** Play a round where each player ends with the given score, then let the World reset. */
  const playRound = (scores: Record<string, number>) => {
    for (const [id, s] of Object.entries(scores)) players.get(id)!.score = s;
    rs.setLeft(0);
    rs.update(0.01); // -> results
    assert.equal(rs.phase, 'results');
    let reset = false;
    for (let i = 0; i < 30 * (MATCH.ceremony + 2) && !reset; i++) reset = rs.update(1 / 30);
    assert.ok(reset, 'asks for the automatic reset');
    host.round++;
    rs.restart(host.round); // what World.reset does
  };
  const of = <T extends GameEvent['t']>(t: T) => events.filter((e) => e.t === t) as Extract<GameEvent, { t: T }>[];
  return { rs, players, events, join, playRound, of };
}

test('three rounds add up; the ceremony names the winner and the last place; then a new match', () => {
  const { rs, players, playRound, of } = setup(['a', 'b', 'c']);
  assert.equal(rs.matchRound, 1);
  assert.equal(rs.info(1).match?.of, 3);
  playRound({ a: 100, b: 50, c: 10 });
  assert.equal(rs.matchRound, 2);
  assert.equal(rs.total('a'), 100);
  assert.equal(of('roundEnd')[0].match?.totals.find((t) => t.id === 'b')?.total, 50);
  assert.equal(players.get('a')!.score, 0, 'round score resets, the total stays');
  playRound({ a: 0, b: 120, c: 20 });
  assert.equal(rs.matchRound, 3);
  assert.equal(of('matchEnd').length, 0);
  playRound({ a: 30, b: 0, c: 5 });
  const [me] = of('matchEnd');
  assert.ok(me, 'match end after round 3');
  assert.deepEqual(me.standings.map((s) => [s.id, s.total]), [['b', 170], ['a', 130], ['c', 35]]);
  assert.equal(me.winner, 'b');
  assert.equal(me.last, 'c');
  assert.deepEqual(me.rounds.map((r) => r.id), ['a', 'b', 'a']);
  // next match: totals cleared, round 1/3, champion on the billboard, chicken for c
  assert.equal(rs.matchRound, 1);
  assert.equal(rs.total('b'), 0);
  assert.equal(rs.info(5).champion, 'B');
  assert.equal(players.get('c')!.chicken, true);
  assert.ok(!players.get('a')!.chicken && !players.get('b')!.chicken);
  playRound({ a: 1, b: 1, c: 1 });
  assert.equal(rs.matchRound, 2);
  assert.equal(players.get('c')!.chicken, false, 'the costume is for round 1 only');
  assert.equal(rs.info(6).champion, 'B', 'billboard stays for the whole match');
});

test('ties: equal totals -> fewer kills is last, then the id decides', () => {
  const { playRound, of } = setup(['x', 'y', 'z']);
  playRound({ x: 50, y: 20, z: 20 });
  playRound({ x: 50, y: 20, z: 20 });
  playRound({ x: 50, y: 20, z: 20 });
  const [me] = of('matchEnd');
  assert.equal(me.winner, 'x');
  assert.equal(me.last, 'y', 'y and z tie on total and kills: the id order decides, deterministically');
});

test('a mid-match joiner starts at 0 and is not eligible for the forfeit', () => {
  const { rs, join, playRound, of, players } = setup(['a', 'b']);
  playRound({ a: 100, b: 80 });
  join('late');
  assert.equal(rs.total('late'), 0);
  assert.equal(rs.isEligible('late'), false);
  assert.equal(rs.isEligible('a'), true);
  playRound({ a: 100, b: 80, late: 0 });
  playRound({ a: 100, b: 80, late: 0 });
  const [me] = of('matchEnd');
  assert.equal(me.standings.at(-1)!.id, 'late', 'lowest total');
  assert.equal(me.last, 'b', 'but the forfeit goes to the lowest eligible player');
  assert.equal(players.get('b')!.chicken, true);
  assert.ok(!players.get('late')!.chicken);
  // in round 1 of the new match a joiner counts
  join('early');
  assert.equal(rs.isEligible('early'), true);
});

test('host new match: totals cleared, back to round 1, no chicken; a manual reset mid-round replays that round', () => {
  const { rs, players, playRound } = setup(['a', 'b']);
  playRound({ a: 40, b: 10 });
  assert.equal(rs.matchRound, 2);
  rs.restart(9); // manual host reset before the round ended: same match round
  assert.equal(rs.matchRound, 2);
  assert.equal(rs.total('a'), 40);
  rs.requestNewMatch();
  rs.restart(10);
  assert.equal(rs.matchRound, 1);
  assert.equal(rs.total('a'), 0);
  assert.ok(!players.get('a')!.chicken && !players.get('b')!.chicken);
});

test('a one-player match has no forfeit', () => {
  const { playRound, of, players } = setup(['solo']);
  playRound({ solo: 10 });
  playRound({ solo: 10 });
  playRound({ solo: 10 });
  assert.equal(of('matchEnd')[0].last, '');
  assert.ok(!players.get('solo')!.chicken);
});
