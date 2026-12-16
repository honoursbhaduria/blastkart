// Thumbnail load timing: time from opening a panel until every visible item card shows its final image.
// Each scenario runs in a fresh browser context (cold cache: empty HTTP cache + sessionStorage).
//   node dev/thumbs/measure.mjs [shop garage inventory shop:live ...] [--live]   (:live / --live = ignore pre-rendered thumbs)   (needs the dev server; THUMBS_URL, default http://127.0.0.1:5198/)
// Optional: THUMBS_TIMEOUT (s per scenario, default 120), THUMBS_CHROME (browser binary).
import { chromium } from 'playwright';

const BASE = process.env.THUMBS_URL || 'http://127.0.0.1:5198/';
const LIMIT = Number(process.env.THUMBS_TIMEOUT || 120) * 1000;
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const which = names.length ? names : ['shop', 'garage', 'inventory'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** placeholders still waiting for a render, and images still decoding, inside `root` (visible ones only) */
const pendingIn = (root) =>
  `(() => {
    const host = document.querySelector(${JSON.stringify(root)});
    if (!host) return { wait: -1, imgs: 0 };
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
    const wait = [...host.querySelectorAll('.cx-3d, .iv-load, .gx-body .ph, [data-vp]')].filter(vis).length;
    const imgs = [...host.querySelectorAll('img')].filter(vis);
    const loading = imgs.filter((i) => !i.complete || !i.naturalWidth).length;
    return { wait: wait + loading, imgs: imgs.length };
  })()`;

const SCENARIOS = {
  shop: {
    label: 'Shop > Helmets',
    root: '.cx-shop',
    async open(page) {
      await page.click('.ld [data-tab="shop"]');
      await page.waitForSelector('.sh-tabs [data-t="helmets"]', { timeout: 60000 });
      await page.click('.sh-tabs [data-t="helmets"]');
    },
  },
  garage: {
    label: 'Garage > Driver',
    root: '.bk-gx',
    async open(page) {
      await page.click('.ld [data-a="garage"]');
      await page.waitForSelector('.gx-tabs [data-t="driver"]', { timeout: 60000 });
      await page.click('.gx-tabs [data-t="driver"]');
    },
  },
  inventory: {
    label: 'Inventory > All',
    root: '[data-panel="inventory"]',
    async open(page) {
      await page.click('.ld [data-tab="inventory"]');
      await page.waitForSelector('[data-panel="inventory"] .iv-rail button', { timeout: 60000 });
      const all = page.locator('[data-panel="inventory"] .iv-rail button').first();
      await all.click();
    },
  },
};

const browser = await chromium.launch({
  executablePath: process.env.THUMBS_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const out = [];
try {
  for (const arg of which) {
    const [name, mode] = arg.split(':');
    const live = mode === 'live' || process.argv.includes('--live');
    const sc = SCENARIOS[name];
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    try {
      const page = await ctx.newPage();
      page.setDefaultTimeout(120000); // live-render baseline: the main thread is busy for seconds at a time
      page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 200)));
      page.on('console', (m) => /thumb|webgl|context/i.test(m.text()) && console.log(`  console.${m.type()}:`, m.text().slice(0, 200)));
      await page.goto(BASE + '?coins=50000&cores=100' + (live ? '&thumbs=live' : ''), { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!window.__game && !document.getElementById('bk-boot') && !!document.querySelector('[data-a="play"]'), null, {
        timeout: 90000,
      });
      await sleep(1500);
      const t0 = Date.now();
      await sc.open(page);
      // panel built + tab clicked (on software GL the menu itself takes a while to open; that part is not thumbnails)
      const openMs = Date.now() - t0;
      let st = { wait: -1, imgs: 0 };
      let first = 0;
      let ms = -1;
      const root = sc.root.split(', ');
      const sel = await page.evaluate((r) => r.find((s) => document.querySelector(s)) || 'body', root);
      while (Date.now() - t0 < LIMIT) {
        st = await page.evaluate(pendingIn(sel));
        if (!first && st.imgs > 0) first = Date.now() - t0;
        if (st.wait === 0 && st.imgs > 0) {
          ms = Date.now() - t0;
          break;
        }
        await sleep(100);
      }
      const stats = await page.evaluate(() => window.__bkThumbStats ?? null);
      const row = {
        scenario: sc.label + (live ? ' (live render)' : ' (pre-rendered)'),
        panelOpenMs: openMs,
        firstImgMs: first,
        allVisibleMs: ms,
        thumbsAfterOpenMs: ms < 0 ? -1 : ms - openMs,
        images: st.imgs,
        stillPending: ms < 0 ? st.wait : 0,
        liveRenders: stats?.renders ?? null,
        staticHits: stats?.staticHits ?? null,
        renderMsAvg: stats?.renders ? Math.round(stats.totalMs / stats.renders) : null,
        ...(stats?.failed ? { renderFailed: stats.failed } : {}),
      };
      console.log(JSON.stringify(row));
      out.push(row);
    } catch (e) {
      console.log(`${arg}: FAILED ${String(e?.message ?? e).split('\n')[0]}`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.table(out);
