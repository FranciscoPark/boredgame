/**
 * Wire protocol between the browser and the room server, shared by every game.
 *
 * The server is authoritative: it keeps each game's full state and sends each
 * client only RoomView, whose `game` field is engine.view(state, seat) for
 * that client's seat. Game actions travel inside { t: 'act' } untouched;
 * the game's engine validates them.
 *
 * DOM-free: imported by the Node server and by the browser client.
 */
import type { GameResult } from './engine.ts';

export interface RoomConfig {
  /** Seats at the table. */
  players: number;
  /** Fill seats no human took with computer players when the game starts. */
  fillBots: boolean;
  /** Seconds a player has for each decision, 0 = no limit. One of TIMER_OPTIONS. */
  timer: number;
  /** The game's own lobby options (engine.options). */
  options: Record<string, unknown>;
  /** Spectators may chat. The host can turn it off at any time. */
  spectatorChat: boolean;
  /**
   * Seated players may send each other private 1-to-1 messages. A new room starts with the game's
   * default (engine.privateMessages, on unless the game says otherwise); the host can switch it at any time.
   */
  dm: boolean;
}

export const TIMER_OPTIONS = [0, 30, 60, 120] as const;

export type SeatKind = 'human' | 'bot' | 'open';

export interface SeatView {
  seat: number;
  /**
   * The seat's public id: stable for the life of the room (it follows the player when the seats are
   * redrawn, and across a rejoin), unlike `seat`. Private messages name players by it. Never the
   * rejoin token. Empty for an open or computer seat.
   */
  pid: string;
  kind: SeatKind;
  name: string;
  connected: boolean;
  /** A human seat the computer is playing for now (handed over by the host, or the player is away). */
  botControl: boolean;
  /** The game waits for this seat now. */
  pending: boolean;
  /** Ms until this seat's wait runs out (turn timer or away timeout) and the computer moves for it, or null. */
  msLeft: number | null;
  /** Why msLeft runs: the turn timer, or the player is away. */
  clock: 'timer' | 'away' | null;
  /** Ready on the results screen (wants a rematch). */
  ready: boolean;
}

export interface ChatLine {
  id: number;
  /** Seat of the sender (it follows them when the seats are redrawn), or -1 for a spectator, a room notice or a player who left. */
  seat: number;
  name: string;
  text: string;
  at: number;
  /** Sent by a spectator. */
  spectator?: boolean;
}

/**
 * One private message between two seated players. The server sends it to those two only (never in
 * RoomView, which every viewer gets): `from` and `to` are SeatView.pid.
 */
export interface DmLine {
  id: number;
  from: string;
  to: string;
  text: string;
  at: number;
}

/** Someone watching the room without a seat. */
export interface SpectatorView {
  name: string;
  /** This spectator is the viewer. */
  you: boolean;
}

/** Spectators a room keeps at once. */
export const SPECTATOR_MAX = 30;

export interface RoomView {
  code: string;
  /** Game id (src/games/<id>). */
  gameId: string;
  /** The viewer's seat index; -1 for a spectator. */
  you: number;
  /** The viewer watches without a seat: `game` is the public view (engine.view(state, -1)) and nothing can be played. */
  spectator: boolean;
  /** The viewer's rejoin PIN (name + PIN reclaims the seat from any device); empty for a spectator. */
  myPin: string;
  phase: 'lobby' | 'playing' | 'over';
  hostSeat: number;
  config: RoomConfig;
  seats: SeatView[];
  /** Seats that will play if the host starts now. */
  startingPlayers: number;
  minPlayers: number;
  maxPlayers: number;
  /** Connected spectators, listed apart from the seats. */
  spectators: SpectatorView[];
  /** engine.view(state, you): only what this seat may see (a spectator: seat -1, public only). Null in the lobby. */
  game: unknown;
  /** Present once the game is over. */
  result: GameResult | null;
  /** Games finished in this room, wins per seat name (the running tally). */
  tally: { name: string; wins: number }[];
  /** Number of games started in this room (1 for the first). */
  gameNo: number;
  chat: ChatLine[];
}

/** Error codes the room sends; each client translates `err.<code>`. Game rule errors arrive as code 'illegal' with params.rule. */
export type ErrorCode =
  | 'no-room'
  | 'no-game'
  | 'full'
  | 'started'
  | 'replaced'
  | 'removed'
  | 'host'
  | 'bad'
  | 'need-players'
  | 'not-pending'
  | 'illegal'
  | 'bot-seat'
  | 'connected'
  | 'pin'
  | 'rate-pin'
  | 'rate-create'
  | 'rate-chat'
  | 'not-over'
  | 'spectator'
  | 'spectator-chat'
  | 'spectators-full'
  | 'dm-off'
  | 'dm-to'
  | 'dm-seat'
  | 'rate-dm';

export type ClientMsg =
  | { t: 'create'; name: string; game: string }
  /**
   * Rejoin with the seat token (same browser) or name + PIN (any browser).
   * `watch`: come in as a spectator instead (any phase); `token` is then the spectator token.
   */
  | { t: 'join'; room: string; name: string; token?: string; pin?: string; watch?: boolean }
  | { t: 'config'; config: Partial<RoomConfig> }
  | { t: 'start' }
  /** A game move; `action` is the game's own shape. */
  | { t: 'act'; action: unknown }
  /** Host: let the computer play an away player's seat (on), or give it back (off). */
  | { t: 'botSeat'; seat: number; on: boolean }
  /** Take back a seat the computer is playing. */
  | { t: 'reclaim' }
  | { t: 'removeSeat'; seat: number }
  | { t: 'chat'; text: string }
  /** A private message to one other seated player, by SeatView.pid. */
  | { t: 'dm'; to: string; text: string }
  /** Results screen: ready for a rematch. */
  | { t: 'ready'; on: boolean }
  /** Host: same seats, same settings, new game. */
  | { t: 'rematch' }
  /** Host: back to the lobby to change seats or settings. */
  | { t: 'lobby' }
  /** A spectator takes a free seat (lobby only). */
  | { t: 'sit' }
  | { t: 'leave' };

export type ServerMsg =
  /** In the room: a seat (seat >= 0, its token and PIN), or a spectator (seat -1, a spectator token, no PIN). */
  | { t: 'joined'; room: string; seat: number; token: string; pin: string; spectator?: boolean }
  | { t: 'room'; room: RoomView }
  /** A new private message; sent to its sender and its recipient only. */
  | { t: 'dm'; line: DmLine }
  /** On every (re)join: all of this seat's own private messages the room still keeps, oldest first. */
  | { t: 'dms'; lines: DmLine[] }
  /** `message` is English (logs); clients translate `code` (+ params). */
  | { t: 'error'; message: string; code?: ErrorCode; params?: Record<string, string | number> };

export const CLIENT_MSG_TYPES: ReadonlySet<string> = new Set(['create', 'join', 'config', 'start', 'act', 'botSeat', 'reclaim', 'removeSeat', 'chat', 'dm', 'ready', 'rematch', 'lobby', 'sit', 'leave']);

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const NAME_MAX = 16;
export const CHAT_MAX = 200;
/** Chat lines a room keeps (and sends). */
export const CHAT_KEEP = 40;
/** Longest private message, characters. */
export const DM_MAX = 300;
/** Private messages a room keeps per pair of players (the oldest go first). */
export const DM_KEEP = 100;

/*
 * Keep-alive, kept apart from ClientMsg/ServerMsg: browsers cannot see
 * WebSocket ping frames, so the client sends { t: 'ping' } now and then and
 * treats a missing pong as a dead connection.
 */
export type PingMsg = { t: 'ping'; n: number };
export type PongMsg = { t: 'pong'; n: number };
