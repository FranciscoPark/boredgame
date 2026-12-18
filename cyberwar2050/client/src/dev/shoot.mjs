// Dev screenshot helper: node client/src/dev/shoot.mjs <url-path> <out.png> [js-to-run-before] [waitMs]
import { chromium } from 'playwright-core';
const [, , path, out, pre = '', wait = '1500'] = process.argv;
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto(`http://localhost:5181${path}`);
await page.mouse.move(700, 380);
await page.waitForTimeout(1500);
if (pre) await page.evaluate(pre);
await page.waitForTimeout(Number(wait));
const fps = await page.evaluate(() => (window.__cw ? window.__cw.fps() : -1));
const clip = process.env.CLIP ? (([x, y, width, height]) => ({ x, y, width, height }))(process.env.CLIP.split(',').map(Number)) : undefined;
await page.screenshot({ path: out, clip });
console.log('fps', fps.toFixed ? fps.toFixed(1) : fps);
console.log(logs.slice(0, 20).join('\n'));
await browser.close();
