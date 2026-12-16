// Step 16 — final item icon sheet: 20/32/64px on dark and on each item's colour.
import '../src/brand/fonts.ts';
import { ICONS, ITEMS, type ItemId } from '../src/game/items';

const sizes = [64, 32, 20];
const tile = (svg: string, px: number, fg: string, bg: string) =>
  `<span class="t" style="width:${px + 12}px;height:${px + 12}px;background:${bg};color:${fg}">${svg.replace('<svg', `<svg width="${px}" height="${px}"`)}</span>`;
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const t = document.getElementById('t')!;
t.innerHTML =
  `<tr><th></th>${sizes.map((s) => `<th>${s}px dark</th>`).join('')}<th class="sep"></th>${sizes.map((s) => `<th>${s}px on colour</th>`).join('')}<th class="sep"></th><th>20px alt ink</th><th>HUD 2.6em</th></tr>` +
  (Object.keys(ICONS) as (ItemId | 'skull' | 'wall')[])
    .map((k) => {
      const it = (ITEMS as Record<string, { color: string; name: string }>)[k];
      const col = it?.color ?? '#f2efe8';
      const ink = lum(col) > 0.45 ? '#0b0d10' : '#ffffff';
      const alt = ink === '#0b0d10' ? '#ffffff' : '#0b0d10';
      const s = ICONS[k];
      return `<tr><td class="n" style="color:${col}">${it?.name ?? k.toUpperCase()}</td>${sizes
        .map((px) => `<td>${tile(s, px, col, '#12161d')}</td>`)
        .join('')}<td></td>${sizes.map((px) => `<td>${tile(s, px, ink, col)}</td>`).join('')}<td></td><td>${tile(s, 20, alt, col)}</td><td>${tile(s, 42, col, '#0b0d10')}</td></tr>`;
    })
    .join('');
