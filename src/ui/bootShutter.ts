/**
 * Canvas-lit roller shutter for the boot screen, in natural daylight. Not run in the app: the approved render
 * is baked to public/boot/shutter-*.webp, which index.html shows directly (keep this as the source of that look). Every pixel is shaded from a per-slat
 * surface profile (lip, convex face, rib, lower face, groove) under a large soft source above and in front
 * (gentle ~30 % falloff, broad ridge sheen, mid-dark grooves), a faint sky-blue fill in the shadows and a
 * little floor bounce on the bottom slats. Realism comes from material detail: per-slat paint variation,
 * dirt streaks from the top, grime low down, oxidation spots, fine scratches, grain. The logo (rendered
 * through src/brand/logo.ts by the caller) is painted on the slats as albedo, slightly faded, and wears off
 * along the ridges. The bottom rail, rubber seal and pull handle are part of the same render. No gradients.
 */

export interface ShutterOpts {
  /** CSS px per slat */
  pitch: number;
  /** logo raster (same size as the canvas) or null while it loads */
  logo: ImageData | null;
  /** draw the bottom rail, seal and handle (default true); false = slats all the way down */
  rail?: boolean;
}

interface Row {
  up: number; // how much the surface faces the lamp above (-1..1)
  fwd: number; // how much it faces the viewer
  ao: number; // ambient occlusion (grooves)
  wear: number; // chance paint is worn off here (ridges wear first)
  rail: number; // 0 slat, 1 bottom rail, 2 rubber seal
}

/** profile of one slat, v in [0,1) from its top edge */
function slatRow(v: number): Row {
  if (v < 0.05) return { up: 0.95, fwd: 0.3, ao: 1, wear: 0.55, rail: 0 }; // top lip, catches the lamp
  if (v < 0.48) {
    const t = (v - 0.05) / 0.43; // convex face rolling from up-facing to forward
    return { up: 0.62 - t * 0.6, fwd: 0.75 + t * 0.2, ao: 1, wear: 0.08, rail: 0 };
  }
  if (v < 0.52) return { up: 0.85, fwd: 0.4, ao: 1, wear: 0.45, rail: 0 }; // stiffening rib, ridge highlight
  if (v < 0.56) return { up: -0.6, fwd: 0.3, ao: 0.7, wear: 0.1, rail: 0 }; // under the rib
  if (v < 0.86) {
    const t = (v - 0.56) / 0.3; // lower face turning away
    return { up: 0.05 - t * 0.45, fwd: 0.9 - t * 0.3, ao: 1 - t * 0.2, wear: 0.06, rail: 0 };
  }
  if (v < 0.93) return { up: -0.75, fwd: 0.2, ao: 0.45, wear: 0, rail: 0 }; // groove wall
  return { up: -0.9, fwd: 0.05, ao: 0.15, wear: 0, rail: 0 }; // groove gap
}

function railRow(v: number): Row {
  if (v < 0.06) return { up: 0.95, fwd: 0.3, ao: 1, wear: 0, rail: 1 }; // top bevel of the bottom rail
  if (v < 0.12) return { up: 0.5, fwd: 0.6, ao: 1, wear: 0, rail: 1 };
  if (v < 0.62) return { up: 0.12, fwd: 1, ao: 1, wear: 0, rail: 1 }; // flat face
  if (v < 0.7) return { up: -0.5, fwd: 0.5, ao: 0.8, wear: 0, rail: 1 }; // lower bevel
  return { up: -0.2, fwd: 0.8, ao: 0.6, wear: 0, rail: 2 }; // rubber seal
}

/** cheap hash noise, deterministic per pixel */
const hash = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** smooth value noise (bilinear between hashed lattice points), 0..1 */
function vnoise(x: number, y: number, cell: number, seed: number) {
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0 + seed, y0);
  const b = hash(x0 + 1 + seed, y0);
  const c = hash(x0 + seed, y0 + 1);
  const d = hash(x0 + 1 + seed, y0 + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** soft shoulder so highlights roll off instead of clipping */
const tone = (v: number) => 1 - Math.exp(-v * 1.25);

/**
 * Paints the lit shutter into `cv` ONCE. The pixel work is sliced into ~6 ms chunks across macrotasks so it
 * never blocks the main thread while the game loads; resolves when the canvas holds the finished image.
 * Returns early (resolves false) if `cancelled()` turns true.
 */
export async function renderShutter(cv: HTMLCanvasElement, o: ShutterOpts, cancelled: () => boolean = () => false): Promise<boolean> {
  const W = cv.width;
  const H = cv.height;
  const g = cv.getContext('2d');
  if (!g || W < 2 || H < 2) return false;
  const img = g.createImageData(W, H);
  const d = img.data;
  const P = Math.max(8, o.pitch);
  const railH = Math.round(P * 1.15);
  const withRail = o.rail !== false;
  const railTop = withRail ? H - railH : H + 1;

  // natural daylight from a large source above and in front (open skylight / doorway): soft, broad, neutral.
  // Gentle ~30 % top-to-bottom falloff, barely any side falloff, a little floor bounce on the bottom slats.
  const wx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const dx = (x - W * 0.5) / (W * 0.5);
    wx[x] = 1 - 0.08 * dx * dx;
  }
  const wy = new Float32Array(H);
  const by = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const t = y / H;
    wy[y] = 1 - 0.3 * Math.pow(t, 1.15);
    by[y] = Math.max(0, (t - 0.62) / 0.38) * 0.22;
  }
  const rows: Row[] = [];
  for (let y = 0; y < H; y++) rows.push(y >= railTop ? railRow((y - railTop) / railH) : slatRow((y % P) / P));
  // per-slat paint variation (each slat is a separate pressing)
  const nSlats = Math.ceil(H / P) + 1;
  const slatTint = new Float32Array(nSlats);
  for (let k = 0; k < nSlats; k++) slatTint[k] = (hash(k, 91) - 0.5) * 0.05;
  // dirt streaks running down from the top: strength per column, fading with height
  const streak = new Float32Array(W);
  for (let x = 0; x < W; x++) streak[x] = Math.max(0, vnoise(x, 0, 26, 3) * 1.4 - 0.55) * (0.6 + 0.4 * vnoise(x, 0, 5, 8));

  const logo = o.logo && o.logo.width === W && o.logo.height === H ? o.logo.data : null;

  let sliceStart = performance.now();
  for (let y = 0; y < H; y++) {
    if (performance.now() - sliceStart > 6) {
      await new Promise((res) => setTimeout(res, 0));
      if (cancelled()) return false;
      sliceStart = performance.now();
    }
    const r = rows[y];
    const ao = 0.55 + r.ao * 0.45; // grooves stay mid-dark, never black
    // soft area light: response leans on facing-up and facing-viewer, wide and forgiving
    const key = 0.45 + 0.55 * Math.max(0, r.up * 0.55 + r.fwd * 0.45);
    const bounce = Math.max(0, -r.up) * by[y] + by[y] * 0.35; // floor bounce lifts down-facing faces near the bottom
    const sheen = Math.max(0, r.up - 0.35) * 0.16; // broad soft highlight on ridges and lips
    const tint = r.rail === 0 ? slatTint[Math.floor(y / P)] : 0;
    const topFade = Math.exp(-y / (H * 0.38));
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // albedo: painted galvanised steel, slightly blue-grey
      let ar = 0.43 + tint, ag = 0.45 + tint, ab = 0.47 + tint;
      if (r.rail === 1) { ar = 0.47; ag = 0.48; ab = 0.5; }
      else if (r.rail === 2) { ar = 0.07; ag = 0.07; ab = 0.075; }
      const n = hash(x, y);
      // dirt: streaks from the top + grime settling toward the bottom
      const dirt = streak[x] * topFade * 0.35 + Math.max(0, (y / H - 0.7) * 0.45) * (0.5 + 0.5 * vnoise(x, y, 40, 21));
      ar -= dirt * 0.30; ag -= dirt * 0.31; ab -= dirt * 0.33;
      // oxidation: small orange-brown clusters, mostly on lips and lower slats
      if (r.rail !== 2) {
        const ox = vnoise(x, y, 9, 57);
        const thr = 0.88 - (r.wear > 0.3 ? 0.05 : 0) - (y / H) * 0.04;
        if (ox > thr && n < 0.75) {
          const k = Math.min(1, (ox - thr) * 9);
          ar = ar * (1 - k) + 0.4 * k; ag = ag * (1 - k) + 0.25 * k; ab = ab * (1 - k) + 0.16 * k;
        }
      }
      if (logo && r.rail === 0) {
        const a = logo[i + 3] / 255;
        if (a > 0.02) {
          // paint loss: organic patches, scuffed ridges, a few pin chips; the rest slightly faded
          const patch = vnoise(x, y, 14, 11) * 0.7 + vnoise(x, y, 4, 37) * 0.3;
          const worn = patch < 0.17 + r.wear * 0.33 || n < 0.01 + r.wear * 0.07;
          if (!worn) {
            const k = a * (0.72 + patch * 0.2);
            const fade = (c: number) => (c / 255) * 0.82 + 0.06;
            ar = ar * (1 - k) + fade(logo[i]) * k;
            ag = ag * (1 - k) + fade(logo[i + 1]) * k;
            ab = ab * (1 - k) + fade(logo[i + 2]) * k;
          }
        }
      }
      const L = key * wy[y] * wx[x] * ao;
      const sky = 0.16 * ao + bounce; // cool fill from the open sky, warmer bounce from the floor
      const grain = (n - 0.5) * 0.022;
      const R = tone(ar * (L * 1.0 + sky * 0.9) + sheen * wy[y]) + grain;
      const G = tone(ag * (L * 0.985 + sky * 0.97) + sheen * wy[y] * 0.99) + grain;
      const B = tone(ab * (L * 0.95 + sky * 1.12) + sheen * wy[y] * 0.97) + grain;
      d[i] = Math.min(255, Math.max(0, R * 255));
      d[i + 1] = Math.min(255, Math.max(0, G * 255));
      d[i + 2] = Math.min(255, Math.max(0, B * 255));
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  // fine scratches: short, slightly slanted hairlines, a few bright, most dark
  for (let k = 0; k < Math.round((W * H) / 9000); k++) {
    const x = hash(k, 1) * W;
    const y = hash(k, 2) * (H - railH);
    const len = 8 + hash(k, 3) * 60;
    const light = hash(k, 4) < 0.35;
    g.strokeStyle = light ? 'rgba(235,238,242,0.10)' : 'rgba(20,22,26,0.16)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y + (hash(k, 5) - 0.5) * len * 0.12);
    g.stroke();
  }

  if (!withRail) return true;
  // pull handle on the bottom rail: stepped steel with a lit top edge and a cast shadow
  const hw = Math.round(P * 3.4);
  const hx = Math.round(W / 2 - hw / 2);
  const hy = railTop + Math.round(railH * 0.2);
  const t = Math.max(3, Math.round(P * 0.16));
  const hh = Math.round(railH * 0.5);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(hx + t * 0.6, hy + t, hw, hh); // shadow
  const steel = (c: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  };
  steel('#2a2e33', hx - t, hy - t * 0.6, t * 2.2, t * 1.6); // mount blocks
  steel('#2a2e33', hx + hw - t * 1.2, hy - t * 0.6, t * 2.2, t * 1.6);
  steel('#6d747d', hx, hy, t, hh); // legs
  steel('#5b626b', hx + hw - t, hy, t, hh);
  steel('#7d848d', hx, hy + hh - t, hw, t); // grip bar
  steel('#a9b0b8', hx, hy + hh - t, hw, Math.max(1, t * 0.3)); // lit top edge of the grip
  steel('#3d4248', hx, hy + hh - Math.max(1, t * 0.25), hw, Math.max(1, t * 0.25));
  return true;
}

/** Rasterises an SVG string to ImageData of the canvas size, centred at (cx, cy) with width `w`. */
export function rasterSvg(svg: string, W: number, H: number, w: number, cx: number, cy: number): Promise<ImageData | null> {
  return new Promise((res) => {
    try {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const g = c.getContext('2d');
        if (!g || !img.width) return res(null);
        const h = (w * img.height) / img.width;
        g.drawImage(img, cx - w / 2, cy - h / 2, w, h);
        res(g.getImageData(0, 0, W, H));
      };
      img.onerror = () => res(null);
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch {
      res(null);
    }
  });
}
