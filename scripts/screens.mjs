/**
 * Screenshots of the shared screens in every theme (for design review and the README):
 *   npm run build && node scripts/screens.mjs [base-url]
 * Without a base URL it starts its own host. Writes screenshots/<theme>-<screen>-<lang>.png.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const OUT = new URL('../screenshots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
let base = process.argv[2];
let server = null;
if (!base) {
  const port = 5197;
  server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, PORT: String(port), BOREDGAME_DATA_DIR: 'off', BOREDGAME_SEED: 'shots', BOREDGAME_BOT_DELAY_MS: '200', BOREDGAME_STEP_SCALE: '0.2' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => server.stdout.on('data', (d) => String(d).includes('Ctrl+C') && resolve()));
  base = `http://localhost:${port}`;
}
process.on('exit', () => server?.kill());

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const themes = (process.env.THEMES ?? 'paper,arcade,rulebook').split(',');
const lang = process.env.SHOT_LANG ?? 'ko';
const viewport = { width: Number(process.env.W) || 1280, height: Number(process.env.H) || 800 };

async function page(theme) {
  const ctx = await browser.newContext({ viewport, locale: lang === 'ko' ? 'ko-KR' : 'en-US' });
  await ctx.addInitScript(([t, l]) => {
    localStorage.setItem('boredgame.theme', t);
    localStorage.setItem('boredgame.lang', l);
  }, [theme, lang]);
  return ctx.newPage();
}
const shot = (p, name) => p.screenshot({ path: `${OUT}${name}-${lang}.png`, fullPage: process.env.FULL === '1' });

for (const theme of themes) {
  const host = await page(theme);
  await host.goto(`${base}/?dev=1`);
  await host.waitForSelector('[data-testid="shelf"]');
  await host.evaluate(() => document.fonts.ready);
  await shot(host, `${theme}-home`);
  await host.click('[data-testid="play-highcard"]');
  await host.fill('[data-testid="name"]', '민지');
  await host.click('[data-testid="create-room"]');
  await host.waitForSelector('[data-testid="lobby"]');
  const code = await host.textContent('[data-testid="room-code-display"]');
  const guest = await page(theme);
  await guest.goto(`${base}/?room=${code.replace(/[^A-Z0-9]/g, '').slice(-5)}`);
  await guest.fill('[data-testid="name"]', 'Jun');
  await guest.click('[data-testid="join-room"]');
  await guest.waitForSelector('[data-testid="lobby"]');
  await host.click('[data-testid="lobby-bots"]');
  await host.click('[data-testid="lobby-count-4"]');
  await host.fill('[data-testid="chat-input"]', '다들 준비됐어요?');
  await host.press('[data-testid="chat-input"]', 'Enter');
  await host.waitForSelector('[data-testid="chat-line"]');
  await host.evaluate(() => (document.activeElement?.blur(), window.scrollTo(0, 0), document.fonts.ready));
  await shot(host, `${theme}-lobby`);
  await host.click('[data-testid="hc-tricks-3"]');
  await host.click('[data-testid="lobby-start"]');
  await host.waitForSelector('[data-testid="hc"]');
  await guest.waitForSelector('[data-testid="hc"]');
  const firstCard = (p) => p.locator('[data-testid^="hc-card-"]:not([disabled])').first();
  await firstCard(host).click();
  await host.waitForTimeout(400);
  await shot(host, `${theme}-table`);
  const end = Date.now() + 30000;
  while (!(await host.locator('[data-testid="results"]').count())) {
    if (Date.now() > end) throw new Error('no results');
    for (const p of [host, guest]) {
      if (await firstCard(p).count()) await firstCard(p).click({ timeout: 1000 }).catch(() => {});
    }
    await host.waitForTimeout(250);
  }
  await shot(host, `${theme}-results`);
  await host.click('[data-testid="open-rules"]');
  await host.waitForSelector('[data-testid="drawer-rules"]');
  await host.waitForTimeout(500);
  await shot(host, `${theme}-rules`);
  await host.context().close();
  await guest.context().close();
  console.log(`${theme}: done`);
}
await browser.close();
server?.kill();
process.exit(0);
