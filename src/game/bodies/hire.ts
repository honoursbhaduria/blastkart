// TRACK HIRE: indoor rental kart. Full moulded bodywork, a tall padded seat back with roll bar,
// covered engine and a thick rubber bumper that wraps all four wheels.
import * as THREE from 'three';
import { loft, tube, rbox, topPlate, type Station } from '../meshKit';
import type { BodyBuilder, WheelDef } from './kit';

export const buildHire: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.54, z: 0.62, r: 0.16, w: 0.15 },
    { x: 0.56, z: -0.56, r: 0.18, w: 0.22 },
  ];
  // moulded front body (tub rect): nose + footwell cover
  P.add('livery', loft([
    { z: -0.1, w: 0.26, cy: 0.2, ht: 0.04, hb: 0.08, p: 4 },
    { z: 0.2, w: 0.3, cy: 0.22, ht: 0.08, hb: 0.1, p: 4 },
    { z: 0.55, w: 0.34, cy: 0.26, ht: 0.14, hb: 0.12, p: 4.2 },
    { z: 0.86, w: 0.36, cy: 0.24, ht: 0.12, hb: 0.1, p: 4.2 },
    { z: 1.04, w: 0.3, cy: 0.2, ht: 0.06, hb: 0.08, p: 3.8 },
  ], 16, 3, [0, 0, 1024, 512], true, true));
  // full side panels between the wheels (pods)
  const pod = (s: number): Station[] => [
    { z: -0.36, w: 0.04, cy: 0.2, ht: 0.06, hb: 0.08, p: 4, cx: s * 0.46 },
    { z: -0.28, w: 0.12, cy: 0.21, ht: 0.12, hb: 0.1, p: 4.5, cx: s * 0.46 },
    { z: 0.3, w: 0.12, cy: 0.21, ht: 0.1, hb: 0.1, p: 4.5, cx: s * 0.45 },
    { z: 0.42, w: 0.04, cy: 0.2, ht: 0.05, hb: 0.07, p: 4, cx: s * 0.44 },
  ];
  P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, true));
  P.add('carbon', topPlate([[-0.34, -0.9], [0.34, -0.9], [0.34, 0.9], [-0.34, 0.9]], 0.02), [0, 0.1, 0]);
  // wraparound rubber bumper on steel posts: a closed ring outside all four wheels
  const bx = 0.86;
  P.begin('nose');
  P.add('rubber', tube([
    [bx, 0.2, 0.2], [bx - 0.02, 0.2, 0.9], [0.6, 0.2, 1.16], [0, 0.2, 1.22], [-0.6, 0.2, 1.16], [-bx + 0.02, 0.2, 0.9], [-bx, 0.2, 0.2],
  ], 0.065, 22, 8));
  P.end();
  P.add('rubber', tube([
    [-bx, 0.2, 0.2], [-bx, 0.2, -0.2], [-bx + 0.02, 0.2, -0.86], [-0.6, 0.2, -1.08], [0, 0.2, -1.12], [0.6, 0.2, -1.08], [bx - 0.02, 0.2, -0.86], [bx, 0.2, -0.2], [bx, 0.2, 0.2],
  ], 0.065, 26, 8));
  P.addSym('accent', rbox(0.04, 0.05, 1.0, 0.015), [bx + 0.05, 0.2, 0]);
  for (const z of [-0.2, 0.2]) P.addSym('metal', K.strut([0.4, 0.14, z], [bx - 0.05, 0.2, z], 0.018));
  P.add('metal', K.strut([0, 0.14, 0.95], [0, 0.2, 1.16], 0.02));
  P.add('metal', K.strut([0, 0.14, -0.8], [0, 0.2, -1.06], 0.02));
  // driver, tall padded seat back + roll bar
  const driver = K.addDriver(P, -0.3, 0.18, 0.24, 0.52);
  P.add('paint', rbox(0.46, 0.5, 0.06, 0.05), [0, 0.5, -0.5], [-0.22, 0, 0]);
  P.add('black', rbox(0.38, 0.4, 0.05, 0.04), [0, 0.52, -0.46], [-0.22, 0, 0]);
  P.add('accent', tube([[-0.26, 0.26, -0.58], [-0.25, 0.86, -0.62], [0, 0.92, -0.64], [0.25, 0.86, -0.62], [0.26, 0.26, -0.58]], 0.022, 12, 6));
  // safety flag pole
  P.add('metal', K.strut([0.22, 0.86, -0.66], [0.24, 1.36, -0.7], 0.006, 4));
  P.add('pop', rbox(0.18, 0.12, 0.006, 0.003), [0.33, 1.28, -0.7]);
  // covered engine with a grille, single pipe out the back
  P.add('paint', rbox(0.5, 0.22, 0.28, 0.06), [0, 0.32, -0.8]);
  P.add('black', rbox(0.36, 0.03, 0.18, 0.01), [0, 0.43, -0.8]);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [[0.16, 0.3, -0.84], [0.2, 0.3, -0.94], [0.22, 0.32, -1.0], [0.22, 0.33, -1.03]], 0.026, 0.06));
  P.end();
  P.add('brake', rbox(0.24, 0.03, 0.02, 0.01), [-0.1, 0.38, -0.945]);
  // front number board on the nose
  P.add('head', new THREE.CircleGeometry(0.03, 10), [0.2, 0.3, 0.97], [-0.4, 0, 0]);
  P.add('head', new THREE.CircleGeometry(0.03, 10), [-0.2, 0.3, 0.97], [-0.4, 0, 0]);
  return { wheels, driver, layout: { tubLen: 1.14, tubPerim: 1.3, noseZ: 0.7, podLen: 0.78, podPerim: 0.56 } };
};
