import { openPage, check, shot, waitLanding, checkErrors, noScroll, overlaps, sleep } from './lib.mjs';

const S = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}'));
const inGarage = (page) => page.evaluate(() => !!document.querySelector('.gx-tabs') && document.querySelector('.gx-tabs').getBoundingClientRect().width > 0);

async function openGarage(page) {
  await page.click('.ld [data-a="garage"]');
  await page.waitForFunction(() => { const t = document.querySelector('.gx-tabs button'); return t && t.getBoundingClientRect().width > 0 && getComputedStyle(t).visibility !== 'hidden'; }, null, { timeout: 90000 });
  await sleep(1200);
}

export default async function garage(browser) {
  const page = await openPage(browser, { w: 1366, h: 768, query: '?coins=50000&cores=100' });
  await waitLanding(page);
  await sleep(800);
  await openGarage(page);
  check('garage opens', await inGarage(page));
  await shot(page, 'open');
  const tabs = await page.locator('.gx-tabs [data-t]').evaluateAll((a) => a.map((b) => b.dataset.t));
  check('garage tabs present', tabs.length >= 6, tabs.join(','));
  for (const t of tabs) {
    await page.click(`.gx-tabs [data-t="${t}"]`); await sleep(500);
    const subs = await page.locator('.gx-sub [data-s]').evaluateAll((a) => a.map((b) => b.dataset.s));
    for (const sb of subs.length ? subs : [null]) {
      if (sb) { await page.click(`.gx-sub [data-s="${sb}"]`); await sleep(450); }
      const st = await page.evaluate(() => {
        const pane = document.querySelector('.gx-pane');
        const items = pane.querySelectorAll('.gx-item, .gx-sw, button, input').length;
        const pg = document.querySelector('.gx-pager span')?.textContent || '';
        const ovf = pane.scrollHeight > pane.clientHeight + 2 && getComputedStyle(pane).overflowY === 'visible';
        return { items, pg, ovf };
      });
      const sc = await noScroll(page);
      check(`tab ${t}${sb ? '/' + sb : ''}: renders controls, no scroll`, st.items > 0 && sc.h <= 0 && sc.v <= 0 && !st.ovf, `${JSON.stringify(st)} ${JSON.stringify(sc)}`);
      // page through if pager
      const next = page.locator('.gx-pager [data-p="1"]');
      if ((await next.count()) && !(await next.isDisabled())) { await next.click(); await sleep(300); await page.locator('.gx-pager [data-p="-1"]').click(); await sleep(200); }
      await shot(page, `tab-${t}${sb ? '-' + sb : ''}`);
    }
  }
  checkErrors(page, 'garage tabs');

  // number editor
  await page.click('.gx-tabs [data-t="number"]'); await sleep(400);
  const num = page.locator('.gx-num');
  await num.fill('0'); await sleep(250); let s = await S(page);
  check('number 0 accepted', s.number === 0, s.number);
  await num.fill('99'); await sleep(250); s = await S(page);
  check('number 99 accepted', s.number === 99, s.number);
  await page.click('[data-n="1"]'); await sleep(250); s = await S(page);
  check('number + wraps 99 -> 0', s.number === 0, s.number);
  await page.click('[data-n="-1"]'); await sleep(250); s = await S(page);
  check('number - wraps 0 -> 99', s.number === 99, s.number);
  await num.fill(''); await num.type('1a2b3'); await sleep(250); s = await S(page);
  const v = await num.inputValue();
  check('number rejects letters / >2 digits', s.number === 12 && v === '12', `saved=${s.number} input=${v}`);
  await num.fill(''); await page.locator('.gx-name').click(); await sleep(250);
  check('empty number restored on blur', (await num.inputValue()) === '12', await num.inputValue());
  // garage name field
  await page.locator('.gx-name').fill('   '); await sleep(200); s = await S(page);
  check('garage name: whitespace-only name not saved (info)', (s.name || '').trim() !== '' || s.name === '', JSON.stringify(s.name));
  await page.locator('.gx-name').fill('QA Pilot'); await sleep(200);

  // per-body looks: equip owned finish on body A, other finish on body B, return to A
  const bodies = await page.locator('.gx-bodies [data-b]:not(.locked)').evaluateAll((a) => a.map((b) => b.dataset.b));
  check('at least 2 unlocked bodies', bodies.length >= 2, bodies.join(','));
  if (bodies.length >= 2) {
    await page.click('.gx-tabs [data-t="wheels"]'); await sleep(400);
    await page.click('.gx-sub [data-s="rimcolor"]'); await sleep(400);
    const pick = async (idx) => { const items = page.locator('.gx-pane [data-rc]'); const n = await items.count(); await items.nth(Math.min(idx, n - 1)).click(); await sleep(400); return (await S(page)).rimColor; };
    await page.click(`.gx-bodies [data-b="${bodies[0]}"]`); await sleep(900);
    const fA = await pick(3);
    await page.click(`.gx-bodies [data-b="${bodies[1]}"]`); await sleep(900);
    const fB = await pick(5);
    await page.click(`.gx-bodies [data-b="${bodies[0]}"]`); await sleep(900);
    s = await S(page);
    check('per-body looks kept on body switch (rim colour)', s.rimColor === fA && fA !== fB, `A=${fA} B=${fB} backOnA=${s.rimColor} body=${s.body}`);
  }
  // try-on locked item
  await page.click('.gx-tabs [data-t="livery"]'); await sleep(400);
  const locked = page.locator('.gx-pane .gx-item.locked').first();
  if (await locked.count()) {
    const before = (await S(page)).livery;
    await locked.click(); await sleep(600);
    const state = await page.locator('.gx-state').innerText();
    const goMode = await page.locator('.gx-go').getAttribute('data-mode');
    s = await S(page);
    check('try-on locked item: shows locked state, not saved', /locked/i.test(state) && s.livery === before, `state="${state.replace(/\s+/g, ' ')}" go=${goMode} saved=${s.livery}`);
    await shot(page, 'tryon');
    // back out (Esc) should drop try-on and leave garage, not save
    await page.keyboard.press('Escape'); await sleep(1200);
    s = await S(page);
    check('Esc from garage after try-on: locked item not saved', s.livery === before, s.livery);
    check('Esc leaves garage to landing', !(await inGarage(page)), '');
  } else check('locked livery available for try-on', 'skip', 'all owned');
  // Back and Done
  await openGarage(page);
  await page.click('.gx-bar [data-f="back"]'); await sleep(1200);
  check('Back button leaves garage', !(await inGarage(page)));
  await openGarage(page);
  await page.click('.gx-go'); await sleep(1200);
  check('Done button leaves garage', !(await inGarage(page)));
  // layout
  await openGarage(page);
  for (const [w, h] of [[1920, 1080], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h }); await sleep(900);
    const ov = await overlaps(page);
    const sc = await noScroll(page);
    await shot(page, `layout-${w}x${h}`);
    check(`garage ${w}x${h}: no overlaps/offscreen/scroll`, !ov.overlap.length && !ov.offscreen.length && sc.h <= 0 && sc.v <= 0, [...ov.overlap, ...ov.offscreen].slice(0, 4).join(' || ') + JSON.stringify(sc));
  }
  checkErrors(page, 'garage end');
  await page.ctx.close();
}
