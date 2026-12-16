import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildKartMesh } from '../game/kartModel';
import { PROCEDURAL_BODIES } from '../game/cosmetics';
import type { KartLook } from '../game/kart';

/**
 * Live face-off behind the waiting lobby: BLAZE's karts in a row on the left facing right, ION's on the right facing
 * left, nose to nose across a lit centre line with a VS decal; team pads under each kart, faint OPEN rings on empty
 * seats, floating name plates (HTML, projected each frame), a start-light gantry at the far end that mirrors the
 * lobby lights, idling engines, a low cinematic dolly down the line. Newcomers roll into their slot, READY flashes
 * the headlights with a short rev, START runs the camera down the line.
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
  name?: string;
  ready?: boolean;
  bot?: boolean;
  you?: boolean;
}

const ROLL_S = 1.3;
/** seats per side on camera (the rest stay on the cards): keeps 8v8 at about 140 draw calls */
const MAX_SHOWN = 4;
const TEAM_COL = [0xff5a14, 0x3cc4f0];
/** face-off rows: BLAZE at -x facing +x, ION at +x facing -x, nose to nose across the centre line */
const ROW_X = 2.75;
const ROW_Z0 = 5;
const ROW_DZ = 3.6;
const GANTRY_Z = ROW_Z0 - MAX_SHOWN * ROW_DZ - 3;

interface Parked {
  key: string;
  team: 0 | 1;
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

/** slot `index` on `team`: front row nearest the camera, receding down the line */
function slotPos(team: 0 | 1, index: number) {
  return new THREE.Vector3((team === 0 ? -1 : 1) * ROW_X, 0, ROW_Z0 - index * ROW_DZ);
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
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    // vertex-coloured materials (the kart's AO / paint tint) read black without the attribute: default it to white
    if ((mat as THREE.MeshStandardMaterial).vertexColors && !g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
    g.applyMatrix4(mesh.matrixWorld);
    // a mirrored transform flips the winding: keep faces pointing out
    if (mesh.matrixWorld.determinant() < 0) {
      const flipped = g.clone();
      const pos = flipped.attributes.position;
      const nor = flipped.attributes.normal;
      const uv = flipped.attributes.uv;
      for (let i = 0; i < pos.count; i += 3) {
        for (const a of [pos, nor, uv, flipped.attributes.color].filter(Boolean)) {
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
    // same material + same attribute set merge together (vertex-coloured parts stay apart from plain ones)
    const key = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}`;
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
  private camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.3, 200);
  private karts = new Map<string, Parked>();
  private plates = new Map<string, HTMLElement>();
  private lamps: THREE.Mesh[] = [];
  private lampMats: THREE.MeshBasicMaterial[] = [];
  private pads: THREE.InstancedMesh[] = [];
  private holo!: THREE.InstancedMesh;
  private holoMat!: THREE.MeshBasicMaterial;
  private openSlots: { team: 0 | 1; index: number }[] = [];
  private disposables: { dispose(): void }[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private swoopT = -1;
  private swoopLen = 2.8;
  private ro: ResizeObserver;
  private dead = false;
  private w = 1;
  private h = 1;
  private v = new THREE.Vector3();

  /** host: element the canvas fills; plateLayer: where the floating name plates go */
  constructor(private host: HTMLElement, private plateLayer: HTMLElement | null = null) {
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
    // image-based light so the paint reads (karts are PBR); one PMREM bake at open
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    room.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
    pmrem.dispose();
    this.own(env);
    s.environment = env;
    s.environmentIntensity = 0.7;
    s.fog = new THREE.Fog(0x0a0c10, 18, 46);
    s.add(new THREE.HemisphereLight(0x9fb4d8, 0x1a1410, 1.1));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
    key.position.set(4, 12, 8);
    s.add(key);
    for (const t of [0, 1] as const) {
      // each side washed by its team colour from above its row
      const l = new THREE.PointLight(TEAM_COL[t], 22, 16, 1.6);
      l.position.set(t === 0 ? -5 : 5, 3.2, -4);
      s.add(l);
    }

    // apron
    const ground = new THREE.Mesh(this.own(new THREE.PlaneGeometry(80, 120)), this.own(new THREE.MeshStandardMaterial({ color: 0x1c1f25, roughness: 0.9 })));
    ground.rotation.x = -Math.PI / 2;
    s.add(ground);
    // centre light bar down the face-off line + a big VS decal on the floor
    const bar = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.16, 60)), this.own(new THREE.MeshBasicMaterial({ color: 0xe9e4d8 })));
    bar.rotation.x = -Math.PI / 2;
    bar.position.set(0, 0.012, -20);
    s.add(bar);
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d')!;
    g.font = 'italic 900 220px "Saira Extra Condensed", Impact, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    g.fillText('VS', 256, 140);
    const vsTex = this.own(new THREE.CanvasTexture(c));
    vsTex.colorSpace = THREE.SRGBColorSpace;
    const vs = new THREE.Mesh(this.own(new THREE.PlaneGeometry(4.2, 2.1)), this.own(new THREE.MeshBasicMaterial({ map: vsTex, transparent: true, opacity: 0.55, depthWrite: false })));
    vs.rotation.x = -Math.PI / 2;
    vs.rotation.z = -Math.PI / 2;
    vs.position.set(0, 0.014, ROW_Z0 + 1.2);
    s.add(vs);

    // team pads under each kart (instanced: one call a side) and faint OPEN hologram rings
    const padGeo = this.own(new THREE.CircleGeometry(1.55, 40));
    padGeo.rotateX(-Math.PI / 2);
    for (const t of [0, 1] as const) {
      const pm = this.own(new THREE.MeshBasicMaterial({ color: TEAM_COL[t], transparent: true, opacity: 0.32, depthWrite: false }));
      const pads = new THREE.InstancedMesh(padGeo, pm, MAX_SHOWN);
      pads.count = 0;
      pads.position.y = 0.016;
      s.add(pads);
      this.pads.push(pads);
    }
    const ringGeo = this.own(new THREE.RingGeometry(1.35, 1.5, 40));
    ringGeo.rotateX(-Math.PI / 2);
    this.holoMat = this.own(new THREE.MeshBasicMaterial({ color: 0x9fc6ff, transparent: true, opacity: 0.35, depthWrite: false }));
    this.holo = new THREE.InstancedMesh(ringGeo, this.holoMat, MAX_SHOWN * 2);
    this.holo.count = 0;
    this.holo.position.y = 0.02;
    s.add(this.holo);

    // start-light gantry across the far end of the line
    const dark = this.own(new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.6, metalness: 0.4 }));
    const post = this.own(new THREE.BoxGeometry(0.35, 6, 0.35));
    for (const x of [-5.2, 5.2]) {
      const p = new THREE.Mesh(post, dark);
      p.position.set(x, 3, GANTRY_Z);
      s.add(p);
    }
    const beam = new THREE.Mesh(this.own(new THREE.BoxGeometry(11, 1.2, 0.6)), dark);
    beam.position.set(0, 5.6, GANTRY_Z);
    s.add(beam);
    const lampGeo = this.own(new THREE.CircleGeometry(0.4, 24));
    for (let i = 0; i < 5; i++) {
      const mat = this.own(new THREE.MeshBasicMaterial({ color: 0x1b2129 }));
      const l = new THREE.Mesh(lampGeo, mat);
      l.position.set((i - 2) * 1.9, 5.6, GANTRY_Z + 0.32);
      s.add(l);
      this.lamps.push(l);
      this.lampMats.push(mat);
    }
  }

  /** Mirror the lobby lights: `n` lamps lit green (readiness) or red (start sequence). */
  setLights(n: number, mode: 'rdy' | 'on') {
    this.lampMats.forEach((m, i) => m.color.setHex(i < n ? (mode === 'on' ? 0xff2414 : 0x2fd17e) : 0x1b2129));
  }

  /** Place / update / remove parked karts so the grid matches the lobby seats; `open` = empty seats (hologram). */
  setLineup(seats: GridSeat[], open: { team: 0 | 1; index: number }[] = []) {
    if (this.dead) return;
    const seen = new Set<string>();
    for (const st of seats.filter((x) => x.index < MAX_SHOWN)) {
      seen.add(st.key);
      const to = slotPos(st.team, st.index);
      const yaw = st.team === 0 ? Math.PI / 2 : -Math.PI / 2;
      const sig = JSON.stringify(st.look);
      let k = this.karts.get(st.key);
      if (k && k.lookSig !== sig) {
        this.drop(k);
        k = undefined;
      }
      if (!k) {
        const baked = bakeKart(st.look);
        k = {
          key: st.key, team: st.team, root: baked.root, head: baked.head, owned: baked.owned, ownedMats: baked.ownedMats,
          // newcomers roll in from behind their slot (the outside edge)
          from: to.clone().add(new THREE.Vector3(st.team === 0 ? -11 : 11, 0, 0)), to, yaw, t: this.time < 0.2 ? 1 : 0,
          flash: 0, phase: Math.random() * 10, lookSig: sig,
        };
        this.scene.add(k.root);
        this.karts.set(st.key, k);
      } else if (!k.to.equals(to) || k.team !== st.team) {
        k.from.copy(k.root.position);
        k.to.copy(to);
        k.yaw = yaw;
        k.team = st.team;
        k.t = 0;
      }
      this.plate(st);
    }
    for (const [key, k] of this.karts) if (!seen.has(key)) this.drop(k);
    // pads under karts, rings on open slots
    const m = new THREE.Matrix4();
    for (const t of [0, 1] as const) {
      const pads = this.pads[t];
      let n = 0;
      for (const k of this.karts.values()) if (k.team === t) pads.setMatrixAt(n++, m.makeTranslation(k.to.x, 0, k.to.z));
      pads.count = n;
      pads.instanceMatrix.needsUpdate = true;
    }
    this.openSlots = open.filter((o) => o.index < MAX_SHOWN);
    this.openSlots.forEach((o, i) => {
      const p = slotPos(o.team, o.index);
      this.holo.setMatrixAt(i, m.makeTranslation(p.x, 0, p.z));
    });
    this.holo.count = this.openSlots.length;
    this.holo.instanceMatrix.needsUpdate = true;
    this.syncOpenPlates();
  }

  /** floating name plate over a kart (text via textContent only) */
  private plate(st: GridSeat) {
    if (!this.plateLayer) return;
    let p = this.plates.get(st.key);
    if (!p) {
      p = document.createElement('div');
      p.className = `g3-plate t${st.team}`;
      p.innerHTML = '<i></i><b></b><span></span>';
      this.plateLayer.appendChild(p);
      this.plates.set(st.key, p);
    }
    p.className = `g3-plate t${st.team}${st.ready ? ' on' : ''}${st.bot ? ' bot' : ''}${st.you ? ' you' : ''}`;
    (p.children[1] as HTMLElement).textContent = st.name ?? '';
    (p.children[2] as HTMLElement).textContent = st.bot ? 'BOT' : st.ready ? 'READY' : '';
  }

  private syncOpenPlates() {
    if (!this.plateLayer) return;
    const want = new Set(this.openSlots.map((o) => `open:${o.team}:${o.index}`));
    for (const [k, p] of this.plates) if (k.startsWith('open:') && !want.has(k)) {
      p.remove();
      this.plates.delete(k);
    }
    for (const k of want) {
      if (this.plates.has(k)) continue;
      const p = document.createElement('div');
      p.className = 'g3-plate open';
      p.textContent = 'OPEN';
      this.plateLayer.appendChild(p);
      this.plates.set(k, p);
    }
  }

  /** READY: headlights flash + a short rev. */
  flash(key: string) {
    const k = this.karts.get(key);
    if (k) k.flash = 1;
  }

  /** START: the camera runs low down the face-off line over `seconds`. */
  swoop(seconds = 2.8) {
    this.swoopT = 0;
    this.swoopLen = seconds;
  }
  /** countdown aborted: back to the idle dolly */
  resetCamera() {
    this.swoopT = -1;
  }

  private drop(k: Parked) {
    this.scene.remove(k.root);
    k.owned.forEach((g) => g.dispose());
    k.ownedMats.forEach((m) => m.dispose());
    this.karts.delete(k.key);
    this.plates.get(k.key)?.remove();
    this.plates.delete(k.key);
  }

  private onVis = () => {
    cancelAnimationFrame(this.raf);
    if (!document.hidden && !this.dead) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.loop);
    }
  };

  private resize() {
    this.w = this.host.clientWidth || window.innerWidth;
    this.h = this.host.clientHeight || window.innerHeight;
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    // portrait-ish / narrow windows: pull the camera back so both rows stay in frame
    this.camera.fov = this.camera.aspect < 1.4 ? 50 : 38;
    this.camera.updateProjectionMatrix();
  }

  private place(el: HTMLElement, x: number, y: number, z: number) {
    this.v.set(x, y, z).project(this.camera);
    if (this.v.z > 1) {
      el.style.visibility = 'hidden';
      return;
    }
    el.style.visibility = '';
    el.style.transform = `translate(${((this.v.x + 1) / 2) * this.w}px, ${((1 - this.v.y) / 2) * this.h}px) translate(-50%, -100%)`;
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
      // idle: engine shake + slow breathing; READY revs it for a moment
      k.flash = Math.max(0, k.flash - dt * 1.4);
      const rev = 1 + k.flash * 4;
      k.root.position.y = 0.012 * rev * Math.sin(t * 38 + k.phase) + 0.01 * Math.sin(t * 2 + k.phase);
      k.root.rotation.z = 0.006 * rev * Math.sin(t * 31 + k.phase);
      k.root.rotation.x = -0.02 * k.flash; // squat on the rev
      if (k.head) k.head.emissiveIntensity = 2 + k.flash * 10 * (0.6 + 0.4 * Math.sin(t * 40));
    }
    this.holoMat.opacity = 0.22 + 0.12 * Math.sin(t * 2.4);
    // camera: low cinematic dolly along the face-off line, or the START run
    const cam = this.camera;
    let pz = 15.5 + Math.sin(t * 0.12) * 1.6;
    let px = Math.sin(t * 0.07) * 0.9;
    let py = 2.3;
    let lz = -6;
    if (this.swoopT >= 0) {
      this.swoopT = Math.min(1, this.swoopT + dt / this.swoopLen);
      const e = this.swoopT * this.swoopT * (3 - 2 * this.swoopT);
      pz = THREE.MathUtils.lerp(pz, -4, e);
      px *= 1 - e;
      py = THREE.MathUtils.lerp(py, 1.1, e);
      lz = THREE.MathUtils.lerp(lz, -30, e);
    }
    cam.position.set(px, py, pz);
    cam.lookAt(0, 0.9, lz);
    cam.updateMatrixWorld();
    this.renderer.render(this.scene, cam);
    // name plates follow their karts; OPEN tags float over their rings
    for (const [key, p] of this.plates) {
      if (key.startsWith('open:')) {
        const [, tt, ii] = key.split(':');
        const q = slotPos(Number(tt) as 0 | 1, Number(ii));
        this.place(p, q.x, 0.9, q.z);
      } else {
        const k = this.karts.get(key);
        if (k) this.place(p, k.root.position.x, 1.75, k.root.position.z);
      }
    }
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
    for (const p of this.plates.values()) p.remove();
    this.plates.clear();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
