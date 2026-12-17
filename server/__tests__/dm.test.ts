import { afterEach, describe, expect, it } from 'vitest';
import type { GameEngine } from '../../src/core/engine.ts';
import { type ClientMsg, type DmLine, type RoomView, type ServerMsg, DM_KEEP, DM_MAX } from '../../src/core/protocol.ts';
import highcard from '../../src/games/highcard/engine.ts';
import { loadGames } from '../games.ts';
import { type Conn, DEFAULT_ROOM_OPTIONS, DM_BURST, type Room, RoomManager, Room as RoomClass } from '../room.ts';

/** A game that asks for private messages to start switched off (as a hidden-role game might). */
const secret: GameEngine = { ...highcard, id: 'secret', privateMessages: false };
const games = new Map<string, GameEngine>([
  [highcard.id, highcard],
  [secret.id, secret],
]);
const managers: RoomManager[] = [];
afterEach(() => {
  for (const m of managers.splice(0)) m.dispose();
});

function manager() {
  const m = new RoomManager(games, { timeScale: 0.01, stepScale: 0, botDelayMs: 5, awayTimeoutSec: 2, seed: 'test' }, { pinAttemptsPerIp: 100, pinAttemptsPerRoom: 100 });
  managers.push(m);
  return m;
}

let ipSeq = 0;
class Client implements Conn {
  inbox: ServerMsg[] = [];
  room: Room | null = null;
  ip = `10.0.1.${++ipSeq}`;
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
  get joined() {
    return [...this.inbox].reverse().find((m) => m.t === 'joined') as Extract<ServerMsg, { t: 'joined' }>;
  }
  get pid() {
    return this.view.seats[this.view.you].pid;
  }
  /** Every private message this socket was sent, from 'dm' and 'dms'. */
  dms(): DmLine[] {
    return this.inbox.flatMap((m) => (m.t === 'dm' ? [m.line] : m.t === 'dms' ? m.lines : []));
  }
  /** The last 'dms' history (a join). */
  history(): DmLine[] | undefined {
    const last = [...this.inbox].reverse().find((m) => m.t === 'dms');
    return last && last.t === 'dms' ? last.lines : undefined;
  }
  lastError() {
    return [...this.inbox].reverse().find((m) => m.t === 'error') as Extract<ServerMsg, { t: 'error' }> | undefined;
  }
  /** Everything this socket ever received, as text: a secret must not appear anywhere in it. */
  heard(): string {
    return JSON.stringify(this.inbox);
  }
  close() {
    this.room?.disconnect(this);
  }
}

/** A lobby with three seated players (host first) and a spectator. */
function table(game = 'highcard') {
  const m = manager();
  const host = new Client(m).do({ t: 'create', name: 'Ana', game });
  const code = host.view.code;
  const bo = new Client(m).do({ t: 'join', room: code, name: 'Bo' });
  const cy = new Client(m).do({ t: 'join', room: code, name: 'Cy' });
  const watcher = new Client(m).do({ t: 'join', room: code, name: 'Wes', watch: true });
  return { m, code, host, bo, cy, watcher };
}

describe('private messages', () => {
  it('reach the sender and the recipient only: never a third player, a spectator, or any room view', () => {
    const { host, bo, cy, watcher } = table();
    const secret = '민지한테만: 서울 팔지 마';
    host.do({ t: 'dm', to: bo.pid, text: secret });

    for (const c of [host, bo]) {
      const got = c.dms().filter((l) => l.text === secret);
      expect(got).toHaveLength(1);
      expect(got[0]).toMatchObject({ from: host.pid, to: bo.pid });
    }
    // The third player and the spectator heard nothing of it, in any message.
    expect(cy.heard()).not.toContain(secret);
    expect(watcher.heard()).not.toContain(secret);
    expect(cy.dms()).toEqual([]);
    // Not even the two of them get it inside a room view (which is built for every viewer alike).
    for (const c of [host, bo]) {
      for (const msg of c.inbox) if (msg.t === 'room') expect(JSON.stringify(msg)).not.toContain(secret);
    }
  });

  it('stays private after the game starts, the seats are redrawn, and someone reconnects', () => {
    const { m, code, host, bo, cy, watcher } = table();
    const pids = { host: host.pid, bo: bo.pid, cy: cy.pid };
    host.do({ t: 'config', config: { fillBots: true, players: 4 } });
    host.do({ t: 'start' });
    // The play order was drawn (seat numbers may change); the public ids did not.
    expect(bo.pid).toBe(pids.bo);
    expect(cy.pid).toBe(pids.cy);
    bo.do({ t: 'dm', to: pids.cy, text: 'Cy, Ana is bluffing' });
    expect(cy.dms().map((l) => l.text)).toContain('Cy, Ana is bluffing');
    expect(host.heard()).not.toContain('Ana is bluffing');
    expect(watcher.heard()).not.toContain('Ana is bluffing');

    // The host drops and comes back with its token: it gets its own conversations only (none here).
    host.close();
    const back = new Client(m).do({ t: 'join', room: code, name: 'Ana', token: host.joined.token });
    expect(back.history()).toEqual([]);
    expect(back.heard()).not.toContain('Ana is bluffing');
  });

  it('gives a reconnecting player their own conversations back, by token or by name + PIN', () => {
    const { m, code, host, bo, cy } = table();
    host.do({ t: 'dm', to: bo.pid, text: 'one' });
    bo.do({ t: 'dm', to: host.pid, text: 'two' });
    cy.do({ t: 'dm', to: host.pid, text: 'not for Bo' });
    host.do({ t: 'start' });

    bo.close();
    const sameBrowser = new Client(m).do({ t: 'join', room: code, name: 'Bo', token: bo.joined.token });
    expect(sameBrowser.history()?.map((l) => l.text)).toEqual(['one', 'two']);

    sameBrowser.close();
    const otherDevice = new Client(m).do({ t: 'join', room: code, name: 'Bo', pin: bo.joined.pin });
    expect(otherDevice.history()?.map((l) => l.text)).toEqual(['one', 'two']);
    expect(otherDevice.heard()).not.toContain('not for Bo');

    // The host sees both of its conversations, oldest first.
    host.close();
    const hostBack = new Client(m).do({ t: 'join', room: code, name: 'Ana', token: host.joined.token });
    expect(hostBack.history()?.map((l) => l.text)).toEqual(['one', 'two', 'not for Bo']);
  });

  it('reach every connection of the recipient as it is now, and nobody once they are away', () => {
    const { m, code, host, bo } = table();
    host.do({ t: 'start' });
    bo.close();
    host.do({ t: 'dm', to: bo.pid, text: 'while you were away' });
    expect(bo.heard()).not.toContain('while you were away');
    const back = new Client(m).do({ t: 'join', room: code, name: 'Bo', token: bo.joined.token });
    expect(back.history()?.map((l) => l.text)).toEqual(['while you were away']);
  });

  it('refuses a recipient that is not another seated person in this room', () => {
    const { host, bo, watcher } = table();
    for (const to of [host.pid, 'nobody', '', 42, undefined]) {
      host.inbox = [];
      host.do({ t: 'dm', to, text: 'hi' } as ClientMsg);
      expect(host.lastError()?.code).toBe('dm-to');
      expect(host.dms()).toEqual([]);
    }
    // A computer seat has no pid and cannot be written to.
    host.do({ t: 'config', config: { fillBots: true, players: 4 } });
    host.do({ t: 'start' });
    const bot = host.view.seats.find((s) => s.kind === 'bot')!;
    expect(bot.pid).toBe('');
    host.do({ t: 'dm', to: bot.pid, text: 'hi' });
    expect(host.lastError()?.code).toBe('dm-to');
    // A spectator can neither send one…
    watcher.do({ t: 'dm', to: bo.pid, text: 'psst' });
    expect(watcher.lastError()?.code).toBe('dm-seat');
    expect(bo.heard()).not.toContain('psst');
    // …nor be written to: spectators have no pid.
    expect(watcher.view.seats.every((s) => s.pid === '' || s.kind === 'human')).toBe(true);
  });

  it('never shows a rejoin token as a public id', () => {
    const { host, bo, cy } = table();
    for (const c of [host, bo, cy]) {
      expect(c.pid).toMatch(/^[0-9a-f]{8}$/);
      expect(c.joined.token).not.toContain(c.pid);
    }
    expect(new Set([host.pid, bo.pid, cy.pid]).size).toBe(3);
  });

  it('cleans and caps the text, and drops an empty one', () => {
    const { host, bo } = table();
    host.do({ t: 'dm', to: bo.pid, text: 'x'.repeat(DM_MAX + 50) });
    expect(bo.dms().at(-1)?.text).toHaveLength(DM_MAX);
    host.do({ t: 'dm', to: bo.pid, text: '  \u0000‮  ' });
    expect(bo.dms()).toHaveLength(1);
    host.do({ t: 'dm', to: bo.pid, text: '  안녕\n하세요  ' });
    expect(bo.dms().at(-1)?.text).toBe('안녕 하세요');
  });

  it('rate-limits a burst, across all partners together', () => {
    const { host, bo, cy } = table();
    for (let i = 0; i < DM_BURST; i++) host.do({ t: 'dm', to: i % 2 ? bo.pid : cy.pid, text: `m${i}` });
    expect(host.lastError()).toBeUndefined();
    host.do({ t: 'dm', to: bo.pid, text: 'one too many' });
    expect(host.lastError()?.code).toBe('rate-dm');
    expect(bo.heard()).not.toContain('one too many');
  });

  it('keeps a bounded history per pair', () => {
    const { m, code, host, bo, cy } = table();
    const room = host.room!;
    // Around the rate limit: send from both sides with the clock moved on.
    const realNow = Date.now;
    let t = realNow();
    Date.now = () => t;
    try {
      for (let i = 0; i < DM_KEEP + 20; i++) {
        t += 2000;
        (i % 2 ? bo : host).do({ t: 'dm', to: i % 2 ? host.pid : bo.pid, text: `n${i}` });
      }
      t += 2000;
      cy.do({ t: 'dm', to: host.pid, text: 'cy keeps its own' });
    } finally {
      Date.now = realNow;
    }
    expect(room).toBe(host.room);
    bo.close();
    const back = new Client(m).do({ t: 'join', room: code, name: 'Bo', token: bo.joined.token });
    const lines = back.history()!;
    expect(lines).toHaveLength(DM_KEEP);
    expect(lines[0].text).toBe('n20');
    expect(lines.at(-1)?.text).toBe(`n${DM_KEEP + 19}`);
  });

  it('can be switched off by the host, in the lobby and during a game, and not by anyone else', () => {
    const { host, bo } = table();
    expect(host.view.config.dm).toBe(true);
    bo.do({ t: 'config', config: { dm: false } });
    expect(bo.lastError()?.code).toBe('host');
    host.do({ t: 'config', config: { dm: false } });
    expect(bo.view.config.dm).toBe(false);
    bo.do({ t: 'dm', to: host.pid, text: 'blocked' });
    expect(bo.lastError()?.code).toBe('dm-off');
    expect(host.heard()).not.toContain('blocked');

    host.do({ t: 'start' });
    host.do({ t: 'config', config: { dm: true } });
    expect(host.lastError()?.code).not.toBe('started');
    expect(bo.view.config.dm).toBe(true);
    // Only the live switches may change mid-game.
    host.do({ t: 'config', config: { dm: false, timer: 30 } });
    expect(host.lastError()?.code).toBe('started');
    expect(bo.view.config.dm).toBe(true);
    bo.do({ t: 'dm', to: host.pid, text: 'allowed again' });
    expect(host.dms().map((l) => l.text)).toContain('allowed again');
  });

  it('starts switched off in a game that asks for it (engine.privateMessages: false)', () => {
    const { host, bo } = table('secret');
    expect(host.view.config.dm).toBe(false);
    host.do({ t: 'dm', to: bo.pid, text: 'x' });
    expect(host.lastError()?.code).toBe('dm-off');
  });

  it('start off in the hidden-role games (Avalon, Skull) and on in every other game', async () => {
    const all = await loadGames();
    const m = new RoomManager(all, { stepScale: 0, seed: 'test' });
    managers.push(m);
    for (const id of all.keys()) {
      const room = m.create(id);
      if (typeof room === 'string') throw new Error(room);
      expect([id, room.config.dm]).toEqual([id, !['avalon', 'skull'].includes(id)]);
    }
  });

  it('forgets the conversations of a player who leaves the lobby; whoever comes next starts clean', () => {
    const { m, code, host, bo } = table();
    host.do({ t: 'dm', to: bo.pid, text: 'before you left' });
    const oldPid = bo.pid;
    bo.do({ t: 'leave' });
    const newcomer = new Client(m).do({ t: 'join', room: code, name: 'Bo' });
    expect(newcomer.pid).not.toBe(oldPid);
    expect(newcomer.history()).toEqual([]);
    expect(newcomer.heard()).not.toContain('before you left');
    host.close();
    const hostBack = new Client(m).do({ t: 'join', room: code, name: 'Ana', token: host.joined.token });
    expect(hostBack.history()).toEqual([]);
  });

  it('survives a host restart (snapshot and restore), pids and all', () => {
    const { host, bo, cy } = table();
    host.do({ t: 'dm', to: bo.pid, text: 'saved' });
    cy.do({ t: 'dm', to: bo.pid, text: 'also saved' });
    const snap = JSON.parse(JSON.stringify(host.room!.snapshot()));
    // A damaged save: a repeated id with extra fields, and an over-long line. One copy each, cleaned.
    snap.dms.push({ ...snap.dms[0], text: 'duplicate', extra: 'x' }, { id: 99, from: cy.pid, to: bo.pid, text: 'y'.repeat(DM_MAX + 10), at: Date.now() });
    const room = RoomClass.restore(snap, highcard, { ...DEFAULT_ROOM_OPTIONS, stepScale: 0 });
    try {
      const again = new Client(manager());
      room.join(again, 'Bo', bo.joined.token);
      expect(again.pid).toBe(bo.pid);
      const restored = again.history()!;
      expect(restored.map((l) => l.text.slice(0, 5))).toEqual(['saved', 'also ', 'yyyyy']);
      expect(restored.at(-1)!.text).toHaveLength(DM_MAX);
      expect(Object.keys(restored[0]).sort()).toEqual(['at', 'from', 'id', 'text', 'to']);
      // New messages carry on after the saved ids.
      room.handle(again, { t: 'dm', to: host.pid, text: 'after restart' });
      expect(again.dms().at(-1)?.id).toBeGreaterThan(Math.max(...again.history()!.map((l) => l.id)));
    } finally {
      room.dispose();
    }
  });

  it('restores a room saved before private messages: humans get a pid, computers none', () => {
    const { host } = table();
    host.do({ t: 'config', config: { fillBots: true, players: 4 } });
    host.do({ t: 'start' });
    const snap = JSON.parse(JSON.stringify(host.room!.snapshot()));
    for (const s of snap.seats) delete s.pid;
    delete snap.dms;
    delete snap.dmSeq;
    delete snap.config.dm;
    // A damaged line is skipped rather than poisoning the ids that follow.
    snap.dms = [{ id: 'x', from: 'a', to: 'b', text: 'bad' }];
    const room = RoomClass.restore(snap, highcard, { ...DEFAULT_ROOM_OPTIONS, stepScale: 0 });
    try {
      const view = room.view(0);
      expect(view.config.dm).toBe(true);
      for (const s of view.seats) expect(s.pid === '').toBe(s.kind !== 'human');
      const [a, b] = view.seats.filter((s) => s.kind === 'human');
      const out: ServerMsg[] = [];
      room.join({ send: (m) => out.push(m) }, a.name, snap.seats.find((s: { name: string }) => s.name === a.name).token);
      room.handle([...(room as unknown as { conns: Map<Conn, unknown> }).conns.keys()][0], { t: 'dm', to: b.pid, text: 'ok' });
      const sent = out.find((m) => m.t === 'dm');
      expect(sent && sent.t === 'dm' && sent.line.id).toBe(1);
    } finally {
      room.dispose();
    }
  });
});
