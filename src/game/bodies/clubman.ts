// CLUBMAN: classic sprint kart. Bare twin-rail tube chassis, side pods, front fairing + nassau panel,
// rear tube bumper, engine hung on the right hip with the exhaust swept behind.
import * as THREE from 'three';
import { loft, tube, rbox, topPlate, sidePlate, type Station } from '../meshKit';
import type { BodyBuilder, WheelDef } from './kit';

export const buildClubman: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.52, z: 0.64, r: 0.15, w: 0.14 },
    { x: 0.56, z: -0.58, r: 0.17, w: 0.22 },
  ];
  // twin main rails + cross members (chrome-moly tubes)
  for (const s of [-1, 1]) {
    P.add('metal', tube([[s * 0.16, 0.1, 0.86], [s * 0.22, 0.09, 0.5], [s * 0.3, 0.09, 0.0], [s * 0.32, 0.1, -0.5], [s * 0.3, 0.11, -0.74]], 0.018, 14, 6));
    // front stub axle + kingpin + track rod
    P.add('metal', K.strut([s * 0.2, 0.13, 0.64], [s * (wheels[0].x - 0.08), 0.15, 0.64], 0.014));
    P.add('alu', new THREE.CylinderGeometry(0.018, 0.018, 0.12, 8), [s * (wheels[0].x - 0.08), 0.15, 0.64]);
    P.add('metal', K.strut([0, 0.18, 0.5], [s * (wheels[0].x - 0.1), 0.16, 0.56], 0.008));
    // bearing carriers on the rear axle
    P.add('alu', rbox(0.05, 0.09, 0.07, 0.01), [s * 0.32, 0.17, -0.58]);
  }
  for (const z of [0.72, 0.2, -0.36, -0.7]) P.add('metal', K.strut([-0.3, 0.1, z], [0.3, 0.1, z], 0.014));
  // live rear axle with sprocket
  P.add('alu', K.strut([-0.58, 0.17, -0.58], [0.58, 0.17, -0.58], 0.02, 8));
  P.add('black', new THREE.CylinderGeometry(0.08, 0.08, 0.012, 16), [0.18, 0.17, -0.58], [0, 0, Math.PI / 2]);
  // floor tray
  P.add('carbon', topPlate([[-0.18, 0.2], [0.18, 0.2], [0.14, 0.7], [-0.14, 0.7]], 0.012, 0.004), [0, 0.1, 0]);
  // side pods (livery atlas pod rects): plastic pods between the wheels
  const pod = (s: number): Station[] => [
    { z: -0.32, w: 0.03, cy: 0.17, ht: 0.03, hb: 0.03, p: 3, cx: s * 0.47 },
    { z: -0.24, w: 0.11, cy: 0.18, ht: 0.08, hb: 0.06, p: 3.4, cx: s * 0.48 },
    { z: 0.22, w: 0.11, cy: 0.18, ht: 0.07, hb: 0.06, p: 3.4, cx: s * 0.47 },
    { z: 0.36, w: 0.05, cy: 0.17, ht: 0.03, hb: 0.03, p: 3, cx: s * 0.45 },
  ];
  P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, true));
  // nose fairing (tub rect) spanning the front axle
  P.begin('nose');
  P.add('livery', loft([
    { z: 0.74, w: 0.3, cy: 0.15, ht: 0.05, hb: 0.05, p: 3 },
    { z: 0.86, w: 0.44, cy: 0.16, ht: 0.08, hb: 0.06, p: 3.4 },
    { z: 0.98, w: 0.44, cy: 0.15, ht: 0.07, hb: 0.06, p: 3.4 },
    { z: 1.06, w: 0.36, cy: 0.13, ht: 0.03, hb: 0.04, p: 3 },
  ], 16, 3, [0, 0, 1024, 512], true, true));
  P.end();
  // nassau panel (front number board above the driver's shins) on a bracket
  P.add('paint', rbox(0.36, 0.2, 0.025, 0.04), [0, 0.36, 0.7], [-0.5, 0, 0]);
  P.add('metal', K.strut([0, 0.12, 0.8], [0, 0.3, 0.72], 0.01));
  // front bumper loop
  P.add('chrome', tube([[-0.18, 0.12, 0.86], [-0.14, 0.14, 1.06], [0, 0.15, 1.1], [0.14, 0.14, 1.06], [0.18, 0.12, 0.86]], 0.014, 10, 5));
  // driver + seat
  const driver = K.addDriver(P, -0.32, 0.14, 0.24, 0.5);
  P.add('metal', K.strut([-0.16, 0.12, -0.32], [-0.16, 0.36, -0.42], 0.012));
  P.add('metal', K.strut([0.16, 0.12, -0.32], [0.16, 0.36, -0.42], 0.012));
  // engine on the right hip, chain to axle sprocket
  const hdr = K.addEngine(P, 0.36, 0.14, -0.3);
  P.add('black', tube([[0.26, 0.3, -0.3], [0.2, 0.22, -0.48], [0.19, 0.17, -0.6]], 0.008, 6, 4));
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [hdr, [0.44, 0.36, -0.44], [0.46, 0.34, -0.74], [0.44, 0.3, -0.86]], 0.026, 0.08));
  P.end();
  // fuel tank between the legs
  P.add('pop', new THREE.CylinderGeometry(0.07, 0.07, 0.16, 12), [0, 0.2, 0.42], [Math.PI / 2, 0, 0]);
  // rear tube bumper with brake light
  P.add('chrome', tube([[-0.62, 0.16, -0.66], [-0.56, 0.18, -0.86], [0, 0.2, -0.92], [0.56, 0.18, -0.86], [0.62, 0.16, -0.66]], 0.018, 14, 5));
  for (const s of [-1, 1]) P.add('chrome', K.strut([s * 0.3, 0.12, -0.72], [s * 0.3, 0.19, -0.9], 0.014));
  P.add('brake', rbox(0.2, 0.03, 0.02, 0.008), [0, 0.24, -0.93]);
  P.add('carbon', sidePlate([[-0.9, 0.2], [-0.92, 0.32], [-0.88, 0.32], [-0.86, 0.2]], 0.3, 0), [0, 0, 0]);
  return { wheels, driver, layout: { tubLen: 0.32, tubPerim: 0.9, noseZ: 0.5, podLen: 0.68, podPerim: 0.42 } };
};
