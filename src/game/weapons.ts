import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Arena } from './arena';
import { KART_RADIUS, type Kart } from './kart';
import { ITEMS, randomItem, type ItemId } from './items';
import type { FX } from './fx';
import type { SfxName } from '../audio/audio';
import { MountManager } from './weaponMounts';
import { isEnemy } from './modes/common';

// ---------------- tuning ----------------
const CRATE_COUNT = 12;
const CRATE_RESPAWN = 6;
const PICKUP_DIST = 2;
const RESPAWN_TIME = 3;
const ROLL_TIME = 0.6;

const DEG = Math.PI / 180;
const ROCKET = { speed: 33, turn: 2.8, life: 3.5, dmg: 60, splash: 5, splashDmg: 30, cone: Math.cos(40 * DEG), range: 80 };
const BLASTER = { interval: 0.13, dmg: 7, range: 70, spread: 0.025, assist: Math.cos(9 * DEG) };
const MINE = { arm: 0.5, trigger: 2.3, dmg: 70, splash: 4.5, splashDmg: 30, life: 45, ownerGrace: 1.5, max: 16 };
const PULSE = { radius: 10, dmg: 45, knock: 26, windup: 0.18 };
const SHIELD_TIME = 6;
const NITRO_TIME = 3;
const HARPOON = { speed: 50, range: 36, dmg: 15, assist: Math.cos(8 * DEG), pull: 0.7, pullSpeed: 30, swing: 0.55, swingSpeed: 34 };
const SLICK = { radius: 3.4, life: 14, ownerGrace: 1.2, spin: 0.9, slow: 0.6, cd: 1.5, igniteR: 2.5, burn: 5, dps: 16, max: 8 };
const LANCE = { min: 0.25, auto: 0.6, full: 1.0, gap: 0.75, dmgMin: 22, dmgMax: 70, range: 80, drag: 1.1 };
const MORTAR = { flight: 1.3, cone: Math.cos(35 * DEG), range: 48, dmg: 55, edgeDmg: 18, radius: 6, fallback: 24 };
const RAM = { time: 5, minClose: 4, knock: 24, cd: 0.6, front: 0.5 };
// ---- weapons wave 3 (see GAME-IDEAS.md "Weapons wave 3")
/** CAROM ricochet saw: harder after every wall bounce; can clip its owner after the first bounce */
const CAROM = { speed: 33, life: 2.4, bounces: 3, dmg: 30, perBounce: 10, knock: 9, hitR: KART_RADIUS + 0.45, y: 0.55, max: 12 };
/** GADFLY hunter drone: slower than every kart's top speed, dies to any shot / blast / STATIC */
const DRONE = { speed: 17, turn: 2.6, life: 8, arm: 0.5, range: 60, dmg: 42, splash: 3.5, splashDmg: 18, knock: 12, hitR: KART_RADIUS + 0.45, y: 1.45, shotR: 0.8, max: 8 };
/** STATIC jammer burst */
const EMP = { windup: 0.35, radius: 13, dmg: 10, jam: 3.5 };
/** MAGPIE grab claw: steals the held item, knocks a carried core loose */
const MAGNET = { range: 16, cone: Math.cos(28 * DEG), dmg: 12, pull: 11, spin: 0.5, out: 0.14, back: 0.3 };
/**
 * AUTO-FIRE: one press commits a multi-shot item; the rest of the ammo goes out on its own at
 * this cadence (s between shots). Items not listed (mine, single-use items) fire once per press.
 * LANCE is handled separately (auto-charges to LANCE.auto, or LANCE.full while held).
 */
const AUTO_GAP: Partial<Record<ItemId, number>> = { blaster: BLASTER.interval, rocket: 0.45, harpoon: 1.0, mortar: 0.6 };
/**
 * AIM ASSIST (aimKart / local player only; bots keep their own accuracy). When an enemy with line
 * of sight sits inside `cone` within `range`, the shot's initial heading bends toward the target's
 * position, plus only part of the lead it needs (lead time = distance / projectile speed, capped at
 * `leadMax` s; `leadNear` of it at point blank -> `leadFar` at max range). The bend never exceeds
 * `cone`, so a hard-strafing target at range still dodges. RIVETERS / LANCE are hitscan (no lead;
 * shot spread still applies). Outside the cone the old per-weapon behaviour is unchanged.
 */
const AIM_ASSIST = { cone: 16 * DEG, keepCone: 1.25, stick: 0.3, range: 45, leadNear: 0.9, leadFar: 0.5, leadMax: 0.6, rocketTurn: 1.15 };
const BIG_HIT = 40; // damage at or above this spins the victim out
const TRAIL0 = new THREE.Color(0.7, 0.68, 0.65);
const TRAIL1 = new THREE.Color(0.55, 0.54, 0.52);

export type ThreatKind = 'rocket' | 'mortar' | 'lance' | 'drone';

export interface Pickup {
  pos: THREE.Vector3;
  active: boolean;
  timer: number;
  mesh: THREE.Group;
}

interface Rocket {
  owner: Kart;
  target: Kart | null;
  pos: THREE.Vector3;
  dir: THREE.Vector2; // heading on XZ
  t: number;
  warn: number;
  mesh: THREE.Group;
}

export interface Mine {
  owner: Kart;
  pos: THREE.Vector3;
  t: number;
  armed: boolean;
  mesh: THREE.Group;
  light: THREE.Mesh;
}

interface Hook {
  owner: Kart;
  pos: THREE.Vector3;
  dir: THREE.Vector2;
  travelled: number;
  phase: 'fly' | 'reel' | 'swing' | 'back';
  t: number;
  victim: Kart | null;
  anchor: THREE.Vector3 | null;
  head: THREE.Group;
  cable: THREE.Mesh;
}

export interface Slick {
  owner: Kart;
  pos: THREE.Vector3;
  r: number;
  t: number;
  burning: number; // >0 while on fire (seconds left)
  igniter: Kart | null;
  tick: number;
  mesh: THREE.Mesh;
}

export interface Shell {
  owner: Kart;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  h: number;
  warn: number;
  mesh: THREE.Group;
  marker: THREE.Mesh;
}

interface Disc {
  owner: Kart;
  pos: THREE.Vector3;
  dir: THREE.Vector2;
  t: number;
  bounces: number;
  mesh: THREE.Group;
}

export interface Drone {
  owner: Kart;
  pos: THREE.Vector3;
  dir: THREE.Vector2;
  t: number;
  target: Kart | null;
  retarget: number;
  warn: number;
  mesh: THREE.Group;
  lamp: THREE.Mesh;
  rotors: THREE.Object3D[];
}

interface Claw {
  owner: Kart;
  victim: Kart | null;
  to: THREE.Vector3;
  t: number;
  done: boolean;
  head: THREE.Group;
  cable: THREE.Mesh;
}

/** HUD helper: what the kart is holding. */
export function itemHudInfo(k: Kart): { item: ItemId | null; ammo: number } {
  return { item: k.item, ammo: k.item ? k.ammo : 0 };
}

// ---------------- shared assets ----------------
function crateTextures() {
  const S = 256;
  const base = document.createElement('canvas');
  const emis = document.createElement('canvas');
  base.width = base.height = emis.width = emis.height = S;
  const b = base.getContext('2d')!;
  const e = emis.getContext('2d')!;
  // brushed gunmetal panel
  b.fillStyle = '#3a3f46';
  b.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const v = 50 + Math.random() * 30;
    b.fillStyle = `rgba(${v},${v + 4},${v + 10},0.25)`;
    b.fillRect(Math.random() * S, Math.random() * S, 18 + Math.random() * 40, 1);
  }
  // recessed frame
  b.strokeStyle = '#1d2025';
  b.lineWidth = 14;
  b.strokeRect(20, 20, S - 40, S - 40);
  // corner bolts
  b.fillStyle = '#8f969f';
  for (const [x, y] of [[14, 14], [S - 14, 14], [14, S - 14], [S - 14, S - 14]]) {
    b.beginPath();
    b.arc(x, y, 6, 0, Math.PI * 2);
    b.fill();
  }
  // emissive: glowing inset channel + angular "burst" glyph
  e.fillStyle = '#000';
  e.fillRect(0, 0, S, S);
  const glowLine = (ctx: CanvasRenderingContext2D, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.strokeRect(34, 34, S - 68, S - 68);
    // glyph: four-pointed star burst
    ctx.fillStyle = color;
    ctx.beginPath();
    const c = S / 2;
    const R = 62;
    const r = 18;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
      const rad = i % 2 === 0 ? R : r;
      ctx.lineTo(c + Math.cos(a) * rad, c + Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
  };
  glowLine(e, '#ffb02e');
  glowLine(b, '#ffcf73');
  b.fillStyle = '#2a2d33';
  b.beginPath();
  b.arc(S / 2, S / 2, 10, 0, Math.PI * 2);
  b.fill();
  const tb = new THREE.CanvasTexture(base);
  tb.colorSpace = THREE.SRGBColorSpace;
  const te = new THREE.CanvasTexture(emis);
  te.colorSpace = THREE.SRGBColorSpace;
  return { map: tb, emissive: te };
}

function softDiscTexture(inner: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, inner);
  grd.addColorStop(0.55, 'rgba(255,140,30,0.25)');
  grd.addColorStop(1, 'rgba(255,140,30,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SHIELD_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vP = position;
  gl_Position = projectionMatrix * mv;
}`;
const SHIELD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uFade;
uniform vec3 uColor;
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float rim = pow(f, 2.2);
  // hex-ish interference bands drifting upward
  float bands = 0.5 + 0.5 * sin(vP.y * 9.0 - uTime * 4.0 + sin(vP.x * 5.0 + uTime) * 1.5);
  float a = (rim * 0.9 + 0.06 + bands * 0.08 * rim) * uFade;
  gl_FragColor = vec4(uColor * (0.6 + rim * 2.5), a);
}`;


function ringTex(color: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.strokeStyle = color;
  g.lineWidth = 10;
  g.beginPath();
  g.arc(128, 128, 118, 0, Math.PI * 2);
  g.stroke();
  // tick marks
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * 96, 128 + Math.sin(a) * 96);
    g.lineTo(128 + Math.cos(a) * 110, 128 + Math.sin(a) * 110);
    g.stroke();
  }
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 120);
  grd.addColorStop(0, 'rgba(255,255,255,0.0)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.05)');
  grd.addColorStop(1, 'rgba(255,255,255,0.25)');
  g.fillStyle = grd;
  g.beginPath();
  g.arc(128, 128, 118, 0, Math.PI * 2);
  g.fill();
  // crosshair centre
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(128 - 22, 128); g.lineTo(128 + 22, 128);
  g.moveTo(128, 128 - 22); g.lineTo(128, 128 + 22);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function puddleGeometry(seed: number) {
  // irregular blob: radius jitter around a circle, plus a couple of satellite lobes
  const shape = new THREE.Shape();
  const n = 28;
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const phase = rnd() * 6;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 1 + 0.16 * Math.sin(a * 3 + phase) + 0.1 * Math.sin(a * 5 + phase * 2) + (rnd() - 0.5) * 0.08;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const g = new THREE.ShapeGeometry(shape, 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

// ---------------- system ----------------
export class WeaponSystem {
  karts: Kart[] = [];
  readonly pickups: Pickup[] = [];
  readonly mines: Mine[] = [];
  readonly rockets: Rocket[] = [];
  readonly slicks: Slick[] = [];
  readonly shells: Shell[] = [];
  readonly hooks: Hook[] = [];
  readonly discs: Disc[] = [];
  readonly drones: Drone[] = [];
  readonly claws: Claw[] = [];
  /** Kart that gets local-only aim aids (ground ghost, landing preview, aim line). Usually the player. */
  aimKart: Kart | null = null;

  onKill?: (killer: Kart | null, victim: Kart, weapon: ItemId | 'wall') => void;
  onPickup?: (kart: Kart, item: ItemId) => void;
  /**
   * Online: crates are the server's. Set, this is told which crate a kart this game drives (`mine`) broke; karts
   * driven elsewhere never break crates here (their own game reports it), and a broken crate only comes back when
   * the server says so (netCrate). Before, every player's game ran its own private crates: a crate could stand on
   * one screen and be gone on another.
   */
  netCrates: { mine(k: Kart): boolean; taken(index: number, k: Kart): void } | null = null;
  onHit?: (attacker: Kart | null, victim: Kart, dmg: number, weapon: ItemId | 'wall') => void;
  /** every shot / launch / drop / activation (incl. each blaster round) */
  onFire?: (kart: Kart, item: ItemId, pos: THREE.Vector3) => void;
  /** rockets, mines, kart deaths (scale 1.6), pulse (scale 1.2), mortar (1.2) */
  onExplode?: (pos: THREE.Vector3, scale: number) => void;
  onShieldBlock?: (victim: Kart, pos: THREE.Vector3) => void;
  onRespawn?: (k: Kart) => void;
  /** item roulette started (item already decided; it is locked for `duration` unless skipped with fire) */
  onItemRoll?: (k: Kart, item: ItemId, duration: number) => void;
  /** roulette finished / skipped: item is usable now */
  onItemReady?: (k: Kart, item: ItemId) => void;
  /** item fully spent: mount retracts */
  onItemEmpty?: (k: Kart, item: ItemId) => void;
  /** the kart's lock target changed (victim null = lock lost). For HOUND / TOWLINE / DROPSHOT / RIVETERS. */
  onLockOn?: (attacker: Kart, victim: Kart | null, item: ItemId) => void;
  /** something is coming for `victim` (repeats every ~0.45 s while it lasts) */
  onIncoming?: (victim: Kart, threatPos: THREE.Vector3, kind: ThreatKind) => void;
  /** LANCE charge started */
  onCharge?: (k: Kart, item: ItemId) => void;
  /** STATIC jammed this kart for `dur` s */
  onJam?: (k: Kart, dur: number) => void;
  /** MAGPIE took `item` off `victim` (item null = nothing to take) */
  onSteal?: (thief: Kart, victim: Kart, item: ItemId | null) => void;
  /** MAGPIE knocked something loose from `victim` (Capture the Core: a carried core drops) */
  onKnockLoose?: (attacker: Kart, victim: Kart) => void;
  /** world sound cue for the new weapons (reel_hit, ignite, ram_hit, mount_click, ...); source = kart that caused it */
  onSfx?: (name: SfxName, pos: THREE.Vector3, source: Kart | null) => void;
  /**
   * Network-authoritative karts: still hit-tested (onHit fires, knockback FX) but
   * never damaged / killed / respawned locally.
   */
  readonly remote = new Set<Kart>();
  /** crate pool (room / solo setup); null = every item */
  itemPool: ItemId[] | null = null;
  /** set when the match is over: nothing can be damaged, killed or respawned any more */
  ceasefire = false;

  private root = new THREE.Group();
  private prevFire = new Map<Kart, boolean>();
  private cooldown = new Map<Kart, number>();
  private barrel = new Map<Kart, number>();
  private shields = new Map<Kart, THREE.Mesh>();
  private lastAttacker = new Map<Kart, { k: Kart | null; w: ItemId; t: number }>();
  private emitAcc = new Map<Kart, number>();
  private pendingCrates = new Map<Kart, { index: number; until: number }>();
  private roll = new Map<Kart, number>();
  private needRelease = new Set<Kart>();
  private charge = new Map<Kart, number>();
  /** item a kart is auto-firing (committed by one press) */
  private auto = new Map<Kart, ItemId>();
  private chargeWarn = new Map<Kart, number>();
  private ramTime = new Map<Kart, number>();
  private ramHitAt = new Map<Kart, number>();
  private slickHitAt = new Map<Kart, number>();
  private lock = new Map<Kart, Kart | null>();
  private pendingPulse: { k: Kart; t: number }[] = [];
  private pendingEmp: { k: Kart; t: number }[] = [];
  /** STATIC: seconds of item jam left per kart */
  private jam = new Map<Kart, number>();
  private jamFx = new Map<Kart, number>();
  private lastItem = new Map<Kart, ItemId | null>();
  private assistCur: Kart | null = null;
  private assistCand: Kart | null = null;
  private assistCandT = 0;
  private mounts = new MountManager();
  private time = 0;

  private crateGeo: THREE.BufferGeometry;
  private crateMat: THREE.MeshPhysicalMaterial;
  private haloGeo = new THREE.PlaneGeometry(3.2, 3.2).rotateX(-Math.PI / 2);
  private haloMat: THREE.MeshBasicMaterial;
  private rocketParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  private mineParts: { body: THREE.BufferGeometry; ring: THREE.BufferGeometry; led: THREE.BufferGeometry; mBody: THREE.Material; mRing: THREE.Material; mLed: THREE.MeshBasicMaterial };
  private shieldGeo = new THREE.SphereGeometry(1, 40, 24);
  private shieldMat: THREE.ShaderMaterial;
  private puddleGeos: THREE.BufferGeometry[] = [];
  private oilMat: THREE.MeshPhysicalMaterial;
  private markerGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  private markerTex = ringTex('#ffffff');
  private shellParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  private hookParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  private discParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  private droneParts: { geo: THREE.BufferGeometry; mat: THREE.Material; rotor?: boolean }[];
  private droneLampGeo = new THREE.SphereGeometry(0.07, 10, 8);
  private clawParts: { geo: THREE.BufferGeometry; mat: THREE.Material }[];
  private cableGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 6).translate(0, 0.5, 0).rotateX(Math.PI / 2);
  private cableMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 1, roughness: 0.3 });
  private lineGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  private sight = new Map<Kart, THREE.Mesh[]>();
  // aim aids (aimKart only)
  private aidRing: THREE.Mesh;
  /** subtle ground ring under the player's aim-assist lock */
  private lockRing: THREE.Mesh;
  private lockFade = 0;
  private lockAt: Kart | null = null;
  private aidLine: THREE.Mesh;

  constructor(private scene: THREE.Scene, private arena: Arena, private fx: FX, pickupSpots?: [number, number][]) {
    scene.add(this.root);

    // crate assets
    const tex = crateTextures();
    this.crateGeo = new RoundedBoxGeometry(1.15, 1.15, 1.15, 3, 0.12);
    this.crateMat = new THREE.MeshPhysicalMaterial({
      map: tex.map,
      emissiveMap: tex.emissive,
      emissive: 0xffffff,
      emissiveIntensity: 1.25, // glare pass: 2.4 bloomed the whole crate face to white
      metalness: 0.75,
      roughness: 0.38,
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
    });
    this.haloMat = new THREE.MeshBasicMaterial({ map: softDiscTexture('rgba(255,190,80,0.9)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

    // rocket assets (forward = +Z)
    const white = new THREE.MeshStandardMaterial({ color: 0xe8e6e1, metalness: 0.35, roughness: 0.35 });
    const red = new THREE.MeshStandardMaterial({ color: 0xd8401c, metalness: 0.2, roughness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x25282d, metalness: 0.7, roughness: 0.4 });
    const hot = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb35c).multiplyScalar(4) });
    const body = new THREE.CylinderGeometry(0.11, 0.11, 0.85, 14).rotateX(Math.PI / 2);
    const nose = new THREE.ConeGeometry(0.11, 0.3, 14).rotateX(Math.PI / 2).translate(0, 0, 0.57);
    const fin = new THREE.BoxGeometry(0.02, 0.36, 0.22).translate(0, 0, -0.34);
    const fin2 = fin.clone().rotateZ(Math.PI / 2);
    const nozzle = new THREE.CylinderGeometry(0.08, 0.1, 0.1, 12).rotateX(Math.PI / 2).translate(0, 0, -0.47);
    const glow = new THREE.CircleGeometry(0.07, 12).rotateY(Math.PI).translate(0, 0, -0.53);
    this.rocketParts = [
      { geo: body, mat: white },
      { geo: nose, mat: red },
      { geo: fin, mat: dark },
      { geo: fin2, mat: dark },
      { geo: nozzle, mat: dark },
      { geo: glow, mat: hot },
    ];

    // mine assets
    this.mineParts = {
      body: new THREE.CylinderGeometry(0.42, 0.5, 0.18, 20),
      ring: new THREE.TorusGeometry(0.46, 0.04, 6, 24).rotateX(Math.PI / 2),
      led: new THREE.SphereGeometry(0.08, 10, 8),
      mBody: new THREE.MeshStandardMaterial({ color: 0x2d3136, metalness: 0.8, roughness: 0.45 }),
      mRing: new THREE.MeshStandardMaterial({ color: 0xe0b020, metalness: 0.3, roughness: 0.5 }),
      mLed: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    };

    // mortar shell (forward = +Z)
    const lime = new THREE.MeshStandardMaterial({ color: ITEMS.mortar.color, roughness: 0.4, emissive: ITEMS.mortar.color, emissiveIntensity: 0.4 });
    this.shellParts = [
      { geo: new THREE.CylinderGeometry(0.13, 0.13, 0.4, 14).rotateX(Math.PI / 2), mat: dark },
      { geo: new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).translate(0, 0, 0.2), mat: dark },
      { geo: new THREE.CylinderGeometry(0.135, 0.135, 0.06, 14).rotateX(Math.PI / 2).translate(0, 0, 0.08), mat: lime },
      { geo: new THREE.BoxGeometry(0.02, 0.34, 0.14).translate(0, 0, -0.24), mat: dark },
      { geo: new THREE.BoxGeometry(0.34, 0.02, 0.14).translate(0, 0, -0.24), mat: dark },
    ];

    // harpoon head
    const steel = new THREE.MeshStandardMaterial({ color: 0xc8ced6, metalness: 1, roughness: 0.25 });
    const teal = new THREE.MeshStandardMaterial({ color: ITEMS.harpoon.color, roughness: 0.4, emissive: ITEMS.harpoon.color, emissiveIntensity: 0.5 });
    this.hookParts = [
      { geo: new THREE.ConeGeometry(0.08, 0.34, 4).rotateX(Math.PI / 2).translate(0, 0, 0.17), mat: steel },
      { geo: new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6).rotateX(Math.PI / 2).translate(0, 0, -0.18), mat: steel },
      { geo: new THREE.BoxGeometry(0.34, 0.03, 0.06).translate(0, 0, -0.02), mat: teal },
      { geo: new THREE.BoxGeometry(0.03, 0.34, 0.06).translate(0, 0, -0.02), mat: teal },
    ];

    // CAROM saw: flat toothed steel disc (lies in XZ), coloured hub
    {
      const sh = new THREE.Shape();
      const N = 18;
      for (let i = 0; i < N * 2; i++) {
        const a = (i / (N * 2)) * Math.PI * 2;
        const r = i % 2 ? 0.29 : 0.37;
        const a2 = a + (i % 2 ? 0 : 0.06); // raked teeth
        if (i === 0) sh.moveTo(Math.cos(a2) * r, Math.sin(a2) * r);
        else sh.lineTo(Math.cos(a2) * r, Math.sin(a2) * r);
      }
      const blade = new THREE.ExtrudeGeometry(sh, { depth: 0.035, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.017, 0);
      const orange = new THREE.MeshStandardMaterial({ color: ITEMS.carom.color, roughness: 0.4, emissive: ITEMS.carom.color, emissiveIntensity: 0.35 });
      this.discParts = [
        { geo: blade, mat: steel },
        { geo: new THREE.CylinderGeometry(0.12, 0.12, 0.07, 16), mat: orange },
        { geo: new THREE.CylinderGeometry(0.04, 0.04, 0.09, 8), mat: dark },
        { geo: new THREE.TorusGeometry(0.22, 0.012, 4, 28).rotateX(Math.PI / 2).translate(0, 0.02, 0), mat: orange },
      ];
    }

    // GADFLY drone (forward = +Z): dark pod, X arms, four rotors, lime stripe; lamp added per drone
    {
      const lime = new THREE.MeshStandardMaterial({ color: ITEMS.drone.color, roughness: 0.45, emissive: ITEMS.drone.color, emissiveIntensity: 0.3 });
      const rotorMat = new THREE.MeshBasicMaterial({ color: 0x1a1d22, transparent: true, opacity: 0.35, depthWrite: false });
      this.droneParts = [
        { geo: new RoundedBoxGeometry(0.44, 0.15, 0.52, 2, 0.05), mat: dark },
        { geo: new THREE.BoxGeometry(0.2, 0.02, 0.5).translate(0, 0.085, 0), mat: lime },
        { geo: new THREE.BoxGeometry(1.0, 0.035, 0.06).rotateY(Math.PI / 4), mat: dark },
        { geo: new THREE.BoxGeometry(1.0, 0.035, 0.06).rotateY(-Math.PI / 4), mat: dark },
        { geo: new THREE.BoxGeometry(0.16, 0.08, 0.1).translate(0, -0.1, 0.18), mat: steel }, // sensor chin
      ];
      for (const [x, z] of [[0.35, 0.35], [-0.35, 0.35], [0.35, -0.35], [-0.35, -0.35]]) {
        this.droneParts.push({ geo: new THREE.CylinderGeometry(0.035, 0.035, 0.08, 8).translate(x, 0.04, z), mat: steel });
        this.droneParts.push({ geo: new THREE.CircleGeometry(0.22, 20).rotateX(-Math.PI / 2).translate(x, 0.085, z), mat: rotorMat });
        this.droneParts.push({ geo: new THREE.BoxGeometry(0.42, 0.012, 0.05), mat: lime, rotor: true });
      }
    }

    // MAGPIE claw head (forward = +Z): palm block + three hooked fingers
    {
      const pink = new THREE.MeshStandardMaterial({ color: ITEMS.magnet.color, roughness: 0.4, emissive: ITEMS.magnet.color, emissiveIntensity: 0.35 });
      this.clawParts = [
        { geo: new THREE.CylinderGeometry(0.14, 0.14, 0.12, 16).rotateX(Math.PI / 2), mat: pink }, // magnet pad
        { geo: new THREE.BoxGeometry(0.16, 0.16, 0.14).translate(0, 0, -0.12), mat: dark },
      ];
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const g = new THREE.BoxGeometry(0.035, 0.035, 0.3).translate(0, 0.14, 0.14).rotateZ(a);
        const tip = new THREE.ConeGeometry(0.03, 0.1, 4).rotateX(-Math.PI / 2 - 0.9).translate(0, 0.11, 0.31).rotateZ(a);
        this.clawParts.push({ geo: g, mat: steel }, { geo: tip, mat: steel });
      }
    }

    // oil: near-black, glossy, with an iridescent film sheen
    this.oilMat = new THREE.MeshPhysicalMaterial({
      color: 0x000000,
      roughness: 0.18,
      metalness: 0.0,
      envMapIntensity: 0.12,
      clearcoat: 0.6,
      clearcoatRoughness: 0.05,
      iridescence: 0.55,
      iridescenceIOR: 1.5,
      transparent: true,
      opacity: 0.96,
      emissive: 0xff4a08,
      emissiveIntensity: 0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    for (let i = 0; i < 4; i++) this.puddleGeos.push(puddleGeometry(11 + i * 97));

    this.shieldMat = new THREE.ShaderMaterial({
      vertexShader: SHIELD_VERT,
      fragmentShader: SHIELD_FRAG,
      uniforms: { uTime: { value: 0 }, uFade: { value: 1 }, uColor: { value: new THREE.Color(0x2fd8ff) } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    // aim aids
    this.aidRing = new THREE.Mesh(
      this.markerGeo,
      new THREE.MeshBasicMaterial({ map: this.markerTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff }),
    );
    this.aidRing.renderOrder = 6;
    this.aidRing.visible = false;
    this.aidLine = new THREE.Mesh(
      this.lineGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 }),
    );
    this.aidLine.visible = false;
    this.lockRing = new THREE.Mesh(
      this.markerGeo,
      new THREE.MeshBasicMaterial({ map: this.markerTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }),
    );
    this.lockRing.renderOrder = 6;
    this.lockRing.visible = false;
    this.root.add(this.aidRing, this.aidLine, this.lockRing);

    this.mounts.onRetract = (k, item) => {
      this.onSfx?.('mount_click', k.pos.clone(), k);
      this.onItemEmpty?.(k, item);
    };

    this.placeCrates(pickupSpots);
  }

  // ---------------- crates ----------------
  private clearOfBoxes(x: number, z: number, margin: number) {
    for (const b of this.arena.boxes) {
      if (x > b.minX - margin && x < b.maxX + margin && z > b.minZ - margin && z < b.maxZ + margin) return false;
    }
    return Math.abs(x) < this.arena.half - margin && Math.abs(z) < this.arena.half - margin;
  }

  private placeCrates(spots?: [number, number][]) {
    if (spots && spots.length) {
      for (const [x, z] of spots) this.addCrate(x, z);
      return;
    }
    const h = this.arena.half;
    const cand: [number, number][] = [];
    for (const r of [h * 0.2, h * 0.45, h * 0.62, h * 0.82]) {
      const n = Math.max(6, Math.round(r / 3));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r * 0.13;
        cand.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
    }
    const ok = cand.filter(([x, z]) => this.clearOfBoxes(x, z, 3) && this.arena.spawns.every((s) => Math.hypot(s.x - x, s.z - z) > 5));
    const chosen: [number, number][] = [];
    if (ok.length) chosen.push(ok.reduce((a, b) => (Math.hypot(...a) < Math.hypot(...b) ? a : b)));
    while (chosen.length < CRATE_COUNT && chosen.length < ok.length) {
      let best: [number, number] | null = null;
      let bestD = -1;
      for (const c of ok) {
        const d = Math.min(...chosen.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1])));
        if (d > bestD) {
          bestD = d;
          best = c;
        }
      }
      if (!best || bestD < 1) break;
      chosen.push(best);
    }
    for (const [x, z] of chosen) this.addCrate(x, z);
  }

  private addCrate(x: number, z: number) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const crate = new THREE.Mesh(this.crateGeo, this.crateMat);
    crate.castShadow = true;
    crate.position.y = 1.1;
    crate.rotation.set(0.6, 0, 0.6);
    const halo = new THREE.Mesh(this.haloGeo, this.haloMat);
    halo.position.y = 0.03;
    halo.renderOrder = 5;
    g.add(crate, halo);
    this.root.add(g);
    this.pickups.push({ pos: new THREE.Vector3(x, 1.1, z), active: true, timer: 0, mesh: g });
  }

  private updateCrates(dt: number) {
    const t = this.time;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (!p.active) {
        p.timer -= dt;
        if (p.timer <= 0 && !this.netCrates) {
          p.active = true;
          p.mesh.visible = true;
          this.fx.pickupSparkle(p.pos, 0xffb02e);
        }
        continue;
      }
      const crate = p.mesh.children[0];
      crate.rotation.y = t * 1.4 + i;
      crate.position.y = 1.1 + Math.sin(t * 2.2 + i * 1.7) * 0.15;
      const halo = p.mesh.children[1] as THREE.Mesh;
      halo.scale.setScalar(0.9 + Math.sin(t * 3 + i) * 0.08);
      for (const k of this.karts) {
        if (!k.alive || k.item) continue;
        if (this.netCrates && (!this.netCrates.mine(k) || (this.pendingCrates.get(k)?.until ?? 0) > t)) continue;
        const dx = k.pos.x - p.pos.x;
        const dz = k.pos.z - p.pos.z;
        if (dx * dx + dz * dz < PICKUP_DIST * PICKUP_DIST) {
          if (this.netCrates) {
            // Only the winner gets a roll. Keep driving while waiting for the room's decision.
            this.pendingCrates.set(k, { index: i, until: t + 2 });
            this.netCrates.taken(i, k);
            break;
          }
          const item = randomItem(this.itemPool);
          this.giveItem(k, item);
          p.active = false;
          p.timer = CRATE_RESPAWN;
          p.mesh.visible = false;
          // crate burst: shell fragments + item-coloured sparkle
          this.fx.crateBreak(p.pos, ITEMS[item].color);
          this.fx.pickupSparkle(p.pos, ITEMS[item].color);
          this.onPickup?.(k, item);
          break;
        }
      }
    }
  }

  /** Give an item (with the roulette lock). Use roll=false for instant grants (net / tests). */
  giveItem(k: Kart, item: ItemId, roll = true) {
    k.item = item;
    k.ammo = ITEMS[item].ammo;
    this.charge.delete(k);
    if (roll) {
      this.roll.set(k, ROLL_TIME);
      this.onItemRoll?.(k, item, ROLL_TIME);
    } else {
      this.roll.delete(k);
      this.onItemReady?.(k, item);
    }
  }

  /** Seconds left on the item roulette (0 = usable). */
  rollRemaining(k: Kart) {
    return this.roll.get(k) ?? 0;
  }

  /** LANCE charge 0..1 (for HUD). */
  chargeOf(k: Kart) {
    const c = this.charge.get(k);
    return c === undefined ? 0 : Math.min(1, c / LANCE.full);
  }

  /** True while the kart is spending a committed multi-shot item on its own. */
  autoFiring(k: Kart) {
    return this.auto.has(k);
  }

  /** RAMROD seconds left. */
  ramRemaining(k: Kart) {
    return this.ramTime.get(k) ?? 0;
  }

  /** Who the kart's current item would lock onto right now (HOUND / TOWLINE / DROPSHOT / RIVETERS). */
  aimTarget(k: Kart): Kart | null {
    if (!k.alive || !k.item) return null;
    const f = k.forward();
    // the player's reticle shows the aim-assist pick first (what the shot will actually bend toward)
    if (k === this.aimKart && k.item !== 'mortar') {
      const a = this.assistTarget(k);
      if (a && (k.item === 'blaster' || k.item === 'rocket' || k.item === 'harpoon' || k.item === 'lance' || k.item === 'carom')) return a;
    }
    switch (k.item) {
      case 'rocket': return this.findTarget(k, f, ROCKET.cone, ROCKET.range * 0.75);
      case 'harpoon': return this.findTarget(k, f, HARPOON.assist, HARPOON.range);
      case 'mortar': return this.findTarget(k, f, MORTAR.cone, MORTAR.range);
      case 'blaster': return this.findTarget(k, f, BLASTER.assist, BLASTER.range * 0.6);
      case 'magnet': return this.clawTarget(k);
      default: return null;
    }
  }

  // ---------------- firing ----------------
  /** Fire the kart's current item immediately (for net / bots that bypass fireInputs). */
  useItem(k: Kart, power?: number) {
    if (!k.alive || !k.item || k.ammo <= 0) return;
    const item = k.item;
    this.onFire?.(k, item, k.pos.clone());
    switch (item) {
      case 'rocket': this.fireRocket(k); break;
      case 'blaster': this.fireBlaster(k); break;
      case 'mine': this.dropMine(k); break;
      case 'pulse':
        this.pendingPulse.push({ k, t: PULSE.windup });
        this.fx.implode(k.pos, 5, ITEMS.pulse.color, PULSE.windup);
        break;
      case 'shield':
        k.shieldTime = SHIELD_TIME;
        this.fx.ring(k.pos, 0.5, 3, 0.4, 0x2fd8ff, 3);
        break;
      case 'nitro':
        k.boostTime = NITRO_TIME;
        k.driftBoost = false; // full item boost, not the smaller drift mini-turbo
        k.pitch -= 0.06; // nose lifts on the kick
        this.fx.ring(k.pos, 0.5, 3, 0.35, 0x3cff9e, 2);
        break;
      case 'harpoon': this.fireHarpoon(k); break;
      case 'slick': this.dropSlick(k); break;
      case 'lance': this.fireLance(k, power ?? this.chargeOf(k) * LANCE.full); break;
      case 'mortar': this.fireMortar(k); break;
      case 'ram':
        this.ramTime.set(k, RAM.time);
        k.boostTime = Math.max(k.boostTime, 0.6);
        k.driftBoost = false;
        this.fx.sparks(this.local(k, 0, 0.3, 1.2), 14, 6);
        break;
      case 'carom': this.fireCarom(k); break;
      case 'drone': this.launchDrone(k); break;
      case 'emp':
        this.pendingEmp.push({ k, t: EMP.windup });
        this.fx.implode(k.pos, 6, ITEMS.emp.color, EMP.windup);
        this.fx.ring(k.pos, EMP.radius, EMP.radius * 0.35, EMP.windup, ITEMS.emp.color, 1.4); // the reach, collapsing: a tell for everyone inside
        break;
      case 'magnet': this.fireClaw(k); break;
    }
    k.ammo--;
    if (k.ammo <= 0) {
      k.item = null;
      k.ammo = 0;
    }
  }

  private local(k: Kart, lx: number, ly: number, lz: number, out = new THREE.Vector3()) {
    const c = Math.cos(k.yaw);
    const s = Math.sin(k.yaw);
    return out.set(k.pos.x + lx * c + lz * s, k.pos.y + ly, k.pos.z - lx * s + lz * c);
  }

  /** Shot feel: nose pitches up and a small shove backwards (skipped for remote karts). */
  private recoil(k: Kart, pitch: number, back: number) {
    k.pitch -= pitch;
    if (this.remote.has(k) || back <= 0) return;
    const f = k.forward();
    k.impulse(-f.x * back * k.spec.mass, -f.y * back * k.spec.mass);
  }

  private fireRocket(k: Kart) {
    const f = k.forward();
    const pos = this.local(k, 0.45, 0.75, 1.2);
    const as = this.assistAim(k, pos, ROCKET.speed);
    const target = as?.target ?? this.findTarget(k, f, ROCKET.cone, ROCKET.range);
    const mesh = new THREE.Group();
    for (const p of this.rocketParts) {
      const m = new THREE.Mesh(p.geo, p.mat);
      m.castShadow = true;
      mesh.add(m);
    }
    mesh.position.copy(pos);
    this.root.add(mesh);
    this.rockets.push({ owner: k, target, pos, dir: as ? as.dir : f.clone(), t: 0, warn: 0, mesh });
    this.fx.muzzleFlash(pos, new THREE.Vector3(f.x, 0, f.y));
    // back-blast out of the pod
    this.fx.boostFlame(this.local(k, 0.45, 0.75, -0.4), new THREE.Vector3(-f.x, 0.1, -f.y));
    for (let i = 0; i < 4; i++) this.fx.tireSmoke(this.local(k, 0.45, 0.4, -0.6 - i * 0.3));
    this.fx.flash(pos, 150, 0.15, 0xffa04a);
    this.recoil(k, 0.07, 2.5);
  }

  private findTarget(k: Kart, f: THREE.Vector2, cone: number, range: number) {
    let best: Kart | null = null;
    let bestScore = Infinity;
    for (const o of this.karts) {
      if (o === k || !o.alive || !isEnemy(k, o)) continue; // team modes: never home in on a teammate
      const dx = o.pos.x - k.pos.x;
      const dz = o.pos.z - k.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > range || d < 0.01) continue;
      const cos = (dx * f.x + dz * f.y) / d;
      if (cos < cone) continue;
      const score = d * (2 - cos);
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    return best;
  }

  /**
   * Player aim assist: assisted heading for a forward shot fired from `from` at `speed` m/s
   * (Infinity = hitscan). Returns null for non-player karts or when nothing is in the cone.
   */
  private assistAim(k: Kart, from: THREE.Vector3, speed: number): { dir: THREE.Vector2; target: Kart } | null {
    if (k !== this.aimKart) return null;
    const t = this.assistTarget(k);
    if (!t) return null;
    const f = k.forward();
    const d0 = Math.hypot(t.pos.x - from.x, t.pos.z - from.z);
    const u = Math.min(1, d0 / AIM_ASSIST.range);
    const lead = Number.isFinite(speed) ? Math.min(AIM_ASSIST.leadMax, d0 / speed) * (AIM_ASSIST.leadNear + (AIM_ASSIST.leadFar - AIM_ASSIST.leadNear) * u) : 0;
    const px = t.pos.x + t.vel.x * lead - from.x;
    const pz = t.pos.z + t.vel.y * lead - from.z;
    const cur = Math.atan2(f.x, f.y);
    let diff = Math.atan2(px, pz) - cur;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const lim = AIM_ASSIST.cone * AIM_ASSIST.keepCone; // a held lock may sit a little outside the acquire cone
    const a = cur + THREE.MathUtils.clamp(diff, -lim, lim);
    return { dir: new THREE.Vector2(Math.sin(a), Math.cos(a)), target: t };
  }

  /** Current aim-assist pick for the player (sticky; refreshed once per frame in update()). */
  private assistTarget(k: Kart): Kart | null {
    return k === this.aimKart && k.alive ? this.assistCur : null;
  }

  /** Aim-assist target the reticle / ground ring follow (null = none). */
  assistLock(): Kart | null {
    return this.assistCur;
  }

  /** Can `k` assist-aim at `o` within cos-cone `cone` / `range`? Returns the crosshair score or -1. */
  private assistScore(k: Kart, o: Kart, f: THREE.Vector2, cone: number, range: number) {
    if (o === k || !o.alive || o.invulnTime > 0 || !isEnemy(k, o)) return -1;
    const dx = o.pos.x - k.pos.x;
    const dz = o.pos.z - k.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > range || d < 0.01) return -1;
    const cos = (dx * f.x + dz * f.y) / d;
    if (cos < cone) return -1;
    if (this.traceWalls(k.pos.x, k.pos.z, dx / d, dz / d, d).t < d - KART_RADIUS) return -1; // no LOS
    return d * (2 - cos);
  }

  /**
   * Picks the player's assist target: closest-to-crosshair enemy in the cone with line of sight.
   * Hysteresis: the current pick stays valid in a wider cone / range, and a different kart has to
   * be the better pick for `AIM_ASSIST.stick` s before the lock moves to it (no flicker).
   */
  private updateAssist(dt: number) {
    const k = this.aimKart;
    if (!k || !k.alive) {
      this.assistCur = null;
      this.assistCand = null;
      return;
    }
    const f = k.forward();
    const cone = Math.cos(AIM_ASSIST.cone);
    let best: Kart | null = null;
    let bestScore = Infinity;
    for (const o of this.karts) {
      const sc = this.assistScore(k, o, f, cone, AIM_ASSIST.range);
      if (sc >= 0 && sc < bestScore) {
        bestScore = sc;
        best = o;
      }
    }
    const cur = this.assistCur;
    const keep = cur && this.assistScore(k, cur, f, Math.cos(AIM_ASSIST.cone * AIM_ASSIST.keepCone), AIM_ASSIST.range * 1.1) >= 0;
    if (!keep) {
      this.assistCur = best;
      this.assistCand = null;
    } else if (best && best !== cur) {
      if (this.assistCand !== best) {
        this.assistCand = best;
        this.assistCandT = 0;
      }
      this.assistCandT += dt;
      if (this.assistCandT >= AIM_ASSIST.stick) {
        this.assistCur = best;
        this.assistCand = null;
      }
    } else this.assistCand = null;
  }

  private fireBlaster(k: Kart) {
    const side = (this.barrel.get(k) ?? 1) * -1;
    this.barrel.set(k, side);
    const f = k.forward();
    const muzzle = this.local(k, side * 0.42, 0.62, 1.15);
    let dx = f.x;
    let dz = f.y;
    // player: shared aim assist; bots: their light snap toward karts close to the crosshair
    const as = this.assistAim(k, muzzle, Infinity);
    const t = as ? null : this.findTarget(k, f, BLASTER.assist, BLASTER.range);
    if (as) {
      dx = as.dir.x;
      dz = as.dir.y;
    } else if (t) {
      const ax = t.pos.x - muzzle.x;
      const az = t.pos.z - muzzle.z;
      const d = Math.hypot(ax, az);
      if (d > 1e-3) {
        dx = ax / d;
        dz = az / d;
      }
    }
    const sa = (Math.random() - 0.5) * 2 * BLASTER.spread;
    const c = Math.cos(sa);
    const s = Math.sin(sa);
    [dx, dz] = [dx * c + dz * s, -dx * s + dz * c];

    const hit = this.raycast(muzzle.x, muzzle.z, dx, dz, BLASTER.range, k);
    this.shootDronesAlong(k, muzzle.x, muzzle.z, dx, dz, hit.t);
    const end = new THREE.Vector3(muzzle.x + dx * hit.t, muzzle.y - 0.1 * (hit.t / BLASTER.range), muzzle.z + dz * hit.t);
    if (hit.kart) end.y = 0.6;
    this.fx.muzzleFlash(muzzle, new THREE.Vector3(dx, 0, dz));
    if (as) this.bentTracer(muzzle, end, f, ITEMS.blaster.color, 0.08);
    else this.fx.tracer(muzzle, end, ITEMS.blaster.color, 0.08);
    // brass flies out sideways and back
    const rx = f.y * side;
    const rz = -f.x * side;
    this.fx.casing(this.local(k, side * 0.5, 0.65, 0.75), rx * 3 - f.x * 1.5 + k.vel.x, rz * 3 - f.y * 1.5 + k.vel.y);
    this.mounts.spin.set(k, 40);
    this.recoil(k, 0.012, 0);
    if (hit.kart) {
      const hk = hit.kart;
      if (this.damage(k, hk, BLASTER.dmg, 'blaster', dx * 3, dz * 3)) this.fx.sparks(end, 8, 7);
    } else if (hit.t < BLASTER.range) {
      this.fx.sparks(end, 6, 6);
    }
  }

  /**
   * Assisted shot read: the tracer leaves the muzzle along the kart's nose and curves onto the
   * assisted line (quadratic bezier, 4 segments), so the player can see the assist pulling the shot.
   */
  private bentTracer(a: THREE.Vector3, b: THREE.Vector3, f: THREE.Vector2, color: string, life: number, width?: number, intensity?: number) {
    const len = a.distanceTo(b);
    const cx = a.x + f.x * len * 0.4;
    const cz = a.z + f.y * len * 0.4;
    const cy = a.y + (b.y - a.y) * 0.4;
    let prev = a;
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      const u = 1 - t;
      const p = new THREE.Vector3(
        u * u * a.x + 2 * u * t * cx + t * t * b.x,
        u * u * a.y + 2 * u * t * cy + t * t * b.y,
        u * u * a.z + 2 * u * t * cz + t * t * b.z,
      );
      this.fx.tracer(prev, p, color, life, width, intensity);
      prev = p;
    }
  }

  /** 2D ray vs karts / boxes / perimeter. Returns distance and kart hit (if any). */
  raycast(ox: number, oz: number, dx: number, dz: number, maxT: number, ignore?: Kart) {
    const w = this.traceWalls(ox, oz, dx, dz, maxT);
    let tBest = w.t;
    let kart: Kart | null = null;
    for (const k of this.karts) {
      if (k === ignore || !k.alive) continue;
      const px = k.pos.x - ox;
      const pz = k.pos.z - oz;
      const tc = px * dx + pz * dz;
      if (tc < 0) continue;
      const d2 = px * px + pz * pz - tc * tc;
      const R = KART_RADIUS * 0.9;
      if (d2 > R * R) continue;
      const t = tc - Math.sqrt(R * R - d2);
      if (t < tBest) {
        tBest = Math.max(0, t);
        kart = k;
      }
    }
    return { t: tBest, kart };
  }

  /** 2D ray vs perimeter + boxes only. Returns distance and surface normal. */
  traceWalls(ox: number, oz: number, dx: number, dz: number, maxT: number) {
    let t = maxT;
    let nx = 0;
    let nz = 0;
    const h = this.arena.half;
    if (dx > 1e-6 && (h - ox) / dx < t) { t = (h - ox) / dx; nx = -1; nz = 0; }
    if (dx < -1e-6 && (-h - ox) / dx < t) { t = (-h - ox) / dx; nx = 1; nz = 0; }
    if (dz > 1e-6 && (h - oz) / dz < t) { t = (h - oz) / dz; nx = 0; nz = -1; }
    if (dz < -1e-6 && (-h - oz) / dz < t) { t = (-h - oz) / dz; nx = 0; nz = 1; }
    const ix = 1 / dx;
    const iz = 1 / dz;
    for (const b of this.arena.boxes) {
      const ax = (b.minX - ox) * ix;
      const cx = (b.maxX - ox) * ix;
      const az = (b.minZ - oz) * iz;
      const cz = (b.maxZ - oz) * iz;
      const tx0 = Math.min(ax, cx);
      const tz0 = Math.min(az, cz);
      const t0 = Math.max(0, tx0, tz0);
      const t1 = Math.min(t, Math.max(ax, cx), Math.max(az, cz));
      if (t0 <= t1 && t0 < t) {
        t = t0;
        if (tx0 > tz0) { nx = dx > 0 ? -1 : 1; nz = 0; } else { nx = 0; nz = dz > 0 ? -1 : 1; }
      }
    }
    return { t: Math.max(0, t), nx, nz };
  }

  private dropMine(k: Kart) {
    if (this.mines.length >= MINE.max) this.removeMine(this.mines[0]);
    const pos = this.local(k, 0, 0, -2.1);
    pos.y = 0.09;
    const p = this.mineParts;
    const mesh = new THREE.Group();
    const body = new THREE.Mesh(p.body, p.mBody);
    body.castShadow = true;
    const ring = new THREE.Mesh(p.ring, p.mRing);
    ring.position.y = 0.02;
    const led = new THREE.Mesh(p.led, p.mLed.clone());
    led.position.y = 0.12;
    mesh.add(body, ring, led);
    mesh.position.copy(pos);
    this.root.add(mesh);
    this.mines.push({ owner: k, pos, t: 0, armed: false, mesh, light: led });
    this.fx.sparks(pos, 5, 3);
    this.fx.ring(pos, 0.3, 1.6, 0.3, ITEMS.mine.color, 2);
  }

  private removeMine(m: Mine) {
    const i = this.mines.indexOf(m);
    if (i >= 0) this.mines.splice(i, 1);
    this.root.remove(m.mesh);
    (m.light.material as THREE.Material).dispose();
  }

  private firePulse(k: Kart) {
    if (!k.alive) return;
    const c = k.pos.clone();
    this.fx.shockwave(c, PULSE.radius, ITEMS.pulse.color);
    this.onExplode?.(c, 1.2);
    this.igniteNear(c, PULSE.radius, k);
    this.killDronesNear(c, PULSE.radius, k);
    for (const o of this.karts) {
      if (o === k || !o.alive) continue;
      const dx = o.pos.x - c.x;
      const dz = o.pos.z - c.z;
      const d = Math.hypot(dx, dz);
      if (d > PULSE.radius) continue;
      const nx = d > 0.01 ? dx / d : 1;
      const nz = d > 0.01 ? dz / d : 0;
      const kb = PULSE.knock * (1 - (d / PULSE.radius) * 0.5);
      // knockback even through shields (it's a push, not damage)
      if (!this.remote.has(o)) o.impulse(nx * kb, nz * kb);
      this.damage(k, o, PULSE.dmg, 'pulse', 0, 0);
    }
  }

  // ---------------- new weapons ----------------
  private fireHarpoon(k: Kart) {
    const f = k.forward();
    const pos = this.local(k, -0.4, 0.65, 1.1);
    let dir = f.clone();
    const as = this.assistAim(k, pos, HARPOON.speed);
    const t = as ? null : this.findTarget(k, f, HARPOON.assist, HARPOON.range);
    if (as) dir = as.dir;
    else if (t && Math.hypot(t.pos.x - pos.x, t.pos.z - pos.z) > 1e-3) dir = new THREE.Vector2(t.pos.x - pos.x, t.pos.z - pos.z).normalize();
    const head = new THREE.Group();
    for (const p of this.hookParts) head.add(new THREE.Mesh(p.geo, p.mat));
    head.position.copy(pos);
    const cable = new THREE.Mesh(this.cableGeo, this.cableMat);
    this.root.add(head, cable);
    this.hooks.push({ owner: k, pos, dir, travelled: 0, phase: 'fly', t: 0, victim: null, anchor: null, head, cable });
    this.fx.muzzleFlash(pos, new THREE.Vector3(dir.x, 0, dir.y));
    this.recoil(k, 0.04, 1.5);
  }

  private dropSlick(k: Kart) {
    if (this.slicks.length >= SLICK.max) this.removeSlick(this.slicks[0]);
    const pos = this.local(k, 0, 0.02, -3.2);
    pos.y = 0.025;
    const mesh = new THREE.Mesh(this.puddleGeos[Math.floor(Math.random() * this.puddleGeos.length)], this.oilMat.clone());
    mesh.position.copy(pos);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    mesh.scale.setScalar(0.2);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    this.root.add(mesh);
    this.slicks.push({ owner: k, pos, r: SLICK.radius, t: 0, burning: 0, igniter: null, tick: 0, mesh });
    // glug: dark droplets
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      this.fx.emitSmoke({
        x: pos.x, y: 0.4, z: pos.z, vx: Math.cos(a) * 3, vy: 2, vz: Math.sin(a) * 3, life: 0.4, size0: 0.25, size1: 0.1,
        c0: new THREE.Color(0.02, 0.02, 0.03), c1: new THREE.Color(0.02, 0.02, 0.03), alpha: 0.9, grav: -12,
      });
    }
  }

  private removeSlick(s: Slick) {
    const i = this.slicks.indexOf(s);
    if (i >= 0) this.slicks.splice(i, 1);
    this.root.remove(s.mesh);
    s.mesh.geometry.dispose(); // one puddle shape per slick (puddleGeometry)
    (s.mesh.material as THREE.Material).dispose();
  }

  /** Explosions / pulses near a slick set it ablaze. */
  private igniteNear(pos: THREE.Vector3, radius: number, by: Kart | null) {
    for (const s of this.slicks) {
      if (s.burning > 0) continue;
      if (Math.hypot(s.pos.x - pos.x, s.pos.z - pos.z) < s.r + radius) {
        s.burning = SLICK.burn;
        s.igniter = by;
        this.fx.ring(s.pos, 0.5, s.r * 1.3, 0.4, 0xff7a1e, 3);
        this.fx.flash(s.pos, 200, 0.5, 0xff7a1e);
        this.onSfx?.('ignite', s.pos.clone(), by);
      }
    }
  }

  /** Explosion + hooks + slick ignition in one place. */
  private boom(pos: THREE.Vector3, scale: number, by: Kart | null) {
    this.fx.explosion(pos, scale);
    this.onExplode?.(pos.clone(), scale);
    this.igniteNear(pos, SLICK.igniteR * scale, by);
    this.killDronesNear(pos, 2.5 * scale, by);
  }

  private fireLance(k: Kart, chargeSec: number) {
    const c = THREE.MathUtils.clamp((chargeSec - LANCE.min) / (LANCE.full - LANCE.min), 0, 1);
    const dmg = Math.round(LANCE.dmgMin + (LANCE.dmgMax - LANCE.dmgMin) * c);
    const f = k.forward();
    const start = this.local(k, 0.4, 0.68, 1.1);
    let ox = start.x;
    let oz = start.z;
    const as = this.assistAim(k, start, Infinity);
    let dx = as ? as.dir.x : f.x;
    let dz = as ? as.dir.y : f.y;
    let remaining = LANCE.range;
    const hitSet = new Set<Kart>();
    const a = start.clone();
    for (let seg = 0; seg < 2 && remaining > 0.5; seg++) {
      const w = this.traceWalls(ox, oz, dx, dz, remaining);
      // pierce: every kart along this segment
      for (const o of this.karts) {
        if (!o.alive || hitSet.has(o) || (o === k && seg === 0)) continue;
        const px = o.pos.x - ox;
        const pz = o.pos.z - oz;
        const tc = px * dx + pz * dz;
        if (tc < 0 || tc > w.t) continue;
        const d2 = px * px + pz * pz - tc * tc;
        if (d2 > KART_RADIUS * KART_RADIUS) continue;
        hitSet.add(o);
        const hp = new THREE.Vector3(o.pos.x, 0.6, o.pos.z);
        this.fx.sparks(hp, 16, 9, new THREE.Color(ITEMS.lance.color).multiplyScalar(5));
        this.damage(k, o, dmg, 'lance', dx * (6 + 12 * c), dz * (6 + 12 * c));
      }
      this.shootDronesAlong(k, ox, oz, dx, dz, w.t);
      const b = new THREE.Vector3(ox + dx * w.t, 0.68, oz + dz * w.t);
      this.fx.beam(a, b, ITEMS.lance.color, c);
      if (w.t >= remaining - 1e-3) break;
      // bounce
      this.fx.sparks(b, 12, 8, new THREE.Color(ITEMS.lance.color).multiplyScalar(5));
      this.fx.flash(b, 120, 0.2, ITEMS.lance.color);
      remaining -= w.t;
      const dot = dx * w.nx + dz * w.nz;
      dx -= 2 * dot * w.nx;
      dz -= 2 * dot * w.nz;
      ox = b.x + dx * 0.05;
      oz = b.z + dz * 0.05;
      a.copy(b);
    }
    this.fx.muzzleFlash(start, new THREE.Vector3(f.x, 0, f.y));
    this.fx.flash(start, 120 + 200 * c, 0.2, ITEMS.lance.color);
    this.recoil(k, 0.03 + 0.07 * c, 1 + 3 * c);
    this.charge.delete(k);
  }

  private fireMortar(k: Kart) {
    const f = k.forward();
    const from = this.local(k, -0.3, 0.8, -0.5);
    const t = this.findTarget(k, f, MORTAR.cone, MORTAR.range);
    const to = new THREE.Vector3();
    if (t) to.set(t.pos.x + t.vel.x * MORTAR.flight, 0, t.pos.z + t.vel.y * MORTAR.flight);
    else to.set(k.pos.x + f.x * MORTAR.fallback + k.vel.x * 0.5, 0, k.pos.z + f.y * MORTAR.fallback + k.vel.y * 0.5);
    const lim = this.arena.half - 1;
    to.x = THREE.MathUtils.clamp(to.x, -lim, lim);
    to.z = THREE.MathUtils.clamp(to.z, -lim, lim);
    const mesh = new THREE.Group();
    for (const p of this.shellParts) {
      const m = new THREE.Mesh(p.geo, p.mat);
      m.castShadow = true;
      mesh.add(m);
    }
    mesh.position.copy(from);
    const marker = new THREE.Mesh(
      this.markerGeo,
      new THREE.MeshBasicMaterial({ map: this.markerTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: new THREE.Color(ITEMS.mortar.color).multiplyScalar(1.5) }),
    );
    marker.position.set(to.x, 0.06, to.z);
    marker.scale.setScalar(MORTAR.radius);
    marker.renderOrder = 7;
    this.root.add(mesh, marker);
    const dist = from.distanceTo(to);
    this.shells.push({ owner: k, from, to, t: 0, h: 6 + dist * 0.15, warn: 0, mesh, marker });
    this.fx.muzzleFlash(from, new THREE.Vector3(f.x * 0.3, 1, f.y * 0.3).normalize());
    for (let i = 0; i < 5; i++) this.fx.tireSmoke(from);
    this.recoil(k, -0.05, 0); // tail squats
  }

  // ---------------- weapons wave 3: CAROM / GADFLY / STATIC / MAGPIE ----------------
  private fireCarom(k: Kart) {
    while (this.discs.length >= CAROM.max) this.removeDisc(this.discs[0]);
    const f = k.forward();
    const pos = this.local(k, 0, CAROM.y, 1.3);
    const as = this.assistAim(k, pos, CAROM.speed);
    const mesh = new THREE.Group();
    for (const p of this.discParts) {
      const m = new THREE.Mesh(p.geo, p.mat);
      m.castShadow = true;
      mesh.add(m);
    }
    mesh.position.copy(pos);
    mesh.scale.setScalar(1.6); // reads at chase-cam distance
    this.root.add(mesh);
    this.discs.push({ owner: k, pos, dir: as ? as.dir : f.clone(), t: 0, bounces: 0, mesh });
    this.fx.sparks(pos, 10, 7);
    this.fx.flash(pos, 90, 0.12, ITEMS.carom.color);
    this.recoil(k, 0.03, 1.2);
  }

  private removeDisc(d: Disc) {
    const i = this.discs.indexOf(d);
    if (i >= 0) this.discs.splice(i, 1);
    this.root.remove(d.mesh);
  }

  private updateDiscs(dt: number) {
    for (let i = this.discs.length - 1; i >= 0; i--) {
      const d = this.discs[i];
      d.t += dt;
      let step = CAROM.speed * dt;
      let dead = d.t > CAROM.life;
      // walls: reflect (up to CAROM.bounces), each bounce makes it hit harder
      for (let n = 0; n < 2 && !dead && step > 1e-4; n++) {
        const w = this.traceWalls(d.pos.x, d.pos.z, d.dir.x, d.dir.y, step);
        // karts along this leg (the owner only after the first bounce)
        let hit: Kart | null = null;
        let hitT = w.t + 1e-3;
        for (const o of this.karts) {
          if (!o.alive || (o === d.owner && d.bounces === 0)) continue;
          const px = o.pos.x - d.pos.x;
          const pz = o.pos.z - d.pos.z;
          const tc = px * d.dir.x + pz * d.dir.y;
          if (tc < -CAROM.hitR || tc > w.t + CAROM.hitR) continue;
          if (px * px + pz * pz - tc * tc > CAROM.hitR * CAROM.hitR) continue;
          const t = Math.max(0, tc);
          if (t < hitT) {
            hitT = t;
            hit = o;
          }
        }
        // drones in the way get sawn out of the air
        this.shootDronesAlong(d.owner, d.pos.x, d.pos.z, d.dir.x, d.dir.y, Math.min(w.t, hitT));
        if (hit) {
          d.pos.x += d.dir.x * hitT;
          d.pos.z += d.dir.y * hitT;
          const dmg = CAROM.dmg + CAROM.perBounce * d.bounces;
          const hp = new THREE.Vector3(hit.pos.x, 0.6, hit.pos.z);
          this.fx.sparks(hp, 22, 10, new THREE.Color(ITEMS.carom.color).multiplyScalar(4));
          this.fx.flash(hp, 110, 0.15, ITEMS.carom.color);
          this.damage(d.owner, hit, dmg, 'carom', d.dir.x * CAROM.knock, d.dir.y * CAROM.knock);
          dead = true;
          break;
        }
        if (w.t < step) {
          d.pos.x += d.dir.x * w.t;
          d.pos.z += d.dir.y * w.t;
          step -= w.t;
          d.bounces++;
          const hp = new THREE.Vector3(d.pos.x, CAROM.y, d.pos.z);
          this.fx.sparks(hp, 14, 8);
          this.onSfx?.('carom_bounce', hp, d.owner);
          if (d.bounces > CAROM.bounces) {
            dead = true;
            break;
          }
          const dot = d.dir.x * w.nx + d.dir.y * w.nz;
          d.dir.x -= 2 * dot * w.nx;
          d.dir.y -= 2 * dot * w.nz;
          d.pos.x += d.dir.x * 0.05;
          d.pos.z += d.dir.y * 0.05;
          this.fx.ring(hp, 0.2, 1.2, 0.25, ITEMS.carom.color, 1.5);
        } else {
          d.pos.x += d.dir.x * step;
          d.pos.z += d.dir.y * step;
          step = 0;
        }
      }
      if (dead) {
        this.fx.sparks(new THREE.Vector3(d.pos.x, CAROM.y, d.pos.z), 10, 6);
        this.removeDisc(d);
        continue;
      }
      d.pos.y = CAROM.y;
      d.mesh.position.copy(d.pos);
      d.mesh.rotation.set(0, d.t * -38, 0); // saw spin; read as a blur, not a strobe
      // a thin hot trail that brightens with every bounce
      this.fx.trail(d.pos, ITEMS.carom.color, false);
      if (d.bounces > 0 && Math.random() < 0.5) this.fx.sparks(d.pos, 1, 3);
    }
  }

  /** Nearest valid drone target from `from` (enemy of owner, alive, in range). Keeps `cur` unless clearly worse. */
  private droneTarget(from: THREE.Vector3, owner: Kart, cur: Kart | null): Kart | null {
    let best: Kart | null = null;
    let bestD = DRONE.range;
    for (const o of this.karts) {
      if (o === owner || !o.alive || o.invulnTime > 0 || !isEnemy(owner, o)) continue;
      let d = Math.hypot(o.pos.x - from.x, o.pos.z - from.z);
      if (o === cur) d *= 0.75; // stick to the current mark
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  private launchDrone(k: Kart) {
    while (this.drones.length >= DRONE.max) this.destroyDrone(this.drones[0], null);
    const f = k.forward();
    const pos = this.local(k, 0, 1.0, -0.6);
    const mesh = new THREE.Group();
    const rotors: THREE.Object3D[] = [];
    for (const p of this.droneParts) {
      const m = new THREE.Mesh(p.geo, p.mat);
      m.castShadow = !p.rotor;
      if (p.rotor) rotors.push(m);
      mesh.add(m);
    }
    // rotor blades sit on the hubs (the shared geo is centred)
    [[0.35, 0.35], [-0.35, 0.35], [0.35, -0.35], [-0.35, -0.35]].forEach(([x, z], i) => rotors[i].position.set(x, 0.09, z));
    const lamp = new THREE.Mesh(this.droneLampGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    lamp.position.set(0, -0.1, 0.26);
    mesh.add(lamp);
    mesh.position.copy(pos);
    mesh.scale.setScalar(1.5); // reads at chase-cam distance
    this.root.add(mesh);
    this.drones.push({ owner: k, pos, dir: f.clone(), t: 0, target: null, retarget: 0, warn: 0, mesh, lamp, rotors });
    for (let i = 0; i < 4; i++) this.fx.tireSmoke(this.local(k, 0, 0.6, -0.8));
    this.fx.ring(pos, 0.3, 1.6, 0.3, ITEMS.drone.color, 1.5);
  }

  private destroyDrone(dr: Drone, by: Kart | null, explode = false) {
    const i = this.drones.indexOf(dr);
    if (i < 0) return;
    this.drones.splice(i, 1);
    this.root.remove(dr.mesh);
    (dr.lamp.material as THREE.Material).dispose();
    if (explode) return; // caller does the blast
    // shot down / fizzled: small pop + falling scrap, no damage
    this.fx.sparks(dr.pos, 18, 8, new THREE.Color(ITEMS.drone.color).multiplyScalar(3));
    this.fx.crateBreak(dr.pos, ITEMS.drone.color);
    this.fx.flash(dr.pos, 80, 0.12, ITEMS.drone.color);
    this.onSfx?.('drone_down', dr.pos.clone(), by);
  }

  /** Hitscan / sweep vs drones: kills enemy drones within DRONE.shotR of the segment. */
  private shootDronesAlong(shooter: Kart | null, ox: number, oz: number, dx: number, dz: number, len: number) {
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const dr = this.drones[i];
      if (shooter && !isEnemy(shooter, dr.owner)) continue;
      const px = dr.pos.x - ox;
      const pz = dr.pos.z - oz;
      const tc = px * dx + pz * dz;
      if (tc < 0 || tc > len) continue;
      if (px * px + pz * pz - tc * tc < DRONE.shotR * DRONE.shotR) this.destroyDrone(dr, shooter);
    }
  }

  /** Blasts / pulses / STATIC: enemy drones inside `radius` go down. */
  private killDronesNear(pos: THREE.Vector3, radius: number, by: Kart | null) {
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const dr = this.drones[i];
      if (dr.t < 0.15 || (by && !isEnemy(by, dr.owner))) continue;
      if (Math.hypot(dr.pos.x - pos.x, dr.pos.z - pos.z) < radius) this.destroyDrone(dr, by);
    }
  }

  private droneFree(x: number, z: number) {
    const h = this.arena.half - 0.6;
    if (Math.abs(x) > h || Math.abs(z) > h) return false;
    for (const b of this.arena.boxes) if (x > b.minX - 0.4 && x < b.maxX + 0.4 && z > b.minZ - 0.4 && z < b.maxZ + 0.4) return false;
    return true;
  }

  private updateDrones(dt: number) {
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const dr = this.drones[i];
      if (!dr) continue; // a drone blast this frame took out others further down the list
      dr.t += dt;
      if (!dr.owner.alive && dr.t > DRONE.arm) dr.t = Math.max(dr.t, DRONE.life - 1.2); // pilot gone: wind down fast
      if (dr.t > DRONE.life) {
        this.destroyDrone(dr, null);
        continue;
      }
      // hunt: retarget twice a second, sticky
      dr.retarget -= dt;
      if (dr.target && (!dr.target.alive || dr.target.invulnTime > 0)) dr.target = null;
      if (dr.t > DRONE.arm && dr.retarget <= 0) {
        dr.retarget = 0.5;
        dr.target = this.droneTarget(dr.pos, dr.owner, dr.target);
      }
      const tg = dr.target;
      if (tg && dr.t > DRONE.arm) {
        const want = Math.atan2(tg.pos.x - dr.pos.x, tg.pos.z - dr.pos.z);
        const cur = Math.atan2(dr.dir.x, dr.dir.y);
        let diff = want - cur;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        const na = cur + THREE.MathUtils.clamp(diff, -DRONE.turn * dt, DRONE.turn * dt);
        dr.dir.set(Math.sin(na), Math.cos(na));
        dr.warn -= dt;
        if (dr.warn <= 0) {
          dr.warn = 0.45;
          this.onIncoming?.(tg, dr.pos.clone(), 'drone');
        }
      }
      // fly; slide along cover instead of dying on it (it is slow, it should still be a threat)
      const sp = DRONE.speed * Math.min(1, 0.4 + dr.t * 1.5);
      const nx = dr.pos.x + dr.dir.x * sp * dt;
      const nz = dr.pos.z + dr.dir.y * sp * dt;
      if (this.droneFree(nx, nz)) {
        dr.pos.x = nx;
        dr.pos.z = nz;
      } else if (this.droneFree(nx, dr.pos.z)) dr.pos.x = nx;
      else if (this.droneFree(dr.pos.x, nz)) dr.pos.z = nz;
      // dive at the end: drops from cruise height onto the mark
      const dist = tg ? Math.hypot(tg.pos.x - dr.pos.x, tg.pos.z - dr.pos.z) : 99;
      const wantY = dr.t < DRONE.arm ? 1.0 + dr.t : dist < 5 ? 0.7 + dist * 0.15 : DRONE.y;
      dr.pos.y += (wantY + Math.sin(dr.t * 5) * 0.06 - dr.pos.y) * Math.min(1, dt * 6);
      dr.mesh.position.copy(dr.pos);
      dr.mesh.rotation.set(0.25, Math.atan2(dr.dir.x, dr.dir.y), 0); // nose-down cruise attitude
      for (const r of dr.rotors) r.rotation.y += dt * 55;
      const lm = dr.lamp.material as THREE.MeshBasicMaterial;
      const rate = tg ? 4 + Math.max(0, 20 - dist) : 2;
      const on = Math.sin(dr.t * rate * Math.PI) > 0;
      lm.color.setRGB(on ? 6 : 0.3, on ? 1.2 : 0.05, on ? 0.6 : 0.05);
      // contact: any enemy kart
      if (dr.t < DRONE.arm) continue;
      let hit: Kart | null = null;
      for (const o of this.karts) {
        if (o === dr.owner || !o.alive || !isEnemy(dr.owner, o)) continue;
        if (Math.hypot(o.pos.x - dr.pos.x, o.pos.z - dr.pos.z) < DRONE.hitR) {
          hit = o;
          break;
        }
      }
      if (hit) {
        this.destroyDrone(dr, dr.owner, true);
        const p = new THREE.Vector3(dr.pos.x, 0.7, dr.pos.z);
        this.boom(p, 0.85, dr.owner);
        this.damage(dr.owner, hit, DRONE.dmg, 'drone', dr.dir.x * DRONE.knock, dr.dir.y * DRONE.knock);
        this.splash(p, DRONE.splash, DRONE.splashDmg, dr.owner, 'drone', hit, 8);
      }
    }
  }

  /** STATIC burst (after the windup). */
  private fireEmp(k: Kart) {
    if (!k.alive) return;
    const c = k.pos.clone();
    // solid-shape read, no bloom wash: two hard rings + a short crackle on the mast
    this.fx.ring(c, 0.5, EMP.radius, 0.5, ITEMS.emp.color, 2.2);
    this.fx.ring(c, 0.3, EMP.radius * 0.8, 0.35, 0xffffff, 0.9);
    this.fx.sparks(new THREE.Vector3(c.x, 1.2, c.z), 18, 9, new THREE.Color(ITEMS.emp.color).multiplyScalar(3));
    this.fx.flash(c, 160, 0.2, ITEMS.emp.color);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
      const r0 = 1.2;
      const r1 = 3 + Math.random() * 2.5;
      const p0 = new THREE.Vector3(c.x + Math.cos(a) * r0, 0.9, c.z + Math.sin(a) * r0);
      const pm = new THREE.Vector3(c.x + Math.cos(a + 0.25) * (r0 + r1) * 0.5, 0.7, c.z + Math.sin(a + 0.25) * (r0 + r1) * 0.5);
      const p1 = new THREE.Vector3(c.x + Math.cos(a) * r1, 0.3, c.z + Math.sin(a) * r1);
      this.fx.tracer(p0, pm, ITEMS.emp.color, 0.16, 0.05, 3);
      this.fx.tracer(pm, p1, ITEMS.emp.color, 0.16, 0.05, 3);
    }
    this.onSfx?.('emp', c.clone(), k);
    // fizzle enemy homing hardware: HOUNDs, GADFLYs, TOWLINE heads
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      if (!isEnemy(k, r.owner) || Math.hypot(r.pos.x - c.x, r.pos.z - c.z) > EMP.radius) continue;
      this.rockets.splice(i, 1);
      this.root.remove(r.mesh);
      this.fx.sparks(r.pos, 14, 6, new THREE.Color(ITEMS.emp.color).multiplyScalar(4));
      this.fx.tireSmoke(r.pos);
    }
    this.killDronesNear(c, EMP.radius, k);
    for (const h of this.hooks) {
      if (h.phase === 'fly' && isEnemy(k, h.owner) && Math.hypot(h.pos.x - c.x, h.pos.z - c.z) < EMP.radius) h.phase = 'back';
    }
    for (const o of this.karts) {
      if (o === k || !o.alive || !isEnemy(k, o)) continue;
      if (Math.hypot(o.pos.x - c.x, o.pos.z - c.z) > EMP.radius) continue;
      if (o.invulnTime > 0) continue;
      // the jam goes through BULWARK: it pops it first
      if (o.shieldTime > 0 && !this.remote.has(o)) {
        o.shieldTime = 0;
        this.fx.shieldHit(new THREE.Vector3(o.pos.x, 0.8, o.pos.z));
      }
      if (!this.damage(k, o, EMP.dmg, 'emp', 0, 0)) continue;
      this.jam.set(o, EMP.jam);
      if (!this.remote.has(o)) {
        o.boostTime = 0;
        this.ramTime.delete(o);
        this.charge.delete(o);
        this.auto.delete(o);
      }
      this.onJam?.(o, EMP.jam);
    }
  }

  /** MAGPIE: who the claw would grab right now (enemy in the cone, in reach, line of sight). */
  private clawTarget(k: Kart): Kart | null {
    const f = k.forward();
    const a = this.assistTarget(k);
    const cands = a ? [a] : [];
    const t = this.findTarget(k, f, MAGNET.cone, MAGNET.range);
    if (t && t !== a) cands.push(t);
    for (const o of cands) {
      const dx = o.pos.x - k.pos.x;
      const dz = o.pos.z - k.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > MAGNET.range || d < 0.01) continue;
      if ((dx * f.x + dz * f.y) / d < MAGNET.cone) continue;
      if (this.traceWalls(k.pos.x, k.pos.z, dx / d, dz / d, d).t < d - KART_RADIUS) continue;
      return o;
    }
    return null;
  }

  private fireClaw(k: Kart) {
    const victim = this.clawTarget(k);
    const f = k.forward();
    const from = this.local(k, 0, 0.7, 1.2);
    const to = victim ? new THREE.Vector3(victim.pos.x, 0.65, victim.pos.z) : (() => {
      const w = this.traceWalls(from.x, from.z, f.x, f.y, MAGNET.range);
      return new THREE.Vector3(from.x + f.x * w.t, 0.65, from.z + f.y * w.t);
    })();
    const head = new THREE.Group();
    for (const p of this.clawParts) head.add(new THREE.Mesh(p.geo, p.mat));
    head.position.copy(from);
    const cable = new THREE.Mesh(this.cableGeo, this.cableMat);
    this.root.add(head, cable);
    this.claws.push({ owner: k, victim, to, t: 0, done: false, head, cable });
    this.fx.muzzleFlash(from, new THREE.Vector3(f.x, 0, f.y));
    this.recoil(k, 0.03, 0.8);
  }

  private clawGrab(c: Claw) {
    const k = c.owner;
    const v = c.victim;
    if (!v || !v.alive || !k.alive) return;
    if (Math.hypot(v.pos.x - k.pos.x, v.pos.z - k.pos.z) > MAGNET.range * 1.3) return;
    const dx = k.pos.x - v.pos.x;
    const dz = k.pos.z - v.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    if (!this.damage(k, v, MAGNET.dmg, 'magnet', (dx / d) * MAGNET.pull, (dz / d) * MAGNET.pull)) return;
    const hp = new THREE.Vector3(v.pos.x, 0.7, v.pos.z);
    this.fx.sparks(hp, 14, 7, new THREE.Color(ITEMS.magnet.color).multiplyScalar(4));
    if (!this.remote.has(v)) v.spinTime = Math.max(v.spinTime, MAGNET.spin);
    // the item in their slot comes back on the cable (ammo and all)
    const stolen = v.item;
    if (stolen) {
      const ammo = v.ammo > 0 ? v.ammo : ITEMS[stolen].ammo;
      if (!this.remote.has(v)) {
        v.item = null;
        v.ammo = 0;
        this.roll.delete(v);
        this.auto.delete(v);
        this.charge.delete(v);
      }
      if (!k.item && !this.remote.has(k)) {
        this.giveItem(k, stolen, false);
        k.ammo = Math.min(ammo, ITEMS[stolen].ammo);
      }
      this.fx.pickupSparkle(hp, ITEMS[stolen].color);
      this.onSfx?.('steal', hp, k);
    }
    this.onSteal?.(k, v, stolen);
    this.onKnockLoose?.(k, v);
  }

  private updateClaws(dt: number) {
    const tmp = new THREE.Vector3();
    for (let i = this.claws.length - 1; i >= 0; i--) {
      const c = this.claws[i];
      c.t += dt;
      const o = c.owner;
      const muzzle = this.local(o, 0, 0.7, 1.1, tmp);
      if (c.victim && c.victim.alive) c.to.set(c.victim.pos.x, 0.65, c.victim.pos.z); // the claw tracks its mark
      if (!c.done && c.t >= MAGNET.out) {
        c.done = true;
        this.clawGrab(c);
      }
      const total = MAGNET.out + MAGNET.back;
      if (c.t >= total || !o.alive) {
        this.root.remove(c.head, c.cable);
        this.claws.splice(i, 1);
        continue;
      }
      const u = c.t < MAGNET.out ? c.t / MAGNET.out : 1 - (c.t - MAGNET.out) / MAGNET.back;
      c.head.position.lerpVectors(muzzle, c.to, u);
      c.head.rotation.set(0, Math.atan2(c.to.x - muzzle.x, c.to.z - muzzle.z), c.t * 3);
      const len = Math.max(0.01, muzzle.distanceTo(c.head.position));
      c.cable.position.copy(muzzle);
      c.cable.lookAt(c.head.position);
      c.cable.scale.set(1, 1, len);
    }
  }

  /** STATIC jam timers + crackle on jammed karts. */
  private updateJam(dt: number) {
    for (const [k, t] of this.jam) {
      const left = t - dt;
      if (left <= 0 || !k.alive) {
        this.jam.delete(k);
        this.jamFx.delete(k);
        continue;
      }
      this.jam.set(k, left);
      let e = (this.jamFx.get(k) ?? 0) - dt;
      if (e <= 0) {
        e = 0.09;
        // a short zig-zag arc somewhere over the kart
        const a = new THREE.Vector3(k.pos.x + (Math.random() - 0.5) * 1.4, 0.5 + Math.random() * 0.7, k.pos.z + (Math.random() - 0.5) * 1.6);
        const b = a.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.7));
        const m = a.clone().lerp(b, 0.5).add(new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.15, (Math.random() - 0.5) * 0.3));
        this.fx.tracer(a, m, ITEMS.emp.color, 0.07, 0.03, 4);
        this.fx.tracer(m, b, ITEMS.emp.color, 0.07, 0.03, 4);
      }
      this.jamFx.set(k, e);
    }
  }

  /** STATIC: seconds of item jam left (0 = free). */
  jamRemaining(k: Kart) {
    return this.jam.get(k) ?? 0;
  }

  // ---------------- damage ----------------
  /**
   * Applies damage + knockback (kx,kz impulse). Returns true if the damage landed.
   * Shield / spawn protection block it entirely.
   */
  damage(attacker: Kart | null, victim: Kart, dmg: number, weapon: ItemId | 'wall', kx = 0, kz = 0): boolean {
    if (!victim.alive || this.ceasefire) return false;
    if (victim.shieldTime > 0 || victim.invulnTime > 0) {
      if (victim.shieldTime > 0) {
        const p = new THREE.Vector3(victim.pos.x, 0.8, victim.pos.z);
        this.fx.shieldHit(p);
        this.onShieldBlock?.(victim, p);
      }
      return false;
    }
    // RAMROD plow takes the sting out of frontal hits
    if ((this.ramTime.get(victim) ?? 0) > 0 && (kx || kz)) {
      const f = victim.forward();
      const kl = Math.hypot(kx, kz);
      if ((kx * f.x + kz * f.y) / kl < -RAM.front) {
        dmg = Math.round(dmg * 0.5);
        this.fx.sparks(this.local(victim, 0, 0.4, 1.3), 10, 6);
      }
    }
    if (weapon !== 'blaster' && weapon !== 'slick') this.fx.sparks(new THREE.Vector3(victim.pos.x, 0.6, victim.pos.z), Math.round(6 + dmg / 6), 7);
    if (this.remote.has(victim)) {
      // authoritative elsewhere: report only
      this.onHit?.(attacker, victim, dmg, weapon);
      return true;
    }
    victim.hp -= dmg;
    if (kx || kz) victim.impulse(kx, kz);
    if (dmg >= BIG_HIT) victim.spinTime = Math.max(victim.spinTime, 0.6);
    if (attacker && attacker !== victim && weapon !== 'wall') this.lastAttacker.set(victim, { k: attacker, w: weapon, t: this.time });
    this.onHit?.(attacker, victim, dmg, weapon);
    if (victim.hp <= 0) this.kill(attacker, victim, weapon);
    return true;
  }

  private kill(killer: Kart | null, victim: Kart, weapon: ItemId | 'wall') {
    victim.hp = 0;
    victim.alive = false;
    victim.mesh.root.visible = false;
    victim.respawnTimer = RESPAWN_TIME;
    victim.deaths++;
    victim.item = null;
    victim.ammo = 0;
    victim.shieldTime = 0;
    victim.boostTime = 0;
    victim.drifting = false;
    victim.vel.set(0, 0);
    this.ramTime.delete(victim);
    this.charge.delete(victim);
    this.roll.delete(victim);
    this.jam.delete(victim);
    this.boom(new THREE.Vector3(victim.pos.x, 0.6, victim.pos.z), 1.6, killer);
    // self-kills: credit whoever damaged them recently, else nobody
    if (killer === victim) {
      const la = this.lastAttacker.get(victim);
      killer = la && this.time - la.t < 5 ? la.k : null;
    }
    if (killer) {
      killer.kills++;
      killer.score += 1;
    }
    this.lastAttacker.delete(victim);
    this.onKill?.(killer, victim, weapon);
  }

  private splash(pos: THREE.Vector3, radius: number, maxDmg: number, owner: Kart | null, weapon: ItemId, skip: Kart | null, knock: number, minDmg = 0) {
    for (const o of this.karts) {
      if (o === skip || !o.alive) continue;
      if (o === owner && (weapon === 'rocket' || weapon === 'mortar' || weapon === 'drone')) continue; // no self-damage from own projectiles
      const dx = o.pos.x - pos.x;
      const dz = o.pos.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const k = 1 - d / radius;
      const nx = d > 0.01 ? dx / d : 0;
      const nz = d > 0.01 ? dz / d : 0;
      this.damage(owner, o, Math.round(minDmg + (maxDmg - minDmg) * k), weapon, nx * knock * k, nz * knock * k);
    }
  }

  private explodeRocket(r: Rocket, hit: Kart | null) {
    this.boom(r.pos, 1, r.owner);
    if (hit) {
      const d = r.dir;
      this.damage(r.owner, hit, ROCKET.dmg, 'rocket', d.x * 14, d.y * 14);
    }
    this.splash(r.pos, ROCKET.splash, ROCKET.splashDmg, r.owner, 'rocket', hit, 10);
    this.root.remove(r.mesh);
  }

  private explodeMine(m: Mine, victim: Kart | null) {
    const p = new THREE.Vector3(m.pos.x, 0.4, m.pos.z);
    this.boom(p, 1.1, m.owner);
    if (victim) this.damage(m.owner, victim, MINE.dmg, 'mine', (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6);
    this.splash(p, MINE.splash, MINE.splashDmg, m.owner, 'mine', victim, 10);
    this.removeMine(m);
  }

  // ---------------- per-frame ----------------
  update(dt: number, fireInputs: Map<Kart, boolean>) {
    this.time += dt;
    this.updateAssist(dt);

    // fire inputs
    for (const k of this.karts) {
      const fire = !!fireInputs.get(k);
      const prev = this.prevFire.get(k) ?? false;
      this.prevFire.set(k, fire);
      if (!fire) this.needRelease.delete(k);
      let cd = (this.cooldown.get(k) ?? 0) - dt;

      // auto-fire ends when the item is spent / swapped or the kart dies
      const au = this.auto.get(k);
      if (au && (!k.alive || k.item !== au)) this.auto.delete(k);

      // item roulette: locked until it lands; a fresh press skips it (and is swallowed)
      let r = this.roll.get(k) ?? 0;
      if (r > 0) {
        r -= dt;
        if (fire && !prev) {
          r = 0;
          // the skip press is swallowed for tap items; auto items (RIVETERS / LANCE) just start
          if (k.item === 'blaster' || k.item === 'lance') this.auto.set(k, k.item);
          else this.needRelease.add(k);
        }
        if (r <= 0) {
          this.roll.delete(k);
          if (k.item) this.onItemReady?.(k, k.item);
        } else this.roll.set(k, r);
      }

      const ready = k.alive && !!k.item && k.spinTime <= 0 && !this.roll.has(k) && !this.needRelease.has(k) && !this.jam.has(k);
      const press = fire && !prev;
      if (ready && k.item === 'lance') {
        // tap = auto-charge to LANCE.auto then fire; hold = charge to full. Remaining ammo repeats.
        const c = this.charge.get(k);
        if (c === undefined) {
          if (press || (this.auto.has(k) && cd <= 0)) {
            this.auto.set(k, 'lance');
            this.charge.set(k, 0);
            this.onCharge?.(k, 'lance');
            this.onSfx?.('lance_charge', k.pos.clone(), k);
          }
        } else {
          const nc = c + dt;
          this.charge.set(k, nc);
          // charging bleeds speed
          if (!this.remote.has(k)) k.vel.multiplyScalar(Math.exp(-LANCE.drag * dt));
          if (nc >= (fire ? LANCE.full : LANCE.auto)) {
            this.useItem(k, nc);
            cd = LANCE.gap;
          }
        }
      } else if (ready && k.item) {
        const gap = AUTO_GAP[k.item] ?? 0;
        // multi-shot: one press commits the whole belt / salvo
        if (press && gap > 0 && k.ammo > 1 && !this.auto.has(k)) {
          this.auto.set(k, k.item);
          cd = 0;
        }
        if (this.auto.has(k)) {
          if (cd <= 0) {
            this.useItem(k);
            cd = gap;
          }
        } else if (press) this.useItem(k);
      }
      if (k.item !== 'lance' || !k.alive) this.charge.delete(k);
      this.cooldown.set(k, Math.max(cd, -1));
    }

    // delayed pulses (anticipation windup)
    for (let i = this.pendingPulse.length - 1; i >= 0; i--) {
      const p = this.pendingPulse[i];
      p.t -= dt;
      if (p.t <= 0) {
        this.pendingPulse.splice(i, 1);
        this.firePulse(p.k);
      }
    }
    for (let i = this.pendingEmp.length - 1; i >= 0; i--) {
      const p = this.pendingEmp[i];
      p.t -= dt;
      if (p.t <= 0) {
        this.pendingEmp.splice(i, 1);
        this.fireEmp(p.k);
      }
    }

    this.updateCrates(dt);
    this.updateRockets(dt);
    this.updateMines(dt);
    this.updateHooks(dt);
    this.updateSlicks(dt);
    this.updateShells(dt);
    this.updateDiscs(dt);
    this.updateDrones(dt);
    this.updateClaws(dt);
    this.updateJam(dt);
    this.updateKarts(dt);
    this.updateLocks();
    this.updateSightLines(dt);
    this.updateAimAid();
    this.updateLockRing(dt);
    this.mounts.update(
      dt,
      this.karts,
      (k) => k.item ?? ((this.ramTime.get(k) ?? 0) > 0 ? 'ram' : null),
      (k) => this.chargeOf(k),
      this.time,
    );
  }

  private updateRockets(dt: number) {
    const h = this.arena.half;
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.t += dt;
      // homing
      if (r.target && !r.target.alive) r.target = null;
      if (r.target && r.t > 0.08) {
        const tx = r.target.pos.x - r.pos.x;
        const tz = r.target.pos.z - r.pos.z;
        const want = Math.atan2(tx, tz);
        const cur = Math.atan2(r.dir.x, r.dir.y);
        let diff = want - cur;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        const rate = ROCKET.turn * (r.owner === this.aimKart ? AIM_ASSIST.rocketTurn : 1);
        const turn = THREE.MathUtils.clamp(diff, -rate * dt, rate * dt);
        const na = cur + turn;
        r.dir.set(Math.sin(na), Math.cos(na));
        r.warn -= dt;
        if (r.warn <= 0) {
          r.warn = 0.45;
          this.onIncoming?.(r.target, r.pos.clone(), 'rocket');
        }
      }
      const step = ROCKET.speed * dt;
      r.pos.x += r.dir.x * step;
      r.pos.z += r.dir.y * step;
      r.pos.y += (0.75 - r.pos.y) * Math.min(1, dt * 4);
      r.mesh.position.copy(r.pos);
      r.mesh.rotation.set(0, Math.atan2(r.dir.x, r.dir.y), r.t * 8);

      // exhaust trail (HOUND orange)
      const back = new THREE.Vector3(r.pos.x - r.dir.x * 0.6, r.pos.y, r.pos.z - r.dir.y * 0.6);
      this.fx.boostFlame(back, new THREE.Vector3(-r.dir.x, 0, -r.dir.y));
      this.fx.trail(back, ITEMS.rocket.color, false);
      this.fx.emitSmoke({
        x: back.x, y: back.y, z: back.z, vy: 0.4, life: 0.9, size0: 0.35, size1: 1.6,
        c0: TRAIL0, c1: TRAIL1, alpha: 0.35, drag: 1, fadeIn: 0.1,
      });

      // collisions
      let hit: Kart | null = null;
      for (const k of this.karts) {
        if (!k.alive || (k === r.owner && r.t < 0.6)) continue;
        const dx = k.pos.x - r.pos.x;
        const dz = k.pos.z - r.pos.z;
        if (dx * dx + dz * dz < (KART_RADIUS + 0.3) ** 2) {
          hit = k;
          break;
        }
      }
      let wall = Math.abs(r.pos.x) > h - 0.2 || Math.abs(r.pos.z) > h - 0.2 || r.t > ROCKET.life;
      if (!wall)
        for (const b of this.arena.boxes)
          if (r.pos.x > b.minX - 0.15 && r.pos.x < b.maxX + 0.15 && r.pos.z > b.minZ - 0.15 && r.pos.z < b.maxZ + 0.15) {
            wall = true;
            break;
          }
      if (hit || wall) {
        this.rockets.splice(i, 1);
        this.explodeRocket(r, hit);
      }
    }
  }

  private updateMines(dt: number) {
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      m.t += dt;
      if (!m.armed && m.t >= MINE.arm) m.armed = true;
      const ledMat = m.light.material as THREE.MeshBasicMaterial;
      if (m.armed) {
        const blink = Math.sin(m.t * 10) > 0.2;
        ledMat.color.setRGB(blink ? 8 : 0.4, blink ? 0.4 : 0.02, blink ? 0.3 : 0.02);
      } else {
        ledMat.color.setRGB(2, 1.6, 0.2);
      }
      if (m.t > MINE.life) {
        this.explodeMine(m, null);
        continue;
      }
      if (!m.armed) continue;
      let victim: Kart | null = null;
      for (const k of this.karts) {
        if (!k.alive) continue;
        if (k === m.owner && m.t < MINE.ownerGrace) continue;
        const dx = k.pos.x - m.pos.x;
        const dz = k.pos.z - m.pos.z;
        if (dx * dx + dz * dz < MINE.trigger * MINE.trigger) {
          victim = k;
          break;
        }
      }
      if (victim) this.explodeMine(m, victim);
    }
  }

  private updateHooks(dt: number) {
    const tmp = new THREE.Vector3();
    for (let i = this.hooks.length - 1; i >= 0; i--) {
      const hk = this.hooks[i];
      const o = hk.owner;
      hk.t += dt;
      const muzzle = this.local(o, -0.4, 0.65, 1.0, tmp);
      let done = !o.alive;
      if (!done && hk.phase === 'fly') {
        const step = HARPOON.speed * dt;
        const w = this.traceWalls(hk.pos.x, hk.pos.z, hk.dir.x, hk.dir.y, step);
        // kart along the step?
        let hitK: Kart | null = null;
        for (const k of this.karts) {
          if (k === o || !k.alive) continue;
          const px = k.pos.x - hk.pos.x;
          const pz = k.pos.z - hk.pos.z;
          const tc = px * hk.dir.x + pz * hk.dir.y;
          if (tc < -0.5 || tc > step + 0.5) continue;
          const d2 = px * px + pz * pz - tc * tc;
          if (d2 < KART_RADIUS * KART_RADIUS) {
            hitK = k;
            break;
          }
        }
        if (hitK) {
          if (this.damage(o, hitK, HARPOON.dmg, 'harpoon', 0, 0)) {
            hk.phase = 'reel';
            hk.t = 0;
            hk.victim = hitK;
            hitK.spinTime = Math.max(hitK.spinTime, 0.4);
            this.fx.sparks(hitK.pos.clone().setY(0.6), 14, 8);
            this.onSfx?.('reel_hit', hitK.pos.clone(), o);
          } else hk.phase = 'back';
        } else if (w.t < step) {
          hk.pos.x += hk.dir.x * w.t;
          hk.pos.z += hk.dir.y * w.t;
          hk.phase = 'swing';
          hk.t = 0;
          hk.anchor = hk.pos.clone();
          this.fx.sparks(hk.pos, 12, 7);
          this.onSfx?.('reel_hit', hk.pos.clone(), o);
        } else {
          hk.pos.x += hk.dir.x * step;
          hk.pos.z += hk.dir.y * step;
          hk.travelled += step;
          if (hk.travelled > HARPOON.range) hk.phase = 'back';
        }
      } else if (!done && hk.phase === 'reel') {
        const v = hk.victim!;
        if (!v.alive || hk.t > HARPOON.pull) done = true;
        else {
          hk.pos.set(v.pos.x, 0.6, v.pos.z);
          const dx = o.pos.x - v.pos.x;
          const dz = o.pos.z - v.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 3) done = true;
          else if (!this.remote.has(v)) {
            const nx = dx / d;
            const nz = dz / d;
            const along = v.vel.x * nx + v.vel.y * nz;
            if (along < HARPOON.pullSpeed) {
              const add = Math.min(HARPOON.pullSpeed - along, 80 * dt);
              v.vel.x += nx * add;
              v.vel.y += nz * add;
            }
          }
        }
      } else if (!done && hk.phase === 'swing') {
        const a = hk.anchor!;
        if (hk.t > HARPOON.swing) done = true;
        else {
          const dx = a.x - o.pos.x;
          const dz = a.z - o.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 3.2) done = true;
          else if (!this.remote.has(o)) {
            const nx = dx / d;
            const nz = dz / d;
            const along = o.vel.x * nx + o.vel.y * nz;
            if (along < HARPOON.swingSpeed) {
              const add = Math.min(HARPOON.swingSpeed - along, 90 * dt);
              o.vel.x += nx * add;
              o.vel.y += nz * add;
            }
          }
        }
      } else if (!done && hk.phase === 'back') {
        // reel back in empty
        const dx = muzzle.x - hk.pos.x;
        const dz = muzzle.z - hk.pos.z;
        const d = Math.hypot(dx, dz);
        const step = 90 * dt;
        if (d < step + 0.3) done = true;
        else {
          hk.pos.x += (dx / d) * step;
          hk.pos.z += (dz / d) * step;
        }
      }
      if (done) {
        if (hk.phase === 'reel' || hk.phase === 'swing') this.fx.sparks(hk.pos, 6, 4);
        this.root.remove(hk.head, hk.cable);
        this.hooks.splice(i, 1);
        continue;
      }
      // visuals: head + taut cable from muzzle
      hk.head.position.set(hk.pos.x, hk.phase === 'fly' || hk.phase === 'back' ? 0.65 : 0.6, hk.pos.z);
      hk.head.rotation.set(0, Math.atan2(hk.pos.x - muzzle.x, hk.pos.z - muzzle.z), 0);
      const end = hk.head.position;
      const len = Math.max(0.01, muzzle.distanceTo(end));
      hk.cable.position.copy(muzzle);
      hk.cable.lookAt(end);
      hk.cable.scale.set(1, 1, len);
    }
  }

  private updateSlicks(dt: number) {
    for (let i = this.slicks.length - 1; i >= 0; i--) {
      const s = this.slicks[i];
      s.t += dt;
      const mat = s.mesh.material as THREE.MeshPhysicalMaterial;
      // spread out quickly, then sit
      const grow = Math.min(1, s.t / 0.35);
      const end = s.burning > 0 ? 1 : Math.min(1, (SLICK.life - s.t) / 1.5);
      s.mesh.scale.setScalar(s.r * (0.2 + 0.8 * (1 - Math.pow(1 - grow, 3))));
      mat.opacity = 0.94 * Math.max(0, end);
      if (s.burning > 0) {
        s.burning -= dt;
        mat.emissiveIntensity = 1.4 + Math.sin(this.time * 23) * 0.4 + Math.sin(this.time * 9) * 0.4;
        mat.color.setRGB(0.02, 0.01, 0.005);
        s.tick -= dt;
        if (Math.random() < dt * 30) this.fx.flames(s.pos, s.r * 0.85);
        if (s.tick <= 0) {
          s.tick = 0.25;
          for (const k of this.karts) {
            if (!k.alive) continue;
            if (Math.hypot(k.pos.x - s.pos.x, k.pos.z - s.pos.z) < s.r) this.damage(s.igniter ?? s.owner, k, Math.round(SLICK.dps * 0.25), 'slick', 0, 0);
          }
        }
        if (s.burning <= 0) {
          this.removeSlick(s);
          continue;
        }
      } else {
        if (s.t > SLICK.life) {
          this.removeSlick(s);
          continue;
        }
        for (const k of this.karts) {
          if (!k.alive || this.remote.has(k)) continue;
          if (k === s.owner && s.t < SLICK.ownerGrace) continue;
          if (Math.hypot(k.pos.x - s.pos.x, k.pos.z - s.pos.z) > s.r * 0.9) continue;
          if (this.time - (this.slickHitAt.get(k) ?? -9) < SLICK.cd) continue;
          if (k.speed < 4 || k.shieldTime > 0) continue;
          this.slickHitAt.set(k, this.time);
          k.spinTime = Math.max(k.spinTime, SLICK.spin);
          k.vel.multiplyScalar(SLICK.slow);
          for (let j = 0; j < 6; j++) this.fx.tireSmoke(k.pos, k.vel);
          this.onSfx?.('wall_hit', k.pos.clone(), s.owner);
          if (s.owner !== k) this.lastAttacker.set(k, { k: s.owner, w: 'slick', t: this.time });
        }
      }
    }
  }

  private updateShells(dt: number) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.t += dt;
      const u = Math.min(1, s.t / MORTAR.flight);
      const x = s.from.x + (s.to.x - s.from.x) * u;
      const z = s.from.z + (s.to.z - s.from.z) * u;
      const y = s.from.y * (1 - u) + 4 * s.h * u * (1 - u);
      const prev = s.mesh.position.clone();
      s.mesh.position.set(x, y, z);
      const vel = s.mesh.position.clone().sub(prev);
      if (vel.lengthSq() > 1e-8) s.mesh.lookAt(s.mesh.position.clone().add(vel));
      this.fx.trail(s.mesh.position, ITEMS.mortar.color, true);
      // marker: pulses faster as impact nears
      const pulse = 0.55 + 0.45 * Math.abs(Math.sin(this.time * (6 + u * 18)));
      (s.marker.material as THREE.MeshBasicMaterial).opacity = pulse;
      s.marker.scale.setScalar(MORTAR.radius * (1.12 - 0.12 * u));
      s.marker.rotation.y += dt * 1.5;
      s.warn -= dt;
      if (s.warn <= 0) {
        s.warn = 0.4;
        for (const k of this.karts) {
          if (k.alive && Math.hypot(k.pos.x - s.to.x, k.pos.z - s.to.z) < MORTAR.radius + 1) this.onIncoming?.(k, s.to.clone(), 'mortar');
        }
      }
      if (u >= 1) {
        const p = s.to.clone().setY(0.4);
        this.boom(p, 1.2, s.owner);
        this.fx.ring(p, 0.5, MORTAR.radius * 1.2, 0.4, ITEMS.mortar.color, 1.6);
        this.splash(p, MORTAR.radius, MORTAR.dmg, s.owner, 'mortar', null, 16, MORTAR.edgeDmg);
        this.root.remove(s.mesh, s.marker);
        (s.marker.material as THREE.Material).dispose();
        this.shells.splice(i, 1);
      }
    }
  }

  private updateKarts(dt: number) {
    const tmp = new THREE.Vector3();
    const tmp2 = new THREE.Vector3();
    this.shieldMat.uniforms.uTime.value = this.time;
    for (const k of this.karts) {
      // respawn
      if (!k.alive) {
        this.hideShield(k);
        if (this.remote.has(k) || this.ceasefire) continue;
        k.respawnTimer -= dt;
        if (k.respawnTimer <= 0) this.respawn(k);
        continue;
      }

      // shield bubble
      if (k.shieldTime > 0) {
        let s = this.shields.get(k);
        if (!s) {
          s = new THREE.Mesh(this.shieldGeo, this.shieldMat);
          s.renderOrder = 13;
          s.scale.set(1.55, 1.2, 1.85);
          this.root.add(s);
          this.shields.set(k, s);
        }
        s.visible = true;
        s.position.set(k.pos.x, 0.55, k.pos.z);
        s.rotation.y = k.yaw;
        // flicker when about to expire
        const ending = k.shieldTime < 1.2 && Math.sin(this.time * 30) > 0;
        s.visible = !ending;
      } else this.hideShield(k);

      // RAMROD contact damage
      const rt = this.ramTime.get(k) ?? 0;
      if (rt > 0) {
        const left = rt - dt;
        if (left <= 0) this.ramTime.delete(k);
        else this.ramTime.set(k, left);
        const f = k.forward();
        for (const o of this.karts) {
          if (o === k || !o.alive) continue;
          const dx = o.pos.x - k.pos.x;
          const dz = o.pos.z - k.pos.z;
          const d = Math.hypot(dx, dz);
          if (d > KART_RADIUS * 2 + 0.45 || d < 0.01) continue;
          const nx = dx / d;
          const nz = dz / d;
          if (nx * f.x + nz * f.y < 0.5) continue;
          const closing = (k.vel.x - o.vel.x) * nx + (k.vel.y - o.vel.y) * nz;
          // after the bump resolution closing speed is small; use the rammer's own forward speed as a floor
          const spd = Math.max(closing, (k.vel.x * f.x + k.vel.y * f.y) * 0.8);
          if (spd < RAM.minClose) continue;
          if (this.time - (this.ramHitAt.get(o) ?? -9) < RAM.cd) continue;
          this.ramHitAt.set(o, this.time);
          const dmg = Math.round(THREE.MathUtils.clamp(18 + 2.2 * spd, 22, 65));
          const hp = new THREE.Vector3((k.pos.x + o.pos.x) / 2, 0.5, (k.pos.z + o.pos.z) / 2);
          this.fx.sparks(hp, 24, 10);
          this.fx.flash(hp, 120, 0.15, 0xffc080);
          this.onSfx?.('ram_hit', hp, k);
          if (this.damage(k, o, dmg, 'ram', f.x * RAM.knock, f.y * RAM.knock)) o.spinTime = Math.max(o.spinTime, 0.7);
        }
      }

      // emission accumulators (rate-limited to ~60Hz regardless of frame rate)
      let acc = (this.emitAcc.get(k) ?? 0) + dt;
      while (acc >= 1 / 60) {
        acc -= 1 / 60;
        if (k.drifting && k.speed > 6) {
          const W = 1.3 * k.spec.width * 0.56;
          const L = -1.9 * k.spec.length * 0.36;
          this.fx.tireSmoke(this.local(k, W, 0, L, tmp), k.vel);
          this.fx.tireSmoke(this.local(k, -W, 0, L, tmp), k.vel);
        }
        if (k.boostTime > 0) {
          const ex = k.mesh.exhausts;
          if (ex && ex.length) {
            for (const e of ex) {
              e.getWorldPosition(tmp);
              e.getWorldDirection(tmp2).negate(); // marker local -Z points out of the pipe
              this.fx.boostFlame(tmp, tmp2, k.vel);
            }
          } else {
            const f = k.forward();
            const p = this.local(k, 1.3 * k.spec.width * 0.42, 0.3, -1.9 * k.spec.length * 0.48 - 0.28, tmp);
            this.fx.boostFlame(p, tmp2.set(-f.x, 0.05, -f.y), k.vel);
          }
        }
        if (rt > 0 && k.speed > 8 && Math.random() < 0.3) this.fx.sparks(this.local(k, (Math.random() - 0.5) * 1.2, 0.05, 1.3, tmp), 2, 4);
        if (k.hp < 35 && Math.random() < 0.35) this.fx.damageSmoke(this.local(k, 0.3, 0.6, -0.6, tmp));
      }
      this.emitAcc.set(k, acc);
    }
  }

  /** Lock-on bookkeeping → onLockOn on change. */
  private updateLocks() {
    for (const k of this.karts) {
      const item = k.item;
      const t = item && !this.roll.has(k) ? this.aimTarget(k) : null;
      const prev = this.lock.get(k) ?? null;
      if (t !== prev) {
        this.lock.set(k, t);
        if (item && (t || prev)) this.onLockOn?.(k, t, item);
      }
    }
  }

  /** LANCE: visible sight line for every charging kart (the telegraph). */
  private updateSightLines(dt: number) {
    for (const [k, lines] of this.sight) {
      if (!this.charge.has(k)) for (const l of lines) l.visible = false;
    }
    for (const [k, c] of this.charge) {
      if (!k.alive) continue;
      let lines = this.sight.get(k);
      if (!lines) {
        lines = [0, 1].map(() => {
          const m = new THREE.Mesh(
            this.lineGeo,
            new THREE.MeshBasicMaterial({ color: new THREE.Color(ITEMS.lance.color).multiplyScalar(2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
          );
          m.renderOrder = 9;
          this.root.add(m);
          return m;
        });
        this.sight.set(k, lines);
      }
      const p = Math.min(1, c / LANCE.full);
      const f = k.forward();
      const a = this.local(k, 0.4, 0.68, 1.1);
      let ox = a.x;
      let oz = a.z;
      let dx = f.x;
      let dz = f.y;
      let rem = LANCE.range;
      const start = a.clone();
      for (let s = 0; s < 2; s++) {
        const w = this.traceWalls(ox, oz, dx, dz, rem);
        const end = new THREE.Vector3(ox + dx * w.t, 0.68, oz + dz * w.t);
        const m = lines[s];
        m.visible = true;
        const len = Math.max(0.01, start.distanceTo(end));
        m.position.copy(start);
        m.lookAt(end);
        const wdt = 0.03 + p * 0.07;
        m.scale.set(wdt, wdt, len);
        (m.material as THREE.MeshBasicMaterial).opacity = (0.35 + 0.6 * p) * (s ? 0.5 : 1) * (0.8 + 0.2 * Math.sin(this.time * 40));
        if (s === 0) {
          // warn whoever is standing on the line
          const wt = (this.chargeWarn.get(k) ?? 0) - dt;
          this.chargeWarn.set(k, wt);
          if (wt <= 0) {
            this.chargeWarn.set(k, 0.4);
            for (const o of this.karts) {
              if (o === k || !o.alive) continue;
              const px = o.pos.x - ox;
              const pz = o.pos.z - oz;
              const tc = px * dx + pz * dz;
              if (tc < 0 || tc > w.t) continue;
              if (px * px + pz * pz - tc * tc < 4) this.onIncoming?.(o, a.clone(), 'lance');
            }
          }
        }
        if (w.t >= rem - 1e-3) {
          lines[1].visible = false;
          break;
        }
        rem -= w.t;
        const dot = dx * w.nx + dz * w.nz;
        dx -= 2 * dot * w.nx;
        dz -= 2 * dot * w.nz;
        ox = end.x;
        oz = end.z;
        start.copy(end);
      }
    }
  }

  /** Local-only aim aids for aimKart: rear ghost for drops, landing ring for DROPSHOT, aim line for TOWLINE. */
  /** Ground ring under the assist lock: fades/shrinks in, slow turn, fades out where it was. */
  private updateLockRing(dt: number) {
    const k = this.aimKart;
    const t = k && k.alive && k.item && k.item !== 'mortar' ? this.assistCur : null;
    const ring = this.lockRing;
    const m = ring.material as THREE.MeshBasicMaterial;
    if (t) {
      if (t !== this.lockAt) this.lockFade = Math.min(this.lockFade, 0.2);
      this.lockAt = t;
      m.color.set(ITEMS[k!.item!].color);
    }
    this.lockFade = THREE.MathUtils.clamp(this.lockFade + (t ? dt / 0.18 : -dt / 0.2), 0, 1);
    const at = this.lockAt;
    if (!at || this.lockFade <= 0) {
      ring.visible = false;
      if (!t) this.lockAt = null;
      return;
    }
    const e = this.lockFade;
    ring.visible = true;
    ring.position.set(at.pos.x, 0.06, at.pos.z);
    ring.rotation.y = this.time * 0.9;
    ring.scale.setScalar(1.9 + (1 - e) * 1.6);
    m.opacity = 0.32 * e;
  }

  private updateAimAid() {
    const k = this.aimKart;
    const ring = this.aidRing;
    const line = this.aidLine;
    ring.visible = false;
    line.visible = false;
    if (!k || !k.alive || !k.item) return;
    const rm = ring.material as THREE.MeshBasicMaterial;
    const lm = line.material as THREE.MeshBasicMaterial;
    const col = new THREE.Color(ITEMS[k.item].color);
    const f = k.forward();
    switch (k.item) {
      case 'mine':
      case 'slick': {
        const p = this.local(k, 0, 0, k.item === 'mine' ? -2.1 : -3.2);
        ring.position.set(p.x, 0.05, p.z);
        ring.scale.setScalar(k.item === 'mine' ? MINE.trigger : SLICK.radius);
        rm.color.copy(col).multiplyScalar(0.9);
        rm.opacity = 0.45;
        ring.visible = true;
        break;
      }
      case 'mortar': {
        if (this.shells.some((s) => s.owner === k)) break; // don't confuse with the live landing marker
        const t = this.findTarget(k, f, MORTAR.cone, MORTAR.range);
        const to = t
          ? new THREE.Vector3(t.pos.x + t.vel.x * MORTAR.flight, 0, t.pos.z + t.vel.y * MORTAR.flight)
          : new THREE.Vector3(k.pos.x + f.x * MORTAR.fallback + k.vel.x * 0.5, 0, k.pos.z + f.y * MORTAR.fallback + k.vel.y * 0.5);
        ring.position.set(to.x, 0.06, to.z);
        ring.scale.setScalar(MORTAR.radius);
        rm.color.copy(col).multiplyScalar(t ? 1.2 : 0.5);
        rm.opacity = 0.5;
        ring.rotation.y = this.time;
        ring.visible = true;
        break;
      }
      case 'harpoon': {
        const a = this.local(k, -0.4, 0.4, 1.1);
        const t = this.findTarget(k, f, HARPOON.assist, HARPOON.range);
        const dir = t ? new THREE.Vector2(t.pos.x - a.x, t.pos.z - a.z).normalize() : f;
        const hit = this.raycast(a.x, a.z, dir.x, dir.y, HARPOON.range, k);
        const end = new THREE.Vector3(a.x + dir.x * hit.t, 0.4, a.z + dir.y * hit.t);
        line.position.copy(a);
        line.lookAt(end);
        line.scale.set(0.035, 0.035, Math.max(0.01, a.distanceTo(end)));
        lm.color.copy(col).multiplyScalar(t ? 2 : 0.8);
        line.visible = true;
        break;
      }
      case 'carom': {
        // first leg of the bank shot up to the wall it will kick off
        const a = this.local(k, 0, CAROM.y, 1.3);
        const as = this.assistAim(k, a, CAROM.speed);
        const dir = as ? as.dir : f;
        const w = this.traceWalls(a.x, a.z, dir.x, dir.y, CAROM.speed * CAROM.life);
        const end = new THREE.Vector3(a.x + dir.x * w.t, CAROM.y, a.z + dir.y * w.t);
        line.position.copy(a);
        line.lookAt(end);
        line.scale.set(0.025, 0.025, Math.max(0.01, w.t));
        lm.color.copy(col).multiplyScalar(as ? 1.6 : 0.6);
        line.visible = true;
        break;
      }
      case 'magnet': {
        const a = this.local(k, 0, 0.5, 1.2);
        const t = this.clawTarget(k);
        const end = t ? new THREE.Vector3(t.pos.x, 0.5, t.pos.z) : new THREE.Vector3(a.x + f.x * MAGNET.range, 0.5, a.z + f.y * MAGNET.range);
        line.position.copy(a);
        line.lookAt(end);
        line.scale.set(0.035, 0.035, Math.max(0.01, a.distanceTo(end)));
        lm.color.copy(col).multiplyScalar(t ? 2 : 0.5);
        line.visible = true;
        break;
      }
      case 'emp': {
        ring.position.set(k.pos.x, 0.05, k.pos.z);
        ring.scale.setScalar(EMP.radius);
        rm.color.copy(col).multiplyScalar(0.6);
        rm.opacity = 0.35;
        ring.rotation.y = this.time * 0.5;
        ring.visible = true;
        break;
      }
      case 'lance': {
        if (this.charge.has(k)) break; // the real sight line is showing
        const a = this.local(k, 0.4, 0.68, 1.1);
        const w = this.traceWalls(a.x, a.z, f.x, f.y, LANCE.range);
        const end = new THREE.Vector3(a.x + f.x * w.t, 0.68, a.z + f.y * w.t);
        line.position.copy(a);
        line.lookAt(end);
        line.scale.set(0.02, 0.02, Math.max(0.01, w.t));
        lm.color.copy(col).multiplyScalar(0.6);
        line.visible = true;
        break;
      }
    }
  }

  private hideShield(k: Kart) {
    const s = this.shields.get(k);
    if (s) s.visible = false;
  }

  private respawn(k: Kart) {
    const sp = this.arena.spawns;
    const others = this.karts.filter((o) => o !== k && o.alive);
    const scored = sp
      .map((s) => ({ s, d: others.length ? Math.min(...others.map((o) => Math.hypot(o.pos.x - s.x, o.pos.z - s.z))) : Math.random() * 100 }))
      .sort((a, b) => b.d - a.d);
    const pick = scored[Math.floor(Math.random() * Math.min(2, scored.length))].s;
    k.spawn(pick.x, pick.z, pick.yaw);
    k.applyVisuals();
    this.fx.pickupSparkle(new THREE.Vector3(pick.x, 0.6, pick.z), 0xffffff);
    this.onRespawn?.(k);
  }

  /** Online: a knock-out decided elsewhere (the server, while this player's game was not running). */
  knockOut(victim: Kart, killer: Kart | null, weapon: ItemId | 'wall') {
    if (victim.alive) this.kill(killer, victim, weapon);
  }

  /** Online: the server's word on crate `index` (taken by someone, or back). */
  netCrate(index: number, taken: boolean, by?: number) {
    const p = this.pickups[index];
    if (!p) return;
    for (const [k, claim] of this.pendingCrates) {
      if (claim.index !== index) continue;
      this.pendingCrates.delete(k);
      if (taken && by === k.id && k.alive && !k.item && this.netCrates?.mine(k) && !this.ceasefire) {
        const item = randomItem(this.itemPool);
        this.giveItem(k, item);
        this.fx.pickupSparkle(p.pos, ITEMS[item].color);
        this.onPickup?.(k, item);
      }
    }
    if (p.active === !taken) return;
    p.active = !taken;
    p.timer = taken ? 1e9 : 0; // back only when the server says so
    p.mesh.visible = !taken;
    if (taken) this.fx.crateBreak(p.pos, 0xffb02e);
    else this.fx.pickupSparkle(p.pos, 0xffb02e);
  }

  /** Apply a complete snapshot on join or reconnect, including respawns missed offline. */
  restoreCrates(taken: readonly number[]) {
    this.pendingCrates.clear();
    for (let i = 0; i < this.pickups.length; i++) this.netCrate(i, taken.includes(i));
  }

  /** Remove all projectiles / mines and reset crates (new round). */
  reset() {
    this.pendingCrates.clear();
    for (const r of this.rockets) this.root.remove(r.mesh);
    this.rockets.length = 0;
    while (this.mines.length) this.removeMine(this.mines[0]);
    while (this.slicks.length) this.removeSlick(this.slicks[0]);
    for (const s of this.shells) {
      this.root.remove(s.mesh, s.marker);
      (s.marker.material as THREE.Material).dispose();
    }
    this.shells.length = 0;
    for (const h of this.hooks) this.root.remove(h.head, h.cable);
    this.hooks.length = 0;
    this.pendingPulse.length = 0;
    this.pendingEmp.length = 0;
    while (this.discs.length) this.removeDisc(this.discs[0]);
    for (const d of this.drones) {
      this.root.remove(d.mesh);
      (d.lamp.material as THREE.Material).dispose();
    }
    this.drones.length = 0;
    for (const c of this.claws) this.root.remove(c.head, c.cable);
    this.claws.length = 0;
    this.jam.clear();
    this.jamFx.clear();
    for (const p of this.pickups) {
      p.active = true;
      p.timer = 0;
      p.mesh.visible = true;
    }
    for (const s of this.shields.values()) s.visible = false;
    for (const ls of this.sight.values()) for (const l of ls) l.visible = false;
    this.prevFire.clear();
    this.cooldown.clear();
    this.lastAttacker.clear();
    this.roll.clear();
    this.needRelease.clear();
    this.charge.clear();
    this.auto.clear();
    this.assistCur = this.assistCand = null;
    this.ramTime.clear();
    this.lock.clear();
    this.mounts.clear();
  }

  dispose() {
    this.reset();
    this.scene.remove(this.root);
    // the projectile / shield / marker geometries this system built for itself: the match-end sweep of the scene only
    // frees what is flying at that moment, so the rest stayed on the GPU after every match (~50 buffers a match)
    const seen = new Set<THREE.BufferGeometry>();
    const take = (v: unknown, depth: number) => {
      if (!v || typeof v !== 'object') return;
      if ((v as THREE.BufferGeometry).isBufferGeometry) return void seen.add(v as THREE.BufferGeometry);
      if (depth <= 0) return;
      if (Array.isArray(v)) v.forEach((x) => take(x, depth - 1));
      else if (Object.getPrototypeOf(v) === Object.prototype) Object.values(v).forEach((x) => take(x, depth - 1));
    };
    for (const v of Object.values(this)) take(v, 2);
    for (const g of seen) g.dispose();
  }
}
