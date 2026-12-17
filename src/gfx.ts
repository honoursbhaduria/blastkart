import * as THREE from 'three';
import { applyGfxTier, lowerGfxForFps, saveSettings, type GfxTier, type Settings } from './settings';

/**
 * Graphics settings at runtime: the resolved values every renderer reads, a change bus so the match
 * renderer and the lobby garage apply them live, device detection for the Auto preset, an FPS probe that
 * steps Auto down on slow machines, and the optional FPS readout.
 */

export interface Gfx {
  tier: GfxTier;
  shadows: 'off' | 'low' | 'high';
  bloom: 'off' | 'low' | 'normal';
  /** 0..1 (slider / 100) */
  glare: number;
  /** 0.5..1 */
  resScale: number;
  /** device-pixel-ratio cap of the tier */
  dprCap: number;
  aa: boolean;
  post: boolean;
  lobbyLite: boolean;
  maxFps: number;
  particles: 'low' | 'high';
  showFps: boolean;
}

const DPR_CAP: Record<GfxTier, number> = { low: 1, medium: 1.25, high: 1.5, ultra: 2 };

export function resolveGfx(s: Settings): Gfx {
  return {
    tier: s.gfxTier,
    shadows: s.shadows,
    bloom: s.bloom,
    glare: s.glare / 100,
    resScale: s.resScale / 100,
    dprCap: DPR_CAP[s.gfxTier] ?? 1.5,
    aa: s.aa,
    post: s.post,
    lobbyLite: s.lobby3d === 'lite',
    maxFps: s.maxFps,
    particles: s.particles,
    showFps: s.showFps,
  };
}

/** Pixel ratio for a renderer under these settings. */
export function gfxPixelRatio(g: Gfx, cap = g.dprCap) {
  const dpr = window.devicePixelRatio || 1;
  return Math.max(0.5, Math.min(dpr, cap) * g.resScale);
}

/**
 * Shadows Off / Low / High on a renderer + scene. Off flips castShadow on every light, so materials
 * recompile without any shadow-map lookups and no shadow pass is rendered; Low halves the map size and
 * uses plain PCF. Each light's own castShadow / map size is remembered, so High restores them exactly.
 */
export function applyShadowMode(renderer: THREE.WebGLRenderer, root: THREE.Object3D | null, mode: 'off' | 'low' | 'high') {
  const type = mode === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  const typeChanged = renderer.shadowMap.type !== type;
  renderer.shadowMap.enabled = mode !== 'off';
  renderer.shadowMap.type = type;
  if (!root) return;
  root.traverse((o) => {
    const l = o as THREE.DirectionalLight;
    if (l.isLight && l.shadow) {
      const ud = l.userData as { bkCast?: boolean; bkSize?: number };
      ud.bkCast ??= l.castShadow;
      ud.bkSize ??= l.shadow.mapSize.x;
      l.castShadow = ud.bkCast && mode !== 'off';
      const size = mode === 'low' ? Math.max(512, ud.bkSize / 2) : ud.bkSize;
      if (l.shadow.mapSize.x !== size) {
        l.shadow.mapSize.set(size, size);
        l.shadow.map?.dispose();
        l.shadow.map = null;
      }
    }
    if (typeChanged) {
      const m = (o as THREE.Mesh).material;
      if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
    }
  });
}

/**
 * Low tier texture budget for a freshly built map: drops normal / bump / AO / roughness / metalness maps (the
 * material's flat roughness reads fine at Low's resolution) and halves any downloaded colour texture over 512 px
 * (the 1k texture sets become 512). GPU texture memory of a map falls
 * by roughly 60-75 %. Runs once per match build; the textures are module-cached, so later Low matches reuse the
 * slimmed copies (switching back to High restores full detail from the next page load).
 */
export function slimTexturesForLow(root: THREE.Object3D) {
  const dropped = new Set<THREE.Texture>();
  const kept = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      const r = mat as THREE.MeshStandardMaterial;
      let changed = false;
      for (const k of ['normalMap', 'bumpMap', 'aoMap', 'displacementMap', 'roughnessMap', 'metalnessMap'] as const) {
        const t = r[k];
        if (t) {
          dropped.add(t);
          r[k] = null;
          changed = true;
        }
      }
      for (const k of ['map', 'emissiveMap'] as const) if (r[k]) kept.add(r[k]!);
      if (changed) r.needsUpdate = true;
    }
  });
  for (const t of dropped) if (!kept.has(t)) t.dispose();
  for (const t of kept) halveTexture(t);
}
function halveTexture(t: THREE.Texture, tries = 0) {
  const img = t.image as (HTMLImageElement | HTMLCanvasElement | ImageBitmap) & { width: number; height: number };
  if ((t.userData as { bkSlim?: boolean }).bkSlim) return;
  // TextureLoader textures get their image when the download lands
  if (!img || !img.width) {
    if (tries < 8) setTimeout(() => halveTexture(t, tries + 1), 1500);
    return;
  }
  // only downloaded images: canvas textures may be redrawn live (score boards, LED walls)
  if (!(img instanceof HTMLImageElement || (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap))) return;
  if (img instanceof HTMLImageElement && !img.complete) {
    img.addEventListener('load', () => halveTexture(t), { once: true });
    return;
  }
  if (Math.max(img.width, img.height) <= 512) return;
  const c = document.createElement('canvas');
  c.width = Math.max(1, img.width >> 1);
  c.height = Math.max(1, img.height >> 1);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  t.image = c;
  (t.userData as { bkSlim?: boolean }).bkSlim = true;
  t.dispose(); // frees the full-size upload; the half-size one goes up on next use
  t.needsUpdate = true;
}

// ---------------------------------------------------------------- change bus
let current: Gfx | null = null;
let settingsRef: Settings | null = null;
const subs = new Set<(g: Gfx) => void>();

/** Current resolved settings (call initGfx first). */
export function gfx(): Gfx {
  return current!;
}
/** Subscribe to graphics changes; fires immediately with the current values. Returns unsubscribe. */
export function onGfx(cb: (g: Gfx) => void): () => void {
  subs.add(cb);
  if (current) cb(current);
  return () => subs.delete(cb);
}
/** Re-resolve from the settings object and push to every subscriber. */
export function applyGfx(s: Settings = settingsRef!) {
  settingsRef = s;
  current = resolveGfx(s);
  for (const cb of subs) cb(current);
  fpsMeter.show(current.showFps);
}

/** Point the bus at the live settings object; Auto detects the device tier on the first run. */
export function initGfx(s: Settings) {
  settingsRef = s;
  if (!localStorage.getItem(AUTO_KEY)) {
    const tier = detectTier();
    localStorage.setItem(AUTO_KEY, tier);
    // Auto takes the detected tier; the stock Medium default also drops to Low on a weak / <= 4 GB device
    // (not under automation: QA browsers run on SwiftShader and must see the real Medium default)
    if (s.gfxPreset === 'auto' || (s.gfxPreset === 'medium' && tier === 'low' && !navigator.webdriver)) {
      if (s.gfxPreset === 'medium') s.gfxPreset = 'low';
      applyGfxTier(s, tier);
      saveSettings(s);
    }
  }
  // phones / tablets (once): the stock Medium default becomes Auto, so the FPS probe can step a phone that
  // can't hold ~45 fps down to Low (lower pixel ratio, no shadows / bloom / post) instead of stuttering
  if (isMobileDevice() && !navigator.webdriver && !localStorage.getItem(MOBILE_AUTO_KEY)) {
    localStorage.setItem(MOBILE_AUTO_KEY, '1');
    if (s.gfxPreset === 'medium') {
      s.gfxPreset = 'auto';
      const tier = detectTier();
      applyGfxTier(s, tier === 'low' ? 'low' : 'medium');
      saveSettings(s);
    }
  }
  current = resolveGfx(s);
  fpsMeter.show(current.showFps);
}
/** Live settings object (the one the menu edits). */
export function gfxSettings(): Settings | null {
  return settingsRef;
}

// ---------------------------------------------------------------- Auto: device detection
const AUTO_KEY = 'bka.gfx.auto';
const MOBILE_AUTO_KEY = 'bka.gfx.mobileAuto1';
const TIERS: GfxTier[] = ['low', 'medium', 'high', 'ultra'];

function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
}

export function detectTier(): GfxTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory ?? 8;
  const mobile = isMobileDevice();
  let gpu = '';
  let maxTex = 4096;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* no GL: low */
    return 'low';
  }
  // software rasterisers and old integrated parts
  if (/swiftshader|llvmpipe|software|basic render|mesa offscreen/.test(gpu)) return 'low';
  // 4 GB and under: Low (texture memory, shadow maps and the full garage are what push small devices over)
  if (cores <= 2 || mem <= 4 || maxTex < 4096) return 'low';
  if (/intel.*(hd|uhd) graphics [2-6]\d{2}\b|mali-[gt][0-7]\d\b|adreno.*[2-5]\d\d\b|powervr/.test(gpu)) return 'low';
  if (mobile) return mem >= 6 && /apple|adreno.*[6-9]\d\d|mali-g7[1-9]|immortalis/.test(gpu) ? 'medium' : 'low';
  if (/intel/.test(gpu) || cores <= 4) return 'medium';
  if (/rtx|radeon rx [67]\d{3}|apple m[2-9] (pro|max|ultra)/.test(gpu) && cores >= 8) return 'ultra';
  return 'high';
}

// ---------------------------------------------------------------- Auto: FPS probe
let probeT = 0;
/**
 * Measures the real frame rate for a few seconds (after a short warm-up) and, while the preset is Auto,
 * steps one tier down if it averages under ~45 fps. Called when a match starts and when the lobby opens.
 */
export function probeAutoFps(warmupMs = 2500, windowMs = 4000) {
  const s = settingsRef;
  if (!s || s.gfxPreset !== 'auto' || s.gfxTier === 'low') return;
  const id = ++probeT;
  const t0 = performance.now();
  let frames = 0;
  let start = 0;
  const tick = (now: number) => {
    if (id !== probeT || document.hidden) return;
    if (now - t0 < warmupMs) return void requestAnimationFrame(tick);
    if (!start) start = now;
    frames++;
    if (now - start < windowMs) return void requestAnimationFrame(tick);
    const fps = (frames / (now - start)) * 1000;
    // a frame cap the player set is not "slow"
    const want = s.maxFps ? Math.min(45, s.maxFps * 0.9) : 45;
    if (fps < want && s.gfxPreset === 'auto') {
      const i = TIERS.indexOf(s.gfxTier);
      if (i > 0) {
        applyGfxTier(s, TIERS[i - 1]);
        localStorage.setItem(AUTO_KEY, s.gfxTier);
        saveSettings(s);
        applyGfx(s);
        // keep going down while it is still slow
        probeAutoFps(1500, windowMs);
      }
    }
  };
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- frame-rate floor (every device, all match long)
/**
 * The Auto probe above looks once, at match start, and only for the Auto preset. A phone that heats up, a laptop on
 * battery, or the stock Medium preset on a weak desktop could sit at 15-20 fps for a whole match. This watches every
 * drawn frame while a match is live: two 4 s windows in a row under 30 fps (not one hitch) lower the graphics one
 * step (settings.ts lowerGfxForFps), then it waits for the change to settle and keeps watching. It never steps back
 * up by itself (no flip-flopping); the player can raise it again in Settings.
 */
const FLOOR_FPS = 30;
const floor = { t0: 0, last: 0, n: 0, gap: false, slow: 0, cool: 0 };
let onFloor: ((what: 'tier' | 'res') => void) | null = null;
/** main.ts: told once graphics were lowered for frame rate (shows a note) */
export function onFpsFloor(cb: (what: 'tier' | 'res') => void) {
  onFloor = cb;
}
const floorForced = () => typeof location !== 'undefined' && /[?&]fpsfloor=1\b/.test(location.search);
/** Call once per drawn frame. `live`: a match is running and not paused. */
export function fpsFloor(now: number, live: boolean) {
  const s = settingsRef;
  // automation (QA browsers render in software): only when asked for with ?fpsfloor=1
  if (!s || !live || document.hidden || now < floor.cool || (navigator.webdriver && !floorForced())) {
    floor.t0 = 0;
    return;
  }
  if (!floor.t0) {
    floor.t0 = floor.last = now;
    floor.n = 0;
    floor.gap = false;
    return;
  }
  // a stall (tab switch, a level streaming in) is not the device's frame rate
  if (now - floor.last > 1000) floor.gap = true;
  floor.last = now;
  floor.n++;
  const el = now - floor.t0;
  if (el < 4000) return;
  const fps = (floor.n * 1000) / el;
  const gap = floor.gap;
  floor.t0 = 0;
  if (gap) return;
  // a frame cap the player set is not "slow"
  const want = s.maxFps ? Math.min(FLOOR_FPS, s.maxFps * 0.9) : FLOOR_FPS;
  if (fps >= want) {
    floor.slow = 0;
    return;
  }
  if (++floor.slow < 2) return;
  floor.slow = 0;
  const what = lowerGfxForFps(s);
  if (!what) return;
  localStorage.setItem(AUTO_KEY, s.gfxTier);
  saveSettings(s);
  applyGfx(s);
  floor.cool = now + 5000; // shaders recompile / the new resolution settles
  onFloor?.(what);
}

// ---------------------------------------------------------------- FPS readout
class FpsMeter {
  private el: HTMLElement | null = null;
  private raf = 0;
  private frames = 0;
  private drawn = 0;
  private last = 0;
  /** a renderer drew a frame (with a frame cap the rAF rate and the draw rate differ) */
  count() {
    this.drawn++;
  }
  show(on: boolean) {
    if (on && !this.el) {
      const el = document.createElement('div');
      el.className = 'bk-fps';
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText =
        'position:fixed;left:8px;bottom:8px;z-index:9999;padding:3px 7px;background:#0d0f13;color:#e8eaee;font:600 12px/1.2 ui-monospace,Menlo,Consolas,monospace;pointer-events:none;border-radius:3px';
      el.textContent = '-- FPS';
      document.body.appendChild(el);
      this.el = el;
      this.frames = 0;
      this.last = performance.now();
      const loop = (now: number) => {
        this.raf = requestAnimationFrame(loop);
        this.frames++;
        if (now - this.last >= 500) {
          const fps = ((this.drawn || this.frames) * 1000) / (now - this.last);
          this.el!.textContent = `${Math.round(fps)} FPS`;
          this.frames = 0;
          this.drawn = 0;
          this.last = now;
        }
      };
      this.raf = requestAnimationFrame(loop);
    } else if (!on && this.el) {
      cancelAnimationFrame(this.raf);
      this.el.remove();
      this.el = null;
    }
  }
}
const fpsMeter = new FpsMeter();
/** Renderers call this once per drawn frame (feeds the FPS readout). */
export const countFrame = () => fpsMeter.count();
