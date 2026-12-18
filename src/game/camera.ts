import * as THREE from 'three';
import type { Kart } from './kart';
import type { CamVolume } from './arena';
import { isTouchDevice, touchForced } from '../ui/touch';

/**
 * Small-screen framing weight: 1 on phones (touch with a short side <= 600 px, or any window <= 520 px tall),
 * 0.5 on touch tablets, 0 on desktop/laptop (desktop framing stays exactly as it was).
 */
function smallScreenWeight(): number {
  if (typeof window === 'undefined') return 0;
  const touch = isTouchDevice() || touchForced();
  const short = Math.min(window.innerWidth, window.innerHeight);
  if (window.innerHeight <= 520 || (touch && short <= 600)) return 1;
  return touch ? 0.5 : 0;
}

/** Player camera preferences (Settings > Camera). */
export interface CameraTuning {
  /** distance multiplier on top of the device framing, 0.8..1.3 */
  dist: number;
  /** field-of-view offset, degrees, -6..+10 */
  fov: number;
  /** screen shake + hit jolt strength, 0..1 */
  shake: number;
}

/** Camera prefs from settings, clamped; missing / bad values keep the stock camera (1, 0, 1). */
export function cameraTuning(s: { camDist?: number; camFov?: number; shake?: number }): CameraTuning {
  const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return { dist: n(s.camDist, 1, 0.8, 1.3), fov: n(s.camFov, 0, -6, 10), shake: n(s.shake, 1, 0, 1) };
}

/**
 * Chase framing for a phone weight `mb` (0 desktop .. 1 phone), speed 0..1, boost, death-cam zoom and the
 * player's camera prefs. Phones (mb=1) sit further back and higher, looking further down the road, so the kart
 * is ~1/5 of the screen height in the lower third; they get a little wider base FOV but less speed widening
 * (the landscape aspect is already very wide). The prefs multiply distance + height and add to the FOV.
 */
export function chaseFraming(mb: number, speedK: number, boosting: boolean, zoom: number, p: CameraTuning) {
  const z = zoom * p.dist;
  return {
    dist: (5.9 + mb * 0.95 + speedK * (0.5 - mb * 0.15) + (boosting ? 0.35 : 0)) * z,
    height: (2.55 + mb * 1.0 + speedK * 0.2) * z,
    fov: 62 + mb * 3 + speedK * (5 - mb * 2) + (boosting ? 4 - mb : 0) + p.fov,
  };
}

/**
 * Smooth chase camera: critically-damped springs for position/look target,
 * speed-based FOV, drift swing, trauma-based shake (trauma² falloff), and
 * collision pull-in so walls/containers don't block the view.
 */
export class ChaseCamera {
  camera: THREE.PerspectiveCamera;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private look = new THREE.Vector3();
  private lookVel = new THREE.Vector3();
  private off = new THREE.Vector3();
  private lookOff = new THREE.Vector3();
  private tmpOff = new THREE.Vector3();
  private tmpLook = new THREE.Vector3();
  private fov = 62;
  private yawLag = 0;
  private trauma = 0;
  private t = 0;
  private first = true;
  /** directional kick (world-space offset spring) + roll, see kick() */
  private kickOff = new THREE.Vector3();
  private kickVel = new THREE.Vector3();
  private kickRoll = 0;
  private kickRollV = 0;
  private fovPunch = 0;
  /** distance multiplier (e.g. zoom out on the death cam) */
  zoom = 1;
  /** kill cam: radians/s the framing orbits around the followed kart (0 = normal chase) */
  orbitRate = 0;
  private orbit = 0;
  /** world anchor the camera frames; glides between karts when the followed kart changes */
  private anchor = new THREE.Vector3();
  private anchorFrom = new THREE.Vector3();
  private anchorK: Kart | null = null;
  private glide = 0;
  private glideDur = 0.9;
  /** roofed sections of the current map (tunnels): the camera stays inside and under the roof */
  volumes: CamVolume[] = [];
  private inVol = 0;
  private volRef: CamVolume | null = null;
  /** phone framing weight (0 desktop .. 1 phone), re-evaluated on resize */
  private mob = 0;
  /** player camera prefs (distance, FOV offset, shake strength); set from Settings when a match starts */
  prefs: CameraTuning = { dist: 1, fov: 0, shake: 1 };

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 700);
    this.mob = smallScreenWeight();
  }

  /** Add screen shake. 0.2 = light bump, 0.5 = hit, 1 = huge explosion close by. */
  shake(amount: number) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /**
   * Directional camera kick: jolt the camera along world-space (dx,dz) — the direction the impact pushes —
   * with a little roll away from it. amount ~0.2 light hit .. 1 huge.
   */
  kick(dx: number, dz: number, amount: number) {
    const l = Math.hypot(dx, dz);
    if (l < 1e-4 || amount <= 0) return;
    const a = Math.min(1, amount);
    this.kickVel.x += (dx / l) * a * 7;
    this.kickVel.z += (dz / l) * a * 7;
    this.kickVel.y -= a * 2;
    // roll: sign from the impact direction relative to the camera's right vector
    const rx = Math.cos(this.yawLag);
    const rz = -Math.sin(this.yawLag);
    this.kickRollV += ((dx * rx + dz * rz) / l) * a * 1.4;
  }

  /** Short FOV widen (boost fire, mini-turbo). */
  punch(deg: number) {
    this.fovPunch = Math.max(this.fovPunch, deg);
  }

  snap() {
    this.first = true;
    this.orbit = 0;
    this.orbitRate = 0;
    this.glide = 0;
  }

  /** Ease from the current framing to the next kart passed to update() over `seconds` (no hard cut). */
  glideNext(seconds = 0.9) {
    this.glideDur = Math.max(0.05, seconds);
    this.anchorK = null;
  }

  update(dt: number, k: Kart) {
    this.t += dt;
    const speedK = Math.min(1, k.speed / 23);
    const boosting = k.boostTime > 0;

    // the camera trails the kart's heading with a little lag; drifting swings it out
    let dyaw = k.yaw - this.yawLag;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    this.yawLag += dyaw * Math.min(1, dt * (k.drifting ? 3.2 : 5.5));
    // kill cam orbit: swing the framing around the followed kart; unwinds smoothly when it stops
    if (this.orbitRate !== 0) this.orbit += this.orbitRate * dt;
    else if (this.orbit !== 0) {
      const o = Math.atan2(Math.sin(this.orbit), Math.cos(this.orbit));
      this.orbit = Math.abs(o) < 1e-3 ? 0 : o - o * Math.min(1, dt * 3);
    }
    const fx = Math.sin(this.yawLag + this.orbit);
    const fz = Math.cos(this.yawLag + this.orbit);
    // anchor: follows the kart exactly, except right after a target change (glide, eased)
    if (k !== this.anchorK) {
      if (!this.first && this.anchorK !== k) {
        this.anchorFrom.copy(this.anchor);
        this.glide = 1;
      }
      this.anchorK = k;
    }
    if (this.glide > 0 && !this.first) {
      this.glide = Math.max(0, this.glide - dt / this.glideDur);
      const u = 1 - this.glide;
      const e = u * u * (3 - 2 * u);
      this.anchor.lerpVectors(this.anchorFrom, k.pos, e);
    } else {
      this.glide = 0;
      this.anchor.copy(k.pos);
    }
    const A = this.anchor;

    // Springs act on the OFFSET from the kart, not on world position: a spring chasing a moving
    // target trails it by ~2v/omega (≈5 m at top speed), which made the kart shrink away when fast.
    // Here the camera rides with the kart and only the framing eases, so distance is stable at any speed.
    // phones (mob=1): further back and higher, looking further down the road, so the kart is ~1/5 of the
    // screen height and sits in the lower third instead of filling half a small screen
    const mb = this.mob;
    const fr = chaseFraming(mb, speedK, boosting, this.zoom, this.prefs);
    const dist = fr.dist;
    const height = fr.height;
    this.tmpOff.set(-fx * dist, height, -fz * dist);
    // while orbiting (kill cam) frame the kart itself rather than the road ahead of it
    const ahead = (3.5 + mb * 2.5 + speedK * (2 + mb)) * (this.orbitRate !== 0 || this.orbit !== 0 ? 0.15 : 1);
    const kf = k.forward();
    this.tmpLook.set(kf.x * ahead, 0.9 + mb * 0.3, kf.y * ahead);

    if (this.first) {
      this.off.copy(this.tmpOff);
      this.lookOff.copy(this.tmpLook);
      this.vel.set(0, 0, 0);
      this.lookVel.set(0, 0, 0);
      this.yawLag = k.yaw;
      this.first = false;
    }
    spring(this.off, this.vel, this.tmpOff, 10, dt);
    spring(this.lookOff, this.lookVel, this.tmpLook, 12, dt);
    this.pos.set(A.x + this.off.x, this.off.y, A.z + this.off.z);
    this.look.set(A.x + this.lookOff.x, this.lookOff.y, A.z + this.lookOff.z);
    this.constrain(k, dt);

    const targetFov = fr.fov;
    this.fov += (targetFov - this.fov) * Math.min(1, dt * 4);
    this.fovPunch = Math.max(0, this.fovPunch - dt * 18);

    // kick springs (underdamped: one clear jolt + a small settle)
    const kv = this.kickVel;
    const ko = this.kickOff;
    kv.x += (-260 * ko.x - 18 * kv.x) * dt;
    kv.y += (-260 * ko.y - 18 * kv.y) * dt;
    kv.z += (-260 * ko.z - 18 * kv.z) * dt;
    ko.addScaledVector(kv, dt);
    this.kickRollV += (-200 * this.kickRoll - 16 * this.kickRollV) * dt;
    this.kickRoll += this.kickRollV * dt;

    // shake (Settings > Screen shake scales the noise and the directional jolts)
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const sh = this.prefs.shake;
    const s = this.trauma * this.trauma * sh;
    const n = (o: number) => Math.sin(this.t * 37 + o) * 0.6 + Math.sin(this.t * 61 + o * 2.3) * 0.4;
    const cam = this.camera;
    cam.position.set(this.pos.x + n(1) * s * 0.35 + ko.x * sh, this.pos.y + n(2) * s * 0.25 + ko.y * sh, this.pos.z + n(3) * s * 0.35 + ko.z * sh);
    cam.lookAt(this.look);
    cam.rotateZ(n(4) * s * 0.06 + (k.drifting ? -k.driftDir * 0.03 : 0) + this.kickRoll * 0.1 * sh);
    // tiny constant rumble at high speed sells velocity
    if (speedK > 0.6) cam.position.y += Math.sin(this.t * 48) * 0.008 * speedK * sh;
    cam.fov = this.fov + this.fovPunch;
    cam.updateProjectionMatrix();
  }

  /** Tunnels: while the kart is inside a roofed section, pull the camera into the corridor and under the roof. */
  private constrain(k: Kart, dt: number) {
    if (!this.volumes.length) return;
    let hit: CamVolume | null = null;
    for (const v of this.volumes)
      if (k.pos.x > v.minX - 0.5 && k.pos.x < v.maxX + 0.5 && k.pos.z > v.minZ - 0.5 && k.pos.z < v.maxZ + 0.5) {
        hit = v;
        break;
      }
    if (hit) this.volRef = hit;
    this.inVol = THREE.MathUtils.clamp(this.inVol + (hit ? 1 : -1) * dt * 5, 0, 1);
    if (this.first) this.inVol = hit ? 1 : 0;
    const v = this.volRef;
    const p = this.pos;
    // a camera under any roof never rises into it (also right after the kart drives out)
    for (const u of this.volumes)
      if (p.x > u.minX - 1 && p.x < u.maxX + 1 && p.z > u.minZ - 1 && p.z < u.maxZ + 1) p.y = Math.min(p.y, u.roofY - 0.7);
    if (!v || this.inVol <= 0) return;
    const m = 0.6;
    const w = this.inVol * this.inVol * (3 - 2 * this.inVol);
    // clamp only across the corridor: along it the camera may trail out of the portal behind the kart
    const alongZ = v.maxZ - v.minZ > v.maxX - v.minX;
    const cx = alongZ ? THREE.MathUtils.clamp(p.x, v.minX + m, v.maxX - m) : p.x;
    const cz = alongZ ? p.z : THREE.MathUtils.clamp(p.z, v.minZ + m, v.maxZ - m);
    p.x += (cx - p.x) * w;
    p.z += (cz - p.z) * w;
    p.y += (Math.min(p.y, v.roofY - 0.7) - p.y) * w;
    this.look.y = Math.min(this.look.y, v.roofY - 1);
  }

  resize(aspect: number) {
    this.mob = smallScreenWeight(); // the springs ease the framing over when this changes (rotation, toolbar)
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}

const AXES = ['x', 'y', 'z'] as const;

/** Critically damped spring step (omega = stiffness). */
function spring(x: THREE.Vector3, v: THREE.Vector3, target: THREE.Vector3, omega: number, dt: number) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const det = 1 / (f + hhoo);
  for (const a of AXES) {
    const detX = f * x[a] + dt * v[a] + hhoo * target[a];
    const detV = v[a] + hoo * (target[a] - x[a]);
    x[a] = detX * det;
    v[a] = detV * det;
  }
}
