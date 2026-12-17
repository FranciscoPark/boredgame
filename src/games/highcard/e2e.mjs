/**
 * High card (dev sample), full game in the browser: four friends on separate devices plus one computer
 * player, hidden hands checked on the wire, chat, a player who drops mid-game (the computer picks for
 * them once their wait runs out, then the host hands the seat over and they take it back), a seat taken
 * back on another device with the PIN, the results and a rematch.
 * Run with: npm run build && npm run e2e -- highcard
 */

/**
 * Host timing for this check (scripts/e2e.mjs restarts the host with it; server env only, never set by a
 * normal host): an away player's wait is 1.5 s (3 s in the other checks, 20 in a real game). The check
 * plays through several of the away player's decisions, each one waiting that long; it checks that the
 * computer steps in, not how long the wait is (No Thanks and the shell checks watch the countdown).
 */
export const hostEnv = { BOREDGAME_AWAY_SEC: '1.5' };
const enabledCard = '[data-testid^="hc-card-"]:not([disabled])';

export default async function highcard(t) {
  const [ana, bo, cy, di] = await Promise.all(['Ana', 'Bo', 'Cy', 'Di'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'highcard');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await t.joinByLink(di, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 4);
  t.check(true, 'three friends joined (link, main-page code, link)');
  t.check(!(await bo.page.$('[data-testid="lobby-start"]')) && (await bo.page.isVisible('[data-testid="lobby-wait"]')), 'only the host can start');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="hc-tricks-5"]');
  await bo.page.fill('[data-testid="chat-input"]', 'hello table');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await cy.page.waitForSelector('[data-testid="chat-line"]:has-text("hello table")');
  t.check(true, 'chat reaches the other players');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy, di]) await p.page.waitForSelector('[data-testid="hc"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (four friends and a computer player)');
  // The room drew the play order: seats follow it, not the join order, and everyone is told.
  const seatOf = (p) => t.lastRoom(p).you;
  const named = (p) => t.lastRoom(p).seats.map((s) => s.name);
  const strip = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(strip.join() === [0, 1, 2, 3, 4].map((i) => `table-seat-${i}`).join(), 'the seat strip lists the table in play order');
  t.check([ana, bo, cy, di].every((p) => named(p)[seatOf(p)] === p.name), `everyone sits under their own name in the drawn order (${named(ana).join(' → ')})`);
  const stripNames = () => ana.page.$$eval('[data-testid="seat-strip"] .seat-name', (els) => els.map((e) => e.firstChild?.textContent ?? ''));
  t.check((await stripNames()).join() === named(ana).join(), `the seat strip names the table in the drawn order (${named(ana).join(' → ')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no separate notice about the drawn order');

  // Hidden hands: each browser only ever receives its own hand.
  const hands = [ana, bo, cy, di].map((p) => t.lastRoom(p).game.hand);
  t.check(hands.every((h) => h.length === 5), 'everyone holds five cards');
  let leaked = false;
  for (const [i, p] of [ana, bo, cy, di].entries()) {
    const all = p.frames.join('\n');
    for (const [j, h] of hands.entries()) if (i !== j && all.includes(`"hand":${JSON.stringify(h)}`)) leaked = true;
  }
  t.check(!leaked, 'no browser received another player\'s hand');
  await t.shot(ana, 'highcard-table');

  // A pick stays secret until everyone has picked.
  await ana.page.click(enabledCard);
  await bo.page.waitForFunction((s) => document.querySelector(`[data-testid="hc-seat-${s}"] [role="img"]`)?.getAttribute('aria-label') !== null, seatOf(ana));
  const boView = t.lastRoom(bo).game;
  t.check(boView.picked[seatOf(ana)] === true && boView.shown === null && boView.myPick === null, 'the others see that Ana picked, not what');

  const pickAll = async (players) => {
    for (const p of players) if (p.page && !p.page.isClosed() && (await p.page.$(enabledCard))) await p.page.click(enabledCard).catch(() => {});
  };
  await pickAll([bo, cy, di]);
  await ana.page.waitForFunction(() => document.querySelector('[data-testid="hc"]').dataset.trick === '1', null, { timeout: 15000 });
  t.check(true, 'trick 1 revealed and scored');

  // Di drops mid-game. The others pick; after the away wait the computer picks for Di.
  const diSeat = seatOf(di);
  await di.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${diSeat}"]`);
  t.check(true, 'the table shows Di as away');
  await pickAll([ana, bo, cy]);
  await ana.page.waitForSelector(`[data-testid="countdown-${diSeat}"]`);
  t.check(true, 'a countdown runs for the away player');
  await ana.page.waitForFunction(() => document.querySelector('[data-testid="hc"]').dataset.trick === '2', null, { timeout: 20000 });
  t.check(true, 'the computer picked for Di when the wait ran out; the trick went on');

  // The host hands Di's seat to the computer; Di comes back on the same device and takes it back.
  await ana.page.click(`[data-testid="bot-seat-${diSeat}"]`);
  await ana.page.waitForSelector(`[data-testid="botctl-${diSeat}"]`);
  t.check(true, 'the host handed the away seat to the computer');
  di.attach(await di.ctx.newPage());
  await di.page.goto(`${t.base}/?room=${code}`);
  await di.page.waitForSelector('[data-testid="reclaim"]');
  t.check(true, 'Di rejoined the same seat from the room link (no name or PIN needed)');
  await di.page.click('[data-testid="reclaim"]');
  await ana.page.waitForSelector(`[data-testid="botctl-${diSeat}"]`, { state: 'detached' });
  t.check(true, 'Di took the seat back');

  // Cy moves to another device with name + PIN; the old window is told.
  await cy.page.click('[data-testid="open-menu"]');
  const pin = (await cy.page.textContent('[data-testid="menu-pin"]')).trim();
  await cy.page.click('[data-testid="drawer-close"]');
  const phone = await t.player('Cy', { viewport: { width: 390, height: 800 } });
  await phone.page.goto(`${t.base}/?room=${code}`);
  await phone.page.fill('[data-testid="name"]', 'Cy');
  await phone.page.fill('[data-testid="room-pin"]', pin);
  await phone.page.click('[data-testid="join-room"]');
  await phone.page.waitForSelector('[data-testid="hc"]');
  await cy.page.waitForSelector('[data-testid="fatal"]');
  t.check(JSON.stringify(t.lastRoom(phone).game.hand) === JSON.stringify(t.lastRoom(cy).game.hand), 'Cy took the seat on a phone with name + PIN, same hand');
  await t.shot(phone, 'highcard-phone');

  // Rules from inside the game.
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  // Play out the rest.
  const players = [ana, bo, phone, di];
  const end = Date.now() + 60000;
  while (!(await ana.page.$('[data-testid="results"]'))) {
    if (Date.now() > end) break;
    await pickAll(players);
    await ana.page.waitForTimeout(200);
  }
  t.check(await ana.page.isVisible('[data-testid="results"]'), 'the game reaches the results');
  for (const p of [bo, phone, di]) await p.page.waitForSelector('[data-testid="results"]');
  const result = t.lastRoom(ana).result;
  t.check(result.standings.length === 5 && result.standings[0].rank === 1, 'everyone is ranked, a winner first');
  const points = t.lastRoom(ana).game.points;
  t.check(points.reduce((a, b) => a + b, 0) === 5, 'five tricks, five points handed out');
  const heading = await ana.page.textContent('#results-head');
  t.check(/wins!|Shared win/.test(heading), `results heading: ${heading}`);
  await t.shot(ana, 'highcard-results');

  // Rematch: same seats, a new deal.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.waitForSelector(`[data-testid="table-seat-${seatOf(bo)}"] .chip.good`);
  t.check(true, 'a player marks ready for another game');
  const tally = JSON.stringify(t.lastRoom(ana).tally);
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="hc"][data-trick="0"]');
  t.check(t.lastRoom(bo).gameNo === 2 && t.lastRoom(bo).phase === 'playing', 'the host started a rematch for everyone');
  // The rematch drew its own order; each person is still themselves (seat, host, wins).
  t.check([ana, bo, phone, di].every((p) => named(p)[seatOf(p)] === (p === phone ? 'Cy' : p.name)), `after the rematch everyone sits under their own name (${named(ana).join(' → ')})`);
  t.check(t.lastRoom(ana).hostSeat === seatOf(ana) && JSON.stringify(t.lastRoom(ana).tally) === tally, 'the host is still Ana and the win tally is unchanged');
  await ana.page.waitForFunction((names) => [...document.querySelectorAll('[data-testid="seat-strip"] .seat-name')].map((e) => e.firstChild?.textContent ?? '').join() === names, named(ana).join(), { timeout: 5000 }).catch(() => {});
  t.check((await stripNames()).join() === named(ana).join() && !(await ana.page.$('[data-testid="order-notice"]')), 'after the rematch the seat strip shows its new order, with no notice');

  const errors = [ana, bo, cy, di, phone].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
