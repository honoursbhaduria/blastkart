// Browser checks for four issues found in the live multi-user tests (reconnaissance-then-action, real Chromium):
//   1. test hooks (window.__game) must not be reachable on a production build without the QA key
//   2. Settings > HUD size must change the HUD on phones and in small windows
//   3. the mode banner must not draw over the big arena map (M)
//   4. a player whose tab is hidden must not stay on the track as a frozen, unhittable kart
// usage: node dev/qa/open-issues.mjs <baseUrl> [qaKey]        (needs a game server behind baseUrl's /ws)
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:5198/';
const KEY = process.env.QA_KEY || process.argv[3] || '';
const Q = KEY ? '?qatest=1' : '';
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fails++; };
const b = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
});
// Keep the QA credential out of HTTP request URLs and server access logs.
async function context(opts) {
  const ctx = await b.newContext(opts);
  if (KEY) await ctx.addInitScript(key => {
    const u = new URL(location.href);
    if (!u.searchParams.has('qatest')) return;
    u.searchParams.set('qa', key);
    history.replaceState(null, '', u);
  }, KEY);
  return ctx;
}
const landing = (p) => p.waitForFunction(() => !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 180000 });
const hooks = (p) => p.waitForFunction(() => !!window.__game, null, { timeout: 15000 }).then(() => true).catch(() => false);
const playing = (p) => p.waitForFunction(() => window.__game.match?.phase === 'playing', null, { timeout: 150000 });

try {
  // ---------------------------------------------------------------- 1. hooks
  {
    const ctx = await context({ viewport: { width: 1280, height: 720 } });
    const p = await ctx.newPage();
    await p.goto(BASE);
    await landing(p);
    await p.waitForTimeout(1500);
    const open = await p.evaluate(() => ({ game: typeof window.__game, give: typeof window.__game?.give }));
    ok(open.game === 'undefined', `no key: the console has no window.__game (${open.game}, give: ${open.give})`);
    await p.goto(BASE + '?qa=wrong-key');
    await landing(p);
    await p.waitForTimeout(1500);
    ok(await p.evaluate(() => typeof window.__game === 'undefined'), 'wrong key: still no window.__game');
    if (KEY) {
      await p.goto(BASE + Q);
      await landing(p);
      ok(await hooks(p), 'right QA key: hooks available (the automated tests keep working)');
    }
    await ctx.close();
  }

  // ---------------------------------------------------------------- 2. HUD size on a small window and on a phone
  for (const dev of [{ name: 'small window 1000x560', o: { viewport: { width: 1000, height: 560 } }, q: Q }, { name: 'phone 844x390', o: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, q: Q ? Q + '&touch=1' : '?touch=1' }]) {
    const ctx = await context(dev.o);
    const p = await ctx.newPage();
    await p.goto(BASE + dev.q);
    await landing(p);
    if (!(await hooks(p))) { ok(false, `${dev.name}: hooks unavailable, cannot run`); await ctx.close(); continue; }
    const size = async (scale) => {
      await p.evaluate((s) => { window.__game.start('solo', { hudScale: s }); }, scale);
      await playing(p);
      await p.waitForTimeout(600);
      return p.evaluate(() => ({ font: parseFloat(getComputedStyle(document.querySelector('.bk-hud')).fontSize), board: document.querySelector('.bk-board')?.getBoundingClientRect().width ?? 0, scaled: document.documentElement.classList.contains('bk-scaled') }));
    };
    const small = await size(0.8);
    const big = await size(1.2);
    ok(big.scaled, `${dev.name}: is in the scaled-down layout`);
    ok(big.font > small.font * 1.3 && big.board > small.board * 1.2, `${dev.name}: HUD size 120 % is larger than 80 % (font ${small.font.toFixed(1)} -> ${big.font.toFixed(1)} px, board ${small.board.toFixed(0)} -> ${big.board.toFixed(0)} px)`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 3. big map vs the mode banner
  {
    const ctx = await context({ viewport: { width: 1280, height: 720 } });
    const p = await ctx.newPage();
    await p.goto(BASE + Q);
    await landing(p);
    if (await hooks(p)) {
      await p.evaluate(() => { window.__game.start('solo'); });
      await playing(p);
      await p.waitForTimeout(800);
      await p.keyboard.press('KeyM');
      await p.waitForTimeout(900);
      const r = await p.evaluate(() => {
        const card = document.querySelector('.bk-mapbig.on .card')?.getBoundingClientRect();
        const out = [];
        for (const w of document.querySelectorAll('.md-w')) {
          const cs = getComputedStyle(w), layer = getComputedStyle(w.parentElement);
          const vis = cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) * parseFloat(layer.opacity) > 0.05 && layer.visibility !== 'hidden';
          const q = w.getBoundingClientRect();
          // touching counts: the banner and the card are laid out independently, so a few px of clearance on one map is an overlap on the next
          const M = 12;
          const hit = !!card && q.width > 0 && q.left < card.right + M && q.right > card.left - M && q.top < card.bottom + M && q.bottom > card.top - M;
          if (vis && hit) out.push(w.className);
        }
        return { open: !!card, over: out };
      });
      ok(r.open, 'M opens the big arena map');
      ok(r.over.length === 0, `nothing from the mode banner draws over the map card (${r.over.join(', ') || 'clear'})`);
      if (process.env.QA_SHOTS) await p.screenshot({ path: `${process.env.QA_SHOTS}/open-bigmap.png` });
      await p.keyboard.press('KeyM');
      await p.waitForTimeout(600);
      ok(await p.evaluate(() => { const w = document.querySelector('.md-w'); return !!w && parseFloat(getComputedStyle(w.parentElement).opacity) > 0.9; }), 'map closed: the mode banner is back');
    } else ok(false, 'big map: hooks unavailable, cannot run');
    await ctx.close();
  }

  // ---------------------------------------------------------------- 4. hidden tab = away, not a frozen kart
  {
    const mk = async () => { const ctx = await context({ viewport: { width: 960, height: 540 } }); const p = await ctx.newPage(); await p.goto(BASE + Q); await landing(p); return (await hooks(p)) ? p : null; };
    const A = await mk(), B = await mk();
    if (A && B) {
      await A.evaluate(() => { window.__game.room('', { mode: 'ffa', map: 'proving', duration: 720 }); });
      await A.waitForFunction(() => window.__game.match && window.__game.net?.roomCode, null, { timeout: 90000 });
      const code = await A.evaluate(() => window.__game.net.roomCode);
      await B.evaluate((c) => { window.__game.room(c); }, code);
      await playing(A); await playing(B);
      const bid = await B.evaluate(() => window.__game.net.id);
      await B.evaluate(() => { window.__game.match.override = { throttle: 1, steer: 0.5, drift: false, fire: false }; });
      await A.waitForFunction((id) => window.__game.match.karts.some((k) => k.id === id && k.alive && k.mesh.root.visible), bid, { timeout: 30000 });
      const seen = () => A.evaluate((id) => { const k = window.__game.match.karts.find((x) => x.id === id); return k ? { alive: k.alive, vis: k.mesh.root.visible, x: +k.pos.x.toFixed(1), z: +k.pos.z.toFixed(1) } : null; }, bid);
      ok((await seen())?.alive === true, 'before: A sees B driving');
      // B switches tab: the page reports hidden (what a real browser does; its frame loop stops there)
      const hide = (h) => B.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, h);
      await hide(true);
      await A.waitForTimeout(3000);
      const away = await A.evaluate((id) => { const k = window.__game.match.karts.find((x) => x.id === id); const tag = [...document.querySelectorAll('.bk-tag .n')].map((n) => n.textContent).find((t) => /AWAY/.test(t)); return k ? { alive: k.alive, vis: k.mesh.root.visible, netAway: k.netAway, tag: tag ?? null, hp: k.hp } : null; }, bid);
      ok(!!away && away.alive && away.vis && away.netAway, `B's tab hidden: A still has B on the track, marked away (${JSON.stringify(away)})`);
      // A's hits on the away kart (the game's own damage path, as a weapon would call it) until it goes down
      const aid = await A.evaluate(() => window.__game.net.id);
      for (let i = 0; i < 8; i++) {
        await A.evaluate((id) => { const m = window.__game.match; const v = m.karts.find((x) => x.id === id); if (v?.alive) m.weapons.damage(m.player, v, 30, 'rocket'); }, bid);
        await A.waitForTimeout(250);
      }
      await A.waitForTimeout(1200);
      const down = await A.evaluate(([id, aid]) => { const m = window.__game.match; const v = m.karts.find((x) => x.id === id); return { alive: v?.alive, aKills: m.player.kills, aDmg: m.player.netDmg }; }, [bid, aid]);
      ok(down.alive === false && down.aKills >= 1 && down.aDmg >= 100, `A knocks the away B out: the KO and damage count for A (${JSON.stringify(down)})`);
      await A.waitForTimeout(4500);
      ok(await A.evaluate((id) => window.__game.match.karts.find((x) => x.id === id)?.alive === false, bid), 'B stays down while away (no respawn of an empty seat)');
      await hide(false);
      const backB = await B.waitForFunction(() => window.__game.match.player.deaths >= 1, null, { timeout: 8000 }).then(() => true).catch(() => false);
      ok(backB, "B comes back: B's own game knows it was knocked out while away");
      const live = await A.waitForFunction((id) => { const k = window.__game.match.karts.find((x) => x.id === id); return !!k && k.alive && !k.netAway; }, bid, { timeout: 12000 }).then(() => true).catch(() => false);
      ok(live, 'B respawns and A sees B racing again (no longer away)');
      // Move the idle timestamp back so the test does not need to wait half a minute.
      await B.evaluate(() => {
        const m = window.__game.match;
        m.override = null;
        m.lastInput = performance.now() - 31000;
      });
      const awayFlag = (flag) => A.waitForFunction(([id, flag]) =>
        window.__game.match.karts.find(k => k.id === id)?.netAway === flag,
        [bid, flag], { timeout: 5000 }).then(() => true).catch(() => false);
      ok(await awayFlag(true), 'idle visible player becomes away');
      await B.keyboard.press('KeyW');
      ok(await awayFlag(false), 'driving clears the idle flag');
    } else ok(false, 'away: hooks unavailable, cannot run');
  }
} catch (e) {
  console.log('ERROR', e.stack || e);
  fails++;
}
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
