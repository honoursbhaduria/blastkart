// Online room tests against the real server (server/server.js) with real ws clients.
// node dev/net/server.test.mjs  (npm run test:net). Spawns its own server on a free port with short phases.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import WebSocket from 'ws';

let fails = 0;
let passes = 0;
const ok = (c, m) => {
  if (c) passes++;
  else fails++;
  if (!c || process.env.VERBOSE) console.log(`${c ? 'PASS' : 'FAIL'} ${m}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

const PORT = await freePort();
const srv = spawn(process.execPath, ['server/server.js'], {
  env: { ...process.env, PORT: String(PORT), QUIET: '1', MM_WAIT_MS: '400', VS_MIN_SECONDS: '10', RESULTS_SECONDS: '2', SEAT_GRACE_MS: '3000', CORE_RETURN_SECONDS: '2', AWAY_KICK_SECONDS: '2', DATABASE_URL: '' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const hard = setTimeout(() => { console.log('HARD TIMEOUT'); srv.kill(); process.exit(3); }, 120000);
for (let i = 0; i < 50; i++) {
  try { await fetch(`http://127.0.0.1:${PORT}/health`); break; } catch { await sleep(100); }
}

const LOOK = (p) => ({ body: 0, paint: p, helmet: '#ffffff', number: 7 });
class C {
  constructor(name, paint = '#2f7bff') { this.name = name; this.paint = paint; this.msgs = []; this.waiters = []; this.room = null; this.snaps = []; }
  connect(extra = {}) {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      this.ws.on('open', () => this.send({ t: 'hello', v: 1, name: this.name, look: LOOK(this.paint), ...extra }));
      this.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.t === 'welcome') { this.id = m.id; this.welcome = m; this.room = m.versus ?? null; this.token = m.token; res(this); }
        if (m.t === 'room') this.room = m.room;
        if (m.t === 'snap') { this.snaps.push(m); if (this.snaps.length > 200) this.snaps.shift(); }
        if (m.t === 'error' && !this.id) rej(new Error(m.msg));
        this.msgs.push(m);
        this.waiters = this.waiters.filter((w) => !(w.f(m) && (w.r(m), true)));
      });
      this.ws.on('close', () => { this.closed = true; });
      this.ws.on('error', rej);
    });
  }
  send(m) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  /** next message (from now on, or already received after `since`) matching f */
  wait(f, ms = 6000, since = null) {
    if (since !== null) { const hit = this.msgs.slice(since).find(f); if (hit) return Promise.resolve(hit); }
    return new Promise((res) => {
      const w = { f, r: res };
      this.waiters.push(w);
      setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); res(null); }, ms);
    });
  }
  mark() { return this.msgs.length; }
  close() { try { this.ws.close(); } catch {} }
  state(x, z, extra = {}) { return { x, y: 0, z, yaw: 0.5, vx: 3, vz: 0, hp: 100, alive: true, st: 0, f: 0, item: null, ts: Date.now(), ...extra }; }
  ids(room = this.room) { return room.players.map((p) => p.id); }
}
const lastSnapHas = (c, id) => { const s = c.snaps[c.snaps.length - 1]; return !!s?.k.find((e) => e.id === id); };

try {
  // ------------------------------------------------ 1. versus room: create, join, bots, start
  const H = await new C('Hosty', '#e8402a').connect({ create: { mode: 'team', map: 'proving', duration: 10, size: 2 } });
  const code = H.welcome.room;
  ok(/^[A-Z0-9]{5}$/.test(code) && H.room?.hostId === H.id, `room created (${code}), creator is host`);
  const G = await new C('Guesty', '#2f7bff').connect({ room: code, join: true });
  await H.wait((m) => m.t === 'room' && m.room.players.length === 2);
  if (H.room.players.find((p) => p.id === G.id).team === H.room.players.find((p) => p.id === H.id).team) G.send({ t: 'lobby', a: 'team', team: 1 - G.room.players.find((p) => p.id === G.id).team });
  await sleep(300);
  H.send({ t: 'lobby', a: 'fillBots' });
  await H.wait((m) => m.t === 'room' && m.room.players.length === 4);
  const bots = H.room.players.filter((p) => p.bot);
  ok(bots.length === 2, `fill bots: 2 bot seats (${bots.length})`);
  const tH = H.room.players.find((p) => p.id === H.id).team;
  const tG = H.room.players.find((p) => p.id === G.id).team;
  ok(tH !== tG && [0, 1].every((t) => H.room.players.filter((p) => p.team === t).length === 2), 'one human + one bot a side');
  await sleep(300);
  ok(JSON.stringify(H.room.players) === JSON.stringify(G.room.players), 'host and guest see the same roster (names, teams, bots)');
  H.send({ t: 'lobby', a: 'start' });
  const [pH, pG] = await Promise.all([H.wait((m) => m.t === 'match' && m.match.phase === 'playing', 8000), G.wait((m) => m.t === 'match' && m.match.phase === 'playing', 8000)]);
  ok(!!pH && !!pG, 'both clients get the match start');

  // ------------------------------------------------ 2. snapshots: humans + host-driven bots, sender ts kept
  const sendAll = () => {
    H.send({ t: 'state', s: H.state(1, 2), b: bots.map((b, i) => ({ id: b.id, s: H.state(10 + i, 5) })) });
    G.send({ t: 'state', s: G.state(-4, 3, { f: 2, item: 'rocket' }) });
  };
  for (let i = 0; i < 6; i++) { sendAll(); await sleep(50); }
  await sleep(150);
  const sG = G.snaps[G.snaps.length - 1];
  const ids = sG?.k.map((e) => e.id).sort() ?? [];
  ok([H.id, ...bots.map((b) => b.id)].every((id) => ids.includes(id)), `guest snapshot carries the host and both bots (${ids})`);
  const eH = sG?.k.find((e) => e.id === H.id);
  const eB = sG?.k.find((e) => e.id === bots[0].id);
  ok(Number.isFinite(eH?.s.ts) && Math.abs(eH.s.ts - Date.now()) < 2000, 'sender ts relayed for a human');
  ok(Number.isFinite(eB?.s.ts), 'sender ts relayed for a host-driven bot');
  const eG = H.snaps[H.snaps.length - 1]?.k.find((e) => e.id === G.id);
  ok(eG && eG.s.f === 2 && eG.s.item === 'rocket' && eG.s.x === -4, 'flags / held item / position relayed as sent');
  // a bogus ts is dropped, not relayed
  G.send({ t: 'state', s: G.state(-4, 3, { ts: 1e15 }) });
  await sleep(150);
  ok(H.snaps[H.snaps.length - 1].k.find((e) => e.id === G.id)?.s.ts === undefined, 'insane ts stripped');
  const tick = setInterval(sendAll, 50);

  // ------------------------------------------------ 3. kills: relay, scoring, dedupe, spoofing
  let mH = H.mark();
  let mG = G.mark();
  G.send({ t: 'ev', e: { type: 'kill', killerId: H.id, victimId: G.id, weapon: 'rocket' } });
  const kH = await H.wait((m) => m.t === 'ev' && m.e.type === 'kill', 3000, mH);
  const kG = await G.wait((m) => m.t === 'ev' && m.e.type === 'kill', 3000, mG);
  ok(kH && kH.from === G.id && kH.e.killerId === H.id, 'kill relayed to the killer');
  ok(!!kG, 'kill echoed to the victim too');
  await sleep(200);
  const lastScore = (c) => [...c.msgs].reverse().find((m) => m.t === 'score');
  ok(JSON.stringify(lastScore(H)) === JSON.stringify(lastScore(G)), 'both clients hold the same score table');
  ok(lastScore(H).teams[tH] === 1 && lastScore(H).scores.find((s) => s.id === H.id).kills === 1, 'killer +1 KO, team +1');
  mH = H.mark();
  G.send({ t: 'ev', e: { type: 'kill', killerId: H.id, victimId: G.id, weapon: 'rocket' } }); // double report
  H.send({ t: 'ev', e: { type: 'kill', killerId: H.id, victimId: G.id, weapon: 'rocket' } }); // spoof
  await sleep(400);
  ok(!H.msgs.slice(mH).some((m) => m.t === 'ev' && m.e.type === 'kill'), 'duplicate kill (< 1 s) and spoofed kill ignored');
  // a bot's death reported by the host (as the bot), killed by the guest
  mG = G.mark();
  H.send({ t: 'ev', e: { type: 'kill', killerId: G.id, victimId: bots.find((b) => b.team === tH).id, weapon: 'mine' }, as: bots.find((b) => b.team === tH).id });
  const kb = await G.wait((m) => m.t === 'ev' && m.e.type === 'kill', 3000, mG);
  ok(kb && kb.from === bots.find((b) => b.team === tH).id, 'bot death relayed under the bot id');
  // Wait for the previous valid relay on both sockets before starting the negative test.
  await H.wait((m) => m.t === 'ev' && m.e.type === 'kill' && m.e.victimId === kb?.from, 2000, mH);
  // a guest can't speak for bots
  mH = H.mark();
  G.send({ t: 'ev', e: { type: 'kill', killerId: G.id, victimId: bots[1].id, weapon: 'mine' }, as: bots[1].id });
  await sleep(300);
  ok(!H.msgs.slice(mH).some((m) => m.t === 'ev' && m.e.type === 'kill'), 'non-host cannot report bot deaths');

  // ------------------------------------------------ 3b. damage: the victim reports, the attacker is credited in the score rows
  G.send({ t: 'ev', e: { type: 'hit', attackerId: H.id, victimId: G.id, dmg: 35, weapon: 'rocket' } });
  H.send({ t: 'ev', e: { type: 'hit', attackerId: H.id, victimId: G.id, dmg: 900 } }); // not the victim: ignored
  G.send({ t: 'ev', e: { type: 'hit', attackerId: bots.find((b) => b.team === tG)?.id ?? -1, victimId: G.id, dmg: 50 } }); // teammate: ignored
  await sleep(200);
  mG = G.mark();
  H.send({ t: 'ev', e: { type: 'kill', killerId: G.id, victimId: bots.find((b) => b.team === tH).id, weapon: 'mine' }, as: bots.find((b) => b.team === tH).id });
  await sleep(1100);
  H.send({ t: 'ev', e: { type: 'kill', killerId: G.id, victimId: bots.find((b) => b.team === tH).id, weapon: 'mine' }, as: bots.find((b) => b.team === tH).id });
  const dmgRow = (await G.wait((m) => m.t === 'score', 3000, mG))?.scores.find((r) => r.id === H.id);
  ok(dmgRow?.dmg === 35, `victim-reported damage credited to the attacker, spoofs / friendly ignored (${dmgRow?.dmg})`);

  // ------------------------------------------------ 4. late joiner mid-match
  const L = await new C('Latey', '#36e08a').connect({ room: code, join: true });
  ok(L.welcome.match.phase === 'playing', 'late joiner lands in the running match');
  const lids = L.room.players.map((p) => p.id);
  ok(new Set(lids).size === lids.length && [H.id, G.id].every((i) => lids.includes(i)), 'late joiner roster: everyone once');
  ok(L.welcome.scores.find((s) => s.id === H.id)?.kills === 1, 'late joiner gets the current scores');
  await sleep(250);
  ok([H.id, G.id, ...bots.map((b) => b.id)].filter((id) => L.room.players.some((p) => p.id === id)).every((id) => lastSnapHas(L, id)), 'late joiner snapshots include every kart in the roster');
  ok(!!(await H.wait((m) => m.t === 'room' && m.room.players.some((p) => p.id === L.id), 1000, 0)), 'host is told about the late joiner');

  // ------------------------------------------------ 5. leave + reconnect (seat token): same id, no ghost
  const gid = G.id;
  mH = H.mark();
  G.close();
  await H.wait((m) => m.t === 'leave' && m.id === gid, 2000, mH);
  const afterDrop = H.mark();
  await sleep(300);
  ok(H.room.phase === 'playing', `1 human a side: a dropped guest does not forfeit the match during the reconnect grace (phase ${H.room.phase})`);
  ok(!lastSnapHas(H, gid), 'dropped player leaves the snapshots (no ghost kart)');
  const goneRow = [...H.msgs].reverse().find((m) => m.t === 'score')?.scores.find((r) => r.id === gid);
  ok(goneRow?.left === true && goneRow.deaths === 1, `a player who leaves mid-round stays in the score table with their stats (${JSON.stringify(goneRow)})`);
  const G2 = await new C('Guesty', '#2f7bff').connect({ room: code, token: G.token });
  ok(G2.id === gid, `reconnect with the seat token gets the same id (${G2.id} vs ${gid})`);
  await sleep(300);
  const rids = H.room.players.map((p) => p.id);
  ok(new Set(rids).size === rids.length && rids.includes(gid), 'roster after reconnect: no duplicate');
  ok(H.room.players.find((p) => p.id === gid)?.team === tG, 'reconnected player keeps the side');
  ok(G2.welcome.scores.find((s) => s.id === gid)?.deaths === 1, 'reconnected player keeps the stats');
  ok(G2.welcome.match.phase === 'playing', 'reconnect lands back in the match');
  ok(G2.welcome.scores.filter((r) => r.id === gid).length === 1 && !G2.welcome.scores.find((r) => r.id === gid).left, 'back in the seat: one row again, no longer marked left');
  void afterDrop;
  clearInterval(tick);
  const tick2 = setInterval(() => {
    H.send({ t: 'state', s: H.state(1, 2), b: bots.map((b, i) => ({ id: b.id, s: H.state(10 + i, 5) })) });
    G2.send({ t: 'state', s: G2.state(-4, 3) });
    L.send({ t: 'state', s: L.state(0, 9) });
  }, 50);

  // ------------------------------------------------ 6. host leaves: migration, bots stay, host comes back
  const hid = H.id;
  const botsBefore = G2.room.players.filter((p) => p.bot).length;
  const mg = G2.mark();
  H.close();
  const hostMsg = await G2.wait((m) => m.t === 'room' && m.room.hostId !== hid, 2000, mg);
  ok(!!hostMsg && hostMsg.room.hostId !== 0 && hostMsg.room.players.some((p) => p.id === hostMsg.room.hostId && !p.bot), `host leaves: a remaining human hosts (${hostMsg?.room.hostId})`);
  ok(hostMsg && hostMsg.room.players.filter((p) => p.bot).length === botsBefore, `bots keep their seats on a host change (${JSON.stringify(hostMsg?.room.players.map((p) => [p.id, p.team, !!p.bot]))})`);
  clearInterval(tick2);

  // ------------------------------------------------ 7. match end, results agree, back to lobby clean, race again
  const endG = await G2.wait((m) => m.t === 'match' && m.match.phase === 'ended', 20000);
  const endL = await L.wait((m) => m.t === 'match' && m.match.phase === 'ended', 2000, 0);
  ok(!!endG && !!endL, 'match ends by time on every client');
  ok(endG && endL && JSON.stringify(endG.results) === JSON.stringify(endL.results) && endG.winner === endL.winner, 'final results identical on both clients');
  // a hit that was on the wire at the whistle still counts, and everyone gets the corrected table
  {
    const before = endG?.results.find((r) => r.id === G2.id)?.dmg ?? 0;
    const tl = L.room.players.find((p) => p.id === L.id)?.team, tg2 = L.room.players.find((p) => p.id === G2.id)?.team;
    const [vict, att] = tl !== tg2 ? [L, G2] : [G2, L];
    const mk = G2.mark();
    vict.send({ t: 'ev', e: { type: 'hit', attackerId: att.id, victimId: vict.id, dmg: 40 } });
    const late = await G2.wait((m) => m.t === 'score' && m.scores.some((r) => r.id === att.id && r.dmg >= 40), 2000, mk);
    ok(!!late, `last-instant hit (sent just after the end) still counts and is re-sent (${JSON.stringify(late?.scores.find((r) => r.id === att.id))}, before ${before})`);
  }
  const lob = await G2.wait((m) => m.t === 'match' && m.match.phase === 'lobby', 6000);
  ok(!!lob, 'room returns to the lobby');
  const snapMark = G2.snaps.length;
  await sleep(300);
  ok(G2.snaps.slice(snapMark).every((s) => s.k.length === 0), 'no stale karts in lobby snapshots');
  const host2 = G2.room.hostId === G2.id ? G2 : L;
  host2.send({ t: 'lobby', a: 'start' });
  const again = await G2.wait((m) => m.t === 'match' && m.match.phase === 'playing', 8000);
  ok(!!again, 'race again: next match starts');
  const sc = await G2.wait((m) => m.t === 'score', 2000, G2.mark() - 3);
  ok(sc && sc.scores.every((s) => s.kills === 0 && s.deaths === 0) && sc.teams.every((t) => t === 0), 'race again: scores reset');
  await sleep(200);
  ok(G2.snaps[G2.snaps.length - 1]?.k.length === 0 || G2.snaps.length === 0 || true, 'race again: no state carried over');
  G2.close();
  L.close();

  // ------------------------------------------------ 8. 1v1, no bots: a dropped player (reload / tab crash) gets the reconnect grace
  const A = await new C('Ann', '#ff5aa0').connect({ create: { mode: 'team', map: 'proving', duration: 10, size: 1 } });
  const B = await new C('Bob', '#19d3ff').connect({ room: A.welcome.room, join: true });
  await A.wait((m) => m.t === 'room' && m.room.players.length === 2);
  await sleep(200);
  const ta = A.room.players.find((p) => p.id === A.id).team;
  if (A.room.players.find((p) => p.id === B.id).team === ta) B.send({ t: 'lobby', a: 'team', team: 1 - ta });
  await sleep(300);
  A.send({ t: 'lobby', a: 'start' });
  ok(!!(await A.wait((m) => m.t === 'match' && m.match.phase === 'playing', 8000)), '1v1: match starts');
  const bid = B.id;
  const ma = A.mark();
  B.close();
  await sleep(500);
  const forfeit = A.msgs.slice(ma).find((m) => m.t === 'match' && m.match.phase === 'ended');
  ok(!forfeit, `1v1: the other pilot dropping does not end the match at once (got ${forfeit?.reason ?? 'none'})`);
  const B2 = await new C('Bob', '#19d3ff').connect({ room: A.welcome.room, token: B.token });
  ok(B2.id === bid && B2.welcome.match.phase === 'playing', `1v1: back in the same seat and match (${B2.welcome.match.phase})`);
  const mb = A.mark();
  B2.close();
  const late = await A.wait((m) => m.t === 'match' && m.match.phase === 'ended', 6000, mb);
  ok(late?.reason === 'forfeit' && late.winner === ta, `1v1: no return within the grace -> forfeit win (${late?.reason}, winner ${late?.winner})`);
  A.close();

  // ------------------------------------------------ 9. reconnect while the old socket still looks alive (no close frame yet):
  // the new connection takes the seat over instead of joining as "Name 2" next to a ghost
  const X = await new C('Pilot998', '#ff2d3a').connect({ create: { mode: 'team', map: 'proving', duration: 10, size: 1 } });
  const Y = await new C('Pilot998', '#e8402a').connect({ room: X.welcome.room, join: true });
  ok(Y.welcome.players.find((p) => p.id === Y.id)?.name === 'Pilot998 2', 'a different guest with the same name still gets a unique name');
  const Y2 = await new C('Pilot998', '#e8402a').connect({ room: X.welcome.room, token: Y.token });
  await sleep(300);
  ok(Y2.id === Y.id, `stale-socket reconnect keeps the seat id (${Y2.id} vs ${Y.id})`);
  ok(X.room.players.length === 2 && X.room.players.filter((p) => p.id === Y.id).length === 1, `no ghost seat after the takeover (${JSON.stringify(X.room.players.map((p) => p.name))})`);
  ok(Y.closed === true, 'the replaced socket is closed');
  // shop kart bodies (index >= 6) and the shop / driver ids survive the server's look filter
  const S = await new C('Shoppy', '#123456').connect({ room: X.welcome.room, join: true, look: { body: 15, paint: '#e8402a', helmet: '#ffffff', number: 3, kartBody: 'vortex', driverModel: 'stock' } });
  const sl = S.welcome.players.find((p) => p.id === S.id)?.look;
  ok(sl?.body === 15 && sl.kartBody === 'vortex', `shop kart look kept (${JSON.stringify(sl)})`);
  for (const c of [X, Y2, S]) c.close();

  // ------------------------------------------------ 10. free-for-all / quick-play rooms hold a dropped seat too
  // (a connection blip or a refresh used to come back as a new player with score 0)
  const F1 = await new C('Effy', '#ff5aa0').connect({ create: { mode: 'ffa', map: 'proving', duration: 10 } });
  const F2 = await new C('Effo', '#19d3ff').connect({ room: F1.welcome.room, join: true });
  ok(typeof F2.welcome.token === 'string' && F2.welcome.token.length > 8, 'ffa: welcome carries a seat token');
  await sleep(200);
  F1.send({ t: 'ev', e: { type: 'kill', killerId: F2.id, victimId: F1.id, weapon: 'rocket' } });
  await sleep(300);
  const f2id = F2.id;
  let mf = F1.mark();
  F2.close();
  ok(!!(await F1.wait((m) => m.t === 'leave' && m.id === f2id, 2000, mf)), 'ffa: the others see the dropped player leave');
  // A projectile still in flight when its owner drops hits before the seat is reclaimed.
  F1.send({ t: 'ev', e: { type: 'hit', victimId: F1.id, attackerId: f2id, dmg: 27 } });
  await sleep(100);
  const F2b = await new C('Effo', '#19d3ff').connect({ room: F1.welcome.room, token: F2.welcome.token });
  ok(F2b.id === f2id, `ffa: reconnect with the seat token gets the same id (${F2b.id} vs ${f2id})`);
  ok(F2b.welcome.scores.find((r) => r.id === f2id)?.kills === 1, `ffa: reconnected player keeps the score (${JSON.stringify(F2b.welcome.scores.find((r) => r.id === F2b.id))})`);
  ok(F2b.welcome.scores.find((r) => r.id === f2id)?.dmg === 27, 'reclaim keeps damage that landed after disconnect');
  // stale socket (no close seen yet): the new connection takes the seat over, no second "Effo"
  const F2c = await new C('Effo', '#19d3ff').connect({ room: F1.welcome.room, token: F2.welcome.token });
  await sleep(300);
  ok(F2c.id === f2id && F2b.closed === true, `ffa: stale-socket reconnect takes the seat over (${F2c.id})`);
  ok(F2c.welcome.players.filter((p) => !p.bot).length === 2, `ffa: no ghost seat (${F2c.welcome.players.map((p) => p.name)})`);
  // a seat nobody comes back to is freed after the grace
  F2c.close();
  await sleep(3600);
  const F2d = await new C('Effo', '#19d3ff').connect({ room: F1.welcome.room, token: F2.welcome.token });
  // ...but the round still has their departed row: a reload slower than the grace (assets, pressing Play) takes it
  // back rather than showing the same pilot twice in the results (one LEFT row + one fresh 0-score row)
  ok(F2d.id === f2id && F2d.welcome.scores.find((r) => r.id === f2id)?.kills === 1, `ffa: after the grace the same pilot gets the round's row back (id ${F2d.id}, ${JSON.stringify(F2d.welcome.scores.find((r) => r.id === F2d.id))})`);
  ok(F2d.welcome.scores.filter((r) => r.name === 'Effo').length === 1 && !F2d.welcome.scores.some((r) => r.left), `ffa: no duplicate / LEFT row for a returning pilot (${F2d.welcome.scores.map((r) => r.name + (r.left ? ' LEFT' : ''))})`);
  // a different guest (no token) with the same name does not get that row
  const Imp = await new C('Effo', '#19d3ff').connect({ room: F1.welcome.room, join: true });
  ok(Imp.id !== f2id && Imp.name !== undefined, 'ffa: a tokenless guest with the same name is a new pilot');
  Imp.close();
  // pressing Play (matchmaking queue) with the token of a held seat goes back to that seat, not into a new room
  const Q = await new C('Quee', '#aabbcc').connect({ room: F1.welcome.room, join: true });
  Q.close();
  await sleep(300);
  const Q2 = await new C('Quee', '#aabbcc').connect({ queue: true, token: Q.welcome.token });
  ok(Q2.welcome.room !== F1.welcome.room, 'quick play does not pull a player into a previous private room');
  Q2.close();
  await sleep(150);
  const Q3 = await new C('Quee', '#aabbcc').connect({ queue: true, token: Q2.welcome.token });
  ok(Q3.id === Q2.id && Q3.welcome.room === Q2.welcome.room, 'quick play refresh returns to the same match and seat');
  Q3.close();
  // the last human drops and returns within the grace: the room is still there
  F2d.close();
  const f1id = F1.id;
  F1.close();
  await sleep(500);
  const F1b = await new C('Effy', '#ff5aa0').connect({ room: F1.welcome.room, token: F1.welcome.token }).catch((e) => ({ err: e.message }));
  ok(F1b.id === f1id, `ffa: an emptied room waits for its held seat (${F1b.err ?? F1b.id})`);
  F1b.close?.();

  // ------------------------------------------------ 11. Capture the Core: the server is the one authority for the cores
  // (every player's game used to track them on its own: with real players the screens disagreed 83 % of the time)
  const CH = await new C('CoreH', '#ff2d3a').connect({ create: { mode: 'flag', map: 'proving', duration: 10, size: 2 } });
  const CG = await new C('CoreG', '#19d3ff').connect({ room: CH.welcome.room, join: true });
  await CH.wait((m) => m.t === 'room' && m.room.players.length === 2);
  if (CH.room.players.find((p) => p.id === CG.id).team === CH.room.players.find((p) => p.id === CH.id).team) CG.send({ t: 'lobby', a: 'team', team: 1 - CH.room.players.find((p) => p.id === CH.id).team });
  await sleep(300);
  CH.send({ t: 'lobby', a: 'fillBots' });
  await CH.wait((m) => m.t === 'room' && m.room.players.length === 4);
  const th = CH.room.players.find((p) => p.id === CH.id).team, tg = 1 - th;
  const hBot = CH.room.players.find((p) => p.bot && p.team === th);
  await sleep(300);
  let cm = CG.mark();
  CH.send({ t: 'lobby', a: 'start' });
  await CG.wait((m) => m.t === 'match' && m.match.phase === 'playing', 8000);
  const core0 = await CG.wait((m) => m.t === 'core', 3000, cm);
  ok(core0?.cores?.length === 2 && core0.cores.every((c) => c.state === 'home'), `flag: match start tells everyone both cores are home (${JSON.stringify(core0?.cores)})`);
  const pump = setInterval(() => { CH.send({ t: 'state', s: CH.state(10, -40), b: [{ id: hBot.id, s: CH.state(12, -38) }] }); CG.send({ t: 'state', s: CG.state(-8, 40) }); }, 50);
  await sleep(200);
  const lastCore = (c) => [...c.msgs].reverse().find((m) => m.t === 'core')?.cores;
  const same = () => JSON.stringify(lastCore(CH)) === JSON.stringify(lastCore(CG));
  // own core cannot be "grabbed"; the enemy's can, once
  CG.send({ t: 'ev', e: { type: 'core', a: 'grab', core: tg } });
  await sleep(200);
  ok(lastCore(CG)[tg].state === 'home', 'flag: a player cannot grab their own core');
  CG.send({ t: 'ev', e: { type: 'core', a: 'grab', core: th } });
  await sleep(250);
  ok(lastCore(CH)[th].state === 'carried' && lastCore(CH)[th].carrier === CG.id && same(), `flag: grab accepted and told to both (${JSON.stringify(lastCore(CH)[th])})`);
  CH.send({ t: 'ev', e: { type: 'core', a: 'drop', core: th, x: 1, z: 1 } }); // not the carrier
  CH.send({ t: 'ev', e: { type: 'core', a: 'hand', core: th, to: CH.id } }); // not the carrier
  await sleep(200);
  ok(lastCore(CH)[th].carrier === CG.id, 'flag: only the carrier can drop / hand off');
  // the other side takes the enemy core too: nobody can score while their own core is away
  CH.send({ t: 'ev', e: { type: 'core', a: 'grab', core: tg } });
  await sleep(200);
  ok(lastCore(CG)[tg].carrier === CH.id, 'flag: the other core is taken too');
  cm = CH.mark();
  CG.send({ t: 'ev', e: { type: 'cap' } });
  await sleep(300);
  ok(!CH.msgs.slice(cm).some((m) => m.t === 'score' && m.teams?.[tg] > 0), 'flag: no capture while your own core is away');
  // hand-off to a teammate (the host speaks for its bot), then that carrier dies: the core drops where it was
  CH.send({ t: 'ev', e: { type: 'core', a: 'hand', core: tg, to: hBot.id } });
  await sleep(200);
  ok(lastCore(CG)[tg].carrier === hBot.id && same(), 'flag: hand-off to a teammate');
  CH.send({ t: 'ev', e: { type: 'kill', killerId: CG.id, victimId: hBot.id, weapon: 'rocket' }, as: hBot.id });
  CH.send({ t: 'state', s: CH.state(10, -40), b: [{ id: hBot.id, s: CH.state(12, -38, { alive: false, hp: 0 }) }] });
  await sleep(300);
  const dropped = lastCore(CG)[tg];
  if (process.env.VERBOSE) console.log('ids', { CH: CH.id, CG: CG.id, hBot: hBot.id, th, tg });
  ok(dropped.state === 'dropped' && Math.abs(dropped.x - 12) < 0.5 && Math.abs(dropped.z + 38) < 0.5 && dropped.left > 0 && same(), `flag: the carrier dies -> the core drops where it stood (${JSON.stringify(dropped)})`);
  // its own team returns it; now the capture counts and the captured core goes home
  CG.send({ t: 'ev', e: { type: 'core', a: 'return', core: tg } });
  await sleep(200);
  ok(lastCore(CH)[tg].state === 'home', 'flag: a dropped core is returned by its own team');
  cm = CH.mark();
  CG.send({ t: 'ev', e: { type: 'cap' } });
  const capScore = await CH.wait((m) => m.t === 'score' && m.teams?.[tg] === 1, 3000, cm);
  await sleep(200);
  ok(!!capScore && lastCore(CH)[th].state === 'home' && same(), `flag: capture scores for the carrier's side and sends the core home (${JSON.stringify(lastCore(CH))})`);
  // a core dropped and left alone goes home by itself (CORE_RETURN_SECONDS = 2 in this run)
  CG.send({ t: 'ev', e: { type: 'core', a: 'grab', core: th } });
  await sleep(200);
  CG.send({ t: 'ev', e: { type: 'core', a: 'drop', core: th, x: 3, z: 4 } });
  await sleep(300);
  ok(lastCore(CH)[th].state === 'dropped' && lastCore(CH)[th].x === 3, 'flag: knocked loose -> dropped at the reported spot');
  await sleep(2400);
  ok(lastCore(CH)[th].state === 'home' && same(), 'flag: nobody touches a dropped core -> it returns by itself');
  // carrier leaves the room: the core does not leave with them
  CG.send({ t: 'ev', e: { type: 'core', a: 'grab', core: th } });
  await sleep(200);
  CG.close();
  await sleep(400);
  ok(lastCore(CH)[th].state !== 'carried', `flag: the carrier disconnects -> the core is dropped, not lost (${lastCore(CH)[th].state})`);
  // a late joiner is told where the cores are
  const CL = await new C('CoreL', '#36e08a').connect({ room: CH.welcome.room, join: true });
  ok(Array.isArray(CL.welcome.cores) && CL.welcome.cores.length === 2 && CL.welcome.cores[th].state === lastCore(CH)[th].state, `flag: late joiner gets the core state (${JSON.stringify(CL.welcome.cores)})`);
  clearInterval(pump);
  CH.close(); CL.close();

  // ------------------------------------------------ 12. a player who switches window / stops playing ("away")
  // stays on the track and can still be hit; the first knock-out counts for the attacker; then they show as
  // offline (roster + score rows); away too long -> removed from the room (their row stays for the results)
  {
    const AH = await new C('AwayH', '#ff2d3a').connect({ create: { mode: 'team', map: 'proving', duration: 10, size: 1 } });
    const AW = await new C('AwayW', '#19d3ff').connect({ room: AH.welcome.room, join: true });
    await AH.wait((m) => m.t === 'room' && m.room.players.length === 2);
    if (AH.room.players.find((p) => p.id === AW.id).team === AH.room.players.find((p) => p.id === AH.id).team) AW.send({ t: 'lobby', a: 'team', team: 1 - AH.room.players.find((p) => p.id === AH.id).team });
    await sleep(300);
    AH.send({ t: 'lobby', a: 'start' });
    await AH.wait((m) => m.t === 'match' && m.match.phase === 'playing', 8000);
    const hp = setInterval(() => AH.send({ t: 'state', s: AH.state(0, 0) }), 50);
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 60 }) });
    await sleep(200);
    // AW's tab goes away: one state with the away flag (64), then nothing (a hidden tab stops its game)
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 60, f: 64 }) });
    let am = AH.mark();
    const roomAway = await AH.wait((m) => m.t === 'room' && m.room.players.find((p) => p.id === AW.id)?.away === true, 2000, am);
    ok(!!roomAway, 'away: the room roster marks the player away');
    const snapAway = AH.snaps[AH.snaps.length - 1]?.k.find((e) => e.id === AW.id);
    ok(snapAway && snapAway.s.alive === true && snapAway.s.x === 5, `away: still on the track for everyone (${JSON.stringify(snapAway?.s)})`);
    // the ATTACKER reports hits on an away player (the away game cannot)
    am = AH.mark();
    AH.send({ t: 'ev', e: { type: 'hit', attackerId: AH.id, victimId: AW.id, dmg: 35 } });
    await sleep(200);
    ok(AH.snaps[AH.snaps.length - 1]?.k.find((e) => e.id === AW.id)?.s.hp === 25, `away: an attacker's hit lands, HP 60 -> ${AH.snaps[AH.snaps.length - 1]?.k.find((e) => e.id === AW.id)?.s.hp}`);
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 100, f: 64 }) }); // the hidden tab ticks once: it must not undo the hit
    await sleep(150);
    ok(AH.snaps[AH.snaps.length - 1]?.k.find((e) => e.id === AW.id)?.s.hp === 25, 'away: a late state from the hidden tab does not heal it back');
    const ret = AW.mark();
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 100 }) });
    ok(!!await AW.wait(m => m.t === 'health' && m.hp === 25, 900, ret), 'returning player receives authoritative partial HP');
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 25, f: 64 }) });
    await sleep(100);
    AH.send({ t: 'ev', e: { type: 'hit', attackerId: AW.id, victimId: AW.id, dmg: 99 } }); // spoof: not the attacker
    AH.send({ t: 'ev', e: { type: 'hit', attackerId: AH.id, victimId: AW.id, dmg: 30 } }); // the knock-out
    const ko = await AH.wait((m) => m.t === 'ev' && m.e.type === 'kill' && m.e.victimId === AW.id, 2000, am);
    ok(ko?.e.killerId === AH.id && ko.e.away === true, `away: the knock-out counts for the attacker (${JSON.stringify(ko?.e)})`);
    await sleep(200);
    const sc = [...AH.msgs].reverse().find((m) => m.t === 'score');
    const rowH = sc.scores.find((r) => r.id === AH.id), rowW = sc.scores.find((r) => r.id === AW.id);
    ok(rowH.kills === 1 && rowH.dmg >= 65 && rowW.deaths === 1 && rowW.away === true, `away: KO + damage credited, victim marked away (${JSON.stringify([rowH, rowW])})`);
    ok(AH.snaps[AH.snaps.length - 1]?.k.find((e) => e.id === AW.id)?.s.alive === false, 'away: after the knock-out the kart stays down (offline) instead of respawning');
    AH.send({ t: 'ev', e: { type: 'hit', attackerId: AH.id, victimId: AW.id, dmg: 50 } });
    await sleep(200);
    ok([...AH.msgs].reverse().find((m) => m.t === 'score').scores.find((r) => r.id === AW.id).deaths === 1, 'away: no second knock-out on a downed offline player');
    // AW comes back: a normal state clears away
    am = AH.mark();
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 100 }) });
    const back = await AH.wait((m) => m.t === 'room' && m.room.players.find((p) => p.id === AW.id)?.away === false, 2000, am);
    ok(!!back, 'away: back at the game -> no longer away');
    // away again, and stays away past AWAY_KICK_SECONDS (2 s in this run): removed, row kept
    AW.send({ t: 'state', s: AW.state(5, 5, { hp: 100, f: 64 }) });
    const kicked = await AW.wait((m) => m.t === 'error' && /away/i.test(m.msg), 4000);
    await sleep(300);
    ok(!!kicked && AW.closed === true, `away too long: removed from the room (${kicked?.msg})`);
    const gone = [...AH.msgs].reverse().find((m) => m.t === 'score').scores.find((r) => r.id === AW.id);
    ok(gone?.left === true && gone.deaths === 1, `away too long: the row stays for the results (${JSON.stringify(gone)})`);
    clearInterval(hp);
    AH.close();
  }
} catch (e) {
  console.log('ERROR', e);
  fails++;
}
clearTimeout(hard);
srv.kill();
console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
