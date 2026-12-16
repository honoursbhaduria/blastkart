import './deathcam.css';
import { ICONS, ITEMS } from '../game/items';
import { el, esc } from './dom';

/** One attacker's (or victim's) share of the damage over a single life. */
export interface DamageRow {
  name: string;
  color: string;
  hits: number;
  dmg: number;
  /** weapon ids in first-use order (ItemId | 'wall' | 'unknown') */
  items: string[];
}

export interface DeathInfo {
  killer: { name: string; color: string; hp: number } | null;
  /** killing weapon: ItemId, 'wall', or null if unknown */
  item: string | null;
  taken: DamageRow[];
  /** damage the player dealt to the killer this life */
  dealt: { hits: number; dmg: number } | null;
  /** respawn delay in seconds; 0 = no respawn (elimination modes) */
  seconds: number;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Original angular feather: offset quill, notched asymmetric vane. viewBox 0 0 24 80. */
const FEATHER_PATH = 'M12 0L15.2 7.5 17.4 19.5 15.6 23.6 18.2 30.4 16.3 43.2 17.8 49.6 14.3 63.5 12.7 80H11.5L10.9 66.2 6.8 56.4 8.6 50.1 5.9 40.2 7.6 34 5.8 24.4 8.7 15.6Z';
const featherSvg = (cls = '') =>
  `<svg class="${cls}" viewBox="0 0 24 80" aria-hidden="true"><path class="v" d="${FEATHER_PATH}"/><path class="q" d="M12 3.5 12.1 79"/></svg>`;

const icon = (id: string | null) => (id && (ICONS as Record<string, string>)[id]) || ICONS.skull;
const itemName = (id: string | null) => (id && (ITEMS as Record<string, { name: string }>)[id]?.name) || (id === 'wall' ? 'THE ARENA' : 'UNKNOWN');
const itemColor = (id: string | null) => (id && (ITEMS as Record<string, { color: string }>)[id]?.color) || '#ece4d6';

/**
 * "Blood Raven" death sequence: the world drains to crimson and ink, a slash cuts across,
 * feathers scatter, then a recap card names the killer and breaks down the damage.
 * Transform/opacity animation only, except a one-off CSS filter on the game canvas.
 */
export class DeathCam {
  readonly el: HTMLElement;
  private card: HTMLElement | null = null;
  private countEl: HTMLElement | null = null;
  private khpBar: HTMLElement | null = null;
  private khpVal: HTMLElement | null = null;
  private canvas: HTMLElement | null = null;
  private hideTimer = 0;
  active = false;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'bk-death');
    parent.appendChild(this.el);
  }

  show(info: DeathInfo) {
    this.clear();
    this.active = true;
    const calm = reducedMotion();
    const k = info.killer;
    const kname = k ? esc(k.name) : 'The arena';
    const totalTaken = info.taken.reduce((s, r) => s + r.dmg, 0);
    const hp = k ? Math.max(0, Math.round(k.hp)) : 0;

    const rows = info.taken.length
      ? info.taken
          .slice(0, 4)
          .map(
            (r, i) => `<div class="dc-row" style="--i:${i}">
              <i class="pip" style="background:${r.color}"></i>
              <span class="n">${esc(r.name)}</span>
              <span class="w">${r.items.slice(0, 3).map((it) => `<span style="color:${itemColor(it)}">${icon(it)}</span>`).join('')}</span>
              <span class="h">${r.hits}&times;</span>
              <b>${Math.round(r.dmg)}</b></div>`,
          )
          .join('')
      : `<div class="dc-empty">One hit. Gone.</div>`;

    const dealt = info.dealt && info.dealt.dmg > 0
      ? `<div class="dc-dealt"><b>${Math.round(info.dealt.dmg)}</b><span>DMG</span></div><div class="dc-sub">${info.dealt.hits} ${info.dealt.hits === 1 ? 'hit' : 'hits'} landed</div>`
      : `<div class="dc-dealt none"><b>0</b><span>DMG</span></div><div class="dc-sub">No hits</div>`;

    // backdrop: crimson tint, slash, scar, feathers
    const fx = calm ? '' : this.feathers(34);
    this.el.innerHTML = `
      <div class="dc-tint"></div>
      ${calm ? '' : '<div class="dc-slash"></div><div class="dc-slash b"></div>'}
      <div class="dc-scar"></div>
      <div class="dc-feathers">${fx}</div>
      <div class="dc-card">
        ${featherSvg('dc-mark')}
        <div class="dc-head" style="--i:0">
          <div class="dc-kicker"><span>Eliminated</span><em>by</em></div>
          <div class="dc-killer"><i class="pip" style="background:${k?.color ?? '#6c6b66'}"></i><b>${kname}</b></div>
          ${k ? `<div class="dc-khp"><span class="lbl">HP left</span><div class="bar"><i style="transform:scaleX(${(hp / 100).toFixed(3)})"></i></div><b>${hp}</b></div>` : ''}
        </div>
        <div class="dc-weapon" style="--i:1;--ic:${itemColor(info.item)}">
          <div class="ic">${icon(info.item)}</div>
          <div class="tx"><span class="lbl">Finishing blow</span><b>${itemName(info.item)}</b></div>
        </div>
        <div class="dc-cols">
          <div class="dc-col" style="--i:2">
            <div class="dc-lbl"><span>Damage taken</span><b>${Math.round(totalTaken)}</b></div>
            ${rows}
          </div>
          <div class="dc-col dealt-col" style="--i:3">
            <div class="dc-lbl"><span>Dealt to ${k ? kname : 'killer'}</span></div>
            ${dealt}
          </div>
        </div>
        <div class="dc-foot" style="--i:4">
          ${k ? `<span class="spec"><i></i>Spectating <b>${kname}</b></span>` : '<span class="spec"><i></i>Wrecked</span>'}
          ${info.seconds > 0 ? `<span class="cnt">Back in <b>${Math.ceil(info.seconds)}</b></span>` : '<span class="cnt">Out this round</span>'}
          ${info.seconds > 0 ? `<div class="prog"><i style="animation-duration:${info.seconds}s"></i></div>` : ''}
        </div>
      </div>`;
    this.card = this.el.querySelector('.dc-card');
    this.countEl = this.el.querySelector('.dc-foot .cnt b');
    this.khpBar = this.el.querySelector('.dc-khp .bar i');
    this.khpVal = this.el.querySelector('.dc-khp > b');
    void this.el.offsetWidth;
    this.el.classList.add('on');

    // drain the world: one CSS filter on the game canvas, removed on hide
    this.canvas = document.querySelector('#game canvas') ?? document.querySelector('canvas');
    if (this.canvas) {
      this.canvas.style.transition = 'filter 700ms cubic-bezier(.2,.8,.2,1)';
      this.canvas.style.filter = 'saturate(0.12) contrast(1.12) brightness(0.72)';
    }
    if (info.seconds <= 0) this.hideTimer = window.setTimeout(() => this.el.classList.add('collapsed'), 6000);
  }

  /** Respawn countdown number (whole seconds). */
  setCount(n: number) {
    const s = String(n);
    if (this.countEl && this.countEl.textContent !== s) this.countEl.textContent = s;
  }

  /** Killer HP stays live while the card is up. */
  setKillerHp(hp: number) {
    if (!this.khpBar || !this.khpVal) return;
    const v = String(Math.max(0, Math.round(hp)));
    if (this.khpVal.textContent === v) return;
    this.khpVal.textContent = v;
    this.khpBar.style.transform = `scaleX(${(Math.max(0, hp) / 100).toFixed(3)})`;
  }

  hide() {
    if (!this.active) return;
    this.active = false;
    this.el.classList.remove('on', 'collapsed');
    this.el.classList.add('off');
    if (this.canvas) this.canvas.style.filter = '';
    window.clearTimeout(this.hideTimer);
    window.setTimeout(() => {
      if (!this.active) this.clear();
    }, 360);
  }

  destroy() {
    this.hide();
    this.el.remove();
  }

  private clear() {
    window.clearTimeout(this.hideTimer);
    this.el.className = 'bk-death';
    this.el.innerHTML = '';
    this.card = this.countEl = this.khpBar = this.khpVal = null;
  }

  /** A burst of feathers from just above centre that drifts and settles like slow motion. */
  private feathers(n: number) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r0 = 20 + Math.random() * 80;
      const r1 = (0.25 + Math.random() * 0.55) * Math.max(w, h) * 0.6;
      const x0 = w / 2 + Math.cos(a) * r0;
      const y0 = h * 0.42 + Math.sin(a) * r0 * 0.6;
      const dx = Math.cos(a) * r1;
      const dy = Math.sin(a) * r1 * 0.55 + 60 + Math.random() * 140; // gravity
      const s = 0.45 + Math.random() * 0.95;
      const crimson = i % 5 === 0 ? ' cr' : '';
      out.push(
        `<i class="f${crimson}" style="--x:${x0.toFixed(0)}px;--y:${y0.toFixed(0)}px;--dx:${dx.toFixed(0)}px;--dy:${dy.toFixed(0)}px;` +
          `--r0:${(Math.random() * 360).toFixed(0)}deg;--r1:${(Math.random() * 540 - 270).toFixed(0)}deg;--s:${s.toFixed(2)};` +
          `--d:${(Math.random() * 260).toFixed(0)}ms;--t:${(2200 + Math.random() * 1800).toFixed(0)}ms;--o:${(0.55 + Math.random() * 0.45).toFixed(2)}">` +
          featherSvg() +
          `</i>`,
      );
    }
    return out.join('');
  }
}
