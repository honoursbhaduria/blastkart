import { openPage, check, shot, waitLanding, checkErrors, longTasks, sleep } from './lib.mjs';

export default async function boot(browser) {
  const page = await openPage(browser, { w: 1366, h: 768, goto: false });
  // sample the boot: background colour of the root/body + shutter presence every 50 ms (grey flash detection)
  await page.addInitScript(() => {
    window.__bootSamples = [];
    const t0 = performance.now();
    const tick = () => {
      const b = document.getElementById('bk-boot');
      const land = document.querySelector('[data-a="play"]');
      window.__bootSamples.push({ t: Math.round(performance.now() - t0), boot: !!b, cls: b?.className || '', land: !!land });
      if (performance.now() - t0 < 15000) setTimeout(tick, 50);
    };
    tick();
  });
  const t0 = Date.now();
  await page.goto((await import('./lib.mjs')).BASE, { waitUntil: 'domcontentloaded' });
  await shot(page, 'shutter');
  let ok = true;
  try { await waitLanding(page, 60000); } catch { ok = false; console.log('state', JSON.stringify(await page.evaluate(() => ({ game: !!window.__game, boot: !!document.getElementById('bk-boot'), bootCls: document.getElementById('bk-boot')?.className, play: !!document.querySelector('[data-a="play"]'), body: document.body.innerText.slice(0, 200) })))); await shot(page, 'stuck'); }
  check('shutter disappears and landing appears', ok, `${Date.now() - t0} ms`);
  await sleep(800);
  await shot(page, 'landing');
  const samples = await page.evaluate(() => window.__bootSamples);
  // grey flash: a sample with no shutter AND no landing after boot started
  const gap = samples.filter((s) => !s.boot && !s.land && s.t > 0);
  check('no frame with neither shutter nor landing (grey flash)', gap.length === 0, gap.length ? `gap samples: ${JSON.stringify(gap.slice(0, 5))}` : `${samples.length} samples`);
  const vis = await page.evaluate(() => {
    const p = document.querySelector('[data-a="play"]');
    const r = p.getBoundingClientRect();
    const canvas = document.querySelector('canvas');
    return { play: r.width > 0 && r.height > 0, canvas: !!canvas, bg: getComputedStyle(document.body).backgroundColor };
  });
  check('landing visible (PLAY button, canvas)', vis.play && vis.canvas, JSON.stringify(vis));
  checkErrors(page, 'first boot');
  for (let i = 1; i <= 1; i++) {
    const t = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    let ok2 = true;
    try { await waitLanding(page, 60000); } catch { ok2 = false; }
    check(`reload #${i} boots to landing`, ok2, `${Date.now() - t} ms`);
    checkErrors(page, `reload #${i}`);
  }
  const lt = await longTasks(page);
  check('long tasks after boot (info)', true, `${lt.length} long tasks, max ${Math.max(0, ...lt)} ms`);
  await shot(page, 'after-reload');
  await page.ctx.close();
}
