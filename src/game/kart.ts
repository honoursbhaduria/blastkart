import * as THREE from 'three';
import type { Box } from './arena';
import type { Controls } from '../input';
import { BODIES } from './cosmetics';
import { IMPORTED_KARTS } from './importedModels';
import { SHOP_BODIES } from './bodies/catalog';

export interface KartLook {
  body: number; // index into BODIES (cosmetics.ts): 0 sprint, 1 brute, 2 dart, 3 bulwark, 4 bounder, 5 comet
  paint: string;
  helmet: string;
  number: number;
  // --- optional cosmetics (ids from src/game/cosmetics.ts); omitted = defaults
  livery?: string; // LIVERIES id (default 'stripes')
  accent?: string; // secondary livery colour (#hex); default = derived dark tone
  finish?: string; // FINISHES id (default 'gloss')
  wheel?: string; // RIMS id (default per body)
  trail?: string; // TRAILS id
  driverSuit?: string; // SUITS id (default 'team')
  helmetDesign?: string; // HELMET_DESIGNS id (default 'stripe')
  visor?: string; // VISORS id (default 'smoke')
  helmetShell?: string; // HELMET_SHELLS id (default 'classic')
  wing?: string; // WINGS id (default 'stock')
  nose?: string; // NOSES id (default 'stock')
  exhaust?: string; // EXHAUSTS id (default 'stock')
  rimColor?: string; // RIM_COLORS id or '#rrggbb' (default: the rim's own colour)
  driverModel?: string; // DRIVER_MODELS id (default 'stock'); imported driver figures
  kartBody?: string; // KART_MODELS id: imported kart body (shop previews); overrides body when set
}

interface BodySpec {
  length: number;
  width: number;
  accel: number;
  maxSpeed: number;
  turn: number;
  grip: number;
  mass: number;
}

/** Global pace: every kart's top speed and acceleration are multiplied by this (user: karts felt too fast). */
export const SPEED_SCALE = 0.88;

export const BODY_SPECS: BodySpec[] = [
  { length: 1.0, width: 1.0, accel: 17.5, maxSpeed: 21.5, turn: 2.5, grip: 9, mass: 1.0 }, // sprint
  { length: 1.05, width: 1.15, accel: 15, maxSpeed: 20, turn: 2.2, grip: 11, mass: 1.4 }, // brute
  { length: 1.12, width: 0.94, accel: 19, maxSpeed: 23, turn: 2.35, grip: 8, mass: 0.85 }, // dart
  { length: 1.02, width: 1.12, accel: 16, maxSpeed: 21, turn: 2.3, grip: 10.5, mass: 1.3 }, // bulwark: planted slab
  { length: 0.98, width: 1.04, accel: 18.5, maxSpeed: 20.5, turn: 2.45, grip: 8.5, mass: 0.95 }, // bounder: punchy, loose buggy
  { length: 1.08, width: 1.02, accel: 16.5, maxSpeed: 22.5, turn: 2.25, grip: 9.5, mass: 1.1 }, // comet: high-speed cruiser
];
// shop kart bodies (bodies/catalog.ts) bring their own stat lines, in BODIES order
for (const b of SHOP_BODIES) BODY_SPECS.push({ ...b.spec });
// imported kart models reuse their base body's handling (physics stays procedural)
for (const b of BODIES.slice(BODY_SPECS.length)) {
  const base = BODY_SPECS[BODIES.findIndex((x) => x.id === IMPORTED_KARTS.find((k) => k.id === b.imported)?.baseBody)] ?? BODY_SPECS[0];
  BODY_SPECS.push({ ...base });
}

export const KART_RADIUS = 1.05;

/** Driving-feel tuning (see FEEL-TUNING.md). Physics values first, then visual-only ones. */
export const KART_TUNING = {
  /** launch bonus on top of the base accel curve; fades to 0 at terminal speed so top speed is unchanged */
  launch: 0.8,
  steerRampSpeed: 5, // m/s at which steering reaches full authority (was 7)
  steerHighCut: 0.42, // steering authority removed at max speed (was 0.4, 0.35 originally)
  steerResponse: 13, // yaw-rate response (1/s) when gripping (was 14 before the handling pass, 10 originally)
  steerRelease: 20, // yaw-rate response (1/s) while unwinding toward a smaller target: turns stop crisply
  turnScale: 0.9, // global yaw-authority trim on every body's turn rate (karts got 12 % slower, turning didn't)
  steerRampIn: 9, // steering input ramp toward a bigger lock (1/s: full lock in ~110 ms)
  steerRampOut: 18, // steering input return toward centre / reversal (1/s)
  counterSteer: 1.6, // yaw-rate per rad of slip that swings the nose back toward the travel direction
  driftKick: 0.45, // rad/s yaw kick into the turn on drift entry (was 0.6)
  driftTurn: 1.12, // drift yaw-rate multiplier (was 1.25)
  driftSteerBase: 0.8, // drift steering = driftDir * (base + range * steer*driftDir) (was 0.85 / 0.55)
  driftSteerRange: 0.45,
  autoDriftSteer: 0.85, // auto-drift: |steer| needed to start (keyboard = 1, touch stick must be near full lock)
  autoDriftSpeed: 0.55, // ...above this fraction of the body's top speed
  autoDriftHold: 0.18, // ...held this long (s): small corrections and taps never drift
  autoDriftKeep: 0.3, // steer into the drift at least this much to keep sliding
  autoDriftExit: 0.15, // s of straightening / counter-steer / lifting before the drift ends (mini-turbo fires)
  chargeBase: 0.7,
  chargeInto: 0.5,
  tiers: [0.7, 1.45, 2.2] as const, // drift charge for blue / orange / purple
  turboTime: [0.35, 0.6, 0.85] as const,
  turboKick: [0.6, 1.1, 1.6] as const, // instant m/s on release (capped by the drift-turbo top speed)
  /** drift mini-turbo top speed as a multiple of maxSpeed (items like nitro keep the bigger 1.3x) */
  turboCap: 1.1,
  turboPush: 12, // m/s² while a drift mini-turbo is active (nitro: 24)
  // visual
  hopV: 2.6,
  hopGrav: 30,
  squashK: 260,
  squashD: 16,
  wobK: 120,
  wobD: 7,
  rollPerG: 0.008,
  rollMax: 0.1,
  driftLean: 0.05,
  driftVisYaw: 0.22,
  pitchPerAccel: 0.0022,
  pitchMax: 0.06,
};

const NO_CONTROLS: Controls = { throttle: 0, steer: 0, drift: false, fire: false };
const _f = new THREE.Vector2();
const _r = new THREE.Vector2();
const _nf = new THREE.Vector2();
const _cn: number[] = [];
/** Wall-contact response tuning (see FEEL-TUNING.md "Walls"). */
export const WALL = {
  friction: 0.15, // tangential speed lost per unit sin(impact angle)
  restitution: 0.3, // bounce on square hits (scaled in from 30 to 54 deg)
  bounceMin: 3, // m/s into the wall before any bounce
  alignRate: 4.5, // rad/s the nose is turned along the wall when it points into it (scaled by speed)
  alignMaxDeg: 80, // no align nudge for hits squarer than this (you hit it head-on: back off or steer)
  assistTime: 0.35, // s after a wall contact with a minimum steering authority (pivot off the wall)
  assistSteer: 0.6,
  pinTime: 0.4, // s throttling into a wall at < pinSpeed before the kart frees itself
  pinSpeed: 2.5,
  pinPush: 1.5, // m/s shove off the wall when the escape starts
  pinTurn: 3, // rad/s nose swing toward the wall tangent while escaping
};
function addN(cn: number[], nx: number, nz: number) {
  for (let i = 0; i < cn.length; i += 2) if (cn[i] * nx + cn[i + 1] * nz > 0.995) return;
  if (cn.length < 8) cn.push(nx, nz);
}
function solidAt(boxes: Box[], x: number, z: number, skip: Box) {
  for (const b of boxes) if (b !== skip && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
  return false;
}

/** Mesh building lives in kartModel.ts (premium procedural karts). */
export { buildKartMesh } from './kartModel';
import { buildKartMesh } from './kartModel';

/** Arcade kart physics on the XZ plane. */
export class Kart {
  mesh: ReturnType<typeof buildKartMesh>;
  pos = new THREE.Vector3();
  vel = new THREE.Vector2(); // x,z world velocity
  yaw = 0;
  yawRate = 0;
  steerVis = 0;
  roll = 0;
  pitch = 0;
  wheelSpin = 0;
  drifting = false;
  driftDir = 0;
  driftCharge = 0;
  boostTime = 0;
  /** true while the active boost came from a drift mini-turbo (smaller cap and push than items) */
  driftBoost = false;
  /** 0 none, 1 blue, 2 orange, 3 purple (mini-turbo tier reached in the current drift) */
  driftTier = 0;
  /** one-frame events for FX/audio (set by physics, cleared by the consumer): tier reached / mini-turbo fired */
  evTier = 0;
  evBoost = 0;
  /** wall scrape this frame: tangential speed along the wall (m/s) and contact point; cleared by the consumer */
  scrape = 0;
  scrapeX = 0;
  scrapeZ = 0;
  /** last wall contact normal this step (0,0 = none) and the post-contact steering-assist timer */
  wallNX = 0;
  wallNZ = 0;
  wallT = 0;
  /** nose-in pin timer: throttling into a wall at ~0 speed; past WALL.pinTime the kart frees itself */
  private pinT = 0;
  private pinGap = 0;
  private wallLX = 0;
  private wallLZ = 0;
  /** auto-drift: set per frame by the match from the Drift setting (player kart only; bots drift on their own) */
  autoDrift = false;
  /** the current drift was started by auto-drift (ends on straightening instead of on Shift release) */
  driftAuto = false;
  private autoT = 0;
  /** smoothed steering input (keyboard ramps in over ~120 ms, returns to centre faster) */
  steerIn = 0;
  // visual-only state
  private visT = Math.random() * 10;
  visYaw = 0;
  hopY = 0;
  private hopV = 0;
  squash = 0;
  private squashV = 0;
  private wobR = { x: 0, v: 0 };
  private wobP = { x: 0, v: 0 };
  private wobY = { x: 0, v: 0 };
  /** Planar speed (m/s), always derived from vel so it reads 0 the moment a kart is killed (vel is zeroed). */
  get speed() {
    return this.vel.length();
  }
  set speed(_v: number) {
    /* derived from vel; kept assignable for older callers */
  }
  lastHit = 0;

  // --- match state (shared contract for weapons / bots / UI / net)
  id = 0;
  name = '';
  isBot = false;
  /** online: this player left during the round (kept for the scoreboard / results, no longer on the track) */
  leftMatch = false;
  /** online: this player's game is not running (tab hidden); shown as AWAY, the attackers report hits on it */
  netAway = false;
  hp = 100;
  alive = true;
  respawnTimer = 0;
  kills = 0;
  /** online: damage dealt per the server's tally (score rows); undefined offline / older server */
  netDmg?: number;
  netAliveSeconds?: number;
  netCaptures?: number;
  deaths = 0;
  score = 0;
  item: import('./items').ItemId | null = null;
  ammo = 0;
  shieldTime = 0;
  spinTime = 0; // >0 while spun out after a hit (controls ignored)
  invulnTime = 0; // spawn protection
  /** Pushes the kart (world-space XZ impulse in m/s). */
  impulse(x: number, z: number) {
    this.vel.x += x / this.spec.mass;
    this.vel.y += z / this.spec.mass;
  }

  /** the look this kart was dressed with (grid strip / podium renders) */
  readonly look: KartLook;

  constructor(look: KartLook) {
    this.look = look;
    this.mesh = buildKartMesh(look);
  }

  get spec() {
    return this.mesh.spec;
  }

  forward() {
    return new THREE.Vector2(Math.sin(this.yaw), Math.cos(this.yaw));
  }

  /** Allocation-free forward(). */
  forwardInto(out: THREE.Vector2) {
    return out.set(Math.sin(this.yaw), Math.cos(this.yaw));
  }

  spawn(x: number, z: number, yaw: number) {
    this.pos.set(x, 0, z);
    this.vel.set(0, 0);
    this.yaw = yaw;
    this.yawRate = 0;
    this.hp = 100;
    this.alive = true;
    this.spinTime = 0;
    this.boostTime = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftTier = 0;
    this.steerIn = this.wallT = this.wallNX = this.wallNZ = this.pinT = this.pinGap = this.autoT = 0;
    this.driftAuto = false;
    this.hopY = this.hopV = this.squash = this.squashV = this.visYaw = 0;
    this.wobR.x = this.wobR.v = this.wobP.x = this.wobP.v = this.wobY.x = this.wobY.v = 0;
    this.invulnTime = 2;
    this.mesh.root.visible = true;
  }

  update(dt: number, c: Controls, boxes: Box[], half: number) {
    const s = this.spec;
    const T = KART_TUNING;
    this.visT += dt;
    if (this.spinTime > 0) {
      this.spinTime -= dt;
      c = NO_CONTROLS;
      this.yaw += dt * 11 * Math.min(1, this.spinTime);
    }
    this.shieldTime = Math.max(0, this.shieldTime - dt);
    this.invulnTime = Math.max(0, this.invulnTime - dt);
    const f = this.forwardInto(_f);
    const r = _r.set(f.y, -f.x); // right vector
    let fwd = this.vel.dot(f);
    let lat = this.vel.dot(r);

    // auto-drift (setting, player only): hard steer + throttle at speed engages the same drift as Shift
    let wantDrift = c.drift;
    if (c.drift) this.driftAuto = false;
    else if (this.autoDrift) wantDrift = this.autoDriftWant(dt, c, fwd, boxes, half);
    else this.autoT = 0;
    // drift state: hold drift while steering at speed
    if (wantDrift && Math.abs(c.steer) > 0.1 && fwd > 6.5) {
      if (!this.drifting) {
        this.drifting = true;
        this.driftAuto = !c.drift;
        this.driftDir = Math.sign(c.steer);
        this.driftCharge = 0;
        this.driftTier = 0;
        // hop + weight shift into the turn: the kart "plants" into the drift instead of just sliding
        if (this.hopY <= 0.001) this.hopV = T.hopV;
        this.yawRate -= this.driftDir * T.driftKick;
      }
    } else if (this.drifting && (!wantDrift || fwd < 5)) {
      this.drifting = false;
      const tier = this.driftTier;
      if (tier > 0) {
        // tiered mini-turbo: blue / orange / purple
        if (this.boostTime <= 0) this.driftBoost = true;
        this.boostTime = Math.max(this.boostTime, T.turboTime[tier - 1]);
        fwd += T.turboKick[tier - 1];
        this.evBoost = tier;
      }
      this.driftCharge = 0;
      this.driftTier = 0;
    }
    if (this.drifting) {
      // steering INTO the drift charges faster (tight line = reward), counter-steer still charges
      this.driftCharge += dt * (T.chargeBase + T.chargeInto * Math.max(0, c.steer * this.driftDir));
      const tier = this.driftCharge >= T.tiers[2] ? 3 : this.driftCharge >= T.tiers[1] ? 2 : this.driftCharge >= T.tiers[0] ? 1 : 0;
      if (tier > this.driftTier) {
        this.driftTier = tier;
        this.evTier = tier;
      }
    }

    // longitudinal: punchy launch, same terminal speed (the launch bonus fades to 0 before top speed)
    const boosting = this.boostTime > 0;
    if (!boosting) this.driftBoost = false;
    const maxF = (s.maxSpeed * SPEED_SCALE) * (boosting ? (this.driftBoost ? T.turboCap : 1.3) : 1);
    const fwd0 = fwd;
    if (c.throttle > 0) {
      const u = Math.max(0, fwd) / maxF;
      const ut = (s.accel * SPEED_SCALE) / ((s.accel * SPEED_SCALE) + 0.12 * (s.maxSpeed * SPEED_SCALE)); // terminal fraction of maxSpeed under air drag
      const launch = 1 + T.launch * Math.pow(Math.max(0, 1 - u / ut), 2);
      const a = (s.accel * SPEED_SCALE) * (1 - u) * launch * (boosting ? (this.driftBoost ? 1.3 : 1.8) : 1);
      fwd += a * c.throttle * dt;
    } else if (c.throttle < 0) {
      if (fwd > 0.5) fwd -= 38 * dt; // brake
      else fwd = Math.max(-10, fwd - 14 * dt);
    } else {
      fwd -= Math.sign(fwd) * Math.min(Math.abs(fwd), 6 * dt); // engine braking
    }
    if (boosting) {
      fwd = Math.max(fwd, Math.min(maxF, fwd + (this.driftBoost ? T.turboPush : 24) * dt));
      this.boostTime -= dt;
    }
    fwd -= fwd * 0.12 * dt; // air drag
    const accel = (fwd - fwd0) / Math.max(1e-4, dt);

    // lateral grip
    const grip = this.drifting ? s.grip * 0.22 : s.grip;
    lat *= Math.exp(-grip * dt);

    // steering input smoothing: a digital key ramps to full lock over ~120 ms, lets go / reverses faster
    {
      const tgt = THREE.MathUtils.clamp(c.steer, -1, 1);
      const growing = Math.abs(tgt) > Math.abs(this.steerIn) && tgt * this.steerIn >= 0;
      const rate = growing ? T.steerRampIn : T.steerRampOut;
      const d = tgt - this.steerIn;
      this.steerIn += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    }
    this.wallT = Math.max(0, this.wallT - dt);
    // steering: speed-sensitive (fast ramp-in at low speed, calmer at the top end)
    const af = Math.abs(fwd);
    let speedFactor = Math.min(1, af / T.steerRampSpeed) * (1 - Math.min(T.steerHighCut, (af / (s.maxSpeed * SPEED_SCALE)) * T.steerHighCut));
    // just touched a wall: enough authority to pivot the nose AWAY from it even when the hit killed the speed
    if (this.wallT > 0 && !this.drifting && this.steerIn !== 0) {
      // -steer raises yaw (going forward); raising yaw turns the heading toward r = (cos, -sin)
      const away = -this.steerIn * Math.sign(fwd || 1) * (Math.cos(this.yaw) * this.wallLX - Math.sin(this.yaw) * this.wallLZ);
      if (away > 0) speedFactor = Math.max(speedFactor, WALL.assistSteer);
    }
    let steer = this.steerIn;
    if (this.drifting) steer = this.driftDir * (T.driftSteerBase + T.driftSteerRange * this.steerIn * this.driftDir);
    let targetRate = -steer * s.turn * T.turnScale * speedFactor * Math.sign(fwd || 1) * (this.drifting ? T.driftTurn : 1);
    // counter-steer assist: when sliding (drift exit, knockback) rotate the nose toward the travel direction
    if (!this.drifting && fwd > 4 && this.spinTime <= 0) {
      const slip = Math.atan2(lat, fwd);
      targetRate -= slip * T.counterSteer;
    }
    const unwinding = Math.abs(targetRate) < Math.abs(this.yawRate) || targetRate * this.yawRate < 0;
    this.yawRate += (targetRate - this.yawRate) * Math.min(1, dt * (this.drifting ? 10 : unwinding ? T.steerRelease : T.steerResponse));
    this.yaw += this.yawRate * dt;

    const nf = this.forwardInto(_nf);
    // when drifting keep some old velocity direction (slide)
    this.vel.set(nf.x * fwd + nf.y * lat, nf.y * fwd - nf.x * lat);
    if (this.drifting) {
      const k = this.driftDir * fwd * 0.5 * dt;
      this.vel.x += r.x * k;
      this.vel.y += r.y * k;
    }

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.y * dt;

    this.collide(boxes, half);
    if (this.wallNX || this.wallNZ) this.alignToWall(dt);
    this.wallEscape(dt, c);
    // NaN guard: a bad dt / impulse must never poison the kart forever (it would vanish and break bots/camera)
    if (!Number.isFinite(this.pos.x + this.pos.z + this.vel.x + this.vel.y + this.yaw + this.yawRate)) {
      if (!Number.isFinite(this.pos.x + this.pos.z)) this.pos.set(0, 0, 0);
      if (!Number.isFinite(this.yaw)) this.yaw = 0;
      this.vel.set(0, 0);
      this.yawRate = 0;
    }

    // ---- visuals (mesh only, never feeds back into physics)
    this.steerVis += (c.steer * 0.45 - this.steerVis) * Math.min(1, dt * 12);
    const latAccel = this.yawRate * fwd;
    const lean = this.drifting ? this.driftDir * T.driftLean : 0;
    this.roll += (THREE.MathUtils.clamp(latAccel * T.rollPerG, -T.rollMax, T.rollMax) + lean - this.roll) * Math.min(1, dt * 7);
    // pitch follows real longitudinal acceleration: squat on launch, dive on brakes
    const pitchT = THREE.MathUtils.clamp(-accel * T.pitchPerAccel, -T.pitchMax, T.pitchMax);
    this.pitch += (pitchT - this.pitch) * Math.min(1, dt * 6);
    this.wheelSpin += (fwd / 0.15) * dt;
    // drift over-rotation: the body visibly points deeper into the turn than the physics heading
    const visYawT = this.drifting ? -this.driftDir * T.driftVisYaw : 0;
    this.visYaw += (visYawT - this.visYaw) * Math.min(1, dt * 9);
    // hop / landing squash
    if (this.hopY > 0 || this.hopV !== 0) {
      this.hopV -= T.hopGrav * dt;
      this.hopY += this.hopV * dt;
      if (this.hopY <= 0) {
        this.hopY = 0;
        this.squashV -= Math.min(3, -this.hopV * 0.6);
        this.hopV = 0;
      }
    }
    this.springs(dt);
    this.applyVisuals();
  }

  /** springs: squash and hit wobble (roll / pitch / yaw offsets) */
  private springs(dt: number) {
    const T = KART_TUNING;
    this.squashV += (-T.squashK * this.squash - T.squashD * this.squashV) * dt;
    this.squash += this.squashV * dt;
    this.wobR.v += (-T.wobK * this.wobR.x - T.wobD * this.wobR.v) * dt;
    this.wobR.x += this.wobR.v * dt;
    this.wobP.v += (-T.wobK * this.wobP.x - T.wobD * this.wobP.v) * dt;
    this.wobP.x += this.wobP.v * dt;
    this.wobY.v += (-T.wobK * 0.6 * this.wobY.x - T.wobD * this.wobY.v) * dt;
    this.wobY.x += this.wobY.v * dt;
  }

  /**
   * Body motion for a kart that is NOT simulated here (online remotes, driven by snapshots): update() never runs
   * for it, so nothing eased the shot-recoil / nitro pitch kicks (weapons.ts) back or stepped the hit-wobble
   * springs. Every shot another player fired then tilted their kart a little more, for good, until it lay on its
   * back. Call once per rendered frame before applyVisuals().
   */
  remoteVisualTick(dt: number) {
    dt = Math.min(dt, 0.1);
    this.visT += dt;
    // no local acceleration to pitch against: recoil / nitro kicks ease back to level, and can never pile up
    this.pitch = THREE.MathUtils.clamp(this.pitch, -0.14, 0.14);
    this.pitch += (0 - this.pitch) * Math.min(1, dt * 6);
    // the springs are tuned for the physics step (1/120 s): a slow frame is stepped in pieces, never in one unstable go
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let i = 0; i < n; i++) this.springs(dt / n);
    // whatever happens, a live remote kart's body stays within a believable lean
    const lim = (w: { x: number; v: number }, m: number) => {
      if (!Number.isFinite(w.x) || !Number.isFinite(w.v)) w.x = w.v = 0;
      else if (Math.abs(w.x) > m) { w.x = Math.sign(w.x) * m; w.v = 0; }
    };
    lim(this.wobR, 0.5);
    lim(this.wobP, 0.5);
    lim(this.wobY, 0.6);
    if (!Number.isFinite(this.squash) || !Number.isFinite(this.squashV)) this.squash = this.squashV = 0;
    if (!Number.isFinite(this.pitch)) this.pitch = 0;
    if (!Number.isFinite(this.roll)) this.roll = 0;
  }

  /** Visual hit reaction: world-space push direction (dx,dz) and strength 0..1 -> body roll/pitch/yaw wobble + squash. */
  hitReact(dx: number, dz: number, strength: number) {
    const l = Math.hypot(dx, dz) || 1;
    const f = this.forwardInto(_f);
    const side = (dx * f.y - dz * f.x) / l; // +right
    const front = (dx * f.x + dz * f.y) / l; // +forward
    const s = Math.min(1, strength);
    this.wobR.v += side * 3.2 * s;
    this.wobP.v += -front * 2.4 * s;
    this.wobY.v += (Math.random() < 0.5 ? -1 : 1) * 4 * s;
    this.squashV -= 1.6 * s;
  }

  /**
   * Auto-drift state machine. Entry: throttle + |steer| >= autoDriftSteer above autoDriftSpeed x top speed for
   * autoDriftHold s, no fresh wall contact and clear road ahead. Exit (auto drifts only): steer released below
   * autoDriftKeep (or counter-steered) / throttle lifted for autoDriftExit s, or any wall contact.
   */
  private autoDriftWant(dt: number, c: Controls, fwd: number, boxes: Box[], half: number) {
    const T = KART_TUNING;
    if (this.drifting) {
      if (!this.driftAuto) return false; // a Shift drift whose key was let go: end it as before
      if (this.wallNX || this.wallNZ) { this.autoT = 0; return false; }
      const holding = c.throttle > 0 && c.steer * this.driftDir >= T.autoDriftKeep;
      this.autoT = holding ? 0 : this.autoT + dt;
      if (this.autoT >= T.autoDriftExit) { this.autoT = 0; return false; }
      return true;
    }
    const top = this.spec.maxSpeed * SPEED_SCALE;
    const hard = c.throttle > 0 && Math.abs(c.steer) >= T.autoDriftSteer && fwd >= T.autoDriftSpeed * top && this.wallT <= 0;
    this.autoT = hard ? this.autoT + dt : 0;
    if (this.autoT < T.autoDriftHold) return false;
    // never slide into a wall: the road along the turn must be clear for ~1 s of travel
    if (!this.roadClear(boxes, half, fwd, Math.sign(c.steer))) return false;
    this.autoT = 0;
    return true;
  }

  /** Probe points along a gentle arc into the turn (steerSign: +1 = right): all must be clear of colliders. */
  private roadClear(boxes: Box[], half: number, speed: number, steerSign: number) {
    const R = KART_RADIUS + 0.5;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    for (let i = 1; i <= 4; i++) {
      const d = (speed * 0.8 * i) / 4;
      const side = -steerSign * 0.12 * d * (i / 4); // drift arcs into the turn; +steer turns toward -right
      const x = this.pos.x + fx * d + fz * side, z = this.pos.z + fz * d - fx * side;
      if (Math.abs(x) > half - R || Math.abs(z) > half - R) return false;
      for (const b of boxes) if (x > b.minX - R && x < b.maxX + R && z > b.minZ - R && z < b.maxZ + R) return false;
    }
    return true;
  }

  /** After a wall contact: turn the nose along the wall instead of grinding into it (not for square hits). */
  private alignToWall(dt: number) {
    const nx = this.wallNX, nz = this.wallNZ;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const fwd = this.vel.x * fx + this.vel.y * fz;
    if (Math.abs(fwd) < 1 || this.spinTime > 0) return;
    const dirS = Math.sign(fwd); // reversing into a wall aligns the tail instead
    const hn = dirS * (fx * nx + fz * nz); // < 0: travel heading points into the wall
    if (hn >= 0) return;
    const beta = Math.asin(Math.min(1, -hn));
    if (beta > (WALL.alignMaxDeg * Math.PI) / 180) return;
    // d(h.n)/dyaw = dirS * (r.n), r = (fz, -fx): turn the way that raises h.n
    const rn = dirS * (fz * nx - fx * nz);
    const dir = rn >= 0 ? 1 : -1;
    const step = Math.min(beta, WALL.alignRate * Math.min(1, Math.abs(fwd) / 8) * dt);
    this.yaw += dir * step;
    if (this.yawRate * dir < 0) this.yawRate *= Math.exp(-25 * dt);
  }

  /**
   * Never stay pinned: throttling into a wall with ~no speed for WALL.pinTime -> small push off the wall and the
   * nose swings toward the wall tangent (the side the driver steers, else the nearer one) until it can drive away.
   */
  private wallEscape(dt: number, c: Controls) {
    const W = WALL;
    const touching = this.wallNX !== 0 || this.wallNZ !== 0;
    if (touching) this.pinGap = 0;
    else if ((this.pinGap += dt) > 0.15) { this.pinT = 0; return; }
    if (c.throttle === 0 || this.spinTime > 0 || this.speed > W.pinSpeed) { this.pinT = 0; return; }
    const nx = this.wallLX, nz = this.wallLZ;
    if (!nx && !nz) return;
    const dirS = c.throttle > 0 ? 1 : -1; // the way the driver is trying to go
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const hn = dirS * (fx * nx + fz * nz);
    if (hn > -0.2) { this.pinT = 0; return; } // not pushing into it
    const was = this.pinT;
    this.pinT += dt;
    if (this.pinT < W.pinTime) return;
    if (was < W.pinTime) {
      // one small shove off the wall so the next frames are not in contact
      this.vel.x += nx * W.pinPush;
      this.vel.y += nz * W.pinPush;
    }
    // turn toward the tangent: the driver's steer side if any, else the side the nose already leans to
    const rn = dirS * (fz * nx - fx * nz); // + : raising yaw turns the travel heading away from the wall
    let dir = rn >= 0 ? 1 : -1;
    if (Math.abs(rn) < 0.2 && Math.abs(this.steerIn) > 0.2) dir = -Math.sign(this.steerIn) * dirS; // ~head-on: go the way the driver steers
    this.yaw += dir * W.pinTurn * dt;
    this.yawRate = 0;
  }

  /** Wall / bump squash (speed into the wall, m/s). */
  bumpSquash(v: number) {
    this.squashV -= Math.min(2.2, v * 0.12);
  }

  /**
   * Wall response (see FEEL-TUNING.md "Walls"): circle-vs-AABB with a few resolve passes (corners settle instead
   * of ping-ponging), seam-aware normals (box edges hidden by a neighbouring box never snag), then ONE velocity
   * response per contact normal: the normal component is removed, the tangential speed keeps most of its value
   * (friction scales with how hard the hit was, so glancing hits and grinding barely slow you), and only real
   * head-on hits bounce a little. Returns nothing; leaves the contact in wallN* for the yaw nudge.
   */
  private collide(boxes: Box[], half: number) {
    const R = KART_RADIUS;
    const lim = half - R;
    const cn = _cn;
    cn.length = 0;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      if (this.pos.x > lim) { this.pos.x = lim; addN(cn, -1, 0); moved = true; }
      if (this.pos.x < -lim) { this.pos.x = -lim; addN(cn, 1, 0); moved = true; }
      if (this.pos.z > lim) { this.pos.z = lim; addN(cn, 0, -1); moved = true; }
      if (this.pos.z < -lim) { this.pos.z = -lim; addN(cn, 0, 1); moved = true; }
      for (const b of boxes) {
        // cheap reject
        if (this.pos.x < b.minX - R || this.pos.x > b.maxX + R || this.pos.z < b.minZ - R || this.pos.z > b.maxZ + R) continue;
        const cx = THREE.MathUtils.clamp(this.pos.x, b.minX, b.maxX);
        const cz = THREE.MathUtils.clamp(this.pos.z, b.minZ, b.maxZ);
        let dx = this.pos.x - cx;
        let dz = this.pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= R * R) continue;
        moved = true;
        if (d2 < 1e-6) {
          // center inside box: push out along shortest axis
          const p0 = this.pos.x - b.minX, p1 = b.maxX - this.pos.x, p2 = this.pos.z - b.minZ, p3 = b.maxZ - this.pos.z;
          const m = Math.min(p0, p1, p2, p3);
          if (m === p0) { this.pos.x = b.minX - R; addN(cn, -1, 0); }
          else if (m === p1) { this.pos.x = b.maxX + R; addN(cn, 1, 0); }
          else if (m === p2) { this.pos.z = b.minZ - R; addN(cn, 0, -1); }
          else { this.pos.z = b.maxZ + R; addN(cn, 0, 1); }
          continue;
        }
        if (dx !== 0 && dz !== 0) {
          // touching a box corner: if a neighbouring collider continues one of the faces past this corner, the
          // corner is a seam, not a real edge -> use that face's normal so the kart slides over it
          const sx = Math.sign(dx), sz = Math.sign(dz);
          if (solidAt(boxes, cx + sx * 0.05, cz - sz * 0.05, b)) dx = 0;
          else if (solidAt(boxes, cx - sx * 0.05, cz + sz * 0.05, b)) dz = 0;
          if (dx === 0) { this.pos.z = cz + sz * R; addN(cn, 0, sz); continue; }
          if (dz === 0) { this.pos.x = cx + sx * R; addN(cn, sx, 0); continue; }
        }
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        this.pos.x = cx + nx * R;
        this.pos.z = cz + nz * R;
        addN(cn, nx, nz);
      }
      if (!moved) break;
    }
    this.wallNX = this.wallNZ = 0;
    if (!cn.length) return;
    const W = WALL;
    const sp0 = this.speed;
    let ax = 0, az = 0;
    for (let i = 0; i < cn.length; i += 2) {
      const nx = cn[i], nz = cn[i + 1];
      ax += nx;
      az += nz;
      const vn = this.vel.x * nx + this.vel.y * nz;
      // scrape: speed along the wall while touching it (sparks + grind sound, scaled by this)
      const tx = this.vel.x - vn * nx;
      const tz = this.vel.y - vn * nz;
      const ts = Math.sqrt(tx * tx + tz * tz);
      if (ts > this.scrape) {
        this.scrape = ts;
        this.scrapeX = this.pos.x - nx * R;
        this.scrapeZ = this.pos.z - nz * R;
      }
      if (vn >= 0) continue;
      const impact = -vn;
      // friction on the tangential part scales with how square the hit was (sin of the impact angle):
      // a 10 deg graze keeps ~97 %, 25 deg ~94 %, a square hit has no tangential speed left anyway
      const sinA = Math.min(1, impact / Math.max(1e-3, sp0));
      const keep = 1 - W.friction * sinA;
      // small restitution only for real, fairly square hits (glancing ones must not chatter off the wall)
      const e = impact > W.bounceMin ? W.restitution * THREE.MathUtils.clamp((sinA - 0.5) / 0.4, 0, 1) : 0;
      this.vel.x = tx * keep + nx * impact * e;
      this.vel.y = tz * keep + nz * impact * e;
      this.lastHit = Math.max(this.lastHit, impact);
      if (impact > 3) this.bumpSquash(impact);
    }
    const al = Math.hypot(ax, az);
    if (al > 1e-6) {
      this.wallNX = ax / al;
      this.wallNZ = az / al;
      this.wallT = W.assistTime;
      this.wallLX = this.wallNX;
      this.wallLZ = this.wallNZ;
    }
  }

  applyVisuals() {
    const m = this.mesh;
    m.root.position.copy(this.pos);
    m.root.position.y += this.hopY;
    // full set, not just .y: a wreck tumble (src/game/wreck.ts) must never leave pitch / roll on a live kart
    m.root.rotation.set(0, this.yaw + this.visYaw + this.wobY.x * 0.3, 0);
    m.body.rotation.set(this.pitch + this.wobP.x * 0.4, 0, -this.roll + this.wobR.x * 0.5);
    m.body.position.y = 0.02 + Math.sin(this.visT * 50) * 0.004 * Math.min(1, this.speed / 5);
    const sq = THREE.MathUtils.clamp(this.squash, -0.16, 0.16);
    m.body.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
    for (const p of m.steerPivots) p.rotation.y = -this.steerVis;
    for (const w of m.wheels) w.rotation.x = this.wheelSpin;
  }
}
