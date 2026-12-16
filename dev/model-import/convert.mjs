// FBX / OBJ(+MTL) / STL -> GLB in node, using three's own loaders behind a minimal browser shim.
// Textures are not decoded here: loaders get stub textures that remember their source path; the
// importer re-attaches the original image files to the glTF document afterwards (see attachTextures).
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

// ------------------------------------------------------------------ shim
globalThis.self ??= globalThis;
globalThis.window ??= globalThis;
const blobs = new Map();
let blobN = 0;
URL.createObjectURL = (blob) => {
  const id = `blob:bk-${++blobN}`;
  blobs.set(id, blob);
  return id;
};
URL.revokeObjectURL = () => {};
globalThis.FileReader = class {
  readAsArrayBuffer(b) {
    b.arrayBuffer().then((r) => {
      this.result = r;
      this.onload?.({ target: this });
      this.onloadend?.({ target: this });
    });
  }
  readAsDataURL(b) {
    b.arrayBuffer().then((r) => {
      this.result = `data:${b.type || 'application/octet-stream'};base64,${Buffer.from(r).toString('base64')}`;
      this.onload?.({ target: this });
      this.onloadend?.({ target: this });
    });
  }
};
function stubTexture(url) {
  const t = new THREE.Texture();
  t.userData.src = url;
  t.name = String(url).split(/[\\/]/).pop();
  return t;
}
const stubLoader = {
  path: '',
  setPath(p) {
    this.path = p;
    return this;
  },
  setCrossOrigin() {
    return this;
  },
  load(url, onLoad) {
    const t = stubTexture(url.startsWith('blob:') ? url : this.path + url);
    if (onLoad) setTimeout(() => onLoad(t));
    return t;
  },
};
THREE.TextureLoader.prototype.load = function (url, onLoad) {
  return stubLoader.load.call({ path: this.path ?? '' }, url, onLoad);
};
THREE.DefaultLoadingManager.addHandler(/\.(tga|dds|psd|tif|tiff|bmp|exr|hdr)$/i, stubLoader);

/** Resolves a texture reference from a model file (relative, absolute Windows path, or embedded blob). */
export async function textureBytes(src, dir) {
  if (!src) return null;
  if (src.startsWith('blob:')) {
    const b = blobs.get(src);
    return b ? { bytes: Buffer.from(await b.arrayBuffer()), name: `embedded-${src.slice(8)}.${(b.type || 'image/png').split('/')[1]}` } : null;
  }
  const base = src.split(/[\\/]/).pop();
  const direct = path.isAbsolute(src) ? src : path.join(dir, src);
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return { bytes: fs.readFileSync(direct), name: base };
  // search the whole model folder by file name (exports often carry absolute paths from the author's disk)
  const want = base.toLowerCase();
  const stem = want.replace(/\.[^.]+$/, '');
  let hit = null;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.toLowerCase() === want) hit = f;
      else if (!hit && e.name.toLowerCase().replace(/\.[^.]+$/, '') === stem && /\.(png|jpe?g|webp)$/i.test(e.name)) hit = f;
    }
  };
  walk(dir);
  return hit ? { bytes: fs.readFileSync(hit), name: path.basename(hit) } : null;
}

const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];

/** Loads FBX / OBJ / STL into a three scene; returns { scene, textures: Map<materialName, {slot: src}> }. */
export async function loadThree(file) {
  const ext = path.extname(file).toLowerCase();
  const dir = path.dirname(file);
  let scene;
  if (ext === '.fbx') {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    const buf = fs.readFileSync(file);
    scene = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), dir + path.sep);
  } else if (ext === '.obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    const { MTLLoader } = await import('three/examples/jsm/loaders/MTLLoader.js');
    const text = fs.readFileSync(file, 'utf8');
    const loader = new OBJLoader();
    const lib = /^mtllib\s+(.+)$/m.exec(text)?.[1]?.trim();
    const mtlFile = lib && [path.join(dir, lib), ...fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.mtl')).map((f) => path.join(dir, f))].find((f) => fs.existsSync(f));
    if (mtlFile) {
      const mats = new MTLLoader().parse(fs.readFileSync(mtlFile, 'utf8'), dir + path.sep);
      mats.preload();
      loader.setMaterials(mats);
    }
    scene = loader.parse(text);
  } else if (ext === '.stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const buf = fs.readFileSync(file);
    const geo = new STLLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const mat = new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.6 });
    mat.name = 'Body';
    scene = new THREE.Group();
    const m = new THREE.Mesh(geo, mat);
    m.name = path.basename(file, ext);
    scene.add(m);
  } else throw new Error(`unsupported format ${ext}`);

  // three materials -> plain PBR with unique names; remember texture sources per material
  const textures = new Map();
  const seen = new Map();
  const conv = new Map();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const one = (m) => {
      if (conv.has(m)) return conv.get(m);
      let name = (m.name || 'material').trim() || 'material';
      if (seen.has(name)) name = `${name}_${seen.get(name) + 1}`;
      seen.set(name, (seen.get(name) ?? 0) + 1);
      const tex = {};
      for (const s of TEX_SLOTS) if (m[s]?.userData?.src) tex[s] = m[s].userData.src;
      if (m.bumpMap?.userData?.src && !tex.normalMap) tex.bumpMap = m.bumpMap.userData.src;
      if (Object.keys(tex).length) textures.set(name, tex);
      const out = new THREE.MeshStandardMaterial({
        name,
        color: m.color ?? new THREE.Color(1, 1, 1),
        roughness: m.shininess !== undefined ? THREE.MathUtils.clamp(1 - Math.sqrt(m.shininess / 100), 0.15, 0.95) : 0.6,
        metalness: 0.05,
        transparent: !!m.transparent && m.opacity < 1,
        opacity: m.opacity ?? 1,
        side: m.side,
        vertexColors: !!m.vertexColors,
      });
      out.name = name;
      conv.set(m, out);
      return out;
    };
    o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
  });
  return { scene, textures, dir };
}

/** three scene -> GLB bytes (no textures, no animations). */
export async function threeToGlb(scene) {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const res = await new GLTFExporter().parseAsync(scene, { binary: true, animations: [], onlyVisible: false });
  return new Uint8Array(res);
}
