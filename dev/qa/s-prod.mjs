import { openPage, check, shot, checkErrors, sleep } from './lib.mjs';

export default async function prod(browser) {
  const url = process.env.QA_PROD || 'https://smash-orpin-theta.vercel.app/';
  const page = await openPage(browser, { w: 1366, h: 768, goto: false, allowWsFail: true });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const ok = await page.waitForFunction(() => !!window.__game && !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 90000 }).then(() => true).catch(() => false);
  check('prod: boots to landing', ok, `${Date.now() - t0} ms`);
  await sleep(1500);
  await shot(page, 'landing');
  checkErrors(page, 'prod boot');
  // solo match
  await page.evaluate(() => { window.__game.start('solo', { mode: 'ffa', map: 'stadium', bots: 5 }); });
  const m = await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 60000 }).then(() => true).catch(() => false);
  await sleep(1500); await page.keyboard.press('KeyX');
  await page.evaluate(() => { const m = window.__game.match; for (let i = 0; i < 30 * 10; i++) { m.paused = false; m.update(1 / 30); } m.paused = false; });
  await sleep(800);
  await shot(page, 'solo');
  check('prod: solo match runs', m && (await page.evaluate(() => window.__game.match.phase)) === 'playing');
  checkErrors(page, 'prod solo');
  await page.keyboard.press('Escape'); await sleep(300); await page.click('.bk-pause [data-a="quit"]').catch(() => {});
  await page.waitForSelector('.ld [data-a="host"]', { timeout: 30000 });
  await sleep(800);
  // create versus room (may wake Render: up to ~60 s)
  await page.click('.ld [data-a="host"]'); await sleep(700);
  await page.click('.rm-create [data-hs="mode"] [data-v="team"]'); await sleep(200);
  const tc = Date.now();
  await page.click('.rm-create [data-x="go"]');
  const lob = await page.waitForSelector('.tlb-ready', { timeout: 90000 }).then(() => true).catch(() => false);
  const err = await page.evaluate(() => document.querySelector('.rm-pop .pp-err')?.textContent || '');
  check('prod: create room -> lobby (server reachable)', lob, `${Date.now() - tc} ms ${err}`);
  if (lob) {
    await sleep(1200);
    await page.click('.tlb-fill').catch(() => {}); await sleep(2000);
    await shot(page, 'lobby');
    await page.click('.tlb-ready'); await sleep(800);
    if (await page.locator('.tlb-start').isVisible().catch(() => false)) await page.click('.tlb-start');
    const go = await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 1, null, { timeout: 40000 }).then(() => true).catch(() => false);
    await sleep(5000);
    await shot(page, 'room-match');
    const info = await page.evaluate(() => window.__game.match ? { karts: window.__game.match.karts.length, phase: window.__game.match.phase } : null);
    check('prod: room match with bots starts', go, JSON.stringify(info));
    await page.keyboard.press('Escape'); await sleep(300); await page.click('.bk-pause [data-a="quit"]').catch(() => {});
    await sleep(1500);
  }
  checkErrors(page, 'prod room', { ignore: [/WebSocket/i] });
  await page.ctx.close();
}
