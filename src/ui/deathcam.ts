import './deathcam.css';
import { ICONS, ITEMS } from '../game/items';
import { el, esc } from './dom';
import { ensureSkullCss, skullGlyph, skullSvg } from './skull';

/** Kept for callers that still log per-attacker damage (hud.recordDamage). */
export interface DamageRow {
  name: string;
  color: string;
  hits: number;
  dmg: number;
  items: string[];
}

export type DeathCause = 'kill' | 'self' | 'wall' | 'zone' | 'bomb' | 'arena';

export interface DeathInfo {
  killer: { name: string; color: string; hp: number; number?: number } | null;
  /** killing weapon: ItemId, 'wall', or null if unknown */
  item: string | null;
  cause: DeathCause;
  /** the player's numbers for the life that just ended */
  life: { kos: number; dmg: number; secs: number };
  /** respawn delay in seconds; 0 = out for the round (elimination modes) */
  seconds: number;
  /** elimination modes: finishing place */
  place?: { n: number; of: number };
  /** mode-aware line under the countdown (team score, core state, placement) */
  modeLine?: string;
  /** the player's own team colour in team modes (css) */
  teamColor?: string | null;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const icon = (id: string | null) => (id && (ICONS as Record<string, string>)[id]) || ICONS.skull;
const itemName = (id: string | null) => (id && (ITEMS as Record<string, { name: string }>)[id]?.name) || (id === 'wall' ? 'Impact' : 'Unknown');
const itemColor = (id: string | null) => (id && (ITEMS as Record<string, { color: string }>)[id]?.color) || '#f2efe8';

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const CAUSE_TEXT: Record<Exclude<DeathCause, 'kill'>, [string, string]> = {
  self: ['Own goal', 'Caught in your own blast'],
  wall: ['Hard stop', 'Met the wall at full tilt'],
  zone: ['The squeeze', 'Caught outside the zone'],
  bomb: ['Kaboom', 'The bomb went off in your hands'],
  arena: ['The arena', 'The arena took this one'],
};

const TIPS = [
  'Drift through corners: each spark tier pays out a bigger boost.',
  'Spawn shield is up for two seconds. Use it to grab the nearest crate.',
  'A shield eats one hit. Pop it when you see the lock-on brackets.',
  'Rockets track. Break line of sight behind cover to shake them.',
  'Crates come back. Loop the arena to stay armed.',
  'Your HP bar ghosts recent damage. Retreat before it hits red.',
  'Fight near cover: walls soak splash damage.',
  'Hold fire to aim-assist onto the kart under your brackets.',
];
let tipIx = Math.floor(Math.random() * TIPS.length);

/** Respawn ring: 3 segments (one per second), drawn as SVG arcs. */
const RING_R = 42;
const RING_C = 2 * Math.PI * RING_R;
const SEG_GAP = 7; // px of circumference between segments

/**
 * The death sequence overlay (local-only visuals; the 3D wreck lives in src/game/wreck.ts):
 *  1. impact: a hard dark flash, HUD clears
 *  2. kill cam banner: "ELIMINATED BY <name>" with their kart number, weapon and live HP, plus a line of
 *     your stats for the life that just ended (or "WIPED OUT" with the cause)
 *  3. respawn panel: segmented radial countdown, mode-aware info, a tip; elimination modes show your
 *     finishing place and a spectate-next prompt instead
 * Solid dark plates, race italic type, transform/opacity animation only (plus one CSS filter on the canvas).
 */
export class DeathCam {
  readonly el: HTMLElement;
  private ringArcs: SVGCircleElement[] = [];
  private countEl: HTMLElement | null = null;
  private khpBar: HTMLElement | null = null;
  private khpVal: HTMLElement | null = null;
  private modeEl: HTMLElement | null = null;
  private specEl: HTMLElement | null = null;
  private canvas: HTMLElement | null = null;
  private total = 3;
  private lastN = -1;
  private lastFrac = -1;
  private lastHp = -1;
  private lastMode = '';
  private lastSpec = '';
  active = false;
  /** kill cam was skipped (or finished): the banner collapses to a compact strip */
  skipped = false;

  constructor(parent: HTMLElement) {
    ensureSkullCss();
    this.el = el('div', 'bk-death');
    parent.appendChild(this.el);
  }

  show(info: DeathInfo) {
    this.clear();
    this.active = true;
    this.skipped = false;
    const calm = reducedMotion();
    const k = info.killer;
    const out = info.seconds <= 0;
    this.total = Math.max(0.1, info.seconds);

    // --- banner: skull crest slams in, huge ELIMINATED / WRECKED, then the killer card
    let card: string;
    if (info.cause === 'kill' && k) {
      const hp = Math.max(0, Math.round(k.hp));
      card = `
        <div class="dk-card" style="--kc:${k.color}">
          <span class="by">By</span>
          ${k.number !== undefined ? `<span class="no">${String(k.number).padStart(2, '0')}</span>` : ''}
          <b class="nm">${esc(k.name)}</b>
          <span class="wp" style="--ic:${itemColor(info.item)}"><i>${icon(info.item)}</i><em>${esc(itemName(info.item))}</em></span>
          <span class="khp"><span class="lbl">HP</span><span class="bar"><i style="transform:scaleX(${(hp / 100).toFixed(3)})"></i></span><b>${hp}</b></span>
        </div>`;
    } else {
      const [t, sub] = CAUSE_TEXT[info.cause === 'kill' ? 'arena' : info.cause];
      card = `
        <div class="dk-card env">
          <span class="wp" style="--ic:${itemColor(info.item)}"><i>${icon(info.item === 'wall' ? 'wall' : info.item)}</i></span>
          <b class="nm">${esc(t)}</b><span class="sub">${esc(sub)}</span>
        </div>`;
    }
    const word = info.cause === 'kill' && k ? 'Eliminated' : 'Wrecked';
    const cracks = [-160, -118, -62, -20, 24, 70, 124, 168]
      .map((a, i) => `<line x1="0" y1="0" x2="${(Math.cos((a * Math.PI) / 180) * (i % 2 ? 46 : 38)).toFixed(1)}" y2="${(Math.sin((a * Math.PI) / 180) * (i % 2 ? 30 : 40)).toFixed(1)}"/>`)
      .join('');
    const banner = `
      <div class="dk-crest">
        <svg class="dk-cracks" viewBox="-50 -50 100 100" preserveAspectRatio="none" aria-hidden="true">${cracks}</svg>
        ${skullSvg('dk-skull')}
      </div>
      <div class="dk-word"><b>${word}</b></div>
      ${card}`;
    const L = info.life;
    const stats = `
      <div class="dk-life">
        <span class="lbl">This life</span>
        <span><b>${L.kos}</b> KO</span>
        <span><b>${Math.round(L.dmg)}</b> DMG</span>
        <span><b>${mmss(L.secs)}</b> alive</span>
      </div>`;

    // --- respawn / eliminated panel
    let panel: string;
    if (out) {
      const pl = info.place;
      panel = `
        <div class="dk-panel out">
          <div class="dk-out">
            <span class="lbl">Eliminated</span>
            <b>${pl ? `${ordinal(pl.n)}<em> of ${pl.of}</em>` : 'Out'}</b>
          </div>
          <div class="dk-side">
            <div class="dk-spec"><span class="lbl">Spectating</span><b class="sp">&nbsp;</b></div>
            <div class="dk-hint"><kbd>Space</kbd><span>Next player</span></div>
          </div>
        </div>`;
    } else {
      const segLen = RING_C / 3;
      const arcs = [0, 1, 2]
        .map(
          (i) =>
            `<circle class="trk" cx="50" cy="50" r="${RING_R}" stroke-dasharray="${(segLen - SEG_GAP).toFixed(2)} ${(RING_C - segLen + SEG_GAP).toFixed(2)}" stroke-dashoffset="${(-i * segLen).toFixed(2)}"/>` +
            `<circle class="arc" cx="50" cy="50" r="${RING_R}" stroke-dasharray="${(segLen - SEG_GAP).toFixed(2)} ${(RING_C - segLen + SEG_GAP).toFixed(2)}" stroke-dashoffset="${(-i * segLen).toFixed(2)}"/>`,
        )
        .join('');
      const tip = TIPS[tipIx++ % TIPS.length];
      panel = `
        <div class="dk-panel">
          <div class="dk-ring">
            <svg viewBox="0 0 100 100" aria-hidden="true">${arcs}</svg>
            <b class="n">${Math.ceil(info.seconds)}</b>
          </div>
          <div class="dk-side">
            <div class="dk-rs"><b>Respawn</b><span class="dots"><i></i><i></i><i></i></span></div>
            <div class="dk-mode">${esc(info.modeLine ?? '')}</div>
            <div class="dk-tip"><span class="lbl">Tip</span>${esc(tip)}</div>
          </div>
        </div>`;
    }

    this.el.innerHTML = `
      <div class="dk-flash"></div>
      <div class="dk-banner${info.cause === 'kill' && k ? '' : ' env'}${calm ? '' : ' slam'}">${banner}${stats}</div>
      ${panel}
      <div class="dk-skip"><kbd>Space</kbd><span>Skip</span></div>`;
    this.el.classList.toggle('calm', calm);
    this.el.classList.toggle('is-out', out);
    if (info.teamColor) this.el.style.setProperty('--team', info.teamColor);
    else this.el.style.removeProperty('--team');
    this.ringArcs = [...this.el.querySelectorAll<SVGCircleElement>('.dk-ring .arc')];
    this.countEl = this.el.querySelector('.dk-ring .n');
    this.khpBar = this.el.querySelector('.khp .bar i');
    this.khpVal = this.el.querySelector('.khp > b');
    this.modeEl = this.el.querySelector('.dk-mode');
    this.specEl = this.el.querySelector('.dk-spec .sp');
    this.lastN = this.lastFrac = this.lastHp = -1;
    this.lastMode = info.modeLine ?? '';
    this.lastSpec = '';
    void this.el.offsetWidth;
    this.el.classList.add('on');

    // world behind the overlay: drained, darker (one CSS filter on the game canvas, removed on hide)
    this.canvas = document.querySelector('#game canvas') ?? document.querySelector('canvas');
    if (this.canvas) {
      this.canvas.style.transition = 'filter 600ms cubic-bezier(.2,.8,.2,1)';
      this.canvas.style.filter = 'saturate(0.3) brightness(0.86) contrast(1.06)';
    }
  }

  /**
   * Per frame while active: seconds until respawn (game time), the killer's live HP (null = unknown),
   * and an optional fresh mode line.
   */
  update(left: number, killerHp: number | null, modeLine?: string) {
    if (!this.active) return;
    if (this.countEl && Number.isFinite(left)) {
      const n = Math.max(1, Math.ceil(left));
      if (n !== this.lastN) {
        this.lastN = n;
        this.countEl.textContent = String(n);
        this.countEl.classList.remove('tick');
        void this.countEl.offsetWidth;
        this.countEl.classList.add('tick');
      }
      // ring: the remaining time, segment by segment (each arc drains over its second)
      const frac = Math.max(0, Math.min(1, left / this.total));
      if (Math.abs(frac - this.lastFrac) > 0.004) {
        this.lastFrac = frac;
        const segs = this.ringArcs.length;
        for (let i = 0; i < segs; i++) {
          const f = Math.max(0, Math.min(1, frac * segs - i));
          this.ringArcs[i].style.opacity = f > 0 ? '1' : '0';
          this.ringArcs[i].style.strokeDasharray = `${(((RING_C / segs) - SEG_GAP) * f).toFixed(2)} ${RING_C.toFixed(2)}`;
        }
      }
    }
    if (killerHp !== null && this.khpBar && this.khpVal) {
      const hp = Math.max(0, Math.round(killerHp));
      if (hp !== this.lastHp) {
        this.lastHp = hp;
        this.khpVal.textContent = String(hp);
        this.khpBar.style.transform = `scaleX(${(hp / 100).toFixed(3)})`;
        this.khpBar.parentElement!.parentElement!.classList.toggle('low', hp < 30);
      }
    }
    if (modeLine !== undefined && modeLine !== this.lastMode && this.modeEl) {
      this.lastMode = modeLine;
      this.modeEl.textContent = modeLine;
    }
  }

  /** Elimination modes: who the camera is following. */
  setSpectating(name: string | null) {
    const s = name ?? 'Nobody left';
    if (!this.specEl || s === this.lastSpec) return;
    this.lastSpec = s;
    this.specEl.textContent = s;
  }

  /** Kill cam over (skipped, or its time is up): the banner tucks away, the respawn panel stays. */
  skip() {
    if (!this.active || this.skipped) return;
    this.skipped = true;
    this.el.classList.add('skipped');
  }

  hide() {
    if (!this.active) return;
    this.active = false;
    this.el.classList.remove('on');
    this.el.classList.add('off');
    if (this.canvas) this.canvas.style.filter = '';
    window.setTimeout(() => {
      if (!this.active) this.clear();
    }, 320);
  }

  destroy() {
    this.hide();
    this.el.remove();
  }

  private clear() {
    this.el.className = 'bk-death';
    this.el.innerHTML = '';
    this.ringArcs = [];
    this.countEl = this.khpBar = this.khpVal = this.modeEl = this.specEl = null;
  }
}

/**
 * Streak callouts: a centre-screen stamp when the player knocks someone out. Skulls multiply with the tier
 * (1-5), the title and colour climb, and bonus medals (First Blood, Payback, Shutdown...) stack underneath.
 * Names are Blastkart's own.
 */
export interface StreakTier {
  name: string;
  color: string;
}
const TIERS: StreakTier[] = [
  { name: 'KO', color: '#f2efe8' },
  { name: 'Double KO', color: '#ffc83d' },
  { name: 'Triple KO', color: '#ff8a1f' },
  { name: 'Pileup', color: '#ff5a14' },
  { name: 'Total Wreckage', color: '#ff2d48' },
  { name: 'Demolition', color: '#ff2d8a' },
  { name: 'Skull Crusher', color: '#c04dff' },
  { name: 'Apex Predator', color: '#3cc4f0' },
  { name: 'King of the Pit', color: '#36e08a' },
];
export function streakTier(n: number): StreakTier {
  return TIERS[Math.min(TIERS.length, Math.max(1, n)) - 1];
}
/** kept for older callers */
export function streakName(n: number) {
  return streakTier(n).name;
}

/** Bonus medals (ids are stable: the results screen reads them from match.medalList()). */
export const MEDALS: Record<string, string> = {
  first_blood: 'First Blood',
  payback: 'Payback',
  revenge: 'Revenge',
  shutdown: 'Shutdown',
  close_call: 'Close Call',
  long_shot: 'Long Shot',
  airborne: 'Airborne',
  comeback: 'Comeback',
  multi_ko: 'Multi-KO',
  last_stand: 'Last Stand',
};

export class KoMedal {
  readonly el: HTMLElement;
  private timer = 0;

  constructor(parent: HTMLElement) {
    ensureSkullCss();
    this.el = el('div', 'bk-ko');
    parent.appendChild(this.el);
  }

  /** streak: quick-succession tier (1 = single KO). medals: MEDALS ids earned with this KO. */
  show(streak: number, victim: string, victimColor: string, opts: { item?: string | null; medals?: string[] } = {}) {
    const t = streakTier(streak);
    const n = Math.min(5, Math.max(1, streak));
    const skulls = Array.from({ length: n }, (_, i) => `<i style="--s:${i}">${skullGlyph()}</i>`).join('');
    const medals = (opts.medals ?? []).map((m, i) => `<span class="md" style="--s:${i}">${esc(MEDALS[m] ?? m)}</span>`).join('');
    this.el.style.setProperty('--tc', t.color);
    this.el.innerHTML = `
      <div class="plate tier${Math.min(5, streak)}">
        <div class="skulls">${skulls}</div>
        <div class="t"><b>${esc(t.name)}${streak === 1 ? '!' : ''}</b></div>
        <div class="v" style="--vc:${victimColor}"><i>${icon(opts.item ?? null)}</i>${skullGlyph('x')}<span>${esc(victim)}</span></div>
        ${medals ? `<div class="mds">${medals}</div>` : ''}
      </div>`;
    this.el.classList.remove('on');
    void this.el.offsetWidth;
    this.el.classList.add('on');
    window.clearTimeout(this.timer);
    const life = 1500 + Math.min(4, streak) * 250 + (opts.medals?.length ?? 0) * 200;
    this.el.style.setProperty('--life', `${life}ms`);
    this.timer = window.setTimeout(() => this.el.classList.remove('on'), life);
  }

  destroy() {
    window.clearTimeout(this.timer);
    this.el.remove();
  }
}
