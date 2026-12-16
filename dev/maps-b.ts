import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createRenderer } from '../src/game/render';
import { Kart, KART_RADIUS } from '../src/game/kart';
import type { MapDef } from '../src/game/maps/types';
import { HARBOR } from '../src/game/maps/harbor';
import { DESERT } from '../src/game/maps/desert';
import { distToBox } from '../src/game/maps/helpers';

const qs = new URLSearchParams(location.search);
const MAPS: Record<string, MapDef> = { harbor: HARBOR, desert: DESERT };
const def = MAPS[qs.get('map') ?? 'harbor'] ?? HARBOR;
const view = qs.get('view') ?? 'overview';
const statsEl = document.getElementById('stats')!;

const look = createRenderer(document.getElementById('game')!, 'high');
const renderer = look.renderer;
renderer.toneMappingExposure = def.env.exposure;

const scene = new THREE.Scene();
const env = def.env;
scene.background = new THREE.Color(env.background);
scene.fog = new THREE.Fog(env.fog.color, env.fog.near, env.fog.far);
let hdrReady = !env.hdr;
if (env.hdr)
  new HDRLoader().load(env.hdr, (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = tex;
    scene.background = tex;
    scene.environmentIntensity = env.envIntensity;
    scene.backgroundIntensity = 0.95;
    hdrReady = true;
  });
const sun = new THREE.DirectionalLight(env.sun.color, env.sun.intensity);
const sd = new THREE.Vector3(...env.sun.dir).normalize();
sun.position.copy(sd).multiplyScalar(140);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const sc = sun.shadow.camera;
sc.left = sc.bottom = -85;
sc.right = sc.top = 85;
sc.near = 1;
sc.far = 400;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(env.hemi.sky, env.hemi.ground, env.hemi.intensity));

const t0 = performance.now();
const arena = def.build(renderer);
const buildMs = performance.now() - t0;
scene.add(arena.group);

// pickups (glowing ion crates)
const pmat = new THREE.MeshStandardMaterial({ color: 0x19d3ff, emissive: 0x19d3ff, emissiveIntensity: 2.2, roughness: 0.3 });
const pgeo = new THREE.BoxGeometry(1.4, 1.4, 1.4);
const pickMeshes = def.pickups.map(([x, z]) => {
  const m = new THREE.Mesh(pgeo, pmat);
  m.position.set(x, 1.1, z);
  scene.add(m);
  return m;
});

// karts at a few spawns
const PAINTS = ['#e8471c', '#1e88e5', '#2bb673', '#f2b705', '#8e44ff', '#20c5c5'];
const karts: Kart[] = [];
arena.spawns.slice(0, 6).forEach((s, i) => {
  const k = new Kart({ body: i % 3, paint: PAINTS[i], helmet: '#fff', number: 7 + i });
  k.spawn(s.x, s.z, s.yaw);
  scene.add(k.mesh.root);
  karts.push(k);
});

// ---------------- validation ----------------
const fails: string[] = [];
const minC = KART_RADIUS + 0.5;
const half = arena.half;
if (half < 50 || half > 75) fails.push(`half ${half} out of range`);
if (arena.spawns.length < 12) fails.push(`only ${arena.spawns.length} spawns`);
if (def.pickups.length < 12) fails.push(`only ${def.pickups.length} pickups`);
const chk = (label: string, x: number, z: number, need: number) => {
  if (Math.abs(x) > half - KART_RADIUS || Math.abs(z) > half - KART_RADIUS) fails.push(`${label} (${x.toFixed(1)},${z.toFixed(1)}) outside ±half`);
  arena.boxes.forEach((b, i) => {
    const d = distToBox(b, x, z);
    if (d < need) fails.push(`${label} (${x.toFixed(1)},${z.toFixed(1)}) ${d.toFixed(2)}m from box#${i}`);
  });
};
arena.spawns.forEach((s, i) => {
  chk(`spawn${i}`, s.x, s.z, minC);
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  if (fx * -s.x + fz * -s.z < 0) fails.push(`spawn${i} not facing inward`);
});
def.pickups.forEach(([x, z], i) => chk(`pickup${i}`, x, z, Math.max(minC, 2.5)));
// narrow gaps between boxes (warn only): 0 < gap < 6 m
const warns: string[] = [];
const bx = arena.boxes;
for (let i = 0; i < bx.length; i++)
  for (let j = i + 1; j < bx.length; j++) {
    const a = bx[i], b = bx[j];
    const gx = Math.max(a.minX - b.maxX, b.minX - a.maxX);
    const gz = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ);
    const gap = gx > 0 && gz > 0 ? Math.hypot(gx, gz) : Math.max(gx, gz);
    if (gap > 0.05 && gap < 6) warns.push(`gap ${gap.toFixed(2)} box#${i}@(${((a.minX + a.maxX) / 2).toFixed(1)},${((a.minZ + a.maxZ) / 2).toFixed(1)}) - #${j}@(${((b.minX + b.maxX) / 2).toFixed(1)},${((b.minZ + b.maxZ) / 2).toFixed(1)})`);
  }
for (const b of bx) {
  for (const g of [b.minX + half, half - b.maxX, b.minZ + half, half - b.maxZ]) if (g > 0.05 && g < 6) warns.push(`wall gap ${g.toFixed(2)} box ${JSON.stringify(b)}`);
}

// ---------------- camera ----------------
const camera = new THREE.PerspectiveCamera(view === 'ground' ? 62 : 50, innerWidth / innerHeight, 0.1, 2000);
const cam = qs.get('cam');
if (cam) {
  const [x, y, z, tx, ty, tz] = cam.split(',').map(Number);
  camera.position.set(x, y, z);
  camera.lookAt(tx, ty, tz);
} else if (view === 'ground') {
  const s = arena.spawns[0];
  const k = karts[0];
  const f = new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw));
  camera.position.set(k.pos.x - f.x * 7, 3.2, k.pos.z - f.z * 7);
  camera.lookAt(k.pos.x + f.x * 12, 1.2, k.pos.z + f.z * 12);
} else {
  camera.position.set(half * 1.05, half * 1.05, -half * 1.45);
  camera.lookAt(0, 0, 6);
}
const controls = new OrbitControls(camera, renderer.domElement);
if (view !== 'ground') controls.target.set(0, 0, 6);
look.setScene(scene, camera);
look.resize(innerWidth, innerHeight);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  look.resize(innerWidth, innerHeight);
});

// draw call count (plain render)
renderer.info.autoReset = false;
renderer.info.reset();
renderer.render(scene, camera);
const calls = renderer.info.render.calls;
const sm = renderer.shadowMap.enabled;
renderer.shadowMap.enabled = false;
renderer.info.reset();
renderer.render(scene, camera);
const callsNoShadow = renderer.info.render.calls;
renderer.shadowMap.enabled = sm;
let meshes = 0;
arena.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
const tris = renderer.info.render.triangles;
renderer.info.autoReset = true;

const report = { map: def.id, half, boxes: bx.length, spawns: arena.spawns.length, pickups: def.pickups.length, calls, callsNoShadow, meshes, tris, buildMs: Math.round(buildMs), fails, warns };
console.log('[maps-b] report', JSON.stringify(report, null, 1));
statsEl.textContent = `${def.name}  half ${half}  boxes ${bx.length}  spawns ${arena.spawns.length}  pickups ${def.pickups.length}\ncalls ${calls}  tris ${(tris / 1000).toFixed(0)}k  build ${Math.round(buildMs)}ms\nfails ${fails.length}  narrow-gap warns ${warns.length}`;
if (qs.has('nohud')) statsEl.style.display = 'none';
(window as any).__report = report;
(window as any).__scene = scene;

let last = performance.now();
let time = 0;
let frames = 0;
function frame() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  def.update?.(dt, time);
  for (const k of karts) k.update(dt, { throttle: 0, steer: 0, drift: false, fire: false }, arena.boxes, half);
  for (const p of pickMeshes) p.rotation.y = time;
  look.render(dt);
  frames++;
  if (hdrReady && frames > 3) (window as any).__ready = true;
  requestAnimationFrame(frame);
}
frame();
