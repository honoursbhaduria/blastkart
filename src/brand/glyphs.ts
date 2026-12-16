/**
 * Custom-lettered glyphs for the BLASTKART ARENA wordmark. Drawn, not typed: no font dependency.
 *
 * Construction (upright design grid, cap height 100, baseline y = 100):
 * - Stems 24, bars 19 (horizontals lighter than verticals so the colour reads even), diagonals tuned per glyph.
 * - ONE cut direction: every chamfer and every right-facing terminal is cut "\" at 45 degrees (top-right and
 *   bottom-left corners). Terminals elsewhere are square.
 * - Counters of B, R and A are forward-pointing wedges (the boost arrow), not boxes.
 * - Sharp ink traps (marked `t`) notch every concave junction so the joins stay open at small sizes and read
 *   as engineered at shutter size.
 * - The 12 degree lean is baked into the coordinates by `lean()` at path-build time (no CSS/SVG skew), and
 *   diagonals are re-weighted for it (the upright grid alone would make "/" strokes thin and "\" strokes heavy).
 */
export const CAP = 100;
export const LEAN = Math.tan((12 * Math.PI) / 180); // 0.2126

type Pt = [number, number] | [number, number, 't'];
export interface Glyph {
  w: number;
  /** outer contour(s) then holes; even-odd */
  polys: Pt[][];
}

const TRAP_A = 1.8; // notch mouth (along each edge)
const TRAP_D = 4.2; // notch depth into the ink

/** Replace flagged corners with a sharp ink-trap notch cut away from the counter. */
function trapped(poly: Pt[]): [number, number][] {
  const out: [number, number][] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    if (p[2] !== 't') {
      out.push([p[0], p[1]]);
      continue;
    }
    const a = poly[(i - 1 + n) % n];
    const b = poly[(i + 1) % n];
    const e1 = norm(a[0] - p[0], a[1] - p[1]);
    const e2 = norm(b[0] - p[0], b[1] - p[1]);
    const bis = norm(e1[0] + e2[0], e1[1] + e2[1]);
    out.push([p[0] + e1[0] * TRAP_A, p[1] + e1[1] * TRAP_A]);
    out.push([p[0] - bis[0] * TRAP_D, p[1] - bis[1] * TRAP_D]);
    out.push([p[0] + e2[0] * TRAP_A, p[1] + e2[1] * TRAP_A]);
  }
  return out;
}
function norm(x: number, y: number): [number, number] {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

const f = (v: number) => String(Math.round(v * 100) / 100);

/** Path data for a glyph at (x, y0) scaled by s, with the lean baked in (shear about the baseline). */
export function glyphPath(g: Glyph, x = 0, y0 = 0, s = 1, opts: { traps?: boolean; lean?: boolean; base?: number } = {}) {
  const k = opts.lean === false ? 0 : LEAN;
  x += ((opts.base ?? y0 + CAP * s) - (y0 + CAP * s)) * k; // shear about the lock-up's common baseline
  return g.polys
    .map((poly) => {
      const pts = opts.traps === false ? poly.map((p) => [p[0], p[1]] as [number, number]) : trapped(poly);
      return 'M' + pts.map(([px, py]) => `${f(x + (px + (CAP - py) * k) * s)} ${f(y0 + py * s)}`).join('L') + 'Z';
    })
    .join('');
}

// -------------------------------------------------------------------------------------------- glyphs
export const GLYPHS: Record<string, Glyph> = {
  B: {
    w: 80,
    polys: [
      [[0, 0], [64, 0], [77, 13], [77, 38], [69, 47], [80, 56], [80, 100], [13, 100], [0, 87]],
      [[24, 18], [24, 40], [56, 29]],
      [[24, 58], [24, 82], [59, 70]],
    ],
  },
  // small-size B (favicon / <= 32 px): same outline, counters opened up and bars thinned so they survive 16 px
  b: {
    w: 80,
    polys: [
      [[0, 0], [62, 0], [78, 16], [78, 38], [70, 48], [80, 58], [80, 100], [16, 100], [0, 84]],
      [[25, 15], [25, 42], [62, 28.5]],
      [[25, 57], [25, 85], [64, 71]],
    ],
  },
  L: {
    w: 66,
    polys: [[[0, 0], [24, 0], [24, 81, 't'], [47, 81], [66, 100], [13, 100], [0, 87]]],
  },
  A: {
    w: 78,
    polys: [
      [[0, 0], [58, 0], [78, 20], [78, 100], [54, 100], [54, 74, 't'], [24, 74, 't'], [24, 100], [0, 100]],
      [[24, 19], [24, 56], [54, 37.5]],
    ],
  },
  S: {
    w: 76,
    polys: [[[0, 0], [57, 0], [76, 19], [24, 19, 't'], [24, 40.5], [76, 40.5], [76, 100], [19, 100], [0, 81], [52, 81, 't'], [52, 59.5], [0, 59.5]]],
  },
  T: {
    w: 74,
    polys: [[[0, 0], [55, 0], [74, 19], [49, 19, 't'], [49, 100], [25, 100], [25, 19, 't'], [0, 19]]],
  },
  K: {
    w: 80,
    polys: [
      [
        [0, 0], [24, 0], [24, 35, 't'], [50, 0], [79, 0], [45, 47, 't'], [80, 100], [52, 100], [24, 58, 't'], [24, 100], [13, 100], [0, 87],
      ],
    ],
  },
  R: {
    w: 80,
    polys: [
      [[0, 0], [62, 0], [77, 15], [77, 42], [69, 51], [81, 100], [57, 100], [47, 66, 't'], [24, 66, 't'], [24, 100], [13, 100], [0, 87]],
      [[24, 18], [24, 48], [55, 33]],
    ],
  },
  E: {
    w: 68,
    polys: [
      [[0, 0], [49, 0], [68, 19], [24, 19, 't'], [24, 40.5], [44, 40.5], [63, 59.5], [24, 59.5, 't'], [24, 81], [49, 81], [68, 100], [13, 100], [0, 87]],
    ],
  },
  N: {
    w: 80,
    polys: [[[0, 0], [27, 0], [56, 50, 't'], [56, 0], [80, 0], [80, 100], [53, 100], [24, 50, 't'], [24, 100], [13, 100], [0, 87]]],
  },
};

/** Pair kerning (design units, added to the base gap). Optical: open joins tighten, flat-to-flat opens. */
const KERN: Record<string, number> = {
  LA: -2, // L's foot reaches the baseline, the open shoulder above is optical space
  TK: -2,
  KA: -4,
  AS: 0,
  ST: -1,
  RT: -3,
  AR: 1,
  BL: 1,
  RE: 0,
  EN: 1,
  NA: 0,
};

/** Lays out a word. Returns combined path data (lean baked in) and the advance width (unslanted). */
export function setWord(word: string, opts: { x?: number; y?: number; s?: number; gap?: number; traps?: boolean; base?: number } = {}) {
  const s = opts.s ?? 1;
  const gap = opts.gap ?? 6;
  let x = 0;
  const d: string[] = [];
  const parts: string[] = [];
  for (let i = 0; i < word.length; i++) {
    const g = GLYPHS[word[i]];
    if (!g) {
      x += 40;
      continue;
    }
    const gp = glyphPath(g, (opts.x ?? 0) + x * s, opts.y ?? 0, s, { traps: opts.traps, base: opts.base });
    d.push(gp);
    parts.push(gp);
    x += g.w + (i < word.length - 1 ? gap + (KERN[word[i] + word[i + 1]] ?? 0) : 0);
  }
  return { d: d.join(''), parts, width: x * s, height: CAP * s, lean: CAP * s * LEAN };
}

/** Any upright polygon(s) with the lean baked in, sheared about baseline `base`. */
export function leanPath(polys: [number, number][][], base: number) {
  return polys.map((p) => 'M' + p.map(([x, y]) => `${f(x + (base - y) * LEAN)} ${f(y)}`).join('L') + 'Z').join('');
}
