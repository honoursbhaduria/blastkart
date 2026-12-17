import { uiWords } from '../ui/touch';
import * as THREE from 'three';
import type { Arena } from './arena';
import '../ui/flyover.css';

/** Length of the match-start establishing shot (seconds). */
export const FLYOVER_TIME = 3.5;
/** Reduced motion: a still wide shot for this long, then a cut to the chase camera. */
const STILL_TIME = 1.5;
/** Minimum clearance (m) kept between the camera and anything below it. */
const CLEAR = 4;

export interface FlyoverOpts {
  arena: Arena;
  renderer: THREE.WebGLRenderer;
  ui: HTMLElement;
  mapName: string;
  modeName: string;
  /** team bases (team modes): the aerial frames the axis between them across the screen */
  bases?: [THREE.Vector3, THREE.Vector3] | null;
  /** skip input is ignored while this returns true (pause menu open) */
  isPaused(): boolean;
}

const smoother = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** gentle in, gentle out (sine), so the aerial drifts and the swoop settles into the chase pose */
const easeInOut = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));

/**
 * Cinematic match-start establishing shot: a slow high orbit over the whole arena, then a swooping
 * descent along a centripetal Catmull-Rom spline that lands exactly on the chase camera's pose.
 * The match keeps calling ChaseCamera.update() as usual; apply() then overrides the camera with the
 * flyover pose (reading the chase pose it is about to replace as the landing target).
 * Time does not advance while the lobby->match intro still covers the screen.
 */
export class Flyover {
  done = false;
  private t = 0;
  private readonly total: number;
  private readonly reduced: boolean;
  private curve: THREE.CatmullRomCurve3 | null = null;
  /** extra height along the curve (sampled at N+1 arc-length points) so it never dips into geometry */
  private lift: number[] = [];
  private endPos = new THREE.Vector3();
  private aerialLook = new THREE.Vector3();
  private stillPos = new THREE.Vector3();
  private el: HTMLElement;
  private shadowExt = 45;
  private shadowFar = 200;
  private ground: { at: (x: number, z: number) => number; top: number } | null = null;
  private tmpP = new THREE.Vector3();
  private tmpL = new THREE.Vector3();
  private tmpD = new THREE.Vector3();
  private off: () => void;

  constructor(private o: FlyoverOpts) {
    this.reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.total = this.reduced ? STILL_TIME : FLYOVER_TIME;
    const el = document.createElement('div');
    el.className = 'bk-fly';
    el.innerHTML = `<div class="bk-fly-plate"><small></small><b></b></div><div class="bk-fly-skip"><kbd>${uiWords().flySkip}</kbd><span>SKIP</span></div>`;
    (el.querySelector('small') as HTMLElement).textContent = o.modeName;
    (el.querySelector('b') as HTMLElement).textContent = o.mapName;
    o.ui.appendChild(el);
    this.el = el;
    o.ui.classList.add('bk-flying');

    const skip = (e: Event) => {
      if (this.done || o.isPaused() || this.covered()) return;
      if (e instanceof KeyboardEvent && (e.code === 'Escape' || e.repeat)) return;
      this.skip();
    };
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    window.addEventListener('touchstart', skip, { passive: true });
    this.off = () => {
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
      window.removeEventListener('touchstart', skip);
    };
  }

  /** the lobby->match intro still covers the screen: hold on the opening frame */
  private covered() {
    return !!document.querySelector('.mintro');
  }

  skip() {
    this.finish();
  }

  update(dt: number) {
    if (this.done) return;
    if (this.covered()) return;
    this.el.classList.add('show');
    this.t += dt;
    const s = this.t / this.total;
    // the lower-third rides the aerial part, then gets out of the way of the swoop
    if (s > (this.reduced ? 0.85 : 0.6)) this.el.classList.add('out');
    if (this.t >= this.total) this.finish();
  }

  private finish() {
    if (this.done) return;
    this.done = true;
    this.off();
    this.o.ui.classList.remove('bk-flying');
    this.el.classList.add('out');
    setTimeout(() => this.el.remove(), 400);
  }

  dispose() {
    this.finish();
    this.el.remove();
  }

  /**
   * Override the camera (currently holding the chase pose) with the flyover pose, and widen the sun's
   * shadow frustum so the whole arena casts shadows from up high. Restores the shadow box when done.
   */
  apply(cam: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, sunDir: THREE.Vector3, focus: THREE.Vector3) {
    const sc = sun.shadow.camera;
    if (this.done) {
      if (this.curve) {
        sc.left = sc.bottom = -this.shadowExt;
        sc.right = sc.top = this.shadowExt;
        sc.far = this.shadowFar;
        sc.updateProjectionMatrix();
      }
      return;
    }
    // chase pose = landing target
    const endPos = this.tmpP.copy(cam.position);
    const endDir = cam.getWorldDirection(this.tmpD).clone();
    const endFov = cam.fov;
    if (!this.curve) {
      this.shadowFar = sc.far;
      this.shadowExt = sc.right;
    }
    // (re)plan while still on the opening frame: modes may re-seat the player on their first update
    if (!this.curve || (this.t < 0.05 && endPos.distanceToSquared(this.endPos) > 0.25)) this.build(endPos, endDir);

    const half = this.o.arena.half;
    let w: number; // 0 = aerial framing, 1 = chase framing
    if (this.reduced) {
      cam.position.copy(this.stillPos);
      cam.up.set(0, 1, 0);
      cam.lookAt(this.aerialLook);
      cam.fov = 55;
      w = 0;
    } else {
      const s = this.t / this.total;
      const u = easeInOut(s);
      const p = this.curve!.getPointAt(u, new THREE.Vector3());
      // tiny drift of the landing target (spring settling) folded in so the final frame matches exactly
      p.addScaledVector(this.tmpL.copy(endPos).sub(this.endPos), u);
      p.y += this.liftAt(u);
      w = smoother((u - 0.4) / 0.6);
      const lookChase = this.tmpL.copy(endPos).addScaledVector(endDir, 8);
      const look = this.aerialLook.clone().lerp(lookChase, w);
      cam.position.copy(p);
      cam.lookAt(look);
      cam.fov = 55 + (endFov - 55) * w;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // shadows: cover the arena from altitude, shrink back to the gameplay box near the ground
    const ext = THREE.MathUtils.lerp(half * 1.2, this.shadowExt, w);
    sc.left = sc.bottom = -ext;
    sc.right = sc.top = ext;
    sc.far = this.shadowFar + (1 - w) * 160;
    sc.updateProjectionMatrix();
    const fx = focus.x * w;
    const fz = focus.z * w;
    const sd = this.tmpD.copy(sunDir).normalize().multiplyScalar(90 + (1 - w) * 90);
    sun.position.set(fx + sd.x, sd.y, fz + sd.z);
    sun.target.position.set(fx, 0, fz);
  }

  private build(endPos: THREE.Vector3, endDir: THREE.Vector3) {
    this.endPos.copy(endPos);
    const arena = this.o.arena;
    const half = arena.half;
    if (!this.ground) {
      const groundAt = heightField(this.o.renderer, arena.group, half * 1.1);
      // tallest thing inside the arena -> aerial altitude
      let top = 0;
      for (let x = -half; x <= half; x += 2) for (let z = -half; z <= half; z += 2) top = Math.max(top, groundAt(x, z));
      this.ground = { at: groundAt, top };
    }
    const groundAt = this.ground.at;
    const top = this.ground.top;
    const alt = Math.max(half * 0.62, top + 14);

    // forward of the player's view, flattened
    const fwd = new THREE.Vector3(endDir.x, 0, endDir.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    fwd.normalize();
    // the orbit ends high up behind the player, already looking the way they face; the swoop is then a
    // crane-down onto the chase pose, with the whole arena ahead in frame the entire time
    const a1 = Math.atan2(-fwd.x, -fwd.z);
    const azOf = (a: number) => new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    // start azimuth: team modes put the base axis across the screen; otherwise a ~70-degree sweep
    let a0 = a1 - 1.2;
    const b = this.o.bases;
    if (b) {
      const ax = Math.atan2(b[1].x - b[0].x, b[1].z - b[0].z) + Math.PI / 2;
      let bd = Infinity;
      for (const c of [ax, ax + Math.PI]) {
        let d = Math.atan2(Math.sin(c - a1), Math.cos(c - a1));
        if (Math.abs(d) < 0.6) d = d < 0 ? -0.6 : 0.6;
        if (Math.abs(d) < bd) {
          bd = Math.abs(d);
          a0 = a1 + d;
        }
      }
    }
    const R = half * 0.92;
    const orbit = (a: number, r: number, y: number) => azOf(a).multiplyScalar(r).setY(y);
    const am = (a0 + a1) / 2;
    this.aerialLook.set(0, 0, 0);
    const above = endPos.clone().addScaledVector(fwd, -7);
    above.y = Math.max(endPos.y + 9, groundAt(above.x, above.z) + CLEAR + 4);
    const r1 = Math.min(half * 0.98, Math.max(R * 0.8, Math.hypot(above.x, above.z) + 10));
    const p2 = orbit(a1, r1, alt * 0.9);
    const mid = p2.clone().lerp(above, 0.55);
    mid.y = THREE.MathUtils.lerp(p2.y, above.y, 0.6);
    const pts = [orbit(a0, R, alt), orbit(am, R * 0.97, alt * 0.97), p2, mid, above, endPos.clone()];
    this.stillPos.copy(orbit(am, R, alt));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.curve = curve;

    // clearance: sample the path, raise any sample closer than CLEAR to what is under it, then spread the lift
    // smoothly along the path (fading to zero at the landing so it still meets the chase pose)
    const N = 64;
    const raw: number[] = [];
    for (let i = 0; i <= N; i++) {
      const p = curve.getPointAt(i / N);
      let g = groundAt(p.x, p.z);
      g = Math.max(g, groundAt(p.x + 2.5, p.z), groundAt(p.x - 2.5, p.z), groundAt(p.x, p.z + 2.5), groundAt(p.x, p.z - 2.5));
      const need = i >= N - 2 ? 0 : Math.max(0, g + CLEAR - p.y);
      raw.push(need);
    }
    const lift = raw.map((_, i) => {
      let m = 0;
      for (let j = Math.max(0, i - 6); j <= Math.min(N, i + 6); j++) {
        const k = 1 - Math.abs(j - i) / 7;
        m = Math.max(m, raw[j] * smoother(k + 0.3));
      }
      return m;
    });
    this.lift = lift;
  }

  private liftAt(u: number) {
    const N = this.lift.length - 1;
    if (N < 1) return 0;
    const f = Math.min(N, Math.max(0, u * N));
    const i = Math.min(N - 1, Math.floor(f));
    return THREE.MathUtils.lerp(this.lift[i], this.lift[i + 1], f - i);
  }
}

/**
 * Height of the highest visible surface under any (x, z) inside [-span, span]: one top-down orthographic pass
 * of the arena into a small target that writes world Y (0..HMAX m) as colour. Cheap (one draw of the map),
 * exact for merged and instanced geometry, unlike raycasting thousands of instances.
 */
function heightField(renderer: THREE.WebGLRenderer, group: THREE.Object3D, span: number) {
  const RES = 192;
  const HMAX = 120;
  const mat = new THREE.ShaderMaterial({
    vertexShader: `varying float vY;
      void main() {
        vec4 wp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
        wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vY = wp.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `varying float vY;
      void main() { float h = clamp(vY / ${HMAX.toFixed(1)}, 0.0, 1.0) * 255.0; gl_FragColor = vec4(floor(h) / 255.0, fract(h), 0.0, 1.0); }`,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const rt = new THREE.WebGLRenderTarget(RES, RES, { depthBuffer: true });
  const cam = new THREE.OrthographicCamera(-span, span, span, -span, 1, 600);
  cam.position.set(0, 400, 0);
  cam.up.set(0, 0, -1);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const tmp = new THREE.Scene();
  tmp.overrideMaterial = mat;
  const parent = group.parent;
  const hidden: THREE.Object3D[] = [];
  group.traverse((o) => {
    // particles / lines / sprites are not solid
    if (o.visible && ((o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine)) {
      o.visible = false;
      hidden.push(o);
    }
  });
  const buf = new Uint8Array(RES * RES * 4);
  const prevRT = renderer.getRenderTarget();
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevShadow = renderer.shadowMap.autoUpdate;
  try {
    tmp.add(group);
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(tmp, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, RES, RES, buf);
  } finally {
    renderer.setRenderTarget(prevRT);
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.shadowMap.autoUpdate = prevShadow;
    if (parent) parent.add(group);
    else tmp.remove(group);
    hidden.forEach((o) => (o.visible = true));
    rt.dispose();
    mat.dispose();
  }
  // rows: readPixels starts at the bottom of the target = +Z (camera up is -Z)
  const at = (i: number, j: number) => {
    const k = (j * RES + i) * 4;
    return ((buf[k] + buf[k + 1] / 255) / 255) * HMAX;
  };
  return (x: number, z: number) => {
    const fi = ((x + span) / (2 * span)) * RES;
    const fj = ((z + span) / (2 * span)) * RES; // row 0 of the readback is the bottom of the image = +Z
    const i0 = Math.floor(fi);
    const j0 = RES - 1 - Math.floor(fj);
    let m = 0;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        const i = i0 + di;
        const j = j0 + dj;
        if (i >= 0 && j >= 0 && i < RES && j < RES) m = Math.max(m, at(i, j));
      }
    return m;
  };
}
