import { openPage, check, shot, waitLanding, checkErrors, sleep, BASE } from './lib.mjs';

export default async function resilience(browser) {
  const set = process.env.QA_SET || 'a';
  // 1. corrupted localStorage
  if (set === 'a') {
  const garbage = ['{', 'null', '[]', '"str"', '{"name":{"x":1},"body":"NaN","bots":1e9,"paint":42,"bodyLooks":"x","map":7,"mode":null,"number":-5}', 'undefined', '{"coins":"lots","owned":5,"challenges":"x","level":-1,"xp":null}'];
  for (const [i, g] of garbage.entries()) {
    const page = await openPage(browser, { w: 1280, h: 720, goto: false, init: { fn: (g) => { if (!sessionStorage.getItem('qa-done')) { sessionStorage.setItem('qa-done', '1'); for (const k of ['bka.settings.v1', 'bka.profile.v1', 'bka.lobbyMode.ffa', 'bka.lobbyMode.vs', 'bka.gx', 'bka.inv']) localStorage.setItem(k, g); } }, arg: g } });
    // also corrupt any other bka.* keys after first load
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    const ok = await waitLanding(page, 40000).then(() => true).catch(() => false);
    const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bka')));
    if (i === 0) {
      // corrupt EVERY bka key the game created and reload
      await page.evaluate((g) => { for (const k of Object.keys(localStorage)) if (k.startsWith('bka')) localStorage.setItem(k, g); }, '{"broken":');
      await page.reload({ waitUntil: 'commit' });
    }
    const ok2 = await waitLanding(page, 40000).then(() => true).catch(() => false);
    await shot(page, `corrupt-${i}`);
    check(`corrupt storage #${i} ${g.slice(0, 30)}: boots`, ok && ok2, `keys=${keys.join(',')}`);
    // can start a match with corrupt data
    if (i === 4 || i === 0) {
      await page.evaluate(() => window.__game.start('solo', { mode: 'ffa', map: 'proving', bots: 3 }));
      const m = await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 40000 }).then(() => true).catch(() => false);
      check(`corrupt storage #${i}: match starts`, m);
      // garage opens
      await page.evaluate(() => { const m = window.__game.match; m.player.score = 999; m.end(); });
      const r = await page.waitForSelector('[data-a="menu"]', { timeout: 45000 }).then(() => true).catch(() => false);
      check(`corrupt storage #${i}: results reachable`, r);
      if (r) { await page.click('[data-a="menu"]'); await waitLanding(page, 20000).catch(() => {}); }
      await page.click('.ld [data-a="garage"]').catch(() => {});
      const g2 = await page.waitForSelector('.gx-tabs button', { state: 'attached', timeout: 90000 }).then(() => true).catch(() => false);
      check(`corrupt storage #${i}: garage opens`, g2);
      await shot(page, `corrupt-${i}-garage`);
    }
    checkErrors(page, `corrupt #${i}`);
    await page.ctx.close();
  }

  }
  // 2. offline: block /ws
  if (set === 'b') {
    const page = await openPage(browser, { w: 1280, h: 720, goto: false, allowWsFail: true });
    await page.route(/\/ws/, (r) => r.abort());
    await page.routeWebSocket(/\/ws/, (ws) => ws.close({ code: 1006 }).catch?.(() => {}));
    await page.goto(BASE); await waitLanding(page);
    await page.click('.ld [data-a="host"]'); await sleep(600);
    await page.click('.rm-create [data-x="go"]');
    await sleep(8000);
    const msg = await page.evaluate(() => (document.querySelector('.rm-pop .pp-err')?.textContent || '') + ' | ' + [...document.querySelectorAll('.nt-stack .nt-t, .ntc-tx b')].map((t) => t.textContent).join(','));
    await shot(page, 'offline-create');
    check('offline: Create room shows a clear error', /offline|server|connect|answer/i.test(msg), msg);
    await page.keyboard.press('Escape'); await sleep(400);
    // quick online play falls back to solo
    await page.click('[data-m="online"]'); await sleep(200);
    await page.click('.ld [data-a="play"]'); await sleep(9000);
    const st = await page.evaluate(() => ({ match: !!window.__game.match, toast: [...document.querySelectorAll('.nt-stack .nt-t, .ntc-tx b')].map((t) => t.textContent).join(',') }));
    await shot(page, 'offline-play');
    check('offline: online PLAY falls back to solo with a message', st.match || /offline|solo/i.test(st.toast), JSON.stringify(st));
    checkErrors(page, 'offline', { ignore: [/WebSocket/i, /ws/] });
    await page.ctx.close();
  }

  // 3. resize mid-match, hidden/visible, context loss
  if (set === 'c') {
    const page = await openPage(browser, { w: 1366, h: 768 });
    await waitLanding(page);
    await page.evaluate(() => window.__game.start('solo', { mode: 'ffa', map: 'stadium', bots: 5 }));
    await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 40000 });
    await sleep(1500); await page.keyboard.press('KeyX');
    await page.evaluate(() => { const m = window.__game.match; for (let i = 0; i < 150; i++) { m.paused = false; m.update(1 / 30); } m.paused = false; });
    for (const [w, h] of [[800, 500], [1920, 1080], [1024, 1366], [1366, 768]]) {
      await page.setViewportSize({ width: w, height: h }); await sleep(800);
      await page.evaluate(() => (window.__game.match.paused = false)); await sleep(300);
      const r = await page.evaluate(() => { const c = window.__game.look.renderer.domElement; const m = window.__game.match; return { cw: c.clientWidth, ch: c.clientHeight, aspect: +m.chase.camera.aspect.toFixed(3), want: +(innerWidth / innerHeight).toFixed(3), sx: document.scrollingElement.scrollWidth - innerWidth, sy: document.scrollingElement.scrollHeight - innerHeight }; });
      await shot(page, `resize-${w}x${h}`);
      check(`resize mid-match ${w}x${h}: canvas & camera follow, no scroll`, r.cw === w && r.ch === h && Math.abs(r.aspect - r.want) < 0.01 && r.sx <= 0 && r.sy <= 0, JSON.stringify(r));
    }
    // visibility hidden -> paused
    await page.evaluate(() => { window.__game.match.paused = false; Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(300);
    const hid = await page.evaluate(() => ({ paused: window.__game.match.paused, card: !!document.querySelector('.bk-pause') }));
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    check('tab hidden -> solo match pauses with pause card', hid.paused && hid.card, JSON.stringify(hid));
    await page.click('.bk-pause [data-a="resume"]').catch(() => {}); await sleep(300);
    check('resume after tab visible', await page.evaluate(() => !window.__game.match.paused));
    // WebGL context loss
    const lost = await page.evaluate(async () => {
      const gl = window.__game.look.renderer.getContext();
      const ext = gl.getExtension('WEBGL_lose_context');
      if (!ext) return { skip: true };
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 1500));
      const msg = document.body.innerText.match(/graphics|context|reload|webgl/i)?.[0] || '';
      ext.restoreContext();
      await new Promise((r) => setTimeout(r, 2500));
      return { lostMsg: msg, restored: !gl.isContextLost() };
    });
    await page.evaluate(() => (window.__game.match.paused = false)); await sleep(1500);
    await shot(page, 'context-restored');
    const frames = await page.evaluate(async () => { const m = window.__game.match; const t = m.time; m.paused = false; await new Promise((r) => setTimeout(r, 1500)); return { advanced: m.time > t }; });
    check('WebGL context loss -> restore: game keeps running', !lost.skip && lost.restored && frames.advanced, JSON.stringify({ ...lost, ...frames }));
    checkErrors(page, 'context loss', { ignore: [/CONTEXT_LOST|context lost/i] });
    await page.ctx.close();
  }

  // 4. reduced motion
  if (set === 'b') {
    const page = await openPage(browser, { w: 1366, h: 768, reducedMotion: 'reduce' });
    const ok = await waitLanding(page).then(() => true).catch(() => false);
    await sleep(800);
    await shot(page, 'reduced-motion');
    check('reduced-motion: boots to landing', ok);
    await page.evaluate(() => window.__game.start('solo', { mode: 'ffa', map: 'proving', bots: 3 }));
    const m = await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 40000 }).then(() => true).catch(() => false);
    check('reduced-motion: match starts', m);
    checkErrors(page, 'reduced motion');
    await page.ctx.close();
  }
}
