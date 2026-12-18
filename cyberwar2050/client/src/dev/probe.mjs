// Dev: prints renderer info and frame-time stats for the sandbox.
import { chromium } from 'playwright-core';
const url = process.argv[2] ?? '/dev.html?seed=2050&stub=1';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('console.error', m.text()); });
await page.goto('http://localhost:5181' + url);
await page.waitForTimeout(2500);
const info = await page.evaluate(async () => {
  const g = window.__cwGame;
  const frames = [];
  let last = performance.now();
  await new Promise((res) => {
    const tick = () => { const n = performance.now(); frames.push(n - last); last = n; if (frames.length < 180) requestAnimationFrame(tick); else res(); };
    requestAnimationFrame(tick);
  });
  frames.sort((a, b) => a - b);
  const sc = g.scene.getScene('game');
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) g.loop.step(performance.now());
  const stepMs = (performance.now() - t0) / 20;
  return { median: frames[90].toFixed(2), p95: frames[171].toFixed(2), fps: g.loop.actualFps.toFixed(1), objs: sc.children.list.length, stepMs: stepMs.toFixed(2) };
});
console.log(info);
await browser.close();
