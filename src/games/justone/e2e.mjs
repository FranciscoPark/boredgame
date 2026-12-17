/**
 * Just One, full game in the browser: three friends on separate devices plus two computer players
 * (five seats, the owner's usual table). The host picks the English word cards; every move goes
 * through the screen: numbers, typed clues, striking and restoring in the review, confirming,
 * typed guesses (right, judged wrong, judged close-but-right), a pass. On the wire, the guesser
 * never receives the mystery word and no clue giver receives another's clue before the review.
 * One player drops mid-game (the computer moves for them after the away wait) and comes back to
 * the same seat. Then the results, a rematch, and no page errors.
 * Run with: npm run build && npm run e2e -- justone
 */

/**
 * Host timing for this check (scripts/e2e.mjs restarts the host with it; server env only, never set by a
 * normal host): an away player's wait is 1.5 s (3 s in the other checks, 20 in a real game). The check
 * plays through several of the away player's decisions, each one waiting that long; it checks that the
 * computer steps in, not how long the wait is (No Thanks and the shell checks watch the countdown).
 */
export const hostEnv = { BOREDGAME_AWAY_SEC: '1.5' };
export default async function justone(t) {
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'justone');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link, main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="jo-words-en"]');
  await bo.page.waitForSelector('[data-testid="jo-words-en"][aria-checked="true"]');
  t.check(true, 'the host chose English word cards; the others see it');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="jo"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computers)');
  const strip = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(strip.join() === [0, 1, 2, 3, 4].map((i) => `table-seat-${i}`).join(), `the seat strip lists the players in the drawn play order (${strip.join(', ')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no notice about the drawn order: the seat strip shows it');

  let players = [ana, bo, cy];
  const live = () => players.filter((p) => p.page && !p.page.isClosed());
  const game = (p) => t.lastRoom(p)?.game;
  const seatOf = (p) => t.lastRoom(p)?.you;
  /** The word, as a clue giver sees it (the test reads it to type right or wrong guesses). */
  const secret = () => live().map(game).find((g) => g?.word && g.phase !== 'reveal' && g.phase !== 'done')?.word;
  let cardSeen = 0;
  let plan = { strike: null, index: -1, restore: false };
  const guessPlan = ['right', 'wrong', 'close', 'pass'];
  const shots = {};
  const did = { right: 0, wrong: 0, close: 0, pass: 0, strike: 0, restore: 0, unknown: 0 };

  /** One pass over every live browser: do whatever its screen asks for. */
  async function step() {
    for (const p of live()) {
      const page = p.page;
      const g = game(p);
      if (!g) continue;
      if (g.cardNo !== cardSeen) {
        cardSeen = g.cardNo;
        if (plan.strike && !plan.restore) plan.restore = true;
      }
      const has = async (sel) => !!(await page.$(sel));
      const num = await page.$('[data-testid^="jo-num-"]:not([disabled])');
      if (num) {
        await num.click().catch(() => {});
        continue;
      }
      if (await has('[data-testid="jo-clue-0"]')) {
        // Once, a clue giver does not know the word and asks for another number.
        if (!did.unknown && (await has('[data-testid="jo-unknown"]'))) {
          did.unknown++;
          await page.click('[data-testid="jo-unknown"]').catch(() => {});
          continue;
        }
        // Ana and Bo write the same clue on even cards, so the review has a match to strike.
        const same = g.cardNo % 2 === 0 && (p === ana || p === bo);
        const word = same ? `same${g.cardNo}x` : `${p.name.toLowerCase()}${'abcdefghijklm'[g.cardNo - 1]}clue`;
        await page.fill('[data-testid="jo-clue-0"]', word).catch(() => {});
        await page.click('[data-testid="jo-clue-send"]').catch(() => {});
        continue;
      }
      if (await has('[data-testid="jo-confirm"]')) {
        // The first review with two friends giving clues: one strikes a clean clue, the next restores it.
        const tiles = g.clues ?? [];
        if (!shots.review) shots.review = await t.shot(p, 'justone-review').then(() => true);
        if (!did.strike) {
          const i = tiles.findIndex((c) => !c.struck);
          if (i >= 0) {
            plan = { strike: p, index: i, restore: false };
            did.strike++;
            await page.click(`[data-testid="jo-clue-tile-${i}-toggle"]`).catch(() => {});
            continue;
          }
        }
        if (plan.strike && plan.strike !== p && !plan.restore) {
          if (!tiles[plan.index]?.struck) continue; // the strike has not reached this screen yet
          plan.restore = true;
          did.restore++;
          await page.click(`[data-testid="jo-clue-tile-${plan.index}-toggle"]`).catch(() => {});
          continue;
        }
        if (plan.strike === p && !plan.restore) continue;
        await page.click('[data-testid="jo-confirm"]').catch(() => {});
        continue;
      }
      if (await has('[data-testid="jo-guess"]')) {
        const word = secret();
        const kind = guessPlan[(g.cardNo - 1) % guessPlan.length];
        if (kind === 'pass' || !word) {
          did.pass++;
          await page.click('[data-testid="jo-pass"]').catch(() => {});
        } else {
          did[kind]++;
          await page.fill('[data-testid="jo-guess"]', kind === 'right' ? word : kind === 'close' ? `${word}s` : 'zzqxv');
          await page.click('[data-testid="jo-guess-send"]').catch(() => {});
        }
        continue;
      }
      if (await has('[data-testid="jo-vote-yes"]')) {
        if (!shots.judge) shots.judge = await t.shot(p, 'justone-judge').then(() => true);
        const close = g.guessClose;
        await page.click(close ? '[data-testid="jo-vote-yes"]' : '[data-testid="jo-vote-no"]').catch(() => {});
      }
    }
  }

  const playUntil = async (done, ms = 90000) => {
    const end = Date.now() + ms;
    while (!(await done())) {
      if (Date.now() > end) return false;
      await step();
      await ana.page.waitForTimeout(150);
    }
    return true;
  };

  // The first card, then a few more, through the screen.
  t.check(await playUntil(async () => (game(ana)?.history.length ?? 0) >= 1), 'the first card was played through the screen');
  await t.shot(ana, 'justone-table');

  // The room chat is the 전체채팅 pill in the dock at the bottom right, next to the pill for the cards played so far: a line that arrives while it is closed is counted on the pill; opening it clears the count; Escape closes it.
  t.check(!(await ana.page.$('[data-testid="rail-chat"]')), 'Just One uses the dock: no chat button in the rail');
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
  await ana.page.click('[data-testid="pd-log"]');
  t.check((await ana.page.$$('[data-testid="pd-lines"] li')).length === game(ana).history.length, 'the log pill lists the cards played so far');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  t.check(!(await ana.page.$('[data-testid="jo-history-0"]')), 'the dock replaces the list of cards under the felt');

  // Cy drops mid-game; the others play on, and the computer moves for Cy after the away wait.
  t.check(await playUntil(async () => (game(ana)?.history.length ?? 0) >= 3), 'three cards played');
  const cyFrames = cy.frames.length;
  const cySeat = seatOf(cy);
  await cy.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${cySeat}"]`);
  t.check(true, 'the table shows Cy as away');
  const before = game(ana).history.length;
  t.check(await playUntil(async () => (game(ana)?.history.length ?? 0) >= before + 2, 60000), 'the game went on for two cards with Cy away (the computer wrote, confirmed, judged or guessed for Cy)');
  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="jo"]');
  t.check(seatOf(cy) === cySeat && cy.frames.length > cyFrames, 'Cy came back to the same seat from the room link');

  // A look at the phone width.
  const phone = await t.player('Phone', { viewport: { width: 390, height: 800 } });
  await phone.page.goto(`${t.base}/?rules=justone`);
  await phone.page.waitForSelector('[data-testid="rules-controls"]');
  t.check(true, 'the rulebook page opens');
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  await bo.page.click('[data-testid="drawer-close"]');
  t.check(true, 'the rulebook opens inside the game');

  players = [ana, bo, cy];
  t.check(await playUntil(async () => !!(await ana.page.$('[data-testid="results"]')), 180000), 'the game reaches the results');
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');
  await t.shot(ana, 'justone-results');

  const final = game(ana);
  const result = t.lastRoom(ana).result;
  t.check(final.history.length >= 7 && final.won.length + final.lostCount === 13, `13 cards accounted for: ${final.won.length} won, ${final.lostCount} lost over ${final.history.length} cards played`);
  t.check(result.standings.length === 5 && result.standings.every((s) => s.rank === 1 && s.score === final.won.length), 'everyone shares first place and the team score');
  t.check(await ana.page.isVisible('[data-testid="jo-final"]'), 'the final score and its rating show under the results');
  const head = (await ana.page.textContent('[data-testid="results-head"]')).trim();
  t.check(head === `Team score: ${final.won.length} of 13` && (await ana.page.isVisible('[data-testid="results-detail"]')) && !(await ana.page.$('[data-testid="results-team"]')), `the results read as the team's score and its rating, not a shared win (${head})`);
  t.check(t.lastRoom(ana).tally.length === 0, 'a cooperative game adds no wins to the room tally');
  const outcomes = new Set(final.history.map((h) => h.outcome));
  t.check(outcomes.has('right') && (outcomes.has('wrong') || outcomes.has('pass')), `cards went different ways: ${[...outcomes].join(', ')}`);
  t.check(did.right > 0 && did.wrong + did.close > 0 && did.strike > 0 && did.restore > 0 && did.unknown > 0, `the screen was used for every step: ${JSON.stringify(did)}`);
  t.check(final.history.some((h) => h.clues.some((c) => c.auto === 'same')), 'matching clues were struck automatically');

  // On the wire: the guesser never had the word, and no giver had another's clue before the review.
  const words = final.history.map((h) => h.word);
  let leaks = [];
  for (const p of [ana, bo, cy]) {
    for (const f of p.frames) {
      const m = JSON.parse(f);
      if (m.t !== 'room' || !m.room.game) continue;
      const g = m.room.game;
      if (m.room.gameNo !== 1 || g.phase === 'reveal' || g.phase === 'done') continue;
      const word = words[g.history.length];
      if (!word) continue;
      // Past cards are public (history); only the card in play can leak. Match string values, not the JSON
      // text: a card word can also be a field name ("history" is a card, and every view has a history key).
      const { history: _past, ...rest } = g;
      const values = new Set();
      JSON.stringify(rest, (_k, v) => (typeof v === 'string' && values.add(v), v));
      if (g.guesser === m.room.you && values.has(word)) leaks.push(`${p.name} (guesser) saw "${word}" in ${g.phase}`);
      if (g.phase === 'clue' && g.clues !== null) leaks.push(`${p.name} received clues while writing`);
      if (g.phase === 'clue') {
        const all = final.history[g.history.length]?.clues ?? [];
        const mine = all.filter((c) => c.seat === m.room.you).map((c) => c.text);
        const others = all.filter((c) => c.seat !== m.room.you && !mine.includes(c.text)).map((c) => c.text);
        // Only the fields that carry clues: a clue is often another card word, so the rest of the view
        // holds it for innocent reasons (the computer writes "letter" for "write" once "letter" is in
        // `won`; the card's word before an "unknown" can be a clue for the word played after it).
        const clueText = JSON.stringify({ clues: g.clues, myClues: g.myClues, guess: g.guess });
        for (const o of others) if (clueText.includes(`"${o}"`)) leaks.push(`${p.name} saw clue "${o}" while writing`);
      }
    }
  }
  t.check(leaks.length === 0, `no browser received a secret too early${leaks.length ? `: ${leaks.slice(0, 3).join(' | ')}` : ''}`);

  // Rematch: same seats, a fresh pile.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.waitForSelector(`[data-testid="table-seat-${seatOf(bo)}"] .chip.good`);
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="jo"][data-card="1"]');
  t.check(t.lastRoom(bo).gameNo === 2 && t.lastRoom(bo).game.history.length === 0, 'the host started a rematch with a new pile');
  for (const p of [ana, cy]) await p.page.waitForSelector('[data-testid="jo"][data-card="1"]');
  const selves = [ana, bo, cy].map((p) => {
    const r = t.lastRoom(p);
    return `${p.name}:${r.gameNo === 2 ? r.seats[r.you]?.name : `game ${r.gameNo}`}`;
  });
  t.check(selves.join() === 'Ana:Ana,Bo:Bo,Cy:Cy', `after the rematch's new draw everyone still sits as themselves (${selves.join(', ')})`);

  const errors = [ana, bo, cy, phone].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
