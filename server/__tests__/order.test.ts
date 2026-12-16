import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { seeded } from '../../src/core/random.ts';
import type { ClientMsg, RoomView, ServerMsg } from '../../src/core/protocol.ts';
import highcard, { type View } from '../../src/games/highcard/engine.ts';
import marble from '../../src/games/marble/engine.ts';
import { type Conn, DEFAULT_ROOM_OPTIONS, Room, RoomManager, type RoomOptions, type RoomSnapshot } from '../room.ts';

/*
 * Play order: every start (the first game and every rematch) seats the players in a freshly
 * drawn order, and who someone is (token, PIN, name, host, computer control, wins, chat) goes
 * with them to their new seat.
 */

const games = new Map([[highcard.id, highcard]]);
const managers: RoomManager[] = [];
const rooms: Room[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const m of managers.splice(0)) m.dispose();
  for (const r of rooms.splice(0)) r.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const fast: Partial<RoomOptions> = { timeScale: 0.01, stepScale: 0, botDelayMs: 5, awayTimeoutSec: 1000 };

function manager(opts: Partial<RoomOptions> = {}, mopts: ConstructorParameters<typeof RoomManager>[2] = {}) {
  const m = new RoomManager(games, { ...fast, seed: 'order', ...opts }, { roomsPerIpPerHour: 1000, ...mopts });
  managers.push(m);
  return m;
}

class Client implements Conn {
  inbox: ServerMsg[] = [];
  room: Room | null = null;
  /** Through a manager (room codes from node:crypto), or straight to one room (a fixed code). */
  constructor(private m: RoomManager | Room) {}
  send(msg: ServerMsg) {
    this.inbox.push(msg);
  }
  do(msg: ClientMsg) {
    const m = this.m;
    if (m instanceof Room) {
      if (msg.t === 'join') m.join(this, msg.name, msg.token, msg.watch === true);
      else m.handle(this, msg);
      this.room = m;
    } else this.room = m.dispatch(this, this.room, msg);
    return this;
  }
  get view(): RoomView {
    const last = [...this.inbox].reverse().find((m) => m.t === 'room');
    if (!last || last.t !== 'room') throw new Error('no room view yet');
    return last.room;
  }
  get game(): View {
    return this.view.game as View;
  }
  get joined() {
    return this.inbox.find((m) => m.t === 'joined') as Extract<ServerMsg, { t: 'joined' }>;
  }
  lastError() {
    return [...this.inbox].reverse().find((m) => m.t === 'error') as Extract<ServerMsg, { t: 'error' }> | undefined;
  }
  close() {
    this.room?.disconnect(this);
  }
}

const NAMES = ['Ana', 'Bo', 'Cy'];

function table(m: RoomManager, names = NAMES) {
  const host = new Client(m).do({ t: 'create', name: names[0], game: 'highcard' });
  const code = host.view.code;
  const others = names.slice(1).map((name) => new Client(m).do({ t: 'join', room: code, name }));
  return { host, code, all: [host, ...others] };
}

/** The names in play order (seat 0 first). */
const order = (c: Client) => c.view.seats.map((s) => s.name).join(',');

/** Every player picks their lowest card until the game is over (highcard, 3 tricks). */
async function playOut(all: Client[]) {
  const host = all[0];
  for (let t = 0; host.view.phase === 'playing'; t++) {
    for (const c of all) if (c.view.seats[c.view.you].pending) c.do({ t: 'act', action: { type: 'pick', card: c.game.hand[0] } });
    const before = t;
    await until(() => host.view.phase === 'over' || host.game.trick > before);
  }
}

const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 2));
  }
};

/** A bare room (no manager) with a fixed code, so a seed gives the same draw every run. */
function bareRoom(code: string, seed: string | undefined, names: string[], engine = marble) {
  const room = new Room(code, engine, { ...DEFAULT_ROOM_OPTIONS, ...fast, seed });
  rooms.push(room);
  const conns = names.map(() => ({ send() {} }) as Conn);
  names.forEach((name, i) => room.join(conns[i], name));
  room.handle(conns[0], { t: 'start' });
  return room;
}

/*
 * Nothing here may fail by bad luck: a room's play order is drawn from `${seed}-${code}-order`,
 * and a manager draws its room codes from node:crypto, so a test whose assertions depend on the
 * drawn orders uses a room with a fixed code (deterministic), and a test that runs on real
 * randomness states how unlikely a false failure is.
 */
describe('play order', () => {
  it('lets every player go first about equally often, and draws every order', () => {
    // Seeded, fixed codes: the same 1200 draws every run (the bounds are also wide enough for any
    // fair shuffle). World Trader: the engine always starts with seat 0, so the room's draw alone decides who goes first.
    const first = new Map<string, number>();
    const orders = new Map<string, number>();
    const N = 1200;
    for (let i = 0; i < N; i++) {
      const room = bareRoom(`R${String(i).padStart(4, '0')}`, 'fair', NAMES);
      const seats = room.view(0).seats.map((s) => s.name);
      const starter = seats[marble.pending(room.state)[0]];
      first.set(starter, (first.get(starter) ?? 0) + 1);
      orders.set(seats.join(','), (orders.get(seats.join(',')) ?? 0) + 1);
    }
    // 400 expected each; the standard deviation is about 16, so 320..480 is five of them.
    for (const name of NAMES) expect(first.get(name)).toBeGreaterThan(320);
    for (const name of NAMES) expect(first.get(name)).toBeLessThan(480);
    // All 6 orders, each near 200.
    expect(orders.size).toBe(6);
    for (const n of orders.values()) expect(Math.abs(n - N / 6)).toBeLessThan(75);
  });

  it('draws from node:crypto without a seed (no fixed order in a real room)', () => {
    // Real randomness: it fails only if one of the three never comes first in 200 fair draws,
    // probability at most 3 x (2/3)^200, about 1e-35.
    const firsts = new Set<string>();
    for (let i = 0; i < 200 && firsts.size < 3; i++) firsts.add(bareRoom(`C${String(i).padStart(4, '0')}`, undefined, NAMES).view(0).seats[0].name);
    expect(firsts.size).toBe(3);
  });

  it('is deterministic with a seed, and leaves the seed’s deal as it was', () => {
    const a = bareRoom('SEED1', 'same', NAMES, highcard);
    const b = bareRoom('SEED1', 'same', NAMES, highcard);
    expect(a.view(0).seats.map((s) => s.name)).toEqual(b.view(0).seats.map((s) => s.name));
    // The deal comes from the seed's own stream, untouched by the order draw: the same hands as
    // engine.setup with that stream, handed out in the drawn order.
    const dealt = highcard.setup(
      NAMES.map((name) => ({ name, isBot: false })),
      highcard.options.defaults,
      { random: seeded('same-SEED1'), now: 0 },
    ) as { hands: number[][] };
    expect((a.state as { hands: number[][] }).hands).toEqual(dealt.hands);
  });

  it('draws a new order at every rematch, and the computer players are drawn in with everyone', async () => {
    // A fixed room code with a seed: the 16 draws are the same every run, whatever the deals.
    const room = new Room('REMAT', highcard, { ...DEFAULT_ROOM_OPTIONS, ...fast, seed: 'order' });
    rooms.push(room);
    const all = NAMES.map((name) => new Client(room).do({ t: 'join', room: 'REMAT', name }));
    const host = all[0];
    host.do({ t: 'config', config: { options: { tricks: 3 }, fillBots: true, players: 4 } });
    const seen = new Set<string>();
    const firsts = new Set<string>();
    for (let g = 0; g < 16; g++) {
      host.do({ t: g === 0 ? 'start' : 'rematch' });
      expect(host.view.gameNo).toBe(g + 1);
      seen.add(order(host));
      firsts.add(host.view.seats[0].name);
      // Every person sits where the room says, and sees their own seat.
      for (const c of all) expect(c.view.seats[c.view.you].name).toBe(NAMES[all.indexOf(c)]);
      await playOut(all);
    }
    expect(seen.size).toBeGreaterThan(8);
    // The computer player is first sometimes too: it is not parked at the end.
    expect([...firsts].sort()).toEqual(['Ana', 'Bo', 'Cy', 'Robo']);
    // The tally is by person, whatever seat they won from.
    const wins = host.view.tally.reduce((n, r) => n + r.wins, 0);
    expect(wins).toBeGreaterThanOrEqual(16);
    for (const r of host.view.tally) expect([...NAMES, 'Robo']).toContain(r.name);
  });

  it('keeps who someone is across the reshuffle: token, PIN, host, computer control, chat', async () => {
    const m = manager();
    const { host, code, all } = table(m);
    host.do({ t: 'config', config: { options: { tricks: 3 } } });
    const ids = all.map((c) => ({ name: c.view.seats[c.view.you].name, ...c.joined }));
    // Bo chats in the lobby, at his join seat.
    all[1].do({ t: 'chat', text: 'hi from Bo' });
    // Play games until Bo has moved seats, so the test shows something moving. The room code (so
    // the draw) comes from node:crypto; Bo stays at seat 1 with probability 1/3 per game, so 60
    // games all leaving him there is (1/3)^60, about 2e-29. It stops at the first move (most often game 1).
    let g = 0;
    do {
      host.do({ t: g++ === 0 ? 'start' : 'rematch' });
      if (all[1].view.you !== 1) break;
      await playOut(all);
    } while (g < 60);
    expect(all[1].view.you).not.toBe(1);
    const bo = all[1].view.you;
    // The chat line moved with him: same seat (so the same colour) as his name now.
    const line = host.view.chat.find((l) => l.text === 'hi from Bo')!;
    expect(line).toMatchObject({ name: 'Bo', seat: bo });
    // Host rights stay with Ana, wherever she sits.
    expect(host.view.hostSeat).toBe(host.view.you);
    expect(host.view.seats[host.view.you].name).toBe('Ana');
    all[1].do({ t: 'rematch' });
    expect(all[1].lastError()?.code).toBe('host');
    // Bo drops; his token brings him back to his seat now, not the seat he joined at.
    all[1].close();
    const back = new Client(m).do({ t: 'join', room: code, name: 'whoever', token: ids[1].token });
    expect(back.view.you).toBe(bo);
    expect(back.view.seats[bo].name).toBe('Bo');
    expect(back.view.myPin).toBe(ids[1].pin);
    // From another device: name + PIN finds the same person.
    const phone = new Client(m).do({ t: 'join', room: code, name: 'bo', pin: ids[1].pin });
    expect(phone.view.you).toBe(bo);
    expect(phone.view.seats[bo].name).toBe('Bo');
    // The host hands Bo (away) to the computer; that stays with Bo through the next reshuffle.
    phone.close();
    host.do({ t: 'botSeat', seat: bo, on: true });
    expect(host.view.seats[bo].botControl).toBe(true);
    await until(() => host.view.phase === 'over' || !host.view.seats[bo].pending);
    const rest = [all[0], all[2]];
    while (host.view.phase !== 'over') {
      for (const c of rest) if (c.view.seats[c.view.you].pending) c.do({ t: 'act', action: { type: 'pick', card: c.game.hand[0] } });
      await new Promise((r) => setTimeout(r, 5));
    }
    host.do({ t: 'rematch' });
    const boNow = host.view.seats.find((s) => s.name === 'Bo')!;
    expect(boNow.botControl).toBe(true);
    expect(host.view.seats.filter((s) => s.botControl).map((s) => s.name)).toEqual(['Bo']);
    // And the computer gives it back to Bo himself.
    const again = new Client(m).do({ t: 'join', room: code, name: 'Bo', token: ids[1].token });
    expect(again.view.you).toBe(boNow.seat);
    again.do({ t: 'reclaim' });
    expect(again.view.seats[again.view.you]).toMatchObject({ name: 'Bo', botControl: false });
  });

  it('keeps the drawn order across a restart: the saved seats are the play order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'boredgame-order-'));
    dirs.push(dir);
    const m1 = manager({}, { dataDir: dir, saveDebounceMs: 1 });
    const { host, code, all } = table(m1);
    host.do({ t: 'start' });
    const drawn = order(host);
    const hands = all.map((c) => c.game.hand);
    const tokens = all.map((c) => c.joined.token);
    m1.dispose();
    const m2 = manager({}, { dataDir: dir });
    const back = tokens.map((token) => new Client(m2).do({ t: 'join', room: code, name: '?', token }));
    expect(order(back[0])).toBe(drawn);
    back.forEach((c, i) => {
      expect(c.view.seats[c.view.you].name).toBe(NAMES[i]);
      expect(c.game.hand).toEqual(hands[i]);
    });
    expect(back[0].view.hostSeat).toBe(back[0].view.you);
  });

  it('loads a room saved mid-game before play order was drawn, and goes on in its join order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'boredgame-old-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'rooms'), { recursive: true });
    // A snapshot as the server wrote it before this change: seats in join order, host first, Bo has played.
    const players = NAMES.map((name) => ({ name, isBot: false }));
    const ctx = { random: seeded('old-save'), now: 0 };
    let state = highcard.setup(players, { tricks: 3 }, ctx) as { hands: number[][] };
    const boCard = state.hands[1][0];
    const moved = highcard.act(state, 1, { type: 'pick', card: boCard }, ctx);
    if (!moved.ok) throw new Error(moved.error);
    state = moved.state as typeof state;
    const now = Date.now();
    const snap: RoomSnapshot = {
      v: 1,
      code: 'OLDRM',
      gameId: 'highcard',
      createdAt: now - 60000,
      lastActive: now - 1000,
      seats: NAMES.map((name, i) => ({ kind: 'human' as const, name, token: `tok-${name}`, pin: `000${i}`, botControl: false, ready: false })),
      host: 0,
      config: { players: 3, fillBots: false, timer: 0, options: { tricks: 3 }, spectatorChat: true },
      state,
      gameNo: 1,
      tally: [{ name: 'Cy', wins: 2 }],
      counted: false,
      chat: [{ id: 1, seat: 2, name: 'Cy', text: 'old line', at: now - 5000 }],
      chatSeq: 1,
      spectators: [{ name: 'Sam', token: 'tok-Sam' }],
    };
    writeFileSync(join(dir, 'rooms', 'OLDRM.json'), JSON.stringify(snap));
    const m = manager({}, { dataDir: dir });
    const back = NAMES.map((name) => new Client(m).do({ t: 'join', room: 'OLDRM', name: '?', token: `tok-${name}` }));
    // Nobody moved: the game goes on in the order it was dealt.
    expect(order(back[0])).toBe(NAMES.join(','));
    back.forEach((c, i) => {
      expect(c.view.you).toBe(i);
      expect(c.game).toEqual(highcard.view(state, i));
    });
    expect(back[0].view.hostSeat).toBe(0);
    expect(back[0].game.picked).toEqual([false, true, false]);
    expect(back[0].view.chat[0]).toMatchObject({ seat: 2, name: 'Cy' });
    expect(back[0].view.tally).toEqual([{ name: 'Cy', wins: 2 }]);
    // The PIN still finds Bo, and the spectator is still a spectator.
    const phone = new Client(m).do({ t: 'join', room: 'OLDRM', name: 'Bo', pin: '0001' });
    expect(phone.view.you).toBe(1);
    const sam = new Client(m).do({ t: 'join', room: 'OLDRM', name: 'Sam', token: 'tok-Sam', watch: true });
    expect(sam.view.spectator).toBe(true);
    // The saved game plays to its end; the rematch then draws a fresh order like any other.
    const players3 = [back[0], phone, back[2]];
    await playOut(players3);
    expect(back[0].view.phase).toBe('over');
    back[0].do({ t: 'rematch' });
    expect(back[0].view.gameNo).toBe(2);
    for (const [i, c] of players3.entries()) expect(c.view.seats[c.view.you].name).toBe(NAMES[i]);
  });
});
