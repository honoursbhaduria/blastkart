// Responsive layout check: every screen at every window size, in Chromium and WebKit (closest to Safari).
// Asserts: no page scroll, no key control outside the viewport (things inside internal scrollers are fine),
// no overlap between the main landing blocks, and the text in bottom-bar cards is not cut by its card.
// Screenshots -> $QA_SHOTS/step75-<engine>-<screen>-<w>x<h>.png ; results merged into step75-results.json.
//
//   node dev/qa/responsive.mjs --engine webkit --sizes 1512x982,1440x814 --screens landing,garage --dpr 2
//   node dev/qa/responsive.mjs --engine chromium --mobile --sizes 844x390      (touch + coarse pointer)
//   --match   also start a solo match: HUD + pause at each size, resized live mid-match
// Each run stops itself at --budget seconds (default 270) and writes what it has.
import { chromium, webkit } from '/home/honours/smash/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] ?? true); };
const flag = (k) => process.argv.includes('--' + k);
const ENGINE = arg('engine', 'chromium');
const BASE = process.env.QA_URL || 'http://127.0.0.1:5178/';
const SHOTS = process.env.QA_SHOTS || '/home/honours/smash-screenshots';
const DPR = Number(arg('dpr', 1));
const MOBILE = flag('mobile');
const MATCH = flag('match');
const BUDGET = Number(arg('budget', 270)) * 1000;
const SIZES = String(arg('sizes', '1280x720,1366x768,1440x900,1512x982,1536x864,1920x1080,2560x1440,1024x640,900x600')).split(',').map((s) => s.split('x').map(Number));
const SCREENS = String(arg('screens', 'landing,picker,challenges,inventory,profile,friends,settings,shop,daily,garage')).split(',');
const T0 = Date.now();
const left = () => BUDGET - (Date.now() - T0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SHOTS, { recursive: true });

// what each screen is and how to reach it from the landing
const SCREEN = {
  landing: { root: '.ld', open: null, landing: true },
  picker: { root: '.ss', open: '[data-pick="map"]' },
  challenges: { root: '[data-panel="progress"]', open: '.ld-sm[data-tab="progress"]' },
  inventory: { root: '[data-panel="inventory"]', open: '.ld-sm[data-tab="inventory"]' },
  profile: { root: '[data-panel="profile"]', open: '.ld [data-a="profile"]' },
  friends: { root: '[data-panel="friends"]', open: '.ld-sm[data-tab="friends"]' },
  settings: { root: '.pp, .bk-popup, .cx-pop', open: '.ld [data-a="settings"]' },
  shop: { root: '.cx-shop, .sh', open: '.ld-sm[data-tab="shop"]' },
  daily: { root: '.cx-daily', open: '.ld [data-a="daily"]' },
  garage: { root: '.bk-gx', open: '.ld-sm[data-tab="garage"]', back: '.gx-back' },
};

/** in-page measurement. returns { issues: [...], info } */
function measure(o) {
  const W = innerWidth, H = innerHeight, issues = [];
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return null; const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || +cs.opacity === 0 || e.closest('[hidden]')) return null; return r; };
  const name = (e) => (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : e.tagName) + (e.textContent ? ` "${e.textContent.trim().slice(0, 18)}"` : '');
  const se = document.scrollingElement;
  if (se.scrollHeight > H + 1 || se.scrollWidth > W + 1 || scrollY || scrollX) issues.push(`page scroll ${se.scrollWidth}x${se.scrollHeight} at ${W}x${H}`);
  const roots = [...document.querySelectorAll(o.root)].filter(vis);
  if (!roots.length) return { issues: [`screen root ${o.root} not visible`], info: {} };
  // every interactive control and text leaf: inside the viewport, or inside an internal scroller.
  // Walk the ancestors: clip the rect by every overflow:hidden box (carousel pages / collapsed rows that end up fully
  // clipped are hidden by design); the first overflow:auto/scroll box means "pages internally" -> judge the scroller.
  const clipChain = (e, r) => {
    let vr = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const ov = cs.overflowX + ' ' + cs.overflowY;
      if (/(auto|scroll)/.test(ov)) return { scroller: p };
      if (/hidden|clip/.test(ov)) {
        const ar = p.getBoundingClientRect();
        vr = { left: Math.max(vr.left, ar.left), top: Math.max(vr.top, ar.top), right: Math.min(vr.right, ar.right), bottom: Math.min(vr.bottom, ar.bottom) };
        if (vr.right - vr.left < 1 || vr.bottom - vr.top < 1) return { hidden: true };
      }
    }
    return { vr };
  };
  let n = 0;
  for (const root of roots) {
    const cand = root.querySelectorAll('button, a, input, select, [role="tab"], b, strong, h1, h2, h3, small, span, label');
    for (const e of cand) {
      if (e.tagName === 'SPAN' || e.tagName === 'B' || e.tagName === 'SMALL' || e.tagName === 'STRONG') {
        if (![...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue; // text leaves only
      }
      if (e.closest('[aria-hidden="true"], .ld-evico, .ss-mico, .rnd-q, .bk-tags')) continue;
      const r = vis(e); if (!r) continue;
      n++;
      const c = clipChain(e, r);
      if (c.hidden) continue;
      if (c.scroller) {
        const ar = c.scroller.getBoundingClientRect();
        if (ar.bottom > H + 2 || ar.right > W + 2 || ar.top < -2 || ar.left < -2) issues.push(`scroller off-screen ${name(c.scroller)} [${ar.left|0},${ar.top|0},${ar.right|0},${ar.bottom|0}]`);
        continue;
      }
      const vr = c.vr;
      if (vr.left < -2 || vr.top < -2 || vr.right > W + 2 || vr.bottom > H + 2) issues.push(`off-screen ${name(e)} [${vr.left|0},${vr.top|0},${vr.right|0},${vr.bottom|0}] vp ${W}x${H}`);
    }
  }
  // explicit block checks (landing)
  const R = (s) => [...document.querySelectorAll(s)].map((e) => [e, vis(e)]).filter((x) => x[1]);
  for (const s of o.inside || []) for (const [e, r] of R(s)) if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) issues.push(`block off-screen ${s} [${r.left|0},${r.top|0},${r.right|0},${r.bottom|0}]`);
  const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  for (const [sa, sb] of o.overlap || []) {
    const A = R(sa), B = R(sb);
    for (const [ea, ra] of A) for (const [eb, rb] of B) {
      if (ea === eb || ea.contains(eb) || eb.contains(ea)) continue;
      const ov = inter(ra, rb);
      if (ov > 16) issues.push(`overlap ${sa} x ${sb} (${Math.round(ov)}px²) ${name(ea)} / ${name(eb)}`);
    }
  }
  // card text must sit inside its card (catches the Safari "bottom bar cut" case and squeezed cards)
  for (const s of o.contain || []) for (const [c, cr] of R(s)) {
    for (const e of c.querySelectorAll('button, b, small, span, strong')) {
      if (e.closest('[aria-hidden="true"], .ld-evico, .rthumb')) continue;
      if (e.tagName !== 'BUTTON' && ![...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim())) continue;
      const r = vis(e); if (!r) continue;
      if (r.left < cr.left - 2 || r.right > cr.right + 2 || r.top < cr.top - 2 || r.bottom > cr.bottom + 2) issues.push(`spills out of ${s}: ${name(e)} [${r.left|0},${r.top|0},${r.right|0},${r.bottom|0}] card [${cr.left|0},${cr.top|0},${cr.right|0},${cr.bottom|0}]`);
    }
  }
  return { issues: [...new Set(issues)].slice(0, 12), info: { n, scale: getComputedStyle(document.documentElement).getPropertyValue('--ui-scale') } };
}

const LANDING_CHECK = {
  root: '.ld',
  inside: ['.ld-side', '.ld-sm', '.ld-bot', '.ld-setup > *', '.ld-launchpad', '.ld-play', '.ld-topr', '.ld-pilot'],
  overlap: [['.ld-side', '.ld-bot'], ['.ld-side', '.ld-topr'], ['.ld-setup > *', '.ld-setup > *'], ['.ld-setup', '.ld-launchpad'], ['.ld-sm', '.ld-sm']],
  contain: ['.ld-setup > .ld-ev', '.ld-launchpad', '.ld-sm', '.ld-side .ld-pilot'],
};

const results = [];
const rec = (screen, w, h, r, extra = '') => {
  const status = r.issues.length ? 'FAIL' : 'PASS';
  results.push({ engine: ENGINE + (MOBILE ? '-touch' : ''), screen, size: `${w}x${h}`, status, issues: r.issues, scale: r.info?.scale?.trim?.() });
  console.log(`[${status}] ${ENGINE}${MOBILE ? '-touch' : ''} ${screen} ${w}x${h} scale=${r.info?.scale?.trim?.() ?? '?'} ${extra}${r.issues.length ? '\n    - ' + r.issues.join('\n    - ') : ''}`);
};

async function main() {
  const bt = ENGINE === 'webkit' ? webkit : chromium;
  const browser = ENGINE === 'webkit' ? await bt.launch() : await bt.launch({
    executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const [w0, h0] = SIZES[0];
  const ctx = await browser.newContext({
    viewport: { width: w0, height: h0 }, deviceScaleFactor: DPR,
    ...(MOBILE ? { hasTouch: true, isMobile: ENGINE === 'chromium' } : {}),
  });
  // keep quality low so software GL stays responsive; skip the boot shutter wait
  await ctx.addInitScript(() => {
    try { const s = JSON.parse(localStorage.getItem('bka.settings.v1') || '{}'); s.quality = 'low'; localStorage.setItem('bka.settings.v1', JSON.stringify(s)); } catch {}
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await page.goto(BASE + (MOBILE ? '?touch=1' : ''), { waitUntil: 'commit', timeout: 120000 });
  await page.waitForFunction(() => !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 150000 });
  await sleep(1500);
  const tag = ENGINE + (MOBILE ? '-touch' : '');
  const shot = (screen, w, h) => page.screenshot({ path: `${SHOTS}/step75-${tag}-${screen}-${w}x${h}.png`, timeout: 20000 }).catch((e) => console.log('shot fail', e.message.split('\n')[0]));
  const landingUp = () => page.waitForFunction(() => { const e = document.querySelector('.ld [data-a="play"]'); return e && e.getBoundingClientRect().width > 0; }, null, { timeout: 20000 }).catch(() => {});
  // wait until entrance / exit CSS animations have finished (measuring mid-slide reports false clipping)
  const settle = () => page.waitForFunction(() => !document.getAnimations().some((a) => (a.playState === 'running' || a.pending) && a.effect?.getTiming?.().iterations !== Infinity), null, { timeout: 4000 }).catch(() => {});
  // real tap / click first; if Playwright's actionability wait times out (slow software GL frames), fall back to a DOM click
  const tap = async (sel, root) => {
    const l = page.locator(sel).first();
    try { if (MOBILE) await l.dispatchEvent('click'); else await l.click({ timeout: 10000 }); return; } catch (e) { console.log(`  (slow click on ${sel}: ${e.message.split('\n')[0].slice(0, 70)})`); }
    // under software GL Playwright's post-click wait can time out although the click landed: only re-click if nothing opened
    await sleep(800);
    const opened = root && (await page.evaluate((r) => [...document.querySelectorAll(r)].some((e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]')), root));
    if (!opened) await page.evaluate((s) => document.querySelector(s)?.click(), sel);
  };

  outer: for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(700);
    for (const sc of SCREENS) {
      if (left() < 25000) { console.log('budget reached'); break outer; }
      const S = SCREEN[sc];
      try {
        // start from a clean landing: no panel / popup left open by the previous screen
        for (let i = 0; i < 3 && (await page.evaluate(() => [...document.querySelectorAll('.ld-panel:not([hidden]):not(.out), .ss, .cx-pop')].some((e) => e.getBoundingClientRect().width > 0))); i++) { await page.keyboard.press('Escape'); await sleep(450); }
        if (S.open) { await tap(S.open, S.root); await page.waitForSelector(S.root.split(',')[0].trim() + ', ' + S.root, { state: 'visible', timeout: 8000 }).catch(() => {}); await sleep(sc === 'garage' ? 2200 : 1300); }
        await settle();
        let r = await page.evaluate(measure, S.landing ? LANDING_CHECK : { root: S.root });
        // slow software-GL frames: a panel can still be mid-slide; judge the settled layout (re-measure once)
        if (r.issues.length) { await sleep(1500); await settle(); r = await page.evaluate(measure, S.landing ? LANDING_CHECK : { root: S.root }); }
        rec(sc, w, h, r);
        await shot(sc, w, h);
      } catch (e) { rec(sc, w, h, { issues: ['error: ' + e.message.split('\n')[0]] }); }
      if (S.open) {
        if (S.back) await tap(S.back).catch(() => page.keyboard.press('Escape'));
        else await page.keyboard.press('Escape');
        await sleep(400);
        // panels opened from the side nav may need a second Escape (nested popups)
        const still = await page.evaluate((root) => [...document.querySelectorAll(root)].some((e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]')), S.root);
        if (still) { await page.keyboard.press('Escape'); await sleep(400); }
        await landingUp();
      }
    }
  }

  if (MATCH && left() > 60000) {
    // solo match: HUD at every size, resized live (the match must keep running), pause menu
    await page.evaluate(() => window.__game.start('solo', { quality: 'low' }));
    await page.waitForFunction(() => window.__game.match && ['countdown', 'playing'].includes(window.__game.match.phase), null, { timeout: 90000 }).catch(() => {});
    await page.waitForFunction(() => window.__game.match?.phase === 'playing', null, { timeout: 45000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('#ui.bk-flying'), null, { timeout: 15000 }).catch(() => {});
    await sleep(800);
    for (const [w, h] of SIZES) {
      if (left() < 15000) break;
      await page.setViewportSize({ width: w, height: h });
      await sleep(900);
      await settle();
      const res = await page.evaluate(measure, { root: '.bk-hud', inside: ['.bk-timer', '.bk-board', '.bk-mini', '.bk-center', '.bk-speed', '.bk-touch > *'], overlap: [['.bk-board', '.bk-mini'], ['.bk-center', '.bk-speed'], ['.bk-touch .tc-btn', '.bk-speed'], ['.bk-touch .tc-btn', '.bk-touch .tc-btn'], ['.bk-touch .tc-btn', '.bk-center'], ['.bk-touch .tc-btn', '.bk-board'], ['.bk-touch .tc-btn', '.bk-mini'], ['.bk-touch .tc-pause', '.bk-timer']] });
      const live = await page.evaluate(() => {
        const m = window.__game.match; const c = document.querySelector('#game canvas');
        const cr = c.getBoundingClientRect();
        return { phase: m?.phase, canvas: `${Math.round(cr.width)}x${Math.round(cr.height)}`, vp: `${innerWidth}x${innerHeight}` };
      });
      if (live.canvas !== live.vp) res.issues.push(`canvas ${live.canvas} != viewport ${live.vp}`);
      if (!['playing', 'countdown'].includes(live.phase)) res.issues.push(`match phase after resize: ${live.phase}`);
      rec('hud', w, h, res, `(phase ${live.phase})`);
      await shot('hud', w, h);
      if (MOBILE) {
        // drive with the stick (synthetic touch pointer): the kart must move; FIRE wears the held weapon; both schemes
        const drove = await page.evaluate(async () => {
          const g = window.__game, m = g.match, z = document.querySelector('.bk-touch .tc-stickzone');
          if (!m || !z) return { ok: false, why: 'no touch pad' };
          g.give('rocket');
          const r = z.getBoundingClientRect(), x = r.left + r.width * 0.3, y = r.top + r.height * 0.7;
          const p0 = m.player.pos.clone();
          const ev = (t, dx, dy) => z.dispatchEvent(new PointerEvent(t, { pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: x + dx, clientY: y + dy }));
          ev('pointerdown', 0, 0); ev('pointermove', 30, -60);
          await new Promise((res) => setTimeout(res, 1600));
          const moved = m.player.pos.distanceTo(p0);
          ev('pointerup', 30, -60);
          const fire = document.querySelector('.bk-touch .tc-fire');
          return { ok: moved > 1, moved: +moved.toFixed(2), fireIcon: !fire.classList.contains('empty') };
        });
        rec('touch-drive', w, h, { issues: [...(drove.ok ? [] : [`stick did not drive: ${JSON.stringify(drove)}`]), ...(drove.fireIcon ? [] : ['FIRE button has no weapon icon'])], info: {} }, JSON.stringify(drove));
        await sleep(300);
        await shot('hud-joystick', w, h);
        await page.evaluate(() => { const t = document.querySelector('.bk-touch'); t.dataset.scheme = 'arrows'; const m = window.__game.match; if (m) Object.defineProperty(m, 'stuckHinted', { configurable: true, get: () => true, set: () => {} }); });
        await sleep(400);
        const ra = await page.evaluate(measure, { root: '.bk-hud', inside: ['.bk-touch > *'], overlap: [['.bk-touch .tc-btn', '.bk-touch .tc-btn'], ['.bk-touch .tc-reset', '.bk-touch .tc-btn'], ['.bk-touch .tc-btn', '.bk-center'], ['.bk-touch .tc-btn', '.bk-board']] });
        const resetUp = await page.evaluate(() => { const r = document.querySelector('.bk-touch .tc-reset'); return !!r && !r.hidden && r.getBoundingClientRect().width > 0; });
        if (!resetUp) ra.issues.push('RESET button not shown while stuck');
        rec('hud-arrows', w, h, ra);
        await shot('hud-arrows', w, h);
        await page.evaluate(() => { document.querySelector('.bk-touch').dataset.scheme = 'joystick'; const m = window.__game.match; if (m) { delete m.stuckHinted; m.stuckHinted = false; } });
      }
      if (left() > 20000) {
        if (MOBILE) await tap('.bk-touch .tc-pause').catch(() => page.keyboard.press('Escape'));
        else await page.keyboard.press('Escape');
        await sleep(700);
        const pr = await page.evaluate(measure, { root: '.bk-pause' });
        rec('pause', w, h, pr);
        await shot('pause', w, h);
        await page.keyboard.press('Escape');
        await sleep(400);
      }
    }
  }
  if (MOBILE && left() > 8000) {
    // portrait phone: the rotate-your-device guard covers everything
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(700);
    const rot = await page.evaluate(() => { const r = document.getElementById('bk-rotate'); if (!r) return 'missing'; const b = r.getBoundingClientRect(); return getComputedStyle(r).display !== 'none' && b.width >= innerWidth - 1 && b.height >= innerHeight - 1 ? 'ok' : `not covering (${getComputedStyle(r).display} ${b.width}x${b.height})`; });
    rec('rotate-guard', 390, 844, { issues: rot === 'ok' ? [] : [rot], info: {} });
    await shot('rotate', 390, 844);
  }
  await browser.close();
  const f = `${SHOTS}/step75-results.json`;
  let all = [];
  try { all = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  const key = (r) => `${r.engine}|${r.screen}|${r.size}`;
  const m = new Map(all.map((r) => [key(r), r]));
  for (const r of results) m.set(key(r), r);
  fs.writeFileSync(f, JSON.stringify([...m.values()], null, 1));
  const fails = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n${results.length} checks, ${fails} failed, page errors: ${errs.length ? errs.join(' | ') : 'none'} (${Math.round((Date.now() - T0) / 1000)}s)`);
  process.exitCode = fails ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exit(2); });
