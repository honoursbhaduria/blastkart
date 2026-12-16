// QA 3D review: renders each map from fixed cameras with collision boxes overlaid (red wireframe) and spawns (green)
// / pickups (yellow) markers. usage: node dev/qa-3d.mjs [mapId ...]  (server on 127.0.0.1:5177)
import { chromium } from 'playwright';

const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 200)}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto('http://127.0.0.1:5177/');
await page.waitForTimeout(6000);
let ids = process.argv.slice(2);
if (!ids.length) ids = await page.evaluate(async () => (await import('/src/game/maps/index.ts')).MAPS.map((m) => m.id));
for (const id of ids) {
  await page.evaluate((id) => window.__game.start('solo', { map: id, bots: 7, quality: 'medium', name: 'QA-Pilot' }), id);
  await page.waitForTimeout(9000); // textures + hdr
  await page.evaluate(async () => {
    const THREE = await import('/dev/qa-three.ts');
    const m = window.__game.match;
    for (let i = 0; i < 30; i++) m.update(1 / 60);
    const g = new THREE.Group();
    g.name = 'qa-debug';
    const red = new THREE.LineBasicMaterial({ color: 0xff0000, depthTest: false });
    for (const b of m.arena.boxes) {
      const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(b.maxX - b.minX, 2.5, b.maxZ - b.minZ));
      const l = new THREE.LineSegments(geo, red);
      l.position.set((b.minX + b.maxX) / 2, 1.25, (b.minZ + b.maxZ) / 2);
      l.renderOrder = 999;
      g.add(l);
    }
    const h = m.arena.half;
    const wall = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2 * h, 2.5, 2 * h)), new THREE.LineBasicMaterial({ color: 0xff00ff, depthTest: false }));
    wall.position.y = 1.25;
    g.add(wall);
    for (const s of m.arena.spawns) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.6, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00ff66, depthTest: false }));
      c.position.set(s.x, 3, s.z);
      c.rotation.y = s.yaw;
      c.renderOrder = 999;
      g.add(c);
    }
    m.scene.add(g);
    window.__qaDebug = g;
    m.paused = true; // stop the rAF loop from re-applying the chase camera
    document.getElementById('ui').style.visibility = 'hidden';
  });
  const shot = async (name, pos, target, debug) => {
    await page.evaluate(([pos, target, debug]) => {
      const m = window.__game.match;
      const cam = m.chase.camera;
      window.__qaDebug.visible = debug;
      cam.position.set(...pos);
      cam.lookAt(...target);
      cam.updateMatrixWorld();
      window.__game.look.render(1 / 60);
    }, [pos, target, debug]);
    await page.screenshot({ path: `/home/honours/smash/qa-3d-${id}-${name}.png`, timeout: 90000 }).catch((e) => logs.push('shot ' + e.message));
  };
  const h = await page.evaluate(() => window.__game.match.arena.half);
  await shot('top-debug', [0, h * 2.3, 0.01], [0, 0, 0], true);
  await shot('oblique', [h * 0.9, h * 0.55, h * 0.9], [0, 0, 0], false);
  await shot('oblique-debug', [h * 0.9, h * 0.55, h * 0.9], [0, 0, 0], true);
  await shot('ground-n', [0, 2.2, h - 4], [0, 1, 0], false);
  await shot('ground-sw', [-h + 6, 2.2, -h + 6], [0, 1, 0], false);
}
console.log(logs.join('\n'));
await browser.close();
