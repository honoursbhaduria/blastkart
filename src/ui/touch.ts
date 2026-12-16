// Touch controls for phones / tablets (mobile landscape): a floating steering stick on the left half,
// DRIFT / BRAKE / FIRE thumb buttons on the right, and a pause button. Only mounted on coarse-pointer
// (touch) devices, only while a match HUD is up. Merged with the keyboard in src/input.ts.
import './touch.css';

export interface TouchState { steer: number; throttle: number; drift: boolean; fire: boolean; }

export const touchState: TouchState = { steer: 0, throttle: 0, drift: false, fire: false };

/** true on phones / tablets (primary pointer is a finger). Desktop touch-screens with a mouse stay keyboard-first. */
export const isTouchDevice = () =>
  typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || (matchMedia('(any-pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches));

const ICON = {
  fire: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  drift: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17c3-1 5-4 7-8s4-5 9-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 21h7M14 21h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  brake: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v13M6 12l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
};

let root: HTMLElement | null = null;

function reset() {
  touchState.steer = 0; touchState.throttle = 0; touchState.drift = false; touchState.fire = false;
}

/** Mount the touch pad into the HUD layer. No-op on non-touch devices (or when ?touch=1 is not forced). */
export function mountTouch(parent: HTMLElement): void {
  const forced = /[?&]touch=1\b/.test(location.search);
  if (!forced && !isTouchDevice()) return;
  unmountTouch();
  reset();
  const el = document.createElement('div');
  el.className = 'bk-touch';
  el.innerHTML = `
    <div class="tc-stickzone" aria-label="Steer"><div class="tc-base"><div class="tc-knob"></div></div><span class="tc-hint">Drag to drive</span></div>
    <button class="tc-btn tc-brake" data-k="brake" aria-label="Brake / reverse">${ICON.brake}<span>Brake</span></button>
    <button class="tc-btn tc-drift" data-k="drift" aria-label="Drift">${ICON.drift}<span>Drift</span></button>
    <button class="tc-btn tc-fire" data-k="fire" aria-label="Fire">${ICON.fire}<span>Fire</span></button>
    <button class="tc-pause" aria-label="Pause">${ICON.pause}</button>
    <button class="tc-reset" aria-label="Reset kart (stuck)">${ICON.reset}<span>Reset</span></button>`;
  parent.appendChild(el);
  root = el;

  // ---- floating stick: appears under the thumb, knob follows, release recentres
  const zone = el.querySelector('.tc-stickzone') as HTMLElement;
  const base = el.querySelector('.tc-base') as HTMLElement;
  const knob = el.querySelector('.tc-knob') as HTMLElement;
  let stickId = -1;
  let ox = 0, oy = 0;
  const R = () => base.offsetWidth * 0.5 || 60;
  const place = (x: number, y: number) => {
    const zr = zone.getBoundingClientRect();
    // zone may be CSS-zoomed (global UI scale): convert client px to the zone's own px
    const sx = zone.offsetWidth ? zr.width / zone.offsetWidth : 1;
    base.style.left = `${(x - zr.left) / sx}px`;
    base.style.top = `${(y - zr.top) / sx}px`;
    return sx;
  };
  let scale = 1;
  const move = (x: number, y: number) => {
    const r = R() * scale;
    let dx = (x - ox) / r, dy = (y - oy) / r;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    knob.style.transform = `translate(${dx * 55}%, ${dy * 55}%)`;
    const mag = Math.min(1, m);
    touchState.steer = Math.abs(dx) < 0.12 ? 0 : Math.max(-1, Math.min(1, dx * 1.25));
    // push anywhere = drive forward; pull clearly down = reverse; tiny wiggles in the dead zone = coast
    touchState.throttle = mag < 0.18 ? 0 : dy > 0.6 ? -1 : 1;
  };
  zone.addEventListener('pointerdown', (e) => {
    if (stickId !== -1) return;
    stickId = e.pointerId;
    zone.setPointerCapture?.(e.pointerId);
    scale = place(e.clientX, e.clientY);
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
      else if (k === 'brake') brakeHeld = on;
    };
    b.addEventListener('pointerdown', (e) => { b.setPointerCapture?.(e.pointerId); set(true); navigator.vibrate?.(8); e.preventDefault(); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(t, () => set(false));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  (el.querySelector('.tc-pause') as HTMLElement).addEventListener('click', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
  });
  // stuck reset: same path as the keyboard R (match.ts listens for keydown KeyR on window)
  (el.querySelector('.tc-reset') as HTMLElement).addEventListener('click', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', key: 'r' }));
    setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', key: 'r' })), 60);
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

let brakeHeld = false;

/** Throttle including the BRAKE button (brake wins: hold = slow down, then reverse). */
export function touchThrottle(): number {
  return brakeHeld ? -1 : touchState.throttle;
}

export function unmountTouch(): void {
  root?.remove();
  root = null;
  brakeHeld = false;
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
  if (isTouchDevice()) document.documentElement.classList.add('bk-touchdev');
}
