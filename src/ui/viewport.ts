// Viewport + global UI scale.
//
// - --app-w / --app-h: the real visible viewport in px (visualViewport when present). Safari's 100vh is the
//   *largest* viewport (toolbars hidden), so full-height layers use these instead of vh.
// - --ui-scale: min(1, w / 1280, h / 720) — the UI is laid out for >= 1280x720; smaller windows and phones in
//   landscape get the whole UI zoomed down proportionally instead of clipping. html.bk-scaled is set when < 1.
//   --lw / --lh are the logical (pre-zoom) viewport size for full-screen layers inside the zoomed UI.
// - html.bk-short (<= 760 high), html.bk-tiny (<= 520 high), html.bk-narrow (<= 1100 wide) for layout tweaks.
// Recomputed live on resize / orientation change / visualViewport resize.

export const DESIGN_W = 1280;
export const DESIGN_H = 720;
const MIN_SCALE = 0.5;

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
  const s = Math.max(MIN_SCALE, Math.min(1, w / DESIGN_W, h / DESIGN_H));
  scale = Math.round(s * 1000) / 1000;
  const r = document.documentElement;
  const st = r.style;
  st.setProperty('--app-w', `${w}px`);
  st.setProperty('--app-h', `${h}px`);
  st.setProperty('--ui-scale', String(scale));
  st.setProperty('--ui-unscale', String(Math.round((1 / scale) * 10000) / 10000));
  st.setProperty('--lw', `${(w / scale).toFixed(2)}px`);
  st.setProperty('--lh', `${(h / scale).toFixed(2)}px`);
  r.classList.toggle('bk-scaled', scale < 1);
  r.classList.toggle('bk-short', h <= 760);
  r.classList.toggle('bk-tiny', h <= 520);
  r.classList.toggle('bk-narrow', w <= 1100);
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
