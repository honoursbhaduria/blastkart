/**
 * Real map previews rendered from the actual 3D arenas by dev/render-maps.mjs (src/assets/maps/<id>-<kind>.webp).
 * Imported as modules (not public/) so dev serves files added while the server runs and builds hash them.
 *   hero  1280x720  3/4 aerial of the whole arena
 *   card   640x360  same framing, smaller
 *   top    512x512  near-orthographic top-down cropped to the arena: world X/Z in [-topSpan(id), topSpan(id)] (+X right, +Z down)
 */
import { MAPS } from '../game/maps';

export type MapImageKind = 'hero' | 'card' | 'top' | 'tall';

/** arena.half per map (the drivable square); the top render covers half + TOP_MARGIN so the walls sit on the edges. */
const HALF: Record<string, number> = { proving: 76.2, stadium: 78, foundry: 76, harbor: 78, desert: 76, sluice: 112, tidebreak: 108, junction: 110 };
/** Keep in sync with dev/render-maps.mjs. */
export const TOP_MARGIN = 1.5;
/** Half-extent (metres) of the world square the `top` image covers. */
export const topSpan = (id: string) => (HALF[id] ?? 76) + TOP_MARGIN;

const FALLBACK = 'proving';

const FILES = import.meta.glob('../assets/maps/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
/** dev: cache-bust per page load so a fresh render shows up without a hard reload (build URLs are content-hashed) */
const BUST = import.meta.env.DEV ? `?v=${Date.now().toString(36)}` : '';
const url = (id: string, kind: MapImageKind) => {
  const u = FILES[`../assets/maps/${id}-${kind}.webp`];
  return u ? u + BUST : undefined;
};

/** URL of a rendered preview. Unknown ids and 'random' fall back to a real map so an <img> never breaks;
 *  a missing 'tall' falls back to 'card', a missing 'card' to 'hero'. */
export function mapImage(id: string, kind: MapImageKind): string {
  const known = MAPS.some((m) => m.id === id) ? id : FALLBACK;
  // a real map without renders yet gets a neutral plate, never another map's picture
  return url(known, kind) ?? (kind === 'tall' ? url(known, 'card') : undefined) ?? url(known, 'hero') ?? PLACEHOLDER;
}

/** Neutral dark plate (solid fill) for maps whose renders are missing. */
const PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#1a1f27"/></svg>')}`;

/** True when there is a real render for this id (false for 'random' / unknown ids). */
export function hasMapImage(id: string): boolean {
  return MAPS.some((m) => m.id === id) && !!url(id, 'hero');
}

/**
 * Top-down plan built from the real render: the `top` image with the map's pickup crates overlaid as small
 * diamonds (same viewBox convention as mapPlanSvg: -100..100). Returns '' for 'random'/unknown ids so callers
 * can fall back to the SVG plan.
 */
export function mapTopHtml(id: string, opts: { crates?: boolean } = {}): string {
  const map = MAPS.find((m) => m.id === id);
  if (!map) return '';
  const s = 100 / topSpan(id);
  const crates =
    opts.crates === false
      ? ''
      : map.pickups
          .map(([x, z]) => `<rect x="-4" y="-4" width="8" height="8" transform="translate(${(x * s).toFixed(1)} ${(z * s).toFixed(1)}) rotate(45)"/>`)
          .join('');
  return `<div class="bk-plan-real" style="position:relative;width:100%;height:100%;overflow:hidden;border-radius:2px">
    <img src="${mapImage(id, 'top')}" alt="" decoding="async" draggable="false" style="display:block;width:100%;height:100%;object-fit:cover">
    ${crates ? `<svg viewBox="-100 -100 200 200" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"><g fill="#ff5a14" stroke="#0d1118" stroke-width="1.6">${crates}</g></svg>` : ''}
  </div>`;
}

