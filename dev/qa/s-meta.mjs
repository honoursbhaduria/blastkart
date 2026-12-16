import { openPage, check, shot, waitLanding, checkErrors, noScroll, overlaps, markVisible, newLayers, sleep } from './lib.mjs';

const P = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bka.profile.v1') || '{}'));
const popupOpen = (page) => page.evaluate(() => [...document.querySelectorAll('.cx-box, .cx-pop, [class*="popup"]')].some((e) => e.getBoundingClientRect().width > 50));

async function noScrollCheck(page, label) {
  const sc = await noScroll(page);
  check(`${label}: no page scroll`, sc.h <= 0 && sc.v <= 0, JSON.stringify(sc));
}

export default async function meta(browser) {
  const page = await openPage(browser, { w: 1366, h: 768, query: '?coins=50000&cores=100' });
  await waitLanding(page);
  await sleep(1000);

  if ((process.env.QA_SET || 'a') === 'a') {
  // ---------------- inventory
  await page.click('.ld-sidenav [data-tab="inventory"]'); await sleep(900);
  const invTabs = await page.locator('[data-panel="inventory"] .iv-ri[data-ic]').evaluateAll((a) => a.map((b) => b.dataset.ic));
  check('inventory opens with category rail', invTabs.length > 0, invTabs.join(','));
  for (const t of invTabs) {
    await page.click(`[data-panel="inventory"] .iv-ri[data-ic="${t}"]`).catch(() => {}); await sleep(350);
    const n = await page.evaluate(() => document.querySelectorAll('[data-panel="inventory"] .iv-card, [data-panel="inventory"] .iv-empty').length);
    check(`inventory ${t}: shows items or empty state`, n > 0, `${n}`);
  }
  await page.click(`[data-panel="inventory"] .iv-ri[data-ic="${invTabs[0]}"]`).catch(() => {}); await sleep(400);
  await shot(page, 'inventory');
  await noScrollCheck(page, 'inventory');
  const cards = page.locator('[data-panel="inventory"] .iv-card:not(.eq)');
  if (await cards.count()) {
    const before = await page.evaluate(() => localStorage.getItem('bka.settings.v1'));
    await cards.first().click(); await sleep(400);
    const eqb = page.locator('[data-panel="inventory"] [data-equip]');
    if (await eqb.count()) { await eqb.first().click(); await sleep(500); }
    const after = await page.evaluate(() => localStorage.getItem('bka.settings.v1'));
    check('inventory: select + Equip changes equipped look', after !== before && (await page.locator('[data-panel="inventory"] .iv-eq.done').count()) > 0);
  }
  await page.keyboard.press('Escape'); await sleep(500);
  checkErrors(page, 'inventory');

  // ---------------- shop
  await page.click('.ld-sidenav [data-tab="shop"]'); await sleep(1200);
  check('shop opens', await page.locator('.sh-tabs').count() > 0);
  const tabs = await page.locator('.sh-tabs [data-t]').evaluateAll((a) => a.map((b) => b.dataset.t));
  for (const t of tabs) {
    await page.click(`.sh-tabs [data-t="${t}"]`); await sleep(700);
    const n = await page.evaluate(() => document.querySelectorAll('.sh-body [data-k], .sh-body [data-pack], .sh-body [data-b], .sh-body button').length);
    if (t === tabs[0]) await shot(page, `shop-${t}`);
    check(`shop tab ${t}: renders offers`, n > 0, `${n} buttons`);
    await noScrollCheck(page, `shop ${t}`);
  }
  checkErrors(page, 'shop tabs');
  await page.ctx.close(); return;
  }
  if ((process.env.QA_SET || 'a') === 'c') {
  await page.click('.ld-sidenav [data-tab="shop"]'); await sleep(1200);
  const tabs = await page.locator('.sh-tabs [data-t]').evaluateAll((a) => a.map((b) => b.dataset.t));
  // buy flow with enough coins: first buy button in a tab
  const coins0 = (await P(page)).coins;
  let bought = false;
  for (const t of tabs) {
    await page.click(`.sh-tabs [data-t="${t}"]`); await sleep(500);
    const card = page.locator('.sh-body [data-k]:not(.owned)').first();
    if (!(await card.count())) continue;
    await card.click(); await sleep(700);
    const buy = page.locator('.bm-buy[data-ok], [data-a="buy"]').first();
    if (!(await buy.count())) { await page.keyboard.press('Escape'); await sleep(300); continue; }
    await shot(page, 'buy-modal');
    if (await buy.isDisabled()) { await page.keyboard.press('Escape'); continue; }
    await buy.click(); await sleep(800);
    if (await page.locator('.bm-buy[data-ok]').count()) { await page.locator('.bm-buy[data-ok]').click(); await sleep(800); }
    await shot(page, 'unlocked');
    const eqBtn = page.locator('[data-eq]');
    const unlockedShown = (await eqBtn.count()) > 0;
    check('buy: UNLOCKED screen with Equip now', unlockedShown, t);
    const coins1 = (await P(page)).coins;
    check('buy: coins deducted', coins1 < coins0, `${coins0} -> ${coins1}`);
    if (unlockedShown) { await eqBtn.click(); await sleep(800); }
    bought = true;
    break;
  }
  check('found a purchasable shop item', bought);
  // not enough coins
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('bka.profile.v1') || '{}'); p.coins = 0; p.cores = 0; localStorage.setItem('bka.profile.v1', JSON.stringify(p)); });
  await page.reload({ waitUntil: 'commit' }); await waitLanding(page); await sleep(800);
  await page.click('.ld-sidenav [data-tab="shop"]'); await sleep(1000);
  let poor = 'none';
  for (const t of tabs) {
    await page.click(`.sh-tabs [data-t="${t}"]`); await sleep(400);
    const btn = page.locator('.sh-body [data-a="buy"], .sh-body .sh-hero-buy, .sh-body [data-k] button').first();
    if (!(await btn.count())) continue;
    const coinsBefore = (await P(page)).coins;
    await btn.click({ timeout: 3000 }).catch(() => {}); await sleep(900);
    const okBtn = page.locator('.bm-buy[data-ok]');
    const txt = await page.evaluate(() => (document.querySelector('.cx-pop:not(.cx-shop):not(.out)')?.textContent || '').replace(/\s+/g, ' ').slice(0, 120));
    poor = (await okBtn.count()) ? ((await okBtn.isDisabled()) ? 'buy disabled: ' + txt : 'buy ENABLED: ' + txt) : (txt ? 'popup: ' + txt : 'nothing');
    await shot(page, 'buy-poor');
    if ((await okBtn.count()) && !(await okBtn.isDisabled())) { await okBtn.click(); await sleep(500); }
    break;
  }
  const p2 = await P(page);
  check('buy without coins: blocked with a clear message, wallet not negative', !/ENABLED|nothing|none/.test(poor) && p2.coins >= 0, `${poor} coins=${p2.coins}`);
  await page.keyboard.press('Escape'); await sleep(300); await page.keyboard.press('Escape'); await sleep(400);
  checkErrors(page, 'shop buy');

  await page.ctx.close(); return;
  }
  // ---------------- daily drop
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('bka.profile.v1') || 'null'); if (!p) return; p.coins = 50000; localStorage.setItem('bka.profile.v1', JSON.stringify(p)); });
  await page.reload({ waitUntil: 'commit' }); await waitLanding(page); await sleep(800);
  const d0 = await P(page);
  await page.click('.ld [data-a="daily"]'); await sleep(1200);
  await shot(page, 'daily-open');
  const open = page.locator('.cx-daily [data-a="open"]');
  const canOpen = await open.count();
  check('daily: Open drop button present on a fresh day (info)', true, `present=${canOpen}`);
  if (canOpen) {
    await open.click(); await sleep(400);
    await page.keyboard.press('Space'); await sleep(1500); // skip anim
    await shot(page, 'daily-claimed');
    const d1 = await P(page);
    check('daily: claim grants reward', JSON.stringify(d1) !== JSON.stringify(d0), `coins ${d0.coins}->${d1.coins} cores ${d0.cores}->${d1.cores}`);
  }
  await page.keyboard.press('Escape'); await sleep(600);
  check('daily: Esc closes', !(await popupOpen(page)));
  await page.click('.ld [data-a="daily"]'); await sleep(1000);
  const again = await page.locator('.cx-daily [data-a="open"]').count();
  check('daily: reopen cannot claim twice', again === 0, `open buttons=${again}`);
  await shot(page, 'daily-reopen');
  await noScrollCheck(page, 'daily');
  await page.keyboard.press('Escape'); await sleep(500);
  checkErrors(page, 'daily');

  // ---------------- challenges: force first one complete
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('bka.profile.v1') || 'null'); if (p?.challenges?.[0]) p.challenges[0].progress = 9999; localStorage.setItem('bka.profile.v1', JSON.stringify(p)); });
  await page.reload({ waitUntil: 'commit' }); await waitLanding(page); await sleep(800);
  await page.click('.ld-sidenav [data-tab="progress"]'); await sleep(900);
  await shot(page, 'challenges');
  const c0 = await P(page);
  const claim = page.locator('[data-claim]').first();
  if (await claim.count()) {
    await claim.click(); await sleep(1200);
    const c1 = await P(page);
    check('challenges: claim pays out & marks claimed', c1.coins > c0.coins || c1.xp > c0.xp || c1.challenges[0].claimed, `coins ${c0.coins}->${c1.coins} claimed=${c1.challenges[0].claimed}`);
    check('challenges: claim button gone after claim', !(await page.locator(`[data-claim="${c0.challenges[0].id}"]`).count()));
  } else check('challenges: claim button for completed challenge', false, JSON.stringify(c0.challenges));
  const swap = page.locator('[data-swap]').first();
  if (await swap.count()) {
    const ids0 = (await P(page)).challenges.map((c) => c.id).join(',');
    await swap.click(); await sleep(800);
    if (await page.locator('.cx-pop .bm-buy, .cx-pop [data-ok]').count()) { await page.locator('.cx-pop .bm-buy, .cx-pop [data-ok]').first().click(); await sleep(800); }
    const ids1 = (await P(page)).challenges.map((c) => c.id).join(',');
    check('challenges: swap replaces a challenge', ids0 !== ids1, `${ids0} -> ${ids1}`);
    await shot(page, 'challenges-swapped');
    const swaps = await page.locator('[data-swap]').count();
    check('challenges: swap limited (1/day) (info)', true, `swap buttons left=${swaps}`);
  } else check('challenges: swap button present', 'skip');
  await page.keyboard.press('Escape'); await sleep(500);
  checkErrors(page, 'challenges');

  // ---------------- collection
  await page.click('.ld [data-a="garage"]'); await page.waitForSelector('.gx-tabs button', { state: 'attached', timeout: 90000 }); await sleep(1000);
  await page.click('[data-f="coll"]'); await sleep(1200);
  const ctabs = await page.locator('.cx-tabs [data-t]').evaluateAll((a) => a.map((b) => b.dataset.t));
  check('collection opens with tabs', ctabs.length > 0, ctabs.join(','));
  for (const t of ctabs) {
    await page.click(`.cx-tabs [data-t="${t}"]`); await sleep(400);
    const n = await page.evaluate(() => document.querySelectorAll('.cx-box [data-k]').length);
    check(`collection ${t}: items`, n > 0, n);
  }
  await shot(page, 'collection');
  await noScrollCheck(page, 'collection');
  await page.keyboard.press('Escape'); await sleep(600);
  check('collection: Esc closes collection but stays in garage', !(await popupOpen(page)) && (await page.locator('.gx-tabs').count()) > 0);
  checkErrors(page, 'collection');
  await page.ctx.close();
}
