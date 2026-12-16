/**
 * Real 3D item thumbnails: the actual kart (buildKartMesh) with the item applied, rendered once into one shared
 * offscreen WebGLRenderer and cached as a PNG data URL per (item, look). Lazy queue, a couple of renders per tick,
 * so menus never stall. Callers show an SVG fallback until the image is ready (see whenThumb / requestThumb).
 *
 * Catalogue items are pre-rendered at build time (npm run thumbs:build -> public/thumbs/, see THUMBS.md): requestThumb
 * answers those with the static file's URL straight away and only renders live what the manifest lacks (the pilot
 * portrait, the lobby helmet, items added since the last bake). Live renders: one per idle slot, paused in hidden tabs.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildKartMesh, type KartLook } from '../game/kart';
import { importedPending, importedReady } from '../game/modelLoader';
import { staticReady, staticThumb, whenStatic } from './thumbStatic';
import { staticIdOf } from './thumbIds';

export type ThumbFrame = 'kart' | 'rear' | 'helmet' | 'suit' | 'rim' | 'pilot';

const W = 320;
const H = 220;
const cache = new Map<string, string>();
const pending = new Map<string, { look: KartLook; frame: ThumbFrame }>();
const listeners = new Set<(key: string, url: string) => void>();
let failed = false;

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene;
let camera: THREE.PerspectiveCamera;
let helmetKey: THREE.DirectionalLight;
let helmetRim: THREE.DirectionalLight;
let shadow: THREE.Mesh;

function init() {
  if (renderer || failed) return !!renderer;
  try {
    const canvas = document.createElement('canvas');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  } catch {
    failed = true;
    return false;
  }
  renderer.setPixelRatio(2); // 640x440 PNGs: sharp on hero / buy / unlock art
  renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xfff0e0, 3.2);
  key.position.set(4, 7, 5);
  const rim = new THREE.DirectionalLight(0x9cc8ff, 2.4);
  rim.position.set(-5, 3, -6);
  const warm = new THREE.PointLight(0xff6a1a, 4, 8, 1.6);
  warm.position.set(-2.4, 0.5, 2.4);
  scene.add(key, rim, warm, new THREE.HemisphereLight(0xdde8ff, 0x1a1410, 0.6));
  camera = new THREE.PerspectiveCamera(24, W / H, 0.05, 60);
  // helmet studio rig: key from front-left + bright rim so visors and designs read (only on for helmet frames)
  helmetKey = new THREE.DirectionalLight(0xffffff, 3.4);
  helmetKey.position.set(-3, 2.5, 5);
  helmetRim = new THREE.DirectionalLight(0xcfe4ff, 5);
  helmetRim.position.set(4, 3, -4);
  helmetKey.visible = helmetRim.visible = false;
  scene.add(helmetKey, helmetRim, helmetKey.target, helmetRim.target);
  // soft contact shadow under karts (radial alpha texture on a ground plane)
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.75)');
  grd.addColorStop(0.55, 'rgba(0,0,0,0.35)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = -1;
  return true;
}

const box = new THREE.Box3();
const tmp = new THREE.Box3();
const v = new THREE.Vector3();
const size = new THREE.Vector3();
const corners = Array.from({ length: 8 }, () => new THREE.Vector3());
const right = new THREE.Vector3();
const up = new THREE.Vector3();

type KartMesh = ReturnType<typeof buildKartMesh>;

/** The object a frame is about: the driver's head (helmet shell + visor + trim) for helmets, one wheel for rims,
 *  the whole kart otherwise. Everything else is hidden so nothing intrudes into the shot. */
function subject(m: KartMesh, frame: ThumbFrame): THREE.Object3D {
  const all = m.root;
  let focus: THREE.Object3D | null = null;
  if (frame === 'helmet') focus = all.getObjectByName('driver')?.getObjectByName('helmet')?.parent ?? null;
  else if (frame === 'rim') focus = m.wheels?.[0] ?? null;
  else if (frame === 'suit') focus = all.getObjectByName('driver') ?? null; // the pilot alone, no kart
  else if (frame === 'pilot') focus = all.getObjectByName('driver') ?? null; // driver portrait: no kart, no steering wheel
  if (!focus) return all;
  const keep = new Set<THREE.Object3D>();
  focus.traverse((o) => o.name !== 'steeringWheel' && keep.add(o));
  all.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !keep.has(o)) o.visible = false;
  });
  return focus;
}

function boundsOf(o: THREE.Object3D, out: THREE.Box3, frame?: ThumbFrame) {
  o.updateWorldMatrix(true, true);
  out.makeEmpty();
  if (frame === 'pilot') {
    // head-and-shoulders portrait: helmet down to the chest
    o.traverseVisible((c) => {
      if (c.name === 'torso' || c.name === 'helmet' || c.name === 'visor' || c.name === 'upperArm') out.union(tmp.setFromObject(c, true));
    });
    if (!out.isEmpty()) return out;
  }
  o.traverseVisible((c) => {
    if ((c as THREE.Mesh).isMesh) out.union(tmp.setFromObject(c, true));
  });
  if (out.isEmpty()) out.setFromObject(o);
  return out;
}

const VIEW: Record<ThumbFrame, [number, number, number]> = {
  kart: [0.78, 0.46, 0.92],
  rear: [-0.78, 0.5, -0.92],
  helmet: [0.62, 0.2, 1],
  suit: [0.55, 0.18, 1],
  rim: [1, 0.22, 0.5],
  pilot: [0.62, 0.12, 1],
};

/**
 * Aim the camera along `dir` at `b` and pick the distance + target so the box's 8 projected corners fill `fill` of the
 * frame (both axes), centred. Exact, so nothing is ever cropped (crown, visor, chin, wing tips).
 */
function fitBox(b: THREE.Box3, dir: THREE.Vector3, fill: number) {
  b.getCenter(v);
  b.getSize(size);
  const target = v.clone();
  let dist = (size.length() * 0.5) / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2);
  const pts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => corners[i].set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
  for (let it = 0; it < 6; it++) {
    camera.position.copy(target).addScaledVector(dir, dist);
    camera.lookAt(target);
    camera.near = Math.max(0.01, dist * 0.05);
    camera.far = dist * 4 + size.length() * 2;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      const q = p.clone().project(camera);
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
    }
    // recentre: NDC offset -> world offset at the target's depth
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * dist;
    const halfW = halfH * camera.aspect;
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    target.addScaledVector(right, ((x0 + x1) / 2) * halfW).addScaledVector(up, ((y0 + y1) / 2) * halfH);
    const span = Math.max((x1 - x0) / 2, (y1 - y0) / 2);
    dist *= THREE.MathUtils.clamp(span / fill, 0.5, 2);
  }
  camera.position.copy(target).addScaledVector(dir, dist);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

const FILL: Record<ThumbFrame, number> = { kart: 1.02, rear: 1.02, helmet: 0.8, suit: 0.82, rim: 0.82, pilot: 1.04 };

function placeShadow(b: THREE.Box3, frame: ThumbFrame) {
  b.getSize(size);
  b.getCenter(v);
  const k = frame === 'helmet' ? 1.1 : frame === 'rim' ? 1.4 : 1.2;
  const w = frame === 'rim' ? Math.max(size.x, size.z) : size.x;
  const d = frame === 'rim' ? Math.max(size.x, size.z) : size.z;
  shadow.scale.set(w * k, d * k, 1);
  shadow.position.set(v.x, b.min.y + 0.004, v.z);
}

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const mm of mats) {
      // only per-kart number plates (128px wide) are owned by the mesh; shared livery textures are cached in livery.ts
      for (const val of Object.values(mm)) if (val instanceof THREE.Texture && (val.image as HTMLCanvasElement | undefined)?.width === 128) val.dispose();
      mm.dispose();
    }
  });
}

const studioFor = (frame: ThumbFrame) => {
  helmetKey.visible = helmetRim.visible = frame === 'helmet' || frame === 'rim' || frame === 'pilot';
};

/** Render `look` in `frame` and return it as a data URL (the one pipeline for live thumbs and the build-time bake). */
function draw(look: KartLook, frame: ThumbFrame, type: string, quality?: number): string {
  const m = buildKartMesh(look);
  // rest pose: hands on the wheel, no animation
  scene.add(m.root);
  const focus = subject(m, frame);
  placeShadow(boundsOf(focus, box), frame); // contact shadow under the whole visible subject
  if (frame !== 'pilot') scene.add(shadow);
  boundsOf(focus, box, frame);
  studioFor(frame);
  fitBox(box, new THREE.Vector3(...VIEW[frame]).normalize(), FILL[frame]);
  renderer!.render(scene, camera);
  scene.remove(shadow);
  const url = renderer!.domElement.toDataURL(type, quality);
  scene.remove(m.root);
  disposeTree(m.root);
  return url;
}

function renderOne(key: string, look: KartLook, frame: ThumbFrame) {
  if (!init()) return;
  // webp keeps alpha at a fraction of PNG's size (so a session's worth fits in sessionStorage)
  const url = draw(look, frame, 'image/webp', 0.9);
  cache.set(key, url);
  persist(key, url);
  for (const l of listeners) l(key, url);
}

/**
 * Live turntable into a 2D canvas (buy modal, card hover): the real kart / helmet / rim slowly turning under the same
 * studio rig as the cached thumbs, drawn through the one shared WebGL renderer. Stops itself when the canvas leaves
 * the DOM. Reduced motion: one still frame.
 */
export function spinView(target: HTMLCanvasElement, look: KartLook, frame: ThumbFrame, opts: { speed?: number; start?: number } = {}) {
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    clearTimeout(tm);
    if (pivot) {
      disposeTree(pivot);
    }
  };
  let raf = 0;
  let tm = 0;
  if (!init()) return { stop };
  target.width = W * 2;
  target.height = H * 2;
  const g = target.getContext('2d');
  const m = buildKartMesh(look);
  const pivot = new THREE.Group();
  pivot.add(m.root);
  const focus = subject(m, frame);
  boundsOf(focus, box);
  const c = box.getCenter(new THREE.Vector3());
  // turn about the subject's own vertical axis
  m.root.position.set(-c.x, 0, -c.z);
  pivot.updateMatrixWorld(true);
  const b = boundsOf(focus, new THREE.Box3());
  // a box that contains the subject at every angle: its horizontal circle
  b.getSize(size);
  const rxz = Math.hypot(size.x, size.z) / 2;
  const spinBox = new THREE.Box3(new THREE.Vector3(-rxz, b.min.y, -rxz), new THREE.Vector3(rxz, b.max.y, rxz));
  const dir = new THREE.Vector3(...VIEW[frame === 'rear' ? 'kart' : frame]).normalize();
  dir.y *= 0.7;
  dir.normalize();
  // fit on the swept box but fill a little more: its corners are empty air
  scene.add(pivot);
  fitBox(spinBox, dir, frame === 'helmet' ? 0.95 : frame === 'rim' ? 1.05 : 1.45);
  scene.remove(pivot);
  const camPos = camera.position.clone();
  const camQ = camera.quaternion.clone();
  const near = camera.near, far = camera.far;
  const sh = new THREE.Mesh(shadow.geometry, shadow.material);
  sh.rotation.x = -Math.PI / 2;
  sh.renderOrder = -1;
  const sw = (frame === 'helmet' ? Math.max(size.x, size.z) * 1.1 : frame === 'rim' ? Math.max(size.x, size.z) * 1.4 : Math.max(size.x, size.z) * 1.15);
  const speed = opts.speed ?? 0.45; // rad/s
  let ang = opts.start ?? -0.35;
  let last = performance.now();
  let lastDraw = 0;
  let gap = 33;
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const draw = () => {
    if (stopped) return;
    if (!target.isConnected) {
      // not mounted yet (first frame) or removed: give it a moment, then stop
      if (performance.now() - born > 1500) return stop();
      tm = window.setTimeout(draw, 100);
      return;
    }
    const now = performance.now();
    // adaptive budget: ~30 fps normally; on slow (software) GL wait 4x the last render's cost so the page stays responsive
    if (now - lastDraw < gap) {
      raf = requestAnimationFrame(draw);
      return;
    }
    lastDraw = now;
    ang += Math.min(gap > 100 ? 0.5 : 0.1, (now - last) / 1000) * speed;
    last = now;
    pivot.rotation.y = ang;
    sh.scale.set(sw * (frame === 'helmet' ? 1 : 1), sw * (frame === 'helmet' ? 1 : 0.62), 1);
    sh.rotation.z = frame === 'helmet' || frame === 'rim' ? 0 : -ang;
    sh.position.set(0, b.min.y + 0.004, 0);
    camera.position.copy(camPos);
    camera.quaternion.copy(camQ);
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
    studioFor(frame);
    scene.add(pivot, sh);
    renderer!.render(scene, camera);
    scene.remove(pivot, sh);
    g?.clearRect(0, 0, target.width, target.height);
    g?.drawImage(renderer!.domElement, 0, 0, target.width, target.height);
    gap = Math.max(33, (performance.now() - now) * 4);
    if (!still) raf = requestAnimationFrame(draw);
  };
  const born = performance.now();
  draw();
  return { stop };
}

// ---- session cache: renders survive reloads within the tab (sessionStorage, best effort)
const SS = 'bk.thumb.';
const ssKey = (key: string) => {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0;
  return SS + (h >>> 0).toString(36) + key.length;
};
function persist(key: string, url: string) {
  try {
    sessionStorage.setItem(ssKey(key), url);
  } catch {
    /* quota: memory cache only */
  }
}
function restore(key: string): string | null {
  try {
    return sessionStorage.getItem(ssKey(key));
  } catch {
    return null;
  }
}

/** Render cost stats (ms) for perf checks: window.__bkThumbStats in dev. */
const stats = { renders: 0, totalMs: 0, maxMs: 0, sessionHits: 0, staticHits: 0, failed: '' };
if (import.meta.env?.DEV) (window as unknown as { __bkThumbStats: typeof stats }).__bkThumbStats = stats;

// one render per idle slot, so opening a rack never stalls input or the menu's own frame
let scheduled = false;
function pump() {
  scheduled = false;
  // background tab: wait until it is visible again (no point rendering what nobody sees)
  if (typeof document !== 'undefined' && document.hidden) {
    document.addEventListener('visibilitychange', schedule, { once: true });
    return;
  }
  // request order = DOM order (top of the grid first); pagers drop what scrolled away via cancelPendingThumbs()
  const next = pending.entries().next();
  if (!next.done) {
    const [key, job] = next.value;
    pending.delete(key);
    // imported GLB models load lazily: render once they're in (a thumb taken earlier would cache the fallback body)
    const wait = importedPending(job.look);
    if (wait) {
      wait.then(() => {
        if (!cache.has(key)) pending.set(key, job);
        schedule();
      });
      if (pending.size) schedule();
      return;
    }
    const t0 = performance.now();
    try {
      renderOne(key, job.look, job.frame);
    } catch (e) {
      console.warn('thumb render failed', e);
      stats.failed = String(e).slice(0, 200);
      failed = true;
      pending.clear();
      return;
    }
    const ms = performance.now() - t0;
    stats.renders++;
    stats.totalMs += ms;
    stats.maxMs = Math.max(stats.maxMs, ms);
  }
  if (pending.size) schedule();
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(pump, { timeout: 250 });
  else setTimeout(pump, 16);
}

export function thumbKey(itemKey: string, look: KartLook, frame: ThumbFrame) {
  return `${itemKey}|${frame}|${JSON.stringify(look)}`;
}

// requests made before the manifest arrived: answered (static URL or a queued live render) once it settles
const early = new Map<string, { look: KartLook; frame: ThumbFrame }>();
function settleEarly() {
  for (const [key, job] of early) {
    early.delete(key);
    if (cache.has(key)) continue;
    const id = staticIdOf(key);
    const url = id && staticThumb(id);
    if (url) {
      cache.set(key, url);
      stats.staticHits++;
      for (const l of listeners) l(key, url);
    } else if (!failed && !pending.has(key)) {
      pending.set(key, job);
      schedule();
    }
  }
}

/** Cached / pre-rendered image URL, or null (and the render is queued; onThumbReady fires when it lands). */
export function requestThumb(key: string, look: KartLook, frame: ThumbFrame): string | null {
  const hit = cache.get(key);
  if (hit) return hit;
  const id = staticIdOf(key);
  if (id) {
    if (!staticReady()) {
      // manifest still loading (first ~100 ms after boot): park the request instead of starting a live render
      if (!early.size) whenStatic().then(settleEarly);
      early.set(key, { look, frame });
      return null;
    }
    const url = staticThumb(id);
    if (url) {
      cache.set(key, url);
      stats.staticHits++;
      return url;
    }
  }
  const saved = restore(key);
  if (saved) {
    cache.set(key, saved);
    stats.sessionHits++;
    return saved;
  }
  if (failed) return null;
  if (!pending.has(key)) {
    pending.set(key, { look, frame });
    schedule();
  }
  return null;
}

/** Subscribe to finished renders. Returns unsubscribe. */
export function onThumbReady(cb: (key: string, url: string) => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Drop queued renders that are no longer on screen (e.g. tab switched). */
export function cancelPendingThumbs() {
  pending.clear();
}

/** Build-time bake (dev/thumbs/): render `look` in `frame` now, as a PNG data URL, bypassing every cache. */
export async function renderThumbForBuild(look: KartLook, frame: ThumbFrame): Promise<string> {
  await importedReady(look);
  if (!init()) throw new Error('WebGL unavailable');
  return draw(look, frame, 'image/png');
}
