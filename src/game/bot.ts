import * as THREE from 'three';
import type { Kart } from './kart';
import { KART_RADIUS } from './kart';
import type { Arena } from './arena';
import type { Controls } from '../input';
import type { ItemId } from './items';

export interface BotWorld {
  karts: Kart[];
  pickups: { pos: THREE.Vector3; active: boolean }[];
  arena: Arena;
}

type BotState = 'seek' | 'hunt' | 'wander' | 'reverse';

interface DiffSpec {
  reaction: number; // s before acting on a fire / target decision
  aimErr: number; // radians of aim wobble
  coneMul: number; // >1 = sloppier fire cone
  rangeMul: number;
  drift: number; // chance per sharp turn to use drift
  plan: number; // s between high level re-plans
  pulseR: number;
}

const DIFF: DiffSpec[] = [
  { reaction: 0.55, aimErr: 0.17, coneMul: 1.7, rangeMul: 0.8, drift: 0.15, plan: 1.4, pulseR: 6 },
  { reaction: 0.3, aimErr: 0.08, coneMul: 1.25, rangeMul: 0.95, drift: 0.4, plan: 0.9, pulseR: 7.5 },
  { reaction: 0.12, aimErr: 0.025, coneMul: 1.0, rangeMul: 1.0, drift: 0.7, plan: 0.5, pulseR: 8 },
];

const DEG = Math.PI / 180;
/** Candidate heading offsets (relative to the goal direction) used by the feeler search. */
const OFFSETS = [0, 12, -12, 25, -25, 40, -40, 60, -60, 85, -85, 115, -115, 150, -150, 180].map((d) => d * DEG);

const wrap = (a: number) => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};
const yawTo = (dx: number, dz: number) => Math.atan2(dx, dz);

/** Distance along a ray (origin x,z; unit dir dx,dz) until it hits an obstacle inflated by `pad`, or the walls. */
export function rayClearance(arena: Arena, x: number, z: number, dx: number, dz: number, max: number, pad: number) {
  let t = max;
  const lim = arena.half - pad;
  // walls (inside a square, so the exit distance)
  if (dx > 1e-6) t = Math.min(t, (lim - x) / dx);
  else if (dx < -1e-6) t = Math.min(t, (-lim - x) / dx);
  if (dz > 1e-6) t = Math.min(t, (lim - z) / dz);
  else if (dz < -1e-6) t = Math.min(t, (-lim - z) / dz);
  t = Math.max(0, t);
  for (const b of arena.boxes) {
    const minX = b.minX - pad, maxX = b.maxX + pad, minZ = b.minZ - pad, maxZ = b.maxZ + pad;
    // already inside the padded box: blocked only if heading into its nearest face
    if (x > minX && x < maxX && z > minZ && z < maxZ) {
      const pen = [x - minX, maxX - x, z - minZ, maxZ - z];
      const nx = [1, -1, 0, 0], nz = [0, 0, 1, -1]; // inward normals
      for (let i = 0; i < 4; i++) {
        if (pen[i] > Math.min(...pen) + 0.6) continue; // only the nearest face(s)
        const into = dx * nx[i] + dz * nz[i];
        if (into <= 0.08) continue;
        const g = i === 0 ? b.minX - x : i === 1 ? x - b.maxX : i === 2 ? b.minZ - z : z - b.maxZ;
        t = Math.min(t, Math.max(0, g - KART_RADIUS) / into);
      }
      continue;
    }
    let t0 = 0, t1 = t;
    if (Math.abs(dx) < 1e-9) {
      if (x <= minX || x >= maxX) continue;
    } else {
      let a = (minX - x) / dx, c = (maxX - x) / dx;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, c);
      if (t0 > t1) continue;
    }
    if (Math.abs(dz) < 1e-9) {
      if (z <= minZ || z >= maxZ) continue;
    } else {
      let a = (minZ - z) / dz, c = (maxZ - z) / dz;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, c);
      if (t0 > t1) continue;
    }
    t = Math.min(t, t0);
  }
  return t;
}

function pointFree(arena: Arena, x: number, z: number, pad: number) {
  if (Math.abs(x) > arena.half - pad || Math.abs(z) > arena.half - pad) return false;
  for (const b of arena.boxes) {
    if (x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad) return false;
  }
  return true;
}

/** Line of sight between two points (unpadded boxes). */
function lineOfSight(arena: Arena, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const d = Math.hypot(dx, dz);
  if (d < 1e-3) return true;
  return rayClearance(arena, ax, az, dx / d, dz / d, d, 0.2) >= d - 0.3;
}

/**
 * AI driver for one kart. Call think() once per frame; feed the returned Controls into kart.update()
 * (and the weapon system's fire handling) exactly like a human player's input.
 */
export class BotBrain {
  readonly kart: Kart;
  readonly difficulty: 0 | 1 | 2;
  state: BotState = 'wander';
  target: Kart | null = null;
  /** Debug / tuning stats. */
  stuckCount = 0;
  stalledTime = 0;
  /** Deliberate back-offs from a wall (not counted as stuck). */
  backups = 0;
  /** Debug log of unstick events (position, reason). */
  stuckLog: { t: number; x: number; z: number; why: string; state: string }[] = [];
  private stuckWhy = '';

  private d: DiffSpec;
  private goal = new THREE.Vector2();
  private wanderGoal = new THREE.Vector2();
  private wanderTimer = 0;
  private planTimer = 0;
  private stuckTimer = 0;
  private reverseTimer = 0;
  private reverseSteer = 0;
  private recentStucks: number[] = [];
  private time = 0;
  private progressPos = new THREE.Vector2();
  private progressTimer = 0;
  private fireReady = 0; // how long the fire condition has held
  private holdTimer = 0; // how long we have held the current item
  private lastItem: ItemId | null = null;
  private lastAmmo = 0;
  private aimWobble = 0;
  private aimWobbleT = 0;
  private aggression: number;
  private fireLatch = false;
  private driftActive = false;
  private driftRoll = 0;
  private lastSharp = false;

  constructor(kart: Kart, difficulty: 0 | 1 | 2) {
    this.kart = kart;
    this.difficulty = difficulty;
    this.d = DIFF[difficulty];
    this.aggression = 0.6 + Math.random() * 0.8;
    this.planTimer = Math.random() * this.d.plan;
  }

  think(dt: number, world: BotWorld): Controls {
    const k = this.kart;
    const out: Controls = { throttle: 0, steer: 0, drift: false, fire: false };
    if (!k.alive) {
      this.reset();
      return out;
    }
    this.time += dt;
    if (k.spinTime > 0) {
      this.stuckTimer = 0;
      this.progressTimer = 0;
      return out;
    }
    const arena = world.arena;
    const kx = k.pos.x, kz = k.pos.z;
    const f = k.forward();
    const fwdSpeed = k.vel.dot(f);

    // ---- item bookkeeping
    if (k.item !== this.lastItem || k.ammo > this.lastAmmo) {
      this.holdTimer = 0;
      this.fireReady = 0;
    }
    this.lastItem = k.item;
    this.lastAmmo = k.ammo;
    const hasItem = k.item !== null && k.ammo > 0;
    if (hasItem) this.holdTimer += dt;

    // ---- high level plan (throttled by reaction / plan interval)
    this.planTimer -= dt;
    this.forceWander = Math.max(0, this.forceWander - dt);
    if (this.state === 'seek' && this.goal.distanceTo(new THREE.Vector2(kx, kz)) < 1.5) this.planTimer = 0;
    if (this.target && (!this.target.alive || !world.karts.includes(this.target))) this.target = null;
    if (this.planTimer <= 0 && this.state !== 'reverse') {
      this.planTimer = this.d.plan * (0.7 + Math.random() * 0.6);
      this.plan(world, hasItem);
    }

    // ---- reverse manoeuvre (unsticking)
    if (this.state === 'reverse') {
      this.reverseTimer -= dt;
      out.throttle = -1;
      out.steer = this.reverseSteer;
      // abort early if the way ahead is now clear and we have backed off a bit
      const aheadClear = rayClearance(arena, kx, kz, f.x, f.y, 8, KART_RADIUS + 0.2) > 6;
      if (this.reverseTimer <= 0 || (this.reverseTimer < 0.5 && aheadClear) || rayClearance(arena, kx, kz, -f.x, -f.y, 2, KART_RADIUS) < 0.3 && this.reverseTimer < 0.6) {
        this.state = 'wander';
        this.planTimer = 0;
        this.stuckTimer = 0;
        this.progressTimer = 0;
        this.progressPos.set(kx, kz);
      }
      this.handleFire(dt, world, out, f);
      return out;
    }

    // ---- choose goal point
    let goalYaw: number;
    let goalDist: number;
    const tgt = this.state === 'hunt' ? this.target : null;
    if (tgt) {
      // lead the target a little
      const dist = Math.hypot(tgt.pos.x - kx, tgt.pos.z - kz);
      const lead = Math.min(1.2, dist / 45);
      this.goal.set(tgt.pos.x + tgt.vel.x * lead, tgt.pos.z + tgt.vel.y * lead);
    } else if (this.state === 'seek') {
      // goal already set by plan()
    } else {
      this.wanderTimer -= dt;
      if (this.wanderTimer <= 0 || this.wanderGoal.distanceTo(new THREE.Vector2(kx, kz)) < 6) this.pickWander(arena);
      this.goal.copy(this.wanderGoal);
    }
    {
      let gx = this.goal.x, gz = this.goal.y;
      // walled maps: steer at the farthest visible point of a grid path instead of straight at the goal
      if (arena.nav) {
        const w = this.navPoint(arena, kx, kz, gx, gz, dt);
        if (w) (gx = w.x), (gz = w.z);
      }
      const dx = gx - kx, dz = gz - kz;
      goalDist = Math.hypot(dx, dz);
      goalYaw = yawTo(dx, dz);
    }
    if (tgt) {
      // aim wobble depending on difficulty
      this.aimWobbleT -= dt;
      if (this.aimWobbleT <= 0) {
        this.aimWobbleT = 0.4 + Math.random() * 0.8;
        this.aimWobble = (Math.random() * 2 - 1) * this.d.aimErr;
      }
      goalYaw += this.aimWobble;
    }

    // ---- feeler search: pick the heading closest to the goal that has room to drive
    const speed = Math.max(0, fwdSpeed);
    const look = THREE.MathUtils.clamp(10 + speed * 0.7, 10, 28);
    const need = Math.min(look, Math.max(goalDist, 5));
    const pad = KART_RADIUS + 0.45;
    let bestYaw = goalYaw;
    let bestScore = -Infinity;
    let directClear = 0;
    for (let i = 0; i < OFFSETS.length; i++) {
      const yaw = goalYaw + OFFSETS[i];
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      const c = rayClearance(arena, kx, kz, dx, dz, look, pad);
      if (i === 0) directClear = c;
      const room = Math.min(c, need) / need; // 1 = fully clear up to the goal / look distance
      const turn = Math.abs(wrap(yaw - k.yaw));
      const stick = Math.abs(wrap(yaw - this.lastHeading)) < 0.35 ? 0.35 : 0; // hysteresis
      const score = room * 3 + Math.cos(OFFSETS[i]) * 1.0 - turn * 0.12 + stick - (room < 0.6 ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestYaw = yaw;
      }
    }
    // goal straight ahead and clear -> go straight for it (no dithering)
    if (directClear >= need - 0.1) bestYaw = goalYaw;
    this.lastHeading = bestYaw;

    // three forward feelers (centre / ±28°) nudge us away from nearby walls
    const fl = look * 0.7;
    const cC = rayClearance(arena, kx, kz, f.x, f.y, fl, pad);
    const yl = k.yaw + 28 * DEG, yr = k.yaw - 28 * DEG;
    const cL = rayClearance(arena, kx, kz, Math.sin(yl), Math.cos(yl), fl * 0.8, pad);
    const cR = rayClearance(arena, kx, kz, Math.sin(yr), Math.cos(yr), fl * 0.8, pad);
    let err = wrap(bestYaw - k.yaw);
    const sideBias = (Math.max(0, fl * 0.8 - cR) - Math.max(0, fl * 0.8 - cL)) / (fl * 0.8);
    err += sideBias * 0.5; // more room on the left -> turn left (yaw up)

    // ---- controls
    let steer = THREE.MathUtils.clamp(-err * 2.6, -1, 1);
    const absErr = Math.abs(err);
    // target speed: slow for tight turns (smaller turning circle), when the turn arc is blocked,
    // and when the way ahead is short
    let vT = 40;
    if (absErr > 1.3) vT = 9;
    else if (absErr > 0.7) vT = 15;
    if (absErr > 0.5) {
      const side = Math.sign(err); // + = turning left (yaw up)
      const ya = k.yaw + side * 55 * DEG;
      const arcR = Math.max(4, speed / 2);
      if (rayClearance(arena, kx, kz, Math.sin(ya), Math.cos(ya), arcR * 1.5, pad) < arcR * 1.2) vT = Math.min(vT, 7);
    }
    vT = Math.min(vT, 3 + Math.sqrt(2 * 28 * Math.max(0, cC - 1.5)));
    if (this.state === 'seek' && goalDist < 8 && absErr > 0.9) vT = Math.min(vT, 7);
    if (tgt && goalDist < 5) vT = Math.min(vT, 14);
    let throttle = speed > vT + 3 ? -1 : speed > vT ? 0 : 1;

    // drift on sharp turns at speed
    const sharp = absErr > 0.75 && speed > 15;
    if (sharp && !this.lastSharp) this.driftRoll = Math.random();
    this.lastSharp = sharp;
    if (sharp && this.driftRoll < this.d.drift && cC > 6) this.driftActive = true;
    if (this.driftActive && (absErr < 0.25 || speed < 8 || cC < 4)) this.driftActive = false;
    if (this.driftActive) {
      throttle = 1;
      steer = Math.sign(steer || 1);
    }

    out.throttle = throttle;
    out.steer = steer;
    out.drift = this.driftActive;

    // ---- stuck detection: barely moving while throttling, or no progress for a while
    if (throttle > 0.3 && Math.abs(fwdSpeed) < 1.2) this.stuckTimer += dt;
    else this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    this.progressTimer += dt;
    if (this.progressTimer > 2.5) {
      const moved = this.progressPos.distanceTo(new THREE.Vector2(kx, kz));
      if (moved < 3.5 && throttle > 0) {
        this.stuckTimer = 99;
        this.stuckWhy = 'noprogress';
      }
      this.progressPos.set(kx, kz);
      this.progressTimer = 0;
    }
    if (Math.abs(fwdSpeed) < 2) this.stalledTime += dt;
    // nose against an obstacle and needing to turn: back off right away instead of grinding
    if (cC < 1.2 && speed < 3 && absErr > 0.6 && this.stuckTimer < 0.8) {
      this.backups++;
      this.beginReverse(arena, goalYaw, false);
      this.handleFire(dt, world, out, f);
      return out;
    }
    // orbit lock: chasing a target that sits inside our turning circle makes two karts circle each other
    // forever (net displacement ~0, nose never comes round, no shot). Detect a full loop with little
    // progress and back straight off to open the angle.
    this.orbitYaw += k.yawRate * dt;
    this.orbitTime += dt;
    if (this.orbitTime > 3.5) {
      const moved = Math.hypot(kx - this.orbitX, kz - this.orbitZ);
      const looped = Math.abs(this.orbitYaw) > Math.PI * 1.6 && moved < 6;
      this.orbitYaw = 0;
      this.orbitTime = 0;
      this.orbitX = kx;
      this.orbitZ = kz;
      if (looped) {
        this.orbits++;
        this.stuckLog.push({ t: this.time, x: kx, z: kz, why: 'orbit', state: this.state });
        if (this.stuckLog.length > 50) this.stuckLog.shift();
        this.beginReverse(arena, goalYaw, false);
        this.reverseSteer = 0; // straight back: grows the gap so the nose can come round
        this.reverseTimer = 0.9;
        this.handleFire(dt, world, out, f);
        return out;
      }
    }
    if (this.stuckTimer > 0.8) {
      this.stuckLog.push({ t: this.time, x: kx, z: kz, why: this.stuckWhy || 'slow', state: this.state + (this.kart.item ?? '') });
      if (this.stuckLog.length > 50) this.stuckLog.shift();
      this.stuckWhy = '';
      this.beginReverse(arena, goalYaw);
    }

    this.handleFire(dt, world, out, f);
    return out;
  }

  private reset() {
    this.state = 'wander';
    this.target = null;
    this.stuckTimer = 0;
    this.reverseTimer = 0;
    this.progressTimer = 0;
    this.fireReady = 0;
    this.driftActive = false;
    this.planTimer = 0;
    this.orbitYaw = 0;
    this.orbitTime = 0;
  }

  private beginReverse(arena: Arena, goalYaw: number, stuck = true) {
    const k = this.kart;
    if (stuck) this.stuckCount++;
    this.recentStucks.push(this.time);
    this.recentStucks = this.recentStucks.filter((t) => this.time - t < 6);
    this.state = 'reverse';
    this.stuckTimer = 0;
    this.driftActive = false;
    this.reverseTimer = 0.8 + Math.random() * 0.4;
    // find the most open direction (biased toward the goal) and swing the nose toward it while reversing
    let best = goalYaw, bestS = -Infinity;
    for (let i = 0; i < 16; i++) {
      const y = (i / 16) * Math.PI * 2;
      const c = rayClearance(arena, k.pos.x, k.pos.z, Math.sin(y), Math.cos(y), 20, KART_RADIUS + 0.4);
      const s = c + Math.cos(wrap(y - goalYaw)) * 4;
      if (s > bestS) {
        bestS = s;
        best = y;
      }
    }
    const e = wrap(best - k.yaw);
    // reversing flips steering: +steer raises yaw while going backwards
    this.reverseSteer = Math.abs(e) < 0.2 ? 0 : Math.sign(e);
    if (this.recentStucks.length >= 3) {
      // repeatedly stuck on this goal: give up on it for a while
      this.reverseTimer = 1.3;
      this.target = null;
      this.pickWander(arena);
      this.state = 'reverse';
      this.recentStucks = [];
      this.forceWander = 3;
    }
  }

  /** cached nav path (arena.nav maps) */
  private navPath: { x: number; z: number }[] | null = null;
  private navGoal = new THREE.Vector2(1e9, 1e9);
  private navAge = 0;
  /** Debug: nav replans. */
  navPlans = 0;
  /** route gate this trip is committed to (arena.routes) */
  private via: { x: number; z: number } | null = null;

  /** Intermediate steering point toward (gx, gz) on maps with a nav grid; null = drive straight at the goal. */
  private navPoint(arena: Arena, kx: number, kz: number, gx: number, gz: number, dt: number) {
    const nav = arena.nav!;
    const d = Math.hypot(gx - kx, gz - kz);
    if (d < 4 || rayClearance(arena, kx, kz, (gx - kx) / d, (gz - kz) / d, d, KART_RADIUS + 0.25) >= d - 0.5) {
      this.navPath = null;
      return null;
    }
    this.navAge += dt;
    const goalMoved = Math.hypot(this.navGoal.x - gx, this.navGoal.y - gz) > 5;
    // long trips on route maps: commit to one of the route gates (tunnel / bridge / lane) for variety
    if (goalMoved && Math.hypot(this.navGoal.x - gx, this.navGoal.y - gz) > 25) {
      this.via = null;
      const routes = arena.routes;
      if (routes && d > 70 && Math.random() < 0.7) {
        const ok = routes.filter((r) => Math.hypot(r.x - kx, r.z - kz) + Math.hypot(gx - r.x, gz - r.z) < d * 1.75 && Math.hypot(r.x - kx, r.z - kz) > 15);
        if (ok.length) this.via = ok[Math.floor(Math.random() * ok.length)];
      }
    }
    if (this.via && Math.hypot(this.via.x - kx, this.via.z - kz) < 9) {
      this.via = null;
      this.navAge = 99;
    }
    if (!this.navPath || this.navAge > 1.2 || goalMoved) {
      const t = this.via ?? { x: gx, z: gz };
      this.navPath = nav.path(kx, kz, t.x, t.z);
      this.navGoal.set(gx, gz);
      this.navAge = 0;
      this.navPlans++;
    }
    const p = this.navPath;
    if (!p || !p.length) return null;
    // drop points already passed (closest point on the path), then look for the farthest visible one
    let near = 0, nd = Infinity;
    for (let i = 0; i < Math.min(p.length, 24); i++) {
      const q = Math.hypot(p[i].x - kx, p[i].z - kz);
      if (q < nd) (nd = q), (near = i);
    }
    if (near > 0) p.splice(0, near);
    if (nd > 9) {
      // knocked off the path: replan next frame
      this.navAge = 99;
    }
    let pick = p[0];
    for (let i = 1; i < Math.min(p.length, 40); i++) {
      const q = p[i];
      const qd = Math.hypot(q.x - kx, q.z - kz);
      if (qd > 45) break;
      if (rayClearance(arena, kx, kz, (q.x - kx) / qd, (q.z - kz) / qd, qd, KART_RADIUS + 0.35) < qd - 0.3) break;
      pick = q;
    }
    return pick;
  }

  private forceWander = 0;
  private lastHeading = 0;
  /** orbit-lock detector (see think) */
  private orbitYaw = 0;
  private orbitTime = 0;
  private orbitX = 0;
  private orbitZ = 0;
  /** Debug: number of orbit locks broken. */
  orbits = 0;

  private pickWander(arena: Arena) {
    const k = this.kart;
    const h = arena.half - 6;
    for (let i = 0; i < 30; i++) {
      const x = (Math.random() * 2 - 1) * h;
      const z = (Math.random() * 2 - 1) * h;
      if (!pointFree(arena, x, z, 3)) continue;
      if (Math.hypot(x - k.pos.x, z - k.pos.z) < 20 && i < 25) continue;
      this.wanderGoal.set(x, z);
      break;
    }
    this.wanderTimer = 6 + Math.random() * 5;
  }

  private plan(world: BotWorld, hasItem: boolean) {
    const k = this.kart;
    if (this.forceWander > 0) {
      this.state = 'wander';
      this.target = null;
      return;
    }
    if (!hasItem) {
      // nearest active pickup (path length roughly, penalise ones without line of sight)
      let best: THREE.Vector3 | null = null;
      let bestD = Infinity;
      for (const p of world.pickups) {
        if (!p.active) continue;
        let d = Math.hypot(p.pos.x - k.pos.x, p.pos.z - k.pos.z);
        if (!lineOfSight(world.arena, k.pos.x, k.pos.z, p.pos.x, p.pos.z)) d *= world.arena.nav ? 2.2 : 1.4; // walled maps: hidden = usually far round
        // avoid pickups a closer kart is already heading to
        d += Math.random() * 6;
        if (d < bestD) {
          bestD = d;
          best = p.pos;
        }
      }
      if (best) {
        this.state = 'seek';
        this.goal.set(best.x, best.z);
      } else {
        if (this.state !== 'wander') this.pickWander(world.arena);
        this.state = 'wander';
      }
      this.target = null;
      return;
    }
    // hunt: prefer near karts, the leader, and whoever we were already chasing
    let leaderScore = -Infinity;
    for (const o of world.karts) if (o !== k && o.alive) leaderScore = Math.max(leaderScore, o.score);
    let best: Kart | null = null;
    let bestS = Infinity;
    for (const o of world.karts) {
      if (o === k || !o.alive) continue;
      let s = Math.hypot(o.pos.x - k.pos.x, o.pos.z - k.pos.z);
      if (o.score === leaderScore && leaderScore > 0) s -= 12 * this.aggression;
      if (o === this.target) s -= 10;
      if (!lineOfSight(world.arena, k.pos.x, k.pos.z, o.pos.x, o.pos.z)) s += 15;
      s += Math.random() * 14;
      if (s < bestS) {
        bestS = s;
        best = o;
      }
    }
    this.target = best;
    this.state = best ? 'hunt' : 'wander';
    if (!best) this.pickWander(world.arena);
  }

  /** Decides whether to press fire for the current item. */
  private handleFire(dt: number, world: BotWorld, out: Controls, f: THREE.Vector2) {
    const k = this.kart;
    if (!k.item || k.ammo <= 0) {
      this.fireReady = 0;
      this.fireLatch = false;
      return;
    }
    const d = this.d;
    let want = false;
    let hold = false;
    const enemies = world.karts.filter((o) => o !== k && o.alive);
    const rel = (o: Kart) => {
      const dx = o.pos.x - k.pos.x, dz = o.pos.z - k.pos.z;
      const dist = Math.hypot(dx, dz);
      const ang = Math.abs(wrap(yawTo(dx, dz) - k.yaw));
      return { dist, ang };
    };
    const inCone = (cone: number, range: number) =>
      enemies.some((o) => {
        const r = rel(o);
        return (
          r.dist < range * d.rangeMul &&
          r.ang < cone * DEG * d.coneMul &&
          lineOfSight(world.arena, k.pos.x, k.pos.z, o.pos.x, o.pos.z)
        );
      });
    const behind = (range: number) =>
      enemies.some((o) => {
        const r = rel(o);
        return r.dist < range && r.ang > 125 * DEG;
      });
    switch (k.item) {
      case 'rocket':
        want = inCone(25, 45);
        break;
      case 'blaster':
        want = inCone(10, 30);
        hold = true;
        break;
      case 'mine':
        want = behind(15) || this.holdTimer > 9;
        break;
      case 'pulse':
        want = enemies.some((o) => rel(o).dist < d.pulseR);
        break;
      case 'shield':
        want = k.shieldTime <= 0 && ((k.hp < 50 && enemies.some((o) => rel(o).dist < 30)) || behind(10) || k.hp < 25);
        break;
      case 'nitro': {
        const t = this.target;
        if (t && this.state === 'hunt') {
          const r = rel(t);
          const clear = rayClearance(world.arena, k.pos.x, k.pos.z, f.x, f.y, 40, KART_RADIUS + 0.3);
          want = r.ang < 12 * DEG * d.coneMul && r.dist > 18 && clear > 30;
        } else {
          want = this.holdTimer > 12 && rayClearance(world.arena, k.pos.x, k.pos.z, f.x, f.y, 40, KART_RADIUS + 0.3) > 35;
        }
        break;
      }
      case 'harpoon':
        // reel karts in from mid range
        want = inCone(8, 32) && !inCone(30, 6);
        break;
      case 'slick':
        want = behind(14) || this.holdTimer > 8;
        break;
      case 'lance':
        // hold to charge while someone is lined up (fires at full); releasing early still fires at medium charge
        want = inCone(6, 60);
        hold = true;
        break;
      case 'mortar':
        want = inCone(35, 45) && enemies.some((o) => rel(o).dist > 10);
        break;
      case 'ram': {
        const t = this.target;
        if (t && this.state === 'hunt') {
          const r = rel(t);
          want = r.ang < 20 * DEG * d.coneMul && r.dist < 24 && k.speed > 10;
        } else want = this.holdTimer > 10;
        break;
      }
      case 'carom':
        // straight shot at someone lined up (bank shots are for humans)
        want = inCone(10, 40);
        break;
      case 'drone':
        // launch-and-forget: anyone in hunting range
        want = enemies.some((o) => rel(o).dist < 50) && this.holdTimer > 0.6;
        break;
      case 'emp':
        // jam a crowd, or a shielded / boosting kart up close
        want = enemies.filter((o) => rel(o).dist < 11).length >= 2 || enemies.some((o) => rel(o).dist < 10 && (o.shieldTime > 0 || o.boostTime > 0 || o.item !== null));
        if (!want && this.holdTimer > 10) want = enemies.some((o) => rel(o).dist < 11);
        break;
      case 'magnet': {
        // grab whoever is holding something juicy in reach (anyone, once it has sat a while)
        const grab = (o: Kart) => {
          const r = rel(o);
          return r.dist < 14 * d.rangeMul && r.ang < 22 * DEG * d.coneMul && lineOfSight(world.arena, k.pos.x, k.pos.z, o.pos.x, o.pos.z);
        };
        want = enemies.some((o) => grab(o) && (o.item !== null || this.holdTimer > 6));
        break;
      }
      default:
        want = this.holdTimer > 4;
    }
    // hard fallback so items never rot in the slot
    if (!want && this.holdTimer > 25) want = true;
    if (want) this.fireReady += dt;
    else this.fireReady = 0;
    const ready = this.fireReady >= d.reaction;
    if (hold) {
      out.fire = ready;
    } else {
      // single press: release between shots so edge-triggered weapons work
      if (ready && !this.fireLatch) {
        out.fire = true;
        this.fireLatch = true;
      } else {
        out.fire = false;
        if (!ready) this.fireLatch = false;
        else if (this.fireLatch && this.fireReady > d.reaction + 0.35) {
          // still ready (e.g. multi-ammo item): re-arm after a short gap
          this.fireLatch = false;
          this.fireReady = d.reaction * 0.5;
        }
      }
    }
  }
}
