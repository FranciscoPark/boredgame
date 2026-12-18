// Two sessions (headless, muted): each weather forced in turn; frame times, checks and screenshots.
// usage: npm run e2e:weather   (or node tests/e2e/weather.mjs - <secondsPerWeather> <cpuThrottle>; KINDS=rain,fog)
// Headless, muted. Writes screenshots to test-results/weather/ and prints frame times + checks as JSON.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SECS = Number(process.argv[3] ?? 15);
const THR = Number(process.argv[4] ?? 1);
const PORT = 2310 + Math.floor(Math.random() * 50);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = `${ROOT}/test-results/weather`;
fs.mkdirSync(OUT, { recursive: true });
const srv = spawn(process.execPath, ['server/main.ts'], { cwd: ROOT, env: { ...process.env, CW_DEBUG: '1', PORT: String(PORT), CW_WEATHER: 'clear' }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1300));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const a = await ctxA.newPage();
const b = await ctxB.newPage();
const errors = [];
for (const [n, pg] of [['A', a], ['B', b]]) pg.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
const dbg = (pg, op) => pg.evaluate((op) => window.__cw.net.debug_(op), op);
await a.goto(BASE); await a.waitForSelector('.lb-input'); await a.fill('.lb-input:not(.lb-code)', 'ALPHA'); await a.click('.lb-card .lb-btn:not(.cyan)');
await a.waitForFunction(() => window.__cw && window.__cw.state().me, null, { timeout: 20000 });
const code = await a.evaluate(() => window.__cw.net.roomCode);
await b.goto(BASE); await b.waitForSelector('.lb-input'); await b.fill('.lb-code', code); await b.fill('.lb-input:not(.lb-code)', 'BRAVO'); await b.click('.lb-join .lb-btn');
await b.waitForFunction(() => window.__cw && window.__cw.state().me, null, { timeout: 20000 });
for (const pg of [a, b]) {
  await pg.waitForSelector('[data-act="close"]', { state: 'visible', timeout: 1500 }).then(() => pg.click('[data-act="close"]')).catch(() => {});
  await pg.evaluate(() => {
    window.__ev = [];
    const e = window.__cw.events;
    const p = e.push;
    e.push = function (...x) { window.__ev.push(...x); return p.apply(this, x); };
  });
}
await a.bringToFront();
await dbg(a, { op: 'clearNpcs' });
await dbg(a, { op: 'roundTime', seconds: 280 });
if (THR > 1) { const cdp = await ctxA.newCDPSession(a); await cdp.send('Emulation.setCPUThrottlingRate', { rate: THR }); }
const ids = await Promise.all([a, b].map((p) => p.evaluate(() => window.__cw.net.myId)));
const results = {};
const centre = { x: 1024, y: 1024 };

async function measure(kind) {
  await dbg(a, { op: 'weather', kind });
  await a.waitForFunction((k) => window.__cw.net.roundInfo?.weather?.kind === k, kind, { timeout: 5000 });
  await dbg(a, { op: 'teleport', x: centre.x, y: centre.y });
  await dbg(b, { op: 'teleport', x: centre.x + 60, y: centre.y + 20 });
  await a.waitForTimeout(600);
  await a.evaluate(() => {
    window.__fr = [];
    let last = 0;
    const f = (t) => { if (last) window.__fr.push(t - last); last = t; if (window.__fr.length < 100000) window.__frId = requestAnimationFrame(f); };
    window.__frId = requestAnimationFrame(f);
    window.__ev.length = 0;
  });
  const t0 = Date.now();
  let k = 0;
  while (Date.now() - t0 < SECS * 1000) {
    k++;
    const ang = k * 0.35;
    await a.evaluate(([ang, k]) => window.__cw.setIntentOverride({ mx: Math.cos(ang) * 0.8, my: Math.sin(ang) * 0.8, aim: ang, fire: k % 4 < 2, sprint: k % 6 < 3, slot: 1 }), [ang, k]).catch(() => {});
    if (kind === 'storm' && k % 8 === 3) { const me = await a.evaluate(() => window.__cw.state().me); await dbg(a, { op: 'lightning', x: me.x + 70, y: me.y - 30 }); }
    await a.waitForTimeout(250);
  }
  await a.evaluate(() => window.__cw.setIntentOverride({ mx: 0, my: 0 }));
  const fr = await a.evaluate(() => { cancelAnimationFrame(window.__frId); return window.__fr; });
  const s = fr.slice().sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  const ev = await a.evaluate(() => window.__ev.map((e) => e.t));
  const cnt = (t) => ev.filter((x) => x === t).length;
  const info = await a.evaluate(() => window.__cw.net.roundInfo.weather);
  results[kind] = { frames: s.length, p50: +q(0.5).toFixed(1), p99: +q(0.99).toFixed(1), max: +s[s.length - 1].toFixed(1), over34: s.filter((x) => x > 34).length, over50: s.filter((x) => x > 50).length, shots: cnt('shot'), misfires: cnt('misfire'), lightning: cnt('lightning'), info };
  // per-weather checks + screenshots
  await dbg(a, { op: 'teleport', x: centre.x, y: centre.y });
  await dbg(b, { op: 'teleport', x: centre.x + 70, y: centre.y + 30 });
  await a.waitForTimeout(700);
  if (kind === 'fog') {
    // B far away: no arrow, no minimap marker, not drawn; then near: drawn
    await dbg(b, { op: 'teleport', x: centre.x + 400, y: centre.y });
    await a.waitForTimeout(800);
    const far = await a.evaluate((bid) => ({ arrows: window.__cwArrows.shown().map((x) => x.id), drawn: window.__cwGame.scene.getScene('game').children.list.filter((o) => o.visible && o.type === 'Text' && o.text === 'BRAVO').length, bid }), ids[1]);
    await a.screenshot({ path: `${OUT}/fog-far.png` });
    await dbg(b, { op: 'teleport', x: centre.x + 90, y: centre.y });
    await a.waitForTimeout(800);
    const near = await a.evaluate(() => ({ drawn: window.__cwGame.scene.getScene('game').children.list.filter((o) => o.visible && o.type === 'Text' && o.text === 'BRAVO').length }));
    results.fogCheck = { farArrows: far.arrows, farNameTags: far.drawn, nearNameTags: near.drawn };
  }
  if (kind === 'storm') {
    const me = await a.evaluate(() => window.__cw.state().me);
    await dbg(a, { op: 'lightning', x: me.x + 60, y: me.y - 20 });
    await a.waitForTimeout(700);
    await a.screenshot({ path: `${OUT}/storm-telegraph.png` });
    await a.evaluate(() => { window.__ev.length = 0; });
    await a.waitForFunction(() => window.__ev.some((e) => e.t === 'lightning' && e.phase === 'strike'), null, { timeout: 4000, polling: 'raf' }).catch(() => {});
    await a.screenshot({ path: `${OUT}/storm-bolt.png` });
  }
  if (kind === 'snow') {
    // walk around a bit so footprints show, then screenshot
    for (let i = 0; i < 10; i++) { await a.evaluate((i) => window.__cw.setIntentOverride({ mx: Math.cos(i), my: Math.sin(i), sprint: true }), i); await a.waitForTimeout(150); }
    await a.evaluate(() => window.__cw.setIntentOverride({ mx: 0, my: 0 }));
    await a.waitForTimeout(400);
  }
  if (kind === 'rain') await a.waitForTimeout(300);
  await a.screenshot({ path: `${OUT}/${kind}.png` });
  await b.screenshot({ path: `${OUT}/${kind}-B.png` });
}

for (const kind of (process.env.KINDS ?? 'clear,rain,snow,fog,storm').split(',')) await measure(kind);
console.log(JSON.stringify({ throttle: THR, results, errors }, null, 1));
await browser.close();
srv.kill();
