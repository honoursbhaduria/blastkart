// Shop kart body renderer for comparison sheets: window.shot(bodyIdx, view, patch) -> PNG data URL.
// view: 'front' (3/4 front), 'rear' (3/4 rear), 'side'.
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { buildKartMesh, type KartLook } from '../src/game/kart';
import { kartDesignStats } from '../src/game/kartModel';
import { BODIES } from '../src/game/cosmetics';
import { SHOP_BODIES } from '../src/game/bodies/catalog';

const W = 640, H = 420;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1f29);
const camera = new THREE.PerspectiveCamera(30, W / H, 0.05, 100);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
sun.position.set(4, 8, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -3, bottom: -3, right: 3, top: 3, near: 1, far: 20 });
sun.shadow.bias = -0.0004;
scene.add(sun, new THREE.HemisphereLight(0xcfe3ff, 0x3a3026, 0.5));
const ground = new THREE.Mesh(new THREE.CircleGeometry(12, 48), new THREE.MeshStandardMaterial({ color: 0x3a3d44, roughness: 0.9 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
let ready = false;
new HDRLoader().load('/assets/env/sky_1k.hdr', (t) => {
  t.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = t;
  scene.environmentIntensity = 0.8;
  ready = true;
});

const VIEWS: Record<string, [number, number, number]> = { front: [1, 0.55, 1.15], rear: [-1, 0.6, -1.15], side: [1, 0.25, 0] };
(window as any).ready = () => ready;
(window as any).catalog = () => SHOP_BODIES.map((b) => ({ ...b, tris: kartDesignStats(BODIES.findIndex((x) => x.id === b.id)).tris }));
(window as any).bodies = () => BODIES.map((b, i) => ({ i, id: b.id, name: b.name, tris: kartDesignStats(i).tris }));
(window as any).shot = (body: number, view = 'front', patch: Partial<KartLook> = {}) => {
  const m = buildKartMesh({ body, paint: '#d8261c', helmet: '#f2f2f2', number: 7, ...patch });
  m.steerPivots.forEach((p) => (p.rotation.y = view === 'rear' ? 0 : 0.22));
  scene.add(m.root);
  m.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  m.root.traverse((o: any) => {
    if (o.isMesh && o.visible && o.geometry && o.material?.transparent !== true) box.expandByObject(o);
  });
  if (view === 'chase') {
    // same framing as the in-game ChaseCamera at rest (5.9 m back, 2.55 m up, 62 deg fov)
    camera.fov = 50;
    camera.position.set(0.15, 1.45, -3.1);
    camera.lookAt(0, 0.55, 1.2);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const u = renderer.domElement.toDataURL('image/png');
    scene.remove(m.root);
    camera.fov = 30;
    return u;
  }
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  const r = Math.max(sz.x, sz.y, sz.z) * 0.62;
  const d = new THREE.Vector3(...VIEWS[view]).normalize();
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.74;
  camera.position.copy(c).addScaledVector(d, dist);
  camera.lookAt(c);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  scene.remove(m.root);
  return url;
};

/** Fallback line-up: several shop bodies parked in a staggered grid, seen from a raised chase angle. */
(window as any).lineup = (ids: number[]) => {
  const ms = ids.map((b, n) => {
    const paints = ['#d8261c', '#1565d8', '#f2a20c', '#1f9e5a', '#7a2bd1', '#2fb8c9', '#16181c', '#e8e8e6'];
    const m = buildKartMesh({ body: b, paint: paints[n % paints.length], helmet: '#f2f2f2', number: 10 + n });
    m.root.position.set(((n % 4) - 1.5) * 2.1, 0, Math.floor(n / 4) * 3.2 + (n % 2) * 0.8);
    scene.add(m.root);
    return m;
  });
  Object.assign(sun.shadow.camera, { left: -8, bottom: -8, right: 8, top: 8 });
  sun.shadow.camera.updateProjectionMatrix();
  camera.fov = 50;
  camera.position.set(0.6, 3.4, -5.2);
  camera.lookAt(0, 0.3, 2.6);
  camera.updateProjectionMatrix();
  renderer.setSize(1280, 720);
  camera.aspect = 1280 / 720;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const u = renderer.domElement.toDataURL('image/png');
  for (const m of ms) scene.remove(m.root);
  return u;
};
