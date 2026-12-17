/**
 * World Trader, raising money, on a staged table (e2e-stage.ts, handed to the preview sandbox as a live scene, so
 * the engine runs in the page and a click is a real move). Checks the city card (mortgage, lift, sell an empty city,
 * sell a mortgaged one, sell a city with buildings, and the one confirmation before a sale), the debt panel (what is
 * owed goes down as cities are mortgaged and sold, paying the debt after selling), Korean text, and that the debt
 * panel fits the must-fit windows without covering the pay button. The expected figures come from the engine's own
 * bankSaleValue and the board's price list, not from a copy of the rule.
 */
import { MUST_FIT, measure } from '../../../scripts/e2e/fit.mjs';
import { bankSaleValue } from './engine.ts';
import { mortgageValue, redeemCost, sellValue } from './engine/board.ts';
import { DXB, KIX, NAMES, PHL, TOLL, USN, stage } from './e2e-stage.ts';

async function open(t, name, debt, { viewport, lang = 'en' } = {}) {
  const p = await t.player(name, { viewport });
  const state = stage(debt);
  await p.ctx.addInitScript((scene) => (window.__BOREDGAME_SCENE__ = scene), { state, me: 0, names: NAMES, live: true });
  await p.page.goto(`${t.base}/?preview=marble&screen=table&lang=${lang}`);
  await p.page.waitForSelector('[data-testid="mb"]');
  return { p, page: p.page, state };
}

const cash = (page) => page.evaluate(() => Number(document.querySelector('[data-testid="mb-cash-0"]').dataset.value));
const waitCash = (page, n) =>
  page
    .waitForFunction((v) => Number(document.querySelector('[data-testid="mb-cash-0"]')?.dataset.value) === v, n, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
const owner = (page, c) => page.getAttribute(`[data-testid="mb-cell-${c}"]`, 'data-owner');
const enabled = (page, id) => page.$(`[data-testid="${id}"]:not([disabled])`).then(Boolean);

export default async function money(t) {
  console.log('\n== marble: raising money ==');
  // ---------------------------------------------------------------- the city card, on an ordinary turn
  {
    const { p, page, state } = await open(t, 'Card', false);
    const view = { lands: state.lands };
    const start = await cash(page);
    await page.click(`[data-testid="mb-mine-${USN}"]`);
    t.check((await enabled(page, 'mb-mortgage')) && (await enabled(page, 'mb-sell-city')), 'the card of an empty city offers mortgage and sell to the bank');
    const noBuildings = await page.textContent('[data-testid="mb-sell"]');
    t.check(!(await enabled(page, 'mb-sell')) && /No buildings to sell/.test(await page.textContent('[data-testid="mb-acts"]')), `sell a building is off with its reason (${noBuildings.trim()})`);
    t.check(!/\d/.test(noBuildings), `a disabled action shows no amount (${noBuildings.trim()})`);
    t.check((await page.textContent('[data-testid="mb-mortgage"]')).includes(`+${mortgageValue(USN)}`), `mortgage shows what it pays (+${mortgageValue(USN)})`);

    await page.click('[data-testid="mb-mortgage"]');
    t.check(await waitCash(page, start + mortgageValue(USN)), 'mortgage: the loan arrives');
    t.check((await owner(page, USN)) === '0' && (await page.getAttribute(`[data-testid="mb-mine-${USN}"]`, 'class')).includes('mortgaged'), 'the mortgaged city is still mine and marked');
    t.check(!(await page.$('[data-testid="mb-mortgage"]')) && (await enabled(page, 'mb-redeem')), 'a mortgaged city offers lift mortgage, not mortgage');
    await page.click('[data-testid="mb-redeem"]');
    t.check(await waitCash(page, start + mortgageValue(USN) - redeemCost(USN)), `lift: the loan plus 10 % is paid (${redeemCost(USN)})`);

    // Sell an empty city: one question that names the city and the amount; "no" changes nothing.
    const usn = bankSaleValue(view, USN);
    const before = await cash(page);
    await page.click('[data-testid="mb-sell-city"]');
    const ask = await page.textContent('[data-testid="mb-sure"]');
    t.check(ask.includes('Ulsan') && ask.includes(String(usn)) && /cannot be undone/.test(ask), `selling asks first, naming the city and the amount (${ask.trim().slice(0, 90)}…)`);
    await page.click('[data-testid="mb-sell-no"]');
    t.check((await owner(page, USN)) === '0' && (await cash(page)) === before, '"No, keep it" changes nothing');
    await page.click('[data-testid="mb-sell-city"]');
    await page.click('[data-testid="mb-sell-yes"]');
    t.check(await waitCash(page, before + usn), `sell an empty city: the bank pays ${usn}`);
    t.check((await owner(page, USN)) === '-1', 'the sold city is back on the market');

    // Sell a mortgaged city: the bank keeps the loan.
    await page.click(`[data-testid="mb-mine-${PHL}"]`);
    t.check((await enabled(page, 'mb-redeem')) && !(await page.$('[data-testid="mb-mortgage"]')), 'the mortgaged city offers lift mortgage');
    const phl = bankSaleValue(view, PHL);
    const c2 = await cash(page);
    await page.click('[data-testid="mb-sell-city"]');
    await page.click('[data-testid="mb-sell-yes"]');
    t.check(await waitCash(page, c2 + phl), `sell a mortgaged city: the bank pays ${phl} (its loan kept)`);

    // A city with buildings: mortgage is off with its reason; one building at a time, or the whole city with its buildings.
    await page.click(`[data-testid="mb-mine-${KIX}"]`);
    t.check(!(await enabled(page, 'mb-mortgage')) && /Sell the buildings first/.test(await page.textContent('[data-testid="mb-acts"]')), 'mortgage is off on a city with buildings, with its reason');
    t.check(!/\d/.test(await page.textContent('[data-testid="mb-mortgage"]')), 'the disabled mortgage shows no amount either');
    const c3 = await cash(page);
    await page.click('[data-testid="mb-sell"]');
    t.check(await waitCash(page, c3 + sellValue(KIX)), `sell a building: +${sellValue(KIX)}, the city stays`);
    t.check((await owner(page, KIX)) === '0', 'the city is still mine after a building is sold');
    const left = { lands: state.lands.map((l, i) => (i === KIX ? { ...l, level: 1 } : l)) };
    const kix = bankSaleValue(left, KIX);
    const c4 = await cash(page);
    await page.click('[data-testid="mb-sell-city"]');
    await page.click('[data-testid="mb-sell-yes"]');
    t.check(await waitCash(page, c4 + kix), `sell a city with buildings: the bank pays ${kix}, buildings included`);
    t.check((await owner(page, KIX)) === '-1', 'the city and its buildings are gone');
    t.check(p.errors.length === 0, `no page errors in the city card checks${p.errors.length ? `: ${p.errors.join(' | ')}` : ''}`);
    await p.ctx.close();
  }

  // ---------------------------------------------------------------- the debt panel
  {
    const { p, page, state } = await open(t, 'Debt', true);
    const short = () => page.getAttribute('[data-testid="mb-short"]', 'data-short').then(Number);
    const rows = (await page.$$('[data-testid^="mb-row-"]')).length;
    t.check(rows === 4 && (await short()) === TOLL - 120 && !(await enabled(page, 'mb-pay')), `the debt panel shows a row for each of the 4 cities and ${TOLL - 120} still owed; pay is off`);
    t.check(
      !(await enabled(page, `mb-raise-redeem-${PHL}`)) && /Not while you owe money/.test(await page.textContent(`[data-testid="mb-row-${PHL}"]`)),
      'lifting a mortgage is off while paying a debt, with its reason',
    );
    await page.click(`[data-testid="mb-raise-mortgage-${USN}"]`);
    t.check((await short()) === TOLL - 120 - mortgageValue(USN), `the amount still owed goes down as a city is mortgaged (${await short()})`);
    await page.click(`[data-testid="mb-raise-building-${KIX}"]`);
    // sell the rest to cover it: Dubai to the bank, with the question first
    await page.click(`[data-testid="mb-raise-sell-city-${DXB}"]`);
    await page.click('[data-testid="mb-sell-yes"]');
    const expect = Math.max(0, TOLL - (120 + mortgageValue(USN) + sellValue(KIX) + bankSaleValue({ lands: state.lands }, DXB)));
    await page.waitForFunction((e) => Number(document.querySelector('[data-testid="mb-short"]')?.dataset.short) === e, expect, { timeout: 5000 }).catch(() => {});
    t.check((await short()) === expect && expect === 0 && (await enabled(page, 'mb-pay')), 'after a mortgage, a building and a sale the debt is covered and pay turns on');
    const have = await cash(page);
    await page.click('[data-testid="mb-pay"]');
    await page.waitForSelector('[data-testid="mb"][data-phase="done"]');
    t.check((await cash(page)) === have - TOLL, `paying the debt after selling: cash ${have} → ${have - TOLL}`);
    t.check(p.errors.length === 0, `no page errors in the debt checks${p.errors.length ? `: ${p.errors.join(' | ')}` : ''}`);
    await p.ctx.close();
  }
  {
    // Selling a mortgaged city and an empty one covers a debt too.
    const { p, page, state } = await open(t, 'Debt2', true);
    for (const c of [PHL, USN, DXB]) {
      await page.click(`[data-testid="mb-raise-sell-city-${c}"]`);
      await page.click('[data-testid="mb-sell-yes"]');
    }
    const sum = 120 + [PHL, USN, DXB].reduce((a, c) => a + bankSaleValue({ lands: state.lands }, c), 0);
    t.check((await waitCash(page, sum)) && (await enabled(page, 'mb-pay')), `selling three cities raises ${sum - 120}; pay is on`);
    await page.click('[data-testid="mb-pay"]');
    await page.waitForSelector('[data-testid="mb"][data-phase="done"]');
    t.check((await cash(page)) === sum - TOLL, 'the toll was paid out of the sale money');
    await p.ctx.close();
  }

  // ---------------------------------------------------------------- the debt panel fits every must-fit window and never covers the pay button
  for (const size of MUST_FIT) {
    const { p, page } = await open(t, `Fit${size.width}`, true, { viewport: size });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const m = await page.evaluate(measure, ['mb-pay']);
    const panel = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="mb-panel"]');
      const rows = [...document.querySelectorAll('[data-testid^="mb-row-"]')];
      const pr = el.getBoundingClientRect();
      const inside = rows.filter((r) => r.getBoundingClientRect().bottom <= pr.bottom + 1 && r.getBoundingClientRect().top >= pr.top - 1).length;
      return { rows: rows.length, inside, scroll: el.scrollHeight - el.clientHeight };
    });
    const fits = m.docX <= 0 && m.docY <= 0 && m.screenY <= 1 && !!m.action?.inside && !!m.action?.clear && panel.inside === panel.rows;
    t.check(
      fits,
      `debt panel fits ${size.width}x${size.height}: pay button ${m.action ? `${m.action.top}-${m.action.bottom}${m.action.clear ? '' : ' COVERED'}` : 'off screen'}, page scroll ${m.docX}/${m.docY}, ${panel.inside}/${panel.rows} city rows in view`,
    );
    await p.ctx.close();
  }

  // ---------------------------------------------------------------- Korean
  {
    const { p, page } = await open(t, 'Korean', true, { lang: 'ko' });
    const panel = await page.textContent('[data-testid="mb-panel"]');
    t.check(/저당 잡히기/.test(panel) && /은행에 팔기/.test(panel) && /모자라요/.test(panel), 'the debt panel reads in Korean (저당 잡히기, 은행에 팔기, 모자라요)');
    await page.click(`[data-testid="mb-raise-sell-city-${USN}"]`);
    const ask = await page.textContent('[data-testid="mb-sure"]');
    t.check(/울산/.test(ask) && /되돌릴 수 없어요/.test(ask) && /은행에 팔까요/.test(ask), `the sale question reads in Korean (${ask.trim().slice(0, 40)}…)`);
    await p.ctx.close();
  }
}
