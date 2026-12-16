import * as THREE from 'three';
import type { Kart } from './kart';
import type { FX } from './fx';
import { DecalBatch, scorchTexture, skidTexture } from './decals';

interface Wheel {
  has: boolean;
  x: number;
  z: number;
  lx: number;
  lz: number;
  rx: number;
  rz: number;
  v: number;
}
interface Trail {
  w: [Wheel, Wheel];
  acc: number;
}

const SKID_STEP = 0.45; // m between ribbon points
const SKID_HALF_W = 0.17;
const SKID_LIFE = 7;
const SCORCH_LIFE = 16;
const FX_RANGE2 = 70 * 70;

const _kv = new THREE.Vector2();
const _p = new THREE.Vector3();

/**
 * Per-kart driving juice that isn't physics: skid ribbons, tiered drift sparks, mini-turbo bursts,
 * wall-scrape sparks, and pooled explosion scorch decals. Everything is pre-allocated.
 */
export class KartFeel {
  readonly skids: DecalBatch;
  readonly scorch: DecalBatch;
  private trails = new Map<Kart, Trail>();

  constructor(scene: THREE.Scene, private fx: FX) {
    this.skids = new DecalBatch(1600, skidTexture(), 0x1a1714, 0.022, 2);
    this.scorch = new DecalBatch(28, scorchTexture(), 0x0d0b0a, 0.026, 3);
    scene.add(this.skids.mesh, this.scorch.mesh);
  }

  /** Black blast mark under an explosion. */
  scorchAt(pos: THREE.Vector3, scale: number) {
    this.scorch.splat(pos.x, pos.z, 4 * scale, Math.random() * Math.PI * 2, 0.95, SCORCH_LIFE);
  }

  private trail(k: Kart) {
    let t = this.trails.get(k);
    if (!t) {
      const mk = (): Wheel => ({ has: false, x: 0, z: 0, lx: 0, lz: 0, rx: 0, rz: 0, v: 0 });
      t = { w: [mk(), mk()], acc: 0 };
      this.trails.set(k, t);
    }
    return t;
  }

  update(dt: number, karts: readonly Kart[], cam: THREE.Vector3) {
    for (const k of karts) {
      const t = this.trail(k);
      if (!k.alive) {
        t.w[0].has = t.w[1].has = false;
        k.evTier = k.evBoost = 0;
        k.scrape = 0;
        continue;
      }
      const dx = k.pos.x - cam.x;
      const dz = k.pos.z - cam.z;
      const near = dx * dx + dz * dz < FX_RANGE2;
      const yaw = k.yaw + k.visYaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const rx = fz;
      const rz = -fx;
      const W = 1.3 * k.spec.width * 0.56;
      const L = -1.9 * k.spec.length * 0.36;
      const marking = (k.drifting && k.speed > 6) || (k.spinTime > 0 && k.speed > 3);

      // skid ribbons (rear wheels)
      for (let i = 0; i < 2; i++) {
        const w = t.w[i];
        if (!marking || k.hopY > 0.02) {
          w.has = false;
          continue;
        }
        const side = i === 0 ? W : -W;
        const x = k.pos.x + rx * side + fx * L;
        const z = k.pos.z + rz * side + fz * L;
        if (!w.has) {
          w.has = true;
          w.x = x;
          w.z = z;
          w.lx = x - rx * SKID_HALF_W;
          w.lz = z - rz * SKID_HALF_W;
          w.rx = x + rx * SKID_HALF_W;
          w.rz = z + rz * SKID_HALF_W;
          continue;
        }
        const sx = x - w.x;
        const sz = z - w.z;
        const d = Math.hypot(sx, sz);
        if (d < SKID_STEP) continue;
        // edge perpendicular to the segment so the ribbon stays even width through the slide
        const px = (-sz / d) * SKID_HALF_W;
        const pz = (sx / d) * SKID_HALF_W;
        const nlx = x + px;
        const nlz = z + pz;
        const nrx = x - px;
        const nrz = z - pz;
        const v1 = w.v + d / 1.2;
        const alpha = k.drifting ? 0.78 + 0.06 * k.driftTier : 0.7;
        this.skids.quad(w.lx, w.lz, w.rx, w.rz, nlx, nlz, nrx, nrz, alpha, SKID_LIFE, w.v % 1, (w.v % 1) + (v1 - w.v));
        w.v = v1 % 1;
        w.x = x;
        w.z = z;
        w.lx = nlx;
        w.lz = nlz;
        w.rx = nrx;
        w.rz = nrz;
      }

      if (near) {
        // drift sparks at ~60 Hz regardless of frame rate
        t.acc += dt;
        let n = 0;
        while (t.acc >= 1 / 60 && n < 3) {
          t.acc -= 1 / 60;
          n++;
          if (k.drifting && k.speed > 6) {
            const tier = k.driftTier;
            if (tier === 0 && Math.random() > 0.35) continue;
            // spray out the back and to the outside of the turn
            const ox = -fx * 0.8 - rx * k.driftDir * 0.6;
            const oz = -fz * 0.8 - rz * k.driftDir * 0.6;
            _kv.copy(k.vel);
            for (let i = 0; i < 2; i++) {
              const side = i === 0 ? W : -W;
              this.fx.driftSparks(k.pos.x + rx * side + fx * L, k.pos.z + rz * side + fz * L, tier, ox, oz, _kv, tier === 0 ? 1 : 2);
            }
          }
        }
        if (t.acc > 0.1) t.acc = 0;

        if (k.evTier > 0) {
          _p.set(k.pos.x + fx * L, 0.3, k.pos.z + fz * L);
          this.fx.turboBurst(_p, k.evTier);
        }
        if (k.evBoost > 0) {
          _p.set(k.pos.x + fx * (L - 0.4), 0.35, k.pos.z + fz * (L - 0.4));
          this.fx.turboBurst(_p, k.evBoost);
        }
        if (k.scrape > 4) {
          _kv.copy(k.vel);
          this.fx.scrapeSparks(k.scrapeX, k.scrapeZ, Math.min(1, (k.scrape - 4) / 14), _kv);
        }
      }
      k.evTier = 0;
      k.evBoost = 0;
      k.scrape = 0;
    }
    this.skids.update(dt);
    this.scorch.update(dt);
  }

  forget(k: Kart) {
    this.trails.delete(k);
  }

  clear() {
    this.skids.clear();
    this.scorch.clear();
    this.trails.clear();
  }
}
