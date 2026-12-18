// Touch controls for phones / tablets (mobile landscape). Two schemes (Settings > Touch controls):
//   JOYSTICK: floating analog stick on the left (push = drive + steer, pull back = brake / reverse)
//   ARROWS:   4-way pad on the left (up = gas, down = brake / reverse, left / right = steer; slide the thumb,
//             corners give both, e.g. up-left = gas + steer left)
// Right side in both: FIRE (big, wears the held weapon's icon) and DRIFT (hold) next to it.
// Pause is a small button in the top-right corner; RESET pops up above FIRE when the kart is stuck.
// Every control (steer, fire, drift, pause) can be moved and resized in the layout editor (openTouchEditor);
// the layout is stored in this browser and, when signed in, on the player's account (restored on every login).
// Only mounted on coarse-pointer (touch) devices (or ?touch=1), only while a match HUD is up.
// Merged with the keyboard in src/input.ts.
import './touch.css';

export interface TouchState { steer: number; throttle: number; drift: boolean; fire: boolean; }

export const touchState: TouchState = { steer: 0, throttle: 0, drift: false, fire: false };

/** true on phones / tablets (primary pointer is a finger). Desktop touch-screens with a mouse stay keyboard-first. */
export const isTouchDevice = () =>
  typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || (matchMedia('(any-pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches));
export const touchForced = () => typeof location !== 'undefined' && /[?&]touch=1\b/.test(location.search);

// ---------------------------------------------------------------- preferences
export type TouchScheme = 'joystick' | 'arrows';
export type TouchCtl = 'steer' | 'fire' | 'drift' | 'pause';
export const TOUCH_CTLS: TouchCtl[] = ['steer', 'fire', 'drift', 'pause'];
/** custom placement of one control: centre as a share of the screen (0..1) + size multiplier */
export interface CtlPos { x: number; y: number; s: number; }
export interface TouchPrefs {
  scheme: TouchScheme;
  opacity: number;
  size: number;
  haptics: boolean;
  /** the kart drives forward by itself; the stick pulled back / the down arrow brakes and reverses */
  autoGas: boolean;
  layout: Partial<Record<TouchCtl, CtlPos>>;
}
const PREF_KEY = 'bka.touch.v1';
// default: LEFT / RIGHT / BRAKE buttons with auto accelerate (the stick stays one tap away in Settings)
const DEFAULT_PREFS: TouchPrefs = { scheme: 'arrows', opacity: 0.85, size: 1, haptics: true, autoGas: true, layout: {} };
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

export function cleanTouchPrefs(raw: unknown): TouchPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const layout: TouchPrefs['layout'] = {};
  const L = (r.layout && typeof r.layout === 'object' ? r.layout : {}) as Record<string, unknown>;
  for (const id of TOUCH_CTLS) {
    const p = L[id] as Record<string, unknown> | undefined;
    if (p && typeof p === 'object') layout[id] = { x: clamp(p.x, 0, 1, 0.5), y: clamp(p.y, 0, 1, 0.5), s: clamp(p.s, 0.6, 1.8, 1) };
  }
  return {
    scheme: r.scheme === 'joystick' ? 'joystick' : 'arrows',
    opacity: clamp(r.opacity, 0.3, 1, DEFAULT_PREFS.opacity),
    size: clamp(r.size, 0.7, 1.6, 1),
    haptics: r.haptics !== false,
    autoGas: r.autoGas !== false,
    layout,
  };
}
export function touchPrefs(): TouchPrefs {
  try { return cleanTouchPrefs(JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch { return cleanTouchPrefs({}); }
}
function writeLocal(p: TouchPrefs) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* private mode */ }
  autoGasPref = p.autoGas;
  if (root) applyPrefs(root);
}
/** save (this browser + the signed-in account, debounced) */
export function saveTouchPrefs(p: Partial<TouchPrefs>): void {
  const next = cleanTouchPrefs({ ...touchPrefs(), ...p });
  writeLocal(next);
  pushRemote(next);
}

// ---- account sync: the server copy wins on sign-in; a fresh account without one gets this browser's layout
let pushT = 0;
function pushRemote(p: TouchPrefs) {
  clearTimeout(pushT);
  pushT = window.setTimeout(() => {
    void import('../net/account').then((a) => { if (a.getAccount()) void a.saveControls(p as unknown as Record<string, unknown>); }).catch(() => {});
  }, 600);
}
let pulledFor = '';
async function pullRemote() {
  try {
    const a = await import('../net/account');
    const acct = a.getAccount();
    if (!acct) { pulledFor = ''; return; }
    if (pulledFor === acct.gameId) return;
    pulledFor = acct.gameId;
    const c = await a.loadControls();
    if (c) writeLocal(cleanTouchPrefs(c));
    else if (localStorage.getItem(PREF_KEY)) pushRemote(touchPrefs());
  } catch { /* offline: keep the local copy */ }
}
if (typeof window !== 'undefined') {
  window.addEventListener('bka:account', () => void pullRemote());
  setTimeout(() => void pullRemote(), 1500);
}

const ICON = {
  fire: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  drift: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17c3-1 5-4 7-8s4-5 9-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 21h7M14 21h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16 12 8l8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 8 8 8 8-8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4 8 12l8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4 8 8-8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
};

/** the pad markup (match + layout editor share it) */
function padHtml(): string {
  return `
    <div class="tc-stickzone" aria-label="Steer and drive"></div>
    <div class="tc-ctl tc-steer" data-id="steer">
      <div class="tc-base"><div class="tc-knob"></div></div>
      <div class="tc-dpad" aria-label="Arrows">
        <i class="tc-d tc-up" data-d="up">${ICON.up}</i><i class="tc-d tc-left" data-d="left">${ICON.left}</i>
        <i class="tc-d tc-right" data-d="right">${ICON.right}</i><i class="tc-d tc-down" data-d="down">${ICON.down}<b>Brake</b></i>
      </div>
    </div>
    <div class="tc-ctl tc-cdrift" data-id="drift"><button class="tc-btn tc-drift" data-k="drift" aria-label="Drift">${ICON.drift}<span>Drift</span></button></div>
    <div class="tc-ctl tc-cfire" data-id="fire"><button class="tc-btn tc-fire empty" data-k="fire" aria-label="Fire"><i class="tc-wico">${ICON.fire}</i><span class="tc-am"></span></button></div>
    <div class="tc-ctl tc-cpause" data-id="pause"><button class="tc-pause" aria-label="Pause">${ICON.pause}</button></div>`;
}

/** apply scheme / opacity / size / custom positions to a pad element */
function applyPrefs(el: HTMLElement, p = touchPrefs()) {
  el.dataset.scheme = p.scheme;
  // auto accelerate: the arrows pad has no forward button, only LEFT / RIGHT / BRAKE
  el.classList.toggle('auto-gas', p.autoGas);
  el.style.setProperty('--tc-op', String(p.opacity));
  el.style.setProperty('--tc-s', String(p.size));
  for (const c of el.querySelectorAll<HTMLElement>('.tc-ctl')) {
    const L = p.layout[c.dataset.id as TouchCtl];
    c.classList.toggle('custom', !!L);
    if (L) { c.style.setProperty('--cx', String(L.x)); c.style.setProperty('--cy', String(L.y)); c.style.setProperty('--cs', String(L.s)); }
    else { c.style.removeProperty('--cx'); c.style.removeProperty('--cy'); c.style.removeProperty('--cs'); }
  }
  // the floating stick lives on the half of the screen the steer control sits on
  const sx = p.layout.steer?.x ?? 0.2;
  el.classList.toggle('steer-right', sx > 0.5);
}

/** arrows pad: which directions the fingers press (positions relative to the pad centre, in pad half-widths) */
function padVote(fingers: { x: number; y: number }[], auto = false) {
  const h = { left: false, right: false, accel: false, brake: false };
  for (const { x, y } of fingers) {
    if (auto) {
      // LEFT / RIGHT / BRAKE layout (auto accelerate): two wide arrows on top, the brake under them in the middle.
      // Under the brake's own width it is the brake alone; its outer corners are brake + that side (a braked turn).
      if (y > 0.3) {
        h.brake = true;
        if (Math.abs(x) >= 0.5) x < 0 ? (h.left = true) : (h.right = true);
      } else if (x < -0.05) h.left = true;
      else if (x > 0.05) h.right = true;
      continue;
    }
    if (Math.hypot(x, y) < 0.16) continue; // centre: nothing
    if (x < -0.3) h.left = true;
    if (x > 0.3) h.right = true;
    if (y < -0.3) h.accel = true;
    if (y > 0.3) h.brake = true;
  }
  if (h.accel && h.brake) h.brake = false; // gas wins
  return h;
}
/** a touch this many stick radii from the fixed stick's centre still grabs it */
const STICK_REACH = 1.7;
/** joystick: knob offset (-1..1, y down) -> steer + throttle */
function stickMap(dx: number, dy: number) {
  const mag = Math.min(1, Math.hypot(dx, dy));
  // steering: small dead zone, then a soft curve (fine aim near centre, full lock at the rim)
  const ax = Math.min(1, Math.max(0, Math.abs(dx) - 0.08) / 0.92);
  const steer = Math.sign(dx) * Math.min(1, Math.pow(ax, 1.35) * 1.25);
  // push anywhere = drive; pull clearly back (not sideways) = brake, then reverse; tiny wiggles = coast
  const throttle = mag < 0.2 ? 0 : dy > 0.5 && Math.abs(dx) < 0.6 ? -1 : 1;
  return { steer: steer === 0 ? 0 : steer, throttle };
}

let root: HTMLElement | null = null;
/** the running match, as far as the pad needs it (main.ts sets it; this used to read the window.__game test hook) */
let matchProbe: (() => { stuckHinted?: boolean; player?: { alive?: boolean } } | null | undefined) | null = null;
export function setTouchMatchProbe(f: typeof matchProbe) {
  matchProbe = f;
}
let poll = 0;
const held = { left: false, right: false, accel: false, brake: false };

function reset() {
  touchState.steer = 0; touchState.throttle = 0; touchState.drift = false; touchState.fire = false;
  held.left = held.right = held.accel = held.brake = false;
}
const buzz = (ms = 8) => { if (touchPrefs().haptics) navigator.vibrate?.(ms); };

/** Mount the touch pad into the HUD layer. No-op on non-touch devices (unless ?touch=1). */
export function mountTouch(parent: HTMLElement): void {
  if (!touchForced() && !isTouchDevice()) return;
  unmountTouch();
  reset();
  const el = document.createElement('div');
  el.className = 'bk-touch';
  el.innerHTML = padHtml() + `<button class="tc-reset" aria-label="Reset kart" hidden>${ICON.reset}<span>Reset</span></button>`;
  parent.appendChild(el);
  parent.classList.add('bk-hud-touch');
  root = el;
  padLive = true;
  autoGasPref = touchPrefs().autoGas;
  applyPrefs(el);

  // ---- JOYSTICK: the stick appears under the thumb anywhere in the zone, knob follows, release recentres
  const zone = el.querySelector('.tc-stickzone') as HTMLElement;
  const steerCtl = el.querySelector('.tc-steer') as HTMLElement;
  const base = el.querySelector('.tc-base') as HTMLElement;
  const knob = el.querySelector('.tc-knob') as HTMLElement;
  let stickId = -1;
  let ox = 0, oy = 0;
  const move = (x: number, y: number) => {
    const r = (base.getBoundingClientRect().width || 140) * 0.5;
    let dx = (x - ox) / r, dy = (y - oy) / r;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    knob.style.transform = `translate(${(dx * 55).toFixed(1)}%, ${(dy * 55).toFixed(1)}%)`;
    const o = stickMap(dx, dy);
    touchState.steer = o.steer;
    touchState.throttle = o.throttle;
  };
  zone.addEventListener('pointerdown', (e) => {
    if (stickId !== -1) return;
    // FIXED stick: it stays where it is drawn (or where the layout editor put it) and the knob is measured from
    // its own centre. It used to jump under the thumb, so it was never in the same place twice. Touches well
    // outside it are not the stick (the zone around it only forgives a thumb that lands a little off).
    const br = base.getBoundingClientRect();
    const cx = br.left + br.width / 2, cy = br.top + br.height / 2;
    const rad = br.width / 2 || 70;
    if (Math.hypot(e.clientX - cx, e.clientY - cy) > rad * STICK_REACH) return;
    stickId = e.pointerId;
    try { zone.setPointerCapture(e.pointerId); } catch { /* synthetic / already released */ }
    ox = cx; oy = cy;
    el.classList.add('stick-on');
    move(e.clientX, e.clientY);
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) { move(e.clientX, e.clientY); e.preventDefault(); } });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = -1;
    el.classList.remove('stick-on');
    knob.style.transform = '';
    steerCtl.style.translate = '';
    touchState.steer = 0; touchState.throttle = 0;
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);
  zone.addEventListener('lostpointercapture', endStick);

  // ---- ARROWS: one pad, every finger on it votes by position (slide between arrows, corners = diagonals)
  const dpad = el.querySelector('.tc-dpad') as HTMLElement;
  const fingers = new Map<number, { x: number; y: number }>();
  const dirs = dpad.querySelectorAll<HTMLElement>('.tc-d');
  const evalPad = () => {
    const r = dpad.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, h = r.width / 2 || 1;
    const was = { ...held };
    Object.assign(held, padVote([...fingers.values()].map((f) => ({ x: (f.x - cx) / h, y: (f.y - cy) / h })), el.classList.contains('auto-gas')));
    for (const d of dirs) {
      const k = d.dataset.d!;
      d.classList.toggle('on', k === 'up' ? held.accel : k === 'down' ? held.brake : k === 'left' ? held.left : held.right);
    }
    if ((held.left && !was.left) || (held.right && !was.right) || (held.accel && !was.accel) || (held.brake && !was.brake)) buzz(6);
  };
  dpad.addEventListener('pointerdown', (e) => {
    try { dpad.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    evalPad();
    e.preventDefault();
  });
  dpad.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    evalPad();
    e.preventDefault();
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    dpad.addEventListener(t, (e) => { if (fingers.delete(e.pointerId)) evalPad(); });

  // ---- hold buttons (multi-touch: each tracks its own pointer)
  for (const b of el.querySelectorAll<HTMLElement>('.tc-btn')) {
    const k = b.dataset.k!;
    const set = (on: boolean) => {
      b.classList.toggle('on', on);
      if (k === 'fire') touchState.fire = on;
      else if (k === 'drift') touchState.drift = on;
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

  // ---- RESET shows while the kart is stuck (match.ts raises its "stuck" hint after 1.5 s), next to FIRE
  lastFire = '#';
  poll = window.setInterval(() => {
    const m = matchProbe?.();
    // wrecked: the pad steps out of the way of the eliminated / kill-cam screen (pause stays)
    el.classList.toggle('dead', m?.player?.alive === false);
    const show = !!m?.stuckHinted && m?.player?.alive !== false;
    if (show && resetBtn.hidden) {
      const f = (el.querySelector('.tc-fire') as HTMLElement).getBoundingClientRect();
      const pr = el.getBoundingClientRect();
      resetBtn.style.left = `${f.left + f.width / 2 - pr.left}px`;
      resetBtn.style.top = `${Math.max(8, f.top - pr.top - 52)}px`;
    }
    resetBtn.hidden = !show;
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

/**
 * Auto accelerate (TouchPrefs.autoGas, on by default): on a phone the thumb should steer, not hold "forward" all
 * match. Only while the pad is on screen and no menu covers the match (an online match keeps running under the
 * pause menu: the kart must not drive off by itself there).
 */
let autoGasPref: boolean | null = null;
let padLive = false;
let coverAt = -1e9;
let covered = false;
function autoGas(): boolean {
  if (!padLive) return false;
  if (autoGasPref === null) autoGasPref = touchPrefs().autoGas;
  if (!autoGasPref) return false;
  const now = __touchTest.now();
  if (now - coverAt > 150) {
    coverAt = now;
    covered = typeof document !== 'undefined' && !!document.querySelector?.('.bk-pause, .tce');
  }
  return !covered;
}

/** Hands-free acceleration alone is not activity. */
export function touchInputHeld() {
  return held.accel || held.brake || held.left || held.right || touchState.fire || touchState.drift ||
    Math.abs(touchState.steer) > 0 || Math.abs(touchState.throttle) > 0;
}

/** Throttle from the touch pad. Without input the auto-accelerate setting applies. */
export function touchThrottle(): number {
  if (held.brake) return -1;
  if (held.accel) return 1;
  // stick: pushed anywhere = drive, pulled back = brake / reverse (stickMap); centred or untouched = auto
  if (touchState.throttle !== 0) return touchState.throttle;
  return autoGas() ? 1 : 0;
}
/** Steering from the touch pad: stick, or the left / right arrows. */
let padSteer = 0;
let padT = 0;
export function touchSteer(): number {
  // arrows: ramp to full lock over ~0.13 s (a digital snap feels twitchy on glass), let go faster
  const now = __touchTest.now();
  // a long idle gap (first press, tab hidden) counts as one frame, never as a jump to full lock
  const dt = Math.min(1 / 30, Math.max(0, (now - padT) / 1000));
  padT = now;
  const target = held.left !== held.right ? (held.left ? -1 : 1) : 0;
  // fast when letting go or flicking to the other side, gentle when pressing from centre
  const releasing = target === 0 || (padSteer !== 0 && Math.sign(target) !== Math.sign(padSteer));
  const rate = releasing ? 14 : 7.5;
  padSteer += Math.max(-rate * dt, Math.min(rate * dt, target - padSteer));
  if (target !== 0 || Math.abs(padSteer) > 0.01) return padSteer;
  padSteer = 0;
  return touchState.steer;
}

export function unmountTouch(): void {
  clearInterval(poll);
  root?.parentElement?.classList.remove('bk-hud-touch');
  root?.remove();
  root = null;
  padLive = false;
  reset();
}

// ---------------------------------------------------------------- layout editor
/**
 * Full-screen editor: drag any control to move it, tap one to select it and change its size; scheme, overall size
 * and opacity on the bar. Save stores it here and on the account. Works from the menu and from the pause screen.
 */
export function openTouchEditor(onClose?: () => void): void {
  document.querySelector('.tce')?.remove();
  let p = touchPrefs();
  const draft: TouchPrefs = { ...p, layout: { ...p.layout } };
  let sel: TouchCtl = 'fire';
  const ov = document.createElement('div');
  ov.className = 'tce';
  ov.innerHTML = `
    <div class="tce-stage"><div class="bk-touch tce-pad">${padHtml()}</div></div>
    <div class="tce-bar">
      <div class="tce-seg" data-g="scheme"><button data-v="joystick">Joystick</button><button data-v="arrows">Arrows</button></div>
      <label class="tce-sl"><span data-l="sel">Fire size</span><input type="range" data-r="sel" min="0.6" max="1.8" step="0.05"/></label>
      <label class="tce-sl"><span>All</span><input type="range" data-r="size" min="0.7" max="1.6" step="0.05"/></label>
      <label class="tce-sl"><span>Opacity</span><input type="range" data-r="op" min="0.3" max="1" step="0.05"/></label>
      <button class="tce-b" data-a="reset">Reset</button>
      <button class="tce-b" data-a="cancel">Cancel</button>
      <button class="tce-b tce-save" data-a="save">Save</button>
    </div>
    <div class="tce-tip">Drag a control to move it · tap one to resize it</div>`;
  document.body.appendChild(ov);
  const pad = ov.querySelector('.tce-pad') as HTMLElement;
  const stage = ov.querySelector('.tce-stage') as HTMLElement;
  const names: Record<TouchCtl, string> = { steer: 'Steering', fire: 'Fire', drift: 'Drift', pause: 'Pause' };
  const rSel = ov.querySelector('[data-r="sel"]') as HTMLInputElement;
  const rSize = ov.querySelector('[data-r="size"]') as HTMLInputElement;
  const rOp = ov.querySelector('[data-r="op"]') as HTMLInputElement;
  const draw = () => {
    applyPrefs(pad, draft);
    for (const c of pad.querySelectorAll<HTMLElement>('.tc-ctl')) c.classList.toggle('sel', c.dataset.id === sel);
    for (const b of ov.querySelectorAll<HTMLElement>('[data-g="scheme"] button')) b.classList.toggle('on', b.dataset.v === draft.scheme);
    (ov.querySelector('[data-l="sel"]') as HTMLElement).textContent = `${names[sel]} size`;
    rSel.value = String(draft.layout[sel]?.s ?? 1);
    rSize.value = String(draft.size);
    rOp.value = String(draft.opacity);
  };
  /** pin a control at its current on-screen centre (first edit of a default-placed control) */
  const pin = (id: TouchCtl): CtlPos => {
    if (draft.layout[id]) return draft.layout[id]!;
    const c = pad.querySelector(`[data-id="${id}"]`) as HTMLElement;
    const r = c.getBoundingClientRect(), s = stage.getBoundingClientRect();
    return (draft.layout[id] = { x: (r.left + r.width / 2 - s.left) / s.width, y: (r.top + r.height / 2 - s.top) / s.height, s: 1 });
  };
  for (const c of pad.querySelectorAll<HTMLElement>('.tc-ctl')) {
    const id = c.dataset.id as TouchCtl;
    let drag: { pid: number; x0: number; y0: number; px: number; py: number } | null = null;
    c.addEventListener('pointerdown', (e) => {
      sel = id;
      const L = pin(id);
      drag = { pid: e.pointerId, x0: e.clientX, y0: e.clientY, px: L.x, py: L.y };
      try { c.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      draw();
      e.preventDefault();
      e.stopPropagation();
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const s = stage.getBoundingClientRect();
      const L = draft.layout[id]!;
      L.x = Math.max(0.03, Math.min(0.97, drag.px + (e.clientX - drag.x0) / s.width));
      L.y = Math.max(0.05, Math.min(0.95, drag.py + (e.clientY - drag.y0) / s.height));
      applyPrefs(pad, draft);
    });
    for (const t of ['pointerup', 'pointercancel'] as const) c.addEventListener(t, () => { if (drag) keepIn(id); drag = null; });
  }
  /** push a control back on screen (below the bar) after it grew or was dropped off the edge */
  const keepIn = (id: TouchCtl) => {
    const L = draft.layout[id];
    const c = pad.querySelector(`[data-id="${id}"]`) as HTMLElement | null;
    if (!L || !c) return;
    const sr = stage.getBoundingClientRect();
    const bar = (ov.querySelector('.tce-bar') as HTMLElement).getBoundingClientRect();
    const r = c.getBoundingClientRect();
    const d = nudge({ left: r.left - sr.left, top: r.top - sr.top, right: r.right - sr.left, bottom: r.bottom - sr.top }, sr.width, sr.height, bar.bottom - sr.top);
    if (!d.dx && !d.dy) return;
    L.x = Math.max(0, Math.min(1, L.x + d.dx / sr.width));
    L.y = Math.max(0, Math.min(1, L.y + d.dy / sr.height));
    applyPrefs(pad, draft);
  };
  rSel.addEventListener('input', () => { pin(sel).s = Number(rSel.value); applyPrefs(pad, draft); keepIn(sel); });
  rSize.addEventListener('change', () => TOUCH_CTLS.forEach(keepIn));
  rSize.addEventListener('input', () => { draft.size = Number(rSize.value); applyPrefs(pad, draft); });
  rOp.addEventListener('input', () => { draft.opacity = Number(rOp.value); applyPrefs(pad, draft); });
  for (const b of ov.querySelectorAll<HTMLElement>('[data-g="scheme"] button')) b.addEventListener('click', () => { draft.scheme = b.dataset.v as TouchScheme; draw(); });
  const close = () => { ov.remove(); onClose?.(); };
  ov.querySelector('[data-a="reset"]')!.addEventListener('click', () => { draft.layout = {}; draft.size = 1; draft.opacity = DEFAULT_PREFS.opacity; draw(); });
  ov.querySelector('[data-a="cancel"]')!.addEventListener('click', close);
  ov.querySelector('[data-a="save"]')!.addEventListener('click', () => { saveTouchPrefs(draft); p = touchPrefs(); buzz(10); close(); });
  ov.addEventListener('contextmenu', (e) => e.preventDefault());
  draw();
}

/** on-screen instructions: taps on phones / tablets, keys on desktop */
export function uiWords() {
  const t = isTouchDevice() || touchForced();
  return {
    stuck: t ? 'STUCK? TAP RESET' : 'STUCK? PRESS R TO RESET',
    flySkip: t ? 'TAP' : 'ANY KEY',
    vicSkip: t ? 'Tap to skip' : 'Click or press Space to skip',
  };
}

/** editor: how far a control's rect must move to sit fully on screen and below the editor bar (6 px margin) */
function nudge(r: { left: number; top: number; right: number; bottom: number }, vw: number, vh: number, barBottom: number) {
  const m = 6;
  let dx = 0, dy = 0;
  if (r.right - r.left > vw - 2 * m) dx = vw / 2 - (r.left + r.right) / 2;
  else if (r.left < m) dx = m - r.left;
  else if (r.right > vw - m) dx = vw - m - r.right;
  const top = barBottom + m;
  if (r.bottom - r.top > vh - top - m) dy = (top + vh) / 2 - (r.top + r.bottom) / 2;
  else if (r.top < top) dy = top - r.top;
  else if (r.bottom > vh - m) dy = vh - m - r.bottom;
  return { dx: Math.round(dx), dy: Math.round(dy) };
}

/** unit-test hooks (dev/touch.test.ts) */
export const __touchTest = {
  now: () => performance.now(),
  vote: padVote,
  nudge,
  stick: stickMap,
  hold: (h: Partial<typeof held>) => { held.left = !!h.left; held.right = !!h.right; held.accel = !!h.accel; held.brake = !!h.brake; },
  /** pretend the pad is (not) mounted, and re-read the auto-accelerate setting */
  live: (on: boolean) => { padLive = on; autoGasPref = null; coverAt = -1e9; },
};

// test / QA hooks (dev/qa/mobile.mjs)
if (typeof window !== 'undefined')
  (window as unknown as { __touch: unknown }).__touch = { setPrefs: saveTouchPrefs, prefs: touchPrefs, openEditor: () => openTouchEditor() };
if (typeof window !== 'undefined') (window as unknown as { __bkTouchWords: () => string }).__bkTouchWords = () => Object.values(uiWords()).join(' | ');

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
