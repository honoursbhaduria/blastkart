// Canvas-painted liveries, helmet designs and race-suit atlases.
// All textures are cached per look (same look => same texture object).
import * as THREE from 'three';
import type { KartLook } from './kart';
import { canvas, tex } from './meshKit';
import { BODIES, HELMET_DESIGNS } from './cosmetics';
import { paintSignatureHelmet } from './helmetPaint';

export interface Palette {
  paint: THREE.Color;
  accent: THREE.Color;
  pop: THREE.Color;
}

/** Caps albedo at ~0.9 so ACES + grading never blows out (white paint/helmets). */
export function capAlbedo(c: THREE.Color, max = 0.88) {
  const m = Math.max(c.r, c.g, c.b);
  if (m > max) c.multiplyScalar(max / m);
  return c;
}

export function palette(paint: string, accentHex?: string): Palette {
  const p = capAlbedo(new THREE.Color(paint));
  const hsl = { h: 0, s: 0, l: 0 };
  p.getHSL(hsl);
  const accent = accentHex
    ? capAlbedo(new THREE.Color(accentHex))
    : new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s * 0.55), Math.min(0.09, hsl.l * 0.25 + 0.03));
  // natural contrast tone for pinstripes / trims
  const pop = hsl.l > 0.6 && hsl.s < 0.3 ? new THREE.Color(0x3b3f46) : new THREE.Color(0xc9ccd1);
  return { paint: p, accent, pop };
}

export const css = (c: THREE.Color) => '#' + c.getHexString();
const shade = (c: THREE.Color, k: number) => css(c.clone().multiplyScalar(k));
const mix = (a: THREE.Color, b: THREE.Color, t: number) => css(a.clone().lerp(b, t));

/** Small deterministic RNG so patterns are stable per number. */
function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Draws in metric units centred at (px,py) of the atlas. */
function decal(g: CanvasRenderingContext2D, px: number, py: number, sx: number, sy: number, rot: number, fn: () => void) {
  g.save();
  g.translate(px, py);
  g.scale(sx, sy);
  g.rotate(rot);
  fn();
  g.restore();
}

function roundel(g: CanvasRenderingContext2D, n: number, r: number, pal: Palette) {
  g.fillStyle = '#e2e2df';
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = r * 0.12;
  g.strokeStyle = css(pal.pop);
  g.beginPath();
  g.arc(0, 0, r * 0.9, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#0c0d10';
  g.font = `italic 900 ${r * 1.25}px "Arial Black", Impact, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 0, r * 0.08, r * 1.6);
}

function numberBoard(g: CanvasRenderingContext2D, n: number, w: number, h: number, pal: Palette, plate = '#e2e2df') {
  g.fillStyle = plate;
  const r = h * 0.12;
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, r);
  g.fill();
  g.strokeStyle = css(pal.accent);
  g.lineWidth = h * 0.06;
  g.stroke();
  g.fillStyle = '#0c0d10';
  g.font = `italic 900 ${h * 0.82}px "Arial Black", Impact, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 0, h * 0.04, w * 0.9);
}

/** Fictional works sponsor (Voltara Works livery): slanted twin-bar mark + condensed wordmark, ~w metres wide. */
function voltaraMark(g: CanvasRenderingContext2D, w: number, pal: Palette) {
  const h = w * 0.2;
  g.fillStyle = css(pal.paint);
  for (let k = 0; k < 2; k++) {
    const x = -w / 2 + k * h * 0.42;
    g.beginPath();
    g.moveTo(x + h * 0.3, -h / 2);
    g.lineTo(x + h * 0.58, -h / 2);
    g.lineTo(x + h * 0.28, h / 2);
    g.lineTo(x, h / 2);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#16171b';
  g.font = `italic 900 ${h * 0.95}px "Arial Black", Impact, sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('VOLTARA', -w / 2 + h * 1.05, h * 0.04, w - h * 1.1);
}

export interface LiveryLayout {
  tubLen: number; // z extent of tub loft
  tubPerim: number; // approx perimeter (m)
  noseZ: number; // fraction 0..1 along tub for the nose roundel
  podLen: number;
  podPerim: number;
}

/** A painted region of the atlas. t: 0 rear -> 1 front. s: 0 bottom, .25 right, .5 top, .75 left. */
interface Region {
  x0: number;
  y0: number;
  w: number;
  h: number;
  len: number; // metres along t
  perim: number; // metres around s
  side: 'tub' | 'right' | 'left';
}
const X = (R: Region, t: number) => R.x0 + t * R.w;
const Y = (R: Region, s: number) => R.y0 + s * R.h;

function poly(g: CanvasRenderingContext2D, R: Region, pts: [number, number][]) {
  g.beginPath();
  pts.forEach(([t, s], i) => (i ? g.lineTo(X(R, t), Y(R, s)) : g.moveTo(X(R, t), Y(R, s))));
  g.closePath();
  g.fill();
}
function band(g: CanvasRenderingContext2D, R: Region, s0: number, s1: number, t0 = 0, t1 = 1) {
  g.fillRect(X(R, t0), Y(R, s0), (t1 - t0) * R.w, (s1 - s0) * R.h);
}
/** Outer-face centre s of a region (pods only have one visible flank). */
const flanks = (R: Region) => (R.side === 'tub' ? [0.25, 0.75] : R.side === 'right' ? [0.25] : [0.75]);

let _weave: HTMLCanvasElement | null = null;
function weavePattern(g: CanvasRenderingContext2D) {
  if (!_weave) {
    const [c, w] = canvas(16, 16);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        w.fillStyle = (i + j) % 2 ? '#1d1f24' : '#33363d';
        w.fillRect(i * 4, j * 4, 4, 4);
        w.fillStyle = 'rgba(0,0,0,.35)';
        w.fillRect(i * 4, j * 4 + 3, 4, 1);
      }
    _weave = c;
  }
  return g.createPattern(_weave, 'repeat')!;
}

type Painter = (g: CanvasRenderingContext2D, R: Region, pal: Palette, rand: () => number) => void;

const PATTERNS: Record<string, Painter> = {
  stripes(g, R, pal) {
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.16);
    band(g, R, 0.84, 1);
    for (const [base, sg] of [
      [0.16, 1],
      [0.84, -1],
    ] as const)
      poly(g, R, [
        [0, base],
        [0, base + sg * 0.12],
        [0.37, base + sg * 0.05],
        [0.6, base],
      ]);
    g.fillStyle = '#e0e0dd';
    band(g, R, 0.5 - 0.064, 0.5 - 0.036);
    band(g, R, 0.5 + 0.036, 0.5 + 0.064);
    g.fillStyle = css(pal.pop);
    band(g, R, 0.2, 0.205);
    band(g, R, 0.795, 0.8);
  },
  board(g, R, pal) {
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.1);
    band(g, R, 0.9, 1);
    g.fillStyle = css(pal.pop);
    band(g, R, 0.115, 0.122);
    band(g, R, 0.878, 0.885);
  },
  fade(g, R, pal) {
    const grd = g.createLinearGradient(X(R, 0), 0, X(R, 1), 0);
    grd.addColorStop(0, css(pal.accent));
    grd.addColorStop(0.25, css(pal.accent));
    grd.addColorStop(0.7, css(pal.paint));
    g.fillStyle = grd;
    g.fillRect(R.x0, R.y0, R.w, R.h);
    // speed dashes dissolving into the dark tail
    g.fillStyle = css(pal.paint);
    for (let k = 0; k < 14; k++) {
      const s = 0.12 + (k / 14) * 0.76;
      const t1 = 0.42 + ((k * 37) % 11) / 40;
      band(g, R, s, s + 0.006, t1 - 0.25, t1);
    }
  },
  retro(g, R, pal) {
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.14);
    band(g, R, 0.86, 1);
    const lines: [number, string][] = [
      [0.0, '#d9cfb3'],
      [0.018, '#c8582a'],
      [0.034, '#d9cfb3'],
    ];
    for (const f of flanks(R))
      for (const [o, col] of lines) {
        g.fillStyle = col;
        band(g, R, f - 0.07 + o, f - 0.07 + o + 0.009, 0.04, 0.97);
      }
    g.fillStyle = '#d9cfb3';
    band(g, R, 0.495, 0.505);
  },
  chevron(g, R, pal) {
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.12);
    band(g, R, 0.88, 1);
    const centers = [...flanks(R), ...(R.side === 'tub' ? [0.5] : [])];
    for (const c of centers) {
      const half = c === 0.5 ? 0.12 : 0.15;
      for (let k = 0; k < 3; k++) {
        const t = 0.3 + k * 0.17;
        const d = 0.09;
        g.fillStyle = k === 1 ? css(pal.pop) : css(pal.accent);
        poly(g, R, [
          [t, c - half],
          [t + d, c],
          [t, c + half],
          [t - 0.05, c + half],
          [t + d - 0.05, c],
          [t - 0.05, c - half],
        ]);
      }
    }
  },
  carbon2(g, R, pal) {
    g.save();
    g.fillStyle = weavePattern(g);
    band(g, R, 0, 0.26);
    band(g, R, 0.74, 1);
    for (const [s0, sg] of [
      [0.26, 1],
      [0.74, -1],
    ] as const)
      poly(g, R, [
        [0, s0],
        [0.55, s0],
        [0.75, s0 + sg * 0.1],
        [1, s0 + sg * 0.12],
        [1, s0 - sg * 0.26],
        [0, s0 - sg * 0.26],
      ]);
    g.restore();
    g.fillStyle = css(pal.pop);
    for (const f of [0.26, 0.74]) band(g, R, f - 0.004, f + 0.004, 0, 0.55);
  },
  hazard(g, R, pal) {
    for (const [s0, s1] of [
      [0.06, 0.2],
      [0.8, 0.94],
    ] as const) {
      g.save();
      g.beginPath();
      g.rect(R.x0, Y(R, s0), R.w, (s1 - s0) * R.h);
      g.clip();
      g.fillStyle = '#d9a514';
      g.fillRect(R.x0, Y(R, s0), R.w, (s1 - s0) * R.h);
      g.fillStyle = '#141519';
      const step = R.w / (R.len / 0.07);
      for (let x = R.x0 - R.h; x < R.x0 + R.w + R.h; x += step * 2) {
        g.beginPath();
        g.moveTo(x, Y(R, s1));
        g.lineTo(x + step, Y(R, s1));
        g.lineTo(x + step + (s1 - s0) * R.h, Y(R, s0));
        g.lineTo(x + (s1 - s0) * R.h, Y(R, s0));
        g.fill();
      }
      g.restore();
    }
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.06);
    band(g, R, 0.94, 1);
  },
  checker(g, R, pal, rand) {
    const cw = R.w / (R.len / 0.05);
    const ch = R.h / (R.perim / 0.05);
    for (let x = 0; x * cw < R.w; x++) {
      const t = (x * cw) / R.w;
      const keep = 1 - Math.min(1, Math.max(0, (t - 0.05) / 0.6));
      for (let y = 0; y * ch < R.h; y++) {
        if ((x + y) % 2) continue;
        if (rand() > keep * keep * 1.1) continue;
        g.fillStyle = y % 4 === 0 ? '#e0e0dd' : css(pal.accent);
        g.fillRect(R.x0 + x * cw, R.y0 + y * ch, cw + 0.5, ch + 0.5);
      }
    }
  },
  slash(g, R, pal) {
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.1);
    band(g, R, 0.9, 1);
    for (const f of flanks(R))
      for (let k = 0; k < 3; k++) {
        const t = 0.32 + k * 0.1;
        g.fillStyle = css(pal.accent);
        poly(g, R, [
          [t, f - 0.17],
          [t + 0.03, f - 0.17],
          [t + 0.2, f + 0.17],
          [t + 0.13, f + 0.17],
        ]);
        g.fillStyle = css(pal.pop);
        poly(g, R, [
          [t + 0.03, f - 0.17],
          [t + 0.04, f - 0.17],
          [t + 0.21, f + 0.17],
          [t + 0.2, f + 0.17],
        ]);
      }
  },
  hexcamo(g, R, pal, rand) {
    const tones = [shade(pal.paint, 0.72), css(pal.accent), mix(pal.paint, pal.pop, 0.25), shade(pal.paint, 0.88)];
    const r = 0.045; // metres
    const sx = R.w / R.len;
    const sy = R.h / R.perim;
    const dx = r * 1.5;
    const dy = r * Math.sqrt(3);
    for (let i = -1; i * dx < R.len + r; i++)
      for (let j = -1; j * dy < R.perim + r; j++) {
        const roll = rand();
        if (roll < 0.45) continue;
        const cx = i * dx;
        const cy = j * dy + (i % 2 ? dy / 2 : 0);
        g.fillStyle = tones[Math.floor(rand() * tones.length)];
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          const px = R.x0 + (cx + Math.cos(a) * r * 0.94) * sx;
          const py = R.y0 + (cy + Math.sin(a) * r * 0.94) * sy;
          k ? g.lineTo(px, py) : g.moveTo(px, py);
        }
        g.closePath();
        g.fill();
      }
  },
  digicamo(g, R, pal, rand) {
    const tones = [shade(pal.paint, 0.62), css(pal.accent), shade(pal.paint, 0.82), mix(pal.paint, pal.pop, 0.35)];
    const px = 0.022;
    const cw = R.w / (R.len / px);
    const ch = R.h / (R.perim / px);
    // blob seeds, rasterised into pixels
    const seeds = Array.from({ length: 70 }, () => ({ t: rand(), s: rand(), r: 0.04 + rand() * 0.08, c: tones[Math.floor(rand() * 4)] }));
    for (let x = 0; x * cw < R.w; x++)
      for (let y = 0; y * ch < R.h; y++) {
        const t = (x * cw) / R.w;
        const s = (y * ch) / R.h;
        for (const sd of seeds) {
          const dt = (t - sd.t) * R.len;
          const ds = (s - sd.s) * R.perim;
          if (dt * dt + ds * ds < sd.r * sd.r * (0.7 + rand() * 0.5)) {
            g.fillStyle = sd.c;
            g.fillRect(R.x0 + x * cw, R.y0 + y * ch, cw + 0.5, ch + 0.5);
            break;
          }
        }
      }
  },
  shard(g, R, pal, rand) {
    const tones = [shade(pal.paint, 0.8), shade(pal.paint, 1.0), css(pal.accent), shade(pal.paint, 0.65)];
    const n = 9;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < 4; j++) {
        const t0 = i / n;
        const t1 = (i + 1) / n;
        const s0 = j / 4;
        const s1 = (j + 1) / 4;
        const jt = () => (rand() - 0.5) * 0.06;
        const m: [number, number] = [(t0 + t1) / 2 + jt(), (s0 + s1) / 2 + jt()];
        const tri: [number, number][][] = [
          [[t0, s0], [t1, s0], m],
          [[t1, s0], [t1, s1], m],
          [[t1, s1], [t0, s1], m],
          [[t0, s1], [t0, s0], m],
        ];
        for (const tr of tri) {
          if (rand() < 0.5) continue;
          g.fillStyle = tones[Math.floor(rand() * tones.length)];
          poly(g, R, tr);
        }
      }
    g.strokeStyle = css(pal.pop);
    g.lineWidth = 1.5;
    g.globalAlpha = 0.5;
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      g.moveTo(X(R, rand()), Y(R, 0));
      g.lineTo(X(R, rand()), Y(R, 1));
      g.stroke();
    }
    g.globalAlpha = 1;
  },
  flames(g, R, pal, rand) {
    // dark base so the heat reads
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.22);
    band(g, R, 0.78, 1);
    const centers = [...flanks(R), ...(R.side === 'tub' ? [0.5] : [])];
    const layers: [string, string, number][] = [
      ['rgba(150,20,8,0.95)', 'rgba(150,20,8,0)', 1.0],
      ['rgba(235,90,20,0.95)', 'rgba(235,90,20,0)', 0.78],
      ['rgba(255,190,60,0.95)', 'rgba(255,190,60,0)', 0.55],
      ['rgba(255,240,190,0.9)', 'rgba(255,240,190,0)', 0.32],
    ];
    for (const c of centers) {
      const span = c === 0.5 ? 0.1 : 0.2;
      const tongues = Array.from({ length: 7 }, (_, i) => ({
        s: c - span + (i / 6) * span * 2 + (rand() - 0.5) * 0.02,
        len: 0.35 + rand() * 0.3,
        wob: (rand() - 0.5) * 0.08,
      }));
      for (const [c0, c1, k] of layers) {
        for (const tg of tongues) {
          const t0 = 0.98;
          const t1 = t0 - tg.len * k;
          const wdt = span * 0.24 * (0.5 + k * 0.6);
          const grd = g.createLinearGradient(X(R, t0), 0, X(R, t1), 0);
          grd.addColorStop(0, c0);
          grd.addColorStop(0.75, c0);
          grd.addColorStop(1, c1);
          g.fillStyle = grd;
          g.beginPath();
          g.moveTo(X(R, t0), Y(R, tg.s - wdt));
          g.bezierCurveTo(
            X(R, t0 - (t0 - t1) * 0.4), Y(R, tg.s - wdt * 1.2 + tg.wob),
            X(R, t0 - (t0 - t1) * 0.75), Y(R, tg.s - wdt * 0.3 - tg.wob),
            X(R, t1), Y(R, tg.s + tg.wob * 1.5),
          );
          g.bezierCurveTo(
            X(R, t0 - (t0 - t1) * 0.7), Y(R, tg.s + wdt * 0.5 + tg.wob),
            X(R, t0 - (t0 - t1) * 0.35), Y(R, tg.s + wdt * 1.1),
            X(R, t0), Y(R, tg.s + wdt),
          );
          g.closePath();
          g.fill();
        }
      }
    }
  },
  flake(g, R, pal, rand) {
    const img = g.getImageData(R.x0, R.y0, R.w, R.h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = rand();
      const k = n > 0.985 ? 1.5 : n < 0.02 ? 0.6 : 0.92 + n * 0.16;
      d[i] = Math.min(255, d[i] * k);
      d[i + 1] = Math.min(255, d[i + 1] * k);
      d[i + 2] = Math.min(255, d[i + 2] * k);
    }
    g.putImageData(img, R.x0, R.y0);
    g.fillStyle = css(pal.accent);
    band(g, R, 0, 0.08);
    band(g, R, 0.92, 1);
    g.fillStyle = css(pal.pop);
    band(g, R, 0.485, 0.495);
    band(g, R, 0.505, 0.515);
  },
  // ---- season two liveries: one bold, high-contrast idea each (black / white as the second colours)
  duotone(g, R) {
    // black front half over the top, paint behind, split by a raked white belt; black sills
    g.fillStyle = '#16171b';
    band(g, R, 0, 0.14);
    band(g, R, 0.86, 1);
    poly(g, R, [[0.5, 0], [1, 0], [1, 1], [0.5, 1], [0.6, 0.5]]);
    g.fillStyle = '#e8e8e4';
    poly(g, R, [[0.44, 0], [0.5, 0], [0.6, 0.5], [0.5, 1], [0.44, 1], [0.54, 0.5]]);
  },
  lanebar(g, R, pal) {
    g.fillStyle = '#16171b';
    band(g, R, 0, 0.1);
    band(g, R, 0.9, 1);
    const c = R.side === 'tub' ? 0.5 : R.side === 'right' ? 0.3 : 0.7;
    const w = R.side === 'tub' ? 0.11 : 0.1;
    band(g, R, c - w - 0.022, c + w + 0.022);
    g.fillStyle = '#e8e8e4';
    band(g, R, c - w, c + w);
    g.fillStyle = css(pal.paint);
    band(g, R, c - 0.012, c + 0.012, 0.04, 0.96);
  },
  arrowline(g, R) {
    g.fillStyle = '#16171b';
    band(g, R, 0, 0.12);
    band(g, R, 0.88, 1);
    const arrow = (c: number, t: number, half: number, d: number, col: string) => {
      g.fillStyle = col;
      poly(g, R, [[t, c - half], [t + d, c], [t, c + half], [t - d * 0.6, c + half], [t + d * 0.4, c], [t - d * 0.6, c - half]]);
    };
    const centers = R.side === 'tub' ? [0.5, 0.25, 0.75] : flanks(R);
    for (const c of centers) {
      const half = c === 0.5 ? 0.3 : 0.13;
      for (let k = 0; k < 3; k++) arrow(c, 0.22 + k * 0.22, half, c === 0.5 ? 0.2 : 0.16, c === 0.5 ? (k % 2 ? '#e8e8e4' : '#16171b') : k % 2 ? '#16171b' : '#e8e8e4');
    }
  },
  apexsplit(g, R) {
    const K = '#16171b';
    const Wt = '#e8e8e4';
    if (R.side === 'tub') {
      const edge = (t: number) => 0.4 - 0.24 * t;
      g.fillStyle = K;
      poly(g, R, [[0, edge(0)], [1, edge(1)], [1, 1], [0, 1]]);
      g.fillStyle = Wt;
      poly(g, R, [[0, edge(0) - 0.03], [1, edge(1) - 0.03], [1, edge(1) - 0.008], [0, edge(0) - 0.008]]);
    } else if (R.side === 'left') {
      g.fillStyle = K;
      band(g, R, 0, 1);
      g.fillStyle = Wt;
      band(g, R, 0.84, 0.87);
    } else {
      g.fillStyle = K;
      poly(g, R, [[0, 0.46], [1, 0.3], [1, 1], [0, 1]]);
      band(g, R, 0, 0.1);
      g.fillStyle = Wt;
      poly(g, R, [[0, 0.42], [1, 0.26], [1, 0.285], [0, 0.445]]);
    }
  },
  nightstint(g, R, pal) {
    g.fillStyle = '#17181c';
    band(g, R, 0, 1);
    g.fillStyle = css(pal.paint);
    band(g, R, 0.46, 0.54);
    for (const f of flanks(R)) band(g, R, f - 0.17, f - 0.13, 0.0, 1);
    g.fillStyle = '#e8d24a';
    band(g, R, 0.44, 0.46);
    band(g, R, 0.54, 0.56);
    if (R.side === 'tub') band(g, R, 0, 1, 0.86, 0.95); // yellow nose band
  },
  facet(g, R, pal, rand) {
    const tones = [css(pal.paint), css(pal.paint), '#16171b', '#e8e8e4', shade(pal.paint, 0.55)];
    const cell = 0.17;
    const nx = Math.ceil(R.len / cell);
    const ny = Math.ceil(R.perim / cell);
    const jit: number[][] = [];
    for (let i = 0; i <= nx; i++) {
      jit[i] = [];
      for (let j = 0; j <= ny; j++) jit[i][j] = (rand() - 0.5) * 0.6;
    }
    const P = (i: number, j: number): [number, number] => [Math.min(1, Math.max(0, (i + (i > 0 && i < nx ? jit[i][j] : 0)) / nx)), Math.min(1, Math.max(0, (j + (j > 0 && j < ny ? jit[i][j] : 0)) / ny))];
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const flip = rand() > 0.5;
        const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
        for (const tri of flip ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
          g.fillStyle = tones[Math.floor(rand() * tones.length)];
          g.beginPath();
          tri.forEach(([t, sv], k) => (k ? g.lineTo(X(R, t), Y(R, sv)) : g.moveTo(X(R, t), Y(R, sv))));
          g.closePath();
          g.fill();
          g.strokeStyle = g.fillStyle;
          g.lineWidth = 1.5;
          g.stroke();
        }
      }
  },
  telemetry(g, R, pal) {
    g.fillStyle = '#16171b';
    band(g, R, 0, 0.08);
    band(g, R, 0.92, 1);
    for (const f of flanks(R)) {
      g.fillStyle = '#16171b';
      band(g, R, f - 0.13, f + 0.13, 0.02, 0.98);
      g.fillStyle = '#5a5f69';
      for (let t = 0.05; t < 0.96; t += 0.025) band(g, R, f + 0.1, f + 0.12, t, t + 0.004);
      for (const [col, w] of [[css(pal.paint), 12], ['#e8e8e4', 4]] as const) {
        g.strokeStyle = col;
        g.lineWidth = w;
        g.beginPath();
        let k = 0;
        for (let t = 0.04; t < 0.96; t += 0.06) {
          const v = f + Math.sin(t * 17) * 0.05 + Math.sin(t * 41) * 0.025;
          if (k++) g.lineTo(X(R, t), Y(R, v));
          else g.moveTo(X(R, t), Y(R, v));
          g.lineTo(X(R, t + 0.06), Y(R, v));
        }
        g.stroke();
      }
    }
  },
  voltara(g, R, pal) {
    // works white, a huge paint-colour sweep on each flank, black sills
    g.fillStyle = '#e8e8e4';
    band(g, R, 0, 1);
    g.fillStyle = '#16171b';
    band(g, R, 0, 0.08);
    band(g, R, 0.92, 1);
    for (const f of flanks(R)) {
      const dir = f < 0.5 ? 1 : -1; // toward the top
      g.fillStyle = css(pal.paint);
      poly(g, R, [[0, f - dir * 0.17], [0.3, f - dir * 0.17], [0.95, f + dir * 0.16], [0.6, f + dir * 0.16], [0, f + dir * 0.02]]);
      g.fillStyle = '#16171b';
      poly(g, R, [[0.31, f - dir * 0.17], [0.36, f - dir * 0.17], [1, f + dir * 0.16], [0.96, f + dir * 0.16]]);
    }
    if (R.side === 'tub') {
      g.fillStyle = css(pal.paint);
      band(g, R, 0.47, 0.53);
    }
  },
};
export const LIVERY_IDS = Object.keys(PATTERNS);

const _livTex = new Map<string, THREE.Texture>();

const SPONSORS = ['TORQLINE', 'VANTA OIL', 'HEXCORE', 'NORDLUX', 'GRIDLOCK', 'SPARKWERK', 'FERRUM', 'OCTANE 9'];
/** Race-machine finishing pass over a livery atlas: shut lines, fasteners, sponsor badges, grime in the lower recesses. */
function raceFinish(g: CanvasRenderingContext2D, regions: Region[], L: LiveryLayout, rand: () => number, pal: Palette) {
  const tub = regions[0];
  // ---- panel shut lines: dark groove + soft highlight on the leading lip
  const seam = (R: Region, t: number) => {
    const x = X(R, t);
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(x - 1, R.y0, 2, R.h);
    g.fillStyle = 'rgba(255,255,255,0.13)';
    g.fillRect(x + 1, R.y0, 1, R.h);
  };
  for (const t of [0.3, 0.64]) seam(tub, t);
  for (const R of regions.slice(1)) for (const t of [0.12, 0.88]) seam(R, t);
  // longitudinal split line low on the tub flanks (upper/lower body halves)
  for (const sv of [0.2, 0.8]) {
    g.fillStyle = 'rgba(0,0,0,0.4)';
    g.fillRect(tub.x0, Y(tub, sv) - 1, tub.w, 2);
  }
  // ---- fasteners where bodywork meets the frame
  const rivet = (x: number, y: number) => {
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.beginPath();
    g.arc(x, y, 2.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(235,235,235,0.75)';
    g.beginPath();
    g.arc(x - 0.5, y - 0.5, 1.5, 0, Math.PI * 2);
    g.fill();
  };
  for (const sv of [0.17, 0.83]) for (let t = 0.04; t < 0.98; t += 0.045) rivet(X(tub, t), Y(tub, sv));
  for (const R of regions.slice(1)) {
    const outer = R.side === 'right' ? 0.25 : 0.75;
    for (const ds of [-0.14, 0.14]) for (let t = 0.06; t < 0.95; t += 0.07) rivet(X(R, t), Y(R, outer + ds));
  }
  // ---- fictional sponsor badges (orientation matches the side they sit on)
  const badge = (R: Region, t: number, sv: number, rot: number, name: string, dark: boolean, sx: number, sy: number) =>
    decal(g, X(R, t), Y(R, sv), sx, sy, rot, () => {
      const w = 0.03 + name.length * 0.0125;
      g.fillStyle = dark ? '#16171b' : '#ecebe6';
      g.beginPath();
      g.roundRect(-w / 2, -0.016, w, 0.032, 0.006);
      g.fill();
      g.fillStyle = dark ? css(pal.pop) : '#16171b';
      g.fillRect(-w / 2, -0.016, 0.008, 0.032);
      g.fillStyle = dark ? '#ecebe6' : '#16171b';
      g.font = 'italic 800 0.02px Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(name, 0.004, 0.001);
    });
  const pick = () => SPONSORS[Math.floor(rand() * SPONSORS.length)];
  const sxT = 1024 / L.tubLen;
  const syT = 512 / L.tubPerim;
  for (const [sv, rot] of [[0.3, Math.PI], [0.7, 0]] as const) {
    const n1 = pick();
    badge(tub, 0.18, sv, rot, n1, true, sxT, syT);
    badge(tub, 0.76, sv, rot, pick(), false, sxT, syT);
  }
  const sxP = 1024 / L.podLen;
  const syP = 256 / L.podPerim;
  for (const R of regions.slice(1)) {
    const outer = R.side === 'right' ? 0.25 : 0.75;
    const dir = R.side === 'right' ? 1 : -1;
    badge(R, 0.22, outer - dir * 0.02, R.side === 'right' ? Math.PI : 0, pick(), rand() > 0.5, sxP, syP);
  }
  // ---- grime: road film low on the flanks, speckle, darker toward the bottom
  for (const R of regions) {
    for (const [s0, s1, flip] of [[0, 0.16, false], [0.84, 1, true]] as const) {
      const y0 = Y(R, s0);
      const y1 = Y(R, s1);
      const grd = g.createLinearGradient(0, flip ? y1 : y0, 0, flip ? y0 : y1);
      grd.addColorStop(0, 'rgba(38,30,22,0.42)');
      grd.addColorStop(1, 'rgba(38,30,22,0)');
      g.fillStyle = grd;
      g.fillRect(R.x0, y0, R.w, y1 - y0);
      for (let i = 0; i < 260; i++) {
        const x = R.x0 + rand() * R.w;
        const f = rand();
        const y = flip ? y1 - f * f * (y1 - y0) : y0 + f * f * (y1 - y0);
        g.fillStyle = `rgba(30,24,18,${0.12 + rand() * 0.25})`;
        g.fillRect(x, y, 1 + rand() * 2.5, 1 + rand() * 1.5);
      }
    }
  }
}

export function liveryTexture(look: KartLook, pal: Palette, L: LiveryLayout) {
  const pattern = PATTERNS[look.livery ?? ''] ? look.livery! : 'stripes';
  const key = [look.body, look.paint, look.accent ?? '', pattern, look.number].join('|');
  const hit = _livTex.get(key);
  if (hit) return hit;
  const [c, g] = canvas(1024, 1024);
  g.fillStyle = css(pal.paint);
  g.fillRect(0, 0, 1024, 1024);
  const rand = rng(look.number * 31 + pattern.length * 7 + look.body);
  const regions: Region[] = [
    { x0: 0, y0: 0, w: 1024, h: 512, len: L.tubLen, perim: L.tubPerim, side: 'tub' },
    { x0: 0, y0: 512, w: 1024, h: 256, len: L.podLen, perim: L.podPerim, side: 'right' },
    { x0: 0, y0: 768, w: 1024, h: 256, len: L.podLen, perim: L.podPerim, side: 'left' },
  ];
  for (const R of regions) PATTERNS[pattern](g, R, pal, rand);

  // ---- overlays: numbers + sponsor marks (readable orientation per side)
  const tub = regions[0];
  const sxT = 1024 / L.tubLen;
  const syT = 512 / L.tubPerim;
  decal(g, L.noseZ * 1024, Y(tub, 0.5), sxT, syT, Math.PI / 2, () => roundel(g, look.number, 0.085, pal));
  const brand = pattern === 'voltara' ? 'VOLTARA' : BODIES[look.body]?.brand ?? 'BLASTKART';
  for (const [s, rot] of [
    [0.29, Math.PI],
    [0.71, 0],
  ] as const) {
    decal(g, 0.52 * 1024, Y(tub, s), sxT, syT, rot, () => {
      g.fillStyle = pattern === 'voltara' ? '#16171b' : '#e2e2df';
      g.font = 'italic 900 0.05px "Arial Black", Impact, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(brand, 0, 0);
    });
  }
  const sxP = 1024 / L.podLen;
  const syP = 256 / L.podPerim;
  for (const R of regions.slice(1)) {
    const outer = R.side === 'right' ? 0.25 : 0.75;
    const dir = R.side === 'right' ? 1 : -1;
    const rot = R.side === 'right' ? Math.PI : 0;
    if (pattern === 'nightstint') {
      // endurance number panels: yellow, black digits
      decal(g, X(R, 0.5), Y(R, outer + dir * 0.02), sxP, syP, rot, () => numberBoard(g, look.number, 0.3, 0.17, { ...pal, accent: new THREE.Color(0x16171b) }, '#e8d24a'));
    } else if (pattern === 'voltara') {
      decal(g, X(R, 0.47), Y(R, outer), sxP, syP, rot, () => voltaraMark(g, 0.36, pal));
    } else if (pattern === 'board') {
      decal(g, X(R, 0.5), Y(R, outer + dir * 0.09), sxP, syP, rot, () => numberBoard(g, look.number, 0.26, 0.15, pal));
    } else {
      if (pattern === 'stripes') {
        // signature slash + chevrons for the default livery
        g.fillStyle = css(pal.pop);
        poly(g, R, [
          [0.35, outer + dir * 0.02],
          [0.62, outer - dir * 0.06],
          [0.62, outer - dir * 0.04],
          [0.37, outer + dir * 0.045],
        ]);
      }
      g.fillStyle = '#e2e2df';
      for (let k = 0; k < 3; k++) {
        const t = 0.86 - k * 0.045;
        const p = (dt: number, ds: number): [number, number] => [t + dt / 1024, outer + dir * ds];
        poly(g, R, [p(0, 0.16), p(24, 0.11), p(0, 0.06), p(-12, 0.06), p(12, 0.11), p(-12, 0.16)]);
      }
      decal(g, X(R, 0.48), Y(R, outer + dir * 0.115), sxP, syP, rot, () => roundel(g, look.number, 0.075, pal));
    }
  }
  raceFinish(g, regions, L, rand, pal);
  const t = tex(c);
  _livTex.set(key, t);
  return t;
}

// ---------------------------------------------------------------- helmets

export const HELMET_IDS = HELMET_DESIGNS.map((h) => h.id);
const SIGNATURE = new Set(HELMET_DESIGNS.filter((h) => h.shell).map((h) => h.id));

const _helmTex = new Map<string, THREE.Texture>();
/** SphereGeometry UVs: u=0 -x side, .25 front (+Z), .5 +x side, .75 back; canvas top = crown. */
export function helmetTexture(look: KartLook, pal: Palette) {
  const design = HELMET_IDS.includes(look.helmetDesign ?? '') ? look.helmetDesign! : 'stripe';
  const key = [design, look.helmet, look.paint, look.accent ?? '', look.number].join('|');
  const hit = _helmTex.get(key);
  if (hit) return hit;
  const W = 512;
  const H = 256;
  const [c, g] = canvas(W, H);
  const base = design === 'gold' ? '#c9a24a' : css(capAlbedo(new THREE.Color(look.helmet)));
  const P = css(pal.paint);
  const A = css(pal.accent);
  const O = css(pal.pop);
  if (SIGNATURE.has(design)) {
    paintSignatureHelmet(g, design, W, H, { base, paint: P, accent: A, pop: O, number: look.number });
    const t = tex(c);
    _helmTex.set(key, t);
    return t;
  }
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  const visorTop = 0.36 * H;
  const visorBot = 0.58 * H;
  const U = (u: number) => u * W;
  const sideNum = (u: number, y: number, size: number) => {
    g.save();
    g.translate(U(u), y);
    g.scale(1, 1.6);
    g.fillStyle = '#e2e2df';
    g.beginPath();
    g.arc(0, 0, size * 0.62, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#0c0d10';
    g.font = `italic 900 ${size * 0.8}px "Arial Black", Impact, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(look.number), 0, size * 0.04, size);
    g.restore();
  };
  switch (design) {
    case 'solid':
      g.fillStyle = A;
      g.fillRect(0, H * 0.72, W, H * 0.28);
      break;
    case 'stripe':
      g.fillStyle = P;
      g.fillRect(U(0.25) - 28, 0, 56, visorTop);
      g.fillRect(U(0.75) - 28, 0, 56, H * 0.72);
      g.fillRect(0, 0, W, 16);
      g.fillStyle = O;
      g.fillRect(U(0.25) - 34, 0, 6, visorTop);
      g.fillRect(U(0.25) + 28, 0, 6, visorTop);
      g.fillStyle = A;
      g.fillRect(0, H * 0.74, W, H * 0.26);
      break;
    case 'split': {
      g.fillStyle = P;
      g.fillRect(U(0.25), 0, W / 2, H);
      g.fillStyle = O;
      g.fillRect(U(0.25) - 3, 0, 6, H);
      g.fillRect(U(0.75) - 3, 0, 6, H);
      g.fillStyle = A;
      g.fillRect(0, H * 0.78, W, H * 0.22);
      break;
    }
    case 'number':
      g.fillStyle = A;
      g.fillRect(0, H * 0.7, W, H * 0.3);
      g.fillStyle = P;
      g.fillRect(0, H * 0.66, W, H * 0.05);
      sideNum(0.0, H * 0.48, 70);
      sideNum(1.0, H * 0.48, 70);
      sideNum(0.5, H * 0.48, 70);
      sideNum(0.75, H * 0.2, 60);
      break;
    case 'chevron':
      g.fillStyle = A;
      g.fillRect(0, H * 0.74, W, H * 0.26);
      for (const side of [0, 0.5, 1]) {
        const dir = side === 0.5 ? -1 : 1; // arrows point toward the front (u=.25)
        for (let k = 0; k < 3; k++) {
          const x = U(side) + dir * (k * 26 - 20);
          g.fillStyle = k === 1 ? O : P;
          g.beginPath();
          g.moveTo(x, H * 0.3);
          g.lineTo(x + dir * 22, H * 0.48);
          g.lineTo(x, H * 0.66);
          g.lineTo(x - dir * 12, H * 0.66);
          g.lineTo(x + dir * 10, H * 0.48);
          g.lineTo(x - dir * 12, H * 0.3);
          g.closePath();
          g.fill();
        }
      }
      break;
    case 'wings':
      g.fillStyle = A;
      g.fillRect(0, H * 0.76, W, H * 0.24);
      for (const [u0, dir] of [
        [0.3, 1],
        [0.2, -1],
      ] as const) {
        // swept wing from the visor edge back along the side
        for (let k = 0; k < 4; k++) {
          g.fillStyle = k % 2 ? O : P;
          const y = H * (0.3 + k * 0.08);
          g.beginPath();
          g.moveTo(U(u0), y);
          g.quadraticCurveTo(U(u0 + dir * 0.18), y - 10, U(u0 + dir * (0.32 - k * 0.03)), y - 26 + k * 4);
          g.lineTo(U(u0 + dir * (0.3 - k * 0.03)), y - 14 + k * 4);
          g.quadraticCurveTo(U(u0 + dir * 0.15), y + 8, U(u0), y + 18);
          g.closePath();
          g.fill();
        }
      }
      break;
    case 'checker': {
      const sz = 16;
      for (let x = 0; x < W; x += sz)
        for (let y = H * 0.6; y < H; y += sz) if (((x + y) / sz) % 2 < 1) g.fillRect(x, y, sz, sz);
      g.fillStyle = '#e2e2df';
      for (let x = 0; x < W; x += sz)
        for (let y = H * 0.6; y < H; y += sz) if (((x + y) / sz) % 2 >= 1) g.fillRect(x, y, sz, sz);
      g.fillStyle = P;
      g.fillRect(0, H * 0.56, W, H * 0.04);
      g.fillRect(U(0.75) - 20, 0, 40, H * 0.56);
      break;
    }
    case 'carbon': {
      const w = g.createPattern(
        (() => {
          const [cc, wg] = canvas(8, 8);
          wg.fillStyle = '#202227';
          wg.fillRect(0, 0, 8, 8);
          wg.fillStyle = '#383b42';
          wg.fillRect(0, 0, 4, 4);
          wg.fillRect(4, 4, 4, 4);
          return cc;
        })(),
        'repeat',
      )!;
      g.fillStyle = w;
      g.fillRect(0, 0, W, H);
      g.fillStyle = P;
      g.fillRect(0, visorBot + 4, W, 10);
      g.fillRect(U(0.75) - 10, 0, 20, H);
      g.fillStyle = O;
      g.fillRect(0, visorBot + 14, W, 3);
      break;
    }
    case 'flames': {
      g.fillStyle = A;
      g.fillRect(0, 0, W, H);
      const cols = ['#8f1a0a', '#e05a14', '#ffbe3c', '#fff0be'];
      cols.forEach((col, li) => {
        g.fillStyle = col;
        for (let k = 0; k < 9; k++) {
          for (const [u0, dir] of [
            [0.27, 1],
            [0.23, -1],
          ] as const) {
            const y = H * (0.42 + k * 0.05);
            const len = (0.2 + ((k * 13) % 7) / 30) * (1 - li * 0.2);
            g.beginPath();
            g.moveTo(U(u0), y - 9);
            g.quadraticCurveTo(U(u0 + dir * len * 0.6), y - 14, U(u0 + dir * len), y - 26);
            g.quadraticCurveTo(U(u0 + dir * len * 0.5), y + 2, U(u0), y + 9);
            g.closePath();
            g.fill();
          }
        }
      });
      break;
    }
    case 'gold':
      g.strokeStyle = '#5a4214';
      g.lineWidth = 2;
      for (let k = 0; k < 5; k++) {
        g.beginPath();
        g.moveTo(0, H * (0.62 + k * 0.05));
        g.lineTo(W, H * (0.62 + k * 0.05));
        g.stroke();
      }
      g.fillStyle = '#0c0d10';
      g.fillRect(U(0.75) - 4, 0, 8, H * 0.6);
      sideNum(0.0, H * 0.46, 52);
      sideNum(1.0, H * 0.46, 52);
      sideNum(0.5, H * 0.46, 52);
      break;
  }
  const t = tex(c);
  _helmTex.set(key, t);
  return t;
}

// ---------------------------------------------------------------- race suits

export const SUIT_IDS = ['team', 'stealth', 'classic', 'retro', 'marshal', 'heritage', 'pinline', 'vector', 'arrow', 'splitgrid', 'endurance', 'blockwork', 'tracer', 'regent'];

/** Suit atlas swatches (row y 384..512). */
export const SWATCH = { base: 0, second: 1, glove: 2, boot: 3, dark: 4, strap: 5, pop: 6, light: 7 } as const;
export function swatchUV(i: number): [number, number] {
  return [(i * 64 + 32) / 512, 1 - 448 / 512];
}
/** Torso region: x = height (hip->neck) 0..512, y = around (0 front, .25 right, .5 back, .75 left) 0..256.
 *  Sleeve region: x = shoulder->wrist, y 256..384 around. */
export const SUIT_TORSO: [number, number, number, number] = [0, 0, 512, 256];
export const SUIT_SLEEVE: [number, number, number, number] = [0, 256, 512, 384];

const _suitTex = new Map<string, THREE.Texture>();
export function suitTexture(look: KartLook, pal: Palette) {
  const design = SUIT_IDS.includes(look.driverSuit ?? '') ? look.driverSuit! : 'team';
  const key = [design, look.paint, look.accent ?? '', design === 'endurance' ? look.number : ''].join('|');
  const hit = _suitTex.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 512);
  const P = css(pal.paint);
  const A = css(pal.accent);
  const darkSuit = '#1b1d22';
  const O_ = css(pal.pop);
  let base = P;
  let second = A;
  let glove = '#202126'; // racing gloves stay dark leather; the cuff carries the colour
  let cuff = css(pal.pop);
  let boot = '#141518';
  switch (design) {
    case 'stealth':
      base = darkSuit;
      second = '#2a2d33';
      glove = '#16171a';
      cuff = P;
      break;
    case 'classic':
      base = '#d6d6d2';
      second = P;
      glove = '#202126';
      cuff = P;
      break;
    case 'retro':
      base = P;
      second = '#d9cfb3';
      glove = '#2a2018';
      cuff = '#d9cfb3';
      boot = '#3a2a1c';
      break;
    case 'marshal':
      base = '#d9601c';
      second = '#1d1f24';
      cuff = '#b9bcc2';
      break;
    case 'heritage':
      base = '#d4c8ad';
      second = '#8a6a2a';
      glove = '#3a2a1a';
      cuff = '#b08a3a';
      boot = '#3a2a1c';
      break;
    case 'pinline':
      base = '#1a2030';
      second = P;
      cuff = P;
      break;
    case 'vector':
      base = darkSuit;
      second = P;
      glove = P;
      cuff = '#e2e2df';
      break;
    case 'arrow':
      base = A;
      second = P;
      cuff = P;
      break;
    case 'splitgrid':
      base = P;
      second = '#e2e2df';
      glove = '#e2e2df';
      cuff = darkSuit;
      break;
    case 'endurance':
      base = '#dcdcd7';
      second = P;
      glove = darkSuit;
      cuff = P;
      break;
    case 'blockwork':
      base = P;
      second = darkSuit;
      glove = P;
      cuff = '#e2e2df';
      break;
    case 'tracer':
      base = '#20242c';
      second = '#2c313b';
      cuff = O_;
      break;
    case 'regent':
      base = '#141519';
      second = '#c9a24a';
      glove = '#141519';
      cuff = '#c9a24a';
      break;
  }
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 384);
  // ---- torso (x: hip->neck, y: around)
  const ty = (s: number) => s * 256;
  const tx = (h: number) => h * 512;
  const sleeveY = (s: number) => 256 + s * 128;
  switch (design) {
    case 'team':
    case 'stealth': {
      g.fillStyle = second;
      g.fillRect(0, ty(0.18), 512, ty(0.14));
      g.fillRect(0, ty(0.68), 512, ty(0.14));
      g.fillRect(tx(0.82), 0, 512, 256); // yoke
      g.fillRect(0, sleeveY(0.38), 512, 128 * 0.24); // sleeve side panel
      g.fillStyle = design === 'stealth' ? P : css(pal.pop);
      for (const s of [0.18, 0.32, 0.68, 0.82]) g.fillRect(0, ty(s) - 1, tx(0.82), 3);
      g.fillRect(0, sleeveY(0.5) - 2, 512, 4);
      g.fillRect(tx(0.82) - 2, 0, 3, 256);
      // chest patch
      g.fillStyle = design === 'stealth' ? '#2a2d33' : '#e2e2df';
      g.fillRect(tx(0.55), ty(0.06) - 10, 42, 18);
      break;
    }
    case 'classic':
      g.fillStyle = P;
      for (const s of [-0.05, 0.05]) g.fillRect(0, ty(((s + 1) % 1)) - 10, 512, 20);
      g.fillRect(0, ty(0.95) - 10, 512, 20);
      g.fillRect(0, sleeveY(0.5) - 12, 512, 24);
      g.fillStyle = A;
      g.fillRect(0, 0, tx(0.12), 256);
      break;
    case 'retro':
      for (const [h0, col] of [
        [0.48, '#d9cfb3'],
        [0.56, A],
        [0.64, '#c8582a'],
      ] as const) {
        g.fillStyle = col;
        g.fillRect(tx(h0), 0, tx(0.06), 256);
        g.fillRect(h0 * 300, 256, 0.06 * 300, 128);
      }
      break;
    case 'marshal':
      g.fillStyle = '#b9bcc2';
      for (const h of [0.3, 0.6]) g.fillRect(tx(h), 0, tx(0.05), 256);
      g.fillRect(260, 256, 26, 128);
      g.fillStyle = second;
      g.fillRect(0, 0, tx(0.14), 256);
      break;
    case 'heritage':
      g.fillStyle = '#b08a3a';
      for (const s of [0.24, 0.76]) g.fillRect(0, ty(s) - 2, 512, 4);
      g.fillRect(0, sleeveY(0.5) - 2, 512, 4);
      g.fillStyle = P;
      g.fillRect(0, ty(0.0), 512, 14);
      g.fillRect(0, ty(1) - 14, 512, 14);
      break;
    case 'pinline':
      g.fillStyle = P;
      // four widely spaced pinstripes per side, not a pyjama pattern
      for (const y of [20, 44, 84, 108, 148, 172, 212, 236]) g.fillRect(0, y, tx(0.8), 2);
      for (const y of [40, 88]) g.fillRect(0, 256 + y, 456, 2);
      g.fillRect(tx(0.8), 0, 512, 256); // yoke
      g.fillStyle = '#e2e2df';
      g.fillRect(tx(0.8) - 4, 0, 4, 256);
      break;
    case 'vector': {
      // sash from the right shoulder to the left hip, front and back (drawn twice across the y wrap)
      const sash = (dy: number, col: string, w: number) => {
        g.fillStyle = col;
        for (const off of [0, 256, -256]) {
          g.beginPath();
          g.moveTo(tx(0.95), ty(0.2) - w + dy + off);
          g.lineTo(tx(0.95), ty(0.2) + w + dy + off);
          g.lineTo(tx(0.0), ty(-0.2) + w + dy + off);
          g.lineTo(tx(0.0), ty(-0.2) - w + dy + off);
          g.closePath();
          g.fill();
        }
      };
      g.save();
      g.beginPath();
      g.rect(0, 0, 512, 256);
      g.clip();
      sash(0, '#e2e2df', 26);
      sash(0, P, 20);
      sash(128, '#e2e2df', 26);
      sash(128, P, 20);
      g.restore();
      g.fillStyle = P;
      g.fillRect(0, sleeveY(0.42), 456, 128 * 0.16);
      break;
    }
    case 'arrow':
      // stacked chevrons on the chest (pointing down) and the back (clipped to the torso band)
      g.save();
      g.beginPath();
      g.rect(0, 0, 512, 256);
      g.clip();
      for (const c0 of [0, 128, 256]) {
        for (let k = 0; k < 3; k++) {
          const h = 0.58 + k * 0.11;
          g.fillStyle = k === 1 ? css(pal.pop) : P;
          g.beginPath();
          g.moveTo(tx(h), c0 - 70);
          g.lineTo(tx(h - 0.14), c0);
          g.lineTo(tx(h), c0 + 70);
          g.lineTo(tx(h + 0.06), c0 + 70);
          g.lineTo(tx(h - 0.08), c0);
          g.lineTo(tx(h + 0.06), c0 - 70);
          g.closePath();
          g.fill();
        }
      }
      g.restore();
      g.fillStyle = P;
      for (const x of [300, 360]) g.fillRect(x, 256, 24, 128);
      break;
    case 'splitgrid':
      // left half (s .5 -> 1) dark, right half paint; piped zip and side seams; sleeves split along their length
      g.fillStyle = darkSuit;
      g.fillRect(0, ty(0.5), 512, ty(0.5));
      g.fillRect(0, sleeveY(0.5), 456, 64);
      g.fillStyle = '#e2e2df';
      for (const y of [0, ty(0.5), 256]) g.fillRect(0, y - 3, 512, 6);
      g.fillRect(0, sleeveY(0.5) - 2, 456, 4);
      break;
    case 'endurance':
      g.fillStyle = P;
      g.fillRect(tx(0.8), 0, 512, 256); // yoke
      g.fillRect(0, sleeveY(0.0), 160, 128); // upper sleeve
      g.fillStyle = A;
      for (const s0 of [0.25, 0.75]) g.fillRect(0, ty(s0) - 16, tx(0.8), 32); // side panels
      // number panels, chest + back (clipped to the torso band)
      g.save();
      g.beginPath();
      g.rect(0, 0, 512, 256);
      g.clip();
      for (const c0 of [0, 128, 256]) {
        g.fillStyle = '#16171b';
        g.fillRect(tx(0.42), c0 - 34, tx(0.3), 68);
        g.save();
        g.translate(tx(0.57), c0);
        g.rotate(Math.PI / 2);
        g.fillStyle = '#e2e2df';
        g.font = 'italic 900 64px "Arial Black", Impact, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(look.number), 0, 4, 60);
        g.restore();
      }
      g.restore();
      break;
    case 'blockwork':
      // angled colour blocks: dark lower body with a slanted top edge, light shoulder block
      g.fillStyle = darkSuit;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(tx(0.42), 0);
      g.lineTo(tx(0.3), 128);
      g.lineTo(tx(0.42), 256);
      g.lineTo(0, 256);
      g.closePath();
      g.fill();
      g.fillStyle = '#e2e2df';
      g.beginPath();
      g.moveTo(512, 0);
      g.lineTo(tx(0.78), 0);
      g.lineTo(tx(0.86), 128);
      g.lineTo(tx(0.78), 256);
      g.lineTo(512, 256);
      g.closePath();
      g.fill();
      // second tone: angled side panels in the pop colour from hip to armpit
      g.fillStyle = css(pal.pop);
      for (const c0 of [64, 192]) {
        g.beginPath();
        g.moveTo(tx(0.3), c0 - 34);
        g.lineTo(tx(0.78), c0 - 20);
        g.lineTo(tx(0.78), c0 + 20);
        g.lineTo(tx(0.3), c0 + 34);
        g.closePath();
        g.fill();
      }
      g.fillStyle = darkSuit;
      g.fillRect(220, 256, 40, 128); // elbow band
      g.fillStyle = css(pal.pop);
      g.fillRect(264, 256, 8, 128);
      break;
    case 'tracer': {
      // stepped telemetry trace wrapping the torso, plus a faint grid of vent panels
      g.fillStyle = '#2c313b';
      for (const s0 of [0.25, 0.75]) g.fillRect(0, ty(s0) - 22, tx(0.85), 44);
      const trace = (col: string, w: number, h0: number) => {
        g.strokeStyle = col;
        g.lineWidth = w;
        g.beginPath();
        let x = tx(h0);
        g.moveTo(x, 0);
        for (let y = 0; y <= 256; y += 16) {
          x = tx(h0 + (((y * 7) % 48) / 48 - 0.5) * 0.12);
          g.lineTo(x, y);
          g.lineTo(x, y + 16);
        }
        g.stroke();
      };
      trace(O_, 6, 0.6);
      trace(P, 3, 0.6);
      trace(P, 3, 0.36);
      g.fillStyle = P;
      g.fillRect(0, sleeveY(0.5) - 3, 456, 6);
      break;
    }
    case 'regent':
      g.fillStyle = '#c9a24a';
      for (const s0 of [0.25, 0.75]) g.fillRect(0, ty(s0) - 2, tx(0.8), 4);
      g.fillRect(0, sleeveY(0.5) - 2, 456, 4);
      g.fillRect(tx(0.8), 0, 4, 256);
      // one gold chevron yoke pointing down the chest, front and back
      g.save();
      g.beginPath();
      g.rect(0, 0, 512, 256);
      g.clip();
      for (const c0 of [0, 128, 256]) {
        g.beginPath();
        g.moveTo(tx(0.86), c0 - 64);
        g.lineTo(tx(0.66), c0);
        g.lineTo(tx(0.86), c0 + 64);
        g.lineTo(tx(0.86), c0 + 50);
        g.lineTo(tx(0.7), c0);
        g.lineTo(tx(0.86), c0 - 50);
        g.closePath();
        g.fill();
      }
      g.restore();
      g.fillStyle = P;
      g.fillRect(tx(0.5), 0, tx(0.04), 256);
      break;
  }
  // ---- seams, zip and sponsor patches (all suits)
  g.fillStyle = 'rgba(0,0,0,0.28)';
  for (const s0 of [0.25, 0.75]) g.fillRect(0, ty(s0) - 1, 512, 2); // side seams
  g.fillRect(0, ty(0) , 512, 2); // centre zip
  g.fillRect(0, ty(1) - 2, 512, 2);
  g.fillRect(0, sleeveY(0.0), 512, 2); // sleeve seam
  g.fillRect(tx(0.62), 0, 2, 256); // chest yoke seam
  const patch = (h: number, s0: number, w: number, hgt: number, col: string, line?: string) => {
    g.fillStyle = col;
    g.fillRect(tx(h) - hgt / 2, ty(s0) - w / 2, hgt, w);
    if (line) {
      g.fillStyle = line;
      g.fillRect(tx(h) - hgt / 2 + 4, ty(s0) - 2, hgt - 8, 4);
    }
  };
  const light = design === 'stealth' ? '#3a3d44' : '#e0e0dc';
  patch(0.72, 0.075, 22, 30, light, A); // left chest
  patch(0.72, 0.925, 22, 30, css(pal.pop), P); // right chest
  patch(0.3, 0.0, 40, 26, light, P); // belly
  patch(0.75, 0.5, 70, 22, light, A); // back name panel
  // glove cuff (forearm end of the sleeve) + upper sleeve flag
  g.fillStyle = cuff;
  g.fillRect(456, 256, 56, 128);
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(456, 256, 3, 128);
  // ---- swatches
  const sw = [base, second, glove, boot, '#2c2e34', A, css(pal.pop), '#d6d6d2'];
  sw.forEach((col, i) => {
    g.fillStyle = col;
    g.fillRect(i * 64, 384, 64, 128);
  });
  const t = tex(c);
  _suitTex.set(key, t);
  return t;
}
