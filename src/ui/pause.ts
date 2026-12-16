import '../brand/fonts';
import './ui.css';
import { el } from './dom';
import { logoSvg } from '../brand/logo';

// short windows (<= 640 px tall): the full card is ~620 px and was clipped top and bottom
const COMPACT_CSS = `@media (max-height: 640px) {
  .bk-pause { overflow-y: auto; }
  .bk-pause .box { gap: 14px; padding: 22px 26px 22px; margin: auto 0; }
  .bk-pause h2 { font-size: 68px; }
  .bk-pause .bk-controls { display: none; }
  .bk-pause .bk-buttons .bk-btn { height: 48px; }
}`;
let compactStyle: HTMLStyleElement | null = null;

/** Pause overlay. Esc handling is the caller's job; returns close(). */
export function showPause(onResume: () => void, onQuit: () => void, onRestart?: () => void, root = document.getElementById('ui')!) {
  if (!compactStyle) {
    compactStyle = document.createElement('style');
    compactStyle.textContent = COMPACT_CSS;
    document.head.appendChild(compactStyle);
  }
  const layer = el('div', 'bk-layer bk-pause');
  layer.innerHTML = `
    <div class="box">
      <div class="pz-head" style="--i:0">${logoSvg({ width: 168 })}</div>
      <div class="pz-title" style="--i:1"><div class="bk-label">Match on hold</div><h2>Paused</h2></div>
      <div class="bk-buttons" style="--i:2">
        <button class="bk-btn primary" data-a="resume"><span>Resume</span><kbd>ESC</kbd></button>
        ${onRestart ? '<button class="bk-btn" data-a="restart"><span>Restart</span></button>' : ''}
        <button class="bk-btn" data-a="quit"><span>Quit match</span></button>
      </div>
      <div class="bk-controls" style="--i:3">
        <span class="bk-key">W A S D</span><span>Drive</span>
        <span class="bk-key">SHIFT</span><span>Drift · release on green</span>
        <span class="bk-key">SPACE</span><span>Fire</span>
        <span class="bk-key">M</span><span>Map</span>
      </div>
    </div>`;
  root.appendChild(layer);
  let done = false;
  const close = () => {
    done = true;
    layer.remove();
  };
  // one action per overlay: a double click must not resume + quit, or restart twice
  const act = (fn: () => void) => () => {
    if (done) return;
    close();
    fn();
  };
  layer.querySelector('[data-a=resume]')!.addEventListener('click', act(onResume));
  layer.querySelector('[data-a=quit]')!.addEventListener('click', act(onQuit));
  if (onRestart) layer.querySelector('[data-a=restart]')!.addEventListener('click', act(onRestart));
  (layer.querySelector('[data-a=resume]') as HTMLElement).focus();
  return close;
}
