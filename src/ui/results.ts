/**
 * Results screen (after the victory animation / placement plate). Winners get a gold title, podium confetti
 * and a bright stinger; everyone else gets a distinct, still satisfying screen (placement / DEFEAT / DRAW).
 *
 *   left : outcome title (1ST / VICTORY / DEFEAT / DRAW), team result banner, your stats line,
 *          rewards (XP bar with level-up burst, coins, challenge progress ticks, new unlocks)
 *   right: podium (top 3 with real kart renders), MVP highlights, full scoreboard (sortable)
 *   foot : MENU / RACE AGAIN (primary) or BACK TO LOBBY (rooms)
 *
 * Count-ups are skippable (click anywhere off the buttons, or Space). Reduced motion: final values at once.
 */
import '../brand/fonts';
import './ui.css';
import './results.css';
import type { Kart } from '../game/kart';
import type { KartStats } from '../game/matchStats';
import type { SfxName } from '../audio/audio';
import { TEAMS } from '../game/modes';
import { el, esc, fmtTime, kartColor } from './dom';
import { rank } from './hud';
import { logoSvg } from '../brand/logo';
import { UI_ICONS } from './icons';
import { getProfile, xpForLevel } from './profile';
import { onThumbReady, requestThumb, thumbKey } from './thumbs3d';
import { gridHelmetSvg } from './intro';

export type ResultOutcome = 'win' | 'place' | 'defeat' | 'draw';

export interface ResultsReward {
  /** xp actually credited (after boosts) */
  xpGained: number;
  levelBefore: number;
  /** xp inside the level before / after the award */
  xpBefore: number;
  levelAfter: number;
  xpAfter: number;
  /** coins paid by level-ups (on top of the match coins) */
  levelCoins: number;
  /** display names of cosmetics unlocked by level-ups */
  unlocks: string[];
  /** daily / weekly challenge rows: progress before -> after this match */
  challenges: { title: string; before: number; after: number; target: number; weekly: boolean }[];
}

export interface ResultsExtra {
  /** Final order if the mode ranks differently from score (team modes etc.). */
  ranked?: Kart[];
  /** Match rewards already granted by the caller. If omitted they are estimated with the same formula main.ts uses. */
  xp?: number;
  coins?: number;
  /** e.g. "Free-For-All · Iron Foundry" */
  subtitle?: string;
  outcome?: ResultOutcome;
  /** team modes: final team score and the winning side (-1 draw) */
  team?: { winner: number; scores: [number, number]; mine: number; forfeit?: boolean } | null;
  /** per-kart match stats (damage, crates, captures, time alive) */
  stats?: (k: Kart) => KartStats | undefined;
  reward?: ResultsReward;
  /** versus room: the primary button goes back to the room lobby */
  lobby?: boolean;
  /** Capture the Core: show captures */
  captures?: boolean;
  sfx?: (name: SfxName, amt?: number) => void;
  /** medals / streak callouts the player earned this match (Match.medalList()) */
  medals?: { id: string; name: string; count: number }[];
}

const ord = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'ST' : n % 10 === 2 && n % 100 !== 12 ? 'ND' : n % 10 === 3 && n % 100 !== 13 ? 'RD' : 'TH');
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmtN = (v: number) => Math.round(v).toLocaleString('en-US');

/** A look-ish record for a kart (Kart.look when present). */
const lookOf = (k: Kart) => (k as Kart & { look?: Kart['look'] }).look;

/** Final standings screen. Returns a close() function. */
export function showResults(
  karts: Kart[],
  playerId: number,
  onAgain: () => void,
  onMenu: () => void,
  root = document.getElementById('ui')!,
  extra: ResultsExtra = {},
) {
  const reduce = reducedMotion();
  const sorted = extra.ranked ?? rank(karts);
  const myPos = sorted.findIndex((k) => k.id === playerId);
  const me = sorted[myPos];
  const place = myPos + 1;
  const st = (k: Kart | undefined): KartStats => (k && extra.stats?.(k)) || { damage: 0, crates: 0, captures: 0, alive: 0 };
  const sfx = (n: SfxName, amt?: number) => {
    try {
      extra.sfx?.(n, amt);
    } catch {
      /* sound is optional */
    }
  };

  // ---- outcome + rewards
  const team = extra.team ?? null;
  const outcome: ResultOutcome =
    extra.outcome ?? (team ? (team.winner < 0 ? 'draw' : team.winner === team.mine ? 'win' : 'defeat') : myPos === 0 ? 'win' : 'place');
  const xp = extra.xp ?? (me ? Math.round((40 + me.kills * 25 + Math.max(0, 4 - myPos) * 15) * getProfile().xpBoost) : 0);
  const coins = extra.coins ?? (me ? 10 + me.kills * 5 + (myPos === 0 ? 50 : myPos > 0 && myPos < 3 ? 20 : 0) : 0);
  const prof = getProfile();
  const rw: ResultsReward = extra.reward ?? {
    xpGained: xp,
    levelBefore: prof.level,
    xpBefore: Math.max(0, prof.xp - xp),
    levelAfter: prof.level,
    xpAfter: prof.xp,
    levelCoins: 0,
    unlocks: [],
    challenges: [],
  };

  const teamName = (t: number) => TEAMS[t]?.name ?? '';
  const teamCol = (t: number) => TEAMS[t]?.color ?? '#9a9890';
  let kicker = '';
  let title = '';
  let titleSub = '';
  if (outcome === 'win') {
    kicker = team ? `Team ${teamName(team.mine)}` : 'Match won';
    title = team ? 'Victory' : '1st';
    titleSub = team ? '' : 'Victory';
  } else if (outcome === 'defeat') {
    kicker = `Team ${teamName(team?.mine ?? 0)}`;
    title = 'Defeat';
  } else if (outcome === 'draw') {
    kicker = 'Dead heat';
    title = 'Draw';
  } else {
    kicker = place > 0 && place <= 3 ? 'Podium finish' : 'Match over';
    title = `${place}${ord(place).toLowerCase()}`;
    titleSub = `of ${sorted.length}`;
  }
  const teamBanner = team
    ? `<div class="rs3-team">
        <span class="t0" style="--tc:${teamCol(0)}"><b>${teamName(0)}</b><em>${team.scores[0]}</em></span>
        <i>${team.winner < 0 ? 'Draw' : `${teamName(team.winner)} wins${team.forfeit ? ' (forfeit)' : ''}`}</i>
        <span class="t1" style="--tc:${teamCol(1)}"><em>${team.scores[1]}</em><b>${teamName(1)}</b></span>
      </div>`
    : '';

  // ---- your stats line
  const ms = st(me);
  const cells: [string, number, (v: number) => string][] = [
    ['KOs', me?.kills ?? 0, (v) => fmtN(v)],
    ['Damage', Math.round(ms.damage), (v) => fmtN(v)],
    ['Coins', coins, (v) => `+${fmtN(v)}`],
    ['Crates', ms.crates, (v) => fmtN(v)],
    ['Time alive', Math.round(ms.alive), (v) => fmtTime(v)],
  ];
  if (extra.captures) cells.splice(4, 0, ['Captures', ms.captures, (v) => fmtN(v)]);

  // ---- MVP highlights
  const best = (score: (k: Kart) => number) => {
    let b: Kart | null = null;
    let bv = 0;
    for (const k of sorted) {
      const v = score(k);
      if (v > bv) {
        bv = v;
        b = k;
      }
    }
    return b ? { k: b, v: bv } : null;
  };
  const mvps: { tag: string; k: Kart; v: string }[] = [];
  const mk = best((k) => k.kills);
  if (mk) mvps.push({ tag: 'Most KOs', k: mk.k, v: `${mk.v} KO` });
  const md = best((k) => st(k).damage);
  if (md) mvps.push({ tag: 'Most damage', k: md.k, v: `${fmtN(md.v)} DMG` });
  if (extra.captures) {
    const mc = best((k) => st(k).captures);
    if (mc) mvps.push({ tag: 'Core runner', k: mc.k, v: `${mc.v} CAP` });
  }
  if (mvps.length < 3) {
    const ma = best((k) => st(k).alive);
    if (ma) mvps.push({ tag: 'Survivor', k: ma.k, v: fmtTime(ma.v) });
  }

  // ---- podium (real kart renders when cached / ready, helmet plate until then)
  const podKey = (k: Kart) => {
    const l = lookOf(k);
    return l ? thumbKey('results:podium', l, 'kart') : '';
  };
  const pod = (i: number) => {
    const k = sorted[i];
    if (!k) return '<div class="rs3-pod empty"></div>';
    const l = lookOf(k);
    const key = podKey(k);
    const url = l && key ? requestThumb(key, l, 'kart') : null;
    const tm = (k as Kart & { team?: number }).team;
    return `<div class="rs3-pod p${i + 1}${k.id === playerId ? ' me' : ''}" style="--kc:${kartColor(k)};${typeof tm === 'number' && tm >= 0 ? `--tc:${teamCol(tm)}` : ''}">
      <div class="rs3-kart" data-key="${esc(key)}">${url ? `<img alt="" src="${url}" draggable="false">` : l ? `<span class="rs3-helm">${gridHelmetSvg(l.helmet, l.paint)}</span>` : ''}</div>
      <div class="rs3-step"><b>${i + 1}</b><div class="who"><span class="nm">${esc(k.name)}${k.id === playerId ? '<em>You</em>' : ''}</span><span class="sc">${k.score} PTS · ${k.kills} KO</span></div></div>
    </div>`;
  };

  // ---- scoreboard
  type Col = 'pos' | 'score' | 'ko' | 'dmg' | 'wrecked';
  const row = (k: Kart, pos: number) => {
    const s = st(k);
    const tm = (k as Kart & { team?: number }).team;
    return `<div class="rs3-tr${k.id === playerId ? ' me' : ''}" data-pos="${pos}" data-score="${k.score}" data-ko="${k.kills}" data-dmg="${Math.round(s.damage)}" data-wrecked="${k.deaths}">
      <span class="pos">${pos}</span>
      <span class="c" style="background:${typeof tm === 'number' && tm >= 0 ? teamCol(tm) : kartColor(k)}"></span>
      <span class="nm">${esc(k.name)}${k.id === playerId ? ' <em>You</em>' : k.isBot ? ' <em class="bot">Bot</em>' : k.leftMatch ? ' <em class="bot">Left</em>' : k.netAway ? ' <em class="bot">Offline</em>' : ''}</span>
      <span>${k.kills}</span><span>${fmtN(s.damage)}</span><span>${k.deaths}</span><span class="sc">${k.score}</span></div>`;
  };

  const ch = rw.challenges.slice(0, 3);
  const layer = el('div', `bk-layer rs3 o-${outcome}${reduce ? ' rs3-rm' : ''}`);
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-label', 'Match results');
  layer.innerHTML = `
    <i class="rs3-bg"></i>
    <header class="rs3-top">${logoSvg({ width: 180 })}<span class="rs3-sub">${esc(extra.subtitle ?? 'Final standings')}</span><span class="rs3-skip">Click to skip</span></header>
    <div class="rs3-main">
      <section class="rs3-left">
        <div class="rs3-hero">
          <div class="rs3-kick"><i></i><span>${esc(kicker)}</span></div>
          <h1 class="rs3-title"><span>${esc(title)}</span>${titleSub ? `<small>${esc(titleSub)}</small>` : ''}</h1>
          ${teamBanner}
        </div>
        <div class="rs3-stats">${cells.map(([l, v], i) => `<div class="rs3-stat" style="--i:${i}"><small>${l}</small><b data-i="${i}">${cells[i][2](reduce ? v : 0)}</b></div>`).join('')}</div>
        ${extra.medals?.length ? `<div class="rs3-medals"><small>Medals</small>${extra.medals.slice(0, 6).map((md, i) => `<span style="--i:${i}"${md.id.startsWith('streak_') ? ' class="streak"' : ''}>${esc(md.name)}${md.count > 1 ? `<em>x${md.count}</em>` : ''}</span>`).join('')}</div>` : ''}
        <div class="rs3-rew">
          <div class="rs3-lvl">
            <span class="lv"><small>Level</small><b class="lvn">${rw.levelBefore}</b></span>
            <div class="rs3-xp"><div class="bar"><u></u></div><span class="xpt"><b class="xpg">+0</b> XP</span><span class="xpn"></span></div>
            <span class="rs3-coins">${UI_ICONS.coin}<b class="cg">+0</b></span>
          </div>
          <div class="rs3-burst" aria-hidden="true">Level up</div>
          ${ch.length ? `<ul class="rs3-ch">${ch.map((c, i) => `<li data-i="${i}"><span class="t">${esc(c.title)}${c.weekly ? '<em>Weekly</em>' : ''}</span><span class="p"><b class="pv">${Math.min(c.before, c.target)}</b>/${c.target}</span><i class="ok">✓</i></li>`).join('')}</ul>` : ''}
          ${rw.unlocks.length || rw.levelCoins ? `<div class="rs3-unl"><small>Unlocked</small>${rw.unlocks.map((u) => `<span>${esc(u)}</span>`).join('')}${rw.levelCoins ? `<span class="coin">${UI_ICONS.coin}+${fmtN(rw.levelCoins)} level bonus</span>` : ''}</div>` : ''}
        </div>
      </section>
      <section class="rs3-right">
        <div class="rs3-podium">${pod(1)}${pod(0)}${pod(2)}<div class="rs3-confetti" aria-hidden="true"></div></div>
        <div class="rs3-mvp">${mvps
          .slice(0, 3)
          .map((m) => `<div class="${m.k.id === playerId ? 'me' : ''}"><small>${m.tag}</small><b>${esc(m.k.name)}</b><em>${m.v}</em></div>`)
          .join('')}</div>
        <div class="rs3-table">
          <div class="rs3-tr th"><button data-sort="pos" class="on">Pos</button><span></span><span>Pilot</span><button data-sort="ko">KO</button><button data-sort="dmg">Dmg</button><button data-sort="wrecked">Wrecked</button><button data-sort="score">Score</button></div>
          <div class="rs3-rows">${sorted.map((k, i) => row(k, i + 1)).join('')}</div>
        </div>
      </section>
    </div>
    <footer class="rs3-acts">
      <button class="bk-btn" data-a="menu"><span>Menu</span></button>
      <button class="bk-btn primary" data-a="again"><span>${extra.lobby ? 'Back to lobby' : 'Race again'}</span>${UI_ICONS.next.replace('<svg', '<svg width="20" height="20"')}</button>
    </footer>`;
  root.appendChild(layer);
  const q = <T extends HTMLElement = HTMLElement>(s: string) => layer.querySelector(s) as T;

  // live kart renders landing after open
  const offThumb = onThumbReady((key, url) => {
    layer.querySelectorAll<HTMLElement>('.rs3-kart').forEach((d) => {
      if (d.dataset.key === key) d.innerHTML = `<img alt="" src="${url}" draggable="false">`;
    });
  });

  // confetti over the 1st step (big burst when it is you)
  if (!reduce && sorted[0]) {
    const box = q('.rs3-confetti');
    const n = outcome === 'win' ? 70 : 26;
    const cols = ['#ffc83d', '#f2efe8', kartColor(sorted[0]), team && team.winner >= 0 ? teamCol(team.winner) : '#ff5a14', '#36e08a'];
    let html = '';
    for (let i = 0; i < n; i++) {
      const x = 36 + Math.random() * 28 + (Math.random() - 0.5) * (outcome === 'win' ? 60 : 20);
      html += `<i style="left:${x.toFixed(1)}%;background:${cols[i % cols.length]};--d:${(Math.random() * 700).toFixed(0)}ms;--t:${(1600 + Math.random() * 1400).toFixed(0)}ms;--x:${((Math.random() - 0.5) * 16).toFixed(1)}em;--r:${(Math.random() * 900 - 450).toFixed(0)}deg;--w:${(0.35 + Math.random() * 0.4).toFixed(2)}em"></i>`;
    }
    box.innerHTML = html;
  }

  // ---- choreography (all skippable)
  const timers: number[] = [];
  const rafs = new Set<number>();
  const finishers: (() => void)[] = [];
  let skipped = false;
  let lastTick = 0;
  const tick = () => {
    const now = performance.now();
    if (now - lastTick > 70) {
      lastTick = now;
      sfx('count_tick');
    }
  };
  const later = (ms: number, f: () => void) => {
    if (reduce || skipped) return f();
    timers.push(window.setTimeout(f, ms));
  };
  /** eased count from a to b into node; registers a finisher so a skip lands the final value */
  const count = (node: HTMLElement, a: number, b: number, fmt: (v: number) => string, ms: number, delay: number, sound = true, onDone?: () => void) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      node.textContent = fmt(b);
      node.classList.add('done');
      onDone?.();
    };
    finishers.push(end);
    if (reduce || skipped || a === b) {
      later(delay, end);
      return;
    }
    later(delay, () => {
      const t0 = performance.now();
      const step = (now: number) => {
        if (done) return;
        const k = Math.min(1, (now - t0) / ms);
        const v = a + (b - a) * (1 - Math.pow(1 - k, 3));
        const txt = fmt(v);
        if (node.textContent !== txt) {
          node.textContent = txt;
          if (sound) tick();
        }
        if (k < 1) {
          const id = requestAnimationFrame(step);
          rafs.add(id);
        } else end();
      };
      rafs.add(requestAnimationFrame(step));
    });
  };

  // stats line
  layer.querySelectorAll<HTMLElement>('.rs3-stat b').forEach((b, i) => count(b, 0, cells[i][1], cells[i][2], 650, 500 + i * 110));

  // XP: fill to the top of each level crossed (burst + chime), then into the new level
  const bar = q('.rs3-xp .bar u');
  const lvn = q('.lvn');
  const xpn = q('.xpn');
  const setBar = (lv: number, x: number, animate: boolean) => {
    const need = xpForLevel(lv);
    bar.style.transition = animate && !reduce && !skipped ? '' : 'none';
    bar.style.transform = `scaleX(${Math.max(0, Math.min(1, x / need)).toFixed(4)})`;
    xpn.textContent = `${fmtN(x)} / ${fmtN(need)}`;
  };
  setBar(rw.levelBefore, rw.xpBefore, false);
  const burst = (lv: number) => {
    lvn.textContent = String(lv);
    q('.rs3-lvl').classList.remove('up');
    void q('.rs3-lvl').offsetWidth;
    q('.rs3-lvl').classList.add('up');
    layer.classList.add('levelled');
    if (!skipped) sfx('level_up');
  };
  const XP_AT = 1300;
  count(q('.xpg'), 0, rw.xpGained, (v) => `+${fmtN(v)}`, 900, XP_AT);
  count(q('.cg'), 0, coins + rw.levelCoins, (v) => `+${fmtN(v)}`, 900, XP_AT + 150, false);
  const ups = Math.max(0, rw.levelAfter - rw.levelBefore);
  finishers.push(() => {
    lvn.textContent = String(rw.levelAfter);
    if (ups) layer.classList.add('levelled');
    setBar(rw.levelAfter, rw.xpAfter, false);
  });
  {
    let t = XP_AT + 100;
    for (let i = 0; i < ups; i++) {
      const lv = rw.levelBefore + i;
      later(t, () => setBar(lv, xpForLevel(lv), true));
      t += 650;
      later(t, () => {
        burst(lv + 1);
        setBar(lv + 1, 0, false);
      });
      t += 380;
    }
    later(t, () => setBar(rw.levelAfter, rw.xpAfter, true));
  }

  // challenge ticks
  ch.forEach((c, i) => {
    const li = layer.querySelector<HTMLElement>(`.rs3-ch li[data-i="${i}"]`)!;
    if (c.before >= c.target) li.classList.add('done');
    count(li.querySelector('.pv') as HTMLElement, Math.min(c.before, c.target), Math.min(c.after, c.target), (v) => String(Math.floor(v)), 500, XP_AT + 900 + i * 260, true, () => {
      if (c.after >= c.target) li.classList.add('done');
      if (c.after > c.before) li.classList.add('moved');
    });
  });

  // stinger once the layer is up
  later(120, () => sfx('results_stinger', outcome === 'win' || (outcome === 'place' && place <= 3) ? 1 : 0));

  const skip = () => {
    if (skipped) return;
    skipped = true;
    timers.forEach((t) => clearTimeout(t));
    rafs.forEach((r) => cancelAnimationFrame(r));
    finishers.forEach((f) => f());
    layer.classList.add('skipped');
  };
  later(XP_AT + 900 + ch.length * 260 + 700, () => layer.classList.add('skipped'));
  layer.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    skip();
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'Space' && !skipped) {
      e.preventDefault();
      skip();
    }
  };
  window.addEventListener('keydown', onKey);

  // sortable scoreboard
  let sortBy: Col = 'pos';
  let desc = false;
  const rowsBox = q('.rs3-rows');
  layer.querySelectorAll<HTMLButtonElement>('[data-sort]').forEach((b) =>
    b.addEventListener('click', () => {
      const c = b.dataset.sort as Col;
      if (c === sortBy) desc = !desc;
      else {
        sortBy = c;
        desc = c !== 'pos' && c !== 'wrecked';
      }
      layer.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('on', x === b));
      const list = [...rowsBox.children] as HTMLElement[];
      list.sort((x, y) => {
        const d = Number(x.dataset[sortBy]) - Number(y.dataset[sortBy]);
        return (desc ? -d : d) || Number(x.dataset.pos) - Number(y.dataset.pos);
      });
      list.forEach((r) => rowsBox.appendChild(r));
      sfx('ui_click');
    }),
  );

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    skip();
    offThumb();
    window.removeEventListener('keydown', onKey);
    layer.classList.add('leaving');
    setTimeout(() => layer.remove(), reduce ? 0 : 180);
  };
  q('[data-a=again]').addEventListener('click', () => {
    close();
    onAgain();
  });
  q('[data-a=menu]').addEventListener('click', () => {
    close();
    onMenu();
  });
  q<HTMLButtonElement>('[data-a=again]').focus({ preventScroll: true });
  return close;
}
