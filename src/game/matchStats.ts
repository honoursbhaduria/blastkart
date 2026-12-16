/**
 * Per-kart match stats for the results screen (damage dealt, crates opened, core captures, time alive).
 * Attached from outside the Match so it never fights the match's own wiring: it wraps the weapon callbacks
 * (outermost, after the mode runner has wrapped them) and samples time alive from the frame loop.
 */
import type { Kart } from './kart';
import type { Match } from './match';

export interface KartStats {
  damage: number;
  crates: number;
  captures: number;
  /** seconds alive while the match was live */
  alive: number;
}

export class MatchStats {
  private map = new Map<Kart, KartStats>();
  private undo: (() => void)[] = [];

  constructor(private m: Match) {
    const w = m.weapons as unknown as Record<string, unknown>;
    const wrap = <A extends unknown[]>(name: string, f: (...a: A) => void) => {
      const prev = w[name] as ((...a: A) => void) | undefined;
      w[name] = (...a: A) => {
        try {
          f(...a);
        } catch {
          /* stats must never break gameplay */
        }
        return prev?.(...a);
      };
      this.undo.push(() => (w[name] = prev));
    };
    wrap('onHit', (attacker: Kart | null, victim: Kart, dmg: number) => {
      if (attacker && attacker !== victim && dmg > 0) this.of(attacker).damage += dmg;
    });
    wrap('onPickup', (k: Kart) => {
      if (k) this.of(k).crates++;
    });
    // Capture the Core: the mode's private capture() is the one place a carrier scores
    const mode = m.runner?.mode as unknown as Record<string, unknown> | undefined;
    const cap = mode?.capture;
    if (mode && typeof cap === 'function') {
      mode.capture = (c: unknown, k: Kart, ...rest: unknown[]) => {
        if (k) this.of(k).captures++;
        return (cap as (...a: unknown[]) => unknown).call(mode, c, k, ...rest);
      };
      this.undo.push(() => (mode.capture = cap));
    }
  }

  of(k: Kart): KartStats {
    let s = this.map.get(k);
    if (!s) this.map.set(k, (s = { damage: 0, crates: 0, captures: 0, alive: 0 }));
    return s;
  }

  /** frame loop: count live seconds for every kart that is on the track */
  tick(dt: number) {
    if (this.m.phase !== 'playing' || this.m.paused || this.m.victory) return;
    for (const k of this.m.karts) if (k.alive) this.of(k).alive += dt;
  }

  dispose() {
    this.undo.forEach((f) => f());
    this.undo = [];
  }
}
