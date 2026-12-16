// Signature helmet shells (HELMET_DESIGNS with a `shell`): each one is its own silhouette, not a recolour.
// Shells are deformed spheres, so they keep the helmet UV layout used by helmetTexture
// (u: 0 left, .25 front, .5 right, .75 back; v: 1 crown -> 0 base). Add-ons (fins, peaks, ridges, pods) sample flat
// colour swatches painted in the hidden bottom strip of the helmet canvas (HSW), so the whole painted helmet stays one
// material + one draw call. Black trim (gaskets, vents, straps) uses the driver trim material.
import * as THREE from 'three';
import { Parts, rbox, sidePlate, tube, type V3 } from './meshKit';

const HR = 0.155;
const PI = Math.PI;

/** Helmet canvas swatches (bottom strip, inside the neck roll). Order must match paintHelmetSwatches. */
export const HSW = { base: 0, paint: 1, accent: 2, pop: 3, dark: 4, light: 5, gold: 6, second: 7 } as const;
export const hswUV = (i: number): [number, number] => [(i * 64 + 32) / 512, 0.045];

interface Visor {
  phiS: number;
  phiL: number;
  thS: number;
  thL: number;
}
interface Spec {
  hs: V3;
  segs: [number, number];
  faceted?: boolean;
  open?: boolean;
  /** superellipse exponent (> 2 squares the shell off) */
  sq?: number;
  /** teardrop tail length (aero shells) */
  tail?: number;
  /** crown flattening */
  flat?: number;
  chin: number;
  visor: Visor | null;
}

const V = (phiS: number, phiL: number, thS: number, thL: number): Visor => ({ phiS: phiS * PI, phiL: phiL * PI, thS: thS * PI, thL: thL * PI });
const SPEC: Record<string, Spec> = {
  cadet: { hs: [1.1, 1.08, 1.08], segs: [18, 12], chin: 0.1, visor: V(0.13, 0.74, 0.3, 0.29) },
  crest: { hs: [0.98, 1.0, 1.14], segs: [18, 12], chin: 0.13, tail: 0.12, visor: V(0.19, 0.62, 0.37, 0.2) },
  vortex: { hs: [1.0, 0.98, 1.14], segs: [18, 12], chin: 0.15, flat: 0.08, visor: V(0.2, 0.6, 0.39, 0.17) },
  gravel: { hs: [0.98, 0.98, 1.12], segs: [16, 12], chin: 0.03, flat: 0.16, visor: V(0.27, 0.46, 0.4, 0.13) },
  torque: { hs: [1.05, 1.02, 1.03], segs: [18, 12], chin: 0, flat: 0.14, open: true, visor: null },
  bastion: { hs: [1.0, 0.95, 1.04], segs: [16, 12], sq: 4, chin: 0.1, visor: V(0.17, 0.66, 0.41, 0.13) },
  kestrel: { hs: [0.9, 0.93, 1.18], segs: [20, 12], chin: 0.12, tail: 0.6, visor: V(0.22, 0.56, 0.41, 0.14) },
  talon: { hs: [0.95, 0.96, 1.16], segs: [18, 12], chin: 0.13, tail: 0.36, visor: V(0.2, 0.6, 0.38, 0.17) },
  shard: { hs: [1.0, 1.0, 1.1], segs: [12, 8], faceted: true, sq: 2.6, chin: 0.12, visor: V(0.2, 0.6, 0.37, 0.19) },
  sovereign: { hs: [0.94, 0.9, 1.22], segs: [20, 12], chin: 0.1, tail: 0.4, flat: 0.05, visor: V(0.1, 0.8, 0.36, 0.19) },
  // archetype set (original takes on generic helmet types)
  vanguard: { hs: [1.02, 1.02, 1.1], segs: [11, 8], faceted: true, sq: 3, chin: 0.13, visor: V(0.12, 0.76, 0.36, 0.16) },
  sentinel: { hs: [0.98, 1.1, 1.06], segs: [18, 12], chin: 0.15, visor: V(0.24, 0.52, 0.43, 0.05) },
  tilthelm: { hs: [0.94, 1.16, 1.12], segs: [18, 12], chin: 0.2, flat: 0.12, visor: V(0.28, 0.44, 0.43, 0.075) },
  lupine: { hs: [0.98, 1.0, 1.1], segs: [18, 12], chin: 0.05, visor: V(0.24, 0.52, 0.38, 0.12) },
  alpine: { hs: [1.05, 0.98, 1.06], segs: [18, 12], chin: 0, flat: 0.14, open: true, visor: V(0.29, 0.42, 0.4, 0.1) },
  breacher: { hs: [1.03, 0.95, 1.04], segs: [16, 12], chin: 0, flat: 0.12, open: true, visor: V(0.27, 0.46, 0.42, 0.2) },
  orbit: { hs: [0.92, 0.96, 0.96], segs: [16, 12], chin: 0, visor: null },
  halcyon: { hs: [0.92, 0.97, 1.28], segs: [20, 12], chin: 0.12, tail: 0.45, visor: V(0.24, 0.52, 0.41, 0.06) },
  plateback: { hs: [1.0, 1.0, 1.12], segs: [16, 12], sq: 2.8, chin: 0.12, visor: V(0.2, 0.6, 0.38, 0.15) },
  jetstream: { hs: [1.0, 1.04, 1.08], segs: [18, 12], chin: 0.02, visor: V(0.2, 0.6, 0.36, 0.17) },
  grid88: { hs: [1.04, 1.06, 1.06], segs: [18, 12], chin: 0.08, visor: V(0.24, 0.52, 0.4, 0.13) },
};
export const SIG_SHELLS = Object.keys(SPEC);

/** Radial multiplier of the shell surface in unit direction d. */
function sigR(kind: string, d: THREE.Vector3) {
  const S = SPEC[kind];
  let m = 1;
  if (d.z < 0 && d.y < -0.15) m += 0.05 * -d.z * Math.min(1, (-d.y - 0.15) * 2.5); // rear flare over the neck roll
  // chin bar: a real forward volume below the visor (full-face shells)
  if (S.chin && d.z > 0.15 && d.y < -0.2) m += S.chin * Math.min(1, (d.z - 0.15) * 2.2) * Math.min(1, (-d.y - 0.2) * 3.5) * Math.max(0, 1 - Math.max(0, -d.y - 0.75) * 4);
  // teardrop tail, strongest just below the equator
  if (S.tail && d.z < 0) m += S.tail * d.z * d.z * Math.max(0, 1 - Math.abs(d.y + 0.05) * 1.5);
  if (S.flat && d.y > 0) m -= S.flat * d.y ** 4;
  if (kind === 'kestrel') m -= 0.04 * Math.max(0, d.y);
  if (S.sq) {
    const p = S.sq;
    m *= 0.93 / (Math.abs(d.x) ** p + Math.abs(d.y) ** p + Math.abs(d.z) ** p) ** (1 / p);
  }
  return m;
}
const _d = new THREE.Vector3();
function deform(g: THREE.BufferGeometry, kind: string, radius: number) {
  const hs = SPEC[kind].hs;
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    _d.fromBufferAttribute(p, i).normalize();
    const r = radius * sigR(kind, _d);
    p.setXYZ(i, _d.x * r * hs[0], _d.y * r * hs[1], _d.z * r * hs[2]);
  }
  g.computeVertexNormals();
  return g;
}
/** Flat-shaded copy (per-face normals) for the faceted shells. */
function facet(g: THREE.BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g;
  n.computeVertexNormals();
  return n;
}
const dirOf = (phi: number, theta: number) => new THREE.Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
function surf(kind: string, d: THREE.Vector3, r = HR) {
  const hs = SPEC[kind].hs;
  const k = r * sigR(kind, d);
  return new THREE.Vector3(d.x * k * hs[0], d.y * k * hs[1], d.z * k * hs[2]);
}
function normalAt(kind: string, d: THREE.Vector3) {
  const hs = SPEC[kind].hs;
  return new THREE.Vector3(d.x / hs[0], d.y / hs[1], d.z / hs[2]).normalize();
}
/** Places g on the shell at (phi, theta): +Y along the surface normal, lifted by `off`, local +Z kept toward the crown. */
function onShell(g: THREE.BufferGeometry, kind: string, phi: number, theta: number, off = 0, tilt = 0) {
  const d = dirOf(phi, theta);
  const p = surf(kind, d);
  const n = normalAt(kind, d);
  if (tilt) g.rotateX(tilt);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n));
  g.translate(p.x + n.x * off, p.y + n.y * off, p.z + n.z * off);
  return g;
}
function segment(kind: string, r: number, w: number, h: number, phiS: number, phiL: number, thS: number, thL: number) {
  return deform(new THREE.SphereGeometry(r, w, h, phiS, phiL, thS, thL), kind, r);
}
function fillUV(g: THREE.BufferGeometry, uv: [number, number]) {
  const a = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < a.count; i++) a.setXY(i, uv[0], uv[1]);
  return g;
}
/** Points along the shell's surface in the plane through `side` (x component of the direction) from angle a0 to a1
 *  (a = 0 crown, > 0 toward the front, < 0 toward the back). */
function arc(kind: string, side: number, a0: number, a1: number, n: number, off = 0) {
  const out: { p: THREE.Vector3; n: THREE.Vector3 }[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const d = new THREE.Vector3(side, Math.cos(a), Math.sin(a)).normalize();
    const nn = normalAt(kind, d);
    out.push({ p: surf(kind, d).addScaledVector(nn, off), n: nn });
  }
  return out;
}
/** Thin blade standing on the shell along an arc (crest, dorsal fin, tail fins). height(t) for t 0 (a0) -> 1 (a1);
 *  `teeth` > 0 cuts the top edge into a saw-tooth. The outline is the top profile pushed out radially from the shell
 *  (a polar curve, so it never folds over itself) closed by a straight chord buried inside the shell. */
function blade(kind: string, side: number, a0: number, a1: number, height: (t: number) => number, thick: number, teeth = 0) {
  const n = 24;
  const base = arc(kind, side, a0, a1, n);
  const out = (p: THREE.Vector3, h: number): [number, number] => {
    const r = Math.hypot(p.y, p.z);
    const k = (r + h) / r;
    return [p.z * k, p.y * k];
  };
  const at = (t: number, h: number): [number, number] => {
    const i = Math.min(n - 1e-6, Math.max(0, t * n));
    const k = Math.floor(i);
    return out(base[k].p.clone().lerp(base[k + 1].p, i - k), h);
  };
  const top: [number, number][] = [];
  if (teeth > 0) {
    for (let k = 0; k < teeth; k++) {
      const t0 = k / teeth;
      const t1 = (k + 1) / teeth;
      top.push(at(t0 + 0.004, height(t0) * 0.35), at(t1 - 0.02, height(t1)));
    }
    top.push(at(1, height(1) * 0.35));
  } else return stripBlade(base, out, height, thick);
  const pts: [number, number][] = [out(base[0].p, -0.014), ...top, out(base[n].p, -0.014)];
  const g = sidePlate(pts, thick, 0.002);
  g.translate(base[n >> 1].p.x, 0, 0);
  return g;
}
/** Smooth blade as an explicit closed strip (two faces, top edge, end caps): root sunk into the shell, tip pushed
 *  out radially by height(t). Triangles are oriented outward from the blade's centre. */
function stripBlade(base: { p: THREE.Vector3 }[], out: (p: THREE.Vector3, h: number) => [number, number], height: (t: number) => number, thick: number) {
  const n = base.length - 1;
  const x0 = base[n >> 1].p.x;
  const inn: THREE.Vector3[] = [];
  const top: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const [zi, yi] = out(base[i].p, -0.012);
    const [zo, yo] = out(base[i].p, height(i / n));
    inn.push(new THREE.Vector3(0, yi, zi));
    top.push(new THREE.Vector3(0, yo, zo));
  }
  const c = new THREE.Vector3();
  for (const v of [...inn, ...top]) c.add(v);
  c.multiplyScalar(1 / (inn.length * 2));
  const pos: number[] = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const tri = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3) => {
    const nn = e1.subVectors(b, a).cross(e2.subVectors(d, a));
    const m = new THREE.Vector3().add(a).add(b).add(d).multiplyScalar(1 / 3).sub(c);
    const [p, q] = nn.dot(m) >= 0 ? [b, d] : [d, b];
    pos.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
  };
  const quad = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, e: THREE.Vector3) => {
    tri(a, b, d);
    tri(a, d, e);
  };
  const at = (v: THREE.Vector3, s: number) => new THREE.Vector3(s * thick * 0.5, v.y, v.z);
  for (let i = 0; i < n; i++) {
    for (const s of [-1, 1]) quad(at(inn[i], s), at(top[i], s), at(top[i + 1], s), at(inn[i + 1], s));
    quad(at(top[i], 1), at(top[i + 1], 1), at(top[i + 1], -1), at(top[i], -1));
  }
  for (const i of [0, n]) quad(at(inn[i], 1), at(top[i], 1), at(top[i], -1), at(inn[i], -1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  g.translate(x0, 0, 0);
  return g;
}

/** Peak / brim: flat half-ellipse lying in XZ, pointing +Z. */
function peakGeo(w: number, l: number) {
  const sh = new THREE.Shape();
  sh.absellipse(0, 0, w, l, 0, PI, false);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 1, curveSegments: 10 });
  g.rotateX(PI / 2);
  return g;
}
/** Drops triangles whose centre falls inside the face opening (open-face shell). */
function cutFace(g: THREE.BufferGeometry, kind: string) {
  const hs = SPEC[kind].hs;
  const n = g.index ? g.toNonIndexed() : g;
  const p = n.attributes.position as THREE.BufferAttribute;
  const keep: number[] = [];
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let t = 0; t < p.count; t += 3) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(p, t + k));
    c.set(c.x / hs[0], c.y / hs[1], c.z / hs[2]).normalize();
    if (!(c.z > 0.4 && c.y < 0.3 && c.y > -0.66)) keep.push(t);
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

export interface ShellGeo {
  shell: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  face: THREE.BufferGeometry | null;
}
const _cache = new Map<string, ShellGeo>();

/** Builds (cached) the geometry of a signature helmet. Roles: 'helmet' painted shell + painted add-ons, 'visor' lens,
 *  'black' trim, 'suit' balaclava face (open shells; uses the suit's dark swatch UV, passed in). */
export function buildSigShell(kind: string, faceUV: [number, number]): ShellGeo {
  const hit = _cache.get(kind);
  if (hit) return hit;
  const S = SPEC[kind] ?? SPEC.cadet;
  const H = new Parts();
  let shell = deform(new THREE.SphereGeometry(HR, S.segs[0], S.segs[1]), kind, HR);
  if (S.faceted) shell = facet(shell);
  if (S.open) shell = cutFace(shell, kind);
  H.add('helmet', shell);
  const T = (g: THREE.BufferGeometry, phi: number, theta: number, off = 0, tilt = 0) => H.add('black', onShell(g, kind, phi, theta, off, tilt));
  const Pn = (g: THREE.BufferGeometry, sw: number, phi: number, theta: number, off = 0, tilt = 0) => H.add('helmet', fillUV(onShell(g, kind, phi, theta, off, tilt), hswUV(sw)));
  const paint = (g: THREE.BufferGeometry, sw: number, pos?: V3, rot?: V3, scl?: V3) => H.add('helmet', fillUV(g, hswUV(sw)), pos, rot, scl);
  const ridge = (theta: number, phi0: number, phi1: number, r: number, sw: number, off = 0.004) => {
    const pts: V3[] = [];
    for (let k = 0; k <= 10; k++) {
      const d = dirOf(phi0 + ((phi1 - phi0) * k) / 10, theta);
      const p = surf(kind, d).addScaledVector(normalAt(kind, d), off);
      pts.push([p.x, p.y, p.z]);
    }
    paint(tube(pts, r, 14, 5), sw);
  };

  // neck roll + head-restraint studs (all shells)
  H.add('black', new THREE.TorusGeometry(0.08, 0.021, 4, 14), [0, -0.147, -0.008], [PI / 2, 0, 0], [1, 1.16, 1]);
  for (const phi of [0, PI]) T(new THREE.CylinderGeometry(0.013, 0.015, 0.014, 6), phi, 0.72 * PI, 0.004);

  const Vz = S.visor;
  if (Vz) {
    const w = S.faceted ? 6 : 16;
    const vis = segment(kind, HR + 0.004, w, S.faceted ? 2 : 4, Vz.phiS, Vz.phiL, Vz.thS, Vz.thL);
    H.add('visor', S.faceted ? facet(vis) : vis);
    // rubber seal running right round the visor edge (thick goggle-port frame on the rally lid)
    const seal: V3[] = [];
    const edge = (phi: number, th: number) => {
      const d = dirOf(phi, th);
      const p = surf(kind, d, HR + 0.006);
      seal.push([p.x, p.y, p.z]);
    };
    const e0 = Vz.phiS - 0.015, e1 = Vz.phiS + Vz.phiL + 0.015, t0 = Vz.thS - 0.012, t1 = Vz.thS + Vz.thL + 0.012;
    for (let k = 0; k <= 16; k++) edge(e0 + ((e1 - e0) * k) / 16, t0);
    for (let k = 1; k <= 4; k++) edge(e1, t0 + ((t1 - t0) * k) / 4);
    for (let k = 15; k >= 0; k--) edge(e0 + ((e1 - e0) * k) / 16, t1);
    for (let k = 3; k >= 1; k--) edge(e0, t0 + ((t1 - t0) * k) / 4);
    H.add('black', tube(seal, kind === 'gravel' ? 0.016 : 0.0085, 60, 5, true));
    const thM = Vz.thS + Vz.thL * 0.5;
    // pivot bosses + tear-off tabs at both ends of the visor
    for (const phi of [Vz.phiS - 0.06, Vz.phiS + Vz.phiL + 0.06]) {
      T(new THREE.CylinderGeometry(0.018, 0.021, 0.012, S.faceted ? 5 : 8), phi, thM, 0.004);
      const tabs = kind === 'sovereign' ? 3 : 1;
      for (let k = 0; k < tabs; k++) T(new THREE.BoxGeometry(0.013, 0.012, 0.028), phi + (phi < PI / 2 ? 0.1 + k * 0.03 : -0.1 - k * 0.03), thM - 0.035 + k * 0.012, 0.007 + k * 0.002);
    }
    T(new THREE.BoxGeometry(0.036, 0.01, 0.014), Vz.phiS + 0.25, Vz.thS + Vz.thL + 0.03, 0.006); // lift tab
  }

  switch (kind) {
    case 'cadet': {
      // chunky chin vent block with three slots, crown vent cap
      Pn(rbox(0.1, 0.05, 0.03, 0.012), HSW.dark, PI / 2, 0.71 * PI, 0.006, 0.2);
      for (let k = 0; k < 3; k++) T(new THREE.BoxGeometry(0.07, 0.007, 0.006), PI / 2, 0.68 * PI + k * 0.03, 0.022);
      Pn(rbox(0.05, 0.016, 0.07, 0.008), HSW.paint, PI / 2, 0.08 * PI, 0.002);
      break;
    }
    case 'crest': {
      // saw-tooth mohawk crest from brow to nape
      // one swept aero fin, brow to nape, tallest over the back of the crown
      paint(blade(kind, 0, 0.26 * PI, -0.58 * PI, (t) => 0.006 + 0.05 * Math.sin(Math.min(1, t * 1.25) * PI * 0.5) ** 2 * (1 - Math.max(0, t - 0.8) * 3), 0.016), HSW.light);
      break;
    }
    case 'vortex': {
      ridge(Vz!.thS - 0.06, Vz!.phiS - 0.05, Vz!.phiS + Vz!.phiL + 0.05, 0.015, HSW.dark, 0.008); // brow ridge
      for (const k of [-1, 0, 1]) {
        Pn(rbox(0.03, 0.02, 0.075, 0.008), HSW.paint, PI / 2 + k * 0.42, 0.13 * PI, 0.006);
        T(new THREE.BoxGeometry(0.022, 0.011, 0.006), PI / 2 + k * 0.42, 0.17 * PI, 0.016);
      }
      Pn(rbox(0.16, 0.034, 0.012, 0.005), HSW.dark, 1.5 * PI, 0.36 * PI, 0.012, 0.45); // Gurney lip
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) T(new THREE.BoxGeometry(0.04, 0.007, 0.007), 1.5 * PI + s * 0.5, 0.52 * PI + k * 0.035, 0.002);
      Pn(rbox(0.13, 0.008, 0.05, 0.003), HSW.dark, PI / 2, 0.79 * PI, 0.0, -0.3); // chin spoiler
      break;
    }
    case 'gravel': {
      // long peak + jutting chin guard (rally / off-road) and a goggle strap round the back
      paint(peakGeo(0.155, 0.2), HSW.paint, [0, 0.112, 0.05], [-0.12, 0, 0]);
      for (const phi of [0.1 * PI, 0.9 * PI]) T(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 6), phi, 0.3 * PI, 0.003);
      paint(rbox(0.11, 0.055, 0.1, 0.02), HSW.base, [0, -0.1, 0.175], [0.55, 0, 0]);
      for (let k = 0; k < 3; k++) H.add('black', new THREE.BoxGeometry(0.06, 0.006, 0.02), [0, -0.077 - k * 0.016, 0.225 - k * 0.01], [0.55, 0, 0]);
      const strap: V3[] = [];
      for (let k = 0; k <= 14; k++) {
        const a = PI / 2 + 0.55 + (k / 14) * (2 * PI - 1.1);
        const d = new THREE.Vector3(Math.cos(a), Math.cos(0.47 * PI), Math.sin(a)).normalize();
        const p = surf(kind, d).addScaledVector(normalAt(kind, d), 0.005);
        strap.push([p.x, p.y, p.z]);
      }
      H.add('black', tube(strap, 0.008, 20, 3));
      break;
    }
    case 'torque': {
      // open-face bubble: balaclava face, twin goggles on a strap, short snap peak, chin strap
      const face = segment(kind, HR - 0.012, 10, 6, 0.26 * PI, 0.48 * PI, 0.33 * PI, 0.42 * PI);
      H.add('suit', fillUV(face, faceUV));
      for (const s of [-1, 1]) {
        const phi = PI / 2 - s * 0.17;
        H.add('visor', onShell(new THREE.CylinderGeometry(0.032, 0.035, 0.02, 12), kind, phi, 0.45 * PI, 0.006));
        T(new THREE.TorusGeometry(0.036, 0.009, 4, 12), phi, 0.45 * PI, 0.014, PI / 2);
      }
      T(new THREE.BoxGeometry(0.03, 0.012, 0.012), PI / 2, 0.45 * PI, 0.024);
      const strap: V3[] = [];
      for (let k = 0; k <= 14; k++) {
        const a = PI / 2 + 0.44 + (k / 14) * (2 * PI - 0.88);
        const d = new THREE.Vector3(Math.cos(a), 0.12, Math.sin(a)).normalize();
        const p = surf(kind, d).addScaledVector(normalAt(kind, d), 0.006);
        strap.push([p.x, p.y, p.z]);
      }
      H.add('black', tube(strap, 0.008, 20, 3));
      paint(peakGeo(0.12, 0.085), HSW.accent, [0, 0.118, 0.11], [-0.32, 0, 0]);
      for (const phi of [0.2 * PI, 0.5 * PI, 0.8 * PI]) Pn(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 6), HSW.light, phi, 0.27 * PI, 0.004);
      const chin: V3[] = [];
      for (let k = 0; k <= 8; k++) {
        const a = -0.75 + (k / 8) * 1.5;
        chin.push([Math.sin(a) * 0.1, -0.13 + (1 - Math.cos(a)) * 0.06, 0.07 + Math.cos(a) * 0.035]);
      }
      H.add('black', tube(chin, 0.006, 12, 3));
      break;
    }
    case 'bastion': {
      // squared armour: heavy brow, side pods, flat chin spoiler, crown rail
      ridge(Vz!.thS - 0.07, Vz!.phiS - 0.08, Vz!.phiS + Vz!.phiL + 0.08, 0.016, HSW.accent, 0.006);
      for (const phi of [0, PI]) {
        Pn(rbox(0.13, 0.03, 0.1, 0.012), HSW.dark, phi, 0.56 * PI, 0.008, 0);
        for (let k = 0; k < 3; k++) T(new THREE.BoxGeometry(0.006, 0.008, 0.07), phi, 0.5 * PI + k * 0.06, 0.026);
      }
      Pn(rbox(0.16, 0.01, 0.07, 0.004), HSW.dark, PI / 2, 0.8 * PI, 0.0, -0.25);
      for (const s of [-1, 1]) paint(blade(kind, s * 0.18, 0.18 * PI, -0.5 * PI, () => 0.012, 0.012), HSW.accent);
      break;
    }
    case 'kestrel': {
      // dorsal shark fin, rear spoiler lip, side strakes
      paint(blade(kind, 0, 0.02 * PI, -0.46 * PI, (t) => 0.004 + 0.1 * Math.sin(Math.min(1, t * 1.15) * PI * 0.5) ** 1.5, 0.014), HSW.paint);
      Pn(rbox(0.2, 0.06, 0.013, 0.006), HSW.dark, 1.5 * PI, 0.47 * PI, 0.05, 0.55);
      for (const s of [-1, 1]) Pn(new THREE.BoxGeometry(0.008, 0.035, 0.11), HSW.pop, 1.5 * PI + s * 0.42, 0.52 * PI, 0.014);
      break;
    }
    case 'talon': {
      // twin tail fins, crown camera pod, side strakes, chin spoiler
      for (const s of [-1, 1]) paint(blade(kind, s * 0.34, -0.12 * PI, -0.58 * PI, (t) => 0.008 + 0.05 * t, 0.01), HSW.dark);
      Pn(rbox(0.032, 0.03, 0.06, 0.008), HSW.dark, PI / 2, 0.09 * PI, 0.012);
      H.add('visor', onShell(new THREE.CylinderGeometry(0.011, 0.011, 0.01, 10), kind, PI / 2, 0.09 * PI, 0.034, PI / 2).translate(0, 0, 0.012));
      for (const s of [-1, 1]) Pn(new THREE.BoxGeometry(0.008, 0.03, 0.09), HSW.paint, 1.5 * PI + s * 0.55, 0.55 * PI, 0.012);
      Pn(rbox(0.12, 0.008, 0.045, 0.003), HSW.dark, PI / 2, 0.8 * PI, 0.0, -0.3);
      break;
    }
    case 'shard': {
      // faceted brow plates meeting in a V over the visor, faceted chin spoiler
      for (const s of [-1, 1]) Pn(new THREE.BoxGeometry(0.1, 0.012, 0.03), HSW.dark, PI / 2 + s * 0.3, Vz!.thS - 0.06, 0.004);
      Pn(new THREE.BoxGeometry(0.03, 0.03, 0.03), HSW.pop, PI / 2, Vz!.thS - 0.09, 0.006);
      Pn(new THREE.BoxGeometry(0.13, 0.01, 0.06), HSW.dark, PI / 2, 0.8 * PI, 0.0, -0.3);
      Pn(new THREE.BoxGeometry(0.012, 0.03, 0.08), HSW.pop, 1.5 * PI, 0.3 * PI, 0.01);
      break;
    }
    case 'vanguard': {
      // angular armour: crown plate, cheek plates, rear ridge plates
      Pn(rbox(0.09, 0.02, 0.16, 0.006), HSW.dark, PI / 2, 0.06 * PI, 0.004);
      for (const phi of [0.2 * PI, 0.8 * PI]) Pn(rbox(0.07, 0.016, 0.09, 0.006), HSW.accent, phi, 0.64 * PI, 0.004);
      for (const s of [-1, 1]) Pn(rbox(0.05, 0.014, 0.12, 0.004), HSW.dark, 1.5 * PI + s * 0.35, 0.35 * PI, 0.004);
      break;
    }
    case 'sentinel': {
      // knightly: breath plate with vent holes under the eye slit, small low crest
      Pn(rbox(0.11, 0.016, 0.1, 0.008), HSW.dark, PI / 2, 0.64 * PI, 0.006);
      for (let r = 0; r < 2; r++) for (let k = -2; k <= 2; k++) T(new THREE.CylinderGeometry(0.006, 0.006, 0.006, 6), PI / 2 + k * 0.12, 0.62 * PI + r * 0.05, 0.016);
      paint(blade(kind, 0, 0.12 * PI, -0.42 * PI, () => 0.024, 0.014), HSW.gold);
      ridge(Vz!.thS - 0.04, Vz!.phiS - 0.1, Vz!.phiS + Vz!.phiL + 0.1, 0.012, HSW.dark, 0.006);
      break;
    }
    case 'tilthelm': {
      // tilting helm: the upper face juts forward over the sight slit (frog-mouth), rivet line on the brow
      // frog-mouth: a long beak-like upper plate juts forward over the recessed sight slit, lower bevor below
      paint(rbox(0.22, 0.03, 0.22, 0.012), HSW.base, [0, 0.07, 0.12], [-0.14, 0, 0]);
      paint(rbox(0.2, 0.02, 0.05, 0.008), HSW.dark, [0, 0.05, 0.225], [-0.5, 0, 0]);
      for (let k = -2; k <= 2; k++) H.add('black', new THREE.SphereGeometry(0.006, 5, 3), [k * 0.04, 0.092, 0.16]);
      paint(rbox(0.2, 0.09, 0.06, 0.02), HSW.base, [0, -0.06, 0.17], [0.25, 0, 0]);
      ridge(0.62 * PI, 0.15 * PI, 0.85 * PI, 0.01, HSW.dark, 0.006);
      break;
    }
    case 'lupine': {
      // beast snout: tapered muzzle with a dark nose tip, two swept ear fins
      paint(rbox(0.1, 0.065, 0.13, 0.025), HSW.base, [0, -0.075, 0.175], [0.35, 0, 0], [1, 1, 1]);
      paint(rbox(0.05, 0.03, 0.03, 0.01), HSW.dark, [0, -0.07, 0.245], [0.35, 0, 0]);
      for (let k = -1; k <= 1; k += 2) H.add('black', new THREE.BoxGeometry(0.006, 0.03, 0.05), [k * 0.03, -0.1, 0.2], [0.35, 0, 0]);
      for (const sd of [-1, 1]) paint(blade(kind, sd * 0.55, 0.06 * PI, -0.26 * PI, (t) => 0.01 + 0.06 * Math.sin(t * PI) ** 0.8, 0.012), HSW.paint);
      break;
    }
    case 'alpine': {
      // ski lid: balaclava face, one wide goggle on a strap, crown vents
      H.add('suit', fillUV(segment(kind, HR - 0.012, 10, 6, 0.26 * PI, 0.48 * PI, 0.33 * PI, 0.42 * PI), faceUV));
      const strap: V3[] = [];
      for (let k = 0; k <= 14; k++) {
        const a = PI / 2 + 0.6 + (k / 14) * (2 * PI - 1.2);
        const d = new THREE.Vector3(Math.cos(a), Math.cos(0.45 * PI), Math.sin(a)).normalize();
        const p = surf(kind, d).addScaledVector(normalAt(kind, d), 0.006);
        strap.push([p.x, p.y, p.z]);
      }
      H.add('black', tube(strap, 0.011, 20, 3));
      for (const k of [-1.5, -0.5, 0.5, 1.5]) T(new THREE.BoxGeometry(0.014, 0.008, 0.05), PI / 2 + k * 0.35, 0.14 * PI, 0.002);
      break;
    }
    case 'breacher': {
      // high-cut bump lid: balaclava face, side rails, front mount shroud, flip-down clear shield
      H.add('suit', fillUV(segment(kind, HR - 0.012, 10, 6, 0.26 * PI, 0.48 * PI, 0.33 * PI, 0.42 * PI), faceUV));
      for (const phi of [0, PI]) {
        Pn(rbox(0.02, 0.022, 0.15, 0.004), HSW.dark, phi, 0.55 * PI, 0.006);
        for (const dz of [-0.04, 0.04]) T(new THREE.BoxGeometry(0.01, 0.01, 0.01), phi + dz * 3, 0.55 * PI, 0.022);
      }
      Pn(rbox(0.06, 0.02, 0.045, 0.006), HSW.dark, PI / 2, 0.24 * PI, 0.006);
      T(new THREE.BoxGeometry(0.03, 0.035, 0.012), PI / 2, 0.3 * PI, 0.024);
      break;
    }
    case 'orbit': {
      // space lid: a separate glass bubble over a smaller inner head, gold sun shield on top of the bubble,
      // wide collar ring with side lights
      const R = HR * 1.32;
      const bub = new THREE.SphereGeometry(R, 22, 12, 0.02 * PI, 0.96 * PI, 0, 0.62 * PI);
      H.add('visor', bub, [0, 0.0, 0.01]);
      H.add('helmet', fillUV(new THREE.SphereGeometry(R + 0.004, 22, 3, 0.06 * PI, 0.88 * PI, 0.0, 0.2 * PI), hswUV(HSW.gold)), [0, 0.0, 0.01]);
      H.add('helmet', fillUV(new THREE.SphereGeometry(R + 0.003, 22, 10, PI, PI, 0, 0.62 * PI), hswUV(HSW.light)), [0, 0.0, 0.01]);
      H.add('helmet', fillUV(new THREE.TorusGeometry(R * 0.82, 0.028, 6, 24), hswUV(HSW.light)), [0, -0.13, 0.01], [PI / 2, 0, 0]);
      for (const sd of [-1, 1]) {
        H.add('helmet', fillUV(rbox(0.04, 0.04, 0.06, 0.01), hswUV(HSW.dark)), [sd * R * 0.86, -0.08, 0.03]);
        H.add('visor', new THREE.CylinderGeometry(0.012, 0.012, 0.01, 10), [sd * R * 0.86, -0.08, 0.065], [PI / 2, 0, 0]);
      }
      break;
    }
    case 'halcyon': {
      // smooth sci-fi: T-visor (vertical slot below the bar), seamless shell, one rear light bar
      H.add('visor', segment(kind, HR + 0.004, 4, 4, 0.465 * PI, 0.07 * PI, Vz!.thS + Vz!.thL, 0.12 * PI));
      for (const sd of [-1, 1]) Pn(new THREE.BoxGeometry(0.12, 0.014, 0.035), HSW.dark, PI / 2 + sd * 0.28, Vz!.thS - 0.06, 0.006, 0);
      Pn(new THREE.BoxGeometry(0.03, 0.02, 0.04), HSW.pop, PI / 2, Vz!.thS - 0.09, 0.008);
      Pn(rbox(0.08, 0.01, 0.012, 0.004), HSW.pop, 1.5 * PI, 0.42 * PI, 0.004);
      break;
    }
    case 'plateback': {
      // segmented sci-fi: overlapping bands down the back of the head, chin vent grille
      // overlapping plates down the sides and back: each band a little proud of the one above -> visible step edges
      [0.12, 0.24, 0.36, 0.48].forEach((th, k) =>
        H.add('helmet', fillUV(segment(kind, HR + 0.006 + k * 0.006, 18, 1, 0.82 * PI, 1.36 * PI, th * PI, 0.14 * PI), hswUV(k % 2 ? HSW.accent : HSW.dark))),
      );
      for (let k = 0; k < 4; k++) T(new THREE.BoxGeometry(0.06, 0.006, 0.006), PI / 2, 0.66 * PI + k * 0.03, 0.008);
      break;
    }
    case 'jetstream': {
      // jet pilot: visor housing over the brow, oxygen mask with hose
      ridge(Vz!.thS - 0.05, Vz!.phiS - 0.12, Vz!.phiS + Vz!.phiL + 0.12, 0.02, HSW.dark, 0.012);
      paint(rbox(0.08, 0.07, 0.07, 0.025), HSW.dark, [0, -0.09, 0.15], [0.3, 0, 0]);
      H.add('black', tube([[0.03, -0.11, 0.17], [0.09, -0.15, 0.12], [0.13, -0.17, 0.02], [0.14, -0.2, -0.06]], 0.012, 10, 5));
      break;
    }
    case 'grid88': {
      // late-80s full-face: small visor, round shell, chin vent, pivot covers
      for (let k = 0; k < 3; k++) T(new THREE.BoxGeometry(0.045, 0.006, 0.006), PI / 2, 0.7 * PI + k * 0.035, 0.004);
      break;
    }
    case 'sovereign': {
      // low gold spine, Gurney lip in gold, stacked tear-offs (above)
      paint(blade(kind, 0, 0.26 * PI, -0.7 * PI, () => 0.011, 0.016), HSW.gold);
      Pn(rbox(0.15, 0.022, 0.012, 0.004), HSW.gold, 1.5 * PI, 0.42 * PI, 0.008, 0.5);
      break;
    }
  }

  const m = H.merged();
  const out: ShellGeo = { shell: m.get('helmet')!, visor: m.get('visor') ?? new THREE.BufferGeometry(), trim: m.get('black')!, face: m.get('suit') ?? null };
  _cache.set(kind, out);
  return out;
}
