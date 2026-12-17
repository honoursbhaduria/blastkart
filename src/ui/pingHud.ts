/**
 * In-match ping readout (online only): signal bars + "42 ms" in the top-right column, under the minimap.
 * Reads NetClient.ping (ws ping/pong every 2 s, smoothed in client.ts). Green < 60, amber 60-120, red > 120.
 *
 *   const ping = new PingHud(ui, net); ... ping.destroy();
 */
import './pingHud.css';

export interface PingSource {
  ping: number;
  connected: boolean;
}

export type PingQuality = 'good' | 'ok' | 'bad' | 'none';

export function pingQuality(ms: number, connected = true): PingQuality {
  if (!connected || !(ms > 0)) return 'none';
  return ms < 60 ? 'good' : ms <= 120 ? 'ok' : 'bad';
}

export class PingHud {
  readonly el: HTMLElement;
  private ms: HTMLElement;
  private timer: number;
  private last = '';

  constructor(root: HTMLElement, private src: PingSource) {
    this.el = document.createElement('div');
    this.el.className = 'bk-ping';
    this.el.dataset.q = 'none';
    this.el.title = 'Round trip to the game server';
    this.el.innerHTML =
      '<svg viewBox="0 0 16 14" aria-hidden="true"><rect class="b1" x="1" y="9" width="3.4" height="4" rx="0.6"/><rect class="b2" x="6.3" y="5" width="3.4" height="8" rx="0.6"/><rect class="b3" x="11.6" y="1" width="3.4" height="12" rx="0.6"/></svg><b>-- ms</b>';
    this.ms = this.el.querySelector('b')!;
    // inside the HUD layer when there is one: same em as the minimap it sits under, follows Settings > HUD size
    (root.querySelector<HTMLElement>(':scope > .bk-hud') ?? root).appendChild(this.el);
    document.body.classList.add('bk-has-ping');
    this.update();
    this.timer = window.setInterval(() => this.update(), 500);
  }

  update() {
    const q = pingQuality(this.src.ping, this.src.connected);
    const txt = q === 'none' ? (this.src.connected ? '-- ms' : 'OFFLINE') : `${Math.max(1, Math.round(this.src.ping))} ms`;
    const key = q + txt;
    if (key === this.last) return;
    this.last = key;
    this.el.dataset.q = q;
    this.ms.textContent = txt;
  }

  destroy() {
    clearInterval(this.timer);
    this.el.remove();
    document.body.classList.remove('bk-has-ping');
  }
}
