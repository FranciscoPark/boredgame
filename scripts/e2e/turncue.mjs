/**
 * The "your turn" cue (src/ui/TurnCue.tsx), in the browser, on No Thanks: two friends and a computer player,
 * plus a spectator. The cue shows on the screen of the player whose turn starts and nobody else's (not the
 * other player, not the spectator); once per turn, not after taking a card (No Thanks: you then decide again,
 * the same turn); not after a reload mid-turn. It never blocks a tap, never makes a phone-width page scroll
 * sideways, and with reduced motion it shows without moving. Screenshots: screenshots/e2e-turncue-*.png
 */
const DECIDE = '[data-testid="nt-decide"]';
const CUE = '[data-testid="turn-cue"]';

export default async function turnCue(t) {
  console.log('\n== your-turn cue ==');
  const ana = await t.player('Ana', { viewport: { width: 390, height: 844 }, theme: 'arcade' });
  const bo = await t.player('Bo', { theme: 'rulebook' });
  const sam = await t.player('Sam');
  await bo.page.emulateMedia({ reducedMotion: 'reduce' });
  // Each page notes, the moment a cue appears, what it looks like (it is on screen for 1.5 s only).
  for (const p of [ana, bo, sam])
    await p.ctx.addInitScript(() => {
      window.__cues = [];
      new MutationObserver(() => {
        const frame = document.querySelector('.turn-cue-frame');
        const banner = document.querySelector('.turn-banner');
        if (!frame || frame.dataset.seen) return;
        frame.dataset.seen = '1';
        const pass = document.querySelector('[data-testid="nt-pass"]');
        const b = pass?.getBoundingClientRect();
        window.__cues.push({
          frame: getComputedStyle(frame).animationName,
          banner: [getComputedStyle(banner).animationName, getComputedStyle(banner).opacity, banner.textContent],
          wide: document.documentElement.scrollWidth - window.innerWidth,
          tap: b ? document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('[data-testid="nt-pass"]') === pass : null,
        });
      }).observe(document, { subtree: true, childList: true });
    });
  const code = await t.openRoom(ana, 'nothanks');
  await t.joinByLink(bo, code);
  await sam.page.goto(`${t.base}/?room=${code}`);
  await sam.page.fill('[data-testid="name"]', 'Sam');
  await sam.page.click('[data-testid="watch-room"]');
  await sam.page.waitForSelector('[data-testid="watch-bar"]');
  await ana.page.click('[data-testid="lobby-count-3"]');
  await t.setBox(ana.page, '[data-testid="lobby-bots"]', true);
  await ana.page.click('[data-testid="lobby-start"]');
  for (const p of [ana, bo, sam]) await p.page.waitForSelector('[data-testid="nt"]');

  const count = (p) => p.page.getAttribute('[data-testid="table"]', 'data-turn-cues').then(Number);
  const myTurn = (p) => p.page.$(DECIDE).then(Boolean);
  /** The human whose turn comes next (the computer moves by itself). */
  const nextHuman = async () => {
    for (let i = 0; i < 100; i++) {
      for (const p of [ana, bo]) if (await myTurn(p)) return p;
      await ana.page.waitForTimeout(100);
    }
    throw new Error('no human turn came');
  };
  const other = (p) => (p === ana ? bo : ana);
  const checked = new Set();
  /** Checks made the first time each player's cue is on screen. */
  const onCue = async (p) => {
    if (checked.has(p)) return;
    checked.add(p);
    const m = await p.page.evaluate(() => window.__cues.at(-1));
    await t.shot(p, `turncue-${p.name.toLowerCase()}`);
    t.check(m, `${p.name}: the frame and the banner came on screen`);
    if (!m) return;
    t.check(m.tap === true, `${p.name}: while the cue shows, a tap on the No thanks button still lands on the button`);
    if (p === ana) {
      t.check(m.wide <= 0, `phone width (390 px, arcade look): the cue makes nothing scroll sideways (${m.wide} px over)`);
      t.check(m.frame.includes('turn-cue-shake'), `the frame around the screen shakes (${m.frame})`);
    } else {
      t.check(m.frame === 'none' && m.banner[0] === 'none' && m.banner[1] === '1', `reduced motion (rulebook look): the frame and the "${m.banner[2]}" banner show without moving`);
      await p.page.waitForSelector(CUE, { state: 'detached', timeout: 3000 });
      t.check(await p.page.$('.status-line.mine'), 'reduced motion: the cue goes away by itself; the status line stays marked for the turn');
    }
  };

  // The first human turn: the cue for that player only.
  let h = await nextHuman();
  await h.page.waitForFunction(() => Number(document.querySelector('[data-testid="table"]')?.dataset.turnCues) >= 1, null, { timeout: 5000 }).catch(() => {});
  t.check((await count(h)) === 1 && (await count(other(h))) === 0, `${h.name}'s turn: the cue shows on ${h.name}'s screen only`);
  t.check((await count(sam)) === 0 && !(await sam.page.$(CUE)), 'the spectator gets no cue');
  await onCue(h);

  // Taking a card: in No Thanks you then decide on the next card, still your turn. No second cue.
  const card = t.lastRoom(h).game.card;
  await h.page.click('[data-testid="nt-take"]');
  await h.page.waitForFunction((c) => {
    const el = document.querySelector('[data-testid="nt"]');
    return el && el.dataset.card !== String(c) && document.querySelector('[data-testid="nt-decide"]');
  }, card);
  await h.page.waitForTimeout(800);
  t.check((await count(h)) === 1 && (await h.page.evaluate(() => window.__cues.length)) === 1, `${h.name} took the card and decides again: the same turn, no second cue`);

  // No thanks: the turn goes round; each player's next turn cues them once.
  for (let round = 0; round < 3; round++) {
    const before = { ana: await count(ana), bo: await count(bo) };
    await h.page.click('[data-testid="nt-pass"]');
    await h.page.waitForSelector(DECIDE, { state: 'detached' });
    const n = await nextHuman();
    await n.page.waitForFunction((b) => Number(document.querySelector('[data-testid="table"]').dataset.turnCues) === b + 1, before[n.name.toLowerCase()], { timeout: 5000 }).catch(() => {});
    const after = { ana: await count(ana), bo: await count(bo) };
    const o = other(n).name.toLowerCase();
    t.check(after[n.name.toLowerCase()] === before[n.name.toLowerCase()] + 1 && after[o] === before[o], `turn ${round + 2}: ${n.name}'s cue fires once, nobody else's (${JSON.stringify(after)})`);
    await onCue(n);
    h = n;
  }
  t.check((await count(sam)) === 0 && (await sam.page.evaluate(() => window.__cues.length)) === 0, 'the spectator never got a cue');

  // A reload mid-turn is not the start of a turn.
  while (h !== bo) {
    await h.page.click('[data-testid="nt-pass"]');
    await h.page.waitForSelector(DECIDE, { state: 'detached' });
    h = await nextHuman();
  }
  await bo.page.reload();
  await bo.page.waitForSelector(DECIDE);
  await bo.page.waitForTimeout(800);
  t.check((await count(bo)) === 0 && (await bo.page.evaluate(() => window.__cues.length)) === 0, 'a reload in the middle of your turn shows no cue');
  t.check((await bo.page.$('.status-line.mine')) !== null, 'after the reload the status line still marks your turn');

  for (const p of [ana, bo, sam]) t.check(p.errors.length === 0, `${p.name}: no page errors (${p.errors.join('; ')})`);
  for (const p of [ana, bo, sam]) await p.ctx.close();
}
