import { readFileSync, existsSync } from 'node:fs';
const DIR = process.argv[2];
const U = [];
for (let i = 0; i < 8; i++) {
  const f = `${DIR}/u${i}.jsonl`;
  U[i] = existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((d) => d.me) : [];
}
const byId = new Map(); // net id -> samples of the owner
U.forEach((s, i) => { if (s[0]) byId.set(s[0].me.id, { i, s }); });
const near = (s, t) => { let lo = 0, hi = s.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m].t < t) lo = m + 1; else hi = m; } return s[lo]; };
const pct = (a, p) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
console.log('users with data:', U.map((s, i) => `u${i}:${s.length}`).join(' '));
console.log('ids:', [...byId.entries()].map(([id, v]) => `${id}=u${v.i}(${v.s[0].me.name})`).join(' '));
for (let i = 0; i < 8; i++) {
  const s = U[i]; if (!s.length) continue;
  const pings = s.map((d) => d.ping).filter((x) => x >= 0), delays = s.map((d) => d.delay).filter((x) => x >= 0);
  const fmax = s.map((d) => d.fr.max), favg = s.map((d) => d.fr.avg);
  // roster as this user sees it
  const names = s[s.length - 1].k.map((k) => k.name + (k.bot ? '(bot)' : ''));
  let zombie = 0, zombieN = 0, deadOwn = 0, hidden = 0, hiddenN = 0, tilt = 0, tiltEx = [], errs = [], frozen = 0;
  const ghostIds = new Set();
  for (const d of s) {
    if (!d.me.alive) deadOwn++;
    for (const k of d.k) {
      if (k.bot) continue;
      const o = byId.get(k.id);
      if (!o) { ghostIds.add(`${k.id}:${k.name}`); continue; }
      const od = near(o.s, d.t);
      if (!od || Math.abs(od.t - d.t) > 400) continue;
      // hidden while the owner is alive and past spawn protection
      if (od.me.alive && od.me.inv <= 0) { hiddenN++; if (!k.vis || !k.alive) hidden++; }
      // upside down / tilted while drawn alive
      if (k.vis && k.alive && (k.up < 0.7 || k.upR < 0.7)) { tilt++; if (tiltEx.length < 4) tiltEx.push(`${k.name} up=${k.up} upR=${k.upR} ownerAlive=${od.me.alive}`); }
      if (!od.me.alive) { zombieN++; if (k.vis && k.alive) zombie++; }
      if (od.me.alive && k.alive) errs.push(Math.hypot(k.x - od.me.x, k.z - od.me.z));
    }
  }
  console.log(`\n== u${i} ${s[0].me.name} (id ${s[0].me.id}) samples ${s.length}`);
  console.log(`  ping median ${pct(pings, 0.5)} p95 ${pct(pings, 0.95)} | render delay median ${pct(delays, 0.5)} | frame avg ${pct(favg, 0.5)}ms worst ${Math.max(...fmax)}ms`);
  console.log(`  sees ${names.length} others: ${names.join(', ')}`);
  if (ghostIds.size) console.log(`  GHOST karts (no such player sending data): ${[...ghostIds].join(', ')}`);
  console.log(`  own dead samples ${deadOwn} | drawn alive while owner dead: ${zombie}/${zombieN}`);
  console.log(`  hidden while owner alive: ${hidden}/${hiddenN} (${(100 * hidden / Math.max(1, hiddenN)).toFixed(1)}%)`);
  console.log(`  tilted/upside-down while drawn alive: ${tilt} ${tiltEx.join(' | ')}`);
  console.log(`  drawn-vs-true position error (m): median ${pct(errs, 0.5)?.toFixed(2)} p95 ${pct(errs, 0.95)?.toFixed(2)} max ${Math.max(...errs).toFixed(1)}`);
}
// results agreement
const R = [];
for (let i = 0; i < 8; i++) { const f = `${DIR}/u${i}-results.json`; if (existsSync(f)) R[i] = JSON.parse(readFileSync(f, 'utf8')).rows; }
console.log('\n== results screens');
R.forEach((rows, i) => rows && console.log(`u${i}: ` + rows.map((r) => `${r.name}${r.me ? '*' : ''} ko${r.ko} dmg${r.dmg} w${r.wrecked} s${r.score}`).join(' | ')));
