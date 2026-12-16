// QA probe: node dev/qa-probe.mjs <file-with-async-fn-body>  — runs body in page after starting a match
import { chromium } from 'playwright';
import fs from 'node:fs';
const body = fs.readFileSync(process.argv[2], 'utf8');
const map = process.env.QA_MAP || 'proving';
const browser = await chromium.launch({ executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +(process.env.QA_W || 1280), height: +(process.env.QA_H || 720) } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || m.text().startsWith('QA')) logs.push(`[${m.type()}] ${m.text().slice(0, 400)}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto('http://127.0.0.1:5177/');
await page.waitForTimeout(6000);
if (process.env.QA_NOSTART !== '1') {
  await page.evaluate((map) => window.__game.start('solo', { map, bots: 7, quality: 'low', name: 'QA-Pilot' }), map).catch(e=>logs.push('start '+e.message));
  await page.waitForTimeout(4000);
}
const fn = new Function('page', `return (async () => { ${body} })()`);
let res;
try { res = await fn(page); } catch (e) { res = 'ERR ' + e.message; }
console.log(typeof res === 'string' ? res : JSON.stringify(res, null, 1));
console.log('--- logs\n' + logs.join('\n'));
await browser.close();
