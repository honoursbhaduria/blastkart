import { openPage, check, shot, waitLanding, checkErrors, sleep } from './lib.mjs';
import { ff } from './match-lib.mjs';

async function createRoom(page, modeId, mapId = 'random') {
  await page.click('.ld [data-a="host"]'); await sleep(700);
  await page.click(`.rm-create [data-hs="mode"] [data-v="${modeId}"]`); await sleep(200);
  await page.click(`.rm-create [data-hs="map"] [data-v="${mapId}"]`).catch(() => {}); await sleep(200);
  await shot(page, `create-${modeId}`);
  await page.click('.rm-create [data-x="go"]');
}
async function joinRoom(page, code) {
  await page.click('.ld [data-a="join"]'); await sleep(600);
  const boxes = page.locator('.rm-ch');
  await boxes.first().click();
  await page.keyboard.type(code, { delay: 30 });
  await sleep(200);
  await page.click('.rm-pop [data-x="go"]');
}
const lobbyUp = (p, t = 20000) => p.waitForSelector('.tlb-ready', { timeout: t }).then(() => true).catch(() => false);
const roster = (p) => p.evaluate(() => { const r = window.__game.net?.room; return r ? { code: window.__game.net.roomCode, host: r.hostId, me: window.__game.net.id, players: r.players.map((x) => `${x.name}:${x.team}${x.bot ? ':bot' : ''}${x.ready ? ':R' : ''}`), map: r.map, mode: r.mode } : null; });

export default async function online(browser) {
  const A = await openPage(browser, { w: 1280, h: 720 });
  await waitLanding(A, 150000);
  const B = await openPage(browser, { w: 1280, h: 720 });
  await waitLanding(B, 150000);
  await A.evaluate(() => { const s = JSON.parse(localStorage.getItem('bka.settings.v1') || '{}'); s.name = 'HostQA'; localStorage.setItem('bka.settings.v1', JSON.stringify(s)); });
  await B.evaluate(() => { const s = JSON.parse(localStorage.getItem('bka.settings.v1') || '{}'); s.name = 'GuestQA'; localStorage.setItem('bka.settings.v1', JSON.stringify(s)); });
  await A.reload({ waitUntil: 'commit' }); await B.reload({ waitUntil: 'commit' }); await waitLanding(A); await waitLanding(B); await sleep(600);

  const set = process.env.QA_SET || 'a';
  if (set === 'a') {
  // wrong code
  await joinRoom(B, 'ZZZZZ'); await sleep(2500);
  const err = await B.evaluate(() => document.querySelector('.rm-pop .pp-err')?.textContent || document.querySelector('.nt-stack .nt-t')?.textContent || '');
  await shot(B, 'wrong-code');
  check('join wrong code -> "Room not found" inline', /not found/i.test(err), err);
  await B.keyboard.press('Escape'); await sleep(400);
  // short code
  await B.click('.ld [data-a="join"]'); await sleep(500); await B.locator('.rm-ch').first().click(); await B.keyboard.type('AB'); await B.click('.rm-pop [data-x="go"]'); await sleep(400);
  const err2 = await B.evaluate(() => document.querySelector('.rm-pop .pp-err')?.textContent || '');
  check('join short code -> validation message', /5 char/i.test(err2), err2);
  await B.keyboard.press('Escape'); await sleep(400);
  checkErrors(B, 'join errors', { ignore: [/WebSocket/i] });
  }

  for (const modeId of { a: ['team'], b: ['flag'], c: ['ffa'] }[set]) {
    if (set === 'b') await A.evaluate((m) => { window.__game.room('', { mode: m, map: 'stadium', duration: 60 }); }, modeId); // short room (QA server VS_MIN_SECONDS=60) so the end/rematch flow fits the budget
    else await createRoom(A, modeId, modeId === 'ffa' ? 'harbor' : 'stadium');
    if (modeId === 'ffa') {
      // FFA rooms go straight into a match
      const ok = await A.waitForFunction(() => window.__game.match && window.__game.net?.roomCode, null, { timeout: 20000 }).then(() => true).catch(() => false);
      const info = await A.evaluate(() => ({ code: window.__game.net?.roomCode, map: window.__game.match?.o.map.id }));
      check('create FFA room -> in match with a code', ok && !!info.code, JSON.stringify(info));
      check('FFA room plays the arena picked in Create room', info.map === 'harbor', `picked harbor, got ${info.map}`);
      await joinRoom(B, info.code);
      const okB = await B.waitForFunction(() => window.__game.match && window.__game.net?.connected, null, { timeout: 20000 }).then(() => true).catch(() => false);
      await sleep(3000);
      const seen = await A.evaluate(() => window.__game.match.karts.map((k) => k.name));
      check('guest joins FFA room by code; host sees guest kart', okB && seen.includes('GuestQA'), seen.join(','));
      await shot(A, 'ffa-room-host'); await shot(B, 'ffa-room-guest');
      // leave both
      for (const p of [A, B]) { await p.evaluate(() => (window.__game.match && (window.__game.match.paused = false))); await p.keyboard.press('Escape'); await sleep(400); await p.click('.bk-pause [data-a="quit"]').catch(() => {}); await waitLanding(p, 20000).catch(() => {}); }
      check('FFA room: quit returns both to landing', await A.evaluate(() => !window.__game.match) && await B.evaluate(() => !window.__game.match));
      continue;
    }
    const up = await lobbyUp(A);
    const r0 = await roster(A);
    check(`create ${modeId} room -> lobby with code`, up && !!r0?.code, JSON.stringify(r0));
    if (!up) continue;
    await shot(A, `lobby-${modeId}-host`);
    await joinRoom(B, r0.code);
    const upB = await lobbyUp(B);
    await sleep(1200);
    const r1 = await roster(A);
    check(`${modeId}: guest joins by code, both in roster`, upB && r1.players.length >= 2, JSON.stringify(r1?.players));
    await shot(B, `lobby-${modeId}-guest`);
    // fill bots (host)
    const fill = A.locator('.tlb-fill');
    if (await fill.isVisible().catch(() => false)) { await fill.click(); await sleep(1500); }
    const r2 = await roster(A);
    check(`${modeId}: fill bots adds bots`, r2.players.some((p) => p.includes(':bot')), JSON.stringify(r2.players));
    // switch side (guest)
    const t0 = await B.evaluate(() => window.__game.net.room.players.find((p) => p.id === window.__game.net.id)?.team);
    await B.click('.tlb-switch').catch(() => {}); await sleep(1200);
    const t1 = await B.evaluate(() => window.__game.net.room.players.find((p) => p.id === window.__game.net.id)?.team);
    check(`${modeId}: guest switch side (info)`, true, `${t0} -> ${t1}`);
    // ready both
    await A.click('.tlb-ready'); await B.click('.tlb-ready'); await sleep(1200);
    await shot(A, `lobby-${modeId}-ready`);
    const startBtn = A.locator('.tlb-start');
    if (await startBtn.isVisible().catch(() => false)) await startBtn.click();
    const goA = await A.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 1, null, { timeout: 30000 }).then(() => true).catch(() => false);
    const goB = await B.waitForFunction(() => window.__game.match && window.__game.match.karts.length > 1, null, { timeout: 30000 }).then(() => true).catch(() => false);
    check(`${modeId}: match starts for host and guest`, goA && goB);
    if (!goA || !goB) continue;
    await sleep(4000);
    const info = await A.evaluate(() => { const m = window.__game.match; return { phase: m.phase, karts: m.karts.length, map: m.o.map.id, mode: m.runner.mode.id }; });
    check(`${modeId}: online match runs on room map/mode`, info.mode === modeId && info.map === 'stadium', JSON.stringify(info));
    // drive a bit on A (real time, online)
    await A.evaluate(() => (window.__game.match.override = { throttle: 1, steer: 0.3, drift: false, fire: true }));
    await sleep(5000);
    const pos = await B.evaluate(() => { const m = window.__game.match; const h = m.karts.find((k) => k.name === 'HostQA'); return h ? [h.pos.x, h.pos.z].map((v) => +v.toFixed(1)) : null; });
    const posA = await A.evaluate(() => [window.__game.match.player.pos.x, window.__game.match.player.pos.z].map((v) => +v.toFixed(1)));
    check(`${modeId}: host movement replicated to guest`, pos && Math.hypot(pos[0] - posA[0], pos[1] - posA[1]) < 8, `A=${posA} seenOnB=${pos}`);
    await shot(A, `match-${modeId}-host`); await shot(B, `match-${modeId}-guest`);
    checkErrors(A, `${modeId} host`, { ignore: [/WebSocket/i] }); checkErrors(B, `${modeId} guest`, { ignore: [/WebSocket/i] });
    if (set !== 'b') {
      for (const p of [A, B]) { await p.keyboard.press('Escape'); await sleep(300); await p.click('.bk-pause [data-a="quit"]').catch(() => {}); }
      await sleep(1500);
      check(`${modeId}: quit from online match returns to landing`, await A.evaluate(() => !window.__game.match && !window.__game.net));
      continue;
    }
    // wait for server match end (MATCH/VS seconds = 60 in QA server) -> results -> Race again -> lobby
    const resA = await A.waitForSelector('[data-a="again"]', { timeout: set === 'b' ? 150000 : 5000 }).then(() => true).catch(() => false);
    check(`${modeId}: server ends match -> results`, resA);
    await shot(A, `results-${modeId}`);
    if (resA) {
      await A.click('[data-a="again"]');
      const back = await lobbyUp(A, 30000);
      const rr = await roster(A);
      check(`${modeId}: Race again -> back to the SAME room lobby`, back && rr?.code === r0.code, `before=${r0.code} after=${JSON.stringify(rr)}`);
      await B.waitForSelector('[data-a="again"]', { timeout: 30000 }).catch(() => {});
      await B.click('[data-a="again"]').catch(() => {});
      await lobbyUp(B, 20000);
      await sleep(1000);
      // host leaves -> host migration to guest
      await A.click('.tlb-leave'); await sleep(2500);
      const r3 = await roster(B);
      check(`${modeId}: host leaves -> guest becomes host`, r3 && r3.host === r3.me, JSON.stringify(r3));
      await shot(B, `migrated-${modeId}`);
      await B.click('.tlb-leave'); await sleep(800);
      await waitLanding(A, 20000).catch(() => {}); await waitLanding(B, 20000).catch(() => {});
    }
    checkErrors(A, `${modeId} end host`, { ignore: [/WebSocket/i] }); checkErrors(B, `${modeId} end guest`, { ignore: [/WebSocket/i] });
  }
  await A.ctx.close(); await B.ctx.close();
}
