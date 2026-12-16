// Step 16 — item icon concept sheet: two style directions for rocket / mine / shield.
import '../src/brand/fonts.ts';
import { ITEMS } from '../src/game/items';

const D = '#0b0d10';
const slant = (b: string) => `<svg viewBox="0 0 24 24"><g transform="skewX(-12) translate(2.5 0)">${b}</g></svg>`;
const cc = 'fill="currentColor"';
const sh = `fill="${D}" opacity=".42"`;
const cut = `fill="${D}" opacity=".9"`;

// A: two-tone solid, lit top plane + shadow plane, machined cut lines
const A = {
  rocket: slant(
    `<path d="M3.6 10.3 .4 12l3.2 1.7z" ${cc}/>` +
      `<path d="M3.2 10.1h1.9v3.8H3.2z" ${cut}/>` +
      `<path d="M5.1 9.4h10.7v5.2H5.1z" ${cc}/>` +
      `<path d="M16.6 9.4c3 0 5.2 1.2 6.5 2.6-1.3 1.4-3.5 2.6-6.5 2.6z" ${cc}/>` +
      `<path d="M5.1 12.4h10.7v2.2H5.1zM16.6 12.4h6c-1.4 1.2-3.4 2.2-6 2.2z" ${sh}/>` +
      `<path d="M8.4 9.4h.8v5.2h-.8z" ${cut}/>` +
      `<path d="M5.1 9.4 3.6 4h3l4.6 5.4z" ${cc}/>` +
      `<path d="M5.1 14.6 3.6 20h3l4.6-5.4z" ${cc}/><path d="M5.1 14.6 3.6 20h3l4.6-5.4z" ${sh}/>` +
      `<path d="M5.6 11.6h5.6l-4.4 6.2H3.9z" ${cc} stroke="${D}" stroke-width=".8"/>` +
      `<path d="M8.6 11.6h2.6l-4.4 6.2H5.1z" ${sh}/>`,
  ),
  mine: slant(
    `<ellipse cx="12" cy="14.6" rx="10.2" ry="4.4" ${cc}/>` +
      `<path d="M1.8 14.6a10.2 4.4 0 0 0 20.4 0v-.2a10.2 4.4 0 0 1-20.4 0z" ${cc}/>` +
      `<path d="M2.4 13.3a9.6 3.9 0 0 0 19.2 0l.6 1.3a10.2 4.4 0 0 1-20.4 0z" ${sh}/>` +
      `<ellipse cx="12" cy="12.4" rx="8.4" ry="3.4" fill="none" stroke="${D}" stroke-width=".8" opacity=".9"/>` +
      `<ellipse cx="12" cy="12.2" rx="6.3" ry="2.4" fill="none" stroke="${D}" stroke-width=".8" opacity=".9"/>` +
      `<path d="M6.5 16.4v1.5M12 17v1.6M17.5 16.4v1.5" stroke="${D}" stroke-width=".8" opacity=".9"/>` +
      `<path d="M9.8 12.2a2.2 2.2 0 0 1 4.4 0z" ${cc} stroke="${D}" stroke-width=".8"/>` +
      `<path d="M12.4 10.1a2.2 2.2 0 0 1 1.8 2.1h-1.8z" ${sh}/>` +
      `<path d="M12 4.4v3M7.6 6l1.6 2.4M16.4 6l-1.6 2.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="square"/>`,
  ),
  shield: slant(
    `<path fill-rule="evenodd" d="M12 3.6c6.2 0 11 3.9 11 8.7S18.2 21 12 21 1 17.1 1 12.3 5.8 3.6 12 3.6zm0 1.8c-5.1 0-9.2 3.1-9.2 6.9s4.1 6.9 9.2 6.9 9.2-3.1 9.2-6.9-4.1-6.9-9.2-6.9z" ${cc}/>` +
      `<path d="M23 12.3c0 4.8-4.8 8.7-11 8.7-3 0-5.8-.9-7.8-2.4l1.3-1.2c1.7 1.1 4 1.8 6.5 1.8 5.1 0 9.2-3.1 9.2-6.9z" ${sh}/>` +
      `<path d="M4.6 15.8 6 12.8h4l1.4-1.4h3.4l2.2 1.4h2.4l1 3z" ${cc}/>` +
      `<path d="M4.6 15.8h15.8l-.5 1H5z" ${sh}/>` +
      `<circle cx="7.4" cy="16.4" r="1.5" ${cc} stroke="${D}" stroke-width=".8"/><circle cx="16.8" cy="16.4" r="1.5" ${cc} stroke="${D}" stroke-width=".8"/>` +
      `<path d="M12.5 11.4V9.2" stroke="currentColor" stroke-width="1.1"/>` +
      `<path d="M10.2 8.9a2.6 1.6 0 0 0 4.8 0z" ${cc}/><path d="M12.6 8.9h2.4a2.6 1.6 0 0 1-2.4 1.5z" ${sh}/>` +
      `<path d="M8.4 7.2 6.8 6.2M16.6 7.2l1.6-1M12.6 6.6V5.4" stroke="currentColor" stroke-width=".9"/>`,
  ),
};

// B: bold silhouette with inner detail strokes and a colour-coded energy element
const st = (w = 0.8) => `fill="none" stroke="${D}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const glow = 'fill="none" stroke="currentColor" stroke-width="1.1" opacity=".55"';
const B = {
  rocket: slant(
    `<path d="M2.4 8.8 4.6 9.6V3.5h2.2L11 9.4h5c3.6 0 5.8 1.2 7.2 2.6-1.4 1.4-3.6 2.6-7.2 2.6h-5L6.8 20.5H4.6v-6.1l-2.2.8z" fill="#e9edf2"/>` +
      `<path d="M16 9.4v5.2M8.2 9.6v4.8M11 12h8" ${st()}/>` +
      `<path d="M2.2 10 .2 12l2 2z" fill="currentColor"/>` +
      `<path d="M0 8.4c-.6 1.6-.6 5.6 0 7.2" ${glow}/>`,
  ),
  mine: slant(
    `<path d="M2 13.6c0-2.6 4.5-4.6 10-4.6s10 2 10 4.6v1.6c0 2.6-4.5 4.4-10 4.4S2 17.8 2 15.2z" fill="#e9edf2"/>` +
      `<ellipse cx="12" cy="13.4" rx="7.2" ry="2.8" ${st()}/>` +
      `<path d="M2.4 15.4c1.4 2 5.2 3.2 9.6 3.2s8.2-1.2 9.6-3.2" ${st()}/>` +
      `<circle cx="12" cy="12.2" r="1.9" fill="currentColor"/>` +
      `<circle cx="12" cy="12.2" r="4" ${glow}/>`,
  ),
  shield: slant(
    `<path d="M3.5 17.2 5.4 13h4.4l1.6-1.6h3.4l2.4 1.6h2.4l1.2 4.2z" fill="#e9edf2"/>` +
      `<path d="M12.4 11.4V8.6M10 8.4h4.8" ${st(1)} stroke="#e9edf2"/>` +
      `<path d="M7 17.2v-2.2M17.4 17.2v-2.2M9.6 13.6h5" ${st()}/>` +
      `<ellipse cx="12" cy="12.6" rx="10.6" ry="8.2" fill="none" stroke="currentColor" stroke-width="1.8"/>` +
      `<ellipse cx="12" cy="12.6" rx="8.4" ry="6.2" fill="none" stroke="currentColor" stroke-width=".8" opacity=".45" stroke-dasharray="2 1.6"/>`,
  ),
};

const root = document.getElementById('a')!;
const col = (title: string, sub: string, set: Record<string, string>) => {
  const ids = ['rocket', 'mine', 'shield'] as const;
  return `<section><h2 class="bk-display">${title}</h2><p>${sub}</p>${ids
    .map((id) => {
      const c = ITEMS[id].color;
      return `<div class="row"><div class="big" style="color:${c}">${set[id]}</div><div class="med" style="color:${c}">${set[id]}</div><div class="sm" style="color:${c}">${set[id]}</div><div class="chip" style="background:${c};color:#0b0d10">${set[id]}</div><span>${ITEMS[id].name}</span></div>`;
    })
    .join('')}</section>`;
};
root.innerHTML =
  col('A · MACHINED TWO-TONE', 'Lit top plane, shadow plane, machined cut lines. currentColor + one dark tone.', A) +
  col('B · SILHOUETTE + ENERGY', 'Bold steel silhouette, inner detail strokes, colour-coded energy element.', B);
