import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { createRenderer } from '../src/game/render';
import { Kart, KART_RADIUS } from '../src/game/kart';
import type { MapDef } from '../src/game/maps/types';
import { STADIUM } from '../src/game/maps/stadium';
import { FOUNDRY } from '../src/game/maps/foundry';

const MAPS: Record<string, MapDef> = { stadium: STADIUM, foundry: FOUNDRY };
const q = new URLSearchParams(location.search);
const def = MAPS[q.get('map') ?? 'stadium'] ?? STADIUM;
const view = q.get('view') ?? 'overview';
const debug = q.get('debug') === '1';
const info = document.getElementById('info')!;

const look = createRenderer(document.getElementById('game')!, 'high');
const renderer = look.renderer;
renderer.toneMappingExposure = def.env.exposure;

const scene = new THREE.Scene();
scene.background = new THREE.Color(def.env.background);
scene.fog = new THREE.Fog(def.env.fog.color, def.env.fog.near, def.env.fog.far);
let envReady = !def.env.hdr;
if (def.env.hdr) {
  new HDRLoader().load(def.env.hdr.startsWith('/') ? def.env.hdr : `/assets/env/${def.env.hdr}`, (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = tex;
    scene.background = tex;
    scene.environmentIntensity = def.env.envIntensity;
    scene.backgroundIntensity = 0.9;
    envReady = true;
  });
}
const sun = new THREE.DirectionalLight(def.env.sun.color, def.env.sun.intensity);
const sd = new THREE.Vector3(...def.env.sun.dir).normalize();
sun.position.copy(sd).multiplyScalar(120);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const sc = sun.shadow.camera;
sc.left = sc.bottom = -80;
sc.right = sc.top = 80;
sc.near = 1;
sc.far = 300;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(def.env.hemi.sky, def.env.hemi.ground, def.env.hemi.intensity));

const arena = def.build(renderer);
scene.add(arena.group);

// ---- validation
const fails: string[] = [];
const near = (x: number, z: number, d: number) =>
  arena.boxes.findIndex((b) => {
    const cx = Math.max(b.minX, Math.min(x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
    return Math.hypot(x - cx, z - cz) < d;
  });
const h = arena.half;
if (h < 50 || h > 75) fails.push(`half ${h} out of range`);
if (arena.spawns.length < 12) fails.push(`only ${arena.spawns.length} spawns`);
if (def.pickups.length < 12) fails.push(`only ${def.pickups.length} pickups`);
arena.spawns.forEach((s, i) => {
  if (Math.abs(s.x) > h - KART_RADIUS || Math.abs(s.z) > h - KART_RADIUS) fails.push(`spawn ${i} outside`);
  const b = near(s.x, s.z, KART_RADIUS + 0.5);
  if (b >= 0) fails.push(`spawn ${i} (${s.x},${s.z}) hits box ${b}`);
  const fx = s.x + Math.sin(s.yaw) * 4;
  const fz = s.z + Math.cos(s.yaw) * 4;
  if (Math.hypot(fx, fz) > Math.hypot(s.x, s.z) + 0.01) fails.push(`spawn ${i} not facing inward`);
});
def.pickups.forEach(([x, z], i) => {
  if (Math.abs(x) > h - KART_RADIUS || Math.abs(z) > h - KART_RADIUS) fails.push(`pickup ${i} outside`);
  const b = near(x, z, Math.max(KART_RADIUS + 0.5, 2.5));
  if (b >= 0) fails.push(`pickup ${i} (${x},${z}) within 2.5 of box ${b}`);
});
// pairwise box gap check (gaps narrower than 6 m between distinct boxes)
const narrow: string[] = [];
arena.boxes.forEach((a, i) =>
  arena.boxes.forEach((b, j) => {
    if (j <= i) return;
    const dx = Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX));
    const dz = Math.max(0, Math.max(a.minZ, b.minZ) - Math.min(a.maxZ, b.maxZ));
    const d = Math.hypot(dx, dz);
    if (d > 0 && d < 6) narrow.push(`${i}-${j}:${d.toFixed(1)}`);
  }),
);
// gaps to the outer wall
arena.boxes.forEach((b, i) => {
  for (const g of [h - b.maxX, b.minX + h, h - b.maxZ, b.minZ + h]) if (g > 0 && g < 6) narrow.push(`${i}-wall:${g.toFixed(1)}`);
});
for (const f of fails) console.error('[validate]', f);
console.log('[validate]', fails.length ? `${fails.length} failures` : 'OK', 'narrow gaps:', narrow.join(' ') || 'none');

// ---- debug overlays: pickups + boxes
const pickMat = new THREE.MeshStandardMaterial({ color: 0x19d3ff, emissive: 0x19d3ff, emissiveIntensity: 2.2, roughness: 0.3 });
for (const [x, z] of def.pickups) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), pickMat);
  m.position.set(x, 1.1, z);
  m.rotation.set(0.5, 0.6, 0);
  scene.add(m);
}
if (debug) {
  for (const b of arena.boxes) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(b.maxX - b.minX, 3, b.maxZ - b.minZ),
      new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true }),
    );
    m.position.set((b.minX + b.maxX) / 2, 1.5, (b.minZ + b.maxZ) / 2);
    scene.add(m);
  }
}

// ---- camera (created early so the map-only draw-call count can be measured)
const camera = new THREE.PerspectiveCamera(view === 'ground' ? 64 : 50, window.innerWidth / window.innerHeight, 0.1, 700);
renderer.render(scene, camera);
const mapCalls = renderer.info.render.calls;

// ---- karts at spawns
const PAINTS = ['#e8471c', '#1e88e5', '#2bb673', '#f2b705', '#8e44ff', '#20c5c5'];
const karts: Kart[] = [];
for (let i = 0; i < 6; i++) {
  const k = new Kart({ body: i % 3, paint: PAINTS[i], helmet: '#fff', number: 7 + i });
  const s = arena.spawns[i];
  k.spawn(s.x, s.z, s.yaw);
  k.applyVisuals();
  scene.add(k.mesh.root);
  karts.push(k);
}

const s0 = arena.spawns[0];
if (view === 'ground') {
  const fx = Math.sin(s0.yaw);
  const fz = Math.cos(s0.yaw);
  camera.position.set(s0.x - fx * 5.5, 2.3, s0.z - fz * 5.5);
  camera.lookAt(s0.x + fx * 20, 1.2, s0.z + fz * 20);
} else if (view === 'top') {
  camera.position.set(0, 160, 0.01);
  camera.lookAt(0, 0, 0);
} else {
  camera.position.set(h * 0.95, h * 1.45, h * 1.35);
  camera.lookAt(0, -4, 0);
}
look.setScene(scene, camera);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  look.resize(window.innerWidth, window.innerHeight);
});

// draw-call count with a plain render
renderer.render(scene, camera);
const calls = renderer.info.render.calls;
const tris = renderer.info.render.triangles;

const clock = new THREE.Clock();
let t = 0;
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  t += dt;
  def.update?.(dt, t);
  look.render(dt);
  requestAnimationFrame(frame);
}
frame();
info.textContent = `${def.name}  half=${h}\nboxes ${arena.boxes.length}  spawns ${arena.spawns.length}  pickups ${def.pickups.length}\ndraw calls ${calls} (map only, incl. shadow pass: ${mapCalls})  tris ${(tris / 1000).toFixed(0)}k\nvalidation: ${fails.length ? fails.join('\n') : 'OK'}\nnarrow gaps: ${narrow.join(' ') || 'none'}`;
(window as any).__maps = { fails, narrow, calls, mapCalls, tris, ready: () => envReady };
