// BUBBLE: rounded toy-like cartoon racer. Ellipsoid shell with a scooped cockpit, bulb fenders over balloon
// tyres, big round "eye" headlamps and a round tail pipe. Six colourways ship as shop variants (catalog.ts).
import * as THREE from 'three';
import { loft, tube, rbox, type Station } from '../meshKit';
import { fender, type BodyBuilder, type WheelDef } from './kit';

export const buildBubble: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.58, z: 0.66, r: 0.24, w: 0.22 },
    { x: 0.62, z: -0.6, r: 0.28, w: 0.28 },
  ];
  // bulbous shell: a single round hull, dipped at the cockpit
  P.add('livery', loft([
    { z: -0.94, w: 0.1, cy: 0.38, ht: 0.08, hb: 0.08, p: 2 },
    { z: -0.8, w: 0.3, cy: 0.4, ht: 0.2, hb: 0.2, p: 2.2 },
    { z: -0.48, w: 0.4, cy: 0.42, ht: 0.24, hb: 0.24, p: 2.3 },
    { z: -0.12, w: 0.42, cy: 0.36, ht: 0.1, hb: 0.22, p: 2.4 },
    { z: 0.3, w: 0.42, cy: 0.38, ht: 0.12, hb: 0.22, p: 2.4 },
    { z: 0.7, w: 0.36, cy: 0.4, ht: 0.18, hb: 0.2, p: 2.2 },
    { z: 0.98, w: 0.24, cy: 0.38, ht: 0.13, hb: 0.14, p: 2 },
    { z: 1.08, w: 0.06, cy: 0.36, ht: 0.04, hb: 0.04, p: 2 },
  ], 20, 3, [0, 0, 1024, 512], true, true));
  // round side bulges (pods)
  const pod = (s: number): Station[] => [
    { z: -0.3, w: 0.02, cy: 0.3, ht: 0.03, hb: 0.03, p: 2, cx: s * 0.44 },
    { z: -0.2, w: 0.08, cy: 0.3, ht: 0.11, hb: 0.11, p: 2.2, cx: s * 0.45 },
    { z: 0.22, w: 0.08, cy: 0.3, ht: 0.11, hb: 0.11, p: 2.2, cx: s * 0.45 },
    { z: 0.34, w: 0.02, cy: 0.3, ht: 0.03, hb: 0.03, p: 2, cx: s * 0.44 },
  ];
  P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, true));
  // bulb fenders with a contrasting rim
  for (const wd of wheels) {
    const x = wd.x + K.TRACK_WIDEN;
    P.addSym('paint', fender(wd.r + 0.07, wd.w + 0.06, Math.PI * 0.95, 12), [x, wd.r, wd.z], [0, 0, 0], [1, 1, 1]);
    P.addSym('accent', new THREE.TorusGeometry(wd.r + 0.07, 0.022, 5, 14, Math.PI * 0.95), [x + wd.w / 2 + 0.035, wd.r, wd.z], [0, Math.PI / 2, Math.PI / 2 - Math.PI * 0.475]);
    P.addSym('paint', rbox(x - 0.4, 0.06, 0.12, 0.03), [(x + 0.4) / 2, wd.r + 0.18, wd.z]);
  }
  // big round eye lamps on the nose
  P.begin('nose');
  for (const s of [-1, 1]) {
    P.add('chrome', new THREE.TorusGeometry(0.075, 0.018, 6, 16), [s * 0.16, 0.5, 0.88], [-0.4, 0, 0]);
    P.add('head', new THREE.CircleGeometry(0.07, 16), [s * 0.16, 0.502, 0.885], [-0.4, 0, 0]);
    P.add('black', new THREE.CircleGeometry(0.03, 12), [s * 0.16, 0.508, 0.892], [-0.4, 0, 0]);
  }
  // smile grille + round bumper
  P.add('black', new THREE.TorusGeometry(0.14, 0.02, 4, 12, Math.PI * 0.7), [0, 0.4, 1.0], [-0.5, 0, Math.PI + Math.PI * 0.15], [0.8, 0.8, 0.8]);
  P.add('accent', tube([[-0.34, 0.2, 0.96], [-0.28, 0.2, 1.1], [0, 0.2, 1.16], [0.28, 0.2, 1.1], [0.34, 0.2, 0.96]], 0.05, 12, 8));
  P.end();
  // cockpit rim + driver
  const driver = K.addDriver(P, -0.26, 0.34, 0.24, 0.7);
  P.add('accent', tube([[0, 0.5, 0.26], [0.26, 0.49, 0.08], [0.27, 0.5, -0.22], [0, 0.6, -0.36], [-0.27, 0.5, -0.22], [-0.26, 0.49, 0.08]], 0.035, 16, 6, true));
  // headrest bump + little antenna ball
  P.add('paint', new THREE.SphereGeometry(0.14, 12, 8), [0, 0.62, -0.5], [0, 0, 0], [1.2, 0.9, 1]);
  P.add('metal', tube([[0.3, 0.6, -0.62], [0.32, 0.9, -0.66], [0.33, 1.1, -0.7]], 0.007, 6, 4));
  P.add('pop', new THREE.SphereGeometry(0.04, 10, 6), [0.33, 1.12, -0.7]);
  // round tail lamps + fat round pipe
  for (const s of [-1, 1]) P.add('brake', new THREE.CircleGeometry(0.05, 14), [s * 0.2, 0.48, -0.9], [0, Math.PI + s * 0.4, 0]);
  P.begin('exhaust');
  exhausts.push(K.addExhaust(P, [[0, 0.3, -0.8], [0, 0.3, -0.9], [0, 0.31, -1.0], [0, 0.32, -1.04]], 0.055, 0.08));
  P.end();
  return { wheels, driver, layout: { tubLen: 2.02, tubPerim: 1.8, noseZ: 0.84, podLen: 0.64, podPerim: 0.5 } };
};
