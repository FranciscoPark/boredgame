/**
 * Shared helpers for the browser checks (scripts/e2e.mjs and every src/games/<id>/e2e.mjs).
 * One real host server, several browser contexts (each its own localStorage, like separate devices).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const OUT = new URL('../../screenshots/', import.meta.url).pathname;

/**
 * Test timing for the host (server env only; a normal host never sets these): a computer move waits
 * 150 ms instead of 900, engine pauses (reveals, trick ends) run at a fifth of their length, and an away
 * player's wait is 3 s instead of 20. A game whose check does not sample those pauses on the screen asks
 * for less with `export const hostEnv` in its e2e.mjs (scripts/e2e.mjs restarts the host with it).
 */
export const TEST_ENV = { BOREDGAME_BOT_DELAY_MS: '150', BOREDGAME_STEP_SCALE: '0.2', BOREDGAME_AWAY_SEC: '3' };

/** Start a host (port, extra env). Resolves once it is listening. */
export async function startHost({ port, env = {} }) {
  const data = mkdtempSync(join(tmpdir(), 'boredgame-e2e-'));
  const child = spawn(process.execPath, ['server/main.ts'], {
    env: { ...process.env, PORT: String(port), BOREDGAME_DATA_DIR: data, ...TEST_ENV, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stderr.on('data', (d) => process.stderr.write(d));
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`server did not start\n${out}`)), 15000);
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('Ctrl+C stops')) clearTimeout(t), resolve();
    });
  });
  const stop = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('exit', resolve);
      child.kill();
    }).then(() => rmSync(data, { recursive: true, force: true }));
  return { base: `http://localhost:${port}`, child, stop, log: () => out };
}

/** The test context handed to each game's e2e: browser players, room helpers, checks. */
export async function makeContext({ base, lang = 'en', headless = true }) {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless });
  const results = [];
  const check = (cond, msg) => {
    results.push({ ok: !!cond, msg });
    console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`);
    return !!cond;
  };
  const contexts = [];

  /**
   * A player: its own browser context (separate storage) and page, recording every WebSocket frame it receives.
   * The game checks read English, so a player starts with English picked on its device; `fresh: true` is a
   * first-time visitor instead (nothing saved, an English-speaking browser), who gets the default language.
   * `reducedMotion: true` is a device set to reduce motion (an accessibility setting players have too): the
   * app's transitions and animations end at once, so clicks do not wait for a card to stop moving. Leave it
   * off where the motion or its timing is what is checked.
   */
  async function player(name, { viewport = { width: 1280, height: 800 }, deviceScaleFactor, theme, fresh = false, reducedMotion = false } = {}) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor, locale: fresh || lang !== 'ko' ? 'en-US' : 'ko-KR', reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
    contexts.push(ctx);
    await ctx.addInitScript(
      ([l, th]) => {
        // Faster reconnects for the checks; players get the real timing.
        window.__BOREDGAME_NET__ = { pingEvery: 2000, pongWithin: 2000, maxBackoff: 800 };
        if (!sessionStorage.getItem('e2e-init')) {
          sessionStorage.setItem('e2e-init', '1');
          if (l) localStorage.setItem('boredgame.lang', l);
          if (th) localStorage.setItem('boredgame.theme', th);
        }
      },
      [fresh ? null : lang, theme ?? null],
    );
    const p = { name, ctx, frames: [], errors: [], wake: new Set(), seen: 0 };
    p.attach = (page) => {
      p.page = page;
      page.on('pageerror', (e) => p.errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_CONNECTION|404/.test(m.text()) && p.errors.push(m.text()));
      page.on('websocket', (ws) =>
        ws.on('framereceived', (f) => {
          p.frames.push(String(f.payload));
          for (const w of p.wake) w();
        }),
      );
    };
    p.attach(await ctx.newPage());
    return p;
  }

  /** The host opens a room for `gameId` from the main page (?dev=1 lists dev samples). Returns the room code. */
  async function openRoom(p, gameId) {
    const { page } = p;
    await page.goto(`${base}/?dev=1`);
    await page.click(`[data-testid="play-${gameId}"]`);
    await page.fill('[data-testid="name"]', p.name);
    await page.click('[data-testid="create-room"]');
    await page.waitForSelector('[data-testid="lobby"]');
    return (await page.textContent('[data-testid="room-code-display"]')).replace(/[^A-Z0-9]/g, '').slice(-5);
  }

  /** A friend opens the invite link and joins with their name. */
  async function joinByLink(p, code) {
    await p.page.goto(`${base}/?room=${code}`);
    await p.page.fill('[data-testid="name"]', p.name);
    await p.page.click('[data-testid="join-room"]');
    await p.page.waitForSelector('[data-testid="lobby"]');
  }

  /** A friend types the code on the main page. */
  async function joinByCode(p, code) {
    await p.page.goto(base);
    await p.page.fill('[data-testid="home-code"]', code.toLowerCase());
    await p.page.click('[data-testid="home-join"]');
    await p.page.fill('[data-testid="name"]', p.name);
    await p.page.click('[data-testid="join-room"]');
    await p.page.waitForSelector('[data-testid="lobby"]');
  }

  /** Lobby checkboxes show the room's config: click, then wait for the host to echo it back. */
  async function setBox(page, sel, on) {
    if ((await page.isChecked(sel)) !== on) await page.click(sel);
    await page.waitForFunction(([s, v]) => document.querySelector(s)?.checked === v, [sel, on], { timeout: 5000 });
  }

  /**
   * The pause between moves, event-driven: resolves as soon as any of `players` has received a frame newer
   * than the last one the check looked at (lastRoom or an earlier settle), then gives the page a moment to
   * draw it; after `ms` at the latest when nothing comes, so never longer than the fixed pause it replaces.
   */
  async function settle(players, ms = 250) {
    const list = [players].flat().filter(Boolean);
    const fresh = () => list.some((p) => p.frames.length > p.seen);
    if (!fresh()) {
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          for (const p of list) p.wake.delete(done);
          resolve();
        };
        const timer = setTimeout(done, ms);
        for (const p of list) p.wake.add(done);
      });
    }
    if (fresh()) await new Promise((r) => setTimeout(r, 25));
    for (const p of list) p.seen = p.frames.length;
  }

  /**
   * The pause after a resize or a new screen, event-driven: resolves once the page has drawn two frames
   * and no finite animation or transition is still running (endless ones, like a pulsing marker, are
   * ignored); after `ms` at the latest, so never longer than the fixed pause it replaces.
   */
  /** On a table the room chat is a button (the rail's on a wide window, the dock's pill in World Trader, the top bar's on a phone): open it unless it is already showing. */
  async function openChat(page) {
    if (!(await page.isVisible('[data-testid="chat-input"]'))) await page.locator('[data-testid="rail-chat"], [data-testid="open-chat"], [data-testid="pd-chat"]').locator('visible=true').click();
    await page.waitForSelector('[data-testid="chat-input"]', { state: 'visible' });
  }

  async function still(page, ms = 250) {
    await page
      .evaluate((limit) => {
        const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
        const busy = () => document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity);
        const end = performance.now() + limit;
        return (async () => {
          await frame();
          await frame();
          while (busy() && performance.now() < end) await frame();
        })();
      }, ms)
      .catch(() => {});
  }

  /** The latest room view this player received (parsed from its WebSocket frames). */
  const lastRoom = (p) => {
    p.seen = p.frames.length;
    for (let i = p.frames.length - 1; i >= 0; i--) {
      const m = JSON.parse(p.frames[i]);
      if (m.t === 'room') return m.room;
    }
    return null;
  };

  /** The first game view this player received: the opening deal, before anyone has moved. */
  const firstGame = (p) => {
    for (const f of p.frames) {
      const m = JSON.parse(f);
      if (m.t === 'room' && m.room.game) return m.room.game;
    }
    return null;
  };

  const shot = (p, name) => p.page.screenshot({ path: `${OUT}e2e-${name}.png` });

  async function close() {
    for (const c of contexts) await c.close().catch(() => {});
    await browser.close();
  }

  return { base, browser, player, openRoom, joinByLink, joinByCode, setBox, lastRoom, firstGame, settle, still, openChat, check, shot, results, close };
}
