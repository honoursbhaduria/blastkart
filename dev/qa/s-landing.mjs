import { openPage, check, shot, waitLanding, checkErrors, noScroll, overlaps, markVisible, newLayers, sleep } from './lib.mjs';

const vis = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]'); }, sel);

async function tryAction(page, label, sel, closeHow = 'Escape') {
  await markVisible(page);
  const el = page.locator(sel).first();
  if (!(await el.count())) return check(`${label}: element ${sel} exists`, false);
  await el.click({ timeout: 5000 }).catch((e) => check(`${label}: clickable`, false, e.message.split('\n')[0]));
  await sleep(700);
  const layers = await newLayers(page);
  await shot(page, label.replace(/\W+/g, '_'));
  check(`${label}: opens something`, layers.length > 0, layers.join(' | '));
  const sc = await noScroll(page);
  check(`${label}: no page scroll`, sc.h <= 0 && sc.v <= 0 && sc.sx === 0 && sc.sy === 0, JSON.stringify(sc));
  if (closeHow === null) return layers;
  if (closeHow === 'Escape') await page.keyboard.press('Escape');
  else if (closeHow) await page.locator(closeHow).first().click({ timeout: 3000 }).catch(() => {});
  await sleep(600);
  const still = await newLayers(page);
  check(`${label}: closes with ${closeHow}`, still.length === 0, still.join(' | '));
  if (still.length) { await page.keyboard.press('Escape'); await sleep(400); }
  return layers;
}

export default async function landing(browser) {
  const page = await openPage(browser, { w: 1366, h: 768, query: '?coins=50000&cores=100' });
  await waitLanding(page);
  await sleep(1500);
  await shot(page, 'base');
  const set = process.env.QA_SET || 'a';
  if (set === 'a') {
  // top bar icons
  for (const a of ['daily', 'inbox', 'signin', 'settings', 'help', 'privacy', 'terms']) await tryAction(page, `topbar ${a}`, `.ld [data-a="${a}"]`);
  await tryAction(page, 'currency coins -> shop', '.ld [data-a="shop"][title="Coins"]');
  // left menu tiles
  for (const t of ['inventory', 'shop', 'progress']) await tryAction(page, `sidenav ${t}`, `.ld-sidenav [data-tab="${t}"]`);
  // pilot card -> sheet
  await tryAction(page, 'pilot card', '.ld [data-a="profile"]', null);
  const pn = page.locator('.pf-name');
  if (await pn.count()) {
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}').name);
    await pn.click(); await pn.fill('');
    await sleep(200);
    check('rename: empty name flags error', await vis(page, '.ps-nerr'));
    await pn.fill('    ');
    await page.keyboard.press('Enter'); await sleep(300);
    const after1 = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}').name);
    check('rename: blank rejected (name unchanged)', after1 === before, `${before} -> ${after1}`);
    await pn.click(); await pn.fill('<b>QA&Tester</b>✓');
    await page.keyboard.press('Enter'); await sleep(300);
    const after2 = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}').name);
    const cardTxt = await page.locator('.ld-pilot').innerText().catch(() => '');
    check('rename: odd chars sanitized, no HTML injection', !/[<>]/.test(after2 || '') && !(await page.locator('.ld-pilot b b').count()), `saved=${JSON.stringify(after2)} card=${JSON.stringify(cardTxt.slice(0, 60))}`);
    await pn.click(); await pn.fill('X'.repeat(60));
    await page.keyboard.press('Enter'); await sleep(300);
    const after3 = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}').name);
    check('rename: long name clamped', (after3 || '').length <= 24, `len=${(after3 || '').length}`);
    await pn.click(); await pn.fill('QA Pilot'); await page.keyboard.press('Enter'); await sleep(300);
    const after4 = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}').name);
    check('rename: valid name saved', after4 === 'QA Pilot', after4);
    await shot(page, 'pilot-sheet');
    // Escape while editing reverts, then Escape closes sheet
    await pn.click(); await pn.fill('Temp'); await page.keyboard.press('Escape'); await sleep(200);
    const after5 = await page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}').name);
    check('rename: Escape reverts edit', after5 === 'QA Pilot', after5);
    // customise buttons in the sheet
    for (const c of ['helmet', 'suit']) {
      const b = page.locator(`[data-cust="${c}"]`).first();
      if (await b.count()) { await b.click().catch(() => {}); await sleep(600); check(`pilot sheet ${c} -> inventory panel`, await vis(page, '[data-panel="inventory"]')); await page.keyboard.press('Escape'); await sleep(400); await page.locator('.ld [data-a="profile"]').click().catch(() => {}); await sleep(500); }
    }
  } else check('pilot sheet has name input .pf-name', false);
  await page.keyboard.press('Escape'); await sleep(500);
  checkErrors(page, 'landing overlays');
  await page.ctx.close(); return;
  }

  // bottom bar
  const setting = () => page.evaluate(() => JSON.parse(localStorage.getItem('bka.settings.v1') || '{}'));
  await page.click('[data-lobby="vs"]'); await sleep(400);
  let s = await setting();
  check('Versus toggle selects a team mode', ['team', 'flag'].includes(s.mode), s.mode);
  check('Teams stepper visible in Versus', await vis(page, '.ld-vsrow'));
  // stepper to 1 then 8
  for (let i = 0; i < 10; i++) { const b = page.locator('[data-step="-1"]'); if (await b.isDisabled()) break; await b.click(); await sleep(80); }
  s = await setting();
  const tv1 = await page.locator('.ts-v').innerText();
  check('Teams stepper min 1 (minus disabled)', s.teamSize === 1 && (await page.locator('[data-step="-1"]').isDisabled()), `teamSize=${s.teamSize} label=${tv1}`);
  for (let i = 0; i < 10; i++) { const b = page.locator('[data-step="1"]'); if (await b.isDisabled()) break; await b.click(); await sleep(80); }
  s = await setting();
  const dots = await page.locator('.ld-dteam.blaze i').count();
  check('Teams stepper max 8 (plus disabled, 8 dots)', s.teamSize === 8 && (await page.locator('[data-step="1"]').isDisabled()) && dots === 8, `teamSize=${s.teamSize} dots=${dots}`);
  await shot(page, 'versus-8');
  await page.click('[data-lobby="ffa"]'); await sleep(400);
  s = await setting();
  check('FFA toggle selects an FFA mode', !['team', 'flag'].includes(s.mode), s.mode);
  // event picker: open, iterate every option
  for (const kind of ['mode', 'map']) {
    await markVisible(page);
    await page.click(`[data-pick="${kind}"]`); await sleep(800);
    const layers = await newLayers(page);
    check(`${kind} picker opens`, layers.length > 0, layers.join(' | '));
    await shot(page, `picker-${kind}`);
    const sc = await noScroll(page);
    check(`${kind} picker: no page scroll`, sc.h <= 0 && sc.v <= 0, JSON.stringify(sc));
    const opts = await page.evaluate(() => [...document.querySelectorAll('.ss [data-id], .ss-card, [class*="ss-"] [data-id]')].map((e) => e.dataset.id || e.textContent.trim().slice(0, 20)));
    check(`${kind} picker lists options (info)`, opts.length > 0, opts.join(','));
    await page.keyboard.press('Escape'); await sleep(500);
  }
  // random arena via picker programmatically: click data-v=random if exists
  // MIN chips
  const lens = await page.locator('[data-len]').evaluateAll((a) => a.map((b) => b.dataset.len));
  for (const v of lens) { await page.click(`[data-len="${v}"]`); await sleep(100); }
  s = await setting();
  check('MIN chips set duration', String(s.duration) === lens[lens.length - 1], `chips=${lens} saved=${s.duration}`);
  await page.click(`[data-len="${lens[0]}"]`);
  // Solo / Online
  await page.click('[data-m="online"]'); await sleep(300);
  s = await setting();
  const onlineOn = await page.locator('[data-m="online"]').evaluate((b) => b.classList.contains('on') || b.getAttribute('aria-selected') === 'true');
  await page.click('[data-m="solo"]'); await sleep(300);
  const soloOn = await page.locator('[data-m="solo"]').evaluate((b) => b.classList.contains('on') || b.getAttribute('aria-selected') === 'true');
  check('Solo/Online segment toggles', onlineOn && soloOn, `online=${onlineOn} solo=${soloOn}`);
  checkErrors(page, 'bottom bar');

  // kart drag-rotate on the preview canvas
  const box = await page.evaluate(() => { const c = [...document.querySelectorAll('.ld canvas, .bk-preview canvas')].map((c) => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return c ? { x: c.x, y: c.y, w: c.width, h: c.height } : null; });
  if (box) {
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const a = await page.screenshot({ clip: { x: cx - 150, y: cy - 100, width: 300, height: 200 } });
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 200, cy, { steps: 10 }); await page.mouse.up();
    await sleep(500);
    const b = await page.screenshot({ clip: { x: cx - 150, y: cy - 100, width: 300, height: 200 } });
    check('kart preview drag-rotate changes view', !a.equals(b), `canvas ${Math.round(box.w)}x${Math.round(box.h)}`);
    const layers = await newLayers(page);
  } else check('kart preview canvas found', false);

  // layout at 3 resolutions
  for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h }); await sleep(900);
    const ov = await overlaps(page, '.ld');
    const sc = await noScroll(page);
    await shot(page, `layout-${w}x${h}`);
    check(`layout ${w}x${h}: no overlapping controls`, ov.overlap.length === 0, ov.overlap.slice(0, 4).join(' || '));
    check(`layout ${w}x${h}: no off-screen controls`, ov.offscreen.length === 0, ov.offscreen.slice(0, 4).join(' || '));
    check(`layout ${w}x${h}: no page scroll`, sc.h <= 0 && sc.v <= 0, JSON.stringify(sc));
  }
  checkErrors(page, 'landing end');
  await page.ctx.close();
}
