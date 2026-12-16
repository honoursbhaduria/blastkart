// QA gameplay soak: simulates a full solo match on every map in MAPS with the player driven by a bot brain.
// usage: node dev/qa-soak.mjs [mapId ...]   (server on 127.0.0.1:5177). Env QA_SECONDS (default 180).
import { chromium } from 'playwright';
import fs from 'node:fs';

const SECONDS = +(process.env.QA_SECONDS || 180);
const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});

async function openPage() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message} ${String(e.stack).split('\n').slice(0, 3).join(' | ')}`));
  page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
  await page.goto('http://127.0.0.1:5177/');
  await page.waitForTimeout(6000);
  return { page, logs };
}

let mapIds = process.argv.slice(2);
if (!mapIds.length) {
  const { page } = await openPage();
  mapIds = await page.evaluate(async () => (await import('/src/game/maps/index.ts')).MAPS.map((m) => m.id));
  await page.close();
}
console.error('maps', mapIds);

const results = {};
for (const id of mapIds) {
  const { page, logs } = await openPage();
  await page.evaluate((id) => window.__game.start('solo', { map: id, bots: 7, quality: 'low', name: 'QA-Pilot', duration: 180, difficulty: 1 }), id);
  await page.waitForTimeout(4000);
  // static checks + setup
  const stat = await page.evaluate(async () => {
    const { BotBrain } = await import('/src/game/bot.ts');
    const { KART_RADIUS } = await import('/src/game/kart.ts');
    const m = window.__game.match;
    const A = m.arena;
    const inBox = (x, z, pad) => A.boxes.find((b) => x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad);
    const out = { mapId: m.o?.map?.id, half: A.half, boxes: A.boxes.length, spawns: A.spawns.length, pickups: m.weapons.pickups.length, issues: [] };
    A.spawns.forEach((s, i) => {
      const b = inBox(s.x, s.z, KART_RADIUS);
      if (b) out.issues.push(`spawn#${i} (${s.x.toFixed(1)},${s.z.toFixed(1)}) overlaps box ${JSON.stringify(b)}`);
      if (Math.abs(s.x) > A.half - KART_RADIUS || Math.abs(s.z) > A.half - KART_RADIUS) out.issues.push(`spawn#${i} (${s.x},${s.z}) outside half-R`);
      if (!Number.isFinite(s.yaw)) out.issues.push(`spawn#${i} bad yaw`);
      // facing straight into a box within 4m?
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
      for (let t = 1; t <= 4; t += 0.5) if (inBox(s.x + fx * t, s.z + fz * t, 0.3)) { out.issues.push(`spawn#${i} faces a box ${t}m ahead`); break; }
      A.spawns.forEach((o, j) => { if (j > i && Math.hypot(o.x - s.x, o.z - s.z) < 2.2) out.issues.push(`spawn#${i} and #${j} overlap (${Math.hypot(o.x - s.x, o.z - s.z).toFixed(2)}m)`); });
    });
    if (A.spawns.length < 12) out.issues.push(`only ${A.spawns.length} spawns (<12)`);
    m.weapons.pickups.forEach((p, i) => {
      const b = inBox(p.pos.x, p.pos.z, KART_RADIUS * 0.5);
      if (b) out.issues.push(`pickup#${i} (${p.pos.x},${p.pos.z}) inside/too close to box ${JSON.stringify(b)}`);
      if (Math.abs(p.pos.x) > A.half - 1.5 || Math.abs(p.pos.z) > A.half - 1.5) out.issues.push(`pickup#${i} (${p.pos.x},${p.pos.z}) at/outside wall`);
    });
    A.boxes.forEach((b, i) => {
      if (!(b.maxX > b.minX && b.maxZ > b.minZ)) out.issues.push(`box#${i} degenerate ${JSON.stringify(b)}`);
    });
    // drive the player with a bot brain
    window.__qaBrain = new BotBrain(m.player, 1);
    for (const b of [...m.brains, window.__qaBrain]) { const t = b.think.bind(b); b.think = (dt, w) => (b.__last = t(dt, w)); }
    window.__qa = { pickedBy: new Array(m.weapons.pickups.length).fill(0), stuck: [], oob: [], inbox: [], nan: [], hud: [], perf: [], spawnsUsed: [], maxStep: 0, tSum: 0, n: 0, last: new Map(), kills: 0, fires: {}, items: {} };
    const Q = window.__qa;
    const onFire = m.weapons.onFire;
    m.weapons.onFire = (k, item, pos) => { Q.fires[item] = (Q.fires[item] || 0) + 1; onFire?.(k, item, pos); };
    const onPickup = m.weapons.onPickup;
    m.weapons.onPickup = (k, item) => { Q.items[item] = (Q.items[item] || 0) + 1; onPickup?.(k, item); };
    const onRespawn = m.weapons.onRespawn;
    m.weapons.onRespawn = (k) => {
      const b = inBox(k.pos.x, k.pos.z, KART_RADIUS * 0.9);
      Q.spawnsUsed.push([k.name, +k.pos.x.toFixed(1), +k.pos.z.toFixed(1), !!b]);
      onRespawn?.(k);
    };
    return out;
  });
  // run the match in chunks
  const total = Math.round((SECONDS + 4.2) * 60);
  const CH = 600;
  for (let f = 0; f < total; f += CH) {
    const r = await page.evaluate(([n, f0]) => {
      const m = window.__game.match;
      if (!m) return 'nomatch';
      const Q = window.__qa;
      const A = m.arena;
      const R = 1.05;
      for (let i = 0; i < n; i++) {
        if (m.phase === 'ended') return 'ended';
        const frame = f0 + i;
        m.override = m.phase === 'playing' ? window.__qaBrain.think(1 / 60, m.botWorld) : null;
        const t0 = performance.now();
        m.update(1 / 60);
        const dtMs = performance.now() - t0;
        Q.tSum += dtMs; Q.n++;
        if (dtMs > Q.maxStep) Q.maxStep = dtMs;
        if (dtMs > 40) Q.perf.push([frame, +dtMs.toFixed(1)]);
        if (frame % 6) continue;
        const time = +(frame / 60).toFixed(1);
        for (const k of m.karts) {
          const vals = [k.pos.x, k.pos.y, k.pos.z, k.vel.x, k.vel.y, k.yaw, k.hp];
          if (vals.some((v) => !Number.isFinite(v))) Q.nan.push([time, k.name, vals.map(String)]);
          if (!k.alive) { Q.last.delete(k); continue; }
          if (Math.abs(k.pos.x) > A.half - R + 0.01 || Math.abs(k.pos.z) > A.half - R + 0.01) Q.oob.push([time, k.name, +k.pos.x.toFixed(2), +k.pos.z.toFixed(2)]);
          const b = A.boxes.find((b) => k.pos.x > b.minX + 0.05 && k.pos.x < b.maxX - 0.05 && k.pos.z > b.minZ + 0.05 && k.pos.z < b.maxZ - 0.05);
          if (b) Q.inbox.push([time, k.name, +k.pos.x.toFixed(2), +k.pos.z.toFixed(2), JSON.stringify(b)]);
          // stuck: moved < 1.5 m over 3 s while playing
          if (m.phase !== 'playing') continue;
          let L = Q.last.get(k);
          if (!L) { L = { t: time, x: k.pos.x, z: k.pos.z, reported: false }; Q.last.set(k, L); }
          if (time - L.t >= 3) {
            const d = Math.hypot(k.pos.x - L.x, k.pos.z - L.z);
            if (d < 1.5) { const br = [...m.brains, window.__qaBrain].find((b) => b.kart === k); const c = br?.__last; Q.stuck.push([time, k.name, +k.pos.x.toFixed(1), +k.pos.z.toFixed(1), +d.toFixed(2), k.isBot ? 'bot' : 'player', br?.state, br?.target?.name ?? '-', c ? `t${c.throttle}s${(+c.steer).toFixed(2)}${c.drift ? 'D' : ''}${c.fire ? 'F' : ''}` : '-', `spin${k.spinTime.toFixed(2)} hp${k.hp} it:${k.item}x${k.ammo} yaw${(k.yaw % 6.283).toFixed(2)} v${k.speed.toFixed(1)} stuckN${br?.stuckCount} bk${br?.backups}`]); }
            L.t = time; L.x = k.pos.x; L.z = k.pos.z;
          }
        }
        // pickups consumed
        m.weapons.pickups.forEach((p, i) => { if (!p.active && p.timer > 0 && !p._qa) { Q.pickedBy[i]++; p._qa = true; } if (p.active) p._qa = false; });
        // HUD consistency every 2s
        if (frame % 120 === 0 && m.phase === 'playing') {
          const tTxt = document.querySelector('.bk-timer .t')?.textContent;
          const ts = Math.max(0, Math.ceil(m.timeLeft));
          const want = `${Math.floor(ts / 60)}:${String(ts % 60).padStart(2, '0')}`;
          if (tTxt !== want) Q.hud.push([time, 'timer', tTxt, want]);
          const hpTxt = document.querySelector('.bk-hp .v')?.textContent;
          if (m.player.alive && Math.abs(+hpTxt - Math.max(0, m.player.hp)) > 3) Q.hud.push([time, 'hp', hpTxt, m.player.hp]);
          const ptsTxt = document.querySelector('.bk-board .hd .you')?.textContent;
          if (+ptsTxt !== m.player.score) { if (Q.ptsBad) Q.hud.push([time, 'pts', ptsTxt, m.player.score]); Q.ptsBad = true; } else Q.ptsBad = false; // count-up tween: flag only if it persists 2s
          const rows = [...document.querySelectorAll('.bk-board .r')].map((r) => [r.querySelector('.n').textContent, r.querySelector('.s').textContent, r.querySelector('.k').textContent]);
          for (const [nm, s, kk] of rows) {
            const k = m.karts.find((k) => k.name === nm);
            if (!k) Q.hud.push([time, 'board-name', nm]);
            else if (+s !== k.score || parseInt(kk) !== k.kills) Q.hud.push([time, 'board', nm, s, kk, k.score, k.kills]);
          }
          const kmh = document.querySelector('.bk-speed .kmh .num')?.textContent;
          if (Math.abs(+kmh - Math.round(m.player.speed * 3.6)) > 2) Q.hud.push([time, 'kmh', kmh, m.player.speed]);
          if (!m.player.alive && +kmh !== 0) Q.hud.push([time, 'kmh-while-dead', kmh]);
          const respOn = document.querySelector('.bk-respawn')?.classList.contains('on');
          if (respOn !== !m.player.alive) Q.hud.push([time, 'respawn-overlay', respOn, m.player.alive]);
        }
      }
      return m.phase;
    }, [Math.min(CH, total - f), f]);
    if (r === 'ended' || r === 'nomatch') break;
  }
  // allow the 1.4 s results timeout to fire
  await page.waitForTimeout(3500);
  const end = await page.evaluate(() => {
    const m = window.__game.match;
    const Q = window.__qa;
    const res = document.querySelector('.bk-results');
    return {
      phase: m?.phase,
      timeLeft: m?.timeLeft,
      resultsShown: !!res,
      resultsRows: res ? res.querySelectorAll('.bk-table .tr:not(.th)').length : 0,
      hudGone: !document.querySelector('.bk-hud'),
      karts: m?.karts.map((k) => `${k.name}:${k.kills}k/${k.deaths}d/${k.score}p${k.alive ? '' : ' DEAD'}`),
      brainStats: [...m.brains, window.__qaBrain].map((b) => `${b.kart.name}: stuck${b.stuckCount} backups${b.backups} orbits${b.orbits ?? '-'}`),
      totalKills: m?.karts.reduce((a, k) => a + k.kills, 0),
      totalDeaths: m?.karts.reduce((a, k) => a + k.deaths, 0),
      pickedBy: Q.pickedBy,
      fires: Q.fires,
      items: Q.items,
      avgStepMs: +(Q.tSum / Q.n).toFixed(2),
      maxStepMs: +Q.maxStep.toFixed(1),
      spikes: Q.perf.length,
      spikeSample: Q.perf.slice(0, 10),
      stuck: Q.stuck,
      oob: Q.oob.slice(0, 20),
      oobN: Q.oob.length,
      inbox: Q.inbox.slice(0, 20),
      inboxN: Q.inbox.length,
      nan: Q.nan.slice(0, 5),
      hud: Q.hud.slice(0, 30),
      hudN: Q.hud.length,
      badRespawns: Q.spawnsUsed.filter((s) => s[3]),
      respawns: Q.spawnsUsed.length,
    };
  });
  await page.screenshot({ path: `/home/honours/smash/qa-soak-${id}-results.png`, timeout: 90000 }).catch(() => {});
  results[id] = { ...stat, ...end, logs };
  console.error('done', id, JSON.stringify({ stuck: end.stuck.length, oob: end.oobN, inbox: end.inboxN, hud: end.hudN, results: end.resultsShown, logs: logs.length }));
  fs.writeFileSync(`/tmp/claude-1000/s/336681683578/qa/soak-${id}.json`, JSON.stringify(results[id], null, 1));
  await page.close();
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
