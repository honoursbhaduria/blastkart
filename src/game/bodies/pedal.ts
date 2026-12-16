// PEDAL PUSHER: featherweight pedal kart. Thin tube frame, bicycle crank + chainring at the front driving a chain
// to the rear axle, small wire wheels, a moulded bucket seat and a little number board. A compressed-air
// "boost can" behind the seat doubles as the exhaust marker so boost FX still have somewhere to come from.
import * as THREE from 'three';
import { loft, tube, rbox, type Station } from '../meshKit';
import type { BodyBuilder, WheelDef } from './kit';

export const buildPedal: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.46, z: 0.62, r: 0.14, w: 0.09 },
    { x: 0.5, z: -0.52, r: 0.16, w: 0.11 },
  ];
  // perimeter frame (one bent tube) + spine
  P.add('chrome', tube([
    [0, 0.14, 0.92], [0.18, 0.14, 0.82], [0.26, 0.13, 0.3], [0.32, 0.13, -0.3], [0.3, 0.15, -0.66], [0, 0.16, -0.74],
    [-0.3, 0.15, -0.66], [-0.32, 0.13, -0.3], [-0.26, 0.13, 0.3], [-0.18, 0.14, 0.82],
  ], 0.016, 40, 6, true));
  P.add('chrome', K.strut([0, 0.12, 0.86], [0, 0.12, -0.7], 0.016, 6));
  for (const z of [0.62, -0.52]) {
    const w = z > 0 ? wheels[0] : wheels[1];
    P.add('metal', K.strut([-(w.x - 0.05), w.r, z], [w.x - 0.05, w.r, z], 0.012, 6));
    for (const s of [-1, 1]) P.add('metal', K.strut([s * 0.2, 0.14, z], [s * (w.x - 0.06), w.r, z], 0.01, 5));
  }
  // crank at the front: chainring, arms, pedals
  const cz = 0.56;
  const cy = 0.24;
  P.add('metal', K.strut([0, 0.13, 0.66], [0, cy, cz], 0.014, 6));
  // chainring sits outboard on the right (visible past the driver's legs), toothed ring + 5 spider arms
  const rx = 0.24;
  P.add('chrome', new THREE.TorusGeometry(0.12, 0.012, 4, 24), [rx, cy, cz], [0, Math.PI / 2, 0]);
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    P.add('black', new THREE.BoxGeometry(0.012, 0.02, 0.02), [rx, cy + Math.sin(a) * 0.135, cz + Math.cos(a) * 0.135], [a, 0, 0]);
  }
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    P.add('chrome', K.strut([rx, cy, cz], [rx, cy + Math.sin(a) * 0.115, cz + Math.cos(a) * 0.115], 0.01, 4));
  }
  P.add('pop', new THREE.CylinderGeometry(0.03, 0.03, 0.03, 12), [rx + 0.01, cy, cz], [0, 0, Math.PI / 2]);
  // bottom bracket axle through to cranks + pedals on both sides
  P.add('alu', K.strut([-rx - 0.02, cy, cz], [rx + 0.02, cy, cz], 0.014, 6));
  for (const s of [-1, 1]) {
    const py = cy + s * 0.11;
    const pz = cz + s * 0.06;
    P.add('pop', K.strut([s * (rx + 0.03), cy, cz], [s * (rx + 0.03), py, pz], 0.014, 5));
    P.add('black', rbox(0.1, 0.022, 0.07, 0.006), [s * (rx + 0.09), py, pz]);
    P.add('accent', rbox(0.104, 0.008, 0.074, 0.003), [s * (rx + 0.09), py + 0.014, pz]);
  }
  // chain runs back along the right side to the rear sprocket
  P.add('black', tube([[rx, cy + 0.13, cz], [rx, 0.26, 0.0], [rx, 0.22, -0.52]], 0.008, 10, 4));
  P.add('black', tube([[rx, cy - 0.13, cz], [rx, 0.12, 0.0], [rx, 0.1, -0.52]], 0.008, 10, 4));
  P.add('chrome', new THREE.CylinderGeometry(0.06, 0.06, 0.01, 16), [rx, 0.16, -0.52], [0, 0, Math.PI / 2]);
  // number board on a stalk (tub rect) + mini front fairing
  P.begin('nose');
  P.add('livery', loft([
    { z: 0.8, w: 0.18, cy: 0.17, ht: 0.03, hb: 0.03, p: 3 },
    { z: 0.88, w: 0.24, cy: 0.18, ht: 0.05, hb: 0.04, p: 3.2 },
    { z: 0.98, w: 0.22, cy: 0.17, ht: 0.04, hb: 0.03, p: 3 },
    { z: 1.02, w: 0.16, cy: 0.16, ht: 0.02, hb: 0.02, p: 3 },
  ], 14, 2, [0, 0, 1024, 512], true, true));
  P.end();
  // seat shell (pods rect carries the colour on each side of the seat)
  const shell = (s: number): Station[] => [
    { z: -0.48, w: 0.02, cy: 0.3, ht: 0.12, hb: 0.12, p: 3, cx: s * 0.2 },
    { z: -0.4, w: 0.03, cy: 0.3, ht: 0.16, hb: 0.14, p: 3, cx: s * 0.21 },
    { z: -0.08, w: 0.03, cy: 0.24, ht: 0.08, hb: 0.08, p: 3, cx: s * 0.2 },
    { z: 0.0, w: 0.02, cy: 0.22, ht: 0.04, hb: 0.04, p: 3, cx: s * 0.19 },
  ];
  P.add('livery', loft(shell(1), 8, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(shell(-1), 8, 3, [0, 768, 1024, 1024], true, true));
  const driver = K.addDriver(P, -0.32, 0.18, 0.24, 0.54);
  // seat stays + safety flag
  for (const s of [-1, 1]) P.add('chrome', K.strut([s * 0.18, 0.15, -0.62], [s * 0.14, 0.56, -0.52], 0.012, 5));
  P.add('metal', K.strut([-0.28, 0.15, -0.66], [-0.3, 1.2, -0.72], 0.005, 4));
  P.add('pop', rbox(0.006, 0.14, 0.2, 0.003), [-0.3, 1.12, -0.82]);
  // boost can + reflectors
  P.add('accent', new THREE.CylinderGeometry(0.045, 0.045, 0.2, 12), [0, 0.3, -0.66], [Math.PI / 2, 0, 0]);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [[0, 0.3, -0.72], [0, 0.3, -0.76], [0, 0.3, -0.8], [0, 0.3, -0.82]], 0.024, 0.05));
  P.end();
  for (const s of [-1, 1]) P.add('brake', new THREE.CircleGeometry(0.025, 10), [s * 0.22, 0.17, -0.715], [0, Math.PI, 0]);
  return { wheels, driver, layout: { tubLen: 0.22, tubPerim: 0.6, noseZ: 0.5, podLen: 0.48, podPerim: 0.3 } };
};
