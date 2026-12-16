import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Modelled workshop props for the landing garage (garageScene.ts). Everything is emitted as plain
 * vertex-coloured geometry into three buckets that the scene merges into ONE mesh each:
 *   P = painted metal (cabinets, jack, compressor tank), M = bright tool steel / chrome, K = rubber & plastic grips.
 */
export type Geo = THREE.BufferGeometry;
export interface Kit {
  P: Geo[];
  M: Geo[];
  K: Geo[];
  /** unlit emissive bits (work-light panel) */
  E: Geo[];
}

// ---------------------------------------------------------------- primitives
export function painted(g: Geo, color: number): Geo {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  // keep a uniform attribute set (position/normal/uv/color) so everything merges
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  for (const k of Object.keys(out.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) out.deleteAttribute(k);
  return out;
}
export function box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, ry = 0, rz = 0): Geo {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return painted(g, color);
}
export function cyl(rt: number, rb: number, h: number, x: number, y: number, z: number, color: number, seg = 16, rx = 0, rz = 0, open = false): Geo {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return painted(g, color);
}
export function merge(list: Geo[]): Geo {
  const g = mergeGeometries(list, false)!;
  list.forEach((l) => l.dispose());
  return g;
}
/** Lathe around Y from [radius, y] pairs. */
export function lathe(pts: [number, number][], seg: number, color: number): Geo {
  return painted(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), color);
}
/** Extrude a 2D shape (XY plane) to thickness t along +Z, centred on z = 0. */
export function extrude(shape: THREE.Shape, t: number, color: number, bevel = 0.002): Geo {
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 10 });
  g.translate(0, 0, -t / 2);
  return painted(g, color);
}
/** Build a sub-assembly, then place it (rotate about Y/X/Z, translate) into the kit. */
export function place(kit: Kit, build: (k: Kit) => void, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, s = 1) {
  const tmp: Kit = { P: [], M: [], K: [], E: [] };
  build(tmp);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, s, s));
  for (const key of ['P', 'M', 'K', 'E'] as const) for (const g of tmp[key]) kit[key].push(g.applyMatrix4(m));
}

const CHROME = 0xd5dbe2;
const STEEL_T = 0x9ea6b0;
const BLACK = 0x111214;
const BLAZE = 0xff5a14;
const RED = 0xb3170c;

// ---------------------------------------------------------------- hand tools (built hanging: top at y=0, face toward +Z)
/** Combination spanner: open jaw on top, 12-point ring at the bottom, flat tapered shank. */
export function spanner(k: Kit, L: number) {
  const r = 0.012 + L * 0.055; // head radius
  // open-end head
  const s = new THREE.Shape();
  const a0 = 0.5;
  s.moveTo(-Math.sin(a0) * r, Math.cos(a0) * r);
  for (let i = 0; i <= 20; i++) {
    const a = Math.PI / 2 + a0 + (i / 20) * (2 * Math.PI - 2 * a0);
    s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.lineTo(0.42 * r, -0.05 * r);
  s.lineTo(-0.42 * r, -0.05 * r);
  s.closePath();
  const head = extrude(s, 0.006, CHROME);
  head.rotateZ(0.26); // classic 15° jaw offset
  head.translate(0, -r, 0);
  k.M.push(head);
  // ring end
  const r2 = r * 0.82;
  const ring = new THREE.Shape();
  ring.absarc(0, 0, r2, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rr = r2 * (i % 2 ? 0.5 : 0.56);
    if (i === 0) hole.moveTo(rr, 0);
    else hole.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ring.holes.push(hole);
  const rg = extrude(ring, 0.008, CHROME);
  rg.translate(0, -L + r2, 0);
  k.M.push(rg);
  // shank: tapered flat bar
  const sh = new THREE.Shape();
  const w0 = r * 0.5;
  const w1 = r2 * 0.42;
  sh.moveTo(-w0, -r * 1.6);
  sh.lineTo(w0, -r * 1.6);
  sh.lineTo(w1, -L + r2 * 1.5);
  sh.lineTo(-w1, -L + r2 * 1.5);
  sh.closePath();
  k.M.push(extrude(sh, 0.0045, STEEL_T, 0.0015));
}

/** Screwdriver: fluted two-tone handle (lathe), round shank, flat or cross tip. */
export function screwdriver(k: Kit, shaft: number, col: number) {
  const h = 0.11;
  // handle, hanging: butt at y=0, ferrule at y=-h
  const prof: [number, number][] = [
    [0.0001, 0],
    [0.011, -0.002],
    [0.016, -0.012],
    [0.017, -0.06],
    [0.0145, -0.085],
    [0.0125, -0.095],
    [0.012, -0.105],
    [0.007, -h],
    [0.0001, -h],
  ];
  k.K.push(lathe(prof, 10, col));
  // black grip band
  k.K.push(cyl(0.0175, 0.0175, 0.035, 0, -0.045, 0, BLACK, 10));
  k.M.push(cyl(0.0042, 0.0042, shaft, 0, -h - shaft / 2, 0, CHROME, 8));
  k.M.push(box(0.009, 0.014, 0.002, 0, -h - shaft - 0.005, 0, CHROME));
}

function hammer(k: Kit) {
  // head (forged, with claw), hanging horizontally at the top
  k.M.push(box(0.085, 0.032, 0.03, -0.012, -0.02, 0, STEEL_T));
  k.M.push(cyl(0.017, 0.017, 0.03, -0.062, -0.02, 0, CHROME, 12, 0, Math.PI / 2)); // striking face
  for (const sz of [-0.008, 0.008]) k.M.push(box(0.07, 0.012, 0.008, 0.055, -0.012, sz, STEEL_T, 0, 0.35)); // split claw
  // fibreglass shaft + rubber grip
  k.K.push(cyl(0.011, 0.012, 0.24, -0.012, -0.155, 0, BLAZE, 10));
  k.K.push(cyl(0.0155, 0.0145, 0.12, -0.012, -0.285, 0, BLACK, 10));
  k.K.push(cyl(0.017, 0.0155, 0.012, -0.012, -0.35, 0, BLACK, 10));
}

export function pliers(k: Kit, grip: number, long = false) {
  const jl = long ? 0.07 : 0.05;
  for (const sd of [-1, 1]) {
    // jaw
    const j = new THREE.Shape();
    j.moveTo(0, 0);
    j.lineTo(sd * 0.012, 0);
    j.lineTo(sd * (long ? 0.004 : 0.008), jl);
    j.lineTo(0, jl);
    j.closePath();
    const jg = extrude(j, 0.006, CHROME, 0.001);
    jg.rotateZ(-sd * 0.05);
    jg.translate(0, -jl - 0.02, sd * 0.003);
    k.M.push(jg);
    // handle (steel) + dipped grip
    const hg = box(0.009, 0.18, 0.006, 0, 0, sd * 0.003, STEEL_T);
    hg.translate(0, -0.09, 0);
    hg.rotateZ(sd * 0.11);
    hg.translate(0, -jl - 0.02, 0);
    k.M.push(hg);
    const gg = cyl(0.0085, 0.0075, 0.13, 0, -0.065, 0, grip, 8);
    gg.translate(0, -0.045, 0);
    gg.rotateZ(sd * 0.11);
    gg.translate(0, -jl - 0.02, sd * 0.003);
    k.K.push(gg);
  }
  k.M.push(cyl(0.008, 0.008, 0.016, 0, -jl - 0.02, 0, CHROME, 10, Math.PI / 2)); // pivot rivet
}

/** Click-type torque wrench, hung horizontally: ratchet head left, knurled grip right. */
function torqueWrench(k: Kit, L: number) {
  k.M.push(cyl(0.011, 0.011, L, L / 2, 0, 0, CHROME, 12, 0, Math.PI / 2));
  k.M.push(cyl(0.024, 0.024, 0.022, 0, 0, 0, STEEL_T, 18, Math.PI / 2));
  k.M.push(box(0.012, 0.012, 0.03, 0, 0, 0.012, STEEL_T));
  k.M.push(cyl(0.006, 0.006, 0.008, 0.01, 0.0, 0.016, BLACK, 8, Math.PI / 2)); // reverse lever
  k.K.push(cyl(0.016, 0.016, 0.14, L - 0.07, 0, 0, BLACK, 12, 0, Math.PI / 2));
  k.K.push(cyl(0.017, 0.017, 0.02, L - 0.15, 0, 0, BLAZE, 12, 0, Math.PI / 2));
  k.M.push(box(0.05, 0.012, 0.004, L * 0.62, 0, 0.011, 0xe8e4da)); // scale window
}

/** Socket rail with graded 1/2" sockets standing proud of the board. */
function socketRail(k: Kit, n: number, len: number) {
  k.K.push(box(len, 0.022, 0.016, len / 2, 0, 0.008, RED));
  for (let i = 0; i < n; i++) {
    const r = 0.009 + i * 0.0011;
    const h = 0.038 + i * 0.0008;
    const x = 0.03 + (i / (n - 1)) * (len - 0.06);
    const g = lathe(
      [
        [r * 0.55, 0],
        [r, 0],
        [r, h * 0.45],
        [r * 1.08, h * 0.55],
        [r * 1.08, h],
        [r * 0.7, h],
        [r * 0.62, h * 0.85],
      ],
      12,
      CHROME,
    );
    g.translate(x, 0.012, 0.009);
    k.M.push(g);
  }
}

/** 3/8" ratchet, hung horizontally: round head with reverse lever on the left, knurled grip to the right. */
export function ratchet(k: Kit, L: number) {
  k.M.push(cyl(0.019, 0.019, 0.016, 0, 0, 0, CHROME, 16, Math.PI / 2));
  k.M.push(cyl(0.006, 0.006, 0.018, 0, 0.012, 0.004, STEEL_T, 8, Math.PI / 2)); // reverse lever
  k.M.push(box(0.008, 0.008, 0.014, 0, 0, 0.014, STEEL_T)); // square drive
  const sh = new THREE.Shape();
  sh.moveTo(0.012, -0.011);
  sh.lineTo(L * 0.55, -0.008);
  sh.lineTo(L * 0.55, 0.008);
  sh.lineTo(0.012, 0.011);
  sh.closePath();
  k.M.push(extrude(sh, 0.009, CHROME, 0.002));
  k.K.push(cyl(0.012, 0.0125, L * 0.45, L * 0.55 + L * 0.225, 0, 0, BLACK, 10, 0, Math.PI / 2));
  k.K.push(cyl(0.0128, 0.0128, 0.012, L * 0.6, 0, 0, BLAZE, 10, 0, Math.PI / 2));
}

/** Adjustable wrench, hanging head-up. */
export function adjustable(k: Kit, L: number) {
  const s = new THREE.Shape();
  s.moveTo(-0.028, 0);
  s.lineTo(0.028, 0);
  s.lineTo(0.03, -0.03);
  s.lineTo(0.012, -0.05);
  s.lineTo(0.009, -L);
  s.lineTo(-0.009, -L);
  s.lineTo(-0.012, -0.05);
  s.lineTo(-0.03, -0.03);
  s.closePath();
  const j = new THREE.Path();
  j.moveTo(-0.012, 0.001);
  j.lineTo(0.012, 0.001);
  j.lineTo(0.012, -0.016);
  j.lineTo(-0.012, -0.016);
  j.closePath();
  s.holes.push(j);
  k.M.push(extrude(s, 0.008, CHROME, 0.002));
  k.M.push(cyl(0.007, 0.007, 0.02, 0, -0.04, 0.003, STEEL_T, 10)); // worm screw
  k.M.push(cyl(0.007, 0.007, 0.012, 0, -L + 0.01, 0, BLACK, 10, Math.PI / 2)); // hang hole rim
}

/** Folding hex-key set in a holder, fanned partly open. */
export function hexKeys(k: Kit) {
  k.K.push(box(0.2, 0.05, 0.02, 0, 0, 0.01, RED));
  for (let i = 0; i < 9; i++) {
    const L = 0.05 + i * 0.012;
    const x = -0.085 + i * 0.021;
    k.M.push(box(0.004 + i * 0.0005, L, 0.004 + i * 0.0005, x, 0.025 + L / 2, 0.014, 0x2a2c30));
    k.M.push(box(0.03, 0.004 + i * 0.0005, 0.004 + i * 0.0005, x + 0.013, 0.025 + L, 0.014, 0x2a2c30));
  }
}

/** Dial tyre-pressure gauge with a short hose and chuck. */
export function pressureGauge(k: Kit) {
  k.K.push(cyl(0.05, 0.05, 0.03, 0, 0, 0.015, BLACK, 20, Math.PI / 2)); // rubber boot
  k.M.push(cyl(0.042, 0.042, 0.032, 0, 0, 0.018, CHROME, 20, Math.PI / 2)); // bezel
  k.P.push(cyl(0.037, 0.037, 0.034, 0, 0, 0.019, 0xece8dc, 20, Math.PI / 2)); // dial
  const n = box(0.003, 0.03, 0.002, 0, 0.008, 0.037, RED);
  n.rotateZ(-0.7);
  k.P.push(n);
  const hose = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([new THREE.Vector3(0, -0.05, 0.015), new THREE.Vector3(0.02, -0.14, 0.02), new THREE.Vector3(-0.03, -0.22, 0.02), new THREE.Vector3(0.0, -0.3, 0.02)]),
    16,
    0.006,
    6,
  );
  k.K.push(painted(hose, BLACK));
  k.M.push(cyl(0.009, 0.007, 0.05, 0, -0.325, 0.02, CHROME, 10));
}

/** Roll of tape hanging on a peg. */
export function tapeRoll(k: Kit, col: number) {
  k.K.push(painted(new THREE.TorusGeometry(0.038, 0.016, 8, 20), col));
  k.P.push(cyl(0.024, 0.024, 0.026, 0, 0, 0, 0x8a7a5e, 14, Math.PI / 2, 0, true));
}

/**
 * Pegboard tool wall. Board centre (cx, cy), face plane at z. Returns nothing; tools go into the kit.
 * Board is 3.0 x 1.5 m.
 */
export function pegboardTools(kit: Kit, cx: number, cy: number, z: number) {
  const zf = z + 0.012;
  const T = 1.45; // shown a touch over life size so the shadow board reads from the lobby camera
  const hook = (x: number, y: number) => kit.M.push(cyl(0.004, 0.004, 0.04, cx + x, cy + y, zf + 0.012, CHROME, 6, Math.PI / 2));
  const at = (fn: (k: Kit) => void, x: number, y: number, dz: number, rz = 0) => place(kit, fn, cx + x, cy + y, zf + dz * T, 0, 0, rz, T);
  // graded combination spanners
  for (let i = 0; i < 9; i++) {
    const L = 0.15 + i * 0.022;
    const x = -1.36 + i * 0.12;
    at((k) => spanner(k, L), x, 0.62, 0.004);
    hook(x, 0.62);
  }
  // screwdrivers
  const cols = [BLAZE, BLAZE, 0xe8e4da, BLAZE, 0xe8e4da, BLAZE, 0x2f6fd0];
  cols.forEach((c, i) => {
    const x = -0.22 + i * 0.09;
    at((k) => screwdriver(k, 0.08 + (i % 4) * 0.035, c), x, 0.64, 0.022);
    hook(x, 0.64);
  });
  // hammer
  at(hammer, 0.56, 0.62, 0.02);
  hook(0.54, 0.58);
  // pliers: combination, long nose, side cutters
  (
    [
      [0.76, RED, false],
      [0.9, 0x2f6fd0, true],
      [1.04, BLAZE, false],
    ] as [number, number, boolean][]
  ).forEach(([x, c, l]) => {
    at((k) => pliers(k, c, l), x, 0.64, 0.012);
    hook(x, 0.62);
  });
  // two long-pattern spanners to close the row
  for (const [x, L] of [
    [1.2, 0.36],
    [1.33, 0.4],
  ]) {
    at((k) => spanner(k, L), x, 0.62, 0.004);
    hook(x, 0.62);
  }
  // lower row: socket rails + torque wrench
  at((k) => socketRail(k, 12, 0.62), -1.36, -0.3, 0);
  at((k) => socketRail(k, 9, 0.46), -0.36, -0.3, 0);
  at((k) => torqueWrench(k, 0.5), -1.3, -0.56, 0.026);
  hook(-1.15, -0.54);
  hook(-0.75, -0.54);
  // lower right: ratchets, adjustable, hex keys, pressure gauge, tape
  at((k) => ratchet(k, 0.25), 0.2, -0.02, 0.02);
  at((k) => ratchet(k, 0.3), 0.2, -0.16, 0.02);
  hook(0.24, 0.0);
  hook(0.24, -0.14);
  at((k) => adjustable(k, 0.26), 0.72, 0.08, 0.01);
  at((k) => adjustable(k, 0.2), 0.84, 0.06, 0.01);
  hook(0.72, 0.1);
  hook(0.84, 0.08);
  at(hexKeys, 0.32, -0.5, 0);
  at(pressureGauge, 0.98, -0.08, 0.012);
  hook(0.98, -0.02);
  at((k) => tapeRoll(k, 0x2b2d31), 0.6, -0.5, 0.02);
  at((k) => tapeRoll(k, 0xd9a514), 0.74, -0.52, 0.02);
  hook(0.6, -0.47);
  hook(0.74, -0.49);
}

// ---------------------------------------------------------------- floor & bench equipment (built standing on y=0)
/** Low-profile trolley jack: twin side plates, lift arm, saddle, castors and a long handle. */
export function floorJack(k: Kit) {
  const C = 0xc8320c;
  for (const sx of [-0.13, 0.13]) {
    const s = new THREE.Shape();
    s.moveTo(-0.32, 0.03);
    s.lineTo(0.38, 0.03);
    s.lineTo(0.38, 0.11);
    s.lineTo(-0.1, 0.16);
    s.lineTo(-0.32, 0.16);
    s.closePath();
    const g = extrude(s, 0.012, C, 0.003);
    g.rotateY(Math.PI / 2);
    g.translate(sx, 0, 0);
    k.P.push(g);
  }
  k.P.push(box(0.26, 0.05, 0.3, 0, 0.12, -0.15, 0x2a2d32)); // pump body
  k.P.push(cyl(0.035, 0.035, 0.18, 0, 0.17, -0.18, 0x2a2d32, 12)); // ram
  // lift arm up to the saddle
  const arm = box(0.16, 0.04, 0.5, 0, 0, 0, C);
  arm.rotateX(-0.18);
  arm.translate(0, 0.16, 0.12);
  k.P.push(arm);
  k.M.push(cyl(0.055, 0.06, 0.03, 0, 0.215, 0.36, STEEL_T, 16));
  k.K.push(cyl(0.05, 0.05, 0.012, 0, 0.235, 0.36, BLACK, 16));
  // wheels: big rear, small front castors
  for (const sx of [-0.155, 0.155]) {
    k.K.push(cyl(0.055, 0.055, 0.035, sx, 0.055, -0.27, BLACK, 16, 0, Math.PI / 2));
    k.M.push(cyl(0.025, 0.025, 0.04, sx, 0.055, -0.27, STEEL_T, 10, 0, Math.PI / 2));
    k.K.push(cyl(0.03, 0.03, 0.025, sx, 0.03, 0.34, BLACK, 12, 0, Math.PI / 2));
  }
  // handle, leaning back
  const hl = 1.1;
  const h = cyl(0.016, 0.016, hl, 0, hl / 2, 0, CHROME, 10);
  h.rotateX(-0.85);
  h.translate(0, 0.17, -0.3);
  k.M.push(h);
  const g = cyl(0.022, 0.022, 0.16, 0, hl - 0.08, 0, BLACK, 10);
  g.rotateX(-0.85);
  g.translate(0, 0.17, -0.3);
  k.K.push(g);
}

/** 50 L air compressor: horizontal tank, motor + pump, cage handle, wheels, gauges and a coiled hose. */
export function compressor(k: Kit) {
  const R = 0.17;
  const L = 0.62;
  k.P.push(cyl(R, R, L, 0, R + 0.06, 0, 0xc23a0c, 24, 0, Math.PI / 2));
  for (const sx of [-L / 2, L / 2]) {
    const cap = new THREE.SphereGeometry(R, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.scale(0.35, 1, 1);
    cap.rotateZ(sx < 0 ? Math.PI / 2 : -Math.PI / 2);
    cap.translate(sx, R + 0.06, 0);
    k.P.push(painted(cap, 0xc23a0c));
  }
  // motor + pump head on top
  k.P.push(cyl(0.085, 0.085, 0.2, -0.1, 2 * R + 0.14, 0, 0x22252a, 16, 0, Math.PI / 2));
  k.P.push(box(0.12, 0.13, 0.12, 0.12, 2 * R + 0.13, 0, 0x2b2e33));
  for (let i = 0; i < 4; i++) k.M.push(box(0.14, 0.008, 0.14, 0.12, 2 * R + 0.19 + i * 0.016, 0, STEEL_T)); // cooling fins
  k.K.push(cyl(0.1, 0.1, 0.03, -0.24, 2 * R + 0.14, 0, BLACK, 16, 0, Math.PI / 2)); // fan shroud
  // cage handle
  const handle = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([new THREE.Vector3(-0.3, R + 0.1, -0.12), new THREE.Vector3(-0.32, 2 * R + 0.26, -0.12), new THREE.Vector3(-0.32, 2 * R + 0.26, 0.12), new THREE.Vector3(-0.3, R + 0.1, 0.12)]),
    16,
    0.011,
    6,
  );
  k.M.push(painted(handle, CHROME));
  // gauges + regulator
  for (const [y, zz] of [
    [R + 0.18, 0.17],
    [R + 0.08, 0.17],
  ]) {
    k.M.push(cyl(0.028, 0.028, 0.02, 0.2, y, zz, CHROME, 14, Math.PI / 2));
    k.P.push(cyl(0.023, 0.023, 0.022, 0.2, y, zz + 0.002, 0xeeeeea, 14, Math.PI / 2));
  }
  // feet + wheels
  for (const sz of [-0.12, 0.12]) {
    k.K.push(cyl(0.065, 0.065, 0.04, 0.24, 0.065, sz * 1.4, BLACK, 16, Math.PI / 2));
    k.K.push(box(0.05, 0.06, 0.04, -0.24, 0.03, sz, BLACK));
  }
  // coiled air hose lying beside it
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    const a = t * Math.PI * 2 * 3.2;
    const r = 0.2 + Math.sin(t * 17) * 0.012;
    pts.push(new THREE.Vector3(0.62 + Math.cos(a) * r, 0.015 + t * 0.05, 0.08 + Math.sin(a) * r));
  }
  // lead from the regulator down to the coil
  pts.unshift(new THREE.Vector3(0.36, 0.2, 0.12), new THREE.Vector3(0.28, R + 0.06, 0.19));
  pts.unshift(new THREE.Vector3(0.22, R + 0.08, 0.19));
  const hose = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 240, 0.0085, 6);
  k.K.push(painted(hose, 0xe0b020));
  k.M.push(cyl(0.012, 0.012, 0.05, 0.6, 0.06, -0.12, CHROME, 8, 0, Math.PI / 2)); // coupler
}

/** Cordless impact gun lying on its side. */
export function impactGun(k: Kit) {
  k.P.push(cyl(0.04, 0.045, 0.17, 0, 0.11, 0, 0x1d1f23, 14, 0, Math.PI / 2));
  k.P.push(cyl(0.032, 0.032, 0.05, 0.1, 0.11, 0, BLAZE, 14, 0, Math.PI / 2));
  k.M.push(cyl(0.012, 0.012, 0.05, 0.145, 0.11, 0, CHROME, 8, 0, Math.PI / 2)); // anvil
  const grip = box(0.045, 0.13, 0.04, -0.02, 0.04, 0, 0x2a2d32);
  grip.rotateZ(0.2);
  k.K.push(grip);
  k.P.push(box(0.11, 0.05, 0.08, -0.04, -0.02, 0, BLAZE)); // battery
  k.K.push(box(0.015, 0.03, 0.02, 0.03, 0.07, 0, BLACK)); // trigger
}

/** Quart / gallon oil cans with a contrasting band and cap. */
export function oilCan(k: Kit, x: number, y: number, z: number, body: number, band: number, big = false) {
  const r = big ? 0.075 : 0.045;
  const h = big ? 0.26 : 0.16;
  k.P.push(cyl(r, r, h, x, y + h / 2, z, body, 16));
  k.P.push(cyl(r + 0.001, r + 0.001, h * 0.32, x, y + h * 0.5, z, band, 16));
  k.K.push(cyl(r * 0.32, r * 0.32, 0.025, x + (big ? r * 0.45 : 0), y + h + 0.012, z, BLACK, 10));
  if (big) k.K.push(box(0.03, 0.04, r * 1.4, x - r * 0.3, y + h + 0.025, z, BLACK));
}

/** LED work light on a telescopic tripod. Returns the local panel centre / facing for a light. */
export function workLight(k: Kit) {
  const top = 1.25;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.3;
    const leg = cyl(0.01, 0.01, 0.72, 0, 0, 0, 0x2a2d32, 6);
    leg.translate(0, 0.36, 0);
    leg.rotateZ(0.42);
    leg.rotateY(a);
    leg.translate(0, 0.02, 0);
    k.P.push(leg);
  }
  k.M.push(cyl(0.016, 0.016, top - 0.62, 0, 0.62 + (top - 0.62) / 2, 0, STEEL_T, 8));
  k.P.push(cyl(0.022, 0.022, 0.1, 0, 0.68, 0, 0xd9a514, 10));
  // twin-head bar
  k.P.push(box(0.6, 0.03, 0.03, 0, top, 0, 0x2a2d32));
  for (const sx of [-0.18, 0.18]) {
    k.P.push(box(0.26, 0.2, 0.07, sx, top + 0.12, 0, 0xd9a514));
    k.P.push(box(0.24, 0.025, 0.06, sx, top + 0.235, -0.005, 0x2a2d32));
    k.E.push(box(0.21, 0.15, 0.01, sx, top + 0.12, 0.037, 0x6a5a40));
    for (let i = 0; i < 4; i++) k.K.push(box(0.21, 0.006, 0.004, sx, top + 0.06 + i * 0.04, 0.043, 0x1a1a1a)); // lens ribs
  }
}
