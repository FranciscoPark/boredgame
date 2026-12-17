/**
 * Browser checks: the shared shell (main page, rulebook, themes, languages, spectators, messenger, turn cue)
 * and each game's own full-game check (src/games/<id>/e2e.mjs), against a real host.
 *   npm run build && npm run e2e                      every group, one after another, on one host
 *   npm run build && npm run e2e -- <group>...        only those groups: a game id, or `shell`
 *   npm run build && npm run e2e -- --parallel[=N]    every group (or the named ones) in its own process,
 *                                                     host and Chrome, N at a time (scripts/e2e/parallel.mjs)
 * The host listens on E2E_PORT (default 5188); parallel runs count up from it.
 * Expects Google Chrome installed. Screenshots go to ./screenshots/e2e-*.png
 */
import { pathToFileURL } from 'node:url';
import { gameGroups, gamesDir, groups } from './e2e/groups.mjs';
import { makeContext, startHost } from './e2e/lib.mjs';
import fit, { fitGames } from './e2e/fit.mjs';
import messenger from './e2e/messenger.mjs';
import spectators from './e2e/spectator.mjs';
import turnCue from './e2e/turncue.mjs';

// `--parallel 3` works like `--parallel=3`.
const args = process.argv.slice(2).flatMap((a, i, all) => (/^\d+$/.test(a) && all[i - 1] === '--parallel' ? [] : a === '--parallel' && /^\d+$/.test(all[i + 1] ?? '') ? [`--parallel=${all[i + 1]}`] : [a]));
const named = args.filter((a) => !a.startsWith('--'));
const unknown = named.filter((g) => !groups().includes(g));
if (unknown.length) {
  console.error(`No such group: ${unknown.join(', ')} (groups: ${groups().join(', ')}; a game needs src/games/<id>/e2e.mjs)`);
  process.exit(2);
}
const selected = named.length ? named : groups();
const parallel = args.find((a) => a === '--parallel' || a.startsWith('--parallel='));
if (parallel) {
  const { runParallel } = await import('./e2e/parallel.mjs');
  process.exit(await runParallel(selected, parallel.split('=')[1]));
}
const shell = selected.includes('shell');
const games = gameGroups().filter((id) => selected.includes(id));
const PORT = Number(process.env.E2E_PORT) || 5188;

// Each game's own check, loaded up front: a game may ask for its own host timing (`export const hostEnv`).
const mods = new Map();
for (const id of games) mods.set(id, await import(pathToFileURL(`${gamesDir}${id}/e2e.mjs`).href));
const same = (a, b) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
// The host starts with a game's timing when that game runs alone (one CI job per game), else the default.
let hostEnv = !shell && games.length === 1 ? mods.get(games[0]).hostEnv : undefined;
const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
// The host and Chrome start at the same time.
let [host, t] = await Promise.all([
  startHost({ port: PORT, env: hostEnv }).then((h) => (console.log(`host listening after ${since()}`), h)),
  makeContext({ base: `http://localhost:${PORT}`, headless: process.env.HEADED !== '1' }).then((c) => (console.log(`Chrome ready after ${since()}`), c)),
]);
/** Restart the host on the same port with this timing, if it runs with another one. */
async function useHostEnv(env) {
  if (same(env, hostEnv)) return;
  await host.stop();
  host = await startHost({ port: PORT, env });
  hostEnv = env;
}
process.on('unhandledRejection', async (e) => {
  console.error(e);
  await host.stop();
  process.exit(1);
});

/* ---------------------------------------------------------------- the shell */
if (shell) {
  // A first-time visitor whose browser asks for English still gets Korean: Korean is the default.
  const p = await t.player('Visitor', { fresh: true });
  const { page } = p;
  await page.goto(t.base);
  await page.waitForSelector('[data-testid="shelf"]');
  t.check((await page.evaluate(() => [navigator.language, localStorage.getItem('boredgame.lang')])).join() === 'en-US,', 'a first visit: an English browser, no language saved');
  t.check((await page.textContent('h1')).includes('오늘') && (await page.evaluate(() => document.documentElement.lang)) === 'ko', 'a first visit is in Korean (main page, html lang="ko")');
  const langOrder = await page.$$eval('[data-testid^="lang-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(langOrder.join() === 'lang-ko,lang-en' && (await page.getAttribute('[data-testid="lang-ko"]', 'aria-checked')) === 'true', `the switcher lists Korean first, and Korean is on (${langOrder.join(', ')})`);
  const factsKo = await page.textContent('[data-testid="game-sixnimmt"]');
  t.check(/\d+~\d+명/.test(factsKo) && /\d+~\d+분/.test(factsKo), 'a card shows player count and play time in Korean');
  await page.click('[data-testid="rules-sixnimmt"]');
  await page.waitForSelector('[data-testid="rulebook"]');
  t.check((await page.title()) === '젝스님트 규칙 | boredgame', `the rulebook tab is titled in Korean (${await page.title()})`);
  await page.goto(`${t.base}/?lang=en`);
  await page.waitForSelector('[data-testid="shelf"]');
  t.check((await page.evaluate(() => [document.documentElement.lang, localStorage.getItem('boredgame.lang')])).join() === 'en,', '?lang=en shows English for that tab without saving it');
  await page.goto(t.base);
  await page.waitForSelector('[data-testid="shelf"]');
  t.check((await page.evaluate(() => document.documentElement.lang)) === 'ko', 'without ?lang= the next visit is Korean again');

  const cards = await page.$$eval('[data-testid^="game-"]', (els) => els.map((e) => ({ id: e.dataset.testid.slice(5), status: e.dataset.status })));
  t.check(cards.length === 7, `main page lists the seven games (got ${cards.map((c) => c.id).join(', ')})`);
  t.check(
    ['sixnimmt', 'nothanks', 'skull', 'justone', 'dalmuti', 'avalon', 'marble'].every((id, i) => cards[i]?.id === id),
    'in the owner\'s order: 6 nimmt, No Thanks, Skull, Just One, Dalmuti, Avalon, the trading game',
  );
  const soon = await page.$$eval('[data-testid^="soon-"]', (els) => els.length);
  t.check(soon === cards.filter((c) => c.status === 'soon').length, `games without a screen show "coming soon" (${soon})`);
  t.check(!(await page.$('[data-testid="game-highcard"]')), 'the dev sample is not listed without ?dev=1');

  // Language and theme: switched on the main page, kept on this device.
  await page.click('[data-testid="lang-en"]');
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  t.check((await page.textContent('h1')).includes('play'), `English once picked (${await page.textContent('h1')})`);
  const facts = await page.textContent(`[data-testid="game-${cards[0].id}"]`);
  t.check(/\d+( to \d+)? players/.test(facts) && /\d+( to \d+)? min/.test(facts), 'a card shows player count and play time');
  await page.reload();
  await page.waitForSelector('[data-testid="shelf"]');
  t.check((await page.evaluate(() => [document.documentElement.lang, localStorage.getItem('boredgame.lang')])).join() === 'en,en', 'the English choice is remembered on this device');
  await page.click('[data-testid="lang-ko"]');
  await page.waitForFunction(() => document.documentElement.lang === 'ko');
  for (const theme of ['arcade', 'rulebook', 'paper']) {
    await page.click(`[data-testid="theme-${theme}"]`);
    const applied = await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]);
    t.check(applied[0] === theme, `theme ${theme} applies`);
  }
  await page.click('[data-testid="theme-arcade"]');
  await page.reload();
  await page.waitForSelector('[data-testid="shelf"]');
  t.check((await page.evaluate(() => document.documentElement.dataset.theme)) === 'arcade' && (await page.evaluate(() => document.documentElement.lang)) === 'ko', 'theme and language survive a reload');
  const fonts = await page.evaluate(() => [...new Set([...document.querySelectorAll('h1, button, p')].map((e) => getComputedStyle(e).fontFamily.split(',')[0]))]);
  t.check(fonts.some((f) => /Bungee/.test(f)) && fonts.some((f) => /Chivo/.test(f)), `arcade paints its own faces (${fonts.join(', ')})`);
  const figures = await page.evaluate(async () => {
    await document.fonts.load("700 16px 'Arcade Figures'", '1,480');
    return [getComputedStyle(document.documentElement).getPropertyValue('--font-figure'), document.fonts.check("700 16px 'Arcade Figures'", '1,480')];
  });
  t.check(/Arcade Figures/.test(figures[0]) && figures[1], `arcade sets figures in its clear pixel face (${figures[0].trim()})`);
  await page.click('[data-testid="theme-paper"]');
  await page.click('[data-testid="lang-en"]');

  // A wrong code is caught before any connection; an unknown room says so.
  await page.fill('[data-testid="home-code"]', '!!');
  await page.click('[data-testid="home-join"]');
  t.check(await page.isVisible('text=Enter the room code'), 'main page rejects a malformed code');
  await page.fill('[data-testid="home-code"]', 'ZZZZZ');
  await page.click('[data-testid="home-join"]');
  await page.fill('[data-testid="name"]', 'Visitor');
  await page.click('[data-testid="join-room"]');
  await page.waitForSelector('[data-testid="fatal"]');
  t.check((await page.textContent('[data-testid="fatal"]')).includes('No room with that code'), 'an unknown room code ends in a clear message');

  // Every 'ready' game's rulebook opens from the main page with the required sections.
  await page.goto(`${t.base}/?dev=1`);
  const ready = await page.$$eval('[data-testid^="rules-"]', (els) => els.map((e) => e.dataset.testid.slice(6)));
  for (const id of ready) {
    await page.goto(`${t.base}/?dev=1`);
    await page.click(`[data-testid="rules-${id}"]`);
    await page.waitForSelector('[data-testid="rulebook"]');
    const sections = await page.$$eval('[data-testid^="rules-"]', (els) => els.map((e) => e.dataset.testid.slice(6)));
    t.check(['setup', 'turn', 'scoring', 'example', 'controls'].every((s) => sections.includes(s)), `${id}: rulebook from the main page has setup, turn, scoring, example and controls`);
  }
  // A game that is not ready cannot be opened by URL either (checked while any game is still coming soon).
  const soonGame = cards.find((c) => c.status === 'soon');
  if (soonGame) {
    await page.goto(`${t.base}/?game=${soonGame.id}`);
    await page.waitForSelector('[data-testid="enter-soon"]');
    t.check(!(await page.$('[data-testid="create-room"]')), `a coming-soon game (${soonGame.id}) offers no room by URL`);
  } else console.log('SKIP coming-soon URL check: every game is ready');
  // An unknown game id is never offered a room either.
  await page.goto(`${t.base}/?game=nosuchgame`);
  await page.waitForSelector('[data-testid="enter-soon"]');
  t.check(!(await page.$('[data-testid="create-room"]')), 'an unknown game offers no room by URL');

  // Back out of a room, pick the game again: the entry form shows, no second room opens by itself.
  await page.goto(`${t.base}/?dev=1`);
  await page.click('[data-testid="play-highcard"]');
  await page.fill('[data-testid="name"]', 'Visitor');
  await page.click('[data-testid="create-room"]');
  await page.waitForSelector('[data-testid="lobby"]');
  t.check(/[?&]room=[A-Z0-9]{5}/.test(page.url()) && /High card .* \| boredgame/.test(await page.title()), `the room has its own link and tab title (${await page.title()})`);
  await page.goBack();
  await page.waitForSelector('[data-testid="shelf"]');
  await page.click('[data-testid="play-highcard"]');
  await page.waitForSelector('[data-testid="enter"]');
  await page.waitForTimeout(500);
  t.check((await page.$('[data-testid="create-room"]')) && !(await page.$('[data-testid="lobby"]')), 'after Back, picking the game again asks first instead of opening another room');

  t.check(p.errors.length === 0, `no page errors on the shell${p.errors.length ? `: ${p.errors.join(' | ')}` : ''}`);
  await p.ctx.close();
}

/* ---------------------------------------------------------------- spectators (shell, on the dev sample) */
if (shell) await spectators(t).catch((e) => t.check(false, `spectators: e2e threw ${e.stack ?? e}`));

/* ---------------------------------------------------------------- the 1-to-1 messenger (shell, on the dev sample) */
if (shell) await messenger(t).catch((e) => t.check(false, `messenger: e2e threw ${e.stack ?? e}`));

/* ---------------------------------------------------------------- the your-turn cue (shell, on No Thanks) */
if (shell) await turnCue(t).catch((e) => t.check(false, `your-turn cue: e2e threw ${e.stack ?? e}`));

/* ---------------------------------------------------------------- the play screen fits the window (each game, every must-fit size) */
console.log('\n== fit ==');
for (const id of fitGames().filter((g) => games.includes(g))) await fit(t, [id]).catch((e) => t.check(false, `fit ${id}: threw ${e.stack ?? e}`));

/* ---------------------------------------------------------------- each game's own check */
for (const id of games) {
  console.log(`\n== ${id} ==`);
  const mod = mods.get(id);
  // The host restarts on the same port when this game asks for other timing than it runs with.
  await useHostEnv(mod.hostEnv);
  try {
    await mod.default(t, host);
  } catch (e) {
    t.check(false, `${id}: e2e threw ${e.stack ?? e}`);
  }
}

await t.close();
await host.stop();
const failed = t.results.filter((r) => !r.ok);
console.log(`\n${t.results.length - failed.length}/${t.results.length} checks passed.`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.msg}`);
  process.exit(1);
}
process.exit(0);
