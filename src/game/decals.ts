import * as THREE from 'three';

/**
 * Pooled ground decals in ONE draw call per batch: a ring buffer of quads with per-vertex alpha that
 * fades over each quad's life. Multiply-blended (dst * mix(1, tint, a)) so marks darken whatever
 * ground is under them and never glow / bloom. Used for drift skid ribbons and explosion scorches.
 */
export class DecalBatch {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private col: Float32Array;
  private uv: Float32Array;
  private birth: Float32Array;
  private life: Float32Array;
  private a0: Float32Array;
  private next = 0;
  private live = 0;
  private aPos: THREE.BufferAttribute;
  private aCol: THREE.BufferAttribute;
  private aUv: THREE.BufferAttribute;
  private time = 0;

  constructor(readonly max: number, map: THREE.Texture, tint: number, readonly y: number, order: number) {
    this.pos = new Float32Array(max * 12);
    this.col = new Float32Array(max * 16);
    this.uv = new Float32Array(max * 8);
    this.birth = new Float32Array(max).fill(-1e9);
    this.life = new Float32Array(max).fill(1);
    this.a0 = new Float32Array(max);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) {
      const v = i * 4;
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    for (let i = 0; i < max * 4; i++) this.col[i * 4] = this.col[i * 4 + 1] = this.col[i * 4 + 2] = 1;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aUv = new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('color', this.aCol);
    g.setAttribute('uv', this.aUv);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshBasicMaterial({
      map,
      color: tint,
      vertexColors: true,
      transparent: true,
      premultipliedAlpha: true,
      blending: THREE.MultiplyBlending,
      side: THREE.DoubleSide, // quads are built from arbitrary ground points: never cull by winding
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Quad from 4 ground points: (ax,az)-(bx,bz) back edge, (cx,cz)-(dx,dz) front edge. */
  quad(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number, alpha: number, life: number, u0 = 0, u1 = 1) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const p = i * 12;
    const P = this.pos;
    const y = this.y;
    P[p] = ax; P[p + 1] = y; P[p + 2] = az;
    P[p + 3] = bx; P[p + 4] = y; P[p + 5] = bz;
    P[p + 6] = cx; P[p + 7] = y; P[p + 8] = cz;
    P[p + 9] = dx; P[p + 10] = y; P[p + 11] = dz;
    const q = i * 8;
    const U = this.uv;
    U[q] = 0; U[q + 1] = u0; U[q + 2] = 1; U[q + 3] = u0;
    U[q + 4] = 0; U[q + 5] = u1; U[q + 6] = 1; U[q + 7] = u1;
    this.birth[i] = this.time;
    this.life[i] = life;
    this.a0[i] = alpha;
    this.live = Math.min(this.max, this.live + 1);
    // positions / uvs only change here: upload just this quad
    this.aPos.addUpdateRange(p, 12);
    this.aPos.needsUpdate = true;
    this.aUv.addUpdateRange(q, 8);
    this.aUv.needsUpdate = true;
  }

  /** Rotated square centred at (x,z). */
  splat(x: number, z: number, size: number, rot: number, alpha: number, life: number) {
    const c = Math.cos(rot) * size * 0.5;
    const s = Math.sin(rot) * size * 0.5;
    // corners: back-left, back-right, front-left, front-right
    this.quad(x - c + s, z - s - c, x + c + s, z + s - c, x - c - s, z - s + c, x + c - s, z + s + c, alpha, life);
  }

  update(dt: number) {
    this.time += dt;
    if (this.live === 0) return;
    const C = this.col;
    let any = 0;
    let lo = -1;
    let hi = -1;
    for (let i = 0; i < this.max; i++) {
      const age = this.time - this.birth[i];
      const L = this.life[i];
      let a = 0;
      if (age < L) {
        const k = age / L;
        // hold, then fade out over the last 45 % of life
        a = this.a0[i] * (k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45);
        any++;
      }
      const o = i * 16;
      if (C[o + 3] === a) continue;
      C[o + 3] = C[o + 7] = C[o + 11] = C[o + 15] = a;
      if (lo < 0) lo = i;
      hi = i;
    }
    this.live = any;
    if (lo >= 0) {
      this.aCol.clearUpdateRanges();
      this.aCol.addUpdateRange(lo * 16, (hi - lo + 1) * 16);
      this.aCol.needsUpdate = true;
    }
  }

  clear() {
    this.birth.fill(-1e9);
    this.col.fill(0);
    for (let i = 0; i < this.max * 4; i++) this.col[i * 4] = this.col[i * 4 + 1] = this.col[i * 4 + 2] = 1;
    this.aCol.clearUpdateRanges();
    this.aCol.needsUpdate = true;
    this.live = 0;
  }
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Tyre track: soft edges across the width (u), faint tread pattern along the length (v). */
export function skidTexture() {
  return canvasTex(32, 64, (g) => {
    const img = g.createImageData(32, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 32; x++) {
        const u = x / 31;
        const edge = Math.min(1, Math.min(u, 1 - u) * 6);
        const tread = 0.78 + 0.22 * Math.sin((y / 64) * Math.PI * 16 + (u > 0.5 ? 1.2 : 0));
        const n = 0.85 + Math.random() * 0.15;
        const o = (y * 32 + x) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(255 * edge * tread * n);
      }
    }
    g.putImageData(img, 0, 0);
  });
}

/** Blast scorch: dark ragged core, sooty streaks, soft edge. */
export function scorchTexture() {
  return canvasTex(128, 128, (g) => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 60);
    grd.addColorStop(0, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    // radial soot streaks
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2;
      const r0 = 14 + rnd() * 10;
      const r1 = 40 + rnd() * 22;
      g.lineWidth = 2 + rnd() * 5;
      g.beginPath();
      g.moveTo(64 + Math.cos(a) * r0, 64 + Math.sin(a) * r0);
      g.lineTo(64 + Math.cos(a) * r1, 64 + Math.sin(a) * r1);
      g.stroke();
    }
    // a few blotches for an irregular outline
    for (let i = 0; i < 10; i++) {
      const a = rnd() * Math.PI * 2;
      const d = 22 + rnd() * 18;
      const x = 64 + Math.cos(a) * d;
      const y = 64 + Math.sin(a) * d;
      const rr = 8 + rnd() * 12;
      const b = g.createRadialGradient(x, y, 0, x, y, rr);
      b.addColorStop(0, 'rgba(255,255,255,0.5)');
      b.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = b;
      g.fillRect(0, 0, 128, 128);
    }
  });
}
