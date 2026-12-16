/**
 * BLASTKART ARENA logo, direction A "Boost" (see logo-explorations.svg).
 *
 * Mark: the B from the wordmark, its two counters cut as forward wedges so the letter carries a fast-forward
 *       arrow. One colour, no plate needed, survives 16 px.
 * Wordmark: hand-built letters (glyphs.ts): stems 24 / bars 19, one 45 degree cut direction, sharp ink traps,
 *       12 degree lean baked into the outlines. One tapered speed cut runs through the word.
 * ARENA: knocked out of a livery tab hung under the end of the word (one even-odd path, works in mono).
 * Colour: bone letters, blaze used once (the mark). Mono black / mono white / currentColor variants.
 */
import { CAP, GLYPHS, LEAN, glyphPath, leanPath, setWord } from './glyphs';

export const BRAND = { bone: '#f2efe8', blaze: '#ff5a14', ink: '#0b0d11', tile: '#0d1118' } as const;
export type LogoColor = 'color' | 'black' | 'white' | 'current';

let uid = 0;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Mark path data (lean baked), box 0..MARK_W x 0..100. Usable as Path2D on a canvas. */
export const MARK_D = glyphPath(GLYPHS.B);
export const MARK_W = GLYPHS.B.w + CAP * LEAN;
/** Small-size cut of the mark (opened counters) for favicons and anything drawn at 32 px or less. */
export const MARK_SMALL_D = glyphPath(GLYPHS.b);

function inks(c: LogoColor) {
  if (c === 'current') return { fg: 'currentColor', hot: 'currentColor' };
  if (c === 'black') return { fg: BRAND.ink, hot: BRAND.ink };
  if (c === 'white') return { fg: BRAND.bone, hot: BRAND.bone };
  return { fg: BRAND.bone, hot: BRAND.blaze };
}

/** Word + ARENA tab + speed cut, placed with its left baseline corner at (x, top) in a lock-up sheared about `base`. */
function wordBlock(x: number, top: number, base: number, fg: string, id: string, reveal: boolean, arena = true) {
  const word = setWord('BLASTKART', { x, y: top, base });
  const W = word.width;
  // ARENA tab: 30 high, 12 below the word, flush with the word's right edge
  const ty = top + CAP + 12;
  const th = 30;
  const ar = setWord('ARENA', { s: 0.17, gap: 20, y: ty + 6.5, base });
  const tw = ar.width + 26;
  const tx = x + W - tw;
  const tab = leanPath([[[tx, ty], [tx + tw - 7, ty], [tx + tw, ty + 7], [tx + tw, ty + th], [tx + 7, ty + th], [tx, ty + th - 7]]], base);
  const arD = setWord('ARENA', { x: tx + 13, s: 0.17, gap: 20, y: ty + 6.5, base }).d;
  // speed cut: a knife slit entering at the B's stem, tapering to nothing inside the K
  const cy = top + 50;
  const cut = leanPath([[[x - 4, cy - 3.6], [x + W + 30, cy - 0.2], [x + W + 30, cy + 0.2], [x - 4, cy + 3.6]]], base);
  const m = `${id}c`;
  const letters = reveal
    ? word.parts.map((d, i) => `<path class="bkr-g" style="--i:${i}" d="${d}"/>`).join('')
    : `<path d="${word.d}"/>`;
  const svg = `<mask id="${m}" maskUnits="userSpaceOnUse" x="${x - 40}" y="${top - 10}" width="${W + 120}" height="${CAP + 20}"><rect x="${x - 40}" y="${top - 10}" width="${W + 120}" height="${CAP + 20}" fill="#fff"/><path d="${cut}" fill="#000"/></mask>
<g fill="${fg}" fill-rule="evenodd" mask="url(#${m})">${letters}</g>${arena ? `<path${reveal ? ' class="bkr-tab"' : ''} d="${tab}${arD}" fill="${fg}" fill-rule="evenodd"/>` : ''}`;
  return { svg, w: W, h: ty + th - top };
}

const REVEAL_CSS = `<style>
.bkr .bkr-g{animation:bkr-in 300ms cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i) * 26ms)}
.bkr .bkr-tab{animation:bkr-tab 260ms cubic-bezier(.2,.8,.2,1) 300ms both}
.bkr .bkr-mark{animation:bkr-mk 340ms cubic-bezier(.2,.8,.2,1) both}
@keyframes bkr-in{from{transform:translateX(-26px);opacity:0}}
@keyframes bkr-tab{from{transform:translateX(30px);opacity:0}}
@keyframes bkr-mk{from{transform:translateX(-40px);opacity:0}}
@media (prefers-reduced-motion:reduce){.bkr .bkr-g,.bkr .bkr-tab,.bkr .bkr-mark{animation:none}}
</style>`;

function wrap(inner: string, w: number, h: number, width: number, cls: string, reveal: boolean) {
  const pad = 2;
  const vw = w + pad * 2;
  const vh = h + pad * 2;
  return `<svg class="${cls}${reveal ? ' bkr' : ''}" xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${r2(vw)} ${r2(vh)}" width="${width}" height="${Math.round((width * vh) / vw)}" role="img" aria-label="Blastkart Arena">${reveal ? REVEAL_CSS : ''}${inner}</svg>`;
}

export interface LogoOpts {
  width?: number;
  color?: LogoColor;
  /** staggered slice-in (boot screen only); honours prefers-reduced-motion */
  reveal?: boolean;
}

/** Wordmark only: BLASTKART + ARENA tab. */
export function wordmarkSvg(o: LogoOpts = {}) {
  const id = `bkw${uid++}`;
  const { fg } = inks(o.color ?? 'color');
  const base = CAP + 42;
  const b = wordBlock(0, 0, base, fg, id, !!o.reveal);
  return wrap(b.svg, b.w + base * LEAN, base, o.width ?? 520, 'bk-logo-svg bk-wordmark', !!o.reveal);
}

/** Horizontal lock-up: mark spanning word + tab height, then the wordmark. */
export function lockupSvg(o: LogoOpts = {}) {
  const id = `bkh${uid++}`;
  const { fg, hot } = inks(o.color ?? 'color');
  const base = CAP + 42;
  const ms = base / CAP;
  const mark = glyphPath(GLYPHS.B, 0, 0, ms, { base });
  const x0 = GLYPHS.B.w * ms + 26;
  const width = o.width ?? 520;
  const b = wordBlock(x0, 0, base, fg, id, !!o.reveal, width >= 240); // ARENA tab is illegible below 240 px
  const inner = `<path${o.reveal ? ' class="bkr-mark"' : ''} d="${mark}" fill="${hot}" fill-rule="evenodd"/>${b.svg}`;
  return wrap(inner, x0 + b.w + base * LEAN, base, width, 'bk-logo-svg', !!o.reveal);
}

/** Stacked lock-up: mark above, flush left on the lean line, wordmark below. */
export function lockupStackSvg(o: LogoOpts = {}) {
  const id = `bks${uid++}`;
  const { fg, hot } = inks(o.color ?? 'color');
  const mh = 150;
  const top = mh + 22;
  const base = top + CAP + 42;
  const mark = glyphPath(GLYPHS.B, 0, 0, mh / CAP, { base });
  const b = wordBlock(0, top, base, fg, id, !!o.reveal);
  const inner = `<path${o.reveal ? ' class="bkr-mark"' : ''} d="${mark}" fill="${hot}" fill-rule="evenodd"/>${b.svg}`;
  return wrap(inner, b.w + base * LEAN, base, o.width ?? 320, 'bk-logo-svg', !!o.reveal);
}

/** The mark alone. `tile` puts it on an ink app-icon tile (favicon, avatars). */
export function markSvg(o: { size?: number; color?: LogoColor; tile?: boolean } = {}) {
  const { hot } = inks(o.color ?? 'color');
  const s = o.size ?? 48;
  const d = s <= 32 ? MARK_SMALL_D : MARK_D;
  if (!o.tile) {
    return `<svg class="bk-logo-mark" xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${r2(MARK_W + 4)} 104" width="${s}" height="${s}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Blastkart Arena"><path d="${d}" fill="${hot}" fill-rule="evenodd"/></svg>`;
  }
  return `<svg class="bk-logo-mark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="${s}" height="${s}" role="img" aria-label="Blastkart Arena">${tileInner(d, hot)}</svg>`;
}

/** Ink tile + mark, 128 box: 12 px of mark at 16 px, optically centred (the lean pushes mass right). */
function tileInner(d: string, hot: string) {
  const sc = 0.96;
  const x = (128 - MARK_W * sc) / 2 - 2;
  return `<rect width="128" height="128" rx="16" fill="${BRAND.tile}"/><path transform="translate(${r2(x)} 16) scale(${sc})" d="${d}" fill="${hot}" fill-rule="evenodd"/>`;
}

/** Standalone favicon file contents (public/favicon.svg). */
export function faviconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${tileInner(MARK_SMALL_D, BRAND.blaze)}</svg>`;
}

// ---------------------------------------------------------------- compatibility (existing call sites)
/** Existing call sites: `emblem: false` = wordmark only, `mono` = currentColor. */
export function logoSvg(o: { width?: number; mono?: boolean; emblem?: boolean; reveal?: boolean } = {}) {
  const color: LogoColor = o.mono ? 'current' : 'color';
  return o.emblem === false ? wordmarkSvg({ width: o.width, color, reveal: o.reveal }) : lockupSvg({ width: o.width, color, reveal: o.reveal });
}
/** Alias of lockupStackSvg (existing call sites). */
export function logoStackSvg(o: { width?: number; mono?: boolean } = {}) {
  return lockupStackSvg({ width: o.width, color: o.mono ? 'current' : 'color' });
}
/** Alias of markSvg (existing call sites). `plate` = ink tile. */
export function logoMarkSvg(o: { size?: number; mono?: boolean; plate?: boolean } = {}) {
  return markSvg({ size: o.size, color: o.mono ? 'current' : 'color', tile: o.plate });
}
