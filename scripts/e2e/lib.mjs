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

/** Start a host (port, extra env). Resolves once it is listening. */
export async function startHost({ port, env = {} }) {
  const data = mkdtempSync(join(tmpdir(), 'boredgame-e2e-'));
  const child = spawn(process.execPath, ['server/main.ts'], {
    env: { ...process.env, PORT: String(port), BOREDGAME_DATA_DIR: data, BOREDGAME_BOT_DELAY_MS: '150', BOREDGAME_STEP_SCALE: '0.2', BOREDGAME_AWAY_SEC: '3', ...env },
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
   */
  async function player(name, { viewport = { width: 1280, height: 800 }, theme, fresh = false } = {}) {
    const ctx = await browser.newContext({ viewport, locale: fresh || lang !== 'ko' ? 'en-US' : 'ko-KR' });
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
    const p = { name, ctx, frames: [], errors: [] };
    p.attach = (page) => {
      p.page = page;
      page.on('pageerror', (e) => p.errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_CONNECTION|404/.test(m.text()) && p.errors.push(m.text()));
      page.on('websocket', (ws) => ws.on('framereceived', (f) => p.frames.push(String(f.payload))));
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

  /** The latest room view this player received (parsed from its WebSocket frames). */
  const lastRoom = (p) => {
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

  return { base, browser, player, openRoom, joinByLink, joinByCode, setBox, lastRoom, firstGame, check, shot, results, close };
}
