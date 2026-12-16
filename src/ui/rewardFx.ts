/**
 * Reward reveal effects shared by the daily drop crate and challenge claims:
 * solid shard bursts + solid ray wedges (no gradients / glow), a small "+150 / +60 XP" pop,
 * and a ui sfx hook. Every effect returns its Animations so callers can finish() them to skip.
 */
import './rewardFx.css';
import { UI_ICONS as I } from './icons';

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Plays a GameAudio one-shot (main.ts routes window 'bka:sfx'). */
export const uiSfx = (name: string) => window.dispatchEvent(new CustomEvent('bka:sfx', { detail: name }));

function shade(hex: string, k: number) {
  const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
  const c = (s: number) => Math.max(0, Math.min(255, Math.round(((v >> s) & 255) * k)));
  return `rgb(${c(16)}, ${c(8)}, ${c(0)})`;
}

/** Slanted wedge rays as one solid SVG (12 wedges, alternating long / short). */
function raysSvg(color: string) {
  const w: string[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = i % 2 ? 0.72 : 1;
    const h = 0.085;
    const p = (ang: number, rad: number) => `${(50 + Math.cos(ang) * rad * 50).toFixed(2)},${(50 + Math.sin(ang) * rad * 50).toFixed(2)}`;
    w.push(`<polygon points="${p(a - h * 0.25, 0.16)} ${p(a - h, r)} ${p(a + h * 0.6, r)} ${p(a + h * 0.2, 0.16)}"/>`);
  }
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><g fill="${color}">${w.join('')}</g></svg>`;
}

export interface BurstOpts {
  /** centre, px, relative to host */
  x: number;
  y: number;
  color: string;
  /** shard count */
  n?: number;
  /** how far shards fly, px */
  spread?: number;
  /** ray disc diameter, px (0 = no rays) */
  rays?: number;
  delay?: number;
  /** insert the layer under the host's other children (rays behind a crate) */
  behind?: boolean;
}

/** Solid rarity-coloured shards + rays bursting from (x, y). The layer removes itself when done. */
export function shardBurst(host: HTMLElement, o: BurstOpts): Animation[] {
  if (reducedMotion()) return [];
  const layer = document.createElement('div');
  layer.className = 'rf-layer';
  if (o.behind) {
    layer.style.zIndex = '0';
    host.prepend(layer);
  } else host.appendChild(layer);
  const anims: Animation[] = [];
  const delay = o.delay ?? 0;
  if (o.rays) {
    const r = document.createElement('div');
    r.className = 'rf-rays';
    r.style.cssText = `left:${o.x}px;top:${o.y}px;width:${o.rays}px;height:${o.rays}px;margin:${-o.rays / 2}px 0 0 ${-o.rays / 2}px`;
    r.innerHTML = raysSvg(o.color);
    layer.appendChild(r);
    anims.push(
      r.animate(
        [
          { transform: 'scale(.2) rotate(-20deg)', opacity: 0 },
          { transform: 'scale(1.08) rotate(0deg)', opacity: 0.55, offset: 0.22 },
          { transform: 'scale(1) rotate(10deg)', opacity: 0.4, offset: 0.6 },
          { transform: 'scale(1.04) rotate(18deg)', opacity: 0 },
        ],
        { duration: 1150, delay, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
      ),
    );
  }
  const n = o.n ?? 14;
  if (n < 2) {
    Promise.allSettled(anims.map((a) => a.finished)).then(() => layer.remove());
    return anims;
  }
  const spread = o.spread ?? 160;
  const cols = [o.color, shade(o.color, 0.62), '#f2efe8'];
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i');
    s.className = `rf-shard k${i % 3}`;
    s.style.background = cols[i % 3];
    s.style.left = `${o.x}px`;
    s.style.top = `${o.y}px`;
    layer.appendChild(s);
    // mostly upward fan, a few sideways
    const ang = -Math.PI / 2 + (i / (n - 1) - 0.5) * Math.PI * 1.5 + (Math.random() - 0.5) * 0.3;
    const d = spread * (0.6 + Math.random() * 0.5);
    const dx = Math.cos(ang) * d;
    const dy = Math.sin(ang) * d;
    const rot = (Math.random() - 0.5) * 540;
    const sc = 0.7 + Math.random() * 0.7;
    anims.push(
      s.animate(
        [
          { transform: `translate(-50%,-50%) scale(.2) rotate(0deg)`, opacity: 1 },
          { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px)) scale(${sc}) rotate(${rot * 0.6}deg)`, opacity: 1, offset: 0.45 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + spread * 0.35}px)) scale(${sc * 0.6}) rotate(${rot}deg)`, opacity: 0 },
        ],
        { duration: 620 + Math.random() * 220, delay: delay + Math.random() * 40, easing: 'cubic-bezier(.15,.75,.35,1)', fill: 'both' },
      ),
    );
  }
  Promise.allSettled(anims.map((a) => a.finished)).then(() => layer.remove());
  return anims;
}

/**
 * Small reward pop over `anchor` (challenge claim): shards + a slanted plate with "+150 coins  +60 XP"
 * that rises and fades. Fixed-position layer on <body>; never blocks input. Resolves when done.
 */
export function rewardPop(anchor: Element, r: { coins: number; xp?: number; color?: string }): Promise<void> {
  const b = anchor.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'rf-fixed';
  document.body.appendChild(layer);
  const x = b.left + b.width / 2;
  const y = b.top + b.height / 2;
  const plate = document.createElement('div');
  plate.className = 'rf-pop';
  plate.style.left = `${x}px`;
  plate.style.top = `${y}px`;
  plate.innerHTML = `<span class="rf-c">${I.coin}<b>+${r.coins.toLocaleString('en-US')}</b></span>${r.xp ? `<span class="rf-x"><b>+${r.xp}</b> XP</span>` : ''}`;
  layer.appendChild(plate);
  uiSfx('pickup');
  if (reducedMotion()) {
    const a = plate.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 1100, fill: 'both' });
    return a.finished.then(() => layer.remove(), () => layer.remove());
  }
  const anims = shardBurst(layer, { x, y, color: r.color ?? '#ffc83d', n: 10, spread: 90, rays: 150 });
  anims.push(
    plate.animate(
      [
        { transform: 'translate(-50%,-30%) scale(.4)', opacity: 0 },
        { transform: 'translate(-50%,-120%) scale(1.12)', opacity: 1, offset: 0.18 },
        { transform: 'translate(-50%,-130%) scale(1)', opacity: 1, offset: 0.3 },
        { transform: 'translate(-50%,-150%) scale(1)', opacity: 1, offset: 0.78 },
        { transform: 'translate(-50%,-190%) scale(.96)', opacity: 0 },
      ],
      { duration: 1250, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
    ),
  );
  return Promise.allSettled(anims.map((a) => a.finished)).then(() => layer.remove());
}
