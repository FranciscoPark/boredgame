/**
 * 6 nimmt!, full game in the browser: three friends on separate devices plus two computer players
 * (five seats, the owner's usual table), the host's target option, hidden hands and picks checked on
 * the wire, a player who drops mid-game (the computer moves for them once their wait runs out, the host
 * hands the seat over and they take it back), forced row choices and round ends through the real
 * buttons, the results and a rematch.
 * Run with: npm run build && npm run e2e -- sixnimmt
 */

/** One move for whoever this page is waiting on: play a card, take a row, or continue to the next round. */
async function move(p) {
  const page = p.page;
  if (!page || page.isClosed()) return false;
  try {
    if (await page.$('[data-testid="sn-play"]')) {
      const cards = await page.$$('[data-testid^="sn-card-"]:not([disabled])');
      if (!cards.length) return false;
      await cards[Math.floor(Math.random() * cards.length)].click();
      await page.click('[data-testid="sn-play"]:not([disabled])', { timeout: 2000 });
      return true;
    }
    const rows = await page.$$('[data-testid^="sn-take-"]');
    if (rows.length) {
      await rows[0].click();
      return true;
    }
    if (await page.$('[data-testid="sn-next"]')) {
      await page.click('[data-testid="sn-next"]', { timeout: 2000 });
      return true;
    }
  } catch {
    /* the view changed under the click (a reveal, a reconnect): try again next pass */
  }
  return false;
}

const phase = (p) => p.page.evaluate(() => document.querySelector('[data-testid="sn"]')?.dataset.phase ?? null);
const turnKey = (p) => p.page.evaluate(() => {
  const el = document.querySelector('[data-testid="sn"]');
  return el ? `${el.dataset.round}.${el.dataset.turn}` : '';
});

export default async function sixnimmt(t) {
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'sixnimmt');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link, main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="sn-target-33"]');
  await bo.page.waitForSelector('[data-testid="sn-target-33"][aria-checked="true"]');
  t.check(await bo.page.isDisabled('[data-testid="sn-target-33"]'), 'the host set the target to 33; the others see it and cannot change it');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="sn"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computer players)');
  t.check((await ana.page.$$('.sn-row')).length === 4, 'four rows start the table');

  // Hidden hands: each browser only ever receives its own hand.
  const hands = [ana, bo, cy].map((p) => t.lastRoom(p).game.hand);
  t.check(hands.every((h) => h.length === 10), 'everyone holds ten cards');
  const leaks = () => {
    let leaked = false;
    for (const [i, p] of [ana, bo, cy].entries()) {
      const all = p.frames.join('\n');
      for (const [j, h] of hands.entries()) if (i !== j && all.includes(`"hand":${JSON.stringify(h)}`)) leaked = true;
    }
    return leaked;
  };
  t.check(!leaks(), "no browser received another player's hand");
  await t.shot(ana, 'sixnimmt-table');

  const seen = new Set();
  // A pick stays secret until everyone has chosen.
  const anaCard = hands[0][0];
  await ana.page.click(`[data-testid="sn-card-${anaCard}"]`);
  await ana.page.click('[data-testid="sn-play"]');
  await ana.page.waitForSelector('[data-testid="sn-play"]', { state: 'detached' });
  await bo.page.waitForTimeout(300);
  const boView = t.lastRoom(bo).game;
  t.check(boView.picked[0] === true && boView.myPick === null && boView.queue.length === 0, 'the others see that Ana chose, not what');
  const boFrames = bo.frames.join('\n');
  t.check(!boFrames.includes(`"myPick":${anaCard}`), "Ana's choice never reached Bo before the reveal");

  t.check(await move(bo), 'Bo chose a card and pressed Play');
  t.check(await move(cy), 'Cy chose a card and pressed Play');
  // Ana played her lowest card: it may be lower than every row, and then she must choose one to take.
  for (const stop = Date.now() + 20000; (await turnKey(ana)) !== '1.1' && Date.now() < stop; ) {
    if (await ana.page.$('[data-testid^="sn-take-"]')) seen.add('choose-mine');
    await move(ana);
    await ana.page.waitForTimeout(100);
  }
  t.check((await turnKey(ana)) === '1.1', 'turn 1 revealed and placed, lowest first');
  const placed = t.lastRoom(ana).game.placed;
  t.check(placed.length === 5 && placed.every((p, i) => i === 0 || p.card > placed[i - 1].card), 'five cards placed in rising order');

  // Cy drops mid-game. The others play; after the away wait the computer moves for Cy.
  await cy.page.close();
  await ana.page.waitForSelector('[data-testid="away-2"]');
  t.check(true, 'the table shows Cy as away');
  const before = await turnKey(ana);
  const until = Date.now() + 25000;
  while ((await turnKey(ana)) === before && Date.now() < until) {
    await move(ana);
    await move(bo);
    await ana.page.waitForTimeout(150);
  }
  t.check((await turnKey(ana)) !== before, 'the computer moved for Cy when the wait ran out; the game went on');

  // The host hands Cy's seat to the computer; Cy comes back on the same device and takes it back.
  await ana.page.click('[data-testid="bot-seat-2"]');
  await ana.page.waitForSelector('[data-testid="botctl-2"]');
  t.check(true, 'the host handed the away seat to the computer');
  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="reclaim"]');
  t.check(true, 'Cy rejoined the same seat from the room link');
  await cy.page.click('[data-testid="reclaim"]');
  await ana.page.waitForSelector('[data-testid="botctl-2"]', { state: 'detached' });
  t.check(true, 'Cy took the seat back');
  t.check(t.lastRoom(cy).game.hand.length === t.lastRoom(ana).game.hand.length, 'Cy has a hand of the same size as everyone else');

  // Rules from inside the game.
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  // Play out the rest through the buttons, noting the moments the game reached.
  const players = [ana, bo, cy];
  const end = Date.now() + 240000;
  let roundShot = false;
  while (!(await ana.page.$('[data-testid="results"]'))) {
    if (Date.now() > end) break;
    for (const p of players) {
      const ph = await phase(p).catch(() => null);
      if (ph) seen.add(ph);
      if (ph === 'choose' && (await p.page.$('[data-testid^="sn-take-"]'))) seen.add('choose-mine');
      if (ph === 'roundEnd' && !roundShot) {
        roundShot = true;
        await t.shot(p, 'sixnimmt-round-end');
      }
      await move(p);
    }
    await ana.page.waitForTimeout(120);
  }
  t.check(await ana.page.isVisible('[data-testid="results"]'), 'the game reaches the results');
  t.check(seen.has('roundEnd'), 'at least one round ended and everyone continued with Next round');
  console.log(`  (phases seen: ${[...seen].join(', ')})`);
  if (seen.has('choose-mine')) t.check(true, 'a player took a row with a card lower than every row, through the row buttons');
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');
  const room = t.lastRoom(ana);
  const game = room.game;
  t.check(room.result.standings.length === 5 && room.result.standings[0].rank === 1, 'everyone is ranked, a winner first');
  t.check(game.scores.some((s) => s >= 33), `someone reached the target (totals ${game.scores.join(', ')})`);
  const best = Math.min(...game.scores);
  t.check(room.result.standings.filter((s) => s.rank === 1).every((s) => game.scores[s.seat] === best), 'the fewest bullheads wins');
  t.check(await ana.page.isVisible('[data-testid="sn-summary"]'), 'the final score table is shown under the results');
  const heading = await ana.page.textContent('#results-head');
  t.check(/wins!|Shared win/.test(heading), `results heading: ${heading}`);
  t.check(!leaks(), 'still no hand leaked over the whole game');
  await t.shot(ana, 'sixnimmt-results');

  // Rematch: same seats, a new deal.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.waitForSelector('[data-testid="table-seat-1"] .chip.good');
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="sn"][data-round="1"][data-turn="0"]');
  t.check(t.lastRoom(bo).gameNo === 2 && t.lastRoom(bo).game.hand.length === 10, 'the host started a rematch for everyone');

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
