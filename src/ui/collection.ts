/**
 * Collection, paint picker, shop and daily drop popups + coin feedback helpers.
 * Economy lives in profile.ts; equipped look lives in settings.ts (lookFromSettings).
 *
 * Call setCollectionContext({ settings, onLookChange }) once (menu.ts does) so popups edit the
 * same Settings object the menu holds; otherwise they load/save settings themselves.
 */
import './collection.css';
import './hover'; // tooltips for [data-tip]
import '../brand/fonts';
import { loadSettings, lookFromSettings, saveSettings, type Settings } from '../settings';
import { BODIES, DEFAULT_RIM_FOR_BODY, RARITY_COLOR, type CosmeticItem, type FinishItem, type RimItem, type TrailItem, type VisorItem } from '../game/cosmetics';
import { KartPreview } from './preview';
import { victoryThumb } from './victoryArt';
import { mountVictoryPreview, victoryPoster } from '../game/victory';
import { UI_ICONS as I } from './icons';
import { esc } from './dom';
import { MARK_D, MARK_W } from '../brand/logo';
import { notify } from './notify';
import { shardBurst, uiSfx } from './rewardFx';
import { mountChallengeList } from './challenges';
import { cancelPendingThumbs, onThumbReady, requestThumb, spinView, thumbKey, type ThumbFrame } from './thumbs3d';
import { THUMB_FRAME } from './thumbIds';
import {
  BUNDLES,
  CATEGORIES,
  bundleValue,
  challengeResets,
  claimChallenge,
  claimDailyDrop,
  collectionProgress,
  findCatalogItem,
  getChallenges,
  getDailyState,
  getProfile,
  getShopRotation,
  equipVictory,
  addCoins,
  addCores,
  dailyAvailable,
  itemKey,
  markSeen,
  onProfileChange,
  owns,
  priceOf,
  purchase,
  purchaseBundle,
  type Category,
  type CategoryDef,
  type DailyReward,
  type PurchaseResult,
} from './profile';

// ====================================================================== context

export interface CollectionContext {
  settings: Settings;
  /** called after the equipped look or paint changes (menu refreshes its preview) */
  onLookChange?(): void;
}
let ctx: CollectionContext | null = null;

/** Share the live Settings object (and a refresh hook) with every popup. */
export function setCollectionContext(c: CollectionContext | null) {
  ctx = c;
}
function settings(): Settings {
  if (!ctx) ctx = { settings: loadSettings() };
  return ctx.settings;
}
function commitLook() {
  saveSettings(settings());
  ctx?.onLookChange?.();
  window.dispatchEvent(new CustomEvent('bka:look', { detail: lookFromSettings(settings()) }));
}

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
/** Full number up to 999,999; compact above (1.2M, 25M) so big wallets never overflow their boxes. */
const fmt = (n: number) => {
  const v = Number.isFinite(n) ? Math.round(n) : 0;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(Math.abs(v) >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  return v.toLocaleString('en-US');
};
const ico = (svg: string, cls = '') => `<span class="cx-ico ${cls}">${svg}</span>`;
const lockSvg =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M6 10V7.5a6 6 0 0 1 12 0V10h1.5a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19.5 22h-15A1.5 1.5 0 0 1 3 20.5v-9A1.5 1.5 0 0 1 4.5 10zm3 0h6V7.5a3 3 0 0 0-6 0zm1.6 4.2h2.8v4.2h-2.8z"/></svg>';

// ====================================================================== popups

export interface PopupHandle {
  el: HTMLElement;
  close(): void;
  readonly closed: Promise<void>;
}
const stack: { close(): void; dismissible: boolean }[] = [];
let keyHooked = false;
function hookKeys() {
  if (keyHooked) return;
  keyHooked = true;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !stack.length) return;
      e.stopPropagation();
      e.preventDefault();
      const top = stack[stack.length - 1];
      if (top.dismissible) top.close();
    },
    true,
  );
}

function popup(root: HTMLElement, cls: string, html: string, opts: { onClose?(): void; dismissible?: boolean } = {}): PopupHandle {
  hookKeys();
  const wrap = document.createElement('div');
  wrap.className = `cx-pop ${cls}`;
  wrap.innerHTML = `<div class="cx-scrim"></div><div class="cx-box" role="dialog" aria-modal="true">${html}</div>`;
  (root.isConnected ? root : document.body).appendChild(wrap);
  let resolve!: () => void;
  const closed = new Promise<void>((r) => (resolve = r));
  let done = false;
  const entry = { close: () => close(), dismissible: opts.dismissible !== false };
  const close = () => {
    if (done) return;
    done = true;
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    opts.onClose?.();
    wrap.classList.remove('in');
    wrap.classList.add('out');
    setTimeout(() => wrap.remove(), reduced() ? 0 : 200);
    resolve();
  };
  stack.push(entry);
  wrap.querySelector('.cx-scrim')!.addEventListener('click', () => entry.dismissible && close());
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  // keep game key handlers away from popup inputs
  const stop = (e: KeyboardEvent) => e.key !== 'Escape' && e.stopPropagation();
  wrap.addEventListener('keydown', stop);
  wrap.addEventListener('keyup', stop);
  requestAnimationFrame(() => wrap.classList.add('in'));
  return { el: wrap, close, closed };
}

const closeBtn = `<button class="cx-x" data-close title="Close (Esc)">${I.close}</button>`;

/** Small confirm dialog. Resolves true on confirm. */
export function confirmPopup(
  root: HTMLElement,
  o: { title: string; body: string; art?: string; confirm: string; cancel?: string; rarity?: string },
): Promise<boolean> {
  return new Promise((res) => {
    let ok = false;
    const h = popup(
      root,
      'cx-confirm',
      `${o.art ? `<div class="cx-confirm-art ${o.rarity ? 'r-' + o.rarity : ''}">${o.art}</div>` : ''}
       <div class="cx-confirm-copy"><h3>${o.title}</h3><div class="cx-confirm-body">${o.body}</div></div>
       <div class="cx-acts"><button class="cx-btn" data-close>${o.cancel ?? 'Cancel'}</button><button class="cx-btn hi" data-ok>${o.confirm}</button></div>`,
      { onClose: () => res(ok) },
    );
    const okBtn = h.el.querySelector('[data-ok]') as HTMLButtonElement;
    okBtn.addEventListener('click', () => {
      ok = true;
      h.close();
    });
    setTimeout(() => okBtn.focus(), 30);
  });
}

// ====================================================================== coin feedback

/** Animates a number in `el` from `from` to `to` (formatted with separators). */
export function countUp(el: HTMLElement, from: number, to: number, ms = 700, prefix = '') {
  const token = Symbol();
  (el as any).__cu = token;
  if (reduced() || from === to || ms <= 0) {
    el.textContent = prefix + fmt(to);
    return;
  }
  const t0 = performance.now();
  const step = () => {
    if ((el as any).__cu !== token) return;
    const k = Math.min(1, (performance.now() - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  step();
}

function centre(e: Element) {
  const r = e.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * Flies a burst of coins from one element to another (e.g. reward crate to wallet, wallet to item).
 * Resolves when the last coin lands. Respects prefers-reduced-motion (resolves at once with a single pulse).
 */
export function coinBurst(fromEl: Element, toEl: Element, amount: number, opt: { fast?: boolean } = {}): Promise<void> {
  const bump = () => {
    toEl.classList.remove('cx-bump');
    void (toEl as HTMLElement).offsetWidth;
    toEl.classList.add('cx-bump');
  };
  if (reduced() || !fromEl.isConnected || !toEl.isConnected) {
    bump();
    return Promise.resolve();
  }
  const a = centre(fromEl);
  const b = centre(toEl);
  const n = Math.max(5, Math.min(16, Math.round(Math.abs(amount) / 40)));
  const layer = document.createElement('div');
  layer.className = 'cx-coin-layer';
  document.body.appendChild(layer);
  const runs: Promise<void>[] = [];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('span');
    c.className = 'cx-coin';
    c.innerHTML = I.coin;
    layer.appendChild(c);
    const ang = Math.random() * Math.PI * 2;
    const rad = 40 + Math.random() * 60;
    const sx = a.x + Math.cos(ang) * rad;
    const sy = a.y + Math.sin(ang) * rad * 0.7 - 20;
    const mx = (sx + b.x) / 2 + (Math.random() - 0.5) * 120;
    const my = Math.min(sy, b.y) - 60 - Math.random() * 80;
    const dur = (760 + Math.random() * 260) * (opt.fast ? 0.62 : 1);
    const anim = c.animate(
      [
        { transform: `translate(${a.x}px, ${a.y}px) scale(.3) rotate(0deg)`, opacity: 0 },
        { transform: `translate(${sx}px, ${sy}px) scale(1.15) rotate(${(Math.random() - 0.5) * 90}deg)`, opacity: 1, offset: 0.28 },
        { transform: `translate(${mx}px, ${my}px) scale(1) rotate(${(Math.random() - 0.5) * 180}deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${b.x}px, ${b.y}px) scale(.55) rotate(0deg)`, opacity: 0.9 },
      ],
      { duration: dur, delay: i * (opt.fast ? 22 : 38), easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'both' },
    );
    runs.push(
      anim.finished.then(
        () => {
          c.remove();
          bump();
        },
        () => c.remove(),
      ),
    );
  }
  return Promise.all(runs).then(() => layer.remove());
}

// ---------------------------------------------------------------- wallet chip

interface Wallet {
  el: HTMLElement;
  coinEl: HTMLElement;
  /** while held, wallet doesn't follow profile changes (call release() to tick to the new value) */
  hold(): void;
  release(): void;
  destroy(): void;
}
function wallet(): Wallet {
  const p = getProfile();
  const w = document.createElement('div');
  w.className = 'cx-wallet';
  w.innerHTML = `<span class="cx-cur" data-c="coins">${ico(I.coin)}<b>${fmt(p.coins)}</b></span><span class="cx-cur" data-c="cores">${ico(I.core)}<b>${fmt(p.cores)}</b></span>`;
  const cb = w.querySelector('[data-c=coins] b') as HTMLElement;
  const kb = w.querySelector('[data-c=cores] b') as HTMLElement;
  let shown = { c: p.coins, k: p.cores };
  let held = false;
  const sync = () => {
    const q = getProfile();
    if (q.coins !== shown.c) countUp(cb, shown.c, q.coins, 650);
    if (q.cores !== shown.k) countUp(kb, shown.k, q.cores, 500);
    shown = { c: q.coins, k: q.cores };
  };
  const off = onProfileChange(() => !held && sync());
  return {
    el: w,
    coinEl: w.querySelector('[data-c=coins]') as HTMLElement,
    hold: () => (held = true),
    release: () => {
      held = false;
      sync();
    },
    destroy: off,
  };
}

// ====================================================================== thumbnails (original SVG art)

interface Colors {
  paint: string;
  accent: string;
  helmet: string;
}
function colors(): Colors {
  const s = settings();
  return { paint: s.paint, accent: s.accent || shade(s.paint, 0.45), helmet: s.helmet };
}

function hexToRgb(h: string) {
  const v = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
function rgbToHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
}
function shade(h: string, k: number) {
  const [r, g, b] = hexToRgb(h);
  return rgbToHex(r * k, g * k, b * k);
}
function lum(h: string) {
  const [r, g, b] = hexToRgb(h);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

let uid = 0;
const svg = (body: string, vb = '0 0 120 80') => `<svg viewBox="${vb}" aria-hidden="true">${body}</svg>`;

/** Kart side-pod with the livery pattern clipped inside. */
function liveryThumb(id: string, c: Colors) {
  const k = `lv${uid++}`;
  const P = c.paint;
  const A = c.accent;
  const light = lum(P) > 0.6;
  const ink = light ? '#1b2029' : '#f2efe8';
  let pat = '';
  switch (id) {
    case 'stripes':
      pat = `<rect x="0" y="41" width="120" height="3.5" fill="${ink}"/><rect x="0" y="46.5" width="120" height="3.5" fill="${ink}"/>`;
      break;
    case 'board':
      pat = `<rect x="72" y="36" width="22" height="15" rx="3" fill="#f2efe8"/><text x="83" y="48.5" font-family="Saira Extra Condensed" font-style="italic" font-weight="900" font-size="13" fill="#141a24" text-anchor="middle">7</text>`;
      break;
    case 'fade':
      pat = `<defs><linearGradient id="${k}g"><stop offset=".25" stop-color="${P}"/><stop offset="1" stop-color="${A}"/></linearGradient></defs><rect width="120" height="80" fill="url(#${k}g)"/>`;
      break;
    case 'retro':
      pat = `<path d="M0 40 Q60 28 120 38" stroke="${ink}" stroke-width="2" fill="none"/><path d="M0 45 Q60 33 120 43" stroke="${A}" stroke-width="2" fill="none"/>`;
      break;
    case 'chevron':
      pat = [0, 1, 2].map((i) => `<path d="M${30 + i * 18} 26 l12 16 -12 16 h-8 l12 -16 -12 -16z" fill="${i === 1 ? ink : A}"/>`).join('');
      break;
    case 'carbon2':
      pat = `<defs><pattern id="${k}c" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#16191f"/><rect width="3" height="3" fill="#262a32"/><rect x="3" y="3" width="3" height="3" fill="#262a32"/></pattern></defs><rect y="42" width="120" height="40" fill="url(#${k}c)"/><rect y="40" width="120" height="2.5" fill="${A}"/>`;
      break;
    case 'hazard':
      pat = `<defs><pattern id="${k}h" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="#f2c230"/><rect width="5" height="10" fill="#15171c"/></pattern></defs><rect x="80" width="40" height="80" fill="url(#${k}h)"/><rect x="0" width="22" height="80" fill="url(#${k}h)"/>`;
      break;
    case 'checker':
      for (let x = 0; x < 10; x++) for (let y = 0; y < 7; y++) if ((x + y) % 2 === 0) pat += `<rect x="${60 + x * 6}" y="${22 + y * 6}" width="6" height="6" fill="${ink}" opacity="${(1 - x * 0.09).toFixed(2)}"/>`;
      break;
    case 'slash':
      pat = [0, 1, 2].map((i) => `<path d="M${46 + i * 12} 60 L${62 + i * 12} 24 h5 L${51 + i * 12} 60z" fill="${A}"/>`).join('');
      break;
    case 'hexcamo': {
      const tones = [shade(P, 0.72), A, shade(P, 0.86)];
      let n = 0;
      for (let y = 20; y < 64; y += 9)
        for (let x = (y / 9) % 2 ? 4 : 9; x < 120; x += 10)
          if ((x * 7 + y * 13) % 5 < 3) pat += `<path d="M${x} ${y} l4 -2.5 4 2.5 v5 l-4 2.5 -4 -2.5z" fill="${tones[n++ % 3]}"/>`;
      break;
    }
    case 'digicamo': {
      const tones = [shade(P, 0.62), A, shade(P, 0.82)];
      for (let x = 0; x < 120; x += 5) for (let y = 20; y < 64; y += 5) if ((x * 31 + y * 17) % 11 < 4) pat += `<rect x="${x}" y="${y}" width="5" height="5" fill="${tones[(x + y) % 3]}"/>`;
      break;
    }
    case 'shard':
      pat = `<path d="M30 60 L48 24 L58 60z" fill="${shade(P, 0.7)}"/><path d="M58 60 L70 26 L92 60z" fill="${A}"/><path d="M70 26 L104 30 L92 60z" fill="${shade(P, 1.15)}"/>`;
      break;
    case 'flames':
      pat = `<path d="M0 60 L0 34 C14 36 18 28 24 22 C26 32 34 34 40 28 C40 38 50 40 58 32 C58 42 70 44 80 36 C78 48 92 50 100 46 L120 60z" fill="${A}"/><path d="M0 60 L0 44 C12 44 18 38 22 34 C24 42 34 44 40 40 C42 48 54 48 60 44 C62 52 76 54 86 52 L100 60z" fill="#ffae00" opacity=".85"/>`;
      break;
    case 'flake':
      pat = `<defs><radialGradient id="${k}f" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="${shade(P, 1.3)}"/><stop offset="1" stop-color="${shade(P, 0.6)}"/></radialGradient></defs><rect width="120" height="80" fill="url(#${k}f)"/>`;
      for (let i = 0; i < 70; i++) pat += `<circle cx="${(i * 37) % 120}" cy="${20 + ((i * 53) % 44)}" r="${(i % 3) * 0.35 + 0.4}" fill="#fff" opacity="${0.25 + (i % 4) * 0.15}"/>`;
      break;
  }
  // open-wheel kart in profile, facing right: sidepod/engine cover (patterned), rear wing, driver lid
  const body = 'M10 54 L12 44 Q14 38 24 38 L46 37 Q52 31 62 31 L80 33 Q90 35 96 40 L112 43 Q118 45 116 52 L114 54z';
  return svg(
    `<defs><clipPath id="${k}"><path d="${body}"/></clipPath><linearGradient id="${k}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient></defs>
     <ellipse cx="62" cy="70" rx="56" ry="4.5" fill="#000" opacity=".22"/>
     <path d="M15 38 h5 v-12 h-5z" fill="#2a2f38"/><path d="M4 19 Q4 17 6 17 L34 18 Q36 18 36 20 L35 25 L5 25z" fill="${A}"/><path d="M4 25 h31" stroke="#15171c" stroke-width="1.5"/>
     <circle cx="60" cy="27" r="9" fill="${c.helmet}" stroke="rgba(20,23,28,.3)" stroke-width="1"/><path d="M60 24 h9 q1 4 -1 6 h-8z" fill="#0b0f16"/>
     <g clip-path="url(#${k})"><rect width="120" height="80" fill="${P}"/>${pat}<rect width="120" height="80" fill="url(#${k}s)"/></g>
     <path d="${body}" fill="none" stroke="rgba(20,23,28,.28)" stroke-width="1"/>
     <path d="M104 50 h14 v4 h-14z" fill="#2a2f38"/>
     ${wheel(26, 56, 13)}${wheel(96, 58, 10.5)}`,
  );
}
function wheel(x: number, y: number, r: number) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="#111317"/><circle cx="${x}" cy="${y}" r="${r * 0.55}" fill="#8e959e"/><circle cx="${x}" cy="${y}" r="${r * 0.18}" fill="#2a2f38"/>`;
}

function finishThumb(f: FinishItem, c: Colors) {
  const k = `fi${uid++}`;
  const P = f.id === 'chrome' ? '#c9ced6' : c.paint;
  const sharp = 1 - f.roughness;
  const hi = f.id === 'matte' ? 0.12 : 0.25 + sharp * 0.65;
  const irid =
    f.iridescence ?
      `<circle cx="60" cy="40" r="30" fill="url(#${k}i)" opacity=".55" style="mix-blend-mode:screen"/>`
    : '';
  const chrome =
    f.id === 'chrome' ?
      `<defs><linearGradient id="${k}m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f6fa"/><stop offset=".46" stop-color="#8b94a3"/><stop offset=".5" stop-color="#2a2f38"/><stop offset=".75" stop-color="#6b5440"/><stop offset="1" stop-color="#d9c3a2"/></linearGradient></defs><circle cx="60" cy="40" r="30" fill="url(#${k}m)"/>`
    : '';
  return svg(
    `<defs>
      <radialGradient id="${k}" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="${shade(P, 1 + sharp * 0.35)}"/><stop offset=".6" stop-color="${P}"/><stop offset="1" stop-color="${shade(P, 0.35 + f.metalness * 0.2)}"/></radialGradient>
      <radialGradient id="${k}h" cx=".36" cy=".28" r="${(0.1 + f.roughness * 0.35).toFixed(2)}"><stop offset="0" stop-color="#fff" stop-opacity="${hi.toFixed(2)}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <linearGradient id="${k}i" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7fe0ff"/><stop offset=".5" stop-color="#ffb0e0"/><stop offset="1" stop-color="#ffe08a"/></linearGradient>
     </defs>
     <ellipse cx="60" cy="74" rx="26" ry="3.5" fill="#000" opacity=".4"/>
     <circle cx="60" cy="40" r="30" fill="url(#${k})"/>${chrome}${irid}
     <circle cx="60" cy="40" r="30" fill="url(#${k}h)"/>`,
  );
}

function rimThumb(r: RimItem) {
  const col = '#' + r.color.toString(16).padStart(6, '0');
  const cx = 60;
  const cy = 40;
  let d = '';
  const spoke = (a: number, w: number, r0: number, r1: number) => {
    const x0 = cx + Math.cos(a) * r0;
    const y0 = cy + Math.sin(a) * r0;
    const x1 = cx + Math.cos(a) * r1;
    const y1 = cy + Math.sin(a) * r1;
    return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
  };
  if (r.style === 'split6') for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; d += spoke(a - 0.09, 2.6, 7, 24) + spoke(a + 0.09, 2.6, 7, 24); }
  else if (r.style === 'mono5') for (let i = 0; i < 5; i++) d += spoke((i / 5) * Math.PI * 2 - Math.PI / 2, 7, 6, 23);
  else if (r.style === 'mesh') for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; d += spoke(a, 1.6, 7, 24) + spoke(a + 0.22, 1.2, 12, 24); }
  else if (r.style === 'beadlock') {
    for (let i = 0; i < 8; i++) d += spoke((i / 8) * Math.PI * 2, 4.5, 7, 19);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; d += `<circle cx="${(cx + Math.cos(a) * 22.5).toFixed(1)}" cy="${(cy + Math.sin(a) * 22.5).toFixed(1)}" r="1.3" fill="#e8e2d0"/>`; }
  } else d += `<circle cx="${cx}" cy="${cy}" r="23" fill="${col}"/>` + [0, 1, 2, 3].map((i) => { const a = (i / 4) * Math.PI * 2 + 0.6; return `<circle cx="${(cx + Math.cos(a) * 15).toFixed(1)}" cy="${(cy + Math.sin(a) * 15).toFixed(1)}" r="3" fill="#20242c"/>`; }).join('');
  return svg(
    `<ellipse cx="60" cy="76" rx="28" ry="3" fill="#000" opacity=".4"/>
     <circle cx="60" cy="40" r="34" fill="#121317"/><circle cx="60" cy="40" r="34" fill="none" stroke="#24262c" stroke-width="2" stroke-dasharray="3 3"/>
     <circle cx="60" cy="40" r="26" fill="#1d2027"/><circle cx="60" cy="40" r="25.5" fill="none" stroke="${col}" stroke-width="2.4"/>
     ${d}<circle cx="60" cy="40" r="7" fill="${col}"/><circle cx="60" cy="40" r="2.6" fill="#15171c"/>`,
  );
}

const HELMET_SHELL = 'M24 60 C22 34 38 14 62 14 C86 14 100 30 100 52 L100 62 Q100 66 96 66 L30 66 Q24 66 24 60z';
const HELMET_VISOR = 'M60 32 Q62 28 68 28 L98 28 Q100 36 100 46 L66 46 Q60 46 60 40z';
function helmetThumb(design: string, c: Colors, visor?: { fill: string; irid: number }) {
  const k = `hm${uid++}`;
  const H = design === 'gold' ? '#c9a24a' : c.helmet;
  const A = c.accent;
  const P = c.paint;
  let pat = '';
  switch (design) {
    case 'stripe': pat = `<rect x="52" y="0" width="7" height="80" fill="${P}" transform="rotate(-18 60 40)"/>`; break;
    case 'split': pat = `<rect x="0" y="0" width="58" height="80" fill="${P}"/>`; break;
    case 'number': pat = `<circle cx="44" cy="48" r="10" fill="#f2efe8"/><text x="44" y="53.5" text-anchor="middle" font-family="Saira Extra Condensed" font-weight="900" font-style="italic" font-size="15" fill="#141a24">7</text>`; break;
    case 'chevron': pat = `<path d="M22 34 L44 46 L22 58 L22 50 L32 46 L22 42z" fill="${P}"/><path d="M34 30 L58 46 L34 62 L34 54 L46 46 L34 38z" fill="${A}"/>`; break;
    case 'wings': pat = `<path d="M30 52 C40 34 56 26 76 22 C62 30 52 40 48 54z" fill="${P}"/><path d="M38 60 C46 46 58 40 72 38 C62 44 56 50 54 60z" fill="${A}"/>`; break;
    case 'checker': for (let x = 0; x < 6; x++) for (let y = 0; y < 4; y++) if ((x + y) % 2) pat += `<rect x="${24 + x * 6}" y="${46 + y * 5}" width="6" height="5" fill="#15171c"/>`; break;
    case 'carbon': pat = `<defs><pattern id="${k}c" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#15181d"/><rect width="2.5" height="2.5" fill="#2a2e36"/><rect x="2.5" y="2.5" width="2.5" height="2.5" fill="#2a2e36"/></pattern></defs><rect width="120" height="80" fill="url(#${k}c)"/><rect x="0" y="56" width="120" height="3" fill="${P}"/>`; break;
    case 'flames': pat = `<path d="M24 66 L24 46 C32 48 34 40 38 34 C40 42 46 44 50 40 C50 48 58 50 64 46 C64 54 74 56 82 54 L90 66z" fill="${P}"/><path d="M24 66 L24 54 C30 54 34 50 36 46 C38 52 44 54 50 52 C52 58 62 58 70 58 L76 66z" fill="#ffae00" opacity=".85"/>`; break;
    case 'gold': pat = `<rect x="0" y="54" width="120" height="3" fill="#f2efe8" opacity=".6"/>`; break;
  }
  const vf = visor?.fill ?? '#0b0f16';
  return svg(
    `<defs><clipPath id="${k}"><path d="${HELMET_SHELL}"/></clipPath>
      <radialGradient id="${k}g" cx=".35" cy=".25" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></radialGradient>
      <linearGradient id="${k}v" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(vf, 1.9)}"/><stop offset=".5" stop-color="${vf}"/><stop offset="1" stop-color="${shade(vf, 0.6)}"/></linearGradient>
      <linearGradient id="${k}i" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7fe0ff"/><stop offset=".5" stop-color="#d48cff"/><stop offset="1" stop-color="#ffc06a"/></linearGradient></defs>
     <ellipse cx="62" cy="72" rx="38" ry="4" fill="#000" opacity=".4"/>
     <g clip-path="url(#${k})"><rect width="120" height="80" fill="${H}"/>${pat}<rect width="120" height="80" fill="url(#${k}g)"/></g>
     <path d="${HELMET_SHELL}" fill="none" stroke="rgba(20,23,28,.25)" stroke-width="1"/>
     <path d="${HELMET_VISOR}" fill="url(#${k}v)"/>${visor && visor.irid > 0 ? `<path d="${HELMET_VISOR}" fill="url(#${k}i)" opacity="${(visor.irid * 0.35).toFixed(2)}"/>` : ''}
     <path d="M66 31 L90 31" stroke="#fff" stroke-opacity=".45" stroke-width="2" stroke-linecap="round"/>
     <rect x="28" y="64" width="72" height="4" rx="2" fill="#15171c"/>`,
  );
}

function visorThumb(v: VisorItem, c: Colors) {
  const fill = '#' + v.color.toString(16).padStart(6, '0');
  return helmetThumb('solid', { ...c, helmet: '#2a2f38' }, { fill, irid: v.iridescence });
}

function suitThumb(id: string, c: Colors) {
  const k = `su${uid++}`;
  const P = c.paint;
  const A = c.accent;
  let base = P;
  let extra = '';
  switch (id) {
    case 'team': extra = `<path d="M22 40 L36 30 L36 80 L22 80z M98 40 L84 30 L84 80 L98 80z" fill="#1b2029"/>`; break;
    case 'stealth': base = '#15181d'; extra = `<path d="M36 26 L36 80 M84 26 L84 80" stroke="${P}" stroke-width="2"/>`; break;
    case 'classic': base = '#ece9e1'; extra = `<rect x="52" y="20" width="6" height="60" fill="${P}"/><rect x="62" y="20" width="6" height="60" fill="${A}"/>`; break;
    case 'retro': extra = `<rect x="0" y="40" width="120" height="7" fill="#ece9e1"/><rect x="0" y="47" width="120" height="7" fill="${A}"/>`; break;
    case 'marshal': base = '#d9dc3c'; extra = `<rect x="0" y="44" width="120" height="5" fill="#c6ccd4"/><rect x="0" y="58" width="120" height="5" fill="#c6ccd4"/>`; break;
    case 'heritage': base = '#e3d8bd'; extra = `<path d="M36 26 L36 80 M84 26 L84 80" stroke="#c9a24a" stroke-width="2.2"/><rect x="0" y="66" width="120" height="3" fill="#c9a24a"/>`; break;
  }
  const torso = 'M20 80 L22 40 Q24 30 36 26 L50 20 Q60 26 70 20 L84 26 Q96 30 98 40 L100 80z';
  return svg(
    `<defs><clipPath id="${k}"><path d="${torso}"/></clipPath><linearGradient id="${k}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".3"/><stop offset=".45" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></linearGradient></defs>
     <g clip-path="url(#${k})"><rect width="120" height="80" fill="${base}"/>${extra}<rect width="120" height="80" fill="url(#${k}g)"/></g>
     <path d="${torso}" fill="none" stroke="rgba(20,23,28,.25)" stroke-width="1"/>
     <path d="M50 20 Q60 30 70 20 L68 16 Q60 22 52 16z" fill="#15171c"/><path d="M60 26 L60 80" stroke="#000" stroke-opacity=".25" stroke-width="1.2"/>`,
  );
}

function trailThumb(t: TrailItem) {
  const k = `tr${uid++}`;
  return svg(
    `<defs><linearGradient id="${k}" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="${t.color}" stop-opacity=".95"/><stop offset="1" stop-color="${t.color}" stop-opacity="0"/></linearGradient></defs>
     <path d="M100 30 C70 30 40 22 6 26 L6 30 C40 28 70 36 100 36z" fill="url(#${k})"/>
     <path d="M100 44 C70 44 40 52 6 48 L6 52 C40 56 70 50 100 50z" fill="url(#${k})"/>
     <path d="M100 38 C70 38 46 40 14 39 L14 41 C46 42 70 42 100 42z" fill="url(#${k})" opacity=".6"/>
     <path d="M98 24 L114 40 L98 56 L104 40z" fill="#f2efe8"/>`,
  );
}

function hashKey(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 't' + (h >>> 0).toString(36);
}
let thumbHooked = false;
const FRAME: Partial<Record<Category, ThumbFrame>> = { livery: 'kart', finish: 'kart', rim: 'rim', helmet: 'helmet', shell: 'helmet', visor: 'helmet', suit: 'suit', wing: 'rear', nose: 'kart', exhaust: 'rear' };

/**
 * Thumbnail for any catalog item key ("livery:flames"): a real render of our kart / driver with the item applied
 * (thumbs3d.ts, cached), showing the SVG art until the render lands. Trails stay SVG.
 */
export function itemThumb(key: string, opts: { skeleton?: boolean; frame?: ThumbFrame } = {}): string {
  const hit = findCatalogItem(key);
  if (!hit) return '';
  if (hit.cat.id === 'victory') return victoryArt(hit.item.id);
  // THUMB_FRAME also covers karts + drivers (pre-rendered by npm run thumbs:build)
  const frame = THUMB_FRAME[hit.cat.id] && (opts.frame ?? THUMB_FRAME[hit.cat.id]);
  if (!frame) return svgThumb(key);
  /** skeleton: shop / buy / unlock show a shimmer while the render lands, never the flat SVG */
  const art = opts.skeleton ? '<i class="cx-sk"></i>' : svgThumb(key);
  if (!thumbHooked) {
    thumbHooked = true;
    onThumbReady((tk, url) => {
      document.querySelectorAll(`[data-tk="${hashKey(tk)}"]`).forEach((el) => {
        el.outerHTML = `<img class="cx-img" src="${url}" alt="" draggable="false" decoding="async" loading="lazy">`;
      });
    });
  }
  const look = { ...lookFromSettings(settings()), [hit.cat.field]: hit.item.id };
  const tk = thumbKey(key, look, frame);
  const url = requestThumb(tk, look, frame);
  return url ? `<img class="cx-img" src="${url}" alt="" draggable="false" decoding="async" loading="lazy">` : `<span class="cx-3d" data-tk="${hashKey(tk)}">${art}</span>`;
}

/** Victory animation poster (a real render of the pose on the player's kart, victory.ts); shimmer until it lands. */
function victoryArt(id: string): string {
  const tag = `vp${hashKey(id + JSON.stringify(lookFromSettings(settings())))}`;
  victoryPoster(id, lookFromSettings(settings())).then(
    (url) => document.querySelectorAll(`[data-vp="${tag}"]`).forEach((el) => (el.outerHTML = `<img class="cx-img vp" src="${url}" alt="" draggable="false" decoding="async">`)),
    () => document.querySelectorAll(`[data-vp="${tag}"]`).forEach((el) => (el.innerHTML = svgThumb(`victory:${id}`))),
  );
  return `<span class="cx-3d" data-vp="${tag}"><i class="cx-sk"></i></span>`;
}

/** SVG art for an item (fallback while the 3D thumbnail renders, and for trails). */
export function svgThumb(key: string): string {
  const hit = findCatalogItem(key);
  if (!hit) return '';
  const c = colors();
  const it = hit.item;
  switch (hit.cat.id) {
    case 'livery': return liveryThumb(it.id, c);
    case 'finish': return finishThumb(it as FinishItem, c);
    case 'rim': return rimThumb(it as RimItem);
    case 'helmet': return helmetThumb(it.id, c);
    case 'suit': return suitThumb(it.id, c);
    case 'visor': return visorThumb(it as VisorItem, c);
    case 'trail': return trailThumb(it as TrailItem);
    case 'shell': return helmetThumb('stripe', c);
    case 'victory': return victoryThumb(it.id, c.paint);
    default: return '<svg viewBox="0 0 120 80" aria-hidden="true"></svg>';
  }
}

const RARITY_LABEL: Record<string, string> = { common: 'Common', rare: 'Rare', epic: 'Epic', legendary: 'Legendary' };

// ====================================================================== equip helpers

function equippedId(cat: CategoryDef): string {
  const s = settings();
  const v = s[cat.field];
  if (cat.id === 'rim' && !v) return DEFAULT_RIM_FOR_BODY[s.body] ?? 'split6';
  return v || cat.items[0].id;
}
function equip(cat: CategoryDef, id: string) {
  const s = settings();
  if (cat.id === 'victory') {
    equipVictory(id, s);
    commitLook();
    return;
  }
  (s as any)[cat.field] = id;
  commitLook();
}

// ====================================================================== buy flow

const KIND_LINE: Record<string, string> = {
  livery: 'Kart livery · fits all bodies',
  finish: 'Paint finish · fits all bodies',
  rim: 'Wheel rims · fits all bodies',
  helmet: 'Helmet design',
  shell: 'Helmet shell',
  suit: 'Driver suit',
  visor: 'Helmet visor',
  trail: 'Boost trail',
  wing: 'Rear wing · fits all bodies',
  nose: 'Nose cone · fits all bodies',
  exhaust: 'Exhaust · fits all bodies',
  victory: 'Victory animation · plays when you win',
};

/** UI sound hook: main.ts can route this to GameAudio.play (window 'bka:sfx', detail = SfxName). */
const sfx = (name: string) => window.dispatchEvent(new CustomEvent('bka:sfx', { detail: name }));

/** Close-up inset next to the kart in the buy modal (helmet bits on the driver are small on a whole kart). */
const INSET: Partial<Record<Category, ThumbFrame>> = { helmet: 'helmet', shell: 'helmet', visor: 'helmet', suit: 'suit', rim: 'rim' };

/** Live turntable of `key` applied to the player's kart (or a close-up frame) inside `host`. Returns stop(). */
export function mountSpin(host: HTMLElement, key: string, frame: ThumbFrame, body?: number, speed?: number) {
  const hit = findCatalogItem(key);
  if (!hit) return () => {};
  const cv = document.createElement('canvas');
  cv.className = 'cx-spin';
  host.appendChild(cv);
  const base = lookFromSettings(settings());
  const look = { ...base, body: body ?? base.body, [hit.cat.field]: hit.item.id };
  const v = spinView(cv, look, frame, { speed });
  return () => {
    v.stop();
    cv.remove();
  };
}

/** Game-style buy modal: the player's real kart wearing the item on a slow turntable (+ close-up for helmets / rims),
 *  rarity, name, what it is, price plate, balance after, BUY / Cancel. */
function buyModal(root: HTMLElement, key: string): Promise<boolean> {
  const hit = findCatalogItem(key)!;
  const it = hit.item;
  const price = priceOf(key);
  const coins = getProfile().coins;
  const short = price - coins;
  const onKart = !!FRAME[hit.cat.id];
  const isVic = hit.cat.id === 'victory';
  const inset = INSET[hit.cat.id];
  let body = settings().body;
  let stops: (() => void)[] = [];
  return new Promise((res) => {
    let ok = false;
    const h = popup(
      root,
      `bm r-${it.rarity}`,
      `<button class="bm-x" data-close aria-label="Close">${I.close}</button>
       <div class="bm-stage">
         <span class="bm-floor"></span>
         <span class="bm-art ${isVic ? 'vic' : ''}">${onKart || isVic ? '' : itemThumb(key, { skeleton: true })}</span>
         ${inset ? `<span class="bm-inset"><span class="bm-inset-art"></span></span>` : ''}
         ${onKart ? `<div class="bm-bodies"><button data-bd="-1" aria-label="Previous kart">${I.back}</button><span>Preview on <b></b></span><button data-bd="1" aria-label="Next kart">${I.next}</button></div>` : ''}
       </div>
       <div class="bm-copy">
         <span class="sh-cap"><i>${RARITY_LABEL[it.rarity]}</i></span>
         <h3>${esc(it.name)}</h3>
         <span class="bm-kind">${KIND_LINE[hit.cat.id] ?? hit.cat.single}</span>
         <p class="bm-desc">${esc(it.blurb ?? defaultBlurb(hit.cat.id, it))}</p>
         <div class="bm-ledger">
           <span class="sh-plate ${short > 0 ? 'short' : ''}">${ico(I.coin)}<b>${fmt(price)}</b></span>
           ${short > 0 ? `<span class="bm-need">Need <b>${fmt(short)}</b> more</span>` : `<span class="bm-after">${ico(I.coin)}<b>${fmt(coins)}</b><i>→</i><b>${fmt(coins - price)}</b></span>`}
         </div>
         <div class="bm-acts">
           <button class="bm-buy" data-ok ${short > 0 ? 'disabled' : ''}><span>Buy</span></button>
           <button class="bm-cancel" data-close>Cancel</button>
         </div>
       </div>`,
      {
        onClose: () => {
          stops.forEach((f) => f());
          res(ok);
        },
      },
    );
    const el = h.el;
    const show = () => {
      stops.forEach((f) => f());
      stops = [];
      if (isVic) stops.push(mountVictoryPreview(el.querySelector('.bm-art') as HTMLElement, it.id, lookFromSettings(settings()), { autoplay: true }));
      if (!onKart) return;
      stops.push(mountSpin(el.querySelector('.bm-art') as HTMLElement, key, 'kart', body));
      // same speed + start as the kart so the close-up always shows the same side of the item
      if (inset) stops.push(mountSpin(el.querySelector('.bm-inset-art') as HTMLElement, key, inset, body));
      const nm = el.querySelector('.bm-bodies b');
      if (nm) nm.textContent = BODIES[body]?.name ?? '';
    };
    el.querySelectorAll<HTMLButtonElement>('[data-bd]').forEach((b) =>
      b.addEventListener('click', () => {
        body = (body + Number(b.dataset.bd) + BODIES.length) % BODIES.length;
        show();
      }),
    );
    show();
    const okBtn = el.querySelector('[data-ok]') as HTMLButtonElement;
    okBtn.addEventListener('click', () => {
      if (okBtn.disabled) return;
      ok = true;
      h.close();
    });
    setTimeout(() => (short > 0 ? (el.querySelector('.bm-cancel') as HTMLElement) : okBtn).focus(), 30);
  });
}

/** Full-screen UNLOCKED moment: dim, rarity shards burst, item pops in, title slides, coins tick down, then EQUIP NOW / CONTINUE. */
function unlockReveal(root: HTMLElement, key: string, coinsFrom: number, coinsTo: number, over: { name?: string; kind?: string; art?: string; rarity?: string; noEquip?: boolean; title?: string } = {}): Promise<'equip' | 'continue'> {
  // key may be '' when `over` describes the whole reward (currency exchange)
  const hit = findCatalogItem(key) ?? { cat: { id: 'livery', single: '' } as CategoryDef, item: { id: '', name: '', rarity: 'common', price: 0 } as unknown as CosmeticItem };
  const it = hit.item;
  sfx('crate_break');
  return new Promise((res) => {
    let choice: 'equip' | 'continue' = 'continue';
    const shards = Array.from({ length: 14 }, (_, i) => `<i style="--a:${(i * 360) / 14 + (i % 2 ? 9 : 0)}deg;--l:${i % 3 === 0 ? 1 : i % 3 === 1 ? 0.72 : 0.5};--d:${(i % 5) * 18}ms"></i>`).join('');
    const h = popup(
      root,
      `ul r-${over.rarity ?? it.rarity}`,
      `<div class="ul-coins">${ico(I.coin)}<b>${fmt(coinsFrom)}</b></div>
       <div class="ul-burst">${shards}</div>
       <div class="ul-art">${over.art ?? itemThumb(key, { skeleton: true })}</div>
       <div class="ul-copy"><h2>${over.title ?? 'Unlocked'}</h2><b>${esc(over.name ?? it.name)}</b><span class="sh-cap"><i>${RARITY_LABEL[over.rarity ?? it.rarity]}</i>${over.kind ?? KIND_LINE[hit.cat.id] ?? hit.cat.single}</span></div>
       <div class="ul-acts">${over.noEquip ? '' : `<button class="bm-buy" data-eq><span>Equip now</span></button>`}<button class="${over.noEquip ? 'bm-buy' : 'bm-cancel'}" data-close>${over.noEquip ? '<span>Continue</span>' : 'Continue'}</button></div>`,
      { onClose: () => res(choice) },
    );
    const el = h.el;
    const coinB = el.querySelector('.ul-coins b') as HTMLElement;
    const finish = () => {
      el.classList.add('done');
      coinB.textContent = fmt(coinsTo);
    };
    setTimeout(() => countUp(coinB, coinsFrom, coinsTo, 700), reduced() ? 0 : 450);
    const t = setTimeout(finish, reduced() ? 0 : 1400);
    el.querySelector('.cx-box')!.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      clearTimeout(t);
      finish();
    });
    el.querySelector('[data-eq]')?.addEventListener('click', () => {
      choice = 'equip';
      h.close();
    });
  });
}

async function buyFlow(root: HTMLElement, key: string, w: Wallet | null, cardEl?: Element, _label?: string): Promise<boolean> {
  const hit = findCatalogItem(key);
  if (!hit) return false;
  if (!(await buyModal(root, key))) return false;
  const before = getProfile().coins;
  w?.hold();
  const res: PurchaseResult = purchase(key);
  if (!res.ok) {
    w?.release();
    return false;
  }
  void cardEl;
  const pick = await unlockReveal(root, key, before, getProfile().coins);
  w?.release();
  if (pick === 'equip') equip(hit.cat, hit.item.id);
  return true;
}

// ====================================================================== collection

export type CollectionTab = Category | 'paint';

/** Full-screen collection: paint + every cosmetic category, live 3D preview, buy + equip. */
export function openCollection(root: HTMLElement, tab: CollectionTab = 'livery'): PopupHandle {
  const s = settings();
  const prog = collectionProgress();
  const h = popup(
    root,
    'cx-collection',
    `<header class="cx-head">
       <div class="cx-title"><span class="cx-kicker">Garage</span><h2>Collection</h2><span class="cx-prog"><b>${prog.owned}</b> / ${prog.total} owned<i style="--p:${((prog.owned / prog.total) * 100).toFixed(1)}%"></i></span></div>
       <div class="cx-head-r"></div>${closeBtn}
     </header>
     <div class="cx-main">
       <section class="cx-stage">
         <div class="cx-preview"></div>
         <div class="cx-stage-tag" hidden>Preview</div>
         <div class="cx-stage-cap"><span class="cx-plate" style="--pc:${s.paint}">${s.number}</span><div><b>${esc(s.name || 'Pilot')}</b><span>Drag to rotate</span></div></div>
       </section>
       <section class="cx-panel"><nav class="cx-tabs" role="tablist"></nav><div class="cx-scroll"></div><footer class="cx-detail"></footer></section>
     </div>`,
    { onClose: () => cleanup() },
  );
  const box = h.el.querySelector('.cx-box') as HTMLElement;
  const w = wallet();
  box.querySelector('.cx-head-r')!.appendChild(w.el);
  const tabsEl = box.querySelector('.cx-tabs') as HTMLElement;
  const scroll = box.querySelector('.cx-scroll') as HTMLElement;
  const detail = box.querySelector('.cx-detail') as HTMLElement;
  const stageTag = box.querySelector('.cx-stage-tag') as HTMLElement;

  let preview: KartPreview | null = null;
  try {
    preview = new KartPreview(box.querySelector('.cx-preview') as HTMLElement, lookFromSettings(s));
    preview.setStage('showcase');
  } catch {
    (box.querySelector('.cx-preview') as HTMLElement).classList.add('cx-nogl');
  }

  let current: CollectionTab = tab;
  let selected: string | null = null; // item key being tried on
  let paintCleanup: (() => void) | null = null;

  // victory tab: a looping in-arena preview of the selected / equipped animation over the stage
  let vicHost: HTMLElement | null = null;
  let vicId = '';
  let vicDispose: (() => void) | null = null;
  const stopVictory = () => {
    vicDispose?.();
    vicDispose = null;
    vicHost?.remove();
    vicHost = null;
    vicId = '';
  };
  const refreshVictory = () => {
    if (current !== 'victory') return stopVictory();
    const vcat = CATEGORIES.find((c) => c.id === 'victory');
    if (!vcat) return stopVictory();
    const id = selected?.startsWith('victory:') ? selected.split(':')[1] : equippedId(vcat);
    if (id === vicId && vicHost) return;
    stopVictory();
    vicId = id;
    vicHost = document.createElement('div');
    vicHost.className = 'cx-vic-pv';
    vicHost.style.cssText = 'position:absolute;inset:0;z-index:1';
    (box.querySelector('.cx-stage') as HTMLElement).appendChild(vicHost);
    const pv = mountVictoryPreview(vicHost, id, lookFromSettings(s));
    vicDispose = () => pv.dispose();
  };

  const refreshPreview = () => {
    refreshVictory();
    if (!preview) return;
    const look = lookFromSettings(s);
    if (selected) {
      const hit = findCatalogItem(selected);
      if (hit) (look as any)[hit.cat.field] = hit.item.id;
    }
    preview.setLook(look);
    stageTag.hidden = !selected || !!(selected && findCatalogItem(selected) && equippedId(findCatalogItem(selected)!.cat) === selected.split(':')[1]);
  };

  const drawTabs = () => {
    const per = collectionProgress().per;
    const fresh = getProfile().fresh;
    tabsEl.innerHTML =
      `<button role="tab" data-t="paint" class="${current === 'paint' ? 'on' : ''}"><span>Paint</span></button>` +
      CATEGORIES.map((c) => {
        const pc = per.find((x) => x.cat === c.id)!;
        const isNew = fresh.some((k) => k.startsWith(c.id + ':'));
        return `<button role="tab" data-t="${c.id}" class="${current === c.id ? 'on' : ''}"><span>${c.label}</span><em>${pc.owned}/${pc.total}</em>${isNew ? '<i class="cx-dot"></i>' : ''}</button>`;
      }).join('');
    tabsEl.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) =>
      b.addEventListener('click', () => {
        if (b.dataset.t === current) return;
        current = b.dataset.t as CollectionTab;
        selected = null;
        cancelPendingThumbs();
        drawTabs();
        drawBody();
        refreshPreview();
      }),
    );
  };

  const cardHtml = (cat: CategoryDef, it: CosmeticItem, i: number) => {
    const key = itemKey(cat.id, it.id);
    const own = owns(key);
    const eq = equippedId(cat) === it.id;
    const isNew = getProfile().fresh.includes(key);
    const price = priceOf(key);
    const foot = eq
      ? `<span class="cx-state eq">${ico(I.check)}On kart</span>`
      : own
        ? `<span class="cx-state">Owned</span>`
        : `<span class="cx-price">${ico(I.coin)}${fmt(price)}</span>`;
    return `<button class="cx-card r-${it.rarity} ${own ? 'own' : 'locked'} ${eq ? 'eq' : ''} ${selected === key ? 'sel' : ''}" data-k="${key}" style="--i:${i}">
      <span class="cx-thumb">${itemThumb(key)}</span>
      ${isNew ? '<em class="cx-new">New</em>' : ''}
      <span class="cx-meta"><span class="cx-rtag r-${it.rarity}">${RARITY_LABEL[it.rarity]}</span><span class="cx-name">${esc(it.name)}</span></span>
      <span class="cx-foot">${foot}${own ? '' : `<span class="cx-lock">${lockSvg}</span>`}</span>
    </button>`;
  };

  const drawDetail = () => {
    if (current === 'paint') {
      detail.innerHTML = '';
      detail.hidden = true;
      return;
    }
    detail.hidden = false;
    const cat = CATEGORIES.find((c) => c.id === current)!;
    const key = selected ?? itemKey(cat.id, equippedId(cat));
    const hit = findCatalogItem(key)!;
    const it = hit.item;
    const own = owns(key);
    const eq = equippedId(cat) === it.id;
    const price = priceOf(key);
    const afford = getProfile().coins >= price;
    let act = '';
    if (eq) act = `<button class="cx-btn" disabled>${ico(I.check)}Equipped</button>`;
    else if (own) act = `<button class="cx-btn hi" data-a="equip">Equip</button>`;
    else
      act = `<button class="cx-btn hi ${afford ? '' : 'short'}" data-a="buy">${ico(I.coin)}<span>${fmt(price)}</span><small>${afford ? 'Buy' : 'Need ' + fmt(price - getProfile().coins)}</small></button>`;
    detail.innerHTML = `<div class="cx-detail-l"><span class="cx-rtag r-${it.rarity}">${RARITY_LABEL[it.rarity]}</span><span class="cx-dim">${cat.single}</span></div>
      <div class="cx-detail-m"><h3>${esc(it.name)}</h3><p>${esc(it.blurb ?? defaultBlurb(cat.id, it))}</p></div>
      <div class="cx-detail-r">${selected && !eq ? '<button class="cx-btn ghost" data-a="reset">Reset</button>' : ''}${act}</div>`;
    detail.querySelector('[data-a=equip]')?.addEventListener('click', () => {
      equip(cat, it.id);
      selected = null;
      redraw();
    });
    detail.querySelector('[data-a=reset]')?.addEventListener('click', () => {
      selected = null;
      redraw();
    });
    detail.querySelector('[data-a=buy]')?.addEventListener('click', async () => {
      const card = scroll.querySelector(`[data-k="${key}"]`) ?? detail;
      const bought = await buyFlow(root, key, w, card);
      if (bought) {
        selected = null;
        redraw();
        const nc = scroll.querySelector(`[data-k="${key}"]`);
        nc?.classList.add('cx-unlocked');
      }
    });
  };

  const drawBody = () => {
    paintCleanup?.();
    paintCleanup = null;
    scroll.innerHTML = '';
    if (current === 'paint') {
      paintCleanup = renderPaintPicker(scroll, {
        onChange: () => {
          refreshPreview();
          const plate = box.querySelector('.cx-plate') as HTMLElement;
          plate.style.setProperty('--pc', s.paint);
        },
      });
      drawDetail();
      return;
    }
    const cat = CATEGORIES.find((c) => c.id === current)!;
    const grid = document.createElement('div');
    grid.className = 'cx-grid';
    grid.innerHTML = cat.items.map((it, i) => cardHtml(cat, it, i)).join('');
    scroll.appendChild(grid);
    grid.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) => {
      b.addEventListener('click', () => {
        const key = b.dataset.k!;
        const hit = findCatalogItem(key)!;
        if (owns(key)) {
          if (equippedId(hit.cat) !== hit.item.id) equip(hit.cat, hit.item.id);
          selected = null;
        } else selected = selected === key ? null : key;
        markSeen([key]);
        redraw();
      });
      b.addEventListener('dblclick', () => {
        const key = b.dataset.k!;
        if (!owns(key)) detail.querySelector<HTMLButtonElement>('[data-a=buy]')?.click();
      });
    });
    drawDetail();
  };

  const redraw = () => {
    const y = scroll.scrollTop;
    drawTabs();
    drawBody();
    scroll.scrollTop = y;
    refreshPreview();
  };

  drawTabs();
  drawBody();
  refreshPreview();

  function cleanup() {
    paintCleanup?.();
    stopVictory();
    w.destroy();
    // previewed-but-not-owned items never stick
    selected = null;
    setTimeout(() => preview?.destroy(), reduced() ? 0 : 220);
  }
  return h;
}

function defaultBlurb(cat: Category, it: CosmeticItem) {
  switch (cat) {
    case 'finish': return 'Clear-coat recipe applied over your paint.';
    case 'rim': return 'Forged wheels, fitted to all four corners.';
    case 'helmet': return 'Lid design, painted in your helmet colour.';
    case 'visor': return 'Visor tint and coating.';
    case 'trail': return 'Drift and boost trail colour.';
    case 'shell': return 'Helmet shell shape; your lid design paints it.';
    case 'wing': case 'nose': case 'exhaust': return 'Cosmetic part: fits every chassis, never changes handling.';
    default: return it.name;
  }
}

/** Opens the collection straight on the paint tab. */
export function openPaint(root: HTMLElement) {
  return openCollection(root, 'paint');
}

// ====================================================================== paint picker

export const PALETTE: { hex: string; name: string }[] = [
  { hex: '#e8471c', name: 'Ember' },
  { hex: '#c8102e', name: 'Signal Red' },
  { hex: '#7a1c2a', name: 'Oxblood' },
  { hex: '#b8642f', name: 'Copper' },
  { hex: '#e39a1c', name: 'Saffron' },
  { hex: '#f2c230', name: 'Solar' },
  { hex: '#d9c9a3', name: 'Sand' },
  { hex: '#6b7045', name: 'Olive' },
  { hex: '#1f5135', name: 'Racing Green' },
  { hex: '#2b9a63', name: 'Circuit' },
  { hex: '#138a80', name: 'Lagoon' },
  { hex: '#1d5566', name: 'Petrol' },
  { hex: '#8fb6c6', name: 'Glacier' },
  { hex: '#1e5fd0', name: 'Cobalt' },
  { hex: '#1b2a4a', name: 'Navy' },
  { hex: '#3a3f9e', name: 'Ultramarine' },
  { hex: '#5a2e5c', name: 'Plum' },
  { hex: '#c25b7a', name: 'Rosewood' },
  { hex: '#ece9e1', name: 'Bone' },
  { hex: '#e6e9ef', name: 'Frost' },
  { hex: '#a7abb2', name: 'Silver' },
  { hex: '#4a5059', name: 'Gunmetal' },
  { hex: '#262a33', name: 'Graphite' },
  { hex: '#121418', name: 'Jet' },
];

const SCHEMES: { name: string; paint: string; accent: string; helmet: string }[] = [
  { name: 'Paddock', paint: '#ece9e1', accent: '#c8102e', helmet: '#1b2a4a' },
  { name: 'Gulf Line', paint: '#8fb6c6', accent: '#e39a1c', helmet: '#ece9e1' },
  { name: 'Night Run', paint: '#262a33', accent: '#e8471c', helmet: '#121418' },
  { name: 'Heritage', paint: '#1f5135', accent: '#d9c9a3', helmet: '#f2c230' },
  { name: 'Ice Blue', paint: '#1e5fd0', accent: '#e6e9ef', helmet: '#e6e9ef' },
  { name: 'Copperhead', paint: '#b8642f', accent: '#121418', helmet: '#ece9e1' },
];

type Slot = 'paint' | 'accent' | 'helmet';
const SLOT_INFO: Record<Slot, [string, string]> = {
  paint: ['Primary', 'Body paint'],
  accent: ['Secondary', 'Stripes and trim'],
  helmet: ['Helmet', 'Shell colour'],
};

function hexToHsv(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((x) => x / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let hh = 0;
  if (d) hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((hh * 60) + 360) % 360, mx ? d / mx : 0, mx];
}
function hsvToHex(hh: number, ss: number, vv: number) {
  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;
  const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}
/** Display name of a paint colour (palette name or 'Custom'). */
export const paintName = (hex: string) => nameOf(hex);
const nameOf = (hex: string) => PALETTE.find((p) => p.hex === hex.toLowerCase())?.name ?? 'Custom';

/**
 * Paint picker (primary / secondary / helmet slots, curated palette, schemes, HSV picker, hex input).
 * Edits the shared Settings live and saves. Returns a cleanup function.
 */
export function renderPaintPicker(host: HTMLElement, opts: { onChange?(): void; compact?: boolean } = {}): () => void {
  const s = settings();
  let slot: Slot = 'paint';
  const get = (k: Slot) => (k === 'accent' ? s.accent : s[k]);
  const shown = (k: Slot) => get(k) || shade(s.paint, 0.45);
  const root = document.createElement('div');
  root.className = `cx-paint ${opts.compact ? 'compact' : ''}`;
  root.innerHTML = `
    <div class="cx-slots"></div>
    <div class="cx-paint-cols">
      <div class="cx-paint-l">
        <div class="cx-sub">Factory colours <b class="cx-cur-name"></b></div>
        <div class="cx-palette"></div>
        ${opts.compact ? '' : '<div class="cx-sub">Schemes</div><div class="cx-schemes"></div>'}
      </div>
      <div class="cx-paint-r">
        <div class="cx-sub">Custom mix</div>
        <div class="cx-sv"><i></i></div>
        <div class="cx-hue"><i></i></div>
        <div class="cx-hexrow"><span class="cx-chip"></span><label>HEX<input class="cx-hex" maxlength="7" spellcheck="false"/></label><button class="cx-btn ghost sm" data-auto hidden>Auto</button></div>
      </div>
    </div>`;
  host.appendChild(root);
  const slotsEl = root.querySelector('.cx-slots') as HTMLElement;
  const palEl = root.querySelector('.cx-palette') as HTMLElement;
  const sv = root.querySelector('.cx-sv') as HTMLElement;
  const hue = root.querySelector('.cx-hue') as HTMLElement;
  const hexIn = root.querySelector('.cx-hex') as HTMLInputElement;
  const chip = root.querySelector('.cx-chip') as HTMLElement;
  const autoBtn = root.querySelector('[data-auto]') as HTMLButtonElement;
  const nameEl = root.querySelector('.cx-cur-name') as HTMLElement;
  let hsv = hexToHsv(shown(slot));

  let timer = 0;
  let lastFire = 0;
  const fire = () => {
    // throttle preview rebuilds while dragging (each rebuild re-creates the kart mesh)
    const now = performance.now();
    clearTimeout(timer);
    const run = () => {
      lastFire = performance.now();
      commitLook();
      opts.onChange?.();
    };
    if (now - lastFire > 220) run();
    else timer = window.setTimeout(run, 220);
  };

  const set = (hex: string, fromPicker = false) => {
    hex = hex.toLowerCase();
    if (slot === 'accent') s.accent = hex;
    else s[slot] = hex;
    if (!fromPicker) hsv = hexToHsv(hex);
    draw(fromPicker);
    fire();
  };

  const drawSlots = () => {
    slotsEl.innerHTML = (Object.keys(SLOT_INFO) as Slot[])
      .map((k) => {
        const auto = k === 'accent' && !s.accent;
        return `<button class="cx-slot ${k === slot ? 'on' : ''}" data-s="${k}"><span class="cx-slot-sw" style="--c:${shown(k)}">${auto ? '<em>A</em>' : ''}</span><span><b>${SLOT_INFO[k][0]}</b><small>${auto ? 'Auto from primary' : nameOf(shown(k)) + ' · ' + shown(k).toUpperCase()}</small></span></button>`;
      })
      .join('');
    slotsEl.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
      b.addEventListener('click', () => {
        slot = b.dataset.s as Slot;
        hsv = hexToHsv(shown(slot));
        draw();
      }),
    );
  };
  const drawPalette = () => {
    const cur = get(slot);
    palEl.innerHTML = PALETTE.map(
      (p) => `<button class="cx-sw ${cur === p.hex ? 'on' : ''}" style="--c:${p.hex}" data-c="${p.hex}" title="${p.name}" aria-label="${p.name}"></button>`,
    ).join('');
    palEl.querySelectorAll<HTMLButtonElement>('[data-c]').forEach((b) => b.addEventListener('click', () => set(b.dataset.c!)));
  };
  const drawSchemes = () => {
    const el = root.querySelector('.cx-schemes');
    if (!el) return;
    el.innerHTML = SCHEMES.map(
      (c, i) => `<button class="cx-scheme" data-i="${i}"><span class="cx-scheme-sw"><i style="--c:${c.paint}"></i><i style="--c:${c.accent}"></i><i style="--c:${c.helmet}"></i></span><span>${c.name}</span></button>`,
    ).join('');
    el.querySelectorAll<HTMLButtonElement>('[data-i]').forEach((b) =>
      b.addEventListener('click', () => {
        const c = SCHEMES[Number(b.dataset.i)];
        s.paint = c.paint;
        s.accent = c.accent;
        s.helmet = c.helmet;
        hsv = hexToHsv(shown(slot));
        draw();
        fire();
      }),
    );
  };
  const drawPicker = () => {
    const [hh, ss, vv] = hsv;
    sv.style.setProperty('--h', `hsl(${hh} 100% 50%)`);
    (sv.firstElementChild as HTMLElement).style.cssText = `left:${ss * 100}%;top:${(1 - vv) * 100}%;--c:${hsvToHex(hh, ss, vv)}`;
    (hue.firstElementChild as HTMLElement).style.cssText = `left:${(hh / 360) * 100}%;--c:hsl(${hh} 100% 50%)`;
    const cur = shown(slot);
    chip.style.setProperty('--c', cur);
    if (document.activeElement !== hexIn) hexIn.value = cur.toUpperCase();
    autoBtn.hidden = slot !== 'accent' || !s.accent;
    nameEl.textContent = `${SLOT_INFO[slot][0]} · ${slot === 'accent' && !s.accent ? 'Auto' : nameOf(cur)}`;
  };
  const draw = (_fromPicker = false) => {
    drawSlots();
    drawPalette();
    drawPicker();
  };

  const drag = (elx: HTMLElement, onMove: (x: number, y: number) => void) => {
    const move = (e: PointerEvent) => {
      const r = elx.getBoundingClientRect();
      onMove(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
    };
    elx.addEventListener('pointerdown', (e) => {
      elx.setPointerCapture(e.pointerId);
      move(e);
      const mv = (ev: PointerEvent) => move(ev);
      const up = () => {
        elx.removeEventListener('pointermove', mv);
        elx.removeEventListener('pointerup', up);
        elx.removeEventListener('pointercancel', up);
      };
      elx.addEventListener('pointermove', mv);
      elx.addEventListener('pointerup', up);
      elx.addEventListener('pointercancel', up);
    });
  };
  drag(sv, (x, y) => {
    hsv = [hsv[0], x, 1 - y];
    set(hsvToHex(...hsv), true);
  });
  drag(hue, (x) => {
    hsv = [x * 359.9, Math.max(hsv[1], 0.05), Math.max(hsv[2], 0.1)];
    set(hsvToHex(...hsv), true);
  });
  hexIn.addEventListener('input', () => {
    const v = hexIn.value.trim().replace(/^#?/, '#');
    if (/^#[0-9a-fA-F]{6}$/.test(v)) set(v);
  });
  hexIn.addEventListener('blur', () => drawPicker());
  autoBtn.addEventListener('click', () => {
    s.accent = '';
    hsv = hexToHsv(shown('accent'));
    draw();
    fire();
  });

  draw();
  drawSchemes();
  return () => {
    clearTimeout(timer);
    root.remove();
  };
}

// ====================================================================== shop

const SK = { skeleton: true };

/** Shop tabs: Featured (hero deal + daily deals + bundles) and per-family item racks. */
type ShopTab = 'featured' | 'karts' | 'paint' | 'wheels' | 'helmets' | 'suits' | 'victory' | 'currency';
const SHOP_TABS: [ShopTab, string, Category[]][] = [
  ['featured', 'Featured', []],
  ['karts', 'Karts', ['wing', 'nose', 'exhaust', 'trail']],
  ['paint', 'Paint', ['livery', 'finish']],
  ['wheels', 'Wheels', ['rim']],
  ['helmets', 'Helmets', ['helmet', 'shell', 'visor']],
  ['suits', 'Suits', ['suit']],
  ['victory', 'Victory', ['victory']],
  ['currency', 'Currency', []],
];

/** Six daily deals: the rotation's picks after the hero, topped up with seeded un-owned items. */
function dailyDeals(rot: ReturnType<typeof getShopRotation>) {
  const out = rot.featured.slice(1).map((f) => ({ key: f.key, price: f.price, base: f.base, off: f.off }));
  const day = Math.floor(Date.now() / 86400000);
  const pool = CATEGORIES.flatMap((c) => c.items.filter((i) => i.price > 0).map((i) => itemKey(c.id, i.id))).filter(
    (k) => !out.some((o) => o.key === k) && k !== rot.featured[0]?.key,
  );
  let seed = (day * 2654435761) >>> 0;
  while (out.length < 6 && pool.length) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const k = pool.splice(seed % pool.length, 1)[0];
    const price = priceOf(k);
    out.push({ key: k, price, base: price, off: 0 });
  }
  return out;
}

/** Core -> coin exchange (real-money purchases do not exist). Bigger packs give a bonus on the base rate. */
const CORE_RATE = 250;
const COIN_PACKS = [
  { name: 'Pouch', cores: 1, coins: 250, bonus: 0 },
  { name: 'Stack', cores: 3, coins: 900, bonus: 20 },
  { name: 'Crate', cores: 6, coins: 2000, bonus: 33 },
  { name: 'Vault', cores: 12, coins: 4500, bonus: 50 },
];
/** Stacked coins (original solid art): more and taller stacks per pack size; -1 = the daily drop's single stack. */
function coinStackSvg(size: number) {
  const plans = [[[60, 3]], [[44, 4], [76, 2]], [[30, 3], [58, 6], [88, 4]], [[22, 5], [48, 8], [78, 6], [102, 3]]];
  const plan = size < 0 ? [[60, 2]] : plans[Math.min(size, plans.length - 1)];
  const coin = (x: number, y: number) =>
    `<path d="M${x - 13} ${y}v4a13 4.2 0 0 0 26 0v-4z" fill="#b97d12"/><rect x="${x - 13}" y="${y + 1.4}" width="26" height="1" fill="#8f600c"/><ellipse cx="${x}" cy="${y}" rx="13" ry="4.2" fill="#ffc83d"/><ellipse cx="${x}" cy="${y}" rx="8" ry="2.4" fill="#e9a91f"/>`;
  let body = '';
  for (const [x, n] of plan) for (let k = 0; k < n; k++) body += coin(x, 64 - k * 5.4);
  return `<svg viewBox="4 12 112 66" aria-hidden="true"><ellipse cx="60" cy="70" rx="${16 + plan.length * 12}" ry="4" fill="#000" opacity=".35"/>${body}</svg>`;
}

const isEquipped = (key: string) => {
  const hit = findCatalogItem(key);
  return !!hit && equippedId(hit.cat) === hit.item.id;
};
const plate = (price: number, coins: number, own: boolean, cls = '', key = '') =>
  own
    ? `<span class="sh-plate own ${cls}">${ico(I.check)}<b>${key && isEquipped(key) ? 'Equipped' : 'Owned'}</b></span>`
    : `<span class="sh-plate ${coins < price ? 'short' : ''} ${cls}">${ico(I.coin)}<b>${fmt(price)}</b></span>`;

/** Shop: a game store. Slanted tabs, a hero offer on a rarity-tinted backdrop, daily deal cards, bundles. */
export function openShop(root: HTMLElement): PopupHandle {
  let tab: ShopTab = 'featured';
  const h = popup(
    root,
    'cx-shop sh',
    `<header class="sh-head">
       <h2>Shop</h2>
       <span class="sh-clock"><span>Deals refresh in</span><b class="sh-t">--:--:--</b></span>
       <div class="sh-head-r"></div>${closeBtn}
     </header>
     <nav class="sh-tabs" role="tablist">${SHOP_TABS.map(([id, label]) => `<button role="tab" data-t="${id}" class="${id === tab ? 'on' : ''}"><span>${label}</span></button>`).join('')}</nav>
     <div class="cx-shop-body sh-body"></div>`,
    {
      onClose: () => {
        w.destroy();
        clearInterval(tick);
      },
    },
  );
  const box = h.el.querySelector('.cx-box') as HTMLElement;
  const w = wallet();
  box.querySelector('.sh-head-r')!.appendChild(w.el);
  const body = box.querySelector('.sh-body') as HTMLElement;
  const clockEl = box.querySelector('.sh-t') as HTMLElement;
  const setClock = () => (clockEl.textContent = fmtClock(getShopRotation().resetsIn));
  setClock();
  const tick = window.setInterval(setClock, 1000);

  box.querySelectorAll<HTMLButtonElement>('.sh-tabs [data-t]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.t as ShopTab;
      box.querySelectorAll('.sh-tabs [data-t]').forEach((x) => x.classList.toggle('on', x === b));
      draw();
      body.scrollTop = 0;
    }),
  );

  const buy = async (key: string, el: Element) => {
    if (owns(key)) {
      // owned: the card equips it
      const hit = findCatalogItem(key);
      if (hit && !isEquipped(key)) {
        equip(hit.cat, hit.item.id);
        notify({ kind: 'success', eyebrow: 'Equipped', title: hit.item.name, duration: 2200 });
        draw();
      }
      return;
    }
    if (await buyFlow(root, key, w, el)) draw();
  };

  const card = (key: string, price: number, coins: number, i: number, off = 0) => {
    const hit = findCatalogItem(key)!;
    const it = hit.item;
    const own = owns(key);
    return `<button class="sh-card r-${it.rarity} ${own ? 'own' : ''} ${own && isEquipped(key) ? 'eq' : ''}" data-k="${key}" style="--i:${i}">
        ${off ? `<em class="sh-off">-${off}%</em>` : ''}
        <span class="sh-art">${itemThumb(key, SK)}</span>
        <span class="sh-copy"><span class="sh-cap"><i>${RARITY_LABEL[it.rarity]}</i>${esc(hit.cat.single)}</span><b>${esc(it.name)}</b></span>
        ${plate(price, coins, own, '', key)}
      </button>`;
  };

  const draw = () => {
    const rot = getShopRotation();
    const coins = getProfile().coins;
    if (tab === 'featured') {
      const hero = rot.featured[0];
      const hh = hero && findCatalogItem(hero.key)!;
      const heroOwn = hero ? owns(hero.key) : true;
      const deals = dailyDeals(rot);
      const bundles = BUNDLES.map((b, i) => {
        const ownAll = b.items.every(owns);
        return `<div class="sh-bundle r-${b.rarity} ${ownAll ? 'own' : ''}" style="--i:${i}">
          <div class="sh-bundle-art">${b.items.map((k) => `<span class="sh-art">${itemThumb(k, SK)}</span>`).join('')}</div>
          <div class="sh-copy"><span class="sh-cap"><i>${RARITY_LABEL[b.rarity]}</i>Bundle · ${b.items.length} items</span><b>${esc(b.name)}</b><span class="sh-worth">Worth <s>${fmt(bundleValue(b))}</s></span></div>
          ${ownAll ? plate(0, coins, true) : `<button class="sh-plate big ${coins < b.price ? 'short' : ''}" data-b="${b.id}">${ico(I.coin)}<b>${fmt(b.price)}</b></button>`}
        </div>`;
      }).join('');
      body.innerHTML = `
        ${
          hh
            ? `<button class="sh-hero r-${hh.item.rarity} ${heroOwn ? 'own' : ''}" data-k="${hero.key}">
                <svg class="sh-emblem" viewBox="0 0 ${MARK_W.toFixed(0)} 100" aria-hidden="true"><path d="${MARK_D}" fill-rule="evenodd"/></svg>
                <span class="sh-hero-art">${itemThumb(hero.key, { skeleton: true, frame: 'kart' })}</span>
                <span class="sh-hero-copy">
                  <span class="sh-cap"><i>${RARITY_LABEL[hh.item.rarity]}</i>${esc(hh.cat.single)} · Deal of the day</span>
                  <b>${esc(hh.item.name)}</b>
                  <span class="sh-hero-buy">${hero.off ? `<em class="sh-off big">-${hero.off}%</em>` : ''}${plate(hero.price, coins, heroOwn, 'big', hero.key)}${hero.off && !heroOwn ? `<s class="sh-was">${fmt(hero.base)}</s>` : ''}</span>
                </span>
              </button>`
            : ''
        }
        <div class="sh-sec"><h4>Daily deals</h4><span class="sh-cap">${deals.length} items</span></div>
        <div class="sh-grid">${deals.map((d, i) => card(d.key, d.price, coins, i, d.off)).join('')}</div>
        <div class="sh-sec"><h4>Bundles</h4></div>
        <div class="sh-bundles">${bundles}</div>`;
    } else if (tab === 'currency') {
      const cores = getProfile().cores;
      const daily = dailyAvailable();
      body.innerHTML = `<div class="sh-sec"><h4>Coins</h4><span class="sh-cap">Exchange cores · 1 ${ico(I.core, 'in')} = ${fmt(CORE_RATE)} ${ico(I.coin, 'in')}</span></div>
        <div class="sh-grid sh-packs">${COIN_PACKS.map(
          (pk, i) => `<button class="sh-card pack ${cores < pk.cores ? 'short' : ''}" data-pack="${i}" style="--i:${i}">
            ${pk.bonus ? `<em class="sh-off">+${pk.bonus}% bonus</em>` : ''}
            <span class="sh-art">${coinStackSvg(i)}</span>
            <span class="sh-copy"><span class="sh-cap">${pk.name}</span><b class="sh-amt">${fmt(pk.coins)}</b></span>
            <span class="sh-plate ${cores < pk.cores ? 'short' : ''}">${ico(I.core, 'core')}<b>${pk.cores}</b></span>
          </button>`,
        ).join('')}
          <button class="sh-card pack free ${daily ? '' : 'own'}" data-daily style="--i:${COIN_PACKS.length}">
            <span class="sh-art">${coinStackSvg(-1)}</span>
            <span class="sh-copy"><span class="sh-cap">Daily drop</span><b class="sh-amt">Free</b></span>
            <span class="sh-plate ${daily ? '' : 'own'}">${daily ? '<b>Open</b>' : `${ico(I.check)}<b>Claimed</b>`}</span>
          </button>
        </div>
        <p class="sh-note">Cores come from level-ups, daily drops and challenges.</p>`;
      body.querySelector<HTMLButtonElement>('[data-daily]')?.addEventListener('click', () => {
        if (!dailyAvailable()) return;
        void openDaily(root).closed.then(draw);
      });
      body.querySelectorAll<HTMLButtonElement>('[data-pack]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          const pk = COIN_PACKS[Number(btn.dataset.pack)];
          const p = getProfile();
          if (p.cores < pk.cores) {
            await confirmPopup(root, { title: 'Not enough cores', body: `<p><b>${pk.name}</b> costs ${ico(I.core, 'in')}<b>${pk.cores}</b>. You need <b class="cx-gold">${pk.cores - p.cores}</b> more.</p>`, confirm: 'Got it', cancel: 'Close' });
            return;
          }
          const ok = await confirmPopup(root, {
            title: `Exchange for ${fmt(pk.coins)} coins`,
            body: `<div class="cx-ledger"><span>Cost</span><b>${ico(I.core, 'in')}${pk.cores}</b><span>Cores after</span><b>${ico(I.core, 'in')}${p.cores - pk.cores}</b><span>Coins after</span><b>${ico(I.coin, 'in')}${fmt(p.coins + pk.coins)}</b></div>`,
            art: `<div class="sh-pack-art">${coinStackSvg(Number(btn.dataset.pack))}</div>`,
            confirm: 'Exchange',
          });
          if (!ok) return;
          const before = getProfile().coins;
          w.hold();
          addCores(-pk.cores);
          addCoins(pk.coins);
          await unlockReveal(root, '', before, getProfile().coins, {
            title: `+${fmt(pk.coins)}`,
            name: pk.name,
            kind: 'Coins added',
            rarity: pk.bonus >= 40 ? 'legendary' : pk.bonus ? 'epic' : 'rare',
            art: `<div class="sh-pack-art big">${coinStackSvg(Number(btn.dataset.pack))}</div>`,
            noEquip: true,
          });
          w.release();
          draw();
        }),
      );
    } else {
      let cats = SHOP_TABS.find((t) => t[0] === tab)![2];
      // new catalogue categories (added later by other features) land in Karts until they get a tab
      if (tab === 'karts') cats = [...cats, ...CATEGORIES.map((c) => c.id).filter((id) => !SHOP_TABS.some((t) => t[2].includes(id)))];
      const RANK: Record<string, number> = { common: 0, rare: 1, epic: 2, legendary: 3 };
      // retired lines are no longer for sale (still shown if owned)
      const items = cats.flatMap((c) => CATEGORIES.find((x) => x.id === c)!.items.filter((i) => i.price > 0 && (!i.retired || owns(itemKey(c, i.id)))).map((i) => ({ key: itemKey(c, i.id), it: i })));
      // current lines first (new designs), retired lines last; then unowned, rarity, price
      items.sort((a, b) => Number(!!a.it.retired) - Number(!!b.it.retired) || Number(owns(a.key)) - Number(owns(b.key)) || RANK[a.it.rarity] - RANK[b.it.rarity] || a.it.price - b.it.price);
      body.innerHTML = `<div class="sh-sec"><h4>${SHOP_TABS.find((t) => t[0] === tab)![1]}</h4><span class="sh-cap">${items.filter((x) => !owns(x.key)).length} to unlock</span></div>
        <div class="sh-grid">${items.map((x, i) => card(x.key, priceOf(x.key), coins, Math.min(i, 12))).join('')}</div>`;
    }
    body.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) => b.addEventListener('click', () => buy(b.dataset.k!, b)));
    // victory cards: hover plays the animation live (one preview at a time, disposed on leave); all other cards stay cached images
    body.querySelectorAll<HTMLElement>('.sh-card[data-k^="victory:"]').forEach((c) => {
      let off: (() => void) | null = null;
      let t = 0;
      c.addEventListener('pointerenter', () => {
        const art = c.querySelector('.sh-art') as HTMLElement | null;
        if (!art || off) return;
        t = window.setTimeout(() => {
          art.classList.add('spin');
          const pv = mountVictoryPreview(art, c.dataset.k!.split(':')[1], lookFromSettings(settings()), { autoplay: false });
          pv.play();
          off = () => {
            pv.dispose();
            art.classList.remove('spin');
          };
        }, 150);
      });
      c.addEventListener('pointerleave', () => {
        clearTimeout(t);
        off?.();
        off = null;
      });
    });
    body.querySelectorAll<HTMLButtonElement>('[data-b]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const b = BUNDLES.find((x) => x.id === btn.dataset.b)!;
        const p = getProfile();
        if (p.coins < b.price) {
          await confirmPopup(root, { title: 'Not enough coins', body: `<p><b>${esc(b.name)}</b> costs ${ico(I.coin, 'in')}<b>${fmt(b.price)}</b>. You need <b class="cx-gold">${fmt(b.price - p.coins)}</b> more.</p>`, confirm: 'Got it', cancel: 'Close' });
          return;
        }
        const ok = await confirmPopup(root, {
          title: `Unlock ${esc(b.name)}`,
          body: `<p>${b.items.map((k) => esc(findCatalogItem(k)!.item.name)).join(', ')}.</p><div class="cx-ledger"><span>Price</span><b>${ico(I.coin, 'in')}${fmt(b.price)}</b><span>Balance after</span><b>${ico(I.coin, 'in')}${fmt(p.coins - b.price)}</b></div>`,
          art: `<div class="cx-bundle-art">${b.items.map((k) => `<span class="cx-thumb">${itemThumb(k, SK)}</span>`).join('')}</div>`,
          rarity: b.rarity,
          confirm: 'Buy',
        });
        if (!ok) return;
        const before = p.coins;
        w.hold();
        if (purchaseBundle(b.id).ok) {
          await unlockReveal(root, b.items[0], before, getProfile().coins, {
            name: b.name,
            kind: `Bundle · ${b.items.length} items`,
            rarity: b.rarity,
            art: `<div class="ul-bundle">${b.items.map((k) => `<span>${itemThumb(k, SK)}</span>`).join('')}</div>`,
            noEquip: true,
          });
          draw();
        }
        w.release();
      }),
    );
  };
  draw();
  return h;
}

// ====================================================================== daily drop

/** Armoured supply crate (original), flat solid fills only: graphite shell, corner armour, blaze straps,
 *  two latches, gold seam and the Blastkart grid-face mark on a plate. Lid / latches / mouth are animated by openDaily(). */
function crateSvg() {
  const rivets = [40, 220].flatMap((x) => [[x, 116], [x, 186]]);
  return `<div class="cx-crate" role="img" aria-label="Supply crate">
    <svg viewBox="0 0 260 230" class="cx-crate-svg" aria-hidden="true">
      <ellipse class="cr-shadow" cx="130" cy="214" rx="104" ry="9" fill="#000" opacity=".45"/>
      <g class="cr-inside"><path d="M38 104 L48 88 H212 L222 104 Z" fill="#0b0d11"/><path class="cr-light" d="M52 104 L58 92 H202 L208 104 Z" fill="var(--cr-c, #ffc83d)"/></g>
      <g class="cr-body">
        <rect x="30" y="100" width="200" height="104" rx="14" fill="#2b3340" stroke="#55627a" stroke-width="2"/>
        <rect x="30" y="160" width="200" height="44" rx="0" fill="#232a35"/>
        <rect x="30" y="100" width="200" height="104" rx="14" fill="none" stroke="#55627a" stroke-width="2"/>
        <rect x="30" y="100" width="28" height="104" rx="12" fill="#262d38" stroke="#55627a" stroke-width="2"/>
        <rect x="202" y="100" width="28" height="104" rx="12" fill="#262d38" stroke="#55627a" stroke-width="2"/>
        ${rivets.map(([x, y]) => `<circle cx="${x + 4}" cy="${y}" r="3" fill="#8592a6" stroke="#1a1f27" stroke-width="1"/>`).join('')}
        <rect x="80" y="100" width="18" height="104" fill="#ff5a14"/><rect x="162" y="100" width="18" height="104" fill="#ff5a14"/>
        <rect x="80" y="100" width="4" height="104" fill="#c73e05"/><rect x="162" y="100" width="4" height="104" fill="#c73e05"/>
        <rect x="76" y="146" width="26" height="14" rx="3" fill="#c9ced6" stroke="#2a2f38" stroke-width="1.5"/><rect x="158" y="146" width="26" height="14" rx="3" fill="#c9ced6" stroke="#2a2f38" stroke-width="1.5"/>
        <rect x="108" y="126" width="44" height="50" rx="9" fill="#0d1118" stroke="#ff5a14" stroke-width="2"/>
        <g transform="translate(114.5 134) scale(.31)"><path transform="translate(10 0)" d="${MARK_D}" fill="#ff5a14" fill-rule="evenodd"/></g>
      </g>
      <rect class="cr-seam" x="40" y="100" width="180" height="3" fill="#ffc83d"/>
      <g class="cr-lid">
        <path d="M44 72 L56 54 H204 L216 72 Z" fill="#4a5568" stroke="#6d7b91" stroke-width="2" stroke-linejoin="round"/>
        <path d="M88 54 H104 L102 72 H84 Z M156 54 H172 L176 72 H158 Z" fill="#ff5a14"/>
        <rect x="24" y="70" width="212" height="34" rx="12" fill="#3a4454" stroke="#6d7b91" stroke-width="2"/>
        <rect x="80" y="70" width="18" height="34" fill="#ff5a14"/><rect x="162" y="70" width="18" height="34" fill="#ff5a14"/>
        <rect x="112" y="80" width="36" height="8" rx="4" fill="#12161c"/>
        <path d="M30 76 H230" stroke="#8b98ad" stroke-width="1.5" opacity=".45"/>
      </g>
      <g class="cr-latch cr-latch-l"><rect x="54" y="92" width="18" height="26" rx="4" fill="#d5dae2" stroke="#1d222b" stroke-width="2"/><rect x="58" y="108" width="10" height="5" rx="2" fill="#5b6576"/></g>
      <g class="cr-latch cr-latch-r"><rect x="188" y="92" width="18" height="26" rx="4" fill="#d5dae2" stroke="#1d222b" stroke-width="2"/><rect x="192" y="108" width="10" height="5" rx="2" fill="#5b6576"/></g>
    </svg>
    <div class="cx-rcard"></div>
  </div>`;
}

function rewardLine(r: DailyReward) {
  return `${ico(I.coin, 'in')}${fmt(r.coins)}${r.cores ? ` <span class="cx-plus">+</span> ${ico(I.core, 'in')}${r.cores}` : ''}`;
}

function fmtClock(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
}

/** dev-only slow-motion factor for frame captures (window.__fxSlow, paired with a CDP animation playback rate) */
const fxSlow = (): number => (import.meta.env.DEV && Number((window as unknown as { __fxSlow?: number }).__fxSlow)) || 1;

/** Cue list + animations that can be fast-forwarded in one call (click-to-skip). */
function timeline() {
  const cues: { at: number; fn: () => void; done: boolean; id: number }[] = [];
  const anims: Animation[] = [];
  let skipped = false;
  return {
    get skipped() {
      return skipped;
    },
    at(ms: number, fn: () => void) {
      const c = { at: ms, fn, done: false, id: 0 };
      cues.push(c);
      if (skipped) {
        c.done = true;
        fn();
        return;
      }
      c.id = window.setTimeout(() => {
        if (c.done) return;
        c.done = true;
        fn();
      }, ms * fxSlow());
    },
    add(...a: Animation[]) {
      anims.push(...a);
      if (skipped) a.forEach((x) => x.finish());
    },
    skip() {
      if (skipped) return;
      skipped = true;
      for (const c of [...cues].sort((x, y) => x.at - y.at)) {
        if (c.done) continue;
        clearTimeout(c.id);
        c.done = true;
        c.fn();
      }
      anims.forEach((x) => {
        try {
          x.finish();
        } catch {
          /* infinite / removed */
        }
      });
    },
  };
}

/** Daily drop popup: 7-day streak track + crate reveal (shake, lid burst, shards, reward rises, count-up, wallet tick, claimed) + challenges. */
export function openDaily(root: HTMLElement): PopupHandle {
  let clock = 0;
  let tl: ReturnType<typeof timeline> | null = null;
  const h = popup(
    root,
    'cx-daily',
    `<header class="cx-head"><div class="cx-title"><span class="cx-kicker">Every day</span><h2>Daily drop</h2></div><div class="cx-head-r"></div>${closeBtn}</header>
     <div class="cx-daily-body">
       <section class="cx-drop">
         <div class="cx-cal"></div>
         <div class="cx-reveal"><button class="cx-crate-hit" aria-label="Open drop">${crateSvg()}</button><div class="cx-reveal-copy"></div></div>
         <div class="cx-drop-acts"></div>
       </section>
       <section class="cx-chal"><div class="cx-sec"><h4>Challenges</h4><span class="cx-dim cx-chal-rst"></span></div><div class="cx-chal-list"></div></section>
     </div>`,
    {
      onClose: () => {
        tl?.skip();
        w.destroy();
        chalView.destroy();
        clearInterval(clock);
        window.removeEventListener('keydown', onSkipKey, true);
      },
    },
  );
  const box = h.el.querySelector('.cx-box') as HTMLElement;
  const w = wallet();
  box.querySelector('.cx-head-r')!.appendChild(w.el);
  const cal = box.querySelector('.cx-cal') as HTMLElement;
  const stage = box.querySelector('.cx-reveal') as HTMLElement;
  const copy = box.querySelector('.cx-reveal-copy') as HTMLElement;
  const acts = box.querySelector('.cx-drop-acts') as HTMLElement;
  const crate = box.querySelector('.cx-crate') as HTMLElement;
  const svg = box.querySelector('.cx-crate-svg') as SVGElement;
  const hit = box.querySelector('.cx-crate-hit') as HTMLButtonElement;
  const rcard = box.querySelector('.cx-rcard') as HTMLElement;
  const part = (sel: string) => box.querySelector(sel) as SVGGElement;
  let busy = false;

  const drawCal = (claimedNow = false) => {
    const st = getDailyState();
    cal.innerHTML = st.track
      .map((r, i) => {
        const done = i < st.slot || (!st.available && i === st.slot);
        const today = st.available && i === st.slot;
        const state = done ? 'done' : today ? 'today' : 'next';
        return `<div class="cx-day ${state} ${r.day === 7 ? 'big' : ''} ${claimedNow && i === st.slot ? 'pop' : ''}" style="--i:${i}">
          <span class="cx-day-n">${r.day === 7 ? 'Day 7 · Bonus' : today ? 'Today' : `Day ${r.day}`}</span>
          ${r.item ? `<span class="cx-thumb">${itemThumb(r.item)}</span>` : `<span class="cx-day-ico">${I.coin}</span>`}
          <b>${fmt(r.coins)}</b>${r.cores ? `<small>${ico(I.core, 'in')}+${r.cores}</small>` : '<small class="sp"></small>'}
          ${done ? `<span class="cx-day-ok">${I.check}</span>` : ''}
        </div>`;
      })
      .join('');
    return st;
  };

  /** CLAIMED: open empty crate (lid gone, no light), streak + countdown. `fresh` keeps the reward card up. */
  const drawClaimed = (fresh = false) => {
    const st = drawCal(fresh);
    crate.classList.add('open');
    if (!fresh) crate.classList.add('rest');
    if (!fresh) rcard.classList.remove('on');
    hit.disabled = true;
    const paint = () => {
      const s2 = getDailyState();
      if (s2.available) {
        clearInterval(clock);
        crate.className = 'cx-crate';
        rcard.classList.remove('on');
        drawIdle();
        return;
      }
      const c = copy.querySelector('.cx-clock');
      if (c) c.textContent = fmtClock(s2.nextIn);
    };
    copy.innerHTML = `<span class="cx-kicker ${fresh ? 'ok' : ''}">${fresh ? `${I.check}Claimed` : `Streak · ${st.streak} day${st.streak === 1 ? '' : 's'}`}</span>${
      fresh ? `<div class="cx-reveal-amt gold">${rewardLine(st.track[st.slot])}</div><span class="cx-dim">Streak · ${st.streak} day${st.streak === 1 ? '' : 's'}</span>` : '<div class="cx-reveal-amt dim">Crate empty</div>'
    }<span class="cx-dim">Next drop in</span><b class="cx-clock">${fmtClock(st.nextIn)}</b>`;
    copy.classList.remove('hide');
    acts.innerHTML = '';
    clearInterval(clock);
    clock = window.setInterval(paint, 1000);
  };

  const drawIdle = () => {
    const st = drawCal();
    if (!st.available) return drawClaimed();
    const r = st.track[st.slot];
    hit.disabled = false;
    copy.classList.remove('hide');
    copy.innerHTML = `<span class="cx-kicker">${st.broken ? 'Streak reset' : `Day ${r.day} of 7`}</span><div class="cx-reveal-amt">${rewardLine(r)}</div>${r.item ? `<span class="cx-dim">plus ${esc(findCatalogItem(r.item)!.item.name)}</span>` : ''}`;
    acts.innerHTML = `<button class="cx-btn hi big" data-a="open">${I.gift}<span>Open drop</span></button>`;
    acts.querySelector('[data-a=open]')!.addEventListener('click', open);
  };

  const onSkipKey = (e: KeyboardEvent) => {
    if (!busy || !tl || e.key === 'Escape') return;
    e.preventDefault();
    tl.skip();
  };
  window.addEventListener('keydown', onSkipKey, true);
  stage.addEventListener('click', () => busy && tl?.skip());

  function open() {
    if (busy) return;
    const before = getProfile().coins;
    const beforeCores = getProfile().cores;
    w.hold();
    const reward = claimDailyDrop();
    if (!reward) {
      w.release();
      drawIdle();
      return;
    }
    busy = true;
    acts.innerHTML = '';
    copy.classList.add('hide');
    const t = (tl = timeline());
    const item = reward.item ? findCatalogItem(reward.item) : null;
    const color = item ? RARITY_COLOR[item.item.rarity] : '#ffc83d';
    crate.style.setProperty('--cr-c', color);
    rcard.style.setProperty('--cr-c', color);
    rcard.innerHTML = `<span class="cx-kicker">Day ${reward.day} of 7</span><div class="cx-rcard-amt"><span class="cx-ico">${I.coin}</span><b>+0</b></div>${
      reward.cores ? `<span class="cx-reveal-core">${ico(I.core, 'in')}+${reward.cores} core${reward.cores > 1 ? 's' : ''}</span>` : ''
    }${item ? `<span class="cx-reveal-item">${itemThumb(reward.item!)}<b>${esc(item.item.name)}</b></span>` : ''}`;
    const amt = rcard.querySelector('.cx-rcard-amt b') as HTMLElement;
    const coinB = w.coinEl.querySelector('b') as HTMLElement;
    const coreB = w.el.querySelector('[data-c=cores] b') as HTMLElement;
    const finish = () => {
      countUp(amt, reward.coins, reward.coins, 0, '+');
      w.release(); // no-op if the wallet already ticked; otherwise starts its tick
      if (t.skipped || reduced()) {
        countUp(coinB, before, getProfile().coins, 0);
        if (reward.cores) countUp(coreB, beforeCores, getProfile().cores, 0);
        document.querySelectorAll('.cx-coin-layer').forEach((l) => l.remove());
      }
      drawClaimed(true);
      busy = false;
      tl = null;
    };

    if (reduced()) {
      // simple fade: open crate, card fades in, values set
      crate.classList.add('open', 'rest');
      rcard.classList.add('on', 'fade');
      t.at(0, () => countUp(amt, 0, reward.coins, 0, '+'));
      t.at(350, finish);
      return;
    }
    // 0-260 anticipation: squash + shake builds
    t.add(
      svg.animate(
        [
          { transform: 'none' },
          { transform: 'translateX(-3px) rotate(-2deg) scale(1.02, .97)', offset: 0.2 },
          { transform: 'translateX(3px) rotate(2deg) scale(1.04, .95)', offset: 0.45 },
          { transform: 'translateX(-4px) rotate(-3deg) scale(1.06, .92)', offset: 0.7 },
          { transform: 'translateY(-6px) scale(.97, 1.06)', offset: 0.88 },
          { transform: 'none' },
        ],
        { duration: 420, easing: 'linear' },
      ),
    );
    // 250 lid bursts off with an overshoot spin, latches flip, light floods the mouth
    t.at(250, () => {
      uiSfx('crate_break');
      crate.classList.add('open');
      t.add(
        part('.cr-lid').animate(
          [
            { transform: 'none', opacity: 1 },
            { transform: 'translate(26px, -120px) rotate(24deg)', opacity: 1, offset: 0.45 },
            { transform: 'translate(70px, -150px) rotate(48deg)', opacity: 0 },
          ],
          { duration: 460, easing: 'cubic-bezier(.2,.9,.3,1.1)', fill: 'forwards' },
        ),
        part('.cr-latch-l').animate([{ transform: 'none' }, { transform: 'translate(-6px,-4px) rotate(-130deg)', offset: 0.7 }, { transform: 'translate(-6px,-4px) rotate(-120deg)' }], {
          duration: 220,
          easing: 'ease-out',
          fill: 'forwards',
        }),
        part('.cr-latch-r').animate([{ transform: 'none' }, { transform: 'translate(6px,-4px) rotate(130deg)', offset: 0.7 }, { transform: 'translate(6px,-4px) rotate(120deg)' }], {
          duration: 220,
          easing: 'ease-out',
          fill: 'forwards',
        }),
        part('.cr-light').animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0.85 }], { duration: 700, fill: 'forwards' }),
      );
      const s = crate.clientWidth / 260;
      t.add(...shardBurst(crate, { x: 130 * s, y: 96 * s, color, n: 0, rays: 480, behind: true }));
      t.add(...shardBurst(crate, { x: 130 * s, y: 96 * s, color, n: 16, spread: 190 }));
    });
    // 340 reward rises out of the mouth and scales in
    t.at(340, () => {
      rcard.classList.add('on');
      t.add(
        rcard.animate(
          [
            { transform: 'translateY(120px) scale(.45)', opacity: 0 },
            { transform: 'translateY(-14px) scale(1.08)', opacity: 1, offset: 0.6 },
            { transform: 'translateY(0) scale(1)', opacity: 1 },
          ],
          { duration: 460, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'backwards' },
        ),
      );
    });
    // 520 amount counts up
    t.at(520, () => countUp(amt, 0, reward.coins, 520 * fxSlow(), '+'));
    // 900 coins fly to the wallet, which ticks up
    t.at(900, () => {
      if (!t.skipped) void coinBurst(rcard, w.coinEl, reward.coins, { fast: true });
    });
    // 1150 first coins land: the wallet ticks up (its own 650 ms count from the held value)
    t.at(1150, () => w.release());
    // 1700 claimed
    t.at(1700, finish);
  }
  hit.addEventListener('click', (e) => {
    e.stopPropagation();
    if (busy) tl?.skip();
    else open();
  });

  const chalList = box.querySelector('.cx-chal-list') as HTMLElement;
  const chalView = mountChallengeList(chalList, { compact: true, walletEl: () => w.coinEl, hold: w.hold, release: w.release });
  const rst = box.querySelector('.cx-chal-rst') as HTMLElement;
  const rstTick = () => (rst.textContent = `Resets in ${fmtClock(challengeResets().daily)}`);
  rstTick();
  const rstClock = window.setInterval(rstTick, 1000);
  void h.closed.then(() => clearInterval(rstClock));

  drawIdle();
  return h;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Notification counts for badges: daily available + claimable challenges + new items. */
export function pendingCounts() {
  const p = getProfile();
  return {
    daily: getDailyState().available ? 1 : 0,
    challenges: getChallenges().filter((c) => c.done).length,
    fresh: p.fresh.length,
  };
}

export { RARITY_COLOR };
