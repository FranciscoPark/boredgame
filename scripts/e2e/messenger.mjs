/**
 * The 1-to-1 messenger, in the browser, on the dev sample (high card): the dock along the bottom
 * edge has a tab per person; a message reaches its one recipient (badge, then the conversation) and never a third
 * player, not even on the wire; Enter that only finishes a Korean syllable sends nothing; the play
 * order is redrawn at the start and messages still reach the right person; a reload brings the
 * conversation back; the host switches messages off in the table menu.
 */
const tab = (name) => `[data-testid^="dm-tab-"][data-name="${name}"]`;
const badge = (name) => `${tab(name)} [data-testid="dm-badge"]`;

/** The badge really is on screen: it has a size a thumb can see, lies inside the window, and nothing paints over it. */
async function badgeShown(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return 'no badge in the page';
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    // Layout size, not the painted box: the arrival pop scales it for a moment.
    if (el.offsetWidth < 22 || el.offsetHeight < 22) return `too small (${el.offsetWidth}x${el.offsetHeight})`;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return 'outside the window';
    const top = document.elementFromPoint(x, y);
    return top && (el.contains(top) || top.closest('[data-testid^="dm-tab-"]') === el.closest('[data-testid^="dm-tab-"]')) ? '' : 'covered by something else';
  }, selector);
}

export default async function messenger(t) {
  console.log('\n== 1-to-1 messenger ==');
  const [ana, bo, cy] = await Promise.all(['Ana', 'Bo', 'Cy'].map((n) => t.player(n)));
  const code = await t.openRoom(ana, 'highcard');
  await t.joinByLink(bo, code);
  await t.joinByLink(cy, code);

  // Ana writes to Bo from the lobby.
  const secret = 'Bo only: I have the ace';
  await ana.page.waitForSelector('[data-testid="dm-dock"]');
  t.check((await ana.page.$$('[data-testid^="dm-tab-"]')).length === 2, 'the dock has a tab for each of the two other players');
  await ana.page.click(tab('Bo'));
  await ana.page.fill('[data-testid="dm-input"]', secret);
  await ana.page.press('[data-testid="dm-input"]', 'Enter');
  await ana.page.waitForSelector(`[data-testid="dm-line"]:has-text("${secret}")`);
  t.check((await ana.page.inputValue('[data-testid="dm-input"]')) === '', 'Enter sends and empties the box');

  await bo.page.waitForSelector(badge('Ana'));
  t.check((await bo.page.textContent(badge('Ana'))) === '1', "the recipient sees an unread badge of 1 on the sender's tab");
  t.check((await badgeShown(bo.page, badge('Ana'))) === '', `lobby, desktop: the badge is on screen and readable (${await badgeShown(bo.page, badge('Ana'))})`);
  t.check((await bo.page.textContent('[data-testid="dm-total"]')) === '1', 'the collapsed dock itself shows the total (1)');
  await cy.page.waitForTimeout(400);
  t.check(!(await cy.page.$('[data-testid="dm-badge"]')), 'the third player gets no badge');
  t.check(!cy.frames.some((f) => f.includes('I have the ace')), 'the third player never receives the message, not even on the wire');

  // Bo reads it (the badge goes) and answers; Ana, with the conversation open, sees it come in.
  await bo.page.click(tab('Ana'));
  await bo.page.waitForSelector(`[data-testid="dm-line"]:has-text("${secret}")`);
  t.check(!(await bo.page.$(badge('Ana'))), 'opening the conversation clears the badge');
  t.check((await bo.page.textContent('[data-testid="dm-lines"]')).includes('Only Ana sees'), 'the conversation says who else can see it');
  await bo.page.fill('[data-testid="dm-input"]', 'nice, me neither');
  await bo.page.press('[data-testid="dm-input"]', 'Enter');
  await ana.page.waitForSelector('[data-testid="dm-line"]:has-text("me neither")');
  t.check(true, 'the answer arrives live in the open conversation');

  // Korean input: the Enter that ends a composition (isComposing, or Safari's keyCode 229) sends nothing.
  const sentBefore = await ana.page.$$eval('[data-testid="dm-line"]', (els) => els.length);
  await ana.page.fill('[data-testid="dm-input"]', '안녕');
  await ana.page.$eval('[data-testid="dm-input"]', (el) => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '녕' }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }));
  });
  await ana.page.waitForTimeout(300);
  t.check((await ana.page.$$eval('[data-testid="dm-line"]', (els) => els.length)) === sentBefore && (await ana.page.inputValue('[data-testid="dm-input"]')) === '안녕', 'Enter while composing Korean sends nothing and keeps the text');
  await ana.page.press('[data-testid="dm-input"]', 'Enter');
  await bo.page.waitForSelector('[data-testid="dm-line"]:has-text("안녕")');
  t.check(true, 'the next Enter sends the whole word');
  await bo.page.click('[data-testid="dm-close"]');
  await bo.page.waitForSelector('[data-testid="dm-chat"]', { state: 'detached' });
  t.check(!(await bo.page.$('[data-testid="dm-badge"]')), 'what was read with the conversation open stays read after closing it');

  // Bo starts typing to Ana while the host starts the game: the conversation and the draft stay.
  await bo.page.click(tab('Ana'));
  await bo.page.fill('[data-testid="dm-input"]', 'half a thought');
  await ana.page.click('[data-testid="dm-close"]');
  await ana.page.click('[data-testid="lobby-count-3"]');
  await ana.page.click('[data-testid="hc-tricks-3"]');
  await ana.page.click('[data-testid="lobby-start"]');
  await Promise.all([ana, bo, cy].map((p) => p.page.waitForSelector('[data-testid="table"]')));
  t.check((await bo.page.inputValue('[data-testid="dm-input"]')) === 'half a thought', 'a conversation open when the game starts stays open, with what was typed');
  await bo.page.click('[data-testid="dm-close"]');

  // The game started (the play order is drawn again): messages still go to the right person.
  await cy.page.click(tab('Bo'));
  await cy.page.fill('[data-testid="dm-input"]', 'Cy to Bo at the table');
  await cy.page.press('[data-testid="dm-input"]', 'Enter');
  await bo.page.waitForSelector(badge('Cy'));
  t.check((await bo.page.textContent(badge('Cy'))) === '1' && (await badgeShown(bo.page, badge('Cy'))) === '', `in a game, desktop: the badge shows 1 and is on screen (${await badgeShown(bo.page, badge('Cy'))})`);
  t.check(!ana.frames.some((f) => f.includes('Cy to Bo')), 'during the game, after the seats were redrawn: Bo gets it, Ana does not');

  // Too many at once: the server turns one down, and it comes back into the box instead of vanishing.
  // (Keep sending until one is refused: how many still count from before depends on timing.)
  let last = '';
  for (let i = 1; i <= 12 && !(await cy.page.$('[data-testid="toast"]')); i++) {
    last = `quick ${i}`;
    await cy.page.fill('[data-testid="dm-input"]', last);
    await cy.page.press('[data-testid="dm-input"]', 'Enter');
    await cy.page.waitForTimeout(80);
  }
  await cy.page.waitForSelector('[data-testid="toast"]');
  await cy.page.waitForFunction((v) => document.querySelector('[data-testid="dm-input"]')?.value === v, last, { timeout: 5000 });
  await bo.page.waitForTimeout(300);
  t.check(!bo.frames.some((f) => f.includes(`"${last}"`)), `a message the server refuses (too fast) is not delivered and is back in the box ("${last}")`);
  await cy.page.click('[data-testid="dm-close"]');
  await t.shot(bo, 'messenger-table-badge');

  // Bo reloads: the conversations come back.
  await bo.page.reload();
  await bo.page.waitForSelector('[data-testid="table"]');
  await bo.page.click(tab('Ana'));
  await bo.page.waitForSelector(`[data-testid="dm-line"]:has-text("${secret}")`);
  t.check((await bo.page.$$('[data-testid="dm-line"]')).length === 3, 'after a reload the conversation is all there');
  await t.shot(bo, 'messenger-table-open');
  await bo.page.click('[data-testid="dm-close"]');

  // The dock sits under the left column: it covers nothing of the game screen.
  const [dockBox, screenBox] = await Promise.all([bo.page.locator('[data-testid="dm-dock"]').boundingBox(), bo.page.locator('[data-testid="game-screen"]').boundingBox()]);
  t.check(dockBox.x + dockBox.width <= screenBox.x, `the dock stays left of the game screen (dock right edge ${Math.round(dockBox.x + dockBox.width)}, game from ${Math.round(screenBox.x)})`);

  // A phone: the dock shrinks to avatars with the count on the corner; a message still shows a number.
  await bo.page.setViewportSize({ width: 390, height: 800 });
  await ana.page.click(tab('Bo'));
  await ana.page.fill('[data-testid="dm-input"]', 'ping on a phone');
  await ana.page.press('[data-testid="dm-input"]', 'Enter');
  await bo.page.waitForFunction((s) => document.querySelector(s)?.textContent === '1', badge('Ana'), { timeout: 5000 });
  t.check((await badgeShown(bo.page, badge('Ana'))) === '', `in a game, phone width: the badge shows 1 and is on screen (${await badgeShown(bo.page, badge('Ana'))})`);
  await t.shot(bo, 'messenger-phone-badge');
  await bo.page.setViewportSize({ width: 1280, height: 800 });
  await ana.page.click('[data-testid="dm-close"]');

  // The host switches messages off from the table menu: the dock goes away for everyone.
  await ana.page.click('[data-testid="open-menu"]');
  await t.setBox(ana.page, '[data-testid="drawer-menu"] [data-testid="dm-switch"]', false);
  await bo.page.waitForSelector('[data-testid="dm-dock"]', { state: 'detached' });
  t.check(true, 'the host switched messages off: the dock is gone');

  for (const p of [ana, bo, cy]) t.check(p.errors.length === 0, `no page errors for ${p.name}${p.errors.length ? `: ${p.errors.join(' | ')}` : ''}`);
  await Promise.all([ana, bo, cy].map((p) => p.ctx.close()));
}
