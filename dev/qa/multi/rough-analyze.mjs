// Cross-checks what every user of a rough run (rough.mjs) saw against what every other user really did.
//   node dev/qa/multi/rough-analyze.mjs <runDir> [users=8]
import { readFileSync, existsSync } from 'node:fs';
const DIR = process.argv[2];
const N = Number(process.argv[3] || 8);
const deg = (up) => (Math.acos(Math.max(-1, Math.min(1, up))) * 180) / Math.PI;
const pct = (a, p) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const near = (s, t) => { let lo = 0, hi = s.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m].t < t) lo = m + 1; else hi = m; } return s[lo]; };
const all = [];
for (let i = 0; i < N; i++) { const f = `${DIR}/u${i}.jsonl`; all[i] = existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []; }
const rounds = [...new Set(all.flat().map((d) => d.round))].filter(Boolean).sort();
const problems = [];
const P = (s) => { problems.push(s); };

for (const round of rounds) {
  const U = all.map((s) => s.filter((d) => d.round === round && d.me && d.phase === 'playing'));
  // A browser deliberately closed in round one has neither an end-of-match sample nor a results screen.
  const left = new Map();
  if (round === 1) for (let i = 0; i < N; i++) {
    const path = `${DIR}/u${i}-left.json`;
    if (existsSync(path)) left.set(i, JSON.parse(readFileSync(path, 'utf8')));
  }
  const expected = N - left.size;
  const byId = new Map();
  U.forEach((s, i) => { for (const d of s) { if (!byId.has(d.me.id)) byId.set(d.me.id, { i, s: [] }); } });
  U.forEach((s, i) => { for (const d of s) byId.get(d.me.id).s.push(d); });
  console.log(`\n================ ROUND ${round}: ${U.map((s, i) => `u${i}:${s.length}`).join(' ')} samples`);
  console.log('players: ' + [...byId.entries()].map(([id, v]) => `#${id}=u${v.i} ${v.s[0].me.name}`).join(', '));
  const agg = { hidden: 0, hiddenN: 0, zombie: 0, zombieN: 0, err: [], hp: [], driftOk: 0, driftN: 0, tiltWorst: 0, tiltWho: '', ghost: new Set(), bodyBad: new Set(), bad: 0, oob: 0, scoreBad: 0, scoreN: 0 };
  const tiltEnd = {};
  for (let i = 0; i < N; i++) {
    const s = U[i];
    if (!s.length) { console.log(`u${i}: no playing samples`); continue; }
    const first = s[0], last = s[s.length - 1];
    const pings = s.map((d) => d.ping).filter((x) => x >= 0), delays = s.map((d) => d.delay).filter((x) => x >= 0);
    const frames = s.reduce((a, d) => a + d.fr.n, 0), over = s.reduce((a, d) => a + d.fr.over50, 0), secs = (last.t - first.t) / 1000;
    const ownTilt = Math.max(...s.filter((d) => d.me.alive).map((d) => deg(d.me.up)));
    const deaths = last.me.deaths, kills = last.me.kills;
    let oob = 0, bad = 0;
    for (const d of s) {
      if (!d.me.ok) bad++;
      if (d.me.alive && d.half && (Math.abs(d.me.x) > d.half + 6 || Math.abs(d.me.z) > d.half + 6)) oob++;
      for (const k of d.k) {
        if (!k.ok) bad++;
        if (k.bot) continue;
        const o = byId.get(k.id);
        if (!o) { agg.ghost.add(`#${k.id} ${k.name} (seen by u${i})`); continue; }
        const od = near(o.s, d.t);
        if (!od || Math.abs(od.t - d.t) > 400) continue;
        if (k.body !== od.me.body) agg.bodyBad.add(`${k.name}: picked body ${od.me.body}, u${i} sees ${k.body}`);
        if (od.me.alive && od.me.inv <= 0) { agg.hiddenN++; if (!k.vis || !k.alive) agg.hidden++; }
        if (!od.me.alive) { agg.zombieN++; if (k.vis && k.alive) agg.zombie++; }
        if (k.vis && k.alive) { const t = deg(k.up); if (t > agg.tiltWorst) { agg.tiltWorst = t; agg.tiltWho = `${k.name} as seen by u${i}`; } }
        if (od.me.alive && k.alive) { agg.err.push(Math.hypot(k.x - od.me.x, k.z - od.me.z)); agg.hp.push(Math.abs(k.hp - od.me.hp)); agg.driftN++; if (k.drift === od.me.drift) agg.driftOk++; }
      }
    }
    agg.bad += bad; agg.oob += oob;
    // tilt of every kart in this user's last second
    for (const d of s.slice(-4)) for (const k of d.k) if (k.alive && k.vis && !k.bot) (tiltEnd[k.name] ??= []).push(deg(k.up));
    // final score rows as this user holds them
    const heapA = pct(s.slice(0, 20).map((d) => d.heap), 0.5), heapB = pct(s.slice(-20).map((d) => d.heap), 0.5);
    console.log(`u${i} ${first.me.name.padEnd(11)} ${secs.toFixed(0).padStart(3)}s  ping ${pct(pings, 0.5)}/${pct(pings, 0.95)}ms  delay ${pct(delays, 0.5)}ms  fps ${(frames / secs).toFixed(0)}  frames>50ms ${((100 * over) / Math.max(1, frames)).toFixed(1)}%  worst ${Math.max(...s.map((d) => d.fr.max))}ms  heap ${heapA}->${heapB}MB  K/D ${kills}/${deaths}  own tilt ${ownTilt.toFixed(0)}deg  stuck>0.9s x${last.stuckEvents}  oob ${oob}  NaN ${bad}`);
    if (oob) P(`round ${round}: u${i} out of bounds in ${oob} samples`);
    if (bad) P(`round ${round}: u${i} saw non-finite kart values ${bad} times`);
    if (heapB - heapA > 150) P(`round ${round}: u${i} JS heap grew ${heapA} -> ${heapB} MB`);
  }
  // score agreement at the end of the round: every viewer's last rows vs the owner's
  const scoreLines = [];
  for (const [id, o] of byId) {
    if (left.has(o.i)) continue;
    const own = o.s[o.s.length - 1].me;
    const seen = [];
    U.forEach((s, i) => { if (i === o.i || left.has(i) || !s.length) return; const k = s[s.length - 1].k.find((x) => x.id === id); if (k) seen.push(`${k.kills}/${k.deaths}/${k.score}`); });
    const mine = `${own.kills}/${own.deaths}/${own.score}`;
    const diff = seen.filter((x) => x !== mine).length;
    agg.scoreN += seen.length; agg.scoreBad += diff;
    scoreLines.push(`${own.name}:${mine}${diff ? ` (differs on ${diff} screens: ${[...new Set(seen)].join(',')})` : ''}`);
  }
  const teams = U.filter((s, i) => !left.has(i) && s.length).map((s) => (s[s.length - 1].teams ?? []).join('-'));
  console.log(`K/D/score in the last live samples -> ${scoreLines.join('  ')}`);
  console.log(`team score on each screen: ${teams.join('  ')}`);
  console.log(`hidden while owner alive ${agg.hidden}/${agg.hiddenN}   drawn alive while owner dead ${agg.zombie}/${agg.zombieN} (${((100 * agg.zombie) / Math.max(1, agg.zombieN)).toFixed(0)}%)`);
  console.log(`worst tilt of a live kart ${agg.tiltWorst.toFixed(0)}deg (${agg.tiltWho});  tilt at the end: ${Object.entries(tiltEnd).map(([n, a]) => `${n} ${Math.max(...a).toFixed(0)}`).join(', ')}`);
  console.log(`position error median ${pct(agg.err, 0.5)?.toFixed(1)}m p95 ${pct(agg.err, 0.95)?.toFixed(1)}m;  HP difference median ${pct(agg.hp, 0.5)} p95 ${pct(agg.hp, 0.95)};  drift flag agrees ${((100 * agg.driftOk) / Math.max(1, agg.driftN)).toFixed(0)}%`);
  if (agg.ghost.size) { console.log('GHOSTS: ' + [...agg.ghost].join('; ')); P(`round ${round}: ghost karts ${[...agg.ghost].join('; ')}`); }
  if (agg.bodyBad.size) { console.log('WRONG KART BODY: ' + [...agg.bodyBad].slice(0, 8).join('; ')); P(`round ${round}: wrong kart bodies (${agg.bodyBad.size})`); }
  if (agg.hidden / Math.max(1, agg.hiddenN) > 0.005) P(`round ${round}: karts hidden while their owner is alive ${agg.hidden}/${agg.hiddenN}`);
  if (agg.tiltWorst > 20) P(`round ${round}: live kart tilted ${agg.tiltWorst.toFixed(0)}deg (${agg.tiltWho})`);
  if (Object.values(tiltEnd).some((a) => Math.max(...a) > 12)) P(`round ${round}: karts still tilted at the end`);
  if (agg.scoreBad) P(`round ${round}: K/D/score differ between screens (${agg.scoreBad}/${agg.scoreN})`);
  if (new Set(teams).size > 1) P(`round ${round}: team score differs between screens (${teams.join(' ')})`);
  // things each player's own game decides: where it starts, and what the match clock says
  {
    // the very first sample of the round (still on the grid), not the first one after GO
    const first = all.map((s) => s.find((d) => d.round === round && d.me)).filter(Boolean);
    let stacked = 0;
    for (let a = 0; a < first.length; a++) for (let c = a + 1; c < first.length; c++) if (Math.hypot(first[a].me.x - first[c].me.x, first[a].me.z - first[c].me.z) < 2) stacked++;
    const t0 = Math.max(...U.filter((s) => s.length).map((s) => s[0].t)) + 3000;
    let spread = 0;
    for (let k2 = 0; k2 < 10; k2++) {
      const T = t0 + k2 * 15000;
      const v = U.map((s) => { const d = s.find((x) => x.t >= T); return d && d.t - T < 1500 ? d.timeLeft + (d.t - T) / 1000 : null; }).filter((x) => x !== null);
      if (v.length > 1) spread = Math.max(spread, Math.max(...v) - Math.min(...v));
    }
    console.log(`pairs of players starting on the same spot: ${stacked};  match clock spread between screens: ${spread.toFixed(1)} s`);
    if (stacked) P(`round ${round}: ${stacked} pairs of players started on the same spot`);
    if (spread > 2.5) P(`round ${round}: match clocks disagree by ${spread.toFixed(1)} s`);
  }
  // Capture the Core: every player's game tracks the cores on its own. Do the screens agree who holds them?
  if (U.some((s) => s.some((d) => d.cores))) {
    const t0 = Math.max(...U.filter((s) => s.length).map((s) => s[0].t)) + 2000;
    const tEnd = Math.min(...U.filter((s) => s.length).map((s) => s[s.length - 1].t));
    let n = 0, split = 0, run = 0, worstRun = 0; const examples = [];
    const caps = U.map((s) => (s[s.length - 1]?.teams ?? []).join('-'));
    for (let T = t0; T < tEnd; T += 500) {
      const views = U.map((s) => { const d = s.find((x) => x.t >= T); return d && d.t - T < 900 && d.cores ? d.cores.map((c) => `${c.team}:${c.state}:${c.carrier ?? '-'}`).join(' ') : null; }).filter(Boolean);
      if (views.length < 2) continue;
      n++;
      const kinds = new Set(views);
      if (kinds.size > 1) { split++; run += 0.5; worstRun = Math.max(worstRun, run); if (examples.length < 3 && run >= 2 && run % 2 === 0) examples.push([...kinds].join('  |vs|  ')); } else run = 0;
    }
    console.log(`cores: the screens disagree about who holds a core ${((100 * split) / Math.max(1, n)).toFixed(0)}% of the time (${split}/${n} moments), longest disagreement ${worstRun.toFixed(1)} s; captures per screen: ${caps.join('  ')}`);
    for (const e of examples) console.log('   e.g. ' + e);
    if (worstRun > 3) P(`round ${round}: screens disagree about the cores for up to ${worstRun.toFixed(1)} s (${((100 * split) / Math.max(1, n)).toFixed(0)}% of the match)`);
  }
  // weapon crates: does every screen show the same crates?
  if (U.some((s) => s.some((d) => d.crates))) {
    const t0 = Math.max(...U.filter((s) => s.length).map((s) => s[0].t)) + 2000;
    const tEnd = Math.min(...U.filter((s) => s.length).map((s) => s[s.length - 1].t));
    let n = 0, diffCrates = 0, total = 0;
    for (let T = t0; T < tEnd; T += 1000) {
      const v = U.map((s) => { const d = s.find((x) => x.t >= T); return d && d.t - T < 900 ? d.crates : null; }).filter(Boolean);
      if (v.length < 2) continue;
      n++;
      for (let i = 0; i < v[0].length; i++) { total++; if (new Set(v.map((x) => x[i])).size > 1) diffCrates++; }
    }
    const pct = (100 * diffCrates) / Math.max(1, total);
    console.log(`weapon crates: a crate shows on some screens and not on others ${pct.toFixed(1)}% of the time (${diffCrates}/${total} crate-moments)`);
    if (pct > 2) P(`round ${round}: crates differ between screens ${pct.toFixed(1)}% of the time`);
  }
  // results screens
  const R = [];
  for (let i = 0; i < N; i++) { const f = `${DIR}/u${i}-r${round}-results.json`; if (existsSync(f)) R[i] = JSON.parse(readFileSync(f, 'utf8')).rows; }
  const norm = (rows) => rows.map((r) => `${r.name.replace(/ (You|Bot)$/, '')}|ko${r.ko}|dmg${r.dmg}|w${r.wrecked}|s${r.score}`).sort().join(' ; ');
  const groups = new Map();
  R.forEach((rows, i) => { if (!rows) return; const k = norm(rows); groups.set(k, [...(groups.get(k) ?? []), i]); });
  for (let i = 0; i < N; i++) {
    if (left.has(i)) continue;
    if (!R[i]?.length) P(`round ${round}: u${i} has no result rows`);
    for (const player of left.values()) {
      const rows = R[i]?.filter(row => row.name === player.name + ' Left') ?? [];
      if (rows.length !== 1 || Number(rows[0].ko) < player.kills || Number(rows[0].wrecked) < player.deaths)
        P(`round ${round}: u${i} lost the departed row or stats for ${player.name}`);
    }
  }
  console.log(`results screens captured: ${R.filter(Boolean).length}/${expected}; distinct tables: ${groups.size}`);
  for (const [k, who] of groups) console.log(`  users ${who.join(',')}: ${k}`);
  R.forEach((rows, i) => { if (!rows) return; const me = rows.find((r) => r.me); const own = U[i][0]?.me.name; if (me && own && me.name.replace(/ You$/, '') !== own) console.log(`  u${i}: own row "${me.name}" vs in-match name "${own}"`); });
  if (groups.size > 1) P(`round ${round}: results tables differ (${groups.size} versions)`);
  if (R.filter(Boolean).length < expected) P(`round ${round}: only ${R.filter(Boolean).length}/${expected} users reached a results screen`);
}
// errors + harness log lines worth reading
console.log('\n================ errors / events');
for (let i = 0; i < N; i++) {
  const f = `${DIR}/u${i}-errs.json`;
  if (existsSync(f)) { const e = JSON.parse(readFileSync(f, 'utf8')); if (e.page.length || e.console.length) { console.log(`u${i} page errors ${e.page.length}, console errors ${e.console.length}: ${[...e.page, ...e.console].slice(0, 3).join(' | ').slice(0, 400)}`); if (e.page.length) P(`u${i}: ${e.page.length} uncaught page errors`); } }
  const lf = `${DIR}/u${i}.log`;
  if (existsSync(lf)) for (const l of readFileSync(lf, 'utf8').split('\n')) if (/REFRESH|DROP|after|rejoin|CRASH|timed out|timeout|no results|not all|server name|back to lobby/.test(l)) {
    console.log(`u${i} ${l}`);
    if (/CRASH|back to lobby clicked: false/.test(l)) P(`u${i}: ${l}`);
  }
}
console.log('\n================ PROBLEMS: ' + (problems.length ? '\n- ' + problems.join('\n- ') : 'none found by these checks'));
