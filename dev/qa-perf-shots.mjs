// Per-map render cost (draw calls / triangles from a fixed set of cameras) + optional Proving surround shots.
// usage: node dev/qa-perf-shots.mjs [--port 5197] [--shots before|after] [mapId ...]
import { chromium } from '../node_modules/playwright/index.mjs';
const argv = process.argv.slice(2);
const opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
const PORT = opt('--port', '5197');
const SHOTS = opt('--shots', null);
const vals = new Set([PORT, SHOTS]);
let ids = argv.filter((a) => !a.startsWith('--') && !vals.has(a));
if (!ids.length) ids = ['proving', 'stadium', 'foundry', 'harbor', 'desert'];
const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(240000);
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:${PORT}/`, { timeout: 240000 });
await page.waitForFunction(() => !!window.__game, null, { timeout: 240000 });
try {
for (const id of ids) {
  await page.evaluate((id) => {
    window.requestAnimationFrame = () => 0;
    window.__prev = window.__game.match;
    window.__game.start('solo', { map: id, bots: 11, duration: 300, name: 'QA' });
  }, id);
  await page.waitForFunction(() => window.__game.match && window.__game.match !== window.__prev, null, { timeout: 240000 });
  await page.waitForTimeout(12000); // textures / hdr
  // skip the intro flyover (it widens the shadow box to the whole arena) and the countdown: measure gameplay
  await page.evaluate(() => {
    const m = window.__game.match;
    if (m.flyover && !m.flyover.done) m.flyover.skip?.();
    for (let i = 0; i < 2000 && m.phase !== 'playing'; i++) m.update(1 / 30);
    for (let i = 0; i < 30; i++) m.update(1 / 30);
  });
  const r = await page.evaluate(() => {
    const m = window.__game.match;
    const look = window.__game.look;
    const ren = look.renderer;
    ren.info.autoReset = false;
    const h = m.arena.half;
    const cams = { chase: null, oblique: [h * 0.9, h * 0.55, h * 0.9], top: [0, h * 2.35, 0.01] };
    const out = {};
    for (const [k, p] of Object.entries(cams)) {
      const cam = m.chase.camera;
      if (p) { cam.position.set(...p); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); }
      ren.info.reset();
      look.render(1 / 60);
      out[k] = { calls: ren.info.render.calls, tris: ren.info.render.triangles };
    }
    let meshes = 0, tris = 0;
    m.arena.group.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry;
      const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
      tris += n * (o.isInstancedMesh ? o.count : 1);
    });
    out.arena = { meshes, tris: Math.round(tris) };
    ren.info.autoReset = true;
    return out;
  });
  console.log(id, JSON.stringify(r));
  if (SHOTS && id === 'proving') {
    const shot = async (name, pos, target) => {
      await page.evaluate(([pos, target]) => {
        const m = window.__game.match;
        const cv = window.__game.look.renderer.domElement;
        for (const el of document.body.querySelectorAll('*')) {
          if (el === cv || el.contains(cv) || el.tagName === 'SCRIPT') continue;
          if (el.parentElement === document.body || el.parentElement?.contains(cv)) el.style.visibility = 'hidden';
        }
        const cam = m.chase.camera;
        cam.position.set(...pos);
        cam.lookAt(...target);
        cam.updateMatrixWorld();
        window.__game.look.render(1 / 60);
      }, [pos, target]);
      await page.screenshot({ path: `/home/honours/smash-screenshots/step41-proving-${SHOTS}-${name}.png`, timeout: 240000 });
    };
    const h = await page.evaluate(() => window.__game.match.arena.half);
    if (SHOTS.startsWith('v')) {
      await shot('oblique-n', [0, h * 0.55, h * 1.3], [0, 0, -h * 0.15]);
      await shot('oblique-s', [0, h * 0.55, -h * 1.3], [0, 0, h * 0.15]);
      await shot('ground-sw', [-h + 5, 2.4, h - 5], [-h - 40, 5, h - 34]);
      await shot('ground-ne', [h - 5, 2.4, -h + 5], [h + 6, 5, -h - 40]);
      await shot('arena', [18, 7, 66], [0, 0, 26]);
    } else {
      await shot('oblique', [h * 1.05, h * 0.5, h * 1.05], [0, 0, 0]);
      await shot('ground', [-h + 8, 2.2, h - 14], [-h * 0.2, 3, -h * 0.4]);
      await shot('ground2', [h - 10, 2.4, -h + 10], [h + 40, 6, -h + 30]);
    }
  }
}
} finally {
  await browser.close();
}
