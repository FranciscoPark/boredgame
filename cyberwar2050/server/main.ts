// CYBER WAR 2050 server: static hosting of dist/ + the game WebSocket. Owner: agent "engine-net".
// Run: node server/main.ts   (env: PORT, HOST, CW_DEBUG=1)
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { SERVER_PORT, WS_PATH } from '../shared/constants.ts';
import { log, logError } from './log.ts';
import { RoomManager } from './rooms.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '..', 'dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const NO_BUILD_PAGE = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>CYBER WAR 2050</title>
<body style="background:#0b0b14;color:#22e6ff;font-family:monospace;padding:40px">
<h1>CYBER WAR 2050</h1><p>클라이언트 빌드가 없습니다. 먼저 <code>npm run build</code> 를 실행하세요.</p>
<p>The client is not built yet. Run <code>npm run build</code> first (or use <code>npm run host</code>).</p></body></html>`;

function sendText(res: http.ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, st: fs.Stats): void {
  const ext = path.extname(file).toLowerCase();
  const rel = path.relative(DIST, file).split(path.sep).join('/');
  const hashed = rel.startsWith('assets/') || /[.-][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(rel);
  res.writeHead(200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': ext === '.html' ? 'no-cache' : hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
    'Last-Modified': st.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  } catch {
    return sendText(res, 400, 'bad request');
  }
  if (pathname.includes('\0')) return sendText(res, 400, 'bad request');
  if (pathname === '/healthz') return sendText(res, 200, 'ok');

  const index = path.join(DIST, 'index.html');
  if (!fs.existsSync(index)) return sendText(res, 200, NO_BUILD_PAGE, 'text/html; charset=utf-8');

  const file = path.resolve(DIST, '.' + path.posix.normalize('/' + pathname));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return sendText(res, 403, 'forbidden');
  fs.stat(file, (err, st) => {
    if (!err && st.isFile()) {
      // a symlink inside dist must not lead outside it
      let real = '';
      try {
        real = fs.realpathSync(file);
      } catch {
        return sendText(res, 404, 'not found');
      }
      const realDist = fs.realpathSync(DIST);
      if (real !== realDist && !real.startsWith(realDist + path.sep)) return sendText(res, 403, 'forbidden');
      return serveFile(req, res, file, st);
    }
    // SPA fallback only for extension-less paths; missing assets are real 404s
    if (path.extname(pathname)) return sendText(res, 404, 'not found');
    fs.stat(index, (err2, st2) => {
      if (err2) return sendText(res, 200, NO_BUILD_PAGE, 'text/html; charset=utf-8');
      serveFile(req, res, index, st2);
    });
  });
}

export interface StartedServer {
  port: number;
  close(): Promise<void>;
}

export function startServer(opts: { port: number; host: string; debug: boolean }): Promise<StartedServer> {
  const rooms = new RoomManager(opts.debug);
  const server = http.createServer((req, res) => {
    try {
      handleHttp(req, res);
    } catch (err) {
      logError('http handler', err);
      if (!res.headersSent) sendText(res, 500, 'error');
      else res.destroy();
    }
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 3 }, serverMaxWindowBits: 13, concurrencyLimit: 10 },
  });
  wss.on('error', (err) => logError('wss', err));

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    let pathname = '';
    try { pathname = new URL(req.url ?? '/', 'http://x').pathname; } catch { /* bad url */ }
    if (pathname !== WS_PATH) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const ip = (req.socket.remoteAddress ?? '?').replace(/^::ffff:/, '');
    if (!originAllowed(req.headers.origin, req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!rooms.canAccept(ip)) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => rooms.handleConnection(ws, ip));
  });
  server.on('clientError', (_err, socket) => socket.destroy());

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => {
      server.off('error', reject);
      server.on('error', (err) => logError('http server', err));
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : opts.port;
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            rooms.shutdown();
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}

/**
 * WebSocket upgrades must come from this game's own page: same host as the Origin, or a loopback
 * Host (a local tunnel such as cloudflared forwards to localhost), or no Origin at all (not a browser).
 */
export function originAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  let oh = '';
  try {
    oh = new URL(origin).hostname;
  } catch {
    return false;
  }
  const hh = (host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const loop = (h: string) => h === 'localhost' || h === '::1' || h.startsWith('127.');
  return oh === hh || loop(hh) || loop(oh);
}

function lanUrls(port: number): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.on('uncaughtException', (err) => logError('uncaughtException', err));
  process.on('unhandledRejection', (err) => logError('unhandledRejection', err));
  const envPort = Number(process.env.PORT);
  const port = process.env.PORT !== undefined && Number.isInteger(envPort) && envPort >= 0 && envPort < 65536 ? envPort : SERVER_PORT;
  const debug = process.env.CW_DEBUG === '1';
  // debug ops can hurt anyone in a room: with CW_DEBUG the server only listens on this machine
  const host = process.env.HOST || (debug ? '127.0.0.1' : '0.0.0.0');
  startServer({ port, host, debug }).then(
    (s) => {
      log(`CYBER WAR 2050 server listening on port ${s.port}${debug ? ' (CW_DEBUG=1: debug ops enabled)' : ''}`);
      log(`  local: http://localhost:${s.port}`);
      if (host === '127.0.0.1') log('  (CW_DEBUG: listening on this machine only; set HOST=0.0.0.0 to expose it — debug ops still only from localhost)');
      else for (const u of lanUrls(s.port)) log(`  LAN:   ${u}   <- 친구들은 이 주소로 접속`);
      if (!fs.existsSync(path.join(DIST, 'index.html'))) log('  note: dist/ missing - run `npm run build` to serve the client');
      const stop = () => {
        log('shutting down');
        s.close().then(() => process.exit(0));
        setTimeout(() => process.exit(0), 1500).unref();
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    },
    (err) => {
      logError(`could not listen on ${host}:${port}`, err);
      process.exit(1);
    },
  );
}
