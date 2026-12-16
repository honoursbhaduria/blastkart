import { openPage, check, waitLanding, sleep, checkErrors, shot } from './lib.mjs';
import { fullMatch } from './match-lib.mjs';

// QA_SET=a|b|maps|mem
const SETS = {
  a: [['ffa', 'proving', 'win'], ['royale', 'stadium', 'win']],
  b: [['hotbomb', 'foundry', 'lose'], ['coins', 'harbor', 'win']],
  c: [['spotlight', 'desert', 'lose'], ['turf', 'proving', 'win']],
  d: [['haul', 'stadium', 'lose'], ['team', 'foundry', 'win']],
  e: [['flag', 'harbor', 'lose'], ['ffa', 'desert', 'win']],
  f: [['team', 'desert', 'lose'], ['flag', 'proving', 'win']],
  g: [['royale', 'harbor', 'lose'], ['hotbomb', 'stadium', 'win']],
};

export default async function matches(browser) {
  const set = process.env.QA_SET || 'a';
  const page = await openPage(browser, { w: 1280, h: 720 });
  await waitLanding(page);
  await sleep(800);
  if (set === 'mem') return mem(page);
  for (const [mode, map, outcome] of SETS[set]) {
    const t0 = Date.now();
    try {
      await fullMatch(page, mode, map, { outcome, drive: 12 });
    } catch (e) {
      check(`${mode}-${map}: match flow completes`, false, e.message.split('\n')[0]);
      await shot(page, `${mode}-${map}-CRASH`);
    }
    // alternate Menu / Race again
    const btn = mode.length % 2 ? 'again' : 'menu';
    const b = page.locator(`[data-a="${btn}"]`);
    if (await b.count()) {
      await b.click();
      if (btn === 'menu') { await waitLanding(page, 30000).then(() => check(`${mode}-${map}: Menu returns to landing`, true)).catch(() => check(`${mode}-${map}: Menu returns to landing`, false)); }
      else {
        const ok = await page.waitForFunction(() => window.__game.match && window.__game.match.phase !== 'ended' || document.querySelector('.tlb-ready'), null, { timeout: 30000 }).then(() => true).catch(() => false);
        check(`${mode}-${map}: Race again starts a new match`, ok);
        await page.evaluate(() => window.__game.start && document.querySelector('.tlb-ready') && document.querySelector('.tlb-ready').click());
        await sleep(1500);
        // back to menu via pause -> quit
        await page.evaluate(() => (window.__game.match && (window.__game.match.paused = false)));
        await page.keyboard.press('Escape'); await sleep(400);
        const quit = page.locator('.bk-pause button', { hasText: /quit|menu|leave/i }).first();
        if (await quit.count()) { await quit.click(); await waitLanding(page, 30000).catch(() => {}); }
        check(`${mode}-${map}: pause -> Quit returns to landing`, await page.evaluate(() => !!document.querySelector('.ld [data-a="play"]') && !window.__game.match));
      }
    }
    console.log(`   ${mode}-${map} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    await sleep(500);
  }
  checkErrors(page, 'matches end');
  await page.ctx.close();
}

async function mem(page) {
  const snaps = [];
  const snap = async (label) => {
    await page.evaluate(() => window.gc && window.gc());
    await sleep(500);
    const s = await page.evaluate(() => ({ heap: Math.round((performance.memory?.usedJSHeapSize || 0) / 1e6), geo: window.__game.look.renderer.info.memory.geometries, tex: window.__game.look.renderer.info.memory.textures, nodes: document.getElementsByTagName('*').length }));
    snaps.push({ label, ...s });
    console.log('   mem', label, JSON.stringify(s));
  };
  await snap('landing');
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { window.__game.start('solo', { mode: 'ffa', map: 'stadium', bots: 5 }); });
    await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 60000 });
    await sleep(1500);
    await page.keyboard.press('KeyX');
    await page.evaluate(() => { const m = window.__game.match; for (let i = 0; i < 30 * 20; i++) { m.paused = false; m.update(1 / 30); } });
    await snap(`in match ${i + 1}`);
    await page.evaluate(() => { const m = window.__game.match; m.player.score = 9999; m.end(); });
    await page.waitForSelector('[data-a="menu"]', { timeout: 45000 }).catch(() => {});
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForSelector('[data-a="menu"]', { timeout: 45000 });
    await page.click('[data-a="menu"]');
    await waitLanding(page, 30000);
    await sleep(1000);
    await snap(`landing after ${i + 1}`);
  }
  const l = snaps.filter((s) => s.label.startsWith('landing'));
  check('memory: heap growth across 3 matches (landing->landing)', l[3].heap - l[1].heap < 40, snaps.map((s) => `${s.label}: ${s.heap}MB geo=${s.geo} tex=${s.tex} nodes=${s.nodes}`).join(' | '));
  check('memory: GPU geometries/textures return to baseline after matches', l[3].geo - l[1].geo < 50 && l[3].tex - l[1].tex < 20, `geo ${l[1].geo}->${l[3].geo} tex ${l[1].tex}->${l[3].tex}`);
  checkErrors(page, 'mem');
  await page.ctx.close();
}
