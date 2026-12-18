// End-to-end server tests against the real `node server/main.ts` child process.
// Owner: agent "engine-net".
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import type { ServerMsg, SnapshotMsg, WelcomeMsg } from '../../shared/protocol.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let proc: ChildProcess;
let port = 0;
let logs = '';

before(async () => {
  proc = spawn(process.execPath, ['server/main.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1', CW_DEBUG: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr!.on('data', (d) => { logs += d; });
  port = await new Promise<number>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start:\n' + logs)), 10000);
    proc.stdout!.on('data', (d) => {
      logs += d;
      const m = /listening on port (\d+)/.exec(logs);
      if (m) { clearTimeout(t); resolve(Number(m[1])); }
    });
    proc.on('exit', (c) => reject(new Error(`server exited ${c}:\n${logs}`)));
  });
});
after(() => { proc?.kill(); });

class C {
  ws: WebSocket;
  msgs: ServerMsg[] = [];
  closed = false;
  private waiters: (() => void)[] = [];
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('message', (d) => { this.msgs.push(JSON.parse(String(d))); this.waiters.splice(0).forEach((w) => w()); });
    this.ws.on('close', () => { this.closed = true; this.waiters.splice(0).forEach((w) => w()); });
    this.ws.on('error', () => {});
  }
  open() { return new Promise<void>((r, j) => { this.ws.once('open', () => r()); this.ws.once('error', j); }); }
  send(o: unknown) { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); }
  async wait<T extends ServerMsg>(pred: (m: ServerMsg) => boolean, ms = 3000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const i = this.msgs.findIndex(pred);
      if (i >= 0) return this.msgs.splice(i, 1)[0] as T;
      if (Date.now() > end) throw new Error('timeout waiting for message');
      await new Promise<void>((r) => { this.waiters.push(r); setTimeout(r, 50); });
    }
  }
  latestSnap(): SnapshotMsg | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i].type === 'snapshot') return this.msgs[i] as SnapshotMsg;
    return undefined;
  }
  close() { this.ws.close(); }
}

async function hello(name: string, action: 'create' | 'join', code?: string) {
  const c = new C();
  await c.open();
  c.send({ type: 'hello', name, action, code });
  const m = await c.wait((x) => x.type === 'welcome' || x.type === 'error');
  return { c, m };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errCode = (m: ServerMsg) => (m.type === 'error' ? m.code : m.type);

test('create + join, sanitised names, room_full, room_not_found, bad_name, host handover', async () => {
  const { c: host, m } = await hello('  Neo\u0007​  ', 'create');
  assert.equal(m.type, 'welcome');
  const w = m as WelcomeMsg;
  assert.match(w.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
  assert.equal(w.debug, true);
  assert.ok(w.destr.length > 10);
  const others: C[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await hello(i === 0 ? 'Neo' : `P${i}`, 'join', w.code.toLowerCase());
    assert.equal(r.m.type, 'welcome');
    others.push(r.c);
  }
  const snap = await host.wait<SnapshotMsg>((x) => x.type === 'snapshot' && (x as SnapshotMsg).players.length === 5);
  assert.deepEqual(snap.players.map((p) => p.name).sort(), ['Neo', 'Neo2', 'P1', 'P2', 'P3']);
  assert.equal(snap.players.filter((p) => p.host).length, 1);
  assert.ok(snap.players.find((p) => p.id === w.you)!.host);
  assert.equal(new Set(snap.players.map((p) => p.color)).size, 5);

  const sixth = await hello('Six', 'join', w.code);
  assert.equal(errCode(sixth.m), 'room_full');
  const bad = await hello('X', 'join', 'ZZZZ');
  assert.equal(errCode(bad.m), 'room_not_found');
  const noname = await hello(' \u0000 ', 'create');
  assert.equal(errCode(noname.m), 'bad_name');

  host.close();
  const ev = await others[0].wait<SnapshotMsg>((x) => x.type === 'snapshot' && (x as SnapshotMsg).events.some((e) => e.t === 'host'));
  const hostEv = ev.events.find((e) => e.t === 'host') as { id: string };
  assert.equal(ev.players.find((p) => p.host)!.id, hostEv.id);
  for (const o of others) o.close();
});

test('garbage does not crash or move anyone; inputs move a player', async () => {
  const { c, m } = await hello('Junk', 'create');
  const w = m as WelcomeMsg;
  c.send({ type: 'debug', op: 'clearNpcs' }); // hostile npcs could push the player around
  const { c: watcher } = await hello('Watcher', 'join', w.code);
  await watcher.wait((x) => x.type === 'snapshot');
  await sleep(300);
  const start = watcher.latestSnap()!.players.find((p) => p.id === w.you)!;

  const junk: unknown[] = [
    'not json', '{', '[]', 'null', '42', '"str"', { type: 'input' }, { type: 'input', frames: 'x' },
    { type: 'input', frames: Array.from({ length: 50 }, (_, i) => ({ seq: i + 1, mx: 1, my: 0, aim: 0, b: 0, slot: 1 })) },
    { type: 'input', frames: [{ seq: 'a', mx: 1, my: 0 }] }, { type: 'input', frames: [{ seq: 1.5, mx: 1, my: 0 }] },
    { type: 'input', frames: [{ seq: 1, mx: null, my: 0 }] }, { type: 'input', frames: [{ seq: 1, mx: 'NaN', my: 0 }] },
    { type: 'input', frames: [{ seq: -5, mx: 1, my: 0 }] }, { type: 'input', frames: [null, 1, 'x'] },
    { type: 'input', frames: [{ seq: 1e300, mx: 1, my: 0 }] },
    { type: 'cmd', cmd: 'nuke' }, { type: 'debug', op: 'teleport', x: 'a', y: {} },
    { type: 'debug', op: 'damage', target: { x: 1 }, amount: 'lots' },
    { type: 'debug', op: 'spawnVehicle', kind: '__proto__', x: 1, y: 1, angle: 0 },
    { type: 'debug', op: 'explode', x: null }, { type: 'debug', op: 'nope' },
    { type: 'hello', name: 'again', action: 'create' }, { type: 'ping', t: 'x' }, { type: { a: 1 } },
    '{"type":"input","frames":[{"seq":1,"mx":1e999,"my":0}]}',
  ];
  for (const j of junk) c.send(j);
  await sleep(500);
  const now = watcher.latestSnap()!.players.find((p) => p.id === w.you)!;
  assert.ok(Math.hypot(now.x - start.x, now.y - start.y) < 0.5, `junk must not move the player ${JSON.stringify([start, now])}`);
  // a huge message: ws closes that socket (1009), server survives
  c.send('x'.repeat(200_000));
  await sleep(300);
  assert.ok(c.closed, 'oversized message closes the socket');

  const { c: mover, m: m2 } = await hello('Runner', 'join', w.code);
  assert.equal(m2.type, 'welcome');
  const me = (m2 as WelcomeMsg).you;
  await mover.wait((x) => x.type === 'snapshot');
  await sleep(200);
  const p0 = mover.latestSnap()!.players.find((p) => p.id === me)!;
  let seq = 0;
  for (let i = 0; i < 20; i++) {
    mover.send({ type: 'input', frames: [{ seq: ++seq, mx: i % 2 ? 1 : 0.7, my: 5, aim: 1e9, b: 0xffff & ~4, slot: 99 }] });
    await sleep(33);
  }
  await sleep(300);
  const s1 = mover.latestSnap()!;
  assert.equal(s1.ack, seq);
  const p1 = s1.players.find((p) => p.id === me)!;
  assert.ok(Math.abs(p1.aim) <= Math.PI + 0.01, 'aim wrapped');
  assert.ok(Math.hypot(p1.x - p0.x, p1.y - p0.y) > 5, `input moved the player ${JSON.stringify([p0.x, p0.y, p1.x, p1.y])}`);
  // stale seqs are ignored
  const ack = s1.ack;
  mover.send({ type: 'input', frames: [{ seq: 1, mx: 1, my: 0, aim: 0, b: 0, slot: 1 }] });
  await sleep(200);
  assert.equal(mover.latestSnap()!.ack, ack);
  watcher.close(); mover.close();
  assert.ok(!/ERROR/.test(logs), 'no errors logged:\n' + logs);
});

test('non-host reset ignored; host reset sends mapReset to all', async () => {
  const { c: host, m } = await hello('Host', 'create');
  const w = m as WelcomeMsg;
  const { c: guest } = await hello('Guest', 'join', w.code);
  guest.send({ type: 'cmd', cmd: 'resetMap' });
  await sleep(400);
  assert.ok(!guest.msgs.some((x) => x.type === 'mapReset'));
  assert.ok(!host.msgs.some((x) => x.type === 'mapReset'));
  host.send({ type: 'cmd', cmd: 'resetMap' });
  const r1 = await host.wait<Extract<ServerMsg, { type: 'mapReset' }>>((x) => x.type === 'mapReset');
  const r2 = await guest.wait<Extract<ServerMsg, { type: 'mapReset' }>>((x) => x.type === 'mapReset');
  assert.equal(r1.round, w.round + 1);
  assert.equal(r1.seed, r2.seed);
  assert.equal(r1.by, w.you);
  assert.ok(r1.destr.length > 10);
  const snap = await guest.wait<SnapshotMsg>((x) => x.type === 'snapshot' && (x as SnapshotMsg).events.some((e) => e.t === 'mapReset'));
  assert.ok(snap.players.every((p) => p.kills === 0));
  host.close(); guest.close();
});

test('ping -> pong; http answers; no path traversal', async () => {
  const c = new C();
  await c.open();
  c.send({ type: 'ping', t: 123.5 });
  const p = await c.wait((x) => x.type === 'pong');
  assert.equal((p as { t: number }).t, 123.5);
  c.close();
  const res = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(res.status, 200);
  for (const u of ['/..%2f..%2fpackage.json', '/../package.json', '/%2e%2e/%2e%2e/package.json', '/assets/../../package.json']) {
    const r = await fetch(`http://127.0.0.1:${port}${u}`);
    assert.ok(!(await r.text()).includes('"name": "cyberwar2050"'), u);
  }
});
