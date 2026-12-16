import * as THREE from 'three';
import type { Arena, Box } from '../arena';
import type { MapDef } from './types';
import {
  Batcher,
  bakeEnv,
  canvasTex,
  jerseyGeometry,
  paintedBarrierTex,
  bannerTex,
  paintNoise,
  pbr,
  rng,
  rot4,
  rot4Box,
  skyDome,
  solid,
  worldUV,
  xform,
  yawToCentre,
} from './common';

/*
 * NEON STADIUM — night-time motorsport stadium.
 * Layout (half = 78): a square grass island with a 4-sided video tower in the middle, four staggered
 * jersey-barrier chicanes on the cardinal lanes, tyre-stack clusters on the diagonals and L-shaped tyre
 * walls in the corners. Everything is 4-way rotationally symmetric so no spawn is favoured.
 */

const HALF = 78;
/** Layout scale vs the original 62 m half-size: props are spread out by this factor, not scaled. */
const LS = 1.26;
/** Corner L tyre walls slide outwards along the diagonal by this much. */
const LD = 40 * (LS - 1);

const SPAWNS: { x: number; z: number; yaw: number }[] = [];
for (const [x, z] of [
  [0, 52], [0, -52], [52, 0], [-52, 0],
  [52, 22], [52, -22], [-52, 22], [-52, -22],
  [22, 52], [-22, 52], [22, -52], [-22, -52],
  // (was [34, 12] etc: those spawned 5 m in front of a chicane barrier, facing straight into it)
  [34, 20], [-34, -20], [20, -34], [-20, 34],
] as [number, number][])
  SPAWNS.push({ x: x * LS, z: z * LS, yaw: yawToCentre(x, z) });

const PICKUPS: [number, number][] = [
  [0, 20], [0, -20], [20, 0], [-20, 0],
  [0, 32], [32, 0], [0, -32], [-32, 0],
  [48, 48], [-48, 48], [48, -48], [-48, -48],
  [30, 30], [-30, 30], [30, -30], [-30, -30],
].map(([x, z]) => [Math.round(x * LS), Math.round(z * LS)] as [number, number]);

// module-level animated state (set in build)
let ledTex: THREE.Texture[] = [];
let screenMat: THREE.MeshBasicMaterial | null = null;
let neonMats: THREE.MeshBasicMaterial[] = [];
let blinkMat: THREE.MeshBasicMaterial | null = null;

const SPONSORS: { name: string; bg: string; fg: string; accent: string }[] = [
  { name: 'VOLTRIX', bg: '#0a1a3a', fg: '#5fe3ff', accent: '#ffffff' },
  { name: 'KESTREL TYRES', bg: '#f5c400', fg: '#111111', accent: '#c4001a' },
  { name: 'ORBITA COLA', bg: '#c4001a', fg: '#ffffff', accent: '#ffd9d9' },
  { name: 'NORDLUME', bg: '#06281f', fg: '#7dffb6', accent: '#ffffff' },
  { name: 'HEXAFUEL', bg: '#ff5a00', fg: '#ffffff', accent: '#1b1b1b' },
  { name: 'QUANTA BANK', bg: '#1c0f3d', fg: '#d6b4ff', accent: '#ffffff' },
  { name: 'ZEPHYR AIR', bg: '#e9f3ff', fg: '#0a3a8a', accent: '#ff3b6b' },
  { name: 'BLASTKART', bg: '#111111', fg: '#ff4b1f', accent: '#ffffff' },
];

function ledTexture(seed: number) {
  const per = 4;
  return canvasTex(2048, 128, (g, w, h) => {
    const bw = w / per;
    for (let i = 0; i < per; i++) {
      const s = SPONSORS[(i + seed) % SPONSORS.length];
      const x0 = i * bw;
      g.fillStyle = s.bg;
      g.fillRect(x0, 0, bw, h);
      g.fillStyle = s.accent;
      g.globalAlpha = 0.9;
      g.fillRect(x0 + 14, h - 22, bw - 28, 6);
      g.globalAlpha = 1;
      g.font = `900 ${s.name.length > 9 ? 54 : 66}px Arial Black, Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = s.fg;
      g.fillText(s.name, x0 + bw / 2, h / 2 - 6, bw - 40);
    }
    // LED pixel grid
    g.fillStyle = 'rgba(0,0,0,0.35)';
    for (let x = 0; x < w; x += 4) g.fillRect(x, 0, 1, h);
    for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
  });
}

function screenTexture() {
  return canvasTex(512, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#071436');
    gr.addColorStop(1, '#2a0838');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ff6a1a';
    g.lineWidth = 6;
    g.strokeRect(10, 10, w - 20, h - 20);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    g.font = '900 58px Arial Black, Arial, sans-serif';
    g.fillText('BLASTKART', w / 2, 88);
    g.fillStyle = '#3fe6ff';
    g.font = '900 40px Arial Black, Arial, sans-serif';
    g.fillText('NEON STADIUM', w / 2, 150);
    g.fillStyle = '#ffcf3a';
    g.font = 'bold 26px Arial, sans-serif';
    g.fillText('LIVE  •  FREE-FOR-ALL', w / 2, 205);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
  });
}

function grassTexture() {
  const r = rng(11);
  return canvasTex(
    512,
    512,
    (g, w, h) => {
      g.fillStyle = '#2f5a22';
      g.fillRect(0, 0, w, h);
      // mowing stripes
      for (let i = 0; i < 8; i++) {
        g.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
        g.fillRect(0, (i * h) / 8, w, h / 8);
      }
      paintNoise(g, w, h, r, ['#254a1b', '#3b6b2a', '#4a7a30', '#1e3c16'], 2600, 1, 4, 0.35);
      g.globalAlpha = 0.25;
      for (let i = 0; i < 9000; i++) {
        g.strokeStyle = r() < 0.5 ? '#5a8f3a' : '#1b3613';
        const x = r() * w;
        const y = r() * h;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + (r() - 0.5) * 2, y - 3 - r() * 4);
        g.stroke();
      }
      g.globalAlpha = 1;
    },
    { repeat: [1, 1] },
  );
}

function kerbTexture() {
  return canvasTex(256, 32, (g, w, h) => {
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 ? '#d9d6cf' : '#c8161d';
      g.fillRect((i * w) / 4, 0, w / 4, h);
    }
  });
}

function fenceTexture() {
  return canvasTex(
    128,
    128,
    (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.strokeStyle = 'rgba(200,205,212,1)';
      g.lineWidth = 3;
      for (let i = -w; i < w * 2; i += 32) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + h, h);
        g.stroke();
        g.beginPath();
        g.moveTo(i + h, 0);
        g.lineTo(i, h);
        g.stroke();
      }
    },
    { srgb: true },
  );
}

/** Painted floor markings, skid marks and grid boxes (transparent overlay covering the arena). */
function floorDecal() {
  const r = rng(7);
  const S = 2048;
  const k = S / (HALF * 2);
  const P = (v: number) => (v + HALF) * k;
  return canvasTex(
    S,
    S,
    (g) => {
      g.clearRect(0, 0, S, S);
      // painted zones: blue corner run-offs with white hatching, magenta/cyan centre ring bands
      for (let q = 0; q < 4; q++) {
        g.save();
        g.translate(S / 2, S / 2);
        g.rotate((q * Math.PI) / 2);
        g.translate(-S / 2, -S / 2);
        g.fillStyle = 'rgba(25,70,175,0.55)';
        const C0 = HALF - 19;
        g.fillRect(P(C0), P(C0), 17.6 * k, 17.6 * k);
        g.save();
        g.beginPath();
        g.rect(P(C0), P(C0), 17.6 * k, 17.6 * k);
        g.clip();
        g.strokeStyle = 'rgba(240,240,235,0.5)';
        g.lineWidth = 0.3 * k;
        for (let i = -20; i < 20; i++) {
          g.beginPath();
          g.moveTo(P(C0 + i * 2.2), P(C0));
          g.lineTo(P(C0 + i * 2.2 + 18), P(C0 + 18));
          g.stroke();
        }
        g.restore();
        // red/white rumble strips at the chicane mouths
        for (let i = 0; i < 6; i++) {
          g.fillStyle = i % 2 ? 'rgba(235,235,230,0.85)' : 'rgba(200,22,29,0.85)';
          g.fillRect(P(-13.2 - 6.5 * (LS - 1) + i * 0.5), P(26.6 + 28 * (LS - 1)), 0.5 * k, 2.8 * k);
          g.fillRect(P(12.2 + 6.5 * (LS - 1) + i * 0.5), P(34.6 + 36 * (LS - 1)), 0.5 * k, 2.8 * k);
        }
        g.restore();
      }
      g.lineWidth = 1.2 * k;
      g.strokeStyle = 'rgba(200,30,150,0.45)';
      g.beginPath();
      g.arc(S / 2, S / 2, 17 * LS * k, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(20,170,220,0.45)';
      g.beginPath();
      g.arc(S / 2, S / 2, 24 * LS * k, 0, Math.PI * 2);
      g.stroke();
      // rubber skid marks
      g.lineCap = 'round';
      for (let i = 0; i < 70; i++) {
        const cx = P((r() - 0.5) * HALF * 1.8);
        const cy = P((r() - 0.5) * HALF * 1.8);
        const rad = (6 + r() * 22) * k;
        const a0 = r() * Math.PI * 2;
        const a1 = a0 + 0.4 + r() * 1.4;
        g.strokeStyle = `rgba(8,8,8,${0.18 + r() * 0.22})`;
        for (const off of [-0.55, 0.55]) {
          g.lineWidth = 0.25 * k;
          g.beginPath();
          g.arc(cx, cy, rad + off * k, a0, a1);
          g.stroke();
        }
      }
      // edge kerb band
      const band = 1.4 * k;
      for (let s = 0; s < 4; s++) {
        g.save();
        g.translate(S / 2, S / 2);
        g.rotate((s * Math.PI) / 2);
        g.translate(-S / 2, -S / 2);
        for (let x = 0, i = 0; x < S; x += 2.5 * k, i++) {
          g.fillStyle = i % 2 ? 'rgba(235,235,230,0.9)' : 'rgba(200,22,29,0.9)';
          g.fillRect(x, 0, 2.5 * k, band);
        }
        g.fillStyle = 'rgba(240,240,235,0.85)';
        g.fillRect(band + 0.6 * k, band + 0.6 * k, S - 2 * band - 1.2 * k, 0.22 * k);
        g.restore();
      }
      // dashed ring round the island
      g.strokeStyle = 'rgba(240,240,235,0.8)';
      g.lineWidth = 0.3 * k;
      g.setLineDash([2.5 * k, 2 * k]);
      g.beginPath();
      g.arc(S / 2, S / 2, 21 * LS * k, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      // hatch around island
      g.save();
      g.beginPath();
      g.rect(P(-11), P(-11), 22 * k, 22 * k);
      g.rect(P(-8), P(-8), 16 * k, 16 * k);
      g.clip('evenodd');
      g.strokeStyle = 'rgba(245,190,0,0.75)';
      g.lineWidth = 0.45 * k;
      for (let i = -30; i < 30; i++) {
        g.beginPath();
        g.moveTo(P(i * 1.6 - 12), P(-12));
        g.lineTo(P(i * 1.6 + 12), P(12));
        g.stroke();
      }
      g.restore();
      // grid boxes under spawns
      g.strokeStyle = 'rgba(240,240,235,0.85)';
      g.lineWidth = 0.18 * k;
      for (const s of SPAWNS) {
        g.save();
        g.translate(P(s.x), P(s.z));
        g.rotate(-s.yaw);
        g.beginPath();
        g.moveTo(-1.3 * k, 1.6 * k);
        g.lineTo(-1.3 * k, -1.8 * k);
        g.lineTo(1.3 * k, -1.8 * k);
        g.lineTo(1.3 * k, 1.6 * k);
        g.stroke();
        g.restore();
      }
      // painted logos on the long lanes
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `900 ${3.4 * k}px Arial Black, Arial, sans-serif`;
      for (let s = 0; s < 4; s++) {
        g.save();
        g.translate(S / 2, S / 2);
        g.rotate((s * Math.PI) / 2);
        g.fillStyle = 'rgba(255,255,255,0.32)';
        g.fillText('NEON STADIUM', 0, (HALF - 21) * k);
        g.restore();
      }
      // oil stains / grime
      paintNoise(g, S, S, r, ['#000000', '#1a1a1a'], 260, 0.6 * k, 2.4 * k, 0.12);
    },
    { wrap: false, aniso: 16 },
  );
}

function nightSky(g: CanvasRenderingContext2D, w: number, h: number) {
  const r = rng(3);
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#02030a');
  gr.addColorStop(0.35, '#060b1c');
  gr.addColorStop(0.48, '#14203f');
  gr.addColorStop(0.5, '#2b2a3e');
  gr.addColorStop(0.52, '#0a0c14');
  gr.addColorStop(1, '#050608');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 700; i++) {
    const y = r() * h * 0.46;
    g.fillStyle = `rgba(255,255,255,${0.1 + r() * 0.5 * (1 - y / (h * 0.5))})`;
    const s = 1;
    g.fillRect(r() * w, y, s, s);
  }
  // distant city glow on the horizon
  for (let i = 0; i < 14; i++) {
    const x = r() * w;
    const gg = g.createRadialGradient(x, h * 0.5, 0, x, h * 0.5, 60 + r() * 120);
    gg.addColorStop(0, 'rgba(255,150,90,0.07)');
    gg.addColorStop(1, 'rgba(255,150,80,0)');
    g.fillStyle = gg;
    g.fillRect(0, 0, w, h);
  }
}

function tyreStackGeometry(tyres = 4) {
  const pts: THREE.Vector2[] = [];
  const R = 0.4;
  const r = 0.2;
  const hh = 0.125;
  const seg = 8;
  for (let i = 0; i <= seg; i++) {
    const a = -Math.PI / 2 + (i / seg) * Math.PI;
    pts.push(new THREE.Vector2(R - 0.06 + Math.cos(a) * 0.06, Math.sin(a) * hh));
  }
  pts.push(new THREE.Vector2(r, hh * 0.85));
  pts.push(new THREE.Vector2(r, -hh * 0.85));
  pts.push(new THREE.Vector2(R - 0.06, -hh));
  const tyre = new THREE.LatheGeometry(pts, 18);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < tyres; i++) {
    const t = tyre.clone().toNonIndexed();
    t.translate(0, hh + i * hh * 2, 0);
    parts.push(t);
  }
  const merged = new THREE.BufferGeometry();
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, o * 3);
    nor.set(p.attributes.normal.array as Float32Array, o * 3);
    o += p.attributes.position.count;
  }
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  merged.computeVertexNormals();
  return merged;
}

function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const group = new THREE.Group();
  group.name = 'stadium';
  const boxes: Box[] = [];
  const B = new Batcher();
  const r = rng(42);
  neonMats = [];
  ledTex = [];

  // ---------------------------------------------------------------- materials
  const asphalt = pbr('asphalt_02', { aniso, roughness: 0.95, normalScale: 0.9, color: 0x8e9299 });
  const concrete = pbr('concrete_floor_worn_001', { aniso, color: 0xd9d6cf });
  const concreteDark = pbr('concrete_floor_worn_001', { aniso, color: 0x77757a });
  const barrierNormal = pbr('concrete_floor_worn_001', { aniso }).normalMap;
  // chicanes: classic red/white; perimeter: stadium blue/white
  const barrierMat = new THREE.MeshStandardMaterial({ map: paintedBarrierTex('#c8161d', '#d9d6cf', 21), normalMap: barrierNormal, roughness: 0.72, envMapIntensity: 0.6 });
  const wallMat = new THREE.MeshStandardMaterial({ map: paintedBarrierTex('#d9d6cf', '#1d4fb8', 22), normalMap: barrierNormal, roughness: 0.72, envMapIntensity: 0.6 });
  const standPaint = pbr('concrete_floor_worn_001', { aniso, color: 0x2c4a8c });
  const standPaint2 = pbr('concrete_floor_worn_001', { aniso, color: 0x7a1f2c });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8b9098, metalness: 0.85, roughness: 0.38 });
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.7, roughness: 0.5 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5d6678, metalness: 0.55, roughness: 0.5, side: THREE.DoubleSide });
  const seatMats = [0x1747a8, 0xc21c2a, 0x1747a8, 0xc21c2a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55 }));
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.97, 0.9).multiplyScalar(2.4) });
  const roofLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.85).multiplyScalar(1.5) });
  const neonCyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.83, 1).multiplyScalar(1.8) });
  const neonPink = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.1, 0.75).multiplyScalar(1.8) });
  const neonOrange = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.42, 0.1).multiplyScalar(1.8) });
  neonMats.push(neonCyan, neonPink, neonOrange);
  blinkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.1, 0.05).multiplyScalar(2.4) });
  const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTexture(), roughness: 0.72, envMapIntensity: 0.6 });
  const grassMat = new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 0.95 });
  const fenceMat = new THREE.MeshStandardMaterial({
    map: fenceTexture(),
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    metalness: 0.7,
    roughness: 0.4,
  });
  fenceMat.map!.repeat.set(1, 1);

  // ---------------------------------------------------------------- ground
  {
    const S = HALF * 2 + 2;
    const g = new THREE.PlaneGeometry(S, S, 1, 1).rotateX(-Math.PI / 2);
    worldUV(g, 7);
    B.add(g, asphalt, undefined, { receive: true });
    // outer concourse floor (under stands)
    const o = new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2).translate(0, -0.03, 0);
    worldUV(o, 6);
    B.add(o, concreteDark, undefined, { receive: true });
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        map: floorDecal(),
        transparent: true,
        roughness: 0.7,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        depthWrite: false,
      }),
    );
    decal.position.y = 0.012;
    decal.receiveShadow = true;
    group.add(decal);
  }

  // ---------------------------------------------------------------- perimeter wall, LED boards, catch fence
  const led1 = ledTexture(0);
  led1.repeat.set((HALF * 2 + 2) / 14.4, 1);
  const ledMat = new THREE.MeshBasicMaterial({ map: led1, color: new THREE.Color(1.15, 1.15, 1.15) });
  ledTex.push(led1);
  {
    const L = HALF * 2 + 2.2;
    const jersey = jerseyGeometry(L, 1.0, 1.0);
    for (let k = 0; k < 4; k++) {
      const pre = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2);
      // side at +z (local), wall faces -z (towards centre)
      B.add(jersey, wallMat, pre.clone().multiply(xform(0, 0, HALF + 0.5)), { cast: false, uv: 4 });
      // LED board housing + face
      B.box(darkSteel, 0, 1.55, HALF + 0.85, L, 1.1, 0.25, { pre });
      const face = new THREE.PlaneGeometry(L, 0.95).rotateY(Math.PI);
      B.add(face, ledMat, pre.clone().multiply(xform(0, 1.55, HALF + 0.71)));
      // catch fence
      const fence = new THREE.PlaneGeometry(L, 4);
      const fu = fence.attributes.uv;
      for (let i = 0; i < fu.count; i++) fu.setXY(i, fu.getX(i) * (L / 1.6), fu.getY(i) * (4 / 1.6));
      B.add(fence, fenceMat, pre.clone().multiply(xform(0, 4.1, HALF + 1.0)));
      for (let x = -L / 2; x <= L / 2 + 0.01; x += 6) {
        B.box(steel, x, 3.6, HALF + 1.05, 0.12, 5.0, 0.12, { pre });
      }
      B.box(steel, 0, 6.1, HALF + 1.05, L, 0.08, 0.08, { pre });
    }
  }

  // ---------------------------------------------------------------- grandstands (4 sides) + crowd
  const z0 = HALF + 5;
  const ROWS = 12;
  const rowD = 0.95;
  const rowH = 0.5;
  const baseH = 3.2;
  const SL = 104; // stand length
  const ribbon = ledTexture(3);
  ribbon.repeat.set(SL / 14.4 / 1.4, 1);
  ledTex.push(ribbon);
  const ribbonMat = new THREE.MeshBasicMaterial({ map: ribbon, color: new THREE.Color(1.1, 1.1, 1.1) });
  const crowdSpots: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const shirtPalette = ['#1747a8', '#1747a8', '#c21c2a', '#c21c2a', '#f2f2f2', '#111317', '#f5c400', '#2b8a3e', '#6b6f78', '#ff7a1a', '#3fa7ff', '#5b2a86'];
  for (let k = 0; k < 4; k++) {
    const pre = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2);
    const seatMat = seatMats[k];
    // front podium wall
    B.box(k % 2 ? standPaint2 : standPaint, 0, baseH / 2, z0 + 0.3, SL, baseH, 0.6, { pre, uv: 3 });
    const rf = new THREE.PlaneGeometry(SL, 1.0).rotateY(Math.PI);
    B.add(rf, ribbonMat, pre.clone().multiply(xform(0, 2.2, z0 - 0.02)));
    B.box(darkSteel, 0, 2.2, z0 - 0.01, SL + 0.2, 1.2, 0.02, { pre });
    // rail on top of podium
    B.box(steel, 0, baseH + 1.0, z0 + 0.15, SL, 0.06, 0.06, { pre });
    for (let x = -SL / 2; x <= SL / 2; x += 3) B.box(steel, x, baseH + 0.5, z0 + 0.15, 0.05, 1.0, 0.05, { pre });
    // tiers
    for (let i = 0; i < ROWS; i++) {
      const yt = baseH + i * rowH;
      const zc = z0 + 0.6 + i * rowD + rowD / 2;
      B.box(concrete, 0, yt / 2, zc, SL, yt, rowD, { pre, uv: 3 });
      // seat backs
      B.box(seatMat, 0, yt + 0.22, zc + 0.32, SL, 0.44, 0.08, { pre });
      // crowd on this row
      for (let x = -SL / 2 + 0.4; x < SL / 2 - 0.3; x += 0.62) {
        const xm = ((x % 13) + 13) % 13;
        if (xm < 1.0) continue; // aisles
        if (r() > 0.8) continue;
        const stand = r() < 0.18;
        const p = new THREE.Vector3(x + (r() - 0.5) * 0.1, yt + (stand ? 0.32 : 0), zc + 0.05).applyMatrix4(pre);
        const m = new THREE.Matrix4().compose(
          p,
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (k * Math.PI) / 2 + Math.PI + (r() - 0.5) * 0.5, 0)),
          new THREE.Vector3(0.9 + r() * 0.2, 0.9 + r() * 0.25, 1),
        );
        const c = new THREE.Color(shirtPalette[Math.floor(r() * shirtPalette.length)]);
        c.multiplyScalar(0.7 + r() * 0.3);
        crowdSpots.push({ m, c });
      }
    }
    // aisle stairs (lighter concrete strips)
    for (let x = -SL / 2; x <= SL / 2; x += 13) {
      for (let i = 0; i < ROWS; i++) {
        const yt = baseH + i * rowH;
        B.box(concreteDark, x + 0.5, yt + 0.01, z0 + 0.6 + i * rowD + rowD / 2, 0.9, 0.02, rowD, { pre });
      }
    }
    const zBack = z0 + 0.6 + ROWS * rowD;
    const topY = baseH + ROWS * rowH;
    // back wall
    B.box(k % 2 ? standPaint2 : standPaint, 0, (topY + 3) / 2, zBack + 0.3, SL + 1.2, topY + 3, 0.6, { pre, uv: 3 });
    // end walls
    for (const s of [-1, 1]) B.box(k % 2 ? standPaint2 : standPaint, s * (SL / 2 + 0.3), (topY + 1) / 2, (z0 + zBack) / 2, 0.6, topY + 1, zBack - z0 + 0.6, { pre, uv: 3 });
    // roof: columns at back + cantilever trusses + sloped sheet
    const roofY0 = topY + 6.5;
    const roofY1 = topY + 5.0;
    const roofZ0 = zBack + 0.6;
    const roofZ1 = z0 + 1.5;
    for (let x = -SL / 2; x <= SL / 2 + 0.01; x += 13) {
      B.box(darkSteel, x, roofY0 / 2, zBack + 0.9, 0.5, roofY0, 0.5, { pre, cast: true });
      const len = Math.hypot(roofZ0 - roofZ1, roofY0 - roofY1);
      const ang = Math.atan2(roofY0 - roofY1, roofZ0 - roofZ1);
      B.box(darkSteel, x, (roofY0 + roofY1) / 2 - 0.45, (roofZ0 + roofZ1) / 2, 0.35, 0.7, len, { pre, rx: ang });
      // back-stay
      const bl = Math.hypot(4, roofY0 - topY);
      B.box(darkSteel, x, (roofY0 + topY + 3) / 2, zBack + 0.9 - 0.01, 0.2, bl * 0.5, 0.2, { pre });
    }
    {
      const len = Math.hypot(roofZ0 - roofZ1, roofY0 - roofY1);
      const ang = Math.atan2(roofY0 - roofY1, roofZ0 - roofZ1);
      B.box(roofMat, 0, (roofY0 + roofY1) / 2, (roofZ0 + roofZ1) / 2, SL + 2, 0.25, len, { pre, rx: ang, cast: true });
      for (let x = -SL / 2; x <= SL / 2 + 0.01; x += 2.6)
        B.box(darkSteel, x, (roofY0 + roofY1) / 2 + 0.2, (roofZ0 + roofZ1) / 2, 0.12, 0.18, len, { pre, rx: ang });
      // fascia with light strip under the front edge
      B.box(darkSteel, 0, roofY1 - 0.3, roofZ1, SL + 2, 0.9, 0.4, { pre });
      B.box(roofLightMat, 0, roofY1 - 0.8, roofZ1 + 0.4, SL, 0.12, 0.5, { pre });
      B.box(roofLightMat, 0, roofY1 + 0.2, (roofZ0 + roofZ1) / 2 + 1, SL, 0.1, 0.4, { pre });
      // neon trim on the fascia
      B.box([neonCyan, neonPink, neonOrange, neonPink][k], 0, roofY1 + 0.17, roofZ1 - 0.22, SL + 2, 0.08, 0.06, { pre });
    }
  }
  // crowd: torso + heads instanced
  {
    const torso = new THREE.BoxGeometry(0.42, 0.56, 0.26);
    torso.translate(0, 0.5, 0);
    const legs = new THREE.BoxGeometry(0.36, 0.2, 0.42).translate(0, 0.18, -0.12);
    const torsoAll = mergeSimple([torso, legs]);
    const head = new THREE.IcosahedronGeometry(0.12, 0).translate(0, 0.92, 0);
    const tMesh = new THREE.InstancedMesh(torsoAll, new THREE.MeshStandardMaterial({ roughness: 0.85 }), crowdSpots.length);
    const hMesh = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ roughness: 0.7 }), crowdSpots.length);
    const skins = ['#f1c7a5', '#d9a47c', '#a86b45', '#6e4329', '#3d2516', '#e8b48e'].map((c) => new THREE.Color(c));
    crowdSpots.forEach((s, i) => {
      tMesh.setMatrixAt(i, s.m);
      tMesh.setColorAt(i, s.c);
      hMesh.setMatrixAt(i, s.m);
      hMesh.setColorAt(i, skins[Math.floor(r() * skins.length)]);
    });
    for (const m of [tMesh, hMesh]) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      group.add(m);
    }
  }

  // ---------------------------------------------------------------- floodlight towers
  {
    const TH = 38;
    for (let k = 0; k < 4; k++) {
      const [cx, cz] = rot4(HALF + 11, HALF + 11, k);
      const yaw = Math.atan2(-cx, -cz); // face centre
      const pre = new THREE.Matrix4().compose(new THREE.Vector3(cx, 0, cz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1));
      const w = 1.6;
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) B.box(steel, sx * w, TH / 2, sz * w, 0.26, TH, 0.26, { pre, cast: true });
      // lattice braces
      for (let y = 1.5; y < TH - 1; y += 3) {
        for (const s of [-1, 1]) {
          B.box(steel, 0, y, s * w, w * 2, 0.1, 0.1, { pre });
          B.box(steel, s * w, y, 0, 0.1, 0.1, w * 2, { pre });
          const d = Math.hypot(w * 2, 3);
          const a = Math.atan2(3, w * 2);
          B.box(steel, 0, y + 1.5, s * w, d, 0.07, 0.07, { pre, rz: s * a });
          B.box(steel, s * w, y + 1.5, 0, 0.07, 0.07, d, { pre, rx: s * a });
        }
      }
      // concrete footing
      B.box(concrete, 0, 0.4, 0, 5, 0.8, 5, { pre, uv: 2 });
      // head frame tilted towards pitch
      const tilt = -0.42;
      const head = pre.clone().multiply(xform(0, TH + 2.5, 1.2, tilt, 0, 0));
      B.box(darkSteel, 0, 0, 0, 11, 5.4, 0.4, { pre: head, cast: true });
      B.box(darkSteel, 0, -3.2, -0.6, 0.6, 2, 0.6, { pre: head });
      const disc = new THREE.CircleGeometry(0.42, 16);
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 4; j++) {
          const lx = -4.3 + i * 1.72;
          const ly = -1.9 + j * 1.27;
          B.box(darkSteel, lx, ly, 0.45, 1.1, 1.1, 0.5, { pre: head });
          B.add(disc, lampMat, head.clone().multiply(xform(lx, ly, 0.72)));
        }
      // aircraft warning light
      B.box(blinkMat, 0, TH + 5.6, 1.2, 0.35, 0.35, 0.35, { pre });
      // the actual light
      const spot = new THREE.SpotLight(0xfff3e0, 0.85, 0, 0.62, 0.6, 0);
      spot.position.set(cx * 0.97, TH + 2, cz * 0.97);
      spot.target.position.set(cx * 0.18, 0, cz * 0.18);
      group.add(spot, spot.target);
    }
  }

  // ---------------------------------------------------------------- central island + video tower
  {
    const I = 8;
    solid(boxes, 0, 0, I * 2, I * 2);
    B.box(concrete, 0, 0.12, 0, I * 2, 0.24, I * 2, { uv: 2, receive: true });
    for (let k = 0; k < 4; k++) {
      const pre = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2);
      // kerb wall tall enough to read as solid (the island collider is a full 16x16 block)
      B.box(kerbMat, 0, 0.45, I - 0.4, I * 2, 0.9, 0.8, { pre, luv: 2.0, cast: false });
    }
    const gg = new THREE.PlaneGeometry(I * 2 - 1.6, I * 2 - 1.6).rotateX(-Math.PI / 2).translate(0, 0.3, 0);
    worldUV(gg, 6);
    B.add(gg, grassMat);
    // tower
    B.box(darkSteel, 0, 5, 0, 1.6, 10, 1.6, { cast: true });
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const a = 0.35;
        B.box(steel, sx * 1.6, 4.5, sz * 1.6, 0.25, 9.5, 0.25, { rz: -sx * a * 0.5, rx: sz * a * 0.5, cast: true });
      }
    B.box(darkSteel, 0, 12, 0, 7.4, 4.4, 7.4, { cast: true });
    B.box(steel, 0, 14.35, 0, 7.8, 0.3, 7.8);
    B.box(steel, 0, 9.65, 0, 7.8, 0.3, 7.8);
    screenMat = new THREE.MeshBasicMaterial({ map: screenTexture(), color: new THREE.Color(1.05, 1.05, 1.05) });
    const sp = new THREE.PlaneGeometry(6.8, 3.8);
    for (let k = 0; k < 4; k++) B.add(sp, screenMat, xform(0, 12, 0, 0, (k * Math.PI) / 2).multiply(xform(0, 0, 3.72)));
    // neon rings
    B.box(neonCyan, 0, 14.6, 0, 7.9, 0.12, 7.9);
    B.box(neonPink, 0, 9.4, 0, 7.9, 0.1, 7.9);
    B.box(neonOrange, 0, 0.92, 0, I * 2 + 0.04, 0.05, I * 2 + 0.04);
    // corner bollards with lights
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        B.box(darkSteel, sx * (I - 1.2), 0.9, sz * (I - 1.2), 0.5, 1.2, 0.5);
        B.box(neonCyan, sx * (I - 1.2), 1.55, sz * (I - 1.2), 0.52, 0.12, 0.52);
      }
  }

  // ---------------------------------------------------------------- chicane jersey barriers
  {
    const jersey = jerseyGeometry(11, 1.0, 1.05);
    const defs: [number, number][] = [
      [-6.5 * LS, 28 * LS],
      [6.5 * LS, 36 * LS],
    ];
    for (let k = 0; k < 4; k++) {
      for (const [x, z] of defs) {
        const [bx, bz, sx, sz] = rot4Box(x, z, 11, 1.0, k);
        solid(boxes, bx, bz, sx, sz);
        const m = xform(bx, 0, bz, 0, (k * Math.PI) / 2);
        B.add(jersey, barrierMat, m, { cast: true, uv: 4 });
        // neon cap
        B.box(k % 2 ? neonPink : neonCyan, 0, 1.08, 0, 11, 0.06, 0.18, { pre: m });
        B.box(neonOrange, 0, 0.12, 0, 11.02, 0.05, 1.02, { pre: m });
        // chevron boards on the ends
        for (const e of [-1, 1]) {
          B.box(darkSteel, e * 5.3, 1.35, 0, 0.4, 0.6, 0.12, { pre: m });
          B.box(blinkMat!, e * 5.3, 1.35, 0, 0.42, 0.18, 0.14, { pre: m });
        }
      }
    }
  }

  // ---------------------------------------------------------------- tyre stacks (instanced)
  const tyreSpots: { x: number; z: number; c: THREE.Color }[] = [];
  const beltMats = [
    bannerTex('KESTREL TYRES', '#f5c400', '#111111', '#c4001a'),
    bannerTex('VOLTRIX', '#0a1a3a', '#5fe3ff', '#ff2fb0'),
    bannerTex('HEXAFUEL', '#ff5a00', '#ffffff', '#1b1b1b'),
    bannerTex('ORBITA COLA', '#c4001a', '#ffffff', '#ffd9d9'),
  ].map((t) => {
    t.repeat.set(2, 1);
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, side: THREE.DoubleSide });
  });
  const TYRE_PAL = {
    red: new THREE.Color(0.62, 0.05, 0.05),
    white: new THREE.Color(0.82, 0.82, 0.8),
    blue: new THREE.Color(0.06, 0.2, 0.62),
    yellow: new THREE.Color(0.85, 0.62, 0.02),
    black: new THREE.Color(0.06, 0.06, 0.065),
  };
  // painted in blocks of two along the walls (red/white), clusters ringed blue/yellow
  const tyreCol = (i: number) => (Math.floor(i / 2) % 2 ? TYRE_PAL.white : TYRE_PAL.red);
  const ringCol = (ring: number, a: number) => (ring === 0 ? TYRE_PAL.black : ring === 1 ? TYRE_PAL.yellow : a % 2 ? TYRE_PAL.blue : TYRE_PAL.white);
  {
    // L walls in corners
    for (let k = 0; k < 4; k++) {
      const local: [number, number][] = [];
      for (const z of [39.5, 40.5]) for (let x = 30.4; x <= 40.7; x += 0.82) local.push([x + LD, z + LD]);
      for (const x of [39.5, 40.5]) for (let z = 30.4; z <= 38.6; z += 0.82) local.push([x + LD, z + LD]);
      local.forEach(([x, z], i) => {
        const [wx, wz] = rot4(x, z, k);
        tyreSpots.push({ x: wx, z: wz, c: tyreCol(i) });
      });
      for (const [bx, bz, sx, sz] of [
        [35.5, 40, 11.2, 2],
        [40, 34.4, 2, 9.2],
      ]) {
        const [cx, cz, ssx, ssz] = rot4Box(bx + LD, bz + LD, sx, sz, k);
        solid(boxes, cx, cz, ssx, ssz);
      }
      // sponsor belts strapped to the inner faces of the tyre wall
      const beltM = beltMats[k % beltMats.length];
      B.add(new THREE.PlaneGeometry(11.2, 0.8).rotateY(Math.PI), beltM, new THREE.Matrix4().makeRotationY((k * Math.PI) / 2).multiply(xform(35.5 + LD, 0.55, 38.97 + LD)));
      B.add(new THREE.PlaneGeometry(9.2, 0.8).rotateY(-Math.PI / 2), beltM, new THREE.Matrix4().makeRotationY((k * Math.PI) / 2).multiply(xform(38.97 + LD, 0.55, 34.4 + LD)));
      // round clusters on the diagonals
      const [cx, cz] = rot4(18 * LS, 18 * LS, k);
      solid(boxes, cx, cz, 4.3, 4.3);
      let i = 0;
      tyreSpots.push({ x: cx, z: cz, c: ringCol(0, i++) });
      for (let a = 0; a < 6; a++) tyreSpots.push({ x: cx + Math.cos((a * Math.PI) / 3) * 0.82, z: cz + Math.sin((a * Math.PI) / 3) * 0.82, c: ringCol(1, a) });
      for (let a = 0; a < 12; a++) tyreSpots.push({ x: cx + Math.cos((a * Math.PI) / 6) * 1.64, z: cz + Math.sin((a * Math.PI) / 6) * 1.64, c: ringCol(2, a) });
    }
    const geo = tyreStackGeometry(4);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    const inst = new THREE.InstancedMesh(geo, mat, tyreSpots.length);
    const m = new THREE.Matrix4();
    tyreSpots.forEach((s, i) => {
      m.compose(new THREE.Vector3(s.x, 0, s.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * 6, 0)), new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, s.c);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }

  // ---------------------------------------------------------------- sky
  group.add(skyDome(460, nightSky));

  B.flush(group);

  // night reflections: bake a small env with the floodlights and LED glow
  const env = bakeEnv(renderer, (s) => {
    s.background = new THREE.Color(0x070a14);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8), new THREE.MeshBasicMaterial({ color: 0x0b1226, side: THREE.BackSide }));
    s.add(dome);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x111216 }));
    ground.position.y = -2;
    s.add(ground);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      const l = new THREE.Mesh(new THREE.BoxGeometry(8, 4, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.85).multiplyScalar(7) }));
      l.position.set(Math.cos(a) * 30, 22, Math.sin(a) * 30);
      l.lookAt(0, 0, 0);
      s.add(l);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(60, 1.2, 0.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(k % 2 ? 1 : 0.2, 0.3, k % 2 ? 0.7 : 1).multiplyScalar(2) }));
      strip.position.set(Math.cos(a - Math.PI / 4) * 40, 1, Math.sin(a - Math.PI / 4) * 40);
      strip.lookAt(0, 1, 0);
      s.add(strip);
    }
  });
  group.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial && !m.envMap) {
      m.envMap = env;
      m.envMapIntensity = 0.55;
    }
  });

  return { group, boxes, half: HALF, spawns: SPAWNS.map((s) => ({ ...s })) };
}

function mergeSimple(geos: THREE.BufferGeometry[]) {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, o * 3);
    nor.set(p.attributes.normal.array as Float32Array, o * 3);
    o += p.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

function update(dt: number, time: number) {
  if (ledTex[0]) ledTex[0].offset.x = (ledTex[0].offset.x + dt * 0.05) % 1;
  if (ledTex[1]) ledTex[1].offset.x = (ledTex[1].offset.x - dt * 0.035) % 1;
  if (screenMat) screenMat.color.setScalar(1.15 + 0.2 * Math.sin(time * 2.1));
  neonMats.forEach((m, i) => {
    const base = [new THREE.Color(0.1, 0.83, 1), new THREE.Color(1, 0.1, 0.75), new THREE.Color(1, 0.42, 0.1)][i];
    m.color.copy(base).multiplyScalar(2.6 + 0.6 * Math.sin(time * 1.7 + i * 2));
  });
  if (blinkMat) blinkMat.color.setRGB(1, 0.1, 0.05).multiplyScalar(Math.sin(time * 4) > 0 ? 4 : 0.3);
}

export const STADIUM: MapDef = {
  id: 'stadium',
  name: 'Neon Stadium',
  description: 'Floodlit night arena: grandstands roaring, chicanes, tyre walls and a giant video tower in the middle.',
  env: {
    hdr: null,
    background: '#05070d',
    fog: { color: '#0a0f1c', near: 110, far: 380 },
    sun: { color: '#e4ecff', intensity: 1.05, dir: [0.45, 1, 0.3] },
    hemi: { sky: '#3a4c7a', ground: '#1a1612', intensity: 0.55 },
    exposure: 0.95,
    envIntensity: 0.6,
  },
  pickups: PICKUPS,
  build,
  update,
};
