/**
 * In-match "challenge complete" toast: a small slanted plate that slides in under the top HUD.
 * Live for KO challenges (window 'bka:player-ko' from match.ts), and at the final whistle for the rest.
 * Each challenge toasts once per match.
 */
import './challengeToast.css';
import { UI_ICONS as I } from './icons';
import { esc } from './dom';
import { previewChallenges, type ChallengeDef } from './profile';
import { challengeIcon } from './challenges';
import { uiSfx } from './rewardFx';

const shown = new WeakMap<object, Set<string>>();
const queue: ChallengeDef[] = [];
let busy = false;

function seen(match: object) {
  let s = shown.get(match);
  if (!s) shown.set(match, (s = new Set()));
  return s;
}

function next() {
  const d = queue.shift();
  if (!d) {
    busy = false;
    return;
  }
  busy = true;
  const t = document.createElement('div');
  t.className = 'cht';
  t.setAttribute('role', 'status');
  t.innerHTML = `<span class="cht-ic">${challengeIcon(d.icon)}<i>${I.check}</i></span><span class="cht-txt"><small>Challenge complete</small><b>${esc(d.title)}</b></span><span class="cht-rw">${I.coin}<b>${d.reward.toLocaleString('en-US')}</b></span>`;
  document.body.appendChild(t);
  uiSfx('pickup');
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const a = t.animate(
    reduce
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }]
      : [
          { transform: 'translate(-50%, -24px) scale(.9)', opacity: 0 },
          { transform: 'translate(-50%, 4px) scale(1.04)', opacity: 1, offset: 0.07 },
          { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.11 },
          { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.9 },
          { transform: 'translate(-50%, -16px) scale(.96)', opacity: 0 },
        ],
    { duration: 2800, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' },
  );
  a.finished.then(
    () => (t.remove(), next()),
    () => (t.remove(), next()),
  );
}

/** Toast these challenges (once per match). */
export function toastChallenges(match: object, defs: ChallengeDef[]) {
  const s = seen(match);
  for (const d of defs) {
    if (s.has(d.id)) continue;
    s.add(d.id);
    queue.push(d);
  }
  if (!busy) next();
}

/** Live KO check: the kill counter crossed a KO challenge target. */
window.addEventListener('bka:player-ko', (e) => {
  const d = (e as CustomEvent<{ match: object; kills: number; mode: string }>).detail;
  if (!d?.match) return;
  try {
    // position -1: placement-based challenges never count mid-match
    const hit = previewChallenges({ mode: d.mode, position: -1, kills: d.kills }).filter((c) => c.icon === 'ko');
    if (hit.length) toastChallenges(d.match, hit);
  } catch {
    /* never break the match */
  }
});
