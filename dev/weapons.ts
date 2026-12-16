// Standalone test bench for WeaponSystem + FX. Open /dev/weapons.html
// ?stage=rocket|blaster|mine|pulse|shield|nitro|crates|auto (default auto)
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { buildArena } from '../src/game/arena';
import { Kart } from '../src/game/kart';
import { FX } from '../src/game/fx';
import { WeaponSystem, itemHudInfo } from '../src/game/weapons';
import { ITEMS, type ItemId } from '../src/game/items';
import type { Controls } from '../src/input';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
document.getElementById('game')!.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xb9c6d2, 90, 260);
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
Object.assign(sun.shadow.camera, { left: -40, bottom: -40, right: 40, top: 40, near: 1, far: 160 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x3a3026, 0.35));

const arena = buildArena(renderer);
scene.add(arena.group);

const fx = new FX(scene);
const ws = new WeaponSystem(scene, arena, fx);
const PAINTS = ['#e63b2e', '#1e88e5', '#2bb673', '#f2b705'];
const karts: Kart[] = [];
for (let i = 0; i < 4; i++) {
  const k = new Kart({ body: i % 3, paint: PAINTS[i], helmet: '#f5f6f8', number: 7 + i });
  k.id = i;
  k.name = `K${i}`;
  const s = arena.spawns[i * 2];
  k.spawn(s.x, s.z, s.yaw);
  scene.add(k.mesh.root);
  karts.push(k);
}
ws.karts = karts;
ws.aimKart = karts[0];
const log: string[] = [];
ws.onKill = (a, v, w) => log.push(`${a?.name ?? '-'} killed ${v.name} with ${w}`);
ws.onPickup = (k, it) => log.push(`${k.name} picked ${it}`);

const controls = new Map<Kart, Controls>();
const fire = new Map<Kart, boolean>();
const idle = (): Controls => ({ throttle: 0, steer: 0, drift: false, fire: false });
for (const k of karts) controls.set(k, idle());

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 600);
const camPos = new THREE.Vector3(0, 30, 40);
const camLook = new THREE.Vector3();
let follow: { k: Kart; back: number; up: number; side: number } | null = null;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.25, 0.5, 0.92));
composer.addPass(new OutputPass());

function place(k: Kart, x: number, z: number, yaw: number) {
  k.spawn(x, z, yaw);
  k.invulnTime = 0;
  k.applyVisuals();
}
function give(k: Kart, it: ItemId) {
  ws.giveItem(k, it, false);
  void ITEMS;
}

let script: ((t: number) => void) | null = null;
let stageT = 0;
function stage(name: string) {
  ws.reset();
  fx.clear();
  stageT = 0;
  follow = null;
  for (const k of karts) {
    controls.set(k, idle());
    fire.set(k, false);
    k.hp = 100;
    k.shieldTime = 0;
    k.item = null;
  }
  const [a, b, c, d] = karts;
  switch (name) {
    case 'crates':
      karts.forEach((k, i) => place(k, -8 + i * 5, -14, 0));
      camPos.set(18, 26, -46);
      camLook.set(0, 0, 0);
      break;
    case 'rocket':
      place(a, 12, -8, 0);
      place(b, 15, 14, Math.PI);
      place(c, 8, 18, Math.PI);
      place(d, -12, -14, 0);
      camPos.set(3, 3.2, -4);
      camLook.set(13, 1, 6);
      give(a, 'rocket');
      script = (t) => {
        controls.get(b)!.throttle = 0.4;
        controls.get(b)!.steer = 0.5;
        fire.set(a, t > 0.3 && t < 0.4);
      };
      break;
    case 'blaster':
      place(a, 12, -14, 0);
      place(b, 12.5, 6, Math.PI / 2);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(5.5, 3.6, -20);
      camLook.set(12, 1, 0);
      give(a, 'blaster');
      script = (t) => fire.set(a, t > 0.2);
      break;
    case 'mine':
      place(a, 12, -10, 0);
      place(b, 12, -24, 0);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(3, 5, -18);
      camLook.set(12, 0.5, -10);
      give(a, 'mine');
      script = (t) => {
        controls.get(a)!.throttle = 1;
        fire.set(a, t > 0.1 && t < 0.2);
        if (t > 0.8) controls.get(b)!.throttle = 1;
      };
      break;
    case 'pulse':
      place(a, 12, 0, 0);
      place(b, 16, 3, 1);
      place(c, 9, 4, -1);
      place(d, 13, -4, 2);
      camPos.set(2, 7, -10);
      camLook.set(12, 0.5, 0);
      give(a, 'pulse');
      script = (t) => fire.set(a, t > 0.5 && t < 0.6);
      break;
    case 'shield':
      place(a, 12, -2, 0.4);
      place(b, 12, -18, 0);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(7, 3, 4);
      camLook.set(12, 0.8, -2);
      give(a, 'shield');
      script = (t) => {
        fire.set(a, t > 0.1 && t < 0.2);
        if (t > 0.3 && !b.item && !fire.get(b)) give(b, 'blaster');
        fire.set(b, t > 0.4);
      };
      break;
    case 'mounts': {
      const its: ItemId[] = ['rocket', 'blaster', 'harpoon', 'lance'];
      karts.forEach((k, i) => { place(k, 8.5 + i * 3.4, -6, 0.9); give(k, its[i]); });
      camPos.set(13.6, 2.6, 1.2);
      camLook.set(13.6, 0.5, -6);
      break;
    }
    case 'mounts2': {
      const its: ItemId[] = ['mortar', 'ram', 'slick', 'nitro'];
      karts.forEach((k, i) => { place(k, 8.5 + i * 3.4, -6, Math.PI - 0.9); give(k, its[i]); });
      camPos.set(13.6, 2.6, 1.2);
      camLook.set(13.6, 0.5, -6);
      break;
    }
    case 'harpoon':
      place(a, 12, -10, 0);
      place(b, 13, 10, Math.PI / 2);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(5, 4, -14);
      camLook.set(12.5, 0.6, 2);
      give(a, 'harpoon');
      script = (t) => fire.set(a, t > 0.3 && t < 0.4);
      break;
    case 'harpoon-wall':
      place(a, 12, 8, 0);
      place(b, -13, 10, Math.PI / 2);
      place(c, -10, -10, 0);
      place(d, -12, -14, 0);
      camPos.set(4, 5, 6);
      camLook.set(12, 0.6, 18);
      give(a, 'harpoon');
      script = (t) => { controls.get(a)!.throttle = 0.6; fire.set(a, t > 0.3 && t < 0.4); };
      break;
    case 'slick':
      place(a, 12, -4, 0);
      place(b, 12, -20, 0);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(4, 5, -16);
      camLook.set(12, 0.3, -8);
      give(a, 'slick');
      script = (t) => {
        controls.get(a)!.throttle = 0.6;
        fire.set(a, t > 0.1 && t < 0.2);
        controls.get(b)!.throttle = t > 0.5 ? 1 : 0;
      };
      break;
    case 'slick-fire':
      place(a, 12, -4, 0);
      place(b, 14.5, -24, 0);
      place(c, 14.6, -7, Math.PI / 2);
      place(d, -12, -14, 0);
      camPos.set(4, 5, -17);
      camLook.set(12, 0.3, -8);
      give(a, 'slick');
      script = (t) => {
        controls.get(a)!.throttle = 0.6;
        fire.set(a, t > 0.1 && t < 0.2);
        if (t > 0.6 && t < 0.7) { give(b, 'rocket'); }
        fire.set(b, t > 0.8 && t < 0.9);
      };
      break;
    case 'lance':
      place(a, 12, -12, 0);
      place(b, 12.5, 4, Math.PI / 2);
      place(c, 11.5, 14, Math.PI / 2);
      place(d, -12, -14, 0);
      camPos.set(5, 4, -16);
      camLook.set(12.5, 0.6, 2);
      give(a, 'lance');
      script = (t) => fire.set(a, t > 0.2 && t < 0.85);
      break;
    case 'mortar':
      place(a, 12, -14, 0);
      place(b, 12.5, 6, 0);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(4, 6, -6);
      camLook.set(12.5, 0.6, 8);
      give(a, 'mortar');
      script = (t) => { controls.get(b)!.throttle = 0.5; fire.set(a, t > 0.2 && t < 0.3); };
      break;
    case 'ram':
      place(a, 12, -14, 0);
      place(b, 12.2, 2, Math.PI / 2);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      camPos.set(5, 3.5, -4);
      camLook.set(12.5, 0.6, 0);
      give(a, 'ram');
      script = (t) => { controls.get(a)!.throttle = 1; fire.set(a, t > 0.1 && t < 0.2); };
      break;
    case 'roll':
      place(a, 12, -6, 0.5);
      camPos.set(15, 3, -1.5);
      camLook.set(12, 0.6, -6);
      ws.giveItem(a, 'rocket', true);
      break;
    case 'nitro':
      place(a, -36, -10, 0);
      place(b, 12, -18, 0);
      place(c, -10, 10, 0);
      place(d, -12, -14, 0);
      give(a, 'nitro');
      follow = { k: a, back: 5.5, up: 2.2, side: 1.5 };
      script = (t) => {
        const ca = controls.get(a)!;
        ca.throttle = 1;
        fire.set(a, t > 0.8 && t < 0.9);
        ca.steer = t > 1.2 ? 1 : 0;
        ca.drift = t > 1.2;
      };
      break;
    default: // auto: everyone drives around and fires whatever they hold
      karts.forEach((k, i) => {
        const s = arena.spawns[i * 2];
        place(k, s.x, s.z, s.yaw);
      });
      camPos.set(0, 55, -70);
      camLook.set(0, 0, 0);
      script = (t) => {
        karts.forEach((k, i) => {
          const c = controls.get(k)!;
          c.throttle = 1;
          c.steer = Math.sin(t * 0.7 + i * 1.3) * 0.8;
          c.drift = Math.sin(t * 0.5 + i) > 0.6;
          if (!k.item && Math.random() < 0.01) give(k, (Object.keys(ITEMS) as ItemId[])[Math.floor(Math.random() * Object.keys(ITEMS).length)]);
          fire.set(k, Math.random() < 0.3);
        });
      };
  }
}

const logEl = document.getElementById('log')!;
let timeScale = 1;
(window as any).__dev = { stage, ws, fx, karts, setTimeScale: (s: number) => (timeScale = s), get t() { return stageT; } };
stage(new URLSearchParams(location.search).get('stage') ?? 'auto');

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30) * timeScale;
  stageT += dt;
  script?.(stageT);
  for (const k of karts) {
    if (!k.alive) continue;
    const steps = Math.ceil(dt / (1 / 120));
    for (let i = 0; i < steps; i++) k.update(dt / steps, controls.get(k)!, arena.boxes, arena.half);
  }
  ws.update(dt, fire);
  fx.update(dt);
  if (follow) {
    const k = follow.k;
    const f = k.forward();
    const t = new THREE.Vector3(k.pos.x - f.x * follow.back + f.y * follow.side, follow.up, k.pos.z - f.y * follow.back - f.x * follow.side);
    camPos.lerp(t, 1 - Math.exp(-dt * 6));
    camLook.set(k.pos.x + f.x * 3, 0.8, k.pos.z + f.y * 3);
  }
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  sun.position.set(camLook.x + 30, 55, camLook.z + 20);
  sun.target.position.copy(camLook);
  const st = fx.stats();
  logEl.textContent =
    karts.map((k) => `${k.name} hp ${Math.max(0, Math.round(k.hp))} ${k.alive ? '' : 'DEAD'} ${JSON.stringify(itemHudInfo(k))} k${k.kills}/d${k.deaths}`).join('\n') +
    `\nparticles glow ${st.glow} smoke ${st.smoke}\n` + log.slice(-4).join('\n');
  composer.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
