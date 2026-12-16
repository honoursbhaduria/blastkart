import { openPage, check, shot, waitLanding, checkErrors, noScroll, overlaps, sleep } from './lib.mjs';

export default async function versus(browser) {
  const page = await openPage(browser, { w: 1366, h: 768 });
  await waitLanding(page); await sleep(800);
  for (const [size, mode] of [[1, 'team'], [8, 'flag'], [4, 'team']]) {
    await page.evaluate(({ size, mode }) => { window.__game.start('solo', { mode, map: 'proving', teamSize: size }); }, { size, mode });
    const up = await page.waitForSelector('.tlb-ready', { timeout: 20000 }).then(() => true).catch(() => false);
    check(`versus solo ${size}v${size} ${mode}: lobby opens`, up);
    await sleep(1500);
    const lob = await page.evaluate(() => ({
      slots: [...document.querySelectorAll('.tlb-slots')].map((o) => o.querySelectorAll('li').length),
      filled: [...document.querySelectorAll('.tlb-slots')].map((o) => [...o.querySelectorAll('li')].filter((l) => l.textContent.trim()).length),
    }));
    await shot(page, `lobby-${size}v${size}`);
    const ov = await overlaps(page);
    const sc = await noScroll(page);
    check(`versus ${size}v${size}: lobby layout (no overlap/offscreen/scroll)`, !ov.overlap.length && !ov.offscreen.length && sc.h <= 0 && sc.v <= 0, [...ov.overlap, ...ov.offscreen].slice(0, 3).join(' || ') + JSON.stringify(sc));
    check(`versus ${size}v${size}: slots per side (info)`, true, JSON.stringify(lob));
    if (size === 4) {
      // change team size inside the lobby with the size control if any, then leave
      await page.click('.tlb-leave'); await sleep(1200);
      check('versus: LEAVE returns to landing without a match', await page.evaluate(() => !window.__game.match && !!document.querySelector('.ld [data-a="play"]')));
      continue;
    }
    await page.click('.tlb-ready');
    const go = await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 60000 }).then(() => true).catch(() => false);
    const info = await page.evaluate(() => { const m = window.__game.match; if (!m) return null; const t = [0, 0]; m.karts.forEach((k) => k.team >= 0 && t[k.team]++); return { karts: m.karts.length, teams: t, names: m.karts.map((k) => k.name).slice(0, 16), myTeam: m.player.team }; });
    check(`versus ${size}v${size}: match roster ${size * 2} karts, ${size} per side`, go && info && info.karts === size * 2 && info.teams[0] === size && info.teams[1] === size, JSON.stringify(info));
    await sleep(1500);
    await page.keyboard.press('KeyX');
    await page.evaluate(() => { const m = window.__game.match; for (let i = 0; i < 30 * 8; i++) { m.paused = false; m.update(1 / 30); } });
    await page.evaluate(() => (window.__game.match.paused = false)); await sleep(600);
    await shot(page, `match-${size}v${size}`);
    // lobby names consistent with match
    checkErrors(page, `versus ${size}v${size}`);
    await page.keyboard.press('Escape'); await sleep(400);
    await page.click('.bk-pause [data-a="quit"]').catch(() => {});
    await waitLanding(page, 30000).catch(() => {});
  }
  checkErrors(page, 'versus end');
  await page.ctx.close();
}
