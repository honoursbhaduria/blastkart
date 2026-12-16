import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Box } from '../arena';

/* ------------------------------------------------------------------ *
 * Shared helpers for the Harbor / Desert maps: textures, batching,
 * noise, collision boxes.
 * ------------------------------------------------------------------ */

// ---------- random / noise ----------
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144269504) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * (3 - 2 * t);

/** Value noise in 3D (period p on x/y when p>0, for tileable textures). Range 0..1. */
export function vnoise(x: number, y: number, z = 0, seed = 1, p = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = fade(x - xi), yf = fade(y - yi), zf = fade(z - zi);
  const w = (v: number) => (p > 0 ? ((v % p) + p) % p : v);
  const h = (dx: number, dy: number, dz: number) => hash3(w(xi + dx), w(yi + dy), zi + dz, seed);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(h(0, 0, 0), h(1, 0, 0), xf), l(h(0, 1, 0), h(1, 1, 0), xf), yf),
    l(l(h(0, 0, 1), h(1, 0, 1), xf), l(h(0, 1, 1), h(1, 1, 1), xf), yf),
    zf,
  );
}

/** Fractal noise, range ~0..1. */
export function fbm(x: number, y: number, z = 0, oct = 4, seed = 1, p = 0) {
  let s = 0, a = 0.5, n = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x * f, y * f, z * f, seed + i * 17, p > 0 ? p * f : 0);
    n += a;
    a *= 0.5;
    f *= 2;
  }
  return s / n;
}

// ---------- textures ----------
const texLoader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();

function fileTex(name: string, suffix: string, srgb: boolean, aniso: number) {
  const key = `${name}_${suffix}`;
  let t = texCache.get(key);
  if (!t) {
    t = texLoader.load(`/assets/tex/${name}_${suffix}_1k.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t);
  }
  return t;
}

export type PbrName = 'asphalt_02' | 'concrete_floor_worn_001' | 'rusty_metal_02';

/** PBR material from the shared texture set. UVs are expected in "tiles" (see boxUV / world UVs). */
export function pbr(
  name: PbrName,
  aniso: number,
  o: { color?: THREE.ColorRepresentation; metalness?: number; roughness?: number; normalScale?: number; noMap?: boolean; noRough?: boolean } = {},
) {
  const m = new THREE.MeshStandardMaterial({
    map: o.noMap ? null : fileTex(name, 'diff', true, aniso),
    normalMap: fileTex(name, 'nor_gl', false, aniso),
    roughnessMap: o.noRough ? null : fileTex(name, 'rough', false, aniso),
    roughness: o.roughness ?? 1,
    metalness: o.metalness ?? 0,
    color: o.color ?? 0xffffff,
  });
  if (o.normalScale !== undefined) m.normalScale.setScalar(o.normalScale);
  return m;
}

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, c: HTMLCanvasElement) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g, c);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Build an RGB texture from a per-pixel function returning [r,g,b] in 0..255. */
export function pixelTex(w: number, h: number, fn: (u: number, v: number, x: number, y: number) => [number, number, number], srgb = true) {
  return canvasTex(
    w,
    h,
    (g) => {
      const img = g.createImageData(w, h);
      const d = img.data;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const [r, gg, b] = fn(x / w, y / h, x, y);
          const i = (y * w + x) * 4;
          d[i] = r;
          d[i + 1] = gg;
          d[i + 2] = b;
          d[i + 3] = 255;
        }
      g.putImageData(img, 0, 0);
    },
    srgb,
  );
}

/** Tangent-space normal map (OpenGL convention) from a tileable height function h(u,v). */
export function normalTex(size: number, height: (u: number, v: number) => number, strength = 2) {
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) H[y * size + x] = height(x / size, y / size);
  const at = (x: number, y: number) => H[((y + size) % size) * size + ((x + size) % size)];
  return pixelTex(
    size,
    size,
    (_u, _v, x, y) => {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const n = new THREE.Vector3(-dx, dy, 1).normalize();
      return [(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255];
    },
    false,
  );
}

/** Signage texture with an original brand name. */
export function signTex(
  lines: { text: string; size: number; color: string; font?: string }[],
  bg: string,
  w = 512,
  h = 256,
  border?: string,
) {
  const t = canvasTex(w, h, (g) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    if (border) {
      g.strokeStyle = border;
      g.lineWidth = h * 0.05;
      g.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1);
    }
    const total = lines.reduce((s, l) => s + l.size * 1.15, 0);
    let y = (h - total) / 2;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (const l of lines) {
      g.font = l.font ?? `italic 900 ${l.size}px "Saira Extra Condensed", Impact, sans-serif`;
      g.fillStyle = l.color;
      g.fillText(l.text, w / 2, y, w * 0.92);
      y += l.size * 1.15;
    }
    // light grime
    const r = rng(lines.length * 77 + w);
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(60,45,30,${r() * 0.08})`;
      g.fillRect(r() * w, r() * h, 2 + r() * 10, 1 + r() * 4);
    }
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Diagonal hazard stripes (yellow/black). */
export function hazardTex() {
  return canvasTex(64, 16, (g) => {
    g.fillStyle = '#e9b100';
    g.fillRect(0, 0, 64, 16);
    g.fillStyle = '#16161a';
    for (let x = -16; x < 64; x += 16) {
      g.beginPath();
      g.moveTo(x, 16);
      g.lineTo(x + 8, 0);
      g.lineTo(x + 16, 0);
      g.lineTo(x + 8, 16);
      g.fill();
    }
  });
}

/** Weathered wood planks (planks run along u). */
export function woodTex(seed = 3, tint: [number, number, number] = [150, 112, 74]) {
  return pixelTex(256, 256, (u, v) => {
    const plank = Math.floor(v * 4);
    const pv = v * 4 - plank;
    const shade = 0.75 + 0.35 * hash3(plank, 0, 0, seed);
    const grain = fbm(u * 6, v * 64, plank, 3, seed, 0);
    const knot = Math.max(0, 1 - Math.hypot((u - hash3(plank, 1, 0, seed)) * 6, (pv - 0.5) * 3)) * 0.4;
    const edge = pv < 0.05 || pv > 0.95 ? 0.45 : 1;
    const k = shade * (0.7 + 0.45 * grain - knot) * edge;
    return [tint[0] * k, tint[1] * k, tint[2] * k];
  });
}

// ---------- geometry ----------
/** World-scaled UVs for a box: metersPerTile real meters per texture repeat. */
export function boxUV(geo: THREE.BufferGeometry, metersPerTile: number) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    let u: number, v: number;
    if (ny > 0.5) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (nx > 0.5) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv.setXY(i, u / metersPerTile, v / metersPerTile);
  }
  uv.needsUpdate = true;
  return geo;
}

export function boxGeo(w: number, h: number, d: number, mpt = 2) {
  return boxUV(new THREE.BoxGeometry(w, h, d), mpt);
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpS = new THREE.Vector3();
const tmpP = new THREE.Vector3();

export function mat4(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  tmpE.set(rx, ry, rz);
  tmpQ.setFromEuler(tmpE);
  return new THREE.Matrix4().compose(tmpP.set(x, y, z), tmpQ, tmpS.set(sx, sy, sz));
}

interface BatchEntry {
  mat: THREE.Material;
  cast: boolean;
  receive: boolean;
  geos: THREE.BufferGeometry[];
}

/** Collects static geometry per material and merges it into as few meshes as possible. */
export class Batch {
  private map = new Map<string, BatchEntry>();
  private ids = new WeakMap<THREE.Material, number>();
  private nextId = 1;

  add(geo: THREE.BufferGeometry, mat: THREE.Material, m?: THREE.Matrix4, cast = true, receive = true) {
    let id = this.ids.get(mat);
    if (!id) {
      id = this.nextId++;
      this.ids.set(mat, id);
    }
    const key = `${id}|${cast}|${receive}`;
    let e = this.map.get(key);
    if (!e) {
      e = { mat, cast, receive, geos: [] };
      this.map.set(key, e);
    }
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    if (m) g.applyMatrix4(m);
    e.geos.push(g);
    return this;
  }

  /** Convenience: add at position with yaw. */
  put(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0, cast = true, receive = true) {
    return this.add(geo, mat, mat4(x, y, z, 0, ry, 0), cast, receive);
  }

  flush(group: THREE.Object3D) {
    const meshes: THREE.Mesh[] = [];
    for (const e of this.map.values()) {
      const anyColor = e.geos.some((g) => g.attributes.color);
      if (anyColor)
        for (const g of e.geos)
          if (!g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
      const merged = mergeGeometries(e.geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, e.mat);
      mesh.castShadow = e.cast;
      mesh.receiveShadow = e.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      meshes.push(mesh);
      for (const g of e.geos) g.dispose();
    }
    this.map.clear();
    return meshes;
  }
}

/** Cylinder between two points (for braces, cables, rails). */
export function beam(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 6) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Square-section beam between two points. */
export function sqBeam(a: THREE.Vector3, b: THREE.Vector3, w: number) {
  const len = a.distanceTo(b);
  const g = boxGeo(w, len, w, 2);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

// ---------- collision ----------
export function aabb(cx: number, cz: number, sx: number, sz: number): Box {
  return { minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2 };
}

/** AABB of a rectangle (sx by sz) rotated by yaw around its centre. */
export function rotAabb(cx: number, cz: number, sx: number, sz: number, yaw: number): Box {
  const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  return aabb(cx, cz, sx * c + sz * s, sx * s + sz * c);
}

export function distToBox(b: Box, x: number, z: number) {
  const dx = Math.max(b.minX - x, 0, x - b.maxX);
  const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
  return Math.hypot(dx, dz);
}

export function clearance(boxes: Box[], x: number, z: number) {
  let d = Infinity;
  for (const b of boxes) d = Math.min(d, distToBox(b, x, z));
  return d;
}

/** Spawns spread around a ring at |x| or |z| = ring, facing the centre, kept clear of boxes. */
export function ringSpawns(boxes: Box[], ring: number, count: number, minClear = 3, minSep = 9) {
  const cands: { x: number; z: number }[] = [];
  const per = ring * 8;
  for (let i = 0; i < 160; i++) {
    const t = (i / 160) * per;
    const side = Math.floor(t / (ring * 2));
    const o = (t % (ring * 2)) - ring;
    const p = [
      { x: o, z: -ring },
      { x: ring, z: o },
      { x: -o, z: ring },
      { x: -ring, z: -o },
    ][side];
    cands.push(p);
  }
  // also try a slightly inner ring for gaps
  const out: { x: number; z: number; yaw: number }[] = [];
  // the kart spawns facing the centre: keep the first 9 m of that line clear so nobody starts nose-first in a wall
  const aheadClear = (p: { x: number; z: number }) => {
    const len = Math.hypot(p.x, p.z) || 1;
    for (let t = 1; t <= 9; t += 0.5) if (clearance(boxes, p.x - (p.x / len) * t, p.z - (p.z / len) * t) < 1.4) return false;
    return true;
  };
  const tryRing = (list: { x: number; z: number }[], sep: number, strict = true) => {
    for (const p of list) {
      if (out.length >= count) break;
      if (clearance(boxes, p.x, p.z) < minClear) continue;
      if (strict && !aheadClear(p)) continue;
      if (out.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < sep)) continue;
      out.push({ x: p.x, z: p.z, yaw: Math.atan2(-p.x, -p.z) });
    }
  };
  tryRing(cands, minSep * 1.6);
  tryRing(cands, minSep);
  if (out.length < count) tryRing(cands.map((p) => ({ x: p.x * 0.7, z: p.z * 0.7 })), minSep);
  if (out.length < count) tryRing(cands, minSep * 0.8, false);
  return out;
}

// ---------- shipping containers ----------
export const CONTAINER_L = 12.19;
export const CONTAINER_W = 2.44;
export const CONTAINER_H = 2.59;

/** Corrugated container body (long axis = X), centred at origin. UVs in 3 m tiles. */
export function containerGeo(L = CONTAINER_L, W = CONTAINER_W, H = CONTAINER_H) {
  const l = L - 0.1, h = H - 0.1, w = W - 0.06;
  const parts: THREE.BufferGeometry[] = [];
  const corr = (len: number, n: number, amp: number) => {
    const g = new THREE.PlaneGeometry(len, h, n, 1);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const k = Math.round(((pos.getX(i) + len / 2) / len) * n);
      pos.setZ(i, k % 2 === 0 ? 0 : amp);
    }
    g.computeVertexNormals();
    return g;
  };
  for (const s of [1, -1]) {
    const side = corr(l, 36, 0.05);
    side.rotateY(s > 0 ? 0 : Math.PI);
    side.translate(0, 0, s * w / 2);
    parts.push(side);
    const end = corr(w, 6, 0.04);
    end.rotateY(s * Math.PI / 2);
    end.translate(s * l / 2, 0, 0);
    parts.push(end);
    const top = new THREE.PlaneGeometry(l, w);
    top.rotateX(-s * Math.PI / 2);
    top.translate(0, s * h / 2, 0);
    parts.push(top);
  }
  const geo = mergeGeometries(parts.map((p) => p.toNonIndexed()), false)!;
  boxUV(geo, 3);
  return geo;
}

/** Corner posts + top/bottom rails of a container (slightly proud of the body). */
export function containerFrameGeo(L = CONTAINER_L, W = CONTAINER_W, H = CONTAINER_H) {
  const parts: THREE.BufferGeometry[] = [];
  const t = 0.16;
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const p = boxGeo(t, H, t, 1);
      p.translate(sx * (L / 2 - t / 2), 0, sz * (W / 2 - t / 2));
      parts.push(p);
    }
  for (const y of [-1, 1])
    for (const sz of [-1, 1]) {
      const r = boxGeo(L, t, t, 1);
      r.translate(0, y * (H / 2 - t / 2), sz * (W / 2 - t / 2));
      parts.push(r);
    }
  for (const y of [-1, 1])
    for (const sx of [-1, 1]) {
      const r = boxGeo(t, t, W, 1);
      r.translate(sx * (L / 2 - t / 2), y * (H / 2 - t / 2), 0);
      parts.push(r);
    }
  // door bars on +X end
  for (const z of [-0.75, -0.35, 0.35, 0.75]) {
    const r = boxGeo(0.06, H - 0.3, 0.06, 1);
    r.translate(L / 2 + 0.01, 0, z);
    parts.push(r);
  }
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()), false)!;
  return g;
}

// ---------- water ----------
/** Animated sea: two scrolling samples of a procedural normal map. Set material.userData.uTime.value each frame. */
export function makeWaterMaterial(color: THREE.ColorRepresentation = 0x0f3a48) {
  const nrm = normalTex(256, (u, v) => {
    const T = Math.PI * 2;
    let h = 0;
    h += Math.sin(T * (3 * u + 2 * v)) * 0.35;
    h += Math.sin(T * (-2 * u + 5 * v) + 1.3) * 0.25;
    h += Math.sin(T * (7 * u - 3 * v) + 0.4) * 0.12;
    h += (fbm(u * 8, v * 8, 0, 4, 5, 8) - 0.5) * 1.2;
    return h;
  }, 6);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.06, metalness: 0.0, normalMap: nrm, envMapIntensity: 1.1 });
  m.normalScale.setScalar(0.55);
  const uTime = { value: 0 };
  m.userData.uTime = uTime;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.fragmentShader = 'uniform float uTime;\n' + sh.fragmentShader.replace(
      'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
      `vec3 mapN = texture2D( normalMap, vNormalMapUv + uTime * vec2(0.021, 0.013) ).xyz
                 + texture2D( normalMap, vNormalMapUv * 1.63 + vec2(0.37, 0.11) + uTime * vec2(-0.017, 0.024) ).xyz - 1.0;`,
    );
  };
  m.customProgramCacheKey = () => 'blastkart-water';
  return m;
}

/** Soft dark blotch (oil / tyre stain), transparent. */
export function stainTex(tint = '30,26,22') {
  return canvasTex(256, 256, (g) => {
    const r = rng(77);
    g.clearRect(0, 0, 256, 256);
    for (let i = 0; i < 26; i++) {
      const x = 128 + (r() - 0.5) * 120, y = 128 + (r() - 0.5) * 120, rad = 20 + r() * 60;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, `rgba(${tint},${0.12 + r() * 0.12})`);
      grd.addColorStop(1, `rgba(${tint},0)`);
      g.fillStyle = grd;
      g.fillRect(0, 0, 256, 256);
    }
  });
}

/** 2x4 atlas of painted ground text; returns a transparent decal material. Cell i: u=(i%2)/2, v from top. */
export function decalAtlas(labels: string[], color = 'rgba(240,238,230,0.92)') {
  const tex = canvasTex(1024, 512, (g) => {
    g.clearRect(0, 0, 1024, 512);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    labels.slice(0, 8).forEach((s, i) => {
      const cx = (i % 2) * 512 + 256, cy = Math.floor(i / 2) * 128 + 64;
      g.font = 'italic 900 100px "Saira Extra Condensed", Impact, sans-serif';
      g.fillStyle = color;
      g.fillText(s, cx, cy, 480);
    });
    // wear
    g.globalCompositeOperation = 'destination-out';
    const r = rng(3);
    for (let i = 0; i < 2500; i++) {
      g.fillStyle = `rgba(0,0,0,${r() * 0.6})`;
      g.fillRect(r() * 1024, r() * 512, 1 + r() * 4, 1 + r() * 3);
    }
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
}

// ---------- container liveries (atlas, one row per livery) ----------
export interface Livery { base: string; text: string; brand: string; code: string; stripe?: string }
export const LIVERIES: Livery[] = [
  { base: '#b8322a', text: '#ffffff', brand: 'MERIDIAN', code: 'MRDU 482915 3' },
  { base: '#1f5aa6', text: '#ffffff', brand: 'BLUEFIN LINES', code: 'BFLU 207734 1' },
  { base: '#2f8a4c', text: '#f4f1e6', brand: 'HALCYON', code: 'HLCU 553016 8', stripe: '#f2c230' },
  { base: '#e3a51b', text: '#1d1d1d', brand: 'SALTMERE', code: 'SLMU 900417 5' },
  { base: '#e0661f', text: '#ffffff', brand: 'CORVA', code: 'CRVU 118263 0' },
  { base: '#1e8f95', text: '#ffffff', brand: 'KESTREL', code: 'KSTU 734450 2' },
  { base: '#e9e8e2', text: '#1f3e7a', brand: 'POLARIS REEFER', code: 'PLRU 640021 7', stripe: '#1f3e7a' },
  { base: '#7c2734', text: '#f1e9da', brand: 'OCTAVA', code: 'OCTU 371188 9' },
];

/** 1024x2048 atlas: row i (height 256) = livery i side panel. Left 12% of the row is plain paint (ends/top). */
export function liveryAtlas() {
  const W = 1024, H = 2048, RH = 256;
  return canvasTex(W, H, (g) => {
    const r = rng(31);
    LIVERIES.forEach((L, i) => {
      const y0 = i * RH;
      g.fillStyle = L.base;
      g.fillRect(0, y0, W, RH);
      // corrugation shading
      for (let x = 0; x < W; x += 16) {
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(x, y0, 5, RH);
        g.fillStyle = 'rgba(0,0,0,0.08)';
        g.fillRect(x + 9, y0, 5, RH);
      }
      if (L.stripe) {
        g.fillStyle = L.stripe;
        g.fillRect(140, y0 + RH * 0.72, W - 160, RH * 0.07);
      }
      // brand (texture is stretched ~1.7x horizontally on the side, so draw it condensed)
      g.save();
      g.translate(W * 0.56, y0 + RH * 0.42);
      g.scale(0.6, 1);
      g.font = 'italic 900 130px "Saira Extra Condensed", Impact, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = L.text;
      g.fillText(L.brand, 0, 0, W * 1.25);
      g.restore();
      // ID code top right + small markings
      g.save();
      g.translate(W - 30, y0 + 34);
      g.scale(0.6, 1);
      g.font = '700 30px Arial, sans-serif';
      g.textAlign = 'right';
      g.fillStyle = L.text;
      g.fillText(L.code, 0, 0);
      g.fillText('45G1', 0, 34);
      g.restore();
      // weathering: rust streaks, dirt at the bottom, scuffs on edges
      for (let k = 0; k < 90; k++) {
        const x = r() * W, len = 20 + r() * 120;
        const grd = g.createLinearGradient(0, y0 + 10, 0, y0 + 10 + len);
        grd.addColorStop(0, `rgba(110,55,25,${0.15 + r() * 0.25})`);
        grd.addColorStop(1, 'rgba(110,55,25,0)');
        g.fillStyle = grd;
        g.fillRect(x, y0 + 4, 2 + r() * 3, len);
      }
      const dirt = g.createLinearGradient(0, y0 + RH * 0.65, 0, y0 + RH);
      dirt.addColorStop(0, 'rgba(60,45,30,0)');
      dirt.addColorStop(1, 'rgba(60,45,30,0.45)');
      g.fillStyle = dirt;
      g.fillRect(0, y0 + RH * 0.65, W, RH * 0.35);
      for (let k = 0; k < 140; k++) {
        g.fillStyle = r() < 0.5 ? `rgba(255,255,255,${r() * 0.12})` : `rgba(90,50,25,${r() * 0.35})`;
        g.fillRect(r() * W, y0 + r() * RH, 2 + r() * 14, 1 + r() * 5);
      }
    });
  });
}

/** Container body with per-face 0..1 UVs (sides show full livery panel, ends/top sample the plain strip). */
export function liveryContainerGeo(L = CONTAINER_L, W = CONTAINER_W, H = CONTAINER_H) {
  const g = containerGeo(L, W, H);
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
    const v = THREE.MathUtils.clamp(y / H + 0.5, 0, 1);
    if (Math.abs(ny) > 0.7) uv.setXY(i, 0.02 + ((x / L + 0.5) * 0.08), 0.1 + (z / W + 0.5) * 0.8);
    else if (Math.abs(nz) >= Math.abs(nx)) uv.setXY(i, nz > 0 ? x / L + 0.5 : 0.5 - x / L, v);
    else uv.setXY(i, 0.02 + (nx > 0 ? 0.5 - z / W : z / W + 0.5) * 0.09, v);
  }
  return g;
}

/** Material that picks an atlas row per instance via the `aLivery` instanced attribute. */
export function liveryMaterial(atlas: THREE.Texture, rows = LIVERIES.length) {
  const m = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.55, metalness: 0.35 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = 'attribute float aLivery;\n' + sh.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
       vMapUv.y = (vMapUv.y + ${rows.toFixed(1)} - 1.0 - aLivery) / ${rows.toFixed(1)};`,
    );
  };
  m.customProgramCacheKey = () => 'blastkart-livery';
  return m;
}

/** Red/white or yellow/black chevron texture (horizontal arrows). */
export function chevronTex(a = '#c8281e', b2 = '#f2efe8') {
  return canvasTex(128, 64, (g) => {
    g.fillStyle = b2;
    g.fillRect(0, 0, 128, 64);
    g.fillStyle = a;
    for (let x = -64; x < 192; x += 32) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 16, 0);
      g.lineTo(x + 32, 32);
      g.lineTo(x + 16, 64);
      g.lineTo(x, 64);
      g.lineTo(x + 16, 32);
      g.fill();
    }
    const r = rng(12);
    for (let i = 0; i < 120; i++) {
      g.fillStyle = `rgba(70,60,50,${r() * 0.25})`;
      g.fillRect(r() * 128, r() * 64, 1 + r() * 4, 1 + r() * 3);
    }
  });
}

/** Painted, worn block material: chevrons/stripes over concrete-like grain. */
export function paintedMat(tex: THREE.Texture, aniso: number, rough = 0.7) {
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: rough, normalMap: fileTex('concrete_floor_worn_001', 'nor_gl', false, aniso) });
  m.normalScale.setScalar(0.8);
  return m;
}

/** Diagonal hatch for painted ground zones (transparent background). */
export function hatchTex(color: string) {
  return canvasTex(128, 128, (g) => {
    g.clearRect(0, 0, 128, 128);
    g.strokeStyle = color;
    g.lineWidth = 18;
    for (let x = -128; x < 256; x += 48) {
      g.beginPath();
      g.moveTo(x, 128);
      g.lineTo(x + 128, 0);
      g.stroke();
    }
    g.globalCompositeOperation = 'destination-out';
    const r = rng(8);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(0,0,0,${r() * 0.7})`;
      g.fillRect(r() * 128, r() * 128, 1 + r() * 3, 1 + r() * 3);
    }
  });
}
