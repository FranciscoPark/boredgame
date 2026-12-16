import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GameEngine } from '../../src/core/engine.ts';
import { type ClientMsg, type RoomView, type ServerMsg, SPECTATOR_MAX } from '../../src/core/protocol.ts';
import highcard, { type View } from '../../src/games/highcard/engine.ts';
import { type Conn, type Room, RoomManager } from '../room.ts';

/** High card, but everyone wins or loses together: a cooperative result. */
const coop: GameEngine = {
  ...highcard,
  id: 'coop',
  result(s) {
    const r = highcard.result(s);
    return r && { ...r, standings: r.standings.map((x) => ({ ...x, rank: 1 })), outcome: { kind: 'coop', title: 'coop.score' } };
  },
};
const games = new Map<string, GameEngine>([
  [highcard.id, highcard],
  [coop.id, coop],
]);
const managers: RoomManager[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const m of managers.splice(0)) m.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function manager(mopts: ConstructorParameters<typeof RoomManager>[2] = {}) {
  const m = new RoomManager(games, { timeScale: 0.01, stepScale: 0, botDelayMs: 5, awayTimeoutSec: 2, seed: 'test' }, mopts);
  managers.push(m);
  return m;
}

class Client implements Conn {
  inbox: ServerMsg[] = [];
  room: Room | null = null;
  ip = '10.0.0.2';
  constructor(private m: RoomManager) {}
  send(msg: ServerMsg) {
    this.inbox.push(msg);
  }
  do(msg: ClientMsg) {
    this.room = this.m.dispatch(this, this.room, msg);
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
    return [...this.inbox].reverse().find((m) => m.t === 'joined') as Extract<ServerMsg, { t: 'joined' }>;
  }
  lastError() {
    return [...this.inbox].reverse().find((m) => m.t === 'error') as Extract<ServerMsg, { t: 'error' }> | undefined;
  }
  close() {
    this.room?.disconnect(this);
  }
}

const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
};

function table(m: RoomManager, n = 3, game = 'highcard') {
  const host = new Client(m).do({ t: 'create', name: 'Ana', game });
  const code = host.view.code;
  const others = Array.from({ length: n - 1 }, (_, i) => new Client(m).do({ t: 'join', room: code, name: `P${i + 2}` }));
  return { host, code, all: [host, ...others] };
}

const watcher = (m: RoomManager, code: string, name = 'Watcher', token?: string) => new Client(m).do({ t: 'join', room: code, name, watch: true, token });

describe('spectators', () => {
  it('watch a lobby without a seat, listed apart from the seats with their own token', () => {
    const m = manager();
    const { host, code } = table(m, 2);
    const w = watcher(m, code);
    expect(w.joined).toMatchObject({ seat: -1, pin: '', spectator: true });
    expect(w.joined.token).toMatch(/[0-9a-f-]{36}/);
    expect(w.view).toMatchObject({ you: -1, spectator: true, myPin: '', phase: 'lobby', spectators: [{ name: 'Watcher', you: true }] });
    expect(host.view.spectator).toBe(false);
    expect(host.view.spectators).toEqual([{ name: 'Watcher', you: false }]);
    expect(host.view.seats.filter((s) => s.kind === 'human').map((s) => s.name)).toEqual(['Ana', 'P2']);
    // A spectator called like a player is told apart.
    expect(watcher(m, code, 'ana').view.spectators.map((s) => s.name)).toEqual(['Watcher', 'ana 2']);
  });

  it('get only the public view of a game: never a hand, never a pick before the reveal', async () => {
    const m = manager();
    const { host, code, all } = table(m, 3);
    host.do({ t: 'config', config: { options: { tricks: 3 } } });
    host.do({ t: 'start' });
    const w = watcher(m, code);
    const room = m.get(code)!;
    const state = () => room.state as { hands: number[][] };
    expect(w.game).toEqual(highcard.view(room.state, -1));
    expect(w.game.hand).toEqual([]);
    expect(w.game.myPick).toBeNull();
    const hands = state().hands.map((h) => [...h]);
    for (let t = 0; t < 3; t++) {
      all[0].do({ t: 'act', action: { type: 'pick', card: all[0].game.hand[0] } });
      // One pick is in: the spectator sees that Ana has picked, not what.
      expect(w.game.picked[all[0].view.you]).toBe(true);
      expect(w.game.shown).toBeNull();
      expect(w.game).toEqual(highcard.view(room.state, -1));
      for (const c of all.slice(1)) c.do({ t: 'act', action: { type: 'pick', card: c.game.hand[0] } });
      await until(() => host.game.trick === t + 1);
    }
    // Every frame the spectator got: no hand ever appears (a whole hand, as the seat saw it).
    const frames = w.inbox.map((x) => JSON.stringify(x)).join('\n');
    for (const hand of hands) expect(frames).not.toContain(JSON.stringify(hand));
    for (const msg of w.inbox) if (msg.t === 'room' && msg.room.game) expect((msg.room.game as View).hand).toEqual([]);
    expect(w.view.phase).toBe('over');
  });

  it('cannot play or run the room', () => {
    const m = manager();
    const { host, code } = table(m, 2);
    const w = watcher(m, code);
    for (const msg of [{ t: 'start' }, { t: 'config', config: { timer: 30 } }, { t: 'removeSeat', seat: 1 }] as ClientMsg[]) {
      w.do(msg);
      expect(w.lastError()?.code).toBe('spectator');
    }
    host.do({ t: 'start' });
    const before = JSON.stringify(m.get(code)!.state);
    const card = host.game.hand[0];
    for (const msg of [{ t: 'act', action: { type: 'pick', card } }, { t: 'botSeat', seat: 1, on: true }, { t: 'reclaim' }, { t: 'ready', on: true }, { t: 'rematch' }, { t: 'lobby' }] as ClientMsg[]) {
      w.do(msg);
      expect(w.lastError()?.code).toBe('spectator');
    }
    expect(JSON.stringify(m.get(code)!.state)).toBe(before);
  });

  it('chat unless the host turns spectator chat off, at any time', () => {
    const m = manager();
    const { host, code, all } = table(m, 2);
    const w = watcher(m, code);
    w.do({ t: 'chat', text: 'go Ana!' });
    expect(host.view.chat.at(-1)).toMatchObject({ seat: -1, name: 'Watcher', text: 'go Ana!', spectator: true });
    all[1].do({ t: 'config', config: { spectatorChat: false } });
    expect(all[1].lastError()?.code).toBe('host');
    host.do({ t: 'start' });
    // Mid-game the host can still turn it off (and nothing else changes).
    host.do({ t: 'config', config: { spectatorChat: false, timer: 30 } });
    expect(host.lastError()?.code).toBe('started');
    host.do({ t: 'config', config: { spectatorChat: false } });
    expect(w.view.config.spectatorChat).toBe(false);
    w.do({ t: 'chat', text: 'still here' });
    expect(w.lastError()?.code).toBe('spectator-chat');
    expect(host.view.chat.map((l) => l.text)).toEqual(['go Ana!']);
    // Seated players chat as before.
    all[1].do({ t: 'chat', text: 'gg' });
    expect(w.view.chat.at(-1)).toMatchObject({ seat: all[1].view.you, name: 'P2', text: 'gg' });
    expect(w.view.chat.at(-1)?.spectator).toBeUndefined();
  });

  it('take a free seat in the lobby, not during a game, not when every seat is taken', async () => {
    const m = manager();
    const { host, code, all } = table(m, 2);
    host.do({ t: 'config', config: { options: { tricks: 3 } } });
    host.do({ t: 'start' });
    const w = watcher(m, code, 'Bo');
    w.do({ t: 'sit' });
    expect(w.lastError()?.code).toBe('started');
    expect(w.view.spectator).toBe(true);
    for (let t = 0; t < 3; t++) {
      for (const c of all) c.do({ t: 'act', action: { type: 'pick', card: c.game.hand[0] } });
      await until(() => host.game.trick === t + 1);
    }
    expect(host.view.phase).toBe('over');
    host.do({ t: 'lobby' });
    w.do({ t: 'sit' });
    expect(w.joined).toMatchObject({ seat: 2 });
    expect(w.joined.spectator).toBeUndefined();
    expect(w.joined.pin).toMatch(/^\d{4}$/);
    expect(w.view).toMatchObject({ you: 2, spectator: false, spectators: [] });
    expect(host.view.seats[2]).toMatchObject({ kind: 'human', name: 'Bo', connected: true });
    // Now a player: it can chat as seat 2 and the host can start with it.
    w.do({ t: 'chat', text: 'hi' });
    expect(host.view.chat.at(-1)).toMatchObject({ seat: 2, name: 'Bo' });

    // A full table: the spectator stays a spectator (and connected).
    const big = table(m, highcard.maxPlayers);
    const w2 = watcher(m, big.code);
    w2.do({ t: 'sit' });
    expect(w2.lastError()?.code).toBe('full');
    expect(w2.view.spectator).toBe(true);
    expect(big.host.view.spectators).toHaveLength(1);
  });

  it('offer a full or playing room to watch instead', () => {
    const m = manager();
    const big = table(m, highcard.maxPlayers);
    const late = new Client(m).do({ t: 'join', room: big.code, name: 'Late' });
    expect(late.lastError()?.code).toBe('full');
    late.do({ t: 'join', room: big.code, name: 'Late', watch: true });
    expect(late.view.spectator).toBe(true);

    const { host, code } = table(m, 2);
    host.do({ t: 'start' });
    const later = new Client(m).do({ t: 'join', room: code, name: 'Later' });
    expect(later.lastError()?.code).toBe('started');
    later.do({ t: 'join', room: code, name: 'Later', watch: true });
    expect(later.view).toMatchObject({ spectator: true, phase: 'playing' });
  });

  it('reconnect as the same spectator, never as a seat, and a seat never as a spectator', () => {
    const m = manager();
    const { host, code, all } = table(m, 2);
    const w = watcher(m, code, 'Cy');
    const token = w.joined.token;
    host.do({ t: 'start' });
    w.close();
    expect(host.view.spectators).toEqual([]);
    // Back with its spectator token: the same spectator, still watching.
    const back = watcher(m, code, 'Someone else', token);
    expect(back.joined).toMatchObject({ seat: -1, token, spectator: true });
    expect(back.view.spectators).toEqual([{ name: 'Cy', you: true }]);
    // The spectator token is no seat token: without `watch` it is refused like any stranger mid-game.
    const sneaky = new Client(m).do({ t: 'join', room: code, name: 'Cy', token });
    expect(sneaky.lastError()?.code).toBe('started');
    // A seat token with `watch` makes a new spectator: the seat is not taken over, its player keeps it.
    const seatToken = all[1].joined.token;
    const asWatcher = watcher(m, code, 'P2', seatToken);
    expect(asWatcher.joined.token).not.toBe(seatToken);
    expect(asWatcher.view.spectator).toBe(true);
    const p2Seat = all[1].view.you;
    expect(host.view.seats[p2Seat]).toMatchObject({ name: 'P2', connected: true });
    // The seat's own token still brings its player back to the seat.
    all[1].close();
    const p2 = new Client(m).do({ t: 'join', room: code, name: 'P2', token: seatToken });
    expect(p2.view).toMatchObject({ you: p2Seat, spectator: false });
    // A second window of the same spectator replaces the first.
    const again = watcher(m, code, 'Cy', token);
    expect(back.lastError()?.code).toBe('replaced');
    expect(again.view.spectators.filter((s) => s.name === 'Cy')).toHaveLength(1);
  });

  it('leave for good, and the room keeps at most SPECTATOR_MAX', () => {
    const m = manager();
    const { host, code } = table(m, 2);
    const w = watcher(m, code);
    const token = w.joined.token;
    w.do({ t: 'leave' });
    expect(host.view.spectators).toEqual([]);
    // After an explicit leave the token is forgotten: a new spectator.
    expect(watcher(m, code, 'W', token).joined.token).not.toBe(token);
    const crowd = Array.from({ length: SPECTATOR_MAX - 1 }, (_, i) => watcher(m, code, `S${i}`));
    expect(host.view.spectators).toHaveLength(SPECTATOR_MAX);
    const one = watcher(m, code, 'One too many');
    expect(one.lastError()).toMatchObject({ code: 'spectators-full', params: { max: SPECTATOR_MAX } });
    // Spectators who dropped make room.
    crowd[0].close();
    expect(watcher(m, code, 'Now fits').view.spectator).toBe(true);
  });

  it('come back as spectators after a host restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'boredgame-test-'));
    dirs.push(dir);
    const m1 = manager({ dataDir: dir, saveDebounceMs: 1 });
    const { host, code } = table(m1, 2);
    const w = watcher(m1, code, 'Dee');
    host.do({ t: 'start' });
    const token = w.joined.token;
    m1.dispose();
    const m2 = manager({ dataDir: dir });
    const back = watcher(m2, code, 'Dee', token);
    expect(back.joined.token).toBe(token);
    expect(back.view).toMatchObject({ spectator: true, phase: 'playing', spectators: [{ name: 'Dee', you: true }] });
    expect(back.game.hand).toEqual([]);
  });
});

describe('team and cooperative results', () => {
  it('a cooperative game reads as one outcome and adds nobody to the win tally', async () => {
    const m = manager();
    const { host, all } = table(m, 2, 'coop');
    host.do({ t: 'config', config: { options: { tricks: 3 } } });
    host.do({ t: 'start' });
    for (let t = 0; t < 3; t++) {
      for (const c of all) c.do({ t: 'act', action: { type: 'pick', card: c.game.hand[0] } });
      await until(() => host.game.trick === t + 1);
    }
    expect(host.view.result?.outcome).toEqual({ kind: 'coop', title: 'coop.score' });
    expect(host.view.tally).toEqual([]);
  });
});
