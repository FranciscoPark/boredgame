// Headless screenshots of the fx/ui harness: node client/src/ui-dev/shoot.mjs [baseUrl] [only]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../test-results/ui-screenshots');
mkdirSync(out, { recursive: true });
const base = process.argv[2] ?? 'http://localhost:5191';
const only = process.argv[3];

const shots = [
  { name: 'ui-lobby', url: '/ui-dev.html?view=lobby', wait: 1500 },
  { name: 'ui-lobby-error', url: '/ui-dev.html?view=lobby&room=XXXX', wait: 800, act: async (p) => {
      await p.fill('.lb-input', '네온고양이');
      await p.click('.lb-btn.cyan');
      await p.waitForTimeout(1300);
    } },
  { name: 'ui-hud', url: '/ui-dev.html?auto=0', wait: 1600, act: async (p) => {
      await p.mouse.move(820, 300);
      await p.evaluate(() => {
        const d = window.__dev;
        const me = d.me;
        d.fire({ t: 'explosion', x: me.x + 120, y: me.y - 40, r: 56, by: 'p2', source: 'grenade' });
        d.fire({ t: 'explosion', x: me.x + 140, y: me.y - 30, r: 48, by: 'p2', source: 'prop' });
        d.fire({ t: 'explosion', x: me.x + 160, y: me.y - 50, r: 64, by: 'p2', source: 'prop' });
      });
      await p.waitForTimeout(260);
    } },
  { name: 'ui-downed', url: '/ui-dev.html?auto=0&state=downed', wait: 1500 },
  { name: 'ui-dead', url: '/ui-dev.html?auto=0&state=dead', wait: 800, act: async (p) => {
      await p.evaluate(() => window.__dev.fire({ t: 'kill', victim: 'p1', by: 'p2', cause: 'blade', x: 0, y: 0 }));
      await p.waitForTimeout(600);
    } },
  { name: 'ui-scoreboard', url: '/ui-dev.html?auto=0', wait: 1200, act: async (p) => {
      await p.keyboard.down('Tab');
      await p.waitForTimeout(400);
    } },
  { name: 'ui-vehicle', url: '/ui-dev.html?auto=0&state=vehicle', wait: 1200 },
  { name: 'ui-menu', url: '/ui-dev.html?auto=0', wait: 1000, act: async (p) => {
      await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
      await p.click('[data-act="reset"]');
      await p.waitForTimeout(300);
    } },
  { name: 'ui-help', url: '/ui-dev.html?auto=0&help=1', wait: 1500 },
  { name: 'ui-bigmap', url: '/ui-dev.html?auto=0', wait: 1000, act: async (p) => {
      await p.keyboard.press('KeyM');
      await p.waitForTimeout(400);
    } },
  { name: 'ui-fx-explosion', url: '/ui-dev.html?auto=0&still=1', wait: 1500, act: async (p) => {
      await p.evaluate(() => {
        const d = window.__dev;
        const me = d.me;
        d.fire({ t: 'explosion', x: me.x + 40, y: me.y - 20, r: 84, by: 'p1', source: 'prop' });
      });
      await p.waitForTimeout(140);
    } },
  { name: 'ui-fx-aftermath', url: '/ui-dev.html?auto=0&still=1', wait: 1500, act: async (p) => {
      await p.evaluate(() => {
        const d = window.__dev;
        const me = d.me;
        const evs = [
          { t: 'explosion', x: me.x + 40, y: me.y - 20, r: 84, by: 'p1', source: 'prop' },
          { t: 'propDestroyed', id: 5000, x: me.x - 70, y: me.y + 30, by: 'p1' },
          { t: 'npcKill', id: 200003, kind: 'enforcer', x: me.x - 30, y: me.y - 50, by: 'p1' },
          { t: 'respawn', id: 'p2', x: me.x + 100, y: me.y + 50 },
        ];
        evs.forEach((e) => d.fire(e));
      });
      await p.waitForTimeout(700);
    } },
];

const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle'] });
const errors = [];
for (const s of shots) {
  if (only && !s.name.includes(only)) continue;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${s.name}] ${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[${s.name}] pageerror: ${e.message}`));
  await page.goto(base + s.url);
  await page.waitForTimeout(s.wait);
  if (s.act) await s.act(page);
  await page.screenshot({ path: path.join(out, s.name + '.png') });
  const fps = await page.evaluate(() => (window.__dev?.scene ? Math.round(window.__dev.scene.game.loop.actualFps) : null));
  console.log('shot', s.name, fps ? `fps=${fps}` : '');
  await page.close();
}
await browser.close();
console.log(errors.length ? errors.join('\n') : 'no console errors');
