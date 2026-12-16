// Off-road bodies: TRAILCAT (caged off-road kart), DUNE BUG (open-frame buggy, huge rear tyres) and
// MALLET (wide crossbar nose, bucket seat, exposed frame).
import * as THREE from 'three';
import { loft, tube, rbox, topPlate, limb, type Station, type Parts, type V3 } from '../meshKit';
import type { BodyBuilder, BodyKit, WheelDef } from './kit';

/** Long-travel A-arms + coilover at each corner; inner pickup at |x| = ix. */
function longTravel(P: Parts, K: BodyKit, wheels: WheelDef[], ix: number, shockTop: number) {
  wheels.forEach((wd, i) => {
    for (const s of [-1, 1]) {
      const hx = s * (wd.x + K.TRACK_WIDEN - wd.w / 2 - 0.02);
      const y = wd.r;
      for (const dz of [-0.14, 0.14]) {
        P.add('metal', K.strut([s * ix, y + 0.08, wd.z + dz], [hx, y + 0.06, wd.z], 0.014));
        P.add('metal', K.strut([s * ix, y - 0.1, wd.z + dz], [hx, y - 0.07, wd.z], 0.016));
      }
      P.add('alu', rbox(0.03, 0.2, 0.06, 0.01), [hx, y, wd.z]);
      const lo: V3 = [s * (wd.x + K.TRACK_WIDEN - wd.w / 2 - 0.12), y - 0.06, wd.z];
      const hi: V3 = [s * (ix + 0.06), shockTop, wd.z + (i === 0 ? -0.05 : 0.05)];
      P.add('chrome', K.strut(lo, hi, 0.012, 6));
      const m = (t: number): V3 => [lo[0] + (hi[0] - lo[0]) * t, lo[1] + (hi[1] - lo[1]) * t, lo[2] + (hi[2] - lo[2]) * t];
      P.add('pop', limb(m(0.3), m(0.8), 0.032, 6));
    }
  });
}

export const buildTrailcat: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.66, z: 0.7, r: 0.27, w: 0.24 },
    { x: 0.68, z: -0.62, r: 0.3, w: 0.3 },
  ];
  longTravel(P, K, wheels, 0.22, 0.78);
  // high floor pan + skid plate
  P.add('carbon', topPlate([[-0.26, -0.8], [0.26, -0.8], [0.28, 0.78], [-0.28, 0.78]], 0.025), [0, 0.3, 0]);
  P.add('alu', rbox(0.4, 0.02, 0.4, 0.008), [0, 0.32, 0.94], [-0.45, 0, 0]);
  // small side number panels (pods) + nose panel (tub)
  const pod = (s: number): Station[] => [
    { z: -0.3, w: 0.02, cy: 0.5, ht: 0.12, hb: 0.12, p: 6, cx: s * 0.3 },
    { z: -0.22, w: 0.03, cy: 0.5, ht: 0.14, hb: 0.14, p: 6, cx: s * 0.31 },
    { z: 0.26, w: 0.03, cy: 0.48, ht: 0.12, hb: 0.12, p: 6, cx: s * 0.31 },
    { z: 0.32, w: 0.02, cy: 0.48, ht: 0.1, hb: 0.1, p: 6, cx: s * 0.3 },
  ];
  P.add('livery', loft(pod(1), 8, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 8, 3, [0, 768, 1024, 1024], true, true));
  P.add('livery', loft([
    { z: 0.4, w: 0.22, cy: 0.44, ht: 0.12, hb: 0.12, p: 4 },
    { z: 0.7, w: 0.24, cy: 0.48, ht: 0.12, hb: 0.14, p: 4 },
    { z: 0.96, w: 0.2, cy: 0.46, ht: 0.06, hb: 0.12, p: 3.6 },
  ], 14, 3, [0, 0, 1024, 512], true, true));
  // brush guard
  P.begin('nose');
  P.add('black', tube([[-0.3, 0.36, 1.0], [-0.28, 0.62, 1.08], [0, 0.66, 1.12], [0.28, 0.62, 1.08], [0.3, 0.36, 1.0]], 0.024, 12, 6));
  P.add('black', K.strut([-0.3, 0.44, 1.04], [0.3, 0.44, 1.04], 0.02));
  for (const s of [-1, 1]) {
    P.add('black', new THREE.CylinderGeometry(0.05, 0.045, 0.06, 10), [s * 0.16, 0.58, 1.07], [Math.PI / 2, 0, 0]);
    P.add('head', new THREE.CircleGeometry(0.042, 10), [s * 0.16, 0.58, 1.101]);
  }
  P.end();
  const driver = K.addDriver(P, -0.2, 0.36, 0.24, 0.72);
  // full boxy cage: main hoop, front hoop, roof rails, rear stays, side bars
  P.add('paint', tube([[-0.32, 0.34, -0.4], [-0.3, 1.12, -0.44], [0.3, 1.12, -0.44], [0.32, 0.34, -0.4]], 0.026, 12, 6));
  P.add('paint', tube([[-0.3, 0.36, 0.46], [-0.28, 1.04, 0.26], [0.28, 1.04, 0.26], [0.3, 0.36, 0.46]], 0.024, 12, 6));
  for (const s of [-1, 1]) {
    P.add('paint', K.strut([s * 0.3, 1.12, -0.44], [s * 0.28, 1.04, 0.26], 0.024, 6));
    P.add('paint', K.strut([s * 0.3, 1.08, -0.45], [s * 0.3, 0.44, -0.96], 0.02, 6));
    P.add('paint', K.strut([s * 0.32, 0.6, -0.4], [s * 0.31, 0.62, 0.38], 0.02, 6));
  }
  P.add('paint', K.strut([-0.3, 1.1, -0.44], [0.3, 0.6, -0.42], 0.018, 6));
  // roof panel + light pod
  P.add('black', topPlate([[-0.27, -0.4], [0.27, -0.4], [0.25, 0.22], [-0.25, 0.22]], 0.015, 0.004), [0, 1.14, 0]);
  P.add('black', rbox(0.4, 0.06, 0.06, 0.015), [0, 1.08, 0.3]);
  for (const x of [-0.12, 0, 0.12]) P.add('head', new THREE.CircleGeometry(0.022, 8), [x, 1.08, 0.332]);
  // rear engine, upswept pipe, mud flaps
  const hdr = K.addEngine(P, 0, 0.38, -0.72);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [hdr, [0.18, 0.62, -0.86], [0.24, 0.76, -0.94], [0.25, 0.86, -0.96]], 0.03, 0.08));
  P.end();
  for (const s of [-1, 1]) {
    P.add('rubber', rbox(0.28, 0.22, 0.012, 0.004), [s * 0.7, 0.2, -0.98]);
    P.add('brake', rbox(0.06, 0.05, 0.02, 0.008), [s * 0.28, 0.5, -0.97]);
  }
  return { wheels, driver, layout: { tubLen: 0.56, tubPerim: 0.9, noseZ: 0.5, podLen: 0.62, podPerim: 0.56 } };
};

export const buildDunebug: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.56, z: 0.74, r: 0.21, w: 0.14 },
    { x: 0.68, z: -0.6, r: 0.33, w: 0.36 },
  ];
  // fibreglass bathtub nose (tub) over a tube frame
  P.add('livery', loft([
    { z: -0.2, w: 0.3, cy: 0.38, ht: 0.06, hb: 0.12, p: 3 },
    { z: 0.2, w: 0.34, cy: 0.38, ht: 0.08, hb: 0.14, p: 3.2 },
    { z: 0.6, w: 0.36, cy: 0.42, ht: 0.12, hb: 0.14, p: 3.2 },
    { z: 0.96, w: 0.3, cy: 0.42, ht: 0.1, hb: 0.12, p: 3 },
    { z: 1.12, w: 0.2, cy: 0.38, ht: 0.05, hb: 0.08, p: 2.6 },
  ], 18, 3, [0, 0, 1024, 512], true, true));
  // flared front fenders
  for (const s of [-1, 1]) P.add('paint', loft([
    { z: 0.46, w: 0.04, cy: 0.42, ht: 0.03, hb: 0.03, p: 3, cx: s * 0.46 },
    { z: 0.6, w: 0.12, cy: 0.48, ht: 0.04, hb: 0.03, p: 3, cx: s * 0.52 },
    { z: 0.88, w: 0.12, cy: 0.48, ht: 0.04, hb: 0.03, p: 3, cx: s * 0.53 },
    { z: 1.02, w: 0.06, cy: 0.42, ht: 0.03, hb: 0.03, p: 3, cx: s * 0.5 },
  ], 10, 3, [0, 0, 1, 1], true, true));
  // side frame rails + nerf bars (pods rect on the small side boxes)
  for (const s of [-1, 1]) {
    P.add('metal', tube([[s * 0.28, 0.24, 0.9], [s * 0.34, 0.22, 0.3], [s * 0.36, 0.24, -0.3], [s * 0.34, 0.3, -0.8]], 0.022, 12, 6));
    P.add('chrome', tube([[s * 0.36, 0.26, 0.4], [s * 0.5, 0.28, 0.3], [s * 0.52, 0.28, -0.1], [s * 0.38, 0.28, -0.24]], 0.016, 10, 5));
  }
  const pod = (s: number): Station[] => [
    { z: -0.2, w: 0.02, cy: 0.36, ht: 0.06, hb: 0.06, p: 5, cx: s * 0.36 },
    { z: -0.12, w: 0.03, cy: 0.36, ht: 0.08, hb: 0.08, p: 5, cx: s * 0.37 },
    { z: 0.22, w: 0.03, cy: 0.36, ht: 0.08, hb: 0.08, p: 5, cx: s * 0.37 },
    { z: 0.3, w: 0.02, cy: 0.36, ht: 0.06, hb: 0.06, p: 5, cx: s * 0.36 },
  ];
  P.add('livery', loft(pod(1), 8, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 8, 3, [0, 768, 1024, 1024], true, true));
  P.add('carbon', topPlate([[-0.3, -0.5], [0.3, -0.5], [0.3, 0.4], [-0.3, 0.4]], 0.02), [0, 0.24, 0]);
  // front beam axle + trailing arms
  P.add('metal', K.strut([-0.5, 0.22, 0.74], [0.5, 0.22, 0.74], 0.024));
  for (const s of [-1, 1]) P.add('metal', K.strut([s * 0.3, 0.26, 0.5], [s * 0.48, 0.22, 0.74], 0.016));
  // rear swing axles
  for (const s of [-1, 1]) P.add('metal', K.strut([s * 0.18, 0.36, -0.6], [s * 0.5, 0.33, -0.6], 0.03));
  P.begin('nose');
  P.add('chrome', tube([[-0.24, 0.3, 1.08], [-0.2, 0.32, 1.2], [0.2, 0.32, 1.2], [0.24, 0.3, 1.08]], 0.02, 10, 5));
  for (const s of [-1, 1]) {
    P.add('chrome', new THREE.CylinderGeometry(0.06, 0.05, 0.07, 12, 1, true), [s * 0.2, 0.54, 0.96], [Math.PI / 2 - 0.2, 0, 0]);
    P.add('head', new THREE.CircleGeometry(0.055, 12), [s * 0.2, 0.547, 0.995], [-0.2, 0, 0]);
  }
  P.end();
  const driver = K.addDriver(P, -0.3, 0.3, 0.24, 0.66);
  // single roll bar + diagonal brace
  P.add('paint', tube([[-0.34, 0.3, -0.42], [-0.32, 1.06, -0.46], [0, 1.12, -0.48], [0.32, 1.06, -0.46], [0.34, 0.3, -0.42]], 0.028, 14, 6));
  for (const s of [-1, 1]) P.add('paint', K.strut([s * 0.3, 1.02, -0.47], [s * 0.3, 0.46, -0.88], 0.02, 6));
  // rear-mounted flat engine, big air cleaner, twin pipes
  P.add('alu', rbox(0.46, 0.2, 0.3, 0.05), [0, 0.44, -0.8]);
  P.add('black', rbox(0.5, 0.05, 0.12, 0.02), [0, 0.42, -0.98]);
  P.add('chrome', new THREE.CylinderGeometry(0.11, 0.11, 0.08, 14), [0, 0.6, -0.78]);
  P.add('pop', new THREE.CylinderGeometry(0.1, 0.1, 0.02, 14), [0, 0.65, -0.78]);
  P.begin('exhaust');
  for (const s of [-1, 1]) exhausts.push(K.addExhaust(P, [[s * 0.14, 0.4, -0.9], [s * 0.14, 0.34, -1.0], [s * 0.15, 0.36, -1.06], [s * 0.16, 0.38, -1.1]], 0.028, 0.06));
  P.end();
  for (const s of [-1, 1]) P.add('brake', new THREE.CircleGeometry(0.035, 10), [s * 0.3, 0.46, -0.96], [0, Math.PI, 0]);
  return { wheels, driver, layout: { tubLen: 1.32, tubPerim: 1.2, noseZ: 0.8, podLen: 0.5, podPerim: 0.3 } };
};

export const buildMallet: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.62, z: 0.7, r: 0.24, w: 0.2 },
    { x: 0.64, z: -0.6, r: 0.28, w: 0.28 },
  ];
  longTravel(P, K, wheels, 0.2, 0.68);
  // exposed perimeter frame in raw metal
  for (const s of [-1, 1]) {
    P.add('metal', tube([[s * 0.18, 0.3, 1.0], [s * 0.24, 0.3, 0.5], [s * 0.3, 0.3, -0.2], [s * 0.28, 0.34, -0.88]], 0.024, 12, 6));
    P.add('metal', tube([[s * 0.18, 0.3, 0.9], [s * 0.22, 0.56, 0.5], [s * 0.3, 0.62, 0.0], [s * 0.3, 0.6, -0.4]], 0.02, 12, 6));
    P.add('metal', K.strut([s * 0.24, 0.3, 0.5], [s * 0.22, 0.56, 0.5], 0.018));
    P.add('metal', K.strut([s * 0.3, 0.3, -0.2], [s * 0.3, 0.6, -0.2], 0.018));
  }
  for (const z of [0.9, 0.1, -0.5]) P.add('metal', K.strut([-0.28, 0.3, z], [0.28, 0.3, z], 0.018));
  P.add('carbon', topPlate([[-0.27, -0.7], [0.27, -0.7], [0.24, 0.9], [-0.24, 0.9]], 0.02), [0, 0.32, 0]);
  // hood panel (tub) + side number panels (pods)
  P.add('livery', loft([
    { z: 0.36, w: 0.18, cy: 0.5, ht: 0.06, hb: 0.12, p: 4 },
    { z: 0.7, w: 0.2, cy: 0.5, ht: 0.08, hb: 0.14, p: 4 },
    { z: 1.0, w: 0.16, cy: 0.46, ht: 0.05, hb: 0.1, p: 3.6 },
  ], 14, 3, [0, 0, 1024, 512], true, true));
  const pod = (s: number): Station[] => [
    { z: -0.26, w: 0.02, cy: 0.5, ht: 0.08, hb: 0.08, p: 6, cx: s * 0.315 },
    { z: -0.18, w: 0.03, cy: 0.5, ht: 0.1, hb: 0.1, p: 6, cx: s * 0.32 },
    { z: 0.28, w: 0.03, cy: 0.5, ht: 0.1, hb: 0.1, p: 6, cx: s * 0.32 },
    { z: 0.36, w: 0.02, cy: 0.5, ht: 0.08, hb: 0.08, p: 6, cx: s * 0.315 },
  ];
  P.add('livery', loft(pod(1), 8, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 8, 3, [0, 768, 1024, 1024], true, true));
  // the crossbar nose: a full-width bar ahead of the front wheels with lamp pods at each end
  P.begin('nose');
  const nx = wheels[0].x + K.TRACK_WIDEN + 0.08;
  P.add('paint', rbox(nx * 2, 0.1, 0.14, 0.04), [0, 0.42, 1.1]);
  P.add('accent', rbox(nx * 2 - 0.1, 0.025, 0.15, 0.01), [0, 0.47, 1.1]);
  for (const s of [-1, 1]) {
    P.add('paint', rbox(0.16, 0.16, 0.2, 0.05), [s * nx, 0.42, 1.1]);
    P.add('head', new THREE.CircleGeometry(0.05, 12), [s * nx, 0.42, 1.202]);
    P.add('chrome', new THREE.TorusGeometry(0.055, 0.01, 4, 12), [s * nx, 0.42, 1.2]);
    P.add('metal', K.strut([s * 0.18, 0.3, 1.0], [s * 0.4, 0.42, 1.08], 0.02));
  }
  P.add('metal', K.strut([0, 0.3, 1.0], [0, 0.42, 1.06], 0.022));
  P.end();
  const driver = K.addDriver(P, -0.22, 0.36, 0.24, 0.72);
  // bucket seat shell around the stock seat (accent colour)
  P.add('accent', new THREE.LatheGeometry([
    new THREE.Vector2(0.21, -0.02), new THREE.Vector2(0.25, 0.1), new THREE.Vector2(0.25, 0.4), new THREE.Vector2(0.22, 0.6), new THREE.Vector2(0.17, 0.66),
  ], 10, Math.PI * 0.5, Math.PI), [0, 0.34, -0.2], [-0.3, 0, 0]);
  // roll bar
  P.add('metal', tube([[-0.3, 0.6, -0.42], [-0.28, 1.12, -0.46], [0, 1.18, -0.48], [0.28, 1.12, -0.46], [0.3, 0.6, -0.42]], 0.026, 12, 6));
  for (const s of [-1, 1]) P.add('metal', K.strut([s * 0.28, 1.08, -0.47], [s * 0.28, 0.4, -0.9], 0.02, 6));
  const hdr = K.addEngine(P, 0, 0.4, -0.72);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [hdr, [-0.16, 0.62, -0.86], [-0.22, 0.7, -0.96], [-0.23, 0.74, -1.0]], 0.032, 0.08));
  P.end();
  P.add('black', rbox(0.7, 0.08, 0.08, 0.02), [0, 0.36, -0.96]);
  for (const s of [-1, 1]) P.add('brake', rbox(0.08, 0.04, 0.02, 0.008), [s * 0.24, 0.42, -1.0]);
  return { wheels, driver, layout: { tubLen: 0.64, tubPerim: 0.7, noseZ: 0.5, podLen: 0.54, podPerim: 0.26 } };
};
