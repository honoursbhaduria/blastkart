import type { KartLook } from './game/kart';
import { BODIES, DEFAULT_VICTORY, RIM_COLORS, VICTORIES, bodyShopIds, bodyOfShopId } from './game/cosmetics';
import { shopBodyOf } from './game/bodies/catalog';

export type Quality = 'low' | 'medium' | 'high';
/** Graphics preset. 'auto' picks a tier from the device and steps down if the frame rate is poor; 'custom' = hand-tuned toggles. */
export type GfxPreset = 'auto' | 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type GfxTier = 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  name: string;
  body: number; // 0 sprint, 1 brute, 2 dart
  paint: string;
  helmet: string;
  number: number;
  quality: Quality;
  master: number;
  /** lobby / menu music 0..1 */
  menuMusic: number;
  /** in-match music 0..1 (replaced the single `music` slider; old saves seed both from it) */
  matchMusic: number;
  sfx: number;
  /** arena ambience beds (wind, crowd, machinery), relative to Effects 0..1 */
  ambVol: number;
  /** silence everything (sliders keep their values) */
  muteAll: boolean;
  /** silence the game while the tab / app is in the background */
  muteHidden: boolean;
  /** interface sounds (menus, HUD cues) 0..1 */
  uiVol: number;
  /** kart engines (own + others), relative to Effects 0..1 */
  engineVol: number;
  /** lowpass / presence dip on effects + interface sounds */
  reduceHarsh: boolean;
  bots: number;
  difficulty: 0 | 1 | 2;
  duration: number; // seconds
  map: string; // map id from src/game/maps (or 'random')
  mode: string; // game mode id from src/game/modes
  teamSize: number; // Versus lobby size per side (2..5). For team modes bots = teamSize * 2 - 1.
  // --- equipped cosmetics (ids from src/game/cosmetics.ts). Empty string = model default.
  accent: string; // secondary livery colour (#hex); '' = derived from paint
  livery: string;
  finish: string;
  wheel: string; // '' = default rim for the chassis
  trail: string;
  driverSuit: string;
  helmetDesign: string;
  visor: string;
  helmetShell: string;
  wing: string;
  nose: string;
  exhaust: string;
  rimColor: string; // RIM_COLORS id or '#rrggbb'; '' = rim default
  /** equipped victory animation (VICTORIES id). Pilot-wide, local only (never sent to the server). */
  victory: string;
  /** Saved kart look per body id (BODIES[i].id). The top-level kart fields are the working copy of the equipped body. */
  bodyLooks: Record<string, BodyLook>;
  /** solo crate pool (item ids); absent = every item. Online rooms use the host's pool instead. */
  itemPool?: string[];
  /** imported driver figure (DRIVER_MODELS id); '' = stock pilot */
  driverModel: string;
  /** Equipped imported kart id ('' for a procedural body). Not stored: a live accessor over `body` added by
   *  sanitizeSettings, so the generic shop/inventory equip path (`s[field] = id`) selects the body. */
  kartBody?: string;
  // --- graphics (src/gfx.ts). `quality` above is kept in step with gfxTier for older code paths.
  gfxPreset: GfxPreset;
  /** tier the current toggle values came from (auto's detected / stepped-down tier, or the last preset picked) */
  gfxTier: GfxTier;
  shadows: 'off' | 'low' | 'high';
  bloom: 'off' | 'low' | 'normal';
  /** 0..100: bloom / glow strength on bright light sources */
  glare: number;
  /** 50..100: render resolution in percent */
  resScale: number;
  aa: boolean;
  /** colour grade, vignette, speed blur, damage flashes */
  post: boolean;
  /** lobby / garage backdrop: full scene, or lite (no shadows, fewer lights and props, lower resolution) */
  lobby3d: 'full' | 'lite';
  /** 0 = unlimited */
  maxFps: number;
  particles: 'low' | 'high';
  showFps: boolean;
  // --- camera (src/game/camera.ts cameraTuning)
  /** chase distance multiplier on top of the device framing, 0.8..1.3 */
  camDist: number;
  /** field-of-view offset in degrees, -6..+10 */
  camFov: number;
  /** screen shake + hit jolts 0..1 */
  shake: number;
  // --- HUD (src/ui/hudPrefs.ts)
  /** HUD size 0.8..1.2 */
  hudScale: number;
  showMinimap: boolean;
  showFeed: boolean;
  /** name + HP tags over other karts */
  showTags: boolean;
  /** speed gauge (desktop HUD; the touch HUD has none) */
  showSpeed: boolean;
  /** floating damage numbers */
  showDmg: boolean;
  /** drifting: 'auto' = hard steer + throttle at speed drifts by itself (Shift still works), 'manual' = Shift only */
  driftMode: 'auto' | 'manual';
}

/** Fields that belong to a kart (saved per body). Pilot gear (helmet colour/design, suit, visor, shell, number, name) stays global. */
export const KART_FIELDS = ['paint', 'accent', 'livery', 'finish', 'wheel', 'rimColor', 'trail', 'wing', 'nose', 'exhaust'] as const;
export type KartField = (typeof KART_FIELDS)[number];
export type BodyLook = Partial<Pick<Settings, KartField>>;

export const PAINTS = [
  '#e8471c', '#f2b705', '#1e88e5', '#2bb673', '#8e44ff',
  '#ff3d8b', '#e6e9ef', '#262a33', '#00bfa6', '#b3122e',
];
export const HELMETS = ['#f5f6f8', '#111318', '#ffcc00', '#ff5a1f', '#2d7dff', '#43d17a', '#e0245e', '#9b59ff'];
export const BODY_NAMES = BODIES.map((b) => b.name.toUpperCase());
export const BODY_DESC = BODIES.map((b) => b.tagline);
export const DIFFICULTY_NAMES = ['ROOKIE', 'PRO', 'ACE'];

const KEY = 'bka.settings.v1';

const DEFAULTS: Settings = {
  name: '',
  body: 0,
  paint: PAINTS[0],
  helmet: HELMETS[0],
  number: 7,
  quality: 'high',
  master: 0.8,
  menuMusic: 0.5,
  matchMusic: 0.5,
  sfx: 0.9,
  ambVol: 1,
  muteAll: false,
  muteHidden: true,
  uiVol: 1,
  engineVol: 1,
  reduceHarsh: false,
  bots: 7,
  difficulty: 2,
  duration: 720,
  map: 'random',
  mode: 'ffa',
  teamSize: 4,
  accent: '',
  livery: 'stripes',
  finish: 'gloss',
  wheel: '',
  trail: 'smoke',
  driverSuit: 'team',
  helmetDesign: 'cadet',
  visor: 'smoke',
  helmetShell: 'classic',
  wing: 'stock',
  nose: 'stock',
  exhaust: 'stock',
  rimColor: '',
  victory: DEFAULT_VICTORY,
  bodyLooks: {},
  driverModel: '',
  gfxPreset: 'medium',
  gfxTier: 'medium',
  shadows: 'high',
  bloom: 'normal',
  glare: 50,
  resScale: 100,
  aa: true,
  post: true,
  lobby3d: 'full',
  maxFps: 0,
  particles: 'high',
  showFps: false,
  driftMode: 'manual',
  camDist: 1,
  camFov: 0,
  shake: 1,
  hudScale: 1,
  showMinimap: true,
  showFeed: true,
  showTags: true,
  showSpeed: true,
  showDmg: true,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      const s = { ...DEFAULTS, bodyLooks: {}, ...saved } as Settings;
      // saves from before the split music sliders: the old single Music value seeds both
      if (saved && typeof saved.music === 'number') {
        if (saved.menuMusic === undefined) s.menuMusic = saved.music;
        if (saved.matchMusic === undefined) s.matchMusic = saved.music;
      }
      // saves from before the graphics section: an explicit Low / Medium choice becomes that preset; the old default goes Auto
      if (saved && saved.gfxPreset === undefined && (saved.quality === 'low' || saved.quality === 'medium')) {
        s.gfxPreset = saved.quality;
        applyGfxTier(s, saved.quality);
      }
      // one-time defaults update (2026-12): bot skill ACE (3rd level) and Medium graphics for existing saves too
      if (saved && !saved.defaultsV2) {
        s.difficulty = 2;
        s.gfxPreset = 'medium';
        applyGfxTier(s, 'medium');
      }
      (s as unknown as Record<string, unknown>).defaultsV2 = true;
      // user feedback: auto-drift felt wrong — drift is Shift-only again (one-time switch for existing saves)
      if (saved && !saved.driftV3) s.driftMode = 'manual';
      (s as unknown as Record<string, unknown>).driftV3 = true;
      return sanitizeSettings(s);
    }
  } catch {
    /* ignore */
  }
  const s: Settings = { ...DEFAULTS, bodyLooks: {} };
  applyGfxTier(s, 'medium');
  (s as unknown as Record<string, unknown>).defaultsV2 = true;
  s.name = 'Pilot' + Math.floor(100 + Math.random() * 900);
  const p0 = Math.floor(Math.random() * 5);
  s.paint = PAINTS[p0];
  // new pilots: every chassis starts in its own colour
  BODIES.forEach((b, i) => (s.bodyLooks[b.id] = { ...pickKart(s), paint: PAINTS[(p0 + i * 3) % PAINTS.length] }));
  return sanitizeSettings(s);
}

/** Clamps values that index tables, so stale or hand-edited saves can't break rendering. */
export function sanitizeSettings(s: Settings): Settings {
  // wrong-typed fields from old / hand-edited saves (e.g. name: null, bots: "7", master: NaN) fall back to the default
  const rec = s as unknown as Record<string, unknown>;
  // the old single Music slider: seeds menu + match music when they are missing, then goes away
  if (typeof rec.music === 'number' && Number.isFinite(rec.music)) {
    if (typeof rec.menuMusic !== 'number') rec.menuMusic = rec.music;
    if (typeof rec.matchMusic !== 'number') rec.matchMusic = rec.music;
  }
  delete rec.music;
  for (const [k, d] of Object.entries(DEFAULTS)) {
    if (typeof d === 'number' ? typeof rec[k] !== 'number' || !Number.isFinite(rec[k]) : typeof rec[k] !== typeof d && (typeof d === 'string' || typeof d === 'boolean')) rec[k] = d;
  }
  if (!Number.isInteger(s.body) || s.body < 0 || s.body >= BODIES.length) s.body = 0;
  // per-body looks: migrate once by seeding every body from the current (global) kart look
  if (!s.bodyLooks || typeof s.bodyLooks !== 'object') s.bodyLooks = {};
  const cur = pickKart(s);
  for (const b of BODIES) if (!s.bodyLooks[b.id]) s.bodyLooks[b.id] = { ...cur };
  for (const id of Object.keys(s.bodyLooks)) {
    const bl = s.bodyLooks[id];
    if (!bl || typeof bl !== 'object') {
      s.bodyLooks[id] = { ...cur };
      continue;
    }
    if (bl.rimColor && !/^#[0-9a-f]{6}$/i.test(bl.rimColor) && !RIM_COLORS.some((c) => c.id === bl.rimColor)) bl.rimColor = '';
  }
  if (typeof s.driverModel !== 'string') s.driverModel = '';
  if (s.itemPool !== undefined && (!Array.isArray(s.itemPool) || s.itemPool.some((x) => typeof x !== 'string'))) delete s.itemPool;
  if (!Object.getOwnPropertyDescriptor(s, 'kartBody')?.get)
    Object.defineProperty(s, 'kartBody', {
      enumerable: false,
      configurable: true,
      get: () => {
        // shop colourways: the variant whose preset paint is on the kart, else the body's first shop id
        const ids = bodyShopIds(s.body);
        return ids.find((id) => shopBodyOf(id)?.preset?.paint.toLowerCase() === s.paint?.toLowerCase()) ?? ids[0] ?? '';
      },
      set: (id: string) => {
        const i = bodyOfShopId(id);
        if (i >= 0 && i !== s.body) selectBody(s, i);
        const pre = shopBodyOf(id)?.preset;
        if (i >= 0 && pre) {
          s.paint = pre.paint;
          s.accent = pre.accent;
          syncBodyLook(s);
        }
      },
    });
  if (typeof s.victory !== 'string' || !VICTORIES.some((v) => v.id === s.victory)) s.victory = DEFAULT_VICTORY;
  sanitizeGfx(s);
  if (s.driftMode !== 'auto' && s.driftMode !== 'manual') s.driftMode = 'manual';
  if (typeof s.reduceHarsh !== 'boolean') s.reduceHarsh = false;
  for (const k of ['master', 'menuMusic', 'matchMusic', 'sfx', 'uiVol', 'engineVol', 'ambVol', 'shake'] as const) s[k] = Math.max(0, Math.min(1, s[k]));
  s.camDist = Math.round(Math.min(1.3, Math.max(0.8, s.camDist)) * 100) / 100;
  s.camFov = Math.round(Math.min(10, Math.max(-6, s.camFov)));
  s.hudScale = Math.round(Math.min(1.2, Math.max(0.8, s.hudScale)) * 100) / 100;
  if (typeof s.rimColor !== 'string' || (s.rimColor && !/^#[0-9a-f]{6}$/i.test(s.rimColor) && !RIM_COLORS.some((c) => c.id === s.rimColor))) s.rimColor = '';
  return s;
}

const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
function sanitizeGfx(s: Settings) {
  const rec = s as unknown as Record<string, unknown>;
  s.gfxPreset = oneOf(s.gfxPreset, ['auto', 'low', 'medium', 'high', 'ultra', 'custom'] as const, 'medium');
  s.gfxTier = oneOf(s.gfxTier, ['low', 'medium', 'high', 'ultra'] as const, 'medium');
  s.shadows = oneOf(s.shadows, ['off', 'low', 'high'] as const, 'high');
  s.bloom = oneOf(s.bloom, ['off', 'low', 'normal'] as const, 'normal');
  s.lobby3d = oneOf(s.lobby3d, ['full', 'lite'] as const, 'full');
  s.particles = oneOf(s.particles, ['low', 'high'] as const, 'high');
  s.glare = Math.round(Math.min(100, Math.max(0, s.glare)));
  s.resScale = Math.round(Math.min(100, Math.max(50, s.resScale)));
  s.maxFps = [0, 30, 60].includes(s.maxFps) ? s.maxFps : 0;
  if (typeof s.aa !== 'boolean') s.aa = true;
  if (typeof s.post !== 'boolean') s.post = true;
  if (typeof s.showFps !== 'boolean') s.showFps = false;
  s.quality = s.gfxTier === 'ultra' ? 'high' : s.gfxTier;
}

/** Toggle values of each tier (glare, max FPS and the FPS readout are personal and never touched by a preset). */
export const GFX_PRESETS: Record<GfxTier, Pick<Settings, 'shadows' | 'bloom' | 'resScale' | 'aa' | 'post' | 'lobby3d' | 'particles'>> = {
  low: { shadows: 'off', bloom: 'off', resScale: 75, aa: false, post: false, lobby3d: 'lite', particles: 'low' },
  medium: { shadows: 'low', bloom: 'low', resScale: 100, aa: true, post: true, lobby3d: 'full', particles: 'high' },
  high: { shadows: 'high', bloom: 'normal', resScale: 100, aa: true, post: true, lobby3d: 'full', particles: 'high' },
  ultra: { shadows: 'high', bloom: 'normal', resScale: 100, aa: true, post: true, lobby3d: 'full', particles: 'high' },
};

/** Picks preset `p` (a concrete tier): copies its toggle values in. */
export function applyGfxTier(s: Settings, tier: GfxTier) {
  Object.assign(s, GFX_PRESETS[tier]);
  s.gfxTier = tier;
  s.quality = tier === 'ultra' ? 'high' : tier;
}

/**
 * Frame-rate floor (src/gfx.ts fpsFloor): the device could not hold 30 fps, so give up quality for smoothness.
 * One step per call: first the graphics tier, one notch at a time, then (already on Low) the render resolution
 * down to 50 %. Returns what changed, or null when there is nothing left / the player picked High, Ultra or
 * Custom themselves (their choice stands).
 */
export function lowerGfxForFps(s: Settings): 'tier' | 'res' | null {
  if (s.gfxPreset === 'high' || s.gfxPreset === 'ultra' || s.gfxPreset === 'custom') return null;
  const order: GfxTier[] = ['low', 'medium', 'high', 'ultra'];
  const i = order.indexOf(s.gfxTier);
  if (i > 0) {
    applyGfxTier(s, order[i - 1]);
    s.gfxPreset = 'auto';
    return 'tier';
  }
  if (s.resScale > 50) {
    s.resScale = Math.max(50, s.resScale - 12);
    s.gfxPreset = 'auto';
    return 'res';
  }
  return null;
}

const pickKart = (s: Settings): BodyLook => {
  const o: BodyLook = {};
  for (const f of KART_FIELDS) (o as Record<string, unknown>)[f] = s[f];
  return o;
};
const bodyId = (i: number) => BODIES[i]?.id ?? BODIES[0].id;

/** Copies the working kart fields into the equipped body's saved look. */
export function syncBodyLook(s: Settings) {
  if (!s.bodyLooks) s.bodyLooks = {};
  s.bodyLooks[bodyId(s.body)] = pickKart(s);
}

/** Equips body i: stores the current body's look, then loads body i's own saved look into the working fields. */
export function selectBody(s: Settings, i: number) {
  if (!BODIES[i]) return;
  syncBodyLook(s);
  s.body = i;
  const saved = s.bodyLooks[bodyId(i)];
  if (saved) for (const f of KART_FIELDS) if (saved[f] !== undefined) (s as unknown as Record<string, unknown>)[f] = saved[f];
  syncBodyLook(s);
}

/** Saved look of body i (the working copy when i is equipped). */
export function bodyLookOf(s: Settings, i: number): BodyLook {
  return i === s.body ? pickKart(s) : { ...pickKart(s), ...(s.bodyLooks?.[bodyId(i)] ?? {}) };
}

/** Full KartLook for body i in its own saved paint + parts, with the global pilot gear. */
export function lookForBody(s: Settings, i: number): KartLook {
  return lookFromSettings({ ...s, ...bodyLookOf(s, i), body: i } as Settings);
}

export function saveSettings(s: Settings) {
  syncBodyLook(s);
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/** Full kart look (paint + every equipped cosmetic) for the player's kart. Use this anywhere a KartLook is built from settings. */
export function lookFromSettings(s: Settings): KartLook {
  const look: KartLook = { body: s.body, paint: s.paint, helmet: s.helmet, number: s.number };
  if (s.accent) look.accent = s.accent;
  if (s.livery) look.livery = s.livery;
  if (s.finish) look.finish = s.finish;
  if (s.wheel) look.wheel = s.wheel;
  if (s.trail) look.trail = s.trail;
  if (s.driverSuit) look.driverSuit = s.driverSuit;
  if (s.helmetDesign) look.helmetDesign = s.helmetDesign;
  if (s.visor) look.visor = s.visor;
  if (s.helmetShell) look.helmetShell = s.helmetShell;
  if (s.wing) look.wing = s.wing;
  if (s.nose) look.nose = s.nose;
  if (s.exhaust) look.exhaust = s.exhaust;
  if (s.rimColor) look.rimColor = s.rimColor;
  if (s.driverModel && s.driverModel !== 'stock') look.driverModel = s.driverModel;
  return look;
}
