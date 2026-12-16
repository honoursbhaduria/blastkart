/**
 * In-match "challenge complete" callout (the unified centre-top banner from notify.ts).
 * Live for KO challenges (window 'bka:player-ko' from match.ts), and at the final whistle for the rest.
 * Each challenge toasts once per match.
 */
import { UI_ICONS as I } from './icons';
import { previewChallenges, type ChallengeDef } from './profile';
import { challengeIcon } from './challenges';
import { callout } from './notify';

const shown = new WeakMap<object, Set<string>>();

function seen(match: object) {
  let s = shown.get(match);
  if (!s) shown.set(match, (s = new Set()));
  return s;
}

/** one unified in-match callout per challenge (src/ui/notify.ts), staggered so they read one by one */
function show(d: ChallengeDef, i: number) {
  setTimeout(
    () => callout(d.title, { tone: 'good', eyebrow: 'Challenge complete', icon: challengeIcon(d.icon), value: d.reward.toLocaleString('en-US'), valueIcon: I.coin, duration: 2800, sfx: 'pickup' }),
    i * 700,
  );
}

/** Toast these challenges (once per match). */
export function toastChallenges(match: object, defs: ChallengeDef[]) {
  const s = seen(match);
  let i = 0;
  for (const d of defs) {
    if (s.has(d.id)) continue;
    s.add(d.id);
    show(d, i++);
  }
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
