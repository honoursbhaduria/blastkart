import type { ItemId } from '../game/items';
import * as THREE from 'three';
import type { Kart, KartLook } from '../game/kart';
import {
  PROTOCOL_VERSION,
  STATE_HZ,
  F_BOOST,
  F_DRIFT,
  F_INVULN,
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

const r2 = (v: number) => Math.round(v * 100) / 100;

export function kartToState(k: Kart): NetState {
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
  private offsetSamples = 0;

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
    const token = code ? seatToken(code) : undefined;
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
          if (m.token) saveSeatToken(m.room, m.token);
          this.match = m.match;
          this.matchAt = performance.now();
          this.connected = true;
          this.clockOffset = m.st - performance.now();
          this.sendPing();
          this.pingTimer = window.setInterval(() => this.sendPing(), 2000);
          if (!settled) {
            settled = true;
            this.abortConnect = null;
            clearTimeout(timer);
            resolve({ id: m.id, roomCode: m.room });
          }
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
          const off = m.st + rtt / 2 - nowL;
          this.offsetSamples++;
          this.clockOffset = this.offsetSamples < 3 ? off : this.clockOffset * 0.85 + off * 0.15;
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
  sendState(k: Kart, force = false, bots?: readonly Kart[]) {
    const t = performance.now();
    if (!force && t - this.lastStateSent < 1000 / STATE_HZ - 2) return;
    this.lastStateSent = t;
    if (bots?.length) this.raw({ t: 'state', s: kartToState(k), b: bots.map((b) => ({ id: b.id, s: kartToState(b) })) });
    else this.raw({ t: 'state', s: kartToState(k) });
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
  } catch {
    /* private mode: no reconnect token */
  }
}

interface Sample {
  t: number; // server time
  s: NetState;
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/**
 * Buffers snapshots for remote karts and renders them ~100 ms in the past with interpolation
 * (short extrapolation, max 250 ms, if packets are late).
 */
export class RemoteKartSync {
  delayMs = 100;
  private buffers = new Map<number, Sample[]>();
  private offUnsubs: Array<() => void> = [];

  constructor(private net: NetClient) {
    this.offUnsubs.push(
      net.on('snap', (m) => {
        for (const k of m.k) {
          if (k.id === net.id) continue;
          this.push(k.id, k.t, k.s);
        }
      }),
      net.on('leave', (m) => this.buffers.delete(m.id)),
    );
  }

  push(id: number, t: number, s: NetState) {
    let b = this.buffers.get(id);
    if (!b) this.buffers.set(id, (b = []));
    if (b.length && b[b.length - 1].t >= t) return; // duplicate (same state re-sent in next snapshot) / out of order
    b.push({ t, s });
    if (b.length > 40) b.splice(0, b.length - 40);
  }

  has(id: number) {
    return (this.buffers.get(id)?.length ?? 0) > 0;
  }

  ids() {
    return [...this.buffers.keys()];
  }

  remove(id: number) {
    this.buffers.delete(id);
  }

  dispose() {
    for (const u of this.offUnsubs) u();
    this.buffers.clear();
  }

  /** Writes interpolated state into `kart` (matched by kart.id) and calls kart.applyVisuals(). Returns false if no data yet. */
  apply(kart: Kart, now = performance.now()): boolean {
    const b = this.buffers.get(kart.id);
    if (!b || !b.length) return false;
    const rt = this.net.serverNow(now) - this.delayMs;
    // drop samples older than the one just before rt
    while (b.length > 2 && b[1].t <= rt) b.shift();

    const prevPosX = kart.pos.x;
    const prevPosZ = kart.pos.z;
    let s: NetState;
    const a = b[0];
    const c = b[1];
    if (c && rt >= a.t) {
      const span = Math.max(1, c.t - a.t);
      const u = Math.min(1, (rt - a.t) / span);
      s = c.s;
      kart.pos.set(THREE.MathUtils.lerp(a.s.x, c.s.x, u), THREE.MathUtils.lerp(a.s.y, c.s.y, u), THREE.MathUtils.lerp(a.s.z, c.s.z, u));
      kart.yaw = lerpAngle(a.s.yaw, c.s.yaw, u);
      kart.vel.set(THREE.MathUtils.lerp(a.s.vx, c.s.vx, u), THREE.MathUtils.lerp(a.s.vz, c.s.vz, u));
      kart.steerVis = THREE.MathUtils.lerp(a.s.st, c.s.st, u) * 0.45;
      // a big jump (respawn) shouldn't be interpolated across
      if (Math.hypot(c.s.x - a.s.x, c.s.z - a.s.z) > 15) kart.pos.set(c.s.x, c.s.y, c.s.z);
    } else {
      // only one sample, or rt before first sample, or past the newest: hold / extrapolate
      const last = rt < a.t ? a : b[b.length - 1];
      s = last.s;
      const ex = Math.min(0.25, Math.max(0, (rt - last.t) / 1000));
      kart.pos.set(s.x + s.vx * ex, s.y, s.z + s.vz * ex);
      kart.yaw = s.yaw;
      kart.vel.set(s.vx, s.vz);
      kart.steerVis = s.st * 0.45;
    }

    kart.hp = s.hp;
    if (kart.alive && !s.alive) kart.respawnTimer = 3;
    kart.alive = s.alive;
    kart.item = s.item;
    kart.drifting = (s.f & F_DRIFT) !== 0;
    kart.shieldTime = s.f & F_SHIELD ? Math.max(kart.shieldTime, 0.5) : 0;
    kart.boostTime = s.f & F_BOOST ? Math.max(kart.boostTime, 0.2) : 0;
    kart.spinTime = s.f & F_SPIN ? Math.max(kart.spinTime, 0.2) : 0;
    kart.invulnTime = s.f & F_INVULN ? Math.max(kart.invulnTime, 0.2) : 0;

    // derived visuals (approximate the local sim's body motion)
    const dt = 1 / 60;
    const fx = Math.sin(kart.yaw);
    const fz = Math.cos(kart.yaw);
    const fwd = kart.vel.x * fx + kart.vel.y * fz;
    const moved = (kart.pos.x - prevPosX) * fx + (kart.pos.z - prevPosZ) * fz;
    kart.wheelSpin += Math.abs(moved) < 5 ? moved / 0.15 : 0;
    const rollT = THREE.MathUtils.clamp(-kart.steerVis * fwd * 0.012, -0.08, 0.08);
    kart.roll += (rollT - kart.roll) * Math.min(1, dt * 6);
    kart.mesh.root.visible = kart.alive;
    kart.applyVisuals();
    return true;
  }
}
