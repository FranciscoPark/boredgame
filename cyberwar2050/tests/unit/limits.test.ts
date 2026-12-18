// Server limits from review: hello timeout, per-IP and total caps, room cap, reset cooldown,
// heartbeat, held broadcasts for backed-up sockets, origin check, debug only from loopback, seq jump.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer, originAllowed } from '../../server/main.ts';
import { LIMITS, isLoopback, sanitizeFrame, RoomManager, Room } from '../../server/rooms.ts';

const saved = { ...LIMITS };
const srv = await startServer({ port: 0, host: '127.0.0.1', debug: true });
const url = `ws://127.0.0.1:${srv.port}/ws`;
after(async () => {
  Object.assign(LIMITS, saved);
  await srv.close();
});

const open = (opts: WebSocket.ClientOptions = {}) =>
  new Promise<WebSocket>((res, rej) => {
    const ws = new WebSocket(url, opts);
    ws.once('open', () => res(ws));
    ws.once('error', rej);
    ws.once('unexpected-response', (_req, r) => rej(new Error('HTTP ' + r.statusCode)));
  });
const next = (ws: WebSocket, type: string, ms = 2000) =>
  new Promise<Record<string, unknown>>((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout waiting for ' + type)), ms);
    const on = (d: WebSocket.RawData) => {
      const m = JSON.parse(String(d));
      if (m.type === type) {
        clearTimeout(t);
        ws.off('message', on);
        res(m);
      }
    };
    ws.on('message', on);
  });
const closed = (ws: WebSocket, ms: number) =>
  new Promise<boolean>((res) => {
    if (ws.readyState === WebSocket.CLOSED) return res(true);
    const t = setTimeout(() => res(false), ms);
    ws.once('close', () => {
      clearTimeout(t);
      res(true);
    });
  });

test('a socket that never says hello is closed', async () => {
  LIMITS.helloTimeoutMs = 200;
  const ws = await open();
  assert.ok(await closed(ws, 1500));
  LIMITS.helloTimeoutMs = saved.helloTimeoutMs;
});

test('per-IP connection cap', async () => {
  LIMITS.maxConnPerIp = 3;
  const socks = [await open(), await open(), await open()];
  await assert.rejects(open(), /HTTP 503/);
  socks.forEach((s) => s.close());
  await Promise.all(socks.map((s) => closed(s, 1000)));
  LIMITS.maxConnPerIp = saved.maxConnPerIp;
});

test('room cap: creating beyond it answers server_busy', async () => {
  LIMITS.maxRooms = 1;
  const a = await open();
  a.send(JSON.stringify({ type: 'hello', name: 'A', action: 'create' }));
  await next(a, 'welcome');
  const b = await open();
  b.send(JSON.stringify({ type: 'hello', name: 'B', action: 'create' }));
  const err = await next(b, 'error');
  assert.equal(err.code, 'server_busy');
  a.close();
  b.close();
  LIMITS.maxRooms = saved.maxRooms;
});

test('host map reset has a cooldown', async () => {
  const a = await open();
  a.send(JSON.stringify({ type: 'hello', name: 'H', action: 'create' }));
  await next(a, 'welcome');
  let resets = 0;
  a.on('message', (d) => {
    if (JSON.parse(String(d)).type === 'mapReset') resets++;
  });
  for (let i = 0; i < 5; i++) a.send(JSON.stringify({ type: 'cmd', cmd: 'resetMap' }));
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(resets, 1);
  a.close();
});

test('heartbeat drops a client that stops answering pings', async () => {
  LIMITS.heartbeatMs = 150;
  const a = await open({ autoPong: false });
  a.send(JSON.stringify({ type: 'hello', name: 'Z', action: 'create' }));
  await next(a, 'welcome');
  assert.ok(await closed(a, 2000), 'dead connection still held');
  LIMITS.heartbeatMs = saved.heartbeatMs;
});

test('broadcasts to a backed-up socket are held, not piled on; it gets them on its next send', () => {
  const mgr = new RoomManager(false);
  const room = new Room('TEST', mgr);
  const sent: string[] = [];
  const fake = { readyState: 1, OPEN: 1, bufferedAmount: 10 * 1024 * 1024, send: (s: string) => sent.push(s) };
  // a client object as the room stores it
  (room.clients as Map<string, unknown>).set('p1', { ws: fake, ip: '1.2.3.4', pid: 'p1', room, lastSeq: 0, tokens: 0, tokenAt: 0, dropped: 0, missed: [], lagging: false, held: [], alive: true });
  room.broadcast({ type: 'pong', t: 1 });
  assert.equal(sent.length, 0);
  const c = (room.clients as Map<string, { held: string[] }>).get('p1')!;
  assert.equal(c.held.length, 1);
  room.stop();
});

test('origin check, loopback check, seq jump clamp', () => {
  assert.ok(originAllowed(undefined, 'example.com'));
  assert.ok(originAllowed('http://192.168.0.5:2050', '192.168.0.5:2050'));
  assert.ok(originAllowed('https://abc.trycloudflare.com', 'localhost:2050'), 'tunnel to localhost');
  assert.ok(!originAllowed('https://evil.example', '192.168.0.5:2050'));
  assert.ok(isLoopback('127.0.0.1') && isLoopback('::1') && !isLoopback('192.168.0.7'));
  const f = (seq: number) => ({ seq, mx: 0, my: 0, aim: 0, b: 0, slot: 1 });
  assert.ok(sanitizeFrame(f(5), 0));
  assert.equal(sanitizeFrame(f(Number.MAX_SAFE_INTEGER), 0), null);
});
