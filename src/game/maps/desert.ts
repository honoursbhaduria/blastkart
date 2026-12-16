import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Arena, Box } from '../arena';
import type { MapDef } from './types';
import {
  Batch, aabb, beam, boxGeo, canvasTex, containerFrameGeo, containerGeo, CONTAINER_H, CONTAINER_L, CONTAINER_W, decalAtlas, fbm, mat4, normalTex,
  pbr, pixelTex, ringSpawns, rng, rotAabb, signTex, stainTex, vnoise, woodTex, chevronTex, paintedMat,
} from './helpers';

/* =====================================================================
 * CANYON OUTPOST — an abandoned desert fuel stop at the bottom of a
 * sandstone canyon. Cliffs ring the arena; a road leaves through a gap
 * in the west wall.
 * ===================================================================== */

const HALF = 76;
/** Layout scale vs the original 60 m half-size: props are spread out by this factor, not scaled. */
const LS = 1.27;
/** Scale a layout coordinate. */
const L = (v: number) => Math.round(v * LS * 10) / 10;

let windmillRotor: THREE.Object3D | null = null;
let weeds: { mesh: THREE.InstancedMesh; items: { x: number; z: number; s: number; sp: number; ph: number; rot: number }[] } | null = null;
let heatShimmer = 0;

// ---------- textures ----------
function sandTextures() {
  const P = 8;
  const height = (u: number, v: number) => {
    const rip = Math.sin((v * 46 + fbm(u * P, v * P, 0, 3, 41, P) * 6) * Math.PI * 2) * 0.25;
    return rip + fbm(u * P * 2, v * P * 2, 1, 4, 42, P * 2) * 0.8;
  };
  const map = pixelTex(512, 512, (u, v) => {
    const n = fbm(u * P, v * P, 0, 5, 43, P);
    const g = fbm(u * 64, v * 64, 3, 2, 44, 64);
    const k = 0.82 + n * 0.3 + (g - 0.5) * 0.12;
    const pebble = vnoise(u * 180, v * 180, 0, 45, 180) > 0.93 ? 0.75 : 1;
    return [214 * k * pebble, 168 * k * pebble, 118 * k * pebble];
  });
  const nrm = normalTex(256, height, 3);
  return { map, nrm };
}

function sandstoneTextures() {
  const P = 4;
  const band = (v: number, u: number) => {
    const w = v * 9 + (fbm(u * P, v * 2, 0, 3, 51, P) - 0.5) * 1.2;
    return w;
  };
  const palette = [
    [196, 112, 66], [214, 140, 90], [180, 94, 56], [222, 166, 112], [170, 86, 52], [206, 126, 78], [226, 176, 122], [188, 104, 62], [204, 136, 86],
  ];
  const map = pixelTex(512, 512, (u, v) => {
    const w = band(v, u);
    const i = Math.floor(w);
    const f = w - i;
    const c0 = palette[((i % 9) + 9) % 9];
    const c1 = palette[(((i + 1) % 9) + 9) % 9];
    const t = Math.pow(f, 6);
    const streak = fbm(u * 24, v * 3, 2, 3, 52, 24);
    const grit = fbm(u * 64, v * 64, 4, 2, 53, 64);
    const k = 0.8 + streak * 0.28 + (grit - 0.5) * 0.18 - (f > 0.92 ? 0.07 : 0);
    return [(c0[0] * (1 - t) + c1[0] * t) * k, (c0[1] * (1 - t) + c1[1] * t) * k, (c0[2] * (1 - t) + c1[2] * t) * k];
  });
  const nrm = normalTex(256, (u, v) => {
    const w = band(v, u);
    const f = w - Math.floor(w);
    return (f > 0.92 ? -0.25 : 0) + fbm(u * 16, v * 16, 5, 4, 54, 16) * 1.4 + fbm(u * 24, v * 3, 2, 3, 52, 24) * 0.5;
  }, 4);
  return { map, nrm };
}

// ---------- rock formation (displaced cylinder with strata ledges) ----------
function rockGeo(r: number, h: number, seed: number, capFlare = 0.0) {
  const seg = 40, rings = 22;
  const g = new THREE.CylinderGeometry(r, r, h, seg, rings, false);
  g.translate(0, h / 2, 0);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const lean = (vnoise(seed, 3, 0, 9) - 0.5) * 0.5;
  const leanA = vnoise(seed, 5, 0, 9) * Math.PI * 2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const rr = Math.hypot(x, z);
    const t = y / h;
    // profile: flared skirt, waist, optional cap overhang, rounded shoulder
    let prof = 1.0 + 0.22 * Math.pow(Math.max(0, 1 - t * 3.2), 2) - 0.16 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5);
    prof += capFlare * Math.pow(Math.max(0, (t - 0.7) / 0.3), 1.5) * 0.6;
    if (t > 0.86) prof *= 1 - 0.3 * Math.pow((t - 0.86) / 0.14, 2);
    const ledge = Math.floor(y / 2.6 + vnoise(a * 1.5, 0, 0, seed) * 0.8);
    prof *= 1 + (vnoise(ledge, 0, 0, seed + 7) - 0.5) * 0.12;
    // big lobes (low freq) + detail
    const lobe = fbm(Math.cos(a) * 0.9 + 5, Math.sin(a) * 0.9 + 5, y * 0.05, 2, seed) - 0.5;
    const det = fbm(Math.cos(a) * 3 + 9, Math.sin(a) * 3 + 9, y * 0.35, 3, seed + 3) - 0.5;
    const dz = lobe * 0.75 + det * (y < 0.05 ? 0.1 : 0.28);
    const nr = r * (prof + dz);
    const lx = Math.cos(leanA) * lean * t * t * r, lz = Math.sin(leanA) * lean * t * t * r;
    if (rr > 1e-3) {
      pos.setX(i, Math.cos(a) * nr + lx);
      pos.setZ(i, Math.sin(a) * nr + lz);
      if (y > h - 0.01) pos.setY(i, h - 0.2 + det * 1.4);
    } else if (y > h - 0.01) {
      pos.setX(i, lx);
      pos.setZ(i, lz);
      pos.setY(i, h + 0.5);
    }
    uv.setXY(i, (a * r) / 9, y / 16 + seed * 0.37);
  }
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

/** Plus-shaped pair of AABBs plus a centre square approximating a round footprint. The square fills the
 *  deep 90-degree notches of the plus so karts can't wedge into them (and they match the rock visuals better). */
function roundBoxes(boxes: Box[], x: number, z: number, r: number) {
  boxes.push(aabb(x, z, r * 2 * 0.98, r * 2 * 0.62), aabb(x, z, r * 2 * 0.62, r * 2 * 0.98), aabb(x, z, r * 1.6, r * 1.6));
}

function boulderGeo(r: number, seed: number) {
  const g = new THREE.IcosahedronGeometry(r, 2);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    const n = fbm(v.x / r * 1.3 + 3, v.y / r * 1.3, v.z / r * 1.3, 3, seed);
    v.multiplyScalar(0.75 + n * 0.55);
    v.y *= 0.7;
    pos.setXYZ(i, v.x, v.y, v.z);
    uv.setXY(i, (v.x + v.z) / 7, v.y / 7);
  }
  g.computeVertexNormals();
  return g;
}

// ---------- build ----------
function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const group = new THREE.Group();
  group.name = 'desert';
  const boxes: Box[] = [];
  const b = new Batch();
  const R = rng(9137);

  // materials
  const sand = sandTextures();
  const sandMat = new THREE.MeshStandardMaterial({ map: sand.map, normalMap: sand.nrm, roughness: 0.96, vertexColors: true });
  sandMat.normalScale.setScalar(0.8);
  const stone = sandstoneTextures();
  const rockMat = new THREE.MeshStandardMaterial({ map: stone.map, normalMap: stone.nrm, roughness: 0.92, vertexColors: true });
  rockMat.normalScale.setScalar(1.2);
  const rockMatPlain = new THREE.MeshStandardMaterial({ map: stone.map, normalMap: stone.nrm, roughness: 0.92 });
  rockMatPlain.normalScale.setScalar(1.2);
  const asphalt = pbr('asphalt_02', aniso, { color: 0xc9b9a6 });
  const concrete = pbr('concrete_floor_worn_001', aniso, { color: 0xe2d6c4 });
  const rust = pbr('rusty_metal_02', aniso, { metalness: 0.5 });
  const rustTint = (c: number) => pbr('rusty_metal_02', aniso, { color: c, metalness: 0.45 });
  const paint = (c: number, rough = 0.6) => pbr('rusty_metal_02', aniso, { color: c, metalness: 0.25, roughness: rough, noMap: true, normalScale: 0.3, noRough: true });
  const wood = new THREE.MeshStandardMaterial({ map: woodTex(7, [150, 118, 86]), roughness: 0.9 });
  const darkWood = new THREE.MeshStandardMaterial({ map: woodTex(8, [96, 74, 56]), roughness: 0.92 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x2a2f33, metalness: 0.8, roughness: 0.25 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: 0.95 });
  const stainMat = new THREE.MeshStandardMaterial({ map: stainTex('40,30,22'), transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  const hazardChev = paintedMat(chevronTex('#1b1b1b', '#e8b10f'), aniso, 0.7);
  const chevRW = paintedMat(chevronTex('#b8261d', '#f1ece2'), aniso, 0.7);

  // ---------------- sand floor ----------------
  {
    const S = 2 * HALF + 90;
    const g = new THREE.PlaneGeometry(S, S, 80, 80).rotateX(-Math.PI / 2);
    const pos = g.attributes.position, uv = g.attributes.uv;
    const col: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      uv.setXY(i, x / 9, z / 9);
      const n = fbm(x * 0.02, z * 0.02, 0, 4, 61);
      const n2 = fbm(x * 0.09, z * 0.09, 1, 3, 62);
      const k = 0.84 + n * 0.26 + (n2 - 0.5) * 0.1;
      col.push(k, k * 0.97, k * 0.92);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, sandMat);
    m.receiveShadow = true;
    group.add(m);
  }

  // ---------------- canyon walls (heightfield ring) ----------------
  const gapZ = L(28); // road exits west through a gap centred at z = gapZ
  {
    const S = 520, N = 200;
    const g = new THREE.PlaneGeometry(S, S, N, N).rotateX(-Math.PI / 2);
    const pos = g.attributes.position, uv = g.attributes.uv;
    const col: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const p = 8;
      const d = Math.pow(Math.pow(Math.abs(x), p) + Math.pow(Math.abs(z), p), 1 / p) - HALF;
      const start = 2.5 + fbm(x * 0.03, z * 0.03, 0, 3, 71) * 14;
      const rise = 5 + fbm(x * 0.05, z * 0.05, 2, 2, 72) * 8;
      let H = 20 + fbm(x * 0.012, z * 0.012, 4, 4, 73) * 38;
      // canyon gap to the west
      const gap = x < 0 ? Math.exp(-Math.pow((z - gapZ) / 13, 2)) : 0;
      H *= 1 - gap * 0.93;
      let t = (d - start) / rise;
      t = Math.max(0, Math.min(1, t));
      let h = H * (t * t * (3 - 2 * t));
      // terraces
      const step = 4.2;
      const q = h / step;
      const fq = q - Math.floor(q);
      const terr = (Math.floor(q) + Math.pow(fq, 4)) * step;
      h = h * 0.4 + terr * 0.6;
      h += (fbm(x * 0.15, z * 0.15, 6, 3, 74) - 0.5) * 2.2 * Math.min(1, t * 3);
      // far plateau undulation
      if (d > start + rise) h += (fbm(x * 0.02, z * 0.02, 8, 3, 75) - 0.5) * 10;
      if (d < start - 1) h = -0.3;
      pos.setY(i, h);
      uv.setXY(i, (x + z) / 18, h / 26 + (fbm(x * 0.01, z * 0.01, 3, 2, 77) - 0.5) * 0.6);
      const shade = 0.82 + fbm(x * 0.04, z * 0.04, 9, 3, 76) * 0.3;
      const base = Math.max(0, 1 - h / 4); // sand-dusted toe
      col.push(shade * (1 + base * 0.08), shade * (1 + base * 0.05), shade * (1 - base * 0.02));
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // drop fully-buried triangles to save fill
    const idx = g.index!.array;
    const keep: number[] = [];
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], c = idx[i + 1], e = idx[i + 2];
      if (pos.getY(a) <= -0.29 && pos.getY(c) <= -0.29 && pos.getY(e) <= -0.29) continue;
      keep.push(a, c, e);
    }
    g.setIndex(keep);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, rockMat);
    m.receiveShadow = true;
    m.castShadow = true;
    group.add(m);
  }

  // ---------------- rock formations inside the arena ----------------
  const formation = (x: number, z: number, r: number, h: number, seed: number, flare = 0) => {
    const rg = rockGeo(r, h, seed, flare);
    b.put(rg, rockMatPlain, x, -0.2, z, R() * 6);
    // collider radius from the actual rock silhouette at kart height (90th percentile of the base ring), so karts
    // neither clip into bulges nor hit invisible walls
    const rp = rg.attributes.position;
    const rad: number[] = [];
    for (let i = 0; i < rp.count; i++) if (rp.getY(i) < 1.4) rad.push(Math.hypot(rp.getX(i), rp.getZ(i)));
    rad.sort((p, q) => p - q);
    const rk = rad.length ? rad[Math.floor(rad.length * 0.9)] : r * 1.08;
    roundBoxes(boxes, x, z, Math.max(r * 1.0, Math.min(r * 1.35, rk)));
    // scree boulders at the foot
    for (let i = 0; i < 6; i++) {
      const a = R() * Math.PI * 2;
      const br = 0.25 + R() * 0.45;
      b.put(boulderGeo(br, seed + i), rockMatPlain, x + Math.cos(a) * (r * 1.12 + br * 0.4), br * 0.25, z + Math.sin(a) * (r * 1.12 + br * 0.4), R() * 6);
    }
  };
  formation(0, L(-2), 5.8, 17, 101, 0.25);
  formation(L(11.5), L(10.5), 2.8, 10, 102, 0.45);
  formation(L(-38), L(-22), 7.6, 22, 103, 0.08);
  formation(L(40), L(14), 5.2, 13, 104, 0.2);
  formation(L(-8), L(-40), 4.4, 11, 105, 0.35);
  formation(L(16), L(44), 3.8, 9, 106, 0.3);
  formation(L(-50), L(-48), 3.2, 8, 107, 0.4);
  formation(L(14), L(-46), 3.4, 8, 108, 0.3);

  // boulders around the cliff toe (outside the drivable square)
  for (let i = 0; i < 90; i++) {
    const t = R() * 4;
    const side = Math.floor(t);
    const o = (t - side) * 2 * HALF - HALF;
    const out = HALF + 1.5 + R() * 6;
    const [x, z] = [[o, -out], [out, o], [o, out], [-out, o]][side];
    if (x < 0 && Math.abs(z - gapZ) < 12) continue;
    const br = 0.4 + R() * 1.6;
    b.put(boulderGeo(br, 300 + i), rockMatPlain, x, br * 0.2, z, R() * 6);
  }

  // ---------------- gas station: RIMROCK FUEL ----------------
  const st = { x: L(-30), z: gapZ };
  {
    // forecourt pad + road to the west gap
    const pad = new THREE.PlaneGeometry(34, 30).rotateX(-Math.PI / 2);
    const puv = pad.attributes.uv, ppos = pad.attributes.position;
    for (let i = 0; i < puv.count; i++) puv.setXY(i, ppos.getX(i) / 6, ppos.getZ(i) / 6);
    const padMat = asphalt.clone();
    padMat.polygonOffset = true;
    padMat.polygonOffsetFactor = -1;
    padMat.polygonOffsetUnits = -1;
    b.put(pad, padMat, st.x, 0.01, st.z + 6, 0, false, true);
    const road = new THREE.PlaneGeometry(220, 9).rotateX(-Math.PI / 2);
    const ruv = road.attributes.uv, rpos = road.attributes.position;
    for (let i = 0; i < ruv.count; i++) ruv.setXY(i, rpos.getX(i) / 6, rpos.getZ(i) / 6);
    b.put(road, padMat, st.x - 17 - 110, 0.01, gapZ, 0, false, true);
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xd9b23a, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    for (let x = st.x - 20; x > -280; x -= 7) b.put(new THREE.PlaneGeometry(3.2, 0.18).rotateX(-Math.PI / 2), lineMat, x, 0.02, gapZ, 0, false, true);
    for (let i = 0; i < 14; i++) {
      const s = 1.5 + R() * 3.5;
      b.add(new THREE.PlaneGeometry(s, s * 0.7).rotateX(-Math.PI / 2), stainMat, mat4(st.x + (R() - 0.5) * 28, 0.022, st.z + 6 + (R() - 0.5) * 24, 0, R() * 6, 0), false, true);
    }

    // canopy
    const white = paint(0xd9d3c8, 0.75);
    const red = paint(0xb03a2a, 0.6);
    const teal = paint(0x3fa39b, 0.65);
    for (const sx of [-8, 8])
      for (const sz of [-4, 4]) {
        b.put(boxGeo(0.6, 5.4, 0.6, 1), red, st.x + sx, 2.7, st.z + sz);
        b.put(boxGeo(0.66, 0.9, 0.66, 1), hazardChev, st.x + sx, 0.45, st.z + sz);
        boxes.push(aabb(st.x + sx, st.z + sz, 0.8, 0.8));
      }
    b.put(boxGeo(20, 0.5, 11, 3), white, st.x, 5.55, st.z);
    const fascia = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'RIMROCK FUEL', size: 70, color: '#fff6e6' }], '#3fa39b', 1024, 96),
      roughness: 0.6,
    });
    const fasciaG = boxGeo(20.2, 1.0, 11.2, 50);
    // map the fascia texture across the long faces
    const fuv = fasciaG.attributes.uv, fnor = fasciaG.attributes.normal;
    for (let i = 0; i < fuv.count; i++) {
      const nz = Math.abs(fnor.getZ(i)) > 0.5;
      const nx = Math.abs(fnor.getX(i)) > 0.5;
      if (nz || nx) fuv.setXY(i, i % 2 === 0 ? 0 : 1, fuv.getY(i) > 0 ? 1 : 0);
    }
    fuv.needsUpdate = true;
    {
      const g = new THREE.BoxGeometry(20.2, 1.0, 11.2);
      b.put(g, teal, st.x, 6.3, st.z);
      b.put(new THREE.BoxGeometry(20.3, 0.18, 11.3), red, st.x, 5.85, st.z);
      const front = new THREE.PlaneGeometry(14, 0.9);
      b.put(front, fascia, st.x, 6.3, st.z - 5.62, Math.PI, false, false);
      b.put(front, fascia, st.x, 6.3, st.z + 5.62, 0, false, false);
    }
    // canopy downlights
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3dc, emissiveIntensity: 1.2 });
    for (const sx of [-5, 0, 5]) for (const sz of [-2.5, 2.5]) b.put(new THREE.PlaneGeometry(1.2, 1.2).rotateX(Math.PI / 2), lightMat, st.x + sx, 5.29, st.z + sz, 0, false, false);
    // pump island
    b.put(boxGeo(1.4, 0.25, 6, 1), concrete, st.x, 0.125, st.z);
    const pumpBody = paint(0x4fb0a6, 0.5);
    const pumpScreen = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'DIESEL', size: 44, color: '#1b1b1b' }, { text: '$ 3.89', size: 40, color: '#a8322a' }], '#efe6cf', 256, 192),
      roughness: 0.6,
    });
    for (const dz of [-1.6, 1.6]) {
      b.put(boxGeo(0.9, 1.9, 0.6, 1), pumpBody, st.x, 1.2, st.z + dz);
      b.put(boxGeo(0.95, 0.35, 0.65, 1), red, st.x, 2.3, st.z + dz);
      for (const sx of [-0.46, 0.46]) b.put(new THREE.PlaneGeometry(0.5, 0.38), pumpScreen, st.x + sx * 1.001, 1.65, st.z + dz, sx < 0 ? -Math.PI / 2 : Math.PI / 2, false, false);
      b.add(beam(new THREE.Vector3(st.x - 0.46, 1.3, st.z + dz), new THREE.Vector3(st.x - 0.9, 0.3, st.z + dz + 0.4), 0.03, 4), rubber);
    }
    boxes.push(aabb(st.x, st.z, 1.6, 6.2));

    // store building
    const sx = st.x, sz = st.z + 15.5;
    const stucco = pbr('concrete_floor_worn_001', aniso, { color: 0xe7cfaa, normalScale: 1.2 });
    b.put(boxGeo(14, 4.6, 7, 3), stucco, sx, 2.3, sz);
    b.put(boxGeo(14.8, 0.35, 7.8, 3), teal, sx, 4.75, sz);
    b.put(boxGeo(14.06, 0.5, 7.06, 3), teal, sx, 0.25, sz);
    b.put(boxGeo(14.04, 0.18, 7.04, 3), red, sx, 3.9, sz);
    // windows & door on the front (-z)
    const boardMat = darkWood;
    b.put(boxGeo(4.2, 1.9, 0.08, 2), glass, sx - 3.6, 1.9, sz - 3.52, 0, false, false);
    b.put(boxGeo(4.2, 1.9, 0.08, 1.5), boardMat, sx + 3.6, 1.9, sz - 3.53, 0, false, false); // boarded window
    b.put(boxGeo(1.3, 2.4, 0.08, 1), red, sx, 1.2, sz - 3.52, 0, false, false);
    const storeSign = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'RIMROCK', size: 80, color: '#a8322a' }, { text: 'FUEL · SUPPLY · COLD DRINKS', size: 30, color: '#3a2a1c' }], '#eee3c9', 1024, 256, '#a8322a'),
      roughness: 0.7,
    });
    b.put(new THREE.PlaneGeometry(9, 2.2), storeSign, sx, 6.1, sz - 3.3, Math.PI, true, false);
    b.put(boxGeo(9.4, 2.5, 0.2, 2), wood, sx, 6.1, sz - 3.15, 0, true, false);
    // awning
    b.put(boxGeo(14, 0.12, 2.2, 2), rust, sx, 3.2, sz - 4.6, 0);
    for (const ax of [-6.6, 6.6]) b.put(boxGeo(0.14, 3.2, 0.14, 1), darkWood, ax + sx, 1.6, sz - 5.6, 0);
    boxes.push(aabb(sx, sz - 0.6, 14.4, 8.4));
    // AC unit + vent on roof
    b.put(boxGeo(1.6, 0.9, 1.2, 1), paint(0xa9aaa3), sx + 4, 5.4, sz + 1.5);

    // tall pole sign
    const px = L(-14), pz = L(38);
    b.put(boxGeo(0.45, 11, 0.45, 2), paint(0x7a7d80, 0.5), px, 5.5, pz);
    const poleSign = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'RIMROCK', size: 96, color: '#f4efe4' }, { text: 'FUEL', size: 82, color: '#ffcf4a' }, { text: 'LAST GAS 90 MI', size: 34, color: '#f4efe4' }], '#a8322a', 512, 512, '#f4efe4'),
      roughness: 0.6,
      emissive: 0xffffff,
      emissiveIntensity: 0.05,
    });
    poleSign.emissiveMap = poleSign.map;
    b.put(boxGeo(5.4, 5.4, 0.5, 2), paint(0x2a2a2a), px, 12.5, pz);
    b.put(new THREE.PlaneGeometry(5.2, 5.2), poleSign, px, 12.5, pz - 0.26, Math.PI, false, false);
    b.put(new THREE.PlaneGeometry(5.2, 5.2), poleSign, px, 12.5, pz + 0.26, 0, false, false);
    boxes.push(aabb(px, pz, 0.9, 0.9));

    // tyre stack + ice chest by the store
    const tyre = new THREE.TorusGeometry(0.38, 0.17, 8, 16).rotateX(Math.PI / 2);
    for (let i = 0; i < 4; i++) b.put(tyre, rubber, sx - 7.9, 0.17 + i * 0.32, sz - 1.5);
    boxes.push(aabb(sx - 7.9, sz - 1.5, 1.3, 1.3));
  }

  // ---------------- water tower: DRY CREEK ----------------
  {
    const tx = L(34), tz = L(-30);
    const steel = paint(0x8f8a82, 0.55);
    const tankMat = new THREE.MeshStandardMaterial({
      map: canvasTex(1024, 256, (g) => {
        g.fillStyle = '#a3503a';
        g.fillRect(0, 0, 1024, 256);
        g.fillStyle = '#e9dcc0';
        g.fillRect(0, 18, 1024, 10);
        g.fillRect(0, 228, 1024, 10);
        const r = rng(5);
        for (let i = 0; i < 200; i++) {
          g.fillStyle = `rgba(120,70,40,${r() * 0.18})`;
          g.fillRect(r() * 1024, r() * 256, 2 + r() * 4, 20 + r() * 90);
        }
        g.font = 'italic 900 104px "Saira Extra Condensed", Impact, sans-serif';
        g.fillStyle = '#f1e6cc';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('DRY CREEK', 256, 128);
        g.fillText('DRY CREEK', 768, 128);
      }),
      normalMap: rust.normalMap,
      roughness: 0.65,
      metalness: 0.4,
    });
    const legH = 11;
    const LEG = 3.6;
    for (const sx of [-LEG, LEG])
      for (const sz of [-LEG, LEG]) {
        b.add(beam(new THREE.Vector3(tx + sx, 0, tz + sz), new THREE.Vector3(tx + sx * 0.85, legH, tz + sz * 0.85), 0.22, 8), steel);
        b.put(boxGeo(0.9, 0.3, 0.9, 1), concrete, tx + sx, 0.15, tz + sz);
        boxes.push(aabb(tx + sx, tz + sz, 1.0, 1.0));
      }
    // cross bracing (above kart height)
    const lv = (y: number) => LEG - (LEG * 0.15 * y) / legH;
    for (const [y0, y1] of [[3.2, 7], [7, legH]]) {
      for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
        b.add(beam(new THREE.Vector3(tx + ax * lv(y0), y0, tz + az * lv(y0)), new THREE.Vector3(tx + bx * lv(y1), y1, tz + bz * lv(y1)), 0.05, 4), steel);
        b.add(beam(new THREE.Vector3(tx + bx * lv(y0), y0, tz + bz * lv(y0)), new THREE.Vector3(tx + ax * lv(y1), y1, tz + az * lv(y1)), 0.05, 4), steel);
      }
      b.put(boxGeo(lv(y0) * 2, 0.16, 0.16, 1), steel, tx, y0, tz - lv(y0));
      b.put(boxGeo(lv(y0) * 2, 0.16, 0.16, 1), steel, tx, y0, tz + lv(y0));
    }
    b.put(new THREE.CylinderGeometry(4.6, 4.6, 0.3, 28), darkWood, tx, legH + 0.15, tz);
    const tank = new THREE.CylinderGeometry(4.0, 4.0, 5.2, 36, 1, true);
    b.put(tank, tankMat, tx, legH + 2.9, tz);
    b.put(new THREE.ConeGeometry(4.3, 2.0, 36), steel, tx, legH + 6.5, tz);
    b.put(new THREE.SphereGeometry(0.3, 8, 6), steel, tx, legH + 7.6, tz);
    // catwalk rail
    b.put(new THREE.TorusGeometry(4.5, 0.04, 4, 40).rotateX(Math.PI / 2), steel, tx, legH + 1.2, tz);
    // ladder
    b.add(beam(new THREE.Vector3(tx + LEG + 0.4, 0, tz - 0.3), new THREE.Vector3(tx + LEG * 0.85 + 0.7, legH + 0.3, tz - 0.3), 0.04, 4), steel);
    b.add(beam(new THREE.Vector3(tx + LEG + 0.4, 0, tz + 0.3), new THREE.Vector3(tx + LEG * 0.85 + 0.7, legH + 0.3, tz + 0.3), 0.04, 4), steel);
    // outlet pipe

  }

  // ---------------- windmill pump + stock tank + corral fence ----------------
  {
    const wx = L(50), wz = L(-50);
    const steel = paint(0x77746e, 0.6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(beam(new THREE.Vector3(wx + sx * 1.2, 0, wz + sz * 1.2), new THREE.Vector3(wx + sx * 0.25, 12, wz + sz * 0.25), 0.07, 5), steel);
    for (let y = 2; y < 12; y += 2.5) {
      const w = 1.2 - (0.95 * y) / 12;
      b.add(new THREE.TorusGeometry(w * 1.41, 0.03, 4, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4), steel, mat4(wx, y, wz));
    }
    boxes.push(aabb(wx, wz, 2.8, 2.8));
    const rotor = new THREE.Group();
    const rb = new Batch();
    const blade = boxGeo(0.35, 1.8, 0.03, 1);
    blade.translate(0, 1.4, 0);
    for (let i = 0; i < 16; i++) rb.add(blade, paint(0xd8d4cb, 0.5), mat4(0, 0, 0, 0, 0.35, (i / 16) * Math.PI * 2));
    rb.add(new THREE.TorusGeometry(1.4, 0.04, 4, 24), steel);
    rb.add(new THREE.TorusGeometry(2.25, 0.04, 4, 32), steel);
    rb.flush(rotor);
    const head = new THREE.Group();
    head.position.set(wx, 12.4, wz);
    head.rotation.y = -0.6;
    rotor.position.set(0, 0, 0.6);
    head.add(rotor);
    const hb = new Batch();
    hb.add(boxGeo(0.4, 0.4, 1.2, 1), steel);
    hb.add(boxGeo(0.08, 0.08, 3.4, 1), steel, mat4(0, 0, -2.2));
    const vane = new THREE.MeshStandardMaterial({
      map: signTex([{ text: 'AERO-STAR', size: 60, color: '#2a2a2a' }], '#d8cfbf', 256, 128),
      roughness: 0.6,
      side: THREE.DoubleSide,
    });
    hb.add(new THREE.PlaneGeometry(2.2, 1.1).rotateY(Math.PI / 2), vane, mat4(0, 0.2, -3.8));
    hb.flush(head);
    group.add(head);
    windmillRotor = rotor;
    // stock tank
    const tank = new THREE.CylinderGeometry(2.5, 2.5, 0.85, 32, 1, true);
    const tmat = rustTint(0xb0aaa0);
    tmat.side = THREE.DoubleSide;
    b.put(tank, tmat, L(40), 0.425, L(-50));
    const water = new THREE.MeshStandardMaterial({ color: 0x3b4a3c, roughness: 0.1 });
    b.put(new THREE.CircleGeometry(2.45, 32).rotateX(-Math.PI / 2), water, L(40), 0.7, L(-50), 0, false, true);
    roundBoxes(boxes, L(40), L(-50), 2.55);
  }

  // ---------------- wooden fences (post & rail) ----------------
  const fence = (x0: number, z0: number, x1: number, z1: number, broken = 0.15) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 2.6));
    const yaw = Math.atan2(x1 - x0, z1 - z0);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      b.add(boxGeo(0.18, 1.5, 0.18, 1), darkWood, mat4(x, 0.72, z, (R() - 0.5) * 0.08, yaw, (R() - 0.5) * 0.08));
      if (i < n) {
        const mx = x + (x1 - x0) / n / 2, mz = z + (z1 - z0) / n / 2;
        const seg = len / n;
        for (const y of [0.55, 1.1]) {
          if (R() < broken) {
            b.add(boxGeo(0.06, 0.14, seg * 0.9, 1), wood, mat4(mx, y * 0.5, mz, 0.5, yaw, 0.3));
          } else b.add(boxGeo(0.06, 0.14, seg + 0.1, 1), wood, mat4(mx, y, mz, 0, yaw, (R() - 0.5) * 0.04));
        }
      }
    }
    boxes.push(rotAabb((x0 + x1) / 2, (z0 + z1) / 2, 0.5, len + 0.3, yaw));
  };
  fence(L(28), L(-52), L(28), L(-41));
  fence(L(-6), L(-22), L(8), L(-22));
  fence(L(-44), L(16), L(-34), L(16));

  // ---------------- wrecked cars ----------------
  const car = (x: number, z: number, yaw: number, color: number, pickup: boolean) => {
    const body = rustTint(color);
    const side = new THREE.Shape();
    const Lh = 2.35;
    side.moveTo(-Lh, 0.35);
    side.lineTo(Lh, 0.35);
    side.lineTo(Lh, 0.95);
    side.lineTo(Lh - 0.9, 1.05);
    if (pickup) {
      side.lineTo(0.2, 1.05);
      side.lineTo(0.0, 1.7);
      side.lineTo(-1.0, 1.7);
      side.lineTo(-1.15, 1.05);
    } else {
      side.lineTo(0.9, 1.1);
      side.lineTo(0.35, 1.6);
      side.lineTo(-1.1, 1.6);
      side.lineTo(-1.6, 1.1);
    }
    side.lineTo(-Lh, 1.0);
    side.closePath();
    const g = new THREE.ExtrudeGeometry(side, { depth: 1.8, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 });
    g.translate(0, 0, -0.9);
    g.rotateY(-Math.PI / 2); // length along z
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2, uv.getY(i) / 2);
    const sink = -0.12 - R() * 0.1;
    const tilt = (R() - 0.5) * 0.08;
    const M = mat4(x, sink, z, tilt, yaw, (R() - 0.5) * 0.06);
    b.add(g, body, M);
    // glass (dark, broken)
    const w = boxGeo(1.6, 0.42, 0.04, 1);
    b.add(w, glass, M.clone().multiply(mat4(0, pickup ? 1.4 : 1.35, pickup ? 0.1 : 0.62, pickup ? 0 : -0.75, 0, 0)), false, false);
    // wheels: some missing
    const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.25, 14).rotateZ(Math.PI / 2);
    for (const sx of [-0.85, 0.85])
      for (const sz of [-1.5, 1.5]) if (R() > 0.3) b.add(wheel, rubber, M.clone().multiply(mat4(sx, 0.36, sz)));
    boxes.push(rotAabb(x, z, 2.0, 4.9, yaw));
  };
  car(L(14), L(-14), 0.5, 0x6fc2ba, false);
  car(L(-16), L(10), -1.1, 0xd0563a, true);
  car(L(30), L(36), 2.2, 0xd8b04a, false);
  car(L(-48), L(4), 0.3, 0x7fb0d8, true);

  // ---------------- oil barrels ----------------
  const barrelMats = [paint(0x9c2f25, 0.55), paint(0x2c4f7a, 0.55), rustTint(0xb08060), paint(0xc9a227, 0.55)];
  const barrelG = new THREE.CylinderGeometry(0.3, 0.3, 0.88, 16);
  const ribG = new THREE.TorusGeometry(0.305, 0.02, 4, 16).rotateX(Math.PI / 2);
  const barrels = (x: number, z: number, n: number) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const bx = x + (i % 3) * 0.66 - 0.66 + (R() - 0.5) * 0.08;
      const bz = z + Math.floor(i / 3) * 0.66 - 0.33 + (R() - 0.5) * 0.08;
      const m = barrelMats[Math.floor(R() * barrelMats.length)];
      if (i === n - 1 && R() < 0.6) {
        // tipped barrel
        const M = mat4(bx + 0.9, 0.3, bz + 0.6, Math.PI / 2, R() * 6, 0);
        b.add(barrelG, m, M);
        minX = Math.min(minX, bx + 0.3);
        maxX = Math.max(maxX, bx + 1.5);
        minZ = Math.min(minZ, bz);
        maxZ = Math.max(maxZ, bz + 1.2);
        continue;
      }
      b.put(barrelG, m, bx, 0.44, bz);
      b.put(ribG, m, bx, 0.3, bz);
      b.put(ribG, m, bx, 0.6, bz);
      minX = Math.min(minX, bx - 0.3);
      maxX = Math.max(maxX, bx + 0.3);
      minZ = Math.min(minZ, bz - 0.3);
      maxZ = Math.max(maxZ, bz + 0.3);
    }
    boxes.push({ minX: minX - 0.05, maxX: maxX + 0.05, minZ: minZ - 0.05, maxZ: maxZ + 0.05 });
  };
  barrels(L(-48), L(44), 5);
  barrels(L(23), L(-21), 4);
  barrels(L(-4), L(30), 6);
  barrels(L(30), L(2), 3);

  // ---------------- painted tyre stacks & chevron blocks ----------------
  {
    const tyre = new THREE.TorusGeometry(0.42, 0.2, 8, 18).rotateX(Math.PI / 2);
    const tm = [0xb8261d, 0xf1ece2, 0xe8b10f, 0x2b2b2b, 0x3fa39b].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
    const tyreWall = (x: number, z: number, n: number, alongX: boolean, a: number, c: number) => {
      for (let i = 0; i < n; i++) {
        const tx = x + (alongX ? (i - (n - 1) / 2) * 0.95 : 0), tz = z + (alongX ? 0 : (i - (n - 1) / 2) * 0.95);
        const hgt = 2 + ((i * 7) % 3 === 0 ? 1 : 0);
        for (let k = 0; k < hgt; k++) b.put(tyre, tm[(i + k) % 2 ? a : c], tx, 0.2 + k * 0.38, tz);
      }
      const len = n * 0.95 + 0.3;
      boxes.push(alongX ? aabb(x, z, len, 1.3) : aabb(x, z, 1.3, len));
    };
    tyreWall(L(-20), L(-20), 6, false, 0, 1);
    tyreWall(L(24), L(14), 5, true, 2, 3);
    tyreWall(L(-30), 0, 5, true, 4, 1);
    const block = (x: number, z: number, yaw: number, m: THREE.Material) => {
      const g = new THREE.BoxGeometry(2.4, 1.1, 1.0);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.2, uv.getY(i));
      b.put(g, m, x, 0.55, z, yaw);
      boxes.push(rotAabb(x, z, 2.4, 1.0, yaw));
    };
    block(L(-52), L(20), Math.PI / 2, chevRW);
    block(L(-52), L(36), Math.PI / 2, chevRW);
    block(L(4), L(50), 0, hazardChev);
    block(L(48), L(-30), Math.PI / 2, hazardChev);
  }

  // ---------------- workshop shed, trailer, shrubs, tyre tracks ----------------
  {
    // corrugated workshop (sun-bleached turquoise doors, rusty walls)
    const wx = L(46), wz = L(30);
    const wall = rustTint(0xd9a27a);
    b.put(boxGeo(10, 4.2, 8, 3), wall, wx, 2.1, wz);
    const roof = new THREE.CylinderGeometry(4.6, 4.6, 10.4, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2);
    roof.scale(1, 0.35, 1);
    b.put(roof, rustTint(0xb9a089), wx, 4.2, wz);
    const doorMat = paint(0x4fb0a6, 0.7);
    b.put(boxGeo(4.2, 3.4, 0.1, 2), doorMat, wx - 1.5, 1.7, wz - 4.03);
    b.put(boxGeo(0.12, 3.4, 0.12, 1), paint(0xeee8dc), wx - 1.5, 1.7, wz - 4.1);
    const garageSign = new THREE.MeshStandardMaterial({ map: signTex([{ text: 'BUZZARD', size: 70, color: '#f3ead6' }, { text: 'AUTO REPAIR', size: 40, color: '#ffcf4a' }], '#b03a2a', 512, 192, '#f3ead6'), roughness: 0.7 });
    b.put(new THREE.PlaneGeometry(5, 1.9), garageSign, wx + 2.2, 3.2, wz - 4.08, Math.PI, false, false);
    boxes.push(aabb(wx, wz, 10.2, 8.2));

    // old travel trailer
    const tx = L(-34), tz = L(-44);
    const shell = paint(0xe6e1d4, 0.5);
    const tg = new THREE.CapsuleGeometry(1.25, 5.2, 6, 14).rotateZ(Math.PI / 2);
    tg.scale(1, 1.05, 1);
    b.put(tg, shell, tx, 1.55, tz, 0);
    b.put(boxGeo(7.6, 0.35, 2.52, 2), paint(0x3fa39b, 0.6), tx, 1.35, tz);
    b.put(boxGeo(1.4, 0.7, 0.05, 1), glass, tx - 1.2, 2.3, tz - 1.27, 0, false, false);
    b.put(boxGeo(1.4, 0.7, 0.05, 1), glass, tx + 1.8, 2.3, tz - 1.27, 0, false, false);
    for (const sxx of [-0.4, 0.4]) b.add(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12).rotateX(Math.PI / 2), rubber, mat4(tx + sxx, 0.34, tz - 1.2));
    b.add(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12).rotateX(Math.PI / 2), rubber, mat4(tx, 0.34, tz + 1.2));
    b.put(boxGeo(1.4, 0.1, 0.1, 1), paint(0x555555), tx + 4.4, 0.6, tz);
    boxes.push(aabb(tx + 0.3, tz, 8.4, 2.8));

    // dry shrubs (instanced, no collision)
    const blades: THREE.BufferGeometry[] = [];
    const r3 = rng(21);
    for (let i = 0; i < 26; i++) {
      const h = 0.35 + r3() * 0.55;
      const bl = new THREE.ConeGeometry(0.025, h, 3, 1, true);
      bl.translate(0, h / 2, 0);
      bl.rotateZ(0.25 + r3() * 0.75);
      bl.rotateY(r3() * Math.PI * 2);
      blades.push(bl.toNonIndexed());
    }
    const shrubG = mergeGeometries(blades, false)!;
    shrubG.computeVertexNormals();
    const shrubM = new THREE.MeshStandardMaterial({ color: 0xa99568, roughness: 1, side: THREE.DoubleSide });
    const n = 110;
    const shr = new THREE.InstancedMesh(shrubG, shrubM, n);
    const col = new THREE.Color();
    let placed = 0;
    for (let tries = 0; tries < 800 && placed < n; tries++) {
      const x = (R() - 0.5) * (2 * HALF + 14), z = (R() - 0.5) * (2 * HALF + 14);
      if (boxes.some((bb) => x > bb.minX - 1.2 && x < bb.maxX + 1.2 && z > bb.minZ - 1.2 && z < bb.maxZ + 1.2)) continue;
      if (Math.abs(z - gapZ) < 6 && x < -20) continue;
      const s2 = 0.5 + R() * 1.1;
      shr.setMatrixAt(placed, mat4(x, 0, z, 0, R() * 6, 0, s2, s2 * (0.7 + R() * 0.5), s2));
      shr.setColorAt(placed, col.setHSL(0.1 + R() * 0.06, 0.2 + R() * 0.15, 0.45 + R() * 0.15));
      placed++;
    }
    shr.count = placed;
    shr.castShadow = true;
    shr.receiveShadow = true;
    group.add(shr);

    // tyre tracks across the sand
    const trackTex = canvasTex(64, 256, (g) => {
      g.clearRect(0, 0, 64, 256);
      for (const x0 of [6, 42]) {
        for (let y = 0; y < 256; y += 6) {
          g.fillStyle = `rgba(95,62,38,${0.18 + Math.random() * 0.1})`;
          g.fillRect(x0, y, 16, 3);
        }
      }
    });
    const trackMat = new THREE.MeshStandardMaterial({ map: trackTex, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const track = (pts: [number, number][]) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
        const len = Math.hypot(x1 - x0, z1 - z0);
        const g = new THREE.PlaneGeometry(2.0, len).rotateX(-Math.PI / 2);
        const uv = g.attributes.uv;
        for (let k = 0; k < uv.count; k++) uv.setY(k, (uv.getY(k) * len) / 8);
        b.add(g, trackMat, mat4((x0 + x1) / 2, 0.015, (z0 + z1) / 2, 0, Math.atan2(x1 - x0, z1 - z0), 0), false, true);
      }
    };
    const T = (pts: [number, number][]) => pts.map(([x, z]) => [L(x), z === gapZ ? z : L(z)] as [number, number]);
    track(T([[-50, gapZ], [-30, 22], [-12, 18], [6, 22], [26, 22], [44, 22]]));
    track(T([[-20, 30], [-22, 6], [-26, -10], [-20, -30], [0, -30], [20, -38], [34, -40]]));
    track(T([[46, 24], [40, 0], [22, -6], [8, -18]]));
  }

  // ---------------- storage container shed ----------------
  {
    const c = new THREE.Mesh(containerGeo(), rustTint(0x7f8f76));
    c.position.set(L(16), CONTAINER_H / 2, L(26));
    c.castShadow = c.receiveShadow = true;
    group.add(c);
    const f = new THREE.Mesh(containerFrameGeo(), rustTint(0x5e6a58));
    f.position.copy(c.position);
    f.castShadow = true;
    group.add(f);
    boxes.push(aabb(L(16), L(26), CONTAINER_L + 0.1, CONTAINER_W + 0.1));
    // sand drift against it
    const drift = new THREE.CylinderGeometry(1.2, 1.6, CONTAINER_L * 0.8, 10, 1).rotateZ(Math.PI / 2).scale(1, 0.4, 1);
    b.put(drift, sandMat, L(16), 0, L(26) + 1.6, 0, false, true);
  }

  // ---------------- roadside: barricade at the gap, telephone poles ----------------
  {
    const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: 'ROAD CLOSED', size: 64, color: '#1d1d1d' }], '#f0e8d8', 512, 128), roughness: 0.7 });
    const stripe = new THREE.MeshStandardMaterial({
      map: canvasTex(128, 32, (g) => {
        g.fillStyle = '#f2ede2';
        g.fillRect(0, 0, 128, 32);
        g.fillStyle = '#c23a22';
        for (let x = -32; x < 160; x += 32) {
          g.beginPath();
          g.moveTo(x, 32);
          g.lineTo(x + 16, 0);
          g.lineTo(x + 32, 0);
          g.lineTo(x + 16, 32);
          g.fill();
        }
      }),
      roughness: 0.7,
    });
    for (const dz of [-3.2, 3.2]) {
      const bx = -HALF - 1.6, bz = gapZ + dz;
      const plank = new THREE.BoxGeometry(0.1, 0.35, 3.2);
      const uv = plank.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 2.5);
      b.put(plank, stripe, bx, 1.0, bz);
      b.put(plank, stripe, bx, 0.55, bz);
      for (const e of [-1.4, 1.4]) {
        b.add(boxGeo(0.08, 1.2, 0.08, 1), wood, mat4(bx + 0.25, 0.6, bz + e, 0, 0, 0.25));
        b.add(boxGeo(0.08, 1.2, 0.08, 1), wood, mat4(bx - 0.25, 0.6, bz + e, 0, 0, -0.25));
      }
    }
    b.put(new THREE.PlaneGeometry(3.2, 0.8), sign, -HALF - 1.5, 1.6, gapZ, Math.PI / 2, false, false);
    b.put(boxGeo(0.1, 1.7, 0.1, 1), wood, -HALF - 1.6, 0.85, gapZ);
    barrels(-HALF - 3, gapZ - 6, 3);
    boxes.pop(); // decorative (outside the square)

    // telephone poles along the road
    const poles: THREE.Vector3[] = [];
    for (let i = 0; i < 9; i++) {
      const x = -HALF - 4 - i * 26, z = gapZ + 7.5;
      const tilt = (R() - 0.5) * 0.06;
      b.add(new THREE.CylinderGeometry(0.16, 0.2, 9, 8), darkWood, mat4(x, 4.5, z, tilt, 0, tilt));
      b.add(boxGeo(0.14, 0.14, 2.2, 1), darkWood, mat4(x, 8.4, z));
      poles.push(new THREE.Vector3(x, 8.5, z));
    }
    const wireM = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.7 });
    for (let i = 0; i < poles.length - 1; i++)
      for (const o of [-0.9, 0.9]) {
        const a = poles[i].clone().add(new THREE.Vector3(0, 0, o));
        const c = poles[i + 1].clone().add(new THREE.Vector3(0, 0, o));
        const mid = a.clone().lerp(c, 0.5).add(new THREE.Vector3(0, -0.9, 0));
        b.add(beam(a, mid, 0.015, 3), wireM, undefined, false, false);
        b.add(beam(mid, c, 0.015, 3), wireM, undefined, false, false);
      }
  }

  // painted ground text on the forecourt
  {
    const atlas = decalAtlas(['PUMP 1', 'NO SMOKING', 'STOP', 'SLOW', 'OUTPOST', 'DIESEL', '', ''], 'rgba(238,232,220,0.85)');
    const decal = (idx: number, x: number, z: number, w: number, yaw: number) => {
      const g = new THREE.PlaneGeometry(w, w / 4).rotateX(-Math.PI / 2);
      const uv = g.attributes.uv;
      const cu = (idx % 2) * 0.5, cv = 1 - (Math.floor(idx / 2) + 1) * 0.25;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, cu + uv.getX(i) * 0.5, cv + uv.getY(i) * 0.25);
      b.add(g, atlas, mat4(x, 0.025, z, 0, yaw, 0), false, true);
    };
    decal(0, st.x + 3.2, st.z, 4, Math.PI / 2);
    decal(2, st.x - 14, gapZ, 4.5, -Math.PI / 2);
    decal(1, st.x, st.z + 8.5, 5, Math.PI);
  }

  // ---------------- tumbleweeds (animated, no collision) ----------------
  {
    const parts: THREE.BufferGeometry[] = [];
    const r2 = rng(11);
    const twig = new Batch();
    const tmat = new THREE.MeshStandardMaterial({ color: 0x9c8058, roughness: 1 });
    for (let i = 0; i < 70; i++) {
      const a = new THREE.Vector3(r2() - 0.5, r2() - 0.5, r2() - 0.5).normalize().multiplyScalar(0.2 + r2() * 0.35);
      const c = new THREE.Vector3(r2() - 0.5, r2() - 0.5, r2() - 0.5).normalize().multiplyScalar(0.3 + r2() * 0.3);
      twig.add(beam(a, c, 0.018, 3), tmat);
    }
    const tmp = new THREE.Group();
    const [mesh] = twig.flush(tmp);
    void parts;
    const im = new THREE.InstancedMesh(mesh.geometry, tmat, 6);
    im.castShadow = true;
    im.frustumCulled = false;
    group.add(im);
    weeds = {
      mesh: im,
      items: Array.from({ length: 6 }, () => ({ x: (R() - 0.5) * 2 * HALF, z: (R() - 0.5) * 2 * HALF, s: 0.9 + R() * 0.8, sp: 2.2 + R() * 2.5, ph: R() * 6, rot: 0 })),
    };
  }

  b.flush(group);
  const spawns = ringSpawns(boxes, HALF - 8, 16, 3.5, 10);
  update(0, 0);
  return { group, boxes, half: HALF, spawns };
}

function update(dt: number, time: number) {
  heatShimmer = time;
  if (windmillRotor) windmillRotor.rotation.z = -time * 1.6;
  if (weeds) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    weeds.items.forEach((w, i) => {
      w.x += w.sp * dt;
      w.z += Math.sin(time * 0.3 + w.ph) * 0.6 * dt;
      if (w.x > HALF + 4) w.x = -HALF - 4;
      w.rot += (w.sp * dt) / (0.5 * w.s);
      const hop = Math.abs(Math.sin(time * 2.2 + w.ph)) * 0.35;
      p.set(w.x, 0.45 * w.s + hop, w.z);
      e.set(0, 0, -w.rot);
      s.setScalar(w.s);
      m.compose(p, q.setFromEuler(e), s);
      weeds!.mesh.setMatrixAt(i, m);
    });
    weeds.mesh.instanceMatrix.needsUpdate = true;
  }
}
void heatShimmer;

export const DESERT: MapDef = {
  id: 'desert',
  name: 'Canyon Outpost',
  description: 'A sun-baked fuel stop at the bottom of a sandstone canyon. Hoodoos, wrecks and a rusting water tower give cover; the cliffs give no way out.',
  env: {
    hdr: '/assets/env/sky_1k.hdr',
    background: '#e7c9a0',
    fog: { color: '#e2c49c', near: 110, far: 460 },
    // glare pass: bright sand under a 3.7 sun clipped to white; keep the heat, lose the blow-out
    sun: { color: '#ffe0b5', intensity: 3.25, dir: [0.3, 0.9, -0.32] },
    hemi: { sky: '#ffe9c9', ground: '#a0704a', intensity: 0.42 },
    exposure: 0.94,
    envIntensity: 0.62,
  },
  pickups: [
    [0, 14], [0, -16], [-22, -4], [20, 0], [-28, 18], [-52, 28], [-30, 52], [34, -21], [40, -6], [52, 18], [16, 52], [-50, -36], [2, -52], [-24, -38], [50, -16], [-6, 40],
  ].map(([x, z]) => [L(x), L(z)] as [number, number]),
  build,
  update,
};
