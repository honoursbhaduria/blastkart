import * as THREE from 'three';
import type { Arena, Box } from '../arena';
import type { MapDef } from './types';
import {
  Batcher,
  canvasTex,
  jerseyGeometry,
  chevronTex,
  containerGeometry,
  containerLivery,
  paintNoise,
  pbr,
  puffTexture,
  rng,
  rot4,
  skyDome,
  solid,
  worldUV,
  xform,
  yawToCentre,
} from './common';

/*
 * IRON FOUNDRY — steel works yard at sunset.
 * Layout (half = 76): a converter plinth in the middle pouring into a ladle, two molten-metal pools
 * east/west under an overhead pipe bridge, two long conveyors north/south, steel-coil clusters on the
 * inner diagonals, I-beam stacks forming outer cover lanes and heavy machinery blocks in the corners.
 * Mirror-symmetric on both axes.
 */

const HALF = 76;
/** Layout scale vs the original 60 m half-size: obstacles are spread out by this factor, not scaled. */
const LS = 1.27;
/** Backdrop structures move out by the growth of the half-size. */
const BG = HALF - 60;
const SUN_DIR: [number, number, number] = [-0.38, 0.33, -0.86];

const SPAWNS: { x: number; z: number; yaw: number }[] = [];
for (const [x, z] of [
  [0, 52], [0, -52], [52, 0], [-52, 0],
  [52, 20], [52, -20], [-52, 20], [-52, -20],
  [20, 52], [-20, 52], [20, -52], [-20, -52],
  [12, 40], [-12, -40], [-12, 40], [12, -40],
] as [number, number][])
  SPAWNS.push({ x: x * LS, z: z * LS, yaw: yawToCentre(x, z) });

const PICKUPS: [number, number][] = [
  [0, 18], [0, -18], [18, 0], [-18, 0],
  [20, 28], [-20, 28], [20, -28], [-20, -28],
  [32, 14], [-32, 14], [32, -14], [-32, -14],
  [0, 40], [0, -40],
  [54, 54], [-54, 54], [54, -54], [-54, -54],
].map(([x, z]) => [Math.round(x * LS), Math.round(z * LS)] as [number, number]);

// ---- animated state
let lavaTex: THREE.Texture[] = [];
let lavaMat: THREE.MeshBasicMaterial | null = null;
let pourMat: THREE.MeshBasicMaterial | null = null;
let beltTex: THREE.Texture | null = null;
let glowLights: THREE.PointLight[] = [];
let slabs: { mesh: THREE.InstancedMesh; items: { x: number; z: number; dir: number }[] } | null = null;
let smoke: { sprite: THREE.Sprite; base: THREE.Vector3; phase: number; speed: number; drift: THREE.Vector2; maxS: number }[] = [];

/* ------------------------------------------------------------------ textures */

function corrugatedTexture(base: string, seed: number) {
  const r = rng(seed);
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      const gr = g.createLinearGradient(x, 0, x + 16, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.28)');
      gr.addColorStop(0.45, 'rgba(255,255,255,0.12)');
      gr.addColorStop(1, 'rgba(0,0,0,0.28)');
      g.fillStyle = gr;
      g.fillRect(x, 0, 16, h);
    }
    // rust streaks
    for (let i = 0; i < 90; i++) {
      const x = r() * w;
      const y = r() * h * 0.7;
      const len = 30 + r() * 220;
      const gr = g.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, `rgba(${110 + r() * 50},${45 + r() * 20},15,${0.25 + r() * 0.4})`);
      gr.addColorStop(1, 'rgba(90,40,10,0)');
      g.fillStyle = gr;
      g.fillRect(x, y, 2 + r() * 6, len);
    }
    paintNoise(g, w, h, r, ['#3a2414', '#6b3d1c', '#222'], 300, 2, 14, 0.18);
  });
}

function lavaTexture() {
  const r = rng(99);
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#ff7a10';
    g.fillRect(0, 0, w, h);
    paintNoise(g, w, h, r, ['#ffd23a', '#fff0a0', '#ffb020'], 260, 6, 30, 0.6);
    // dark crust plates
    paintNoise(g, w, h, r, ['#2a0a02', '#3d1204', '#1a0602'], 160, 8, 40, 0.75);
    // glowing cracks
    g.strokeStyle = 'rgba(255,220,120,0.85)';
    g.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      let x = r() * w;
      let y = r() * h;
      g.beginPath();
      g.moveTo(x, y);
      for (let j = 0; j < 6; j++) {
        x += (r() - 0.5) * 40;
        y += (r() - 0.5) * 40;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  });
}

function beltTexture() {
  return canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = '#1c1c1d';
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) {
      g.fillStyle = '#2d2d2f';
      g.fillRect(0, y, w, 6);
      g.fillStyle = '#0d0d0d';
      g.fillRect(0, y + 6, w, 2);
    }
    g.fillStyle = 'rgba(120,80,50,0.25)';
    for (let i = 0; i < 80; i++) g.fillRect(Math.random() * w, Math.random() * h, 3, 3);
  });
}

function hazardTexture() {
  return canvasTex(128, 32, (g, w, h) => {
    g.fillStyle = '#e0a800';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#17171a';
    for (let x = -32; x < w + 32; x += 32) {
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + 16, 0);
      g.lineTo(x + 32, 0);
      g.lineTo(x + 16, h);
      g.fill();
    }
    g.fillStyle = 'rgba(60,40,20,0.25)';
    for (let i = 0; i < 300; i++) g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  });
}

function signTexture(text: string, sub: string) {
  return canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = '#1e2a33';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c9ccd0';
    g.lineWidth = 10;
    g.strokeRect(12, 12, w - 24, h - 24);
    g.fillStyle = '#e8e6e0';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 110px Arial Black, Arial, sans-serif';
    g.fillText(text, w / 2, h * 0.42, w - 80);
    g.font = 'bold 40px Arial, sans-serif';
    g.fillStyle = '#ff8a3a';
    g.fillText(sub, w / 2, h * 0.8);
    // weathering
    const r = rng(5);
    paintNoise(g, w, h, r, ['#5a3a1a', '#000'], 120, 2, 18, 0.2);
  });
}

function floorDecal() {
  const r = rng(17);
  const S = 2048;
  const k = S / (HALF * 2);
  const P = (v: number) => (v + HALF) * k;
  return canvasTex(
    S,
    S,
    (g) => {
      g.clearRect(0, 0, S, S);
      // broad dirt/soot variation
      paintNoise(g, S, S, r, ['#1a140f', '#2b2018', '#0b0908'], 500, 4 * k, 14 * k, 0.1);
      // rust stains
      paintNoise(g, S, S, r, ['#6a3010', '#7d4018', '#4a2008'], 220, 1 * k, 5 * k, 0.12);
      // oil puddles
      paintNoise(g, S, S, r, ['#050403'], 120, 0.4 * k, 1.8 * k, 0.35);
      // scorch around the pools and plinth
      for (const [x, z, rad] of [
        [32 * LS, 0, 11],
        [-32 * LS, 0, 11],
        [0, 0, 13],
      ]) {
        const gr = g.createRadialGradient(P(x), P(z), 0, P(x), P(z), rad * k);
        gr.addColorStop(0, 'rgba(10,6,4,0.75)');
        gr.addColorStop(1, 'rgba(10,6,4,0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, S, S);
      }
      // yellow safety walkway lines (loop round the yard)
      g.strokeStyle = 'rgba(225,175,20,0.85)';
      g.lineWidth = 0.25 * k;
      for (const off of [49 * LS, 49 * LS + 1.2]) g.strokeRect(P(-off), P(-off), off * 2 * k, off * 2 * k);
      for (const off of [10.5, 11.7]) g.strokeRect(P(-off), P(-off), off * 2 * k, off * 2 * k);
      // hatched keep-out zones round obstacles
      const hatch = (x0: number, z0: number, x1: number, z1: number) => {
        g.save();
        g.beginPath();
        g.rect(P(x0), P(z0), (x1 - x0) * k, (z1 - z0) * k);
        g.clip();
        g.strokeStyle = 'rgba(225,175,20,0.7)';
        g.lineWidth = 0.4 * k;
        for (let i = -60; i < 60; i++) {
          g.beginPath();
          g.moveTo(P(x0 + i * 1.4), P(z0));
          g.lineTo(P(x0 + i * 1.4 + (z1 - z0)), P(z1));
          g.stroke();
        }
        g.restore();
      };
      for (const s of [-1, 1]) {
        const px = 32 * LS, cz = 28 * LS;
        hatch(s > 0 ? px - 6.5 : -px - 6.5, -5.5, s > 0 ? px + 6.5 : -px + 6.5, 5.5);
        hatch(-15.5, s > 0 ? cz - 3 : -cz - 3, 15.5, s > 0 ? cz + 3 : -cz + 3);
      }
      // red keep-out around molten pools
      for (const sx of [-1, 1]) {
        g.strokeStyle = 'rgba(190,30,20,0.85)';
        g.lineWidth = 0.5 * k;
        g.strokeRect(P(sx * 32 * LS - 7), P(-6), 14 * k, 12 * k);
      }
      // green pedestrian walkways (outer ring between the yellow lines)
      g.fillStyle = 'rgba(40,120,70,0.55)';
      for (let q = 0; q < 4; q++) {
        g.save();
        g.translate(S / 2, S / 2);
        g.rotate((q * Math.PI) / 2);
        g.translate(-S / 2, -S / 2);
        g.fillRect(P(-49 * LS), P(49 * LS), 98 * LS * k, 1.2 * k);
        g.restore();
      }
      // teal machinery bays in corners, blue coil bays
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          g.fillStyle = 'rgba(30,130,135,0.45)';
          g.fillRect(P(sx * 46 * LS - 6), P(sz * 46 * LS - 6), 12 * k, 12 * k);
          g.fillStyle = 'rgba(40,80,160,0.4)';
          g.fillRect(P(sx * 16 * LS - 3.5), P(sz * 14 * LS - 3.5), 7 * k, 7 * k);
        }
      // painted bay numbers
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `900 ${3 * k}px Arial Black, Arial, sans-serif`;
      g.fillStyle = 'rgba(230,225,210,0.38)';
      const bays: [number, number, string][] = [
        [0, 46 * LS, 'BAY 1'],
        [0, -46 * LS, 'BAY 3'],
        [46 * LS, 8, 'BAY 2'],
        [-46 * LS, 8, 'BAY 4'],
      ];
      for (const [x, z, t] of bays) g.fillText(t, P(x), P(z));
      // tyre marks
      g.lineCap = 'round';
      for (let i = 0; i < 50; i++) {
        const cx = P((r() - 0.5) * HALF * 1.8);
        const cy = P((r() - 0.5) * HALF * 1.8);
        const rad = (5 + r() * 18) * k;
        const a0 = r() * Math.PI * 2;
        g.strokeStyle = `rgba(5,5,5,${0.15 + r() * 0.2})`;
        g.lineWidth = 0.22 * k;
        for (const off of [-0.55, 0.55]) {
          g.beginPath();
          g.arc(cx, cy, rad + off * k, a0, a0 + 0.5 + r());
          g.stroke();
        }
      }
    },
    { wrap: false, aniso: 16 },
  );
}

function sunsetSky(g: CanvasRenderingContext2D, w: number, h: number) {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#1d2742');
  gr.addColorStop(0.25, '#3d3f5e');
  gr.addColorStop(0.4, '#9a5d58');
  gr.addColorStop(0.47, '#f08a3c');
  gr.addColorStop(0.5, '#ffb35a');
  gr.addColorStop(0.53, '#4a3226');
  gr.addColorStop(1, '#1a130f');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  // sun position on the equirect sphere (see SphereGeometry param: x=-cos(u)sin(v), z=sin(u)sin(v))
  const d = new THREE.Vector3(...SUN_DIR).normalize();
  let phi = Math.atan2(d.z, -d.x);
  if (phi < 0) phi += Math.PI * 2;
  const u = (phi / (Math.PI * 2)) * w;
  const v = (0.5 - Math.asin(d.y) / Math.PI) * h;
  for (const ox of [-w, 0, w]) {
    const glow = g.createRadialGradient(u + ox, v, 0, u + ox, v, w * 0.22);
    glow.addColorStop(0, 'rgba(255,200,120,0.9)');
    glow.addColorStop(0.08, 'rgba(255,170,80,0.6)');
    glow.addColorStop(0.4, 'rgba(255,120,50,0.18)');
    glow.addColorStop(1, 'rgba(255,100,40,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffe2a8';
    g.beginPath();
    g.ellipse(u + ox, v, 7, 7, 0, 0, Math.PI * 2);
    g.fill();
  }
  // streaky clouds
  const r = rng(8);
  for (let i = 0; i < 60; i++) {
    const y = h * (0.18 + r() * 0.28);
    const x = r() * w;
    const cw = 80 + r() * 320;
    const glowy = Math.abs(x - u) < w * 0.15;
    g.fillStyle = glowy ? `rgba(255,170,110,${0.15 + r() * 0.2})` : `rgba(70,55,80,${0.2 + r() * 0.25})`;
    g.beginPath();
    g.ellipse(x, y, cw, 3 + r() * 6, 0, 0, Math.PI * 2);
    g.fill();
  }
}

/* ------------------------------------------------------------------ build */

function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const group = new THREE.Group();
  group.name = 'foundry';
  const boxes: Box[] = [];
  const B = new Batcher();
  const r = rng(1234);
  lavaTex = [];
  glowLights = [];
  smoke = [];

  // ---- materials
  const floor = pbr('concrete_floor_worn_001', { aniso, color: 0xb8afa4 });
  const concrete = pbr('concrete_floor_worn_001', { aniso, color: 0xcfc8bd });
  const outerFloor = pbr('asphalt_02', { aniso, color: 0x8a8078 });
  const rust = pbr('rusty_metal_02', { aniso, metalness: 0.55, color: 0xd8c8b8 });
  const rustDark = pbr('rusty_metal_02', { aniso, metalness: 0.5, color: 0x7a6a60 });
  const paintedSteel = pbr('rusty_metal_02', { aniso, metalness: 0.35, color: 0x38b4c8, roughness: 0.8 }); // teal machinery paint over rust
  const primer = pbr('rusty_metal_02', { aniso, metalness: 0.3, color: 0xc0503a, roughness: 0.85 }); // red-oxide primer
  const yellowSteel = new THREE.MeshStandardMaterial({ color: 0xd9a514, metalness: 0.35, roughness: 0.55 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6d7075, metalness: 0.85, roughness: 0.42 });
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x2c2b2a, metalness: 0.75, roughness: 0.55 });
  const beamMat = primer;
  const timber = new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.9 });
  const strapMat = new THREE.MeshStandardMaterial({ color: 0xd02a1a, roughness: 0.5, metalness: 0.3 });
  const blueSteel = new THREE.MeshStandardMaterial({ color: 0x7f93a8, metalness: 0.9, roughness: 0.28 });
  const plinthMat = pbr('concrete_floor_worn_001', { aniso, color: 0xe0b030 });
  const barrierMat = new THREE.MeshStandardMaterial({ map: chevronTex('#e3ad12', '#17171a', 61), normalMap: pbr('concrete_floor_worn_001').normalMap, roughness: 0.6 });
  const shedWall = new THREE.MeshStandardMaterial({
    map: corrugatedTexture('#5e6a70', 3),
    normalMap: pbr('rusty_metal_02').normalMap,
    metalness: 0.45,
    roughness: 0.7,
  });
  const shedWall2 = new THREE.MeshStandardMaterial({ map: corrugatedTexture('#7a4a30', 4), metalness: 0.4, roughness: 0.75 });
  const hazard = new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.6 });
  const silhouette = new THREE.MeshStandardMaterial({ color: 0x2b2522, metalness: 0.5, roughness: 0.7 });
  const brick = new THREE.MeshStandardMaterial({ color: 0x5a3426, roughness: 0.9 });
  const hotGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.42, 0.1).multiplyScalar(3.2) });
  const windowGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.6, 0.25).multiplyScalar(1.7) });
  const redLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.12, 0.05).multiplyScalar(3) });
  const lt = lavaTexture();
  lt.repeat.set(1.5, 1.5);
  lavaTex.push(lt);
  lavaMat = new THREE.MeshBasicMaterial({ map: lt, color: new THREE.Color(2.4, 2.4, 2.4) });
  pourMat = new THREE.MeshBasicMaterial({ map: lt, color: new THREE.Color(3, 2.6, 2.2) });
  beltTex = beltTexture();
  const beltMat = new THREE.MeshStandardMaterial({ map: beltTex, roughness: 0.85 });

  // ---- ground
  {
    const g = new THREE.PlaneGeometry(HALF * 2 + 2, HALF * 2 + 2).rotateX(-Math.PI / 2);
    worldUV(g, 4.5);
    B.add(g, floor);
    const o = new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2).translate(0, -0.03, 0);
    worldUV(o, 6);
    B.add(o, outerFloor);
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: floorDecal(), transparent: true, roughness: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    decal.position.y = 0.012;
    decal.receiveShadow = true;
    group.add(decal);
    // embedded rail tracks crossing the yard (flush, decorative)
    for (const x of [-46.5 * LS, -45 * LS, 45 * LS, 46.5 * LS]) B.box(steel, x, 0.03, 0, 0.12, 0.06, HALF * 2 + 40);
    for (let z = -HALF - 18; z < HALF + 18; z += 1.1)
      for (const s of [-1, 1]) B.box(darkSteel, s * 45.75, 0.015, z, 2.6, 0.03, 0.25);
  }

  // ---- perimeter: concrete jersey barrier + yellow guardrail
  {
    const L = HALF * 2 + 2.2;
    const jersey = jerseyGeometry(L, 1.0, 1.0);
    for (let k = 0; k < 4; k++) {
      const pre = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2);
      B.add(jersey, barrierMat, pre.clone().multiply(xform(0, 0, HALF + 0.5)), { uv: 1.6 });
      B.box(hazard, 0, 1.02, HALF + 0.5, L, 0.06, 0.28, { pre, luv: 1.2 });
      for (let x = -L / 2; x <= L / 2; x += 3) B.box(yellowSteel, x, 1.4, HALF + 1.4, 0.12, 2.8, 0.12, { pre });
      B.box(yellowSteel, 0, 2.6, HALF + 1.4, L, 0.3, 0.08, { pre });
      B.box(yellowSteel, 0, 1.8, HALF + 1.4, L, 0.3, 0.08, { pre });
    }
  }

  // ---- central converter plinth
  {
    solid(boxes, 0, 0, 14, 14);
    B.box(plinthMat, 0, 0.6, 0, 14, 1.2, 14, { uv: 2.5, cast: true });
    for (let k = 0; k < 4; k++) B.box(hazard, 0, 1.23, 6.85, 14, 0.06, 0.3, { pre: new THREE.Matrix4().makeRotationY((k * Math.PI) / 2), luv: 1.2 });
    // trunnion stands
    for (const s of [-1, 1]) {
      B.box(rust, s * 5.2, 5, 0, 1.4, 7.6, 2.6, { cast: true, uv: 2 });
      B.box(darkSteel, s * 4.2, 7.5, 0, 0.8, 1.6, 1.6, { cast: true });
    }
    // tilted converter vessel
    const vessel = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -3.6),
        new THREE.Vector2(2.6, -3.5),
        new THREE.Vector2(3.6, -2.6),
        new THREE.Vector2(3.7, 1.5),
        new THREE.Vector2(2.4, 3.3),
        new THREE.Vector2(1.6, 3.6),
        new THREE.Vector2(1.5, 3.4),
      ],
      28,
    );
    const vm = xform(0, 7.5, 0, 0, 0, -0.75);
    B.add(vessel, rust, vm, { cast: true, uv: 2.5 });
    B.add(new THREE.TorusGeometry(3.72, 0.22, 8, 28).rotateX(Math.PI / 2), darkSteel, vm.clone().multiply(xform(0, 0.4, 0)), { cast: true });
    B.add(new THREE.TorusGeometry(3.72, 0.22, 8, 28).rotateX(Math.PI / 2), darkSteel, vm.clone().multiply(xform(0, -1.6, 0)));
    // glowing mouth
    B.add(new THREE.CircleGeometry(1.45, 20).rotateX(-Math.PI / 2), hotGlow, vm.clone().multiply(xform(0, 3.45, 0)));
    // pour stream into ladle
    const mouth = new THREE.Vector3(0, 3.5, 0).applyMatrix4(vm);
    const ladle = new THREE.Vector3(mouth.x + 0.6, 1.2, 0);
    B.add(new THREE.CylinderGeometry(0.22, 0.34, mouth.y - 3.6, 10, 1, true), pourMat, xform(ladle.x, (mouth.y + 3.6) / 2, 0));
    B.add(new THREE.CylinderGeometry(2.0, 1.7, 2.6, 20, 1, true), rustDark, xform(ladle.x, 2.5, 0), { cast: true, uv: 2 });
    B.add(new THREE.CylinderGeometry(1.95, 1.95, 0.1, 20), pourMat, xform(ladle.x, 3.5, 0));
    B.add(new THREE.TorusGeometry(2.0, 0.12, 6, 20).rotateX(Math.PI / 2), darkSteel, xform(ladle.x, 3.8, 0));
    // fume hood + duct up
    B.box(rustDark, -1.5, 14.5, 0, 6, 1.4, 5, { cast: true, uv: 2 });
    B.add(new THREE.CylinderGeometry(1.2, 1.4, 22, 14), rust, xform(-1.5, 26, 0), { uv: 2 });
    B.add(new THREE.CylinderGeometry(1.5, 1.5, 0.6, 14), darkSteel, xform(-1.5, 37.2, 0));
    B.box(redLight, -1.5, 37.7, 0, 0.35, 0.35, 0.35);
    // control pulpit
    B.box(paintedSteel, 4.5, 2.2, 5, 3.2, 2.0, 2.4, { cast: true, uv: 2 });
    B.box(windowGlow, 4.5, 2.6, 3.78, 2.6, 0.8, 0.05);
    const glow = new THREE.PointLight(0xff7a2a, 260, 34, 1.6);
    glow.position.set(ladle.x, 5, 0);
    group.add(glow);
    glowLights.push(glow);
  }

  // ---- molten pools (obstacles)
  for (const s of [-1, 1]) {
    const cx = s * 32 * LS;
    solid(boxes, cx, 0, 10, 8);
    // rim: steel + refractory brick
    for (const [x, z, sx, sz] of [
      [cx, 3.6, 10, 0.8],
      [cx, -3.6, 10, 0.8],
      [cx - 4.6, 0, 0.8, 8],
      [cx + 4.6, 0, 0.8, 8],
    ])
      B.box(brick, x, 0.45, z, sx, 0.9, sz, { cast: true });
    B.box(darkSteel, cx, 0.92, 3.6, 10.1, 0.08, 0.9);
    B.box(darkSteel, cx, 0.92, -3.6, 10.1, 0.08, 0.9);
    const lava = new THREE.PlaneGeometry(8.4, 6.4).rotateX(-Math.PI / 2);
    B.add(lava, lavaMat, xform(cx, 0.5, 0));
    const l = new THREE.PointLight(0xff6a1a, 200, 28, 1.6);
    l.position.set(cx, 2.2, 0);
    group.add(l);
    glowLights.push(l);
    // warning posts
    for (const z of [-4.6, 4.6]) for (const dx of [-4.6, 4.6]) {
      B.box(yellowSteel, cx + dx, 1.4, z * 0.8, 0.14, 1.0, 0.14);
    }
  }

  // ---- overhead pipe bridge along x at z=0 (columns sit on plinth / pool rims)
  {
    const y = 9;
    const PX = 32 * LS; // pool centres
    const EX = HALF + 3; // end columns just outside the arena wall
    const cols = [-EX, -PX, -6, 6, PX, EX];
    for (const x of cols)
      for (const z of [-1.6, 1.6]) {
        const base = Math.abs(x) === 6 ? 1.2 : Math.abs(x) === PX ? 0.9 : 0;
        B.box(yellowSteel, x, (y + base) / 2, z * (Math.abs(x) === PX ? 2.25 : 1), 0.45, y - base, 0.45, { cast: true });
      }
    for (const z of [-1.6, 1.6]) {
      B.box(yellowSteel, 0, y, z, EX * 2 + 2, 0.5, 0.35, { cast: true });
      B.box(yellowSteel, 0, y + 2, z, EX * 2 + 2, 0.3, 0.3, { cast: true });
      for (let x = -EX; x <= EX; x += 3) {
        B.box(yellowSteel, x, y + 1, z, 0.15, 2, 0.15);
        B.box(yellowSteel, x + 1.5, y + 1, z, 0.12, 2.5, 0.12, { rz: 0.64 * (Math.round(x / 3) % 2 ? 1 : -1) });
      }
    }
    for (let x = -EX; x <= EX; x += 3) B.box(yellowSteel, x, y, 0, 0.2, 0.2, 3.2);
    // pipes
    const pipe = new THREE.CylinderGeometry(0.4, 0.4, EX * 2 + 4, 12).rotateZ(Math.PI / 2);
    B.add(pipe, rust, xform(0, y + 0.65, -0.8), { cast: true, uv: 2 });
    B.add(new THREE.CylinderGeometry(0.28, 0.28, EX * 2 + 4, 10).rotateZ(Math.PI / 2), paintedSteel, xform(0, y + 0.55, 0.3), { uv: 2 });
    B.add(new THREE.CylinderGeometry(0.18, 0.18, EX * 2 + 4, 8).rotateZ(Math.PI / 2), steel, xform(0, y + 0.45, 1.0));
    // pipe flanges
    for (let x = -HALF; x <= HALF; x += 6) B.add(new THREE.CylinderGeometry(0.5, 0.5, 0.18, 12).rotateZ(Math.PI / 2), darkSteel, xform(x, y + 0.65, -0.8));
    // signage on the bridge
    const sign = new THREE.MeshStandardMaterial({ map: signTexture('IRONHOLD WORKS', 'MELT SHOP  •  NO 4 CONVERTER'), roughness: 0.7, emissive: 0xffffff, emissiveIntensity: 0.15 });
    sign.emissiveMap = sign.map;
    for (const s of [-1, 1]) B.add(new THREE.PlaneGeometry(12, 3).rotateY(s > 0 ? 0 : Math.PI), sign, xform(0, y + 1.1, s * 1.85));
  }

  // ---- conveyors (north & south)
  {
    const slabItems: { x: number; z: number; dir: number }[] = [];
    for (const s of [-1, 1]) {
      const cz = s * 28 * LS;
      solid(boxes, 0, cz, 28.4, 3.2);
      // drive-motor housing sticks out past the belt end: give it a collider (karts used to clip into it)
      solid(boxes, s * 15.2, cz + 1.0, 1.7, 1.3);
      // frame
      for (const z of [-1.4, 1.4]) B.box(yellowSteel, 0, 1.45, cz + z, 28.4, 0.35, 0.18, { cast: true });
      for (let x = -13.6; x <= 13.7; x += 3.4)
        for (const z of [-1.3, 1.3]) B.box(darkSteel, x, 0.7, cz + z, 0.25, 1.4, 0.25, { cast: true });
      for (let x = -13.6; x <= 13.7; x += 1.7) B.box(darkSteel, x, 0.35, cz, 0.12, 0.12, 2.6);
      // belt surface + rollers
      const belt = new THREE.PlaneGeometry(2.4, 28).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
      B.add(belt, beltMat, xform(0, 1.55, cz));
      B.box(darkSteel, 0, 1.4, cz, 28, 0.22, 2.4);
      for (const ex of [-14, 14]) B.add(new THREE.CylinderGeometry(0.4, 0.4, 2.5, 14).rotateX(Math.PI / 2), steel, xform(ex, 1.35, cz));
      // drive motor housing
      B.box(paintedSteel, s * 15.2, 0.9, cz + 1.0, 1.6, 1.8, 1.2, { cast: true, uv: 1.5 });
      // hood segment on one half
      B.box(paintedSteel, s * 6, 2.6, cz, 10, 0.12, 3.0, { cast: true, uv: 2 });
      for (const x of [s * 1.2, s * 10.8]) for (const z of [-1.45, 1.45]) B.box(yellowSteel, x, 2.05, cz + z, 0.14, 1.1, 0.14);
      for (let i = 0; i < 6; i++) slabItems.push({ x: -14 + (i * 28) / 6 + r() * 2, z: cz, dir: s });
    }
    const slabMat = new THREE.MeshBasicMaterial({ map: lavaTex[0], color: new THREE.Color(1.8, 1.4, 1.2) });
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.3, 1.6), slabMat, slabItems.length);
    inst.frustumCulled = false;
    group.add(inst);
    slabs = { mesh: inst, items: slabItems };
    placeSlabs();
  }

  // ---- steel coil clusters (inner diagonals)
  {
    const coil = new THREE.LatheGeometry(
      [new THREE.Vector2(0.45, -0.75), new THREE.Vector2(0.95, -0.75), new THREE.Vector2(1.0, -0.7), new THREE.Vector2(1.0, 0.7), new THREE.Vector2(0.95, 0.75), new THREE.Vector2(0.45, 0.75), new THREE.Vector2(0.45, -0.75)],
      24,
    ).rotateX(Math.PI / 2);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const cx = sx * 16 * LS;
        const cz = sz * 14 * LS;
        solid(boxes, cx, cz, 4, 4);
        B.box(paintedSteel, cx, 0.12, cz, 4.0, 0.24, 4.0, { uv: 1.5 });
        for (const [dx, dy, dz] of [
          [-0.95, 1.24, -1.05],
          [0.95, 1.24, -1.05],
          [-0.95, 1.24, 0.75],
          [0.95, 1.24, 0.75],
          [0, 2.9, -0.15],
        ])
        {
          B.add(coil, (dx + dz) % 2 ? blueSteel : steel, xform(cx + dx, dy, cz + dz), { cast: true });
          B.box(strapMat, cx + dx, dy, cz + dz, 0.08, 2.04, 1.6);
        }
      }
  }

  // ---- I-beam stacks
  {
    const ibeam = (len: number) => {
      const s = new THREE.Shape();
      const w = 0.45;
      const h = 0.6;
      const t = 0.06;
      s.moveTo(-w / 2, 0);
      s.lineTo(w / 2, 0);
      s.lineTo(w / 2, t);
      s.lineTo(t / 2, t);
      s.lineTo(t / 2, h - t);
      s.lineTo(w / 2, h - t);
      s.lineTo(w / 2, h);
      s.lineTo(-w / 2, h);
      s.lineTo(-w / 2, h - t);
      s.lineTo(-t / 2, h - t);
      s.lineTo(-t / 2, t);
      s.lineTo(-w / 2, t);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
      g.translate(0, 0, -len / 2);
      return g;
    };
    const beam = ibeam(10);
    const addStack = (cx: number, cz: number, alongX: boolean) => {
      solid(boxes, cx, cz, alongX ? 10 : 3.4, alongX ? 3.4 : 10);
      const ry = alongX ? Math.PI / 2 : 0;
      const pre = xform(cx, 0, cz, 0, ry, 0);
      // timber dunnage
      for (const z of [-3.8, 0, 3.8]) B.box(timber, 0, 0.12, z, 3.4, 0.24, 0.3, { pre });
      const layers = [6, 5, 5, 4];
      layers.forEach((n, li) => {
        for (let i = 0; i < n; i++) {
          const x = (i - (n - 1) / 2) * 0.55;
          B.add(beam, beamMat, pre.clone().multiply(xform(x, 0.24 + li * 0.62, (r() - 0.5) * 0.4)), { cast: true });
        }
        if (li < layers.length - 1) for (const z of [-3.2, 3.2]) B.box(timber, 0, 0.24 + li * 0.62 + 0.61, z, 3.3, 0.06, 0.2, { pre });
      });
    };
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addStack(sx * 27 * LS, sz * 42 * LS, true);
    void addStack;
  }

  // ---- painted shipping containers (east / west cover lanes)
  {
    const liveries = [
      containerLivery('#1d7f86', '#f2f2ee', 'TRANSMARE', 'TMRU 204518 3', 1),
      containerLivery('#9a2e1c', '#f2f2ee', 'KORVAK LINES', 'KVKU 771032 6', 2),
      containerLivery('#e0a514', '#1a1a1a', 'OSTRA', 'OSTU 559201 0', 3),
      containerLivery('#1f3a6b', '#f2f2ee', 'HELIX FREIGHT', 'HLXU 300417 9', 4),
    ].map((t) => new THREE.MeshStandardMaterial({ map: t, metalness: 0.45, roughness: 0.6, normalMap: rust.normalMap }));
    const cgeo = containerGeometry(10, 2.6, 2.6);
    let li = 0;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const cx = sx * 44 * LS;
        const cz = sz * 24 * LS;
        solid(boxes, cx, cz, 2.6, 10);
        const stack = sx === sz ? 2 : 1;
        for (let k = 0; k < stack; k++) {
          B.add(cgeo, liveries[li % 4], xform(cx + (k ? 0.15 : 0), 1.3 + k * 2.6, cz + (k ? -0.4 : 0), 0, Math.PI / 2 + (k ? 0.03 : 0), 0), { cast: true });
          li++;
        }
        // corner castings
        for (const ex of [-1, 1]) for (const ez of [-1, 1]) B.box(darkSteel, cx + ex * 1.2, 0.12, cz + ez * 4.88, 0.25, 0.25, 0.25);
      }
  }

  // ---- corner machinery (rolling-mill stand / transformer blocks)
  {
    for (let k = 0; k < 4; k++) {
      const [cx, cz] = rot4(46 * LS, 46 * LS, k);
      solid(boxes, cx, cz, 8, 8);
      const pre = xform(cx, 0, cz, 0, (k * Math.PI) / 2, 0);
      B.box(concrete, 0, 0.3, 0, 8, 0.6, 8, { pre, uv: 2 });
      B.box(paintedSteel, 0, 2.6, 0, 6.4, 4.0, 4.4, { pre, cast: true, uv: 2 });
      // cooling fins
      for (let i = -2.6; i <= 2.6; i += 0.4) B.box(darkSteel, i, 2.4, 2.55, 0.08, 3.0, 0.7, { pre });
      for (let i = -2.6; i <= 2.6; i += 0.4) B.box(darkSteel, i, 2.4, -2.55, 0.08, 3.0, 0.7, { pre });
      // insulators on top
      for (const x of [-1.8, 0, 1.8]) {
        B.add(new THREE.CylinderGeometry(0.22, 0.3, 1.6, 10), brick, pre.clone().multiply(xform(x, 5.4, 0)));
        B.box(darkSteel, x, 6.3, 0, 0.5, 0.2, 0.5, { pre });
      }
      // gear housing + flywheel
      B.add(new THREE.CylinderGeometry(1.8, 1.8, 0.6, 24).rotateZ(Math.PI / 2), rust, pre.clone().multiply(xform(3.5, 2.2, -1.5)), { cast: true, uv: 2 });
      B.box(yellowSteel, 0, 0.75, 3.75, 7.6, 0.3, 0.1, { pre });
      B.box(hazard, 0, 0.62, 0, 8.05, 0.05, 8.05, { pre, luv: 1.2 });
      // oil drums
      for (let i = 0; i < 3; i++) B.add(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 14), i === 1 ? hazard : rustDark, pre.clone().multiply(xform(-3.2 + i * 0.65, 1.05, -3.2)), { cast: true });
      B.box(redLight, 0, 6.6, 0, 0.25, 0.25, 0.25, { pre });
    }
  }

  // ================================================================ backdrop
  // EAST: blast furnace complex
  {
    const bx = 98 + BG;
    const furnace = new THREE.LatheGeometry(
      [
        new THREE.Vector2(6, 0),
        new THREE.Vector2(7, 6),
        new THREE.Vector2(8, 16),
        new THREE.Vector2(6.5, 30),
        new THREE.Vector2(4.5, 36),
        new THREE.Vector2(4.5, 44),
        new THREE.Vector2(0.01, 44),
      ],
      24,
    );
    B.add(furnace, rustDark, xform(bx, 0, 0), { cast: true, uv: 4 });
    B.add(new THREE.TorusGeometry(9, 0.9, 8, 28).rotateX(Math.PI / 2), rust, xform(bx, 18, 0), { uv: 3 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      B.add(new THREE.CylinderGeometry(0.8, 0.8, 30, 10), rust, xform(bx + Math.cos(a) * 3.5, 58, Math.sin(a) * 3.5, Math.cos(a) * 0.12, 0, -Math.sin(a) * 0.12), { uv: 3 });
    }
    B.add(new THREE.CylinderGeometry(0.9, 1.2, 50, 12), rust, xform(bx - 4, 68, 6, 0.25, 0, 0.2), { uv: 3 });
    // tapping glow at furnace base
    B.box(hotGlow, bx - 7.3, 2.5, 0, 0.3, 2.4, 3.0);
    // hot blast stoves
    for (let i = 0; i < 3; i++) {
      const z = -30 - i * 16;
      B.add(new THREE.CylinderGeometry(6, 6, 34, 24), paintedSteel, xform(bx + 6, 17, z), { cast: true, uv: 4 });
      B.add(new THREE.SphereGeometry(6, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2), paintedSteel, xform(bx + 6, 34, z), { uv: 4 });
    }
    // casthouse building
    B.box(shedWall2, bx - 8, 8, 30, 30, 16, 28, { cast: true, uv: 6 });
    B.box(rustDark, bx - 8, 16.5, 30, 31, 1, 29);
    for (let i = 0; i < 6; i++) B.box(windowGlow, bx - 23.1, 12, 18 + i * 4.5, 0.1, 1.4, 2.6);
    // skip incline
    B.box(silhouette, bx - 20, 18, -8, 46, 1.4, 2.2, { rz: 0.72, cast: true });
    B.box(silhouette, bx - 36, 4, -8, 1, 8, 1);
    B.box(silhouette, bx - 24, 9, -8, 1, 18, 1);
    // gas cleaning tower
    B.add(new THREE.CylinderGeometry(4, 4, 26, 18), rust, xform(bx + 22, 13, 40), { uv: 4 });
    B.add(new THREE.ConeGeometry(4, 6, 18).rotateX(Math.PI), rust, xform(bx + 22, -0.2 + 3, 40));
  }
  // SOUTH: rolling mill shed
  {
    const z0 = 72 + BG;
    const W = 150;
    const D = 40;
    const H = 18;
    B.box(shedWall, -10, H / 2, z0, W, H, 0.4, { cast: true, uv: 6 });
    B.box(shedWall, -10, H / 2, z0 + D, W, H, 0.4, { uv: 6 });
    for (const x of [-10 - W / 2, -10 + W / 2]) B.box(shedWall, x, H / 2, z0 + D / 2, 0.4, H, D, { uv: 6 });
    // sawtooth roof
    for (let i = 0; i < 10; i++) {
      const x = -10 - W / 2 + 7.5 + i * 15;
      B.box(rustDark, x - 3, H + 2, z0 + D / 2, 9.5, 0.3, D, { rz: 0.42 });
      B.box(windowGlow, x + 3.3, H + 2, z0 + D / 2, 0.2, 4.0, D - 1);
      B.box(rustDark, x + 3.6, H + 2, z0 + D / 2, 0.3, 4.2, D);
    }
    // big doors glowing
    for (const x of [-45, 12]) {
      B.box(darkSteel, x, 6, z0 - 0.3, 13, 12.4, 0.5);
      B.box(hotGlow, x, 5.5, z0 - 0.56, 11.6, 11, 0.1);
    }
    for (let i = 0; i < 18; i++) B.box(windowGlow, -80 + i * 8.2, 14, z0 - 0.25, 4.5, 1.1, 0.1);
    const sign = new THREE.MeshStandardMaterial({ map: signTexture('IRONHOLD', 'HOT STRIP MILL'), roughness: 0.7 });
    B.add(new THREE.PlaneGeometry(26, 6.5).rotateY(Math.PI), sign, xform(-16, H - 3.5, z0 - 0.3));
    // catwalk on the shed facade
    B.box(steel, -10, 7, z0 - 1.2, W, 0.15, 2.2);
    for (let x = -10 - W / 2; x <= -10 + W / 2; x += 3) B.box(yellowSteel, x, 7.6, z0 - 2.25, 0.07, 1.2, 0.07);
    B.box(yellowSteel, -10, 8.15, z0 - 2.25, W, 0.08, 0.08);
    B.box(yellowSteel, -10, 7.65, z0 - 2.25, W, 0.06, 0.06);
  }
  // WEST: tanks, catwalk gantry, inclined conveyor
  {
    const x0 = -74 - BG;
    for (let i = 0; i < 4; i++) {
      const z = -36 + i * 22;
      B.add(new THREE.CylinderGeometry(7, 7, 14, 28), paintedSteel, xform(x0 - 6, 7, z), { cast: true, uv: 4 });
      B.add(new THREE.CylinderGeometry(7.2, 7.2, 0.4, 28), darkSteel, xform(x0 - 6, 14.1, z));
      B.box(steel, x0 - 6, 7, z + 7, 0.1, 14, 0.1);
    }
    // gantry walkway at 7 m with stairs
    B.box(steel, x0 + 6, 7, 0, 2.2, 0.15, HALF * 2);
    for (let z = -HALF; z <= HALF; z += 6) {
      B.box(darkSteel, x0 + 6, 3.5, z, 0.3, 7, 0.3, { cast: true });
      B.box(yellowSteel, x0 + 7.05, 7.6, z, 0.07, 1.2, 0.07);
    }
    B.box(yellowSteel, x0 + 7.05, 8.15, 0, 0.08, 0.08, HALF * 2);
    B.box(yellowSteel, x0 + 7.05, 7.65, 0, 0.06, 0.06, HALF * 2);
    // pipe rack on the gantry
    for (const [y, rad, mat] of [
      [5.6, 0.5, rust],
      [5.6, 0.32, paintedSteel],
      [4.7, 0.4, rust],
    ] as [number, number, THREE.Material][])
      B.add(new THREE.CylinderGeometry(rad, rad, HALF * 2, 12).rotateX(Math.PI / 2), mat, xform(x0 + 6 + (rad > 0.45 ? -0.5 : 0.6), y, 0), { uv: 2 });
    // inclined conveyor gallery to the junction tower
    B.box(shedWall2, x0 - 25, 22, 44, 62, 3, 3.2, { rz: -0.5, cast: true, uv: 4 });
    B.box(rustDark, x0 - 52, 22, 44, 10, 44, 10, { cast: true, uv: 4 });
    for (let i = 0; i < 5; i++) B.box(windowGlow, x0 - 46.9, 10 + i * 7, 44 + (i % 2 ? 2 : -2), 0.1, 1.2, 2);
  }
  // NORTH: chimneys + distant cooling tower silhouettes (low enough to keep the sun in the arena)
  {
    const chim = (x: number, z: number, h: number, rad: number) => {
      B.add(new THREE.CylinderGeometry(rad * 0.7, rad, h, 18), brick, xform(x, h / 2, z), { cast: true, uv: 4 });
      B.add(new THREE.CylinderGeometry(rad * 0.72, rad * 0.72, 3, 18), hazard, xform(x, h - 4, z));
      B.add(new THREE.CylinderGeometry(rad * 0.74, rad * 0.74, 0.8, 18), darkSteel, xform(x, h - 0.4, z));
      B.box(redLight, x, h + 0.3, z, 0.4, 0.4, 0.4);
      for (let i = 0; i < 4; i++) {
        smoke.push({
          sprite: null as unknown as THREE.Sprite,
          base: new THREE.Vector3(x, h + 1, z),
          phase: i / 4,
          speed: 0.035 + r() * 0.01,
          drift: new THREE.Vector2(14 + r() * 6, -4),
          maxS: rad * 9,
        });
      }
    };
    chim(-30, -96 - BG, 58, 2.6);
    chim(-12, -104 - BG, 64, 3);
    chim(36, -92 - BG, 48, 2.2);
    chim(92 + BG, -40, 62, 2.6);
    // low sinter plant buildings
    B.box(shedWall2, -20, 7, -80 - BG, 70, 14, 16, { cast: true, uv: 6 });
    B.box(rustDark, -20, 14.4, -80 - BG, 71, 0.8, 17);
    for (let i = 0; i < 12; i++) B.box(windowGlow, -52 + i * 5.6, 10, -71.9 - BG, 2.4, 1.2, 0.1);
    B.box(shedWall, 40, 5, -78 - BG, 26, 10, 14, { cast: true, uv: 6 });
    // cooling towers far away (hyperboloid lathe)
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      pts.push(new THREE.Vector2(18 * (0.62 + 0.38 * Math.pow(Math.abs(t - 0.72) / 0.72, 1.6)), t * 60));
    }
    const tower = new THREE.LatheGeometry(pts, 32);
    for (const [x, z] of [
      [-150, -260],
      [-95, -290],
      [60, -300],
    ])
      B.add(tower, concrete, xform(x, 0, z), { uv: 8 });
  }

  // ---- sky dome + smoke sprites
  group.add(skyDome(470, sunsetSky));
  const smokeTex = puffTexture('rgba(90,82,78,0.85)', 'rgba(90,82,78,0)');
  for (const s of smoke) {
    const mat = new THREE.SpriteMaterial({ map: smokeTex, color: 0x8a7e76, transparent: true, depthWrite: false, fog: true });
    s.sprite = new THREE.Sprite(mat);
    group.add(s.sprite);
  }
  updateSmoke(0);

  B.flush(group);
  // shadows on the heavy obstacles only are set via cast flags above; let the ground receive
  return { group, boxes, half: HALF, spawns: SPAWNS.map((s) => ({ ...s })) };
}

const _m = new THREE.Matrix4();
function placeSlabs() {
  if (!slabs) return;
  slabs.items.forEach((it, i) => {
    _m.makeTranslation(it.x, 1.72, it.z);
    slabs!.mesh.setMatrixAt(i, _m);
  });
  slabs.mesh.instanceMatrix.needsUpdate = true;
}

function updateSmoke(time: number) {
  for (const s of smoke) {
    if (!s.sprite) continue;
    const t = (time * s.speed + s.phase) % 1;
    const sc = 4 + t * s.maxS;
    s.sprite.position.set(s.base.x + s.drift.x * t * 4, s.base.y + t * 38, s.base.z + s.drift.y * t * 4);
    s.sprite.scale.set(sc, sc, 1);
    (s.sprite.material as THREE.SpriteMaterial).opacity = Math.sin(t * Math.PI) * 0.9;
  }
}

function update(dt: number, time: number) {
  for (const t of lavaTex) {
    t.offset.x = (t.offset.x + dt * 0.012) % 1;
    t.offset.y = (t.offset.y + dt * 0.007) % 1;
  }
  const pulse = 0.85 + 0.15 * Math.sin(time * 1.3) + 0.06 * Math.sin(time * 5.1);
  if (lavaMat) lavaMat.color.setScalar(2.4 * pulse);
  if (pourMat) pourMat.color.setRGB(3 * pulse, 2.6 * pulse, 2.2 * pulse);
  glowLights.forEach((l, i) => (l.intensity = (i === 0 ? 260 : 200) * (0.8 + 0.2 * Math.sin(time * 1.3 + i) + 0.05 * Math.sin(time * 9 + i))));
  if (beltTex) beltTex.offset.y = (beltTex.offset.y - dt * 0.35) % 1;
  if (slabs) {
    for (const it of slabs.items) {
      it.x += it.dir * dt * 1.4;
      if (it.x > 13) it.x -= 26;
      if (it.x < -13) it.x += 26;
    }
    placeSlabs();
  }
  updateSmoke(time);
}

export const FOUNDRY: MapDef = {
  id: 'foundry',
  name: 'Iron Foundry',
  description: 'Steel works at sunset: molten pools, a pouring converter, conveyors and beam stacks under a burning sky.',
  env: {
    hdr: '/assets/env/sky_1k.hdr',
    background: '#3a2a26',
    fog: { color: '#8a6a58', near: 70, far: 420 },
    sun: { color: '#ffb070', intensity: 3.4, dir: SUN_DIR },
    hemi: { sky: '#9db0d8', ground: '#4a3020', intensity: 0.4 },
    exposure: 1.0,
    envIntensity: 0.55,
  },
  pickups: PICKUPS,
  build,
  update,
};
