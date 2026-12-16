/**
 * Quick-play matchmaking screen: a visible countdown (the server's queue wait, 10 s), the pilots found so far in
 * their seats, empty seats that bots will take, and Cancel. Fed by the server's 'queue' messages (SQueue).
 */
import './matchmaking.css';
import { esc } from './dom';
import type { SQueue } from '../net/client';

export interface MatchmakingHandle {
  update(q: SQueue): void;
  /** room found: the screen flashes "Match found" then goes */
  done(): Promise<void>;
  close(): void;
}

export function showMatchmaking(o: { seats?: number; waitSec?: number; me: string; onCancel(): void }): MatchmakingHandle {
  let seats = o.seats ?? 8;
  const wait = o.waitSec ?? 10;
  let names: string[] = [];
  let endsAt = 0; // performance.now() when bots fill in (0 = not queued yet)
  let raf = 0;
  let closed = false;
  const el = document.createElement('div');
  el.className = 'mm';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Finding pilots');
  el.innerHTML = `
    <div class="mm-card">
      <div class="mm-top"><span class="mm-k">Quick play · Online</span><span class="mm-state" aria-live="polite">Connecting</span></div>
      <h2 class="mm-h">Finding pilots</h2>
      <div class="mm-clock"><b class="mm-sec">${wait}</b><span class="mm-unit">s</span><span class="mm-track"><i class="mm-fill"></i></span></div>
      <div class="mm-count"><b class="mm-n">0</b><span>/ <i class="mm-seats">${seats}</i> pilots found</span></div>
      <ol class="mm-slots"></ol>
      <p class="mm-note">Real pilots first. When the timer ends, bots take the empty seats.</p>
      <button type="button" class="mm-cancel">Cancel <kbd>Esc</kbd></button>
    </div>`;
  document.body.appendChild(el);
  const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
  const drawSlots = () => {
    const filled = names.slice(0, seats);
    q('.mm-n').textContent = String(filled.length);
    q('.mm-seats').textContent = String(seats);
    q('.mm-slots').innerHTML = Array.from({ length: seats }, (_, i) => {
      const n = filled[i];
      return n
        ? `<li class="on${n === o.me ? ' me' : ''}"><i class="mm-chk" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M2 6.5 5 9l5-6"/></svg></i><b>${esc(n)}</b>${n === o.me ? '<small>You</small>' : ''}</li>`
        : `<li class="open"><b>${endsAt && performance.now() >= endsAt ? 'Bot' : 'Open seat'}</b></li>`;
    }).join('');
  };
  const tick = () => {
    if (closed) return;
    if (endsAt) {
      const left = Math.max(0, (endsAt - performance.now()) / 1000);
      q('.mm-sec').textContent = String(Math.ceil(left));
      q('.mm-fill').style.transform = `scaleX(${left / wait})`;
      el.classList.toggle('urgent', left <= 3);
      if (left <= 0 && !el.classList.contains('filling')) {
        el.classList.add('filling');
        q('.mm-state').textContent = 'Bots joining';
        drawSlots();
      }
    }
    raf = requestAnimationFrame(tick);
  };
  drawSlots();
  raf = requestAnimationFrame(tick);
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    cancel();
  };
  document.addEventListener('keydown', onKey, true);
  const close = () => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('keydown', onKey, true);
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  };
  const cancel = () => {
    if (closed) return;
    close();
    o.onCancel();
  };
  q('.mm-cancel').addEventListener('click', cancel);
  return {
    update(m) {
      seats = m.seats || seats;
      names = m.names;
      endsAt = performance.now() + Math.max(0, m.left) * 1000;
      q('.mm-state').textContent = m.left > 0 ? 'Searching' : 'Bots joining';
      drawSlots();
    },
    async done() {
      if (closed) return;
      cancelAnimationFrame(raf);
      el.classList.add('found');
      q('.mm-h').textContent = 'Match found';
      q('.mm-state').textContent = 'Starting';
      q<HTMLButtonElement>('.mm-cancel').disabled = true;
      await new Promise((r) => setTimeout(r, 450));
      close();
    },
    close,
  };
}
