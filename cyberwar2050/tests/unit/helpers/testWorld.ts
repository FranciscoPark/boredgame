// Minimal World for gameplay unit tests: real city map + collider, documented tick order.
import { DYNAMIC_ID_MIN, PROP_ID_MIN, PROP_SPECS, generateCity, makeRng, type CityMap, type PropKind } from '../../../shared/map.ts';
import { CityCollider } from '../../../shared/physics.ts';
import { PLAYER_COLORS, PLAYER_MAX_HP, PLAYER_RADIUS, STAMINA_MAX, WEAPONS, GRENADE, TICK_DT } from '../../../shared/constants.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { EntityId, InputFrame, PlayerId } from '../../../shared/types.ts';
import { stepCharacter } from '../../../shared/movement.ts';
import type { ServerPickup, ServerNpc, ServerPlayer, ServerProjectile, ServerVehicle, World } from '../../../server/sim/types.ts';
import * as combat from '../../../server/sim/combat.ts';
import * as vehicles from '../../../server/sim/vehicles.ts';
import * as destruction from '../../../server/sim/destruction.ts';
import * as npc from '../../../server/sim/npc.ts';
import * as pickups from '../../../server/sim/pickups.ts';

const EDGE_BITS = 4 | 16 | 32 | 64 | 128 | 256 | 1024;

export interface TestWorldOptions {
  seed?: number;
  npcs?: boolean; // default false (deterministic tests)
  vehicles?: boolean; // default false
  extraProps?: { kind: PropKind; x: number; y: number }[];
}

export class TestWorld implements World {
  readonly map: CityMap;
  readonly collider: CityCollider;
  time = 0;
  tick = 0;
  readonly debug = true;
  readonly rng: () => number;
  players = new Map<PlayerId, ServerPlayer>();
  vehicles = new Map<EntityId, ServerVehicle>();
  npcs = new Map<EntityId, ServerNpc>();
  projectiles = new Map<EntityId, ServerProjectile>();
  pickups = new Map<EntityId, ServerPickup>();
  readonly destr = new Map<number, number>();
  events: GameEvent[] = [];
  private idSeq = DYNAMIC_ID_MIN;
  private queued = new Map<PlayerId, InputFrame[]>();

  constructor(opts: TestWorldOptions = {}) {
    const seed = opts.seed ?? 12345;
    const map = generateCity(seed);
    for (const ep of opts.extraProps ?? []) {
      map.props.push({ id: PROP_ID_MIN + map.props.length, kind: ep.kind, x: ep.x, y: ep.y, variant: 0 });
    }
    this.map = map;
    this.collider = new CityCollider(map);
    this.collider.hpOf = (id) => this.destr.get(id) ?? 0;
    this.rng = makeRng(seed ^ 0x5eed);
    destruction.initDestructibles(this);
    if (opts.vehicles) vehicles.spawnInitialVehicles(this);
    if (opts.npcs) npc.spawnInitialNpcs(this);
    else npc.clearNpcs(this);
  }

  nextId(): EntityId {
    return this.idSeq++;
  }
  emit(ev: GameEvent): void {
    this.events.push(ev);
  }
  setDestructibleHp(id: number, hp: number): void {
    this.destr.set(id, hp);
  }
  playersNear(x: number, y: number, r: number): ServerPlayer[] {
    return [...this.players.values()].filter((p) => p.life !== 'dead' && Math.hypot(p.x - x, p.y - y) <= r);
  }
  findFreeSpot(x: number, y: number, r: number): { x: number; y: number } {
    for (let ring = 0; ring < 12; ring++) {
      const n = ring === 0 ? 1 : ring * 8;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const px = x + Math.cos(a) * ring * 8;
        const py = y + Math.sin(a) * ring * 8;
        const res = this.collider.resolveCircle(px, py, r);
        if (Math.abs(res.x - px) < 0.01 && Math.abs(res.y - py) < 0.01) return { x: px, y: py };
      }
    }
    return this.collider.resolveCircle(x, y, r);
  }
  pickSpawnPoint(): { x: number; y: number } {
    const s = this.map.spawns[Math.floor(this.rng() * this.map.spawns.length)];
    return this.findFreeSpot(s.x, s.y, PLAYER_RADIUS);
  }

  addPlayer(id: PlayerId, x?: number, y?: number): ServerPlayer {
    const p: ServerPlayer = {
      id, name: id, color: this.players.size % PLAYER_COLORS.length, x: 0, y: 0, vx: 0, vy: 0, aim: 0,
      hp: PLAYER_MAX_HP, life: 'alive', downHp: 0, downT: 0, respawnT: 0, protectT: 0, stamina: STAMINA_MAX,
      sprinting: false, dodgeT: 0, weapon: 'blaster', ammo: WEAPONS.blaster.mag, reloadT: 0, grenades: GRENADE.maxCharges,
      grenadeT: 0, vehicle: 0, seat: 0, reviveT: 0, healing: '', kills: 0, deaths: 0, revives: 0, chaos: 0, score: 0, special: '', specialAmmo: 0, dmgUp: 0, speedUp: 0, armor: 0, streak: 0, rampage: 0, host: false,
      input: { seq: 0, mx: 0, my: 0, aim: 0, b: 0, slot: 1 }, prevButtons: 0, dodgeCd: 0, dodgeDx: 0, dodgeDy: 0,
      fireCd: 0, meleeCd: 0, lastAttacker: '', lastAttackerAt: -999, scratch: {},
    };
    this.players.set(id, p);
    combat.respawnPlayer(this, p);
    if (x !== undefined && y !== undefined) {
      p.x = x;
      p.y = y;
      p.protectT = 0; // tests place players explicitly and want them vulnerable
    }
    return p;
  }

  /** Queue one input frame (edge bits apply only to that frame). */
  input(id: PlayerId, f: Partial<InputFrame>): void {
    const q = this.queued.get(id) ?? [];
    const prev = this.players.get(id)!.input;
    q.push({ seq: prev.seq + q.length + 1, mx: 0, my: 0, aim: prev.aim, b: 0, slot: prev.slot, ...f });
    this.queued.set(id, q);
  }
  /** Hold an input for n ticks (edge bits only on the first one). */
  hold(id: PlayerId, f: Partial<InputFrame>, n: number): void {
    for (let i = 0; i < n; i++) this.input(id, i === 0 ? f : { ...f, b: (f.b ?? 0) & ~EDGE_BITS });
  }

  step(dt = TICK_DT): void {
    this.tick++;
    this.time += dt;
    for (const p of this.players.values()) {
      p.prevButtons = p.input.b;
      const q = this.queued.get(p.id);
      const next = q && q.length ? q.shift()! : { ...p.input, b: p.input.b & ~EDGE_BITS };
      p.input = next;
    }
    for (const p of this.players.values()) vehicles.handleEnterExit(this, p);
    for (const p of this.players.values()) {
      if (p.vehicle !== 0 || p.life === 'dead') continue;
      stepCharacter(p, p.input, dt, this.collider, p.life === 'downed');
    }
    for (const p of this.players.values()) combat.updatePlayerActions(this, p, dt);
    vehicles.updateVehicles(this, dt);
    npc.updateNpcs(this, dt);
    combat.updateProjectiles(this, dt);
    destruction.updateDestruction(this, dt);
    combat.updateLife(this, dt);
    pickups.updatePickups(this, dt);
  }

  run(seconds: number): void {
    const n = Math.round(seconds / TICK_DT);
    for (let i = 0; i < n; i++) this.step();
  }

  ofType<T extends GameEvent['t']>(t: T): Extract<GameEvent, { t: T }>[] {
    return this.events.filter((e) => e.t === t) as Extract<GameEvent, { t: T }>[];
  }

  /** An open road spot: a w x h box (centred) with no alive static obstacles and no props at all. */
  openSpot(w = 120, h = 40, skip = 0): { x: number; y: number } {
    let found = 0;
    for (const r of this.map.roadsH) {
      if (r.b - r.a < 4) continue;
      const y = ((r.a + r.b) / 2) * 16;
      for (let x = 100; x < this.map.width - 100; x += 16) {
        const x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2;
        const anyBuilding = this.map.buildings.some((b) => b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0);
        const anyProp = this.map.props.some((p) => Math.abs(p.x - x) < w / 2 + PROP_SPECS[p.kind].radius && Math.abs(p.y - y) < h / 2 + PROP_SPECS[p.kind].radius);
        if (!anyBuilding && !anyProp) {
          if (found++ >= skip) return { x, y };
          x += w;
        }
      }
    }
    throw new Error('no open spot');
  }
}
