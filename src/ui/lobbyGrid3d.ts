import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildKartMesh } from '../game/kartModel';
import { PROCEDURAL_BODIES } from '../game/cosmetics';
import type { KartLook } from '../game/kart';

/**
 * Live starting grid behind the waiting lobby: a dark pit-lane apron, one parked kart (+ driver) per seat with the
 * two teams facing each other across the centre, a start-light gantry that mirrors the lobby lights, idle engine
 * wobble and a slow camera dolly. New seats roll into their slot, READY flashes the headlights, START swoops the
 * camera down the grid.
 *
 * Cheap by construction: each kart is baked into one merged mesh per material (~8-12 draw calls), the apron, slot
 * marks and gantry are a handful more, no shadows, pixel ratio <= 1. Pauses while the tab is hidden; dispose() frees
 * everything. Callers fall back to the static backdrop image in Lite mode / with shadows off.
 */

export interface GridSeat {
  key: string;
  team: 0 | 1;
  index: number;
  look: KartLook;
}

const SLOT_Z = 3.1;
const ROLL_S = 1.3;
const TEAM_COL = [0xff5a14, 0x3cc4f0];

interface Parked {
  key: string;
  root: THREE.Group;
  head: THREE.MeshStandardMaterial | null;
  owned: THREE.BufferGeometry[];
  ownedMats: THREE.Material[];
  from: THREE.Vector3;
  to: THREE.Vector3;
  yaw: number;
  t: number;
  flash: number;
  phase: number;
  lookSig: string;
}

/** slot position for seat `index` on `team` (BLAZE left facing +x, ION right facing -x), rows centred */
function slotPos(team: 0 | 1, index: number, n: number) {
  const col = Math.floor(index / 4);
  const row = index % 4;
  const rows = Math.min(4, n - col * 4);
  const side = team === 0 ? -1 : 1;
  const x = side * (3.4 + col * 4.4 + (row % 2) * 1.1);
  const z = (row - (rows - 1) / 2) * SLOT_Z;
  return new THREE.Vector3(x, 0, z);
}

/** Kart mesh baked to one mesh per material (static pose), so a parked kart costs ~10 draw calls. */
function bakeKart(look: KartLook) {
  const m = buildKartMesh(look);
  m.setDetail?.(1);
  const root = new THREE.Group();
  const owned: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  // headlights get their own material so a flash only lights this kart
  const head0 = (m.lights?.head as THREE.MeshStandardMaterial | undefined) ?? null;
  const head = head0 ? head0.clone() : null;
  if (head) ownedMats.push(head);
  if (look.body >= PROCEDURAL_BODIES) {
    // imported model (may stream in): keep it live
    m.root.traverse((o) => {
      const mm = o as THREE.Mesh;
      if (mm.isMesh && head0 && mm.material === head0) mm.material = head!;
    });
    root.add(m.root);
    return { root, head, owned, ownedMats };
  }
  m.root.updateMatrixWorld(true);
  const groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  m.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    // skip hidden LOD parts
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (!p.visible) return;
    const mat0 = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const mat = head0 && mat0 === head0 ? head! : mat0;
    let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
    g.applyMatrix4(mesh.matrixWorld);
    // a mirrored transform flips the winding: keep faces pointing out
    if (mesh.matrixWorld.determinant() < 0) {
      const flipped = g.clone();
      const pos = flipped.attributes.position;
      const nor = flipped.attributes.normal;
      const uv = flipped.attributes.uv;
      for (let i = 0; i < pos.count; i += 3) {
        for (const a of [pos, nor, uv]) {
          const s = a.itemSize;
          for (let k = 0; k < s; k++) {
            const t = a.array[(i + 1) * s + k];
            (a.array as Float32Array)[(i + 1) * s + k] = a.array[(i + 2) * s + k];
            (a.array as Float32Array)[(i + 2) * s + k] = t;
          }
        }
      }
      g.dispose();
      g = flipped;
    }
    const key = mat.uuid;
    let gr = groups.get(key);
    if (!gr) groups.set(key, (gr = { mat, geos: [] }));
    gr.geos.push(g);
  });
  for (const { mat, geos } of groups.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    if (merged !== geos[0]) geos.forEach((g) => g.dispose());
    owned.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    root.add(mesh);
  }
  // the source kart's own geometries are no longer needed
  m.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
  return { root, head, owned, ownedMats };
}

export class LobbyGrid3D {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.5, 200);
  private karts = new Map<string, Parked>();
  private lamps: THREE.Mesh[] = [];
  private lampMats: THREE.MeshBasicMaterial[] = [];
  private disposables: { dispose(): void }[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private swoopT = -1;
  private ro: ResizeObserver;
  private dead = false;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(1, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'tlb-3d';
    host.appendChild(this.canvas);
    this.build();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    document.addEventListener('visibilitychange', this.onVis);
    this.raf = requestAnimationFrame(this.loop);
  }

  private own<T extends { dispose(): void }>(x: T) {
    this.disposables.push(x);
    return x;
  }

  private build() {
    const s = this.scene;
    s.fog = new THREE.Fog(0x0a0c10, 26, 60);
    s.add(new THREE.HemisphereLight(0x9fb4d8, 0x1a1410, 1.25));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.2);
    key.position.set(6, 14, 10);
    s.add(key);
    const rim = new THREE.DirectionalLight(0x86a8ff, 1.1);
    rim.position.set(-8, 6, -12);
    s.add(rim);

    // apron: dark asphalt + team strips + slot marks
    const ground = new THREE.Mesh(this.own(new THREE.PlaneGeometry(120, 80)), this.own(new THREE.MeshStandardMaterial({ color: 0x202329, roughness: 0.92 })));
    ground.rotation.x = -Math.PI / 2;
    s.add(ground);
    for (const t of [0, 1] as const) {
      const strip = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.35, 30)), this.own(new THREE.MeshBasicMaterial({ color: TEAM_COL[t] })));
      strip.rotation.x = -Math.PI / 2;
      strip.position.set((t === 0 ? -1 : 1) * 1.6, 0.01, 0);
      s.add(strip);
    }
    const markGeo = this.own(new THREE.BoxGeometry(0.12, 0.02, 2.3));
    const marks = new THREE.InstancedMesh(markGeo, this.own(new THREE.MeshBasicMaterial({ color: 0xbfc4cc })), 16);
    const mtx = new THREE.Matrix4();
    let n = 0;
    for (const t of [0, 1] as const)
      for (let i = 0; i < 8; i++) {
        const p = slotPos(t, i, 8);
        mtx.makeTranslation(p.x + (t === 0 ? 1.55 : -1.55), 0.01, p.z);
        marks.setMatrixAt(n++, mtx);
      }
    s.add(marks);

    // start-light gantry behind the grid: two posts, a beam, five lamps
    const dark = this.own(new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.6, metalness: 0.4 }));
    const post = this.own(new THREE.BoxGeometry(0.35, 6, 0.35));
    for (const x of [-4.2, 4.2]) {
      const p = new THREE.Mesh(post, dark);
      p.position.set(x, 3, -8.5);
      s.add(p);
    }
    const beam = new THREE.Mesh(this.own(new THREE.BoxGeometry(9.2, 1.1, 0.6)), dark);
    beam.position.set(0, 5.6, -8.5);
    s.add(beam);
    const lampGeo = this.own(new THREE.CircleGeometry(0.34, 24));
    for (let i = 0; i < 5; i++) {
      const mat = this.own(new THREE.MeshBasicMaterial({ color: 0x1b2129 }));
      const l = new THREE.Mesh(lampGeo, mat);
      l.position.set((i - 2) * 1.6, 5.6, -8.18);
      s.add(l);
      this.lamps.push(l);
      this.lampMats.push(mat);
    }
  }

  /** Mirror the lobby lights: `n` lamps lit green (readiness) or red (start sequence). */
  setLights(n: number, mode: 'rdy' | 'on') {
    this.lampMats.forEach((m, i) => m.color.setHex(i < n ? (mode === 'on' ? 0xff2414 : 0x2fd17e) : 0x1b2129));
  }

  /** Place / update / remove parked karts so the grid matches the lobby seats. */
  setLineup(seats: GridSeat[]) {
    if (this.dead) return;
    const n = [0, 0];
    for (const st of seats) n[st.team] = Math.max(n[st.team], st.index + 1);
    const seen = new Set<string>();
    for (const st of seats) {
      seen.add(st.key);
      const to = slotPos(st.team, st.index, Math.max(1, n[st.team]));
      const yaw = st.team === 0 ? Math.PI / 2 : -Math.PI / 2;
      const sig = JSON.stringify(st.look);
      let k = this.karts.get(st.key);
      if (k && k.lookSig !== sig) {
        this.drop(k);
        k = undefined;
      }
      if (!k) {
        const baked = bakeKart(st.look);
        const back = st.team === 0 ? -13 : 13; // roll in from behind the slot
        k = {
          key: st.key, root: baked.root, head: baked.head, owned: baked.owned, ownedMats: baked.ownedMats,
          from: to.clone().add(new THREE.Vector3(back, 0, 0)), to, yaw, t: this.karts.size || this.time > 0.2 ? 0 : 1,
          flash: 0, phase: Math.random() * 10, lookSig: sig,
        };
        if (this.time < 0.2) k.t = 1; // the first line-up is already parked
        this.scene.add(k.root);
        this.karts.set(st.key, k);
      } else if (!k.to.equals(to)) {
        // seat moved (side switch / shuffle): drive over from where it is
        k.from.copy(k.root.position);
        k.to.copy(to);
        k.yaw = yaw;
        k.t = 0;
      }
    }
    for (const [key, k] of this.karts) if (!seen.has(key)) this.drop(k);
  }

  /** READY: headlights flash. */
  flash(key: string) {
    const k = this.karts.get(key);
    if (k) k.flash = 1;
  }

  /** START: camera swoops down the grid over `seconds`. */
  swoop(seconds = 2.8) {
    this.swoopT = 0;
    this.swoopLen = seconds;
  }
  private swoopLen = 2.8;
  /** countdown aborted: back to the idle dolly */
  resetCamera() {
    this.swoopT = -1;
  }

  private drop(k: Parked) {
    this.scene.remove(k.root);
    k.owned.forEach((g) => g.dispose());
    k.ownedMats.forEach((m) => m.dispose());
    this.karts.delete(k.key);
  }

  private onVis = () => {
    cancelAnimationFrame(this.raf);
    if (!document.hidden && !this.dead) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.loop);
    }
  };

  private resize() {
    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = (now: number) => {
    if (this.dead) return;
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.time += dt;
    const t = this.time;
    for (const k of this.karts.values()) {
      if (k.t < 1) k.t = Math.min(1, k.t + dt / ROLL_S);
      const e = 1 - Math.pow(1 - k.t, 3);
      k.root.position.lerpVectors(k.from, k.to, e);
      k.root.rotation.y = k.yaw;
      // idle: engine shake + a slow breathing bob
      k.root.position.y = 0.012 * Math.sin(t * 38 + k.phase) + 0.01 * Math.sin(t * 2 + k.phase);
      k.root.rotation.z = 0.006 * Math.sin(t * 31 + k.phase);
      if (k.head) {
        k.flash = Math.max(0, k.flash - dt * 1.6);
        k.head.emissiveIntensity = 1 + k.flash * 9 * (0.6 + 0.4 * Math.sin(t * 40));
      }
    }
    // camera: slow dolly, or the START swoop
    const cam = this.camera;
    let px = Math.sin(t * 0.09) * 3.2;
    let py = 7.2;
    let pz = 21;
    let ly = 1.4;
    if (this.swoopT >= 0) {
      this.swoopT = Math.min(1, this.swoopT + dt / this.swoopLen);
      const e = this.swoopT * this.swoopT * (3 - 2 * this.swoopT);
      px *= 1 - e;
      py = THREE.MathUtils.lerp(py, 1.5, e);
      pz = THREE.MathUtils.lerp(pz, 4, e);
      ly = THREE.MathUtils.lerp(ly, 2.4, e);
    }
    cam.position.set(px, py, pz);
    cam.lookAt(0, ly, -2);
    this.renderer.render(this.scene, cam);
    this.raf = requestAnimationFrame(this.loop);
  };

  /** draw calls of the last frame (QA) */
  get calls() {
    return this.renderer.info.render.calls;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVis);
    this.ro.disconnect();
    for (const k of [...this.karts.values()]) this.drop(k);
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
