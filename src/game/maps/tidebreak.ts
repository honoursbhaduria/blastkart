import * as THREE from 'three';
import type { Arena } from '../arena';
import type { MapDef } from './types';
import { canvasTex, pbr, rng, worldUV, xform } from './common';
import { fbm, makeWaterMaterial, pixelTex, signTex, vnoise } from './helpers';
import { Field, flat, flatHoles, looseSpawns, stoneTex, teamBase, teamCloth, teamGlow, turfTex } from './twobase';

/*
 * TIDEBREAK FORT — two-base team map on a sea-fort island at golden hour.
 * half = 108 (216 m square). Mirror-symmetric across x = 0:
 *   BLAZE bastion west (core at x = -88), ION bastion east (x = +88).
 * Routes between the bastions:
 *   north  : BATTERY WALK — grass terrace with ruined gun pits and rampart fragments (cover-rich)
 *   centre : CAUSEWAY — open sea road north of the headland, tidal pools as hazards (fastest)
 *   tunnel : CASEMATE TUNNEL — two vaulted brick casemates through the rock headland, joined by the open
 *            lighthouse court in the middle
 *   south  : HARBOUR — inner harbour front (boathouses) and the outer quay around the basin (longest)
 * Sea all round beyond the sea walls; the lighthouse stands on the headland.
 */

const HALF = 108;
const BASE_X = 88;
const SUN: [number, number, number] = [-0.62, 0.32, 0.5];

let seaMat: THREE.MeshStandardMaterial | null = null;
let beamPivot: THREE.Object3D | null = null;

function brickTex(seed: number, base: [number, number, number], mortar: [number, number, number]) {
  const r = rng(seed);
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = `rgb(${mortar.join(',')})`;
    g.fillRect(0, 0, w, h);
    const bh = 32, bw = 64;
    for (let y = 0; y < h; y += bh)
      for (let x = -bw; x < w; x += bw) {
        const off = (y / bh) % 2 ? bw / 2 : 0;
        const k = 0.75 + r() * 0.4;
        g.fillStyle = `rgb(${base[0] * k | 0},${base[1] * k | 0},${base[2] * k | 0})`;
        g.fillRect(x + off + 2, y + 2, bw - 4, bh - 4);
      }
    // salt bloom and grime
    for (let i = 0; i < 500; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(240,235,220,${r() * 0.12})` : `rgba(30,25,20,${r() * 0.15})`;
      g.fillRect(r() * w, r() * h, 4 + r() * 30, 2 + r() * 12);
    }
  });
}

function flagstoneTex(seed: number) {
  return pixelTex(256, 256, (u, v) => {
    // irregular slabs from cell noise
    const P = 6;
    const cu = u * P, cv = v * P;
    let d1 = 9, d2 = 9, id = 0;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const ci = Math.floor(cu) + i, cj = Math.floor(cv) + j;
        const wi = ((ci % P) + P) % P, wj = ((cj % P) + P) % P;
        const px = ci + vnoise(wi * 7.1, wj * 3.3, 0, seed, 0), pz = cj + vnoise(wi * 2.7, wj * 9.1, 0, seed + 1, 0);
        const d = Math.hypot(cu - px, cv - pz);
        if (d < d1) (d2 = d1), (d1 = d), (id = wi * 31 + wj);
        else if (d < d2) d2 = d;
      }
    const edge = d2 - d1 < 0.06 ? 0.5 : 1;
    const tone = 0.7 + vnoise(id, 0, 0, seed + 2, 0) * 0.42;
    const hue = vnoise(id, 5, 0, seed + 6, 0);
    const base = hue < 0.33 ? [176, 166, 148] : hue < 0.66 ? [150, 146, 140] : [186, 160, 128];
    const n = fbm(u * 32, v * 32, 0, 3, seed + 3, 32);
    const moss = Math.max(0, fbm(u * 6, v * 6, 2, 3, seed + 8, 6) - 0.62) * 2.2 * (edge < 1 ? 1.6 : 0.5);
    const k = edge * tone * (0.85 + n * 0.3);
    return [base[0] * k * (1 - moss * 0.4), base[1] * k * (1 - moss * 0.15), base[2] * k * (1 - moss * 0.55)];
  });
}

function sandTex(seed: number) {
  return pixelTex(256, 256, (u, v) => {
    const n = fbm(u * 8, v * 8, 0, 4, seed, 8);
    const k = 0.85 + n * 0.25;
    return [214 * k, 196 * k, 160 * k];
  });
}

function rockGeo(seed: number, sx: number, sy: number, sz: number) {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.4 + seed, v.y * 1.4, v.z * 1.4, 4, seed);
    v.multiplyScalar(0.72 + n * 0.6);
    if (v.y < -0.1) v.y = -0.1 - (v.y + 0.1) * 0.2; // flattened bottom
    p.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  g.computeVertexNormals();
  worldUV(g, 4);
  return g;
}

function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const F = new Field('tidebreak', HALF);
  const { B, group } = F;
  const r = rng(808);

  // ---- materials
  const flag = new THREE.MeshStandardMaterial({ map: flagstoneTex(5), roughness: 0.9 });
  flag.map!.repeat.set(1, 1);
  const cobble = pbr('concrete_floor_worn_001', { aniso, color: 0xb2a690 });
  const brickRed = new THREE.MeshStandardMaterial({ map: brickTex(3, [150, 74, 52], [120, 108, 94]), roughness: 0.9 });
  const brickBlue = new THREE.MeshStandardMaterial({ map: brickTex(4, [88, 96, 108], [130, 126, 116]), roughness: 0.9 });
  const vault = new THREE.MeshStandardMaterial({ map: brickTex(6, [128, 92, 70], [96, 88, 78]), roughness: 0.95 });
  vault.envMapIntensity = 0.3;
  const stone = new THREE.MeshStandardMaterial({ map: stoneTex(8, [150, 140, 122], 5, 0.96), roughness: 0.92 });
  const stoneDark = new THREE.MeshStandardMaterial({ map: stoneTex(9, [104, 98, 90], 5, 0.96), roughness: 0.95 });
  const rock = new THREE.MeshStandardMaterial({ map: stoneTex(10, [112, 104, 92], 3, 0.98), roughness: 0.95 });
  const grass = new THREE.MeshStandardMaterial({ map: turfTex(11, [96, 110, 58]), roughness: 0.95 });
  const sand = new THREE.MeshStandardMaterial({ map: sandTex(12), roughness: 1 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6d5038, roughness: 0.85 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x3f2e22, roughness: 0.9 });
  const slate = new THREE.MeshStandardMaterial({ color: 0x3c434c, roughness: 0.7 });
  const tile = new THREE.MeshStandardMaterial({ color: 0x8e4a34, roughness: 0.75 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x2a2826, metalness: 0.7, roughness: 0.55 });
  const white = new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.6 });
  const redPaint = new THREE.MeshStandardMaterial({ color: 0xa8261c, roughness: 0.55 });
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.72, 0.4).multiplyScalar(3) });
  const lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.8).multiplyScalar(4) });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b2830, metalness: 0.3, roughness: 0.12 });
  seaMat = makeWaterMaterial(0x14505a);
  seaMat.roughness = 0.22; // no glitter specks under the low sun
  const pool = makeWaterMaterial(0x235b5a);
  const glow = [teamGlow(0), teamGlow(1)];
  const arrowPaint = new THREE.MeshStandardMaterial({ color: 0xf2eee2, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  const cloth = [teamCloth(0), teamCloth(1)];
  const teamBrick = [brickRed, brickBlue];
  const teamTrim = [new THREE.MeshStandardMaterial({ color: 0xb84a1e, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: 0x1b6f95, roughness: 0.6 })];

  // ---- ground: island top (flagstones), sea all round
  // sunken water: tidal pools on the causeway and the harbour basin (holes in every floor layer)
  const HOLES = [
    { minX: -21, maxX: -11, minZ: 21, maxZ: 27 },
    { minX: 11, maxX: 21, minZ: 11, maxZ: 17 },
    { minX: -40, maxX: 40, minZ: -88, maxZ: -58 },
  ];
  for (const g of flatHoles(-HALF - 1, HALF + 1, -HALF - 1, HALF + 1, HOLES, 0, 9)) B.add(g, flag);
  {
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), seaMat);
    worldUV(sea.geometry, 14);
    sea.position.y = -2.6;
    sea.receiveShadow = true;
    group.add(sea);
  }
  // grass on the battery terrace, packed sand along the causeway, cobbled harbour roads
  B.add(flat(grass, 0, 72, HALF * 2, 72, 0.006, 5), grass);
  for (const g of flatHoles(-60, 60, 7, 31, HOLES, 0.007, 5)) B.add(g, sand);
  B.add(flat(cobble, 0, -98, HALF * 2, 20, 0.007, 4), cobble);
  B.add(flat(cobble, 0, -45, 92, 22, 0.007, 4), cobble);

  // ---- perimeter: sea wall (parapet on top of a battered stone face down to the sea)
  {
    for (let k = 0; k < 4; k++) {
      const pre = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2);
      const L = HALF * 2 + 3;
      B.box(stone, 0, -3, HALF + 2.5, L + 6, 8, 5, { pre, uv: 3 });
      B.box(stone, 0, 0.6, HALF + 0.75, L, 1.2, 1.5, { pre, uv: 2, cast: true });
      B.box(stoneDark, 0, 1.28, HALF + 0.75, L + 0.2, 0.16, 1.7, { pre, uv: 2 });
      // embrasures (merlons)
      for (let x = -HALF; x <= HALF; x += 6) B.box(stone, x, 1.9, HALF + 0.95, 3, 1.2, 1.1, { pre, uv: 2, cast: true });
    }
    // rocks at the waterline
    for (let i = 0; i < 70; i++) {
      const side = i % 4;
      const along = (r() * 2 - 1) * (HALF + 8);
      const out = HALF + 6 + r() * 10;
      const [x, z] = side === 0 ? [along, out] : side === 1 ? [along, -out] : side === 2 ? [out, along] : [-out, along];
      const s = 2 + r() * 4;
      const g = rockGeo(i, s * 1.3, s * 0.8, s);
      B.add(g, rock, xform(x, -2.4, z, 0, r() * 6, 0));
      g.dispose();
    }
  }

  // ---- CENTRE HEADLAND with the casemate tunnel (z = -14) and the open lighthouse court at x in [-7, 7]
  const TZ = -14;
  for (const s of [-1, 1] as const) {
    const a0 = s < 0 ? -32 : 7, a1 = s < 0 ? -7 : 32;
    F.tunnel({ axis: 'x', c: TZ, a0, a1, w: 10, h: 6.2, side: 14, top: 11, wall: vault, roof: vault, mass: rock, portal: stone, lamp, cap: grass, lights: 2, lightColor: 0xffb070 });
  }
  // the court: rock walls north/south (the tunnel masses already end at x = +-7; close the court sides)
  F.wall(rock, 0, TZ + 5 + 7, 14, 14, 11, { uv: 4 });
  F.wall(rock, 0, TZ - 5 - 7, 14, 14, 11, { uv: 4 });
  B.box(stone, 0, 5, TZ + 5.2, 14, 10, 0.5, { uv: 2 });
  B.box(stone, 0, 5, TZ - 5.2, 14, 10, 0.5, { uv: 2 });
  // court dressing: well, cannon balls, a lantern post
  F.wall(stone, 0, TZ + 3, 2.4, 2.4, 0.9);
  B.add(new THREE.TorusGeometry(1.0, 0.18, 6, 16).rotateX(Math.PI / 2), iron, xform(0, 0.95, TZ + 3));
  F.light(0xffb070, 50, 18, 0, 5, TZ);
  // rock boulders on top of the headland for a natural silhouette (visual only, above the masses)
  for (const [x, z, sx, sy, sz] of [
    [-22, -1, 12, 5, 7], [-18, -27, 13, 4, 7], [20, -2, 12, 5, 7], [21, -27, 13, 4, 7], [-2, -30, 9, 4, 5], [0, 3, 10, 4, 4],
  ] as const) {
    const g = rockGeo(x * 3 + z, sx, sy, sz);
    B.add(g, rock, xform(x, 10, z, 0, r() * 6, 0), { cast: true });
    g.dispose();
  }
  // the lighthouse on the north crest of the headland
  {
    const lx = 0, lz = 0;
    const tower = new THREE.CylinderGeometry(2.4, 3.4, 24, 20, 6);
    worldUV(tower, 3);
    B.add(tower, white, xform(lx, 11 + 12, lz), { cast: true });
    for (const y of [17, 25]) B.add(new THREE.CylinderGeometry(2.95 - (y - 11) * 0.04, 3.05 - (y - 11) * 0.04, 3, 20, 1, true), redPaint, xform(lx, y, lz));
    B.add(new THREE.CylinderGeometry(3.4, 3.4, 0.5, 20), iron, xform(lx, 35.2, lz), { cast: true });
    B.add(new THREE.CylinderGeometry(1.8, 1.8, 3, 12, 1, true), glass, xform(lx, 37, lz));
    B.add(new THREE.SphereGeometry(0.9, 12, 8), lens, xform(lx, 37, lz));
    B.add(new THREE.ConeGeometry(2.2, 2.2, 12), redPaint, xform(lx, 39.6, lz), { cast: true });
    for (let a = 0; a < 12; a++) B.box(iron, lx + Math.cos((a / 12) * Math.PI * 2) * 3.3, 36, lz + Math.sin((a / 12) * Math.PI * 2) * 3.3, 0.08, 1.2, 0.08);
    // rotating beam (additive cones)
    beamPivot = new THREE.Object3D();
    beamPivot.position.set(lx, 37, lz);
    const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.9, 0.7).multiplyScalar(0.07), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    for (const s of [-1, 1]) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(3.2, 60, 16, 1, true).translate(0, -30, 0).rotateZ((s * Math.PI) / 2), bm);
      beamPivot.add(c);
    }
    beamPivot.visible = false; // daylight: no visible beam
    group.add(beamPivot);
  }
  // CAUSEWAY tidal pools (sunken, solid) + mooring bollards
  for (const [x, z] of [[-16, 24], [16, 14]] as const) {
    const w = 9, d = 5;
    const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
    worldUV(g, 4);
    B.add(g, pool, xform(x, -0.5, z));
    g.dispose();
    B.box(stoneDark, x, -0.6, z - d / 2 - 0.2, w + 0.8, 1.4, 0.4, { uv: 2 });
    B.box(stoneDark, x, -0.6, z + d / 2 + 0.2, w + 0.8, 1.4, 0.4, { uv: 2 });
    B.box(stoneDark, x - w / 2 - 0.2, -0.6, z, 0.4, 1.4, d, { uv: 2 });
    B.box(stoneDark, x + w / 2 + 0.2, -0.6, z, 0.4, 1.4, d, { uv: 2 });
    B.box(stone, x, 0.15, z - d / 2 - 0.2, w + 0.8, 0.3, 0.4, { uv: 2 });
    B.box(stone, x, 0.15, z + d / 2 + 0.2, w + 0.8, 0.3, 0.4, { uv: 2 });
    B.box(stone, x - w / 2 - 0.2, 0.15, z, 0.4, 0.3, d, { uv: 2 });
    B.box(stone, x + w / 2 + 0.2, 0.15, z, 0.4, 0.3, d, { uv: 2 });
    F.solid(x - w / 2 - 0.4, x + w / 2 + 0.4, z - d / 2 - 0.4, z + d / 2 + 0.4);
  }
  // ---- HARBOUR basin (sunken water, solid) in the south centre
  {
    const x0 = -40, x1 = 40, z0 = -88, z1 = -58;
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2);
    worldUV(g, 10);
    const basin = makeWaterMaterial(0x0b2f3a);
    basin.envMapIntensity = 0.45;
    B.add(g, basin, xform(0, -2.2, (z0 + z1) / 2));
    g.dispose();
    for (const [x, z, sx, sz] of [[0, z0, x1 - x0 + 1, 1], [0, z1, x1 - x0 + 1, 1], [x0, (z0 + z1) / 2, 1, z1 - z0], [x1, (z0 + z1) / 2, 1, z1 - z0]] as const) {
      B.box(stone, x, -1.6, z, sx, 3.2, sz, { uv: 2 });
      B.box(stoneDark, x, 0.12, z, sx + 0.2, 0.24, sz + 0.2, { uv: 2 });
    }
    F.solid(x0 - 0.5, x1 + 0.5, z0 - 0.5, z1 + 0.5);
    // moored boats (hull + cabin)
    for (const [x, z, ry, c] of [[-22, -66, 0.1, 0x2f5a7a], [-4, -80, -0.05, 0xb84a1e], [18, -68, 0.2, 0xe2dccc], [30, -80, 0, 0x3f6b4a]] as const) {
      const hull = new THREE.CylinderGeometry(1.6, 1.0, 9, 10, 1).rotateZ(Math.PI / 2).scale(1, 0.55, 1);
      B.add(hull, new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }), xform(x, -1.6, z, 0, ry, 0), { cast: true });
      hull.dispose();
      B.box(white, x - 1, -0.6, z, 3, 1.4, 1.8, { ry, cast: true });
    }
    // pontoon fingers
    for (const x of [-12, 8, 26]) B.box(woodDark, x, -1.7, -73, 1.4, 0.3, 26);
  }

  // ---- the two halves (mirror across x = 0); s = -1 BLAZE (west), +1 ION (east)
  const spawns: Arena['spawns'] = [];
  for (const s of [-1, 1] as const) {
    const team = s < 0 ? 0 : 1;
    const X = (u: number) => s * u;
    const wallX = (u0: number, u1: number, z0: number, z1: number, h: number, mat: THREE.Material) =>
      F.wall(mat, X((u0 + u1) / 2), (z0 + z1) / 2, Math.abs(u1 - u0), Math.abs(z1 - z0), h, { uv: 3 });
    const tb = teamBrick[team];

    // bastion: north/south curtain walls with side gates, front walls flanking the main gate
    wallX(78, HALF, 30, 34, 4.2, tb);
    wallX(78, HALF, -34, -30, 4.2, tb);
    wallX(64, 68, 12, 34, 4.2, tb);
    wallX(64, 68, -34, -12, 4.2, tb);
    for (const z of [32, -32]) {
      B.box(stoneDark, X(93), 4.35, z, 30, 0.3, 4.4, { uv: 2 });
      for (let u = 79.5; u < HALF; u += 3) B.box(tb, X(u), 5.1, z + (z > 0 ? -1.6 : 1.6), 1.6, 1.2, 1.0, { cast: true }); // merlons
    }
    for (const z of [23, -23]) for (let zz = z - 10; zz <= z + 10; zz += 3) B.box(tb, X(65), 5.1, zz, 1.0, 1.2, 1.6, { cast: true });
    // route chevrons: tunnel mouth, causeway, quay, battery breach
    {
      const inward = s > 0 ? -Math.PI / 2 : Math.PI / 2;
      F.arrows(arrowPaint, X(46), TZ, inward, 3, 3.4);
      F.arrows(arrowPaint, X(58), 19, inward, 2, 3.4);
      F.arrows(arrowPaint, X(64), -98, inward, 3, 3.4);
      F.arrows(arrowPaint, X(35), 40, inward, 2, 3.0);
    }
    for (const z of [23, -23]) B.box(stoneDark, X(66), 4.35, z, 4.4, 0.3, 22.4, { uv: 2 });
    // corner bastion towers at the front gate (round, solid)
    for (const z of [12, -12]) {
      const g = new THREE.CylinderGeometry(3, 3.4, 7, 16);
      worldUV(g, 2);
      B.add(g, tb, xform(X(66), 3.5, z), { cast: true });
      g.dispose();
      B.add(new THREE.CylinderGeometry(3.3, 3.3, 0.4, 16), stoneDark, xform(X(66), 7.2, z));
      B.box(glow[team], X(66) - s * 3.0, 5.6, z, 0.06, 0.4, 2.2);
      F.solid(X(66) - 3.4, X(66) + 3.4, z - 3.4, z + 3.4);
    }
    spawns.push(...teamBase(F, team, X(BASE_X), 0, 'x', s < 0 ? 1 : -1, { apronFloor: '#b0a690', pylon: stone, barrier: stoneDark, pole: iron, dark: iron }, glow[team], cloth[team]));
    // the keep behind the bastion (outside the sea wall): tall tower block with the team trim
    {
      const kx = X(HALF + 14);
      B.box(tb, kx, 11, 0, 20, 22, 34, { uv: 3, cast: true });
      B.box(stoneDark, kx, 22.4, 0, 21, 0.8, 35, { uv: 2 });
      for (let z = -15; z <= 15; z += 3.5) B.box(stone, kx - s * 0.0, 23.4, z, 21, 1.2, 1.6, { uv: 2 });
      for (let z = -12; z <= 12; z += 6) B.box(glass, X(HALF + 3.95), 14, z, 0.08, 2.6, 1.2);
      B.box(teamTrim[team], X(HALF + 3.95), 18.5, 0, 0.1, 1.2, 30);
      const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: team === 0 ? 'BLAZE BASTION' : 'ION BASTION', size: 84, color: '#f2efe8' }], team === 0 ? '#6a2410' : '#0f3c52'), roughness: 0.6 });
      B.box(sign, X(HALF + 3.9), 9, 0, 0.08, 2.6, 12, { ry: 0 });
      // a flag on the keep
      B.box(iron, kx, 29, 0, 0.25, 12, 0.25);
      B.add(new THREE.PlaneGeometry(5, 3), cloth[team], xform(kx, 33, 2.6, 0, Math.PI / 2, 0));
    }

    // BATTERY WALK (north terrace): rampart separating it from the causeway with two breaches, gun pits, magazine
    wallX(6, 30, 34, 37, 2.2, stone);
    wallX(40, 62, 34, 37, 2.2, stone);
    B.box(grass, X(18), 2.22, 35.5, 24, 0.04, 3, { uv: 4 });
    // gun pits: four low curved wall segments approximated by short blocks around an open centre
    for (const [u, z] of [[28, 62], [56, 82], [24, 92]] as const) {
      const cx = X(u);
      for (const [dx, dz, sx, sz] of [[-5, 0, 1.4, 7], [5, 0, 1.4, 7], [0, 5, 7, 1.4]] as const) F.wall(stone, cx + dx, z + dz, sx, sz, 1.3);
      // cannon on a carriage
      B.box(woodDark, cx, 0.5, z + 1, 1.8, 0.8, 2.4, { cast: true });
      B.add(new THREE.CylinderGeometry(0.28, 0.42, 3.4, 12).rotateX(Math.PI / 2), iron, xform(cx, 1.15, z - 0.2, -0.12, 0, 0), { cast: true });
    }
    // ruined magazine (roofless block, cover in the middle of the terrace)
    wallX(4, 14, 60, 72, 3.2, stoneDark);
    B.box(tile, X(9), 3.4, 66, 10.6, 0.4, 12.6, { cast: true });
    // rampart fragments along the north
    for (const [u0, u1, z] of [[40, 50, 100], [70, 84, 64]] as const) wallX(u0, u1, z - 1.5, z + 1.5, 2.0, stone);

    // the causeway near the bastion: bollards and a stacked crate pile
    for (const z of [8, 22]) F.wall(iron, X(48), z, 0.8, 0.8, 1.0);
    F.wall(wood, X(42), 16, 3, 3, 2.2);
    B.box(woodDark, X(42), 2.3, 16, 3.1, 0.2, 3.1);

    // HARBOUR side: boathouses on the harbour front, net yard, quay cranes
    {
      const bx = X(20), bz = -44;
      F.wall(team === 0 ? brickRed : brickBlue, bx, bz, 9, 7, 4);
      const roof = new THREE.CylinderGeometry(0.01, 6.2, 3, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.8);
      B.add(roof, slate, xform(bx, 5.5, bz), { cast: true });
      roof.dispose();
      B.box(woodDark, bx, 1.6, bz + 3.55, 5, 3.2, 0.08);
    }
    // net yard SE/SW: lobster pot stacks + a fuel tank + quay crane
    for (const [u, z] of [[62, -50], [84, -62], [56, -78]] as const) {
      F.wall(woodDark, X(u), z, 3.4, 3.4, 1.8);
      B.box(iron, X(u), 1.9, z, 3.2, 0.1, 3.2);
    }
    {
      const tx = X(88), tz = -88;
      const g = new THREE.CylinderGeometry(3.4, 3.4, 5, 18);
      worldUV(g, 2);
      B.add(g, white, xform(tx, 2.5, tz), { cast: true });
      g.dispose();
      B.add(new THREE.CylinderGeometry(3.5, 3.5, 0.3, 18), teamTrim[team], xform(tx, 4.2, tz));
      F.solid(tx - 3.4, tx + 3.4, tz - 3.4, tz + 3.4);
    }
    {
      const cx = X(46), cz = -92;
      F.wall(iron, cx, cz, 2, 2, 1.2);
      B.box(team === 0 ? teamTrim[0] : teamTrim[1], cx, 6, cz, 1.2, 10, 1.2, { cast: true });
      B.box(iron, cx - s * 5, 11, cz + 0.0, 12, 0.8, 0.8, { cast: true });
      B.box(iron, cx - s * 10.5, 7.5, cz, 0.08, 7, 0.08);
    }
    // quay lamps
    for (const u of [30, 60, 90]) {
      B.box(iron, X(u), 2.5, -106, 0.18, 5, 0.18);
      B.box(lamp, X(u), 5, -105.6, 0.5, 0.4, 0.5);
    }
    for (const u of [20, 50, 80]) {
      B.box(iron, X(u), 2.5, 106, 0.18, 5, 0.18);
      B.box(lamp, X(u), 5, 105.6, 0.5, 0.4, 0.5);
    }
  }

  // distant headlands across the water + a far lighthouse
  for (const [x, z, sx, sy, sz] of [[-520, 380, 260, 90, 120], [420, 520, 300, 70, 140], [600, -300, 200, 110, 160], [-480, -520, 340, 60, 120]] as const) {
    const g = rockGeo(Math.abs(x) % 97, sx, sy, sz);
    B.add(g, new THREE.MeshStandardMaterial({ color: 0x55604c, roughness: 1 }), xform(x, -4, z));
    g.dispose();
  }

  const arena = F.finish(
    [...spawns, ...looseSpawns([[-30, 22], [30, 14], [0, 50], [0, 84], [-34, -46], [34, -46], [-60, -98], [60, -98], [-70, 80], [70, 80]])],
    [{ x: -BASE_X, z: 0 }, { x: BASE_X, z: 0 }],
    [{ x: 0, z: 19 }, { x: 0, z: -14 }, { x: 0, z: -98 }, { x: 0, z: 80 }, { x: 0, z: -45 }],
  );
  return arena;
}

const PICK_HALF: [number, number][] = [[40, 20], [46, -14], [60, 50], [40, 84], [86, 60], [70, -60], [74, -98], [52, -46], [90, -40]];

export const TIDEBREAK: MapDef = {
  id: 'tidebreak',
  name: 'Tidebreak Fort',
  description: 'Two bastions on a sea-fort island. Race the open causeway, cut through the casemate tunnel, or loop the harbour quay.',
  env: {
    hdr: '/assets/env/sky_1k.hdr',
    background: '#a9bccb',
    fog: { color: '#b4c3cf', near: 190, far: 900 },
    sun: { color: '#ffc488', intensity: 3.1, dir: SUN },
    hemi: { sky: '#d3dfe9', ground: '#4c5048', intensity: 0.5 },
    exposure: 1.02,
    envIntensity: 0.8,
  },
  pickups: [[0, -14], [0, 19], [0, -45], [0, -98], [0, 82], ...PICK_HALF, ...PICK_HALF.map(([x, z]) => [-x, z] as [number, number])],
  build,
  update(dt, time) {
    if (seaMat?.userData.uTime) seaMat.userData.uTime.value = time;
    if (beamPivot) beamPivot.rotation.y += dt * 0.6;
  },
};

