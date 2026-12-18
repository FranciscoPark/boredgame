// Rooms: codes, membership, host, per-room fixed-step loop, message validation.
// Owner: agent "engine-net".
import { performance } from 'node:perf_hooks';
import type { WebSocket } from 'ws';
import { MAX_PLAYERS, NAME_MAX, TICK_DT, TICK_RATE } from '../shared/constants.ts';
import type { DebugMsg, ErrorMsg, GameEvent, ServerMsg, WelcomeMsg } from '../shared/protocol.ts';
import type { InputFrame, PlayerId } from '../shared/types.ts';
import { log, logError } from './log.ts';
import { World, wrapAngle, type SnapshotParts } from './sim/World.ts';

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
// ---- server limits: generous for five friends (also through a tunnel, where everyone shares one IP),
// tight enough that idle sockets, room spam or a client that never reads cannot exhaust the host ----
export const LIMITS: Record<'maxRooms' | 'maxConnPerIp' | 'maxConnTotal' | 'helloTimeoutMs' | 'heartbeatMs' | 'resetCooldownMs' | 'dropBacklogBytes' | 'maxSeqJump' | 'maxDebugVehicles', number> = {
  maxRooms: 50,
  maxConnPerIp: 16,
  maxConnTotal: 200,
  helloTimeoutMs: 10_000, // a socket that never says hello is closed
  heartbeatMs: 10_000, // ws ping; a socket that misses one pong is dropped (~20 s)
  resetCooldownMs: 5_000, // host map resets
  dropBacklogBytes: 4 * 1024 * 1024, // a socket this far behind is dropped
  maxSeqJump: 10_000, // input seq may not leap ahead (a huge seq would lock the client out)
  maxDebugVehicles: 40,
};

/** True for loopback addresses (debug ops are only accepted from the host machine). */
export function isLoopback(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost' || ip.startsWith('127.');
}

/** Bytes queued on a socket above which it skips snapshots / broadcasts. */
const SEND_BACKLOG = 256 * 1024;
const MISSED_EVENTS_MAX = 2000;
const KNOWN_BTN_MASK = 2047; // all BTN bits (incl. EMOTE)
const MAX_FRAMES_PER_MSG = 8;
const EMPTY_ROOM_TTL_MS = 30_000;
const MAX_CATCHUP_STEPS = 5;
// token bucket: sustained msgs/s and burst
const RATE_PER_SEC = 90;
const RATE_BURST = 120;

const ERR_TEXT: Record<ErrorMsg['code'], string> = {
  room_full: '방이 가득 찼습니다 (최대 5명).',
  room_not_found: '그런 방 코드가 없습니다. 코드를 확인해 주세요.',
  bad_name: '이름을 입력해 주세요.',
  bad_message: '잘못된 요청입니다.',
  server_busy: '서버가 가득 찼습니다. 잠시 뒤에 다시 시도해 주세요.',
};

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // strip control / format characters, collapse whitespace
  const s = raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, NAME_MAX).join('').trim();
}

export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  for (let i = 2; i < 100; i++) {
    const suf = String(i);
    const base = Array.from(name).slice(0, NAME_MAX - suf.length).join('');
    const cand = base + suf;
    if (!taken.has(cand)) return cand;
  }
  return name.slice(0, NAME_MAX - 3) + Math.floor(Math.random() * 900 + 100);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate one input frame against the last accepted seq. Returns null if it must be dropped. */
export function sanitizeFrame(raw: unknown, lastSeq: number): InputFrame | null {
  if (!isObj(raw)) return null;
  const seq = raw.seq;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq <= lastSeq || seq - lastSeq > LIMITS.maxSeqJump) return null;
  if (!fin(raw.mx) || !fin(raw.my)) return null;
  let mx = Math.max(-1, Math.min(1, raw.mx));
  let my = Math.max(-1, Math.min(1, raw.my));
  const l = Math.hypot(mx, my);
  if (l > 1) { mx /= l; my /= l; }
  const aim = fin(raw.aim) ? wrapAngle(raw.aim) : 0;
  const b = fin(raw.b) ? (Math.trunc(raw.b) & KNOWN_BTN_MASK) : 0;
  let slot = fin(raw.slot) ? Math.round(raw.slot) : 1;
  if (slot < 1 || slot > 3) slot = 1;
  const emote = fin(raw.emote) && raw.emote >= 1 && raw.emote <= 4 ? Math.round(raw.emote) : 0;
  return { seq, mx, my, aim, b, slot, ...(emote ? { emote } : {}) };
}

interface Client {
  ws: WebSocket;
  ip: string;
  pid: PlayerId | '';
  room: Room | null;
  lastSeq: number;
  tokens: number;
  tokenAt: number;
  dropped: number;
  /** Events of snapshots this client skipped (backed-up socket); sent with the next one it gets. */
  missed: GameEvent[];
  lagging: boolean;
  /** Broadcasts (e.g. mapReset) held back while the socket was backed up; sent before its next snapshot. */
  held: string[];
  alive: boolean;
}

export class Room {
  readonly code: string;
  readonly world: World;
  readonly clients = new Map<PlayerId, Client>();
  hostId: PlayerId | '' = '';
  lastResetAt = -Infinity;
  private timer: NodeJS.Timeout | null = null;
  private last = 0;
  private acc = 0;
  emptyTimer: NodeJS.Timeout | null = null;
  private mgr: RoomManager;

  constructor(code: string, mgr: RoomManager) {
    this.code = code;
    this.mgr = mgr;
    this.world = new World({ debug: mgr.debug, label: code });
    this.last = performance.now();
    this.schedule();
  }

  private schedule(): void {
    const period = 1000 / TICK_RATE;
    const wait = Math.max(1, Math.min(period, period - this.acc));
    this.timer = setTimeout(() => this.loop(), wait);
  }

  private loop(): void {
    const now = performance.now();
    this.acc += now - this.last;
    this.last = now;
    const period = 1000 / TICK_RATE;
    let steps = 0;
    while (this.acc >= period && steps < MAX_CATCHUP_STEPS) {
      this.acc -= period;
      steps++;
      try {
        if (this.clients.size === 0) continue; // nobody here: do not simulate an empty room
        const snap = this.world.step(TICK_DT);
        if (snap) this.sendSnapshot(snap);
        if (this.world.autoResetPending) this.broadcast(this.world.reset(''));
      } catch (err) {
        logError(`[room ${this.code}] tick failed`, err);
      }
    }
    if (this.acc >= period) this.acc = this.acc % period; // too far behind: drop the backlog
    if (this.timer !== null) this.schedule();
  }

  private sendSnapshot(snap: SnapshotParts): void {
    for (const [pid, c] of this.clients) {
      if (c.ws.readyState !== c.ws.OPEN) continue;
      // a badly backed-up socket (slow link) skips this snapshot, but keeps its events and gets every
      // destructible's hp with the next one, so it does not stay out of sync for the round
      if (c.ws.bufferedAmount > LIMITS.dropBacklogBytes) {
        log(`[room ${this.code}] dropping ${pid}: ${Math.round(c.ws.bufferedAmount / 1024)} KB unsent`);
        c.ws.terminate();
        continue;
      }
      if (c.ws.bufferedAmount > SEND_BACKLOG) {
        c.lagging = true;
        c.missed.push(...snap.body.events);
        if (c.missed.length > MISSED_EVENTS_MAX) c.missed.splice(0, c.missed.length - MISSED_EVENTS_MAX);
        continue;
      }
      for (const m of c.held) c.ws.send(m);
      c.held = [];
      if (c.lagging) {
        c.ws.send(this.world.catchUpSnapshot(snap, this.world.ackOf(pid), c.missed));
        c.missed = [];
        c.lagging = false;
      } else c.ws.send(snap.head + this.world.ackOf(pid) + snap.tail);
    }
  }

  broadcast(msg: ServerMsg): void {
    const s = JSON.stringify(msg);
    for (const c of this.clients.values()) {
      if (c.ws.readyState !== c.ws.OPEN) continue;
      // like snapshots: do not pile onto a socket that is not reading; hold it for its next send
      if (c.ws.bufferedAmount > SEND_BACKLOG) {
        if (c.held.length < 8) c.held.push(s);
        c.lagging = true;
      } else c.ws.send(s);
    }
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
  }

  join(c: Client, name: string): void {
    if (this.emptyTimer) { clearTimeout(this.emptyTimer); this.emptyTimer = null; }
    const p = this.world.addPlayer(name);
    c.pid = p.id;
    c.room = this;
    c.lastSeq = 0;
    this.clients.set(p.id, c);
    if (!this.hostId) {
      this.hostId = p.id;
      this.world.setHost(p.id, false);
    }
    const welcome: WelcomeMsg = {
      type: 'welcome', you: p.id, code: this.code, seed: this.world.seed, round: this.world.round,
      destr: this.world.destrList(), serverTime: Math.round(this.world.time * 1000) / 1000, debug: this.world.debug,
    };
    c.ws.send(JSON.stringify(welcome));
    log(`[room ${this.code}] join ${p.id} "${name}" from ${c.ip} (${this.clients.size}/${MAX_PLAYERS})${this.hostId === p.id ? ' [host]' : ''}`);
  }

  leave(c: Client): void {
    if (!c.pid) return;
    const pid = c.pid;
    const name = this.world.players.get(pid)?.name ?? '?';
    this.clients.delete(pid);
    this.world.removePlayer(pid);
    c.pid = '';
    c.room = null;
    log(`[room ${this.code}] leave ${pid} "${name}" (${this.clients.size}/${MAX_PLAYERS})`);
    if (this.hostId === pid) {
      const next = this.clients.keys().next();
      this.hostId = next.done ? '' : next.value;
      if (this.hostId) {
        this.world.setHost(this.hostId, true);
        log(`[room ${this.code}] host -> ${this.hostId}`);
      }
    }
    if (this.clients.size === 0) {
      this.emptyTimer = setTimeout(() => this.mgr.deleteRoom(this.code), EMPTY_ROOM_TTL_MS);
      this.emptyTimer.unref?.();
    }
  }

  names(): Set<string> {
    return new Set([...this.world.players.values()].map((p) => p.name));
  }
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  readonly debug: boolean;

  constructor(debug: boolean) {
    this.debug = debug;
  }

  private newCode(): string {
    for (;;) {
      let s = '';
      for (let i = 0; i < 4; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      if (!this.rooms.has(s)) return s;
    }
  }

  deleteRoom(code: string): void {
    const r = this.rooms.get(code);
    if (!r || r.clients.size > 0) return;
    r.stop();
    this.rooms.delete(code);
    log(`[room ${code}] deleted (empty)`);
  }

  shutdown(): void {
    for (const r of this.rooms.values()) r.stop();
    this.rooms.clear();
  }

  /** Attach a freshly upgraded socket. */
  private conns = new Map<string, number>();
  private total = 0;

  /** Called before the upgrade: refuse when this IP or the whole server already has too many sockets. */
  canAccept(ip: string): boolean {
    return this.total < LIMITS.maxConnTotal && (this.conns.get(ip) ?? 0) < LIMITS.maxConnPerIp;
  }

  handleConnection(ws: WebSocket, ip: string): void {
    this.total++;
    this.conns.set(ip, (this.conns.get(ip) ?? 0) + 1);
    const helloTimer = setTimeout(() => {
      if (!c.pid) ws.close(4001, 'no hello');
    }, LIMITS.helloTimeoutMs);
    // heartbeat: a device that vanished (wifi off) frees its seat within ~20 s
    ws.on('pong', () => (c.alive = true));
    const beat = setInterval(() => {
      if (!c.alive) {
        ws.terminate();
        return;
      }
      c.alive = false;
      try {
        ws.ping();
      } catch {
        /* closing */
      }
    }, LIMITS.heartbeatMs);
    const c: Client = { ws, ip, pid: '', room: null, lastSeq: 0, tokens: RATE_BURST, tokenAt: performance.now(), dropped: 0, missed: [], lagging: false, held: [], alive: true };
    ws.on('message', (data, isBinary) => {
      try {
        this.onMessage(c, data, isBinary);
      } catch (err) {
        logError(`message handler failed (${c.pid || ip})`, err);
      }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      clearInterval(beat);
      this.total--;
      const n = (this.conns.get(ip) ?? 1) - 1;
      if (n <= 0) this.conns.delete(ip);
      else this.conns.set(ip, n);
      try {
        if (c.room) c.room.leave(c);
      } catch (err) {
        logError('leave failed', err);
      }
    });
    ws.on('error', (err) => log(`socket error ${c.pid || ip}: ${err.message}`));
  }

  private sendError(c: Client, code: ErrorMsg['code'], close: boolean): void {
    const msg: ErrorMsg = { type: 'error', code, message: ERR_TEXT[code] };
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
    if (close) setTimeout(() => c.ws.close(4000, code), 50);
  }

  private takeToken(c: Client): boolean {
    const now = performance.now();
    c.tokens = Math.min(RATE_BURST, c.tokens + ((now - c.tokenAt) / 1000) * RATE_PER_SEC);
    c.tokenAt = now;
    if (c.tokens < 1) {
      if (c.dropped++ % 200 === 0) log(`rate limit: dropping messages from ${c.pid || c.ip}`);
      return false;
    }
    c.tokens -= 1;
    return true;
  }

  private onMessage(c: Client, data: unknown, isBinary: boolean): void {
    if (!this.takeToken(c)) return;
    if (isBinary) return;
    const text = Buffer.isBuffer(data) ? data.toString('utf8') : Array.isArray(data) ? Buffer.concat(data).toString('utf8') : data instanceof ArrayBuffer ? Buffer.from(data).toString('utf8') : '';
    if (text.length > 8192) return;
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!isObj(msg) || typeof msg.type !== 'string') return;

    if (msg.type === 'ping') {
      if (fin(msg.t) && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
      return;
    }

    const room = c.room;
    if (!room || !c.pid) {
      if (msg.type === 'hello') this.onHello(c, msg);
      return;
    }

    switch (msg.type) {
      case 'input': {
        const frames = msg.frames;
        if (!Array.isArray(frames) || frames.length === 0 || frames.length > MAX_FRAMES_PER_MSG) return;
        const ok: InputFrame[] = [];
        for (const raw of frames) {
          const f = sanitizeFrame(raw, c.lastSeq);
          if (!f) continue;
          c.lastSeq = f.seq;
          ok.push(f);
        }
        if (ok.length) room.world.queueInputs(c.pid, ok);
        return;
      }
      case 'cmd': {
        if (msg.cmd !== 'resetMap' && msg.cmd !== 'newMatch') return;
        if (room.hostId !== c.pid) {
          log(`[room ${room.code}] ${msg.cmd} from non-host ${c.pid} ignored`);
          return;
        }
        const now = performance.now();
        if (now - room.lastResetAt < LIMITS.resetCooldownMs) return;
        room.lastResetAt = now;
        room.broadcast(msg.cmd === 'newMatch' ? room.world.newMatch(c.pid) : room.world.reset(c.pid));
        return;
      }
      case 'debug': {
        if (!this.debug || typeof msg.op !== 'string') return;
        if (!isLoopback(c.ip)) return; // debug ops only from the host machine
        if (msg.op === 'spawnVehicle' && room.world.vehicles.size >= LIMITS.maxDebugVehicles) return;
        room.world.debugOp(c.pid, msg as unknown as DebugMsg);
        return;
      }
      default:
        return;
    }
  }

  private onHello(c: Client, msg: Record<string, unknown>): void {
    const action = msg.action;
    if (action !== 'create' && action !== 'join') return this.sendError(c, 'bad_message', true);
    let name = sanitizeName(msg.name);
    if (!name) return this.sendError(c, 'bad_name', true);
    let room: Room | undefined;
    if (action === 'join') {
      const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
      room = this.rooms.get(code);
      if (!room) return this.sendError(c, 'room_not_found', true);
      if (room.clients.size >= MAX_PLAYERS) return this.sendError(c, 'room_full', true);
    } else {
      if (this.rooms.size >= LIMITS.maxRooms) return this.sendError(c, 'server_busy', true);
      const code = this.newCode();
      room = new Room(code, this);
      this.rooms.set(code, room);
      log(`[room ${code}] created by "${name}" (${c.ip}), seed ${room.world.seed}`);
    }
    name = uniqueName(name, room.names());
    room.join(c, name);
  }
}
