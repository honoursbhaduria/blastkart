// Accounts / friends / presence / invites / matchmaking tests against a locally spawned game server.
//   node dev/accounts/test.mjs            in-memory store (STORE=memory)
//   node dev/accounts/test.mjs --pg       Neon: reads server/.env, uses a throwaway schema bk_test_<rand>, drops it after
// Port 8803 (override with PORT). Exits non-zero on the first failure.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PG = process.argv.includes('--pg');
const PORT = Number(process.env.PORT) || 8803;
const BASE = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}/ws`;
const SCHEMA = `bk_test_${Math.random().toString(36).slice(2, 8)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOOK = { body: 1, paint: '#e8471c', helmet: '#f5f6f8', number: 7 };

function readEnvFile() {
  const out = {};
  const p = path.join(ROOT, 'server/.env');
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const env = { ...process.env, PORT: String(PORT), ACCOUNT_RATE_PER_HOUR: '1000', SEARCH_RATE_PER_MIN: '1000', LOGIN_RATE: '1000', REGISTER_RATE: '1000', FRIEND_RATE_PER_HOUR: '1000', MM_WAIT_MS: '10000', SEAT_GRACE_MS: '15000' };
delete env.QUIET;
if (PG && process.env.TEST_DATABASE_URL) {
  // a local / throwaway Postgres (e.g. TEST_DATABASE_URL=postgres://bk@127.0.0.1:54329/bk): console email so every flow runs
  Object.assign(env, { DATABASE_URL: process.env.TEST_DATABASE_URL, DB_SCHEMA: SCHEMA, EMAIL_PROVIDER: 'console' });
  delete env.STORE;
} else if (PG) {
  const e = readEnvFile();
  if (!e.DATABASE_URL) throw new Error('server/.env has no DATABASE_URL');
  Object.assign(env, { DATABASE_URL: e.DATABASE_URL, DB_SCHEMA: SCHEMA });
  delete env.STORE;
  delete env.EMAIL_PROVIDER; // prod-like: no provider -> 503
} else {
  Object.assign(env, { STORE: 'memory', EMAIL_PROVIDER: 'console' });
  delete env.DATABASE_URL;
}

let logBuf = '';
const srv = spawn(process.execPath, [path.join(ROOT, 'server/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => (logBuf += d));
srv.stderr.on('data', (d) => (logBuf += d));

async function api(method, p, { token, body } = {}) {
  const r = await fetch(BASE + p, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
}

/** ws wrapper: collects messages, wait(pred) */
function sock() {
  const ws = new WebSocket(WS);
  const msgs = [];
  const waiters = [];
  let closed = null;
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    msgs.push(m);
    for (const w of [...waiters]) if (w.pred(m)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.res(m);
    }
  });
  ws.on('close', (code) => {
    closed = code;
    for (const w of [...waiters]) if (w.onClose) w.res({ t: '__close', code });
  });
  const open = new Promise((r, j) => {
    ws.once('open', r);
    ws.once('error', j);
  });
  return {
    ws,
    msgs,
    get closed() {
      return closed;
    },
    open,
    send: (m) => ws.send(JSON.stringify(m)),
    wait(pred, ms = 5000, onClose = false) {
      const hit = msgs.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((res, rej) => {
        const w = { pred, res, onClose };
        waiters.push(w);
        setTimeout(() => {
          const i = waiters.indexOf(w);
          if (i >= 0) {
            waiters.splice(i, 1);
            rej(new Error(`timeout waiting (${ms} ms); got ${msgs.map((x) => x.t).join(',')}`));
          }
        }, ms);
      });
    },
    close: () => ws.close(),
  };
}
async function social(token) {
  const s = sock();
  await s.open;
  s.send({ t: 'social', v: 1, auth: token });
  await s.wait((m) => m.t === 'social');
  return s;
}
async function game(hello) {
  const s = sock();
  await s.open;
  s.send({ t: 'hello', v: 1, look: LOOK, name: 'x', ...hello });
  return s;
}

let passed = 0;
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name} (${Date.now() - t0} ms)`);
  } catch (e) {
    console.log(`  FAIL ${name}\n${e.stack}`);
    throw e;
  }
}
const uniq = () => Math.random().toString(36).slice(2, 7);
async function newAcct(name) {
  const r = await api('POST', '/api/account', { body: { name } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { token: r.body.token, ...r.body.player };
}

async function main() {
  for (let i = 0; i < 100; i++) {
    const h = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
    if (h?.accounts && h.accounts !== 'starting') break;
    await sleep(200);
  }
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  console.log(`store: ${health.accounts}${PG ? ` (schema ${SCHEMA})` : ''}`);
  assert.equal(health.accounts, PG ? 'pg' : 'memory');

  const tag = uniq();
  let A, B, C;

  await test('account creation: token + BK- game id, no email', async () => {
    A = await newAcct(`Ann${tag}`);
    assert.match(A.gameId, /^BK-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/);
    assert.ok(A.token.length >= 40);
    assert.equal(A.email, null);
    B = await newAcct(`Bob${tag}`);
    C = await newAcct(`Cy${tag}`);
    assert.notEqual(A.gameId, B.gameId);
  });

  await test('unique names (case-insensitive) with suggestions; invalid + reserved refused', async () => {
    const dup = await api('POST', '/api/account', { body: { name: `ANN${tag}` } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error, 'name_taken');
    assert.ok(dup.body.suggestions.length >= 1);
    for (const sug of dup.body.suggestions) assert.equal((await api('GET', `/api/name?name=${encodeURIComponent(sug)}`)).body.ok, true);
    const chk = await api('GET', `/api/name?name=ann${tag}`);
    assert.deepEqual([chk.body.ok, chk.body.reason], [false, 'taken']);
    assert.equal((await api('GET', `/api/name?name=${encodeURIComponent('<b>x')}`)).body.reason, 'invalid');
    assert.equal((await api('GET', '/api/name?name=Vortex')).body.reason, 'reserved');
    assert.equal((await api('POST', '/api/account', { body: { name: 'a' } })).status, 400);
    // own name (case change) is fine for its owner
    assert.equal((await api('GET', `/api/name?name=ANN${tag}`, { token: A.token })).body.ok, true);
  });

  await test('token auth: /api/me, bad token 401, rename uniqueness', async () => {
    const me = await api('GET', '/api/me', { token: A.token });
    assert.equal(me.body.player.gameId, A.gameId);
    assert.equal((await api('GET', '/api/me', { token: 'x'.repeat(43) })).status, 401);
    assert.equal((await api('GET', '/api/me')).status, 401);
    assert.equal((await api('POST', '/api/me/name', { token: A.token, body: { name: `bob${tag}` } })).status, 409);
    const rn = await api('POST', '/api/me/name', { token: A.token, body: { name: `Anna${tag}` } });
    assert.equal(rn.body.player.name, `Anna${tag}`);
    A.name = rn.body.player.name;
    assert.equal((await api('GET', `/api/name?name=Ann${tag}`)).body.ok, true, 'old name is free again');
  });

  await test('search by game id (any format) and exact name; never leaks id / email', async () => {
    const raw = B.gameId.slice(3).toLowerCase();
    for (const q of [B.gameId, raw, `bk ${raw}`, `BK${raw}`]) {
      const r = await api('GET', `/api/players/search?q=${encodeURIComponent(q)}`, { token: A.token });
      assert.equal(r.body.results.length, 1, q);
      assert.deepEqual(Object.keys(r.body.results[0]).sort(), ['gameId', 'name', 'relation', 'status']);
      assert.equal(r.body.results[0].relation, 'none');
    }
    const byName = await api('GET', `/api/players/search?q=BOB${tag}`, { token: A.token });
    assert.equal(byName.body.results[0].gameId, B.gameId);
    assert.equal((await api('GET', '/api/players/search?q=nobody_here', { token: A.token })).body.results.length, 0);
    assert.equal((await api('GET', `/api/players/search?q=${B.gameId}`)).status, 401);
  });

  let sA, sB, sC;
  await test('friend request lifecycle + live pushes (request, accept, decline, remove)', async () => {
    sA = await social(A.token);
    sB = await social(B.token);
    sC = await social(C.token);
    const rq = await api('POST', '/api/friends/request', { token: A.token, body: { gameId: B.gameId } });
    assert.equal(rq.body.relation, 'outgoing');
    const push = await sB.wait((m) => m.t === 'friend' && m.kind === 'request');
    assert.deepEqual(push.from, { gameId: A.gameId, name: A.name });
    let fb = (await api('GET', '/api/friends', { token: B.token })).body;
    assert.equal(fb.incoming[0].gameId, A.gameId);
    assert.equal((await api('GET', '/api/friends', { token: A.token })).body.outgoing[0].gameId, B.gameId);
    assert.equal((await api('POST', '/api/friends/accept', { token: B.token, body: { gameId: A.gameId } })).body.relation, 'friend');
    await sA.wait((m) => m.t === 'friend' && m.kind === 'accepted');
    fb = (await api('GET', '/api/friends', { token: B.token })).body;
    assert.equal(fb.friends.length, 1);
    assert.equal(fb.friends[0].status, 'online');
    // C -> A, A declines
    await api('POST', '/api/friends/request', { token: C.token, body: { gameId: A.gameId } });
    await sA.wait((m) => m.t === 'friend' && m.kind === 'request' && m.from.gameId === C.gameId);
    assert.equal((await api('POST', '/api/friends/decline', { token: A.token, body: { gameId: C.gameId } })).body.relation, 'none');
    await sC.wait((m) => m.t === 'friend' && m.kind === 'removed');
    // crossing requests auto-accept: C -> B, B -> C
    await api('POST', '/api/friends/request', { token: C.token, body: { gameId: B.gameId } });
    assert.equal((await api('POST', '/api/friends/request', { token: B.token, body: { gameId: C.gameId } })).body.relation, 'friend');
    // remove
    assert.equal((await api('POST', '/api/friends/remove', { token: C.token, body: { gameId: B.gameId } })).body.relation, 'none');
    assert.equal((await api('GET', '/api/friends', { token: C.token })).body.friends.length, 0);
    assert.equal((await api('POST', '/api/friends/request', { token: A.token, body: { gameId: A.gameId } })).status, 400);
    assert.equal((await api('POST', '/api/friends/request', { token: A.token, body: { gameId: 'BK-ZZZZZ' } })).status, 404);
  });

  await test('hello auth: account name wins; bad token refused (4009)', async () => {
    const g = await game({ auth: A.token, name: 'Impostor', create: { mode: 'ffa' } });
    const w = await g.wait((m) => m.t === 'welcome');
    assert.equal(w.players.find((p) => p.id === w.id).name, A.name);
    g.close();
    const bad = await game({ auth: 'y'.repeat(43), queue: true });
    const e = await bad.wait((m) => m.t === 'error' || m.t === '__close', 5000, true);
    assert.equal(e.msg, 'auth failed');
    await sleep(100);
    assert.equal(bad.closed, 4009);
  });

  await test('presence: friend sees lobby -> offline; invite -> join', async () => {
    const host = await game({ auth: A.token, create: { mode: 'team', map: 'proving', duration: 720 } });
    const w = await host.wait((m) => m.t === 'welcome');
    const pr = await sB.wait((m) => m.t === 'presence' && m.gameId === A.gameId && m.status === 'lobby' && m.room === w.room);
    assert.equal(pr.mode, 'team');
    const fl = (await api('GET', '/api/friends', { token: B.token })).body.friends.find((f) => f.gameId === A.gameId);
    assert.equal(fl.room, w.room);
    // invite B (friend) -> social push with the code; C (not a friend) refused
    assert.equal((await api('POST', '/api/friends/invite', { token: A.token, body: { gameId: B.gameId } })).body.ok, true);
    const inv = await sB.wait((m) => m.t === 'invite');
    assert.deepEqual([inv.room, inv.from.gameId, inv.mode], [w.room, A.gameId, 'team']);
    assert.equal((await api('POST', '/api/friends/invite', { token: A.token, body: { gameId: C.gameId } })).status, 403);
    assert.equal((await api('POST', '/api/friends/invite', { token: B.token, body: { gameId: A.gameId } })).body.error, 'not_in_room');
    const guest = await game({ auth: B.token, room: inv.room, join: true });
    const wb = await guest.wait((m) => m.t === 'welcome');
    assert.equal(wb.room, w.room);
    assert.ok(wb.versus.players.some((p) => p.name === A.name) && wb.versus.players.some((p) => p.name === B.name));
    await sA.wait((m) => m.t === 'presence' && m.gameId === B.gameId && m.status === 'lobby');
    // seat reclaim by account: B drops and comes back without a seat token -> same id
    guest.close();
    await sleep(300);
    const back = await game({ auth: B.token, room: inv.room, join: true });
    const wb2 = await back.wait((m) => m.t === 'welcome');
    assert.equal(wb2.id, wb.id, 'reclaimed own seat');
    back.close();
    await sleep(300);
    // a guest with the same name + paint cannot take a signed-in player's held seat
    const imp = await game({ name: B.name, room: inv.room, join: true });
    const wi = await imp.wait((m) => m.t === 'welcome');
    assert.notEqual(wi.id, wb.id);
    imp.close();
    host.close();
    await sB.wait((m) => m.t === 'presence' && m.gameId === A.gameId && m.status === 'online');
    sA.close();
    await sB.wait((m) => m.t === 'presence' && m.gameId === A.gameId && m.status === 'offline');
  });

  await test('matchmaking: 2 real players matched together, bots fill to 8 after 10 s', async () => {
    const t0 = Date.now();
    const p1 = await game({ auth: A.token, queue: true });
    const q1 = await p1.wait((m) => m.t === 'queue');
    assert.ok(q1.left > 9 && q1.left <= 10, `left ${q1.left}`);
    await sleep(1500);
    const p2 = await game({ auth: B.token, queue: true });
    const q2 = await p1.wait((m) => m.t === 'queue' && m.found === 2);
    assert.deepEqual(q2.names.sort(), [A.name, B.name].sort());
    assert.ok(q2.left < 9, 'one shared countdown');
    const presence = await sB.wait((m) => m.t === 'presence' && m.gameId === A.gameId && m.status === 'lobby');
    assert.ok(presence);
    const w1 = await p1.wait((m) => m.t === 'welcome', 12000);
    const w2 = await p2.wait((m) => m.t === 'welcome', 2000);
    const dt = Date.now() - t0;
    assert.ok(dt >= 9500 && dt < 12000, `matched after ${dt} ms`);
    assert.equal(w1.room, w2.room);
    assert.equal(w1.players.length, 8);
    assert.equal(w1.players.filter((p) => p.bot).length, 6);
    assert.equal(w1.host, w1.id, 'first in the queue drives the bots');
    assert.equal(w2.host, w1.id);
    assert.ok(w1.players.every((p) => p.team === undefined));
    // the host drives a bot: its state is relayed
    const bot = w1.players.find((p) => p.bot);
    p1.send({ t: 'state', s: { x: 1, y: 0, z: 2, yaw: 0, vx: 0, vz: 0, hp: 100, alive: true, st: 0, f: 0, item: null }, b: [{ id: bot.id, s: { x: 5, y: 0, z: 5, yaw: 0, vx: 0, vz: 0, hp: 100, alive: true, st: 0, f: 0, item: null } }] });
    await p2.wait((m) => m.t === 'snap' && m.k.some((k) => k.id === bot.id));
    // host leaves: the other human takes over the bots
    p1.close();
    const h = await p2.wait((m) => m.t === 'host');
    assert.equal(h.id, w2.id);
    p2.close();
  });

  let loneRoom;
  await test('matchmaking: a lone player gets bots after 10 s', async () => {
    const t0 = Date.now();
    const p = await game({ auth: C.token, queue: true });
    const w = await p.wait((m) => m.t === 'welcome', 12000);
    const dt = Date.now() - t0;
    loneRoom = w.room;
    assert.ok(dt >= 9500, `waited ${dt} ms`);
    assert.equal(w.players.filter((x) => x.bot).length, 7);
    assert.equal(new Set(w.players.map((x) => x.name.toLowerCase())).size, 8, 'no duplicate names in the room');
    p.close();
  });

  await test('matchmaking: leaving the queue removes you', async () => {
    // C is still entitled to its previous match. Check that first, then queue a fresh guest.
    const back = await game({ auth: C.token, queue: true });
    assert.equal((await back.wait((m) => m.t === 'welcome')).room, loneRoom);
    back.close();
    const p = await game({ name: 'FreshGuest', queue: true });
    await p.wait((m) => m.t === 'queue');
    p.close();
    await sleep(200);
    assert.equal((await fetch(`${BASE}/health`).then((r) => r.json())).queue, 0);
  });

  await test('email: link + restore on another device (or 503 without a provider)', async () => {
    const cfg = (await api('GET', '/api/config')).body;
    assert.equal(cfg.mmSeats, 8);
    assert.equal(cfg.mmWaitSec, 10);
    const addr = `pilot.${tag}@example.com`;
    if (!cfg.email) {
      const r = await api('POST', '/api/email/start', { token: B.token, body: { email: addr, mode: 'link' } });
      assert.equal(r.status, 503);
      assert.equal(r.body.error, 'email_unavailable');
      return;
    }
    const codeFor = async (email) => {
      for (let i = 0; i < 40; i++) {
        const m = [...logBuf.matchAll(/login code for (\S+): (\d{6})/g)].filter((x) => x[1] === email).pop();
        if (m) return m[2];
        await sleep(50);
      }
      throw new Error('no code in log');
    };
    assert.equal((await api('POST', '/api/email/start', { token: B.token, body: { email: addr, mode: 'link' } })).body.ok, true);
    const code = await codeFor(addr);
    assert.equal((await api('POST', '/api/email/verify', { token: B.token, body: { email: addr, code: code === '000000' ? '111111' : '000000', mode: 'link' } })).body.error, 'bad_code');
    const v = await api('POST', '/api/email/verify', { token: B.token, body: { email: addr, code, mode: 'link' } });
    assert.equal(v.body.player.email, addr);
    // someone else cannot link the same address
    assert.equal((await api('POST', '/api/email/start', { token: C.token, body: { email: addr, mode: 'link' } })).body.error, 'email_taken');
    logBuf = '';
    assert.equal((await api('POST', '/api/email/start', { body: { email: addr.toUpperCase(), mode: 'login' } })).body.ok, true);
    const code2 = await codeFor(addr);
    const l = await api('POST', '/api/email/verify', { body: { email: addr, code: code2, mode: 'login' } });
    assert.equal(l.body.player.gameId, B.gameId);
    assert.notEqual(l.body.token, B.token);
    assert.equal((await api('GET', '/api/me', { token: l.body.token })).body.player.gameId, B.gameId);
    // unknown address: same answer, no mail
    logBuf = '';
    assert.equal((await api('POST', '/api/email/start', { body: { email: `nobody.${tag}@example.com`, mode: 'login' } })).body.ok, true);
    await sleep(200);
    assert.ok(!/login code for nobody/.test(logBuf));
    // other players never see the email
    const s = await api('GET', `/api/players/search?q=${B.gameId}`, { token: A.token });
    assert.ok(!JSON.stringify(s.body).includes('@'));
  });

  await test('CORS preflight + logout', async () => {
    const r = await fetch(`${BASE}/api/friends`, { method: 'OPTIONS', headers: { origin: 'https://example.vercel.app', 'access-control-request-headers': 'authorization' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    const t = await newAcct(`Lo${tag}`);
    assert.equal((await api('POST', '/api/logout', { token: t.token })).body.ok, true);
    assert.equal((await api('GET', '/api/me', { token: t.token })).status, 401);
  });

  await test('old clients (no queue / no auth) still get the instant free-for-all join', async () => {
    const g = await game({ name: 'Legacy' });
    const w = await g.wait((m) => m.t === 'welcome');
    assert.ok(w.room);
    g.close();
  });

  await test('public profile: publish (validated) + profile card (relation, since, mutual, no private fields)', async () => {
    const P = await newAcct(`Pp${tag}`);
    const Q = await newAcct(`Pq${tag}`);
    const R = await newAcct(`Pr${tag}`);
    for (const [x, y] of [[P, Q], [P, R], [Q, R]]) {
      await api('POST', '/api/friends/request', { token: x.token, body: { gameId: y.gameId } });
      await api('POST', '/api/friends/accept', { token: y.token, body: { gameId: x.gameId } });
    }
    assert.equal((await api('POST', '/api/me/profile', { token: Q.token, body: { profile: 'nope' } })).status, 400);
    const pub = { level: 9999, rank: 'Pro<b>', stats: { matches: 5, wins: 2, kills: -4 }, recent: Array(9).fill({ mode: 'ffa', map: 'sluice', position: 2, kills: 3 }), kart: { body: 2, paint: 'javascript:', number: 7 }, extra: 'x' };
    assert.equal((await api('POST', '/api/me/profile', { token: Q.token, body: { profile: pub } })).body.ok, true);
    const c = await api('GET', `/api/players/profile?id=${Q.gameId}`, { token: P.token });
    assert.equal(c.status, 200);
    const pl = c.body.player;
    assert.equal(pl.relation, 'friend');
    assert.equal(pl.mutual, 1);
    assert.ok(pl.since > 0);
    assert.equal(pl.profile.level, 999);
    assert.equal(pl.profile.rank, 'Prob');
    assert.equal(pl.profile.stats.kills, 0);
    assert.equal(pl.profile.recent.length, 5);
    assert.equal(pl.profile.kart.paint, '#e8471c');
    assert.equal(pl.profile.extra, undefined);
    assert.equal(pl.email, undefined);
    assert.equal(pl.id, undefined);
    const fl = (await api('GET', '/api/friends', { token: P.token })).body.friends.find((f) => f.gameId === Q.gameId);
    assert.equal(fl.level, 999);
    assert.equal((await api('GET', `/api/players/profile?id=BK-22222`, { token: P.token })).status, 404);
    assert.equal((await api('GET', `/api/players/profile?id=zz`, { token: P.token })).status, 400);
    assert.equal((await api('GET', `/api/players/profile?id=${Q.gameId}`)).status, 401);
    const self = (await api('GET', `/api/players/profile?id=${P.gameId}`, { token: P.token })).body.player;
    assert.equal(self.relation, 'self');
    assert.equal(self.profile, null);
  });

  await test('touch controls: save/load per account, validated + clamped, private', async () => {
    const P = await newAcct(`Tc${tag}`);
    const Q = await newAcct(`Td${tag}`);
    assert.equal((await api('GET', '/api/me/controls')).status, 401);
    assert.equal((await api('POST', '/api/me/controls', { body: { controls: { scheme: 'arrows' } } })).status, 401);
    assert.equal((await api('GET', '/api/me/controls', { token: P.token })).body.controls, null);
    for (const bad of ['nope', 5, null, [1, 2]]) {
      const r = await api('POST', '/api/me/controls', { token: P.token, body: { controls: bad } });
      assert.equal(r.status, 400);
      assert.equal(r.body.error, 'bad_controls');
    }
    const raw = {
      scheme: 'arrows', opacity: 0.05, size: 9, haptics: true, evil: '<x>',
      layout: { steer: { x: 0.1, y: 0.8, s: 1.2 }, fire: { x: 1.5, y: -2, s: 5 }, drift: { x: 0.7, y: 0.85 }, hack: { x: 0.5, y: 0.5, s: 1 }, pause: 'x' },
    };
    assert.equal((await api('POST', '/api/me/controls', { token: P.token, body: { controls: raw } })).body.ok, true);
    const got = (await api('GET', '/api/me/controls', { token: P.token })).body.controls;
    assert.deepEqual(got, {
      scheme: 'arrows', opacity: 0.3, size: 1.6, haptics: true,
      layout: { steer: { x: 0.1, y: 0.8, s: 1.2 }, fire: { x: 1, y: 0, s: 1.8 }, drift: { x: 0.7, y: 0.85, s: 1 } },
    });
    const bogus = await api('POST', '/api/me/controls', { token: P.token, body: { controls: { scheme: 'wheel', opacity: 'a' } } });
    assert.equal(bogus.status, 200); // object accepted, bad fields dropped
    assert.deepEqual((await api('GET', '/api/me/controls', { token: P.token })).body.controls, {});
    await api('POST', '/api/me/controls', { token: P.token, body: { controls: raw } });
    assert.equal((await api('GET', '/api/me/controls', { token: Q.token })).body.controls, null); // per account
    // never shown on profile cards
    const again = await api('GET', '/api/me/controls', { token: P.token });
    assert.equal(again.body.controls.scheme, 'arrows');
    await api('POST', '/api/me/profile', { token: P.token, body: { profile: { level: 3 } } });
    await api('POST', '/api/friends/request', { token: P.token, body: { gameId: Q.gameId } });
    await api('POST', '/api/friends/accept', { token: Q.token, body: { gameId: P.gameId } });
    const card = (await api('GET', `/api/players/profile?id=${P.gameId}`, { token: Q.token })).body.player;
    assert.equal(JSON.stringify(card).includes('controls'), false);
    assert.equal(JSON.stringify(card).includes('arrows'), false);
  });

  await test('password: register, duplicate email, wrong password, login, generic errors, lockout', async () => {
    const addr = `pw.${tag}@Example.com`;
    const low = addr.toLowerCase();
    assert.equal((await api('POST', '/api/auth/register', { body: { email: addr, password: 'short1', name: `Pw${tag}` } })).body.error, 'weak_password');
    assert.equal((await api('POST', '/api/auth/register', { body: { email: addr, password: 'lettersonly', name: `Pw${tag}` } })).body.error, 'weak_password');
    assert.equal((await api('POST', '/api/auth/register', { body: { email: 'nope', password: 'abcd1234', name: `Pw${tag}` } })).body.error, 'bad_email');
    const r = await api('POST', '/api/auth/register', { body: { email: addr, password: 'abcd1234', name: `Pw${tag}` } });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.equal(r.body.player.email, low);
    assert.equal(r.body.player.hasPassword, true);
    assert.equal(r.body.player.emailVerified, false);
    const dup = await api('POST', '/api/auth/register', { body: { email: low, password: 'abcd1234', name: `Pw2${tag}` } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error, 'email_taken');
    const bad = await api('POST', '/api/auth/login', { body: { email: low, password: 'wrong1234' } });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error, 'bad_login');
    const none = await api('POST', '/api/auth/login', { body: { email: `nobody.${tag}@example.com`, password: 'abcd1234' } });
    assert.equal(none.status, 401);
    assert.equal(none.body.error, 'bad_login'); // same answer: no account discovery
    const ok = await api('POST', '/api/auth/login', { body: { email: addr.toUpperCase(), password: 'abcd1234' } });
    assert.equal(ok.status, 200);
    assert.notEqual(ok.body.token, r.body.token);
    assert.equal(ok.body.player.gameId, r.body.player.gameId);
    assert.ok(!logBuf.includes('abcd1234'), 'password never logged');
    // lockout: 5 wrong in a row -> locked, even the right password waits
    const lockAddr = `lock.${tag}@example.com`;
    await api('POST', '/api/auth/register', { body: { email: lockAddr, password: 'abcd1234', name: `Lk${tag}` } });
    for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/api/auth/login', { body: { email: lockAddr, password: `nope${i}xyz1` } })).status, 401);
    const locked = await api('POST', '/api/auth/login', { body: { email: lockAddr, password: 'abcd1234' } });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error, 'locked');
    assert.ok(locked.body.retryIn > 0);
  });

  await test('password: guest upgrade keeps game ID + friends; change password revokes other sessions', async () => {
    const G = await newAcct(`Gu${tag}`);
    const H = await newAcct(`Gh${tag}`);
    await api('POST', '/api/friends/request', { token: G.token, body: { gameId: H.gameId } });
    await api('POST', '/api/friends/accept', { token: H.token, body: { gameId: G.gameId } });
    const addr = `guest.${tag}@example.com`;
    const up = await api('POST', '/api/auth/register', { token: G.token, body: { email: addr, password: 'race2win' } });
    assert.equal(up.status, 200);
    assert.equal(up.body.player.gameId, G.gameId);
    assert.equal(up.body.player.name, `Gu${tag}`);
    assert.equal(up.body.player.hasPassword, true);
    assert.equal((await api('POST', '/api/auth/register', { token: G.token, body: { email: addr, password: 'race2win' } })).body.error, 'has_password');
    const other = await api('POST', '/api/auth/login', { body: { email: addr, password: 'race2win' } });
    assert.equal(other.body.player.gameId, G.gameId);
    assert.ok((await api('GET', '/api/friends', { token: other.body.token })).body.friends.some((f) => f.gameId === H.gameId));
    assert.equal((await api('POST', '/api/auth/change-password', { token: G.token, body: { password: 'wrong999x', newPassword: 'faster88' } })).status, 403);
    assert.equal((await api('POST', '/api/auth/change-password', { token: G.token, body: { password: 'race2win', newPassword: 'short' } })).body.error, 'weak_password');
    const ch = await api('POST', '/api/auth/change-password', { token: G.token, body: { password: 'race2win', newPassword: 'faster88' } });
    assert.equal(ch.status, 200);
    assert.ok(ch.body.token);
    assert.equal((await api('GET', '/api/me', { token: other.body.token })).status, 401); // other device signed out
    assert.equal((await api('GET', '/api/me', { token: G.token })).status, 401); // old token rotated
    assert.equal((await api('GET', '/api/me', { token: ch.body.token })).status, 200);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: addr, password: 'race2win' } })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: addr, password: 'faster88' } })).status, 200);
  });

  await test('password: reset via email code (or 503 without a provider)', async () => {
    const cfg = (await api('GET', '/api/config')).body;
    const addr = `reset.${tag}@example.com`;
    const reg = await api('POST', '/api/auth/register', { body: { email: addr, password: 'first1st', name: `Rs${tag}` } });
    if (!cfg.email) {
      assert.equal((await api('POST', '/api/auth/reset/start', { body: { email: addr } })).status, 503);
      return;
    }
    logBuf = '';
    assert.equal((await api('POST', '/api/auth/reset/start', { body: { email: `ghost.${tag}@example.com` } })).body.ok, true); // no discovery
    assert.equal((await api('POST', '/api/auth/reset/start', { body: { email: addr } })).body.ok, true);
    let code = null;
    for (let i = 0; i < 40 && !code; i++) {
      code = [...logBuf.matchAll(/login code for (\S+): (\d{6})/g)].filter((x) => x[1] === addr).pop()?.[2] ?? null;
      if (!code) await sleep(50);
    }
    assert.ok(code, 'reset code sent');
    assert.ok(!/ghost\./.test(logBuf));
    assert.equal((await api('POST', '/api/auth/reset/finish', { body: { email: addr, code, newPassword: 'nope' } })).body.error, 'weak_password');
    assert.equal((await api('POST', '/api/auth/reset/finish', { body: { email: addr, code: code === '000000' ? '111111' : '000000', newPassword: 'second2nd' } })).body.error, 'bad_code');
    const fin = await api('POST', '/api/auth/reset/finish', { body: { email: addr, code, newPassword: 'second2nd' } });
    assert.equal(fin.status, 200);
    assert.equal(fin.body.player.gameId, reg.body.player.gameId);
    assert.equal(fin.body.player.emailVerified, true);
    assert.equal((await api('GET', '/api/me', { token: reg.body.token })).status, 401); // old sessions revoked
    assert.equal((await api('POST', '/api/auth/login', { body: { email: addr, password: 'first1st' } })).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { body: { email: addr, password: 'second2nd' } })).status, 200);
    assert.equal((await api('POST', '/api/auth/reset/finish', { body: { email: addr, code, newPassword: 'third3rd' } })).status, 400); // single use
  });

  sB.close();
  sC.close();
  console.log(`\n${passed} passed (${PG ? 'neon' : 'memory'})`);
}

async function cleanupPg() {
  if (!PG) return;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL.replace(/sslmode=require/, 'sslmode=verify-full'), max: 1 });
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await pool.end();
  console.log(`dropped schema ${SCHEMA}`);
}

let code = 0;
try {
  await main();
} catch {
  code = 1;
  console.log('--- server log tail ---\n' + logBuf.split('\n').slice(-30).join('\n'));
} finally {
  srv.kill('SIGTERM');
  await sleep(300);
  await cleanupPg().catch((e) => console.log('cleanup failed', e.message));
  process.exit(code);
}
