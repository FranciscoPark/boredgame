// CYBER WAR 2050 end-to-end: 5 real browser sessions in one room against the real server.
// Run: npm run e2e   (env: E2E_PORT=2060, E2E_HEADED=1, E2E_KEEP=1 keeps server logs)
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.E2E_PORT ?? 2060);
const BASE = `http://127.0.0.1:${PORT}/`;
// outputs go to a gitignored folder (tracked docs/ images are never overwritten)
const SHOTS = path.join(ROOT, 'test-results', 'e2e', 'screenshots');
const VIDEO = path.join(ROOT, 'test-results', 'e2e', 'video');
const NAMES = ['NOVA', 'BLITZ', 'MEDIC', 'GHOST', 'RAVEN'];

const results = []; // { name, ok, ms, detail }
const pageErrors = [];
const serverLines = [];
const fpsMin = NAMES.map(() => Infinity);
let shotCount = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[e2e ${new Date().toISOString().slice(11, 23)}]`, ...a);
function assert(c, msg) {
  if (!c) throw new Error(msg);
}

// ------------------------------------------------------------------ server
async function startServer() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    log('dist missing -> npm run build');
    execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
  }
  const proc = spawn(process.execPath, ['server/main.ts'], {
    cwd: ROOT,
    env: { CW_WEATHER: 'clear', ...process.env, CW_DEBUG: '1', PORT: String(PORT) }, // weather has its own checks
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const take = (src) => (buf) => {
    for (const line of buf.toString().split('\n')) if (line.trim()) serverLines.push(`[${src}] ${line}`);
  };
  process.on('exit', () => proc.kill('SIGKILL'));
  proc.stdout.on('data', take('out'));
  proc.stderr.on('data', take('err'));
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    if (proc.exitCode !== null) throw new Error('server exited: ' + serverLines.join('\n'));
    try {
      const r = await fetch(BASE);
      if (r.ok) return proc;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error('server did not start');
}

// ------------------------------------------------------------------ page helpers
function watchPage(page, label) {
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push(`${label} console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => pageErrors.push(`${label} pageerror: ${e.message}`));
}

/** Installs an uncapped event log (window.__ev) by tapping the hook's events array. */
async function installEventLog(page) {
  await page.waitForFunction(() => window.__cw && window.__cw.state().me, null, { timeout: 20000 });
  await page.evaluate(() => {
    const a = window.__cw.events;
    window.__ev = [...a];
    const push = a.push;
    a.push = function (...x) {
      window.__ev.push(...x);
      return push.apply(this, x);
    };
  });
}

/** waitForFunction with a readable failure message. */
async function waitFn(page, fn, timeout, what) {
  try {
    await page.waitForFunction(fn, null, { timeout, polling: 50 });
  } catch {
    const dbgInfo = await page.evaluate(() => ({ aim: window.__cw.aim(), prompts: [...document.querySelectorAll('.coach-prompt.on')].map((e) => e.textContent) })).catch(() => null);
    throw new Error(`timeout ${timeout}ms: ${what} | ${JSON.stringify(dbgInfo)}`);
  }
}

const mark = (page) => page.evaluate(() => window.__ev.length);

/** Wait until `count` events matching every key of `pat` arrived on `page` since index `since`. */
async function waitEv(page, since, pat, { count = 1, timeout = 8000 } = {}) {
  try {
    await page.waitForFunction(
      ([since, pat, count]) =>
        window.__ev.slice(since).filter((e) => Object.entries(pat).every(([k, v]) => e[k] === v)).length >= count,
      [since, pat, count],
      { timeout, polling: 50 },
    );
  } catch {
    const seen = await page.evaluate(
      ([since, t]) => window.__ev.slice(since).filter((e) => e.t === t).slice(-5),
      [since, pat.t],
    );
    throw new Error(`timeout waiting for ${count}x ${JSON.stringify(pat)}; recent ${pat.t}: ${JSON.stringify(seen)}`);
  }
  return page.evaluate(
    ([since, pat]) => window.__ev.slice(since).filter((e) => Object.entries(pat).every(([k, v]) => e[k] === v)),
    [since, pat],
  );
}

/** Player state (by id) as seen on `page`. */
const pstate = (page, id) => page.evaluate((id) => window.__cw.state().players.find((p) => p.id === id) ?? null, id);

async function waitPlayer(page, id, predSrc, timeout = 8000, what = predSrc) {
  try {
    await page.waitForFunction(
      ([id, src]) => {
        const p = window.__cw.state().players.find((q) => q.id === id);
        return !!p && new Function('p', 'return ' + src)(p);
      },
      [id, predSrc],
      { timeout, polling: 50 },
    );
  } catch {
    const dbgInfo = await page.evaluate((id) => { const n = window.__cw.net; const lp = n.latest?.players.find((q) => q.id === id); return { latestTick: n.latest?.tick, nSnaps: n.snaps?.length, latestP: lp && { life: lp.life, hp: lp.hp, x: lp.x, y: lp.y }, rsTime: window.__cw.state().serverTime, fps: window.__cw.fps() }; }, id).catch((e) => String(e));
    throw new Error(`timeout: player ${id} on page never satisfied ${what}; dbg ${JSON.stringify(dbgInfo)}; state ${JSON.stringify(await pstate(page, id))}`);
  }
  return pstate(page, id);
}

/** Server-truth position of player `id`: the x/y of the 'hit' event produced by a 0.01 debug damage. */
async function serverPos(page, id) {
  const m = await mark(page);
  await dbg(page, { op: 'damage', target: id, amount: 0.01 });
  const [ev] = await waitEv(page, m, { t: 'hit', target: id, cause: 'debug' }, { timeout: 3000 });
  return { x: ev.x, y: ev.y };
}

const setIntent = (page, i) => page.evaluate((i) => window.__cw.setIntentOverride(i), i);
const dbg = (page, op) => page.evaluate((op) => window.__cw.net.debug_(op), op);

/** Hold an intent for ms, then go idle (empty override, mouse aim kept). */
async function hold(page, intent, ms) {
  await setIntent(page, intent);
  await sleep(ms);
  await setIntent(page, { mx: 0, my: 0, fire: false, interact: false });
}

/** One-frame E press (edge). The hook clears it after exactly one Phaser frame. */
const pressInteract = (page) =>
  page.evaluate(
    () =>
      new Promise((r) => {
        window.__cw.setIntentOverride({ mx: 0, my: 0, interactPressed: true });
        requestAnimationFrame(() => {
          window.__cw.setIntentOverride({ mx: 0, my: 0 });
          r();
        });
      }),
  );

async function teleport(page, id, x, y, observers = []) {
  const before = await pstate(page, id);
  await dbg(page, { op: 'teleport', x, y });
  // The server may nudge the target to a free spot (findFreeSpot), so accept "near the target" only once the
  // player has actually left its old position (or was already on the target).
  const pred =
    `Math.hypot(p.x-(${x}),p.y-(${y}))<40 && Math.hypot(p.vx,p.vy)<200 && ` +
    `(Math.hypot(p.x-(${x}),p.y-(${y}))<1.5 || Math.hypot(p.x-(${before.x}),p.y-(${before.y}))>1.5)`;
  const me = await waitPlayer(page, id, pred, 5000, `teleported near (${x},${y})`);
  // Observers only see server snapshots: wait until they show the player moved and at rest, return that view.
  let seen = me;
  for (const o of observers) seen = await waitPlayer(o, id, pred + ' && p.vx===0 && p.vy===0', 5000, `seen teleported near (${x},${y})`);
  return seen;
}

async function shot(page, name) {
  const file = path.join(SHOTS, `e2e-${name}.png`);
  await page.screenshot({ path: file });
  shotCount++;
  return file;
}

async function sampleFps(pages) {
  for (let i = 0; i < pages.length; i++) {
    const f = await pages[i].evaluate(() => window.__cw?.fps() ?? 0).catch(() => 0);
    if (f > 0) fpsMin[i] = Math.min(fpsMin[i], f);
  }
}

// E2E_ONLY="1,15,16": run only scenarios whose number is listed (1 is always needed for the lobby)
const ONLY = process.env.E2E_ONLY ? new Set(process.env.E2E_ONLY.split(',').map((x) => x.trim())) : null;

async function scenario(name, fn) {
  const t0 = Date.now();
  if (ONLY && !ONLY.has(name.split(' ')[0]) && name.split(' ')[0] !== '1' && name.split(' ')[0] !== '10') {
    results.push({ name, ok: true, ms: 0, detail: 'skipped (E2E_ONLY)', skipped: true });
    return;
  }
  log(`--- ${name}`);
  try {
    let timer;
    const limit = new Promise((_, rej) => (timer = setTimeout(() => rej(new Error('scenario exceeded 90 s (hung)')), 90000)));
    const detail = (await Promise.race([fn(), limit]).finally(() => clearTimeout(timer))) ?? '';
    results.push({ name, ok: true, ms: Date.now() - t0, detail });
    log(`PASS ${name} ${detail}`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, detail: e.message.split('\n')[0].slice(0, 300) });
    log(`FAIL ${name}: ${e.stack}`);
  }
}

// geometry helpers evaluated in a page (net.map is the shared deterministic city)
const FIND_ARENA = () => {
  const net = window.__cw.net;
  const map = net.map;
  const T = 16;
  const vehicles = window.__cw.state().vehicles;
  const props = map.props.filter((p) => (net.destr.get(p.id) ?? 0) > 0);
  const alive = (b) => (net.destr.get(b.id) ?? 0) > 0;
  const clearAt = (x, y, rx, ry) => {
    for (let ty = Math.floor((y - ry) / T); ty <= Math.floor((y + ry) / T); ty++)
      for (let tx = Math.floor((x - rx) / T); tx <= Math.floor((x + rx) / T); tx++) {
        if (tx < 1 || ty < 1 || tx >= map.cols - 1 || ty >= map.rows - 1) return false;
        if (map.ground[ty * map.cols + tx] !== 0) return false; // ROAD only
      }
    if (props.some((p) => Math.abs(p.x - x) < rx + 12 && Math.abs(p.y - y) < ry + 12)) return false;
    if (vehicles.some((v) => Math.abs(v.x - x) < rx + 30 && Math.abs(v.y - y) < ry + 30)) return false;
    if (map.buildings.some((b) => alive(b) && x + rx > b.x - 8 && x - rx < b.x + b.w + 8 && y + ry > b.y - 8 && y - ry < b.y + b.h + 8)) return false;
    return true;
  };
  const out = [];
  for (const r of map.roadsH) {
    const y = ((r.a + r.b) / 2) * T;
    for (let x = 200; x < map.width - 500; x += 16) {
      // need ~360 units of clear road eastwards for driving, and a fight box
      if (clearAt(x + 180, y, 190, 10)) out.push({ x, y });
    }
  }
  return out;
};

// ------------------------------------------------------------------ main
async function main() {
  // hard watchdog: never hang CI
  setTimeout(() => {
    console.error('WATCHDOG: e2e exceeded 6 minutes');
    process.exit(3);
  }, 6 * 60 * 1000).unref();
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.mkdirSync(VIDEO, { recursive: true });
  for (const f of fs.readdirSync(SHOTS)) if (f.startsWith('e2e-')) fs.rmSync(path.join(SHOTS, f));
  for (const f of fs.readdirSync(VIDEO)) if (f.startsWith('page@')) fs.rmSync(path.join(VIDEO, f)); // leftovers of aborted runs
  const server = await startServer();
  log('server up on', PORT);
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: !process.env.E2E_HEADED,
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  const viewport = { width: 1280, height: 720 };
  const contexts = [];
  const pages = [];
  for (let i = 0; i < 5; i++) {
    const ctx = await browser.newContext({
      viewport,
      ...(i === 0 || i === 1 ? { recordVideo: { dir: VIDEO, size: viewport } } : {}),
    });
    contexts.push(ctx);
    ctx.setDefaultTimeout(20000);
    if (i === 4) {
      // P5 is the MacBook-trackpad player: count every real pointer/wheel event its page ever sees
      await ctx.addInitScript(() => {
        window.__ptr = 0;
        window.__ptrLog = [];
        for (const t of ['pointerdown', 'pointermove', 'mousedown', 'click', 'wheel', 'contextmenu'])
          window.addEventListener(t, (e) => {
            if (!e.isTrusted) return;
            if (e.type === 'click' && e.detail === 0) return; // Enter/Space on a focused button, not a pointer
            window.__ptr++;
            window.__ptrLog.push(`${e.type}@${e.clientX},${e.clientY} detail=${e.detail} on ${e.target?.className || e.target?.tagName}`);
          }, true);
      });
    }
    const page = await ctx.newPage();
    watchPage(page, `P${i + 1}`);
    pages.push(page);
  }
  const ids = [];
  let code = '';
  const fpsTimer = setInterval(() => void sampleFps(pages), 1500);

  let arena = null;
  const A = () => arena; // {x,y}: west end of a long clear stretch of road

  // 1. lobby / join ----------------------------------------------------------
  await scenario('1 lobby: create + 4 joins (1 via invite link) + room full', async () => {
    const p1 = pages[0];
    log('P1 goto');
    await p1.goto(BASE);
    await p1.waitForSelector('.lb-input');
    log('P1 lobby visible');
    await p1.waitForTimeout(600); // let the title animation settle for the screenshot
    await p1.fill('.lb-input:not(.lb-code)', NAMES[0]);
    await shot(p1, '01-lobby');
    await p1.click('.lb-card .lb-btn:not(.cyan)');
    log('P1 clicked create');
    await installEventLog(p1);
    log('P1 in game');
    // robots would otherwise attack the host while the others are still in the lobby
    await dbg(p1, { op: 'clearNpcs' });
    code = await p1.evaluate(() => window.__cw.net.roomCode);
    assert(/^[A-Z0-9]{4}$/.test(code), 'bad room code ' + code);
    for (let i = 1; i < 5; i++) {
      const pg = pages[i];
      if (i === 4) {
        // keyboard only: invite link, type the nickname into the focused field, Enter joins
        await pg.goto(`${BASE}?room=${code}`);
        await pg.waitForSelector('.lb-input');
        assert((await pg.inputValue('.lb-code')) === code, 'invite link did not prefill code');
        await pg.waitForFunction(() => document.activeElement?.classList.contains('lb-input'), null, { timeout: 3000 });
        await pg.keyboard.type(NAMES[i]);
        log(`P${i + 1} join by Enter`);
        await pg.keyboard.press('Enter');
        await installEventLog(pg);
        log(`P${i + 1} in game`);
        continue;
      } else {
        await pg.goto(BASE);
        await pg.waitForSelector('.lb-input');
        await pg.fill('.lb-code', code);
      }
      await pg.fill('.lb-input:not(.lb-code)', NAMES[i]);
      log(`P${i + 1} join click`);
      await pg.click('.lb-join .lb-btn');
      await installEventLog(pg);
      log(`P${i + 1} in game`);
    }
    for (const pg of pages) ids.push(await pg.evaluate(() => window.__cw.net.myId));
    // first-run controls overlay: dismiss it like a player would
    for (const pg of pages.slice(0, 4)) {
      await pg.waitForSelector('[data-act="close"]', { state: 'visible', timeout: 1500 }).then(() => pg.click('[data-act="close"]')).catch(() => {});
    }
    assert(new Set(ids).size === 5, 'ids not unique ' + ids);
    for (const pg of pages)
      await pg.waitForFunction(() => window.__cw.state().players.length === 5, null, { timeout: 8000 });
    assert(await p1.evaluate(() => window.__cw.state().me.host), 'P1 is not host');
    // 6th session
    const ctx6 = await browser.newContext({ viewport });
    const p6 = await ctx6.newPage();
    watchPage(p6, 'P6');
    await p6.goto(`${BASE}?room=${code}`);
    await p6.waitForSelector('.lb-input');
    await p6.fill('.lb-input:not(.lb-code)', 'EXTRA');
    await p6.click('.lb-join .lb-btn');
    await p6.waitForFunction(() => (document.querySelector('.lb-err')?.textContent ?? '').length > 0, null, { timeout: 8000 });
    const err = await p6.textContent('.lb-err');
    assert(/가득|full/i.test(err), 'unexpected 6th-player error: ' + err);
    await shot(p6, '02-room-full');
    assert(!(await p6.evaluate(() => !!window.__cw)), '6th player got into the game');
    await ctx6.close();
    // first-join onboarding: walkthrough card, key hint bar and the try list are on screen for everyone
    for (const pg of pages) {
      await pg.waitForSelector('.coach-walk.on', { state: 'visible', timeout: 5000 });
      await pg.waitForSelector('.coach-hint.on', { state: 'visible', timeout: 5000 });
      await pg.waitForSelector('.coach-tries .ct-row', { state: 'visible', timeout: 5000 });
    }
    const walk0 = await pages[1].textContent('.coach-walk .cw-text');
    assert(/이동/.test(walk0), 'walkthrough step 1 is not about moving: ' + walk0);
    await shot(pages[1], '18-onboarding');
    // P5 skips the tutorial with Enter
    await pages[4].keyboard.press('Enter');
    await pages[4].waitForSelector('.coach-walk.on', { state: 'hidden', timeout: 3000 });
    return `code ${code}, ids ${ids.join(',')}, 6th: "${err}", walkthrough + hint bar + try list shown`;
  });
  if (ids.length !== 5) throw new Error('cannot continue without 5 players');

  // clear robots for determinism, pick an arena, gather everybody there
  await dbg(pages[0], { op: 'clearNpcs' });
  await pages[0].waitForFunction(() => window.__cw.state().npcs.length === 0, null, { timeout: 5000 });
  const cands = await pages[0].evaluate(FIND_ARENA);
  assert(cands.length > 0, 'no clear road stretch found for the arena');
  arena = cands[Math.floor(cands.length / 2)];
  log('arena', arena, `(${cands.length} candidates)`);

  /** Precondition helper: player i alive with full hp and no protection. */
  async function fresh(...which) {
    for (const i of which) {
      await waitPlayer(pages[i], ids[i], "p.life==='alive'", 15000, 'alive');
      await dbg(pages[i], { op: 'setHp', hp: 100 });
      await waitPlayer(pages[i], ids[i], 'p.hp>=100 && p.protectT<=0', 6000, 'full hp, unprotected');
    }
  }

  // 2. movement sync -----------------------------------------------------------
  await scenario('2 movement sync (P2 walks right 1 s, seen on P3 + P4)', async () => {
    const { x, y } = A();
    await fresh(0, 1, 2, 3, 4);
    await Promise.all(ids.map((id, i) => teleport(pages[i], id, x + 40 + i * 22, y + (i % 2 ? 8 : -8))));
    await sleep(500);
    await shot(pages[2], '03-together');
    const mover = ids[1];
    const before = await pstate(pages[2], mover);
    await hold(pages[1], { mx: 1, my: 0 }, 1000);
    await waitPlayer(pages[2], mover, 'Math.hypot(p.vx,p.vy)<1', 4000, 'stopped');
    await sleep(300);
    const a = await pstate(pages[2], mover);
    const b = await pstate(pages[3], mover);
    const own = await pstate(pages[1], mover);
    const dx = a.x - before.x;
    assert(dx > 50, `moved only ${dx.toFixed(1)} units on P3`);
    const disagree = Math.hypot(a.x - b.x, a.y - b.y);
    assert(disagree < 4, `P3/P4 disagree by ${disagree.toFixed(1)}`);
    const pred = Math.hypot(a.x - own.x, a.y - own.y);
    assert(pred < 8, `mover's predicted pos off by ${pred.toFixed(1)}`);
    return `dx=${dx.toFixed(1)} (~82/s), P3 vs P4 Δ=${disagree.toFixed(2)}, prediction Δ=${pred.toFixed(2)}`;
  });

  // 3. attack ------------------------------------------------------------------
  const [atk, vic] = [0, 1];
  await scenario('3 attack: blaster + blade, hp drops on all pages', async () => {
    const { x, y } = A();
    await fresh(atk, vic, 2);
    // spread the others out of the line of fire
    await Promise.all([2, 3, 4].map((i) => teleport(pages[i], ids[i], x - 40 - i * 20, y)));
    const paOwn = await teleport(pages[atk], ids[atk], x + 40, y, [pages[2]]);
    await teleport(pages[vic], ids[vic], x + 80, y, [pages[2]]);
    await waitPlayer(pages[vic], ids[vic], 'p.protectT<=0 && p.hp>=100', 8000);
    // positions as a third page sees them (server-authoritative, not the attacker's own prediction)
    const viewA = await pstate(pages[2], ids[atk]);
    const viewV = await pstate(pages[2], ids[vic]);
    const pa = await serverPos(pages[2], ids[atk]);
    const pv = await serverPos(pages[2], ids[vic]);
    log('positions view vs server', { atkView: [viewA.x, viewA.y], atkServer: [pa.x, pa.y], vicView: [viewV.x, viewV.y], vicServer: [pv.x, pv.y] });
    const aim = Math.atan2(pv.y - pa.y, pv.x - pa.x);
    const marks = await Promise.all(pages.map(mark));
    await setIntent(pages[atk], { slot: 1, fire: true, aim });
    await sleep(250);
    await shot(pages[2], '04-fight-bolts');
    await sleep(150);
    await setIntent(pages[atk], { slot: 1, fire: false, aim });
    const hps = [];
    const firstShot = await pages[2].evaluate(([s, id]) => window.__ev.slice(s).find((e) => e.t === 'shot' && e.by === id), [marks[2], ids[atk]]);
    log('attack geometry', { arena: A(), attackerOwnView: [paOwn.x, paOwn.y], attackerServer: [pa.x, pa.y], victimServer: [pv.x, pv.y], aim, firstShotMuzzle: firstShot && [firstShot.x, firstShot.y] });
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], marks[i], { t: 'hit', target: ids[vic], cause: 'blaster' });
      hps.push((await waitPlayer(pages[i], ids[vic], 'p.hp<95', 4000)).hp);
    }
    // the victim's own page shows server hp at once, the others ~110 ms later (interpolation): wait to settle
    let afterBlaster = [];
    for (let t = 0; t < 30; t++) {
      await sleep(100);
      afterBlaster = await Promise.all(pages.map((pg) => pstate(pg, ids[vic]).then((p) => p.hp)));
      if (Math.max(...afterBlaster) - Math.min(...afterBlaster) < 1) break;
    }
    assert(Math.max(...afterBlaster) - Math.min(...afterBlaster) < 1, 'hp differs between pages ' + afterBlaster);
    // blade: step in close, swing
    const pv2 = await waitPlayer(pages[atk], ids[vic], 'Math.hypot(p.vx,p.vy)<1', 4000, 'victim at rest');
    await teleport(pages[atk], ids[atk], pv2.x - 14, pv2.y, [pages[2]]);
    const pa2 = await pstate(pages[2], ids[atk]);
    const aim2 = Math.atan2(pv2.y - pa2.y, pv2.x - pa2.x);
    const m2 = await Promise.all(pages.map(mark));
    await hold(pages[atk], { slot: 2, fire: true, aim: aim2 }, 200);
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m2[i], { t: 'hit', target: ids[vic], cause: 'blade' });
    const hpBlade = await waitPlayer(pages[3], ids[vic], `p.hp < ${afterBlaster[0] - 20}`, 3000);
    return `blaster hp→${afterBlaster[0].toFixed(0)} on all 5; blade hp→${hpBlade.hp.toFixed(0)}`;
  });

  // 4. pickups ------------------------------------------------------------------
  await scenario('4 pickups: a weapon and a med kit picked up, seen on other sessions', async () => {
    const i = 2;
    const pg = pages[i];
    const pid = ids[i];
    await waitPlayer(pg, pid, "p.life==='alive'", 15000, 'alive');
    const list = await pg.evaluate(() => window.__cw.state().pickups);
    const weapon = list.find((k) => k.kind === 'shotgun' || k.kind === 'smg' || k.kind === 'rocket');
    const med = list.find((k) => k.kind === 'med');
    assert(weapon && med, 'no weapon / med pickup in the city: ' + JSON.stringify(list.map((k) => k.kind)));
    // a pickup in the world (stand next to it first)
    await teleport(pg, pid, weapon.x - 30, weapon.y);
    await sleep(400);
    await shot(pg, '33-pickup-in-world');
    let m = await Promise.all(pages.map(mark));
    await teleport(pg, pid, weapon.x, weapon.y);
    for (let k = 0; k < 5; k++) await waitEv(pages[k], m[k], { t: 'pickup', by: pid, kind: weapon.kind });
    const seen = await waitPlayer(pages[0], pid, `p.special==='${weapon.kind}'`, 3000, 'special on another session');
    await pages[0].waitForFunction((id) => !window.__cw.state().pickups.some((k) => k.id === id), weapon.id, { timeout: 3000 });
    // med kit heals
    await dbg(pg, { op: 'setHp', hp: 40 });
    await waitPlayer(pages[1], pid, 'p.hp<=41', 3000);
    m = await Promise.all(pages.map(mark));
    await teleport(pg, pid, med.x, med.y);
    for (let k = 0; k < 5; k++) await waitEv(pages[k], m[k], { t: 'pickup', by: pid, kind: 'med' });
    const healed = await waitPlayer(pages[3], pid, 'p.hp>=75', 3000, 'healed by med kit on another session');
    await pg.keyboard.press('Digit3');
    await sleep(400);
    await shot(pg, '34-hud-found-weapon');
    return `took ${weapon.kind} (seen on P1: special=${seen.special}, ammo ${seen.specialAmmo}) and a med kit (hp 40 → ${healed.hp.toFixed(0)} on P4)`;
  });

  // 5. finisher on a downed player --------------------------------------------------
  const D = 3; // GHOST gets downed
  await scenario('5 downed → finisher kill (no friend revive any more)', async () => {
    const { x, y } = A();
    await fresh(D, 4);
    await teleport(pages[D], ids[D], x + 150, y);
    await waitPlayer(pages[D], ids[D], 'p.protectT<=0', 5000);
    const marks = await Promise.all(pages.map(mark));
    await dbg(pages[4], { op: 'damage', target: ids[D], amount: 300 });
    for (let i = 0; i < 5; i++) await waitEv(pages[i], marks[i], { t: 'down', victim: ids[D] });
    await shot(pages[D], '06-downed');
    await dbg(pages[4], { op: 'damage', target: ids[D], amount: 20 });
    for (let i = 0; i < 5; i++) await waitEv(pages[i], marks[i], { t: 'kill', victim: ids[D], by: ids[4], finisher: true });
    await sleep(350);
    await shot(pages[2], '35-gory-finisher');
    return 'downed, then a finishing hit → kill with finisher on all 5';
  });

  // 6. death -> respawn with protection ---------------------------------------
  await scenario('6 death → respawn with spawn protection (blocked)', async () => {
    // scenario 5 ended with GHOST dead: wait for the respawn and the end of its protection
    await waitPlayer(pages[D], ids[D], "p.life==='alive' && p.protectT<=0", 9000, 'alive, unprotected');
    const marks = await Promise.all(pages.map(mark));
    await dbg(pages[D], { op: 'setHp', hp: 0 });
    await waitPlayer(pages[0], ids[D], "p.life==='downed'", 3000);
    await dbg(pages[0], { op: 'damage', target: ids[D], amount: 100 });
    for (let i = 0; i < 5; i++) await waitEv(pages[i], marks[i], { t: 'kill', victim: ids[D] });
    await waitPlayer(pages[2], ids[D], "p.life==='dead'", 3000);
    const tDead = Date.now();
    await sleep(700);
    await shot(pages[D], '08-death-screen');
    const back = await waitPlayer(pages[D], ids[D], "p.life==='alive' && p.protectT>0", 8000);
    const took = (Date.now() - tDead) / 1000;
    assert(took > 2.5 && took < 6.5, `respawn took ${took}s (RESPAWN_DELAY 4)`);
    const m2 = await Promise.all(pages.map(mark));
    await dbg(pages[0], { op: 'damage', target: ids[D], amount: 40 });
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m2[i], { t: 'blocked', target: ids[D] }, { timeout: 3000 });
    await sleep(200);
    const hp = (await pstate(pages[1], ids[D])).hp;
    const hits = (await pages[1].evaluate((s) => window.__ev.slice(s), m2[1])).filter((e) => e.t === 'hit' && e.target === ids[D]);
    assert(hp >= 100 && hits.length === 0, `protection failed: hp=${hp}, hits=${hits.length}`);
    return `respawn after ${took.toFixed(1)}s, protectT=${back.protectT.toFixed(1)}, blocked, hp=${hp}`;
  });

  // 7. vehicles ----------------------------------------------------------------
  const DR = 1; // BLITZ drives
  await scenario('7 vehicle: spawn, enter, drive, exit, burn, explode', async () => {
    const { x, y } = A();
    // everybody else out of the road
    await Promise.all([0, 2, 3, 4].map((i) => teleport(pages[i], ids[i], x - 120 - i * 15, y)));
    await teleport(pages[DR], ids[DR], x + 20, y + 14);
    const m0 = await mark(pages[0]);
    await dbg(pages[DR], { op: 'spawnVehicle', kind: 'coupe', x: x + 20, y, angle: 0 });
    const vid = await pages[DR].waitForFunction(
      ([x, y]) => window.__cw.state().vehicles.find((v) => v.kind === 'coupe' && Math.hypot(v.x - x, v.y - y) < 6 && v.cond === 'ok')?.id,
      [x + 20, y],
      { timeout: 4000 },
    ).then((h) => h.jsonValue());
    const marks = await Promise.all(pages.map(mark));
    let me;
    for (let tries = 0; tries < 4; tries++) {
      await pressInteract(pages[DR]);
      try {
        me = await waitPlayer(pages[DR], ids[DR], `p.vehicle===${vid}`, 1500);
        break;
      } catch {
        /* retry the edge */
      }
    }
    assert(me?.vehicle === vid, 'did not enter vehicle');
    for (let i = 0; i < 5; i++) await waitEv(pages[i], marks[i], { t: 'enter', vid, pid: ids[DR] });
    await waitPlayer(pages[0], ids[DR], `p.vehicle===${vid}`, 3000);
    const v0 = await pages[3].evaluate((id) => window.__cw.state().vehicles.find((v) => v.id === id), vid);
    await setIntent(pages[DR], { mx: 1, my: 0 }); // direction driving: hold → (east)
    await sleep(1000);
    await shot(pages[DR], '09-driving');
    await sleep(500);
    await setIntent(pages[DR], { mx: 0, my: 0, handbrake: false }); // let go: brakes to a stop
    await pages[3].waitForFunction((id) => {
      const v = window.__cw.state().vehicles.find((q) => q.id === id);
      return v && Math.hypot(v.vx, v.vy) < 8;
    }, vid, { timeout: 6000 });
    await setIntent(pages[DR], { my: 0, mx: 0, handbrake: false });
    await sleep(300);
    const vs = await Promise.all([3, 4].map((i) => pages[i].evaluate((id) => window.__cw.state().vehicles.find((v) => v.id === id), vid)));
    const moved = vs[0].x - v0.x;
    assert(moved > 80, `vehicle moved only ${moved.toFixed(1)}`);
    const dis = Math.hypot(vs[0].x - vs[1].x, vs[0].y - vs[1].y);
    assert(dis < 4, `vehicle position differs between pages by ${dis.toFixed(1)}`);
    // exit
    const m3 = await Promise.all(pages.map(mark));
    for (let tries = 0; tries < 4; tries++) {
      await pressInteract(pages[DR]);
      try {
        await waitPlayer(pages[DR], ids[DR], 'p.vehicle===0', 1500);
        break;
      } catch {
        /* retry */
      }
    }
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m3[i], { t: 'exit', vid, pid: ids[DR] });
    // walk away from it, then destroy it
    await teleport(pages[DR], ids[DR], vs[0].x - 150, vs[0].y);
    const m4 = await Promise.all(pages.map(mark));
    await dbg(pages[0], { op: 'damage', target: vid, amount: 1000 });
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m4[i], { t: 'vehicleBurning', vid });
    await sleep(1500);
    await shot(pages[DR], '10-vehicle-burning');
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], m4[i], { t: 'vehicleDestroyed', vid }, { timeout: 6000 });
      await waitEv(pages[i], m4[i], { t: 'explosion', source: 'vehicle' }, { timeout: 2000 });
    }
    void m0;
    return `vid ${vid}: moved ${moved.toFixed(0)} units in 1.5 s, pages agree Δ=${dis.toFixed(2)}, burn→explode`;
  });

  // 8a. explosion chain ------------------------------------------------------
  const SH = 2; // MEDIC shoots
  await scenario('8a explosive prop chain reaction (real blaster shots)', async () => {
    const plan = await pages[SH].evaluate(() => {
      const net = window.__cw.net;
      const map = net.map;
      const SPEC = { barrel: 48, tank: 84, transformer: 56 };
      const R = { barrel: 5, tank: 10, transformer: 7 };
      const live = map.props.filter((p) => SPEC[p.kind] && (net.destr.get(p.id) ?? 0) > 0);
      const alive = (id) => (net.destr.get(id) ?? 0) > 0;
      const blocked = (x0, y0, x1, y1, skip) => {
        const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3);
        for (let i = 1; i <= n; i++) {
          const x = x0 + ((x1 - x0) * i) / n;
          const y = y0 + ((y1 - y0) * i) / n;
          for (const p of map.props)
            if (p.id !== skip && alive(p.id) && Math.hypot(p.x - x, p.y - y) < 12) return true;
          for (const b of map.buildings)
            if (alive(b.id) && x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4) return true;
        }
        return false;
      };
      const groundOk = (x, y) => {
        const tx = Math.floor(x / 16), ty = Math.floor(y / 16);
        return tx > 0 && ty > 0 && tx < map.cols - 1 && ty < map.rows - 1;
      };
      const scored = live
        .map((p) => ({ p, n: live.filter((q) => q !== p && Math.hypot(q.x - p.x, q.y - p.y) < SPEC[p.kind] + R[q.kind] - 4).length }))
        .filter((s) => s.n >= 2)
        .sort((a, b) => b.n - a.n);
      for (const { p, n } of scored) {
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          for (const d of [130, 110, 150]) {
            const sx = p.x + Math.cos(a) * d;
            const sy = p.y + Math.sin(a) * d;
            if (!groundOk(sx, sy)) continue;
            // no other explosive closer than 100 to the shooter, and a clean line of fire
            if (live.some((q) => Math.hypot(q.x - sx, q.y - sy) < SPEC[q.kind] + 20)) continue;
            if (blocked(sx, sy, p.x, p.y, p.id)) continue;
            return { target: p.id, kind: p.kind, tx: p.x, ty: p.y, sx, sy, neighbours: n };
          }
        }
      }
      return null;
    });
    assert(plan, 'no cluster of explosive props with a clear firing spot');
    const ps = await teleport(pages[SH], ids[SH], plan.sx, plan.sy);
    // spectator P1 nearby but out of blast range for a second view
    const aim = Math.atan2(plan.ty - ps.y, plan.tx - ps.x);
    const marks = await Promise.all(pages.map(mark));
    await setIntent(pages[SH], { slot: 1, fire: true, aim });
    await waitEv(pages[SH], marks[SH], { t: 'propDestroyed', id: plan.target }, { timeout: 6000 });
    await setIntent(pages[SH], { slot: 1, fire: false, aim });
    await sleep(250);
    await shot(pages[SH], '11-explosion-chain');
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], marks[i], { t: 'propDestroyed' }, { count: 3, timeout: 6000 });
      await waitEv(pages[i], marks[i], { t: 'explosion', source: 'prop' }, { count: 3, timeout: 6000 });
    }
    await sleep(1200);
    const evs = await pages[0].evaluate((s) => window.__ev.slice(s).filter((e) => e.t === 'propDestroyed' || (e.t === 'explosion' && e.source === 'prop')), marks[0]);
    const nProp = evs.filter((e) => e.t === 'propDestroyed').length;
    const nEx = evs.filter((e) => e.t === 'explosion').length;
    // chain: the first prop destroyed was the target, the rest followed from the blasts
    // the chain starts at the target: at least two explosions from props follow its destruction
    // (a bolt's spread may clip a stray lamp or bin on the way first; that is not part of the chain)
    const ti = evs.findIndex((e) => e.t === 'propDestroyed' && e.id === plan.target);
    assert(ti >= 0, 'the target was never destroyed');
    const after = evs.slice(ti + 1).filter((e) => e.t === 'explosion' && e.source === 'prop').length;
    assert(after >= 2, `only ${after} prop explosions followed the target`);
    return `shot ${plan.kind}#${plan.target} (${plan.neighbours} explosive neighbours): ${nProp} propDestroyed, ${nEx} prop explosions`;
  });

  // 8b. building destruction ---------------------------------------------------
  let bld = null;
  await scenario('8b building: stages, collapse, walkable footprint', async () => {
    const { x, y } = A();
    // pick the smallest-hp intact building with open ground west of it
    bld = await pages[0].evaluate(() => {
      const net = window.__cw.net;
      const map = net.map;
      const ok = (x, y) => {
        const tx = Math.floor(x / 16), ty = Math.floor(y / 16);
        const g = map.ground[ty * map.cols + tx];
        return g === 0 || g === 1 || g === 2;
      };
      const free = (x, y) =>
        ok(x, y) &&
        !map.props.some((p) => (net.destr.get(p.id) ?? 0) > 0 && Math.hypot(p.x - x, p.y - y) < 18) &&
        !map.buildings.some((b) => (net.destr.get(b.id) ?? 0) > 0 && x > b.x - 10 && x < b.x + b.w + 10 && y > b.y - 10 && y < b.y + b.h + 10);
      const cands = map.buildings
        .filter((b) => (net.destr.get(b.id) ?? 0) >= b.maxHp && b.w >= 32 && b.h >= 32)
        .filter((b) => b.x > 160 && free(b.x - 40, b.y + b.h / 2) && free(b.x - 20, b.y + b.h / 2) && free(b.x - 110, b.y + b.h / 2))
        .sort((a, b) => a.maxHp - b.maxHp);
      const b = cands[0];
      return b ? { id: b.id, x: b.x, y: b.y, w: b.w, h: b.h, maxHp: b.maxHp, kind: b.kind } : null;
    });
    assert(bld, 'no suitable building');
    const W = 4; // RAVEN walks / shoots
    const cy = bld.y + bld.h / 2;
    // control: walking east into the intact building is blocked at its wall
    await teleport(pages[W], ids[W], bld.x - 30, cy);
    await hold(pages[W], { mx: 1, my: 0 }, 700);
    await sleep(200);
    const blockedAt = (await pstate(pages[0], ids[W])).x;
    assert(blockedAt < bld.x, `walked into intact building (x=${blockedAt}, wall=${bld.x})`);
    await teleport(pages[W], ids[W], bld.x - 110, cy);
    const marks = await Promise.all(pages.map(mark));
    // heavy damage via debug, leaving 6% for real bolts to finish
    await dbg(pages[0], { op: 'damage', target: bld.id, amount: bld.maxHp * 0.5 });
    await dbg(pages[0], { op: 'damage', target: bld.id, amount: bld.maxHp * 0.44 });
    for (let i = 0; i < 5; i++) await waitEv(pages[i], marks[i], { t: 'buildingStage', id: bld.id, stage: 2 });
    await sleep(600);
    await shot(pages[W], '12-building-burning');
    const pw = await pstate(pages[W], ids[W]);
    await setIntent(pages[W], { slot: 1, fire: true, aim: Math.atan2(cy - pw.y, bld.x + 4 - pw.x) });
    await waitEv(pages[W], marks[W], { t: 'buildingDestroyed', id: bld.id }, { timeout: 15000 });
    await setIntent(pages[W], { slot: 1, fire: false });
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], marks[i], { t: 'buildingStage', id: bld.id, stage: 3 });
      await waitEv(pages[i], marks[i], { t: 'buildingDestroyed', id: bld.id });
      await pages[i].waitForFunction((id) => (window.__cw.net.destr.get(id) ?? 1) <= 0, bld.id, { timeout: 3000 });
    }
    const hits = await pages[W].evaluate(([s, id]) => window.__ev.slice(s).filter((e) => e.t === 'hit' && e.target === id && e.cause === 'blaster').length, [marks[W], bld.id]);
    await sleep(800);
    await shot(pages[W], '13-building-collapsed');
    // walk through the footprint now
    await teleport(pages[W], ids[W], bld.x - 30, cy);
    await hold(pages[W], { mx: 1, my: 0 }, 1400);
    await sleep(200);
    const reached = (await pstate(pages[0], ids[W])).x;
    assert(reached > bld.x + Math.min(bld.w / 2, 30), `could not walk into the rubble (x=${reached.toFixed(1)}, wall=${bld.x})`);
    await shot(pages[W], '14-walking-through-rubble');
    void x; void y;
    return `${bld.kind}#${bld.id} ${bld.w}x${bld.h} hp${bld.maxHp}: stage 2 → ${hits} real bolt hits → collapsed; walk x ${blockedAt.toFixed(0)} (blocked) vs ${reached.toFixed(0)} (through)`;
  });

  // 11. keyboard-only player ---------------------------------------------------
  // BLITZ plays with real key presses only (no intent override, no mouse): move, J attack with aim
  // assist, 3 + J heal, K grenade, E enter/drive/exit, E hold revive; walkthrough and prompts follow.
  await scenario('11 keyboard-only: move, attack, weapon switch, grenade, vehicle + prompts', async () => {
    const K = 1; // BLITZ
    const T = 3; // GHOST is the target / friend
    const pk = pages[K];
    const kid = ids[K];
    const tid = ids[T];
    await Promise.all(pages.map((pg) => pg.evaluate(() => window.__cw.setIntentOverride(null))));
    const cands = await pages[0].evaluate(FIND_ARENA);
    assert(cands.length > 0, 'no clear road for the keyboard arena');
    const { x, y } = cands[Math.floor(cands.length / 3)];
    await fresh(K, T);
    await Promise.all([0, 2, 4].map((i) => teleport(pages[i], ids[i], x - 60 - i * 20, y)));
    // default aim setting is keyboard-only: even a big mouse movement keeps keyboard aim
    await pk.mouse.move(300, 300);
    await pk.mouse.move(700, 420, { steps: 6 });
    await sleep(200);
    assert((await pk.evaluate(() => window.__cw.aim().mode)) === 'keyboard', 'keyboard-only setting flipped to mouse aim');
    // switch the setting to auto with the keyboard: Esc, arrows to 조준, Enter, Esc
    await pk.keyboard.press('Escape');
    await pk.waitForSelector('.modal-back.open [data-act="aim"]', { timeout: 3000 });
    for (let k = 0; k < 8 && !(await pk.evaluate(() => document.activeElement?.dataset?.act === 'aim')); k++) await pk.keyboard.press('ArrowDown');
    await pk.keyboard.press('Enter');
    await waitFn(pk, () => localStorage.getItem('cw2050.aim') === 'auto', 2000, 'aim setting auto via menu');
    await sleep(450); // menu fade-in
    await shot(pk, '28-menu-aim-setting');
    await pk.keyboard.press('Escape');
    // auto: a small brush does not flip, a big deliberate movement does
    await pk.mouse.move(705, 425, { steps: 3 });
    await sleep(150);
    assert((await pk.evaluate(() => window.__cw.aim().mode)) === 'keyboard', 'a small brush flipped aiming to mouse');
    await pk.mouse.move(300, 300, { steps: 6 });
    await waitFn(pk, () => window.__cw.aim().mode === 'mouse', 3000, "() => window.__cw.aim().mode === 'mouse'");
    await teleport(pk, kid, x, y, [pages[0]]);
    // move: hold D (also makes the player face east)
    const before = await pstate(pages[0], kid);
    // hold D until the player has walked a little (no fixed time window: busy CI frames vary)
    await pk.keyboard.down('KeyD');
    await waitPlayer(pages[0], kid, `p.x - (${before.x}) > 30`, 3000, 'walked right with D').finally(() => pk.keyboard.up('KeyD'));
    await waitPlayer(pages[0], kid, 'Math.hypot(p.vx,p.vy)<1', 4000, 'stopped');
    const moved = (await pstate(pages[0], kid)).x - before.x;
    const me = await pstate(pages[0], kid);
    // attack: target is east but 18 units off the facing line; only aim assist can hit it
    await teleport(pages[T], tid, me.x + 70, me.y + 14, [pages[0]]);
    await waitPlayer(pages[T], tid, 'p.protectT<=0', 6000);
    await pk.keyboard.press('Digit1');
    let m = await Promise.all(pages.map(mark));
    await pk.keyboard.down('KeyJ');
    await waitFn(pk, () => window.__cw.aim().mode === 'keyboard', 2000, "() => window.__cw.aim().mode === 'keyboard'");
    await waitFn(pk, () => !!window.__cw.aim().target, 1500, 'aim assist target while J is held');
    const lock = await pk.evaluate(() => window.__cw.aim().target);
    await sleep(350);
    await pk.keyboard.up('KeyJ');
    assert(lock && lock.id === tid, 'aim assist did not lock the target: ' + JSON.stringify(lock));
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m[i], { t: 'hit', target: tid, by: kid, cause: 'blaster' });
    const hurt = await waitPlayer(pages[0], tid, 'p.hp<95', 3000);
    const healed = hurt; // (heal beam and friend revive were removed)
    // the tutorial's weapon step: switch weapons with the number keys (2 then back to 1)
    await pk.keyboard.press('Digit2');
    await sleep(150);
    await pk.keyboard.press('Digit1');
    // grenade: K throws toward the facing direction (east, away from the friend)
    await teleport(pages[T], tid, me.x - 120, me.y, [pages[0]]);
    await pk.keyboard.press('Digit1');
    m = await Promise.all(pages.map(mark));
    await pk.keyboard.press('KeyK');
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m[i], { t: 'throw', by: kid });
    await waitEv(pk, m[K], { t: 'explosion', by: kid, source: 'grenade' }, { timeout: 4000 });
    // vehicle: prompt, E enter, W drive, E exit
    await sleep(600);
    const at = await pstate(pages[0], kid);
    await dbg(pk, { op: 'spawnVehicle', kind: 'coupe', x: at.x + 22, y: at.y, angle: 0 });
    await waitFn(pk, () => [...document.querySelectorAll('.coach-prompt.on')].some((e) => /탑승/.test(e.textContent)), 4000, "() => [...document.querySelectorAll('.coach-prompt.on')].som");
    await shot(pk, '21-prompt-vehicle');
    m = await Promise.all(pages.map(mark));
    await pk.keyboard.press('KeyE');
    const [ent] = await waitEv(pk, m[K], { t: 'enter', pid: kid }, { timeout: 4000 });
    const v0 = await pages[0].evaluate((id) => window.__cw.state().vehicles.find((v) => v.id === id), ent.vid);
    await pk.keyboard.down('ArrowRight'); // direction driving: the car drives the way the key points
    await sleep(1100);
    await pk.keyboard.up('ArrowRight');
    await pk.keyboard.down('Space'); // handbrake
    await sleep(900);
    await pk.keyboard.up('Space');
    const v1 = await pages[0].evaluate((id) => window.__cw.state().vehicles.find((v) => v.id === id), ent.vid);
    const drove = Math.hypot(v1.x - v0.x, v1.y - v0.y);
    assert(drove > 60, `keyboard driving moved the car only ${drove.toFixed(1)}`);
    await shot(pk, '22-keyboard-drive-hint');
    m = await Promise.all(pages.map(mark));
    await pk.keyboard.press('KeyE');
    for (let i = 0; i < 5; i++) await waitEv(pages[i], m[i], { t: 'exit', pid: kid }, { timeout: 4000 });
    // walkthrough advanced through the steps the player did with keys, try list ticked
    const walkState = await pk.evaluate(() => ({ on: !!document.querySelector('.coach-walk.on'), text: document.querySelector('.coach-walk .cw-text')?.textContent ?? '', done: document.querySelectorAll('.coach-tries .ct-row.done').length }));
    assert(!walkState.on || /끝/.test(walkState.text), 'walkthrough did not finish: ' + JSON.stringify(walkState));
    assert(walkState.done >= 2, 'try list not ticked: ' + JSON.stringify(walkState));
    // explosive prop prompt
    const prop = await pages[0].evaluate(() => {
      const net = window.__cw.net;
      return net.map.props.find((p) => (p.kind === 'barrel' || p.kind === 'tank') && (net.destr.get(p.id) ?? 0) > 0);
    });
    if (prop) {
      await teleport(pk, kid, prop.x - 45, prop.y);
      await waitFn(pk, () => [...document.querySelectorAll('.coach-prompt.on')].some((e) => /폭발물/.test(e.textContent)), 4000, "() => [...document.querySelectorAll('.coach-prompt.on')].som");
      await shot(pk, '23-prompt-explosive');
    }
    return `moved ${moved.toFixed(0)}, assist locked ${lock.id}, hp ${hurt.hp.toFixed(0)} (healed ${healed === hurt}), grenade, drove ${drove.toFixed(0)}, ${walkState.done} tries ticked, prompts: 탑승${prop ? '/폭발물' : ''}`;
  });

  // 9. map reset ---------------------------------------------------------------
  await scenario('9 map reset by host (Esc menu + net.resetMap)', async () => {
    // Esc menu: host has an enabled reset button, a non-host a disabled one
    await pages[0].keyboard.press('Escape');
    await pages[0].waitForSelector('[data-act="reset"]', { state: 'visible', timeout: 3000 });
    assert(!(await pages[0].isDisabled('[data-act="reset"]')), 'host reset button disabled');
    await shot(pages[0], '15-host-menu');
    await pages[0].keyboard.press('Escape');
    await pages[1].keyboard.press('Escape');
    await pages[1].waitForSelector('[data-act="reset"]', { state: 'visible', timeout: 3000 });
    assert(await pages[1].isDisabled('[data-act="reset"]'), 'non-host reset button enabled');
    await pages[1].keyboard.press('Escape');
    // a non-host reset attempt is ignored
    const r0 = await pages[0].evaluate(() => window.__cw.net.round);
    await pages[1].evaluate(() => window.__cw.net.resetMap());
    await sleep(500);
    assert((await pages[0].evaluate(() => window.__cw.net.round)) === r0, 'non-host reset was honoured');
    const marks = await Promise.all(pages.map(mark));
    await pages[0].evaluate(() => window.__cw.net.resetMap());
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], marks[i], { t: 'mapReset', by: ids[0] });
      await pages[i].waitForFunction((r) => window.__cw.net.round === r + 1, r0, { timeout: 3000 });
    }
    const check = await Promise.all(
      pages.map((pg) =>
        pg.evaluate(() => {
          const net = window.__cw.net;
          const broken = net.map.buildings.filter((b) => (net.destr.get(b.id) ?? 0) < b.maxHp).length;
          const props = net.map.props.filter((p) => !((net.destr.get(p.id) ?? 0) > 0)).length;
          const pl = window.__cw.state().players;
          return { round: net.round, seed: net.map.seed, broken, props, alive: pl.filter((p) => p.life === 'alive').length, n: pl.length };
        }),
      ),
    );
    for (const c of check) {
      assert(c.broken === 0 && c.props === 0, 'destructibles not restored ' + JSON.stringify(c));
      assert(c.alive === 5 && c.n === 5, 'not everyone alive ' + JSON.stringify(c));
      assert(c.seed === check[0].seed, 'pages disagree on seed');
    }
    await sleep(1200);
    await shot(pages[3], '16-after-reset');
    await shot(pages[0], '17-after-reset-host');
    return `round ${r0}→${check[0].round}, new seed ${check[0].seed}, all buildings full hp, 5/5 alive`;
  });

  // 12. score rounds + bounty ---------------------------------------------------
  await scenario('12 round: scoring (kill, destruction), bounty moves, results, auto reset', async () => {
    // start from a fresh round (scores 0) so earlier scenarios' points do not hold the bounty
    const rPrev = await pages[0].evaluate(() => window.__cw.net.round);
    // host resets have a 5 s server cooldown (scenario 9 just reset): press again until it takes
    for (let k = 0; k < 16 && (await pages[0].evaluate(() => window.__cw.net.round)) === rPrev; k++) {
      await pages[0].evaluate(() => window.__cw.net.resetMap());
      await sleep(500);
    }
    for (const pg of pages)
      await pg.waitForFunction((r) => window.__cw.net.round === r + 1 && window.__cw.state().players.every((p) => p.score === 0), rPrev, { timeout: 5000, polling: 50 }).catch(async (e) => {
        const st = await Promise.all(pages.map((q) => q.evaluate((r) => ({ round: window.__cw.net.round, typ: typeof window.__cw.net.round, r, pred: window.__cw.net.round === r + 1 && window.__cw.state().players.every((p) => p.score === 0), scores: window.__cw.state().players.map((p) => p.id + ':' + p.score) }), rPrev)));
        throw new Error(`fresh round wait (rPrev ${rPrev}): ${JSON.stringify(st)} | ${e.message.split('\n')[0]}`);
      });
    const r0 = await pages[0].evaluate(() => window.__cw.net.roundInfo.no);
    const mark0 = await mark(pages[0]);
    const sc = (i) => pstate(pages[0], ids[i]).then((p) => p.score);
    await dbg(pages[0], { op: 'clearNpcs' });
    await fresh(0, 1, 2, 3, 4);
    // fight on a clear road: a downed player lying on a med kit (spawn points have them nearby) gets up
    const road = (await pages[0].evaluate(FIND_ARENA))[0];
    await teleport(pages[0], ids[0], road.x, road.y);
    await teleport(pages[1], ids[1], road.x + 40, road.y);
    // a kill: P1 downs and finishes P2 -> down + kill points; P1 (100) becomes the bounty holder
    let m = await Promise.all(pages.map(mark));
    await dbg(pages[0], { op: 'damage', target: ids[1], amount: 300 });
    await waitPlayer(pages[0], ids[1], "p.life==='downed'", 3000);
    await dbg(pages[0], { op: 'damage', target: ids[1], amount: 300 });
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], m[i], { t: 'score', id: ids[0], reason: 'kill' });
      await waitEv(pages[i], m[i], { t: 'bounty', id: ids[0] });
    }
    const s1 = await sc(0);
    assert(s1 >= 100, 'P1 score after down+kill is ' + s1);
    // destruction: P3 smashes a prop
    const prop = await pages[2].evaluate(() => {
      const net = window.__cw.net;
      return net.map.props.find((p) => p.kind === 'lamp' && (net.destr.get(p.id) ?? 0) > 0).id;
    });
    m = await Promise.all(pages.map(mark));
    await dbg(pages[2], { op: 'damage', target: prop, amount: 999 });
    await waitEv(pages[0], m[0], { t: 'score', id: ids[2], reason: 'prop' });
    await sleep(400);
    await shot(pages[2], '24-ranking-bounty');
    // bounty moves: P2 (respawned) takes down the bounty holder P1 -> bounty bonus and P2 leads
    await waitPlayer(pages[1], ids[1], "p.life==='alive' && p.protectT<=0", 9000, 'P2 back and unprotected');
    await waitPlayer(pages[0], ids[0], 'p.protectT<=0', 6000);
    m = await Promise.all(pages.map(mark));
    await dbg(pages[1], { op: 'damage', target: ids[0], amount: 300 });
    await waitPlayer(pages[1], ids[0], "p.life==='downed'", 3000);
    await dbg(pages[1], { op: 'damage', target: ids[0], amount: 300 });
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], m[i], { t: 'score', id: ids[1], reason: 'bountyKill' });
      await waitEv(pages[i], m[i], { t: 'bounty', id: ids[1], prev: ids[0] });
    }
    await waitFn(pages[3], () => !!document.querySelector('.rh-chip.bounty'), 3000, 'bounty chip in ranking');
    const lead = await pages[3].evaluate(() => window.__cw.net.roundInfo.leader);
    assert(lead === ids[1], 'roundInfo.leader is ' + lead);
    await sleep(300);
    await shot(pages[3], '25-bounty-marker');
    const scores = await Promise.all([0, 1, 2, 3, 4].map(sc));
    const why = await pages[0].evaluate(([s, id]) => window.__ev.slice(s).filter((e) => e.t === 'score' && e.id === id).map((e) => `${e.reason}${e.pts}`).join('+'), [mark0, ids[1]]);
    log('P2 score breakdown this round:', why);
    // round end: results screen with ranking + awards on everyone, then automatic reset into the next round
    m = await Promise.all(pages.map(mark));
    await dbg(pages[0], { op: 'roundTime', seconds: 1.5 });
    const ends = [];
    for (let i = 0; i < 5; i++) ends.push((await waitEv(pages[i], m[i], { t: 'roundEnd' }, { timeout: 6000 }))[0]);
    const end = ends[0];
    assert(end.results.length === 5 && end.results[0].id === ids[1], 'winner should be P2: ' + JSON.stringify(end.results.map((r) => [r.id, r.score])));
    assert(end.awards.some((a) => a.key === 'winner' && a.id === ids[1]), 'no winner award');
    assert(end.awards.some((a) => a.key === 'bountyHunter' && a.id === ids[1]), 'no bounty hunter award');
    for (const pg of pages) await waitFn(pg, () => !!document.querySelector('.rh-results.on'), 3000, 'results screen');
    await sleep(500);
    await shot(pages[1], '26-round-results');
    for (let i = 0; i < 5; i++) {
      await waitEv(pages[i], m[i], { t: 'mapReset', by: '' }, { timeout: 20000 });
      await waitEv(pages[i], m[i], { t: 'roundStart', no: r0 + 1 }, { timeout: 5000 });
    }
    for (const pg of pages) {
      await waitFn(pg, () => !document.querySelector('.rh-results.on') && window.__cw.net.roundInfo?.phase === 'play', 4000, 'results closed, playing');
      const st = await pg.evaluate(() => ({ no: window.__cw.net.roundInfo.no, scores: window.__cw.state().players.map((p) => p.score) }));
      assert(st.no === r0 + 1 && st.scores.every((x) => x === 0), 'next round state ' + JSON.stringify(st));
    }
    await sleep(800);
    await shot(pages[0], '27-next-round');
    return `scores ${scores.join('/')}, bounty p1→${lead}, winner ${end.results[0].id} (${end.results[0].score}), awards ${end.awards.map((a) => a.key).join(',')}, auto reset → round ${r0 + 1}`;
  });

  // 13. trackpad gestures cannot hurt a player ------------------------------------------
  await scenario('13 trackpad: wheel/pinch/swipe change neither weapon, aim, zoom nor page', async () => {
    const pg = pages[0];
    await waitPlayer(pg, ids[0], "p.life==='alive'", 15000, 'alive');
    await pg.keyboard.press('Digit1');
    await waitPlayer(pg, ids[0], "p.weapon==='blaster'", 3000);
    const zoom0 = await pg.evaluate(() => ({ vv: window.visualViewport?.scale ?? 1, dpr: window.devicePixelRatio, url: location.href }));
    // real two-finger scrolls (wheel events) in both directions
    await pg.mouse.move(640, 360);
    for (let k = 0; k < 6; k++) await pg.mouse.wheel(0, k % 2 ? -240 : 240);
    await pg.mouse.wheel(300, 0); // horizontal swipe
    // real pinch as Chrome reports it: ctrl + wheel
    await pg.keyboard.down('Control');
    await pg.mouse.wheel(0, -400);
    await pg.keyboard.up('Control');
    await sleep(400);
    const me = await pstate(pg, ids[0]);
    assert(me.weapon === 'blaster', 'wheel switched weapon to ' + me.weapon);
    assert((await pg.evaluate(() => window.__cw.aim().mode)) === 'keyboard', 'wheel/brush flipped aiming to mouse');
    // every wheel / pinch / Safari gesture event is cancelled in game
    const cancelled = await pg.evaluate(() => {
      const c = document.querySelector('canvas');
      const fire = (ev) => (c.dispatchEvent(ev), ev.defaultPrevented);
      return {
        pinch: fire(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true, bubbles: true })),
        scroll: fire(new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true })),
        swipe: fire(new WheelEvent('wheel', { deltaX: 200, cancelable: true, bubbles: true })),
        safariPinch: fire(new Event('gesturestart', { cancelable: true, bubbles: true })),
        overscroll: getComputedStyle(document.documentElement).overscrollBehaviorX,
      };
    });
    assert(cancelled.pinch && cancelled.scroll && cancelled.swipe && cancelled.safariPinch, 'not cancelled ' + JSON.stringify(cancelled));
    assert(cancelled.overscroll === 'none', 'overscroll-behavior is ' + cancelled.overscroll);
    const zoom1 = await pg.evaluate(() => ({ vv: window.visualViewport?.scale ?? 1, dpr: window.devicePixelRatio, url: location.href }));
    assert(zoom1.vv === zoom0.vv && zoom1.dpr === zoom0.dpr, `page zoom changed ${JSON.stringify(zoom0)} -> ${JSON.stringify(zoom1)}`);
    // a back gesture/key that gets through stays in the game
    await pg.goBack({ timeout: 3000 }).catch(() => null);
    await sleep(500);
    const after = await pg.evaluate(() => ({ url: location.href, connected: window.__cw?.net.connected, toast: [...document.querySelectorAll('.rh-toast')].map((e) => e.textContent).join('|') }));
    assert(after.connected && after.url === zoom0.url, 'back navigation left the game ' + JSON.stringify(after));
    assert(/뒤로 가기/.test(after.toast), 'no hint after blocked back: ' + after.toast);
    return `weapon kept, aim kept, pinch/scroll/swipe/gesture cancelled, zoom ${zoom1.vv}, back blocked`;
  });

  // 14. MacBook keyboard-only session (P5): joined by Enter, played, round end + next round, menus by keys
  await scenario('14 P5 keyboard-only session: no pointer events from join to next round', async () => {
    const pg = pages[4];
    const pid = ids[4];
    const info = await pg.evaluate(() => window.__cw.net.roundInfo);
    assert(info.phase === 'play' && info.no >= 3, 'P5 is not in the next round: ' + JSON.stringify(info));
    // the automatic reset in scenario 12 brought the hostile robots back: clear them so their hits and
    // knockback do not move P5 while we measure key movement
    await dbg(pages[0], { op: 'clearNpcs' });
    await waitPlayer(pg, pid, "p.life==='alive' && p.protectT<=0", 15000, 'alive');
    await sleep(500);
    // play: move, switch weapon, fire
    const before = await pstate(pages[0], pid);
    // a spawn point can sit against a wall on one side: try each direction (a real keyboard fault
    // would fail all four); record which key moved and where the blocked ones faced
    let movedKey = '';
    const tried = [];
    for (const key of ['KeyS', 'KeyW', 'KeyD', 'KeyA']) {
      const b0 = await pstate(pages[0], pid);
      await pg.keyboard.down(key);
      await sleep(450);
      await pg.keyboard.up(key);
      await sleep(250);
      const b1 = await pstate(pages[0], pid);
      const d = Math.hypot(b1.x - b0.x, b1.y - b0.y);
      tried.push(`${key}:${d.toFixed(0)}`);
      if (d > 15) {
        movedKey = key;
        break;
      }
    }
    assert(movedKey, 'P5 did not move with any of S/W/D/A: ' + tried.join(' '));
    void before;
    let m = await mark(pg);
    // Q cycles the weapons (1 → 2 → found weapon if any); then 1 picks the blaster for the shot check
    await pg.keyboard.press('KeyQ');
    await waitPlayer(pages[0], pid, "p.weapon==='blade'", 3000, 'Q switched to the blade');
    await pg.keyboard.press('Digit1');
    await pg.keyboard.down('KeyJ');
    await waitEv(pg, m, { t: 'shot', by: pid }, { timeout: 3000 });
    await pg.keyboard.up('KeyJ');
    // scoreboard (hold Tab), big map (M), mute (N twice), help (/), menu (Esc, arrows, Enter on 계속하기)
    await pg.keyboard.down('Tab');
    await waitFn(pg, () => !!document.querySelector('.board.open, .scoreboard.open, [class*="board"].open'), 2000, 'scoreboard open on Tab');
    await pg.keyboard.up('Tab');
    await pg.keyboard.press('KeyM');
    await waitFn(pg, () => !!document.querySelector('[class*="bigmap"].open'), 2000, 'big map on M');
    await pg.keyboard.press('KeyM');
    const muted0 = await pg.evaluate(() => localStorage.getItem('cw2050.muted'));
    await pg.keyboard.press('KeyN');
    const muted1 = await pg.evaluate(() => localStorage.getItem('cw2050.muted'));
    await pg.keyboard.press('KeyN');
    assert(muted0 !== muted1, `N did not toggle mute (${muted0} -> ${muted1})`);
    await pg.keyboard.press('Slash');
    await waitFn(pg, () => !!document.querySelector('.modal-back.open .help'), 2000, 'help on /');
    await sleep(450); // fade-in
    await shot(pg, '29-help-keyboard');
    await pg.keyboard.press('Escape');
    await waitFn(pg, () => !document.querySelector('.modal-back.open'), 2000, 'help closed by Esc');
    await pg.keyboard.press('Escape');
    await waitFn(pg, () => document.activeElement?.dataset?.act === 'resume', 2000, 'menu focus on 계속하기');
    await pg.keyboard.press('ArrowDown');
    await pg.keyboard.press('ArrowUp');
    await pg.keyboard.press('Enter');
    await waitFn(pg, () => !document.querySelector('.modal-back.open') && !document.body.classList.contains('cw-modal'), 2000, 'menu closed by Enter on 계속하기');
    // still playing after all that
    m = await mark(pg);
    await pg.keyboard.down('KeyJ');
    await waitEv(pg, m, { t: 'shot', by: pid }, { timeout: 3000 });
    await pg.keyboard.up('KeyJ');
    const ptr = await pg.evaluate(() => window.__ptr);
    assert(ptr === 0, `P5 page saw ${ptr} pointer/wheel events: ` + (await pg.evaluate(() => window.__ptrLog.join(' | '))));
    return `round ${info.no}, moved (${tried.join(' ')}) + fired, Tab/M/N/'/'/Esc menu by keys, pointer events on P5 page: ${ptr}`;
  });

  // 15. Z X C + arrow keys ------------------------------------------------------------
  await scenario('15 Z/X/C + arrows: attack, grenade, melee, movement; arrows drive menus, not the player', async () => {
    const i = 2;
    const pg = pages[i];
    const pid = ids[i];
    await Promise.all(pages.map((q) => q.evaluate(() => window.__cw.setIntentOverride(null))));
    await fresh(i);
    const cands = await pages[0].evaluate(FIND_ARENA);
    const { x, y } = cands[Math.floor(cands.length / 2)];
    await teleport(pg, pid, x, y, [pages[0]]);
    const before = await pstate(pages[0], pid);
    await pg.keyboard.down('ArrowRight');
    await sleep(500);
    await pg.keyboard.up('ArrowRight');
    await waitPlayer(pages[0], pid, 'Math.hypot(p.vx,p.vy)<1', 4000, 'stopped');
    const moved = (await pstate(pages[0], pid)).x - before.x;
    assert(moved > 20, `ArrowRight moved only ${moved.toFixed(1)}`);
    await pg.keyboard.press('Digit1');
    let m = await mark(pg);
    await pg.keyboard.down('KeyZ');
    await waitEv(pg, m, { t: 'shot', by: pid }, { timeout: 3000 });
    await pg.keyboard.up('KeyZ');
    m = await mark(pg);
    await pg.keyboard.press('KeyC');
    await waitEv(pg, m, { t: 'swing', by: pid }, { timeout: 3000 });
    await sleep(500);
    m = await mark(pg);
    await pg.keyboard.press('KeyX');
    await waitEv(pg, m, { t: 'throw', by: pid }, { timeout: 3000 });
    await shot(pg, '30-zxc-hint');
    // arrows in an open menu move the menu focus, not the character
    await sleep(1500);
    const p0 = await pstate(pages[0], pid);
    await pg.keyboard.press('Escape');
    await waitFn(pg, () => document.activeElement?.dataset?.act === 'resume', 2000, 'menu open on 계속하기');
    await pg.keyboard.down('ArrowDown');
    await sleep(400);
    await pg.keyboard.up('ArrowDown');
    const focused = await pg.evaluate(() => document.activeElement?.dataset?.act);
    await pg.keyboard.press('Escape');
    await sleep(300);
    const p1 = await pstate(pages[0], pid);
    assert(focused && focused !== 'resume', 'ArrowDown did not move menu focus: ' + focused);
    assert(Math.hypot(p1.x - p0.x, p1.y - p0.y) < 2, `player moved ${Math.hypot(p1.x - p0.x, p1.y - p0.y).toFixed(1)} while the menu was open`);
    return `ArrowRight moved ${moved.toFixed(0)}, Z shot, C swing, X throw, menu arrows → ${focused}, player still`;
  });

  // 16. every player on every minimap and big map --------------------------------------
  await scenario('16 maps: all five players drawn on the minimap and the big map of every session', async () => {
    await Promise.all(pages.map((q) => q.evaluate(() => window.__cw.setIntentOverride(null))));
    // spread players so some are off the zoomed minimap (edge arrows) and one is in a vehicle
    const cands = await pages[0].evaluate(FIND_ARENA);
    const { x, y } = cands[Math.floor(cands.length / 2)];
    await teleport(pages[0], ids[0], x, y);
    await teleport(pages[1], ids[1], x + 60, y);
    await teleport(pages[3], ids[3], Math.max(60, x - 900), y);
    await dbg(pages[1], { op: 'spawnVehicle', kind: 'coupe', x: x + 80, y, angle: 0 });
    await sleep(600);
    await pages[1].keyboard.press('KeyE');
    await sleep(800);
    const rows = [];
    for (let i = 0; i < 5; i++) {
      const pg = pages[i];
      await pg.waitForFunction((n) => (window.__cwMap?.drawn.small.length ?? 0) >= n, 5, { timeout: 4000 }).catch(() => {});
      await pg.keyboard.press('KeyM');
      await pg.waitForFunction((n) => (window.__cwMap?.drawn.big.length ?? 0) >= n, 5, { timeout: 4000 }).catch(() => {});
      const d = await pg.evaluate(() => ({ small: [...window.__cwMap.drawn.small], big: [...window.__cwMap.drawn.big] }));
      if (i === 0) {
        await sleep(300);
        await shot(pg, '32-bigmap-players');
      }
      await pg.keyboard.press('KeyM');
      rows.push(d);
      for (const id of ids) {
        assert(d.small.includes(id), `P${i + 1} minimap is missing ${id}: ${d.small}`);
        assert(d.big.includes(id), `P${i + 1} big map is missing ${id}: ${d.big}`);
      }
    }
    await sleep(300);
    const box = await pages[0].locator('.hud-br').boundingBox();
    await pages[0].screenshot({ path: path.join(SHOTS, 'e2e-31-minimap-players.png'), clip: { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: box.height + 20 } });
    shotCount++;
    return `5/5 sessions show all 5 players on the minimap (markers or edge arrows) and the big map`;
  });

  // 10. errors ------------------------------------------------------------------
  clearInterval(fpsTimer);
  await sampleFps(pages);
  await scenario('10 no page/console/server errors', async () => {
    const serverErr = serverLines.filter((l) => /ERROR/.test(l) || l.startsWith('[err]'));
    assert(pageErrors.length === 0 && serverErr.length === 0, [...pageErrors, ...serverErr].slice(0, 5).join(' | '));
    return `${serverLines.length} server lines, 0 errors`;
  });

  // teardown: save videos with stable names
  const videos = [];
  for (let i = 0; i < 2; i++) {
    const v = pages[i].video();
    await contexts[i].close();
    if (v) {
      const dst = path.join(VIDEO, `e2e-p${i + 1}.webm`);
      await v.saveAs(dst);
      await v.delete().catch(() => {});
      videos.push(dst);
    }
  }
  for (let i = 2; i < 5; i++) await contexts[i].close();
  await browser.close();
  server.kill('SIGTERM');

  // report
  console.log('\n================ CYBER WAR 2050 E2E ================');
  for (const r of results) console.log(`${r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(58)} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.detail}`);
  console.log('min fps per page:', fpsMin.map((f, i) => `P${i + 1}=${Number.isFinite(f) ? f.toFixed(0) : '?'}`).join(' '));
  console.log(`screenshots: ${shotCount} in ${SHOTS}`);
  console.log('videos:', videos.join(', '));
  if (pageErrors.length) console.log('page errors:\n  ' + pageErrors.slice(0, 20).join('\n  '));
  const se = serverLines.filter((l) => /ERROR/.test(l) || l.startsWith('[err]'));
  if (se.length) console.log('server errors:\n  ' + se.slice(0, 20).join('\n  '));
  if (process.env.E2E_KEEP) fs.writeFileSync(path.join(ROOT, 'tests', 'e2e', 'server.log'), serverLines.join('\n'));
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `RESULT: FAIL (${failed}/${results.length})` : `RESULT: PASS (${results.length}/${results.length})`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('fatal', e);
  process.exit(2);
});
