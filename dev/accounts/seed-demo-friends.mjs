// Demo friends for previewing the FRIENDS sheet / friend profile cards on a real account.
//
//   node --env-file=server/.env dev/accounts/seed-demo-friends.mjs BK-XXXXX            add demo pilots to BK-XXXXX
//   node --env-file=server/.env dev/accounts/seed-demo-friends.mjs --remove            delete every demo pilot
//
// Creates eight clearly-labelled pilots (Demo_Nova, Demo_Rook, ...) flagged profile.demo = true: six accepted
// friends, one incoming request (they asked you) and one outgoing (you asked them), each with a level, rank, stats,
// last matches and kart look for the profile card. Their statuses (online / in a lobby / in a match) only show on a
// game server started with DEMO_PRESENCE=1 (dev only); elsewhere they read as offline.
// Needs DATABASE_URL (Neon / Postgres): the in-memory dev store lives inside the server process and cannot be seeded.
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { createStore } from '../../server/db.js';
import { cleanPublicProfile, normGameId } from '../../server/accounts.js';

const args = process.argv.slice(2);
const remove = args.includes('--remove');
const target = normGameId(args.find((a) => !a.startsWith('--')) ?? '');
if (!remove && !target) {
  console.error('usage: node --env-file=server/.env dev/accounts/seed-demo-friends.mjs BK-XXXXX   |   --remove');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set (use --env-file=server/.env). The in-memory store cannot be seeded from outside.');
  process.exit(1);
}
const store = await createStore(process.env, () => undefined);
const S = store.s;

if (remove) {
  const r = await store.q(`DELETE FROM ${S}.players WHERE profile->>'demo' = 'true' RETURNING name`);
  console.log(`removed ${r.rowCount} demo pilots${r.rowCount ? `: ${r.rows.map((x) => x.name).join(', ')}` : ''}`);
  await store.close();
  process.exit(0);
}

const me = await store.playerByGameId(target);
if (!me) {
  console.error(`no pilot with game ID ${target}`);
  await store.close();
  process.exit(1);
}

const MAPS = ['sluice', 'junction', 'tidebreak', 'foundry', 'harbor', 'stadium', 'proving', 'desert'];
const MODES = ['ffa', 'team', 'flag', 'royale', 'hotbomb'];
const recent = (n, skill) =>
  Array.from({ length: n }, () => ({ mode: MODES[randomInt(MODES.length)], map: MAPS[randomInt(MAPS.length)], position: Math.max(0, Math.round(randomInt(8) * (1 - skill))), kills: randomInt(2, 4 + Math.round(skill * 12)), xp: randomInt(120, 520) }));
const DEMOS = [
  { name: 'Demo_Nova', level: 34, rank: 'Ace', matches: 412, win: 0.31, kpm: 6.1, paint: '#2d7dff', body: 2, number: 7, status: 'match', mode: 'ffa', rel: 'friend' },
  { name: 'Demo_Rook', level: 21, rank: 'Pro', matches: 233, win: 0.22, kpm: 4.8, paint: '#43d17a', body: 1, number: 21, status: 'lobby', mode: 'team', rel: 'friend' },
  { name: 'Demo_Vex', level: 12, rank: 'Racer', matches: 96, win: 0.14, kpm: 3.9, paint: '#9b59ff', body: 4, number: 12, status: 'online', rel: 'friend' },
  { name: 'Demo_Kite', level: 48, rank: 'Legend', matches: 801, win: 0.38, kpm: 7.2, paint: '#ffcc00', body: 5, number: 1, status: 'online', rel: 'friend' },
  { name: 'Demo_Ash', level: 7, rank: 'Rookie', matches: 31, win: 0.06, kpm: 2.4, paint: '#e0245e', body: 0, number: 44, status: 'offline', rel: 'friend' },
  { name: 'Demo_Jet', level: 16, rank: 'Racer', matches: 140, win: 0.18, kpm: 4.1, paint: '#ff5a1f', body: 3, number: 9, status: 'offline', rel: 'friend' },
  { name: 'Demo_Pike', level: 25, rank: 'Pro', matches: 260, win: 0.24, kpm: 5.0, paint: '#f5f6f8', body: 1, number: 33, status: 'online', rel: 'incoming' },
  { name: 'Demo_Lux', level: 3, rank: 'Rookie', matches: 9, win: 0, kpm: 1.8, paint: '#111318', body: 0, number: 2, status: 'offline', rel: 'outgoing' },
];
const BADGES = ['First win', 'Hot hands', 'Sideways', 'Regular', 'Podium', 'On fire', 'Collector', 'Ace'];
const GID_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newGid = () => 'BK-' + Array.from({ length: 5 }, () => GID_ALPHA[randomInt(GID_ALPHA.length)]).join('');

for (const d of DEMOS) {
  let p = await store.playerByName(d.name);
  if (!p) {
    for (let i = 0; i < 5 && !p; i++) {
      const r = await store.createPlayer({ gameId: newGid(), name: d.name, tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex') });
      if (r.player) p = r.player;
    }
  }
  if (!p) throw new Error(`could not create ${d.name}`);
  const skill = Math.min(1, d.level / 50);
  const wins = Math.round(d.matches * d.win);
  const pub = cleanPublicProfile({
    level: d.level, xp: randomInt(50, 900), xpNext: 1000 + d.level * 40, rank: d.rank,
    stats: { matches: d.matches, wins, kills: Math.round(d.matches * d.kpm), podiums: Math.round(d.matches * (d.win + 0.2)), bestStreak: Math.max(1, Math.round(skill * 9)), deaths: Math.round(d.matches * 4.2) },
    recent: recent(d.matches ? 5 : 0, skill),
    badges: BADGES.slice(0, Math.max(1, Math.round(skill * BADGES.length))),
    kart: { body: d.body, paint: d.paint, number: d.number },
  });
  const profile = { demo: true, demoStatus: { status: d.status, ...(d.mode ? { mode: d.mode } : {}) }, pub };
  await store.q(`UPDATE ${S}.players SET profile = $2::jsonb WHERE id = $1`, [p.id, JSON.stringify(profile)]);
  await store.deleteFriendship(me.id, p.id);
  if (d.rel === 'outgoing') await store.addRequest(me.id, p.id);
  else {
    await store.addRequest(p.id, me.id);
    if (d.rel === 'friend') await store.acceptRequest(p.id, me.id);
  }
  console.log(`${d.name.padEnd(10)} ${p.gameId}  ${d.rel.padEnd(8)} LV ${d.level} ${d.rank}  (${d.status})`);
}
console.log(`\nSeeded ${DEMOS.length} demo pilots for ${me.name} (${me.gameId}). Remove with --remove.`);
console.log('Live statuses show only on a game server started with DEMO_PRESENCE=1.');
await store.close();
