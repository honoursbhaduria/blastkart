// Shared procedural-mesh helpers for karts and drivers.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];
export type Role =
  | 'paint'
  | 'livery'
  | 'accent'
  | 'pop'
  | 'carbon'
  | 'black'
  | 'metal'
  | 'chrome'
  | 'alu'
  | 'intake'
  | 'suit'
  | 'glove'
  | 'helmet'
  | 'visor'
  | 'head'
  | 'brake'
  | 'boost'
  | 'screen'
  | 'rubber';

// ---------------------------------------------------------------- geometry helpers

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export function normGeo(g: THREE.BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
  if (!n.attributes.normal) n.computeVertexNormals();
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((n.attributes.position.count) * 2), 2));
  n.morphAttributes = {};
  n.clearGroups();
  return n;
}

export function flipWinding(g: THREE.BufferGeometry) {
  for (const name of ['position', 'normal', 'uv']) {
    const a = g.attributes[name] as THREE.BufferAttribute;
    const s = a.itemSize;
    const arr = a.array as Float32Array;
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < s; k++) {
        const t = arr[(i + 1) * s + k];
        arr[(i + 1) * s + k] = arr[(i + 2) * s + k];
        arr[(i + 2) * s + k] = t;
      }
    }
  }
}

export class Parts {
  map = new Map<Role, THREE.BufferGeometry[]>();
  /** While a slot is open, add() routes into slots.get(name) instead (swappable components: wing, nose, exhaust). */
  slot: string | null = null;
  slots = new Map<string, Parts>();
  begin(name: string) {
    this.slot = name;
    if (!this.slots.has(name)) this.slots.set(name, new Parts());
  }
  end() {
    this.slot = null;
  }
  add(role: Role, geo: THREE.BufferGeometry, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scl: V3 = [1, 1, 1]) {
    if (this.slot) {
      this.slots.get(this.slot)!.add(role, geo, pos, rot, scl);
      return;
    }
    let g = normGeo(geo);
    const smooth = geo.type === 'ExtrudeGeometry';
    _q.setFromEuler(_e.set(rot[0], rot[1], rot[2]));
    _m.compose(new THREE.Vector3(...pos), _q, new THREE.Vector3(...scl));
    g.applyMatrix4(_m);
    if (_m.determinant() < 0) flipWinding(g);
    if (smooth) g = toCreasedNormals(g, 0.7);
    let list = this.map.get(role);
    if (!list) this.map.set(role, (list = []));
    list.push(g);
  }
  /** Adds the part twice, mirrored across x = 0. */
  addSym(role: Role, geo: THREE.BufferGeometry, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scl: V3 = [1, 1, 1]) {
    this.add(role, geo, pos, rot, scl);
    this.add(role, geo, [-pos[0], pos[1], pos[2]], [rot[0], -rot[1], -rot[2]], [-scl[0], scl[1], scl[2]]);
  }
  merged() {
    const out = new Map<Role, THREE.BufferGeometry>();
    for (const [r, list] of this.map) {
      const g = mergeGeometries(list, false)!;
      g.computeBoundingSphere();
      out.set(r, g);
    }
    return out;
  }
}

export interface Station {
  z: number;
  w: number; // half width
  cy: number; // centre height
  ht: number; // top half height
  hb: number; // bottom half height
  p?: number; // superellipse exponent (2 = ellipse, 4+ = boxy)
  cx?: number;
}
export type UVRect = [number, number, number, number]; // x0,y0,x1,y1 in livery atlas (px of 1024)

export function cr(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Lofts a smooth hull through superellipse cross-sections (Catmull-Rom between stations). */
export function loft(st: Station[], around = 22, perSeg = 5, uv: UVRect = [0, 0, 1024, 1024], capStart = true, capEnd = true) {
  const keys: (keyof Station)[] = ['z', 'w', 'cy', 'ht', 'hb', 'p', 'cx'];
  const S = st.map((s) => ({ p: 2.5, cx: 0, ...s }));
  const rows: Required<Station>[] = [];
  for (let i = 0; i < S.length - 1; i++) {
    const a = S[Math.max(0, i - 1)];
    const b = S[i];
    const c = S[i + 1];
    const d = S[Math.min(S.length - 1, i + 2)];
    const steps = i === S.length - 2 ? perSeg + 1 : perSeg;
    for (let k = 0; k < steps; k++) {
      const t = k / perSeg;
      const r: any = {};
      for (const key of keys) r[key] = cr(a[key] as number, b[key] as number, c[key] as number, d[key] as number, t);
      r.w = Math.max(0.003, r.w);
      r.ht = Math.max(0.003, r.ht);
      r.hb = Math.max(0.003, r.hb);
      rows.push(r);
    }
  }
  const z0 = rows[0].z;
  const z1 = rows[rows.length - 1].z;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const f = (c: number, p: number) => Math.sign(c) * Math.pow(Math.abs(c), 2 / p);
  const ring = (r: Required<Station>, s: number): V3 => {
    const th = -Math.PI / 2 + Math.PI * 2 * s;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    return [r.cx + r.w * f(c, r.p), r.cy + (sn > 0 ? r.ht : r.hb) * f(sn, r.p), r.z];
  };
  const U = (z: number) => (uv[0] + ((z - z0) / (z1 - z0)) * (uv[2] - uv[0])) / 1024;
  const Vv = (s: number) => 1 - (uv[1] + s * (uv[3] - uv[1])) / 1024;
  for (const r of rows) {
    for (let j = 0; j <= around; j++) {
      const s = j / around;
      pos.push(...ring(r, s));
      uvs.push(U(r.z), Vv(s));
    }
  }
  const W = around + 1;
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * W + j;
      const b = a + 1;
      const c = a + W;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const cap = (r: Required<Station>, front: boolean) => {
    const base = pos.length / 3;
    pos.push(r.cx, r.cy, r.z);
    uvs.push(U(r.z), Vv(0.5));
    for (let j = 0; j <= around; j++) {
      pos.push(...ring(r, j / around));
      uvs.push(U(r.z), Vv(0.5));
    }
    for (let j = 0; j < around; j++) {
      if (front) idx.push(base, base + 1 + j, base + 2 + j);
      else idx.push(base, base + 2 + j, base + 1 + j);
    }
  };
  if (capStart) cap(rows[0], false);
  if (capEnd) cap(rows[rows.length - 1], true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Flat plate from a side profile [(z,y)...], centred on x = 0. */
export function sidePlate(pts: [number, number][], thick: number, bevel = 0.008) {
  const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y)));
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: thick,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 6,
  });
  g.rotateY(Math.PI / 2);
  g.translate(-thick / 2, 0, 0);
  return g;
}

/** Flat plate from a top-view outline [(x,z)...], lying with its top at y = 0. */
export function topPlate(pts: [number, number][], thick: number, bevel = 0.01) {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: thick,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
    curveSegments: 6,
  });
  g.rotateX(Math.PI / 2);
  return g;
}

/** Inverted (downforce) wing element: span along X, leading edge at z = 0, trailing edge at z = -chord. */
export function airfoil(chord: number, thick: number, span: number, camber = 0.25) {
  const sh = new THREE.Shape();
  const cb = chord * camber * 0.25;
  sh.moveTo(0, 0);
  sh.bezierCurveTo(0, thick * 0.7, chord * 0.25, thick * 0.6 - cb, chord, -cb * 1.6);
  sh.bezierCurveTo(chord * 0.55, -thick * 0.55 - cb * 1.2, chord * 0.1, -thick * 0.55, 0, 0);
  const g = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false, curveSegments: 5 });
  g.rotateY(Math.PI / 2);
  g.translate(-span / 2, 0, 0);
  return g;
}

export function tube(pts: V3[], r: number, segs = 20, radial = 6, closed = false) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed, 'catmullrom', 0.5);
  return new THREE.TubeGeometry(c, segs, r, radial, closed);
}

/** Capsule from a to b. */
export function limb(a: V3, b: V3, r: number, radial = 10) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const d = B.clone().sub(A);
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, d.length()), 2, radial);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  const mid = A.add(B).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

export function roundRect(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Rounded box (extruded rounded rect): w along X, h along Y, d along Z, centred. */
export function rbox(w: number, h: number, d: number, r = 0.02) {
  const b = Math.min(r, d / 2 - 0.001);
  const g = new THREE.ExtrudeGeometry(roundRect(w - 2 * b, h - 2 * b, Math.min(r, (Math.min(w, h) - 2 * b) / 2 - 0.001)), {
    depth: d - 2 * b,
    bevelEnabled: true,
    bevelSize: b,
    bevelThickness: b,
    bevelSegments: 1,
    curveSegments: 2,
  });
  g.translate(0, 0, -(d - 2 * b) / 2);
  return g;
}

// ---------------------------------------------------------------- textures

export function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

export function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

let _carbonTex: THREE.Texture | null = null;
export function carbonTexture() {
  if (_carbonTex) return _carbonTex;
  const [c, g] = canvas(128, 128);
  const n = 8;
  const s = 128 / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const horiz = (i + j) % 2 === 0;
      const grd = horiz ? g.createLinearGradient(i * s, 0, i * s + s, 0) : g.createLinearGradient(0, j * s, 0, j * s + s);
      grd.addColorStop(0, '#0d0e10');
      grd.addColorStop(0.5, horiz ? '#3a3d44' : '#24262b');
      grd.addColorStop(1, '#0d0e10');
      g.fillStyle = grd;
      g.fillRect(i * s, j * s, s, s);
    }
  }
  _carbonTex = tex(c);
  _carbonTex.wrapS = _carbonTex.wrapT = THREE.RepeatWrapping;
  _carbonTex.repeat.set(9, 9);
  return _carbonTex;
}


// ---------------------------------------------------------------- procedural PBR maps (shared, built once)

/** Converts a greyscale height canvas (white = high) into a tangent-space normal map canvas. */
export function heightToNormal(src: HTMLCanvasElement, strength = 2, wrap = true) {
  const w = src.width;
  const h = src.height;
  const s = src.getContext('2d')!.getImageData(0, 0, w, h).data;
  const [c, g] = canvas(w, h);
  const out = g.createImageData(w, h);
  const H = (x: number, y: number) => {
    if (wrap) {
      x = (x + w) % w;
      y = (y + h) % h;
    } else {
      x = Math.max(0, Math.min(w - 1, x));
      y = Math.max(0, Math.min(h - 1, y));
    }
    return s[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (H(x - 1, y) - H(x + 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      out.data[i] = ((dx / l) * 0.5 + 0.5) * 255;
      out.data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      out.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  g.putImageData(out, 0, 0);
  return c;
}

let _flake: THREE.Texture | null = null;
/** Metallic-flake micro normal map for car paint (tile it densely; keep normalScale small). */
export function flakeNormalTexture() {
  if (_flake) return _flake;
  const N = 256;
  const [c, g] = canvas(N, N);
  const img = g.createImageData(N, N);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < N * N; i++) {
    // sparse bright flakes tilted in random directions over a gentle orange-peel base
    const flake = rnd() < 0.35;
    const a = rnd() * Math.PI * 2;
    const t = flake ? 0.25 + rnd() * 0.35 : rnd() * 0.06;
    const x = Math.cos(a) * t;
    const y = Math.sin(a) * t;
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    img.data[i * 4] = (x * 0.5 + 0.5) * 255;
    img.data[i * 4 + 1] = (y * 0.5 + 0.5) * 255;
    img.data[i * 4 + 2] = (z * 0.5 + 0.5) * 255;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  _flake = tex(c, false);
  _flake.wrapS = _flake.wrapT = THREE.RepeatWrapping;
  _flake.repeat.set(14, 14);
  return _flake;
}

let _carbonN: { normal: THREE.Texture; rough: THREE.Texture } | null = null;
/** Twill-weave bump + roughness for carbon parts (same tiling as carbonTexture). */
export function carbonMaps() {
  if (_carbonN) return _carbonN;
  const [hc, hg] = canvas(128, 128);
  const n = 8;
  const s = 128 / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const horiz = (i + j) % 2 === 0;
      const grd = horiz ? hg.createLinearGradient(i * s, 0, i * s + s, 0) : hg.createLinearGradient(0, j * s, 0, j * s + s);
      grd.addColorStop(0, '#202020');
      grd.addColorStop(0.5, '#e0e0e0');
      grd.addColorStop(1, '#202020');
      hg.fillStyle = grd;
      hg.fillRect(i * s, j * s, s, s);
    }
  const normal = tex(heightToNormal(hc, 1.2), false);
  const [rc, rg] = canvas(128, 128);
  rg.drawImage(hc, 0, 0);
  rg.globalCompositeOperation = 'difference';
  rg.fillStyle = '#ffffff';
  rg.fillRect(0, 0, 128, 128); // invert: weave crowns glossier
  rg.globalCompositeOperation = 'source-over';
  rg.fillStyle = 'rgba(120,120,120,0.55)';
  rg.fillRect(0, 0, 128, 128);
  const rough = tex(rc, false);
  for (const t of [normal, rough]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(9, 9);
  }
  _carbonN = { normal, rough };
  return _carbonN;
}

let _brushed: THREE.Texture | null = null;
/** Brushed / anodised metal roughness streaks (directional variation). */
export function brushedRoughness() {
  if (_brushed) return _brushed;
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#7a7a7a';
  g.fillRect(0, 0, 256, 256);
  let seed = 99;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const v = 70 + rnd() * 110;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`;
    g.fillRect(0, rnd() * 256, 256, 0.6 + rnd() * 1.4);
  }
  _brushed = tex(c, false);
  _brushed.wrapS = _brushed.wrapT = THREE.RepeatWrapping;
  _brushed.repeat.set(3, 3);
  return _brushed;
}

let _tyreN: THREE.Texture | null = null;
/** Tyre normal map: raised sidewall lettering + bead ring, shallow tread grooves (matches tyre UV rows). */
export function tyreNormalTexture() {
  if (_tyreN) return _tyreN;
  const [c, g] = canvas(1024, 64);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 1024, 64);
  for (const y of [9, 55]) {
    g.fillStyle = '#c8c8c8';
    g.fillRect(0, y - 1, 1024, 2);
    // raised sidewall rib with grip notches (no lettering)
    g.fillStyle = '#e0e0e0';
    g.fillRect(0, y + (y < 32 ? 3 : -6), 1024, 3);
    g.fillStyle = '#ffffff';
    for (let x = 0; x < 1024; x += 32) g.fillRect(x, y + (y < 32 ? 3 : -6), 10, 3);
  }
  // tread blocks: two circumferential grooves + staggered lateral sipes from each shoulder
  g.fillStyle = '#3a3a3a';
  for (const y of [27, 37]) g.fillRect(0, y, 1024, 2);
  for (let x = 0; x < 1024; x += 24) {
    g.fillRect(x, 15, 3, 12);
    g.fillRect(x + 12, 39, 3, 12);
    g.fillRect(x + 6, 29, 2, 8);
  }
  _tyreN = tex(heightToNormal(c, 3, true), false);
  _tyreN.wrapS = THREE.RepeatWrapping;
  return _tyreN;
}
