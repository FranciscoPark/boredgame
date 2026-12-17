import { randomInt, randomUUID } from 'node:crypto';
import type { Ctx, GameEngine, GameResult } from '../src/core/engine.ts';
import { cleanText } from '../src/core/engine.ts';
import {
  type ChatLine,
  type ClientMsg,
  type DmLine,
  type ErrorCode,
  type RoomConfig,
  type RoomView,
  type SeatView,
  type ServerMsg,
  CHAT_KEEP,
  CHAT_MAX,
  DM_KEEP,
  DM_MAX,
  NAME_MAX,
  ROOM_CODE_ALPHABET,
  SPECTATOR_MAX,
  TIMER_OPTIONS,
} from '../src/core/protocol.ts';
import { type Random, seeded, shuffle } from '../src/core/random.ts';
import { serverRandom } from './random.ts';
import { RoomStore } from './store.ts';

/** One client connection, abstracted from the socket so rooms can be tested without a network. */
export interface Conn {
  send(msg: ServerMsg): void;
  /** Client address (for rate limits); absent in tests. */
  ip?: string;
}

export interface RoomOptions {
  /** Multiplies the turn timer and the away timeout (tests use a small value). Default 1. */
  timeScale: number;
  /** Multiplies every engine auto-step pause (reveal animations). 0 in unit tests. Default 1. */
  stepScale: number;
  /** Pause before a computer move, ms. */
  botDelayMs: number;
  /** An away player's decision is made by the computer after this many seconds (while someone else is connected). */
  awayTimeoutSec: number;
  /**
   * Deal every game, and draw every game's play order, from this seed (deterministic tests and
   * browser checks); node:crypto otherwise.
   */
  seed?: string;
  log?: (line: string) => void;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = { timeScale: 1, stepScale: 1, botDelayMs: 900, awayTimeoutSec: 20 };

/** A host who dropped keeps the host role this long before a connected player takes it over. */
export const HOST_GRACE_MS = 30000;
/** Chat: at most CHAT_BURST lines per CHAT_WINDOW_MS per player. */
export const CHAT_BURST = 5;
export const CHAT_WINDOW_MS = 10000;
/** Private messages: at most DM_BURST per DM_WINDOW_MS per player (all partners together). */
export const DM_BURST = 8;
export const DM_WINDOW_MS = 10000;

/** Names computer seats get, in order. */
export const BOT_NAMES = ['Robo', 'Bolt', 'Pixel', 'Gizmo', 'Sprocket', 'Widget', 'Nova', 'Echo', 'Byte', 'Dot'];

interface Seat {
  kind: 'human' | 'bot';
  name: string;
  token: string;
  /** Public id (SeatView.pid): private messages name players by it. Never the token. Empty for a computer seat. */
  pid: string;
  /** Short rejoin PIN: name + PIN reclaims the seat from any browser. */
  pin: string;
  conn: Conn | null;
  /** Human seat played by the computer (the host handed it over while the player is away). */
  botControl: boolean;
  /** Ready for a rematch (results screen). */
  ready: boolean;
  /** When the seat last lost its connection (ms), or null while connected. */
  awaySince: number | null;
  /** Recent chat times (rate limit); not persisted. */
  chats?: number[];
  /** Recent private message times (rate limit); not persisted. */
  dmTimes?: number[];
}

/**
 * Someone watching without a seat. A spectator gets the public view only (engine.view(state, -1)),
 * cannot play, and is told apart from a seat by its own token: a spectator token never matches a seat.
 */
interface Spectator {
  name: string;
  token: string;
  conn: Conn | null;
  /** Recent chat times (rate limit); not persisted. */
  chats?: number[];
}

export const SNAPSHOT_VERSION = 1;

/** What goes to disk for one room. Never sent to a client: it holds the full game state. */
export interface RoomSnapshot {
  v: 1;
  code: string;
  gameId: string;
  createdAt: number;
  lastActive: number;
  /** `pid` is absent in rooms saved before private messages. */
  seats: (Omit<Seat, 'conn' | 'awaySince' | 'chats' | 'dmTimes' | 'pid'> & { pid?: string })[];
  host: number;
  config: RoomConfig;
  state: unknown;
  gameNo: number;
  tally: { name: string; wins: number }[];
  /** The finished game's result was already counted in the tally. */
  counted: boolean;
  chat: ChatLine[];
  chatSeq: number;
  /** Spectators (name and token), so they come back as spectators after a host restart. */
  spectators?: { name: string; token: string }[];
  /** Private messages, every pair's together (oldest first), so a restart keeps the conversations. */
  dms?: DmLine[];
  dmSeq?: number;
}

function cleanName(raw: unknown, fallback: string): string {
  return cleanText(raw, NAME_MAX) || fallback;
}

export const newPin = () => String(randomInt(0, 10000)).padStart(4, '0');
/** A seat's public id: random, short, unrelated to its token. */
export const newPid = () => randomUUID().slice(0, 8);
/** The key of one conversation: both pids, in a fixed order. */
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export class Room {
  readonly code: string;
  readonly engine: GameEngine;
  private opts: RoomOptions;
  private seats: Seat[] = [];
  private conns = new Map<Conn, Seat>();
  private spectators: Spectator[] = [];
  private watching = new Map<Conn, Spectator>();
  private host: Seat | null = null;
  config: RoomConfig;
  /** The engine's full state; null in the lobby. Never sent to a client. */
  state: unknown = null;
  gameNo = 0;
  tally: { name: string; wins: number }[] = [];
  private counted = false;
  private chat: ChatLine[] = [];
  private chatSeq = 0;
  /** Private messages per pair of players (pairKey), each list capped at DM_KEEP. Never in a RoomView. */
  private dms = new Map<string, DmLine[]>();
  private dmSeq = 0;
  createdAt = Date.now();
  lastActive = Date.now();
  private random: Random;
  /**
   * Draws the play order at every start. node:crypto in a real room; with a seed, a stream of its
   * own, so a seed deals the same cards it always did and only the seating changes.
   */
  private orderRandom: Random;
  /** When each pending seat started waiting (ms): the base of its turn timer and computer pause. */
  private pendingSince = new Map<number, number>();
  /** The engine auto-step being waited for: state change number and when it runs. */
  private autoAt: { seq: number; at: number } | null = null;
  private stateSeq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the first human connected while nobody was: an away player's wait never counts from before. */
  private watchedSince = 0;
  /** Called whenever the last connected human leaves (the manager may expire the room). */
  onEmpty: (() => void) | null = null;
  /** Called after every change worth saving. */
  onChange: (() => void) | null = null;

  constructor(code: string, engine: GameEngine, opts: RoomOptions) {
    this.code = code;
    this.engine = engine;
    this.opts = opts;
    this.random = opts.seed ? seeded(`${opts.seed}-${code}`) : serverRandom;
    this.orderRandom = opts.seed ? seeded(`${opts.seed}-${code}-order`) : serverRandom;
    this.config = { players: Math.min(engine.maxPlayers, Math.max(engine.minPlayers, 4)), fillBots: false, timer: 0, options: { ...engine.options.defaults }, spectatorChat: true, dm: engine.privateMessages !== false };
  }

  get phase(): RoomView['phase'] {
    if (this.state === null) return 'lobby';
    return this.result() ? 'over' : 'playing';
  }

  private result(): GameResult | null {
    return this.state === null ? null : this.engine.result(this.state);
  }

  connectedHumans(): number {
    return this.seats.filter((s) => s.kind === 'human' && s.conn).length;
  }

  private ctx(): Ctx {
    return { random: this.random, now: Date.now() };
  }

  private fail(conn: Conn, code: ErrorCode, message: string, params?: Record<string, string | number>) {
    conn.send({ t: 'error', code, message, params });
  }

  /* ---------------------------------------------------------------- joining */

  /** A human seat by name + PIN (for rejoining from another device), or -1. */
  seatByPin(name: unknown, pin: unknown): number {
    if (typeof name !== 'string' || typeof pin !== 'string') return -1;
    return this.seats.findIndex((s) => s.kind === 'human' && sameName(s.name, name) && s.pin === pin.trim());
  }

  tokenOf(seat: number): string | null {
    return this.seats[seat]?.token ?? null;
  }

  hasToken(token: unknown): boolean {
    return typeof token === 'string' && this.seats.some((s) => s.kind === 'human' && s.token === token);
  }

  /** Seat a new player (lobby only) or re-attach a returning one by token; with `watch`, a spectator instead. */
  join(conn: Conn, rawName: unknown, token?: unknown, watch = false): void {
    if (watch) return this.watch(conn, rawName, token);
    // A socket that was watching and now asks for a seat stops watching first.
    if (this.watching.has(conn)) this.dropSpectator(conn);
    this.lastActive = Date.now();
    if (this.connectedHumans() === 0) this.watchedSince = Date.now();
    const existing = typeof token === 'string' ? this.seats.find((s) => s.kind === 'human' && s.token === token) : undefined;
    if (existing) {
      if (existing.conn && existing.conn !== conn) {
        this.fail(existing.conn, 'replaced', 'This seat was opened in another window or tab.');
        this.conns.delete(existing.conn);
      }
      existing.conn = conn;
      existing.awaySince = null;
      // A seat the computer is playing stays with it until the player takes it back (Reclaim).
      this.conns.set(conn, existing);
      this.ensureHost(existing);
      conn.send({ t: 'joined', room: this.code, seat: this.seats.indexOf(existing), token: existing.token, pin: existing.pin });
      conn.send({ t: 'dms', lines: this.dmsOf(existing.pid) });
      this.log(`${existing.name} rejoined seat ${this.seats.indexOf(existing)}`);
      this.schedule();
      this.broadcast();
      return;
    }
    if (this.state !== null) {
      this.fail(conn, 'started', 'That game has already started. Enter your name and seat PIN to take your seat back.');
      return;
    }
    if (this.seats.length >= this.engine.maxPlayers) {
      this.fail(conn, 'full', `The room is full (${this.engine.maxPlayers} players).`, { max: this.engine.maxPlayers });
      return;
    }
    const seat: Seat = { kind: 'human', name: this.uniqueName(cleanName(rawName, `Player ${this.seats.length + 1}`)), token: randomUUID(), pid: this.freshPid(), pin: newPin(), conn, botControl: false, ready: false, awaySince: null };
    this.seats.push(seat);
    this.conns.set(conn, seat);
    this.ensureHost(seat);
    // More humans than seats: grow the table rather than turn a friend away.
    if (this.seats.length > this.config.players) this.config = { ...this.config, players: this.seats.length };
    conn.send({ t: 'joined', room: this.code, seat: this.seats.length - 1, token: seat.token, pin: seat.pin });
    conn.send({ t: 'dms', lines: [] });
    this.log(`${seat.name} joined (seat ${this.seats.length - 1})`);
    this.broadcast();
  }

  /** Come in as a spectator (any phase), or come back as the same spectator by its token. */
  private watch(conn: Conn, rawName: unknown, token?: unknown): void {
    this.lastActive = Date.now();
    if (this.conns.has(conn)) return this.fail(conn, 'bad', 'You already have a seat.');
    let sp = typeof token === 'string' ? this.spectators.find((x) => x.token === token) : undefined;
    if (sp) {
      if (sp.conn && sp.conn !== conn) {
        this.fail(sp.conn, 'replaced', 'You opened this room in another window or tab.');
        this.watching.delete(sp.conn);
      }
    } else {
      // Spectators who left without saying so make room for new ones.
      if (this.spectators.length >= SPECTATOR_MAX) this.spectators = this.spectators.filter((x) => x.conn);
      if (this.spectators.length >= SPECTATOR_MAX) return this.fail(conn, 'spectators-full', `This room already has ${SPECTATOR_MAX} spectators.`, { max: SPECTATOR_MAX });
      sp = { name: this.uniqueName(cleanName(rawName, 'Guest')), token: randomUUID(), conn: null };
      this.spectators.push(sp);
    }
    sp.conn = conn;
    this.watching.set(conn, sp);
    conn.send({ t: 'joined', room: this.code, seat: -1, token: sp.token, pin: '', spectator: true });
    this.log(`${sp.name} is watching`);
    this.broadcast();
  }

  /** A spectator's socket goes (left, or took a seat). */
  private dropSpectator(conn: Conn, forget = true): void {
    const sp = this.watching.get(conn);
    this.watching.delete(conn);
    if (!sp || sp.conn !== conn) return;
    sp.conn = null;
    if (forget) this.spectators = this.spectators.filter((x) => x !== sp);
  }

  /** Two friends called "Min" become "Min" and "Min 2", so the table, the spectators and the PIN rejoin can tell them apart. */
  private uniqueName(name: string): string {
    // Spectators who are gone (their token kept for a return) do not hold on to a name.
    const taken = (n: string) => this.seats.some((s) => sameName(s.name, n)) || this.spectators.some((s) => s.conn && sameName(s.name, n));
    if (!taken(name)) return name;
    for (let n = 2; ; n++) {
      const next = `${name.slice(0, NAME_MAX - String(n).length - 1)} ${n}`;
      if (!taken(next)) return next;
    }
  }

  /** Keep a connected host; a host away for longer than HOST_GRACE_MS hands the role to the next connected player. */
  private ensureHost(candidate?: Seat) {
    const h = this.host;
    if (h && (h.conn || Date.now() - (h.awaySince ?? 0) < HOST_GRACE_MS)) return;
    const next = candidate?.conn ? candidate : this.seats.find((s) => s.kind === 'human' && s.conn);
    if (next) this.host = next;
  }

  /** Socket closed. The seat (and its token) stays so the player can come back; so does a spectator's token. */
  disconnect(conn: Conn): void {
    if (this.watching.has(conn)) {
      this.dropSpectator(conn, false);
      return this.broadcast();
    }
    const seat = this.conns.get(conn);
    this.conns.delete(conn);
    if (!seat || seat.conn !== conn) return;
    seat.conn = null;
    seat.awaySince = Date.now();
    this.log(`${seat.name} disconnected`);
    if (this.host === seat) this.host = this.seats.find((s) => s.kind === 'human' && s.conn) ?? seat;
    this.schedule();
    this.broadcast();
    if (this.connectedHumans() === 0) this.onEmpty?.();
  }

  /** Explicit "leave": in the lobby the seat is freed; during a game it behaves like a disconnect. */
  leave(conn: Conn): void {
    if (this.watching.has(conn)) {
      this.dropSpectator(conn);
      return this.broadcast();
    }
    const seat = this.conns.get(conn);
    if (!seat) return;
    if (this.state === null) {
      this.conns.delete(conn);
      this.reseat(this.seats.filter((s) => s !== seat));
      if (this.host === seat) this.host = this.seats.find((s) => s.kind === 'human' && s.conn) ?? null;
      this.broadcast();
      if (this.connectedHumans() === 0) this.onEmpty?.();
      return;
    }
    this.disconnect(conn);
  }

  /* ---------------------------------------------------------------- messages */

  handle(conn: Conn, msg: ClientMsg): void {
    if (this.watching.has(conn)) return this.handleSpectator(conn, this.watching.get(conn)!, msg);
    const seat = this.conns.get(conn);
    if (!seat) return;
    this.lastActive = Date.now();
    this.ensureHost();
    const index = this.seats.indexOf(seat);
    const isHost = this.host === seat;
    const fail = (code: ErrorCode, message: string, params?: Record<string, string | number>) => this.fail(conn, code, message, params);

    switch (msg.t) {
      case 'config': {
        if (!isHost) return fail('host', 'Only the host can change the settings.');
        const c = (msg.config ?? {}) as Partial<RoomConfig>;
        const next = { ...this.config };
        if (typeof c.spectatorChat === 'boolean') next.spectatorChat = c.spectatorChat;
        if (typeof c.dm === 'boolean') next.dm = c.dm;
        // Spectator chat and private messages can be turned off or on during a game too; nothing else can.
        if (this.state !== null) {
          const live = ['spectatorChat', 'dm'];
          const keys = Object.keys(c);
          if (keys.length === 0 || keys.some((k) => !live.includes(k) || typeof c[k as keyof RoomConfig] !== 'boolean')) return fail('started', 'The game has already started.');
          this.config = next;
          return this.broadcast();
        }
        if (typeof c.players === 'number' && Number.isInteger(c.players)) next.players = Math.max(this.engine.minPlayers, this.seats.length, Math.min(this.engine.maxPlayers, c.players));
        if (typeof c.fillBots === 'boolean') next.fillBots = c.fillBots;
        if (typeof c.timer === 'number' && (TIMER_OPTIONS as readonly number[]).includes(c.timer)) next.timer = c.timer;
        if (c.options && typeof c.options === 'object') next.options = this.engine.options.sanitize({ ...next.options, ...c.options }, next.options as never, next.players);
        this.config = next;
        return this.broadcast();
      }
      case 'removeSeat': {
        if (!isHost) return fail('host', 'Only the host can remove players.');
        if (this.state !== null) return fail('started', 'Players cannot be removed during a game.');
        const target = this.seats[msg.seat];
        if (!target || target === seat) return fail('bad', 'No such player.');
        if (target.conn) {
          this.fail(target.conn, 'removed', 'The host removed you from the room.');
          this.conns.delete(target.conn);
        }
        this.reseat(this.seats.filter((s) => s !== target));
        return this.broadcast();
      }
      case 'start': {
        if (!isHost) return fail('host', 'Only the host can start the game.');
        if (this.state !== null) return fail('started', 'The game has already started.');
        if (this.startingPlayers() < this.engine.minPlayers) return fail('need-players', `This game needs at least ${this.engine.minPlayers} players.`, { min: this.engine.minPlayers });
        return this.startGame();
      }
      case 'rematch': {
        if (!isHost) return fail('host', 'Only the host can start a rematch.');
        if (this.phase !== 'over') return fail('not-over', 'The game is not over yet.');
        return this.startGame();
      }
      case 'lobby': {
        if (!isHost) return fail('host', 'Only the host can do that.');
        if (this.phase !== 'over') return fail('not-over', 'The game is not over yet.');
        this.state = null;
        // Computer seats are added again at the next start (fillBots); humans keep their seats.
        this.reseat(this.seats.filter((s) => s.kind === 'human'));
        for (const s of this.seats) {
          s.ready = false;
          s.botControl = false;
        }
        this.config = { ...this.config, players: Math.max(this.config.players, this.seats.length) };
        this.schedule();
        return this.broadcast();
      }
      case 'ready': {
        if (this.phase !== 'over') return fail('not-over', 'The game is not over yet.');
        seat.ready = !!msg.on;
        return this.broadcast();
      }
      case 'botSeat': {
        if (!isHost) return fail('host', 'Only the host can do that.');
        const target = this.seats[msg.seat];
        if (this.state === null || !target || target.kind !== 'human') return fail('bad', 'No such player.');
        if (msg.on && target.conn) return fail('connected', `${target.name} is still connected.`, { name: target.name });
        target.botControl = !!msg.on;
        this.log(`${target.name}'s seat ${msg.on ? 'handed to' : 'taken back from'} the computer`);
        this.pendingSince.delete(msg.seat);
        this.schedule();
        return this.broadcast();
      }
      case 'reclaim': {
        if (!seat.botControl) return;
        seat.botControl = false;
        this.pendingSince.delete(index);
        this.log(`${seat.name} took their seat back`);
        this.schedule();
        return this.broadcast();
      }
      case 'chat': {
        const text = cleanText(msg.text, CHAT_MAX);
        if (!text) return;
        const now = Date.now();
        const recent = (seat.chats ?? []).filter((t) => now - t < CHAT_WINDOW_MS);
        if (recent.length >= CHAT_BURST) {
          seat.chats = recent;
          return fail('rate-chat', 'Slow down a little.');
        }
        seat.chats = [...recent, now];
        this.chat = [...this.chat, { id: ++this.chatSeq, seat: index, name: seat.name, text, at: now }].slice(-CHAT_KEEP);
        return this.broadcast();
      }
      case 'dm':
        return this.privateMessage(conn, seat, msg.to, msg.text);
      case 'act': {
        if (this.state === null || this.phase !== 'playing') return fail('no-game', 'No game in progress.');
        if (seat.botControl) return fail('bot-seat', 'The computer is playing this seat. Take it back first.');
        if (this.autoAt || !this.engine.pending(this.state).includes(index)) return fail('not-pending', 'It is not your turn.');
        const out = this.engine.act(this.state, index, msg.action, this.ctx());
        if (!out.ok) return fail('illegal', `Not allowed: ${out.error}.`, { rule: out.error, ...(out.params ?? {}) });
        return this.changed(out.state, index);
      }
      case 'sit':
        return fail('bad', 'You already have a seat.');
      case 'create':
      case 'join':
        return fail('bad', 'You already have a seat.');
      case 'leave':
        return this.leave(conn);
      default:
        return fail('bad', 'Unknown message.');
    }
  }

  /** A spectator may chat (unless the host turned it off), take a free seat in the lobby, or leave. Nothing else. */
  private handleSpectator(conn: Conn, sp: Spectator, msg: ClientMsg): void {
    this.lastActive = Date.now();
    const fail = (code: ErrorCode, message: string, params?: Record<string, string | number>) => this.fail(conn, code, message, params);
    switch (msg.t) {
      case 'chat': {
        if (!this.config.spectatorChat) return fail('spectator-chat', 'The host turned spectator chat off.');
        const text = cleanText(msg.text, CHAT_MAX);
        if (!text) return;
        const now = Date.now();
        const recent = (sp.chats ?? []).filter((t) => now - t < CHAT_WINDOW_MS);
        if (recent.length >= CHAT_BURST) {
          sp.chats = recent;
          return fail('rate-chat', 'Slow down a little.');
        }
        sp.chats = [...recent, now];
        this.chat = [...this.chat, { id: ++this.chatSeq, seat: -1, name: sp.name, text, at: now, spectator: true }].slice(-CHAT_KEEP);
        return this.broadcast();
      }
      case 'sit': {
        if (this.state !== null) return fail('started', 'Seats can only be taken in the lobby, before the next game.');
        if (this.seats.length >= this.engine.maxPlayers) return fail('full', `The room is full (${this.engine.maxPlayers} players).`, { max: this.engine.maxPlayers });
        this.dropSpectator(conn);
        const seat: Seat = { kind: 'human', name: this.uniqueName(sp.name), token: randomUUID(), pid: this.freshPid(), pin: newPin(), conn, botControl: false, ready: false, awaySince: null };
        this.seats.push(seat);
        this.conns.set(conn, seat);
        this.ensureHost(seat);
        if (this.seats.length > this.config.players) this.config = { ...this.config, players: this.seats.length };
        conn.send({ t: 'joined', room: this.code, seat: this.seats.length - 1, token: seat.token, pin: seat.pin });
        conn.send({ t: 'dms', lines: [] });
        this.log(`${seat.name} stopped watching and took seat ${this.seats.length - 1}`);
        return this.broadcast();
      }
      case 'dm':
        return fail('dm-seat', 'Only seated players can send private messages.');
      case 'leave':
        return this.leave(conn);
      default:
        return fail('spectator', 'Spectators can watch and chat, not play.');
    }
  }

  /* ---------------------------------------------------------------- private messages */

  /**
   * A private message from one seated person to another. It goes to the two of them only (each
   * of their connections), never into a RoomView, the room chat, or another seat's messages.
   */
  private privateMessage(conn: Conn, from: Seat, to: unknown, raw: unknown): void {
    const fail = (code: ErrorCode, message: string) => this.fail(conn, code, message);
    if (!this.config.dm) return fail('dm-off', 'The host turned private messages off.');
    const target = typeof to === 'string' && to ? this.seats.find((s) => s.pid === to) : undefined;
    if (from.kind !== 'human' || !from.pid || !target || target === from || target.kind !== 'human') return fail('dm-to', 'That player cannot get private messages.');
    const text = cleanText(raw, DM_MAX);
    if (!text) return;
    const now = Date.now();
    const recent = (from.dmTimes ?? []).filter((t) => now - t < DM_WINDOW_MS);
    if (recent.length >= DM_BURST) {
      from.dmTimes = recent;
      return fail('rate-dm', 'Slow down a little.');
    }
    from.dmTimes = [...recent, now];
    const line: DmLine = { id: ++this.dmSeq, from: from.pid, to: target.pid, text, at: now };
    const key = pairKey(from.pid, target.pid);
    this.dms.set(key, [...(this.dms.get(key) ?? []), line].slice(-DM_KEEP));
    for (const s of new Set([from, target])) s.conn?.send({ t: 'dm', line });
    this.onChange?.();
  }

  /** Every private message `pid` sent or got, oldest first. */
  private dmsOf(pid: string): DmLine[] {
    if (!pid) return [];
    const out: DmLine[] = [];
    for (const lines of this.dms.values()) if (lines[0] && (lines[0].from === pid || lines[0].to === pid)) out.push(...lines);
    return out.sort((a, b) => a.id - b.id);
  }

  /** A seat that left the room for good takes its conversations with it (its pid is never reused). */
  private forgetDms(pid: string): void {
    if (!pid) return;
    for (const key of [...this.dms.keys()]) if (key.split('|').includes(pid)) this.dms.delete(key);
  }

  private freshPid(): string {
    let pid = newPid();
    while (this.seats.some((s) => s.pid === pid)) pid = newPid();
    return pid;
  }

  /* ---------------------------------------------------------------- game flow */

  startingPlayers(): number {
    return this.config.fillBots ? Math.max(this.config.players, this.seats.length) : this.seats.length;
  }

  private startGame(): void {
    // Freeze the seating, adding computer players to fill the table.
    const total = Math.min(this.engine.maxPlayers, this.startingPlayers());
    let b = this.seats.filter((s) => s.kind === 'bot').length;
    while (this.seats.length < total) {
      this.seats.push({ kind: 'bot', name: BOT_NAMES[b++ % BOT_NAMES.length], token: randomUUID(), pid: '', pin: '', conn: null, botControl: false, ready: false, awaySince: null });
    }
    // Every game, the first and every rematch, is played in a freshly drawn order. The room
    // reseats the players in that order (seat index = place in the play order), so the engine,
    // the seat strip, the colours and the seat numbers all follow it; who someone is (token, PIN,
    // name, host, computer control, wins) lives on the Seat and moves with them.
    this.reseat(shuffle(this.orderRandom, this.seats));
    for (const s of this.seats) s.ready = false;
    this.gameNo += 1;
    this.counted = false;
    this.pendingSince.clear();
    this.autoAt = null;
    const options = this.engine.options.sanitize(this.config.options, this.engine.options.defaults, this.seats.length);
    this.state = this.engine.setup(
      this.seats.map((s) => ({ name: s.name, isBot: s.kind === 'bot' })),
      options,
      this.ctx(),
    );
    this.stateSeq += 1;
    this.log(`game ${this.gameNo} started: ${this.seats.length} players, in order ${this.seats.map((s) => s.name).join(', ')}`);
    this.afterChange();
  }

  /**
   * Put the seats in a new order (or drop some, in the lobby). Everything that names a seat by
   * object (host, connections) follows by itself; the chat names seats by index, so its lines
   * are moved along with their sender (a sender who left keeps the name, without a seat).
   */
  private reseat(next: Seat[]): void {
    const before = this.seats;
    if (next.length === before.length && next.every((s, i) => s === before[i])) return;
    this.seats = next;
    for (const s of before) if (!next.includes(s)) this.forgetDms(s.pid);
    this.chat = this.chat.map((l) => {
      if (l.spectator || l.seat < 0) return l;
      const seat = before[l.seat] ? next.indexOf(before[l.seat]) : -1;
      return seat === l.seat ? l : { ...l, seat };
    });
  }

  /** A new state from a move by `seat` (or from the computer / an auto step when seat is -1). */
  private changed(state: unknown, seat: number): void {
    this.state = state;
    this.stateSeq += 1;
    // The seat that just moved starts a fresh wait if the game asks it again.
    if (seat >= 0) this.pendingSince.delete(seat);
    this.afterChange();
  }

  private afterChange(): void {
    const result = this.result();
    if (result && !this.counted) {
      this.counted = true;
      // A cooperative game has no winner over anyone: it does not add to the tally.
      for (const st of result.outcome?.kind === 'coop' ? [] : result.standings) {
        if (st.rank !== 1) continue;
        const name = this.seats[st.seat]?.name ?? '?';
        const row = this.tally.find((r) => r.name === name);
        if (row) row.wins += 1;
        else this.tally.push({ name, wins: 1 });
      }
      this.log(`game ${this.gameNo} over`);
    }
    this.schedule();
    this.broadcast();
  }

  /**
   * When each pending seat's wait runs out, ms (Infinity: no limit). Computer
   * seats wait botDelayMs; humans wait for the turn timer, and an away human
   * for awayTimeoutSec once someone else is connected.
   */
  private deadlines(now = Date.now()): Map<number, { at: number; clock: 'bot' | 'timer' | 'away' }> {
    const out = new Map<number, { at: number; clock: 'bot' | 'timer' | 'away' }>();
    if (this.state === null || this.autoAt || this.result()) return out;
    const scale = 1000 * this.opts.timeScale;
    for (const i of this.engine.pending(this.state)) {
      const s = this.seats[i];
      if (!s) continue;
      const since = this.pendingSince.get(i) ?? now;
      if (s.kind === 'bot' || s.botControl) {
        out.set(i, { at: since + this.opts.botDelayMs, clock: 'bot' });
        continue;
      }
      let best: { at: number; clock: 'timer' | 'away' } | null = null;
      if (this.config.timer > 0) best = { at: since + this.config.timer * scale, clock: 'timer' };
      if (!s.conn && this.connectedHumans() > 0) {
        const at = Math.max(since, s.awaySince ?? 0, this.watchedSince) + this.opts.awayTimeoutSec * scale;
        if (!best || at < best.at) best = { at, clock: 'away' };
      }
      if (best) out.set(i, best);
    }
    return out;
  }

  /** (Re)arm the room's single timer: the next auto step, computer move, turn timer or away timeout. */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const s = this.state;
    if (s === null || this.result()) {
      this.autoAt = null;
      return;
    }
    const now = Date.now();
    const delay = this.engine.autoStep?.delay(s) ?? null;
    if (delay !== null) {
      if (this.autoAt?.seq !== this.stateSeq) this.autoAt = { seq: this.stateSeq, at: now + delay * this.opts.stepScale };
      this.timer = setTimeout(() => this.runAutoStep(), Math.max(0, this.autoAt.at - now));
      return;
    }
    this.autoAt = null;
    const pending = new Set(this.engine.pending(s));
    for (const i of [...this.pendingSince.keys()]) if (!pending.has(i)) this.pendingSince.delete(i);
    for (const i of pending) if (!this.pendingSince.has(i)) this.pendingSince.set(i, now);
    const due = [...this.deadlines(now).values()].map((d) => d.at);
    if (due.length === 0) return;
    this.timer = setTimeout(() => this.runDue(), Math.max(0, Math.min(...due) - now));
  }

  private runAutoStep(): void {
    this.timer = null;
    if (this.state === null || !this.engine.autoStep) return;
    this.autoAt = null;
    this.changed(this.engine.autoStep.run(this.state, this.ctx()), -1);
  }

  /** The computer moves for every pending seat whose wait has run out. */
  private runDue(): void {
    this.timer = null;
    const now = Date.now();
    for (const [i, d] of this.deadlines(now)) {
      if (d.at > now + 5) continue;
      if (this.state === null || this.autoAt || !this.engine.pending(this.state).includes(i)) continue;
      if (d.clock !== 'bot') this.log(`${this.seats[i].name} ${d.clock === 'away' ? 'is away' : 'ran out of time'}: the computer moves for them`);
      this.computerMove(i);
      if (this.autoAt) break;
    }
    this.schedule();
  }

  private computerMove(seat: number): void {
    const s = this.state;
    if (s === null) return;
    const ctx = this.ctx();
    let out = this.engine.act(s, seat, this.engine.bot(s, seat, ctx), ctx);
    if (!out.ok && this.engine.legalActions) {
      // A bot bug must not freeze the table: fall back to any legal move.
      this.log(`computer move for seat ${seat} was refused (${out.error}); playing a legal one instead`);
      const legal = this.engine.legalActions(s, seat);
      if (legal.length) out = this.engine.act(s, seat, legal[Math.floor(this.random() * legal.length)], ctx);
    }
    if (!out.ok) {
      this.log(`computer could not move for seat ${seat}: ${out.error}`);
      return;
    }
    this.state = out.state;
    this.stateSeq += 1;
    this.pendingSince.delete(seat);
    this.afterChange();
  }

  /* ---------------------------------------------------------------- persistence */

  snapshot(now = Date.now()): RoomSnapshot {
    return {
      v: SNAPSHOT_VERSION,
      code: this.code,
      gameId: this.engine.id,
      createdAt: this.createdAt,
      lastActive: Math.min(this.lastActive, now),
      seats: this.seats.map(({ kind, name, token, pid, pin, botControl, ready }) => ({ kind, name, token, pid, pin, botControl, ready })),
      host: this.host ? this.seats.indexOf(this.host) : -1,
      config: { ...this.config },
      state: this.state,
      gameNo: this.gameNo,
      tally: this.tally,
      counted: this.counted,
      chat: this.chat,
      chatSeq: this.chatSeq,
      spectators: this.spectators.map(({ name, token }) => ({ name, token })),
      dms: [...this.dms.values()].flat().sort((a, b) => a.id - b.id),
      dmSeq: this.dmSeq,
    };
  }

  /** Rebuild a room from disk. Nobody is connected yet; every wait starts again from now. */
  static restore(snap: RoomSnapshot, engine: GameEngine, opts: RoomOptions, now = Date.now()): Room {
    const room = new Room(snap.code, engine, opts);
    room.createdAt = snap.createdAt;
    room.lastActive = snap.lastActive;
    const pids = new Set<string>();
    room.seats = snap.seats.map((s) => {
      // Rooms saved before private messages had no pid: a human seat gets one now.
      let pid = typeof s.pid === 'string' && s.pid && !pids.has(s.pid) ? s.pid : s.kind === 'human' ? newPid() : '';
      while (pid && pids.has(pid)) pid = newPid();
      if (pid) pids.add(pid);
      return { ...s, pid, conn: null, awaySince: s.kind === 'human' ? now : null };
    });
    room.host = room.seats[snap.host] ?? null;
    room.spectators = (snap.spectators ?? []).filter((x) => typeof x?.token === 'string').map((x) => ({ name: String(x.name), token: x.token, conn: null }));
    room.config = { ...room.config, ...snap.config, options: engine.options.sanitize(snap.config?.options ?? {}, engine.options.defaults, room.seats.length || 2) };
    room.state = snap.state ?? null;
    room.gameNo = snap.gameNo ?? 0;
    room.tally = snap.tally ?? [];
    room.counted = !!snap.counted;
    room.chat = snap.chat ?? [];
    room.chatSeq = snap.chatSeq ?? 0;
    // Saved lines are read like messages off the wire: checked, cleaned, one per id, oldest first.
    const seen = new Set<number>();
    const saved = (Array.isArray(snap.dms) ? snap.dms : []).filter((l) => l && Number.isSafeInteger(l.id) && l.id > 0).sort((x, y) => x.id - y.id);
    for (const l of saved) {
      const text = cleanText(l.text, DM_MAX);
      if (seen.has(l.id) || !text || typeof l.at !== 'number' || !Number.isFinite(l.at)) continue;
      if (typeof l.from !== 'string' || typeof l.to !== 'string' || l.from === l.to || !pids.has(l.from) || !pids.has(l.to)) continue;
      seen.add(l.id);
      const key = pairKey(l.from, l.to);
      room.dms.set(key, [...(room.dms.get(key) ?? []), { id: l.id, from: l.from, to: l.to, text, at: l.at }].slice(-DM_KEEP));
    }
    room.dmSeq = Math.max(Number.isSafeInteger(snap.dmSeq) ? snap.dmSeq! : 0, ...[...room.dms.values()].flat().map((l) => l.id));
    room.schedule();
    return room;
  }

  /* ---------------------------------------------------------------- views */

  /** The room as `forSeat` sees it; -1 is a spectator (`viewer` marks which one in the spectator list). */
  view(forSeat: number, viewer?: Spectator): RoomView {
    const now = Date.now();
    const playing = this.state !== null;
    const pending = playing && !this.autoAt && !this.result() ? new Set(this.engine.pending(this.state)) : new Set<number>();
    const deadlines = this.deadlines(now);
    const n = playing ? this.seats.length : Math.max(this.config.players, this.seats.length);
    const seats: SeatView[] = Array.from({ length: n }, (_, i) => {
      const s = this.seats[i];
      if (!s) {
        const bot = this.config.fillBots;
        const b = i - this.seats.length + this.seats.filter((x) => x.kind === 'bot').length;
        return { seat: i, pid: '', kind: bot ? 'bot' : 'open', name: bot ? BOT_NAMES[b % BOT_NAMES.length] : '', connected: false, botControl: false, pending: false, msLeft: null, clock: null, ready: false };
      }
      const d = deadlines.get(i);
      const human = d && d.clock !== 'bot';
      return {
        seat: i,
        pid: s.pid,
        kind: s.kind,
        name: s.name,
        connected: s.kind === 'bot' || !!s.conn,
        botControl: s.botControl,
        pending: pending.has(i),
        msLeft: human ? Math.max(0, d.at - now) : null,
        clock: human ? (d.clock as 'timer' | 'away') : null,
        ready: s.ready,
      };
    });
    return {
      code: this.code,
      gameId: this.engine.id,
      you: forSeat,
      spectator: forSeat < 0,
      myPin: this.seats[forSeat]?.pin ?? '',
      phase: this.phase,
      hostSeat: this.host ? this.seats.indexOf(this.host) : -1,
      config: { ...this.config, options: { ...this.config.options } },
      seats,
      startingPlayers: this.startingPlayers(),
      minPlayers: this.engine.minPlayers,
      maxPlayers: this.engine.maxPlayers,
      // The privacy boundary: only what this seat may see.
      game: playing ? this.engine.view(this.state, forSeat) : null,
      result: this.result(),
      spectators: this.spectators.filter((x) => x.conn).map((x) => ({ name: x.name, you: x === viewer })),
      tally: this.tally.map((r) => ({ ...r })),
      gameNo: this.gameNo,
      chat: this.chat,
    };
  }

  private broadcast(): void {
    for (const [conn, seat] of this.conns) conn.send({ t: 'room', room: this.view(this.seats.indexOf(seat)) });
    for (const [conn, sp] of this.watching) conn.send({ t: 'room', room: this.view(-1, sp) });
    this.onChange?.();
  }

  /** Spectators connected now. */
  connectedSpectators(): number {
    return this.watching.size;
  }

  private log(line: string) {
    this.opts.log?.(`[${this.code}] ${line}`);
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

/* ==================================================================== manager */

/** Sliding-window counter per key (rate limits). */
class Limiter {
  private hits = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }
  /** True when `key` is over the limit (does not count this call). */
  blocked(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.hits.set(key, list);
    return list.length >= this.max;
  }
  hit(key: string, now = Date.now()) {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.hits.set(key, list);
  }
}

export interface ManagerOptions {
  /** Rooms nobody has touched for this long are closed (ms). Default 24 h. */
  idleTtlMs?: number;
  /** Persist rooms here (data/rooms/*.json); in memory only when absent. */
  dataDir?: string;
  saveDebounceMs?: number;
  /** Wrong name+PIN attempts allowed per client address, and per room, in the PIN window. */
  pinAttemptsPerIp?: number;
  pinAttemptsPerRoom?: number;
  pinWindowMs?: number;
  /** Rooms one client address may create per hour. */
  roomsPerIpPerHour?: number;
}

export const IDLE_TTL_MS = 24 * 60 * 60 * 1000;

export class RoomManager {
  private rooms = new Map<string, Room>();
  private expiry = new Map<string, ReturnType<typeof setTimeout>>();
  private opts: RoomOptions;
  private store: RoomStore | null = null;
  readonly games: ReadonlyMap<string, GameEngine>;
  readonly idleTtlMs: number;
  private pinByIp: Limiter;
  private pinByRoom: Limiter;
  private creates: Limiter;

  constructor(games: ReadonlyMap<string, GameEngine>, opts: Partial<RoomOptions> = {}, mopts: ManagerOptions = {}) {
    this.games = games;
    const set = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined));
    this.opts = { ...DEFAULT_ROOM_OPTIONS, ...set };
    this.idleTtlMs = mopts.idleTtlMs ?? IDLE_TTL_MS;
    const win = mopts.pinWindowMs ?? 10 * 60 * 1000;
    this.pinByIp = new Limiter(mopts.pinAttemptsPerIp ?? 5, win);
    this.pinByRoom = new Limiter(mopts.pinAttemptsPerRoom ?? 15, win);
    this.creates = new Limiter(mopts.roomsPerIpPerHour ?? 20, 60 * 60 * 1000);
    if (mopts.dataDir) {
      this.store = new RoomStore({ dir: mopts.dataDir, debounceMs: mopts.saveDebounceMs, log: this.opts.log });
      this.load();
    }
  }

  get size() {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code.trim().toUpperCase());
  }

  private track(room: Room) {
    room.onEmpty = () => this.scheduleExpiry(room);
    room.onChange = () => this.store?.schedule(room.code, () => room.snapshot());
    this.rooms.set(room.code, room);
  }

  /** Restore saved rooms (skipping ones idle for longer than the TTL, or of a game this host does not have). */
  private load() {
    const now = Date.now();
    let restored = 0;
    for (const raw of this.store!.loadAll()) {
      const snap = raw as RoomSnapshot;
      if (!snap || snap.v !== SNAPSHOT_VERSION || typeof snap.code !== 'string') continue;
      const engine = this.games.get(snap.gameId);
      if (!engine || now - snap.lastActive > this.idleTtlMs) {
        this.store!.remove(snap.code);
        continue;
      }
      try {
        const room = Room.restore(snap, engine, this.opts, now);
        this.track(room);
        this.scheduleExpiry(room, snap.lastActive + this.idleTtlMs - now);
        restored++;
      } catch (e) {
        this.opts.log?.(`could not restore room ${snap.code}: ${(e as Error).message}`);
      }
    }
    if (restored) this.opts.log?.(`restored ${restored} room${restored === 1 ? '' : 's'} from disk`);
  }

  create(gameId: string, ip = 'local'): Room | 'no-game' | 'rate' {
    const engine = this.games.get(gameId);
    if (!engine) return 'no-game';
    if (this.creates.blocked(ip)) return 'rate';
    this.creates.hit(ip);
    let code = '';
    do {
      // node:crypto's randomInt is unbiased (a plain byte % alphabet length is not).
      code = Array.from({ length: 5 }, () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, engine, this.opts);
    this.track(room);
    this.opts.log?.(`[${code}] room created (${gameId})`);
    return room;
  }

  /** Route one parsed client message. Returns the room the connection now belongs to. */
  dispatch(conn: Conn, current: Room | null, msg: ClientMsg): Room | null {
    const ip = conn.ip ?? 'local';
    if (msg.t === 'create') {
      const room = this.create(typeof msg.game === 'string' ? msg.game : '', ip);
      if (room === 'no-game') {
        conn.send({ t: 'error', code: 'no-game', message: 'That game is not available on this host yet.' });
        return current;
      }
      if (room === 'rate') {
        conn.send({ t: 'error', code: 'rate-create', message: 'Too many rooms opened from this address. Try again later.' });
        return current;
      }
      if (current) current.leave(conn);
      room.join(conn, msg.name);
      return room;
    }
    if (msg.t === 'join') {
      const room = typeof msg.room === 'string' ? this.get(msg.room) : undefined;
      if (!room) {
        conn.send({ t: 'error', message: 'No room with that code. Check the code or ask the host for a new link.', code: 'no-room' });
        return current;
      }
      let token = msg.token;
      const watch = msg.watch === true;
      const pin = !watch && typeof msg.pin === 'string' ? msg.pin.trim() : '';
      if (pin && !room.hasToken(token)) {
        // Reclaiming a seat from another device: name + PIN, rate limited per address and per room.
        if (this.pinByIp.blocked(ip) || this.pinByRoom.blocked(room.code)) {
          conn.send({ t: 'error', code: 'rate-pin', message: 'Too many PIN attempts. Wait a few minutes and try again.' });
          return current;
        }
        const seat = room.seatByPin(msg.name, pin);
        if (seat < 0) {
          this.pinByIp.hit(ip);
          this.pinByRoom.hit(room.code);
          conn.send({ t: 'error', code: 'pin', message: 'That name and PIN do not match a seat in this room.' });
          return current;
        }
        token = room.tokenOf(seat) ?? undefined;
      }
      if (current && current !== room) current.leave(conn);
      this.cancelExpiry(room);
      room.join(conn, msg.name, token, watch);
      return room;
    }
    if (!current) {
      conn.send({ t: 'error', message: 'Join a room first.', code: 'no-room' });
      return null;
    }
    current.handle(conn, msg);
    return current;
  }

  private scheduleExpiry(room: Room, ms = this.idleTtlMs) {
    this.cancelExpiry(room);
    const t = setTimeout(() => {
      if (room.connectedHumans() > 0) return;
      if (Date.now() - room.lastActive < this.idleTtlMs - 1000) return this.scheduleExpiry(room, room.lastActive + this.idleTtlMs - Date.now());
      this.close(room, 'idle');
    }, Math.max(0, ms));
    t.unref?.();
    this.expiry.set(room.code, t);
  }

  private close(room: Room, why: string) {
    room.dispose();
    this.rooms.delete(room.code);
    this.cancelExpiry(room);
    this.store?.remove(room.code);
    this.opts.log?.(`[${room.code}] room closed (${why})`);
  }

  private cancelExpiry(room: Room) {
    const t = this.expiry.get(room.code);
    if (t) clearTimeout(t);
    this.expiry.delete(room.code);
  }

  /** Write every pending room to disk now (shutdown). */
  flush() {
    this.store?.flush();
  }

  dispose() {
    this.flush();
    for (const r of this.rooms.values()) r.dispose();
    for (const t of this.expiry.values()) clearTimeout(t);
    this.rooms.clear();
  }
}
