/**
 * One reusable modal. Rounded ink card, scale+fade in over a dim backdrop, Esc / click-out close,
 * focus moves in on open, Tab is trapped, and focus returns to the opener on close.
 *
 *   const p = openPopup({ title: 'Join room', kicker: 'Private match', body: '<input ...>',
 *     actions: [{ label: 'Cancel' }, { label: 'Join', primary: true, run: () => ... }] });
 */
import './popup.css';
import './hover'; // [data-tip] tooltips + shared hover classes
import { UI_ICONS } from './icons';
import { esc } from './dom';

export interface PopupAction {
  label: string;
  id?: string;
  icon?: string;
  primary?: boolean;
  disabled?: boolean;
  /** Return false to keep the popup open. */
  run?(p: PopupHandle): void | boolean;
}

export interface PopupOpts {
  title: string;
  kicker?: string;
  /** Icon tile left of the title (inline SVG). */
  icon?: string;
  body: string | HTMLElement;
  size?: 'sm' | 'md' | 'lg';
  actions?: PopupAction[];
  /** Mount point. Defaults to #ui, then body. */
  root?: HTMLElement;
  className?: string;
  onClose?(): void;
}

export interface PopupHandle {
  el: HTMLElement;
  body: HTMLElement;
  close(): void;
  q<T extends HTMLElement = HTMLElement>(sel: string): T;
}

const open: PopupHandle[] = [];
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export function openPopup(o: PopupOpts): PopupHandle {
  const root = o.root ?? document.getElementById('ui') ?? document.body;
  const opener = document.activeElement as HTMLElement | null;

  const wrap = document.createElement('div');
  wrap.className = `pp ${o.className ?? ''}`;
  wrap.innerHTML = `
    <div class="pp-back"></div>
    <div class="pp-card pp-${o.size ?? 'md'}" role="dialog" aria-modal="true" aria-label="${esc(o.title)}" tabindex="-1">
      <header class="pp-head">
        ${o.icon ? `<span class="pp-ic">${o.icon}</span>` : ''}
        <div class="pp-ttl">${o.kicker ? `<span class="pp-kick">${esc(o.kicker)}</span>` : ''}<h3>${esc(o.title)}</h3></div>
        <button class="pp-x" title="Close (Esc)" aria-label="Close">${UI_ICONS.close}</button>
      </header>
      <div class="pp-body"></div>
      ${o.actions?.length ? `<footer class="pp-acts"></footer>` : ''}
    </div>`;
  const body = wrap.querySelector('.pp-body') as HTMLElement;
  if (typeof o.body === 'string') body.innerHTML = o.body;
  else body.appendChild(o.body);

  let closed = false;
  const h: PopupHandle = {
    el: wrap,
    body,
    q: (sel) => wrap.querySelector(sel) as any,
    close() {
      if (closed) return;
      closed = true;
      wrap.classList.add('out');
      document.removeEventListener('keydown', onKey, true);
      const i = open.indexOf(h);
      if (i >= 0) open.splice(i, 1);
      setTimeout(() => wrap.remove(), 180);
      o.onClose?.();
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    },
  };

  const acts = wrap.querySelector('.pp-acts');
  o.actions?.forEach((a) => {
    const b = document.createElement('button');
    b.className = `pp-btn ${a.primary ? 'primary' : ''}`;
    if (a.id) b.dataset.x = a.id;
    b.disabled = !!a.disabled;
    b.innerHTML = `${a.icon ?? ''}<span>${esc(a.label)}</span>`;
    b.addEventListener('click', () => {
      if (a.run?.(h) === false) return;
      h.close();
    });
    acts!.appendChild(b);
  });

  const onKey = (e: KeyboardEvent) => {
    if (open[open.length - 1] !== h) return;
    if (e.code === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      h.close();
    } else if (e.key === 'Tab') {
      const f = [...wrap.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        last.focus();
        e.preventDefault();
      } else if (!e.shiftKey && document.activeElement === last) {
        first.focus();
        e.preventDefault();
      }
    }
  };
  document.addEventListener('keydown', onKey, true);
  // typing inside the popup must not drive the kart / trigger game hotkeys
  const stop = (e: KeyboardEvent) => e.code !== 'Escape' && e.stopPropagation();
  wrap.addEventListener('keydown', stop);
  wrap.addEventListener('keyup', stop);
  wrap.querySelector('.pp-back')!.addEventListener('pointerdown', () => h.close());
  wrap.querySelector('.pp-x')!.addEventListener('click', () => h.close());

  root.appendChild(wrap);
  open.push(h);
  // .pp-more on the card while the body has content below the fold (touch CSS draws an edge shadow over the footer)
  const card = wrap.querySelector('.pp-card') as HTMLElement;
  // (rects, not scrollTop / scrollHeight: those disagree by a few % inside a CSS-zoomed layer)
  const more = () => {
    const last = body.lastElementChild;
    card.classList.toggle('pp-more', !!last && body.scrollHeight > body.clientHeight + 2 && last.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom + 2);
  };
  body.addEventListener('scroll', more, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(more).observe(body);
  requestAnimationFrame(more);
  // focus the first input, else the primary action, else the card. Touch devices: the card (an input would pop the
  // on-screen keyboard over half the popup before the player chose to type; a button would show a focus ring)
  const target =
    (touchKeyboard() ? null : wrap.querySelector<HTMLElement>('.pp-body input, .pp-body select') ?? wrap.querySelector<HTMLElement>('.pp-btn.primary:not([disabled])')) ??
    (wrap.querySelector('.pp-card') as HTMLElement);
  setTimeout(() => target.focus({ preventScroll: true }), 30);
  return h;
}

/** True on touch-first devices, where focusing a text field opens the on-screen keyboard. */
export function touchKeyboard(): boolean {
  return document.documentElement.classList.contains('bk-touchdev') || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
}

/** Closes every open popup (e.g. when leaving the menu). */
export function closeAllPopups() {
  [...open].forEach((p) => p.close());
}
