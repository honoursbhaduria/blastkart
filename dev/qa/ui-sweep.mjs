// UI sweep in the "reconnaissance-then-action" style of the webapp-testing skill (anthropics/skills): load, wait for
// the page to settle, screenshot + discover the real controls, then click each one from a fresh page and record
// what breaks: console / page errors, failed requests, controls that do nothing, text that overflows or is clipped.
// usage: node dev/qa/ui-sweep.mjs <baseUrl> <outDir> [phone]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:5198/';
const OUT = process.argv[3] || '/tmp/ui-sweep';
const PHONE = process.argv[4] === 'phone';
mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--use-gl=angle', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] });
const ctx = await b.newContext(PHONE ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 720 } });
const findings = [];
const note = (where, kind, detail) => { findings.push({ where, kind, detail }); console.log(`[${kind}] ${where}: ${detail}`); };
const SKIP = /sign ?out|log ?out|delete|buy|purchase|unlock|reset|install|fullscreen|share|invite|google|discord/i;

const open = async (dismiss = true) => {
  const p = await ctx.newPage();
  p._errs = [];
  p.on('pageerror', (e) => p._errs.push('pageerror: ' + String(e).slice(0, 160)));
  p.on('console', (m) => { if (m.type() === 'error' && !/insights\/script\.js|ERR_ABORTED|favicon|Failed to load resource/.test(m.text())) p._errs.push('console: ' + m.text().slice(0, 160)); });
  p.on('response', (r) => { if (r.status() >= 400 && !/_vercel\/insights/.test(r.url())) p._errs.push(`HTTP ${r.status()} ${r.url().slice(0, 110)}`); });
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
  await p.waitForFunction(() => !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, { timeout: 180000 });
  await p.waitForTimeout(700);
  if (dismiss) {
    // a first visit opens the welcome / sign-in popup over the landing: close it to reach the screen itself
    for (const sel of ['text=Not now', '.si-pop [aria-label="Close"]', '.pp-x', 'text=Dismiss']) {
      const e = p.locator(sel).first();
      if (await e.isVisible().catch(() => false)) { await e.click().catch(() => {}); await p.waitForTimeout(500); }
    }
  }
  return p;
};
// reconnaissance: the controls that are really on screen, and layout defects around them
const recon = (p) => p.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.05 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const top = (e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === e || e.contains(t) || t.contains(e)); };
  const label = (e) => (e.getAttribute('aria-label') || e.textContent || e.getAttribute('title') || e.dataset.a || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const ctl = [...document.querySelectorAll('button, [role="button"], a[href], [data-a], [data-tab], [data-t]')].filter((e) => vis(e) && !e.disabled);
  const controls = [], covered = [], clipped = [], overflow = [];
  const seen = new Set();
  for (const e of ctl) {
    const r = e.getBoundingClientRect();
    const key = `${label(e)}|${Math.round(r.left)}|${Math.round(r.top)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!top(e)) { covered.push(label(e) || e.className.slice(0, 30)); continue; }
    if (r.left < -2 || r.top < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 2) clipped.push(`${label(e)} (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)})`);
    controls.push({ label: label(e), x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }
  // text that does not fit its own box
  for (const e of document.querySelectorAll('button, [data-a], .bk-btn, h1, h2, h3, b, span, label, .lbl')) {
    if (!vis(e) || e.children.length > 2) continue;
    const cs = getComputedStyle(e);
    if (cs.overflow === 'visible' && cs.textOverflow !== 'ellipsis') continue;
    if (e.scrollWidth > e.clientWidth + 2 && (e.textContent || '').trim().length > 2 && cs.textOverflow !== 'ellipsis') overflow.push(`"${(e.textContent || '').trim().slice(0, 30)}" ${e.scrollWidth}>${e.clientWidth}px`);
  }
  return { controls, covered: covered.slice(0, 8), clipped: clipped.slice(0, 8), overflow: [...new Set(overflow)].slice(0, 8), dom: document.querySelectorAll('*').length, sig: document.body.innerText.length + ':' + document.querySelectorAll('*').length };
});
const report = (where, r) => {
  for (const c of r.clipped) note(where, 'CLIPPED', c);
  for (const o of r.overflow) note(where, 'TEXT-OVERFLOW', o);
};

// first visit: the welcome popup itself (what every new player sees first)
{
  const p = await open(false);
  await p.screenshot({ path: `${OUT}/00-first-visit.png` });
  const cut = await p.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('button, [data-a], a')) {
      const r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      // the nearest ancestor that clips: is this control fully inside it?
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (!/(hidden|auto|scroll|clip)/.test(cs.overflowY + cs.overflowX)) continue;
        const q = a.getBoundingClientRect();
        if (r.bottom > q.bottom + 3 || r.top < q.top - 3) out.push(`"${(e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 34)}" is cut by its panel (${Math.round(r.bottom - q.bottom)} px below the visible area${a.scrollHeight > a.clientHeight + 2 ? ', panel scrolls' : ', panel does not scroll'})`);
        break;
      }
    }
    return [...new Set(out)];
  });
  for (const c of cut) note('first-visit popup', 'CUT-OFF', c);
  await p.close();
}
const home = await open();
const r0 = await recon(home);
await home.screenshot({ path: `${OUT}/00-landing.png` });
report('landing', r0);
for (const e of home._errs) note('landing', 'ERROR', e);
console.log(`landing: ${r0.controls.length} controls: ${r0.controls.map((c) => c.label).join(' | ')}`);
await home.close();

let n = 0;
for (const c of r0.controls) {
  if (!c.label || SKIP.test(c.label)) continue;
  n++;
  const where = `landing > ${c.label}`;
  const p = await open();
  const before = await recon(p);
  const t = before.controls.find((x) => x.label === c.label);
  if (!t) { await p.close(); continue; }
  await (PHONE ? p.touchscreen.tap(t.x, t.y) : p.mouse.click(t.x, t.y));
  await p.waitForTimeout(1300);
  const after = await recon(p).catch(() => null);
  const file = `${OUT}/${String(n).padStart(2, '0')}-${c.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}.png`;
  await p.screenshot({ path: file }).catch(() => {});
  if (!after) note(where, 'ERROR', 'page did not respond after the click');
  else {
    if (after.sig === before.sig && after.controls.length === before.controls.length) note(where, 'NO-EFFECT', 'click changed nothing on screen');
    report(where, after);
    // second level: every tab-like control of the opened screen
    const tabs = after.controls.filter((x) => x.label && !SKIP.test(x.label) && !before.controls.some((y) => y.label === x.label)).slice(0, 14);
    for (const tb of tabs) {
      const cur = await recon(p).catch(() => null);
      const tt = cur?.controls.find((x) => x.label === tb.label);
      if (!tt) continue;
      await (PHONE ? p.touchscreen.tap(tt.x, tt.y) : p.mouse.click(tt.x, tt.y)).catch(() => {});
      await p.waitForTimeout(600);
      const r2 = await recon(p).catch(() => null);
      if (r2) report(`${where} > ${tb.label}`, r2);
      if (await p.evaluate(() => !!window.__game?.match || !!document.querySelector('.bk-hud')).catch(() => false)) break; // entered a match: stop here
    }
  }
  for (const e of p._errs) note(where, 'ERROR', e);
  await p.close();
}
writeFileSync(`${OUT}/findings.json`, JSON.stringify(findings, null, 1));
const by = {};
for (const f of findings) by[f.kind] = (by[f.kind] ?? 0) + 1;
console.log(`\nswept ${n} landing controls (${PHONE ? 'phone 844x390' : 'desktop 1280x720'}); findings: ${JSON.stringify(by)}`);
await b.close();
