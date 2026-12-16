import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientMsg, RoomView, ServerMsg } from '../../src/core/protocol.ts';
import highcard, { type View } from '../../src/games/highcard/engine.ts';
import { type Conn, type Room, RoomManager } from '../room.ts';

const games = new Map([[highcard.id, highcard]]);
const managers: RoomManager[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const m of managers.splice(0)) m.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function manager(opts: ConstructorParameters<typeof RoomManager>[1] = {}, mopts: ConstructorParameters<typeof RoomManager>[2] = {}) {
  const m = new RoomManager(games, { timeScale: 0.01, stepScale: 0, botDelayMs: 5, awayTimeoutSec: 2, seed: 'test', ...opts }, mopts);
  managers.push(m);
  return m;
}

/** A fake client: records what it receives and remembers which room it is in. */
class Client implements Conn {
  inbox: ServerMsg[] = [];
  room: Room | null = null;
  ip = '10.0.0.1';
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
    return this.inbox.find((m) => m.t === 'joined') as Extract<ServerMsg, { t: 'joined' }>;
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

/** A client's seat now: seats are drawn in a new play order at every start, so never assume join order. */
const seatOf = (c: Client) => c.view.you;

function table(m: RoomManager, n = 3) {
  const host = new Client(m).do({ t: 'create', name: 'Ana', game: 'highcard' });
  const code = host.view.code;
  const others = Array.from({ length: n - 1 }, (_, i) => new Client(m).do({ t: 'join', room: code, name: `P${i + 2}` }));
  return { host, code, all: [host, ...others] };
}

describe('rooms', () => {
  it('creates a room for a game, joins by code, and refuses unknown games and codes', () => {
    const m = manager();
    const { host, code, all } = table(m, 3);
    expect(code).toMatch(/^[A-Z2-9]{5}$/);
    expect(host.view.gameId).toBe('highcard');
    expect(host.view.hostSeat).toBe(0);
    expect(all[2].view.seats.map((s) => s.name)).toEqual(['Ana', 'P2', 'P3', '']);
    const lost = new Client(m).do({ t: 'create', name: 'X', game: 'nosuchgame' });
    expect(lost.lastError()?.code).toBe('no-game');
    const wrong = new Client(m).do({ t: 'join', room: 'ZZZZZ', name: 'X' });
    expect(wrong.lastError()?.code).toBe('no-room');
  });

  it('gives a second "Ana" a different name', () => {
    const m = manager();
    const { code } = table(m, 1);
    const twin = new Client(m).do({ t: 'join', room: code, name: 'ana' });
    expect(twin.view.seats[1].name).toBe('ana 2');
  });

  it('lets only the host change settings and start; validates settings', () => {
    const m = manager();
    const { host, all } = table(m, 2);
    all[1].do({ t: 'config', config: { timer: 30 } });
    expect(all[1].lastError()?.code).toBe('host');
    host.do({ t: 'config', config: { timer: 31, players: 99, options: { tricks: 7 } } });
    expect(host.view.config).toMatchObject({ timer: 0, players: 6, options: { tricks: 7 } });
    host.do({ t: 'config', config: { options: { tricks: 'lots' } as never } });
    expect(host.view.config.options).toEqual({ tricks: 7 });
    all[1].do({ t: 'start' });
    expect(all[1].lastError()?.code).toBe('host');
  });

  it('needs enough players, or computer players to fill the table', async () => {
    const m = manager();
    const { host } = table(m, 1);
    host.do({ t: 'start' });
    expect(host.lastError()?.code).toBe('need-players');
    host.do({ t: 'config', config: { fillBots: true, players: 3 } });
    host.do({ t: 'start' });
    expect(host.view.phase).toBe('playing');
    expect(host.view.seats.map((s) => s.kind).sort()).toEqual(['bot', 'bot', 'human']);
    expect(host.view.seats[seatOf(host)]).toMatchObject({ kind: 'human', name: 'Ana' });
    // The computers pick by themselves; only Ana is left.
    await until(() => host.view.seats.every((s) => s.pending === (s.seat === seatOf(host))));
  });

  it('sends each player only their own hand', () => {
    const m = manager();
    const { host, all } = table(m, 3);
    host.do({ t: 'start' });
    const room = m.get(host.view.code)!;
    const state = room.state as { hands: number[][] };
    for (const c of all) {
      const i = seatOf(c);
      expect(c.game.hand).toEqual(state.hands[i]);
      const frames = c.inbox.map((x) => JSON.stringify(x)).join('\n');
      for (const [j, hand] of state.hands.entries()) if (j !== i) expect(frames).not.toContain(JSON.stringify(hand));
    }
    // A pick stays secret until everyone has picked.
    const card = state.hands[seatOf(host)][0];
    host.do({ t: 'act', action: { type: 'pick', card } });
    expect(all[1].game.picked).toEqual([0, 1, 2].map((i) => i === seatOf(host)));
    expect(all[1].game.shown).toBeNull();
    expect(JSON.stringify(all[1].game)).not.toMatch(new RegExp(`"myPick":${card}`));
  });

  it('refuses moves out of turn and illegal moves with a rule code', () => {
    const m = manager();
    const { host, all } = table(m, 2);
    host.do({ t: 'start' });
    const hand = host.game.hand;
    host.do({ t: 'act', action: { type: 'pick', card: 999 } });
    expect(host.lastError()).toMatchObject({ code: 'illegal', params: { rule: 'not-in-hand' } });
    host.do({ t: 'act', action: { type: 'pick', card: hand[0] } });
    host.do({ t: 'act', action: { type: 'pick', card: hand[1] } });
    expect(host.lastError()?.code).toBe('not-pending');
    expect(all[1].view.seats[seatOf(host)].pending).toBe(false);
  });

  it('plays a whole game to the results, counts the win, then rematches and goes back to the lobby', async () => {
    const m = manager();
    const { host, all } = table(m, 3);
    host.do({ t: 'config', config: { options: { tricks: 3 } } });
    host.do({ t: 'start' });
    for (let t = 0; t < 3; t++) {
      for (const c of all) c.do({ t: 'act', action: { type: 'pick', card: c.game.hand[0] } });
      await until(() => host.game.trick === t + 1);
    }
    expect(host.view.phase).toBe('over');
    const result = host.view.result!;
    expect(result.standings).toHaveLength(3);
    const winners = result.standings.filter((s) => s.rank === 1).map((s) => host.view.seats[s.seat].name);
    expect(host.view.tally.map((r) => r.name).sort()).toEqual(winners.sort());
    all[1].do({ t: 'ready', on: true });
    expect(host.view.seats[seatOf(all[1])].ready).toBe(true);
    all[1].do({ t: 'rematch' });
    expect(all[1].lastError()?.code).toBe('host');
    host.do({ t: 'rematch' });
    expect(host.view.phase).toBe('playing');
    expect(host.view.gameNo).toBe(2);
    expect(host.view.seats.every((s) => !s.ready)).toBe(true);
    // Back to the lobby is only for a finished game.
    host.do({ t: 'lobby' });
    expect(host.lastError()?.code).toBe('not-over');
  });

  it('keeps the seat of a player who drops, rejoins by token, and by name + PIN from another device', () => {
    const m = manager();
    const { host, code, all } = table(m, 2);
    host.do({ t: 'start' });
    const p2 = all[1];
    const { token, pin } = p2.joined;
    const mine = seatOf(p2);
    p2.close();
    expect(host.view.seats[mine]).toMatchObject({ name: 'P2', connected: false });
    const back = new Client(m).do({ t: 'join', room: code, name: 'P2', token });
    expect(back.joined.seat).toBe(mine);
    expect(back.game.hand).toEqual(p2.game.hand);
    // Another device: the token is unknown there, so a stranger is turned away from the started game...
    const phone = new Client(m).do({ t: 'join', room: code, name: 'P2' });
    expect(phone.lastError()?.code).toBe('started');
    // ...but name + PIN takes the seat, and the old window is told it was replaced.
    const phone2 = new Client(m).do({ t: 'join', room: code, name: 'p2', pin });
    expect(phone2.joined.seat).toBe(mine);
    expect(back.lastError()?.code).toBe('replaced');
    const wrong = new Client(m).do({ t: 'join', room: code, name: 'P2', pin: pin === '0000' ? '1111' : '0000' });
    expect(wrong.lastError()?.code).toBe('pin');
  });

  it('rate-limits PIN guessing', () => {
    const m = manager({}, { pinAttemptsPerIp: 3 });
    const { code } = table(m, 2);
    const guesser = new Client(m);
    for (let i = 0; i < 3; i++) guesser.do({ t: 'join', room: code, name: 'P2', pin: '99' + i + '9' });
    guesser.do({ t: 'join', room: code, name: 'P2', pin: '1234' });
    expect(guesser.lastError()?.code).toBe('rate-pin');
  });

  it('lets the computer move for an away player once their wait runs out (and only while someone is there)', async () => {
    const m = manager({ awayTimeoutSec: 5 }); // 50 ms at timeScale 0.01
    const { host, all } = table(m, 2);
    host.do({ t: 'start' });
    const away = seatOf(all[1]);
    all[1].close();
    const seat = host.view.seats[away];
    expect(seat.connected).toBe(false);
    expect(seat.clock).toBe('away');
    expect(seat.msLeft).toBeGreaterThan(0);
    await until(() => host.game.picked[away]);
    expect(host.game.picked).toEqual([0, 1].map((i) => i === away));
    // The away player is still away (not handed over) and gets the same wait next decision.
    expect(host.view.seats[away].botControl).toBe(false);
  });

  it('turn timer: the computer picks for a player who runs out of time', async () => {
    const m = manager();
    const { host, all } = table(m, 2);
    host.do({ t: 'config', config: { timer: 30 } }); // 300 ms at timeScale 0.01
    host.do({ t: 'start' });
    expect(host.view.seats[seatOf(host)]).toMatchObject({ pending: true, clock: 'timer' });
    all[1].do({ t: 'act', action: { type: 'pick', card: all[1].game.hand[0] } });
    await until(() => host.game.trick === 1, 2000);
  });

  it('host hands an away seat to the computer; the player takes it back', async () => {
    const m = manager({ awayTimeoutSec: 1000 });
    const { host, code, all } = table(m, 2);
    host.do({ t: 'start' });
    const { token } = all[1].joined;
    const p2 = seatOf(all[1]);
    host.do({ t: 'botSeat', seat: p2, on: true });
    expect(host.lastError()?.code).toBe('connected');
    all[1].close();
    host.do({ t: 'botSeat', seat: p2, on: true });
    expect(host.view.seats[p2].botControl).toBe(true);
    await until(() => host.game.picked[p2]);
    const back = new Client(m).do({ t: 'join', room: code, name: 'P2', token });
    expect(back.view.seats[back.view.you]).toMatchObject({ name: 'P2', botControl: true });
    back.do({ t: 'act', action: { type: 'pick', card: back.game.hand[0] } });
    expect(back.lastError()?.code).toBe('bot-seat');
    back.do({ t: 'reclaim' });
    expect(back.view.seats[back.view.you].botControl).toBe(false);
  });

  it('passes the host role on when the host leaves the lobby', () => {
    const m = manager();
    const { host, all } = table(m, 2);
    host.do({ t: 'leave' });
    expect(all[1].view.hostSeat).toBe(0);
    expect(all[1].view.seats[0].name).toBe('P2');
  });

  it('chat: cleaned, capped, rate-limited, kept for everyone', () => {
    const m = manager();
    const { host, all } = table(m, 2);
    host.do({ t: 'chat', text: '  hello\u0007 all  ' });
    expect(all[1].view.chat.at(-1)).toMatchObject({ seat: 0, name: 'Ana', text: 'hello all' });
    host.do({ t: 'chat', text: 'x'.repeat(500) });
    expect(all[1].view.chat.at(-1)!.text).toHaveLength(200);
    for (let i = 0; i < 6; i++) host.do({ t: 'chat', text: `m${i}` });
    expect(host.lastError()?.code).toBe('rate-chat');
  });

  it('saves rooms to disk and restores a game in progress after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'boredgame-test-'));
    dirs.push(dir);
    const m1 = manager({}, { dataDir: dir, saveDebounceMs: 1 });
    const { host, code } = table(m1, 2);
    host.do({ t: 'start' });
    const { token } = host.joined;
    const hand = host.game.hand;
    m1.dispose();
    const m2 = manager({}, { dataDir: dir });
    const back = new Client(m2).do({ t: 'join', room: code, name: 'Ana', token });
    expect(back.view.phase).toBe('playing');
    expect(back.game.hand).toEqual(hand);
    expect(back.view.hostSeat).toBe(back.view.you);
  });
});
