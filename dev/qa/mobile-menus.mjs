// Phone menu checks (html.bk-phone): results, first-run sign-in, quick settings, profile / friends sheets, small
// targets, pause. Emulated phones in landscape (touch, coarse pointer, iPhone / Android UA). Every check measures
// real on-screen px (getBoundingClientRect, font-size x the zoom of every ancestor), so the phone menu zoom counts.
//
//   QA_URL=http://127.0.0.1:5231/ node dev/qa/mobile-menus.mjs [--devices iphone14,se,pixel7] [--only results,pause,...]
// Screenshots -> $QA_SHOTS/menus-<device>-<screen>.png (QA_SHOTS default /home/honours/smash-screenshots, --tag adds a suffix)
// Exit code 1 when any check fails.
import { chromium } from '/home/honours/smash/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] ?? true); };
const BASE = process.env.QA_URL || 'http://127.0.0.1:5231/';
const SHOTS = process.env.QA_SHOTS || '/home/honours/smash-screenshots';
const CHROME = '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const TAG = arg('tag', '');
const MIN_TAP = 44;
const MIN_FONT = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SHOTS, { recursive: true });

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DEVICES = {
  iphone14: { w: 844, h: 390, dpr: 2, ua: IOS },
  se: { w: 667, h: 340, dpr: 2, ua: IOS },
  pixel7: { w: 915, h: 360, dpr: 2, ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36' },
};
const devs = String(arg('devices', 'iphone14,se,pixel7')).split(',').filter(Boolean);
const only = arg('only', '') ? String(arg('only')).split(',') : null;
const want = (n) => !only || only.includes(n);

const results = [];
const check = (dev, name, ok, ev = '') => {
  results.push({ dev, name, ok: !!ok, ev: String(ev).slice(0, 600) });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${dev} :: ${name}${ev ? '  — ' + String(ev).slice(0, 400) : ''}`);
};

// ---------------------------------------------------------------- in-page helpers (installed once per page)
function installHelpers() {
  const zoomOf = (e) => { let z = 1; for (let a = e; a && a.nodeType === 1; a = a.parentElement) { const v = parseFloat(getComputedStyle(a).zoom); if (v > 0) z *= v; } return z; };
  const shown = (e) => {
    if (!e || !e.isConnected) return false;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let a = e; a && a.nodeType === 1; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false; }
    return true;
  };
  const rect = (e) => { const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const label = (e) => (e.dataset?.a || e.dataset?.t || e.getAttribute?.('aria-label') || String(e.className || e.tagName).split(' ')[0]) + ':' + (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  /** smallest on-screen font among visible text inside root (only text that sits inside the viewport) */
  const minFont = (root) => {
    const W = innerWidth, H = innerHeight;
    let m = 99, who = '';
    const bad = [];
    for (const e of [root, ...root.querySelectorAll('*')]) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!shown(e)) continue;
      const r = e.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) continue;
      const f = parseFloat(getComputedStyle(e).fontSize) * zoomOf(e);
      if (f < m) { m = f; who = label(e); }
      if (f < 10 - 0.05) bad.push(`${label(e)} ${f.toFixed(1)}px`);
    }
    return { min: +m.toFixed(2), who, bad: bad.slice(0, 12) };
  };
  /** visible buttons in root: sizes + off-screen */
  const buttons = (root, sel = 'button, [role=button], a[href], input:not([type=hidden]), select') => [...root.querySelectorAll(sel)].filter(shown).map((e) => ({ id: label(e), ...rect(e) }));
  window.__qa = { zoomOf, shown, rect, label, minFont, buttons };
}

async function launch() {
  return chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
}
async function phone(browser, id) {
  const d = DEVICES[id];
  const ctx = await browser.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, isMobile: true, hasTouch: true, userAgent: d.ua });
  await ctx.addInitScript(() => {
    Element.prototype.requestFullscreen = function () { return Promise.resolve(); };
    try { localStorage.setItem('bka.a2hs', '1'); } catch {}
  });
  await ctx.addInitScript(installHelpers);
  const page = await ctx.newPage();
  page.errs = [];
  page.on('pageerror', (e) => page.errs.push('PAGEERR ' + String(e).slice(0, 300)));
  page.ctx = ctx; page.dev = d; page.id = id;
  page.setDefaultTimeout(120000);
  return page;
}
async function landing(page) {
  await page.goto(BASE, { waitUntil: 'commit', timeout: 180000 });
  await page.waitForFunction(() => !!window.__game && !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 240000 });
  await sleep(1200);
}
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/menus-${p.id}-${n}${TAG ? '-' + TAG : ''}.png` }).catch(() => {});
const click = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel);
async function closeAll(p) {
  for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await sleep(250); }
  await p.waitForFunction(() => !document.querySelector('.pp, .ld-panel:not([hidden]), .ss, .cx-pop, .mm'), null, { timeout: 8000 }).catch(() => {});
}

// ---------------------------------------------------------------- checks
async function firstRun(p) {
  // the welcome / sign-in popup opens by itself on a fresh device (accounts server must answer)
  const up = await p.waitForFunction(() => !!document.querySelector('.si-pop .pp-card'), null, { timeout: 20000 }).then(() => true, () => false);
  if (!up) await click(p, '.ld [data-a=signin]');
  await p.waitForSelector('.si-pop .ac-btn', { timeout: 15000 });
  await sleep(900); // the popup focuses ~30-40 ms after opening
  await shot(p, 'signin');
  const r = await p.evaluate(() => {
    const a = document.activeElement;
    const btn = document.querySelector('.si-pop .ac-btn');
    const card = document.querySelector('.si-pop .pp-card');
    const foot = document.querySelector('.si-pop .pp-acts');
    const body = __qa.rect(document.querySelector('.si-pop .pp-body'));
    const fr = foot && __qa.shown(foot) ? __qa.rect(foot) : null;
    return { body, active: a ? `${a.tagName}.${a.className}` : null, isInput: !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName), btn: __qa.rect(btn), foot: fr, card: __qa.rect(card), W: innerWidth, H: innerHeight, btns: __qa.buttons(card) };
  });
  check(p.id, '2 sign-in: no input focused on open (no keyboard pop)', !r.isInput, r.active);
  check(p.id, '2 sign-in: SIGN IN button not under the footer, fully in view', (!r.foot || r.btn.b <= r.foot.t) && r.btn.b <= r.body.b + 1, JSON.stringify({ btn: r.btn, foot: r.foot, body: r.body }));
  const off = r.btns.filter((b) => b.l < -1 || b.t < -1 || b.r > r.W + 1 || b.b > r.H + 1);
  const small = r.btns.filter((b) => /^(Close:|ac-btn|on:|BUTTON:|si-guest)/.test(b.id) && b.h < 44);
  check(p.id, '5 sign-in: close / tabs / SIGN IN >= 44 tall', !small.length, JSON.stringify(small));
  check(p.id, '2 sign-in: card + buttons inside viewport', r.card.t >= -1 && r.card.b <= r.H + 1 && r.card.r <= r.W + 1 && !off.length, JSON.stringify({ card: r.card, off }));
  await closeAll(p);
}

async function landingTargets(p) {
  await sleep(600);
  await shot(p, 'landing');
  const r = await p.evaluate(() => __qa.buttons(document, '.ld .ld-seg button'));
  check(p.id, '5 landing Solo/Online >= 44 tall', r.length === 2 && r.every((b) => b.h >= 44), JSON.stringify(r));
  const top = await p.evaluate(() => __qa.buttons(document, '.ld .ld-topr .ld-ib'));
  const tsmall = top.filter((b) => b.w < 44 || b.h < 44);
  check(p.id, '5 landing top icons >= 44x44', top.length > 0 && !tsmall.length, JSON.stringify(tsmall));
}

async function quickSettings(p) {
  await click(p, '.ld [data-a=settings]');
  await p.waitForSelector('.pp [data-tlayout], .pp .pp-seg', { timeout: 15000 });
  await sleep(700);
  await shot(p, 'quicksettings');
  const r = await p.evaluate(() => {
    const body = document.querySelector('.pp .pp-body');
    const card = document.querySelector('.pp .pp-card');
    const segs = __qa.buttons(document, '.pp .pp-seg button');
    const tl = document.querySelector('.pp [data-tlayout]');
    const scrolls = body.scrollHeight > body.clientHeight + 2;
    // scroll hint: the card is flagged .pp-more while content sits below the fold, and something visible marks it
    const hint = card.classList.contains('pp-more') && (() => { const cs = getComputedStyle(card.querySelector('.pp-acts') ?? body, '::before'); const cb = getComputedStyle(card.querySelector('.pp-acts') ?? body); return (cs.content !== 'none' && cs.boxShadow !== 'none') || cb.boxShadow !== 'none'; })();
    body.scrollTop = body.scrollHeight;
    // scroll events land on the next rendered frame (slow under SwiftShader): poll up to 8 s
    const atEnd = new Promise((res) => { const t0 = performance.now(); const tick = () => (!card.classList.contains('pp-more') ? res(true) : performance.now() - t0 > 8000 ? res(false) : setTimeout(tick, 100)); tick(); });
    return atEnd.then((cleared) => ({ segMin: Math.min(...segs.map((s) => s.h)), segs: segs.length, tl: tl ? __qa.rect(tl) : null, scrolls, hint, cleared }));
  });
  check(p.id, '3 quick settings: Edit layout >= 44 tall', r.tl && r.tl.h >= 44, JSON.stringify(r.tl));
  check(p.id, '3 quick settings: segment buttons >= 40 tall', r.segs > 0 && r.segMin >= 40, `min ${r.segMin} of ${r.segs}`);
  check(p.id, '3 quick settings: scroll hint while more below, gone at the end', !r.scrolls || (r.hint && r.cleared), JSON.stringify({ scrolls: r.scrolls, hint: r.hint, cleared: r.cleared }));
  await closeAll(p);
}

async function sheets(p) {
  for (const [n, sel, panel] of [['profile', '.ld [data-a=profile]', 'profile'], ['friends', '.ld [data-tab=friends]', 'friends']]) {
    await click(p, sel);
    const ok = await p.waitForFunction((pn) => { const e = document.querySelector(`.ld-panel[data-panel="${pn}"]`); return e && !e.hidden && __qa.shown(e); }, panel, { timeout: 15000 }).then(() => true, () => false);
    await sleep(700);
    await shot(p, n);
    const r = await p.evaluate((pn) => { const e = document.querySelector(`.ld-panel[data-panel="${pn}"]`); return { W: innerWidth, sheet: e ? __qa.rect(e) : null, btns: e ? __qa.buttons(e) : [] }; }, panel);
    const off = r.btns.filter((b) => b.r > r.W + 1 || b.l < -1);
    check(p.id, `4 ${n} sheet: every button inside the screen width`, ok && r.sheet && r.sheet.r <= r.W + 1 && !off.length, JSON.stringify({ sheet: r.sheet, off: off.slice(0, 6) }));
    await closeAll(p);
  }
}

async function picker(p) {
  await click(p, '.ld [data-pick=mode]');
  await p.waitForSelector('[data-ss-lobby]', { timeout: 15000 });
  await sleep(700);
  await shot(p, 'picker');
  const r = await p.evaluate(() => __qa.buttons(document, '[data-ss-lobby]'));
  check(p.id, '5 picker FFA/Versus >= 44 tall', r.length === 2 && r.every((b) => b.h >= 44), JSON.stringify(r));
  await closeAll(p);
}

async function garage(p) {
  await click(p, '.ld [data-tab=garage]');
  await p.waitForSelector('.bk-gx .gx-tabs button', { timeout: 30000 });
  await sleep(2500);
  await shot(p, 'garage');
  const r = await p.evaluate(() => __qa.buttons(document, '.bk-gx .gx-tabs button'));
  const small = r.filter((b) => b.w < 44 || b.h < 44);
  check(p.id, '5 garage tabs >= 44x44', r.length > 0 && !small.length, JSON.stringify(small.slice(0, 8)));
  await closeAll(p);
  await p.evaluate(() => [...document.querySelectorAll('.bk-gx button')].find((b) => /back/i.test(b.textContent))?.click());
  await p.waitForFunction(() => !!document.querySelector('.ld [data-a=play]') && !document.querySelector('.bk-gx'), null, { timeout: 30000 }).catch(() => {});
  await sleep(600);
}

async function matchmaking(p) {
  await click(p, '.ld [data-m=online]');
  await sleep(300);
  await click(p, '.ld [data-a=play]');
  const up = await p.waitForSelector('.mm .mm-cancel', { timeout: 60000 }).then(() => true, () => false);
  await sleep(300); // measure at once: the queue fills with bots after 10 s and the screen goes
  const r = await p.evaluate(() => { const b = document.querySelector('.mm-cancel'); const k = b?.querySelector('kbd'); return b ? { btn: __qa.rect(b), kbd: !!k && __qa.shown(k) } : null; });
  await shot(p, 'matchmaking');
  check(p.id, '5 matchmaking Cancel >= 44 tall', up && r && r.btn.h >= 44, JSON.stringify(r));
  check(p.id, '6 matchmaking: no Esc badge on touch', up && r && !r.kbd, JSON.stringify(r));
  await click(p, '.mm-cancel');
  await p.waitForFunction(() => !document.querySelector('.mm'), null, { timeout: 15000 }).catch(() => {});
  await sleep(500);
  await click(p, '.ld [data-m=solo]');
  await sleep(300);
}

async function pauseAndResults(p) {
  await p.evaluate(() => window.__game.start('solo', { mode: 'ffa', bots: 7, duration: 720 }));
  await p.waitForFunction(() => window.__game?.match && !document.querySelector('.mintro') && !document.getElementById('bk-boot'), null, { timeout: 300000 });
  await sleep(800);
  await p.evaluate(() => { const m = window.__game.match; for (let i = 0; i < 1500 && m.phase !== 'race' && m.phase !== 'play' && m.phase === 'countdown'; i++) { m.paused = false; if (i % 30 === 0) m.flyover?.skip?.(); m.update(1 / 30); } });
  await sleep(500);
  if (want('pause')) {
    await p.keyboard.press('Escape');
    let up = await p.waitForSelector('.bk-pause', { timeout: 8000 }).then(() => true, () => false);
    if (!up) { await click(p, '.tc-pause'); up = await p.waitForSelector('.bk-pause', { timeout: 8000 }).then(() => true, () => false); }
    await sleep(900);
    await shot(p, 'pause');
    const r = await p.evaluate(() => {
      const L = document.querySelector('.bk-pause');
      const parts = [...L.querySelectorAll('.pz-left, .pz-right')].filter(__qa.shown).map(__qa.rect);
      const bottom = Math.max(...parts.map((x) => x.b));
      const names = [...L.querySelectorAll('.pz-row .n')].filter(__qa.shown).map((e) => parseFloat(getComputedStyle(e).fontSize) * __qa.zoomOf(e));
      const kbd = [...L.querySelectorAll('.pz-b kbd')].filter(__qa.shown).length;
      return { H: innerHeight, bottom, parts, names: names.length ? +Math.min(...names).toFixed(1) : 0, font: __qa.minFont(L), kbd };
    });
    check(p.id, '6 pause: standings names >= 10px', up && r.names >= MIN_FONT, `names ${r.names}px`);
    check(p.id, '6 pause: all text >= 10px', up && r.font.min >= MIN_FONT - 0.05, JSON.stringify(r.font));
    check(p.id, '6 pause: layout uses the height (content reaches the lower 20%)', up && r.bottom >= r.H * 0.8, JSON.stringify({ bottom: r.bottom, H: r.H }));
    check(p.id, '6 pause: no Esc badge on touch', up && r.kbd === 0, `visible kbd ${r.kbd}`);
    await click(p, '.bk-pause [data-a=controls]');
    await sleep(600);
    await shot(p, 'pause-controls');
    const c = await p.evaluate(() => {
      const t = document.querySelector('.bk-pause .pz-tab[data-tab=controls]');
      const keys = [...t.querySelectorAll('.pz-keys')];
      const kb = t.querySelector('.pz-keys.kb') ?? keys[0];
      const tc = t.querySelector('.pz-keys.tc') ?? keys[1];
      return { kb: !!kb && __qa.shown(kb), tc: !!tc && __qa.shown(tc), font: __qa.minFont(t) };
    });
    check(p.id, '6 pause controls: keyboard list hidden, touch list shown', !c.kb && c.tc, JSON.stringify(c));
    await click(p, '.bk-pause [data-a=settings]');
    await sleep(600);
    await shot(p, 'pause-settings');
    const s = await p.evaluate(() => { const t = document.querySelector('.bk-pause .pz-tab[data-tab=settings]'); return t ? { sound: !!t.querySelector('[data-sound]'), shadows: !!t.querySelector('[data-shadows]'), font: __qa.minFont(t), segs: __qa.buttons(t, '.pz-seg button').map((b) => b.h) } : null; });
    check(p.id, '6 pause settings: Sound + Shadows rows kept, text >= 10px', s && s.sound && s.shadows && s.font.min >= MIN_FONT - 0.05, JSON.stringify(s));
    await click(p, '.bk-pause [data-a=resume]');
    await sleep(600);
  }
  if (!want('results')) return;
  await p.evaluate(() => window.__game.match.end());
  // victory art, then results (tap skips the victory)
  for (let i = 0; i < 40; i++) {
    if (await p.evaluate(() => !!document.querySelector('.rs3'))) break;
    await sleep(1500);
    await p.evaluate(() => document.querySelector('.bk-vic, .vic, [class*=victory]')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))).catch(() => {});
    await p.mouse.click(p.dev.w / 2, p.dev.h / 2).catch(() => {});
  }
  const up = await p.waitForSelector('.rs3 [data-a=again]', { timeout: 60000 }).then(() => true, () => false);
  await sleep(5000); // count-ups, XP bar, challenge ticks
  await shot(p, 'results');
  const r = await p.evaluate(() => {
    const L = document.querySelector('.rs3');
    const W = innerWidth, H = innerHeight;
    const btn = (s) => { const e = L.querySelector(s); return e ? __qa.rect(e) : null; };
    const off = __qa.buttons(L).filter((b) => b.l < -1 || b.t < -1 || b.r > W + 1 || b.b > H + 1);
    const blocks = [...L.querySelectorAll('.rs3-top, .rs3-main, .rs3-acts')].filter(__qa.shown).map((e) => ({ c: e.className, ...__qa.rect(e) })).filter((b) => b.l < -1 || b.t < -1 || b.r > W + 1 || b.b > H + 1);
    return { menu: btn('[data-a=menu]'), again: btn('[data-a=again]'), font: __qa.minFont(L), off, blocks, sx: L.scrollWidth > L.clientWidth + 1 };
  });
  check(p.id, '1 results: MENU / RACE AGAIN >= 44 tall', up && r.menu?.h >= 44 && r.again?.h >= 44, JSON.stringify({ menu: r.menu, again: r.again }));
  check(p.id, '1 results: all visible text >= 10px', up && r.font.min >= MIN_FONT - 0.05, JSON.stringify(r.font));
  check(p.id, '1 results: nothing off-screen', up && !r.off.length && !r.blocks.length && !r.sx, JSON.stringify({ off: r.off.slice(0, 6), blocks: r.blocks, sx: r.sx }));
}

// ---------------------------------------------------------------- run
const browser = await launch();
for (const id of devs) {
  const p = await phone(browser, id);
  try {
    await landing(p);
    const phoneCls = await p.evaluate(() => document.documentElement.classList.contains('bk-phone'));
    check(id, 'html.bk-phone set', phoneCls);
    const steps = [['signin', firstRun], ['landing', landingTargets], ['quick', quickSettings], ['sheets', sheets], ['picker', picker], ['garage', garage], ['mm', matchmaking]];
    for (const [n, fn] of steps) {
      if (!want(n)) continue;
      try { await fn(p); } catch (e) { check(id, `${n}: run`, false, e.message.split('\n')[0]); await shot(p, `${n}-error`); await closeAll(p); }
    }
    if (want('pause') || want('results')) {
      try { await pauseAndResults(p); } catch (e) { check(id, 'match: run', false, e.message.split('\n')[0]); await shot(p, 'match-error'); }
    }
  } catch (e) { check(id, 'run', false, e.message.split('\n')[0]); await shot(p, 'error'); }
  check(id, 'no page errors', p.errs.length === 0, p.errs.slice(0, 5).join(' | '));
  await p.ctx.close();
}
await browser.close();
const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
fs.writeFileSync(`${SHOTS}/menus-results${TAG ? '-' + TAG : ''}.json`, JSON.stringify(results, null, 1));
process.exit(fails.length ? 1 : 0);
