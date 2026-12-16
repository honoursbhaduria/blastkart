/**
 * EVENT / ARENA select sheet: a full-height carousel of tall portrait cards between the landing's top and
 * bottom bars. Opened from the PLAY button (flow 'play': EVENT step -> ARENA step, START launches) or from the
 * EVENT / ARENA cards (flow 'pick': select & close).
 *
 * Keys: Left/Right or A/D browse, Enter select (play flow: START), Esc back/close. Mouse wheel, drag and
 * clicking a side card browse; clicking the focused card selects.
 */
import './selectSheet.css';
import { MAPS } from '../game/maps';
import { esc } from './dom';
import { mapImage, hasMapImage } from './mapThumbs';

export type SheetStep = 'mode' | 'map';

export interface SheetMode {
  id: string;
  name: string;
  description: string;
  chip: string;
  versus: boolean;
}

export interface SelectSheetOpts {
  root: HTMLElement;
  flow: 'play' | 'pick';
  step: SheetStep;
  /** live settings view */
  get(): { mode: string; map: string; teamSize: number; duration: number; versus: boolean; teamMin: number; teamMax: number };
  modes(versus: boolean): SheetMode[];
  modeTint(id: string): string;
  modeIcon(id: string): string;
  lengths: [number, string][];
  randomArt: string;
  setMode(id: string): void;
  setMap(id: string): void;
  setLobby(to: 'ffa' | 'vs'): void;
  stepTeam(d: number): void;
  setLength(v: number): void;
  onStart(): void;
  onClose(): void;
}

export interface SelectSheet {
  el: HTMLElement;
  close(): void;
  readonly open: boolean;
}

/** Arena facts for the focused card (short, scannable). */
export const MAP_INFO: Record<string, { theme: string; best: string; size: number }> = {
  proving: { theme: 'Daylight test pad', best: 'Free-For-All · Hot Bomb', size: 152 },
  stadium: { theme: 'Night stadium, floodlit', best: 'Team Battle · Spotlight', size: 156 },
  foundry: { theme: 'Steelworks at sunset', best: 'Capture the Core · Fuel Haul', size: 152 },
  harbor: { theme: 'Container port, daytime', best: 'Coin Rush · Turf Burn', size: 156 },
  desert: { theme: 'Canyon outpost, midday', best: 'Last Kart Standing · Free-For-All', size: 152 },
  sluice: { theme: 'Alpine dam, two bases', best: 'Capture the Core · Team Battle', size: 224 },
  tidebreak: { theme: 'Sea fort at golden hour, two bases', best: 'Capture the Core · Team Battle', size: 216 },
  junction: { theme: 'Motorway interchange at night, two bases', best: 'Capture the Core · Team Battle', size: 220 },
};
/** Maps behind a level gate (none today; the card supports it). */
const LOCKED: Record<string, number> = {};

const LOCK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h1.5v11h-13V10zm2.6 0h4.8V7a2.4 2.4 0 0 0-4.8 0z" fill="currentColor"/></svg>`;


export function openSelectSheet(o: SelectSheetOpts): SelectSheet {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.className = `ss ss-${o.flow}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  const opener = document.activeElement as HTMLElement | null;
  el.setAttribute('aria-label', 'Select event and arena');
  el.innerHTML = `
    <div class="ss-head">
      <nav class="ss-steps">
        <button type="button" data-ss-step="mode"><span>Event</span></button>
        <button type="button" data-ss-step="map"><span>Arena</span></button>
      </nav>
      <div class="ss-lobby"><button type="button" data-ss-lobby="ffa">FFA</button><button type="button" data-ss-lobby="vs">Versus</button></div>
      <button type="button" class="ss-x" data-ss-close aria-label="Close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg></button>
    </div>
    <div class="ss-stage"><div class="ss-track"></div></div>
    <div class="ss-foot">
      <div class="ss-hints">
        <span><kbd>Esc</kbd>Back</span><span><kbd>&larr;</kbd><kbd>&rarr;</kbd>Browse</span><span><kbd>Enter</kbd><em class="ss-enter-l">Select</em></span>
      </div>
      <div class="ss-opts">
        <div class="ss-opt ss-teams"><small>Teams</small><button type="button" data-ss-team="-1" aria-label="Smaller teams">&minus;</button><b class="ss-ts"></b><button type="button" data-ss-team="1" aria-label="Bigger teams">+</button></div>
        <div class="ss-opt ss-len" title="Match length (minutes)"><small>Min</small>${o.lengths.map(([v, n]) => `<button type="button" data-ss-len="${v}" aria-label="${esc(n)}">${Math.round(v / 60)}</button>`).join('')}</div>
        <button type="button" class="ss-arena" data-ss-step="map"><span class="ss-arena-img"></span><span class="ss-arena-t"><small>Arena</small><b></b></span></button>
      </div>
      <button type="button" class="ss-start" data-ss-start><b>Start</b><svg class="chev" viewBox="0 0 20 32" aria-hidden="true"><path d="M2 2h8l10 14-10 14H2l10-14z"/></svg><kbd>Enter</kbd></button>
    </div>`;
  // top-level layer above the landing bars: the scrim blurs the whole viewport, the landing goes inert underneath
  document.body.appendChild(el);
  o.root.inert = true;
  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-ss-close]')) close();
    else if (!dragged && (t === el || t.classList.contains('ss-stage') || t.classList.contains('ss-track'))) close(); // click on the scrim
  });
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
  const track = $('.ss-track');
  const stage = $('.ss-stage');

  let step: SheetStep = o.step;
  let ids: string[] = [];
  let focus = 0;
  let isOpen = true;

  const mapName = (id: string) => (id === 'random' ? 'Random' : (MAPS.find((m) => m.id === id)?.name ?? id));

  function modeCard(m: SheetMode, i: number) {
    // text-first event card: small line icon, name, one-line description, player count
    const meta = m.chip === 'VS' ? 'Two teams' : m.chip === 'Teams' ? 'Two teams' : m.chip ? `${m.chip} pilots` : '';
    return `<button type="button" class="ss-card ss-mode" data-i="${i}" data-id="${m.id}" style="--mc:${o.modeTint(m.id)}">
      <span class="ss-mico">${o.modeIcon(m.id)}</span>
      <span class="ss-body">
        <span class="ss-k"><span class="ss-lbl">Event</span><span class="ss-tag">Selected</span></span>
        <b class="ss-name">${esc(m.name)}</b>
        <span class="ss-desc">${esc(m.description)}</span>
        ${meta ? `<span class="ss-meta">${esc(meta)}</span>` : ''}
      </span>
    </button>`;
  }
  function mapCard(id: string, i: number) {
    const lock = LOCKED[id];
    const info = MAP_INFO[id];
    const map = MAPS.find((m) => m.id === id);
    const img = hasMapImage(id)
      ? `<img src="${mapImage(id, 'tall')}" alt="" draggable="false" decoding="async">`
      : `<svg viewBox="0 0 30 40" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g transform="translate(-25 -4)">${o.randomArt}</g></svg>`;
    const desc = id === 'random' ? 'A different arena every match' : (info?.theme ?? map?.description ?? '');
    const meta = id === 'random' ? `${MAPS.length} arenas in rotation` : info ? `${info.size} m square` : '';
    const plan = hasMapImage(id) ? `<span class="ss-plan"><img src="${mapImage(id, 'top')}" alt="" draggable="false" decoding="async"></span>` : '';
    return `<button type="button" class="ss-card ss-map ${lock ? 'locked' : ''} ${id === 'random' ? 'ss-random' : ''}" data-i="${i}" data-id="${id}">
      <span class="ss-img">${img}</span>${plan}
      ${lock ? `<span class="ss-lock">${LOCK_SVG}</span>` : ''}
      <span class="ss-body">
        <span class="ss-k">${lock ? `<span class="ss-req">Level ${lock}</span>` : '<span class="ss-lbl">Arena</span><span class="ss-tag">Selected</span>'}</span>
        <b class="ss-name">${esc(mapName(id))}</b>
        ${desc ? `<span class="ss-desc">${esc(desc)}</span>` : ''}
        ${meta ? `<span class="ss-meta">${esc(meta)}</span>` : ''}
      </span>
    </button>`;
  }

  function build() {
    const g = o.get();
    el.dataset.step = step;
    el.querySelectorAll<HTMLElement>('[data-ss-step]').forEach((b) => b.classList.toggle('on', b.dataset.ssStep === step && !b.classList.contains('ss-arena')));
    if (step === 'mode') {
      const list = o.modes(g.versus);
      ids = list.map((m) => m.id);
      track.innerHTML = list.map(modeCard).join('');
      focus = Math.max(0, ids.indexOf(g.mode));
    } else {
      ids = [...MAPS.map((m) => m.id), 'random'];
      track.innerHTML = ids.map(mapCard).join('');
      focus = Math.max(0, ids.indexOf(g.map));
    }
    track.querySelectorAll<HTMLElement>('.ss-card').forEach((c) => c.addEventListener('click', () => onCard(Number(c.dataset.i))));
    sync();
    layout(true);
  }

  function sync() {
    const g = o.get();
    el.querySelectorAll<HTMLElement>('[data-ss-lobby]').forEach((b) => b.classList.toggle('on', (b.dataset.ssLobby === 'vs') === g.versus));
    $('.ss-teams').hidden = !g.versus;
    $('.ss-ts').textContent = `${g.teamSize}v${g.teamSize}`;
    $<HTMLButtonElement>('[data-ss-team="-1"]').disabled = g.teamSize <= g.teamMin;
    $<HTMLButtonElement>('[data-ss-team="1"]').disabled = g.teamSize >= g.teamMax;
    el.querySelectorAll<HTMLElement>('[data-ss-len]').forEach((b) => b.classList.toggle('on', Number(b.dataset.ssLen) === g.duration));
    $('.ss-arena-img').innerHTML = hasMapImage(g.map) ? `<img src="${mapImage(g.map, 'card')}" alt="" decoding="async">` : `<svg viewBox="0 0 80 48" preserveAspectRatio="xMidYMid slice">${o.randomArt}</svg>`;
    $('.ss-arena-t b').textContent = mapName(g.map);
    const cur = step === 'mode' ? g.mode : g.map;
    track.querySelectorAll<HTMLElement>('.ss-card').forEach((c) => c.classList.toggle('sel', c.dataset.id === cur));
    $('.ss-enter-l').textContent = o.flow === 'play' ? 'Start' : 'Select';
  }

  /** card width + gap (px) from the CSS custom properties */
  function metrics() {
    const c = track.querySelector<HTMLElement>('.ss-card');
    const w = c ? c.offsetWidth : 300;
    const gap = parseFloat(getComputedStyle(track).columnGap || '24') || 24;
    return { w, gap };
  }
  function layout(instant = false) {
    const { w, gap } = metrics();
    const center = stage.clientWidth / 2;
    const x = center - (focus * (w + gap) + w / 2);
    track.classList.toggle('instant', instant || reduce);
    track.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
    track.querySelectorAll<HTMLElement>('.ss-card').forEach((c, i) => {
      const d = i - focus;
      c.classList.toggle('focus', d === 0);
      c.style.setProperty('--d', String(Math.max(-3, Math.min(3, d))));
      c.tabIndex = d === 0 ? 0 : -1;
    });
    if (instant) requestAnimationFrame(() => track.classList.remove('instant'));
  }
  function go(i: number) {
    const n = Math.max(0, Math.min(ids.length - 1, i));
    if (n === focus) return;
    focus = n;
    layout();
    // browsing previews the pick on the bottom bar right away (cheap, and Esc keeps it)
    commit(false);
  }
  function commit(andClose: boolean) {
    const id = ids[focus];
    if (!id || LOCKED[id]) return;
    if (step === 'mode') o.setMode(id);
    else o.setMap(id);
    sync();
    if (andClose) close();
  }
  function onCard(i: number) {
    if (dragged) return;
    if (i !== focus) return go(i);
    select();
  }
  function select() {
    if (o.flow === 'pick') return commit(true);
    commit(false);
    if (step === 'mode') {
      step = 'map';
      build();
    } else o.onStart();
  }
  function back() {
    if (o.flow === 'play' && step === 'map' && o.step === 'mode') {
      step = 'mode';
      build();
    } else close();
  }

  // ---- input
  const onKey = (e: KeyboardEvent) => {
    if (!isOpen) return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || document.querySelector('.pp, .cx-pop, .cx-modal')) return;
    const k = e.code;
    if (k === 'ArrowLeft' || k === 'KeyA') go(focus - 1);
    else if (k === 'ArrowRight' || k === 'KeyD') go(focus + 1);
    else if (k === 'Enter' || k === 'NumpadEnter') {
      if (o.flow === 'play') {
        commit(false);
        o.onStart();
      } else select();
    } else if (k === 'Escape') back();
    else if (k === 'Tab') {
      // focus trap
      const f = [...el.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((b) => b.offsetParent);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i < 0 || i === f.length - 1 ? 0 : i + 1;
      f[n].focus({ preventScroll: true });
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener('keydown', onKey, true);

  let wheelT = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const now = performance.now();
      if (now - wheelT < 140) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(d) < 4) return;
      wheelT = now;
      go(focus + (d > 0 ? 1 : -1));
    },
    { passive: false },
  );

  // drag: the track follows the pointer, release snaps to the nearest card
  let dragX = -1;
  let dragDx = 0;
  let dragged = false;
  let base = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragX = e.clientX;
    dragDx = 0;
    dragged = false;
    const m = /translate3d\(([-\d.]+)px/.exec(track.style.transform);
    base = m ? parseFloat(m[1]) : 0;
  });
  const onMove = (e: PointerEvent) => {
    if (dragX < 0) return;
    dragDx = e.clientX - dragX;
    if (!dragged && Math.abs(dragDx) > 8) {
      dragged = true;
      track.classList.add('instant');
      stage.setPointerCapture?.(e.pointerId);
    }
    if (dragged) track.style.transform = `translate3d(${(base + dragDx).toFixed(1)}px,0,0)`;
  };
  const onUp = () => {
    if (dragX < 0) return;
    dragX = -1;
    if (!dragged) return;
    track.classList.remove('instant');
    const { w, gap } = metrics();
    const steps = Math.round(-dragDx / (w + gap));
    if (steps) go(focus + steps);
    else layout();
    setTimeout(() => (dragged = false), 0);
  };
  stage.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);

  el.querySelectorAll<HTMLElement>('[data-ss-step]').forEach((b) =>
    b.addEventListener('click', () => {
      const to = b.dataset.ssStep as SheetStep;
      if (to === step) return;
      commit(false);
      step = to;
      build();
    }),
  );
  el.querySelectorAll<HTMLElement>('[data-ss-lobby]').forEach((b) =>
    b.addEventListener('click', () => {
      o.setLobby(b.dataset.ssLobby as 'ffa' | 'vs');
      if (step === 'mode') build();
      else sync();
    }),
  );
  el.querySelectorAll<HTMLElement>('[data-ss-team]').forEach((b) =>
    b.addEventListener('click', () => {
      o.stepTeam(Number(b.dataset.ssTeam));
      sync();
    }),
  );
  el.querySelectorAll<HTMLElement>('[data-ss-len]').forEach((b) =>
    b.addEventListener('click', () => {
      o.setLength(Number(b.dataset.ssLen));
      sync();
    }),
  );
  $('[data-ss-start]').addEventListener('click', () => {
    commit(false);
    o.onStart();
  });
  const onResize = () => layout(true);
  window.addEventListener('resize', onResize);

  function close() {
    if (!isOpen) return;
    isOpen = false;
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('resize', onResize);
    el.classList.add('out');
    setTimeout(() => el.remove(), reduce ? 0 : 200);
    o.root.inert = false;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    o.onClose();
  }

  build();
  return {
    el,
    close,
    get open() {
      return isOpen;
    },
  };
}
