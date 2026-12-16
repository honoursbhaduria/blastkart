import * as THREE from 'three';
import { MARK_D, MARK_W, logoSvg } from '../brand/logo';
import { box, compressor, cyl, floorJack, impactGun, merge, oilCan, painted, pegboardTools, workLight, type Geo, type Kit } from './garageProps';
import { GarageDressing, PED_DOOR, drawFloorDecals } from './garageDressing';

/**
 * Night-time pit garage behind the landing kart preview. Everything is procedural (canvas textures,
 * merged / instanced geometry) so it stays around 25 draw calls on top of the kart.
 *
 * Layout (metres, kart on the turntable at the origin, camera on +Z):
 *   back wall z = -6 with a roll-up shutter (x -2.4..2.4) opening onto a cold-lit yard,
 *   left: workbench + pegboard tool wall, tool chest, neon sign;  right: tyre rack, tyre stacks, team banner.
 */

const BLAZE = 0xff5a14;
export const TT_TOP = 0.1; // turntable deck height
const DOOR_W = 4.2;
const DOOR_H = 3.2;
const WALL_Z = -5;
const NEON_X = -3.2;
const NEON_Y = 2.4;

// ---------------------------------------------------------------- canvas textures
function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}
function tex(c: HTMLCanvasElement, srgb = true, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}
/** Deterministic noise so the scene looks the same every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
/** Height function -> tangent-space normal map (x only, vertical ribs / horizontal slats). */
function ribNormal(w: number, h: number, slope: (t: number) => number, vertical: boolean) {
  const { c, g } = canvas(w, h);
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = vertical ? x / w : y / h;
      const s = slope(t);
      const nx = vertical ? -s : 0;
      const ny = vertical ? 0 : s;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * w + x) * 4;
      img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c;
}

/** Corrugated steel cladding: 4 trapezoid ribs per tile + grime toward the floor. */
function wallTextures() {
  const { c, g } = canvas(512, 512);
  const grd = g.createLinearGradient(0, 0, 512, 0);
  for (let i = 0; i <= 4; i++) {
    const o = i / 4;
    grd.addColorStop(Math.min(1, o), '#3a3f47');
    if (i < 4) {
      grd.addColorStop(o + 0.06, '#4a5059');
      grd.addColorStop(o + 0.12, '#2c3037');
      grd.addColorStop(o + 0.2, '#363b43');
    }
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 512);
  const r = rng(7);
  // streaks & stains
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(${r() < 0.3 ? '60,40,25' : '10,12,14'},${0.04 + r() * 0.08})`;
    const x = r() * 512;
    g.fillRect(x, r() * 512, 1 + r() * 3, 30 + r() * 200);
  }
  const map = tex(c, true);
  const nrm = ribNormal(
    256,
    8,
    (t) => {
      const f = (t * 4) % 1;
      return f < 0.06 ? 1.4 : f < 0.12 ? -1.4 : f < 0.14 ? 0.6 : 0;
    },
    true,
  );
  return { map, normal: tex(nrm, false) };
}

/** Roll-up door: one canvas for the whole curtain (no repeat) so the BLASTKART ARENA livery can be painted
 *  across it, following the slat corrugation. The logo is rasterised from logoSvg() asynchronously. */
const SLATS = 35;
function shutterTextures() {
  const S = 1024;
  const { c, g } = canvas(S, S);
  const pitch = S / SLATS;
  const base = () => {
    for (let i = 0; i < SLATS; i++) {
      const y = i * pitch;
      const grd = g.createLinearGradient(0, y, 0, y + pitch);
      grd.addColorStop(0, '#5d636c');
      grd.addColorStop(0.15, '#767d86');
      grd.addColorStop(0.55, '#4d525a');
      grd.addColorStop(0.9, '#2c3035');
      grd.addColorStop(1, '#17191c');
      g.fillStyle = grd;
      g.fillRect(0, y, S, pitch + 1);
    }
    const r = rng(11);
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(20,16,12,${0.05 + r() * 0.12})`;
      g.fillRect(r() * S, r() * S, 2 + r() * 40, 1 + r() * 3);
    }
    // grime rising from the sill
    const gr = g.createLinearGradient(0, S * 0.72, 0, S);
    gr.addColorStop(0, 'rgba(15,12,8,0)');
    gr.addColorStop(1, 'rgba(15,12,8,0.55)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
  };
  /** Re-shade each slat over the paint so the livery wraps the corrugation (multiply) + groove shadows. */
  const corrugate = () => {
    g.save();
    g.globalCompositeOperation = 'multiply';
    for (let i = 0; i < SLATS; i++) {
      const y = i * pitch;
      const grd = g.createLinearGradient(0, y, 0, y + pitch);
      grd.addColorStop(0, '#d8d8d8');
      grd.addColorStop(0.15, '#ffffff');
      grd.addColorStop(0.55, '#c4c4c4');
      grd.addColorStop(0.9, '#8a8a8a');
      grd.addColorStop(1, '#4a4a4a');
      g.fillStyle = grd;
      g.fillRect(0, y, S, pitch + 1);
    }
    g.restore();
  };
  base();
  const map = tex(c, true);
  // full curtain is 3.5 m tall at 0.1 m pitch; the normal tile holds 4 slats
  const nrm = ribNormal(4, 128, (t) => {
    const f = (t * 4) % 1;
    return f < 0.12 ? 1.2 : f > 0.85 ? -1.6 : 0.15;
  }, false);
  const normal = tex(nrm, false);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(1, SLATS / 4);

  // ---- livery: BLASTKART ARENA lock-up, worn paint
  const svg = logoSvg({ width: 1400 });
  const img = new Image();
  img.onload = () => {
    const iw = img.naturalWidth || 1400;
    const ih = img.naturalHeight || 300;
    // world-proportional: canvas x = 4.2 m, y = 3.5 m over 1024 px each
    const kx = 1;
    const ky = DOOR_W / (DOOR_H + 0.3);
    const maxW = S * 0.84;
    const maxH = S * 0.36;
    const sc = Math.min(maxW / (iw * kx), maxH / (ih * ky));
    const w = iw * kx * sc;
    const h = ih * ky * sc;
    const p = canvas(Math.ceil(w), Math.ceil(h));
    p.g.drawImage(img, 0, 0, w, h);
    // wear: chips, scuffs and roller scratches erased from the paint
    p.g.globalCompositeOperation = 'destination-out';
    const r = rng(77);
    for (let i = 0; i < 900; i++) {
      p.g.fillStyle = `rgba(0,0,0,${0.2 + r() * 0.6})`;
      const sz = 1 + r() * 4;
      p.g.fillRect(r() * w, r() * h, sz * (1 + r() * 2), sz);
    }
    for (let i = 0; i < 60; i++) {
      p.g.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.3})`;
      p.g.fillRect(r() * w, r() * h, 20 + r() * 160, 1 + r() * 1.5);
    }
    base();
    // centre of the logo sits ~2.35 m above the sill so the parked kart never covers it
    const cy = S * (1 - (2.55 - 0.1) / (DOOR_H + 0.3));
    g.globalAlpha = 0.93;
    g.drawImage(p.c, (S - w) / 2, cy - h / 2);
    g.globalAlpha = 1;
    // no underline: the lock-up's only blaze element is the mark
    corrugate();
    map.needsUpdate = true;
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  corrugate();
  return { map, normal };
}

/** Yellow/black hazard chevrons. */
function hazardTexture() {
  const { c, g } = canvas(64, 256);
  g.fillStyle = '#d9a514';
  g.fillRect(0, 0, 64, 256);
  g.fillStyle = '#141414';
  for (let y = -64; y < 320; y += 48) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(64, y + 40);
    g.lineTo(64, y + 64);
    g.lineTo(0, y + 24);
    g.fill();
  }
  // wear
  const r = rng(3);
  for (let i = 0; i < 200; i++) {
    g.fillStyle = `rgba(30,30,30,${r() * 0.4})`;
    g.fillRect(r() * 64, r() * 256, 1 + r() * 3, 1 + r() * 3);
  }
  return tex(c);
}

/** Painted floor markings: bay box, guide arrows into the turntable, hazard band at the door, stencil. */
function floorMarkTexture() {
  const S = 1024;
  const { c, g } = canvas(S, S);
  // plane covers x -6..6, z -6..6 (12 m) -> 85.3 px/m ; z -6 = top of canvas
  const px = (x: number) => ((x + 6) / 12) * S;
  const pz = (z: number) => ((z + 6) / 12) * S;
  const m = S / 12;
  g.lineCap = 'butt';
  // hazard band in front of the door
  g.save();
  g.beginPath();
  g.rect(px(-2.1), pz(WALL_Z + 0.02), 4.2 * m, 0.45 * m);
  g.clip();
  g.fillStyle = 'rgba(225,170,20,0.85)';
  g.fillRect(px(-2.1), pz(WALL_Z + 0.02), 4.2 * m, 0.45 * m);
  g.fillStyle = 'rgba(15,15,15,0.95)';
  for (let x = px(-3); x < px(3); x += 0.5 * m) {
    g.beginPath();
    g.moveTo(x, pz(WALL_Z + 0.02));
    g.lineTo(x + 0.25 * m, pz(WALL_Z + 0.02));
    g.lineTo(x + 0.7 * m, pz(WALL_Z + 0.47));
    g.lineTo(x + 0.45 * m, pz(WALL_Z + 0.47));
    g.fill();
  }
  g.restore();
  // bay box (white, worn)
  g.strokeStyle = 'rgba(235,232,222,0.5)';
  g.lineWidth = 0.1 * m;
  g.strokeRect(px(-2.7), pz(WALL_Z + 0.8), 5.4 * m, (3.0 - WALL_Z - 0.8) * m);
  // inner corner ticks in blaze
  g.strokeStyle = 'rgba(255,90,20,0.9)';
  g.lineWidth = 0.08 * m;
  for (const [x, z, sx, sz] of [
    [-2.45, WALL_Z + 1.05, 1, 1],
    [2.45, WALL_Z + 1.05, -1, 1],
    [-2.45, 2.75, 1, -1],
    [2.45, 2.75, -1, -1],
  ]) {
    g.beginPath();
    g.moveTo(px(x), pz(z + sz * 0.6));
    g.lineTo(px(x), pz(z));
    g.lineTo(px(x + sx * 0.6), pz(z));
    g.stroke();
  }
  // guide lane from door to turntable
  g.strokeStyle = 'rgba(225,170,20,0.7)';
  g.lineWidth = 0.07 * m;
  g.setLineDash([0.5 * m, 0.35 * m]);
  for (const x of [-0.95, 0.95]) {
    g.beginPath();
    g.moveTo(px(x), pz(WALL_Z + 0.9));
    g.lineTo(px(x), pz(-1.9));
    g.stroke();
  }
  g.setLineDash([]);
  // chevrons pointing toward the camera (drive-in direction)
  g.fillStyle = 'rgba(235,232,222,0.55)';
  for (const z of [-3.9, -3.2]) {
    g.beginPath();
    g.moveTo(px(-0.55), pz(z));
    g.lineTo(px(0), pz(z + 0.4));
    g.lineTo(px(0.55), pz(z));
    g.lineTo(px(0.55), pz(z + 0.15));
    g.lineTo(px(0), pz(z + 0.55));
    g.lineTo(px(-0.55), pz(z + 0.15));
    g.fill();
  }
  // stencil
  g.save();
  g.translate(px(0), pz(2.3));
  g.fillStyle = 'rgba(235,232,222,0.32)';
  g.font = `italic 900 ${0.45 * m}px "Saira Extra Condensed", "Arial Narrow", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('BAY 01', 0, 0);
  g.restore();
  // oil stains, walkway, keep-clear hatch, contact shadows (garageDressing)
  drawFloorDecals(g, px, pz, m);
  // scuffs: erase random specks from the paint
  g.globalCompositeOperation = 'destination-out';
  const r = rng(21);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(0,0,0,${0.2 + r() * 0.6})`;
    const s = 1 + r() * 5;
    g.fillRect(r() * S, r() * S, s, s * (0.4 + r()));
  }
  g.globalCompositeOperation = 'source-over';
  return tex(c);
}

/** Turntable deck: dark brushed steel, concentric grooves, blaze index ticks + faint brand mark. */
function deckTexture() {
  const S = 1024;
  const { c, g } = canvas(S, S);
  const R = S / 2;
  g.fillStyle = '#1a1d22';
  g.fillRect(0, 0, S, S);
  g.translate(R, R);
  // brushed rings
  const r = rng(5);
  for (let i = 0; i < 380; i++) {
    const rad = r() * R;
    g.strokeStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.02 + r() * 0.04})`;
    g.lineWidth = 1 + r() * 2;
    g.beginPath();
    g.arc(0, 0, rad, 0, Math.PI * 2);
    g.stroke();
  }
  // grooves
  for (const f of [0.36, 0.62, 0.9]) {
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(0, 0, R * f, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(0, 0, R * f + 4, 0, Math.PI * 2);
    g.stroke();
  }
  // index ticks (rotation reads)
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    g.save();
    g.rotate(a);
    g.fillStyle = i % 4 === 0 ? 'rgba(255,90,20,0.95)' : 'rgba(200,205,215,0.35)';
    g.fillRect(-3, -R * 0.985, 6, i % 4 === 0 ? R * 0.07 : R * 0.04);
    g.restore();
  }
  // brand mark, etched
  g.save();
  g.globalAlpha = 0.13;
  g.scale(2.4, 2.4);
  g.translate(-MARK_W / 2, -50); // mark outline has the 12 deg lean baked in
  g.fillStyle = '#ff5a14';
  g.fill(new Path2D(MARK_D), 'evenodd');
  g.restore();
  return tex(c);
}

/** Tyre tread + sidewall for the lathe tyre (u = around, v = along the profile; crown sits at v 0.47..0.87). */
function tyreTexture() {
  const W = 512;
  const H = 128;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#26282c';
  g.fillRect(0, 0, W, H);
  const y0 = H * (1 - 0.87);
  const y1 = H * (1 - 0.47);
  g.fillStyle = '#303237';
  g.fillRect(0, y0, W, y1 - y0);
  // directional tread: V blocks + circumferential grooves
  g.strokeStyle = '#0b0c0d';
  g.lineWidth = 3;
  const mid = (y0 + y1) / 2;
  for (let i = 0; i < 48; i++) {
    const x = (i / 48) * W;
    g.beginPath();
    g.moveTo(x, y0 + 1);
    g.lineTo(x + 6, mid);
    g.lineTo(x, y1 - 1);
    g.stroke();
  }
  g.fillStyle = '#0b0c0d';
  g.fillRect(0, mid - 1.5, W, 3);
  g.fillRect(0, y0 + (y1 - y0) * 0.22, W, 2);
  g.fillRect(0, y0 + (y1 - y0) * 0.78 - 2, W, 2);
  // sidewall lettering: the flat sidewalls sit at v 0..0.067 and v 0.267..0.333 of the lathe profile
  g.fillStyle = '#1d1f22';
  g.fillRect(0, H * 0.667, W, H * 0.066);
  g.fillRect(0, H * 0.933, W, H * 0.067);
  g.textBaseline = 'middle';
  for (const yy of [H * 0.7, H * 0.967]) {
    for (let i = 0; i < 3; i++) {
      const x0 = 12 + i * (W / 3);
      g.fillStyle = 'rgba(214,212,204,0.8)';
      g.font = `italic 800 ${Math.round(H * 0.06)}px "Saira Extra Condensed", "Arial Narrow", sans-serif`;
      g.fillText('EMBERGRIP', x0, yy);
      g.fillStyle = 'rgba(255,120,40,0.85)';
      g.fillRect(x0 + 62, yy - 1.5, 24, 3);
      g.fillStyle = 'rgba(180,180,176,0.55)';
      g.font = `600 ${Math.round(H * 0.045)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
      g.fillText('SLICK  10x4.60-5', x0 + 92, yy);
    }
  }
  return tex(c);
}

/** Soft radial blob, used for glows / light pools. */
function radialTexture(stops: [number, string][], size = 256) {
  const { c, g } = canvas(size, size);
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return tex(c);
}
/** Thin glowing ring on the floor around the turntable. */
function ringGlowTexture() {
  const S = 512;
  const { c, g } = canvas(S, S);
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,90,20,0)');
  grd.addColorStop(0.62, 'rgba(255,90,20,0)');
  grd.addColorStop(0.7, 'rgba(255,100,30,0.55)');
  grd.addColorStop(0.74, 'rgba(255,90,20,0.25)');
  grd.addColorStop(1, 'rgba(255,80,10,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return tex(c);
}

/** Pegboard with painted tool shadows and tools. */
function pegboardTexture() {
  const W = 1024;
  const H = 512;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#2a2e35';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#121418';
  for (let y = 12; y < H; y += 24) for (let x = 12; x < W; x += 24) {
    g.beginPath();
    g.arc(x, y, 3.2, 0, Math.PI * 2);
    g.fill();
  }
  // frame
  g.strokeStyle = '#3c424b';
  g.lineWidth = 10;
  g.strokeRect(5, 5, W - 10, H - 10);
  // laminated torque-spec sheet + a sticker
  g.fillStyle = '#d8d3c7';
  g.fillRect(870, 300, 120, 150);
  g.fillStyle = 'rgba(30,30,30,0.6)';
  for (let i = 0; i < 9; i++) g.fillRect(882, 316 + i * 14, 70 + ((i * 17) % 26), 4);
  g.fillStyle = '#ff5a14';
  g.fillRect(882, 426, 50, 10);
  // painted shadow-board strip labels
  g.fillStyle = 'rgba(255,90,20,0.55)';
  g.fillRect(40, 300, 640, 4);
  g.fillRect(40, 40, 760, 4);
  return tex(c);
}

/** Hanging team banner (fictional team). */
function bannerTexture() {
  const W = 512;
  const H = 1024;
  const { c, g } = canvas(W, H);
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#16181d');
  grd.addColorStop(1, '#0d0e11');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  // diagonal blaze slash
  g.fillStyle = '#ff5a14';
  g.beginPath();
  g.moveTo(0, 640);
  g.lineTo(W, 520);
  g.lineTo(W, 600);
  g.lineTo(0, 720);
  g.fill();
  g.fillStyle = '#e8e4da';
  g.beginPath();
  g.moveTo(0, 740);
  g.lineTo(W, 620);
  g.lineTo(W, 636);
  g.lineTo(0, 756);
  g.fill();
  // mark
  g.save();
  g.translate(W / 2 + 10, 230);
  g.scale(2.6, 2.6);
  g.translate(-MARK_W / 2, -50); // mark outline has the 12 deg lean baked in
  g.fillStyle = '#ff5a14';
  g.fill(new Path2D(MARK_D), 'evenodd');
  g.restore();
  g.fillStyle = '#e8e4da';
  g.textAlign = 'center';
  g.font = 'italic 900 112px "Saira Extra Condensed", "Arial Narrow", sans-serif';
  g.fillText('EMBERWORKS', W / 2, 470, W - 40);
  g.font = '700 34px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.fillStyle = '#8d9097';
  g.fillText('R A C I N G   ·   P I T   C R E W', W / 2, 520);
  g.fillStyle = '#e8e4da';
  g.font = 'italic 900 220px "Saira Extra Condensed", "Arial Narrow", sans-serif';
  g.fillText('07', W / 2, 960);
  // fringe edge
  g.fillStyle = '#ff5a14';
  g.fillRect(0, 0, W, 18);
  g.fillRect(0, H - 14, W, 14);
  return tex(c);
}

/**
 * Neon sign texture (additive): brand mark + PIT CREW bent in tube.
 * Layers: tight blurred halo hugging the strokes -> saturated tube body -> hot near-white core.
 * Strokes keep a wide transparent margin so the halo reaches zero long before the plane edge.
 */
function neonTexture() {
  const W = 2048;
  const H = 512;
  const { c, g } = canvas(W, H);
  const strokes = (lw: number, color: string) => {
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = color;
    // mark (tube outline of the boost B)
    g.font = 'italic 800 290px "Saira Extra Condensed", "Arial Narrow", sans-serif';
    g.textBaseline = 'middle';
    const ms = 2.5; // mark scale: 100 units -> 250 px tall
    const markW = MARK_W * ms;
    const gap = 90;
    const textW = Math.min(1250, g.measureText('PIT CREW').width);
    const x0 = (W - (markW + gap + textW)) / 2;
    g.save();
    g.translate(x0, (H - 100 * ms) / 2);
    g.scale(ms, ms);
    g.lineWidth = lw / ms;
    g.stroke(new Path2D(MARK_D));
    g.restore();
    g.lineWidth = lw;
    g.strokeText('PIT CREW', x0 + markW + gap, H / 2 + 8, 1250);
  };
  const paint = () => {
    g.clearRect(0, 0, W, H);
    // halo: drawn once, blurred tight (fades to 0 within ~30 px of the tube; margins are >120 px)
    g.filter = 'blur(14px)';
    strokes(16, 'rgba(255,72,10,0.55)');
    g.filter = 'blur(5px)';
    strokes(10, 'rgba(255,90,20,0.6)');
    g.filter = 'none';
    // tube glass body (saturated) + hot core
    strokes(9, 'rgb(255,96,26)');
    strokes(4.5, 'rgb(255,200,150)');
    strokes(2, 'rgb(255,246,236)');
  };
  paint();
  const t = tex(c);
  t.anisotropy = 8;
  document.fonts?.load('italic 800 40px "Saira Extra Condensed"').then(() => {
    paint();
    t.needsUpdate = true;
  }).catch(() => {});
  return t;
}

/** Soft elliptical spill of neon light on the wall below the sign (additive, fades to 0 inside the plane). */
function spillTexture() {
  const S = 256;
  const { c, g } = canvas(S, S);
  const grd = g.createRadialGradient(S / 2, S * 0.3, 0, S / 2, S * 0.3, S * 0.48);
  grd.addColorStop(0, 'rgba(255,90,20,0.55)');
  grd.addColorStop(0.45, 'rgba(255,80,15,0.18)');
  grd.addColorStop(1, 'rgba(255,70,10,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return tex(c);
}

/** Night yard seen through the open door: wet lot, chain-link fence, a far shed with lit windows. */
function yardTexture() {
  const W = 512;
  const H = 256;
  const { c, g } = canvas(W, H);
  const sky = g.createLinearGradient(0, 0, 0, 150);
  sky.addColorStop(0, '#04060a');
  sky.addColorStop(1, '#14222f');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, 150);
  // far shed + lot
  g.fillStyle = '#0a0f15';
  g.fillRect(40, 96, 300, 56);
  g.fillRect(380, 110, 132, 42);
  const r = rng(41);
  for (let i = 0; i < 14; i++) {
    g.fillStyle = r() < 0.6 ? 'rgba(255,196,120,0.75)' : 'rgba(150,190,230,0.5)';
    g.fillRect(56 + i * 20, 112 + (i % 2) * 14, 8, 5);
  }
  const lot = g.createLinearGradient(0, 150, 0, H);
  lot.addColorStop(0, '#1d2c3a');
  lot.addColorStop(0.4, '#2c4256');
  lot.addColorStop(1, '#47657e');
  g.fillStyle = lot;
  g.fillRect(0, 150, W, H - 150);
  // flood light on a pole + its reflection on the wet lot
  const fl = (x: number, y: number, rad: number, a: number) => {
    const rg = g.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, `rgba(225,238,255,${a})`);
    rg.addColorStop(0.2, `rgba(150,190,235,${a * 0.35})`);
    rg.addColorStop(1, 'rgba(120,170,220,0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  };
  g.fillStyle = '#06090d';
  g.fillRect(300, 40, 3, 112);
  fl(301, 40, 46, 1);
  fl(301, 200, 60, 0.35);
  // fence
  g.strokeStyle = 'rgba(8,12,16,0.65)';
  g.lineWidth = 1;
  for (let x = -150; x < W; x += 9) {
    g.beginPath();
    g.moveTo(x, 150);
    g.lineTo(x + 60, 92);
    g.moveTo(x + 60, 150);
    g.lineTo(x, 92);
    g.stroke();
  }
  g.fillStyle = '#080c10';
  for (let x = 0; x < W; x += 64) g.fillRect(x, 88, 3, 64);
  g.fillRect(0, 88, W, 3);
  return tex(c);
}

/** Light leaking under the door: bright at the sill, fading into the room and toward the sides. */
function leakTexture() {
  const { c, g } = canvas(128, 256);
  const v = g.createLinearGradient(0, 0, 0, 256);
  v.addColorStop(0, 'rgba(255,255,255,0)');
  v.addColorStop(0.75, 'rgba(255,255,255,0.35)');
  v.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = v;
  g.fillRect(0, 0, 128, 256);
  g.globalCompositeOperation = 'destination-in';
  const h = g.createLinearGradient(0, 0, 128, 0);
  h.addColorStop(0, 'rgba(0,0,0,0)');
  h.addColorStop(0.2, 'rgba(0,0,0,1)');
  h.addColorStop(0.8, 'rgba(0,0,0,1)');
  h.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = h;
  g.fillRect(0, 0, 128, 256);
  return tex(c, false);
}

// ---------------------------------------------------------------- shaders
/** Soft volumetric-looking cone: brightest at the source, fading down and toward the silhouette. */
function coneMaterial(color: number, strength: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
    vertexShader: /* glsl */ `
      varying float vY; varying vec3 vN; varying vec3 vV;
      void main(){
        vY = uv.y;
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uStrength;
      varying float vY; varying vec3 vN; varying vec3 vV;
      void main(){
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float fall = pow(vY, 1.4) * smoothstep(0.0, 0.25, vY);
        gl_FragColor = vec4(uColor * edge * fall * uStrength, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
}

function dustMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uScale;
      attribute float aSeed;
      varying float vA;
      void main(){
        vec3 p = position;
        float t = uTime * (0.03 + aSeed * 0.05);
        p.y = mod(p.y + t + aSeed * 7.0, 4.2) + 0.15;
        p.x += sin(uTime * 0.21 + aSeed * 40.0) * 0.25;
        p.z += cos(uTime * 0.17 + aSeed * 31.0) * 0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.6 + aSeed * 1.4) * uScale / -mv.z;
        // brighter inside the key light shaft (axis at x=z=0), dim at the edges and near the floor
        float r = length(p.xz);
        vA = (0.25 + 0.75 * smoothstep(2.2, 0.4, r)) * smoothstep(0.1, 0.8, p.y) * (0.45 + 0.55 * sin(uTime * 0.8 + aSeed * 60.0) * 0.5 + 0.275);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * vA;
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.68) * a * 0.4, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

function addTo(parent: THREE.Object3D, o: THREE.Object3D, x = 0, y = 0, z = 0) {
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

// ---------------------------------------------------------------- environment for reflections
/** Tiny emissive "room" baked to a PMREM env: ceiling tubes, cold door, blaze neon, so paint & epoxy reflect the garage. */
export function garageEnvScene() {
  const s = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(20, 8, 16), new THREE.MeshBasicMaterial({ color: 0x0b0d10, side: THREE.BackSide }));
  room.position.y = 3;
  s.add(room);
  const strip = (w: number, h: number, d: number, x: number, y: number, z: number, color: number, k: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) }));
    m.position.set(x, y, z);
    s.add(m);
  };
  for (const z of [-3, 0, 3]) strip(5, 0.1, 0.35, 0, 6.8, z, 0xfff1dc, 3.2); // ceiling tubes
  strip(4.5, 3.2, 0.1, 0, 1.6, -7.9, 0x6f9cc8, 1.2); // door to the yard
  strip(3, 0.3, 0.1, -6, 3.3, -7.9, BLAZE, 3); // neon
  strip(0.1, 2.5, 6, 9.9, 3, 0, 0x8fb4e0, 0.5); // cool side spill
  strip(0.1, 2.5, 6, -9.9, 3, 0, 0xffc690, 0.35); // warm side spill
  strip(20, 0.1, 16, 0, -0.95, 0, 0x16181b, 1); // floor
  return s;
}

// ---------------------------------------------------------------- scene
export class GarageScene {
  readonly root = new THREE.Group();
  /** World-space carrier the kart rides on (moved by drive-in, rotated by the turntable). */
  readonly carrier = new THREE.Group();
  readonly deck = new THREE.Group();
  readonly key: THREE.SpotLight;
  private shutter: THREE.Mesh;
  private shutterOpen = 0.1;
  private ledMat: THREE.MeshBasicMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private neonMat: THREE.MeshBasicMaterial;
  private neonSpillMat: THREE.MeshBasicMaterial;
  private neonLight: THREE.PointLight;
  private leakMat: THREE.MeshBasicMaterial;
  private dust: THREE.ShaderMaterial;
  private banner: THREE.Object3D;
  private dressing: GarageDressing;
  private disposables: { dispose(): void }[] = [];

  constructor() {
    const R = this.root;
    const own = <T extends { dispose(): void }>(x: T) => (this.disposables.push(x), x);

    // ---------------- floor: worn concrete under a glossy epoxy coat
    const tl = new THREE.TextureLoader();
    const ld = (n: string, srgb: boolean) => {
      const t = tl.load(`/assets/tex/concrete_floor_worn_001_${n}_1k.jpg`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(5, 5);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return own(t);
    };
    const floorMat = own(
      new THREE.MeshStandardMaterial({
        color: 0x4a4d52,
        map: ld('diff', true),
        normalMap: ld('nor_gl', false),
        normalScale: new THREE.Vector2(0.35, 0.35),
        roughnessMap: ld('rough', false),
        roughness: 0.5,
        metalness: 0.0,
        // glare pass: 0.55 stretched the env's ceiling tube into a hot white streak in front of the deck
        envMapIntensity: 0.3,
      }),
    );
    const floor = new THREE.Mesh(own(new THREE.PlaneGeometry(26, 26)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = -3;
    floor.receiveShadow = true;
    R.add(floor);


    // ---------------- back wall with door opening
    const wt = wallTextures();
    own(wt.map);
    own(wt.normal);
    const wallMat = own(new THREE.MeshStandardMaterial({ color: 0x9aa0aa, map: wt.map, normalMap: wt.normal, metalness: 0.55, roughness: 0.55, envMapIntensity: 0.5 }));
    const half = DOOR_W / 2 + 0.25;
    const wallPieces: Geo[] = [];
    const wallPiece = (x0: number, x1: number, y0: number, y1: number) => {
      const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
      // world-scaled UVs so the ribs line up across pieces (one tile = 2 m)
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (x0 + uv.getX(i) * (x1 - x0)) / 2, (y0 + uv.getY(i) * (y1 - y0)) / 2);
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, WALL_Z);
      wallPieces.push(g);
    };
    wallPiece(-13, -half, 0, 8);
    wallPiece(half, PED_DOOR.x0, 0, 8);
    wallPiece(PED_DOOR.x0, PED_DOOR.x1, PED_DOOR.h, 8);
    wallPiece(PED_DOOR.x1, 13, 0, 8);
    wallPiece(-half, half, DOOR_H + 0.25, 8);
    R.add(new THREE.Mesh(own(merge(wallPieces)), wallMat));

    // side walls (barely in frame; keep the room closed for reflections)
    const sideG = new THREE.PlaneGeometry(16, 8);
    sideG.translate(0, 4, 0);
    const sideL = new THREE.Mesh(own(sideG), wallMat);
    sideL.rotation.y = Math.PI / 2;
    sideL.position.set(-9.5, 0, 0);
    const sideR = sideL.clone();
    sideR.rotation.y = -Math.PI / 2;
    sideR.position.x = 9.5;
    R.add(sideL, sideR);

    // ---------------- yard behind the door
    const yard = new THREE.Mesh(own(new THREE.PlaneGeometry(14, 7)), own(new THREE.MeshBasicMaterial({ map: own(yardTexture()), color: 0x6f7a88, fog: false })));
    yard.position.set(0, 3.0, -10.5);
    R.add(yard);

    // ---------------- roll-up shutter
    const st = shutterTextures();
    own(st.map);
    own(st.normal);
    this.shutter = new THREE.Mesh(
      own(new THREE.PlaneGeometry(DOOR_W, DOOR_H + 0.3)),
      own(new THREE.MeshStandardMaterial({ color: 0xc4cad3, map: st.map, normalMap: st.normal, metalness: 0.55, roughness: 0.45, envMapIntensity: 0.8 })),
    );
    this.shutter.position.set(0, 0, WALL_Z - 0.12);
    R.add(this.shutter);
    this.setShutter(this.shutterOpen);

    // light leaking under the door onto the epoxy
    this.leakMat = own(new THREE.MeshBasicMaterial({ map: own(leakTexture()), color: 0x6c9bd0, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    const leak = new THREE.Mesh(own(new THREE.PlaneGeometry(DOOR_W + 1.2, 3.4)), this.leakMat);
    leak.rotation.x = -Math.PI / 2;
    leak.position.set(0, 0.008, WALL_Z + 1.7);
    R.add(leak);

    // ---------------- props: painted metal (P), tool steel / chrome (M), rubber & plastic (K) -> one mesh each
    const kit: Kit = { P: [], M: [], K: [], E: [] };
    const P = kit.P;
    const M = kit.M;
    const K = kit.K;
    const STEEL = 0x2a2e35;
    const DARK = 0x16181c;
    const ALU = 0x9aa2ad;
    const ORANGE = 0xd9480f;
    // door frame + roller housing
    P.push(box(0.28, DOOR_H + 0.3, 0.3, -half + 0.1, (DOOR_H + 0.3) / 2, WALL_Z + 0.05, STEEL));
    P.push(box(0.28, DOOR_H + 0.3, 0.3, half - 0.1, (DOOR_H + 0.3) / 2, WALL_Z + 0.05, STEEL));
    P.push(box(DOOR_W + 0.9, 0.55, 0.55, 0, DOOR_H + 0.5, WALL_Z + 0.18, 0x23262c));
    // wall skirting + structural columns
    P.push(box(13 + PED_DOOR.x0, 0.5, 0.12, (-13 + PED_DOOR.x0) / 2, 0.25, WALL_Z + 0.06, 0x1b1d21));
    P.push(box(13 - PED_DOOR.x1, 0.5, 0.12, (13 + PED_DOOR.x1) / 2, 0.25, WALL_Z + 0.06, 0x1b1d21));
    for (const x of [-7.6, 7.6]) {
      P.push(box(0.36, 8, 0.36, x, 4, WALL_Z + 0.2, 0x1f2227));
      P.push(box(0.5, 0.5, 0.5, x, 0.25, WALL_Z + 0.2, 0xb8860b));
    }

    // workbench (left, x -7..-4)
    const bx = -5.7;
    const bz = WALL_Z + 0.48;
    P.push(box(3.0, 0.08, 0.86, bx, 0.94, bz, 0x5b4632)); // butcher-block top
    P.push(box(3.04, 0.05, 0.9, bx, 0.88, bz, STEEL));
    for (const sx of [-1.42, 1.42]) for (const sz of [-0.36, 0.36]) P.push(box(0.07, 0.88, 0.07, bx + sx, 0.44, bz + sz, STEEL));
    P.push(box(2.9, 0.04, 0.76, bx, 0.22, bz, STEEL)); // lower shelf
    // drawer unit under the bench
    P.push(box(0.9, 0.62, 0.78, bx + 0.9, 0.53, bz, 0x2f343c));
    for (let i = 0; i < 3; i++) {
      P.push(box(0.84, 0.17, 0.02, bx + 0.9, 0.34 + i * 0.2, bz + 0.4, 0x3a4049));
      M.push(box(0.3, 0.025, 0.04, bx + 0.9, 0.4 + i * 0.2, bz + 0.42, ALU));
    }
    // items on the bench: bench vice, parts bins, oil, impact gun
    P.push(box(0.18, 0.1, 0.2, bx - 1.1, 1.03, bz + 0.22, 0x3b5f8a));
    P.push(box(0.2, 0.09, 0.05, bx - 1.1, 1.12, bz + 0.3, 0x3b5f8a));
    P.push(box(0.2, 0.09, 0.05, bx - 1.1, 1.12, bz + 0.16, 0x3b5f8a));
    M.push(cyl(0.012, 0.012, 0.36, bx - 1.1, 1.1, bz + 0.38, ALU, 8, Math.PI / 2));
    M.push(cyl(0.008, 0.008, 0.2, bx - 1.1, 1.1, bz + 0.56, ALU, 6, 0, Math.PI / 2));
    const binCols = [0xff5a14, 0x2f6fd0, 0xff5a14, 0xe8e4da, 0xff5a14, 0x2f6fd0];
    binCols.forEach((c, i) => P.push(box(0.16, 0.11, 0.24, bx - 0.55 + i * 0.19, 1.035, bz - 0.22, c)));
    oilCan(kit, bx + 0.2, 0.98, bz + 0.18, 0x1c1d21, 0xff5a14);
    oilCan(kit, bx + 0.32, 0.98, bz + 0.2, 0x1c1d21, 0xff5a14);
    oilCan(kit, bx + 0.46, 0.98, bz + 0.12, 0xd9a514, 0x1c1d21, true);
    const gun: Kit = { P: [], M: [], K: [], E: [] };
    impactGun(gun);
    for (const k of ['P', 'M', 'K'] as const) for (const g of gun[k]) kit[k].push(g.rotateY(0.5).translate(bx - 0.4, 1.025, bz + 0.22));
    M.push(cyl(0.012, 0.012, 0.7, bx + 1.2, 1.33, bz - 0.1, ALU, 6, 0, 0.5));
    P.push(cyl(0.04, 0.11, 0.12, bx + 1.03, 1.62, bz - 0.1, STEEL, 12));
    // pegboard frame/backer + the modelled tool set
    P.push(box(3.1, 1.62, 0.05, bx, 1.92, WALL_Z + 0.03, 0x1c1f24));
    pegboardTools(kit, bx, 1.92, WALL_Z + 0.06);

    // neon backing: black acrylic board on four chrome standoffs, transformer box + feed cable
    P.push(box(1.62, 0.46, 0.02, NEON_X, NEON_Y, WALL_Z + 0.06, 0x0b0c0e));
    for (const sx of [-0.75, 0.75]) for (const sy of [-0.18, 0.18]) M.push(cyl(0.012, 0.012, 0.06, NEON_X + sx, NEON_Y + sy, WALL_Z + 0.04, 0xd5dbe2, 10, Math.PI / 2));
    P.push(box(0.16, 0.1, 0.06, NEON_X - 0.55, NEON_Y + 0.36, WALL_Z + 0.03, 0x22252a));
    K.push(cyl(0.006, 0.006, 0.6, NEON_X - 0.55, NEON_Y + 0.71, WALL_Z + 0.03, 0x111214, 6));

    // tool chest (left of the door): tall roll cab
    const tx = -3.1;
    const tz = WALL_Z + 0.55;
    P.push(box(1.05, 1.0, 0.62, tx, 0.62, tz, 0x7a1d10)); // cab body (deep oxide red)
    P.push(box(1.05, 0.5, 0.55, tx, 1.37, tz - 0.03, 0x7a1d10)); // top box
    P.push(box(1.09, 0.03, 0.66, tx, 1.135, tz, DARK));
    P.push(box(1.09, 0.025, 0.6, tx, 1.635, tz - 0.03, DARK));
    const dh = [0.1, 0.1, 0.14, 0.14, 0.2, 0.24];
    let dy = 1.09;
    for (const h of dh) {
      dy -= h + 0.012;
      P.push(box(0.98, h, 0.015, tx, dy + h / 2, tz + 0.315, 0x8c2414));
      M.push(box(0.92, 0.022, 0.03, tx, dy + h - 0.025, tz + 0.33, ALU));
    }
    for (let i = 0; i < 3; i++) {
      P.push(box(0.98, 0.1, 0.015, tx, 1.2 + i * 0.12, tz + 0.255, 0x8c2414));
      M.push(box(0.92, 0.02, 0.03, tx, 1.27 + i * 0.12, tz + 0.27, ALU));
    }
    P.push(box(1.0, 0.05, 0.02, tx, 0.12, tz + 0.315, DARK));
    for (const sx of [-0.44, 0.44]) for (const sz of [-0.24, 0.24]) {
      K.push(cyl(0.05, 0.05, 0.035, tx + sx, 0.06, tz + sz, DARK, 14, 0, Math.PI / 2)); // castors
      M.push(box(0.05, 0.03, 0.06, tx + sx, 0.11, tz + sz, ALU));
    }
    M.push(cyl(0.014, 0.014, 0.56, tx + 0.6, 0.98, tz, ALU, 8, Math.PI / 2)); // side push handle
    for (const sz of [-0.27, 0.27]) M.push(box(0.08, 0.025, 0.025, tx + 0.56, 0.98, tz + sz, ALU));
    M.push(box(0.04, 0.04, 0.015, tx, 1.58, tz + 0.25, ALU)); // lock
    P.push(box(0.6, 0.08, 0.012, tx, 1.47, tz + 0.255, 0x161616)); // brand plate (fictional: FORGEBOX)
    // floor equipment: trolley jack, air compressor + hose, oil drums, tripod work light
    const placeK = (fn: (k: Kit) => void, x: number, z: number, ry: number) => {
      const t: Kit = { P: [], M: [], K: [], E: [] };
      fn(t);
      for (const k of ['P', 'M', 'K', 'E'] as const) for (const g of t[k]) kit[k].push(g.rotateY(ry).translate(x, 0, z));
    };
    placeK(floorJack, 2.15, -2.75, -2.4);
    placeK(compressor, -2.85, -3.55, 0.35);
    oilCan(kit, -3.75, 0, -3.75, 0xd9a514, 0x1c1d21, true);
    oilCan(kit, -3.6, 0, -3.62, 0x1c1d21, 0xff5a14, true);
    placeK(workLight, 2.7, -1.75, -1.0);

    // tyre rack (right, x 3.4..6.6): orange beams, steel uprights
    const rx = 5.2;
    const rz = WALL_Z + 0.42;
    for (const sx of [-1.6, 0, 1.6]) for (const sz of [-0.28, 0.28]) P.push(box(0.07, 2.9, 0.07, rx + sx, 1.45, rz + sz, 0x2b5aa8));
    for (const ly of [0.36, 1.3, 2.24]) {
      for (const sz of [-0.28, 0.28]) P.push(box(3.3, 0.09, 0.06, rx, ly, rz + sz, 0xe0570f));
    }

    // hanging industrial lamps (shades)
    const lamps: [number, number, number][] = [
      [-4.9, 3.3, -3.4],
      [4.1, 3.3, -2.9],
      [0, 3.9, -2.2],
    ];
    for (const [x, y, z] of lamps) {
      P.push(cyl(0.008, 0.008, 3, x, y + 1.6, z, 0x111111, 4));
      P.push(cyl(0.07, 0.42, 0.3, x, y, z, 0x1d2025, 20, 0, 0, true));
      P.push(cyl(0.08, 0.08, 0.12, x, y + 0.2, z, 0x1d2025, 10));
    }
    // fluorescent battens on the wall (housings)
    const battens: [number, number][] = [
      [-6.2, 3.25],
      [5.1, 3.2],
    ];
    for (const [x, y] of battens) P.push(box(1.6, 0.07, 0.12, x, y + 0.05, WALL_Z + 0.07, 0x2a2d32));
    // ceiling truss far back (silhouette at the top of the frame)
    P.push(box(20, 0.22, 0.22, 0, 4.4, WALL_Z + 1.2, 0x15171a));
    for (let i = -9; i <= 9; i++) P.push(box(0.05, 0.05, 0.9, i, 4.28, WALL_Z + 1.2, 0x15171a, 0, 0.7));

    const propsMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.5, envMapIntensity: 0.9 }));
    const emiMat = own(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false }));
    // set dressing: lived-in workshop layer (writes into P/M/K/E, adds a few dedicated meshes)
    const extraTyres: THREE.Matrix4[] = [];
    this.dressing = new GarageDressing({ root: R, kit, tyres: extraTyres, own, propsMat, emiMat });
    // floor markings are painted after the dressing registered its contact shadows
    const marks = new THREE.Mesh(
      own(new THREE.PlaneGeometry(12, 12)),
      own(new THREE.MeshStandardMaterial({ map: own(floorMarkTexture()), transparent: true, roughness: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })),
    );
    marks.rotation.x = -Math.PI / 2;
    marks.position.y = 0.004;
    marks.receiveShadow = true;
    R.add(marks);
    R.add(new THREE.Mesh(own(merge(P)), propsMat));
    const toolMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.28, envMapIntensity: 1.6 }));
    R.add(new THREE.Mesh(own(merge(M)), toolMat));
    const gripMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.0, roughness: 0.62, envMapIntensity: 0.7 }));
    R.add(new THREE.Mesh(own(merge(K)), gripMat));

    // hazard jamb wraps
    const hz: Geo[] = [];
    for (const x of [-half + 0.1, half - 0.1]) {
      const g = new THREE.BoxGeometry(0.3, 1.6, 0.32);
      g.translate(x, 0.8, WALL_Z + 0.05);
      hz.push(g.toNonIndexed());
    }
    const hzMat = own(new THREE.MeshStandardMaterial({ map: own(hazardTexture()), roughness: 0.6 }));
    R.add(new THREE.Mesh(own(merge(hz)), hzMat));

    // pegboard face
    const peg = new THREE.Mesh(own(new THREE.PlaneGeometry(3.0, 1.5)), own(new THREE.MeshStandardMaterial({ map: own(pegboardTexture()), roughness: 0.65, metalness: 0.2 })));
    peg.position.set(bx, 1.92, WALL_Z + 0.06);
    R.add(peg);

    // ---------------- tyres (one instanced mesh): rack rows standing up + floor stacks lying flat
    const prof: THREE.Vector2[] = [];
    const ri = 0.17;
    const ro = 0.29;
    const hw = 0.12;
    const N = 10;
    // rounded rectangle profile (x = radius, y = axial)
    for (let i = 0; i <= N; i++) {
      const a = -Math.PI / 2 + (i / N) * Math.PI;
      prof.push(new THREE.Vector2(ro - 0.05 + Math.cos(a) * 0.05, Math.sin(a) * hw));
    }
    prof.push(new THREE.Vector2(ri + 0.02, hw * 0.92));
    prof.push(new THREE.Vector2(ri, hw * 0.75));
    prof.push(new THREE.Vector2(ri, -hw * 0.75));
    prof.push(new THREE.Vector2(ri + 0.02, -hw * 0.92));
    prof.push(prof[0].clone());
    prof.reverse();
    const tyreGeo = own(new THREE.LatheGeometry(prof, 36));
    const tyreTex = own(tyreTexture());
    const tyreMat = own(new THREE.MeshStandardMaterial({ map: tyreTex, bumpMap: tyreTex, bumpScale: 2.5, color: 0x9a9a9a, roughness: 0.8, metalness: 0.0, envMapIntensity: 0.6 }));
    const xf: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion();
    const m4 = (x: number, y: number, z: number, rx_: number, ry_: number, rz_: number) =>
      new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromEuler(new THREE.Euler(rx_, ry_, rz_)), new THREE.Vector3(1, 1, 1));
    const tr = rng(17);
    for (const ly of [0.36, 1.3, 2.24]) {
      const count = ly > 2 ? 9 : 11;
      for (let i = 0; i < count; i++) {
        if (ly < 1 && (i === 3 || i === 4)) continue; // gap on the bottom row
        // stood on the tread, axis along x -> tyres side by side
        xf.push(m4(rx - 1.5 + i * 0.27 + (tr() - 0.5) * 0.02, ly + 0.05 + ro, rz, 0, 0, Math.PI / 2 + (tr() - 0.5) * 0.06));
      }
    }
    // floor stacks
    const stacks: [number, number, number][] = [
      [1.75, -4.5, 5],
      [4.65, -4.0, 3],
      [-4.15, -4.35, 3],
      [3.4, 2.1, 4],
      [4.0, 1.7, 3],
    ];
    for (const [sx, sz, n] of stacks) for (let i = 0; i < n; i++) xf.push(m4(sx + (tr() - 0.5) * 0.04, hw + i * hw * 2, sz + (tr() - 0.5) * 0.04, 0, tr() * 6, 0));
    // one leaning against the stack
    xf.push(m4(1.95, ro, -4.0, 0.25, 0.4, Math.PI / 2));
    xf.push(...extraTyres);
    const tyres = new THREE.InstancedMesh(tyreGeo, tyreMat, xf.length);
    xf.forEach((m, i) => tyres.setMatrixAt(i, m));
    tyres.instanceMatrix.needsUpdate = true;
    R.add(tyres);

    // ---------------- banner (right of the door)
    const bannerGeo = new THREE.PlaneGeometry(1.1, 2.2, 8, 1);
    const bp = bannerGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) bp.setZ(i, Math.sin(bp.getX(i) * 6) * 0.03);
    bannerGeo.computeVertexNormals();
    bannerGeo.translate(0, -1.1, 0);
    const banner = new THREE.Mesh(own(bannerGeo), own(new THREE.MeshStandardMaterial({ map: own(bannerTexture()), roughness: 0.9, side: THREE.DoubleSide })));
    const bannerRod = new THREE.Group();
    bannerRod.add(banner);
    const rod = new THREE.Mesh(own(new THREE.CylinderGeometry(0.02, 0.02, 1.3, 6)), propsMat);
    rod.geometry.rotateZ(Math.PI / 2);
    bannerRod.add(rod);
    bannerRod.position.set(2.95, 3.75, WALL_Z + 0.9);
    bannerRod.rotation.y = -0.15;
    R.add(bannerRod);
    this.banner = bannerRod;

    // ---------------- emissive bits: lamp bulbs, tubes (one merged unlit mesh)
    const E: Geo[] = kit.E;
    for (const [x, y, z] of lamps) E.push(cyl(0.1, 0.1, 0.02, x, y - 0.14, z, 0xfff0d8, 16));
    for (const [x, y] of battens) E.push(cyl(0.025, 0.025, 1.5, x, y, WALL_Z + 0.12, 0xf2f6ff, 8, 0, Math.PI / 2));
    E.push(box(0.36, 0.06, 0.02, 0, DOOR_H + 0.85, WALL_Z + 0.46, 0xff5a14)); // door status LED bar
    const emi = new THREE.Mesh(own(merge(E)), emiMat);
    // push the colour above 1 so they read as light sources
    (emi.geometry.attributes.color as THREE.BufferAttribute).array.forEach((v, i, a) => ((a as Float32Array)[i] = v * 2.2));
    R.add(emi);

    // glows: wall washes under the battens + halos (additive, one material)
    const glowTex = own(radialTexture([[0, 'rgba(255,255,255,0.9)'], [0.25, 'rgba(255,255,255,0.28)'], [1, 'rgba(255,255,255,0)']]));
    const G: Geo[] = [];
    for (const [x, y] of battens) {
      const g = new THREE.PlaneGeometry(3.4, 2.4);
      g.translate(x, y - 0.6, WALL_Z + 0.09);
      G.push(painted(g, 0x9fb8d8));
    }
    for (const [x, y, z] of lamps) {
      const g = new THREE.PlaneGeometry(0.9, 0.9);
      g.translate(x, y - 0.16, z + 0.01);
      G.push(painted(g, 0xffc890));
    }
    const glow = new THREE.Mesh(
      own(merge(G)),
      own(new THREE.MeshBasicMaterial({ map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5, fog: false })),
    );
    R.add(glow);

    // light cones under the lamps + the key shaft
    const C: Geo[] = [];
    for (const [x, y, z] of lamps) {
      const g = new THREE.CylinderGeometry(0.4, 1.7, y - 0.2, 24, 1, true);
      g.translate(x, (y - 0.2) / 2, z);
      C.push(g);
    }
    {
      const g = new THREE.CylinderGeometry(0.4, 1.7, 6, 32, 1, true);
      g.translate(0.4, 3, 0.5);
      C.push(g);
    }
    R.add(new THREE.Mesh(own(merge(C)), own(coneMaterial(0xffd6a8, 0.08))));

    // ---------------- neon sign (left wall above the bench): tube plane on a black acrylic board (board is in the props mesh)
    this.neonMat = own(
      new THREE.MeshBasicMaterial({ map: own(neonTexture()), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false, color: new THREE.Color(1.5, 1.25, 1.15) }),
    );
    const ntm = new THREE.Mesh(own(new THREE.PlaneGeometry(1.56, 0.39)), this.neonMat);
    ntm.position.set(NEON_X, NEON_Y, WALL_Z + 0.085);
    this.neonSpillMat = own(new THREE.MeshBasicMaterial({ map: own(spillTexture()), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0.6 }));
    const spill = new THREE.Mesh(own(new THREE.PlaneGeometry(2.4, 1.4)), this.neonSpillMat);
    spill.position.set(NEON_X, NEON_Y - 0.45, WALL_Z + 0.015);
    R.add(spill, ntm);

    // ---------------- turntable
    const base = new THREE.Mesh(
      own(new THREE.CylinderGeometry(1.38, 1.47, TT_TOP - 0.01, 64)),
      own(new THREE.MeshStandardMaterial({ color: 0x111317, metalness: 0.85, roughness: 0.32, envMapIntensity: 1.1 })),
    );
    base.position.y = (TT_TOP - 0.01) / 2;
    base.receiveShadow = true;
    R.add(base);
    const deckMesh = new THREE.Mesh(
      own(new THREE.CircleGeometry(1.3, 72)),
      own(new THREE.MeshStandardMaterial({ map: own(deckTexture()), metalness: 0.75, roughness: 0.38, envMapIntensity: 1.0 })),
    );
    deckMesh.rotation.x = -Math.PI / 2;
    deckMesh.receiveShadow = true;
    this.deck.position.y = TT_TOP;
    this.deck.add(deckMesh);
    R.add(this.deck);
    this.ledMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(BLAZE).multiplyScalar(2.2), toneMapped: false, fog: false }));
    const led = new THREE.Mesh(own(new THREE.TorusGeometry(1.34, 0.015, 6, 128)), this.ledMat);
    led.rotation.x = Math.PI / 2;
    led.position.y = TT_TOP - 0.005;
    R.add(led);
    this.ringMat = own(new THREE.MeshBasicMaterial({ map: own(ringGlowTexture()), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0.9 }));
    const ring = new THREE.Mesh(own(new THREE.PlaneGeometry(4.0, 4.0)), this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.006;
    R.add(ring);

    // ---------------- dust motes
    const DN = 260;
    const dpos = new Float32Array(DN * 3);
    const dseed = new Float32Array(DN);
    const dr = rng(99);
    for (let i = 0; i < DN; i++) {
      const a = dr() * Math.PI * 2;
      const rr = Math.sqrt(dr()) * 2.6;
      dpos[i * 3] = Math.cos(a) * rr;
      dpos[i * 3 + 1] = dr() * 4;
      dpos[i * 3 + 2] = Math.sin(a) * rr - 0.5;
      dseed[i] = dr();
    }
    const dg = own(new THREE.BufferGeometry());
    dg.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(dseed, 1));
    this.dust = own(dustMaterial());
    const dust = new THREE.Points(dg, this.dust);
    dust.frustumCulled = false;
    R.add(dust);

    // ---------------- lights
    R.add(new THREE.HemisphereLight(0x8a9bb5, 0x1a1612, 0.35));
    const key = new THREE.SpotLight(0xffdcb4, 70, 14, 0.52, 0.65, 1.6);
    key.position.set(0.6, 5.6, 1.4);
    key.target.position.set(0, 0.3, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 5;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 9;
    this.key = key;
    R.add(key, key.target);
    // cool rims from behind-left / behind-right
    for (const [x, y, z, i] of [
      [-3.6, 3.4, -3.8, 45],
      [3.8, 2.8, -3.4, 38],
    ]) {
      const s = new THREE.SpotLight(0x86b4ff, i, 10, 0.55, 0.8, 1.5);
      s.position.set(x, y, z);
      s.target.position.set(0, 0.5, 0);
      R.add(s, s.target);
    }
    // the yard light pours in through the door
    // sign wash: a high fitting grazes the shutter so the painted BLASTKART ARENA livery reads
    const yardL = new THREE.SpotLight(0xffe4c4, 30, 9, 0.62, 0.75, 1.3);
    yardL.position.set(0.3, 4.3, -2.2);
    yardL.target.position.set(0, 2.3, WALL_Z);
    R.add(yardL, yardL.target);
    // warm lamps over bench and rack
    for (const [x, y, z] of lamps.slice(0, 2)) {
      const p = new THREE.PointLight(0xffc68a, 14, 7, 1.6);
      p.position.set(x, y - 0.3, z);
      R.add(p);
    }
    // neon spill
    this.neonLight = new THREE.PointLight(BLAZE, 1.6, 4, 1.6);
    this.neonLight.position.set(NEON_X, NEON_Y - 0.55, WALL_Z + 0.6);
    R.add(this.neonLight);
    // blaze bounce from the turntable LED ring
    // glare pass: at 2 (12 cm over the glossy epoxy) its specular burned a white streak into the floor below the deck
    const ledL = new THREE.PointLight(0xff6a1a, 0.7, 4, 1.6);
    ledL.position.set(0, 0.12, 1.7);
    R.add(ledL);

    R.add(this.carrier);
  }

  /** Door open height in metres (0 = shut). */
  setShutter(open: number) {
    this.shutterOpen = open;
    const h = DOOR_H + 0.3;
    this.shutter.position.y = open + h / 2;
  }
  get shutterHeight() {
    return this.shutterOpen;
  }

  update(t: number) {
    this.dust.uniforms.uTime.value = t;
    this.dressing.update(t);
    // neon buzz: mostly steady with a rare flicker
    // steady tube with a faint hum; roughly every 23 s a short (~0.3 s) stutter
    const cyc = (t + 7) % 23;
    const f = cyc < 0.32 && Math.sin(t * 61) > -0.2 ? 0.45 : 1;
    const hum = 0.97 + Math.sin(t * 9.3) * 0.015 + Math.sin(t * 2.1) * 0.015;
    this.neonMat.opacity = f * hum;
    this.neonSpillMat.opacity = 0.6 * f * hum;
    this.neonLight.intensity = 1.6 * f * hum;
    this.ringMat.opacity = 0.75 + Math.sin(t * 1.6) * 0.15;
    this.ledMat.color.setHex(BLAZE).multiplyScalar(1.5 + Math.sin(t * 1.6) * 0.25);
    this.banner.rotation.z = Math.sin(t * 0.5) * 0.012;
    this.banner.rotation.y = -0.15 + Math.sin(t * 0.37) * 0.04;
    this.leakMat.opacity = 0.12 + Math.min(1, this.shutterOpen / 2) * 0.4;
  }

  /** Point sprite scale for the dust (pixels per metre at 1 m). */
  setViewportHeight(px: number) {
    this.dust.uniforms.uScale.value = px * 0.012;
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
  }
}
