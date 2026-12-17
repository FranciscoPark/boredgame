/**
 * World trader, full game in the browser: three friends on separate devices plus two computer players,
 * a 10-round game played through the real buttons. Checks the golden key deck never reaches a browser,
 * a mortgage and a trade made through the screen, a player who drops mid-game (the computer moves for
 * them once their wait runs out) and comes back to the same seat, the rulebook, and the results.
 * Run with: npm run build && npm run e2e -- marble
 */

/**
 * Host timing for this check (scripts/e2e.mjs restarts the host with it; server env only, never set by a
 * normal host): an away player's wait is 1.5 s (3 s in the other checks, 20 in a real game). The check
 * plays through several of the away player's decisions, each one waiting that long; it checks that the
 * computer steps in, not how long the wait is (No Thanks and the shell checks watch the countdown).
 */
export const hostEnv = { BOREDGAME_AWAY_SEC: '1.5' };
import { CITIES, SPACES, START_CASH } from './engine/board.ts';
import money from './e2e-money.mjs';

let T;
let buyKeyChecked = false;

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
  // Space must not answer the buy decision: hammer it, the buy button stays and nothing is bought or skipped.
  if (!buyKeyChecked && (await has('mb-buy'))) {
    buyKeyChecked = true;
    const g0 = T.lastRoom(p).game;
    await page.evaluate(() => document.activeElement?.blur?.());
    for (let i = 0; i < 4; i++) await page.keyboard.press(' ');
    await page.waitForTimeout(500);
    const g1 = T.lastRoom(p).game;
    T.check((await has('mb-buy')) && g1.phase === 'buy' && g1.cash[T.lastRoom(p).you] === g0.cash[T.lastRoom(p).you], 'Space does nothing while the buy decision is showing: nothing is bought or skipped');
  }
  if (await click('mb-buy')) return true;
  // Build once through the screen, then keep cities empty so one can be mortgaged and traded.
  if (!p.built && (await click('mb-build'))) return (p.built = true);
  if (await click('mb-skip')) return true;
  if (end && (await click('mb-end'))) return true;
  // In debt with nothing to pay yet: raise money from the first city row that offers a move (a building, a mortgage, a sale).
  if (await page.$('[data-testid="mb-panel"] [data-testid="mb-pay"][disabled]')) {
    for (const prefix of ['building', 'mortgage', 'sell-city']) {
      const move = await page.$(`[data-testid^="mb-raise-${prefix}-"]:not([disabled])`);
      if (!move) continue;
      await move.click().catch(() => {});
      if (prefix === 'sell-city') await page.click('[data-testid="mb-sell-yes"]').catch(() => {});
      return true;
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
  T = t;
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
  // The room drew a play order at the start and reseated everyone in it: read each person's seat
  // from their own latest room view (never the join order).
  const seatOf = (p) => t.lastRoom(p).you;
  const strip = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(strip.join() === [0, 1, 2, 3, 4].map((i) => `table-seat-${i}`).join(), `the seat strip lists the players in play order (${strip.join(' ')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no notice about the drawn order: the seat strip shows it');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computer players)');
  t.check((await ana.page.$$('[data-testid^="mb-cell-"]')).length === SPACES, `the board has ${SPACES} spaces`);
  t.check((await ana.page.$$('[data-testid^="mb-cell-"] .mb-fl')).length === CITIES.length, `every one of the ${CITIES.length} cities shows its flag`);
  // The opening deal is the FIRST room view that carries a game. The latest view is not it: computer players
  // seated first move 150 ms after the start, so by now one may have bought a city or paid a toll.
  const first = t.firstGame(ana);
  t.check(first.cash.every((c) => c === START_CASH) && first.rounds === 10, `everyone starts with ${START_CASH}; 10 rounds`);
  await t.shot(ana, 'marble-table');

  // The room chat is the 전체채팅 pill in the dock at the bottom right, next to the log's pill: a line that arrives while it is closed is counted on the pill; opening it clears the count.
  t.check(!(await ana.page.$('[data-testid="rail-chat"]')), 'World Trader uses the dock: no chat button in the rail');
  await bo.page.click('[data-testid="pd-chat"]');
  await bo.page.fill('[data-testid="chat-input"]', 'hello from the dock');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count');
  t.check((await ana.page.textContent('[data-testid="pd-chat"] .pd-count')) === '1', 'a chat line shows as an unread count on the chat pill while it is closed');
  await ana.page.click('[data-testid="pd-chat"]');
  await ana.page.waitForSelector('[data-testid="chat-line"]:has-text("hello from the dock")');
  t.check(((id) => id === 'chat-input')(await ana.page.evaluate(() => document.activeElement?.dataset?.testid)), 'opening the chat puts the cursor in its input');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count', { state: 'detached' });
  t.check(true, 'opening the chat clears the count and shows the line');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  t.check(true, 'Escape closes the panel');

  // The first friend to move (whoever the drawn order puts first among the three), through the buttons:
  // roll, then deal with the space. Computer players ahead of them move on their own.
  const players = [ana, bo, cy];
  let deadline = Date.now() + 30000;
  let roller = null;
  while (!roller && Date.now() < deadline) {
    for (const p of players) {
      const r = t.lastRoom(p);
      if (r.game.current === r.you && (await p.page.$('[data-testid="mb-roll"]:not([disabled])'))) {
        roller = p;
        break;
      }
    }
    if (!roller) await ana.page.waitForTimeout(150);
  }
  if (roller) {
    const rs = seatOf(roller);
    const rp = roller.page;
    const before = t.lastRoom(roller).game.log.at(-1)?.n ?? 0;
    const rolled = () => t.lastRoom(roller).game.log.some((e) => e.s === rs && e.n > before);
    // Space is the roll button's keyboard shortcut: the button shows a Space keycap (on a screen with a mouse).
    t.check(((await rp.textContent('[data-testid="mb-roll-key"]')) ?? '').trim() === 'Space' && (await rp.getAttribute('[data-testid="mb-roll"]', 'aria-keyshortcuts')) === 'Space', 'the roll button carries a Space keycap and aria-keyshortcuts');
    // Typing in the room chat: Space is a space, it never rolls.
    // (The chat window may still be open from the dock check above; a second click on the pill would close it.)
    if (!(await rp.isVisible('[data-testid="chat-input"]'))) await rp.click('[data-testid="pd-chat"]');
    await rp.click('[data-testid="chat-input"]');
    await rp.keyboard.type('a b');
    await rp.waitForTimeout(400);
    t.check((await rp.inputValue('[data-testid="chat-input"]')) === 'a b' && !rolled(), 'Space typed in the room chat is a space and does not roll');
    await rp.fill('[data-testid="chat-input"]', '');
    // The chat window open but the cursor elsewhere (the window itself): still a dialog, still no roll.
    await rp.$eval('[data-testid="pd-pop"]', (e) => e.focus());
    await rp.keyboard.press(' ');
    await rp.waitForTimeout(400);
    t.check(!rolled(), 'Space does nothing while the 전체채팅 window is open');
    await rp.keyboard.press('Escape');
    await rp.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
    await rp.evaluate(() => document.activeElement?.blur?.());
    const scrollY = await rp.evaluate(() => scrollY);
    await rp.keyboard.press(' ');
    await rp.waitForFunction(() => document.querySelector('[data-testid="mb-dice"]')?.dataset.dice !== '');
    const until = Date.now() + 10000;
    while (!rolled() && Date.now() < until) await rp.waitForTimeout(100);
    t.check(rolled(), `${roller.name} rolled the dice on their first turn with the Space key`);
    t.check((await rp.evaluate(() => scrollY)) === scrollY, 'Space did not scroll the page');
  } else t.check(false, 'a friend rolled the dice on their first turn');

  // Play until Ana owns a city and it is her move, then mortgage it and offer it to Bo, who accepts.
  const A = seatOf(ana);
  const B = seatOf(bo);
  deadline = Date.now() + 90000;
  let traded = false;
  while (!traded && Date.now() < deadline) {
    const g = t.lastRoom(ana).game;
    const mine = g.lands.findIndex((l) => l && l.owner === A && l.level === 0);
    if (g.phase === 'done' && g.current === A && mine >= 0 && !g.out[B]) {
      const cashBefore = g.cash[A];
      await ana.page.click(`[data-testid="mb-mine-${mine}"]`);
      if (!g.lands[mine].mortgaged) {
        await ana.page.click('[data-testid="mb-mortgage"]');
        await ana.page.waitForFunction(([s, c]) => document.querySelector(`[data-testid="mb-cash-${s}"]`).dataset.value !== String(c), [A, cashBefore]);
        t.check(t.lastRoom(ana).game.lands[mine].mortgaged, 'Ana mortgaged a city from its card and got the cash');
      }
      await ana.page.click('[data-testid="mb-trade"]');
      await ana.page.click(`[data-testid="mb-partner-${B}"]`);
      const owned = g.lands.flatMap((l, i) => (l && l.owner === A ? [i] : []));
      const chips = await ana.page.$$eval('[data-testid^="mb-give-"]', (els) => els.map((e) => Number(e.dataset.testid.slice(8))));
      t.check(owned.every((c) => chips.includes(c)) && chips.length === owned.length, `the offer form lists every city Ana owns, built ones too (${owned.map((c) => `${c}:${g.lands[c].level}`).join(' ')})`);
      await ana.page.click(`[data-testid="mb-give-${mine}"]`);
      // A city for nothing is usually a slip: the form asks once more, and nothing is sent until Ana confirms.
      await ana.page.click('[data-testid="mb-send"]');
      await ana.page.waitForSelector('[data-testid="mb-gift-confirm"]');
      await ana.page.waitForTimeout(400);
      t.check(!(await bo.page.$('[data-testid="mb-accept"]')) && !t.lastRoom(ana).game.trade, 'a city for nothing is not sent before it is confirmed');
      // Screenshots for the pull request: the page with the question in view, at table width and at phone width.
      const shoot = async (name) => {
        await ana.page.$eval('[data-testid="mb-gift-confirm"]', (e) => e.scrollIntoView({ block: 'center' }));
        await ana.page.waitForTimeout(350);
        await ana.page.screenshot({ path: `screenshots/e2e-marble-gift-confirm-${name}.png` }).catch(() => {});
      };
      const wide = ana.page.viewportSize();
      await ana.page.setViewportSize({ width: 1480, height: 900 });
      await shoot('desktop');
      await ana.page.setViewportSize({ width: 390, height: 844 });
      await shoot('phone');
      t.check(await ana.page.$eval('[data-testid="mb-gift-confirm"]', (e) => e.getBoundingClientRect().right <= innerWidth), 'the confirmation fits at phone width');
      if (wide) await ana.page.setViewportSize(wide);
      await ana.page.click('[data-testid="mb-gift-fix"]');
      t.check(!(await ana.page.$('[data-testid="mb-gift-confirm"]')) && !!(await ana.page.$('[data-testid="mb-trade-form"]')), 'going back keeps the form and closes the question');
      // Confirming sends it; Bo is told it asks nothing in return and turns it down.
      await ana.page.click('[data-testid="mb-send"]');
      await ana.page.click('[data-testid="mb-gift-send"]');
      await bo.page.waitForSelector('[data-testid="mb-accept"]');
      t.check(!!(await bo.page.$('[data-testid="mb-offer"] [data-testid="mb-offer-free"]')), 'Bo sees that the offer asks for nothing in return');
      await bo.page.click('[data-testid="mb-decline"]');
      await ana.page.waitForSelector('[data-testid="mb-trade"]');
      await ana.page.click('[data-testid="mb-trade"]');
      await ana.page.click(`[data-testid="mb-partner-${B}"]`);
      await ana.page.click(`[data-testid="mb-give-${mine}"]`);
      await ana.page.click('[data-testid="mb-theypay"]');
      await ana.page.fill('[data-testid="mb-cash-input"]', '20');
      await ana.page.click('[data-testid="mb-send"]');
      await bo.page.waitForSelector('[data-testid="mb-accept"]');
      t.check(true, 'Bo sees the offer with Accept and Decline');
      const terms = await bo.page.$eval(`[data-testid="mb-offer"] [data-testid="mb-terms-${mine}"]`, (e) => [e.dataset.level, e.textContent]);
      t.check(terms[0] === '0' && /\D0$/.test(terms[1].trim()), `the offer shows the city's building level and toll (${terms[1]})`);
      await bo.page.click('[data-testid="mb-accept"]');
      await ana.page.waitForFunction(([c, b]) => document.querySelector(`[data-testid="mb-cell-${c}"]`)?.dataset.owner === String(b), [mine, B]);
      const after = t.lastRoom(ana).game;
      t.check(after.lands[mine].owner === B && after.lands[mine].mortgaged, 'the trade moved the city (still mortgaged) to Bo');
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
  const C = seatOf(cy);
  await cy.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${C}"]`);
  t.check(true, 'the table shows Cy as away');
  deadline = Date.now() + 60000;
  const atDrop = t.lastRoom(ana).game.log.at(-1)?.n ?? 0;
  let coveredForCy = false;
  while (Date.now() < deadline) {
    const g = t.lastRoom(ana).game;
    // Something Cy did after leaving (a roll, a payment…), and the turn has moved past Cy.
    if (g.log.some((e) => e.s === C && e.n > atDrop) && g.current !== C) {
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
  t.check(t.lastRoom(cy).you === C, 'Cy came back to the same seat from the room link');
  await ana.page.waitForSelector(`[data-testid="away-${C}"]`, { state: 'detached' });
  t.check(true, 'Cy is no longer away');

  // Phone width: the board and the controls fit.
  await bo.page.setViewportSize({ width: 390, height: 844 });
  const wide = await bo.page.evaluate(() => document.documentElement.scrollWidth);
  t.check(wide <= 392, `no sideways scrolling at phone width (${wide}px)`);
  // Ten spaces a side are narrow on a phone: every code and figure still sits whole inside its space.
  const clipped = await bo.page.$$eval('[data-testid^="mb-cell-"]', (cells) =>
    cells
      .filter((c) => {
        const r = c.getBoundingClientRect();
        return [...c.querySelectorAll('.mb-code, .mb-sub')].some((e) => {
          const q = e.getBoundingClientRect();
          return q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.top < r.top - 0.5 || q.bottom > r.bottom + 0.5 || e.scrollWidth > e.clientWidth + 1;
        });
      })
      .map((c) => c.dataset.testid),
  );
  t.check(clipped.length === 0, `every space's code and figure fits at phone width${clipped.length ? ` (clipped: ${clipped.join(', ')})` : ''}`);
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

  // Rematch: the same players (in a newly drawn order), a fresh board.
  await ana.page.click('[data-testid="rematch"]');
  for (const p of players) await p.page.waitForSelector('[data-testid="mb"][data-round="1"]');
  // The rematch's first view (a computer player drawn to go first may already have bought a city by now).
  const again = bo.frames.map((f) => JSON.parse(f)).find((m) => m.t === 'room' && m.room.gameNo === 2)?.room ?? t.lastRoom(bo);
  t.check(again.gameNo === 2 && again.game.cash.every((c) => c === START_CASH) && again.game.lands.every((l) => !l || l.owner === -1), 'the host started a rematch on a fresh board');
  const named = players.map((p) => [p.name, t.lastRoom(p).seats[seatOf(p)]?.name]);
  t.check(named.every(([n, s]) => n === s), `after the rematch everyone still sits under their own name (${named.map(([n, s]) => `${n}:${s}`).join(' ')})`);

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);

  // The money screens (mortgage, lift, sell to the bank, pay a debt) on a staged table.
  await money(t);
}
