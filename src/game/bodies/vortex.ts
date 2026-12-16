// DOWNFORCE (internal id "vortex"): modern winged kart. Narrow tapering tub with a long nose, twin-element front wing, sculpted side pods
// with intakes, rear wing on pylons, double-wishbone corners and mirrors.
import * as THREE from 'three';
import { loft, airfoil, sidePlate, rbox, topPlate, type Station } from '../meshKit';
import type { BodyBuilder, WheelDef } from './kit';

export const buildVortex: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.56, z: 0.76, r: 0.17, w: 0.16 },
    { x: 0.58, z: -0.62, r: 0.2, w: 0.24 },
  ];
  K.addSuspension(P, wheels, 0.14, 0.26);
  K.addMirrors(P, 0.3, 0.52, 0.26, [0.2, 0.42]);
  P.add('livery', loft([
    { z: -0.98, w: 0.14, cy: 0.34, ht: 0.06, hb: 0.08, p: 2.8 },
    { z: -0.7, w: 0.24, cy: 0.38, ht: 0.16, hb: 0.16, p: 3 },
    { z: -0.36, w: 0.26, cy: 0.34, ht: 0.12, hb: 0.17, p: 3 },
    { z: 0.0, w: 0.25, cy: 0.3, ht: 0.06, hb: 0.15, p: 3 },
    { z: 0.45, w: 0.2, cy: 0.3, ht: 0.1, hb: 0.14, p: 2.8 },
    { z: 0.95, w: 0.11, cy: 0.24, ht: 0.06, hb: 0.08, p: 2.4 },
    { z: 1.24, w: 0.05, cy: 0.18, ht: 0.03, hb: 0.04, p: 2.2 },
  ], 18, 3, [0, 0, 1024, 512], true, true));
  const pod = (s: number): Station[] => [
    { z: -0.38, w: 0.03, cy: 0.24, ht: 0.04, hb: 0.05, p: 2.6, cx: s * 0.4 },
    { z: -0.26, w: 0.1, cy: 0.26, ht: 0.1, hb: 0.1, p: 3, cx: s * 0.41 },
    { z: 0.14, w: 0.11, cy: 0.27, ht: 0.11, hb: 0.1, p: 3.2, cx: s * 0.4 },
    { z: 0.3, w: 0.09, cy: 0.26, ht: 0.09, hb: 0.09, p: 3, cx: s * 0.39 },
  ];
  P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, false));
  P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, false));
  for (const s of [-1, 1]) P.add('intake', new THREE.CircleGeometry(1, 14), [s * 0.4, 0.27, 0.301], [0, 0, 0], [0.08, 0.08, 1]);
  P.add('carbon', topPlate([[-0.36, -0.86], [0.36, -0.86], [0.4, 0.4], [0.2, 0.96], [-0.2, 0.96], [-0.4, 0.4]], 0.025), [0, 0.11, 0]);
  // twin-element front wing with end plates
  P.begin('nose');
  P.add('carbon', airfoil(0.2, 0.026, 1.12), [0, 0.12, 1.22], [-0.04, 0, 0]);
  P.add('paint', airfoil(0.12, 0.018, 1.04), [0, 0.17, 1.1], [0.25, 0, 0]);
  P.addSym('paint', sidePlate([[1.26, 0.08], [1.26, 0.22], [1.04, 0.24], [0.98, 0.08]], 0.012, 0.004), [0.565, 0, 0]);
  P.add('head', rbox(0.18, 0.012, 0.01, 0.004), [0, 0.215, 1.12], [0.2, 0, 0]);
  P.end();
  const driver = K.addDriver(P, -0.24, 0.24, 0.24, 0.6);
  // airbox + hoop
  P.add('paint', loft([
    { z: -0.88, w: 0.08, cy: 0.4, ht: 0.05, hb: 0.06 },
    { z: -0.62, w: 0.14, cy: 0.5, ht: 0.12, hb: 0.1, p: 2.8 },
    { z: -0.44, w: 0.15, cy: 0.58, ht: 0.16, hb: 0.14, p: 3 },
    { z: -0.38, w: 0.12, cy: 0.6, ht: 0.12, hb: 0.12, p: 3 },
  ], 12, 3, [0, 0, 1, 1], true, false));
  P.add('intake', new THREE.CircleGeometry(1, 14), [0, 0.64, -0.375], [0, 0, 0], [0.08, 0.08, 1]);
  K.addRollHoop(P, -0.5, 0.92, 0.26, 0.56);
  P.begin('wing');
  K.addRearWing(P, 0.8, -0.82, 1.1, 0.24, 0.32, 0.14);
  for (const s of [-1, 1]) P.add('metal', K.strut([s * 0.16, 0.42, -0.84], [s * 0.18, 0.82, -0.86], 0.016));
  P.end();
  const hdr = K.addEngine(P, 0.0, 0.3, -0.76);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [hdr, [0.1, 0.44, -0.86], [0.12, 0.4, -0.98], [0.12, 0.39, -1.04]], 0.032, 0.08));
  P.end();
  for (const x of [-0.26, -0.1, 0.1, 0.26]) P.add('carbon', sidePlate([[-0.76, 0.11], [-1.0, 0.11], [-1.0, 0.26], [-0.86, 0.22]], 0.012), [x, 0, 0]);
  P.add('brake', rbox(0.5, 0.02, 0.02, 0.008), [0, 0.3, -0.995]);
  return { wheels, driver, layout: { tubLen: 2.22, tubPerim: 1.3, noseZ: 0.86, podLen: 0.68, podPerim: 0.62 } };
};
