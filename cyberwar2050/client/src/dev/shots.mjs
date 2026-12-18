// Dev: takes the render-*.png screenshots of the offline sandbox (vite on :5181 must be running).
// node client/src/dev/shots.mjs [query] [outDir]
import { chromium } from 'playwright-core';
const query = process.argv[2] ?? 'seed=2050&nohud=1';
const outDir = process.argv[3] ?? 'test-results/dev-screenshots';
const only = process.argv[4] ?? '';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push('pageerror ' + e.message));
await page.goto(`http://localhost:5181/dev.html?${query}`);
await page.mouse.move(700, 380);
await page.waitForTimeout(2500);
const shot = async (name, fn, wait = 1200) => {
  if (only && !name.includes(only)) return;
  await page.evaluate(fn);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${outDir}/render-${name}.png` });
  const fps = await page.evaluate(() => window.__cw.fps());
  console.log(name, 'fps', fps.toFixed(1));
};
const W = (s) => `(() => { const f = window.__fake; const net = window.__cw.net; ${s} })()`;

await shot('street', W(`window.__cw.setIntentOverride({ aim: 0.4 });`), 1500);

// depot: teleport into a depot yard, then set off a barrel chain
await shot('depot', W(`
  const d = f.map.districts.find((q) => q.type === 'depot');
  const b = f.map.buildings.find((q) => q.x >= d.x && q.y >= d.y && q.x < d.x + d.w && q.y < d.y + d.h);
  const x = b.x + b.w + 40, y = d.y + d.h / 2;
  net.debug_({ op: 'teleport', x, y });
  window.__shotDepot = { x, y };
`), 1200);
await shot('explosion', W(`
  const d = f.map.districts.find((q) => q.type === 'depot');
  const tank = f.map.props.find((p) => p.kind === 'tank' && p.x >= d.x && p.y >= d.y && p.x < d.x + d.w && p.y < d.y + d.h);
  net.debug_({ op: 'damage', target: tank.id, amount: 999 });
`), 350);

// a burning building + rubble next door
await shot('fire', W(`
  const c = f.map.width / 2;
  const bs = [...f.map.buildings].sort((a, b) => Math.hypot(a.x + a.w / 2 - c, a.y + a.h / 2 - c) - Math.hypot(b.x + b.w / 2 - c, b.y + b.h / 2 - c));
  const b0 = bs[0], b1 = bs[1], b2 = bs[2];
  net.debug_({ op: 'teleport', x: b0.x + b0.w / 2, y: b0.y + b0.h + 30 });
  net.debug_({ op: 'damage', target: b0.id, amount: b0.maxHp * 0.75 });
  net.debug_({ op: 'damage', target: b1.id, amount: b1.maxHp * 2 });
  net.debug_({ op: 'damage', target: b2.id, amount: b2.maxHp * 0.45 });
`), 1500);

// me downed with revive ring
await shot('downed', W(`net.debug_({ op: 'downMe' }); window.__cw.setIntentOverride({ aim: 2.2, mx: 0, my: 0 });`), 1200);

// drive + handbrake for skid marks
await shot('drive', W(`
  const me = window.__cw.state().me;
  net.debug_({ op: 'teleport', x: me.x, y: me.y });
  const v = window.__cw.state().vehicles[0];
  net.debug_({ op: 'teleport', x: v.x, y: v.y + 14 });
  window.__cw.setIntentOverride({ interactPressed: true });
  setTimeout(() => window.__cw.setIntentOverride({ my: -1, mx: 0 }), 200);
  setTimeout(() => window.__cw.setIntentOverride({ my: -1, mx: 1, handbrake: true }), 1300);
`), 2200);

console.log(logs.slice(0, 10).join('\n'));
await browser.close();
