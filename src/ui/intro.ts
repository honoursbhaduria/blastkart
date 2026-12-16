/**
 * Lobby -> match transition, staged as a starting-grid title card: asphalt shutters slam shut, the arena's own
 * render fades in as a darkened Ken Burns backdrop, the timing board shows arena, mode, grid slot and match
 * facts beside a top-down plan, and a bolted five-pod gantry fills with load progress (the lights are the
 * progress). When the match is ready: lights out, all green, shutters split, the countdown is underneath.
 *
 *   const intro = showMatchIntro({ mode: settings.mode, map: mapId });   // ids or display names
 *   intro.setProgress(0.4);                                                // optional, 0..1
 *   ...create the match, render the first frame...
 *   await intro.done();                                                    // plays the reveal, then removes itself
 *
 * Calling showMatchIntro() while one is already up returns that same intro (labels updated), so the
 * landing can raise it the moment PLAY is pressed and main.ts can adopt it in start().
 * If nobody adopts an intro raised with `auto`, it reveals itself after `auto` ms.
 * cancel() drops it without the lights sequence (e.g. the player left a team lobby).
 */
import './intro.css';
import { MODES, botsForTeamSize } from '../game/modes';
import { MAPS } from '../game/maps';
import { loadSettings } from '../settings';
import { logoMarkSvg } from '../brand/logo';
import { fmtTime } from './dom';
import { hasMapImage, mapImage, mapTopHtml } from './mapThumbs';
import { asphaltUrl } from './asphalt';

export interface MatchIntroOpts {
  /** mode id ('coins') or display name */
  mode: string;
  /** map id ('harbor'), 'random', or display name */
  map: string;
  /** small line in the header, e.g. "Solo vs 7 bots · 5 min" */
  sub?: string;
  /** ms after which an un-adopted intro reveals by itself (landing safety net). 0 = never. */
  auto?: number;
  /** player's starting slot; defaults to a random slot in a field sized from settings */
  grid?: { pos: number; of: number };
}

export interface MatchIntro {
  setProgress(p: number): void;
  /** Plays the reveal (after a short minimum on-screen time) and resolves when the intro is gone. */
  done(): Promise<void>;
  /** Removes the intro quickly with no lights sequence. */
  cancel(): void;
}

const MIN_SHOW = 1100;

const TIPS = [
  'Release a long drift to boost',
  'Hound locks onto the kart ahead',
  'Tripwire drops behind you',
  'Bulwark: six seconds of immunity',
  'Explosions set Slick ablaze',
  'Hold fire to charge the Lance',
  'Towline reels rivals in',
  'Shockwave hits everything close',
];

let current: (MatchIntro & { update(o: MatchIntroOpts): void; adopt(): void }) | null = null;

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

function defaultGrid(modeId: string): { pos: number; of: number } {
  let of = 8;
  try {
    const s = loadSettings();
    const versus = !!findMode(modeId)?.versus;
    of = versus ? botsForTeamSize(s.teamSize) + 1 : Math.max(1, Math.round(s.bots)) + 1;
  } catch {
    /* defaults */
  }
  return { pos: 1 + Math.floor(Math.random() * of), of };
}

const pad2 = (n: number) => String(Math.max(0, Math.round(n))).padStart(2, '0');

export function showMatchIntro(o: MatchIntroOpts): MatchIntro {
  if (current) {
    current.adopt();
    current.update(o);
    return current;
  }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t0 = performance.now();
  const el = document.createElement('div');
  el.className = `mintro ${reduce ? 'mi-reduce' : ''}`;
  el.innerHTML = `
    <i class="mi-shut t"></i><i class="mi-shut b"></i>
    <div class="mi-bg"><img class="mi-hero" alt="" decoding="async" draggable="false"/><i class="mi-dim"></i><i class="mi-shade"></i></div>
    <i class="mi-flash"></i>
    <div class="mi-body">
      <header class="mi-top">
        <span class="mi-mark">${logoMarkSvg({ size: 40 })}</span>
        <span class="mi-sub"></span>
        <span class="mi-tick"><b>00</b><i></i></span>
      </header>
      <div class="mi-main">
        <section class="mi-board">
          <div class="mi-map"><i></i><span></span></div>
          <h1 class="mi-mode"><span></span></h1>
          <div class="mi-cells">
            <div class="mi-cell mi-grid"><small>GRID</small><span><b class="g-pos">P1</b><em class="g-of">/ 8</em></span></div>
            <div class="mi-cell"><small>KARTS</small><b class="c-karts">08</b></div>
            <div class="mi-cell"><small>TIME</small><b class="c-time">3:00</b></div>
            <div class="mi-cell"><small>CRATES</small><b class="c-crates">00</b></div>
          </div>
        </section>
        <figure class="mi-plan"><div class="mi-plan-svg"></div></figure>
      </div>
      <footer class="mi-foot">
        <div class="mi-gantry">${'<span class="mi-pod"><i></i><i></i></span>'.repeat(5)}${'<b class="mi-screw"></b>'.repeat(4)}</div>
        <div class="mi-tip"><span class="mi-tag">Tip</span><span class="mi-tipt"></span></div>
      </footer>
    </div>`;
  document.body.appendChild(el);
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
  el.style.setProperty('--asphalt', asphaltUrl());
  const pods = [...el.querySelectorAll<HTMLElement>('.mi-pod')];
  $('.mi-tipt').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];

  // header clock: tenths ticking up like a timing screen
  const tickEl = $('.mi-tick b');
  let clockRaf = 0;
  const clock = () => {
    tickEl.textContent = ((performance.now() - t0) / 1000).toFixed(1).padStart(4, '0');
    clockRaf = requestAnimationFrame(clock);
  };
  if (!reduce) clock();

  let progress = 0;
  let shown = 0;
  let raf = 0;
  // creep forward on its own so the lights never look stuck while the match builds synchronously
  const creep = window.setInterval(() => set(Math.min(0.9, progress + (0.9 - progress) * 0.08)), 120);
  function draw() {
    cancelAnimationFrame(raf);
    const step = () => {
      shown += (progress - shown) * 0.22;
      if (Math.abs(progress - shown) < 0.004) shown = progress;
      // 5 pods; the last only lights at 100 %
      pods.forEach((l, i) => l.classList.toggle('on', shown >= (i + 1) / 5.5 || shown >= 1));
      if (shown !== progress) raf = requestAnimationFrame(step);
    };
    step();
  }
  function set(p: number) {
    progress = Math.max(progress, Math.min(1, p));
    draw();
  }
  set(0.06);

  let autoT = 0;
  let finished: Promise<void> | null = null;
  let grid: { pos: number; of: number } | null = null;
  const h = {
    update(n: MatchIntroOpts) {
      const md = findMode(n.mode);
      $('.mi-mode span').textContent = modeName(n.mode);
      $('.mi-map span').textContent = mapName(n.map);
      const sub = $('.mi-sub');
      if (n.sub !== undefined) sub.textContent = n.sub;
      if (n.grid) grid = n.grid;
      else if (!grid) grid = defaultGrid(md?.id ?? n.mode);
      $('.g-pos').textContent = `P${grid.pos}`;
      $('.g-of').textContent = `/ ${grid.of}`;
      $('.c-karts').textContent = pad2(grid.of);
      let dur = 180;
      try {
        dur = loadSettings().duration;
      } catch {
        /* default */
      }
      $('.c-time').textContent = fmtTime(dur);
      const map = findMap(n.map);
      $('.c-crates').textContent = map ? pad2(map.pickups.length) : '--';
      $('.mi-plan-svg').innerHTML = (map && mapTopHtml(map.id)) || mapPlanSvg('random');
      const hero = $<HTMLImageElement>('.mi-hero');
      if (map && hasMapImage(map.id)) {
        const src = mapImage(map.id, 'hero');
        if (hero.getAttribute('src') !== src) hero.src = src;
        el.classList.remove('mi-noimg');
      } else {
        hero.removeAttribute('src');
        el.classList.add('mi-noimg');
      }
      clearTimeout(autoT);
      if (n.auto) autoT = window.setTimeout(() => void h.done(), n.auto);
    },
    adopt() {
      clearTimeout(autoT);
    },
    setProgress: set,
    cancel() {
      if (finished) return;
      finished = Promise.resolve();
      if (current === h) current = null;
      stop();
      el.classList.add('out', 'cut');
      setTimeout(() => el.remove(), 200);
    },
    done(): Promise<void> {
      if (finished) return finished;
      if (current === h) current = null;
      clearTimeout(autoT);
      clearInterval(creep);
      set(1);
      const wait = Math.max(0, MIN_SHOW - (performance.now() - t0));
      finished = new Promise<void>((res) =>
        setTimeout(() => {
          stop();
          el.classList.add('dark'); // lights out: one dark beat
          setTimeout(() => {
            el.classList.remove('dark');
            el.classList.add('go'); // all green, flash frame, gantry shudder
          }, reduce ? 0 : 110);
          setTimeout(() => {
            el.classList.add('out'); // shutters split
            setTimeout(() => {
              el.remove();
              res();
            }, reduce ? 120 : 560);
          }, reduce ? 120 : 430);
        }, reduce ? 0 : wait + 260),
      );
      return finished;
    },
  };
  function stop() {
    clearTimeout(autoT);
    clearInterval(creep);
    cancelAnimationFrame(clockRaf);
  }
  h.update(o);
  current = h;
  return h;
}

/** True while an intro is covering the screen. */
export function matchIntroActive() {
  return current !== null;
}
