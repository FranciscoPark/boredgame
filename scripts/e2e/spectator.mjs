/**
 * Spectators, in the browser, on the dev sample (high card): a visitor chooses to watch a lobby, chats,
 * is listed apart from the seats; the host turns spectator chat off; the game starts and the spectator
 * sees the public table only (no hand on screen or on the wire) and cannot play; a late visitor turned
 * away from a running game watches instead; a spectator who reloads comes back as a spectator; after
 * the game the spectator takes a free seat in the lobby.
 */
const enabledCard = '[data-testid^="hc-card-"]:not([disabled])';

export default async function spectators(t) {
  console.log('\n== spectators ==');
  const [ana, bo, sam, lee] = await Promise.all(['Ana', 'Bo', 'Sam', 'Lee'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'highcard');
  await t.joinByLink(bo, code);

  // A visitor opens the invite link and chooses to watch.
  await sam.page.goto(`${t.base}/?room=${code}`);
  await sam.page.fill('[data-testid="name"]', 'Sam');
  await sam.page.click('[data-testid="watch-room"]');
  await sam.page.waitForSelector('[data-testid="watch-bar"]');
  t.check(!(await sam.page.$('[data-testid="my-pin"]')) && !(await sam.page.$('[data-testid="lobby-start"]')), 'a spectator in the lobby: no seat PIN, no start button');
  await ana.page.waitForSelector('[data-testid="spectator"]:has-text("Sam")');
  const humans = await ana.page.$$eval('[data-testid^="seat-"].human', (els) => els.map((e) => e.textContent));
  t.check(humans.length === 2 && !humans.some((h) => h.includes('Sam')), 'the spectator is listed apart from the seats');
  t.check((await ana.page.textContent('[data-testid="spectators"]')).includes('(1)'), 'with a count');

  // Spectator chat, then the host turns it off.
  await sam.page.fill('[data-testid="chat-input"]', 'good luck all');
  await sam.page.press('[data-testid="chat-input"]', 'Enter');
  await bo.page.waitForSelector('[data-testid="chat-line"]:has-text("good luck all")');
  t.check((await bo.page.textContent('[data-testid="chat-line"]:has-text("good luck all")')).includes('watching'), 'a spectator can chat; the line is marked as a spectator\'s');
  await t.setBox(ana.page, '[data-testid="spectator-chat"]', false);
  await sam.page.waitForSelector('[data-testid="chat-input"]:disabled');
  t.check(true, 'the host turned spectator chat off: the spectator\'s chat box closes');

  // The game starts: the spectator sees the public table, no hand, nothing to play.
  await ana.page.click('[data-testid="lobby-count-3"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="hc-tricks-3"]');
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, sam]) await p.page.waitForSelector('[data-testid="hc"]');
  t.check(!(await sam.page.$('[data-testid^="hc-card-"]')) && (await sam.page.isVisible('[data-testid="watch-bar"]')), 'the spectator sees the table without a hand and is told it is watching');
  const hands = [ana, bo].map((p) => t.lastRoom(p).game.hand);
  const samRoom = t.lastRoom(sam);
  t.check(samRoom.spectator === true && samRoom.you === -1 && samRoom.game.hand.length === 0 && samRoom.myPin === '', 'the spectator gets the public view (seat -1), no PIN');

  // A late visitor is turned away from the running game and watches instead.
  await lee.page.goto(`${t.base}/?room=${code}`);
  await lee.page.fill('[data-testid="name"]', 'Lee');
  await lee.page.click('[data-testid="join-room"]');
  await lee.page.waitForSelector('[data-testid="watch-instead"]');
  await lee.page.click('[data-testid="watch-instead"]');
  await lee.page.waitForSelector('[data-testid="hc"]');
  t.check(t.lastRoom(lee).spectator === true, 'a visitor turned away from a running game can watch it instead');
  await ana.page.waitForFunction(() => document.querySelector('[data-testid="spectators"]')?.textContent.includes('(2)'));
  t.check(true, 'two spectators listed');

  // A spectator who reloads comes back as a spectator, not as a player.
  await sam.page.reload();
  await sam.page.waitForSelector('[data-testid="watch-bar"]');
  t.check(t.lastRoom(sam).spectator === true && (await ana.page.$$('[data-testid^="table-seat-"]')).length === 3, 'a spectator who reloads is a spectator again; the table still has three seats');

  // Play the game out.
  for (let trick = 1; trick <= 3; trick++) {
    for (const p of [ana, bo]) if (await p.page.$(enabledCard)) await p.page.click(enabledCard).catch(() => {});
    await ana.page.waitForFunction((n) => document.querySelector('[data-testid="hc"]')?.dataset.trick === String(n) || document.querySelector('[data-testid="results"]'), trick, { timeout: 15000 });
  }
  await sam.page.waitForSelector('[data-testid="results"]');
  t.check(!(await sam.page.$('[data-testid="ready"]')) && !(await sam.page.$('[data-testid="rematch"]')), 'the results for a spectator: no ready or rematch button');

  // Privacy on the wire: neither spectator ever received a hand.
  const leaked = [sam, lee].some((p) => {
    const all = p.frames.join('\n');
    return hands.some((h) => all.includes(`"hand":${JSON.stringify(h)}`)) || p.frames.some((f) => {
      const m = JSON.parse(f);
      return m.t === 'room' && m.room.game && m.room.game.hand.length > 0;
    });
  });
  t.check(!leaked, 'no spectator received a hand over the WebSocket');

  // Back in the lobby, a spectator takes the free seat.
  await ana.page.click('[data-testid="to-lobby"]');
  await sam.page.waitForSelector('[data-testid="take-seat"]');
  await sam.page.click('[data-testid="take-seat"]');
  await sam.page.waitForSelector('[data-testid="my-pin"]');
  await ana.page.waitForFunction(() => [...document.querySelectorAll('[data-testid^="seat-"].human')].some((e) => e.textContent.includes('Sam')));
  t.check(t.lastRoom(sam).spectator === false && t.lastRoom(sam).you === 2, 'a spectator took a free seat in the lobby before the next game');
  await sam.page.reload();
  await sam.page.waitForSelector('[data-testid="my-pin"]');
  t.check(t.lastRoom(sam).you === 2, 'after a reload the new player is back in that seat, not watching');

  for (const p of [ana, bo, sam, lee]) t.check(p.errors.length === 0, `spectators: no page errors for ${p.name}${p.errors.length ? `: ${p.errors.join(' | ')}` : ''}`);
  for (const p of [ana, bo, sam, lee]) await p.ctx.close();
}
