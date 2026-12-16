import '../brand/fonts';
import './ui.css';
import type { Kart } from '../game/kart';
import { el, esc, kartColor } from './dom';
import { rank } from './hud';
import { logoSvg } from '../brand/logo';
import { UI_ICONS } from './icons';
import { getProfile, xpForLevel } from './profile';

export interface ResultsExtra {
  /** Final order if the mode ranks differently from score (team modes etc.). */
  ranked?: Kart[];
  /** Rewards already granted by the caller. If omitted they are estimated with the same formula main.ts uses. */
  xp?: number;
  coins?: number;
  /** e.g. "Free-For-All · Iron Foundry" */
  subtitle?: string;
}

const ord = (n: number) => (n === 1 ? 'ST' : n === 2 ? 'ND' : n === 3 ? 'RD' : 'TH');

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Counts an element's text up from 0 to `to` (ease-out), starting after `delay` ms. */
function countUp(e: HTMLElement, to: number, ms = 900, delay = 350, prefix = '', decimals = 0) {
  const fmt = (v: number) => prefix + (decimals ? v.toFixed(decimals) : String(Math.round(v)));
  if (reducedMotion()) {
    e.textContent = fmt(to);
    return;
  }
  const t0 = performance.now() + delay;
  const step = (now: number) => {
    const k = Math.min(1, Math.max(0, (now - t0) / ms));
    e.textContent = fmt(to * (1 - Math.pow(1 - k, 3)));
    if (k < 1 && e.isConnected) requestAnimationFrame(step);
    else if (k >= 1) e.classList.add('done');
  };
  e.textContent = fmt(0);
  requestAnimationFrame(step);
}

/** Final standings screen. Returns a close() function. */
export function showResults(
  karts: Kart[],
  playerId: number,
  onAgain: () => void,
  onMenu: () => void,
  root = document.getElementById('ui')!,
  extra: ResultsExtra = {},
) {
  const sorted = extra.ranked ?? rank(karts);
  const myPos = sorted.findIndex((k) => k.id === playerId);
  const me = sorted[myPos];
  const place = myPos + 1;

  // rewards: as granted by the caller, or the same estimate main.ts applies
  const xp = extra.xp ?? (me ? Math.round((40 + me.kills * 25 + Math.max(0, 4 - myPos) * 15) * getProfile().xpBoost) : 0);
  const coins = extra.coins ?? (me ? 10 + me.kills * 5 + (myPos === 0 ? 50 : myPos > 0 && myPos < 3 ? 20 : 0) : 0);
  const prof = getProfile();
  const need = xpForLevel(prof.level);
  const before = Math.max(0, prof.xp - xp); // xp already added; bar animates from here (clamped on level-up)
  const levelled = prof.level > 1 && prof.xp - xp < 0; // the award rolled over into a new level

  const headline = myPos === 0 ? 'Victory' : myPos > 0 && myPos < 3 ? 'Podium finish' : myPos < sorted.length / 2 ? 'Top half' : 'Match over';
  const kd = me ? (me.deaths ? me.kills / me.deaths : me.kills).toFixed(1) : '0.0';

  const pod = (i: number) => {
    const k = sorted[i];
    if (!k) return '<div></div>';
    return `<div class="bk-pod p${i + 1} ${k.id === playerId ? 'me' : ''}">
      <div class="who"><div class="nm">${esc(k.name)}</div><div class="sc">${k.score} ${k.score === 1 ? 'PT' : 'PTS'} &middot; ${k.kills} KO</div></div>
      <div class="blk" style="--kc:${kartColor(k)}"><b>${i + 1}</b></div></div>`;
  };

  const layer = el('div', 'bk-layer bk-results');
  layer.innerHTML = `
    <div class="rs-top">${logoSvg({ width: 230 })}<div class="bk-label">${esc(extra.subtitle ?? 'Final standings')}</div></div>
    <div class="rs-hero ${myPos === 0 ? 'win' : ''}">
      <div class="bk-label">You finished</div>
      <div class="rs-place"><b>${place}</b><span>${ord(place)} of ${sorted.length}</span></div>
      <div class="head">${headline}</div>
      <div class="rs-stats">
        <div class="rs-stat bk-glass" style="--i:0"><div class="bk-label">Knockouts</div><b data-n="${me?.kills ?? 0}">${me?.kills ?? 0}</b></div>
        <div class="rs-stat bk-glass" style="--i:1"><div class="bk-label">Wrecked</div><b data-n="${me?.deaths ?? 0}">${me?.deaths ?? 0}</b></div>
        <div class="rs-stat bk-glass" style="--i:2"><div class="bk-label">K / D</div><b data-n="${kd}" data-d="1">${kd}</b></div>
        <div class="rs-stat bk-glass" style="--i:3"><div class="bk-label">Score</div><b class="sc" data-n="${me?.score ?? 0}">${me?.score ?? 0}</b></div>
      </div>
      <div class="rs-rewards bk-glass">
        <div class="lvl"><span class="bk-label">Level</span><b>${prof.level}</b><span class="bk-label">${prof.xp} / ${need} XP</span></div>
        <div class="gain"><span class="xp">+<i class="gx">0</i> XP</span><span class="co">${UI_ICONS.coin}+<i class="gc">0</i></span></div>
        <div class="xpbar"><i style="width:${levelled ? 0 : (before / need) * 100}%"></i><em style="width:${levelled ? 0 : (before / need) * 100}%"></em></div>
        ${levelled ? `<div class="up">Level up · +50 coins</div>` : ''}
      </div>
    </div>
    <div class="rs-board">
      <div class="bk-podium">${pod(1)}${pod(0)}${pod(2)}</div>
      <div class="bk-table">
        <div class="tr th"><span class="pos">POS</span><span></span><span>PILOT</span><span>KO</span><span>WRECKED</span><span>SCORE</span></div>
        ${sorted
          .map(
            (k, i) => `<div class="tr ${k.id === playerId ? 'me' : ''} ${i === 0 ? 'lead' : ''}" style="animation-delay:${700 + i * 45}ms"><span class="pos">${i + 1}</span>
          <span class="c" style="background:${kartColor(k)}"></span>
          <span class="nm">${esc(k.name)}${k.id === playerId ? ' <em>YOU</em>' : k.isBot ? ' <em>BOT</em>' : ''}</span>
          <span>${k.kills}</span><span>${k.deaths}</span><span>${k.score}</span></div>`,
          )
          .join('')}
      </div>
    </div>
    <div class="acts"><button class="bk-btn" data-a="menu"><span>Menu</span></button><button class="bk-btn primary" data-a="again"><span>Race again</span>${UI_ICONS.next.replace('<svg', '<svg width="20" height="20"')}</button></div>`;
  root.appendChild(layer);

  // reward motion: numbers tick up, XP bar fills (never blocks input)
  // choreography: hero place (0ms) -> podium rises (150-600ms) -> stats tick (staggered) -> table -> rewards
  layer.querySelectorAll<HTMLElement>('.rs-stat b[data-n]').forEach((b, i) =>
    countUp(b, Number(b.dataset.n), 750, 420 + i * 90, '', b.dataset.d ? 1 : 0),
  );
  countUp(layer.querySelector('.gx') as HTMLElement, xp, 900, 900);
  countUp(layer.querySelector('.gc') as HTMLElement, coins, 900, 1000);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      (layer.querySelector('.xpbar em') as HTMLElement).style.width = `${(prof.xp / need) * 100}%`;
    }),
  );

  const close = () => layer.remove();
  layer.querySelector('[data-a=again]')!.addEventListener('click', () => {
    close();
    onAgain();
  });
  layer.querySelector('[data-a=menu]')!.addEventListener('click', () => {
    close();
    onMenu();
  });
  (layer.querySelector('[data-a=again]') as HTMLElement).focus();
  return close;
}
