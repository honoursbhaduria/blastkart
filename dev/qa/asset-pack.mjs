// Run against a production build on localhost or HTTPS. No QA key needed.
// node dev/qa/asset-pack.mjs http://localhost:8787/
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: process.env.QA_VULKAN ? ['--use-gl=angle', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] : [],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  let bundles = 0;
  page.on('response', r => {
    if (/\/assets\/garage-.*\.bin$/.test(r.url()) && r.ok()) bundles++;
  });
  await page.goto(process.argv[2] || 'http://localhost:8787/');
  await page.locator('#bk-boot').waitFor({ state: 'detached' });
  const dismiss = page.getByText('Not now', { exact: true }).first();
  if (await dismiss.isVisible()) await dismiss.click();
  await page.getByText(/Download game assets/i).first().waitFor();
  await page.locator('.ld-pack.need').click();
  await page.locator('.apk-pop [data-x="dl"]').click();
  await page.locator('.apk-state', { hasText: 'Downloaded · ready' }).waitFor({ timeout: 120000 });
  assert.equal(bundles, 1);
  const pack = await page.evaluate(async () => (await fetch('/asset-pack.json')).json());
  // Kill the worker to catch reliance on a transient postMessage from an open tab.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await ctx.setOffline(true);
  const count = await page.evaluate(async files => {
    const manifest = await (await fetch('/thumbs/manifest.json')).json();
    const versions = new Map(Object.values(manifest).map(e => ['/thumbs/' + e.file, e.hash]));
    for (const f of files) {
      const version = versions.get(f.u);
      const res = await fetch(f.u + (version ? '?v=' + version : ''), { cache: 'no-store' });
      if (res.headers.get('x-bk-hash') !== f.h) throw new Error('Wrong fingerprint for ' + f.u);
      const blob = await res.blob();
      if (blob.size !== f.n) throw new Error('Wrong size for ' + f.u);
      if (version) {
        const img = await createImageBitmap(blob);
        img.close();
        versions.delete(f.u);
      }
    }
    if (versions.size) throw new Error('Missing previews ' + [...versions.keys()].join(', '));
    return Object.keys(manifest).length;
  }, pack.files);
  console.log('Offline verified', pack.files.length, 'files, including', count, 'garage previews');
  await ctx.setOffline(false);
  const thumb = pack.files.find(f => f.u.endsWith('.webp') && f.offset !== undefined);
  const bytes = await page.evaluate(async path => {
    const cache = await caches.open('bk-pack');
    await cache.put(path, new Response('OLD', { headers: { 'x-bk-path': path, 'x-bk-hash': 'old' } }));
    return (await (await fetch(path, { cache: 'no-store' })).blob()).size;
  }, thumb.u);
  assert.equal(bytes, thumb.n);
  await page.reload();
  await page.locator('.ld-pack.need').click();
  await page.locator('.apk-pop [data-x="dl"]').click();
  await page.locator('.apk-state', { hasText: 'Downloaded · ready' }).waitFor();
  assert.equal(bundles, 1, 'repair should fetch only the changed preview');
  console.log('Stale preview bypassed and repaired without re-downloading the garage');
} finally {
  await browser.close();
}
