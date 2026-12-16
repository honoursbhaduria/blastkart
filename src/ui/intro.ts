/**
 * Match loading screen (start -> match ready). The arena's own render fills the screen with a slow push-in;
 * a solid slanted plate carries the arena name and the mode in race italic plus its rules in one line; the
 * starting grid lists every racer (helmet, kart number, name; team colours in team modes); the progress bar
 * is made of the REAL loading stages (main.ts / prewarm.ts report them as they run); tips rotate underneath.
 * When the match is ready the plate slides away and the picture dissolves into the live flyover.
 *
 *   const intro = showMatchIntro({ mode: settings.mode, map: mapId });   // ids or display names
 *   intro.stage('arena', 0.5, 'detail');                                  // real stage progress (0..1)
 *   intro.setGrid([...]);                                                 // once the karts exist
 *   await intro.done();                                                   // plays the reveal, then removes itself
 *
 * Calling showMatchIntro() while one is already up returns that same intro (labels updated), so the
 * landing can raise it the moment PLAY is pressed and main.ts can adopt it in start().
 * If nobody adopts an intro raised with `auto`, it reveals itself after `auto` ms.
 * cancel() drops it quickly (e.g. the player left a team lobby).
 * The root carries the `mintro` class while it covers the screen: the flyover holds its opening frame until
 * the reveal starts (styles key off `.mi-root`, which stays through the dissolve).
 */
import './intro.css';
import { MODES, TEAMS, botsForTeamSize } from '../game/modes';
import { MAPS } from '../game/maps';
import { loadSettings } from '../settings';
import { logoMarkSvg } from '../brand/logo';
import { esc, fmtTime } from './dom';
import { hasMapImage, mapImage } from './mapThumbs';

export interface MatchIntroOpts {
  /** mode id ('coins') or display name */
  mode: string;
  /** map id ('harbor'), 'random', or display name */
  map: string;
  /** small line in the header, e.g. "Solo vs 7 bots · 5 min" */
  sub?: string;
  /** ms after which an un-adopted intro reveals by itself (landing safety net). 0 = never. */
  auto?: number;
  /** kept for callers of the old card; the grid strip now shows the real line-up */
  grid?: { pos: number; of: number };
}

/** One racer on the starting-grid strip. */
export interface GridEntry {
  name: string;
  number: number;
  /** helmet shell colour and kart paint (#hex) */
  helmet: string;
  paint: string;
  /** 0 / 1 in team modes, -1 otherwise */
  team: number;
  me?: boolean;
  bot?: boolean;
}

/** Real loading stages, in order; weights are rough shares of a typical load. */
export const LOAD_STAGES = [
  { id: 'fonts', label: 'Signage', w: 4 },
  { id: 'arena', label: 'Building arena', w: 16 },
  { id: 'grid', label: 'Rolling karts out', w: 14 },
  { id: 'models', label: 'Kart models', w: 12 },
  { id: 'sky', label: 'Sky and light', w: 8 },
  { id: 'textures', label: 'Uploading textures', w: 12 },
  { id: 'shaders', label: 'Compiling shaders', w: 28 },
  { id: 'audio', label: 'Engines warm', w: 6 },
] as const;
export type LoadStage = (typeof LOAD_STAGES)[number]['id'];

export interface MatchIntro {
  /** Overall progress 0..1 (legacy; stage() is preferred and drives the bar). */
  setProgress(p: number): void;
  /** Real progress of one loading stage (0..1); earlier stages count as complete. */
  stage(id: LoadStage, frac: number, detail?: string): void;
  /** Fill the starting-grid strip. */
  setGrid(entries: GridEntry[]): void;
  /** Plays the reveal (after a short minimum on-screen time) and resolves when the intro is gone. */
  done(): Promise<void>;
  /** Removes the intro quickly with no reveal. */
  cancel(): void;
}

const MIN_SHOW = 900;
const TIP_MS = 3200;

const TIPS = [
  'Release a long drift for a mini-turbo',
  'Hound locks onto the kart ahead',
  'Tripwire drops behind you',
  'Bulwark gives six seconds of immunity',
  'Explosions set Slick ablaze',
  'Hold fire to charge the Lance',
  'Towline reels rivals in',
  'Shockwave hits everything close',
  'Crates respawn: learn their spots',
  'A purple drift spark is the biggest boost',
];

type IntroHandle = MatchIntro & { update(o: MatchIntroOpts): void; adopt(): void };
let current: IntroHandle | null = null;

const findMode = (m: string) => MODES.find((x) => x.id === m || x.name.toLowerCase() === m.toLowerCase());
const findMap = (m: string) => MAPS.find((x) => x.id === m || x.name.toLowerCase() === m.toLowerCase());
const modeName = (m: string) => findMode(m)?.name ?? m;
const mapName = (m: string) => (m === 'random' ? 'Random arena' : (findMap(m)?.name ?? m));

/** Blend a #rrggbb toward the ink base (k = share of ink). */
function inkMix(hex: string, k: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#141a24';
  const n = parseInt(m[1], 16);
  const ink = [0x0d, 0x11, 0x18];
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v, i) => Math.round(v * (1 - k) + ink[i] * k));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Top-down arena plan (flat fills only): ground tinted from the map's palette, wall line, centre circle,
 * pickup crates where the map actually puts them. viewBox -100..100.
 */
export function mapPlanSvg(mapId: string, opts: { you?: [number, number] } = {}) {
  const map = mapId === 'random' ? undefined : findMap(mapId);
  const W = 88;
  if (!map) {
    return `<svg class="bk-plan" viewBox="-100 -100 200 200" aria-hidden="true">
      <rect x="-${W}" y="-${W}" width="${W * 2}" height="${W * 2}" fill="#141a24" stroke="#2a3442" stroke-width="2"/>
      ${[-44, 0, 44].map((v) => `<path d="M${v} -${W}V${W}M-${W} ${v}H${W}" stroke="#1c2430" stroke-width="1.5"/>`).join('')}
      <text x="0" y="30" text-anchor="middle" font-family="Saira Extra Condensed" font-style="italic" font-weight="900" font-size="96" fill="#2a3442">?</text>
    </svg>`;
  }
  const pts = map.pickups;
  const half = Math.max(30, ...pts.map(([x, z]) => Math.max(Math.abs(x), Math.abs(z)))) * 1.16;
  const s = W / half;
  const ground = inkMix(map.env.background, 0.72);
  const line = inkMix(map.env.background, 0.5);
  const grid = [-0.5, 0, 0.5].map((f) => f * W);
  const crates = pts
    .map(([x, z]) => `<rect x="-3.6" y="-3.6" width="7.2" height="7.2" transform="translate(${(x * s).toFixed(1)} ${(z * s).toFixed(1)}) rotate(45)"/>`)
    .join('');
  const you = opts.you ? `<g class="pl-you" transform="translate(${opts.you[0]} ${opts.you[1]})"><path d="M0 -9 7 6H-7Z" fill="#ff5a14"/></g>` : '';
  return `<svg class="bk-plan" viewBox="-100 -100 200 200" aria-hidden="true">
    <rect x="-${W}" y="-${W}" width="${W * 2}" height="${W * 2}" fill="${ground}"/>
    ${grid.map((v) => `<path d="M${v} -${W}V${W}M-${W} ${v}H${W}" stroke="${line}" stroke-width="1" opacity=".55"/>`).join('')}
    <circle r="${(W * 0.24).toFixed(1)}" fill="none" stroke="${line}" stroke-width="2"/>
    <rect x="-${W}" y="-${W}" width="${W * 2}" height="${W * 2}" fill="none" stroke="#f2efe8" stroke-width="2.5"/>
    <g fill="#ff5a14">${crates}</g>${you}
  </svg>`;
}

/** Flat side-on racing helmet: shell colour, paint stripe, dark visor (solid fills only). */
export function gridHelmetSvg(helmet: string, paint: string) {
  const h = /^#[0-9a-f]{3,8}$/i.test(helmet) ? helmet : '#d8d4cc';
  const p = /^#[0-9a-f]{3,8}$/i.test(paint) ? paint : '#ff5a14';
  return `<svg viewBox="0 0 64 56" aria-hidden="true"><g transform="skewX(-8) translate(6 0)">
    <path d="M6 40C6 20 18 6 35 6c14 0 22 10 22 23v11l-5 8H12l-6-8z" fill="${h}"/>
    <path d="M11 29C14 17 24 10 36 10l-3 6c-9 1-15 6-18 13z" fill="${p}"/>
    <path d="M8 42h48l-2 4H10z" fill="${p}"/>
    <path d="M27 24h30v12H29z" fill="#0b0e13"/><path d="M30 26h24v3H31z" fill="#ffffff" opacity=".22"/>
  </g></svg>`;
}

function placeholderGrid(modeId: string): GridEntry[] {
  let n = 8;
  let s: ReturnType<typeof loadSettings> | null = null;
  try {
    s = loadSettings();
    n = findMode(modeId)?.versus ? botsForTeamSize(s.teamSize) + 1 : Math.max(1, Math.round(s.bots)) + 1;
  } catch {
    /* defaults */
  }
  n = Math.min(16, Math.max(2, n));
  const versus = !!findMode(modeId)?.versus;
  return Array.from({ length: n }, (_, i) => ({
    name: i === 0 ? (s?.name || 'You') : '',
    number: i === 0 ? (s?.number ?? 0) : 0,
    helmet: i === 0 ? (s?.helmet ?? '#d8d4cc') : '',
    paint: i === 0 ? (s?.paint ?? '#ff5a14') : '',
    team: versus ? (i < Math.ceil(n / 2) ? 0 : 1) : -1,
    me: i === 0,
  }));
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function showMatchIntro(o: MatchIntroOpts): MatchIntro {
  if (current) {
    current.adopt();
    current.update(o);
    return current;
  }
  const reduce = reducedMotion();
  const t0 = performance.now();
  const el = document.createElement('div');
  el.className = `mintro mi-root ${reduce ? 'mi-reduce' : ''}`;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = `
    <div class="mi-bg"><img class="mi-hero" alt="" decoding="async" draggable="false"/><i class="mi-veil"></i></div>
    <i class="mi-plate"></i>
    <div class="mi-body">
      <header class="mi-top">
        <span class="mi-mark">${logoMarkSvg({ size: 40 })}</span>
        <span class="mi-sub"></span>
        <span class="mi-facts"></span>
      </header>
      <section class="mi-title">
        <div class="mi-kick"><i></i><span>Arena</span></div>
        <h1 class="mi-map"><span></span></h1>
        <div class="mi-mode"><b></b><span class="mi-rules"></span></div>
      </section>
      <section class="mi-gridwrap">
        <div class="mi-gridhead"><span>Starting grid</span><em class="mi-count"></em></div>
        <div class="mi-grid"></div>
      </section>
      <footer class="mi-foot">
        <div class="mi-tip"><span class="mi-tag">Tip</span><span class="mi-tipt"><i></i><i></i></span></div>
        <div class="mi-load">
          <div class="mi-loadtxt"><span class="mi-stage">Loading</span><em class="mi-detail"></em><b class="mi-pct">0%</b></div>
          <div class="mi-bar">${LOAD_STAGES.map((s) => `<i style="flex:${s.w}" data-s="${s.id}"><u></u></i>`).join('')}</div>
        </div>
      </footer>
    </div>`;
  document.body.appendChild(el);
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
  const segs = new Map<string, HTMLElement>([...el.querySelectorAll<HTMLElement>('.mi-bar > i')].map((i) => [i.dataset.s!, i]));

  // tips: two stacked lines crossfading
  const tipEls = [...el.querySelectorAll<HTMLElement>('.mi-tipt i')];
  let tipI = Math.floor(Math.random() * TIPS.length);
  let tipSlot = 0;
  tipEls[0].textContent = TIPS[tipI];
  tipEls[0].classList.add('on');
  const tipTimer = window.setInterval(() => {
    tipI = (tipI + 1) % TIPS.length;
    tipEls[tipSlot].classList.remove('on');
    tipSlot ^= 1;
    tipEls[tipSlot].textContent = TIPS[tipI];
    tipEls[tipSlot].classList.add('on');
  }, TIP_MS);

  // ---- progress: per-stage fractions; the bar segments fill from them
  const frac = new Map<string, number>();
  let legacy = 0;
  let stageId = '';
  let detail = '';
  let shownPct = -1;
  const total = LOAD_STAGES.reduce((a, s) => a + s.w, 0);
  function overall() {
    let sum = 0;
    for (const s of LOAD_STAGES) sum += s.w * (frac.get(s.id) ?? 0);
    return Math.max(legacy, sum / total);
  }
  function paint() {
    for (const s of LOAD_STAGES) {
      const f = frac.get(s.id) ?? 0;
      const seg = segs.get(s.id)!;
      seg.style.setProperty('--f', f.toFixed(3));
      seg.classList.toggle('full', f >= 1);
    }
    const pct = Math.floor(overall() * 100);
    if (pct !== shownPct) {
      shownPct = pct;
      $('.mi-pct').textContent = `${pct}%`;
    }
    const st = LOAD_STAGES.find((s) => s.id === stageId);
    $('.mi-stage').textContent = pct >= 100 ? 'Ready' : (st?.label ?? 'Loading');
    $('.mi-detail').textContent = pct >= 100 ? '' : detail;
  }
  function stage(id: LoadStage, f: number, d = '') {
    const idx = LOAD_STAGES.findIndex((s) => s.id === id);
    if (idx < 0) return;
    for (let i = 0; i < idx; i++) frac.set(LOAD_STAGES[i].id, 1); // earlier stages are done
    frac.set(id, Math.max(frac.get(id) ?? 0, Math.min(1, Math.max(0, f))));
    stageId = id;
    detail = d;
    paint();
  }
  function setProgress(p: number) {
    legacy = Math.max(legacy, Math.min(1, p));
    if (legacy >= 1) for (const s of LOAD_STAGES) frac.set(s.id, 1);
    paint();
  }
  paint();

  // ---- grid strip
  let gridSet = false;
  /**
   * Starting grid, sized to the field (2-16 karts, uneven sides welcome):
   *   FFA   - one row up to 8, otherwise two balanced rows (12 -> 6 + 6, 13 -> 7 + 6)
   *   teams - BLAZE left, ION right, VS between; each side one row up to 4, else two rows; both sides share
   *           one slot size so 1v3 / 3v5 / 8v8 line up, and slots hug the VS so short sides never look empty
   * Slot size steps down as the field grows (large / medium / small). Placeholders (before the karts exist)
   * only reserve the space; they are never shown.
   */
  function renderGrid(list: GridEntry[], real: boolean) {
    const box = $('.mi-grid');
    const versus = list.some((g) => g.team >= 0);
    let pos = 0;
    const car = (g: GridEntry) => {
      const i = pos++;
      const teamCol = g.team >= 0 ? (TEAMS[g.team]?.color ?? '') : '';
      return `<div class="mi-car${g.me ? ' me' : ''}" style="--i:${i};${teamCol ? `--team:${teamCol};` : ''}">
        <span class="mi-p">P${i + 1}</span>
        <span class="mi-helm">${g.name ? gridHelmetSvg(g.helmet, g.paint) : ''}</span>
        <span class="mi-no">#${String(g.number).padStart(2, '0')}</span>
        <span class="mi-nm">${esc(g.name || '-')}${g.me ? '<em>You</em>' : ''}</span>
      </div>`;
    };
    let size = 'l';
    if (versus) {
      const sides = [list.filter((g) => g.team !== 1), list.filter((g) => g.team === 1)];
      const big = Math.max(sides[0].length, sides[1].length, 1);
      const rows = big > 4 ? 2 : 1;
      const cols = Math.ceil(big / rows);
      size = big <= 2 ? 'l' : rows === 1 ? 'm' : 's';
      box.className = `mi-grid teams sz-${size}`;
      box.style.setProperty('--cols', String(cols));
      box.innerHTML =
        sides
          .map(
            (side, t) => `<div class="mi-side s${t}" style="--team:${TEAMS[t]?.color ?? '#888'}">
          <div class="mi-sidehead"><b>${TEAMS[t]?.name ?? ''}</b><em>${side.length}</em></div>
          <div class="mi-slots">${side.map(car).join('')}</div></div>`,
          )
          .join('<i class="mi-vs" aria-hidden="true">VS</i>');
    } else {
      const n = Math.max(1, list.length);
      const rows = n > 8 ? 2 : 1;
      const cols = Math.ceil(n / rows);
      size = n <= 4 ? 'l' : rows === 1 ? 'm' : 's';
      box.className = `mi-grid ffa sz-${size}`;
      box.style.setProperty('--cols', String(cols));
      box.innerHTML = `<div class="mi-slots">${list.map(car).join('')}</div>`;
    }
    $('.mi-count').textContent = versus ? `${list.filter((g) => g.team !== 1).length} v ${list.filter((g) => g.team === 1).length}` : `${list.length} karts`;
    el.classList.toggle('mi-gridready', real);
  }

  let autoT = 0;
  let finished: Promise<void> | null = null;
  const h: IntroHandle = {
    update(n: MatchIntroOpts) {
      const md = findMode(n.mode);
      $('.mi-mode b').textContent = modeName(n.mode);
      $('.mi-rules').textContent = md?.description ?? '';
      $('.mi-map span').textContent = mapName(n.map);
      if (n.sub !== undefined) $('.mi-sub').textContent = n.sub;
      let dur = 720;
      try {
        dur = loadSettings().duration;
      } catch {
        /* default */
      }
      const map = findMap(n.map);
      $('.mi-facts').innerHTML = `<span><small>Time</small><b>${fmtTime(dur)}</b></span>${map ? `<span><small>Crates</small><b>${map.pickups.length}</b></span>` : ''}`;
      const hero = $<HTMLImageElement>('.mi-hero');
      if (map && hasMapImage(map.id)) {
        const src = mapImage(map.id, 'hero');
        if (hero.getAttribute('src') !== src) {
          el.classList.remove('mi-imgready');
          hero.onload = () => el.classList.add('mi-imgready');
          hero.src = src;
          if (hero.complete && hero.naturalWidth) el.classList.add('mi-imgready');
        }
        el.classList.remove('mi-noimg');
      } else {
        hero.removeAttribute('src');
        el.classList.add('mi-noimg');
      }
      if (!gridSet) renderGrid(placeholderGrid(md?.id ?? n.mode), false);
      clearTimeout(autoT);
      if (n.auto) autoT = window.setTimeout(() => void h.done(), n.auto);
    },
    adopt() {
      clearTimeout(autoT);
    },
    setProgress,
    stage,
    setGrid(list) {
      gridSet = true;
      renderGrid(list, true);
    },
    cancel() {
      if (finished) return;
      finished = Promise.resolve();
      if (current === h) current = null;
      stop();
      el.classList.add('out', 'cut');
      setTimeout(() => el.remove(), 220);
    },
    done(): Promise<void> {
      if (finished) return finished;
      if (current === h) current = null;
      clearTimeout(autoT);
      setProgress(1);
      const wait = Math.max(0, MIN_SHOW - (performance.now() - t0));
      finished = new Promise<void>((res) =>
        setTimeout(
          () => {
            stop();
            el.classList.add('ready'); // "Ready": bar locks, a beat
            setTimeout(
              () => {
                el.classList.add('out'); // plate slides off, picture dissolves into the live flyover
                el.classList.remove('mintro'); // the flyover starts moving underneath the dissolve
                setTimeout(
                  () => {
                    el.remove();
                    res();
                  },
                  reduce ? 160 : 620,
                );
              },
              reduce ? 0 : 240,
            );
          },
          reduce ? 0 : wait,
        ),
      );
      return finished;
    },
  };
  function stop() {
    clearTimeout(autoT);
    clearInterval(tipTimer);
  }
  h.update(o);
  current = h;
  return h;
}

/** True while an intro is covering the screen. */
export function matchIntroActive() {
  return current !== null;
}
