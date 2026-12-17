/**
 * 6 nimmt!, full game in the browser: three friends on separate devices plus two computer players
 * (five seats, the owner's usual table), the host's target option, hidden hands and picks checked on
 * the wire, a player who drops mid-game (the computer moves for them once their wait runs out, the host
 * hands the seat over and they take it back), forced row choices and round ends through the real
 * buttons, the results and a rematch.
 * Run with: npm run build && npm run e2e -- sixnimmt
 */

/**
 * Host timing for this check (scripts/e2e.mjs restarts the host with it; server env only, never set by a
 * normal host): a computer move waits 20 ms (150 in the other checks, 900 in a real game), an away
 * player's wait is 1.5 s (3 in the other checks, 20 in a real game), and the reveal and each card's
 * placing (1.4 s and 0.9 s per card in a real game, about 6 s a turn) run at a fiftieth of their length.
 * The checks read every room state from the WebSocket stream, so no short phase is missed.
 */
export const hostEnv = { BOREDGAME_STEP_SCALE: '0.02', BOREDGAME_BOT_DELAY_MS: '20', BOREDGAME_AWAY_SEC: '1.5' };

/**
 * One move for this player, if the game is waiting on them: play a card, take a row, or continue to the next round.
 * It acts only when the latest room state says this seat is pending and the page already shows that state, so it
 * never clicks a stale screen (a card that is about to be disabled), and every click gives up quickly instead of
 * blocking the driver.
 */
async function move(p) {
  const page = p.page;
  if (!page || page.isClosed()) return false;
  const r = latest(p);
  if (!r || !r.seats[r.you]?.pending) return false;
  try {
    const shown = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="sn"]');
      return el ? `${el.dataset.round}.${el.dataset.turn}.${el.dataset.phase}` : '';
    });
    if (shown !== key(r.game)) return false;
    const quick = { timeout: 2000 };
    if (r.game.phase === 'pick') {
      if (p.hold?.()) return false;
      const cards = await page.$$('[data-testid^="sn-card-"]:not([disabled])');
      if (!cards.length) return false;
      await cards[Math.floor(Math.random() * cards.length)].click(quick);
      await page.click('[data-testid="sn-play"]:not([disabled])', quick);
      return true;
    }
    if (r.game.phase === 'choose') {
      await page.click('[data-testid="sn-take-0"]', quick);
      return true;
    }
    if (r.game.phase === 'roundEnd') {
      if (p.beforeNext) await p.beforeNext();
      await page.click('[data-testid="sn-next"]', quick);
      return true;
    }
  } catch (e) {
    // The state moved on under the click: the driver tries again on the next state.
    (p.moveErrors ??= []).push(String(e.message ?? e).split('\n')[0]);
  }
  return false;
}

/**
 * Every room state this player has received, in order (parsed once from its WebSocket frames).
 * Checks read this stream instead of sampling the page, so a short phase (the reveal, a round end)
 * is never missed however slow the machine is.
 */
function rooms(p) {
  p.rooms ??= [];
  p.parsed ??= 0;
  for (; p.parsed < p.frames.length; p.parsed++) {
    const m = JSON.parse(p.frames[p.parsed]);
    if (m.t === 'room' && m.room?.game) p.rooms.push(m.room);
  }
  return p.rooms;
}
const games = (p) => rooms(p).map((r) => r.game);
const latest = (p) => rooms(p).at(-1);
const key = (g) => (g ? `${g.round}.${g.turn}.${g.phase}` : '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Resolve as soon as `cond()` is truthy (checked whenever a frame arrives, at worst every 50 ms); null after `ms`. */
async function until(cond, ms) {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(50)) {
    const v = cond();
    if (v) return v;
  }
  return cond() || null;
}

/**
 * Play for `players` until `done()` holds: each pass makes every possible move, then waits for the next
 * room state (not a fixed pause). `skip(p)` leaves a player out of a pass.
 */
async function drive(players, done, ms, skip = () => false) {
  for (const stop = Date.now() + ms; Date.now() < stop; ) {
    if (done()) return true;
    let moved = false;
    for (const p of players) if (!skip(p)) moved = (await move(p)) || moved;
    const counts = players.map((p) => p.frames.length);
    await until(() => done() || players.some((p, i) => p.frames.length !== counts[i]), moved ? 3000 : 250);
  }
  return !!done();
}

/** What each player last saw and could press: printed when a wait runs out, to tell a slow table from a stuck one. */
async function explain(players) {
  for (const p of players) {
    const r = latest(p);
    const g = r?.game;
    const buttons = p.page && !p.page.isClosed() ? await p.page.$$eval('[data-testid^="sn-take-"], [data-testid="sn-play"], [data-testid="sn-next"], [data-testid^="sn-card-"]:not([disabled])', (els) => els.map((e) => e.dataset.testid).join(' ')).catch((e) => `(${e.message})`) : '(closed)';
    console.log(`  [${p.name}] seat ${r?.you} ${key(g)} chooser=${g?.chooser} picked=${JSON.stringify(g?.picked)} queue=${JSON.stringify(g?.queue?.map((q) => q.card))} pending=${JSON.stringify(r?.seats?.filter((s) => s.pending).map((s) => s.seat))} buttons: ${buttons || 'none'} errors: ${(p.moveErrors ?? []).slice(-3).join(' | ') || 'none'}`);
  }
}

export default async function sixnimmt(t) {
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n, { reducedMotion: true })));
  const code = await t.openRoom(ana, 'sixnimmt');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link, main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  // The target option round-trips through the host; the game itself is played to 66, because at 33 about one
  // game in five ends in its first round and then (correctly) never shows a round end.
  await ana.page.click('[data-testid="sn-target-100"]');
  await bo.page.waitForSelector('[data-testid="sn-target-100"][aria-checked="true"]');
  t.check(await bo.page.isDisabled('[data-testid="sn-target-100"]'), 'the host changed the target; the others see it and cannot change it');
  await ana.page.click('[data-testid="sn-target-66"]');
  await bo.page.waitForSelector('[data-testid="sn-target-66"][aria-checked="true"]');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="sn"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computer players)');
  t.check((await ana.page.$$('.sn-row')).length === 4, 'four rows start the table');
  // Every start draws a new play order and reseats everyone in it, so a player's seat is read from their own room
  // view, never assumed from the join order.
  const seatOf = (p) => t.lastRoom(p).you;
  const strip = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(strip.length === 5 && strip.every((id, i) => id === `table-seat-${i}`), `the seat strip lists the players in play order (${strip.join(', ')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no notice about the drawn order: the seat strip shows it');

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

  // The room chat is the 전체채팅 pill in the dock at the bottom right (6 nimmt keeps no log, so it is the only pill): a line that arrives while it is closed is counted on the pill; opening it clears the count.
  t.check(!(await ana.page.$('[data-testid="rail-chat"]')) && !(await ana.page.$('[data-testid="pd-log"]')), '6 nimmt uses the dock with the chat pill alone: no chat button in the rail, no log pill');
  await bo.page.click('[data-testid="pd-chat"]');
  await bo.page.fill('[data-testid="chat-input"]', 'hello from the dock');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count');
  t.check((await ana.page.textContent('[data-testid="pd-chat"] .pd-count')) === '1', 'a chat line shows as an unread count on the chat pill while it is closed');
  await ana.page.click('[data-testid="pd-chat"]');
  await ana.page.waitForSelector('[data-testid="chat-line"]:has-text("hello from the dock")');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count', { state: 'detached' });
  t.check(true, 'opening the chat clears the count and shows the line');
  // The open panel keeps clear of the hand and the Play button.
  const clear = await ana.page.evaluate(() => {
    const pop = document.querySelector('[data-testid="pd-pop"]')?.getBoundingClientRect();
    const mine = [...document.querySelectorAll('.sn-mine, .sn-mine .card, .sn-play, [data-testid^="sn-take-"]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
    return !pop || mine.every((r) => r.right <= pop.left || r.left >= pop.right || r.bottom <= pop.top || r.top >= pop.bottom);
  });
  t.check(clear, 'the open chat panel does not cover the hand or the Play button');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  t.check(true, 'Escape closes the panel');

  // A pick stays secret until everyone has chosen.
  const anaCard = hands[0][0];
  await ana.page.click(`[data-testid="sn-card-${anaCard}"]`);
  await ana.page.click('[data-testid="sn-play"]');
  const boSaw = await until(() => games(bo).find((g) => g.picked[seatOf(ana)]), 10000);
  t.check(boSaw && boSaw.myPick === null && boSaw.queue.length === 0, 'the others see that Ana chose, not what');

  // Bo and Cy play; anyone whose card is lower than every row takes a row through the row buttons.
  // Nobody plays into turn 2 here, so Cy still owes a card when Cy drops below.
  const turn2 = (g) => g.round === 1 && g.turn === 1 && g.phase === 'pick';
  for (const p of [ana, bo, cy]) p.hold = () => latest(p) && turn2(latest(p).game);
  const t0 = Date.now();
  const reached = await drive([ana, bo, cy], () => games(ana).some(turn2), 60000, (p) => p.hold());
  if (!reached) await explain([ana, bo, cy]);
  t.check(reached, `turn 1 revealed and placed; the game waits for turn 2 (${Date.now() - t0} ms)`);
  for (const p of [ana, bo, cy]) p.hold = null;
  const beforeReveal = games(bo).slice(0, games(bo).findIndex((g) => g.phase === 'reveal'));
  t.check(beforeReveal.length > 0 && beforeReveal.every((g) => g.myPick !== anaCard && g.queue.length === 0 && !g.hand.includes(anaCard)), "Ana's choice never reached Bo before the reveal");
  const placed = games(ana).find(turn2)?.placed ?? [];
  t.check(placed.length === 5 && placed.every((p, i) => i === 0 || p.card > placed[i - 1].card), `five cards placed in rising order (${placed.map((p) => p.card).join(', ')})`);
  t.check(games(ana).some((g) => g.round === 1 && g.turn === 0 && g.phase === 'reveal' && g.queue.length === 5), 'all five cards were shown together before placing');

  // Cy drops mid-game. The others play; after the away wait the computer moves for Cy.
  const cySeat = seatOf(cy);
  await cy.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${cySeat}"]`);
  t.check(true, 'the table shows Cy as away');
  // Read from the first state that showed Cy away (not the latest one: on a slow machine the 3 s away wait
  // may already have run out and the computer played for Cy).
  const awayRoom = rooms(ana).find((r) => r.seats[cySeat] && !r.seats[cySeat].connected);
  t.check(awayRoom && turn2(awayRoom.game) && !awayRoom.game.picked[cySeat], 'Cy still owes a card for turn 2');
  const moved = await drive([ana, bo], () => games(ana).some((g) => g.round === 1 && g.turn === 1 && g.phase !== 'pick'), 60000);
  if (!moved) await explain([ana, bo]);
  t.check(moved, 'the computer played for Cy when the wait ran out; turn 2 was revealed');

  // The host hands Cy's seat to the computer; Cy comes back on the same device and takes it back.
  await ana.page.click(`[data-testid="bot-seat-${cySeat}"]`);
  await ana.page.waitForSelector(`[data-testid="botctl-${cySeat}"]`);
  t.check(true, 'the host handed the away seat to the computer');
  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="reclaim"]');
  t.check(true, 'Cy rejoined the same seat from the room link');
  await cy.page.click('[data-testid="reclaim"]');
  await ana.page.waitForSelector(`[data-testid="botctl-${cySeat}"]`, { state: 'detached' });
  t.check(true, 'Cy took the seat back');
  t.check(t.lastRoom(cy).game.hand.length === t.lastRoom(ana).game.hand.length, 'Cy has a hand of the same size as everyone else');

  // Rules from inside the game.
  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  // Play out the rest through the buttons; the phases are read afterwards from the stream of room states.
  const players = [ana, bo, cy];
  let roundShot = false;
  ana.beforeNext = async () => {
    if (roundShot) return;
    roundShot = true;
    await t.shot(ana, 'sixnimmt-round-end');
  };
  if (!(await drive(players, () => latest(ana)?.phase === 'over', 480000))) await explain(players);
  await ana.page.waitForSelector('[data-testid="results"]', { timeout: 10000 }).catch(() => {});
  t.check(await ana.page.isVisible('[data-testid="results"]'), 'the game reaches the results');

  const stream = games(ana);
  const lastRound = stream.at(-1).round;
  const phases = new Set(stream.map((g) => g.phase));
  console.log(`  (rounds ${lastRound}; phases seen by Ana: ${[...phases].join(', ')})`);
  t.check(lastRound >= 2, `the game went past its first round (${lastRound} rounds)`);
  // Each round before the last must have shown the round table, and the next round must have been dealt after it.
  const missing = Array.from({ length: lastRound - 1 }, (_, i) => i + 1).filter((r) => {
    const end = stream.findIndex((g) => g.round === r && g.phase === 'roundEnd');
    return end < 0 || !stream.slice(end).some((g) => g.round === r + 1 && g.turn === 0 && g.phase === 'pick');
  });
  t.check(missing.length === 0, `every round before the last ended with the round table and Next round${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
  t.check(stream.at(-1).phase === 'done' && stream.at(-1).scores.some((s) => s >= 66), 'the last round ended the game at the target');
  const chose = players.filter((p) => rooms(p).some((r) => r.game.chooser === r.you && r.game.phase === 'choose'));
  console.log(`  (players who had to choose a row: ${chose.map((p) => p.name).join(', ') || 'none'})`);
  if (chose.length) t.check(true, 'a player took a row with a card lower than every row, through the row buttons');
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');
  const room = t.lastRoom(ana);
  const game = room.game;
  t.check(room.result.standings.length === 5 && room.result.standings[0].rank === 1, 'everyone is ranked, a winner first');
  t.check(game.scores.some((s) => s >= 66), `someone reached the target (totals ${game.scores.join(', ')})`);
  const best = Math.min(...game.scores);
  t.check(room.result.standings.filter((s) => s.rank === 1).every((s) => game.scores[s.seat] === best), 'the fewest bullheads wins');
  t.check(await ana.page.isVisible('[data-testid="sn-summary"]'), 'the final score table is shown under the results');
  const heading = await ana.page.textContent('#results-head');
  t.check(/wins!|Shared win/.test(heading), `results heading: ${heading}`);
  t.check(!leaks(), 'still no hand leaked over the whole game');
  await t.shot(ana, 'sixnimmt-results');

  // Rematch: same seats, a new deal.
  await bo.page.click('[data-testid="ready"]');
  await ana.page.waitForSelector(`[data-testid="table-seat-${seatOf(bo)}"] .chip.good`);
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="sn"][data-round="1"][data-turn="0"]');
  t.check(t.lastRoom(bo).gameNo === 2 && t.lastRoom(bo).game.hand.length === 10, 'the host started a rematch for everyone');
  // The rematch draws a new order: everyone is reseated, but each page's own seat is still its own player.
  for (const p of [ana, bo, cy]) await until(() => t.lastRoom(p)?.gameNo === 2, 10000);
  t.check([ana, bo, cy].every((p) => t.lastRoom(p).seats[t.lastRoom(p).you].name === p.name), 'after the rematch every player still holds their own seat');

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
