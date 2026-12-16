// Blastkart Arena runtime QA suite.  usage: node dev/qa/run.mjs <section> [...]
// sections: boot landing garage meta matches versus online prod resilience
// Needs: Vite on 127.0.0.1:5190 (proxy /ws -> ws server on 8799). Override with QA_URL.
import { launch, setSection, writeResults } from './lib.mjs';

const sections = process.argv.slice(2);
if (!sections.length) { console.log('usage: node dev/qa/run.mjs <section...>'); process.exit(1); }
const browser = await launch();
try {
  for (const s of sections) {
    setSection(s);
    const mod = await import(`./s-${s}.mjs`);
    const t0 = Date.now();
    try { await mod.default(browser); } catch (e) { console.log(`[FAIL] ${s} :: section crashed — ${e.stack || e}`); }
    console.log(`-- ${s} took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
} finally {
  await browser.close();
  writeResults(sections.join('+'));
}
