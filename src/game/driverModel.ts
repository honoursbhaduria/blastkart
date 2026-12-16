// Seated racing driver rig: race-suit torso, IK arms on a steering wheel, helmet head.
// Geometry is built once and shared; materials come from the kart's look.
import * as THREE from 'three';
import { loft, limb, rbox, tube, Parts, type Station } from './meshKit';
import { SWATCH, swatchUV } from './livery';
import { buildSigShell, SIG_SHELLS } from './helmets';

export interface DriverState {
  /** -1..1, + = right turn (same sign as Controls.steer) */
  steer: number;
  /** m/s, optional (adds a little head bob) */
  speed?: number;
  drifting?: boolean;
  /** 0..1: both arms thrown overhead (victory pose); the fists pump a little while raised. */
  raise?: number;
  /** 0..1: driver rises out of the seat (victory pose). */
  stand?: number;
}

export interface DriverRig {
  group: THREE.Group;
  /** Call every frame. */
  update(dt: number, state: DriverState): void;
  /** Recoil when hit (torso snaps back, head jolts). */
  flinch(strength?: number): void;
  /** Fist pump, e.g. on a kill. */
  celebrate(): void;
  /** 0 full, 1 hide steering wheel, fists and helmet trim, 2 also hide arms. */
  setDetail(level: number): void;
}

function fillUV(g: THREE.BufferGeometry, uv: [number, number]) {
  const a = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < a.count; i++) a.setXY(i, uv[0], uv[1]);
  return g;
}
/** Capsule uv (x around, y along) -> sleeve region of the suit atlas (x along t0..t1, y around). */
function sleeveUV(g: THREE.BufferGeometry, t0: number, t1: number) {
  const a = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < a.count; i++) {
    const u = a.getX(i);
    const v = a.getY(i);
    a.setXY(i, t0 + v * (t1 - t0), 1 - (256 + u * 128) / 512);
  }
  return g;
}

const UPPER = 0.27;
const FORE = 0.24;
/** Steering-wheel centre relative to the hip, and its tilt (rotation.x; top leans forward). */
export const WHEEL_OFFSET = new THREE.Vector3(0, 0.215, 0.32);
export const WHEEL_TILT = 0.42;
const RECLINE = -0.3; // ~17-20 degrees back against the seat
const RIM_R = 0.13;

let _geo: ReturnType<typeof buildGeo> | null = null;

/** Lathe along +Y (radius profile [y, r]) with sleeve UVs; closed ends. */
function limbLathe(profile: [number, number][], t0: number, t1: number, radial = 8) {
  const pts = profile.map(([y, r]) => new THREE.Vector2(Math.max(0.0005, r), y));
  const g = new THREE.LatheGeometry(pts, radial);
  return sleeveUV(g, t0, t1);
}

/** Racing glove wrapped round a rim that runs along local Y; x+ = away from the wheel centre, z- = toward the driver. */
function buildFist() {
  const F = new Parts();
  const glove = swatchUV(SWATCH.glove);
  const ridge = swatchUV(SWATCH.dark);
  // back of the hand, sitting outboard/behind the rim
  F.add('suit', fillUV(rbox(0.032, 0.085, 0.06, 0.012), glove), [0.03, -0.004, -0.028], [0, 0.35, 0]);
  // four fingers curled round the rim (arc from outer-back, over the front, to the inner side)
  for (const y of [-0.03, -0.01, 0.01, 0.03]) {
    const f = new THREE.TorusGeometry(0.025, 0.0095, 3, 6, Math.PI * 1.35);
    f.rotateX(Math.PI / 2);
    f.rotateY(Math.PI / 3);
    F.add('suit', fillUV(f, glove), [0, y, 0]);
  }
  // knuckle protector: four raised pads on a backing ridge, plus a wrist strap with a pull tab
  F.add('suit', fillUV(limb([0.04, -0.034, -0.006], [0.04, 0.034, -0.006], 0.008, 4), ridge));
  for (const y of [-0.027, -0.009, 0.009, 0.027]) F.add('suit', fillUV(rbox(0.012, 0.015, 0.016, 0.004), ridge), [0.049, y, -0.008], [0, 0.35, 0]);
  F.add('suit', fillUV(rbox(0.036, 0.1, 0.022, 0.008), swatchUV(SWATCH.pop)), [0.04, -0.002, -0.06], [0, 0.35, 0]);
  // thumb hooked over the top of the rim
  F.add('suit', fillUV(limb([0.022, 0.042, -0.032], [-0.012, 0.036, 0.004], 0.0115, 4), glove));
  return F;
}

/** Open 4-sided strut between two points (cheap spoke). */
function tube3(a: [number, number, number], b: [number, number, number], r: number) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(r, r, d.length(), 4, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  const m = A.add(B).multiplyScalar(0.5);
  g.translate(m.x, m.y, m.z);
  return g;
}

// ---------------------------------------------------------------- helmet shells
// Every shell is a deformed sphere, so it keeps the shared helmet UV layout (u: 0 left, .25 front, .5 right, .75 back;
// v: 1 crown -> 0 base) and every HELMET_DESIGNS pattern maps cleanly onto it.

const HR = 0.155;
const HS = new THREE.Vector3(1, 1.04, 1.12);
const PI = Math.PI;

/** Radial multiplier of the shell surface in unit direction d. */
function shellR(kind: string, d: THREE.Vector3) {
  let m = 1;
  // rear lower flare over the neck roll
  if (d.z < 0 && d.y < -0.15) m += 0.05 * -d.z * Math.min(1, (-d.y - 0.15) * 2.5);
  // chin bar pushes forward and down (not on chinless / open shells)
  if (kind !== 'wrap' && kind !== 'openface' && d.z > 0.3 && d.y < -0.25) m += 0.045 * Math.min(1, (d.z - 0.3) * 2) * Math.min(1, (-d.y - 0.25) * 3);
  if (kind === 'aero' && d.z < 0) m += 0.34 * d.z * d.z * Math.max(0, 1 - Math.abs(d.y + 0.05) * 1.7);
  if (kind === 'wrap') m += 0.04 * Math.max(0, d.y) - 0.02 * Math.max(0, -d.y);
  return m;
}
const _d = new THREE.Vector3();
function deformShell(g: THREE.BufferGeometry, kind: string, radius: number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    _d.fromBufferAttribute(p, i).normalize();
    const r = radius * shellR(kind, _d);
    p.setXYZ(i, _d.x * r * HS.x, _d.y * r * HS.y, _d.z * r * HS.z);
  }
  g.computeVertexNormals();
  return g;
}
const dirOf = (phi: number, theta: number) => new THREE.Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
/** Places g on the shell at (phi, theta): +Y along the surface normal, lifted by `off`. */
function onShell(g: THREE.BufferGeometry, kind: string, phi: number, theta: number, off = 0, tilt = 0) {
  const d = dirOf(phi, theta);
  const r = HR * shellR(kind, d);
  const p = new THREE.Vector3(d.x * r * HS.x, d.y * r * HS.y, d.z * r * HS.z);
  const n = new THREE.Vector3(d.x / HS.x, d.y / HS.y, d.z / HS.z).normalize();
  if (tilt) g.rotateX(tilt);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n));
  g.translate(p.x + n.x * off, p.y + n.y * off, p.z + n.z * off);
  return g;
}
function segment(kind: string, r: number, w: number, h: number, phiS: number, phiL: number, thS: number, thL: number) {
  return deformShell(new THREE.SphereGeometry(r, w, h, phiS, phiL, thS, thL), kind, r);
}
/** Drops triangles whose centre falls inside the face opening (open-face shell). */
function cutFace(g: THREE.BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g;
  const p = n.attributes.position as THREE.BufferAttribute;
  const keep: number[] = [];
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let t = 0; t < p.count; t += 3) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(p, t + k));
    c.divide(HS).normalize();
    if (!(c.z > 0.42 && c.y < 0.3 && c.y > -0.62)) keep.push(t);
  }
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = n.attributes[name] as THREE.BufferAttribute;
    const arr = new Float32Array(keep.length * 3 * a.itemSize);
    keep.forEach((t, i) => {
      for (let k = 0; k < 3 * a.itemSize; k++) arr[i * 3 * a.itemSize + k] = (a.array as Float32Array)[t * a.itemSize + k];
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  return out;
}

export const SHELL_IDS = ['classic', 'vented', 'peak', 'aero', 'openface', 'wrap'];
interface ShellGeo {
  shell: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  face: THREE.BufferGeometry | null;
}
const _shells = new Map<string, ShellGeo>();
function buildShell(kind: string): ShellGeo {
  const hit = _shells.get(kind);
  if (hit) return hit;
  const H = new Parts(); // 'helmet' = painted shell, 'black' = trim, 'visor' = lens, 'suit' = face
  let shell = deformShell(new THREE.SphereGeometry(HR, 14, 10), kind, HR);
  if (kind === 'openface') shell = cutFace(shell);
  H.add('helmet', shell);
  const paintUV = (g: THREE.BufferGeometry, u = 0.75, v = 0.75) => fillUV(g, [u, v]);
  const T = (g: THREE.BufferGeometry, phi: number, theta: number, off = 0, tilt = 0) => H.add('black', onShell(g, kind, phi, theta, off, tilt));
  const Pn = (g: THREE.BufferGeometry, phi: number, theta: number, off = 0, tilt = 0, u = 0.75, v = 0.75) =>
    H.add('helmet', paintUV(onShell(g, kind, phi, theta, off, tilt), u, v));

  // neck roll + head-restraint studs (all shells)
  H.add('black', new THREE.TorusGeometry(0.078, 0.02, 4, 14), [0, -0.146, -0.008], [PI / 2, 0, 0], [1, 1.16, 1]);
  for (const phi of [0, PI]) T(new THREE.CylinderGeometry(0.013, 0.015, 0.014, 6), phi, 0.72 * PI, 0.004);

  if (kind === 'openface') {
    // dark balaclava face set into the opening, twin-lens goggles on a strap
    const face = segment(kind, HR - 0.012, 10, 6, 0.27 * PI, 0.46 * PI, 0.34 * PI, 0.4 * PI);
    H.add('suit', fillUV(face, swatchUV(SWATCH.dark)));
    for (const s of [-1, 1]) {
      const phi = PI / 2 - s * 0.16;
      H.add('visor', onShell(new THREE.CylinderGeometry(0.03, 0.033, 0.02, 12), kind, phi, 0.46 * PI, 0.004));
      T(new THREE.TorusGeometry(0.034, 0.008, 4, 12), phi, 0.46 * PI, 0.012, PI / 2);
    }
    T(new THREE.BoxGeometry(0.03, 0.012, 0.012), PI / 2, 0.46 * PI, 0.022);
    // strap runs round the back only, from goggle to goggle
    const strap: [number, number, number][] = [];
    for (let k = 0; k <= 14; k++) {
      const ang = PI / 2 + 0.42 + (k / 14) * (2 * PI - 0.84);
      const yy = 0.02 + 0.012 * Math.cos(ang - PI / 2);
      strap.push([Math.cos(ang) * (HR + 0.006), yy, Math.sin(ang) * (HR * HS.z + 0.006)]);
    }
    H.add('black', tube(strap, 0.007, 20, 3));
  } else {
    const wrap = kind === 'wrap';
    const phiS = wrap ? 0.04 * PI : 0.18 * PI;
    const phiL = wrap ? 0.92 * PI : 0.64 * PI;
    const thS = wrap ? 0.33 * PI : 0.37 * PI;
    const thL = wrap ? 0.25 * PI : 0.2 * PI;
    H.add('visor', segment(kind, HR + 0.004, wrap ? 20 : 14, 4, phiS, phiL, thS, thL));
    // raised gasket bevel round the visor edge
    H.add('black', segment(kind, HR + 0.006, wrap ? 20 : 14, 1, phiS - 0.02, phiL + 0.04, thS - 0.014, 0.022));
    H.add('black', segment(kind, HR + 0.006, wrap ? 20 : 14, 1, phiS - 0.02, phiL + 0.04, thS + thL - 0.008, 0.022));
    const thM = thS + thL * 0.5;
    if (!wrap) {
      // pivot screw bosses + tear-off tabs at both ends, lift tab low left
      for (const phi of [phiS - 0.06, phiS + phiL + 0.06]) {
        T(new THREE.CylinderGeometry(0.017, 0.02, 0.012, 8), phi, thM, 0.004);
        T(new THREE.BoxGeometry(0.014, 0.012, 0.03), phi + (phi < PI / 2 ? 0.1 : -0.1), thM - 0.03, 0.007);
      }
      T(new THREE.BoxGeometry(0.034, 0.01, 0.014), 0.3 * PI, thS + thL + 0.03, 0.006);
      // chin vent slots
      for (let k = 0; k < 3; k++) T(new THREE.BoxGeometry(0.05 - k * 0.008, 0.008, 0.008), PI / 2, 0.66 * PI + k * 0.045, 0.002);
    } else {
      T(new THREE.BoxGeometry(0.07, 0.008, 0.008), PI / 2, 0.7 * PI, 0.002);
      for (const phi of [phiS - 0.03, phiS + phiL + 0.03]) T(new THREE.CylinderGeometry(0.014, 0.016, 0.01, 8), phi, thM, 0.003);
      // dorsal ridge over the crown
      const ridge = new THREE.TorusGeometry(HR * 1.05, 0.009, 3, 12, 2.0);
      ridge.rotateZ(PI / 2 - 1.0);
      ridge.rotateY(PI / 2);
      ridge.scale(1, 1.04, 1.12);
      H.add('helmet', paintUV(ridge, 0.75, 0.9), [0, 0, -0.01]);
    }
  }

  if (kind === 'aero') {
    // rear spoiler lip + side strakes
    Pn(rbox(0.19, 0.07, 0.014, 0.006), 1.5 * PI, 0.4 * PI, 0.03, 0.35);
    for (const s of [-1, 1]) Pn(new THREE.BoxGeometry(0.008, 0.04, 0.09), 1.5 * PI + s * 0.34, 0.5 * PI, 0.016);
    for (const s of [-1, 1]) T(new THREE.BoxGeometry(0.008, 0.02, 0.012), 1.5 * PI + s * 0.2, 0.36 * PI, 0.02);
  } else if (kind === 'vented') {
    for (const k of [-1, 0, 1]) {
      Pn(rbox(0.032, 0.02, 0.07, 0.008), PI / 2 + k * 0.5, 0.14 * PI, 0.006, 0, 0.25, 0.9);
      T(new THREE.BoxGeometry(0.024, 0.01, 0.006), PI / 2 + k * 0.5, 0.18 * PI, 0.016);
    }
    for (const s of [-1, 1]) T(new THREE.BoxGeometry(0.05, 0.012, 0.01), 1.5 * PI + s * 0.18, 0.56 * PI, 0.003);
  } else if (kind === 'peak') {
    const sh = new THREE.Shape();
    sh.absellipse(0, 0, 0.15, 0.15, 0, PI, false);
    const peak = new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: false, curveSegments: 8 });
    peak.rotateX(PI / 2); // lies in XZ, pointing +Z
    H.add('helmet', paintUV(peak, 0.25, 0.85), [0, 0.1, 0.06], [-0.24, 0, 0]);
    for (const phi of [0.12 * PI, 0.88 * PI]) T(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 6), phi, 0.3 * PI, 0.003);
    H.add('black', rbox(0.1, 0.02, 0.03, 0.008), [0, -0.11, 0.17], [0.5, 0, 0]); // chin guard
  }

  const m = H.merged();
  const out = { shell: m.get('helmet')!, visor: m.get('visor')!, trim: m.get('black')!, face: m.get('suit') ?? null };
  _shells.set(kind, out);
  return out;
}

function buildGeo() {
  // ---- torso (built along z, then stood up: z -> y, section top -> back)
  const st: Station[] = [
    { z: -0.05, w: 0.15, cy: 0, ht: 0.1, hb: 0.1, p: 2.2 },
    { z: 0.12, w: 0.122, cy: 0.0, ht: 0.086, hb: 0.088, p: 2.2 }, // waist
    { z: 0.26, w: 0.186, cy: 0.0, ht: 0.11, hb: 0.126, p: 2.3 }, // chest
    { z: 0.35, w: 0.214, cy: 0.0, ht: 0.112, hb: 0.116, p: 2.4 }, // shoulder girdle
    { z: 0.41, w: 0.19, cy: 0.0, ht: 0.095, hb: 0.088, p: 2.4 },
    { z: 0.45, w: 0.12, cy: 0.0, ht: 0.07, hb: 0.064, p: 2.2 },
    { z: 0.475, w: 0.072, cy: 0.0, ht: 0.056, hb: 0.056, p: 2 },
    { z: 0.5, w: 0.05, cy: 0.0, ht: 0.05, hb: 0.05, p: 2 },
  ];
  const T = new Parts();
  const torso = loft(st, 14, 2, [0, 0, 1024, 512], true, true);
  torso.rotateX(-Math.PI / 2);
  T.add('suit', torso);
  // rounded deltoid masses, trapezius slope from the neck, epaulettes riding the slope
  for (const s of [-1, 1]) {
    T.add('suit', fillUV(new THREE.SphereGeometry(0.082, 8, 6), swatchUV(SWATCH.base)), [s * 0.192, 0.378, -0.004], [0, 0, 0], [1.0, 0.92, 1.05]);
    T.add('suit', fillUV(limb([s * 0.045, 0.462, -0.012], [s * 0.175, 0.404, -0.008], 0.05, 6), swatchUV(SWATCH.base)), [0, 0, 0], [0, 0, 0], [1, 1, 1.25]);
    T.add('suit', fillUV(new THREE.BoxGeometry(0.11, 0.012, 0.07), swatchUV(SWATCH.second)), [s * 0.125, 0.48, -0.01], [0, 0, -s * 0.42]);
  }
  // harness straps down the chest + buckle
  // flat webbing straps lying on the chest
  for (const s of [-1, 1]) {
    const A = new THREE.Vector3(s * 0.075, 0.41, 0.083);
    const B = new THREE.Vector3(s * 0.055, 0.12, 0.118);
    const d = B.clone().sub(A);
    const strap = new THREE.BoxGeometry(0.038, d.length(), 0.008);
    strap.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    const m = A.add(B).multiplyScalar(0.5);
    T.add('suit', fillUV(strap, swatchUV(SWATCH.dark)), [m.x, m.y, m.z]);
  }
  T.add('suit', fillUV(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 6), swatchUV(SWATCH.pop)), [0, 0.12, 0.112], [Math.PI / 2, 0, 0]);
  // suit collar, HANS device and neck
  T.add('suit', fillUV(new THREE.TorusGeometry(0.058, 0.014, 4, 12), swatchUV(SWATCH.second)), [0, 0.465, 0], [Math.PI / 2, 0, 0]);
  const hans = new THREE.TorusGeometry(0.1, 0.032, 4, 10, Math.PI * 1.25);
  T.add('suit', fillUV(hans, swatchUV(SWATCH.dark)), [0, 0.46, -0.015], [Math.PI / 2 - 0.1, 0, -Math.PI / 2 - Math.PI * 0.125]);
  T.add('suit', fillUV(new THREE.CylinderGeometry(0.05, 0.058, 0.1, 8), swatchUV(SWATCH.dark)), [0, 0.5, 0]);
  const torsoGeo = T.merged().get('suit')!;

  // ---- arms (along +Y from the joint): tapered, with sleeve folds and a contrasting glove cuff
  const U = new Parts();
  U.add(
    'suit',
    limbLathe(
      [
        [-0.04, 0.0],
        [-0.025, 0.058],
        [0.03, 0.074],
        [0.1, 0.075], // bicep bulge
        [0.16, 0.066],
        [0.2, 0.06],
        [0.255, 0.058], // elbow
        [0.29, 0.046],
        [0.31, 0.0],
      ],
      0,
      0.5,
    ),
  );
  const upperArm = U.merged().get('suit')!;
  const F = new Parts();
  F.add(
    'suit',
    limbLathe(
      [
        [-0.035, 0.0],
        [-0.02, 0.05],
        [0.02, 0.058],
        [0.07, 0.06], // forearm mass
        [0.12, 0.05],
        [0.17, 0.041],
        [0.2, 0.036],
        [0.205, 0.045], // glove cuff
        [0.25, 0.042],
        [0.255, 0.0],
      ],
      0.5,
      1,
    ),
  );
  const foreGeo = F.merged().get('suit')!;

  // ---- fists (right + mirrored left)
  const fistR = buildFist().merged().get('suit')!;
  const L = new Parts();
  L.add('suit', fistR, [0, 0, 0], [0, 0, 0], [-1, 1, 1]);
  const fistL = L.merged().get('suit')!;

  // ---- steering wheel: round rim in the XY plane, driver on -Z side
  const SW = new Parts();
  SW.add('black', new THREE.TorusGeometry(RIM_R, 0.014, 4, 18));
  for (const a0 of [Math.PI - Math.PI / 5, -Math.PI / 5]) {
    const grip = new THREE.TorusGeometry(RIM_R, 0.02, 4, 4, (Math.PI * 2) / 5);
    grip.rotateZ(a0);
    SW.add('black', grip);
  }
  for (const [x, y] of [
    [RIM_R - 0.01, 0],
    [-(RIM_R - 0.01), 0],
    [0, -(RIM_R - 0.01)],
  ])
    SW.add('black', tube3([0, 0, 0.02], [x, y, 0], 0.011));
  SW.add('black', new THREE.CylinderGeometry(0.04, 0.04, 0.03, 8), [0, 0, 0.02], [Math.PI / 2, 0, 0]);
  SW.add('black', new THREE.BoxGeometry(0.1, 0.05, 0.02), [0, 0.012, -0.004]);
  const wheelGeo = SW.merged().get('black')!;
  return { torsoGeo, upperArm, foreGeo, fistR, fistL, wheelGeo };
}

export interface DriverMaterials {
  suit: THREE.Material;
  helmet: THREE.Material;
  visor: THREE.Material;
  wheel: THREE.Material;
}

/** @param hip hip position in the kart body's space (wheel sits at hip + WHEEL_OFFSET). */
export function buildDriver(mats: DriverMaterials, hip: THREE.Vector3, shell = 'classic'): DriverRig {
  const G = (_geo ??= buildGeo());
  const SG = SIG_SHELLS.includes(shell) ? buildSigShell(shell, swatchUV(SWATCH.dark)) : buildShell(SHELL_IDS.includes(shell) ? shell : 'classic');
  const group = new THREE.Group();
  group.name = 'driver';
  group.position.copy(hip);
  const mk = (geo: THREE.BufferGeometry, m: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  const torso = new THREE.Group();
  torso.rotation.x = RECLINE;
  torso.add(mk(G.torsoGeo, mats.suit, 'torso'));
  const head = new THREE.Group();
  head.position.set(0, 0.49, 0);
  const helmet = mk(SG.shell, mats.helmet, 'helmet');
  helmet.position.set(0, 0.12, 0.01);
  const visor = mk(SG.visor, mats.visor, 'visor');
  const trim = mk(SG.trim, mats.wheel, 'helmetTrim');
  visor.position.copy(helmet.position);
  trim.position.copy(helmet.position);
  head.add(helmet, visor, trim);
  if (SG.face) {
    const face = mk(SG.face, mats.suit, 'helmetFace');
    face.position.copy(helmet.position);
    head.add(face);
  }
  torso.add(head);
  group.add(torso);

  const steer = new THREE.Group();
  steer.position.copy(WHEEL_OFFSET);
  steer.rotation.x = WHEEL_TILT;
  const steerInner = new THREE.Group();
  steerInner.add(mk(G.wheelGeo, mats.wheel, 'steeringWheel'));
  steer.add(steerInner);
  group.add(steer);

  const arms = [1, -1].map((side) => {
    const upper = mk(G.upperArm, mats.suit, 'upperArm');
    const fore = mk(G.foreGeo, mats.suit, 'forearm');
    const fist = mk(side > 0 ? G.fistR : G.fistL, mats.suit, 'glove');
    group.add(upper, fore, fist);
    return {
      side,
      upper,
      fore,
      fist,
      shoulder: new THREE.Vector3(side * 0.19, 0.385, 0),
      grip: new THREE.Vector3(side * RIM_R, 0, 0), // 9 / 3 o'clock
      wrist: new THREE.Vector3(side * (RIM_R + 0.022), -0.03, -0.06),
    };
  });

  const Y = new THREE.Vector3(0, 1, 0);
  const S = new THREE.Vector3();
  const Wt = new THREE.Vector3();
  const E = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const wheelM = new THREE.Matrix4();
  const NEG_Z = new THREE.Vector3(0, 0, -1);
  const Q_TILT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const wheelQ = new THREE.Quaternion();
  const fistQ = new THREE.Quaternion();
  let s = 0;
  let lean = 0;
  let flinchT = 0;
  let cheerT = 0;
  let time = 0;

  function solveArm(a: (typeof arms)[number], target: THREE.Vector3) {
    const d0 = S.distanceTo(target);
    const reach = UPPER + FORE;
    const d = Math.min(d0, reach * 0.995);
    dir.copy(target).sub(S).normalize();
    const x = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, UPPER * UPPER - x * x));
    pole.set(a.side * 0.75, -0.65, -0.1);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    E.copy(S).addScaledVector(dir, x).addScaledVector(pole, h);
    a.upper.position.copy(S);
    a.upper.quaternion.setFromUnitVectors(Y, tmp.copy(E).sub(S).normalize());
    a.fore.position.copy(E);
    a.fore.quaternion.setFromUnitVectors(Y, tmp.copy(target).sub(E).normalize());
  }

  function update(dt: number, st: DriverState) {
    time += dt;
    s += (THREE.MathUtils.clamp(st.steer, -1, 1) - s) * Math.min(1, dt * 10);
    lean += (s * 0.1 - lean) * Math.min(1, dt * 6);
    const flinch = flinchT > 0 ? Math.sin((1 - flinchT / 0.45) * Math.PI) : 0;
    flinchT = Math.max(0, flinchT - dt);
    cheerT = Math.max(0, cheerT - dt);
    const cheer = cheerT > 0 ? Math.min(1, (1.6 - cheerT) * 6, cheerT * 4) : 0;
    const bob = Math.sin(time * 23) * 0.004 * Math.min(1, (st.speed ?? 0) / 15);
    const raise = THREE.MathUtils.clamp(st.raise ?? 0, 0, 1);
    const stand = THREE.MathUtils.clamp(st.stand ?? 0, 0, 1);

    torso.position.y = stand * 0.16;
    // idle micro-motion: slow breathing, and a glance around the arena when the wheel is straight
    const breath = Math.sin(time * 1.7) * 0.006;
    const calm = 1 - Math.min(1, Math.abs(s) * 3);
    const glance = (Math.sin(time * 0.53) * 0.6 + Math.sin(time * 1.31 + 1.7) * 0.4) * 0.14 * calm;
    torso.scale.set(1 + breath * 0.6, 1, 1 + breath);
    torso.rotation.x = RECLINE * (1 - stand * 0.85) - 0.16 * flinch + bob + breath;
    torso.rotation.z = lean + Math.sin(time * 38) * 0.05 * flinch;
    // the head leads the turn (looks toward the apex) and tilts into it
    head.rotation.set(-RECLINE * (1 - stand * 0.85) - 0.04 - 0.3 * flinch - cheer * 0.15 - raise * 0.22, -s * 0.55 + glance, -lean * 0.7 - s * 0.06);
    steerInner.rotation.z = -s * 1.1;

    torso.updateMatrix();
    steer.updateMatrix();
    steerInner.updateMatrix();
    wheelM.multiplyMatrices(steer.matrix, steerInner.matrix);
    wheelQ.setFromRotationMatrix(wheelM);
    for (const a of arms) {
      S.copy(a.shoulder).applyMatrix4(torso.matrix);
      Wt.copy(a.wrist).applyMatrix4(wheelM);
      const cheering = a.side > 0 && cheer > 0;
      if (cheering) {
        tmp.set(a.side * 0.1, 0.42 + Math.sin(time * 15) * 0.06, 0.08).add(S);
        Wt.lerp(tmp, cheer);
      }
      if (raise > 0) {
        tmp.set(a.side * 0.12, 0.44 + Math.sin(time * 9 + a.side) * 0.035, 0.06).add(S);
        Wt.lerp(tmp, raise);
      }
      solveArm(a, Wt);
      if ((cheering && cheer > 0.5) || raise > 0.5) {
        // fist rides the end of the forearm
        tmp.copy(Wt).sub(E).normalize();
        a.fist.position.copy(Wt).addScaledVector(tmp, 0.045);
        fistQ.setFromUnitVectors(NEG_Z, tmp).multiply(Q_TILT);
        a.fist.quaternion.copy(fistQ);
      } else {
        a.fist.position.copy(a.grip).applyMatrix4(wheelM);
        a.fist.quaternion.copy(wheelQ);
      }
    }
  }
  update(0, { steer: 0 });
  return {
    group,
    update,
    flinch(strength = 1) {
      flinchT = 0.45 * Math.min(1.5, Math.max(0.3, strength));
    },
    celebrate() {
      cheerT = 1.6;
    },
    setDetail(level: number) {
      steer.visible = level < 1;
      trim.visible = level < 1;
      for (const a of arms) {
        a.fist.visible = level < 1;
        a.upper.visible = a.fore.visible = level < 2;
      }
    },
  };
}
