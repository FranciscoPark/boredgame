/**
 * World trader, full game in the browser: three friends on separate devices plus two computer players,
 * a 10-round game played through the real buttons. Checks the golden key deck never reaches a browser,
 * a mortgage and a trade made through the screen, a player who drops mid-game (the computer moves for
 * them once their wait runs out) and comes back to the same seat, the rulebook, and the results.
 * Run with: npm run build && npm run e2e -- marble
 */

/** Make one move for this player if the screen offers one. Returns true when it clicked something. */
async function step(p, { end = true } = {}) {
  const page = p.page;
  if (!page || page.isClosed()) return false;
  const has = async (id) => {
    const el = await page.$(`[data-testid="${id}"]:not([disabled])`);
    return el ? el : null;
  };
  const click = async (id) => {
    const el = await has(id);
    if (!el) return false;
    await el.click().catch(() => {});
    return true;
  };
  if (await click('mb-decline')) return true;
  // A golden key that asks for a choice (swap, festival, magician…): take the first option.
  const choice = await page.$('[data-testid^="mb-choose-"]:not([disabled])');
  if (choice) return (await choice.click().catch(() => {}), true);
  if (await click('mb-pay')) return true;
  if (await click('mb-bankrupt')) return true;
  if (await page.$('[data-testid="mb-fly"]')) {
    await page.click('[data-testid="mb-cell-0"]').catch(() => {});
    return click('mb-fly');
  }
  if (await click('mb-roll')) return true;
  if (await click('mb-buy')) return true;
  // Build once through the screen, then keep cities empty so one can be mortgaged and traded.
  if (!p.built && (await click('mb-build'))) return (p.built = true);
  if (await click('mb-skip')) return true;
  if (end && (await click('mb-end'))) return true;
  // In debt with nothing to pay yet: mortgage or sell the first own city.
  if (await page.$('[data-testid="mb-panel"] [data-testid="mb-pay"][disabled]')) {
    for (const mine of await page.$$('[data-testid^="mb-mine-"]')) {
      await mine.click();
      if ((await click('mb-sell')) || (await click('mb-mortgage'))) return true;
    }
  }
  return false;
}

/** On a failed wait, print what each browser last saw (to tell a stuck game from a lost connection). */
function dump(t, players) {
  for (const p of players) {
    const r = t.lastRoom(p);
    const g = r.game;
    console.log(`  ${p.name} (${p.frames.length} frames): ${JSON.stringify({ phase: g.phase, current: g.current, trade: g.trade, debts: g.debts, log: g.log.slice(-3), pending: r.seats.map((x) => x.pending) })}`);
  }
}

export default async function marble(t) {
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'marble');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link and main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="mb-rounds-10"]');
  await bo.page.waitForSelector('[data-testid="mb-rounds-10"][aria-checked="true"]');
  t.check(true, 'the host picked a 10-round game; the others see it');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="mb"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computer players)');
  t.check((await ana.page.$$('[data-testid^="mb-cell-"]')).length === 32, 'the board has 32 spaces');
  const first = t.lastRoom(ana).game;
  t.check(first.cash.every((c) => c === 1500) && first.rounds === 10, 'everyone starts with 1,500; 10 rounds');
  await t.shot(ana, 'marble-table');

  // Ana's first turn, through the buttons: roll, then deal with the space.
  await ana.page.click('[data-testid="mb-roll"]');
  await ana.page.waitForFunction(() => document.querySelector('[data-testid="mb-dice"]')?.dataset.dice !== '');
  t.check(true, 'Ana rolled the dice');

  // Play until Ana owns a city and it is her move, then mortgage it and offer it to Bo, who accepts.
  const players = [ana, bo, cy];
  let deadline = Date.now() + 90000;
  let traded = false;
  while (!traded && Date.now() < deadline) {
    const g = t.lastRoom(ana).game;
    const mine = g.lands.findIndex((l) => l && l.owner === 0 && l.level === 0);
    if (g.phase === 'done' && g.current === 0 && mine >= 0 && !g.out[1]) {
      const cashBefore = g.cash[0];
      await ana.page.click(`[data-testid="mb-mine-${mine}"]`);
      if (!g.lands[mine].mortgaged) {
        await ana.page.click('[data-testid="mb-mortgage"]');
        await ana.page.waitForFunction((c) => document.querySelector('[data-testid="mb-cash-0"]').dataset.value !== String(c), cashBefore);
        t.check(t.lastRoom(ana).game.lands[mine].mortgaged, 'Ana mortgaged a city from its card and got the cash');
      }
      await ana.page.click('[data-testid="mb-trade"]');
      await ana.page.click('[data-testid="mb-partner-1"]');
      const owned = g.lands.flatMap((l, i) => (l && l.owner === 0 ? [i] : []));
      const chips = await ana.page.$$eval('[data-testid^="mb-give-"]', (els) => els.map((e) => Number(e.dataset.testid.slice(8))));
      t.check(owned.every((c) => chips.includes(c)) && chips.length === owned.length, `the offer form lists every city Ana owns, built ones too (${owned.map((c) => `${c}:${g.lands[c].level}`).join(' ')})`);
      await ana.page.click(`[data-testid="mb-give-${mine}"]`);
      await ana.page.click('[data-testid="mb-theypay"]');
      await ana.page.fill('[data-testid="mb-cash-input"]', '20');
      await ana.page.click('[data-testid="mb-send"]');
      await bo.page.waitForSelector('[data-testid="mb-accept"]');
      t.check(true, 'Bo sees the offer with Accept and Decline');
      const terms = await bo.page.$eval(`[data-testid="mb-offer"] [data-testid="mb-terms-${mine}"]`, (e) => [e.dataset.level, e.textContent]);
      t.check(terms[0] === '0' && /\D0$/.test(terms[1].trim()), `the offer shows the city's building level and toll (${terms[1]})`);
      await bo.page.click('[data-testid="mb-accept"]');
      await ana.page.waitForFunction((c) => document.querySelector(`[data-testid="mb-cell-${c}"]`)?.dataset.owner === '1', mine);
      const after = t.lastRoom(ana).game;
      t.check(after.lands[mine].owner === 1 && after.lands[mine].mortgaged, 'the trade moved the city (still mortgaged) to Bo');
      traded = true;
      break;
    }
    let moved = false;
    for (const p of players) moved = (await step(p, { end: p !== ana || mine < 0 })) || moved;
    await ana.page.waitForTimeout(moved ? 120 : 250);
  }
  if (!traded) dump(t, [ana, bo]);
  t.check(traded, 'a trade was made through the screen');

  // Hidden information: the golden key deck order never leaves the server.
  const leaked = players.some((p) => p.frames.some((f) => f.includes('"deck"')));
  t.check(!leaked, 'no browser received the golden key deck');
  const v = t.lastRoom(bo).game;
  t.check(typeof v.deckCount === 'number' && v.deckCount > 0, 'browsers only see how many cards are left');

  // Cy drops mid-game: the table shows Cy away and the computer moves for Cy when the wait runs out.
  await cy.page.close();
  await ana.page.waitForSelector('[data-testid="away-2"]');
  t.check(true, 'the table shows Cy as away');
  deadline = Date.now() + 60000;
  const atDrop = t.lastRoom(ana).game.log.at(-1)?.n ?? 0;
  let coveredForCy = false;
  while (Date.now() < deadline) {
    const g = t.lastRoom(ana).game;
    // Something Cy did after leaving (a roll, a payment…), and the turn has moved past Cy.
    if (g.log.some((e) => e.s === 2 && e.n > atDrop) && g.current !== 2) {
      coveredForCy = true;
      break;
    }
    let moved = false;
    for (const p of [ana, bo]) moved = (await step(p)) || moved;
    await ana.page.waitForTimeout(moved ? 120 : 250);
  }
  if (!coveredForCy) dump(t, [ana, bo]);
  t.check(coveredForCy, 'the computer moved for Cy while away; the game went on');

  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="mb"]');
  t.check(t.lastRoom(cy).you === 2, 'Cy came back to the same seat from the room link');
  await ana.page.waitForSelector('[data-testid="away-2"]', { state: 'detached' });
  t.check(true, 'Cy is no longer away');

  // Phone width: the board and the controls fit.
  await bo.page.setViewportSize({ width: 390, height: 844 });
  const wide = await bo.page.evaluate(() => document.documentElement.scrollWidth);
  t.check(wide <= 392, `no sideways scrolling at phone width (${wide}px)`);
  await t.shot(bo, 'marble-phone');
  await bo.page.setViewportSize({ width: 1280, height: 800 });

  // The rulebook from inside the game.
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  // Play out the rest.
  deadline = Date.now() + 420000;
  while (!(await ana.page.$('[data-testid="results"]')) && Date.now() < deadline) {
    let moved = false;
    for (const p of players) moved = (await step(p)) || moved;
    await ana.page.waitForTimeout(moved ? 80 : 200);
  }
  t.check(await ana.page.isVisible('[data-testid="results"]'), 'the game reaches the results');
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');
  const room = t.lastRoom(ana);
  const result = room.result;
  t.check(result.standings.length === 5 && result.standings[0].rank === 1, 'everyone is ranked, a winner first');
  const g = room.game;
  t.check(g.phase === 'over' && (g.end === 'last' || g.round === 10), `the game ended (${g.end}, round ${g.round})`);
  const best = Math.max(...g.worth);
  t.check(result.standings.filter((s) => s.rank === 1).every((s) => g.worth[s.seat] === best), 'the richest player won');
  const heading = await ana.page.textContent('#results-head');
  t.check(/wins!|Shared win/.test(heading), `results heading: ${heading}`);
  await t.shot(ana, 'marble-results');

  // Rematch: same seats, a fresh board.
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="mb"][data-round="1"]');
  const again = t.lastRoom(bo);
  t.check(again.gameNo === 2 && again.game.cash.every((c) => c === 1500) && again.game.lands.every((l) => !l || l.owner === -1), 'the host started a rematch on a fresh board');

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
