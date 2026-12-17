/**
 * The play screen fits the window: for every game and every must-fit window size the page itself
 * never scrolls (neither way), the table's main column does not overflow, and the game's main action
 * button and the turn line are inside the window, clear of the messenger's dock. Run inside
 * scripts/e2e.mjs, or alone with screenshots of every size: node scripts/fit.mjs [game ...]
 *
 * One room per game: the host, a friend (so the messenger dock is on screen) who then drops and is
 * played by the computer, and computer players. Once the game waits for the host, nothing moves
 * (no turn timer), so the same moment is measured at every size by resizing the window.
 */

import { existsSync, readdirSync } from 'node:fs';
import { OUT } from './lib.mjs';

/** The window sizes a laptop or desktop must fit with no scrolling. */
export const MUST_FIT = [
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];
/** A phone held upright: the turn line and the action buttons must be on screen without scrolling. */
export const PHONE = { width: 390, height: 844 };

/**
 * A game opts in with src/games/<id>/fit.mjs, default-exporting its seats and the buttons that are
 * its "main action" while the game waits for the host (the first one on screen counts):
 *   export default { players: 4, actions: ['nt-take', 'nt-pass'] };
 * Games whose play begins with everyone choosing at once are measured at that moment.
 */
const gamesDir = new URL('../../src/games/', import.meta.url);
export const fitGames = () => readdirSync(gamesDir).filter((id) => existsSync(new URL(`${id}/fit.mjs`, gamesDir))).sort();
export const loadSpec = async (id) => (await import(new URL(`${id}/fit.mjs`, gamesDir).href)).default;

/** What the page looks like right now: overflow of the document and of the table's main column, and where the action is. */
function measure(actions) {
  const doc = document.scrollingElement;
  const main = document.querySelector('.table-main');
  const screen = document.querySelector('[data-testid="game-screen"]');
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const inView = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const inside = r.top >= 0 && r.left >= 0 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5;
    // Not under the dock or anything else fixed on top: the middle of it hits the element itself.
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { inside, clear: !!hit && (el === hit || el.contains(hit)), top: Math.round(r.top), bottom: Math.round(r.bottom) };
  };
  let action = null;
  for (const id of actions) {
    const el = document.querySelector(`[data-testid="${id}"]`);
    const at = inView(el);
    if (at) {
      action = { id, ...at };
      break;
    }
  }
  return {
    docX: doc.scrollWidth - doc.clientWidth,
    docY: doc.scrollHeight - doc.clientHeight,
    mainY: main ? main.scrollHeight - main.clientHeight : 0,
    mainX: main ? main.scrollWidth - main.clientWidth : 0,
    screenY: screen ? screen.scrollHeight - screen.clientHeight : 0,
    screenX: screen ? screen.scrollWidth - screen.clientWidth : 0,
    status: inView(document.querySelector('[data-testid="status"]')),
    dock: !!document.querySelector('[data-testid="dm-dock"]'),
    action,
  };
}

/** Play `id` to the host's first decision, then measure it at each size. Returns rows for the report. */
export async function fitGame(t, id, { sizes = MUST_FIT, phone = PHONE, shotDir = null } = {}) {
  const spec = await loadSpec(id);
  const host = await t.player(`Fit-${id}`);
  const friend = await t.player('Friend');
  const code = await t.openRoom(host, id);
  await t.joinByLink(friend, code);
  await host.page.click(`[data-testid="lobby-count-${spec.players}"]`);
  await t.setBox(host.page, '[data-testid="lobby-bots"]', true);
  // The lobby: no page scroll on a laptop or desktop; the start button in view there and on a phone.
  const lobby = [];
  for (const size of [...sizes, phone]) {
    await host.page.setViewportSize(size);
    await host.page.waitForTimeout(150);
    const m = await host.page.evaluate(measure, ['lobby-start']);
    const isPhone = size === phone;
    const fits = m.docX <= 0 && !!m.action?.inside && !!m.action?.clear && (isPhone || m.docY <= 0);
    lobby.push({ id: `${id} lobby`, size: `${size.width}x${size.height}`, phone: isPhone, fits, ...m });
    if (shotDir) await host.page.screenshot({ path: `${shotDir}${id}-lobby-${size.width}x${size.height}.png` });
  }
  await host.page.setViewportSize(sizes[0]);
  await host.page.click('[data-testid="lobby-start"]');
  await friend.page.waitForSelector('[data-testid="game-screen"]');
  // The friend drops: the computer plays their seat once their wait runs out (the dock still lists them).
  await friend.page.close();
  const sel = spec.actions.map((a) => `[data-testid="${a}"]`).join(', ');
  await host.page.waitForFunction(
    (s) => [...document.querySelectorAll(s)].some((el) => el.getBoundingClientRect().width > 0) && document.querySelector('[data-testid="status"]')?.classList.contains('mine'),
    sel,
    { timeout: 60000 },
  ).catch(async (e) => {
    await host.page.screenshot({ path: `${OUT}fit-stuck-${id}.png` }).catch(() => {});
    throw new Error(`${id}: the game never waited for the host with an action on screen (${spec.actions.join(', ')}): ${e.message}`);
  });
  await host.page.waitForTimeout(600);
  const rows = [];
  for (const size of [...sizes, phone]) {
    await host.page.setViewportSize(size);
    await host.page.evaluate(() => window.scrollTo(0, 0));
    await host.page.waitForTimeout(250);
    const m = await host.page.evaluate(measure, spec.actions);
    const isPhone = size === phone;
    const fits = isPhone
      ? !!m.action?.inside && !!m.action?.clear && !!m.status?.inside && m.docX <= 0
      : m.docX <= 0 && m.docY <= 0 && m.mainY <= 1 && m.mainX <= 1 && m.screenY <= 1 && m.screenX <= 1 && !!m.action?.inside && !!m.action?.clear && !!m.status?.inside;
    rows.push({ id, size: `${size.width}x${size.height}`, phone: isPhone, fits, ...m });
    if (shotDir) await host.page.screenshot({ path: `${shotDir}${id}-play-${size.width}x${size.height}.png` });
  }
  await host.ctx.close();
  await friend.ctx.close().catch(() => {});
  return { rows, lobby };
}

const describe = (r) =>
  `${r.id} ${r.size}: page scroll ${r.docX}/${r.docY}px, table column overflow ${r.mainY}px, game screen overflow ${r.screenY}/${r.screenX}px, action ${r.action ? `${r.action.id} ${r.action.top}-${r.action.bottom}${r.action.inside ? '' : ' OUTSIDE'}${r.action.clear ? '' : ' COVERED'}` : 'none on screen'}${r.status?.inside ? '' : ', turn line off screen'}`;

/** The e2e check: every game at every must-fit size, and the phone. */
export default async function fit(t, ids = fitGames()) {
  for (const id of ids) {
    const { rows, lobby } = await fitGame(t, id);
    for (const r of rows) t.check(r.fits, `fits the window: ${describe(r)}`);
    // On a phone the lobby scrolls (seats, options, chat), but the start button stays in view.
    for (const r of lobby) t.check(r.fits, `the lobby fits the window${r.phone ? ' (phone: the start button in view)' : ''}: ${describe(r)}`);
  }
}

export { describe };
