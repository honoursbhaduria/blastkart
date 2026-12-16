/**
 * Weapon-feel HUD helpers: item roulette, lock reticle, incoming-threat indicators,
 * floating damage numbers, centre hit markers and a charge meter.
 *
 * Each helper owns a full-size, click-through layer inside the root element it is given,
 * shares one injected stylesheet (#bk-weaponhud-css) and cleans up with destroy().
 * Visual language: solid ink plates (no gradients, no blur), 1.5-2px strokes, oblique (-12deg) shapes, item accent colours.
 */
import * as THREE from 'three';
import { ITEMS, ICONS, ITEM_LIST, type ItemId } from './items';

// ---------------------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------------------

const STYLE_ID = 'bk-weaponhud-css';

const CSS = `
.bk-wh-layer { position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 6; }
.bk-wh-layer * { box-sizing: border-box; pointer-events: none; }

/* ---- roulette ---- */
.bk-wh-roulette { position: absolute; left: 50%; bottom: 120px; width: 0; height: 0; opacity: 0; transition: opacity .2s linear; }
.bk-wh-roulette.on { opacity: 1; }
.bk-wh-rl-frame { position: absolute; left: -48px; top: -96px; width: 96px; height: 84px; transform: skewX(-12deg);
  background: rgba(14,17,23,.92); border: 2px solid #2c3440; border-top-color: #3d4757; border-radius: 12px;
  box-shadow: 0 2px 0 rgba(0,0,0,.35); overflow: hidden; }
.bk-wh-rl-frame::before, .bk-wh-rl-frame::after { content: ''; position: absolute; left: 0; right: 0; height: 22px; z-index: 2; }
/* solid shutters top and bottom of the reel window (were gradient fades) */
.bk-wh-rl-frame::before { top: 0; height: 14px; background: rgba(10,12,16,.92); border-bottom: 1.5px solid #2c3440; }
.bk-wh-rl-frame::after { bottom: 0; height: 14px; background: rgba(10,12,16,.92); border-top: 1.5px solid #2c3440; }
.bk-wh-rl-reel { position: absolute; inset: 0; transform: skewX(12deg); }
.bk-wh-rl-cell { position: absolute; left: 50%; top: 50%; width: 46px; height: 46px; margin: -23px 0 0 -23px; will-change: transform; }
.bk-wh-rl-cell svg { width: 100%; height: 100%; display: block; }
.bk-wh-rl-tick { position: absolute; top: -58px; width: 9px; height: 10px; background: currentColor; }
.bk-wh-rl-tick.l { left: -64px; clip-path: polygon(0 0, 100% 50%, 0 100%); }
.bk-wh-rl-tick.r { left: 55px; clip-path: polygon(100% 0, 0 50%, 100% 100%); }
.bk-wh-rl-bar { position: absolute; left: -44px; top: -12px; width: 88px; height: 3px; transform: skewX(-12deg);
  background: currentColor; opacity: .9; transform-origin: 0 50%; border-radius: 1px; }
.bk-wh-rl-name { position: absolute; left: -90px; top: 0; width: 180px; text-align: center;
  font: italic 900 15px/1 var(--font-display, sans-serif); letter-spacing: .14em; color: #fff;
  text-shadow: 0 2px 6px rgba(0,0,0,.8); opacity: 0; transform: translateY(4px) skewX(-12deg);
  transition: opacity .12s linear, transform .18s cubic-bezier(.2,1.6,.4,1); }
.bk-wh-rl-name.on { opacity: 1; transform: translateY(0) skewX(-12deg); }
/* pickup reveal: the roulette sits bigger, with the weapon's one-line hint under its name */
.bk-wh-roulette { bottom: 158px; }
.bk-wh-roulette .bk-wh-rl-in { position: absolute; left: 0; top: 0; transform: scale(1.3); transform-origin: 0 0; }
.bk-wh-rl-name { font-size: 19px; top: 2px; }
.bk-wh-rl-hint { position: absolute; left: -150px; top: 26px; width: 300px; text-align: center;
  font: 700 11px/1.2 var(--font-label, sans-serif); letter-spacing: .1em; text-transform: uppercase; color: #e6e2d8;
  text-shadow: 0 1px 4px rgba(0,0,0,.9); opacity: 0; transition: opacity .15s linear .05s; }
.bk-wh-rl-hint.on { opacity: .92; }

/* ---- lock reticle ---- */
.bk-wh-reticle { position: absolute; left: 0; top: 0; width: 0; height: 0; display: none; will-change: transform; }
.bk-wh-ret-c { position: absolute; width: 14px; height: 14px; }
.bk-wh-ret-c svg { display: block; width: 14px; height: 14px; overflow: visible; }
.bk-wh-ret-c.tr svg { transform: rotate(90deg); }
.bk-wh-ret-c.br svg { transform: rotate(180deg); }
.bk-wh-ret-c.bl svg { transform: rotate(270deg); }
.bk-wh-ret-skew { position: absolute; left: 0; top: 0; transform: skewX(-12deg); }
.bk-wh-ret-d { position: absolute; left: -5px; top: -5px; width: 10px; height: 10px; border: 1.5px solid currentColor; border-radius: 3px; }
.bk-wh-ret-dot { position: absolute; left: -1.5px; top: -1.5px; width: 3px; height: 3px; background: currentColor; border-radius: 50%; }
.bk-wh-ret-tag { position: absolute; left: 0; top: 0; padding: 2px 7px 2px 7px; border-radius: 6px; white-space: nowrap;
  font: 700 10px/1 var(--font-label, sans-serif); letter-spacing: .16em; background: currentColor;
  transform: skewX(-12deg); }
.bk-wh-ret-tag span { color: #0a0c10; display: inline-block; }
.bk-wh-reticle.locked .bk-wh-ret-c, .bk-wh-reticle.locked .bk-wh-ret-d { filter: drop-shadow(0 0 1.5px rgba(0,0,0,.9)); }
.bk-wh-ret-rot { position: absolute; left: 0; top: 0; }
.bk-wh-ret-ring { position: absolute; left: 0; top: 0; width: 60px; height: 60px; opacity: 0; transform-origin: 50% 50%; }
.bk-wh-ret-ring svg { display: block; width: 100%; height: 100%; overflow: visible; }
.bk-wh-reticle.flash .bk-wh-ret-c { filter: brightness(1.7); }

/* ---- threat ---- */
.bk-wh-threat { position: absolute; left: 0; top: 0; width: 0; height: 0; display: none; will-change: transform, opacity; }
.bk-wh-th-edge { position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; }
.bk-wh-th-chev { position: absolute; left: 50%; top: 50%; width: 22px; height: 26px; margin: -13px 0 0 -11px; filter: drop-shadow(0 0 1.5px rgba(0,0,0,.9)); }
.bk-wh-th-chev svg { display: block; width: 100%; height: 100%; overflow: visible; }
.bk-wh-th-chev.b { margin-left: -25px; opacity: .45; }
.bk-wh-th-arc { position: absolute; left: -6px; top: -6px; width: 56px; height: 56px; border-radius: 50%;
  border: 1.5px solid transparent; border-right-color: currentColor; opacity: .7; }
.bk-wh-th-mark { position: absolute; left: -15px; top: -15px; width: 30px; height: 30px; transform: rotate(45deg); border-radius: 7px;
  border: 1.5px solid currentColor; animation: bk-wh-pulse .42s ease-out infinite; }
.bk-wh-th-mark::after { content: ''; position: absolute; left: 9px; top: 9px; width: 9px; height: 9px; background: currentColor; border-radius: 3px; }
.bk-wh-th-label { position: absolute; left: 0; top: 0; padding: 3px 9px 3px 8px; border-radius: 8px; white-space: nowrap;
  font: 700 10px/1 var(--font-label, sans-serif); letter-spacing: .18em; color: #fff;
  background: rgba(14,17,23,.9); border: 1.5px solid currentColor; }
.bk-wh-th-label b { font-weight: normal; color: currentColor; margin-right: 6px; }
.bk-wh-th-label span { color: #fff; }
@media (prefers-reduced-motion: reduce) { .bk-wh-th-mark { animation: none; } .bk-wh-rl-name { transition: none; } }
@keyframes bk-wh-pulse { 0% { transform: rotate(45deg) scale(1.35); opacity: .3; } 60% { opacity: 1; } 100% { transform: rotate(45deg) scale(1); opacity: 1; } }

/* ---- damage numbers ---- */
.bk-wh-dmg { position: absolute; left: 0; top: 0; display: none; white-space: nowrap; will-change: transform, opacity;
  font: italic 900 20px/1 var(--font-display, sans-serif); color: #fff; letter-spacing: .02em;
  -webkit-text-stroke: 1px rgba(0,0,0,.55); text-shadow: 0 2px 0 rgba(0,0,0,.55), 0 0 10px rgba(0,0,0,.35); }
.bk-wh-dmg.big { font-size: 28px; color: #ffc83d; }
.bk-wh-dmg.crit { font-size: 30px; color: #ffe27a; text-shadow: 0 2px 0 rgba(0,0,0,.6); }
.bk-wh-dmg.kill { font-size: 30px; color: #fff; padding: 4px 11px 4px 10px; border-radius: 9px; background: #ff2d55; -webkit-text-stroke: 0;
  text-shadow: 0 1px 0 rgba(0,0,0,.35); border: 2px solid #ff8a9c; box-shadow: 0 2px 0 rgba(0,0,0,.4); }
.bk-wh-dmg.kill i { font-style: normal; font-size: .62em; letter-spacing: .14em; margin-left: 7px; vertical-align: 2px; opacity: .92; }

/* ---- hit marker ---- */
.bk-wh-hit { position: absolute; left: 50%; top: 50%; width: 0; height: 0; opacity: 0; will-change: transform, opacity; }
.bk-wh-hit-t { position: absolute; left: 0; top: 0; width: 12px; height: 2.5px; margin-top: -1.25px; background: currentColor;
  transform-origin: 0 50%; border-radius: 1px; }
.bk-wh-hit-ring { position: absolute; left: -17px; top: -17px; width: 34px; height: 34px; border: 1.5px solid currentColor;
  transform: rotate(45deg); border-radius: 9px; opacity: 0; }
.bk-wh-hit.kill .bk-wh-hit-ring { opacity: .85; }
.bk-wh-hit.shield .bk-wh-hit-ring { opacity: .7; border-radius: 50%; }
.bk-wh-hit .bk-wh-hit-t { filter: drop-shadow(0 0 1.5px rgba(0,0,0,.9)); }

/* ---- charge meter ---- */
.bk-wh-charge { position: absolute; left: 50%; top: calc(50% + 44px); width: 0; height: 0; opacity: 0; transition: opacity .12s linear; }
.bk-wh-charge.on { opacity: 1; }
.bk-wh-ch-box { position: absolute; left: -62px; top: 0; width: 124px; height: 9px; transform: skewX(-12deg);
  background: rgba(14,17,23,.9); border: 1.5px solid #3d4757; border-radius: 2px; overflow: hidden; }
.bk-wh-ch-fill { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; background: currentColor; }
.bk-wh-ch-tick { position: absolute; top: 0; bottom: 0; width: 1.5px; background: rgba(10,12,16,.8); }
.bk-wh-ch-lbl { position: absolute; left: -62px; top: 14px; width: 124px; display: flex; justify-content: space-between;
  font: 700 9px/1 var(--font-label, sans-serif); letter-spacing: .2em; color: rgba(255,255,255,.7); transform: skewX(-12deg); }
.bk-wh-ch-lbl b { font-weight: normal; color: currentColor; }
.bk-wh-charge.full .bk-wh-ch-box { border-color: currentColor; }
`;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

function el(cls: string, parent?: HTMLElement, tag = 'div'): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (parent) parent.appendChild(e);
  return e;
}

function makeLayer(root: HTMLElement): HTMLElement {
  ensureStyle();
  const layer = el('bk-wh-layer');
  root.appendChild(layer);
  return layer;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function rootSize(root: HTMLElement): { w: number; h: number } {
  return { w: root.clientWidth || window.innerWidth, h: root.clientHeight || window.innerHeight };
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

/** Projects a world position to root-space pixels. visible = in front of the camera and inside the frustum. */
export function projectToScreen(
  camera: THREE.Camera,
  pos: THREE.Vector3,
  w: number,
  h: number,
): { x: number; y: number; visible: boolean } {
  _v.copy(pos).project(camera);
  const x = (_v.x * 0.5 + 0.5) * w;
  const y = (-_v.y * 0.5 + 0.5) * h;
  const visible = _v.z > -1 && _v.z < 1 && _v.x >= -1 && _v.x <= 1 && _v.y >= -1 && _v.y <= 1;
  return { x, y, visible };
}

/** True when the point lies behind the camera plane. */
function isBehind(camera: THREE.Camera, pos: THREE.Vector3): boolean {
  _v2.copy(pos).applyMatrix4(camera.matrixWorldInverse);
  return _v2.z > 0;
}

// ---------------------------------------------------------------------------------------
// 1. Item roulette
// ---------------------------------------------------------------------------------------

const CELL = 58; // px between reel cells

export class ItemRoulette {
  private layer: HTMLElement;
  private box: HTMLElement;
  private reel: HTMLElement;
  private cells: HTMLElement[] = [];
  private cellIds: (ItemId | null)[] = [];
  private bar: HTMLElement;
  private name: HTMLElement;
  private seq: ItemId[] = [];
  private t = 0;
  private dur = 1;
  private state: 'idle' | 'rolling' | 'landed' = 'idle';
  private hold = 0;
  private punch = 0;
  private final: ItemId = 'rocket';

  constructor(root: HTMLElement) {
    this.layer = makeLayer(root);
    this.box = el('bk-wh-roulette', this.layer);
    const inner = el('bk-wh-rl-in', this.box);
    const frame = el('bk-wh-rl-frame', inner);
    this.frame = frame;
    this.reel = el('bk-wh-rl-reel', frame);
    for (let i = 0; i < 4; i++) {
      this.cells.push(el('bk-wh-rl-cell', this.reel));
      this.cellIds.push(null);
    }
    el('bk-wh-rl-tick l', inner);
    el('bk-wh-rl-tick r', inner);
    this.bar = el('bk-wh-rl-bar', inner);
    this.name = el('bk-wh-rl-name', this.box);
    this.hint = el('bk-wh-rl-hint', this.box);
  }

  private hint: HTMLElement;
  private frame: HTMLElement;
  /** reduced motion: no reel spin, the weapon just pops in */
  private still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  get rolling(): boolean {
    return this.state === 'rolling';
  }

  start(final: ItemId, duration: number): void {
    this.final = final;
    this.dur = Math.max(0.05, duration);
    this.t = 0;
    this.hold = 0;
    this.punch = 0;
    // Spin count scales with duration: ~14 cells per second at full speed, at least two full laps.
    const count = Math.max(ITEM_LIST.length * 2, Math.round(this.dur * 14));
    const ids = ITEM_LIST.map((d) => d.id);
    const seq: ItemId[] = [];
    let prev: ItemId | null = null;
    for (let i = 0; i < count; i++) {
      let id = ids[Math.floor(Math.random() * ids.length)];
      if (id === prev || (i >= count - 2 && id === final)) id = ids[(ids.indexOf(id) + 1) % ids.length];
      if (i >= count - 2 && id === final) id = ids[(ids.indexOf(id) + 1) % ids.length];
      seq.push(id);
      prev = id;
    }
    seq.push(final);
    // one trailing filler so the cell below the landed one is never empty
    seq.push(ids[(ids.indexOf(final) + 3) % ids.length]);
    this.seq = seq;
    this.state = 'rolling';
    this.box.classList.add('on');
    this.name.classList.remove('on');
    this.name.textContent = '';
    this.hint.classList.remove('on');
    if (this.still) {
      this.t = this.dur;
      this.land();
    }
    this.render();
  }

  skip(): void {
    if (this.state !== 'rolling') return;
    this.t = this.dur;
    this.land();
    this.render();
  }

  update(dt: number): void {
    if (this.state === 'idle') return;
    if (this.state === 'rolling') {
      this.t += dt;
      if (this.t >= this.dur) {
        this.t = this.dur;
        this.land();
      }
    } else {
      this.hold += dt;
      this.punch = Math.max(0, this.punch - dt);
      if (this.hold > 1.4) this.box.classList.remove('on');
      if (this.hold > 1.65) {
        this.state = 'idle';
        this.name.classList.remove('on');
        this.hint.classList.remove('on');
        return;
      }
    }
    this.render();
  }

  destroy(): void {
    this.layer.remove();
  }

  private land(): void {
    this.state = 'landed';
    this.hold = 0;
    this.punch = 0.22;
    const def = ITEMS[this.final];
    this.name.textContent = def.name;
    this.name.style.color = def.color;
    this.name.classList.add('on');
    this.hint.textContent = def.hint;
    this.hint.classList.add('on');
  }

  private render(): void {
    const last = this.seq.length - 2; // index of `final`
    const p = this.state === 'rolling' ? easeOutCubic(this.t / this.dur) : 1;
    const f = p * last;
    const base = Math.floor(f);
    const frac = f - base;
    const speed = this.state === 'rolling' ? 1 - p : 0;
    for (let k = 0; k < this.cells.length; k++) {
      const idx = base - 1 + k;
      const cell = this.cells[k];
      const id = idx >= 0 && idx < this.seq.length ? this.seq[idx] : null;
      if (id !== this.cellIds[k]) {
        this.cellIds[k] = id;
        cell.innerHTML = id ? ICONS[id] : '';
        if (id) cell.style.color = ITEMS[id].color;
      }
      // reel scrolls downward: higher index sits above
      const y = (frac - (k - 1)) * CELL;
      const dist = Math.abs(y) / CELL;
      const sc = 1 - Math.min(0.35, dist * 0.3);
      cell.style.transform = `translateY(${y.toFixed(1)}px) scale(${sc.toFixed(3)})`;
      cell.style.opacity = (1 - Math.min(1, dist * 0.55)).toFixed(2);
      cell.style.filter = speed > 0.35 ? `blur(${(speed * 0.9).toFixed(2)}px)` : '';
    }
    const accent = this.state === 'landed' ? ITEMS[this.final].color : this.cellIds[1] ? ITEMS[this.cellIds[1] as ItemId].color : '#fff';
    this.box.style.color = accent;
    const frame = this.frame;
    frame.style.borderColor = this.state === 'landed' ? accent : 'rgba(255,255,255,.22)';
    frame.style.boxShadow =
      this.state === 'landed'
        ? `0 8px 22px rgba(0,0,0,.45), 0 0 18px ${accent}55, inset 0 0 14px ${accent}33`
        : '0 8px 22px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.08)';
    // progress bar under the frame, drains as the reel settles
    this.bar.style.transform = `skewX(-12deg) scaleX(${(this.state === 'rolling' ? 1 - p : 0).toFixed(3)})`;
    // slot punch: quick overshoot on landing
    const pk = this.punch / 0.22;
    const s = 1 + Math.sin(pk * Math.PI) * 0.14 * pk;
    this.box.style.transform = `scale(${s.toFixed(3)})`;
  }
}

// ---------------------------------------------------------------------------------------
// 2. Lock reticle
// ---------------------------------------------------------------------------------------

/** Back-out easing: overshoots ~8 % past 1 then settles (bracket snap). */
function easeOutBack(t: number): number {
  const c = 1.9;
  const u = clamp01(t) - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
}

const RET_ACQUIRE = 0.18; // s: brackets fly in and snap
const RET_LOSE = 0.2; // s: brackets expand + fade
const RET_FLASH = 0.12; // s: hit-confirm flash
const RET_GLIDE = 16; // 1/s: screen-space glide toward a new target

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Lock-on brackets around the targeted kart.
 * acquire: four corners fly in from wide and snap on with a slight overshoot + rotation settle.
 * locked: corners breathe, a thin dashed ring turns, LOCK tag. switch (different target object):
 * the whole reticle glides across screen space. lose: corners expand and fade where they were.
 * confirm(): short white flash + squeeze when a shot lands on the locked kart.
 * prefers-reduced-motion: no fly-in / overshoot / breathe / spin / glide, only fades.
 */
export class LockReticle {
  private layer: HTMLElement;
  private root: HTMLElement;
  private wrap: HTMLElement;
  private rot: HTMLElement;
  private corners: HTMLElement[] = [];
  private diamond: HTMLElement;
  private ring: HTMLElement;
  private tag: HTMLElement;
  private ref: THREE.Vector3 | null = null; // identity of the current target (kart.pos object)
  private acq = 1; // 0..1 acquire progress
  private lose = 1; // 0..1 lose progress (1 = gone)
  private flash = 0;
  private time = 0;
  private spin = 0;
  private sx = 0; // displayed screen position
  private sy = 0;
  private gx = 0; // glide offset (decays to 0)
  private gy = 0;
  private size = 30;
  private shown = false;
  private wasLocked = false;
  private color = '#ffffff';
  private tmp = new THREE.Vector3();
  private reduce = reducedMotion();

  constructor(root: HTMLElement) {
    this.root = root;
    this.layer = makeLayer(root);
    this.wrap = el('bk-wh-reticle', this.layer);
    this.ring = el('bk-wh-ret-ring', this.wrap);
    this.ring.innerHTML =
      '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="none" stroke="currentColor" stroke-width="1.4"' +
      ' stroke-dasharray="20 10.2" vector-effect="non-scaling-stroke"/></svg>';
    const sk = el('bk-wh-ret-skew', this.wrap);
    this.rot = el('bk-wh-ret-rot', sk);
    for (const c of ['tl', 'tr', 'bl', 'br']) {
      const ce = el(`bk-wh-ret-c ${c}`, this.rot);
      ce.innerHTML =
        '<svg viewBox="0 0 14 14"><path d="M1.2 12.8V5.2a4 4 0 0 1 4-4h7.6" fill="none" stroke="currentColor"' +
        ' stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      this.corners.push(ce);
    }
    this.diamond = el('bk-wh-ret-d', this.wrap);
    el('bk-wh-ret-dot', this.wrap);
    this.tag = el('bk-wh-ret-tag', sk);
    this.tag.innerHTML = '<span>LOCK</span>';
  }

  /** Hit-confirm: flash if `pos` is the kart currently under the reticle (pass victim.pos). */
  confirm(pos?: THREE.Vector3): void {
    if (!this.ref || (pos && pos !== this.ref)) return;
    this.flash = 1;
  }

  update(camera: THREE.Camera, target: THREE.Vector3 | null, color: string, locked: boolean, dt: number): void {
    this.time += dt;
    const { w, h } = rootSize(this.root);
    let onScreen = false;
    let px = this.sx;
    let py = this.sy;
    let tight = this.size;
    if (target) {
      this.tmp.copy(target);
      this.tmp.y += 0.7;
      const p = projectToScreen(camera, this.tmp, w, h);
      onScreen = p.visible && !isBehind(camera, this.tmp);
      if (onScreen) {
        px = p.x;
        py = p.y;
        // far targets get a tighter box
        tight = THREE.MathUtils.clamp(300 / Math.max(4, camera.position.distanceTo(this.tmp)), 22, 40);
      }
    }

    if (target && onScreen) {
      if (target !== this.ref) {
        // a visible reticle glides to the new kart; otherwise it flies in fresh
        const gliding = this.shown && this.lose < 1 && this.ref !== null && !this.reduce;
        if (gliding) {
          this.gx = this.sx - px;
          this.gy = this.sy - py;
          this.acq = Math.max(this.acq, 0.6);
        } else {
          this.gx = this.gy = 0;
          this.acq = this.reduce ? 1 : 0;
          this.size = tight;
          this.wasLocked = false;
        }
        this.ref = target;
      }
      if (this.lose > 0 && this.lose < 1 && this.shown) this.acq = Math.min(this.acq, 1 - this.lose); // re-grab mid-fade
      this.lose = 0;
      this.color = color;
      if (locked && !this.wasLocked && !this.reduce) this.acq = Math.min(this.acq, 0.55);
      this.wasLocked = locked;
    } else {
      // lost (or off-screen): expand + fade from the last spot
      if (this.ref || (this.shown && this.lose < 1)) {
        this.ref = null;
        this.lose = Math.min(1, this.lose + dt / RET_LOSE);
      }
      if (!this.shown || this.lose >= 1) {
        this.lose = 1;
        this.shown = false;
        this.wrap.style.display = 'none';
        return;
      }
    }

    this.acq = Math.min(1, this.acq + dt / RET_ACQUIRE);
    this.flash = Math.max(0, this.flash - dt / RET_FLASH);
    const k = Math.exp(-dt * RET_GLIDE);
    this.gx *= k;
    this.gy *= k;
    this.size += (tight - this.size) * (1 - Math.exp(-dt * 10));
    if (this.lose === 0) {
      this.sx = px + this.gx;
      this.sy = py + this.gy;
    }

    const held = this.lose === 0 && this.wasLocked;
    const e = this.reduce ? 1 : easeOutBack(this.acq);
    const breathe = held && !this.reduce ? Math.sin(this.time * 5.5) * 1.6 : 0;
    const loseE = easeOutCubic(this.lose);
    const r = this.size + (held ? 0 : 8) + (1 - e) * 54 + breathe + loseE * 26 - this.flash * 4;
    const c = 14;
    const pos: [number, number][] = [
      [-r, -r],
      [r - c, -r],
      [-r, r - c],
      [r - c, r - c],
    ];
    for (let i = 0; i < 4; i++) {
      this.corners[i].style.transform = `translate(${pos[i][0].toFixed(1)}px, ${pos[i][1].toFixed(1)}px)`;
    }
    // rotation settle: starts 40 deg twisted, overshoots slightly, lands square
    const twist = this.reduce ? 0 : (1 - e) * 40;
    this.rot.style.transform = `rotate(${twist.toFixed(1)}deg)`;
    if (!this.reduce) this.spin += dt * (held ? 70 : 30);
    const rr = (r + 9) * 2;
    this.ring.style.transform = `translate(${(-rr / 2).toFixed(1)}px, ${(-rr / 2).toFixed(1)}px) rotate(${this.spin.toFixed(1)}deg)`;
    this.ring.style.width = this.ring.style.height = `${rr.toFixed(1)}px`;
    this.ring.style.opacity = (held ? 0.45 * clamp01(this.acq * 2 - 1) : 0).toFixed(2);
    this.diamond.style.transform = `rotate(${(45 + this.spin * 1.5).toFixed(1)}deg) scale(${held ? 1 : 0.75})`;
    this.tag.style.display = held ? 'block' : 'none';
    this.tag.style.opacity = clamp01(this.acq * 2 - 1).toFixed(2);
    this.tag.style.transform = `translate(${(r + 6).toFixed(1)}px, ${(-r - 2).toFixed(1)}px) skewX(-12deg)`;
    this.wrap.classList.toggle('locked', held);
    this.wrap.classList.toggle('flash', this.flash > 0.5);
    this.wrap.style.color = this.color;
    const base = held ? 1 : 0.6 + 0.4 * (1 - e);
    this.wrap.style.opacity = (base * clamp01(this.acq * 3) * (1 - loseE)).toFixed(2);
    this.wrap.style.display = 'block';
    this.wrap.style.transform = `translate(${this.sx.toFixed(1)}px, ${this.sy.toFixed(1)}px)`;
    this.shown = true;
  }

  destroy(): void {
    this.layer.remove();
  }
}

// ---------------------------------------------------------------------------------------
// 3. Threat indicator
// ---------------------------------------------------------------------------------------

type ThreatKind = 'rocket' | 'mortar' | 'lance' | 'drone';

const THREAT_LABEL: Record<ThreatKind, string> = {
  rocket: 'HOUND',
  mortar: 'DROPSHOT',
  lance: 'LANCE',
  drone: 'GADFLY',
};

const THREAT_LIFE = 0.6;
const EDGE_INSET = 54;

interface ThreatEl {
  wrap: HTMLElement;
  edge: HTMLElement;
  mark: HTMLElement;
  label: HTMLElement;
  life: number;
}

export class ThreatIndicator {
  private layer: HTMLElement;
  private root: HTMLElement;
  private items = new Map<ThreatKind, ThreatEl>();

  constructor(root: HTMLElement) {
    this.root = root;
    this.layer = makeLayer(root);
  }

  warn(camera: THREE.Camera, threatPos: THREE.Vector3, kind: ThreatKind, color: string): void {
    const t = this.get(kind);
    t.life = THREAT_LIFE;
    const { w, h } = rootSize(this.root);
    const behind = isBehind(camera, threatPos);
    const p = projectToScreen(camera, threatPos, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const onScreen =
      !behind && p.x > EDGE_INSET && p.x < w - EDGE_INSET && p.y > EDGE_INSET && p.y < h - EDGE_INSET;
    t.wrap.style.color = color;
    t.wrap.style.display = 'block';
    let x: number;
    let y: number;
    let lx: number;
    let ly: number;
    if (onScreen) {
      x = p.x;
      y = p.y;
      t.edge.style.display = 'none';
      t.mark.style.display = 'block';
      lx = 26 + this.labelHalf(kind);
      ly = 0;
    } else {
      let dx = p.x - cx;
      let dy = p.y - cy;
      if (behind) {
        // projection mirrors through the camera: flip, and bias to the bottom edge (it is behind you)
        dx = -dx;
        dy = Math.abs(dy) + h * 0.25;
      }
      if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
      const hw = cx - EDGE_INSET;
      const hh = cy - EDGE_INSET;
      const s = Math.min(hw / Math.max(1e-3, Math.abs(dx)), hh / Math.max(1e-3, Math.abs(dy)));
      x = cx + dx * s;
      y = cy + dy * s;
      const ang = Math.atan2(dy, dx);
      t.edge.style.display = 'block';
      t.mark.style.display = 'none';
      t.edge.style.transform = `rotate(${((ang * 180) / Math.PI).toFixed(1)}deg)`;
      // label centres on a point on the inward side of the chevron, clear of the arc
      const ux = Math.cos(ang);
      const uy = Math.sin(ang);
      lx = -ux * 84;
      ly = -uy * 44;
    }
    t.wrap.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    t.label.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px) translate(-50%, -50%) skewX(-12deg)`;
  }

  update(dt: number): void {
    for (const t of this.items.values()) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.wrap.style.display = 'none';
        continue;
      }
      const a = Math.min(1, t.life / 0.22);
      const blink = 0.78 + 0.22 * Math.sin(performance.now() * 0.03);
      t.wrap.style.opacity = (a * blink).toFixed(2);
    }
  }

  destroy(): void {
    this.layer.remove();
    this.items.clear();
  }

  private labelHalf(kind: ThreatKind): number {
    // approximate half-width of the label chip (10px type, wide tracking)
    return (THREAT_LABEL[kind].length * 8.6 + 30) / 2;
  }

  private get(kind: ThreatKind): ThreatEl {
    let t = this.items.get(kind);
    if (t) return t;
    const wrap = el('bk-wh-threat', this.layer);
    const edge = el('bk-wh-th-edge', wrap);
    el('bk-wh-th-arc', edge);
    const chev =
      '<svg viewBox="0 0 22 26"><path d="M5 4l11 9-11 9" fill="none" stroke="currentColor" stroke-width="5.2"' +
      ' stroke-linecap="round" stroke-linejoin="round"/></svg>';
    el('bk-wh-th-chev b', edge).innerHTML = chev;
    el('bk-wh-th-chev', edge).innerHTML = chev;
    const mark = el('bk-wh-th-mark', wrap);
    const label = el('bk-wh-th-label', wrap);
    label.innerHTML = `<b>!</b><span>${THREAT_LABEL[kind]}</span>`;
    t = { wrap, edge, mark, label, life: 0 };
    this.items.set(kind, t);
    return t;
  }
}

// ---------------------------------------------------------------------------------------
// 4. Damage numbers
// ---------------------------------------------------------------------------------------

const DMG_POOL = 24;
const DMG_LIFE = 0.9;

interface DmgEntry {
  el: HTMLElement;
  pos: THREE.Vector3;
  age: number;
  active: boolean;
  jx: number;
  big: boolean;
  kill: boolean;
}

export class DamageNumbers {
  private layer: HTMLElement;
  private root: HTMLElement;
  private pool: DmgEntry[] = [];
  private tmp = new THREE.Vector3();

  constructor(root: HTMLElement) {
    this.root = root;
    this.layer = makeLayer(root);
  }

  spawn(worldPos: THREE.Vector3, dmg: number, opts?: { crit?: boolean; color?: string; kill?: boolean }): void {
    let e = this.pool.find((p) => !p.active);
    if (!e) {
      if (this.pool.length < DMG_POOL) {
        e = { el: el('bk-wh-dmg', this.layer), pos: new THREE.Vector3(), age: 0, active: false, jx: 0, big: false, kill: false };
        this.pool.push(e);
      } else {
        e = this.pool.reduce((a, b) => (b.age > a.age ? b : a));
      }
    }
    const crit = !!opts?.crit;
    const kill = !!opts?.kill;
    const big = dmg >= 40 || crit;
    const n = Math.max(0, Math.round(dmg));
    e.el.className = 'bk-wh-dmg' + (kill ? ' kill' : crit ? ' crit' : big ? ' big' : '');
    e.el.innerHTML = kill ? `${n}<i>KO</i>` : String(n);
    e.el.style.color = !kill && opts?.color ? opts.color : '';
    e.pos.copy(worldPos);
    e.age = 0;
    e.active = true;
    e.big = big;
    e.kill = kill;
    e.jx = (Math.random() - 0.5) * 34;
    e.el.style.display = 'none';
  }

  update(dt: number, camera: THREE.Camera): void {
    const { w, h } = rootSize(this.root);
    for (const e of this.pool) {
      if (!e.active) continue;
      e.age += dt;
      if (e.age >= DMG_LIFE) {
        e.active = false;
        e.el.style.display = 'none';
        continue;
      }
      const t = e.age / DMG_LIFE;
      const rise = (1 - (1 - t) * (1 - t)) * (e.kill ? 1.1 : 1.8);
      this.tmp.copy(e.pos);
      this.tmp.y += 1.1 + rise;
      const p = projectToScreen(camera, this.tmp, w, h);
      if (!p.visible || isBehind(camera, this.tmp)) {
        e.el.style.display = 'none';
        continue;
      }
      // pop-in: overshoot then settle
      const pop = e.age < 0.1 ? 1.7 - 0.7 * (e.age / 0.1) : 1 + 0.06 * Math.max(0, 1 - (e.age - 0.1) / 0.12);
      const sc = pop * (e.kill ? 1.05 : 1);
      const a = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
      e.el.style.display = 'block';
      e.el.style.opacity = a.toFixed(2);
      e.el.style.transform =
        `translate(${(p.x + e.jx * (0.4 + 0.6 * t)).toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%) ` +
        `scale(${sc.toFixed(3)}) skewX(-12deg)`;
    }
  }

  destroy(): void {
    this.layer.remove();
    this.pool.length = 0;
  }
}

// ---------------------------------------------------------------------------------------
// 5. Hit marker
// ---------------------------------------------------------------------------------------

const HIT_LIFE = 0.18;
const HIT_STYLE: Record<'hit' | 'big' | 'kill' | 'shield', { color: string; gap: number; len: number; life: number }> = {
  hit: { color: '#ffffff', gap: 7, len: 11, life: HIT_LIFE },
  big: { color: '#ffb020', gap: 8, len: 14, life: HIT_LIFE + 0.03 },
  kill: { color: '#ff2d55', gap: 10, len: 19, life: HIT_LIFE + 0.1 },
  shield: { color: '#12c8ff', gap: 8, len: 12, life: HIT_LIFE },
};

export class HitMarker {
  private layer: HTMLElement;
  private wrap: HTMLElement;
  private ticks: HTMLElement[] = [];
  private t = 0;
  private life = HIT_LIFE;
  private kind: 'hit' | 'big' | 'kill' | 'shield' = 'hit';

  constructor(root: HTMLElement) {
    this.layer = makeLayer(root);
    this.wrap = el('bk-wh-hit', this.layer);
    el('bk-wh-hit-ring', this.wrap);
    for (let i = 0; i < 4; i++) this.ticks.push(el('bk-wh-hit-t', this.wrap));
  }

  hit(kind: 'hit' | 'big' | 'kill' | 'shield'): void {
    // a kill is never downgraded by a hit arriving in the same flash
    if (this.t > 0 && this.kind === 'kill' && kind !== 'kill') return;
    this.kind = kind;
    const st = HIT_STYLE[kind];
    this.life = st.life;
    this.t = st.life;
    this.wrap.className = `bk-wh-hit ${kind}`;
    this.wrap.style.color = st.color;
    for (let i = 0; i < 4; i++) {
      const ang = 45 + i * 90;
      const tk = this.ticks[i];
      tk.style.width = `${st.len}px`;
      tk.style.height = kind === 'kill' ? '3px' : '2.5px';
      tk.style.transform = `rotate(${ang}deg) translateX(${st.gap}px)`;
    }
    this.render();
  }

  update(dt: number): void {
    if (this.t <= 0) return;
    this.t = Math.max(0, this.t - dt);
    this.render();
  }

  destroy(): void {
    this.layer.remove();
  }

  private render(): void {
    const k = this.t / this.life; // 1 -> 0
    const a = k > 0.5 ? 1 : k / 0.5;
    const sc = 1 + (k - 0.75) * (this.kind === 'kill' ? 0.5 : 0.32);
    this.wrap.style.opacity = a.toFixed(2);
    this.wrap.style.transform = `scale(${Math.max(0.85, sc).toFixed(3)})`;
  }
}

// ---------------------------------------------------------------------------------------
// 6. Charge meter
// ---------------------------------------------------------------------------------------

export class ChargeMeter {
  private layer: HTMLElement;
  private wrap: HTMLElement;
  private fill: HTMLElement;
  private pct: HTMLElement;

  constructor(root: HTMLElement) {
    this.layer = makeLayer(root);
    this.wrap = el('bk-wh-charge', this.layer);
    const box = el('bk-wh-ch-box', this.wrap);
    this.fill = el('bk-wh-ch-fill', box);
    for (const f of [0.25, 0.5, 0.75]) {
      const tk = el('bk-wh-ch-tick', box);
      tk.style.left = `${f * 100}%`;
    }
    const lbl = el('bk-wh-ch-lbl', this.wrap);
    lbl.innerHTML = '<span>CHARGE</span><b></b>';
    this.pct = lbl.lastElementChild as HTMLElement;
  }

  update(charge01: number, visible: boolean, color: string): void {
    this.wrap.classList.toggle('on', visible);
    if (!visible) return;
    const c = clamp01(charge01);
    const full = c >= 0.999;
    this.wrap.style.color = color;
    this.wrap.classList.toggle('full', full);
    this.fill.style.width = `${(c * 100).toFixed(1)}%`;
    this.fill.style.opacity = full ? (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(performance.now() * 0.028))).toFixed(2) : '1';
    this.pct.textContent = full ? 'READY' : `${Math.floor(c * 100)}%`;
  }

  destroy(): void {
    this.layer.remove();
  }
}
