import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildProvingSurrounds, dressProvingArena } from './maps/provingSurrounds';
import type { NavGrid } from './nav';

/** Axis-aligned box obstacle on the XZ plane (used for kart collisions). */
export interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Arena {
  group: THREE.Group;
  boxes: Box[];
  half: number; // half size of the drivable square
  spawns: { x: number; z: number; yaw: number }[];
  /** two-base maps: [BLAZE, ION] core pedestals / team homes (otherwise modes pick two far free points) */
  bases?: [{ x: number; z: number }, { x: number; z: number }];
  /** roofed sections (tunnels): while the followed kart is inside, the chase camera stays inside and below the roof */
  camVolumes?: CamVolume[];
  /** coarse nav grid: bots path-find around walls (maps with tunnels / channels between zones) */
  nav?: NavGrid;
  /** route gates (tunnel / bridge / lane mid-points): bots spread over them on long trips */
  routes?: { x: number; z: number }[];
}

/** Inner drivable rectangle of a roofed section and the height of the roof's underside. */
export interface CamVolume {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  roofY: number;
}

const loader = new THREE.TextureLoader();

function pbr(name: string, repeat: number, anisotropy: number, extra?: { rough?: boolean }) {
  const load = (suffix: string, srgb: boolean) => {
    const t = loader.load(`/assets/tex/${name}_${suffix}_1k.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return new THREE.MeshStandardMaterial({
    map: load('diff', true),
    normalMap: load('nor_gl', false),
    roughnessMap: extra?.rough === false ? null : load('rough', false),
    roughness: 1,
    metalness: 0,
  });
}

/** Layout scale: the pad was 120 m across; it is now ~27% bigger with the props spread out (not scaled). */
export const PROVING_LS = 1.27;

export function buildArena(renderer: THREE.WebGLRenderer): Arena {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const group = new THREE.Group();
  const boxes: Box[] = [];
  const LS = PROVING_LS;
  const half = Math.round(60 * LS);

  // --- Ground: big worn asphalt pad
  const asphalt = pbr('asphalt_02', Math.round((24 * (half * 2 + 40)) / 160), aniso);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 40, half * 2 + 40), asphalt);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // Painted lane markings
  const paint = new THREE.MeshStandardMaterial({ color: 0xf2f0e6, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf0b400, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 });
  const ring = new THREE.Mesh(new THREE.RingGeometry(13.6 * LS, 14.2 * LS, 96), paint);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.01;
  group.add(ring);
  for (let i = -5; i <= 5; i++) {
    if (Math.abs(i) < 2) continue;
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 4), yellow);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(0, 0.01, i * 9 * LS);
    group.add(dash);
    const dash2 = dash.clone();
    dash2.rotation.z = Math.PI / 2;
    dash2.position.set(i * 9 * LS, 0.01, 0);
    group.add(dash2);
  }

  // --- Perimeter: painted jersey barriers (alternating red / white segments, concrete relief)
  const concrete = pbr('concrete_floor_worn_001', 1, aniso);
  const conNor = concrete.normalMap!;
  const conRough = concrete.roughnessMap!;
  const wallH = 1.3;
  const wallT = 1.0;
  const segL = 4;
  const jersey = jerseyGeometry(segL - 0.08, wallH, wallT);
  const barrierRed = new THREE.MeshStandardMaterial({ color: 0xc8202b, roughness: 0.75, normalMap: conNor, roughnessMap: conRough, envMapIntensity: 0.5 });
  const barrierWhite = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: 0.85, normalMap: conNor, roughnessMap: conRough, envMapIntensity: 0.5 });
  const nSeg = Math.ceil((half * 2) / segL);
  const reds = new THREE.InstancedMesh(jersey, barrierRed, nSeg * 2 + 4);
  const whites = new THREE.InstancedMesh(jersey, barrierWhite, nSeg * 2 + 4);
  let ri = 0;
  let wi = 0;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let side = 0; side < 4; side++) {
    const rot = side < 2 ? 0 : Math.PI / 2;
    const s = side % 2 === 0 ? -1 : 1;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
    for (let i = 0; i < nSeg; i++) {
      const along = -half + segL / 2 + i * segL;
      const p = side < 2 ? new THREE.Vector3(along, 0, s * (half + wallT / 2)) : new THREE.Vector3(s * (half + wallT / 2), 0, along);
      m4.compose(p, q, new THREE.Vector3(1, 1, 1));
      if ((i + side) % 2 === 0) reds.setMatrixAt(ri++, m4);
      else whites.setMatrixAt(wi++, m4);
    }
  }
  reds.count = ri;
  whites.count = wi;
  for (const im of [reds, whites]) {
    im.castShadow = im.receiveShadow = true;
    group.add(im);
  }
  // catch fence behind the barriers
  const fenceTex = fenceTexture();
  fenceTex.repeat.set((half * 2 + 2) / 0.45, 3.2 / 0.45);
  const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, metalness: 0.7, roughness: 0.45, color: 0xc9ced6 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.8, roughness: 0.4 });
  for (let side = 0; side < 4; side++) {
    const s = side % 2 === 0 ? -1 : 1;
    const fence = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 2, 3.2), fenceMat);
    if (side < 2) fence.position.set(0, wallH + 1.6, s * (half + wallT));
    else {
      fence.rotation.y = Math.PI / 2;
      fence.position.set(s * (half + wallT), wallH + 1.6, 0);
    }
    group.add(fence);
    for (let i = 0; i <= nSeg / 2; i++) {
      const along = -half + i * segL * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 8), postMat);
      if (side < 2) post.position.set(along, wallH + 1.6, s * (half + wallT));
      else post.position.set(s * (half + wallT), wallH + 1.6, along);
      group.add(post);
    }
  }
  // sponsor boards on top of the barrier line (original fictional brands)
  const brands = ['TORQUEWORKS', 'NOVA FUEL', 'APEX TYRES', 'VOLTLINE', 'IRONCLAD OIL', 'REDLINE ENERGY'];
  const brandCols = ['#ff6a1a', '#19d3ff', '#ffd23f', '#3cff9e', '#ff3b5c', '#8e6bff'];
  const boardMats = brands.map((b, bi) => {
    const t = brandTexture(b, brandCols[bi]);
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, emissive: 0xffffff, emissiveIntensity: 0.08, emissiveMap: t });
  });
  for (let side = 0; side < 4; side++) {
    const s = side % 2 === 0 ? -1 : 1;
    for (let i = -2; i <= 2; i++) {
      if (i === 0) continue;
      const bi = (side * 4 + i + 2) % brands.length;
      const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.4), boardMats[bi]);
      const along = i * 22 * LS;
      const inset = half - 0.05;
      if (side < 2) {
        board.position.set(along, wallH + 0.9, s * inset);
        board.rotation.y = s < 0 ? 0 : Math.PI;
      } else {
        board.position.set(s * inset, wallH + 0.9, along);
        board.rotation.y = s < 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      group.add(board);
    }
  }

  // --- Obstacles: painted shipping containers with company liveries
  const rust = pbr('rusty_metal_02', 1, aniso);
  const liveries: { color: number; name: string; text: string }[] = [
    { color: 0xb3261e, name: 'MERIDIAN', text: '#f4f1ea' },
    { color: 0x1d5fa8, name: 'KOBALT LINE', text: '#f4f1ea' },
    { color: 0x2e7d4f, name: 'EVERGROVE', text: '#f4f1ea' },
    { color: 0xe0a21a, name: 'SUNHAUL', text: '#1a1a1a' },
    { color: 0xd8571e, name: 'BLAZE CARGO', text: '#ffffff' },
    { color: 0x1f8a8a, name: 'TIDEWAY', text: '#f4f1ea' },
  ];
  const addContainer = (x: number, z: number, rotated: boolean, li: number, stack = 1) => {
    const L = 12.2;
    const W = 2.44;
    const H = 2.6;
    for (let k = 0; k < stack; k++) {
      const lv = liveries[(li + k * 3) % liveries.length];
      const mat = new THREE.MeshStandardMaterial({
        map: containerTexture(lv.color, lv.name, lv.text),
        normalMap: rust.normalMap,
        roughnessMap: rust.roughnessMap,
        roughness: 0.85,
        metalness: 0.35,
      });
      const geo = containerGeometry(L, W, H);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, H / 2 + k * H, z);
      if (rotated) m.rotation.y = Math.PI / 2;
      if (k > 0) m.rotation.y += (Math.random() - 0.5) * 0.04;
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    const hx = (rotated ? W : L) / 2;
    const hz = (rotated ? L : W) / 2;
    boxes.push({ minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz });
  };

  addContainer(-30 * LS, -30 * LS, false, 0, 2);
  addContainer(30 * LS, 30 * LS, false, 1, 2);
  addContainer(30 * LS, -30 * LS, true, 2);
  addContainer(-30 * LS, 30 * LS, true, 3);
  addContainer(-45 * LS, 0, true, 4);
  addContainer(45 * LS, 0, true, 5);

  // painted hazard blocks (yellow/black chevrons on the sides, worn concrete top)
  const chevron = hazardTexture();
  const blockMats = new Map<number, THREE.Material[]>();
  const addBlock = (x: number, z: number, sx: number, sz: number, h = 1.2) => {
    const key = Math.max(sx, sz);
    if (!blockMats.has(key)) {
      void chevron;
      // concrete test barrier: stencilled bay number over a chevron foot band
      const tex = barrierSideTexture();
      const sideM = new THREE.MeshStandardMaterial({ map: tex, normalMap: conNor, roughness: 0.8 });
      const topM = new THREE.MeshStandardMaterial({ color: 0x8d8d88, normalMap: conNor, roughnessMap: conRough, roughness: 1 });
      blockMats.set(key, [sideM, topM]);
    }
    const [side, top] = blockMats.get(key)!;
    const g = new THREE.BoxGeometry(sx, h, sz);
    const m = new THREE.Mesh(g, [side, side, top, top, side, side]);
    m.position.set(x, h / 2, z);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    boxes.push({ minX: x - sx / 2, maxX: x + sx / 2, minZ: z - sz / 2, maxZ: z + sz / 2 });
    // tyre stacks capping both ends
    const along = sx > sz;
    for (const e of [-1, 1]) {
      const tx = along ? x + e * (sx / 2 + 0.55) : x;
      const tz = along ? z : z + e * (sz / 2 + 0.55);
      tyreStack(group, tx, tz, e > 0 ? 0xff6a1a : 0x19a3ff);
      boxes.push({ minX: tx - 0.5, maxX: tx + 0.5, minZ: tz - 0.5, maxZ: tz + 0.5 });
    }
  };
  addBlock(0, -24 * LS, 10, 1.4);
  addBlock(0, 24 * LS, 10, 1.4);
  addBlock(-24 * LS, 0, 1.4, 10);
  addBlock(24 * LS, 0, 1.4, 10);
  // outer pinwheel of hazard blocks to give the (bigger) corners some cover
  if (LS > 1) {
    addBlock(54, 50, 10, 1.4);
    addBlock(-54, -50, 10, 1.4);
    addBlock(50, -54, 1.4, 10);
    addBlock(-50, 54, 1.4, 10);
  }

  // central control tower with LED bands
  {
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x59606b, metalness: 0.35, roughness: 0.55, roughnessMap: conRough, normalMap: conNor });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x10202c, metalness: 0.2, roughness: 0.05, clearcoat: 1, envMapIntensity: 1.6 });
    const led = new THREE.MeshStandardMaterial({ color: 0x220800, emissive: 0xff6a1a, emissiveIntensity: 3.2 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 5), towerMat);
    base.position.y = 1.5;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.2, 6.2), glassMat);
    cab.position.y = 4.1;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.35, 6.8), towerMat);
    roof.position.y = 5.4;
    const band1 = new THREE.Mesh(new THREE.BoxGeometry(5.06, 0.12, 5.06), led);
    band1.position.y = 2.9;
    const band2 = new THREE.Mesh(new THREE.BoxGeometry(6.86, 0.1, 6.86), led);
    band2.position.y = 5.2;
    for (const mm of [base, cab, roof]) mm.castShadow = mm.receiveShadow = true;
    group.add(base, cab, roof, band1, band2);
    boxes.push({ minX: -2.5, maxX: 2.5, minZ: -2.5, maxZ: 2.5 });
  }

  // painted ground zones: four coloured quadrant pads + spawn boxes
  const zoneCols = [0xff6a1a, 0x19d3ff, 0x3cff9e, 0xffd23f];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 4.6, 48),
      new THREE.MeshStandardMaterial({ color: zoneCols[i], roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(Math.cos(a) * 36 * LS, 0.012, Math.sin(a) * 36 * LS);
    group.add(pad);
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(4.2, 48),
      new THREE.MeshStandardMaterial({ color: zoneCols[i], roughness: 0.85, transparent: true, opacity: 0.18, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.copy(pad.position);
    group.add(fill);
  }

  // traffic cones for detail (no collision)
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff5a14, roughness: 0.55 });
  const coneBand = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
  const coneGeo = new THREE.ConeGeometry(0.22, 0.7, 20);
  const bandGeo = new THREE.CylinderGeometry(0.13, 0.155, 0.1, 20);
  const baseGeo = new THREE.BoxGeometry(0.5, 0.05, 0.5);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const c = new THREE.Group();
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.y = 0.38;
    const band = new THREE.Mesh(bandGeo, coneBand);
    band.position.y = 0.45;
    const base = new THREE.Mesh(baseGeo, coneMat);
    base.position.y = 0.025;
    c.add(cone, band, base);
    c.position.set(Math.cos(a) * 9.5 * LS, 0, Math.sin(a) * 9.5 * LS);
    c.traverse((o) => ((o as THREE.Mesh).castShadow = true));
    group.add(c);
  }

  // floodlight poles in the corners
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.8, roughness: 0.35 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 3 });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 16, 12), poleMat);
      pole.position.set(sx * (half + 4), 8, sz * (half + 4));
      pole.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 1), poleMat);
      head.position.set(sx * (half + 3.4), 16, sz * (half + 3.4));
      head.lookAt(0, 0, 0);
      const lamp = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.4), lampMat);
      lamp.position.copy(head.position).add(new THREE.Vector3(-sx, -0.5, -sz).multiplyScalar(0.4));
      lamp.lookAt(0, 0, 0);
      group.add(pole, head, lamp);
    }

  const spawns = [];
  // 16 spawns: outer ring between the containers + inner ring offset by half a step
  for (const [r, n, off] of [[36 * LS, 8, Math.PI / 8], [18 * LS, 8, 0]] as const) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + off;
      spawns.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) });
    }
  }

  // merge the many small static decor meshes (posts, cones, tyres, boards, dashes...) into one mesh per material
  mergeStatic(group, ground);
  // painted test markings, kerbs, cones, puddles and the dressed centre pod (visual only)
  dressProvingArena(group, half);
  // facility surroundings outside the walls (visual only, no colliders)
  buildProvingSurrounds(group, half, aniso, fenceTex);

  return { group, boxes, half, spawns };
}

/** Scale a box geometry's UVs by its real size so textures keep real-world scale. */
function fixBoxUV(geo: THREE.BoxGeometry, metersPerTile: number) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    let u: number;
    let v: number;
    if (ny > 0.5) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (nx > 0.5) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv.setXY(i, u / metersPerTile, v / metersPerTile);
  }
}

/** Container with corrugation made from vertical ribs. */
function containerGeometry(L: number, W: number, H: number) {
  const geo = new THREE.BoxGeometry(L, H, W, 48, 1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (Math.abs(Math.abs(z) - W / 2) < 1e-3 && Math.abs(Math.abs(x) - L / 2) > 1e-3) {
      const rib = Math.sign(z) * 0.04 * Math.sign(Math.sin((x / L) * 48 * Math.PI));
      pos.setZ(i, z + rib);
    }
  }
  geo.computeVertexNormals();
  fixBoxUV(geo as THREE.BoxGeometry, 3);
  return geo;
}

function hazardTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 16;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f1b800';
  g.fillRect(0, 0, 64, 16);
  g.fillStyle = '#16161a';
  for (let x = -16; x < 64; x += 16) {
    g.beginPath();
    g.moveTo(x, 16);
    g.lineTo(x + 8, 0);
    g.lineTo(x + 16, 0);
    g.lineTo(x + 8, 16);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Jersey barrier cross-section extruded along X. */
function jerseyGeometry(L: number, H: number, T: number) {
  const sh = new THREE.Shape();
  const b = T / 2;
  sh.moveTo(-b, 0);
  sh.lineTo(-b, 0.08);
  sh.lineTo(-b * 0.62, 0.32);
  sh.lineTo(-b * 0.25, H);
  sh.lineTo(b * 0.25, H);
  sh.lineTo(b * 0.62, 0.32);
  sh.lineTo(b, 0.08);
  sh.lineTo(b, 0);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: L, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 });
  g.translate(0, 0, -L / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

const tyreMats = new Map<number, THREE.Material>();
const tyreMat = (c: number, rough: number) => {
  let m = tyreMats.get(c);
  if (!m) tyreMats.set(c, (m = new THREE.MeshStandardMaterial({ color: c, roughness: rough })));
  return m;
};
function tyreStack(group: THREE.Group, x: number, z: number, band: number) {
  const tyre = new THREE.TorusGeometry(0.36, 0.16, 10, 20).rotateX(Math.PI / 2);
  const rubber = tyreMat(0x18181a, 0.95);
  const bandMat = tyreMat(band, 0.6);
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Mesh(tyre, i === 1 || i === 3 ? bandMat : rubber);
    t.position.set(x, 0.16 + i * 0.3, z);
    t.castShadow = true;
    group.add(t);
  }
}

function containerTexture(color: number, name: string, text: string) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d')!;
  const col = new THREE.Color(color);
  g.fillStyle = `#${col.getHexString()}`;
  g.fillRect(0, 0, 1024, 256);
  // corrugation shading
  for (let x = 0; x < 1024; x += 21) {
    const grd = g.createLinearGradient(x, 0, x + 21, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0.10)');
    grd.addColorStop(0.5, 'rgba(0,0,0,0.0)');
    grd.addColorStop(1, 'rgba(0,0,0,0.18)');
    g.fillStyle = grd;
    g.fillRect(x, 0, 21, 256);
  }
  // rust streaks + grime
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 60;
    const h = 30 + Math.random() * 160;
    const grd = g.createLinearGradient(0, y, 0, y + h);
    grd.addColorStop(0, `rgba(${90 + Math.random() * 40},${40 + Math.random() * 20},20,${0.15 + Math.random() * 0.25})`);
    grd.addColorStop(1, 'rgba(80,40,20,0)');
    g.fillStyle = grd;
    g.fillRect(x, y, 2 + Math.random() * 5, h);
  }
  const bottom = g.createLinearGradient(0, 180, 0, 256);
  bottom.addColorStop(0, 'rgba(40,30,20,0)');
  bottom.addColorStop(1, 'rgba(40,30,20,0.45)');
  g.fillStyle = bottom;
  g.fillRect(0, 180, 1024, 76);
  // frame rails
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(0, 0, 1024, 10);
  g.fillRect(0, 246, 1024, 10);
  // brand
  g.fillStyle = text;
  g.font = 'italic 900 104px "Saira Extra Condensed", Impact, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(name, 60, 120);
  g.font = 'bold 26px Arial, sans-serif';
  g.globalAlpha = 0.8;
  g.fillText(`${name.slice(0, 4).replace(/ /g, 'X')}U ${Math.floor(100000 + Math.random() * 899999)} 4`, 790, 40);
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function brandTexture(name: string, accent: string) {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 100;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d1118';
  g.fillRect(0, 0, 640, 100);
  g.fillStyle = accent;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(90, 0);
  g.lineTo(60, 100);
  g.lineTo(0, 100);
  g.fill();
  g.fillStyle = '#f3f5f8';
  g.font = 'italic 900 62px "Saira Extra Condensed", Impact, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(name, 120, 54);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function fenceTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(220,225,232,0.85)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath();
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Merges every plain single-material mesh under `group` (except `keep`) into one mesh per material + shadow flags. */
function mergeStatic(group: THREE.Group, keep: THREE.Object3D) {
  group.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; cast: boolean; receive: boolean; geos: THREE.BufferGeometry[]; src: THREE.Mesh[] }>();
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || m === keep || Array.isArray(m.material)) return;
    const key = `${m.material.uuid}|${m.castShadow}|${m.receiveShadow}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { mat: m.material, cast: m.castShadow, receive: m.receiveShadow, geos: [], src: [] }));
    let g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    g.morphAttributes = {};
    g.clearGroups();
    b.geos.push(g);
    b.src.push(m);
  });
  for (const b of buckets.values()) {
    if (b.src.length < 2) continue;
    const merged = mergeGeometries(b.geos, false);
    if (!merged) continue;
    for (const m of b.src) m.removeFromParent();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, b.mat);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.receive;
    group.add(mesh);
  }
}

/** Side of the concrete test barriers: worn concrete, stencilled ID, yellow/black chevron foot band. */
function barrierSideTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#a8a49c';
  g.fillRect(0, 0, 1024, 128);
  for (let i = 0; i < 2500; i++) {
    const v = 120 + Math.random() * 80;
    g.fillStyle = `rgba(${v},${v * 0.98},${v * 0.94},0.35)`;
    g.fillRect(Math.random() * 1024, Math.random() * 128, 2 + Math.random() * 6, 1 + Math.random() * 3);
  }
  // chevron foot band
  g.save();
  g.beginPath();
  g.rect(0, 92, 1024, 36);
  g.clip();
  g.fillStyle = '#e8b10f';
  g.fillRect(0, 92, 1024, 36);
  g.fillStyle = '#16161a';
  for (let x = -40; x < 1064; x += 48) {
    g.beginPath();
    g.moveTo(x, 128);
    g.lineTo(x + 24, 128);
    g.lineTo(x + 48, 92);
    g.lineTo(x + 24, 92);
    g.closePath();
    g.fill();
  }
  g.restore();
  // stencils
  g.fillStyle = 'rgba(28,28,32,0.85)';
  g.font = '900 46px Arial Black, Arial, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText('PG  TEST BAY', 300, 48);
  g.fillText('NO PARKING', 760, 48);
  g.fillStyle = '#c8202b';
  g.fillRect(500, 26, 46, 46);
  // grime at the top edge
  const gr = g.createLinearGradient(0, 0, 0, 30);
  gr.addColorStop(0, 'rgba(40,35,30,0.45)');
  gr.addColorStop(1, 'rgba(40,35,30,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 1024, 30);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
