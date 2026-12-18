// Weather: one condition per round, chosen when the round's city is built (clear most common).
// Data in shared/constants.ts (WEATHER) plus a small handler per kind, like the disasters.
// Everything that affects play is decided here; clients only draw it:
//  - wind (direction * strength), drifting slowly over the round, shared by rain, snow and fog
//  - rain / storm: guns misfire (combat.ts asks misfireChance), tyres grip less
//  - snow: ground grip falls as the snow piles up (shared movement / vehicle code reads the same
//    rounded values the clients get, so prediction agrees); sliding into a wall fast hurts
//  - fog: no server effect (clients hide far players and robots; see README)
//  - storm: lightning with a telegraph at the spot, preferring lamp posts, vehicles and players in
//    the open over bare ground; damage + a short knock-down, sets cars and explosives off, darkens
//    nearby street lights (client), and nobody inside an intact vault building is hurt
import { HELI, WEATHER, PLAYER_RADIUS } from '../../shared/constants.ts';
import { PROP_ID_MIN, PROP_SPECS, vaultBuildings } from '../../shared/map.ts';
import type { WeatherInfo, WeatherKind } from '../../shared/types.ts';
import { damagePlayer } from './combat.ts';
import { damageDestructible } from './destruction.ts';
import { damageVehicle } from './vehicles.ts';
import { helis, strikeHeli } from './heli.ts';
import type { World, ServerPlayer } from './types.ts';

export type StrikeTarget = 'lamp' | 'vehicle' | 'player' | 'ground' | 'heli';

interface State {
  kind: WeatherKind;
  t: number; // seconds since the round's weather began
  windA: number;
  windS: number;
  windTA: number; // drift targets
  windTS: number;
  nextStrike: number;
  pending: { x: number; y: number; left: number; target: StrikeTarget }[];
  info: WeatherInfo;
  infoT: number;
}

const states = new WeakMap<World, State>();

/** Weighted pick from WEATHER.odds with a uniform random number u in [0,1). */
export function pickWeather(u: number): WeatherKind {
  const odds = WEATHER.odds;
  const total = Object.values(odds).reduce((a, b) => a + b, 0);
  let x = u * total;
  for (const k of Object.keys(odds) as WeatherKind[]) {
    x -= odds[k];
    if (x < 0) return k;
  }
  return 'clear';
}

const r2 = (v: number) => Math.round(v * 100) / 100;

function compute(s: State): WeatherInfo {
  let grip = 1;
  let vgrip = 1;
  let snow = 0;
  let misfire = 0;
  if (s.kind === 'rain') {
    grip = WEATHER.rain.footGrip;
    vgrip = WEATHER.rain.vehicleGrip;
    misfire = WEATHER.rain.misfire;
  } else if (s.kind === 'storm') {
    grip = WEATHER.storm.footGrip;
    vgrip = WEATHER.storm.vehicleGrip;
    misfire = WEATHER.storm.misfire;
  } else if (s.kind === 'snow') {
    const W = WEATHER.snow;
    const k = Math.min(1, s.t / W.fullAfter);
    snow = 0.15 + 0.85 * k;
    grip = W.footGripStart + (W.footGripEnd - W.footGripStart) * k;
    vgrip = W.vehicleGripStart + (W.vehicleGripEnd - W.vehicleGripStart) * k;
  }
  return { kind: s.kind, wx: r2(Math.cos(s.windA) * s.windS), wy: r2(Math.sin(s.windA) * s.windS), grip: r2(grip), vgrip: r2(vgrip), snow: r2(snow), misfire };
}

/** New round (new city): choose the weather, or use `force`. */
export function resetWeather(world: World, force?: WeatherKind): void {
  const kind = force ?? pickWeather(world.rng());
  const windA = world.rng() * Math.PI * 2;
  const s: State = {
    kind,
    t: 0,
    windA,
    windS: 0.3 + world.rng() * 0.5,
    windTA: windA + (world.rng() - 0.5) * 1.5,
    windTS: 0.2 + world.rng() * 0.8,
    nextStrike: 4 + world.rng() * 4,
    pending: [],
    info: { kind, wx: 0, wy: 0, grip: 1, vgrip: 1, snow: 0, misfire: 0 },
    infoT: 0,
  };
  s.info = compute(s);
  states.set(world, s);
}

function st(world: World): State {
  let s = states.get(world);
  if (!s) {
    resetWeather(world, 'clear');
    s = states.get(world)!;
  }
  return s;
}

export function weatherInfo(world: World): WeatherInfo {
  return st(world).info;
}
export function footGrip(world: World): number {
  return st(world).info.grip;
}
export function vehicleGrip(world: World): number {
  return st(world).info.vgrip;
}
export function misfireChance(world: World): number {
  return st(world).info.misfire;
}
export function weatherKind(world: World): WeatherKind {
  return st(world).kind;
}

/** True if (x, y) is inside an intact vault building (sheltered from lightning). */
export function sheltered(world: World, x: number, y: number): boolean {
  for (const b of vaultBuildings(world.map)) {
    if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h && (world.destr.get(b.id) ?? b.maxHp) > 0) return true;
  }
  return false;
}

/**
 * Where lightning goes: a weighted choice among conductive / tall things near living players —
 * lamp posts (1 each), vehicles (3 each), players standing in the open (2 each) — and one bare
 * ground spot (weight 2). Exported for tests.
 */
export function chooseStrike(world: World, rnd: () => number): { x: number; y: number; target: StrikeTarget } | null {
  const living = [...world.players.values()].filter((p) => p.life !== 'dead');
  if (!living.length) return null;
  const near = (x: number, y: number) => living.some((p) => Math.hypot(p.x - x, p.y - y) < WEATHER.storm.nearPlayers);
  const c: { x: number; y: number; target: StrikeTarget; w: number }[] = [];
  world.map.props.forEach((pr, i) => {
    if (pr.kind !== 'lamp') return;
    if ((world.destr.get(PROP_ID_MIN + i) ?? PROP_SPECS.lamp.maxHp) <= 0) return;
    if (near(pr.x, pr.y)) c.push({ x: pr.x, y: pr.y, target: 'lamp', w: 1 });
  });
  for (const v of world.vehicles.values()) if (v.cond !== 'wreck' && near(v.x, v.y)) c.push({ x: v.x, y: v.y, target: 'vehicle', w: 3 });
  for (const p of living) if (p.vehicle === 0 && !sheltered(world, p.x, p.y)) c.push({ x: p.x, y: p.y, target: 'player', w: 2 });
  // the claw helicopter (airborne or parked) is the most attractive target around
  for (const h of helis(world)) if (h.crash <= 0 && near(h.x, h.y)) c.push({ x: h.x, y: h.y, target: 'heli', w: WEATHER.storm.heliWeight });
  // bare ground near someone
  const p0 = living[Math.floor(rnd() * living.length)];
  const a = rnd() * Math.PI * 2;
  const d = 60 + rnd() * 300;
  const g = world.findFreeSpot(p0.x + Math.cos(a) * d, p0.y + Math.sin(a) * d, 8);
  c.push({ x: g.x, y: g.y, target: 'ground', w: 2 });
  const total = c.reduce((s, e) => s + e.w, 0);
  let x = rnd() * total;
  for (const e of c) {
    x -= e.w;
    if (x < 0) return { x: Math.round(e.x), y: Math.round(e.y), target: e.target };
  }
  return { x: Math.round(g.x), y: Math.round(g.y), target: 'ground' };
}

/** Telegraph a strike at (x, y); it lands WEATHER.storm.warn s later. */
export function queueStrike(world: World, x: number, y: number, target: StrikeTarget): void {
  const s = st(world);
  s.pending.push({ x, y, left: WEATHER.storm.warn, target });
  world.emit({ t: 'lightning', phase: 'warn', x: Math.round(x), y: Math.round(y), target });
}

/** Stunned: knocked off their feet for a moment (the existing airborne state; clients predict it). */
function knockDown(p: ServerPlayer, x: number, y: number): void {
  const a = Math.atan2(p.y - y, p.x - x) || 0;
  p.air = WEATHER.storm.stun;
  p.vx = Math.cos(a) * 70;
  p.vy = Math.sin(a) * 70;
}

/** The bolt lands. Exported for tests. */
export function strike(world: World, x: number, y: number, target: StrikeTarget): void {
  const S = WEATHER.storm;
  world.emit({ t: 'lightning', phase: 'strike', x: Math.round(x), y: Math.round(y), target });
  for (const p of world.players.values()) {
    if (p.life === 'dead' || p.vehicle !== 0) continue; // occupants: the car takes it (below)
    if (Math.hypot(p.x - x, p.y - y) > S.radius + PLAYER_RADIUS) continue;
    if (sheltered(world, p.x, p.y)) continue; // vault interiors are safe
    const prot = p.protectT > 0 || p.dodgeT > 0;
    damagePlayer(world, p, S.damage, { by: '', cause: 'lightning', x, y });
    if (!prot && p.life === 'alive') knockDown(p, x, y);
  }
  for (const v of world.vehicles.values()) {
    if (v.cond === 'wreck') continue;
    if (Math.hypot(v.x - x, v.y - y) > S.radius + 14) continue;
    damageVehicle(world, v, S.vehicleDamage, { by: '', cause: 'lightning', x, y });
  }
  // the claw helicopter: hit where it is when the bolt lands (it may have flown off during the telegraph)
  for (const h of helis(world)) {
    if (h.crash > 0 || Math.hypot(h.x - x, h.y - y) > S.radius + HELI.hitR) continue;
    strikeHeli(world, h.id, S.heliDamage);
  }
  // explosive props in the radius go off
  world.map.props.forEach((pr, i) => {
    if (!PROP_SPECS[pr.kind].explosive) return;
    if (Math.hypot(pr.x - x, pr.y - y) > S.radius) return;
    const id = PROP_ID_MIN + i;
    if ((world.destr.get(id) ?? 1) <= 0) return;
    damageDestructible(world, id, 1e6, { by: '', cause: 'lightning', x, y });
  });
}

export function updateWeather(world: World, dt: number, playing: boolean): void {
  const s = st(world);
  s.t += dt;
  // wind drifts toward a target that itself changes now and then
  if (world.rng() < dt / 20) {
    s.windTA = s.windA + (world.rng() - 0.5) * 1.6;
    s.windTS = 0.2 + world.rng() * 0.8;
  }
  s.windA += (s.windTA - s.windA) * Math.min(1, dt * 0.05);
  s.windS += (s.windTS - s.windS) * Math.min(1, dt * 0.05);
  s.infoT -= dt;
  if (s.infoT <= 0) {
    s.infoT = 1; // movement values change at most once a second (clients get the same numbers)
    s.info = compute(s);
  }
  // pending strikes land even after the round ends
  for (let i = s.pending.length - 1; i >= 0; i--) {
    const p = s.pending[i];
    p.left -= dt;
    if (p.left <= 0) {
      s.pending.splice(i, 1);
      strike(world, p.x, p.y, p.target);
    }
  }
  if (s.kind !== 'storm' || !playing) return;
  s.nextStrike -= dt;
  if (s.nextStrike > 0) return;
  const [a, b] = WEATHER.storm.every;
  s.nextStrike = a + world.rng() * (b - a);
  const c = chooseStrike(world, world.rng);
  if (c) queueStrike(world, c.x, c.y, c.target);
}

/** Snow: hitting a wall fast while sliding hurts (World calls this after on-foot movement). */
export function slipImpact(world: World, p: ServerPlayer, impact: number): void {
  if (st(world).kind !== 'snow') return;
  const W = WEATHER.snow;
  if (impact <= W.impactSpeed) return;
  damagePlayer(world, p, (impact - W.impactSpeed) * W.impactDamage, { by: '', cause: 'slip', x: p.x, y: p.y });
}
