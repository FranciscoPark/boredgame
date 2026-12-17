/**
 * No Thanks!, full game in the browser: three friends on separate devices plus two computer players
 * (five seats, the owner's usual table), chip counts checked on the wire, passes and takes through the
 * real buttons, a player who drops mid-game (the computer decides for them once their wait runs out)
 * and comes back to the same seat, the rulebook drawer, the results with every total explained, and a rematch.
 * Run with: npm run build && npm run e2e -- nothanks
 */
const DECIDE = '[data-testid="nt-decide"]';

export default async function nothanks(t) {
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'nothanks');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link and main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="nothanks-chips-open"]');
  await bo.page.waitForSelector('[data-testid="nothanks-chips-open"][aria-checked="true"]');
  await ana.page.click('[data-testid="nothanks-chips-hidden"]');
  await bo.page.waitForSelector('[data-testid="nothanks-chips-hidden"][aria-checked="true"]');
  t.check(true, 'the host option for chip counts reaches the other players (left on hidden)');
  t.check(!(await bo.page.$('[data-testid="nothanks-chips-open"]:not([disabled])')), 'only the host can change it');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="nt"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computers)');
  // The room drew a play order and reseated everyone in it: the strip lists seats 0, 1, 2, ... in that order.
  const stripIds = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(stripIds.join() === [0, 1, 2, 3, 4].map((i) => `table-seat-${i}`).join(), `the seat strip lists the players in play order (${stripIds.join(', ')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no notice about the drawn order: the seat strip shows it');

  const first = t.lastRoom(ana).game;
  t.check(first.myChips === 11 && first.chips === null && first.deckLeft === 23 && first.card >= 3 && first.card <= 35, 'five players: 11 chips each, 23 cards face down, one card on offer');

  const seatOf = (p) => t.lastRoom(p).you;
  /** The first game view `p` received since frame `from` in which `seat` said no thanks (a computer may pass right after, so the latest view is not enough). */
  const passBy = (p, from, seat) => {
    for (const f of p.frames.slice(from)) {
      const m = JSON.parse(f);
      if (m.t === 'room' && m.room.game?.last?.kind === 'pass' && m.room.game.last.seat === seat) return m.room.game;
    }
    return null;
  };
  const open = (p) => p.page && !p.page.isClosed();
  /** Whoever is asked decides with the real buttons: take a cheap card or a fat pile, otherwise say no thanks. */
  const decide = async (players) => {
    for (const p of players) {
      if (!open(p) || !(await p.page.$(DECIDE))) continue;
      const g = t.lastRoom(p).game;
      const take = g.myChips === 0 || g.pot * 3 >= g.card || g.card <= 8;
      await p.page.click(`[data-testid="nt-${take ? 'take' : 'pass'}"]`).catch(() => {});
      await t.settle(p, 80);
    }
  };

  // A pass is public, the chip count behind it is not.
  let passed = false;
  for (let i = 0; i < 80 && !passed; i++) {
    for (const p of [ana, bo, cy]) {
      if (passed || !(await p.page.$('[data-testid="nt-pass"]:not([disabled])'))) continue;
      const pot = t.lastRoom(p).game.pot;
      const others = [ana, bo, cy].filter((o) => o !== p);
      const from = others[0].frames.length;
      await p.page.click('[data-testid="nt-pass"]');
      // Wait for the passer's own view too: the Space check below may pick the same player, and a stale view
      // would still show their turn while their click's pass is on its way (it then lands mid-check).
      for (const q of [others[0], p]) await q.page.waitForFunction((n) => Number(document.querySelector('[data-testid="nt-pot"]')?.textContent) >= n, pot + 1);
      const said = passBy(others[0], from, seatOf(p));
      const v = t.lastRoom(others[0]).game;
      t.check(said?.pot === pot + 1 && said.chips === null && v.chips === null, `${p.name} said no thanks: the others see the chip go on the card, not how many ${p.name} has left`);
      t.check((await others[0].page.textContent(`[data-testid="nt-chips-${seatOf(p)}"]`)).trim() === '?', 'other chip counts show as a question mark');
      const pile = await others[0].page.$eval('[data-testid="nt-pot-pile"]', (el) => [Number(el.dataset.count), el.querySelectorAll('.nt-token:not(.ghost)').length]);
      t.check(pile[0] === v.pot && (v.pot > 12 ? pile[1] === 5 : pile[1] === v.pot), `the chips on the card are drawn as a pile (${pile[1]} tokens for ${v.pot} chips)`);
      const face = await others[0].page.textContent('[data-testid="nt-card"]');
      t.check(face.trim() === `\u2212${v.card}`, `the card on offer reads as minus points (${face.trim()})`);
      passed = true;
    }
    if (!passed) await t.settle([ana, bo, cy], 150);
  }
  t.check(passed, 'a friend said no thanks through the button');

  // Space says no thanks on your turn, but not while you type in the chat, and a focused button does not also press itself.
  // No sleeps: "nothing happened" is proved with a chat round trip. The server handles one connection's messages
  // in order, so once a chat line sent after the key press comes back, any pass that key press sent has come back too.
  const focused = (p, sel) => p.page.waitForFunction((s) => (s ? document.activeElement?.matches(s) : document.activeElement === document.body), sel);
  const blur = async (p) => {
    await p.page.evaluate(() => document.activeElement?.blur());
    await focused(p, null);
  };
  let said = 0;
  /** Send a chat line from `p` and wait until it comes back from the server. */
  const roundTrip = async (p) => {
    const text = `sync ${++said}`;
    await t.openChat(p.page);
    await p.page.fill('[data-testid="chat-input"]', text);
    await p.page.press('[data-testid="chat-input"]', 'Enter');
    await p.page.waitForFunction(() => document.querySelector('[data-testid="chat-input"]')?.value === '');
    await p.page.waitForFunction((x) => [...document.querySelectorAll('[data-testid="chat-line"]')].some((l) => l.textContent.includes(x)), text);
  };
  const sameTurn = (a, b) => a.pot === b.pot && a.turn === b.turn && a.card === b.card && a.deckLeft === b.deckLeft;
  let spaced = false;
  for (let i = 0; i < 80 && !spaced; i++) {
    for (const p of [ana, bo, cy]) {
      if (spaced || !(await p.page.$('[data-testid="nt-pass"]:not([disabled])'))) continue;
      const g = t.lastRoom(p).game;
      if (g.myChips < 2 || g.turn !== seatOf(p)) continue;
      t.check(await p.page.isVisible('[data-testid="nt-pass-key"]'), 'the pass button shows a Space keycap on a screen with a keyboard');
      await t.openChat(p.page);
      await p.page.fill('[data-testid="chat-input"]', 'no');
      await p.page.focus('[data-testid="chat-input"]');
      await focused(p, '[data-testid="chat-input"]');
      await p.page.keyboard.press('Space');
      await p.page.keyboard.type('way');
      const typed = await p.page.inputValue('[data-testid="chat-input"]');
      await roundTrip(p);
      const still = t.lastRoom(p).game;
      t.check(typed === 'no way' && sameTurn(still, g) && (await p.page.$('[data-testid="nt-pass"]')), `Space while typing in the chat only types a space ("${typed}"), the turn stays put`);
      // Space on a focused button presses that button, not the shortcut: here the rulebook opens, and with it open Space does nothing.
      await p.page.focus('[data-testid="open-rules"]');
      await focused(p, '[data-testid="open-rules"]');
      await p.page.keyboard.press('Space');
      await p.page.waitForSelector('[data-testid="drawer-rules"]');
      await blur(p);
      await p.page.keyboard.press('Space');
      await p.page.click('[data-testid="drawer-close"]');
      await p.page.waitForSelector('[data-testid="drawer-rules"]', { state: 'detached' });
      await roundTrip(p);
      const kept = t.lastRoom(p).game;
      t.check(sameTurn(kept, g), 'Space on the focused rules button opened the rulebook instead of passing, and did nothing while it was open');
      await blur(p);
      const from = p.frames.length;
      const scroll = await p.page.evaluate(() => window.scrollY);
      // Held down: the first press passes, the auto-repeat that follows (a second keydown with repeat set) does not.
      await p.page.keyboard.down('Space');
      await p.page.waitForFunction((n) => Number(document.querySelector('[data-testid="nt-pot"]')?.textContent) >= n, g.pot + 1);
      await p.page.keyboard.down('Space');
      await p.page.keyboard.up('Space');
      await roundTrip(p);
      const v = passBy(p, from, seatOf(p));
      const passes = p.frames.slice(from).map((f) => JSON.parse(f)).filter((m) => m.t === 'room' && m.room.game?.last?.seat === seatOf(p));
      t.check(
        v?.myChips === g.myChips - 1 && v.card === g.card && v.pot === g.pot + 1 && passes.every((m) => m.room.game.last.kind === 'pass' && m.room.game.myChips === g.myChips - 1),
        `Space on ${p.name}'s turn said no thanks once, held down (chips ${g.myChips} → ${v?.myChips})`,
      );
      t.check((await p.page.evaluate(() => window.scrollY)) === scroll, 'the page did not scroll on Space');
      spaced = true;
    }
    if (!spaced) await t.settle([ana, bo, cy], 150);
  }
  t.check(spaced, 'a friend said no thanks with the Space key');

  // The room chat is the dock's pill (no log here, so no log pill): a line from a friend counts up on it, Escape closes the panel.
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  t.check(!(await ana.page.$('[data-testid="pd-log"]')) && !!(await ana.page.$('[data-testid="pd-chat"]')), 'No Thanks has the chat pill only (no log pill)');
  // Earlier round-trip lines may still be unread: read them (open, close), so the next count starts from zero.
  await t.openChat(ana.page);
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count', { state: 'detached' });
  await t.openChat(bo.page);
  await bo.page.fill('[data-testid="chat-input"]', 'dock hello');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count');
  t.check((await ana.page.textContent('[data-testid="pd-chat"] .pd-count')) === '1', 'a chat line shows as an unread count on the chat pill while it is closed');
  await ana.page.click('[data-testid="pd-chat"]');
  await ana.page.waitForSelector('[data-testid="chat-line"]:has-text("dock hello")');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  await bo.page.keyboard.press('Escape');
  await t.shot(ana, 'nothanks-table');

  // Cy drops mid-game. The others keep deciding; when it is Cy's call the computer decides after the away wait.
  const cySeat = seatOf(cy);
  const cyChipsBefore = t.lastRoom(cy).game.myChips;
  const at = (g) => `${g?.card}.${g?.pot}.${g?.deckLeft}`;
  const atDrop = at(t.lastRoom(ana).game);
  const dropped = ana.frames.length;
  await cy.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${cySeat}"]`);
  t.check(true, 'the table shows Cy as away');
  let sawCountdown = false;
  let cyMoved = false;
  // Every state Ana received since the drop, not only the latest: a computer seat may move right after the
  // computer decided for Cy, and a sampled latest state would miss Cy's move until Cy's next turn.
  // A move by Cy always changes the card on offer or the pot; without that, Cy's last move from before the drop
  // (still in game.last) would count.
  const cyMovedSince = () =>
    ana.frames.slice(dropped).some((f) => {
      if (!f.includes(`"seat":${cySeat}`)) return false;
      const g = JSON.parse(f).room?.game;
      return g?.last?.seat === cySeat && at(g) !== atDrop;
    });
  // Watched by the page itself while the others play, so a countdown is seen however short the loop is.
  const countdown = ana.page.waitForSelector(`[data-testid="countdown-${cySeat}"]`, { timeout: 60000 }).then(() => (sawCountdown = true), () => {});
  const until = Date.now() + 60000;
  while (!cyMoved && Date.now() < until && !(await ana.page.$('[data-testid="results"]'))) {
    await decide([ana, bo]);
    if (cyMovedSince()) cyMoved = true;
    await t.settle([ana, bo], 150);
  }
  if (!sawCountdown) await Promise.race([countdown, new Promise((r) => setTimeout(r, 1000))]);
  t.check(sawCountdown, 'a countdown runs while the game waits for the away player');
  t.check(cyMoved, 'the computer decided for Cy when the wait ran out; the game went on');

  // Cy comes back on the same device: same seat, same hidden chips (kept by the server, not the page).
  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="nt"]');
  await ana.page.waitForSelector(`[data-testid="away-${cySeat}"]`, { state: 'detached' });
  const back = t.lastRoom(cy);
  t.check(back.you === cySeat && typeof back.game.myChips === 'number', `Cy is back in seat ${cySeat} with their own chip count (${cyChipsBefore} before, ${back.game.myChips} now)`);

  // Rules from inside the game.
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  // Play out the rest.
  const players = [ana, bo, cy];
  const end = Date.now() + 180000;
  while (!(await ana.page.$('[data-testid="results"]')) && Date.now() < end) {
    await decide(players);
    await t.settle(players, 120);
  }
  t.check(await ana.page.isVisible('[data-testid="results"]'), 'the game reaches the results');
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');

  // Privacy over the whole game: until the end, no browser ever received anyone's chips or the cards set aside.
  let leaked = false;
  for (const p of [ana, bo, cy]) {
    for (const f of p.frames) {
      const m = JSON.parse(f);
      if (m.t !== 'room' || !m.room.game || m.room.phase !== 'playing') continue;
      const g = m.room.game;
      if (g.chips !== null || g.removed !== null || g.scores !== null || 'deck' in g) leaked = true;
    }
  }
  t.check(!leaked, 'during play no browser received other chip counts, the deck or the cards set aside');

  const over = t.lastRoom(ana);
  const g = over.game;
  t.check(g.cards.flat().length === 24 && g.removed.length === 9 && g.deckLeft === 0, '24 cards were taken and the 9 set aside are shown');
  t.check(g.chips.reduce((a, b) => a + b, 0) === 55, 'all 55 chips are back in hands');
  const standings = over.result.standings;
  t.check(standings.length === 5 && standings[0].rank === 1, 'everyone is ranked, a winner first');
  t.check(
    standings.every((s) => s.score === g.scores[s.seat]) && standings.every((s, i) => i === 0 || standings[i - 1].score >= s.score),
    'totals match the table and the highest total (chips plus, cards minus) ranks first',
  );
  const note = await ana.page.textContent(`[data-testid="standing-${standings[0].seat}"]`);
  t.check(/cards (\u2212\d+|0), chips (\+\d+|0)/.test(note), `the results explain each total with its signs (${note.trim()})`);
  const neg = standings.find((s) => s.score < 0);
  if (neg) {
    const row = await ana.page.textContent(`[data-testid="standing-${neg.seat}"] td.num`);
    t.check(row.trim() === `\u2212${-neg.score}`, `a total below zero is written with a real minus sign (${row.trim()})`);
  }
  const ascii = await ana.page.evaluate(() => [...document.querySelectorAll('[data-testid="nt"], [data-testid="results"]')].map((e) => e.innerText).join(' '));
  t.check(!/(^|[\s(])-\d/.test(ascii), 'no number on the table or the results uses a hyphen as its minus sign');
  const heading = await ana.page.textContent('#results-head');
  t.check(/wins!|Shared win/.test(heading), `results heading: ${heading}`);
  await t.shot(ana, 'nothanks-results');

  // Rematch: same seats, a new deal.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.waitForSelector(`[data-testid="table-seat-${seatOf(bo)}"] .chip.good`);
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="nt"][data-phase="play"]');
  t.check(t.lastRoom(bo).gameNo === 2 && t.lastRoom(bo).game.myChips === 11, 'the host started a rematch: fresh chips for everyone');
  // The rematch drew a new order and reseated everyone: each page still sits as its own player.
  for (let i = 0; i < 50 && ![ana, cy].every((p) => t.lastRoom(p).gameNo === 2); i++) await t.settle([ana, cy], 100);
  t.check(
    [ana, bo, cy].every((p) => t.lastRoom(p).gameNo === 2 && t.lastRoom(p).seats[t.lastRoom(p).you]?.name === p.name),
    'after the rematch every page still sits as its own player',
  );

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
