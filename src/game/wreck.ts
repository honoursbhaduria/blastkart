import * as THREE from 'three';
import type { Kart } from './kart';
import type { FX, EmitOpts } from './fx';
import type { KartFeel } from './feel';

/**
 * Kart wrecks: when a kart is knocked out its real mesh is launched into a tumbling, burning husk for a
 * moment instead of blinking out, and a few pooled debris pieces (wheels, wing, body panels in the kart's
 * own colours) fly off and bounce. Purely local visuals: works the same for local, bot and online karts.
 *
 * - heavy wrecks (the local player, or kills close to the camera) get more debris, a cook-off blast and a
 *   longer burn; light wrecks are the cheap version for everyone else.
 * - all meshes/materials are created once and reused; nothing is allocated per frame.
 * - the kart mesh is handed back (rotation reset, wheels restored) the moment the kart is alive again,
 *   or hidden when the burn ends, whichever comes first.
 */

const G = 22;
const PIVOT = 0.42; // tumble about the chassis centre, not the ground origin
const HEAVY_LIFE = 2.55; // < respawn time (3 s), so the husk is gone before the drop-in
const LIGHT_LIFE = 1.7;
const DROP_T = 0.24; // respawn drop-in fall time
const DROP_H = 2.2;
const SHIMMER_T = 0.8;

interface Wreck {
  k: Kart;
  on: boolean;
  t: number;
  life: number;
  heavy: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number; roll: number;
  wy: number; wp: number; wr: number;
  restPitch: number; restRoll: number;
  bounces: number;
  fireAcc: number;
  smokeAcc: number;
  cookOff: number;
  hidWheels: THREE.Object3D[];
}

type Kind = 0 | 1 | 2; // wheel, panel, wing
interface Piece {
  kind: Kind;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  on: boolean;
  t: number;
  life: number;
  r: number; // resting half-height
  vx: number; vy: number; vz: number;
  ax: number; ay: number; az: number; // spin axis * rate
  rest: boolean;
}

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _v = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _c = new THREE.Color();
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class WreckSystem {
  private wrecks = new Map<Kart, Wreck>();
  /** wreck system clock (s) and when each kart's last wreck started */
  private clock = 0;
  private started = new Map<Kart, number>();
  /** respawn drop-ins: kart -> seconds since the drop started */
  private drops = new Map<Kart, { t: number; heavy: boolean; acc: number; landed: boolean }>();
  private dropSpare: { t: number; heavy: boolean; acc: number; landed: boolean }[] = [];
  private shimmerA = new THREE.Color(0x9fe8ff).multiplyScalar(3);
  private shimmerB = new THREE.Color(0x3cc4f0).multiplyScalar(0.4);
  private spare: Wreck[] = [];
  private pieces: Piece[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private tyreMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9, metalness: 0 });
  private root = new THREE.Group();
  private emit: EmitOpts = { x: 0, y: 0, z: 0, life: 1, size0: 1, size1: 1, c0: new THREE.Color(), c1: new THREE.Color() };
  private emberA = new THREE.Color(0xff9a3a).multiplyScalar(4);
  private emberB = new THREE.Color(0xff3c10).multiplyScalar(0.6);
  private smokeA = new THREE.Color(0x1d1a18);
  private smokeB = new THREE.Color(0x3a3634);
  /** reduced motion: fewer, shorter-lived pieces, no cook-off */
  calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private scene: THREE.Scene, private fx: FX, private feel: KartFeel) {
    this.root.name = 'wrecks';
    scene.add(this.root);
    const wheelGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.22, 14).rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.24, 10).rotateZ(Math.PI / 2);
    const panelGeo = new THREE.BoxGeometry(0.62, 0.06, 0.48);
    const wingGeo = new THREE.BoxGeometry(1.05, 0.05, 0.26);
    this.geos.push(wheelGeo, hubGeo, panelGeo, wingGeo);
    const add = (kind: Kind, n: number) => {
      for (let i = 0; i < n; i++) {
        const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: kind === 0 ? 0.35 : 0.45, metalness: kind === 0 ? 0.8 : 0.25 });
        let mesh: THREE.Mesh;
        if (kind === 0) {
          mesh = new THREE.Mesh(wheelGeo, this.tyreMat);
          const hub = new THREE.Mesh(hubGeo, mat);
          hub.castShadow = false;
          mesh.add(hub);
        } else mesh = new THREE.Mesh(kind === 1 ? panelGeo : wingGeo, mat);
        mesh.castShadow = true;
        mesh.visible = false;
        mesh.matrixAutoUpdate = true;
        this.root.add(mesh);
        this.pieces.push({ kind, mesh, mat, on: false, t: 0, life: 1, r: kind === 0 ? 0.27 : 0.04, vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0, rest: false });
      }
    };
    add(0, 12);
    add(1, 12);
    add(2, 6);
  }

  /** a wreck for `k` started within the last `s` seconds (still burning or not) */
  startedWithin(k: Kart, s: number) {
    const t = this.started.get(k);
    return t !== undefined && this.clock - t < s;
  }

  isWrecked(k: Kart) {
    return this.wrecks.get(k)?.on ?? false;
  }

  /**
   * Blow kart `k` apart. dirX/dirZ: push direction (attacker -> victim), heavy: full version.
   * Safe to call for a kart that is already wrecked (ignored).
   */
  start(k: Kart, dirX: number, dirZ: number, heavy: boolean) {
    if (this.wrecks.get(k)?.on) return;
    this.started.set(k, this.clock);
    const w = this.spare.pop() ?? ({ hidWheels: [] as THREE.Object3D[] } as Wreck);
    const dl = Math.hypot(dirX, dirZ) || 1;
    const dx = dirX / dl;
    const dz = dirZ / dl;
    const calm = this.calm;
    w.k = k;
    w.on = true;
    w.t = 0;
    w.heavy = heavy;
    w.life = calm ? 1.4 : heavy ? HEAVY_LIFE : LIGHT_LIFE;
    w.x = k.pos.x;
    w.y = 0;
    w.z = k.pos.z;
    const push = calm ? 1 : heavy ? rand(2.6, 3.6) : rand(1.8, 2.8);
    w.vx = dx * push;
    w.vz = dz * push;
    w.vy = calm ? 3 : heavy ? rand(7.2, 8.2) : rand(5.5, 6.5);
    w.yaw = k.yaw;
    w.pitch = 0;
    w.roll = 0;
    // spin: roll away from the hit, plus a little pitch and yaw
    const side = Math.sign(dx * Math.cos(k.yaw) - dz * Math.sin(k.yaw)) || 1;
    w.wr = calm ? 1.5 * side : side * rand(6.5, 8.5);
    w.wp = calm ? 0 : rand(-3.5, 3.5);
    w.wy = calm ? 0 : rand(-2.5, 2.5);
    w.restRoll = side * rand(0.18, 0.32);
    w.restPitch = rand(-0.12, 0.12);
    w.bounces = 0;
    w.fireAcc = 0;
    w.smokeAcc = 0;
    w.cookOff = heavy && !calm ? 0.32 : -1;
    // two wheels come off (one side): hide the real ones, throw pooled copies
    w.hidWheels.length = 0;
    const wheels = k.mesh.wheels as THREE.Object3D[];
    const look = k.mesh.look as { paint?: string; accent?: string };
    const paint = look.paint ?? '#cfd3d8';
    const accent = look.accent ?? paint;
    const nW = calm ? 1 : 2;
    const sideIdx = Math.random() < 0.5 ? 0 : 1; // order FR, FL, RR, RL
    for (let i = 0; i < nW && i < 2; i++) {
      const wh = wheels[sideIdx + i * 2];
      if (!wh || !wh.visible) continue;
      wh.visible = false;
      w.hidWheels.push(wh);
      wh.getWorldPosition(_v);
      this.throw(0, _v.x, Math.max(0.3, _v.y), _v.z, dx, dz, heavy, accent);
    }
    // body panels + wing in the kart's own paint
    const nPanels = calm ? 1 : heavy ? 2 : 1;
    for (let i = 0; i < nPanels; i++) this.throw(1, k.pos.x, 0.7, k.pos.z, dx, dz, heavy, i === 0 ? paint : accent);
    if (!calm && heavy) this.throw(2, k.pos.x, 0.9, k.pos.z, dx, dz, heavy, accent);
    k.mesh.root.visible = true;
    this.wrecks.set(k, w);
    this.pose(w);
    this.feel.scorchAt(k.pos, heavy ? 1.35 : 1.05);
  }

  private throw(kind: Kind, x: number, y: number, z: number, dx: number, dz: number, heavy: boolean, color: string) {
    let p: Piece | null = null;
    let oldest: Piece | null = null;
    for (const q of this.pieces) {
      if (q.kind !== kind) continue;
      if (!q.on) {
        p = q;
        break;
      }
      if (!oldest || q.t / q.life > oldest.t / oldest.life) oldest = q;
    }
    p = p ?? oldest;
    if (!p) return;
    p.on = true;
    p.rest = false;
    p.t = 0;
    p.life = this.calm ? 1.6 : heavy ? rand(3.2, 4) : rand(2, 2.6);
    p.mat.color.set(color);
    // scorched: darken toward soot
    p.mat.color.lerp(_c.setRGB(0.04, 0.035, 0.03), kind === 0 ? 0.15 : 0.35);
    const a = Math.atan2(dz, dx) + rand(-1.4, 1.4);
    const sp = this.calm ? 2.5 : heavy ? rand(5, 9) : rand(4, 7);
    p.vx = Math.cos(a) * sp;
    p.vz = Math.sin(a) * sp;
    p.vy = this.calm ? 3 : rand(6, kind === 2 ? 12 : 10);
    const spin = this.calm ? 3 : rand(8, 16);
    _axis.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(spin);
    p.ax = _axis.x;
    p.ay = _axis.y;
    p.az = _axis.z;
    p.mesh.position.set(x, y, z);
    p.mesh.quaternion.identity();
    p.mesh.scale.setScalar(1);
    p.mesh.visible = true;
  }

  /**
   * Respawn drop-in: the kart falls the last couple of metres onto its spawn with a short shield shimmer
   * (visual offset only; physics position is untouched). heavy = the local player (denser shimmer).
   */
  dropIn(k: Kart, heavy: boolean) {
    this.release(k);
    const d = this.drops.get(k) ?? this.dropSpare.pop() ?? { t: 0, heavy, acc: 0, landed: false };
    d.t = 0;
    d.heavy = heavy;
    d.acc = 0;
    d.landed = this.calm;
    this.drops.set(k, d);
  }

  private stepDrops(dt: number) {
    const e = this.emit;
    for (const [k, d] of this.drops) {
      if (!k.alive || this.wrecks.has(k)) {
        this.drops.delete(k);
        this.dropSpare.push(d);
        continue;
      }
      d.t += dt;
      const r = k.mesh.root;
      if (!this.calm && d.t < DROP_T) {
        const u = d.t / DROP_T;
        r.position.y += (1 - u) * (1 - u) * DROP_H;
      } else if (!d.landed) {
        d.landed = true;
        _v.set(k.pos.x, 0.05, k.pos.z);
        this.fx.ring(_v, 0.4, 3.2, 0.35, 0x8fe2ff, 1.6);
        this.fx.sparks(_v.setY(0.3), 10, 6, this.shimmerA);
      }
      // shield shimmer: a few cool sparks climbing the kart's silhouette
      d.acc += dt;
      const step = d.heavy ? 0.035 : 0.08;
      while (d.acc >= step) {
        d.acc -= step;
        const a = Math.random() * Math.PI * 2;
        const rr = 0.9 + Math.random() * 0.35;
        e.x = r.position.x + Math.cos(a) * rr;
        e.y = r.position.y + 0.15 + Math.random() * 0.9;
        e.z = r.position.z + Math.sin(a) * rr;
        e.vx = 0;
        e.vy = rand(1.2, 2.4);
        e.vz = 0;
        e.life = rand(0.25, 0.45);
        e.size0 = 0.16;
        e.size1 = 0.03;
        e.c0.copy(this.shimmerA);
        e.c1.copy(this.shimmerB);
        e.alpha = 0.9;
        e.drag = 0.5;
        e.grav = 0;
        e.spin = 0;
        e.fadeIn = 0;
        this.fx.emitGlow(e);
      }
      if (d.t >= SHIMMER_T) {
        this.drops.delete(k);
        this.dropSpare.push(d);
      }
    }
  }

  /**
   * Belt and braces for a kart that is alive again: upright root, every wheel shown, mesh visible. Safe to call any
   * time on a kart that is not wrecked (it only touches what a wreck changes).
   */
  restoreMesh(k: Kart) {
    if (this.wrecks.get(k)?.on) return;
    const r = k.mesh.root;
    r.rotation.set(0, k.yaw, 0);
    for (const wh of k.mesh.wheels as THREE.Object3D[]) wh.visible = true;
    r.visible = k.alive;
  }

  /** A kart left the match: drop its wreck / drop-in (no sparks or burn where it was). */
  forget(k: Kart) {
    const w = this.wrecks.get(k);
    if (w?.on) this.finish(w);
    const d = this.drops.get(k);
    if (d) {
      this.drops.delete(k);
      this.dropSpare.push(d);
    }
    this.started.delete(k);
  }

  /** Hand the kart mesh back (alive again, or burn finished). */
  release(k: Kart) {
    const w = this.wrecks.get(k);
    if (!w || !w.on) return;
    this.finish(w);
  }

  private finish(w: Wreck) {
    const k = w.k;
    w.on = false;
    for (const wh of w.hidWheels) wh.visible = true;
    w.hidWheels.length = 0;
    const r = k.mesh.root;
    r.rotation.set(0, k.yaw, 0);
    if (k.alive) k.applyVisuals();
    else {
      r.visible = false;
      // final puff where the husk was
      if (!this.calm) this.fx.explosion(_v.set(w.x, 0.5, w.z), 0.35);
    }
    this.wrecks.delete(k);
    this.spare.push(w);
  }

  update(dt: number) {
    this.clock += dt;
    for (const w of this.wrecks.values()) {
      if (w.k.alive) {
        this.finish(w);
        continue;
      }
      w.t += dt;
      if (w.t >= w.life) {
        this.finish(w);
        continue;
      }
      this.step(w, dt);
      this.pose(w);
      this.burn(w, dt);
    }
    for (const p of this.pieces) if (p.on) this.stepPiece(p, dt);
    if (this.drops.size) this.stepDrops(dt);
  }

  private step(w: Wreck, dt: number) {
    if (w.bounces < 3) {
      w.vy -= G * dt;
      w.x += w.vx * dt;
      w.y += w.vy * dt;
      w.z += w.vz * dt;
      w.roll += w.wr * dt;
      w.pitch += w.wp * dt;
      w.yaw += w.wy * dt;
      if (w.y <= 0 && w.vy < 0) {
        w.y = 0;
        w.bounces++;
        w.vy = -w.vy * (w.bounces === 1 ? 0.38 : 0.22);
        w.vx *= 0.45;
        w.vz *= 0.45;
        w.wr *= 0.4;
        w.wp *= 0.4;
        w.wy *= 0.5;
        if (w.vy < 1.2) w.bounces = 3;
        // ground hit: dust + sparks, lighter each time
        if (!this.calm) this.fx.sparks(_v.set(w.x, 0.3, w.z), w.bounces === 1 ? 14 : 6, 7);
      }
    } else {
      // settle: ease the tumble angles to the nearest upright-ish slump (keep whole turns)
      const k = Math.min(1, dt * 7);
      const tr = Math.round(w.roll / (Math.PI * 2)) * Math.PI * 2 + w.restRoll;
      const tp = Math.round(w.pitch / (Math.PI * 2)) * Math.PI * 2 + w.restPitch;
      w.roll += (tr - w.roll) * k;
      w.pitch += (tp - w.pitch) * k;
      w.y += (-0.12 - w.y) * k; // sits low on its missing wheels
      w.vx *= Math.max(0, 1 - dt * 6);
      w.vz *= Math.max(0, 1 - dt * 6);
      w.x += w.vx * dt;
      w.z += w.vz * dt;
    }
  }

  private pose(w: Wreck) {
    const r = w.k.mesh.root;
    _e.set(w.pitch, w.yaw, -w.roll, 'YXZ');
    _q.setFromEuler(_e);
    r.quaternion.copy(_q);
    // rotate about the chassis centre: p = base + c - R*c
    _v.set(0, PIVOT, 0).applyQuaternion(_q);
    r.position.set(w.x - _v.x, w.y + PIVOT - _v.y, w.z - _v.z);
    r.visible = true;
  }

  private burn(w: Wreck, dt: number) {
    if (this.calm && w.t > 0.6) return;
    const e = this.emit;
    const fade = 1 - Math.max(0, (w.t - (w.life - 0.6)) / 0.6); // fire dies down at the end
    if (w.cookOff > 0) {
      w.cookOff -= dt;
      if (w.cookOff <= 0) {
        // fuel cell cook-off: a second, smaller blast as the husk lands
        this.fx.explosion(_v.set(w.x, Math.max(0.6, w.y + 0.6), w.z), 0.7);
        this.fx.flash(_v, 60, 0.25, 0xff7a2a);
      }
    }
    w.fireAcc += dt;
    const fireStep = w.heavy ? 0.07 : 0.13;
    while (w.fireAcc >= fireStep) {
      w.fireAcc -= fireStep;
      if (fade > 0.25) this.fx.flames(_v.set(w.x, 0, w.z), w.heavy ? 0.75 : 0.55);
      // embers
      e.x = w.x + rand(-0.4, 0.4);
      e.y = w.y + 0.7;
      e.z = w.z + rand(-0.4, 0.4);
      e.vx = rand(-1, 1);
      e.vy = rand(2.5, 5);
      e.vz = rand(-1, 1);
      e.life = rand(0.6, 1.2);
      e.size0 = 0.14;
      e.size1 = 0.04;
      e.c0.copy(this.emberA);
      e.c1.copy(this.emberB);
      e.alpha = 1;
      e.drag = 1.5;
      e.grav = -2;
      e.spin = 0;
      e.fadeIn = 0;
      this.fx.emitGlow(e);
    }
    // black smoke column off the husk
    w.smokeAcc += dt;
    const smokeStep = w.heavy ? 0.05 : 0.1;
    while (w.smokeAcc >= smokeStep) {
      w.smokeAcc -= smokeStep;
      e.x = w.x + rand(-0.3, 0.3);
      e.y = w.y + 1.1;
      e.z = w.z + rand(-0.3, 0.3);
      e.vx = rand(-0.4, 0.4);
      e.vy = rand(2.4, 3.6);
      e.vz = rand(-0.4, 0.4);
      e.life = rand(1.6, 2.4);
      e.size0 = 0.9;
      e.size1 = w.heavy ? 4.2 : 3.2;
      e.c0.copy(this.smokeA);
      e.c1.copy(this.smokeB);
      e.alpha = 0.55 * fade + 0.15;
      e.drag = 0.6;
      e.grav = 0.2;
      e.spin = rand(-0.6, 0.6);
      e.fadeIn = 0.12;
      this.fx.emitSmoke(e);
    }
  }

  private stepPiece(p: Piece, dt: number) {
    p.t += dt;
    const m = p.mesh;
    if (p.t >= p.life) {
      p.on = false;
      m.visible = false;
      return;
    }
    if (!p.rest) {
      p.vy -= G * dt;
      m.position.x += p.vx * dt;
      m.position.y += p.vy * dt;
      m.position.z += p.vz * dt;
      const rate = Math.hypot(p.ax, p.ay, p.az);
      if (rate > 1e-3) {
        _axis.set(p.ax / rate, p.ay / rate, p.az / rate);
        _q2.setFromAxisAngle(_axis, rate * dt);
        m.quaternion.premultiply(_q2);
      }
      if (m.position.y <= p.r && p.vy < 0) {
        m.position.y = p.r;
        p.vy = -p.vy * 0.36;
        p.vx *= 0.6;
        p.vz *= 0.6;
        p.ax *= 0.55;
        p.ay *= 0.55;
        p.az *= 0.55;
        if (p.vy < 1) {
          p.rest = true;
          // lie flat-ish: panels/wings drop onto their face, wheels onto their side
          m.quaternion.setFromEuler(_e.set(p.kind === 0 ? 0 : 0, Math.random() * Math.PI * 2, p.kind === 0 ? Math.PI / 2 : 0, 'YXZ'));
          m.position.y = p.kind === 0 ? 0.11 : 0.03;
        }
      }
    } else {
      // slide to a stop
      const f = Math.max(0, 1 - dt * 5);
      p.vx *= f;
      p.vz *= f;
      m.position.x += p.vx * dt;
      m.position.z += p.vz * dt;
    }
    // last 0.5 s: sink into the ground
    const left = p.life - p.t;
    if (left < 0.5) m.position.y -= dt * 0.6;
  }

  /** Drop every wreck and piece (new round / teardown). */
  clear() {
    for (const w of [...this.wrecks.values()]) this.finish(w);
    this.drops.clear();
    for (const p of this.pieces) {
      p.on = false;
      p.mesh.visible = false;
    }
  }

  dispose() {
    this.clear();
    this.scene.remove(this.root);
    for (const g of this.geos) g.dispose();
    for (const p of this.pieces) p.mat.dispose();
    this.tyreMat.dispose();
    this.pieces.length = 0;
  }
}
