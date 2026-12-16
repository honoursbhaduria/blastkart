import type { KartLook } from './game/kart';
import { BODIES, DEFAULT_VICTORY, RIM_COLORS, VICTORIES, bodyShopIds, bodyOfShopId } from './game/cosmetics';
import { shopBodyOf } from './game/bodies/catalog';

export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  name: string;
  body: number; // 0 sprint, 1 brute, 2 dart
  paint: string;
  helmet: string;
  number: number;
  quality: Quality;
  master: number;
  music: number;
  sfx: number;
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
  /** imported driver figure (DRIVER_MODELS id); '' = stock pilot */
  driverModel: string;
  /** Equipped imported kart id ('' for a procedural body). Not stored: a live accessor over `body` added by
   *  sanitizeSettings, so the generic shop/inventory equip path (`s[field] = id`) selects the body. */
  kartBody?: string;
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
  music: 0.5,
  sfx: 0.9,
  bots: 7,
  difficulty: 1,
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
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return sanitizeSettings({ ...DEFAULTS, bodyLooks: {}, ...JSON.parse(raw) });
  } catch {
    /* ignore */
  }
  const s: Settings = { ...DEFAULTS, bodyLooks: {} };
  s.name = 'Pilot' + Math.floor(100 + Math.random() * 900);
  const p0 = Math.floor(Math.random() * 5);
  s.paint = PAINTS[p0];
  // new pilots: every chassis starts in its own colour
  BODIES.forEach((b, i) => (s.bodyLooks[b.id] = { ...pickKart(s), paint: PAINTS[(p0 + i * 3) % PAINTS.length] }));
  return sanitizeSettings(s);
}

/** Clamps values that index tables, so stale or hand-edited saves can't break rendering. */
export function sanitizeSettings(s: Settings): Settings {
  if (!Number.isInteger(s.body) || s.body < 0 || s.body >= BODIES.length) s.body = 0;
  // per-body looks: migrate once by seeding every body from the current (global) kart look
  if (!s.bodyLooks || typeof s.bodyLooks !== 'object') s.bodyLooks = {};
  const cur = pickKart(s);
  for (const b of BODIES) if (!s.bodyLooks[b.id]) s.bodyLooks[b.id] = { ...cur };
  for (const id of Object.keys(s.bodyLooks)) {
    const bl = s.bodyLooks[id];
    if (bl.rimColor && !/^#[0-9a-f]{6}$/i.test(bl.rimColor) && !RIM_COLORS.some((c) => c.id === bl.rimColor)) bl.rimColor = '';
  }
  if (typeof s.driverModel !== 'string') s.driverModel = '';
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
  if (typeof s.rimColor !== 'string' || (s.rimColor && !/^#[0-9a-f]{6}$/i.test(s.rimColor) && !RIM_COLORS.some((c) => c.id === s.rimColor))) s.rimColor = '';
  return s;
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
