/**
 * Pre-warms a freshly built match behind the loading screen so the first seconds of play never hitch:
 *   models   - every kart's imported GLB parts (kart bodies / helmets / drivers attach when they land)
 *   sky      - the map's HDR sky (applying it later changes every lit shader -> a full recompile mid-flyover)
 *   textures - uploads every texture the scene and the weapon / fx templates use (renderer.initTexture)
 *   shaders  - compiles every program the match will need: the scene, plus hidden stand-ins for weapon,
 *              fx, mode and victory materials that only appear later (renderer.compileAsync, in chunks),
 *              then draws one real frame so shadow / post-processing variants exist too
 * Each stage reports real progress and yields to the browser between slices, so the page keeps painting.
 */
import * as THREE from 'three';
import type { Look } from './render';
import type { Match } from './match';
import { importedPending } from './modelLoader';
import { buildKartMesh } from './kartModel';
import { VictoryAnim } from './victory';

export type WarmStage = 'models' | 'sky' | 'textures' | 'shaders';

export interface WarmReport {
  (stage: WarmStage, frac: number, detail?: string): void;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const yieldTask = () => new Promise<void>((r) => setTimeout(r, 0));
const timeout = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Materials reachable from a system object (its fields, arrays, maps, child objects), depth-limited. */
function collectMaterials(root: unknown, out: Set<THREE.Material>, depth = 3, seen = new Set<unknown>()) {
  if (!root || typeof root !== 'object' || seen.has(root) || depth < 0) return;
  seen.add(root);
  const o = root as Record<string, unknown> & { isMaterial?: boolean; isObject3D?: boolean; isTexture?: boolean; isBufferGeometry?: boolean };
  if (o.isMaterial) {
    out.add(o as unknown as THREE.Material);
    return;
  }
  if (o.isTexture || o.isBufferGeometry || ArrayBuffer.isView(o) || (typeof Node !== 'undefined' && o instanceof Node)) return;
  if (o.isObject3D) {
    (o as unknown as THREE.Object3D).traverse((c) => {
      const m = (c as THREE.Mesh).material;
      if (Array.isArray(m)) m.forEach((x) => out.add(x));
      else if (m) out.add(m);
    });
    return;
  }
  if (Array.isArray(o)) {
    for (let i = 0; i < Math.min(o.length, 256); i++) collectMaterials(o[i], out, depth - 1, seen);
    return;
  }
  if (o instanceof Map) {
    let i = 0;
    for (const v of o.values()) if (i++ < 256) collectMaterials(v, out, depth - 1, seen);
    return;
  }
  if (o instanceof Set || o instanceof WeakMap || typeof o === 'function') return;
  for (const k of Object.keys(o)) collectMaterials(o[k], out, depth - 1, seen);
}

/** A tiny stand-in object for `mat` with the primitive type its shader expects. */
function standIn(mat: THREE.Material, geo: THREE.BufferGeometry): THREE.Object3D {
  const m = mat as THREE.Material & { isPointsMaterial?: boolean; isLineBasicMaterial?: boolean; isSpriteMaterial?: boolean };
  const o = m.isPointsMaterial ? new THREE.Points(geo, mat) : m.isLineBasicMaterial ? new THREE.Line(geo, mat) : m.isSpriteMaterial ? new THREE.Sprite(mat as THREE.SpriteMaterial) : new THREE.Mesh(geo, mat);
  o.frustumCulled = false;
  return o;
}

function measure(name: string, from: string) {
  try {
    performance.measure(name, from);
  } catch {
    /* marks cleared */
  }
}

function texturesOf(mats: Iterable<THREE.Material>, out: Set<THREE.Texture>) {
  for (const mt of mats) {
    for (const v of Object.values(mt)) if (v && (v as THREE.Texture).isTexture) out.add(v as THREE.Texture);
    const u = (mt as THREE.ShaderMaterial).uniforms;
    if (u) for (const k in u) if (u[k]?.value?.isTexture) out.add(u[k].value);
  }
}

function sceneMaterials(root: THREE.Object3D) {
  const s = new Set<THREE.Material>();
  root.traverse((c) => {
    const m = (c as THREE.Mesh).material;
    if (Array.isArray(m)) m.forEach((x) => s.add(x));
    else if (m) s.add(m);
  });
  return s;
}

/**
 * Runs every stage on `m`. `stale()` true aborts early (the player quit / a newer start() superseded this one).
 * The match must not be updated or rendered by the main loop meanwhile (main.ts gates its frame loop).
 */
export async function prewarmMatch(m: Match, look: Look, report: WarmReport, stale: () => boolean, victoryId?: string): Promise<void> {
  const { renderer } = look;
  performance.mark('bk-warm-start');

  // ---- models: imported GLB parts for every kart (procedural looks resolve at once)
  const pend = m.karts.map((k) => importedPending(k.look)).filter((p): p is Promise<void> => !!p);
  if (pend.length) {
    let n = 0;
    report('models', 0, `0 / ${pend.length}`);
    await Promise.race([
      Promise.all(pend.map((p) => p.catch(() => undefined).then(() => report('models', ++n / pend.length, `${n} / ${pend.length}`)))),
      timeout(12000),
    ]);
  }
  report('models', 1);
  if (stale()) return;

  // ---- sky: the HDR environment (applying it later would recompile every lit material)
  report('sky', 0.1);
  await Promise.race([m.envReady.catch(() => undefined), timeout(10000)]);
  report('sky', 1);
  if (stale()) return;
  await frame();

  // ---- stand-ins for materials that only appear mid-match (projectiles, pickups, fx, mode props, victory)
  const warm = new THREE.Group();
  warm.name = 'bk-prewarm';
  const geo = new THREE.BoxGeometry(0.01, 0.01, 0.01);
  const inScene = sceneMaterials(m.scene);
  const extra = new Set<THREE.Material>();
  collectMaterials(m.weapons, extra);
  collectMaterials(m.fx, extra);
  collectMaterials(m.feel, extra);
  collectMaterials(m.runner?.mode, extra);
  for (const mt of extra) if (!inScene.has(mt)) warm.add(standIn(mt, geo));
  // the winner's victory show builds its own props / particles: build one on a throwaway kart so its
  // programs exist (kept hidden, never disposed early: disposing would release the compiled programs)
  if (victoryId) {
    try {
      const km = buildKartMesh(m.player.look);
      km.root.position.set(0, -400, 0);
      const holder = new THREE.Group();
      holder.add(km.root);
      new VictoryAnim(km, holder, victoryId, { reduced: false });
      holder.traverse((c) => (c.frustumCulled = false));
      warm.add(holder);
    } catch (e) {
      console.warn('[prewarm] victory warm-up skipped', e);
    }
  }
  m.scene.add(warm);

  // ---- textures: upload in time slices
  performance.mark('bk-warm-tex');
  const texs = new Set<THREE.Texture>();
  texturesOf(sceneMaterials(m.scene), texs);
  if (m.scene.background && (m.scene.background as THREE.Texture).isTexture) texs.add(m.scene.background as THREE.Texture);
  if (m.scene.environment) texs.add(m.scene.environment);
  const tl = [...texs].filter((t) => !(t as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture);
  let slice = performance.now();
  for (let i = 0; i < tl.length; i++) {
    try {
      const img = tl[i].image as { width?: number } | null;
      if (img && (img as { width?: number }).width !== 0) renderer.initTexture(tl[i]);
    } catch {
      /* a texture whose image is not ready uploads on first use */
    }
    if (performance.now() - slice > 12) {
      report('textures', (i + 1) / tl.length, `${i + 1} / ${tl.length}`);
      await yieldTask();
      if (stale()) return cleanup();
      slice = performance.now();
    }
  }
  report('textures', 1, `${tl.length} / ${tl.length}`);
  measure('bk-warm-textures', 'bk-warm-tex');
  await frame();
  if (stale()) return cleanup();

  // ---- shaders: compile chunk by chunk against the match scene's lights / fog / environment, into the
  // post-processing target (tone mapping / colour space are keyed on it), then one real frame for the rest
  const cam = m.chase.camera;
  // big groups (the arena) are split one level down so no single compile blocks for long
  const expand = (o: THREE.Object3D) => (o.children.length > 1 && !(o as THREE.Mesh).isMesh ? o.children.slice() : [o]);
  const chunks: THREE.Object3D[] = [...m.scene.children.filter((c) => c !== warm).flatMap(expand), ...warm.children];
  performance.mark('bk-warm-compile');
  const prevRT = renderer.getRenderTarget();
  let done = 0;
  report('shaders', 0, `0 / ${chunks.length}`);
  for (const c of chunks) {
    renderer.setRenderTarget(look.composer.readBuffer);
    try {
      await Promise.race([renderer.compileAsync(c, cam, m.scene), timeout(4000)]);
    } catch {
      /* compile errors surface (and are logged by three) on first draw */
    }
    renderer.setRenderTarget(prevRT);
    done++;
    report('shaders', (done / chunks.length) * 0.9, `${done} / ${chunks.length}`);
    if (stale()) return cleanup();
    if (done % 3 === 0) await yieldTask();
  }
  measure('bk-warm-shaders', 'bk-warm-compile');
  renderer.setRenderTarget(prevRT);
  // one real frame: shadow-map depth programs, post passes, the exact output variants
  performance.mark('bk-warm-frame');
  look.render(0);
  measure('bk-warm-firstframe', 'bk-warm-frame');
  await frame();
  report('shaders', 1, `${chunks.length} / ${chunks.length}`);
  warm.visible = false; // stays parented: its materials keep their programs alive until the match is disposed
  performance.mark('bk-warm-end');
  try {
    performance.measure('bk-warm', 'bk-warm-start', 'bk-warm-end');
  } catch {
    /* marks cleared */
  }

  function cleanup() {
    warm.removeFromParent();
  }
}
