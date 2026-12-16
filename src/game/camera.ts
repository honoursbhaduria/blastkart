import * as THREE from 'three';
import type { Kart } from './kart';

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

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 700);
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
  }

  update(dt: number, k: Kart) {
    this.t += dt;
    const speedK = Math.min(1, k.speed / 23);
    const boosting = k.boostTime > 0;

    // the camera trails the kart's heading with a little lag; drifting swings it out
    let dyaw = k.yaw - this.yawLag;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    this.yawLag += dyaw * Math.min(1, dt * (k.drifting ? 3.2 : 5.5));
    const fx = Math.sin(this.yawLag);
    const fz = Math.cos(this.yawLag);

    // Springs act on the OFFSET from the kart, not on world position: a spring chasing a moving
    // target trails it by ~2v/omega (≈5 m at top speed), which made the kart shrink away when fast.
    // Here the camera rides with the kart and only the framing eases, so distance is stable at any speed.
    const dist = (5.9 + speedK * 0.5 + (boosting ? 0.35 : 0)) * this.zoom;
    const height = (2.55 + speedK * 0.2) * this.zoom;
    this.tmpOff.set(-fx * dist, height, -fz * dist);
    const ahead = 3.5 + speedK * 2;
    const kf = k.forward();
    this.tmpLook.set(kf.x * ahead, 0.9, kf.y * ahead);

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
    this.pos.set(k.pos.x + this.off.x, this.off.y, k.pos.z + this.off.z);
    this.look.set(k.pos.x + this.lookOff.x, this.lookOff.y, k.pos.z + this.lookOff.z);

    const targetFov = 62 + speedK * 5 + (boosting ? 4 : 0);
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

    // shake
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    const n = (o: number) => Math.sin(this.t * 37 + o) * 0.6 + Math.sin(this.t * 61 + o * 2.3) * 0.4;
    const cam = this.camera;
    cam.position.set(this.pos.x + n(1) * s * 0.35 + ko.x, this.pos.y + n(2) * s * 0.25 + ko.y, this.pos.z + n(3) * s * 0.35 + ko.z);
    cam.lookAt(this.look);
    cam.rotateZ(n(4) * s * 0.06 + (k.drifting ? -k.driftDir * 0.03 : 0) + this.kickRoll * 0.1);
    // tiny constant rumble at high speed sells velocity
    if (speedK > 0.6) cam.position.y += Math.sin(this.t * 48) * 0.008 * speedK;
    cam.fov = this.fov + this.fovPunch;
    cam.updateProjectionMatrix();
  }

  resize(aspect: number) {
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
