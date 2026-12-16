import * as THREE from 'three';
import {
  ItemRoulette,
  LockReticle,
  ThreatIndicator,
  DamageNumbers,
  HitMarker,
  ChargeMeter,
} from '../src/game/weaponHud';
import { ITEMS } from '../src/game/items';

const game = document.getElementById('game') as HTMLElement;
const hud = document.getElementById('hud') as HTMLElement;
const W = window.innerWidth;
const H = window.innerHeight;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(W, H);
game.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0e13);
scene.fog = new THREE.Fog(0x0b0e13, 20, 60);
const camera = new THREE.PerspectiveCamera(65, W / H, 0.1, 200);
camera.position.set(0, 2.6, -4);
camera.lookAt(0, 1.2, 10);
camera.updateMatrixWorld();
scene.add(new THREE.GridHelper(120, 60, 0x2a3240, 0x161b23));
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x202020, 1.6));

// note: camera looks down +z, so +x is screen-left
const targets = [new THREE.Vector3(4.5, 0, 12), new THREE.Vector3(-7, 0, 21), new THREE.Vector3(1.6, 0, 4.5), new THREE.Vector3(-8, 0, 9)];
for (const t of targets) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 2), new THREE.MeshStandardMaterial({ color: 0x3a4250 }));
  m.position.copy(t).setY(0.4);
  scene.add(m);
}
renderer.render(scene, camera);

// roulette: mid-spin on the left, landed on the right
const rA = new ItemRoulette(hud);
const rB = new ItemRoulette(hud);
const boxes = hud.querySelectorAll<HTMLElement>('.bk-wh-roulette');
boxes[0].style.left = '38%';
boxes[1].style.left = '62%';
rA.start('rocket', 2);
rA.update(0.35);
rB.start('lance', 1.2);
rB.update(1.25);
rB.update(0.08);

// reticles: one locked, one still closing in
const retA = new LockReticle(hud);
const retB = new LockReticle(hud);
retA.update(camera, targets[0], ITEMS.rocket.color, true, 0.016);
retA.update(camera, targets[0], ITEMS.rocket.color, true, 0.3);
retB.update(camera, targets[1], ITEMS.mortar.color, false, 0.016);
retB.update(camera, targets[1], ITEMS.mortar.color, false, 0.08);

// threats: behind, off right edge, on-screen
const th = new ThreatIndicator(hud);
th.warn(camera, new THREE.Vector3(-3, 1, -20), 'rocket', ITEMS.rocket.color);
th.warn(camera, new THREE.Vector3(40, 9, 12), 'mortar', ITEMS.mortar.color);
th.warn(camera, new THREE.Vector3(-14, 6, 30), 'lance', ITEMS.lance.color);
th.update(0.05);

// damage numbers at various ages
const dn = new DamageNumbers(hud);
dn.spawn(targets[2], 24, { color: ITEMS.blaster.color });
dn.update(0.3, camera);
dn.spawn(targets[2], 55);
dn.update(0.15, camera);
dn.spawn(targets[2], 38, { crit: true });
dn.update(0.12, camera);
dn.spawn(targets[3], 100, { kill: true });
dn.update(0.2, camera);

// hit marker + charge meter
const hm = new HitMarker(hud);
hm.hit('kill');
hm.update(0.03);
const cm = new ChargeMeter(hud);
cm.update(0.68, true, ITEMS.lance.color);

(window as unknown as { __ready: boolean }).__ready = true;
