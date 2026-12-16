// Browser e2e: two pilots (two browser contexts) on the local dev stack (Vite :5179 -> game server :8803).
// Name picker -> game ID on the pilot card / sheet -> friend request + accept -> lobby invite -> Join ->
// quick-play matchmaking together (countdown, then the same room with bots).
// Run: flock -w 1200 <pw.lock> timeout 300 node dev/accounts/e2e.mjs
import { chromium } from '/home/honours/smash/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const URL = process.env.URL || 'http://127.0.0.1:5179/';
const SHOTS = '/home/honours/smash-screenshots';
const COPY = '/home/honours/smash/showcase/accounts';
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(COPY, { recursive: true });
const tag = Math.random().toString(36).slice(2, 5).toUpperCase();
const log = (...a) => console.log(`[${(performance.now() / 1000).toFixed(1)}s]`, ...a);

const browser = await chromium.launch({
  executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const shot = async (page, name, opts = {}) => {
  const f = `${SHOTS}/step74-${name}.png`;
  await page.screenshot({ path: f, ...opts });
  fs.copyFileSync(f, `${COPY}/step74-${name}.png`);
  log('shot', name);
};
const errors = [];
async function pilot(label) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/favicon|404|WebGL|GPU/i.test(m.text()) && errors.push(`${label} console: ${m.text()}`));
  await page.goto(URL);
  return page;
}
async function pickName(page, name, shotName) {
  await page.waitForSelector('.np-pop .np-in', { timeout: 30000 });
  await page.fill('.np-pop .np-in', name);
  await page.waitForSelector('.np-state.ok', { timeout: 10000 });
  if (shotName) await shot(page, shotName);
  await page.click('.np-pop [data-x=go]');
  await page.waitForFunction(() => /^BK-/.test(document.querySelector('.pc-gid')?.textContent ?? ''), null, { timeout: 10000 });
  return page.evaluate(() => JSON.parse(localStorage.getItem('bka.account.v1')).gameId);
}

try {
  const A = await pilot('A');
  const nameA = `Falcon${tag}`;
  // a taken name first: suggestions show up
  await A.waitForSelector('.np-pop .np-in', { timeout: 30000 });
  const gidA = await pickName(A, nameA, 'name-picker');
  log('A', nameA, gidA);
  await A.waitForTimeout(600);
  await shot(A, 'pilot-card', { clip: { x: 0, y: 0, width: 560, height: 520 } });
  await A.click('.ld-pilot');
  await A.waitForSelector('.ps-gid b');
  assert.equal(await A.textContent('.ps-gid b'), gidA);
  await A.waitForTimeout(500);
  await shot(A, 'pilot-sheet');
  await A.click('[data-x=profile]');

  const B = await pilot('B');
  await B.waitForSelector('.np-pop .np-in', { timeout: 30000 });
  // taken-name check: B tries A's name in another case
  await B.fill('.np-pop .np-in', nameA.toLowerCase());
  await B.waitForSelector('.np-state.bad', { timeout: 10000 });
  await B.waitForSelector('.np-chip');
  await shot(B, 'name-taken');
  const nameB = `Comet${tag}`;
  const gidB = await pickName(B, nameB);
  log('B', nameB, gidB);

  // A: FRIENDS -> search B's game ID -> Add friend
  await A.click('[data-tab=friends]');
  await A.waitForSelector('.fr-panel .fr-q');
  await A.fill('.fr-q', gidB.slice(3).toLowerCase());
  await A.click('.fr-search button[type=submit]');
  await A.waitForSelector('.fr-results [data-act=request]');
  await A.click('.fr-results [data-act=request]');
  await A.waitForSelector('.fr-results .fr-tag');
  // B: live toast, then accept in the sheet
  await B.waitForSelector('.nt:has-text("wants to be friends")', { timeout: 10000 });
  await B.click('[data-tab=friends]');
  await B.waitForSelector('.fr-panel [data-act=accept]');
  await shot(B, 'friends-request');
  await B.click('.fr-panel [data-act=accept]');
  await B.waitForSelector(`.fr-panel .fr-row.st-online:has-text("${nameA}")`, { timeout: 10000 });
  await A.waitForSelector(`.fr-panel .fr-row.st-online:has-text("${nameB}")`, { timeout: 10000 });
  await A.waitForTimeout(400);
  await shot(A, 'friends-panel');

  // A: Invite from the menu -> create a Team Battle room -> invite goes out when the room is up
  await A.click(`.fr-row:has-text("${nameB}") [data-act=invite]`);
  await A.waitForSelector('.rm-create');
  await A.click('.rm-create [data-hs=mode] [data-v=team]');
  await A.click('.rm-create [data-x=go]');
  await A.waitForSelector('.tlb', { timeout: 20000 });
  const roomA = await A.evaluate(() => window.__game.net?.roomCode);
  log('A room', roomA);
  await B.waitForSelector('.nt:has-text("invited you")', { timeout: 15000 });
  await shot(B, 'invite-toast');
  // B's friends sheet shows A in a lobby with the room
  await B.waitForSelector(`.fr-row.st-lobby:has-text("${nameA}") [data-act=join]`, { timeout: 10000 });
  await B.click('.nt:has-text("invited you") .nt-act');
  await B.waitForSelector('.tlb', { timeout: 20000 });
  assert.equal(await B.evaluate(() => window.__game.net?.roomCode), roomA);
  await A.waitForFunction(() => window.__game.net?.room?.players.length === 2, null, { timeout: 10000 });
  // the lobby's INVITE list
  await A.click('.tlb-invite');
  await A.waitForSelector('.fr-invpop .fr-row');
  await shot(A, 'lobby-invite');
  log('B joined A via invite');

  // both back to the menu (fresh load keeps the account), then quick play together
  await Promise.all([A.goto(URL), B.goto(URL)]);
  for (const p of [A, B]) {
    await p.waitForSelector('.ld-play', { timeout: 30000 });
    await p.waitForTimeout(800);
    await p.click('.ld-seg [data-m=online]');
  }
  await A.click('.ld-play');
  await A.waitForSelector('.mm', { timeout: 10000 });
  await A.waitForTimeout(1500);
  await B.click('.ld-play');
  await A.waitForFunction(() => document.querySelector('.mm-n')?.textContent === '2', null, { timeout: 15000 });
  await shot(A, 'matchmaking');
  const t0 = Date.now();
  await Promise.all([A, B].map((p) => p.waitForFunction(() => window.__game.net?.connected && window.__game.match, null, { timeout: 30000 })));
  log(`matched after ~${((Date.now() - t0) / 1000).toFixed(1)}s more`);
  const [ra, rb] = await Promise.all([A, B].map((p) => p.evaluate(() => ({ room: window.__game.net.roomCode, players: window.__game.net.welcome.players.length, bots: window.__game.net.welcome.players.filter((x) => x.bot).length, host: window.__game.net.isHost }))));
  log('A', ra, 'B', rb);
  assert.equal(ra.room, rb.room);
  assert.equal(ra.players, 8);
  assert.equal(ra.bots, 6);
  assert.ok(ra.host !== rb.host, 'exactly one bot driver');
  await A.waitForTimeout(5000);
  const karts = await A.evaluate(() => window.__game.match.karts.length);
  log('karts in A match', karts);
  assert.equal(karts, 8);
  await shot(A, 'quickplay-match');
  if (errors.length) log('page errors:', errors.slice(0, 8));
  log('E2E OK');
} catch (e) {
  console.error('E2E FAIL', e);
  if (errors.length) console.error(errors.slice(0, 10));
  process.exitCode = 1;
} finally {
  await browser.close();
}
