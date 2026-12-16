// Measures the procedural karts and (re)generates the test placeholder models via dev/models-lab.html.
//   node dev/model-import/lab.mjs [baseUrl]      (needs a running Vite dev server; default http://127.0.0.1:5173)
// Writes dev/model-import/game-dims.json and incoming-models/{karts,helmets,drivers}/_test-* folders.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import os from 'node:os';
const require_os = () => os;

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const LOCAL_CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`;
const base = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({
  executablePath: process.env.PW_CHROME || (fs.existsSync(LOCAL_CHROME) ? LOCAL_CHROME : undefined),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(`${base}/dev/models-lab.html`);
await page.waitForFunction(() => window.lab, null, { timeout: 120000 });
const dims = await page.evaluate(() => window.lab.measure());
fs.writeFileSync(path.join(ROOT, 'dev/model-import/game-dims.json'), JSON.stringify(dims, null, 1));
console.log('game-dims.json written:', dims.bodies.map((b) => b.id).join(', '));

const LIC = 'TEST PLACEHOLDER generated from Blastkart Arena\'s own procedural models (dev/models-lab.ts). Original work, no third-party licence.\n';
const put = (rel, data) => {
  const f = path.join(ROOT, 'incoming-models', rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};
// 1) GLB kart, foreign conventions (+X forward, cm) -> exercises auto orientation / scale / wheel detection
put('karts/_test-glb-kart/kart.glb', Buffer.from(await page.evaluate(() => window.lab.kartGlb()), 'base64'));
put('karts/_test-glb-kart/LICENSE.txt', LIC);
put('karts/_test-glb-kart/model.json', JSON.stringify({ name: 'Test Glider', blurb: 'Pipeline test: GLB, +X forward, centimetres.' }, null, 1));
// 2) OBJ + MTL kart delivered as a .zip, with a model.json override
const { obj, mtl } = await page.evaluate(() => window.lab.kartObj());
const tmp = fs.mkdtempSync(path.join(require_os().tmpdir(), 'bk-objzip-'));
fs.writeFileSync(path.join(tmp, 'kart.obj'), obj);
fs.writeFileSync(path.join(tmp, 'kart.mtl'), mtl);
fs.mkdirSync(path.join(ROOT, 'incoming-models/karts/_test-obj-kart'), { recursive: true });
const zip = path.join(ROOT, 'incoming-models/karts/_test-obj-kart/kart-obj.zip');
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-q', '-j', zip, path.join(tmp, 'kart.obj'), path.join(tmp, 'kart.mtl')]);
put('karts/_test-obj-kart/LICENSE.txt', LIC);
put('karts/_test-obj-kart/model.json', JSON.stringify({ name: 'Test Hauler', baseBody: 'brute', paintable: ['paint', 'livery'], rarity: 'epic', price: 2200 }, null, 1));
// 3) helmet
put('helmets/_test-helmet/helmet.glb', Buffer.from(await page.evaluate(() => window.lab.helmetGlb()), 'base64'));
put('helmets/_test-helmet/LICENSE.txt', LIC);
put('helmets/_test-helmet/model.json', JSON.stringify({ name: 'Test Aero Lid' }, null, 1));
// 4) rigged driver
put('drivers/_test-driver/driver.glb', Buffer.from(await page.evaluate(() => window.lab.driverGlb()), 'base64'));
put('drivers/_test-driver/LICENSE.txt', LIC);
put('drivers/_test-driver/model.json', JSON.stringify({ name: 'Test Pilot', paintable: ['Suit'] }, null, 1));
await browser.close();
console.log('placeholders written to incoming-models/*/_test-*');
