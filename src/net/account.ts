/**
 * Player account (guest account created on first launch, optional email link to restore it on another device),
 * friends and presence. Talks to the game server's /api (server/accounts.js) and keeps one presence socket open
 * while an account exists (friend requests, invites, friends' status).
 *
 * The server owns name / game ID / friends. Coins, unlocks and stats stay in this browser (src/ui/profile.ts).
 *
 * Events on window: 'bka:account' (account changed / signed out), 'bka:friends' (friends list changed),
 * 'bka:social' (detail: SFriend | SInvite push, for toasts).
 */
import { NetClient, defaultWsUrl, PROTOCOL_VERSION, type PresenceStatus, type SFriend, type SInvite, type ServerMsg } from './client';

export interface Account {
  token: string;
  gameId: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  /** signs in with email + password */
  hasPassword?: boolean;
}
export interface FriendRow {
  gameId: string;
  name: string;
  status: PresenceStatus;
  /** private room code they are in (joinable) */
  room?: string;
  mode?: string;
  /** from their published profile snapshot */
  level?: number;
  rank?: string;
  /** friends since (ms) */
  since?: number;
}
/** what a player publishes for profile cards (server re-validates: server/accounts.js cleanPublicProfile) */
export interface PublicProfile {
  level: number;
  xp: number;
  xpNext: number;
  rank: string;
  stats: { matches: number; wins: number; kills: number; podiums: number; bestStreak: number; deaths: number };
  recent: { mode: string; map: string; position: number; kills: number; xp: number }[];
  badges: string[];
  kart: { body: number; paint: string; number: number };
  at?: number;
}
export interface PlayerCard {
  gameId: string;
  name: string;
  relation: 'none' | 'friend' | 'incoming' | 'outgoing' | 'self';
  status: PresenceStatus;
  room?: string;
  mode?: string;
  since: number | null;
  mutual: number;
  joined: number | null;
  demo: boolean;
  profile: PublicProfile | null;
}
export interface FriendsState {
  friends: FriendRow[];
  incoming: { gameId: string; name: string }[];
  outgoing: { gameId: string; name: string }[];
  loaded: boolean;
}
export interface SearchResult {
  gameId: string;
  name: string;
  status: PresenceStatus;
  relation: 'none' | 'friend' | 'incoming' | 'outgoing' | 'self';
  room?: string;
}
export interface ApiResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T & { error?: string; suggestions?: string[] };
}

const KEY = 'bka.account.v1';

function readStore(): Account | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && typeof v.token === 'string' && typeof v.gameId === 'string' && typeof v.name === 'string' ? v : null;
  } catch {
    return null;
  }
}
let acct: Account | null = readStore();

function writeStore() {
  try {
    if (acct) localStorage.setItem(KEY, JSON.stringify(acct));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: account lives for this tab only */
  }
  window.dispatchEvent(new CustomEvent('bka:account', { detail: acct }));
}

export const getAccount = () => acct;

/** game server HTTP base: VITE_API_URL, else derived from VITE_WS_URL (wss://host/ws -> https://host/api), else this origin */
export function apiBase() {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (env?.VITE_API_URL) return env.VITE_API_URL.replace(/\/$/, '');
  try {
    const u = new URL(defaultWsUrl().replace(/^ws/, 'http'));
    u.pathname = '/api';
    return u.href.replace(/\/$/, '');
  } catch {
    return `${location.origin}/api`;
  }
}

/** network failure resolves with status 0 (never throws) */
async function api<T = Record<string, unknown>>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (auth && acct) headers.authorization = `Bearer ${acct.token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  try {
    const r = await fetch(apiBase() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(12000) });
    // no accounts server behind this URL (a static host / dev server without the /api proxy answers HTML): unavailable
    if (!(r.headers.get('content-type') ?? '').includes('application/json')) return { ok: false, status: 0, data: { error: 'accounts_unavailable' } as ApiResult<T>['data'] };
    const data = (await r.json().catch(() => ({ error: 'bad_response' }))) as ApiResult<T>['data'];
    if (r.status === 401 && auth && acct && path !== '/logout') signOut(false); // token revoked / store reset
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'offline' } as ApiResult<T>['data'] };
  }
}

function setAccount(token: string, p: { gameId: string; name: string; email?: string | null; emailVerified?: boolean; hasPassword?: boolean } | undefined) {
  // a reply without a player (proxy / old server / partial outage) must never wipe or corrupt the stored account
  if (!p || typeof p.gameId !== 'string' || typeof p.name !== 'string') return;
  acct = { token, gameId: p.gameId, name: p.name, email: p.email ?? null, emailVerified: !!p.emailVerified, hasPassword: !!p.hasPassword };
  writeStore();
  social.start();
}

/** forget this device's account (server session too when `server`) */
export function signOut(server = true) {
  const t = acct?.token;
  acct = null;
  friends = { friends: [], incoming: [], outgoing: [], loaded: false };
  social.stop();
  writeStore();
  emitFriends();
  if (server && t) void fetch(`${apiBase()}/logout`, { method: 'POST', headers: { authorization: `Bearer ${t}` } }).catch(() => undefined);
}

// ------------------------------------------------------------------ config
let cfg: Promise<{ email: boolean; mmSeats: number; mmWaitSec: number } | null> | null = null;
export function serverConfig() {
  cfg ??= api<{ email: boolean; mmSeats: number; mmWaitSec: number }>('GET', '/config', undefined, false).then((r) => {
    // a dev server without the /api proxy answers index.html: only a real config counts
    const ok = r.ok && typeof r.data.mmSeats === 'number';
    if (!ok) cfg = null; // retry next time
    return ok ? r.data : null;
  });
  return cfg;
}

// ------------------------------------------------------------------ account
export type NameCheck = { ok: true } | { ok: false; reason: 'invalid' | 'reserved' | 'taken' | 'offline'; suggestions: string[] };
export async function checkName(name: string): Promise<NameCheck> {
  const r = await api<{ ok: boolean; reason?: string }>('GET', `/name?name=${encodeURIComponent(name)}`);
  if (r.status === 0 || !r.ok || typeof r.data.ok !== 'boolean') return { ok: false, reason: 'offline', suggestions: [] };
  return r.data.ok ? { ok: true } : { ok: false, reason: (r.data.reason as 'invalid') ?? 'invalid', suggestions: r.data.suggestions ?? [] };
}

/** guest account with this name; resolves the error code + suggestions on failure */
export async function createAccount(name: string): Promise<{ ok: true } | { ok: false; error: string; suggestions: string[] }> {
  const r = await api<{ token: string; player: Account }>('POST', '/account', { name }, false);
  if (!r.ok) return { ok: false, error: r.data.error ?? 'offline', suggestions: r.data.suggestions ?? [] };
  setAccount(r.data.token, r.data.player);
  return { ok: true };
}

export async function renameAccount(name: string): Promise<{ ok: true } | { ok: false; error: string; suggestions: string[] }> {
  if (!acct) return { ok: false, error: 'no_account', suggestions: [] };
  const r = await api<{ player: Account }>('POST', '/me/name', { name });
  if (!r.ok) return { ok: false, error: r.data.error ?? 'offline', suggestions: r.data.suggestions ?? [] };
  setAccount(acct.token, r.data.player);
  return { ok: true };
}

/** re-reads the account from the server (name changed on another device, token revoked -> signed out) */
export async function refreshAccount() {
  if (!acct) return null;
  const r = await api<{ player: Account }>('GET', '/me');
  if (r.ok && acct) setAccount(acct.token, r.data.player);
  return acct;
}

export async function emailStart(email: string, mode: 'link' | 'login') {
  return api('POST', '/email/start', { email, mode }, mode === 'link');
}
export async function emailVerify(email: string, code: string, mode: 'link' | 'login') {
  const r = await api<{ token?: string; player: Account }>('POST', '/email/verify', { email, code, mode }, mode === 'link');
  if (r.ok) {
    if (mode === 'login' && r.data.token) setAccount(r.data.token, r.data.player);
    else if (acct) setAccount(acct.token, r.data.player);
    if (mode === 'login') void loadFriends();
  }
  return r;
}

// ------------------------------------------------------------------ email + password
type AuthResult = { ok: true } | { ok: false; error: string; suggestions: string[]; retryIn?: number };
const authFail = (r: ApiResult<Record<string, unknown>>): AuthResult => ({
  ok: false,
  error: r.status === 0 ? String(r.data.error ?? 'offline') : String(r.data.error ?? 'server_error'),
  suggestions: (r.data.suggestions as string[] | undefined) ?? [],
  retryIn: typeof r.data.retryIn === 'number' ? r.data.retryIn : undefined,
});
/**
 * Create an email + password account. Signed in as a guest -> that pilot is upgraded (same game ID, friends,
 * progress); otherwise a new pilot named `name` is created and signed in here.
 */
export async function registerWithPassword(email: string, password: string, name?: string): Promise<AuthResult> {
  const r = await api<{ token: string | null; player: Account }>('POST', '/auth/register', { email, password, ...(name ? { name } : {}) }, !!acct);
  if (!r.ok) return authFail(r as ApiResult<Record<string, unknown>>);
  setAccount(r.data.token ?? acct?.token ?? '', r.data.player);
  return { ok: true };
}
/** email + password -> this device signs in as that pilot (replaces any guest pilot on this device) */
export async function loginWithPassword(email: string, password: string): Promise<AuthResult> {
  const r = await api<{ token: string; player: Account }>('POST', '/auth/login', { email, password }, false);
  if (!r.ok) return authFail(r as ApiResult<Record<string, unknown>>);
  friends = { friends: [], incoming: [], outgoing: [], loaded: false };
  social.stop(); // the presence socket belongs to the previous token
  setAccount(r.data.token, r.data.player);
  void loadFriends();
  return { ok: true };
}
export async function changePassword(password: string, newPassword: string): Promise<AuthResult> {
  const r = await api<{ token: string; player: Account }>('POST', '/auth/change-password', { password, newPassword });
  if (!r.ok) return authFail(r as ApiResult<Record<string, unknown>>);
  social.stop();
  setAccount(r.data.token, r.data.player);
  return { ok: true };
}
export async function resetStart(email: string): Promise<AuthResult> {
  const r = await api('POST', '/auth/reset/start', { email }, false);
  return r.ok ? { ok: true } : authFail(r);
}
export async function resetFinish(email: string, code: string, newPassword: string): Promise<AuthResult> {
  const r = await api<{ token: string; player: Account }>('POST', '/auth/reset/finish', { email, code, newPassword }, false);
  if (!r.ok) return authFail(r as ApiResult<Record<string, unknown>>);
  friends = { friends: [], incoming: [], outgoing: [], loaded: false };
  social.stop(); // the presence socket belongs to the previous token
  setAccount(r.data.token, r.data.player);
  void loadFriends();
  return { ok: true };
}

// ------------------------------------------------------------------ friends
let friends: FriendsState = { friends: [], incoming: [], outgoing: [], loaded: false };
export const getFriends = () => friends;
const emitFriends = () => window.dispatchEvent(new CustomEvent('bka:friends', { detail: friends }));

export async function loadFriends() {
  if (!acct) return friends;
  const r = await api<Omit<FriendsState, 'loaded'>>('GET', '/friends');
  if (r.ok) {
    friends = { friends: r.data.friends ?? [], incoming: r.data.incoming ?? [], outgoing: r.data.outgoing ?? [], loaded: true };
    emitFriends();
  }
  return friends;
}

export async function searchPlayers(q: string) {
  const r = await api<{ results: SearchResult[] }>('GET', `/players/search?q=${encodeURIComponent(q)}`);
  return r.ok ? { ok: true as const, results: r.data.results } : { ok: false as const, error: r.data.error ?? 'offline' };
}

export async function friendAction(kind: 'request' | 'accept' | 'decline' | 'remove', gameId: string) {
  const r = await api('POST', `/friends/${kind}`, { gameId });
  if (r.ok) void loadFriends();
  return r;
}

/** a player's profile card (public snapshot + relation; live status for friends) */
export async function getPlayerCard(gameId: string) {
  const r = await api<{ player: PlayerCard }>('GET', `/players/profile?id=${encodeURIComponent(gameId)}`);
  return r.ok ? { ok: true as const, card: r.data.player } : { ok: false as const, error: r.data.error ?? 'offline' };
}

/** this player's saved touch-control settings; null when signed out, offline, never saved or on any error */
export async function loadControls(): Promise<Record<string, unknown> | null> {
  if (!acct) return null;
  const r = await api<{ controls: Record<string, unknown> | null }>('GET', '/me/controls');
  const c = r.ok ? r.data.controls : null;
  return c && typeof c === 'object' ? c : null;
}

/** save touch-control settings on the account (server validates + clamps); false when signed out / offline / rejected */
export async function saveControls(c: Record<string, unknown>): Promise<boolean> {
  if (!acct) return false;
  const r = await api<{ ok: boolean }>('POST', '/me/controls', { controls: c });
  return r.ok && r.data.ok === true;
}

/** publish this player's snapshot for profile cards; skipped when unchanged since the last publish */
let lastPub = '';
export async function publishProfile(p: PublicProfile) {
  if (!acct) return false;
  const body = JSON.stringify(p);
  const key = `bka.pubProfile.${acct.gameId}`;
  try {
    lastPub ||= localStorage.getItem(key) ?? '';
  } catch {
    /* storage blocked */
  }
  if (body === lastPub) return true;
  const r = await api('POST', '/me/profile', { profile: p });
  if (r.ok) {
    lastPub = body;
    try {
      localStorage.setItem(key, body);
    } catch {
      /* storage blocked */
    }
  }
  return r.ok;
}

export async function inviteFriend(gameId: string) {
  return api('POST', '/friends/invite', { gameId });
}

/** friends to invite as soon as this client is in a private room (Invite pressed from the menu) */
const pendingInvites = new Set<string>();
export function queueInvite(gameId: string) {
  pendingInvites.add(gameId);
}
export function hasPendingInvites() {
  return pendingInvites.size > 0;
}
/** call once inside a private room: sends the queued invites; resolves the names that were invited */
export async function flushInvites(): Promise<string[]> {
  const ids = [...pendingInvites];
  pendingInvites.clear();
  const sent: string[] = [];
  for (const id of ids) {
    // the server only sees the room once the hello is through: one retry covers the race
    let r = await inviteFriend(id);
    if (!r.ok && r.data.error === 'not_in_room') {
      await new Promise((res) => setTimeout(res, 800));
      r = await inviteFriend(id);
    }
    if (r.ok) sent.push(friends.friends.find((f) => f.gameId === id)?.name ?? id);
  }
  return sent;
}

// ------------------------------------------------------------------ presence socket
const social = (() => {
  let ws: WebSocket | null = null;
  let retry = 0;
  let timer = 0;
  let pingT = 0;
  let wanted = false;
  const connect = () => {
    clearTimeout(timer);
    if (!wanted || !acct || ws) return;
    let sock: WebSocket;
    try {
      sock = new WebSocket(defaultWsUrl());
    } catch {
      return schedule();
    }
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ t: 'social', v: PROTOCOL_VERSION, auth: acct?.token }));
    sock.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(e.data as string);
      } catch {
        return;
      }
      onMsg(m);
    };
    sock.onclose = (e) => {
      if (ws === sock) ws = null;
      clearInterval(pingT);
      if (e.code === 4009) return signOut(false); // token no longer valid
      schedule();
    };
    sock.onerror = () => undefined;
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!wanted) return;
    const ms = Math.min(30000, 2000 * 2 ** Math.min(retry++, 4));
    timer = window.setTimeout(connect, ms);
  };
  const onMsg = (m: ServerMsg) => {
    switch (m.t) {
      case 'social':
        retry = 0;
        clearInterval(pingT);
        // keeps proxies from idling the socket out
        pingT = window.setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'ping', c: performance.now() })), 25000);
        if (acct && (m.player.name !== acct.name || m.player.email !== acct.email)) setAccount(acct.token, m.player);
        void loadFriends();
        return;
      case 'presence': {
        const f = friends.friends.find((x) => x.gameId === m.gameId);
        if (!f) return;
        if (f.status !== m.status) window.dispatchEvent(new CustomEvent('bka:presence', { detail: { gameId: f.gameId, name: f.name, from: f.status, to: m.status } }));
        f.status = m.status;
        f.room = m.room;
        f.mode = m.mode;
        const rank = { match: 0, lobby: 1, online: 2, offline: 3 } as const;
        friends.friends.sort((a, b) => rank[a.status] - rank[b.status] || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
        emitFriends();
        return;
      }
      case 'friend':
      case 'invite':
        if (m.t === 'friend') void loadFriends();
        window.dispatchEvent(new CustomEvent<SFriend | SInvite>('bka:social', { detail: m }));
        return;
    }
  };
  return {
    start() {
      wanted = true;
      if (ws && ws.readyState <= 1) return;
      ws = null;
      retry = 0;
      connect();
    },
    stop() {
      wanted = false;
      clearTimeout(timer);
      clearInterval(pingT);
      const w = ws;
      ws = null;
      if (w) {
        w.onclose = null;
        w.close();
      }
    },
    get connected() {
      return ws?.readyState === 1;
    },
  };
})();

/** boot: verify the stored account and open the presence socket */
export function initAccount() {
  if (!acct) return;
  social.start();
  void refreshAccount();
}

// game connections carry the account token; a refused one signs this device out (the match goes on as a guest)
NetClient.auth = {
  token: () => acct?.token,
  invalid: () => signOut(false),
};
