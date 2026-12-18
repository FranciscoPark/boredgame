// Weather: round selection, misfires, slippery snow (server and prediction share the step), lightning
// targets and vault shelter, fog hiding on the client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_RADIUS, TICK_DT, WALK_SPEED, WEATHER, STAMINA_MAX } from '../../shared/constants.ts';
import { stepCharacter, type CharacterMotion } from '../../shared/movement.ts';
import { stepVehicleMotion, type VehicleMotion } from '../../shared/vehicleMotion.ts';
import { vaultBuildings, vaultChest } from '../../shared/map.ts';
import { BTN, type InputFrame } from '../../shared/types.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import { World } from '../../server/sim/World.ts';
import { chooseStrike, pickWeather, resetWeather, slipImpact, strike, weatherInfo } from '../../server/sim/weather.ts';
import { fogFilter, wx } from '../../client/src/weatherState.ts';

function world(kind: 'clear' | 'rain' | 'snow' | 'fog' | 'storm', n = 1) {
  const w = new World({ debug: true, seed: 21, label: 'wx', weather: kind });
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(w.addPlayer('P' + i));
  w.debugOp(ps[0].id, { op: 'clearNpcs' } as never);
  const evs: GameEvent[] = [];
  const step = (s: number) => {
    for (let t = 0; t < s; t += TICK_DT) {
      const snap = w.step(TICK_DT);
      if (snap) evs.push(...snap.body.events);
    }
  };
  return { w, ps, evs, step };
}

const frame = (mx: number, my: number, b = 0): InputFrame => ({ seq: 0, mx, my, aim: 0, b, slot: 1 });

test('round selection follows the odds; clear is the most common', () => {
  const counts: Record<string, number> = { clear: 0, rain: 0, snow: 0, fog: 0, storm: 0 };
  const N = 10000;
  for (let i = 0; i < N; i++) counts[pickWeather((i + 0.5) / N)]++;
  for (const [k, pct] of Object.entries(WEATHER.odds)) assert.ok(Math.abs(counts[k] / N - pct / 100) < 0.002, `${k} ${counts[k]}`);
  const max = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  assert.equal(max, 'clear');
  // the real per-round draw (World rng) lands near the odds too
  const { w } = world('clear');
  const real: Record<string, number> = { clear: 0, rain: 0, snow: 0, fog: 0, storm: 0 };
  for (let i = 0; i < 3000; i++) {
    resetWeather(w);
    real[weatherInfo(w).kind]++;
  }
  for (const [k, pct] of Object.entries(WEATHER.odds)) assert.ok(Math.abs(real[k] / 3000 - pct / 100) < 0.035, `${k} ${real[k]}`);
});

test('rain: about a quarter of blaster shots misfire (no ammo used); rockets never do; clear never', () => {
  const { w, ps, evs, step } = world('rain');
  const p = ps[0];
  p.protectT = 0;
  // hold fire for 60 s (reloads included)
  let seq = 0;
  for (let t = 0; t < 60; t += TICK_DT) {
    w.queueInputs(p.id, [{ ...frame(0, 0, BTN.FIRE), seq: ++seq }]);
    const snap = w.step(TICK_DT);
    if (snap) evs.push(...snap.body.events);
  }
  const shots = evs.filter((e) => e.t === 'shot' && e.by === p.id).length;
  const mis = evs.filter((e) => e.t === 'misfire' && e.by === p.id).length;
  const rate = mis / (shots + mis);
  assert.ok(shots + mis > 200, `attempts ${shots + mis}`);
  assert.ok(Math.abs(rate - WEATHER.rain.misfire) < 0.06, `misfire rate ${rate.toFixed(3)}`);
  // rockets
  p.special = 'rocket';
  p.specialAmmo = 40;
  evs.length = 0;
  for (let t = 0; t < 20; t += TICK_DT) {
    w.queueInputs(p.id, [{ seq: ++seq, mx: 0, my: 0, aim: 0, b: BTN.FIRE, slot: 3 }]);
    const snap = w.step(TICK_DT);
    if (snap) evs.push(...snap.body.events);
  }
  assert.ok(evs.some((e) => e.t === 'shot' && e.weapon === 'rocket'));
  assert.ok(!evs.some((e) => e.t === 'misfire'), 'rockets do not misfire');
  void step;
  // clear
  const c = world('clear');
  const q = c.ps[0];
  let qs = 0;
  for (let t = 0; t < 10; t += TICK_DT) {
    c.w.queueInputs(q.id, [{ ...frame(0, 0, BTN.FIRE), seq: ++qs }]);
    const snap = c.w.step(TICK_DT);
    if (snap) c.evs.push(...snap.body.events);
  }
  assert.ok(!c.evs.some((e) => e.t === 'misfire'));
});

test('snow: you keep momentum and stop slower; grip falls as snow piles up', () => {
  const { w, ps, step } = world('snow');
  const g0 = weatherInfo(w).grip;
  assert.equal(g0, WEATHER.snow.footGripStart);
  step(WEATHER.snow.fullAfter + 2);
  const g1 = weatherInfo(w).grip;
  assert.ok(g1 < g0 && Math.abs(g1 - WEATHER.snow.footGripEnd) < 0.011, `grip ${g0} -> ${g1}`);
  assert.equal(ps[0].grip, g1, 'the server steps with the same rounded value the clients get');
  // the shared step: stopping distance from walking pace, dry vs snow
  const stopDist = (grip: number) => {
    const m: CharacterMotion = { x: 0, y: 0, vx: WALK_SPEED, vy: 0, stamina: STAMINA_MAX, sprinting: false, dodgeT: 0, dodgeCd: 0, dodgeDx: 0, dodgeDy: 0, grip };
    const free = { moveCircle: (x: number, y: number, _r: number, dx: number, dy: number) => ({ x: x + dx, y: y + dy, hit: null }), resolveCircle: (x: number, y: number) => ({ x, y, hit: null }) } as never;
    let n = 0;
    while ((m.vx !== 0 || m.vy !== 0) && n < 300) {
      stepCharacter(m, frame(0, 0), TICK_DT, free, false);
      n++;
    }
    return m.x;
  };
  const dry = stopDist(1);
  const snowy = stopDist(WEATHER.snow.footGripEnd);
  assert.ok(snowy > dry * 3, `stop: dry ${dry.toFixed(1)} vs snow ${snowy.toFixed(1)}`);
  // a sharp turn: on snow the old velocity carries on for a while (a slide)
  const turn = (grip: number) => {
    const m: CharacterMotion = { x: 0, y: 0, vx: WALK_SPEED, vy: 0, stamina: STAMINA_MAX, sprinting: false, dodgeT: 0, dodgeCd: 0, dodgeDx: 0, dodgeDy: 0, grip };
    const free = { moveCircle: (x: number, y: number, _r: number, dx: number, dy: number) => ({ x: x + dx, y: y + dy, hit: null }), resolveCircle: (x: number, y: number) => ({ x, y, hit: null }) } as never;
    for (let i = 0; i < 6; i++) stepCharacter(m, frame(0, 1), TICK_DT, free, false);
    return m.x;
  };
  assert.ok(turn(0.2) > turn(1) * 2, 'keeps sliding forward after turning');
});

test('snow: vehicles brake slower and drift more with lower grip', () => {
  const free = { moveCircle: (x: number, y: number, _r: number, dx: number, dy: number) => ({ x: x + dx, y: y + dy, hit: null }), resolveCircle: (x: number, y: number) => ({ x, y, hit: null }) } as never;
  const brake = (grip: number) => {
    const v: VehicleMotion = { kind: 'coupe', x: 0, y: 0, angle: 0, vx: 180, vy: 0, steer: 0, skid: false, grip };
    let n = 0;
    while (Math.hypot(v.vx, v.vy) > 1 && n < 900) {
      stepVehicleMotion(v, { throttle: 0, steer: 0, handbrake: false, dirX: 0, dirY: 0 }, TICK_DT, free);
      n++;
    }
    return v.x;
  };
  const dry = brake(1);
  const snowy = brake(WEATHER.snow.vehicleGripEnd);
  assert.ok(snowy > dry * 2.5, `braking distance dry ${dry.toFixed(0)} vs snow ${snowy.toFixed(0)}`);
  const slip = (grip: number) => {
    const v: VehicleMotion = { kind: 'coupe', x: 0, y: 0, angle: 0, vx: 180, vy: 0, steer: 0, skid: false, grip };
    let lat = 0;
    for (let i = 0; i < 15; i++) {
      stepVehicleMotion(v, { throttle: 1, steer: 0, handbrake: false, dirX: 0, dirY: 1 }, TICK_DT, free);
      lat = Math.max(lat, Math.abs(-v.vx * Math.sin(v.angle) + v.vy * Math.cos(v.angle)));
    }
    return lat;
  };
  assert.ok(slip(WEATHER.snow.vehicleGripEnd) > slip(1) * 1.5, 'more sideways slide in a turn');
});

test('snow: sliding into a wall fast hurts, walking into it does not', () => {
  const { w, ps } = world('snow');
  const p = ps[0];
  p.protectT = 0;
  const hp = p.hp;
  slipImpact(w, p, WALK_SPEED);
  assert.equal(p.hp, hp);
  slipImpact(w, p, 200);
  assert.ok(Math.abs(hp - p.hp - (200 - WEATHER.snow.impactSpeed) * WEATHER.snow.impactDamage) < 0.01);
  const c = world('clear');
  c.ps[0].protectT = 0;
  slipImpact(c.w, c.ps[0], 300);
  assert.equal(c.ps[0].hp, 100, 'only on snow');
});

test('storm: lightning prefers lamp posts, vehicles and players in the open over bare ground', () => {
  const { w } = world('storm', 2);
  const tally: Record<string, number> = { lamp: 0, vehicle: 0, player: 0, ground: 0 };
  let s = 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2000; i++) tally[chooseStrike(w, rnd)!.target]++;
  assert.ok(tally.ground / 2000 < 0.25, JSON.stringify(tally));
  assert.ok(tally.lamp + tally.vehicle + tally.player > tally.ground * 3, JSON.stringify(tally));
  assert.ok(tally.player > 0 && tally.lamp > 0);
});

test('storm: a strike damages and knocks down a player in the open; inside a vault building is safe', () => {
  const { w, ps, evs, step } = world('storm', 2);
  const [a, b] = ps;
  a.protectT = 0;
  b.protectT = 0;
  const vb = vaultBuildings(w.map)[0];
  const c = vaultChest(vb);
  b.x = c.x;
  b.y = c.y + 14;
  const out = w.findFreeSpot(vb.x + vb.w + 60, vb.y + vb.h + 40, PLAYER_RADIUS);
  a.x = out.x;
  a.y = out.y;
  strike(w, a.x, a.y, 'player');
  strike(w, b.x, b.y, 'player');
  assert.equal(a.hp, 100 - WEATHER.storm.damage);
  assert.ok((a.air ?? 0) > 0, 'knocked off their feet');
  assert.equal(b.hp, 100, 'sheltered inside the vault');
  // the scheduled strike: telegraph first, then the bolt
  step(0.1);
  evs.length = 0;
  w.debugOp(a.id, { op: 'lightning', x: a.x + 100, y: a.y } as never);
  step(0.2);
  assert.ok(evs.some((e) => e.t === 'lightning' && e.phase === 'warn'));
  assert.ok(!evs.some((e) => e.t === 'lightning' && e.phase === 'strike'));
  step(WEATHER.storm.warn + 0.2);
  assert.ok(evs.some((e) => e.t === 'lightning' && e.phase === 'strike'));
});

test('fog (client rule): only players, robots and cars within sight are kept for drawing, maps, arrows and aim', () => {
  wx.info = { kind: 'fog', wx: 0, wy: 0, grip: 1, vgrip: 1, snow: 0, misfire: 0 };
  wx.me = { x: 0, y: 0 };
  const P = (id: string, x: number) => ({ id, x, y: 0 }) as never;
  const rs = {
    me: P('me', 0),
    players: [P('me', 0), P('near', WEATHER.fog.visible - 10), P('far', WEATHER.fog.visible + 10)],
    npcs: [{ id: 1, x: 50, y: 0 }, { id: 2, x: 400, y: 0 }],
    vehicles: [{ id: 9, x: 600, y: 0 }],
  } as never;
  const f = fogFilter(rs) as unknown as { players: { id: string }[]; npcs: { id: number }[]; vehicles: unknown[] };
  assert.deepEqual(f.players.map((p) => p.id), ['me', 'near']);
  assert.deepEqual(f.npcs.map((n) => n.id), [1]);
  assert.equal(f.vehicles.length, 0);
  wx.info = { ...wx.info, kind: 'clear' };
  assert.equal(fogFilter(rs), rs, 'clear: nothing hidden');
});
