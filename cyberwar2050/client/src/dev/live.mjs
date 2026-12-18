// Dev: joins the real server through the lobby (server on :2050 with CW_DEBUG=1, vite on :5181)
// and screenshots the live game. node client/src/dev/live.mjs out.png
import { chromium } from 'playwright-core';
const out = process.argv[2] ?? '/tmp/live.png';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push('pageerror ' + e.message));
await page.goto('http://localhost:5181/');
await page.waitForTimeout(800);
await page.fill('.lb-input', 'TESTER');
await page.click('.lb-btn');
await page.waitForFunction(() => window.__cw && window.__cw.state().me, null, { timeout: 10000 });
await page.mouse.move(700, 380);
await page.keyboard.press('F1').catch(() => {});
await page.waitForTimeout(500);
// walk a little and fire
await page.keyboard.down('KeyD');
await page.mouse.down();
await page.waitForTimeout(900);
await page.mouse.up();
await page.keyboard.up('KeyD');
await page.waitForTimeout(800);
await page.screenshot({ path: out });
const info = await page.evaluate(() => ({ fps: window.__cw.fps(), me: window.__cw.state().me, n: window.__cw.events.length, v: window.__cw.state().vehicles.length, npcs: window.__cw.state().npcs.length }));
console.log('fps', info.fps.toFixed(1), 'events', info.n, 'vehicles', info.v, 'npcs', info.npcs, 'me', info.me && { x: info.me.x, y: info.me.y, life: info.me.life, ammo: info.me.ammo });
console.log(logs.slice(0, 15).join('\n'));
await browser.close();
