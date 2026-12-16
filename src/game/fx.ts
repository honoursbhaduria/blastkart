import * as THREE from 'three';

/**
 * Pooled particle effects. Everything is pre-allocated: two GPU point systems
 * (additive glow + alpha smoke), an InstancedMesh for debris, one for tracers,
 * a small ring pool for shockwaves and a fixed set of point lights (always in
 * the scene so the light count never changes and shaders never recompile).
 */

// ---------- canvas textures ----------
function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function glowTexture() {
  return canvasTex(64, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.25, 'rgba(255,255,255,0.75)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.18)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  });
}

function smokeTexture(seed0 = 7, core = 0.32) {
  return canvasTex(128, (g, s) => {
    // a cluster of soft blobs gives a billowy, non-circular puff
    let seed = seed0;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2;
      const d = rnd() * s * 0.22;
      const x = s / 2 + Math.cos(a) * d;
      const y = s / 2 + Math.sin(a) * d;
      const r = s * (0.12 + rnd() * 0.16);
      const v = 200 + Math.floor(rnd() * 55);
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, `rgba(${v},${v},${v},${core})`);
      grd.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = grd;
      g.fillRect(0, 0, s, s);
    }
  });
}

function ringTexture() {
  return canvasTex(128, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.7, 'rgba(255,255,255,0.35)');
    grd.addColorStop(0.88, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  });
}

// ---------- GPU point system ----------
const VERT = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
attribute float aRot;
uniform float uScale;
varying vec4 vColor;
varying float vRot;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  vColor = aColor;
  vRot = aRot;
}`;
const FRAG = /* glsl */ `
uniform sampler2D uMap;
varying vec4 vColor;
varying float vRot;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vRot), s = sin(vRot);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
  vec4 t = texture2D(uMap, p);
  float a = vColor.a * t.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor.rgb * t.rgb, a);
}`;

export interface EmitOpts {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life: number;
  size0: number; size1: number;
  /** start / end colour (linear RGB, may exceed 1 for bloom) */
  c0: THREE.Color; c1: THREE.Color;
  alpha?: number;
  drag?: number;
  grav?: number;
  spin?: number;
  /** fraction of life used to fade in (smoke) */
  fadeIn?: number;
}

class PointSystem {
  readonly points: THREE.Points;
  private n = 0;
  private pos: Float32Array;
  private vel: Float32Array;
  private col0: Float32Array;
  private col1: Float32Array;
  private prm: Float32Array; // life, maxLife, size0, size1, alpha, drag, grav, rot, spin, fadeIn
  private aPos: THREE.BufferAttribute;
  private aSize: THREE.BufferAttribute;
  private aColor: THREE.BufferAttribute;
  private aRot: THREE.BufferAttribute;
  private uniforms: { uMap: { value: THREE.Texture }; uScale: { value: number } };
  static readonly P = 10;

  constructor(readonly max: number, map: THREE.Texture, additive: boolean, order: number, private linearFade = false) {
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col0 = new Float32Array(max * 3);
    this.col1 = new Float32Array(max * 3);
    this.prm = new Float32Array(max * PointSystem.P);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aColor = new THREE.BufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aRot = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('aSize', this.aSize);
    g.setAttribute('aColor', this.aColor);
    g.setAttribute('aRot', this.aRot);
    g.setDrawRange(0, 0);
    this.uniforms = { uMap: { value: map }, uScale: { value: 500 } };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = order;
    const size = new THREE.Vector2();
    this.points.onBeforeRender = (renderer, _s, camera) => {
      renderer.getDrawingBufferSize(size);
      const cam = camera as THREE.PerspectiveCamera;
      const fov = cam.isPerspectiveCamera ? cam.fov : 60;
      this.uniforms.uScale.value = size.y / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    };
  }

  get count() {
    return this.n;
  }

  emit(o: EmitOpts) {
    // Particles: Low drops a share of sprites (smoke, sparks, glow) up front
    if (FX.density < 1 && Math.random() > FX.density) return;
    let i = this.n;
    if (i >= this.max) i = Math.floor(Math.random() * this.max); // overwrite a random one
    else this.n++;
    const i3 = i * 3;
    this.pos[i3] = o.x; this.pos[i3 + 1] = o.y; this.pos[i3 + 2] = o.z;
    this.vel[i3] = o.vx ?? 0; this.vel[i3 + 1] = o.vy ?? 0; this.vel[i3 + 2] = o.vz ?? 0;
    this.col0[i3] = o.c0.r; this.col0[i3 + 1] = o.c0.g; this.col0[i3 + 2] = o.c0.b;
    this.col1[i3] = o.c1.r; this.col1[i3 + 1] = o.c1.g; this.col1[i3 + 2] = o.c1.b;
    const p = i * PointSystem.P;
    const pr = this.prm;
    pr[p] = 0;
    pr[p + 1] = o.life;
    pr[p + 2] = o.size0;
    pr[p + 3] = o.size1;
    pr[p + 4] = o.alpha ?? 1;
    pr[p + 5] = o.drag ?? 0;
    pr[p + 6] = o.grav ?? 0;
    pr[p + 7] = Math.random() * Math.PI * 2;
    pr[p + 8] = o.spin ?? 0;
    pr[p + 9] = o.fadeIn ?? 0;
  }

  private kill(i: number) {
    const last = --this.n;
    if (i === last) return;
    this.pos.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.vel.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.col0.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.col1.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.prm.copyWithin(i * PointSystem.P, last * PointSystem.P, last * PointSystem.P + PointSystem.P);
  }

  update(dt: number) {
    const pr = this.prm;
    for (let i = 0; i < this.n; ) {
      const p = i * PointSystem.P;
      pr[p] += dt;
      if (pr[p] >= pr[p + 1]) {
        this.kill(i);
        continue;
      }
      const i3 = i * 3;
      const dr = Math.exp(-pr[p + 5] * dt);
      this.vel[i3] *= dr;
      this.vel[i3 + 1] = this.vel[i3 + 1] * dr + pr[p + 6] * dt;
      this.vel[i3 + 2] *= dr;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.pos[i3 + 1] < 0.05) {
        this.pos[i3 + 1] = 0.05;
        this.vel[i3 + 1] *= -0.3;
      }
      pr[p + 7] += pr[p + 8] * dt;
      i++;
    }
    const ap = this.aPos.array as Float32Array;
    const as = this.aSize.array as Float32Array;
    const ac = this.aColor.array as Float32Array;
    const ar = this.aRot.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const p = i * PointSystem.P;
      const i3 = i * 3;
      const t = pr[p] / pr[p + 1];
      ap[i3] = this.pos[i3]; ap[i3 + 1] = this.pos[i3 + 1]; ap[i3 + 2] = this.pos[i3 + 2];
      // ease-out growth
      const g = 1 - (1 - t) * (1 - t);
      as[i] = pr[p + 2] + (pr[p + 3] - pr[p + 2]) * g;
      const fi = pr[p + 9];
      const fade = (fi > 0 && t < fi ? t / fi : 1) * (this.linearFade ? 1 - t : (1 - t) * (1 - t * 0.3));
      const i4 = i * 4;
      ac[i4] = this.col0[i3] + (this.col1[i3] - this.col0[i3]) * t;
      ac[i4 + 1] = this.col0[i3 + 1] + (this.col1[i3 + 1] - this.col0[i3 + 1]) * t;
      ac[i4 + 2] = this.col0[i3 + 2] + (this.col1[i3 + 2] - this.col0[i3 + 2]) * t;
      ac[i4 + 3] = pr[p + 4] * fade;
      ar[i] = pr[p + 7];
    }
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    if (this.n > 0) {
      this.aPos.clearUpdateRanges(); this.aPos.addUpdateRange(0, this.n * 3); this.aPos.needsUpdate = true;
      this.aSize.clearUpdateRanges(); this.aSize.addUpdateRange(0, this.n); this.aSize.needsUpdate = true;
      this.aColor.clearUpdateRanges(); this.aColor.addUpdateRange(0, this.n * 4); this.aColor.needsUpdate = true;
      this.aRot.clearUpdateRanges(); this.aRot.addUpdateRange(0, this.n); this.aRot.needsUpdate = true;
    }
  }

  clear() {
    this.n = 0;
    this.points.geometry.setDrawRange(0, 0);
  }
}

// ---------- helpers ----------
const rand = (a: number, b: number) => a + Math.random() * (b - a);
/** linear colour from hex, scaled for HDR/bloom */
const col = (hex: number | string, k = 1) => new THREE.Color(hex).multiplyScalar(k);

const C = {
  white: col(0xffffff, 6),
  flashCore: col(0xffe2a8, 4),
  fireHot: col(0xffa23c, 2.8),
  fireMid: col(0xff5a12, 1.6),
  fireEnd: col(0x3a0a02, 0.15),
  smokeDark0: col(0x2b2724),
  smokeDark1: col(0x5c5853),
  smokeLight0: col(0xd9d6d0),
  smokeLight1: col(0xb8b4ad),
  spark0: col(0xfff0b0, 8),
  spark1: col(0xff5a10, 1.5),
  muzzle0: col(0xfff3c0, 6),
  muzzle1: col(0xff9a2a, 1),
  boost0: col(0x9fe4ff, 4),
  boost1: col(0xff6a1a, 1.2),
  boostCore: col(0xffffff, 3),
  // drift mini-turbo tiers: charging grit, blue, orange, purple
  drift0: [col(0xffe6b0, 2.2), col(0x59c8ff, 5), col(0xff8a1e, 5), col(0xc65bff, 5)],
  drift1: [col(0x7a5a30, 0.3), col(0x1a4dff, 0.8), col(0xff3a08, 0.8), col(0x5a10ff, 0.8)],
  ember0: col(0xffb050, 3),
  ember1: col(0x601000, 0.2),
  dust0: col(0xb9ab95),
  dust1: col(0x9a8f80),
};

const DRIFT_HEX = [0xffe6b0, 0x59c8ff, 0xff8a1e, 0xc65bff];

interface Ring { mesh: THREE.Mesh; t: number; life: number; r0: number; r1: number; color: THREE.Color }
interface Flash { light: THREE.PointLight; t: number; life: number; i0: number }
interface Tracer { t: number; life: number; color: THREE.Color }

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _a = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);
const _c = new THREE.Color();
const _e = new THREE.Euler();

/** Small pooled rigid bits (shell casings, bolts) with gravity + ground bounce. */
class ChunkPool {
  readonly mesh: THREE.InstancedMesh;
  private st: Float32Array; // px py pz vx vy vz rx ry rz wx wy wz life
  private alive: Uint8Array;
  private next = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly max: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.st = new Float32Array(max * 13);
    this.alive = new Uint8Array(max);
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, _m);
  }
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const o = i * 13;
    const s = this.st;
    s[o] = x; s[o + 1] = y; s[o + 2] = z;
    s[o + 3] = vx; s[o + 4] = vy; s[o + 5] = vz;
    s[o + 6] = rand(0, 6); s[o + 7] = rand(0, 6); s[o + 8] = rand(0, 6);
    s[o + 9] = rand(-25, 25); s[o + 10] = rand(-25, 25); s[o + 11] = rand(-25, 25);
    s[o + 12] = life;
    this.alive[i] = 1;
  }
  update(dt: number) {
    let dirty = false;
    const s = this.st;
    for (let i = 0; i < this.max; i++) {
      if (!this.alive[i]) continue;
      dirty = true;
      const o = i * 13;
      s[o + 12] -= dt;
      if (s[o + 12] <= 0) {
        this.alive[i] = 0;
        this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
        continue;
      }
      s[o + 4] -= 22 * dt;
      s[o] += s[o + 3] * dt; s[o + 1] += s[o + 4] * dt; s[o + 2] += s[o + 5] * dt;
      if (s[o + 1] < 0.03) {
        s[o + 1] = 0.03;
        s[o + 4] = Math.abs(s[o + 4]) * 0.35;
        s[o + 3] *= 0.5; s[o + 5] *= 0.5;
        s[o + 9] *= 0.5; s[o + 10] *= 0.5; s[o + 11] *= 0.5;
      }
      s[o + 6] += s[o + 9] * dt; s[o + 7] += s[o + 10] * dt; s[o + 8] += s[o + 11] * dt;
      const sc = Math.min(1, s[o + 12] * 3);
      _q.setFromEuler(_e.set(s[o + 6], s[o + 7], s[o + 8]));
      _m.compose(_p.set(s[o], s[o + 1], s[o + 2]), _q, _s.set(sc, sc, sc));
      this.mesh.setMatrixAt(i, _m);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() {
    this.alive.fill(0);
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < this.max; i++) this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class FX {
  readonly group = new THREE.Group();
  private glow: PointSystem;
  private smoke: PointSystem;
  private fire: PointSystem;
  private rings: Ring[] = [];
  private flashes: Flash[] = [];
  // debris
  private debris: THREE.InstancedMesh;
  private dState: Float32Array; // per debris: px py pz vx vy vz rx ry rz wx wy wz life scale
  private dAlive: Uint8Array;
  private dNext = 0;
  static readonly DMAX = 160;
  /** 0..1 share of particle sprites actually emitted (graphics setting Particles: Low = 0.45) */
  static density = 1;
  private casings: ChunkPool;
  private shards: ChunkPool;
  // tracers
  private tracers: THREE.InstancedMesh;
  private tState: Tracer[] = [];
  private tNext = 0;
  static readonly TMAX = 64;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    const glowTex = glowTexture();
    this.smoke = new PointSystem(1800, smokeTexture(7, 0.34), false, 10, true);
    this.fire = new PointSystem(1000, smokeTexture(31, 0.5), true, 11);
    this.glow = new PointSystem(2600, glowTex, true, 12);
    this.group.add(this.smoke.points, this.fire.points, this.glow.points);

    // shockwave rings (flat, additive)
    const ringTex = ringTexture();
    const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 12;
      this.group.add(mesh);
      this.rings.push({ mesh, t: 1, life: 1, r0: 1, r1: 1, color: new THREE.Color() });
    }

    // flash lights: fixed count, intensity 0 when idle
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffa04a, 0, 28, 2);
      light.position.set(0, -100, 0);
      this.group.add(light);
      this.flashes.push({ light, t: 1, life: 1, i0: 0 });
    }

    // debris chunks
    const dGeo = new THREE.DodecahedronGeometry(0.16, 0);
    const dMat = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8, metalness: 0.4 });
    this.debris = new THREE.InstancedMesh(dGeo, dMat, FX.DMAX);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.castShadow = true;
    this.debris.frustumCulled = false;
    this.dState = new Float32Array(FX.DMAX * 14);
    this.dAlive = new Uint8Array(FX.DMAX);
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < FX.DMAX; i++) this.debris.setMatrixAt(i, _m);
    this.group.add(this.debris);

    // brass casings
    const cGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.11, 8).rotateX(Math.PI / 2);
    const cMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 1, roughness: 0.28 });
    this.casings = new ChunkPool(cGeo, cMat, 96);
    this.group.add(this.casings.mesh);

    // crate shell shards (pickup break)
    const shGeo = new THREE.BoxGeometry(0.26, 0.05, 0.2);
    const shMat = new THREE.MeshStandardMaterial({ color: 0xffb02e, emissive: 0x3a1c00, roughness: 0.35, metalness: 0.3 });
    this.shards = new ChunkPool(shGeo, shMat, 72);
    this.group.add(this.shards.mesh);

    // tracers: unit box stretched along +Z (0..1)
    const tGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    const tMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracers = new THREE.InstancedMesh(tGeo, tMat, FX.TMAX);
    this.tracers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracers.frustumCulled = false;
    for (let i = 0; i < FX.TMAX; i++) {
      this.tracers.setMatrixAt(i, _m);
      this.tracers.setColorAt(i, _c.setRGB(0, 0, 0));
      this.tState.push({ t: 1, life: 1, color: new THREE.Color() });
    }
    this.group.add(this.tracers);
  }

  /** Direct access for custom effects. */
  emitGlow(o: EmitOpts) {
    this.glow.emit(o);
  }
  emitSmoke(o: EmitOpts) {
    this.smoke.emit(o);
  }

  // ---------------- effects ----------------
  /** Big fireball explosion. scale ~1 for a rocket, 1.6 for a kart wreck. */
  explosion(pos: THREE.Vector3, scale = 1) {
    const { x, z } = pos;
    const y = Math.max(0.4, pos.y);
    // flash core
    this.glow.emit({ x, y: y + 0.3, z, life: 0.14, size0: 2.6 * scale, size1: 5 * scale, c0: C.flashCore, c1: C.fireMid, alpha: 0.55 });
    this.glow.emit({ x, y: y + 0.2, z, life: 0.1, size0: 7 * scale, size1: 9 * scale, c0: C.fireHot, c1: C.fireMid, alpha: 0.14 });
    // fireball billows
    const nf = Math.round(22 * scale);
    for (let i = 0; i < nf; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(2, 7) * scale;
      const up = rand(1, 6) * scale;
      this.fire.emit({
        x: x + Math.cos(a) * 0.4, y: y + rand(0, 0.6), z: z + Math.sin(a) * 0.4,
        vx: Math.cos(a) * sp, vy: up, vz: Math.sin(a) * sp,
        life: rand(0.5, 0.9), size0: rand(1.4, 2.4) * scale, size1: rand(3.2, 5) * scale,
        c0: C.fireHot, c1: C.fireEnd, alpha: 0.8, drag: 3.2, grav: 1.5, spin: rand(-2, 2),
      });
    }
    // smoke column
    const ns = Math.round(20 * scale);
    for (let i = 0; i < ns; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(0.5, 3.5) * scale;
      this.smoke.emit({
        x: x + Math.cos(a) * 0.6, y: y + rand(0.3, 1.4), z: z + Math.sin(a) * 0.6,
        vx: Math.cos(a) * sp, vy: rand(1.5, 4) * scale, vz: Math.sin(a) * sp,
        life: rand(1.8, 3), size0: rand(2, 3) * scale, size1: rand(6, 9) * scale,
        c0: C.smokeDark0, c1: C.smokeDark1, alpha: 0.9, drag: 1.4, grav: 0.4, spin: rand(-0.6, 0.6), fadeIn: 0.12,
      });
    }
    this.sparks(pos, Math.round(28 * scale), 16 * scale);
    // debris
    const nd = Math.round(10 * scale);
    for (let i = 0; i < nd; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(4, 11) * scale;
      this.spawnDebris(x, y + 0.3, z, Math.cos(a) * sp, rand(5, 12), Math.sin(a) * sp, rand(0.6, 1.6));
    }
    this.ring(pos, 0.5, 7 * scale, 0.45, 0xffb070, 1.4);
    // fast thin pressure ring ahead of the fire ring (reads as the shockwave)
    this.ring(pos, 1, 7.5 * scale, 0.18, 0xfff0d8, 0.55);
    this.flash(pos, 150 * scale, 0.4, 0xff8a30);
    // ground dust skirt: low, wide, rolls outward under the fireball
    const nk = Math.round(12 * scale);
    for (let i = 0; i < nk; i++) {
      const a = (i / nk) * Math.PI * 2 + rand(-0.2, 0.2);
      const sp = rand(7, 11) * scale;
      this.smoke.emit({
        x: x + Math.cos(a) * 0.8, y: 0.35, z: z + Math.sin(a) * 0.8,
        vx: Math.cos(a) * sp, vy: rand(0.2, 0.8), vz: Math.sin(a) * sp,
        life: rand(0.9, 1.4), size0: 1.2 * scale, size1: rand(3.5, 5) * scale,
        c0: C.dust0, c1: C.dust1, alpha: 0.42, drag: 3.2, spin: rand(-0.5, 0.5), fadeIn: 0.08,
      });
    }
    // lingering embers drifting up out of the smoke
    const ne = Math.round(14 * scale);
    for (let i = 0; i < ne; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(1, 4) * scale;
      this.glow.emit({
        x: x + Math.cos(a) * 0.5, y: y + rand(0.2, 1.2), z: z + Math.sin(a) * 0.5,
        vx: Math.cos(a) * sp, vy: rand(3, 7), vz: Math.sin(a) * sp,
        life: rand(0.9, 1.8), size0: rand(0.12, 0.2), size1: 0.04, c0: C.ember0, c1: C.ember1, drag: 1.8, grav: -2,
      });
    }
  }

  /**
   * Drift sparks from a rear wheel contact point. tier 0 = charging grit, 1 blue, 2 orange, 3 purple.
   * side: world-space outward direction (unit, XZ) the sparks spray toward; kv: kart velocity.
   */
  driftSparks(x: number, z: number, tier: number, sx: number, sz: number, kv: THREE.Vector2, n = 2) {
    const t = Math.max(0, Math.min(3, tier | 0));
    const c0 = C.drift0[t];
    const c1 = C.drift1[t];
    const sp0 = t === 0 ? 2.5 : 4 + t;
    for (let i = 0; i < n; i++) {
      const sp = rand(0.5, 1) * sp0;
      this.glow.emit({
        x: x + rand(-0.08, 0.08), y: 0.12, z: z + rand(-0.08, 0.08),
        vx: kv.x * 0.55 + sx * sp + rand(-1, 1), vy: rand(1.2, 3.2) * (t ? 1 : 0.6), vz: kv.y * 0.55 + sz * sp + rand(-1, 1),
        life: rand(0.16, 0.32) * (t ? 1.2 : 0.8), size0: t ? rand(0.22, 0.34) : 0.1, size1: 0.05, c0, c1, drag: 2.5, grav: -16,
      });
    }
    if (t > 0 && Math.random() < 0.5) {
      // tier-coloured glow puddle at the tyre so the charge colour reads from far away
      this.glow.emit({ x, y: 0.22, z, vx: kv.x * 0.8, vz: kv.y * 0.8, life: 0.09, size0: 0.7 + 0.12 * t, size1: 0.35, c0, c1, alpha: 0.6 });
    }
  }

  /** Mini-turbo release / drift tier-up burst at the rear of a kart. */
  turboBurst(pos: THREE.Vector3, tier: number) {
    const t = Math.max(1, Math.min(3, tier | 0));
    const c0 = C.drift0[t];
    const c1 = C.drift1[t];
    this.glow.emit({ x: pos.x, y: 0.4, z: pos.z, life: 0.16, size0: 1.2, size1: 2.4 + t * 0.4, c0, c1, alpha: 0.55 });
    for (let i = 0; i < 8 + t * 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(3, 7);
      this.glow.emit({
        x: pos.x, y: 0.3, z: pos.z, vx: Math.cos(a) * sp, vy: rand(1, 4), vz: Math.sin(a) * sp,
        life: rand(0.2, 0.4), size0: 0.2, size1: 0.05, c0, c1, drag: 2, grav: -10,
      });
    }
    this.ring(pos, 0.4, 1.8 + t * 0.5, 0.25, DRIFT_HEX[t], 1.2);
  }

  /** Item crate shatters: shell shards + item-coloured reveal column. */
  crateBreak(pos: THREE.Vector3, color: number | string) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rand(-0.3, 0.3);
      const sp = rand(3, 6);
      this.shards.spawn(pos.x + Math.cos(a) * 0.3, pos.y + rand(-0.3, 0.3), pos.z + Math.sin(a) * 0.3, Math.cos(a) * sp, rand(3, 7), Math.sin(a) * sp, rand(0.9, 1.4));
    }
    const c0 = col(color, 4);
    const c1 = col(color, 0.4);
    // reveal column: motes rushing straight up out of the broken crate
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(0, 0.35);
      this.glow.emit({
        x: pos.x + Math.cos(a) * r, y: pos.y - 0.4, z: pos.z + Math.sin(a) * r,
        vx: Math.cos(a) * 0.4, vy: rand(5, 10), vz: Math.sin(a) * 0.4,
        life: rand(0.35, 0.6), size0: rand(0.22, 0.4), size1: 0.06, c0, c1, drag: 2.2,
      });
    }
    this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, life: 0.12, size0: 2.2, size1: 3.2, c0: C.flashCore, c1: c1, alpha: 0.45 });
    this.flash(pos, 60, 0.25, color);
  }

  /** Grinding sparks where a kart scrapes along a wall (call per frame while scraping). */
  scrapeSparks(x: number, z: number, intensity: number, kv: THREE.Vector2) {
    const n = intensity > 0.6 ? 3 : intensity > 0.25 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      this.glow.emit({
        x, y: rand(0.2, 0.5), z,
        vx: -kv.x * rand(0.1, 0.35) + rand(-1.5, 1.5), vy: rand(1, 4) * intensity, vz: -kv.y * rand(0.1, 0.35) + rand(-1.5, 1.5),
        life: rand(0.15, 0.35), size0: 0.16, size1: 0.04, c0: C.spark0, c1: C.spark1, drag: 1.5, grav: -20,
      });
    }
  }

  /** Burst of hot sparks (bullet impacts, collisions). */
  sparks(pos: THREE.Vector3, n = 10, speed = 9, color?: THREE.Color) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(0.3, 1) * speed;
      const up = rand(0.2, 1);
      this.glow.emit({
        x: pos.x, y: Math.max(0.2, pos.y), z: pos.z,
        vx: Math.cos(a) * sp, vy: up * speed * 0.8, vz: Math.sin(a) * sp,
        life: rand(0.25, 0.6), size0: 0.22, size1: 0.06,
        c0: color ?? C.spark0, c1: C.spark1, drag: 1.5, grav: -22,
      });
    }
  }

  /** dir: normalised world-space forward. */
  muzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3) {
    this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, life: 0.07, size0: 0.9, size1: 1.3, c0: C.muzzle0, c1: C.muzzle1 });
    for (let i = 0; i < 3; i++) {
      const s = rand(2, 9);
      this.glow.emit({
        x: pos.x + dir.x * 0.15, y: pos.y + dir.y * 0.15, z: pos.z + dir.z * 0.15,
        vx: dir.x * s + rand(-1, 1), vy: dir.y * s + rand(-0.5, 0.8), vz: dir.z * s + rand(-1, 1),
        life: rand(0.05, 0.1), size0: 0.5, size1: 0.2, c0: C.muzzle0, c1: C.muzzle1,
      });
    }
    this.smoke.emit({ x: pos.x, y: pos.y, z: pos.z, vy: 0.6, vx: dir.x * 1.5, vz: dir.z * 1.5, life: 0.5, size0: 0.3, size1: 0.9, c0: C.smokeLight1, c1: C.smokeLight1, alpha: 0.18, fadeIn: 0.2 });
  }

  /** Bright streak from a to b that fades quickly. */
  tracer(a: THREE.Vector3, b: THREE.Vector3, color: number | string = 0xffc84a, life = 0.09, width = 0.07, intensity = 5) {
    const i = this.tNext;
    this.tNext = (this.tNext + 1) % FX.TMAX;
    const s = this.tState[i];
    s.t = 0;
    s.life = life;
    s.color.set(color).multiplyScalar(intensity);
    _a.subVectors(b, a);
    const len = _a.length();
    if (len < 1e-3) return;
    _q.setFromUnitVectors(_z, _a.divideScalar(len));
    _m.compose(a, _q, _s.set(width, width, len));
    this.tracers.setMatrixAt(i, _m);
    this.tracers.setColorAt(i, s.color);
    this.tracers.instanceMatrix.needsUpdate = true;
    this.tracers.instanceColor!.needsUpdate = true;
  }

  /** Ejected brass casing. side: +1 right / -1 left (world-space velocity given). */
  casing(pos: THREE.Vector3, vx: number, vz: number) {
    this.casings.spawn(pos.x, pos.y, pos.z, vx + rand(-0.5, 0.5), rand(2.5, 4), vz + rand(-0.5, 0.5), rand(1.2, 1.8));
  }

  /** Energy beam: white-hot core + coloured sheath + sparks along the line. */
  beam(a: THREE.Vector3, b: THREE.Vector3, color: number | string, power = 1) {
    this.tracer(a, b, 0xffffff, 0.12 + power * 0.08, 0.05 + power * 0.05, 4);
    this.tracer(a, b, color, 0.22 + power * 0.1, 0.16 + power * 0.18, 3);
    const c0 = col(color, 5);
    const c1 = col(color, 0.4);
    const len = a.distanceTo(b);
    const n = Math.min(40, Math.round(len * 0.6 * (0.5 + power)));
    for (let i = 0; i < n; i++) {
      const t = Math.random();
      this.glow.emit({
        x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
        vx: rand(-1.5, 1.5), vy: rand(-0.5, 1.5), vz: rand(-1.5, 1.5),
        life: rand(0.2, 0.5), size0: rand(0.15, 0.35), size1: 0.04, c0, c1, drag: 2,
      });
    }
  }

  /** Inward-rushing motes: anticipation before a blast. */
  implode(pos: THREE.Vector3, radius: number, color: number | string, dur = 0.2) {
    const c0 = col(color, 0.6);
    const c1 = col(color, 5);
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = radius * rand(0.6, 1);
      const y = rand(0.3, 1.6);
      this.glow.emit({
        x: pos.x + Math.cos(a) * r, y, z: pos.z + Math.sin(a) * r,
        vx: (-Math.cos(a) * r) / dur, vy: (0.8 - y) / dur, vz: (-Math.sin(a) * r) / dur,
        life: dur, size0: 0.15, size1: 0.45, c0, c1,
      });
    }
  }

  /** Flames licking up from a burning patch (call ~10x/s while burning). */
  flames(pos: THREE.Vector3, radius: number) {
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      this.fire.emit({
        x: pos.x + Math.cos(a) * r, y: 0.25, z: pos.z + Math.sin(a) * r,
        vx: rand(-0.3, 0.3), vy: rand(2, 4), vz: rand(-0.3, 0.3),
        life: rand(0.5, 0.9), size0: rand(1.2, 2.0), size1: rand(0.4, 0.8),
        c0: C.fireHot, c1: C.fireEnd, alpha: 0.75, drag: 0.5, spin: rand(-2, 2),
      });
    }
    if (Math.random() < 0.5) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius;
      this.smoke.emit({
        x: pos.x + Math.cos(a) * r, y: 1.2, z: pos.z + Math.sin(a) * r,
        vx: rand(-0.3, 0.3), vy: rand(1.5, 2.5), vz: rand(-0.3, 0.3),
        life: rand(1.5, 2.2), size0: 1, size1: 3.5, c0: C.smokeDark0, c1: C.smokeDark1, alpha: 0.5, drag: 0.5, fadeIn: 0.15,
      });
    }
  }

  /** Short coloured smoke/glow trail puff for projectiles. */
  trail(pos: THREE.Vector3, color: number | string, smoke = true) {
    this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, life: 0.18, size0: 0.4, size1: 0.1, c0: col(color, 3), c1: col(color, 0.3), alpha: 0.8 });
    if (smoke)
      this.smoke.emit({
        x: pos.x, y: pos.y, z: pos.z, vy: 0.3, life: 0.8, size0: 0.3, size1: 1.3,
        c0: C.smokeLight0, c1: C.smokeLight1, alpha: 0.3, drag: 1, fadeIn: 0.1,
      });
  }

  /** Light grey tyre smoke at a wheel contact point. */
  tireSmoke(pos: THREE.Vector3, kartVel?: THREE.Vector2) {
    const vx = kartVel ? kartVel.x * 0.15 : 0;
    const vz = kartVel ? kartVel.y * 0.15 : 0;
    this.smoke.emit({
      x: pos.x + rand(-0.1, 0.1), y: 0.25, z: pos.z + rand(-0.1, 0.1),
      vx: vx + rand(-0.6, 0.6), vy: rand(0.4, 1.2), vz: vz + rand(-0.6, 0.6),
      life: rand(0.9, 1.5), size0: 0.5, size1: rand(2.2, 3.2),
      c0: C.smokeLight0, c1: C.smokeLight1, alpha: 0.32, drag: 2, grav: 0.3, spin: rand(-1, 1), fadeIn: 0.1,
    });
  }

  /** Exhaust flame. dir = backward direction of the exhaust (normalised). */
  boostFlame(pos: THREE.Vector3, dir: THREE.Vector3, kartVel?: THREE.Vector2) {
    const vx = kartVel ? kartVel.x * 0.85 : 0;
    const vz = kartVel ? kartVel.y * 0.85 : 0;
    this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, vx, vz, life: 0.04, size0: 0.32, size1: 0.28, c0: C.boostCore, c1: C.boost0 });
    for (let i = 0; i < 3; i++) {
      const s = rand(6, 12);
      const j = rand(0, 0.25);
      this.glow.emit({
        x: pos.x + dir.x * j, y: pos.y, z: pos.z + dir.z * j,
        vx: vx + dir.x * s + rand(-0.3, 0.3), vy: dir.y * s + rand(0, 0.4), vz: vz + dir.z * s + rand(-0.3, 0.3),
        life: rand(0.12, 0.22), size0: 0.36, size1: 0.12, c0: C.boost0, c1: C.boost1, alpha: 0.8,
      });
    }
  }

  /** Black smoke from a damaged kart. */
  damageSmoke(pos: THREE.Vector3) {
    this.smoke.emit({
      x: pos.x + rand(-0.2, 0.2), y: pos.y, z: pos.z + rand(-0.2, 0.2),
      vx: rand(-0.3, 0.3), vy: rand(1.2, 2), vz: rand(-0.3, 0.3),
      life: rand(1, 1.6), size0: 0.4, size1: 1.8, c0: C.smokeDark0, c1: C.smokeDark1, alpha: 0.4, drag: 0.8, fadeIn: 0.1,
    });
  }

  /** Rising glitter when a crate is collected / respawns. */
  pickupSparkle(pos: THREE.Vector3, color: number | string = 0xffc23a) {
    const c0 = col(color, 5);
    const c1 = col(color, 0.6);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(0.2, 1);
      this.glow.emit({
        x: pos.x + Math.cos(a) * r, y: pos.y + rand(-0.4, 0.4), z: pos.z + Math.sin(a) * r,
        vx: Math.cos(a) * rand(1, 3), vy: rand(1.5, 4.5), vz: Math.sin(a) * rand(1, 3),
        life: rand(0.4, 0.9), size0: rand(0.18, 0.35), size1: 0.05, c0, c1, drag: 2.5, grav: -1.5,
      });
    }
    this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, life: 0.25, size0: 1.5, size1: 3.5, c0, c1, alpha: 0.7 });
    this.ring(pos, 0.3, 2.6, 0.35, color, 2.5);
  }

  /** Expanding radial shock (pulse weapon). */
  shockwave(pos: THREE.Vector3, radius: number, color: number | string = 0x8a6bff) {
    const c0 = col(color, 6);
    const c1 = col(color, 0.5);
    this.ring(pos, 0.5, radius, 0.45, color, 3);
    this.ring(pos, 0.3, radius * 0.7, 0.3, 0xffffff, 1.5);
    this.glow.emit({ x: pos.x, y: 0.8, z: pos.z, life: 0.25, size0: 3, size1: radius * 1.4, c0, c1, alpha: 0.7 });
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 + rand(-0.05, 0.05);
      const sp = radius / 0.42;
      this.glow.emit({
        x: pos.x + Math.cos(a) * 0.5, y: rand(0.3, 1.2), z: pos.z + Math.sin(a) * 0.5,
        vx: Math.cos(a) * sp, vy: rand(-0.5, 1.5), vz: Math.sin(a) * sp,
        life: 0.42, size0: 0.5, size1: 0.2, c0, c1, drag: 0.6,
      });
    }
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.emit({
        x: pos.x + Math.cos(a) * 1.5, y: 0.4, z: pos.z + Math.sin(a) * 1.5,
        vx: Math.cos(a) * rand(6, 10), vy: 0.6, vz: Math.sin(a) * rand(6, 10),
        life: rand(0.8, 1.3), size0: 1, size1: 3.5, c0: C.smokeLight0, c1: C.smokeLight1, alpha: 0.3, drag: 3, fadeIn: 0.1,
      });
    }
    this.flash(pos, 700, 0.35, color);
  }

  /** Blue-white crackle where a shield absorbs a hit. */
  shieldHit(pos: THREE.Vector3) {
    this.sparks(pos, 10, 6, col(0x9ff0ff, 6));
    this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, life: 0.15, size0: 1.2, size1: 2.4, c0: col(0x7fe8ff, 4), c1: col(0x1a6dff, 0.5), alpha: 0.8 });
  }

  /** Expanding ground ring. */
  ring(pos: THREE.Vector3, r0: number, r1: number, life: number, color: number | string, intensity = 2) {
    let best = this.rings[0];
    for (const r of this.rings) if (r.t / r.life > best.t / best.life) best = r;
    best.t = 0;
    best.life = life;
    best.r0 = r0;
    best.r1 = r1;
    best.color.set(color).multiplyScalar(intensity);
    best.mesh.position.set(pos.x, 0.08, pos.z);
    best.mesh.visible = true;
  }

  /** Short dynamic light pulse. */
  flash(pos: THREE.Vector3, intensity: number, life: number, color: number | string = 0xffa04a) {
    let best = this.flashes[0];
    for (const f of this.flashes) if (f.t / f.life > best.t / best.life) best = f;
    best.t = 0;
    best.life = life;
    best.i0 = intensity;
    best.light.color.set(color);
    best.light.position.set(pos.x, Math.max(1.2, pos.y + 1), pos.z);
  }

  private spawnDebris(x: number, y: number, z: number, vx: number, vy: number, vz: number, scale: number) {
    const i = this.dNext;
    this.dNext = (this.dNext + 1) % FX.DMAX;
    const s = this.dState;
    const o = i * 14;
    s[o] = x; s[o + 1] = y; s[o + 2] = z;
    s[o + 3] = vx; s[o + 4] = vy; s[o + 5] = vz;
    s[o + 6] = rand(0, 6); s[o + 7] = rand(0, 6); s[o + 8] = rand(0, 6);
    s[o + 9] = rand(-12, 12); s[o + 10] = rand(-12, 12); s[o + 11] = rand(-12, 12);
    s[o + 12] = rand(1.6, 2.6);
    s[o + 13] = scale;
    this.dAlive[i] = 1;
  }

  update(dt: number) {
    this.glow.update(dt);
    this.fire.update(dt);
    this.smoke.update(dt);
    this.casings.update(dt);
    this.shards.update(dt);

    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const e = 1 - Math.pow(1 - k, 3);
      const rad = r.r0 + (r.r1 - r.r0) * e;
      r.mesh.scale.set(rad, 1, rad);
      (r.mesh.material as THREE.MeshBasicMaterial).color.copy(r.color).multiplyScalar((1 - k) * (1 - k));
    }

    for (const f of this.flashes) {
      if (f.t >= f.life) {
        f.light.intensity = 0;
        continue;
      }
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      f.light.intensity = f.i0 * (1 - k) * (1 - k);
    }

    // debris
    let dirty = false;
    const s = this.dState;
    for (let i = 0; i < FX.DMAX; i++) {
      if (!this.dAlive[i]) continue;
      dirty = true;
      const o = i * 14;
      s[o + 12] -= dt;
      if (s[o + 12] <= 0) {
        this.dAlive[i] = 0;
        this.debris.setMatrixAt(i, _m.makeScale(0, 0, 0));
        continue;
      }
      s[o + 4] -= 24 * dt;
      s[o] += s[o + 3] * dt; s[o + 1] += s[o + 4] * dt; s[o + 2] += s[o + 5] * dt;
      if (s[o + 1] < 0.08) {
        s[o + 1] = 0.08;
        s[o + 4] = Math.abs(s[o + 4]) * 0.3;
        s[o + 3] *= 0.6; s[o + 5] *= 0.6;
        s[o + 9] *= 0.6; s[o + 10] *= 0.6; s[o + 11] *= 0.6;
      }
      s[o + 6] += s[o + 9] * dt; s[o + 7] += s[o + 10] * dt; s[o + 8] += s[o + 11] * dt;
      const sc = s[o + 13] * Math.min(1, s[o + 12] * 2);
      _q.setFromEuler(_e.set(s[o + 6], s[o + 7], s[o + 8]));
      _m.compose(_p.set(s[o], s[o + 1], s[o + 2]), _q, _s.set(sc, sc * 0.7, sc * 1.2));
      this.debris.setMatrixAt(i, _m);
    }
    if (dirty) this.debris.instanceMatrix.needsUpdate = true;

    // tracers fade
    let tDirty = false;
    for (let i = 0; i < FX.TMAX; i++) {
      const t = this.tState[i];
      if (t.t >= t.life) continue;
      t.t += dt;
      tDirty = true;
      const k = Math.min(1, t.t / t.life);
      if (k >= 1) {
        this.tracers.setMatrixAt(i, _m.makeScale(0, 0, 0));
        this.tracers.instanceMatrix.needsUpdate = true;
      }
      this.tracers.setColorAt(i, _c.copy(t.color).multiplyScalar(1 - k));
    }
    if (tDirty) this.tracers.instanceColor!.needsUpdate = true;
  }

  clear() {
    this.glow.clear();
    this.fire.clear();
    this.smoke.clear();
    this.dAlive.fill(0);
    this.casings.clear();
    this.shards.clear();
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < FX.DMAX; i++) this.debris.setMatrixAt(i, _m);
    this.debris.instanceMatrix.needsUpdate = true;
    for (const r of this.rings) r.mesh.visible = false;
  }

  /** live particle counts, for profiling */
  stats() {
    return { glow: this.glow.count + this.fire.count, smoke: this.smoke.count };
  }
}

