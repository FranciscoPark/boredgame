// Claw helicopter. One at a time stands on the helipad yard (shared/map.ts heliPad); a player boards
// it with E, flies over the city with the movement keys (a separate layer: no ground collision, only
// the map bounds), and uses E to lower the claw and grab what is under it - a vehicle, an explosive
// barrel or other loose prop, a robot or a player - and E again to drop it. Space jumps out.
//
// Rules decided here:
//  - no weapons; the pilot cannot shoot, throw or pick things up while flying
//  - fragile (HELI.hp): bolts and rockets hit the body up in the air, explosions below it reach it;
//    at 0 hp it falls for HELI.crashTime and explodes where it lands (credit: whoever shot it down);
//    a new one stands on the pad HELI.respawn s later
//  - the pilot is safe from bullets and blasts (the helicopter takes them) but not from the last-minute
//    zone or debug damage; a downed or dead pilot falls out and the helicopter flies itself home
//  - dropped things fall HELI.fall s and land where the claw was (nudged to a free spot): a dropped
//    car crushes what is under it, a barrel explodes (chain reactions), a player takes fall damage; the
//    pilot gets the credit for all of it
//  - a carried player takes no damage, cannot shoot, and wriggles free with HELI.breakFree presses of
//    Space / E (short fall); robots are carried inert; the load slows the helicopter (HELI_LOAD)
//  - the claw cannot reach into an intact vault building (roof); blackout: it still flies (lights dim
//    on the client); the shrinking zone still hurts the pilot
//  - lightning (weather work): strikeHeli() is the hook
import { HELI, HELI_LOAD, NPC, PLAYER_RADIUS, VEHICLES } from '../../shared/constants.ts';
import { stepHeliMotion } from '../../shared/heliMotion.ts';
import { PROP_ID_MIN, PROP_SPECS, WALL_ID_MIN, heliPad, vaultBuildings, type PropKind } from '../../shared/map.ts';
import type { Actor } from '../../shared/protocol.ts';
import { BTN, type EntityId, type HeliCargoKind, type HeliState } from '../../shared/types.ts';
import { damagePlayer } from './combat.ts';
import { explode } from './destruction.ts';
import { damageNpc } from './npc.ts';
import { damageVehicle } from './vehicles.ts';
import type { ServerNpc, ServerPlayer, ServerVehicle, World } from './types.ts';

interface Cargo {
  kind: HeliCargoKind;
  id: string; // player id, entity id as string, or prop kind
  prop?: PropKind;
  mash: number; // carried player: break-free presses
}

export interface ServerHeli extends HeliState {
  cargoData: Cargo | null;
  clawDir: 0 | 1 | -1; // lowering / raising
  lastHitBy: Actor;
  emptyT: number; // s since the pilot left
  padX: number;
  padY: number;
}

interface Falling {
  kind: HeliCargoKind;
  id: string;
  prop?: PropKind;
  t: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  by: Actor;
  freed: boolean; // wriggled free: lighter fall damage
  harmless?: boolean; // the pilot jumping out
}

interface State {
  helis: Map<EntityId, ServerHeli>;
  falling: Falling[];
  respawnT: number;
}

const states = new WeakMap<World, State>();

function st(world: World): State {
  let s = states.get(world);
  if (!s) {
    s = { helis: new Map(), falling: [], respawnT: 0 };
    states.set(world, s);
  }
  return s;
}

/** All helicopters (tests / other systems). */
export function helis(world: World): ServerHeli[] {
  return [...st(world).helis.values()];
}

/** Debug: remove every helicopter and let go of everything (no respawn timer). */
export function resetHelisOnly(world: World): void {
  const s = st(world);
  for (const h of s.helis.values()) if (h.cargoData) release(world, h, false);
  for (const p of world.players.values()) if (p.heli) p.heli = 0;
  s.helis.clear();
  s.respawnT = 1e9;
}

/** New map: one helicopter parked on the pad, nobody flying or carried. */
export function resetHelis(world: World): void {
  states.set(world, { helis: new Map(), falling: [], respawnT: 0 });
  for (const p of world.players.values()) clearPlayer(p);
  spawnHeli(world);
}

function clearPlayer(p: ServerPlayer): void {
  p.heli = 0;
  p.carried = 0;
  p.lift = 0;
}

export function spawnHeli(world: World, x?: number, y?: number): ServerHeli {
  const s = st(world);
  const pad = heliPad(world.map);
  const h: ServerHeli = {
    id: world.nextId(),
    x: x ?? pad.x,
    y: y ?? pad.y,
    vx: 0,
    vy: 0,
    angle: -Math.PI / 2,
    hp: HELI.hp,
    pilot: '',
    alt: 0,
    claw: 0,
    cargo: '',
    cargoId: '',
    load: 1,
    crash: 0,
    cargoData: null,
    clawDir: 0,
    lastHitBy: '',
    emptyT: 0,
    padX: pad.x,
    padY: pad.y,
  };
  s.helis.set(h.id, h);
  world.emit({ t: 'heli', phase: 'spawn', id: h.id, by: '', x: Math.round(h.x), y: Math.round(h.y) });
  return h;
}

const PILOT_LOCKED = BTN.FIRE | BTN.GRENADE | BTN.MELEE | BTN.RELOAD | BTN.DODGE | BTN.INTERACT | BTN.INTERACT_PRESSED | BTN.EMOTE | BTN.HORN | BTN.SPRINT;

/**
 * Tick step 2 (before vehicles.handleEnterExit): boarding, jumping out, the claw key, break-free
 * presses. Consumes the keys it uses so no other system sees them.
 */
export function handleHeliInput(world: World, p: ServerPlayer): void {
  const s = st(world);
  const b = p.input.b;
  const pressedE = (b & BTN.INTERACT_PRESSED) !== 0;
  const pressedSpace = (b & BTN.DODGE) !== 0;
  if (p.carried) {
    const h = s.helis.get(p.carried);
    if (h && h.cargoData && h.cargoData.kind === 'player' && h.cargoData.id === p.id && (pressedE || pressedSpace)) {
      h.cargoData.mash += 1;
      if (h.cargoData.mash >= HELI.breakFree) {
        world.emit({ t: 'heli', phase: 'breakFree', id: h.id, by: h.pilot, target: p.id, x: Math.round(h.x), y: Math.round(h.y) });
        release(world, h, true);
      }
    }
    p.input = { ...p.input, mx: 0, my: 0, b: 0 };
    return;
  }
  if (p.heli) {
    const h = s.helis.get(p.heli);
    if (!h || h.pilot !== p.id) {
      clearPlayer(p);
    } else if (pressedSpace) {
      leaveHeli(world, h, p);
    } else if (pressedE && h.crash <= 0) {
      if (h.cargoData) release(world, h, false);
      else if (h.clawDir === 0 && h.claw === 0) h.clawDir = 1;
    }
    // no weapons up there; the movement keys fly
    p.input = { ...p.input, b: p.input.b & ~PILOT_LOCKED };
    return;
  }
  if (!pressedE || p.life !== 'alive' || p.vehicle !== 0) return;
  let best: ServerHeli | null = null;
  let bd = Infinity;
  for (const h of s.helis.values()) {
    if (h.pilot || h.crash > 0) continue;
    const d = Math.hypot(h.x - p.x, h.y - p.y);
    if (d <= HELI.enterRange && d < bd) { bd = d; best = h; }
  }
  if (!best) return;
  best.pilot = p.id;
  best.emptyT = 0;
  p.heli = best.id;
  p.healing = '';
  p.sprinting = false;
  p.vx = 0;
  p.vy = 0;
  p.input = { ...p.input, b: p.input.b & ~BTN.INTERACT_PRESSED };
  world.emit({ t: 'heli', phase: 'board', id: best.id, by: p.id, x: Math.round(best.x), y: Math.round(best.y) });
}

/** The pilot jumps out: a short drop to a free spot under the helicopter (no damage). */
function leaveHeli(world: World, h: ServerHeli, p: ServerPlayer): void {
  if (h.cargoData) release(world, h, false);
  h.pilot = '';
  h.emptyT = 0;
  p.heli = 0;
  const f = world.findFreeSpot(h.x, h.y, PLAYER_RADIUS);
  p.x = f.x;
  p.y = f.y;
  p.vx = 0;
  p.vy = 0;
  if (h.alt > 0.1) {
    p.lift = h.alt;
    st(world).falling.push({ kind: 'player', id: p.id, t: HELI.fall * 0.6, x0: h.x, y0: h.y, x1: f.x, y1: f.y, by: '', freed: true, harmless: true });
  }
  world.emit({ t: 'heli', phase: 'leave', id: h.id, by: p.id, x: Math.round(p.x), y: Math.round(p.y) });
}

function insideVault(world: World, x: number, y: number): boolean {
  for (const b of vaultBuildings(world.map)) {
    if (!((world.destr.get(b.id) ?? 0) > 0)) continue;
    if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true;
  }
  return false;
}

const GRAB_PROPS = new Set<PropKind>(['barrel', 'crate', 'bin', 'vending', 'bench', 'hydrant', 'transformer']);

/** The claw reached the ground: take the best thing under it (players first). */
function tryGrab(world: World, h: ServerHeli): boolean {
  const R = HELI.grabRange;
  if (insideVault(world, h.x, h.y)) return false;
  let best: { kind: HeliCargoKind; id: string; d: number; prop?: PropKind } | null = null;
  const consider = (kind: HeliCargoKind, id: string, x: number, y: number, extra: number, rank: number, prop?: PropKind) => {
    const d = Math.hypot(x - h.x, y - h.y) - extra;
    if (d > R) return;
    if (insideVault(world, x, y)) return;
    const score = d + rank * 6;
    if (!best || score < best.d) best = { kind, id, d: score, prop };
  };
  for (const p of world.players.values()) {
    if (p.life === 'dead' || p.id === h.pilot || p.heli || p.carried || p.vehicle !== 0 || (p.lift ?? 0) > 0) continue;
    consider('player', p.id, p.x, p.y, PLAYER_RADIUS, 0);
  }
  for (const n of world.npcs.values()) {
    if (n.mode === 'dead' || n.carried || (n.lift ?? 0) > 0) continue;
    consider('npc', String(n.id), n.x, n.y, NPC[n.kind].radius, 1);
  }
  for (const v of world.vehicles.values()) {
    if (v.carried || (v.lift ?? 0) > 0 || v.cond === 'wreck') continue;
    consider('vehicle', String(v.id), v.x, v.y, VEHICLES[v.kind].radius, 2);
  }
  for (let i = 0; i < world.map.props.length; i++) {
    const pr = world.map.props[i];
    if (!GRAB_PROPS.has(pr.kind)) continue;
    if (Math.abs(pr.x - h.x) > R + 12 || Math.abs(pr.y - h.y) > R + 12) continue;
    if (!((world.destr.get(pr.id) ?? 0) > 0)) continue;
    consider('prop', String(pr.id), pr.x, pr.y, PROP_SPECS[pr.kind].radius, 3, pr.kind);
  }
  const g = best as { kind: HeliCargoKind; id: string; prop?: PropKind } | null;
  if (!g) return false;
  const cargo: Cargo = { kind: g.kind, id: g.id, mash: 0 };
  let loadKey: string = g.kind;
  if (g.kind === 'player') {
    const p = world.players.get(g.id)!;
    p.carried = h.id;
    p.lift = 1;
    p.vx = 0;
    p.vy = 0;
    p.healing = '';
  } else if (g.kind === 'npc') {
    const n = world.npcs.get(Number(g.id))!;
    n.carried = h.id;
    n.lift = 1;
    loadKey = n.kind;
  } else if (g.kind === 'vehicle') {
    const v = world.vehicles.get(Number(g.id))!;
    v.carried = h.id;
    v.lift = 1;
    v.vx = 0;
    v.vy = 0;
    loadKey = v.kind;
  } else {
    // a loose prop is torn out of the ground (it stays "destroyed" where it stood) and hangs from the claw
    const id = Number(g.id);
    world.setDestructibleHp(id, 0);
    cargo.prop = g.prop;
    cargo.id = g.prop ?? 'crate';
    loadKey = 'prop';
  }
  h.cargoData = cargo;
  h.cargo = cargo.kind;
  h.cargoId = cargo.id;
  h.load = HELI_LOAD[loadKey] ?? 0.85;
  world.emit({ t: 'heli', phase: 'grab', id: h.id, by: h.pilot, kind: g.kind, target: cargo.id, x: Math.round(h.x), y: Math.round(h.y) });
  return true;
}

/** Let go of the cargo: it falls HELI.fall s and lands under the claw (on a free spot). */
function release(world: World, h: ServerHeli, freed: boolean): void {
  const c = h.cargoData;
  h.cargoData = null;
  h.cargo = '';
  h.cargoId = '';
  h.load = 1;
  h.clawDir = -1;
  if (!c) return;
  const s = st(world);
  const by: Actor = h.pilot || h.lastHitBy;
  const lx = h.x + h.vx * 0.25;
  const ly = h.y + h.vy * 0.25;
  let r = 6;
  if (c.kind === 'vehicle') {
    const v = world.vehicles.get(Number(c.id));
    if (v) r = VEHICLES[v.kind].radius;
  } else if (c.kind === 'npc') {
    const n = world.npcs.get(Number(c.id));
    if (n) r = NPC[n.kind].radius;
  } else if (c.kind === 'player') r = PLAYER_RADIUS;
  const land = world.findFreeSpot(Math.max(20, Math.min(world.map.width - 20, lx)), Math.max(20, Math.min(world.map.height - 20, ly)), r);
  s.falling.push({ kind: c.kind, id: c.id, prop: c.prop, t: HELI.fall, x0: h.x, y0: h.y, x1: land.x, y1: land.y, by, freed });
  if (c.kind === 'player') {
    const p = world.players.get(c.id);
    if (p) { p.carried = 0; p.lift = 1; }
  } else if (c.kind === 'npc') {
    const n = world.npcs.get(Number(c.id));
    if (n) { n.carried = 0; n.lift = 1; }
  } else if (c.kind === 'vehicle') {
    const v = world.vehicles.get(Number(c.id));
    if (v) { v.carried = 0; v.lift = 1; }
  }
  world.emit({ t: 'heli', phase: 'drop', id: h.id, by: h.pilot, kind: c.kind, target: c.id, x: Math.round(h.x), y: Math.round(h.y) });
}

/** Where things that hang from the claw are, every tick. */
function carryAlong(world: World, h: ServerHeli, dt: number): void {
  const c = h.cargoData;
  if (!c) return;
  if (c.kind === 'player') {
    const p = world.players.get(c.id);
    if (!p || p.life === 'dead') { h.cargoData = null; h.cargo = ''; h.cargoId = ''; h.load = 1; if (p) clearPlayer(p); return; }
    p.x = h.x; p.y = h.y; p.vx = h.vx; p.vy = h.vy; p.lift = 1;
    c.mash = Math.max(0, c.mash - HELI.breakDecay * dt);
    h.mash = Math.min(1, c.mash / HELI.breakFree);
  } else if (c.kind === 'npc') {
    const n = world.npcs.get(Number(c.id));
    if (!n || n.mode === 'dead') { h.cargoData = null; h.cargo = ''; h.cargoId = ''; h.load = 1; return; }
    n.x = h.x; n.y = h.y; n.vx = 0; n.vy = 0; n.lift = 1;
  } else if (c.kind === 'vehicle') {
    const v = world.vehicles.get(Number(c.id));
    if (!v || v.cond === 'wreck') { h.cargoData = null; h.cargo = ''; h.cargoId = ''; h.load = 1; if (v) { v.carried = 0; v.lift = 0; } return; }
    v.x = h.x; v.y = h.y; v.vx = h.vx; v.vy = h.vy; v.lift = 1;
    for (const pid of v.seats) {
      const p = pid ? world.players.get(pid) : undefined;
      if (p && p.vehicle === v.id) { p.x = v.x; p.y = v.y; p.vx = v.vx; p.vy = v.vy; }
    }
  }
}

/** Falling things move from where they were let go to where they land; landing hurts. */
function updateFalling(world: World, dt: number): void {
  const s = st(world);
  for (let i = s.falling.length - 1; i >= 0; i--) {
    const f = s.falling[i];
    f.t -= dt;
    const k = 1 - Math.max(0, f.t) / HELI.fall;
    const x = f.x0 + (f.x1 - f.x0) * k;
    const y = f.y0 + (f.y1 - f.y0) * k;
    const lift = Math.max(0, 1 - k * k);
    const landed = f.t <= 0;
    if (f.kind === 'player') {
      const p = world.players.get(f.id);
      if (p && p.life !== 'dead') {
        p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.lift = landed ? 0 : lift;
        if (landed && !f.harmless) {
          const dmg = f.freed ? HELI.breakFreeFall : HELI.dropPlayer;
          p.protectT = 0;
          p.dodgeT = 0;
          damagePlayer(world, p, dmg, { by: f.freed ? '' : f.by, cause: 'drop', x, y, knockback: 0 });
          world.emit({ t: 'thrown', target: p.id, kind: 'player', by: f.by, dist: Math.round(Math.hypot(f.x1 - f.x0, f.y1 - f.y0) + HELI.altPx * 2), x: Math.round(x), y: Math.round(y) });
        }
      } else if (p) p.lift = 0;
    } else if (f.kind === 'npc') {
      const n = world.npcs.get(Number(f.id));
      if (n && n.mode !== 'dead') {
        n.x = x; n.y = y; n.lift = landed ? 0 : lift;
        if (landed) damageNpc(world, n, HELI.dropNpc, { by: f.by, cause: 'drop', x, y, knockback: 0 });
      } else if (n) n.lift = 0;
    } else if (f.kind === 'vehicle') {
      const v = world.vehicles.get(Number(f.id));
      if (v) {
        v.x = x; v.y = y; v.vx = 0; v.vy = 0; v.lift = landed ? 0 : lift;
        for (const pid of v.seats) {
          const p = pid ? world.players.get(pid) : undefined;
          if (p && p.vehicle === v.id) { p.x = x; p.y = y; }
        }
        if (landed) crush(world, v, x, y, f.by);
      }
    } else if (landed) {
      // a prop hits the ground: barrels blow up, the rest smash what is under them
      const ex = f.prop ? PROP_SPECS[f.prop].explosive : null;
      if (ex) explode(world, x, y, ex.radius, ex.damage, f.by, 'prop');
      else impact(world, x, y, HELI.dropPropR, HELI.dropProp, f.by, null);
      world.emit({ t: 'heli', phase: 'land', id: 0, by: typeof f.by === 'string' ? f.by : '', kind: 'prop', target: f.id, x: Math.round(x), y: Math.round(y) });
    }
    if (landed) {
      if (f.kind !== 'prop' && !f.harmless) world.emit({ t: 'heli', phase: 'land', id: 0, by: typeof f.by === 'string' ? f.by : '', kind: f.kind, target: f.id, x: Math.round(x), y: Math.round(y) });
      s.falling.splice(i, 1);
    }
  }
}

/** A dropped car lands: it takes a beating and crushes players and robots under it. */
function crush(world: World, v: ServerVehicle, x: number, y: number, by: Actor): void {
  const r = VEHICLES[v.kind].radius + HELI.dropCrushR - 14;
  impact(world, x, y, r, HELI.dropCrush, by, v);
  damageVehicle(world, v, HELI.dropVehicleSelf, { by, cause: 'drop', x, y });
}

/** Landing damage around (x, y) to players (not the dropped car's occupants), robots and props. */
function impact(world: World, x: number, y: number, r: number, dmg: number, by: Actor, v: ServerVehicle | null): void {
  for (const p of world.players.values()) {
    if (p.life === 'dead' || p.heli || p.carried || (v && p.vehicle === v.id)) continue;
    if (Math.hypot(p.x - x, p.y - y) > r + PLAYER_RADIUS) continue;
    damagePlayer(world, p, dmg, { by, cause: 'drop', x, y, knockback: 120 });
  }
  for (const n of world.npcs.values()) {
    if (n.mode === 'dead' || n.carried) continue;
    if (Math.hypot(n.x - x, n.y - y) > r + NPC[n.kind].radius) continue;
    damageNpc(world, n, dmg, { by, cause: 'drop', x, y, knockback: 120 });
  }
  for (const o of world.vehicles.values()) {
    if (o === v || o.carried || o.cond === 'wreck') continue;
    if (Math.hypot(o.x - x, o.y - y) > r + VEHICLES[o.kind].radius) continue;
    damageVehicle(world, o, dmg * 0.6, { by, cause: 'drop', x, y });
  }
  world.emit({ t: 'crash', vid: v ? v.id : 0, x: Math.round(x), y: Math.round(y), speed: 300 });
}

/** Bolt / rocket hit test against the bodies in the air: the earliest t in [0, 1] along the segment. */
export function heliRayHit(world: World, x0: number, y0: number, dx: number, dy: number, ignorePilot: Actor): { t: number; heli: ServerHeli } | null {
  let best: { t: number; heli: ServerHeli } | null = null;
  for (const h of st(world).helis.values()) {
    if (h.pilot && h.pilot === ignorePilot) continue;
    const cy = h.y - h.alt * HELI.altPx;
    const t = segCircle(x0, y0, dx, dy, h.x, cy, HELI.hitR);
    if (t >= 0 && (!best || t < best.t)) best = { t, heli: h };
  }
  return best;
}

function segCircle(x0: number, y0: number, dx: number, dy: number, cx: number, cy: number, r: number): number {
  const fx = x0 - cx;
  const fy = y0 - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-9) return Math.hypot(fx, fy) <= r ? 0 : -1;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : -1;
}

/** Damage the helicopter (bolts, rockets, blasts, lightning). */
export function damageHeli(world: World, h: ServerHeli, amount: number, by: Actor): void {
  if (h.crash > 0 || !(amount > 0) || h.hp <= 0) return;
  h.hp = Math.max(0, h.hp - amount);
  if (by !== '' && by !== h.pilot) h.lastHitBy = by;
  world.emit({ t: 'hit', target: h.id, kind: 'vehicle', x: Math.round(h.x), y: Math.round(h.y - h.alt * HELI.altPx), dmg: Math.round(amount * 10) / 10, by, cause: 'explosion' });
  if (h.hp <= 0) {
    // shot down: the cargo falls, the helicopter spins down and explodes where it lands
    if (h.cargoData) release(world, h, false);
    h.crash = HELI.crashTime;
    world.emit({ t: 'heli', phase: 'crash', id: h.id, by: typeof h.lastHitBy === 'string' ? h.lastHitBy : '', x: Math.round(h.x), y: Math.round(h.y) });
  }
}

/** Explosions below the helicopter reach it (the height counts as distance). */
export function blastHelis(world: World, x: number, y: number, radius: number, damage: number, by: Actor): void {
  for (const h of st(world).helis.values()) {
    const d = Math.hypot(Math.hypot(h.x - x, h.y - y), h.alt * HELI.altPx * 0.6) - HELI.hitR;
    if (d >= radius) continue;
    const f = d <= 0 ? 1 : 1 - d / radius;
    damageHeli(world, h, damage * f, by);
  }
}

/** Lightning hook for the weather work: a strike on the helicopter (default: brings it down). */
export function strikeHeli(world: World, id?: EntityId, damage: number = HELI.hp): boolean {
  for (const h of st(world).helis.values()) {
    if (id !== undefined && h.id !== id) continue;
    if (h.crash > 0) continue;
    damageHeli(world, h, damage, '');
    return true;
  }
  return false;
}

/** Tick, after vehicles and robots moved (so it overrides where carried things are). */
export function updateHelis(world: World, dt: number): void {
  const s = st(world);
  if (!s.helis.size) {
    s.respawnT -= dt;
    if (s.respawnT <= 0) spawnHeli(world);
  }
  for (const h of [...s.helis.values()]) {
    const pilot = h.pilot ? world.players.get(h.pilot) : undefined;
    if (h.pilot && (!pilot || pilot.heli !== h.id || pilot.life !== 'alive')) {
      // the pilot left the game, went down or died: they fall out, it flies itself home
      if (pilot && pilot.heli === h.id) {
        pilot.heli = 0;
        const f = world.findFreeSpot(h.x, h.y, PLAYER_RADIUS);
        pilot.x = f.x;
        pilot.y = f.y;
      }
      if (h.cargoData) release(world, h, false);
      h.pilot = '';
      h.emptyT = 0;
    }
    if (h.crash > 0) {
      h.crash -= dt;
      h.angle += 9 * dt;
      h.vx *= Math.exp(-0.8 * dt);
      h.vy *= Math.exp(-0.8 * dt);
      h.x = Math.max(20, Math.min(world.map.width - 20, h.x + h.vx * dt));
      h.y = Math.max(20, Math.min(world.map.height - 20, h.y + h.vy * dt));
      h.alt = Math.max(0, h.crash / HELI.crashTime);
      const pl = h.pilot ? world.players.get(h.pilot) : undefined;
      if (pl) { pl.x = h.x; pl.y = h.y; }
      if (h.crash <= 0) crashLand(world, h);
      continue;
    }
    if (h.pilot && pilot) {
      // take-off, then flight (shared with the pilot's client prediction)
      stepHeliMotion(h, pilot.input, dt, world.map.width, world.map.height);
      pilot.x = h.x;
      pilot.y = h.y;
      pilot.vx = 0;
      pilot.vy = 0;
    } else {
      // empty: hovers down where it is, after a while flies itself back to the pad
      h.emptyT += dt;
      const home = h.emptyT > HELI.homeAfter && Math.hypot(h.padX - h.x, h.padY - h.y) > 6;
      if (home) {
        h.alt = Math.min(1, h.alt + HELI.altRate * dt);
        const d = Math.hypot(h.padX - h.x, h.padY - h.y);
        const sp = Math.min(HELI.homeSpeed, d / Math.max(dt, 1e-3));
        h.vx = ((h.padX - h.x) / d) * sp;
        h.vy = ((h.padY - h.y) / d) * sp;
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        h.angle = Math.atan2(h.vy, h.vx);
      } else {
        h.vx *= Math.exp(-3 * dt);
        h.vy *= Math.exp(-3 * dt);
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        // it can only settle on open ground; over a roof it keeps hovering
        // (props on the ground do not count: it can sit next to barrels and crates)
        const hit = world.collider.resolveCircle(h.x, h.y, 14).hit;
        const blocked = !!hit && (hit.id < PROP_ID_MIN || hit.id >= WALL_ID_MIN);
        h.alt = blocked ? Math.max(0.6, h.alt - HELI.altRate * dt * 0.5) : Math.max(0, h.alt - HELI.altRate * dt * 0.5);
      }
    }
    // claw
    if (h.clawDir === 1) {
      h.claw = Math.min(1, h.claw + dt / HELI.clawTime);
      if (h.claw >= 1) {
        const got = tryGrab(world, h);
        if (!got) world.emit({ t: 'heli', phase: 'miss', id: h.id, by: h.pilot, x: Math.round(h.x), y: Math.round(h.y) });
        h.clawDir = -1;
      }
    } else if (h.clawDir === -1) {
      h.claw = Math.max(h.cargoData ? 0.55 : 0, h.claw - dt / HELI.clawTime);
      if (h.claw <= (h.cargoData ? 0.55 : 0)) h.clawDir = 0;
    }
    carryAlong(world, h, dt);
  }
  updateFalling(world, dt);
}

/** Shot down: it hits the ground and explodes; the pilot is thrown out into the blast. */
function crashLand(world: World, h: ServerHeli): void {
  const s = st(world);
  s.helis.delete(h.id);
  s.respawnT = HELI.respawn;
  const pilot = h.pilot ? world.players.get(h.pilot) : undefined;
  if (pilot) {
    pilot.heli = 0;
    const f = world.findFreeSpot(h.x, h.y, PLAYER_RADIUS);
    pilot.x = f.x;
    pilot.y = f.y;
    pilot.protectT = 0;
    pilot.dodgeT = 0;
  }
  if (h.cargoData) release(world, h, false);
  world.emit({ t: 'heli', phase: 'explode', id: h.id, by: typeof h.lastHitBy === 'string' ? h.lastHitBy : '', x: Math.round(h.x), y: Math.round(h.y) });
  explode(world, h.x, h.y, HELI.crashRadius, HELI.crashDamage, h.lastHitBy, 'prop');
}

/** Players hanging from a claw / falling / flying are not hurt by ordinary damage. */
export function heliShields(p: ServerPlayer, cause: string): boolean {
  if (cause === 'debug' || cause === 'drop') return false;
  if (p.carried) return true; // a carried player takes no damage at all
  if (cause === 'zone') return false; // flying is no escape from the last-minute zone
  if (p.heli) return true;
  return false;
}

/** For snapshots. */
export function heliInfo(world: World): HeliState[] {
  const out: HeliState[] = [];
  for (const h of st(world).helis.values()) {
    out.push({
      id: h.id,
      x: Math.round(h.x * 10) / 10,
      y: Math.round(h.y * 10) / 10,
      vx: Math.round(h.vx * 10) / 10,
      vy: Math.round(h.vy * 10) / 10,
      angle: Math.round(h.angle * 1000) / 1000,
      hp: Math.round(h.hp),
      pilot: h.pilot,
      alt: Math.round(h.alt * 100) / 100,
      claw: Math.round(h.claw * 100) / 100,
      cargo: h.cargo,
      cargoId: h.cargoId,
      load: h.load,
      crash: Math.round(h.crash * 100) / 100,
      ...(h.cargoData?.kind === 'player' ? { mash: Math.round((h.mash ?? 0) * 100) / 100 } : {}),
    });
  }
  return out;
}

/** True while a robot hangs from a claw or falls (its AI is paused). */
export function npcHeld(n: ServerNpc): boolean {
  return !!n.carried || (n.lift ?? 0) > 0;
}

/** True while a vehicle hangs from a claw or falls (its own motion is paused). */
export function vehicleHeld(v: ServerVehicle): boolean {
  return !!v.carried || (v.lift ?? 0) > 0;
}

/** True while a player flies, hangs from a claw or falls (no walking). */
export function playerHeld(p: ServerPlayer): boolean {
  return !!p.heli || !!p.carried || (p.lift ?? 0) > 0;
}
