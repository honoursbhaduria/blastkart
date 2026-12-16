// CHUNK: chunky arcade kart. A boxy rounded tub, block fenders over fat tyres, square bumpers front and back.
import * as THREE from 'three';
import { loft, rbox, topPlate, tube, type Station } from '../meshKit';
import { fender, type BodyBuilder, type WheelDef } from './kit';

export const buildChunk: BodyBuilder = (P, exhausts, K) => {
  const wheels: WheelDef[] = [
    { x: 0.56, z: 0.66, r: 0.22, w: 0.24 },
    { x: 0.6, z: -0.6, r: 0.26, w: 0.3 },
  ];
  // boxy tub with a cockpit dip
  P.add('livery', loft([
    { z: -0.92, w: 0.32, cy: 0.36, ht: 0.12, hb: 0.16, p: 5 },
    { z: -0.62, w: 0.38, cy: 0.38, ht: 0.18, hb: 0.2, p: 5.5 },
    { z: -0.3, w: 0.38, cy: 0.34, ht: 0.1, hb: 0.18, p: 5.5 },
    { z: 0.1, w: 0.38, cy: 0.33, ht: 0.08, hb: 0.17, p: 5.5 },
    { z: 0.5, w: 0.36, cy: 0.36, ht: 0.14, hb: 0.18, p: 5 },
    { z: 0.88, w: 0.32, cy: 0.34, ht: 0.12, hb: 0.15, p: 4.5 },
    { z: 1.0, w: 0.28, cy: 0.32, ht: 0.07, hb: 0.11, p: 4 },
  ], 16, 3, [0, 0, 1024, 512], true, true));
  // slab side pods (livery pods)
  const pod = (s: number): Station[] => [
    { z: -0.28, w: 0.05, cy: 0.26, ht: 0.06, hb: 0.08, p: 5, cx: s * 0.46 },
    { z: -0.18, w: 0.1, cy: 0.27, ht: 0.1, hb: 0.11, p: 5.5, cx: s * 0.47 },
    { z: 0.26, w: 0.1, cy: 0.27, ht: 0.1, hb: 0.11, p: 5.5, cx: s * 0.47 },
    { z: 0.36, w: 0.05, cy: 0.26, ht: 0.06, hb: 0.08, p: 5, cx: s * 0.46 },
  ];
  P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, true));
  // block fenders over every wheel
  for (const wd of wheels) {
    const x = wd.x + K.TRACK_WIDEN;
    P.addSym('paint', fender(wd.r + 0.06, wd.w + 0.08, Math.PI * 0.85, 8), [x, wd.r, wd.z]);
    P.addSym('accent', fender(wd.r + 0.075, 0.03, Math.PI * 0.85, 8), [x + wd.w / 2 + 0.04, wd.r, wd.z]);
    // fender stay to the tub
    P.addSym('black', rbox(x - 0.36, 0.05, 0.08, 0.02), [(x + 0.36) / 2, wd.r * 1.5, wd.z]);
  }
  P.add('carbon', topPlate([[-0.36, -0.9], [0.36, -0.9], [0.36, 0.9], [-0.36, 0.9]], 0.03), [0, 0.16, 0]);
  // square bumpers
  P.begin('nose');
  P.add('black', rbox(1.0, 0.14, 0.14, 0.05), [0, 0.24, 1.08]);
  for (const s of [-1, 1]) {
    P.add('head', new THREE.CircleGeometry(0.045, 12), [s * 0.2, 0.452, 0.92], [-0.9, 0, 0]);
    P.add('chrome', new THREE.TorusGeometry(0.05, 0.01, 4, 12), [s * 0.2, 0.45, 0.918], [-0.9, 0, 0]);
  }
  P.end();
  P.add('black', rbox(1.04, 0.16, 0.14, 0.05), [0, 0.3, -1.0]);
  for (const s of [-1, 1]) P.add('brake', rbox(0.14, 0.05, 0.02, 0.01), [s * 0.3, 0.33, -1.075]);
  // driver, chunky roll hoop
  const driver = K.addDriver(P, -0.26, 0.3, 0.24, 0.66);
  P.add('accent', tube([[-0.28, 0.48, -0.44], [-0.26, 0.98, -0.48], [0, 1.04, -0.5], [0.26, 0.98, -0.48], [0.28, 0.48, -0.44]], 0.035, 12, 6));
  // engine box + twin round pipes
  P.add('black', rbox(0.38, 0.2, 0.26, 0.05), [0, 0.6, -0.72]);
  P.add('alu', rbox(0.3, 0.04, 0.2, 0.02), [0, 0.72, -0.72]);
  P.begin('exhaust');
  for (const s of [-1, 1]) exhausts.push(K.addExhaust(P, [[s * 0.12, 0.54, -0.78], [s * 0.14, 0.5, -0.92], [s * 0.15, 0.48, -1.04], [s * 0.15, 0.48, -1.08]], 0.04, 0.08));
  P.end();
  return { wheels, driver, layout: { tubLen: 1.92, tubPerim: 1.5, noseZ: 0.84, podLen: 0.64, podPerim: 0.62 } };
};
