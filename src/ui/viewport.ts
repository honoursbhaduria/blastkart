// Viewport + global UI scale.
//
// - --app-w / --app-h: the real visible viewport in px (visualViewport when present). Safari's 100vh is the
//   *largest* viewport (toolbars hidden), so full-height layers use these instead of vh.
// - --ui-scale: min(1, w / 1280, h / 720) (h / 640 on touch devices) — the UI is laid out for >= 1280x720; smaller windows and phones in
//   landscape get the whole UI zoomed down proportionally instead of clipping. html.bk-scaled is set when < 1.
//   --lw / --lh are the logical (pre-zoom) viewport size for full-screen layers inside the zoomed UI, --vw / --vh
//   1% of it (menu CSS uses calc(N * var(--vw, 1vw)) instead of Nvw).
// - html.bk-short (<= 760 high), html.bk-tiny (<= 520 high), html.bk-narrow (<= 1100 wide) for layout tweaks.
// Recomputed live on resize / orientation change / visualViewport resize.

export const DESIGN_W = 1280;
export const DESIGN_H = 720;
export const TOUCH_DESIGN_H = 640;
const MIN_SCALE = 0.5;
// Phones in landscape (touch + short screen): the menu screens get their own, much milder zoom and a dedicated
// phone layout (src/ui/phone.css, html.bk-phone) instead of the desktop layout shrunk to ~0.6.
export const PHONE_W = 800;
export const PHONE_H = 400;
const PHONE_MAX_H = 540;
const coarse = typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || /[?&]touch=1\b/.test(location.search));

let scale = 1;
export const uiScale = () => scale;

function measure(): { w: number; h: number } {
  const vv = window.visualViewport;
  // pinch-zoom on a phone shrinks visualViewport; use layout size then (pinch is disabled in our meta anyway)
  const w = Math.round(vv && vv.scale <= 1.01 ? vv.width : window.innerWidth) || window.innerWidth;
  const h = Math.round(vv && vv.scale <= 1.01 ? vv.height : window.innerHeight) || window.innerHeight;
  return { w, h };
}

function apply() {
  const { w, h } = measure();
  // phones / tablets: lay out for 640 high (compact landing) so thumb targets stay ~10% bigger than at 720
  const dh = coarse ? TOUCH_DESIGN_H : DESIGN_H;
  const s = Math.max(MIN_SCALE, Math.min(1, w / DESIGN_W, h / dh));
  scale = Math.round(s * 1000) / 1000;
  const r = document.documentElement;
  const st = r.style;
  st.setProperty('--app-w', `${w}px`);
  st.setProperty('--app-h', `${h}px`);
  st.setProperty('--ui-scale', String(scale));
  st.setProperty('--ui-unscale', String(Math.round((1 / scale) * 10000) / 10000));
  st.setProperty('--lw', `${(w / scale).toFixed(2)}px`);
  st.setProperty('--lh', `${(h / scale).toFixed(2)}px`);
  // viewport units for the zoomed menu layers: inside a zoomed box the browser's vw/vh stay *physical* (so 22vw
  // would shrink twice). UI CSS writes calc(N * var(--vw, 1vw)) to get N% of the logical viewport instead.
  st.setProperty('--vw', `${(w / scale / 100).toFixed(3)}px`);
  st.setProperty('--vh', `${(h / scale / 100).toFixed(3)}px`);
  r.classList.toggle('bk-scaled', scale < 1);
  r.classList.toggle('bk-short', h <= 760);
  r.classList.toggle('bk-tiny', h <= 520);
  r.classList.toggle('bk-narrow', w <= 1100);
  r.classList.toggle('bk-compact', h / scale < 700); // logical height: only phones in landscape get here
  // phone menu scale (--ui-mscale) + its logical viewport; desktop: identical to --ui-scale and never used
  const phone = coarse && Math.min(w, h) <= PHONE_MAX_H;
  r.classList.toggle('bk-phone', phone);
  const ms = phone ? Math.round(Math.max(MIN_SCALE, Math.min(1, w / PHONE_W, h / PHONE_H)) * 1000) / 1000 : scale;
  st.setProperty('--ui-mscale', String(ms));
  st.setProperty('--mlw', `${(w / ms).toFixed(2)}px`);
  st.setProperty('--mlh', `${(h / ms).toFixed(2)}px`);
  st.setProperty('--mvw', `${(w / ms / 100).toFixed(3)}px`);
  st.setProperty('--mvh', `${(h / ms / 100).toFixed(3)}px`);
}

let raf = 0;
const schedule = () => {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; apply(); });
};

if (typeof window !== 'undefined') {
  apply();
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', () => { apply(); setTimeout(apply, 250); });
  window.visualViewport?.addEventListener('resize', schedule);
  // iOS: block double-tap / pinch zoom and pull-to-refresh style rubber-banding on the game surface
  document.addEventListener('gesturestart', (e) => e.preventDefault());
}
