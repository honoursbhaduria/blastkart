/**
 * Challenge cards: 3 dailies + 1 weekly, readable in two seconds.
 * Icon, one imperative line, a chunky bar with "3 / 5", the reward on a slanted plate, CLAIM when complete.
 * Used by the landing CHALLENGES sheet and (compact) the daily drop popup.
 */
import './challenges.css';
import { MODE_ICONS, UI_ICONS as I } from './icons';
import { esc } from './dom';
import { coinBurst } from './collection';
import { rewardPop, reducedMotion, uiSfx } from './rewardFx';
import {
  CHALLENGE_BONUS,
  canReroll,
  challengeBonusState,
  challengeResets,
  claimChallengeBonus,
  claimChallenge,
  getChallenges,
  onProfileChange,
  rerollChallenge,
  type ChallengeDef,
  type ChallengeIcon,
  type ChallengeView,
} from './profile';

const solid = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${d}"/></svg>`;
const EXTRA = {
  // crosshair with a cut centre
  ko: solid('M11 1h2v4.1A7 7 0 0 1 18.9 11H23v2h-4.1A7 7 0 0 1 13 18.9V23h-2v-4.1A7 7 0 0 1 5.1 13H1v-2h4.1A7 7 0 0 1 11 5.1zm1 6.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 11h3v2h-3z'),
  // slanted trophy cup
  win: solid('M6 2h13l-1 2h3l-1.4 5.2A4 4 0 0 1 15.9 12l-.5.5A5 5 0 0 1 13 14.6V17h3l-1 3H6l1-3h3v-2.4A6 6 0 0 1 6.2 9.6L5.6 4H3l1-2zm.9 4 .3 3.1A2 2 0 0 0 8 10.4zm11.3 0-.7 3.3a2 2 0 0 0 1-1.2L19 6z'),
  // three-step podium
  podium: solid('M9 4h6v18H9z M2 10h6v12H2z M16 14h6v8h-6z'),
  // looping arrow (matches played)
  play: solid('M4 3.5 20 12 4 20.5z'),
} as const;
/** Two slanted arrows (swap / reroll). */
const SWAP = solid('M7 3h11l-2 3H9.5L8 8.5h3L6.5 14 3 8.5h2.5zM17 21H6l2-3h6.5l1.5-2.5h-3L17.5 10 21 15.5h-2.5z');

export function challengeIcon(icon: ChallengeIcon): string {
  switch (icon) {
    case 'ko':
      return EXTRA.ko;
    case 'win':
      return EXTRA.win;
    case 'podium':
      return EXTRA.podium;
    case 'play':
      return EXTRA.play;
    case 'coin':
      return I.coin;
    default:
      return MODE_ICONS[icon] ?? EXTRA.ko;
  }
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** "14:22:10" (h can exceed 24 for the weekly: "3d 04h"). */
export function fmtReset(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  const d = Math.floor(t / 86400);
  if (d >= 1) return `${d}d ${p(Math.floor((t % 86400) / 3600))}h`;
  return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
}

function cardHtml(c: ChallengeView, i: number, o: { compact: boolean; reroll: boolean; fresh: boolean }) {
  const v = Math.min(c.progress, c.def.target);
  const pct = (v / c.def.target) * 100;
  const state = c.claimed ? 'claimed' : c.done ? 'ready' : '';
  const tag = c.weekly ? `Weekly <b>${fmtReset(challengeResets().weekly)}</b>` : 'Daily';
  const act = c.claimed
    ? `<span class="ch-ok">${I.check}<span>Claimed</span></span>`
    : c.done
      ? `<button class="ch-claim" data-claim="${esc(c.id)}">Claim</button>`
      : '';
  const swap = o.reroll && !c.weekly && !c.done && !c.claimed ? `<button class="ch-swap" data-swap="${esc(c.id)}" title="Swap for another (1 per day)" aria-label="Swap challenge">${SWAP}</button>` : '';
  return `<article class="ch-card ${state} ${c.weekly ? 'weekly' : ''} ${o.fresh ? 'fresh' : ''}" style="--i:${i}" data-id="${esc(c.id)}">
    <div class="ch-top"><span class="ch-ic">${challengeIcon(c.def.icon)}</span><span class="ch-tag">${tag}</span>${swap}</div>
    <h3 class="ch-title">${esc(c.def.title)}</h3>
    <div class="ch-prog"><span class="ch-bar"><i style="width:${pct.toFixed(1)}%"></i></span><b class="ch-num">${fmt(v)}<small> / ${fmt(c.def.target)}</small></b></div>
    <div class="ch-foot"><span class="ch-rw"><span class="ch-coin">${I.coin}<b>${fmt(c.def.reward)}</b></span>${c.def.xp ? `<em>+${fmt(c.def.xp)} XP</em>` : ''}</span>${act}</div>
  </article>`;
}

export interface ChallengeListOpts {
  compact?: boolean;
  /** coins fly here on claim */
  walletEl?: () => Element | null;
  /** wallet hold / release so the counter ticks when the coins land */
  hold?(): void;
  release?(): void;
  /** "Resets in" clock target */
  resetEl?: HTMLElement | null;
  /** total progress strip target */
  totalEl?: HTMLElement | null;
  /** bonus chest block target (opens when all dailies are claimed) */
  bonusEl?: HTMLElement | null;
  /** called after each redraw (badge counts etc.) */
  onDraw?(list: ChallengeView[]): void;
}

/** Flat bonus chest (solid fills). state: '' locked, 'ready' lid ajar with light, 'taken' open and empty. */
function chestSvg(state: string) {
  const lid =
    state === 'taken'
      ? '<g transform="translate(14 -26) rotate(-16 60 40)">'
      : state === 'ready'
        ? '<g transform="translate(0 -8) rotate(-5 20 40)">'
        : '<g>';
  return `<svg viewBox="0 0 120 100" aria-hidden="true">
    <ellipse cx="60" cy="94" rx="50" ry="5" fill="#000" opacity=".45"/>
    ${state ? `<path d="M16 46 L22 38 H98 L104 46 Z" fill="${state === 'ready' ? 'var(--gold, #ffc83d)' : '#0b0d11'}"/>` : ''}
    <rect x="12" y="44" width="96" height="46" rx="6" fill="#2b3340" stroke="#55627a" stroke-width="2"/>
    <rect x="12" y="70" width="96" height="20" fill="#232a35"/>
    <rect x="36" y="44" width="9" height="46" fill="#ff5a14"/><rect x="75" y="44" width="9" height="46" fill="#ff5a14"/>
    <rect x="50" y="56" width="20" height="18" rx="3" fill="#0d1118" stroke="#8592a6" stroke-width="1.5"/>
    ${lid}<path d="M10 30 L18 18 H102 L110 30 Z" fill="#4a5568" stroke="#6d7b91" stroke-width="2" stroke-linejoin="round"/>
    <rect x="8" y="28" width="104" height="18" rx="6" fill="#3a4454" stroke="#6d7b91" stroke-width="2"/>
    <rect x="36" y="28" width="9" height="18" fill="#ff5a14"/><rect x="75" y="28" width="9" height="18" fill="#ff5a14"/></g>
  </svg>`;
}

function bonusHtml() {
  const b = challengeBonusState();
  const state = b.taken ? 'taken' : b.ready ? 'ready' : '';
  const segs = Array.from({ length: b.total }, (_, i) => `<i class="${i < b.claimed ? 'c' : ''}"></i>`).join('');
  const act = b.taken
    ? `<span class="ch-ok">${I.check}<span>Opened</span></span>`
    : b.ready
      ? `<button class="ch-claim" data-bonus>Open</button>`
      : `<span class="ch-bonus-n"><span class="ch-segs">${segs}</span><b>${b.claimed}<small> / ${b.total}</small></b></span>`;
  return `<div class="ch-bonus ${state}">
    <span class="ch-chest">${chestSvg(state)}</span>
    <div class="ch-bonus-m">
      <small>Daily bonus</small>
      <b>${b.taken ? 'Chest opened' : b.ready ? 'Chest unlocked' : 'Clear all dailies'}</b>
      <span class="ch-bonus-rw"><span class="ch-coin">${I.coin}<b>${fmt(CHALLENGE_BONUS.coins)}</b></span><span class="ch-core">${I.core}<b>+${CHALLENGE_BONUS.cores}</b></span></span>
    </div>
    <div class="ch-bonus-a">${act}</div>
  </div>`;
}

/** Renders the live challenge cards into `host` and keeps them in sync with the profile. */
export function mountChallengeList(host: HTMLElement, o: ChallengeListOpts = {}) {
  host.classList.add('ch-list');
  host.classList.toggle('compact', !!o.compact);
  let fresh = '';
  let claiming = false;
  const draw = () => {
    const list = getChallenges();
    const reroll = canReroll();
    host.innerHTML = list.map((c, i) => cardHtml(c, i, { compact: !!o.compact, reroll, fresh: c.id === fresh })).join('');
    if (o.totalEl) {
      const claimed = list.filter((c) => c.claimed).length;
      o.totalEl.innerHTML = `<span class="ch-segs">${list
        .map((c) => `<i class="${c.claimed ? 'c' : c.done ? 'r' : ''}" style="--p:${Math.min(100, (c.progress / c.def.target) * 100).toFixed(0)}%"></i>`)
        .join('')}</span><b>${claimed}<small> / ${list.length}</small></b>`;
    }
    if (o.bonusEl) o.bonusEl.innerHTML = bonusHtml();
    o.onDraw?.(list);
  };
  const tick = () => {
    if (o.resetEl) o.resetEl.textContent = fmtReset(challengeResets().daily);
    const wk = host.querySelector('.ch-card.weekly .ch-tag b');
    if (wk) wk.textContent = fmtReset(challengeResets().weekly);
  };
  host.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    const claim = t.closest<HTMLButtonElement>('[data-claim]');
    const swap = t.closest<HTMLButtonElement>('[data-swap]');
    if (claim && !claiming) {
      e.stopPropagation();
      claiming = true;
      claim.disabled = true;
      const id = claim.dataset.claim!;
      const def = getChallenges().find((c) => c.id === id)?.def as ChallengeDef | undefined;
      const anchor = claim.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.style.cssText = `position:fixed;left:${anchor.left}px;top:${anchor.top}px;width:${anchor.width}px;height:${anchor.height}px;pointer-events:none`;
      document.body.appendChild(ghost);
      o.hold?.();
      fresh = id;
      setTimeout(() => fresh === id && (fresh = ''), 700);
      const got = claimChallenge(id);
      const wEl = o.walletEl?.();
      const pop = got ? rewardPop(ghost, { coins: got, xp: def?.xp }) : Promise.resolve();
      if (got && wEl && !reducedMotion()) {
        await new Promise((r) => setTimeout(r, 380));
        await coinBurst(ghost, wEl, got, { fast: true });
      }
      o.release?.();
      claiming = false;
      void pop.then(() => ghost.remove());
      if (!got) draw();
    } else if (swap) {
      e.stopPropagation();
      const nd = rerollChallenge(swap.dataset.swap!);
      if (nd) {
        uiSfx('item_roll');
        fresh = nd.id;
        setTimeout(() => fresh === nd.id && (fresh = ''), 700);
      }
      draw();
    }
  });
  o.bonusEl?.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-bonus]');
    if (!btn || claiming) return;
    e.stopPropagation();
    claiming = true;
    btn.disabled = true;
    const r = btn.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;pointer-events:none`;
    document.body.appendChild(ghost);
    o.hold?.();
    const got = claimChallengeBonus();
    uiSfx('crate_break');
    const pop = got ? rewardPop(ghost, { coins: got.coins }) : Promise.resolve();
    const wEl = o.walletEl?.();
    if (got && wEl && !reducedMotion()) {
      await new Promise((res) => setTimeout(res, 380));
      await coinBurst(ghost, wEl, got.coins, { fast: true });
    }
    o.release?.();
    claiming = false;
    void pop.then(() => ghost.remove());
    draw();
  });
  draw();
  tick();
  const clock = window.setInterval(tick, 1000);
  const off = onProfileChange(() => draw());
  return {
    draw,
    destroy() {
      clearInterval(clock);
      off();
    },
  };
}
