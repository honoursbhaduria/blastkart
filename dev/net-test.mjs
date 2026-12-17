// Integration test for server/server.js.
// Usage: PORT=8788 MATCH_SECONDS=3 RESULTS_SECONDS=2 CRATE_RESPAWN_SECONDS=1 node server/server.js &
//        node dev/net-test.mjs [ws://localhost:8788/ws]
import WebSocket from 'ws';

const URL = process.argv[2] || 'ws://localhost:8788/ws';
const ROOM = 'T' + Math.floor(Math.random() * 1e6);
const look = { body: 1, paint: '#ff0000', helmet: '#ffffff', number: 9 };
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Fake {
  constructor(name) {
    this.name = name;
    this.msgs = [];
    this.waiters = [];
  }
  open(room = ROOM, extra = {}) {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(URL);
      this.ws.on('open', () => this.send({ t: 'hello', v: 1, name: this.name, look, room, ...extra }));
      this.ws.on('error', rej);
      this.ws.on('close', (code) => (this.closed = code));
      this.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        this.msgs.push(m);
        if (m.t === 'welcome') {
          this.id = m.id;
          this.welcome = m;
          res(m);
        }
        if (m.t === 'error') rej(new Error(m.msg));
        this.waiters = this.waiters.filter((w) => !(w.pred(m) && (w.res(m), true)));
      });
    });
  }
  send(m) {
    this.ws.send(JSON.stringify(m));
  }
  wait(pred, ms = 3000, label = 'msg') {
    const found = this.msgs.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((res, rej) => {
      const w = { pred, res };
      this.waiters.push(w);
      setTimeout(() => rej(new Error(`${this.name}: timeout waiting for ${label}`)), ms);
    });
  }
  clear() {
    this.msgs = [];
  }
  state(x, z, extra = {}) {
    this.send({ t: 'state', s: { x, y: 0, z, yaw: 0.5, vx: 1, vz: 2, hp: 100, alive: true, st: 0, f: 0, item: null, ...extra } });
  }
}

async function main() {
  const a = new Fake('Alice'), b = new Fake('Bob'), c = new Fake('Cara');
  await a.open();
  await b.open();
  await c.open();
  ok(a.welcome.room === ROOM && c.welcome.room === ROOM, `all joined room ${ROOM}`);
  ok(new Set([a.id, b.id, c.id]).size === 3, `unique ids ${a.id},${b.id},${c.id}`);
  ok(c.welcome.players.length === 3, 'welcome lists 3 players');
  await a.wait((m) => m.t === 'join' && m.p.id === c.id, 2000, 'join');
  ok(true, 'join broadcast received');

  // ---- states -> snapshots
  for (let i = 0; i < 5; i++) {
    a.state(1 + i, 2);
    b.state(10, 20 + i);
    c.state(-5, -5);
    await sleep(50);
  }
  const snap = await c.wait((m) => m.t === 'snap' && m.k.length === 3 && m.k.some((k) => k.id === b.id && k.s.z === 24), 2000, 'snap');
  const sa = snap.k.find((k) => k.id === a.id);
  ok(sa && sa.s.x === 5 && sa.s.z === 2 && sa.s.vx === 1 && typeof sa.t === 'number', 'snapshot contains latest states of all 3 karts');
  // sanitization
  a.state(1e9, NaN);
  a.send({ t: 'state', s: { x: 'bad' } });
  await sleep(120);
  const last = [...c.msgs].reverse().find((m) => m.t === 'snap');
  ok(last.k.find((k) => k.id === a.id).s.x === 5, 'invalid state rejected');

  // ---- event relay
  b.clear();
  c.clear();
  a.send({ t: 'ev', e: { type: 'fire', weapon: 'rocket', origin: [1, 0.5, 2], dir: [0, 0, 1], targetId: b.id } });
  const fe = await b.wait((m) => m.t === 'ev' && m.e.type === 'fire', 2000, 'fire');
  ok(fe.from === a.id && fe.e.targetId === b.id, 'fire event relayed to others');
  ok(!a.msgs.some((m) => m.t === 'ev' && m.e.type === 'fire'), 'fire not echoed to sender');
  // hits: the victim reports damage taken; the server tallies it on the attacker (score rows `dmg`), no relay
  b.send({ t: 'ev', e: { type: 'hit', attackerId: a.id, victimId: b.id, dmg: 35, weapon: 'rocket' } });
  a.send({ t: 'ev', e: { type: 'hit', attackerId: a.id, victimId: b.id, dmg: 500 } }); // spoof (not the victim): ignored
  await sleep(200);
  ok(!c.msgs.some((m) => m.t === 'ev' && m.e.type === 'hit'), 'hit reports are not relayed');

  // ---- crate claim exclusivity
  for (const f of [a, b, c]) f.clear();
  a.send({ t: 'ev', e: { type: 'pickup', crateIndex: 3 } });
  b.send({ t: 'ev', e: { type: 'pickup', crateIndex: 3 } });
  c.send({ t: 'ev', e: { type: 'pickup', crateIndex: 3 } });
  await sleep(200);
  const grants = c.msgs.filter((m) => m.t === 'crate' && m.index === 3 && m.taken && !m.denied);
  const denies = [a, b, c].flatMap((f) => f.msgs.filter((m) => m.t === 'crate' && m.denied));
  ok(grants.length === 1, `exactly one grant broadcast (winner #${grants[0]?.by})`);
  ok(denies.length === 2, 'other two claimants denied');
  const resp = await a.wait((m) => m.t === 'crate' && m.index === 3 && m.taken === false, 3000, 'crate respawn');
  ok(!!resp, 'crate respawned after timer');
  b.send({ t: 'ev', e: { type: 'pickup', crateIndex: 3 } });
  const g2 = await a.wait((m) => m.t === 'crate' && m.index === 3 && m.taken && m.by === b.id, 2000, 'regrab');
  ok(!!g2, 'respawned crate claimable again');

  // ---- kill scoring
  for (const f of [a, b, c]) f.clear();
  a.send({ t: 'ev', e: { type: 'kill', killerId: a.id, victimId: b.id, weapon: 'rocket' } }); // spoof: ignored
  b.send({ t: 'ev', e: { type: 'kill', killerId: a.id, victimId: b.id, weapon: 'rocket' } });
  b.send({ t: 'ev', e: { type: 'kill', killerId: a.id, victimId: b.id, weapon: 'rocket' } }); // dup within 1s: ignored
  const ke = await c.wait((m) => m.t === 'ev' && m.e.type === 'kill', 2000, 'kill');
  ok(ke.e.killerId === a.id && ke.e.victimId === b.id, 'kill relayed');
  await sleep(200);
  const sc = [...c.msgs].reverse().find((m) => m.t === 'score').scores;
  ok(sc.find((r) => r.id === a.id)?.dmg === 35, 'victim-reported damage credited to the attacker in score rows');
  const ra = sc.find((r) => r.id === a.id), rb = sc.find((r) => r.id === b.id);
  ok(ra.kills === 1 && ra.score === 100 && rb.deaths === 1 && sc[0].id === a.id, `scoreboard: A kills=${ra.kills} score=${ra.score}, B deaths=${rb.deaths}`);
  ok(c.msgs.filter((m) => m.t === 'ev' && m.e.type === 'kill').length === 1, 'spoofed + duplicate kills ignored');

  // ---- ping
  a.send({ t: 'ping', c: 123 });
  const pong = await a.wait((m) => m.t === 'pong', 1000, 'pong');
  ok(pong.c === 123 && typeof pong.st === 'number', 'ping/pong');

  // ---- timer end / results / restart (server started with MATCH_SECONDS small)
  const res = await a.wait((m) => m.t === 'match' && m.match.phase === 'results', 10000, 'results');
  ok(Array.isArray(res.results) && res.results[0].id === a.id && res.results[0].kills === 1, 'results broadcast with final table');
  const rs = await a.wait((m) => m.t === 'match' && m.match.phase === 'playing' && m.match.round === res.match.round + 1, 10000, 'restart');
  ok(!!rs, `match restarted (round ${rs.match.round})`);
  const sc2 = await a.wait((m) => m.t === 'score' && m.scores.every((r) => r.kills === 0 && r.deaths === 0), 2000, 'reset scores');
  ok(!!sc2, 'scores reset on restart');

  // ---- leave + cleanup
  c.ws.close();
  const lv = await a.wait((m) => m.t === 'leave' && m.id === c.id, 2000, 'leave');
  ok(!!lv, 'leave broadcast');

  // ---- room capacity (12) and auto-matchmaking
  const extra = [];
  for (let i = 0; i < 10; i++) {
    const f = new Fake('P' + i);
    await f.open();
    extra.push(f);
  }
  const over = new Fake('Overflow');
  let rejected = false;
  try {
    await over.open();
  } catch (e) {
    rejected = /full/.test(e.message);
  }
  ok(rejected, 'room capped at 12 players');
  const m1 = new Fake('M1'), m2 = new Fake('M2');
  await m1.open('');
  await m2.open('');
  ok(m1.welcome.room === m2.welcome.room && m1.welcome.room !== ROOM, `auto-matchmaking groups players (${m1.welcome.room}), code rooms excluded`);

  // ---- oversize message ignored, socket stays up
  a.send({ t: 'ping', c: 1, pad: 'x'.repeat(5000) });
  a.send({ t: 'ping', c: 2 });
  const p2 = await a.wait((m) => m.t === 'pong' && m.c === 2, 1000, 'pong2');
  ok(p2 && !a.msgs.some((m) => m.t === 'pong' && m.c === 1), 'oversize message dropped');

  for (const f of [a, b, ...extra, m1, m2, over]) f.ws?.close();
  await sleep(200);
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error('ERROR', e.message);
  process.exit(1);
});
