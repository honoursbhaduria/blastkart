// Blastkart Arena multiplayer relay server (Node ESM + ws).
// Protocol: see src/net/protocol.ts (keep in sync).
// Room kinds: free-for-all (matchmaking, or a private code room via hello.create {mode:'ffa'}; endless 180 s rounds)
// and versus rooms (hello.create {mode:'team'|'flag'}: host + lobby with teams, up to 8v8, uneven sides allowed).
// Only `create` makes a private room (the server picks the code); a code-only hello joins or gets 'room not found'.
// Versus seats survive a drop for 15 s (reclaim with the welcome token, or same name + paint).
// Versus bots: the host adds bot members (lobby addBot / fillBots / removeBot). They count as players (team caps,
// scores) and are always ready; the HOST client drives them and relays their state (CState.b) and events (CEvent.as).
// Accounts (server/accounts.js, storage server/db.js): hello.auth = account token -> the account's name is used and
// a dropped seat is reclaimed by account id. Quick play (hello.queue): players wait up to MM_WAIT_MS for real
// opponents, then bots fill the free-for-all room up to MM_SEATS (the first human hosts and drives them, like versus).
// A /ws socket that starts with {t:'social'} is a presence socket (friends, invites); see accounts.js.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { createStore } from './db.js';
import { createAccounts } from './accounts.js';
import { createEmailProvider } from './email.js';
import { handleChat } from './chat.js';

const PORT = Number(process.env.PORT) || 8787;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MATCH_SECONDS = Number(process.env.MATCH_SECONDS) || 180;
const RESULTS_SECONDS = Number(process.env.RESULTS_SECONDS) || 10;
const CRATE_RESPAWN_MS = (Number(process.env.CRATE_RESPAWN_SECONDS) || 6) * 1000;
const MAX_PLAYERS = 12; // free-for-all rooms
const MAX_PLAYERS_VS = 16; // versus rooms: up to 8v8
const MAX_TEAM = 8;
const COUNTDOWN_MS = 3000; // lobby lights before a versus match
const CLIENT_INTRO_MS = 4000; // clients run their own 3-2-1 after the lights: the clock starts after it
const VS_MIN_SECONDS = Number(process.env.VS_MIN_SECONDS) || 720;
const VS_MAX_SECONDS = 1800;
const LOBBY_PER_SEC = 8;
const CAP_COOLDOWN_MS = 4000;
/** hit reports still accepted this long after a match ended (they were on the wire at the whistle) */
const HIT_GRACE_MS = 2000;
/** NetState.f bit: the player's tab is hidden / their game stopped (src/net/protocol.ts F_AWAY) */
const F_AWAY = 64;
/** away this long (game not running) -> removed from the room; their row stays for the results */
const AWAY_KICK_MS = (Number(process.env.AWAY_KICK_SECONDS) || 60) * 1000;
/** Capture the Core: a dropped core that nobody touches returns to its pedestal after this long */
const CORE_RETURN_MS = (Number(process.env.CORE_RETURN_SECONDS) || 10) * 1000;
const SEAT_GRACE_MS = Number(process.env.SEAT_GRACE_MS) || 15000; // a dropped versus player keeps id/team/host/score this long
const MAX_ROOMS_PER_IP = 8; // private rooms alive per creating address
const MAX_CONN_PER_IP = Number(process.env.MAX_CONN_PER_IP) || 32; // open sockets per address (LAN parties / school NAT fit)
const MAX_CONN = Number(process.env.MAX_CONN) || 1500; // whole-server socket cap (free instance memory)
const LOBBY_IDLE_MS = 30 * 60 * 1000; // a versus lobby with no action for this long is closed
const READY_APPLY_MS = 250; // rate-dropped ready toggles settle to the last click at this pace
const DEFAULT_TEAM_SIZE = 4; // versus: seats per side FILL WITH BOTS fills up to (more if a side already has more)
const RATE_PER_BOT = 30; // extra messages/s the host may send per bot it drives (bot fire events)
const BOT_NAMES = ['Vortex', 'Rook', 'Kestrel', 'Blitz', 'Nova', 'Havoc', 'Sable', 'Torque', 'Jinx', 'Ronin', 'Piston', 'Mako', 'Cinder', 'Wraith', 'Gauge', 'Ember'];
const BOT_PAINTS = ['#e8471c', '#f2b705', '#1e88e5', '#2bb673', '#8e44ff', '#ff3d8b', '#e6e9ef', '#262a33', '#00bfa6', '#b3122e'];
const BOT_HELMETS = ['#f5f6f8', '#111318', '#ffcc00', '#ff5a1f', '#2d7dff', '#43d17a', '#e0245e', '#9b59ff'];
/** versus modes and their team score target (team = eliminations, flag = core captures) */
const VS_MODES = { team: { target: 25 }, flag: { target: 3 } };
const MAPS = ['proving', 'stadium', 'foundry', 'harbor', 'desert', 'sluice', 'tidebreak', 'junction'];
const MAX_CRATES = 64;
const SNAP_MS = 50; // 20 Hz
const HEARTBEAT_MS = 5000;
const HEARTBEAT_MISSES = 4; // ~20 s without a pong drops the socket
const MAX_MSG_BYTES = 4096;
const RATE_PER_SEC = 80;
const RATE_KICK_STRIKES = 5;
const PROTOCOL_VERSION = 1;
/** quick play: total karts in a matchmade room (humans + bots) and how long the queue waits for humans */
const MM_SEATS = Math.max(2, Math.min(12, Number(process.env.MM_SEATS) || 8));
const MM_WAIT_MS = Number(process.env.MM_WAIT_MS) || 10000;
const ITEMS = new Set(['rocket', 'blaster', 'mine', 'pulse', 'shield', 'nitro', 'harpoon', 'slick', 'lance', 'mortar', 'ram', 'carom', 'drone', 'emp', 'magnet']);

const now = () => Date.now();
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = (v) => Math.round(v * 100) / 100;
const HEX = /^#[0-9a-fA-F]{6}$/;

/** @type {Map<string, Room>} */
const rooms = new Map();
/** quick-play matchmaking queue (Clients waiting for a room), oldest first */
const queue = [];

// accounts: Postgres when DATABASE_URL is set (retried with backoff while it is unreachable), else in memory
function connectStore(attempt = 0) {
  return createStore(process.env, log).catch((e) => {
    console.error(`[db] connect failed (${e.message}); retrying`);
    return new Promise((r) => setTimeout(r, Math.min(60000, 5000 * 2 ** attempt))).then(() => connectStore(attempt + 1));
  });
}
const storeReady = connectStore();
const accounts = createAccounts({
  store: storeReady,
  email: createEmailProvider(process.env, log),
  clientIp: addrOf,
  log,
  mm: { seats: MM_SEATS, waitMs: MM_WAIT_MS },
});

/**
 * Host's crate pool: which item ids random crates may roll in this room. Unknown ids are dropped, duplicates
 * collapse; fewer than 2 left (or every item) = null, meaning the full default pool.
 */
function sanitizeItems(v) {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.filter((x) => typeof x === 'string' && ITEMS.has(x)))];
  return out.length >= 2 && out.length < ITEMS.size ? out : null;
}

/** Validates a host's room setup; null when `c` is not an object. */
function sanitizeCfg(c) {
  if (!c || typeof c !== 'object') return null;
  const map = MAPS.includes(c.map) ? c.map : MAPS[Math.floor(Math.random() * MAPS.length)]; // 'random' resolves here so every client agrees
  const duration = isNum(c.duration) ? Math.round(clamp(c.duration, VS_MIN_SECONDS, VS_MAX_SECONDS)) : VS_MIN_SECONDS;
  const items = sanitizeItems(c.items);
  const pool = items ? { items } : {};
  if (c.mode === 'ffa') return { ffa: true, map, duration, ...pool }; // private free-for-all code room: host's arena + round length
  const mode = Object.hasOwn(VS_MODES, c.mode) ? c.mode : 'team';
  const size = Number.isInteger(c.size) ? clamp(c.size, 1, MAX_TEAM) : DEFAULT_TEAM_SIZE;
  return { mode, map, duration, size, ...pool };
}

class Room {
  /**
   * cfg: null = free-for-all loop; {mode, map, duration} = versus room (lobby -> countdown -> playing -> ended -> lobby).
   * ffa: private free-for-all code room setup {map, duration} (rounds of `duration` s on `map`); null = quick play.
   */
  constructor(code, cfg = null, ffa = null) {
    this.code = code;
    /** @type {Map<number, Client>} */
    this.players = new Map();
    this.nextId = 1;
    this.crates = new Map(); // index -> {by, respawnAt}
    /** players who left during the current round: id -> their final score row (kept for everyone's results) */
    this.gone = new Map();
    /** Capture the Core rooms, while a match runs: [{team, state, carrier, x, z, until}] (see resetCores) */
    this.flagCores = null;
    this.round = 0;
    this.private = false;
    this.versus = !!cfg;
    this.teamScore = [0, 0];
    /** creator address (per-IP room cap) */
    this.ip = '';
    /** versus: seats of dropped players, token -> {id, name, paint, team, kills, deaths, score, wasHost, expires} */
    this.held = new Map();
    /** versus: the current countdown was forced by the host (un-ready no longer aborts it) */
    this.forced = false;
    this.lastAction = now();
    /** quick-play room made by the matchmaking queue (free-for-all with host-driven bot seats) */
    this.mm = false;
    /** versus rooms and quick-play rooms: the human whose client drives the bots (0 = none) */
    this.hostId = 0;
    /** crate pool (item ids) or null = every item */
    this.items = (cfg ?? ffa)?.items ?? null;
    if (cfg) {
      this.mode = cfg.mode;
      this.map = cfg.map;
      this.duration = cfg.duration;
      this.size = cfg.size ?? DEFAULT_TEAM_SIZE;
      this.hostId = 0;
      this.phase = 'lobby';
      this.phaseEnds = Infinity;
    } else {
      if (ffa) {
        this.map = ffa.map;
        this.duration = ffa.duration;
      }
      this.startMatch();
    }
  }
  get max() {
    return this.versus ? MAX_PLAYERS_VS : MAX_PLAYERS;
  }
  get full() {
    return this.players.size >= this.max;
  }
  /** connected people (bots excluded) */
  get humans() {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }
  get bots() {
    let n = 0;
    for (const p of this.players.values()) if (p.bot) n++;
    return n;
  }
  /** a new player can get in: a free seat, or a bot to stand in for */
  get joinable() {
    return !this.full || this.bots > 0;
  }
  // ---------------- Capture the Core ----------------
  // The server is the ONE authority for who holds each team's core. Before this every player's game worked it out
  // for itself from the other karts' delayed positions: with real players in every seat the screens disagreed most
  // of the match (one saw A carrying the core, another saw B). Now a player's own game only reports its own
  // actions (handleEvent 'core' / 'cap'), the server accepts or refuses, and everybody gets the same answer.
  resetCores() {
    this.flagCores = this.versus && this.mode === 'flag' ? [0, 1].map((team) => ({ team, state: 'home', carrier: 0, x: 0, z: 0, until: 0 })) : null;
  }
  coreMsg() {
    const t = now();
    return {
      t: 'core',
      cores: this.flagCores.map((c) => ({ team: c.team, state: c.state, carrier: c.state === 'carried' ? c.carrier : 0, x: c.x, z: c.z, left: c.state === 'dropped' ? Math.max(0, Math.round((c.until - t) / 100) / 10) : 0 })),
    };
  }
  dropCore(c, x, z) {
    c.state = 'dropped';
    c.carrier = 0;
    c.x = r2(clamp(x, -1000, 1000));
    c.z = r2(clamp(z, -1000, 1000));
    c.until = now() + CORE_RETURN_MS;
  }
  homeCore(c) {
    c.state = 'home';
    c.carrier = 0;
    c.x = c.z = 0;
    c.until = 0;
  }
  /** every tick: a core follows its carrier; a carrier that is dead / away / gone drops it; a dropped core times out */
  tickCores(t) {
    let changed = false;
    for (const c of this.flagCores) {
      if (c.state === 'carried') {
        const p = this.players.get(c.carrier);
        const st = p?.state;
        if (st && st.alive && !p.away) {
          c.x = st.x;
          c.z = st.z;
        } else if (!p || p.away || (st && !st.alive)) {
          this.dropCore(c, c.x, c.z);
          changed = true;
        }
      } else if (c.state === 'dropped' && t >= c.until) {
        this.homeCore(c);
        changed = true;
      }
    }
    if (changed) this.broadcast(this.coreMsg());
  }

  startMatch() {
    this.round++;
    this.lastStatsTick = now();
    this.phase = 'playing';
    this.phaseEnds = now() + (this.versus ? this.duration * 1000 + CLIENT_INTRO_MS : (this.duration ?? MATCH_SECONDS) * 1000);
    this.crates.clear();
    this.teamScore = [0, 0];
    this.gone.clear();
    this.resetCores();
    for (const p of this.players.values()) {
      p.kills = p.deaths = p.score = p.dmg = 0;
      p.aliveMs = p.captures = 0;
      p.awayDown = false;
      p.awayHp = undefined;
      p.lastDeath = 0;
      p.lastCap = 0;
      p.state = null;
    }
  }
  matchInfo() {
    const left = this.phaseEnds === Infinity ? 0 : Math.max(0, Math.ceil((this.phaseEnds - now()) / 1000));
    // private FFA rooms also carry their arena + round length (versus rooms send them in RoomInfo)
    return { phase: this.phase, timeLeft: left, round: this.round, ...(!this.versus && this.map ? { map: this.map, duration: this.duration } : {}), ...(this.items ? { items: this.items } : {}) };
  }
  scores() {
    // players who left this round stay in the table (left: true): their KOs and damage still count on everyone's
    // results. They used to vanish from it the moment they disconnected.
    return [...this.players.values(), ...[...this.gone.values()].filter((g) => !this.players.has(g.id))]
      .map((p) => ({ id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, score: p.score, dmg: Math.round(p.dmg || 0), aliveSeconds: Math.round((p.aliveMs || 0) / 1000), captures: p.captures || 0, ...(p.left ? { look: p.look } : {}), ...(this.versus ? { team: p.team } : {}), ...(p.left ? { left: true } : {}), ...(p.away ? { away: true } : {}) }))
      .sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
  }
  scoreMsg() {
    return this.versus ? { t: 'score', scores: this.scores(), teams: this.teamScore.slice() } : { t: 'score', scores: this.scores() };
  }
  broadcast(msg, except) {
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) if (p !== except) p.send(data);
  }

  // ---------------- versus rooms ----------------
  teamCounts() {
    const n = [0, 0];
    for (const p of this.players.values()) if (p.team === 0 || p.team === 1) n[p.team]++;
    return n;
  }
  roomInfo() {
    return {
      code: this.code,
      mode: this.mode,
      map: this.map,
      duration: this.duration,
      hostId: this.hostId,
      phase: this.phase,
      timeLeft: this.matchInfo().timeLeft,
      teams: this.teamScore.slice(),
      maxTeam: MAX_TEAM,
      size: this.size,
      ...(this.items ? { items: this.items } : {}),
      players: [...this.players.values()].map((p) => p.info()),
    };
  }
  broadcastRoom() {
    this.broadcast({ t: 'room', room: this.roomInfo() });
    for (const p of this.players.values()) if (p.player) accounts.update(p); // friends see lobby / match changes
  }
  /** a new player lands on the smaller side (ties: BLAZE); the first one in hosts */
  vsJoin(c) {
    const n = this.teamCounts();
    c.team = n[0] <= n[1] ? 0 : 1;
    if (n[c.team] >= MAX_TEAM) c.team = 1 - c.team;
    c.ready = false;
    if (!this.hostId || !this.players.has(this.hostId)) this.hostId = c.id;
  }
  vsLeave(c) {
    if (this.hostId === c.id) {
      const next = [...this.players.values()].filter((p) => !p.bot).map((p) => p.id).sort((a, b) => a - b)[0];
      this.hostId = next ?? 0;
    }
    const n = this.teamCounts();
    if (this.phase === 'countdown' && (!n[0] || !n[1])) this.toLobby(false);
    else this.checkForfeit();
  }
  /**
   * playing, one side empty: the other side wins. A side whose last pilot only dropped (seat held for a reconnect:
   * reload, network blip) is not forfeited until that grace runs out (re-checked by the tick).
   */
  checkForfeit() {
    if (this.phase !== 'playing') return;
    const n = this.teamCounts();
    for (const h of this.held.values()) if (h.team === 0 || h.team === 1) n[h.team]++;
    if (!n[0] || !n[1]) this.endVs('forfeit');
  }
  canStart() {
    const n = this.teamCounts();
    return n[0] >= 1 && n[1] >= 1;
  }
  maybeAutoStart() {
    if (this.phase !== 'lobby' || !this.canStart()) return;
    for (const p of this.players.values()) if (!p.ready) return;
    this.startCountdown();
  }
  startCountdown(forced = false) {
    this.phase = 'countdown';
    this.forced = forced;
    this.phaseEnds = now() + COUNTDOWN_MS;
    this.broadcastRoom();
  }
  /** back to the lobby (after results, or an aborted countdown) */
  toLobby(resetReady = true) {
    this.phase = 'lobby';
    this.phaseEnds = Infinity;
    this.forced = false;
    this.lastAction = now();
    for (const p of this.players.values()) {
      p.state = null; // no lobby snapshots of last match's karts
      if (resetReady) p.ready = !!p.bot; // bots stay ready
    }
    this.broadcast({ t: 'match', match: this.matchInfo() });
    this.broadcastRoom();
  }
  /** reason: 'target' (score reached), 'time', 'forfeit' (a side emptied). winner 0 | 1, -1 = draw */
  endVs(reason = 'time') {
    if (this.phase !== 'playing') return;
    this.phase = 'ended';
    this.endedAt = now();
    this.phaseEnds = now() + RESULTS_SECONDS * 1000;
    const [a, b] = this.teamScore;
    let winner = a > b ? 0 : b > a ? 1 : -1;
    if (reason === 'forfeit') {
      const n = this.teamCounts();
      winner = n[0] && !n[1] ? 0 : n[1] && !n[0] ? 1 : winner;
    }
    this.held.clear(); // seats only carry over within a match / lobby
    this.broadcast({ t: 'match', match: this.matchInfo(), results: this.scores(), teams: this.teamScore.slice(), winner, reason });
    this.broadcastRoom();
  }
  checkTarget() {
    const target = VS_MODES[this.mode]?.target ?? Infinity;
    if (this.teamScore[0] >= target || this.teamScore[1] >= target) this.endVs('target');
  }
  /** ready flag change (lobby action or a settled rate-dropped toggle) */
  applyReady(p, ready) {
    if (p.ready === ready || (this.phase !== 'lobby' && this.phase !== 'countdown')) return;
    p.ready = ready;
    // a host-forced start ignores un-readies (no countdown griefing); an all-ready start aborts on one
    if (!ready && this.phase === 'countdown' && !this.forced) return this.toLobby(false);
    this.broadcastRoom();
    this.maybeAutoStart();
  }
  /** a dropped player's seat, kept SEAT_GRACE_MS for a reconnect */
  hold(c) {
    if (c.kicked || c.bot) return;
    // versus: lobby / lights / match; free-for-all and quick play: only inside a round (scores reset between rounds)
    if (this.versus ? this.phase !== 'lobby' && this.phase !== 'countdown' && this.phase !== 'playing' : this.phase !== 'playing') return;
    this.held.set(c.token, {
      id: c.id, name: c.name, paint: c.look?.paint, team: c.team, kills: c.kills, deaths: c.deaths, score: c.score, dmg: c.dmg,
      wasHost: this.hostId === c.id, expires: now() + SEAT_GRACE_MS, accountId: c.player?.id ?? null,
    });
  }
  /**
   * reclaim a held seat: signed-in players by account id only (a seat token from another account is refused);
   * guests by seat token, else by same name + paint (guest seats only)
   */
  claim(c, token) {
    const acct = c.player?.id ?? null;
    let key = typeof token === 'string' && this.held.has(token) && (this.held.get(token).accountId ?? null) === acct ? token : null;
    if (!key && acct) for (const [k, h] of this.held) if (h.accountId === acct) key = k;
    // name + paint is a lobby convenience for versus guests; open rooms are full of default-named guests, so there
    // only the token (or the account) proves whose seat it is
    if (!key && !acct && this.versus) for (const [k, h] of this.held) if (!h.accountId && h.name === c.name && h.paint === c.look.paint) key = k;
    let h;
    if (key) {
      h = this.held.get(key);
      this.held.delete(key);
    } else {
      // The hold ran out (a page reload plus pressing Play can take longer than SEAT_GRACE_MS), but the round still
      // keeps this pilot's departed row: the same account or seat token takes that row back instead of entering as a
      // second pilot with the same name and zeroed stats (the old row would sit in the results as LEFT).
      for (const g of this.gone.values()) {
        if (this.players.has(g.id)) continue;
        if (acct ? g.accountId === acct : !g.accountId && typeof token === 'string' && token && g.token === token) h = g;
      }
      if (!h) return false;
      key = h.token;
    }
    if (this.players.has(h.id)) return false;
    c.id = h.id;
    c.token = key;
    // The departed row also receives in-flight damage while the seat is held.
    const row = this.gone.get(h.id) ?? h;
    c.kills = row.kills;
    c.deaths = row.deaths;
    c.score = row.score;
    c.dmg = row.dmg ?? 0;
    c.aliveMs = row.aliveMs ?? 0;
    c.captures = row.captures ?? 0;
    c.ready = false;
    if (this.versus) {
      c.team = this.teamCounts()[h.team] < MAX_TEAM ? h.team : 1 - h.team;
      if (h.wasHost || !this.humans) this.hostId = c.id;
    } else c.team = -1; // bot-driver hand-over in open rooms is enterRoom's / onClose's job (they tell everyone)
    return true;
  }
  /** host / self team change; false when that side is full */
  setTeam(p, team) {
    if (p.team === team) return true;
    if (this.teamCounts()[team] >= MAX_TEAM) return false;
    p.team = team;
    p.ready = !!p.bot; // bots stay ready
    return true;
  }

  // ---------------- versus bots ----------------
  /** seats per side the room fills to: the host's size, or more if a side already has more */
  target() {
    const n = this.teamCounts();
    return clamp(Math.max(this.size, n[0], n[1]), 1, MAX_TEAM);
  }
  /** a bot member on `team` (default: the smaller side); null when that side / the room is full */
  addBot(team) {
    const n = this.teamCounts();
    if (!this.versus) team = -1; // quick-play free-for-all bot
    else if (team !== 0 && team !== 1) team = n[0] <= n[1] ? 0 : 1;
    if ((team >= 0 && n[team] >= MAX_TEAM) || this.full) return null;
    const used = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    const free = BOT_NAMES.filter((x) => !used.has(x.toLowerCase()));
    const name = free.length ? free[Math.floor(Math.random() * free.length)] : `Bot ${this.nextId}`;
    const paints = BOT_PAINTS.filter((x) => ![...this.players.values()].some((p) => p.look?.paint === x));
    const b = new BotMember(this.nextId++, name, {
      body: Math.floor(Math.random() * 6),
      paint: (paints.length ? paints : BOT_PAINTS)[Math.floor(Math.random() * (paints.length || BOT_PAINTS.length))],
      helmet: BOT_HELMETS[Math.floor(Math.random() * BOT_HELMETS.length)],
      number: 10 + Math.floor(Math.random() * 89),
    });
    b.room = this;
    b.team = team;
    this.players.set(b.id, b);
    return b;
  }
  /** fill both sides up to target(), alternating so the sides stay balanced; returns how many were added */
  fillBots() {
    const goal = this.target();
    let added = 0;
    for (;;) {
      const n = this.teamCounts();
      if (n[0] >= goal && n[1] >= goal) break;
      const t = n[0] >= goal ? 1 : n[1] >= goal ? 0 : n[0] <= n[1] ? 0 : 1;
      if (!this.addBot(t)) break;
      added++;
    }
    return added;
  }
  removeBot(id) {
    const b = this.players.get(id);
    if (!b?.bot) return false;
    this.players.delete(id);
    b.room = null;
    this.broadcast({ t: 'leave', id });
    return true;
  }
  /**
   * A human is joining: when the room is full (16), or both sides are already at the room's size, a bot on the
   * smaller side (even sides: the one with more bots, so people spread out) gives up its seat.
   */
  makeRoomFor() {
    if (!this.bots) return;
    if (!this.versus) {
      // quick play: a newcomer takes the newest bot's seat once the room is at its size
      if (this.players.size < (this.mm ? MM_SEATS : this.max)) return;
      const b = [...this.players.values()].filter((p) => p.bot).sort((a, c) => c.id - a.id)[0];
      if (b) this.removeBot(b.id);
      return;
    }
    const n = this.teamCounts();
    const goal = this.target();
    if (!this.full && !(n[0] >= goal && n[1] >= goal)) return;
    const nb = [0, 0];
    for (const p of this.players.values()) if (p.bot) nb[p.team]++;
    const order = n[0] < n[1] || (n[0] === n[1] && nb[0] >= nb[1]) ? [0, 1] : [1, 0];
    for (const t of order) {
      const b = [...this.players.values()].filter((p) => p.bot && p.team === t).sort((a, c) => c.id - a.id)[0];
      if (b) return void this.removeBot(b.id);
    }
  }

  tick() {
    const t = now();
    if (this.phase === 'playing') {
      const dt = Math.max(0, Math.min(t, this.phaseEnds) - this.lastStatsTick);
      for (const p of this.players.values()) {
        if (p.state?.alive) p.aliveMs = (p.aliveMs || 0) + dt;
      }
      this.lastStatsTick = t;
    }
    // match phases
    if (t >= this.phaseEnds) {
      if (this.versus) {
        if (this.phase === 'countdown') {
          if (this.canStart()) {
            this.startMatch();
            this.broadcast({ t: 'match', match: this.matchInfo() });
            this.broadcastRoom();
            this.broadcast(this.scoreMsg());
            if (this.flagCores) this.broadcast(this.coreMsg());
          } else this.toLobby(false);
        } else if (this.phase === 'playing') this.endVs('time');
        else if (this.phase === 'ended') this.toLobby(true);
      } else if (this.phase === 'playing') {
        this.phase = 'results';
        this.endedAt = t;
        this.held.clear(); // seats (and their scores) only carry inside a round
        this.phaseEnds = t + RESULTS_SECONDS * 1000;
        this.broadcast({ t: 'match', match: this.matchInfo(), results: this.scores() });
      } else {
        this.startMatch();
        this.broadcast({ t: 'match', match: this.matchInfo() });
        this.broadcast({ t: 'score', scores: this.scores() });
      }
    }
    if (this.held.size) {
      let expired = false;
      for (const [k, h] of this.held) if (t >= h.expires) { this.held.delete(k); expired = true; }
      if (expired && this.versus) this.checkForfeit();
    }
    if (this.versus) {
      for (const p of this.players.values()) {
        if (p.pendingReady !== undefined && t - p.readyAt >= READY_APPLY_MS) {
          const v = p.pendingReady;
          p.pendingReady = undefined;
          p.readyAt = t;
          this.applyReady(p, v);
        }
      }
      if (this.phase === 'lobby' && t - this.lastAction > LOBBY_IDLE_MS) {
        for (const p of this.players.values()) {
          if (p.bot) continue;
          p.kicked = true; // no seat hold
          p.send({ t: 'error', msg: 'room idle' });
          p.ws.close(4007, 'idle');
        }
        this.held.clear();
      }
    }
    // away too long (their game stopped and never came back): removed; onClose keeps their row
    for (const p of this.players.values()) {
      if (p.bot || !p.away || t - p.awaySince < AWAY_KICK_MS) continue;
      p.away = false;
      p.kicked = true; // no reconnect hold after the full away timeout
      p.send({ t: 'error', msg: 'removed: away too long' });
      p.ws.close(4012, 'away');
    }
    if (this.flagCores && this.phase === 'playing') this.tickCores(t);
    // crate respawns
    for (const [i, c] of this.crates) {
      if (t >= c.respawnAt) {
        this.crates.delete(i);
        this.broadcast({ t: 'crate', index: i, taken: false });
      }
    }
    // snapshot
    const k = [];
    for (const p of this.players.values()) if (p.state) k.push({ id: p.id, t: p.stateT, s: p.state });
    if (k.length) this.broadcast({ t: 'snap', st: t, k });
  }
}

class Client {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.name = '';
    this.look = null;
    this.room = null;
    this.state = null;
    this.stateT = 0;
    this.alive = true;
    this.kills = 0;
    this.deaths = 0;
    this.score = 0;
    this.dmg = 0;
    this.lastDeath = 0;
    this.lastCap = 0;
    /** versus: 0 = BLAZE, 1 = ION (-1 in free-for-all) */
    this.team = -1;
    this.ready = false;
    /** versus: set by the client's last rate-dropped ready click; settled by Room.tick */
    this.pendingReady = undefined;
    this.readyAt = 0;
    this.kicked = false;
    this.ip = '';
    /** signed-in account {id, gameId, name} (null = guest) */
    this.player = null;
    /** presence-only socket (friends / invites), never in a room */
    this.social = false;
    /** waiting in the quick-play queue since queuedAt */
    this.queued = false;
    this.queuedAt = 0;
    /** account lookup in flight: other messages are dropped */
    this.pending = false;
    /** reconnect token (sent in welcome) */
    this.token = randomBytes(16).toString('hex');
    this.rateWindow = now();
    this.rateCount = 0;
    this.lobbyCount = 0;
    this.strikes = 0;
  }
  send(data) {
    if (this.ws.readyState === 1 && this.ws.bufferedAmount < 1 << 20) this.ws.send(typeof data === 'string' ? data : JSON.stringify(data));
  }
  info() {
    const away = this.away ? { away: true } : this.room?.versus ? { away: false } : {};
    return this.room?.versus ? { id: this.id, name: this.name, look: this.look, team: this.team, ready: this.ready, ...away } : { id: this.id, name: this.name, look: this.look, ...away };
  }
}

/** A versus bot seat: a room member without a socket. The host client drives it (CState.b / CEvent.as). */
class BotMember {
  constructor(id, name, look) {
    this.bot = true;
    this.id = id;
    this.name = name;
    this.look = look;
    this.room = null;
    this.state = null;
    this.stateT = 0;
    this.kills = 0;
    this.deaths = 0;
    this.score = 0;
    this.dmg = 0;
    this.lastDeath = 0;
    this.lastCap = 0;
    this.team = 0;
    this.ready = true;
    this.pendingReady = undefined;
    this.readyAt = 0;
  }
  send() {}
  info() {
    if (!this.room?.versus) return { id: this.id, name: this.name, look: this.look, bot: true }; // quick-play bot
    return { id: this.id, name: this.name, look: this.look, team: this.team, ready: true, bot: true };
  }
}

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  do {
    s = '';
    for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)];
  } while (rooms.has(s));
  return s;
}

/**
 * create (+ optional code): open a private room with a server-picked code; if `code` names an existing versus room
 * and the create is versus, join it (rematch / host coming back). code only: join, never create ('notfound').
 * Neither: free-for-all matchmaking. Returns a Room or 'notfound' | 'full' | 'busy'.
 */
function findRoom(code, create, ip = '') {
  const cfg = sanitizeCfg(create);
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (cfg) {
    const ex = c ? rooms.get(c) : null;
    // same kind of room under that code: join it (rematch / host coming back); a different kind: new code
    if (ex && (ex.versus ? !cfg.ffa : cfg.ffa && ex.private)) return ex.joinable ? ex : 'full';
    let mine = 0;
    for (const r of rooms.values()) if (r.private && r.ip === ip) mine++;
    if (ip && mine >= MAX_ROOMS_PER_IP) return 'busy';
    const r = new Room(randomCode(), cfg.ffa ? null : cfg, cfg.ffa ? cfg : null);
    r.private = true; // code rooms are excluded from auto-matchmaking
    r.ip = ip;
    rooms.set(r.code, r);
    return r;
  }
  if (code) {
    const r = c ? rooms.get(c) : null;
    if (!r) return 'notfound';
    return r.joinable ? r : 'full';
  }
  for (const r of rooms.values()) if (!r.full && !r.private) return r;
  const r = new Room(randomCode());
  rooms.set(r.code, r);
  return r;
}

function sanitizeLook(l) {
  if (!l || typeof l !== 'object') return null;
  // 6 base chassis + the shop bodies after them (cosmetics.ts BODIES); a client that doesn't know an index falls back
  // to body 0 itself. Clamping to 0..5 turned every shop kart into a Comet with the wrong parts for everyone else.
  const body = Number.isInteger(l.body) ? clamp(l.body, 0, 63) : 0;
  const paint = typeof l.paint === 'string' && HEX.test(l.paint) ? l.paint : '#e8402a';
  const helmet = typeof l.helmet === 'string' && HEX.test(l.helmet) ? l.helmet : '#f2f2f2';
  const number = Number.isInteger(l.number) ? clamp(l.number, 0, 99) : 7;
  const out = { body, paint, helmet, number };
  // cosmetics: short catalogue ids or #rrggbb only (the client ignores unknown ids)
  for (const k of LOOK_IDS) if (typeof l[k] === 'string' && (ID_RE.test(l[k]) || HEX.test(l[k]))) out[k] = l[k];
  return out;
}
const LOOK_IDS = ['accent', 'livery', 'finish', 'wheel', 'rimColor', 'trail', 'helmetDesign', 'driverSuit', 'visor', 'helmetShell', 'wing', 'nose', 'exhaust', 'kartBody', 'driverModel'];
const ID_RE = /^[a-z0-9_-]{1,24}$/;

function sanitizeState(s) {
  if (!s || typeof s !== 'object') return null;
  for (const k of ['x', 'y', 'z', 'yaw', 'vx', 'vz', 'hp']) if (!isNum(s[k])) return null;
  return {
    x: r2(clamp(s.x, -1000, 1000)),
    y: r2(clamp(s.y, -50, 100)),
    z: r2(clamp(s.z, -1000, 1000)),
    yaw: Math.round(clamp(s.yaw, -1e4, 1e4) * 1000) / 1000, // huge finite values overflowed to Infinity (sent as null)
    vx: r2(clamp(s.vx, -200, 200)),
    vz: r2(clamp(s.vz, -200, 200)),
    hp: Math.round(clamp(s.hp, 0, 1000)),
    alive: !!s.alive,
    st: isNum(s.st) ? r2(clamp(s.st, -1, 1)) : 0,
    f: Number.isInteger(s.f) ? s.f & 0xff : 0,
    item: ITEMS.has(s.item) ? s.item : null,
    // sender's server-clock sample time (interpolation timing); dropped unless sane
    ts: isNum(s.ts) && Math.abs(s.ts - now()) < 10000 ? Math.round(s.ts) : undefined,
  };
}

const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(isNum);

/** c: the acting member (a bot when the host speaks for it); sender: the socket it came from (not echoed back) */
function handleEvent(c, e, sender = c) {
  const room = c.room;
  if (!e || typeof e !== 'object') return;
  if (c.away && e.type !== 'hit') return;
  switch (e.type) {
    case 'fire': {
      if (!ITEMS.has(e.weapon) || !vec3(e.origin) || !vec3(e.dir)) return;
      const out = { type: 'fire', weapon: e.weapon, origin: e.origin.map((n) => r2(clamp(n, -1000, 1000))), dir: e.dir.map((n) => Math.round(clamp(n, -10, 10) * 1000) / 1000) };
      if (Number.isInteger(e.targetId) && room.players.has(e.targetId)) out.targetId = e.targetId;
      room.broadcast({ t: 'ev', from: c.id, e: out }, sender);
      return;
    }
    case 'hit': {
      // the VICTIM reports damage it took (hit detection is victim-side): credit the attacker's damage tally, which
      // goes to every client in the score rows so all results screens show the same DMG column
      // (the hits of the last instant still count: reports that were on the wire when the match ended are taken
      // for HIT_GRACE_MS after the whistle, and everyone gets the corrected table before their results screen)
      const late = room.phase !== 'playing';
      // a player who is AWAY (tab hidden, their game stopped) cannot report the hits on them: the ATTACKER's game
      // reports them, and this server keeps that kart's HP. The first knock-out counts; then they stay down
      // (offline) until they are back.
      const awayV = Number.isInteger(e.victimId) ? room.players.get(e.victimId) : null;
      if (awayV?.away && e.victimId !== c.id) {
        if (late || e.attackerId !== c.id || !isNum(e.dmg) || awayV.awayDown || !awayV.state?.alive) return;
        if (room.versus && awayV.team === c.team) return;
        const d = clamp(Math.round(e.dmg), 0, 200);
        c.dmg = (c.dmg || 0) + d;
        awayV.awayHp = Math.max(0, (awayV.awayHp ?? awayV.state.hp ?? 100) - d);
        awayV.state.hp = awayV.awayHp;
        awayV.stateT = now();
        awayV.state.ts = undefined;
        awayV.send({ t: 'health', hp: awayV.awayHp });
        if (awayV.awayHp <= 0) {
          awayV.awayDown = true;
          awayV.state.alive = false;
          awayV.lastDeath = now();
          awayV.deaths++;
          if (room.versus) room.broadcastRoom();
          c.kills++;
          c.score += 100;
          if (room.versus && room.mode === 'team') room.teamScore[c.team]++;
          room.broadcast({ t: 'ev', from: awayV.id, e: { type: 'kill', killerId: c.id, victimId: awayV.id, weapon: ITEMS.has(e.weapon) ? e.weapon : 'rocket', away: true } });
          room.broadcast(room.scoreMsg());
          if (room.flagCores) {
            for (const k of room.flagCores) if (k.state === 'carried' && k.carrier === awayV.id) room.dropCore(k, awayV.state.x, awayV.state.z);
            room.broadcast(room.coreMsg());
          }
          if (room.versus) room.checkTarget();
        }
        return;
      }
      if (c.away || (late && !(room.endedAt && now() - room.endedAt < HIT_GRACE_MS)) || e.victimId !== c.id) return;
      if (!Number.isInteger(e.attackerId) || e.attackerId === c.id || !isNum(e.dmg)) return;
      // the attacker may have left this round: their damage still counts on their kept row
      const attacker = room.players.get(e.attackerId) ?? room.gone.get(e.attackerId);
      if (!attacker || (room.versus && attacker.team === c.team)) return; // no friendly fire
      attacker.dmg = (attacker.dmg || 0) + clamp(Math.round(e.dmg), 0, 1000);
      if (late) room.broadcast(room.scoreMsg());
      return;
    }
    case 'kill': {
      // only the victim may report its own death (no double counting / spoofing)
      if (room.phase !== 'playing' || e.victimId !== c.id) return;
      const t = now();
      if (t - c.lastDeath < 1000) return;
      c.lastDeath = t;
      c.deaths++;
      let killer = Number.isInteger(e.killerId) && e.killerId !== c.id ? (room.players.get(e.killerId) ?? room.gone.get(e.killerId)) : null;
      const friendly = !!killer && room.versus && killer.team === c.team;
      if (friendly) killer = null; // teammates can't score off each other (and no self-penalty either)
      if (killer) {
        killer.kills++;
        killer.score += 100;
        if (room.versus && room.mode === 'team') room.teamScore[killer.team]++;
      } else if (!friendly) {
        c.score = Math.max(0, c.score - 50);
        // Team Battle: an environmental / self elimination scores for the other side
        if (room.versus && room.mode === 'team' && (c.team === 0 || c.team === 1)) room.teamScore[1 - c.team]++;
      }
      const weapon = ITEMS.has(e.weapon) || e.weapon === 'wall' ? e.weapon : 'wall';
      room.broadcast({ t: 'ev', from: c.id, e: { type: 'kill', killerId: killer ? killer.id : -1, victimId: c.id, weapon } });
      room.broadcast(room.scoreMsg());
      // Capture the Core: a carrier that is knocked out drops the core where it stood (at once, not at the next state)
      if (room.flagCores) {
        let dropped = false;
        for (const k of room.flagCores) {
          if (k.state !== 'carried' || k.carrier !== c.id) continue;
          room.dropCore(k, c.state ? c.state.x : k.x, c.state ? c.state.z : k.z);
          dropped = true;
        }
        if (dropped) room.broadcast(room.coreMsg());
      }
      if (room.versus) room.checkTarget();
      return;
    }
    case 'cap': {
      // Capture the Core: the carrier's own client reports its capture (rate limited, versus flag rooms only)
      if (!room.versus || room.mode !== 'flag' || room.phase !== 'playing' || (c.team !== 0 && c.team !== 1)) return;
      const t = now();
      if (t - c.lastCap < CAP_COOLDOWN_MS) return;
      // only the player really holding the enemy core, and only while their own core is on its pedestal
      const taken = room.flagCores?.[1 - c.team];
      if (room.flagCores && (taken.state !== 'carried' || taken.carrier !== c.id || room.flagCores[c.team].state !== 'home')) return;
      c.lastCap = t;
      room.teamScore[c.team]++;
      c.captures = (c.captures || 0) + 1;
      c.score += 300;
      if (taken) room.homeCore(taken);
      // (everyone, the scorer included: its game waits for this instead of deciding the capture itself)
      room.broadcast({ t: 'ev', from: c.id, e: { type: 'cap', team: c.team } }, room.flagCores ? undefined : sender);
      if (room.flagCores) room.broadcast(room.coreMsg());
      room.broadcast(room.scoreMsg());
      room.checkTarget();
      return;
    }
    case 'core': {
      // Capture the Core: `c` reports its OWN action on core `e.core` (0 | 1 = the team that owns the core)
      const cs = room.flagCores;
      if (!cs || room.phase !== 'playing' || (c.team !== 0 && c.team !== 1)) return;
      const k = cs[e.core];
      if (!k) return;
      if (e.a === 'grab') {
        // the enemy's core, from its pedestal or off the ground; a dead / away kart cannot take it
        if (k.team === c.team || k.state === 'carried' || (c.state && !c.state.alive)) return;
        k.state = 'carried';
        k.carrier = c.id;
        if (c.state) {
          k.x = c.state.x;
          k.z = c.state.z;
        }
      } else if (e.a === 'return') {
        if (k.team !== c.team || k.state !== 'dropped') return;
        room.homeCore(k);
      } else if (e.a === 'drop') {
        // knocked loose: only the carrier's own game reports it
        if (k.state !== 'carried' || k.carrier !== c.id) return;
        room.dropCore(k, isNum(e.x) ? e.x : k.x, isNum(e.z) ? e.z : k.z);
      } else if (e.a === 'hand') {
        if (k.state !== 'carried' || k.carrier !== c.id) return;
        const to = Number.isInteger(e.to) ? room.players.get(e.to) : null;
        if (!to || to.id === c.id || to.team !== c.team || (to.state && !to.state.alive)) return;
        k.carrier = to.id;
      } else return;
      room.broadcast(room.coreMsg());
      return;
    }
    case 'pickup': {
      const i = e.crateIndex;
      if (!Number.isInteger(i) || i < 0 || i >= MAX_CRATES) return;
      const taken = room.crates.get(i);
      if (taken || room.phase !== 'playing') {
        sender.send({ t: 'crate', index: i, taken: true, by: taken ? taken.by : -1, denied: true });
        return;
      }
      room.crates.set(i, { by: c.id, respawnAt: now() + CRATE_RESPAWN_MS });
      room.broadcast({ t: 'crate', index: i, taken: true, by: c.id });
      return;
    }
  }
}

function onMessage(c, raw, isBinary) {
  try {
    handleMessage(c, raw, isBinary);
  } catch (err) {
    console.error('[net] message handler error', err);
  }
}

function handleMessage(c, raw, isBinary) {
  if (isBinary || raw.length > MAX_MSG_BYTES) return;
  // rate limit (fixed 1s window)
  const t = now();
  if (t - c.rateWindow >= 1000) {
    if (c.rateCount > RATE_PER_SEC + (c.room?.hostId === c.id ? c.room.bots * RATE_PER_BOT : 0)) c.strikes++;
    else c.strikes = Math.max(0, c.strikes - 1);
    c.rateWindow = t;
    c.rateCount = 0;
    c.lobbyCount = 0;
    if (c.strikes >= RATE_KICK_STRIKES) return c.ws.close(4008, 'rate limit');
  }
  const lim = RATE_PER_SEC + (c.room?.hostId === c.id ? c.room.bots * RATE_PER_BOT : 0);
  if (++c.rateCount > lim) return;
  let m;
  try {
    m = JSON.parse(raw.toString());
  } catch {
    return;
  }
  if (!m || typeof m !== 'object') return;

  if (!c.room) {
    if (c.pending || c.queued) return; // account lookup in flight / waiting in the quick-play queue
    if (c.social) {
      if (m.t === 'ping' && isNum(m.c)) c.send({ t: 'pong', c: m.c, st: now() });
      return;
    }
    if (m.t === 'social') return startSocial(c, m);
    if (m.t !== 'hello') return;
    if (m.v !== PROTOCOL_VERSION) {
      c.send({ t: 'error', msg: 'protocol version mismatch' });
      return c.ws.close(4000, 'version');
    }
    const look = sanitizeLook(m.look);
    if (!look) return c.ws.close(4001, 'bad hello');
    if (typeof m.auth !== 'string' || !m.auth) return hello(c, m, look);
    // signed in: the account decides the name (and seat reclaim); a bad token is refused, a store outage plays as guest
    c.pending = true;
    accounts.resolveToken(m.auth).then(
      (p) => {
        c.pending = false;
        if (c.ws.readyState !== 1) return;
        if (!p) {
          c.send({ t: 'error', msg: 'auth failed' });
          return c.ws.close(4009, 'auth failed');
        }
        c.player = p;
        hello(c, m, look);
      },
      (e) => {
        c.pending = false;
        log(`hello: account lookup failed (${e.message}), joining as guest`);
        if (c.ws.readyState === 1) hello(c, m, look);
      },
    );
    return;
  }

  switch (m.t) {
    case 'state': {
      const s = sanitizeState(m.s);
      if (s) {
        const awayNow = (s.f & F_AWAY) !== 0;
        if (awayNow && !c.away) {
          // gone quiet: from now on this server keeps their kart on the track and takes the hits on it
          c.away = true;
          c.awaySince = now();
          c.awayDown = false;
          c.awayHp = s.hp;
          if (c.room.hostId === c.id && c.room.bots) {
            const next = [...c.room.players.values()].find(p => !p.bot && !p.away);
            if (next) {
              c.room.hostId = next.id;
              if (!c.room.versus) c.room.broadcast({ t: 'host', id: next.id });
            }
          }
          if (c.room.versus) c.room.broadcastRoom();
          c.room.broadcast(c.room.scoreMsg());
        } else if (!awayNow && c.away) {
          if (!c.awayDown && s.alive && c.awayHp !== undefined) {
            s.hp = Math.min(s.hp, c.awayHp);
            c.send({ t: 'health', hp: s.hp });
          }
          c.away = false;
          c.awayDown = false;
          if (c.room.versus) c.room.broadcastRoom();
          c.room.broadcast(c.room.scoreMsg());
        }
        // while away the SERVER's count wins: a hidden tab still sends now and then (timers run about once a second)
        // and its "HP 100 / alive" must not undo the hits others landed, nor stand a knocked-out kart back up
        if (awayNow) {
          // A stopped game cannot tick down shields, move, or respawn.
          s.f = F_AWAY;
          s.vx = s.vz = 0;
          if (c.state?.f & F_AWAY) {
            s.x = c.state.x;
            s.z = c.state.z;
            s.alive = c.state.alive;
          }
          s.hp = c.awayHp ?? s.hp;
          if (c.awayDown) s.alive = false;
        }
        c.state = s;
        c.stateT = now();
      }
      // the host also carries the states of the bots it drives
      if (Array.isArray(m.b) && c.room.hostId === c.id) {
        for (const e of m.b.slice(0, MAX_PLAYERS_VS)) {
          const b = e && Number.isInteger(e.id) ? c.room.players.get(e.id) : null;
          const bs = b?.bot ? sanitizeState(e.s) : null;
          if (bs) {
            b.state = bs;
            b.stateT = now();
          }
        }
      }
      return;
    }
    case 'ev': {
      // `as`: the host speaking for one of its bots
      if (m.as !== undefined) {
        const b = Number.isInteger(m.as) && c.room.hostId === c.id ? c.room.players.get(m.as) : null;
        return b?.bot ? handleEvent(b, m.e, c) : undefined;
      }
      return handleEvent(c, m.e);
    }
    case 'ping':
      if (isNum(m.c)) c.send({ t: 'pong', c: m.c, st: now() });
      return;
    case 'lobby':
      return handleLobby(c, m);
    case 'chat':
      return handleChat(c, m);
  }
}

/** after a valid hello (and account lookup): queue for quick play, or enter the requested / matched room */
function hello(c, m, look) {
  c.name = c.player ? c.player.name : (typeof m.name === 'string' ? m.name : '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Racer';
  c.look = look;
  if (m.queue === true && !m.room && !m.create) {
    // pressing Play again after a refresh / drop: a pilot whose seat is still held returns to that room
    // (guests: by the seat token their tab kept from that room)
    const tok = typeof m.token === 'string' ? m.token : '';
    for (const r of rooms.values()) {
      if (!r.mm || r.phase !== 'playing' || !r.joinable) continue;
      if (c.player) {
        for (const h of r.held.values()) if (h.accountId === c.player.id) return enterRoom(c, r, undefined);
      } else if (tok && r.held.has(tok) && !r.held.get(tok).accountId) return enterRoom(c, r, tok);
      // the hold ran out but this round still has their departed row: back into it rather than a fresh match
      for (const g of r.gone.values()) {
        if (r.players.has(g.id)) continue;
        if (c.player ? g.accountId === c.player.id : tok && !g.accountId && g.token === tok) return enterRoom(c, r, c.player ? undefined : tok);
      }
    }
    c.queued = true;
    c.queuedAt = now();
    queue.push(c);
    accounts.attach(c);
    broadcastQueue();
    log(`queue + ${c.name} (${queue.length})`);
    return;
  }
  const room = findRoom(typeof m.room === 'string' ? m.room : '', m.create, c.ip);
  if (typeof room === 'string') {
    const [msg, code] = room === 'notfound' ? ['room not found', 4004] : room === 'busy' ? ['server busy', 4006] : ['room full', 4002];
    c.send({ t: 'error', msg });
    return c.ws.close(code, msg);
  }
  enterRoom(c, room, m.token);
}

/** a guest's name made unique inside the room ("Racer", "Racer 2", ...); account names are unique already */
function freeName(room, name) {
  const used = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let i = 2; i < 100; i++) {
    const v = `${name.slice(0, 13)} ${i}`;
    if (!used.has(v.toLowerCase())) return v;
  }
  return name;
}

function sendWelcome(c) {
  const room = c.room;
  c.send({
    t: 'welcome',
    id: c.id,
    room: room.code,
    players: [...room.players.values()].map((p) => p.info()),
    match: room.matchInfo(),
    scores: room.scores(),
    taken: [...room.crates.keys()],
    st: now(),
    // token: reclaims this seat after a drop (every room kind)
    ...(room.versus ? { versus: room.roomInfo(), teams: room.teamScore.slice() } : room.hostId ? { host: room.hostId } : {}),
    token: c.token,
    ...(room.flagCores && room.phase === 'playing' ? { cores: room.coreMsg().cores } : {}),
  });
}

/** joins one client to a room (seat reclaim, bot hand-over, welcome, join broadcasts) */
/**
 * Reconnect while the old socket still looks alive (the network dropped without a close frame, so the server only
 * notices at the next heartbeat): the same seat token (guest) or the same account takes that seat over instead of
 * entering as a second player. Before this, the reconnect came in as "Name 2" with a fresh id and the stale seat
 * stayed in the room, so the roster, scoreboard and results disagreed between players.
 */
function takeOver(c, room, token) {
  const acct = c.player?.id ?? null;
  for (const p of room.players.values()) {
    if (p.bot || p === c) continue;
    const same = acct ? p.player?.id === acct : !p.player && typeof token === 'string' && p.token === token;
    if (!same) continue;
    room.players.delete(p.id);
    p.room = null; // its close event must not hold / free the seat
    accounts.detach(p);
    try {
      p.ws.close(4011, 'replaced');
    } catch {
      /* already gone */
    }
    c.id = p.id;
    if (!acct) c.name = p.name;
    c.token = p.token;
    c.team = p.team;
    c.kills = p.kills;
    c.deaths = p.deaths;
    c.score = p.score;
    c.dmg = p.dmg;
    c.aliveMs = p.aliveMs;
    c.captures = p.captures;
    c.ready = p.ready;
    log(`takeover ${c.name}#${c.id} (stale socket replaced)`);
    return true;
  }
  return false;
}

function enterRoom(c, room, token) {
  c.queued = false;
  const took = takeOver(c, room, token);
  if (!took && !c.player) c.name = freeName(room, c.name);
  c.room = room;
  if (!took) room.makeRoomFor(); // full of bots: one steps aside
  if (!took && !room.claim(c, token)) {
    c.id = room.nextId++;
    if (room.versus) room.vsJoin(c);
  }
  room.lastAction = now();
  room.gone.delete(c.id); // back in the same seat
  room.players.set(c.id, c);
  if (room.mm && !room.players.get(room.hostId)) {
    room.hostId = c.id;
    room.broadcast({ t: 'host', id: c.id }, c);
  }
  sendWelcome(c);
  room.broadcast({ t: 'join', p: c.info() }, c);
  room.broadcast(room.scoreMsg());
  if (room.versus) room.broadcastRoom();
  accounts.attach(c);
  log(`+ ${c.name}#${c.id} -> ${room.code} (${room.players.size})`);
}

// ---------------- quick-play matchmaking ----------------
function broadcastQueue() {
  if (!queue.length) return;
  const left = Math.max(0, (queue[0].queuedAt + MM_WAIT_MS - now()) / 1000);
  const msg = JSON.stringify({ t: 'queue', found: Math.min(queue.length, MM_SEATS), seats: MM_SEATS, left: Math.round(left * 10) / 10, names: queue.slice(0, MM_SEATS).map((c) => c.name) });
  for (const c of queue) c.send(msg);
}

/** a full group starts at once; otherwise the oldest waiter's MM_WAIT_MS decides and bots fill the rest */
function mmTick() {
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].ws.readyState !== 1) queue.splice(i, 1);
  if (!queue.length) return;
  if (queue.length < MM_SEATS && now() < queue[0].queuedAt + MM_WAIT_MS) return;
  const group = queue.splice(0, MM_SEATS);
  formMatch(group);
  if (queue.length) broadcastQueue();
}

function formMatch(group) {
  // real people first: a running quick-play room with humans in it and enough bot / free seats takes the group
  for (const r of rooms.values()) {
    if (!r.mm || r.private || !r.humans || r.phase !== 'playing' || r.humans + group.length > MM_SEATS) continue;
    if (r.phaseEnds - now() < 45000) continue; // not into the last seconds of a round
    for (const c of group) enterRoom(c, r, undefined);
    log(`queue: ${group.length} into running room ${r.code}`);
    return;
  }
  const room = new Room(randomCode());
  room.mm = true;
  rooms.set(room.code, room);
  for (const c of group) {
    c.queued = false;
    c.room = room;
    if (!c.player) c.name = freeName(room, c.name);
    c.id = room.nextId++;
    room.players.set(c.id, c);
  }
  room.hostId = group[0].id;
  while (room.players.size < MM_SEATS && room.addBot()) {
    /* bots into the empty seats */
  }
  for (const c of group) {
    sendWelcome(c);
    accounts.update(c);
  }
  room.broadcast(room.scoreMsg());
  log(`queue: room ${room.code} with ${group.length} human(s) + ${room.bots} bot(s)`);
}

/** {t:'social', v, auth}: a presence socket for friends / invites (no room) */
function startSocial(c, m) {
  if (m.v !== PROTOCOL_VERSION) {
    c.send({ t: 'error', msg: 'protocol version mismatch' });
    return c.ws.close(4000, 'version');
  }
  c.pending = true;
  accounts.resolveToken(m.auth).then(
    (p) => {
      c.pending = false;
      if (c.ws.readyState !== 1) return;
      if (!p) {
        c.send({ t: 'error', msg: 'auth failed' });
        return c.ws.close(4009, 'auth failed');
      }
      c.player = p;
      c.social = true;
      accounts.attach(c);
      c.send({ t: 'social', player: accounts.self(p) });
    },
    () => {
      c.pending = false;
      c.send({ t: 'error', msg: 'accounts unavailable' });
      c.ws.close(4010, 'accounts unavailable');
    },
  );
}

/** versus room lobby actions: ready / team (switch self) / move (host) / start (host) */
function handleLobby(c, m) {
  const room = c.room;
  if (!room.versus) return;
  const open = room.phase === 'lobby' || room.phase === 'countdown';
  if (!open) return;
  if (++c.lobbyCount > LOBBY_PER_SEC) {
    // over the limit: remember the last ready click so the server still settles on it
    if (m.a === 'ready' && typeof m.ready === 'boolean') c.pendingReady = m.ready;
    return;
  }
  room.lastAction = now();
  const host = room.hostId === c.id;
  switch (m.a) {
    case 'ready': {
      if (typeof m.ready !== 'boolean') return;
      c.pendingReady = undefined;
      c.readyAt = now();
      room.applyReady(c, m.ready);
      return;
    }
    case 'team': {
      if (m.team !== 0 && m.team !== 1) return;
      if (!room.setTeam(c, m.team)) return c.send({ t: 'error', msg: 'team full' });
      if (room.phase === 'countdown') return room.toLobby(false);
      room.broadcastRoom();
      return;
    }
    case 'move': {
      if (!host || (m.team !== 0 && m.team !== 1) || !Number.isInteger(m.id)) return;
      const p = room.players.get(m.id);
      if (!p || !room.setTeam(p, m.team)) return;
      if (room.phase === 'countdown') return room.toLobby(false);
      room.broadcastRoom();
      return;
    }
    case 'addBot':
    case 'fillBots': {
      if (!host) return;
      const n = m.a === 'addBot' ? (room.addBot(m.team === 0 || m.team === 1 ? m.team : undefined) ? 1 : 0) : room.fillBots();
      if (!n) return c.send({ t: 'notice', msg: m.a === 'addBot' && (m.team === 0 || m.team === 1) && !room.full ? 'That side is full' : 'No open seats' });
      if (room.phase === 'countdown' && !room.forced) return room.toLobby(false);
      room.broadcastRoom();
      room.broadcast(room.scoreMsg());
      room.maybeAutoStart();
      return;
    }
    case 'items': {
      // host edits the crate pool in the lobby (null / fewer than 2 valid ids = every item)
      if (!host) return;
      room.items = sanitizeItems(m.items);
      room.broadcastRoom();
      return;
    }
    case 'removeBot': {
      if (!host || !Number.isInteger(m.id) || !room.removeBot(m.id)) return;
      if (room.phase === 'countdown' && !room.canStart()) return room.toLobby(false);
      room.broadcastRoom();
      room.broadcast(room.scoreMsg());
      return;
    }
    case 'kick': {
      if (!host || !Number.isInteger(m.id) || m.id === c.id) return;
      const p = room.players.get(m.id);
      if (!p) return;
      if (p.bot) {
        room.removeBot(p.id);
        if (room.phase === 'countdown' && !room.canStart()) return room.toLobby(false);
        room.broadcastRoom();
        room.broadcast(room.scoreMsg());
        return;
      }
      p.kicked = true; // no seat hold for a kicked player
      p.send({ t: 'error', msg: 'kicked' });
      p.ws.close(4005, 'kicked');
      return;
    }
    case 'start': {
      if (!host || room.phase !== 'lobby') return;
      if (!room.canStart()) return c.send({ t: 'notice', msg: 'Both teams need a pilot' });
      room.startCountdown(true);
      return;
    }
  }
}

function onClose(c, code = 0) {
  if (c.queued) {
    c.queued = false;
    const i = queue.indexOf(c);
    if (i >= 0) queue.splice(i, 1);
    broadcastQueue();
  }
  const room = c.room;
  c.room = null;
  accounts.detach(c);
  if (!room) return;
  room.players.delete(c.id);
  log(`- ${c.name}#${c.id} <- ${room.code} (${room.players.size}) close ${code}`);
  // mid-round: keep the row for the results (a reconnect into the same seat takes it back)
  if (['playing', 'ended', 'results'].includes(room.phase) && !c.bot) {
    room.gone.set(c.id, {
      id: c.id, name: c.name, look: c.look, team: c.team, kills: c.kills, deaths: c.deaths,
      score: c.score, dmg: c.dmg || 0, aliveMs: c.aliveMs, captures: c.captures, left: true,
      token: c.token, accountId: c.player?.id ?? null, wasHost: false,
    });
  }
  room.hold(c);
  if (room.versus) room.vsLeave(c);
  if (room.humans === 0 && room.held.size === 0) {
    rooms.delete(room.code);
    log(`room ${room.code} closed`);
    return;
  }
  if (room.humans === 0) {
    room.waitingForHeld = true; // only bots left but a seat is held: the tick deletes the room when the grace runs out
    return;
  }
  if (!room.versus && room.hostId === c.id) {
    // quick play: the next person in drives the bots
    room.hostId = [...room.players.values()].filter((p) => !p.bot).map((p) => p.id).sort((a, b) => a - b)[0] ?? 0;
    room.broadcast({ t: 'host', id: room.hostId });
  }
  room.broadcast({ t: 'leave', id: c.id });
  room.broadcast(room.scoreMsg());
  if (room.versus) room.broadcastRoom();
}

function log(s) {
  if (!process.env.QUIET) console.log(`[net] ${s}`);
}

// ---------- HTTP (optional static hosting of dist/) + WS ----------
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://x');
  } catch {
    return res.writeHead(400).end();
  }
  if (accounts.handleHttp(req, res, url)) return;
  if (url.pathname === '/health') {
    // readable cross-origin so the web client can time it as the in-game ping readout
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'timing-allow-origin': '*', 'cache-control': 'no-store' });
    // rooms = rooms with someone connected; held = empty rooms only kept for a dropped player's 15 s reconnect seat
    const live = [...rooms.values()].filter((r) => r.humans > 0).length;
    return res.end(JSON.stringify({ ok: true, rooms: live, held: rooms.size - live, players: [...rooms.values()].reduce((a, r) => a + r.humans, 0), bots: [...rooms.values()].reduce((a, r) => a + r.bots, 0), queue: queue.length, accounts: accounts.store?.kind ?? 'starting', revision: process.env.RENDER_GIT_COMMIT?.slice(0, 12) }));
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    return res.writeHead(400).end(); // malformed %-escape: used to throw and crash the whole server
  }
  let p = path.normalize(path.join(root, rel));
  if (p !== root && !p.startsWith(root + path.sep)) return res.writeHead(403).end();
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) {
    res.writeHead(404);
    return res.end('not found (build with `npm run build` to serve the client here)');
  }
  const head = { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'x-content-type-options': 'nosniff' };
  // baked item thumbs are addressed by content hash (?v=, see public/thumbs/manifest.json): cache forever; the manifest never
  if (rel.startsWith('/thumbs/')) head['cache-control'] = rel.endsWith('.json') ? 'no-cache' : 'public, max-age=31536000, immutable';
  res.writeHead(200, head);
  fs.createReadStream(p).on('error', () => res.destroy()).pipe(res);
});

/** caller address of an HTTP request / ws upgrade */
function addrOf(req) {
  const addr = req.socket.remoteAddress || '';
  // trust X-Forwarded-For only from a local reverse proxy (dev proxy / nginx on the same host)
  // TRUST_PROXY=1 on hosts behind a load balancer (Render/Fly/Railway): every socket comes from the proxy
  const local = TRUST_PROXY || addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  // Behind a hosting proxy the RIGHTMOST X-Forwarded-For entry is the one the proxy appended (clients can forge the left part).
  const xff = req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',').map((s) => s.trim()).filter(Boolean) : [];
  return (local && xff.length ? (TRUST_PROXY ? xff[xff.length - 1] : xff[0]) : addr) || '';
}

/** open sockets per address */
const conns = new Map();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG_BYTES * 4 });
wss.on('connection', (ws, req) => {
  const c = new Client(ws);
  c.ip = addrOf(req);
  const perIp = (conns.get(c.ip) || 0) + 1;
  conns.set(c.ip, perIp);
  ws.on('close', () => {
    const n = (conns.get(c.ip) || 1) - 1;
    if (n > 0) conns.set(c.ip, n);
    else conns.delete(c.ip);
  });
  if (wss.clients.size > MAX_CONN || perIp > MAX_CONN_PER_IP) {
    c.send({ t: 'error', msg: 'server busy' });
    return ws.close(4006, 'server busy');
  }
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', (raw, isBinary) => onMessage(c, raw, isBinary));
  ws.on('close', (code) => onClose(c, code));
  ws.on('error', () => {});
  // must say hello within 5s
  const helloTimer = setTimeout(() => {
    if (!c.room && !c.social && !c.queued && !c.pending && ws.readyState === 1) ws.close(4003, 'no hello');
  }, 5000);
  ws.on('close', () => clearTimeout(helloTimer));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    // a tab busy building a match (shader compile, big map) stops reading its socket for a few seconds:
    // allow HEARTBEAT_MISSES silent intervals before dropping it
    if (!ws.isAlive) {
      ws.missed = (ws.missed || 0) + 1;
      if (ws.missed >= HEARTBEAT_MISSES) {
        log('heartbeat: no pong, dropping a socket');
        ws.terminate();
        continue;
      }
      log(`heartbeat: missed pong (${ws.missed})`);
    } else ws.missed = 0;
    ws.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_MS);

const ticker = setInterval(() => {
  mmTick();
  for (const r of rooms.values()) {
    r.tick();
    // versus rooms close when the last seat is gone; an open room that only stayed for a held seat (onClose returned
    // early for it) closes once that seat's grace ran out without a return
    if ((r.versus || r.waitingForHeld) && r.humans === 0 && r.held.size === 0) {
      rooms.delete(r.code);
      log(`room ${r.code} closed`);
    }
  }
}, SNAP_MS);

server.listen(PORT, () => {
  log(`Blastkart server listening on :${PORT} (ws path /ws)`);
  // npm run lan: this machine hosts the game for everyone on the same WiFi (no internet needed)
  if (process.env.LAN) {
    // real network cards only (not Docker / VM bridges)
    const ips = Object.entries(networkInterfaces()).filter(([name]) => !/^(docker|br-|veth|virbr|vmnet|vboxnet|lo)/.test(name)).flatMap(([, l]) => l ?? []).filter((n) => n.family === 'IPv4' && !n.internal).map((n) => n.address);
    console.log(`\n  Local WiFi game ready. On every phone / laptop on this WiFi open:\n${ips.map((ip) => `    http://${ip}:${PORT}`).join('\n') || '    (no network address found: is WiFi on?)'}\n  Create a room there and share its code. Keep this window open while you play.\n`);
  }
});

const shutdown = () => {
  clearInterval(heartbeat);
  clearInterval(ticker);
  wss.close();
  void accounts.store?.close().catch(() => undefined);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};
// last-resort guards: a stray throw/rejection must not drop every live room. Startup failures (port in use,
// no permission) still exit so the host restarts us; anything else is logged with its stack and the process keeps serving.
process.on('unhandledRejection', (err) => console.error('[net] unhandledRejection', err));
process.on('uncaughtException', (err) => {
  console.error('[net] uncaughtException', err);
  if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) process.exit(1);
});
server.on('clientError', (_err, socket) => socket.destroy()); // malformed HTTP: drop that socket only
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
