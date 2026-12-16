/**
 * Notifications: ONE system for every message the game shows.
 *
 *   notify({ kind: 'reward', title: 'Daily drop', body: '+100 coins' })      menu toast (race plate, right edge)
 *   achievement({ eyebrow: 'Pilot created', title: 'demo2005', sub: 'BK-7F3Q2', copy: 'BK-7F3Q2' })
 *                                                                           big centred moment, then docks as a toast
 *   callout('UNSTUCK', { tone: 'good' })                                    in-match banner, drops in at centre-top
 *   pushInbox({ id: 'patch-1-1', kind: 'news', title: '...', body: '...' }) persistent bell inbox
 *
 * Toasts: slanted solid plates, a solid colour block for the type icon, race-italic title, one body line, optional
 * mono subtext (game IDs) and action buttons. Stack of 3 (older ones compress), auto-dismiss with a draining line
 * (hover pauses), swipe or x dismisses, identical toasts within 5 s coalesce into "x2". Match-time toasts are dropped
 * unless `important`. A subtle existing sfx plays per type. Reduced motion: fades only.
 * window.__notifyDemo() fires every type (see the bottom of the toast section).
 */
import './notify.css';
import { UI_ICONS } from './icons';
import { X_ICONS } from './icons-extra';
import { esc } from './dom';
import { shardBurst, reducedMotion, uiSfx } from './rewardFx';

/** 'danger' is the old name of 'error' (kept so older call sites still type-check). */
export type NotifyKind = 'success' | 'reward' | 'social' | 'info' | 'warn' | 'error' | 'achievement' | 'danger';
type Kind = Exclude<NotifyKind, 'danger'>;

export interface NotifyAction {
  label: string;
  run?(): void;
  /** solid orange button (the one main action); others are dark plates */
  primary?: boolean;
  /** keep the toast open after the click (e.g. COPY) */
  keep?: boolean;
}

export interface NotifyOpts {
  title: string;
  body?: string;
  /** small mono line under the body (game ID, room code) */
  sub?: string;
  /** small label above the title; defaults to the type name ("Reward", "Friends", "Warning"…) */
  eyebrow?: string;
  kind?: NotifyKind;
  /** Inline SVG markup; defaults to an icon per kind. */
  icon?: string;
  /** ms before auto-dismiss; 0 keeps it until closed. Default 4000 (6000 with actions). */
  duration?: number;
  /** single main action (legacy shape); rendered as the primary button */
  action?: { label: string; run(): void };
  /** buttons (>= 40px): e.g. JOIN (primary) + DECLINE */
  actions?: NotifyAction[];
  /** adds a COPY button that copies this text and flips to COPIED */
  copy?: string;
  /** Clicking the toast body opens the related item. */
  onClick?: () => void;
  /** Shown even while a match is running (HUD on screen). Default false: match-time toasts are dropped. */
  important?: boolean;
  /** no sound */
  silent?: boolean;
}

export interface NotifyHandle {
  close(): void;
}

// ------------------------------------------------------------------ icons (same family as icons.ts: solid, angular, -12deg)
const slant = (body: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="translate(2.8 0.6) scale(.95) skewX(-12)">${body}</g></svg>`;
const solid = (d: string) => `<path d="${d}" fill="currentColor" fill-rule="evenodd"/>`;
export const NOTIFY_ICONS = {
  // warning triangle with a punched-out bar + dot
  warn: slant(solid('M12 1.5 23 21.5H1z M10.6 8h2.8l-.4 7.2h-2z M10.6 16.8h2.8v2.8h-2.8z')),
  // error: octagon with an X cut through
  error: slant(solid('M7 1.5h10l5.5 5.5v10L17 22.5H7L1.5 17V7z M7.8 9.9 9.9 7.8 12 9.9l2.1-2.1 2.1 2.1L14.1 12l2.1 2.1-2.1 2.1L12 14.1l-2.1 2.1-2.1-2.1L9.9 12z')),
  // achievement: angular trophy
  trophy: slant(solid('M5 2h14v2.5h3.5v4L18.4 13c-.9 1.9-2.6 3.3-4.6 3.7V19h3.4v3H6.8v-3h3.4v-2.3C8.2 16.3 6.5 14.9 5.6 13L1.5 8.5v-4H5z M4.2 7v1.3l1.3 1.4V7z M18.5 7v2.7l1.3-1.4V7z')),
  // rank-up chevrons (level up)
  level: slant(solid('M12 1 22 9v5l-10-8-10 8V9z M12 10l10 8v5l-10-8-10 8v-5z')),
  // connection: three rising bars, last one cut
  signal: slant(solid('M2 16h4v6H2z M9 11h4v11H9z M16 5h4v4.5l-4 4z M16 17.5l4-4V22h-4z')),
};

const KIND_ICON: Record<Kind, string> = {
  success: UI_ICONS.check,
  reward: UI_ICONS.gift,
  social: X_ICONS.friends,
  info: UI_ICONS.info,
  warn: NOTIFY_ICONS.warn,
  error: NOTIFY_ICONS.error,
  achievement: NOTIFY_ICONS.trophy,
};
const KIND_LABEL: Record<Kind, string> = {
  success: 'Done',
  reward: 'Reward',
  social: 'Friends',
  info: 'Notice',
  warn: 'Heads up',
  error: 'Error',
  achievement: 'Achievement',
};
/** existing one-shots, picked to stay subtle */
const KIND_SFX: Record<Kind, string> = {
  success: 'item_slot',
  reward: 'pickup',
  social: 'mount_click',
  info: 'ui_click',
  warn: 'count_tick',
  error: 'shield_hit',
  achievement: 'level_up',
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

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      /* ignore */
    }
    ta.remove();
    return ok;
  }
}
const copyAction = (text: string): NotifyAction => ({ label: 'Copy', keep: true, run: () => void copyText(text) });

/** older toasts compress (smaller, body hidden) so the newest always reads first */
function restack(host: HTMLElement) {
  const live = [...host.querySelectorAll<HTMLElement>('.nt:not(.out):not(.swiped)')];
  live.slice(MAX_TOASTS).forEach((x) => {
    x.classList.add('out');
    setTimeout(() => x.remove(), 220);
  });
  live.slice(0, MAX_TOASTS).forEach((x, i) => (x.dataset.d = String(i)));
}

/** Shows a toast. Accepts a plain string as shorthand for { title }. */
export function notify(opts: NotifyOpts | string): NotifyHandle {
  const o: NotifyOpts = typeof opts === 'string' ? { title: opts } : opts;
  const noop: NotifyHandle = { close() {} };
  if (inMatch() && !o.important) return noop;
  const kind: Kind = !o.kind ? 'info' : o.kind === 'danger' ? 'error' : o.kind;
  const acts: NotifyAction[] = [...(o.actions ?? [])];
  if (o.action) acts.unshift({ label: o.action.label, run: o.action.run, primary: true });
  if (o.copy) acts.push(copyAction(o.copy));
  const dur = o.duration ?? (acts.some((a) => !a.keep) ? 6000 : 4000);
  const key = `${kind}|${o.title}|${o.body ?? ''}`;

  // same toast again within 5 s: bump a counter and restart its timer instead of stacking a copy
  const prev = recent.get(key);
  if (prev && prev.el.isConnected && !prev.el.classList.contains('out') && Date.now() - prev.at < COALESCE_MS) {
    prev.count++;
    prev.at = Date.now();
    const n = prev.el.querySelector<HTMLElement>('.nt-n');
    if (n) n.textContent = `x${prev.count}`;
    prev.el.classList.remove('bump');
    void prev.el.offsetWidth;
    prev.el.classList.add('bump');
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
  const eyebrow = o.eyebrow ?? KIND_LABEL[kind];
  t.innerHTML = `
    <span class="nt-ic">${o.icon ?? KIND_ICON[kind]}</span>
    <div class="nt-txt">
      <small class="nt-eb">${esc(eyebrow)}</small>
      <b class="nt-t"><span>${esc(o.title)}</span><em class="nt-n"></em></b>
      ${o.body ? `<span class="nt-b">${esc(o.body)}</span>` : ''}
      ${o.sub ? `<code class="nt-sub">${esc(o.sub)}</code>` : ''}
      ${acts.length ? `<div class="nt-acts">${acts.map((a, i) => `<button type="button" class="nt-act${a.primary ? ' pri' : ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}
    </div>
    <button type="button" class="nt-x" title="Dismiss" aria-label="Dismiss">${UI_ICONS.close}</button>
    ${dur > 0 ? `<i class="nt-bar" style="animation-duration:${dur}ms"></i>` : ''}`;
  host.prepend(t);
  if (!o.silent) uiSfx(KIND_SFX[kind]);

  let closed = false;
  const close = (swiped = false) => {
    if (closed) return;
    closed = true;
    if (recent.get(key)?.el === t) recent.delete(key);
    t.classList.add(swiped ? 'swiped' : 'out');
    setTimeout(() => {
      t.remove();
      restack(host);
    }, 220);
  };
  const handle: NotifyHandle = { close: () => close() };
  recent.set(key, { el: t, at: Date.now(), count: 1, handle });

  t.querySelector('.nt-x')!.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  t.querySelectorAll<HTMLButtonElement>('.nt-act').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const a = acts[Number(b.dataset.i)];
      a.run?.();
      if (a.keep) {
        b.textContent = a.label === 'Copy' ? 'Copied' : a.label;
        b.classList.add('done');
        setTimeout(() => (b.textContent = a.label, b.classList.remove('done')), 1400);
      } else close();
    }),
  );
  // the drain line is the timer: hovering pauses it (animation-play-state)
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

  restack(host);
  return handle;
}

// ------------------------------------------------------------------ achievement moment

export interface AchievementOpts {
  /** what happened: "Pilot created", "Level up", "Badge earned" */
  eyebrow: string;
  /** the big line: the name, "Level 5", the badge */
  title: string;
  body?: string;
  /** mono line (game ID); with `copy` it gets a COPY button */
  sub?: string;
  copy?: string;
  icon?: string;
  /** ms the card holds before docking. Default 3400. */
  hold?: number;
  /** extra options for the toast it docks into */
  dock?: Partial<NotifyOpts>;
}

const achQueue: AchievementOpts[] = [];
let achBusy = false;

/**
 * A bigger moment: centred card with a solid shard burst and the title in huge race italic, then it docks
 * into a normal toast at the stack. Click x / Esc docks early; hover holds it. One at a time (queued).
 */
export function achievement(o: AchievementOpts) {
  achQueue.push(o);
  if (!achBusy) nextAchievement();
}

function dockToast(o: AchievementOpts) {
  notify({
    kind: 'achievement',
    eyebrow: o.eyebrow,
    title: o.title,
    body: o.body,
    sub: o.sub,
    copy: o.copy,
    icon: o.icon,
    duration: 7000,
    important: true,
    silent: true,
    ...o.dock,
  });
}

function nextAchievement() {
  const o = achQueue.shift();
  if (!o) {
    achBusy = false;
    return;
  }
  achBusy = true;
  // mid-match: no centre-screen card over the action, just the toast
  if (inMatch()) {
    dockToast({ ...o, dock: { ...o.dock, silent: false } });
    return void setTimeout(nextAchievement, 300);
  }
  const reduce = reducedMotion();
  const wrap = document.createElement('div');
  wrap.className = 'nt-ach-wrap';
  wrap.innerHTML = `
    <i class="nt-ach-slash s1"></i><i class="nt-ach-slash s2"></i>
    <div class="nt-ach" role="status" aria-live="polite">
      <span class="nt-ach-ic">${o.icon ?? NOTIFY_ICONS.trophy}</span>
      <div class="nt-ach-tx">
        <small>${esc(o.eyebrow)}</small>
        <b>${esc(o.title)}</b>
        ${o.body ? `<span class="nt-ach-b">${esc(o.body)}</span>` : ''}
        ${o.sub || o.copy ? `<div class="nt-ach-id">${o.sub ? `<code>${esc(o.sub)}</code>` : ''}${o.copy ? '<button type="button" class="nt-act" data-copy>Copy</button>' : ''}</div>` : ''}
      </div>
      <button type="button" class="nt-x" title="Dismiss" aria-label="Dismiss">${UI_ICONS.close}</button>
      <i class="nt-bar" style="animation-duration:${o.hold ?? 3400}ms"></i>
    </div>`;
  document.body.appendChild(wrap);
  const card = wrap.querySelector<HTMLElement>('.nt-ach')!;
  uiSfx('level_up');

  if (!reduce) {
    const r = card.getBoundingClientRect();
    shardBurst(wrap, { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5, color: '#ffc83d', n: 18, spread: Math.min(260, r.width * 0.5), rays: Math.min(560, r.width * 0.95), behind: true });
    card.animate(
      [
        { transform: 'translateX(-90px) scale(.82)', opacity: 0 },
        { transform: 'translateX(10px) scale(1.04)', opacity: 1, offset: 0.55 },
        { transform: 'translateX(0) scale(1)', opacity: 1 },
      ],
      { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1.15)', fill: 'backwards' },
    );
    card.querySelector('b')!.animate([{ transform: 'translateX(60px) skewX(-12deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 360, delay: 120, easing: 'cubic-bezier(.2,.9,.3,1.1)', fill: 'backwards' });
    wrap.querySelectorAll<HTMLElement>('.nt-ach-slash').forEach((s, i) =>
      s.animate(
        [
          { transform: 'translateX(-120vw) skewX(-24deg)' },
          { transform: 'translateX(0) skewX(-24deg)', offset: 0.35 },
          { transform: 'translateX(0) skewX(-24deg)', offset: 0.7 },
          { transform: 'translateX(120vw) skewX(-24deg)' },
        ],
        { duration: 1500, delay: i * 70, easing: 'cubic-bezier(.3,.8,.3,1)', fill: 'both' },
      ),
    );
  } else card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, fill: 'backwards' });

  let done = false;
  const dock = () => {
    if (done) return;
    done = true;
    removeEventListener('keydown', onKey, true);
    const finish = () => {
      wrap.remove();
      dockToast(o);
      setTimeout(nextAchievement, 250);
    };
    if (reduce) return void card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished.then(finish, finish);
    // fly toward where the toast stack sits (bottom-right / right edge)
    const r = card.getBoundingClientRect();
    const s = getStack().getBoundingClientRect();
    const tx = s.right - 170 - (r.left + r.width / 2);
    const ty = s.bottom - 40 - (r.top + r.height / 2);
    card.animate(
      [
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
        { transform: 'translate(0,-8px) scale(1.03)', opacity: 1, offset: 0.18 },
        { transform: `translate(${tx}px, ${ty}px) scale(.32)`, opacity: 0 },
      ],
      { duration: 460, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' },
    ).finished.then(finish, finish);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      dock();
    }
  };
  addEventListener('keydown', onKey, true);
  card.querySelector('.nt-x')!.addEventListener('click', dock);
  card.querySelector('.nt-bar')!.addEventListener('animationend', dock);
  const cp = card.querySelector<HTMLButtonElement>('[data-copy]');
  cp?.addEventListener('click', async () => {
    const ok = await copyText(o.copy!);
    cp.textContent = ok ? 'Copied' : 'Copy failed';
    cp.classList.add('done');
    setTimeout(() => (cp.textContent = 'Copy', cp.classList.remove('done')), 1400);
  });
}

// ------------------------------------------------------------------ in-match callouts

export type CalloutTone = 'neutral' | 'good' | 'reward' | 'warn' | 'bad';
export interface CalloutOpts {
  tone?: CalloutTone;
  icon?: string;
  /** tiny label above the text ("Challenge complete") */
  eyebrow?: string;
  /** right-hand value (e.g. coin amount); `valueIcon` sits before it */
  value?: string;
  valueIcon?: string;
  /** defaults to the HUD's toast slot (centre-top), else a fixed layer */
  host?: HTMLElement;
  /** ms, default 2200 */
  duration?: number;
  sfx?: string | null;
}

const TONE_ICON: Record<CalloutTone, string> = {
  neutral: UI_ICONS.bolt,
  good: UI_ICONS.check,
  reward: X_ICONS.season,
  warn: NOTIFY_ICONS.warn,
  bad: NOTIFY_ICONS.error,
};

/** best guess at a tone from the (upper-case) mode / match strings, so `ctx.toast(text)` needs no changes */
export function calloutTone(text: string): CalloutTone {
  const t = text.toUpperCase();
  if (/RETURN IT|BOUNTY ON YOU|GOT THE BOMB|TANKS FULL|STUCK\?|ZONE CLOSING|FINAL COLLAPSE|WALL SURGE|RECONNECT|PIT BAY MOVING|JAMMED/.test(t)) return 'warn';
  if (/LOST|ELIMINATED|STOLEN|SPILLED|DROPPED|BLEW UP|BOOM|WAS TAKEN|YANKED|PUSHED OFF|OUT —|NO LIVES|REMOVED|CLOSED/.test(t)) return 'bad';
  if (/\+\d|WIN|CLAIMED|CAPTURED|BANKED|^STOLE |LAST KART|FULL TANK|CHALLENGE/.test(t)) return 'reward';
  if (/^YOU |YOU HAVE|RETURNED|IS HOME|HANDOFF|HANDED|PASSED|UNSTUCK|^RESET|NEW PIT BAY|YOU ARE HOST/.test(t)) return 'good';
  return 'neutral';
}

let calloutLayer: HTMLElement | null = null;
const calloutRecent = new Map<string, { el: HTMLElement; n: number; timer: number }>();

/** Short, punchy centre-top banner for in-match events (KO streaks, unstuck, objective events). */
export function callout(text: string, o: CalloutOpts = {}) {
  let host = o.host ?? document.querySelector<HTMLElement>('.bk-hud .bk-toasts');
  if (!host || !host.isConnected) {
    if (!calloutLayer || !calloutLayer.isConnected) {
      calloutLayer = document.createElement('div');
      calloutLayer.className = 'ntc-layer';
      document.body.appendChild(calloutLayer);
    }
    host = calloutLayer;
  }
  const tone = o.tone ?? calloutTone(text);
  const dur = o.duration ?? 2200;
  const key = `${tone}|${text}`;
  const out = (el: HTMLElement) => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  };
  const prev = calloutRecent.get(key);
  if (prev && prev.el.isConnected && !prev.el.classList.contains('out')) {
    prev.n++;
    prev.el.querySelector('.ntc-n')!.textContent = `x${prev.n}`;
    prev.el.classList.remove('bump');
    void prev.el.offsetWidth;
    prev.el.classList.add('bump');
    clearTimeout(prev.timer);
    prev.timer = window.setTimeout(() => (out(prev.el), calloutRecent.delete(key)), dur);
    return;
  }
  const c = document.createElement('div');
  c.className = `ntc ntc-${tone}`;
  c.setAttribute('role', 'status');
  c.innerHTML = `<span class="ntc-ic">${o.icon ?? TONE_ICON[tone]}</span><span class="ntc-tx">${o.eyebrow ? `<small>${esc(o.eyebrow)}</small>` : ''}<b>${esc(text)}</b></span>${
    o.value ? `<span class="ntc-v">${o.valueIcon ?? ''}<b>${esc(o.value)}</b></span>` : ''
  }<em class="ntc-n"></em>`;
  host.prepend(c);
  const live = [...host.querySelectorAll<HTMLElement>('.ntc:not(.out)')];
  live.slice(3).forEach(out);
  live.forEach((x, i) => (x.dataset.d = String(i)));
  const sfx = o.sfx === undefined ? (tone === 'warn' ? 'count_tick' : null) : o.sfx;
  if (sfx) uiSfx(sfx);
  const rec = { el: c, n: 1, timer: window.setTimeout(() => (out(c), calloutRecent.get(key)?.el === c && calloutRecent.delete(key)), dur) };
  calloutRecent.set(key, rec);
}

// ------------------------------------------------------------------ dev showcase: window.__notifyDemo(which?)

function notifyDemo(which: string = 'toasts') {
  const toasts: NotifyOpts[] = [
    { kind: 'success', title: 'Equipped Volt Gloss', body: 'Saved to your Striker chassis' },
    { kind: 'reward', title: '+250 coins', body: 'Weekly challenge cleared', icon: UI_ICONS.coin },
    { kind: 'social', eyebrow: 'Race invite', title: 'nitro_jo invited you', body: 'Team Battle · Tidebreak', sub: 'ROOM K7QF', duration: 15000, actions: [{ label: 'Join', primary: true }, { label: 'Decline' }] },
    { kind: 'social', eyebrow: 'Friend request', title: 'drift.king wants to race', sub: 'BK-4M2XP', actions: [{ label: 'Accept', primary: true }, { label: 'Later' }] },
    { kind: 'social', eyebrow: 'Online', title: 'nitro_jo is online', body: 'In the garage' },
    { kind: 'info', title: 'You are host', body: 'Pick the map and start when ready' },
    { kind: 'warn', eyebrow: 'Connection', title: 'Reconnecting…', body: 'Holding your seat for 20 s', icon: NOTIFY_ICONS.signal },
    { kind: 'warn', eyebrow: 'Server', title: 'Server is waking up', body: 'Usually takes under a minute' },
    { kind: 'error', title: 'Room not found', body: 'Check the code and try again' },
    { kind: 'error', eyebrow: 'Connection', title: 'Connection lost', body: 'Back to the garage', icon: NOTIFY_ICONS.signal },
  ];
  const fire = (list: NotifyOpts[]) => list.forEach((t, i) => setTimeout(() => notify({ duration: 60000, important: true, ...t }), i * 180));
  switch (which) {
    case 'toasts':
      return fire(toasts.slice(0, 3));
    case 'social':
      return fire(toasts.slice(2, 5));
    case 'alerts':
      return fire([toasts[5], toasts[6], toasts[8]]);
    case 'all':
      return toasts.forEach((t, i) => setTimeout(() => notify({ important: true, ...t }), i * 1600));
    case 'pilot':
      return achievement({ eyebrow: 'Pilot created', title: 'demo2005', body: 'Friends find you with your game ID', sub: 'BK-7F3Q2', copy: 'BK-7F3Q2', icon: UI_ICONS.user, hold: 60000 });
    case 'level':
      return achievement({ eyebrow: 'Level up', title: 'Level 5', body: 'Unlocked: Carbon Rims · +100 coins', icon: NOTIFY_ICONS.level, hold: 60000 });
    case 'callouts': {
      const list: [string, CalloutOpts?][] = [
        ['DOUBLE KO', { tone: 'reward', eyebrow: 'Streak' }],
        ['UNSTUCK'],
        ['CORE CAPTURED!'],
      ];
      return list.forEach(([t, c], i) => setTimeout(() => callout(t, { duration: 60000, ...c }), i * 220));
    }
  }
}
(window as unknown as { __notifyDemo: typeof notifyDemo }).__notifyDemo = notifyDemo;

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
