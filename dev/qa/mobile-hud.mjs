// Phone HUD readability (test-first): plays a solo match on emulated phones in landscape and checks that the in-match
// HUD stays compact but READABLE:
//   - min effective font size (computed font-size x CSS zoom chain) of visible text in the board, timer, HP, item,
//     kill feed, toasts, countdown and the death / eliminated card >= MIN_PX; key names / numbers >= MIN_KEY_PX
//   - HUD panels don't overlap the touch controls or each other; HUD covers <= 22% of the screen
//   - desktop (1366x768, no touch): font sizes identical to the recorded baseline (dev/qa/mobile-hud.desktop.json;
//     record it with --record before changing CSS)
// Screenshots -> $QA_SHOTS/fix-hud-<device>-<state>.png
//
//   QA_URL=http://127.0.0.1:5232/ node dev/qa/mobile-hud.mjs [--devices iphone14,se,pixel7,desktop] [--record]
import { chromium } from '/home/honours/smash/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] ?? true); };
const BASE = process.env.QA_URL || 'http://127.0.0.1:5232/';
const SHOTS = process.env.QA_SHOTS || '/home/honours/smash-screenshots';
const CHROME = '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const BASELINE = new URL('./mobile-hud.desktop.json', import.meta.url).pathname;
const RECORD = process.argv.includes('--record');
const MIN_PX = 9;
const MIN_KEY_PX = 12;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(SHOTS, { recursive: true });

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DEVICES = {
  iphone14: { w: 844, h: 390, dpr: 2, touch: true },
  se: { w: 667, h: 340, dpr: 2, touch: true },
  pixel7: { w: 915, h: 360, dpr: 2, touch: true },
  desktop: { w: 1366, h: 768, dpr: 1, touch: false },
};
const pick = String(arg('devices', 'iphone14,se,pixel7,desktop')).split(',').filter(Boolean);

let fails = 0;
const check = (dev, name, ok, ev = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${dev} :: ${name}${ev ? '  — ' + String(ev).slice(0, 400) : ''}`);
};

/** in-page: effective font sizes of visible text under each selector group */
function fonts(groups) {
  const zoomOf = (e) => { let z = 1; for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const v = parseFloat(getComputedStyle(p).zoom); if (v > 0) z *= v; } return z; };
  // transform scale of ancestors (the mode banner is scaled, not font-sized): rendered width / layout width
  const scaleOf = (e) => { let k = 1; for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const cs = getComputedStyle(p); const t = cs.transform; if (t && t !== 'none') { const m = new DOMMatrix(t); k *= Math.hypot(m.a, m.b); } const sc = parseFloat(cs.scale); if (sc > 0) k *= sc; } return k; };
  const shown = (e) => {
    for (let p = e; p && p.nodeType === 1; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false;
    }
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  // a loaded machine may not have ticked the entrance animations yet: jump finite ones to their end state
  for (const a of document.getAnimations()) { try { if (a.effect?.getComputedTiming?.().endTime !== Infinity) a.finish(); } catch {} }
  const out = {};
  for (const [g, sel] of Object.entries(groups)) {
    const items = [];
    for (const root of document.querySelectorAll(sel)) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        if (!t.textContent.trim()) continue;
        const e = t.parentElement;
        if (!e || !shown(e)) continue;
        const raw = parseFloat(getComputedStyle(e).fontSize) * zoomOf(e);
        const px = raw * scaleOf(e);
        let cls = (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '') || e.tagName.toLowerCase();
        if (e.closest('.bk-item.empty')) cls += '~empty'; // empty-slot text is styled apart from an item name
        items.push({ k: `${cls}:${t.textContent.trim().slice(0, 14)}`, cls, px: +px.toFixed(2), raw: +raw.toFixed(2) });
      }
    }
    out[g] = items;
  }
  return out;
}

/** in-page: HUD panel + touch control rects */
function layout() {
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return null; for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return null; } return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  const hud = [], ctl = [];
  for (const sel of ['.bk-board', '.bk-timer', '.bk-item', '.bk-hp', '.bk-mini', '.bk-feed .e', '.bk-score']) for (const e of document.querySelectorAll('.bk-hud ' + sel)) { const r = vis(e); if (r) hud.push({ id: sel, r }); }
  for (const e of document.querySelectorAll('.bk-mode-layer :is(.md-ffa, .md-teams, .md-royale, .md-bomb, .md-coins, .md-spot, .md-turf, .md-haul)')) { const r = vis(e); if (r) hud.push({ id: 'mode-banner', r }); }
  for (const e of document.querySelectorAll('.bk-touch .tc-ctl')) { const r = vis(e); if (r) ctl.push({ id: e.dataset.k || e.className.split(' ').slice(0, 2).join('.'), r }); }
  return { W: innerWidth, H: innerHeight, hud, ctl };
}

const ov = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
function coverage({ W, H, hud }) {
  const g = 4, cols = Math.ceil(W / g), rows = Math.ceil(H / g), mask = new Uint8Array(cols * rows);
  for (const h of hud) for (let y = Math.max(0, Math.floor(h.r.t / g)); y < Math.min(rows, Math.ceil(h.r.b / g)); y++) for (let x = Math.max(0, Math.floor(h.r.l / g)); x < Math.min(cols, Math.ceil(h.r.r / g)); x++) mask[y * cols + x] = 1;
  let n = 0; for (const v of mask) n += v;
  return n / mask.length;
}

const GROUPS = {
  mode: '.bk-mode-layer :is(.md-ffa, .md-teams, .md-royale, .md-bomb, .md-coins, .md-spot, .md-turf, .md-haul)',
  board: '.bk-hud .bk-board', timer: '.bk-hud .bk-timer', hp: '.bk-hud .bk-hp', item: '.bk-hud .bk-item',
  feed: '.bk-hud .bk-feed', toasts: '.bk-hud .bk-toasts', tags: '.bk-hud .bk-tags', countdown: '#ui .bk-countdown',
};
const DEATH = { death: '.bk-hud .bk-death', respawn: '.bk-hud .bk-respawn' };
// names / numbers that must read at a glance
const KEY = /\b(num|t|nm|v|n)\b/;

async function startMatch(page) {
  await page.waitForFunction(() => !!window.__game && !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 240000 });
  await page.evaluate(() => { window.__game.start('solo', { mode: 'ffa', bots: 5, duration: 720 }); });
  await page.waitForFunction(() => window.__game?.match && window.__game.match.karts.length > 0, null, { timeout: 120000 });
  await page.waitForFunction(() => !document.querySelector('.mintro'), null, { timeout: 300000 });
  await sleep(800);
  await page.evaluate(() => {
    const m = window.__game.match;
    for (let i = 0; i < 1200 && m.phase === 'countdown'; i++) { m.paused = false; if (i % 30 === 0) m.flyover?.skip?.(); m.update(1 / 30); }
  });
  await page.evaluate(() => window.__game.setControls({ steer: 0.2, throttle: 1, drift: false, fire: false }));
  await sleep(1500);
  await page.evaluate(() => window.__game.setControls(null));
  await page.evaluate(() => window.__game.give?.('rocket'));
  await sleep(500);
}

/** kill feed lines + a callout (they live ~5 s, so right before the screenshot) */
async function inject(page) {
  await page.evaluate(() => {
    const m = window.__game.match;
    if (m.player.item !== 'rocket') window.__game.give?.('rocket');
    const others = m.karts.filter((k) => k !== m.player);
    m.hud.killFeed(others[0].name, others[1].name, 'rocket', m.player.name, { streak: 1 });
    m.hud.killFeed(m.player.name, others[2].name, 'rocket', m.player.name, { streak: 2 });
    m.hud.killFeed(others[3].name, others[4].name, 'wall', m.player.name);
    m.hud.toast('FINAL MINUTE', { tone: 'warn', size: 'big' });
  });
  await sleep(400);
}

function judge(id, f, touch, baseline) {
  for (const [g, items] of Object.entries(f)) {
    if (!items.length) continue;
    const min = items.reduce((a, b) => (b.px < a.px ? b : a));
    if (touch) {
      check(id, `${g}: min text >= ${MIN_PX}px`, min.px >= MIN_PX, `min ${min.px}px (${min.k})`);
      // tags are names too, but scale with distance by design: they only get the 9px floor
      const keys = g === 'tags' ? [] : items.filter((x) => KEY.test(x.cls) && /\d|[A-Z]{3,}/.test(x.k.split(':')[1] ?? ''));
      if (keys.length) {
        const km = keys.reduce((a, b) => (b.px < a.px ? b : a));
        check(id, `${g}: names / numbers >= ${MIN_KEY_PX}px`, km.px >= MIN_KEY_PX, `min ${km.px}px (${km.k})`);
      }
    } else if (baseline) {
      const want = baseline[g];
      if (!want) continue;
      const diff = [];
      // several elements share a class (b, .lbl, ...): every size seen now must be one the baseline had for that class
      const byK = new Map();
      for (const x of want) (byK.get(x.cls) ?? byK.set(x.cls, []).get(x.cls)).push(x.raw ?? x.px);
      // raw = font-size x zoom (the baseline predates the transform-scale factor)
      for (const x of items) if (byK.has(x.cls) && !byK.get(x.cls).some((p) => Math.abs(p - (x.raw ?? x.px)) <= 0.05)) diff.push(`${x.k} [${byK.get(x.cls)}]->${x.raw}`);
      check(id, `${g}: desktop font sizes unchanged`, diff.length === 0, diff.slice(0, 6).join('; '));
    }
  }
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const desktopRec = {};
const baseline = !RECORD && fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null;
for (const id of pick) {
  const d = DEVICES[id]; if (!d) continue;
  const ctx = await browser.newContext({
    viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr,
    ...(d.touch ? { isMobile: true, hasTouch: true, userAgent: IOS } : {}),
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
  try {
    await page.goto(BASE, { waitUntil: 'commit', timeout: 180000 });
    await startMatch(page);
    if (d.touch) await page.waitForSelector('.bk-touch', { timeout: 20000 });
    // 1. live HUD
    await inject(page);
    // measure first (feed lines live ~5 s; a screenshot on a loaded machine can take that long)
    const f = await page.evaluate(fonts, GROUPS);
    await page.screenshot({ path: `${SHOTS}/fix-hud-${id}-live.png` });
    console.log(`  ${id} live: ` + Object.entries(f).map(([g, v]) => `${g}=${v.length ? Math.min(...v.map((x) => x.px)) : '-'}`).join(' '));
    judge(id, f, d.touch, baseline);
    Object.assign(desktopRec, d.touch ? {} : f);
    if (d.touch) {
      await inject(page);
      const L = await page.evaluate(layout);
      const issues = [];
      for (const c of L.ctl) for (const h of L.hud) if (ov(c.r, h.r) > 4) issues.push(`${h.id}/${c.id}`);
      for (let i = 0; i < L.hud.length; i++) for (let j = i + 1; j < L.hud.length; j++) {
        const a = L.hud[i], b = L.hud[j];
        if (a.id === b.id) continue;
        if (ov(a.r, b.r) > 4) issues.push(`${a.id}/${b.id}`);
      }
      // the pause corner (top-right ~90x70) stays free
      const corner = { l: L.W - 90, t: 0, r: L.W, b: 70 };
      for (const h of L.hud) if (ov(h.r, corner) > 4) issues.push(`${h.id}/pause-corner`);
      check(id, 'HUD panels clear of touch controls, pause corner and each other', issues.length === 0, issues.join('; '));
      const cov = coverage(L);
      check(id, 'HUD covers <= 22% of the screen', cov <= 0.22, `${(cov * 100).toFixed(1)}%`);
    }
    // 2. death card (kill cam) then the respawn panel after skipping
    await page.evaluate(() => {
      const m = window.__game.match, P = m.player;
      P.invulnTime = 0; P.shieldTime = 0;
      m.weapons.damage(m.karts.find((k) => k !== P), P, 999, 'rocket');
    });
    await page.waitForFunction(() => document.querySelector('.bk-death.on'), null, { timeout: 10000 }).catch(() => {});
    await sleep(2200);
    await page.screenshot({ path: `${SHOTS}/fix-hud-${id}-death.png` });
    const fd = await page.evaluate(fonts, DEATH);
    console.log(`  ${id} death: ` + Object.entries(fd).map(([g, v]) => `${g}=${v.length ? Math.min(...v.map((x) => x.px)) : '-'}`).join(' '));
    check(id, 'death card shown', fd.death.length > 0, fd.death.map((x) => x.k).slice(0, 8).join(' '));
    judge(id, fd, d.touch, baseline);
    Object.assign(desktopRec, d.touch ? {} : fd);
    await page.evaluate(() => window.__game.match.hud.death?.skip?.());
    await sleep(700);
    await page.screenshot({ path: `${SHOTS}/fix-hud-${id}-respawn.png` });
    const fs2 = await page.evaluate(fonts, DEATH);
    const post = { deathSkipped: fs2.death, respawnSkipped: fs2.respawn };
    console.log(`  ${id} skipped: ` + Object.entries(post).map(([g, v]) => `${g}=${v.length ? Math.min(...v.map((x) => x.px)) : '-'}`).join(' '));
    judge(id, post, d.touch, baseline);
    Object.assign(desktopRec, d.touch ? {} : post);
    check(id, 'no page errors', errs.length === 0, errs.join(' | '));
  } catch (e) {
    check(id, 'run', false, String(e).slice(0, 300));
  }
  await ctx.close();
}
await browser.close();
if (RECORD && Object.keys(desktopRec).length) { fs.writeFileSync(BASELINE, JSON.stringify(desktopRec, null, 1)); console.log('baseline ->', BASELINE); }
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
