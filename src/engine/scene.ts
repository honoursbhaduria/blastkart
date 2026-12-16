import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import type { Quality } from '../settings';

export interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  setQuality(q: Quality): void;
  resize(): void;
}

export async function createStage(container: HTMLElement, quality: Quality): Promise<Stage> {
  const renderer = new THREE.WebGLRenderer({
    antialias: quality !== 'low',
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(pixelRatio(quality));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = quality !== 'low';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x101a26, 110, 300);

  const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.1, 700);
  camera.position.set(0, 30, 70);

  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x2a2118, 1.1);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  sun.position.set(60, 90, 40);
  sun.castShadow = quality !== 'low';
  sun.shadow.mapSize.set(quality === 'high' ? 2048 : 1024, quality === 'high' ? 2048 : 1024);
  const c = sun.shadow.camera as THREE.OrthographicCamera;
  c.left = -90;
  c.right = 90;
  c.top = 90;
  c.bottom = -90;
  c.near = 10;
  c.far = 260;
  sun.shadow.bias = -0.0006;
  scene.add(sun);
  scene.add(sun.target);

  try {
    const hdr = await new RGBELoader().loadAsync('/assets/env/sky_1k.hdr');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(hdr).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.85;
    scene.background = hdr;
    scene.backgroundBlurriness = 0.55;
    scene.backgroundIntensity = 0.6;
    pmrem.dispose();
  } catch {
    scene.background = new THREE.Color(0x14202e);
  }

  const resize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', resize);

  const setQuality = (q: Quality) => {
    renderer.setPixelRatio(pixelRatio(q));
    renderer.shadowMap.enabled = q !== 'low';
    sun.castShadow = q !== 'low';
    sun.shadow.mapSize.set(q === 'high' ? 2048 : 1024, q === 'high' ? 2048 : 1024);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    renderer.setSize(window.innerWidth, window.innerHeight);
  };

  return { renderer, scene, camera, sun, setQuality, resize };
}

function pixelRatio(q: Quality): number {
  const dpr = window.devicePixelRatio || 1;
  if (q === 'low') return Math.min(dpr, 1);
  if (q === 'medium') return Math.min(dpr, 1.35);
  return Math.min(dpr, 2);
}
