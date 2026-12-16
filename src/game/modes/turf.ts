import * as THREE from 'three';
import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { GameMode, ModeContext } from './types';
import { C, KartMarker, TagTinter, clearTeams, esc, widget } from './common';

const N = 80; // grid cells per side
const BRUSH = 1.5; // m, rolling
const BRUSH_DRIFT = 3.0; // m, drifting (burnout)
const BRUSH_BOOST = 0.7; // m extra while boosting
const SPLASH = 5.5; // m, wreck radius flipped to the attacker
const MIN_SPEED = 2.5;

/** 8 distinct lane colours (DESIGN.md accents + two extras), slot 0 is the local player. */
const PALETTE = [C.blaze, C.ion, C.volt, C.gold, '#b26bff', '#ff4fd8', '#dfe6ee', C.danger];

/**
 * Turf Burn: your tyres burn your colour into the arena floor. Own the biggest share of the floor at time-out.
 * Twist, BURNOUT: drifting lays a stripe twice as wide (boost adds more), so the floor rewards long
 * committed slides; and knocking a kart out flips the floor around its wreck to your colour.
 */
export class TurfBurn implements GameMode {
  id = 'turf';
  name = 'Turf Burn';
  description = 'Your tyres burn your colour into the floor. Drift for a wider stripe. Own the most floor when time runs out.';
  teams = 0;
  stats = { painted: 0, splashes: 0 };

  owner = new Int8Array(N * N).fill(-1);
  counts: number[] = [];
  paintable = 1;
  private mask = new Uint8Array(N * N); // 1 = drivable cell
  private slots = new Map<Kart, number>();
  private markers = new Map<Kart, KartMarker>();
  private tinter = new TagTinter();
  private half = 60;
  private cs = 1.5;
  private tex!: THREE.DataTexture;
  private data!: Uint8Array;
  private mesh!: THREE.Mesh;
  private dirty = false;
  private el!: HTMLElement;
  private hudT = 0;
  private lastKey = '';
  private botGoal = new Map<Kart, { p: THREE.Vector3; t: number }>();
  private rgb: [number, number, number][] = [];
  private time = 0;

  setup(ctx: ModeContext) {
    clearTeams(ctx.karts);
    this.stats = { painted: 0, splashes: 0 };
    this.half = ctx.arena.half;
    this.cs = (this.half * 2) / N;
    this.owner.fill(-1);
    this.counts = PALETTE.map(() => 0);
    this.rgb = PALETTE.map((c) => {
      const col = new THREE.Color(c);
      return [Math.round(col.r * 255), Math.round(col.g * 255), Math.round(col.b * 255)];
    });
    // drivable cells (centre not inside an obstacle)
    let n = 0;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = -this.half + (i + 0.5) * this.cs, z = -this.half + (j + 0.5) * this.cs;
        const free = !ctx.arena.boxes.some((b) => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
        this.mask[j * N + i] = free ? 1 : 0;
        if (free) n++;
      }
    this.paintable = Math.max(1, n);

    this.slots.clear();
    const order = [ctx.player, ...ctx.karts.filter((k) => k !== ctx.player)];
    order.forEach((k) => this.slotOf(k, ctx));
    for (const k of ctx.karts) k.score = 0;

    this.data = new Uint8Array(N * N * 4);
    this.tex = new THREE.DataTexture(this.data, N, N, THREE.RGBAFormat);
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.needsUpdate = true;
    const mat = new THREE.MeshBasicMaterial({
      map: this.tex,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(this.half * 2, this.half * 2).rotateX(-Math.PI / 2), mat);
    this.mesh.position.y = 0.025;
    this.mesh.renderOrder = 1;
    ctx.scene.add(this.mesh);

    this.el = widget(ctx, 'md-turf', `<div class="me"><span class="lb">YOUR TURF</span><b>0%</b></div><div class="share"></div>`);
  }

  private slotOf(k: Kart, ctx: ModeContext) {
    let s = this.slots.get(k);
    if (s === undefined) {
      s = this.slots.size % PALETTE.length;
      this.slots.set(k, s);
      this.markers.set(k, new KartMarker(ctx.scene, PALETTE[s], k === ctx.player));
    }
    return s;
  }

  /** world point -> cell index (or -1 outside) */
  cellAt(x: number, z: number) {
    const i = Math.floor((x + this.half) / this.cs);
    const j = Math.floor((z + this.half) / this.cs);
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  }

  private setCell(c: number, s: number) {
    const prev = this.owner[c];
    if (prev === s || !this.mask[c]) return false;
    if (prev >= 0) this.counts[prev]--;
    this.owner[c] = s;
    this.counts[s]++;
    // texture rows run +z -> -z (plane rotated onto the floor)
    const i = c % N, j = (c / N) | 0;
    const o = ((N - 1 - j) * N + i) * 4;
    const [r, g, b] = this.rgb[s];
    this.data[o] = r;
    this.data[o + 1] = g;
    this.data[o + 2] = b;
    this.data[o + 3] = 255;
    this.dirty = true;
    return true;
  }

  private paintDisc(x: number, z: number, r: number, s: number) {
    let n = 0;
    const i0 = Math.max(0, Math.floor((x - r + this.half) / this.cs));
    const i1 = Math.min(N - 1, Math.floor((x + r + this.half) / this.cs));
    const j0 = Math.max(0, Math.floor((z - r + this.half) / this.cs));
    const j1 = Math.min(N - 1, Math.floor((z + r + this.half) / this.cs));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const cx = -this.half + (i + 0.5) * this.cs, cz = -this.half + (j + 0.5) * this.cs;
        if ((cx - x) ** 2 + (cz - z) ** 2 <= r * r && this.setCell(j * N + i, s)) n++;
      }
    return n;
  }

  share(k: Kart) {
    const s = this.slots.get(k);
    return s === undefined ? 0 : this.counts[s] / this.paintable;
  }

  update(dt: number, ctx: ModeContext) {
    this.time += dt;
    for (const k of ctx.karts) {
      const s = this.slotOf(k, ctx);
      this.markers.get(k)!.update(dt, k);
      if (!k.alive || k.speed < MIN_SPEED) continue;
      const r = (k.drifting ? BRUSH_DRIFT : BRUSH) + (k.boostTime > 0 ? BRUSH_BOOST : 0);
      // paint at the rear axle so the stripe trails the kart
      const f = k.forward();
      this.stats.painted += this.paintDisc(k.pos.x - f.x * 0.8, k.pos.z - f.y * 0.8, r, s);
    }
    if (this.dirty) {
      this.tex.needsUpdate = true;
      this.dirty = false;
    }
    // score = whole-percent share of the floor (ranking uses exact cell counts)
    for (const k of ctx.karts) k.score = Math.round(this.share(k) * 100);
    this.tinter.update(dt, ctx.karts, (k) => this.kartColor(k));

    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.25;
      this.updateHud(ctx);
    }
  }

  private updateHud(ctx: ModeContext) {
    const P = ctx.player;
    const ranked = this.rank(ctx.karts);
    const pct = (this.share(P) * 100).toFixed(1);
    const segs = ranked
      .filter((k) => this.share(k) > 0.002)
      .map((k) => `<i style="width:${(this.share(k) * 100).toFixed(2)}%;background:${PALETTE[this.slots.get(k)!]}"${k === P ? ' class="me"' : ''}></i>`)
      .join('');
    const lead = ranked[0];
    const leadTxt = lead && this.share(lead) > 0 ? (lead === P ? 'YOU LEAD' : `${esc(lead.name)} ${(this.share(lead) * 100).toFixed(0)}%`) : 'START BURNING';
    const key = `${pct}|${segs}|${leadTxt}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.el.querySelector('.me b')!.textContent = `${pct}%`;
    (this.el.querySelector('.me b') as HTMLElement).style.color = PALETTE[this.slots.get(P) ?? 0];
    this.el.querySelector('.share')!.innerHTML = `<div class="bar">${segs}</div><div class="md-lead">${leadTxt}</div>`;
  }

  onKill(killer: Kart | null, victim: Kart, _w: ItemId | 'wall', ctx: ModeContext) {
    if (killer && killer !== victim) {
      const s = this.slotOf(killer, ctx);
      const n = this.paintDisc(victim.pos.x, victim.pos.z, SPLASH, s);
      this.stats.splashes++;
      ctx.fx.ring(new THREE.Vector3(victim.pos.x, 0.1, victim.pos.z), 0.5, SPLASH, 0.45, PALETTE[s], 2.5);
      if (killer === ctx.player && n > 0) ctx.toast('TURF CLAIMED');
    }
    return false; // score = floor share
  }

  botHint(k: Kart, ctx: ModeContext) {
    // armed bots with someone close go hunting (a knockout splashes their floor)
    if (k.item && k.id % 2 === 0) {
      const near = ctx.karts.some((o) => o !== k && o.alive && o.pos.distanceToSquared(k.pos) < 22 * 22);
      if (near) return null;
    }
    const me = this.slotOf(k, ctx);
    let g = this.botGoal.get(k);
    const now = this.time;
    const reached = g && Math.hypot(g.p.x - k.pos.x, g.p.z - k.pos.z) < 3;
    const owned = g && this.owner[this.cellAt(g.p.x, g.p.z)] === me;
    if (!g || reached || owned || now - g.t > 4) {
      // sample floor cells: prefer rivals' turf, then blank floor, not too far away
      let best = -1, bs = -Infinity;
      for (let n = 0; n < 24; n++) {
        const c = (Math.random() * N * N) | 0;
        if (!this.mask[c]) continue;
        const o = this.owner[c];
        if (o === me) continue;
        const cx = -this.half + ((c % N) + 0.5) * this.cs, cz = -this.half + (((c / N) | 0) + 0.5) * this.cs;
        const sc = (o < 0 ? 1 : 1.3) - Math.hypot(cx - k.pos.x, cz - k.pos.z) / 70;
        if (sc > bs) {
          bs = sc;
          best = c;
        }
      }
      if (best < 0) return null;
      const p = new THREE.Vector3(-this.half + ((best % N) + 0.5) * this.cs, 0, -this.half + (((best / N) | 0) + 0.5) * this.cs);
      g = { p, t: now };
      this.botGoal.set(k, g);
    }
    return { goal: g.p };
  }

  kartColor(k: Kart) {
    const s = this.slots.get(k);
    return s === undefined ? null : PALETTE[s];
  }

  rank(karts: Kart[]) {
    return karts.slice().sort((a, b) => this.share(b) - this.share(a) || b.kills - a.kills || a.deaths - b.deaths);
  }

  status(ctx: ModeContext) {
    return `${(this.share(ctx.player) * 100).toFixed(0)}% of the floor`;
  }

  dispose(ctx: ModeContext) {
    ctx.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.tex.dispose();
    for (const m of this.markers.values()) m.dispose(ctx.scene);
    this.markers.clear();
    this.tinter.reset();
    this.el.remove();
  }
}
