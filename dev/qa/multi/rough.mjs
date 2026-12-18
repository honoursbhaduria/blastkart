// One signed-in user playing ROUGH in a shared versus room, in its own browser process.
//   node dev/qa/multi/rough.mjs <idx> <runDir>
// env: QA_URL (site), ACCOUNTS (json [{token,gameId,name}]), N (users), MATCHES (default 2), DUR (match seconds)
// Each user has a play style (hunter / drifter / wall-rammer / kart-rammer / item-spam / erratic), gets weapons from
// the game's own test hook so the fight never stops, and records 4x a second what it sees of itself and of everyone
// else. User 5 refreshes the page mid-match, user 2 loses its socket; everyone plays a rematch in the same room.
import { openPage, waitLanding, sleep } from '../lib.mjs';
import { chromium } from 'playwright';
import { writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';

const idx = Number(process.argv[2]);
const DIR = process.argv[3];
const N = Number(process.env.N || 8);
const MATCHES = Number(process.env.MATCHES || 2);
const ACC = process.env.ACCOUNTS ? JSON.parse(readFileSync(process.env.ACCOUNTS, 'utf8')) : [];
const STYLES = ['hunter', 'drifter', 'hunter', 'wall', 'spam', 'rammer', 'erratic', 'driftHunter'];
const BODIES = [0, 15, 6, 9, 2, 12, 5, 18];
const PAINTS = ['#e8402a', '#2f7fe0', '#ff2d3a', '#a14cff', '#36e08a', '#ffd21a', '#19d3ff', '#ff5aa0'];
const style = STYLES[idx % STYLES.length];
const log = (...a) => appendFileSync(`${DIR}/u${idx}.log`, `[${new Date().toISOString().slice(11, 23)}] ${a.join(' ')}\n`);
const rec = (o) => appendFileSync(`${DIR}/u${idx}.jsonl`, JSON.stringify(o) + '\n');

const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'],
});

/** in-page: frame probe + the rough driver (runs every 50 ms, like a player hammering the keys) */
const install = (p) =>
  p.evaluate((style) => {
    if (!window.__ftOn) {
      window.__ftOn = true;
      let last = performance.now();
      window.__ft = { max: 0, n: 0, sum: 0, over50: 0 };
      const f = (t) => {
        const d = t - last;
        last = t;
        const s = window.__ft;
        s.max = Math.max(s.max, d);
        s.n++;
        s.sum += d;
        if (d > 50) s.over50++;
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }
    clearInterval(window.__bot);
    const B = (window.__botS = { stuckMs: 0, stuckMax: 0, unstick: 0, flip: 1, flipAt: 0, giveAt: 0, tick: 0, heading: Math.random() * 6.28, stuckEvents: 0 });
    const ALL = ['rocket', 'blaster', 'mine', 'pulse', 'shield', 'nitro', 'harpoon', 'slick', 'lance', 'mortar', 'ram', 'carom', 'drone', 'emp', 'magnet'];
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    window.__bot = setInterval(() => {
      const g = window.__game, m = g?.match;
      if (!m || m.phase !== 'playing') return;
      const P = m.player, now = performance.now();
      B.tick++;
      let enemy = null, ed = 1e9, any = null, ad = 1e9;
      for (const k of m.karts) {
        if (k === P || !k.alive) continue;
        const d = Math.hypot(k.pos.x - P.pos.x, k.pos.z - P.pos.z);
        if (d < ad) { ad = d; any = k; }
        if (k.team !== undefined && k.team === P.team) continue;
        if (d < ed) { ed = d; enemy = k; }
      }
      const aim = (k) => (k ? wrap(Math.atan2(k.pos.x - P.pos.x, k.pos.z - P.pos.z) - P.yaw) : 0);
      // Capture the Core: most players play the objective (enemy core, then home), like people do
      const cores = m.runner?.mode?.cores;
      let goal = null;
      if (cores && style !== 'drifter' && style !== 'erratic') {
        const mineCarried = cores.find((c) => c.carrier === P);
        const theirs = cores.find((c) => c.team !== P.team);
        const ours = cores.find((c) => c.team === P.team);
        if (mineCarried && ours) goal = { pos: ours.base };
        else if (ours && ours.state === 'dropped' && style === 'rammer') goal = { pos: ours.pos };
        else if (theirs && theirs.carrier == null) goal = { pos: theirs.pos };
        else if (theirs?.carrier && theirs.carrier.team === P.team) goal = { pos: theirs.carrier.pos }; // escort
      }
      const sp = Math.hypot(P.vel.x, P.vel.y);
      let c = { throttle: 1, steer: 0, drift: false, fire: false };
      if (now > B.flipAt) { B.flip = Math.random() < 0.5 ? -1 : 1; B.flipAt = now + (style === 'erratic' ? 120 + Math.random() * 250 : 1200 + Math.random() * 1800); if (style === 'wall') B.heading = Math.random() * 6.28; }
      if (style === 'hunter' || style === 'spam' || style === 'driftHunter') {
        const d = aim(enemy);
        c.steer = Math.max(-1, Math.min(1, -d * 2.2));
        c.fire = !!enemy && ed < 55 && Math.abs(d) < 0.6;
        c.drift = (style === 'driftHunter' ? Math.abs(d) > 0.35 : Math.abs(d) > 0.9) && sp > 9;
        if (style === 'spam') c.fire = B.tick % 2 === 0; // hammering the fire key
      } else if (style === 'drifter') {
        c.steer = B.flip;
        c.drift = true;
        c.fire = true;
      } else if (style === 'rammer') {
        c.steer = Math.max(-1, Math.min(1, -aim(any) * 2.5));
        c.fire = true;
      } else if (style === 'wall') {
        c.steer = Math.max(-1, Math.min(1, -wrap(B.heading - P.yaw) * 2));
        c.fire = B.tick % 6 < 3;
      } else {
        c.steer = B.flip * Math.random();
        c.drift = Math.random() < 0.5;
        c.fire = Math.random() < 0.7;
        if (Math.random() < 0.08) c.throttle = -1;
      }
      // stuck against something: count it, then back out like a player would
      if (P.alive && sp < 0.8 && now > B.unstick) {
        B.stuckMs += 50;
        B.stuckMax = Math.max(B.stuckMax, B.stuckMs);
        if (B.stuckMs > 900) { B.unstick = now + 700; B.stuckMs = 0; B.stuckEvents++; B.heading = Math.random() * 6.28; }
      } else if (sp >= 0.8) B.stuckMs = 0;
      if (goal && now >= B.unstick) { const d = aim(goal); c.steer = Math.max(-1, Math.min(1, -d * 2.2)); c.drift = false; c.throttle = 1; c.fire = !!enemy && ed < 40; }
      if (now < B.unstick) { c.throttle = -1; c.steer = B.flip; c.drift = false; }
      m.override = c;
      if (P.alive && !P.item && now > B.giveAt) {
        B.giveAt = now + (style === 'spam' ? 500 : 1400);
        g.give(ALL[Math.floor(Math.random() * ALL.length)]);
      }
    }, 50);
  }, style);

const sample = (p) =>
  p.evaluate(() => {
    const g = window.__game, m = g?.match, n = g?.net;
    if (!m) return { t: Date.now(), nomatch: true, np: n?.match?.phase ?? null, connected: !!n?.connected, res: !!document.querySelector('.rs3-tr') };
    const P = m.player;
    const upB = (k) => { const e = k.mesh.body.matrixWorld.elements; return +(e[5] / Math.hypot(e[4], e[5], e[6])).toFixed(3); };
    const ft = window.__ft ?? { max: 0, n: 0, sum: 0, over50: 0 };
    const fr = { max: Math.round(ft.max), avg: ft.n ? +(ft.sum / ft.n).toFixed(1) : 0, n: ft.n, over50: ft.over50 };
    window.__ft = { max: 0, n: 0, sum: 0, over50: 0 };
    const B = window.__botS ?? {};
    const fin = (v) => Number.isFinite(v);
    return {
      t: Date.now(), phase: m.phase, np: n?.match?.phase ?? null, connected: !!n?.connected, ping: Math.round(n?.ping ?? -1), delay: Math.round(m.o.online?.sync?.delayMs ?? -1), fr,
      heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1, half: m.arena?.half ?? 0, timeLeft: Math.round(m.timeLeft),
      teams: m.runner?.mode?.teamScore?.slice?.() ?? null,
      crates: m.weapons?.pickups?.map((c) => (c.active ? '1' : '0')).join('') ?? null,
      cores: m.runner?.mode?.cores?.map((c) => ({ team: c.team, state: c.state, carrier: c.carrier ? c.carrier.id : null, x: +c.pos.x.toFixed(1), z: +c.pos.z.toFixed(1) })) ?? null, stuckMax: B.stuckMax ?? 0, stuckEvents: B.stuckEvents ?? 0, res: !!document.querySelector('.rs3-tr'),
      me: { id: n?.id, name: P.name, team: P.team, alive: P.alive, x: +P.pos.x.toFixed(2), z: +P.pos.z.toFixed(2), y: +P.pos.y.toFixed(2), ok: fin(P.pos.x) && fin(P.pos.z) && fin(P.yaw) && fin(P.vel.x), inv: +P.invulnTime.toFixed(2), hp: Math.round(P.hp), sp: +Math.hypot(P.vel.x, P.vel.y).toFixed(1), drift: P.drifting, item: P.item, kills: P.kills, deaths: P.deaths, score: P.score, up: upB(P), body: P.look.body },
      k: m.karts.filter((k) => k !== P).map((k) => ({ id: k.id, name: k.name, bot: !!k.isBot, team: k.team, vis: k.mesh.root.visible, alive: k.alive, x: +k.pos.x.toFixed(2), z: +k.pos.z.toFixed(2), ok: fin(k.pos.x) && fin(k.pos.z) && fin(k.yaw), up: upB(k), hp: Math.round(k.hp), drift: k.drifting, kills: k.kills, deaths: k.deaths, score: k.score, body: k.look.body })),
    };
  }).catch((e) => ({ t: Date.now(), err: String(e).slice(0, 160) }));

try {
  const p = await openPage(browser, { w: 800, h: 450 });
  await waitLanding(p, 240000);
  await p.evaluate(([acct, b, c]) => {
    const s = JSON.parse(localStorage.getItem('bka.settings.v1') || '{}');
    Object.assign(s, { name: acct?.name ?? 'Guest', body: b, paint: c, gfxPreset: 'low', gfxTier: 'low', quality: 'low' });
    localStorage.setItem('bka.settings.v1', JSON.stringify(s));
    if (acct) localStorage.setItem('bka.account.v1', JSON.stringify({ token: acct.token, gameId: acct.gameId, name: acct.name, email: null, emailVerified: false, hasPassword: false }));
  }, [ACC[idx] ?? null, BODIES[idx], PAINTS[idx]]);
  await p.reload({ waitUntil: 'commit' });
  await waitLanding(p, 240000);
  log('landing up; signed in as', await p.evaluate(() => JSON.parse(localStorage.getItem('bka.account.v1') || 'null')?.name ?? '(guest)'), 'style', style);

  const QUICK = process.env.MODE === 'quick';
  let code;
  if (QUICK) {
    // quick play: everyone presses Play within the same few seconds (the server seats 8, bots fill after its wait)
    writeFileSync(`${DIR}/ready${idx}`, '1');
    for (;;) { let n = 0; for (let i = 0; i < N; i++) if (existsSync(`${DIR}/ready${i}`)) n++; if (n >= N) break; await sleep(300); }
    await p.evaluate(() => { window.__game.start('online'); });
    await p.waitForFunction(() => window.__game.match && window.__game.net?.connected, null, { timeout: 120000 });
    code = await p.evaluate(() => window.__game.net.roomCode);
    log('quick play: in room', code, 'id', await p.evaluate(() => window.__game.net.id), 'karts', await p.evaluate(() => window.__game.match.karts.map((k) => `${k.id}:${k.name}${k.isBot ? '(bot)' : ''}`).join(' ')));
  } else if (idx === 0) {
    await p.evaluate(([dur, vsMode]) => { window.__game.room('', { mode: vsMode, map: 'proving', duration: dur }); }, [Number(process.env.DUR || 720), process.env.VS_MODE || 'team']);
    await p.waitForFunction(() => window.__game.net?.roomCode && window.__game.net.room, null, { timeout: 90000 });
    code = await p.evaluate(() => window.__game.net.roomCode);
    writeFileSync(`${DIR}/code`, code);
  } else {
    while (!existsSync(`${DIR}/code`)) await sleep(300);
    code = readFileSync(`${DIR}/code`, 'utf8');
    await sleep(idx * 500);
    await p.evaluate((c) => { window.__game.room(c); }, code);
    await p.waitForFunction(() => window.__game.net?.room, null, { timeout: 90000 });
  }
  if (!QUICK) log('in room', code, 'id', await p.evaluate(() => window.__game.net.id), 'server name', await p.evaluate(() => window.__game.net.room.players.find((x) => x.id === window.__game.net.id)?.name));

  let previousRound = -1;
  for (let round = 1; round <= MATCHES; round++) {
    if (!QUICK) {
      // ---- lobby: round 1 nobody readies (everyone-ready auto-starts the room before the rest arrive): the host
      // waits for all N and starts; later rounds everyone readies up like players do after "Back to lobby"
      await p.waitForFunction(() => { const ph = window.__game.net?.match?.phase; return ph === 'lobby' || ph === 'countdown' || ph === 'playing'; }, null, { timeout: 120000 }).catch(() => log('lobby wait timed out'));
      await sleep(1200);
      if (round > 1) await p.evaluate(() => window.__game.net?.match?.phase === 'lobby' && window.__game.net.setReady(true));
      if (idx === 0 && round === 1) {
        await p.waitForFunction((n) => { const r = window.__game.net.room; return r && r.players.filter((x) => !x.bot).length >= n && window.__game.net.match?.phase === 'lobby'; }, N, { timeout: 180000 }).catch(() => log('not all in the lobby'));
        await sleep(3000);
        log(`round ${round} roster`, JSON.stringify(await p.evaluate(() => window.__game.net.room.players.map((x) => `${x.id}:${x.name}:${x.team}:${x.ready ? 'R' : '-'}`))));
        await p.evaluate(() => window.__game.net.startRoom());
      }
    }
    await p.waitForFunction((previous) => {
      const g = window.__game;
      return g.match && g.match.phase !== 'ended' && g.net?.match?.phase === 'playing' &&
        g.net.match.round > previous && !document.querySelector('.rs3-tr');
    }, previousRound, { timeout: round === 1 ? 300000 : 120000 }); // round 1: the host waits up to 180 s for every joiner
    previousRound = await p.evaluate(() => window.__game.net.match.round);
    log(`round ${round}: match started (server round ${previousRound})`);
    await install(p);
    const t0 = Date.now();
    let shots = 0, reloaded = false, dropped = false, outSince = 0, rejoinTries = 0;
    for (;;) {
      const now = Date.now(), el = now - t0;
      const d = await sample(p);
      d.round = round;
      rec(d);
      if (d.err) { log('sample error', d.err); await sleep(1000); if (el > 900000) break; continue; }
      if (d.res || d.np === 'ended' || d.np === 'results' || d.phase === 'ended') { if (!d.nomatch || d.res) break; }
      // out of the match while the room still plays (connection lost / after a refresh): rejoin by code, like a player would
      if (d.nomatch && !d.res) {
        if (!outSince) outSince = now;
        if (now - outSince > 3000 && rejoinTries < 3) {
          rejoinTries++;
          outSince = now;
          log('not in the match: rejoining by code, try', rejoinTries);
          await p.evaluate(([c, q]) => { if (q) window.__game.start('online'); else window.__game.room(c); }, [code, QUICK]).catch(() => {});
          await p.waitForFunction(() => window.__game.match, null, { timeout: 60000 }).catch(() => log('rejoin: no match'));
          log('after rejoin', JSON.stringify(await p.evaluate(() => ({ id: window.__game.net?.id, phase: window.__game.match?.phase, np: window.__game.net?.match?.phase }))));
          await install(p).catch(() => {});
        }
      } else outSince = 0;
      // a player who logs off for good mid-match (closes the game): their row must stay on everyone's results
      if (round === 1 && process.env.LEAVE_AT && idx === 3 && el > Number(process.env.LEAVE_AT)) {
        const last = await sample(p);
        writeFileSync(`${DIR}/u${idx}-left.json`, JSON.stringify({ id: last.me?.id, name: last.me?.name, kills: last.me?.kills, deaths: last.me?.deaths, score: last.me?.score }));
        log('LEFT the match for good', JSON.stringify(last.me));
        await p.close();
        throw new Error('left on purpose');
      }
      if (round === 1 && idx === 5 && !reloaded && el > 50000) {
        reloaded = true;
        log('REFRESH: reloading the page mid-match, id was', d.me?.id);
        await p.reload({ waitUntil: 'commit' });
        await waitLanding(p, 240000).catch(() => log('landing after reload timed out'));
        await p.evaluate(([c, q]) => { if (q) window.__game.start('online'); else window.__game.room(c); }, [code, QUICK]);
        await p.waitForFunction(() => window.__game.match && window.__game.net?.connected, null, { timeout: 90000 }).catch(() => log('reload: not back in a match'));
        log('after refresh', JSON.stringify(await p.evaluate(() => ({ id: window.__game.net?.id, phase: window.__game.match?.phase, np: window.__game.net?.match?.phase, score: window.__game.match?.player.score }))));
        await install(p).catch(() => {});
      }
      if (round === 1 && idx === 2 && !dropped && el > 80000) {
        dropped = true;
        log('DROP: socket closed under the game, id was', d.me?.id);
        await p.evaluate(() => window.__game.net.ws.close());
        await sleep(7000);
        log('after drop', JSON.stringify(await p.evaluate(() => ({ id: window.__game.net?.id, connected: window.__game.net?.connected, phase: window.__game.match?.phase ?? null, np: window.__game.net?.match?.phase ?? null, results: !!document.querySelector('.rs3-tr') }))));
      }
      if (idx % 4 === 0 && el > 15000 + shots * 25000 && shots < 12) { shots++; await p.screenshot({ path: `${DIR}/u${idx}-r${round}-shot${shots}.png` }).catch(() => {}); }
      if (el > 900000) { log('round timeout'); break; }
      await sleep(250);
    }
    log(`round ${round}: over`);
    await p.waitForSelector('.rs3-tr', { timeout: 30000 }).catch(() => log('no results table'));
    await sleep(3000);
    const rows = await p.evaluate(() => [...document.querySelectorAll('.rs3-tr')].filter((r) => r.dataset.pos).map((r) => ({ name: (r.querySelector('.nm')?.textContent ?? '').replace(/\s+/g, ' ').trim(), me: r.classList.contains('me'), ...r.dataset }))).catch(() => []);
    const head = await p.evaluate(() => ({ outcome: document.querySelector('.rs3 h1, .rs3-out, .rs3-title')?.textContent?.trim() ?? '', text: (document.querySelector('.rs3')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 400) })).catch(() => ({}));
    writeFileSync(`${DIR}/u${idx}-r${round}-results.json`, JSON.stringify({ rows, head }, null, 1));
    await p.screenshot({ path: `${DIR}/u${idx}-r${round}-results.png` }).catch(() => {});
    if (round < MATCHES) {
      // rematch: "Back to lobby" on the results screen, like every player does
      const ok = await p.click('[data-a="again"]', { timeout: 15000 }).then(() => true).catch(() => false);
      log('back to lobby clicked:', ok);
      if (!ok) throw new Error('Back to lobby was blocked');
      await p.waitForSelector('.rs3-tr', { state: 'detached', timeout: 15000 });
    }
  }
  writeFileSync(`${DIR}/u${idx}-errs.json`, JSON.stringify({ page: p.errs.page, console: p.errs.console.slice(0, 40), failed: p.errs.failed.slice(0, 20) }, null, 1));
  log('done');
} catch (e) {
  if (String(e).includes('left on purpose')) log('done (left on purpose)');
  else log('CRASH', e.stack || e);
} finally {
  await browser.close();
}
