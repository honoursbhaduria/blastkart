/**
 * Team waiting lobby (Team Battle / Capture the Core, before the match is built): a starting grid.
 *   backdrop: the arena render full-bleed, blurred + darkened, solid mode-colour wash
 *   top:    slanted title block (mode emblem, mode, map, length) | room code number plate (COPY / LINK) online
 *   main:   BLAZE grid | start lights over a huge "3 VS 5" + status | ION grid. Each seat is a slanted grid card:
 *           grid slot, 3D helmet render, name, kart body, number plate, status lamp (READY / WAITING / BOT).
 *           Open seats are dim boxes ("OPEN", host: + BOT). Cards drop in with a thud; READY flips green + pulse.
 *   foot:   LEAVE | NvN (solo) | hint | FILL WITH BOTS | SWITCH SIDE | START (host) | READY UP
 * Columns grow and shrink with the line-up (up to 8 a side, uneven sides allowed: 1v2, 2v4, 3v5 ...).
 *
 * SOLO (default): the local player holds BLAZE slot 0, bots take the other slots one by one and ready up. The
 * header picks 1V1..8V8; the +/- on each column adds or drops a bot for uneven sides. When every slot is ready the
 * start lights run, lights out -> onReady().
 *
 *   const lobby = openTeamLobby(document.body, { teamSize: 4, playerName, playerLook, mapId,
 *     onReady: () => { lobby.close(); go(); }, onLeave: () => { lobby.close(); back(); } });
 *
 * ONLINE (versus room): pass `online` and feed every server room update to lobby.setRoom(room, myId). The server
 * runs the lights (phase 'countdown'); the caller resolves on the server's 'playing' phase (onReady is not called).
 * Host: FILL WITH BOTS (every open seat up to the room size, both sides), "+ BOT" on an open seat, remove on a bot
 * row. Bot rows carry a BOT tag instead of the READY tick (bots are always ready).
 */
import './lobby.css';
import { MODES } from '../game/modes';
import { MAX_TEAM_SIZE } from '../game/modes/common';
import { MAPS } from '../game/maps';
import { HELMETS, PAINTS } from '../settings';
import { mapImage } from './mapThumbs';
import { MODE_ICONS } from './icons';
import { esc } from './dom';
import { QUICK_CHAT, type QuickChatId, type RoomInfo } from '../net/protocol';
import type { KartLook } from '../game/kart';
import { BODIES } from '../game/cosmetics';
import { onThumbReady, requestThumb, thumbKey } from './thumbs3d';
import { LobbyGrid3D } from './lobbyGrid3d';

/** Same pool as src/game/match.ts BOT_NAMES (not exported there). */
const BOT_NAMES = [
  'Vortex', 'Rook', 'Kestrel', 'Blitz', 'Nova', 'Havoc', 'Sable', 'Torque', 'Jinx', 'Ronin', 'Piston', 'Mako',
  'Cinder', 'Wraith', 'Gauge', 'Ember',
];
const TEAM_NAMES = ['BLAZE', 'ION'] as const;
const MAX_SIZE = MAX_TEAM_SIZE;
/** row enter / leave animation, keep in sync with lobby.css */
const ROW_MS = 160;

/** quick chat lines (ids from protocol QUICK_CHAT); the last four are icon-only expressions */
const QC_TEXT: Record<QuickChatId, string> = {
  ready: 'Ready!', wait: 'Wait for me', go: 'Go go go!', need1: 'Need 1 more', fill: 'Fill with bots?',
  team: 'Team up', gg: 'GG', nice: 'Nice!', brb: 'Back in a sec', host: "Who's hosting?",
  thumbs: 'Thumbs up', laugh: 'Ha', fire: 'On fire', salute: 'Salute',
};
const QC_ICON: Partial<Record<QuickChatId, string>> = {
  thumbs: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 9h3v8H3zM7.5 16.5V9l3.4-5.6c.4-.7 1.6-.5 1.6.4V8h3.6c.9 0 1.6.9 1.3 1.8l-1.9 5.6c-.2.7-.8 1.1-1.5 1.1z" fill="currentColor"/></svg>',
  laugh: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 8.2l1.6-1M14 8.2l-1.6-1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M5.8 11h8.4a4.2 4.2 0 0 1-8.4 0z" fill="currentColor"/></svg>',
  fire: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2c.6 3-2.8 4.3-2.8 7.4 0 .9.4 1.6 1 2.1-.1-1.6.9-2.6 1.8-3.3.2 1.8 2.6 2.5 2.6 4.6 0 1.6-1.2 2.8-2.6 2.8 3.2 0 5.5-2.3 5.5-5.4C15.5 6.4 11.8 4.4 10 2z" fill="currentColor"/><path d="M6.2 9.8C5.1 10.9 4.5 12.2 4.5 13.6 4.5 16.6 7 18 10 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  salute: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 11.5L11 4l2.2 2.2-5.4 5.4 6.2-.6 1.3 1.6-8.6 4.9z" fill="currentColor"/><path d="M13.6 3.4l2.8 2.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const QC_PHRASES = QUICK_CHAT.filter((q) => !QC_ICON[q]);
const QC_ICONS = QUICK_CHAT.filter((q) => QC_ICON[q]);
/** what a bot might say back */
const QC_REPLY: Partial<Record<QuickChatId, QuickChatId[]>> = {
  ready: ['ready', 'go', 'thumbs'], wait: ['thumbs', 'salute'], go: ['go', 'fire'], need1: ['thumbs'], fill: ['thumbs', 'go'],
  team: ['team', 'salute'], gg: ['gg', 'salute'], nice: ['laugh', 'thumbs'], brb: ['thumbs'], host: ['salute'],
  thumbs: ['thumbs'], laugh: ['laugh'], fire: ['fire', 'go'], salute: ['salute'],
};

const ICON = {
  tick: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  move: (dir: 1 | -1) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${dir > 0 ? 'M3 8h9M8.5 4.5L12 8l-3.5 3.5' : 'M13 8H4M7.5 4.5L4 8l3.5 3.5'}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  kick: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  back: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

export interface LobbySlot {
  name: string;
  /** kart paint, #hex */
  color: string;
  ready: boolean;
  number?: number;
  /** helmet colour, #hex (the row's dot) */
  helmet?: string;
}

export interface OnlineLobbyHooks {
  /** room code shown big in the header */
  code: string;
  setReady(ready: boolean): void;
  switchTeam(team: 0 | 1): void;
  /** host only */
  movePlayer(id: number, team: 0 | 1): void;
  /** host only */
  start(): void;
  /** host only: remove a player from the room */
  kick?(id: number): void;
  /** host only: one bot on that side */
  addBot?(team: 0 | 1): void;
  /** host only: bots into every open seat up to the room size */
  fillBots?(): void;
  /** host only: drop a bot */
  removeBot?(id: number): void;
  /** weapons in this room's crates: host edits, guests view */
  weapons?(): void;
  /** short summary for the WEAPONS button ("All weapons", "9/13") */
  weaponsLabel?(): string;
  /** quick chat line to the room (`as`: host speaking for one of its bots) */
  chat?(q: QuickChatId, as?: number): void;
}

export interface TeamLobbyOpts {
  /** players per side, 1..8 (solo: allies incl. you; `enemySize` for uneven sides) */
  teamSize: number;
  /** solo: ION side size (default teamSize) */
  enemySize?: number;
  playerName: string;
  playerLook: { paint: string; number?: number; helmet?: string; look?: KartLook };
  /** live 3D starting grid behind the cards (callers pass false in Lite mode / shadows off: static image) */
  scene3d?: boolean;
  /** one-shot UI sounds (join thud, ready, start lights) */
  sfx?(name: 'mount_click' | 'item_slot' | 'countdown_beep' | 'countdown_go' | 'ui_click' | 'boost_kick'): void;
  mapId: string;
  /** mode id for the header (default 'team') */
  modeId?: string;
  /** match length in seconds (header) */
  duration?: number;
  onReady(): void;
  onLeave(): void;
  /** fill empty slots with bots (default true; forced off online) */
  bots?: boolean;
  /** player auto-readies after this many ms (default 4000 with bots, 0 = never) */
  autoReadyMs?: number;
  /** if given, the team-size plate becomes a selector (symmetric NvN picks) */
  onTeamSize?(n: number): void;
  /** solo: called whenever the sides change (allies incl. you, enemies) */
  onSides?(allies: number, enemies: number): void;
  /** online versus room */
  online?: OnlineLobbyHooks;
}

export interface TeamLobby {
  close(): void;
  /** solo: fill / update / empty (null) a slot. Team 0 = BLAZE, 1 = ION. Slot 0 of BLAZE is the local player. */
  setSlot(team: 0 | 1, index: number, slot: Partial<LobbySlot> | null): void;
  setMap(mapId: string): void;
  /** online: apply the server's room state */
  setRoom(room: RoomInfo, myId: number): void;
  /** online: a quick chat line arrived from player / bot `from` */
  chat(from: number, q: string): void;
  /** every filled non-player slot, so the match can field exactly this line-up */
  roster(): { team: 0 | 1; name: string; color: string; number?: number }[];
}

type Slot = (LobbySlot & { you?: boolean; host?: boolean; id?: number; joining?: boolean; key?: string; bot?: boolean; look?: KartLook; body?: number }) | null;

const lookOf = (s: NonNullable<Slot>): KartLook => s.look ?? { body: s.body ?? 0, paint: s.color, helmet: s.helmet ?? '#f5f6f8', number: s.number ?? 7 };
const bodyName = (s: NonNullable<Slot>) => (BODIES[lookOf(s).body] ?? BODIES[0]).name;

const shuffle = <T>(a: T[]) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const clampSize = (n: number) => Math.max(1, Math.min(MAX_SIZE, Math.round(n) || 1));
let botKeySeq = 0;
const slotKey = (s: NonNullable<Slot>) => (s.id != null ? `p${s.id}` : (s.key ??= `b${++botKeySeq}`));

export function openTeamLobby(root: HTMLElement, o: TeamLobbyOpts): TeamLobby {
  const online = o.online ?? null;
  const useBots = !online && (o.bots ?? true);
  const autoReadyMs = online ? 0 : (o.autoReadyMs ?? (useBots ? 4000 : 0));
  /** solo: slot count per side */
  let sizes: [number, number] = [clampSize(o.teamSize), clampSize(o.enemySize ?? o.teamSize)];
  let mapId = o.mapId;
  let modeId = o.modeId ?? 'team';
  let duration = o.duration ?? 0;
  let slots: Slot[][] = [[], []];
  let timers: number[] = [];
  let cdTimers: number[] = [];
  let counting = false;
  let closed = false;
  /** helmet thumbnails this lobby asked for (re-render when one lands) */
  const wantThumbs = new Set<string>();
  /** last seen ready flag per seat key: a fresh READY flips the card green with a pulse */
  const wasReady = new Map<string, boolean>();
  let firstPaint = true;
  /** online state */
  let room: RoomInfo | null = null;
  let myId = 0;
  const modeName = () => MODES.find((m) => m.id === modeId)?.name ?? 'Team Battle';
  const mapName = () => (mapId === 'random' ? 'Random arena' : (MAPS.find((m) => m.id === mapId)?.name ?? mapId));

  const el = document.createElement('div');
  el.className = `tlb${online ? ' online' : ''}`;
  el.innerHTML = `
    <div class="tlb-bg" aria-hidden="true"><img class="tlb-bg-img" alt="" decoding="async" draggable="false"></div>
    <header class="tlb-top">
      <div class="tlb-title"><span class="tlb-mode-ic"></span><div><h1></h1><p class="tlb-meta"></p></div></div>
      ${
        online
          ? `<div class="tlb-code"><small>ROOM</small><b>${esc(online.code)}</b><span class="tlb-copies"><button class="tlb-copy" type="button" data-copy="code">COPY</button><button class="tlb-copy" type="button" data-copy="link" title="Link that opens Join with this code">LINK</button></span></div>`
          : ''
      }
    </header>
    <main class="tlb-main">
      <section class="tlb-team t0"><header><b>${TEAM_NAMES[0]}</b><span class="tlb-adj" data-t="0"></span><span class="tlb-count"></span></header><ol class="tlb-slots"></ol></section>
      <section class="tlb-mid">
        <div class="tlb-gantry">${'<span class="tlb-pod"><i></i></span>'.repeat(5)}</div>
        <div class="tlb-score"><b class="c0">0</b><span>VS</span><b class="c1">0</b></div>
        <div class="tlb-cd" aria-live="polite"></div>
        <div class="tlb-status"><i></i><span></span></div>
      </section>
      <section class="tlb-team t1"><header><b>${TEAM_NAMES[1]}</b><span class="tlb-adj" data-t="1"></span><span class="tlb-count"></span></header><ol class="tlb-slots"></ol></section>
    </main>
    <footer class="tlb-foot">
      <button class="tlb-leave" type="button" title="Leave (Esc)">${ICON.back}<span>LEAVE</span><kbd>ESC</kbd></button>
      <div class="qc-wrap">
        <button class="qc-toggle" type="button" title="Quick chat (C)" aria-expanded="false"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4h14v9H8l-4 3v-3H3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>CHAT</span><kbd>C</kbd><i class="qc-dot"></i></button>
        <span class="qc-last"></span>
        <div class="tlb-chat" hidden>
          <ol class="qc-feed" aria-live="polite"></ol>
          <div class="qc-pick">${QC_PHRASES.map((q, i) => `<button type="button" data-q="${q}">${i < 8 ? `<kbd>${i + 1}</kbd>` : ''}<span>${esc(QC_TEXT[q])}</span></button>`).join('')}</div>
          <div class="qc-ico">${QC_ICONS.map((q) => `<button type="button" data-q="${q}" title="${esc(QC_TEXT[q])}">${QC_ICON[q]}</button>`).join('')}</div>
        </div>
      </div>
      ${online ? '' : '<div class="tlb-size"></div>'}
      <p class="tlb-hint"></p>
      ${online?.weapons ? '<button class="tlb-weapons" type="button"><span>WEAPONS</span><em></em><kbd>W</kbd></button>' : ''}
      ${online ? '<button class="tlb-fill" type="button" hidden><span>FILL WITH BOTS</span><kbd>B</kbd></button>' : ''}
      ${online ? '<button class="tlb-switch" type="button"><span>SWITCH SIDE</span><kbd>TAB</kbd></button>' : ''}
      ${online ? '<button class="tlb-start" type="button" hidden><span>START</span><kbd>S</kbd></button>' : ''}
      <button class="tlb-ready" type="button"><span>READY UP</span>${ICON.tick}<kbd>ENTER</kbd></button>
    </footer>`;
  root.appendChild(el);
  let grid3d: LobbyGrid3D | null = null;
  if (o.scene3d) {
    try {
      grid3d = new LobbyGrid3D(el.querySelector('.tlb-bg') as HTMLElement, null, {
        mode: modeName(),
        title: mapName(),
        code: online?.code,
        mapTop: MAPS.some((m) => m.id === mapId) ? mapImage(mapId, 'top') : undefined,
      });
      el.classList.add('has3d');
      (window as unknown as { __lobby3d?: LobbyGrid3D }).__lobby3d = grid3d; // QA hook (draw calls)
    } catch (e) {
      console.warn('lobby 3D grid unavailable, static backdrop', e);
      grid3d = null; // no WebGL: the static backdrop stays
    }
  }
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
  const cols = [...el.querySelectorAll<HTMLOListElement>('.tlb-slots')];
  const counts = [...el.querySelectorAll<HTMLElement>('.tlb-count')];
  const adjs = [...el.querySelectorAll<HTMLElement>('.tlb-adj')];
  const pods = [...el.querySelectorAll<HTMLElement>('.tlb-pod')];
  const readyBtn = $<HTMLButtonElement>('.tlb-ready');
  const startBtn = el.querySelector<HTMLButtonElement>('.tlb-start');
  const fillBtn = el.querySelector<HTMLButtonElement>('.tlb-fill');
  const weaponsBtn = el.querySelector<HTMLButtonElement>('.tlb-weapons');
  const switchBtn = el.querySelector<HTMLButtonElement>('.tlb-switch');
  const statusEl = $('.tlb-status span');
  const hintEl = $('.tlb-hint');

  const filled = (t: number) => slots[t].filter(Boolean).length;
  const me = (): Slot => slots.flat().find((s) => s?.you) ?? null;
  const myTeam = () => (slots[1].some((s) => s?.you) ? 1 : 0);
  const isHost = () => !!room && room.hostId === myId;

  function renderHeader() {
    $('.tlb-title h1').textContent = modeName();
    const ic = $('.tlb-mode-ic');
    if (ic.dataset.m !== modeId) {
      ic.dataset.m = modeId;
      ic.innerHTML = MODE_ICONS[modeId] ?? '';
      el.dataset.mode = modeId;
    }
    const meta = [mapName(), duration ? `${Math.round(duration / 60)} min` : '', online ? `Up to ${MAX_SIZE}v${MAX_SIZE}` : ''].filter(Boolean);
    $('.tlb-meta').textContent = meta.join('  ·  ');
    const n0 = online ? filled(0) : sizes[0];
    const n1 = online ? filled(1) : sizes[1];
    $('.tlb-score .c0').textContent = String(n0);
    $('.tlb-score .c1').textContent = String(n1);
    const box = el.querySelector<HTMLElement>('.tlb-size');
    if (box && o.onTeamSize) {
      box.classList.add('pick');
      const sym = sizes[0] === sizes[1] ? sizes[0] : 0;
      box.innerHTML = Array.from({ length: MAX_SIZE }, (_, i) => i + 1)
        .map((n) => `<button type="button" data-n="${n}" class="${n === sym ? 'on' : ''}">${n}V${n}</button>`)
        .join('');
    } else if (box) box.innerHTML = '';
  }

  function renderMap() {
    const known = MAPS.some((m) => m.id === mapId);
    el.classList.toggle('random-map', !known);
    const src = known ? mapImage(mapId, 'hero') : '';
    for (const img of el.querySelectorAll<HTMLImageElement>('.tlb-arena-img, .tlb-bg-img')) {
      if (!src) img.removeAttribute('src');
      else if (img.getAttribute('src') !== src) img.src = src;
    }
  }

  /** the room's seats per side (what FILL WITH BOTS fills to; a side that already has more raises it) */
  const target = () => Math.min(MAX_SIZE, Math.max(room?.size ?? 4, filled(0), filled(1)));
  const canAddBot = (t: number) => !!online?.addBot && isHost() && !counting && filled(t) < MAX_SIZE;

  /** helmet renders (thumbs3d pilot head) per look; null until the render lands */
  const helmImg = (s: NonNullable<Slot>) => {
    const look = lookOf(s);
    const key = thumbKey('lobby-helm', look, 'helmet');
    wantThumbs.add(key);
    return requestThumb(key, look, 'helmet');
  };

  function rowHtml(team: number, s: Slot, pos: number) {
    const slot = `<span class="ls-pos">P${pos}</span>`;
    if (!s) {
      const add = canAddBot(team) ? `<button class="ls-add" type="button" data-addbot="${team}" title="Add a bot to ${TEAM_NAMES[team]}">+ BOT</button>` : '';
      return `${slot}<span class="ls-helm"></span><span class="ls-id"><span class="n">OPEN</span></span>${add}`;
    }
    const tags = `${s.host ? '<em class="host">HOST</em>' : ''}${s.you ? '<em class="you">YOU</em>' : ''}`;
    const tools =
      online && isHost() && s.id != null
        ? `<span class="ls-tools"><button class="ls-tool" type="button" data-id="${s.id}" data-to="${1 - team}" title="Move to ${TEAM_NAMES[1 - team]}">${ICON.move(team === 0 ? 1 : -1)}</button>${
            s.bot && online.removeBot
              ? `<button class="ls-tool kick" type="button" data-rmbot="${s.id}" title="Remove bot">${ICON.kick}</button>`
              : !s.you && online.kick
                ? `<button class="ls-tool kick" type="button" data-kick="${s.id}" title="Remove from room">${ICON.kick}</button>`
                : ''
          }</span>`
        : '';
    const lamp = s.bot
      ? '<span class="ls-lamp bot"><i></i><b>BOT</b></span>'
      : s.ready
        ? `<span class="ls-lamp on"><i></i><b>READY</b></span>`
        : `<span class="ls-lamp"><i></i><b>${s.joining ? 'JOINING' : 'WAITING'}</b></span>`;
    const img = helmImg(s);
    const helm = `<span class="ls-helm" style="--pc:${esc(s.color)};--hc:${esc(s.helmet ?? '#f5f6f8')}">${img ? `<img src="${img}" alt="" draggable="false">` : '<i></i>'}</span>`;
    const plate = `<span class="ls-plate">${s.number != null ? String(s.number).padStart(2, '0') : '--'}</span>`;
    return `${slot}${helm}<span class="ls-id"><span class="n">${esc(s.name)}</span><small>${esc(bodyName(s))}${tags}</small></span>${plate}${tools}${lamp}`;
  }

  /** rows per column: solo = that side's size; online = the room size, or the larger side + 1 open seat (max 8) */
  function rowsFor(t: number) {
    if (!online) return sizes[t];
    return Math.min(MAX_SIZE, Math.max(room?.size ?? 0, filled(0) + 1, filled(1) + 1));
  }

  /** keyed rows: new ones slide in, gone ones slide out where they were (ROW_MS) */
  function renderCol(t: number) {
    const col = cols[t];
    const rows = rowsFor(t);
    const prev = new Map<string, HTMLElement>();
    const prevNext = new Map<HTMLElement, Element | null>();
    for (const li of [...col.children] as HTMLElement[]) {
      if (li.classList.contains('leave')) continue;
      prev.set(li.dataset.k!, li);
      prevNext.set(li, li.nextElementSibling);
    }
    const want: HTMLElement[] = [];
    let open = 0;
    let thud = false;
    let readied = false;
    for (let i = 0; i < rows; i++) {
      const s = slots[t][i] ?? null;
      const k = s ? slotKey(s) : `open${open++}`;
      let li = prev.get(k);
      const fresh = !li;
      if (li) prev.delete(k);
      else {
        li = document.createElement('li');
        li.dataset.k = k;
      }
      const cls = `ls ${s ? (s.bot ? 'bot' : s.ready ? 'ready' : 'wait') : 'empty'}${s?.you ? ' you' : ''}${s?.host ? ' is-host' : ''}${fresh && s ? ' enter' : ''}`;
      if (li.className.replace(' enter', '').replace(' pop', '') !== cls.replace(' enter', '') || fresh) li.className = cls;
      const html = rowHtml(t, s, i + 1);
      if (li.dataset.h !== html) {
        li.innerHTML = html;
        li.dataset.h = html;
      }
      if (s) {
        if (fresh && !firstPaint) thud = true;
        const r = !!s.ready && !s.bot;
        if (r && wasReady.get(k) === false) {
          readied = true;
          const el2 = li;
          el2.classList.remove('pop');
          void el2.offsetWidth;
          el2.classList.add('pop');
          grid3d?.flash(k);
          setTimeout(() => el2.classList.remove('pop'), 520);
        }
        wasReady.set(k, r);
      }
      want.push(li);
    }
    // place wanted rows in order, keep leaving ones where they were
    want.forEach((li, i) => {
      const at = col.children[i] ?? null;
      if (at !== li) col.insertBefore(li, at);
    });
    for (const [k, li] of prev) {
      if (k.startsWith('open')) {
        li.remove();
        continue;
      }
      li.classList.remove('enter');
      li.classList.add('leave');
      const after = prevNext.get(li);
      if (after && after.parentElement === col && after !== li) col.insertBefore(li, after);
      setTimeout(() => li.remove(), ROW_MS + 20);
    }
    if (thud) o.sfx?.('mount_click');
    if (readied) {
      o.sfx?.('item_slot');
      if (grid3d) o.sfx?.('boost_kick'); // the kart on stage revs
    }
  }

  function renderCols() {
    const maxRows = Math.max(rowsFor(0), rowsFor(1));
    el.style.setProperty('--rows', String(maxRows));
    // card size follows the line-up: 1v1-3v3 big, 4v4-5v5 medium, 6v6-8v8 compact (two cards a line);
    // each grid hugs its seats
    // with the 3D face-off the cards are a slim single column at each edge (the karts own the centre)
    const tier = grid3d ? (maxRows <= 4 ? 'mid' : 'compact') : maxRows <= 3 ? 'big' : maxRows <= 5 ? 'mid' : 'compact';
    el.dataset.size = tier;
    el.classList.toggle('dense', maxRows > 5);
    cols.forEach((c, t) => c.style.setProperty('--n', String(tier === 'compact' && !grid3d ? Math.ceil(rowsFor(t) / 2) : rowsFor(t))));
    renderCol(0);
    renderCol(1);
    firstPaint = false;
    if (grid3d) {
      const open: { team: 0 | 1; index: number }[] = [];
      for (const t of [0, 1] as const) for (let i = 0; i < rowsFor(t); i++) if (!slots[t][i]) open.push({ team: t, index: i });
      grid3d.setLineup(
        ([0, 1] as const).flatMap((t) =>
          slots[t].flatMap((sl, i) =>
            sl ? [{ key: slotKey(sl), team: t, index: i, look: lookOf(sl), name: sl.name, ready: !!sl.ready, bot: !!sl.bot, you: !!sl.you }] : [],
          ),
        ),
        open,
      );
    }
    adjs.forEach((a, t) => {
      if (online || counting) {
        a.innerHTML = '';
        return;
      }
      a.innerHTML = `<button type="button" data-d="-1" ${sizes[t] <= 1 ? 'disabled' : ''} title="One fewer on ${TEAM_NAMES[t]}">&minus;</button><button type="button" data-d="1" ${sizes[t] >= MAX_SIZE ? 'disabled' : ''} title="One more on ${TEAM_NAMES[t]}">+</button>`;
    });
  }

  function renderCounts() {
    slots.forEach((col, t) => {
      const n = col.filter(Boolean).length;
      counts[t].innerHTML = online ? `<b>${n}</b>/${MAX_SIZE}` : `<b>${n}</b>/${sizes[t]}`;
    });
    const all = slots.flat().filter(Boolean) as NonNullable<Slot>[];
    const total = online ? all.length : sizes[0] + sizes[1];
    const ready = all.filter((s) => s.ready || s.bot).length;
    const m = me();
    readyBtn.classList.toggle('on', !!m?.ready);
    (readyBtn.querySelector('span') as HTMLElement).textContent = m?.ready ? 'READY' : 'READY UP';
    readyBtn.title = m?.ready ? 'Press again to stand down' : '';
    const sidesOk = filled(0) >= 1 && filled(1) >= 1;
    let wait = all.length < total || ready < total;
    let text = counting ? 'STARTING' : `<b>${ready}</b>/${total} READY`;
    if (online && !counting && !sidesOk) {
      wait = true;
      text = `WAITING FOR ${filled(0) ? TEAM_NAMES[1] : TEAM_NAMES[0]}`;
    }
    statusEl.parentElement!.className = `tlb-status ${counting ? 'go' : wait ? 'wait' : 'ok'}`;
    // start lights fill up as the grid readies (the countdown takes them over)
    if (!counting) {
      const lit = total ? Math.floor((ready / total) * pods.length) : 0;
      pods.forEach((p, i) => p.classList.toggle('rdy', i < lit));
      grid3d?.setLights(lit, 'rdy');
    }
    statusEl.innerHTML = text;
    if (online) {
      hintEl.textContent = counting
        ? ''
        : !sidesOk
          ? isHost() && online.fillBots
            ? `Share the code ${online.code}, or fill with bots`
            : `Share the code ${online.code}`
          : isHost()
            ? ready < total
              ? 'You can start now, or wait for everyone to ready up'
              : ''
            : 'Starts when everyone is ready, or when the host starts';
    } else hintEl.textContent = '';
    if (startBtn) {
      // START shows only when the host can use it (both sides have a pilot, lights not running)
      startBtn.hidden = !isHost() || !sidesOk || counting;
    }
    if (weaponsBtn) {
      (weaponsBtn.querySelector('em') as HTMLElement).textContent = online?.weaponsLabel?.() ?? '';
      weaponsBtn.title = isHost() ? 'Choose the weapons in the crates' : 'Weapons in the crates (host picks)';
    }
    if (fillBtn) {
      const goal = target();
      fillBtn.hidden = !isHost() || !online?.fillBots;
      fillBtn.disabled = counting || (filled(0) >= goal && filled(1) >= goal);
      fillBtn.title = fillBtn.disabled ? '' : `Bots into every open seat (${goal}v${goal})`;
    }
    if (switchBtn) {
      const other = 1 - myTeam();
      const full = filled(other) >= MAX_SIZE;
      switchBtn.disabled = counting || full;
      switchBtn.title = full ? `${TEAM_NAMES[other]} is full` : '';
      (switchBtn.querySelector('span') as HTMLElement).textContent = `SWITCH TO ${TEAM_NAMES[other]}`;
    }
    el.classList.toggle('host', isHost());
    if (!online) maybeStart();
  }

  function render() {
    renderHeader();
    renderCols();
    renderCounts();
  }

  // ---------------------------------------------------------------- solo
  function build() {
    timers.forEach(clearTimeout);
    timers = [];
    abortCountdown();
    const prevMe = slots[0]?.[0];
    slots = [Array(sizes[0]).fill(null), Array(sizes[1]).fill(null)];
    slots[0][0] = {
      name: o.playerName || 'Pilot',
      color: o.playerLook.paint,
      helmet: o.playerLook.helmet,
      number: o.playerLook.number,
      look: o.playerLook.look,
      ready: prevMe?.ready ?? false,
      you: true,
      key: 'me',
    };
    render();
    if (useBots) fillBots();
    o.onSides?.(sizes[0], sizes[1]);
  }

  /** solo +/- : grow or shrink one side without rebuilding the other */
  function resizeSide(t: 0 | 1, d: number) {
    const n = clampSize(sizes[t] + d);
    if (n === sizes[t] || counting) return;
    sizes = t === 0 ? [n, sizes[1]] : [sizes[0], n];
    const col = slots[t];
    if (col.length > n) col.length = n;
    while (col.length < n) col.push(null);
    render();
    if (useBots) fillBots();
    o.onSides?.(sizes[0], sizes[1]);
  }

  const usedNames = () => new Set(slots.flat().filter(Boolean).map((s) => s!.name));
  function fillBots() {
    const taken = usedNames();
    const names = shuffle(BOT_NAMES.filter((n) => !taken.has(n)));
    const paints = shuffle(PAINTS.filter((p) => p.toLowerCase() !== o.playerLook.paint.toLowerCase()));
    // alternate teams so both columns fill together
    const order: [number, number][] = [];
    for (let i = 0; i < MAX_SIZE; i++) for (let t = 0; t < 2; t++) if (i < sizes[t] && !slots[t][i]) order.push([t, i]);
    const span = 2400;
    const gap = Math.min(420, span / Math.max(1, order.length));
    order.forEach(([t, i], k) => {
      const at = 260 + k * gap + Math.random() * gap * 0.35;
      timers.push(
        window.setTimeout(() => {
          if (i >= sizes[t] || slots[t][i]) return;
          const s: NonNullable<Slot> = {
            body: Math.floor(Math.random() * BODIES.length),
            name: names[k % Math.max(1, names.length)] ?? `Bot ${k + 1}`,
            color: paints[k % paints.length],
            helmet: HELMETS[(k * 3 + 1) % HELMETS.length],
            ready: false,
            number: 10 + Math.floor(Math.random() * 89),
            joining: true,
          };
          slots[t][i] = s;
          render();
        }, at),
        window.setTimeout(() => {
          const s = slots[t][i];
          if (!s || s.ready || s.you) return;
          s.ready = true;
          s.joining = false;
          render();
        }, at + 380 + Math.random() * 300),
      );
    });
    if (autoReadyMs > 0) timers.push(window.setTimeout(() => setMeReady(true), autoReadyMs));
  }

  function setMeReady(r: boolean) {
    const m = me();
    if (!m || m.ready === r) return;
    if (online) {
      online.setReady(r);
      return; // the server's room update repaints
    }
    m.ready = r;
    if (!r) abortCountdown();
    render();
  }

  function allReady() {
    const all = slots.flat();
    return all.length > 0 && all.every((s) => s?.ready);
  }

  function runLights(totalMs: number) {
    if (counting || closed) return;
    counting = true;
    el.classList.add('counting');
    const step = Math.max(120, (totalMs - 400) / 5);
    pods.forEach((p) => p.classList.remove('rdy'));
    pods.forEach((p, i) =>
      cdTimers.push(
        window.setTimeout(() => {
          p.classList.add('on');
          grid3d?.setLights(i + 1, 'on');
        }, 120 + i * step),
      ),
    );
    grid3d?.swoop(totalMs / 1000 + 0.4);
    // big 3-2-1 under the lights, a beep per number
    const cd = $('.tlb-cd');
    const secs = Math.max(1, Math.round(totalMs / 1000));
    for (let n = secs; n >= 1; n--) {
      cdTimers.push(
        window.setTimeout(() => {
          cd.textContent = String(n);
          cd.classList.remove('tick');
          void cd.offsetWidth;
          cd.classList.add('tick');
          o.sfx?.('countdown_beep');
        }, (secs - n) * (totalMs / secs)),
      );
    }
    cdTimers.push(
      window.setTimeout(() => {
        pods.forEach((p) => p.classList.remove('on'));
        cd.textContent = 'GO';
        grid3d?.setLights(0, 'on');
        o.sfx?.('countdown_go');
        el.classList.add('out'); // lights out
        if (!online) cdTimers.push(window.setTimeout(() => !closed && o.onReady(), 160));
      }, 120 + 5 * step + 160),
    );
    render();
  }

  function maybeStart() {
    if (counting || closed || !allReady()) return;
    runLights(1700);
  }

  function abortCountdown() {
    cdTimers.forEach(clearTimeout);
    cdTimers = [];
    counting = false;
    el.classList.remove('counting', 'out');
    grid3d?.resetCamera();
    const cd = el.querySelector('.tlb-cd');
    if (cd) cd.textContent = '';
    pods.forEach((p) => p.classList.remove('on'));
  }

  // ---------------------------------------------------------------- online
  function applyRoom(r: RoomInfo, id: number) {
    room = r;
    myId = id;
    modeId = r.mode;
    duration = r.duration;
    if (r.map !== mapId) {
      mapId = r.map;
      renderMap();
    }
    const next: Slot[][] = [[], []];
    for (const p of r.players.slice().sort((a, b) => a.id - b.id)) {
      if (p.team !== 0 && p.team !== 1) continue;
      next[p.team].push({
        id: p.id,
        name: p.name,
        color: p.look?.paint ?? '#9a9890',
        helmet: p.look?.helmet,
        number: p.look?.number,
        ready: p.ready,
        you: p.id === id,
        host: p.id === r.hostId,
        bot: !!p.bot,
        look: p.look,
      });
    }
    slots = next;
    if (r.phase === 'countdown') runLights(Math.max(600, r.timeLeft * 1000 - 200));
    else if (counting) abortCountdown();
    render();
  }

  // ---------------------------------------------------------------- input
  /** lobby buttons settle for 250 ms after a click (the server rate-limits lobby actions) */
  let coolUntil = 0;
  const cooled = () => {
    const t = performance.now();
    if (t < coolUntil) return false;
    coolUntil = t + 250;
    return true;
  };
  const switchSide = () => {
    if (!online || counting || !cooled()) return;
    online.switchTeam((1 - myTeam()) as 0 | 1);
  };
  // ---------------------------------------------------------------- quick chat
  const feed = $('.qc-feed');
  const bubbles = new Map<HTMLElement, HTMLElement>();
  let chatAt = 0;
  const teamOfSlot = (sl: NonNullable<Slot>) => (slots[1].includes(sl) ? 1 : 0);
  /** show a line in the feed + a bubble over the speaker's card (all user-facing text via textContent) */
  function postChat(sl: NonNullable<Slot>, q: QuickChatId) {
    if (closed) return;
    const team = teamOfSlot(sl);
    const li = document.createElement('li');
    li.className = `t${team}`;
    const who = document.createElement('b');
    who.textContent = sl.you ? 'You' : sl.name;
    const what = document.createElement('span');
    if (QC_ICON[q]) {
      what.className = 'ic';
      what.innerHTML = QC_ICON[q]!; // fixed SVG from this file, never user text
      what.title = QC_TEXT[q];
    } else what.textContent = QC_TEXT[q];
    const at = document.createElement('time');
    const d = new Date();
    at.textContent = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    li.append(who, what, at);
    feed.appendChild(li);
    while (feed.children.length > 6) feed.firstElementChild!.remove();
    // collapsed panel: the newest line shows next to the CHAT button for a few seconds + an unread dot
    if (chatPanel.hidden) {
      qcLast.replaceChildren(who.cloneNode(true), document.createTextNode(' '), what.cloneNode(true));
      qcLast.className = `qc-last show t${team}`;
      clearTimeout(lastTimer);
      lastTimer = window.setTimeout(() => qcLast.classList.remove('show'), 4000);
      qcToggle.classList.add('unread');
    }
    [...feed.children].forEach((c, i, a) => ((c as HTMLElement).style.opacity = String(Math.max(0.3, 1 - (a.length - 1 - i) * 0.15))));
    o.sfx?.('ui_click');
    // bubble over the grid card
    const card = cols[team].querySelector<HTMLElement>(`li[data-k="${slotKey(sl)}"]`);
    if (!card) return;
    bubbles.get(card)?.remove();
    const r = card.getBoundingClientRect();
    const host = el.getBoundingClientRect();
    const b = document.createElement('div');
    b.className = `qc-bubble t${team}`;
    if (QC_ICON[q]) b.innerHTML = QC_ICON[q]!;
    else b.textContent = QC_TEXT[q];
    b.style.top = `${r.top - host.top - 6}px`;
    if (team === 0) b.style.left = `${r.left - host.left + r.width * 0.42}px`;
    else b.style.right = `${host.right - r.right + r.width * 0.42}px`;
    el.appendChild(b);
    bubbles.set(card, b);
    setTimeout(() => {
      b.remove();
      if (bubbles.get(card) === b) bubbles.delete(card);
    }, 2500);
  }
  /** a bot answers now and then (solo: locally; online: the host sends it as the bot) */
  function botReply(q: QuickChatId, fromBot = false) {
    if (fromBot || Math.random() > (online ? 0.3 : 0.55)) return;
    if (online && (!isHost() || !online.chat)) return;
    const bots = slots.flat().filter((x): x is NonNullable<Slot> => !!x && (online ? !!x.bot : !x.you));
    if (!bots.length) return;
    const bot = bots[Math.floor(Math.random() * bots.length)];
    const opts = QC_REPLY[q] ?? ['thumbs'];
    const r = opts[Math.floor(Math.random() * opts.length)];
    timers.push(
      window.setTimeout(() => {
        if (closed) return;
        if (online) online.chat?.(r, bot.id);
        else if (slots.flat().includes(bot)) postChat(bot, r);
      }, 900 + Math.random() * 1400),
    );
  }
  function sendChat(q: QuickChatId) {
    const t = performance.now();
    if (t - chatAt < 1200) return; // the server allows a short burst, the UI keeps it calm
    chatAt = t;
    const m = me();
    if (online) online.chat?.(q);
    else if (m) {
      postChat(m, q);
      botReply(q);
    }
  }
  const chatPanel = el.querySelector('.tlb-chat') as HTMLElement;
  const qcToggle = el.querySelector('.qc-toggle') as HTMLButtonElement;
  const qcLast = el.querySelector('.qc-last') as HTMLElement;
  let lastTimer = 0;
  const toggleChat = (open: boolean = !!chatPanel.hidden) => {
    chatPanel.hidden = !open;
    qcToggle.setAttribute('aria-expanded', String(open));
    qcToggle.classList.toggle('on', open);
    if (open) {
      qcToggle.classList.remove('unread');
      qcLast.classList.remove('show');
    }
  };
  qcToggle.addEventListener('click', () => toggleChat());
  el.querySelector('.tlb-chat')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-q]') as HTMLElement | null;
    if (b) sendChat(b.dataset.q as QuickChatId);
  });

  const onKey = (e: KeyboardEvent) => {
    if (closed || e.repeat) return;
    if (e.code === 'KeyC' && !e.ctrlKey && !e.metaKey) {
      toggleChat();
      return;
    }
    const dn = /^Digit([1-8])$/.exec(e.code);
    if (dn && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const q = QC_PHRASES[Number(dn[1]) - 1];
      if (q) sendChat(q);
      return;
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      if (!online || cooled()) setMeReady(!me()?.ready);
    } else if (e.code === 'Escape') {
      e.preventDefault();
      o.onLeave();
    } else if (online && e.code === 'Tab') {
      e.preventDefault();
      switchSide();
    } else if (online && e.code === 'KeyS' && isHost() && startBtn && !startBtn.hidden) {
      online.start();
    } else if (online && e.code === 'KeyW' && weaponsBtn && !counting) {
      online.weapons?.();
    } else if (online && e.code === 'KeyB' && fillBtn && !fillBtn.hidden && !fillBtn.disabled && cooled()) {
      online.fillBots?.();
    }
  };
  window.addEventListener('keydown', onKey);
  readyBtn.addEventListener('click', () => (!online || cooled()) && setMeReady(!me()?.ready));
  $('.tlb-leave').addEventListener('click', () => o.onLeave());
  switchBtn?.addEventListener('click', switchSide);
  startBtn?.addEventListener('click', () => isHost() && online?.start());
  weaponsBtn?.addEventListener('click', () => !counting && online?.weapons?.());
  fillBtn?.addEventListener('click', () => isHost() && !fillBtn.disabled && cooled() && online?.fillBots?.());
  el.querySelectorAll<HTMLButtonElement>('.tlb-copy').forEach((b) =>
    b.addEventListener('click', () => {
      const code = online?.code ?? '';
      // LINK: this page with ?room=CODE (the landing opens Join prefilled from it)
      const text = b.dataset.copy === 'link' ? `${location.origin}${location.pathname}?room=${encodeURIComponent(code)}` : code;
      const label = b.dataset.copy === 'link' ? 'LINK' : 'COPY';
      const done = () => {
        b.textContent = 'COPIED';
        b.classList.add('ok');
        setTimeout(() => {
          b.textContent = label;
          b.classList.remove('ok');
        }, 1400);
      };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, done);
      else done();
    }),
  );
  el.querySelector('.tlb-main')!.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const addBot = t.closest('button[data-addbot]') as HTMLElement | null;
    if (addBot && online?.addBot && isHost() && !counting) {
      if (cooled()) online.addBot(Number(addBot.dataset.addbot) as 0 | 1);
      return;
    }
    const rmBot = t.closest('button[data-rmbot]') as HTMLElement | null;
    if (rmBot && online?.removeBot && isHost()) {
      if (cooled()) online.removeBot(Number(rmBot.dataset.rmbot));
      return;
    }
    const kick = t.closest('button[data-kick]') as HTMLElement | null;
    if (kick && online?.kick && isHost()) {
      online.kick(Number(kick.dataset.kick));
      return;
    }
    const mv = t.closest('button[data-to]') as HTMLElement | null;
    if (mv && online && isHost() && !counting) {
      online.movePlayer(Number(mv.dataset.id), Number(mv.dataset.to) as 0 | 1);
      return;
    }
    const adj = t.closest('.tlb-adj button[data-d]') as HTMLElement | null;
    if (adj && !online) {
      const side = Number((adj.parentElement as HTMLElement).dataset.t) as 0 | 1;
      resizeSide(side, Number(adj.dataset.d));
    }
  });
  el.querySelector('.tlb-size')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-n]') as HTMLElement | null;
    if (!b || !o.onTeamSize || counting || online) return;
    const n = Number(b.dataset.n);
    if (n === sizes[0] && n === sizes[1]) return;
    sizes = [n, n];
    o.onTeamSize(n);
    build();
  });

  const offThumb = onThumbReady((key) => {
    if (!closed && wantThumbs.has(key)) renderCols();
  });

  renderMap();
  if (online) render();
  else build();

  return {
    roster() {
      const out: { team: 0 | 1; name: string; color: string; number?: number }[] = [];
      for (const t of [0, 1] as const) {
        slots[t].forEach((sl) => {
          if (!sl || sl.you) return;
          out.push({ team: t, name: sl.name, color: sl.color, number: sl.number });
        });
      }
      return out;
    },
    close() {
      if (closed) return;
      closed = true;
      offThumb();
      grid3d?.dispose();
      grid3d = null;
      timers.forEach(clearTimeout);
      cdTimers.forEach(clearTimeout);
      window.removeEventListener('keydown', onKey);
      el.classList.add('closing');
      el.style.pointerEvents = 'none';
      setTimeout(() => el.remove(), 220);
    },
    setSlot(team, index, s) {
      if (closed || online || index < 0 || index >= sizes[team]) return;
      const cur = slots[team][index];
      if (s === null) slots[team][index] = cur?.you ? cur : null;
      else if (cur) Object.assign(cur, s);
      else slots[team][index] = { name: s.name ?? 'Pilot', color: s.color ?? '#9a9890', ready: s.ready ?? false, number: s.number, helmet: s.helmet };
      if (!slots[team][index]?.ready) abortCountdown();
      render();
    },
    setMap(id) {
      mapId = id;
      renderMap();
      renderHeader();
    },
    setRoom(r, id) {
      if (closed || !online) return;
      applyRoom(r, id);
    },
    chat(from, q) {
      if (closed || !(QUICK_CHAT as readonly string[]).includes(q)) return;
      const sl = slots.flat().find((x) => x?.id === from);
      if (!sl) return;
      postChat(sl, q as QuickChatId);
      if (!sl.bot) botReply(q as QuickChatId);
    },
  };
}
