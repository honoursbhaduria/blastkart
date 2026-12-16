/**
 * Notifications: a toast stack (max 3, 3.5 s, hover pauses, click opens, swipe or x dismisses, identical toasts
 * within 5 s coalesce, silent during matches unless important) and a
 * persistent inbox (unread badge source for the landing bell). Safe to call from the game:
 *   notify({ kind: 'reward', title: 'Level 13', body: '+50 coins' })
 *   pushInbox({ id: 'patch-1-1', kind: 'news', title: '...', body: '...' })
 */
import './notify.css';
import { UI_ICONS } from './icons';
import { X_ICONS } from './icons-extra';
import { esc } from './dom';

export type NotifyKind = 'info' | 'reward' | 'success' | 'warn' | 'danger';

export interface NotifyOpts {
  title: string;
  body?: string;
  kind?: NotifyKind;
  /** Inline SVG markup; defaults to an icon per kind. */
  icon?: string;
  /** ms before auto-dismiss; 0 keeps it until closed. Default 3500. */
  duration?: number;
  action?: { label: string; run(): void };
  /** Clicking the toast body opens the related item. */
  onClick?: () => void;
  /** Shown even while a match is running (HUD on screen). Default false: match-time toasts are dropped. */
  important?: boolean;
}

export interface NotifyHandle {
  close(): void;
}

const KIND_ICON: Record<NotifyKind, string> = {
  info: X_ICONS.bell,
  reward: UI_ICONS.gift,
  success: UI_ICONS.check,
  warn: UI_ICONS.info,
  danger: UI_ICONS.close,
};
const MAX_TOASTS = 3;
const COALESCE_MS = 5000;

let stack: HTMLElement | null = null;
function getStack() {
  if (stack && stack.isConnected) return stack;
  stack = document.createElement('div');
  stack.className = 'nt-stack';
  stack.setAttribute('role', 'status');
  stack.setAttribute('aria-live', 'polite');
  document.body.appendChild(stack);
  return stack;
}

/** key -> live toast, for coalescing identical toasts fired within COALESCE_MS */
const recent = new Map<string, { el: HTMLElement; at: number; count: number; handle: NotifyHandle }>();
const inMatch = () => !!document.querySelector('.bk-hud');

/** Shows a toast. Accepts a plain string as shorthand for { title }. */
export function notify(opts: NotifyOpts | string): NotifyHandle {
  const o: NotifyOpts = typeof opts === 'string' ? { title: opts } : opts;
  const noop: NotifyHandle = { close() {} };
  if (inMatch() && !o.important) return noop;
  const kind = o.kind ?? 'info';
  const dur = o.duration ?? 3500;
  const key = `${kind}|${o.title}|${o.body ?? ''}`;

  // same toast again within 5 s: bump a counter and restart its timer instead of stacking a copy
  const prev = recent.get(key);
  if (prev && prev.el.isConnected && !prev.el.classList.contains('out') && Date.now() - prev.at < COALESCE_MS) {
    prev.count++;
    prev.at = Date.now();
    const n = prev.el.querySelector<HTMLElement>('.nt-n');
    if (n) n.textContent = `x${prev.count}`;
    const bar = prev.el.querySelector<HTMLElement>('.nt-bar');
    if (bar) {
      bar.style.animationName = 'none';
      void bar.offsetWidth;
      bar.style.animationName = '';
    }
    return prev.handle;
  }

  const host = getStack();
  const t = document.createElement('div');
  t.className = `nt nt-${kind}${o.onClick ? ' link' : ''}`;
  t.innerHTML = `
    <span class="nt-ic">${o.icon ?? KIND_ICON[kind]}</span>
    <div class="nt-txt"><b>${esc(o.title)}<em class="nt-n"></em></b>${o.body ? `<span>${esc(o.body)}</span>` : ''}</div>
    ${o.action ? `<button class="nt-act">${esc(o.action.label)}</button>` : ''}
    <button class="nt-x" title="Dismiss" aria-label="Dismiss">${UI_ICONS.close}</button>
    ${dur > 0 ? `<i class="nt-bar" style="animation-duration:${dur}ms"></i>` : ''}`;
  host.prepend(t);

  let closed = false;
  const close = (swiped = false) => {
    if (closed) return;
    closed = true;
    if (recent.get(key)?.el === t) recent.delete(key);
    t.classList.add(swiped ? 'swiped' : 'out');
    setTimeout(() => t.remove(), 220);
  };
  const handle: NotifyHandle = { close: () => close() };
  recent.set(key, { el: t, at: Date.now(), count: 1, handle });

  t.querySelector('.nt-x')!.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  t.querySelector('.nt-act')?.addEventListener('click', (e) => {
    e.stopPropagation();
    o.action!.run();
    close();
  });
  // the progress line is the timer: hovering pauses it (animation-play-state)
  t.querySelector('.nt-bar')?.addEventListener('animationend', () => close());

  // swipe right to dismiss; a plain click opens the related item
  let x0 = 0, dx = 0, down = false;
  t.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    down = true;
    x0 = e.clientX;
    dx = 0;
    t.setPointerCapture(e.pointerId);
  });
  t.addEventListener('pointermove', (e) => {
    if (!down) return;
    dx = Math.max(0, e.clientX - x0);
    if (dx > 4) t.style.transform = `translateX(${dx}px)`, (t.style.opacity = String(1 - Math.min(dx / 160, 0.8)));
  });
  t.addEventListener('pointerup', () => {
    if (!down) return;
    down = false;
    if (dx > 80) return close(true);
    t.style.transform = '';
    t.style.opacity = '';
    if (dx < 6 && o.onClick) {
      o.onClick();
      close();
    }
  });
  t.addEventListener('pointercancel', () => {
    down = false;
    t.style.transform = '';
    t.style.opacity = '';
  });

  const live = [...host.querySelectorAll('.nt:not(.out):not(.swiped)')];
  live.slice(MAX_TOASTS).forEach((x) => {
    x.classList.add('out');
    setTimeout(() => x.remove(), 220);
  });
  return handle;
}

// ------------------------------------------------------------------ inbox

export type InboxKind = 'reward' | 'item' | 'news' | 'social';
export interface InboxItem {
  id: string;
  kind: InboxKind;
  title: string;
  body: string;
  time: number;
  read: boolean;
  /** Action id the landing understands: 'daily' | 'shop' | 'collection' | 'friends' | 'host'. */
  action?: string;
  actionLabel?: string;
  /** reward rows: already collected; the row shows "Claimed" instead of the button */
  claimed?: boolean;
}

const KEY = 'bka.inbox.v1';
const SEEDED = 'bka.inbox.seeded';
let items: InboxItem[] | null = null;

function load(): InboxItem[] {
  if (items) return items;
  try {
    items = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    items = [];
  }
  if (!Array.isArray(items)) items = [];
  let seeded = true;
  try {
    seeded = !!localStorage.getItem(SEEDED);
  } catch {
    /* storage blocked: no seeded inbox */
  }
  if (!seeded) {
    const now = Date.now();
    const h = 3600e3;
    items.push(
      { id: 'versus-open', kind: 'news', title: 'Versus is open', body: 'Team Battle, 2v2 to 5v5', time: now - 2 * h, read: false, action: 'host', actionLabel: 'Host' },
      { id: 'shop-volt', kind: 'item', title: 'Volt Gloss in shop', body: '400 coins', time: now - 5 * h, read: false, action: 'shop', actionLabel: 'View' },
      { id: 'friends-soon', kind: 'social', title: 'Friend invites', body: 'Sign in to add pilots', time: now - 26 * h, read: false, action: 'friends', actionLabel: 'Open' },
    );
    try {
      localStorage.setItem(SEEDED, '1');
    } catch {
      /* ignore */
    }
    save();
  }
  return items;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(items ?? []));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent('bka:inbox'));
}

export function inboxItems(): InboxItem[] {
  return [...load()].sort((a, b) => b.time - a.time);
}

/** Adds (or replaces, by id) an inbox entry. New entries are unread. */
export function pushInbox(item: Omit<InboxItem, 'time' | 'read'> & { time?: number; read?: boolean }) {
  const list = load();
  const i = list.findIndex((x) => x.id === item.id);
  const next: InboxItem = { time: Date.now(), read: false, ...item };
  if (i >= 0) list[i] = { ...next, read: item.read ?? list[i].read };
  else list.push(next);
  save();
}

export function removeInbox(id: string) {
  const list = load();
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return;
  list.splice(i, 1);
  save();
}

/** Marks one entry (or all when id is omitted) as read. */
export function markRead(id?: string) {
  let changed = false;
  for (const x of load()) {
    if ((id === undefined || x.id === id) && !x.read) {
      x.read = true;
      changed = true;
    }
  }
  if (changed) save();
}

export function unreadCount() {
  return load().filter((x) => !x.read).length;
}

export function timeAgo(t: number) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export const INBOX_ICONS: Record<InboxKind, string> = {
  reward: UI_ICONS.gift,
  item: X_ICONS.tag,
  news: X_ICONS.news,
  social: X_ICONS.friends,
};
