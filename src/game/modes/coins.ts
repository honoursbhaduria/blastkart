import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, clearTeams, esc, hot, pointFree, randomFreePoint, rankByScore, softDisc, widget } from './common';

const MAX = 220;
const GRAV = 26;
const PICK_R = 1.9;

interface Coin {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number;
  flying: boolean;
  phase: number;
  from: Kart | null; // dropped by (can't re-collect immediately)
}

/**
 * Coin Rush: grab gold coins; getting eliminated scatters half of yours. Richest at time-out wins.
 * Twist, MAGNET DRIFT: while drifting, your kart pulls in loose coins within 6 m, so a good drift arc
 * through a scatter vacuums it up.
 */
export class CoinRush implements GameMode {
  id = 'coins';
  name = 'Coin Rush';
  description = 'Collect gold coins; drift to magnet them in. Get eliminated and you spill half your stash.';
  teams = 0;
  stats = { collected: 0, dropped: 0, spawned: 0, magnetized: 0 };

  coins: Coin[] = [];
  private mesh!: THREE.InstancedMesh;
  private glow!: THREE.InstancedMesh;
  private spawnT = 0;
  private time = 0;
  private dummy = new THREE.Object3D();
  private el!: HTMLElement;
  private shown = 0;
  private lastKey = '';
  private sfxCd = 0;
  private field = 40;

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.coins = [];
    this.stats = { collected: 0, dropped: 0, spawned: 0, magnetized: 0 };
    for (const k of ctx.karts) k.score = 0;
    this.field = Math.min(70, 24 + ctx.karts.length * 4);

    // lathed coin: raised rim + recessed face so the metal catches highlights
    const prof = [
      [0, 0.03], [0.3, 0.03], [0.34, 0.05], [0.43, 0.055], [0.47, 0.035], [0.47, -0.035], [0.43, -0.055], [0.34, -0.05], [0.3, -0.03], [0, -0.03],
    ].map(([x, y]) => new THREE.Vector2(x, y)).reverse();
    const body = new THREE.LatheGeometry(prof, 40).rotateX(Math.PI / 2);
    // raised five-point star minted on both faces (one merged geometry, one draw call)
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 0.105 : 0.235, a = Math.PI / 2 + (i * Math.PI) / 5;
      if (i === 0) star.moveTo(Math.cos(a) * r, Math.sin(a) * r); else star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    star.closePath();
    const sx = { depth: 0.022, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 1 };
    const front = new THREE.ExtrudeGeometry(star, sx).translate(0, 0, 0.026);
    const back = new THREE.ExtrudeGeometry(star, sx).rotateY(Math.PI).translate(0, 0, -0.026);
    const strip = (g: THREE.BufferGeometry) => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k); return o; };
    const geo = mergeGeometries([strip(body), strip(front), strip(back)]) ?? body;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffcf4a,
      metalness: 1,
      roughness: 0.16,
      emissive: new THREE.Color(0xffb020),
      emissiveIntensity: 0.22,
      envMapIntensity: 1.2, // glare pass: 1.9 + roughness 0.16 made every coin a hot specular
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    const gg = new THREE.PlaneGeometry(1.8, 1.8).rotateX(-Math.PI / 2);
    const gm = new THREE.MeshBasicMaterial({ color: hot(C.gold, 1.1), map: softDisc(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.glow = new THREE.InstancedMesh(gg, gm, MAX);
    this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glow.count = 0;
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 2;
    ctx.scene.add(this.mesh, this.glow);

    for (let i = 0; i < 8; i++) this.spawnCluster(ctx);
    this.el = widget(ctx, 'md-coins', `<div class="me"><i class="coin"></i><b>0</b></div><div class="lead"></div>`);
  }

  private add(c: Omit<Coin, 'phase' | 'age'>) {
    if (this.coins.length >= MAX) return false;
    this.coins.push({ ...c, age: 0, phase: Math.random() * Math.PI * 2 });
    return true;
  }

  private spawnCluster(ctx: ModeContext) {
    const p = randomFreePoint(ctx.arena, 2.5, 0.9);
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = n > 3 ? 1.7 : 1.2;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (!pointFree(ctx.arena, x, z, 0.6)) continue;
      if (this.add({ x, y: 4 + Math.random(), z, vx: 0, vy: 0, vz: 0, flying: true, from: null })) this.stats.spawned++;
    }
  }

  /** Throws `n` coins out of a kart that just got eliminated. */
  private scatter(k: Kart, n: number, ctx: ModeContext) {
    const T = 0.75;
    for (let i = 0; i < n; i++) {
      let tx = k.pos.x, tz = k.pos.z;
      for (let tries = 0; tries < 10; tries++) {
        const a = Math.random() * Math.PI * 2;
        const r = 2.5 + Math.random() * 5.5;
        tx = k.pos.x + Math.cos(a) * r;
        tz = k.pos.z + Math.sin(a) * r;
        if (pointFree(ctx.arena, tx, tz, 0.8)) break;
      }
      this.add({
        x: k.pos.x, y: 1, z: k.pos.z,
        vx: (tx - k.pos.x) / T, vy: 0.5 * GRAV * T - 1 / T, vz: (tz - k.pos.z) / T,
        flying: true, from: k,
      });
    }
  }

  update(dt: number, ctx: ModeContext) {
    this.time += dt;
    this.sfxCd -= dt;

    // spawning
    const onField = this.coins.length;
    this.spawnT -= dt;
    if (this.spawnT <= 0 && onField < this.field) {
      this.spawnCluster(ctx);
      this.spawnT = 1.6 + Math.random() * 1.2;
    }

    // simulate + collect
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.age += dt;
      if (c.flying) {
        c.vy -= GRAV * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        const h = ctx.arena.half - 0.6;
        c.x = THREE.MathUtils.clamp(c.x, -h, h);
        c.z = THREE.MathUtils.clamp(c.z, -h, h);
        if (c.y <= 0.75 && c.vy < 0) {
          c.y = 0.75;
          if (Math.abs(c.vy) > 4 && (c.vx || c.vz)) {
            c.vy *= -0.35; // little bounce
            c.vx *= 0.5;
            c.vz *= 0.5;
          } else {
            c.flying = false;
            c.vx = c.vy = c.vz = 0;
          }
        }
      }
      if (c.age < 0.35) continue;
      if (!c.flying) {
        // magnet drift
        for (const k of ctx.karts) {
          if (!k.alive || !k.drifting || (k === c.from && c.age < 1.2)) continue;
          const dx = k.pos.x - c.x, dz = k.pos.z - c.z;
          const d = Math.hypot(dx, dz);
          if (d < 6 && d > 0.01) {
            const sp = Math.min(d, (8 + (6 - d) * 3) * dt);
            c.x += (dx / d) * sp;
            c.z += (dz / d) * sp;
            if (c.age < 99) this.stats.magnetized++;
            c.age = Math.max(c.age, 99); // count once
            break;
          }
        }
      }
      for (const k of ctx.karts) {
        if (!k.alive || (k === c.from && c.age < 1.2)) continue;
        const dx = k.pos.x - c.x, dz = k.pos.z - c.z;
        if (dx * dx + dz * dz < PICK_R * PICK_R && c.y < 2.4) {
          k.score += 1;
          this.stats.collected++;
          this.coins.splice(i, 1);
          const p = new THREE.Vector3(c.x, c.y, c.z);
          for (let j = 0; j < 5; j++)
            ctx.fx.emitGlow({
              x: p.x, y: p.y, z: p.z, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 3,
              life: 0.35 + Math.random() * 0.25, size0: 0.3, size1: 0.05, c0: hot(C.gold, 5), c1: hot(C.blaze, 0.6), drag: 2, grav: -3,
            });
          if (k === ctx.player) {
            ctx.fx.ring(new THREE.Vector3(k.pos.x, 0, k.pos.z), 0.6, 2.4, 0.25, C.gold, 2);
            if (this.sfxCd <= 0) {
              ctx.sound('pickup');
              this.sfxCd = 0.06;
            }
          }
          break;
        }
      }
    }

    // instances
    const d = this.dummy;
    const t = this.time;
    this.coins.forEach((c, i) => {
      // springy pop-in (easeOutBack), bigger chunkier coin, slight forward tilt so the minted star reads
      const a = Math.min(1, c.age / 0.32), k = 1.9;
      const s = 1 + (k + 1) * Math.pow(a - 1, 3) + k * Math.pow(a - 1, 2);
      d.position.set(c.x, c.y + 0.18 + (c.flying ? 0 : Math.abs(Math.sin(t * 2.6 + c.phase)) * 0.22), c.z);
      d.rotation.set(c.flying ? 0 : -0.22, t * 2.6 + c.phase, c.flying ? t * 9 : 0);
      d.scale.setScalar(s * 1.45);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
      d.position.set(c.x, 0.04, c.z);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(Math.max(0, s) * (c.flying ? 0.5 : 0.75 + 0.08 * Math.sin(t * 4 + c.phase)));
      d.updateMatrix();
      this.glow.setMatrixAt(i, d.matrix);
    });
    this.mesh.count = this.glow.count = this.coins.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;

    // HUD (count-up tween)
    const P = ctx.player;
    this.shown += (P.score - this.shown) * Math.min(1, dt * 10);
    if (Math.abs(P.score - this.shown) < 0.5) this.shown = P.score;
    const lead = rankByScore(ctx.karts)[0];
    const key = `${Math.round(this.shown)}|${lead?.name}|${lead?.score}`;
    if (key !== this.lastKey) {
      const prev = this.lastKey.split('|')[0];
      this.lastKey = key;
      const b = this.el.querySelector('.me b')!;
      b.textContent = String(Math.round(this.shown));
      if (prev && Number(prev) < Math.round(this.shown)) {
        this.el.classList.remove('bump');
        void this.el.offsetWidth;
        this.el.classList.add('bump');
      }
      this.el.querySelector('.lead')!.innerHTML =
        lead && lead.score > 0 ? (lead === P ? `<span>YOU LEAD</span>` : `<span>LEADER</span> ${esc(lead.name)} <b>${lead.score}</b>`) : `<span>GRAB THE GOLD</span>`;
    }
  }

  onKill(_killer: Kart | null, victim: Kart, _w: ItemId | 'wall', ctx: ModeContext) {
    const n = Math.floor(victim.score / 2);
    if (n > 0) {
      victim.score -= n;
      this.stats.dropped += n;
      this.scatter(victim, n, ctx);
      if (victim === ctx.player) ctx.toast(`DROPPED ${n} COINS`);
    }
    return false; // score = coins, not eliminations
  }

  botHint(k: Kart) {
    // no item: go for the nearest coin instead of a crate; with an item, only detour for close coins
    let best: Coin | null = null;
    let bd = Infinity;
    for (const c of this.coins) {
      if (c.flying && c.age < 0.5) continue;
      const d = (c.x - k.pos.x) ** 2 + (c.z - k.pos.z) ** 2;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best) return null;
    const near = bd < 12 * 12;
    if (!k.item ? k.id % 3 !== 0 || near : near && k.id % 2 === 0) return { goal: new THREE.Vector3(best.x, 0, best.z) };
    return null;
  }

  rank(karts: Kart[]) {
    return rankByScore(karts);
  }

  status(ctx: ModeContext) {
    return `${ctx.player.score} coins`;
  }

  dispose(ctx: ModeContext) {
    ctx.scene.remove(this.mesh, this.glow);
    this.mesh.geometry.dispose();
    this.glow.geometry.dispose();
    this.mesh.dispose();
    this.glow.dispose();
    this.el.remove();
    this.coins = [];
  }
}
