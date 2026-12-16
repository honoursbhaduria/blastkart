// Map QA: collision / stuck-spot checker.
// usage: node dev/qa-maps.mjs [--sim] [--shots] [--port 5197] [--runs 4] [--secs 60] [mapId ...]
//  - static: rasterises colliders on a 0.5 m grid, finds narrow corridors (< 3.2 m), wedge gaps, unreachable
//    pockets, spawns/pickups too close to colliders, and compares colliders against a rendered kart-height slice
//    of the visuals (visual props without colliders / invisible walls).
//  - --sim: drops bot karts (runs x 11 bots) for N simulated seconds and logs karts that barely move for > 2 s
//    while throttle > 0.
//  - --shots: top-down debug screenshot + in-game shot per map (step24-map-<id>-top.png / -game.png).
import { chromium } from '../node_modules/playwright/index.mjs';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
const PORT = opt('--port', '5197');
const RUNS = +opt('--runs', '4');
const SECS = +opt('--secs', '60');
const BOTS = +opt('--bots', '11');
const TAG = opt('--tag', 'after');
const optVals = new Set(['--port', '--runs', '--secs', '--tag', '--bots'].map((f) => opt(f, null)).filter(Boolean));
let ids = argv.filter((a) => !a.startsWith('--') && !optVals.has(a));
const R = 1.05; // KART_RADIUS
const CELL = 0.5;

const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(180000);
const logs = [];
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto(`http://127.0.0.1:${PORT}/`, { timeout: 180000 });
await page.waitForFunction(() => !!window.__game, null, { timeout: 180000 });
if (!ids.length) ids = await page.evaluate(async () => (await import('/src/game/maps/index.ts')).MAPS.map((m) => m.id));

async function startMap(id, bots) {
  await page.evaluate(
    ([id, bots]) => {
      window.requestAnimationFrame = () => 0; // stop the game loop; we drive the sim manually
      window.__prevMatch = window.__game.match;
      window.__game.start('solo', { map: id, bots, duration: 300, name: 'QA' });
    },
    [id, bots],
  );
  await page.waitForFunction(() => !!window.__game.match && window.__game.match !== window.__prevMatch && !!window.__game.match.arena, null, { timeout: 180000 });
}

function cluster(pts, rad = 3) {
  const cl = [];
  for (const p of pts) {
    const c = cl.find((c) => Math.hypot(c.x - p.x, c.z - p.z) < rad);
    if (c) {
      c.n++;
      c.x += (p.x - c.x) / c.n;
      c.z += (p.z - c.z) / c.n;
      c.minD = Math.min(c.minD, p.d ?? 99);
    } else cl.push({ x: p.x, z: p.z, n: 1, minD: p.d ?? 99, kind: p.kind });
  }
  return cl;
}
const f1 = (v) => v.toFixed(1);

function staticCheck(data, slice) {
  const { half, boxes, spawns, pickups } = data;
  const N = Math.round((half * 2) / CELL);
  const cx = (i) => -half + (i + 0.5) * CELL;
  const dist = new Float32Array(N * N);
  const nid = new Int32Array(N * N);
  const nx = new Float32Array(N * N);
  const nz = new Float32Array(N * N);
  const inside = new Uint8Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = cx(i), z = cx(j);
      // walls
      let best = half - x, id = -1, px = half, pz = z;
      if (x + half < best) (best = x + half), (id = -2), (px = -half), (pz = z);
      if (half - z < best) (best = half - z), (id = -3), (px = x), (pz = half);
      if (z + half < best) (best = z + half), (id = -4), (px = x), (pz = -half);
      let ins = 0;
      for (let b = 0; b < boxes.length; b++) {
        const B = boxes[b];
        const qx = Math.min(Math.max(x, B.minX), B.maxX), qz = Math.min(Math.max(z, B.minZ), B.maxZ);
        const d = Math.hypot(x - qx, z - qz);
        if (d === 0) ins = 1;
        if (d < best) (best = d), (id = b), (px = qx), (pz = qz);
      }
      const k = j * N + i;
      dist[k] = best;
      nid[k] = id;
      nx[k] = px;
      nz[k] = pz;
      inside[k] = ins;
    }
  const issues = [];
  // narrow corridors / wedge gaps: Voronoi boundary between two different obstacles, opposing directions
  const narrow = [];
  for (let j = 1; j < N - 1; j++)
    for (let i = 1; i < N - 1; i++) {
      const k = j * N + i;
      const d = dist[k];
      if (inside[k] || d > 1.6 || d < 0.25) continue;
      for (const o of [1, N]) {
        const k2 = k + o;
        if (nid[k2] === nid[k] || inside[k2]) continue;
        // both nearest obstacles must be separate (not touching each other)
        const ax = nx[k] - cx(i), az = nz[k] - cx(j);
        const bx = nx[k2] - cx(k2 % N), bz = nz[k2] - cx((k2 / N) | 0);
        const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
        if (la < 1e-3 || lb < 1e-3) continue;
        const cos = (ax * bx + az * bz) / (la * lb);
        if (cos > -0.85) continue; // not opposing -> corner, not a corridor
        const w = la + lb;
        if (w >= 3.2) continue;
        narrow.push({ x: cx(i), z: cx(j), d: w, kind: w < 2 * R ? 'wedge-gap(<2.1m, impassable but inviting)' : 'narrow-corridor(<3.2m)' });
      }
    }
  for (const c of cluster(narrow, 4)) if (c.n >= 2) issues.push({ type: c.kind, x: c.x, z: c.z, width: c.minD, cells: c.n });
  // reachability in C-space from spawns
  const free = (k) => dist[k] >= R && !inside[k];
  const seen = new Uint8Array(N * N);
  const q = [];
  for (const s of spawns) {
    const i = Math.floor((s.x + half) / CELL), j = Math.floor((s.z + half) / CELL);
    const k = j * N + i;
    if (free(k) && !seen[k]) (seen[k] = 1), q.push(k);
  }
  while (q.length) {
    const k = q.pop();
    const i = k % N;
    for (const k2 of [i > 0 ? k - 1 : -1, i < N - 1 ? k + 1 : -1, k - N, k + N]) {
      if (k2 < 0 || k2 >= N * N || seen[k2] || !free(k2)) continue;
      seen[k2] = 1;
      q.push(k2);
    }
  }
  // unreachable free-looking space (not inside boxes, clearance >= 0.6 so it reads as open ground)
  const pockets = [];
  for (let k = 0; k < N * N; k++) if (!inside[k] && !seen[k] && dist[k] >= R) pockets.push({ x: cx(k % N), z: cx((k / N) | 0), d: dist[k] });
  for (const c of cluster(pockets, 5)) if (c.n >= 6) issues.push({ type: 'unreachable-pocket', x: c.x, z: c.z, cells: c.n });
  const near = (x, z) => {
    let best = Math.min(half - Math.abs(x), half - Math.abs(z));
    for (const B of boxes) {
      const qx = Math.min(Math.max(x, B.minX), B.maxX), qz = Math.min(Math.max(z, B.minZ), B.maxZ);
      best = Math.min(best, Math.hypot(x - qx, z - qz));
    }
    return best;
  };
  for (const s of spawns) {
    const d = near(s.x, s.z);
    if (d < R + 1.5) issues.push({ type: 'spawn-near-collider', x: s.x, z: s.z, clearance: d });
    // looking straight into a wall within 6 m
    let t = 0;
    for (; t < 8; t += 0.25) if (near(s.x + Math.sin(s.yaw) * t, s.z + Math.cos(s.yaw) * t) < R) break;
    if (t < 6) issues.push({ type: 'spawn-facing-obstacle', x: s.x, z: s.z, ahead: t });
  }
  for (const [x, z] of pickups) {
    const d = near(x, z);
    const i = Math.floor((x + half) / CELL), j = Math.floor((z + half) / CELL);
    if (d < R + 0.8 || !seen[j * N + i]) issues.push({ type: 'pickup-near-collider/unreachable', x, z, clearance: d });
  }
  // visual slice comparison
  if (slice) {
    const { res, px } = slice; // res px across 2*half (+ margin)
    const S = slice.size; // world size covered
    const occ = (x, z) => {
      const u = Math.floor(((x + S / 2) / S) * res), v = Math.floor(((z + S / 2) / S) * res);
      if (u < 0 || v < 0 || u >= res || v >= res) return 0;
      return px[v * res + u];
    };
    const vis = [];
    const inv = [];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        const x = cx(i), z = cx(j);
        if (Math.abs(x) > half - 0.6 || Math.abs(z) > half - 0.6) continue;
        // count visual occupancy in the cell (4 samples)
        let o = 0;
        for (const [a, b] of [[-0.15, -0.15], [0.15, -0.15], [-0.15, 0.15], [0.15, 0.15]]) o += occ(x + a, z + b);
        if (o >= 3 && dist[k] > 0.6 && seen[k]) vis.push({ x, z, d: dist[k] });
        if (inside[k] && dist[k] === 0 && o === 0) {
          // solid cell with nothing visible within 0.75 m at kart height
          let any = 0;
          for (let a = -0.75; a <= 0.75; a += 0.25) for (let b = -0.75; b <= 0.75; b += 0.25) any += occ(x + a, z + b);
          if (!any) inv.push({ x, z });
        }
      }
    for (const c of cluster(vis, 3)) if (c.n >= 2) issues.push({ type: 'visual-without-collider', x: c.x, z: c.z, cells: c.n });
    for (const c of cluster(inv, 3)) if (c.n >= 3) issues.push({ type: 'invisible-collider', x: c.x, z: c.z, cells: c.n });
  }
  let reach = 0, freeCells = 0;
  for (let k = 0; k < N * N; k++) {
    if (seen[k]) reach++;
    if (!inside[k]) freeCells++;
  }
  return { issues, stats: { half, boxes: boxes.length, spawns: spawns.length, pickups: pickups.length, reachableM2: reach * CELL * CELL, freeM2: freeCells * CELL * CELL } };
}

const report = {};
for (const id of ids) {
  console.log(`\n=== ${id} ===`);
  await startMap(id, BOTS);
  const data = await page.evaluate(async (id) => {
    const m = window.__game.match;
    const def = (await import('/src/game/maps/index.ts')).getMap(id);
    return { half: m.arena.half, boxes: m.arena.boxes.map((b) => ({ ...b })), spawns: m.arena.spawns, pickups: def.pickups };
  }, id);
  // kart-height solidity test: look UP from y = 0.6; if the nearest surface above is a back face we are inside a
  // closed solid (a prop a kart would drive into). Arena geometry only.
  const slice = await page.evaluate(async () => {
    const THREE = await import('/dev/qa-three.ts');
    const m = window.__game.match;
    const r = window.__game.look.renderer;
    const h = m.arena.half;
    const size = h * 2 + 4;
    const res = Math.min(1024, Math.ceil(size / 0.2));
    const cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0, 40);
    cam.position.set(0, 0.6, 0);
    cam.up.set(0, 0, 1);
    cam.lookAt(0, 10, 0);
    cam.updateMatrixWorld();
    const vis = m.scene.children.map((c) => c.visible);
    m.scene.children.forEach((c) => (c.visible = c === m.arena.group));
    const bg = m.scene.background, fog = m.scene.fog;
    m.scene.background = new THREE.Color(0);
    m.scene.fog = null;
    const tm = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    // winding parity: (#back faces above) - (#front faces above) > 0  <=>  point is inside a closed solid
    const pass = (side) => {
      const ov = new THREE.MeshBasicMaterial({ color: 0xffffff, side, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true, toneMapped: false });
      m.scene.overrideMaterial = ov;
      const rt = new THREE.WebGLRenderTarget(res, res, { type: THREE.FloatType });
      r.setRenderTarget(rt);
      r.setClearColor(0x000000, 0);
      r.clear();
      r.render(m.scene, cam);
      const buf = new Float32Array(res * res * 4);
      r.readRenderTargetPixels(rt, 0, 0, res, res, buf);
      r.setRenderTarget(null);
      rt.dispose();
      return buf;
    };
    const ac = r.autoClear;
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.autoClear = false;
    const back = pass(THREE.BackSide);
    const front = pass(THREE.FrontSide);
    r.autoClear = ac;
    r.setClearColor(cc, ca);
    r.toneMapping = tm;
    m.scene.overrideMaterial = null;
    m.scene.background = bg;
    m.scene.fog = fog;
    m.scene.children.forEach((c, i) => (c.visible = vis[i]));
    const buf = new Float32Array(res * res * 4);
    for (let i = 0; i < buf.length; i += 4) buf[i] = back[i] - front[i] > 0.5 ? 255 : 0;
    // camera looks +y with up +z: screen right = +x, GL row 0 = -z
    const px = new Array(res * res);
    for (let v = 0; v < res; v++) for (let u = 0; u < res; u++) px[v * res + u] = buf[(v * res + u) * 4] > 128 ? 1 : 0;
    return { res, size, px };
  });
  {
    // debug image: white = visual at kart height, red = collider, green = spawn, yellow = pickup
    const { res, size, px } = slice;
    const img = Buffer.alloc(res * res * 3);
    for (let v = 0; v < res; v++)
      for (let u = 0; u < res; u++) {
        const x = -size / 2 + ((u + 0.5) / res) * size, z = -size / 2 + ((v + 0.5) / res) * size;
        const o = (v * res + u) * 3;
        const g = px[v * res + u] ? 170 : 30;
        let inb = Math.abs(x) > data.half || Math.abs(z) > data.half;
        for (const B of data.boxes) if (x >= B.minX && x <= B.maxX && z >= B.minZ && z <= B.maxZ) inb = true;
        img[o] = inb ? Math.min(255, g + 85) : g;
        img[o + 1] = inb ? g * 0.5 : g;
        img[o + 2] = inb ? g * 0.5 : g;
      }
    const dot = (x, z, c) => {
      const u = Math.round(((x + size / 2) / size) * res), v = Math.round(((z + size / 2) / size) * res);
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
        const uu = u + a, vv = v + b;
        if (uu < 0 || vv < 0 || uu >= res || vv >= res) continue;
        img.set(c, (vv * res + uu) * 3);
      }
    };
    for (const s of data.spawns) dot(s.x, s.z, [0, 255, 0]);
    for (const [x, z] of data.pickups) dot(x, z, [255, 230, 0]);
    fs.writeFileSync(`/tmp/claude-1000/s/336681683578/scratchpad/maps-agent/slice-${id}-${TAG}.ppm`, Buffer.concat([Buffer.from(`P6 ${res} ${res} 255\n`), img]));
  }
  const st = staticCheck(data, slice);
  report[id] = { static: st };
  console.log(JSON.stringify(st.stats));
  for (const i of st.issues) console.log(' ', i.type, `@(${f1(i.x)}, ${f1(i.z)})`, Object.entries(i).filter(([k]) => !['type', 'x', 'z'].includes(k)).map(([k, v]) => `${k}=${typeof v === 'number' ? f1(v) : v}`).join(' '));

  if (flag('--sim')) {
    const stuck = [];
    for (let run = 0; run < RUNS; run++) {
      if (run > 0) await startMap(id, BOTS);
      const res = await page.evaluate(
        async ([secs]) => {
          const m = window.__game.match;
          m.paused = false;
          m.override = { throttle: 0, steer: 0, drift: false, fire: false };
          const thr = new Map();
          const orig = m.runner.botThink.bind(m.runner);
          m.runner.botThink = (b, dt, w) => {
            const c = orig(b, dt, w);
            thr.set(b.kart, c.throttle);
            return c;
          };
          // skip countdown
          if (m.flyover && !m.flyover.done) m.flyover.skip?.();
          for (let i = 0; i < 2000 && m.phase !== 'playing'; i++) m.update(1 / 30);
          const hist = new Map(); // kart -> [{t,x,z,thr,alive}]
          const events = [];
          const dt = 1 / 60;
          const steps = Math.round(secs / dt);
          const W = 120; // 2 s window
          const t0 = performance.now();
          let lastStep = 0;
          for (let s = 0; s < steps; s++) {
            m.update(dt);
            lastStep = s + 1;
            if (m.phase !== 'playing') break;
            for (const k of m.karts) {
              if (k === m.player) continue;
              let h = hist.get(k);
              if (!h) hist.set(k, (h = []));
              h.push({ x: k.pos.x, z: k.pos.z, thr: thr.get(k) ?? 0, alive: k.alive && k.spinTime <= 0 });
              if (h.length > W) h.shift();
              if (h.length === W && !k.__stuckCool) {
                if (h.every((p) => p.alive)) {
                  const thrFrac = h.filter((p) => p.thr > 0).length / W;
                  let maxD = 0;
                  for (const p of h) maxD = Math.max(maxD, Math.hypot(p.x - h[0].x, p.z - h[0].z));
                  if (maxD < 1.5 && thrFrac > 0.5) {
                    let kd = 99;
                    for (const o of m.karts) if (o !== k && o.alive) kd = Math.min(kd, Math.hypot(o.pos.x - k.pos.x, o.pos.z - k.pos.z));
                    events.push({ t: s * dt, x: k.pos.x, z: k.pos.z, name: k.name ?? '?', kd, spd: k.speed });
                    k.__stuckCool = 180;
                  }
                }
              }
              if (k.__stuckCool) k.__stuckCool--;
            }
          }
          return { events, ms: performance.now() - t0, simSecs: lastStep * dt };
        },
        [SECS],
      );
      // classify: wedged on geometry (touching a collider / wall) vs kart pile-up vs open ground (AI dithering)
      for (const e of res.events) {
        let d = Math.min(data.half - Math.abs(e.x), data.half - Math.abs(e.z));
        for (const B of data.boxes) {
          const qx = Math.min(Math.max(e.x, B.minX), B.maxX), qz = Math.min(Math.max(e.z, B.minZ), B.maxZ);
          d = Math.min(d, Math.hypot(e.x - qx, e.z - qz));
        }
        e.clear = d;
        e.cls = d < R + 0.35 ? 'geometry' : e.kd < 2.8 ? 'kart-pileup' : 'open';
      }
      console.log(`  run ${run}: ${res.events.length} stuck events (${res.simSecs.toFixed(0)} sim s, ${(res.ms / 1000).toFixed(0)} s wall) ` + res.events.map((e) => `[${e.cls} (${f1(e.x)},${f1(e.z)}) clear=${f1(e.clear)} kd=${f1(e.kd)}]`).join(' '));
      stuck.push(...res.events);
    }
    const cl = cluster(stuck.map((e) => ({ x: e.x, z: e.z })), 4).sort((a, b) => b.n - a.n);
    report[id].stuck = { events: stuck.length, hotspots: cl };
    const byCls = {};
    for (const e of stuck) byCls[e.cls] = (byCls[e.cls] ?? 0) + 1;
    report[id].stuck.byClass = byCls;
    console.log(`  STUCK total ${stuck.length} over ${RUNS * 11} karts x ${SECS}s  ${JSON.stringify(byCls)}`);
    for (const c of cl) console.log(`   hotspot @(${f1(c.x)}, ${f1(c.z)}) x${c.n}`);
  }

  if (flag('--escape')) {
    // Escape test (AI independent): park the player kart against every collider face / corner at several angles,
    // ram it in for 0.6 s, then try to get out like a player would (reverse + full lock either way, then drive off).
    // A spot where every attempt leaves the kart within 1.5 m of where it started is a trap.
    const res = await page.evaluate(() => {
      const m = window.__game.match;
      const P = m.player;
      const A = m.arena;
      const R = 1.05;
      const h = 1 / 120;
      const run = (c, secs) => { for (let t = 0; t < secs; t += h) P.update(h, c, A.boxes, A.half); };
      const free = (x, z) => {
        if (Math.abs(x) > A.half - R || Math.abs(z) > A.half - R) return false;
        for (const B of A.boxes) {
          const qx = Math.min(Math.max(x, B.minX), B.maxX), qz = Math.min(Math.max(z, B.minZ), B.maxZ);
          if (Math.hypot(x - qx, z - qz) < R + 0.05) return false;
        }
        return true;
      };
      const starts = [];
      const add = (x, z, tx, tz) => { if (free(x, z)) starts.push([x, z, Math.atan2(tx - x, tz - z)]); };
      const off = R + 0.4;
      for (const B of A.boxes) {
        const cx = (B.minX + B.maxX) / 2, cz = (B.minZ + B.maxZ) / 2;
        for (let x = B.minX; x <= B.maxX + 0.01; x += 1.5) { add(x, B.minZ - off, x, cz); add(x, B.maxZ + off, x, cz); }
        for (let z = B.minZ; z <= B.maxZ + 0.01; z += 1.5) { add(B.minX - off, z, cx, z); add(B.maxX + off, z, cx, z); }
        for (const [x, z] of [[B.minX, B.minZ], [B.maxX, B.minZ], [B.minX, B.maxZ], [B.maxX, B.maxZ]]) add(x + Math.sign(x - cx) * off * 0.75, z + Math.sign(z - cz) * off * 0.75, cx, cz);
      }
      const W = A.half - off;
      for (let t = -W; t <= W; t += 4) { add(t, W, t, A.half); add(t, -W, t, -A.half); add(W, t, A.half, t); add(-W, t, -A.half, t); }
      const traps = [];
      let tried = 0;
      P.alive = true;
      for (const [x, z, yaw0] of starts)
        for (const dy of [-0.8, 0, 0.8]) {
          tried++;
          let ok = false;
          for (const st of [1, -1]) {
            P.spawn(x, z, yaw0 + dy);
            P.invulnTime = 0;
            run({ throttle: 1, steer: 0, drift: false, fire: false }, 0.6);
            const sx = P.pos.x, sz = P.pos.z;
            run({ throttle: -1, steer: st, drift: false, fire: false }, 1.2);
            run({ throttle: 1, steer: -st, drift: false, fire: false }, 1.0);
            if (Math.hypot(P.pos.x - sx, P.pos.z - sz) > 2.5) { ok = true; break; }
          }
          if (!ok) traps.push({ x, z, yaw: yaw0 + dy, endX: P.pos.x, endZ: P.pos.z });
        }
      return { tried, traps };
    });
    const cl = cluster(res.traps.map((t) => ({ x: t.x, z: t.z })), 3);
    report[id].escape = { tried: res.tried, traps: res.traps.length, spots: cl };
    console.log(`  ESCAPE: ${res.traps.length} traps / ${res.tried} trials`);
    for (const c of cl) console.log(`   trap @(${f1(c.x)}, ${f1(c.z)}) x${c.n}`);
  }

  if (flag('--shots')) {
    await page.evaluate(async () => {
      const THREE = await import('/dev/qa-three.ts');
      const m = window.__game.match;
      const g = new THREE.Group();
      const red = new THREE.LineBasicMaterial({ color: 0xff0000, depthTest: false });
      for (const b of m.arena.boxes) {
        const l = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b.maxX - b.minX, 2.5, b.maxZ - b.minZ)), red);
        l.position.set((b.minX + b.maxX) / 2, 1.25, (b.minZ + b.maxZ) / 2);
        l.renderOrder = 999;
        g.add(l);
      }
      const h = m.arena.half;
      const wall = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2 * h, 2.5, 2 * h)), new THREE.LineBasicMaterial({ color: 0xff00ff, depthTest: false }));
      wall.position.y = 1.25;
      g.add(wall);
      for (const s of m.arena.spawns) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.4, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00ff66, depthTest: false }));
        c.position.set(s.x, 3, s.z);
        c.rotation.y = s.yaw;
        c.renderOrder = 999;
        g.add(c);
      }
      m.scene.add(g);
      window.__qaDebug = g;
      document.getElementById('ui').style.visibility = 'hidden';
    });
    const shot = async (name, pos, target, debug) => {
      await page.evaluate(
        ([pos, target, debug]) => {
          const m = window.__game.match;
          const cam = m.chase.camera;
          window.__qaDebug.visible = debug;
          cam.position.set(...pos);
          cam.lookAt(...target);
          cam.updateMatrixWorld();
          window.__game.look.render(1 / 60);
        },
        [pos, target, debug],
      );
      await page.screenshot({ path: `/home/honours/smash-screenshots/step24-map-${id}-${name}.png`, timeout: 180000 }).catch((e) => logs.push('shot ' + e.message));
    };
    const h = data.half;
    await shot(`top-${TAG}`, [0, h * 2.35, 0.01], [0, 0, 0], true);
    // in-game: chase camera behind player after a few frames
    await page.evaluate(() => {
      const m = window.__game.match;
      window.__qaDebug.visible = false;
      document.getElementById('ui').style.visibility = '';
      m.paused = false;
      m.override = { throttle: 1, steer: 0.2, drift: false, fire: false };
      if (m.flyover && !m.flyover.done) m.flyover.skip?.();
      for (let i = 0; i < 2000 && m.phase !== 'playing'; i++) m.update(1 / 30);
      for (let i = 0; i < 90; i++) m.update(1 / 30);
      window.__game.look.render(1 / 60);
    });
    await page.screenshot({ path: `/home/honours/smash-screenshots/step24-map-${id}-game.png`, timeout: 180000 }).catch((e) => logs.push('shot ' + e.message));
  }
}
fs.writeFileSync(`/tmp/claude-1000/s/336681683578/scratchpad/qa-maps-${TAG}.json`, JSON.stringify(report, null, 1));
console.log(logs.join('\n'));
await browser.close();
