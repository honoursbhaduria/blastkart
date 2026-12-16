import * as THREE from 'three';
import type { Arena } from '../arena';
import type { MapDef } from './types';
import { canvasTex, jerseyGeometry, pbr, rng, worldUV, xform } from './common';
import { fbm, hazardTex, makeWaterMaterial, signTex } from './helpers';
import { Field, flat, looseSpawns, pines, rockGeo, stoneTex, teamBase, teamCloth, teamGlow, terrainRing, turfTex } from './twobase';

/*
 * SLUICE DAM — two-base team map below an alpine gravity dam, late morning.
 * half = 112 (224 m square). Mirror-symmetric across the spillway channel (z = 0):
 *   BLAZE base north-side z = -88 (turbine hall), ION base z = +88 (valve house).
 * The sunken spillway channel (|z| < 8) splits the map; three crossings:
 *   west  : POWERHOUSE CULVERT — 44 m enclosed tunnel through the powerhouse block (x = -70)
 *   centre: WEIR CREST — open 24 m deck between the sluice-gate towers (fast, exposed)
 *   east  : SERVICE BRIDGE — narrow steel truss bridge (x = 62) behind a switchback approach
 * The dam itself towers beyond the west wall; the river runs on east down the valley.
 */

const HALF = 112;
const BASE_Z = 88;
const SUN: [number, number, number] = [0.55, 0.78, 0.3];

let waterMat: THREE.MeshStandardMaterial | null = null;
let foamMat: THREE.MeshBasicMaterial | null = null;
let foamTex: THREE.Texture | null = null;

function terrainHeight(x: number, z: number) {
  const r = Math.hypot(x, z);
  const valley = 0.12 + 0.88 * THREE.MathUtils.smoothstep(Math.abs(z), 26, 150);
  const rise = Math.max(0, r - 135);
  let h = rise * 0.9 * (0.55 + 0.9 * fbm(x * 0.006 + 3, z * 0.006 + 7, 0, 4, 11)) * valley;
  h += rise > 0 ? (fbm(x * 0.03, z * 0.03, 1, 3, 12) - 0.5) * 6 * Math.min(1, rise / 40) : 0;
  // the river cut along z = 0 (east) / the dam gorge (west)
  h -= 7 * (1 - THREE.MathUtils.smoothstep(Math.abs(z), 9, 16));
  // mountains saturate (no needle peaks from the coarse far rings)
  return h > 0 ? 170 * (1 - Math.exp(-h / 170)) : h;
}

function foamTexture() {
  const r = rng(4);
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#9fb8bf';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.6})`;
      g.fillRect(r() * w, r() * h, 1 + r() * 3, 6 + r() * 40);
    }
  });
}

function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const F = new Field('sluice', HALF);
  const { B, group } = F;
  const r = rng(72);

  // ---- materials
  const pad = pbr('concrete_floor_worn_001', { aniso, color: 0xbab6ae });
  const damCon = pbr('concrete_floor_worn_001', { aniso, color: 0xd4d0c6 });
  const darkCon = pbr('concrete_floor_worn_001', { aniso, color: 0xaaa69e });
  const tunnelCon = pbr('concrete_floor_worn_001', { aniso, color: 0x9c968c, roughness: 0.95 });
  tunnelCon.envMapIntensity = 0.35;
  const asphalt = pbr('asphalt_02', { aniso, color: 0x9a968f });
  const steelBlue = pbr('rusty_metal_02', { aniso, metalness: 0.45, color: 0x5f88a8, roughness: 0.75 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd7a51a, metalness: 0.3, roughness: 0.55 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x70757c, metalness: 0.85, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24272b, metalness: 0.6, roughness: 0.6 });
  const pipeMat = pbr('rusty_metal_02', { aniso, metalness: 0.5, color: 0x55708a, roughness: 0.7 });
  const grass = new THREE.MeshStandardMaterial({ map: turfTex(21), roughness: 0.95 });
  const gravel = new THREE.MeshStandardMaterial({ map: stoneTex(31, [150, 144, 132], 10, 0.85), roughness: 1 });
  const rock = new THREE.MeshStandardMaterial({ map: stoneTex(41, [126, 122, 116], 4, 0.97), roughness: 0.95 });
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.78, 0.45).multiplyScalar(3.2) });
  const white = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.97, 0.9).multiplyScalar(2.4) });
  const barrier = new THREE.MeshStandardMaterial({ map: damCon.map, normalMap: damCon.normalMap, color: 0xcfcac0, roughness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1a2a36, metalness: 0.3, roughness: 0.1 });
  const roofTin = pbr('rusty_metal_02', { aniso, metalness: 0.5, color: 0x8f9aa2, roughness: 0.6 });
  waterMat = makeWaterMaterial(0x16424a);
  foamTex = foamTexture();
  foamTex.repeat.set(1, 3);
  foamMat = new THREE.MeshBasicMaterial({ map: foamTex, color: new THREE.Color(1.15, 1.2, 1.22), transparent: true, opacity: 0.92 });
  const glow = [teamGlow(0), teamGlow(1)];
  const arrowPaint = new THREE.MeshStandardMaterial({ color: 0xf0ede4, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  const cloth = [teamCloth(0), teamCloth(1)];
  const teamPaint = [
    new THREE.MeshStandardMaterial({ color: 0xc4521c, roughness: 0.6, metalness: 0.2 }),
    new THREE.MeshStandardMaterial({ color: 0x1d7ea6, roughness: 0.6, metalness: 0.2 }),
  ];

  // ---- ground (holes along the channel)
  for (const s of [-1, 1]) {
    const zIn = 8, zOut = HALF + 1;
    B.add(flat(pad, 0, s * (zIn + zOut) / 2, HALF * 2 + 2, zOut - zIn, 0, 4.5), pad);
    // safety floor under the terrain ring
    B.add(flat(darkCon, 0, s * (zIn + 450) / 2, 1100, 450 - zIn, -0.6, 8), darkCon);
  }
  // lane surfaces (asphalt service roads) so the routes read
  for (const s of [-1, 1]) {
    B.add(flat(asphalt, 0, s * 37, 40, 58, 0.008, 5), asphalt); // centre lane
    B.add(flat(asphalt, 0, s * 18, HALF * 2 - 10, 18, 0.006, 5), asphalt); // channel-side road
    B.add(flat(asphalt, 103, s * 52, 16, 72, 0.007, 5), asphalt); // east switchback
    B.add(flat(asphalt, -70, s * 50, 14, 58, 0.007, 5), asphalt); // west yard to culvert
    B.add(flat(gravel, -70, s * 76, 60, 30, 0.009, 5), gravel);
  }
  // white edge lines + centre dashes on the channel road
  {
    const paint = new THREE.MeshStandardMaterial({ color: 0xe8e6de, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1 });
    for (const s of [-1, 1]) {
      for (const [x0, x1] of [[-107, -77], [-63, -13], [13, 57], [67, 107]]) B.add(flat(paint, (x0 + x1) / 2, s * 9.6, x1 - x0, 0.25, 0.012), paint);
      for (let x = -100; x <= 100; x += 8) if (Math.abs(x) > 14) B.add(flat(paint, x, s * 18, 3.5, 0.18, 0.012), paint);
    }
  }

  // ---- spillway channel (solid for karts) with sunken water
  {
    const water = new THREE.Mesh(new THREE.PlaneGeometry(900, 16).rotateX(-Math.PI / 2), waterMat);
    worldUV(water.geometry, 9);
    water.position.set(190, -3.4, 0);
    water.receiveShadow = true;
    group.add(water);
    // channel walls (both banks), full length incl. outside the arena
    // bank handrails: only along the open banks, never across a crossing (they have no colliders)
    const railRuns: [number, number][] = [[-230, -90], [-50, -12.6], [12.6, 57.4], [66.8, 530]];
    for (const s of [-1, 1]) {
      B.box(damCon, 150, -2.5, s * 8.4, 760, 5, 0.8, { uv: 3 });
      for (const [x0, x1] of railRuns) {
        B.box(yellow, (x0 + x1) / 2, 0.55, s * 8.15, x1 - x0, 0.08, 0.08); // handrail
        B.box(yellow, (x0 + x1) / 2, 1.05, s * 8.15, x1 - x0, 0.08, 0.08);
        for (let x = x0; x <= x1; x += 2.5) B.box(yellow, x, 0.55, s * 8.15, 0.07, 1.1, 0.07);
      }
    }
    // colliders: channel spans between the crossings
    F.solid(-50, -12, -8, 8);
    F.solid(12, 58, -8, 8);
    F.solid(66, HALF, -8, 8);
  }

  // ---- WEIR CREST (centre crossing): deck between gate towers
  {
    B.box(damCon, 0, -1.6, 0, 24, 3.2, 16.8, { uv: 3, cast: true });
    for (const s of [-1, 1]) {
      // sluice gate towers flanking the deck (inside the channel's collider)
      const x = s * 15.5;
      B.box(damCon, x, 4, 0, 6, 14, 10, { uv: 3, cast: true });
      B.box(steelBlue, x, 11.6, 0, 6.4, 1.2, 10.4, { cast: true, uv: 2 });
      B.box(dark, x, 3, 0, 6.2, 6, 2.2, { uv: 2 }); // gate slot
      B.box(steelBlue, x + s * 0.2, -0.5, 0, 5.8, 6, 1.4, { uv: 2 }); // gate leaf (raised)
      B.box(white, x - s * 3.05, 9.5, -3.2, 0.05, 0.5, 2.0);
      B.box(white, x - s * 3.05, 9.5, 3.2, 0.05, 0.5, 2.0);
      // deck parapet stubs
      F.wall(barrier, s * 12.6, 6.8, 1.2, 2.4, 1.1, { uv: 1.6 });
      F.wall(barrier, s * 12.6, -6.8, 1.2, 2.4, 1.1, { uv: 1.6 });
    }
    // overhead gantry crane beam between the towers
    B.box(yellow, 0, 12.6, -3, 26, 0.9, 0.7, { cast: true });
    B.box(yellow, 0, 12.6, 3, 26, 0.9, 0.7, { cast: true });
    B.box(yellow, 2, 11.6, 0, 3, 1.4, 6.6, { cast: true });
    const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: 'WEIR CREST', size: 96, color: '#f2efe8' }, { text: 'GATES 3 - 4', size: 52, color: '#d7a51a' }], '#1b2a33'), roughness: 0.6 });
    for (const s of [-1, 1]) B.box(sign, 0, 13.6, s * 3.4, 8, 2, 0.08);
  }

  // weir overflow: water sheets pouring off the downstream face of the crest into foam
  {
    const sheet = new THREE.PlaneGeometry(16, 3.4).rotateY(Math.PI / 2);
    B.add(sheet, foamMat, xform(12.25, -1.75, 0));
    sheet.dispose();
    const foam = new THREE.PlaneGeometry(10, 16).rotateX(-Math.PI / 2);
    B.add(foam, foamMat, xform(17.5, -3.3, 0));
    foam.dispose();
  }

  // ---- SERVICE BRIDGE (east crossing): steel deck with Warren trusses
  {
    B.box(steelBlue, 62, -0.45, 0, 8, 0.9, 17.2, { uv: 2, cast: true });
    B.box(dark, 62, -1.2, 0, 7, 0.6, 17.2);
    for (const s of [-1, 1]) {
      const x = 62 + s * 4.3;
      B.box(steelBlue, x, 4.2, 0, 0.45, 0.45, 18, { cast: true }); // top chord
      B.box(steelBlue, x, 0.25, 0, 0.5, 0.5, 18, { cast: true }); // bottom chord
      for (let k = 0; k <= 6; k++) {
        const z0 = -9 + k * 3;
        B.box(steelBlue, x, 2.2, z0, 0.3, 4, 0.3, { cast: true });
        if (k < 6) {
          const a = new THREE.Vector3(x, 0.4, z0), b = new THREE.Vector3(x, 4.1, z0 + 3);
          const m = new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(1, 0, 0));
          const len = a.distanceTo(b);
          const g = new THREE.BoxGeometry(0.22, 0.22, len);
          B.add(g, steelBlue, new THREE.Matrix4().makeTranslation((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2).multiply(m), { cast: true });
          g.dispose();
        }
      }
      F.solid(x - 0.3, x + 0.3, -9, 9);
    }
    for (let z = -9; z <= 9; z += 3) B.box(steelBlue, 62, 4.3, z, 8.8, 0.3, 0.3, { cast: true });
    // camera stays between the trusses while a kart is on the bridge
    F.vols.push({ minX: 58.4, maxX: 65.6, minZ: -9, maxZ: 9, roofY: 4.0 });
  }

  // ---- POWERHOUSE CULVERT (west crossing): 44 m tunnel through the powerhouse block
  F.tunnel({
    axis: 'z', c: -70, a0: -22, a1: 22, w: 10, h: 6.2, side: 15, top: 11,
    wall: tunnelCon, roof: darkCon, mass: damCon, portal: darkCon, lamp, cap: gravel, lights: 3, lightColor: 0xffc887,
  });
  B.box(tunnelCon, -70, -2.5, 0, 10, 5, 16.6, { uv: 3 }); // corridor floor across the channel
  // powerhouse turbine hall on top of / west of the block
  {
    F.wall(damCon, -101, 0, 22, 44, 11, { uv: 3 });
    B.box(roofTin, -92, 17, 0, 40, 12, 30, { uv: 3, cast: true }); // hall on top of the block
    B.box(dark, -92, 23.4, 0, 41, 0.8, 31, { cast: true });
    for (const s of [-1, 1]) {
      for (let x = -108; x <= -76; x += 5) B.box(glass, x, 16.5, s * 15.05, 3.2, 6, 0.08);
      B.box(darkCon, -60, 12.5, s * 6, 6, 3, 4, { cast: true }); // transformer bays on the roof
    }
    const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: 'POWERHOUSE 2', size: 88, color: '#f2efe8' }, { text: 'NO ENTRY - CULVERT ROAD', size: 40, color: '#d7a51a' }], '#20262c'), roughness: 0.6 });
    for (const s of [-1, 1]) B.box(sign, -70, 8.6, s * 22.75, 9, 2.2, 0.06);
  }

  // cover blocks: cast concrete with a chamfered cap, a hazard-striped foot band and stencil-grey edges
  const hazard = new THREE.MeshStandardMaterial({ map: hazardTex(), roughness: 0.6 });
  hazard.map!.repeat.set(1, 1);
  const cover = (x: number, z: number, sx: number, sz: number, h: number) => {
    F.wall(damCon, x, z, sx, sz, h, { uv: 2 });
    B.box(hazard, x, 0.32, z, sx + 0.06, 0.36, sz + 0.06, { luv: 0.9 });
    B.box(darkCon, x, h + 0.08, z, sx - 0.3, 0.16, sz - 0.3, { cast: true });
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) B.box(steel, x + ex * (sx / 2), h / 2, z + ez * (sz / 2), 0.12, h, 0.12);
  };

  // ---- the two halves (mirror across z = 0); s = +1 ION side, -1 BLAZE side
  const spawns: Arena['spawns'] = [];
  for (const s of [-1, 1] as const) {
    const team = s < 0 ? 0 : 1;
    const Z = (v: number) => s * v;
    const wallZ = (x0: number, x1: number, v0: number, v1: number, h: number, mat: THREE.Material = damCon) =>
      F.wall(mat, (x0 + x1) / 2, Z((v0 + v1) / 2), Math.abs(x1 - x0), Math.abs(v1 - v0), h, { uv: 3 });

    // base compound
    wallZ(-26, 26, 107, HALF, 9); // back building
    wallZ(-38, -36, 78, HALF, 3.2);
    wallZ(36, 38, 78, HALF, 3.2);
    wallZ(-38, -13, 62, 64.5, 2.4);
    wallZ(13, 38, 62, 64.5, 2.4);
    for (const x of [-37, 37]) B.box(teamPaint[team], x, 3.3, Z(95), 2.1, 0.25, 34);
    for (const x of [-25.5, 25.5]) B.box(teamPaint[team], x, 2.5, Z(63.25), 25, 0.2, 2.6);
    spawns.push(...teamBase(F, team, 0, Z(BASE_Z), 'z', s < 0 ? 1 : -1, { apronFloor: '#b9b5ad', pylon: damCon, barrier, pole: steel, dark }, glow[team], cloth[team]));
    // base building facade: BLAZE turbine hall / ION valve house
    {
      const hall = team === 0 ? 'TURBINE HALL' : 'VALVE HOUSE';
      const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: hall, size: 92, color: '#f2efe8' }, { text: team === 0 ? 'BLAZE CONTROL' : 'ION CONTROL', size: 46, color: team === 0 ? '#ff8a3c' : '#4fdcff' }], '#161b20'), roughness: 0.6 });
      B.box(sign, 0, 7, Z(106.95), 14, 3.4, 0.08);
      B.box(roofTin, 0, 13, Z(110), 54, 8, 8, { cast: true, uv: 3 });
      for (let x = -22; x <= 22; x += 6) B.box(glass, x, 4.2, Z(106.95), 3.4, 2.4, 0.06);
      B.box(glow[team], 0, 9.2, Z(106.9), 50, 0.25, 0.06);
      // roller doors
      for (const x of [-15, 15]) B.box(dark, x, 2.4, Z(106.96), 6, 4.8, 0.06);
    }

    // centre lane: valve blocks + a jersey chicane + the control kiosk on the plaza
    cover(-10, Z(46), 5, 3, 2.4);
    cover(10, Z(46), 5, 3, 2.4);
    for (const x of [-10, 10]) {
      B.box(yellow, x, 2.9, Z(46), 0.3, 1, 0.3);
      B.add(new THREE.TorusGeometry(0.7, 0.09, 6, 16), yellow, xform(x, 3.4, Z(46), Math.PI / 2, 0, 0));
    }
    {
      const [x0, x1] = [-5, 5];
      F.jersey(barrier, x0, Z(56), x1, Z(56));
    }
    F.wall(damCon, 0, Z(24), 5, 4, 3.4);
    B.box(glass, 0, 2.4, Z(24) - s * 2.02, 4, 1.2, 0.06);
    B.box(roofTin, 0, 3.6, Z(24), 5.6, 0.25, 4.6, { cast: true });
    cover(-30, Z(16), 4, 4, 2.2);
    cover(30, Z(16), 4, 4, 2.2);

    // retaining walls between the centre lane and the flanks (penstock anchors on the west one)
    wallZ(-29, -24, 34, 62, 3.6);
    wallZ(24, 29, 30, 62, 3.6);
    B.box(grass, -26.5, 3.62, Z(48), 5, 0.04, 28, { uv: 4 });
    B.box(grass, 26.5, 3.62, Z(48), 5, 0.04, 28, { uv: 4 });
    B.box(darkCon, -26.5, 6, Z(55), 5, 4.8, 12, { cast: true, uv: 3 }); // pipe anchor block on top

    // west yard: elevated penstock pipes on piers (drive under them), transformer yard, gravel heaps
    for (const v of [52, 58]) {
      const g = new THREE.CylinderGeometry(1.25, 1.25, HALF - 27 + 20, 18, 1, true).rotateZ(Math.PI / 2);
      worldUV(g, 3);
      B.add(g, pipeMat, xform(-(HALF + 20 + 27) / 2 - 0, 5.6, Z(v)), { cast: true });
      g.dispose();
      for (let x = -100; x <= -38; x += 15.5) {
        F.wall(darkCon, x, Z(v), 1.6, 1.6, 4.3);
        B.box(steel, x, 4.6, Z(v), 1.9, 0.6, 3.0);
        B.add(new THREE.TorusGeometry(1.32, 0.12, 6, 18).rotateY(Math.PI / 2), steel, xform(x + 7.7, 5.6, Z(v)));
      }
    }
    for (const [x, v] of [[-96, 34], [-96, 74], [-70, 98]] as const) {
      F.wall(team === 0 ? darkCon : steelBlue, x, Z(v), 5, 3.4, 3.2);
      B.box(steel, x, 3.6, Z(v), 4, 0.8, 2.6, { cast: true });
      for (const dx of [-1.4, 0, 1.4]) B.box(dark, x + dx, 4.6, Z(v), 0.35, 1.4, 0.35);
    }
    // NW/NE rock outcrops in the corners behind the base walls
    for (const sx of [-1, 1]) {
      const cx = sx * 100, cv = 100;
      // a cluster of weathered outcrops (stratified, different sizes) with turf at the foot
      for (const [dx, dv, a, b, c] of [[0, 4, 9, 7, 8], [-sx * 7, -3, 6, 4.5, 5], [sx * 6, -6, 5, 3.4, 4.5], [-sx * 2, 9, 7, 9, 5]] as const) {
        const g = rockGeo(Math.round(cx + dv + dx), a, b, c);
        B.add(g, rock, xform(cx + dx, -0.4, Z(cv + dv), 0, r() * 6, 0), { cast: true });
        g.dispose();
      }
      B.add(flat(grass, cx, Z(cv + 1), 24, 22, 0.01, 4), grass);
      F.solid(cx - 12, cx + 12, Z(88), Z(HALF));
    }
    // west yard gravel heaps (cover)
    for (const [x, v] of [[-62, 82], [-84, 44]] as const) {
      const g = new THREE.ConeGeometry(4.2, 3.2, 12);
      worldUV(g, 3);
      B.add(g, gravel, xform(x, 1.6, Z(v)), { cast: true });
      g.dispose();
      F.solid(x - 3, x + 3, Z(v) - 3, Z(v) + 3);
    }

    // east flank: switchback wall, precast culvert segments, a tower crane base
    wallZ(29, 94, 30, 33, 2.6, barrier);
    B.box(yellow, 61.5, 2.65, Z(31.5), 65, 0.1, 0.3);
    for (const [x, v, rot] of [[56, 48, 0], [86, 74, 1], [66, 92, 0]] as const) {
      const g = new THREE.CylinderGeometry(1.6, 1.6, 7, 16, 1, true);
      worldUV(g, 2);
      for (const dx of [-1.7, 1.7]) {
        const m = rot ? xform(x, 1.6, Z(v) + dx, 0, 0, Math.PI / 2) : xform(x + dx, 1.6, Z(v), Math.PI / 2, 0, 0);
        B.add(g, damCon, m, { cast: true });
      }
      g.dispose();
      if (rot) F.solid(x - 3.5, x + 3.5, Z(v) - 3.4, Z(v) + 3.4);
      else F.solid(x - 3.4, x + 3.4, Z(v) - 3.5, Z(v) + 3.5);
    }
    {
      const cx = 74, cv = 62;
      F.wall(darkCon, cx, Z(cv), 4, 4, 1.2);
      for (const dx of [-1.6, 1.6])
        for (const dz of [-1.6, 1.6]) B.box(yellow, cx + dx, 16, Z(cv) + dz, 0.25, 30, 0.25, { cast: true });
      for (let y = 3; y < 30; y += 3) B.box(yellow, cx, y, Z(cv), 3.4, 0.15, 3.4);
      B.box(yellow, cx - 8, 31, Z(cv), 46, 1.2, 1.4, { cast: true }); // jib
      B.box(darkCon, cx + 11, 30, Z(cv), 4, 3, 3, { cast: true }); // counterweight
      B.box(team === 0 ? teamPaint[0] : teamPaint[1], cx, 32.4, Z(cv), 3.4, 2, 3.4, { cast: true }); // cab
    }
    // a jersey chicane on the bridge landing
    F.jersey(barrier, 70, Z(21), 82, Z(21));

    // route signposting: painted chevrons leading into each crossing, mid-size cover between the lanes
    {
      const toCh = s > 0 ? Math.PI : 0;
      F.arrows(arrowPaint, -70, Z(34), toCh, 3, 3.4);
      F.arrows(arrowPaint, 62, Z(19), toCh, 2, 3.0);
      F.arrows(arrowPaint, 0, Z(16), toCh, 2, 4.0);
      for (const [x, v, sx, sv, h] of [[-46, 16, 6, 2, 1.6], [44, 24, 2, 6, 1.6], [-12, 30, 3, 3, 2.2], [12, 30, 3, 3, 2.2]] as const) {
        cover(x, Z(v), sx, sv, h);
        B.box(yellow, x, h + 0.03, Z(v), sx + 0.04, 0.06, sv + 0.04); // painted cap
      }
    }

    // perimeter: concrete parapet + railing (skips the channel)
    {
      const v0 = 8.8, v1 = HALF + 0.5;
      for (const sx of [-1, 1]) {
        B.box(barrier, sx * (HALF + 0.6), 0.7, Z((v0 + v1) / 2), 1.2, 1.4, v1 - v0, { uv: 2, cast: true });
        B.box(yellow, sx * (HALF + 0.6), 1.9, Z((v0 + v1) / 2), 0.1, 0.1, v1 - v0);
      }
      B.box(barrier, 0, 0.7, Z(HALF + 0.6), HALF * 2 + 2.4, 1.4, 1.2, { uv: 2, cast: true });
      for (let x = -HALF; x <= HALF; x += 2.5) B.box(yellow, x, 1.45, Z(HALF + 0.6), 0.07, 1.0, 0.07);
      B.box(yellow, 0, 1.9, Z(HALF + 0.6), HALF * 2 + 2, 0.1, 0.1);
      // floodlight masts along the walls
      for (const [x, v] of [[-HALF - 3, 40], [HALF + 3, 40], [-60, HALF + 3], [60, HALF + 3], [HALF + 3, 90]] as const) {
        B.box(steel, x, 9, Z(v), 0.5, 18, 0.5, { cast: true });
        B.box(dark, x, 18, Z(v), 3, 1, 1.2, { cast: true });
        B.box(white, x, 17.5, Z(v) - s * 0.0, 2.6, 0.12, 1.0);
      }
    }
    // warning signs on the channel banks
    {
      const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: 'DANGER', size: 80, color: '#c0221a' }, { text: 'SPILLWAY - SUDDEN RELEASE', size: 34, color: '#1a1a1a' }], '#eeeae0'), roughness: 0.7 });
      for (const x of [-40, 30, 90]) {
        B.box(sign, x, 2.2, Z(8.9), 2.4, 1.2, 0.05);
        B.box(steel, x, 1.1, Z(9.0), 0.08, 2.2, 0.08);
      }
    }
  }

  // ---- outside: the dam beyond the west wall, the reservoir, valley terrain, pines
  {
    // gravity dam: vertical upstream face at x = -190, sloped downstream face to the toe at x = -150
    const sh = new THREE.Shape();
    sh.moveTo(0, -6);
    sh.lineTo(40, -6);
    sh.lineTo(8, 64);
    sh.lineTo(0, 64);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 420, bevelEnabled: false });
    g.translate(0, 0, -210);
    worldUV(g, 6);
    B.add(g, damCon, xform(-190, 0, 0), { cast: false });
    g.dispose();
    // crest road with lamp posts and gate piers
    B.box(darkCon, -186, 64.6, 0, 10, 1.2, 420, { uv: 3 });
    for (let z = -200; z <= 200; z += 14) {
      B.box(steel, -182, 68, z, 0.25, 6, 0.25);
      B.box(white, -182.5, 71, z, 1.2, 0.18, 0.4);
    }
    for (let z = -20; z <= 20; z += 10) B.box(damCon, -184, 70, z, 6, 11, 3, { uv: 3 });
    // spillway chute: foaming water down the face into the channel
    const chute = new THREE.PlaneGeometry(16, 72);
    const m = new THREE.Mesh(chute, foamMat);
    const v = new THREE.Vector3(-32, 64, 0).normalize();
    const n = new THREE.Vector3(v.y, -v.x, 0);
    m.matrix.makeBasis(new THREE.Vector3(0, 0, -1), v, n).setPosition(-166 + n.x * 0.4, 31 + n.y * 0.4, 0);
    m.matrixAutoUpdate = false;
    group.add(m);
    // reservoir behind the dam
    const res = new THREE.Mesh(new THREE.PlaneGeometry(700, 900).rotateX(-Math.PI / 2), waterMat);
    worldUV(res.geometry, 9);
    res.position.set(-540, 58, 0);
    group.add(res);
    // horizontal lift joints on the dam face (dark lines)
    for (let y = 6; y < 64; y += 6) {
      const x = -150 - (y / 70) * 32;
      B.box(darkCon, x + 0.2, y, 0, 0.3, 0.25, 420);
    }
  }
  const terrain = terrainRing({
    inner: HALF + 1.6,
    outer: 900,
    // behind the dam the valley floor sinks under the reservoir (smooth blend, no cliffs)
    height: (x, z) => terrainHeight(x, z) * (1 - THREE.MathUtils.smoothstep(-x, 176, 230) * (1 - THREE.MathUtils.smoothstep(Math.abs(z), 150, 240)) * 0.75),
    color: (_x, _z, y, slope) => {
      const snow = THREE.MathUtils.smoothstep(y, 120, 170) * (slope < 0.35 ? 1 : 0.4);
      const rockK = THREE.MathUtils.smoothstep(slope, 0.25, 0.5);
      const g = [0.13, 0.2, 0.07], rk = [0.3, 0.29, 0.27], sn = [0.92, 0.93, 0.96];
      return [0, 1, 2].map((i) => (g[i] * (1 - rockK) + rk[i] * rockK) * (1 - snow) + sn[i] * snow) as [number, number, number];
    },
  });
  group.add(terrain);
  {
    const pts: { x: number; y: number; z: number; s: number }[] = [];
    const rr = rng(9);
    for (let i = 0; i < 900 && pts.length < 520; i++) {
      const a = rr() * Math.PI * 2;
      const d = HALF + 12 + rr() * 260;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (Math.max(Math.abs(x), Math.abs(z)) < HALF + 8) continue;
      if (Math.abs(z) < 18) continue;
      if (x < -140 && Math.abs(z) < 215) continue;
      const y = terrainHeight(x, z);
      if (y > 22 || d > HALF + 150) continue; // stay where the ring mesh is fine enough to seat them
      pts.push({ x, y: y - 1.2, z, s: 1.6 + rr() * 1.8 });
    }
    group.add(pines(pts, 4, 0x26381f));
  }

  F.light(0xffd9a0, 40, 26, 0, 9, 0); // weir deck under the gantry
  const arena = F.finish(
    [
      ...spawns,
      ...looseSpawns([[-40, 22], [40, -22], [-40, -22], [40, 22], [0, 36], [0, -36], [-90, 66], [90, -66], [96, 56], [-96, -56]]),
    ],
    [{ x: 0, z: -BASE_Z }, { x: 0, z: BASE_Z }],
    [{ x: -70, z: 0 }, { x: 0, z: 0 }, { x: 62, z: 0 }],
  );
  void jerseyGeometry;
  return arena;
}

const PICK_HALF: [number, number][] = [[0, 40], [-16, 24], [30, 22], [-60, 40], [-92, 62], [74, 46], [104, 58], [52, 20], [-48, 74]];

export const SLUICE: MapDef = {
  id: 'sluice',
  name: 'Sluice Dam',
  description: 'Two bases split by a spillway. Cross on the open weir crest, through the powerhouse culvert, or over the far service bridge.',
  env: {
    hdr: '/assets/env/sky_1k.hdr',
    background: '#a9c4dc',
    fog: { color: '#c3d3df', near: 180, far: 780 },
    sun: { color: '#fff0da', intensity: 3.4, dir: SUN },
    hemi: { sky: '#cfe0f5', ground: '#55604a', intensity: 0.42 },
    exposure: 1.0,
    envIntensity: 0.85,
  },
  pickups: [[0, 0], [62, 0], [-70, 0], ...PICK_HALF, ...PICK_HALF.map(([x, z]) => [x, -z] as [number, number])],
  build,
  update(_dt, time) {
    if (waterMat?.userData.uTime) waterMat.userData.uTime.value = time;
    if (foamTex) foamTex.offset.y = -time * 0.9;
  },
};
