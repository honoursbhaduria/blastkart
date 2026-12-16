import type { Arena } from './arena';

/**
 * Coarse navigation grid for bots on maps with walls between zones (tunnels, channels, berms).
 * Cells are free when a kart (plus margin) fits; A* (8-connected, no corner cutting) gives a cell path, and the
 * bot steers at the farthest path point it can see. Built once per arena (opt-in: arena.nav).
 */
export class NavGrid {
  readonly cell: number;
  readonly n: number;
  readonly half: number;
  /** 1 = drivable */
  readonly free: Uint8Array;
  private g: Float32Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private run = 0;
  private heap: number[] = [];
  private hf: Float32Array;

  constructor(arena: Pick<Arena, 'half' | 'boxes'>, cell = 2, pad = 1.75) {
    this.cell = cell;
    this.half = arena.half;
    this.n = Math.ceil((arena.half * 2) / cell);
    const N = this.n * this.n;
    this.free = new Uint8Array(N);
    this.g = new Float32Array(N);
    this.from = new Int32Array(N);
    this.stamp = new Uint32Array(N);
    this.closed = new Uint32Array(N);
    this.hf = new Float32Array(N);
    for (let j = 0; j < this.n; j++)
      for (let i = 0; i < this.n; i++) {
        const x = this.cx(i), z = this.cx(j);
        let ok = Math.abs(x) < arena.half - pad && Math.abs(z) < arena.half - pad;
        if (ok)
          for (const b of arena.boxes)
            if (x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad) {
              ok = false;
              break;
            }
        this.free[j * this.n + i] = ok ? 1 : 0;
      }
  }

  cx(i: number) {
    return -this.half + (i + 0.5) * this.cell;
  }
  idx(x: number, z: number) {
    const i = Math.min(this.n - 1, Math.max(0, Math.floor((x + this.half) / this.cell)));
    const j = Math.min(this.n - 1, Math.max(0, Math.floor((z + this.half) / this.cell)));
    return j * this.n + i;
  }

  /** Nearest free cell to (x, z) (spiral search), or -1. */
  nearestFree(x: number, z: number) {
    const c = this.idx(x, z);
    if (this.free[c]) return c;
    const ci = c % this.n, cj = (c / this.n) | 0;
    let best = -1, bd = Infinity;
    for (let r = 1; r < 12 && best < 0; r++)
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = ci + di, j = cj + dj;
          if (i < 0 || j < 0 || i >= this.n || j >= this.n) continue;
          const k = j * this.n + i;
          if (!this.free[k]) continue;
          const d = Math.hypot(this.cx(i) - x, this.cx(j) - z);
          if (d < bd) (bd = d), (best = k);
        }
    return best;
  }

  /** World-space path (cell centres, start excluded) from (sx,sz) to (gx,gz); null when unreachable. */
  path(sx: number, sz: number, gx: number, gz: number): { x: number; z: number }[] | null {
    const s = this.nearestFree(sx, sz);
    const t = this.nearestFree(gx, gz);
    if (s < 0 || t < 0) return null;
    if (s === t) return [{ x: gx, z: gz }];
    const n = this.n;
    const run = ++this.run;
    const ti = t % n, tj = (t / n) | 0;
    const h = (k: number) => {
      const dx = Math.abs((k % n) - ti), dz = Math.abs(((k / n) | 0) - tj);
      return (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)) * this.cell;
    };
    const heap = this.heap;
    heap.length = 0;
    const push = (k: number) => {
      heap.push(k);
      let c = heap.length - 1;
      while (c > 0) {
        const p = (c - 1) >> 1;
        if (this.hf[heap[p]] <= this.hf[heap[c]]) break;
        [heap[p], heap[c]] = [heap[c], heap[p]];
        c = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && this.hf[heap[l]] < this.hf[heap[m]]) m = l;
          if (r < heap.length && this.hf[heap[r]] < this.hf[heap[m]]) m = r;
          if (m === c) break;
          [heap[m], heap[c]] = [heap[c], heap[m]];
          c = m;
        }
      }
      return top;
    };
    this.stamp[s] = run;
    this.g[s] = 0;
    this.from[s] = -1;
    this.hf[s] = h(s);
    push(s);
    const D = Math.SQRT2 * this.cell;
    let found = false;
    let iter = 0;
    while (heap.length && iter++ < 40000) {
      const k = pop();
      if (this.closed[k] === run) continue;
      this.closed[k] = run;
      if (k === t) {
        found = true;
        break;
      }
      const ki = k % n, kj = (k / n) | 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const i = ki + di, j = kj + dj;
          if (i < 0 || j < 0 || i >= n || j >= n) continue;
          const q = j * n + i;
          if (!this.free[q] || this.closed[q] === run) continue;
          if (di && dj && (!this.free[kj * n + i] || !this.free[j * n + ki])) continue; // no corner cutting
          const ng = this.g[k] + (di && dj ? D : this.cell);
          if (this.stamp[q] === run && ng >= this.g[q]) continue;
          this.stamp[q] = run;
          this.g[q] = ng;
          this.from[q] = k;
          this.hf[q] = ng + h(q);
          push(q);
        }
    }
    if (!found) return null;
    const out: { x: number; z: number }[] = [];
    for (let k = t; k !== s && k >= 0; k = this.from[k]) out.push({ x: this.cx(k % n), z: this.cx((k / n) | 0) });
    out.reverse();
    out[out.length - 1] = { x: gx, z: gz };
    return out;
  }
}
