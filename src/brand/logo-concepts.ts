/**
 * Logo exploration board (step 43): four distinct directions built on the custom letters in letters.ts.
 * Rendered by dev/ui-logo.html -> logo-explorations.svg / step43-logo-board.png. The pick is refined in logo.ts.
 * All geometry is upright on the design grid; the 12 degree lean is baked into the coordinates (leanPath/setWord).
 */
import { CAP, GLYPHS, LEAN, glyphPath, leanPath, setWord } from './glyphs';

const BONE = '#f2efe8';
const BLAZE = '#ff5a14';
const INK = '#0b0d11';
let n = 0;

export interface Lock {
  svg: string; // inner markup in lock-up units
  w: number;
  h: number;
}
export interface Direction {
  key: string;
  name: string;
  note: string;
  mark(c: { fg: string; hot: string; bg: string }): Lock;
  lockup(c: { fg: string; hot: string; bg: string }): Lock;
}

/** ARENA tab: bone plate with the letters knocked out (one even-odd path, mono-safe). */
function arenaTab(x: number, y: number, h: number, base: number) {
  const s = (h - 10) / CAP;
  const word = setWord('ARENA', { s, gap: 16, base: base - 5 + 0, y: y + 5, x: x + 12 });
  const w = word.width + 24;
  const plate = leanPath([[[x, y], [x + w - 6, y], [x + w, y + 6], [x + w, y + h], [x + 6, y + h], [x, y + h - 6]]], base);
  return { d: plate + word.d, w };
}

// ---------------------------------------------------------------- A. BOOST: wordmark-led, speed cut, B mark
const boost: Direction = {
  key: 'boost',
  name: 'A / Boost',
  note: 'Hand-built heavy extended letters, one 45 degree cut logic, wedge counters that point forward. The B is the mark: its two counters read as a fast-forward arrow. One tapered speed cut through the word.',
  mark: ({ hot }) => ({ svg: `<path d="${glyphPath(GLYPHS.B)}" fill="${hot}" fill-rule="evenodd"/>`, w: 80 + CAP * LEAN, h: 100 }),
  lockup: ({ fg, hot }) => {
    const id = `cut${n++}`;
    const base = 142;
    const ms = 1.42;
    const mark = glyphPath(GLYPHS.B, 0, 0, ms, { base });
    const x0 = 80 * ms + 22;
    const word = setWord('BLASTKART', { x: x0, base });
    const W = x0 + word.width;
    const tab = arenaTab(W - 140, 112, 30, base);
    const cut = leanPath([[[x0 - 30, 57], [x0 + word.width * 0.72, 61.2], [x0 - 30, 63]]], base);
    return {
      svg: `<mask id="${id}" maskUnits="userSpaceOnUse" x="-10" y="-10" width="${W + 80}" height="${base + 20}"><rect x="-10" y="-10" width="${W + 80}" height="${base + 20}" fill="#fff"/><path d="${cut}" fill="#000"/></mask>
      <path d="${mark}" fill="${hot}" fill-rule="evenodd"/><path d="${word.d}" fill="${fg}" fill-rule="evenodd" mask="url(#${id})"/><path d="${tab.d}" fill="${fg}" fill-rule="evenodd"/>`,
      w: W + base * LEAN,
      h: base,
    };
  },
};

// ---------------------------------------------------------------- B. CREST: BK monogram plate
function crest(hot: string) {
  const s = 0.62;
  const B = glyphPath(GLYPHS.B, 14, 19, s, { base: 100 - 19 + 0 });
  const K = glyphPath(GLYPHS.K, 14 + 80 * s + 4, 19, s, { base: 81 });
  const plate = leanPath([[[0, 0], [104, 0], [118, 14], [118, 100], [14, 100], [0, 86]]], 100);
  // letters sit 19..81: shift them onto the plate's baseline (shear base 100)
  return `<path d="${plate}${B}${K}" fill="${hot}" fill-rule="evenodd"/>`;
}
const crestDir: Direction = {
  key: 'crest',
  name: 'B / Crest',
  note: 'BK knocked out of a team plate cut on the same 45 degree corners. Strong as an app icon, but the plate is a box and at 16 px the K fills in.',
  mark: ({ hot }) => ({ svg: crest(hot), w: 118 + CAP * LEAN, h: 100 }),
  lockup: ({ fg, hot }) => {
    const base = 100;
    const word = setWord('BLASTKART', { x: 146, s: 0.7, y: 0, base: 70 });
    const ar = setWord('ARENA', { x: 146, s: 0.2, y: 80, gap: 30, base: 100 });
    return {
      svg: `${crest(hot)}<path d="${word.d}" fill="${fg}" fill-rule="evenodd"/><path d="${ar.d}" fill="${fg}" fill-rule="evenodd"/>`,
      w: 146 + word.width + base * LEAN,
      h: base,
    };
  },
};

// ---------------------------------------------------------------- C. PLATE: kart number board
function numberBoard(hot: string, bg: string, x = 0) {
  const plate = leanPath([[[x, 0], [x + 96, 0], [x + 112, 16], [x + 112, 84], [x + 96, 100], [x + 16, 100], [x, 84], [x, 16]]], 100);
  const B = glyphPath(GLYPHS.B, x + 22, 18, 0.64, { base: 82 });
  return `<path d="${plate}" fill="${hot}"/><path d="${B}" fill="${bg}" fill-rule="evenodd"/>`;
}
const plateDir: Direction = {
  key: 'plate',
  name: 'C / Number board',
  note: 'The kart nose number panel as the mark, the name painted on a long livery board. Very "race", but two plates side by side get heavy and the board needs a background colour to work.',
  mark: ({ hot, bg }) => ({ svg: numberBoard(hot, bg), w: 112 + CAP * LEAN, h: 100 }),
  lockup: ({ fg, hot, bg }) => {
    const word = setWord('BLASTKART', { x: 150, s: 0.62, y: 12, base: 74 });
    const W = 150 + word.width + 22;
    const board = leanPath([[[128, 0], [W - 14, 0], [W, 14], [W, 86], [W - 14, 100], [142, 100], [128, 86]]], 100);
    const ar = setWord('ARENA', { x: W - 120, s: 0.13, y: 80, gap: 22, base: 93 });
    return {
      svg: `${numberBoard(hot, bg)}<path d="${board}" fill="${fg}"/><path d="${word.d}${ar.d}" fill="${bg}" fill-rule="evenodd"/>`,
      w: W + 100 * LEAN,
      h: 100,
    };
  },
};

// ---------------------------------------------------------------- D. STENCIL: livery stencil + kerb bars
const STENCIL_X: Record<string, number[]> = { B: [24], L: [24], A: [37], S: [36], T: [49], K: [24], R: [24], E: [24], N: [24] };
function stencilWord(word: string, x: number, s: number, base: number, id: string, fg: string) {
  const w = setWord(word, { x, s, base });
  const gaps: [number, number][][] = [];
  let cx = 0;
  for (const ch of word) {
    for (const gx of STENCIL_X[ch] ?? []) {
      const gx0 = x + (cx + gx) * s;
      gaps.push([[gx0, -4], [gx0 + 3.6 * s, -4], [gx0 + 3.6 * s, 104 * s], [gx0, 104 * s]]);
    }
    cx += GLYPHS[ch].w + 6;
  }
  const W = w.width + x + 40;
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="-10" y="-10" width="${W + 40}" height="${base + 40}"><rect x="-10" y="-10" width="${W + 40}" height="${base + 40}" fill="#fff"/><path d="${leanPath(gaps, base)}" fill="#000"/></mask><path d="${w.d}" fill="${fg}" fill-rule="evenodd" mask="url(#${id})"/>`;
}
function kerb(hot: string, x: number, h: number, base: number) {
  const bars: [number, number][][] = [];
  for (let i = 0; i < 3; i++) bars.push([[x + i * 22, 0], [x + i * 22 + 13, 0], [x + i * 22 + 13, h], [x + i * 22, h]]);
  return `<path d="${leanPath(bars, base)}" fill="${hot}"/>`;
}
const stencilDir: Direction = {
  key: 'stencil',
  name: 'D / Stencil livery',
  note: 'Letters split by stencil bridges like sprayed pit-wall livery, three kerb bars as the mark. Gritty, but stencil reads military more than racing, and the kerb mark is too generic to own.',
  mark: ({ hot, fg }) => ({ svg: kerb(hot, 0, 100, 100) + stencilWord('B', 70, 1, 100, `st${n++}`, fg), w: 150 + CAP * LEAN, h: 100 }),
  lockup: ({ fg, hot }) => {
    const id = `st${n++}`;
    const ar = setWord('ARENA', { x: 82, s: 0.22, y: 110, gap: 40, base: 132 });
    const word = stencilWord('BLASTKART', 82, 1, 132, id, fg);
    return { svg: `${kerb(hot, 0, 132, 132)}${word.replace('<path d="', '<path transform="translate(0 0)" d="')}<path d="${ar.d}" fill="${fg}" fill-rule="evenodd"/>`, w: 82 + 760 + 132 * LEAN, h: 132 };
  },
};

export const DIRECTIONS: Direction[] = [boost, crestDir, plateDir, stencilDir];

/** Inline <svg> of a lock-up at a pixel width. */
export function lockSvg(l: Lock, width: number) {
  const pad = 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${(l.w + pad * 2).toFixed(1)} ${l.h + pad * 2}" width="${width}" height="${Math.round((width * (l.h + pad * 2)) / (l.w + pad * 2))}">${l.svg}</svg>`;
}

/** Full exploration board as one standalone SVG (1920 wide). */
export function boardSvg() {
  const W = 1920;
  const cellW = 960;
  const cellH = 640;
  const cells = DIRECTIONS.map((d, i) => {
    const cx = (i % 2) * cellW;
    const cy = 90 + Math.floor(i / 2) * cellH;
    const dark = { fg: BONE, hot: BLAZE, bg: INK };
    const mono = { fg: INK, hot: INK, bg: '#e9e4da' };
    const lk = d.lockup(dark);
    const mk = d.mark(dark);
    const lkm = d.lockup(mono);
    const at = (x: number, y: number, inner: string) => `<g transform="translate(${x} ${y})">${inner}</g>`;
    const nest = (l: Lock, x: number, y: number, w: number) => at(x, y, lockSvg(l, w));
    return `<g transform="translate(${cx} ${cy})">
      <rect x="0" y="0" width="${cellW}" height="${cellH}" fill="${i % 3 === 0 ? '#0d1016' : '#0b0d12'}"/>
      <text x="48" y="58" font-family="Barlow Condensed, sans-serif" font-weight="700" font-size="22" letter-spacing="3" fill="${BLAZE}">${d.name.toUpperCase()}</text>
      ${nest(mk, 48, 92, 190)}
      ${nest(lk, 290, 120, 610)}
      <rect x="48" y="312" width="864" height="150" fill="#e9e4da"/>
      ${nest(lkm, 72, 338, 470)}
      ${nest(d.mark(mono), 600, 344, 96)}${nest(d.mark(mono), 716, 370, 44)}${nest(d.mark(mono), 780, 384, 24)}${nest(d.mark(mono), 824, 392, 16)}
      ${nest(mk, 48, 490, 64)}${nest(mk, 130, 506, 32)}${nest(mk, 180, 514, 24)}${nest(mk, 222, 520, 16)}
      ${nest(lk, 262, 498, 240)}
      <foreignObject x="540" y="484" width="380" height="140"><div xmlns="http://www.w3.org/1999/xhtml" style="font:500 15px/1.4 Barlow,sans-serif;color:#b9b6ae">${d.note}</div></foreignObject>
    </g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${90 + cellH * 2}" viewBox="0 0 ${W} ${90 + cellH * 2}">
  <rect width="100%" height="100%" fill="#080a0e"/>
  <text x="48" y="58" font-family="Saira Extra Condensed, sans-serif" font-style="italic" font-weight="900" font-size="40" fill="${BONE}">BLASTKART ARENA / LOGO EXPLORATION</text>
  <text x="1872" y="58" text-anchor="end" font-family="Barlow Condensed, sans-serif" font-weight="600" font-size="18" letter-spacing="3" fill="#6c6b66">ONE LEAN 12 DEG / ONE CUT 45 DEG / FLAT COLOUR</text>
  ${cells}
</svg>`;
}
