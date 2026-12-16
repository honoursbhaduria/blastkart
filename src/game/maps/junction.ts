import * as THREE from 'three';
import type { Arena } from '../arena';
import type { MapDef } from './types';
import { bakeEnv, canvasTex, pbr, rng, skyDome, worldUV, xform } from './common';
import { signTex } from './helpers';
import { Field, flat, looseSpawns, stoneTex, teamBase, teamCloth, teamGlow } from './twobase';

/*
 * JUNCTION NINE — two-base team map in an unfinished motorway interchange, at night under sodium light.
 * half = 110 (220 m square). Point-symmetric through the centre ((x, z) -> (-x, -z)):
 *   BLAZE toll plaza in the south-west corner (core at -78, -78), ION gritter depot in the north-east (78, 78).
 * Four embankment arms (6.5 m retaining-wall berms carrying the unbuilt slip roads) split the map into
 * quadrants; the two base quadrants touch only through the centre or across the arms:
 *   centre : ROUNDABOUT — open, fast, under the two unfinished flyovers (pillars as cover)
 *   west/east arms  : CUT-AND-COVER TUNNEL (enclosed, strip lit) at x = -62 / +62
 *   south/north arms: VIADUCT UNDERPASS — the slip road runs overhead on pier pairs over a 36 m gap
 * The neutral NW / SE quadrants are construction compounds (cabins, rebar, precast beams, a mobile crane).
 */

const HALF = 110;
const BASE = 78;
const ARM_IN = 30; // arms start this far from the centre
const ARM_W = 16; // arms are 32 m thick
const TOP = 6.5;

let blinkMat: THREE.MeshBasicMaterial | null = null;
let trafficTex: THREE.Texture | null = null;

function nightSky(g: CanvasRenderingContext2D, w: number, h: number) {
  const r = rng(19);
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#03040b');
  gr.addColorStop(0.36, '#0a1024');
  gr.addColorStop(0.47, '#2a2436');
  gr.addColorStop(0.5, '#5a3a2e');
  gr.addColorStop(0.52, '#0c0b10');
  gr.addColorStop(1, '#060608');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 600; i++) {
    const y = r() * h * 0.44;
    g.fillStyle = `rgba(255,255,255,${0.08 + r() * 0.45 * (1 - y / (h * 0.5))})`;
    g.fillRect(r() * w, y, 1, 1);
  }
  for (let i = 0; i < 18; i++) {
    const x = r() * w;
    const gg = g.createRadialGradient(x, h * 0.5, 0, x, h * 0.5, 80 + r() * 160);
    gg.addColorStop(0, 'rgba(255,140,70,0.12)');
    gg.addColorStop(1, 'rgba(255,140,70,0)');
    g.fillStyle = gg;
    g.fillRect(0, 0, w, h);
  }
}

/** Building facade with lit windows (night skyline). */
function windowsTex(seed: number) {
  const r = rng(seed);
  return canvasTex(256, 512, (g, w, h) => {
    g.fillStyle = '#07080b';
    g.fillRect(0, 0, w, h);
    for (let y = 6; y < h; y += 14)
      for (let x = 6; x < w; x += 12) {
        if (r() < 0.32) {
          const warm = r() < 0.7;
          g.fillStyle = warm ? `rgba(255,${190 + r() * 40},${110 + r() * 50},${0.5 + r() * 0.5})` : `rgba(170,210,255,${0.4 + r() * 0.4})`;
          g.fillRect(x, y, 7, 8);
        }
      }
  });
}

/** Light-pool decal under a street lamp (additive). */
function poolTex() {
  return canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.4, 'rgba(255,255,255,0.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }, { wrap: false });
}

function trafficTexture() {
  // head/tail light streaks for the live motorway beyond the walls (scrolls)
  const r = rng(5);
  return canvasTex(1024, 32, (g, w, h) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) {
      const x = r() * w;
      const lane = r() < 0.5;
      g.fillStyle = lane ? 'rgba(255,240,210,1)' : 'rgba(255,40,30,1)';
      g.fillRect(x, lane ? 6 : 20, 10 + r() * 16, 5);
    }
  });
}

function build(renderer: THREE.WebGLRenderer): Arena {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const F = new Field('junction', HALF);
  const { B, group } = F;
  const r = rng(909);

  // ---- materials
  const asphalt = pbr('asphalt_02', { aniso, color: 0xb2aea6 }); // lighter base: reads under moonlight
  const asphaltNew = pbr('asphalt_02', { aniso, color: 0x4a4a4c });
  const concrete = pbr('concrete_floor_worn_001', { aniso, color: 0xb0aca4 });
  const retaining = pbr('concrete_floor_worn_001', { aniso, color: 0xd2cec6 });
  retaining.envMapIntensity = 1.2;
  const tunnelCon = pbr('concrete_floor_worn_001', { aniso, color: 0xc4c0b8, roughness: 0.85 });
  const dirt = new THREE.MeshStandardMaterial({ map: stoneTex(61, [92, 78, 62], 7, 0.9), roughness: 1 });
  const rust = pbr('rusty_metal_02', { aniso, metalness: 0.5, color: 0xa08070 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd9a21a, metalness: 0.3, roughness: 0.5 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b7078, metalness: 0.8, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1f22, metalness: 0.5, roughness: 0.6 });
  const cabinWhite = new THREE.MeshStandardMaterial({ color: 0xd4d6d2, roughness: 0.6, metalness: 0.2 });
  const cabinBlue = new THREE.MeshStandardMaterial({ color: 0x2f5f8c, roughness: 0.6, metalness: 0.2 });
  const glassLit = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.85, 0.6).multiplyScalar(1.0) });
  // glare pass: lamp heads stay just over the bloom threshold (luminance 1.3); pools, paint, windows stay under it
  const sodium = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.62, 0.25).multiplyScalar(2.4) });
  // tunnel + underpass lamps: below the bloom threshold (luminance ~1.05 < 1.37), so they read as lit panels, not flares
  const tunnelLamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 0.95, 1).multiplyScalar(1.1) });
  const white = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(1.5) });
  blinkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.1, 0.05).multiplyScalar(2.6) });
  const barrier = new THREE.MeshStandardMaterial({ map: concrete.map, normalMap: concrete.normalMap, color: 0xd8d4cc, roughness: 0.8 });
  const noise = pbr('rusty_metal_02', { aniso, metalness: 0.4, color: 0x5a6a5c, roughness: 0.75 });
  const rebar = new THREE.MeshStandardMaterial({ color: 0x6a3a24, metalness: 0.6, roughness: 0.7 });
  const pool = new THREE.MeshBasicMaterial({ map: poolTex(), color: new THREE.Color(1, 0.55, 0.2).multiplyScalar(0.2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 });
  const glow = [teamGlow(0, 1.6), teamGlow(1, 1.3)]; // glare pass: 3 flared the base canopies (cyan reads brighter)
  // light wash on the retaining faces under each wall-pack (additive, double-sided)
  const wash = new THREE.MeshBasicMaterial({ map: poolTex(), color: new THREE.Color(1, 0.6, 0.25).multiplyScalar(0.16), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const cloth = [teamCloth(0), teamCloth(1)];
  const teamPaint = [new THREE.MeshStandardMaterial({ color: 0xc8501a, roughness: 0.55, metalness: 0.3 }), new THREE.MeshStandardMaterial({ color: 0x1c78a8, roughness: 0.55, metalness: 0.3 })];
  const paint = new THREE.MeshStandardMaterial({ color: 0xe6e2d6, roughness: 0.8 });
  const paintY = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.7, 0.15).multiplyScalar(0.75) }); // reflective road paint, reads at night
  const arrowPaint = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.95, 0.9).multiplyScalar(0.9), polygonOffset: true, polygonOffsetFactor: -2 });

  // ---- ground: bare asphalt base course + dirt in the compounds + the world beyond
  B.add(flat(asphalt, 0, 0, HALF * 2 + 2, HALF * 2 + 2, 0, 4.5), asphalt);
  B.add(flat(dirt, 0, 0, 1400, 1400, -0.05, 7), dirt);
  for (const s of [-1, 1]) B.add(flat(dirt, s * -64, s * 64, 84, 84, 0.006, 6), dirt); // NW / SE compounds
  // fresh surface course on the roundabout + painted ring
  {
    const ring = new THREE.RingGeometry(9.5, 27, 48, 1).rotateX(-Math.PI / 2);
    worldUV(ring, 4.5);
    B.add(ring.translate(0, 0.008, 0), asphaltNew);
    const lane = new THREE.RingGeometry(17.9, 18.2, 64, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < 32; i++) {
      const seg = new THREE.RingGeometry(17.9, 18.2, 3, 1, (i / 32) * Math.PI * 2, Math.PI / 40).rotateX(-Math.PI / 2).translate(0, 0.012, 0);
      B.add(seg, paint);
    }
    lane.dispose();
    B.add(new THREE.RingGeometry(26.6, 26.9, 64, 1).rotateX(-Math.PI / 2).translate(0, 0.012, 0), paint);
  }
  // painted edge lines along the arm faces (read the lanes at night)
  for (const s of [-1, 1]) {
    B.add(flat(paintY, s * (ARM_IN + HALF) / 2, ARM_W + 1.2, HALF - ARM_IN, 0.22, 0.012), paintY);
    B.add(flat(paintY, s * (ARM_IN + HALF) / 2, -ARM_W - 1.2, HALF - ARM_IN, 0.22, 0.012), paintY);
    B.add(flat(paintY, ARM_W + 1.2, s * (ARM_IN + HALF) / 2, 0.22, HALF - ARM_IN, 0.012), paintY);
    B.add(flat(paintY, -ARM_W - 1.2, s * (ARM_IN + HALF) / 2, 0.22, HALF - ARM_IN, 0.012), paintY);
  }

  // ---- embankment arms: retaining-wall berms with the unbuilt slip road on top
  const berm = (x0: number, x1: number, z0: number, z1: number) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, sx = Math.abs(x1 - x0), sz = Math.abs(z1 - z0);
    F.wall(retaining, cx, cz, sx, sz, TOP, { uv: 3 });
    B.box(asphaltNew, cx, TOP + 0.03, cz, sx - 0.4, 0.06, sz - 0.4, { uv: 4 });
    // parapet caps along the long edges
    const alongX = sx > sz;
    for (const s of [-1, 1]) {
      if (alongX) B.box(barrier, cx, TOP + 0.55, cz + s * (sz / 2 - 0.4), sx, 1.1, 0.5, { uv: 1.6, cast: true });
      else B.box(barrier, cx + s * (sx / 2 - 0.4), TOP + 0.55, cz, 0.5, 1.1, sz, { uv: 1.6, cast: true });
    }
    // wall-pack lamps along both faces (lights the lane beside the berm)
    const nl = Math.floor((alongX ? sx : sz) / 14);
    for (let i = 0; i < nl; i++) {
      const a = (alongX ? Math.min(x0, x1) : Math.min(z0, z1)) + (i + 0.5) * ((alongX ? sx : sz) / nl);
      for (const s of [-1, 1]) {
        if (alongX) {
          B.box(sodium, a, TOP - 1.2, cz + s * (sz / 2 + 0.12), 1.0, 0.3, 0.2);
          const pg = new THREE.PlaneGeometry(12, 7).rotateX(-Math.PI / 2).translate(a, 0.03, cz + s * (sz / 2 + 3.2));
          B.add(pg, pool, undefined, { receive: false });
          const wg = new THREE.PlaneGeometry(10, TOP).translate(a, TOP / 2 - 0.4, cz + s * (sz / 2 + 0.03));
          B.add(wg, wash, undefined, { receive: false });
          pg.dispose();
          wg.dispose();
        } else {
          B.box(sodium, cx + s * (sx / 2 + 0.12), TOP - 1.2, a, 0.2, 0.3, 1.0);
          const pg = new THREE.PlaneGeometry(7, 12).rotateX(-Math.PI / 2).translate(cx + s * (sx / 2 + 3.2), 0.03, a);
          B.add(pg, pool, undefined, { receive: false });
          const wg = new THREE.PlaneGeometry(10, TOP).rotateY(Math.PI / 2).translate(cx + s * (sx / 2 + 0.03), TOP / 2 - 0.4, a);
          B.add(wg, wash, undefined, { receive: false });
          pg.dispose();
          wg.dispose();
        }
      }
    }
    // drainage stains / joint lines on the retaining faces
    const n = Math.floor((alongX ? sx : sz) / 8);
    for (let i = 1; i < n; i++) {
      const a = (alongX ? x0 : z0) + (alongX ? sx : sz) * (i / n) * Math.sign((alongX ? x1 - x0 : z1 - z0) || 1);
      for (const s of [-1, 1]) {
        if (alongX) B.box(dark, a, TOP / 2, cz + s * (sz / 2 + 0.01), 0.12, TOP, 0.04);
        else B.box(dark, cx + s * (sx / 2 + 0.01), TOP / 2, a, 0.04, TOP, 0.12);
      }
    }
  };
  // west/east arms (along x), tunnel at x = -+62
  for (const s of [-1, 1] as const) {
    const tx = s * 62;
    const inner = 5.5;
    // masses on either side of the corridor (built here, tunnel only adds roof/lining)
    berm(s * ARM_IN, tx - s * inner, -ARM_W, ARM_W);
    berm(tx + s * inner, s * HALF, -ARM_W, ARM_W);
    F.tunnel({
      axis: 'z', c: tx, a0: -ARM_W, a1: ARM_W, w: inner * 2, h: 5.6, side: 0.01, top: TOP, wall: tunnelCon, roof: concrete, mass: retaining,
      portal: concrete, lamp: tunnelLamp, lights: 3, lightColor: 0xdfefff, lightIntensity: 24, lightDrop: 2.2, // 3 soft fills: walls + floor read with no hot spot
    });
    B.box(asphaltNew, tx, TOP + 0.03, 0, inner * 2 + 0.6, 0.06, ARM_W * 2 - 0.4, { uv: 4 });
    const sign = new THREE.MeshStandardMaterial({ map: signTex([{ text: 'TUNNEL 9' + (s < 0 ? 'W' : 'E'), size: 90, color: '#f2efe8' }, { text: 'HEADLIGHTS ON', size: 44, color: '#f2c94c' }], '#123a24'), roughness: 0.5 });
    for (const e of [-1, 1]) B.box(sign, tx, 7.6, e * (ARM_W + 0.8), 7, 1.8, 0.08, { cast: true });
  }
  // south/north arms (along z) with the viaduct gap at z = -+[44, 80]
  for (const s of [-1, 1] as const) {
    berm(-ARM_W, ARM_W, s * ARM_IN, s * 44);
    berm(-ARM_W, ARM_W, s * 80, s * HALF);
    // viaduct deck over the gap + pier pairs
    const z0 = s * 44, z1 = s * 80;
    B.box(concrete, 0, TOP + 0.2, (z0 + z1) / 2, ARM_W * 2, 1.6, 36.4, { uv: 3, cast: true });
    B.box(asphaltNew, 0, TOP + 1.03, (z0 + z1) / 2, ARM_W * 2 - 0.4, 0.06, 36.2, { uv: 4 });
    for (const e of [-1, 1]) B.box(barrier, e * (ARM_W - 0.4), TOP + 1.55, (z0 + z1) / 2, 0.5, 1.1, 36.4, { uv: 1.6, cast: true });
    // box girders under the deck
    for (const gx of [-10, 0, 10]) B.box(dark, gx, TOP - 1.0, (z0 + z1) / 2, 2.4, 1.0, 36.4, { cast: true });
    for (const pz of [56, 68]) {
      const z = s * pz;
      for (const px of [-9, 9]) {
        F.wall(concrete, px, z, 2.2, 2.2, TOP - 1.5, { uv: 2 });
        B.box(concrete, px, TOP - 1.25, z, 3.4, 1.0, 3.4, { cast: true });
      }
      B.box(concrete, 0, TOP - 1.25, z, 22, 1.0, 2.4, { cast: true }); // crosshead
    }
    // strip lights under the deck
    for (let z = 47; z < 80; z += 6) for (const lx of [-5, 5]) B.box(tunnelLamp, lx, TOP - 1.55, s * z, 2.2, 0.1, 0.3);
    F.vols.push({ minX: -ARM_W, maxX: ARM_W, minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1), roofY: TOP - 1.6 });
    F.light(0xdfefff, 45, 26, 0, TOP - 2.4, s * 62);
  }

  // ---- centre roundabout: island + the two unfinished flyovers overhead
  {
    // island (round-ish footprint from three boxes)
    F.solid(-8.6, 8.6, -5.6, 5.6);
    F.solid(-5.6, 5.6, -8.6, 8.6);
    F.solid(-7.2, 7.2, -7.2, 7.2);
    const isl = new THREE.CylinderGeometry(9, 9.2, 0.6, 40);
    worldUV(isl, 3);
    B.add(isl, concrete, xform(0, 0.3, 0), { cast: true });
    B.add(new THREE.CylinderGeometry(8.4, 8.4, 0.62, 40), dirt, xform(0, 0.32, 0));
    // central pier of the upper flyover
    B.add(new THREE.CylinderGeometry(2.6, 3.0, 16, 20), concrete, xform(0, 8, 0), { cast: true });
    // upper flyover (N-S, y = 16) — complete deck
    B.box(concrete, 0, 16.6, 0, 14, 1.6, 140, { uv: 3, cast: true });
    for (const e of [-1, 1]) B.box(barrier, e * 6.6, 17.9, 0, 0.5, 1.1, 140, { uv: 1.6, cast: true });
    for (const z of [-60, -36, 36, 60]) B.add(new THREE.CylinderGeometry(1.6, 1.8, 16, 16), concrete, xform(0, 8, z), { cast: true });
    // lower flyover (E-W, y = 10) — unfinished: stops short on both sides with rebar sticking out
    for (const s of [-1, 1]) {
      B.box(concrete, s * 24, 10.6, 0, 26, 1.4, 13, { uv: 3, cast: true });
      for (let k = 0; k < 9; k++) B.box(rebar, s * 10.6 - s * 0.6, 10.6 + ((k % 3) - 1) * 0.4, -5.6 + k * 1.4, 1.8, 0.06, 0.06);
      for (const e of [-1, 1]) B.box(barrier, s * 24, 11.8, e * 6.1, 26, 1.0, 0.5, { uv: 1.6, cast: true });
    }
    // pillars around the ring (cover): E-W deck at (+-16, +-5), N-S deck at (+-5, +-16)
    for (const [x, z] of [[16, 5], [16, -5], [-16, 5], [-16, -5], [5, 16], [-5, 16], [5, -16], [-5, -16]] as const) {
      const tall = Math.abs(x) > Math.abs(z) ? 9.9 : 15.8;
      F.wall(concrete, x, z, 1.8, 1.8, tall, { uv: 2 });
      B.box(paintY, x, 1.2, z, 1.86, 0.3, 1.86);
    }
    // crane over the centre with blinking aviation lights
    B.box(yellow, 22, 20, 22, 1.6, 40, 1.6, { cast: true });
    B.box(yellow, 4, 40.5, 4, 1.2, 1.2, 60, { ry: Math.PI / 4, cast: true });
    B.box(blinkMat, 22, 41.6, 22, 0.6, 0.6, 0.6);
    B.box(blinkMat, -16, 41.2, -16, 0.5, 0.5, 0.5);
    F.wall(dark, 22, 22, 4, 4, 1.4);
    F.wall(yellow, -22, -22, 4, 4, 2.2); // site generator (balances the crane foot)
    B.box(dark, -22, 2.5, -22, 3.6, 0.6, 3.6);
    F.light(0xffb060, 70, 34, 0, 8, 0);
  }

  // ---- point-symmetric halves: k = 0 BLAZE (south-west), k = 1 ION (north-east)
  const spawns: Arena['spawns'] = [];
  for (const k of [0, 1] as const) {
    const s = k === 0 ? -1 : 1; // world = s * local, local is the north-east half
    const P = (x: number, z: number): [number, number] => [s * x, s * z];
    const wallL = (mat: THREE.Material, x: number, z: number, sx: number, sz: number, h: number) => {
      const [wx, wz] = P(x, z);
      F.wall(mat, wx, wz, sx, sz, h);
    };
    const decoL = (mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, cast = false) => {
      const [wx, wz] = P(x, z);
      B.box(mat, wx, y, wz, sx, sy, sz, { cast });
    };
    // base: core + pylons + flags (faces into the map: BLAZE +z, ION -z)
    const [bx, bz] = P(BASE, BASE);
    spawns.push(...teamBase(F, k, bx, bz, 'z', k === 0 ? 1 : -1, { apronFloor: '#55524e', pylon: concrete, barrier, pole: steel, dark }, glow[k], cloth[k]));
    // base front line (local: z = 50, x in [46, 110]) — BLAZE: toll booths under a canopy; ION: gritter trucks
    for (const x of [54, 66, 90, 102]) {
      if (k === 0) {
        wallL(concrete, x, 50, 2.4, 6, 1.0);
        decoL(cabinWhite, x, 2.2, 50, 2.0, 2.4, 3.4, true);
        decoL(glassLit, x, 2.4, 50, 2.06, 1.0, 2.2);
        decoL(teamPaint[0], x, 3.5, 50, 2.2, 0.2, 3.6);
      } else {
        wallL(teamPaint[1], x, 50, 2.6, 6, 2.6);
        decoL(dark, x, 1.0, 50 + 3.2, 3.4, 1.6, 0.6, true); // plough blade
        decoL(cabinWhite, x, 3.3, 50 - 1.6, 2.4, 1.4, 2.4, true);
        decoL(glow[1], x, 4.1, 50 - 1.6, 1.2, 0.18, 0.4);
      }
    }
    // canopy over the base front line (BLAZE toll canopy / ION depot shelter): visual roof at 7 m
    decoL(k === 0 ? cabinWhite : steel, 78, 7.2, 50, 66, 0.6, 10, true);
    decoL(glow[k], 78, 6.85, 54.95, 66, 0.3, 0.1);
    decoL(glow[k], 78, 6.85, 45.05, 66, 0.3, 0.1);
    for (const x of [48, 78, 108]) for (const z of [46, 54]) decoL(steel, x, 3.5, z, 0.5, 7, 0.5, true);
    for (const x of [48, 108]) for (const z of [46, 54]) {
      const [wx, wz] = P(x, z);
      F.solid(wx - 0.3, wx + 0.3, wz - 0.3, wz + 0.3);
    }
    {
      const sign = new THREE.MeshStandardMaterial({
        map: signTex([{ text: k === 0 ? 'BLAZE TOLL PLAZA' : 'ION GRITTER DEPOT', size: 70, color: '#f2efe8' }, { text: 'JUNCTION 9', size: 40, color: k === 0 ? '#ff8a3c' : '#4fdcff' }], '#101418'),
        roughness: 0.5,
      });
      decoL(sign, 78, 8.6, 50, 18, 2.2, 0.1, true);
    }
    // the quadrant edge toward the other arm: jersey line with gaps (base flank cover)
    for (const [z0, z1] of [[60, 74], [86, 100]] as const) {
      const [ax, az] = P(42, z0);
      const [cx, cz] = P(42, z1);
      F.jersey(barrier, ax, az, cx, cz);
    }
    // depot / plaza buildings outside the corner walls
    decoL(k === 0 ? cabinWhite : teamPaint[1], 128, 5, 96, 18, 10, 26, false);
    if (k === 1) {
      const dome = new THREE.SphereGeometry(14, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      const [dx, dz] = P(96, 132);
      B.add(dome, new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.9 }), xform(dx, 0, dz), { cast: false });
    }

    // ---- neutral compound in this half's other quadrant (local NW: x < 0, z > 0 for k=1 -> world SE for k=0)
    // site cabins (2 high), rebar stacks, precast beams, mobile crane, chicanes
    const cab = (x: number, z: number, rot: boolean) => {
      const sx = rot ? 3 : 12, sz = rot ? 12 : 3;
      wallL(k === 0 ? cabinWhite : cabinBlue, x, z, sx, sz, 2.8);
      decoL(k === 0 ? cabinBlue : cabinWhite, x, 4.2, z, sx, 2.8, sz, true);
      for (let i = -1; i <= 1; i++) decoL(glassLit, x + (rot ? 0 : i * 3.6), 1.7, z + (rot ? i * 3.6 : 0), rot ? 3.06 : 1.4, 0.9, rot ? 1.4 : 3.06);
    };
    cab(-60, 62, false);
    cab(-92, 36, true);
    for (const [x, z, rot] of [[-88, 64, false], [-40, 88, true], [-34, 40, false]] as const) {
      wallL(rebar, x, z, rot ? 3 : 9, rot ? 9 : 3, 1.3);
      for (let i = 0; i < 6; i++) decoL(rust, x + (rot ? (i - 2.5) * 0.45 : 0), 1.45, z + (rot ? 0 : (i - 2.5) * 0.45), rot ? 0.2 : 9, 0.2, rot ? 9 : 0.2);
    }
    // precast beams on dunnage
    wallL(concrete, -66, 92, 14, 2.4, 1.8);
    wallL(concrete, -76, 26, 2.4, 10, 1.8);
    // mobile crane
    {
      wallL(teamPaint[k], -84, 88, 4.4, 10, 3.2);
      decoL(dark, -84, 3.8, 85, 3.4, 1.4, 3.4, true);
      const [cx, cz] = P(-84, 85);
      const boom = new THREE.BoxGeometry(1.0, 1.0, 28);
      B.add(boom, yellow, xform(cx, 13, cz + s * 0, -0.9 * s, Math.PI / 4, 0), { cast: true });
      boom.dispose();
    }
    // jersey chicane + cones line
    {
      const [ax, az] = P(-52, 26);
      const [cx, cz] = P(-38, 26);
      F.jersey(barrier, ax, az, cx, cz);
      const [dx, dz] = P(-24, 66);
      const [ex, ez] = P(-24, 78);
      F.jersey(barrier, dx, dz, ex, ez);
    }

    // route chevrons into the tunnels / underpasses
    {
      const yawK = (y: number) => y + (k === 0 ? Math.PI : 0);
      const at = (x: number, z: number, y: number) => {
        const [wx, wz] = P(x, z);
        F.arrows(arrowPaint, wx, wz, yawK(y), 3, 3.2);
      };
      at(62, 26, Math.PI);
      at(62, -26, 0);
      at(26, 62, -Math.PI / 2);
      at(-26, 62, Math.PI / 2);
    }
    // street lamps (sodium) along the base approach roads + light pools
    for (const [x, z] of [[40, 40], [30, 66], [66, 30], [96, 28], [28, 96], [-30, 44], [-44, 30], [-72, 72], [52, 22], [52, -22], [22, 52], [-22, 52], [34, -24], [-24, 34], [88, 62], [62, 92], [-60, 40], [-40, 60]] as const) {
      const [wx, wz] = P(x, z);
      B.box(steel, wx, 5, wz, 0.25, 10, 0.25, { cast: true });
      B.box(dark, wx, 10, wz, 1.4, 0.3, 0.6);
      B.box(sodium, wx, 9.82, wz, 1.1, 0.06, 0.4);
      F.solid(wx - 0.3, wx + 0.3, wz - 0.3, wz + 0.3);
      const pg = new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2).translate(wx, 0.03, wz);
      B.add(pg, pool, undefined, { receive: false });
      pg.dispose();
    }
    // team light pool on the base apron (additive, no real light)
    {
      const [fx, fz] = P(BASE, BASE);
      const tp = new THREE.MeshBasicMaterial({ map: pool.map, color: new THREE.Color(k === 0 ? '#ff7a2a' : '#2ad0ff').multiplyScalar(k === 0 ? 0.12 : 0.06) /* cyan reads ~2x brighter than orange */, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 });
      const pg = new THREE.PlaneGeometry(52, 52).rotateX(-Math.PI / 2).translate(fx, 0.035, fz);
      B.add(pg, tp, undefined, { receive: false });
      pg.dispose();
    }
  }

  // ---- perimeter: noise-barrier panels on a concrete footing
  {
    for (let q = 0; q < 4; q++) {
      const pre = new THREE.Matrix4().makeRotationY((q * Math.PI) / 2);
      const L = HALF * 2 + 2;
      B.box(barrier, 0, 0.55, HALF + 0.5, L, 1.1, 1.0, { pre, uv: 1.6, cast: true });
      B.box(noise, 0, 3.6, HALF + 0.8, L, 5, 0.25, { pre, uv: 2 });
      for (let x = -HALF; x <= HALF; x += 5) B.box(steel, x, 3.4, HALF + 0.95, 0.25, 5.8, 0.25, { pre });
    }
  }

  // ---- beyond the walls: live motorway on viaducts with moving lights, city skyline, cranes
  {
    trafficTex = trafficTexture();
    trafficTex.repeat.set(6, 1);
    const tm = new THREE.MeshBasicMaterial({ map: trafficTex, color: new THREE.Color(1.5, 1.5, 1.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const [z, y] of [[150, 10], [-170, 14]] as const) {
      B.box(concrete, 0, y - 0.8, z, 1400, 1.6, 22, { uv: 4 });
      for (const e of [-1, 1]) B.box(barrier, 0, y + 0.5, z + e * 10.6, 1400, 1.0, 0.5, { uv: 1.6 });
      for (let x = -600; x <= 600; x += 40) B.box(concrete, x, (y - 1.6) / 2, z, 3, y - 1.6, 4, { uv: 2 });
      const g = new THREE.PlaneGeometry(1400, 14).rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, tm);
      m.position.set(0, y + 0.05, z);
      group.add(m);
      for (let x = -600; x <= 600; x += 50) {
        B.box(steel, x, y + 5, z + 10.8, 0.2, 10, 0.2);
        B.box(sodium, x, y + 9.9, z + 9.8, 0.4, 0.08, 1.6);
      }
    }
    const win = [windowsTex(3), windowsTex(4)].map((t) => new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.3, 1.3, 1.3) }));
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2;
      const d = 330 + r() * 220;
      const w = 18 + r() * 30, h = 30 + r() * 110, dd = 18 + r() * 30;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const g = new THREE.BoxGeometry(w, h, dd);
      const uv = g.attributes.uv;
      for (let j = 0; j < uv.count; j++) uv.setXY(j, uv.getX(j) * (w / 30), uv.getY(j) * (h / 60));
      B.add(g, win[i % 2], xform(x, h / 2, z, 0, r() * 1.5, 0), { receive: false });
      g.dispose();
      if (h > 100) B.box(blinkMat, x, h + 1, z, 1, 1, 1);
    }
    for (const [x, z] of [[-150, 60], [140, -90], [60, 160]] as const) {
      B.box(yellow, x, 25, z, 1.6, 50, 1.6);
      B.box(yellow, x + 14, 50.5, z, 40, 1.2, 1.2);
      B.box(blinkMat, x, 51.6, z, 0.6, 0.6, 0.6);
    }
  }
  group.add(skyDome(900, nightSky));
  // cool moonlight fill so vertical faces (retaining walls, piers) never go black; no shadows, two cheap lights
  group.add(new THREE.AmbientLight(0x7484a8, 0.85));
  const fill = new THREE.DirectionalLight(0xa8b8ff, 0.7);
  fill.position.set(-120, 90, -160);
  group.add(fill);

  const arena = F.finish(
    [...spawns, ...looseSpawns([[-40, 70], [40, -70], [-70, 40], [70, -40], [-30, -20], [30, 20], [30, -16 - 14], [-30, 16 + 14], [-90, 70], [90, -70]])],
    [{ x: -BASE, z: -BASE }, { x: BASE, z: BASE }],
    [{ x: -62, z: 0 }, { x: 62, z: 0 }, { x: 0, z: -62 }, { x: 0, z: 62 }, { x: 0, z: -20 }, { x: 0, z: 20 }],
  );
  // night reflections
  const env = bakeEnv(renderer, (s) => {
    s.background = new THREE.Color(0x06070c);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8), new THREE.MeshBasicMaterial({ color: 0x0b0e18, side: THREE.BackSide }));
    s.add(dome);
    for (let i = 0; i < 6; i++) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.6, 0.25).multiplyScalar(2.2) }));
      const a = (i / 6) * Math.PI * 2;
      l.position.set(Math.cos(a) * 30, 18, Math.sin(a) * 30);
      s.add(l);
    }
  });
  group.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m && m.isMeshStandardMaterial && !m.envMap) {
      m.envMap = env;
      m.envMapIntensity = 0.3; // glare pass: 0.5 mirrored the sodium boxes across the whole asphalt
    }
  });
  return arena;
}

const PICK_HALF: [number, number][] = [[62, 0], [0, 62], [46, 34], [96, 36], [36, 96], [64, 76], [-62, 76], [-44, 54], [-76, 44]];

export const JUNCTION: MapDef = {
  id: 'junction',
  name: 'Junction Nine',
  description: 'Unfinished motorway interchange at night. Bases sit in opposite corners: take the roundabout, a cut-and-cover tunnel, or the viaduct underpass.',
  env: {
    hdr: null,
    background: '#05060b',
    fog: { color: '#0d0f16', near: 120, far: 520 },
    // v2: brighter moon + ambient fill so asphalt / walls / props read (sky backdrop stays dark); emissives stay capped
    sun: { color: '#b8c8ff', intensity: 2.0, dir: [-0.35, 1, 0.55] },
    hemi: { sky: '#6a78a3', ground: '#4a3a2a', intensity: 1.75 },
    exposure: 1.15,
    envIntensity: 0.6,
    // only lamp heads (2.4) cross the threshold; light pools, lane paint and windows stay below it
    bloom: { strength: 0.2, threshold: 1.3, radius: 0.3 }, // luminance: sodium head ~1.6 blooms, pools / paint / windows < 1
  },
  pickups: [[0, -22], [0, 22], ...PICK_HALF, ...PICK_HALF.map(([x, z]) => [-x, -z] as [number, number])],
  build,
  update(_dt, time) {
    if (blinkMat) blinkMat.color.setRGB(1, 0.1, 0.05).multiplyScalar(Math.sin(time * 3) > 0.3 ? 2.6 : 0.2);
    if (trafficTex) trafficTex.offset.x = (time * 0.012) % 1;
  },
};
