/**
 * The Great Dalmuti, full game in the browser: four friends on separate devices plus one computer player,
 * three hands with taxes, every move made by clicking the hand and the buttons. Checks hidden hands and
 * tax cards on the wire, a player who drops mid-hand (the computer moves for them once their wait runs out,
 * the host hands the seat over and they take it back), the rulebook drawer, the results and a rematch.
 * Run with: npm run build && npm run e2e -- dalmuti
 */

/**
 * Host timing for this check (scripts/e2e.mjs restarts the host with it; server env only, never set by a
 * normal host): a computer move waits 20 ms (150 in the other checks, 900 in a real game), an away
 * player's wait is 1.5 s (3 in the other checks, 20 in a real game), and the pause after each trick and
 * each hand (1.2 s and 2 s in a real game) runs at a fiftieth of its length. No check here looks at those
 * pauses; the players move as soon as the room waits on them.
 */
export const hostEnv = { BOREDGAME_STEP_SCALE: '0.02', BOREDGAME_BOT_DELAY_MS: '20', BOREDGAME_AWAY_SEC: '1.5' };
const JESTER = 13;

export default async function dalmuti(t) {
  const [ana, bo, cy, di] = await Promise.all(['Ana', 'Bo', 'Cy', 'Di'].map((n) => t.player(n, { reducedMotion: true })));
  const code = await t.openRoom(ana, 'dalmuti');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await t.joinByLink(di, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 4);
  t.check(true, 'three friends joined (link, main-page code, link)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="dal-hands-3"]');
  await bo.page.waitForSelector('[data-testid="dal-hands-3"].on');
  t.check(true, 'the host picked three hands; the others see the option');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy, di]) await p.page.waitForSelector('[data-testid="dal"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (four friends and a computer player)');
  t.check((await ana.page.$$('[data-testid^="dal-rank-"]')).length === 5, 'the rank ladder lists all five players');

  const first = [ana, bo, cy, di].map((p) => t.lastRoom(p).game);
  const sizes = first.map((g) => g.hand.length);
  t.check(sizes.every((n) => n === 16), `everyone holds 16 cards (${sizes.join(', ')})`);
  t.check(first.every((g) => g.phase === 'court' && g.handNo === 1), 'the hand opens with everyone checking their cards');
  await t.shot(ana, 'dalmuti-court');

  let moves = 0;
  /** One move for `p` through the screen, if the game is waiting for them. */
  async function move(p) {
    if (!p.page || p.page.isClosed()) return false;
    const room = t.lastRoom(p);
    if (!room || room.phase !== 'playing') return false;
    const me = room.you;
    const g = room.game;
    if (!room.seats[me]?.pending) return false;
    const page = p.page;
    const tap = (r) => page.click(`[data-testid="dal-card-${r}"]:not([disabled])`, { timeout: 2000 });
    const copies = (r) => g.hand.filter((c) => c === r).length;
    const ranks = [...new Set(g.hand)].filter((c) => c !== JESTER).sort((a, b) => b - a);
    try {
      if (g.phase === 'court') {
        if (await page.$('[data-testid="dal-revolution"]')) {
          await page.click('[data-testid="dal-revolution"]', { timeout: 2000 });
          revolutions++;
        } else await page.click('[data-testid="dal-ready"]', { timeout: 2000 });
      } else if (g.phase === 'tax') {
        const tax = g.taxes.find((x) => x.to === me && !x.done);
        if (!tax) return false;
        let need = tax.count;
        for (const r of ranks) {
          const k = Math.min(copies(r), need);
          for (let i = 0; i < k; i++) await tap(r);
          need -= k;
          if (!need) break;
        }
        await page.click('[data-testid="dal-return"]:not([disabled])', { timeout: 2000 });
      } else if (g.phase === 'play' && g.turn === me) {
        if (!g.table) {
          // Lead the worst number, every copy of it.
          const r = ranks[0] ?? JESTER;
          for (let i = 0; i < copies(r); i++) await tap(r);
          await page.click('[data-testid="dal-play"]:not([disabled])', { timeout: 2000 });
        } else {
          const j = copies(JESTER);
          const fit = ranks.filter((r) => r < g.table.rank && copies(r) + j >= g.table.count);
          if (fit.length) {
            await tap(fit[0]);
            await page.click('[data-testid="dal-play"]:not([disabled])', { timeout: 2000 });
          } else await page.click('[data-testid="dal-pass"]', { timeout: 2000 });
        }
      } else return false;
      moves++;
      await t.settle(p, 120);
      return true;
    } catch {
      return false;
    }
  }
  let revolutions = 0;
  const playUntil = async (players, done, ms) => {
    const end = Date.now() + ms;
    while (!(await done())) {
      if (Date.now() > end) return false;
      let any = false;
      for (const p of players) any = (await move(p)) || any;
      if (!any) await t.settle(players, 150);
    }
    return true;
  };

  // Hand 1: the court step, then taxes (on by default), then play.
  const taxed = await playUntil([ana, bo, cy, di], async () => ['tax', 'play'].includes(t.lastRoom(ana).game.phase), 20000);
  const g1 = t.lastRoom(ana).game;
  t.check(taxed, `everyone confirmed their hand (phase now ${g1.phase}${g1.revolt ? ', after a revolution' : ''})`);
  if (g1.phase === 'tax') {
    // Tax cards are seen only by the two players in each exchange.
    let leaked = false;
    for (const p of [ana, bo, cy, di]) {
      const { you, game } = t.lastRoom(p);
      for (const x of game.taxes) if (x.from !== you && x.to !== you && (x.gave !== null || x.back !== null)) leaked = true;
    }
    t.check(!leaked, 'tax cards reach only the payer and the Dalmuti');
    await t.shot(ana, 'dalmuti-tax');
  }
  const playing = await playUntil([ana, bo, cy, di], async () => t.lastRoom(ana).game.phase === 'play', 20000);
  t.check(playing, 'taxes settled and play began with the Greater Dalmuti');

  // Hidden hands: no browser ever receives another player's hand.
  const hands = [ana, bo, cy, di].map((p) => t.lastRoom(p).game.hand);
  let leaked = false;
  for (const [i, p] of [ana, bo, cy, di].entries()) {
    const all = p.frames.join('\n');
    for (const [k, h] of hands.entries()) if (i !== k && all.includes(`"hand":${JSON.stringify(h)}`)) leaked = true;
  }
  t.check(!leaked, "no browser received another player's hand");

  // Play a few tricks, then Di drops mid-hand.
  await playUntil([ana, bo, cy, di], async () => moves > 30, 30000);
  await t.shot(ana, 'dalmuti-play');
  const diSeat = t.lastRoom(di).you;
  await di.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${diSeat}"]`);
  t.check(true, 'the table shows Di as away');
  const countBefore = t.lastRoom(ana).game.counts[diSeat];
  const handBefore = t.lastRoom(ana).game.handNo;
  const diMoved = await playUntil(
    [ana, bo, cy],
    async () => {
      const g = t.lastRoom(ana).game;
      return g.handNo !== handBefore || g.counts[diSeat] !== countBefore || g.trick.some((m) => m.seat === diSeat);
    },
    40000,
  );
  t.check(diMoved, 'the computer moved for Di when the wait ran out; the hand went on');

  await ana.page.click(`[data-testid="bot-seat-${diSeat}"]`);
  await ana.page.waitForSelector(`[data-testid="botctl-${diSeat}"]`);
  t.check(true, 'the host handed the away seat to the computer');
  di.attach(await di.ctx.newPage());
  await di.page.goto(`${t.base}/?room=${code}`);
  await di.page.waitForSelector('[data-testid="reclaim"]');
  await di.page.click('[data-testid="reclaim"]');
  await ana.page.waitForSelector(`[data-testid="botctl-${diSeat}"]`, { state: 'detached' });
  t.check(t.lastRoom(di).you === diSeat, 'Di came back to the same seat and took it back');

  // The room chat is the 전체채팅 pill in the dock at the bottom right (this game has no log, so no log pill).
  t.check(!(await ana.page.$('[data-testid="rail-chat"]')) && !(await ana.page.$('[data-testid="pd-log"]')), 'the dock has the chat pill only: no rail chat button, no log pill');
  await bo.page.click('[data-testid="pd-chat"]');
  await bo.page.fill('[data-testid="chat-input"]', 'hello from the dock');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count');
  t.check((await ana.page.textContent('[data-testid="pd-chat"] .pd-count')) === '1', 'the chat pill counts the unread message');
  await ana.page.click('[data-testid="pd-chat"]');
  await ana.page.waitForSelector('[data-testid="chat-line"]:has-text("hello from the dock")');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count', { state: 'detached' });
  t.check(true, 'opening the chat clears the unread count');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  await bo.page.keyboard.press('Escape');
  t.check(true, 'Escape closes the chat panel');

  // Bo checks the rulebook from inside the game.
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  const finished = await playUntil([ana, bo, cy, di], async () => !!(await ana.page.$('[data-testid="results"]')), 240000);
  t.check(finished, `the game reaches the results (${moves} moves through the screen, ${revolutions} revolutions called)`);
  for (const p of [bo, cy, di]) await p.page.waitForSelector('[data-testid="results"]');
  const room = t.lastRoom(ana);
  const result = room.result;
  t.check(result.standings.length === 5 && result.standings[0].rank === 1, 'everyone is ranked, a winner first');
  const scores = room.game.scores;
  t.check(scores.reduce((a, b) => a + b, 0) === 30 && room.game.handNo === 3, `three hands, 10 points each (${scores.join(', ')})`);
  t.check(result.standings.every((s, i) => i === 0 || s.score <= result.standings[i - 1].score), 'standings follow the points');
  await t.shot(ana, 'dalmuti-results');

  // Taxes never showed their cards to anyone outside the exchange, across the whole game.
  let taxLeak = false;
  for (const p of [ana, bo, cy]) {
    for (const f of p.frames) {
      const m = JSON.parse(f);
      if (m.t !== 'room' || !m.room.game?.taxes) continue;
      const you = m.room.you;
      for (const x of m.room.game.taxes) if (x.from !== you && x.to !== you && (x.gave !== null || x.back !== null)) taxLeak = true;
    }
  }
  t.check(!taxLeak, 'no frame carried tax cards to a player outside the exchange');

  // Rematch.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="dal"][data-hand="1"][data-phase="court"]');
  t.check(t.lastRoom(bo).gameNo === 2, 'the host started a rematch for everyone');

  // Phone width: Cy turns their screen to a 390 px phone.
  await cy.page.setViewportSize({ width: 390, height: 844 });
  await t.still(cy.page, 300);
  const overflow = await cy.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  t.check(!overflow, 'the table fits a 390 px phone without sideways scrolling');
  await t.shot(cy, 'dalmuti-phone');

  const errors = [ana, bo, cy, di].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
