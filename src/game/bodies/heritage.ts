// HERITAGE: 1960s-style tube kart. Thin chrome frame, small rounded front fairing, a round fuel tank on the
// steering column, a low fibreglass seat and a side engine with a long swept chrome pipe.
import * as THREE from 'three';
import { loft, tube, rbox, type Station } from '../meshKit';
import type { BodyBuilder, WheelDef } from './kit';

export const buildHeritage: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.5, z: 0.62, r: 0.14, w: 0.1 },
    { x: 0.52, z: -0.54, r: 0.16, w: 0.14 },
  ];
  // looped chrome frame (one rail per side, bent up at the nose) + cross tubes
  for (const s of [-1, 1]) {
    P.add('chrome', tube([[s * 0.1, 0.16, 0.92], [s * 0.2, 0.11, 0.66], [s * 0.26, 0.1, 0.2], [s * 0.3, 0.1, -0.3], [s * 0.3, 0.12, -0.62], [s * 0.2, 0.15, -0.76]], 0.014, 18, 6));
    P.add('chrome', K.strut([s * 0.2, 0.12, 0.62], [s * (wheels[0].x - 0.06), 0.14, 0.62], 0.011, 6));
    P.add('chrome', K.strut([0, 0.2, 0.5], [s * (wheels[0].x - 0.08), 0.15, 0.55], 0.006, 4));
  }
  P.add('chrome', tube([[-0.2, 0.15, -0.76], [0, 0.16, -0.8], [0.2, 0.15, -0.76]], 0.014, 6, 6));
  P.add('chrome', tube([[-0.1, 0.16, 0.92], [0, 0.17, 0.96], [0.1, 0.16, 0.92]], 0.014, 6, 6));
  for (const z of [0.3, -0.2]) P.add('chrome', K.strut([-0.27, 0.1, z], [0.27, 0.1, z], 0.012, 6));
  P.add('alu', K.strut([-0.52, 0.16, -0.54], [0.52, 0.16, -0.54], 0.016, 8));
  P.add('alu', rbox(0.3, 0.006, 0.6, 0.003), [0, 0.11, 0.2]);
  // small rounded front fairing (tub rect)
  P.begin('nose');
  P.add('livery', loft([
    { z: 0.7, w: 0.08, cy: 0.2, ht: 0.04, hb: 0.04, p: 2.2 },
    { z: 0.8, w: 0.2, cy: 0.22, ht: 0.1, hb: 0.06, p: 2.4 },
    { z: 0.94, w: 0.22, cy: 0.21, ht: 0.08, hb: 0.06, p: 2.4 },
    { z: 1.02, w: 0.14, cy: 0.19, ht: 0.04, hb: 0.04, p: 2.2 },
  ], 16, 3, [0, 0, 1024, 512], true, true));
  P.end();
  // round fuel tank on the column, chrome cap
  P.add('accent', new THREE.CylinderGeometry(0.09, 0.09, 0.16, 16), [0, 0.38, 0.5], [0, 0, Math.PI / 2]);
  P.add('chrome', new THREE.CylinderGeometry(0.025, 0.025, 0.03, 10), [0, 0.475, 0.5]);
  for (const s of [-1, 1]) P.add('chrome', new THREE.TorusGeometry(0.09, 0.008, 4, 16), [s * 0.08, 0.38, 0.5], [0, Math.PI / 2, 0]);
  P.add('chrome', K.strut([0, 0.14, 0.6], [0, 0.3, 0.52], 0.01, 5));
  // low seat shells either side of the driver (pods rect, number roundels)
  const shell = (s: number): Station[] => [
    { z: -0.5, w: 0.02, cy: 0.24, ht: 0.1, hb: 0.08, p: 2.4, cx: s * 0.2 },
    { z: -0.42, w: 0.04, cy: 0.26, ht: 0.14, hb: 0.1, p: 2.4, cx: s * 0.21 },
    { z: -0.12, w: 0.04, cy: 0.2, ht: 0.08, hb: 0.06, p: 2.4, cx: s * 0.21 },
    { z: -0.04, w: 0.02, cy: 0.18, ht: 0.04, hb: 0.04, p: 2.4, cx: s * 0.2 },
  ];
  P.add('livery', loft(shell(1), 10, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(shell(-1), 10, 3, [0, 768, 1024, 1024], true, true));
  const driver = K.addDriver(P, -0.32, 0.14, 0.24, 0.52);
  // side engine with finned barrel + long swept pipe
  const hdr = K.addEngine(P, 0.36, 0.14, -0.22);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [hdr, [0.46, 0.3, -0.34], [0.46, 0.24, -0.62], [0.42, 0.22, -0.82]], 0.02, 0.07));
  P.end();
  P.add('black', tube([[0.24, 0.24, -0.24], [0.2, 0.2, -0.4], [0.2, 0.16, -0.54]], 0.006, 6, 4));
  // rear number plate + tiny tail lamp
  P.add('paint', rbox(0.28, 0.14, 0.012, 0.03), [-0.12, 0.26, -0.8], [0.25, 0, 0]);
  P.add('brake', new THREE.CircleGeometry(0.025, 10), [0.12, 0.22, -0.81], [0, Math.PI, 0]);
  return { wheels, driver, layout: { tubLen: 0.32, tubPerim: 0.7, noseZ: 0.5, podLen: 0.46, podPerim: 0.3 } };
};
