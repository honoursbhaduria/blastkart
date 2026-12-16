// Blastkart QA harness core: browser launch, error collection, check log, screenshots.
import { chromium } from '/home/honours/smash/node_modules/playwright/index.mjs';
import fs from 'node:fs';

export const BASE = process.env.QA_URL || 'http://127.0.0.1:5190/';
export const SHOTS = process.env.QA_SHOTS || '/home/honours/smash-screenshots';
export const CHROME = '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
fs.mkdirSync(SHOTS, { recursive: true });

export const results = [];
let section = 'misc';
export function setSection(s) { section = s; }

/** record a check: ok true/false, evidence string */
export function check(name, ok, evidence = '') {
  const status = ok === 'skip' ? 'SKIP' : ok ? 'PASS' : 'FAIL';
  results.push({ section, name, status, evidence: String(evidence).slice(0, 400) });
  console.log(`[${status}] ${section} :: ${name}${evidence ? '  — ' + String(evidence).slice(0, 300) : ''}`);
  return !!ok;
}

export async function launch() {
  return chromium.launch({
    executablePath: CHROME,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc', '--autoplay-policy=no-user-gesture-required'],
  });
}

/** new page with error collectors attached. opts: {w,h,query,init} */
export async function openPage(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: opts.w || 1366, height: opts.h || 768 }, reducedMotion: opts.reducedMotion || 'no-preference' });
  if (opts.init) await ctx.addInitScript(opts.init.fn, opts.init.arg);
  // ?coins= is DEV-only; against a production build seed the wallet directly (profile JSON merges with defaults)
  const cm = /coins=(\d+)/.exec(opts.query || ''), km = /cores=(\d+)/.exec(opts.query || '');
  if (cm) await ctx.addInitScript(([c, k]) => { if (!localStorage.getItem('bka.profile.v1')) localStorage.setItem('bka.profile.v1', JSON.stringify({ coins: c, cores: k })); }, [Number(cm[1]), Number(km?.[1] || 0)]);
  const page = await ctx.newPage();
  page.setDefaultNavigationTimeout(150000);
  const errs = { page: [], console: [], failed: [], warn: [] };
  page.on('pageerror', (e) => errs.page.push(String(e.stack || e).slice(0, 500)));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.console.push(m.text().slice(0, 300));
    else if (m.type() === 'warning') errs.warn.push(m.text().slice(0, 200));
  });
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (/\/ws(\?|$)/.test(u) && opts.allowWsFail) return;
    if (r.failure()?.errorText === 'net::ERR_ABORTED') return; // navigation / reload cancels in-flight requests
    errs.failed.push(`${r.failure()?.errorText} ${u}`.slice(0, 300));
  });
  page.on('response', (r) => { if (r.status() >= 400) errs.failed.push(`HTTP ${r.status()} ${r.url()}`.slice(0, 300)); });
  await page.addInitScript(() => {
    window.__longTasks = [];
    window.__texWarn = [];
    const w = console.warn.bind(console);
    console.warn = (...a) => { if (String(a[0]).includes('no image data')) { if (window.__texWarn.length < 5) window.__texWarn.push(new Error().stack.split('\n').slice(2, 9).join(' <- ')); } w(...a); };
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });
  page.errs = errs;
  page.ctx = ctx;
  if (opts.goto !== false) await page.goto(BASE + (opts.query || ''), { waitUntil: 'commit', timeout: 150000 });
  return page;
}

export async function shot(page, name) {
  const f = `${SHOTS}/qa-${section}-${name}.png`;
  await page.screenshot({ path: f }).catch((e) => console.log('shot failed', e.message));
  return f;
}

/** wait until boot shutter gone & landing up */
export async function waitLanding(page, timeout = 180000) {
  await page.waitForFunction(() => !!window.__game && !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout });
}

export function errSummary(page, { ignore = [] } = {}) {
  const f = (a) => a.filter((x) => !ignore.some((r) => r.test(x)));
  return { page: f(page.errs.page), console: f(page.errs.console), failed: f(page.errs.failed) };
}

export function checkErrors(page, label, opts) {
  const s = errSummary(page, opts);
  const n = s.page.length + s.console.length + s.failed.length;
  check(`${label}: no page/console errors or failed requests`, n === 0, n ? JSON.stringify(s).slice(0, 380) : '');
  page.errs.page.length = page.errs.console.length = page.errs.failed.length = 0;
  return n === 0;
}

export async function longTasks(page) {
  return page.evaluate(() => { const a = window.__longTasks || []; window.__longTasks = []; return a; });
}

/** page has no scroll in either direction */
export async function noScroll(page) {
  return page.evaluate(() => {
    const d = document.scrollingElement;
    return { h: d.scrollWidth - innerWidth, v: d.scrollHeight - innerHeight, sx: scrollX, sy: scrollY };
  });
}

/** overlap audit of visible interactive elements */
export async function overlaps(page, root = 'body') {
  return page.evaluate((root) => {
    const vis = (e) => {
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      for (let p = e; p && p !== document.body; p = p.parentElement) {
        const c = getComputedStyle(p);
        if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity < 0.05) return false;
      }
      return true;
    };
    const name = (e) => (e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + (e.dataset.a ? `[a=${e.dataset.a}]` : '') + ' "' + (e.textContent || '').trim().slice(0, 16) + '"');
    const els = [...document.querySelector(root).querySelectorAll('button,a,input,select,[role=button]')].filter(vis);
    const out = [];
    const off = [];
    for (const e of els) {
      const r = e.getBoundingClientRect();
      // ignore elements inside scroll containers when off-screen
      if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1) {
        let clipped = false;
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
          const c = getComputedStyle(p);
          if (/(auto|scroll|hidden|clip)/.test(c.overflowX + c.overflowY)) { clipped = true; break; }
        }
        if (!clipped) off.push(name(e) + ` [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}]`);
      }
    }
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const a = els[i], b = els[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 3 && h > 3) {
        // only count if one actually covers the other at the overlap centre
        const cx = (Math.max(ra.left, rb.left) + Math.min(ra.right, rb.right)) / 2, cy = (Math.max(ra.top, rb.top) + Math.min(ra.bottom, rb.bottom)) / 2;
        const top = document.elementFromPoint(cx, cy);
        out.push(`${name(a)} <> ${name(b)} (${Math.round(w)}x${Math.round(h)}) top=${top ? name(top) : '-'}`);
      }
    }
    return { overlap: out, offscreen: off };
  }, root);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function writeResults(name) {
  const f = `/tmp/claude-1000/s/336681683578/scratchpad/qa/results-${name}.json`;
  fs.writeFileSync(f, JSON.stringify(results, null, 1));
  const c = results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
  console.log(`\n== ${name}: ${JSON.stringify(c)} -> ${f}`);
}

/** mark every currently visible element; returns count */
export async function markVisible(page) {
  return page.evaluate(() => {
    let n = 0;
    const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const c = getComputedStyle(e); return c.visibility !== 'hidden'; };
    for (const e of document.querySelectorAll('body *')) { if (vis(e)) { e.__qaSeen = 1; n++; } else e.__qaSeen = 0; }
    return n;
  });
}
/** top-most newly-visible elements since markVisible (the "layer" that opened) */
export async function newLayers(page) {
  return page.evaluate(() => {
    // opacity ignored: under SwiftShader, CSS keyframe entries can sit at frame 0 (opacity 0) for a long time
    const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let p = e; p && p !== document.body; p = p.parentElement) { const c = getComputedStyle(p); if (c.display === 'none' || c.visibility === 'hidden') return false; } return true; };
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (e.__qaSeen || !vis(e) || e instanceof SVGElement) continue;
      const p = e.parentElement;
      if (p && p !== document.body && !p.__qaSeen && vis(p)) continue; // parent also new: report the parent only
      const r = e.getBoundingClientRect();
      if (r.width * r.height < 400) continue;
      out.push(`${e.tagName.toLowerCase()}.${(typeof e.className === 'string' ? e.className : '').trim().split(/\s+/).slice(0, 3).join('.')} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out.slice(0, 8);
  });
}
