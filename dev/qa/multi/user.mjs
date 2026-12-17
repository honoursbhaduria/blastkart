// one real user: own browser process, own storage, plays on its own. node user.mjs <idx> <runDir>
import { openPage, waitLanding, sleep } from '../lib.mjs';
import { chromium } from 'playwright';
const launch = () => chromium.launch({ executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--use-gl=angle', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required'] });
import { writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
const idx = Number(process.argv[2]);
const DIR = process.argv[3];
const N = Number(process.env.N || 8);
const NAMES = ['honours', 'Pilot486', 'Pilot998', 'Priyanshu', 'bauni', 'Racer', 'Racer', 'Nova'];
const BODIES = [0, 15, 6, 9, 2, 12, 5, 18];
const PAINTS = ['#e8402a', '#2f7fe0', '#ff2d3a', '#a14cff', '#36e08a', '#ffd21a', '#19d3ff', '#ff5aa0'];
const log = (...a) => appendFileSync(`${DIR}/u${idx}.log`, `[${new Date().toISOString().slice(11, 23)}] ${a.join(' ')}\n`);
const browser = await launch();
try {
  const p = await openPage(browser, { w: 800, h: 450 });
  await waitLanding(p, 240000);
  await p.evaluate(([n, b, c]) => { const s = JSON.parse(localStorage.getItem('bka.settings.v1') || '{}'); Object.assign(s, { name: n, body: b, paint: c, gfxPreset: 'low', gfxTier: 'low', quality: 'low' }); localStorage.setItem('bka.settings.v1', JSON.stringify(s)); }, [NAMES[idx], BODIES[idx], PAINTS[idx]]);
  await p.reload({ waitUntil: 'commit' });
  await waitLanding(p, 240000);
  log('landing up');
  // frame-time probe
  await p.evaluate(() => { let last = performance.now(); window.__ft = { max: 0, n: 0, sum: 0 }; const f = (t) => { const d = t - last; last = t; const s = window.__ft; s.max = Math.max(s.max, d); s.n++; s.sum += d; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  let code;
  if (idx === 0) {
    await p.evaluate((dur) => { window.__game.room('', { mode: 'team', map: 'proving', duration: dur }); }, Number(process.env.DUR || 720));
    await p.waitForFunction(() => window.__game.net?.roomCode && window.__game.net.room, null, { timeout: 60000 });
    code = await p.evaluate(() => window.__game.net.roomCode);
    writeFileSync(`${DIR}/code`, code);
  } else {
    while (!existsSync(`${DIR}/code`)) await sleep(300);
    code = readFileSync(`${DIR}/code`, 'utf8');
    await sleep(idx * 400);
    await p.evaluate((c) => { window.__game.room(c); }, code);
    await p.waitForFunction(() => window.__game.net?.room, null, { timeout: 60000 });
  }
  log('in room', code, 'id', await p.evaluate(() => window.__game.net.id));
  await sleep(1500);
  await p.evaluate(() => window.__game.net.setReady(true));
  if (idx === 0) {
    await p.waitForFunction((n) => (window.__game.net.room?.players.filter((x) => !x.bot).length ?? 0) >= n, N, { timeout: 180000 }).catch(() => log('not all joined'));
    await sleep(3000);
    log('roster', JSON.stringify(await p.evaluate(() => window.__game.net.room.players.map((x) => `${x.id}:${x.name}:${x.team}:${x.ready}`))));
    await p.evaluate(() => window.__game.net.startRoom());
  }
  await p.waitForFunction(() => window.__game.match && window.__game.net?.match?.phase === 'playing', null, { timeout: 240000 });
  log('match started');
  await p.screenshot({ path: `${DIR}/u${idx}-start.png` });
  let steer = 0, nextTurn = 0, shots = 0;
  const t0 = Date.now();
  for (;;) {
    const now = Date.now();
    if (now > nextTurn) { steer = Math.random() * 1.4 - 0.7; nextTurn = now + 800 + Math.random() * 1500; }
    const d = await p.evaluate(([steer]) => {
      const g = window.__game, m = g.match, n = g.net;
      if (!m) return { gone: true };
      // chase the nearest enemy; a weapon every ~3 s (crates are slow to find for scripted drivers)
      const P0 = m.player;
      let best = null, bd = 1e9;
      for (const k of m.karts) { if (k === P0 || !k.alive || (k.team !== undefined && k.team === P0.team)) continue; const dd = Math.hypot(k.pos.x - P0.pos.x, k.pos.z - P0.pos.z); if (dd < bd) { bd = dd; best = k; } }
      let st = steer;
      if (best && Math.random() > 0.15) { let diff = Math.atan2(best.pos.x - P0.pos.x, best.pos.z - P0.pos.z) - P0.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); st = Math.max(-1, Math.min(1, -diff * 2)); }
      window.__giveT = (window.__giveT ?? 0) + 1;
      if (P0.alive && !P0.item && window.__giveT % 12 === 0) { const L = ['rocket', 'blaster', 'mine', 'pulse', 'harpoon', 'lance', 'mortar', 'ram', 'carom', 'drone']; g.give(L[Math.floor(Math.random() * L.length)]); }
      m.override = { throttle: 1, steer: st, drift: Math.random() < 0.1, fire: !!best && bd < 45 };
      const P = m.player;
      const up = (k) => { const e = k.mesh.body.matrixWorld.elements; return e[5] / Math.hypot(e[4], e[5], e[6]); };
      const upR = (k) => { const e = k.mesh.root.matrixWorld.elements; return e[5] / Math.hypot(e[4], e[5], e[6]); };
      const ft = window.__ft; const fr = { max: Math.round(ft.max), avg: ft.n ? +(ft.sum / ft.n).toFixed(1) : 0 }; window.__ft = { max: 0, n: 0, sum: 0 };
      return {
        t: Date.now(), phase: m.phase, np: n?.match?.phase, ping: Math.round(n?.ping ?? -1), delay: Math.round(m.o.online?.sync?.delayMs ?? -1), fr,
        me: { id: n?.id, name: P.name, alive: P.alive, x: +P.pos.x.toFixed(2), z: +P.pos.z.toFixed(2), inv: +P.invulnTime.toFixed(2), hp: P.hp },
        dist: 0, item: P.item, k: m.karts.filter((k) => k !== P).map((k) => ({ id: k.id, name: k.name, bot: !!k.isBot, vis: k.mesh.root.visible, alive: k.alive, x: +k.pos.x.toFixed(2), z: +k.pos.z.toFixed(2), rx: +k.mesh.root.position.x.toFixed(2), rz: +k.mesh.root.position.z.toFixed(2), up: +up(k).toFixed(3), upR: +upR(k).toFixed(3), hp: k.hp, body: k.look.body })),
      };
    }, [steer]).catch((e) => ({ err: String(e).slice(0, 200) }));
    appendFileSync(`${DIR}/u${idx}.jsonl`, JSON.stringify(d) + '\n');
    if (d.gone || d.err) { log('sample', JSON.stringify(d)); break; }
    if (d.np === 'ended' || d.phase === 'ended') break;
    // one user loses the connection mid-match (socket closed under the game): it must rejoin the same seat
    if (process.env.DROP_AT && idx === 2 && !globalThis.__dropped && now - t0 > Number(process.env.DROP_AT)) {
      globalThis.__dropped = true;
      const before = await p.evaluate(() => { const n = window.__game.net; const id = n.id; n.ws.close(); return id; });
      log('socket closed under the game, id was', before);
      await sleep(6000);
      log('after drop:', JSON.stringify(await p.evaluate(() => ({ id: window.__game.net?.id, connected: window.__game.net?.connected, phase: window.__game.match?.phase, np: window.__game.net?.match?.phase }))));
    }
    if (now - t0 > 25000 && shots === 0) { shots++; await p.screenshot({ path: `${DIR}/u${idx}-mid.png` }); }
    if (now - t0 > 240000 && shots === 1) { shots++; await p.screenshot({ path: `${DIR}/u${idx}-late.png` }); }
    if (now - t0 > 840000) { log('timeout'); break; }
    await sleep(250);
  }
  log('match over');
  await p.waitForSelector('.rs3-tr', { timeout: 30000 }).catch(() => log('no results table'));
  await sleep(2500);
  const rows = await p.evaluate(() => [...document.querySelectorAll('.rs3-tr')].map((r) => ({ name: r.querySelector('.nm, .n, span:nth-child(2)')?.textContent?.trim() || r.textContent.trim().slice(0, 40), me: r.classList.contains('me'), ...r.dataset })));
  writeFileSync(`${DIR}/u${idx}-results.json`, JSON.stringify({ rows }, null, 1));
  await p.screenshot({ path: `${DIR}/u${idx}-results.png` });
  const errs = p.errs;
  writeFileSync(`${DIR}/u${idx}-errs.json`, JSON.stringify({ page: errs.page, console: errs.console.slice(0, 30) }, null, 1));
  log('done');
} catch (e) {
  log('CRASH', e.stack || e);
} finally {
  await browser.close();
}
