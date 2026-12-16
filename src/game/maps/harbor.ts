import * as THREE from 'three';
import type { Arena, Box } from '../arena';
import type { MapDef } from './types';
import {
  Batch, aabb, beam, boxGeo, canvasTex, fbm, hazardTex, mat4, normalTex, pbr, pixelTex, rng, rotAabb, ringSpawns, signTex, woodTex,
} from './helpers';
import { containerGeo, containerFrameGeo, CONTAINER_L, CONTAINER_W, CONTAINER_H, makeWaterMaterial, stainTex, decalAtlas, LIVERIES, liveryAtlas, liveryContainerGeo, liveryMaterial, chevronTex, paintedMat, hatchTex } from './helpers';

/* =====================================================================
 * DOCKSIDE HARBOR — daytime container terminal on a concrete pier.
 * +Z = quay edge with the moored ship, ±X = open water, -Z = land/terminal.
 * ===================================================================== */

const HALF = 78;
/** Layout scale vs the original 62 m half-size: props are spread out by this factor, not scaled. */
const LS = 1.26;
/** Scale a layout coordinate. */
const L = (v: number) => Math.round(v * LS * 10) / 10;

// module state for update()
let waterMat: THREE.MeshStandardMaterial | null = null;
let trolleys: { obj: THREE.Object3D; phase: number; speed: number }[] = [];
let gulls: { wingL: THREE.InstancedMesh; wingR: THREE.InstancedMesh; birds: { r: number; h: number; cx: number; cz: number; sp: number; ph: number }[] } | null = null;

const CONTAINER_COLORS = [0xb5382b, 0x1f5f9e, 0x2f7d4a, 0xd19a1e, 0x8f9aa3, 0x5b3a8c, 0xc75b1b, 0x2a8a8c, 0xe2e2dc, 0x7a2b2b, 0x30508a];

function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const group = new THREE.Group();
  group.name = 'harbor';
  const boxes: Box[] = [];
  const b = new Batch();
  const R = rng(4242);
  trolleys = [];

  // ---------------- materials ----------------
  const concrete = pbr('concrete_floor_worn_001', aniso, { color: 0xcdc4b4 });
  concrete.vertexColors = true;
  concrete.envMapIntensity = 0.3;
  const wallConcrete = pbr('concrete_floor_worn_001', aniso, { color: 0xa9a49a });
  const asphalt = pbr('asphalt_02', aniso, { color: 0xbdbdbd });
  const steelDark = pbr('rusty_metal_02', aniso, { color: 0x4a4d52, metalness: 0.6, roughness: 0.8, noMap: true });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.9 });
  const paintMat = (c: number) => {
    const m = pbr('rusty_metal_02', aniso, { color: c, metalness: 0.35, roughness: 0.55, noMap: true, normalScale: 0.35, noRough: true });
    return m;
  };
  const craneRed = paintMat(0xb3342a);
  const craneBlue = paintMat(0x2b6f91);
  const white = paintMat(0xe9e9e4);
  const yellow = paintMat(0xe8b10f);
  const galv = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.85, roughness: 0.38 });
  const wood = new THREE.MeshStandardMaterial({ map: woodTex(5, [172, 132, 88]), roughness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1c2a33, metalness: 0.9, roughness: 0.08 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 2.5 });
  const redLamp = new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 3 });
  const bollardCap = new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.6, metalness: 0.4 });
  const hz = hazardTex();
  const hazardMat = new THREE.MeshStandardMaterial({ map: hz, roughness: 0.7 });
  const markYellow = new THREE.MeshStandardMaterial({ color: 0xe9b400, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const markWhite = new THREE.MeshStandardMaterial({ color: 0xf0efe8, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x3e3c39, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const stainMat = new THREE.MeshStandardMaterial({ map: stainTex(), transparent: true, depthWrite: false, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });

  // ---------------- ground: pier deck ----------------
  {
    const S = HALF * 2 + 4;
    const g = new THREE.PlaneGeometry(S, S, 64, 64);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    const col: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      uv.setXY(i, x / 5, z / 5);
      const n = fbm(x * 0.03, z * 0.03, 0, 4, 11);
      const n2 = fbm(x * 0.12, z * 0.12, 3, 2, 12);
      const k = 0.84 + n * 0.24 + (n2 - 0.5) * 0.08;
      col.push(k, k * 0.985, k * 0.96);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, concrete);
    m.receiveShadow = true;
    group.add(m);

    // expansion joints every 10 m
    for (let i = -6; i <= 6; i++) {
      const j1 = new THREE.PlaneGeometry(S, 0.08).rotateX(-Math.PI / 2);
      b.put(j1, jointMat, 0, 0.004, i * 10, 0, false, true);
      b.put(j1, jointMat, i * 10, 0.004, 0, Math.PI / 2, false, true);
    }
    // stains / tyre smudges
    for (let i = 0; i < 70; i++) {
      const s = 1.5 + R() * 5;
      const g2 = new THREE.PlaneGeometry(s, s * (0.6 + R() * 0.8)).rotateX(-Math.PI / 2);
      b.add(g2, stainMat, mat4((R() * 2 - 1) * HALF, 0.006, (R() * 2 - 1) * HALF, 0, R() * 6, 0), false, true);
    }
  }

  // land side behind the fence (-Z)
  {
    const g = new THREE.PlaneGeometry(520, 160).rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    const pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 7, pos.getZ(i) / 7);
    b.put(g, asphalt, 0, -0.01, -HALF - 2 - 80, 0, false, true);
  }

  // ---------------- pier walls, kerbs, fenders ----------------
  const E = HALF + 2; // deck edge
  {
    const wallH = 7;
    const front = boxGeo(E * 2 + 2, wallH, 2, 3);
    b.put(front, wallConcrete, 0, -wallH / 2, E + 1, 0, false, true);
    const side = boxGeo(2, wallH, E * 2 + 2, 3);
    b.put(side, wallConcrete, E + 1, -wallH / 2, 0, 0, false, true);
    b.put(side, wallConcrete, -E - 1, -wallH / 2, 0, 0, false, true);
    // coast walls for the land either side of the pier
    const coast = boxGeo(240, wallH, 2, 3);
    b.put(coast, wallConcrete, E + 120 + 2, -wallH / 2, -E - 1, 0, false, true);
    b.put(coast, wallConcrete, -E - 120 - 2, -wallH / 2, -E - 1, 0, false, true);
    // yellow/black kerb on the three water edges
    const kh = 0.32, kw = 0.55;
    const kLong = boxGeo(E * 2, kh, kw, 2);
    b.put(kLong, hazardMat, 0, kh / 2, E - kw / 2 - 0.2, 0);
    const kSide = boxGeo(kw, kh, E * 2 - 2, 2);
    b.put(kSide, hazardMat, E - kw / 2 - 0.2, kh / 2, 1, 0);
    b.put(kSide, hazardMat, -E + kw / 2 + 0.2, kh / 2, 1, 0);
    // rubber fenders on the quay face
    const fender = new THREE.CylinderGeometry(0.7, 0.7, 2.2, 14);
    for (let x = -E + 6; x < E - 4; x += 11) b.add(fender, rubber, mat4(x, -1.4, E + 2.4, 0, 0, Math.PI / 2), false, false);
    // bollards along the edges (outside the drivable square)
    const bolBody = new THREE.CylinderGeometry(0.28, 0.34, 0.7, 14);
    const bolCap = new THREE.CylinderGeometry(0.46, 0.46, 0.16, 14);
    const bollard = (x: number, z: number) => {
      b.put(bolBody, yellow, x, 0.35, z);
      b.put(bolCap, bollardCap, x, 0.74, z);
    };
    for (let x = -E + 4; x <= E - 4; x += 12) bollard(x, E - 1.15);
    for (let z = -E + 8; z <= E - 6; z += 14) {
      bollard(E - 1.15, z);
      bollard(-E + 1.15, z);
    }
  }

  // ---------------- sea ----------------
  {
    waterMat = makeWaterMaterial(0x0a5c66);
    const g = new THREE.PlaneGeometry(1600, 1600).rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    const pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 14, pos.getZ(i) / 14);
    const w = new THREE.Mesh(g, waterMat);
    w.position.y = -1.9;
    w.receiveShadow = true;
    group.add(w);
  }

  // ---------------- containers (instanced) ----------------
  type C = { x: number; y: number; z: number; ry: number; color: number };
  const cont: C[] = [];
  const pickColor = () => Math.floor(R() * LIVERIES.length);
  /** Stack of containers: axis = long axis, cols side by side across, heights per column. Adds one AABB. */
  const stack = (x: number, z: number, axis: 'x' | 'z', heights: number[], collide = true) => {
    const cols = heights.length;
    const across = cols * CONTAINER_W + (cols - 1) * 0.06;
    for (let c = 0; c < cols; c++) {
      const off = -across / 2 + CONTAINER_W / 2 + c * (CONTAINER_W + 0.06);
      for (let k = 0; k < heights[c]; k++) {
        const jitter = (R() - 0.5) * 0.12;
        const cx = axis === 'x' ? x + jitter : x + off;
        const cz = axis === 'x' ? z + off : z + jitter;
        cont.push({ x: cx, y: k * CONTAINER_H, z: cz, ry: axis === 'x' ? (R() - 0.5) * 0.01 : Math.PI / 2 + (R() - 0.5) * 0.01, color: pickColor() });
      }
    }
    if (collide) {
      const sx = axis === 'x' ? CONTAINER_L : across;
      const sz = axis === 'x' ? across : CONTAINER_L;
      boxes.push(aabb(x, z, sx + 0.1, sz + 0.1));
    }
  };

  // --- arena layout
  // ship-to-shore crane leg rows (landside / seaside), 18 m apart, seaside row near the quay edge
  const ZL = L(36), ZS = ZL + 18;
  stack(L(-42), L(8), 'z', [3, 2]);
  stack(L(42), L(-6), 'z', [2, 3]);
  stack(L(-12), L(-26), 'x', [2]);
  stack(L(16), L(22), 'x', [1]);
  // centre pinwheel
  stack(L(-4), L(9), 'x', [1]);
  stack(L(9.5), L(4.5), 'z', [2]);
  stack(L(4), L(-9), 'x', [1]);
  stack(L(-9.5), L(-4.5), 'z', [2]);
  stack(L(-34), L(-38), 'x', [2, 1]);
  stack(L(44), L(24), 'z', [2]);
  stack(L(-26), ZL + 9, 'x', [1]); // under crane A, waiting to be lifted
  stack(L(-46), L(-16), 'x', [1]);
  stack(L(30), L(-36), 'z', [2]);
  // RTG row (collision handled by RTG footprint below)
  stack(L(10), L(-50), 'x', [3, 2], false);
  boxes.push(aabb(L(10), L(-50), 12.4, 9.8));

  // --- background yard behind the fence (no collision)
  for (let row = 0; row < 5; row++)
    for (let i = -9; i <= 9; i++) {
      if (R() < 0.12) continue;
      const hts = [1 + Math.floor(R() * 4), 1 + Math.floor(R() * 4)];
      stack(i * 13.2, -E - 14 - row * 9, 'x', hts, false);
    }

  // ---------------- ship ----------------
  const shipZ = E + 3 + 16; // hull side 3 m off the quay
  buildShip(group, b, shipZ, cont, R, aniso);

  // container instanced meshes
  {
    const body = liveryContainerGeo();
    const frame = containerFrameGeo();
    const cmat = liveryMaterial(liveryAtlas());
    const fmat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.45, normalMap: pbr('rusty_metal_02', aniso).normalMap });
    const im = new THREE.InstancedMesh(body, cmat, cont.length);
    const fm = new THREE.InstancedMesh(frame, fmat, cont.length);
    const liv = new Float32Array(cont.length);
    const col = new THREE.Color();
    cont.forEach((c, i) => {
      const m = mat4(c.x, c.y + CONTAINER_H / 2, c.z, 0, c.ry, 0);
      im.setMatrixAt(i, m);
      fm.setMatrixAt(i, m);
      liv[i] = c.color;
      const k = 0.82 + R() * 0.22;
      im.setColorAt(i, col.setRGB(k, k, k));
      col.set(LIVERIES[c.color].base).multiplyScalar(0.62);
      fm.setColorAt(i, col);
    });
    body.setAttribute('aLivery', new THREE.InstancedBufferAttribute(liv, 1));
    for (const m of [im, fm]) {
      m.castShadow = m.receiveShadow = true;
      m.computeBoundingSphere();
      group.add(m);
    }
  }

  // ---------------- ship-to-shore cranes ----------------
  const zL = ZL, zS = ZS;
  for (const [cx, paint] of [[L(-26), craneRed], [L(24), craneBlue]] as [number, THREE.Material][]) {
    buildSTS(group, b, cx, zL, zS, paint, white, steelDark, glass, redLamp, R, hazardMat);
    for (const sx of [-9, 9]) for (const z of [zL, zS]) boxes.push(aabb(cx + sx, z, 3.4, 2.0));
  }
  // crane rails across the quay
  for (const z of [zL, zS]) {
    const rail = boxGeo(E * 2, 0.06, 0.25, 2);
    b.put(rail, galv, 0, 0.03, z - 0.6, 0, false, true);
    b.put(rail, galv, 0, 0.03, z + 0.6, 0, false, true);
  }

  // ---------------- RTG over the yard row ----------------
  buildRTG(b, L(10), L(-50), yellow, steelDark, glass);

  // ---------------- forklifts & pallets ----------------
  const forklift = (x: number, z: number, yaw: number) => {
    buildForklift(b, x, z, yaw, yellow, steelDark, rubber, glass);
    boxes.push(rotAabb(x + Math.sin(yaw) * 0.4, z + Math.cos(yaw) * 0.4, 1.5, 3.6, yaw));
  };
  const cargoMats = [
    new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.35, metalness: 0.05 }),
    new THREE.MeshStandardMaterial({ color: 0x3d6ea8, roughness: 0.6 }),
  ];
  const pallets = (x: number, z: number, nx: number, nz: number) => {
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const px = x + (i - (nx - 1) / 2) * 1.35;
        const pz = z + (j - (nz - 1) / 2) * 1.15;
        const layers = 1 + Math.floor(R() * 2);
        for (let k = 0; k < layers; k++) {
          const y0 = k * 1.25;
          b.put(boxGeo(1.2, 0.14, 1.0, 1.2), wood, px, y0 + 0.07, pz);
          const ch = 0.7 + R() * 0.35;
          b.put(boxGeo(1.12, ch, 0.95, 1), cargoMats[Math.floor(R() * 3)], px, y0 + 0.14 + ch / 2, pz, (R() - 0.5) * 0.06);
        }
      }
    boxes.push(aabb(x, z, nx * 1.35 + 0.1, nz * 1.15 + 0.1));
  };
  forklift(L(-4), L(39), 0.6);
  pallets(L(5.5), L(48), 3, 2);
  forklift(L(22), L(-20), -2.2);
  pallets(L(27), L(-11), 2, 2);
  forklift(L(-28), L(-6), 1.9);
  pallets(L(-21), L(-15), 2, 2);
  pallets(L(52), L(46), 2, 3);
  forklift(L(-52), L(34), 3.1);

  // jersey barriers lining a lane near the land fence
  {
    const jb = new THREE.Shape();
    jb.moveTo(-0.3, 0);
    jb.lineTo(0.3, 0);
    jb.lineTo(0.12, 0.3);
    jb.lineTo(0.1, 0.85);
    jb.lineTo(-0.1, 0.85);
    jb.lineTo(-0.12, 0.3);
    jb.closePath();
    const g = new THREE.ExtrudeGeometry(jb, { depth: 3.6, bevelEnabled: false });
    g.translate(0, 0, -1.8);
    g.computeVertexNormals();
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2, uv.getY(i) / 2);
    const jbRed = paintedMat(canvasTex(64, 64, (g) => { g.fillStyle = '#b8261d'; g.fillRect(0, 0, 64, 64); const r = rng(2); for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(230,220,200,${r() * 0.35})`; g.fillRect(r() * 64, r() * 64, 1 + r() * 5, 1 + r() * 2); } }), aniso);
    const jbWhite = paintedMat(canvasTex(64, 64, (g) => { g.fillStyle = '#d9d6cf'; g.fillRect(0, 0, 64, 64); const r = rng(3); for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(80,70,60,${r() * 0.3})`; g.fillRect(r() * 64, r() * 64, 1 + r() * 5, 1 + r() * 2); } }), aniso);
    const line = (x0: number, z0: number, n: number, alongX: boolean) => {
      for (let i = 0; i < n; i++) {
        const x = x0 + (alongX ? i * 3.7 : 0), z = z0 + (alongX ? 0 : i * 3.7);
        b.put(g, i % 2 ? jbWhite : jbRed, x, 0, z, alongX ? Math.PI / 2 : 0);
      }
      const len = n * 3.7;
      boxes.push(alongX ? aabb(x0 + (len - 3.7) / 2, z0, len, 0.7) : aabb(x0, z0 + (len - 3.7) / 2, 0.7, len));
    };
    line(L(-40), L(-54), 4, true);
    line(L(52), L(-40), 3, false);
    line(L(-6), L(28), 3, true);
  }

  // ---------------- painted tyre barriers & chevron blocks ----------------
  {
    const tyre = new THREE.TorusGeometry(0.42, 0.2, 8, 18).rotateX(Math.PI / 2);
    const tyreMats = [0xc8281e, 0xd9d6cf, 0xe8b10f, 0x1f5aa6].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 }));
    const tyreWall = (x: number, z: number, n: number, alongX: boolean, colA: number, colB: number) => {
      for (let i = 0; i < n; i++) {
        const tx = x + (alongX ? (i - (n - 1) / 2) * 0.95 : 0), tz = z + (alongX ? 0 : (i - (n - 1) / 2) * 0.95);
        for (let k = 0; k < 3; k++) b.put(tyre, tyreMats[(i + k) % 2 ? colA : colB], tx, 0.2 + k * 0.38, tz);
      }
      const len = n * 0.95 + 0.3;
      boxes.push(alongX ? aabb(x, z, len, 1.3) : aabb(x, z, 1.3, len));
    };
    tyreWall(L(-20), L(26), 5, true, 0, 1);
    tyreWall(L(55), L(-22), 5, false, 2, 3);
    tyreWall(L(-54), L(46), 5, false, 0, 1);
    const chev = paintedMat(chevronTex(), aniso, 0.65);
    const chevY = paintedMat(chevronTex('#1b1b1b', '#e8b10f'), aniso, 0.65);
    const block = (x: number, z: number, yaw: number, m: THREE.Material) => {
      const g = new THREE.BoxGeometry(2.4, 1.1, 1.0);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.2, uv.getY(i));
      b.put(g, m, x, 0.55, z, yaw);
      boxes.push(rotAabb(x, z, 2.4, 1.0, yaw));
    };
    block(L(-19), L(-54), 0, chev);
    block(L(46), L(-55), 0, chevY);
    block(L(55), 0, Math.PI / 2, chev);
    block(L(-55), L(-30), Math.PI / 2, chevY);
  }

  // ---------------- coloured ground zones ----------------
  {
    const zone = (x: number, z: number, w: number, d: number, m: THREE.Material, tile = 3) => {
      const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * d) / tile);
      b.put(g, m, x, 0.008, z, 0, false, true);
    };
    const mk = (map: THREE.Texture | null, color: number, opacity = 1) =>
      new THREE.MeshStandardMaterial({ map, color, transparent: true, opacity, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
    const hatchY = mk(hatchTex('rgba(233,180,0,0.9)'), 0xffffff);
    const hatchR = mk(hatchTex('rgba(200,40,30,0.85)'), 0xffffff);
    const green = mk(null, 0x2f8a4c, 0.75);
    const blue = mk(null, 0x1f5aa6, 0.55);
    // crane leg danger zones
    for (const cx of [L(-26), L(24)]) for (const sx of [-9, 9]) for (const z of [ZL, ZS]) zone(cx + sx, z, 5.2, 3.6, hatchY, 2);
    // pedestrian walkway along the fence + quay
    zone(0, -HALF + 1.2, HALF * 2 - 2, 1.6, green);
    zone(0, HALF - 1.8, HALF * 2 - 2, 1.4, green);
    // RTG no-stopping zone
    zone(L(10), L(-50), 16, 13, hatchR, 2.4);
    // reefer bay
    zone(L(42), L(-6), 8, 15.5, blue);
    zone(L(-42), L(8), 8, 15.5, blue);
  }

  // ---------------- ground markings ----------------
  {
    const strip = (x: number, z: number, w: number, d: number, m: THREE.Material) =>
      b.put(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m, x, 0.012, z, 0, false, true);
    // quay walkway line + crane safety lines
    strip(0, E - 4, E * 2 - 3, 0.3, markYellow);
    strip(0, zL - 2.2, E * 2 - 3, 0.22, markYellow);
    strip(0, zS + 2.2, E * 2 - 3, 0.22, markYellow);
    // container bay outlines
    for (const bx of boxes) {
      const cx = (bx.minX + bx.maxX) / 2, cz = (bx.minZ + bx.maxZ) / 2;
      const w = bx.maxX - bx.minX + 1.2, d = bx.maxZ - bx.minZ + 1.2;
      if (w > 20 || d > 20) continue;
      strip(cx, cz - d / 2, w, 0.16, markWhite);
      strip(cx, cz + d / 2, w, 0.16, markWhite);
      strip(cx - w / 2, cz, 0.16, d, markWhite);
      strip(cx + w / 2, cz, 0.16, d, markWhite);
    }
    // dashed traffic lanes
    for (let i = -14; i <= 14; i++) {
      if (Math.abs(i) < 2) continue;
      strip(i * 5, L(-18), 2.6, 0.2, markYellow);
      strip(i * 5, L(18), 2.6, 0.2, markYellow);
    }
    for (let i = -13; i <= 7; i++) {
      strip(L(-24), i * 5, 0.2, 2.6, markYellow);
      strip(L(26), i * 5, 0.2, 2.6, markYellow);
    }
    // painted labels
    const atlas = decalAtlas(['BERTH 7', 'A-04', 'B-12', 'C-09', 'SLOW', 'KEEP CLEAR', 'D-21', '→ GATE 3']);
    const decal = (idx: number, x: number, z: number, w: number, yaw: number) => {
      const g = new THREE.PlaneGeometry(w, w / 4).rotateX(-Math.PI / 2);
      const uv = g.attributes.uv;
      const cu = (idx % 2) * 0.5, cv = 1 - (Math.floor(idx / 2) + 1) * 0.25;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, cu + uv.getX(i) * 0.5, cv + uv.getY(i) * 0.25);
      b.add(g, atlas, mat4(x, 0.014, z, 0, yaw, 0), false, true);
    };
    decal(0, 0, HALF - 3.5, 14, Math.PI);
    decal(1, L(-42), L(17), 5, 0);
    decal(2, L(42), L(-15), 5, 0);
    decal(3, L(-12), L(-30), 5, 0);
    decal(4, 0, L(22), 6, Math.PI);
    decal(4, 0, L(-22), 6, 0);
    decal(5, L(10), L(-42), 8, 0);
    decal(6, L(30), L(-45), 5, 0);
    decal(7, L(-50), L(-46), 9, 0);
  }

  // ---------------- land side: fence, buildings, masts ----------------
  {
    const fenceTex = canvasTex(64, 64, (g) => {
      g.clearRect(0, 0, 64, 64);
      g.strokeStyle = 'rgba(190,196,200,1)';
      g.lineWidth = 3;
      for (let i = -64; i < 128; i += 16) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + 64, 64);
        g.moveTo(i + 64, 0);
        g.lineTo(i, 64);
        g.stroke();
      }
    });
    const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTex, alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 });
    const fz = -E + 0.3;
    const fg = new THREE.PlaneGeometry(E * 2, 2.6);
    const uv = fg.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * E * 2 / 0.6, uv.getY(i) * 2.6 / 0.6);
    b.put(fg, fenceMat, 0, 1.3, fz, 0, false, false);
    const banner = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'SALTMERE · TERMINAL 4', size: 64, color: '#ffffff' }, { text: 'AUTHORISED VEHICLES ONLY', size: 30, color: '#ffd23f' }], '#173a5c', 1024, 160),
      roughness: 0.8, side: THREE.DoubleSide,
    });
    for (const bx of [L(-44), L(-8), L(28)]) b.put(new THREE.PlaneGeometry(14, 2.1), banner, bx, 1.35, fz + 0.06, 0, false, false);
    const post = new THREE.CylinderGeometry(0.05, 0.05, 2.8, 6);
    for (let x = -E; x <= E; x += 4) b.put(post, galv, x, 1.4, fz, 0, false, false);
    b.add(beam(new THREE.Vector3(-E, 2.6, fz), new THREE.Vector3(E, 2.6, fz), 0.04), galv, undefined, false, false);

    // terminal warehouse + gatehouse
    const shedMat = new THREE.MeshStandardMaterial({ map: corrugatedTex('#8fa3ad'), roughness: 0.55, metalness: 0.4 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x6d7378, roughness: 0.5, metalness: 0.6 });
    const shed = (x: number, z: number, w: number, d: number, h: number) => {
      const g = boxGeo(w, h, d, 4);
      b.put(g, shedMat, x, h / 2, z, 0, true, true);
      const roof = new THREE.CylinderGeometry(d * 0.6, d * 0.6, w, 3, 1);
      roof.rotateZ(Math.PI / 2);
      roof.scale(1, 0.22, 1);
      b.put(roof, roofMat, x, h, z, 0, true, false);
    };
    shed(-60, -E - 62, 70, 28, 14);
    shed(30, -E - 66, 60, 32, 16);
    const brand = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'SALTMERE', size: 92, color: '#ffffff' }, { text: 'CONTAINER TERMINAL · 4', size: 40, color: '#ffd23f' }], '#173a5c', 1024, 256),
      roughness: 0.5,
      emissive: 0xffffff,
      emissiveIntensity: 0.06,
    });
    brand.emissiveMap = brand.map;
    b.put(new THREE.PlaneGeometry(36, 9), brand, -60, 9, -E - 47.9, 0, false, false);
    b.put(new THREE.PlaneGeometry(28, 7), brand, 30, 10, -E - 49.9, 0, false, false);

    // floodlight masts around the pier
    const mastPos: [number, number][] = [[-E - 2, -E + 2], [E + 2, -E + 2], [-E - 2, 20], [E + 2, 20]];
    for (const [x, z] of mastPos) {
      b.put(new THREE.CylinderGeometry(0.35, 0.6, 30, 10), galv, x, 15, z);
      b.put(boxGeo(4.5, 0.4, 0.4, 2), galv, x, 30, z);
      for (let i = -2; i <= 2; i++) {
        b.put(boxGeo(0.7, 0.5, 0.4, 1), galv, x + i * 0.9, 30.45, z);
        const lamp = new THREE.PlaneGeometry(0.6, 0.4);
        b.add(lamp, lampMat, mat4(x + i * 0.9, 30.45, z + Math.sign(-z || 1) * 0.21, 0, z > 0 ? Math.PI : 0, 0), false, false);
      }
    }
  }

  // ---------------- gulls ----------------
  {
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.18, 0, 0, -0.12, 0.75, 0.05, -0.05], 3));
    wing.computeVertexNormals();
    const gm = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, side: THREE.DoubleSide, roughness: 0.8 });
    const wingR = new THREE.InstancedMesh(wing, gm, 9);
    const wingL = new THREE.InstancedMesh(wing.clone().scale(-1, 1, 1), gm, 9);
    for (const m of [wingL, wingR]) {
      m.frustumCulled = false;
      group.add(m);
    }
    const birds = Array.from({ length: 9 }, (_, i) => ({
      r: 10 + R() * 24, h: 18 + R() * 14, cx: (R() - 0.5) * 80, cz: 40 + R() * 50, sp: (0.25 + R() * 0.2) * (i % 2 ? 1 : -1), ph: R() * 6.28,
    }));
    gulls = { wingL, wingR, birds };
    update(0, 0);
  }

  b.flush(group);
  group.traverse((o) => o.updateMatrixWorld());

  const spawns = ringSpawns(boxes, HALF - 9, 16, 3.5, 10);
  return { group, boxes, half: HALF, spawns };
}

// =====================================================================
// parts
// =====================================================================

function containerPaintTex() {
  return pixelTex(256, 256, (u, v) => {
    const streak = fbm(u * 40, v * 3, 0, 3, 21, 0);
    const dirt = fbm(u * 6, v * 6, 1, 4, 22, 0);
    let k = 0.86 + (streak - 0.5) * 0.16 - Math.max(0, dirt - 0.62) * 0.9;
    k -= Math.max(0, v - 0.85) * 0.9; // grime near bottom (v up = top in uv space flipped)
    const rust = Math.max(0, fbm(u * 18, v * 18, 2, 3, 23, 0) - 0.68) * 3;
    const r = 235 * k, g = 235 * k, bl = 235 * k;
    return [r * (1 - rust * 0.2) + rust * 40, g * (1 - rust * 0.55), bl * (1 - rust * 0.75)];
  });
}

function corrugatedTex(base: string) {
  return canvasTex(128, 128, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 8) {
      const grd = g.createLinearGradient(x, 0, x + 8, 0);
      grd.addColorStop(0, 'rgba(255,255,255,0.18)');
      grd.addColorStop(0.5, 'rgba(0,0,0,0.12)');
      grd.addColorStop(1, 'rgba(255,255,255,0.18)');
      g.fillStyle = grd;
      g.fillRect(x, 0, 8, 128);
    }
    const r = rng(9);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(70,50,30,${0.05 + r() * 0.1})`;
      g.fillRect(r() * 128, 100 + r() * 28, 2 + r() * 6, 28);
    }
  });
}

function buildSTS(
  group: THREE.Group, b: Batch, cx: number, zL: number, zS: number,
  paint: THREE.Material, white: THREE.Material, dark: THREE.Material, glass: THREE.Material, red: THREE.Material, R: () => number, hazard: THREE.Material,
) {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const legTop = 30;
  const zm = (zL + zS) / 2;
  for (const sx of [-9, 9]) {
    for (const z of [zL, zS]) {
      b.put(boxGeo(1.3, legTop, 1.3, 2), paint, cx + sx, legTop / 2, z);
      b.put(boxGeo(3.2, 1.2, 1.7, 1), dark, cx + sx, 0.9, z); // bogie
      for (const wx of [-1, 1]) b.add(new THREE.CylinderGeometry(0.42, 0.42, 1.4, 12), dark, mat4(cx + sx + wx * 1, 0.42, z, Math.PI / 2, 0, 0));
      b.put(boxGeo(1.8, 0.3, 1.8, 1), paint, cx + sx, 1.65, z);
      b.put(boxGeo(1.42, 2.6, 1.42, 1), hazard, cx + sx, 3.1, z);
    }
    // side portal beams along z
    b.put(boxGeo(1.4, 2.2, zS - zL + 1.3, 2), paint, cx + sx, legTop - 1.1, zm);
    b.put(boxGeo(1.0, 1.2, zS - zL, 2), paint, cx + sx, 13, zm);
    b.add(beam(V(cx + sx, 13.6, zL + 0.6), V(cx + sx, legTop - 2.2, zm), 0.35), paint);
    b.add(beam(V(cx + sx, 13.6, zS - 0.6), V(cx + sx, legTop - 2.2, zm), 0.35), paint);
  }
  for (const z of [zL, zS]) b.put(boxGeo(19.3, 2.2, 1.4, 2), paint, cx, legTop - 1.1, z);
  // main girders (backreach -> outreach over the ship)
  const g0 = zL - 20, g1 = zS + 68, gy = legTop + 1.6; // boom tail / tip, relative to the leg rows
  for (const sx of [-7.5, 7.5]) {
    b.put(boxGeo(1.4, 2.6, g1 - g0, 2), paint, cx + sx, gy, (g0 + g1) / 2);
    // truss diagonals under the boom
    for (let z = zS + 2; z < g1 - 6; z += 6) {
      b.add(beam(V(cx + sx, gy - 1.3, z), V(cx + sx, gy - 4.2, z + 3), 0.16, 5), paint);
      b.add(beam(V(cx + sx, gy - 4.2, z + 3), V(cx + sx, gy - 1.3, z + 6), 0.16, 5), paint);
    }
    b.put(boxGeo(0.6, 0.6, g1 - 6 - zS - 2, 2), paint, cx + sx, gy - 4.2, (zS + 2 + g1 - 6) / 2);
  }
  for (let z = g0 + 2; z < g1; z += 8) b.put(boxGeo(15, 0.5, 0.5, 2), paint, cx, gy + 1.0, z);
  // A-frame & stays
  const apexY = 58, apexZ = zm - 2;
  for (const sx of [-7, 7]) {
    b.add(beam(V(cx + sx, gy + 1, zL), V(cx + sx * 0.6, apexY, apexZ), 0.55, 8), paint);
    b.add(beam(V(cx + sx, gy + 1, zS), V(cx + sx * 0.6, apexY, apexZ), 0.55, 8), paint);
    b.add(beam(V(cx + sx * 0.6, apexY, apexZ), V(cx + sx, gy + 1, g1 - 2), 0.16, 6), dark);
    b.add(beam(V(cx + sx * 0.6, apexY, apexZ), V(cx + sx, gy + 1, zS + 36), 0.16, 6), dark);
    b.add(beam(V(cx + sx * 0.6, apexY, apexZ), V(cx + sx, gy + 1, g0 + 1), 0.16, 6), dark);
  }
  b.put(boxGeo(9.6, 1.4, 1.4, 2), paint, cx, apexY, apexZ);
  b.put(new THREE.SphereGeometry(0.35, 8, 6), red, cx, apexY + 1, apexZ, 0, false, false);
  // machinery house
  b.put(boxGeo(15, 5.5, 11, 3), white, cx, gy + 4, g0 + 7);
  b.put(boxGeo(15.2, 0.4, 11.2, 3), dark, cx, gy + 6.9, g0 + 7);
  for (let i = -2; i <= 2; i++) b.put(boxGeo(1.4, 0.8, 0.05, 1), glass, cx + i * 2.6, gy + 4.5, g0 + 1.47, 0, false, false);
  // walkway + handrail along girders
  b.put(boxGeo(1.0, 0.1, g1 - g0, 2), dark, cx, gy + 1.35, (g0 + g1) / 2);

  // trolley + spreader + hanging container (animated)
  const trolley = new THREE.Group();
  const tb = new Batch();
  tb.put(boxGeo(16, 2.2, 6, 2), white, 0, 0, 0);
  tb.put(boxGeo(3, 2.6, 3, 1), white, 0, -2.6, 1.5);
  tb.put(boxGeo(2.6, 1.2, 0.05, 1), glass, 0, -2.3, 3.03, 0, false, false);
  const hang = 15;
  tb.put(boxGeo(12.4, 0.7, 2.6, 1), paint, 0, -hang, 0);
  for (const x of [-4, 4]) for (const z of [-0.8, 0.8]) tb.add(beam(V(x, -1, z), V(x * 1.2, -hang, z), 0.04, 4), dark);
  const hangC = new THREE.Mesh(containerGeo(), new THREE.MeshStandardMaterial({ color: LIVERIES[Math.floor(R() * 6)].base, roughness: 0.55, metalness: 0.35 }));
  hangC.position.set(0, -hang - 0.4 - CONTAINER_H / 2, 0);
  hangC.castShadow = true;
  tb.flush(trolley);
  trolley.add(hangC);
  trolley.position.set(cx, gy + 2.6, 70);
  group.add(trolley);
  trolleys.push({ obj: trolley, phase: R() * 6.28, speed: 0.12 + R() * 0.05 });
}

function buildRTG(b: Batch, cx: number, cz: number, paint: THREE.Material, dark: THREE.Material, glass: THREE.Material) {
  const h = 17;
  for (const sx of [-3.6, 3.6])
    for (const sz of [-4, 4]) {
      b.put(boxGeo(0.9, h, 0.9, 2), paint, cx + sx, h / 2 + 0.8, cz + sz);
      b.put(boxGeo(1.6, 1.4, 1.2, 1), dark, cx + sx, 0.7, cz + sz);
    }
  for (const sz of [-4, 4]) b.put(boxGeo(8.6, 1.4, 1.3, 2), paint, cx, h + 0.4, cz + sz);
  for (const sx of [-3.6, 3.6]) b.put(boxGeo(1.3, 1.6, 9.6, 2), paint, cx + sx, h + 1.9, cz);
  b.put(boxGeo(3, 2, 3, 1), paint, cx, h + 3.5, cz - 2);
  b.put(boxGeo(2.2, 2.2, 2.2, 1), paint, cx + 2.4, h - 2, cz - 4);
  b.put(boxGeo(2.0, 1.0, 0.05, 1), glass, cx + 2.4, h - 1.8, cz - 5.12, 0, false, false);
}

function buildForklift(b: Batch, x: number, z: number, yaw: number, paint: THREE.Material, dark: THREE.Material, rubber: THREE.Material, glass: THREE.Material) {
  const M = (lx: number, ly: number, lz: number, rx = 0) => {
    const m = mat4(lx, ly, lz, rx, 0, 0);
    return mat4(x, 0, z, 0, yaw, 0).multiply(m);
  };
  b.add(boxGeo(1.3, 0.9, 2.3, 1), paint, M(0, 0.75, 0));
  b.add(boxGeo(1.32, 0.7, 0.6, 1), dark, M(0, 0.85, -1.2)); // counterweight
  b.add(boxGeo(0.5, 0.5, 0.5, 1), dark, M(0, 1.45, -0.2)); // seat
  for (const sx of [-0.55, 0.55])
    for (const sz of [-0.8, 0.55]) b.add(boxGeo(0.07, 1.2, 0.07, 1), dark, M(sx, 1.8, sz));
  b.add(boxGeo(1.25, 0.06, 1.5, 1), dark, M(0, 2.42, -0.12));
  for (const sx of [-0.35, 0.35]) b.add(boxGeo(0.12, 2.8, 0.12, 1), dark, M(sx, 1.5, 1.2));
  b.add(boxGeo(0.9, 0.5, 0.1, 1), dark, M(0, 0.6, 1.3));
  for (const sx of [-0.3, 0.3]) b.add(boxGeo(0.12, 0.05, 1.2, 1), dark, M(sx, 0.18, 1.9));
  const wheel = new THREE.CylinderGeometry(0.33, 0.33, 0.28, 14).rotateZ(Math.PI / 2);
  for (const sx of [-0.62, 0.62]) for (const sz of [-0.75, 0.75]) b.add(wheel, rubber, M(sx, 0.33, sz));
  b.add(boxGeo(1.1, 0.06, 0.06, 1), glass, M(0, 2.0, 0.56));
}

function buildShip(group: THREE.Group, b: Batch, shipZ: number, cont: { x: number; y: number; z: number; ry: number; color: number }[], R: () => number, aniso: number) {
  const L = 190, B = 32;
  const hull = new THREE.Shape();
  hull.moveTo(-L / 2 + 6, -B / 2);
  hull.lineTo(L / 2 - 24, -B / 2);
  hull.quadraticCurveTo(L / 2 - 4, -B / 2 + 2, L / 2, 0);
  hull.quadraticCurveTo(L / 2 - 4, B / 2 - 2, L / 2 - 24, B / 2);
  hull.lineTo(-L / 2 + 6, B / 2);
  hull.quadraticCurveTo(-L / 2, B / 2, -L / 2, B / 2 - 6);
  hull.lineTo(-L / 2, -B / 2 + 6);
  hull.quadraticCurveTo(-L / 2, -B / 2, -L / 2 + 6, -B / 2);
  const ext = (y0: number, y1: number) => {
    const g = new THREE.ExtrudeGeometry(hull, { depth: y1 - y0, bevelEnabled: false, curveSegments: 10 });
    g.rotateX(Math.PI / 2);
    g.translate(0, y1, 0);
    const uv = g.attributes.uv;
    const pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + pos.getZ(i)) / 6, pos.getY(i) / 6);
    return g;
  };
  const hullNavy = pbr('rusty_metal_02', aniso, { color: 0x1d2a44, metalness: 0.4, roughness: 0.6, noMap: true, normalScale: 0.5, noRough: true });
  const hullRed = pbr('rusty_metal_02', aniso, { color: 0x8d2a22, metalness: 0.3, roughness: 0.7, noMap: true, noRough: true });
  const deckMat = pbr('rusty_metal_02', aniso, { color: 0x6e6f69, metalness: 0.5, roughness: 0.8, normalScale: 0.6 });
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.5, metalness: 0.2 });
  const winMat = new THREE.MeshStandardMaterial({
    map: canvasTex(64, 64, (g) => {
      g.fillStyle = '#ecebe6';
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#1f2b35';
      g.fillRect(8, 18, 48, 20);
    }),
    roughness: 0.4,
  });
  const sx = 0, sz = shipZ;
  b.put(ext(-5, -0.9), hullRed, sx, 0, sz, 0, false, false);
  b.put(ext(-0.9, 11), hullNavy, sx, 0, sz, 0, true, false);
  // deck plane
  const dg = new THREE.ShapeGeometry(hull).rotateX(Math.PI / 2);
  dg.scale(0.98, 1, 0.94);
  const uv = dg.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 6, uv.getY(i) / 6);
  b.put(dg, deckMat, sx, 11.02, sz, 0, false, true);
  // bulwark white stripe
  b.put(ext(10.6, 11.2), whiteM, sx, 0, sz, 0, false, false);
  // name on bow
  const nameMat = new THREE.MeshStandardMaterial({
    map: signTex([{ text: 'AURORA KESTREL', size: 110, color: '#f2f2ee' }], '#1d2a44', 1024, 160),
    roughness: 0.6,
  });
  b.put(new THREE.PlaneGeometry(30, 4.6), nameMat, sx + 52, 7.5, sz - B / 2 - 0.05, Math.PI, false, false);
  b.put(new THREE.PlaneGeometry(30, 4.6), nameMat, sx - 40, 7.5, sz - B / 2 - 0.05, Math.PI, false, false);
  // superstructure at stern
  const ax = sx - L / 2 + 16;
  b.put(boxGeo(14, 22, 24, 3), winMat, ax, 11 + 11, sz);
  b.put(boxGeo(14.2, 0.4, 24.2, 3), whiteM, ax, 11 + 22.2, sz);
  b.put(boxGeo(6, 2.6, B + 2, 2), whiteM, ax + 3, 31, sz);
  b.put(boxGeo(0.1, 1.2, B, 1), new THREE.MeshStandardMaterial({ color: 0x14202a, metalness: 0.8, roughness: 0.1 }), ax + 6.06, 31.3, sz, 0, false, false);
  b.put(boxGeo(5, 10, 6, 2), new THREE.MeshStandardMaterial({ color: 0xc63b2c, roughness: 0.6 }), ax - 6, 28, sz);
  b.put(boxGeo(5.1, 1.4, 6.1, 2), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 }), ax - 6, 33.6, sz);
  b.put(new THREE.CylinderGeometry(0.15, 0.15, 10, 6), whiteM, ax + 2, 38, sz);
  // container bays on deck
  const rows = 12;
  for (let bay = 0; bay < 11; bay++) {
    const bx = ax + 16 + bay * 13.4;
    if (bx > L / 2 - 30) break;
    for (let r = 0; r < rows; r++) {
      const zz = sz - (rows * 2.5) / 2 + r * 2.5 + 1.25;
      const tiers = 2 + Math.floor(R() * 4) - (r === 0 || r === rows - 1 ? 1 : 0);
      for (let t = 0; t < tiers; t++) cont.push({ x: bx, y: 11.05 + t * CONTAINER_H, z: zz, ry: 0, color: Math.floor(R() * LIVERIES.length) });
    }
  }
  // mooring lines from bollards to the hull
  const ropeM = new THREE.MeshStandardMaterial({ color: 0xd8cfae, roughness: 0.9 });
  const E = HALF + 2;
  for (const x of [-E + 4, -E + 16, E - 16, E - 4]) {
    b.add(beam(new THREE.Vector3(x, 0.7, E - 1.15), new THREE.Vector3(x + Math.sign(x) * 10, 9.5, sz - B / 2 + 1), 0.06, 4), ropeM, undefined, false, false);
  }
  void group;
}

// =====================================================================

function update(dt: number, time: number) {
  void dt;
  if (waterMat?.userData.uTime) waterMat.userData.uTime.value = time;
  for (const t of trolleys) {
    const s = 0.5 - 0.5 * Math.cos(time * t.speed + t.phase);
    t.obj.position.z = 46 + (L(36) - 36) + s * 64; // travel follows the (spread-out) crane leg rows
  }
  if (gulls) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3(1.4, 1.4, 1.4);
    gulls.birds.forEach((g, i) => {
      const a = time * g.sp + g.ph;
      p.set(g.cx + Math.cos(a) * g.r, g.h + Math.sin(time * 0.7 + i) * 1.5, g.cz + Math.sin(a) * g.r);
      const heading = Math.atan2(-Math.sin(a) * Math.sign(g.sp), Math.cos(a) * Math.sign(g.sp));
      const flap = Math.sin(time * 7 + i * 2) * 0.5;
      const bank = g.sp > 0 ? -0.3 : 0.3;
      e.set(0, heading, bank + flap);
      m.compose(p, q.setFromEuler(e), sc);
      gulls!.wingR.setMatrixAt(i, m);
      e.set(0, heading, bank - flap);
      m.compose(p, q.setFromEuler(e), sc);
      gulls!.wingL.setMatrixAt(i, m);
    });
    gulls.wingL.instanceMatrix.needsUpdate = true;
    gulls.wingR.instanceMatrix.needsUpdate = true;
  }
}

export const HARBOR: MapDef = {
  id: 'harbor',
  name: 'Dockside Harbor',
  description: 'A busy container pier at midday. Weave between stacked boxes, duck under the gantry cranes and keep off the quay edge.',
  env: {
    hdr: '/assets/env/sky_1k.hdr',
    background: '#9cc3e0',
    fog: { color: '#b9cfe0', near: 150, far: 620 },
    // glare pass: pale sunlit concrete washed out to white (sun 3.3, env 0.9, exposure 1.0)
    sun: { color: '#fff1dc', intensity: 2.9, dir: [0.42, 0.8, 0.42] },
    hemi: { sky: '#cfe3ff', ground: '#5d5a54', intensity: 0.38 },
    exposure: 0.93,
    envIntensity: 0.68,
  },
  pickups: [
    [0, 0], [0, 20], [-26, 40], [24, 45], [-52, 24], [52, 8], [-30, -24], [20, -32], [-2, -38], [-50, -48], [50, -52], [30, 10], [-22, 14], [0, 54], [-54, -2], [48, -27],
  ].map(([x, z]) => [L(x), L(z)] as [number, number]),
  build,
  update,
};

// re-export for tooling
export { normalTex };
