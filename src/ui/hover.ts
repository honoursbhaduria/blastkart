/**
 * Shared hover helpers.
 *  - installTooltips(): one floating .bk-tooltip for every element carrying data-tip="..." (optional data-tip-h="Heading").
 *    Delegated on document, so dynamic content works. Idempotent; safe to call from every screen.
 *  - hov(el, grid?): add the shared hover classes (.bk-hov / .bk-hov-grid from hover.css).
 * Detail copy belongs in data-tip, not on the screen.
 */
import './hover.css';

let tipEl: HTMLDivElement | null = null;
let tipFor: HTMLElement | null = null;
let showTimer = 0;
let installed = false;

function place(target: HTMLElement) {
  if (!tipEl) return;
  const r = target.getBoundingClientRect();
  const t = tipEl.getBoundingClientRect();
  const gap = 8;
  let x = r.left + r.width / 2 - t.width / 2;
  let y = r.top - t.height - gap;
  if (y < 8) y = r.bottom + gap;
  x = Math.max(8, Math.min(window.innerWidth - t.width - 8, x));
  tipEl.style.transform = '';
  tipEl.style.left = `${Math.round(x)}px`;
  tipEl.style.top = `${Math.round(y)}px`;
}

function show(target: HTMLElement) {
  const text = target.dataset.tip;
  if (!text) return;
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'bk-tooltip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  tipFor = target;
  const head = target.dataset.tipH;
  tipEl.textContent = '';
  if (head) {
    const b = document.createElement('b');
    b.textContent = head;
    tipEl.appendChild(b);
  }
  tipEl.appendChild(document.createTextNode(text));
  place(target);
  tipEl.classList.add('on');
}

function hide() {
  clearTimeout(showTimer);
  tipFor = null;
  tipEl?.classList.remove('on');
}

const tipTarget = (n: EventTarget | null) => (n instanceof Element ? n.closest<HTMLElement>('[data-tip]') : null);

export function installTooltips() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return; // touch: long-press below
    const t = tipTarget(e.target);
    if (t === tipFor) return;
    hide();
    if (t) showTimer = window.setTimeout(() => t.isConnected && show(t), 350);
  });
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    if (tipFor && !tipFor.contains(e.relatedTarget as Node | null)) hide();
    else if (!tipFor) clearTimeout(showTimer);
  });
  document.addEventListener('focusin', (e) => {
    const t = tipTarget(e.target);
    if (t && (e.target as HTMLElement).matches?.(':focus-visible')) show(t);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide, true);
  // touch screens have no hover: press and hold a [data-tip] element to read its tip; it stays up briefly after lifting
  let touchHide = 0;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    clearTimeout(touchHide);
    const t = tipTarget(e.target);
    if (t) showTimer = window.setTimeout(() => t.isConnected && show(t), 420);
  });
  const touchEnd = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    clearTimeout(showTimer);
    if (tipFor || tipEl?.classList.contains('on')) touchHide = window.setTimeout(hide, 1800);
  };
  document.addEventListener('pointerup', touchEnd);
  document.addEventListener('pointercancel', touchEnd);
  window.addEventListener('scroll', hide, true);
}

/** Mark an element (and optionally its container) for the shared hover language. */
export function hov<T extends HTMLElement>(el: T, grid = false): T {
  el.classList.add(grid ? 'bk-hov-grid' : 'bk-hov');
  return el;
}

// importing this module is enough to enable [data-tip] tooltips
if (typeof document !== 'undefined') installTooltips();
