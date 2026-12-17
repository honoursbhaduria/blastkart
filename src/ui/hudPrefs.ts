// Settings > HUD: size and which HUD elements show. Applied as classes + a CSS variable on <html>, so the HUD
// (hud.ts), the damage numbers (weaponHud.ts) and the name tags pick it up without knowing about settings.
// Rules live in hud.css ("player HUD prefs").
import type { Settings } from '../settings';

type HudPrefs = Pick<Settings, 'hudScale' | 'showMinimap' | 'showFeed' | 'showTags' | 'showSpeed' | 'showDmg'>;

const HIDE: [keyof HudPrefs, string][] = [
  ['showMinimap', 'bk-hide-mini'],
  ['showFeed', 'bk-hide-feed'],
  ['showTags', 'bk-hide-tags'],
  ['showSpeed', 'bk-hide-speed'],
  ['showDmg', 'bk-hide-dmg'],
];

/** The hide classes for the elements switched off (only an explicit false hides). */
export function hudPrefClasses(s: Partial<HudPrefs>): string[] {
  return HIDE.filter(([k]) => s[k] === false).map(([, c]) => c);
}

/** HUD size multiplier 0.8..1.2 (1 when missing / bad). */
export function hudScaleOf(s: Partial<HudPrefs>): number {
  const v = s.hudScale;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1.2, Math.max(0.8, v)) : 1;
}

/** Push the HUD prefs onto <html> (call at startup and whenever a HUD setting changes). */
export function applyHudPrefs(s: Partial<HudPrefs>, root: HTMLElement = document.documentElement) {
  const on = new Set(hudPrefClasses(s));
  for (const [, c] of HIDE) root.classList.toggle(c, on.has(c));
  root.style.setProperty('--bk-hud-scale', String(hudScaleOf(s)));
}
