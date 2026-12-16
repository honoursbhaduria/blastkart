import * as THREE from 'three';
import type { Arena, Box, CamVolume } from '../arena';
import { NavGrid } from '../nav';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Batcher, canvasTex, jerseyGeometry, rng, worldUV, xform } from './common';
import { fbm, pixelTex, vnoise } from './helpers';

/* ------------------------------------------------------------------ *
 * Shared kit for the two-base team maps (Sluice Dam, Tidebreak Fort, Junction Nine):
 * walls with colliders, roofed tunnels with camera volumes and lights, team bases, nav grid, spawns.
 * ------------------------------------------------------------------ */

export const BLAZE = '#ff6a1a';
export const ION = '#19d3ff';
export const TEAM_HEX = [BLAZE, ION];

export interface TunnelSpec {
  /** corridor runs along this axis */
  axis: 'x' | 'z';
  /** centre of the corridor on the other axis */
  c: number;
  /** corridor extent along its axis */
  a0: number;
  a1: number;
  /** inner drivable width */
  w: number;
  /** height of the roof's underside */
  h: number;
  /** thickness of the solid mass on each side (collider), and its top height */
  side: number;
  top: number;
  wall: THREE.Material;
  roof: THREE.Material;
  /** cap material on top of the mass (grass, gravel, deck...) */
  cap?: THREE.Material;
  /** outside faces of the mass */
  mass?: THREE.Material;
  portal?: THREE.Material;
  lamp: THREE.Material;
  /** number of real point lights inside (no shadows) */
  lights?: number;
  lightColor?: THREE.ColorRepresentation;
  /** point-light intensity (default 60) and drop below the ceiling in metres (default 0.8) */
  lightIntensity?: number;
  lightDrop?: number;
  /** skip the side mass on one side (when it is provided by other geometry) */
  noSide?: -1 | 1;
}

/** Builder state for one map: batched visuals, colliders, camera volumes, point lights. */
export class Field {
  readonly B = new Batcher();
  readonly boxes: Box[] = [];
  readonly vols: CamVolume[] = [];
  readonly lights: THREE.PointLight[] = [];
  readonly group: THREE.Group;
  constructor(name: string, readonly half: number) {
    this.group = new THREE.Group();
    this.group.name = name;
  }

  solid(minX: number, maxX: number, minZ: number, maxZ: number) {
    this.boxes.push({ minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX), minZ: Math.min(minZ, maxZ), maxZ: Math.max(minZ, maxZ) });
  }

  /** Visual box + collider, centred (x, z), standing on the ground. */
  wall(mat: THREE.Material, x: number, z: number, sx: number, sz: number, h: number, o: { uv?: number; cast?: boolean; y0?: number } = {}) {
    this.B.box(mat, x, (o.y0 ?? 0) + h / 2, z, sx, h, sz, { uv: o.uv ?? 2, cast: o.cast ?? true });
    this.solid(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2);
  }

  /** Visual-only box. */
  deco(mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, o: { uv?: number; cast?: boolean; ry?: number; luv?: number } = {}) {
    this.B.box(mat, x, y, z, sx, sy, sz, { uv: o.uv, cast: o.cast ?? false, ry: o.ry, luv: o.luv });
  }

  /** Low jersey barrier run between two points on one axis (collider included). */
  jersey(mat: THREE.Material, x0: number, z0: number, x1: number, z1: number, h = 1.1) {
    const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    const L = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const g = jerseyGeometry(L, 0.9, h);
    this.B.add(g, mat, xform((x0 + x1) / 2, 0, (z0 + z1) / 2, 0, alongX ? 0 : Math.PI / 2, 0), { uv: 1.6, cast: true });
    g.dispose();
    if (alongX) this.solid(x0, x1, (z0 + z1) / 2 - 0.45, (z0 + z1) / 2 + 0.45);
    else this.solid((x0 + x1) / 2 - 0.45, (x0 + x1) / 2 + 0.45, z0, z1);
  }

  /** Painted route chevrons on the floor: `n` chevrons from (x, z) along yaw (forward = (sin, cos)). */
  arrows(mat: THREE.Material, x: number, z: number, yaw: number, n = 3, size = 3.2) {
    for (let i = 0; i < n; i++) {
      const sh = new THREE.Shape();
      const w = size, d = size * 0.45, t = size * 0.32;
      sh.moveTo(-w / 2, 0);
      sh.lineTo(0, d);
      sh.lineTo(w / 2, 0);
      sh.lineTo(w / 2, -t);
      sh.lineTo(0, d - t);
      sh.lineTo(-w / 2, -t);
      sh.closePath();
      const g = new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).rotateY(Math.PI);
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const m = xform(x + fx * i * size * 0.75, 0.014, z + fz * i * size * 0.75, 0, yaw, 0);
      this.B.add(g, mat, m, { receive: true });
      g.dispose();
    }
  }

  /** Point light (no shadows). */
  light(color: THREE.ColorRepresentation, intensity: number, dist: number, x: number, y: number, z: number) {
    const l = new THREE.PointLight(color, intensity, dist, 1.6);
    l.position.set(x, y, z);
    this.group.add(l);
    this.lights.push(l);
    return l;
  }

  /**
   * Roofed corridor through a solid mass: two side blocks (colliders), a roof slab, a cap, portal lintels,
   * ceiling lamp strips, a few point lights, and a camera volume over the drivable inside.
   */
  tunnel(t: TunnelSpec) {
    const { B } = this;
    const L = t.a1 - t.a0;
    const mid = (t.a0 + t.a1) / 2;
    // world box from (along, across) ranges
    const P = (a: number, c: number): [number, number] => (t.axis === 'z' ? [c, a] : [a, c]);
    const box = (mat: THREE.Material, a: number, c: number, y: number, la: number, lc: number, ly: number, cast = false, uv = 2) => {
      const [x, z] = P(a, c);
      const sx = t.axis === 'z' ? lc : la;
      const sz = t.axis === 'z' ? la : lc;
      B.box(mat, x, y, z, sx, ly, sz, { uv, cast });
    };
    const inner = t.w / 2;
    for (const s of [-1, 1] as const) {
      if (t.noSide === s) continue;
      const cc = t.c + s * (inner + t.side / 2);
      // side mass (collider)
      box(t.mass ?? t.wall, mid, cc, (t.top - 5) / 2, L, t.side, t.top + 5, true, 3); // runs below grade (channels)
      const [x0, z0] = P(t.a0, cc - t.side / 2);
      const [x1, z1] = P(t.a1, cc + t.side / 2);
      this.solid(x0, x1, z0, z1);
      // inner lining (slightly proud of the mass) + a dark wainscot
      box(t.wall, mid, t.c + s * (inner + 0.15), t.h / 2, L, 0.3, t.h, false, 2);
      box(t.roof, mid, t.c + s * (inner - 0.05), 0.45, L, 0.12, 0.9, false, 2);
      if (t.cap) box(t.cap, mid, cc, t.top + 0.02, L, t.side, 0.04, false, 4);
    }
    // roof slab + cap
    box(t.roof, mid, t.c, (t.h + t.top) / 2, L, t.w + 0.6, t.top - t.h, true, 2);
    if (t.cap) box(t.cap, mid, t.c, t.top + 0.02, L, t.w + 0.6, 0.04, false, 4);
    // portal lintels / frames at both ends
    const pm = t.portal ?? t.wall;
    for (const e of [t.a0, t.a1]) {
      const out = e === t.a0 ? -1 : 1;
      box(pm, e + out * 0.35, t.c, t.h + 0.6, 0.7, t.w + 2.4, 1.2, true, 2);
      box(t.lamp, e + out * 0.72, t.c, t.h + 0.25, 0.06, t.w - 0.5, 0.18); // lit portal band
      for (const s of [-1, 1]) box(t.lamp, e + out * 0.72, t.c + s * (inner + 0.1), t.h * 0.55, 0.06, 0.16, t.h * 0.7);
      for (const s of [-1, 1]) {
        if (t.noSide === s) continue;
        box(pm, e + out * 0.35, t.c + s * (inner + 0.6), t.h / 2, 0.7, 1.2, t.h, true, 2);
        const [qx0, qz0] = P(e, t.c + s * inner);
        const [qx1, qz1] = P(e + out * 0.7, t.c + s * (inner + 1.2));
        this.solid(qx0, qx1, qz0, qz1);
      }
    }
    // lamp strips every 6 m (bloom does the glow)
    for (let a = t.a0 + 3; a < t.a1 - 1; a += 6) {
      box(t.lamp, a, t.c - inner * 0.55, t.h - 0.08, 2.2, 0.22, 0.1);
      box(t.lamp, a, t.c + inner * 0.55, t.h - 0.08, 2.2, 0.22, 0.1);
    }
    const n = t.lights ?? 2;
    for (let i = 0; i < n; i++) {
      const a = t.a0 + ((i + 0.5) / n) * L;
      const [x, z] = P(a, t.c);
      this.light(t.lightColor ?? 0xffc27a, t.lightIntensity ?? 60, Math.min(30, L / n + 8), x, t.h - (t.lightDrop ?? 0.8), z);
    }
    const [vx0, vz0] = P(t.a0, t.c - inner);
    const [vx1, vz1] = P(t.a1, t.c + inner);
    this.vols.push({ minX: Math.min(vx0, vx1), maxX: Math.max(vx0, vx1), minZ: Math.min(vz0, vz1), maxZ: Math.max(vz0, vz1), roofY: t.h });
  }

  finish(spawns: Arena['spawns'], bases: [{ x: number; z: number }, { x: number; z: number }], routes: { x: number; z: number }[] = []): Arena {
    this.B.flush(this.group);
    const arena: Arena = { group: this.group, boxes: this.boxes, half: this.half, spawns, bases, camVolumes: this.vols, routes };
    arena.nav = new NavGrid(arena);
    return arena;
  }
}

/* ------------------------------------------------------------------ team base */

/** Painted base apron: team colour bands, the team name and a hex ring for the core pedestal. */
export function baseApronTex(team: 0 | 1, w: number, d: number, floor: string) {
  const col = TEAM_HEX[team];
  const name = team === 0 ? 'BLAZE' : 'ION';
  const PX = 24; // px per metre
  return canvasTex(Math.round(w * PX), Math.round(d * PX), (g, W, H) => {
    g.clearRect(0, 0, W, H);
    const r = rng(team * 31 + 7);
    // worn team paint: outline band + corner blocks
    // solid team tint over the whole pad (reads from the chase cam), then the markings
    g.fillStyle = col;
    g.globalAlpha = 0.3;
    g.fillRect(0.6 * PX, 0.6 * PX, W - 1.2 * PX, H - 1.2 * PX);
    g.globalAlpha = 0.55;
    g.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const x = W / 2 + Math.cos(a) * 7.2 * PX, y = H / 2 + Math.sin(a) * 7.2 * PX;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.fill();
    g.strokeStyle = col;
    g.globalAlpha = 0.9;
    g.lineWidth = 0.5 * PX;
    g.strokeRect(0.6 * PX, 0.6 * PX, W - 1.2 * PX, H - 1.2 * PX);
    g.lineWidth = 0.18 * PX;
    g.strokeRect(1.4 * PX, 1.4 * PX, W - 2.8 * PX, H - 2.8 * PX);
    // hex ring around the pedestal (centre of the texture is the core)
    const cx = W / 2, cy = H / 2;
    for (const [rad, lw] of [[7.2, 0.35], [8.0, 0.12]] as const) {
      g.lineWidth = lw * PX;
      g.beginPath();
      for (let i = 0; i <= 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const x = cx + Math.cos(a) * rad * PX, y = cy + Math.sin(a) * rad * PX;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.stroke();
    }
    // team name stencilled across the front edge (reads from the chase cam when leaving base)
    g.globalAlpha = 0.78;
    g.fillStyle = col;
    g.font = `italic 900 ${Math.round(5.2 * PX)}px "Saira Extra Condensed", Impact, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.translate(cx, H - 4.2 * PX);
    g.fillText(name, 0, 0);
    g.restore();
    g.save();
    g.translate(cx, 4.2 * PX);
    g.rotate(Math.PI);
    g.fillText(name, 0, 0);
    g.restore();
    // chevrons pointing out of the base on both sides
    g.globalAlpha = 0.7;
    for (const sx of [-1, 1])
      for (let i = 0; i < 3; i++) {
        const x = cx + sx * (W / 2 - 3.2 * PX), y = cy + (i - 1) * 2.2 * PX;
        g.beginPath();
        g.moveTo(x - sx * 0.8 * PX, y - 0.9 * PX);
        g.lineTo(x + sx * 0.6 * PX, y);
        g.lineTo(x - sx * 0.8 * PX, y + 0.9 * PX);
        g.lineWidth = 0.32 * PX;
        g.stroke();
      }
    // wear: scrape the paint back to the floor colour
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(0,0,0,${0.25 + r() * 0.6})`;
      const s = 1 + r() * 7;
      g.fillRect(r() * W, r() * H, s * (0.5 + r() * 2), s * 0.6);
    }
    for (let i = 0; i < 60; i++) {
      // tyre streaks
      g.strokeStyle = `rgba(0,0,0,${0.3 + r() * 0.4})`;
      g.lineWidth = 0.25 * PX;
      g.beginPath();
      const x = r() * W, y = r() * H;
      g.moveTo(x, y);
      g.quadraticCurveTo(x + (r() - 0.5) * 300, y + (r() - 0.5) * 300, x + (r() - 0.5) * 500, y + (r() - 0.5) * 500);
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    void floor;
  }, { wrap: false });
}

export interface BaseMats {
  apronFloor: string;
  pylon: THREE.Material;
  barrier: THREE.Material;
  pole: THREE.Material;
  dark: THREE.Material;
}

/**
 * Team base around the core at (x, z), facing the enemy along the world axis `fwd` (+1/-1 on `axis`).
 * Adds the painted apron, four light pylons around the pedestal, spawn shelters, flags and team floodlights.
 * Returns 8 spawn points (facing out of the base).
 */
export function teamBase(F: Field, team: 0 | 1, x: number, z: number, axis: 'x' | 'z', fwd: 1 | -1, M: BaseMats, glow: THREE.Material, cloth: THREE.Material) {
  const B = F.B;
  // local (u across, v forward) -> world
  const W = (u: number, v: number): [number, number] => (axis === 'z' ? [x + u * -fwd, z + v * fwd] : [x + v * fwd, z + u * fwd]);
  const yaw = axis === 'z' ? (fwd > 0 ? 0 : Math.PI) : fwd > 0 ? Math.PI / 2 : -Math.PI / 2;
  // apron decal (46 x 36 m), centred on the core
  {
    const tex = baseApronTex(team, 46, 36, M.apronFloor);
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(46, 36).rotateX(-Math.PI / 2), mat);
    m.rotation.y = yaw + Math.PI;
    m.position.set(x, 0.015, z);
    m.receiveShadow = true;
    m.renderOrder = 1;
    F.group.add(m);
  }
  const wbox = (mat: THREE.Material, u: number, v: number, y: number, su: number, sy: number, sv: number, cast = false, collide = false) => {
    const [wx, wz] = W(u, v);
    const sx = axis === 'z' ? su : sv;
    const sz = axis === 'z' ? sv : su;
    B.box(mat, wx, y, wz, sx, sy, sz, { uv: 2, cast });
    if (collide) F.solid(wx - sx / 2, wx + sx / 2, wz - sz / 2, wz + sz / 2);
  };
  // four light pylons around the pedestal
  for (const [u, v] of [[-12, -8], [12, -8], [-12, 7], [12, 7]]) {
    wbox(M.pylon, u, v, 3, 1.4, 6, 1.4, true, true);
    wbox(M.dark, u, v, 6.15, 1.7, 0.3, 1.7, true);
    // team light bars on the two faces toward the core
    wbox(glow, u - Math.sign(u) * 0.72, v, 3.2, 0.06, 4.6, 0.32);
    wbox(glow, u, v - Math.sign(v) * 0.72, 3.2, 0.32, 4.6, 0.06);
  }
  // spawn shelters: low barriers in front of the side spawn bays
  for (const s of [-1, 1]) {
    const [ax, az] = W(s * 15, 13);
    const [bx, bz] = W(s * 25, 13);
    F.jersey(M.barrier, ax, az, bx, bz, 1.15);
  }
  // flags (tall poles with team cloth) + floodlight masts behind the core
  for (const s of [-1, 1]) {
    wbox(M.pole, s * 21, -14, 5, 0.22, 10, 0.22, true, false);
    const [fx, fz] = W(s * 21, -14);
    F.solid(fx - 0.3, fx + 0.3, fz - 0.3, fz + 0.3);
    const flag = new THREE.PlaneGeometry(3.4, 2.0);
    const [px, pz] = W(s * 21 - s * 1.75, -14);
    B.add(flag, cloth, xform(px, 8.7, pz, 0, yaw, 0), { cast: true });
    flag.dispose();
    wbox(M.pole, s * 27, -17, 7, 0.4, 14, 0.4, true, true);
    wbox(M.dark, s * 27, -16.6, 14, 3.2, 1.1, 0.5, true);
    wbox(glow, s * 27, -16.3, 14, 2.9, 0.8, 0.06);
  }
  // spawn points: two loose rows beside and behind the pedestal, facing out of the base
  const pts: [number, number][] = [[-6, -12], [6, -12], [-18, -3], [18, -3], [-6, 11], [6, 11], [-27, 4], [27, 4]];
  return pts.map(([u, v]) => {
    const [sx, sz] = W(u, v);
    return { x: sx, z: sz, yaw };
  });
}

/** Spawns for free-for-all spread around a list of points, facing the centre. */
export function looseSpawns(pts: [number, number][]) {
  return pts.map(([x, z]) => ({ x, z, yaw: Math.atan2(-x, -z) }));
}

/** Team-coloured emissive material for bloom. */
export function teamGlow(team: 0 | 1, k = 2.6) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(TEAM_HEX[team]).multiplyScalar(k) });
}

/** Team flag cloth with a simple emblem (double-sided). */
export function teamCloth(team: 0 | 1) {
  const col = TEAM_HEX[team];
  const tex = canvasTex(256, 160, (g, w, h) => {
    g.fillStyle = col;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(10,12,16,0.85)';
    g.fillRect(0, h * 0.72, w, h * 0.12);
    g.fillStyle = '#f2efe8';
    g.font = 'italic 900 64px "Saira Extra Condensed", Impact, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(team === 0 ? 'BLAZE' : 'ION', w / 2, h * 0.4);
  }, { wrap: false });
  return new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85 });
}

/* ------------------------------------------------------------------ surroundings */

/** Tileable grass / turf colour texture. */
export function turfTex(seed: number, base: [number, number, number] = [86, 104, 52]) {
  return pixelTex(256, 256, (u, v) => {
    const n = fbm(u * 6, v * 6, 0, 4, seed, 6);
    const f = fbm(u * 48, v * 48, 1, 2, seed + 3, 48);
    const dry = fbm(u * 3, v * 3, 2, 3, seed + 5, 3);
    const k = 0.72 + n * 0.45 + (f - 0.5) * 0.25;
    const d = Math.max(0, dry - 0.55) * 1.6;
    return [base[0] * k + d * 50, base[1] * k + d * 30, base[2] * k + d * 10];
  });
}

/** Tileable rock / gravel colour texture. */
export function stoneTex(seed: number, base: [number, number, number], scale = 8, pebbles = 0.9) {
  return pixelTex(256, 256, (u, v) => {
    const n = fbm(u * scale, v * scale, 0, 5, seed, scale);
    const c = fbm(u * scale * 4, v * scale * 4, 1, 2, seed + 9, scale * 4);
    const p = vnoise(u * 90, v * 90, 0, seed + 4, 90) > pebbles ? 0.7 : 1;
    const k = (0.7 + n * 0.5 + (c - 0.5) * 0.3) * p;
    return [base[0] * k, base[1] * k, base[2] * k];
  });
}

export interface TerrainOpts {
  inner: number;
  outer: number;
  seg?: number;
  height(x: number, z: number): number;
  color(x: number, z: number, y: number, slope: number): [number, number, number];
}

/** Big vertex-coloured terrain annulus around the arena (one draw call). */
export function terrainRing(o: TerrainOpts) {
  const seg = o.seg ?? 160;
  const rings = 48;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    const f = t * t * 0.6 + t * 0.4;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      // square inner edge hugging the arena walls, blending to a circle further out
      const sq = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      const start = o.inner * Math.min(sq, 1.415);
      const rr = start + (o.outer - start) * f;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      pos.push(x, o.height(x, z), z);
    }
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < seg; i++) {
      const a = j * seg + i, b = j * seg + ((i + 1) % seg), c = (j + 1) * seg + i, d = (j + 1) * seg + ((i + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let i = 0; i < pos.length / 3; i++) {
    const slope = 1 - n.getY(i);
    const c = o.color(pos[i * 3], pos[i * 3 + 2], pos[i * 3 + 1], slope);
    col.push(c[0], c[1], c[2]);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Instanced conifers (trunk + 3 stacked cones merged in one geometry). */
export function pines(points: { x: number; y: number; z: number; s: number }[], seed = 5, tint = 0x2f4a2a) {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6).translate(0, 1.1, 0);
  parts.push(trunk);
  for (let i = 0; i < 4; i++) parts.push(new THREE.ConeGeometry(2.2 - i * 0.45, 3.4 - i * 0.45, 9).translate(0, 2.4 + i * 1.5, 0));
  const cols = [new THREE.Color(0x3a2a1e), new THREE.Color(tint).multiplyScalar(0.85), new THREE.Color(tint), new THREE.Color(tint).multiplyScalar(1.08), new THREE.Color(tint).multiplyScalar(1.16)];
  const geos = parts.map((p, i) => {
    const g = p.toNonIndexed();
    const c = new Float32Array(g.attributes.position.count * 3);
    for (let k = 0; k < c.length; k += 3) cols[i].toArray(c, k);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.deleteAttribute('uv');
    return g;
  });
  const geo = mergeGeometries(geos, false)!;
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), points.length);
  const r = rng(seed);
  const m = new THREE.Matrix4();
  points.forEach((p, i) => {
    m.compose(new THREE.Vector3(p.x, p.y - 0.2, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28), new THREE.Vector3(p.s, p.s * (0.9 + r() * 0.3), p.s));
    mesh.setMatrixAt(i, m);
  });
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

/** Flush ground decal plane (road strip, painted area). */
export function flat(mat: THREE.Material, x: number, z: number, sx: number, sz: number, y = 0.01, uv = 4) {
  const g = new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2);
  worldUV(g, uv);
  g.translate(x, y, z);
  return g;
}

/** Weathered rock: subdivided icosahedron with fbm displacement and a flattened base. */
export function rockGeo(seed: number, sx: number, sy: number, sz: number, detail = 3) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.4 + seed, v.y * 1.4, v.z * 1.4, 4, seed);
    const ridge = Math.abs(fbm(v.x * 3 + 7, v.y * 5, v.z * 3, 2, seed + 3) - 0.5) * 0.35;
    v.multiplyScalar(0.72 + n * 0.6 - ridge);
    if (v.y < -0.1) v.y = -0.1 - (v.y + 0.1) * 0.2;
    p.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  g.computeVertexNormals();
  worldUV(g, 4);
  return g;
}

/** Flush ground rectangle [x0,x1]x[z0,z1] with rectangular holes cut out (pools, basins): a list of geometries. */
export function flatHoles(x0: number, x1: number, z0: number, z1: number, holes: { minX: number; maxX: number; minZ: number; maxZ: number }[], y = 0, uv = 4) {
  const xs = [x0, x1];
  for (const h of holes) for (const x of [h.minX, h.maxX]) if (x > x0 && x < x1) xs.push(x);
  xs.sort((a, b) => a - b);
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const a = xs[i], b = xs[i + 1];
    if (b - a < 1e-3) continue;
    const mx = (a + b) / 2;
    const cuts = holes.filter((h) => mx > h.minX && mx < h.maxX).map((h) => [Math.max(z0, h.minZ), Math.min(z1, h.maxZ)] as [number, number]).filter(([p, q]) => q > p).sort((p, q) => p[0] - q[0]);
    let z = z0;
    for (const [p, q] of [...cuts, [z1, z1] as [number, number]]) {
      if (p - z > 1e-3) out.push(flat(null as unknown as THREE.Material, mx, (z + p) / 2, b - a, p - z, y, uv));
      z = Math.max(z, q);
    }
  }
  return out;
}
