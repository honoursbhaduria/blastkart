/**
 * Procedural asphalt tile for the loading screens: fine grain + coarse blotches + rare aggregate specks,
 * ~3-4 % contrast around the ink base. Rendered once to a 256px PNG data URL and cached.
 */
let cache: string | null = null;

export function asphaltUrl(): string {
  if (cache) return cache;
  try {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    if (!g) return (cache = 'none');
    // coarse blotches: a tiny random field scaled up with smoothing
    const lo = document.createElement('canvas');
    lo.width = lo.height = 16;
    const lg = lo.getContext('2d')!;
    const li = lg.createImageData(16, 16);
    for (let i = 0; i < li.data.length; i += 4) {
      const v = 12 + Math.random() * 3.5;
      li.data[i] = v;
      li.data[i + 1] = v + 2;
      li.data[i + 2] = v + 6;
      li.data[i + 3] = 255;
    }
    lg.putImageData(li, 0, 0);
    // tile the field 3x3 before scaling so the smoothing wraps and the tile repeats without seams
    const t3 = document.createElement('canvas');
    t3.width = t3.height = 48;
    const tg = t3.getContext('2d')!;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) tg.drawImage(lo, x * 16, y * 16);
    g.imageSmoothingEnabled = true;
    g.drawImage(t3, -S, -S, S * 3, S * 3);
    // fine grain + specks on top
    const img = g.getImageData(0, 0, S, S);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      let n = (Math.random() - 0.5) * 6;
      if (Math.random() < 0.004) n += 10; // aggregate stone
      d[i] = Math.max(0, d[i] + n);
      d[i + 1] = Math.max(0, d[i + 1] + n);
      d[i + 2] = Math.max(0, d[i + 2] + n);
    }
    g.putImageData(img, 0, 0);
    cache = `url(${c.toDataURL('image/png')})`;
  } catch {
    cache = 'none';
  }
  return cache;
}

