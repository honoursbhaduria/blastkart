// Premium kart mesh builder for Blastkart Arena.
// All bodywork is procedural (lofted superellipse hulls, extruded profiles, lathes, tubes),
// merged per material so a whole kart renders in roughly 30 draw calls.
//
// Contract (see buildKartMesh):
//   root        – positioned/rotated by physics. Forward +Z, ground at y = 0.
//   body        – receives pitch/roll (bodywork + driver).
//   wheels[4]   – spinning groups (rotation.x = spin). Order: FR, FL, RR, RL.
//   steerPivots – the two front wheel pivots (rotation.y = steer).
//   spec        – BODY_SPECS[look.body].
// Optional extras:
//   lights.brake – emissive material of the rear LED bar (raise emissiveIntensity when braking).
//   lights.boost – emissive material of the exhaust tips' inner glow (raise when boosting).
//   lights.head  – emissive material of the front LED strips.
//   exhausts     – Object3D markers at each exhaust tip (children of body; local -Z points out the pipe).
//   shieldAnchor – Object3D at the kart's visual centre (child of root) for shield bubbles etc.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY_SPECS, type KartLook } from './kart';

import { palette, liveryTexture, helmetTexture, suitTexture, swatchUV, SWATCH, type LiveryLayout } from './livery';
import { buildDriver, WHEEL_OFFSET, WHEEL_TILT, type DriverRig, type DriverState } from './driverModel';
import { BODIES, RIM_COLORS, FINISHES, RIMS, VISORS, TRAILS, WINGS, NOSES, EXHAUSTS, HELMET_SHELLS, HELMET_DESIGNS, DEFAULT_RIM_FOR_BODY, findItem, type RimItem, type VisorItem } from './cosmetics';
import { bodyOfLook, importedKartOf, importedHelmetOf, importedDriverOf, applyPaint, attachModel } from './modelLoader';
import { adoptImportedDriver } from './importedDriver';
import { SHOP_BODY_BUILDERS, SHOP_BODIES, shopBodyOf, type BodyKit } from './bodies';
import { type Station, V3, Role, Parts, normGeo, flipWinding, loft, sidePlate, topPlate, airfoil, tube, limb, roundRect, rbox, canvas, tex, heightToNormal, carbonTexture, carbonMaps, flakeNormalTexture, brushedRoughness, tyreNormalTexture } from './meshKit';

/** Tyre surface variants fitted by some rims: deep block tread, scrubbed stock-car rubber, bare slick. No lettering. */
const _tyreVar = new Map<string, THREE.Material>();
function tyreVariant(body: number, kind: 'tread' | 'worn' | 'slick') {
  const key = `${body}|${kind}`;
  const hit = _tyreVar.get(key);
  if (hit) return hit;
  const [c, g] = canvas(1024, 64);
  g.fillStyle = kind === 'worn' ? '#34312e' : '#1c1c1f';
  g.fillRect(0, 0, 1024, 64);
  const [h, hg] = canvas(1024, 64);
  hg.fillStyle = '#808080';
  hg.fillRect(0, 0, 1024, 64);
  for (const y of [9, 55]) {
    hg.fillStyle = '#d0d0d0';
    hg.fillRect(0, y + (y < 32 ? 3 : -6), 1024, 3); // sidewall rib
  }
  if (kind === 'tread') {
    // chunky staggered blocks across the whole tread
    hg.fillStyle = '#202020';
    for (let x = 0; x < 1024; x += 28) {
      hg.fillRect(x, 14, 4, 36);
      hg.fillRect(x + 14, 14, 14, 4);
      hg.fillRect(x, 31, 14, 3);
      hg.fillRect(x + 14, 46, 14, 4);
    }
  } else if (kind === 'worn') {
    hg.fillStyle = '#4a4a4a';
    for (const y of [27, 37]) hg.fillRect(0, y, 1024, 2);
    // scrub marks + rubber pick-up on the shoulders
    for (let i = 0; i < 220; i++) {
      g.fillStyle = `rgba(${90 + ((i * 37) % 40)},${84 + ((i * 17) % 30)},${76},0.35)`;
      g.fillRect((i * 97) % 1024, 12 + ((i * 13) % 40), 6 + (i % 9), 1 + (i % 2));
    }
  }
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: kind === 'slick' ? 0.6 : 0.85, metalness: 0, map: tex(c), normalMap: tex(heightToNormal(h, kind === 'tread' ? 5 : 2, true), false), normalScale: new THREE.Vector2(1, 1) });
  _tyreVar.set(key, m);
  return m;
}

const _tyreTex = new Map<number, THREE.Texture>();
function tyreTexture(body: number) {
  const hit = _tyreTex.get(body);
  if (hit) return hit;
  const [c, g] = canvas(1024, 64);
  g.fillStyle = '#1c1c1f';
  g.fillRect(0, 0, 1024, 64);
  // profile rows: v 0..1 = inner bead (one side) -> tread -> inner bead (other side)
  const band = BODIES[body]?.tyreBand ?? '#ffd21a';
  for (const y of [9, 55]) {
    g.fillStyle = band;
    g.globalAlpha = 0.9;
    g.fillRect(0, y - 1, 1024, 2);
    g.globalAlpha = 1;
    // lettering-free sidewall: a moulded rib with evenly spaced grip notches
    g.fillStyle = '#2c2c30';
    g.fillRect(0, y + (y < 32 ? 3 : -6), 1024, 3);
    g.fillStyle = '#3a3a3f';
    for (let x = 0; x < 1024; x += 32) g.fillRect(x, y + (y < 32 ? 3 : -6), 10, 3);
  }
  const t = tex(c);
  _tyreTex.set(body, t);
  return t;
}

let _discTex: THREE.Texture | null = null;
function discTexture() {
  if (_discTex) return _discTex;
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#5b5e63';
  g.fillRect(0, 0, 128, 128);
  const grd = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  grd.addColorStop(0, '#2a2c30');
  grd.addColorStop(0.55, '#2a2c30');
  grd.addColorStop(0.58, '#8d9096');
  grd.addColorStop(1, '#6c6f75');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#121315';
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    const r = 46 + (k % 2) * 8;
    g.beginPath();
    g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2.6, 0, Math.PI * 2);
    g.fill();
  }
  _discTex = tex(c);
  return _discTex;
}

// ---------------------------------------------------------------- shared materials

let _shared: ReturnType<typeof makeShared> | null = null;
function makeShared() {
  const carbonMap = carbonTexture();
  return {
    carbon: new THREE.MeshPhysicalMaterial({
      color: 0x8a8a8a,
      map: carbonMap,
      roughness: 0.52,
      metalness: 0.1,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      envMapIntensity: 0.45,
      normalMap: carbonMaps().normal,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: carbonMaps().rough,
      vertexColors: true,
    }),
    black: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.55, metalness: 0.2 }),
    blackBody: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.55, metalness: 0.2, vertexColors: true }),
    metal: new THREE.MeshStandardMaterial({ color: 0x2c2f35, roughness: 0.42, metalness: 0.95, roughnessMap: brushedRoughness(), vertexColors: true }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.2, metalness: 1, envMapIntensity: 0.6, vertexColors: true }),
    alu: new THREE.MeshPhysicalMaterial({ color: 0xa9afb7, roughness: 0.45, metalness: 1, anisotropy: 0.6, envMapIntensity: 0.7, roughnessMap: brushedRoughness(), vertexColors: true }),
    intake: new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9, metalness: 0 }),
    glove: new THREE.MeshStandardMaterial({ color: 0x1a1b1f, roughness: 0.85 }),
    visor: new THREE.MeshPhysicalMaterial({
      color: 0x0b0f16,
      metalness: 0.6,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      iridescence: 0.9,
      iridescenceIOR: 1.6,
    }),
    head: new THREE.MeshStandardMaterial({ color: 0x0a1a20, emissive: 0x19d3ff, emissiveIntensity: 0.9, roughness: 0.3 }),
    screen: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x19d3ff, emissiveIntensity: 0.8 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.82 }),
    tyre: BODIES.map(
      (_, b) => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, map: tyreTexture(b), normalMap: tyreNormalTexture(), normalScale: new THREE.Vector2(0.9, 0.9) }),
    ),
    rim: [
      new THREE.MeshPhysicalMaterial({ color: 0x8e959e, roughness: 0.2, metalness: 1, clearcoat: 0.6, side: THREE.DoubleSide }),
      new THREE.MeshPhysicalMaterial({ color: 0xb98a3e, roughness: 0.25, metalness: 1, clearcoat: 0.5, side: THREE.DoubleSide }),
      new THREE.MeshPhysicalMaterial({ color: 0x0f1013, roughness: 0.3, metalness: 0.6, clearcoat: 0.8, side: THREE.DoubleSide }),
    ],
    disc: new THREE.MeshStandardMaterial({ color: 0xffffff, map: discTexture(), roughness: 0.38, metalness: 0.9 }),
  };
}
function shared() {
  return (_shared ??= makeShared());
}

// ---------------------------------------------------------------- wheels

interface WheelDef {
  x: number;
  z: number;
  r: number;
  w: number;
}

/** Flat spoke/face piece from a polar outline [(r, angle)...], lying on the wheel face with its back at y0 and
 *  extruded `depth` toward the outside (+Y, axle direction). Optional polar holes. */
function polarPlate(outline: [number, number][], depth: number, y0: number, holes: [number, number][][] = []) {
  const P = (pts: [number, number][]) => pts.map(([r, a]) => new THREE.Vector2(r * Math.cos(a), r * Math.sin(a)));
  const sh = new THREE.Shape(P(outline));
  for (const h of holes) sh.holes.push(new THREE.Path(P(h)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return normGeo(g);
}
const ring = (r: number, n = 28, a0 = 0): [number, number][] => Array.from({ length: n }, (_, k) => [r, a0 + (k / n) * Math.PI * 2]);
/** Spoke-face geometry for the season-two rim styles (the generic straight spokes come from SP). */
function rimExtras(style: string, rr: number, hw: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const r0 = 0.045;
  const r1 = rr - 0.016;
  const TAU = Math.PI * 2;
  const face = hw * 0.52;
  if (style === 'fork') {
    // stem from the hub to mid-radius, then two branches out to the barrel
    const rm = r0 + (r1 - r0) * 0.48;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU;
      const w = 0.2;
      out.push(polarPlate([[r0, a - w * 0.9], [rm, a - 0.07], [r1, a - 0.34], [r1, a - 0.22], [rm + 0.02, a], [r1, a + 0.22], [r1, a + 0.34], [rm, a + 0.07], [r0, a + w * 0.9]], 0.028, face));
    }
  } else if (style === 'lattice') {
    // two families of thin crossed spokes: a diamond mesh
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU;
      for (const d of [-1, 1]) out.push(polarPlate([[r0, a - 0.05], [r1, a + d * 0.62 - 0.035], [r1, a + d * 0.62 + 0.035], [r0, a + 0.05]], 0.016, face + (d > 0 ? 0.004 : 0)));
    }
  } else if (style === 'turbine') {
    // swept fan blades
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * TAU;
      const inner: [number, number][] = [];
      const outer: [number, number][] = [];
      for (let i = 0; i <= 6; i++) {
        const r = r0 + ((r1 - r0) * i) / 6;
        const sweep = a + ((r - r0) / (r1 - r0)) ** 1.3 * 0.9;
        const w = 0.07 * (1 - (i / 6) * 0.45);
        inner.push([r, sweep - w]);
        outer.push([r, sweep + w * 0.4]);
      }
      out.push(polarPlate([...inner, ...outer.reverse()], 0.022, face));
    }
  } else if (style === 'portdisc') {
    // flat disc over the spokes with five oval cooling ports
    const ports = Array.from({ length: 5 }, (_, k) => {
      const a = (k / 5) * TAU + TAU / 10;
      const rc = (r0 + r1) * 0.56;
      return Array.from({ length: 10 }, (_, i) => {
        const t = (i / 10) * TAU;
        const x = rc + Math.cos(t) * (r1 - r0) * 0.26;
        const y = Math.sin(t) * 0.042;
        return [Math.hypot(x, y), a + Math.atan2(y, x)] as [number, number];
      });
    });
    out.push(polarPlate(ring(r1 + 0.008, 32), 0.012, hw * 0.7, ports));
  } else if (style === 'slot') {
    // solid face with eight radial slots
    const slots = Array.from({ length: 8 }, (_, k) => {
      const a = (k / 8) * TAU;
      const ra = r0 + 0.012;
      const rb = r1 - 0.01;
      return [[ra, a - 0.2], [rb, a - 0.16], [rb, a + 0.16], [ra, a + 0.2]] as [number, number][];
    });
    out.push(polarPlate(ring(r1 + 0.008, 32), 0.028, hw * 0.62, slots));
  } else if (style === 'boltring') {
    // clamp ring on the outer face + 16 bolt heads
    out.push(polarPlate(ring(rr + 0.012, 32), 0.012, hw * 0.88, [ring(rr - 0.03, 32).reverse()]));
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * TAU;
      const b = new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6);
      b.translate(Math.cos(a) * (rr - 0.009), hw * 0.88 + 0.016, -Math.sin(a) * (rr - 0.009));
      out.push(normGeo(b));
    }
  } else if (style === 'stocker') {
    // pressed steel face: one dished disc with a ring of round vent holes and five lug nuts on a raised ring
    const vents = Array.from({ length: 8 }, (_, k) => ring(0.026, 10).map(([r, a]) => {
      const ac = (k / 8) * TAU + TAU / 16;
      const rc = (r0 + r1) * 0.62;
      const x = rc + r * Math.cos(a);
      const y = r * Math.sin(a);
      return [Math.hypot(x, y), ac + Math.atan2(y, x)] as [number, number];
    }));
    out.push(polarPlate(ring(r1 + 0.008, 32), 0.014, hw * 0.62, vents));
    out.push(polarPlate(ring(0.085, 20), 0.014, hw * 0.62 + 0.014, [ring(0.05, 16).reverse()]));
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU;
      const nut = new THREE.CylinderGeometry(0.011, 0.012, 0.02, 6);
      nut.translate(Math.cos(a) * 0.068, hw * 0.62 + 0.035, -Math.sin(a) * 0.068);
      out.push(normGeo(nut));
    }
  } else if (style === 'tripiece') {
    // polished lip ring well proud of the split spokes, with a ring of assembly rivets
    out.push(polarPlate(ring(rr + 0.014, 32), 0.012, hw * 0.86, [ring(rr - 0.05, 32).reverse()]));
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU;
      const b = new THREE.SphereGeometry(0.005, 5, 3);
      b.translate(Math.cos(a) * (rr - 0.02), hw * 0.86 + 0.013, -Math.sin(a) * (rr - 0.02));
      out.push(normGeo(b));
    }
  } else if (style === 'crawler') {
    // clamp ring + 12 bolts, off-road look
    out.push(polarPlate(ring(rr + 0.016, 32), 0.016, hw * 0.88, [ring(rr - 0.028, 32).reverse()]));
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU + TAU / 24;
      const b = new THREE.CylinderGeometry(0.009, 0.009, 0.014, 6);
      b.translate(Math.cos(a) * (rr - 0.006), hw * 0.88 + 0.022, -Math.sin(a) * (rr - 0.006));
      out.push(normGeo(b));
    }
  } else if (style === 'mag3' || style === 'mag6') {
    // kart magnesium: thick webbed spokes merging into a flat centre boss with three studs
    out.push(polarPlate(ring(0.066, 18), 0.03, hw * 0.52));
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU;
      const st = new THREE.CylinderGeometry(0.008, 0.008, 0.02, 6);
      st.translate(Math.cos(a) * 0.052, hw * 0.52 + 0.04, -Math.sin(a) * 0.052);
      out.push(normGeo(st));
    }
  } else if (style === 'dish') {
    // wide polished lip ring well proud of the deep-set spokes
    out.push(polarPlate(ring(rr + 0.012, 32), 0.014, hw * 0.86, [ring(rr - 0.045, 32).reverse()]));
  }
  return out;
}

const _wheelGeo = new Map<string, { tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry; disc: THREE.BufferGeometry; caliper: THREE.BufferGeometry }>();
type RimStyle = RimItem['style'];
function wheelGeos(R: number, w: number, style: RimStyle, side: number) {
  const key = `${R}|${w}|${style}|${side}`;
  const hit = _wheelGeo.get(key);
  if (hit) return hit;
  const hw = w / 2;
  const rr = R * 0.66; // rim radius
  const sh = 0.03; // shoulder radius
  // tyre profile, ordered by increasing y for outward faces
  const prof: THREE.Vector2[] = [];
  prof.push(new THREE.Vector2(rr - 0.005, -hw * 0.86));
  prof.push(new THREE.Vector2(rr + 0.02, -hw * 0.98));
  prof.push(new THREE.Vector2(R * 0.84, -hw * 1.06)); // sidewall bulge
  for (let k = 0; k <= 1; k++) {
    const a = (0.25 + k * 0.5) * (Math.PI / 2);
    prof.push(new THREE.Vector2(R - sh + Math.sin(a) * sh, -hw + sh - Math.cos(a) * sh));
  }
  for (let k = 0; k <= 1; k++) {
    const a = (0.25 + k * 0.5) * (Math.PI / 2);
    prof.push(new THREE.Vector2(R - sh + Math.cos(a) * sh, hw - sh + Math.sin(a) * sh));
  }
  prof.push(new THREE.Vector2(R * 0.84, hw * 1.06));
  prof.push(new THREE.Vector2(rr + 0.02, hw * 0.98));
  prof.push(new THREE.Vector2(rr - 0.005, hw * 0.86));
  const tyre = new THREE.LatheGeometry(prof, 16);
  // remap v so the sidewall text rows land on the sidewalls
  {
    const uv = tyre.attributes.uv as THREE.BufferAttribute;
    const n = prof.length;
    for (let i = 0; i < uv.count; i++) {
      const j = i % n;
      const v = j < 3 ? 0.04 + (j / 2) * 0.12 : j >= n - 3 ? 0.96 - ((n - 1 - j) / 2) * 0.12 : 0.5;
      uv.setY(i, 1 - v);
    }
  }

  // rim: barrel + outer lip + spokes + centre-lock nut (axle along Y, face at +Y)
  const rimParts: THREE.BufferGeometry[] = [];
  const rp = [
    new THREE.Vector2(rr - 0.012, -hw * 0.84),
    new THREE.Vector2(rr + 0.004, -hw * 0.86),
    new THREE.Vector2(rr - 0.004, -hw * 0.6),
    new THREE.Vector2(rr - 0.01, hw * 0.55),
    new THREE.Vector2(rr + 0.008, hw * 0.82),
    new THREE.Vector2(rr + 0.006, hw * 0.9),
    new THREE.Vector2(rr - 0.018, hw * 0.88),
    new THREE.Vector2(rr - 0.03, hw * 0.72),
  ];
  rimParts.push(normGeo(new THREE.LatheGeometry(rp, 14)));
  const SP: Record<RimStyle, { n: number; twin: number; w0: number; w1: number; depth: number }> = {
    split6: { n: 6, twin: 0.09, w0: 0.024, w1: 0.012, depth: 0.026 },
    mono5: { n: 5, twin: 0, w0: 0.036, w1: 0.022, depth: 0.03 },
    beadlock: { n: 8, twin: 0, w0: 0.03, w1: 0.022, depth: 0.03 },
    mesh: { n: 10, twin: 0.05, w0: 0.012, w1: 0.007, depth: 0.02 },
    aero: { n: 5, twin: 0, w0: 0.02, w1: 0.014, depth: 0.02 },
    twin5: { n: 5, twin: 0.075, w0: 0.02, w1: 0.011, depth: 0.028 },
    fork: { n: 0, twin: 0, w0: 0, w1: 0, depth: 0 },
    lattice: { n: 0, twin: 0, w0: 0, w1: 0, depth: 0 },
    portdisc: { n: 5, twin: 0, w0: 0.018, w1: 0.012, depth: 0.016 },
    turbine: { n: 0, twin: 0, w0: 0, w1: 0, depth: 0 },
    boltring: { n: 6, twin: 0, w0: 0.034, w1: 0.024, depth: 0.03 },
    dish: { n: 8, twin: 0, w0: 0.02, w1: 0.016, depth: 0.024 },
    slot: { n: 0, twin: 0, w0: 0, w1: 0, depth: 0 },
    trail6: { n: 6, twin: 0, w0: 0.03, w1: 0.02, depth: 0.03 },
    stocker: { n: 0, twin: 0, w0: 0, w1: 0, depth: 0 },
    tripiece: { n: 10, twin: 0.045, w0: 0.012, w1: 0.008, depth: 0.022 },
    slick10: { n: 10, twin: 0, w0: 0.011, w1: 0.008, depth: 0.022 },
    crawler: { n: 12, twin: 0, w0: 0.016, w1: 0.013, depth: 0.028 },
    mag3: { n: 3, twin: 0, w0: 0.032, w1: 0.022, depth: 0.03 },
    mag6: { n: 6, twin: 0, w0: 0.03, w1: 0.024, depth: 0.03 },
  };
  const cfg = SP[style];
  const spokeShape = new THREE.Shape();
  const r0 = 0.045;
  const r1 = rr - 0.02;
  spokeShape.moveTo(r0, -cfg.w0);
  spokeShape.lineTo(r1, -cfg.w1);
  spokeShape.lineTo(r1, cfg.w1);
  spokeShape.lineTo(r0, cfg.w0);
  spokeShape.closePath();
  const sg = new THREE.ExtrudeGeometry(spokeShape, { depth: cfg.depth, bevelEnabled: false });
  sg.rotateX(-Math.PI / 2);
  for (let k = 0; k < cfg.n; k++) {
    for (const off of cfg.twin ? [-cfg.twin, cfg.twin] : [0]) {
      const s = sg.clone();
      // dish: spokes lean outward toward the hub
      s.rotateZ(0.12);
      s.rotateY((k / cfg.n) * Math.PI * 2 + off);
      s.translate(0, style === 'dish' || style === 'tripiece' ? hw * 0.05 : hw * 0.52, 0);
      rimParts.push(normGeo(s));
    }
  }
  rimParts.push(...rimExtras(style, rr, hw));
  if (style === 'aero') {
    // smooth aero cover over the spokes
    const cover = new THREE.LatheGeometry(
      [new THREE.Vector2(0.0, hw * 0.78), new THREE.Vector2(rr * 0.4, hw * 0.74), new THREE.Vector2(rr * 0.85, hw * 0.66), new THREE.Vector2(rr - 0.012, hw * 0.6)].reverse(),
      20,
    );
    rimParts.push(normGeo(cover));
  }
  const hub = new THREE.CylinderGeometry(0.05, 0.06, 0.06, 10);
  hub.translate(0, style === 'dish' || style === 'tripiece' ? hw * 0.12 : hw * 0.6, 0);
  rimParts.push(normGeo(hub));
  const nut = new THREE.CylinderGeometry(0.03, 0.034, 0.05, 6);
  nut.translate(0, style === 'aero' || style === 'portdisc' || style === 'slot' || style === 'stocker' ? hw * 0.82 : style === 'dish' || style === 'tripiece' ? hw * 0.3 : hw * 0.75, 0);
  rimParts.push(normGeo(nut));
  if (style === 'beadlock') {
    // beadlock bolt ring
    for (let k = 0; k < 8; k++) {
      const b = new THREE.CylinderGeometry(0.009, 0.009, 0.02, 4, 1, true);
      const a = (k / 8) * Math.PI * 2;
      b.translate(Math.cos(a) * (rr - 0.006), hw * 0.92, Math.sin(a) * (rr - 0.006));
      rimParts.push(normGeo(b));
    }
  }
  const rim = mergeGeometries(rimParts)!;

  const rd = rr * 0.82;
  const disc = new THREE.CylinderGeometry(rd, rd, 0.018, 14, 1, true);
  const discFace = new THREE.CircleGeometry(rd, 14);
  discFace.rotateX(-Math.PI / 2);
  discFace.translate(0, 0.009, 0);
  const discAll = mergeGeometries([normGeo(disc), normGeo(discFace)])!;
  discAll.translate(0, -hw * 0.05, 0);

  const cal = new THREE.Shape();
  cal.absarc(0, 0, rd + 0.018, 0.35, 1.25, false);
  cal.absarc(0, 0, rd - 0.045, 1.25, 0.35, true);
  const caliper = new THREE.ExtrudeGeometry(cal, { depth: 0.055, bevelEnabled: false, curveSegments: 3 });
  // shape plane XY (radial) -> radial plane XZ with extrusion along Y
  caliper.rotateX(-Math.PI / 2);
  caliper.translate(0, -hw * 0.05 - 0.0275, 0);

  // axle Y -> X (face toward +X); mirror for left side
  const fix = (g: THREE.BufferGeometry) => {
    let n = normGeo(g);
    n.rotateZ(-Math.PI / 2);
    if (side < 0) {
      n.scale(-1, 1, 1);
      flipWinding(n);
    }
    n.computeBoundingSphere();
    return n;
  };
  const out = { tyre: fix(tyre), rim: fix(rim), disc: fix(discAll), caliper: fix(caliper) };
  _wheelGeo.set(key, out);
  return out;
}

// ---------------------------------------------------------------- body designs

interface Design {
  parts: Map<Role, THREE.BufferGeometry>;
  wheels: WheelDef[]; // FR, RR (right side; mirrored)
  exhausts: { pos: V3; dir: V3 }[];
  layout: LiveryLayout;
  driver: { hip: V3; wheel: V3 };
  tris: number;
  /** stock swappable components (wing / nose / exhaust), kept unmerged */
  slots: Map<string, Parts>;
}

const _designs = new Map<number, Design>();

/** Seat, legs and steering column (static). The upper body is a separate animated rig (driverModel.ts). */
function addDriver(P: Parts, sz: number, hipY: number, wheelZ: number, wheelY: number): { hip: V3; wheel: V3 } {
  sz += 0.1; // sit forward so the helmet clears the roll hoop / airbox
  const seat = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, -0.02),
      new THREE.Vector2(0.19, 0.0),
      new THREE.Vector2(0.22, 0.2),
      new THREE.Vector2(0.21, 0.42),
      new THREE.Vector2(0.18, 0.46),
    ],
    8,
    Math.PI * 0.5,
    Math.PI,
  );
  P.add('carbon', seat, [0, hipY - 0.03, sz - 0.08], [-0.3, 0, 0]);
  // padded shoulder bolsters + headrest pad behind the driver (frames the shoulders from the chase cam)
  for (const s of [-1, 1]) P.add('carbon', new THREE.BoxGeometry(0.075, 0.22, 0.09), [s * 0.235, hipY + 0.38, sz - 0.27], [-0.3, s * 0.35, 0]);
  P.add('carbon', new THREE.BoxGeometry(0.26, 0.12, 0.06), [0, hipY + 0.42, sz - 0.3], [-0.3, 0, 0]);
  // legs: thighs up to the knees, shins down to the pedals, boots
  const base = swatchUV(SWATCH.base);
  const boot = swatchUV(SWATCH.boot);
  const uvf = (g: THREE.BufferGeometry, uv: [number, number]) => {
    const a = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) a.setXY(i, uv[0], uv[1]);
    return g;
  };
  for (const s of [-1, 1]) {
    const hip: V3 = [s * 0.09, hipY + 0.05, sz + 0.02];
    const knee: V3 = [s * 0.11, hipY + 0.1, sz + 0.42];
    const ankle: V3 = [s * 0.11, hipY + 0.03, sz + 0.72];
    P.add('suit', uvf(limb(hip, knee, 0.064, 6), base));
    P.add('suit', uvf(limb(knee, ankle, 0.05, 6), base));
    P.add('suit', uvf(rbox(0.09, 0.1, 0.2, 0.035), boot), [ankle[0], ankle[1] + 0.01, ankle[2] + 0.05], [-0.5, 0, 0]);
    // boot sole + heel cup, knee pad
    P.add('suit', uvf(rbox(0.096, 0.02, 0.21, 0.008), swatchUV(SWATCH.dark)), [ankle[0], ankle[1] - 0.042, ankle[2] + 0.03], [-0.5, 0, 0]);
    P.add('suit', uvf(rbox(0.07, 0.05, 0.03, 0.012), swatchUV(SWATCH.dark)), [ankle[0], ankle[1] + 0.03, ankle[2] - 0.05], [-0.5, 0, 0]);
    P.add('suit', uvf(new THREE.SphereGeometry(0.05, 7, 5), swatchUV(SWATCH.second)), [knee[0], knee[1] + 0.025, knee[2]], [0, 0, 0], [1, 0.7, 1.1]);
  }
  void wheelY;
  void wheelZ;
  const hipV: V3 = [0, hipY + 0.08, sz - 0.02];
  const wc = new THREE.Vector3(...hipV).add(WHEEL_OFFSET);
  const col = new THREE.Vector3(0, -Math.sin(WHEEL_TILT), Math.cos(WHEEL_TILT));
  const c0 = wc.clone().addScaledVector(col, 0.03);
  const c1 = wc.clone().addScaledVector(col, 0.42);
  P.add('metal', limb([c0.x, c0.y, c0.z], [c1.x, c1.y, c1.z], 0.016, 6));
  return { hip: hipV, wheel: [wc.x, wc.y, wc.z] };
}

function addRollHoop(P: Parts, z: number, top: number, halfW: number, base: number) {
  P.add('metal', tube([
    [-halfW, base, z + 0.06],
    [-halfW * 0.85, top - 0.12, z],
    [0, top, z - 0.02],
    [halfW * 0.85, top - 0.12, z],
    [halfW, base, z + 0.06],
  ], 0.022, 11, 5));
}

/** Small exposed single-cylinder engine with finned barrel; returns exhaust header start. */
function addEngine(P: Parts, x: number, y: number, z: number): V3 {
  P.add('alu', rbox(0.26, 0.16, 0.24, 0.035), [x, y, z]);
  const fins: THREE.Vector2[] = [];
  for (let k = 0; k <= 4; k++) {
    const yy = k * 0.04;
    fins.push(new THREE.Vector2(0.06, yy), new THREE.Vector2(0.095, yy + 0.004), new THREE.Vector2(0.095, yy + 0.012), new THREE.Vector2(0.06, yy + 0.016));
  }
  P.add('alu', new THREE.LatheGeometry(fins, 8), [x, y + 0.06, z + 0.01], [-0.35, 0, 0]);
  // red crinkle head cover
  P.add('accent', rbox(0.2, 0.05, 0.2, 0.02), [x, y + 0.26, z - 0.06], [-0.35, 0, 0]);
  // intake trumpet
  P.add('chrome', new THREE.LatheGeometry([new THREE.Vector2(0.03, 0), new THREE.Vector2(0.032, 0.06), new THREE.Vector2(0.05, 0.09), new THREE.Vector2(0.056, 0.095)], 12), [x + 0.1, y + 0.18, z + 0.0], [0, 0, -1.1]);
  return [x - 0.02, y + 0.17, z + 0.08];
}

function addExhaust(P: Parts, pts: V3[], r: number, tipLen = 0.1): { pos: V3; dir: V3 } {
  P.add('chrome', tube(pts, r, 10, 6));
  const a = new THREE.Vector3(...pts[pts.length - 2]);
  const b = new THREE.Vector3(...pts[pts.length - 1]);
  const dir = b.clone().sub(a).normalize();
  // flared tip (lathe along Y -> rotate to dir)
  const tip = new THREE.LatheGeometry(
    [new THREE.Vector2(r * 1.05, 0), new THREE.Vector2(r * 1.35, tipLen * 0.3), new THREE.Vector2(r * 1.45, tipLen), new THREE.Vector2(r * 1.15, tipLen * 1.02), new THREE.Vector2(r * 1.05, tipLen * 0.6)],
    14,
  );
  tip.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  tip.translate(b.x, b.y, b.z);
  P.add('chrome', tip);
  const glow = new THREE.CircleGeometry(r * 1.1, 12);
  glow.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir));
  const gp = b.clone().addScaledVector(dir, tipLen * 0.55);
  glow.translate(gp.x, gp.y, gp.z);
  P.add('boost', glow);
  const end = b.clone().addScaledVector(dir, tipLen);
  return { pos: [end.x, end.y, end.z], dir: [dir.x, dir.y, dir.z] };
}

/** Rear wing assembly: main plane + flap + endplates. */
function addRearWing(P: Parts, y: number, z: number, span: number, chord: number, plateH: number, aoa = 0.12, plateRole: Role = 'paint') {
  P.add('carbon', airfoil(chord, 0.035, span), [0, y, z], [aoa, 0, 0]);
  P.add('carbon', airfoil(chord * 0.55, 0.022, span), [0, y + 0.06, z - chord * 0.82], [aoa + 0.45, 0, 0]);
  // gurney strip in pop colour
  P.add('accent', rbox(span, 0.018, 0.012, 0.004), [0, y + 0.13, z - chord * 0.82 - chord * 0.5]);
  const ep = sidePlate(
    [
      [z + 0.05, y - plateH * 0.5],
      [z + 0.07, y + plateH * 0.25],
      [z - chord * 0.2, y + plateH * 0.42],
      [z - chord * 1.3, y + plateH * 0.48],
      [z - chord * 1.38, y - plateH * 0.1],
      [z - chord * 0.75, y - plateH * 0.55],
    ],
    0.014,
    0.006,
  );
  P.addSym(plateRole, ep, [span / 2 + 0.008, 0, 0]);
}

function addLedStrip(P: Parts, role: Role, pts: V3[], r = 0.0055) {
  P.add(role, tube(pts, r, 8, 4));
}

// ---------------------------------------------------------------- bodies 3-5

type BodyOut = { wheels: WheelDef[]; layout: LiveryLayout; driver: { hip: V3; wheel: V3 } };

/** Open n-sided strut between two points (suspension links, frame tubes). */
function strut(a: V3, b: V3, r: number, radial = 5) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(r, r, d.length(), radial, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  const m = A.add(B).multiplyScalar(0.5);
  g.translate(m.x, m.y, m.z);
  return g;
}

/** BULWARK: low, wide armoured slab with a dozer blade, flat armour fenders and track-style skirts. */
function buildBulwark(P: Parts, exhausts: { pos: V3; dir: V3 }[]): BodyOut {
  const wheels: WheelDef[] = [
    { x: 0.6, z: 0.68, r: 0.2, w: 0.26 },
    { x: 0.62, z: -0.6, r: 0.245, w: 0.34 },
  ];
  addSuspension(P, wheels, 0.3, 0.32);
  P.add('livery', loft([
    { z: -0.98, w: 0.3, cy: 0.3, ht: 0.08, hb: 0.14, p: 5 },
    { z: -0.7, w: 0.37, cy: 0.32, ht: 0.11, hb: 0.18, p: 6 },
    { z: -0.2, w: 0.38, cy: 0.3, ht: 0.09, hb: 0.18, p: 6 },
    { z: 0.3, w: 0.38, cy: 0.3, ht: 0.1, hb: 0.18, p: 6 },
    { z: 0.75, w: 0.34, cy: 0.27, ht: 0.08, hb: 0.15, p: 5.5 },
    { z: 1.02, w: 0.3, cy: 0.22, ht: 0.04, hb: 0.1, p: 5 },
  ], 16, 3, [0, 0, 1024, 512], true, true));
  const pod = (s: number): Station[] => [
    { z: -0.32, w: 0.06, cy: 0.2, ht: 0.06, hb: 0.08, p: 5, cx: s * 0.54 },
    { z: -0.2, w: 0.11, cy: 0.23, ht: 0.11, hb: 0.12, p: 6, cx: s * 0.56 },
    { z: 0.28, w: 0.11, cy: 0.23, ht: 0.11, hb: 0.12, p: 6, cx: s * 0.56 },
    { z: 0.42, w: 0.07, cy: 0.21, ht: 0.07, hb: 0.09, p: 5, cx: s * 0.55 },
  ];
  P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, true));
  // armour bolts along the side slabs
  const bolt = new THREE.CylinderGeometry(0.014, 0.014, 0.012, 6);
  bolt.rotateZ(Math.PI / 2);
  for (let k = 0; k < 5; k++) P.addSym('metal', bolt, [0.672, 0.3, -0.16 + k * 0.1]);
  // flat armour fenders + track-style skirts on the rear wheels
  P.addSym('paint', rbox(0.44, 0.035, 0.64, 0.012), [0.62, 0.53, -0.6]);
  P.addSym('paint', sidePlate([[-0.92, 0.53], [-0.28, 0.53], [-0.33, 0.4], [-0.87, 0.4]], 0.022), [0.82, 0, 0]);
  P.addSym('black', rbox(0.02, 0.022, 0.5, 0.006), [0.835, 0.42, -0.6]);
  P.addSym('paint', rbox(0.38, 0.03, 0.5, 0.012), [0.6, 0.445, 0.68]);
  P.add('carbon', topPlate([[-0.5, -0.9], [0.5, -0.9], [0.52, 0.5], [0.36, 1.0], [-0.36, 1.0], [-0.52, 0.5]], 0.03), [0, 0.11, 0]);
  P.begin('nose');
  // dozer blade with hazard lip and push arms
  P.add('carbon', sidePlate([[1.06, 0.07], [1.2, 0.08], [1.25, 0.2], [1.21, 0.36], [1.15, 0.385], [1.16, 0.34], [1.18, 0.2], [1.13, 0.11], [1.06, 0.11]], 1.34));
  P.add('pop', rbox(1.36, 0.026, 0.05, 0.008), [0, 0.392, 1.172]);
  for (const x of [-0.56, 0.56]) P.add('pop', rbox(0.05, 0.2, 0.012, 0.004), [x, 0.22, 1.222], [-0.25, 0, x > 0 ? -0.5 : 0.5]);
  P.end();
  for (const s of [-1, 1]) {
    P.begin('nose');
    P.add('black', tube([[s * 0.26, 0.2, 0.82], [s * 0.3, 0.17, 0.98], [s * 0.32, 0.16, 1.12]], 0.026, 6, 5));
    for (const x of [0.16, 0.34]) P.add('head', rbox(0.1, 0.026, 0.02, 0.008), [s * x, 0.3, 1.238], [-0.35, 0, 0]);
    P.end();
    // fender brackets
    P.add('black', strut([s * 0.3, 0.3, 0.68], [s * 0.5, 0.43, 0.68], 0.016));
    P.add('black', strut([s * 0.36, 0.36, -0.6], [s * 0.5, 0.52, -0.6], 0.018));
    addLedStrip(P, 'head', [[s * 0.3, 0.29, 0.98], [s * 0.34, 0.34, 0.74], [s * 0.36, 0.38, 0.5]]);
  }
  // driver, cockpit ring, low hoop
  const driver = addDriver(P, -0.22, 0.22, 0.24, 0.58);
  P.add('carbon', tube([[0, 0.42, 0.28], [0.26, 0.41, 0.08], [0.26, 0.41, -0.2], [0, 0.45, -0.36], [-0.26, 0.41, -0.2], [-0.26, 0.41, 0.08]], 0.03, 15, 5, true));
  addRollHoop(P, -0.5, 0.96, 0.28, 0.4);
  // armoured engine deck with louvres, ducktail wing
  P.add('paint', loft([
    { z: -1.0, w: 0.3, cy: 0.42, ht: 0.05, hb: 0.06, p: 5 },
    { z: -0.84, w: 0.35, cy: 0.45, ht: 0.07, hb: 0.08, p: 6 },
    { z: -0.56, w: 0.35, cy: 0.45, ht: 0.07, hb: 0.08, p: 6 },
    { z: -0.5, w: 0.3, cy: 0.43, ht: 0.04, hb: 0.06, p: 5 },
  ], 16, 3, [0, 0, 1, 1], true, true));
  for (let k = 0; k < 4; k++) P.add('intake', rbox(0.42, 0.012, 0.03, 0.005), [0, 0.523, -0.62 - k * 0.07]);
  P.begin('wing');
  addRearWing(P, 0.66, -0.82, 1.2, 0.22, 0.2, 0.08, 'black');
  for (const s of [-1, 1]) P.add('metal', sidePlate([[-0.72, 0.5], [-0.76, 0.68], [-0.84, 0.68], [-0.84, 0.5]], 0.022), [s * 0.26, 0, 0]);
  P.end();
  P.begin('exhaust');
  for (const s of [-1, 1]) {
    exhausts.push(addExhaust(P, [[s * 0.18, 0.36, -0.82], [s * 0.2, 0.32, -0.96], [s * 0.22, 0.3, -1.06], [s * 0.23, 0.3, -1.1]], 0.034, 0.08));
  }
  P.end();
  P.add('black', tube([[-0.42, 0.2, -0.9], [-0.36, 0.22, -1.04], [0.36, 0.22, -1.04], [0.42, 0.2, -0.9]], 0.03, 11, 5));
  P.add('brake', rbox(0.5, 0.022, 0.02, 0.008), [0, 0.45, -1.005]);
  return { wheels, driver, layout: { tubLen: 2.0, tubPerim: 2.0, noseZ: 0.86, podLen: 0.74, podPerim: 0.9 } };
}

/** BOUNDER: raised long-travel buggy: painted tube cage, A-arm suspension with coilovers, spare wheel, light bar. */
function buildBounder(P: Parts, exhausts: { pos: V3; dir: V3 }[]): BodyOut {
  const wheels: WheelDef[] = [
    { x: 0.64, z: 0.7, r: 0.25, w: 0.22 },
    { x: 0.66, z: -0.62, r: 0.28, w: 0.28 },
  ];
  P.add('livery', loft([
    { z: -0.7, w: 0.16, cy: 0.4, ht: 0.08, hb: 0.12, p: 3 },
    { z: -0.45, w: 0.22, cy: 0.42, ht: 0.12, hb: 0.16, p: 3.2 },
    { z: -0.1, w: 0.24, cy: 0.4, ht: 0.08, hb: 0.15, p: 3.4 },
    { z: 0.3, w: 0.23, cy: 0.41, ht: 0.1, hb: 0.15, p: 3.2 },
    { z: 0.7, w: 0.17, cy: 0.4, ht: 0.08, hb: 0.12, p: 3 },
    { z: 0.98, w: 0.09, cy: 0.37, ht: 0.04, hb: 0.06, p: 2.6 },
  ], 16, 3, [0, 0, 1024, 512], true, true));
  const pod = (s: number): Station[] => [
    { z: -0.3, w: 0.05, cy: 0.44, ht: 0.06, hb: 0.06, p: 4, cx: s * 0.3 },
    { z: -0.2, w: 0.08, cy: 0.45, ht: 0.1, hb: 0.1, p: 4.5, cx: s * 0.32 },
    { z: 0.2, w: 0.08, cy: 0.45, ht: 0.1, hb: 0.1, p: 4.5, cx: s * 0.32 },
    { z: 0.3, w: 0.05, cy: 0.44, ht: 0.06, hb: 0.06, p: 4, cx: s * 0.31 },
  ];
  P.add('livery', loft(pod(1), 10, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 10, 3, [0, 768, 1024, 1024], true, true));
  // skid plate + floor
  P.add('alu', rbox(0.34, 0.02, 0.44, 0.008), [0, 0.3, 0.86], [-0.4, 0, 0]);
  P.add('carbon', topPlate([[-0.24, -0.75], [0.24, -0.75], [0.26, 0.7], [-0.26, 0.7]], 0.025), [0, 0.26, 0]);
  // suspension: twin A-arms, upright, coilover at each corner
  for (const [wd, front] of [[wheels[0], true], [wheels[1], false]] as const) {
    for (const s of [-1, 1]) {
      const hx = s * (wd.x + TRACK_WIDEN - wd.w / 2 - 0.02);
      const y = wd.r;
      const z = wd.z;
      const ix = s * 0.2;
      for (const dz of [-0.13, 0.13]) {
        P.add('metal', strut([ix, y + 0.1, z + dz], [hx, y + 0.07, z], 0.014));
        P.add('metal', strut([ix, y - 0.07, z + dz], [hx, y - 0.06, z], 0.016));
      }
      P.add('alu', rbox(0.03, 0.18, 0.06, 0.01), [hx, y, z]);
      const lo: V3 = [s * (wd.x + TRACK_WIDEN - wd.w / 2 - 0.12), y - 0.05, z];
      const hi: V3 = [s * 0.27, y + 0.4, z + (front ? -0.06 : 0.06)];
      P.add('chrome', strut(lo, hi, 0.013, 6));
      const mid = (t: number): V3 => [lo[0] + (hi[0] - lo[0]) * t, lo[1] + (hi[1] - lo[1]) * t, lo[2] + (hi[2] - lo[2]) * t];
      P.add('pop', limb(mid(0.32), mid(0.78), 0.03, 6));
    }
  }
  P.begin('nose');
  // bumper + lamps
  P.add('black', tube([[-0.3, 0.32, 0.92], [-0.26, 0.38, 1.1], [0, 0.4, 1.15], [0.26, 0.38, 1.1], [0.3, 0.32, 0.92]], 0.026, 12, 5));
  for (const s of [-1, 1]) {
    P.add('black', new THREE.CylinderGeometry(0.045, 0.04, 0.05, 10), [s * 0.17, 0.46, 1.04], [Math.PI / 2, 0, 0]);
    P.add('head', new THREE.CircleGeometry(0.038, 10), [s * 0.17, 0.46, 1.066]);
  }
  P.end();
  // driver
  const driver = addDriver(P, -0.2, 0.34, 0.24, 0.7);
  // painted tube cage: main hoop, front hoop, roof rails, rear stays
  P.add('paint', tube([[-0.3, 0.46, -0.38], [-0.28, 1.08, -0.42], [0, 1.18, -0.44], [0.28, 1.08, -0.42], [0.3, 0.46, -0.38]], 0.024, 12, 6));
  P.add('paint', tube([[-0.28, 0.46, 0.55], [-0.27, 0.96, 0.3], [0, 1.03, 0.27], [0.27, 0.96, 0.3], [0.28, 0.46, 0.55]], 0.022, 12, 6));
  for (const s of [-1, 1]) {
    P.add('paint', tube([[s * 0.28, 1.08, -0.42], [s * 0.275, 1.06, -0.06], [s * 0.27, 0.97, 0.29]], 0.022, 6, 6));
    P.add('paint', tube([[s * 0.28, 1.0, -0.43], [s * 0.3, 0.66, -0.82], [s * 0.3, 0.44, -0.96]], 0.02, 6, 6));
  }
  P.add('paint', strut([-0.29, 0.62, -0.4], [0.29, 0.62, -0.4], 0.018, 6));
  // roof light bar
  P.add('black', rbox(0.5, 0.05, 0.05, 0.012), [0, 1.06, 0.26]);
  for (const x of [-0.18, -0.06, 0.06, 0.18]) P.add('head', new THREE.CircleGeometry(0.019, 8), [x, 1.06, 0.287]);
  // exposed engine, up-swept stack, spare wheel, mud flaps
  const hdr = addEngine(P, 0, 0.42, -0.7);
  P.begin('exhaust');
  exhausts.push(addExhaust(P, [hdr, [0.2, 0.62, -0.84], [0.3, 0.8, -0.92], [0.32, 0.92, -0.95]], 0.03, 0.09));
  P.end();
  P.add('rubber', new THREE.TorusGeometry(0.17, 0.065, 6, 14), [0, 0.62, -1.02]);
  P.add('alu', new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10), [0, 0.62, -1.02], [Math.PI / 2, 0, 0]);
  P.add('black', strut([-0.3, 0.62, -0.96], [0.3, 0.62, -0.96], 0.018, 5));
  for (const s of [-1, 1]) {
    P.add('rubber', rbox(0.26, 0.2, 0.012, 0.004), [s * 0.66, 0.18, -0.95]);
    P.add('brake', rbox(0.06, 0.05, 0.02, 0.008), [s * 0.3, 0.5, -0.975]);
  }
  return { wheels, driver, layout: { tubLen: 1.68, tubPerim: 1.2, noseZ: 0.82, podLen: 0.6, podPerim: 0.62 } };
}

/** COMET: retro-futurist cruiser; teardrop tub between two full wheel pontoons, tail fins, jet nozzle, hover glow. */
function buildComet(P: Parts, exhausts: { pos: V3; dir: V3 }[]): BodyOut {
  const wheels: WheelDef[] = [
    { x: 0.56, z: 0.72, r: 0.18, w: 0.16 },
    { x: 0.58, z: -0.62, r: 0.21, w: 0.2 },
  ];
  addMirrors(P, 0.33, 0.55, 0.28, [0.22, 0.45]);
  P.add('livery', loft([
    { z: -1.0, w: 0.07, cy: 0.38, ht: 0.06, hb: 0.06, p: 2.2 },
    { z: -0.78, w: 0.2, cy: 0.4, ht: 0.16, hb: 0.16, p: 2.4 },
    { z: -0.4, w: 0.27, cy: 0.38, ht: 0.17, hb: 0.2, p: 2.6 },
    { z: -0.05, w: 0.28, cy: 0.34, ht: 0.08, hb: 0.19, p: 2.6 },
    { z: 0.35, w: 0.26, cy: 0.34, ht: 0.12, hb: 0.19, p: 2.5 },
    { z: 0.8, w: 0.18, cy: 0.31, ht: 0.1, hb: 0.16, p: 2.3 },
    { z: 1.12, w: 0.05, cy: 0.27, ht: 0.04, hb: 0.05, p: 2 },
  ], 18, 3, [0, 0, 1024, 512], true, true));
  const pod = (s: number): Station[] => [
    { z: -0.98, w: 0.04, cy: 0.27, ht: 0.05, hb: 0.05, p: 2.2, cx: s * 0.58 },
    { z: -0.84, w: 0.15, cy: 0.25, ht: 0.22, hb: 0.13, p: 2.5, cx: s * 0.58 },
    { z: -0.4, w: 0.16, cy: 0.24, ht: 0.26, hb: 0.12, p: 2.5, cx: s * 0.58 },
    { z: 0.1, w: 0.15, cy: 0.22, ht: 0.17, hb: 0.1, p: 2.5, cx: s * 0.575 },
    { z: 0.6, w: 0.17, cy: 0.21, ht: 0.22, hb: 0.09, p: 2.5, cx: s * 0.565 },
    { z: 0.98, w: 0.12, cy: 0.2, ht: 0.13, hb: 0.08, p: 2.4, cx: s * 0.56 },
    { z: 1.12, w: 0.03, cy: 0.2, ht: 0.03, hb: 0.03, p: 2, cx: s * 0.56 },
  ];
  P.add('livery', loft(pod(1), 14, 3, [0, 512, 1024, 768], true, true));
  P.add('livery', loft(pod(-1), 14, 3, [0, 768, 1024, 1024], true, true));
  P.add('carbon', topPlate([[-0.2, -0.6], [0.2, -0.6], [0.2, 0.8], [-0.2, 0.8]], 0.02), [0, 0.15, 0]);
  for (const s of [-1, 1]) {
    // swept pylons joining pontoons to the tub
    for (const z of [0.42, -0.2]) P.add('paint', airfoil(0.32, 0.04, 0.34), [s * 0.4, 0.3, z], [0.05, 0, 0]);
    // chrome spear, round head lamps, hover glow strip
    P.add('chrome', tube([[s * 0.735, 0.27, -0.72], [s * 0.745, 0.25, -0.1], [s * 0.725, 0.24, 0.62]], 0.008, 10, 4));
    P.add('chrome', new THREE.TorusGeometry(0.042, 0.009, 4, 12), [s * 0.56, 0.22, 1.066]);
    P.add('head', new THREE.CircleGeometry(0.04, 12), [s * 0.56, 0.22, 1.07]);
    addLedStrip(P, 'head', [[s * 0.68, 0.135, -0.72], [s * 0.7, 0.125, -0.1], [s * 0.68, 0.125, 0.7]]);
    // swept tail fin + rocket tail lamps
    P.add('paint', sidePlate([[-0.42, 0.44], [-0.88, 0.8], [-0.98, 0.8], [-0.94, 0.36]], 0.02), [s * 0.6, 0, 0]);
    P.add('chrome', new THREE.CylinderGeometry(0.05, 0.045, 0.07, 12, 1, true), [s * 0.58, 0.27, -1.0], [Math.PI / 2, 0, 0]);
    P.add('brake', new THREE.CircleGeometry(0.044, 12), [s * 0.58, 0.27, -1.03], [0, Math.PI, 0]);
  }
  // cockpit: chrome ring + tinted wraparound screen, dorsal fin
  const driver = addDriver(P, -0.24, 0.22, 0.22, 0.58);
  P.add('chrome', tube([[0, 0.44, 0.34], [0.26, 0.43, 0.1], [0.26, 0.43, -0.2], [0, 0.5, -0.36], [-0.26, 0.43, -0.2], [-0.26, 0.43, 0.1]], 0.018, 15, 5, true));
  P.add('visor', new THREE.CylinderGeometry(0.29, 0.31, 0.1, 16, 1, true, -1.35, 2.7), [0, 0.49, 0.04], [-0.3, 0, 0]);
  P.add('chrome', new THREE.TorusGeometry(0.29, 0.007, 4, 16, 2.7), [0, 0.54, 0.025], [Math.PI / 2 - 0.3, 0, Math.PI / 2 + 1.35]);
  P.add('paint', sidePlate([[-0.38, 0.54], [-0.84, 0.74], [-0.9, 0.72], [-0.82, 0.5]], 0.018));
  // jet nozzle
  P.begin('exhaust');
  exhausts.push(addExhaust(P, [[0, 0.38, -0.82], [0, 0.38, -0.94], [0, 0.38, -1.02], [0, 0.38, -1.06]], 0.06, 0.12));
  P.end();
  return { wheels, driver, layout: { tubLen: 2.12, tubPerim: 1.55, noseZ: 0.84, podLen: 2.1, podPerim: 1.0 } };
}


/** Double wishbones + pushrod + upright at each corner, from the chassis rail (x = inner) out to the hub. */
function addSuspension(P: Parts, wheels: WheelDef[], innerF: number, innerR: number) {
  wheels.forEach((wd, i) => {
    const inner = i === 0 ? innerF : innerR;
    for (const s of [-1, 1]) {
      const hx = s * (wd.x + TRACK_WIDEN - wd.w / 2 - 0.03);
      const y = wd.r;
      const z = wd.z;
      for (const dz of [-0.11, 0.11]) {
        P.add('metal', strut([s * inner, y + 0.06, z + dz], [hx, y + 0.07, z], 0.011));
        P.add('metal', strut([s * inner, y - 0.08, z + dz * 1.2], [hx, y - 0.07, z], 0.012));
      }
      // pushrod from the lower wishbone to a rocker on the chassis
      P.add('metal', strut([hx - s * 0.05, y - 0.06, z], [s * (inner + 0.02), y + 0.16, z], 0.009));
      P.add('alu', new THREE.BoxGeometry(0.026, 0.17, 0.05), [hx, y, z]);
    }
  });
}

/** Small aero mirror on a stalk (paint housing, chrome glass facing back). */
function addMirrors(P: Parts, x: number, y: number, z: number, base: [number, number]) {
  for (const s of [-1, 1]) {
    P.add('black', strut([s * base[0], base[1], z + 0.02], [s * (x - 0.03), y - 0.01, z], 0.008, 4));
    P.add('paint', rbox(0.1, 0.05, 0.045, 0.016), [s * x, y, z]);
    P.add('chrome', new THREE.BoxGeometry(0.084, 0.036, 0.004), [s * x, y, z - 0.024]);
  }
}

const EXTRA_BODIES: Record<number, (P: Parts, exhausts: { pos: V3; dir: V3 }[]) => BodyOut> = {
  3: buildBulwark,
  4: buildBounder,
  5: buildComet,
};

/** Shop kart bodies (src/game/bodies/) get kartModel's part helpers handed in, so they never import this module. */
const SHOP_KIT: BodyKit = { addDriver, addRollHoop, addEngine, addExhaust, addRearWing, addSuspension, addMirrors, strut, TRACK_WIDEN: 0.03 };
function shopBodyBuilder(bodyIdx: number) {
  const b = SHOP_BODY_BUILDERS[BODIES[bodyIdx]?.id ?? ''];
  return b ? (P: Parts, ex: { pos: V3; dir: V3 }[]) => b(P, ex, SHOP_KIT) : undefined;
}

function buildDesign(bodyIdx: number): Design {
  const P = new Parts();
  let wheels: WheelDef[];
  const exhausts: { pos: V3; dir: V3 }[] = [];
  let layout: LiveryLayout;
  let driver!: { hip: V3; wheel: V3 };

  const extra = EXTRA_BODIES[bodyIdx] ?? shopBodyBuilder(bodyIdx);
  if (extra) {
    ({ wheels, layout, driver } = extra(P, exhausts));
  } else if (bodyIdx === 1) {
    // ============================== BRUTE: wide armoured heavy hitter
    wheels = [
      { x: 0.57, z: 0.68, r: 0.215, w: 0.24 },
      { x: 0.58, z: -0.6, r: 0.265, w: 0.32 },
    ];
    addSuspension(P, wheels, 0.22, 0.28);
    const tub: Station[] = [
      { z: -0.66, w: 0.26, cy: 0.33, ht: 0.12, hb: 0.2, p: 4 },
      { z: -0.4, w: 0.3, cy: 0.35, ht: 0.16, hb: 0.22, p: 4.5 },
      { z: -0.1, w: 0.31, cy: 0.32, ht: 0.11, hb: 0.2, p: 4.5 },
      { z: 0.3, w: 0.3, cy: 0.33, ht: 0.15, hb: 0.21, p: 4.2 },
      { z: 0.72, w: 0.27, cy: 0.33, ht: 0.14, hb: 0.2, p: 4 },
      { z: 1.0, w: 0.2, cy: 0.3, ht: 0.08, hb: 0.16, p: 3.4 },
      { z: 1.06, w: 0.16, cy: 0.28, ht: 0.04, hb: 0.12, p: 3 },
    ];
    P.add('livery', loft(tub, 14, 3, [0, 0, 1024, 512], true, true));
    const pod = (s: number): Station[] => [
      { z: -0.3, w: 0.08, cy: 0.27, ht: 0.07, hb: 0.12, p: 4, cx: s * 0.4 },
      { z: -0.14, w: 0.15, cy: 0.31, ht: 0.15, hb: 0.17, p: 4.5, cx: s * 0.46 },
      { z: 0.2, w: 0.16, cy: 0.32, ht: 0.16, hb: 0.18, p: 4.5, cx: s * 0.47 },
      { z: 0.36, w: 0.15, cy: 0.32, ht: 0.15, hb: 0.17, p: 4.5, cx: s * 0.47 },
    ];
    P.add('livery', loft(pod(1), 10, 3, [0, 512, 1024, 768], true, false));
    P.add('livery', loft(pod(-1), 10, 3, [0, 768, 1024, 1024], true, false));
    for (const s of [-1, 1]) {
      // intake grille + armoured lip
      P.add('intake', new THREE.CircleGeometry(1, 20), [s * 0.47, 0.32, 0.33], [0, 0, 0], [0.13, 0.13, 1]);
      P.add('metal', tube([
        [s * 0.47 + 0.15, 0.32, 0.37],
        [s * 0.47, 0.48, 0.37],
        [s * 0.47 - 0.15, 0.32, 0.37],
        [s * 0.47, 0.16, 0.37],
      ], 0.02, 13, 5, true));
      for (let k = -1; k <= 1; k++) P.add('metal', new THREE.BoxGeometry(0.24, 0.014, 0.02), [s * 0.47, 0.32 + k * 0.06, 0.35]);
    }
    // fenders over all four wheels
    const fender = (R: number, w: number) => {
      const sh = new THREE.Shape();
      sh.absarc(0, 0, R + 0.07, 0.12, Math.PI - 0.25, false);
      sh.absarc(0, 0, R + 0.035, Math.PI - 0.25, 0.12, true);
      const g = new THREE.ExtrudeGeometry(sh, { depth: w, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1, curveSegments: 5 });
      g.translate(0, 0, -w / 2);
      g.rotateY(Math.PI / 2);
      return g;
    };
    P.addSym('paint', fender(0.265, 0.36), [0.58, 0.265, -0.6]);
    P.addSym('paint', fender(0.215, 0.28), [0.57, 0.215, 0.68], [0, Math.PI, 0]);
    // floor
    P.add('carbon', topPlate([[-0.46, -0.85], [0.46, -0.85], [0.48, 0.55], [0.3, 1.05], [-0.3, 1.05], [-0.48, 0.55]], 0.035), [0, 0.12, 0]);
    P.begin('nose');
    // bull bar
    P.add('black', tube([[-0.55, 0.2, 0.95], [-0.5, 0.22, 1.14], [0, 0.24, 1.22], [0.5, 0.22, 1.14], [0.55, 0.2, 0.95]], 0.034, 10, 5));
    P.add('black', tube([[-0.36, 0.22, 1.17], [-0.3, 0.48, 1.08], [0, 0.52, 1.06], [0.3, 0.48, 1.08], [0.36, 0.22, 1.17]], 0.028, 10, 5));
    for (const s of [-1, 1]) {
      P.add('black', tube([[s * 0.2, 0.24, 1.2], [s * 0.2, 0.36, 1.14], [s * 0.18, 0.5, 1.07]], 0.022, 8, 5));
      P.add('black', tube([[s * 0.3, 0.2, 0.9], [s * 0.34, 0.22, 1.05], [s * 0.36, 0.22, 1.16]], 0.024, 8, 5));
    }
    P.add('metal', rbox(0.5, 0.08, 0.05, 0.02), [0, 0.3, 1.19]); // push plate
    // headlights: twin LED bars on the push plate
    for (const s of [-1, 1]) P.add('head', rbox(0.14, 0.022, 0.02, 0.008), [s * 0.13, 0.31, 1.215]);
    P.end();
    // nose roof armour scoop
    P.add('carbon', sidePlate([[0.45, 0.47], [0.95, 0.42], [0.95, 0.38], [0.45, 0.4]], 0.32, 0.02));
    // driver
    driver = addDriver(P, -0.22, 0.26, 0.24, 0.62);
    // cockpit surround
    P.add('carbon', tube([[0, 0.45, 0.32], [0.26, 0.45, 0.12], [0.26, 0.45, -0.2], [0, 0.48, -0.34], [-0.26, 0.45, -0.2], [-0.26, 0.45, 0.12]], 0.03, 15, 5, true));
    // roll cage
    addRollHoop(P, -0.42, 1.12, 0.3, 0.44);
    addRollHoop(P, 0.36, 0.85, 0.32, 0.44);
    for (const s of [-1, 1]) P.add('metal', tube([[s * 0.255, 1.0, -0.42], [s * 0.27, 0.86, 0.0], [s * 0.27, 0.76, 0.36]], 0.02, 6, 5));
    // engine + airbox shroud
    const hdr = addEngine(P, 0, 0.44, -0.72);
    // ducktail spoiler wing
    // engine deck
    P.add('livery', loft([
      { z: -0.98, w: 0.24, cy: 0.42, ht: 0.05, hb: 0.08, p: 4 },
      { z: -0.8, w: 0.3, cy: 0.46, ht: 0.07, hb: 0.1, p: 4.5 },
      { z: -0.6, w: 0.32, cy: 0.48, ht: 0.08, hb: 0.1, p: 4.5 },
    ], 16, 3, [0, 0, 120, 60], true, true));
    P.begin('wing');
    addRearWing(P, 0.78, -0.8, 1.14, 0.26, 0.32, 0.1);
    for (const s of [-1, 1]) P.add('metal', sidePlate([[-0.72, 0.5], [-0.78, 0.8], [-0.88, 0.8], [-0.86, 0.5]], 0.025), [s * 0.2, 0, 0]);
    P.end();
    P.begin('exhaust');
    // twin exhaust stacks rising behind the cage
    for (const s of [-1, 1]) {
      exhausts.push(
        addExhaust(P, [[hdr[0] + s * 0.06, hdr[1], hdr[2]], [s * 0.2, 0.58, -0.7], [s * 0.3, 0.74, -0.8], [s * 0.33, 0.88, -0.92], [s * 0.34, 0.92, -0.98]], 0.036, 0.11),
      );
    }
    P.end();
    // rear crash bar + brake LEDs
    P.add('black', tube([[-0.38, 0.22, -0.88], [-0.3, 0.26, -1.02], [0.3, 0.26, -1.02], [0.38, 0.22, -0.88]], 0.03, 11, 5));
    P.add('brake', rbox(0.36, 0.026, 0.02, 0.01), [0, 0.43, -0.985]);
    for (const s of [-1, 1]) addLedStrip(P, 'head', [[s * 0.22, 0.45, 1.0], [s * 0.26, 0.44, 0.86], [s * 0.3, 0.43, 0.7]]);
    layout = { tubLen: 1.72, tubPerim: 1.6, noseZ: 0.88, podLen: 0.66, podPerim: 1.15 };
  } else if (bodyIdx === 2) {
    // ============================== DART: long low arrow with F1 wings
    wheels = [
      { x: 0.56, z: 0.72, r: 0.19, w: 0.2 },
      { x: 0.58, z: -0.62, r: 0.23, w: 0.28 },
    ];
    addSuspension(P, wheels, 0.12, 0.2);
    addMirrors(P, 0.42, 0.49, 0.26, [0.36, 0.4]);
    const tub: Station[] = [
      { z: -0.8, w: 0.12, cy: 0.3, ht: 0.06, hb: 0.12, p: 2.4 },
      { z: -0.5, w: 0.18, cy: 0.33, ht: 0.18, hb: 0.18, p: 2.6 },
      { z: -0.15, w: 0.22, cy: 0.3, ht: 0.09, hb: 0.17, p: 2.8 },
      { z: 0.25, w: 0.2, cy: 0.3, ht: 0.12, hb: 0.17, p: 2.6 },
      { z: 0.7, w: 0.13, cy: 0.29, ht: 0.1, hb: 0.13, p: 2.4 },
      { z: 1.05, w: 0.08, cy: 0.24, ht: 0.06, hb: 0.07, p: 2.2 },
      { z: 1.3, w: 0.015, cy: 0.19, ht: 0.012, hb: 0.012, p: 2 },
    ];
    P.add('livery', loft(tub, 16, 3, [0, 0, 1024, 512], true, false));
    const pod = (s: number): Station[] => [
      { z: -0.36, w: 0.05, cy: 0.27, ht: 0.05, hb: 0.06, p: 2.6, cx: s * 0.3 },
      { z: -0.15, w: 0.1, cy: 0.3, ht: 0.1, hb: 0.08, p: 3, cx: s * 0.36 },
      { z: 0.15, w: 0.12, cy: 0.31, ht: 0.11, hb: 0.08, p: 3, cx: s * 0.39 },
      { z: 0.33, w: 0.11, cy: 0.31, ht: 0.1, hb: 0.07, p: 3, cx: s * 0.4 },
    ];
    P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, false));
    P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, false));
    for (const s of [-1, 1]) {
      P.add('intake', new THREE.CircleGeometry(1, 18), [s * 0.4, 0.315, 0.3], [0, 0, 0], [0.1, 0.09, 1]);
      P.add('carbon', tube([[s * 0.4 + 0.115, 0.31, 0.34], [s * 0.4, 0.42, 0.34], [s * 0.4 - 0.115, 0.31, 0.34], [s * 0.4, 0.235, 0.34]], 0.012, 13, 4, true));
      // bargeboard
      P.add('carbon', sidePlate([[0.5, 0.14], [0.6, 0.34], [0.42, 0.36], [0.36, 0.14]], 0.012), [s * 0.29, 0, 0]);
    }
    // floor with flared edges
    P.add('carbon', topPlate([[-0.4, -0.82], [0.4, -0.82], [0.44, 0.3], [0.2, 0.6], [0.1, 1.0], [-0.1, 1.0], [-0.2, 0.6], [-0.44, 0.3]], 0.03), [0, 0.11, 0]);
    P.begin('nose');
    // F1 front wing: 2 elements + endplates + pylons
    const fwz = 1.24;
    P.add('carbon', airfoil(0.2, 0.022, 1.24), [0, 0.1, fwz], [-0.05, 0, 0]);
    P.add('livery', airfoil(0.13, 0.016, 1.18), [0, 0.15, fwz - 0.15], [0.35, 0, 0]);
    P.add('paint', airfoil(0.09, 0.012, 1.1), [0, 0.2, fwz - 0.24], [0.65, 0, 0]);
    for (const s of [-1, 1]) {
      P.add('paint', sidePlate([[fwz + 0.04, 0.07], [fwz + 0.02, 0.16], [fwz - 0.14, 0.22], [fwz - 0.32, 0.2], [fwz - 0.36, 0.07]], 0.012), [s * 0.63, 0, 0]);
      P.add('carbon', sidePlate([[fwz - 0.02, 0.1], [fwz - 0.06, 0.22], [fwz - 0.2, 0.22], [fwz - 0.16, 0.1]], 0.012), [s * 0.06, 0, 0]);
    }
    P.end();
    for (const s of [-1, 1]) addLedStrip(P, 'head', [[s * 0.03, 0.24, 1.18], [s * 0.08, 0.28, 0.98], [s * 0.12, 0.33, 0.78]]);
    // driver + halo
    driver = addDriver(P, -0.26, 0.22, 0.2, 0.56);
    P.add('carbon', tube([[0, 0.42, 0.42], [0, 0.82, 0.24], [0.22, 0.87, 0.02], [0.3, 0.68, -0.22], [0.3, 0.42, -0.3]], 0.022, 15, 5));
    P.add('carbon', tube([[0, 0.82, 0.24], [-0.22, 0.87, 0.02], [-0.3, 0.68, -0.22], [-0.3, 0.42, -0.3]], 0.022, 13, 5));
    P.add('carbon', tube([[0, 0.42, 0.24], [0, 0.43, 0.06], [0.2, 0.42, -0.14], [0, 0.48, -0.36], [-0.2, 0.42, -0.14], [0, 0.43, 0.06]], 0.024, 15, 5, true));
    // engine cover with shark fin to the wing
    const cover: Station[] = [
      { z: -0.86, w: 0.06, cy: 0.42, ht: 0.06, hb: 0.06 },
      { z: -0.6, w: 0.12, cy: 0.52, ht: 0.12, hb: 0.12 },
      { z: -0.38, w: 0.14, cy: 0.62, ht: 0.16, hb: 0.16 },
      { z: -0.3, w: 0.12, cy: 0.66, ht: 0.12, hb: 0.12 },
    ];
    P.add('paint', loft(cover, 12, 3, [0, 0, 1, 1], true, false));
    P.add('intake', new THREE.CircleGeometry(1, 16), [0, 0.7, -0.295], [0, 0, 0], [0.08, 0.07, 1]);
    P.add('paint', sidePlate([[-0.36, 0.76], [-0.84, 0.96], [-0.9, 0.96], [-0.86, 0.62], [-0.5, 0.6]], 0.012));
    const hdr = addEngine(P, 0, 0.32, -0.7);
    // tall rear wing on a central swan-neck pylon
    P.begin('wing');
    addRearWing(P, 1.0, -0.82, 1.08, 0.24, 0.3, 0.18, 'carbon');
    for (const s of [-1, 1]) P.add('metal', tube([[s * 0.06, 0.42, -0.74], [s * 0.07, 0.72, -0.74], [s * 0.08, 1.04, -0.84]], 0.014, 8, 4));
    P.end();
    // central exhaust
    P.begin('exhaust');
    exhausts.push(addExhaust(P, [hdr, [0.0, 0.48, -0.86], [0, 0.42, -1.0], [0, 0.41, -1.06]], 0.034, 0.1));
    P.end();
    // diffuser + rain light
    for (const x of [-0.3, -0.12, 0.12, 0.3]) P.add('carbon', sidePlate([[-0.78, 0.11], [-1.02, 0.11], [-1.02, 0.3], [-0.9, 0.26]], 0.012), [x, 0, 0]);
    P.add('brake', rbox(0.12, 0.05, 0.02, 0.01), [0, 0.3, -1.06]);
    P.add('brake', rbox(1.0, 0.014, 0.012, 0.005), [0, 0.92, -0.98]);
    layout = { tubLen: 2.1, tubPerim: 1.05, noseZ: 0.74, podLen: 0.69, podPerim: 0.8 };
  } else {
    // ============================== SPRINT: balanced GT-style pods + mid wing
    wheels = [
      { x: 0.57, z: 0.7, r: 0.2, w: 0.21 },
      { x: 0.6, z: -0.62, r: 0.235, w: 0.28 },
    ];
    addSuspension(P, wheels, 0.18, 0.24);
    addMirrors(P, 0.47, 0.52, 0.28, [0.4, 0.43]);
    const tub: Station[] = [
      { z: -0.72, w: 0.2, cy: 0.3, ht: 0.1, hb: 0.17, p: 3 },
      { z: -0.42, w: 0.25, cy: 0.33, ht: 0.17, hb: 0.2, p: 3 },
      { z: -0.12, w: 0.27, cy: 0.3, ht: 0.1, hb: 0.18, p: 3.2 },
      { z: 0.25, w: 0.25, cy: 0.31, ht: 0.14, hb: 0.19, p: 2.9 },
      { z: 0.62, w: 0.2, cy: 0.31, ht: 0.13, hb: 0.17, p: 2.7 },
      { z: 0.95, w: 0.12, cy: 0.26, ht: 0.08, hb: 0.11, p: 2.5 },
      { z: 1.12, w: 0.03, cy: 0.22, ht: 0.02, hb: 0.04, p: 2.2 },
    ];
    P.add('livery', loft(tub, 16, 3, [0, 0, 1024, 512], true, false));
    const pod = (s: number): Station[] => [
      { z: -0.36, w: 0.05, cy: 0.24, ht: 0.06, hb: 0.08, p: 2.8, cx: s * 0.36 },
      { z: -0.16, w: 0.12, cy: 0.29, ht: 0.13, hb: 0.14, p: 3.2, cx: s * 0.42 },
      { z: 0.15, w: 0.14, cy: 0.3, ht: 0.14, hb: 0.15, p: 3.4, cx: s * 0.44 },
      { z: 0.35, w: 0.13, cy: 0.3, ht: 0.13, hb: 0.14, p: 3.4, cx: s * 0.44 },
    ];
    P.add('livery', loft(pod(1), 12, 3, [0, 512, 1024, 768], true, false));
    P.add('livery', loft(pod(-1), 12, 3, [0, 768, 1024, 1024], true, false));
    for (const s of [-1, 1]) {
      P.add('intake', new THREE.CircleGeometry(1, 20), [s * 0.44, 0.3, 0.32], [0, 0, 0], [0.12, 0.12, 1]);
      P.add('carbon', tube([[s * 0.44 + 0.135, 0.3, 0.36], [s * 0.44, 0.44, 0.36], [s * 0.44 - 0.135, 0.3, 0.36], [s * 0.44, 0.16, 0.36]], 0.014, 13, 4, true));
      // side skirt
      P.add('carbon', sidePlate([[-0.36, 0.1], [0.42, 0.1], [0.46, 0.16], [-0.3, 0.16]], 0.02), [s * 0.52, 0, 0]);
    }
    P.add('carbon', topPlate([[-0.42, -0.8], [0.42, -0.8], [0.44, 0.4], [0.28, 0.9], [-0.28, 0.9], [-0.44, 0.4]], 0.03), [0, 0.11, 0]);
    P.begin('nose');
    // sculpted kart-style front fairing spanning the front wheels
    P.add('paint', loft([
      { z: 0.9, w: 0.36, cy: 0.17, ht: 0.05, hb: 0.06, p: 3.2 },
      { z: 1.0, w: 0.5, cy: 0.17, ht: 0.075, hb: 0.07, p: 3.6 },
      { z: 1.1, w: 0.5, cy: 0.16, ht: 0.06, hb: 0.06, p: 3.6 },
      { z: 1.17, w: 0.42, cy: 0.15, ht: 0.03, hb: 0.05, p: 3 },
    ], 18, 3, [0, 0, 1, 1], true, true));
    P.add('carbon', topPlate([[-0.5, 0.94], [0.5, 0.94], [0.48, 1.16], [0, 1.22], [-0.48, 1.16]], 0.014, 0.005), [0, 0.1, 0]);
    P.end();
    for (const s of [-1, 1]) {
      P.begin('nose');
      P.add('head', rbox(0.16, 0.014, 0.012, 0.005), [s * 0.3, 0.18, 1.19], [0, -s * 0.25, 0]);
      P.end();
      addLedStrip(P, 'head', [[s * 0.07, 0.31, 1.0], [s * 0.15, 0.36, 0.84], [s * 0.21, 0.42, 0.62]]);
    }
    // driver + cockpit surround
    driver = addDriver(P, -0.22, 0.24, 0.24, 0.6);
    P.add('carbon', tube([[0, 0.43, 0.3], [0.24, 0.42, 0.1], [0.24, 0.42, -0.2], [0, 0.47, -0.36], [-0.24, 0.42, -0.2], [-0.24, 0.42, 0.1]], 0.026, 15, 5, true));
    // airbox + roll hoop
    const cover: Station[] = [
      { z: -0.9, w: 0.1, cy: 0.4, ht: 0.06, hb: 0.08 },
      { z: -0.62, w: 0.16, cy: 0.5, ht: 0.14, hb: 0.12, p: 2.8 },
      { z: -0.42, w: 0.17, cy: 0.58, ht: 0.2, hb: 0.16, p: 3 },
      { z: -0.34, w: 0.14, cy: 0.62, ht: 0.16, hb: 0.14, p: 3 },
    ];
    P.add('paint', loft(cover, 12, 3, [0, 0, 1, 1], true, false));
    P.add('intake', new THREE.CircleGeometry(1, 16), [0, 0.67, -0.335], [0, 0, 0], [0.1, 0.09, 1]);
    addRollHoop(P, -0.5, 0.96, 0.27, 0.6);
    const hdr = addEngine(P, 0.2, 0.34, -0.72);
    // mid wing on swan-neck pylons
    P.begin('wing');
    addRearWing(P, 0.82, -0.82, 1.12, 0.26, 0.34, 0.14);
    for (const s of [-1, 1]) P.add('metal', tube([[s * 0.16, 0.4, -0.86], [s * 0.18, 0.7, -0.78], [s * 0.2, 0.88, -0.84]], 0.016, 8, 4));
    P.end();
    // exhaust exits right side under the wing
    P.begin('exhaust');
    exhausts.push(addExhaust(P, [hdr, [0.3, 0.5, -0.82], [0.34, 0.44, -0.96], [0.35, 0.42, -1.02]], 0.035, 0.1));
    P.end();
    // diffuser + brake LED bar
    for (const x of [-0.32, -0.12, 0.12, 0.32]) P.add('carbon', sidePlate([[-0.78, 0.11], [-1.0, 0.11], [-1.0, 0.3], [-0.88, 0.26]], 0.012), [x, 0, 0]);
    P.add('carbon', rbox(0.9, 0.04, 0.03, 0.012), [0, 0.32, -0.99]);
    P.add('brake', rbox(0.6, 0.02, 0.02, 0.008), [0, 0.34, -1.005]);
    layout = { tubLen: 1.84, tubPerim: 1.4, noseZ: 0.82, podLen: 0.71, podPerim: 1.0 };
  }

  const parts = P.merged();
  let tris = 0;
  for (const g of parts.values()) tris += g.attributes.position.count / 3;
  return { parts, wheels, exhausts, layout, driver, tris, slots: P.slots };
}

// ---------------------------------------------------------------- swappable components (wing / nose / exhaust)

/** Per-body mount points for component variants: rear wing z + deck height, nose tip, exhaust outlet. */
const ANCHORS: { wingZ: number; deckY: number; noseZ: number; noseY: number; exZ: number; exY: number }[] = [
  { wingZ: -0.82, deckY: 0.42, noseZ: 1.12, noseY: 0.22, exZ: -0.98, exY: 0.42 }, // sprint
  { wingZ: -0.8, deckY: 0.52, noseZ: 1.06, noseY: 0.28, exZ: -0.96, exY: 0.5 }, // brute
  { wingZ: -0.82, deckY: 0.44, noseZ: 1.28, noseY: 0.19, exZ: -1.0, exY: 0.42 }, // dart
  { wingZ: -0.82, deckY: 0.52, noseZ: 1.02, noseY: 0.22, exZ: -1.0, exY: 0.38 }, // bulwark
  { wingZ: -0.76, deckY: 0.62, noseZ: 0.98, noseY: 0.37, exZ: -0.9, exY: 0.56 }, // bounder
  { wingZ: -0.86, deckY: 0.52, noseZ: 1.12, noseY: 0.27, exZ: -1.0, exY: 0.38 }, // comet
];

function buildWing(V: Parts, id: string, A: (typeof ANCHORS)[number], rear: WheelDef) {
  const span = Math.min(1.2, rear.x * 2 - 0.02);
  const z = A.wingZ;
  const d = A.deckY;
  const pylons = (top: number, x: number) => {
    for (const s of [-1, 1]) P2(V, 'metal', tube([[s * x, d - 0.04, z + 0.02], [s * x, (d + top) / 2, z - 0.04], [s * x, top, z - 0.08]], 0.016, 6, 4));
  };
  if (id === 'ducktail') {
    addRearWing(V, d + 0.14, z - 0.02, span * 0.92, 0.2, 0.14, 0.04, 'carbon');
    for (const s of [-1, 1]) V.add('metal', rbox(0.03, 0.16, 0.08, 0.01), [s * 0.22, d + 0.06, z - 0.08]);
  } else if (id === 'high') {
    addRearWing(V, d + 0.52, z, span, 0.26, 0.34, 0.14, 'paint');
    pylons(d + 0.5, 0.18);
  } else if (id === 'biplane') {
    addRearWing(V, d + 0.3, z, span, 0.22, 0.2, 0.1, 'paint');
    addRearWing(V, d + 0.56, z, span, 0.2, 0.2, 0.16, 'paint');
    // tall shared end plates
    V.addSym('paint', sidePlate([[z + 0.08, d + 0.2], [z + 0.08, d + 0.7], [z - 0.3, d + 0.74], [z - 0.32, d + 0.16]], 0.014, 0.006), [span / 2 + 0.03, 0, 0]);
    pylons(d + 0.28, 0.16);
  } else if (id === 'swan') {
    const y = d + 0.42;
    addRearWing(V, y, z - 0.02, span, 0.26, 0.3, 0.12, 'carbon');
    for (const s of [-1, 1])
      V.add('metal', tube([[s * 0.15, d - 0.02, z + 0.16], [s * 0.155, (d + y) / 2 + 0.06, z + 0.1], [s * 0.16, y + 0.12, z - 0.02], [s * 0.16, y + 0.1, z - 0.1], [s * 0.16, y + 0.05, z - 0.13]], 0.018, 10, 5));
  } else if (id === 'fang') {
    // swept delta on one central blade pylon; twin raked fins at the tips
    const y = d + 0.36;
    const hw = span * 0.46;
    const delta = topPlate([[0, z + 0.08], [hw, z - 0.2], [hw, z - 0.3], [hw * 0.55, z - 0.24], [0, z - 0.14], [-hw * 0.55, z - 0.24], [-hw, z - 0.3], [-hw, z - 0.2]], 0.022, 0.006);
    V.add('carbon', delta, [0, y, 0], [0, 0, 0]);
    V.add('accent', rbox(hw * 1.1, 0.02, 0.012, 0.004), [0, y + 0.012, z - 0.245]);
    V.add('paint', sidePlate([[z + 0.12, d - 0.04], [z + 0.06, y + 0.02], [z - 0.16, y + 0.02], [z - 0.12, d - 0.04]], 0.026, 0.006), [0, 0, 0]);
    V.addSym('paint', sidePlate([[z - 0.16, y - 0.03], [z - 0.24, y + 0.16], [z - 0.33, y + 0.17], [z - 0.32, y - 0.03]], 0.014, 0.005), [hw - 0.01, 0, 0]);
  }
}
/** helper so builders can add without slot routing surprises */
function P2(V: Parts, role: Role, g: THREE.BufferGeometry) {
  V.add(role, g);
}

function buildNose(V: Parts, id: string, A: (typeof ANCHORS)[number], front: WheelDef) {
  const z = A.noseZ;
  const y = A.noseY;
  if (id === 'needle') {
    const cone = new THREE.LatheGeometry(
      [new THREE.Vector2(0.001, 0.42), new THREE.Vector2(0.025, 0.36), new THREE.Vector2(0.055, 0.22), new THREE.Vector2(0.075, 0.08), new THREE.Vector2(0.08, 0)],
      12,
    );
    cone.rotateX(Math.PI / 2);
    V.add('paint', cone, [0, y, z - 0.1], [0, 0, 0], [1, 0.7, 1]);
    for (const s of [-1, 1]) V.add('carbon', airfoil(0.12, 0.014, 0.22), [s * 0.17, y - 0.02, z + 0.12], [0.1, 0, s * 0.12]);
    V.add('head', rbox(0.1, 0.012, 0.01, 0.004), [0, y + 0.045, z + 0.06], [0.2, 0, 0]);
  } else if (id === 'bumper') {
    const fx = front.x + 0.02;
    const endZ = Math.max(z - 0.22, front.z + front.r + 0.07);
    const by = Math.max(0.2, y);
    V.add('black', tube([[-fx, by, endZ], [-fx * 0.82, by, z + 0.06], [0, by + 0.01, z + 0.16], [fx * 0.82, by, z + 0.06], [fx, by, endZ]], 0.042, 14, 6));
    for (const s of [-1, 1]) V.add('metal', tube([[s * 0.2, by - 0.02, z - 0.15], [s * 0.21, by, z + 0.1]], 0.016, 2, 4));
    V.add('pop', new THREE.TorusGeometry(0.03, 0.009, 4, 10), [0, by - 0.035, z + 0.2], [0.2, 0, 0]);
    for (const s of [-1, 1]) V.add('head', rbox(0.12, 0.016, 0.012, 0.005), [s * fx * 0.6, by + 0.045, z + 0.11], [0, -s * 0.35, 0]);
  } else if (id === 'splitter') {
    // wide flat splitter blade under the nose, dive planes at the corners, centre fin
    const fx = Math.min(front.x + 0.04, 0.62);
    const by = Math.max(0.08, y - 0.1);
    const zf = z + 0.14;
    const zb = Math.max(z - 0.3, front.z + front.r * 0.4);
    V.add('carbon', topPlate([[-fx * 0.55, zb], [fx * 0.55, zb], [fx, zb + 0.08], [fx, zf - 0.06], [fx * 0.8, zf], [-fx * 0.8, zf], [-fx, zf - 0.06], [-fx, zb + 0.08]], 0.018, 0.004), [0, by, 0]);
    V.add('pop', rbox(fx * 1.6, 0.012, 0.012, 0.004), [0, by + 0.004, zf + 0.002]);
    V.addSym('paint', sidePlate([[zf - 0.02, by], [zf - 0.03, by + 0.09], [zf - 0.2, by + 0.06], [zf - 0.22, by]], 0.012, 0.004), [fx - 0.01, 0, 0]);
    for (const s of [-1, 1]) V.add('carbon', airfoil(0.1, 0.012, 0.16), [s * (fx - 0.1), by + 0.1, zf - 0.08], [-0.25, 0, s * 0.35]);
    V.add('paint', sidePlate([[zf - 0.03, by], [zf - 0.08, y + 0.02], [zf - 0.3, y + 0.02], [zf - 0.3, by]], 0.014, 0.004), [0, 0, 0]);
  }
}

function buildExhaust(V: Parts, id: string, A: (typeof ANCHORS)[number], rear: WheelDef): { pos: V3; dir: V3 }[] {
  const z = A.exZ;
  const y = A.exY;
  const out: { pos: V3; dir: V3 }[] = [];
  if (id === 'twin') {
    for (const s of [-1, 1]) out.push(addExhaust(V, [[s * 0.1, y + 0.02, z + 0.2], [s * 0.15, y, z + 0.04], [s * 0.18, y - 0.02, z - 0.06], [s * 0.19, y - 0.02, z - 0.1]], 0.032, 0.09));
  } else if (id === 'quad') {
    for (const s of [-1, 1])
      for (const dy of [-0.045, 0.045])
        out.push(addExhaust(V, [[s * 0.06, y + dy * 0.5, z + 0.18], [s * 0.09, y + dy, z + 0.02], [s * 0.1, y + dy, z - 0.06], [s * 0.1, y + dy, z - 0.09]], 0.022, 0.06));
  } else if (id === 'side') {
    const ex = Math.max(0.6, rear.x * 0.98);
    const ez = rear.z + rear.r + 0.1;
    for (const s of [-1, 1])
      out.push(addExhaust(V, [[s * 0.16, 0.3, ez - 0.12], [s * 0.34, 0.27, ez - 0.04], [s * (ex - 0.06), 0.25, ez + 0.02], [s * (ex + 0.04), 0.25, ez + 0.04]], 0.036, 0.1));
  } else if (id === 'stacks') {
    const sz = A.wingZ + 0.3;
    for (const s of [-1, 1])
      out.push(addExhaust(V, [[s * 0.12, y - 0.06, sz], [s * 0.26, y + 0.02, sz - 0.02], [s * 0.29, y + 0.4, sz - 0.04], [s * 0.29, y + 0.5, sz - 0.05]], 0.032, 0.1));
  }
  return out;
}

/** Bakes a cheap ambient-occlusion term into vertex colours: ground contact, undersides, wheel wells, cockpit tub. */
function bakeAO(g: THREE.BufferGeometry, D: Design) {
  if (g.attributes.color) return;
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const sm = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const hip = D.driver.hip;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const ny = n ? n.getY(i) : 0;
    let ao = 0.62 + 0.38 * sm(0.04, 0.34, y);
    if (ny < -0.2) ao *= 1 - 0.35 * Math.min(1, (-ny - 0.2) * 2);
    for (const w of D.wheels)
      for (const sx of [-1, 1]) {
        const d = Math.hypot(x - sx * w.x, y - w.r, z - w.z);
        if (d < w.r + 0.14) ao *= 0.7 + 0.3 * sm(w.r - 0.02, w.r + 0.14, d);
      }
    const dh = Math.hypot(x - hip[0], z - hip[2]);
    if (dh < 0.36 && y < hip[1] + 0.28) ao *= 0.72 + 0.28 * sm(0.14, 0.36, dh);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

interface Assembled {
  parts: Map<Role, THREE.BufferGeometry>;
  exhausts: { pos: V3; dir: V3 }[];
}
const _assembled = new Map<string, Assembled>();
/** Body + chosen component variants, merged per material (cached; no extra draw calls). */
function assemble(bodyIdx: number, D: Design, wing: string, nose: string, exhaust: string): Assembled {
  const key = `${bodyIdx}|${wing}|${nose}|${exhaust}`;
  const hit = _assembled.get(key);
  if (hit) return hit;
  const A = ANCHORS[bodyIdx] ?? SHOP_BODIES.find((b) => b.id === BODIES[bodyIdx]?.id)?.anchor ?? ANCHORS[0];
  const lists = new Map<Role, THREE.BufferGeometry[]>();
  const push = (P: Parts | undefined) => {
    if (!P) return;
    for (const [r, l] of P.map) {
      let t = lists.get(r);
      if (!t) lists.set(r, (t = []));
      t.push(...l);
    }
  };
  const V = new Parts();
  if (wing === 'stock') push(D.slots.get('wing'));
  else buildWing(V, wing, A, D.wheels[1]);
  if (nose === 'stock') push(D.slots.get('nose'));
  else buildNose(V, nose, A, D.wheels[0]);
  let exhausts = D.exhausts;
  if (exhaust === 'stock') push(D.slots.get('exhaust'));
  else exhausts = buildExhaust(V, exhaust, A, D.wheels[1]);
  push(V);
  const parts = new Map<Role, THREE.BufferGeometry>();
  const roles = new Set<Role>([...D.parts.keys(), ...lists.keys()]);
  for (const r of roles) {
    const base = D.parts.get(r);
    const extra = lists.get(r) ?? [];
    if (base) bakeAO(base, D);
    for (const e of extra) bakeAO(e, D);
    if (!extra.length) {
      parts.set(r, base!);
      continue;
    }
    const g = mergeGeometries(base ? [base, ...extra] : extra, false)!;
    g.computeBoundingSphere();
    parts.set(r, g);
  }
  const out = { parts, exhausts };
  _assembled.set(key, out);
  return out;
}

function design(body: number) {
  let d = _designs.get(body);
  if (!d) _designs.set(body, (d = buildDesign(body)));
  return d;
}

// ---------------------------------------------------------------- contact shadow

let blobTex: THREE.Texture | null = null;
function blobTexture() {
  if (blobTex) return blobTex;
  const [c, g] = canvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.85)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}
const _blobGeo = new THREE.PlaneGeometry(1, 1);

// ---------------------------------------------------------------- public builder

const ORDER: Role[] = [
  'paint', // must be first: UI reads the livery colour from the first clear-coated paint mesh
  'livery',
  'accent',
  'pop',
  'carbon',
  'black',
  'metal',
  'chrome',
  'alu',
  'intake',
  'suit',
  'glove',
  'helmet',
  'visor',
  'head',
  'brake',
  'boost',
  'screen',
  'rubber',
];

const _matCache = new Map<string, THREE.Material>();
function cachedMat<T extends THREE.Material>(key: string, make: () => T): T {
  let m = _matCache.get(key) as T | undefined;
  if (!m) _matCache.set(key, (m = make()));
  return m;
}

const RIDE_DROP = -0.022; // lower stance (m)
const TRACK_WIDEN = 0.03; // wider track per side (m), visual only

/** Builds a premium racing kart with a helmeted driver. Forward is +Z, ground at y = 0. */
export function buildKartMesh(look: KartLook) {
  if (look.kartBody) {
    // shop colourway previews (bodies/catalog.ts variants) wear their preset paint
    const pre = shopBodyOf(look.kartBody)?.preset;
    look = { ...look, ...(pre ? { paint: pre.paint, accent: pre.accent } : {}), body: bodyOfLook(look) };
  }
  const bodyIdx = BODY_SPECS[look.body] ? look.body : 0;
  const spec = BODY_SPECS[bodyIdx];
  // imported kart models (modelLoader.ts) borrow their base body's design for exhausts, livery layout and fallbacks
  const imp = importedKartOf(bodyIdx);
  const designIdx = imp ? Math.max(0, BODIES.findIndex((b) => b.id === imp.baseBody)) : bodyIdx;
  const D = design(designIdx);
  const S = shared();
  const pal = palette(look.paint, look.accent);
  const fin = findItem(FINISHES, look.finish, 'gloss');
  const rimItem = findItem(RIMS, look.wheel, DEFAULT_RIM_FOR_BODY[bodyIdx]);
  const helmItem = HELMET_DESIGNS.find((h) => h.id === look.helmetDesign);
  // signature helmets bring their own visor tint while the pilot runs the stock smoke lens
  const visorItem = findItem(VISORS, (!look.visor || look.visor === 'smoke') && helmItem?.visor ? helmItem.visor : look.visor, 'smoke');
  const C = assemble(designIdx, D, findItem(WINGS, look.wing, 'stock').id, findItem(NOSES, look.nose, 'stock').id, findItem(EXHAUSTS, look.exhaust, 'stock').id);
  const shellId = helmItem?.shell ?? findItem(HELMET_SHELLS, look.helmetShell, 'classic').id;

  const finishParams = {
    metalness: fin.metalness,
    roughness: fin.roughness,
    clearcoat: fin.clearcoat,
    clearcoatRoughness: fin.clearcoatRoughness,
    iridescence: fin.iridescence ?? 0,
    iridescenceIOR: 1.45,
  };
  // Per-look materials are cached and shared by every kart with the same look (no per-kart material/texture explosion).
  const pk = `${look.paint}|${look.accent ?? ''}|${fin.id}`;
  const flake = flakeNormalTexture();
  const paint = cachedMat(`paint|${pk}`, () => new THREE.MeshPhysicalMaterial({ color: pal.paint, ...finishParams, normalMap: flake, normalScale: new THREE.Vector2(0.12, 0.12), vertexColors: true }));
  const livTex = liveryTexture({ ...look, body: designIdx }, pal, D.layout);
  const livery = cachedMat(`livery|${livTex.uuid}|${fin.id}`, () =>
    new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: livTex, ...finishParams, normalMap: flake, normalScale: new THREE.Vector2(0.12, 0.12), vertexColors: true }),
  );
  const accent = cachedMat(`accent|${pk}`, () => new THREE.MeshPhysicalMaterial({ color: pal.accent, metalness: 0.5, roughness: 0.4, clearcoat: 0.8, normalMap: flake, normalScale: new THREE.Vector2(0.1, 0.1), vertexColors: true }));
  const pop = cachedMat(`pop|${pk}`, () => new THREE.MeshPhysicalMaterial({ color: pal.pop, metalness: 0.2, roughness: 0.35, clearcoat: 0.7, vertexColors: true }));
  const calMat = cachedMat(`cal|${pk}`, () => new THREE.MeshPhysicalMaterial({ color: pal.paint, metalness: 0.3, roughness: 0.35, clearcoat: 0.9 }));
  const suitTex = suitTexture(look, pal);
  const suit = cachedMat(`suit|${suitTex.uuid}`, () => new THREE.MeshStandardMaterial({ map: suitTex, roughness: 0.82 }));
  const gold = look.helmetDesign === 'gold';
  const satin = helmItem?.finish === 'satin';
  const helmTex = helmetTexture(look, pal);
  const helmet = cachedMat(`helmet|${helmTex.uuid}|${gold}|${satin}`, () =>
    new THREE.MeshPhysicalMaterial({
      // linear 0.78 multiplier keeps white shells out of the bloom threshold under ACES
      color: new THREE.Color().setRGB(0.78, 0.78, 0.78, THREE.LinearSRGBColorSpace),
      map: helmTex,
      roughness: gold ? 0.2 : satin ? 0.5 : 0.32,
      metalness: gold ? 0.9 : 0.05,
      clearcoat: satin ? 0.35 : 0.8,
      clearcoatRoughness: satin ? 0.45 : 0.12,
      envMapIntensity: 0.65,
    }),
  );
  const brake = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1a12, emissiveIntensity: 0.9, roughness: 0.4 });
  // off by default; raise lights.boost.emissiveIntensity (~1.5) only while boosting
  const boostStd = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, emissive: 0xff6a1a, emissiveIntensity: 0 });

  const mats: Record<Role, THREE.Material> = {
    paint,
    livery,
    accent,
    pop,
    carbon: S.carbon,
    black: S.blackBody,
    metal: S.metal,
    chrome: S.chrome,
    alu: S.alu,
    intake: S.intake,
    suit,
    glove: S.glove,
    helmet,
    visor: S.visor,
    head: S.head,
    brake,
    boost: boostStd,
    screen: S.screen,
    rubber: S.rubber,
  };

  const root = new THREE.Group();
  root.name = 'kart';
  const body = new THREE.Group();
  root.add(body);
  // Invisible colour probe: the UI's kartColor() reads the first clear-coated mesh with 0.05 < metalness < 0.5,
  // which a matte/chrome finish would no longer match. Keeps the livery colour discoverable for every finish.
  const probe = new THREE.Mesh(_blobGeo, new THREE.MeshPhysicalMaterial({ color: pal.paint, metalness: 0.3, clearcoat: 1 }));
  probe.visible = false;
  probe.name = 'paintProbe';
  body.add(probe);
  // chassis sits a little lower than the physics body origin (stance); everything visual hangs off it
  const chassis = new THREE.Group();
  chassis.name = 'chassis';
  chassis.position.y = RIDE_DROP;
  body.add(chassis);
  const lod1: THREE.Object3D[] = []; // hidden beyond ~35 m
  const lod2: THREE.Object3D[] = []; // hidden beyond ~70 m
  for (const role of ORDER) {
    const g = C.parts.get(role);
    if (!g) continue;
    const m = new THREE.Mesh(g, mats[role]);
    if (role === 'alu' || role === 'chrome' || role === 'intake' || role === 'screen' || role === 'rubber' || role === 'accent') lod1.push(m);
    else if (role === 'metal' || role === 'pop' || role === 'black' || role === 'head') lod2.push(m);
    m.name = role;
    const emissive = role === 'head' || role === 'brake' || role === 'boost' || role === 'screen' || role === 'visor';
    m.castShadow = !emissive || role === 'visor';
    m.receiveShadow = role !== 'boost' && role !== 'head' && role !== 'screen';
    chassis.add(m);
  }
  if (imp) {
    // imported bodywork: the base body's procedural parts show until the GLB is in, then hide
    const baseParts = chassis.children.slice();
    const holder = new THREE.Group();
    holder.name = 'importedBody';
    holder.position.y = -RIDE_DROP;
    chassis.add(holder);
    attachModel(imp.file, holder, (o) => {
      applyPaint(o, imp.id, imp.paintable, pal.paint, { metalness: fin.metalness, roughness: fin.roughness });
      for (const p of baseParts) p.visible = false;
      lod1.splice(0, lod1.length, ...lod1.filter((x) => !baseParts.includes(x)));
      lod2.splice(0, lod2.length, ...lod2.filter((x) => !baseParts.includes(x)));
    });
  }

  // wheels: FR, FL, RR, RL
  const wheels: THREE.Group[] = [];
  const steerPivots: THREE.Group[] = [];
  const wdF = imp?.wheels?.front ?? D.wheels[0];
  const wdR = imp?.wheels?.rear ?? D.wheels[1];
  const defs: [WheelDef, number, boolean][] = [
    [wdF, 1, true],
    [wdF, -1, true],
    [wdR, 1, false],
    [wdR, -1, false],
  ];
  for (const [wd, side, front] of defs) {
    const G = wheelGeos(wd.r, wd.w, rimItem.style, side);
    const pivot = new THREE.Group();
    pivot.position.set(side * (wd.x + (imp ? 0 : TRACK_WIDEN)), wd.r, wd.z);
    // imported model without detected wheels: its own wheels stay (static); ours keep spinning invisibly
    if (imp && !imp.wheels) pivot.visible = false;
    // negative camber: tops lean in (static group between steer pivot and the spinning wheel)
    const camber = new THREE.Group();
    camber.rotation.z = side * (front ? 0.035 : 0.05);
    pivot.add(camber);
    const wheel = new THREE.Group();
    const tyre = new THREE.Mesh(G.tyre, rimItem.tyre ? tyreVariant(bodyIdx, rimItem.tyre) : S.tyre[bodyIdx]);
    const rim = new THREE.Mesh(G.rim, rimMaterial(rimItem, look.rimColor ?? ''));
    const disc = new THREE.Mesh(G.disc, S.disc);
    for (const m of [tyre, rim, disc]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    wheel.add(tyre, rim, disc);
    const caliper = new THREE.Mesh(G.caliper, calMat);
    caliper.castShadow = true;
    lod1.push(disc, caliper);
    camber.add(wheel, caliper);
    root.add(pivot);
    wheels.push(wheel);
    if (front) steerPivots.push(pivot);
  }

  // animated driver (upper body, arms, helmet, steering wheel)
  const driver = buildDriver(
    { suit, helmet, visor: visorMaterial(visorItem), wheel: S.black },
    imp ? new THREE.Vector3(...imp.driverSeat).setY(imp.driverSeat[1] + RIDE_DROP * -1) : new THREE.Vector3(...D.driver.hip),
    shellId,
  );
  chassis.add(driver.group);
  if (imp?.hasDriver) driver.group.visible = false;
  // imported helmet: our shell/visor hide, the GLB (normalised to head-group space) takes their place
  const impHelm = importedHelmetOf(look.helmetDesign);
  if (impHelm) {
    const head = driver.group.getObjectByName('helmet')!.parent!;
    attachModel(impHelm.file, head, (o) => {
      applyPaint(o, impHelm.id, impHelm.paintable, new THREE.Color(look.helmet));
      for (const n of ['helmet', 'visor', 'helmetTrim', 'helmetFace']) {
        const x = head.getObjectByName(n);
        if (x) x.visible = false;
      }
    });
  }
  const impDriver = importedDriverOf(look.driverModel);
  if (impDriver && !imp?.hasDriver) adoptImportedDriver(driver, impDriver, pal.paint);

  // exhaust markers
  const exhausts: THREE.Object3D[] = C.exhausts.map((e, i) => {
    const o = new THREE.Object3D();
    o.name = `exhaust${i}`;
    o.position.set(...e.pos);
    o.lookAt(new THREE.Vector3(...e.pos).sub(new THREE.Vector3(...e.dir)));
    chassis.add(o);
    return o;
  });
  const shieldAnchor = new THREE.Object3D();
  shieldAnchor.name = 'shieldAnchor';
  shieldAnchor.position.set(0, 0.55, 0);
  root.add(shieldAnchor);

  // soft contact shadow for grounding
  const blob = new THREE.Mesh(
    _blobGeo,
    new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.6 }),
  );
  blob.scale.set(1.9, 2.6, 1);
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.012;
  blob.renderOrder = -1;
  root.add(blob);

  let detail = 0;
  /** 0 = full (near), 1 = medium (>~35 m: no brake discs/calipers, engine/exhaust detail, trims, steering wheel/fists),
   *  2 = far (>~70 m: also small trims, LEDs and the driver's arms). Cheap: only toggles visibility. */
  const setDetail = (level: number) => {
    level = Math.max(0, Math.min(2, Math.round(level)));
    if (level === detail) return;
    detail = level;
    for (const o of lod1) o.visible = level < 1;
    for (const o of lod2) o.visible = level < 2;
    driver.setDetail(level);
  };

  return {
    root,
    body,
    wheels,
    steerPivots,
    spec,
    /** Emissive materials games may animate (brake light, exhaust boost glow, headlights). */
    lights: { brake, boost: boostStd, head: S.head as THREE.MeshStandardMaterial },
    /** Exhaust tip markers (children of body); local -Z of each points out of the pipe. */
    exhausts,
    /** Visual centre for shields / auras (child of root). */
    shieldAnchor,
    /** Animated driver: call driver.update(dt, { steer, speed }) each frame; driver.flinch() on hit; driver.celebrate() on kill. */
    driver,
    /** The resolved look (incl. trail colour for FX). */
    look,
    trailColor: findItem(TRAILS, look.trail, 'smoke').color,
    /** LOD switch: call kart.mesh.setDetail(dist > 70 ? 2 : dist > 35 ? 1 : 0). */
    setDetail,
  };
}

export type KartMesh = ReturnType<typeof buildKartMesh>;

/** Body catalogue for the garage: [{ id, name, tagline, ... }] in KartLook.body order. */
export { BODIES, type BodyInfo } from './cosmetics';

/** Convenience wrapper: animates the driver of a kart mesh. */
export function animateDriver(mesh: { driver?: DriverRig }, steer: number, dt: number, state: Partial<DriverState> = {}) {
  mesh.driver?.update(dt, { ...state, steer });
}

const _rimMat = new Map<string, THREE.Material>();
/** Rim material, shared by every kart with the same rim + colour. `colorId`: RIM_COLORS id, '#rrggbb' paint, or ''. */
function rimMaterial(r: RimItem, colorId = '') {
  const key = `${r.id}|${colorId}`;
  let m = _rimMat.get(key);
  if (!m) {
    const fin = RIM_COLORS.find((c) => c.id === colorId);
    const painted = !fin && /^#[0-9a-f]{6}$/i.test(colorId);
    const color = fin ? fin.color : painted ? colorId : r.color;
    const metalness = fin ? fin.metalness : painted ? 0.35 : r.metalness;
    const roughness = fin ? fin.roughness : painted ? 0.28 : r.roughness;
    m = new THREE.MeshPhysicalMaterial({ color, metalness, roughness, clearcoat: 0.6, side: THREE.DoubleSide });
    _rimMat.set(key, m);
  }
  return m;
}
const _visorMat = new Map<string, THREE.Material>();
function visorMaterial(v: VisorItem) {
  let m = _visorMat.get(v.id);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({
      color: v.color,
      metalness: v.metalness,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      iridescence: v.iridescence,
      iridescenceIOR: 1.6,
      transparent: v.id === 'clear',
      opacity: v.id === 'clear' ? 0.75 : 1,
    });
    _visorMat.set(v.id, m);
  }
  return m;
}

/** Debug: triangle count of a body design (excluding wheels). */
export function kartDesignStats(body: number) {
  const d = design(body);
  const roles: Record<string, number> = {};
  for (const [r, g] of d.parts) roles[r] = g.attributes.position.count / 3;
  const w = d.wheels.map((wd) => {
    const G = wheelGeos(wd.r, wd.w, findItem(RIMS, DEFAULT_RIM_FOR_BODY[body]).style, 1);
    return [G.tyre, G.rim, G.disc, G.caliper].map((g) => (g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  return { tris: d.tris, roles, wheels: w };
}
