// Mobile inspector: plays a solo match on emulated phones / tablets (touch, coarse pointer, landscape) and checks the
// things that make the phone view feel cramped:
//   - touch controls: every visible control >= MIN_TAP px, inside the safe viewport, no control overlapping another
//     control or a HUD panel
//   - HUD weight: share of the screen covered by HUD panels (board, timer, item, minimap, ...)
//   - framing: share of the screen height the player's kart takes (phones sit close so the kart reads big)
//   - frame time of a short drive (smoothness proxy; SwiftShader is slow, compare runs, not absolute numbers)
//   - both control schemes (joystick, arrows) and the layout editor (opens, drag moves a control, saves)
// Screenshots -> $QA_SHOTS/mobile-<device>-<scheme>.png ; results -> $QA_SHOTS/mobile-results.json
//
//   QA_URL=http://127.0.0.1:5211/ node dev/qa/mobile.mjs [--devices iphone14,pixel7,se,ipad] [--map stadium]
import { chromium } from '/home/honours/smash/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] ?? true); };
const BASE = process.env.QA_URL || 'http://127.0.0.1:5211/';
const SHOTS = process.env.QA_SHOTS || '/home/honours/smash-screenshots';
const CHROME = '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const MAP = arg('map', '');
const TAG = arg('tag', '');
const MIN_TAP = 56; // px: thumb targets in a moving game want more than the 44 px guideline
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SHOTS, { recursive: true });

// landscape CSS viewports as the browser shows them (toolbars take some height)
const DEVICES = {
  iphone14: { w: 844, h: 390, dpr: 3, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  pixel7: { w: 915, h: 360, dpr: 2.625, ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' },
  se: { w: 667, h: 340, dpr: 2, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1' },
  ipad: { w: 1180, h: 820, dpr: 2, ua: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
};
const pick = String(arg('devices', process.argv.includes('--sync') ? '' : 'iphone14,pixel7,se,ipad')).split(',').filter(Boolean);

const results = [];
const check = (dev, name, ok, ev = '') => {
  results.push({ dev, name, status: ok ? 'PASS' : 'FAIL', evidence: String(ev).slice(0, 400) });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${dev} :: ${name}${ev ? '  — ' + String(ev).slice(0, 300) : ''}`);
};

/** in-page: touch control + HUD geometry */
function geometry(minTap) {
  const W = innerWidth, H = innerHeight;
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return null; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || e.closest('[hidden]')) return null; return r; };
  const ctl = [];
  for (const e of document.querySelectorAll('.bk-touch .tc-btn, .bk-touch .tc-base, .bk-touch .tc-d, .bk-touch .tc-pause')) {
    const r = vis(e); if (!r) continue;
    ctl.push({ id: e.dataset.k || e.dataset.d || e.className.split(' ').find((c) => c.startsWith('tc-')), r: { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } });
  }
  const hud = [];
  for (const sel of ['.bk-board', '.bk-timer', '.bk-score', '.bk-item', '.bk-hp', '.bk-mini', '.bk-speed', '.bk-feed', '.bk-net', '.bk-ping', '.bk-team']) {
    for (const e of document.querySelectorAll(sel)) { const r = vis(e); if (r) hud.push({ id: sel, r: { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } }); }
  }
  const ov = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
  const issues = [];
  for (const c of ctl) {
    if (c.id !== 'tc-pause' && Math.min(c.r.w, c.r.h) < minTap) issues.push(`small ${c.id} ${Math.round(c.r.w)}x${Math.round(c.r.h)}`);
    if (c.r.l < -1 || c.r.t < -1 || c.r.r > W + 1 || c.r.b > H + 1) issues.push(`offscreen ${c.id}`);
  }
  for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) if (ov(ctl[i].r, ctl[j].r) > 4) issues.push(`overlap ${ctl[i].id}/${ctl[j].id}`);
  for (const c of ctl) for (const h of hud) if (ov(c.r, h.r) > 0.08 * c.r.w * c.r.h) issues.push(`covers HUD ${c.id}/${h.id}`);
  // HUD coverage (union approximated on a 4 px grid)
  const g = 4, cols = Math.ceil(W / g), rows = Math.ceil(H / g), mask = new Uint8Array(cols * rows);
  for (const h of hud) for (let y = Math.max(0, Math.floor(h.r.t / g)); y < Math.min(rows, Math.ceil(h.r.b / g)); y++) for (let x = Math.max(0, Math.floor(h.r.l / g)); x < Math.min(cols, Math.ceil(h.r.r / g)); x++) mask[y * cols + x] = 1;
  let n = 0; for (const v of mask) n += v;
  return { W, H, ctl, hud, issues, hudCover: n / mask.length, scheme: document.querySelector('.bk-touch')?.dataset.scheme };
}

/** in-page: player kart's projected height as a share of the screen height */
function framing() {
  const m = window.__game?.match; if (!m) return null;
  const cam = m.chase.camera;
  const V = cam.position.constructor;
  // kart-sized box around the kart origin (meshes may include long trails/FX; use a fixed 1.5 x 1.1 x 2.1 m box)
  const p = m.player.pos;
  const sin = Math.sin(m.player.yaw), cos = Math.cos(m.player.yaw);
  let minY = 1, maxY = -1, minX = 1, maxX = -1;
  for (const dx of [-0.75, 0.75]) for (const dy of [0, 1.1]) for (const dz of [-1.05, 1.05]) {
    const v = new V(p.x + dx * cos + dz * sin, (p.y || 0) + dy, p.z + dz * cos - dx * sin).project(cam);
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
  }
  return { kartH: (maxY - minY) / 2, kartW: (maxX - minX) / 2, camDist: +cam.position.distanceTo(new V(p.x, p.y || 0, p.z)).toFixed(2), fov: +cam.fov.toFixed(1) };
}

async function frameTimes(page, sec = 3) {
  return page.evaluate(async (sec) => {
    const t = []; let last = performance.now();
    await new Promise((res) => { const end = last + sec * 1000; const f = (now) => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    t.sort((a, b) => a - b);
    return { median: +t[Math.floor(t.length / 2)].toFixed(1), p95: +t[Math.floor(t.length * 0.95)].toFixed(1), frames: t.length };
  }, sec);
}

async function startMatch(page) {
  await page.waitForFunction(() => !!window.__game && !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 180000 });
  await page.evaluate((map) => { window.__game.start('solo', { mode: 'ffa', bots: 5, duration: 720, ...(map ? { map } : {}) }); }, MAP);
  await page.waitForFunction(() => window.__game?.match && window.__game.match.karts.length > 0, null, { timeout: 90000 });
  // the loading intro (shader compile) must be gone before anything is measured
  await page.waitForFunction(() => !document.querySelector('.mintro'), null, { timeout: 240000 });
  await sleep(800);
  await page.evaluate(() => {
    const m = window.__game.match;
    for (let i = 0; i < 1200 && m.phase === 'countdown'; i++) { m.paused = false; if (i % 30 === 0) m.flyover?.skip?.(); m.update(1 / 30); }
  });
  await page.waitForSelector('.bk-touch', { timeout: 20000 });
  // drive a little so the camera settles behind a moving kart
  await page.evaluate(() => window.__game.setControls({ steer: 0.2, throttle: 1, drift: false, fire: false }));
  await sleep(1800);
  await page.evaluate(() => window.__game.setControls(null));
  await sleep(500);
}

const SYNC = process.argv.includes('--sync');
const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
// --sync: the touch layout follows the account (save -> wipe this browser -> sign in again -> layout is back)
if (SYNC) {
  const d = DEVICES.iphone14;
  const ctx = await browser.newContext({ viewport: { width: d.w, height: d.h }, isMobile: true, hasTouch: true, userAgent: d.ua });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'commit', timeout: 150000 });
  await page.waitForFunction(() => !!window.__touch && !!window.__game, null, { timeout: 180000 });
  const acct = await page.evaluate(async () => {
    const name = 'Qa' + Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 7);
    const r = await fetch('/api/account', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    const j = await r.json();
    return j.token ? { token: j.token, gameId: j.player.gameId, name: j.player.name, email: null, emailVerified: false } : null;
  });
  check('sync', 'test account created', !!acct, acct?.gameId ?? 'missing');
  if (acct) {
    await page.evaluate((a) => localStorage.setItem('bka.account.v1', JSON.stringify(a)), acct);
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => !!window.__touch, null, { timeout: 180000 });
    await sleep(2500);
    await page.evaluate(() => window.__touch.setPrefs({ scheme: 'arrows', size: 1.3, layout: { fire: { x: 0.66, y: 0.55, s: 1.25 } } }));
    await sleep(1500); // debounced upload
    const srv = await page.evaluate(async (t) => (await (await fetch('/api/me/controls', { headers: { authorization: 'Bearer ' + t } })).json()).controls, acct.token);
    check('sync', 'layout uploaded to the account', srv?.layout?.fire?.x === 0.66 && srv?.scheme === 'arrows', JSON.stringify(srv));
    // log out: this browser forgets everything; log in again on a "new device"
    await page.evaluate(() => { localStorage.removeItem('bka.touch.v1'); localStorage.removeItem('bka.account.v1'); });
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => !!window.__touch, null, { timeout: 180000 });
    const wiped = await page.evaluate(() => window.__touch.prefs());
    check('sync', 'signed out: defaults', wiped.scheme === 'arrows' && !wiped.layout.fire, JSON.stringify(wiped));
    await page.evaluate((a) => { localStorage.setItem('bka.account.v1', JSON.stringify(a)); window.dispatchEvent(new CustomEvent('bka:account', { detail: a })); }, acct);
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => !!window.__touch, null, { timeout: 180000 });
    await page.waitForFunction(() => window.__touch.prefs().layout.fire, null, { timeout: 15000 }).catch(() => {});
    const back = await page.evaluate(() => window.__touch.prefs());
    const diag = await page.evaluate(async () => { const a = JSON.parse(localStorage.getItem('bka.account.v1') || 'null'); const c = a ? await (await fetch('/api/me/controls', { headers: { authorization: 'Bearer ' + a.token } })).json() : null; return { acct: a?.gameId, srv: c }; });
    check('sync', 'signed in again: layout restored from the account', back.scheme === 'arrows' && back.layout.fire?.x === 0.66 && back.size === 1.3, JSON.stringify(back) + ' diag ' + JSON.stringify(diag) + ' want ' + acct.gameId);
  }
  await ctx.close();
}
for (const id of pick) {
  const d = DEVICES[id]; if (!d) continue;
  const ctx = await browser.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: Math.min(d.dpr, 2), isMobile: true, hasTouch: true, userAgent: d.ua });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  try {
    await page.goto(BASE, { waitUntil: 'commit', timeout: 150000 });
    await startMatch(page);
    for (const scheme of ['joystick', 'arrows']) {
      await page.evaluate((s) => window.__touch?.setPrefs?.({ scheme: s }), scheme);
      await sleep(300);
      const g = await page.evaluate(geometry, MIN_TAP);
      const f = await page.evaluate(framing);
      const tag = `${id}-${scheme}${TAG ? '-' + TAG : ''}`;
      await page.screenshot({ path: `${SHOTS}/mobile-${tag}.png` });
      const mini = g.hud.find(h => h.id === '.bk-mini');
      check(tag, 'minimap top right', !!mini && mini.r.l > d.w * 0.6 && mini.r.t < 16);
      check(tag, `scheme applied (${g.scheme})`, g.scheme === scheme, g.scheme);
      check(tag, 'touch controls: size / on-screen / no overlap', g.issues.length === 0, g.issues.join('; '));
      const sizes = g.ctl.map((c) => `${c.id}:${Math.round(Math.min(c.r.w, c.r.h))}`).join(' ');
      check(tag, 'HUD covers <= 22% of the screen', g.hudCover <= 0.22, `${(g.hudCover * 100).toFixed(1)}% · controls ${sizes}`);
      if (f) check(tag, 'kart framed at 20-36% of screen height', f.kartH >= 0.2 && f.kartH <= 0.36, `kartH ${(f.kartH * 100).toFixed(1)}% kartW ${(f.kartW * 100).toFixed(1)}% camDist ${f.camDist} fov ${f.fov}`);
    }
    // small fixed buttons: thumb-sized
    const pz = await page.evaluate(() => { const r = document.querySelector('.bk-touch .tc-pause')?.getBoundingClientRect(); return r ? Math.min(r.width, r.height) : 0; });
    check(id, 'pause button >= 44 px', pz >= 44, String(pz));
    // Freeze simulation during controlled states. The real HUD poll still runs every 150 ms.
    const rs = await page.evaluate(async () => {
      const m = window.__game.match;
      m.paused = true;
      m.stuckHinted = true;
      await new Promise(r => setTimeout(r, 600));
      // layout height: the pop-in scale never advances in headless Chrome while the paused match renders no frames
      const h = (document.querySelector('.bk-touch .tc-reset'))?.offsetHeight ?? 0;
      m.stuckHinted = false;
      return h;
    });
    check(id, 'RESET pill >= 44 px', rs >= 44, String(rs));
    // touch wording: no keyboard instructions on a phone (stuck toast, fly-over, victory skip)
    const words = await page.evaluate(() => {
      const m = window.__game.match;
      const src = [m.stuckText?.(), document.querySelector('.bk-flyover, .fo-skip')?.textContent, window.__bkVictorySkipText?.()].filter(Boolean).join(' | ');
      return src;
    });
    const kb = await page.evaluate(() => window.__bkTouchWords?.() ?? 'missing hook');
    check(id, 'no keyboard wording on touch (stuck / fly-over / victory)', !/press r|press space|any key|click or/i.test(kb) && kb !== 'missing hook', kb + ' ' + words);
    // dead: the pad gets out of the way of the eliminated screen
    const deadPad = await page.evaluate(async () => {
      const m = window.__game.match, P = m.player;
      const was = P.alive; P.alive = false;
      await new Promise((r) => setTimeout(r, 400));
      const cs = getComputedStyle(document.querySelector('.bk-touch .tc-cfire'));
      const v = { vis: cs.visibility, op: +cs.opacity, pe: cs.pointerEvents };
      P.alive = was;
      await new Promise((r) => setTimeout(r, 400));
      const back = getComputedStyle(document.querySelector('.bk-touch .tc-cfire')).visibility === 'visible' ? 1 : 0;
      m.paused = false;
      return { ...v, back };
    });
    check(id, 'touch pad hidden while dead, back when alive', (deadPad.vis === 'hidden' || deadPad.op < 0.4) && deadPad.back > 0.5, JSON.stringify(deadPad));
    const ft = await frameTimes(page);
    check(id, 'frame time (SwiftShader, relative only)', true, JSON.stringify(ft));
    // pause: the corner button opens it; quick settings has a Shadows switch that really turns the shadow pass off
    await page.click('.bk-touch .tc-pause');
    await page.waitForSelector('.bk-pause', { timeout: 5000 });
    const clash = await page.evaluate(() => {
      const t = document.querySelector('.bk-pause .pz-title')?.getBoundingClientRect();
      if (!t) return 'no title';
      const hit = [];
      for (const e of document.querySelectorAll('.bk-hud .bk-board, .bk-hud .bk-mini, .bk-hud .bk-timer, .bk-hud .bk-item, .bk-touch .tc-ctl')) {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
        if (r.width < 2 || cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
        if (Math.min(r.right, t.right) - Math.max(r.left, t.left) > 2 && Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top) > 2) hit.push(e.className.split(' ').slice(0, 2).join('.'));
      }
      return hit.join(', ');
    });
    check(id, 'pause: no HUD / touch control shows through the pause title', clash === '', clash);
    await page.click('.bk-pause [data-a="settings"]');
    const hasSw = await page.locator('.bk-pause [data-shadows="off"]').count();
    check(id, 'pause > settings has a Shadows switch', hasSw > 0);
    if (hasSw) {
      await page.click('.bk-pause [data-shadows="off"]');
      await sleep(200);
      const off = await page.evaluate(() => window.__game.look.renderer.shadowMap.enabled);
      await page.screenshot({ path: `${SHOTS}/mobile-${id}-pause${TAG ? '-' + TAG : ''}.png` });
      await page.click('.bk-pause [data-shadows="on"]');
      await sleep(200);
      const on = await page.evaluate(() => window.__game.look.renderer.shadowMap.enabled);
      check(id, 'Shadows Off disables the shadow pass, On restores it', off === false && on === true, `off:${off} on:${on}`);
    }
    await page.click('.bk-pause [data-a="resume"]');
    await sleep(300);
    // layout editor: opens, a drag moves FIRE, save persists
    const ed = await page.evaluate(() => !!window.__touch?.openEditor);
    if (ed) {
      await page.evaluate(() => window.__touch.openEditor());
      await page.waitForSelector('.tce', { timeout: 5000 });
      await page.screenshot({ path: `${SHOTS}/mobile-${id}-editor${TAG ? '-' + TAG : ''}.png` });
      const b = await page.locator('.tce [data-k="fire"]').boundingBox();
      // grow the steering control at its default spot: it must stay on screen and clear of the bar
      await page.evaluate(() => { const c = document.querySelector('.tce [data-id="steer"]'); c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, clientX: c.getBoundingClientRect().x + 20, clientY: c.getBoundingClientRect().y + 20 })); c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 })); const r = document.querySelector('.tce [data-r="sel"]'); r.value = '1.6'; r.dispatchEvent(new Event('input')); });
      await sleep(250);
      const fit = await page.evaluate(() => { const W = innerWidth, H = innerHeight, bar = document.querySelector('.tce-bar').getBoundingClientRect(); const bad = []; for (const c of document.querySelectorAll('.tce .tc-ctl')) { if (getComputedStyle(c).display === 'none') continue; const r = c.getBoundingClientRect(); if (r.width < 2) continue; if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) bad.push(c.dataset.id + ' off'); if (Math.min(r.right, bar.right) - Math.max(r.left, bar.left) > 2 && Math.min(r.bottom, bar.bottom) - Math.max(r.top, bar.top) > 2) bad.push(c.dataset.id + ' under bar'); } return { bad, bar: Math.round(bar.height) }; });
      check(id, 'layout editor: resized control stays on screen, clear of the bar; bar <= 64 px', fit.bad.length === 0 && fit.bar <= 64, JSON.stringify(fit));
      await page.click('.tce [data-a="reset"]');
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 - 120, b.y + b.height / 2 - 60, { steps: 6 }); await page.mouse.up();
      await page.click('.tce [data-a="save"]');
      await sleep(300);
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.touch.v1') || '{}').layout?.fire);
      check(id, 'layout editor: drag + save stores FIRE position', !!saved, JSON.stringify(saved));
      const nb = await page.locator('.bk-touch .tc-fire').boundingBox();
      check(id, 'layout editor: FIRE moved in the match', nb && Math.abs(nb.x - b.x) > 60, `${b.x.toFixed(0)} -> ${nb?.x.toFixed(0)}`);
      await page.evaluate(() => window.__touch.setPrefs({ layout: {} }));
    } else check(id, 'layout editor available', false, 'window.__touch.openEditor missing');
    check(id, 'no page errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    check(id, 'run', false, e.message);
    await page.screenshot({ path: `${SHOTS}/mobile-${id}-error.png` }).catch(() => {});
  }
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${SHOTS}/mobile-results${TAG ? '-' + TAG : ''}.json`, JSON.stringify(results, null, 2));
const fails = results.filter((r) => r.status === 'FAIL').length;
console.log(`\n${results.length - fails}/${results.length} passed`);
process.exit(fails ? 1 : 0);
