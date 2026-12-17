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
/*
 * One in-match callout system, three sizes:
 *   big    - stamped centre-top banner with an icon block and a slam (GET READY, BACK IN, CORE CAPTURED, FINAL MINUTE,
 *            KO streak stamps). One at a time.
 *   normal - centre-top banner (UNSTUCK, ZONE CLOSING, YOU TAKE THE LEAD). Up to two under a big one.
 *   minor  - small left-side feed line, bottom-left corner (+ CAROM, X JOINED, X HAS THE BOMB). Up to four.
 * The centre lane is a priority queue: nothing ever overlaps (flex column), a higher-priority callout bumps the
 * lowest visible one, lower ones wait (and are dropped if they go stale). Team colour via `color`.
 * Tone and size are guessed from the text when omitted, so `ctx.toast('CORE CAPTURED!')` just works.
 */

export type CalloutTone = 'neutral' | 'good' | 'reward' | 'warn' | 'bad';
export type CalloutSize = 'big' | 'normal' | 'minor';
export interface CalloutOpts {
  tone?: CalloutTone;
  size?: CalloutSize;
  /** 0..5; default big 3, bad/warn/reward 2, others 1. Higher bumps lower. */
  priority?: number;
  /** team / kart colour for the block + underline (overrides the tone colour) */
  color?: string;
  icon?: string;
  /** tiny label above the text ("Challenge complete", "Streak") */
  eyebrow?: string;
  /** small tag after the text ("SHIELD 2s") */
  sub?: string;
  /** right-hand value (e.g. coin amount); `valueIcon` sits before it */
  value?: string;
  valueIcon?: string;
  /** centre lane host; defaults to the HUD's toast slot (centre-top), else a fixed layer */
  host?: HTMLElement;
  /** ms on screen; default big 2400, normal 2000, minor 3200 */
  duration?: number;
  /** existing SfxName, or null for silence; default per tone/size */
  sfx?: string | null;
}

const TONE_ICON: Record<CalloutTone, string> = {
  neutral: UI_ICONS.bolt,
  good: UI_ICONS.check,
  reward: X_ICONS.season,
  warn: NOTIFY_ICONS.warn,
  bad: NOTIFY_ICONS.error,
};
/** subtle existing one-shots; minor feed lines are silent (the event itself usually has a sound) */
const TONE_SFX: Record<CalloutTone, string | null> = {
  neutral: null,
  good: 'item_slot',
  reward: 'pickup',
  warn: 'count_tick',
  bad: 'shield_hit',
};

/** best guess at a tone from the (upper-case) mode / match strings */
export function calloutTone(text: string): CalloutTone {
  const t = text.toUpperCase();
  if (/RETURN IT|BOUNTY ON YOU|GOT THE BOMB|TANKS FULL|STUCK\?|ZONE CLOSING|FINAL COLLAPSE|WALL SURGE|RECONNECT|PIT BAY MOVING|JAMMED|FINAL MINUTE|LEFT$|SECONDS/.test(t)) return 'warn';
  if (/LOST|ELIMINATED|STOLEN|SPILLED|DROPPED|BLEW UP|BOOM|WAS TAKEN|YANKED|PUSHED OFF|OUT —|NO LIVES|REMOVED|CLOSED/.test(t)) return 'bad';
  if (/\+\d|WIN|CLAIMED|CAPTURED|BANKED|^STOLE |LAST KART|FULL TANK|CHALLENGE|DOUBLE|TRIPLE|STREAK/.test(t)) return 'reward';
  if (/^YOU |YOU HAVE|RETURNED|IS HOME|HANDOFF|HANDED|PASSED|UNSTUCK|^RESET|NEW PIT BAY|YOU ARE HOST|BACK IN|^GO/.test(t)) return 'good';
  return 'neutral';
}
/** best guess at a size: match-defining moments stamp big, other karts' business goes to the side feed */
export function calloutSize(text: string): CalloutSize {
  const t = text.toUpperCase();
  if (/CAPTURED|WINS|^ROUND \d|^YOU WIN ROUND|LAST KART|FINAL COLLAPSE|GOT THE BOMB|^YOU HAVE THE CORE|HANDOFF — YOU|FINAL MINUTE|GET READY|BACK IN|ELIMINATED|^BOOM/.test(t)) return 'big';
  if (/^\+ |JOINED|LEFT THE MATCH|HOST MIGRATED|HAS THE BOMB|BLEW UP| OUT — |OWNS THE SPOTLIGHT|HAS THE .* CORE|HANDED TO|NEW PIT BAY|PIT BAY MOVING|TAKES THE LEAD$|FULL TANK \+/.test(t) && !/^YOU/.test(t)) return 'minor';
  return 'normal';
}

interface Live { el: HTMLElement; pri: number; big: boolean; key: string; n: number; timer: number; dur: number }
interface Pending { text: string; o: CalloutOpts; pri: number; big: boolean; at: number }
let calloutLayer: HTMLElement | null = null;
let lane: { host: HTMLElement; live: Live[]; queue: Pending[] } | null = null;
const LANE_MAX = 2;

function laneHost(o: CalloutOpts) {
  let host = o.host ?? document.querySelector<HTMLElement>('.bk-hud .bk-toasts');
  if (!host || !host.isConnected) {
    if (!calloutLayer || !calloutLayer.isConnected) {
      calloutLayer = document.createElement('div');
      calloutLayer.className = 'ntc-layer';
      document.body.appendChild(calloutLayer);
    }
    host = calloutLayer;
  }
  if (!lane || lane.host !== host) lane = { host, live: [], queue: [] };
  return lane;
}

function calloutEl(text: string, o: CalloutOpts, tone: CalloutTone, cls: string) {
  const c = document.createElement('div');
  c.className = `${cls} ${cls}-${tone}`;
  c.setAttribute('role', 'status');
  if (o.color) c.style.setProperty('--k', o.color);
  c.innerHTML = `<span class="ntc-ic">${o.icon ?? TONE_ICON[tone]}</span><span class="ntc-tx">${o.eyebrow ? `<small>${esc(o.eyebrow)}</small>` : ''}<b>${esc(text)}</b></span>${
    o.sub ? `<span class="ntc-sub">${esc(o.sub)}</span>` : ''
  }${o.value ? `<span class="ntc-v">${o.valueIcon ?? ''}<b>${esc(o.value)}</b></span>` : ''}<em class="ntc-n"></em>`;
  return c;
}

function bump(el: HTMLElement, n: number) {
  el.querySelector('.ntc-n')!.textContent = `x${n}`;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

function laneOut(L: NonNullable<typeof lane>, x: Live, fast = false) {
  clearTimeout(x.timer);
  L.live = L.live.filter((y) => y !== x);
  x.el.classList.add('out');
  if (fast) x.el.classList.add('fast');
  setTimeout(() => {
    x.el.remove();
    laneDrain(L);
  }, fast ? 120 : 240);
  laneDepth(L);
}
function laneDepth(L: NonNullable<typeof lane>) {
  // the big stamp sits on top (CSS order); normals under it, the newest one full size, older ones compressed
  const normals = L.live.filter((x) => !x.big);
  normals.forEach((x, i) => (x.el.dataset.d = String(normals.length - 1 - i)));
  L.live.filter((x) => x.big).forEach((x) => (x.el.dataset.d = '0'));
}
function laneDrain(L: NonNullable<typeof lane>) {
  const now = performance.now();
  if (now < heldUntil) return;
  // stale low-priority events are dropped instead of arriving late
  L.queue = L.queue.filter((p) => p.pri >= 3 || now - p.at < 2500);
  L.queue.sort((a, b) => b.pri - a.pri || a.at - b.at);
  while (L.queue.length) {
    const p = L.queue[0];
    if (!laneFits(L, p)) break;
    L.queue.shift();
    laneShow(L, p);
  }
}
function laneFits(L: NonNullable<typeof lane>, p: { big: boolean }) {
  if (p.big) return !L.live.some((x) => x.big);
  return L.live.filter((x) => !x.big).length < LANE_MAX;
}
function laneShow(L: NonNullable<typeof lane>, p: Pending) {
  const tone = p.o.tone ?? calloutTone(p.text);
  const dur = p.o.duration ?? (p.big ? 2400 : 2000);
  const c = calloutEl(p.text, p.o, tone, 'ntc');
  if (p.big) c.classList.add('big');
  L.host.prepend(c);
  const sfx = p.o.sfx === undefined ? (p.big ? (TONE_SFX[tone] ?? 'mount_click') : TONE_SFX[tone]) : p.o.sfx;
  if (sfx) uiSfx(sfx);
  const x: Live = { el: c, pri: p.pri, big: p.big, key: `${tone}|${p.text}`, n: 1, timer: 0, dur };
  x.timer = window.setTimeout(() => laneOut(L, x), dur);
  L.live.push(x);
  laneDepth(L);
}

let heldUntil = 0;
let holdTimer = 0;
/**
 * Clears the centre lane for `ms` (the KO medal owns that spot): visible callouts fade, new ones queue
 * and arrive afterwards (stale low-priority ones are dropped). Minor feed lines are unaffected.
 */
export function holdCallouts(ms: number) {
  const L = laneHost({});
  heldUntil = Math.max(heldUntil, performance.now() + ms);
  L.host.classList.add('ntc-held');
  clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => {
    L.host.classList.remove('ntc-held');
    laneDrain(L);
  }, heldUntil - performance.now());
}

/** Centre-top banner (big / normal) or side-feed line (minor) for an in-match event. */
export function callout(text: string, o: CalloutOpts = {}) {
  const size = o.size ?? calloutSize(text);
  if (size === 'minor') return void feedLine(text, o);
  const L = laneHost(o);
  const tone = o.tone ?? calloutTone(text);
  const big = size === 'big';
  const pri = o.priority ?? (big ? 3 : tone === 'bad' || tone === 'warn' || tone === 'reward' ? 2 : 1);
  // the same callout again while it is up: "x2" and a fresh timer
  const key = `${tone}|${text}`;
  const same = L.live.find((x) => x.key === key && !x.el.classList.contains('out'));
  if (same) {
    bump(same.el, ++same.n);
    clearTimeout(same.timer);
    same.timer = window.setTimeout(() => laneOut(L, same), same.dur);
    return;
  }
  const p: Pending = { text, o, pri, big, at: performance.now() };
  if (performance.now() < heldUntil) return void L.queue.push(p);
  if (laneFits(L, p)) return laneShow(L, p);
  // full: bump the lowest-priority visible one of the same class if this one matters more, else wait
  const rival = L.live.filter((x) => x.big === big).sort((a, b) => a.pri - b.pri)[0];
  if (rival && rival.pri < pri) {
    laneOut(L, rival, true);
    return laneShow(L, p);
  }
  L.queue.push(p);
}

let feed: HTMLElement | null = null;
const feedRecent = new Map<string, { el: HTMLElement; n: number; timer: number }>();
/** Minor event: a small slanted line in the left-side feed, bottom-left corner (max 4, newest at the bottom). */
export function feedLine(text: string, o: CalloutOpts = {}) {
  const hud = document.querySelector<HTMLElement>('.bk-hud');
  if (!feed || !feed.isConnected || (hud && feed.parentElement !== hud)) {
    feed?.remove();
    feed = document.createElement('div');
    feed.className = hud ? 'ntf-feed' : 'ntf-feed ntf-fixed';
    (hud ?? document.body).appendChild(feed);
  }
  const tone = o.tone ?? calloutTone(text);
  const dur = o.duration ?? 3200;
  const key = `${tone}|${text}`;
  const out = (el: HTMLElement) => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  };
  const prev = feedRecent.get(key);
  if (prev && prev.el.isConnected && !prev.el.classList.contains('out')) {
    bump(prev.el, ++prev.n);
    clearTimeout(prev.timer);
    prev.timer = window.setTimeout(() => (out(prev.el), feedRecent.delete(key)), dur);
    return;
  }
  const c = calloutEl(text, o, tone, 'ntf');
  feed.appendChild(c);
  [...feed.querySelectorAll<HTMLElement>('.ntf:not(.out)')].reverse().slice(4).forEach(out);
  if (o.sfx) uiSfx(o.sfx);
  feedRecent.set(key, { el: c, n: 1, timer: window.setTimeout(() => (out(c), feedRecent.get(key)?.el === c && feedRecent.delete(key)), dur) });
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
  const fire = (list: NotifyOpts[]) => list.forEach((t) => notify({ duration: 60000, important: true, ...t }));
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
        ['CORE CAPTURED!', { color: '#ff6a1a', eyebrow: 'Blaze scores' }],
        ['UNSTUCK'],
        ['FINAL MINUTE'],
        ['ZONE CLOSING'],
        ['+ CAROM', { icon: UI_ICONS.bolt }],
        ['NITRO_JO JOINED'],
        ['ION HAS THE BLAZE CORE', { color: '#19d3ff' }],
        ['DRIFT.KING TAKES THE LEAD'],
      ];
      return list.forEach(([t, c]) => callout(t, { duration: 60000, ...c }));
    }
    case 'clear':
      document.querySelectorAll('.nt, .nt-ach-wrap, .ntc, .ntf').forEach((e) => e.remove());
      if (lane) for (const x of lane.live) clearTimeout(x.timer);
      lane = null;
      feedRecent.clear();
      recent.clear();
      return;
    case 'spawn':
      return callout('GET READY', { size: 'big', tone: 'neutral', sub: 'FIRST TO 10 KOs', duration: 60000 });
    case 'respawn':
      return callout('BACK IN', { size: 'big', tone: 'good', sub: 'SHIELD 2s', duration: 60000 });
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
