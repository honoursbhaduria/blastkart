// Server robustness / fuzz tests. Spawns its own server/server.js on port 8801 (override: PORT=xxxx).
// Usage: node dev/qa/server.test.mjs        exit 0 = all pass
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const PORT = Number(process.env.PORT) || 8801;
const WSURL = `ws://127.0.0.1:${PORT}/ws`;
const SERVER = fileURLToPath(new URL('../../server/server.js', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const look = { body: 0, paint: '#e8402a', helmet: '#f2f2f2', number: 7 };
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? 'PASS' : 'FAIL'} ${msg}`);
  if (!c) fails++;
};
let ipSeq = 1;
const nextIp = () => `10.0.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

const srv = spawn(process.execPath, [SERVER], {
  env: { ...process.env, PORT: String(PORT), QUIET: '1', SEAT_GRACE_MS: '800', RESULTS_SECONDS: '2', VS_MIN_SECONDS: '30' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvErr = '';
srv.stderr.on('data', (d) => (srvErr += d));
let exited = false;
srv.on('exit', () => (exited = true));
const rss = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${srv.pid}/status`, 'utf8'))?.[1] || 0) / 1024;

function get(path) {
  return new Promise((res) => {
    // raw socket so malformed paths reach the server untouched
    const s = net.connect(PORT, '127.0.0.1', () => s.write(`GET ${path} HTTP/1.0\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let d = '';
    s.on('data', (b) => (d += b));
    s.on('close', () => res({ status: Number(/^HTTP\/1\.[01] (\d+)/.exec(d)?.[1] || 0), body: d.split('\r\n\r\n')[1] || '' }));
    s.on('error', () => res({ status: 0, body: '' }));
  });
}
const health = async () => JSON.parse((await get('/health')).body || '{}');

class P {
  constructor(ip = nextIp()) {
    this.ip = ip;
    this.msgs = [];
    this.closed = null;
  }
  open() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(WSURL, { headers: { 'x-forwarded-for': this.ip } });
      this.ws.on('open', res);
      this.ws.on('error', rej);
      this.ws.on('message', (d) => {
        try {
          this.msgs.push(JSON.parse(d.toString()));
        } catch {}
      });
      this.ws.on('close', (code) => (this.closed = code));
    });
  }
  send(o) {
    if (this.ws.readyState === 1) this.ws.send(typeof o === 'string' || Buffer.isBuffer(o) ? o : JSON.stringify(o));
  }
  async hello(extra = {}, name = 'T') {
    await this.open();
    this.send({ t: 'hello', v: 1, name, look, ...extra });
    const w = await this.wait((m) => m.t === 'welcome' || m.t === 'error', 3000);
    if (w?.t === 'welcome') {
      this.id = w.id;
      this.code = w.room;
    }
    return w;
  }
  async wait(pred, ms = 3000) {
    const t0 = Date.now();
    for (;;) {
      const m = this.msgs.find(pred);
      if (m) return m;
      if (Date.now() - t0 > ms || this.closed !== null) return this.msgs.find(pred) ?? null;
      await sleep(20);
    }
  }
  last(pred) {
    for (let i = this.msgs.length - 1; i >= 0; i--) if (pred(this.msgs[i])) return this.msgs[i];
    return null;
  }
  async waitClose(ms = 3000) {
    const t0 = Date.now();
    while (this.closed === null && Date.now() - t0 < ms) await sleep(20);
    return this.closed;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

const hard = setTimeout(() => {
  console.log('HARD TIMEOUT');
  srv.kill();
  process.exit(3);
}, 120000);

try {
  for (let i = 0; i < 50 && !(await health()).ok; i++) await sleep(100);
  ok((await health()).ok === true, 'server up, /health ok');
  const rss0 = rss();

  // ---------- HTTP ----------
  ok((await get('/%E0%A4%A')).status === 400, 'malformed %-escape -> 400 (used to crash the process)');
  ok([403, 404].includes((await get('/../../../../etc/passwd')).status), 'path traversal refused');
  ok([403, 404].includes((await get('/%2e%2e/%2e%2e/etc/passwd')).status), 'encoded traversal refused');
  ok([400, 0].includes((await get('http://[')).status), 'unparsable request URL handled');
  ok((await health()).ok, 'server alive after HTTP fuzz');

  // ---------- pre-hello garbage ----------
  {
    const p = new P();
    await p.open();
    for (const g of ['{', 'null', '42', '"x"', '[]', '{"t":"state"}', '{"t":"ev","e":{"type":"kill"}}', '{"t":"lobby","a":"start"}', '{"__proto__":{"x":1}}', '[[[[[[[[[[[[[[[[[[[[[[[[[[[[]]]]]]]]]]]]]]]]]]]]]]]]]]]]'])
      p.send(g);
    p.send(Buffer.from([0, 1, 2, 3])); // binary frame
    p.ws.send(Buffer.from('binary'), { binary: true });
    p.send('x'.repeat(5000)); // over MAX_MSG_BYTES: ignored
    await sleep(200);
    ok(p.closed === null, 'garbage before hello ignored, socket kept');
    p.send({ t: 'hello', v: 999, name: 'x', look });
    ok((await p.waitClose()) === 4000, 'protocol mismatch -> close 4000');
  }
  {
    const p = new P();
    await p.open();
    p.send({ t: 'hello', v: 1, name: 'x', look: 'nope' });
    ok((await p.waitClose()) === 4001, 'bad look -> close 4001');
  }
  {
    const p = new P();
    await p.open();
    p.send('y'.repeat(20000)); // over ws maxPayload: the library closes 1009
    ok((await p.waitClose()) === 1009, 'oversized frame -> close 1009');
  }
  {
    const p = new P();
    await p.open();
    p.send({ t: 'hello', v: 1, name: 'x', look, room: 'ZZZZZ' });
    ok((await p.waitClose()) === 4004, 'unknown room code -> 4004');
  }

  // ---------- names ----------
  {
    const p = new P();
    const w = await p.hello({}, '<img src=x onerror=alert(1)>\u0000‮' + 'Ω😀'.repeat(20));
    const me = w.players.find((x) => x.id === w.id);
    ok(me && me.name.length <= 16 && !/[<>\u0000-\u001f]/.test(me.name), `name sanitized: ${JSON.stringify(me?.name)}`);
    const p2 = new P();
    const w2 = await p2.hello({}, '   ');
    ok(w2.players.find((x) => x.id === w2.id)?.name === 'Racer', 'blank name -> Racer');

    // post-hello fuzz on every message type
    const junk = [
      { t: 'state', s: { x: 'a' } },
      { t: 'state', s: { x: 1e308, y: -1e308, z: NaN, yaw: 1e306, vx: 1, vz: 1, hp: 1 } },
      { t: 'state', s: { x: 0, y: 0, z: 0, yaw: 1e306, vx: 1e306, vz: 0, hp: 1e9, f: 1e9, st: 1e9, item: '__proto__' }, b: 'x' },
      { t: 'state', b: Array.from({ length: 100 }, () => ({ id: 1 })) },
      { t: 'ev', e: null },
      { t: 'ev', e: { type: 'fire', weapon: 'rocket', origin: [1e306, 0, 0], dir: [1e306, 0, 0], targetId: 99 } },
      { t: 'ev', e: { type: 'fire', weapon: 'nuke', origin: [0, 0, 0], dir: [0, 0, 1] } },
      { t: 'ev', e: { type: 'hit', victimId: p2.id, dmg: 1e300 } },
      { t: 'ev', e: { type: 'hit', victimId: 'x', dmg: 'y' } },
      { t: 'ev', e: { type: 'kill', victimId: 9999, killerId: p.id } },
      { t: 'ev', e: { type: 'pickup', crateIndex: -1 } },
      { t: 'ev', e: { type: 'pickup', crateIndex: 1e9 } },
      { t: 'ev', e: { type: 'cap' } },
      { t: 'ev', e: { type: 'kill' }, as: 1 },
      { t: 'lobby', a: 'start' },
      { t: 'lobby', a: 'kick', id: p2.id },
      { t: 'ping', c: 'x' },
      { t: 'ping', c: 1 },
      { t: 'hello', v: 1, name: 'again', look },
      { t: 'constructor' },
      { t: '__proto__' },
    ];
    for (const j of junk) p.send(j);
    await sleep(300);
    ok(p.closed === null && p2.closed === null, 'post-hello fuzz: nobody dropped');
    ok(!!p.last((m) => m.t === 'pong'), 'ping still answered');
    const fire = p2.last((m) => m.t === 'ev' && m.e.type === 'fire');
    ok(fire && fire.e.origin.every(Number.isFinite) && fire.e.dir.every(Number.isFinite), 'relayed fire vectors stay finite (no null from overflow)');
    const hit = p2.last((m) => m.t === 'ev' && m.e.type === 'hit');
    ok(!hit || hit.e.dmg <= 100, 'hit damage clamped');
    p.send({ t: 'state', s: { x: 0, y: 0, z: 0, yaw: 1e306, vx: 0, vz: 0, hp: 100, alive: true } });
    await sleep(150);
    const snap = p2.last((m) => m.t === 'snap' && m.k.some((k) => k.id === p.id));
    const ks = snap?.k.find((k) => k.id === p.id)?.s;
    ok(ks && ["x", "y", "z", "yaw", "vx", "vz", "hp"].every((k) => Number.isFinite(ks[k])) , `snapshot state finite (yaw ${ks?.yaw})`);
    ok(p2.msgs.every((m) => m.t !== 'leave' || m.id !== p.id), 'second hello ignored (no re-join)');
    p.close();
    p2.close();
  }

  // ---------- rate limit ----------
  {
    const p = new P();
    await p.hello();
    const flood = setInterval(() => {
      for (let i = 0; i < 60; i++) p.send({ t: 'ping', c: 1 });
    }, 20);
    const code = await p.waitClose(9000);
    clearInterval(flood);
    ok(code === 4008, `sustained flood -> kicked 4008 (got ${code})`);
  }

  // ---------- per-IP socket cap ----------
  {
    const ps = Array.from({ length: 40 }, () => new P('10.9.9.9'));
    await Promise.all(ps.map((p) => p.open().catch(() => {})));
    await sleep(300);
    const refused = ps.filter((p) => p.closed === 4006).length;
    ok(refused >= 8, `per-IP cap: ${refused}/40 sockets refused from one address`);
    ps.forEach((p) => p.close());
  }

  // ---------- private FFA code room keeps the host's arena + length ----------
  {
    const h = new P();
    const w = await h.hello({ create: { mode: 'ffa', map: 'harbor', duration: 45 } }, 'FfaHost');
    ok(w?.t === 'welcome' && w.match?.map === 'harbor', `ffa room: welcome carries the chosen map (${JSON.stringify(w?.match)})`);
    ok(w?.match?.duration === 45 && w.match.timeLeft > 40 && w.match.timeLeft <= 45, 'ffa room: round length = chosen duration (clamped to VS_MIN 30..)');
    const g = new P();
    const wg = await g.hello({ room: h.code }, 'FfaGuest');
    ok(wg?.match?.map === 'harbor', 'ffa room: a guest joining by code gets the same map');
    const h2 = new P();
    const w2 = await h2.hello({ create: { mode: 'ffa', map: 'harbor' }, room: h.code }, 'FfaHost');
    ok(w2?.room === h.code, 'ffa room: rematch (create + code) rejoins the same room');
    const r = new P();
    const wr = await r.hello({ create: { mode: 'ffa', map: 'random', duration: 5 } }, 'RndHost');
    ok(typeof wr?.match?.map === 'string' && wr.match.map !== 'random' && wr.match.duration === 30, `ffa room: 'random' resolved server-side, duration clamped (${JSON.stringify(wr?.match)})`);
    const q = new P();
    const wq = await q.hello({}, 'Quick');
    ok(wq?.t === 'welcome' && wq.match.map === undefined, 'quick play: no map/duration fields (unchanged)');
    [h, g, h2, r, q].forEach((p) => p.close());
    await sleep(300);
  }

  // ---------- host leaves mid-countdown ----------
  {
    const h = new P();
    await h.hello({ create: { mode: 'team', map: 'stadium' } }, 'Host');
    const g = new P();
    await g.hello({ room: h.code }, 'Guest');
    await sleep(100);
    h.send({ t: 'lobby', a: 'start' });
    ok(!!(await g.wait((m) => m.t === 'room' && m.room.phase === 'countdown')), 'countdown started');
    h.close();
    const r = await g.wait((m) => m.t === 'room' && m.room.hostId === g.id && m.room.phase === 'lobby', 2000);
    ok(!!r, 'host left mid-countdown: guest is host, back to lobby');
    // host comes back with its token inside the grace window
    g.close();
    await sleep(1200);
    ok((await health()).rooms === 0, 'room cleaned up after everyone left (seat grace expired)');
  }

  // ---------- bots + host migration mid-match ----------
  {
    const h = new P();
    await h.hello({ create: { mode: 'team', map: 'stadium', size: 4 } }, 'Host');
    h.send({ t: 'lobby', a: 'fillBots' });
    const r1 = await h.wait((m) => m.t === 'room' && m.room.players.filter((p) => p.bot).length >= 7);
    ok(!!r1, `fillBots: ${r1?.room.players.filter((p) => p.bot).length} bots`);
    const g = new P();
    await g.hello({ room: h.code }, 'Guest');
    const r2 = await g.wait((m) => m.t === 'room' && m.room.players.length === 8);
    ok(!!r2, 'guest took a bot seat (room stays at 8)');
    // non-host cannot drive bots or kick
    const botId = r2.room.players.find((p) => p.bot).id;
    g.send({ t: 'lobby', a: 'removeBot', id: botId });
    g.send({ t: 'lobby', a: 'kick', id: h.id });
    await sleep(200);
    ok(h.closed === null && g.last((m) => m.t === 'room').room.players.some((p) => p.id === botId), 'non-host removeBot/kick ignored');
    h.send({ t: 'lobby', a: 'start' });
    ok(!!(await g.wait((m) => m.t === 'match' && m.match.phase === 'playing', 5000)), 'match playing');
    const st = { x: 1, y: 0, z: 1, yaw: 0, vx: 0, vz: 0, hp: 100, alive: true };
    h.send({ t: 'state', s: st, b: [{ id: botId, s: st }] });
    h.close();
    const r3 = await g.wait((m) => m.t === 'room' && m.room.hostId === g.id, 2000);
    ok(!!r3 && r3.room.phase === 'playing', `host left mid-match: guest is host, phase ${r3?.room.phase}`);
    g.msgs.length = 0;
    g.send({ t: 'state', s: st, b: [{ id: botId, s: { ...st, x: 42 } }] });
    const sn = await g.wait((m) => m.t === 'snap' && m.k.some((k) => k.id === botId && k.s.x === 42));
    ok(!!sn, 'new host relays bot state');
    g.send({ t: 'ev', as: botId, e: { type: 'fire', weapon: 'rocket', origin: [0, 0, 0], dir: [0, 0, 1] } });
    await sleep(100);
    ok(g.closed === null, 'new host bot events accepted');
    g.close();
  }

  // ---------- 50 clients / 10 rooms ----------
  {
    const all = [];
    const hosts = [];
    for (let r = 0; r < 10; r++) {
      const h = new P();
      await h.hello({ create: { mode: r % 2 ? 'flag' : 'team', map: 'random' } }, `H${r}`);
      hosts.push(h);
      all.push(h);
    }
    await Promise.all(
      hosts.flatMap((h, r) =>
        Array.from({ length: 4 }, async (_, i) => {
          const p = new P();
          all.push(p);
          await p.hello({ room: h.code }, `P${r}-${i}`);
        }),
      ),
    );
    const hh = await health();
    ok(hh.players === 50 && hh.rooms === 10, `50 clients in 10 rooms (health: ${JSON.stringify(hh)})`);
    for (const h of hosts) h.send({ t: 'lobby', a: 'start' });
    const t0 = Date.now();
    while (Date.now() - t0 < 2000) {
      for (const p of all) p.send({ t: 'state', s: { x: Math.random() * 50, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, hp: 100, alive: true } });
      await sleep(50);
    }
    // host leaves mid-countdown/match in half the rooms
    for (const h of hosts.slice(0, 5)) h.close();
    await sleep(400);
    ok(all.filter((p) => p.closed !== null && !hosts.slice(0, 5).includes(p)).length === 0, 'no unexpected drops under load');
    all.forEach((p) => p.close());
    await sleep(1500);
    const h2 = await health();
    ok(h2.rooms === 0 && h2.held === 0 && h2.players === 0, `all rooms cleaned up (${JSON.stringify(h2)})`);
  }

  // ---------- rapid connect / disconnect churn ----------
  {
    for (let round = 0; round < 6; round++) {
      await Promise.all(
        Array.from({ length: 50 }, async (_, i) => {
          const p = new P();
          try {
            if (i % 3 === 0) {
              await p.open();
              p.ws.terminate(); // drop before hello
            } else if (i % 3 === 1) {
              await p.hello({ create: { mode: 'team' } });
              p.send({ t: 'lobby', a: 'fillBots' });
              p.ws.terminate();
            } else {
              await p.hello();
              p.close();
            }
          } catch {}
        }),
      );
    }
    await sleep(1500);
    const h3 = await health();
    ok(h3.rooms === 0 && h3.held === 0 && h3.players === 0 && h3.bots === 0, `churn: nothing leaked (${JSON.stringify(h3)})`);
    if (global.gc) global.gc();
    const grow = rss() - rss0;
    ok(grow < 60, `server RSS growth ${grow.toFixed(1)} MB (< 60 MB)`);
  }

  ok(!exited, 'server process never exited');
  ok(!/uncaughtException|unhandledRejection|handler error/.test(srvErr), 'no server-side handler errors logged');
  if (srvErr) console.log('server stderr:', srvErr.slice(0, 2000));
} catch (e) {
  console.log('ERR', e);
  fails++;
} finally {
  clearTimeout(hard);
  srv.kill();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
}
