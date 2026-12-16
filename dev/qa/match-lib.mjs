// Drive one solo match end-to-end through window.__game.
import { check, shot, overlaps, sleep, checkErrors } from './lib.mjs';

export const VERSUS = ['team', 'flag'];

/** fast-forward the sim `sec` seconds (no render) with controls fn(t) and collect health stats */
export async function ff(page, sec, ctrl = 'drive') {
  return page.evaluate(({ sec, ctrl }) => {
    const g = window.__game, m = g.match;
    if (!m) return { err: 'no match' };
    m.paused = false;
    const P = m.player;
    const st = { nan: [], fell: [], oob: [], maxSpeed: 0, dist: 0, fired: 0, deaths0: P.deaths, kills0: P.kills, pickups: 0, stuckMax: 0, items: new Set() };
    let lastX = P.pos.x, lastZ = P.pos.z, stuck = 0;
    const steps = Math.round(sec * 30);
    const half = m.arena.half ?? 200;
    for (let i = 0; i < steps; i++) {
      const t = i / 30;
      if (ctrl === 'drive') m.override = { throttle: (t % 6) < 5 ? 1 : -1, steer: Math.sin(t * 0.7), drift: (t % 4) > 3.2, fire: (t % 2) < 0.2 };
      else if (ctrl === 'idle') m.override = { throttle: 0, steer: 0, drift: false, fire: false };
      if (P.item) st.items.add(P.item);
      const hadItem = P.item;
      m.paused = false;
      m.update(1 / 30);
      if (hadItem && !P.item) st.fired++;
      for (const k of m.karts) {
        const bad = [k.pos.x, k.pos.y, k.pos.z, k.vel.x, k.vel.y, k.yaw].some((v) => !Number.isFinite(v));
        if (bad && st.nan.length < 3) st.nan.push(`${k.name} ${JSON.stringify([k.pos.x, k.pos.y, k.pos.z])}`);
        if (k.alive && k.pos.y < -1.5 && st.fell.length < 3) st.fell.push(`${k.name} y=${k.pos.y.toFixed(2)}`);
        if (k.alive && (Math.abs(k.pos.x) > half + 5 || Math.abs(k.pos.z) > half + 5) && st.oob.length < 3) st.oob.push(`${k.name} ${k.pos.x.toFixed(1)},${k.pos.z.toFixed(1)} half=${half}`);
      }
      if (P.alive) {
        const d = Math.hypot(P.pos.x - lastX, P.pos.z - lastZ);
        st.dist += d;
        st.maxSpeed = Math.max(st.maxSpeed, P.speed);
        if (d < 0.005 && ctrl === 'drive' && m.phase === 'playing') stuck++; else stuck = 0;
        st.stuckMax = Math.max(st.stuckMax, stuck / 30);
      }
      lastX = P.pos.x; lastZ = P.pos.z;
      if (m.phase === 'ended') break;
    }
    m.override = null;
    return { ...st, items: [...st.items], phase: m.phase, alive: P.alive, hp: P.hp, deaths: P.deaths - st.deaths0, kills: P.kills - st.kills0, dist: Math.round(st.dist), maxSpeed: +st.maxSpeed.toFixed(1), time: m.timeLeft };
  }, { sec, ctrl });
}

export async function startMatch(page, mode, map, extra = {}) {
  await page.evaluate(({ mode, map, extra }) => { window.__qaStart = window.__game.start('solo', { mode, map, bots: 5, duration: 720, ...extra }); }, { mode, map, extra });
  if (VERSUS.includes(mode)) {
    await page.waitForSelector('.tlb-ready', { timeout: 20000 });
    await sleep(500);
    await shot(page, `${mode}-${map}-lobby`);
    await page.click('.tlb-ready');
  }
  await page.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 0, null, { timeout: 60000 });
  // let the intro reveal, show the flyover, then skip it with a key
  await sleep(1500);
  await page.evaluate(() => (window.__game.match.paused = false));
  await page.keyboard.press('KeyX');
  // countdown: fast-forward
  const ok = await page.evaluate(() => {
    const m = window.__game.match;
    for (let i = 0; i < 1200 && m.phase === 'countdown'; i++) { m.paused = false; if (i % 30 === 0) m.flyover?.skip?.(); m.update(1 / 30); }
    return m.phase;
  });
  return ok;
}

export async function hudAudit(page, label) {
  await page.evaluate(() => (window.__game.match.paused = false));
  await sleep(600);
  const ov = await overlaps(page, '#ui');
  const info = await page.evaluate(() => {
    const R = window.__game.look.renderer; R.info.autoReset = false; R.info.reset(); window.__game.look.render(1 / 60); const r = R.info; R.info.autoReset = true;
    // overlapping HUD boxes (non-interactive): check main HUD blocks
    const blocks = [...document.querySelectorAll('#ui [class*="hud"] > *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width < innerWidth * 0.9 && r.height < innerHeight * 0.9 && r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden' && +getComputedStyle(e).opacity > 0.05; });
    const hits = [];
    for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i].getBoundingClientRect(), b = blocks[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 6 && h > 6) hits.push(`${blocks[i].className} <> ${blocks[j].className} ${Math.round(w)}x${Math.round(h)}`);
    }
    return { calls: r.render.calls, tris: r.render.triangles, geo: r.memory.geometries, tex: r.memory.textures, hits };
  });
  return { ov, info };
}

/** force outcome then end; returns what showed */
export async function finishMatch(page, outcome, tag) {
  // Last Kart Standing has no respawn: an eliminated player can only lose
  if (outcome === 'win' && (await page.evaluate(() => { const m = window.__game.match; return m.runner.mode.id === 'royale' && !m.player.alive; }))) outcome = 'lose';
  await page.evaluate((outcome) => {
    const m = window.__game.match;
    const P = m.player;
    const md = m.runner.mode;
    const myTeam = typeof P.team === 'number' ? P.team : -1;
    if (Array.isArray(md.teamScore) && myTeam >= 0) {
      md.teamScore[outcome === 'win' ? myTeam : 1 - myTeam] = 99;
      md.teamScore[outcome === 'win' ? 1 - myTeam : myTeam] = 0;
    }
    if (md.id === 'royale') {
      for (const k of m.karts) if (outcome === 'win' ? k !== P : k === P) { k.hp = 1; m.weapons.damage(outcome === 'win' ? P : m.karts.find((x) => x !== P), k, 999, 'blaster'); }
    }
    for (const k of m.karts) k.score = 0;
    if (outcome === 'win') P.score = 9999; else m.karts.find((k) => k !== P && (myTeam < 0 || k.team !== myTeam) ) .score = 9999;
    m.end();
  }, outcome);
  const won = await page.evaluate(() => window.__game.match.localWin());
  const derived = await page.evaluate(() => window.__game.match.runner.mode.id === 'turf'); // turf score = painted floor share, not forceable
  if (derived) outcome = won ? 'win' : 'lose';
  else check(`${tag}: forced ${outcome} -> localWin()=${won}`, won === (outcome === 'win'));
  // watch for victory / banner, then results
  let sawVictory = false, sawBanner = false, shotTaken = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 45000) {
    const st = await page.evaluate(() => ({
      vic: !!window.__game.match?.victory,
      banner: !!document.querySelector('[class*="result-banner"], [class*="rbanner"], .bk-rb, [class*="defeat"]'),
      results: !!document.querySelector('[data-a="again"]'),
    }));
    if (st.vic) { sawVictory = true; if (!shotTaken) { await sleep(1500); await shot(page, `${tag}-victory`); shotTaken = true; await page.keyboard.press('Enter'); } }
    if (st.banner && !sawBanner) { sawBanner = true; await shot(page, `${tag}-banner`); }
    if (st.results) break;
    await sleep(300);
  }
  const results = await page.evaluate(() => !!document.querySelector('[data-a="again"]'));
  if (outcome === 'win') check(`${tag}: victory animation played`, sawVictory);
  check(`${tag}: results screen shown`, results, `victory=${sawVictory} banner=${sawBanner} after ${Date.now() - t0} ms`);
  if (results) {
    await sleep(800);
    await shot(page, `${tag}-results`);
    const txt = await page.evaluate(() => document.querySelector('.rs-place')?.textContent || '');
    check(`${tag}: results place matches outcome`, outcome === 'win' ? /^\s*1/.test(txt) || txt.includes('1st') : true, txt.replace(/\s+/g, ' '));
  }
  return results;
}

/** one full scripted match */
export async function fullMatch(page, mode, map, { outcome = 'win', drive = 12, tag = `${mode}-${map}` } = {}) {
  const phase = await startMatch(page, mode, map);
  check(`${tag}: reaches playing`, phase === 'playing', phase);
  const k = await page.evaluate(() => window.__game.match.karts.length);
  // grant a weapon and fire
  const fire = await page.evaluate(() => {
    const m = window.__game.match, P = m.player;
    m.weapons.giveItem(P, 'rocket', false);
    const had = P.item;
    m.override = { throttle: 1, steer: 0, drift: false, fire: true };
    for (let i = 0; i < 10; i++) { m.paused = false; m.update(1 / 30); }
    m.override = null;
    return { had, after: P.item };
  });
  check(`${tag}: weapon given & fired`, fire.had === 'rocket' && fire.after !== 'rocket', JSON.stringify(fire));
  const d = await ff(page, drive, 'drive');
  check(`${tag}: ${drive}s drive health (no NaN/fell/OOB)`, !d.err && !d.nan.length && !d.fell.length && !d.oob.length, JSON.stringify(d));
  check(`${tag}: player moved (not stuck)`, d.dist > 20 && d.stuckMax < 6, `dist=${d.dist} maxSpeed=${d.maxSpeed} stuckMax=${d.stuckMax}s phase=${d.phase}`);
  // crate pickup: teleport onto a crate position if exposed
  const crate = await page.evaluate(() => {
    const m = window.__game.match, P = m.player, w = m.weapons;
    P.item = null;
    const list = w.crates || w.pickups || w.boxes;
    if (!Array.isArray(list) || !list.length) return { skip: Object.keys(w).filter((k) => /crate|pick|box/i.test(k)).join(',') };
    const c = list.find((c) => (c.active ?? c.alive ?? !c.taken ?? true) && (c.mesh?.visible ?? true)) || list[0];
    const p = c.pos || c.position || c.mesh?.position;
    if (!p) return { skip: 'no pos ' + Object.keys(c).join(',') };
    P.pos.x = p.x; P.pos.z = p.z; P.vel.set(0, 0);
    for (let i = 0; i < 15 && !P.item; i++) { m.paused = false; m.update(1 / 30); }
    return { item: P.item };
  });
  check(`${tag}: crate pickup gives an item`, crate.skip ? 'skip' : !!crate.item || mode === 'hotbomb', JSON.stringify(crate));
  // take damage -> die -> respawn
  const dr = await page.evaluate((lethal) => {
    const m = window.__game.match, P = m.player;
    P.invulnTime = 0; P.shieldTime = 0;
    const hp0 = P.hp;
    m.weapons.damage(m.karts[1], P, 30, 'blaster');
    const hp1 = P.hp;
    P.invulnTime = 0; P.shieldTime = 0;
    if (lethal) m.weapons.damage(m.karts[1], P, 999, 'blaster');
    const dead = !P.alive;
    let respawned = false, t = 0;
    for (; t < 12 * 30; t++) { m.paused = false; m.update(1 / 30); if (P.alive) { respawned = true; break; } }
    return { hp0, hp1, dead, respawned, after: +(t / 30).toFixed(1), canRespawn: m.runner.mode.canRespawn ? m.runner.mode.canRespawn(P) : 'n/a', hp: P.hp, y: P.pos.y, pos: [P.pos.x.toFixed(1), P.pos.z.toFixed(1)] };
  }, !(mode === 'royale' && outcome === 'win'));
  check(`${tag}: damage lowers HP`, dr.hp1 < dr.hp0 || mode === 'hotbomb', JSON.stringify(dr));
  if (!(mode === 'royale' && outcome === 'win')) check(`${tag}: dies at 0 HP`, dr.dead || mode === 'hotbomb', JSON.stringify(dr));
  if (mode !== 'royale') check(`${tag}: respawns with full HP on the floor`, dr.respawned && dr.hp >= 99 && Math.abs(dr.y) < 1, JSON.stringify(dr));
  // pause / resume via Escape
  await page.evaluate(() => (window.__game.match.paused = false));
  await page.keyboard.press('Escape'); await sleep(500);
  const p1 = await page.evaluate(() => ({ paused: window.__game.match.paused, card: !!document.querySelector('.bk-pause') }));
  await page.keyboard.press('Escape'); await sleep(400);
  const p2 = await page.evaluate(() => ({ paused: window.__game.match.paused, card: !!document.querySelector('.bk-pause') }));
  check(`${tag}: Esc pauses and resumes`, p1.paused && p1.card && !p2.paused && !p2.card, `${JSON.stringify(p1)} ${JSON.stringify(p2)}`);
  const h = await hudAudit(page, tag);
  await shot(page, `${tag}-hud`);
  check(`${tag}: HUD no overlapping controls/blocks`, !h.ov.overlap.length && !h.info.hits.length, [...h.ov.overlap, ...h.info.hits].slice(0, 4).join(' || '));
  check(`${tag}: draw calls (info)`, h.info.calls < 3000, `calls=${h.info.calls} tris=${h.info.tris} geo=${h.info.geo} tex=${h.info.tex} karts=${k}`);
  const tw = await page.evaluate(() => {
    const a = window.__texWarn.splice(0);
    if (!a.length) return a;
    // name the offending textures: uploaded (version > 0) but no image
    const bad = new Set();
    window.__game.match.scene?.traverse?.((o) => {
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) for (const k of Object.keys(m)) {
        const t = m[k];
        if (t && t.isTexture && t.version > 0 && !t.isRenderTargetTexture && (t.image == null || (t.image.width === 0 && !t.image.data))) bad.add(`${o.name || o.type}/${m.type}.${k} tex="${t.name}" src=${t.source?.data?.src || t.image?.src || t.image}`);
      }
    });
    return [...bad].slice(0, 6);
  });
  check(`${tag}: no three.js "texture marked for update but no image" warnings`, tw.length === 0, tw.slice(0, 2).join(' ### '));
  checkErrors(page, `${tag} play`);
  const ok = await finishMatch(page, outcome, tag);
  checkErrors(page, `${tag} end`);
  return ok;
}
