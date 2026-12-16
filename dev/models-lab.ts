// Model-import lab (dev only). Driven by dev/model-import/lab.mjs through Playwright:
//   lab.measure()     -> procedural kart / driver / helmet dimensions the importer normalises imported models to
//   lab.kartGlb()     -> placeholder kart GLB (a procedural body exported "like a foreign model": +X forward, cm units)
//   lab.kartObj()     -> placeholder kart as OBJ + MTL (metres, +Z forward)
//   lab.helmetGlb()   -> placeholder helmet GLB
//   lab.driverGlb()   -> placeholder rigged humanoid (mixamo bone names, T-pose, cm units)
// /dev/models-lab.html?show=<bodyIndex> renders a kart (used for import screenshots).
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { buildKartMesh, type KartLook } from '../src/game/kart';
import { BODIES } from '../src/game/cosmetics';
import { IMPORTED_KARTS } from '../src/game/importedModels';
import { importedReady } from '../src/game/modelLoader';

const stats = document.getElementById('stats')!;
const look = (body: number, extra: Partial<KartLook> = {}): KartLook => ({ body, paint: '#e8471c', helmet: '#f5f6f8', number: 7, helmetDesign: 'cadet', ...extra });
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const arr = (v: THREE.Vector3) => [r3(v.x), r3(v.y), r3(v.z)];

function measure() {
  const procedural = BODIES.filter((b) => !b.imported);
  const bodies = procedural.map((b, i) => {
    const m = buildKartMesh(look(i));
    m.root.updateMatrixWorld(true);
    const chassis = m.body.getObjectByName('chassis')!;
    const box = new THREE.Box3();
    for (const c of chassis.children) if (c !== m.driver.group && c.type === 'Mesh') box.expandByObject(c);
    const wheels = m.wheels.map((w) => {
      const pivot = w.parent!.parent!;
      const wb = new THREE.Box3().setFromObject(w);
      return { x: r3(Math.abs(pivot.position.x)), z: r3(pivot.position.z), r: r3(pivot.position.y), w: r3(wb.max.x - wb.min.x) };
    });
    const hip = m.driver.group.position.clone().add(chassis.position);
    return { id: b.id, index: i, bodyBox: { min: arr(box.min), max: arr(box.max) }, wheels, hip: arr(hip) };
  });
  // helmet: bounds of the stock shell in head-group space
  const m = buildKartMesh(look(0));
  const helm = m.driver.group.getObjectByName('helmet') as THREE.Mesh;
  helm.geometry.computeBoundingBox();
  const hb = helm.geometry.boundingBox!.clone().translate(helm.position);
  // driver: hip -> helmet top, shoulder width (see driverModel.ts)
  m.root.updateMatrixWorld(true);
  const db = new THREE.Box3().setFromObject(m.driver.group);
  return {
    bodies,
    helmet: { min: arr(hb.min), max: arr(hb.max) },
    driver: { seatedHeight: r3(db.max.y - m.driver.group.getWorldPosition(new THREE.Vector3()).y), shoulderWidth: 0.38, headY: 0.49 },
  };
}

async function toGlb(obj: THREE.Object3D, opts: { animations?: THREE.AnimationClip[] } = {}) {
  const res = (await new GLTFExporter().parseAsync(obj, { binary: true, animations: opts.animations ?? [] })) as ArrayBuffer;
  let s = '';
  const u = new Uint8Array(res);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Strips the game-only bits of a kart mesh (driver, contact shadow, probes) and names materials by role. */
function bareKart(body: number, paint: string) {
  const m = buildKartMesh(look(body, { paint, livery: 'stripes' }));
  m.driver.group.removeFromParent();
  m.root.children.filter((c) => c.type === 'Mesh' || c.name === 'shieldAnchor').forEach((c) => c.removeFromParent());
  m.body.getObjectByName('paintProbe')?.removeFromParent();
  const names = ['FR', 'FL', 'RR', 'RL'];
  m.wheels.forEach((w, i) => {
    const pivot = w.parent!.parent!;
    pivot.name = `Wheel_${names[i]}`;
    pivot.traverse((c) => c !== pivot && (c.name = `Wheel_${names[i]}_${c.name || 'part'}`));
  });
  m.root.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material;
    mat.name = mesh.name.startsWith('Wheel_') ? mesh.name.split('_').slice(2).join('_') || 'wheel' : mesh.name;
  });
  return m.root;
}

async function kartGlb() {
  const k = bareKart(5, '#1e88e5');
  // look like a foreign export: +X forward, centimetres, off-centre
  const outer = new THREE.Group();
  outer.name = 'Kart_Export_Root';
  k.rotation.y = Math.PI / 2;
  k.position.set(30, 0, -12);
  outer.add(k);
  outer.scale.setScalar(100);
  return toGlb(outer);
}

function kartObj() {
  const k = bareKart(1, '#2bb673');
  k.updateMatrixWorld(true);
  const obj = new OBJExporter().parse(k);
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  k.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (mesh.isMesh) mats.set((mesh.material as THREE.Material).name, mesh.material as THREE.MeshStandardMaterial);
  });
  let mtl = '';
  for (const [name, mat] of mats) {
    const c = mat.color ?? new THREE.Color(1, 1, 1);
    mtl += `newmtl ${name}\nKd ${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)}\nKs 0.2 0.2 0.2\nNs 40\n\n`;
  }
  return { obj: `mtllib kart.mtl\n${obj}`, mtl };
}

async function helmetGlb() {
  const m = buildKartMesh(look(0, { helmetDesign: 'kestrel', helmet: '#ffcc00' }));
  const g = new THREE.Group();
  g.name = 'Helmet_Root';
  for (const n of ['helmet', 'visor', 'helmetTrim']) {
    const src = m.driver.group.getObjectByName(n) as THREE.Mesh | undefined;
    if (!src) continue;
    const mesh = new THREE.Mesh(src.geometry, (src.material as THREE.Material).clone());
    mesh.material.name = n === 'helmet' ? 'Shell_Paint' : n;
    mesh.name = n;
    g.add(mesh);
  }
  g.scale.setScalar(3.2); // wrong scale on purpose (importer normalises)
  return toGlb(g);
}

/** Rigged humanoid in T-pose with mixamo bone names, centimetres, facing +Z. */
async function driverGlb() {
  const bone = (name: string, x: number, y: number, z: number, parent?: THREE.Bone) => {
    const b = new THREE.Bone();
    b.name = `mixamorig:${name}`;
    b.position.set(x, y, z);
    parent?.add(b);
    return b;
  };
  const hips = bone('Hips', 0, 95, 0);
  const spine = bone('Spine', 0, 10, 0, hips);
  const spine1 = bone('Spine1', 0, 12, 0, spine);
  const spine2 = bone('Spine2', 0, 12, 0, spine1);
  const neck = bone('Neck', 0, 14, 0, spine2);
  const head = bone('Head', 0, 9, 2, neck);
  bone('HeadTop_End', 0, 22, 0, head);
  const side = (S: 'Left' | 'Right', s: number) => {
    const sh = bone(`${S}Shoulder`, s * 7, 10, 0, spine2);
    const arm = bone(`${S}Arm`, s * 12, 0, 0, sh);
    const fore = bone(`${S}ForeArm`, s * 27, 0, 0, arm);
    const hand = bone(`${S}Hand`, s * 25, 0, 0, fore);
    bone(`${S}HandEnd`, s * 12, 0, 0, hand);
    const up = bone(`${S}UpLeg`, s * 9, -6, 0, hips);
    const leg = bone(`${S}Leg`, 0, -42, 0, up);
    const foot = bone(`${S}Foot`, 0, -40, 0, leg);
    bone(`${S}ToeBase`, 0, -6, 13, foot);
  };
  side('Left', 1);
  side('Right', -1);
  const root = new THREE.Group();
  root.name = 'Driver_Rig';
  root.add(hips);
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  hips.traverse((b) => bones.push(b as THREE.Bone));
  const skeleton = new THREE.Skeleton(bones);
  const wp = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
  // one capsule per bone segment, rigidly skinned to that bone, grouped per material
  const parts: Record<string, THREE.BufferGeometry[]> = { Suit: [], Gloves: [], Boots: [], Head_Helmet: [] };
  const seg = (b: THREE.Bone, child: THREE.Object3D, r: number, mat: string) => {
    const a = wp(b);
    const c = wp(child);
    const len = a.distanceTo(c);
    const g = new THREE.CapsuleGeometry(r, Math.max(0.1, len - r), 4, 10);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.clone().sub(a).normalize());
    g.applyQuaternion(q);
    g.translate((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2);
    const bi = bones.indexOf(b);
    const n = g.attributes.position.count;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0).map((_, k) => (k % 4 === 0 ? bi : 0)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, k) => (k % 4 === 0 ? 1 : 0)), 4));
    parts[mat].push(g);
  };
  const by = (n: string) => bones.find((b) => b.name === `mixamorig:${n}`)!;
  seg(by('Hips'), by('Spine1'), 15, 'Suit');
  seg(by('Spine1'), by('Neck'), 17, 'Suit');
  seg(by('Neck'), by('Head'), 6, 'Suit');
  seg(by('Head'), by('HeadTop_End'), 12, 'Head_Helmet');
  for (const S of ['Left', 'Right']) {
    seg(by(`${S}Shoulder`), by(`${S}Arm`), 6, 'Suit');
    seg(by(`${S}Arm`), by(`${S}ForeArm`), 5.5, 'Suit');
    seg(by(`${S}ForeArm`), by(`${S}Hand`), 4.8, 'Suit');
    seg(by(`${S}Hand`), by(`${S}HandEnd`), 4.5, 'Gloves');
    seg(by(`${S}UpLeg`), by(`${S}Leg`), 8, 'Suit');
    seg(by(`${S}Leg`), by(`${S}Foot`), 6.5, 'Suit');
    seg(by(`${S}Foot`), by(`${S}ToeBase`), 5.5, 'Boots');
  }
  const colors: Record<string, number> = { Suit: 0xd8402a, Gloves: 0x1a1b1f, Boots: 0x22252b, Head_Helmet: 0xf2f2f2 };
  const { mergeGeometries } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');
  for (const [mat, list] of Object.entries(parts)) {
    const geo = mergeGeometries(list.map((g) => g.toNonIndexed()));
    const material = new THREE.MeshStandardMaterial({ color: colors[mat], roughness: 0.7 });
    material.name = mat;
    const mesh = new THREE.SkinnedMesh(geo, material);
    mesh.name = `Body_${mat}`;
    mesh.bind(skeleton, new THREE.Matrix4());
    root.add(mesh);
  }
  return toGlb(root);
}

// ------------------------------------------------------------------ showroom (?show=<body>&model=<driverId>&helmet=<design>)
async function show() {
  const q = new URLSearchParams(location.search);
  if (!q.has('show')) return;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a2130);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x30281f, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(4, 48), new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: 0.9 }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const lk = look(Number(q.get('show')), {
    paint: q.get('paint') ?? '#e8471c',
    ...(q.get('helmet') ? { helmetDesign: q.get('helmet')! } : {}),
    ...(q.get('driver') ? { driverModel: q.get('driver')! } : {}),
  });
  await importedReady(lk);
  const m = buildKartMesh(lk);
  scene.add(m.root);
  // ?grid=N: N karts of this look side by side; reports draw calls / triangles (window.__drawStats)
  const grid = Number(q.get('grid') ?? 0);
  const extra: ReturnType<typeof buildKartMesh>[] = [];
  for (let i = 1; i < grid; i++) {
    const k = buildKartMesh({ ...lk, number: 10 + i });
    k.root.position.set(((i % 4) - 1.5) * 2.2, 0, -Math.floor(i / 4) * 3);
    scene.add(k.root);
    extra.push(k);
  }
  const cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.05, 50);
  const close = q.get('view') === 'driver';
  if (grid > 1) {
    cam.far = 100;
    cam.updateProjectionMatrix();
  }
  cam.position.set(close ? 1.4 : 3.6, close ? 1.3 : 2.2, close ? 1.6 : 3.9);
  cam.lookAt(0, close ? 0.55 : 0.35, 0);
  if (grid > 1) {
    cam.position.set(6, 7, 9);
    cam.lookAt(0, 0, -3);
  }
  let t = 0;
  const loop = () => {
    t += 1 / 60;
    m.driver.update(1 / 60, { steer: Math.sin(t) * 0.6, speed: 10 });
    for (const w of m.wheels) w.rotation.x += 0.1;
    for (const p of m.steerPivots) p.rotation.y = Math.sin(t) * 0.3;
    for (const k of extra) k.driver.update(1 / 60, { steer: Math.sin(t) * 0.6, speed: 10 });
    renderer.render(scene, cam);
    (window as unknown as { __drawStats: unknown }).__drawStats = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, karts: 1 + extra.length };
    requestAnimationFrame(loop);
  };
  loop();
  stats.textContent = `body ${lk.body} ${BODIES[lk.body]?.name}  imported karts: ${IMPORTED_KARTS.length}`;
}

const bodies = () => BODIES.map((b, i) => ({ i, id: b.id, imported: b.imported ?? null }));
(window as unknown as { lab: unknown }).lab = { measure, kartGlb, kartObj, helmetGlb, driverGlb, bodies };
stats.textContent = 'lab ready';
show();
