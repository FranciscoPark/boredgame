/**
 * The rulebooks' screenshots: every scene in src/games/<id>/scenes.ts, captured from the game's real
 * screen in Korean and English, saved as src/games/<id>/shots/<scene>-<lang>.webp, with the list the
 * rulebook imports (src/games/<id>/shots/index.ts, generated).
 *
 *   npm run build && npm run shots                 every game that has scenes.ts
 *   npm run build && npm run shots -- skull avalon these games only
 *   ONLY=reveal npm run shots -- sixnimmt          one scene
 *
 * How: the scene's state is built here in Node with the game's own engine (seeded, so the same every
 * run), handed to the preview sandbox (/?preview=<id>, src/ui/Preview.tsx) before the page loads, and
 * drawn there by the real game screen, held still. The picture is the game screen (or the part the
 * scene names) at a 480 px wide viewport, the phone layout, in the Paper theme: rulebook pictures are
 * one fixed look, framed so they sit well in any theme (see RuleShot.tsx). Chrome encodes the WebP.
 * Expects Google Chrome installed (as the e2e does). Run one browser at a time.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { buildScene } from '../src/core/scene.ts';

const ROOT = new URL('../', import.meta.url).pathname;
const GAMES = `${ROOT}src/games/`;
const LANGS = (process.env.SHOT_LANGS ?? 'ko,en').split(',');
const THEME = 'paper';
/** CSS px of the viewport, and the device pixel ratio: pictures come out 1.5 × the layout width. */
const SCALE = 1.5;
const QUALITY = 0.82;

const only = process.argv.slice(2);
const games = readdirSync(GAMES).filter((id) => existsSync(`${GAMES}${id}/scenes.ts`) && (!only.length || only.includes(id)));
if (!games.length) {
  console.error(`No scenes.ts for ${only.join(', ') || 'any game'}`);
  process.exit(2);
}
if (!existsSync(`${ROOT}dist/index.html`)) {
  console.error('Build first: npm run build');
  process.exit(2);
}

const port = Number(process.env.SHOT_PORT) || 5196;
// Another server on that port would answer instead of ours: refuse to start rather than capture the wrong pages.
await new Promise((resolve, reject) => {
  const probe = createServer().once('error', () => reject(new Error(`port ${port} is in use: pick another with SHOT_PORT=`)));
  probe.listen(port, () => probe.close(resolve));
});
const server = spawn(process.execPath, ['server/main.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(port), BOREDGAME_DATA_DIR: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill());
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('the host did not start')), 15000);
  server.stdout.on('data', (d) => String(d).includes('Ctrl+C') && (clearTimeout(t), resolve()));
});
const base = `http://localhost:${port}`;

const browser = await chromium.launch({ channel: 'chrome', headless: true });
let failed = 0;
for (const id of games) {
  const { default: engine } = await import(pathToFileURL(`${GAMES}${id}/engine.ts`).href);
  const { scenes } = await import(pathToFileURL(`${GAMES}${id}/scenes.ts`).href);
  const dir = `${GAMES}${id}/shots/`;
  // Only a run of every scene in every language may drop old pictures; ONLY= or SHOT_LANGS= runs keep the rest.
  const full = !process.env.ONLY && !process.env.SHOT_LANGS;
  mkdirSync(dir, { recursive: true });
  const index = [];
  const failedBefore = failed;
  for (const scene of scenes) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(scene.id)) continue;
    for (const lang of LANGS) {
      const name = `${scene.id}-${lang}`;
      let ctx = null;
      try {
        const injected = buildScene(engine, scene, lang);
        ctx = await browser.newContext({ viewport: { width: scene.width ?? 480, height: 2400 }, deviceScaleFactor: SCALE, locale: lang === 'ko' ? 'ko-KR' : 'en-US', reducedMotion: 'reduce' });
        await ctx.addInitScript((s) => (window.__BOREDGAME_SCENE__ = s), injected);
        // The first draw is slow in headless Chrome (World Trader's board: ~17 s on an idle M-series Mac, longer with
        // other browsers running), past Playwright's 30 s default under load: give every wait room instead.
        ctx.setDefaultTimeout(120000);
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`${base}/?preview=${id}&theme=${THEME}&lang=${lang}`);
        await page.waitForSelector('[data-testid="game-screen"] > *');
        for (const sel of scene.clicks ?? []) await page.click(sel);
        // Settle: fonts, images, and any entrance animation (reduced motion keeps them short).
        await page.evaluate(async () => {
          document.activeElement?.blur?.();
          await document.fonts.ready;
          await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
        });
        // Nothing mid-move: a game marks a running animation (World Trader: the board's data-moving while a pawn walks,
        // the dice's data-rolling while they tumble); wait until no such mark is left.
        await page.waitForFunction(() => !document.querySelector('[data-testid="game-screen"] [data-moving], [data-testid="game-screen"] [data-rolling]'));
        await page.addStyleTag({ content: '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}' });
        await page.waitForTimeout(300);
        if (errors.length) throw new Error(errors.join(' | '));
        // A tall viewport, so nothing scrolls under the sticky top bar; a little margin around each part.
        const vw = page.viewportSize().width;
        const boxOf = async (sels) => {
          const boxes = [];
          for (const sel of sels) {
            const b = await page.locator(`[data-testid="game-screen"] ${sel}`).first().boundingBox();
            if (!b) throw new Error(`nothing to capture at ${sel}`);
            boxes.push(b);
          }
          const pad = 4;
          const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
          const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
          const right = Math.min(vw, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
          const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + pad;
          return { x, y, width: right - x, height: bottom - y };
        };
        const groups = scene.parts ? scene.parts.map((p) => [p]) : [scene.clip ? [scene.clip].flat() : ['']];
        const pngs = [];
        for (const g of groups) {
          const clip = g[0] === '' ? await page.evaluate(paintedBox) : await boxOf(g);
          pngs.push((await page.screenshot({ animations: 'disabled', clip })).toString('base64'));
        }
        // Chrome stacks the parts (a gap of the page colour between them), adds an even margin all round (a crop at the
        // screen's edge would otherwise touch the frame) and encodes the WebP: no image tool to install.
        const out = await page.evaluate(
          async ([list, q, gap, margin]) => {
            const imgs = await Promise.all(list.map(async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())));
            const c = document.createElement('canvas');
            c.width = Math.max(...imgs.map((i) => i.width)) + 2 * margin;
            c.height = imgs.reduce((h, i) => h + i.height, 0) + gap * (imgs.length - 1) + 2 * margin;
            const g = c.getContext('2d');
            g.fillStyle = getComputedStyle(document.body).backgroundColor;
            g.fillRect(0, 0, c.width, c.height);
            let y = margin;
            for (const i of imgs) {
              g.drawImage(i, margin, y);
              y += i.height + gap;
            }
            const img = { width: c.width, height: c.height };
            const blob = await new Promise((r) => c.toBlob(r, 'image/webp', q));
            const bytes = new Uint8Array(await blob.arrayBuffer());
            let s = '';
            for (const x of bytes) s += String.fromCharCode(x);
            return { data: btoa(s), w: img.width, h: img.height };
          },
          [pngs, QUALITY, Math.round(12 * SCALE), Math.round(8 * SCALE)],
        );
        const buf = Buffer.from(out.data, 'base64');
        writeFileSync(`${dir}${name}.webp`, buf);
        index.push({ name, w: out.w, h: out.h });
        console.log(`${id}/${name}.webp  ${out.w}×${out.h}  ${(buf.length / 1024).toFixed(1)} KB`);
      } catch (e) {
        failed++;
        console.error(`FAIL ${id}/${name}: ${e.message ?? e}`);
      } finally {
        await ctx?.close();
      }
    }
  }
  // A complete run replaces the game's pictures: old ones no scene made any more go. A run with failures keeps them all.
  if (full && failed === failedBefore) {
    const keep = new Set(index.map((s) => `${s.name}.webp`));
    for (const f of readdirSync(dir)) if (f.endsWith('.webp') && !keep.has(f)) rmSync(`${dir}${f}`);
  }
  writeIndex(dir, full && failed === failedBefore ? index : merge(dir, index));
}
await browser.close();
server.kill();
console.log('\nThe shots/index.ts files are generated; commit them with the pictures.');
process.exit(failed ? 1 : 0);

/**
 * The whole screen, down to the last thing the game draws. The screen is a size container that fills the column
 * (src/ui/styles.css, .table-main > .screen), so in the tall viewport its own box runs far below the game: stop at
 * the lowest element that paints something (a background, border, shadow, image, or its own text). Runs in the page.
 */
function paintedBox() {
  const screen = document.querySelector('[data-testid="game-screen"]');
  const s = screen.getBoundingClientRect();
  let bottom = s.top;
  for (const el of screen.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.top >= s.bottom) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'contents') continue;
    const paints =
      cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
      cs.backgroundImage !== 'none' ||
      cs.boxShadow !== 'none' ||
      ['Top', 'Bottom', 'Left', 'Right'].some((k) => parseFloat(cs[`border${k}Width`]) > 0 && cs[`border${k}Style`] !== 'none') ||
      el instanceof SVGSVGElement ||
      ['IMG', 'CANVAS', 'VIDEO', 'INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (paints) bottom = Math.max(bottom, r.bottom);
  }
  const pad = 4;
  return { x: s.x, y: s.y, width: s.width, height: Math.min(s.bottom, bottom + pad) - s.y };
}

/** A partial run (ONLY=… or SHOT_LANGS=…): keep the other pictures' entries of the existing list. */
function merge(dir, index) {
  const old = existsSync(`${dir}index.ts`) ? readFileSync(`${dir}index.ts`, 'utf8') : '';
  const kept = [...old.matchAll(/'([^']+)': \{ src: \w+, w: (\d+), h: (\d+) \}/g)].map((m) => ({ name: m[1], w: Number(m[2]), h: Number(m[3]) }));
  const fresh = new Set(index.map((s) => s.name));
  return [...kept.filter((s) => !fresh.has(s.name)), ...index];
}

/** shots/index.ts: every picture's URL (through the bundler, so it gets a hashed file name) and size. */
function writeIndex(dir, index) {
  const v = (n) => `s_${n.replace(/[^a-z0-9]/gi, '_')}`;
  const lines = [
    '// Generated by scripts/rule-shots.mjs from scenes.ts. Do not edit; rerun the script.',
    "import type { Shots } from '../../../ui/RuleShot.tsx';",
    ...index.map((s) => `import ${v(s.name)} from './${s.name}.webp';`),
    '',
    'export const shots: Shots = {',
    ...index.map((s) => `  '${s.name}': { src: ${v(s.name)}, w: ${s.w}, h: ${s.h} },`),
    '};',
    '',
  ];
  writeFileSync(`${dir}index.ts`, lines.join('\n'));
}
