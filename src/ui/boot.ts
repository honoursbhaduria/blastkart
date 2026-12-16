/**
 * First-load screen: a full-bleed closed roller shutter in natural daylight with the logo painted on the slats.
 * The approved look (rendered by src/ui/bootShutter.ts) is baked to static images in public/boot/ and
 * shown by index.html with no JS at all (background-size: cover, anchored to the bottom edge so the bottom rail
 * and handle are never cropped).
 *
 * This module only drives the progress hairline above the rail and the exit: bootDone() rolls the shutter up
 * (judder, then accelerating; transform only, ~740 ms) as soon as any bootGate() promises have settled, revealing
 * the landing behind. If the image fails
 * to load, the door falls back to plain CSS slats.
 *
 *   import { bootProgress, bootTrack, bootDone } from './ui/boot';   // import first in main.ts
 *   bootProgress(1, 3);                       // explicit step/total
 *   await bootTrack(fontsPromise);            // or: count promises (each adds to total, resolves +1)
 *   void bootDone();                          // opens immediately
 *
 * bootGate(promise) holds the roll-up until the scene behind is painted (capped at ~5.6 s from page start).
 * A safety timer runs bootDone() after 8 s if nobody calls it.
 */
import './boot.css';

export const VERSION = '1.0.0';

/** door roll (ms); keep in sync with boot.css */
const EXIT_MS = 760;

let root: HTMLElement | null = null;
let lineEl: HTMLElement | null = null;
let shown = 0; // 0..1 actually displayed
let explicit = 0;
let tracked = 0;
let settled = 0;
let safety = 0;
let leaving: Promise<void> | null = null;
let tick = 0;

/** same choice as the media queries in index.html / boot.css */
function shutterUrl() {
  return `${import.meta.env.BASE_URL}boot/shutter-${innerWidth < 1300 ? 1280 : 1920}.webp`;
}

/** things the shutter must wait for before it opens (e.g. the garage's first rendered frame) */
const gates: Promise<unknown>[] = [];
/** the door never waits on gates past this point (ms since navigation); main.ts' own cap is 6 s */
const GATE_CAP = 5600;

/**
 * Hold the roll-up until `p` settles, so the scene behind the shutter is already painted when it opens.
 * Capped: after ~5.6 s from page start the door opens regardless.
 */
/**
 * Built-in gate: if the landing menu is mounted, wait until its 3D preview has a canvas in garage mode
 * (.bk-menu.gx-garage-on). The preview renders on every animation frame, so the two frames waited after
 * this guarantee the garage has been drawn behind the door. No menu on the page: nothing to wait for.
 */
function landingPainted(): Promise<void> {
  return new Promise((res) => {
    const check = () => {
      const menu = document.querySelector('.bk-menu');
      if (!menu || menu.querySelector('.bk-preview canvas') && menu.classList.contains('gx-garage-on')) return res();
      if (!menu.querySelector('.bk-preview')) return res(); // menu without a preview panel
      requestAnimationFrame(check);
    };
    check();
  });
}

export function bootGate(p: Promise<unknown>) {
  gates.push(p.catch(() => undefined));
}

function mount() {
  if (root || typeof document === 'undefined') return;
  let el = document.getElementById('bk-boot');
  if (!el) {
    // no inline splash (dev page / tests): build the same markup
    el = document.createElement('div');
    el.id = 'bk-boot';
    el.innerHTML = '<div class="bt-door"></div>';
    document.body.prepend(el);
  }
  root = el;
  const door = el.querySelector('.bt-door') as HTMLElement;
  door.insertAdjacentHTML('beforeend', '<div class="bt-line"><b></b></div>');
  lineEl = el.querySelector('.bt-line b');
  // fallback: plain CSS slats if the baked image cannot load
  const probe = new Image();
  probe.onerror = () => root?.classList.add('bt-noimg');
  probe.src = shutterUrl();
  safety = window.setTimeout(() => void bootDone(), 8000);
  render();
}

function target() {
  const t = tracked ? settled / tracked : 0;
  return Math.min(1, Math.max(explicit, t));
}

/** status hairline eases toward the target */
function render() {
  if (!root) return;
  const goal = target();
  cancelAnimationFrame(tick);
  const step = () => {
    shown += (goal - shown) * 0.2;
    if (Math.abs(goal - shown) < 0.003) shown = goal;
    if (lineEl) lineEl.style.transform = `scaleX(${shown})`;
    if (shown !== goal) tick = requestAnimationFrame(step);
  };
  step();
}

/** Step `step` of `total` finished. Never moves backwards. */
export function bootProgress(step: number, total: number) {
  mount();
  if (total > 0) explicit = Math.max(explicit, Math.min(1, step / total));
  render();
}

/** Counts a promise toward boot progress; resolves/rejects exactly like `p`. */
export function bootTrack<T>(p: Promise<T>): Promise<T> {
  mount();
  tracked++;
  render();
  const one = () => {
    settled++;
    render();
  };
  p.then(one, one);
  return p;
}

/** True until bootDone() has finished its exit. */
export function bootActive() {
  return root !== null;
}

/** Opens at once: the shutter judders and rolls up out of the top, revealing the landing. */
export function bootDone(): Promise<void> {
  if (leaving) return leaving;
  if (!root) {
    const el = document.getElementById('bk-boot');
    if (!el) return (leaving = Promise.resolve());
    mount();
  }
  const el = root!;
  clearTimeout(safety);
  cancelAnimationFrame(tick);
  if (lineEl) lineEl.style.transform = 'scaleX(1)';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const capLeft = Math.max(0, GATE_CAP - performance.now());
  const ready = Promise.race([Promise.all([...gates, landingPainted()]), new Promise((r) => setTimeout(r, capLeft))]);
  leaving = ready
    // two frames so whatever the gates unlocked has been composited behind the door
    .then(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    .then(
      () =>
        new Promise<void>((res) => {
          el.style.pointerEvents = 'none';
          el.removeAttribute('aria-busy');
          el.classList.add(reduce ? 'bt-fade' : 'bt-out');
          setTimeout(
            () => {
              el.remove();
              root = null;
              res();
            },
            reduce ? 220 : EXIT_MS,
          );
        }),
    );
  return leaving;
}

mount();
