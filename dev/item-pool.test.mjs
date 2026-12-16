// Crate pool (room weapon selection) tests: client roll filtering + server validation / relay.
// Usage: PORT=8802 node server/server.js &   then   node dev/item-pool.test.mjs [ws://localhost:8802/ws]
import WebSocket from 'ws';
import { randomItem, sanitizeItemPool, ITEM_LIST, ITEMS } from '../src/game/items.ts';

const URL = process.argv[2] || 'ws://localhost:8802/ws';
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- client: roll filtering + renormalised odds
{
  const pool = ['carom', 'drone', 'rocket'];
  const n = 30000, c = {};
  for (let i = 0; i < n; i++) { const x = randomItem(pool); c[x] = (c[x] || 0) + 1; }
  ok(Object.keys(c).every((k) => pool.includes(k)), `randomItem(pool) only rolls pool items: ${JSON.stringify(c)}`);
  const tw = pool.reduce((a, id) => a + ITEMS[id].weight, 0);
  const worst = Math.max(...pool.map((id) => Math.abs(c[id] / n - ITEMS[id].weight / tw)));
  ok(worst < 0.02, `odds renormalise to the pool weights (max error ${(worst * 100).toFixed(2)}%)`);
  const all = new Set();
  for (let i = 0; i < 20000; i++) all.add(randomItem(null));
  ok(all.size === ITEM_LIST.length, `no pool = every item rolls (${all.size}/${ITEM_LIST.length})`);
  { const e = new Set(); for (let i = 0; i < 20000; i++) e.add(randomItem([])); ok(e.size === ITEM_LIST.length, 'empty pool falls back to every item'); }
  ok(sanitizeItemPool(['carom', 'bogus', 'carom']) === null, 'sanitize: <2 valid ids -> null (every item)');
  ok(JSON.stringify(sanitizeItemPool(['carom', 'drone', 'x', 'drone'])) === '["carom","drone"]', 'sanitize: drops unknown + duplicates');
  ok(sanitizeItemPool(ITEM_LIST.map((i) => i.id)) === null, 'sanitize: every item -> null');
  ok(sanitizeItemPool('rocket') === null, 'sanitize: non-array -> null');
}

// ---- server
const look = { body: 1, paint: '#ff0000', helmet: '#ffffff', number: 9 };
function client(name, extra) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(URL);
    const c = { ws, msgs: [], send: (m) => ws.send(JSON.stringify(m)) };
    ws.on('open', () => c.send({ t: 'hello', v: 1, name, look, ...extra }));
    ws.on('error', rej);
    ws.on('message', (d) => { const m = JSON.parse(d.toString()); c.msgs.push(m); if (m.t === 'welcome') { c.id = m.id; c.welcome = m; res(c); } if (m.t === 'error') rej(new Error(m.msg)); });
  });
}
const lastRoom = (c) => [...c.msgs].reverse().find((m) => m.t === 'room')?.room;
{
  const H = await client('PoolHost', { create: { mode: 'team', map: 'proving', duration: 720, items: ['rocket', 'carom', 'nope', 'carom', 'emp'] } });
  ok(JSON.stringify(H.welcome.versus?.items) === '["rocket","carom","emp"]', `versus create: pool sanitised into RoomInfo (${JSON.stringify(H.welcome.versus?.items)})`);
  const G = await client('PoolGuest', { room: H.welcome.room });
  ok(JSON.stringify(G.welcome.versus?.items) === '["rocket","carom","emp"]', 'guest welcome carries the pool');
  H.send({ t: 'lobby', a: 'items', items: ['drone', 'magnet'] });
  await sleep(400);
  ok(JSON.stringify(lastRoom(G)?.items) === '["drone","magnet"]', `host lobby edit reaches the guest (${JSON.stringify(lastRoom(G)?.items)})`);
  G.msgs.length = 0;
  G.send({ t: 'lobby', a: 'items', items: ['mine', 'slick'] });
  await sleep(400);
  const after = lastRoom(H);
  ok(!G.msgs.some((m) => m.t === 'room' && JSON.stringify(m.room.items) === '["mine","slick"]') && (!after || JSON.stringify(after.items) !== '["mine","slick"]'), 'guest cannot change the pool');
  H.send({ t: 'lobby', a: 'items', items: ['drone'] });
  await sleep(400);
  ok(lastRoom(G) && lastRoom(G).items === undefined, 'host sets <2 weapons -> back to every item');
  H.ws.close(); G.ws.close();
}
{
  const F = await client('PoolFfa', { create: { mode: 'ffa', map: 'proving', duration: 720, items: ['lance', 'mortar'] } });
  ok(JSON.stringify(F.welcome.match?.items) === '["lance","mortar"]', `private FFA: pool in MatchInfo (${JSON.stringify(F.welcome.match?.items)})`);
  F.ws.close();
  const Q = await client('PoolPlain', { create: { mode: 'ffa', map: 'proving', duration: 720 } });
  ok(Q.welcome.match?.items === undefined, 'room without a pool: no items field (protocol v1 unchanged)');
  Q.ws.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
