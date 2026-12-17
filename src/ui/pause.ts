import '../brand/fonts';
import './ui.css';
import './pause.css';
import { isTouchDevice, openTouchEditor, touchForced } from './touch';
import { el, esc, fmtTime } from './dom';
import { bindCopy } from './friends';

/** What the pause screen shows about the running match (Match.pauseInfo()). */
export interface PauseInfo {
  mode: string;
  map: string;
  timeLeft: number;
  online: boolean;
  status: string;
  me: { kills: number; deaths: number; score: number; place: number; of: number; body: string; item: string | null; number: number };
  board: { name: string; kills: number; deaths: number; score: number; me: boolean; color: string }[];
}

export interface PauseOpts {
  onResume: () => void;
  onQuit: () => void;
  onRestart?: () => void;
  info?: () => PauseInfo | null;
  /** private room code (created / joined by code): shown with COPY / LINK like the room lobby. Empty in solo and quick play. */
  room?: string;
  /** quick settings: current values + apply */
  quick?: {
    menuMusic: number;
    matchMusic: number;
    sfx: number;
    /** Mute all */
    muteAll: boolean;
    preset: string;
    /** shadows on (low / high as set) or off */
    shadows: boolean;
    apply: (patch: { menuMusic?: number; matchMusic?: number; sfx?: number; muteAll?: boolean; preset?: 'low' | 'medium' | 'high'; shadows?: boolean }) => void;
  };
}

const CONTROLS: [string, string][] = [
  ['W A S D / Arrows', 'Drive'],
  ['Shift', 'Drift (release on the boost spark)'],
  ['Space', 'Fire weapon'],
  ['M', 'Arena map'],
  ['Esc', 'Pause / resume'],
];

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

/**
 * Pause overlay: drained live scene behind, big slanted PAUSED, a column of large actions on the left
 * (Resume, Settings, Controls, Leave with confirm) and a panel on the right that switches between match
 * info (mode / map / time, your line, mini scoreboard, loadout), quick settings and the controls card.
 * Keyboard: Esc resumes (caller), arrows / Tab move between buttons. Returns close().
 */
export function showPause(o: PauseOpts, root = document.getElementById('ui')!) {
  const info = o.info?.() ?? null;
  const layer = el('div', 'bk-layer bk-pause bk-pz');
  const q = o.quick;
  const room = (o.room ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  layer.innerHTML = `
    <div class="pz-wash"></div>
    <div class="pz-left">
      <div class="pz-title"><span class="k">${info?.online ? 'Match still running' : 'Match on hold'}</span><h2>Paused</h2></div>
      <nav class="pz-nav">
        <button class="pz-b primary" data-a="resume"><span>Resume</span><kbd>Esc</kbd></button>
        ${o.onRestart ? '<button class="pz-b" data-a="restart"><span>Restart</span></button>' : ''}
        ${q ? '<button class="pz-b" data-a="settings" data-tab="settings"><span>Settings</span></button>' : ''}
        <button class="pz-b" data-a="controls" data-tab="controls"><span>Controls</span></button>
        <button class="pz-b danger" data-a="quit"><span>Leave match</span></button>
      </nav>
      ${room ? `<div class="pz-room"><span class="k">Room</span><b>${esc(room)}</b><span class="pz-copies"><button class="pz-copy" type="button" data-copy="code">Copy</button><button class="pz-copy" type="button" data-copy="link" title="Link that opens Join with this code">Link</button></span></div>` : ''}
      ${info?.online ? '<div class="pz-note">Online: the match keeps running while this menu is open.</div>' : ''}
    </div>
    <div class="pz-right">
      <section class="pz-tab on" data-tab="info">${info ? infoHtml(info) : '<div class="pz-empty">No match info</div>'}</section>
      ${q ? `<section class="pz-tab" data-tab="settings">${settingsHtml(q)}</section>` : ''}
      <section class="pz-tab" data-tab="controls">
        <div class="pz-h">Controls</div>
        <div class="pz-keys kb">${CONTROLS.map(([k, v]) => `<kbd>${esc(k)}</kbd><span>${esc(v)}</span>`).join('')}</div>
        <div class="pz-h sm kb">Touch</div>
        <div class="pz-keys tc"><kbd>Left</kbd><span>Stick or arrows: steer, gas, brake</span><kbd>Right</kbd><span>Fire and drift</span></div>
        ${isTouchDevice() || touchForced() ? '<button class="pz-b" data-a="tlayout"><span>Edit touch layout</span></button>' : ''}
      </section>
    </div>`;
  root.appendChild(layer);

  // live scene behind: drained + darkened (one filter on the canvas, removed on close)
  const canvas = (document.querySelector('#game canvas') ?? document.querySelector('canvas')) as HTMLElement | null;
  const prevFilter = canvas?.style.filter ?? '';
  if (canvas) canvas.style.filter = 'saturate(0.25) brightness(0.55)';

  let done = false;
  let timer = 0;
  const close = () => {
    if (done) return;
    done = true;
    window.clearInterval(timer);
    if (canvas) canvas.style.filter = prevFilter;
    layer.remove();
  };
  const act = (fn: () => void) => () => {
    if (done) return;
    close();
    fn();
  };
  const tab = (id: string) => {
    layer.querySelectorAll<HTMLElement>('.pz-tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === id));
    layer.querySelectorAll<HTMLElement>('.pz-b[data-tab]').forEach((b) => b.classList.toggle('sel', b.dataset.tab === id));
  };
  layer.querySelector('[data-a=resume]')!.addEventListener('click', act(o.onResume));
  if (o.onRestart) layer.querySelector('[data-a=restart]')!.addEventListener('click', act(o.onRestart));
  layer.querySelectorAll<HTMLElement>('.pz-b[data-tab]').forEach((b) =>
    b.addEventListener('click', () => tab(b.classList.contains('sel') ? 'info' : b.dataset.tab!)),
  );
  // leave: first press arms, second press confirms
  const quit = layer.querySelector('[data-a=quit]') as HTMLElement;
  let armT = 0;
  quit.addEventListener('click', () => {
    if (quit.classList.contains('arm')) return act(o.onQuit)();
    quit.classList.add('arm');
    quit.querySelector('span')!.textContent = 'Confirm: leave match';
    window.clearTimeout(armT);
    armT = window.setTimeout(() => {
      quit.classList.remove('arm');
      quit.querySelector('span')!.textContent = 'Leave match';
    }, 3000);
  });
  // arrow keys move focus through the buttons
  const btns = [...layer.querySelectorAll<HTMLElement>('.pz-b')];
  layer.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement as HTMLElement);
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault();
      const n = btns.length;
      btns[(i + (e.code === 'ArrowDown' ? 1 : n - 1) + n) % n].focus();
    }
  });
  // quick settings
  if (q) {
    layer.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((r) =>
      r.addEventListener('input', () => {
        const v = Number(r.value) / 100;
        r.closest('.pz-rng')!.querySelector('b')!.textContent = String(r.value);
        const k = r.dataset.k as 'menuMusic' | 'matchMusic' | 'sfx';
        q.apply({ [k]: v });
      }),
    );
    layer.querySelectorAll<HTMLElement>('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        layer.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('on', x === b));
        q.apply({ preset: b.dataset.preset as 'low' | 'medium' | 'high' });
      }),
    );
    layer.querySelectorAll<HTMLElement>('[data-sound]').forEach((b) =>
      b.addEventListener('click', () => {
        layer.querySelectorAll('[data-sound]').forEach((x) => x.classList.toggle('on', x === b));
        q.apply({ muteAll: b.dataset.sound === 'off' });
      }),
    );
    layer.querySelectorAll<HTMLElement>('[data-shadows]').forEach((b) =>
      b.addEventListener('click', () => {
        layer.querySelectorAll('[data-shadows]').forEach((x) => x.classList.toggle('on', x === b));
        q.apply({ shadows: b.dataset.shadows === 'on' });
      }),
    );
  }
  // online: the match keeps running underneath, so the whole card follows it (clock, team score, your place and
  // KOs, standings). Only the clock used to move: the standings stayed frozen at the moment the menu opened and
  // disagreed with the HUD board behind it.
  if (info?.online && o.info) {
    let shown = infoHtml(info);
    timer = window.setInterval(() => {
      const i2 = o.info!();
      const tab = layer.querySelector<HTMLElement>('[data-tab=info]');
      if (!i2 || !tab) return;
      const next = infoHtml(i2);
      if (next === shown) return;
      shown = next;
      tab.innerHTML = next;
    }, 500);
  }
  // room code: COPY = the code, LINK = this page with ?room=CODE (the landing opens Join prefilled from it), as in the lobby
  layer.querySelectorAll<HTMLElement>('.pz-copy').forEach((b) =>
    bindCopy(b, () => (b.dataset.copy === 'link' ? `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}` : room)),
  );
  layer.querySelector('[data-a=tlayout]')?.addEventListener('click', () => openTouchEditor());
  (layer.querySelector('[data-a=resume]') as HTMLElement).focus();
  return close;
}

function infoHtml(i: PauseInfo) {
  const m = i.me;
  const rows = i.board
    .map(
      (r, ix) => `<div class="pz-row${r.me ? ' me' : ''}" style="--c:${r.color}"><span class="p">${ix + 1}</span><span class="n">${esc(r.name)}</span><span class="kd">${r.kills}<em>/</em>${r.deaths}</span><b>${r.score}</b></div>`,
    )
    .join('');
  return `
    <div class="pz-meta">
      <div><span class="k">Mode</span><b>${esc(i.mode)}</b></div>
      <div><span class="k">Arena</span><b>${esc(i.map)}</b></div>
      <div class="pz-time"><span class="k">Time left</span><b>${fmtTime(i.timeLeft)}</b></div>
    </div>
    ${i.status ? `<div class="pz-status">${esc(i.status)}</div>` : ''}
    <div class="pz-me">
      <div class="pl"><b>${ordinal(m.place)}</b><span>of ${m.of}</span></div>
      <div><b>${m.kills}</b><span>KOs</span></div>
      <div><b>${m.deaths}</b><span>Wrecks</span></div>
      <div><b>${m.score}</b><span>Score</span></div>
    </div>
    <div class="pz-h">Standings</div>
    <div class="pz-board"><div class="pz-row hd"><span class="p">#</span><span class="n">Pilot</span><span class="kd">KO/W</span><b>Pts</b></div>${rows}</div>
    <div class="pz-load">
      <div><span class="k">Kart</span><b><i class="no">${String(m.number).padStart(2, '0')}</i>${esc(m.body)}</b></div>
      <div><span class="k">Weapon</span><b>${esc(m.item ?? 'None')}</b></div>
    </div>`;
}

function settingsHtml(q: NonNullable<PauseOpts['quick']>) {
  const rng = (k: string, label: string, v: number) =>
    `<label class="pz-rng"><span class="k">${label}</span><input type="range" min="0" max="100" step="5" value="${Math.round(v * 100)}" data-k="${k}"><b>${Math.round(v * 100)}</b></label>`;
  const p = ['low', 'medium', 'high'];
  return `
    <div class="pz-h">Quick settings</div>
    <div class="pz-h sm">Sound</div>
    <div class="pz-seg">${(['on', 'off'] as const).map((x) => `<button data-sound="${x}" class="${(x === 'off') === q.muteAll ? 'on' : ''}">${x === 'on' ? 'On' : 'Muted'}</button>`).join('')}</div>
    ${rng('matchMusic', 'Match music', q.matchMusic)}
    ${rng('menuMusic', 'Menu music', q.menuMusic)}
    ${rng('sfx', 'Effects', q.sfx)}
    <div class="pz-h sm">Graphics</div>
    <div class="pz-seg">${p.map((x) => `<button data-preset="${x}" class="${q.preset === x ? 'on' : ''}">${x}</button>`).join('')}</div>
    <div class="pz-h sm">Shadows</div>
    <div class="pz-seg">${(['on', 'off'] as const).map((x) => `<button data-shadows="${x}" class="${(x === 'on') === q.shadows ? 'on' : ''}">${x}</button>`).join('')}</div>
    <div class="pz-note">Full options live in Settings on the main menu.</div>`;
}
