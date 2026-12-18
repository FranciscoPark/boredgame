// Socket, 30 Hz input sampling, local prediction + reconciliation, snapshot interpolation.
// Owner: agent "engine-net".
import type { RoundInfo } from '../../../shared/types.ts';
import { INTERP_DELAY_MS, TICK_DT, TICK_RATE, WS_PATH } from '../../../shared/constants.ts';
import { generateCity, type CityMap } from '../../../shared/map.ts';
import { normalizeMove, speedMulOf, stepCharacter, type CharacterMotion } from '../../../shared/movement.ts';
import { CityCollider, angleDiff } from '../../../shared/physics.ts';
import type { ClientMsg, GameEvent, MapResetMsg, ServerMsg, SnapshotMsg, WelcomeMsg } from '../../../shared/protocol.ts';
import {
  BTN,
  type InputFrame,
  type NpcState,
  type PlayerState,
  type ProjectileState,
  type VehicleState,
  type HeliState,
} from '../../../shared/types.ts';
import { controlsFromInput, stepVehicleMotion, type VehicleMotion } from '../../../shared/vehicleMotion.ts';
import { stepHeliMotion, type HeliMotion } from '../../../shared/heliMotion.ts';
import type { ConnectFn, InputIntent, JoinRequest, NetClient, RenderState } from '../contracts.ts';

const SNAP_ERROR_PX = 48;
const CORRECTION_TAU_MS = 45; // render offset decays ~95% in ~135 ms
const MAX_PENDING = 120;
const MAX_EVENT_QUEUE = 1000;
const PROJECTILE_EXTRAPOLATE_S = 0.15;
const ENTITY_EXTRAPOLATE_S = 0.08;

/** ws://host/ws (or wss) for the page this client was served from. */
export function defaultServerUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${WS_PATH}`;
}

interface Snap {
  t: number; // server seconds
  players: Map<string, PlayerState>;
  vehicles: Map<number, VehicleState>;
  npcs: Map<number, NpcState>;
  projectiles: Map<number, ProjectileState>;
  helis: Map<number, HeliState>;
}

type Pred =
  | { mode: 'none' }
  | { mode: 'foot'; m: CharacterMotion; downed: boolean }
  | { mode: 'vehicle'; v: VehicleMotion; vid: number }
  | { mode: 'heli'; h: HeliMotion; hid: number };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number) => a + angleDiff(a, b) * t;

function toMap<K, T extends { id: K }>(list: T[]): Map<K, T> {
  const m = new Map<K, T>();
  for (const e of list) m.set(e.id, e);
  return m;
}

function intentButtons(i: InputIntent): number {
  let b = 0;
  if (i.fire) b |= BTN.FIRE;
  if (i.sprint) b |= BTN.SPRINT;
  if (i.interact) b |= BTN.INTERACT;
  if (i.handbrake) b |= BTN.HANDBRAKE;
  return b;
}
function intentEdges(i: InputIntent): number {
  let b = 0;
  if (i.dodge) b |= BTN.DODGE;
  if (i.melee) b |= BTN.MELEE;
  if (i.grenade) b |= BTN.GRENADE;
  if (i.reload) b |= BTN.RELOAD;
  if (i.interactPressed) b |= BTN.INTERACT_PRESSED;
  if (i.horn) b |= BTN.HORN;
  return b;
}

class Client implements NetClient {
  readonly myId: string;
  readonly roomCode: string;
  readonly debug: boolean;
  map: CityMap;
  round: number;
  destr: Map<number, number>;
  pingMs = 0;
  connected = true;
  roundInfo: RoundInfo | null = null;

  private ws: WebSocket;
  private collider: CityCollider;
  private intent: InputIntent | null = null;
  private latchedEdges = 0;
  private inputTimer = 0;
  /** Diagnostics: send time per input seq, and the smoothed time until the server applied it (ms). */
  private sentAt = new Map<number, number>();
  inputDelayMs = 0;
  private latchedEmote = 0;
  private seq = 0;
  private pending: InputFrame[] = [];
  /** Predicted motion right after applying frame `seq` (for dodgeCd etc. on replay). */
  private history = new Map<number, CharacterMotion>();
  private pred: Pred = { mode: 'none' };
  private prevPos = { x: 0, y: 0, angle: 0 }; // predicted pose before the latest sample (render smoothing)
  private lastSampleAt = 0;
  private offX = 0;
  private offY = 0;
  private offA = 0;
  private lastRenderAt = 0;

  private snaps: Snap[] = [];
  private latest: SnapshotMsg | null = null;
  private clockOffset = 0; // serverMs - localMs
  private clockInit = false;

  private events: GameEvent[] = [];
  private destrChanges: [number, number, number][] = [];
  private resetCbs: ((map: CityMap) => void)[] = [];
  private discCbs: ((reason: string) => void)[] = [];
  private timers: ReturnType<typeof setInterval>[] = [];

  constructor(ws: WebSocket, w: WelcomeMsg) {
    this.ws = ws;
    this.myId = w.you;
    this.roomCode = w.code;
    this.debug = w.debug;
    this.round = w.round;
    this.map = generateCity(w.seed);
    this.destr = new Map(w.destr);
    this.collider = this.makeCollider();
    this.syncClock(w.serverTime, performance.now(), true);

    ws.onmessage = (e) => this.onMessage(e.data);
    ws.onclose = () => this.onClose('서버와의 연결이 끊어졌습니다.');
    ws.onerror = () => { /* close follows */ };
    // drift-free 30 Hz input clock: setInterval(33.3) really fires every 33 ms (30.3/s), faster than the
    // server consumes, which kept its queue full (~180 ms input delay)
    const period = 1000 / TICK_RATE;
    let next = performance.now() + period;
    const tickInput = () => {
      if (!this.connected) return;
      this.sample();
      next += period;
      const now = performance.now();
      if (next < now - period * 4) next = now + period; // after a stall (hidden tab), do not burst
      this.inputTimer = window.setTimeout(tickInput, Math.max(0, next - now));
    };
    this.inputTimer = window.setTimeout(tickInput, period);
    // hidden tab / lost focus: send a neutral frame at once so nothing keeps running or firing
    const neutral = () => {
      if (document.visibilityState === 'hidden' || !document.hasFocus()) {
        this.intent = this.intent ? { ...this.intent, mx: 0, my: 0, fire: false, sprint: false, interact: false, handbrake: false } : this.intent;
        this.latchedEdges = 0;
        this.sample();
      }
    };
    document.addEventListener('visibilitychange', neutral);
    window.addEventListener('blur', neutral);
    this.timers.push(setInterval(() => this.send({ type: 'ping', t: performance.now() }), 2000));
    this.send({ type: 'ping', t: performance.now() });
  }

  private makeCollider(): CityCollider {
    const c = new CityCollider(this.map);
    c.hpOf = (id) => this.destr.get(id) ?? 0;
    return c;
  }

  private send(msg: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private onClose(reason: string): void {
    if (!this.connected) return;
    this.connected = false;
    for (const t of this.timers) clearInterval(t);
    clearTimeout(this.inputTimer);
    this.timers = [];
    for (const cb of this.discCbs) {
      try { cb(reason); } catch (err) { console.error(err); }
    }
  }

  // ---------------- incoming ----------------

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let msg: ServerMsg;
    try { msg = JSON.parse(data) as ServerMsg; } catch { return; }
    switch (msg.type) {
      case 'snapshot': this.onSnapshot(msg); break;
      case 'mapReset': this.onReset(msg); break;
      case 'pong': this.pingMs = Math.max(0, performance.now() - msg.t); break;
      case 'error': console.warn('[net] server error', msg.code, msg.message); break;
      default: break;
    }
  }

  private syncClock(serverSec: number, nowMs: number, force: boolean): void {
    const sample = serverSec * 1000 - nowMs;
    if (force || !this.clockInit || Math.abs(sample - this.clockOffset) > 1000) {
      this.clockOffset = sample;
      this.clockInit = true;
      return;
    }
    // the least-delayed packets give the largest offset: follow them fast, drift down slowly
    const k = sample > this.clockOffset ? 0.25 : 0.02;
    this.clockOffset += (sample - this.clockOffset) * k;
  }

  private onSnapshot(s: SnapshotMsg): void {
    const now = performance.now();
    this.syncClock(s.time, now, false);
    this.latest = s;
    if (s.round) this.roundInfo = s.round;
    this.snaps.push({
      t: s.time,
      players: toMap(s.players),
      vehicles: toMap(s.vehicles),
      npcs: toMap(s.npcs),
      projectiles: toMap(s.projectiles),
      helis: toMap(s.helis ?? []),
    });
    // keep ~1.5 s of history
    while (this.snaps.length > 3 && this.snaps[0].t < s.time - 1.5) this.snaps.shift();
    for (const ev of s.events) {
      if (ev.t === 'mapReset') continue; // a synthetic one was pushed when MapResetMsg arrived
      this.events.push(ev);
    }
    if (this.events.length > MAX_EVENT_QUEUE) this.events.splice(0, this.events.length - MAX_EVENT_QUEUE);
    for (const [id, hp] of s.destr) {
      const old = this.destr.get(id) ?? 0;
      this.destr.set(id, hp);
      this.destrChanges.push([id, hp, old]);
    }
    if (this.destrChanges.length > 20000) this.destrChanges.splice(0, this.destrChanges.length - 20000);
    this.reconcile(s);
  }

  private onReset(msg: MapResetMsg): void {
    this.map = generateCity(msg.seed);
    this.round = msg.round;
    this.destr = new Map(msg.destr);
    this.collider = this.makeCollider();
    this.destrChanges = [];
    this.snaps = [];
    this.latest = null;
    this.pred = { mode: 'none' };
    this.history.clear();
    this.offX = this.offY = this.offA = 0;
    this.events.push({ t: 'mapReset', by: msg.by });
    for (const cb of this.resetCbs) {
      try { cb(this.map); } catch (err) { console.error(err); }
    }
  }

  // ---------------- prediction ----------------

  private currentPose(): { x: number; y: number; angle: number } | null {
    const p = this.pred;
    if (p.mode === 'foot') return { x: p.m.x, y: p.m.y, angle: 0 };
    if (p.mode === 'vehicle') return { x: p.v.x, y: p.v.y, angle: p.v.angle };
    if (p.mode === 'heli') return { x: p.h.x, y: p.h.y, angle: p.h.angle };
    return null;
  }

  /** Reconciliation stats (diagnostics): snapshots compared, corrections above 0.5 px, largest, total px. */
  readonly recon = { n: 0, over05: 0, max: 0, sum: 0 };

  private reconcile(s: SnapshotMsg): void {
    const sent = this.sentAt.get(s.ack);
    if (sent !== undefined) {
      const d = performance.now() - sent;
      this.inputDelayMs = this.inputDelayMs ? this.inputDelayMs * 0.9 + d * 0.1 : d;
    }
    const me = s.players.find((p) => p.id === this.myId);
    // drop acknowledged frames
    while (this.pending.length && this.pending[0].seq <= s.ack) this.pending.shift();
    for (const k of this.history.keys()) if (k < s.ack) this.history.delete(k);

    const before = this.currentPose();
    const beforeMode = this.pred.mode;
    const beforeVid = this.pred.mode === 'vehicle' ? this.pred.vid : this.pred.mode === 'heli' ? this.pred.hid : 0;

    if (!me || me.life === 'dead' || me.carried || (me.lift ?? 0) > 0) {
      // dead, hanging from a claw or falling: the server moves me
      this.pred = { mode: 'none' };
    } else if (me.heli) {
      // flying the claw helicopter: predict it like a vehicle (shared flight code)
      const hs = (s.helis ?? []).find((x) => x.id === me.heli);
      if (hs && hs.crash <= 0 && hs.pilot === me.id) {
        const hm: HeliMotion = { x: hs.x, y: hs.y, vx: hs.vx, vy: hs.vy, angle: hs.angle, load: hs.load, alt: hs.alt };
        for (const f of this.pending) stepHeliMotion(hm, f, TICK_DT, this.map.width, this.map.height);
        this.pred = { mode: 'heli', h: hm, hid: hs.id };
      } else {
        this.pred = { mode: 'none' };
      }
    } else if (me.vehicle !== 0) {
      const v = s.vehicles.find((x) => x.id === me.vehicle);
      if (me.seat === 0 && v && v.cond !== 'wreck') {
        // weather grip: the exact value the server steps with (RoundInfo.weather)
        const vm: VehicleMotion = { kind: v.kind, x: v.x, y: v.y, angle: v.angle, vx: v.vx, vy: v.vy, steer: v.steer, skid: v.skid, air: v.air ?? 0, spin: v.spin ?? 0, grip: this.roundInfo?.weather?.vgrip ?? 1 };
        for (const f of this.pending) stepVehicleMotion(vm, controlsFromInput(f), TICK_DT, this.collider);
        this.pred = { mode: 'vehicle', v: vm, vid: v.id };
      } else {
        this.pred = { mode: 'none' };
      }
    } else {
      const h = this.history.get(s.ack);
      const prevM = this.pred.mode === 'foot' ? this.pred.m : null;
      const m: CharacterMotion = {
        x: me.x, y: me.y, vx: me.vx, vy: me.vy, stamina: me.stamina, sprinting: me.sprinting, dodgeT: me.dodgeT,
        dodgeCd: h?.dodgeCd ?? prevM?.dodgeCd ?? 0,
        dodgeDx: h?.dodgeDx ?? prevM?.dodgeDx ?? 0,
        dodgeDy: h?.dodgeDy ?? prevM?.dodgeDy ?? 0,
        regenWait: h?.regenWait ?? 0,
        speedMul: speedMulOf(me.speedUp ?? 0, me.rampage ?? 0),
        air: me.air ?? 0,
        grip: this.roundInfo?.weather?.grip ?? 1,
      };
      const downed = me.life === 'downed';
      for (const f of this.pending) stepCharacter(m, f, TICK_DT, this.collider, downed);
      this.pred = { mode: 'foot', m, downed };
    }

    const after = this.currentPose();
    const sameBody = beforeMode === this.pred.mode && (this.pred.mode === 'vehicle' ? this.pred.vid === beforeVid : this.pred.mode === 'heli' ? this.pred.hid === beforeVid : true);
    if (before && after && sameBody) {
      const ex = before.x - after.x;
      const ey = before.y - after.y;
      const err = Math.hypot(ex, ey);
      this.recon.n++;
      if (err > 0.5) this.recon.over05++;
      if (err > this.recon.max) this.recon.max = err;
      this.recon.sum += err;
      if (Math.hypot(ex + this.offX, ey + this.offY) > SNAP_ERROR_PX) {
        this.offX = this.offY = this.offA = 0;
        this.prevPos = { ...after };
      } else {
        this.offX += ex;
        this.offY += ey;
        const ea = angleDiff(after.angle, before.angle);
        this.offA += ea;
        this.prevPos = { x: this.prevPos.x - ex, y: this.prevPos.y - ey, angle: this.prevPos.angle - ea };
      }
    } else {
      this.offX = this.offY = this.offA = 0;
      if (after) this.prevPos = { ...after };
    }
  }

  private sample(): void {
    if (!this.connected) return;
    const i = this.intent;
    const mv = normalizeMove(i?.mx ?? 0, i?.my ?? 0);
    const aim = i && Number.isFinite(i.aim) ? i.aim : 0;
    const f: InputFrame = {
      seq: ++this.seq,
      mx: mv.mx,
      my: mv.my,
      aim,
      b: (i ? intentButtons(i) : 0) | this.latchedEdges,
      slot: i && i.slot >= 1 && i.slot <= 3 ? Math.round(i.slot) : 1,
      ...(this.latchedEmote ? { emote: this.latchedEmote } : {}),
    };
    if (this.latchedEmote) f.b |= BTN.EMOTE;
    this.latchedEdges = 0;
    this.latchedEmote = 0;
    this.send({ type: 'input', frames: [f] });
    this.sentAt.set(f.seq, performance.now());
    if (this.sentAt.size > 300) this.sentAt.delete(this.sentAt.keys().next().value as number);
    this.pending.push(f);
    if (this.pending.length > MAX_PENDING) this.pending.shift();

    // advance the prediction by one tick
    const pose = this.currentPose();
    if (pose) this.prevPos = pose;
    const p = this.pred;
    if (p.mode === 'foot') {
      p.m.grip = this.roundInfo?.weather?.grip ?? 1;
      stepCharacter(p.m, f, TICK_DT, this.collider, p.downed);
      this.history.set(f.seq, { ...p.m });
      if (this.history.size > MAX_PENDING * 2) {
        const first = this.history.keys().next().value;
        if (first !== undefined) this.history.delete(first);
      }
    } else if (p.mode === 'vehicle') {
      p.v.grip = this.roundInfo?.weather?.vgrip ?? 1;
      stepVehicleMotion(p.v, controlsFromInput(f), TICK_DT, this.collider);
    } else if (p.mode === 'heli') {
      stepHeliMotion(p.h, f, TICK_DT, this.map.width, this.map.height);
    }
    this.lastSampleAt = performance.now();
  }

  // ---------------- NetClient API ----------------

  setIntent(intent: InputIntent): void {
    this.intent = intent;
    this.latchedEdges |= intentEdges(intent);
    if (intent.emote) this.latchedEmote = intent.emote;
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  drainDestrChanges(): [number, number, number][] {
    const d = this.destrChanges;
    this.destrChanges = [];
    return d;
  }

  onMapReset(cb: (map: CityMap) => void): void { this.resetCbs.push(cb); }
  onDisconnect(cb: (reason: string) => void): void { this.discCbs.push(cb); }
  resetMap(): void { this.send({ type: 'cmd', cmd: 'resetMap' }); }
  newMatch(): void { this.send({ type: 'cmd', cmd: 'newMatch' }); }
  debug_(op: Record<string, unknown>): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ ...op, type: 'debug' }));
  }

  getRenderState(nowMs: number): RenderState {
    const dtMs = this.lastRenderAt ? Math.max(0, Math.min(250, nowMs - this.lastRenderAt)) : 0;
    this.lastRenderAt = nowMs;
    const decay = Math.exp(-dtMs / CORRECTION_TAU_MS);
    this.offX *= decay;
    this.offY *= decay;
    this.offA *= decay;
    if (Math.abs(this.offX) < 0.01) this.offX = 0;
    if (Math.abs(this.offY) < 0.01) this.offY = 0;

    const renderT = (nowMs + this.clockOffset - INTERP_DELAY_MS) / 1000;
    const empty: RenderState = { serverTime: renderT, me: null, players: [], vehicles: [], npcs: [], projectiles: [], pickups: [], vaults: [], helis: [] };
    if (!this.snaps.length || !this.latest) return empty;

    // bracket snapshots
    const snaps = this.snaps;
    let a = snaps[0];
    let b = snaps[0];
    if (renderT >= snaps[snaps.length - 1].t) {
      a = b = snaps[snaps.length - 1];
    } else if (renderT > snaps[0].t) {
      for (let k = snaps.length - 1; k > 0; k--) {
        if (snaps[k - 1].t <= renderT) { a = snaps[k - 1]; b = snaps[k]; break; }
      }
    }
    const span = b.t - a.t;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderT - a.t) / span)) : 0;
    const ahead = a === b ? Math.max(0, renderT - b.t) : 0; // seconds past the newest snapshot

    // players
    const latestPlayers = toMap(this.latest.players);
    const players: PlayerState[] = [];
    let me: PlayerState | null = null;
    for (const [id, pb] of b.players) {
      if (id === this.myId) continue;
      const pa = a.players.get(id);
      const e = Math.min(ahead, ENTITY_EXTRAPOLATE_S);
      if (pa && pa !== pb) players.push({ ...pb, x: lerp(pa.x, pb.x, t), y: lerp(pa.y, pb.y, t), aim: lerpAngle(pa.aim, pb.aim, t) });
      else players.push(e > 0 ? { ...pb, x: pb.x + pb.vx * e, y: pb.y + pb.vy * e } : pb);
    }

    // vehicles
    const vehicles: VehicleState[] = [];
    for (const [id, vb] of b.vehicles) {
      const va = a.vehicles.get(id);
      const e = Math.min(ahead, ENTITY_EXTRAPOLATE_S);
      if (va && va !== vb) vehicles.push({ ...vb, x: lerp(va.x, vb.x, t), y: lerp(va.y, vb.y, t), angle: lerpAngle(va.angle, vb.angle, t), steer: lerp(va.steer, vb.steer, t) });
      else vehicles.push(e > 0 ? { ...vb, x: vb.x + vb.vx * e, y: vb.y + vb.vy * e } : vb);
    }

    // claw helicopters (mine is predicted below)
    const helis: HeliState[] = [];
    for (const [id, hb] of b.helis) {
      const ha = a.helis.get(id);
      if (ha && ha !== hb) helis.push({ ...hb, x: lerp(ha.x, hb.x, t), y: lerp(ha.y, hb.y, t), angle: lerpAngle(ha.angle, hb.angle, t), alt: lerp(ha.alt, hb.alt, t), claw: lerp(ha.claw, hb.claw, t) });
      else helis.push(hb);
    }

    // me
    const meServer = latestPlayers.get(this.myId);
    if (meServer) {
      const alpha = Math.max(0, Math.min(1, (nowMs - this.lastSampleAt) / (1000 / TICK_RATE)));
      const aim = this.intent && Number.isFinite(this.intent.aim) ? this.intent.aim : meServer.aim;
      const p = this.pred;
      if (p.mode === 'foot') {
        me = {
          ...meServer,
          x: lerp(this.prevPos.x, p.m.x, alpha) + this.offX,
          y: lerp(this.prevPos.y, p.m.y, alpha) + this.offY,
          vx: p.m.vx, vy: p.m.vy, stamina: p.m.stamina, sprinting: p.m.sprinting, dodgeT: p.m.dodgeT, aim,
        };
      } else if (p.mode === 'vehicle') {
        const x = lerp(this.prevPos.x, p.v.x, alpha) + this.offX;
        const y = lerp(this.prevPos.y, p.v.y, alpha) + this.offY;
        const angle = lerpAngle(this.prevPos.angle, p.v.angle, alpha) + this.offA;
        me = { ...meServer, x, y, vx: p.v.vx, vy: p.v.vy, aim };
        const idx = vehicles.findIndex((v) => v.id === p.vid);
        const base = idx >= 0 ? vehicles[idx] : this.latest.vehicles.find((v) => v.id === p.vid);
        if (base) {
          const pv: VehicleState = { ...base, x, y, angle, vx: p.v.vx, vy: p.v.vy, steer: p.v.steer, skid: p.v.skid };
          if (idx >= 0) vehicles[idx] = pv;
          else vehicles.push(pv);
        }
      } else if (p.mode === 'heli') {
        const x = lerp(this.prevPos.x, p.h.x, alpha) + this.offX;
        const y = lerp(this.prevPos.y, p.h.y, alpha) + this.offY;
        const angle = lerpAngle(this.prevPos.angle, p.h.angle, alpha) + this.offA;
        me = { ...meServer, x, y, vx: p.h.vx, vy: p.h.vy, aim };
        const idx = helis.findIndex((q) => q.id === p.hid);
        const base = idx >= 0 ? helis[idx] : (this.latest.helis ?? []).find((q) => q.id === p.hid);
        if (base) {
          const ph: HeliState = { ...base, x, y, angle, vx: p.h.vx, vy: p.h.vy, alt: p.h.alt };
          if (idx >= 0) helis[idx] = ph;
          else helis.push(ph);
        }
      } else {
        // dead / passenger: server state (interpolated position)
        const pa = a.players.get(this.myId);
        const pb = b.players.get(this.myId);
        if (pa && pb) me = { ...meServer, x: lerp(pa.x, pb.x, t), y: lerp(pa.y, pb.y, t), aim };
        else me = { ...meServer, aim };
        if (meServer.vehicle !== 0) {
          const v = vehicles.find((x) => x.id === meServer.vehicle);
          if (v) { me.x = v.x; me.y = v.y; }
        }
      }
      players.push(me);
    }

    // npcs
    const npcs: NpcState[] = [];
    for (const [id, nb] of b.npcs) {
      const na = a.npcs.get(id);
      if (na && na !== nb) npcs.push({ ...nb, x: lerp(na.x, nb.x, t), y: lerp(na.y, nb.y, t), angle: lerpAngle(na.angle, nb.angle, t) });
      else npcs.push(nb);
    }

    // projectiles: interpolate; new ones are back-projected along their velocity; extrapolate briefly
    const projectiles: ProjectileState[] = [];
    for (const [id, qb] of b.projectiles) {
      const qa = a.projectiles.get(id);
      if (qa && qa !== qb) {
        projectiles.push({ ...qb, x: lerp(qa.x, qb.x, t), y: lerp(qa.y, qb.y, t), z: lerp(qa.z, qb.z, t) });
      } else if (a !== b) {
        const back = (1 - t) * span; // seconds between render time and b
        projectiles.push({ ...qb, x: qb.x - qb.vx * back, y: qb.y - qb.vy * back });
      } else {
        const e = Math.min(ahead, PROJECTILE_EXTRAPOLATE_S);
        projectiles.push(e > 0 ? { ...qb, x: qb.x + qb.vx * e, y: qb.y + qb.vy * e } : qb);
      }
    }

    return { serverTime: renderT, me, players, vehicles, npcs, projectiles, pickups: this.latest?.pickups ?? [], vaults: this.latest?.vaults ?? [], helis };
  }
}

export const connect: ConnectFn = (url: string, req: JoinRequest) =>
  new Promise<NetClient>((resolve, reject) => {
    let settled = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      reject(new Error('서버 주소가 올바르지 않습니다.'));
      return;
    }
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error(message));
    };
    const timeout = setTimeout(() => fail('서버 응답이 없습니다. 주소와 네트워크를 확인해 주세요.'), 8000);
    ws.onopen = () => {
      const hello: ClientMsg = { type: 'hello', name: req.name, action: req.action, ...(req.code ? { code: req.code } : {}) };
      ws.send(JSON.stringify(hello));
    };
    ws.onerror = () => fail('서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요.');
    ws.onclose = () => fail('서버와의 연결이 끊어졌습니다.');
    ws.onmessage = (e) => {
      if (settled || typeof e.data !== 'string') return;
      let msg: ServerMsg;
      try { msg = JSON.parse(e.data) as ServerMsg; } catch { return; }
      if (msg.type === 'error') {
        fail(msg.message || '접속에 실패했습니다.');
      } else if (msg.type === 'welcome') {
        settled = true;
        clearTimeout(timeout);
        resolve(new Client(ws, msg));
      }
    };
  });
