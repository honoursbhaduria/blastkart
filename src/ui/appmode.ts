// App feel on phones / tablets in the browser:
//  - first tap goes fullscreen (browser bars gone) and locks landscape where the browser allows it (Android Chrome);
//    tapping PLAY re-enters fullscreen if the player left it
//  - iPhone Safari has no fullscreen API for pages: a one-time hint suggests Share > Add to Home Screen
//    (the manifest + apple meta tags then launch it full-screen like an installed app)
//  - html.bk-standalone when launched from the home screen
import { isTouchDevice, touchForced } from './touch';

const standalone = () =>
  (typeof matchMedia === 'function' && (matchMedia('(display-mode: fullscreen)').matches || matchMedia('(display-mode: standalone)').matches)) ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

function goFull() {
  const d = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  if (document.fullscreenElement || standalone()) return;
  try {
    const p = d.requestFullscreen?.({ navigationUI: 'hide' } as FullscreenOptions);
    if (p) p.then(lock, () => undefined);
    else d.webkitRequestFullscreen?.();
  } catch { /* not allowed here */ }
}
function lock() {
  const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  o?.lock?.('landscape').catch(() => undefined);
}

function iosHint() {
  const ios = /iPhone|iPod/.test(navigator.userAgent);
  if (!ios || standalone()) return;
  try {
    if (localStorage.getItem('bka.a2hs')) return;
    localStorage.setItem('bka.a2hs', '1');
  } catch { return; }
  const t = document.createElement('div');
  t.className = 'bk-a2hs';
  t.innerHTML = `<b>Play full screen</b><span>Share › Add to Home Screen</span><button aria-label="Close">×</button>`;
  document.body.appendChild(t);
  const close = () => t.remove();
  t.querySelector('button')!.addEventListener('click', close);
  setTimeout(close, 9000);
}

export function initAppMode() {
  if (!isTouchDevice() && !touchForced()) return;
  const r = document.documentElement;
  r.classList.toggle('bk-standalone', standalone());
  let first = true;
  window.addEventListener(
    'pointerup',
    (e) => {
      const play = (e.target as HTMLElement | null)?.closest?.('[data-a="play"], .ld-play');
      if (first || play) goFull();
      first = false;
    },
    { capture: true },
  );
  document.addEventListener('fullscreenchange', () => r.classList.toggle('bk-fullscreen', !!document.fullscreenElement));
  setTimeout(iosHint, 4000);
}
