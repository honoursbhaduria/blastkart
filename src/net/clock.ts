/**
 * Estimate of (server clock - local clock) from ping replies (pure: unit tested in dev/net/interp.test.mjs).
 *
 * Each reply gives one guess: serverTime + rtt / 2 - localNow. That guess is only as good as the round trip was
 * short and symmetric. A reply that waited in a frozen page (a match being built, a shader compile, a phone that
 * stalled) or behind a network spike has a huge "rtt", and half of that delay lands in the guess as clock error.
 *
 * Averaging every reply (what this replaced) let one 16 s freeze pull the clock back by more than a second. Senders
 * stamp their kart states with this clock, so their states then looked OLDER than the ones other players already
 * had and were dropped as out-of-order: the kart stood frozen / stayed hidden / hung mid-wreck on every other
 * screen until the clock recovered. A viewer with a skewed clock drew everybody seconds in the past.
 *
 * Now: the reply with the shortest round trip of the last `WINDOW` is the trustworthy one; the estimate slews
 * toward it a few ms at a time (never a visible step) and only jumps when it is plainly wrong.
 */
const WINDOW = 10; // replies (one per 2 s): ~20 s of history
/** a round trip this long says nothing about the clock once any estimate exists */
const MAX_RTT = 1500;
/** per-reply slew limit (ms): far below the 50 ms state interval, so stamps always stay in order */
const SLEW = 12;
/** estimate is this far off the best reply: stop slewing, take it */
const SNAP = 400;

export class ClockSync {
  /** server clock - local clock (ms) */
  offset = 0;
  /** replies accepted since the last reset */
  n = 0;
  private win: { rtt: number; off: number }[] = [];
  private seeded = false;

  /** new connection. `initial`: first guess (welcome's server time - local now: late by the downlink latency) */
  reset(initial?: number) {
    this.win.length = 0;
    this.n = 0;
    this.seeded = initial !== undefined && Number.isFinite(initial);
    this.offset = this.seeded ? (initial as number) : 0;
  }

  /** one ping reply: its round trip (ms), the server time it carried, and the local time it was read at */
  add(rtt: number, serverT: number, nowL: number) {
    if (!(rtt >= 0) || !Number.isFinite(rtt) || !Number.isFinite(serverT) || !Number.isFinite(nowL)) return;
    if (rtt > MAX_RTT && (this.seeded || this.win.length)) return;
    this.win.push({ rtt, off: serverT + rtt / 2 - nowL });
    if (this.win.length > WINDOW) this.win.shift();
    let best = this.win[0];
    for (const s of this.win) if (s.rtt < best.rtt) best = s;
    this.n++;
    const d = best.off - this.offset;
    if (!this.seeded || this.n < 3 || Math.abs(d) > SNAP) this.offset = best.off;
    else this.offset += Math.max(-SLEW, Math.min(SLEW, d));
    this.seeded = true;
  }
}
