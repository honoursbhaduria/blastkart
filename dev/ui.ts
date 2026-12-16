// UI test bench: /dev/ui.html?screen=menu|garage|settings|hud|results|pause
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { buildArena } from '../src/game/arena';
import '../src/brand/fonts';
import '../src/style.css';
import { loadSettings } from '../src/settings';
import { Kart } from '../src/game/kart';
import { showMainMenu } from '../src/ui/menu';
import { clickLanding } from '../src/ui/landing';
import { getProfile, saveProfile } from '../src/ui/profile';
import { KartPreview } from '../src/ui/preview';
const fps = new URLSearchParams(location.search).get('fps');
if (fps) KartPreview.fpsCap = Number(fps);
import { Hud } from '../src/ui/hud';
import { showResults } from '../src/ui/results';
import { showPause } from '../src/ui/pause';

const screen = new URLSearchParams(location.search).get('screen') ?? 'menu';
const ui = document.getElementById('ui')!;
const game = document.getElementById('game')!;
const settings = loadSettings();
if (!settings.name || /^Pilot\d+$/.test(settings.name)) settings.name = 'Honey Badger';

const NAMES = ['Honey Badger', 'Vortex', 'Kestrel', 'Rook', 'Nyx', 'Blitz', 'Mako', 'Juno', 'Ferro', 'Quill', 'Talon', 'Sable'];
const COLORS = ['#e8471c', '#1e88e5', '#2bb673', '#f2b705', '#8e44ff', '#ff3d8b', '#00bfa6', '#e6e9ef', '#b3122e', '#262a33', '#1e88e5', '#2bb673'];
function fakeKarts(n = 8) {
  return Array.from({ length: n }, (_, i) => {
    const k = new Kart({ body: i % 3, paint: COLORS[i], helmet: '#f5f6f8', number: i + 3 });
    k.id = i;
    k.name = NAMES[i];
    k.isBot = i !== 0;
    k.kills = [6, 9, 4, 7, 2, 5, 1, 3, 0, 2, 1, 0][i];
    k.deaths = [3, 2, 5, 4, 6, 3, 7, 5, 4, 3, 2, 6][i];
    k.score = k.kills * 100 - k.deaths * 25 + [40, 10, 0, 60, 20, 0, 30, 15, 0, 0, 0, 0][i];
    const a = (i / n) * Math.PI * 2;
    k.pos.set(Math.cos(a) * (20 + i * 3), 0, Math.sin(a) * (25 + i * 2));
    k.hp = [72, 100, 45, 20, 88, 60, 100, 15, 100, 100, 100, 100][i];
    return k;
  });
}

/** Renders the real arena behind the UI so screenshots look like the game. */
function backdrop(karts: Kart[] = [], snapshot = false) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  game.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xb9c6d2, 90, 260);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.position.set(30, 55, 20);
  sun.castShadow = true;
  scene.add(sun, new THREE.HemisphereLight(0xcfe3ff, 0x3a3026, 0.35));
  scene.add(buildArena(renderer).group);
  for (const k of karts) {
    k.mesh.root.position.copy(k.pos);
    k.mesh.root.rotation.y = k.yaw;
    scene.add(k.mesh.root);
  }
  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 600);
  camera.position.set(-4 - Math.sin(0.6) * 6.5, 3, -10 - Math.cos(0.6) * 6.5);
  camera.lookAt(-4 + Math.sin(0.6) * 4, 0.9, -10 + Math.cos(0.6) * 4);
  camera.updateMatrixWorld();
  const render = () => renderer.render(scene, camera);
  new HDRLoader().load('/assets/env/sky_1k.hdr', (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = tex;
    scene.background = tex;
    scene.environmentIntensity = 0.8;
    render();
    if (snapshot) {
      // freeze the arena into a still image and release the GL context (keeps software-GL screenshots responsive)
      game.style.background = `url(${renderer.domElement.toDataURL('image/jpeg', 0.9)}) center/cover`;
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    }
  });
  render();
  return { renderer, camera };
}

if (screen === 'menu' || screen === 'garage' || screen === 'settings') {
  // demo progression so the landing widgets have something to show
  const p = getProfile();
  if (p.level === 1 && p.xp === 0) {
    p.level = 12;
    p.xp = 380;
    p.coins = 2450;
    p.cores = 18;
    p.xpBoost = 1.5;
    saveProfile(p);
  }
  if (!location.search.includes('bg=0')) backdrop([], true);
  else game.style.background = 'radial-gradient(120% 90% at 50% 60%, #3a2a22, #0b0d12 70%)';
  showMainMenu({
    settings,
    screen: screen === 'menu' ? 'main' : screen,
    onPlay: (mode, s) => console.log('play', mode, s),
    onCreateRoom: () => console.log('create room'),
    onJoinRoom: (code) => console.log('join', code),
  });
  const modal = new URLSearchParams(location.search).get('modal');
  if (modal) setTimeout(() => clickLanding(modal as any), 300);
} else if (screen === 'hud') {
  const karts = fakeKarts(8);
  const player = karts[0];
  player.pos.set(-4, 0, -10);
  player.yaw = 0.6;
  player.item = (new URLSearchParams(location.search).get('item') as any) ?? 'rocket';
  player.ammo = 1;
  player.vel.set(Math.sin(0.6) * 22.4, Math.cos(0.6) * 22.4);
  player.drifting = true;
  player.driftCharge = 1.1;
  if (location.search.includes('dead')) player.alive = false;
  // a few rivals in view ahead of the player
  karts[1].pos.set(-1.5, 0, 0);
  karts[1].yaw = 1.2;
  karts[2].pos.set(6, 0, 14);
  karts[3].pos.set(-8.5, 0, 4);
  karts[3].yaw = -0.4;
  const { renderer, camera } = backdrop(karts);
  const hud = new Hud(ui);
  (window as any).__hud = hud;
  let t = 0;
  let last = performance.now();
  hud.killFeed('Vortex', 'Rook', 'rocket', player.name);
  hud.killFeed('Honey Badger', 'Kestrel', 'blaster', player.name);
  hud.killFeed(null, 'Blitz', 'wall', player.name);
  hud.killFeed('Mako', 'Juno', 'mine', player.name);
  hud.toast('Double elimination');
  if (!player.alive) hud.showRespawn(12, 'Vortex');
  const loop = () => {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    t += dt;
    hud.update(player, karts, 154 - t, dt);
    hud.setHealthTags(karts, camera, renderer, player);
    requestAnimationFrame(loop);
  };
  loop();
} else if (screen === 'results') {
  backdrop();
  const karts = fakeKarts(10);
  showResults(karts, 0, () => console.log('again'), () => console.log('menu'));
} else if (screen === 'pause') {
  backdrop();
  showPause(() => console.log('resume'), () => console.log('quit'));
}

if (screen === 'preview') {
  document.body.style.background = '#555';
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:200px;top:100px;width:800px;height:500px;outline:1px solid red';
  document.body.appendChild(host);
  const pv = new KartPreview(host, { body: 0, paint: '#e8471c', helmet: '#f5f6f8', number: 7 });
  pv.setStage('showcase');
  (window as any).__pv = pv;
}
