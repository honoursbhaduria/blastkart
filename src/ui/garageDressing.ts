import * as THREE from 'three';
import { box, cyl, extrude, lathe, merge, painted, place, spanner, type Geo, type Kit } from './garageProps';

/**
 * Set dressing for the landing pit garage (garageScene.ts): the lived-in layer on top of the shell.
 * Almost everything is emitted into the scene's shared P / M / K / E buckets (merged into one mesh each), so the
 * dressing itself only adds a handful of draw calls: one printed-surface atlas mesh, one additive glow mesh,
 * the telemetry screen, a blinking status LED, the drum-fan rotor, two swaying LED battens and the clock hands.
 *
 * Fictional team: EMBERWORKS RACING (kart 07). Kart at the origin, camera on +Z, back wall at z = -5.
 * Composition rules: r < 1.9 m around the turntable stays clear; tall props live in the left third; the stats
 * panel region (right of the kart) only gets dark, low-contrast things; the bottom UI bar covers z > ~3.1.
 */

const WALL_Z = -5;
/** Personnel door next to the roller shutter (wall is cut here by garageScene). */
export const PED_DOOR = { x0: 2.62, x1: 3.42, h: 2.08 };

const CHROME = 0xd5dbe2;
const STEEL_T = 0x9ea6b0;
const ALU = 0x9aa2ad;
const BLACK = 0x111214;
const GRAPHITE = 0x23272e;
const BLAZE = 0xff5a14;
const RED = 0xb3170c;
const FUEL_RED = 0xa3160d;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function newKit(): Kit {
  return { P: [], M: [], K: [], E: [] };
}
/** Tube along a curve, vertex coloured. */
function tube(pts: THREE.Vector3[], r: number, color: number, seg = 48, radial = 6): Geo {
  return painted(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, radial), color);
}
/** Rounded-rect shape centred on the origin. */
function rrect(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
function mat4(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, s = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, s, s));
}

// ---------------------------------------------------------------- printed-surface atlas (1024 x 1024, drawn once)
const AW = 1024;
const AH = 1024;
type Rect = [number, number, number, number]; // px x0, y0, x1, y1
const R_BOARD: Rect = [0, 0, 640, 400]; // whiteboard
const R_FIRE: Rect = [640, 0, 800, 220]; // fire point sign
const R_CLOCK: Rect = [800, 0, 1024, 224]; // clock face
const R_PIT: Rect = [0, 400, 400, 680]; // pit board
const R_KEYS: Rect = [400, 400, 720, 600]; // laptop keyboard deck
const R_FLAG: Rect = [0, 680, 512, 1000]; // team flag
const R_SHEET: Rect = [720, 400, 900, 640]; // setup sheet on a clipboard
const R_PLATE: Rect = [512, 700, 1024, 800]; // cabinet brand plate
const R_COVER: Rect = [512, 820, 1024, 1024]; // car-cover print

function atlasTexture() {
  const c = document.createElement('canvas');
  c.width = AW;
  c.height = AH;
  const g = c.getContext('2d')!;
  const marker = (size: number, w = 600) => `${w} ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  const paint = () => {
    g.clearRect(0, 0, AW, AH);
    g.fillStyle = '#202227';
    g.fillRect(0, 0, AW, AH);
    // ---- whiteboard with setup notes (fictional team / numbers)
    {
      const [x0, y0, x1, y1] = R_BOARD;
      const w = x1 - x0;
      const h = y1 - y0;
      const bg = g.createLinearGradient(x0, y0, x1, y1);
      bg.addColorStop(0, '#e9ecee');
      bg.addColorStop(0.6, '#dfe3e6');
      bg.addColorStop(1, '#d2d6da');
      g.fillStyle = bg;
      g.fillRect(x0, y0, w, h);
      // ghosting of old wiped notes
      const r = rng(5);
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `rgba(90,110,140,${0.03 + r() * 0.05})`;
        g.fillRect(x0 + r() * w, y0 + r() * h, 30 + r() * 140, 3 + r() * 6);
      }
      g.save();
      g.translate(x0, y0);
      const line = (txt: string, x: number, y: number, col: string, size = 30, rot = -0.012) => {
        g.save();
        g.translate(x, y);
        g.rotate(rot);
        g.fillStyle = col;
        g.font = marker(size);
        g.fillText(txt, 0, 0);
        g.restore();
      };
      line('KART 07  /  SETUP  R4', 24, 48, '#1b2a6b', 40);
      g.strokeStyle = '#1b2a6b';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(24, 58);
      g.lineTo(330, 54);
      g.stroke();
      line('FRONT   toe -1.5  camber -0.8', 24, 100, '#16181c');
      line('REAR    ride h 28 mm   ARB 2', 24, 138, '#16181c');
      line('TYRES   F 0.82   R 0.86 bar (hot)', 24, 176, '#16181c');
      line('GEAR    13 / 78     RPM cut 14.2k', 24, 214, '#16181c');
      line('BRAKE BIAS  58 F', 24, 252, '#b3170c', 32);
      line('BOX  L14  — slicks', 24, 300, '#b3170c', 40, -0.03);
      line('Q:  1:02.418   P3', 24, 346, '#1b2a6b', 34);
      // track sketch
      g.strokeStyle = '#16181c';
      g.lineWidth = 4;
      g.beginPath();
      const cx = 500;
      const cy = 190;
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const rr = 90 + Math.sin(a * 3) * 22 + Math.cos(a * 2) * 12;
        const px = cx + Math.cos(a) * rr * 1.1;
        const py = cy + Math.sin(a) * rr * 0.8;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
      line('T1', 590, 130, '#b3170c', 26, 0);
      line('T3', 430, 280, '#b3170c', 26, 0);
      line('DRS?', 470, 92, '#1b2a6b', 24, 0);
      // magnets
      for (const [mx, my, col] of [
        [600, 26, '#ff5a14'],
        [360, 30, '#2f6fd0'],
        [610, 370, '#ff5a14'],
      ] as [number, number, string][]) {
        g.fillStyle = col;
        g.beginPath();
        g.arc(mx, my, 10, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }
    // ---- fire point sign
    {
      const [x0, y0, x1, y1] = R_FIRE;
      g.fillStyle = '#c8170e';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.fillStyle = '#f4f1ea';
      g.fillRect(x0 + 8, y0 + 8, x1 - x0 - 16, y1 - y0 - 16);
      g.fillStyle = '#c8170e';
      g.fillRect(x0 + 14, y0 + 14, x1 - x0 - 28, y1 - y0 - 70);
      // extinguisher pictogram
      g.fillStyle = '#f4f1ea';
      const cx = (x0 + x1) / 2;
      g.fillRect(cx - 18, y0 + 50, 36, 90);
      g.beginPath();
      g.arc(cx, y0 + 50, 18, Math.PI, 0);
      g.fill();
      g.fillRect(cx - 6, y0 + 24, 12, 14);
      g.fillRect(cx + 4, y0 + 30, 34, 7);
      g.fillStyle = '#c8170e';
      g.font = '800 30px "Barlow Condensed", "Arial Narrow", sans-serif';
      g.textAlign = 'center';
      g.fillText('FIRE POINT', cx, y1 - 22);
      g.textAlign = 'left';
    }
    // ---- clock face (dark racing dial)
    {
      const [x0, y0, x1] = R_CLOCK;
      const s = x1 - x0;
      const cx = x0 + s / 2;
      const cy = y0 + s / 2;
      g.fillStyle = '#e4e0d6';
      g.fillRect(x0, y0, s, s);
      g.fillStyle = '#16181c';
      g.beginPath();
      g.arc(cx, cy, s * 0.49, 0, Math.PI * 2);
      g.fill();
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2;
        const big = i % 5 === 0;
        g.strokeStyle = big ? '#ece8de' : '#8c9097';
        g.lineWidth = big ? 5 : 2;
        g.beginPath();
        g.moveTo(cx + Math.sin(a) * s * 0.44, cy - Math.cos(a) * s * 0.44);
        g.lineTo(cx + Math.sin(a) * s * (big ? 0.36 : 0.41), cy - Math.cos(a) * s * (big ? 0.36 : 0.41));
        g.stroke();
      }
      g.fillStyle = '#ff5a14';
      g.font = 'italic 800 18px "Saira Extra Condensed", "Arial Narrow", sans-serif';
      g.textAlign = 'center';
      g.fillText('EMBERWORKS', cx, cy + s * 0.22);
      g.textAlign = 'left';
    }
    // ---- pit board: white letter tiles on black
    {
      const [x0, y0, x1, y1] = R_PIT;
      g.fillStyle = '#121316';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = '#ff5a14';
      g.lineWidth = 10;
      g.strokeRect(x0 + 5, y0 + 5, x1 - x0 - 10, y1 - y0 - 10);
      const rows: [string, string][] = [
        ['07', '#ff5a14'],
        ['P2', '#f1eee6'],
        ['+0.6', '#f1eee6'],
        ['L14', '#f1eee6'],
      ];
      g.textAlign = 'center';
      rows.forEach(([t, col], i) => {
        const y = y0 + 22 + i * 62;
        g.fillStyle = '#1e2024';
        g.fillRect(x0 + 30, y, x1 - x0 - 60, 54);
        g.fillStyle = col;
        g.font = 'italic 900 56px "Saira Extra Condensed", "Arial Narrow", sans-serif';
        g.fillText(t, (x0 + x1) / 2, y + 49);
      });
      g.textAlign = 'left';
    }
    // ---- laptop keyboard deck
    {
      const [x0, y0, x1, y1] = R_KEYS;
      g.fillStyle = '#1a1c20';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.fillStyle = '#0c0d0f';
      for (let r = 0; r < 5; r++) for (let k = 0; k < 14; k++) g.fillRect(x0 + 14 + k * 21, y0 + 14 + r * 21, 17, 17);
      g.fillRect(x0 + 110, y0 + 130, 100, 55); // track pad
    }
    // ---- team flag
    {
      const [x0, y0, x1, y1] = R_FLAG;
      const w = x1 - x0;
      const h = y1 - y0;
      g.fillStyle = '#15171b';
      g.fillRect(x0, y0, w, h);
      g.fillStyle = '#ff5a14';
      g.beginPath();
      g.moveTo(x0, y0 + h * 0.72);
      g.lineTo(x0 + w, y0 + h * 0.42);
      g.lineTo(x0 + w, y0 + h * 0.58);
      g.lineTo(x0, y0 + h * 0.88);
      g.fill();
      g.fillStyle = '#efebe1';
      g.font = 'italic 900 96px "Saira Extra Condensed", "Arial Narrow", sans-serif';
      g.textAlign = 'center';
      g.fillText('EMBERWORKS', x0 + w / 2, y0 + h * 0.4, w - 40);
      g.font = '700 26px "Barlow Condensed", "Arial Narrow", sans-serif';
      g.fillStyle = '#9a9ea6';
      g.fillText('R A C I N G     T E A M', x0 + w / 2, y0 + h * 0.52);
      g.textAlign = 'left';
    }
    // ---- clipboard setup sheet
    {
      const [x0, y0, x1, y1] = R_SHEET;
      g.fillStyle = '#5a4630';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.fillStyle = '#e6e2d6';
      g.fillRect(x0 + 10, y0 + 24, x1 - x0 - 20, y1 - y0 - 34);
      g.fillStyle = 'rgba(30,30,30,0.65)';
      for (let i = 0; i < 12; i++) g.fillRect(x0 + 20, y0 + 40 + i * 15, 60 + ((i * 37) % 80), 4);
      g.fillStyle = '#9aa2ad';
      g.fillRect(x0 + 60, y0 + 6, x1 - x0 - 120, 26);
    }
    // ---- cabinet brand plate (fictional)
    {
      const [x0, y0, x1, y1] = R_PLATE;
      g.fillStyle = '#121316';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.fillStyle = '#c9ccd2';
      g.font = 'italic 900 70px "Saira Extra Condensed", "Arial Narrow", sans-serif';
      g.textAlign = 'center';
      g.fillText('FORGEBOX  PRO', (x0 + x1) / 2, y1 - 22);
      g.textAlign = 'left';
    }
    // ---- car-cover print: team name across a charcoal fabric
    {
      const [x0, y0, x1, y1] = R_COVER;
      g.fillStyle = '#2b2e34';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.fillStyle = '#ff5a14';
      g.fillRect(x0, y0 + 120, x1 - x0, 12);
      g.fillStyle = 'rgba(225,222,214,0.85)';
      g.font = 'italic 900 64px "Saira Extra Condensed", "Arial Narrow", sans-serif';
      g.textAlign = 'center';
      g.fillText('EMBERWORKS', (x0 + x1) / 2, y0 + 100);
      g.textAlign = 'left';
    }
  };
  paint();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  document.fonts?.ready.then(() => {
    paint();
    t.needsUpdate = true;
  });
  return t;
}

/** Plane w x h mapped to an atlas rectangle, then transformed by m. */
function quad(w: number, h: number, r: Rect, m: THREE.Matrix4, seg = 1): Geo {
  const g = new THREE.PlaneGeometry(w, h, seg, 1);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (r[0] + uv.getX(i) * (r[2] - r[0])) / AW, 1 - (r[3] - uv.getY(i) * (r[3] - r[1])) / AH);
  }
  g.applyMatrix4(m);
  const out = g.toNonIndexed();
  g.dispose();
  return out;
}

// ---------------------------------------------------------------- telemetry screen texture (wraps horizontally, scrolled)
function telemetryTexture() {
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#071017';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(90,140,170,0.18)';
  g.lineWidth = 1;
  for (let x = 0; x < W; x += 32) {
    g.beginPath();
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, H);
    g.stroke();
  }
  for (let y = 0; y < H; y += 32) {
    g.beginPath();
    g.moveTo(0, y + 0.5);
    g.lineTo(W, y + 0.5);
    g.stroke();
  }
  // periodic traces (integer harmonics -> seamless wrap)
  const trace = (f: (u: number) => number, y0: number, amp: number, col: string, lw: number) => {
    g.strokeStyle = col;
    g.lineWidth = lw;
    g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const u = (x / W) * Math.PI * 2;
      const y = y0 - f(u) * amp;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  };
  const speed = (u: number) => 0.55 * Math.sin(u * 3) + 0.25 * Math.sin(u * 7 + 1) + 0.12 * Math.sin(u * 13 + 2);
  trace(speed, 70, 48, '#ff7a2e', 2.5);
  trace((u) => Math.max(-1, Math.min(1, 2.4 * Math.cos(u * 3 + 0.3) + 0.6)), 150, 18, '#3bd27a', 2);
  trace((u) => Math.max(0, -2.2 * Math.cos(u * 3 + 0.3) - 0.9), 205, 30, '#ff3b30', 2);
  trace((u) => 0.4 * Math.sin(u * 6) + 0.3 * Math.sin(u * 11 + 1.2), 236, 12, '#58a6ff', 1.5);
  // channel tags
  g.fillStyle = 'rgba(200,220,235,0.55)';
  g.font = '600 14px "Barlow Condensed", monospace';
  g.fillText('SPD', 6, 16);
  g.fillText('THR', 6, 124);
  g.fillText('BRK', 6, 180);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function radial(size: number, stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- floor decals painted into the floor-marking canvas
/** Soft contact shadows under floor props + oil stains: [x, z, rx, rz, rot, alpha]. Painted by drawFloorDecals. */
const CONTACT: [number, number, number, number, number, number][] = [];
const STAINS: [number, number, number, number][] = [
  [2.0, -2.4, 0.55, 0.5],
  [-2.6, -3.2, 0.4, 0.45],
  [-1.15, 2.2, 0.32, 0.35],
  [1.3, -3.6, 0.5, 0.3],
  [-3.4, -0.6, 0.28, 0.3],
  [3.4, -3.3, 0.45, 0.35],
];
/** Called by garageScene's floor-marking texture (12 x 12 m canvas centred on the turntable). */
export function drawFloorDecals(g: CanvasRenderingContext2D, px: (x: number) => number, pz: (z: number) => number, m: number) {
  const r = rng(303);
  // oil stains: dark core, brownish rim, a few drips
  for (const [x, z, s, a] of STAINS) {
    for (let k = 0; k < 4; k++) {
      const ox = (r() - 0.5) * s * 0.9;
      const oz = (r() - 0.5) * s * 0.7;
      const rad = s * m * (0.35 + r() * 0.45);
      const grd = g.createRadialGradient(px(x + ox), pz(z + oz), 0, px(x + ox), pz(z + oz), rad);
      grd.addColorStop(0, `rgba(8,7,6,${a})`);
      grd.addColorStop(0.55, `rgba(22,16,10,${a * 0.6})`);
      grd.addColorStop(1, 'rgba(30,22,12,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(px(x + ox), pz(z + oz), rad, rad * (0.6 + r() * 0.4), r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  // tyre scuffs from carts rolling into the bay
  g.strokeStyle = 'rgba(10,10,10,0.16)';
  g.lineWidth = 0.12 * m;
  for (const sx of [-0.62, 0.62]) {
    g.beginPath();
    g.moveTo(px(sx), pz(-4.4));
    g.bezierCurveTo(px(sx + 0.1), pz(-3.4), px(sx - 0.15), pz(-2.6), px(sx * 0.9), pz(-1.6));
    g.stroke();
  }
  // walkway: yellow line along the back wall + hatched keep-clear box at the personnel door
  g.strokeStyle = 'rgba(225,170,20,0.62)';
  g.lineWidth = 0.07 * m;
  g.beginPath();
  g.moveTo(px(-6), pz(WALL_Z + 1.15));
  g.lineTo(px(-2.75), pz(WALL_Z + 1.15));
  g.moveTo(px(2.75), pz(WALL_Z + 1.15));
  g.lineTo(px(6), pz(WALL_Z + 1.15));
  g.stroke();
  g.save();
  const dx0 = px(PED_DOOR.x0 - 0.1);
  const dz0 = pz(WALL_Z);
  const dw = (PED_DOOR.x1 - PED_DOOR.x0 + 0.2) * m;
  const dh = 0.9 * m;
  g.beginPath();
  g.rect(dx0, dz0, dw, dh);
  g.clip();
  g.strokeStyle = 'rgba(225,170,20,0.55)';
  g.lineWidth = 0.05 * m;
  for (let k = -dh; k < dw + dh; k += 0.2 * m) {
    g.beginPath();
    g.moveTo(dx0 + k, dz0);
    g.lineTo(dx0 + k - dh, dz0 + dh);
    g.stroke();
  }
  g.restore();
  g.strokeStyle = 'rgba(225,170,20,0.7)';
  g.lineWidth = 0.05 * m;
  g.strokeRect(dx0, dz0, dw, dh);
  // contact shadows (registered by the prop builders below; see dressGarage -> CONTACT)
  for (const [x, z, rx, rz, rot, a] of CONTACT) {
    g.save();
    g.translate(px(x), pz(z));
    g.rotate(-rot);
    g.scale(1, rz / rx);
    const rad = rx * m;
    const grd = g.createRadialGradient(0, 0, 0, 0, 0, rad);
    grd.addColorStop(0, `rgba(0,0,0,${a})`);
    grd.addColorStop(0.6, `rgba(0,0,0,${a * 0.55})`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(0, 0, rad, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
}

// ---------------------------------------------------------------- prop builders (local space, standing on y = 0, front toward +Z)
/** Second roll cab: graphite 6-drawer service cart with the second drawer pulled open (sockets + spanners in foam). */
function serviceCart(k: Kit) {
  const W = 0.92;
  const D = 0.5;
  const y0 = 0.13;
  const H = 0.82;
  k.P.push(box(W, H, D, 0, y0 + H / 2, 0, GRAPHITE));
  k.K.push(box(W + 0.03, 0.025, D + 0.03, 0, y0 + H + 0.012, 0, 0x15161a)); // rubber top mat
  k.P.push(box(W + 0.02, 0.03, D + 0.02, 0, y0 + H + 0.03, -D / 2, GRAPHITE)); // back lip
  const hs = [0.09, 0.09, 0.12, 0.14, 0.15, 0.17];
  let y = y0 + H - 0.02;
  hs.forEach((h, i) => {
    y -= h + 0.012;
    const open = i === 1 ? 0.34 : 0;
    const zf = D / 2 + 0.008 + open;
    k.P.push(box(W - 0.05, h, 0.016, 0, y + h / 2, zf, i % 2 ? 0x2b3038 : 0x272b33));
    k.M.push(box(W - 0.1, 0.02, 0.028, 0, y + h - 0.022, zf + 0.018, ALU)); // full-width pull
    k.P.push(box(0.06, 0.012, 0.004, -W / 2 + 0.08, y + h * 0.4, zf + 0.009, BLAZE)); // drawer label strip
    if (open) {
      // drawer box + slides + foam + tools
      for (const sx of [-1, 1]) {
        k.P.push(box(0.012, h - 0.02, open + 0.02, sx * (W / 2 - 0.04), y + (h - 0.02) / 2, D / 2 - open / 2 + open - 0.01, 0x30353d));
        k.M.push(box(0.008, 0.02, open + 0.2, sx * (W / 2 - 0.03), y + 0.03, D / 2 - (open + 0.2) / 2 + open, STEEL_T));
      }
      k.P.push(box(W - 0.08, 0.012, open + 0.02, 0, y + 0.012, D / 2 - open / 2 + open - 0.01, 0x30353d));
      const fy = y + h - 0.035;
      k.K.push(box(W - 0.1, 0.02, open, 0, fy - 0.012, D / 2 + open / 2 - 0.01, 0x15171a)); // black foam
      k.K.push(box(W - 0.1, 0.004, open, 0, fy - 0.024, D / 2 + open / 2 - 0.01, BLAZE)); // orange under-layer
      // sockets lying in a row at the back of the drawer
      for (let s = 0; s < 9; s++) {
        const r = 0.011 + s * 0.0014;
        k.M.push(cyl(r, r, 0.04 + s * 0.002, -0.02 + s * 0.048, fy + r * 0.6, D / 2 + 0.06, CHROME, 10, Math.PI / 2));
      }
      // three spanners lying front-to-back, face up
      for (let s = 0; s < 3; s++) {
        const t = newKit();
        spanner(t, 0.17 + s * 0.025);
        const mm = mat4(-0.36 + s * 0.08, fy, D / 2 + 0.03, 0, -Math.PI / 2, 0);
        for (const kk of ['P', 'M', 'K'] as const) for (const geo of t[kk]) k[kk].push(geo.applyMatrix4(mm));
      }
      // ratchet across the front of the drawer
      k.K.push(cyl(0.012, 0.012, 0.12, 0.3, fy + 0.012, D / 2 + open * 0.7, BLACK, 10, 0, Math.PI / 2));
      k.M.push(cyl(0.019, 0.019, 0.016, 0.12, fy + 0.008, D / 2 + open * 0.7, CHROME, 14));
      k.M.push(box(0.14, 0.01, 0.02, 0.19, fy + 0.008, D / 2 + open * 0.7, CHROME));
    }
  });
  k.P.push(box(W, 0.04, D, 0, y0 - 0.02, 0, 0x15171a)); // plinth
  for (const sx of [-0.4, 0.4])
    for (const sz of [-0.19, 0.19]) {
      k.K.push(cyl(0.05, 0.05, 0.035, sx, 0.055, sz, BLACK, 14, 0, Math.PI / 2));
      k.M.push(box(0.05, 0.04, 0.06, sx, 0.1, sz, ALU));
    }
  // side handle + a can of brake cleaner on top + an impact socket
  k.M.push(cyl(0.013, 0.013, 0.42, -W / 2 - 0.06, 0.8, 0, CHROME, 8, Math.PI / 2));
  for (const sz of [-0.2, 0.2]) k.M.push(box(0.07, 0.022, 0.022, -W / 2 - 0.03, 0.8, sz, CHROME));
  k.P.push(cyl(0.033, 0.033, 0.25, 0.3, y0 + H + 0.15, -0.08, 0x1f5fb3, 14));
  k.P.push(cyl(0.034, 0.034, 0.06, 0.3, y0 + H + 0.06, -0.08, 0xd9a514, 14));
  k.K.push(cyl(0.012, 0.012, 0.03, 0.3, y0 + H + 0.29, -0.08, BLACK, 8));
}

/** Rolling whiteboard: aluminium frame on a castor A-frame. Face is an atlas quad (returned). */
function whiteboard(k: Kit, A: Geo[], m: THREE.Matrix4) {
  const t = newKit();
  const bw = 1.3;
  const bh = 0.86;
  const cy = 1.36;
  t.P.push(box(bw, bh, 0.025, 0, cy, -0.014, 0xcfd3d7)); // back/board body
  // extruded alu frame
  t.M.push(box(bw + 0.04, 0.03, 0.04, 0, cy + bh / 2 + 0.01, 0, ALU));
  t.M.push(box(bw + 0.04, 0.03, 0.04, 0, cy - bh / 2 - 0.01, 0, ALU));
  for (const sx of [-1, 1]) t.M.push(box(0.03, bh + 0.04, 0.04, sx * (bw / 2 + 0.01), cy, 0, ALU));
  // marker tray + markers + eraser
  t.M.push(box(0.6, 0.012, 0.07, -0.1, cy - bh / 2 - 0.03, 0.04, ALU));
  [BLACK, 0x1b3fa8, RED].forEach((c, i) => t.K.push(cyl(0.008, 0.008, 0.13, -0.3 + i * 0.1, cy - bh / 2 - 0.014, 0.04, c, 8, 0, Math.PI / 2)));
  t.K.push(box(0.11, 0.035, 0.045, 0.08, cy - bh / 2 - 0.006, 0.04, 0x1d1f23));
  // A-frame stand
  for (const sx of [-1, 1]) {
    t.P.push(box(0.035, 1.75, 0.035, sx * (bw / 2 + 0.06), 0.95, 0, 0x8b9096));
    t.P.push(box(0.04, 0.04, 0.62, sx * (bw / 2 + 0.06), 0.08, 0, 0x8b9096));
    for (const sz of [-0.28, 0.28]) {
      t.K.push(cyl(0.035, 0.035, 0.025, sx * (bw / 2 + 0.06), 0.035, sz, BLACK, 12, 0, Math.PI / 2));
      t.M.push(box(0.03, 0.03, 0.04, sx * (bw / 2 + 0.06), 0.065, sz, ALU));
    }
    t.M.push(cyl(0.02, 0.02, 0.03, sx * (bw / 2 + 0.035), cy, 0, CHROME, 10, 0, Math.PI / 2)); // pivot knob
  }
  t.P.push(box(bw + 0.12, 0.03, 0.03, 0, 0.3, 0, 0x8b9096));
  for (const kk of ['P', 'M', 'K'] as const) for (const geo of t[kk]) k[kk].push(geo.applyMatrix4(m));
  A.push(quad(bw - 0.02, bh - 0.02, R_BOARD, new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, cy, 0.0005))));
}

/** Telemetry stand: 5-star castor base, pole, tilted tray with a laptop; data logger with status LED. */
function telemetryStand(k: Kit, A: Geo[], m: THREE.Matrix4, screen: Geo[], led: Geo[]) {
  const t = newKit();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = box(0.04, 0.03, 0.3, 0, 0.07, 0.15, 0x24272c);
    leg.rotateY(a);
    t.P.push(leg);
    t.K.push(cyl(0.03, 0.03, 0.022, Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3, BLACK, 10, 0, Math.PI / 2));
  }
  t.P.push(cyl(0.05, 0.06, 0.06, 0, 0.09, 0, 0x24272c, 14));
  t.M.push(cyl(0.022, 0.022, 0.92, 0, 0.55, 0, CHROME, 10));
  t.P.push(cyl(0.03, 0.03, 0.06, 0, 0.6, 0, 0x24272c, 10)); // height clamp
  t.K.push(box(0.05, 0.03, 0.02, 0.04, 0.6, 0, BLAZE));
  // data logger box clamped on the pole (+ antenna)
  t.P.push(box(0.14, 0.09, 0.05, 0, 0.78, 0.05, 0x2a2d33));
  t.M.push(cyl(0.003, 0.003, 0.18, 0.05, 0.92, 0.05, BLACK, 4));
  led.push(box(0.012, 0.012, 0.006, -0.045, 0.8, 0.077, 0xffffff).applyMatrix4(m));
  // tray, tilted toward the user
  const tray = mat4(0, 1.03, 0, 0, -0.12);
  const tr = newKit();
  tr.P.push(box(0.46, 0.015, 0.34, 0, 0, 0, 0x2a2d33));
  tr.P.push(box(0.46, 0.03, 0.012, 0, 0.012, 0.17, 0x2a2d33)); // front lip
  // laptop
  tr.K.push(box(0.36, 0.016, 0.25, 0, 0.016, 0, 0x2b2e34));
  A.push(quad(0.33, 0.2, R_KEYS, new THREE.Matrix4().makeRotationX(-Math.PI / 2).premultiply(new THREE.Matrix4().makeTranslation(0, 0.0245, 0.01))));
  const lidM = new THREE.Matrix4().makeTranslation(0, 0.024, -0.125).multiply(new THREE.Matrix4().makeRotationX(-0.28));
  const lid = box(0.36, 0.24, 0.008, 0, 0.12, -0.004, 0x2b2e34);
  tr.K.push(lid.applyMatrix4(lidM));
  const scr = new THREE.PlaneGeometry(0.33, 0.2);
  scr.translate(0, 0.124, 0.0005);
  scr.applyMatrix4(lidM);
  // bake: tray -> stand -> world
  const full = new THREE.Matrix4().multiplyMatrices(m, tray);
  for (const kk of ['P', 'M', 'K'] as const) for (const geo of tr[kk]) t[kk].push(geo.applyMatrix4(tray));
  A[A.length - 1].applyMatrix4(full);
  screen.push(scr.applyMatrix4(full));
  // cable: laptop -> down the pole -> across the floor
  t.K.push(tube([new THREE.Vector3(0.17, 1.05, -0.05), new THREE.Vector3(0.05, 0.95, -0.04), new THREE.Vector3(0.03, 0.5, -0.03), new THREE.Vector3(0.06, 0.03, -0.05), new THREE.Vector3(0.4, 0.008, -0.35), new THREE.Vector3(0.7, 0.008, -0.3)], 0.006, BLACK, 40, 5));
  for (const kk of ['P', 'M', 'K'] as const) for (const geo of t[kk]) k[kk].push(geo.applyMatrix4(m));
}

/** Mechanic's creeper: moulded deck, padded headrest, six castors. Lies on the floor. */
function creeper(k: Kit) {
  const deck = extrude(rrect(0.44, 1.0, 0.08), 0.028, 0x17191d, 0.006);
  deck.rotateX(-Math.PI / 2);
  deck.translate(0, 0.085, 0);
  k.K.push(deck);
  k.K.push(box(0.3, 0.04, 0.2, 0, 0.115, -0.36, BLAZE)); // headrest
  for (const sx of [-0.24, 0.24]) k.P.push(box(0.025, 0.025, 0.9, sx, 0.075, 0, 0x2a2d33));
  for (const sx of [-0.2, 0.2]) for (const sz of [-0.4, 0, 0.4]) {
    k.K.push(cyl(0.028, 0.028, 0.02, sx, 0.03, sz, BLACK, 10, 0, Math.PI / 2));
    k.M.push(box(0.02, 0.035, 0.035, sx, 0.055, sz, ALU));
  }
}

/** Pit wheel gun lying on its side (local: barrel along +X). Returns the air-inlet point in local space. */
function wheelGun(k: Kit, body: number) {
  const t = newKit();
  t.M.push(cyl(0.044, 0.044, 0.17, 0, 0, 0, body, 18, 0, Math.PI / 2));
  t.P.push(cyl(0.046, 0.046, 0.03, -0.03, 0, 0, BLAZE, 18, 0, Math.PI / 2));
  t.M.push(cyl(0.032, 0.036, 0.06, 0.115, 0, 0, STEEL_T, 16, 0, Math.PI / 2));
  t.M.push(cyl(0.027, 0.027, 0.075, 0.18, 0, 0, CHROME, 6, 0, Math.PI / 2)); // hex socket
  t.K.push(cyl(0.047, 0.047, 0.022, -0.095, 0, 0, BLACK, 18, 0, Math.PI / 2));
  const grip = box(0.042, 0.14, 0.04, -0.045, -0.095, 0, 0x1d1f23);
  grip.rotateZ(0.22);
  t.K.push(grip);
  t.P.push(box(0.016, 0.035, 0.022, 0.0, -0.065, 0, BLAZE)); // trigger
  t.M.push(cyl(0.012, 0.012, 0.045, -0.075, -0.185, 0, CHROME, 10));
  // lying on its side
  const lay = new THREE.Matrix4().makeTranslation(0, 0.047, 0).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  for (const kk of ['P', 'M', 'K'] as const) for (const geo of t[kk]) k[kk].push(geo.applyMatrix4(lay));
  return new THREE.Vector3(-0.075, -0.21, 0).applyMatrix4(lay);
}

/** 20 L jerry can with X-pressing and three-bar handle. */
function jerryCan(k: Kit, col: number) {
  const s = rrect(0.34, 0.46, 0.035);
  const b = extrude(s, 0.16, col, 0.012);
  b.rotateY(Math.PI / 2);
  b.translate(0, 0.245, 0);
  k.P.push(b);
  for (const sx of [-1, 1]) {
    for (const a of [0.92, -0.92]) {
      const xb = box(0.012, 0.4, 0.03, sx * 0.093, 0.23, 0, col);
      xb.rotateX(a * 0.62);
      xb.translate(0, 0.0, 0);
      k.P.push(xb);
    }
  }
  for (const sz of [-0.11, 0, 0.11]) k.P.push(box(0.03, 0.06, 0.025, 0, 0.5, sz, col));
  k.P.push(box(0.04, 0.025, 0.28, 0, 0.535, 0, col));
  k.K.push(cyl(0.028, 0.03, 0.05, 0, 0.5, 0.17, BLACK, 12, 0.5));
}

/** Traffic cone (lathe) with a reflective collar. */
function cone(k: Kit) {
  k.P.push(lathe([[0.0001, 0.035], [0.17, 0.035], [0.16, 0.06], [0.025, 0.5], [0.0001, 0.5]], 18, BLAZE));
  k.P.push(cyl(0.105, 0.128, 0.09, 0, 0.24, 0, 0xe8e4da, 18, 0, 0, true));
  k.K.push(box(0.38, 0.035, 0.38, 0, 0.0175, 0, 0x1a1a1a));
}

/** Pit board on a weighted stand: tripod + mast, board face is an atlas quad. */
function pitBoardStand(k: Kit, A: Geo[], m: THREE.Matrix4) {
  const t = newKit();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const leg = cyl(0.012, 0.012, 0.5, 0, 0.25, 0, 0x2a2d32, 6);
    leg.rotateZ(0.95);
    leg.rotateY(a);
    leg.translate(0, 0.02, 0);
    t.P.push(leg);
  }
  t.M.push(cyl(0.018, 0.018, 1.55, 0, 0.78 + 0.1, 0, ALU, 8));
  t.P.push(box(0.6, 0.48, 0.025, 0, 1.5, -0.03, 0x121316));
  t.M.push(box(0.64, 0.03, 0.04, 0, 1.75, -0.03, ALU));
  t.M.push(box(0.64, 0.03, 0.04, 0, 1.25, -0.03, ALU));
  for (const kk of ['P', 'M', 'K'] as const) for (const geo of t[kk]) k[kk].push(geo.applyMatrix4(m));
  A.push(quad(0.58, 0.46, R_PIT, new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, 1.5, -0.0165))));
}

/** Ribbed rubber anti-fatigue mat. */
function rubberMat(k: Kit, w: number, d: number) {
  k.K.push(box(w, 0.012, d, 0, 0.006, 0, 0x141518));
  const n = Math.floor(d / 0.07);
  for (let i = 0; i < n; i++) k.K.push(box(w - 0.06, 0.006, 0.025, 0, 0.014, -d / 2 + 0.05 + i * ((d - 0.1) / (n - 1)), 0x1b1c20));
}

/** Square floor drain: steel frame, slotted grate, dark sump. */
function drain(k: Kit) {
  k.P.push(box(0.46, 0.006, 0.46, 0, 0.003, 0, 0x0a0a0b));
  for (const [w, d, x, z] of [
    [0.48, 0.03, 0, -0.23],
    [0.48, 0.03, 0, 0.23],
    [0.03, 0.48, -0.23, 0],
    [0.03, 0.48, 0.23, 0],
  ])
    k.M.push(box(w, 0.012, d, x, 0.006, z, 0x4a5058));
  for (let i = 0; i < 9; i++) k.M.push(box(0.016, 0.01, 0.44, -0.18 + i * 0.045, 0.007, 0, 0x3d434a));
}

/** Electric drum fan on a tilting frame (static parts); rotor built separately. */
function drumFanBody(k: Kit) {
  const R = 0.34;
  const cy = 0.48;
  k.P.push(cyl(R + 0.02, R + 0.02, 0.2, 0, cy, 0, 0x2a2d33, 28, Math.PI / 2, 0, true)); // drum shell
  k.P.push(cyl(R + 0.03, R + 0.03, 0.03, 0, cy, 0.1, 0x22252a, 28, Math.PI / 2, 0, true)); // lip
  // front + back grille: rings and spokes
  for (const z of [0.11, -0.11]) {
    for (const rr of [0.08, 0.16, 0.24, 0.32]) {
      const ring = new THREE.TorusGeometry(rr, 0.004, 4, 32);
      ring.translate(0, cy, z);
      k.M.push(painted(ring, 0x4a4f57));
    }
    for (let i = 0; i < 8; i++) {
      const sp = box(0.006, R * 2, 0.006, 0, 0, 0, 0x4a4f57);
      sp.rotateZ((i / 8) * Math.PI);
      sp.translate(0, cy, z);
      k.M.push(sp);
    }
  }
  k.P.push(cyl(0.07, 0.07, 0.12, 0, cy, -0.12, 0x1d2025, 16, Math.PI / 2)); // motor
  // yoke + feet
  for (const sx of [-1, 1]) {
    k.P.push(box(0.03, 0.5, 0.04, sx * (R + 0.05), 0.26, 0, 0x2a2d33));
    k.M.push(cyl(0.022, 0.022, 0.03, sx * (R + 0.07), cy, 0, CHROME, 12, 0, Math.PI / 2));
  }
  k.P.push(box(R * 2 + 0.14, 0.03, 0.06, 0, 0.03, 0.12, 0x2a2d33));
  k.P.push(box(R * 2 + 0.14, 0.03, 0.06, 0, 0.03, -0.12, 0x2a2d33));
  k.K.push(box(0.08, 0.04, 0.05, R - 0.05, cy + R + 0.02, 0.02, BLACK)); // speed switch
}
function fanRotor(): Geo {
  const parts: Geo[] = [];
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Shape();
    s.moveTo(0.04, -0.02);
    s.quadraticCurveTo(0.2, -0.09, 0.3, -0.05);
    s.quadraticCurveTo(0.31, 0.04, 0.25, 0.07);
    s.quadraticCurveTo(0.14, 0.06, 0.04, 0.025);
    s.closePath();
    const b = extrude(s, 0.006, 0x8a9099, 0.002);
    b.rotateX(0.35);
    b.rotateZ((i / 5) * Math.PI * 2);
    parts.push(b);
  }
  parts.push(cyl(0.05, 0.05, 0.05, 0, 0, 0, 0x2a2d33, 14, Math.PI / 2));
  return merge(parts);
}

/** Extension cord reel on the floor. */
function cordReel(k: Kit) {
  const r = 0.17;
  for (const sz of [-0.09, 0.09]) k.P.push(cyl(r, r, 0.015, 0, r + 0.04, sz, 0xe0570f, 24, Math.PI / 2));
  k.K.push(cyl(r * 0.78, r * 0.78, 0.165, 0, r + 0.04, 0, 0x1a1b1e, 24, Math.PI / 2)); // wound cord
  k.P.push(cyl(0.035, 0.035, 0.22, 0, r + 0.04, 0, 0x2a2d33, 12, Math.PI / 2));
  for (const sz of [-0.11, 0.11]) {
    k.M.push(box(0.03, 0.42, 0.02, 0, 0.21, sz, 0x50565e));
    k.M.push(box(0.3, 0.02, 0.02, 0, 0.01, sz, 0x50565e));
  }
  k.M.push(cyl(0.015, 0.015, 0.24, 0, 0.43, 0, 0x50565e, 8, Math.PI / 2));
  k.K.push(box(0.08, 0.06, 0.05, 0.12, 0.38, 0.13, BLACK)); // socket outlet
}

/** Wall air-hose reel with the hose looping down to a coupler. Built against the wall plane (front = +Z). */
function hoseReel(k: Kit) {
  k.P.push(box(0.12, 0.22, 0.02, 0, 0, 0.01, 0x22252a)); // wall plate
  k.P.push(box(0.04, 0.04, 0.14, 0, 0, 0.08, 0x22252a));
  for (const z of [0.12, 0.26]) k.P.push(cyl(0.2, 0.2, 0.012, 0, 0, z, BLAZE, 28, Math.PI / 2));
  k.K.push(cyl(0.155, 0.155, 0.13, 0, 0, 0.19, 0xc9a01c, 28, Math.PI / 2)); // wound hose
  k.M.push(cyl(0.03, 0.03, 0.17, 0, 0, 0.19, STEEL_T, 12, Math.PI / 2));
  k.K.push(tube([new THREE.Vector3(0.0, -0.15, 0.2), new THREE.Vector3(0.04, -0.45, 0.26), new THREE.Vector3(0.12, -0.9, 0.3), new THREE.Vector3(0.05, -1.25, 0.28), new THREE.Vector3(-0.08, -1.0, 0.24), new THREE.Vector3(-0.06, -0.62, 0.2)], 0.009, 0xc9a01c, 40, 6));
  k.M.push(cyl(0.013, 0.013, 0.07, -0.06, -0.58, 0.2, CHROME, 10));
}

/** Fire extinguisher (6 kg powder) on its wall hook. Built standing, front = +Z, base at y = 0. */
function extinguisher(k: Kit) {
  k.P.push(lathe([[0.0001, 0], [0.07, 0], [0.078, 0.02], [0.078, 0.43], [0.06, 0.49], [0.025, 0.51], [0.0001, 0.51]], 20, 0xc4150c));
  k.P.push(cyl(0.079, 0.079, 0.1, 0, 0.26, 0, 0xe8e4da, 20, 0, 0, true)); // label band
  k.M.push(cyl(0.018, 0.022, 0.05, 0, 0.535, 0, STEEL_T, 10));
  k.K.push(box(0.1, 0.012, 0.03, 0.03, 0.575, 0, BLACK)); // lever
  k.K.push(box(0.09, 0.012, 0.03, 0.035, 0.552, 0, BLACK)); // handle
  k.M.push(cyl(0.016, 0.016, 0.012, -0.03, 0.55, 0.0, CHROME, 12, Math.PI / 2)); // gauge
  k.K.push(tube([new THREE.Vector3(0.03, 0.52, 0.02), new THREE.Vector3(0.09, 0.45, 0.04), new THREE.Vector3(0.095, 0.25, 0.05), new THREE.Vector3(0.08, 0.14, 0.05)], 0.009, BLACK, 16, 6));
  k.M.push(box(0.05, 0.12, 0.03, 0, 0.42, -0.08, 0x2a2d32)); // wall bracket
}

/** Spare front wing on two wall brackets (front = +Z). */
function spareWing(k: Kit) {
  const s = new THREE.Shape();
  s.moveTo(-0.11, 0);
  s.quadraticCurveTo(-0.05, 0.035, 0.1, 0.012);
  s.quadraticCurveTo(0.12, 0.004, 0.1, -0.004);
  s.quadraticCurveTo(-0.02, 0.0, -0.11, -0.008);
  s.closePath();
  const plane = extrude(s, 1.0, 0x1b1c20, 0.003);
  plane.rotateY(Math.PI / 2);
  plane.rotateX(1.25); // stored nose-up so the airfoil reads
  k.P.push(plane);
  const flap = extrude(s, 0.94, 0xd8d4ca, 0.002);
  flap.scale(0.55, 0.55, 1);
  flap.rotateY(Math.PI / 2);
  flap.rotateX(1.05);
  flap.translate(0, 0.11, 0.03);
  k.P.push(flap);
  for (const sx of [-1, 1]) {
    k.P.push(box(0.01, 0.26, 0.2, sx * 0.505, 0.05, 0.02, 0x1b1c20)); // endplates
    k.P.push(box(0.012, 0.04, 0.2, sx * 0.505, -0.06, 0.02, BLAZE));
    k.M.push(box(0.03, 0.03, 0.16, sx * 0.3, -0.07, -0.05, 0x50565e)); // bracket arms
  }
}

/** Curved body panel (sidepod) — shell segment. */
function bodyPanel(k: Kit, col: number, stripe: number) {
  const g = new THREE.CylinderGeometry(0.42, 0.42, 0.62, 18, 1, true, -0.75, 1.5);
  g.scale(1, 1, 0.45);
  const p = painted(g, col);
  k.P.push(p);
  const st = painted(new THREE.CylinderGeometry(0.423, 0.423, 0.07, 18, 1, true, -0.75, 1.5).scale(1, 1, 0.45).translate(0, 0.12, 0), stripe);
  k.P.push(st);
}

/** Car cover over a kart: lumpy shell (body, wheels, roll hoop, wing) + flared skirt; noise for fabric folds. */
function coveredKart(k: Kit, A: Geo[], m: THREE.Matrix4) {
  const parts: Geo[] = [];
  const blob = (rx: number, ry: number, rz: number, x: number, y: number, z: number, ws = 18, hs = 10) => {
    const g = new THREE.SphereGeometry(1, ws, hs);
    g.scale(rx, ry, rz);
    g.translate(x, y, z);
    parts.push(painted(g, 0x454a52));
  };
  blob(0.95, 0.3, 0.5, 0, 0.34, 0, 28, 14);
  for (const sx of [-0.62, 0.62]) for (const sz of [-0.5, 0.5]) blob(0.2, 0.22, 0.2, sx, 0.22, sz, 12, 8);
  blob(0.24, 0.3, 0.24, -0.1, 0.62, 0, 12, 8); // seat / hoop
  blob(0.22, 0.16, 0.55, -0.82, 0.66, 0, 12, 8); // rear wing
  const g = merge(parts);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const r = rng(808);
  const ph = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = Math.sin(x * 9 + ph[0]) * Math.sin(z * 7 + ph[1]) * 0.012 + Math.sin(y * 13 + x * 4 + ph[2]) * 0.008;
    pos.setXYZ(i, x + n, Math.max(0.0, y + n), z + n);
  }
  g.computeVertexNormals();
  k.K.push(g.applyMatrix4(m));
  const skirt = new THREE.CylinderGeometry(0.98, 1.06, 0.2, 28, 1, true);
  skirt.scale(1, 1, 0.62);
  skirt.translate(0, 0.1, 0);
  const sp = skirt.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sp.count; i++) if (sp.getY(i) < 0.05) sp.setX(i, sp.getX(i) * (1 + Math.sin(i * 1.7) * 0.03));
  k.K.push(painted(skirt, 0x3c4048).applyMatrix4(m));
  // printed team name on the flank
  A.push(quad(0.7, 0.14, R_COVER, new THREE.Matrix4().multiplyMatrices(m, mat4(0, 0.36, 0.488))));
}

// ---------------------------------------------------------------- the dressing
export interface DressingCtx {
  root: THREE.Object3D;
  kit: Kit;
  tyres: THREE.Matrix4[];
  own: <T extends { dispose(): void }>(x: T) => T;
  propsMat: THREE.Material;
  emiMat: THREE.Material;
}

export class GarageDressing {
  private screenTex: THREE.Texture;
  private ledMat: THREE.MeshBasicMaterial;
  private rotor: THREE.Mesh;
  private sway: THREE.Group[] = [];
  private hands: THREE.Mesh[] = [];
  private mq: MediaQueryList | null = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  constructor(c: DressingCtx) {
    const { root, kit, own } = c;
    CONTACT.length = 0;
    const A: Geo[] = []; // printed atlas surfaces
    const G: Geo[] = []; // additive glows
    const screen: Geo[] = [];
    const led: Geo[] = [];
    const addK = (fn: (k: Kit) => void, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, s = 1) => place(kit, fn, x, y, z, ry, rx, rz, s);
    const shadow = (x: number, z: number, rx: number, rz: number, rot = 0, a = 0.55) => CONTACT.push([x, z, rx, rz, rot, a]);
    const glow = (w: number, h: number, m: THREE.Matrix4, col: number) => {
      const g = new THREE.PlaneGeometry(w, h);
      g.applyMatrix4(m);
      G.push(painted(g, col));
    };

    // ---------------- personnel door + dim second bay behind it
    {
      const { x0, x1, h } = PED_DOOR;
      const P = kit.P;
      const FR = 0x3a3f46;
      P.push(box(0.06, h + 0.06, 0.18, x0 - 0.03, (h + 0.06) / 2, WALL_Z, FR));
      P.push(box(0.06, h + 0.06, 0.18, x1 + 0.03, (h + 0.06) / 2, WALL_Z, FR));
      P.push(box(x1 - x0 + 0.12, 0.06, 0.18, (x0 + x1) / 2, h + 0.03, WALL_Z, FR));
      // reveal (wall thickness) so the opening doesn't read as paper
      P.push(box(x1 - x0, 0.02, 0.2, (x0 + x1) / 2, h - 0.01, WALL_Z - 0.1, 0x202328));
      // door leaf swung ~100 degrees into the bay, hinged on the right jamb
      const leaf = mat4(x1 - 0.02, 0, WALL_Z - 0.06, -Math.PI / 2 - 0.18);
      const L = newKit();
      L.P.push(box(0.8, h - 0.03, 0.045, -0.4, (h - 0.03) / 2, 0, 0x46505c));
      L.M.push(box(0.76, 0.22, 0.05, -0.4, 0.13, 0, 0x7d858f)); // kick plate
      L.M.push(cyl(0.014, 0.014, 0.6, -0.4, 1.0, 0.05, CHROME, 8, 0, Math.PI / 2)); // push bar
      L.K.push(box(0.22, 0.5, 0.05, -0.5, 1.5, 0, 0x0c1218)); // vision panel
      for (const kk of ['P', 'M', 'K'] as const) for (const geo of L[kk]) kit[kk].push(geo.applyMatrix4(leaf));
      // bay shell: inward-facing planes (only seen through the door)
      const BZ = -9.2;
      const wallIn = (w: number, hh: number, m: THREE.Matrix4, col: number) => {
        const g = new THREE.PlaneGeometry(w, hh);
        g.applyMatrix4(m);
        P.push(painted(g, col));
      };
      wallIn(5, 3, mat4(4.2, 1.5, BZ), 0x2e333a); // back
      wallIn(4.2, 3, mat4(1.9, 1.5, (WALL_Z + BZ) / 2, Math.PI / 2), 0x2a2e34); // left
      wallIn(5, 4.2, mat4(4.2, 2.9, (WALL_Z + BZ) / 2, 0, Math.PI / 2), 0x1a1c20); // ceiling
      wallIn(4.2, 3, mat4(6.6, 1.5, (WALL_Z + BZ) / 2, -Math.PI / 2), 0x2a2e34); // right
      // shelving with boxes on the back wall of the bay
      for (const sy of [0.5, 1.1, 1.7]) P.push(box(1.8, 0.03, 0.45, 2.9, sy, BZ + 0.25, 0x3b4048));
      for (const sx of [2.02, 3.78]) P.push(box(0.04, 2.0, 0.45, sx, 1.0, BZ + 0.25, 0x3b4048));
      const r = rng(61);
      for (const sy of [0.5, 1.1, 1.7])
        for (let i = 0; i < 4; i++) {
          const bw = 0.25 + r() * 0.15;
          const bh = 0.2 + r() * 0.25;
          P.push(box(bw, bh, 0.35, 2.2 + i * 0.42, sy + 0.015 + bh / 2, BZ + 0.25, r() < 0.5 ? 0x6a5236 : 0x3a3f47));
        }
      // the covered spare kart
      coveredKart(kit, A, mat4(3.45, 0, -7.0, 0.55));
      // a stack of tyres in the corner
      for (let i = 0; i < 3; i++) c.tyres.push(mat4(2.45, 0.12 + i * 0.24, -8.5, i * 0.7));
      // cool ceiling batten + its pool of light
      kit.E.push(box(1.4, 0.04, 0.1, 3.6, 2.86, -6.9, 0xbcd4f2));
      kit.P.push(box(1.5, 0.06, 0.16, 3.6, 2.89, -6.9, 0x2a2d32));
      glow(3.6, 3.0, mat4(3.6, 0.01, -7.0, 0, -Math.PI / 2), 0x5a86b8);
      glow(3.0, 2.0, mat4(3.6, 1.6, BZ + 0.02), 0x3a5a80);
      glow(1.2, 0.6, mat4(3.6, 2.6, -6.9, 0, Math.PI / 2), 0x6f8fb8); // halo under the batten
      // exit sign over the door
      kit.E.push(box(0.36, 0.13, 0.04, (x0 + x1) / 2, h + 0.25, WALL_Z + 0.09, 0x1fae5a));
      kit.P.push(box(0.4, 0.17, 0.04, (x0 + x1) / 2, h + 0.25, WALL_Z + 0.06, 0x1e2126));
    }

    // ---------------- extinguisher + fire point sign on the left shutter jamb; clock on the right jamb
    const JX = 2.25;
    const JZ = WALL_Z + 0.21;
    addK(extinguisher, -JX, 0.52, JZ + 0.1);
    A.push(quad(0.2, 0.275, R_FIRE, mat4(-JX, 1.82, JZ + 0.004)));
    {
      const cz = JZ + 0.02;
      kit.P.push(cyl(0.17, 0.17, 0.04, JX, 2.32, cz, 0x15171a, 28, Math.PI / 2));
      A.push(quad(0.3, 0.3, R_CLOCK, mat4(JX, 2.32, cz + 0.021)));
      const now = new Date();
      const hand = (len: number, w: number, col: number, z: number) => {
        const g = new THREE.BoxGeometry(w, len, 0.004);
        g.translate(0, len / 2 - 0.02, 0);
        const mesh = new THREE.Mesh(own(g), own(new THREE.MeshBasicMaterial({ color: col })));
        mesh.position.set(JX, 2.32, cz + 0.024 + z);
        root.add(mesh);
        this.hands.push(mesh);
        return mesh;
      };
      hand(0.08, 0.014, 0xd9d6cf, 0);
      hand(0.12, 0.009, 0xd9d6cf, 0.002);
      hand(0.125, 0.004, 0xff5a14, 0.004);
      this.setClock(now);
    }
    // door control box moved onto the jamb (garageScene keeps the old position empty)
    kit.P.push(box(0.16, 0.3, 0.1, JX, 1.86, JZ + 0.05, 0xc9a01a));
    kit.P.push(box(0.06, 0.06, 0.04, JX, 1.92, JZ + 0.11, 0x2fbf4f));
    kit.P.push(box(0.06, 0.06, 0.04, JX, 1.8, JZ + 0.11, 0xd8261a));

    // ---------------- spare front wing above the roll cab, hose reel, leaning body panels
    addK(spareWing, -3.1, 1.86, WALL_Z + 0.16);
    addK(hoseReel, -3.9, 1.88, WALL_Z + 0.02);
    addK((k) => bodyPanel(k, 0x1f9d6a, 0xe8e4da), -3.9, 0.36, WALL_Z + 0.32, -0.1, -0.18);
    addK((k) => bodyPanel(k, 0xd9480f, 0x15171a), -8.05, 1.55, WALL_Z + 0.26, 0, 0);

    // ---------------- team bunting along the top of the pegboard
    {
      const n = 22;
      const xa = -7.25;
      const xb = -2.55;
      const cols = [BLAZE, 0x1a1c20, 0xe8e4da];
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        pts.push(new THREE.Vector3(xa + (xb - xa) * u, 2.98 - Math.sin(u * Math.PI) * 0.12, WALL_Z + 0.2));
      }
      kit.K.push(tube(pts, 0.004, 0x111214, 40, 4));
      for (let i = 0; i < n; i++) {
        const p = pts[i].clone().lerp(pts[i + 1], 0.5);
        const s = new THREE.Shape();
        s.moveTo(-0.075, 0);
        s.lineTo(0.075, 0);
        s.lineTo(0, -0.17);
        s.closePath();
        const tri = painted(new THREE.ShapeGeometry(s), cols[i % 3]);
        tri.rotateX(-0.08);
        tri.translate(p.x, p.y, p.z);
        kit.K.push(tri);
        const back = painted(new THREE.ShapeGeometry(s), cols[i % 3]);
        back.rotateY(Math.PI);
        back.translate(p.x, p.y, p.z - 0.002);
        kit.K.push(back);
      }
    }
    // team flag on the wall above the tyre rack
    A.push(quad(1.6, 1.0, R_FLAG, mat4(5.1, 3.25, WALL_Z + 0.03), 1));

    // ---------------- ceiling: trusses, cable tray, spiral duct, LED battens (two hang on chains and sway)
    {
      const P = kit.P;
      const M = kit.M;
      for (const tz of [-3.4, -0.6]) {
        P.push(box(19, 0.08, 0.08, 0, 4.15, tz, 0x1c1f23));
        P.push(box(19, 0.08, 0.08, 0, 4.65, tz, 0x1c1f23));
        for (let i = 0; i < 32; i++) {
          const x = -9.3 + i * 0.6;
          const d = box(0.04, 0.7, 0.04, x + 0.3, 4.4, tz, 0x1c1f23, 0, i % 2 ? 0.7 : -0.7);
          P.push(d);
        }
        // fixed LED battens on the bottom chord
        for (const x of [-6, -2, 2, 6]) {
          P.push(box(1.5, 0.06, 0.12, x, 4.07, tz, 0x2a2d32));
          kit.E.push(box(1.42, 0.02, 0.08, x, 4.03, tz, 0xeef3ff));
        }
      }
      // cable tray along the back wall (either side of the shutter) + cables
      const ty = 3.12;
      for (const [xa, xb] of [
        [-9.5, -2.55],
        [2.55, 9.5],
      ]) {
        const L = xb - xa;
        const cx = (xa + xb) / 2;
        for (const tz of [WALL_Z + 0.25, WALL_Z + 0.55]) M.push(box(L, 0.05, 0.012, cx, ty, tz, 0x7d848d));
        for (let i = 0; i <= Math.floor(L / 0.46); i++) M.push(box(0.012, 0.012, 0.3, xa + i * 0.46, ty - 0.024, WALL_Z + 0.4, 0x7d848d));
        kit.K.push(cyl(0.022, 0.022, L, cx, ty - 0.005, WALL_Z + 0.33, 0x16171a, 8, 0, Math.PI / 2));
        kit.K.push(cyl(0.016, 0.016, L, cx, ty - 0.007, WALL_Z + 0.4, BLAZE, 8, 0, Math.PI / 2));
        kit.K.push(cyl(0.018, 0.018, L, cx, ty - 0.006, WALL_Z + 0.47, 0x2a3f5c, 8, 0, Math.PI / 2));
      }
      // spiral duct along the wall head (above the roller housing) + a drop with a diffuser
      const dY = 4.3;
      const dZ = WALL_Z + 0.4;
      M.push(cyl(0.24, 0.24, 18, 0, dY, dZ, 0x8e959e, 24, 0, Math.PI / 2, true));
      for (let i = 0; i < 13; i++) M.push(cyl(0.25, 0.25, 0.04, -9 + i * 1.5, dY, dZ, 0x6d747d, 24, 0, Math.PI / 2, true));
      M.push(cyl(0.18, 0.18, dY - 3.0, -8.2, (dY + 3.0) / 2, dZ, 0x8e959e, 20, 0, 0, true));
      P.push(cyl(0.3, 0.22, 0.08, -8.2, 2.96, dZ, 0x3a3f46, 20));
      for (const rr of [0.08, 0.15, 0.22]) {
        const ring = new THREE.TorusGeometry(rr, 0.006, 4, 24);
        ring.rotateX(Math.PI / 2);
        ring.translate(-8.2, 2.915, dZ);
        kit.K.push(painted(ring, 0x111214));
      }
      // swaying battens: housing + tube in their own pivoted group
      const fixture = (x: number, y: number, z: number, top: number, phase: number) => {
        const grp = new THREE.Group();
        grp.position.set(x, top, z);
        const hp: Geo[] = [];
        hp.push(box(1.3, 0.07, 0.14, 0, y - top, 0, 0x22252a));
        hp.push(box(1.32, 0.012, 0.15, 0, y - top + 0.04, 0, 0x3a3f46));
        for (const sx of [-0.55, 0.55]) hp.push(cyl(0.004, 0.004, top - y, sx, (y - top) / 2, 0, 0x111214, 4));
        const housing = new THREE.Mesh(own(merge(hp)), c.propsMat);
        const tubeG = own(merge([box(1.24, 0.022, 0.09, 0, y - top - 0.04, 0, 0xfff3e2)]));
        const tc = tubeG.attributes.color as THREE.BufferAttribute;
        for (let i = 0; i < tc.count * 3; i++) (tc.array as Float32Array)[i] *= 2.2;
        const tubeM = new THREE.Mesh(tubeG, c.emiMat);
        grp.add(housing, tubeM);
        grp.userData.phase = phase;
        root.add(grp);
        this.sway.push(grp);
        // light pool it throws on the wall / bench
        glow(2.2, 1.4, mat4(x, y - 0.75, WALL_Z + 0.08), 0x8a7a62);
      };
      fixture(-5.75, 2.92, -4.35, 4.15, 0);
      fixture(4.7, 2.95, -4.3, 4.15, 1.9);
    }

    // ---------------- floor, left third: service cart, drum fan, cord reel, mats, telemetry, creeper, wheel gun
    {
      const cartM = mat4(-3.45, 0, -2.3, 0.42);
      place(kit, serviceCart, -3.45, 0, -2.3, 0.42);
      A.push(quad(0.5, 0.06, R_PLATE, new THREE.Matrix4().multiplyMatrices(cartM, mat4(0.05, 0.94, 0.259))));
      A.push(quad(0.19, 0.25, R_SHEET, new THREE.Matrix4().multiplyMatrices(cartM, mat4(-0.15, 0.985, 0.03, 0.2, -Math.PI / 2))));
      shadow(-3.45, -2.3, 0.62, 0.42, 0.42, 0.7);
      // magnetic LED inspection lamp clipped to the cart lip, lighting the open drawer
      const lampW = new THREE.Matrix4().multiplyMatrices(cartM, mat4(0.3, 0.99, 0.2, 0, -0.6));
      kit.P.push(box(0.22, 0.03, 0.04, 0, 0, 0, 0x1d1f23).applyMatrix4(lampW));
      kit.E.push(box(0.19, 0.006, 0.026, 0, -0.016, 0, 0xfff2e0).applyMatrix4(lampW));
      glow(0.9, 0.6, new THREE.Matrix4().multiplyMatrices(cartM, mat4(0, 0.86, 0.42, 0, -Math.PI / 2)), 0x8a6a40);
      // drum fan aimed at the bay
      const fanX = -4.35;
      const fanZ = -0.95;
      const fanRy = 0.95;
      place(kit, drumFanBody, fanX, 0, fanZ, fanRy);
      shadow(fanX, fanZ, 0.45, 0.25, fanRy, 0.6);
      const rotorG = own(fanRotor());
      this.rotor = new THREE.Mesh(rotorG, own(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.7, roughness: 0.4, envMapIntensity: 0.9 })));
      const fanGrp = new THREE.Group();
      fanGrp.position.set(fanX, 0.48, fanZ);
      fanGrp.rotation.y = fanRy;
      this.rotor.position.z = 0.02;
      fanGrp.add(this.rotor);
      root.add(fanGrp);
      // cord reel by the bench, cord running to the bench leg
      place(kit, cordReel, -4.75, 0, -3.55, 0.3);
      shadow(-4.75, -3.55, 0.3, 0.2, 0.3, 0.55);
      kit.K.push(tube([new THREE.Vector3(-4.62, 0.36, -3.42), new THREE.Vector3(-4.5, 0.05, -3.25), new THREE.Vector3(-4.2, 0.008, -3.35), new THREE.Vector3(-4.3, 0.008, -3.9), new THREE.Vector3(-4.3, 0.1, -4.2), new THREE.Vector3(-4.35, 0.8, -4.45)], 0.007, 0xe0570f, 48, 5));
      // mats
      place(kit, (k) => rubberMat(k, 2.6, 0.8), -5.7, 0, -3.72, 0);
      place(kit, (k) => rubberMat(k, 0.9, 0.8), -1.9, 0, -0.45, 0.5);
      // telemetry stand + laptop, screen toward the camera/kart side
      const telM = mat4(-1.95, 0.012, -0.55, 0.62);
      telemetryStand(kit, A, telM, screen, led);
      shadow(-1.95, -0.55, 0.38, 0.38, 0, 0.6);
      // glow pools: screen spill on the tray + floor
      glow(1.6, 1.6, mat4(-1.9, 0.02, -0.4, 0, -Math.PI / 2), 0x16324a);
      // creeper, wheel gun + air line snaking off to the left
      place(kit, creeper, -2.5, 0, -1.15, 0.25);
      shadow(-2.5, -1.15, 0.3, 0.6, 0.25, 0.5);
      const gunM = mat4(-1.55, 0, 1.45, 2.0);
      const gk = newKit();
      const inlet = wheelGun(gk, 0x9aa3ad).applyMatrix4(gunM);
      for (const kk of ['P', 'M', 'K'] as const) for (const geo of gk[kk]) kit[kk].push(geo.applyMatrix4(gunM));
      shadow(-1.55, 1.45, 0.22, 0.1, 2.0, 0.6);
      kit.K.push(
        tube(
          [inlet, new THREE.Vector3(inlet.x - 0.1, 0.012, inlet.z + 0.15), new THREE.Vector3(-1.75, 0.012, 2.05), new THREE.Vector3(-2.3, 0.012, 1.95), new THREE.Vector3(-2.75, 0.012, 1.35), new THREE.Vector3(-3.3, 0.012, 0.95), new THREE.Vector3(-4.6, 0.012, 1.15)],
          0.012,
          0xd8a412,
          120,
          6,
        ),
      );
      // drain + cones (pulled into frame)
      place(kit, drain, -1.05, 0, 1.75, 0.1, 0, 0, 0.8);
      place(kit, cone, -3.75, 0, -0.5, 0.3);
      place(kit, cone, -3.3, 0, -0.15, 1.1);
      shadow(-3.75, -0.5, 0.2, 0.2, 0, 0.5);
      shadow(-3.3, -0.15, 0.2, 0.2, 0, 0.5);
      // jerry can by the compressor
      place(kit, (k) => jerryCan(k, FUEL_RED), -4.05, 0, -4.0, 0.4);
      shadow(-4.05, -4.0, 0.24, 0.14, 0.4, 0.6);
    }

    // ---------------- floor, right side (kept dark / low next to the stats panel): whiteboard, pit board, fuel, gun
    {
      const wbM = mat4(4.05, 0, -3.2, -0.45);
      whiteboard(kit, A, wbM);
      shadow(4.05, -3.2, 0.75, 0.3, -0.45, 0.55);
      const pbM = mat4(3.75, 0, -1.45, -0.4);
      pitBoardStand(kit, A, pbM);
      shadow(3.75, -1.45, 0.35, 0.35, 0, 0.5);
      place(kit, (k) => jerryCan(k, FUEL_RED), 2.75, 0, -0.95, -0.3);
      place(kit, (k) => jerryCan(k, 0xc98a12), 3.0, 0, -0.5, -0.9);
      shadow(2.75, -0.95, 0.24, 0.14, -0.3, 0.6);
      shadow(3.0, -0.5, 0.24, 0.14, -0.9, 0.6);
      const gun2 = mat4(1.85, 0, -2.05, 2.2);
      const gk = newKit();
      const inlet = wheelGun(gk, 0x9aa3ad).applyMatrix4(gun2);
      for (const kk of ['P', 'M', 'K'] as const) for (const geo of gk[kk]) kit[kk].push(geo.applyMatrix4(gun2));
      shadow(1.85, -2.05, 0.22, 0.1, 2.2, 0.6);
      kit.K.push(tube([inlet, new THREE.Vector3(2.2, 0.012, -1.75), new THREE.Vector3(2.6, 0.012, -1.45), new THREE.Vector3(3.1, 0.012, -1.5), new THREE.Vector3(3.7, 0.012, -1.05), new THREE.Vector3(4.6, 0.012, -0.6)], 0.012, 0x2a62b8, 80, 6));
      // tyres: a stack on rims-less floor near the whiteboard + one leaning on it
      for (let i = 0; i < 4; i++) c.tyres.push(mat4(4.45, 0.12 + i * 0.24, -2.1, i * 1.3));
    }
    // extra stack in the left back corner by the bench
    for (let i = 0; i < 4; i++) c.tyres.push(mat4(-6.95, 0.12 + i * 0.24, -3.65, i * 0.9));

    // bench lamp: bulb + warm pool on the bench and pegboard
    kit.E.push(cyl(0.035, 0.035, 0.01, -4.67, 1.555, -4.62, 0xffe2b8, 12));
    glow(1.4, 1.0, mat4(-4.67, 0.985, -4.5, 0, -Math.PI / 2), 0x6a4a26);
    glow(1.6, 1.2, mat4(-4.7, 1.45, WALL_Z + 0.09), 0x4a3418);

    // ---------------- build the few dedicated meshes
    const atlas = own(atlasTexture());
    const aMesh = new THREE.Mesh(own(merge(A)), own(new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.42, metalness: 0.0, envMapIntensity: 0.5, side: THREE.DoubleSide })));
    root.add(aMesh);

    this.screenTex = own(telemetryTexture());
    const sMesh = new THREE.Mesh(own(merge(screen.map((g) => g.toNonIndexed()))), own(new THREE.MeshBasicMaterial({ map: this.screenTex, color: new THREE.Color(1.35, 1.35, 1.35), toneMapped: false, fog: false })));
    root.add(sMesh);

    this.ledMat = own(new THREE.MeshBasicMaterial({ color: 0x35ff7a, toneMapped: false, fog: false }));
    const ledMesh = new THREE.Mesh(own(merge(led)), this.ledMat);
    root.add(ledMesh);

    const glowTex = own(radial(128, [[0, 'rgba(255,255,255,0.85)'], [0.3, 'rgba(255,255,255,0.32)'], [1, 'rgba(255,255,255,0)']]));
    const gMesh = new THREE.Mesh(own(merge(G)), own(new THREE.MeshBasicMaterial({ map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
    gMesh.renderOrder = 2;
    root.add(gMesh);

    // a cool practical from the telemetry screen
    const scrL = new THREE.PointLight(0x6fb6ff, 1.4, 2.6, 1.8);
    scrL.position.set(-1.75, 1.25, -0.3);
    root.add(scrL);
  }

  private setClock(d: Date) {
    const s = d.getSeconds() + d.getMilliseconds() / 1000;
    const m = d.getMinutes() + s / 60;
    const h = (d.getHours() % 12) + m / 60;
    const [hh, mm, ss] = this.hands;
    hh.rotation.z = -(h / 12) * Math.PI * 2;
    mm.rotation.z = -(m / 60) * Math.PI * 2;
    ss.rotation.z = -(Math.floor(s) / 60) * Math.PI * 2;
  }

  update(t: number) {
    const still = !!this.mq?.matches;
    this.setClock(new Date());
    // status LED: double blink every 2 s
    const ph = t % 2;
    const on = still || ph < 0.08 || (ph > 0.22 && ph < 0.3);
    this.ledMat.color.setHex(on ? 0x35ff7a : 0x0b2a16);
    if (still) return;
    this.rotor.rotation.z = -t * 9;
    this.screenTex.offset.x = (t * 0.04) % 1;
    for (const g of this.sway) {
      const p = g.userData.phase as number;
      g.rotation.z = Math.sin(t * 0.7 + p) * 0.012;
      g.rotation.x = Math.sin(t * 0.53 + p * 1.7) * 0.008;
    }
  }
}
