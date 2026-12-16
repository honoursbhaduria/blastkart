// node dev/net/interp.test.mjs  — remote snapshot interpolator: true speed at high ping, jitter, gaps, respawn.
import { SnapshotInterpolator } from '../../src/net/interp.ts';
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fails++; };
const st = (x, z, o = {}) => ({ x, y: 0, z, yaw: 0, vx: 0, vz: 0, hp: 100, alive: true, st: 0, f: 0, item: null, ...o });

/**
 * Simulate: sender drives +z at 20 m/s, sends every 50 ms; server stamps receipt (uplink 135 ms ± jitter),
 * snapshots every 50 ms; downlink 135 ms ± jitter; receiver renders at 60 fps. Returns drawn speeds.
 */
function sim({ stamped, jitter = 15, loss = 0, gapAt = -1, gapMs = 0, frames = 600 }) {
  const I = new SnapshotInterpolator();
  const sends = []; // { ts, recv, s }
  for (let ts = 0; ts < frames * 16.7 + 2000; ts += 50) {
    if (gapAt >= 0 && ts >= gapAt && ts < gapAt + gapMs) continue;
    if (Math.random() < loss) continue;
    const s = st(0, (ts / 1000) * 20, { vz: 20 });
    if (stamped) s.ts = ts;
    sends.push({ ts, recv: ts + 135 + Math.random() * jitter, s });
  }
  // server ticks every 50 ms (phase 17), snapshot carries the latest received state
  const arrivals = [];
  let cur = null;
  let si = 0;
  for (let tick = 17; tick < frames * 16.7 + 2000; tick += 50) {
    while (si < sends.length && sends[si].recv <= tick) cur = sends[si++];
    if (cur) arrivals.push({ at: tick + 135 + Math.random() * jitter, recvT: Math.round(cur.recv), s: cur.s });
  }
  arrivals.sort((a, b) => a.at - b.at);
  const out = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, st: 0, s: null, extrap: 0 };
  let ai = 0;
  let lastZ = NaN;
  const speeds = [];
  let ex = 0;
  for (let f = 0; f < frames; f++) {
    const now = 1000 + f * (1000 / 60);
    while (ai < arrivals.length && arrivals[ai].at <= now) { I.push(1, arrivals[ai].recvT, arrivals[ai].s, now); ai++; }
    const o = I.sample(1, now, now, out);
    if (!o) continue;
    if (o.extrap > 0) ex++;
    if (!Number.isNaN(lastZ) && f > 120) speeds.push((o.z - lastZ) * 60);
    lastZ = o.z;
  }
  speeds.sort((a, b) => a - b);
  const q = (p) => speeds[Math.floor(speeds.length * p)];
  return { mean: speeds.reduce((a, b) => a + b, 0) / speeds.length, p05: q(0.05), p95: q(0.95), max: speeds[speeds.length - 1], delay: I.delayMs, ex };
}

for (const stamped of [true, false]) {
  const r = sim({ stamped });
  console.log(stamped ? 'stamped' : 'receipt-time', JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(1)]))));
  ok(Math.abs(r.mean - 20) < 1, `${stamped ? 'ts' : 'recv'}: mean drawn speed ~20 m/s (${r.mean.toFixed(2)})`);
  ok(r.p95 < 24 && r.p05 > 16, `${stamped ? 'ts' : 'recv'}: speed steady p05..p95 ${r.p05.toFixed(1)}..${r.p95.toFixed(1)}`);
  ok(r.delay > 150 && r.delay < (stamped ? 480 : 400), `${stamped ? 'ts' : 'recv'}: adaptive delay covers ~270 ms ping (${r.delay.toFixed(0)} ms)`);
  ok(r.ex < 30, `${stamped ? 'ts' : 'recv'}: rarely extrapolates (${r.ex} frames of 480)`);
}
const g = sim({ stamped: true, gapAt: 5000, gapMs: 400 });
ok(g.max < 45, `400 ms gap: no teleport-speed spike (max ${g.max.toFixed(1)} m/s)`);

// out-of-order / duplicate
{
  const I = new SnapshotInterpolator();
  I.push(1, 100, st(0, 0, { ts: 100 }), 300);
  I.push(1, 150, st(0, 1, { ts: 150 }), 350);
  I.push(1, 150, st(0, 1, { ts: 150 }), 360);
  I.push(1, 120, st(0, 9, { ts: 120 }), 370);
  const o = I.sample(1, 600, 600, { s: null });
  ok(o.z === 1 || Math.abs(o.z - 1) < 0.2, `duplicates / out-of-order dropped (z=${o.z.toFixed(2)})`);
}
// respawn: no interpolation across a death -> alive jump
{
  const I = new SnapshotInterpolator();
  I.delayMs = 0;
  I.push(1, 0, st(0, 0, { ts: 0, alive: false, vz: 0 }), 0);
  I.push(1, 50, st(40, 40, { ts: 50, vz: 0 }), 50);
  I.ageMean = 0; I.ageDev = 0; I.minDelayMs = 0; I.maxDelayMs = 0; I.delayMs = 0;
  const o = I.sample(1, 25, 25, { s: null });
  ok(o.x === 0 && o.s.alive === false, `respawn held until due (x=${o.x}, alive=${o.s.alive})`);
  const o2 = I.sample(1, 50, 50, { s: null });
  ok(o2.x === 40 && o2.s.alive === true, `respawn jumps straight to the spawn (x=${o2.x})`);
}
// missing ts (older server) mixed fields tolerated
{
  const I = new SnapshotInterpolator();
  I.push(1, 100, { x: 1, y: 0, z: 2, yaw: 0, vx: 0, vz: 0, hp: 50, alive: true, st: 0, f: 0, item: null }, 300);
  const o = I.sample(1, 400, 400, { s: null });
  ok(o && o.x === 1 && o.s.hp === 50, 'state without ts works');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
