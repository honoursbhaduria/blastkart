import { ClockSync } from './clock';
import type { ItemId } from '../game/items';
import * as THREE from 'three';
import type { Kart, KartLook } from '../game/kart';
import { SnapshotInterpolator, type InterpOut } from './interp';
import {
  type CoreState,
  PROTOCOL_VERSION,
  STATE_HZ,
  F_BOOST,
  F_DRIFT,
  F_INVULN,
  F_AWAY,
  F_SHIELD,
  F_SPIN,
  type ClientMsg,
  type GameEvent,
  type NetState,
  type MatchInfo,
  type RoomConfig,
  type RoomInfo,
  type ServerMsg,
  type ServerMsgType,
  type QuickChatId,
  type SWelcome,
} from './protocol';

export * from './protocol';

type MsgOf<T extends ServerMsgType> = Extract<ServerMsg, { t: T }>;
type Handler<T extends ServerMsgType> = (msg: MsgOf<T>) => void;

export function defaultWsUrl() {
  // production: the game server can live on a separate host (set VITE_WS_URL, e.g. wss://game.example.com/ws)
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
  if (env) return env;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

/**
 * A game server on a free host sleeps when idle and takes ~30-60 s to wake, longer than a connect timeout.
 * Wake it once at boot (the menu is up for a while before anyone presses Play). Only for a separate host (VITE_WS_URL).
 */
export function warmServer() {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
    if (!env) return;
    const u = new URL(env.replace(/^ws/, 'http'));
    u.pathname = '/health';
    void fetch(u.href, { mode: 'no-cors', cache: 'no-store' }).catch(() => undefined);
  } catch {
    /* best effort */
  }
}
warmServer();

/**
 * Is the game server answering right now? False while a free-tier host is still asleep / booting (the request
 * itself is what wakes it). Same-origin setups (dev, no VITE_WS_URL) count as awake.
 */
export async function serverAwake(timeoutMs = 2500): Promise<boolean> {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
    if (!env) return true;
    const u = new URL(env.replace(/^ws/, 'http'));
    u.pathname = '/health';
    const r = await fetch(u.href, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch {
    return false;
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function kartToState(k: Kart, ts?: number): NetState {
  let f = 0;
  if (k.drifting) f |= F_DRIFT;
  if (k.shieldTime > 0) f |= F_SHIELD;
  if (k.boostTime > 0) f |= F_BOOST;
  if (k.spinTime > 0) f |= F_SPIN;
  if (k.invulnTime > 0) f |= F_INVULN;
  // rounded like the server stores them: keeps the host's batched bot states well under the 4 KB message cap
  return {
    x: r2(k.pos.x),
    y: r2(k.pos.y),
    z: r2(k.pos.z),
    yaw: Math.round(k.yaw * 1000) / 1000,
    vx: r2(k.vel.x),
    vz: r2(k.vel.y),
    hp: Math.round(k.hp),
    alive: k.alive,
    st: r2(k.steerVis / 0.45),
    f,
    item: k.item,
    ...(ts !== undefined && Number.isFinite(ts) ? { ts: Math.round(ts) } : null),
  };
}

/**
 * WebSocket client. Usage:
 *   const net = new NetClient();
 *   const { id, roomCode } = await net.connect(name, look);   // optional room code: net.connect(name, look, 'ABCDE')
 *   net.on('snap', ...); net.on('ev', ...); net.on('crate', ...); net.on('match', ...); net.on('score', ...)
 *   each frame: net.sendState(myKart)   (internally throttled to 20 Hz)
 */
export class NetClient {
  ws: WebSocket | null = null;
  id = 0;
  roomCode = '';
  /** round-trip time in ms (smoothed) */
  ping = 0;
  /** estimated (serverTime - performance.now()) in ms */
  clockOffset = 0;
  connected = false;
  welcome: SWelcome | null = null;
  /** versus room state (null in free-for-all rooms); kept current from 'room' messages */
  room: RoomInfo | null = null;
  /** latest match phase info and when it arrived (performance.now()) */
  match: MatchInfo | null = null;
  matchAt = 0;
  /** last finished versus match: winner 0 | 1 (-1 draw), reason, team scores */
  result: { winner: number; reason: string; teams: [number, number] } | null = null;
  /** quick-play rooms: who drives the bot seats (versus rooms use room.hostId) */
  hostId = 0;
  /**
   * Account hook (set by src/net/account.ts): hello carries token() as `auth`; a refused token calls invalid()
   * and the connect is retried once as a guest.
   */
  static auth: { token(): string | undefined; invalid(): void } | null = null;
  /** rejects the connect() in flight (disconnect() during a connect / matchmaking cancel) */
  private abortConnect: ((err: Error) => void) | null = null;
  private handlers = new Map<string, Set<(m: any) => void>>();
  private lastStateSent = 0;
  private pingTimer = 0;
  /** Capture the Core: the server's latest word on the cores (null outside such a match) */
  cores: CoreState[] | null = null;
  private offsetSamples = 0;
  private clock = new ClockSync();

  constructor(public url = defaultWsUrl()) {}

  /**
   * `create`: open a private room with this setup (server picks the code). `room` alone joins (error 'room not
   * found' if it doesn't exist). A seat token saved from an earlier connection to `room` is sent automatically.
   * Rejects with the server's error text: 'room not found' | 'room full' | 'server busy' | 'connect timeout' | ...
   */
  async connect(name: string, look: KartLook, room?: string, opts: number | { create?: RoomConfig; join?: boolean; timeoutMs?: number; queue?: boolean } = 8000): Promise<{ id: number; roomCode: string }> {
    const auth = NetClient.auth?.token();
    try {
      return await this.connectOnce(name, look, room, opts, auth);
    } catch (e) {
      if ((e as Error).message !== 'auth failed' || !auth) throw e;
      NetClient.auth?.invalid(); // stale / revoked token: play on as a guest
      return this.connectOnce(name, look, room, opts, undefined);
    }
  }

  private connectOnce(name: string, look: KartLook, room: string | undefined, opts: number | { create?: RoomConfig; join?: boolean; timeoutMs?: number; queue?: boolean }, auth: string | undefined): Promise<{ id: number; roomCode: string }> {
    const timeoutMs = typeof opts === 'number' ? opts : (opts.timeoutMs ?? 8000);
    const create = typeof opts === 'number' ? undefined : opts.create;
    const join = typeof opts === 'number' ? undefined : opts.join;
    const queue = typeof opts === 'number' ? undefined : opts.queue;
    const code = room ? room.toUpperCase() : undefined;
    // quick play (no code): the token of the last room this tab sat in, so Play after a refresh finds a held seat
    const token = code ? seatToken(code) : queue && !create ? seatToken(LAST) : undefined;
    this.disconnect();
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = window.setTimeout(() => fail(new Error('connect timeout')), timeoutMs);
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        this.abortConnect = null;
        clearTimeout(timer);
        ws.close();
        reject(err);
      };
      this.abortConnect = fail;
      ws.onopen = () => {
        this.raw({ t: 'hello', v: PROTOCOL_VERSION, name, look, room: code || undefined, create, join, token, auth, queue: queue && !code && !create ? true : undefined });
      };
      ws.onerror = () => fail(new Error('connection failed'));
      ws.onclose = (e) => {
        this.connected = false;
        clearInterval(this.pingTimer);
        fail(new Error(e.reason || 'connection closed'));
        this.emit('close', { t: 'close', code: e.code, reason: e.reason });
      };
      ws.onmessage = (e) => {
        let m: ServerMsg;
        try {
          m = JSON.parse(e.data as string);
        } catch {
          return;
        }
        if (m.t === 'welcome') {
          this.id = m.id;
          this.roomCode = m.room;
          this.welcome = m;
          this.room = m.versus ?? null;
          this.hostId = m.host ?? 0;
          this.cores = m.cores ?? null;
          if (m.token) saveSeatToken(m.room, m.token);
          this.match = m.match;
          this.matchAt = performance.now();
          this.connected = true;
          this.clock.reset(m.st - performance.now());
          this.clockOffset = this.clock.offset;
          this.offsetSamples = 0;
          this.sendPing();
          this.pingTimer = window.setInterval(() => this.sendPing(), 2000);
          if (!settled) {
            settled = true;
            this.abortConnect = null;
            clearTimeout(timer);
            resolve({ id: m.id, roomCode: m.room });
          }
        } else if (m.t === 'score' && this.welcome) {
          this.welcome.scores = m.scores;
        } else if (m.t === 'crate' && this.welcome && !m.denied) {
          const taken = new Set(this.welcome.taken);
          if (m.taken) taken.add(m.index);
          else taken.delete(m.index);
          this.welcome.taken = [...taken];
        } else if (m.t === 'core') {
          this.cores = m.cores;
        } else if (m.t === 'room') {
          this.room = m.room;
        } else if (m.t === 'host') {
          this.hostId = m.id;
        } else if (m.t === 'join' && this.welcome) {
          // keep the roster current: a match built after a short await still sees who came in meanwhile
          if (!this.welcome.players.some((p) => p.id === m.p.id)) this.welcome.players.push(m.p);
        } else if (m.t === 'leave' && this.welcome) {
          this.welcome.players = this.welcome.players.filter((p) => p.id !== m.id);
        } else if (m.t === 'match') {
          if (m.match.phase === 'playing' && this.welcome) {
            this.welcome.taken = [];
            this.cores = null;
          }
          this.match = m.match;
          this.matchAt = performance.now();
          if (m.match.phase === 'ended') this.result = { winner: m.winner ?? -1, reason: m.reason ?? 'time', teams: m.teams ?? [0, 0] };
          else if (m.match.phase === 'playing') this.result = null;
        } else if (m.t === 'error' && !settled) {
          fail(new Error(m.msg));
        } else if (m.t === 'pong') {
          const nowL = performance.now();
          const rtt = nowL - m.c;
          this.ping = this.ping ? this.ping * 0.7 + rtt * 0.3 : rtt;
          // lowest-round-trip reply wins (src/net/clock.ts): a reply delayed by a frozen page must not move the clock
          this.clock.add(rtt, m.st, nowL);
          this.offsetSamples = this.clock.n;
          this.clockOffset = this.clock.offset;
        }
        this.emit(m.t, m);
      };
    });
  }

  /** current server-clock time in ms */
  serverNow(now = performance.now()) {
    return now + this.clockOffset;
  }

  /** Throttled to 20 Hz; call every frame. `bots` (room host): the bot karts it drives ride along in the same message. */
  sendState(k: Kart, force = false, bots?: readonly Kart[], away = false) {
    const t = performance.now();
    if (!force && t - this.lastStateSent < 1000 / STATE_HZ - 2) return;
    this.lastStateSent = t;
    // sample time on the server clock (once the clock is synced): receivers time interpolation with it
    const ts = this.offsetSamples >= 3 ? this.serverNow(t) : undefined;
    const s = kartToState(k, ts);
    // away (this player's tab is hidden): the kart stays where it is, still hittable; the attackers report the hits
    // on it and the server keeps its HP until the player is back
    if (away) {
      s.f |= F_AWAY;
      s.vx = s.vz = 0;
    }
    if (bots?.length) this.raw({ t: 'state', s, b: bots.map((b) => ({ id: b.id, s: kartToState(b, ts) })) });
    else this.raw({ t: 'state', s });
  }

  /** `as`: room host speaking for one of its bots */
  sendEvent(e: GameEvent, as?: number) {
    this.raw(as === undefined ? { t: 'ev', e } : { t: 'ev', e, as });
  }

  /** versus lobby: own ready flag */
  setReady(ready: boolean) {
    this.raw({ t: 'lobby', a: 'ready', ready });
  }
  /** versus lobby: switch own side */
  setTeam(team: 0 | 1) {
    this.raw({ t: 'lobby', a: 'team', team });
  }
  /** versus lobby (host): move a player to a side */
  movePlayer(id: number, team: 0 | 1) {
    this.raw({ t: 'lobby', a: 'move', id, team });
  }
  /** versus lobby (host): remove a player */
  kick(id: number) {
    this.raw({ t: 'lobby', a: 'kick', id });
  }
  /** quick chat line to the room (`as`: host speaking for a bot) */
  sendChat(q: QuickChatId, as?: number) {
    this.raw(as === undefined ? { t: 'chat', q } : { t: 'chat', q, as });
  }
  /** versus lobby (host): one bot (default side: the smaller one) */
  addBot(team?: 0 | 1) {
    this.raw(team === undefined ? { t: 'lobby', a: 'addBot' } : { t: 'lobby', a: 'addBot', team });
  }
  /** versus lobby (host): bots into every open seat up to the room size */
  fillBots() {
    this.raw({ t: 'lobby', a: 'fillBots' });
  }
  /** versus lobby (host): drop a bot */
  removeBot(id: number) {
    this.raw({ t: 'lobby', a: 'removeBot', id });
  }
  /** versus room: am I the host (drives the room's bots) */
  get isHost() {
    if (this.room) return this.room.hostId === this.id;
    return this.hostId > 0 && this.hostId === this.id; // quick-play room with bot seats
  }
  /** versus lobby (host): start the lights */
  startRoom() {
    this.raw({ t: 'lobby', a: 'start' });
  }
  /** versus lobby (host): crate pool for the room (null / fewer than 2 ids = every item); the room update echoes it */
  setRoomItems(items: ItemId[] | null) {
    this.raw({ t: 'lobby', a: 'items', items: items ?? [] });
  }
  /** seconds left in the current server phase, counted down locally since the last update */
  phaseTimeLeft(now = performance.now()) {
    return this.match ? Math.max(0, this.match.timeLeft - (now - this.matchAt) / 1000) : 0;
  }
  /** my side in a versus room (-1 otherwise) */
  get team(): number {
    return this.room?.players.find((p) => p.id === this.id)?.team ?? -1;
  }

  on<T extends ServerMsgType | 'close'>(type: T, cb: T extends ServerMsgType ? Handler<T> : (m: { t: 'close'; code: number; reason: string }) => void) {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(cb as (m: any) => void);
    return () => set!.delete(cb as (m: any) => void);
  }

  disconnect() {
    clearInterval(this.pingTimer);
    const abort = this.abortConnect;
    this.abortConnect = null;
    abort?.(new Error('cancelled'));
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.close();
    }
    this.ws = null;
    this.connected = false;
    this.offsetSamples = 0;
    this.ping = 0;
    this.room = null;
    this.hostId = 0;
  }

  private sendPing() {
    this.raw({ t: 'ping', c: performance.now() });
  }

  private raw(m: ClientMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private emit(type: string, m: unknown) {
    const set = this.handlers.get(type);
    if (set) for (const cb of set) cb(m);
  }
}

/** reconnect tokens per room code (this tab only) */
const TOKEN_KEY = 'bka.seat.';
/** pseudo room code: the newest token of this tab, whatever the room */
const LAST = '~last';
function seatToken(code: string) {
  try {
    return sessionStorage.getItem(TOKEN_KEY + code) ?? undefined;
  } catch {
    return undefined;
  }
}
function saveSeatToken(code: string, token: string) {
  try {
    sessionStorage.setItem(TOKEN_KEY + code, token);
    sessionStorage.setItem(TOKEN_KEY + LAST, token);
  } catch {
    /* private mode: no reconnect token */
  }
}

/**
 * Drives remote karts from snapshots (timing / delay / dead-reckoning in ./interp.ts): writes the interpolated
 * state into the kart and calls kart.applyVisuals().
 */
export class RemoteKartSync {
  readonly interp = new SnapshotInterpolator();
  private offUnsubs: Array<() => void> = [];
  private out: InterpOut = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, st: 0, s: null as unknown as NetState, extrap: 0 };
  /** kill events seen ahead of the (delayed) snapshots: kart id -> performance.now() deadline */
  private dead = new Map<number, number>();
  /** last apply() time per kart (ms): frame dt for the body-motion springs */
  private lastApply = new Map<number, number>();
  /** dev overlay (?netdebug): rendered vs reported speed per remote */
  private dbg: { el: HTMLDivElement; rows: Map<number, { name: string; v: number; rep: number; ex: number }>; at: number } | null = null;

  constructor(private net: NetClient) {
    this.offUnsubs.push(
      net.on('snap', (m) => {
        const sn = net.serverNow();
        for (const k of m.k ?? []) {
          if (!k || k.id === net.id || !k.s) continue;
          this.interp.push(k.id, k.t, k.s, sn);
        }
      }),
      net.on('leave', (m) => this.remove(m.id)),
    );
    const env = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
    if (env?.DEV && typeof location !== 'undefined' && /[?&]netdebug\b/.test(location.search)) {
      const el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;font:11px/1.35 monospace;color:#cfe;background:#000a;padding:6px 8px;pointer-events:none;white-space:pre';
      document.body.appendChild(el);
      this.dbg = { el, rows: new Map(), at: 0 };
    }
  }

  /** render delay in ms (adaptive) */
  get delayMs() {
    return this.interp.delayMs;
  }

  push(id: number, t: number, s: NetState) {
    this.interp.push(id, t, s, this.net.serverNow());
  }

  has(id: number) {
    return this.interp.has(id);
  }

  ids() {
    return this.interp.ids();
  }

  remove(id: number) {
    this.interp.remove(id);
    this.dead.delete(id);
    this.lastApply.delete(id);
  }

  /**
   * A kill event for `id` arrived: its snapshots (drawn ~one ping behind) still say alive for a moment. Treat it as
   * down from now until the delayed snapshots agree (max 1.5 s), so the wreck plays once and is not cut short.
   */
  markDead(id: number, now = performance.now()) {
    this.dead.set(id, now + 1500);
  }


  dispose() {
    for (const u of this.offUnsubs) u();
    this.interp.clear();
    this.dead.clear();
    this.lastApply.clear();
    this.dbg?.el.remove();
    this.dbg = null;
  }

  /** Writes interpolated state into `kart` (matched by kart.id) and calls kart.applyVisuals(). Returns false if no data yet. */
  apply(kart: Kart, now = performance.now()): boolean {
    const o = this.interp.sample(kart.id, this.net.serverNow(now), now, this.out);
    if (!o) return false;
    const s = o.s;
    const prevPosX = kart.pos.x;
    const prevPosZ = kart.pos.z;
    kart.pos.set(o.x, o.y, o.z);
    kart.yaw = o.yaw;
    kart.vel.set(o.vx, o.vz);
    kart.steerVis = o.st * 0.45;

    let alive = s.alive;
    const until = this.dead.get(kart.id);
    if (until !== undefined) {
      if (!alive || now > until) this.dead.delete(kart.id);
      else alive = false; // kill event ahead of the snapshots
    }
    kart.hp = alive ? s.hp : 0;
    if (kart.alive && !alive) kart.respawnTimer = 3;
    kart.alive = alive;
    kart.item = s.item ?? null;
    const f = s.f | 0;
    kart.netAway = (f & F_AWAY) !== 0;
    kart.drifting = (f & F_DRIFT) !== 0;
    kart.shieldTime = f & F_SHIELD ? Math.max(kart.shieldTime, 0.5) : 0;
    kart.boostTime = f & F_BOOST ? Math.max(kart.boostTime, 0.2) : 0;
    kart.spinTime = f & F_SPIN ? Math.max(kart.spinTime, 0.2) : 0;
    kart.invulnTime = f & F_INVULN ? Math.max(kart.invulnTime, 0.2) : 0;

    // derived visuals (approximate the local sim's body motion)
    const dt = 1 / 60;
    const fx = Math.sin(kart.yaw);
    const fz = Math.cos(kart.yaw);
    const fwd = kart.vel.x * fx + kart.vel.y * fz;
    const moved = (kart.pos.x - prevPosX) * fx + (kart.pos.z - prevPosZ) * fz;
    kart.wheelSpin += Math.abs(moved) < 5 ? moved / 0.15 : 0;
    const rollT = THREE.MathUtils.clamp(-kart.steerVis * fwd * 0.012, -0.08, 0.08);
    kart.roll += (rollT - kart.roll) * Math.min(1, dt * 6);
    // real frame time: recoil pitch and hit wobble settle at the same pace on a 30 fps phone and a 144 Hz screen
    const last = this.lastApply.get(kart.id);
    this.lastApply.set(kart.id, now);
    kart.remoteVisualTick(last === undefined ? dt : Math.max(0, (now - last) / 1000));
    kart.mesh.root.visible = kart.alive;
    kart.applyVisuals();
    if (this.dbg) this.debugRow(kart, prevPosX, prevPosZ, now, o.extrap);
    return true;
  }

  private debugRow(kart: Kart, px: number, pz: number, now: number, extrap: number) {
    const d = this.dbg!;
    let r = d.rows.get(kart.id);
    if (!r) d.rows.set(kart.id, (r = { name: kart.name, v: 0, rep: 0, ex: 0 }));
    const lastT = (r as { t?: number }).t;
    (r as { t?: number }).t = now;
    if (lastT !== undefined && now > lastT) {
      const v = Math.hypot(kart.pos.x - px, kart.pos.z - pz) / ((now - lastT) / 1000);
      if (v < 200) r.v += (v - r.v) * 0.1;
    }
    r.rep += (Math.hypot(kart.vel.x, kart.vel.y) - r.rep) * 0.1;
    r.ex = Math.max(extrap, r.ex * 0.95);
    if (now - d.at < 200) return;
    d.at = now;
    const i = this.interp;
    let txt = `ping ${Math.round(this.net.ping)}  delay ${Math.round(i.delayMs)} (age ${Math.round(i.ageMean)}±${Math.round(i.ageDev)})\n`;
    for (const row of d.rows.values()) txt += `${row.name.slice(0, 10).padEnd(10)} drawn ${row.v.toFixed(1).padStart(5)}  sent ${row.rep.toFixed(1).padStart(5)} m/s  ex ${Math.round(row.ex)}ms\n`;
    d.el.textContent = txt;
  }
}
