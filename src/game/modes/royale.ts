import * as THREE from 'three';
import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, clearTeams, fmtSec, hot, pointFree, widget } from './common';

interface Phase {
  wait: number;
  shrink: number;
  to: number; // radius as a fraction of arena.half
  dps: number;
}

const PHASES: Phase[] = [
  { wait: 15, shrink: 25, to: 0.85, dps: 5 },
  { wait: 12, shrink: 20, to: 0.55, dps: 8 },
  { wait: 10, shrink: 18, to: 0.3, dps: 12 },
  { wait: 8, shrink: 15, to: 0.12, dps: 16 },
  { wait: 6, shrink: 15, to: 0, dps: 24 },
];

const WALL_H = 16;

const wallVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const wallFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uRadius;
  uniform float uHeight;
  uniform float uPulse;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  vec2 hexCell(vec2 p) {
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(p, r) - h;
    vec2 b = mod(p - h, r) - h;
    return dot(a, a) < dot(b, b) ? a : b;
  }
  float hexEdge(vec2 p) {
    vec2 g = abs(hexCell(p));
    return max(dot(g, normalize(vec2(1.0, 1.7320508))), g.x);
  }
  void main() {
    vec2 m = vec2(vUv.x * 6.2831853 * uRadius, vUv.y * uHeight);
    float e = hexEdge(m / 1.4 + vec2(0.0, uTime * 0.15));
    float grid = smoothstep(0.43, 0.5, e);
    float scan = pow(0.5 + 0.5 * sin(m.y * 1.3 - uTime * 3.0), 10.0);
    float bottom = exp(-vUv.y * 6.0);
    float fade = pow(1.0 - vUv.y, 1.6);
    float fres = pow(1.0 - abs(dot(vN, vV)), 2.0);
    float a = (0.06 + grid * 0.38 + scan * 0.18 + fres * 0.25) * fade + bottom * 0.55;
    vec3 col = uColor * (0.7 + fres) + uHot * (grid * 0.9 + scan * 0.6 + bottom * 1.2);
    gl_FragColor = vec4(col * (1.0 + uPulse), clamp(a, 0.0, 1.0));
  }`;

const groundVert = /* glsl */ `
  varying vec2 vW;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const groundFrag = /* glsl */ `
  uniform vec2 uCenter;
  uniform float uRadius;
  uniform vec2 uNext;
  uniform float uNextR;
  uniform float uShowNext;
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vW;
  void main() {
    float d = distance(vW, uCenter);
    float outside = smoothstep(uRadius, uRadius + 1.5, d);
    float edge = exp(-abs(d - uRadius) * 2.2);
    float stripes = step(0.5, fract((vW.x + vW.y) * 0.18 + uTime * 0.25));
    float dn = distance(vW, uNext);
    float ang = atan(vW.y - uNext.y, vW.x - uNext.x);
    float dash = step(0.0, sin(ang * max(8.0, uNextR * 1.2) + uTime * 2.0));
    float next = exp(-abs(dn - uNextR) * 6.0) * dash * uShowNext;
    float a = outside * (0.16 + stripes * 0.06) + edge * 0.85 + next * 0.5;
    vec3 col = uColor * (0.35 + edge * 2.6) + vec3(1.4) * next;
    gl_FragColor = vec4(col, a);
  }`;

/**
 * Last Kart Standing: one life, shrinking energy-wall zone, last survivor wins.
 * Twist, WALL SURGE: skim the inside of the energy wall (within 3 m, at speed) for 0.8 s and it
 * kicks you a free boost. The deadliest place on the map is also the fastest.
 */
export class Royale implements GameMode {
  id = 'royale';
  name = 'Last Kart Standing';
  description = 'One life. The energy wall closes in. Be the last kart running.';
  teams = 0;
  spectateTarget: Kart | null = null;

  /** test/debug info */
  stats = { eliminations: 0, zoneKills: 0, winner: null as Kart | null, phase: 0, surges: 0 };
  private surge = new Map<Kart, number>();

  private center = new THREE.Vector2();
  private radius = 0;
  private from = { c: new THREE.Vector2(), r: 0 };
  private next = { c: new THREE.Vector2(), r: 0 };
  private phase = 0;
  private phaseT = 0;
  private shrinking = false;
  private dmgAcc = new Map<Kart, number>();
  private killerOf = new Map<Kart, Kart | null>();
  private outAt = new Map<Kart, number>();
  private time = 0;
  private endTimer = -1;
  private wall!: THREE.Mesh;
  private ground!: THREE.Mesh;
  private wallMat!: THREE.ShaderMaterial;
  private groundMat!: THREE.ShaderMaterial;
  private el!: HTMLElement;
  private warnEl!: HTMLElement;
  private half = 60;
  private lastHud = '';

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.half = ctx.arena.half;
    this.radius = this.half * 1.45;
    this.center.set(0, 0);
    this.from.c.set(0, 0);
    this.from.r = this.radius;
    this.phase = 0;
    this.phaseT = 0;
    this.shrinking = false;
    this.time = 0;
    this.endTimer = -1;
    this.spectateTarget = null;
    this.stats = { eliminations: 0, zoneKills: 0, winner: null, phase: 0, surges: 0 };
    this.surge.clear();
    this.pickNext(ctx);

    this.wallMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: hot(C.danger, 0.55) },
        uHot: { value: hot('#ff6a7e', 2.6) },
        uTime: { value: 0 },
        uRadius: { value: this.radius },
        uHeight: { value: WALL_H },
        uPulse: { value: 0 },
      },
      vertexShader: wallVert,
      fragmentShader: wallFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.wall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, WALL_H, 128, 1, true).translate(0, WALL_H / 2, 0), this.wallMat);
    this.wall.renderOrder = 20;
    this.wall.frustumCulled = false;

    this.groundMat = new THREE.ShaderMaterial({
      uniforms: {
        uCenter: { value: this.center },
        uRadius: { value: this.radius },
        uNext: { value: this.next.c },
        uNextR: { value: this.next.r },
        uShowNext: { value: 1 },
        uColor: { value: hot(C.danger, 1) },
        uTime: { value: 0 },
      },
      vertexShader: groundVert,
      fragmentShader: groundFrag,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const s = this.half * 2 + 40;
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2), this.groundMat);
    this.ground.position.y = 0.05;
    this.ground.renderOrder = 4;
    ctx.scene.add(this.wall, this.ground);

    this.el = widget(ctx, 'md-royale', `<div class="alive"><b>0</b><span>ALIVE</span></div><div class="zone"><span class="lb">ZONE</span><span class="t">0:00</span></div>`);
    this.warnEl = widget(ctx, 'md-warn', `<div class="band">OUTSIDE THE ZONE<small>Get back inside the energy wall</small></div>`);
    this.syncMesh();
  }

  private pickNext(ctx: ModeContext) {
    const ph = PHASES[Math.min(this.phase, PHASES.length - 1)];
    const r = ph.to * this.half;
    const slack = Math.max(0, Math.min(this.from.r, this.half) - r) * 0.6;
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * slack;
      const x = THREE.MathUtils.clamp(this.from.c.x + Math.cos(a) * d, -this.half * 0.6, this.half * 0.6);
      const z = THREE.MathUtils.clamp(this.from.c.y + Math.sin(a) * d, -this.half * 0.6, this.half * 0.6);
      if (pointFree(ctx.arena, x, z, 3) || i === 29) {
        this.next.c.set(x, z);
        break;
      }
    }
    this.next.r = r;
  }

  private syncMesh() {
    this.wall.position.set(this.center.x, 0, this.center.y);
    this.wall.scale.set(Math.max(0.01, this.radius), 1, Math.max(0.01, this.radius));
    this.wall.visible = this.radius > 0.05;
    this.wallMat.uniforms.uRadius.value = this.radius;
    this.groundMat.uniforms.uRadius.value = this.radius;
    this.groundMat.uniforms.uNextR.value = this.next.r;
    this.groundMat.uniforms.uShowNext.value = this.phase < PHASES.length && !this.shrinking ? 1 : 0;
  }

  outside(k: Kart) {
    return Math.hypot(k.pos.x - this.center.x, k.pos.z - this.center.y) > this.radius;
  }

  get zoneRadius() {
    return this.radius;
  }

  update(dt: number, ctx: ModeContext) {
    this.time += dt;
    this.wallMat.uniforms.uTime.value = this.time;
    this.groundMat.uniforms.uTime.value = this.time;
    this.wallMat.uniforms.uPulse.value *= Math.exp(-dt * 3);

    // --- zone schedule
    if (this.phase < PHASES.length) {
      const ph = PHASES[this.phase];
      this.phaseT += dt;
      if (!this.shrinking && this.phaseT >= ph.wait) {
        this.shrinking = true;
        this.phaseT = 0;
        this.wallMat.uniforms.uPulse.value = 1.2;
        ctx.sound('countdown_beep');
        ctx.toast(ph.to === 0 ? 'FINAL COLLAPSE' : 'ZONE CLOSING');
      } else if (this.shrinking) {
        const t = Math.min(1, this.phaseT / ph.shrink);
        const e = t * t * (3 - 2 * t);
        this.radius = THREE.MathUtils.lerp(this.from.r, this.next.r, e);
        this.center.lerpVectors(this.from.c, this.next.c, e);
        if (t >= 1) {
          this.from.c.copy(this.next.c);
          this.from.r = this.next.r;
          this.phase++;
          this.stats.phase = this.phase;
          this.phaseT = 0;
          this.shrinking = false;
          if (this.phase < PHASES.length) this.pickNext(ctx);
        }
      }
    }
    this.syncMesh();

    // --- zone damage (bypasses shields: it is the arena itself)
    const dps = PHASES[Math.min(this.phase, PHASES.length - 1)].dps;
    for (const k of ctx.karts) {
      if (!k.alive || !this.outside(k)) {
        this.dmgAcc.delete(k);
        this.outAt.delete(k);
        continue;
      }
      if (!this.outAt.has(k)) this.outAt.set(k, this.time);
      let acc = (this.dmgAcc.get(k) ?? 0) + dt;
      if (acc >= 0.5) {
        acc -= 0.5;
        const sh = k.shieldTime;
        k.shieldTime = 0;
        k.invulnTime = 0;
        ctx.weapons.damage(null, k, Math.ceil(dps * 0.5), 'wall');
        if (k.alive) k.shieldTime = sh;
        ctx.fx.sparks(new THREE.Vector3(k.pos.x, 0.6, k.pos.z), 5, 5, hot(C.danger, 5));
      }
      this.dmgAcc.set(k, acc);
    }

    // --- wall surge: ride the inside edge of the wall for a free boost
    for (const k of ctx.karts) {
      if (!k.alive || this.radius < 8 || this.radius > this.half * 1.3) continue;
      const d = Math.hypot(k.pos.x - this.center.x, k.pos.z - this.center.y);
      if (d < this.radius && d > this.radius - 3 && k.speed > 14) {
        const s = (this.surge.get(k) ?? 0) + dt;
        if (s >= 0.8) {
          this.surge.set(k, -1.5); // cooldown
          k.boostTime = Math.max(k.boostTime, 1.1);
          this.stats.surges++;
          ctx.fx.sparks(new THREE.Vector3(k.pos.x, 0.5, k.pos.z), 16, 9, hot('#ff8a9a', 6));
          ctx.fx.ring(new THREE.Vector3(k.pos.x, 0, k.pos.z), 0.5, 3.5, 0.3, C.danger, 2.5);
          if (k === ctx.player) {
            ctx.sound('nitro');
            ctx.toast('WALL SURGE');
          }
        } else this.surge.set(k, s);
      } else {
        const s = this.surge.get(k) ?? 0;
        this.surge.set(k, s < 0 ? Math.min(0, s + dt) : 0);
      }
    }

    // --- spectate: follow whoever took us out
    const P = ctx.player;
    if (!P.alive) {
      let t = this.spectateTarget;
      const seen = new Set<Kart>();
      while (t && !t.alive && !seen.has(t)) {
        seen.add(t);
        t = this.killerOf.get(t) ?? null;
      }
      if (!t || !t.alive) {
        const alive = ctx.karts.filter((k) => k.alive);
        alive.sort((a, b) => a.pos.distanceToSquared(P.pos) - b.pos.distanceToSquared(P.pos));
        t = alive[0] ?? this.spectateTarget;
      }
      this.spectateTarget = t ?? null;
    } else this.spectateTarget = null;

    // --- win condition
    const alive = ctx.karts.filter((k) => k.alive);
    if (this.endTimer < 0 && alive.length <= 1 && ctx.karts.length > 1) {
      const w = alive[0] ?? this.lastDead ?? null;
      this.stats.winner = w;
      this.endTimer = 2.2;
      if (w) {
        ctx.toast(w === P ? 'LAST KART STANDING!' : `${w.name.toUpperCase()} WINS`);
        ctx.sound(w === P ? 'kill_confirm' : 'match_end');
        ctx.fx.pickupSparkle(new THREE.Vector3(w.pos.x, 1, w.pos.z), C.blazeHot);
        if (!P.alive) this.spectateTarget = w;
      }
    }
    if (this.endTimer >= 0) {
      this.endTimer -= dt;
      if (this.endTimer < 0) {
        this.endTimer = 1e9;
        ctx.end();
      }
    }

    // --- HUD
    const out = P.alive && this.outside(P);
    const ph = PHASES[Math.min(this.phase, PHASES.length - 1)];
    const zoneTxt =
      this.phase >= PHASES.length ? 'COLLAPSED' : this.shrinking ? `CLOSING ${fmtSec(ph.shrink - this.phaseT)}` : `SHRINKS IN ${fmtSec(ph.wait - this.phaseT)}`;
    const key = `${alive.length}|${zoneTxt}|${out}|${this.shrinking}`;
    if (key !== this.lastHud) {
      this.lastHud = key;
      this.el.querySelector('.alive b')!.textContent = String(alive.length);
      this.el.querySelector('.zone .t')!.textContent = zoneTxt;
      this.el.classList.toggle('closing', this.shrinking);
      this.warnEl.classList.toggle('on', out);
    }
  }

  private lastDead: Kart | null = null;

  onKill(killer: Kart | null, victim: Kart, weapon: ItemId | 'wall', ctx: ModeContext) {
    this.stats.eliminations++;
    if (weapon === 'wall' && !killer) this.stats.zoneKills++;
    this.killerOf.set(victim, killer && killer !== victim ? killer : null);
    this.lastDead = victim;
    const left = ctx.karts.filter((k) => k.alive).length;
    if (victim === ctx.player) {
      this.spectateTarget = killer && killer !== victim && killer.alive ? killer : null;
      ctx.toast(`ELIMINATED — #${left + 1}`);
    } else if (left > 1) {
      ctx.toast(`${victim.name.toUpperCase()} OUT — ${left} LEFT`);
    }
  }

  canRespawn() {
    return false;
  }

  rank(karts: Kart[]) {
    const order = [...this.killerOf.keys()]; // elimination order
    const place = (k: Kart) => (k.alive ? 1e6 + k.hp : order.indexOf(k));
    return karts.slice().sort((a, b) => place(b) - place(a) || b.kills - a.kills);
  }

  botHint(k: Kart) {
    const d = Math.hypot(k.pos.x - this.center.x, k.pos.z - this.center.y);
    const margin = this.shrinking ? 10 : 5;
    if (d > this.radius - margin || (this.next.r < this.radius && Math.hypot(k.pos.x - this.next.c.x, k.pos.z - this.next.c.y) > this.next.r && this.shrinking)) {
      const c = this.shrinking ? this.next.c : this.center;
      return { goal: new THREE.Vector3(c.x, 0, c.y) };
    }
    return null;
  }

  status(ctx: ModeContext) {
    return `${ctx.karts.filter((k) => k.alive).length} ALIVE`;
  }

  dispose(ctx: ModeContext) {
    ctx.scene.remove(this.wall, this.ground);
    this.wall.geometry.dispose();
    this.ground.geometry.dispose();
    this.wallMat.dispose();
    this.groundMat.dispose();
    this.el.remove();
    this.warnEl.remove();
  }
}
