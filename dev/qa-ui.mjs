// QA: automated DOM audit across screens and resolutions.
// usage: node dev/qa-ui.mjs [WxH ...]   (server on 127.0.0.1:5177)
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.QA_URL || 'http://127.0.0.1:5177/';
const OUT = '/home/honours/smash';
const SIZES = (process.argv.slice(2).length ? process.argv.slice(2) : ['1920x1080', '1366x768', '1280x720', '1024x640']).map((s) => s.split('x').map(Number));
const SCREENS = (process.env.QA_SCREENS || 'landing,garage,settings,hud,dead,pause,results').split(',');
const SHOT = process.env.QA_SHOT !== '0';

const audit = () => {
  const vw = innerWidth, vh = innerHeight;
  const out = { overflow: [], offscreen: [], overlap: [], zeroText: [], fonts: {}, badFonts: [], tiny: [] };
  const vis = (e) => {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    let p = e;
    while (p && p !== document.body) {
      const c = getComputedStyle(p);
      if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0) return false;
      p = p.parentElement;
    }
    return true;
  };
  const path = (e) => {
    const parts = [];
    let p = e;
    for (let i = 0; p && p !== document.body && i < 4; i++, p = p.parentElement) {
      let s = p.tagName.toLowerCase();
      if (p.className && typeof p.className === 'string') s += '.' + p.className.trim().split(/\s+/).slice(0, 2).join('.');
      for (const a of ['data-a', 'data-t', 'data-m', 'data-f', 'title']) if (p.getAttribute(a)) { s += `[${a}=${p.getAttribute(a)}]`; break; }
      parts.unshift(s);
    }
    return parts.join(' > ');
  };
  const ownText = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
  const clippedByScroll = (e) => {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(c.overflowX + c.overflowY) && p.scrollHeight > p.clientHeight + 2) return true;
    }
    return false;
  };
  const all = [...document.querySelectorAll('body *')].filter((e) => !['SCRIPT', 'STYLE', 'CANVAS', 'DEFS', 'STOP', 'LINEARGRADIENT', 'RADIALGRADIENT'].includes(e.tagName.toUpperCase()) && !(e instanceof SVGElement && e.tagName !== 'svg'));
  const shown = all.filter(vis);
  for (const e of shown) {
    const r = e.getBoundingClientRect();
    const t = ownText(e);
    const cs = getComputedStyle(e);
    if (t) {
      const f = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      out.fonts[f] = (out.fonts[f] || 0) + 1;
      if (/russo|rubik/i.test(cs.fontFamily)) out.badFonts.push(`${path(e)} "${t.slice(0, 30)}" -> ${cs.fontFamily}`);
      if (r.width < 1 || r.height < 1) out.zeroText.push(`${path(e)} "${t.slice(0, 30)}"`);
      if (parseFloat(cs.fontSize) < 10) out.tiny.push(`${path(e)} "${t.slice(0, 20)}" ${cs.fontSize}`);
      if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && cs.display !== 'inline')
        out.overflow.push(`${path(e)} "${t.slice(0, 30)}" scroll=${e.scrollWidth} client=${e.clientWidth} ovf=${cs.overflowX} to=${cs.textOverflow}`);
      if (e.scrollHeight > e.clientHeight + 2 && e.clientHeight > 0 && cs.display !== 'inline' && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll')
        out.overflow.push(`${path(e)} "${t.slice(0, 30)}" V scrollH=${e.scrollHeight} clientH=${e.clientHeight}`);
    }
    if (r.width > 0 && r.height > 0 && cs.position !== 'fixed' || (cs.position === 'fixed' && r.width > 0 && r.width < vw)) {
      if ((r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1) && r.width < vw * 1.5 && !clippedByScroll(e) && (t || e.matches('button,input,a,svg,img')))
        out.offscreen.push(`${path(e)} ${t ? '"' + t.slice(0, 20) + '"' : ''} [${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}] vp=${vw}x${vh}`);
    }
  }
  const inter = shown.filter((e) => e.matches('button,a,input,select,[role=button],.bk-swatch'));
  for (let i = 0; i < inter.length; i++) for (let j = i + 1; j < inter.length; j++) {
    const a = inter[i], b = inter[j];
    if (a.contains(b) || b.contains(a)) continue;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
    const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (w > 2 && h > 2) out.overlap.push(`${path(a)}  <>  ${path(b)}  (${Math.round(w)}x${Math.round(h)})`);
  }
  out.fontFaces = [...document.fonts].filter((f) => f.status === 'error').map((f) => f.family + ' ' + f.weight);
  return out;
};

const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const report = {};
for (const [W, H] of SIZES) {
  const key = `${W}x${H}`;
  const ctx = await browser.newContext({ viewport: { width: W, height: H } });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
  page.on('requestfailed', (r) => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));
  await page.goto(BASE);
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.fonts.ready);
  const R = (report[key] = {});
  const snap = async (name) => {
    R[name] = await page.evaluate(audit);
    if (SHOT) await page.screenshot({ path: `${OUT}/qa-${name}-${key}.png`, timeout: 90000 }).catch((e) => (R[name].shotErr = e.message));
  };
  const click = (sel) => page.evaluate((s) => document.querySelector(s)?.click(), sel);
  if (SCREENS.includes('landing')) await snap('landing');
  if (SCREENS.includes('garage')) {
    await click('[data-a=garage]');
    await page.waitForTimeout(1500);
    await snap('garage');
    await click('.bk-back, [data-f=back]');
    await page.waitForTimeout(800);
  }
  if (SCREENS.includes('settings')) {
    await click('[data-a=settings]');
    await page.waitForTimeout(1500);
    await snap('settings');
    await click('.bk-back, [data-f=back]');
    await page.waitForTimeout(800);
  }
  if (SCREENS.some((s) => ['hud', 'dead', 'pause', 'results'].includes(s))) {
    await page.evaluate(() => window.__game.start('solo', { map: 'proving', bots: 7, quality: 'low', name: 'QA-Pilot' }));
    await page.waitForTimeout(4000);
    const step = (n, ctl) =>
      page.evaluate(([n, ctl]) => {
        const m = window.__game.match;
        m.override = ctl;
        for (let i = 0; i < n; i++) m.update(1 / 60);
        window.__game.look.render(1 / 60);
      }, [n, ctl]);
    await step(300, { throttle: 1, steer: 0.2, drift: false, fire: true });
    await page.waitForTimeout(500);
    if (SCREENS.includes('hud')) await snap('hud');
    if (SCREENS.includes('dead')) {
      await page.evaluate(() => {
        const m = window.__game.match;
        m.player.invulnTime = 0; m.player.shieldTime = 0;
        m.weapons.damage(m.karts[1], m.player, 999, 'rocket');
      });
      await step(30, { throttle: 0, steer: 0, drift: false, fire: false });
      await page.waitForTimeout(800);
      await snap('dead');
      await step(240, { throttle: 0, steer: 0, drift: false, fire: false });
    }
    if (SCREENS.includes('pause')) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
      await snap('pause');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
    if (SCREENS.includes('results')) {
      await page.evaluate(() => window.__game.match.end());
      await page.waitForTimeout(3500);
      await snap('results');
    }
  }
  R.logs = logs;
  await ctx.close();
  console.error('done', key);
}
await browser.close();
fs.writeFileSync('/tmp/claude-1000/s/336681683578/qa/ui-report.json', JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
