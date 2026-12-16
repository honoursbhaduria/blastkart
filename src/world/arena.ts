import * as THREE from 'three';

export interface Obstacle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

interface ObstacleDef extends Obstacle {
  kind: 'container' | 'crate' | 'pillar';
}

const HALF_X = 58;
const HALF_Z = 44;
const WALL_H = 2.6;

const OBSTACLES: ObstacleDef[] = [
  { minX: -22, maxX: -12, minZ: -6, maxZ: 2, height: 2.4, kind: 'container' },
  { minX: 12, maxX: 22, minZ: -2, maxZ: 6, height: 2.4, kind: 'container' },
  { minX: -6, maxX: 0, minZ: -30, maxZ: -24, height: 2.1, kind: 'container' },
  { minX: 0, maxX: 6, minZ: 24, maxZ: 30, height: 2.1, kind: 'container' },
  { minX: -42, maxX: -36, minZ: -20, maxZ: -10, height: 3.2, kind: 'pillar' },
  { minX: 36, maxX: 42, minZ: 10, maxZ: 20, height: 3.2, kind: 'pillar' },
  { minX: -34, maxX: -26, minZ: 16, maxZ: 20, height: 1.5, kind: 'crate' },
  { minX: 26, maxX: 34, minZ: -20, maxZ: -16, height: 1.5, kind: 'crate' },
  { minX: -2, maxX: 2, minZ: -12, maxZ: -8, height: 1.2, kind: 'crate' },
  { minX: -2, maxX: 2, minZ: 8, maxZ: 12, height: 1.2, kind: 'crate' },
];

export class Arena {
  readonly group = new THREE.Group();
  readonly halfX = HALF_X;
  readonly halfZ = HALF_Z;
  readonly wallHeight = WALL_H;
  readonly obstacles = OBSTACLES.map((o) => ({ ...o }));
  readonly spawnPoints: THREE.Vector3[] = [];
  readonly pickupPoints: THREE.Vector3[] = [];
  private textures: THREE.Texture[] = [];

  constructor() {
    this.buildFloor();
    this.buildWalls();
    this.buildObstacles();
    this.buildMarkings();
    this.buildSpawnPoints();
  }

  private texture(path: string, srgb: boolean): THREE.Texture {
    const tex = new THREE.TextureLoader().load(path);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tex);
    return tex;
  }

  private buildFloor() {
    const diff = this.texture('/assets/tex/asphalt_02_diff_1k.jpg', true);
    const nor = this.texture('/assets/tex/asphalt_02_nor_gl_1k.jpg', false);
    const rough = this.texture('/assets/tex/asphalt_02_rough_1k.jpg', false);
    for (const t of [diff, nor, rough]) t.repeat.set(12, 9);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(HALF_X * 2 + 8, HALF_Z * 2 + 8),
      new THREE.MeshStandardMaterial({
        map: diff,
        normalMap: nor,
        roughnessMap: rough,
        roughness: 0.95,
        metalness: 0.05,
        color: 0x9aa1a8,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.group.add(floor);

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(HALF_X * 2 + 40, 4, HALF_Z * 2 + 40),
      new THREE.MeshStandardMaterial({ color: 0x1a212b, roughness: 1 })
    );
    base.position.y = -2.2;
    base.receiveShadow = true;
    this.group.add(base);
  }

  private buildWalls() {
    const diff = this.texture('/assets/tex/rusty_metal_02_diff_1k.jpg', true);
    const rough = this.texture('/assets/tex/rusty_metal_02_rough_1k.jpg', false);
    diff.repeat.set(8, 1);
    rough.repeat.set(8, 1);
    const mat = new THREE.MeshStandardMaterial({
      map: diff,
      roughnessMap: rough,
      roughness: 0.8,
      metalness: 0.5,
      color: 0x8d99a8,
    });
    const t = 1.6;
    const walls = [
      { x: 0, z: -HALF_Z - t / 2, w: HALF_X * 2 + t * 2, d: t },
      { x: 0, z: HALF_Z + t / 2, w: HALF_X * 2 + t * 2, d: t },
      { x: -HALF_X - t / 2, z: 0, w: t, d: HALF_Z * 2 },
      { x: HALF_X + t / 2, z: 0, w: t, d: HALF_Z * 2 },
    ];
    for (const w of walls) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.w, WALL_H, w.d), mat);
      mesh.position.set(w.x, WALL_H / 2, w.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    const trimMat = new THREE.MeshBasicMaterial({ color: 0xff8a1e });
    const trimGeo = new THREE.BoxGeometry(HALF_X * 2 + t * 2, 0.18, 0.18);
    for (const z of [-HALF_Z - 0.02, HALF_Z + 0.02]) {
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.position.set(0, WALL_H - 0.1, z);
      this.group.add(trim);
    }
  }

  private buildObstacles() {
    const concreteDiff = this.texture('/assets/tex/concrete_floor_worn_001_diff_1k.jpg', true);
    const concreteNor = this.texture('/assets/tex/concrete_floor_worn_001_nor_gl_1k.jpg', false);
    const concreteRough = this.texture('/assets/tex/concrete_floor_worn_001_rough_1k.jpg', false);
    concreteDiff.repeat.set(2, 1);
    concreteNor.repeat.set(2, 1);
    concreteRough.repeat.set(2, 1);
    const concrete = new THREE.MeshStandardMaterial({
      map: concreteDiff,
      normalMap: concreteNor,
      roughnessMap: concreteRough,
      roughness: 0.9,
      color: 0xb3b8bd,
    });

    const rustDiff = this.texture('/assets/tex/rusty_metal_02_diff_1k.jpg', true);
    const rustRough = this.texture('/assets/tex/rusty_metal_02_rough_1k.jpg', false);
    rustDiff.repeat.set(2, 1);
    const rust = new THREE.MeshStandardMaterial({
      map: rustDiff,
      roughnessMap: rustRough,
      roughness: 0.75,
      metalness: 0.45,
      color: 0xb08a6e,
    });

    for (const o of this.obstacles) {
      const w = o.maxX - o.minX;
      const d = o.maxZ - o.minZ;
      const mat = o.kind === 'container' ? rust : concrete;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, o.height, d), mat);
      mesh.position.set((o.minX + o.maxX) / 2, o.height / 2, (o.minZ + o.maxZ) / 2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      if (o.kind !== 'container') {
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.25, 0.16, d + 0.25),
          new THREE.MeshBasicMaterial({ color: 0xffb02e })
        );
        cap.position.set(mesh.position.x, o.height + 0.04, mesh.position.z);
        this.group.add(cap);
      }
    }
  }

  private buildMarkings() {
    const lineMat = new THREE.MeshBasicMaterial({
      color: 0xf2f4f7,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(8.6, 9.1, 64), lineMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    this.group.add(ring);

    const ring2 = new THREE.Mesh(new THREE.RingGeometry(3.4, 3.7, 48), lineMat.clone());
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.y = 0.02;
    this.group.add(ring2);

    const stripeGeo = new THREE.PlaneGeometry(0.45, HALF_Z * 2 - 8);
    const stripeMat = new THREE.MeshBasicMaterial({
      color: 0xffb02e,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
    });
    for (const x of [-HALF_X + 10, HALF_X - 10]) {
      const s = new THREE.Mesh(stripeGeo, stripeMat);
      s.rotation.x = -Math.PI / 2;
      s.position.set(x, 0.02, 0);
      this.group.add(s);
    }
  }

  private buildSpawnPoints() {
    const spawns: Array<[number, number]> = [
      [0, -34],
      [0, 34],
      [-46, 0],
      [46, 0],
      [-32, -30],
      [32, -30],
      [-32, 30],
      [32, 30],
    ];
    for (const [x, z] of spawns) this.spawnPoints.push(new THREE.Vector3(x, 0, z));

    const pickups: Array<[number, number]> = [
      [0, 0],
      [-16, 0],
      [16, 0],
      [0, -18],
      [0, 18],
      [-40, -10],
      [40, 10],
      [-40, 28],
      [40, -28],
      [-10, 32],
      [10, -32],
    ];
    for (const [x, z] of pickups) this.pickupPoints.push(new THREE.Vector3(x, 0, z));
  }

  addTo(scene: THREE.Scene) {
    scene.add(this.group);
  }

  removeFrom(scene: THREE.Scene) {
    scene.remove(this.group);
  }

  /** Push a circle out of walls and obstacles. Mutates pos and reflects velocity. */
  resolve(pos: THREE.Vector3, radius: number, vel?: THREE.Vector3) {
    const limitX = HALF_X - radius;
    const limitZ = HALF_Z - radius;
    if (pos.x < -limitX) {
      pos.x = -limitX;
      if (vel) vel.x = Math.max(0, vel.x);
    } else if (pos.x > limitX) {
      pos.x = limitX;
      if (vel) vel.x = Math.min(0, vel.x);
    }
    if (pos.z < -limitZ) {
      pos.z = -limitZ;
      if (vel) vel.z = Math.max(0, vel.z);
    } else if (pos.z > limitZ) {
      pos.z = limitZ;
      if (vel) vel.z = Math.min(0, vel.z);
    }

    for (const o of this.obstacles) {
      const cx = THREE.MathUtils.clamp(pos.x, o.minX, o.maxX);
      const cz = THREE.MathUtils.clamp(pos.z, o.minZ, o.maxZ);
      let dx = pos.x - cx;
      let dz = pos.z - cz;
      let d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;

      if (d2 < 1e-6) {
        const left = pos.x - o.minX;
        const right = o.maxX - pos.x;
        const back = pos.z - o.minZ;
        const front = o.maxZ - pos.z;
        const m = Math.min(left, right, back, front);
        if (m === left) {
          pos.x = o.minX - radius;
          if (vel) vel.x = Math.min(0, vel.x);
        } else if (m === right) {
          pos.x = o.maxX + radius;
          if (vel) vel.x = Math.max(0, vel.x);
        } else if (m === back) {
          pos.z = o.minZ - radius;
          if (vel) vel.z = Math.min(0, vel.z);
        } else {
          pos.z = o.maxZ + radius;
          if (vel) vel.z = Math.max(0, vel.z);
        }
        continue;
      }

      const d = Math.sqrt(d2);
      dx /= d;
      dz /= d;
      const push = radius - d;
      pos.x += dx * push;
      pos.z += dz * push;
      if (vel) {
        const vn = vel.x * dx + vel.z * dz;
        if (vn < 0) {
          vel.x -= vn * dx;
          vel.z -= vn * dz;
        }
      }
      d2 = 0;
    }
  }

  isBlocked(x: number, z: number, radius: number): boolean {
    if (x < -HALF_X + radius || x > HALF_X - radius) return true;
    if (z < -HALF_Z + radius || z > HALF_Z - radius) return true;
    for (const o of this.obstacles) {
      const cx = THREE.MathUtils.clamp(x, o.minX, o.maxX);
      const cz = THREE.MathUtils.clamp(z, o.minZ, o.maxZ);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  }

  randomFloorPoint(margin = 8): THREE.Vector3 {
    for (let i = 0; i < 30; i++) {
      const x = (Math.random() * 2 - 1) * (HALF_X - margin);
      const z = (Math.random() * 2 - 1) * (HALF_Z - margin);
      if (!this.isBlocked(x, z, 4)) return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(0, 0, 0);
  }

  dispose() {
    for (const t of this.textures) t.dispose();
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
  }
}
