// Player accounts, friends and presence for the game server.
//
// HTTP API (JSON, CORS open, `Authorization: Bearer <token>` where marked *):
//   GET  /api/config                      {email: bool, mmSeats, mmWaitSec}
//   GET  /api/name?name=                  {ok} | {ok:false, reason:'invalid'|'reserved'|'taken', suggestions[]}
//   POST /api/account {name}              -> {token, player}            (guest account; rate-limited per IP)
//   GET  /api/me *                        -> {player}
//   POST /api/me/name {name} *            -> {player} | 409 {error:'name_taken', suggestions}
//   POST /api/logout *                    -> {ok}  (forgets this device's token)
//   GET  /api/players/search?q= *         -> {results:[{gameId,name,status,relation}]}  (exact game ID or exact name)
//   GET  /api/friends *                   -> {friends:[{gameId,name,status,room?,mode?,level?,rank?,since}], incoming[], outgoing[]}
//   GET  /api/players/profile?id=BK-XXXXX *  -> {player:{gameId,name,relation,status,room?,since,mutual,profile|null}}
//   POST /api/me/profile {profile} *      public snapshot shown on profile cards (validated, capped)
//   GET  /api/me/controls *               -> {controls: {scheme,opacity,size,haptics,autoGas,layout}|null}  (private: never on cards)
//   POST /api/me/controls {controls} *    -> {ok} | 400 bad_controls  (touch-control settings, validated + clamped)
//   POST /api/friends/request {gameId} *  (a pending request the other way is accepted instead)
//   POST /api/friends/accept|decline|remove {gameId} *
//   POST /api/friends/invite {gameId} *   (you must be in a private room; the friend gets a ws 'invite')
//   POST /api/auth/register {email, password, name?} (* optional: upgrades the guest)  -> {token|null, player}
//   POST /api/auth/login {email, password}             -> {token, player} | 401 bad_login | 429 locked
//   POST /api/auth/change-password {password, newPassword} *  -> {token, player} (other sessions revoked)
//   POST /api/auth/reset/start {email} / reset/finish {email, code, newPassword} -> {token, player}
//   POST /api/email/start {email, mode:'link'|'login'}   (* for link)  -> {ok} | 503 email_unavailable
//   POST /api/email/verify {email, code, mode}           (* for link)  -> link: {player} / login: {token, player}
//
// Social socket: a /ws connection whose first message is {t:'social', v:1, auth} (no room). The server answers
// {t:'social', player} and then pushes {t:'presence', gameId, status, room?, mode?}, {t:'friend', kind:'request'|
// 'accepted'|'removed', from:{gameId,name}} and {t:'invite', from:{gameId,name}, room, mode, map?}.
// Status: 'online' (menus) | 'lobby' (matchmaking queue / versus room lobby) | 'match' | 'offline'.
//
// Never returned for other players: ids, tokens, emails.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

const NAME_RE = /^[A-Za-z0-9_.-]+(?: [A-Za-z0-9_.-]+)*$/;
const GID_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I L O 0 1
const GID_RE = new RegExp(`^BK-[${GID_ALPHA}]{5}$`);
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_ATTEMPTS = 5;
const MAX_FRIENDS = 200;
const MAX_OUTGOING = 50;
const MAX_BODY = 4096;
/** bot names, defaults and staff-sounding words nobody may take */
const RESERVED = new Set(
  ['vortex', 'rook', 'kestrel', 'blitz', 'nova', 'havoc', 'sable', 'torque', 'jinx', 'ronin', 'piston', 'mako', 'cinder', 'wraith', 'gauge', 'ember',
    'pilot', 'racer', 'you', 'bot', 'guest', 'admin', 'administrator', 'moderator', 'mod', 'staff', 'system', 'server', 'blastkart', 'blaze', 'ion'],
);

/**
 * The public profile snapshot a client may publish (shown to other players on the friend profile card). Everything is
 * re-validated and capped here: unknown keys dropped, numbers clamped, strings trimmed to a safe charset.
 */
const PSTR = (v, n) => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9 _.\-#]/g, '').slice(0, n) : '');
const PINT = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : lo);
export function cleanPublicProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const st = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const k = raw.kart && typeof raw.kart === 'object' ? raw.kart : {};
  const out = {
    level: PINT(raw.level, 1, 999),
    xp: PINT(raw.xp, 0, 1e7),
    xpNext: PINT(raw.xpNext, 1, 1e7),
    rank: PSTR(raw.rank, 12),
    stats: {
      matches: PINT(st.matches, 0, 1e7), wins: PINT(st.wins, 0, 1e7), kills: PINT(st.kills, 0, 1e8),
      podiums: PINT(st.podiums, 0, 1e7), bestStreak: PINT(st.bestStreak, 0, 1e5), deaths: PINT(st.deaths, 0, 1e8),
    },
    recent: (Array.isArray(raw.recent) ? raw.recent : []).slice(0, 5).map((r) => ({
      mode: PSTR(r?.mode, 16), map: PSTR(r?.map, 24), position: PINT(r?.position, 0, 15), kills: PINT(r?.kills, 0, 999), xp: PINT(r?.xp, 0, 1e5),
    })),
    badges: (Array.isArray(raw.badges) ? raw.badges : []).slice(0, 16).map((b) => PSTR(b, 20)).filter(Boolean),
    kart: { body: PINT(k.body, 0, 63), paint: /^#[0-9a-fA-F]{6}$/.test(k.paint ?? '') ? k.paint : '#e8471c', number: PINT(k.number, 0, 99) },
    at: Date.now(),
  };
  return JSON.stringify(out).length <= 3000 ? out : null;
}

/**
 * Private mobile touch-control settings saved on the account. Unknown keys dropped, numbers clamped; layout ids limited
 * to the known on-screen controls (x, y are 0..1 screen fractions, s a per-control scale). null for non-objects.
 */
const CONTROL_IDS = ['steer', 'fire', 'drift', 'pause'];
const CNUM = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
export function cleanControls(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (raw.scheme === 'joystick' || raw.scheme === 'arrows') out.scheme = raw.scheme;
  const op = CNUM(raw.opacity, 0.3, 1);
  if (op !== null) out.opacity = Math.round(op * 1000) / 1000;
  const sz = CNUM(raw.size, 0.7, 1.6);
  if (sz !== null) out.size = Math.round(sz * 1000) / 1000;
  if (typeof raw.haptics === 'boolean') out.haptics = raw.haptics;
  if (typeof raw.autoGas === 'boolean') out.autoGas = raw.autoGas;
  if (raw.layout && typeof raw.layout === 'object' && !Array.isArray(raw.layout)) {
    const layout = {};
    for (const id of CONTROL_IDS) {
      const e = raw.layout[id];
      if (!e || typeof e !== 'object') continue;
      const x = CNUM(e.x, 0, 1);
      const y = CNUM(e.y, 0, 1);
      if (x === null || y === null) continue;
      const s = CNUM(e.s, 0.6, 1.8) ?? 1;
      layout[id] = { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000, s: Math.round(s * 1000) / 1000 };
    }
    out.layout = layout;
  }
  return JSON.stringify(out).length <= 2048 ? out : null;
}

// ------------------------------------------------------------------ passwords (scrypt, per-user salt)
const SCRYPT = { N: 16384, r: 8, p: 1, len: 32 };
/** 8-128 chars with at least one letter and one digit; null when fine, else the error code */
export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'weak_password';
  if (pw.length > 128) return 'weak_password';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'weak_password';
  return null;
}
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw.normalize('NFKC'), salt, SCRYPT.len, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
/** constant-time check; a missing hash still burns one scrypt so timing does not reveal unknown emails */
export async function verifyPassword(pw, stored) {
  const parts = String(stored || DUMMY_HASH).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = parts;
  const want = Buffer.from(hash, 'base64');
  let got;
  try {
    got = await scryptAsync(String(pw ?? '').normalize('NFKC'), Buffer.from(salt, 'base64'), want.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  } catch {
    return false;
  }
  return !!stored && got.length === want.length && timingSafeEqual(got, want);
}
const normEmail = (raw) => {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v.length <= 254 && EMAIL_RE.test(v) ? v : null;
};

export const hashToken = (t) => createHash('sha256').update(String(t)).digest('hex');
const hashCode = (email, code) => createHash('sha256').update(`${email}|${code}`).digest('hex');

/** 2-14 letters / digits / _ . - with single inner spaces; null when not valid */
export function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.replace(/\s+/g, ' ').trim();
  return v.length >= 2 && v.length <= 14 && NAME_RE.test(v) ? v : null;
}
/** 'bk-7f3q2', '7F3Q2', 'BK 7F3Q2' -> 'BK-7F3Q2'; null when it cannot be a game ID */
export function normGameId(raw) {
  if (typeof raw !== 'string') return null;
  let v = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (v.length === 7 && v.startsWith('BK')) v = v.slice(2);
  if (v.length !== 5) return null;
  const id = `BK-${v}`;
  return GID_RE.test(id) ? id : null;
}
function newGameId() {
  let s = 'BK-';
  for (let i = 0; i < 5; i++) s += GID_ALPHA[randomInt(GID_ALPHA.length)];
  return s;
}
const isReserved = (name) => RESERVED.has(name.toLowerCase()) || /^bot\s?\d*$/i.test(name);

/** fixed-window counters: allow(key, max, windowMs) */
class Limiter {
  constructor() {
    this.m = new Map();
    setInterval(() => {
      const t = Date.now();
      for (const [k, v] of this.m) if (t >= v.reset) this.m.delete(k);
    }, 60000).unref();
  }
  allow(key, max, windowMs) {
    const t = Date.now();
    let v = this.m.get(key);
    if (!v || t >= v.reset) this.m.set(key, (v = { n: 0, reset: t + windowMs }));
    return ++v.n <= max;
  }
}

class HttpError extends Error {
  constructor(status, code, extra) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/**
 * store: a Promise<Store> (see db.js). email: provider or null. clientIp(req): caller's address.
 * opts.mm: {seats, waitMs} (reported in /api/config).
 */
export function createAccounts({ store: storeP, email, clientIp, log = console.log, env = process.env, mm = { seats: 8, waitMs: 10000 } }) {
  let store = null;
  let storeErr = null;
  Promise.resolve(storeP).then(
    (s) => (store = s),
    (e) => {
      storeErr = e;
      log(`[accounts] store unavailable: ${e.message}`);
    },
  );
  const getStore = () => {
    if (store) return store;
    throw new HttpError(503, storeErr ? 'accounts_unavailable' : 'starting');
  };
  const limiter = new Limiter();
  const RATE = {
    account: Number(env.ACCOUNT_RATE_PER_HOUR) || 10, // new accounts per IP per hour
    nameCheck: 60, // per IP per minute
    search: Number(env.SEARCH_RATE_PER_MIN) || 30, // per player per minute
    request: Number(env.FRIEND_RATE_PER_HOUR) || 40, // friend requests per player per hour
    invite: 20, // per player per minute
    rename: 10, // per player per hour
    emailIp: 10, // codes per IP per hour
    emailAddr: 3, // codes per address per 10 min
    profileView: 60, // profile cards per player per minute
    profileSave: 30, // public snapshot saves per player per hour
    controlsSave: 60, // touch-control settings saves per player per hour
    login: Number(env.LOGIN_RATE) || 10, // password logins per IP and per email per 15 min
    register: Number(env.REGISTER_RATE) || 10, // email accounts per IP per hour
  };
  // consecutive wrong passwords per email: after 5, each further try waits 30 s, 60 s, ... up to 15 min
  const fails = new Map(); // email -> {n, until}
  const lockCheck = (addr) => {
    const f = fails.get(addr);
    if (f && Date.now() < f.until) throw new HttpError(429, 'locked', { retryIn: Math.ceil((f.until - Date.now()) / 1000) });
  };
  const noteFail = (addr) => {
    const f = fails.get(addr) ?? { n: 0, until: 0 };
    f.n++;
    if (f.n >= 5) f.until = Date.now() + Math.min(900000, 30000 * 2 ** (f.n - 5));
    fails.set(addr, f);
    if (fails.size > 50000) fails.clear();
  };
  const newSession = async (playerId) => {
    const token = randomBytes(32).toString('base64url');
    await getStore().addSession(playerId, hashToken(token));
    return token;
  };
  const limit = (key, max, ms) => {
    if (!limiter.allow(key, max, ms)) throw new HttpError(429, 'rate_limited');
  };

  // ------------------------------------------------------------------ presence
  /** playerId -> { player, social:Set<Client>, game:Set<Client>, friends:Set<id>|null, key } */
  const online = new Map();
  const entry = (p) => {
    let e = online.get(p.id);
    if (!e) {
      e = { player: p, social: new Set(), game: new Set(), friends: null, key: 'offline' };
      online.set(p.id, e);
      Promise.resolve()
        .then(() => getStore().friendIds(p.id))
        .then((ids) => {
          if (online.get(p.id) === e) e.friends = new Set(ids);
          pushPresence(p.id, true);
        })
        .catch(() => undefined);
    }
    return e;
  };
  // dev only (DEMO_PRESENCE=1): seeded demo pilots (profile.demo) show a fixed status so the friends UI can be previewed
  const DEMO = env.DEMO_PRESENCE === '1';
  const demoStatus = new Map(); // playerId -> {status, room?, mode?}
  const noteDemo = (id, profile) => {
    if (DEMO && profile?.demo && profile.demoStatus) demoStatus.set(id, { status: String(profile.demoStatus.status || 'online'), ...(profile.demoStatus.mode ? { mode: String(profile.demoStatus.mode) } : {}) });
  };
  function statusOf(id) {
    const e = online.get(id);
    if (!e) return demoStatus.get(id) ?? { status: 'offline' };
    let best = null;
    for (const c of e.game) {
      if (c.queued) {
        best ??= { status: 'lobby' };
        continue;
      }
      const r = c.room;
      if (!r) continue;
      const lobby = r.versus && r.phase === 'lobby';
      const st = { status: lobby ? 'lobby' : 'match', ...(r.private && r.joinable ? { room: r.code, mode: r.versus ? r.mode : 'ffa' } : {}) };
      if (!best || (best.status === 'lobby' && !best.room)) best = st;
    }
    return best ?? (e.social.size ? { status: 'online' } : { status: 'offline' });
  }
  const sendTo = (id, msg) => {
    const e = online.get(id);
    if (!e) return 0;
    for (const c of e.social) c.send(msg);
    return e.social.size;
  };
  /** tell online friends when this player's status / room changed */
  function pushPresence(id, force = false) {
    const e = online.get(id);
    const st = statusOf(id);
    const key = `${st.status}|${st.room ?? ''}`;
    if (e) {
      if (!force && e.key === key) return;
      e.key = key;
    }
    const friends = e?.friends ?? null;
    if (!friends) return;
    const msg = JSON.stringify({ t: 'presence', gameId: e.player.gameId, ...st });
    for (const fid of friends) sendTo(fid, msg);
  }
  function attach(c) {
    if (!c.player) return;
    const e = entry(c.player);
    (c.social ? e.social : e.game).add(c);
    pushPresence(c.player.id);
  }
  function detach(c) {
    if (!c.player) return;
    const e = online.get(c.player.id);
    if (!e) return;
    e.social.delete(c);
    e.game.delete(c);
    pushPresence(c.player.id);
    if (!e.social.size && !e.game.size && online.get(c.player.id) === e) online.delete(c.player.id);
  }
  /** a game client's room / phase / queue state changed */
  const update = (c) => c?.player && online.has(c.player.id) && pushPresence(c.player.id);
  /** a friendship appeared / went away while either side is online */
  function linkFriends(a, b, on) {
    for (const [x, y] of [[a, b], [b, a]]) {
      const e = online.get(x);
      if (!e?.friends) continue;
      if (on) e.friends.add(y);
      else e.friends.delete(y);
    }
    if (on) {
      pushPresence(a, true);
      pushPresence(b, true);
    } else {
      for (const [x, y] of [[a, b], [b, a]]) {
        const ey = online.get(y);
        if (ey) sendTo(x, { t: 'presence', gameId: ey.player.gameId, status: 'offline' });
      }
    }
  }

  // ------------------------------------------------------------------ auth
  async function resolveToken(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
    return getStore().playerBySession(hashToken(token));
  }
  async function authed(req) {
    const h = String(req.headers.authorization || '');
    const m = /^Bearer\s+(\S+)$/i.exec(h);
    const p = m ? await resolveToken(m[1]) : null;
    if (!p) throw new HttpError(401, 'unauthorized');
    return p;
  }
  const self = (p) => ({ gameId: p.gameId, name: p.name, email: p.email, emailVerified: p.emailVerified, hasPassword: !!p.hasPassword });
  const pub = (p) => ({ gameId: p.gameId, name: p.name });

  /** up to 3 free variants of `base` */
  async function suggest(base) {
    const s = getStore();
    const stem = (cleanName(base) ?? 'Pilot').slice(0, 10).trim();
    const cands = new Set();
    for (let i = 0; cands.size < 9 && i < 30; i++) {
      const v = cleanName(`${stem}${i < 6 ? randomInt(10, 100) : randomInt(100, 1000)}`);
      if (v && !isReserved(v)) cands.add(v);
    }
    const taken = await s.takenNames([...cands].map((x) => x.toLowerCase()));
    return [...cands].filter((x) => !taken.has(x.toLowerCase())).slice(0, 3);
  }
  async function checkName(raw, me = null) {
    const name = cleanName(raw);
    if (!name) return { ok: false, reason: 'invalid' };
    if (isReserved(name)) return { ok: false, reason: 'reserved', suggestions: await suggest(name) };
    const other = await getStore().playerByName(name);
    if (other && other.id !== me?.id) return { ok: false, reason: 'taken', suggestions: await suggest(name) };
    return { ok: true, name };
  }

  async function friendTarget(me, body) {
    const gid = normGameId(body?.gameId);
    if (!gid) throw new HttpError(400, 'bad_game_id');
    const other = await getStore().playerByGameId(gid);
    if (!other) throw new HttpError(404, 'not_found');
    if (other.id === me.id) throw new HttpError(400, 'self');
    return other;
  }

  // ------------------------------------------------------------------ routes
  const routes = {
    'GET /api/config': async () => ({ email: !!email, mmSeats: mm.seats, mmWaitSec: Math.round(mm.waitMs / 1000) }),

    'GET /api/name': async (req, url) => {
      limit(`name:${clientIp(req)}`, RATE.nameCheck, 60000);
      let me = null;
      if (req.headers.authorization) me = await authed(req).catch(() => null);
      return checkName(url.searchParams.get('name') ?? '', me);
    },

    'POST /api/account': async (req, url, body) => {
      const ip = clientIp(req);
      const chk = await checkName(body?.name);
      if (!chk.ok) throw new HttpError(chk.reason === 'invalid' ? 400 : 409, chk.reason === 'invalid' ? 'invalid_name' : 'name_taken', { suggestions: chk.suggestions ?? [] });
      limit(`acct:${ip}`, RATE.account, 3600000);
      const token = randomBytes(32).toString('base64url');
      for (let i = 0; i < 6; i++) {
        const r = await getStore().createPlayer({ gameId: newGameId(), name: chk.name, tokenHash: hashToken(token) });
        if (r.player) {
          log(`[accounts] new pilot ${r.player.gameId}`);
          return { token, player: self(r.player) };
        }
        if (r.error === 'name_taken') throw new HttpError(409, 'name_taken', { suggestions: await suggest(chk.name) });
      }
      throw new HttpError(503, 'try_again');
    },

    'GET /api/me': async (req) => ({ player: self(await authed(req)) }),

    'POST /api/me/name': async (req, url, body) => {
      const me = await authed(req);
      limit(`rename:${me.id}`, RATE.rename, 3600000);
      const chk = await checkName(body?.name, me);
      if (!chk.ok) throw new HttpError(chk.reason === 'invalid' ? 400 : 409, chk.reason === 'invalid' ? 'invalid_name' : 'name_taken', { suggestions: chk.suggestions ?? [] });
      const r = await getStore().rename(me.id, chk.name);
      if (r.error) throw new HttpError(409, 'name_taken', { suggestions: await suggest(chk.name) });
      const e = online.get(me.id);
      if (e) {
        e.player.name = r.player.name;
        for (const c of [...e.social, ...e.game]) if (c.player) c.player.name = r.player.name;
      }
      return { player: self(r.player) };
    },

    'POST /api/logout': async (req) => {
      const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
      if (m) await getStore().deleteSession(hashToken(m[1]));
      return { ok: true };
    },

    'GET /api/players/search': async (req, url) => {
      const me = await authed(req);
      limit(`search:${me.id}`, RATE.search, 60000);
      const q = (url.searchParams.get('q') ?? '').trim().slice(0, 32);
      const s = getStore();
      let found = null;
      const gid = normGameId(q);
      if (gid) found = await s.playerByGameId(gid);
      if (!found) {
        const n = cleanName(q);
        if (n) found = await s.playerByName(n);
      }
      if (!found) return { results: [] };
      let relation = 'none';
      if (found.id === me.id) relation = 'self';
      else {
        const r = await s.relation(me.id, found.id);
        if (r) relation = r.status === 'accepted' ? 'friend' : r.requester === me.id ? 'outgoing' : 'incoming';
      }
      const st = relation === 'friend' || relation === 'self' ? statusOf(found.id) : { status: statusOf(found.id).status };
      return { results: [{ ...pub(found), relation, ...st }] };
    },

    /** a player's profile card: public snapshot + relation; live status / room only for friends and yourself */
    'GET /api/players/profile': async (req, url) => {
      const me = await authed(req);
      limit(`pview:${me.id}`, RATE.profileView, 60000);
      const gid = normGameId(url.searchParams.get('id') ?? '');
      if (!gid) throw new HttpError(400, 'bad_game_id');
      const s = getStore();
      const p = await s.playerByGameId(gid);
      if (!p) throw new HttpError(404, 'not_found');
      const prof = (await s.getProfile(p.id)) ?? {};
      noteDemo(p.id, prof);
      let relation = 'none';
      let since = null;
      if (p.id === me.id) relation = 'self';
      else {
        const r = await s.relation(me.id, p.id);
        if (r) relation = r.status === 'accepted' ? 'friend' : r.requester === me.id ? 'outgoing' : 'incoming';
        if (relation === 'friend') since = await s.friendsSince(me.id, p.id);
      }
      const st = relation === 'friend' || relation === 'self' ? statusOf(p.id) : { status: statusOf(p.id).status };
      let mutual = 0;
      if (relation !== 'self') {
        const [a, b] = await Promise.all([s.friendIds(me.id), s.friendIds(p.id)]);
        const mine = new Set(a);
        mutual = b.filter((x) => mine.has(x)).length;
      }
      const card = prof.pub ? cleanPublicProfile(prof.pub) : null;
      return { player: { ...pub(p), relation, ...st, since, mutual, joined: p.createdAt ?? null, demo: !!prof.demo, profile: card } };
    },

    /** publish this player's public snapshot (level, rank, stats, last matches, kart look) */
    'POST /api/me/profile': async (req, url, body) => {
      const me = await authed(req);
      limit(`psave:${me.id}`, RATE.profileSave, 3600000);
      const clean = cleanPublicProfile(body?.profile);
      if (!clean) throw new HttpError(400, 'bad_profile');
      await getStore().setPublicProfile(me.id, clean);
      return { ok: true };
    },

    /** this player's private touch-control settings (null when never saved) */
    'GET /api/me/controls': async (req) => {
      const me = await authed(req);
      const c = await getStore().getControls(me.id);
      return { controls: c ? cleanControls(c) : null };
    },

    /** save this player's touch-control settings (scheme, opacity, size, haptics, custom layout) */
    'POST /api/me/controls': async (req, url, body) => {
      const me = await authed(req);
      limit(`csave:${me.id}`, RATE.controlsSave, 3600000);
      const clean = cleanControls(body?.controls);
      if (!clean) throw new HttpError(400, 'bad_controls');
      await getStore().setControls(me.id, clean);
      return { ok: true };
    },

    'GET /api/friends': async (req) => {
      const me = await authed(req);
      const rows = await getStore().friendRows(me.id);
      const friends = [];
      const incoming = [];
      const outgoing = [];
      for (const r of rows) {
        noteDemo(r.other.id, r.profile);
        const lv = r.profile?.pub ? { level: r.profile.pub.level, rank: r.profile.pub.rank } : {};
        if (r.status === 'accepted') friends.push({ ...pub(r.other), ...lv, since: r.since, ...statusOf(r.other.id) });
        else (r.outgoing ? outgoing : incoming).push({ ...pub(r.other), since: r.since });
      }
      const rank = { match: 0, lobby: 1, online: 2, offline: 3 };
      friends.sort((a, b) => rank[a.status] - rank[b.status] || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      return { friends, incoming, outgoing };
    },

    'POST /api/friends/request': async (req, url, body) => {
      const me = await authed(req);
      limit(`freq:${me.id}`, RATE.request, 3600000);
      const other = await friendTarget(me, body);
      const s = getStore();
      const rel = await s.relation(me.id, other.id);
      if (rel?.status === 'accepted') return { ok: true, relation: 'friend' };
      if (rel && rel.requester === me.id) return { ok: true, relation: 'outgoing' };
      if (rel) {
        // they already asked: accept
        await s.acceptRequest(other.id, me.id);
        linkFriends(me.id, other.id, true);
        sendTo(other.id, { t: 'friend', kind: 'accepted', from: pub(me) });
        return { ok: true, relation: 'friend' };
      }
      const n = await s.countRows(me.id);
      if (n.friends >= MAX_FRIENDS) throw new HttpError(409, 'too_many_friends');
      if (n.outgoing >= MAX_OUTGOING) throw new HttpError(409, 'too_many_requests');
      if (!(await s.addRequest(me.id, other.id))) return { ok: true, relation: 'outgoing' };
      sendTo(other.id, { t: 'friend', kind: 'request', from: pub(me) });
      return { ok: true, relation: 'outgoing' };
    },

    'POST /api/friends/accept': async (req, url, body) => {
      const me = await authed(req);
      const other = await friendTarget(me, body);
      if (!(await getStore().acceptRequest(other.id, me.id))) throw new HttpError(404, 'no_request');
      linkFriends(me.id, other.id, true);
      sendTo(other.id, { t: 'friend', kind: 'accepted', from: pub(me) });
      return { ok: true, relation: 'friend' };
    },

    'POST /api/friends/decline': async (req, url, body) => {
      const me = await authed(req);
      const other = await friendTarget(me, body);
      const s = getStore();
      const rel = await s.relation(me.id, other.id);
      if (!rel || rel.status !== 'pending' || rel.addressee !== me.id) throw new HttpError(404, 'no_request');
      await s.deleteFriendship(me.id, other.id);
      sendTo(other.id, { t: 'friend', kind: 'removed', from: pub(me) });
      return { ok: true, relation: 'none' };
    },

    /** unfriend, or cancel my own pending request */
    'POST /api/friends/remove': async (req, url, body) => {
      const me = await authed(req);
      const other = await friendTarget(me, body);
      const s = getStore();
      const rel = await s.relation(me.id, other.id);
      if (!rel) return { ok: true, relation: 'none' };
      await s.deleteFriendship(me.id, other.id);
      if (rel.status === 'accepted') linkFriends(me.id, other.id, false);
      sendTo(other.id, { t: 'friend', kind: 'removed', from: pub(me) });
      return { ok: true, relation: 'none' };
    },

    'POST /api/friends/invite': async (req, url, body) => {
      const me = await authed(req);
      limit(`inv:${me.id}`, RATE.invite, 60000);
      const other = await friendTarget(me, body);
      const rel = await getStore().relation(me.id, other.id);
      if (rel?.status !== 'accepted') throw new HttpError(403, 'not_friends');
      const mine = online.get(me.id);
      const c = mine ? [...mine.game].find((x) => x.room?.private) : null;
      if (!c) throw new HttpError(409, 'not_in_room');
      const r = c.room;
      const delivered = sendTo(other.id, { t: 'invite', from: pub(me), room: r.code, mode: r.versus ? r.mode : 'ffa', ...(r.versus ? { map: r.map } : {}) });
      if (!delivered) throw new HttpError(409, 'offline');
      return { ok: true };
    },

    /**
     * Email + password account. With a guest's bearer token: upgrades that pilot (same game ID, friends, progress).
     * Without: creates a new pilot named `name`. The email is unverified until a code confirms it (link flow).
     */
    'POST /api/auth/register': async (req, url, body) => {
      const addr = normEmail(body?.email);
      if (!addr) throw new HttpError(400, 'bad_email');
      const bad = passwordProblem(body?.password);
      if (bad) throw new HttpError(400, bad);
      const ip = clientIp(req);
      const s = getStore();
      const me = req.headers.authorization ? await authed(req) : null;
      if (me) {
        if (me.hasPassword) throw new HttpError(409, 'has_password');
        if (me.email && me.email !== addr) throw new HttpError(409, 'email_mismatch');
      }
      const owner = await s.playerByEmail(addr);
      if (owner && owner.id !== me?.id) throw new HttpError(409, 'email_taken');
      limit(`reg:${ip}`, RATE.register, 3600000);
      const hash = await hashPassword(body.password);
      if (me) {
        if (!me.email) {
          const u = await s.setEmail(me.id, addr, false);
          if (u.error) throw new HttpError(409, 'email_taken');
        }
        const p = await s.setPassword(me.id, hash);
        log(`[accounts] ${p.gameId} saved with email + password`);
        return { token: null, player: self(p) };
      }
      const chk = await checkName(body?.name);
      if (!chk.ok) throw new HttpError(chk.reason === 'invalid' ? 400 : 409, chk.reason === 'invalid' ? 'invalid_name' : 'name_taken', { suggestions: chk.suggestions ?? [] });
      limit(`acct:${ip}`, RATE.account, 3600000);
      const token = randomBytes(32).toString('base64url');
      for (let i = 0; i < 6; i++) {
        const r = await s.createPlayer({ gameId: newGameId(), name: chk.name, tokenHash: hashToken(token) });
        if (r.error === 'name_taken') throw new HttpError(409, 'name_taken', { suggestions: await suggest(chk.name) });
        if (!r.player) continue;
        const u = await s.setEmail(r.player.id, addr, false);
        if (u.error) {
          await s.deletePlayer(r.player.id);
          throw new HttpError(409, 'email_taken');
        }
        const p = await s.setPassword(r.player.id, hash);
        log(`[accounts] new pilot ${p.gameId} (email + password)`);
        return { token, player: self(p) };
      }
      throw new HttpError(503, 'try_again');
    },

    /** email + password -> a fresh session token for this device */
    'POST /api/auth/login': async (req, url, body) => {
      const addr = normEmail(body?.email);
      const ip = clientIp(req);
      limit(`login:${ip}`, RATE.login, 900000);
      if (!addr || typeof body?.password !== 'string' || body.password.length > 128) throw new HttpError(401, 'bad_login');
      limit(`loginaddr:${addr}`, RATE.login, 900000);
      lockCheck(addr);
      const a = await getStore().authByEmail(addr);
      const ok = await verifyPassword(body.password, a?.hash ?? null);
      if (!ok || !a) {
        noteFail(addr);
        throw new HttpError(401, 'bad_login');
      }
      fails.delete(addr);
      const token = await newSession(a.player.id);
      return { token, player: self(a.player) };
    },

    /** change (or first set, for code-only accounts with an email) the password; every other device is signed out */
    'POST /api/auth/change-password': async (req, url, body) => {
      const me = await authed(req);
      const bad = passwordProblem(body?.newPassword);
      if (bad) throw new HttpError(400, bad);
      limit(`chpw:${me.id}`, RATE.login, 900000);
      const s = getStore();
      const cur = await s.passwordHash(me.id);
      // 403, not 401: the session itself is fine, and clients treat 401 as "signed out"
      if (cur && !(await verifyPassword(body?.password, cur))) throw new HttpError(403, 'bad_login');
      if (!cur && !me.email) throw new HttpError(409, 'no_email');
      const p = await s.setPassword(me.id, await hashPassword(body.newPassword));
      await s.deleteSessions(me.id);
      const token = await newSession(me.id);
      return { token, player: self(p) };
    },

    /** forgot password: a 6-digit code to the email (same answer whether or not the email has a pilot) */
    'POST /api/auth/reset/start': async (req, url, body) => {
      if (!email) throw new HttpError(503, 'email_unavailable');
      const addr = normEmail(body?.email);
      if (!addr) throw new HttpError(400, 'bad_email');
      limit(`mailip:${clientIp(req)}`, RATE.emailIp, 3600000);
      limit(`mail:${addr}`, RATE.emailAddr, 600000);
      const s = getStore();
      const owner = await s.playerByEmail(addr);
      if (!owner) return { ok: true };
      const code = String(randomInt(0, 1000000)).padStart(6, '0');
      await s.putCode({ email: addr, purpose: 'reset', playerId: owner.id, codeHash: hashCode(addr, code), expires: Date.now() + CODE_TTL_MS });
      try {
        await email.send(addr, code);
      } catch (e) {
        log(`[email] send failed: ${e.message}`);
        throw new HttpError(502, 'email_failed');
      }
      return { ok: true };
    },

    /** code + new password: password set, every session revoked, this device signed in (the email is now verified) */
    'POST /api/auth/reset/finish': async (req, url, body) => {
      if (!email) throw new HttpError(503, 'email_unavailable');
      const addr = normEmail(body?.email);
      const code = typeof body?.code === 'string' ? body.code.replace(/\D/g, '') : '';
      if (!addr || code.length !== 6) throw new HttpError(400, 'bad_code');
      const bad = passwordProblem(body?.newPassword);
      if (bad) throw new HttpError(400, bad);
      const s = getStore();
      const r = await s.checkCode(addr, 'reset', hashCode(addr, code), CODE_ATTEMPTS);
      if (!r.ok) throw new HttpError(400, r.error === 'expired' ? 'code_expired' : r.error === 'too_many' ? 'too_many_attempts' : 'bad_code');
      await s.setPassword(r.playerId, await hashPassword(body.newPassword));
      await s.setEmail(r.playerId, addr, true);
      await s.deleteSessions(r.playerId);
      fails.delete(addr);
      const p = await s.playerById(r.playerId);
      const token = await newSession(r.playerId);
      return { token, player: self(p) };
    },

    'POST /api/email/start': async (req, url, body) => {
      if (!email) throw new HttpError(503, 'email_unavailable');
      const mode = body?.mode === 'login' ? 'login' : 'link';
      const addr = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (addr.length > 254 || !EMAIL_RE.test(addr)) throw new HttpError(400, 'bad_email');
      const ip = clientIp(req);
      const s = getStore();
      let playerId = null;
      if (mode === 'link') {
        const me = await authed(req);
        const owner = await s.playerByEmail(addr);
        if (owner && owner.id !== me.id) throw new HttpError(409, 'email_taken');
        playerId = me.id;
      } else {
        const owner = await s.playerByEmail(addr);
        playerId = owner?.id ?? null;
      }
      limit(`mailip:${ip}`, RATE.emailIp, 3600000);
      limit(`mail:${addr}`, RATE.emailAddr, 600000);
      // login for an address nobody linked: same answer, no mail (no account discovery by email)
      if (!playerId) return { ok: true };
      const code = String(randomInt(0, 1000000)).padStart(6, '0');
      await s.putCode({ email: addr, purpose: mode, playerId, codeHash: hashCode(addr, code), expires: Date.now() + CODE_TTL_MS });
      try {
        await email.send(addr, code);
      } catch (e) {
        log(`[email] send failed: ${e.message}`);
        throw new HttpError(502, 'email_failed');
      }
      return { ok: true };
    },

    'POST /api/email/verify': async (req, url, body) => {
      if (!email) throw new HttpError(503, 'email_unavailable');
      const mode = body?.mode === 'login' ? 'login' : 'link';
      const addr = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const code = typeof body?.code === 'string' ? body.code.replace(/\D/g, '') : '';
      if (!EMAIL_RE.test(addr) || code.length !== 6) throw new HttpError(400, 'bad_code');
      const s = getStore();
      const me = mode === 'link' ? await authed(req) : null;
      const r = await s.checkCode(addr, mode, hashCode(addr, code), CODE_ATTEMPTS);
      if (!r.ok) throw new HttpError(400, r.error === 'expired' ? 'code_expired' : r.error === 'too_many' ? 'too_many_attempts' : 'bad_code');
      if (mode === 'link') {
        if (r.playerId !== me.id) throw new HttpError(400, 'bad_code');
        const u = await s.setEmail(me.id, addr);
        if (u.error) throw new HttpError(409, 'email_taken');
        return { player: self(u.player) };
      }
      const p = await s.playerById(r.playerId);
      if (!p) throw new HttpError(400, 'bad_code');
      const token = randomBytes(32).toString('base64url');
      await s.addSession(p.id, hashToken(token));
      return { token, player: self(p) };
    },
  };

  function cors(req, res) {
    const allow = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const origin = String(req.headers.origin || '');
    // bearer tokens, no cookies: any origin may call unless ALLOWED_ORIGINS narrows it
    const ok = !allow.length ? '*' : allow.includes(origin) ? origin : '';
    if (ok) res.setHeader('access-control-allow-origin', ok);
    res.setHeader('vary', 'origin');
    res.setHeader('access-control-allow-headers', 'authorization, content-type');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-max-age', '600');
  }
  const send = (res, status, obj) => {
    if (res.headersSent) return;
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(obj));
  };
  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let n = 0;
      const chunks = [];
      req.on('data', (d) => {
        n += d.length;
        if (n > MAX_BODY) {
          reject(new HttpError(413, 'too_large'));
          req.destroy();
        } else chunks.push(d);
      });
      req.on('end', () => {
        if (!n) return resolve({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
        } catch {
          reject(new HttpError(400, 'bad_json'));
        }
      });
      req.on('error', reject);
    });

  /** true when the request was an /api/ call (answered here) */
  function handleHttp(req, res, url) {
    if (!url.pathname.startsWith('/api/')) return false;
    cors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return true;
    }
    const fn = routes[`${req.method} ${url.pathname}`];
    if (!fn) {
      send(res, 404, { error: 'not_found' });
      return true;
    }
    (async () => {
      const body = req.method === 'POST' ? await readBody(req) : null;
      return fn(req, url, body);
    })().then(
      (out) => send(res, 200, out),
      (e) => {
        if (e instanceof HttpError) return send(res, e.status, { error: e.code, ...(e.extra ?? {}) });
        log(`[accounts] ${req.method} ${url.pathname} failed: ${e?.message ?? e}`);
        send(res, 500, { error: 'server_error' });
      },
    );
    return true;
  }

  return {
    handleHttp,
    resolveToken,
    attach,
    detach,
    update,
    statusOf,
    get store() {
      return store;
    },
    self,
  };
}
