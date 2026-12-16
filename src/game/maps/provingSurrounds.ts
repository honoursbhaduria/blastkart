import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Batcher, bannerTex, canvasTex, containerGeometry, containerLivery, paintNoise, pbr, rng, worldUV, xform } from './common';

/*
 * PROVING GROUNDS — surroundings (everything outside the arena walls; purely visual, no colliders).
 * A daytime vehicle test facility:
 *   north (-z): pit lane apron, 11-bay team garage block with hospitality glazing, roof timing board,
 *               RACE CONTROL tower at the west end
 *   south (+z): covered spectator grandstand with a sparse crowd and hospitality cabins
 *   east  (+x): NOVA FUEL station, safety / service vehicle park, storage containers
 *   west  (-x): paddock with team transporters, awnings and tyre racks
 *   ring:       tarmac apron, gravel run-offs + tyre walls at the corners, perimeter service road,
 *               security fence with light masts, grass infield
 *   far:        conifer treeline, rolling hills, wind farm on the ridge, hazy industrial skyline
 * Static geometry is merged per material (Batcher); tyres, trees, crowd, posts and rotors are instanced.
 */

let rotors: { mesh: THREE.InstancedMesh; hubs: { pos: THREE.Vector3; yaw: number; phase: number; speed: number }[] } | null = null;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3(1, 1, 1);

/** Spins the wind-farm rotors (called from the map's update hook). */
export function updateProvingSurrounds(time: number) {
  if (!rotors) return;
  rotors.hubs.forEach((h, i) => {
    _e.set(0, h.yaw, h.phase + time * h.speed, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(h.pos, _q, _s);
    rotors!.mesh.setMatrixAt(i, _m);
  });
  rotors.mesh.instanceMatrix.needsUpdate = true;
}

/* ------------------------------------------------------------------ textures */

function grassTexture() {
  const r = rng(91);
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#5d7a3a';
    g.fillRect(0, 0, w, h);
    paintNoise(g, w, h, r, ['#4c6a2e', '#6f8c45', '#7d8f4a', '#56703a'], 900, 6, 40, 0.18);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(40,60,20,0.35)' : 'rgba(150,170,90,0.25)';
      g.fillRect(r() * w, r() * h, 1, 2 + r() * 3);
    }
  });
}

function gravelTexture() {
  const r = rng(92);
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#b3a58c';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7000; i++) {
      const v = 120 + r() * 110;
      g.fillStyle = `rgba(${v},${v * 0.93},${v * 0.82},0.9)`;
      const s = 1 + r() * 2.5;
      g.fillRect(r() * w, r() * h, s, s);
    }
  });
}

function rollerDoorTexture(team: string, col: string, num: number) {
  return canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#c9ccd0';
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(0, y, w, 2);
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(0, y + 2, w, 1);
    }
    g.fillStyle = col;
    g.fillRect(0, h * 0.34, w, h * 0.32);
    g.fillStyle = '#ffffff';
    g.font = '900 54px Arial Black, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(team, w * 0.42, h * 0.5);
    g.font = '900 64px Arial Black, Arial, sans-serif';
    g.fillText(String(num).padStart(2, '0'), w * 0.88, h * 0.5);
    g.fillStyle = 'rgba(30,30,30,0.5)';
    g.fillRect(0, h - 10, w, 10);
  });
}

function glassTexture() {
  const r = rng(93);
  return canvasTex(256, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#2b4357');
    gr.addColorStop(1, '#13202b');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#9aa3aa';
    for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 3, h);
    g.fillRect(0, 0, w, 4);
    g.fillRect(0, h - 4, w, 4);
    for (let i = 0; i < 14; i++) {
      g.fillStyle = `rgba(255,236,190,${0.15 + r() * 0.35})`;
      g.fillRect(Math.floor(r() * 8) * 32 + 6, 20 + r() * 60, 20, 30 + r() * 30);
    }
  });
}

function timingTexture() {
  return canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = '#07090c';
    g.fillRect(0, 0, w, h);
    g.font = 'bold 44px monospace';
    g.textBaseline = 'middle';
    const rows = [
      ['1', 'VORTEX', '1:12.408'],
      ['2', 'WRAITH', '1:12.771'],
      ['3', 'MAKO', '1:13.015'],
      ['4', 'CINDER', '1:13.390'],
    ];
    rows.forEach(([p, n, t], i) => {
      const y = 34 + i * 58;
      g.fillStyle = '#ffcc1a';
      g.fillText(p, 24, y);
      g.fillStyle = '#e8f0f5';
      g.fillText(n, 90, y);
      g.fillStyle = i === 0 ? '#ff3bd0' : '#33ff88';
      g.fillText(t, 620, y);
    });
    g.fillStyle = '#ff5a14';
    g.fillRect(w - 120, 0, 120, h);
    g.fillStyle = '#ffffff';
    g.font = '900 34px Arial Black, Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('LAP', w - 60, h * 0.32);
    g.font = '900 72px Arial Black, Arial, sans-serif';
    g.fillText('14', w - 60, h * 0.64);
  });
}

function signTexture(main: string, sub: string, bg: string, fg: string, accent: string) {
  return canvasTex(1024, 192, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = accent;
    g.fillRect(0, h - 18, w, 18);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 92px Arial Black, Arial, sans-serif';
    g.fillText(main, w / 2, h * 0.4, w - 60);
    g.font = 'bold 30px Arial, sans-serif';
    g.fillStyle = accent;
    g.fillText(sub, w / 2, h * 0.8, w - 60);
  });
}

function vehicleLivery(base: string, stripe: string, text: string) {
  return canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    g.fillStyle = stripe;
    g.fillRect(0, h * 0.55, w, h * 0.16);
    g.fillStyle = stripe;
    g.font = '900 40px Arial Black, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, h * 0.3);
  });
}

/* ------------------------------------------------------------------ geometry helpers */

function tyreStackGeo(n: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const t = new THREE.TorusGeometry(0.34, 0.15, 6, 14).rotateX(Math.PI / 2);
    t.translate(0, 0.15 + i * 0.3, 0);
    parts.push(t);
  }
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  parts.forEach((p) => p.dispose());
  return g;
}

function coloured(geo: THREE.BufferGeometry, c: THREE.ColorRepresentation) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const col = new THREE.Color(c);
  const a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) (a[i] = col.r), (a[i + 1] = col.g), (a[i + 2] = col.b);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

function conifer() {
  const trunk = coloured(new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(0, 1.5, 0), 0x4a3424);
  const c1 = coloured(new THREE.ConeGeometry(3.2, 6.5, 7).translate(0, 5.2, 0), 0x2f4a26);
  const c2 = coloured(new THREE.ConeGeometry(2.4, 5.5, 7).translate(0, 8.6, 0), 0x3a5a2c);
  const c3 = coloured(new THREE.ConeGeometry(1.4, 3.8, 7).translate(0, 11.6, 0), 0x45682f);
  return mergeGeometries([trunk, c1, c2, c3])!;
}

function broadleaf() {
  const trunk = coloured(new THREE.CylinderGeometry(0.3, 0.45, 4, 6).translate(0, 2, 0), 0x51392a);
  const crown = coloured(new THREE.IcosahedronGeometry(3.6, 0).scale(1, 0.85, 1).translate(0, 6.6, 0), 0x557a33);
  const crown2 = coloured(new THREE.IcosahedronGeometry(2.6, 0).translate(1.6, 7.6, 0.8), 0x648a3a);
  return mergeGeometries([trunk, crown, crown2])!;
}

/** Ring of rolling hills (vertex coloured), radius r0..r1. */
function hillsGeometry(r0: number, r1: number) {
  const segA = 120;
  const segR = 7;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const near = new THREE.Color(0x5f7c3c);
  const far = new THREE.Color(0x8c9fa8);
  const ridge = new THREE.Color(0x6d7f4a);
  for (let j = 0; j <= segR; j++) {
    const t = j / segR;
    const rr = r0 + (r1 - r0) * t;
    for (let i = 0; i <= segA; i++) {
      const a = (i / segA) * Math.PI * 2;
      const n =
        Math.sin(a * 3 + 1.3) * 0.5 + Math.sin(a * 7 + 0.4) * 0.3 + Math.sin(a * 13 + 2.1) * 0.15 + Math.sin(a * 23) * 0.06;
      const prof = Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5); // rises from the base, flattens at the back
      const hgt = Math.max(0, prof * (34 + n * 20) * (0.7 + 0.3 * Math.sin(t * 5 + a * 2)));
      pos.push(Math.cos(a) * rr, hgt - 0.5, Math.sin(a) * rr);
      const c = near.clone().lerp(ridge, Math.min(1, hgt / 40)).lerp(far, t * 0.85);
      col.push(c.r, c.g, c.b);
    }
  }
  const row = segA + 1;
  for (let j = 0; j < segR; j++)
    for (let i = 0; i < segA; i++) {
      const a = j * row + i;
      idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Traffic cones (orange + reflective band), one instanced draw call. Visual only. */
export function coneInstances(list: { x: number; z: number; s?: number }[], cast = true) {
  const body = coloured(new THREE.ConeGeometry(0.2, 0.62, 12).translate(0, 0.36, 0), 0xff5a14);
  const band = coloured(new THREE.CylinderGeometry(0.125, 0.15, 0.1, 12).translate(0, 0.42, 0), 0xf2f2f2);
  const base = coloured(new THREE.BoxGeometry(0.46, 0.05, 0.46).translate(0, 0.025, 0), 0xe24e10);
  const im = new THREE.InstancedMesh(mergeGeometries([body, band, base])!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), list.length);
  list.forEach((c, i) => im.setMatrixAt(i, _m.makeScale(c.s ?? 1, c.s ?? 1, c.s ?? 1).setPosition(c.x, 0, c.z)));
  im.castShadow = cast;
  im.computeBoundingSphere();
  return im;
}

/**
 * Draw-call reduction: plain-colour (untextured, opaque, non-emissive) merged meshes are re-merged into a
 * couple of vertex-coloured meshes (one dielectric, one metallic) so each colour no longer costs a draw call.
 */
function collapseFlat(group: THREE.Group, meshes: THREE.Mesh[]) {
  const buckets = new Map<string, { geos: THREE.BufferGeometry[]; metal: boolean; rough: number; n: number; cast: boolean; receive: boolean }>();
  for (const m of meshes) {
    const mat = m.material as THREE.MeshStandardMaterial;
    if (!mat.isMeshStandardMaterial || (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) continue;
    if (mat.map || mat.transparent || mat.polygonOffset || mat.side !== THREE.FrontSide || mat.normalMap || mat.roughnessMap) continue;
    if (mat.emissive.r + mat.emissive.g + mat.emissive.b > 0) continue;
    const metal = mat.metalness >= 0.45;
    const key = `${metal}|${m.castShadow}|${m.receiveShadow}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { geos: [], metal, rough: 0, n: 0, cast: m.castShadow, receive: m.receiveShadow }));
    const g = m.geometry;
    const c = mat.color;
    const cnt = g.attributes.position.count;
    const col = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    b.geos.push(g);
    b.rough += mat.roughness * cnt;
    b.n += cnt;
    group.remove(m);
  }
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    if (!merged) continue;
    for (const g of b.geos) g.dispose();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      merged,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: b.rough / b.n, metalness: b.metal ? 0.7 : 0.12 }),
    );
    mesh.castShadow = b.cast;
    mesh.receiveShadow = b.receive;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
}

/**
 * Draw-call reduction for the signage / livery / door materials: every opaque merged mesh whose material is a
 * single canvas texture sampled inside [0,1] is packed into one atlas (per metal / shadow bucket), with UVs remapped.
 */
function atlasTextured(group: THREE.Group, meshes: THREE.Mesh[]) {
  type Item = { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; img: HTMLCanvasElement; w: number; h: number; x: number; y: number };
  const byKey = new Map<string, Item[]>();
  const imgSize = new Map<HTMLCanvasElement, { w: number; h: number }>();
  for (const m of meshes) {
    const mat = m.material as THREE.MeshStandardMaterial;
    if (!mat.isMeshStandardMaterial || !mat.map || mat.transparent || mat.polygonOffset || mat.normalMap || mat.roughnessMap || mat.side !== THREE.FrontSide) continue;
    const img = mat.map.image as HTMLCanvasElement;
    if (!(img instanceof HTMLCanvasElement)) continue;
    const t = mat.map;
    if (t.repeat.x !== 1 || t.repeat.y !== 1 || t.offset.x !== 0 || t.offset.y !== 0 || t.rotation !== 0) continue;
    const uv = m.geometry.attributes.uv;
    let ok = true;
    for (let i = 0; i < uv.count && ok; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) ok = false;
    }
    if (!ok) continue;
    // scale each source so its long side is at most 512 px
    const k = Math.min(1, 512 / Math.max(img.width, img.height));
    imgSize.set(img, { w: Math.max(4, Math.round(img.width * k)), h: Math.max(4, Math.round(img.height * k)) });
    const key = `${mat.metalness >= 0.25}|${m.castShadow}|${m.receiveShadow}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push({ mesh: m, mat, img, w: 0, h: 0, x: 0, y: 0 });
  }
  const S = 2048, PAD = 4;
  for (const [key, items] of byKey) {
    if (items.length < 2) continue;
    // shelf-pack unique images
    const uniq = [...new Set(items.map((i) => i.img))].sort((a, b) => imgSize.get(b)!.h - imgSize.get(a)!.h);
    const place = new Map<HTMLCanvasElement, { x: number; y: number; w: number; h: number }>();
    let x = 0, y = 0, rowH = 0, scale = 1;
    for (let attempt = 0; attempt < 6; attempt++) {
      place.clear();
      x = 0; y = 0; rowH = 0;
      let fits = true;
      for (const img of uniq) {
        const sz = imgSize.get(img)!;
        const w = Math.round(sz.w * scale), h = Math.round(sz.h * scale);
        if (x + w + PAD > S) { x = 0; y += rowH + PAD; rowH = 0; }
        if (y + h > S) { fits = false; break; }
        place.set(img, { x, y, w, h });
        x += w + PAD;
        rowH = Math.max(rowH, h);
      }
      if (fits) break;
      scale *= 0.8;
    }
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const g = c.getContext('2d')!;
    for (const [img, p] of place) {
      // bleed edges so mip/bilinear sampling does not pick up neighbours
      g.drawImage(img, p.x - 2, p.y - 2, p.w + 4, p.h + 4);
      g.drawImage(img, p.x, p.y, p.w, p.h);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.flipY = true;
    const geos: THREE.BufferGeometry[] = [];
    let rough = 0, metal = 0, n = 0;
    for (const it of items) {
      const p = place.get(it.img);
      if (!p) continue;
      const geo = it.mesh.geometry;
      const uv = geo.attributes.uv;
      const u0 = (p.x + 0.5) / S, uw = (p.w - 1) / S;
      // canvas textures are flipY: v=1 is the canvas top row
      const vTop = 1 - (p.y + 0.5) / S, vh = (p.h - 1) / S;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * uw, vTop - (1 - uv.getY(i)) * vh);
      uv.needsUpdate = true;
      const col = it.mat.color;
      const cnt = geo.attributes.position.count;
      const ca = new Float32Array(cnt * 3);
      for (let i = 0; i < cnt; i++) { ca[i * 3] = col.r; ca[i * 3 + 1] = col.g; ca[i * 3 + 2] = col.b; }
      geo.setAttribute('color', new THREE.BufferAttribute(ca, 3));
      geos.push(geo);
      rough += it.mat.roughness * cnt;
      metal += it.mat.metalness * cnt;
      n += cnt;
      group.remove(it.mesh);
    }
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: rough / n, metalness: metal / n }));
    const [, cast, receive] = key.split('|');
    mesh.castShadow = cast === 'true';
    mesh.receiveShadow = receive === 'true';
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
}

/* ------------------------------------------------------------------ build */

export function buildProvingSurrounds(group: THREE.Group, half: number, aniso: number, fenceMap: THREE.Texture) {
  const H = half;
  const B = new Batcher();
  const r = rng(4711);

  // ---- materials (shared)
  const asphalt = pbr('asphalt_02', { aniso, color: 0x9a9a98 });
  const concrete = pbr('concrete_floor_worn_001', { aniso, color: 0xc9c4ba });
  const concreteDark = pbr('concrete_floor_worn_001', { aniso, color: 0x8d8a84 });
  const grass = new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 1 });
  grass.map!.anisotropy = aniso;
  const gravel = new THREE.MeshStandardMaterial({ map: gravelTexture(), roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const deco = (color: number) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const paintWhite = deco(0xe6e3da);
  const paintYellow = deco(0xe8b10f);
  const wallPanel = new THREE.MeshStandardMaterial({ color: 0xd8dadc, roughness: 0.6, metalness: 0.15 });
  const wallDark = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.55, metalness: 0.3 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.5 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d939a, roughness: 0.4, metalness: 0.75 });
  const glass = new THREE.MeshStandardMaterial({ map: glassTexture(), roughness: 0.12, metalness: 0.5, envMapIntensity: 1.3 });
  const glassPlain = new THREE.MeshStandardMaterial({ color: 0x1d3040, roughness: 0.08, metalness: 0.6, envMapIntensity: 1.4 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 2.2 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.9 });
  const seatA = new THREE.MeshStandardMaterial({ color: 0x1f5fb8, roughness: 0.6 });
  const seatB = new THREE.MeshStandardMaterial({ color: 0xe9eaec, roughness: 0.6 });
  const canvasRoof = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.7, side: THREE.DoubleSide });
  const wet = new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.55, envMapIntensity: 1.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const doorShed = new THREE.MeshStandardMaterial({ map: rollerDoorTexture('TECH', '#3a4048', 1), roughness: 0.55, metalness: 0.25 });
  const padMats = [0, 1].map((i) => new THREE.MeshStandardMaterial({ map: signTexture(i ? 'SKID PAD B' : 'SKID PAD A', 'WET HANDLING  ·  R 9 M', '#ffd23f', '#14181e', '#14181e'), roughness: 0.6 }));
  const paintBox = (i: number) => padMats[i];
  // peaked marquee tent (12 x 11 m)
  const marquee = (() => {
    const roof = new THREE.ConeGeometry(8.4, 2.6, 4, 1, true).rotateY(Math.PI / 4).scale(1, 1, 0.92).translate(0, 4.4, 0);
    const walls = new THREE.BoxGeometry(12, 3.1, 11).translate(0, 1.55, 0);
    walls.deleteAttribute('uv');
    roof.deleteAttribute('uv');
    return mergeGeometries([roof.toNonIndexed(), walls.toNonIndexed()])!;
  })();
  const chevGeo = (() => {
    const sh = new THREE.Shape();
    sh.moveTo(-3, 0); sh.lineTo(0, 1.4); sh.lineTo(3, 0); sh.lineTo(3, 0.7); sh.lineTo(0, 2.1); sh.lineTo(-3, 0.7); sh.closePath();
    return new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2);
  })();

  // ---------------------------------------------------------------- ground
  {
    // grass out to the hills
    const gg = new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2);
    worldUV(gg, 9);
    const gm = new THREE.Mesh(gg, grass);
    gm.position.y = -0.04;
    gm.receiveShadow = true;
    group.add(gm);
    // tarmac apron ring (the arena pad already covers +-(H+20)) and the perimeter service road
    const A = H + 28;
    const apron = (x: number, z: number, w: number, d: number, m: THREE.Material, y = 0.0, tile = 8) =>
      B.add(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m, xform(x, y, z), { uv: tile, receive: true });
    // (the arena's own asphalt pad covers +-(H + 20); these start where it ends so nothing z-fights)
    apron(0, -(H + 29), A * 2, 18, asphalt); // behind / under the garages
    apron(0, H + 27, A * 2, 14, concrete); // grandstand forecourt
    apron(H + 31, 0, 22, (H + 20) * 2, asphalt); // service park + fuel
    apron(-(H + 31), 0, 22, (H + 20) * 2, concrete); // paddock
    const R0 = H + 66;
    for (const s of [-1, 1]) {
      apron(0, s * R0, R0 * 2 + 8, 8, asphalt, 0.005, 7);
      apron(s * R0, 0, 8, R0 * 2 - 8, asphalt, 0.005, 7);
    }
    // centre line on the service road
    for (let t = -R0 + 4; t < R0 - 4; t += 6)
      for (const s of [-1, 1]) {
        B.add(new THREE.PlaneGeometry(2.6, 0.18).rotateX(-Math.PI / 2), paintWhite, xform(t, 0.012, s * R0), { receive: true });
        B.add(new THREE.PlaneGeometry(0.18, 2.6).rotateX(-Math.PI / 2), paintWhite, xform(s * R0, 0.012, t), { receive: true });
      }
    // gravel run-offs + painted kerb lines outside each corner
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        B.add(new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2), gravel, xform(sx * (H + 11), 0.006, sz * (H + 11)), { uv: 4, receive: true });
      }
    // pit lane: white lane edge + yellow speed-limit line + painted pit boxes
    const pz = -(H + 9);
    B.add(new THREE.PlaneGeometry(132, 0.3).rotateX(-Math.PI / 2), paintWhite, xform(0, 0.012, -(H + 4)), { receive: true });
    B.add(new THREE.PlaneGeometry(132, 0.3).rotateX(-Math.PI / 2), paintYellow, xform(0, 0.012, -(H + 13.5)), { receive: true });
    for (let i = 0; i < 11; i++) {
      const x = -60 + i * 12;
      for (const e of [-4.5, 4.5]) B.add(new THREE.PlaneGeometry(0.22, 7).rotateX(-Math.PI / 2), paintWhite, xform(x + e, 0.012, pz), { receive: true });
      B.add(new THREE.PlaneGeometry(9.2, 0.22).rotateX(-Math.PI / 2), paintWhite, xform(x, 0.012, pz + 3.5), { receive: true });
    }
  }

  // ---------------------------------------------------------------- north: team garages + race control
  {
    const zf = -(H + 16); // garage front face
    const D = 14;
    const zc = zf - D / 2;
    const W = 132;
    // ground floor shell, upper hospitality floor, roof slab with front overhang
    B.box(wallPanel, 0, 3.25, zc, W, 6.5, D, { cast: false, uv: 4 });
    B.box(glass, 0, 8.3, zc - 0.5, W, 3.6, D - 1, { luv: 4 });
    B.box(wallDark, 0, 10.4, zc + 0.6, W + 1, 0.5, D + 2.2, { cast: false });
    B.box(accent, 0, 10.05, zf + 1.66, W + 1, 0.22, 0.12);
    // balcony + railing in front of the glazing
    B.box(concreteDark, 0, 6.6, zf + 0.9, W, 0.25, 1.8, { uv: 3 });
    B.box(steel, 0, 7.6, zf + 1.75, W, 0.06, 0.06);
    for (let x = -W / 2; x <= W / 2; x += 2) B.box(steel, x, 7.1, zf + 1.75, 0.05, 1.0, 0.05);
    // bay pillars + roller doors in team colours
    const teams: [string, string][] = [
      ['VORTEX', '#c8202b'], ['KESTREL', '#1d5fa8'], ['NOVA', '#ff6a1a'], ['IRONCLAD', '#2e7d4f'], ['APEX', '#e0a21a'], ['VOLTLINE', '#7a3fc4'],
    ];
    const doorMats = teams.map(([t, c], i) => new THREE.MeshStandardMaterial({ map: rollerDoorTexture(t, c, i * 2 + 3), roughness: 0.55, metalness: 0.25 }));
    for (let i = 0; i <= 11; i++) B.box(concreteDark, -W / 2 + i * 12, 3.25, zf + 0.25, 1.0, 6.5, 0.5, { cast: false, uv: 3 });
    for (let i = 0; i < 11; i++) {
      const x = -60 + i * 12;
      B.add(new THREE.PlaneGeometry(10, 5.2), doorMats[i % doorMats.length], xform(x, 2.6, zf + 0.02));
      B.box(wallDark, x, 5.5, zf + 0.06, 10.6, 0.5, 0.12);
    }
    // roof sponsor fascia + facility sign
    const brandSet: [string, string, string, string][] = [
      ['TORQUEWORKS', '#141a22', '#ff6a1a', '#ff6a1a'], ['NOVA FUEL', '#0c2a3c', '#19d3ff', '#ffffff'], ['APEX TYRES', '#1b1b1b', '#ffd23f', '#ffd23f'],
      ['VOLTLINE', '#10301e', '#3cff9e', '#ffffff'], ['IRONCLAD OIL', '#2a0d12', '#ff3b5c', '#ffffff'], ['REDLINE ENERGY', '#1c1030', '#8e6bff', '#ffffff'],
    ];
    const bannerMats = brandSet.map(([t, bg, fg, ac]) => new THREE.MeshStandardMaterial({ map: bannerTex(t, bg, fg, ac), roughness: 0.6 }));
    for (let i = 0; i < 6; i++) {
      const x = -W / 2 + 11 + i * 22;
      B.add(new THREE.PlaneGeometry(20, 1.6), bannerMats[i], xform(x, 11.6, zf + 1.72));
      B.box(wallDark, x, 11.6, zf + 1.6, 20.4, 1.9, 0.2);
    }
    const facility = new THREE.MeshStandardMaterial({
      map: signTexture('PROVING GROUNDS', 'TEST FACILITY 3  ·  VEHICLE DYNAMICS', '#f2f0ea', '#14181e', '#ff6a1a'),
      roughness: 0.6,
    });
    B.box(steel, -14, 12.3, zc + 2, 0.3, 3.4, 0.3);
    B.box(steel, 14, 12.3, zc + 2, 0.3, 3.4, 0.3);
    B.box(wallDark, 0, 15.2, zc + 2, 34.6, 5.4, 0.4, { cast: false });
    B.add(new THREE.PlaneGeometry(34, 5.2), facility, xform(0, 15.2, zc + 2.21));
    // roof plant: AC units + antenna
    for (let i = 0; i < 6; i++) B.box(steel, -50 + i * 18, 11.3, zc - 4, 3, 1.4, 2.2, { cast: false });
    // timing board on a pylon at the garage east end
    const timing = new THREE.MeshBasicMaterial({ map: timingTexture(), color: new THREE.Color(1.25, 1.25, 1.25) });
    B.box(wallDark, 58, 15.5, zc + 1.5, 0.8, 10, 0.8, { cast: false });
    B.box(wallDark, 58, 21.5, zc + 1.5, 17, 4.6, 0.6, { cast: false });
    B.add(new THREE.PlaneGeometry(16.4, 4.1), timing, xform(58, 21.5, zc + 1.82));
    // RACE CONTROL tower at the west end
    const tx = -(W / 2 + 9), tz = zf - 6;
    B.box(concrete, tx, 9, tz, 7, 18, 7, { cast: false, uv: 3 });
    B.box(wallDark, tx, 18.3, tz, 10.6, 0.6, 10.6, { cast: false });
    B.box(glassPlain, tx, 20.4, tz, 10, 3.6, 10);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box(wallDark, tx + sx * 4.9, 20.4, tz + sz * 4.9, 0.3, 3.6, 0.3);
    B.box(wallDark, tx, 22.45, tz, 11.4, 0.5, 11.4, { cast: false });
    B.box(accent, tx, 22.1, tz, 11.5, 0.18, 11.5);
    B.box(steel, tx + 3, 26, tz - 3, 0.18, 7, 0.18);
    B.box(lamp, tx + 3, 29.6, tz - 3, 0.4, 0.4, 0.4);
    const rc = new THREE.MeshStandardMaterial({ map: signTexture('RACE CONTROL', 'MARSHAL POST 0', '#14181e', '#ffffff', '#ff6a1a'), roughness: 0.6 });
    B.add(new THREE.PlaneGeometry(9.6, 1.8), rc, xform(tx, 16.6, tz + 3.52));
    B.add(new THREE.PlaneGeometry(9.6, 1.8), rc, xform(tx + 3.52, 16.6, tz, 0, Math.PI / 2, 0));
    // external stair
    for (let i = 0; i < 12; i++) B.box(concreteDark, tx + 4.3, 0.75 * i + 0.4, tz + 3 - i * 0.5, 1.4, 0.2, 0.6);
  }

  // ---------------------------------------------------------------- south: grandstand
  const crowd: { x: number; y: number; z: number; c: THREE.Color }[] = [];
  {
    const z0 = H + 14; // front wall
    const W = 108;
    const rows = 12;
    const rd = 1.5;
    const rh = 0.72;
    const baseH = 2.4;
    B.box(concreteDark, 0, baseH / 2, z0 + 0.3, W, baseH, 0.6, { cast: false, uv: 3 });
    for (let i = 0; i < rows; i++) {
      const y = baseH + i * rh;
      const zc = z0 + 0.6 + i * rd + rd / 2;
      B.box(concrete, 0, y / 2, zc, W, y, rd, { uv: 3 });
      // seat rows in alternating blocks (blue / white "PG" pattern)
      for (let k = 0; k < 9; k++) {
        const x = -W / 2 + 6 + k * 12;
        B.box((k + (i > 7 ? 1 : 0)) % 2 ? seatB : seatA, x, y + 0.24, zc + 0.35, 11, 0.48, 0.5);
      }
      // sparse crowd
      for (let x = -W / 2 + 0.6; x < W / 2 - 0.4; x += 0.7) {
        if (r() > 0.22) continue;
        crowd.push({ x, y: y + 0.45, z: zc + 0.2, c: new THREE.Color().setHSL(r(), 0.35 + r() * 0.4, 0.25 + r() * 0.4) });
      }
    }
    const zBack = z0 + 0.6 + rows * rd;
    const topY = baseH + rows * rh;
    B.box(concreteDark, 0, (topY + 2.6) / 2, zBack + 0.3, W + 1, topY + 2.6, 0.6, { cast: false, uv: 3 });
    for (const s of [-1, 1]) B.box(concreteDark, s * (W / 2 + 0.3), (topY + 1) / 2, (z0 + zBack) / 2, 0.6, topY + 1, zBack - z0 + 0.6, { cast: false, uv: 3 });
    // aisles
    for (let k = 0; k <= 9; k++) {
      const x = -W / 2 + k * 12;
      for (let i = 0; i < rows; i++) B.box(concreteDark, x, baseH + i * rh + 0.01, z0 + 0.6 + i * rd + rd / 2, 1.0, 0.04, rd);
    }
    // cantilever roof
    const roofY = topY + 5.5;
    for (let x = -W / 2; x <= W / 2 + 0.01; x += 12) {
      B.box(wallDark, x, roofY / 2, zBack + 0.9, 0.5, roofY, 0.5, { cast: false });
      B.box(wallDark, x, roofY - 0.4, (z0 + zBack) / 2 - 1, 0.35, 0.8, zBack - z0 + 5, { rx: 0.06 });
    }
    B.box(wallPanel, 0, roofY, (z0 + zBack) / 2 - 1, W + 2, 0.25, zBack - z0 + 5.4, { rx: 0.06, cast: false });
    B.box(accent, 0, roofY - 0.62, z0 - 3.6, W + 2, 0.5, 0.2);
    // sponsor boards along the stand front
    const fr = new THREE.MeshStandardMaterial({ map: bannerTex('PROVING GROUNDS', '#14181e', '#ffffff', '#ff6a1a'), roughness: 0.6 });
    const fr2 = new THREE.MeshStandardMaterial({ map: bannerTex('APEX TYRES', '#1b1b1b', '#ffd23f', '#ffd23f'), roughness: 0.6 });
    for (let k = 0; k < 6; k++) B.add(new THREE.PlaneGeometry(17, 1.5).rotateY(Math.PI), k % 2 ? fr2 : fr, xform(-W / 2 + 9 + k * 18, 1.25, z0 - 0.02));
    // hospitality cabins at the ends
    for (const s of [-1, 1]) {
      const cx = s * (W / 2 + 9);
      B.box(wallPanel, cx, 1.6, z0 + 6, 12, 3.2, 6, { cast: false, uv: 3 });
      B.box(glassPlain, cx, 1.8, z0 + 2.98, 10, 1.6, 0.05);
      B.box(wallPanel, cx, 4.8, z0 + 6, 12, 3.2, 6, { cast: false, uv: 3 });
      B.box(glassPlain, cx, 5.0, z0 + 2.98, 10, 1.6, 0.05);
      B.box(accent, cx, 6.5, z0 + 6, 12.2, 0.3, 6.2);
    }
  }
  if (crowd.length) {
    const body = new THREE.CapsuleGeometry(0.2, 0.45, 2, 6).translate(0, 0.42, 0);
    const im = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.8 }), crowd.length);
    crowd.forEach((p, i) => {
      im.setMatrixAt(i, _m.makeTranslation(p.x, p.y, p.z));
      im.setColorAt(i, p.c);
    });
    im.computeBoundingSphere();
    group.add(im);
  }

  // ---------------------------------------------------------------- vehicles (merged)
  const liv = {
    medic: new THREE.MeshStandardMaterial({ map: vehicleLivery('#f2f2ee', '#d4202c', 'MEDICAL'), roughness: 0.45, metalness: 0.2 }),
    fire: new THREE.MeshStandardMaterial({ map: vehicleLivery('#c11d22', '#f5c400', 'FIRE · RESCUE'), roughness: 0.45, metalness: 0.2 }),
    safety: new THREE.MeshStandardMaterial({ map: vehicleLivery('#f5c400', '#1b1b1b', 'SAFETY'), roughness: 0.4, metalness: 0.3 }),
    service: new THREE.MeshStandardMaterial({ map: vehicleLivery('#e6e8ea', '#ff6a1a', 'TORQUEWORKS'), roughness: 0.45, metalness: 0.2 }),
    fuel: new THREE.MeshStandardMaterial({ map: vehicleLivery('#0c2a3c', '#19d3ff', 'NOVA FUEL'), roughness: 0.45, metalness: 0.3 }),
  };
  const wheel = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 12).rotateZ(Math.PI / 2);
  /** Van / truck: body length L (along local z), width w, height h; optional separate cab. */
  const vehicle = (x: number, z: number, yaw: number, L: number, w: number, h: number, m: THREE.Material, cab = 0) => {
    const pre = xform(x, 0, z, 0, yaw, 0);
    const bodyL = L - cab;
    B.box(m, 0, 0.55 + h / 2, -cab / 2, w, h, bodyL, { pre, cast: false });
    if (cab) {
      B.box(m, 0, 0.55 + 1.05, L / 2 - cab / 2, w, 2.1, cab, { pre, cast: false });
      B.box(glassPlain, 0, 0.55 + 1.5, L / 2 + 0.01, w - 0.3, 0.8, 0.02, { pre });
    } else B.box(glassPlain, 0, 0.55 + h * 0.72, L / 2 + 0.01, w - 0.3, h * 0.32, 0.02, { pre });
    B.box(wallDark, 0, 0.45, 0, w + 0.05, 0.3, L + 0.05, { pre });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add(wheel, rubber, pre.clone().multiply(xform(sx * (w / 2 - 0.1), 0.42, sz * (L / 2 - 0.9))));
    B.box(lamp, 0, 0.55 + h + 0.1, L / 2 - cab - 0.4, w * 0.6, 0.12, 0.25, { pre });
  };

  // ---------------------------------------------------------------- east: fuel station + vehicle park
  {
    const fx = H + 32, fz = -36;
    B.box(steel, fx, 5.6, fz, 18, 0.7, 11, { cast: false });
    B.box(accent, fx, 5.15, fz, 18.1, 0.2, 11.1);
    const fuelSign = new THREE.MeshStandardMaterial({ map: signTexture('NOVA FUEL', 'RACE · DIESEL · E-CHARGE', '#0c2a3c', '#19d3ff', '#ffffff'), roughness: 0.6 });
    B.add(new THREE.PlaneGeometry(16, 0.66).rotateY(-Math.PI / 2), fuelSign, xform(fx - 9.02, 5.6, fz));
    for (const sx of [-6, 6]) for (const sz of [-3.5, 3.5]) B.box(wallPanel, fx + sx, 2.6, fz + sz, 0.5, 5.2, 0.5, { cast: false });
    for (const sz of [-3.5, 0, 3.5]) {
      B.box(concrete, fx, 0.12, fz + sz, 6, 0.24, 1.2, { uv: 2 });
      for (const sx of [-1.4, 1.4]) {
        B.box(liv.fuel, fx + sx, 1.1, fz + sz, 0.8, 1.8, 0.6);
        B.box(wallDark, fx + sx, 2.1, fz + sz, 0.85, 0.2, 0.65);
      }
    }
    B.box(wallPanel, fx + 6, 1.7, fz - 13, 10, 3.4, 6, { cast: false, uv: 3 });
    B.box(glassPlain, fx + 0.98, 1.9, fz - 13, 0.05, 1.8, 7);
    B.box(accent, fx + 6, 3.55, fz - 13, 10.2, 0.3, 6.2);
    // price totem
    B.box(wallDark, fx - 8, 3, fz + 12, 0.6, 6, 2.4, { cast: false });
    B.add(new THREE.PlaneGeometry(2.2, 2.2).rotateY(-Math.PI / 2), fuelSign, xform(fx - 8.31, 4.6, fz + 12));
    vehicle(fx + 2, fz + 10, 0, 9, 2.5, 2.6, liv.fuel, 2.3); // bowser
    // safety / service vehicle park facing the track
    const park: [THREE.Material, number, number, number][] = [
      [liv.medic, 6.2, 2.2, 2.6], [liv.medic, 6.2, 2.2, 2.6], [liv.fire, 8.5, 2.5, 3.0], [liv.safety, 4.6, 1.9, 1.3],
      [liv.safety, 4.6, 1.9, 1.3], [liv.service, 5.8, 2.1, 2.4], [liv.service, 5.8, 2.1, 2.4], [liv.service, 7.5, 2.4, 2.8],
    ];
    park.forEach(([m, L, w, h], i) => vehicle(H + 24, -6 + i * 6, -Math.PI / 2, L, w, h, m, L > 7 ? 2.2 : 0));
    for (let i = 0; i <= park.length; i++) B.add(new THREE.PlaneGeometry(9, 0.16).rotateX(-Math.PI / 2), paintWhite, xform(H + 24, 0.012, -9 + i * 6), { receive: true });
    // storage containers
    const cgeo = containerGeometry(12.2, 2.44, 2.6);
    const cm = [
      new THREE.MeshStandardMaterial({ map: containerLivery('#1d5fa8', '#f4f1ea', 'KOBALT LINE', 'KBLU 220481 3', 7), roughness: 0.8, metalness: 0.3 }),
      new THREE.MeshStandardMaterial({ map: containerLivery('#b3261e', '#f4f1ea', 'MERIDIAN', 'MRDU 553017 0', 8), roughness: 0.8, metalness: 0.3 }),
    ];
    for (let i = 0; i < 4; i++) B.add(cgeo, cm[i % 2], xform(H + 34 + (i % 2) * 0.2, 1.3 + Math.floor(i / 2) * 2.6, 44 + (i % 2) * 2.6, 0, Math.PI / 2, 0), { cast: false });
  }

  // ---------------------------------------------------------------- west: paddock
  {
    const trailers = [
      new THREE.MeshStandardMaterial({ map: vehicleLivery('#c8202b', '#ffffff', 'VORTEX RACING'), roughness: 0.4, metalness: 0.3 }),
      new THREE.MeshStandardMaterial({ map: vehicleLivery('#1d5fa8', '#ffffff', 'KESTREL MOTORSPORT'), roughness: 0.4, metalness: 0.3 }),
      new THREE.MeshStandardMaterial({ map: vehicleLivery('#2e7d4f', '#f5c400', 'IRONCLAD TEAM'), roughness: 0.4, metalness: 0.3 }),
      new THREE.MeshStandardMaterial({ map: vehicleLivery('#e0a21a', '#14181e', 'APEX DYNAMICS'), roughness: 0.4, metalness: 0.3 }),
    ];
    for (let i = 0; i < 4; i++) {
      const z = -42 + i * 27;
      const x = -(H + 34);
      vehicle(x, z, 0, 18, 2.55, 3.4, trailers[i], 2.6);
      // awning toward the track
      B.add(new THREE.PlaneGeometry(7, 15).rotateX(-Math.PI / 2), canvasRoof, xform(x + 4.8, 3.9, z - 1.5, 0, 0, -0.08), { cast: false });
      for (const dz of [-8.5, 5.5]) B.box(steel, x + 8.2, 1.9, z + dz, 0.1, 3.8, 0.1);
      // workbench + tool chests
      B.box(wallDark, x + 6, 0.5, z - 4, 2.4, 1.0, 0.8);
      B.box(trailers[i], x + 6, 0.6, z + 1, 0.8, 1.2, 1.6);
    }
  }

  // ---------------------------------------------------------------- outer bands (between the facility buildings and the service road)
  const cones: { x: number; z: number; s?: number }[] = [];
  {
    // grass verges with tarmac test areas on every side
    const pad = (x: number, z: number, w: number, d: number, m: THREE.Material, tile = 8) =>
      B.add(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m, xform(x, 0.002, z), { uv: tile, receive: true });
    // WEST: wet skid pads with sprinkler rigs + tech sheds
    for (const [cz, lbl] of [[-34, 0], [30, 1]] as [number, number][]) {
      const cx = -(H + 49);
      pad(cx, cz, 22, 24, asphalt);
      B.add(new THREE.RingGeometry(8.6, 9.0, 48).rotateX(-Math.PI / 2), paintWhite, xform(cx, 0.014, cz), { receive: true });
      B.add(new THREE.RingGeometry(4.4, 4.7, 40).rotateX(-Math.PI / 2), paintYellow, xform(cx, 0.014, cz), { receive: true });
      B.add(new THREE.CircleGeometry(8.6, 40).rotateX(-Math.PI / 2), wet, xform(cx, 0.01, cz), { receive: true });
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        cones.push({ x: cx + Math.cos(a) * 9.8, z: cz + Math.sin(a) * 9.8 });
      }
      // sprinkler rig: pipe arch over the pad edge with nozzles
      for (const e of [-1, 1]) B.box(steel, cx + e * 10, 1.6, cz - 10.5, 0.2, 3.2, 0.2);
      B.box(steel, cx, 3.2, cz - 10.5, 20.4, 0.22, 0.22);
      for (let i = -4; i <= 4; i++) B.box(accent, cx + i * 2.2, 3.0, cz - 10.5, 0.12, 0.3, 0.12);
      B.box(wallDark, cx - 11.6, 0.6, cz, 0.2, 1.2, 4);
      B.add(new THREE.PlaneGeometry(4, 0.75).rotateY(-Math.PI / 2), paintBox(lbl), xform(cx - 11.72, 0.75, cz));
    }
    for (const z of [-4, 64]) {
      B.box(wallPanel, -(H + 54), 2.6, z, 12, 5.2, 10, { cast: false, uv: 3 });
      B.box(accent, -(H + 54), 5.3, z, 12.3, 0.25, 10.3);
      B.add(new THREE.PlaneGeometry(7, 4), doorShed, xform(-(H + 47.98), 2.1, z, 0, Math.PI / 2, 0));
    }
    // SOUTH: hospitality marquees, parked team trucks, tyre pallets
    for (let i = 0; i < 4; i++) {
      const x = -48 + i * 32, z = H + 52;
      pad(x, z, 16, 14, concrete, 4);
      B.add(marquee, canvasRoof, xform(x, 0, z), { cast: false });
      B.box(steel, x, 1.4, z + 5.6, 12, 2.8, 0.05);
      B.box(accent, x, 3.05, z - 5.6, 12.2, 0.35, 0.08);
    }
    // EAST: slalom / braking lanes with delineators
    pad(H + 54, 0, 14, 110, asphalt);
    for (let t = -52; t <= 52; t += 6) {
      B.add(new THREE.PlaneGeometry(0.2, 3).rotateX(-Math.PI / 2), paintWhite, xform(H + 54, 0.014, t), { receive: true });
      cones.push({ x: H + 54 + (Math.floor(t / 6) % 2 ? 2.2 : -2.2), z: t + 3 });
    }
    for (let i = 0; i < 6; i++) B.add(chevGeo, paintYellow, xform(H + 54, 0.014, -46 + i * 3.2), { receive: true });
    // NORTH (behind the garages): truck park
    pad(0, -(H + 52), 120, 14, concrete, 4);
    for (const x of [-44, -14, 16, 46]) vehicle(x, -(H + 52), Math.PI / 2, 12, 2.5, 3.2, x > 0 ? liv.service : liv.fuel, 2.4);
  }

  // ---------------------------------------------------------------- tyre walls + racks (instanced)
  {
    const spots: { x: number; z: number; n: number; c: number }[] = [];
    const wall = (x0: number, z0: number, x1: number, z1: number, n: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const k = Math.floor(len / 0.72);
      for (let i = 0; i <= k; i++) spots.push({ x: x0 + ((x1 - x0) * i) / k, z: z0 + ((z1 - z0) * i) / k, n, c: Math.floor(i / 2) % 2 });
    };
    // L-shaped tyre walls behind each gravel run-off
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const cx = sx * (H + 19.5), cz = sz * (H + 19.5);
        wall(cx, cz, cx - sx * 14, cz, 3);
        wall(cx, cz - sz * 0.72, cx, cz - sz * 14, 3);
      }
    // tyre racks in the paddock
    for (let i = 0; i < 4; i++) for (let k = 0; k < 6; k++) spots.push({ x: -(H + 26), z: -48 + i * 27 + k * 0.8, n: 4, c: 2 });
    for (const n of [3, 4]) {
      const list = spots.filter((s) => s.n === n);
      const im = new THREE.InstancedMesh(tyreStackGeo(n), new THREE.MeshStandardMaterial({ roughness: 0.85 }), list.length);
      const red = new THREE.Color(0.62, 0.06, 0.06), white = new THREE.Color(0.78, 0.78, 0.76), black = new THREE.Color(0.07, 0.07, 0.075);
      list.forEach((s, i) => {
        im.setMatrixAt(i, _m.makeRotationY(r() * 6).setPosition(s.x, 0, s.z));
        im.setColorAt(i, s.c === 2 ? black : s.c ? white : red);
      });
      im.castShadow = false;
      im.computeBoundingSphere();
      group.add(im);
    }
  }

  if (cones.length) group.add(coneInstances(cones, false));

  // ---------------------------------------------------------------- perimeter fence + light masts
  {
    const F = H + 74;
    const fenceTex = fenceMap.clone();
    fenceTex.needsUpdate = true;
    fenceTex.repeat.set((F * 2) / 0.45, 2.6 / 0.45);
    const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5, color: 0xb9bfc6 });
    for (let k = 0; k < 4; k++) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(F * 2, 2.6), fenceMat);
      f.position.set(k === 2 ? -F : k === 3 ? F : 0, 1.3, k === 0 ? -F : k === 1 ? F : 0);
      if (k >= 2) f.rotation.y = Math.PI / 2;
      group.add(f);
    }
    const posts: THREE.Vector3[] = [];
    for (let t = -F; t <= F; t += 4) posts.push(new THREE.Vector3(t, 0, -F), new THREE.Vector3(t, 0, F), new THREE.Vector3(-F, 0, t), new THREE.Vector3(F, 0, t));
    const pim = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.05, 2.8, 5).translate(0, 1.4, 0), steel, posts.length);
    posts.forEach((p, i) => pim.setMatrixAt(i, _m.makeTranslation(p.x, p.y, p.z)));
    pim.computeBoundingSphere();
    group.add(pim);
    // light masts along the service road
    for (let t = -F + 20; t <= F - 20; t += 40)
      for (const [x, z, ry] of [[t, -(F - 4), 0], [t, F - 4, Math.PI], [-(F - 4), t, Math.PI / 2], [F - 4, t, -Math.PI / 2]] as [number, number, number][]) {
        const pre = xform(x, 0, z, 0, ry, 0);
        B.box(steel, 0, 7, 0, 0.3, 14, 0.3, { pre });
        B.box(wallDark, 0, 14, 0.6, 2.4, 0.5, 0.8, { pre });
        B.box(lamp, 0, 13.72, 0.8, 2.1, 0.06, 0.5, { pre });
      }
    // main gate on the east side road
    B.box(wallDark, F, 3.2, -8, 0.6, 6.4, 0.6, { cast: false });
    B.box(wallDark, F, 3.2, 8, 0.6, 6.4, 0.6, { cast: false });
    const gate = new THREE.MeshStandardMaterial({ map: signTexture('PROVING GROUNDS', 'AUTHORISED TEST VEHICLES ONLY', '#ff6a1a', '#14181e', '#14181e'), roughness: 0.6 });
    B.box(wallDark, F, 6.6, 0, 0.5, 1.8, 16.6);
    B.add(new THREE.PlaneGeometry(16, 1.6).rotateY(-Math.PI / 2), gate, xform(F - 0.27, 6.6, 0));
  }

  // ---------------------------------------------------------------- treeline + hills + wind farm + skyline
  {
    const trees: { x: number; z: number; s: number; ry: number; t: number }[] = [];
    for (let i = 0; i < 520; i++) {
      const a = r() * Math.PI * 2;
      const rad = H + 92 + Math.pow(r(), 0.7) * 130;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      if (Math.max(Math.abs(x), Math.abs(z)) < H + 82) continue;
      trees.push({ x, z, s: 0.8 + r() * 0.7, ry: r() * 6, t: r() < 0.65 ? 0 : 1 });
    }
    // a few clusters inside the fence (landscaping by the grandstand / paddock)
    for (let i = 0; i < 18; i++) trees.push({ x: -60 + i * 7 + r() * 2, z: H + 37 + r() * 2, s: 0.6 + r() * 0.3, ry: r() * 6, t: 1 });
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    [conifer(), broadleaf()].forEach((geo, t) => {
      const list = trees.filter((p) => p.t === t);
      const im = new THREE.InstancedMesh(geo, treeMat, list.length);
      const tint = new THREE.Color();
      list.forEach((p, i) => {
        _e.set(0, p.ry, 0);
        _q.setFromEuler(_e);
        im.setMatrixAt(i, _m.compose(new THREE.Vector3(p.x, 0, p.z), _q, new THREE.Vector3(p.s, p.s * (0.9 + r() * 0.3), p.s)));
        const k = 0.85 + r() * 0.3;
        im.setColorAt(i, tint.setRGB(k, k * (0.95 + r() * 0.1), k * 0.9));
      });
      im.computeBoundingSphere();
      im.castShadow = false;
      group.add(im);
    });
    const hills = new THREE.Mesh(hillsGeometry(300, 560), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
    group.add(hills);
    // wind farm on the north-east ridge
    const turbMat = new THREE.MeshStandardMaterial({ color: 0xeef0f2, roughness: 0.5 });
    const hubs: { pos: THREE.Vector3; yaw: number; phase: number; speed: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const a = -1.25 + i * 0.2;
      const rad = 380 + (i % 2) * 40;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const baseY = 22; // towers run down into the hillside
      B.add(new THREE.CylinderGeometry(1.1, 2.4, 92, 10), turbMat, xform(x, (baseY + 70) / 2, z));
      const yaw = Math.atan2(-x, -z);
      B.box(turbMat, x, baseY + 70.5, z, 2.6, 2.6, 6, { ry: yaw });
      hubs.push({ pos: new THREE.Vector3(x + Math.sin(yaw) * 3.4, baseY + 70.5, z + Math.cos(yaw) * 3.4), yaw, phase: r() * 6, speed: 0.6 + r() * 0.25 });
    }
    const blade = new THREE.BoxGeometry(1.4, 30, 0.35).translate(0, 15, 0);
    const rotorParts: THREE.BufferGeometry[] = [0, 1, 2].map((k) => blade.clone().rotateZ((k * Math.PI * 2) / 3).toNonIndexed());
    rotorParts.push(new THREE.SphereGeometry(1.4, 10, 6).toNonIndexed());
    const rotor = mergeGeometries(rotorParts)!;
    const rm = new THREE.InstancedMesh(rotor, turbMat, hubs.length);
    rm.frustumCulled = false;
    group.add(rm);
    rotors = { mesh: rm, hubs };
    updateProvingSurrounds(0);
    // hazy industrial skyline to the south-west
    const haze = new THREE.MeshStandardMaterial({ color: 0x9aa6b0, roughness: 1 });
    for (let i = 0; i < 16; i++) {
      const a = 2.0 + i * 0.07 + r() * 0.03;
      const rad = 318 + r() * 30;
      const w = 14 + r() * 30, h = 18 + r() * 40;
      B.box(haze, Math.cos(a) * rad, h / 2, Math.sin(a) * rad, w, h, 14 + r() * 20, { ry: -a });
      if (i % 4 === 1) B.add(new THREE.CylinderGeometry(2.2, 3.2, 80, 10), haze, xform(Math.cos(a) * (rad + 12), 40, Math.sin(a) * (rad + 12)));
    }
  }

  const flushed = B.flush(group);
  collapseFlat(group, flushed);
  atlasTextured(group, flushed.filter((m) => m.parent === group));
}

/* ------------------------------------------------------------------ arena dressing (inside the walls, visual only) */

function arenaFloorTexture(half: number) {
  const S = 2048;
  const k = S / (half * 2);
  const P = (v: number) => (v + half) * k;
  const r = rng(77);
  return canvasTex(
    S,
    S,
    (g) => {
      g.clearRect(0, 0, S, S);
      // resurfacing patches: newer (dark) and older (pale) asphalt + crack sealing
      for (let i = 0; i < 26; i++) {
        const w = (8 + r() * 26) * k, d = (6 + r() * 18) * k;
        const x = P((r() - 0.5) * half * 1.8), y = P((r() - 0.5) * half * 1.8);
        g.fillStyle = r() < 0.5 ? `rgba(18,18,20,${0.18 + r() * 0.16})` : `rgba(210,205,195,${0.08 + r() * 0.08})`;
        g.fillRect(x - w / 2, y - d / 2, w, d);
        g.strokeStyle = 'rgba(10,10,10,0.35)';
        g.lineWidth = 0.12 * k;
        g.strokeRect(x - w / 2, y - d / 2, w, d);
      }
      g.strokeStyle = 'rgba(12,12,12,0.45)';
      g.lineWidth = 0.1 * k;
      for (let i = 0; i < 40; i++) {
        let x = P((r() - 0.5) * half * 1.9), y = P((r() - 0.5) * half * 1.9);
        g.beginPath();
        g.moveTo(x, y);
        for (let j = 0; j < 8; j++) {
          x += (r() - 0.5) * 3 * k;
          y += (r() - 0.3) * 2.2 * k;
          g.lineTo(x, y);
        }
        g.stroke();
      }
      // concrete slab bands along the north (bays) and south (grid) walls, with joints
      for (const [z0, z1] of [[-half, -half + 13], [half - 15, half]]) {
        g.fillStyle = 'rgba(196,192,184,0.82)';
        g.fillRect(0, P(z0), S, (z1 - z0) * k);
        g.strokeStyle = 'rgba(60,58,55,0.6)';
        g.lineWidth = 0.08 * k;
        for (let x = -half; x <= half; x += 5) {
          g.beginPath();
          g.moveTo(P(x), P(z0));
          g.lineTo(P(x), P(z1));
          g.stroke();
        }
        for (let z = z0; z <= z1; z += 5) {
          g.beginPath();
          g.moveTo(0, P(z));
          g.lineTo(S, P(z));
          g.stroke();
        }
        paintNoise(g, S, (z1 - z0) * k, r, ['#7a7468', '#5a5650'], 60, 0.3 * k, 1.6 * k, 0.12);
      }
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      // numbered bay boxes (north)
      g.strokeStyle = 'rgba(245,245,240,0.92)';
      g.fillStyle = 'rgba(245,245,240,0.85)';
      g.lineWidth = 0.22 * k;
      g.font = `900 ${1.8 * k}px Arial Black, Arial, sans-serif`;
      for (let i = 0; i < 11; i++) {
        const x = -40 + i * 8;
        g.strokeRect(P(x - 2.6), P(-half + 2.5), 5.2 * k, 7 * k);
        g.fillText(String(i + 1).padStart(2, '0'), P(x), P(-half + 7.6));
      }
      // start grid (south): staggered U-slots with numbers
      g.font = `900 ${1.5 * k}px Arial Black, Arial, sans-serif`;
      for (let i = 0; i < 10; i++) {
        const x = -36 + i * 8;
        const z = half - 11 + (i % 2) * 4;
        g.beginPath();
        g.moveTo(P(x - 1.6), P(z - 2.4));
        g.lineTo(P(x - 1.6), P(z));
        g.lineTo(P(x + 1.6), P(z));
        g.lineTo(P(x + 1.6), P(z - 2.4));
        g.stroke();
        g.fillText(String(i + 1), P(x), P(z + 1.4));
      }
      // skid-pad circles (north + south lanes) with rubber donuts
      for (const cz of [-52, 52]) {
        g.strokeStyle = 'rgba(245,245,240,0.9)';
        g.lineWidth = 0.3 * k;
        g.beginPath();
        g.arc(P(0), P(cz), 9 * k, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = 'rgba(240,180,0,0.85)';
        g.setLineDash([1.2 * k, 1 * k]);
        g.beginPath();
        g.arc(P(0), P(cz), 5 * k, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
        g.strokeStyle = 'rgba(8,8,8,0.28)';
        g.lineWidth = 0.28 * k;
        for (let j = 0; j < 7; j++) {
          const rr = (6.2 + r() * 2.2) * k;
          for (const off of [-0.6, 0.6]) {
            g.beginPath();
            g.arc(P(0), P(cz), rr + off * k, r() * 6, r() * 6 + 2 + r() * 3);
            g.stroke();
          }
        }
      }
      // braking lanes east + west: dashed lane lines + chevrons
      for (const sx of [-1, 1]) {
        g.strokeStyle = 'rgba(245,245,240,0.85)';
        g.lineWidth = 0.2 * k;
        g.setLineDash([3 * k, 3 * k]);
        for (const x of [62, 66, 70]) {
          g.beginPath();
          g.moveTo(P(sx * x), P(-40));
          g.lineTo(P(sx * x), P(40));
          g.stroke();
        }
        g.setLineDash([]);
        g.fillStyle = 'rgba(240,180,0,0.82)';
        for (const sz of [-1, 1])
          for (let i = 0; i < 4; i++) {
            const z = sz * (44 + i * 2.4);
            g.beginPath();
            g.moveTo(P(sx * 60), P(z));
            g.lineTo(P(sx * 66), P(z - sz * 1.4));
            g.lineTo(P(sx * 72), P(z));
            g.lineTo(P(sx * 72), P(z + sz * 0.7));
            g.lineTo(P(sx * 66), P(z - sz * 0.7));
            g.lineTo(P(sx * 60), P(z + sz * 0.7));
            g.closePath();
            g.fill();
          }
        g.save();
        g.translate(P(sx * 66), P(0));
        g.rotate(sx * Math.PI / 2);
        g.font = `900 ${2.2 * k}px Arial Black, Arial, sans-serif`;
        g.fillStyle = 'rgba(245,245,240,0.7)';
        g.fillText('BRAKE TEST  ·  LANE ' + (sx > 0 ? 'E' : 'W'), 0, 0);
        g.restore();
      }
      // tyre rubber: arcs + straight braking stripes
      g.lineCap = 'round';
      for (let i = 0; i < 90; i++) {
        const cx = P((r() - 0.5) * half * 1.8), cy = P((r() - 0.5) * half * 1.8);
        const rad = (5 + r() * 24) * k, a0 = r() * 6, a1 = a0 + 0.3 + r() * 1.2;
        g.strokeStyle = `rgba(6,6,6,${0.12 + r() * 0.2})`;
        g.lineWidth = 0.24 * k;
        for (const off of [-0.55, 0.55]) {
          g.beginPath();
          g.arc(cx, cy, rad + off * k, a0, a1);
          g.stroke();
        }
      }
      for (const sx of [-1, 1])
        for (let i = 0; i < 6; i++) {
          const x = P(sx * (62 + r() * 8)), y0 = P((r() - 0.5) * 20 + 30 * (r() < 0.5 ? -1 : 1));
          g.strokeStyle = `rgba(6,6,6,${0.25 + r() * 0.2})`;
          g.lineWidth = 0.22 * k;
          for (const off of [-0.6, 0.6]) {
            g.beginPath();
            g.moveTo(x + off * k, y0);
            g.lineTo(x + off * k + (r() - 0.5) * k, y0 + (6 + r() * 10) * k);
            g.stroke();
          }
        }
      // oil / water stains
      paintNoise(g, S, S, r, ['#0a0c0e', '#1a1d20'], 70, 0.5 * k, 2.4 * k, 0.16);
    },
    { wrap: false, aniso: 16 },
  );
}

function stencilTexture(text: string) {
  return canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = 'rgb(40,40,44)';
    g.globalAlpha = 0.0;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(25,25,28,0.92)';
    g.font = '900 60px Arial Black, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
  });
}

/** Dresses the arena floor and centre pod; visual only (no colliders), never inside the drive limits above 0.1 m
 *  except kerbs at the wall foot and cones (which are cosmetic, like the existing cone ring). */
export function dressProvingArena(group: THREE.Group, half: number) {
  const B = new Batcher();
  // painted floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2, half * 2).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: arenaFloorTexture(half), transparent: true, roughness: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  floor.position.y = 0.006;
  floor.receiveShadow = true;
  floor.renderOrder = -1;
  group.add(floor);
  // standing water (glossy) in a few low spots
  const wet = new THREE.MeshStandardMaterial({ color: 0x24292d, roughness: 0.05, metalness: 0.15, transparent: true, opacity: 0.5, envMapIntensity: 1.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  for (const [x, z, sx, sz, a] of [[-20, 58, 3.2, 1.8, 0.4], [44, -18, 2.4, 1.4, 1.1], [-62, -30, 2.8, 1.6, 2.0], [20, -62, 2.2, 1.3, 0.2], [-8, -44, 1.8, 1.1, 1.6]]) {
    B.add(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), wet, xform(x, 0.012, z, 0, a, 0, sx, 1, sz), { receive: true });
  }
  // ribbed red/white kerbs along the wall foot (low profile, drive-over)
  const sh = new THREE.Shape();
  sh.moveTo(-0.5, 0);
  sh.lineTo(0.5, 0);
  sh.lineTo(0.38, 0.08);
  sh.lineTo(-0.38, 0.08);
  sh.closePath();
  const kerbGeo = new THREE.ExtrudeGeometry(sh, { depth: 1.96, bevelEnabled: false }).translate(0, 0, -0.98);
  const n = Math.floor((half * 2) / 2);
  const kim = new THREE.InstancedMesh(kerbGeo, new THREE.MeshStandardMaterial({ roughness: 0.6 }), n * 4);
  const red = new THREE.Color(0.6, 0.06, 0.06), white = new THREE.Color(0.74, 0.73, 0.7);
  let ki = 0;
  for (let side = 0; side < 4; side++)
    for (let i = 0; i < n; i++) {
      const t = -half + 1 + i * 2;
      const inset = half - 0.5;
      if (side < 2) _m.makeRotationY(0).setPosition(side ? inset : -inset, 0, t);
      else _m.makeRotationY(Math.PI / 2).setPosition(t, 0, side === 3 ? inset : -inset);
      kim.setMatrixAt(ki, _m);
      kim.setColorAt(ki++, i % 2 ? white : red);
    }
  kim.receiveShadow = true;
  kim.computeBoundingSphere();
  group.add(kim);
  // cones round the skid pads, at lane mouths and along the bay line
  const cones: { x: number; z: number; s?: number }[] = [];
  for (const cz of [-52, 52]) for (let i = 0; i < 12; i++) cones.push({ x: Math.cos((i / 12) * Math.PI * 2) * 10.2, z: cz + Math.sin((i / 12) * Math.PI * 2) * 10.2 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const x of [61, 65, 69, 73]) cones.push({ x: sx * x, z: sz * 41 });
  group.add(coneInstances(cones));
  // centre pod: TEST CONTROL signage, roof antenna + beacon, timing strip
  const sign = new THREE.MeshStandardMaterial({ map: canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#14181e';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ff6a1a';
    g.fillRect(0, h - 14, w, 14);
    g.fillStyle = '#ffffff';
    g.font = '900 54px Arial Black, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('TEST CONTROL', w / 2, h * 0.44, w - 30);
  }), roughness: 0.55, emissive: 0xffffff, emissiveIntensity: 0.06 });
  sign.emissiveMap = sign.map;
  for (let k = 0; k < 4; k++) B.add(new THREE.PlaneGeometry(4.4, 0.9), sign, xform(0, 0, 0, 0, (k * Math.PI) / 2, 0).multiply(xform(0, 2.3, 2.52)));
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d939a, roughness: 0.4, metalness: 0.75 });
  B.box(steel, 1.8, 7.2, 1.8, 0.12, 3.2, 0.12);
  B.box(steel, -1.6, 6.0, -1.6, 1.4, 0.9, 1.0);
  const beacon = new THREE.MeshStandardMaterial({ color: 0x331100, emissive: 0xff7a1a, emissiveIntensity: 3 });
  B.box(beacon, 1.8, 8.9, 1.8, 0.35, 0.35, 0.35);
  // stencils on the hazard blocks are applied in arena.ts (material); door + steps on the pod base
  B.box(steel, 0, 0.85, 2.53, 1.1, 1.7, 0.05);
  B.flush(group);
}

export { stencilTexture };
