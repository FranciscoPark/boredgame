/**
 * Skull, full game in the browser: three friends on separate devices plus two computer players (five at
 * the table, the owner's usual group). Every disc is placed, bid and flipped through the real buttons.
 * Checks on the wire that no browser ever receives another player's hidden discs, that the challenger's
 * own pile is turned over first, that a player who drops mid-game is covered by the computer and comes
 * back to the same seat, the results, a rematch and no page errors.
 * Run with: npm run build && npm run e2e -- skull
 */

/**
 * Host timing for this check (scripts/e2e.mjs restarts the host with it; server env only, never set by a
 * normal host): an away player's wait is 1.5 s (3 s in the other checks, 20 in a real game). The check
 * plays through several of the away player's decisions, each one waiting that long; it checks that the
 * computer steps in, not how long the wait is (No Thanks and the shell checks watch the countdown).
 */
export const hostEnv = { BOREDGAME_AWAY_SEC: '1.5' };

const has = async (page, sel) => !!(await page.$(sel));

/** One decision through the real UI, if this browser is being asked for one. */
async function decide(p, r) {
  const page = p.page;
  if (!page || page.isClosed()) return false;
  try {
    if (!(await has(page, '.sk-prompt.you'))) return false;
    const phase = await page.getAttribute('[data-testid="sk"]', 'data-phase');
    const round = Number(await page.getAttribute('[data-testid="sk"]', 'data-round'));
    if (phase === 'open') {
      // Bo hides the skull first in odd rounds, so somebody eventually finds one.
      const skull = p.name === 'Bo' && round % 2 === 1 && (await has(page, '[data-testid="sk-place-skull"]:not([disabled])'));
      await page.click(skull || !(await has(page, '[data-testid="sk-place-rose"]:not([disabled])')) ? '[data-testid="sk-place-skull"]' : '[data-testid="sk-place-rose"]');
    } else if (phase === 'place') {
      const canPlace = await has(page, '[data-testid="sk-place-rose"]:not([disabled])');
      if (canPlace && r() < 0.5) await page.click('[data-testid="sk-place-rose"]');
      else if (await has(page, '[data-testid="sk-bid-go"]')) await page.click('[data-testid="sk-bid-go"]');
      else await page.click('[data-testid="sk-place-skull"]');
    } else if (phase === 'bid') {
      if (r() < 0.3 && (await has(page, '[data-testid="sk-bid-go"]'))) await page.click('[data-testid="sk-bid-go"]');
      else await page.click('[data-testid="sk-pass"]');
    } else if (phase === 'flip') {
      await page.click('[data-testid^="sk-flip-"]');
    } else if (phase === 'lose') {
      await page.click('[data-testid^="sk-lose-"]:not([disabled])');
    } else if (phase === 'choose-start') {
      await page.click('[data-testid^="sk-start-"]');
    } else return false;
    return true;
  } catch {
    return false; // the view moved on between reading and clicking: try again next pass
  }
}

/** Every game view a browser received, with the parts it may legitimately see removed: no disc names may remain. */
function leakIn(p) {
  for (const f of p.frames) {
    const m = JSON.parse(f);
    if (m.t !== 'room' || !m.room.game) continue;
    const g = { ...m.room.game, mine: null, shown: null, last: null };
    const text = JSON.stringify(g);
    if (/"(rose|skull)"/.test(text) || text.includes('lostDisc') || text.includes('stacks')) return text;
  }
  return null;
}

export default async function skull(t) {
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'skull');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link, main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="sk-wins-2"]');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="sk"]');
  // The room draws a fresh play order at every start: seats are looked up from the person, never the join order.
  const seatOf = (p) => t.lastRoom(p).you;
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five at the table (three friends and two computer players)');
  const stripOrder = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(stripOrder.join(',') === [0, 1, 2, 3, 4].map((i) => `table-seat-${i}`).join(','), `the seat strip lists the players in play order (${stripOrder.join(',')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no notice about the drawn order: the seat strip shows it');
  const v0 = t.lastRoom(bo).game;
  t.check(v0.phase === 'open' && v0.mine.handRoses === 3 && v0.mine.handSkull && v0.discs.every((d) => d === 4), 'everyone starts with three flowers and a skull');
  await t.shot(ana, 'skull-table');

  // The room chat is the 전체채팅 pill in the dock at the bottom right (Skull has no log, so it is the only pill): a line that arrives while it is closed is counted on the pill.
  t.check(!(await ana.page.$('[data-testid="rail-chat"]')) && !(await ana.page.$('[data-testid="pd-log"]')), 'Skull uses the dock: no chat button in the rail, no log pill');
  await bo.page.click('[data-testid="pd-chat"]');
  await bo.page.fill('[data-testid="chat-input"]', 'hello from the dock');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count');
  t.check((await ana.page.textContent('[data-testid="pd-chat"] .pd-count')) === '1', 'a chat line shows as an unread count on the chat pill while it is closed');
  await ana.page.click('[data-testid="pd-chat"]');
  await ana.page.waitForSelector('[data-testid="chat-line"]:has-text("hello from the dock")');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count', { state: 'detached' });
  t.check(true, 'opening the chat clears the count and shows the line');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  await bo.page.keyboard.press('Escape');
  t.check(true, 'Escape closes the panel');

  // The opening disc is secret: Bo sees that Ana placed, never what.
  const anaSeat = seatOf(ana);
  await ana.page.click('[data-testid="sk-place-skull"]');
  await bo.page.waitForFunction((i) => document.querySelector(`[data-testid="sk-pile-${i}"]`)?.dataset.size === '1', anaSeat);
  const boSees = t.lastRoom(bo).game;
  t.check(boSees.stackSizes[anaSeat] === 1 && !JSON.stringify({ ...boSees, mine: null }).includes('skull"'), 'the others see that Ana placed a disc, not which one');
  await ana.page.waitForFunction((i) => document.querySelector(`[data-testid="sk-pile-${i}"]`)?.dataset.size === '1', anaSeat);
  const anaSees = t.lastRoom(ana).game;
  t.check(anaSees.mine.stack[0] === 'skull' && anaSees.mine.handSkull === false, 'Ana sees her own skull on her mat');

  // Play through the real buttons until Cy has been asked something at least once, then drop Cy.
  let ownFirst = true;
  let sawFlip = false;
  const watchFlip = () => {
    const g = t.lastRoom(ana).game;
    if (g.shown.length && (g.phase === 'flip' || g.phase === 'success' || g.phase === 'fail' || g.phase === 'lose')) {
      sawFlip = true;
      const own = g.shown.filter((x) => x.seat === g.bidder).length;
      if (g.shown.slice(0, own).some((x) => x.seat !== g.bidder)) ownFirst = false;
    }
  };
  const until = async (players, done, ms) => {
    const end = Date.now() + ms;
    while (!(await done())) {
      if (Date.now() > end) return false;
      for (const p of players) await decide(p, r);
      watchFlip();
      await ana.page.waitForTimeout(120);
    }
    return true;
  };
  const round2 = await until([ana, bo, cy], async () => t.lastRoom(ana).game.round >= 2, 60000);
  t.check(round2, 'a whole round played through the buttons');
  t.check(sawFlip && ownFirst, 'the challenger turned over their own pile first');

  // Cy drops. The game goes on: when Cy is needed the computer moves for Cy after the away wait.
  const cySeat = seatOf(cy);
  await cy.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${cySeat}"]`);
  t.check(true, 'the table shows Cy as away');
  const roundAtDrop = t.lastRoom(ana).game.round;
  const covered = await until([ana, bo], async () => t.lastRoom(ana).game.round > roundAtDrop || (await has(ana.page, '[data-testid="results"]')), 60000);
  t.check(covered, 'the computer moved for Cy when the wait ran out; the round finished');

  // Cy comes back on the same device to the same seat and plays on.
  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="sk"], [data-testid="results"]');
  await ana.page.waitForSelector(`[data-testid="away-${cySeat}"]`, { state: 'detached' });
  t.check(t.lastRoom(cy).you === cySeat, 'Cy is back in the same seat');

  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');
  await t.shot(cy, 'skull-mid');

  // Play out the rest.
  const finished = await until([ana, bo, cy], async () => has(ana.page, '[data-testid="results"]'), 240000);
  t.check(finished, 'the game reaches the results');
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');
  const room = t.lastRoom(ana);
  const g = room.game;
  t.check(room.result.standings.length === 5 && room.result.standings[0].rank === 1, 'everyone is ranked, a winner first');
  const w = g.winner;
  t.check(w >= 0 && (g.points[w] === 2 || g.out.length === 4), `${g.names[w]} won by two challenges or as the last player with discs`);
  t.check(room.result.standings[0].seat === w, 'the results lead with the winner');
  const heading = await ana.page.textContent('#results-head');
  t.check(/wins!|Shared win/.test(heading), `results heading: ${heading}`);
  t.check(ownFirst, 'every challenge turned the challenger’s own pile first');
  await t.shot(ana, 'skull-results');

  // Nothing secret ever crossed the wire to the wrong browser.
  const leaks = [ana, bo, cy].map((p) => [p.name, leakIn(p)]).filter(([, l]) => l);
  t.check(leaks.length === 0, `no browser received another player's hidden discs${leaks.length ? `: ${leaks[0][0]} ${leaks[0][1].slice(0, 200)}` : ''}`);

  // Rematch: same seats, fresh discs.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.waitForSelector(`[data-testid="table-seat-${seatOf(bo)}"] .chip.good`);
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="sk"][data-round="1"]');
  t.check(t.lastRoom(bo).gameNo === 2 && t.lastRoom(bo).game.discs.every((d) => d === 4), 'the host started a rematch with everyone back to four discs');
  // The rematch drew a new order: everyone's seat (looked up afresh) still carries their own name.
  for (const p of [ana, cy]) await p.page.waitForFunction(() => document.querySelector('[data-testid="sk"]')?.dataset.round === '1');
  const misnamed = [ana, bo, cy].filter((p) => t.lastRoom(p).gameNo !== 2 || t.lastRoom(p).seats[seatOf(p)]?.name !== p.name).map((p) => p.name);
  t.check(misnamed.length === 0, `after the rematch every player is still in their own seat under their own name${misnamed.length ? `: ${misnamed.join(', ')}` : ''}`);

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
