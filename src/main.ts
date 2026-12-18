import { inject as injectAnalytics } from '@vercel/analytics';
import { openRoomWeapons } from './ui/itemPool';
import { ITEM_LIST } from './game/items';
import './ui/viewport'; // first: sets --app-h / --ui-scale before any layer lays out
import { ITEMS, sanitizeItemPool, type ItemId } from './game/items';
import { openTeamLobby } from './ui/lobby';
import { bootDone, bootProgress, bootTrack } from './ui/boot';
import { showMatchIntro } from './ui/intro';
import { botsForTeamSize, teamOf, TEAMS, VERSUS_MODES } from './game/modes';
import './brand/fonts';
import './style.css';
import { createRenderer } from './game/render';
import { Match } from './game/match';
import { showResultBanner } from './game/victory';
import { MAPS, getMap } from './game/maps';
import { BODIES } from './game/cosmetics';
import { GameAudio, SFX_NAMES } from './audio/audio';
import { showMainMenu, type MainMenuHandle, type PlayMode } from './ui/menu';
import { showResults, type ResultsReward } from './ui/results';
import { showPause } from './ui/pause';
import { rank } from './ui/hud';
import { setTouchMatchProbe } from './ui/touch';
import { addCoins, addXp, CHALLENGE_POOL, equippedVictory, getProfile, recordMatch, WEEKLY_POOL } from './ui/profile';
import { toastChallenges } from './ui/challengeToast';
import { notify, callout, NOTIFY_ICONS, type NotifyKind, type NotifyOpts } from './ui/notify';
import { qaUnlocked, reloadIfStale } from './buildCheck';
import { initAssetPack } from './ui/assetPack';
import { applyGfxTier, loadSettings, lookFromSettings, saveSettings, type Settings } from './settings';
import { NetClient, RemoteKartSync, serverAwake, type RoomConfig, type VersusModeId } from './net/client';
import type { Controls } from './input';
import { flushInvites, hasPendingInvites, initAccount } from './net/account';
import { initAppMode } from './ui/appmode';
import { showMatchmaking, type MatchmakingHandle } from './ui/matchmaking';
import { attachLobbyInvite, toastInvitesSent } from './ui/friends';
import { applyGfx, countFrame, fpsFloor, gfx, initGfx, onFpsFloor, onGfx } from './gfx';
import { applyHudPrefs } from './ui/hudPrefs';
import { FX } from './game/fx';
import { prewarmMatch } from './game/prewarm';
import { MatchStats } from './game/matchStats';
import { findCatalogItem, getChallenges, LEVEL_ITEMS, levelCoins, xpForLevel } from './ui/profile';
import { requestThumb, thumbKey } from './ui/thumbs3d';

// Vercel Web Analytics: page views + visitors. Only reports on Vercel deployments
// (dev builds log to the console instead of sending).
injectAnalytics({ mode: import.meta.env.PROD ? 'production' : 'development' });

let settings = sanitizeSettings(loadSettings());
initGfx(settings);
applyHudPrefs(settings);
const host = document.getElementById('game')!;
const ui = document.getElementById('ui')!;

const look = createRenderer(host, settings.quality);
const audio = new GameAudio();
audio.applySettings(settings);
audio.setQuality(settings.quality);
// graphics settings apply live: menu edits and Auto's step-downs push through the gfx bus
onGfx((g) => {
  look.applyGfx(g);
  FX.density = g.particles === 'low' ? 0.45 : 1;
});

// browsers need a user gesture before audio can start
const unlock = () => {
  audio.unlock();
  audio.applySettings(settings);
  if (!match) audio.musicMode('menu');
  window.removeEventListener('pointerdown', unlock);
  window.removeEventListener('keydown', unlock);
};
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);
// iOS Safari only resumes an AudioContext from touchend/click (not pointerdown): keep nudging it, it is idempotent
window.addEventListener('touchend', () => audio.unlock(), { passive: true });
// menu UI one-shots (shop unlock reveal etc.) dispatch 'bka:sfx' with an SfxName
window.addEventListener('bka:sfx', (e) => {
  const name = (e as CustomEvent).detail;
  if (SFX_NAMES.includes(name)) audio.playUi(name);
});
// settings screens dispatch 'bka:audio' after an audio slider / toggle changes: apply it live
window.addEventListener('bka:audio', (e) => audio.applySettings((e as CustomEvent<Settings | undefined>).detail ?? settings));

let match: Match | null = null;
// the touch pad's RESET button / dead state follow the running match (no test hook needed for that)
setTouchMatchProbe(() => match);
let menu: MainMenuHandle | null = null;
let closeOverlay: (() => void) | null = null;
let net: NetClient | null = null;
let lastMode: PlayMode = 'solo';
let lastRoom: string | undefined;
/** versus room setup the host created (so "Race again" re-opens / rejoins the same room) */
let lastCreate: RoomConfig | undefined;
/**
 * Code of the private room this tab is in (created, or joined by code / invite); '' in solo and quick play (matchmade
 * rooms are not shared by code). While set it is mirrored into the address bar as ?room=CODE (the same link the lobby's
 * LINK button copies; the landing opens Join prefilled from it and strips it) and shown on the pause screen.
 */
let shareRoom = '';
function setShareRoom(code: string) {
  if (code === shareRoom) return;
  shareRoom = code;
  try {
    const u = new URL(location.href);
    if (code) u.searchParams.set('room', code);
    else u.searchParams.delete('room');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash); // no navigation, no history entry
  } catch {
    /* sandboxed frame without history access: the code still shows in the lobby and on the pause screen */
  }
}
/** bumped by every start()/openMenu(): a start() that resumes after an await checks it so double clicks / quit-while-loading never spawn a second match */
let startSeq = 0;
/** matches already rewarded (finish() must never pay out twice) */
const finished = new WeakSet<Match>();
/** the match being pre-warmed behind the loading screen: the frame loop neither updates nor draws it */
let warming: Match | null = null;
/** results-screen stats (damage, crates, captures, time alive) for the running match */
let stats: MatchStats | null = null;
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function pickMap(s: Settings) {
  return s.map === 'random' || !MAPS.some((m) => m.id === s.map) ? MAPS[Math.floor(Math.random() * MAPS.length)] : getMap(s.map);
}

function openMenu() {
  startSeq++;
  teardown();
  audio.musicMode('menu');
  applyGfx(settings);
  menu = showMainMenu({
    settings,
    onPlay: (mode, s) => start(mode, s),
    // the server picks the room code (unambiguous alphabet, collision-checked). Team Battle / Capture the Core
    // selected: a versus room (host lobby, up to 8v8); anything else: a private free-for-all code room.
    // Both return start()'s promise: null once in, or the error line shown ("Room not found", ...).
    onCreateRoom: (s) =>
      start('online', s, '', {
        mode: VERSUS_MODES.some((vm) => vm.id === s.mode) ? (s.mode as VersusModeId) : 'ffa',
        map: s.map,
        duration: s.duration,
        ...(sanitizeItemPool(s.itemPool) ? { items: sanitizeItemPool(s.itemPool)! } : {}),
      }),
    onJoinRoom: (code, s) => start('online', s, code.trim().toUpperCase(), undefined, { join: true }),
  });
}

/** keepNet: back to a versus room lobby on the same connection (rematch) */
function teardown(keepNet = false) {
  closeOverlay?.();
  closeOverlay = null;
  menu?.destroy();
  menu = null;
  if (keepNet) match?.o.online?.sync.dispose();
  stats?.dispose();
  stats = null;
  warming = null;
  match?.dispose();
  match = null;
  look.renderer.renderLists.dispose(); // drop render lists that still point at the old scene
  if (!keepNet) {
    net?.disconnect();
    net = null;
    setShareRoom(''); // left the room: the address bar goes back to the plain page
  }
  // a quit from the pause menu leaves the context suspended and the engine loop at its last pitch
  audio.stopEngine();
  audio.resume();
}

/** Player-facing line for a failed room connect. */
function roomError(msg: string, rematch: boolean) {
  switch (msg) {
    case 'room not found':
      return rematch ? 'Room closed' : 'Room not found';
    case 'room full':
      return 'Room is full';
    case 'server busy':
      return 'Too many rooms open. Try later';
    case 'connect timeout':
      return 'No answer from server';
    case 'protocol version mismatch':
      return 'Update the game (reload)';
    default:
      return 'Server offline';
  }
}

/**
 * Resolves null once the match (or lobby) is up, or the error line shown for a failed explicit Create / Join
 * (those go back to the menu; only quick online Play falls back to a solo match).
 * opts.reuse: stay on this connection (versus rematch: back to the room lobby).
 */
async function start(mode: PlayMode, s: Settings, room?: string, create?: RoomConfig, opts: { join?: boolean; reuse?: NetClient; rematch?: boolean } = {}): Promise<string | null> {
  const seq = ++startSeq;
  s = sanitizeSettings(s);
  settings = s;
  saveSettings(s);
  audio.applySettings(s);
  applyGfx(s);
  applyHudPrefs(s);
  lastMode = mode;
  lastRoom = room;
  lastCreate = create;
  const reuse = mode === 'online' && opts.reuse?.connected ? opts.reuse : null;
  // a tab left open across a deploy still runs the old bundle: going online on it meets a newer server and shows
  // bugs that are already fixed. Reload onto the deployed build first (a join by code survives it: ?room=CODE opens
  // the Join popup prefilled). Never mid-room (reuse), at most once per deployed build.
  if (mode === 'online' && !reuse) {
    if (room && !create) {
      const u = new URL(location.href);
      u.searchParams.set('room', room.toUpperCase());
      const before = location.href;
      history.replaceState(null, '', u);
      if (await reloadIfStale()) return null;
      history.replaceState(null, '', before);
    } else if (await reloadIfStale()) return null;
    if (seq !== startSeq) return null;
  }
  // connecting from the menu: keep it (and its Create / Join popup spinner) up until the server answers,
  // so a refused code shows inline in the popup instead of bouncing through a reload of the menu
  const fromMenu = mode === 'online' && !reuse && !!menu;
  if (!fromMenu) teardown(!!reuse);

  let online: { net: NetClient; sync: RemoteKartSync; versus?: boolean } | undefined;
  if (reuse) {
    net = reuse;
    online = { net: reuse, sync: new RemoteKartSync(reuse), versus: !!reuse.room };
  } else if (mode === 'online') {
    const n = new NetClient();
    const sync = new RemoteKartSync(n);
    const explicit = room !== undefined || !!create;
    // quick play: matchmaking queue (real pilots first, bots after the server's 10 s wait) with its own screen
    let mm: MatchmakingHandle | null = null;
    let cancelled = false;
    if (!explicit) {
      mm = showMatchmaking({
        me: s.name || 'Pilot',
        onCancel: () => {
          cancelled = true;
          n.disconnect(); // rejects the pending connect
        },
      });
      const m = mm;
      n.on('queue', (q) => m.update(q));
    }
    try {
      const look = lookFromSettings(s); // equipped body merged with its own saved look
      // A free-tier game server sleeps when nobody plays and needs 30-60 s to wake: longer than any connect timeout.
      // The first player after a quiet spell got "No answer from server" on Create / Join, or was dropped into a
      // solo match from Play. Wait for it (with a note) instead; offline devices skip straight to the normal error.
      if (navigator.onLine !== false && !(await serverAwake(2500))) {
        toastGlobal('Waking the server', 'info', { body: 'First match after a quiet spell. This can take up to a minute', icon: NOTIFY_ICONS.signal });
        const t0 = performance.now();
        while (performance.now() - t0 < 75000 && seq === startSeq && !cancelled && !(await serverAwake(4000))) await new Promise((r) => setTimeout(r, 2000));
        if (cancelled) throw new Error('cancelled');
      }
      // the queue wait (10 s) plus a sleeping free-tier server waking up
      const res = await n.connect(s.name || 'Pilot', look, room || undefined, { create, join: opts.join, queue: !explicit, timeoutMs: explicit ? 8000 : 45000 });
      if (mm && seq === startSeq) await mm.done();
      if (seq !== startSeq) {
        mm?.close();
        n.disconnect();
        sync.dispose();
        return null;
      }
      if (fromMenu) teardown();
      // friends invited from the menu (FRIENDS > Invite) get their invite now that the room exists
      if (explicit && hasPendingInvites()) void flushInvites().then(toastInvitesSent);
      net = n;
      online = { net: n, sync, versus: !!n.room };
      if (res.roomCode && explicit) lastRoom = res.roomCode; // "Race again" returns to the same room
      setShareRoom(explicit ? res.roomCode : '');
      if (res.roomCode && !n.room && explicit) toastGlobal('Room open', 'success', { sub: `ROOM ${res.roomCode}`, copy: res.roomCode, body: 'Share the code so friends can join' });
    } catch (e) {
      mm?.close();
      n.disconnect();
      sync.dispose();
      if (seq !== startSeq) return null;
      if (cancelled) {
        openMenu();
        return null;
      }
      if (explicit) {
        // explicit Create / Join: say what went wrong (never a surprise solo match). From the menu the popup
        // shows the returned line inline; elsewhere (rematch from results) toast it and go to the menu.
        const line = roomError((e as Error).message, !!opts.rematch);
        if (!fromMenu || !menu) {
          toastGlobal(line, 'error');
          openMenu();
        }
        return line;
      }
      if (fromMenu) teardown();
      toastGlobal('Server offline', 'warn', { body: 'Starting a solo match instead', icon: NOTIFY_ICONS.signal });
      mode = 'solo';
    }
  }
  // versus room: wait in the room lobby until the server starts the match (late joiners go straight in)
  if (online?.versus) {
    const go = await onlineLobby(online.net, s);
    if (seq !== startSeq) return null;
    if (!go) {
      openMenu();
      return null;
    }
  }
  const vsRoom = online?.versus ? online.net.room : null;
  // private FFA code room: the host's arena + round length come with the match info (quick play: proving)
  const ffaRoom = online && !vsRoom && online.net.match?.map ? online.net.match : null;
  const mapDef = vsRoom ? getMap(vsRoom.map) : online ? getMap(ffaRoom?.map ?? 'proving') : pickMap(s);
  const intro = showMatchIntro({ mode: vsRoom ? vsRoom.mode : online ? 'ffa' : s.mode, map: mapDef.id });
  let roster: { team: 0 | 1; name: string; color: string; number?: number }[] | undefined;
  if (mode === 'solo' && VERSUS_MODES.some((vm) => vm.id === s.mode)) {
    const ss = s;
    let lineup: ReturnType<ReturnType<typeof openTeamLobby>['roster']> = [];
    const go = await new Promise<boolean>((res) => {
      const lobby = openTeamLobby(document.body, {
        teamSize: ss.teamSize,
        playerName: ss.name || 'Pilot',
        playerLook: { paint: ss.paint, number: ss.number, helmet: ss.helmet, look: lookFromSettings(ss) },
        sfx: (n) => audio.play(n),
        scene3d: !gfx().lobbyLite && gfx().shadows !== 'off',
        duration: ss.duration,
        mapId: mapDef.id,
        modeId: ss.mode,
        onTeamSize: (n) => {
          ss.teamSize = n;
          saveSettings(ss);
        },
        onReady: () => {
          lineup = lobby.roster();
          lobby.close();
          res(true);
        },
        onLeave: () => {
          lobby.close();
          res(false);
        },
      });
    });
    if (seq !== startSeq) return null;
    if (!go) {
      intro.cancel();
      openMenu();
      return null;
    }
    roster = lineup;
  }
  // ---- loading screen stages (each one real; the page paints between them)
  const stale = () => seq !== startSeq;
  // canvas-drawn signage/liveries need the brand fonts ready before textures are painted
  intro.stage('fonts', 0.2);
  await Promise.all([
    document.fonts.load('italic 900 100px "Saira Extra Condensed"'),
    document.fonts.load('700 40px "Barlow Condensed"'),
  ]).catch(() => undefined);
  if (stale()) return null; // superseded (double click / Race again spam / quit while loading)
  intro.stage('arena', 0.05, mapDef.name);
  await nextFrame();
  await nextFrame();
  if (stale()) return null;

  performance.mark('bk-load-arena');
  const arena = mapDef.build(look.renderer);
  try {
    performance.measure('bk-load-arena', 'bk-load-arena');
  } catch {
    /* marks cleared */
  }
  intro.stage('arena', 1);
  await nextFrame();
  if (stale()) {
    disposeObject(arena.group);
    return null;
  }

  let ms: Settings = s;
  if (s.mode === 'hotbomb') ms = { ...ms, duration: Math.max(ms.duration, 420) };
  if (VERSUS_MODES.some((vm) => vm.id === s.mode) && !online) ms = { ...ms, bots: botsForTeamSize(s.teamSize) };
  if (vsRoom) ms = { ...ms, mode: vsRoom.mode, duration: vsRoom.duration, map: vsRoom.map };
  else if (ffaRoom) ms = { ...ms, mode: 'ffa', map: mapDef.id, ...(ffaRoom.duration ? { duration: ffaRoom.duration } : {}) };
  intro.stage('grid', 0.1);
  performance.mark('bk-load-grid');
  const m = new Match({
    look,
    audio,
    settings: ms,
    map: mapDef,
    ui,
    online,
    roster: online ? undefined : roster,
    arena,
    onEnd: (mm) => finish(mm),
  });
  match = m;
  warming = m;
  try {
    performance.measure('bk-load-grid', 'bk-load-grid');
  } catch {
    /* marks cleared */
  }
  stats = new MatchStats(m);
  intro.setGrid(
    m.karts.map((k) => ({
      name: k.name,
      number: k.look.number,
      helmet: k.look.helmet,
      paint: k.look.paint,
      team: teamOf(k) >= 0 ? teamOf(k) : ((k as typeof k & { rosterTeam?: number }).rosterTeam ?? -1),
      me: k === m.player,
      bot: k.isBot,
    })),
  );
  intro.stage('grid', 1, `${m.karts.length} karts`);
  await nextFrame();
  if (stale() || match !== m) return null;

  // models, sky, textures, shaders: pre-warmed so the flyover and the first fights never stall
  performance.mark('bk-load-warm');
  try {
    await prewarmMatch(m, look, (id, f, d) => intro.stage(id, f, d), () => stale() || match !== m, equippedVictory());
  } catch (e) {
    console.warn('[load] prewarm failed', e);
  }
  if (stale() || match !== m) return null;

  // audio: the context must be running before the countdown beeps (a suspended one would queue them)
  intro.stage('audio', 0.3);
  const ctx = audio.ctx as AudioContext | null;
  if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
    await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 400))]);
  }
  intro.stage('audio', 1);
  performance.mark('bk-load-done');
  try {
    performance.measure('bk-load', 'bk-load-arena', 'bk-load-done');
  } catch {
    /* marks cleared */
  }
  if (stale() || match !== m) return null;
  warming = null;
  // reveal once the first frame of the match has been drawn: the picture dissolves into the live flyover
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (match !== m) return;
      audio.play('load_whoosh');
      void intro.done();
    }),
  );
  return null;
}

/** Frees an object tree that never made it into a match (a load superseded mid-way). */
function disposeObject(o: { traverse(cb: (x: unknown) => void): void }) {
  o.traverse((x) => {
    const mm = x as { geometry?: { dispose(): void }; material?: { dispose(): void } | { dispose(): void }[] };
    mm.geometry?.dispose();
    if (Array.isArray(mm.material)) mm.material.forEach((t) => t.dispose());
    else mm.material?.dispose();
  });
}

/** "BLAZE wins 25–18" / "Draw 12–12" / "ION wins (forfeit)" for a finished versus room match */
function versusResultLine(n: NetClient) {
  const r = n.result;
  if (!r) return '';
  const names = ['BLAZE', 'ION'];
  const sc = `${r.teams[0]}–${r.teams[1]}`;
  if (r.winner !== 0 && r.winner !== 1) return `Draw ${sc}`;
  return r.reason === 'forfeit' ? `${names[r.winner]} wins (forfeit)` : `${names[r.winner]} wins ${sc}`;
}

function finish(m: Match) {
  if (finished.has(m)) return;
  finished.add(m);
  // versus room: stay connected; the server returns the room to its lobby and "Race again" goes back there
  // players who left during the round are still ranked: their KOs and damage count
  const board = m.departed.length ? [...m.karts, ...m.departed] : m.karts;
  const ranked = m.runner ? m.runner.rank(board) : rank(board);
  const pos = ranked.indexOf(m.player);
  const p = m.player;
  let boost = 1;
  try {
    boost = Number(getProfile().xpBoost);
  } catch {
    /* corrupt profile: no boost */
  }
  const xp = Math.round((40 + p.kills * 25 + Math.max(0, 4 - pos) * 15) * (Number.isFinite(boost) && boost > 0 ? boost : 1));
  const coins = 10 + p.kills * 5 + (pos === 0 ? 50 : pos > 0 && pos < 3 ? 20 : 0);
  // snapshot level / xp / challenges so the results can animate exactly what this match paid
  let before = { level: 1, xp: 0 };
  let chBefore = new Map<string, number>();
  try {
    const pr = getProfile();
    before = { level: pr.level, xp: pr.xp };
    chBefore = new Map(getChallenges().map((c) => [c.id, c.progress]));
  } catch {
    /* corrupt profile */
  }
  // a broken profile must never cost the player their results screen (soft-lock on 'ended')
  try {
    addXp(xp);
    addCoins(coins);
    const rec = recordMatch({ mode: m.runner.mode.id, position: pos, kills: p.kills, map: m.o.map.id, xp, coins });
    if (rec.completed.length) toastChallenges(m, rec.completed.map((id) => CHALLENGE_POOL.find((d) => d.id === id) ?? WEEKLY_POOL.find((d) => d.id === id)!).filter(Boolean));
  } catch (e) {
    console.error('reward bookkeeping failed', e);
  }
  const vsNet = m.o.online?.versus ? m.o.online.net : null;
  const vsLine = vsNet ? versusResultLine(vsNet) : '';
  const subtitle = `${vsLine ? `${vsLine} · ` : ''}${m.runner.mode.name} · ${m.o.map.name}`;
  // winner's victory animation (equipped cosmetic) plays before the results; local visuals only
  let won = false;
  try {
    won = m.localWin();
  } catch {
    /* never block the results */
  }
  const team = teamOf(p);
  const teamMode = Array.isArray((m.runner.mode as { teamScore?: unknown }).teamScore) && team >= 0;
  const reward = rewardSince(before, chBefore);
  const tmode = m.runner.mode as { teamScore?: number[]; netWinner?: number };
  const winnerSide = teamMode && tmode.teamScore ? (tmode.netWinner ?? (tmode.teamScore[0] > tmode.teamScore[1] ? 0 : tmode.teamScore[1] > tmode.teamScore[0] ? 1 : -1)) : null;
  const vsRes = vsNet?.result;
  const teamInfo =
    teamMode && winnerSide !== null
      ? {
          winner: vsRes ? (vsRes.winner === 0 || vsRes.winner === 1 ? vsRes.winner : -1) : winnerSide,
          scores: (vsRes ? [vsRes.teams[0], vsRes.teams[1]] : [tmode.teamScore![0], tmode.teamScore![1]]) as [number, number],
          mine: team,
          forfeit: vsRes?.reason === 'forfeit',
        }
      : null;
  // podium renders: queue the top three karts now so they are ready by the time the results open
  for (const k of ranked.slice(0, 3)) {
    try {
      requestThumb(thumbKey('results:podium', k.look, 'kart'), k.look, 'kart');
    } catch {
      /* the podium falls back to helmet plates */
    }
  }
  const st = stats;
  setTimeout(async () => {
    if (match !== m) return;
    // online matches can end underneath an open pause menu
    closeOverlay?.();
    closeOverlay = null;
    audio.resume();
    m.hud.destroy();
    m.clearOverlays();
    if (won) {
      try {
        await m.playVictory(equippedVictory(), teamMode ? `Team ${TEAMS[team]?.name ?? ''} wins` : 'First place');
      } catch (e) {
        console.error('victory animation failed', e);
      }
      if (match !== m) return;
    } else {
      // non-winners get a short placement / defeat plate instead (wins stay distinct)
      const tm = m.runner.mode as { teamScore?: number[]; netWinner?: number };
      const w = teamMode && tm.teamScore ? tm.netWinner ?? (tm.teamScore[0] > tm.teamScore[1] ? 0 : tm.teamScore[1] > tm.teamScore[0] ? 1 : -1) : null;
      const n = pos + 1;
      const [title, kicker] =
        w === null
          ? [n > 0 ? `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'} place` : 'Match over', 'Match over']
          : w < 0
            ? ['Draw', 'No winner']
            : ['Defeat', `Team ${TEAMS[w]?.name ?? ''} wins`];
      try {
        await showResultBanner(ui, title, kicker);
      } catch {
        /* never block the results */
      }
      if (match !== m) return;
    }
    closeOverlay = showResults(
      m.karts,
      p.id,
      // versus room: back to the same room's lobby on this connection (a dropped one rejoins by code)
      () => (vsNet?.connected ? start('online', settings, lastRoom, lastCreate, { reuse: vsNet, rematch: true }) : start(lastMode, settings, lastRoom, lastCreate, { rematch: !!vsNet })),
      () => openMenu(),
      ui,
      {
        ranked,
        xp,
        coins,
        subtitle,
        outcome: teamInfo ? (teamInfo.winner < 0 ? 'draw' : teamInfo.winner === team ? 'win' : 'defeat') : pos === 0 ? 'win' : 'place',
        team: teamInfo,
        // online: damage is the server's tally (victim-reported), the same on every player's results screen
        stats: (k) => {
          const s = st ? st.of(k) : undefined;
          return s && k.netDmg !== undefined
            ? { ...s, damage: k.netDmg, alive: k.netAliveSeconds ?? s.alive, captures: k.netCaptures ?? s.captures }
            : s;
        },
        reward,
        lobby: !!vsNet?.connected,
        captures: m.runner.mode.id === 'flag',
        sfx: (n, amt) => audio.play(n, undefined, amt),
        medals: medalsOf(m),
      },
    );
  }, won ? 700 : 1000);
}

/** The player's medals for the results screen (older match builds without medalList(): none). */
function medalsOf(m: Match) {
  try {
    const f = (m as Match & { medalList?: () => { id: string; name: string; count: number }[] }).medalList;
    return typeof f === 'function' ? f.call(m) : [];
  } catch {
    return [];
  }
}

/** What the profile gained since `before` (level-ups, unlocks, challenge ticks) for the results screen. */
function rewardSince(before: { level: number; xp: number }, chBefore: Map<string, number>): ResultsReward | undefined {
  try {
    const pr = getProfile();
    let gained = pr.xp - before.xp;
    let lvCoins = 0;
    const unlocks: string[] = [];
    for (let lv = before.level; lv < pr.level; lv++) {
      gained += xpForLevel(lv);
      lvCoins += levelCoins(lv + 1);
      const key = LEVEL_ITEMS[lv + 1];
      const it = key ? findCatalogItem(key) : null;
      if (it) unlocks.push(it.item.name);
    }
    const challenges = getChallenges()
      .filter((c) => !c.claimed || chBefore.get(c.id) !== c.progress)
      .map((c) => ({ title: c.def.title, before: chBefore.get(c.id) ?? c.progress, after: c.progress, target: c.def.target, weekly: c.weekly }))
      .sort((a, b) => Number(b.after !== b.before) - Number(a.after !== a.before));
    return { xpGained: Math.max(0, gained), levelBefore: before.level, xpBefore: before.xp, levelAfter: pr.level, xpAfter: pr.xp, levelCoins: lvCoins, unlocks, challenges };
  } catch {
    return undefined;
  }
}

/** Clamp values that may come from a corrupt / hand-edited localStorage entry. */
function sanitizeSettings(s: Settings): Settings {
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    ...s,
    bots: Math.round(num(s.bots, 7, 0, 11)),
    duration: num(s.duration, 720, 720, 1800), // 12–30 min
    body: Math.round(num(s.body, 0, 0, BODIES.length - 1)),
    difficulty: Math.round(num(s.difficulty, 1, 0, 2)) as Settings['difficulty'],
    teamSize: Math.round(num(s.teamSize, 4, 1, 8)),
    master: num(s.master, 0.8, 0, 1),
    menuMusic: num(s.menuMusic, 0.5, 0, 1),
    matchMusic: num(s.matchMusic, 0.5, 0, 1),
    sfx: num(s.sfx, 0.9, 0, 1),
    name: typeof s.name === 'string' ? s.name.slice(0, 24) : 'Pilot',
    mode: typeof s.mode === 'string' ? s.mode : 'ffa',
    map: typeof s.map === 'string' ? s.map : 'random',
    quality: s.quality === 'low' || s.quality === 'medium' || s.quality === 'high' ? s.quality : 'high',
  };
}

/**
 * Versus room lobby: live roster from the server ('room' messages), ready / switch side / host start + kick.
 * A dropped socket retries 3x (the server keeps the seat 15 s; the token in sessionStorage reclaims it).
 * Resolves true when the server starts the match ('playing'), false on leave / kick / lost connection / teardown.
 */
function onlineLobby(n: NetClient, s: Settings): Promise<boolean> {
  if (!n.room || n.match?.phase === 'playing') return Promise.resolve(true); // late joiner: straight in
  return new Promise<boolean>((res) => {
    let done = false;
    let reconnecting = false;
    let kicked = '';
    let hostId = n.room!.hostId;
    const code = n.roomCode;
    const offs: (() => void)[] = [];
    const end = (ok: boolean) => {
      if (done) return;
      done = true;
      offs.forEach((f) => f());
      lobby.close();
      if (closeOverlay === abort) closeOverlay = null;
      res(ok);
    };
    const abort = () => end(false);
    const lobby = openTeamLobby(document.body, {
      teamSize: 1,
      playerName: s.name || 'Pilot',
      playerLook: { paint: s.paint, number: s.number, helmet: s.helmet, look: lookFromSettings(s) },
      sfx: (n) => audio.play(n),
      scene3d: !gfx().lobbyLite && gfx().shadows !== 'off',
      duration: n.room!.duration,
      mapId: n.room!.map,
      modeId: n.room!.mode,
      onReady: () => undefined, // the server starts the match
      onLeave: abort,
      online: {
        code,
        setReady: (r) => n.setReady(r),
        switchTeam: (t) => n.setTeam(t),
        movePlayer: (id, t) => n.movePlayer(id, t),
        start: () => n.startRoom(),
        kick: (id) => n.kick(id),
        addBot: (t) => n.addBot(t),
        fillBots: () => n.fillBots(),
        removeBot: (id) => n.removeBot(id),
        chat: (q, as) => n.sendChat(q, as),
        weapons: () => openRoomWeapons(n),
        weaponsLabel: () => {
          const it = n.room?.items;
          return !it || !it.length || it.length >= ITEM_LIST.length ? 'ALL' : `${it.length}/${ITEM_LIST.length}`;
        },
      },
    });
    lobby.setRoom(n.room!, n.id);
    offs.push(attachLobbyInvite()); // INVITE next to COPY / LINK: online friends get a Join toast
    const reconnect = async () => {
      reconnecting = true;
      for (let i = 0; i < 3 && !done; i++) {
        toastGlobal('Reconnecting…', 'warn', { eyebrow: 'Connection', body: 'Holding your seat', icon: NOTIFY_ICONS.signal });
        await new Promise((r) => setTimeout(r, 1500 + i * 1500));
        if (done) return;
        try {
          await n.connect(s.name || 'Pilot', lookFromSettings(s), code, { join: true, timeoutMs: 5000 });
          reconnecting = false;
          if (done) return;
          if (n.match?.phase === 'playing') return end(true);
          if (n.room) lobby.setRoom(n.room, n.id);
          hostId = n.room?.hostId ?? hostId;
          return;
        } catch (e) {
          if ((e as Error).message === 'room not found') break;
        }
      }
      reconnecting = false;
      if (done) return;
      toastGlobal('Connection lost', 'error', { eyebrow: 'Connection', icon: NOTIFY_ICONS.signal });
      end(false);
    };
    offs.push(
      n.on('room', (m) => {
        lobby.setRoom(m.room, n.id);
        if (m.room.hostId !== hostId && m.room.hostId === n.id) toastGlobal('You are host', 'info', { body: 'Pick the map and start when ready' });
        hostId = m.room.hostId;
      }),
      n.on('match', (m) => m.match.phase === 'playing' && end(true)),
      n.on('notice', (m) => toastGlobal(m.msg)),
      n.on('chat', (m) => lobby.chat(m.from, m.q)),
      n.on('error', (m) => {
        if (m.msg === 'kicked' || m.msg === 'room idle') kicked = m.msg;
        else toastGlobal(m.msg === 'team full' ? 'That side is full (8 max)' : m.msg, 'warn');
      }),
      n.on('close', (m) => {
        if (reconnecting || done) return;
        if (m.code === 4011) return end(false); // this seat was taken over by a newer connection (another tab)
        if (kicked || m.code === 4005 || m.code === 4007) {
          toastGlobal(kicked === 'room idle' || m.code === 4007 ? 'Room closed (idle)' : 'Removed by host', 'warn');
          return end(false);
        }
        void reconnect();
      }),
    );
    closeOverlay = abort; // teardown() / openMenu() closes the lobby
  });
}

// FRIENDS > Join / an invite toast's Join: into that friend's private room (leaves a running match)
window.addEventListener('bka:join-room', (e) => {
  const code = String((e as CustomEvent).detail ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (!code) return;
  if (net?.connected && net.roomCode === code) return toastGlobal('Already in that room');
  const fromMenu = !!menu;
  void start('online', settings, code, undefined, { join: true }).then((line) => {
    if (line && fromMenu) toastGlobal(line, 'error'); // elsewhere start() already said it and went to the menu
  });
});

/** Connection / room notices: a toast in menus and lobbies, a centre-top callout mid-match (src/ui/notify.ts). */
function toastGlobal(text: string, kind: NotifyKind = 'info', extra: Partial<NotifyOpts> = {}) {
  if (document.querySelector('.bk-hud')) {
    callout(text, { tone: kind === 'error' ? 'bad' : kind === 'warn' ? 'warn' : kind === 'success' ? 'good' : undefined });
    return;
  }
  notify({ kind, title: text, important: true, ...extra });
}

// pause
function pauseGame() {
  if (!match || match.phase === 'ended' || closeOverlay) return;
  // online matches keep running underneath the pause menu
  if (!net) {
    match.paused = true;
    audio.suspend();
  }
  const m = match;
  closeOverlay = showPause({
    onResume: () => resumeGame(),
    onQuit: () => openMenu(),
    onRestart: net ? undefined : () => match === m && start(lastMode, settings, lastRoom, lastCreate),
    info: () => (match === m ? m.pauseInfo() : null),
    room: net ? shareRoom : '',
    quick: {
      menuMusic: settings.menuMusic,
      matchMusic: settings.matchMusic,
      sfx: settings.sfx,
      muteAll: settings.muteAll,
      preset: settings.gfxPreset,
      shadows: settings.shadows !== 'off',
      apply: (p) => {
        if (p.menuMusic !== undefined) settings.menuMusic = p.menuMusic;
        if (p.matchMusic !== undefined) settings.matchMusic = p.matchMusic;
        if (p.sfx !== undefined) settings.sfx = p.sfx;
        if (p.muteAll !== undefined) settings.muteAll = p.muteAll;
        if (p.preset) {
          applyGfxTier(settings, p.preset);
          settings.gfxPreset = p.preset;
          applyGfx(settings);
        }
        if (p.shadows !== undefined) {
          // on = back to what the quality tier uses (High on high tiers, Low otherwise)
          settings.shadows = p.shadows ? (settings.gfxTier === 'high' || settings.gfxTier === 'ultra' ? 'high' : 'low') : 'off';
          settings.gfxPreset = 'custom';
          applyGfx(settings);
        }
        audio.applySettings(settings);
        saveSettings(settings);
      },
    },
  });
}

function resumeGame() {
  closeOverlay?.();
  closeOverlay = null;
  if (match) match.paused = false;
  audio.resume();
}

window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || e.repeat || !match || match.phase === 'ended') return;
  if (closeOverlay) resumeGame();
  else pauseGame();
});

// leaving the tab / window mid-match pauses a solo match (online keeps running; frame() clamps dt)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !net) pauseGame();
});
window.addEventListener('blur', () => {
  if (!net) pauseGame();
});

window.addEventListener('resize', () => {
  look.resize(window.innerWidth, window.innerHeight);
  match?.chase.resize(window.innerWidth / window.innerHeight);
});

// Test hooks for the automated browser tests (dev/qa). They hand out the live match and `give(item)`, so on the
// public site they were a cheat console: anyone could type __game.give('rocket'). Now: always in dev; on a
// production build only when the page is opened with ?qa=<key> and the key's SHA-256 matches the hash baked into
// the build (VITE_QA_KEY_HASH, set in the host's env; no hash = no hooks at all).
const testHooks = {
  look,
  get match() {
    return match;
  },
  start: (mode: PlayMode = 'solo', patch: Partial<Settings> = {}) => start(mode, { ...settings, ...patch }),
  /** online room: host with `create` (versus setup), join with just the code */
  room: (code: string, create?: RoomConfig, patch: Partial<Settings> = {}) => start('online', { ...settings, ...patch }, code, create),
  get net() {
    return net;
  },
  setControls: (c: Controls | null) => match && (match.override = c),
  /** dev: hand the player (or kart `who`) any item instantly, e.g. __game.give('drone') */
  give: (id: ItemId, who?: number) => {
    if (!match || !(id in ITEMS)) return false;
    const k = who === undefined ? match.player : match.karts.find((o) => o.id === who);
    if (!k) return false;
    match.weapons.giveItem(k, id, false);
    return true;
  },
  /** plays victory animation `id` (default: equipped) on the current match; resolves when it ends */
  victory: (id?: string) => match?.playVictory(id ?? equippedVictory()),
};
if (import.meta.env.DEV) (window as any).__game = testHooks;
else void qaUnlocked().then((ok) => ok && ((window as any).__game = testHooks));

let last = performance.now();
function frame(now: number) {
  // schedule first: one exception in a frame must not kill the loop for the rest of the session
  requestAnimationFrame(frame);
  // Max FPS: skip rAF ticks until a frame's worth of time has passed (2 ms slack so 60 on a 60 Hz screen never drops ticks)
  const cap = gfx().maxFps;
  if (cap && now - last < 1000 / cap - 2) return;
  const dt = Math.min(Math.max(0, (now - last) / 1000), 1 / 20);
  last = now;
  // a match still pre-warming behind the loading screen is neither stepped nor drawn (prewarm draws its own frame)
  if (match && match !== warming) {
    match.update(dt);
    stats?.tick(dt);
    look.render(dt);
    countFrame();
    // hold at least 30 fps on every device: lowers the graphics a step when a live match stays under it
    fpsFloor(now, match.phase === 'playing' && !document.querySelector('.bk-pause'));
  }
}
let floorNoted = false;
onFpsFloor(() => {
  if (floorNoted) return;
  floorNoted = true;
  toastGlobal('Graphics lowered', 'info', { body: 'Keeping the game smooth. Change it in Settings > Graphics' });
});
requestAnimationFrame(frame);

openMenu();
initAppMode(); // phones: fullscreen on first tap, landscape lock, home-screen hint
initAssetPack(); // game asset pack: service worker + current fingerprints (src/ui/assetPack.ts)
initAccount(); // stored account: verify it, open the friends / invites socket
// boot splash: count the brand fonts, then lights out once the menu has had a frame to paint
bootProgress(1, 3);
void Promise.all([
  bootTrack(document.fonts.load('italic 900 100px "Saira Extra Condensed"').catch(() => undefined)),
  bootTrack(document.fonts.load('700 40px "Barlow Condensed"').catch(() => undefined)),
]).finally(() => {
  bootProgress(3, 3);
  requestAnimationFrame(() => requestAnimationFrame(() => void bootDone()));
});
setTimeout(() => void bootDone(), 6000); // never let the splash trap the player
