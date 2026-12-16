import * as THREE from 'three';
import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, beamMaterial, clearTeams, esc, hot, randomFreePoint, rankByScore, softDisc, widget } from './common';

const RADIUS = 7;
const TARGET = 40; // points to win outright
const SPEED0 = 3.2; // m/s the light glides at the start
const SPEED1 = 6.5; // ... and by the last minute
const DRIFT_MULT = 2;
const CROWD_MULT = 0.75; // holder scores at 3/4 rate while others are inside

/**
 * Spotlight: a roving searchlight glides around the arena. The kart closest to its centre scores 1 point
 * per second (a crowded light scores at 3/4 rate). First to 40, or most points at time-out.
 * Twist, SLIDE SHOW: drifting while you hold the light scores double, so the holder has to keep a
 * moving disc under a sliding kart instead of parking in it.
 */
export class Spotlight implements GameMode {
  id = 'spotlight';
  name = 'Spotlight';
  description = 'A roving searchlight crosses the arena. Closest to its centre scores; shove rivals out and drift for double. First to 40.';
  teams = 0;
  stats = { holdTime: 0, contestedTime: 0, moves: 0, driftPoints: 0 };

  /** current centre of the light (y = 0) */
  pos = new THREE.Vector3();
  holder: Kart | null = null;
  contested = false;
  inside: Kart[] = [];

  private target = new THREE.Vector3();
  private time = 0;
  private acc = new Map<Kart, number>();
  private endT = -1;
  private group!: THREE.Group;
  private ringMat!: THREE.MeshBasicMaterial;
  private discMat!: THREE.MeshBasicMaterial;
  private beamMat!: THREE.ShaderMaterial;
  private light!: THREE.PointLight;
  private geo: THREE.BufferGeometry[] = [];
  private el!: HTMLElement;
  private bandEl!: HTMLElement;
  private lastKey = '';
  private lastHolder: Kart | null = null;
  private tickT = 0;
  private toastCd = 0;

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.stats = { holdTime: 0, contestedTime: 0, moves: 0, driftPoints: 0 };
    for (const k of ctx.karts) k.score = 0;
    this.acc.clear();
    this.endT = -1;
    this.pos.set(0, 0, 0);
    randomFreePoint(ctx.arena, 3, 0.25, this.pos);
    this.pickTarget(ctx);

    const g = new THREE.Group();
    const ringG = new THREE.RingGeometry(RADIUS - 0.35, RADIUS, 72).rotateX(-Math.PI / 2);
    const tickG = new THREE.RingGeometry(RADIUS + 0.4, RADIUS + 0.55, 72, 1, 0, Math.PI * 2).rotateX(-Math.PI / 2);
    const discG = new THREE.PlaneGeometry(RADIUS * 2.5, RADIUS * 2.5).rotateX(-Math.PI / 2);
    const beamG = new THREE.CylinderGeometry(RADIUS * 0.55, RADIUS * 0.98, 30, 40, 1, true).translate(0, 15, 0);
    this.geo.push(ringG, tickG, discG, beamG);
    this.ringMat = new THREE.MeshBasicMaterial({ color: hot(C.ion, 1.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.discMat = new THREE.MeshBasicMaterial({ color: hot(C.ion, 0.35), map: softDisc(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(ringG, this.ringMat);
    ring.position.y = 0.05;
    ring.renderOrder = 3;
    const tick = new THREE.Mesh(tickG, this.ringMat);
    tick.position.y = 0.05;
    tick.renderOrder = 3;
    const disc = new THREE.Mesh(discG, this.discMat);
    disc.position.y = 0.04;
    disc.renderOrder = 2;
    this.beamMat = beamMaterial(C.ion, 0.8);
    const beam = new THREE.Mesh(beamG, this.beamMat);
    beam.renderOrder = 15;
    this.light = new THREE.PointLight(C.ion, 6, 12, 2);
    this.light.position.y = 6;
    g.add(disc, ring, tick, beam, this.light);
    ctx.scene.add(g);
    this.group = g;

    this.el = widget(
      ctx,
      'md-spot',
      `<div class="me"><span class="lb">YOU</span><b>0</b><div class="bar"><i></i></div></div><div class="st"><span class="lb">SPOTLIGHT</span><em>OPEN</em></div>`,
    );
    this.bandEl = widget(ctx, 'md-spot-me', `<div class="band">IN THE LIGHT<small>Closest to the centre scores · drift for x2</small></div>`);
  }

  private pickTarget(ctx: ModeContext) {
    // next stop: a free point at least 25 m away so the light keeps crossing the arena
    let best = randomFreePoint(ctx.arena, RADIUS * 0.6, 0.8, new THREE.Vector3());
    for (let i = 0; i < 8 && best.distanceTo(this.pos) < 25; i++) best = randomFreePoint(ctx.arena, RADIUS * 0.6, 0.8, best);
    this.target.copy(best);
    this.stats.moves++;
  }

  private score(k: Kart, pts: number, ctx: ModeContext) {
    const a = (this.acc.get(k) ?? 0) + pts;
    const whole = Math.floor(a);
    this.acc.set(k, a - whole);
    if (whole > 0) {
      k.score += whole;
      if (k === ctx.player) {
        this.tickT = 1;
        ctx.sound('pickup');
      }
      if (k.score >= TARGET && this.endT < 0) {
        this.endT = 2;
        ctx.toast(k === ctx.player ? 'YOU OWN THE SPOTLIGHT' : `${k.name.toUpperCase()} OWNS THE SPOTLIGHT`);
        ctx.fx.shockwave(new THREE.Vector3(k.pos.x, 1, k.pos.z), 10, C.gold);
      }
    }
  }

  update(dt: number, ctx: ModeContext) {
    this.time += dt;
    this.tickT = Math.max(0, this.tickT - dt * 4);

    // glide toward the next stop, faster as the match goes on
    const sp = SPEED0 + (SPEED1 - SPEED0) * Math.min(1, this.time / 150);
    const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) this.pickTarget(ctx);
    else {
      const s = Math.min(d, sp * dt);
      this.pos.x += (dx / d) * s;
      this.pos.z += (dz / d) * s;
    }

    // who is inside
    this.inside = ctx.karts.filter((k) => k.alive && Math.hypot(k.pos.x - this.pos.x, k.pos.z - this.pos.z) < RADIUS);
    this.contested = this.inside.length > 1;
    // holder = kart nearest the centre (ram them off the mark to take it)
    let hd = Infinity;
    this.holder = null;
    for (const k of this.inside) {
      const d = Math.hypot(k.pos.x - this.pos.x, k.pos.z - this.pos.z);
      if (d < hd) {
        hd = d;
        this.holder = k;
      }
    }
    if (this.endT < 0) {
      if (this.holder) {
        const h = this.holder;
        const mult = (h.drifting ? DRIFT_MULT : 1) * (this.contested ? CROWD_MULT : 1);
        if (h.drifting) this.stats.driftPoints += dt;
        if (this.contested) this.stats.contestedTime += dt;
        this.stats.holdTime += dt;
        this.score(h, dt * mult, ctx);
        if (h.drifting && Math.random() < 0.5)
          ctx.fx.emitGlow({
            x: h.pos.x + (Math.random() - 0.5) * 2, y: 0.3, z: h.pos.z + (Math.random() - 0.5) * 2,
            vx: 0, vy: 2 + Math.random() * 2, vz: 0, life: 0.5, size0: 0.35, size1: 0.05,
            c0: hot(C.gold, 4), c1: hot(C.blaze, 0.4), drag: 1, grav: 0,
          });
      }
    }
    this.toastCd -= dt;
    if (this.holder !== this.lastHolder) {
      if (this.toastCd > 0) {
        /* holder flicker: no toast spam */
      } else if (this.holder === ctx.player) ctx.toast('YOU HOLD THE LIGHT');
      else if (this.lastHolder === ctx.player && this.holder) ctx.toast('PUSHED OFF THE MARK');
      if (this.holder === ctx.player || this.lastHolder === ctx.player) this.toastCd = 4;
      this.lastHolder = this.holder;
    }

    // visuals: ion = open, gold = held, blaze = crowded
    const col = this.contested ? C.blaze : this.holder ? C.gold : C.ion;
    const pulse = this.contested ? 0.6 + 0.4 * Math.abs(Math.sin(this.time * 9)) : 1;
    this.group.position.set(this.pos.x, 0, this.pos.z);
    this.group.rotation.y = this.time * 0.4;
    this.ringMat.color.copy(hot(col, 1.5 * pulse));
    this.discMat.color.copy(hot(col, this.holder ? 0.5 : 0.35));
    this.beamMat.uniforms.uColor.value.copy(hot(col, 0.8));
    this.beamMat.uniforms.uTime.value = this.time;
    this.light.color.set(col);

    if (this.endT >= 0) {
      this.endT -= dt;
      if (this.endT < 0) {
        this.endT = 1e9;
        ctx.end();
      }
    }
    this.updateHud(ctx);
  }

  private updateHud(ctx: ModeContext) {
    const P = ctx.player;
    const lead = rankByScore(ctx.karts)[0];
    const who = this.holder ? (this.holder === P ? 'YOURS' : esc(this.holder.name)) : 'OPEN';
    const state = this.holder && this.contested ? `${who} <small>CONTESTED</small>` : who;
    const cls = this.holder === P ? 'mine' : this.contested ? 'con' : this.holder ? 'held' : '';
    const mine = this.holder === P;
    const key = `${P.score}|${state}|${lead?.name}|${lead?.score}|${mine}|${P.drifting}`;
    if (key === this.lastKey) return;
    const prev = Number(this.lastKey.split('|')[0] || 0);
    this.lastKey = key;
    this.el.querySelector('.me b')!.textContent = String(P.score);
    (this.el.querySelector('.bar i') as HTMLElement).style.width = `${Math.min(100, (P.score / TARGET) * 100)}%`;
    const em = this.el.querySelector('.st em') as HTMLElement;
    em.innerHTML = state;
    em.className = cls;
    if (P.score > prev) {
      this.el.classList.remove('bump');
      void this.el.offsetWidth;
      this.el.classList.add('bump');
    }
    const lb = this.el.querySelector('.st .lb') as HTMLElement;
    lb.textContent = lead && lead.score > 0 && lead !== P ? `LEADER ${lead.name} ${lead.score}` : 'SPOTLIGHT';
    this.bandEl.classList.toggle('on', mine);
    this.bandEl.classList.toggle('con', mine && this.contested);
    this.bandEl.classList.toggle('x2', mine && P.drifting);
    const band = this.bandEl.querySelector('.band')!;
    const txt = P.drifting ? 'SLIDE SHOW x2' : this.contested ? 'HOLD THE MARK' : 'IN THE LIGHT';
    if (band.firstChild && band.firstChild.textContent !== txt) band.firstChild.textContent = txt;
  }

  onKill(_killer: Kart | null, _victim: Kart, _w: ItemId | 'wall', _ctx: ModeContext) {
    return false; // score = time in the light
  }

  botHint(k: Kart, _ctx: ModeContext) {
    const d = Math.hypot(k.pos.x - this.pos.x, k.pos.z - this.pos.z);
    const others = this.inside.filter((o) => o !== k);
    // armed and the light is crowded: clear it out
    if (k.item && others.length && d < RADIUS * 2.2) return { targets: others };
    // unarmed and far off: some bots grab a crate on the way (null = default crate/hunt brain)
    if (!k.item && d > 45 && k.id % 3 === 0) return null;
    // stay on the light, leading its motion a little
    const lead = new THREE.Vector3().subVectors(this.target, this.pos).setY(0);
    const len = lead.length();
    if (len > 0.01) lead.multiplyScalar(Math.min(4, len) / len);
    return { goal: this.pos.clone().add(lead) };
  }

  rank(karts: Kart[]) {
    return rankByScore(karts);
  }

  status(ctx: ModeContext) {
    return this.holder ? `${this.holder.name} holds the light` : `${ctx.player.score} / ${TARGET}`;
  }

  dispose(ctx: ModeContext) {
    ctx.scene.remove(this.group);
    for (const g of this.geo) g.dispose();
    this.geo = [];
    this.ringMat.dispose();
    this.discMat.dispose();
    this.beamMat.dispose();
    this.el.remove();
    this.bandEl.remove();
  }
}
