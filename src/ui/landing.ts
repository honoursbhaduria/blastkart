import './hover.css';
import { isTouchDevice, openTouchEditor, saveTouchPrefs, touchForced, touchPrefs, type TouchScheme } from './touch';
import './landing.css';
import './phone.css';
import './phone-shop.css';
import './phone-panels.css';
import './rooms.css';
import { DIFFICULTY_NAMES, BODY_NAMES, applyGfxTier, saveSettings, type GfxPreset, type Settings } from '../settings';
import { applyGfx, detectTier } from '../gfx';
import { el, esc } from './dom';
import { MODE_ICONS, UI_ICONS as I } from './icons';
import { X_ICONS as X } from './icons-extra';
import { MODES, VERSUS_MODES } from '../game/modes';
import { MAX_TEAM_SIZE } from '../game/modes/common';
import { MAPS } from '../game/maps';
import { claimChallenge, dailyAvailable, findCatalogItem, getChallenges, getDailyState, getProfile, getShopRotation, LEVEL_ITEMS, xpForLevel } from './profile';
import { mountChallengeList } from './challenges';
import { itemThumb, openCollection as cxCollection, openDaily as cxDaily, openShop as cxShop, setCollectionContext } from './collection';
import { notify, inboxItems, pushInbox, removeInbox, markRead, unreadCount, timeAgo, INBOX_ICONS } from './notify';
import { openPopup, closeAllPopups, type PopupHandle } from './popup';
import { bindItemPool, itemPoolHtml, itemPoolSummary, openItemPoolPopup } from './itemPool';
import { sanitizeItemPool } from '../game/items';
import { showMatchIntro } from './intro';
import { hasMapImage, mapImage } from './mapThumbs';
import { MAP_INFO, openSelectSheet, type SelectSheet, type SheetStep } from './selectSheet';
import { KartPreview } from './preview';
import { BODIES, RARITY_COLOR } from '../game/cosmetics';
import { CATEGORIES, itemKey, owns, type CategoryDef, type Profile } from './profile';
import { PALETTE } from './collection';
import { lookFromSettings, lookForBody, selectBody } from '../settings';
import { mountInventory } from './inventory';
import { maybeOfferPack, openAssetPanel, refreshPackButton } from './assetPack';

const PACK_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="skewX(-12) translate(2.5 0)"><path d="M10 2h4v9.2l3.3-3.3 2.8 2.8L12 18.8 3.9 10.7l2.8-2.8L10 11.2z M3 20h18v3H3z" fill="currentColor"/></g></svg>';
import { accountsProbe, bindCopy, claimPendingName, joinRoom, mountAccountBlock, pendingName, mountFriends, openAccountPopup, openNamePicker, openSignIn, queueInvite } from './friends';
import { apiBase, getAccount, getFriends, publishProfile, renameAccount, serverConfig } from '../net/account';

export type PlayMode = 'solo' | 'online';

export interface LandingCtx {
  settings: Settings;
  onPlay(mode: PlayMode): void;
  /** Resolves null once the lobby is open, or an error line to show ("Room not found", ...). */
  onCreateRoom(): Promise<string | null> | void;
  onJoinRoom(code: string): Promise<string | null> | void;
  openGarage(): void;
  openSettings(): void;
  onLookChange(): void;
}

const MODE_KEY = 'bka.mode';
const REGION_KEY = 'bka.region';
const SESSION_TOAST = 'bka.dailyToast';
const REGIONS: [string, string, string, number][] = [
  ['auto', 'Auto', 'Lowest ping', 0],
  ['eu', 'Europe', 'Frankfurt', 32],
  ['na-e', 'NA East', 'Virginia', 88],
  ['na-w', 'NA West', 'Oregon', 104],
  ['sa', 'South America', 'São Paulo', 156],
  ['as', 'Asia', 'Singapore', 182],
  ['oc', 'Oceania', 'Sydney', 214],
];

/** Short card copy per mode: tagline + lobby size chip. Full rules stay in MODES[].description. */
const MODE_META: Record<string, [string, string]> = {
  ffa: ['Every kart for itself', '2-12'],
  team: ['Blaze vs Ion, first to 25', 'VS'],
  royale: ['One life, the wall closes', '12'],
  hotbomb: ['Pass it before zero', '6-12'],
  flag: ['Steal it, bring it home', 'Teams'],
  coins: ['Grab gold, keep it', '2-12'],
  spotlight: ['Hold the moving light', '2-12'],
  turf: ['Paint the floor with tyres', '2-12'],
  haul: ['Bank fuel, dodge the hits', '2-12'],
};
/** Solid key colour per mode (event card + mode tiles). */
const MODE_TINT: Record<string, string> = {
  ffa: '#ff5a14', team: '#3d8bff', royale: '#e8c547', hotbomb: '#ff4438', flag: '#2bd4a0',
  coins: '#ffc83d', spotlight: '#f2efe8', turf: '#8ad13b', haul: '#19c3e6',
};
const modeTint = (id: string) => MODE_TINT[id] ?? '#ff5a14';
/** Mode key-art: flat panel in the mode colour with a big cropped disc + the mode icon (solid shapes only). */
/** Versus = Team Battle only (2v2..5v5). Capture the Core stays in the regular mode list. */
const isVersus = (id: string) => VERSUS_MODES.some((m) => m.id === id);
const VS_LIST = MODES.filter((m) => isVersus(m.id));
const FFA_LIST = MODES.filter((m) => !isVersus(m.id));
const TEAM_MIN = 1;
const TEAM_MAX = Math.max(MAX_TEAM_SIZE, 1);
/** match lengths (seconds, label); main.ts clamps durations to 12-30 min */
export const LENGTHS: [number, string][] = [[720, '12 min'], [900, '15 min'], [1200, '20 min'], [1500, '25 min'], [1800, '30 min']];
const lenLabel = (sec: number) => `${Math.round(sec / 60)} min`;
const RANKS: [number, string][] = [[30, 'Legend'], [20, 'Ace'], [10, 'Pro'], [5, 'Racer'], [1, 'Rookie']];
const rankOf = (level: number) => RANKS.find(([l]) => level >= l)![1];
/** Rank emblem: solid shield in the rank colour (CSS currentColor), tier marks cut out in dark. */
export function rankEmblem(rank: string) {
  const tier = RANKS.length - RANKS.findIndex(([, n]) => n === rank); // Rookie 1 .. Legend 5
  const marks =
    tier <= 3
      ? Array.from({ length: tier }, (_, i) => `<path d="M7 ${6.5 + i * 4}l5 2.8 5-2.8v2.3l-5 2.8-5-2.8z"/>`).join('')
      : `<path d="m12 5.5 1.7 3.6 3.9.4-2.9 2.7.8 3.9L12 14.2l-3.5 1.9.8-3.9-2.9-2.7 3.9-.4z"/>${tier === 5 ? '<path d="M7 17.2h10v1.8H7z"/>' : ''}`;
  return `<svg class="rk-emb" viewBox="0 0 24 24" aria-hidden="true"><path class="sh" d="M3.5 2h17v11.5L12 22.5l-8.5-9z"/><g class="mk">${marks}</g></svg>`;
}
/** Solid badge glyphs (24 grid). */
const BADGE_ICONS: Record<string, string> = Object.fromEntries(
  Object.entries({
    trophy: 'M6 3h12v5.5a6 6 0 0 1-4.5 5.8V17H17v4H7v-4h3.5v-2.7A6 6 0 0 1 6 8.5zM2.5 4.5H5v4.5a4 4 0 0 1-2.5-3.7zm19 0H19v4.5a4 4 0 0 0 2.5-3.7z',
    burst: 'M12 1.5l2.1 5.8 5.5-3-3 5.6 5.9 2.1-5.9 2.1 3 5.6-5.5-3-2.1 5.8-2.1-5.8-5.5 3 3-5.6L1.5 12l5.9-2.1-3-5.6 5.5 3z',
    tyre: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19zm0 5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zm0 2.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
    flag: 'M4.5 2h2.2v20H4.5zM8 3h12l-3.2 4.8L20 12.6H8z',
    podium: 'M8.5 6h7v16h-7zM2 11h5.5v11H2zm14.5 3H22v8h-5.5z',
    flame: 'M12.5 1.5c.8 4.4 6.5 6.6 6.5 12.6a7 7 0 0 1-14 0c0-3.4 2-5.6 3.4-6.8-.1 2.3.9 3.6 2.2 3.9-.4-3.7.1-6.9 1.9-9.7z',
    grid: 'M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm10 0h8v8h-8z',
    star: 'm12 1.8 3.1 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.6l-6.4 3.6 1.5-7.1-5.4-4.9 7.2-.8z',
  }).map(([k, d]) => [k, `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`]),
);
/** Pilot avatar: racing helmet in the player's helmet colour with a livery stripe and dark visor. */
export function helmetAvatar(helmet: string, paint: string) {
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(5 2) skewX(-8)">
    <path d="M8 42C8 22 20 9 37 9c14 0 22 10 22 23v12l-5 8H14l-6-8z" fill="${helmet}"/>
    <path d="M8 42C8 22 20 9 37 9c14 0 22 10 22 23v12l-5 8H14l-6-8z" fill="url(#hv-sh)"/>
    <path d="M13 31C16 19 26 12 38 12l-3 6c-9 1-15 6-18 14z" fill="${paint}"/>
    <path d="M10 44h48l-2 4H12z" fill="${paint}"/>
    <path d="M29 26h31v12H31z" fill="#0b0e13"/><path d="M32 28h25v3H33z" fill="rgba(255,255,255,.28)"/>
    <defs><linearGradient id="hv-sh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient></defs>
  </g></svg>`;
}
let visited = false; // first landing of this page load gets the full entrance


/** Full number up to 999,999; compact above (1.2M, 25M) so big wallets never overflow their boxes. */
const fmt = (n: number) => {
  const v = Number.isFinite(n) ? Math.round(n) : 0;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(Math.abs(v) >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  return v.toLocaleString('en-US');
};
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Ticks a number up (or down) to `to`. First call counts from 0 for the entrance. */
function countTo(node: HTMLElement, to: number, dur = 800) {
  const from = node.dataset.v === undefined ? 0 : Number(node.dataset.v);
  node.dataset.v = String(to);
  if (reduceMotion() || from === to) {
    node.textContent = fmt(to);
    return;
  }
  if (to > from && node.dataset.v !== undefined && from > 0) {
    node.classList.remove('gain');
    void node.offsetWidth;
    node.classList.add('gain');
  }
  const t0 = performance.now();
  const step = (now: number) => {
    if (node.dataset.v !== String(to)) return; // superseded
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    node.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1 && node.isConnected) requestAnimationFrame(step);
  };
  node.textContent = fmt(from);
  requestAnimationFrame(step);
  // guarantee the final value even if rAF is throttled
  setTimeout(() => node.dataset.v === String(to) && (node.textContent = fmt(to)), dur + 120);
}

/** Painted arena plates (80x48): sky, landmark silhouette and ground in each map's palette. */
const MAP_ART: Record<string, string> = {
  proving: `<defs><linearGradient id="ma-p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9d5df"/><stop offset="1" stop-color="#eef2f5"/></linearGradient></defs>
    <rect width="80" height="48" fill="url(#ma-p)"/><path d="M0 24 12 19l14 3 16-6 18 5 20-4v11H0z" fill="#9aa6b0"/>
    <path d="M48 14h18v12H48z" fill="#2a3442"/><path d="M50 17h14v2H50z" fill="#ffae00"/>
    <rect y="27" width="80" height="21" fill="#5d636b"/><path d="M-6 48 Q40 18 86 48" fill="none" stroke="#f2efe8" stroke-width="2.4"/>
    <path d="M0 27h80v2H0z" fill="#e8e6e0"/><path d="M0 27h6v2H0zM12 27h6v2h-6zM24 27h6v2h-6zM36 27h6v2h-6zM48 27h6v2h-6zM60 27h6v2h-6zM72 27h6v2h-6z" fill="#c0392b"/>`,
  stadium: `<defs><linearGradient id="ma-s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070b"/><stop offset="1" stop-color="#16202c"/></linearGradient></defs>
    <rect width="80" height="48" fill="url(#ma-s)"/><path d="M8 4 22 30H-2zM60 2 76 30H46z" fill="#3cc4f0" opacity=".1"/>
    <path d="M0 26 10 14h60l10 12z" fill="#1c2430"/><path d="M12 17h56v1.4H12zM9 21h62v1.4H9z" fill="#2a3442"/>
    <path d="M13 9h6v3h-6zM61 8h6v3h-6z" fill="#3cc4f0"/><rect y="26" width="80" height="22" fill="#0f141c"/>
    <path d="M0 34h80v1.2H0z" fill="#3cc4f0"/><path d="M0 40h80v.8H0z" fill="#ff5a14" opacity=".7"/>`,
  foundry: `<defs><linearGradient id="ma-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#170f0c"/><stop offset="1" stop-color="#4a2516"/></linearGradient></defs>
    <rect width="80" height="48" fill="url(#ma-f)"/><path d="M8 6h7v24H8zM18 12h6v18h-6zM58 2h10v28H58z" fill="#2b1d17"/>
    <path d="M26 6h40v2H26zM44 8h1.5v10H44z" fill="#3e2b22"/><path d="M42 18h5.5v3H42z" fill="#ffae00"/>
    <rect y="30" width="80" height="18" fill="#21160f"/><path d="M0 36 Q20 31 40 36 T80 35V44 Q60 40 40 44 T0 43z" fill="#ff5a14"/>
    <path d="M0 37.5 Q20 33 40 37.5 T80 36.5" fill="none" stroke="#ffd36b" stroke-width="1"/>`,
  harbor: `<defs><linearGradient id="ma-h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fb0c0"/><stop offset="1" stop-color="#cfdde3"/></linearGradient></defs>
    <rect width="80" height="48" fill="url(#ma-h)"/><path d="M54 4h3v22h-3zM40 4h28v2.5H40z" fill="#c8502a"/>
    <rect y="24" width="80" height="10" fill="#2f5d73"/><path d="M6 16h20v8H6z" fill="#c0392b"/><path d="M28 18h20v6H28z" fill="#1f6fb2"/>
    <path d="M12 10h18v6H12z" fill="#d68a1c"/><path d="M50 19h16v5H50z" fill="#2bb673"/>
    <rect y="34" width="80" height="14" fill="#30363f"/><path d="M0 34h80v1.5H0z" fill="#ffc83d"/>`,
  desert: `<defs><linearGradient id="ma-d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2b874"/><stop offset="1" stop-color="#f8dcae"/></linearGradient></defs>
    <rect width="80" height="48" fill="url(#ma-d)"/><circle cx="60" cy="12" r="6" fill="#fff1d6"/>
    <path d="M0 26 6 14h12l3 6 8-1 4-9h14l3 9 10 2 6-8h14v13H0z" fill="#a9572d"/>
    <path d="M0 30 Q20 24 40 29 T80 27V48H0z" fill="#d9a066"/><path d="M0 38 Q30 33 80 37V48H0z" fill="#b8743e"/>`,
  sluice: `<rect width="80" height="48" fill="#b7cad8"/><path d="M0 22 14 8l10 8 12-12 14 10 12-6 18 14v8H0z" fill="#6f7f74"/>
    <path d="M30 10h22v20H30z" fill="#d2cec4"/><path d="M38 12h6v18h-6z" fill="#e8f0f2"/>
    <rect y="30" width="80" height="18" fill="#8d8a84"/><path d="M0 36h80v5H0z" fill="#2c5a63"/><path d="M34 35h12v7H34z" fill="#b9b5ad"/>`,
  tidebreak: `<rect width="80" height="48" fill="#e2b98c"/><circle cx="18" cy="14" r="6" fill="#ffe1b0"/>
    <path d="M52 6h4v20h-4z" fill="#ece6da"/><path d="M52 12h4v3h-4z" fill="#a8261c"/><path d="M40 26 48 18h14l8 8z" fill="#6c6458"/>
    <rect y="26" width="80" height="22" fill="#2e6470"/><path d="M0 30h26v8H0zM56 30h24v8H56z" fill="#a89a84"/><path d="M4 26h8v4H4zM66 26h8v4h-8z" fill="#96523a"/>`,
  junction: `<rect width="80" height="48" fill="#080a12"/><path d="M0 30 80 14v5L0 35z" fill="#3a3a3c"/><path d="M0 30 80 14v1L0 31z" fill="#ffb347"/>
    <path d="M14 22h3v14h-3zM60 13h3v10h-3z" fill="#5c5a58"/><rect y="36" width="80" height="12" fill="#1c1d22"/>
    <path d="M30 36h20v-8H30z" fill="#0d0e12"/><path d="M32 30h16v1H32z" fill="#cfe8ff"/><circle cx="70" cy="6" r="1" fill="#ff3b2e"/>`,
};
const RANDOM_ART = `<rect width="80" height="48" fill="#141a24"/><path d="M-8 48 22 0h9L1 48zM18 48 48 0h9L27 48zM44 48 74 0h9L53 48z" fill="#1c2430"/>
  <g fill="#f2efe8" transform="translate(40 24) skewX(-12)"><path d="M-12-6h10l3 3h6l3-3h4v4h-3l-3 3h-6l-3-3h-11z"/><path d="M-12 6h10l3-3h6l3 3h4v-4h-3l-3-3h-6l-3 3h-11z" opacity=".55"/></g>`;
const mapArt = (id: string, fallback: string) =>
  `<svg viewBox="0 0 80 48" preserveAspectRatio="xMidYMid slice">${MAP_ART[id] ?? `<rect width="80" height="48" fill="${fallback}"/>`}</svg>`;

/** Tachometer ticks around the avatar: 270 degrees, the last two in the red. */
const TACH = Array.from({ length: 13 }, (_, i) => {
  const a = ((135 + (i * 270) / 12) * Math.PI) / 180;
  const p = (r: number) => `${(50 + Math.cos(a) * r).toFixed(2)} ${(50 + Math.sin(a) * r).toFixed(2)}`;
  return `<path d="M${p(i % 3 ? 47 : 45.5)}L${p(49.5)}" class="${i > 10 ? 'red' : ''}"/>`;
}).join('');
/** Short challenge labels; the target number beside them says the rest. */
const CHAL_SHORT: Record<string, string> = {
  ko5: 'KOs', coinrush: 'Coin Rush win', drift30: 'Drift secs', play3: 'Matches', podium2: 'Podiums', ko3one: 'KOs in one',
  win1: 'Wins', hotbomb: 'Hot Bomb', ko15: 'KOs', drift90: 'Drift secs', core: 'Core win', royale: 'LKS top 3',
};

/** Renders the landing into `host`. Returns a cleanup function. */
/** storage can throw (blocked third-party storage in an embed, some private modes): never let it break the menu */
function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

export function renderLanding(host: HTMLElement, ctx: LandingCtx): () => void {
  const s = ctx.settings;
  let mode: PlayMode = (lsGet(MODE_KEY) as PlayMode) === 'online' ? 'online' : 'solo';
  const region = () => lsGet(REGION_KEY) ?? 'auto';
  const regionRow = () => REGIONS.find((r) => r[0] === region()) ?? REGIONS[0];

  const first = !visited;
  visited = true;
  const root = el('div', `ld ${first ? 'ld-first' : 'ld-quick'}`);
  const menuEl = host.closest('.bk-menu') as HTMLElement | null;
  root.innerHTML = `
    <header class="ld-top ld-in from-t" style="--d:0">
      <span class="ld-tl-spacer" aria-hidden="true"></span>
      <div class="ld-topr">
        <button class="ld-ping" type="button" data-q="" aria-expanded="false" aria-controls="ld-net" title="Connection quality"><svg viewBox="0 0 16 16" aria-hidden="true"><path class="b1" d="M2 13h2.5v-3H2z"/><path class="b2" d="M6.75 13h2.5V7h-2.5z"/><path class="b3" d="M11.5 13H14V3h-2.5z"/></svg><b class="pg-ms">-- ms</b><span class="pg-q"></span></button>
        <i class="ld-tsep"></i>
        <button class="ld-ib ld-pack" data-a="assets" title="Game assets" aria-label="Game assets" hidden>${PACK_ICON}<em class="ld-dot pack-dot"></em></button>
        <button class="ld-ib" data-a="daily" title="Daily drop" aria-label="Daily drop">${I.gift}<em class="ld-dot daily-dot"></em></button>
        <button class="ld-ib ld-bell" data-a="inbox" title="Inbox" aria-label="Inbox">${X.bell}<em class="ld-badge-n"></em></button>
        <button class="ld-ib ld-si" data-a="signin" title="Sign in" aria-label="Sign in">${I.user}<span class="si-lbl">Sign in</span></button>
        <button class="ld-ib" data-a="settings" title="Settings" aria-label="Settings">${I.gear}</button>
        <button class="ld-ib" data-a="help" title="Controls and credits" aria-label="Help">${I.info}</button>
        <button class="ld-ib" data-a="fullscreen" title="Fullscreen" aria-label="Fullscreen">${I.fullscreen}</button>
        <i class="ld-tsep"></i>
        <button class="ld-cur" data-a="shop" title="Coins"><span class="ic">${I.coin}</span><b class="v" data-cur="coins">0</b><span class="plus">${I.plus}</span></button>
        <button class="ld-cur cores" data-a="shop" title="Cores"><span class="ic">${I.core}</span><b class="v" data-cur="cores">0</b><span class="plus">${I.plus}</span></button>
      </div>
    </header>
    <div class="ld-side">
      <div class="ld-pilot" role="button" tabindex="0" data-a="profile" aria-label="Open pilot profile" style="--i:0">
        <div class="pc-top">
          <span class="pc-av"><span class="pc-helm"></span><b class="lvb"></b></span>
          <div class="pc-id">
            <span class="pc-namerow"><b class="pc-name"></b><span class="pc-pen" aria-hidden="true">${X.pencil}</span></span>
            <span class="pc-sub"><span class="ld-rank"></span><span class="pc-gid"></span></span>
          </div>
        </div>
        <div class="pc-xp">
          <div class="pc-xprow"><b class="pc-lv"></b><span class="ld-xpline"><span class="xpv">0</span> / <span class="xpn"></span> XP<span class="ld-boost"></span></span></div>
          <span class="pc-bar"><i></i></span>
          <small class="pc-next"></small>
        </div>
        <div class="pc-stats"><span><small>Wins</small><b data-pc="wins"></b></span><span><small>KOs</small><b data-pc="kills"></b></span><span><small>Win%</small><b data-pc="rate"></b></span></div>
        <small class="pc-empty" hidden>Play a match to start your record</small>
        <input class="ld-name" type="hidden"/>
      </div>
    <nav class="ld-sidenav" aria-label="Main">
      <button class="ld-sm" data-tab="garage" data-a="garage" style="--i:4"><span class="sm-ic">${I.wrench}</span><span class="sm-t"><b>Garage</b><small data-m="garage"></small></span><em class="sm-b"></em><i class="sm-sel"></i></button>
      <button class="ld-sm" data-tab="inventory" style="--i:4"><span class="sm-ic">${X.grid}</span><span class="sm-t"><b>Inventory</b><small data-m="inventory"></small></span><em class="sm-b ld-badge-n fresh"></em><i class="sm-sel"></i></button>
      <button class="ld-sm" data-tab="shop" data-a="shop" style="--i:4"><span class="sm-ic">${I.shop}</span><span class="sm-t"><b>Shop</b><small data-m="shop"></small></span><em class="sm-b new">New</em><i class="sm-sel"></i></button>
      <button class="ld-sm" data-tab="progress" style="--i:4"><span class="sm-ic">${X.target}</span><span class="sm-t"><b>Challenges</b><small data-m="progress"></small></span><em class="sm-b ld-badge-n prog"></em><i class="sm-sel"></i></button>
      <button class="ld-sm" data-tab="friends" style="--i:4"><span class="sm-ic">${X.friends}</span><span class="sm-t"><b>Friends</b><small data-m="friends"></small></span><em class="sm-b ld-badge-n frq"></em><i class="sm-sel"></i></button>
    </nav>
    </div>
    <div class="ld-inbox" hidden></div>

    <div class="ld-scrim" hidden></div>
    <aside class="ld-net" id="ld-net" role="dialog" aria-label="Connection" hidden>
      <div class="nt-h"><span class="nt-cap">Connection</span><button class="bk-hov ld-ib nt-x" type="button" aria-label="Close">${I.close}</button></div>
      <div class="nt-big"><b class="nt-ms">--</b><span class="nt-unit">ms</span><span class="nt-q"></span></div>
      <div class="nt-spark"><svg viewBox="0 0 300 64" preserveAspectRatio="none" aria-hidden="true"><line class="nt-lim" x1="0" x2="300"/><polyline class="nt-line" points=""/></svg><div class="nt-axis"><span>60s ago</span><span>now</span></div></div>
      <dl class="nt-kv"></dl>
      <div class="nt-cap nt-sub">Region</div>
      <ul class="nt-regions"></ul>
      <p class="nt-tip" hidden></p>
    </aside>
    <section class="ld-panel ch-panel" data-panel="progress" hidden aria-label="Challenges">
      <div class="ld-panel-h"><b class="ld-h">Challenges</b><button class="bk-hov ld-ib" data-x="progress" aria-label="Close">${I.close}</button></div>
      <div class="ch-body">
        <aside class="ch-side">
          <div class="ch-today"><small>Resets in</small><b class="ch-clock"></b></div>
          <div class="ch-prog-all"><small>Today</small><span class="ch-total"></span></div>
          <div class="ch-bonus-host"></div>
        </aside>
        <div class="ch-grid"></div>
      </div>
    </section>

    <section class="ld-panel ld-profsheet" data-panel="profile" hidden aria-label="Pilot profile">
      <div class="ld-panel-h"><b class="ld-h">Pilot</b><span class="ld-cap pf-cap"></span><button class="bk-hov ld-ib" data-x="profile" aria-label="Close">${I.close}</button></div>
      <div class="pf-body"></div>
    </section>
    <section class="ld-panel ld-profsheet fr-panel" data-panel="friends" hidden aria-label="Friends">
      <div class="ld-panel-h"><b class="ld-h">Friends</b><button class="bk-hov ld-ib" data-x="friends" aria-label="Close">${I.close}</button></div>
      <div class="fr-body"></div>
    </section>
    <section class="ld-panel ld-inv iv-panel" data-panel="inventory" hidden aria-label="Inventory">
      <button class="ld-ib iv-x" data-x="inventory" aria-label="Close">${I.close}</button>
      <div class="iv-host"></div>
    </section>


    <footer class="ld-bot ld-in from-b" style="--d:1">
      <div class="bk-hov-grid ld-setup">
        <div class="ld-lobby"><i class="thumb"></i><button data-lobby="ffa"><span>FFA</span></button><button data-lobby="vs"><span>Versus</span></button></div>
        <button class="bk-hov ld-ev ld-ev-mode" data-pick="mode" aria-haspopup="dialog"><span class="ld-evico" aria-hidden="true"></span><span class="rplate"><span class="ev-k">Event</span><span class="rv"><b class="rmode"></b></span><span class="rmeta"></span></span><span class="chev">${I.next}</span></button>
        <button class="bk-hov ld-ev ld-ev-map" data-pick="map" aria-haspopup="dialog"><span class="rthumb"></span><span class="rplate"><span class="ev-k">Arena</span><span class="rv"><b class="rmap"></b></span><span class="rmeta"></span></span><span class="chev">${I.next}</span></button>
        <div class="ld-ev ld-vsrow"><span class="ev-k">Teams</span><div class="ld-stepper"><button class="ts-btn" data-step="-1" aria-label="Smaller teams"><svg viewBox="0 0 12 20" aria-hidden="true"><path d="M10 2 3 10l7 8"/></svg></button><b class="ts-v"></b><button class="ts-btn" data-step="1" aria-label="Bigger teams"><svg viewBox="0 0 12 20" aria-hidden="true"><path d="m2 2 7 8-7 8"/></svg></button></div><div class="ld-dots"></div></div>
        <div class="ld-ev ld-roomcard"><div class="rc-h"><span class="ev-k">Private room</span><small class="rc-hint">Play with friends · up to ${MAX_TEAM_SIZE}v${MAX_TEAM_SIZE}</small></div><div class="ld-roombtns"><button class="ld-rbtn" data-a="host" title="Create a private room">${I.door}<span>Create</span></button><button class="ld-rbtn" data-a="join" title="Join with a code">${I.key}<span>Join</span></button></div></div>
      </div>
      <div class="ld-launchpad">
        <div class="ld-seg" role="tablist" aria-label="Play mode"><button role="tab" data-m="solo">${I.user}<span>Solo</span></button><button role="tab" data-m="online">${I.globe}<span>Online</span><i class="seg-dot" aria-hidden="true"></i></button></div>
        <div class="ld-lenrow" title="Match length (minutes)"><span class="lr-k">Min</span><div class="ld-chips ld-timechips">${LENGTHS.map(([v]) => `<button data-len="${v}">${v / 60}</button>`).join('')}</div></div>
        <button class="ld-play" data-a="play"><span class="pl-main"><b>Start</b><svg class="chev" viewBox="0 0 20 32" aria-hidden="true"><path d="M2 2h8l10 14-10 14H2l10-14z"/></svg></span><small class="pl-setup"></small></button>
      </div>
    </footer>
    <div class="ld-picker" hidden></div>
    <div class="ld-foot">v1.0.0 <i></i> <a data-a="privacy" tabindex="0">Privacy</a> <i></i> <a data-a="terms" tabindex="0">Terms</a></div>`;
  host.appendChild(root);
  { const side = root.querySelector('.ld-side'); const foot = root.querySelector('.ld-foot'); if (side && foot) side.appendChild(foot); }
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const qa = <T extends HTMLElement = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
  // overlays mount on #ui (above the menu layer and its kart canvas), not inside the landing root
  const overlayRoot = () => document.getElementById('ui') ?? document.body;
  const popups: PopupHandle[] = [];
  const pop = (o: Parameters<typeof openPopup>[0]) => {
    const p = openPopup({ root: overlayRoot(), ...o });
    popups.push(p);
    return p;
  };

  // ---------------------------------------------------------------- profile + wallet
  const offerLifetime = new AbortController();
  let offerTimer = 0;
  let firstDraw = true;
  let sideReady = false;
  const drawProfile = () => {
    const p = getProfile();
    const need = xpForLevel(p.level);
    const pct = Math.min(100, (p.xp / need) * 100);
    q('.lvb').textContent = String(p.level);
    const rk = rankOf(p.level);
    q('.ld-rank').innerHTML = `${rankEmblem(rk)}<span>${esc(rk)}</span>`;
    q('.ld-pilot').dataset.rank = rk.toLowerCase();
    const boost = q('.ld-boost');
    boost.textContent = p.xpBoost > 1 ? ` x${p.xpBoost.toFixed(1)}` : '';
    boost.style.display = p.xpBoost > 1 ? '' : 'none';
    q('.pc-lv').textContent = `LV ${p.level}`;
    countTo(q('.xpv'), p.xp);
    q('.xpn').textContent = fmt(need);
    const bar = q('.pc-bar i');
    const setBar = () => bar.style.setProperty('--f', String(pct / 100));
    if (firstDraw && !reduceMotion()) setTimeout(setBar, 420);
    else setBar();
    q('.pc-next').textContent = `+${fmt(Math.max(0, need - p.xp))} to Lv ${p.level + 1}`;
    const st = p.stats ?? { matches: 0, wins: 0, kills: 0 };
    const newbie = !st.matches && !st.wins && !st.kills;
    q('[data-pc=wins]').textContent = newbie ? '\u2014' : fmt(st.wins);
    q('[data-pc=kills]').textContent = newbie ? '\u2014' : fmt(st.kills);
    q('[data-pc=rate]').textContent = newbie ? '\u2014' : `${st.matches ? Math.round((st.wins / st.matches) * 100) : 0}%`;
    q('.pc-empty').hidden = !newbie;
    countTo(q('[data-cur=coins]'), p.coins);
    countTo(q('[data-cur=cores]'), p.cores);
    q('.daily-dot').style.display = dailyAvailable() ? '' : 'none';
    void refreshPackButton(q('.ld-pack'));
    const fresh = q('.ld-badge-n.fresh');
    fresh.textContent = String(p.fresh?.length ?? 0);
    fresh.style.display = p.fresh?.length ? '' : 'none';
    drawChallenges();
    if (sideReady) drawSide();
    if (sideReady && !panelOf('profile').hidden) drawProfSheet();
    // first time the home screen shows: offer the asset pack to a player who does not have it (once a session)
    if (firstDraw) offerTimer = window.setTimeout(() => {
      void maybeOfferPack(offerLifetime.signal, () => void refreshPackButton(q('.ld-pack')));
    }, 2500);
    firstDraw = false;
  };

  // challenges sheet: 3 dailies + 1 weekly (src/ui/challenges.ts keeps the cards live)
  let chalView: ReturnType<typeof mountChallengeList> | null = null;
  const drawChallenges = () => {
    chalView ??= mountChallengeList(q('.ch-grid'), {
      walletEl: () => q('[data-cur=coins]')?.closest('.ld-cur') ?? null,
      resetEl: q('.ch-clock'),
      totalEl: q('.ch-total'),
      bonusEl: q('.ch-bonus-host'),
      onDraw: (list) => {
        const ready = list.filter((c) => c.done).length;
        const doneN = list.filter((c) => c.claimed).length;
        q('.ld-badge-n.prog').textContent = ready ? String(ready) : '';
        q('[data-m=progress]').textContent = ready ? `${ready} to claim` : `${doneN}/${list.length} done`;
      },
    });
  };

  // ---------------------------------------------------------------- inbox
  const syncDailyInbox = () => {
    const cur = inboxItems().find((x) => x.id === 'daily');
    if (dailyAvailable() && (!cur || cur.claimed))
      pushInbox({ id: 'daily', kind: 'reward', title: 'Daily drop ready', body: '100 coins and 1 core in the crate', action: 'daily', actionLabel: 'Claim', read: false });
    else if (!dailyAvailable() && cur && !cur.claimed)
      pushInbox({ ...cur, title: 'Daily drop', body: 'Collected. Next drop tomorrow', claimed: true, read: true, time: cur.time });
  };
  const drawBadge = () => {
    const n = unreadCount();
    const b = q('.ld-badge-n');
    b.textContent = n > 1 ? (n > 9 ? '9+' : String(n)) : n ? ' ' : '';
    b.classList.toggle('many', n > 1);
    b.style.display = n ? '' : 'none';
    q('.ld-bell').classList.toggle('has', n > 0);
  };
  const inbox = q('.ld-inbox');
  const goInbox = (go: string) => {
    toggleInbox(false);
    if (go === 'daily') openDaily();
    else if (go === 'shop') openShop();
    else if (go === 'collection') openCollection();
    else if (go === 'friends') showPanel('friends');
    else if (go.startsWith('join:')) joinRoom(go.slice(5));
    else if (go === 'host') openHost();
  };
  const drawInbox = () => {
    const list = inboxItems();
    const n = unreadCount();
    const dayStart = new Date().setHours(0, 0, 0, 0);
    const row = (x: (typeof list)[number]) => {
      const reward = x.kind === 'reward' && !!x.action;
      const right = reward
        ? x.claimed
          ? '<span class="ib-done">Claimed</span>'
          : `<button class="ib-claim" data-go="${esc(x.action!)}">${esc(x.actionLabel ?? 'Claim')}</button>`
        : '';
      return `<div class="ib-row k-${x.kind}${x.read ? '' : ' unread'}${x.action ? ' link' : ''}" data-id="${esc(x.id)}" ${x.action ? `data-go="${esc(x.action)}" role="button" tabindex="0"` : ''}>
          <span class="ib-ic">${INBOX_ICONS[x.kind]}</span>
          <span class="ib-tx"><b>${esc(x.title)}</b><span>${esc(x.body)}</span></span>
          <span class="ib-r"><time>${timeAgo(x.time)}</time>${right}</span>
          <i class="ib-dot"></i>
        </div>`;
    };
    const today = list.filter((x) => x.time >= dayStart);
    const earlier = list.filter((x) => x.time < dayStart);
    const group = (label: string, xs: typeof list) => (xs.length ? `<div class="ib-g">${label}</div>${xs.map(row).join('')}` : '');
    inbox.innerHTML = `
      <div class="ib-h"><b>Notifications</b>${n ? `<span class="ib-n">${n}</span>` : ''}<button class="ib-all" data-ib="all" ${n ? '' : 'disabled'}>Mark all read</button><button class="bk-hov ld-ib ib-x" data-ib="close" aria-label="Close">${I.close}</button></div>
      <div class="ib-list">${
        list.length
          ? group('Today', today) + group('Earlier', earlier)
          : `<div class="ib-empty">${X.bell}<b>You're all caught up</b></div>`
      }</div>`;
    inbox.querySelector('[data-ib=all]')?.addEventListener('click', () => markRead());
    inbox.querySelector('[data-ib=close]')?.addEventListener('click', () => toggleInbox(false));
    inbox.querySelectorAll<HTMLElement>('.ib-row').forEach((m) => {
      const open = () => {
        markRead(m.dataset.id!);
        const go = m.dataset.go;
        if (go && !m.querySelector('.ib-done')) goInbox(go);
      };
      m.addEventListener('click', open);
      m.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open()));
    });
  };
  const toggleInbox = (open: boolean = inbox.hidden === true) => {
    if (open) {
      drawInbox();
      inbox.hidden = false;
      inbox.classList.remove('out');
    } else if (!inbox.hidden) {
      inbox.classList.add('out');
      setTimeout(() => inbox.classList.contains('out') && (inbox.hidden = true), 160);
    }
    q('.ld-bell').classList.toggle('on', open);
  };
  const onDocDown = (e: PointerEvent) => {
    if (inbox.hidden) return;
    const t = e.target as HTMLElement;
    if (!inbox.contains(t) && !t.closest('.ld-bell')) toggleInbox(false);
  };
  document.addEventListener('pointerdown', onDocDown, true);
  const onInbox = () => {
    drawBadge();
    if (!inbox.hidden) drawInbox();
  };
  window.addEventListener('bka:inbox', onInbox);

  const onProfile = () => {
    drawProfile();
    syncDailyInbox();
  };
  window.addEventListener('bka:profile', onProfile);
  syncDailyInbox();
  drawProfile();
  drawBadge();

  // ---------------------------------------------------------------- name + nameplate
  const name = q<HTMLInputElement>('.ld-name');
  name.value = s.name;
  const drawPlate = () => {
    // helmet portrait: the same 3D render the inventory uses (current design + colours), SVG art until it is ready
    const hcat = CATEGORIES.find((c) => c.id === 'helmet');
    const hd = (s as unknown as Record<string, string | undefined>).helmetDesign || hcat?.items[0]?.id;
    const helm = q('.pc-helm');
    helm.innerHTML = hcat && hd ? itemThumb(itemKey('helmet', hd)) || helmetAvatar(s.helmet, s.paint) : helmetAvatar(s.helmet, s.paint);
    q('.ld-pilot').style.setProperty('--pc', s.paint);
    q('.pc-name').textContent = s.name || 'Pilot';
    q('.pc-name').title = s.name || 'Pilot';
    q('.pc-gid').textContent = getAccount()?.gameId ?? '';
    // top bar: SIGN IN for guests / unlinked pilots, the signed-in pilot (name · game ID) once an email is linked
    const acc = getAccount();
    const si = q('[data-a=signin]');
    const signed = !!acc?.email;
    si.classList.toggle('signed', signed);
    si.querySelector('.si-lbl')!.innerHTML = signed ? `<span class="si-n">${esc(acc!.name)}</span><span class="si-g">${esc(acc!.gameId)}</span>` : 'Sign in';
    si.title = signed ? 'Account' : 'Sign in or play as guest';
    si.setAttribute('aria-label', signed ? `Account: ${acc!.name}` : 'Sign in');
  };
  drawPlate();
  const onLookEvt = () => {
    drawPlate();
    if (sideReady && !panelOf('profile').hidden) drawProfSheet();
  };
  window.addEventListener('bka:look', onLookEvt);
  name.addEventListener('input', () => {
    s.name = name.value.replace(/[<>]/g, '').slice(0, 14);
    saveSettings(s);
    drawPlate();
  });

  // ---------------------------------------------------------------- solo / online + play label
  const drawMode = () => {
    qa<HTMLButtonElement>('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    const md = MODES.find((m) => m.id === s.mode) ?? MODES[0];
    const mp = s.map === 'random' ? 'Random arena' : (MAPS.find((m) => m.id === s.map)?.name ?? 'Random arena');
    const who = isVersus(md.id) ? `${s.teamSize}v${s.teamSize}` : mode === 'solo' ? `${s.bots} bots` : regionRow()[1];
    q('.ld-play').title = `${md.name} · ${who} · ${lenLabel(s.duration)} · ${mp} (Enter)`;
    q('.ld-play').classList.toggle('online', mode === 'online');
    const short = md.id === 'ffa' ? 'FFA' : md.name;
    q('.pl-setup').textContent = `${short} · ${s.map === 'random' ? 'Random' : mp} · ${lenLabel(s.duration)}`;
  };
  qa<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => {
      mode = b.dataset.m as PlayMode;
      lsSet(MODE_KEY, mode);
      drawMode();
    }),
  );
  const drawRegion = () => drawMode();
  drawRegion();

  // ---------------------------------------------------------------- ping readout + connection drawer
  // Samples an HTTP round trip to a tiny static file on the game host every 5s (60s window). If the net layer exposes
  // a live ping (window.bkaNet?.ping, set by the rooms code), that value is preferred.
  const pingEl = q<HTMLButtonElement>('.ld-ping');
  const net = q('.ld-net');
  const PING_EVERY = 5000;
  const WINDOW = 12; // samples = 60s
  const hist: number[] = [];
  let sent = 0;
  let lost = 0;
  let pingMs = 0;
  const quality = (ms: number) => (ms < 60 ? 'good' : ms <= 120 ? 'ok' : 'bad');
  const QWORD = { good: 'Low ping', ok: 'OK', bad: 'High' } as const;
  const jitter = () => {
    if (hist.length < 2) return 0;
    let d = 0;
    for (let i = 1; i < hist.length; i++) d += Math.abs(hist[i] - hist[i - 1]);
    return d / (hist.length - 1);
  };
  const drawNet = () => {
    if (net.hidden) return;
    const ms = Math.min(999, Math.max(1, Math.round(pingMs)));
    const qv = hist.length ? quality(ms) : '';
    net.dataset.q = qv;
    net.querySelector('.nt-ms')!.textContent = hist.length ? String(ms) : '\u2014';
    net.querySelector('.nt-q')!.textContent = qv ? QWORD[qv] : offline() ? 'Offline' : 'Measuring';
    // sparkline: fixed 0..max(160, peak) scale, newest on the right
    const top = Math.max(160, ...hist) * 1.1;
    const y = (v: number) => (64 - (v / top) * 60).toFixed(1);
    const step = 300 / (WINDOW - 1);
    const off = WINDOW - hist.length;
    net.querySelector('.nt-line')!.setAttribute('points', hist.map((v, i) => `${((off + i) * step).toFixed(1)},${y(v)}`).join(' '));
    const lim = net.querySelector('.nt-lim')!;
    lim.setAttribute('y1', y(120));
    lim.setAttribute('y2', y(120));
    const rows: [string, string][] = [
      ['Status', mode === 'online' ? 'Online' : 'Solo (offline match)'],
      ['Jitter', hist.length > 1 ? `${Math.round(jitter())} ms` : '--'],
    ];
    if (sent >= 5) rows.push(['Packet loss', `${Math.round((lost / sent) * 100)}%`]);
    rows.push(['Samples', `${hist.length} / ${WINDOW}`]);
    net.querySelector('.nt-kv')!.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const cur = region();
    net.querySelector('.nt-regions')!.innerHTML = REGIONS.map(([id, name, city, est]) => {
      const v = id === 'auto' ? (hist.length ? ms : 0) : est;
      const rq = v ? quality(v) : '';
      return `<li><button class="bk-hov nt-rg${id === cur ? ' on' : ''}" type="button" data-rg="${id}" data-q="${rq}"><b>${name}</b><span>${id === 'auto' ? 'Measured' : city}</span><em>${v ? `${v} ms` : '--'}${id === 'auto' ? '' : '<i>est.</i>'}</em></button></li>`;
    }).join('');
    const tip = net.querySelector<HTMLElement>('.nt-tip')!;
    tip.hidden = !(hist.length && ms > 120);
    tip.textContent = 'High ping: switch to wired or close downloads, or pick a closer region.';
  };
  let failRun = 0; // consecutive failed probes; 3+ = offline
  const offline = () => failRun >= 3 && !hist.length;
  const drawPing = () => {
    const ms = Math.min(999, Math.max(1, Math.round(pingMs)));
    if (offline() || !hist.length) {
      pingEl.dataset.q = 'off';
      pingEl.querySelector('.pg-ms')!.textContent = '—';
      pingEl.querySelector('.pg-q')!.textContent = offline() ? 'Offline' : '';
    } else {
      const qv = quality(ms);
      pingEl.dataset.q = qv;
      q('[data-m=online]').dataset.q = qv;
      pingEl.querySelector('.pg-ms')!.textContent = `${ms} ms`;
      pingEl.querySelector('.pg-q')!.textContent = QWORD[qv];
    }
    drawNet();
  };
  const push = (ms: number) => {
    failRun = 0;
    hist.push(Math.min(999, ms));
    if (hist.length > WINDOW) hist.shift();
    const last = hist.slice(-5).sort((x, y) => x - y);
    pingMs = last[Math.floor(last.length / 2)]; // median of the last 5
    drawPing();
  };
  // frame-stall watchdog: a probe is thrown away if the main thread froze >200ms while it was in flight
  let lastFrame = performance.now();
  let maxGap = 0;
  let rafId = 0;
  const beat = (t: number) => {
    maxGap = Math.max(maxGap, t - lastFrame);
    lastFrame = t;
    rafId = requestAnimationFrame(beat);
  };
  rafId = requestAnimationFrame(beat);
  let probeN = 0;
  let probing = false;
  const measurePing = async () => {
    if (document.hidden || probing) return;
    const live = (window as unknown as { bkaNet?: { ping?: number } }).bkaNet?.ping;
    if (typeof live === 'number' && live > 0) return push(live);
    // measure the GAME SERVER (what matches feel), not the website host; same-origin favicon only when no game server is configured
    let gameBase = '';
    try { gameBase = apiBase().replace(/\/api$/, ''); } catch { /* no game server */ }
    const url = gameBase ? `${gameBase}/health?p=${++probeN}` : `${location.origin}/favicon.svg?p=${++probeN}`;
    const ac = new AbortController();
    const kill = window.setTimeout(() => ac.abort(), 3000);
    maxGap = 0;
    const t0 = performance.now();
    sent++;
    probing = true;
    try {
      // no-cors: works against any game server build (an opaque reply still times the round trip)
      const r = await fetch(url, { cache: 'no-store', signal: ac.signal, mode: gameBase ? 'no-cors' : 'cors' });
      const wall = performance.now() - t0;
      await r.arrayBuffer(); // drain the (tiny) body so the request completes instead of being cancelled
      // network-only time from Resource Timing (immune to main-thread stalls); wall clock as a fallback
      const e = performance.getEntriesByName(url).pop() as PerformanceResourceTiming | undefined;
      performance.clearResourceTimings?.();
      const rtt = e && e.responseStart > 0 && e.requestStart > 0 ? e.responseStart - e.requestStart : 0;
      if (rtt > 0) push(rtt);
      else if (!document.hidden && maxGap < 200) push(wall);
    } catch {
      lost++;
      failRun++;
      drawPing();
    } finally {
      clearTimeout(kill);
      probing = false;
    }
  };
  void measurePing();
  const pingTimer = window.setInterval(() => void measurePing(), PING_EVERY);

  let netOutT = 0;
  const setNet = (open: boolean) => {
    if (open === !net.hidden && !net.classList.contains('out')) return;
    clearTimeout(netOutT);
    pingEl.setAttribute('aria-expanded', String(open));
    pingEl.classList.toggle('on', open);
    if (open) {
      net.classList.remove('out');
      net.hidden = false;
      drawNet();
    } else {
      net.classList.add('out');
      netOutT = window.setTimeout(() => {
        net.hidden = true;
        net.classList.remove('out');
      }, 240);
    }
  };
  // ping is a passive readout: no drawer on click (the probe keeps re-checking and switches state on its own)
  pingEl.tabIndex = -1;
  pingEl.removeAttribute('aria-controls');
  pingEl.removeAttribute('aria-expanded');
  net.querySelector('.nt-x')!.addEventListener('click', () => setNet(false));
  net.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rg]');
    if (!b) return;
    lsSet(REGION_KEY, b.dataset.rg!);
    drawRegion();
    drawNet();
  });
  const onNetDown = (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (!net.hidden && !t.closest('.ld-net, .ld-ping')) setNet(false);
  };
  document.addEventListener('pointerdown', onNetDown, true);

  // ---------------------------------------------------------------- match setup (compact rows + animated pickers)
  const mapLabel = (id: string) => (id === 'random' ? 'Random' : (MAPS.find((m) => m.id === id)?.name ?? 'Random'));
  const mapSvg = (id: string) =>
    id === 'random'
      ? MAPS.some((m) => hasMapImage(m.id))
        ? `<span class="rnd-strip">${MAPS.filter((m) => hasMapImage(m.id)).map((m) => `<img src="${mapImage(m.id, 'card')}" alt="" decoding="async" draggable="false">`).join('')}</span><span class="rnd-q" aria-hidden="true">?</span>`
        : `<svg viewBox="0 0 80 48" preserveAspectRatio="xMidYMid slice">${RANDOM_ART}</svg>`
      : hasMapImage(id)
        ? `<img src="${mapImage(id, 'card')}" alt="" decoding="async" draggable="false">`
        : mapArt(id, MAPS.find((m) => m.id === id)?.env?.background ?? '#2a3442');
  const swapIn = (el: HTMLElement) => {
    el.classList.remove('swap');
    void el.offsetWidth;
    el.classList.add('swap');
  };
  let lastMode = '';
  let lastMap = '';
  const drawSetup = () => {
    if (!MODES.some((m) => m.id === s.mode)) s.mode = MODES[0].id;
    if (s.map !== 'random' && !MAPS.some((m) => m.id === s.map)) s.map = 'random';
    s.teamSize = Math.max(TEAM_MIN, Math.min(TEAM_MAX, Math.round(s.teamSize) || 4));
    q('.ts-v').innerHTML = `<span class="tv-a">${s.teamSize}</span><span class="tv-x">VS</span><span class="tv-b">${s.teamSize}</span>`;
    q('.ts-v').setAttribute('aria-label', `${s.teamSize} versus ${s.teamSize}`);
    q<HTMLButtonElement>('[data-step="-1"]').disabled = s.teamSize <= TEAM_MIN;
    q<HTMLButtonElement>('[data-step="1"]').disabled = s.teamSize >= TEAM_MAX;
    if (!LENGTHS.some(([v]) => v === s.duration)) s.duration = LENGTHS.reduce((a, b) => (Math.abs(b[0] - s.duration) < Math.abs(a[0] - s.duration) ? b : a))[0];
    const lobby = isVersus(s.mode) ? 'vs' : 'ffa';
    qa('[data-lobby]').forEach((b) => b.classList.toggle('on', b.dataset.lobby === lobby));
    q('.ld-lobby').classList.toggle('right', lobby === 'vs');
    q('.ld-setup').classList.toggle('vs', lobby === 'vs');
    qa('[data-len]').forEach((b) => b.classList.toggle('on', Number(b.dataset.len) === s.duration));
    const md = MODES.find((m) => m.id === s.mode)!;
    if (md.id !== lastMode) {
      q('[data-pick=mode]').style.setProperty('--mc', modeTint(md.id));
      q('.ld-evico').innerHTML = MODE_ICONS[md.id] ?? MODE_ICONS.ffa;
      q('.rmode').textContent = md.name;
      q('[data-pick=mode] .rmeta').textContent = [MODE_META[md.id]?.[1] && !['VS', 'Teams'].includes(MODE_META[md.id][1]) ? `${MODE_META[md.id][1]} pilots` : 'Two teams', MODE_META[md.id]?.[0] ?? md.description].join(' · ');
      q('.rmode').style.setProperty('--len', String(md.name.length));
      q<HTMLButtonElement>('[data-pick=mode]').title = md.description;
      if (lastMode) swapIn(q('[data-pick=mode] .rv'));
      lastMode = md.id;
    }
    if (s.map !== lastMap) {
      q('.rthumb').innerHTML = mapSvg(s.map);
      q('.rmap').textContent = mapLabel(s.map);
      q('[data-pick=map] .rmeta').textContent = s.map === 'random' ? 'A different arena every match' : (MAP_INFO[s.map] ? `${MAP_INFO[s.map].theme} · ${MAP_INFO[s.map].size} m` : '');
      q('.rmap').style.setProperty('--len', String(mapLabel(s.map).length));
      if (lastMap) swapIn(q('[data-pick=map] .rv'));
      lastMap = s.map;
    }
    drawDots();
    drawMode();
  };
  function drawDots() {
    const n = s.teamSize;
    const dots = (team: string, me: boolean) =>
      `<span class="ld-dteam ${team}">${Array.from({ length: n }, (_, i) => `<i class="${me && i === 0 ? 'me' : ''}" style="--i:${i}${me && i === 0 ? `;--pc:${s.paint}` : ''}"></i>`).join('')}</span>`;
    q('.ld-dots').innerHTML = `${dots('blaze', true)}<b>VS</b>${dots('ion', false)}`;
  }

  // picker popover: slides out to the left of the setup card
  const picker = q('.ld-picker');
  let pickerKind = '';
  const closePicker = () => {
    if (picker.hidden) return;
    pickerKind = '';
    qa('[data-pick]').forEach((b) => b.classList.remove('open'));
    picker.classList.add('out');
    setTimeout(() => picker.classList.contains('out') && (picker.hidden = true), 180);
  };
  // EVENT / ARENA select sheet (carousel). flow 'pick' = from the cards, 'play' = from PLAY (ends in START)
  let sheet: SelectSheet | null = null;
  const openSheet = (step: SheetStep, flow: 'play' | 'pick') => {
    if (sheet?.open) sheet.close();
    closePicker();
    qa('[data-pick]').forEach((b) => b.classList.toggle('open', flow === 'pick' && b.dataset.pick === step));
    sheet = openSelectSheet({
      root,
      flow,
      step,
      get: () => ({ mode: s.mode, map: s.map, teamSize: s.teamSize, duration: s.duration, versus: isVersus(s.mode), teamMin: TEAM_MIN, teamMax: TEAM_MAX }),
      modes: (vs) =>
        (vs ? VS_LIST : FFA_LIST).map((m) => ({ id: m.id, name: m.name, description: MODE_META[m.id]?.[0] ?? m.description, chip: MODE_META[m.id]?.[1] ?? '', versus: isVersus(m.id) })),
      modeTint,
      modeIcon: (id) => MODE_ICONS[id] ?? MODE_ICONS.ffa,
      lengths: LENGTHS,
      randomArt: RANDOM_ART,
      setMode: (id) => {
        s.mode = id;
        saveSettings(s);
        drawSetup();
      },
      setMap: (id) => {
        s.map = id;
        saveSettings(s);
        drawSetup();
      },
      setLobby: (to) => q<HTMLButtonElement>(`[data-lobby=${to}]`)?.click(),
      stepTeam: (d) => q<HTMLButtonElement>(`[data-step="${d}"]`)?.click(),
      setLength: (v) => {
        s.duration = v;
        saveSettings(s);
        drawSetup();
      },
      onStart: () => {
        sheet?.close();
        play();
      },
      onClose: () => {
        qa('[data-pick]').forEach((b) => b.classList.remove('open'));
        sheet = null;
      },
    });
  };
  const openPicker = (kind: 'mode' | 'map') => openSheet(kind, 'pick');
  qa('[data-pick]').forEach((b) => b.addEventListener('click', () => openPicker(b.dataset.pick as 'mode' | 'map')));
  const onPickDown = (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (!picker.hidden && !picker.contains(t) && !t.closest('[data-pick]')) closePicker();
  };
  document.addEventListener('pointerdown', onPickDown, true);

  // ---------------------------------------------------------------- left menu cards + full-height sheets
  const nav = q('.ld-sidenav');
  const panels = qa('.ld-panel');
  const panelOf = (id: string) => panels.find((p) => p.dataset.panel === id)!;
  const setTab = (id: string | null) => {
    nav.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === id);
      if (b.dataset.tab === id) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    q('.ld-pilot').classList.toggle('on', id === 'profile');
  };
  const hidePanel = (p: HTMLElement) => {
    if (p.hidden) return;
    p.classList.add('out');
    setTimeout(() => p.classList.contains('out') && (p.hidden = true), 180);
  };
  /** Opens one nav panel (closing the others); null or the open one again goes back to RACE. */
  const scrim = q('.ld-scrim');
  const showPanel = (id: string | null) => {
    if (id && !panelOf(id).hidden && !panelOf(id).classList.contains('out')) id = null;
    panels.forEach((p) => p.dataset.panel !== id && hidePanel(p));
    root.classList.toggle('ps-open', id === 'profile' || id === 'friends');
    if (!id) {
      hidePanel(scrim);
      return setTab(null);
    }
    scrim.hidden = false;
    scrim.classList.remove('out');
    toggleInbox(false);
    closePicker();
    const p = panelOf(id);
    if (id === 'inventory') inv.draw();
    if (id === 'profile') drawProfSheet();
    if (id === 'friends') friendsUi.draw();
    p.hidden = false;
    p.classList.remove('out');
    setTab(id);
  };
  const anyPanel = () => panels.some((p) => !p.hidden && !p.classList.contains('out'));
  nav.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => {
    const id = b.dataset.tab!;
    if (id === 'progress' || id === 'inventory' || id === 'friends') b.addEventListener('click', () => showPanel(id));
  });
  qa('[data-x]').forEach((b) => b.addEventListener('click', () => showPanel(null)));
  const onPanelDown = (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (anyPanel() && !t.closest('.ld-panel') && !t.closest('[data-tab]') && !t.closest('.ld-pilot') && !t.closest('.pp, .cx-pop, .cx-modal, .cx-layer')) showPanel(null);
  };
  document.addEventListener('pointerdown', onPanelDown, true);

  // ---------------------------------------------------------------- inventory locker (src/ui/inventory.ts)
  const commitLook = () => {
    saveSettings(s);
    ctx.onLookChange();
    window.dispatchEvent(new CustomEvent('bka:look', { detail: lookFromSettings(s) }));
    drawPlate();
  };
  const inv = mountInventory(q('.iv-host'), { settings: s, commit: commitLook, openShop: () => openShop() });
  /** Meta lines on the left menu cards (counts in tabular figures). */
  function drawSide() {
    q('[data-m=garage]').textContent = `${BODIES.length} karts`;
    q('[data-m=inventory]').textContent = `${inv.count()} items`;
    const left = getShopRotation().resetsIn;
    const h = Math.floor(left / 3600000);
    q('[data-m=shop]').textContent = `Deals · ${h ? `${h}h` : `${Math.max(1, Math.floor(left / 60000))}m`} left`;
  }
  /** Pilot sheet: driver portrait + licence, level and next reward, career tiles, recent races, badges, customise shortcuts. */
  const NAME_OK = /^[A-Za-z0-9_.-]+(?: [A-Za-z0-9_.-]+)*$/;
  /** Pilot names: 2-14 letters / digits / _ . - with single inner spaces. Returns the clean name or null. */
  const cleanName = (raw: string) => {
    const v = raw.replace(/\s+/g, ' ').trim();
    return v.length >= 2 && v.length <= 14 && NAME_OK.test(v) ? v : null;
  };
  /** pilot badges: [name, how, earned, icon] (pilot sheet + the public profile snapshot) */
  const badgeList = (p: ReturnType<typeof getProfile>): [string, string, boolean, string][] => {
    const st = p.stats;
    return [
      ['First win', 'Win any match', st.wins >= 1, BADGE_ICONS.trophy],
      ['Hot hands', '25 lifetime KOs', st.kills >= 25, BADGE_ICONS.burst],
      ['Sideways', 'Drift for 5 minutes', st.driftSeconds >= 300, BADGE_ICONS.tyre],
      ['Regular', 'Finish 20 matches', st.matches >= 20, BADGE_ICONS.flag],
      ['Podium', 'Finish top 3 ten times', st.podiums >= 10, BADGE_ICONS.podium],
      ['On fire', 'Win 3 in a row', st.bestStreak >= 3, BADGE_ICONS.flame],
      ['Collector', 'Own 10 items', p.unlocked.length >= 10, BADGE_ICONS.grid],
      ['Ace', 'Reach level 20', p.level >= 20, BADGE_ICONS.star],
    ];
  };
  let psTab = 'overview';
  let offAcct: (() => void) | null = null;
  function drawProfSheet() {
    const p = getProfile();
    const st = p.stats;
    const need = xpForLevel(p.level);
    const pct = Math.min(100, (p.xp / need) * 100);
    const eqId = (cid: string) => {
      const c = CATEGORIES.find((x) => x.id === cid);
      return c ? (s as unknown as Record<string, string | undefined>)[c.field] || c.items[0]?.id : undefined;
    };
    const helmetId = eqId('helmet');
    const suitId = eqId('suit');
    const rk = rankOf(p.level);
    const dash = (n: number) => (n ? fmt(n) : '—');
    const fresh = !st.matches;
    const tiles: [string, string][] = [
      ['Matches', dash(st.matches)],
      ['Wins', dash(st.wins)],
      ['Win %', st.matches ? `${Math.round((st.wins / st.matches) * 100)}%` : '—'],
      ['KOs', dash(st.kills)],
      ['Best streak', dash(st.bestStreak)],
      ['Podiums', dash(st.podiums)],
    ];
    // next level that unlocks an item
    const nextL = Object.keys(LEVEL_ITEMS).map(Number).sort((x, y) => x - y).find((l) => l > p.level);
    const nextHit = nextL ? findCatalogItem(LEVEL_ITEMS[nextL]) : null;
    const recent = p.recent.slice(-5).reverse();
    const place = (n: number) => (n === 0 ? '1st' : n === 1 ? '2nd' : n === 2 ? '3rd' : `${n + 1}th`);
    const badges = badgeList(p);
    const won = badges.filter((x) => x[2]).length;
    const acc = getAccount();
    q('.pf-cap').textContent = '';
    const raceRow = (r: (typeof recent)[number]) =>
      `<li style="--mc:${modeTint(r.mode)}"><i class="ps-mi">${MODE_ICONS[r.mode] ?? MODE_ICONS.ffa ?? ''}</i><span class="ps-rm"><b>${esc(MODES.find((m) => m.id === r.mode)?.name ?? r.mode)}</b><small>${esc(r.map ? mapLabel(r.map) : 'Arena')}</small></span><b class="ps-pl p${Math.min(r.position, 3)}">${place(r.position)}</b><span class="ps-ko"><b>${r.kills}</b> KO</span><span class="ps-xp">+${fmt(r.xp ?? 0)} XP</span></li>`;
    const noRaces = `<div class="ps-empty"><i>${BADGE_ICONS.flag}</i><span><b>No races yet</b><small>Your last five show up here</small></span></div>`;
    const tabsDef: [string, string, string][] = [
      ['overview', 'Overview', ''],
      ['career', 'Career', ''],
      ['badges', 'Badges', `${won}/${badges.length}`],
      ['account', 'Account', acc ? (acc.email ? '' : '!') : '!'],
    ];
    // the pilot sheet never scrolls: identity + level on top, the rest in tabs that fit the height
    q('.pf-body').innerHTML = `
      <div class="ps-hero" data-rank="${rk.toLowerCase()}" style="--pc:${s.paint}">
        <span class="ps-back" aria-hidden="true"><b>${String(s.number).padStart(2, "0")}</b></span>
        <div class="ps-id">
          <div class="ps-namebox"><input class="pf-name" maxlength="14" spellcheck="false" autocomplete="off" aria-label="Pilot name" value="${esc(s.name || 'Pilot')}"/><button type="button" class="ps-pen" aria-label="Rename">${X.pencil}</button></div>
          <small class="ps-nerr" hidden>2-14 letters or numbers</small>
          <span class="ps-rank">${rankEmblem(rk)}<span>${esc(rk)}</span></span>
          <span class="ps-gid${acc ? '' : ' guest'}">${acc ? `<span class="fr-k">ID</span><b>${esc(acc.gameId)}</b><button type="button" class="fr-copy">Copy</button>` : '<span class="ps-nogid">Guest · not signed in</span><button type="button" class="ps-si">Sign in</button>'}</span>
        </div>
      </div>
      <div class="ps-level">
        <div class="ps-lvrow"><b class="ps-lv">LV ${p.level}</b><span class="ps-lvmid"><span class="ps-bar"><i style="--f:${pct / 100}"></i></span><span class="ps-xpn"><b>${fmt(p.xp)}</b> / ${fmt(need)} XP · +${fmt(Math.max(0, need - p.xp))} to LV ${p.level + 1}</span></span>${
          nextHit && nextL ? `<button type="button" class="ps-next" data-cat="${nextHit.cat.id}"><span class="ps-nth">${itemThumb(LEVEL_ITEMS[nextL])}</span><span><small>LV ${nextL} reward</small><b>${esc(nextHit.item.name)}</b></span></button>` : ''
        }</div>
      </div>
      <div class="ps-tabs" role="tablist" aria-label="Pilot sections">${tabsDef
        .map(([id, label, n]) => `<button type="button" role="tab" data-pst="${id}" aria-selected="${id === psTab}" tabindex="${id === psTab ? 0 : -1}" class="${id === psTab ? 'on' : ''}">${label}${n ? `<b class="n${n === '!' ? ' warn' : ''}">${n}</b>` : ''}</button>`)
        .join('')}</div>
      <div class="ps-pane" data-pane="overview" role="tabpanel" ${psTab === 'overview' ? '' : 'hidden'}>
        <section class="ps-sec"><span class="ps-k">Customise</span>
          <div class="ps-cust">
            <button type="button" data-cust="helmet"><span class="ps-cth">${helmetId ? itemThumb(itemKey('helmet', helmetId)) : ''}</span><span>Helmet</span></button>
            <button type="button" data-cust="suit"><span class="ps-cth">${suitId ? itemThumb(itemKey('suit', suitId)) : ''}</span><span>Suit</span></button>
            <button type="button" data-cust="name"><span class="ps-cth">${X.pencil}</span><span>Name</span></button>
          </div>
        </section>
        <section class="ps-sec"><span class="ps-k">Last races</span>${recent.length ? `<ol class="ps-recent">${recent.map(raceRow).join('')}</ol>` : noRaces}</section>
      </div>
      <div class="ps-pane" data-pane="career" role="tabpanel" ${psTab === 'career' ? '' : 'hidden'}>
        <section class="ps-sec"><span class="ps-k">Career</span>
          <div class="ps-grid">${tiles.map(([k, v]) => `<div class="ps-tile"><b>${v}</b><small>${k}</small></div>`).join('')}</div>
          ${fresh ? '<p class="ps-muted">Play a match to start your record</p>' : ''}
        </section>
        <section class="ps-sec"><span class="ps-k">Recent races</span>${recent.length ? `<ol class="ps-recent">${recent.map(raceRow).join('')}</ol>` : noRaces}</section>
      </div>
      <div class="ps-pane" data-pane="badges" role="tabpanel" ${psTab === 'badges' ? '' : 'hidden'}>
        <section class="ps-sec"><span class="ps-k">Badges <b>${won}/${badges.length}</b></span>
          <div class="ps-badges">${badges.map(([n, d, ok, ic]) => `<div class="ps-badge ${ok ? 'ok' : ''}" title="${esc(`${n}: ${d}`)}"><i>${ic}</i><b>${esc(n)}</b><small>${esc(d)}</small></div>`).join('')}</div>
        </section>
      </div>
      <div class="ps-pane" data-pane="account" role="tabpanel" ${psTab === 'account' ? '' : 'hidden'}>
        <section class="ps-sec"><span class="ps-k">Account</span><div class="ac-block ps-acct"></div></section>
      </div>`;
    const body = q('.pf-body');
    const pn = q<HTMLInputElement>('.pf-name');
    const err = q('.ps-nerr');
    const box = q('.ps-namebox');
    const edit = () => {
      pn.focus();
      pn.select();
    };
    pn.addEventListener('input', () => {
      const bad = !cleanName(pn.value);
      box.classList.toggle('bad', bad);
      err.hidden = !bad;
    });
    const commit = () => {
      const v = cleanName(pn.value);
      box.classList.remove('bad');
      err.hidden = true;
      if (!v) {
        pn.value = s.name || 'Pilot';
        return;
      }
      pn.value = v;
      if (v === s.name) return;
      if (!getAccount()) {
        name.value = v;
        name.dispatchEvent(new Event('input'));
        return;
      }
      // signed in: names are unique, the server decides (the account event updates the plate)
      void renameAccount(v).then((r) => {
        if (r.ok) return;
        if (pn.isConnected) pn.value = s.name || 'Pilot';
        err.hidden = false;
        err.textContent = r.error === 'name_taken' ? `Taken${r.suggestions.length ? `. Try ${r.suggestions.slice(0, 2).join(' or ')}` : ''}` : r.error === 'offline' ? 'Server unreachable' : r.error === 'reserved' || r.error === 'invalid_name' ? 'Not allowed' : 'Could not rename';
        box.classList.add('bad');
        setTimeout(() => {
          err.hidden = true;
          err.textContent = '2-14 letters or numbers';
          box.classList.remove('bad');
        }, 4000);
      });
    };
    pn.addEventListener('blur', commit);
    pn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') pn.blur();
      else if (e.key === 'Escape') {
        e.stopPropagation();
        pn.value = s.name || 'Pilot';
        pn.blur();
      }
    });
    q('.ps-pen').addEventListener('click', edit);
    const cp = body.querySelector<HTMLElement>('.ps-gid .fr-copy');
    if (cp && acc) bindCopy(cp, () => acc.gameId);
    // identity line: always says who you are online (ID / guest / server offline with retry)
    const gidLine = body.querySelector<HTMLElement>('.ps-gid.guest');
    if (gidLine) {
      const wire = () => gidLine.querySelector('.ps-si')?.addEventListener('click', () => (gidLine.dataset.st === 'down' ? probeId() : openSignin()));
      const probeId = () => {
        gidLine.querySelector('.ps-nogid')!.textContent = 'Checking online ID…';
        void accountsProbe().then((st) => {
          if (!gidLine.isConnected || getAccount()) return;
          const down = st !== 'ok';
          gidLine.dataset.st = down ? 'down' : 'ok';
          gidLine.querySelector('.ps-nogid')!.textContent = down ? 'Online ID pending · server offline' : 'Guest · not signed in';
          gidLine.querySelector('.ps-si')!.textContent = down ? 'Retry' : 'Sign in';
        });
      };
      wire();
      probeId();
    }
    offAcct?.();
    offAcct = mountAccountBlock(q('.ps-acct'), { onPick: () => pickName(), onClose: () => showPanel(null) });
    const tabsEl = q('.ps-tabs');
    const pick = (id: string) => {
      psTab = id;
      tabsEl.querySelectorAll<HTMLButtonElement>('[data-pst]').forEach((t) => {
        const on = t.dataset.pst === id;
        t.classList.toggle('on', on);
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
      });
      body.querySelectorAll<HTMLElement>('.ps-pane').forEach((pn) => (pn.hidden = pn.dataset.pane !== id));
      fitRaces();
    };
    tabsEl.querySelectorAll<HTMLButtonElement>('[data-pst]').forEach((t) => t.addEventListener('click', () => pick(t.dataset.pst!)));
    tabsEl.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const ids = tabsDef.map((x) => x[0]);
      const n = ids[(ids.indexOf(psTab) + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
      pick(n);
      tabsEl.querySelector<HTMLButtonElement>(`[data-pst="${n}"]`)?.focus();
    });
    // race lists drop their oldest rows until the open tab fits (no scrolling sheet)
    const fitRaces = () =>
      requestAnimationFrame(() => {
        const pane = body.querySelector<HTMLElement>(`.ps-pane[data-pane="${psTab}"]`);
        const list = pane?.querySelector<HTMLElement>('.ps-recent');
        if (!pane || !list) return;
        list.querySelectorAll('li[hidden]').forEach((li) => ((li as HTMLElement).hidden = false));
        const lis = [...list.querySelectorAll<HTMLElement>('li')];
        for (let i = lis.length - 1; i > 0 && pane.scrollHeight > pane.clientHeight + 1; i--) lis[i].hidden = true;
      });
    fitRaces();
    body.querySelector<HTMLElement>('.ps-next')?.addEventListener('click', () => openCollection(body.querySelector<HTMLElement>('.ps-next')!.dataset.cat));
    body.querySelectorAll<HTMLElement>('[data-cust]').forEach((b) =>
      b.addEventListener('click', () => {
        const c = b.dataset.cust!;
        if (c === 'name') edit();
        else {
          inv.setCat(c);
          showPanel('inventory');
        }
      }),
    );
  }
  sideReady = true;
  drawSide();

  // ---------------------------------------------------------------- account + friends (src/ui/friends.ts)
  // no accounts server (old build / outage): the picked name still applies on this device, claimed later
  const keepLocalName = (v: string) => {
    name.value = v;
    name.dispatchEvent(new Event('input'));
    drawPlate();
    if (!panelOf('profile').hidden) drawProfSheet();
  };
  const pickName = () => openNamePicker({ initial: s.name, onDone: () => drawPlate(), onLocal: keepLocalName });
  const friendsUi = mountFriends(q('.fr-body'), {
    onNeedAccount: pickName,
    // Invite from the menu: open a private room; main.ts sends the queued invite once the room is up
    onInvite: (f) => {
      queueInvite(f.gameId);
      showPanel(null);
      openHost();
      notify({ kind: 'social', eyebrow: 'Invite queued', title: f.name, body: 'Create a room: the invite goes out when it opens' });
    },
  });
  const drawFriendsMeta = () => {
    const fs = getFriends();
    const on = fs.friends.filter((f) => f.status !== 'offline').length;
    q('.ld-badge-n.frq').textContent = fs.incoming.length ? String(fs.incoming.length) : '';
    q('[data-m=friends]').textContent = !getAccount() ? 'Add pilots by game ID' : fs.incoming.length ? `${fs.incoming.length} request${fs.incoming.length > 1 ? 's' : ''}` : fs.friends.length ? `${on} online` : 'Add pilots by game ID';
  };
  const onAccountEvt = () => {
    const a = getAccount();
    // the account owns the name: keep the local settings (match HUD, offline play) in step
    if (a && a.name !== s.name) {
      s.name = a.name;
      name.value = a.name;
      saveSettings(s);
    }
    drawPlate();
    drawFriendsMeta();
    if (!panelOf('profile').hidden) drawProfSheet();
    publishMine();
  };
  /** the public snapshot friends see on this pilot's profile card (sent only when it changed: after races / login) */
  function publishMine() {
    if (!getAccount()) return;
    const p = getProfile();
    const st = p.stats;
    void publishProfile({
      level: p.level,
      xp: p.xp,
      xpNext: xpForLevel(p.level),
      rank: rankOf(p.level),
      stats: { matches: st.matches, wins: st.wins, kills: st.kills, podiums: st.podiums, bestStreak: st.bestStreak, deaths: 0 },
      recent: p.recent.slice(-5).reverse().map((r) => ({ mode: r.mode, map: r.map ?? '', position: r.position, kills: r.kills, xp: r.xp ?? 0 })),
      badges: badgeList(p).filter((b) => b[2]).map((b) => b[0]),
      kart: { body: s.body, paint: s.paint, number: s.number },
    });
  }
  window.addEventListener('bka:account', onAccountEvt);
  window.addEventListener('bka:friends', drawFriendsMeta);
  onAccountEvt();
  // first launch: claim a unique name (once per session, only when the accounts server answers; "Later" keeps solo open)
  let pickT = 0;
  if (!getAccount() && (pendingName() || !sessionStorage.getItem('bka.namePick'))) {
    // waits for a quiet menu (no popup on top) and for the server (a sleeping free host can take ~50 s to wake)
    let tries = 0;
    const tryPick = () => {
      pickT = 0;
      if (getAccount() || !root.isConnected || (!pendingName() && sessionStorage.getItem('bka.namePick')) || ++tries > 30) return;
      void serverConfig().then((c) => {
        if (getAccount() || !root.isConnected) return;
        if (!c || document.querySelector('.pp, .mm')) {
          pickT = window.setTimeout(tryPick, c ? 2000 : 5000);
          return;
        }
        sessionStorage.setItem('bka.namePick', '1');
        // a name saved while accounts were offline: claim it now instead of asking again
        if (pendingName()) void claimPendingName({ onDone: () => drawPlate(), onLocal: keepLocalName });
        else openSignIn({ first: true, onGuest: pickName, onDone: () => drawPlate() });
      });
    };
    pickT = window.setTimeout(tryPick, 900);
  }

  // Free-for-all / Versus switch: remembers the last mode picked on each side
  qa('[data-lobby]').forEach((b) =>
    b.addEventListener('click', () => {
      const to = b.dataset.lobby!;
      if ((to === 'vs') === isVersus(s.mode)) return;
      lsSet(`bka.lobbyMode.${to === 'vs' ? 'ffa' : 'vs'}`, s.mode);
      const list = to === 'vs' ? VS_LIST : FFA_LIST;
      const remembered = lsGet(`bka.lobbyMode.${to}`);
      s.mode = list.find((m) => m.id === remembered)?.id ?? list[0]?.id ?? s.mode;
      saveSettings(s);
      closePicker();
      drawSetup();
    }),
  );
  qa('[data-step]').forEach((b) =>
    b.addEventListener('click', () => {
      s.teamSize = Math.max(TEAM_MIN, Math.min(TEAM_MAX, s.teamSize + Number(b.dataset.step)));
      saveSettings(s);
      drawSetup();
    }),
  );
  qa('[data-len]').forEach((b) =>
    b.addEventListener('click', () => {
      s.duration = Number(b.dataset.len);
      saveSettings(s);
      drawSetup();
    }),
  );
  drawSetup();

  // ---------------------------------------------------------------- feed tabs
  // ---------------------------------------------------------------- popups
  /** room codes use the server's unambiguous alphabet (no 0 / O / 1 / I) */
  const CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CODE_LEN = 5;
  const codeChars = (v: string) => [...v.toUpperCase()].filter((c) => CODE_ALPHA.includes(c));

  function openJoin(prefill = '') {
    const pre = codeChars(prefill).slice(0, CODE_LEN);
    const p = pop({
      title: 'Join room',
      size: 'sm',
      className: 'rm-pop rm-join',
      body: `<p class="pp-p">Code from your host</p>
        <div class="rm-code" role="group" aria-label="Room code">${Array.from({ length: CODE_LEN }, (_, i) => `<input class="rm-ch" data-i="${i}" maxlength="1" inputmode="text" spellcheck="false" autocomplete="off" autocapitalize="characters" aria-label="Character ${i + 1}" value="${esc(pre[i] ?? '')}"/>`).join('')}</div>
        <div class="pp-err" aria-live="polite"></div>`,
      actions: [
        { label: 'Cancel' },
        {
          label: 'Join',
          id: 'go',
          primary: true,
          run: () => {
            const code = boxes.map((b) => b.value).join('');
            if (code.length < CODE_LEN) {
              err.textContent = 'Enter all 5 characters';
              const box = p.q('.rm-code');
              box.classList.remove('bad');
              void box.offsetWidth;
              box.classList.add('bad');
              boxes.find((b) => !b.value)?.focus();
              return false;
            }
            if (mode !== 'online') q<HTMLButtonElement>('[data-m=online]').click();
            void runRoom(p, () => ctx.onJoinRoom(code), 'Joining', 'Join');
            return false;
          },
        },
      ],
    });
    const boxes = [...p.el.querySelectorAll<HTMLInputElement>('.rm-ch')];
    const err = p.q('.pp-err');
    const fill = (from: number, chars: string[]) => {
      chars.slice(0, CODE_LEN - from).forEach((c, k) => (boxes[from + k].value = c));
      const next = boxes[Math.min(CODE_LEN - 1, from + chars.length)];
      next.focus();
      next.select();
    };
    boxes.forEach((b, i) => {
      b.addEventListener('input', () => {
        err.textContent = '';
        const chars = codeChars(b.value);
        b.value = '';
        if (chars.length) fill(i, chars);
      });
      b.addEventListener('paste', (e) => {
        e.preventDefault();
        err.textContent = '';
        const chars = codeChars(e.clipboardData?.getData('text') ?? '');
        if (chars.length >= CODE_LEN) fill(0, chars);
        else if (chars.length) fill(i, chars);
      });
      b.addEventListener('focus', () => b.select());
      b.addEventListener('keydown', (e) => {
        if (e.code === 'Enter') p.q<HTMLButtonElement>('[data-x=go]').click();
        else if (e.code === 'Backspace' && !b.value && i > 0) {
          e.preventDefault();
          boxes[i - 1].value = '';
          boxes[i - 1].focus();
        } else if (e.code === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
        else if (e.code === 'ArrowRight' && i < CODE_LEN - 1) boxes[i + 1].focus();
      });
    });
    setTimeout(() => (boxes.find((b) => !b.value) ?? boxes[CODE_LEN - 1]).focus(), 40);
  }

  /** Spinner + inline error while a create/join request is in flight; the popup stays open on failure. */
  const roomBusy = (p: { el: HTMLElement; q: <T extends HTMLElement = HTMLElement>(sel: string) => T }, busy: boolean, label: string) => {
    const go = p.q<HTMLButtonElement>('[data-x=go]');
    go.disabled = busy;
    go.classList.toggle('busy', busy);
    go.querySelector('span')!.textContent = label;
    p.el.querySelectorAll<HTMLButtonElement | HTMLInputElement>('.pp-body button, .pp-body input').forEach((x) => (x.disabled = busy));
  };
  const runRoom = async (p: Parameters<typeof roomBusy>[0], call: () => Promise<string | null> | void, busyLabel: string, idleLabel: string) => {
    const err = p.q('.pp-err');
    err.textContent = '';
    roomBusy(p, true, busyLabel);
    let res: string | null | void;
    try {
      res = await call();
    } catch {
      res = 'No answer from server';
    }
    if (typeof res === 'string' && res) {
      if (!p.el.isConnected) return notify({ kind: 'error', eyebrow: 'Room', title: res });
      roomBusy(p, false, idleLabel);
      err.textContent = res;
    }
  };

  function openHost() {
    const ROOM_MODES: [string, string, string][] = [
      ...VERSUS_MODES.map((m) => [m.id, m.name, `Up to ${MAX_TEAM_SIZE}v${MAX_TEAM_SIZE}`] as [string, string, string]),
      ['ffa', 'Free-for-all', 'Up to 12'],
    ];
    if (!ROOM_MODES.some(([id]) => id === s.mode)) s.mode = ROOM_MODES[0][0];
    if (!LENGTHS.some(([v]) => v === s.duration)) s.duration = LENGTHS[0][0];
    const curMap = MAPS.some((m) => m.id === s.map) ? s.map : 'random';
    const note = () => (ROOM_MODES.find(([id]) => id === s.mode)?.[2] ?? '') + (s.mode === 'ffa' ? ' players' : ' · teams fill as players join');
    const p = pop({
      title: 'Create room',
      size: 'lg',
      className: 'rm-pop rm-create',
      body: `<span class="pp-label">Mode</span>
        <div class="rm-tiles" data-hs="mode">${ROOM_MODES.map(([id, n]) => `<button type="button" data-v="${id}" class="${id === s.mode ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>
        <span class="pp-label">Arena</span>
        <div class="rm-maps" data-hs="map">
          <button type="button" data-v="random" class="rm-map rnd ${curMap === 'random' ? 'on' : ''}"><span class="rm-img"></span><b>Random</b></button>
          ${MAPS.map((m) => `<button type="button" data-v="${m.id}" class="rm-map ${curMap === m.id ? 'on' : ''}"><span class="rm-img"><img src="${mapImage(m.id, 'card')}" alt="" decoding="async" draggable="false"></span><b>${esc(m.name)}</b></button>`).join('')}
        </div>
        <span class="pp-label">Length</span>
        <div class="rm-chips" data-hs="len">${LENGTHS.map(([v]) => `<button type="button" data-v="${v}" class="${v === s.duration ? 'on' : ''}">${v / 60}<small>min</small></button>`).join('')}</div>
        ${itemPoolHtml(sanitizeItemPool(s.itemPool))}
        <p class="rm-note">${esc(note())}</p>
        <div class="pp-err" aria-live="polite"></div>`,
      actions: [
        { label: 'Cancel' },
        {
          label: 'Create',
          id: 'go',
          primary: true,
          run: (h) => {
            saveSettings(s);
            if (mode !== 'online') q<HTMLButtonElement>('[data-m=online]').click();
            void runRoom(h, () => ctx.onCreateRoom(), 'Creating', 'Create');
            return false;
          },
        },
      ],
    });
    // crate pool (also used by solo matches): saved with the other setup choices
    bindItemPool(p.el, (v) => {
      if (v) s.itemPool = v;
      else delete s.itemPool;
      saveSettings(s);
    });
    p.el.querySelectorAll<HTMLElement>('[data-hs]').forEach((box) =>
      box.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
        b.addEventListener('click', () => {
          const v = b.dataset.v!;
          if (box.dataset.hs === 'mode') s.mode = v;
          else if (box.dataset.hs === 'map') s.map = v;
          else s.duration = Number(v);
          box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          p.q('.rm-note').textContent = note();
          p.q('.pp-err').textContent = '';
          saveSettings(s);
          drawSetup();
        }),
      ),
    );
  }

  function openQuickSettings() {
    const seg = <T,>(key: string, items: [T, string][], get: () => T) =>
      `<div class="pp-seg" data-seg="${key}">${items.map(([v, n], i) => `<button data-i="${i}" class="${v === get() ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    const range = (key: string, label: string, v: number, min: number, max: number, step: number, out: string) =>
      `<label class="pp-row"><span>${label}</span><input class="pp-range" type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${v}" style="--p:${((v - min) / (max - min)) * 100}%"/><output>${out}</output></label>`;
    const qualities: [GfxPreset, string][] = [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High'], ['ultra', 'Ultra']];
    const skills: [number, string][] = DIFFICULTY_NAMES.map((n, i) => [i, n]);
    const lengths = LENGTHS;
    const tSchemes: [TouchScheme, string][] = [['joystick', 'Joystick'], ['arrows', 'Arrows']];
    const shadowOpts: [boolean, string][] = [[true, 'On'], [false, 'Off']];
    const muteOpts: [boolean, string][] = [[false, 'On'], [true, 'Muted']];
    const p = pop({
      title: 'Settings',
      kicker: 'Quick setup',
      icon: I.gear,
      body: `<span class="pp-label">Graphics</span>${seg('quality', qualities, () => s.gfxPreset)}
        <div class="pp-row"><span>Shadows</span>${seg('shadows', shadowOpts, () => s.shadows !== 'off')}</div>
        <span class="pp-label">Audio</span>
        <div class="pp-row"><span>Sound</span>${seg('mute', muteOpts, () => s.muteAll)}</div>
        ${range('master', 'Master', s.master, 0, 1, 0.01, String(Math.round(s.master * 100)))}
        ${range('menuMusic', 'Menu music', s.menuMusic, 0, 1, 0.01, String(Math.round(s.menuMusic * 100)))}
        ${range('matchMusic', 'Match music', s.matchMusic, 0, 1, 0.01, String(Math.round(s.matchMusic * 100)))}
        ${range('sfx', 'Effects', s.sfx, 0, 1, 0.01, String(Math.round(s.sfx * 100)))}
        <span class="pp-label">Solo match</span>
        ${range('bots', 'Bots', s.bots, 1, 11, 1, String(s.bots))}
        <div class="pp-row"><span>Skill</span>${seg('difficulty', skills, () => s.difficulty)}</div>
        <div class="pp-row"><span>Length</span>${seg('duration', lengths, () => s.duration)}</div>
        <div class="pp-row"><span>Weapons</span><button type="button" class="ipool-open" data-ipool-open>${esc(itemPoolSummary(sanitizeItemPool(s.itemPool)))}</button></div>
        ${isTouchDevice() || touchForced() ? `<span class="pp-label">Touch controls</span><div class="pp-row"><span>Scheme</span>${seg('tscheme', tSchemes, () => touchPrefs().scheme)}</div><div class="pp-row"><span>Layout</span><button type="button" class="ipool-open" data-tlayout>Edit layout</button></div>` : ''}`,
      actions: [{ label: 'All settings', run: () => leave(ctx.openSettings) }, { label: 'Done', primary: true }],
    });
    const setters: Record<string, [unknown[], (v: any) => void]> = {
      quality: [
        qualities.map((x) => x[0]),
        (v: GfxPreset) => {
          s.gfxPreset = v;
          applyGfxTier(s, v === 'auto' || v === 'custom' ? detectTier() : v);
          applyGfx(s);
        },
      ],
      shadows: [
        shadowOpts.map((x) => x[0]),
        (v: boolean) => {
          s.shadows = v ? (s.gfxTier === 'high' || s.gfxTier === 'ultra' ? 'high' : 'low') : 'off';
          s.gfxPreset = 'custom';
          applyGfx(s);
        },
      ],
      mute: [
        muteOpts.map((x) => x[0]),
        (v: boolean) => {
          s.muteAll = v;
          window.dispatchEvent(new CustomEvent('bka:audio', { detail: s }));
        },
      ],
      difficulty: [skills.map((x) => x[0]), (v) => (s.difficulty = v)],
      duration: [lengths.map((x) => x[0]), (v) => (s.duration = v)],
      tscheme: [tSchemes.map((x) => x[0]), (v: TouchScheme) => saveTouchPrefs({ scheme: v })],
    };
    p.el.querySelector('[data-tlayout]')?.addEventListener('click', () => openTouchEditor());
    p.el.querySelectorAll<HTMLElement>('[data-seg]').forEach((box) =>
      box.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
        b.addEventListener('click', () => {
          const [vals, set] = setters[box.dataset.seg!];
          set(vals[Number(b.dataset.i)]);
          box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          saveSettings(s);
          drawSetup();
        }),
      ),
    );
    p.el.querySelectorAll<HTMLInputElement>('.pp-range').forEach((r) =>
      r.addEventListener('input', () => {
        const v = Number(r.value);
        const k = r.dataset.k as 'master' | 'menuMusic' | 'matchMusic' | 'sfx' | 'bots';
        s[k] = v;
        const min = Number(r.min);
        const max = Number(r.max);
        r.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
        (r.nextElementSibling as HTMLElement).textContent = k === 'bots' ? String(v) : String(Math.round(v * 100));
        saveSettings(s);
        if (k !== 'bots') window.dispatchEvent(new CustomEvent('bka:audio', { detail: s })); // volumes apply live
        drawMode();
      }),
    );
    const wb = p.el.querySelector<HTMLButtonElement>('[data-ipool-open]');
    wb?.addEventListener('click', () =>
      openItemPoolPopup(sanitizeItemPool(s.itemPool), (v) => {
        if (v) s.itemPool = v;
        else delete s.itemPool;
        saveSettings(s);
        wb.textContent = itemPoolSummary(v);
      }),
    );
  }

  /** account: name, game ID (copy), link email; no account yet -> the name picker */
  function openSignin() {
    if (getAccount()?.email) openAccountPopup({ onNamePicked: () => drawPlate() });
    else openSignIn({ onGuest: pickName, onDone: () => drawPlate() });
  }

  function openHelp() {
    pop({
      title: 'Controls',
      kicker: 'Blastkart Arena v1.0.0',
      icon: I.info,
      body: `<div class="pp-keys">
          <kbd>W A S D</kbd><span>Throttle, brake and steer</span>
          <kbd>SHIFT</kbd><span>Drift. Release on green for a boost</span>
          <kbd>SPACE</kbd><span>Fire held item</span>
          <kbd>ESC</kbd><span>Pause</span>
          <kbd>ENTER</kbd><span>Play from the lobby</span>
        </div>
        <span class="pp-label">Credits</span>
        <div class="pp-kv"><span>Design and code</span><b>Blastkart team</b><span>Rendering</span><b>three.js</b><span>Type</span><b>Saira Extra Condensed, Barlow</b></div>`,
      actions: [{ label: 'Close', primary: true }],
    });
  }

  const openLegal = (which: 'privacy' | 'terms') =>
    pop({
      title: which === 'privacy' ? 'Privacy' : 'Terms',
      kicker: 'Blastkart Arena',
      icon: I.info,
      size: 'sm',
      body:
        which === 'privacy'
          ? `<p class="pp-p">Your pilot name, settings and progress are stored only in this browser (localStorage).</p><p class="pp-p">Online play sends your name and kart state to the match server for the length of a match. Nothing else is collected.</p>`
          : `<p class="pp-p">Race fair, keep names friendly, no cheats or exploits in online rooms.</p><p class="pp-p">Coins and cores are virtual and have no real-world value.</p>`,
      actions: [{ label: 'Got it', primary: true }],
    });

  // shop / daily / collection live in src/ui/collection.ts
  setCollectionContext({ settings: s, onLookChange: () => { ctx.onLookChange(); drawPlate(); } });
  function openShop() {
    cxShop(overlayRoot());
  }
  function openDaily() {
    cxDaily(overlayRoot());
  }
  function openCollection(tab?: string) {
    cxCollection(overlayRoot(), (tab as Parameters<typeof cxCollection>[1]) ?? 'livery');
  }

  function openProfile() {
    showPanel('profile');
  }

  // ---------------------------------------------------------------- actions
  let leaving = false;
  /** Panels slide back to their corners, then `go` runs (garage / full settings). */
  const leave = (go: () => void) => {
    if (leaving) return;
    if (reduceMotion()) return go();
    leaving = true;
    root.classList.add('ld-out');
    menuEl?.classList.add('ld-leaving');
    setTimeout(() => {
      menuEl?.classList.remove('ld-leaving');
      go();
    }, 230);
  };
  /** PLAY: button fires, panels retreat to their corners, the kart launches, then the match intro wipes in. */
  const toMatch = (go: () => void) => {
    if (leaving) return;
    leaving = true;
    saveSettings(s);
    const md = MODES.find((m) => m.id === s.mode) ?? MODES[0];
    const who = isVersus(md.id) ? `${s.teamSize}v${s.teamSize}` : mode === 'solo' ? `Solo vs ${s.bots} bots` : `Online · ${regionRow()[1]}`;
    // online quick play shows the matchmaking screen instead (main.ts); the match intro follows once a room is found
    const intro = () => mode === 'online' ? undefined : showMatchIntro({ mode: md.id, map: s.map, sub: `${who} · ${lenLabel(s.duration)}`, auto: 2600 });
    window.dispatchEvent(new CustomEvent('bka:launch', { detail: { mode: md.id, map: s.map } }));
    if (reduceMotion()) {
      intro();
      go();
      return;
    }
    q('.ld-play').classList.add('fire');
    root.classList.add('ld-out');
    // let the garage preview drive the kart out if it supports it; otherwise a CSS surge stands in
    const pv = (KartPreview as unknown as { current?: { driveOut?: () => void; rev?: () => void } }).current;
    if (typeof pv?.driveOut === 'function') pv.driveOut();
    else if (typeof pv?.rev === 'function') pv.rev();
    else menuEl?.classList.add('ld-launch');
    setTimeout(() => {
      intro();
      setTimeout(go, 700); // slabs fully cover the screen by now
    }, 340);
    setTimeout(() => {
      leaving = false;
      menuEl?.classList.remove('ld-launch');
    }, 4000);
  };
  const play = () => toMatch(() => ctx.onPlay(mode));
  const act = (a: string) => {
    switch (a) {
      case 'play': return play();
      case 'host': return openHost();
      case 'join': return openJoin();
      case 'garage': return leave(ctx.openGarage);
      case 'collection': return openCollection();
      case 'settings': return openQuickSettings();
      case 'signin': return openSignin();
      case 'profile': return openProfile();
      case 'shop': return openShop();
      case 'daily': return openDaily();
      case 'assets': return void openAssetPanel(() => void refreshPackButton(q('.ld-pack')));
      case 'inbox': return toggleInbox();
      case 'help': case 'info': return openHelp();
      case 'privacy': case 'terms': return openLegal(a);
      case 'fullscreen':
        if (document.fullscreenElement) void document.exitFullscreen();
        else document.documentElement.requestFullscreen?.().catch(() => notify({ kind: 'warn', title: 'Fullscreen blocked', body: 'Your browser said no. Try F11' }));
        return;
    }
  };
  qa('[data-a]').forEach((b) => b.addEventListener('click', () => act(b.dataset.a!)));
  q('.ld-pilot').addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), act('profile')));
  qa('.ld-foot a').forEach((a) => a.addEventListener('keydown', (e) => e.key === 'Enter' && act(a.dataset.a!)));

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || document.querySelector('.pp, .cx-pop, .cx-modal, [role=dialog]:not([hidden]):not(.ld-net)')) return;
    if (e.code === 'Escape' && !net.hidden) setNet(false);
    else if (e.code === 'Escape' && !picker.hidden) closePicker();
    else if (e.code === 'Escape' && anyPanel()) showPanel(null);
    else if (e.code === 'Escape' && !inbox.hidden) toggleInbox(false);
    else if (e.code === 'Enter' && t === document.body) play();
  };
  document.addEventListener('keydown', onKey);

  // deep link: ?room=CODE opens Join prefilled, then the param is stripped from the URL
  const deep = new URLSearchParams(location.search).get('room');
  let deepT = 0;
  if (deep) {
    const u = new URL(location.href);
    u.searchParams.delete('room');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    deepT = window.setTimeout(() => openJoin(deep.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)), 300);
  }

  // one nudge per session when the daily crate is ready
  let toastTimer = 0;
  if (dailyAvailable() && !sessionStorage.getItem(SESSION_TOAST)) {
    sessionStorage.setItem(SESSION_TOAST, '1');
    toastTimer = window.setTimeout(
      () => notify({ kind: 'reward', eyebrow: 'Daily drop', title: 'Crate ready', body: '100 coins and 1 core inside', duration: 6000, onClick: openDaily, action: { label: 'Claim', run: openDaily } }),
      1100,
    );
  }


  return () => {
    clearTimeout(offerTimer);
    offerLifetime.abort();
    chalView?.destroy();
    sheet?.close();
    clearInterval(pingTimer);
    clearTimeout(deepT);
    window.removeEventListener('bka:look', onLookEvt);
    cancelAnimationFrame(rafId);
    clearTimeout(netOutT);
    document.removeEventListener('pointerdown', onNetDown, true);
    clearTimeout(toastTimer);
    popups.forEach((p) => p.close());
    closeAllPopups();
    window.removeEventListener('bka:profile', onProfile);
    window.removeEventListener('bka:inbox', onInbox);
    window.removeEventListener('bka:account', onAccountEvt);
    window.removeEventListener('bka:friends', drawFriendsMeta);
    clearTimeout(pickT);
    friendsUi.destroy();
    offAcct?.();
    document.removeEventListener('pointerdown', onDocDown, true);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onPickDown, true);
    document.removeEventListener('pointerdown', onPanelDown, true);
    inv.dispose();
    root.remove();
  };
}

/** Exposed for test benches: trigger a landing action programmatically. */
export function clickLanding(action: string) {
  (document.querySelector(`.ld [data-a=${action}]`) as HTMLElement | null)?.click();
}
