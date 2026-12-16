// Touch controls for phones / tablets (mobile landscape). Two schemes (Settings > Touch controls):
//   JOYSTICK: floating analog stick on the left (push = drive + steer, pull back = brake / reverse)
//   ARROWS:   ◀ ▶ steering buttons on the left, ACCEL / BRAKE on the right
// Always visible: FIRE (big, bottom-right, shows the held weapon's icon), DRIFT (hold, above FIRE),
// pause; RESET pops up when the kart is stuck. Multitouch: steer + fire + drift at the same time.
// Only mounted on coarse-pointer (touch) devices (or ?touch=1), only while a match HUD is up.
// Merged with the keyboard in src/input.ts.
import './touch.css';

export interface TouchState { steer: number; throttle: number; drift: boolean; fire: boolean; }

export const touchState: TouchState = { steer: 0, throttle: 0, drift: false, fire: false };

/** true on phones / tablets (primary pointer is a finger). Desktop touch-screens with a mouse stay keyboard-first. */
export const isTouchDevice = () =>
  typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || (matchMedia('(any-pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches));
export const touchForced = () => typeof location !== 'undefined' && /[?&]touch=1\b/.test(location.search);

// ---------------------------------------------------------------- preferences (own key: device-specific, never synced)
export type TouchScheme = 'joystick' | 'arrows';
export interface TouchPrefs { scheme: TouchScheme; opacity: number; size: number; haptics: boolean; }
const PREF_KEY = 'bka.touch.v1';
const DEFAULT_PREFS: TouchPrefs = { scheme: 'joystick', opacity: 0.85, size: 1, haptics: true };
export function touchPrefs(): TouchPrefs {
  try {
    const p = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') } as TouchPrefs;
    if (p.scheme !== 'joystick' && p.scheme !== 'arrows') p.scheme = 'joystick';
    p.opacity = Math.max(0.3, Math.min(1, Number(p.opacity) || DEFAULT_PREFS.opacity));
    p.size = Math.max(0.8, Math.min(1.3, Number(p.size) || 1));
    p.haptics = p.haptics !== false;
    return p;
  } catch { return { ...DEFAULT_PREFS }; }
}
export function saveTouchPrefs(p: Partial<TouchPrefs>): void {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ ...touchPrefs(), ...p })); } catch { /* private mode */ }
  if (root) applyPrefs(root);
}

const ICON = {
  fire: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  drift: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17c3-1 5-4 7-8s4-5 9-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 21h7M14 21h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  brake: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v13M6 12l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  accel: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V7M6 12l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4 7 12l8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 4 8 8-8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
};

let root: HTMLElement | null = null;
let poll = 0;
const held = { left: false, right: false, accel: false, brake: false };

function reset() {
  touchState.steer = 0; touchState.throttle = 0; touchState.drift = false; touchState.fire = false;
  held.left = held.right = held.accel = held.brake = false;
}
const buzz = (ms = 8) => { if (touchPrefs().haptics) navigator.vibrate?.(ms); };

function applyPrefs(el: HTMLElement) {
  const p = touchPrefs();
  el.dataset.scheme = p.scheme;
  el.style.setProperty('--tc-op', String(p.opacity));
  el.style.setProperty('--tc-s', String(p.size));
}

/** Mount the touch pad into the HUD layer. No-op on non-touch devices (unless ?touch=1). */
export function mountTouch(parent: HTMLElement): void {
  if (!touchForced() && !isTouchDevice()) return;
  unmountTouch();
  reset();
  const el = document.createElement('div');
  el.className = 'bk-touch';
  el.innerHTML = `
    <div class="tc-stickzone" aria-label="Steer and drive"><div class="tc-base"><div class="tc-knob"></div></div><span class="tc-hint">Push to drive · pull back to brake</span></div>
    <button class="tc-btn tc-left" data-k="left" aria-label="Steer left">${ICON.left}</button>
    <button class="tc-btn tc-right" data-k="right" aria-label="Steer right">${ICON.right}</button>
    <button class="tc-btn tc-accel" data-k="accel" aria-label="Accelerate">${ICON.accel}<span>Gas</span></button>
    <button class="tc-btn tc-brake" data-k="brake" aria-label="Brake / reverse">${ICON.brake}<span>Brake</span></button>
    <button class="tc-btn tc-drift" data-k="drift" aria-label="Drift">${ICON.drift}<span>Drift</span></button>
    <button class="tc-btn tc-fire empty" data-k="fire" aria-label="Fire"><i class="tc-wico">${ICON.fire}</i><span class="tc-am"></span></button>
    <button class="tc-pause" aria-label="Pause">${ICON.pause}</button>
    <button class="tc-reset" aria-label="Reset kart" hidden>${ICON.reset}<span>Reset</span></button>`;
  parent.appendChild(el);
  parent.classList.add('bk-hud-touch');
  root = el;
  applyPrefs(el);

  // ---- floating stick: appears under the thumb, knob follows, release recentres
  const zone = el.querySelector('.tc-stickzone') as HTMLElement;
  const base = el.querySelector('.tc-base') as HTMLElement;
  const knob = el.querySelector('.tc-knob') as HTMLElement;
  let stickId = -1;
  let ox = 0, oy = 0;
  const move = (x: number, y: number) => {
    const r = (base.getBoundingClientRect().width || 120) * 0.5;
    let dx = (x - ox) / r, dy = (y - oy) / r;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    knob.style.transform = `translate(${(dx * 55).toFixed(1)}%, ${(dy * 55).toFixed(1)}%)`;
    const mag = Math.min(1, m);
    touchState.steer = Math.abs(dx) < 0.1 ? 0 : Math.max(-1, Math.min(1, dx * 1.3));
    // push anywhere = drive; pull clearly back = brake, then reverse; tiny wiggles in the dead zone = coast
    touchState.throttle = mag < 0.18 ? 0 : dy > 0.55 ? -1 : 1;
  };
  zone.addEventListener('pointerdown', (e) => {
    if (stickId !== -1) return;
    stickId = e.pointerId;
    try { zone.setPointerCapture(e.pointerId); } catch { /* synthetic / already released */ }
    const zr = zone.getBoundingClientRect();
    const sx = zone.offsetWidth ? zr.width / zone.offsetWidth : 1;
    base.style.left = `${(e.clientX - zr.left) / sx}px`;
    base.style.top = `${(e.clientY - zr.top) / sx}px`;
    ox = e.clientX; oy = e.clientY;
    zone.classList.add('on');
    move(e.clientX, e.clientY);
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) { move(e.clientX, e.clientY); e.preventDefault(); } });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = -1;
    zone.classList.remove('on');
    knob.style.transform = '';
    base.style.left = ''; base.style.top = '';
    touchState.steer = 0; touchState.throttle = 0;
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);
  zone.addEventListener('lostpointercapture', endStick);

  // ---- hold buttons (multi-touch: each tracks its own pointer)
  for (const b of el.querySelectorAll<HTMLElement>('.tc-btn')) {
    const k = b.dataset.k!;
    const set = (on: boolean) => {
      b.classList.toggle('on', on);
      if (k === 'fire') touchState.fire = on;
      else if (k === 'drift') touchState.drift = on;
      else if (k in held) held[k as keyof typeof held] = on;
    };
    b.addEventListener('pointerdown', (e) => { try { b.setPointerCapture(e.pointerId); } catch { /* synthetic / already released */ } set(true); buzz(k === 'fire' ? 14 : 8); e.preventDefault(); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(t, () => set(false));
  }
  (el.querySelector('.tc-pause') as HTMLElement).addEventListener('click', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
  });
  // stuck reset: same path as the keyboard R (match.ts listens for keydown KeyR on window)
  const resetBtn = el.querySelector('.tc-reset') as HTMLElement;
  resetBtn.addEventListener('click', () => {
    buzz(20);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', key: 'r' }));
    setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', key: 'r' })), 60);
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- RESET shows while the kart is stuck (match.ts raises its "stuck" hint after 1.5 s)
  lastFire = '#';
  poll = window.setInterval(() => {
    const m = (window as unknown as { __game?: { match?: { stuckHinted?: boolean } } }).__game?.match;
    resetBtn.hidden = !m?.stuckHinted;
  }, 150);
}

let lastFire = '#';
/** FIRE button wears the held weapon's icon + colour (called by match.ts every frame; cheap when unchanged). */
export function setTouchFireItem(item: string | null, icon?: string, color?: string, name?: string, ammo?: number): void {
  if (!root) return;
  const key = `${item ?? ''}|${ammo ?? ''}`;
  if (key === lastFire) return;
  const had = lastFire.split('|')[0];
  lastFire = key;
  const fire = root.querySelector('.tc-fire') as HTMLElement;
  const wico = fire.querySelector('.tc-wico') as HTMLElement;
  const am = fire.querySelector('.tc-am') as HTMLElement;
  fire.classList.toggle('empty', !item);
  fire.setAttribute('aria-label', item && name ? `Fire ${name}` : 'Fire');
  wico.innerHTML = item && icon ? icon : ICON.fire;
  if (item && color) fire.style.setProperty('--ic', color);
  else fire.style.removeProperty('--ic');
  am.textContent = ammo && ammo > 1 ? String(ammo) : '';
  if (item && item !== had) buzz(12);
}

/** Throttle from the touch pad: ARROWS uses GAS / BRAKE, JOYSTICK the stick (BRAKE button wins in both). */
export function touchThrottle(): number {
  if (held.brake) return -1;
  if (held.accel) return 1;
  return touchState.throttle;
}
/** Steering from the touch pad: stick, or the ◀ ▶ buttons. */
export function touchSteer(): number {
  if (held.left !== held.right) return held.left ? -1 : 1;
  return touchState.steer;
}

export function unmountTouch(): void {
  clearInterval(poll);
  root?.parentElement?.classList.remove('bk-hud-touch');
  root?.remove();
  root = null;
  reset();
}

// ---- portrait guard: this is a landscape game on phones
function rotateGuard() {
  if (document.getElementById('bk-rotate')) return;
  const r = document.createElement('div');
  r.id = 'bk-rotate';
  r.setAttribute('role', 'alert');
  r.innerHTML = `<div class="rt-ph" aria-hidden="true"><i></i></div><b>Rotate your device</b><small>Blastkart Arena plays in landscape</small>`;
  document.body.appendChild(r);
  // best effort: browsers that support it (Android Chrome in fullscreen) lock the orientation
  const lock = () => {
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    o?.lock?.('landscape').catch(() => {});
  };
  window.addEventListener('pointerdown', lock, { once: true });
}
if (typeof document !== 'undefined') {
  if (document.body) rotateGuard();
  else addEventListener('DOMContentLoaded', rotateGuard, { once: true });
  if (isTouchDevice() || touchForced()) document.documentElement.classList.add('bk-touchdev');
}
