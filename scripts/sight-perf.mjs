/**
 * World Trader arrival photo, frame cost: plays a 5-seat game (one browser player, four computer players at
 * the host's real pace) and measures the frames around each arrival card. For each card: the dropped frames
 * and the longest task / animation frame in the 1.5 s from 0.5 s before the card appears to 1 s after.
 * Not a pass/fail check; a measuring tool. Run on the arm64 node after `npm run build`:
 *   node scripts/sight-perf.mjs [--cards 12] [--cpu 4] [--port 5391] [--trace out.json] [--headed]
 */
import { writeFileSync } from 'node:fs';
import { makeContext, startHost } from './e2e/lib.mjs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const CARDS = Number(arg('cards', 12));
const CPU = Number(arg('cpu', 1));
const PORT = Number(arg('port', 5391));
const TRACE = arg('trace', '');
const HEADED = process.argv.includes('--headed');

const host = await startHost({ port: PORT, env: { BOREDGAME_BOT_DELAY_MS: '900', BOREDGAME_STEP_SCALE: '1', BOREDGAME_AWAY_SEC: '60' } });
const t = await makeContext({ base: host.base, headless: !HEADED });
try {
  // A desktop browser on a Mac: a retina screen (two device pixels per CSS pixel).
  const p = await t.player('Ana', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await p.ctx.addInitScript(() => {
    // Frames: every rAF callback time. Long tasks and long animation frames (with script attribution).
    const w = window;
    w.__perf = { frames: [], tasks: [], loafs: [], cards: [] };
    const tick = (ts) => {
      w.__perf.frames.push(ts);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__perf.tasks.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true });
    } catch {}
    try {
      new PerformanceObserver((l) =>
        l.getEntries().forEach((e) =>
          w.__perf.loafs.push({
            start: e.startTime,
            dur: e.duration,
            block: e.blockingDuration,
            render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0,
            style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
            scripts: e.scripts.map((s) => `${s.invoker}|${s.sourceFunctionName}|${Math.round(s.duration)}|fl${Math.round(s.forcedStyleAndLayoutDuration)}`),
          }),
        ),
      ).observe({ type: 'long-animation-frame', buffered: true });
    } catch {}
    new MutationObserver(() => {
      const el = document.querySelector('[data-testid="mb-sight"]');
      if (el && !el.__seen) {
        el.__seen = true;
        const img = el.querySelector('img');
        w.__perf.cards.push({ at: performance.now(), file: el.dataset.file, complete: !!img?.complete });
        performance.mark(`sight:${el.dataset.file}`);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const code = await t.openRoom(p, 'marble');
  await p.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(p.page, '[data-testid="lobby-bots"]', true);
  await p.page.click('[data-testid="lobby-start"]');
  await p.page.waitForSelector('[data-testid="mb"]');
  const cdp = await p.ctx.newCDPSession(p.page);
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  if (TRACE) await p.ctx.browser().startTracing(p.page, { path: TRACE, screenshots: false, categories: ['benchmark', 'rail', 'devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing', 'loading', 'v8.execute', 'cc', 'gpu', 'disabled-by-default-v8.cpu_profiler', ...(process.argv.includes('--deep') ? ['blink', 'fonts', 'disabled-by-default-blink.debug.layout', 'blink.debug'] : [])] });
  console.log(`room ${code}, cpu x${CPU}, waiting for ${CARDS} cards`);

  const click = async (id) => {
    const el = await p.page.$(`[data-testid="${id}"]:not([disabled])`);
    if (!el) return false;
    await el.click().catch(() => {});
    return true;
  };
  const deadline = Date.now() + 15 * 60 * 1000;
  let n = 0;
  while (Date.now() < deadline) {
    n = await p.page.evaluate(() => window.__perf.cards.length);
    if (n >= CARDS) break;
    if (await p.page.$('[data-testid="results"]')) {
      console.log('game over');
      break;
    }
    // My own turn, the simplest way through: decline, pay, roll, buy, end.
    for (const id of ['mb-decline', 'mb-pay', 'mb-bankrupt', 'mb-roll', 'mb-buy', 'mb-skip', 'mb-end']) if (await click(id)) break;
    const choice = await p.page.$('[data-testid^="mb-choose-"]:not([disabled])');
    if (choice) await choice.click().catch(() => {});
    if (await p.page.$('[data-testid="mb-fly"]')) {
      await p.page.click('[data-testid="mb-cell-0"]').catch(() => {});
      await click('mb-fly');
    }
    await p.page.waitForTimeout(400);
  }
  console.log(`loop ended with ${n} cards after ${Math.round((Date.now() - deadline) / 1000 + 900)} s`);
  await p.page.waitForTimeout(1500);
  if (TRACE) await p.ctx.browser().stopTracing();
  const perf = await p.page.evaluate(() => window.__perf);
  const rows = perf.cards.map((c, i) => {
    const a = c.at - 500;
    const b = c.at + 1000;
    const fr = perf.frames.filter((f) => f >= a && f <= b);
    let dropped = 0;
    let worst = 0;
    for (let k = 1; k < fr.length; k++) {
      const gap = fr[k] - fr[k - 1];
      worst = Math.max(worst, gap);
      dropped += Math.max(0, Math.round(gap / 16.67) - 1);
    }
    const inWin = (s, d) => s + d >= a && s <= b;
    const task = Math.max(0, ...perf.tasks.filter(([s, d]) => inWin(s, d)).map(([, d]) => d));
    const loafs = perf.loafs.filter((l) => inWin(l.start, l.dur));
    const loaf = loafs.reduce((m, l) => (l.dur > (m?.dur ?? 0) ? l : m), null);
    return {
      i,
      file: c.file,
      first: i === 0,
      repeatFile: perf.cards.slice(0, i).some((d) => d.file === c.file),
      imgComplete: c.complete,
      frames: fr.length,
      dropped,
      worstGap: Math.round(worst),
      longestTask: Math.round(task),
      loaf: loaf ? { at: Math.round(loaf.start - c.at), dur: Math.round(loaf.dur), render: Math.round(loaf.render), style: Math.round(loaf.style), scripts: loaf.scripts.slice(0, 4) } : null,
    };
  });
  console.log(JSON.stringify(rows, null, 1));
  const later = rows.slice(1);
  const avg = (xs) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : 0);
  const summary = {
    cpu: CPU,
    cards: rows.length,
    first: rows[0] && { dropped: rows[0].dropped, longestTask: rows[0].longestTask, worstGap: rows[0].worstGap },
    later: { droppedAvg: avg(later.map((r) => r.dropped)), droppedMax: Math.max(0, ...later.map((r) => r.dropped)), longestTaskMax: Math.max(0, ...later.map((r) => r.longestTask)), worstGapMax: Math.max(0, ...later.map((r) => r.worstGap)) },
  };
  console.log('SUMMARY', JSON.stringify(summary));
  writeFileSync(arg('out', '/dev/null'), JSON.stringify({ summary, rows }, null, 1));
} finally {
  await t.close().catch(() => {});
  await host.stop();
}
