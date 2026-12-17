import type { NetState } from './protocol';

/**
 * Remote kart snapshot interpolation (pure: no three.js / DOM, unit tested in dev/net/interp.test.mjs).
 *
 * Timeline: every sample gets a time on the SERVER clock. New clients stamp each state with their own estimate of
 * server time at send (`NetState.ts`), which is free of network jitter; states relayed by an older server lose
 * that field, so the server's receipt time is re-timed onto an even cadence (a tiny phase-locked loop) instead.
 *
 * Render delay: how far behind server-now remote karts are drawn. A fixed 100 ms was shorter than the age of the
 * newest snapshot at any real ping (receipt-time stamps + one-way latency + server tick wait), so remotes were
 * extrapolated up to 250 ms every frame and snapped back on each packet: fast-forward / rubber-band motion.
 * The delay now tracks the measured age of arriving samples (mean + 2.5 x mean deviation + margin) and eases
 * toward it at <= 6 % time-scale, so motion speed stays true.
 *
 * Gaps: dead-reckoning on the last velocity for at most `maxExtrapMs`, then hold; when data resumes the visual
 * error is blended out over ~120 ms instead of snapping.
 */

export interface InterpSample {
  /** timeline time (server-clock ms) */
  t: number;
  /** raw stamp it came with (sender ts or server receipt time) */
  raw: number;
  s: NetState;
  /** respawn / teleport: never interpolate from the previous sample into this one */
  cut: boolean;
}

export interface InterpOut {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  st: number;
  /** the sample whose discrete fields (hp, alive, flags, item) apply now */
  s: NetState;
  /** ms past the newest sample (0 = interpolating) */
  extrap: number;
}

interface Track {
  b: InterpSample[];
  /** stamps carry the sender's own ts */
  stamped: boolean;
  /** server receipt time of the newest state taken (tells a repeated state from a new one with an older stamp) */
  recv: number;
  /** receipt-time re-timing: smoothed interval (ms) */
  iv: number;
  /** blend-back offset (rendered - target) and its last frame time */
  ox: number;
  oz: number;
  oyaw: number;
  lastNow: number;
  wasExtrap: boolean;
  lx: number;
  lz: number;
  lyaw: number;
  has: boolean;
}

const TAU = Math.PI * 2;
const wrap = (a: number) => {
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
};
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** sender stamp window around the server's receipt time (ms): older / newer than this = the sender's clock is off */
const STAMP_OLD = 1500;
const STAMP_AHEAD = 250;
/** respawn / teleport distance: never interpolated across */
export const SNAP_DIST = 15;

export class SnapshotInterpolator {
  /** current render delay (ms behind server-now) */
  delayMs = 100;
  minDelayMs = 70;
  maxDelayMs = 650;
  /** dead-reckoning limit past the newest sample */
  maxExtrapMs = 100;
  /** sample age stats (server-now at arrival - sample time) */
  ageMean = NaN;
  ageDev = 0;
  private tracks = new Map<number, Track>();
  private lastTick = NaN;

  /** delay the timeline wants: covers the age of arriving samples plus their jitter */
  /** slowly decaying peak sample age: one late packet raises the delay at once, it relaxes over seconds */
  agePeak = 0;
  /** smoothed timeline spacing between consecutive samples of a kart (ms) */
  spacing = 50;
  get targetDelay() {
    if (!Number.isFinite(this.ageMean)) return 100;
    // the newest sample keeps ageing until the next one lands: cover its age on arrival plus one sample spacing
    const base = Math.max(this.ageMean + 2 * this.ageDev, this.agePeak - 40) + this.spacing;
    return Math.min(this.maxDelayMs, Math.max(this.minDelayMs, base + 10));
  }

  /**
   * Add a state for kart `id`. `recvT`: server receipt time (snapshot entry `t`); `serverNow`: receiver's estimate
   * of server time now. Duplicates (the same state repeated in the next snapshot) and out-of-order states are dropped.
   */
  push(id: number, recvT: number, s: NetState, serverNow: number) {
    let tr = this.tracks.get(id);
    if (!tr) {
      tr = { b: [], stamped: false, recv: -Infinity, iv: 50, ox: 0, oz: 0, oyaw: 0, lastNow: NaN, wasExtrap: false, lx: 0, lz: 0, lyaw: 0, has: false };
      this.tracks.set(id, tr);
    }
    const b = tr.b;
    if (!s || !fin(s.x) || !fin(s.z)) return;
    // tolerate older / partial senders: every numeric field the renderer reads must be finite
    if (!fin(s.y) || !fin(s.yaw) || !fin(s.vx) || !fin(s.vz) || !fin(s.st) || !fin(s.hp)) {
      s = { ...s, y: fin(s.y) ? s.y : 0, yaw: fin(s.yaw) ? s.yaw : 0, vx: fin(s.vx) ? s.vx : 0, vz: fin(s.vz) ? s.vz : 0, st: fin(s.st) ? s.st : 0, hp: fin(s.hp) ? s.hp : 100 };
    }
    // a sender stamp is only usable while it is plausible for a state the server received at recvT: sent at most
    // STAMP_OLD before it and never after it (clock error aside). A stamp outside that window comes from a sender
    // whose clock estimate is off (its page froze, its network spiked): time that state by receipt instead of
    // freezing the kart on a stamp that says "older than what you have" or "seconds in the future".
    const ts = typeof s.ts === 'number' && Number.isFinite(s.ts) && s.ts >= recvT - STAMP_OLD && s.ts <= recvT + STAMP_AHEAD ? s.ts : NaN;
    const stamped = Number.isFinite(ts);
    const raw = stamped ? ts : recvT;
    const last = b[b.length - 1];
    if (last && stamped !== tr.stamped) {
      // stamping changed (host hand-over to an older client, a sender whose clock went off...): restart the timeline
      this.restart(tr, s, raw, serverNow);
    }
    let prev: InterpSample | undefined = b[b.length - 1];
    let rawT = raw;
    if (prev && raw <= prev.raw) {
      // the same state repeated in the next snapshot (same server receipt time): drop
      if (!(recvT > tr.recv)) return;
      // a NEW state (the server received it later) stamped no later than the last one: the sender's clock stepped
      // back. A hair (two states in one ms, a small slew): keep the order. More: restart this kart's timeline on
      // the new clock, exactly like a stamping change, instead of dropping its states until the clock catches up.
      if (prev.raw - raw <= 60) rawT = prev.raw + 1;
      else {
        this.restart(tr, s, raw, serverNow);
        prev = b[b.length - 1];
      }
    }
    tr.recv = recvT;
    let t = rawT;
    if (prev && !stamped) {
      // receipt times jitter with the uplink. A moving kart carries its own clock: the distance between two states
      // over their speed is the time that really passed between them. Slow / parked karts follow the sender's
      // cadence instead (a lost state = a double gap: whole send intervals are counted, never squeezed into one).
      const gap = rawT - prev.raw;
      const n = Math.max(1, Math.round(gap / tr.iv));
      if (gap > 0 && Math.abs(gap / n - tr.iv) < tr.iv * 0.25) tr.iv += (Math.min(gap / n, 200) - tr.iv) * 0.05;
      const v = (Math.hypot(prev.s.vx, prev.s.vz) + Math.hypot(s.vx, s.vz)) / 2;
      const d = Math.hypot(s.x - prev.s.x, s.z - prev.s.z);
      const moving = prev.s.alive && s.alive && v > 4 && d > 0.1 && d < SNAP_DIST;
      const pred = prev.t + (moving ? Math.min(400, Math.max(15, (d / v) * 1000)) : n * tr.iv);
      t = n > 6 ? raw : pred + (raw - pred) * 0.05;
      if (Math.abs(t - raw) > 120) t = raw;
      t = Math.max(t, prev.t + 5);
    } else if (prev) t = Math.max(t, prev.t + 1);
    tr.stamped = stamped;
    const cut = !!prev && ((!prev.s.alive && s.alive) || Math.hypot(s.x - prev.s.x, s.z - prev.s.z) > SNAP_DIST);
    if (prev && !cut) this.spacing += (Math.min(250, t - prev.t) - this.spacing) * 0.05;
    b.push({ t, raw: rawT, s, cut });
    if (b.length > 60) b.splice(0, b.length - 60);
    // age of fresh data at arrival -> render delay (fast to grow, slow to shrink)
    const age = serverNow - t;
    if (Number.isFinite(age) && age > -2000 && age < 5000) {
      if (!Number.isFinite(this.ageMean)) {
        this.ageMean = age;
        this.agePeak = age;
        this.ageDev = 15;
        this.delayMs = this.targetDelay;
      } else {
        this.agePeak = Math.max(age, this.agePeak - 3);
        const d = age - this.ageMean;
        this.ageMean += d * (d > 0 ? 0.08 : 0.02);
        this.ageDev += (Math.abs(d) - this.ageDev) * 0.05;
      }
    }
  }

  /**
   * Restart a kart's timeline (its stamps moved to another clock). The buffer is dropped, but the kart must not
   * stand still while the new timeline catches up with the render time (~one render delay: a visible half-second
   * freeze): the place it is drawn at right now becomes the first sample, so it keeps driving into the new state.
   */
  private restart(tr: Track, s: NetState, newT: number, serverNow: number) {
    const b = tr.b;
    const last = b[b.length - 1];
    b.length = 0;
    if (!last || !tr.has || !last.s.alive || !s.alive || Math.hypot(s.x - tr.lx, s.z - tr.lz) > SNAP_DIST) return;
    const t = Math.min(serverNow - this.delayMs, newT - 50);
    b.push({ t, raw: newT - 1, s: { ...last.s, x: tr.lx, z: tr.lz, yaw: tr.lyaw }, cut: false });
    tr.ox = tr.oz = tr.oyaw = 0;
  }

  has(id: number) {
    return (this.tracks.get(id)?.b.length ?? 0) > 0;
  }
  ids() {
    return [...this.tracks.keys()];
  }
  remove(id: number) {
    this.tracks.delete(id);
  }
  clear() {
    this.tracks.clear();
  }

  /** Ease the render delay toward the target (call once per frame; extra calls in the same frame are no-ops). */
  tick(now: number) {
    if (now === this.lastTick) return;
    const dt = Number.isFinite(this.lastTick) ? Math.min(100, Math.max(0, now - this.lastTick)) : 0;
    this.lastTick = now;
    const want = this.targetDelay;
    const d = want - this.delayMs;
    // <= 6 % time-scale normally; when far too short (constantly extrapolating) catch up faster
    const rate = d > 60 ? 0.35 : 0.06;
    this.delayMs += Math.max(-rate * dt, Math.min(rate * dt, d));
  }

  /** Interpolated state of kart `id` at render time (serverNow - delay); null if nothing buffered. `now`: frame clock (ms). */
  sample(id: number, serverNow: number, now: number, out: InterpOut): InterpOut | null {
    const tr = this.tracks.get(id);
    if (!tr || !tr.b.length) return null;
    this.tick(now);
    const b = tr.b;
    const rt = serverNow - this.delayMs;
    while (b.length > 2 && b[1].t <= rt) b.shift();
    const a = b[0];
    const c = b[1];
    let extrap = 0;
    if (c && rt >= a.t && (rt < c.t || b.length > 2 || c.cut)) {
      if (c.cut) {
        // respawn: hold the old sample (dead, hidden) until the new one is due, then jump
        const src = rt >= c.t ? c : a;
        set(out, src.s, src.s.x, src.s.y, src.s.z, src.s.yaw);
      } else {
        const u = Math.min(1, (rt - a.t) / Math.max(1, c.t - a.t));
        out.x = lerp(a.s.x, c.s.x, u);
        out.y = lerp(a.s.y, c.s.y, u);
        out.z = lerp(a.s.z, c.s.z, u);
        out.yaw = a.s.yaw + wrap(c.s.yaw - a.s.yaw) * u;
        out.vx = lerp(a.s.vx, c.s.vx, u);
        out.vz = lerp(a.s.vz, c.s.vz, u);
        out.st = lerp(a.s.st, c.s.st, u);
        out.s = u < 0.5 ? a.s : c.s;
      }
    } else if (rt < a.t) {
      set(out, a.s, a.s.x, a.s.y, a.s.z, a.s.yaw);
    } else {
      // past the newest sample: short dead-reckoning, then hold
      const l = b[b.length - 1];
      extrap = rt - l.t;
      const ex = l.s.alive ? Math.min(this.maxExtrapMs, extrap) / 1000 : 0;
      set(out, l.s, l.s.x + l.s.vx * ex, l.s.y, l.s.z + l.s.vz * ex, l.s.yaw);
    }
    out.extrap = extrap;
    // blend-back: a jump caused by fresh data after a gap is eased out instead of snapped
    const dtf = Number.isFinite(tr.lastNow) ? Math.max(0, now - tr.lastNow) : 0;
    tr.lastNow = now;
    // bigger corrections blend out slower (a 4 m catch-up over ~0.3 s, not a lunge)
    const k = Math.exp(-dtf / (120 + 45 * Math.hypot(tr.ox, tr.oz)));
    tr.ox *= k;
    tr.oz *= k;
    tr.oyaw *= Math.exp(-dtf / 120);
    if (tr.has && tr.wasExtrap && extrap <= 0 && out.s.alive) {
      const ex = tr.lx - (out.x + tr.ox);
      const ez = tr.lz - (out.z + tr.oz);
      if (Math.hypot(ex, ez) < 8) {
        tr.ox += ex;
        tr.oz += ez;
        tr.oyaw = wrap(tr.oyaw + wrap(tr.lyaw - (out.yaw + tr.oyaw)));
      }
    }
    if (!out.s.alive) tr.ox = tr.oz = tr.oyaw = 0;
    tr.wasExtrap = extrap > 0;
    out.x += tr.ox;
    out.z += tr.oz;
    out.yaw += tr.oyaw;
    tr.lx = out.x;
    tr.lz = out.z;
    tr.lyaw = out.yaw;
    tr.has = true;
    return out;
  }
}

function set(o: InterpOut, s: NetState, x: number, y: number, z: number, yaw: number) {
  o.x = x;
  o.y = y;
  o.z = z;
  o.yaw = yaw;
  o.vx = s.vx;
  o.vz = s.vz;
  o.st = s.st;
  o.s = s;
}
