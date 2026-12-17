/**
 * Avalon, full game in the browser: three friends on separate devices plus two computer players (five
 * seats, the owner's usual table). Every room view each browser received is checked against the roles
 * revealed at the end: nobody ever saw another seat's role, only what their own role knows. One player
 * drops during the role check, the computer answers for them once the away wait runs out, the host hands
 * the seat over and the player takes it back. Proposals, votes and quests are played through the real
 * buttons until the results screen, then a rematch.
 * Run with: npm run build && npm run e2e -- avalon
 */
import { knowledge } from './engine.ts';

const exists = async (page, sel) => !page.isClosed() && !!(await page.$(sel));

/** One decision for this browser, if the screen offers one. Returns what it did, or null. */
async function step(p, t, opts) {
  const { page } = p;
  if (!page || page.isClosed()) return null;
  try {
    if (await exists(page, '[data-testid="av-seen"]')) {
      await page.click('[data-testid="av-seen"]');
      return 'seen';
    }
    if (await exists(page, '[data-testid="av-propose"]')) {
      const g = t.lastRoom(p).game;
      const size = g.teamSizes[g.quest];
      const seats = await page.$$('button[data-testid^="av-seat-"]');
      // Leaders put themselves first, then the next seats around the table.
      const order = [g.me, ...Array.from({ length: g.names.length }, (_, i) => (g.me + 1 + i) % g.names.length).filter((i) => i !== g.me)];
      for (const i of order.slice(0, size)) await page.click(`[data-testid="av-seat-${i}"]`);
      if (seats.length !== g.names.length) return null;
      await page.click('[data-testid="av-propose"]:not([disabled])');
      return 'propose';
    }
    if (await exists(page, '[data-testid="av-approve"]')) {
      const reject = opts.rejectFirst && t.lastRoom(p).game.history.length === 0;
      await page.click(reject ? '[data-testid="av-reject"]' : '[data-testid="av-approve"]');
      return reject ? 'reject' : 'approve';
    }
    if (await exists(page, '[data-testid="av-success"]')) {
      const evil = await exists(page, '[data-testid="av-fail"]:not([disabled])');
      await page.click(evil ? '[data-testid="av-fail"]' : '[data-testid="av-success"]');
      return evil ? 'fail' : 'success';
    }
    for (const confirm of ['av-lady-go', 'av-assassinate']) {
      if (await exists(page, `[data-testid="${confirm}"]`)) {
        await page.click('button[data-testid^="av-seat-"]');
        await page.click(`[data-testid="${confirm}"]:not([disabled])`);
        return confirm;
      }
    }
  } catch {
    // The view moved on under the click (another player finished the step): try again next round.
  }
  return null;
}

export default async function avalon(t) {
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'avalon');
  t.check(/^[A-Z0-9]{5}$/.test(code), `room ${code} opened from the main page`);
  await t.joinByLink(bo, code);
  await t.joinByCode(cy, code);
  await ana.page.waitForFunction(() => document.querySelectorAll('[data-testid^="seat-"].human').length === 3);
  t.check(true, 'two friends joined (link and main-page code)');

  await ana.page.click('[data-testid="lobby-count-5"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  // Host options: the cast line follows the boxes.
  await t.setBox(ana.page, '[data-testid="av-opt-oberon"]', true);
  const cast = await ana.page.textContent('[data-testid="av-opt-cast"]');
  t.check(/2 evil/.test(cast) && /Morgana/.test(cast) && !/Oberon/.test(cast), `five players: two evil, Oberon left out while Morgana is in (${cast})`);
  await t.setBox(ana.page, '[data-testid="av-opt-oberon"]', false);
  t.check(await bo.page.isDisabled('[data-testid="av-opt-mordred"]'), 'only the host can change the roles');
  await t.setBox(ana.page, '[data-testid="av-opt-lady"]', true);
  t.check(true, 'the host switched on the Lady of the Lake');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, cy]) await p.page.waitForSelector('[data-testid="av"]');
  t.check((await ana.page.$$('[data-testid^="table-seat-"]')).length === 5, 'five seats at the table (three friends and two computer players)');
  t.check(await ana.page.isVisible('[data-testid="av-role"]'), 'each player sees their own role card');
  // The play order is drawn at every start: seats follow the person, not the join order.
  const seatOf = (p) => t.lastRoom(p).you;
  const seat = { ana: seatOf(ana), bo: seatOf(bo), cy: seatOf(cy) };
  t.check(new Set(Object.values(seat)).size === 3 && Object.values(seat).every((s) => s >= 0 && s < 5), `each friend has a seat in the drawn order (Ana ${seat.ana}, Bo ${seat.bo}, Cy ${seat.cy})`);
  const strip = await ana.page.$$eval('[data-testid="seat-strip"] [data-testid^="table-seat-"]', (els) => els.map((e) => e.dataset.testid));
  t.check(strip.length === 5 && strip.every((id, i) => id === `table-seat-${i}`), `the seat strip lists the players in play order (${strip.join(', ')})`);
  t.check(!(await ana.page.$('[data-testid="order-notice"]')), 'no notice about the drawn order: the seat strip shows it');
  await t.shot(ana, 'avalon-night');

  // Cy drops during the role check. The others press Ready; the computer answers for Cy when the wait runs out.
  await cy.page.close();
  await ana.page.waitForSelector(`[data-testid="away-${seat.cy}"]`);
  t.check(true, 'the table shows Cy as away');
  for (const p of [ana, bo]) await p.page.click('[data-testid="av-seen"]');
  await ana.page.waitForSelector(`[data-testid="countdown-${seat.cy}"]`);
  t.check(true, 'a countdown runs for the away player');
  await ana.page.waitForFunction(() => document.querySelector('[data-testid="av"]')?.dataset.phase !== 'night', null, { timeout: 20000 });
  t.check(true, 'the computer pressed Ready for Cy; the first proposal began');

  await ana.page.click(`[data-testid="bot-seat-${seat.cy}"]`);
  await ana.page.waitForSelector(`[data-testid="botctl-${seat.cy}"]`);
  t.check(true, 'the host handed the away seat to the computer');
  cy.attach(await cy.ctx.newPage());
  await cy.page.goto(`${t.base}/?room=${code}`);
  await cy.page.waitForSelector('[data-testid="reclaim"]');
  await cy.page.click('[data-testid="reclaim"]');
  await ana.page.waitForSelector(`[data-testid="botctl-${seat.cy}"]`, { state: 'detached' });
  t.check((await cy.page.isVisible('[data-testid="av-role"]')) && seatOf(cy) === seat.cy, 'Cy came back to the same seat and took it back');

  await bo.page.click('[data-testid="open-rules"]');
  await bo.page.waitForSelector('[data-testid="drawer-rules"] [data-testid="rules-controls"]');
  t.check(true, 'the rulebook opens inside the game');
  await bo.page.click('[data-testid="drawer-close"]');

  // The room chat is the 전체채팅 pill in the dock at the bottom right (next to the proposals pill): a line that arrives while it is closed is counted on the pill; opening it clears the count.
  t.check(!(await ana.page.$('[data-testid="rail-chat"]')), 'Avalon uses the dock: no chat button in the rail');
  await bo.page.click('[data-testid="pd-chat"]');
  await bo.page.fill('[data-testid="chat-input"]', 'hello from the dock');
  await bo.page.press('[data-testid="chat-input"]', 'Enter');
  await bo.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count');
  t.check((await ana.page.textContent('[data-testid="pd-chat"] .pd-count')) === '1', 'a chat line shows as an unread count on the chat pill while it is closed');
  await ana.page.click('[data-testid="pd-chat"]');
  await ana.page.waitForSelector('[data-testid="chat-line"]:has-text("hello from the dock")');
  await ana.page.waitForSelector('[data-testid="pd-chat"] .pd-count', { state: 'detached' });
  t.check(true, 'opening the chat clears the count and shows the line');
  await ana.page.keyboard.press('Escape');
  await ana.page.waitForSelector('[data-testid="pd-pop"]', { state: 'hidden' });
  t.check(true, 'Escape closes the panel');

  // Play it out through the buttons. The humans reject the very first proposal, then approve everything.
  const players = [ana, bo, cy];
  const did = new Set();
  let shotVote = false;
  const end = Date.now() + 150000;
  while (!(await exists(ana.page, '[data-testid="results"]')) && Date.now() < end) {
    for (const p of players) {
      const a = await step(p, t, { rejectFirst: true });
      if (a) did.add(a);
    }
    if (!shotVote && (await exists(ana.page, '[data-testid="pd-log"] .pd-count'))) {
      shotVote = true;
      // The first proposal (hot when rejected or when you are on the team, so either verdict) is a line in the proposals pill.
      await ana.page.click('[data-testid="pd-log"]');
      await ana.page.waitForSelector('[data-testid="pd-lines"] li');
      const line = await ana.page.textContent('[data-testid="pd-lines"] li');
      t.check(/Quest 1/.test(line) && /Proposal 1/.test(line) && /(rejected|approved) \d:\d/.test(line), `the proposals pill lists the first proposal of quest 1 (${line.trim()})`);
      await ana.page.keyboard.press('Escape');
      await t.shot(ana, 'avalon-table');
    }
    await ana.page.waitForTimeout(150);
  }
  t.check(await exists(ana.page, '[data-testid="results"]'), 'the game reaches the results');
  t.check(did.has('approve') && did.has('reject'), `players voted through the buttons (${[...did].join(', ')})`);
  for (const p of [bo, cy]) await p.page.waitForSelector('[data-testid="results"]');

  const final = t.lastRoom(ana).game;
  const roles = final.roles;
  t.check(Array.isArray(roles) && roles.length === 5, 'every role is revealed at the end');
  // Ana and Bo reject the first proposal through the buttons. Cy's seat can still be the computer's for that vote (handed over
  // just before), so the proposal may pass 3 to 2: the record must show the two rejections and the outcome the votes give.
  const first = final.history[0];
  t.check(
    !!first && first.votes[seat.ana] === false && first.votes[seat.bo] === false && first.approved === first.votes.filter(Boolean).length * 2 > first.votes.length,
    `the first proposal is in the record with Ana and Bo rejecting it (${first ? `${first.votes.filter(Boolean).length} for, ${first.approved ? 'approved' : 'rejected'}` : 'missing'})`,
  );
  const played = final.quests.filter(Boolean).length;
  t.check(played < 3 || final.lady.checks.length >= 1, `the Lady of the Lake was used after quest 2 (${final.lady.checks.length} looks, ${played} quests)`);

  // Privacy on the wire: every room view a browser received before the end carries only its own role
  // and exactly what that role knows.
  let views = 0;
  const leaks = [];
  for (const p of [ana, bo, cy]) {
    for (const f of p.frames) {
      const m = JSON.parse(f);
      if (m.t !== 'room' || !m.room.game) continue;
      const g = m.room.game;
      if (g.phase === 'done') continue;
      views++;
      const seat = m.room.you;
      if (g.roles !== null) leaks.push(`${p.name}: roles before the end`);
      if (g.myRole !== roles[seat]) leaks.push(`${p.name}: wrong own role`);
      if (JSON.stringify(g.known) !== JSON.stringify(knowledge(roles, seat))) leaks.push(`${p.name}: knows more than the role allows`);
      if (g.phase !== 'assassin' && g.evilSeats !== null) leaks.push(`${p.name}: evil revealed early`);
      if ('votes' in g) leaks.push(`${p.name}: open votes on the wire`);
      if ('cards' in g) leaks.push(`${p.name}: quest cards on the wire`);
    }
  }
  t.check(views > 20 && leaks.length === 0, `no browser saw a role or a secret it should not (${views} views checked)${leaks.length ? `: ${[...new Set(leaks)].join('; ')}` : ''}`);

  const result = t.lastRoom(ana).result;
  const winners = result.standings.filter((s) => s.rank === 1).map((s) => s.seat);
  const side = (r) => (['assassin', 'morgana', 'mordred', 'oberon', 'minion'].includes(r) ? 'evil' : 'good');
  t.check(winners.length > 0 && winners.every((s) => side(roles[s]) === final.winner), `the winning side (${final.winner}, ${final.reason}) shares first place`);
  const head = await ana.page.textContent('[data-testid="results-head"]');
  const team = await ana.page.textContent('[data-testid="results-team"]');
  const winnerNames = winners.map((s) => t.lastRoom(ana).seats[s].name);
  t.check(head.trim() === (final.winner === 'good' ? 'Good wins!' : 'Evil wins!') && winnerNames.every((n) => team.includes(n)) && (await ana.page.isVisible('[data-testid="results-detail"]')), `the results read as a team win with its members and how (${head.trim()} ${team.trim()})`);
  const note = await ana.page.textContent('[data-testid="standing-0"]');
  t.check(/Merlin|Percival|servant|Assassin|Morgana|Minion/.test(note), `the results show each role (${note.trim()})`);
  await t.shot(ana, 'avalon-results');

  await bo.page.click('[data-testid="ready"]');
  await ana.page.click('[data-testid="rematch"]');
  await bo.page.waitForSelector('[data-testid="av"][data-phase="night"]');
  t.check(t.lastRoom(bo).gameNo === 2, 'the host started a rematch with new roles');
  for (const p of [ana, bo, cy]) await p.page.waitForFunction(() => document.querySelector('[data-testid="av"]')?.dataset.phase === 'night');
  const reseated = [ana, bo, cy].map((p) => {
    const r = t.lastRoom(p);
    return { name: p.name, gameNo: r.gameNo, seat: r.you, at: r.seats[r.you]?.name };
  });
  t.check(reseated.every((r) => r.gameNo === 2 && r.at === r.name), `after the rematch every player still sits under their own name (${reseated.map((r) => `${r.name}: seat ${r.seat}`).join(', ')})`);

  const errors = [ana, bo, cy].flatMap((p) => p.errors.map((e) => `${p.name}: ${e}`));
  t.check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}
