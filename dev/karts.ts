// Kart showroom. /dev/karts.html            -> lineup of all 3 bodies
//                /dev/karts.html?view=close&body=N -> 3/4 close-up of one body
//                &rear=1 -> rear 3/4, &spin=1 -> turntable
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildKartMesh } from '../src/game/kart';
import { kartDesignStats, type KartMesh } from '../src/game/kartModel';
import { LIVERIES, FINISHES, RIMS, HELMET_DESIGNS, SUITS, VISORS, BODIES, HELMET_SHELLS, WINGS, NOSES, EXHAUSTS } from '../src/game/cosmetics';
import type { KartLook } from '../src/game/kart';

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'lineup';
const close = view === 'close';
const bodySel = Number(q.get('body') ?? 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(close ? 30 : 32, innerWidth / innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);

let ready = false;
new HDRLoader().load('/assets/env/sky_1k.hdr', (t) => {
  t.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = t;
  scene.background = t;
  scene.environmentIntensity = 0.9;
  scene.backgroundBlurriness = 0.35;
  scene.backgroundIntensity = 0.7;
  ready = true;
});
const sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
sun.position.set(6, 10, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, bottom: -6, right: 6, top: 6, near: 1, far: 30 });
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.02;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x3a3026, 0.3));

// asphalt ground
const tl = new THREE.TextureLoader();
const T = (n: string, srgb = false) => {
  const t = tl.load(`/assets/tex/${n}`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(30, 64),
  new THREE.MeshStandardMaterial({
    map: T('asphalt_02_diff_1k.jpg', true),
    normalMap: T('asphalt_02_nor_gl_1k.jpg'),
    roughnessMap: T('asphalt_02_rough_1k.jpg'),
    color: 0x9a9a9a,
  }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const looks = [
  { body: 0, paint: '#d8261c', helmet: '#f2f2f2', number: 7 },
  { body: 1, paint: '#f2a20c', helmet: '#1c1d22', number: 23 },
  { body: 2, paint: '#1565d8', helmet: '#e8e8e8', number: 44 },
  { body: 3, paint: '#3c5a3c', helmet: '#f2d21a', number: 61 },
  { body: 4, paint: '#ff5a1f', helmet: '#16181c', number: 12 },
  { body: 5, paint: '#2fb8c9', helmet: '#f2f2f2', number: 88 },
];
const karts: THREE.Object3D[] = [];
const meshes: KartMesh[] = [];
const add = (look: KartLook) => {
  const m = buildKartMesh(look);
  meshes.push(m);
  scene.add(m.root);
  karts.push(m.root);
  return m;
};
const PAINTS = ['#d8261c', '#f2a20c', '#1565d8', '#1f9e5a', '#e8e8e6', '#7a2bd1', '#16181c', '#ff5a1f', '#2fb8c9', '#c41e5a', '#b9bcc2', '#f2d21a', '#2a3f8f', '#8a1c1c', '#3c6e3c', '#e06aa0'];
const HELM = ['#f2f2f2', '#1c1d22', '#e8e8e8', '#f2d21a', '#d8261c', '#2fb8c9'];
if (close) {
  const look = looks[bodySel] ?? looks[0];
  const m = add({ ...look, livery: q.get('livery') ?? undefined, finish: q.get('finish') ?? undefined, wheel: q.get('wheel') ?? undefined, wing: q.get('wing') ?? undefined, nose: q.get('nose') ?? undefined, exhaust: q.get('exhaust') ?? undefined, helmetShell: q.get('shell') ?? undefined });
  m.steerPivots.forEach((p) => (p.rotation.y = -0.25));
  const rear = q.get('rear') === '1';
  camera.position.set(rear ? -2.6 : 2.7, 1.35, rear ? -3.2 : 3.4);
  controls.target.set(0, 0.42, 0);
} else if (view === 'shells') {
  // every helmet shell: top row front 3/4, bottom row side; only the driver's head + torso shown
  const keep = new Set(['helmet', 'visor', 'helmetTrim', 'helmetFace', 'torso', 'upperArm']);
  const designs = ['stripe', 'wings', 'chevron', 'flames', 'split', 'checker'];
  HELMET_SHELLS.forEach((sh, i) => {
    for (const row of [0, 1]) {
      const m = add({ body: 0, paint: PAINTS[i], helmet: HELM[i % HELM.length], number: 10 + i, helmetShell: sh.id, helmetDesign: designs[i], visor: VISORS[(i * 2) % VISORS.length].id });
      m.root.traverse((o: any) => {
        if (o.isMesh && !keep.has(o.name)) o.visible = false;
      });
      m.root.position.set((i - 2.5) * 0.62, row ? 0 : 0.62, 0);
      m.root.rotation.y = row ? -Math.PI / 2 : 0.55;
    }
  });
  camera.fov = 22;
  camera.updateProjectionMatrix();
  const sx = Number(q.get('sx') ?? 0);
  const dist = Number(q.get('dist') ?? 5.4);
  const ty = Number(q.get('ty') ?? 1.0);
  camera.position.set(sx, ty + dist * 0.08, dist);
  controls.target.set(sx, ty, 0);
} else if (view === 'components') {
  // component variants on three bodies: rows = body, columns = kit
  const kits = [
    { wing: 'stock', nose: 'stock', exhaust: 'stock' },
    { wing: 'ducktail', nose: 'needle', exhaust: 'twin' },
    { wing: 'high', nose: 'bumper', exhaust: 'quad' },
    { wing: 'biplane', nose: 'needle', exhaust: 'side' },
    { wing: 'swan', nose: 'bumper', exhaust: 'stacks' },
    { wing: 'none', nose: 'stock', exhaust: 'stacks' },
  ];
  const bodies = (q.get('bodies') ?? '0,1,5').split(',').map(Number);
  bodies.forEach((b, r) => {
    kits.forEach((k, c) => {
      const m = add({ body: b, paint: PAINTS[(r * 5 + c) % PAINTS.length], helmet: HELM[c % HELM.length], number: 3 + c, ...k });
      m.root.position.set((c - 2.5) * 2.5, 0, (r - 1) * -3.1);
      m.root.rotation.y = 0.6;
    });
  });
  void WINGS; void NOSES; void EXHAUSTS;
  camera.fov = 30;
  camera.updateProjectionMatrix();
  camera.position.set(0.5, 10.5, q.get('rear') === '1' ? -16 : 16);
  controls.target.set(0, 0, 0);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -12;
  sun.shadow.camera.right = sun.shadow.camera.top = 12;
} else if (view === 'bodies') {
  // every body, 3 per row, front 3/4
  BODIES.forEach((_, i) => {
    const m = add(looks[i] ?? { body: i, paint: PAINTS[i], helmet: '#eeeeee', number: i + 1 });
    m.root.position.set(((i % 3) - 1) * 3.0, 0, Math.floor(i / 3) * -3.4 + 1.7);
    m.root.rotation.y = 0.65;
    m.steerPivots.forEach((p) => (p.rotation.y = 0.2));
  });
  camera.fov = 30;
  camera.updateProjectionMatrix();
  camera.position.set(1.2, 6.2, 10.5);
  controls.target.set(0, 0.3, 0);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -9;
  sun.shadow.camera.right = sun.shadow.camera.top = 9;
} else if (view === 'grid') {
  // 16 combos: 4 x 4
  for (let i = 0; i < 16; i++) {
    const m = add({
      body: i % BODIES.length,
      paint: PAINTS[i],
      helmet: HELM[i % HELM.length],
      number: 3 + i * 7,
      livery: LIVERIES[i % LIVERIES.length].id,
      finish: FINISHES[(i * 5) % FINISHES.length].id,
      wheel: RIMS[(i * 3) % RIMS.length].id,
      helmetDesign: HELMET_DESIGNS[(i * 3) % HELMET_DESIGNS.length].id,
      driverSuit: SUITS[i % SUITS.length].id,
      visor: VISORS[(i * 5) % VISORS.length].id,
    });
    const col = i % 4;
    const row = Math.floor(i / 4);
    m.root.position.set((col - 1.5) * 2.7, 0, (row - 1.5) * -3.0);
    m.root.rotation.y = 0.6;
  }
  camera.fov = 34;
  camera.updateProjectionMatrix();
  camera.position.set(0.5, 9.5, 12.5);
  controls.target.set(0, 0, -0.6);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -12;
  sun.shadow.camera.right = sun.shadow.camera.top = 12;
} else if (view === 'driver') {
  const m = add({ body: bodySel, paint: '#d8261c', helmet: '#e8e8e8', number: 7, helmetDesign: q.get('helmet') ?? 'wings', driverSuit: q.get('suit') ?? 'team', visor: q.get('visor') ?? 'ice' });
  m.root.rotation.y = 0;
  camera.fov = 24;
  camera.updateProjectionMatrix();
  if (q.get('rear') === '1') camera.position.set(-0.5, 1.7, -1.9);
  else camera.position.set(1.7, 1.35, 1.7);
  controls.target.set(0, 0.7, -0.1);
} else if (view === 'helmets') {
  // driver rigs only, lined up like busts
  HELMET_DESIGNS.forEach((h, i) => {
    const m = buildKartMesh({ body: 0, paint: PAINTS[i], helmet: HELM[i % HELM.length], number: 10 + i, helmetDesign: h.id, driverSuit: SUITS[i % SUITS.length].id, visor: VISORS[i % VISORS.length].id });
    meshes.push(m);
    const g = m.driver.group;
    m.body.remove(g);
    g.position.set((i % 5 - 2) * 0.62, i < 5 ? 0.62 : 0, i < 5 ? -0.4 : 0.5);
    g.rotation.y = 0.5;
    scene.add(g);
  });
  camera.fov = 30;
  camera.updateProjectionMatrix();
  camera.position.set(0.3, 1.7, 4.3);
  controls.target.set(0, 0.75, 0);
} else {
  looks.forEach((look, i) => {
    const m = add(look);
    m.root.position.set((i - 1) * 2.35, 0, 0);
    m.root.rotation.y = 0.55;
    m.steerPivots.forEach((p) => (p.rotation.y = -0.2));
  });
  camera.position.set(0.2, 2.2, 6.9);
  controls.target.set(0, 0.45, 0);
}
let steerAnim = q.get('steer');
(window as any).__pose = (v: string, st: number) => {
  steerAnim = String(st);
  const P: Record<string, [number, number, number]> = { front: [1.25, 1.15, 1.35], side: [2.1, 0.75, -0.15], top: [0.01, 2.6, -0.2], gloves: [0.55, 0.95, 0.9], chase: [0, 2.6, -6], chaseNear: [0.6, 1.5, -2.6] };
  camera.fov = v.startsWith('chase') ? (v === 'chase' ? 50 : 30) : 24;
  camera.updateProjectionMatrix();
  camera.position.set(...(P[v] ?? P.front));
  if (v === 'gloves') controls.target.set(0.0, 0.54, 0.17);
  else if (v.startsWith('chase')) controls.target.set(0, 0.7, 0.4);
  else controls.target.set(0, 0.62, -0.12);
  controls.update();
};
const anim = q.get('anim');
let tAnim = 0;
controls.update();

let calls = 0;
let tris = 0;
const spin = q.get('spin') === '1';
renderer.setAnimationLoop(() => {
  if (spin) karts.forEach((k) => (k.rotation.y += 0.005));
  tAnim += 1 / 60;
  meshes.forEach((m) => {
    const st = steerAnim !== null ? Number(steerAnim) : Math.sin(tAnim * 1.3) * 0.6;
    if (anim === 'celebrate' && tAnim > 0.4 && tAnim < 0.45) m.driver.celebrate();
    if (anim === 'flinch' && tAnim > 0.4 && tAnim < 0.45) m.driver.flinch();
    m.driver.update(1 / 60, { steer: st, speed: 10 });
  });
  controls.update();
  renderer.render(scene, camera);
  calls = renderer.info.render.calls;
  tris = renderer.info.render.triangles;
});
function kartTris(look: KartLook) {
  const m = buildKartMesh(look);
  let t = 0;
  let calls = 0;
  m.root.traverse((o: any) => {
    if (!o.isMesh || !o.visible) return;
    let vis = true;
    for (let p = o; p; p = p.parent) if (!p.visible) vis = false;
    if (!vis) return;
    calls++;
    const g = o.geometry as THREE.BufferGeometry;
    t += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return { t, calls, m };
}
(window as any).__kartStats = (detail = 0, extra: Partial<KartLook> = {}) =>
  BODIES.map((_, b) => {
    const k = kartTris({ body: b, paint: '#d8261c', helmet: '#eeeeee', number: 7, ...extra });
    (k.m as any).setDetail?.(detail);
    const r = kartTris({ body: b, paint: '#d8261c', helmet: '#eeeeee', number: 7, ...extra });
    if ((r.m as any).setDetail) {
      (r.m as any).setDetail(detail);
      let t = 0, calls = 0;
      r.m.root.traverse((o: any) => {
        if (!o.isMesh) return;
        for (let p = o; p; p = p.parent) if (!p.visible) return;
        calls++;
        const g = o.geometry as THREE.BufferGeometry;
        t += (g.index ? g.index.count : g.attributes.position.count) / 3;
      });
      return { body: b, tris: t, calls };
    }
    return { body: b, tris: r.t, calls: r.calls };
  });
setInterval(() => {
  const st = BODIES.map((_, b) => `body${b}: ${kartDesignStats(b).tris} tris (body only) ${JSON.stringify(kartDesignStats(b).roles)} ${JSON.stringify(kartDesignStats(b).wheels)}`).join('\n');
  if (q.get('stats') !== '1') document.getElementById('stats')!.style.display = 'none';
  document.getElementById('stats')!.textContent = `${ready ? 'ready' : 'loading'}\ndraw calls ${calls}  tris ${tris}\n${st}`;
  (window as any).__ready = ready;
}, 300);
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
