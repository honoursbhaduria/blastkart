// Low-poly, flat-shaded bodies: PRISM (compact), FACET GT (long, slab wing) and WEDGE (minimal doorstop).
// Every panel is a handful of facets with per-face normals.
import * as THREE from 'three';
import { loft, topPlate, sidePlate, type Station } from '../meshKit';
import { flat, type BodyBuilder, type BodyKit, type WheelDef } from './kit';
import type { Parts } from '../meshKit';

/** Low-poly box/cylinder primitives (flat). */
const box = (w: number, h: number, d: number) => flat(new THREE.BoxGeometry(w, h, d));
const cyl = (r0: number, r1: number, h: number, n = 6) => flat(new THREE.CylinderGeometry(r0, r1, h, n));
const lp = (st: Station[], around: number, uv: [number, number, number, number]) => flat(loft(st, around, 1, uv, true, true));

/** Faceted roll hoop from straight segments. */
function hoop(P: Parts, K: BodyKit, z: number, base: number, top: number, hw: number) {
  const pts: [number, number, number][] = [[-hw, base, z + 0.04], [-hw * 0.85, top - 0.08, z], [hw * 0.85, top - 0.08, z], [hw, base, z + 0.04]];
  for (let i = 0; i < pts.length - 1; i++) P.add('metal', flat(K.strut(pts[i], pts[i + 1], 0.022, 4)));
}

export const buildPrism: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.54, z: 0.66, r: 0.18, w: 0.18 },
    { x: 0.58, z: -0.6, r: 0.22, w: 0.24 },
  ];
  P.add('livery', lp([
    { z: -0.9, w: 0.26, cy: 0.34, ht: 0.1, hb: 0.12, p: 2 },
    { z: -0.55, w: 0.34, cy: 0.38, ht: 0.16, hb: 0.16, p: 2 },
    { z: -0.15, w: 0.34, cy: 0.32, ht: 0.06, hb: 0.15, p: 2 },
    { z: 0.35, w: 0.32, cy: 0.33, ht: 0.1, hb: 0.15, p: 2 },
    { z: 0.8, w: 0.22, cy: 0.3, ht: 0.08, hb: 0.12, p: 2 },
    { z: 1.06, w: 0.12, cy: 0.24, ht: 0.03, hb: 0.06, p: 2 },
  ], 6, [0, 0, 1024, 512]));
  const pod = (s: number): Station[] => [
    { z: -0.3, w: 0.04, cy: 0.24, ht: 0.05, hb: 0.06, p: 2, cx: s * 0.46 },
    { z: -0.2, w: 0.1, cy: 0.25, ht: 0.1, hb: 0.1, p: 2, cx: s * 0.47 },
    { z: 0.24, w: 0.1, cy: 0.24, ht: 0.08, hb: 0.1, p: 2, cx: s * 0.46 },
    { z: 0.36, w: 0.04, cy: 0.23, ht: 0.04, hb: 0.05, p: 2, cx: s * 0.45 },
  ];
  P.add('livery', lp(pod(1), 6, [0, 512, 1024, 768]));
  P.add('livery', lp(pod(-1), 6, [0, 768, 1024, 1024]));
  P.add('black', flat(topPlate([[-0.3, -0.85], [0.3, -0.85], [0.34, 0.9], [-0.34, 0.9]], 0.03, 0)), [0, 0.15, 0]);
  // faceted front wing on the nose
  P.begin('nose');
  P.add('paint', flat(topPlate([[-0.5, 0.98], [0.5, 0.98], [0.46, 1.12], [-0.46, 1.12]], 0.025, 0)), [0, 0.16, 0]);
  for (const s of [-1, 1]) P.add('accent', flat(sidePlate([[0.96, 0.12], [1.14, 0.12], [1.1, 0.24], [0.98, 0.24]], 0.02, 0)), [s * 0.5, 0, 0]);
  P.end();
  // side arms to the wheels
  for (const wd of wheels) for (const s of [-1, 1]) P.add('metal', flat(K.strut([s * 0.3, wd.r, wd.z], [s * (wd.x + K.TRACK_WIDEN - wd.w / 2), wd.r, wd.z], 0.02, 4)));
  const driver = K.addDriver(P, -0.26, 0.26, 0.24, 0.62);
  hoop(P, K, -0.5, 0.48, 0.98, 0.26);
  // engine block + hex pipe
  P.add('alu', box(0.3, 0.18, 0.26), [0, 0.52, -0.74]);
  P.add('accent', box(0.22, 0.05, 0.2), [0, 0.64, -0.76]);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [[0.12, 0.5, -0.82], [0.15, 0.46, -0.92], [0.16, 0.45, -1.0], [0.16, 0.45, -1.04]], 0.035, 0.07));
  P.end();
  P.add('brake', box(0.36, 0.03, 0.02), [0, 0.38, -0.93]);
  P.add('head', box(0.24, 0.025, 0.02), [0, 0.3, 1.03]);
  return { wheels, driver, layout: { tubLen: 1.96, tubPerim: 1.3, noseZ: 0.84, podLen: 0.66, podPerim: 0.56 } };
};

export const buildFacet: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.54, z: 0.78, r: 0.17, w: 0.17 },
    { x: 0.58, z: -0.62, r: 0.21, w: 0.24 },
  ];
  // long arrow tub
  P.add('livery', lp([
    { z: -0.98, w: 0.2, cy: 0.34, ht: 0.08, hb: 0.1, p: 2 },
    { z: -0.6, w: 0.3, cy: 0.36, ht: 0.14, hb: 0.15, p: 2 },
    { z: -0.15, w: 0.3, cy: 0.3, ht: 0.05, hb: 0.14, p: 2 },
    { z: 0.45, w: 0.24, cy: 0.28, ht: 0.08, hb: 0.12, p: 2 },
    { z: 1.0, w: 0.12, cy: 0.22, ht: 0.05, hb: 0.08, p: 2 },
    { z: 1.32, w: 0.03, cy: 0.18, ht: 0.015, hb: 0.03, p: 2 },
  ], 6, [0, 0, 1024, 512]));
  // angular side blades (pods)
  const pod = (s: number): Station[] => [
    { z: -0.36, w: 0.03, cy: 0.24, ht: 0.12, hb: 0.06, p: 2, cx: s * 0.46 },
    { z: -0.26, w: 0.09, cy: 0.25, ht: 0.14, hb: 0.09, p: 2, cx: s * 0.47 },
    { z: 0.3, w: 0.07, cy: 0.22, ht: 0.05, hb: 0.08, p: 2, cx: s * 0.44 },
    { z: 0.48, w: 0.02, cy: 0.2, ht: 0.02, hb: 0.03, p: 2, cx: s * 0.42 },
  ];
  P.add('livery', lp(pod(1), 4, [0, 512, 1024, 768]));
  P.add('livery', lp(pod(-1), 4, [0, 768, 1024, 1024]));
  P.add('black', flat(topPlate([[-0.28, -0.9], [0.28, -0.9], [0.3, 0.9], [-0.3, 0.9]], 0.03, 0)), [0, 0.14, 0]);
  for (const wd of wheels) for (const s of [-1, 1]) P.add('metal', flat(K.strut([s * 0.26, wd.r, wd.z], [s * (wd.x + K.TRACK_WIDEN - wd.w / 2), wd.r, wd.z], 0.018, 4)));
  P.begin('nose');
  P.add('paint', flat(topPlate([[-0.56, 1.14], [0.56, 1.14], [0.5, 1.28], [-0.5, 1.28]], 0.022, 0)), [0, 0.14, 0], [0.08, 0, 0]);
  P.end();
  const driver = K.addDriver(P, -0.28, 0.24, 0.24, 0.6);
  hoop(P, K, -0.52, 0.46, 0.96, 0.24);
  // slab wing on two blade pylons
  P.begin('wing');
  P.add('paint', flat(topPlate([[-0.58, -0.78], [0.58, -0.78], [0.58, -1.02], [-0.58, -1.02]], 0.03, 0)), [0, 0.9, 0], [-0.12, 0, 0]);
  for (const s of [-1, 1]) {
    P.add('accent', flat(sidePlate([[-0.74, 0.76], [-1.06, 0.76], [-1.08, 1.0], [-0.76, 0.98]], 0.02, 0)), [s * 0.59, 0, 0]);
    P.add('black', flat(sidePlate([[-0.7, 0.4], [-0.82, 0.4], [-0.9, 0.88], [-0.8, 0.88]], 0.025, 0)), [s * 0.16, 0, 0]);
  }
  P.end();
  P.add('alu', box(0.28, 0.16, 0.24), [0, 0.46, -0.74]);
  P.begin('exhaust');
  for (const s of [-1, 1]) exhausts.push(K.addExhaust(P, [[s * 0.1, 0.44, -0.82], [s * 0.12, 0.4, -0.94], [s * 0.12, 0.39, -1.02], [s * 0.12, 0.39, -1.05]], 0.028, 0.06));
  P.end();
  P.add('brake', box(0.3, 0.025, 0.02), [0, 0.34, -0.99]);
  return { wheels, driver, layout: { tubLen: 2.3, tubPerim: 1.1, noseZ: 0.86, podLen: 0.84, podPerim: 0.5 } };
};

export const buildWedge: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.52, z: 0.66, r: 0.17, w: 0.17 },
    { x: 0.56, z: -0.58, r: 0.2, w: 0.22 },
  ];
  // one doorstop wedge: four-sided loft (diamond-ish sections squared off by p)
  P.add('livery', lp([
    { z: -0.92, w: 0.34, cy: 0.34, ht: 0.14, hb: 0.14, p: 8 },
    { z: -0.45, w: 0.36, cy: 0.33, ht: 0.13, hb: 0.15, p: 8 },
    { z: 0.25, w: 0.34, cy: 0.27, ht: 0.07, hb: 0.11, p: 8 },
    { z: 1.04, w: 0.3, cy: 0.2, ht: 0.02, hb: 0.06, p: 8 },
  ], 8, [0, 0, 1024, 512]));
  // flat slab side plates (pods)
  const pod = (s: number): Station[] => [
    { z: -0.28, w: 0.06, cy: 0.22, ht: 0.07, hb: 0.07, p: 8, cx: s * 0.45 },
    { z: 0.34, w: 0.06, cy: 0.2, ht: 0.05, hb: 0.06, p: 8, cx: s * 0.44 },
  ];
  P.add('livery', lp(pod(1), 4, [0, 512, 1024, 768]));
  P.add('livery', lp(pod(-1), 4, [0, 768, 1024, 1024]));
  for (const wd of wheels) for (const s of [-1, 1]) P.add('black', box(wd.x + K.TRACK_WIDEN - wd.w / 2 - 0.3, 0.05, 0.08), [s * (wd.x + K.TRACK_WIDEN - wd.w / 2 + 0.3) / 2, wd.r, wd.z]);
  // cockpit cut + seat
  P.add('black', flat(topPlate([[-0.22, -0.42], [0.22, -0.42], [0.22, 0.1], [-0.22, 0.1]], 0.01, 0)), [0, 0.42, 0]);
  const driver = K.addDriver(P, -0.24, 0.26, 0.24, 0.62);
  hoop(P, K, -0.5, 0.48, 0.94, 0.24);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [[0, 0.3, -0.86], [0, 0.3, -0.92], [0, 0.3, -0.98], [0, 0.3, -1.0]], 0.04, 0.05));
  P.end();
  P.add('brake', box(0.5, 0.03, 0.02), [0, 0.42, -0.93]);
  P.begin('nose');
  P.add('head', box(0.46, 0.02, 0.02), [0, 0.2, 1.05]);
  P.end();
  P.add('accent', box(0.74, 0.02, 0.05), [0, 0.47, -0.88]);
  return { wheels, driver, layout: { tubLen: 1.96, tubPerim: 1.3, noseZ: 0.84, podLen: 0.62, podPerim: 0.4 } };
};
