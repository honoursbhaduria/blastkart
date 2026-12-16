import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildKartMesh, type KartLook } from '../game/kart';
import { GarageScene, garageEnvScene, TT_TOP } from './garageScene';
import './garageScene.css';
import { applyShadowMode, countFrame, gfxPixelRatio, onGfx, type Gfx } from '../gfx';

type KartMesh = ReturnType<typeof buildKartMesh>;

export interface KartPreviewOptions {
  /** 'garage' = full-bleed pit garage behind the showcase stage; 'studio' = transparent studio (old look).
   *  'auto' (default): garage when the host is the main menu's `.bk-preview`. */
  env?: 'auto' | 'garage' | 'studio';
}

const DRIVE_TIME = 3.0;
const DRIVE_FROM = -9;
const SHUTTER_REST = 0.1;
const SHUTTER_UP = 2.4;

/** Seconds without input before the turntable resumes its slow auto-rotation. */
const IDLE_RESUME = 4;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Small self-contained turntable renderer for showing a kart in menus. */
export class KartPreview {
  /** Optional global frame cap for menu previews (0 = uncapped). Useful on weak/software GPUs. */
  static fpsCap = 0;
  private lastRender = 0;
  readonly el: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  private turntable = new THREE.Group();
  private plinth = new THREE.Group();
  private showcase = new THREE.Group();
  private studio = new THREE.Group();
  private stage: 'plinth' | 'showcase' = 'plinth';
  private kart: THREE.Object3D | null = null;
  private km: KartMesh | null = null;
  private raf = 0;
  private last = performance.now();
  private angle = 0.6;
  private ro: ResizeObserver;
  private lookKey = '';
  private disposed = false;
  private drag: { x: number; y: number; a: number; tilt: number; lx: number; lt: number; moved: boolean } | null = null;
  // ---- direct manipulation: drag-rotate with inertia, vertical tilt, wheel/pinch zoom, double-click reset
  private flingVel = 0; // rad/s left over after a flick, decays with friction
  private idleFor = 99; // seconds since the last interaction; auto-spin resumes after IDLE_RESUME
  private tilt = 0; // camera height offset (world units), target + eased value
  private tiltCur = 0;
  private zoom = 1; // camera distance multiplier, target + eased value
  private zoomCur = 1;
  private resetTo: number | null = null; // angle the turntable eases back to after a double-click
  private pinch = new Map<number, { x: number; y: number }>();
  private pinchD = 0;
  private spin = 0.35;
  private hemi!: THREE.HemisphereLight;
  private accent!: THREE.PointLight;
  private catcherMat!: THREE.ShadowMaterial;
  private glowMat!: THREE.MeshBasicMaterial;
  private studioEnv: THREE.Texture;
  // ---- garage mode
  private garageWanted: boolean;
  private garage: GarageScene | null = null;
  private garageEnv: THREE.Texture | null = null;
  private inGarage = false;
  private drive = -1; // seconds into the drive-in, -1 = parked
  private spinVel = 0.26;
  private wheelRot = 0;
  private wheelBoost = 0;
  private pitch = 0;
  private pitchVel = 0;
  private hop = 0;
  private hopVel = 0;
  private brakeFlash = 0;
  private prevZ = 0;
  private t0 = performance.now();
  private prevNow = performance.now();
  // ---- graphics settings (src/gfx.ts)
  private gfx: Gfx | null = null;
  private unGfx: () => void = () => {};
  /** Lobby 3D: Lite. The garage is baked into a backdrop texture; each frame draws only the backdrop quad + the kart. */
  private lite = false;
  private liteScene: THREE.Scene | null = null;
  private bakeRT: THREE.WebGLRenderTarget | null = null;
  private bakeKey = '';
  private bakeAt = 0;
  private onVis = () => {
    if (!document.hidden && !this.disposed && !this.raf) {
      this.last = this.prevNow = performance.now();
      this.loop();
    }
  };

  constructor(host: HTMLElement, look: KartLook, opts: KartPreviewOptions = {}) {
    this.el = host;
    const env = opts.env ?? 'auto';
    this.garageWanted = env === 'garage' || (env === 'auto' && host.classList.contains('bk-preview'));
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);
    (window as unknown as { __previewRenderer?: THREE.WebGLRenderer }).__previewRenderer = this.renderer; // QA hook (draw-call counts)

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.studioEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    if (this.garageWanted) this.garageEnv = pmrem.fromScene(garageEnvScene(), 0.03).texture;
    this.scene.environment = this.studioEnv;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    // studio lighting: warm key, cool rim, soft fill
    const key = new THREE.DirectionalLight(0xfff0e0, 3.2);
    key.position.set(4, 7, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const sc = key.shadow.camera;
    sc.left = sc.bottom = -3;
    sc.right = sc.top = 3;
    key.shadow.radius = 6;
    key.shadow.bias = -0.0005;
    const rim = new THREE.DirectionalLight(0x9cc8ff, 2.2);
    rim.position.set(-5, 3, -6);
    const accent = new THREE.PointLight(0xff6a1a, 6, 9, 1.6);
    accent.position.set(-2.5, 0.6, 2.4);
    this.hemi = new THREE.HemisphereLight(0xdde8ff, 0x1a1410, 0.5);
    this.accent = accent;
    this.studio.add(key, rim, accent, this.hemi);
    this.scene.add(this.studio);

    // turntable plinth
    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(1.6, 1.68, 0.12, 72),
      new THREE.MeshStandardMaterial({ color: 0x0d0f13, roughness: 0.85, metalness: 0.0 }),
    );
    deck.position.y = -0.06;
    deck.receiveShadow = true;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.64, 0.016, 8, 120),
      new THREE.MeshBasicMaterial({ color: 0xff6a1a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.0;
    this.plinth.add(deck, ring);
    // a few radial grooves so rotation reads
    const grooveMat = new THREE.MeshBasicMaterial({ color: 0x2a2f38 });
    for (let i = 0; i < 24; i++) {
      const g = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.005, 0.18), grooveMat);
      const a = (i / 24) * Math.PI * 2;
      g.position.set(Math.sin(a) * 1.45, 0.003, Math.cos(a) * 1.45);
      g.rotation.y = a;
      this.plinth.add(g);
    }
    this.turntable.add(this.plinth);
    this.studio.add(this.turntable);

    // showcase stage: invisible shadow catcher + soft orange floor glow (no visible disc)
    this.catcherMat = new THREE.ShadowMaterial({ opacity: 0.55 });
    const catcher = new THREE.Mesh(new THREE.CircleGeometry(4, 64), this.catcherMat);
    catcher.rotation.x = -Math.PI / 2;
    catcher.receiveShadow = true;
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 4.4),
      (this.glowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85 })),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -0.01;
    this.showcase.add(glow, catcher);
    this.showcase.visible = false;
    this.studio.add(this.showcase);

    this.camera.position.set(4.4, 2.1, 4.9);
    this.camera.lookAt(0, 0.35, 0);

    this.setLook(look);

    const c = this.renderer.domElement;
    c.style.cursor = 'grab';
    c.style.touchAction = 'none';
    c.tabIndex = 0;
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'Your kart. Drag or use the arrow keys to rotate, double-click to reset.');
    c.style.outline = 'none';
    c.addEventListener('pointerdown', (e) => {
      this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch.size === 2) {
        const [p1, p2] = [...this.pinch.values()];
        this.pinchD = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        this.drag = null;
        return;
      }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.drag = { x: e.clientX, y: e.clientY, a: this.angle, tilt: this.tilt, lx: e.clientX, lt: performance.now(), moved: false };
      this.flingVel = 0;
      this.resetTo = null;
      this.idleFor = 0;
      c.setPointerCapture(e.pointerId);
      c.style.cursor = 'grabbing';
    });
    c.addEventListener('pointermove', (e) => {
      if (this.pinch.has(e.pointerId)) this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch.size === 2) {
        const [p1, p2] = [...this.pinch.values()];
        const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        if (this.pinchD > 0) this.setZoom(this.zoom * (this.pinchD / d));
        this.pinchD = d;
        this.idleFor = 0;
        return;
      }
      const d = this.drag;
      if (!d || this.drive >= 0) return;
      const now = performance.now();
      const dx = e.clientX - d.x;
      if (Math.abs(dx) + Math.abs(e.clientY - d.y) > 4) d.moved = true;
      this.angle = d.a + dx * 0.01;
      this.tilt = Math.max(-0.3, Math.min(0.55, d.tilt + (e.clientY - d.y) * 0.004));
      // instantaneous angular velocity, smoothed, for the flick on release
      const ddt = Math.max(1, now - d.lt) / 1000;
      const v = ((e.clientX - d.lx) * 0.01) / ddt;
      this.flingVel = this.flingVel * 0.6 + v * 0.4;
      d.lx = e.clientX;
      d.lt = now;
      this.idleFor = 0;
    });
    const up = (e: PointerEvent) => {
      this.pinch.delete(e.pointerId);
      if (this.pinch.size < 2) this.pinchD = 0;
      if (!this.drag) return;
      // a pause before letting go kills the fling
      if (reducedMotion() || performance.now() - this.drag.lt > 90) this.flingVel = 0;
      this.flingVel = Math.max(-9, Math.min(9, this.flingVel));
      this.drag = null;
      this.idleFor = 0;
      c.style.cursor = 'grab';
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    // a drag never becomes a click on anything underneath
    c.addEventListener('click', (e) => e.stopPropagation());
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setZoom(this.zoom * Math.exp(e.deltaY * 0.0012));
      this.idleFor = 0;
    }, { passive: false });
    c.addEventListener('dblclick', () => this.resetView());
    c.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        this.resetTo = null;
        this.flingVel = 0;
        this.angle += e.key === 'ArrowLeft' ? -0.26 : 0.26;
        this.idleFor = 0;
      } else if (e.key === 'Home' || e.key === '0') this.resetView();
    });

    document.addEventListener('visibilitychange', this.onVis);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.unGfx = onGfx((g) => this.applyGfx(g));
    this.resize();
    this.loop();
  }

  /** Graphics settings: resolution, shadows, frame cap, Lite backdrop. Applied live. */
  private applyGfx(g: Gfx) {
    this.gfx = g;
    this.lite = g.lobbyLite;
    KartPreview.fpsCap = g.maxFps;
    this.renderer.setPixelRatio(gfxPixelRatio(g, g.lobbyLite ? 1 : 1.5));
    applyShadowMode(this.renderer, this.scene, g.lobbyLite ? 'off' : g.shadows);
    if (!this.lite) this.leaveLite();
    this.bakeKey = '';
    this.resize();
  }

  /** Moves the kart carrier back into the garage scene and frees the backdrop. */
  private leaveLite() {
    if (this.garage && this.garage.carrier.parent !== this.garage.root) this.garage.root.add(this.garage.carrier);
    this.bakeRT?.dispose();
    this.bakeRT = null;
  }

  private draw(now: number) {
    if (!(this.lite && this.inGarage && this.garage)) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const g = this.garage;
    if (!this.liteScene) {
      // the kart's own light rig, matched to the garage key / rims / ambient (no shadows in Lite)
      const ls = (this.liteScene = new THREE.Scene());
      ls.add(new THREE.HemisphereLight(0x8a9bb5, 0x1a1612, 0.45));
      const key = new THREE.SpotLight(0xffdcb4, 70, 14, 0.52, 0.65, 1.6);
      key.position.copy(g.key.position);
      key.target.position.copy(g.key.target.position);
      ls.add(key, key.target);
      const rim = new THREE.DirectionalLight(0x86b4ff, 1.6);
      rim.position.set(0, 3, -4);
      ls.add(rim);
    }
    const ls = this.liteScene;
    ls.environment = this.scene.environment;
    ls.environmentIntensity = this.scene.environmentIntensity;
    if (g.carrier.parent !== ls) ls.add(g.carrier);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.camera.updateMatrixWorld();
    const key = `${size.x}x${size.y}|${this.camera.matrixWorld.elements.map((v) => v.toFixed(3)).join(',')}|${this.camera.projectionMatrix.elements[8].toFixed(3)},${this.camera.projectionMatrix.elements[9].toFixed(3)},${this.camera.fov.toFixed(2)}|${g.shutterHeight.toFixed(2)}`;
    // re-bake when the view changes, and every few seconds (late-loading textures, shutter)
    if (key !== this.bakeKey || now - this.bakeAt > 3000) {
      this.bakeKey = key;
      this.bakeAt = now;
      if (!this.bakeRT || this.bakeRT.width !== size.x || this.bakeRT.height !== size.y) {
        this.bakeRT?.dispose();
        // linear HDR: the backdrop quad is tone-mapped once, on screen, like the live scene
        this.bakeRT = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
        this.bakeRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
      }
      this.renderer.setRenderTarget(this.bakeRT);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      ls.background = this.bakeRT.texture;
    }
    this.renderer.render(ls, this.camera);
  }

  /** 'plinth' = turntable disc (garage); 'showcase' = the landing hero stage (pit-garage backdrop when enabled). */
  setStage(stage: 'plinth' | 'showcase') {
    const prev = this.stage;
    this.stage = stage;
    const garage = stage === 'showcase' && this.garageWanted;
    this.setGarage(garage);
    if (garage) {
      // the kart is simply parked on the turntable (no intro); driveIn() stays available as an opt-in
      void prev;
      this.resize();
      return;
    }
    this.plinth.visible = stage === 'plinth';
    this.showcase.visible = stage === 'showcase';
    // showcase sits in the lit landing showroom: a brighter fill than the garage plinth so the kart never reads murky
    const bright = stage === 'showcase';
    this.scene.environmentIntensity = bright ? 0.8 : 0.55;
    this.hemi.intensity = bright ? 0.85 : 0.5;
    this.hemi.groundColor.set(bright ? 0x4a4238 : 0x1a1410);
    this.accent.intensity = bright ? 4 : 6;
    this.catcherMat.opacity = bright ? 0.6 : 0.55;
    this.glowMat.opacity = bright ? 0.5 : 0.85;
    if (stage === 'showcase') {
      this.camera.position.set(3.9, 1.55, 4.3);
      this.camera.lookAt(0, 0.42, 0);
      this.spin = 0.45;
    } else {
      this.camera.position.set(4.4, 2.1, 4.9);
      this.camera.lookAt(0, 0.35, 0);
      this.spin = 0.35;
    }
    this.resize();
  }

  private setZoom(z: number) {
    this.zoom = Math.max(0.86, Math.min(1.12, z));
  }
  /** Smoothly return to the default angle, height and distance. */
  resetView() {
    this.flingVel = 0;
    this.tilt = 0;
    this.zoom = 1;
    // nearest equivalent of the rest angle so it never spins the long way round
    const rest = 0.6;
    this.resetTo = rest + Math.round((this.angle - rest) / (Math.PI * 2)) * Math.PI * 2;
    this.idleFor = 0;
  }
  /** Turntable angle step shared by both stages: drag > fling > reset ease > auto-spin after IDLE_RESUME idle seconds. */
  private stepAngle(dt: number, autoSpeed: number) {
    this.idleFor += dt;
    const k = 1 - Math.exp(-dt * 6);
    this.tiltCur += (this.tilt - this.tiltCur) * k;
    this.zoomCur += (this.zoom - this.zoomCur) * k;
    if (this.drag) return;
    if (this.resetTo !== null) {
      this.angle += (this.resetTo - this.angle) * k;
      if (Math.abs(this.resetTo - this.angle) < 1e-3) this.resetTo = null;
      return;
    }
    if (Math.abs(this.flingVel) > 0.02) {
      this.angle += this.flingVel * dt;
      this.flingVel *= Math.exp(-2.5 * dt);
      return;
    }
    this.flingVel = 0;
    if (this.idleFor >= IDLE_RESUME) {
      // ramp back into the slow spin over ~1.5 s
      this.spinVel += (autoSpeed - this.spinVel) * Math.min(1, dt * 0.7);
      this.angle += dt * this.spinVel;
    } else this.spinVel = 0;
  }

  /** Opt-in: roll the kart in from the yard, through the shutter, onto the turntable (garage backdrop only). Not played automatically. */
  driveIn() {
    if (!this.inGarage) return;
    if (reducedMotion()) {
      this.drive = -1;
      return;
    }
    this.drive = 0;
    this.angle = 0;
    this.spinVel = 0;
    this.prevZ = DRIVE_FROM;
    this.garage?.setShutter(SHUTTER_UP);
  }

  private setGarage(on: boolean) {
    if (on && !this.garage) {
      this.garage = new GarageScene();
      this.scene.add(this.garage.root);
      if (this.gfx) applyShadowMode(this.renderer, this.scene, this.gfx.lobbyLite ? 'off' : this.gfx.shadows);
    }
    if (on === this.inGarage) return;
    this.inGarage = on;
    this.studio.visible = !on;
    if (this.garage) this.garage.root.visible = on;
    this.el.classList.toggle('gx-full', on);
    this.el.closest('.bk-menu')?.classList.toggle('gx-garage-on', on);
    this.scene.environment = on ? this.garageEnv : this.studioEnv;
    this.scene.environmentIntensity = on ? 0.9 : 0.55;
    this.scene.fog = on ? new THREE.Fog(0x05060a, 11, 26) : null;
    this.renderer.setClearColor(on ? 0x05060a : 0x000000, on ? 1 : 0);
    this.renderer.toneMappingExposure = on ? 1.1 : 1.05;
    this.camera.clearViewOffset();
    this.mountKart();
  }

  private mountKart() {
    if (!this.kart) return;
    this.kart.removeFromParent();
    if (this.inGarage && this.garage) {
      this.garage.carrier.add(this.kart);
      this.kart.position.set(0, 0, 0);
    } else {
      this.turntable.add(this.kart);
      this.kart.position.set(0, 0, 0);
      this.kart.rotation.set(0, 0, 0);
    }
  }

  /** Horizontal framing offset (-1..1) to push the kart left/right in the canvas. */
  frameOffset = 0;
  /** QA/dev only: pin the garage camera (world position + look target). */
  debugCamera: { pos: [number, number, number]; target: [number, number, number] } | null = null;

  setLook(look: KartLook) {
    const key = JSON.stringify(look);
    if (key === this.lookKey) return;
    const first = !this.lookKey;
    this.lookKey = key;
    if (this.kart) {
      this.kart.removeFromParent();
      disposeTree(this.kart);
    }
    const m = buildKartMesh(look);
    this.km = m;
    this.kart = m.root;
    this.mountKart();
    if (!first) {
      // a little "rev": wheels spin up and the chassis hops on its springs
      this.wheelBoost = 1;
      this.hopVel = 0.55;
      m.driver?.celebrate?.();
    }
  }

  private resize() {
    const w = Math.max(1, this.el.clientWidth);
    const h = Math.max(1, this.el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.inGarage) {
      // keep a constant horizontal field so the kart stays centre stage between the UI columns;
      // narrower screens get a taller view instead of a cropped kart
      const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(40) / 2) * (16 / 9));
      const vfov = 2 * Math.atan(Math.tan(hfov / 2) / this.camera.aspect);
      this.camera.fov = Math.min(66, Math.max(30, THREE.MathUtils.radToDeg(vfov)));
      this.garage?.setViewportHeight(h * this.renderer.getPixelRatio() / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    } else {
      // keep the kart comfortably framed on narrow panels
      this.camera.fov = this.stage === 'showcase' ? (w / h < 1.2 ? 34 : 27) : w / h < 1 ? 38 : 28;
    }
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.raf = 0;
    if (this.disposed) return;
    if (document.hidden) return; // resumed by visibilitychange
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const prevNow = this.prevNow;
    this.prevNow = now;
    if (this.el.clientWidth === 0) return; // host hidden (display:none)
    if (this.inGarage) {
      // garage animation runs on wall-clock time (capped) so a slow machine still finishes the drive-in;
      // springs are sub-stepped inside
      this.tickGarage(Math.min(0.25, (now - prevNow) / 1000), (now - this.t0) / 1000);
    }
    else {
      this.stepAngle(dt, this.spin);
      this.turntable.rotation.y = this.angle;
      if (this.frameOffset) {
        const w = this.el.clientWidth;
        const h = this.el.clientHeight;
        this.camera.setViewOffset(w, h, -this.frameOffset * w * 0.5, 0, w, h);
      }
    }
    const cap = KartPreview.fpsCap;
    if (!cap || now - this.lastRender >= 1000 / cap) {
      this.lastRender = now;
      this.draw(now);
      countFrame();
    }
  };

  private tickGarage(dt: number, t: number) {
    const g = this.garage!;
    const m = this.km;
    let z = 0;
    let speed = 0;
    if (this.drive >= 0) {
      this.drive += dt;
      const u = Math.min(1, this.drive / DRIVE_TIME);
      const e = 1 - Math.pow(1 - u, 3);
      z = DRIVE_FROM * (1 - e);
      speed = (z - this.prevZ) / Math.max(dt, 1e-4);
      this.prevZ = z;
      if (u >= 1) {
        this.drive = -1;
        this.pitchVel -= 0.9; // nose dives as it stops
        this.brakeFlash = 1;
        speed = 0;
      }
    } else {
      this.stepAngle(dt, 0.26);
    }
    // shutter: up while the kart is outside, then rolls back down behind it
    const want = this.drive >= 0 && z < -3.7 ? SHUTTER_UP : SHUTTER_REST;
    const cur = g.shutterHeight;
    if (Math.abs(want - cur) > 1e-3) g.setShutter(cur + Math.sign(want - cur) * Math.min(Math.abs(want - cur), dt * (want > cur ? 3 : 1.1)));

    g.carrier.position.set(0, TT_TOP * smooth(-1.9, -1.35, z), z);
    g.carrier.rotation.y = this.angle;
    g.deck.rotation.y = this.angle;

    if (m) {
      // wheels roll with the drive-in, or rev briefly after a selection change
      this.wheelBoost = Math.max(0, this.wheelBoost - dt * 0.8);
      this.wheelRot += (speed / 0.26) * dt + this.wheelBoost * this.wheelBoost * 26 * dt;
      for (const w of m.wheels) w.rotation.x = this.wheelRot;
      // springs: pitch (braking dive) + hop
      for (let left = dt; left > 1e-5; left -= 1 / 60) {
        const h = Math.min(left, 1 / 60);
        this.pitchVel += (-40 * this.pitch - 5 * this.pitchVel) * h;
        this.pitch += this.pitchVel * h;
        this.hopVel += (-60 * this.hop - 6 * this.hopVel) * h;
        this.hop += this.hopVel * h;
      }
      const idle = Math.sin(t * 2.2) * 0.004 + Math.sin(t * 37) * 0.0012 * (this.drive >= 0 ? 2 : 1);
      m.body.position.y = 0.02 + idle + this.hop * 0.08;
      m.body.rotation.x = this.pitch * 0.05 + (this.drive >= 0 ? -0.008 : 0);
      m.body.rotation.z = Math.sin(t * 1.3) * 0.004;
      m.driver?.update(dt, { steer: this.drive >= 0 ? Math.sin(t * 2) * 0.08 : Math.sin(t * 0.6) * 0.15, speed: Math.abs(speed) });
      this.brakeFlash = Math.max(0, this.brakeFlash - dt * 0.6);
      m.lights.brake.emissiveIntensity = 0.9 + this.brakeFlash * 2.2 + (this.drive >= 0 && z > -3 ? 1.5 : 0);
    }
    if (!this.lite) g.update(t);

    // camera: slow breathing orbit around a 3/4-front view (held still in Lite, so the baked backdrop stays valid)
    const tc = this.lite ? 0 : t;
    const yaw = 0.16 + Math.sin(tc * 0.09) * 0.07;
    const dist = (5.8 + Math.sin(tc * 0.13) * 0.1) * this.zoomCur;
    const cy = 1.15 + Math.sin(tc * 0.17) * 0.05 + this.tiltCur; // tilt clamped to [-0.3, 0.55]: stays above the floor, under the ceiling
    this.camera.position.set(Math.sin(yaw) * dist, cy, Math.cos(yaw) * dist);
    // follow the kart a little while it rolls in
    const look = new THREE.Vector3(0, 0.75, Math.max(-2.5, z * 0.25));
    if (this.debugCamera) {
      this.camera.position.set(...this.debugCamera.pos);
      look.set(...this.debugCamera.target);
    }
    this.camera.lookAt(look);
    // shift the image down a touch (off-axis, verticals stay straight) so the kart sits between the logo and the play bar
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    this.camera.setViewOffset(w, h, 0, h * 0.12, w, h);
  }

  destroy() {
    this.disposed = true;
    this.unGfx();
    this.leaveLite();
    this.liteScene = null;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    this.el.classList.remove('gx-full');
    this.el.closest('.bk-menu')?.classList.remove('gx-garage-on');
    this.garage?.dispose();
    disposeTree(this.scene);
    this.studioEnv.dispose();
    this.garageEnv?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Debug/QA: draw calls of the last frame. */
  get drawCalls() {
    return this.renderer.info.render.calls;
  }
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMat);
    else if (mat) disposeMat(mat);
  });
}
function disposeMat(m: THREE.Material) {
  // blob shadow texture is cached module-wide in kart.ts; only per-kart number plates (128px wide) are disposed
  for (const v of Object.values(m)) {
    if (v instanceof THREE.Texture && (v.image as HTMLCanvasElement | undefined)?.width === 128) v.dispose();
  }
  m.dispose();
}

let glowTex: THREE.Texture | null = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grd.addColorStop(0, 'rgba(255,110,40,0.16)');
  grd.addColorStop(0.45, 'rgba(255,90,20,0.06)');
  grd.addColorStop(1, 'rgba(255,80,10,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
