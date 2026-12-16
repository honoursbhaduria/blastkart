// Bake every catalogue item thumbnail to public/thumbs/<kind>/<id>.webp + public/thumbs/manifest.json.
//
//   npm run thumbs:build                 render what changed (incremental), all in one browser session
//   npm run thumbs:build -- --force      re-render everything
//   npm run thumbs:build -- --only=helmet:   only ids containing "helmet:"
//   npm run thumbs:build -- --budget=240 stop after ~240 s (manifest is saved; run again to continue)
//   npm run thumbs:build -- --url=http://127.0.0.1:5198/   use an already running dev server instead of starting one
//
// Env: THUMBS_PORT (dev server port, default 5198), THUMBS_CHROME (browser binary; default Playwright's Chromium).
// The page (dev/thumbs/page.ts) renders through src/ui/thumbs3d.ts / src/game/victory.ts, so baked thumbs look exactly
// like the live ones. Incremental: an item is re-rendered only when its hash changes = item definition + reference look
// + frame + the render source files it depends on + RENDER_VERSION (bump it to force a full re-bake).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

const RENDER_VERSION = 1;
/** output size (the live renderer draws 640x440; cards show ~200-300 css px) */
const OUT = { kart: [384, 264], poster: [384, 240] };
const QUALITY = 80;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEST = path.join(ROOT, 'public', 'thumbs');
const MANIFEST = path.join(DEST, 'manifest.json');

const arg = (k) => process.argv.slice(2).find((a) => a === `--${k}` || a.startsWith(`--${k}=`));
const val = (k, d) => (arg(k)?.includes('=') ? arg(k).split('=').slice(1).join('=') : d);
const FORCE = !!arg('force');
const ONLY = val('only', '');
const BUDGET = Number(val('budget', '0')) * 1000; // 0 = no limit
const t0 = Date.now();

// ------------------------------------------------------------------ source hashes (what a render depends on)
const DRIVER_SRC = [
  'src/game/kartModel.ts', 'src/game/driverModel.ts', 'src/game/helmets.ts', 'src/game/helmetPaint.ts', 'src/game/livery.ts',
  'src/game/meshKit.ts', 'src/game/modelLoader.ts', 'src/game/importedDriver.ts', 'src/game/importedModels.ts',
];
const KART_SRC = [...DRIVER_SRC, 'src/game/kart.ts', 'src/game/decals.ts', 'src/game/bodies/index.ts', 'src/game/bodies/kit.ts', 'src/game/bodies/catalog.ts'];
const VICTORY_SRC = [...KART_SRC, 'src/game/victory.ts'];
const fileHash = (rel) => {
  const f = path.join(ROOT, rel);
  return fs.existsSync(f) ? createHash('sha1').update(fs.readFileSync(f)).digest('hex') : '-';
};
const groupHash = (list) => createHash('sha1').update(list.map((f) => f + ':' + fileHash(f)).join('\n')).digest('hex');
const GROUP = { driver: groupHash(DRIVER_SRC), kart: groupHash(KART_SRC), victory: groupHash(VICTORY_SRC) };
const hashOf = (j) =>
  createHash('sha1')
    .update(JSON.stringify([RENDER_VERSION, OUT, QUALITY, j.id, j.frame, j.look, j.def, GROUP[j.deps], j.bodyFile ? fileHash(`src/game/bodies/${j.bodyFile}.ts`) : '']))
    .digest('hex')
    .slice(0, 12);

// ------------------------------------------------------------------ dev server + browser
let server = null;
let base = val('url', '');
if (!base) {
  const { createServer } = await import('vite');
  const port = Number(process.env.THUMBS_PORT || 5198);
  server = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'warn',
    server: { port, strictPort: true, host: '127.0.0.1', hmr: false, watch: { usePolling: true, interval: 3000 } },
  });
  await server.listen();
  base = `http://127.0.0.1:${port}/`;
}
base = base.replace(/\/?$/, '/');

const browser = await chromium.launch({
  executablePath: process.env.THUMBS_CHROME || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
let page;
async function openPage() {
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 300)));
  await page.goto(base + 'dev/thumbs/build.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => !!window.__thumbs, null, { timeout: 120000 });
}

const old = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
const manifest = { ...old };
const save = () => {
  const sorted = Object.fromEntries(Object.keys(manifest).sort().map((k) => [k, manifest[k]]));
  fs.writeFileSync(MANIFEST, JSON.stringify(sorted, null, 0).replace(/},"/g, '},\n"') + '\n');
};

let done = 0;
let failed = 0;
let left = 0;
try {
  await openPage();
  const jobs = await page.evaluate(() => window.__thumbs.jobs());
  fs.mkdirSync(DEST, { recursive: true });
  // drop entries (and files) of items that no longer exist
  const ids = new Set(jobs.map((j) => j.id));
  for (const [id, e] of Object.entries(manifest)) {
    if (ids.has(id)) continue;
    delete manifest[id];
    if (!jobs.some((j) => `${j.kind}/${j.name}.webp` === e.file)) fs.rmSync(path.join(DEST, e.file), { force: true });
  }
  const todo = jobs
    .filter((j) => !ONLY || j.id.includes(ONLY))
    .map((j) => ({ ...j, hash: hashOf(j), file: `${j.kind}/${j.name}.webp` }))
    .filter((j) => FORCE || manifest[j.id]?.hash !== j.hash || !fs.existsSync(path.join(DEST, j.file)));
  console.log(`thumbs: ${jobs.length} items, ${todo.length} to render${BUDGET ? ` (budget ${BUDGET / 1000} s)` : ''}`);
  let streak = 0;
  for (let i = 0; i < todo.length; i++) {
    const j = todo[i];
    if (BUDGET && Date.now() - t0 > BUDGET) {
      left = todo.length - i;
      break;
    }
    const s0 = Date.now();
    try {
      const once = () =>
        Promise.race([
          page.evaluate((id) => window.__thumbs.render(id), j.id),
          new Promise((_, rej) => setTimeout(() => rej(new Error('render timed out')), 90000)),
        ]);
      let url;
      try {
        url = await once();
      } catch (e) {
        // a dev server reload (someone saved a file) tears down the page mid-render: wait for it and retry once
        if (!/context was destroyed|navigation|__thumbs/i.test(String(e?.message ?? e))) throw e;
        await page.waitForFunction(() => !!window.__thumbs, null, { timeout: 120000 });
        url = await once();
      }
      const png = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      const [w, h] = j.frame === 'poster' ? OUT.poster : OUT.kart;
      fs.mkdirSync(path.join(DEST, j.kind), { recursive: true });
      await sharp(png)
        .resize(w, h, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'lanczos3' })
        .webp({ quality: QUALITY, alphaQuality: 90, effort: 5, smartSubsample: true })
        .toFile(path.join(DEST, j.file));
      manifest[j.id] = { file: j.file, hash: j.hash };
      done++;
      streak = 0;
      console.log(`  ${String(i + 1).padStart(3)}/${todo.length} ${j.id}  ${Date.now() - s0} ms`);
      if (done % 10 === 0) save();
    } catch (e) {
      failed++;
      console.log(`  FAIL ${j.id}: ${String(e?.message ?? e).slice(0, 200)}`);
      if (++streak >= 3) {
        // a lost WebGL context or a wedged page: start a fresh one
        await page.close().catch(() => {});
        await openPage();
        await page.evaluate(() => window.__thumbs.jobs());
        streak = 0;
      }
    }
  }
} finally {
  save();
  await browser.close().catch(() => {});
  await server?.close();
}

const bytes = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, d) => n + (d.isDirectory() ? bytes(path.join(dir, d.name)) : fs.statSync(path.join(dir, d.name)).size), 0);
console.log(
  `thumbs: rendered ${done}, failed ${failed}${left ? `, ${left} left (budget reached: run again to continue)` : ''}; ` +
    `${Object.keys(manifest).length} in manifest, public/thumbs ${(bytes(DEST) / 1048576).toFixed(2)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s`,
);
if (failed) process.exitCode = 1;
