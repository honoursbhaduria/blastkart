import * as THREE from 'three';
import { SPEED_SCALE, type Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, beamMaterial, clearTeams, esc, fmtSec, hot, pointFree, randomFreePoint, rankByScore, softDisc, widget } from './common';

const MAX_GROUND = 60;
const MAX_CARRY = 8;
const PICK_R = 1.9;
const BANK_R = 4.2;
const BAY_TIME = 30; // s a bay stays open
const BAY_WARN = 6; // s of warning before it moves
const LOAD_PER_CAN = 0.055; // top speed lost per carried can
const FULL_TANK = 5; // cans banked at once for the bonus
const FULL_TANK_BONUS = 3;
const GRAV = 26;
const CAN_RED = '#d8361f';

interface Can {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number;
  flying: boolean;
  phase: number;
}

interface Bay {
  pos: THREE.Vector3;
  group: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  beam: THREE.Mesh;
  beamMat: THREE.ShaderMaterial;
}

/**
 * Fuel Haul: collect fuel cans and bank them at the open pit bay. Banked cans are points; carried cans are not.
 * Get knocked out and every can you carry spills on the floor.
 * Twist, DEAD WEIGHT: every carried can costs 5.5% top speed, so a big haul makes you slow and an obvious target,
 * and the pit bay moves every 30 s (with a 6 s warning), so you can't just park next to it. Banking 5+ at once
 * is a FULL TANK: +3 bonus.
 */
export class FuelHaul implements GameMode {
  id = 'haul';
  name = 'Fuel Haul';
  description = 'Grab fuel cans and bank them at the open pit bay. Every can slows you down; get knocked out and you spill the lot.';
  teams = 0;
  stats = { picked: 0, banked: 0, spilled: 0, fullTanks: 0, bayMoves: 0 };

  cans: Can[] = [];
  carried = new Map<Kart, number>();
  bays: Bay[] = [];
  active = 0;
  bayT = BAY_TIME;

  private time = 0;
  private spawnT = 0;
  private target = 20;
  private mesh!: THREE.InstancedMesh;
  private glow!: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private geo: THREE.BufferGeometry[] = [];
  private el!: HTMLElement;
  private lastKey = '';
  private warned = false;

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.stats = { picked: 0, banked: 0, spilled: 0, fullTanks: 0, bayMoves: 0 };
    this.cans = [];
    this.carried.clear();
    for (const k of ctx.karts) {
      k.score = 0;
      this.carried.set(k, 0);
    }
    this.target = Math.min(40, 12 + ctx.karts.length * 2);

    // jerry can: slab body + spout, red enamel
    const body = new THREE.BoxGeometry(0.62, 0.8, 0.3);
    const spout = new THREE.CylinderGeometry(0.06, 0.07, 0.18, 8).translate(0.18, 0.48, 0);
    const handle = new THREE.BoxGeometry(0.34, 0.08, 0.12).translate(-0.08, 0.44, 0);
    const merged = mergeGeo([body, spout, handle]);
    this.geo.push(merged);
    const mat = new THREE.MeshStandardMaterial({ color: CAN_RED, metalness: 0.45, roughness: 0.38, emissive: new THREE.Color(C.blaze), emissiveIntensity: 0.12 });
    const total = MAX_GROUND + MAX_CARRY * Math.max(8, ctx.karts.length);
    this.mesh = new THREE.InstancedMesh(merged, mat, total);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    const gg = new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2);
    this.geo.push(gg);
    this.glow = new THREE.InstancedMesh(gg, new THREE.MeshBasicMaterial({ color: hot(C.blaze, 0.7), map: softDisc(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), MAX_GROUND);
    this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 2;
    this.glow.count = 0;
    ctx.scene.add(this.mesh, this.glow);

    this.bays = this.pickBaySpots(ctx).map((p) => this.buildBay(ctx, p));
    this.active = Math.floor(Math.random() * this.bays.length);
    this.bayT = BAY_TIME;
    for (let i = 0; i < this.target * 0.7; i++) this.spawnCan(ctx);

    this.el = widget(
      ctx,
      'md-haul',
      `<div class="me"><span class="lb">BANKED</span><b>0</b></div><div class="load"><span class="lb">CARRYING</span><div class="pips"></div><em></em></div><div class="bay"><span class="lb">PIT BAY</span><b>OPEN</b></div>`,
    );
  }

  /** three free spots, spread as far apart as possible */
  private pickBaySpots(ctx: ModeContext) {
    const cands: THREE.Vector3[] = [];
    for (let i = 0; i < 40; i++) cands.push(randomFreePoint(ctx.arena, 5, 0.75, new THREE.Vector3()));
    const out = [cands[0]];
    while (out.length < 3) {
      let best = cands[0], bd = -1;
      for (const c of cands) {
        const d = Math.min(...out.map((o) => o.distanceTo(c)));
        if (d > bd) {
          bd = d;
          best = c;
        }
      }
      out.push(best);
    }
    return out;
  }

  private buildBay(ctx: ModeContext, p: THREE.Vector3): Bay {
    const g = new THREE.Group();
    g.position.copy(p);
    const ringG = new THREE.RingGeometry(BANK_R - 0.3, BANK_R, 6, 1).rotateX(-Math.PI / 2);
    const innerG = new THREE.RingGeometry(BANK_R * 0.55, BANK_R * 0.55 + 0.14, 6, 1).rotateX(-Math.PI / 2);
    const glowG = new THREE.PlaneGeometry(BANK_R * 3, BANK_R * 3).rotateX(-Math.PI / 2);
    const padG = new THREE.CylinderGeometry(BANK_R, BANK_R, 0.06, 6);
    const beamG = new THREE.CylinderGeometry(1.6, 2.2, 28, 6, 1, true).translate(0, 14, 0);
    this.geo.push(ringG, innerG, glowG, padG, beamG);
    const ringMat = new THREE.MeshBasicMaterial({ color: hot(C.volt, 1.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const glowMat = new THREE.MeshBasicMaterial({ color: hot(C.volt, 0.45), map: softDisc(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const pad = new THREE.Mesh(padG, new THREE.MeshStandardMaterial({ color: 0x1e2228, metalness: 0.5, roughness: 0.6 }));
    pad.position.y = 0.03;
    pad.receiveShadow = true;
    const ring = new THREE.Mesh(ringG, ringMat);
    ring.position.y = 0.08;
    ring.renderOrder = 3;
    const inner = new THREE.Mesh(innerG, ringMat);
    inner.position.y = 0.08;
    inner.renderOrder = 3;
    const glow = new THREE.Mesh(glowG, glowMat);
    glow.position.y = 0.07;
    glow.renderOrder = 2;
    const beamMat = beamMaterial(C.volt, 1.0);
    const beam = new THREE.Mesh(beamG, beamMat);
    beam.renderOrder = 15;
    g.add(pad, glow, ring, inner, beam);
    ctx.scene.add(g);
    return { pos: p.clone(), group: g, ringMat, glowMat, beam, beamMat };
  }

  private nextBay() {
    return (this.active + 1) % this.bays.length;
  }

  private spawnCan(ctx: ModeContext) {
    if (this.cans.length >= MAX_GROUND) return;
    const p = randomFreePoint(ctx.arena, 2, 0.9);
    // keep spawns off the open bay so it is a destination, not a buffet
    if (this.bays[this.active] && p.distanceTo(this.bays[this.active].pos) < BANK_R * 2) return;
    this.cans.push({ x: p.x, y: 5, z: p.z, vx: 0, vy: 0, vz: 0, age: 0, flying: true, phase: Math.random() * 6.28 });
  }

  load(k: Kart) {
    return this.carried.get(k) ?? 0;
  }

  /** top-speed multiplier for a kart's current load */
  loadFactor(k: Kart) {
    return Math.max(1 - MAX_CARRY * LOAD_PER_CAN, 1 - this.load(k) * LOAD_PER_CAN);
  }

  update(dt: number, ctx: ModeContext) {
    this.time += dt;

    // bay rotation
    this.bayT -= dt;
    if (this.bayT <= BAY_WARN && !this.warned) {
      this.warned = true;
      if (this.load(ctx.player) > 0) ctx.toast('PIT BAY MOVING');
    }
    if (this.bayT <= 0) {
      this.active = this.nextBay();
      this.bayT = BAY_TIME;
      this.warned = false;
      this.stats.bayMoves++;
      const b = this.bays[this.active];
      ctx.fx.shockwave(new THREE.Vector3(b.pos.x, 0.5, b.pos.z), 7, C.volt);
      ctx.sound('countdown_go', b.pos);
      ctx.toast('NEW PIT BAY OPEN');
    }

    // spawning
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.cans.length < this.target) {
      this.spawnCan(ctx);
      this.spawnT = 0.6 + Math.random() * 0.6;
    }

    // dead weight: clamp top speed by load (gently, so boost spikes still feel like boost)
    for (const k of ctx.karts) {
      if (!k.alive || !this.load(k)) continue;
      const cap = k.spec.maxSpeed * SPEED_SCALE * this.loadFactor(k) * (k.boostTime > 0 ? 1.3 : 1);
      const sp = k.speed;
      if (sp > cap) k.vel.multiplyScalar(Math.max(cap / sp, 1 - dt * 3));
    }

    // can physics + pickup
    for (let i = this.cans.length - 1; i >= 0; i--) {
      const c = this.cans[i];
      c.age += dt;
      if (c.flying) {
        c.vy -= GRAV * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        const h = ctx.arena.half - 0.6;
        c.x = THREE.MathUtils.clamp(c.x, -h, h);
        c.z = THREE.MathUtils.clamp(c.z, -h, h);
        if (c.y <= 0.45 && c.vy < 0) {
          c.y = 0.45;
          c.flying = false;
          c.vx = c.vy = c.vz = 0;
        }
      }
      if (c.age < 0.5) continue;
      for (const k of ctx.karts) {
        if (!k.alive || this.load(k) >= MAX_CARRY) continue;
        if ((k.pos.x - c.x) ** 2 + (k.pos.z - c.z) ** 2 > PICK_R * PICK_R || c.y > 2.4) continue;
        this.carried.set(k, this.load(k) + 1);
        this.stats.picked++;
        this.cans.splice(i, 1);
        ctx.fx.pickupSparkle(new THREE.Vector3(c.x, 0.9, c.z), C.blaze);
        if (k === ctx.player) {
          ctx.sound('pickup');
          if (this.load(k) >= MAX_CARRY) ctx.toast('TANKS FULL — BANK IT');
        }
        break;
      }
    }

    // banking
    const bay = this.bays[this.active];
    for (const k of ctx.karts) {
      const n = this.load(k);
      if (!k.alive || !n) continue;
      if (Math.hypot(k.pos.x - bay.pos.x, k.pos.z - bay.pos.z) > BANK_R) continue;
      const bonus = n >= FULL_TANK ? FULL_TANK_BONUS : 0;
      k.score += n + bonus;
      this.carried.set(k, 0);
      this.stats.banked += n;
      if (bonus) this.stats.fullTanks++;
      const p = new THREE.Vector3(bay.pos.x, 0.6, bay.pos.z);
      ctx.fx.ring(p, 0.5, BANK_R + 1.5, 0.45, bonus ? C.gold : C.volt, 2.6);
      if (bonus) ctx.fx.shockwave(p, 8, C.gold);
      if (k === ctx.player) {
        ctx.toast(bonus ? `FULL TANK +${n + bonus}` : `BANKED +${n}`);
        ctx.sound(bonus ? 'kill_confirm' : 'shield_up');
      } else if (bonus) ctx.toast(`${k.name.toUpperCase()} FULL TANK +${n + bonus}`);
    }

    this.draw(ctx);
    this.updateHud(ctx);
  }

  private draw(ctx: ModeContext) {
    const d = this.dummy;
    const t = this.time;
    let n = 0;
    this.cans.forEach((c, i) => {
      const s = Math.min(1, c.age / 0.25);
      d.position.set(c.x, c.y + (c.flying ? 0 : Math.sin(t * 2.5 + c.phase) * 0.1), c.z);
      d.rotation.set(0, t * 1.4 + c.phase, c.flying ? t * 6 : 0);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.mesh.setMatrixAt(n++, d.matrix);
      d.position.set(c.x, 0.04, c.z);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(s * (0.85 + 0.15 * Math.sin(t * 4 + c.phase)));
      d.updateMatrix();
      this.glow.setMatrixAt(i, d.matrix);
    });
    this.glow.count = this.cans.length;
    // carried stack: cans lie flat on the kart's roof rack
    for (const k of ctx.karts) {
      const m = this.load(k);
      if (!k.alive || !m) continue;
      for (let j = 0; j < m && n < this.mesh.instanceMatrix.count; j++) {
        const col = j % 2, row = (j / 2) | 0;
        const side = (col - 0.5) * 0.36;
        d.position.set(k.pos.x + Math.cos(k.yaw) * side, 1.05 + row * 0.34, k.pos.z - Math.sin(k.yaw) * side);
        d.rotation.set(Math.PI / 2, k.yaw, 0, 'YXZ');
        d.scale.setScalar(0.85);
        d.updateMatrix();
        this.mesh.setMatrixAt(n++, d.matrix);
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;

    // bays: active = bright volt; next (during warning) blinks; others dim
    const warn = this.bayT <= BAY_WARN;
    this.bays.forEach((b, i) => {
      const on = i === this.active;
      const next = warn && i === this.nextBay();
      const blink = 0.5 + 0.5 * Math.sin(t * 10);
      const k = on ? (warn ? 0.5 + 1.0 * blink : 1.5) : next ? 0.3 + 0.9 * blink : 0.25;
      b.ringMat.color.copy(hot(on ? C.volt : next ? C.blazeHot : '#8a94a3', k));
      b.glowMat.color.copy(hot(on ? C.volt : C.blazeHot, on ? 0.45 : next ? 0.25 * blink : 0));
      b.beam.visible = on || next;
      b.beamMat.uniforms.uTime.value = t;
      b.beamMat.uniforms.uAlpha.value = on ? 1 : 0.35 * blink;
    });
  }

  private updateHud(ctx: ModeContext) {
    const P = ctx.player;
    const n = this.load(P);
    const lead = rankByScore(ctx.karts)[0];
    const warn = this.bayT <= BAY_WARN;
    const bayTxt = warn ? `MOVES ${fmtSec(this.bayT)}` : 'OPEN';
    const slow = Math.round((1 - this.loadFactor(P)) * 100);
    const leadTxt = lead && lead.score > 0 && lead !== P ? `${esc(lead.name)} ${lead.score}` : '';
    const key = `${P.score}|${n}|${bayTxt}|${leadTxt}`;
    if (key === this.lastKey) return;
    const prev = Number(this.lastKey.split('|')[0] || 0);
    this.lastKey = key;
    this.el.querySelector('.me b')!.textContent = String(P.score);
    this.el.querySelector('.me .lb')!.textContent = leadTxt ? `BANKED · LEAD ${leadTxt}` : 'BANKED';
    this.el.querySelector('.pips')!.innerHTML = Array.from({ length: MAX_CARRY }, (_, i) => `<i class="${i < n ? 'on' : ''}${i === FULL_TANK - 1 ? ' ft' : ''}"></i>`).join('');
    this.el.querySelector('.load em')!.textContent = n ? `-${slow}% SPEED` : '';
    this.el.classList.toggle('heavy', n >= FULL_TANK);
    this.el.classList.toggle('warn', warn);
    this.el.querySelector('.bay b')!.textContent = bayTxt;
    if (P.score > prev) {
      this.el.classList.remove('bump');
      void this.el.offsetWidth;
      this.el.classList.add('bump');
    }
  }

  onKill(_killer: Kart | null, victim: Kart, _w: ItemId | 'wall', ctx: ModeContext) {
    const n = this.load(victim);
    if (n > 0) {
      this.carried.set(victim, 0);
      this.stats.spilled += n;
      const T = 0.7;
      for (let i = 0; i < n; i++) {
        let tx = victim.pos.x, tz = victim.pos.z;
        for (let tries = 0; tries < 10; tries++) {
          const a = Math.random() * Math.PI * 2;
          const r = 2.5 + Math.random() * 4.5;
          tx = victim.pos.x + Math.cos(a) * r;
          tz = victim.pos.z + Math.sin(a) * r;
          if (pointFree(ctx.arena, tx, tz, 0.8)) break;
        }
        if (this.cans.length < MAX_GROUND)
          this.cans.push({
            x: victim.pos.x, y: 1, z: victim.pos.z,
            vx: (tx - victim.pos.x) / T, vy: 0.5 * GRAV * T - 0.55 / T, vz: (tz - victim.pos.z) / T,
            age: 0, flying: true, phase: Math.random() * 6.28,
          });
      }
      if (victim === ctx.player) ctx.toast(`SPILLED ${n} CANS`);
    }
    return false; // score = banked cans
  }

  botHint(k: Kart, ctx: ModeContext) {
    const n = this.load(k);
    const bay = this.bays[this.active];
    const dBay = Math.hypot(k.pos.x - bay.pos.x, k.pos.z - bay.pos.z);
    const greed = 3 + (k.id % 3); // how many cans this bot holds out for
    const movingSoon = this.bayT <= BAY_WARN;
    if (n >= greed || n >= MAX_CARRY || (n > 0 && (dBay < 22 || (movingSoon && dBay < 50)))) {
      // if the bay is about to move and is far, head for the next one instead
      const go = movingSoon && dBay > 50 ? this.bays[this.nextBay()].pos : bay.pos;
      return { goal: go.clone() };
    }
    // armed: hunt the heaviest hauler nearby (their spill is your cans)
    if (k.item) {
      let best: Kart | null = null, bl = 2;
      for (const o of ctx.karts) {
        if (o === k || !o.alive) continue;
        const l = this.load(o);
        if (l > bl && o.pos.distanceToSquared(k.pos) < 40 * 40) {
          bl = l;
          best = o;
        }
      }
      if (best) return { targets: [best] };
    }
    let best: Can | null = null, bd = Infinity;
    for (const c of this.cans) {
      if (c.flying && c.age < 0.5) continue;
      const d = (c.x - k.pos.x) ** 2 + (c.z - k.pos.z) ** 2;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best) return n > 0 ? { goal: bay.pos.clone() } : null;
    if (!k.item || bd < 15 * 15 || k.id % 2 === 0) return { goal: new THREE.Vector3(best.x, 0, best.z) };
    return null;
  }

  rank(karts: Kart[]) {
    return karts.slice().sort((a, b) => b.score - a.score || this.load(b) - this.load(a) || b.kills - a.kills);
  }

  status(ctx: ModeContext) {
    return `${ctx.player.score} banked · ${this.load(ctx.player)} carried`;
  }

  dispose(ctx: ModeContext) {
    ctx.scene.remove(this.mesh, this.glow);
    for (const b of this.bays) {
      ctx.scene.remove(b.group);
      b.beamMat.dispose();
      b.ringMat.dispose();
      b.glowMat.dispose();
    }
    this.bays = [];
    for (const g of this.geo) g.dispose();
    this.geo = [];
    this.mesh.dispose();
    this.glow.dispose();
    this.el.remove();
    this.cans = [];
    this.carried.clear();
  }
}

/** Minimal non-indexed merge (avoids pulling in three/examples just for one can). */
function mergeGeo(parts: THREE.BufferGeometry[]) {
  const ps: number[] = [];
  const ns: number[] = [];
  for (const g0 of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const p = g.getAttribute('position');
    const nn = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      ps.push(p.getX(i), p.getY(i), p.getZ(i));
      ns.push(nn.getX(i), nn.getY(i), nn.getZ(i));
    }
    if (g !== g0) g.dispose();
    g0.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(ns, 3));
  return out;
}
