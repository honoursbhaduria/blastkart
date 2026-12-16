import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Box } from '../arena';

/* ------------------------------------------------------------------ textures */

const loader = new THREE.TextureLoader();
const srcCache = new Map<string, THREE.Texture>();
/** clones made while their image was still loading: flagged for upload once it arrives */
const waiting = new Map<string, THREE.Texture[]>();

/** Loads (and caches) a texture; every call returns a clone sharing the same image source. */
export function loadTex(url: string, srgb: boolean, repeat: [number, number] = [1, 1], aniso = 8) {
  let base = srcCache.get(url);
  if (!base) {
    base = loader.load(
      url,
      () => {
        for (const c of waiting.get(url) ?? []) c.needsUpdate = true;
        waiting.delete(url);
      },
      undefined,
      () => waiting.delete(url),
    );
    srcCache.set(url, base);
  }
  const t = base.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = aniso;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (!t.image) {
    // Texture.copy() always flags needsUpdate: with no image yet the renderer warned "Texture marked for update but
    // no image data found" every frame until the load finished. Hold the clone back and flag it from onLoad instead
    // (the loader only re-flags the base texture).
    t.version = 0;
    let list = waiting.get(url);
    if (!list) waiting.set(url, (list = []));
    list.push(t);
  }
  return t;
}

export type PbrSet = 'asphalt_02' | 'concrete_floor_worn_001' | 'rusty_metal_02';

export interface PbrOpts {
  repeat?: number | [number, number];
  aniso?: number;
  color?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  normalScale?: number;
  envMap?: THREE.Texture | null;
  envMapIntensity?: number;
}

/** PBR material from the /assets/tex sets. UVs are expected in "tiles" (see worldUV). */
export function pbr(name: PbrSet, o: PbrOpts = {}) {
  const r: [number, number] = typeof o.repeat === 'number' ? [o.repeat, o.repeat] : o.repeat ?? [1, 1];
  const a = o.aniso ?? 8;
  const m = new THREE.MeshStandardMaterial({
    map: loadTex(`/assets/tex/${name}_diff_1k.jpg`, true, r, a),
    normalMap: loadTex(`/assets/tex/${name}_nor_gl_1k.jpg`, false, r, a),
    roughnessMap: loadTex(`/assets/tex/${name}_rough_1k.jpg`, false, r, a),
    roughness: o.roughness ?? 1,
    metalness: o.metalness ?? 0,
    color: o.color ?? 0xffffff,
  });
  if (o.normalScale !== undefined) m.normalScale.set(o.normalScale, o.normalScale);
  if (o.envMap) m.envMap = o.envMap;
  if (o.envMapIntensity !== undefined) m.envMapIntensity = o.envMapIntensity;
  return m;
}

/** Canvas texture helper. */
export function canvasTex(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
  o: { srgb?: boolean; repeat?: [number, number]; aniso?: number; wrap?: boolean } = {},
) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  if (o.wrap !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (o.repeat) t.repeat.set(o.repeat[0], o.repeat[1]);
  t.anisotropy = o.aniso ?? 8;
  t.colorSpace = o.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  return t;
}

/** Deterministic PRNG so maps look identical for every client. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Speckle/blotch noise painted on a canvas (cheap fake fBm). */
export function paintNoise(g: CanvasRenderingContext2D, w: number, h: number, rand: () => number, colors: string[], count: number, rMin: number, rMax: number, alpha = 0.25) {
  g.save();
  for (let i = 0; i < count; i++) {
    g.globalAlpha = alpha * (0.3 + rand() * 0.7);
    g.fillStyle = colors[Math.floor(rand() * colors.length)];
    const r = rMin + rand() * (rMax - rMin);
    const x = rand() * w;
    const y = rand() * h;
    // draw wrapped so the texture tiles
    for (const ox of [-w, 0, w])
      for (const oy of [-h, 0, h]) {
        if (x + ox + r < 0 || x + ox - r > w || y + oy + r < 0 || y + oy - r > h) continue;
        g.beginPath();
        g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        g.fill();
      }
  }
  g.restore();
}

/* ------------------------------------------------------------------ geometry */

/** Planar-projects UVs by face normal so textures keep real-world scale (metersPerTile). Works on any geometry. */
export function worldUV(geo: THREE.BufferGeometry, metersPerTile: number) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  let uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) {
    uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    geo.setAttribute('uv', uv);
  }
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (nx >= nz) {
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

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export function xform(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.clone().compose(_p, _q, _s);
}

interface Bucket {
  mat: THREE.Material;
  cast: boolean;
  receive: boolean;
  geos: THREE.BufferGeometry[];
}

/**
 * Collects static geometry per material and merges it into one mesh per (material, shadow flags).
 * Keeps draw calls low no matter how many parts a map is built from.
 */
export class Batcher {
  private buckets = new Map<string, Bucket>();

  add(geo: THREE.BufferGeometry, mat: THREE.Material, matrix?: THREE.Matrix4, o: { cast?: boolean; receive?: boolean; uv?: number } = {}) {
    let g = geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (g.index) g = g.toNonIndexed();
    if (o.uv) worldUV(g, o.uv);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.morphAttributes = {};
    g.clearGroups();
    const cast = o.cast ?? false;
    const receive = o.receive ?? true;
    const key = `${mat.uuid}|${cast}|${receive}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { mat, cast, receive, geos: [] };
      this.buckets.set(key, b);
    }
    b.geos.push(g);
  }

  /** Axis-aligned (optionally Y-rotated) box centred at (x, y, z). */
  box(
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    o: { ry?: number; rx?: number; rz?: number; cast?: boolean; receive?: boolean; uv?: number; luv?: number; pre?: THREE.Matrix4 } = {},
  ) {
    if (o.luv) {
      // local-space UVs (texture follows the box when rotated)
      const g = worldUV(new THREE.BoxGeometry(sx, sy, sz), o.luv);
      const m = xform(x, y, z, o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
      this.add(g, mat, o.pre ? o.pre.clone().multiply(m) : m, { cast: o.cast, receive: o.receive });
      g.dispose();
      return;
    }
    const m = xform(x, y, z, o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, sx, sy, sz);
    this.add(BOX, mat, o.pre ? o.pre.clone().multiply(m) : m, o);
  }

  flush(group: THREE.Group) {
    const out: THREE.Mesh[] = [];
    for (const b of this.buckets.values()) {
      const merged = mergeGeometries(b.geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      out.push(mesh);
      for (const g of b.geos) g.dispose();
    }
    this.buckets.clear();
    return out;
  }
}

export const BOX = new THREE.BoxGeometry(1, 1, 1);

/** Pushes an axis-aligned collision box centred at (x, z). */
export function solid(boxes: Box[], x: number, z: number, sx: number, sz: number) {
  boxes.push({ minX: x - sx / 2, maxX: x + sx / 2, minZ: z - sz / 2, maxZ: z + sz / 2 });
}

/** Rotates (x, z) by k quarter turns around the origin (for 4-way symmetric layouts). */
export function rot4(x: number, z: number, k: number): [number, number] {
  let a = x;
  let b = z;
  for (let i = 0; i < ((k % 4) + 4) % 4; i++) {
    const t = a;
    a = b;
    b = -t;
  }
  return [a, b];
}

/** Rotates an AABB (given by centre/size) by k quarter turns. */
export function rot4Box(x: number, z: number, sx: number, sz: number, k: number): [number, number, number, number] {
  const [rx, rz] = rot4(x, z, k);
  return k % 2 === 0 ? [rx, rz, sx, sz] : [rx, rz, sz, sx];
}

/** Yaw that makes a kart at (x, z) face the arena centre (forward = (sin yaw, cos yaw)). */
export function yawToCentre(x: number, z: number) {
  return Math.atan2(-x, -z);
}

/** Large inverted sphere with a painted gradient sky (overrides the HDR backdrop visually). */
export function skyDome(radius: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const tex = canvasTex(2048, 1024, draw, { wrap: false });
  tex.wrapS = THREE.RepeatWrapping;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false, depthTest: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  // The dome must never fall outside the camera's far plane (700): a 900 m dome left a round black hole
  // straight overhead. Keep it centred on the camera and shrunk to fit; depthTest off so it always sits behind.
  const fit = Math.min(1, 600 / radius);
  mesh.onBeforeRender = (_r, _s, cam) => {
    mesh.position.copy(cam.position);
    mesh.scale.setScalar(fit);
    mesh.updateMatrixWorld();
  };
  return mesh;
}

/** Bakes a little light-probe scene into a PMREM env map (used for night maps without an HDR). */
export function bakeEnv(renderer: THREE.WebGLRenderer, fill: (scene: THREE.Scene) => void) {
  const scene = new THREE.Scene();
  fill(scene);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, 0.03);
  pm.dispose();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
  });
  return rt.texture;
}

/** Soft round puff texture for smoke / glow sprites. */
export function puffTexture(inner: string, outer: string) {
  return canvasTex(
    128,
    128,
    (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, inner);
      gr.addColorStop(1, outer);
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    },
    { wrap: false },
  );
}

/** Extruded jersey-barrier profile (base width w, height h) running along X, length L, centred. */
export function jerseyGeometry(L: number, w = 1.0, h = 1.1) {
  const s = new THREE.Shape();
  const top = w * 0.26;
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, 0.08);
  s.lineTo(w * 0.34, 0.32);
  s.lineTo(top, h);
  s.lineTo(-top, h);
  s.lineTo(-w * 0.34, 0.32);
  s.lineTo(-w / 2, 0.08);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: L, bevelEnabled: false });
  g.translate(0, 0, -L / 2);
  g.rotateY(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/**
 * Painted barrier texture for worldUV mapping: vertical colour panels (c1/c2 alternating, one tile = 2 panels),
 * chipped paint showing concrete, grime at the base (bottom of the tile = ground level when v starts at y=0).
 * heightFrac: fraction of the tile height that the barrier occupies (grime/edge are drawn inside it).
 */
export function paintedBarrierTex(c1: string, c2: string, seed: number, heightFrac = 0.25, diagonal = false) {
  const r = rng(seed);
  return canvasTex(512, 512, (g, w, h) => {
    if (diagonal) {
      g.fillStyle = c1;
      g.fillRect(0, 0, w, h);
      g.fillStyle = c2;
      const s = w / 4;
      for (let i = -8; i < 8; i++) {
        g.beginPath();
        g.moveTo(i * s * 2, h);
        g.lineTo(i * s * 2 + h, 0);
        g.lineTo(i * s * 2 + h + s, 0);
        g.lineTo(i * s * 2 + s, h);
        g.fill();
      }
    } else {
      g.fillStyle = c1;
      g.fillRect(0, 0, w / 2, h);
      g.fillStyle = c2;
      g.fillRect(w / 2, 0, w / 2, h);
    }
    // chipped paint (concrete showing through)
    paintNoise(g, w, h, r, ['#8d8a84', '#6f6c67', '#a19d96'], 260, 1, 5, 0.55);
    // scuffs / tyre rubber
    g.strokeStyle = 'rgba(15,15,15,0.35)';
    for (let i = 0; i < 26; i++) {
      g.lineWidth = 1 + r() * 3;
      const y = h - r() * h * heightFrac * 0.7;
      const x = r() * w;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 20 + r() * 90, y + (r() - 0.5) * 6);
      g.stroke();
    }
    // base grime
    const gh = h * heightFrac * 0.35;
    const gr = g.createLinearGradient(0, h - gh, 0, h);
    gr.addColorStop(0, 'rgba(30,25,20,0)');
    gr.addColorStop(1, 'rgba(30,25,20,0.65)');
    g.fillStyle = gr;
    g.fillRect(0, h - gh, w, gh);
    // general dirt
    paintNoise(g, w, h, r, ['#2a2420', '#3a3028'], 120, 4, 22, 0.12);
  });
}

/** Square diagonal hazard chevrons (two colours) with wear, tiles seamlessly for worldUV. */
export function chevronTex(c1: string, c2: string, seed: number) {
  const r = rng(seed);
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = c1;
    g.fillRect(0, 0, w, h);
    g.fillStyle = c2;
    const s = w / 4;
    for (let i = -4; i < 4; i++) {
      g.beginPath();
      g.moveTo(i * s * 2, h);
      g.lineTo(i * s * 2 + h, 0);
      g.lineTo(i * s * 2 + h + s, 0);
      g.lineTo(i * s * 2 + s, h);
      g.fill();
    }
    paintNoise(g, w, h, r, ['#55524c', '#3a3732'], 120, 1, 4, 0.5);
    paintNoise(g, w, h, r, ['#2a2420'], 40, 4, 16, 0.12);
  });
}

/** Printed banner (e.g. a sponsor belt on a tyre wall). */
export function bannerTex(text: string, bg: string, fg: string, accent: string, w = 1024, h = 96) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = accent;
    g.fillRect(0, 0, w, h * 0.1);
    g.fillRect(0, h * 0.9, w, h * 0.1);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 ${h * 0.55}px Arial Black, Arial, sans-serif`;
    g.fillText(text, w / 4, h / 2, w / 2 - 30);
    g.fillText(text, (w * 3) / 4, h / 2, w / 2 - 30);
    const r = rng(text.length * 31);
    paintNoise(g, w, h, r, ['#000', '#555'], 90, 1, 6, 0.15);
  });
}

/** Ribbed shipping-container body (L along X). Keeps per-face 0..1 UVs so a livery texture fills each side. */
export function containerGeometry(L: number, W: number, H: number) {
  const geo = new THREE.BoxGeometry(L, H, W, 40, 1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (Math.abs(Math.abs(z) - W / 2) < 1e-3 && Math.abs(Math.abs(x) - L / 2) > 1e-3) {
      pos.setZ(i, z + Math.sign(z) * 0.035 * Math.sign(Math.sin((x / L) * 40 * Math.PI)));
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** Container livery: paint colour, big operator name, owner code, rust streaks and dents. */
export function containerLivery(bg: string, fg: string, name: string, code: string, seed: number) {
  const r = rng(seed);
  return canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += w / 40) {
      const gr = g.createLinearGradient(x, 0, x + w / 40, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.18)');
      gr.addColorStop(0.5, 'rgba(255,255,255,0.08)');
      gr.addColorStop(1, 'rgba(0,0,0,0.18)');
      g.fillStyle = gr;
      g.fillRect(x, 0, w / 40, h);
    }
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 92px Arial Black, Arial, sans-serif';
    g.fillText(name, w / 2, h * 0.46, w * 0.8);
    g.font = 'bold 22px monospace';
    g.textAlign = 'left';
    g.fillText(code, 30, 34);
    g.fillText('MAX GROSS 30480 KG', 30, h - 30);
    // rust streaks + edge wear
    for (let i = 0; i < 70; i++) {
      const x = r() * w;
      const y = r() * h * 0.5;
      const len = 20 + r() * 120;
      const gr = g.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, `rgba(110,50,15,${0.3 + r() * 0.4})`);
      gr.addColorStop(1, 'rgba(110,50,15,0)');
      g.fillStyle = gr;
      g.fillRect(x, y, 2 + r() * 4, len);
    }
    g.fillStyle = 'rgba(90,45,20,0.6)';
    g.fillRect(0, 0, w, 6);
    g.fillRect(0, h - 8, w, 8);
    paintNoise(g, w, h, r, ['#5a3015', '#2a2a2a'], 160, 1, 6, 0.3);
  });
}
