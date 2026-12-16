// Map preview renderer: builds each map with the real renderer / lighting / post and saves key-art stills
//   src/assets/maps/<id>-hero.webp  1280x720  establishing shot of the map's landmark section (inside the arena only)
//   src/assets/maps/<id>-card.webp   640x360  tighter crop on one clear subject (reads at ~300x170)
//   src/assets/maps/<id>-tall.webp   600x800  portrait crop of the landmark (arena-select carousel)
//   src/assets/maps/<id>-top.webp    512x512  top-down plan cropped to the arena: world [-(half+1.5), half+1.5]
// plus PNG copies at /home/honours/smash/step35-map-<id>-<kind>.png for review.
// Every shot is supersampled (2x) and checked with frustum rays: each edge/corner ray must hit map geometry
// close to the arena (no sky/void/out-of-map ground); violations are printed.
//
// usage: node dev/render-maps.mjs [mapId ...]                       final renders
//        CAND=1 CANDS='{"foundry":[["a",{"pos":[..],"look":[..],"fov":40}]]}' node dev/render-maps.mjs foundry
//                                                                    framing candidates at 1x (CAND_DIR)
// (dev server on http://127.0.0.1:5184, or set BK_URL)
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from '/home/honours/smash/node_modules/playwright/index.mjs';

const URL = process.env.BK_URL ?? 'http://127.0.0.1:5184/';
const OUT = '/home/honours/smash/src/assets/maps';
const SHOTS = process.env.SHOTS_DIR ?? '/home/honours/smash';
const CAND_DIR = process.env.CAND_DIR ?? '/tmp/map-cand';
const TOP_MARGIN = 1.5; // keep in sync with src/ui/mapThumbs.ts
const CAND = !!process.env.CAND;
mkdirSync(OUT, { recursive: true });
if (CAND) mkdirSync(CAND_DIR, { recursive: true });

// Shot = camera pos, look target, vertical fov. Karts: [x, z, yaw, team] parked for scale (team 0 Blaze / 1 Ion).
const S = {
  foundry: {
    hero: { pos: [62, 9, 20], look: [8, 2, -6], fov: 40 },
    card: { pos: [56, 5, 10], look: [38, 2, -2], fov: 38 },
    tall: { pos: [64, 8, 14], look: [20, 6, -4], fov: 52 },
    karts: [[46, 12, -1.9, 0], [40, 14, -1.9, 1], [34, 16, -2.0, 0]],
  },
  stadium: {
    hero: { pos: [44, 15, 46], look: [0, 2, -18], fov: 40 },
    card: { pos: [22, 8, 24], look: [0, 6, 0], fov: 38 },
    tall: { pos: [26, 7, 30], look: [0, 8, 0], fov: 52 },
    karts: [[30, 14, -2.3, 0], [34, 8, -2.2, 1], [26, 20, -2.4, 1]],
  },
  harbor: {
    hero: { pos: [-8, 13, -2], look: [0, 8, 70], fov: 42 },
    card: { pos: [20, 6, -30], look: [13, 4, -64], fov: 38 },
    tall: { pos: [-20, 8, 22], look: [-32, 14, 56], fov: 54 },
    karts: [[-6, 18, 0.1, 0], [2, 22, -0.2, 1], [-12, 24, 0.3, 1]],
  },
  desert: {
    hero: { pos: [30, 10, 10], look: [-30, 6, -30], fov: 40 },
    card: { pos: [56, 5, -10], look: [43, 6, -39], fov: 38 },
    tall: { pos: [24, 6, 4], look: [-4, 7, -10], fov: 54 },
    karts: [[21, -1, -2.16, 0], [18, 3, -2.16, 1], [24, -5, -2.16, 0]],
  },
  proving: {
    // low 3/4 from inside the north half, over skid pad A (cone ring) toward the pit garages + RACE CONTROL tower (north-west)
    hero: { pos: [20, 6.5, -28], look: [-58, 9, -98], fov: 42 },
    card: { pos: [-22, 5, -46], look: [-74, 14, -98], fov: 38 },
    tall: { pos: [12, 6, -26], look: [-46, 9, -88], fov: 52 },
    karts: [[10, -37, -2.3, 0], [4, -34, -2.5, 1], [15, -41, -2.15, 1]],
  },
};
// two-base team maps (step 72)
Object.assign(S, {
  sluice: {
    // signature: truss bridge over the spillway channel in front, weir crest pouring, dam wall behind
    hero: { pos: [92, 9, 24], look: [10, 4, -4], fov: 46 },
    card: { pos: [30, 5, 18], look: [0, 3, 0], fov: 42 },
    tall: { pos: [72, 6, 24], look: [60, 4, -6], fov: 56 },
    karts: [[62, 3, 3.1, 1], [58, 16, -2.5, 0], [44, 18, -1.7, 1]],
  },
  tidebreak: {
    // ION bastion + the casemate tunnel mouth, sea behind
    hero: { pos: [40, 8, -46], look: [74, 4, -2], fov: 50 },
    card: { pos: [50, 4, -4], look: [32, 3, -14], fov: 42 },
    tall: { pos: [46, 7, -40], look: [72, 6, 0], fov: 56 }, // clear of the headland mass
    karts: [[40, -12, -1.6, 1], [46, -18, -1.4, 0], [52, -8, -1.7, 1]],
  },
  junction: {
    // lit tunnel mouth and the viaduct underpass
    hero: { pos: [50, 9, -60], look: [20, 4, -36], fov: 50 },
    card: { pos: [62, 4, -36], look: [62, 3, -14], fov: 42 },
    // out in the open south-east quadrant, looking up the lit chevrons into the east tunnel mouth (not under a deck)
    tall: { pos: [72, 7, -50], look: [62, 3, -16], fov: 56 },
    karts: [[60, -26, 0, 0], [64, -30, 0.1, 1], [30, -50, -1.6, 1]],
  },
});
const CANDIDATES = JSON.parse(process.env.CANDS ?? 'null');

const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: CAND ? 1 : 2 });
page.setDefaultTimeout(300000);
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console] ${m.text().slice(0, 200)}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto(URL, { timeout: 400000, waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!window.__game, null, { timeout: 400000 });

let ids = process.argv.slice(2);
if (!ids.length) ids = await page.evaluate(async () => (await import('/src/game/maps/index.ts')).MAPS.map((m) => m.id));
const save = (name, dataUrl) => writeFileSync(name, Buffer.from(dataUrl.split(',')[1], 'base64'));

for (const id of ids) {
  const t0 = Date.now();
  const spec = S[id];
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate((id) => window.__game.start('solo', { map: id, mode: 'ffa', bots: 0, quality: 'high', duration: 300, name: 'Render' }), id);
  await page.waitForFunction(() => {
    const m = window.__game.match;
    if (m) m.paused = true;
    return m && !document.querySelector('.mintro');
  }, null, { timeout: 120000, polling: 100 });
  // every texture image + the HDR environment
  await page.waitForFunction(() => {
    const m = window.__game.match;
    m.paused = true;
    let pending = 0;
    m.scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const mt of mats)
        for (const v of Object.values(mt)) {
          if (!v || !v.isTexture) continue;
          const img = v.image;
          if (!img) pending++;
          else if (img instanceof HTMLImageElement && !(img.complete && img.naturalWidth)) pending++;
        }
    });
    return pending === 0 && (m.scene.environment || !m.o.map.env.hdr);
  }, null, { timeout: 120000, polling: 1000 }).catch(() => logs.push(`${id}: texture wait timed out`));

  // stage: hide UI + player, park team-colour karts, full-arena shadows, no grain
  await page.evaluate(async ([karts]) => {
    const { Kart } = await import('/src/game/kart.ts');
    const { TEAMS } = await import('/src/game/modes/common.ts');
    const g = window.__game;
    const m = g.match;
    // the pre-countdown flyover would drive the camera/shadow frustum: drop it before staging
    if (m.flyover) { m.flyover.skip?.(); m.flyover.dispose?.(); m.flyover = null; }
    document.getElementById('ui').style.visibility = 'hidden';
    for (const k of m.karts) k.mesh.root.visible = false;
    for (const k of window.__parked ?? []) k.mesh.root.removeFromParent();
    window.__parked = karts.map(([x, z, yaw, team], i) => {
      const k = new Kart({ body: [0, 2, 1, 5][i % 4], paint: TEAMS[team].color, helmet: '#f2efe8', number: 7 + i * 11, livery: 'stripes' });
      k.spawn(x, z, yaw);
      k.applyVisuals();
      m.scene.add(k.mesh.root);
      return k;
    });
    // only the map + the parked karts: no pickup crates, fx or spawned karts
    const keep = new Set([m.arena.group, ...window.__parked.map((k) => k.mesh.root)]);
    for (const o of m.scene.children) if (!keep.has(o) && !o.isLight && o !== m.sun.target) o.visible = false;
    const half = m.arena.half;
    const sun = m.sun;
    sun.position.copy(m.sunDir.clone().normalize().multiplyScalar(220));
    sun.target.position.set(0, 0, 0);
    sun.target.updateMatrixWorld();
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -half * 1.25;
    sc.right = sc.top = half * 1.25;
    sc.near = 1;
    sc.far = 520;
    sc.updateProjectionMatrix();
    if (sun.shadow.mapSize.x !== 4096) {
      sun.shadow.mapSize.set(4096, 4096);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    const look = g.look;
    look.fx.speed = look.fx.damage = look.fx.heal = 0;
    look.grade.uniforms.uGrain.value = 0;
    window.__bloom0 = window.__bloom0 ?? look.bloom.strength;
    window.__vig0 = window.__vig0 ?? look.grade.uniforms.uVignette.value;
  }, [spec.karts]);

  const shot = async (kind, cam, w, h, file) => {
    if (kind === 'top') await page.setViewportSize({ width: 512, height: 512 });
    else if (kind === 'tall') await page.setViewportSize({ width: 600, height: 800 });
    else await page.setViewportSize({ width: 1280, height: 720 });
    const r = await page.evaluate(async ([kind, cam, w, h, TOP_MARGIN]) => {
      const THREE = await import('/dev/qa-three.ts');
      const g = window.__game;
      const m = g.match;
      const look = g.look;
      m.paused = true;
      const half = m.arena.half;
      look.resize(window.innerWidth, window.innerHeight);
      const aspect = window.innerWidth / window.innerHeight;
      let c;
      const fog0 = { near: m.scene.fog.near, far: m.scene.fog.far };
      for (const k of window.__parked) k.mesh.root.visible = kind !== 'top';
      if (kind === 'top') {
        const span = half + TOP_MARGIN;
        c = new THREE.OrthographicCamera(-span, span, span, -span, 1, 1000);
        c.position.set(0, 400, 0);
        c.up.set(0, 0, -1);
        c.lookAt(0, 0, 0);
        m.scene.fog.near = 1e5;
        m.scene.fog.far = 2e5;
        look.bloom.strength = window.__bloom0 * 0.5; // overhead emissives bloom too much straight-on
        look.grade.uniforms.uVignette.value = 0;
      } else {
        c = new THREE.PerspectiveCamera(cam.fov, aspect, 0.5, 2000);
        c.position.set(...cam.pos);
        c.lookAt(...cam.look);
        m.scene.fog.near = Math.max(fog0.near, 90);
        m.scene.fog.far = Math.max(fog0.far, 320);
        look.bloom.strength = window.__bloom0;
        look.grade.uniforms.uVignette.value = Math.max(window.__vig0, 0.42);
      }
      c.updateMatrixWorld();
      c.updateProjectionMatrix();
      // frustum check: rays through the frame border (+ a few inner points) must land on map geometry near the arena
      const issues = [];
      if (kind !== 'top') {
        const ray = new THREE.Raycaster();
        ray.camera = c;
        const targets = [m.arena.group, ...window.__parked.map((k) => k.mesh.root)];
        const pts = [];
        for (let i = 0; i <= 8; i++) pts.push([-1 + i / 4, 1], [-1 + i / 4, -1]);
        for (let j = 1; j < 4; j++) pts.push([-1, -1 + j / 2], [1, -1 + j / 2]);
        pts.push([0, 0], [0, 0.5], [-0.5, 0.5], [0.5, 0.5]);
        for (const [x, y] of pts) {
          if (x > 1 || x < -1) continue;
          ray.setFromCamera(new THREE.Vector2(x * 0.995, y * 0.995), c);
          ray.far = 600;
          const hit = ray.intersectObjects(targets, true).find((hh) => hh.object.isMesh);
          // the sky dome is a big sphere: count hits past 300 m as sky
          if (!hit || hit.distance > 300) issues.push(`(${x},${y}) SKY`);
          else if (Math.abs(hit.point.x) > half + 32 || Math.abs(hit.point.z) > half + 32) issues.push(`(${x},${y}) FAR ${hit.point.x.toFixed(0)},${hit.point.z.toFixed(0)}`);
        }
      }
      look.setScene(m.scene, c);
      let t = window.__animT ?? 0;
      for (let i = 0; i < 8; i++) {
        t += 1 / 30;
        m.o.map.update?.(1 / 30, t);
        m.fx.update(1 / 30);
        look.render(1 / 30);
      }
      window.__animT = t;
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const x2 = cv.getContext('2d');
      x2.imageSmoothingQuality = 'high';
      x2.drawImage(look.renderer.domElement, 0, 0, w, h);
      m.scene.fog.near = fog0.near;
      m.scene.fog.far = fog0.far;
      return { webp: cv.toDataURL('image/webp', 0.82), png: cv.toDataURL('image/png'), issues };
    }, [kind, cam, w, h, TOP_MARGIN]);
    if (file.webp) save(file.webp, r.webp);
    save(file.png, r.png);
    console.log(`${id} ${kind}: ${r.issues.length ? 'FRAME ISSUES ' + r.issues.join(' | ') : 'frame clean'}`);
  };

  if (CAND) {
    for (const [label, cam] of CANDIDATES?.[id] ?? [['hero', spec.hero], ['card', spec.card]]) await shot(label, cam, 1280, 720, { png: `${CAND_DIR}/${id}-${label}.png` });
  } else {
    await shot('hero', spec.hero, 1280, 720, { webp: `${OUT}/${id}-hero.webp`, png: `${SHOTS}/step35-map-${id}-hero.png` });
    await shot('card', spec.card, 640, 360, { webp: `${OUT}/${id}-card.webp`, png: `${SHOTS}/step35-map-${id}-card.png` });
    await shot('tall', spec.tall, 600, 800, { webp: `${OUT}/${id}-tall.webp`, png: `${SHOTS}/step35-map-${id}-tall.png` });
    await shot('top', null, 512, 512, { webp: `${OUT}/${id}-top.webp`, png: `${SHOTS}/step35-map-${id}-top.png` });
  }
  console.log(`${id}: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
console.log(logs.join('\n'));
await browser.close();
