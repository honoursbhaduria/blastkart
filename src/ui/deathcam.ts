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
  killer: { name: string; color: string; hp: number; number?: number; kos?: number; streak?: number } | null;
  /** screen side the fatal shot came from: -1 left, 1 right, 0 unknown (cracks + card slide from there) */
  side?: number;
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

/** Skull split into shards (clip polygons in % of the crest box); 0-1 stay, the rest chip off after the crack. */
const SHARDS = [
  { poly: '30% 0,50% 0,55% 28%,46% 48%,52% 100%,0 100%,0 38%,24% 30%', dx: 0, dy: 0, rot: 0 },
  { poly: '55% 28%,70% 36%,100% 44%,100% 100%,52% 100%,46% 48%', dx: 0, dy: 0, rot: 0 },
  { poly: '50% 0,72% 0,64% 22%,55% 28%', dx: 1.2, dy: -1.6, rot: 38 },
  { poly: '72% 0,100% 0,100% 44%,70% 36%,64% 22%', dx: 2.4, dy: -0.6, rot: 64 },
  { poly: '0 0,30% 0,24% 30%,0 38%', dx: -2.2, dy: -1.2, rot: -52 },
];

/** Struck-visor crack network from (ox, oy) in a 1000x1000 box: jagged radial branches + broken rings. */
function crackNet(ox: number, oy: number) {
  const out: string[] = [];
  const n = 13;
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const rays: [number, number][][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd(-0.18, 0.18);
    const pts: [number, number][] = [[ox, oy]];
    let r = 0;
    let aa = a;
    while (r < 1400) {
      r += rnd(70, 160);
      aa += rnd(-0.14, 0.14);
      pts.push([ox + Math.cos(aa) * r, oy + Math.sin(aa) * r * 0.8]);
    }
    rays.push(pts);
    out.push(`<path class="c" style="--d:${Math.round(rnd(0, 40))}ms" d="M${pts.map((p) => p.map((v) => v.toFixed(0)).join(' ')).join(' L')}"/>`);
  }
  // rings: connect neighbouring rays at a few radii (the spider-web of a struck visor)
  for (const ring of [1, 2, 4]) {
    for (let i = 0; i < n; i++) {
      if (Math.random() < 0.3) continue;
      const a = rays[i][ring];
      const b = rays[(i + 1) % n][ring];
      if (!a || !b) continue;
      out.push(`<path class="c r" style="--d:${40 + ring * 20}ms" d="M${a[0].toFixed(0)} ${a[1].toFixed(0)} L${b[0].toFixed(0)} ${b[1].toFixed(0)}"/>`);
    }
  }
  return out.join('');
}

/** Solid smoke-like shapes bursting out from behind the skull. */
function burst() {
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 360 + Math.random() * 20;
    const d = 0.9 + Math.random() * 0.8;
    const s = 0.6 + Math.random() * 0.8;
    out.push(`<i style="--a:${a.toFixed(0)}deg;--d:${d.toFixed(2)};--s:${s.toFixed(2)}"></i>`);
  }
  return out.join('');
}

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

    // --- takeover: cracked visor over the whole screen, shattering skull, stamped word, killer card
    const side = Math.sign(info.side ?? 0);
    let card: string;
    if (info.cause === 'kill' && k) {
      const hp = Math.max(0, Math.round(k.hp));
      const st = Math.min(5, Math.max(0, k.streak ?? 0));
      card = `
        <div class="dk-card" style="--kc:${k.color}">
          ${k.number !== undefined ? `<span class="no">${String(k.number).padStart(2, '0')}</span>` : ''}
          <div class="who"><span class="by">Wrecked by</span><b class="nm">${esc(k.name)}</b></div>
          <span class="wp" style="--ic:${itemColor(info.item)}"><i>${icon(info.item)}</i><em>${esc(itemName(info.item))}</em></span>
          <span class="kos"><b>KO #${Math.max(1, k.kos ?? 1)}</b>${st ? `<span class="sks">${Array.from({ length: st }, () => skullGlyph()).join('')}</span>` : ''}</span>
          <span class="khp"><span class="lbl">HP</span><span class="bar"><i style="transform:scaleX(${(hp / 100).toFixed(3)})"></i></span><b>${hp}</b></span>
        </div>`;
    } else {
      const [t, sub] = CAUSE_TEXT[info.cause === 'kill' ? 'arena' : info.cause];
      card = `
        <div class="dk-card env">
          <span class="wp" style="--ic:${itemColor(info.item)}"><i>${icon(info.item === 'wall' ? 'wall' : info.item)}</i></span>
          <div class="who"><span class="by">${esc(sub)}</span><b class="nm">${esc(t)}</b></div>
        </div>`;
    }
    const word = info.cause === 'kill' && k ? 'Eliminated' : 'Wrecked';
    const letters = [...word.toUpperCase()].map((c, i) => `<i style="--l:${i}">${c}</i>`).join('');
    const ox = side === 0 ? 50 : side < 0 ? 18 : 82;
    const banner = `
      <svg class="dk-shatter" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">${crackNet(ox * 10, 430)}</svg>
      <div class="dk-stage" style="--from:${side || -1}">
        <div class="dk-burst">${burst()}</div>
        <div class="dk-crest">
          ${SHARDS.map((c, i) => `<div class="sh s${i}${i >= 2 ? ' chip' : ''}" style="clip-path:polygon(${c.poly});--dx:${c.dx};--dy:${c.dy};--rot:${c.rot}deg">${skullSvg('dk-skull')}</div>`).join('')}
          <svg class="dk-vcrack" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 9 L35.6 18 L32.8 23.5 L37.4 29.6 L34.6 36"/><path d="M35.6 18 L41 15.5"/><path d="M37.4 29.6 L43.5 31"/></svg>
          <i class="eye l"></i><i class="eye r"></i>
        </div>
        <div class="dk-word"><b class="w0">${letters}</b><b class="g g1" aria-hidden="true">${word}</b><b class="g g2" aria-hidden="true">${word}</b></div>
        ${card}
      </div>`;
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
      <div class="dk-tint"></div>
      <div class="dk-banner${info.cause === 'kill' && k ? '' : ' env'}${calm ? '' : ' slam'}">${banner}${stats}</div>
      <div class="dk-flash"></div>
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
  /** full-screen tier-colour slam frame */
  private flash: HTMLElement;
  private timer = 0;

  constructor(parent: HTMLElement) {
    ensureSkullCss();
    this.el = el('div', 'bk-ko');
    this.flash = el('div', 'bk-ko-flash');
    parent.append(this.flash, this.el);
  }

  /** streak: quick-succession tier (1 = single KO). medals: MEDALS ids earned with this KO. */
  show(streak: number, victim: string, victimColor: string, opts: { item?: string | null; medals?: string[] } = {}) {
    const t = streakTier(streak);
    const n = Math.min(5, Math.max(1, streak));
    const skulls = Array.from({ length: n }, (_, i) => `<i style="--s:${i}">${skullGlyph()}</i>`).join('');
    const medals = (opts.medals ?? []).map((m, i) => `<span class="md" style="--s:${i}">${esc(MEDALS[m] ?? m)}</span>`).join('');
    this.el.style.setProperty('--tc', t.color);
    this.el.style.setProperty('--k', String(1 + Math.min(4, streak - 1) * 0.14));
    this.flash.style.setProperty('--tc', t.color);
    this.flash.classList.remove('on');
    void this.flash.offsetWidth;
    if (!reducedMotion()) this.flash.classList.add('on');
    this.el.innerHTML = `
      <div class="plate tier${Math.min(5, streak)}">
        <div class="rays">${Array.from({ length: 10 }, (_, i) => `<i style="--a:${i * 36}deg"></i>`).join('')}</div>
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
    // the stamp stays up while .on is set (class-driven, not a timed fade); __koHold keeps it for screenshots
    if (!(window as { __koHold?: boolean }).__koHold) this.timer = window.setTimeout(() => this.el.classList.remove('on'), life);
  }

  destroy() {
    window.clearTimeout(this.timer);
    this.el.remove();
    this.flash.remove();
  }
}
