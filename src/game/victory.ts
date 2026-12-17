// Victory animations: the winner's kart celebrates before the results screen.
// VictoryAnim drives one kart mesh (pose + its own solid-shape fx), VictoryDirector moves the camera,
// VictoryShow glues both to a running match (title, skip, cleanup). mountVictoryPreview loops one in a small canvas.
// Everything here is local visuals: nothing is sent to the server and all meshes are removed on dispose.
import { uiWords } from '../ui/touch';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildKartMesh, type KartLook } from './kart';
import type { KartMesh } from './kartModel';
import type { Box } from './arena';
import type { SfxName } from '../audio/audio';
import { DEFAULT_VICTORY, VICTORIES } from './cosmetics';
import '../ui/victory.css';
import { staticReady, staticThumb, whenStatic } from '../ui/thumbStatic';

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const victoryIds = () => VICTORIES.map((v) => v.id);
const known = (id: string) => (VICTORIES.some((v) => v.id === id) ? id : DEFAULT_VICTORY);

/** Animation timelines are authored in 'design seconds' (3.6 / 2.4) and played TEMPO times faster, so the full
 *  sequence lasts ~3.15 s (reduced motion: ~2.1 s, calmer cut). The camera move spans the same time. */
export const VICTORY_TIME = 3.6;
export const VICTORY_TIME_REDUCED = 2.4;
const TEMPO = 3.6 / 3.15;
/** design-time of each animation's main beat: the VICTORY title slams in and the stinger's chord lands here */
const BEAT: Record<string, number> = { fistpump: 1.1, donut: 0.9, wheelie: 0.75, confetti: 0.45, spin: 0.45, podium: 1.3, trophy: 1.3 };
const BEAT_REDUCED: Record<string, number> = { fistpump: 0.25, donut: 0.5, wheelie: 0.6, confetti: 0.45, spin: 0.4, podium: 0.9, trophy: 1.3 };

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const easeOut = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
const easeBack = (x: number) => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
};
/** 0..1 ramp of t inside [a, b] */
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));

// ====================================================================== instanced solid bits (confetti, smoke, shards)

interface BitsOpts {
  gravity: number;
  drag: number;
  /** grow factor per second of age (smoke) */
  grow?: number;
  /** strong extra drag on the way down (paper flutter) */
  flutter?: boolean;
  /** floor height under (x, z) (podium tops); default 0 */
  floorAt?: (x: number, z: number) => number;
}

/** Pool of solid instanced pieces. Fade-out is a shrink (no transparency, no glow). */
class Bits {
  readonly mesh: THREE.InstancedMesh;
  private pos: Float32Array;
  private vel: Float32Array;
  private rot: Float32Array;
  private spin: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private size: Float32Array;
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly max: number, private o: BitsOpts) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.rot = new Float32Array(max * 3);
    this.spin = new Float32Array(max * 3);
    this.age = new Float32Array(max);
    this.life = new Float32Array(max).fill(0);
    this.size = new Float32Array(max);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) {
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.c.set(0xffffff));
    }
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, color: THREE.ColorRepresentation, spin = 6) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const k = i * 3;
    this.pos[k] = x;
    this.pos[k + 1] = y;
    this.pos[k + 2] = z;
    this.vel[k] = vx;
    this.vel[k + 1] = vy;
    this.vel[k + 2] = vz;
    this.rot[k] = Math.random() * 6.28;
    this.rot[k + 1] = Math.random() * 6.28;
    this.rot[k + 2] = Math.random() * 6.28;
    this.spin[k] = (Math.random() - 0.5) * spin * 2;
    this.spin[k + 1] = (Math.random() - 0.5) * spin * 2;
    this.spin[k + 2] = (Math.random() - 0.5) * spin * 2;
    this.age[i] = 0;
    this.life[i] = life;
    this.size[i] = size;
    this.mesh.setColorAt(i, this.c.set(color));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number) {
    const { gravity, drag, grow = 0, flutter } = this.o;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      const k = i * 3;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.life[i] = 0;
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        continue;
      }
      const d = Math.exp(-drag * dt);
      this.vel[k] *= d;
      this.vel[k + 2] *= d;
      this.vel[k + 1] = this.vel[k + 1] * d - gravity * dt;
      if (flutter && this.vel[k + 1] < -1.4) this.vel[k + 1] += (-1.4 - this.vel[k + 1]) * Math.min(1, dt * 6);
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      const fl = (this.o.floorAt ? this.o.floorAt(this.pos[k], this.pos[k + 2]) : 0) + 0.02;
      if (this.pos[k + 1] < fl && this.vel[k + 1] <= 0) {
        // land flat and stay put
        this.pos[k + 1] = fl;
        this.rot[k] = Math.PI / 2;
        this.rot[k + 2] = 0;
        this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0;
        this.spin[k] = this.spin[k + 1] = this.spin[k + 2] = 0;
      }
      this.rot[k] += this.spin[k] * dt;
      this.rot[k + 1] += this.spin[k + 1] * dt;
      this.rot[k + 2] += this.spin[k + 2] * dt;
      const u = this.age[i] / this.life[i];
      const sc = this.size[i] * (1 + this.age[i] * grow) * (u > 0.7 ? 1 - (u - 0.7) / 0.3 : 1);
      this.q.setFromEuler(this.e.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]));
      this.m.compose(this.p.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]), this.q, this.s.set(sc, sc, sc));
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < this.max; i++) this.mesh.setMatrixAt(i, this.m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ====================================================================== animation

type DriverPose = { steer: number; speed: number; raise: number; stand: number };

/**
 * One victory animation on one kart mesh. Owns every mesh / geometry / material it adds (fx group in `parent`,
 * flame cones on the exhausts) and restores the kart's transforms on dispose().
 */
export class VictoryAnim {
  readonly id: string;
  readonly duration: number;
  /** current height of the kart above its start (podium); the camera looks this much higher */
  lift = 0;
  private t = 0;
  private group = new THREE.Group();
  private owned: { dispose(): void }[] = [];
  private fired = new Set<string>();
  private base: { pos: THREE.Vector3; yaw: number; order: THREE.EulerOrder; body: THREE.Euler; bodyPos: THREE.Vector3; bodyScale: THREE.Vector3; visible: boolean; wheels: number[]; steer: number[] };
  private fwd = new THREE.Vector3();
  private right = new THREE.Vector3();
  private confetti: Bits;
  private smoke: Bits;
  private shards: Bits;
  private marks: THREE.InstancedMesh;
  private markN = 0;
  private lastMark: THREE.Vector3[] = [];
  private rearWheels: THREE.Object3D[] = [];
  private flames: THREE.Group[] = [];
  private props: Record<string, THREE.Object3D> = {};
  private rings: { mesh: THREE.Mesh; t: number; life: number; r0: number; r1: number }[] = [];
  private palette: THREE.Color[];
  private wheelSpin = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private disposed = false;

  constructor(
    private km: KartMesh,
    private parent: THREE.Object3D,
    id: string,
    private opts: { reduced?: boolean; sfx?: (name: SfxName) => void; shake?: (amount: number) => void } = {},
  ) {
    this.id = known(id);
    this.duration = opts.reduced ? VICTORY_TIME_REDUCED : VICTORY_TIME;
    const r = km.root;
    this.base = {
      pos: r.position.clone(),
      yaw: r.rotation.y,
      order: r.rotation.order,
      body: km.body.rotation.clone(),
      bodyPos: km.body.position.clone(),
      bodyScale: km.body.scale.clone(),
      visible: r.visible,
      wheels: km.wheels.map((w) => w.rotation.x),
      steer: km.steerPivots.map((p) => p.rotation.y),
    };
    r.visible = true;
    r.rotation.order = 'YXZ';
    this.fwd.set(Math.sin(this.base.yaw), 0, Math.cos(this.base.yaw));
    this.right.set(Math.cos(this.base.yaw), 0, -Math.sin(this.base.yaw));
    this.group.name = 'victory-fx';
    parent.add(this.group);

    const look = km.look as KartLook;
    const paint = new THREE.Color(look.paint);
    const accent = look.accent ? new THREE.Color(look.accent) : paint.clone().multiplyScalar(0.45);
    this.palette = [paint, accent, new THREE.Color(0xf2f2ee), new THREE.Color(0xffd21a), new THREE.Color(0x19d3ff), new THREE.Color(0xff6a1a)];

    // pools (sized small; previews loop them)
    const paper = this.own(new THREE.PlaneGeometry(0.13, 0.075));
    const paperMat = this.own(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }));
    const floorAt = (x: number, z: number) => this.floorAt(x, z);
    this.confetti = new Bits(paper, paperMat, 420, { gravity: 9, drag: 1.6, flutter: true, floorAt });
    const puff = this.own(new THREE.IcosahedronGeometry(0.5, 0));
    const puffMat = this.own(new THREE.MeshLambertMaterial({ flatShading: true }));
    this.smoke = new Bits(puff, puffMat, 140, { gravity: -0.6, drag: 2.4, grow: 0.9 });
    const shard = this.own(new THREE.TetrahedronGeometry(0.09, 0));
    const shardMat = this.own(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.7, roughness: 0.3, flatShading: true }));
    this.shards = new Bits(shard, shardMat, 120, { gravity: 7, drag: 0.8, floorAt });
    for (const b of [this.confetti, this.smoke, this.shards]) {
      this.owned.push(b.mesh);
      this.group.add(b.mesh);
    }
    // skid marks: flat dark strips laid along the rear wheels' path
    const markGeo = this.own(new THREE.PlaneGeometry(0.2, 0.16).rotateX(-Math.PI / 2));
    const markMat = this.own(new THREE.MeshBasicMaterial({ color: 0x0b0c0e, transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    this.marks = new THREE.InstancedMesh(markGeo, markMat, 360);
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 1;
    this.owned.push(this.marks);
    this.group.add(this.marks);

    // rear wheels = the two with the lowest local z
    r.updateMatrixWorld(true);
    const wz = km.wheels.map((w) => ({ w, z: w.getWorldPosition(this.tmp).sub(r.position).dot(this.fwd) }));
    wz.sort((a, b) => a.z - b.z);
    this.rearWheels = wz.slice(0, 2).map((x) => x.w);

    this.build();
  }

  /** ground height under (x, z): the podium steps' tops while they're up, else the start height */
  private floorAt(x: number, z: number) {
    let y = this.base.pos.y;
    if (this.id !== 'podium') return y;
    for (const l of ['1', '2', '3']) {
      const g = this.props['step' + l];
      if (!g?.visible) continue;
      const dx = x - g.position.x;
      const dz = z - g.position.z;
      const lx = dx * this.right.x + dz * this.right.z;
      const lz = dx * this.fwd.x + dz * this.fwd.z;
      const w = (l === '1' ? 3.3 : 2.9) / 2;
      if (Math.abs(lx) < w && Math.abs(lz) < 1.7) y = Math.max(y, g.position.y + (g.userData.h as number));
    }
    return y;
  }

  private own<T extends { dispose(): void }>(x: T): T {
    this.owned.push(x);
    return x;
  }

  /** per-animation props (cannons, podium, trophy, flames), all hidden until their cue */
  private build() {
    const id = this.id;
    if (id === 'confetti') {
      const tubeGeo = this.own(new THREE.CylinderGeometry(0.09, 0.12, 0.55, 12, 1, true));
      const tubeMat = this.own(new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }));
      const lipGeo = this.own(new THREE.TorusGeometry(0.095, 0.025, 6, 16));
      const lipMat = this.own(new THREE.MeshStandardMaterial({ color: 0xffd21a, roughness: 0.4, metalness: 0.5 }));
      for (const side of [-1, 1]) {
        const g = new THREE.Group();
        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        tube.position.y = 0.27;
        const lip = new THREE.Mesh(lipGeo, lipMat);
        lip.rotation.x = Math.PI / 2;
        lip.position.y = 0.55;
        g.add(tube, lip);
        g.position.set(side * 0.55, 0.35, -0.75);
        g.rotation.set(-0.35, 0, -side * 0.35);
        g.scale.setScalar(0.001);
        this.km.body.add(g);
        this.props['cannon' + side] = g;
      }
    }
    if (id === 'spin') {
      const cone = (r: number, h: number, color: number) => {
        const g = this.own(new THREE.ConeGeometry(r, h, 10, 1, true).translate(0, h / 2, 0).rotateX(-Math.PI / 2));
        const m = this.own(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
        return new THREE.Mesh(g, m);
      };
      const anchors = this.km.exhausts.length ? this.km.exhausts : [null];
      for (const ex of anchors) {
        const f = new THREE.Group();
        f.add(cone(0.11, 0.9, 0xff5a1f), cone(0.065, 0.62, 0xffd21a));
        f.scale.setScalar(0.001);
        if (ex) ex.add(f);
        else {
          f.position.set(0, 0.35, -1);
          f.rotation.y = 0;
          this.km.body.add(f);
        }
        this.flames.push(f);
      }
    }
    if (id === 'podium') {
      const steps: [number, number, number, string][] = [
        [0, 1.05, 3.3, '1'],
        [-3.5, 0.62, 2.9, '2'],
        [3.5, 0.38, 2.9, '3'],
      ];
      const sideMat = this.own(new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.7, metalness: 0.2 }));
      const topMat = this.own(new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.55, metalness: 0.1 }));
      const trimMat = this.own(new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.5 }));
      for (const [x, h, w, label] of steps) {
        const g = new THREE.Group();
        const d = 3.4;
        const boxGeo = this.own(new THREE.BoxGeometry(w, h, d));
        const box = new THREE.Mesh(boxGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
        box.position.y = h / 2;
        box.castShadow = box.receiveShadow = true;
        const trimGeo = this.own(new THREE.BoxGeometry(w + 0.02, 0.06, d + 0.02));
        const trim = new THREE.Mesh(trimGeo, label === '1' ? trimMat : sideMat);
        trim.position.y = h - 0.12;
        const tex = this.own(numberTexture(label));
        const plateMat = this.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }));
        const plateGeo = this.own(new THREE.PlaneGeometry(Math.min(0.9, h * 0.8), Math.min(0.9, h * 0.8)));
        const plate = new THREE.Mesh(plateGeo, plateMat);
        plate.position.set(0, h * 0.48, d / 2 + 0.006);
        g.add(box, trim, plate);
        g.userData.h = h;
        g.userData.x = x;
        g.visible = false;
        this.group.add(g);
        this.props['step' + label] = g;
      }
    }
    if (id === 'trophy') {
      const gold = this.own(new THREE.MeshStandardMaterial({ color: 0xd9a530, metalness: 1, roughness: 0.22 }));
      const dark = this.own(new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.5, metalness: 0.3 }));
      const pts = [
        [0, 0], [0.05, 0], [0.05, 0.02], [0.018, 0.04], [0.016, 0.1], [0.03, 0.12], [0.085, 0.16], [0.105, 0.24], [0.11, 0.3], [0.1, 0.3], [0.094, 0.24], [0.075, 0.17], [0, 0.15],
      ].map(([x, y]) => new THREE.Vector2(x, y));
      const cup = new THREE.Mesh(this.own(new THREE.LatheGeometry(pts, 24)), gold);
      const handleGeo = this.own(new THREE.TorusGeometry(0.05, 0.011, 6, 14, Math.PI * 1.2));
      const hl = new THREE.Mesh(handleGeo, gold);
      hl.position.set(-0.105, 0.24, 0);
      hl.rotation.z = Math.PI * 0.4;
      const hr = new THREE.Mesh(handleGeo, gold);
      hr.position.set(0.105, 0.24, 0);
      hr.rotation.z = -Math.PI * 0.4 + Math.PI;
      const base = new THREE.Mesh(this.own(new THREE.BoxGeometry(0.11, 0.05, 0.11)), dark);
      base.position.y = -0.025;
      const t = new THREE.Group();
      t.add(cup, hl, hr, base);
      t.traverse((o) => ((o as THREE.Mesh).castShadow = true));
      t.scale.setScalar(0.001);
      this.group.add(t);
      this.props.trophy = t;
    }
  }

  private cue(name: string, at: number) {
    if (this.t < at || this.fired.has(name)) return false;
    this.fired.add(name);
    return true;
  }
  private play(name: SfxName) {
    this.opts.sfx?.(name);
  }
  private shake(a: number) {
    if (!this.opts.reduced) this.opts.shake?.(a);
  }

  /** heading the kart ends on (the camera frames the finish, not the start) */
  get endYaw() {
    const turns: Record<string, number> = { fistpump: 0.5, donut: 2.25, spin: 1.25 };
    const red = !!this.opts.reduced;
    const n = red ? ({ donut: 1, spin: 1 } as Record<string, number>)[this.id] ?? 0 : turns[this.id] ?? 0;
    return this.base.yaw + n * Math.PI * 2;
  }

  get time() {
    return this.t;
  }
  get done() {
    return this.t >= this.duration;
  }
  /** real seconds the animation takes */
  /** preferred camera start azimuth relative to endYaw (wheelie reads best side-on) */
  get camAngle() {
    return this.id === 'wheelie' ? 2.1 : 0.75;
  }
  /** orbit centre: the start position, nudged along the move for animations that travel */
  get orbitCenter() {
    const c = this.base.pos.clone();
    if (this.id === 'wheelie' && !this.opts.reduced) c.addScaledVector(this.fwd, 0.4);
    if (this.id === 'donut') c.addScaledVector(this.fwd, 0.95); // the donut's pivot (front axle)
    return c;
  }
  /** camera distance multiplier: the donut's tail sweeps ~1.9 m around its pivot */
  get camScale() {
    return this.id === 'donut' ? 1.3 : 1;
  }
  get realDuration() {
    return this.duration / TEMPO;
  }
  /** real seconds until the main beat */
  get beat() {
    return ((this.opts.reduced ? BEAT_REDUCED : BEAT)[this.id] ?? 0.5) / TEMPO;
  }

  /** world-space kart centre at the start (the camera orbits it) */
  get center() {
    return this.base.pos;
  }
  get yaw() {
    return this.base.yaw;
  }

  /** back to the first frame (looping previews) */
  restart() {
    this.t = 0;
    this.fired.clear();
    this.confetti.clear();
    this.smoke.clear();
    this.shards.clear();
    this.markN = 0;
    this.marks.count = 0;
    this.lastMark.length = 0;
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      r.mesh.geometry.dispose();
    }
    this.rings.length = 0;
    this.wheelSpin = 0;
  }

  update(dt: number) {
    if (this.disposed) return;
    dt *= TEMPO;
    this.t += dt;
    const t = Math.min(this.t, this.duration);
    const km = this.km;
    const B = this.base;
    const red = !!this.opts.reduced;
    // defaults: parked, level, wheels straight
    let ox = 0, oy = 0, oz = 0; // world offset from start position
    let yaw = B.yaw;
    let pitch = 0; // + = nose up
    let roll = 0;
    let squash = 0;
    let spinRate = 0; // wheel rad/s
    let steer = 0;
    const pose: DriverPose = { steer: 0, speed: 0, raise: 0, stand: 0 };
    let pivotZ = 0; // pitch pivot along the kart's forward axis (rear axle for wheelies)
    this.lift = 0;

    switch (this.id) {
      case 'fistpump': {
        // the default: burnout half-spin in smoke, stop, fist pump under a paint-coloured confetti burst
        const turn = red ? 0 : ease(ramp(t, 0.2, 1.05));
        const pv = 0.95;
        yaw = B.yaw + turn * Math.PI;
        const f = this.tmp.set(Math.sin(yaw), 0, Math.cos(yaw));
        ox = this.fwd.x * pv - f.x * pv;
        oz = this.fwd.z * pv - f.z * pv;
        const burning = !red && t > 0.1 && t < 1.05;
        steer = burning ? 1 : 0;
        roll = burning ? -0.07 : 0;
        spinRate = burning ? 40 : 0;
        if (t < 0.25) squash = -ramp(t, 0, 0.25) * 0.07;
        if (burning) {
          this.layMarks();
          if (Math.random() < 0.6) this.puffRear(1, 0xc9ccd1);
        }
        if (this.cue('f0', 0.1) && !red) this.play('drift_tier');
        const hop = ramp(t, red ? 0.2 : 1.05, red ? 0.62 : 1.47);
        oy = hop > 0 && hop < 1 ? Math.sin(hop * Math.PI) * 0.24 : 0;
        if (hop >= 1 && t < (red ? 0.8 : 1.65)) squash = -Math.sin(ramp(t, red ? 0.62 : 1.47, red ? 0.8 : 1.65) * Math.PI) * 0.1;
        if (this.cue('pump1', red ? 0.25 : 1.1)) {
          km.driver.celebrate();
          this.play('kill_confirm');
          this.shake(0.45);
          this.confettiBurst(red ? 70 : 170, 1.2);
          this.ring(0.05, 0.6, 3.4, 0.7, 0xf2f2ee);
          this.puffRear(4, 0xc9ccd1);
        }
        if (!red && this.cue('pump2', 2.2)) {
          km.driver.celebrate();
          this.play('pickup');
          this.confettiBurst(80, 1.4);
        }
        pose.steer = steer;
        pose.raise = t > (red ? 1.6 : 2.95) ? ease(ramp(t, red ? 1.6 : 2.95, red ? 1.9 : 3.3)) : 0;
        break;
      }
      case 'donut': {
        // rear swings round a pivot at the front axle: proper donuts
        const turns = red ? 1 : 2.25;
        const a = (red ? ease(ramp(t, 0.1, 2.0)) : ease(ramp(t, 0.15, 3.0))) * turns * Math.PI * 2;
        const pv = 0.95;
        yaw = B.yaw + a;
        const f = this.tmp.set(Math.sin(yaw), 0, Math.cos(yaw));
        ox = this.fwd.x * pv - f.x * pv;
        oz = this.fwd.z * pv - f.z * pv;
        const rate = red ? 3 : 6 * (1 - ramp(t, 2.4, 3.0));
        steer = t < 3 ? 1 : 1 - ramp(t, 3, 3.3);
        roll = -0.08 * steer * (t < 3 ? 1 : 0);
        if (t < 0.18) squash = -ease(ramp(t, 0, 0.15)) * 0.06;
        else if (!red && t > 3.0 && t < 3.3) squash = -Math.sin(ramp(t, 3.0, 3.3) * Math.PI) * 0.08;
        spinRate = t < 3.0 ? 38 : 0;
        if (t > 0.15 && t < (red ? 2 : 3.0)) {
          this.layMarks();
          if (Math.random() < (red ? 0.3 : 0.55)) this.puffRear(1, 0xc9ccd1);
        }
        if (this.cue('d0', 0.15)) this.play('drift_tier');
        if (this.cue('d1', 1.1)) this.play('drift_tier');
        if (!red && this.cue('d2', 2.1)) this.play('drift_tier');
        if (this.cue('d3', red ? 2.0 : 3.0)) {
          this.play('boost_kick');
          this.shake(0.3);
          km.driver.celebrate();
        }
        pose.steer = steer;
        pose.raise = t > 3.05 ? ease(ramp(t, 3.05, 3.4)) : 0;
        break;
      }
      case 'wheelie': {
        pivotZ = -0.62;
        const up = red ? ease(ramp(t, 0.2, 0.7)) * (1 - ease(ramp(t, 1.9, 2.3))) : easeBack(ramp(t, 0.3, 0.85)) * (1 - easeOut(ramp(t, 2.7, 3.15)));
        pitch = up * (red ? 0.35 : 0.52) + (up > 0.95 ? Math.sin(t * 7) * 0.025 : 0);
        const creep = red ? 0 : ease(ramp(t, 0.35, 2.7)) * 0.8;
        ox = this.fwd.x * creep;
        oz = this.fwd.z * creep;
        squash = t < 0.3 ? -ramp(t, 0, 0.3) * 0.08 : 0;
        if (t > 3.1 && t < 3.4) squash = -Math.sin(ramp(t, 3.1, 3.4) * Math.PI) * 0.1;
        spinRate = up > 0.1 ? 22 : 0;
        if (this.cue('w0', 0.3)) {
          this.play('boost_kick');
          this.puffRear(6, 0xb9b2a5);
        }
        if (up > 0.2 && t < 2.7 && Math.random() < 0.4) this.puffRear(1, 0xb9b2a5);
        if (this.cue('w1', 0.7)) km.driver.celebrate();
        if (!red && this.cue('w2', 2.2)) km.driver.celebrate();
        if (!red && this.cue('w3', 3.1)) {
          this.play('wall_hit');
          this.shake(0.35);
          this.puffFront(5, 0xb9b2a5);
        }
        pose.speed = 8;
        break;
      }
      case 'confetti': {
        const pop = easeBack(ramp(t, 0.05, 0.35));
        for (const side of [-1, 1]) this.props['cannon' + side]?.scale.setScalar(Math.max(0.001, pop));
        const hop = ramp(t, 0.42, 0.75);
        oy = hop > 0 && hop < 1 ? Math.sin(hop * Math.PI) * 0.16 : 0;
        if (this.cue('c1', 0.45)) {
          this.cannon(-1);
          this.shake(0.3);
        }
        if (this.cue('c2', red ? 0.7 : 1.3)) this.cannon(1);
        if (!red && this.cue('c3', 2.2)) {
          this.cannon(-1, 0.6);
          this.cannon(1, 0.6);
        }
        pose.raise = ease(ramp(t, 0.5, 0.9));
        break;
      }
      case 'spin': {
        const turn = red ? ease(ramp(t, 0.3, 1.9)) : ease(ramp(t, 0.35, 2.6));
        yaw = B.yaw + turn * Math.PI * 2 * (red ? 1 : 1.25);
        // planted burnout turn (wheels on the floor), crouch before the light-up, hop + squash at the finish
        if (t < 0.35) squash = -ease(ramp(t, 0, 0.3)) * 0.07;
        const hop = red ? 0 : ramp(t, 2.55, 2.85);
        oy = hop > 0 && hop < 1 ? Math.sin(hop * Math.PI) * 0.2 : 0;
        pitch = oy * 0.3;
        roll = t > 0.35 && t < 2.6 ? -0.05 : 0;
        const burn = ramp(t, 0.3, 0.45) * (1 - ramp(t, red ? 1.9 : 2.6, red ? 2.1 : 2.85));
        for (const f of this.flames) {
          const fl = burn * (0.85 + Math.sin(this.t * 41 + f.id) * 0.15);
          f.scale.set(Math.max(0.001, burn), Math.max(0.001, burn), Math.max(0.001, fl * 1.2));
        }
        if (burn > 0.2 && Math.random() < (red ? 0.2 : 0.4)) this.puffRear(1, 0x6a6d73);
        spinRate = burn > 0 ? 30 : 0;
        if (this.cue('s0', 0.3)) this.play('nitro');
        if (this.cue('s1', red ? 1.9 : 2.85)) {
          this.play('boost_kick');
          this.shake(0.4);
          this.ring(0.05, 0.5, 3.6, 0.6, 0x2a2d33);
          this.burstShards(0.5, 18, 0xff6a1a);
          km.driver.celebrate();
        }
        if (t > 2.85 && t < 3.1) squash = -Math.sin(ramp(t, 2.85, 3.1) * Math.PI) * 0.12;
        pose.raise = t > 2.85 ? ease(ramp(t, 2.85, 3.2)) : 0;
        break;
      }
      case 'podium': {
        const rise = (red ? ease(ramp(t, 0.1, 0.9)) : easeBack(ramp(t, 0.2, 1.35)));
        for (const label of ['1', '2', '3']) {
          const g = this.props['step' + label];
          if (!g) continue;
          const h = g.userData.h as number;
          const x = g.userData.x as number;
          const delay = label === '1' ? 0 : label === '2' ? 0.12 : 0.22;
          const u = red ? rise : easeBack(ramp(t, 0.2 + delay, 1.35 + delay));
          g.visible = true;
          g.position.set(B.pos.x + this.right.x * x, -h + h * u + 0.001, B.pos.z + this.right.z * x);
          g.rotation.y = B.yaw;
        }
        this.lift = rise * 1.05;
        oy = this.lift;
        if (t < 0.2) squash = -ease(ramp(t, 0, 0.18)) * 0.06;
        else if (!red && t > 1.25 && t < 1.55) squash = -Math.sin(ramp(t, 1.25, 1.55) * Math.PI) * 0.1;
        if (this.cue('p0', 0.2)) this.play('ram_on');
        if (this.cue('p1', red ? 0.9 : 1.3)) {
          this.play('kill_confirm');
          this.shake(0.35);
          this.confettiRain(red ? 50 : 120, 1.05);
        }
        pose.raise = ease(ramp(t, 1.3, 1.7));
        break;
      }
      case 'trophy': {
        pose.stand = ease(ramp(t, 0.25, 0.85));
        if (t < 0.5) squash = -Math.sin(ramp(t, 0.05, 0.5) * Math.PI) * 0.06;
        else if (t > 1.25 && t < 1.5) squash = -Math.sin(ramp(t, 1.25, 1.5) * Math.PI) * 0.05;
        pose.raise = ease(ramp(t, 0.75, 1.25));
        const tro = this.props.trophy;
        if (tro) {
          const s = easeBack(ramp(t, 0.9, 1.3)) * 1.3;
          tro.scale.setScalar(Math.max(0.001, s));
          tro.visible = s > 0.002;
        }
        if (this.cue('t0', 0.3)) this.play('ram_on');
        if (this.cue('t1', 1.05)) this.play('pickup');
        if (this.cue('t2', 1.3)) {
          this.play('kill_confirm');
          this.shake(0.3);
          this.burstShards(1.9, red ? 20 : 46, 0xffd21a);
        }
        if (!red && this.cue('t3', 2.1)) this.confettiRain(90, 0);
        break;
      }
    }

    // ---- apply the kart pose (root: YXZ so pitch is in the kart's own frame)
    const r = km.root;
    // pitch about a point pivotZ along forward: shift the root so that point stays put
    const sp = Math.sin(pitch);
    const cp = Math.cos(pitch);
    const lz = pivotZ * (1 - cp); // local forward shift
    const ly = -pivotZ * sp; // local lift (pivot behind centre lifts the root)
    const fy = this.tmp2.set(Math.sin(yaw), 0, Math.cos(yaw));
    r.position.set(B.pos.x + ox + fy.x * lz, B.pos.y + oy + ly, B.pos.z + oz + fy.z * lz);
    r.rotation.set(-pitch, yaw, roll);
    km.body.rotation.set(B.body.x, B.body.y, B.body.z);
    const sq = THREE.MathUtils.clamp(squash, -0.16, 0.16);
    km.body.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
    km.body.position.copy(B.bodyPos);
    this.wheelSpin += spinRate * dt;
    km.wheels.forEach((w, i) => (w.rotation.x = B.wheels[i] + this.wheelSpin));
    for (const p of km.steerPivots) p.rotation.y = -steer * 0.45;
    km.driver.update(dt, pose);

    // trophy rides between the raised fists
    const tro = this.props.trophy;
    if (tro && tro.visible) {
      r.updateMatrixWorld(true);
      const gl = km.driver.group.children.filter((c) => c.name === 'glove');
      if (gl.length === 2) {
        gl[0].getWorldPosition(this.tmp);
        gl[1].getWorldPosition(this.tmp2);
        this.tmp.add(this.tmp2).multiplyScalar(0.5);
        tro.position.set(this.tmp.x, this.tmp.y - 0.15, this.tmp.z);
      } else tro.position.set(r.position.x, r.position.y + 1.6, r.position.z);
      tro.rotation.set(0, yaw + Math.sin(this.t * 2.2) * 0.25, Math.sin(this.t * 3.1) * 0.06);
    }

    // ---- fx
    this.confetti.update(dt);
    this.smoke.update(dt);
    this.shards.update(dt);
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const g = this.rings[i];
      g.t += dt;
      const u = g.t / g.life;
      if (u >= 1) {
        this.group.remove(g.mesh);
        g.mesh.geometry.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const s = g.r0 + (g.r1 - g.r0) * easeOut(u);
      g.mesh.scale.set(s, 1, s);
      (g.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - u);
    }
  }

  // ---------------------------------------------------------------- fx helpers

  /** flat expanding ground ring (solid band that thins out) */
  private ring(y: number, r0: number, r1: number, life: number, color: number) {
    const geo = new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2);
    const mat = this.own(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(this.km.root.position.x, this.base.pos.y + y + this.lift, this.km.root.position.z);
    m.scale.set(r0, 1, r0);
    this.group.add(m);
    this.rings.push({ mesh: m, t: 0, life, r0, r1 });
  }

  private burstShards(y: number, n: number, color: THREE.ColorRepresentation) {
    const p = this.km.root.position;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 2.5 + Math.random() * 3.5;
      this.shards.spawn(p.x, p.y + y, p.z, Math.cos(a) * s, 3 + Math.random() * 4, Math.sin(a) * s, 0.7 + Math.random() * 0.8, 1.2 + Math.random() * 0.6, i % 3 === 0 ? 0xf2f2ee : color, 10);
    }
  }

  private cannon(side: number, power = 1) {
    this.play(power < 1 ? 'mortar' : 'crate_break');
    const g = this.props['cannon' + side];
    const r = this.km.root;
    r.updateMatrixWorld(true);
    const o = this.tmp.set(side * 0.55, 1.0, -0.75);
    if (g) g.localToWorld(o.set(0, 0.6, 0));
    else r.localToWorld(o);
    // aim: up, outward, a little back
    const dir = this.tmp2.set(side * 0.45, 1, -0.3).normalize();
    dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), r.rotation.y);
    const n = Math.round((this.opts.reduced ? 70 : 150) * power);
    for (let i = 0; i < n; i++) {
      const sp = (7 + Math.random() * 6) * (0.7 + power * 0.3);
      const jx = (Math.random() - 0.5) * 0.7, jy = (Math.random() - 0.5) * 0.5, jz = (Math.random() - 0.5) * 0.7;
      this.confetti.spawn(o.x, o.y, o.z, (dir.x + jx) * sp, (dir.y + jy) * sp, (dir.z + jz) * sp, 0.8 + Math.random() * 0.6, 2.6 + Math.random() * 1.4, this.palette[i % this.palette.length], 9);
    }
    // muzzle puff
    for (let i = 0; i < 4; i++) this.smoke.spawn(o.x, o.y, o.z, dir.x * 2 + (Math.random() - 0.5), dir.y * 2, dir.z * 2 + (Math.random() - 0.5), 0.35, 0.6, 0xe6e4de, 1);
  }

  /** radial burst from just above the kart, mostly in the player's paint */
  private confettiBurst(n: number, y: number) {
    const p = this.km.root.position;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = 1.5 + Math.random() * 3.5;
      const up = 4.5 + Math.random() * 3.5;
      const c = i % 5 < 3 ? this.palette[0] : i % 5 === 3 ? this.palette[2] : this.palette[1];
      this.confetti.spawn(p.x, p.y + y, p.z, Math.cos(a) * out, up, Math.sin(a) * out, 0.85 + Math.random() * 0.6, 2.6 + Math.random() * 1.2, c, 9);
    }
  }

  private confettiRain(n: number, y: number) {
    const p = this.base.pos;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * 2.2;
      this.confetti.spawn(p.x + Math.cos(a) * rr, p.y + y + 4 + Math.random() * 2.5, p.z + Math.sin(a) * rr, (Math.random() - 0.5) * 1.2, -0.5 - Math.random(), (Math.random() - 0.5) * 1.2, 0.8 + Math.random() * 0.6, 3 + Math.random(), this.palette[i % this.palette.length], 8);
    }
  }

  private puffRear(n: number, color: number) {
    for (const w of this.rearWheels) {
      w.getWorldPosition(this.tmp);
      for (let i = 0; i < n; i++)
        this.smoke.spawn(this.tmp.x + (Math.random() - 0.5) * 0.3, 0.2, this.tmp.z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 1.5, 0.4 + Math.random() * 0.6, (Math.random() - 0.5) * 1.5, 0.11 + Math.random() * 0.1, 0.7 + Math.random() * 0.35, color, 1.5);
    }
  }

  private puffFront(n: number, color: number) {
    const p = this.km.root.position;
    for (let i = 0; i < n; i++)
      this.smoke.spawn(p.x + this.fwd.x * 0.8 + (Math.random() - 0.5) * 1.2, 0.15, p.z + this.fwd.z * 0.8 + (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 2, 0.5, (Math.random() - 0.5) * 2, 0.3, 0.8, color, 1.5);
  }

  private markM = new THREE.Matrix4();
  private markQ = new THREE.Quaternion();
  private layMarks() {
    this.km.root.updateMatrixWorld(true);
    this.rearWheels.forEach((w, i) => {
      w.getWorldPosition(this.tmp);
      this.tmp.y = this.base.pos.y + 0.015;
      const last = this.lastMark[i];
      if (!last) {
        this.lastMark[i] = this.tmp.clone();
        return;
      }
      const d = last.distanceTo(this.tmp);
      if (d < 0.12) return;
      if (this.markN >= this.marks.instanceMatrix.count) return;
      const yaw = Math.atan2(this.tmp.x - last.x, this.tmp.z - last.z);
      this.markQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      const mid = last.clone().add(this.tmp).multiplyScalar(0.5);
      this.markM.compose(mid, this.markQ, new THREE.Vector3(1, 1, (d + 0.04) / 0.16));
      this.marks.setMatrixAt(this.markN++, this.markM);
      this.marks.count = this.markN;
      this.marks.instanceMatrix.needsUpdate = true;
      last.copy(this.tmp);
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const km = this.km;
    const B = this.base;
    for (const k of Object.keys(this.props)) this.props[k].removeFromParent();
    for (const f of this.flames) f.removeFromParent();
    this.group.removeFromParent();
    for (const r of this.rings) r.mesh.geometry.dispose();
    this.rings.length = 0;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    km.root.position.copy(B.pos);
    km.root.rotation.order = B.order;
    km.root.rotation.set(0, B.yaw, 0);
    km.root.visible = B.visible;
    km.body.rotation.copy(B.body);
    km.body.position.copy(B.bodyPos);
    km.body.scale.copy(B.bodyScale);
    km.wheels.forEach((w, i) => (w.rotation.x = B.wheels[i]));
    km.steerPivots.forEach((p, i) => (p.rotation.y = B.steer[i]));
    km.driver.update(0, { steer: 0 });
  }
}

/** Big flat "1"/"2"/"3" plate for the podium steps. */
function numberTexture(label: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = label === '1' ? '#ff6a1a' : '#e6e9ef';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#0d0f13';
  g.font = 'italic 900 112px "Saira Extra Condensed", "Barlow Condensed", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ====================================================================== camera

/**
 * Orbit + push-in around the winner. Picks the start side whose sweep stays inside the arena and clear of
 * blocks (2D AABBs) so walls don't cover the kart.
 */
export class VictoryDirector {
  private a0: number;
  private look = new THREE.Vector3();
  constructor(
    private center: THREE.Vector3,
    yaw: number,
    private reduced = false,
    env?: { boxes?: Box[]; half?: number },
    private scale = 1,
    pref = 0.75,
  ) {
    const prefs = [pref, -pref, 0.75, -0.75, 1.5, -1.5, 0.2, -0.2, 2.4, -2.4, Math.PI];
    let best = prefs[0];
    let bestScore = Infinity;
    if (env?.boxes || env?.half) {
      for (const p of prefs) {
        let bad = 0;
        for (let i = 0; i <= 6; i++) {
          const u = i / 6;
          const { a, r } = this.at(yaw + p, u);
          for (let j = 1; j <= 5; j++) {
            const k = j / 5;
            const x = center.x + Math.sin(a) * r * k;
            const z = center.z + Math.cos(a) * r * k;
            if (env.half && (Math.abs(x) > env.half - 0.8 || Math.abs(z) > env.half - 0.8)) bad += 2;
            if (env.boxes) for (const b of env.boxes) if (x > b.minX - 0.4 && x < b.maxX + 0.4 && z > b.minZ - 0.4 && z < b.maxZ + 0.4) bad += j === 5 ? 3 : 1;
          }
        }
        if (bad < bestScore) {
          bestScore = bad;
          best = p;
        }
        if (bad === 0) break;
      }
    }
    this.a0 = yaw + best;
  }

  private at(a0: number, u: number) {
    if (this.reduced) return { a: a0, r: 5.4 * this.scale, h: 1.3 * this.scale };
    const e = ease(u);
    return { a: a0 - 1.0 * e, r: (7.2 - 3.0 * e) * this.scale, h: (3.0 - 2.2 * e) * this.scale };
  }

  /** u = 0..1 progress through the move; lift = podium height */
  apply(cam: THREE.PerspectiveCamera, u: number, lift = 0) {
    const { a, r, h } = this.at(this.a0, Math.min(1, Math.max(0, u)));
    cam.position.set(this.center.x + Math.sin(a) * r, this.center.y + h + lift * 0.9, this.center.z + Math.cos(a) * r);
    this.look.set(this.center.x, this.center.y + 0.6 * this.scale + lift, this.center.z);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
  }
}

// ====================================================================== in-match show

export interface VictoryShowOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  kart: { mesh: KartMesh; pos: THREE.Vector3; yaw: number };
  id: string;
  ui: HTMLElement;
  boxes?: Box[];
  half?: number;
  /** small line over the title ("First place", "Team Blaze wins") */
  kicker?: string;
  sfx?: (name: SfxName) => void;
}

/** Full victory sequence on a live match: freezes nothing itself (the match stops simulating while it runs). */
export class VictoryShow {
  readonly anim: VictoryAnim;
  private dir: VictoryDirector;
  private el: HTMLElement;
  private t = 0;
  private total: number;
  private fov0: number;
  private resolve!: () => void;
  readonly finished: Promise<void>;
  private ended = false;
  private wasVisible = true;
  private stung = false;
  private titled = false;
  /** camera shake 0..1 (squared falloff); never set under reduced motion */
  private trauma = 0;
  private reduced = reducedMotion();
  private onKey = (e: KeyboardEvent) => {
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      this.skip();
    }
  };
  private onPointer = () => this.skip();

  constructor(private o: VictoryShowOptions) {
    this.finished = new Promise((r) => (this.resolve = r));
    const id = known(o.id);
    // snap the mesh to the physics pose first (dead karts are hidden: bring them back for the bow)
    const km = o.kart.mesh;
    this.wasVisible = km.root.visible;
    km.root.position.set(o.kart.pos.x, 0, o.kart.pos.z);
    km.root.rotation.set(0, o.kart.yaw, 0);
    km.root.visible = true;
    this.anim = new VictoryAnim(km, o.scene, id, { reduced: this.reduced, sfx: o.sfx, shake: (a) => (this.trauma = Math.min(1, this.trauma + a)) });
    this.dir = new VictoryDirector(this.anim.orbitCenter, this.anim.endYaw, this.reduced, { boxes: o.boxes, half: o.half }, this.anim.camScale, this.anim.camAngle);
    this.total = this.anim.realDuration + (this.reduced ? 0.3 : 0.35);
    this.fov0 = o.camera.fov;
    o.camera.fov = 48;
    o.camera.updateProjectionMatrix();
    const name = VICTORIES.find((v) => v.id === id)?.name ?? '';
    this.el = document.createElement('div');
    this.el.className = `bk-vic wait${this.reduced ? ' rm' : ''}`;
    this.el.innerHTML = `<div class="bk-vic-band"><span class="bk-vic-k">${escapeHtml(o.kicker ?? 'First place')}</span><h1 class="bk-vic-h">Victory</h1><i class="bk-vic-bar"></i><span class="bk-vic-n">${escapeHtml(name)}</span></div><div class="bk-vic-skip">${uiWords().vicSkip}</div>`;
    o.ui.appendChild(this.el);
    window.addEventListener('keydown', this.onKey, true);
    // a click that was already in flight when the match ended must not skip instantly
    setTimeout(() => !this.ended && window.addEventListener('pointerdown', this.onPointer), 250);
    // the stinger's chord (0.36 s in) lands on the animation's main beat, together with the title slam
    this.dir.apply(o.camera, 0, 0);
  }

  update(dt: number) {
    if (this.ended) return;
    const prev = this.t;
    this.t += dt;
    const beat = this.anim.beat;
    if (this.t >= Math.max(0, beat - 0.36)) {
      if (!this.stung) {
        this.stung = true;
        this.o.sfx?.('win_stinger');
      }
    }
    if (!this.titled && this.t >= beat) {
      this.titled = true;
      this.el.classList.remove('wait');
      if (!this.reduced) this.trauma = Math.max(this.trauma, 0.5);
    }
    this.anim.update(dt);
    this.dir.apply(this.o.camera, this.anim.time / this.anim.duration, this.anim.lift);
    if (this.trauma > 0) {
      const k = this.trauma * this.trauma * 0.22;
      const cam = this.o.camera;
      cam.position.x += (Math.random() - 0.5) * k;
      cam.position.y += (Math.random() - 0.5) * k;
      cam.position.z += (Math.random() - 0.5) * k;
      cam.rotation.z += (Math.random() - 0.5) * k * 0.15;
      this.trauma = Math.max(0, this.trauma - dt * 1.8);
    }
    if (this.t >= this.total) this.skip();
  }

  /** ends the show now (skip / time up / teardown); cleans every mesh and listener */
  skip() {
    if (this.ended) return;
    this.ended = true;
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('pointerdown', this.onPointer);
    this.anim.dispose();
    this.o.kart.mesh.root.visible = this.wasVisible;
    this.o.camera.fov = this.fov0;
    this.o.camera.updateProjectionMatrix();
    this.el.remove();
    this.resolve();
  }

  get done() {
    return this.ended;
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ====================================================================== looping previews (shop / garage / inventory)

/** Moment of each animation used for its still poster (the most dramatic frame). */
const POSTER_T: Record<string, number> = { fistpump: 1.4, donut: 1.5, wheelie: 1.3, confetti: 0.95, spin: 1.5, podium: 1.75, trophy: 1.7 };

/** Also callable: handle() === handle.dispose() (so it drops into existing stop-function lists). */
export interface VictoryPreviewHandle {
  (): void;
  /** animate at full rate (e.g. on hover / select) */
  play(): void;
  /** stop and show the poster frame again */
  pause(): void;
  /** free everything (also call when the card is removed) */
  dispose(): void;
}

const lookKeyOf = (l: KartLook) => JSON.stringify(l);

/** One offscreen WebGL renderer shared by every preview and poster; previews blit into their own 2D canvas. */
let shared: { renderer: THREE.WebGLRenderer; env: THREE.Texture; floorGeo: THREE.BufferGeometry; floorMat: THREE.Material; users: number } | null = null;
let sharedDisposeTimer = 0;
function acquireShared() {
  clearTimeout(sharedDisposeTimer);
  if (!shared) {
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power', preserveDrawingBuffer: true });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x0d0f13, 1);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    shared = {
      renderer,
      env,
      floorGeo: new THREE.CircleGeometry(16, 48).rotateX(-Math.PI / 2),
      floorMat: new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.9 }),
      users: 0,
    };
  }
  shared.users++;
  return shared;
}
function releaseShared() {
  if (!shared) return;
  shared.users--;
  if (shared.users > 0) return;
  // keep it a moment: tab switches unmount + remount every card
  sharedDisposeTimer = window.setTimeout(() => {
    if (!shared || shared.users > 0) return;
    shared.env.dispose();
    shared.floorGeo.dispose();
    shared.floorMat.dispose();
    shared.renderer.dispose();
    shared.renderer.forceContextLoss();
    shared = null;
  }, 4000);
}

/** A small studio scene with one kart in it (one per playing preview / poster job). */
class Stage {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1.6, 0.1, 80);
  km: KartMesh;
  anim: VictoryAnim | null = null;
  dir: VictoryDirector | null = null;
  t = 0;
  private key: THREE.DirectionalLight;
  constructor(look: KartLook, private id: string, private reduced: boolean) {
    const S = shared!;
    const sc = this.scene;
    sc.background = new THREE.Color(0x0d0f13);
    sc.fog = new THREE.Fog(0x0d0f13, 14, 30);
    sc.environment = S.env;
    sc.environmentIntensity = 0.5;
    const key = (this.key = new THREE.DirectionalLight(0xfff0e0, 3));
    key.position.set(4, 8, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    const c = key.shadow.camera;
    c.left = c.bottom = -6;
    c.right = c.top = 6;
    c.far = 30;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.03;
    const rim = new THREE.DirectionalLight(0x9cc8ff, 1.8);
    rim.position.set(-5, 3, -6);
    const floor = new THREE.Mesh(S.floorGeo, S.floorMat);
    floor.receiveShadow = true;
    sc.add(key, key.target, rim, new THREE.HemisphereLight(0xdde8ff, 0x1a1410, 0.55), floor);
    this.km = buildKartMesh(look);
    this.km.root.traverse((o) => ((o as THREE.Mesh).isMesh && ((o as THREE.Mesh).castShadow = true)));
    sc.add(this.km.root);
    this.restart();
  }
  restart() {
    this.anim?.dispose();
    this.anim = new VictoryAnim(this.km, this.scene, this.id, { reduced: this.reduced });
    this.dir = new VictoryDirector(this.anim.orbitCenter, this.anim.endYaw, this.reduced, undefined, 0.74 * this.anim.camScale, this.anim.camAngle);
    this.t = 0;
  }
  step(dt: number) {
    this.t += dt;
    if (this.t > this.anim!.realDuration + 0.7) this.restart();
    this.anim!.update(dt);
    this.dir!.apply(this.camera, this.anim!.time / this.anim!.duration, this.anim!.lift);
  }
  /** renders into the shared renderer at w x h device pixels */
  render(w: number, h: number) {
    const r = shared!.renderer;
    const c = r.domElement;
    if (c.width !== w || c.height !== h) r.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    r.render(this.scene, this.camera);
    return c;
  }
  dispose() {
    this.anim?.dispose();
    this.anim = null;
    this.key.shadow.map?.dispose();
    // kart meshes share cached geometry / materials with the game: only drop this kart's own clones
    const mats = new Set<THREE.Material>();
    this.km.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry?.dispose();
      const mm = m.material as THREE.Material | THREE.Material[];
      (Array.isArray(mm) ? mm : [mm]).forEach((x) => x && mats.add(x));
    });
    mats.forEach((m) => m.dispose());
    this.scene.clear();
  }
}

// ---- posters: generated one at a time, cached per animation + look
const posterCache = new Map<string, Promise<string>>();
let posterChain: Promise<unknown> = Promise.resolve();
const POSTER_W = 480;
const POSTER_H = 300;

/**
 * Still frame (PNG data URL, 480x300) of victory `id` on a kart in `look`, taken at the animation's most dramatic
 * moment. Cached per id + look; generated sequentially on the shared renderer.
 */
export function victoryPoster(id: string, look: KartLook): Promise<string> {
  id = known(id);
  // pre-rendered poster (npm run thumbs:build): no stage, no WebGL work at all
  if (!staticReady()) return whenStatic().then(() => victoryPoster(id, look));
  const baked = staticThumb(`victory:${id}@poster`);
  if (baked) return Promise.resolve(baked);
  const k = id + '|' + lookKeyOf(look);
  let p = posterCache.get(k);
  if (p) return p;
  p = (posterChain = posterChain.then(
    () =>
      new Promise<string>((res, rej) => {
        // yield a frame between jobs so a rack of cards never stalls the page
        requestAnimationFrame(() => {
          try {
            acquireShared();
            const st = new Stage(look, id, false);
            const target = POSTER_T[id] ?? 1.4;
            const dt = 1 / 30;
            for (let t = 0; t < target / TEMPO; t += dt) st.step(dt);
            const url = st.render(POSTER_W, POSTER_H).toDataURL('image/png');
            st.dispose();
            releaseShared();
            res(url);
          } catch (e) {
            rej(e);
          }
        });
      }),
  )) as Promise<string>;
  p.catch(() => posterCache.delete(k));
  posterCache.set(k, p);
  if (posterCache.size > 40) posterCache.delete(posterCache.keys().next().value!);
  return p;
}

/** Dev / QA: `n` frames (PNG data URLs, w x h) spread evenly over the animation, stepped at 30 fps. */
export function victoryStrip(id: string, look: KartLook, n = 6, w = 400, h = 250, reduced = false): string[] {
  acquireShared();
  const st = new Stage(look, known(id), reduced);
  const out: string[] = [];
  const total = st.anim!.realDuration;
  const dt = 1 / 30;
  let t = 0;
  for (let i = 0; i < n; i++) {
    const at = (total * (i + 0.5)) / n;
    while (t < at) {
      st.step(dt);
      t += dt;
    }
    out.push(st.render(w, h).toDataURL('image/png'));
  }
  st.dispose();
  releaseShared();
  return out;
}

const active = new Set<{ tick(dt: number): void }>();
let tickRaf = 0;
let tickLast = 0;
function startTicker() {
  if (tickRaf) return;
  tickLast = performance.now();
  const loop = (now: number) => {
    if (!active.size) {
      tickRaf = 0;
      return;
    }
    tickRaf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - tickLast) / 1000);
    tickLast = now;
    if (document.hidden) return;
    for (const a of active) a.tick(dt);
  };
  tickRaf = requestAnimationFrame(loop);
}

/**
 * Live preview of victory animation `id` on a kart in `look`, filling `el` (dark studio floor, orbiting camera).
 * Paused it shows the cached poster frame; play() animates at full rate (one shared offscreen renderer blits into
 * the element's own 2D canvas, so many cards cost nothing until played). autoplay (default true) starts playing.
 * Rendering also stops while the element is scrolled out of view or detached.
 */
export function mountVictoryPreview(el: HTMLElement, id: string, look: KartLook, opts: { autoplay?: boolean } = {}): VictoryPreviewHandle {
  id = known(id);
  const reduced = reducedMotion();
  const canvas = document.createElement('canvas');
  canvas.className = 'bk-vic-pv';
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  el.appendChild(canvas);
  const g = canvas.getContext('2d')!;
  let poster: HTMLImageElement | null = null;
  let stage: Stage | null = null;
  let playing = false;
  let visible = true;
  let disposed = false;
  let holdsShared = false;

  const size = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(el.clientWidth * dpr));
    const h = Math.max(2, Math.round(el.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return [w, h] as const;
  };
  /** draw an image covering the canvas (object-fit: cover) */
  const cover = (img: CanvasImageSource, iw: number, ih: number) => {
    const [w, h] = size();
    const s = Math.max(w / iw, h / ih);
    const dw = iw * s;
    const dh = ih * s;
    g.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  };
  const drawPoster = () => {
    if (disposed || playing || !poster) return;
    cover(poster, poster.naturalWidth, poster.naturalHeight);
  };
  g.fillStyle = '#0d0f13';
  g.fillRect(0, 0, ...size());
  void victoryPoster(id, look)
    .then((url) => {
      if (disposed) return;
      const img = new Image();
      img.onload = () => {
        poster = img;
        drawPoster();
      };
      img.src = url;
    })
    .catch(() => undefined);

  const runner = {
    tick(dt: number) {
      if (!stage || !visible || !el.isConnected) return;
      stage.step(dt);
      const [w, h] = size();
      const src = stage.render(w, h);
      g.drawImage(src, 0, 0, w, h);
    },
  };
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => (visible = es[es.length - 1].isIntersecting)) : null;
  io?.observe(el);
  const ro = new ResizeObserver(() => (playing ? undefined : drawPoster()));
  ro.observe(el);

  const handle = Object.assign(() => handle.dispose(), {
    play() {
      if (disposed || playing) return;
      playing = true;
      if (!holdsShared) {
        acquireShared();
        holdsShared = true;
      }
      if (!stage) stage = new Stage(look, id, reduced);
      else stage.restart();
      active.add(runner);
      startTicker();
    },
    pause() {
      if (!playing) return;
      playing = false;
      active.delete(runner);
      // free the scene; the poster stands in until the next play()
      stage?.dispose();
      stage = null;
      if (holdsShared) {
        releaseShared();
        holdsShared = false;
      }
      drawPoster();
    },
    dispose() {
      if (disposed) return;
      handle.pause();
      disposed = true;
      io?.disconnect();
      ro.disconnect();
      canvas.remove();
    },
  }) as VictoryPreviewHandle;
  if (opts.autoplay !== false) handle.play();
  return handle;
}

/**
 * Short non-winner banner ("3rd place", "Defeat", "Draw") shown before the results; no animation on the kart.
 * Resolves after ~1.4 s or on click / Enter / Space.
 */
export function showResultBanner(ui: HTMLElement, title: string, kicker = ''): Promise<void> {
  return new Promise((res) => {
    const el = document.createElement('div');
    el.className = `bk-vic lose${reducedMotion() ? ' rm' : ''}`;
    el.innerHTML = `<div class="bk-vic-band">${kicker ? `<span class="bk-vic-k">${escapeHtml(kicker)}</span>` : ''}<h1 class="bk-vic-h">${escapeHtml(title)}</h1><i class="bk-vic-bar"></i></div>`;
    ui.appendChild(el);
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', end);
      el.remove();
      res();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        end();
      }
    };
    const timer = setTimeout(end, 1500);
    window.addEventListener('keydown', onKey, true);
    setTimeout(() => !done && window.addEventListener('pointerdown', end), 250);
  });
}
