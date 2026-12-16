import * as THREE from 'three';
import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, KartMarker, clearTeams, esc, hot, widget } from './common';

const PASS_DIST = 2.4;
const ROUNDS = 3;
const LIVES = 3;

/**
 * Hot Bomb: pass the ticking bomb by bumping; whoever holds it when the fuse ends is out for the round.
 * Twist, PRESSURE FUSE: the fuse burns at double speed while the carrier is crawling (< 10 m/s),
 * so the carrier can't camp a corner: they have to keep the throttle down and hunt.
 */
export class HotBomb implements GameMode {
  id = 'hotbomb';
  name = 'Hot Bomb';
  description = 'Bump karts to pass the ticking bomb. Holding it at zero knocks you out of the round. Survive 3 rounds.';
  teams = 0;
  spectateTarget: Kart | null = null;
  fuseTime = 20;

  stats = { passes: 0, explosions: 0, rounds: 0, roundWinners: [] as string[] };

  carrier: Kart | null = null;
  fuse = 0;
  round = 0;
  private lives = new Map<Kart, number>();
  private out = new Set<Kart>(); // out for this round
  private state: 'grace' | 'play' | 'intermission' | 'done' = 'grace';
  private stateT = 0;
  private passCd = 0;
  private lastGiver: Kart | null = null;
  private giverImmune = 0;
  private beepT = 0;
  private flash = 0;
  private time = 0;
  /** carrier is too slow: fuse burns x2 */
  burnFast = false;

  private bomb!: THREE.Group;
  private led!: THREE.MeshBasicMaterial;
  private fuseTip!: THREE.Object3D;
  private marker!: KartMarker;
  private el!: HTMLElement;
  private meEl!: HTMLElement;
  private lastKey = '';

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.stats = { passes: 0, explosions: 0, rounds: 0, roundWinners: [] };
    this.lives.clear();
    for (const k of ctx.karts) this.lives.set(k, LIVES);
    this.round = 1;
    this.ended = false;
    this.out.clear();
    this.state = 'grace';
    this.stateT = 2;
    this.carrier = null;
    this.spectateTarget = null;
    this.buildBomb(ctx);
    this.marker = new KartMarker(ctx.scene, C.danger, true);
    this.el = widget(
      ctx,
      'md-bomb',
      `<div class="rd"><span class="lb">ROUND</span><b>1/${ROUNDS}</b></div>
       <div class="fz"><div class="who"></div><div class="bar"><i></i></div></div>
       <div class="lv"></div>`,
    );
    this.meEl = widget(ctx, 'md-bomb-me', `<div class="band">YOU HAVE THE BOMB<b>20.0</b><small>Bump a kart to pass it · keep moving or the fuse burns x2</small></div>`);
  }

  private buildBomb(ctx: ModeContext) {
    const g = new THREE.Group();
    const shell = new THREE.MeshStandardMaterial({ color: 0x1b1e23, metalness: 0.65, roughness: 0.32 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xb08a4a, metalness: 1, roughness: 0.35 });
    this.led = new THREE.MeshBasicMaterial({ color: hot(C.danger, 3) });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.46, 32, 20), shell);
    body.castShadow = true;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.18, 16).translate(0, 0.5, 0), brass);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.035, 8, 40).rotateX(Math.PI / 2), this.led);
    const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.32, 6).translate(0, 0.16, 0), new THREE.MeshStandardMaterial({ color: 0x3a3228, roughness: 0.9 }));
    fuse.position.y = 0.58;
    fuse.rotation.z = 0.5;
    const tip = new THREE.Object3D();
    tip.position.set(-0.15, 0.86, 0);
    g.add(body, cap, band, fuse, tip);
    g.visible = false;
    ctx.scene.add(g);
    this.bomb = g;
    this.fuseTip = tip;
  }

  livesOf(k: Kart) {
    return this.lives.get(k) ?? 0;
  }

  /** karts still competing in the current round (alive or waiting to respawn) */
  remaining(ctx: ModeContext) {
    return ctx.karts.filter((k) => !this.out.has(k) && this.livesOf(k) > 0);
  }

  private giveBomb(k: Kart | null, ctx: ModeContext, from: Kart | null) {
    this.carrier = k;
    if (!k) return;
    this.passCd = 0.35;
    this.lastGiver = from;
    this.giverImmune = from ? 1.0 : 0;
    this.beepT = 0;
    if (k === ctx.player) {
      ctx.toast("YOU'VE GOT THE BOMB!");
      ctx.sound('mine_beep');
    } else if (from === ctx.player) {
      ctx.toast('BOMB PASSED!');
    }
  }

  private randomCarrier(ctx: ModeContext, exclude?: Kart | null) {
    const pool = this.remaining(ctx).filter((k) => k.alive && k !== exclude);
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }

  update(dt: number, ctx: ModeContext) {
    this.time += dt;
    this.stateT -= dt;
    this.passCd -= dt;
    this.giverImmune -= dt;

    if (this.state === 'grace' && this.stateT <= 0) {
      this.state = 'play';
      this.fuse = this.fuseTime;
      this.giveBomb(this.randomCarrier(ctx), ctx, null);
      if (this.carrier && this.carrier !== ctx.player) ctx.toast(`${this.carrier.name.toUpperCase()} HAS THE BOMB`);
    } else if (this.state === 'intermission' && this.stateT <= 0) {
      this.startRound(ctx);
    } else if (this.state === 'done' && this.stateT <= 0 && !this.ended) {
      this.ended = true;
      ctx.end();
    }

    if (this.state === 'play') {
      if (!this.carrier || !this.carrier.alive) {
        // carrier is waiting to respawn: hand over to someone still running
        if (!this.carrier || this.out.has(this.carrier)) this.giveBomb(this.randomCarrier(ctx), ctx, null);
      }
      const c = this.carrier;
      if (c && c.alive) {
        this.burnFast = c.speed < 10;
        this.fuse -= dt * (this.burnFast ? 2 : 1);
        // bump to pass
        if (this.passCd <= 0) {
          for (const o of ctx.karts) {
            if (o === c || !o.alive || this.out.has(o) || this.livesOf(o) <= 0) continue;
            if (o === this.lastGiver && this.giverImmune > 0) continue;
            if (Math.hypot(o.pos.x - c.pos.x, o.pos.z - c.pos.z) < PASS_DIST) {
              this.stats.passes++;
              const mid = new THREE.Vector3((o.pos.x + c.pos.x) / 2, 0.8, (o.pos.z + c.pos.z) / 2);
              ctx.fx.sparks(mid, 14, 8, hot(C.blazeHot, 5));
              ctx.fx.ring(mid, 0.4, 3.2, 0.35, C.danger, 2.5);
              ctx.sound('hit', mid);
              this.giveBomb(o, ctx, c);
              break;
            }
          }
        }
        // beeping speeds up as the fuse burns
        const left = Math.max(0, this.fuse / this.fuseTime);
        const interval = 0.09 + 0.9 * Math.pow(left, 1.3);
        this.beepT -= dt;
        if (this.beepT <= 0) {
          this.beepT = interval;
          this.flash = 1;
          const cc = this.carrier!;
          ctx.sound('mine_beep', cc === ctx.player ? undefined : cc.pos);
        }
        if (this.fuse <= 0) this.detonate(ctx);
      }
    }

    // bomb visuals
    this.flash = Math.max(0, this.flash - dt * 7);
    const c = this.carrier;
    const show = this.state === 'play' && !!c && c.alive;
    this.bomb.visible = show;
    if (show && c) {
      const bob = Math.sin(this.time * 5) * 0.08;
      this.bomb.position.set(c.pos.x, 2.15 + bob, c.pos.z);
      this.bomb.rotation.y += dt * 1.6;
      const s = 1 + this.flash * 0.12;
      this.bomb.scale.setScalar(s);
      this.led.color.copy(hot(C.danger, 1.2 + this.flash * 6));
      const tip = this.fuseTip.getWorldPosition(new THREE.Vector3());
      if (Math.random() < 0.7)
        ctx.fx.emitGlow({
          x: tip.x, y: tip.y, z: tip.z, vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 2,
          life: 0.25 + Math.random() * 0.2, size0: 0.22, size1: 0.04, c0: hot(C.blazeHot, 6), c1: hot(C.danger, 1), grav: -4, drag: 1,
        });
      this.marker.update(dt, c);
    } else this.marker.group.visible = false;

    // spectate the bomb when we are out
    const P = ctx.player;
    const outMe = this.out.has(P) || this.livesOf(P) <= 0;
    this.spectateTarget = outMe && !P.alive ? (c && c.alive ? c : this.remaining(ctx).find((k) => k.alive) ?? null) : null;

    this.updateHud(ctx);
  }

  private detonate(ctx: ModeContext) {
    const c = this.carrier!;
    this.stats.explosions++;
    const p = new THREE.Vector3(c.pos.x, 0.8, c.pos.z);
    ctx.fx.explosion(p, 2.2);
    ctx.fx.shockwave(p, 7, C.danger);
    ctx.sound('explosion', p);
    // shove everyone nearby
    for (const o of ctx.karts) {
      if (o === c || !o.alive) continue;
      const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 8 && d > 0.01) o.impulse((dx / d) * 18 * (1 - d / 8), (dz / d) * 18 * (1 - d / 8));
    }
    this.out.add(c);
    this.lives.set(c, Math.max(0, this.livesOf(c) - 1));
    this.carrier = null;
    c.shieldTime = 0;
    c.invulnTime = 0;
    ctx.weapons.damage(null, c, 9999, 'wall');
    if (c === ctx.player) ctx.toast(this.livesOf(c) > 0 ? 'BOOM — OUT FOR THE ROUND' : 'BOOM — NO LIVES LEFT');
    else ctx.toast(`${c.name.toUpperCase()} BLEW UP`);

    const rem = this.remaining(ctx);
    if (rem.length <= 1) {
      this.endRound(rem[0] ?? null, ctx);
      return;
    }
    this.fuse = this.fuseTime;
    this.giveBomb(this.randomCarrier(ctx), ctx, null);
  }

  private endRound(winner: Kart | null, ctx: ModeContext) {
    this.stats.rounds++;
    this.bomb.visible = false;
    this.carrier = null;
    if (winner) {
      winner.score += 1;
      this.stats.roundWinners.push(winner.name);
      ctx.toast(winner === ctx.player ? `YOU WIN ROUND ${this.round}!` : `${winner.name.toUpperCase()} WINS ROUND ${this.round}`);
      ctx.sound(winner === ctx.player ? 'kill_confirm' : 'countdown_go');
      ctx.fx.pickupSparkle(new THREE.Vector3(winner.pos.x, 1, winner.pos.z), C.blazeHot);
    }
    const contenders = ctx.karts.filter((k) => this.livesOf(k) > 0).length;
    if (this.round >= ROUNDS || contenders <= 1) {
      this.state = 'done';
      this.stateT = 2.5;
      return;
    }
    this.state = 'intermission';
    this.stateT = 4;
  }

  private ended = false;

  private startRound(ctx: ModeContext) {
    this.round++;
    this.out.clear();
    ctx.weapons.reset();
    const sp = ctx.arena.spawns.slice().sort(() => Math.random() - 0.5);
    let i = 0;
    for (const k of ctx.karts) {
      if (this.livesOf(k) <= 0) {
        this.out.add(k);
        continue;
      }
      const wasDead = !k.alive;
      const s = sp[i++ % sp.length];
      k.spawn(s.x, s.z, s.yaw);
      k.item = null;
      k.ammo = 0;
      k.applyVisuals();
      if (wasDead) ctx.weapons.onRespawn?.(k);
    }
    ctx.toast(`ROUND ${this.round}`);
    ctx.sound('countdown_go');
    this.state = 'grace';
    this.stateT = 2;
  }

  onKill(killer: Kart | null, victim: Kart, _w: ItemId | 'wall', ctx: ModeContext) {
    if (victim === this.carrier && this.state === 'play') {
      // shot off the bomb: it jumps to whoever did it
      const next = killer && killer !== victim && killer.alive && !this.out.has(killer) ? killer : this.randomCarrier(ctx, victim);
      this.fuse = Math.max(this.fuse, 5);
      this.giveBomb(next, ctx, null);
    }
    return false; // score = rounds won
  }

  canRespawn(k: Kart) {
    return !this.out.has(k) && this.livesOf(k) > 0;
  }

  canDamage() {
    return this.state === 'play' || this.state === 'grace';
  }

  rank(karts: Kart[]) {
    return karts.slice().sort((a, b) => b.score - a.score || this.livesOf(b) - this.livesOf(a) || b.kills - a.kills);
  }

  botHint(k: Kart, ctx: ModeContext) {
    if (this.state !== 'play' || !this.carrier) return null;
    const c = this.carrier;
    if (k === c) {
      // chase the nearest runner
      let best: Kart | null = null;
      let bd = Infinity;
      for (const o of ctx.karts) {
        if (o === k || !o.alive || this.out.has(o) || (o === this.lastGiver && this.giverImmune > 0)) continue;
        const d = o.pos.distanceToSquared(k.pos);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      return best ? { goal: best.pos.clone().addScaledVector(new THREE.Vector3(best.vel.x, 0, best.vel.y), 0.3) } : null;
    }
    const dx = k.pos.x - c.pos.x, dz = k.pos.z - c.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 22 && d > 0.01) {
      const h = ctx.arena.half * 0.85;
      const g = new THREE.Vector3(
        THREE.MathUtils.clamp(k.pos.x + (dx / d) * 22, -h, h),
        0,
        THREE.MathUtils.clamp(k.pos.z + (dz / d) * 22, -h, h),
      );
      return { goal: g };
    }
    return null;
  }

  private updateHud(ctx: ModeContext) {
    const P = ctx.player;
    const c = this.carrier;
    const mine = c === P && this.state === 'play';
    const left = Math.max(0, this.fuse);
    const who =
      this.state === 'intermission' ? 'NEXT ROUND' : this.state === 'grace' ? 'ARMING…' : c ? (c === P ? 'YOU' : esc(c.name)) : '—';
    const lives = this.livesOf(P);
    const key = `${this.round}|${who}|${lives}|${mine}|${left.toFixed(1)}|${this.state}|${this.burnFast}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.el.querySelector('.rd b')!.textContent = `${Math.min(this.round, ROUNDS)}/${ROUNDS}`;
    this.el.querySelector('.who')!.innerHTML = `<span>${who}</span><b>${this.state === 'play' ? left.toFixed(1) : ''}</b>`;
    (this.el.querySelector('.bar i') as HTMLElement).style.width = `${this.state === 'play' ? (left / this.fuseTime) * 100 : 0}%`;
    this.el.classList.toggle('crit', this.state === 'play' && left < 5);
    this.el.classList.toggle('fast', this.state === 'play' && this.burnFast);
    this.meEl.classList.toggle('fast', mine && this.burnFast);
    this.el.querySelector('.lv')!.innerHTML = Array.from({ length: LIVES }, (_, i) => `<i class="${i < lives ? 'on' : ''}"></i>`).join('');
    this.meEl.classList.toggle('on', mine);
    if (mine) this.meEl.querySelector('b')!.textContent = left.toFixed(1);
  }

  status() {
    return this.carrier ? `${this.carrier.name} holds the bomb` : `Round ${this.round}/${ROUNDS}`;
  }

  dispose(ctx: ModeContext) {
    ctx.scene.remove(this.bomb);
    this.bomb.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.marker.dispose(ctx.scene);
    this.el.remove();
    this.meEl.remove();
  }
}
