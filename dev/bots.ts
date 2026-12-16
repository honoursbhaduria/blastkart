import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { buildArena } from '../src/game/arena';
import { Kart } from '../src/game/kart';
import { BotBrain, type BotWorld } from '../src/game/bot';
import { ITEMS, randomItem } from '../src/game/items';

const host = document.getElementById('game')!;
const statsEl = document.getElementById('stats')!;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xb9c6d2, 120, 320);
new HDRLoader().load('/assets/env/sky_1k.hdr', (tex) => {
  tex.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = tex;
  scene.background = tex;
  scene.environmentIntensity = 0.8;
  scene.backgroundIntensity = 0.9;
});
const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = sc.bottom = -70;
sc.right = sc.top = 70;
sc.near = 1;
sc.far = 200;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
sun.position.set(40, 80, 30);
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x3a3026, 0.35));

const arena = buildArena(renderer);
scene.add(arena.group);

// fake pickups: glowing boxes
const PICKUP_POS = [
  [0, 14], [0, -14], [14, 0], [-14, 0], [-38, -44], [38, 44], [44, -40], [-44, 40], [-52, -8], [52, 8],
];
const pickups = PICKUP_POS.map(([x, z]) => {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 1.8, 1.8),
    new THREE.MeshStandardMaterial({ color: 0x19d3ff, emissive: 0x19d3ff, emissiveIntensity: 2.5 }),
  );
  m.position.set(x, 1, z);
  scene.add(m);
  return { pos: new THREE.Vector3(x, 0, z), active: true, timer: 0, mesh: m };
});

const PAINTS = ['#e53935', '#1e88e5', '#2bb673', '#f2b705', '#8e44ff', '#ff7a1a', '#20c5c5'];
const karts: Kart[] = [];
const brains: BotBrain[] = [];
for (let i = 0; i < 7; i++) {
  const k = new Kart({ body: i % 3, paint: PAINTS[i], helmet: '#f5f6f8', number: 10 + i });
  k.id = i;
  k.isBot = true;
  k.name = `BOT${i}`;
  karts.push(k);
  brains.push(new BotBrain(k, (i % 3) as 0 | 1 | 2));
  scene.add(k.mesh.root);
}
const world: BotWorld = { karts, pickups, arena };

interface Stat { stuck: number; stalled: number; cells: Set<number>; picks: number; shots: number }
let stats: Stat[] = [];
const G = 10;
const cellOf = (x: number, z: number) => {
  const cx = Math.min(G - 1, Math.max(0, Math.floor(((x + arena.half) / (arena.half * 2)) * G)));
  const cz = Math.min(G - 1, Math.max(0, Math.floor(((z + arena.half) / (arena.half * 2)) * G)));
  return cz * G + cx;
};

function resetMatch() {
  karts.forEach((k, i) => {
    const s = arena.spawns[i];
    k.spawn(s.x, s.z, s.yaw);
    k.item = null;
    k.ammo = 0;
    k.score = Math.floor(Math.random() * 3);
  });
  pickups.forEach((p) => ((p.active = true), (p.timer = 0)));
  stats = karts.map(() => ({ stuck: 0, stalled: 0, cells: new Set<number>(), picks: 0, shots: 0 }));
  brains.forEach((b) => ((b.stuckCount = 0), (b.stalledTime = 0), (b.stuckLog = []), (b.backups = 0)));
}

const fireCd = new Map<Kart, number>();
const wasFire = new Map<Kart, boolean>();
function step(dt: number) {
  const SUB = 2;
  for (let i = 0; i < karts.length; i++) {
    const k = karts[i];
    const c = brains[i].think(dt, world);
    for (let s = 0; s < SUB; s++) k.update(dt / SUB, c, arena.boxes, arena.half);
    // fake item use
    const cd = (fireCd.get(k) ?? 0) - dt;
    fireCd.set(k, cd);
    if (c.fire && k.item && k.ammo > 0) {
      const edge = !wasFire.get(k);
      if (k.item === 'blaster' ? cd <= 0 : edge) {
        k.ammo--;
        stats[i].shots++;
        fireCd.set(k, 0.12);
        if (k.item === 'nitro') k.boostTime = 3;
        if (k.item === 'shield') k.shieldTime = 6;
        if (k.ammo <= 0) k.item = null;
      }
    }
    wasFire.set(k, c.fire);
    stats[i].cells.add(cellOf(k.pos.x, k.pos.z));
    for (const p of pickups) {
      if (p.active && !k.item && Math.hypot(p.pos.x - k.pos.x, p.pos.z - k.pos.z) < 2.2) {
        p.active = false;
        p.timer = 5;
        const id = randomItem();
        k.item = id;
        k.ammo = ITEMS[id].ammo;
        stats[i].picks++;
      }
    }
  }
  for (const p of pickups) {
    if (!p.active && (p.timer -= dt) <= 0) p.active = true;
  }
}

function report(label: string, T: number) {
  const lines = [`${label}: ${T}s headless sim, 7 bots`];
  let tot = 0;
  brains.forEach((b, i) => {
    stats[i].stuck = b.stuckCount;
    stats[i].stalled = b.stalledTime;
    tot += b.stuckCount;
    lines.push(
      `${karts[i].name} d${b.difficulty} stuck=${b.stuckCount} backups=${b.backups} stalled=${b.stalledTime.toFixed(1)}s cells=${stats[i].cells.size}/${G * G} picks=${stats[i].picks} shots=${stats[i].shots}`,
    );
  });
  const all = new Set<number>();
  stats.forEach((s) => s.cells.forEach((c) => all.add(c)));
  lines.push(`total stuck=${tot} (${(tot / 7 / (T / 60)).toFixed(2)}/bot/min)  union coverage=${all.size}/${G * G}`);
  return lines.join('\n');
}

// --- headless runs
const results: string[] = [];
const T = 60;
const RUNS = Number(new URLSearchParams(location.search).get('runs') ?? 3);
for (let r = 0; r < RUNS; r++) {
  resetMatch();
  const dt = 1 / 60;
  for (let t = 0; t < T; t += dt) step(dt);
  results.push(report(`run ${r + 1}`, T));
  if (r === 0) results.push(brains.map((b) => b.stuckLog.map((e) => `${b.kart.name} t=${e.t.toFixed(1)} (${e.x.toFixed(0)},${e.z.toFixed(0)}) ${e.why} ${e.state}`).join('\n')).join('\n'));
}
console.log(results.join('\n\n'));
(window as any).__botStats = results;
statsEl.textContent = results[results.length - 1];

// --- live view (continues from the end of the last headless run)
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 600);
camera.position.set(0, 105, 62);
camera.lookAt(0, 0, 4);
window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  step(dt);
  for (const p of pickups) {
    p.mesh.visible = p.active;
    p.mesh.rotation.y += dt * 1.5;
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
