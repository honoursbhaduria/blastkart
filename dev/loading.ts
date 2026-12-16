// Dev bench for the boot screen and match intro.  ?s=boot&p=0.6  |  ?s=bootdone  |  ?s=intro&mode=team&map=foundry&p=0.5  |  ?s=introdone
import '../src/brand/fonts';
import '../src/style.css';

const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'boot';
const p = Number(q.get('p') ?? 0.6);
// fake "landing" underneath so reveals have something to show
document.getElementById('ui')!.innerHTML = `<div style="position:fixed;inset:0;display:grid;place-items:center;font:900 italic 120px 'Saira Extra Condensed';color:#f2efe8;background:#1c2430">LANDING</div>`;

if (s.startsWith('boot')) {
  const b = await import('../src/ui/boot');
  b.bootProgress(Math.round(p * 10), 10);
  if (s === 'bootdone') setTimeout(() => void b.bootDone(), Number(q.get('d') ?? 800));
} else {
  const { showMatchIntro } = await import('../src/ui/intro');
  const it = showMatchIntro({ mode: q.get('mode') ?? 'team', map: q.get('map') ?? 'foundry', sub: q.get('sub') ?? undefined, grid: q.get('pos') ? { pos: Number(q.get('pos')), of: Number(q.get('of') ?? 8) } : undefined });
  it.setProgress(p);
  if (s === 'introdone') setTimeout(() => void it.done(), 1500);
}
(window as unknown as { __ready: boolean }).__ready = true;
