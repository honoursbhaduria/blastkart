// Runtime side of the model-import pipeline (dev/model-import/import.mjs -> public/models/**.glb + importedModels.ts).
// GLBs load lazily (GLTFLoader + meshopt decoder are dynamic imports, so the main bundle doesn't grow) and are cached:
// every kart / helmet / driver using a model shares its geometry; paintable materials are cloned once per colour.
import * as THREE from 'three';
import type { KartLook } from './kart';
import { BODIES, bodyOfShopId } from './cosmetics';
import { IMPORTED_DRIVERS, IMPORTED_HELMETS, IMPORTED_KARTS, type ImportedBase, type ImportedDriver, type ImportedKart } from './importedModels';

type Clone = (o: THREE.Object3D) => THREE.Object3D;
let libs: Promise<{ load(url: string): Promise<THREE.Group>; clone: Clone }> | null = null;
function getLibs() {
  return (libs ??= (async () => {
    const [{ GLTFLoader }, { MeshoptDecoder }, SU] = await Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/libs/meshopt_decoder.module.js'),
      import('three/examples/jsm/utils/SkeletonUtils.js'),
    ]);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    cloneFn = SU.clone as Clone;
    return { load: async (url: string) => (await loader.loadAsync(url)).scene, clone: cloneFn };
  })());
}
let cloneFn: Clone | null = null;

const scenes = new Map<string, THREE.Group>();
const loading = new Map<string, Promise<THREE.Group | null>>();
const failed = new Set<string>();

const url = (file: string) => `${import.meta.env?.BASE_URL ?? '/'}${file}`;

/** Loads (once) and caches a model file from public/. Resolves null if it fails (callers fall back to procedural). */
export function loadModel(file: string): Promise<THREE.Group | null> {
  const hit = scenes.get(file);
  if (hit) return Promise.resolve(hit);
  let p = loading.get(file);
  if (!p) {
    p = getLibs()
      .then((l) => l.load(url(file)))
      .then((s) => {
        s.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = true;
            m.receiveShadow = true;
            if ((m as unknown as THREE.SkinnedMesh).isSkinnedMesh) m.frustumCulled = false;
          }
        });
        scenes.set(file, s);
        return s;
      })
      .catch((e) => {
        console.warn(`[models] failed to load ${file}`, e);
        failed.add(file);
        return null;
      });
    loading.set(file, p);
  }
  return p;
}

/** Cached scene clone (skinned meshes get their own skeleton), or null when not loaded yet. */
export function cloneModel(file: string): THREE.Object3D | null {
  const s = scenes.get(file);
  if (!s || !cloneFn) return null;
  return cloneFn(s);
}

export const importedKartOf = (body: number): ImportedKart | undefined => {
  const id = BODIES[body]?.imported;
  return id ? IMPORTED_KARTS.find((k) => k.id === id) : undefined;
};
export const importedHelmetOf = (design: string | undefined) => (design ? IMPORTED_HELMETS.find((h) => h.id === design) : undefined);
export const importedDriverOf = (id: string | undefined): ImportedDriver | undefined => (id ? IMPORTED_DRIVERS.find((d) => d.id === id && d.inKart) : undefined);

/** Body index of a look, honouring look.kartBody (an imported kart id set by shop/inventory previews). */
export function bodyOfLook(look: KartLook): number {
  if (look.kartBody) {
    const i = bodyOfShopId(look.kartBody);
    if (i >= 0) return i;
  }
  return look.body;
}

function filesFor(look: KartLook) {
  const out: string[] = [];
  const add = (m: ImportedBase | undefined) => m && !failed.has(m.file) && out.push(m.file);
  add(importedKartOf(bodyOfLook(look)));
  add(importedHelmetOf(look.helmetDesign));
  add(importedDriverOf(look.driverModel));
  return out;
}

/** Null when every imported model this look needs is ready (or none is needed); else a promise that settles when they are. */
export function importedPending(look: KartLook): Promise<void> | null {
  const need = filesFor(look).filter((f) => !scenes.has(f));
  if (!need.length && (cloneFn || !filesFor(look).length)) return null;
  return Promise.all(filesFor(look).map(loadModel)).then(() => undefined);
}
/** Resolves when the look's imported models are loaded (immediately for procedural looks). */
export function importedReady(look: KartLook): Promise<void> {
  return importedPending(look) ?? Promise.resolve();
}

// ------------------------------------------------------------------ paint

const tinted = new Map<string, THREE.Material>();
/** Recolours the materials named in `paintable` (cached per model + material + colour). */
export function applyPaint(root: THREE.Object3D, key: string, paintable: string[], color: THREE.Color, finish?: { metalness: number; roughness: number }) {
  if (!paintable.length) return;
  const set = new Set(paintable);
  const hex = color.getHexString();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const swap = (mat: THREE.Material) => {
      if (!set.has(mat.name)) return mat;
      const k = `${key}|${mat.name}|${hex}|${finish?.metalness ?? ''}|${finish?.roughness ?? ''}`;
      let t = tinted.get(k);
      if (!t) {
        const c = mat.clone() as THREE.MeshStandardMaterial;
        // a textured base keeps its detail: tint multiplies it
        c.color?.copy(color);
        if (finish && 'metalness' in c) {
          c.metalness = finish.metalness;
          c.roughness = finish.roughness;
        }
        t = c;
        tinted.set(k, t);
      }
      return t;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
}

/** Attaches a clone of `file` to `parent` now if cached, else when it loads; `setup` runs once it is parented. */
export function attachModel(file: string, parent: THREE.Object3D, setup: (o: THREE.Object3D) => void) {
  const now = cloneModel(file);
  if (now) {
    parent.add(now);
    setup(now);
    return;
  }
  loadModel(file).then((s) => {
    const o = s && cloneModel(file);
    if (!o) return;
    parent.add(o);
    setup(o);
  });
}
