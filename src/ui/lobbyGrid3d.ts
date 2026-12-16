import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildKartMesh } from '../game/kartModel';
import { PROCEDURAL_BODIES } from '../game/cosmetics';
import type { KartLook } from '../game/kart';

/**
 * Pre-match VERSUS STAGE behind the waiting lobby.
 *   set:    raised hexagonal stage split down the middle (BLAZE half / ION half) with emissive team edge strips, a dark
 *           polished floor (env-map reflections), an LED wall at the back ("TEAM BATTLE · MAP" + room code), an
 *           overhead truss with team-colour light cones and the five start lamps, low floor haze.
 *   karts:  each seat is a lit turntable pad in a V per team (front pads nearest the camera and the centre line), the
 *           kart turning slowly to face the other side, a contact shadow, a ring (team / green when READY / bright for
 *           you) and the grid number + name painted on the floor in front (back rows: number only). The first
 *           MAX_KARTS seats a side get a kart; further seats show the pad and number (draw-call budget).
 *   centre: a big VS with a two-colour bolt, pulsing on every READY.
 *   events: join = spotlight snaps to the pad, the kart drops in with a bounce + light burst; READY = ring goes green,
 *           headlights flash, the kart revs; countdown = lamps go red, cones swing to the centre, the camera pushes
 *           through the VS. Camera: intro swoop from behind BLAZE, then cuts between three slow-moving angles.
 * Budget: ~170 draw calls at 8v8, DPR 1, no shadow maps. Pauses while hidden; dispose() frees everything.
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

export interface StageInfo {
  /** LED wall headline, e.g. "TEAM BATTLE · NEON STADIUM" */
  title?: string;
  /** room code (online) */
  code?: string;
  /** mode name over the arena name */
  mode?: string;
  /** URL of the arena's top-down render (the table surface) */
  mapTop?: string;
}

const MAX_KARTS = 4;
const MAX_PADS = 8;
const TEAM_COL = [0xff5a14, 0x3cc4f0];
const READY_COL = 0x36e08a;
/** the war table: top surface = the arena's top-down render */
const TABLE_W = 30;
const TABLE_D = 32;
const TABLE_Z = -5;
const TABLE_H = 1.0;
const STAGE_H = TABLE_H;
const STAGE_Z = TABLE_Z;
const DROP_S = 0.75;

/** pad `index` on `team`: a V opening away from the camera, front pads closest to the centre line */
function padPos(team: 0 | 1, index: number) {
  const side = team === 0 ? -1 : 1;
  return new THREE.Vector3(side * (2.7 + index * 0.95), STAGE_H, 6.5 - index * 3.25);
}
/** yaw that faces the other row (across the centre line, slightly toward the camera) */
const faceYaw = (team: 0 | 1) => (team === 0 ? Math.PI / 2 - 0.25 : -Math.PI / 2 + 0.25);

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}
/** soft radial blob (contact shadow / haze / burst) */
function radialTex(inner: string, outer: string) {
  const { c, g } = canvas(128, 128);
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

interface Parked {
  key: string;
  team: 0 | 1;
  index: number;
  root: THREE.Group;
  head: THREE.MeshStandardMaterial | null;
  owned: THREE.BufferGeometry[];
  ownedMats: THREE.Material[];
  to: THREE.Vector3;
  yaw: number;
  t: number;
  flash: number;
  phase: number;
  lookSig: string;
}

interface Pad {
  team: 0 | 1;
  index: number;
  label: THREE.Mesh;
  labelSig: string;
  tex: THREE.CanvasTexture;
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


const _q = new THREE.Quaternion();
const _down = new THREE.Vector3(0, -1, 0);
const _d = new THREE.Vector3();

export class LobbyGrid3D {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.3, 220);
  private karts = new Map<string, Parked>();
  private pads = new Map<string, Pad>();
  private padSeat = new Map<string, GridSeat | null>();
  private discs!: THREE.InstancedMesh;
  private rings!: THREE.InstancedMesh;
  private shadows!: THREE.InstancedMesh;
  private haze!: THREE.InstancedMesh;
  private lampMats: THREE.MeshBasicMaterial[] = [];
  private cones: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; home: THREE.Vector3; team: 0 | 1; aim: THREE.Vector3 | null; aimT: number }[] = [];
  private vs!: THREE.Mesh;
  private gridTex!: THREE.CanvasTexture;
  private scan!: THREE.Mesh;
  private title!: THREE.Mesh;
  private vsPulse = 0;
  private burst!: THREE.Mesh;
  private burstT = 1;
  private disposables: { dispose(): void }[] = [];
  private raf = 0;
  private last = 0;
  private time = 0;
  private swoopT = -1;
  private swoopLen = 2.8;
  private swoopFrom = new THREE.Vector3();
  private ro: ResizeObserver;
  private dead = false;
  private w = 1;
  private h = 1;
  private m4 = new THREE.Matrix4();
  private col = new THREE.Color();

  /** host: element the canvas fills (the second argument is kept for older callers and ignored) */
  constructor(private host: HTMLElement, _plates: HTMLElement | null = null, private info: StageInfo = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(1, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x06070a, 1);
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
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    room.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
    pmrem.dispose();
    s.environment = this.own(env);
    s.environmentIntensity = 0.55;
    s.fog = new THREE.Fog(0x06070a, 30, 70);
    s.add(new THREE.HemisphereLight(0x8fa4c8, 0x120e0c, 0.7));
    const key = new THREE.DirectionalLight(0xfff1dc, 1.6);
    key.position.set(2, 14, 12);
    s.add(key);
    for (const t of [0, 1] as const) {
      const l = new THREE.PointLight(TEAM_COL[t], 40, 22, 1.5);
      l.position.set(t === 0 ? -7 : 7, 6, 0);
      s.add(l);
    }

    // ---- the war table: a dark slab whose top is the arena's own top-down render as a hologram, a scrolling scan
    //      grid over it, team-coloured edge bars (BLAZE left / ION right) and the arena name floating at the far end
    const top = TABLE_H;
    const body = new THREE.Mesh(this.own(new THREE.BoxGeometry(TABLE_W + 0.6, top, TABLE_D + 0.6)), this.own(new THREE.MeshStandardMaterial({ color: 0x111419, metalness: 0.75, roughness: 0.4 })));
    body.position.set(0, top / 2, TABLE_Z);
    s.add(body);
    const mapTex = this.own(new THREE.TextureLoader().load(this.info.mapTop ?? ''));
    mapTex.colorSpace = THREE.SRGBColorSpace;
    const holo = new THREE.Mesh(
      this.own(new THREE.PlaneGeometry(TABLE_W, TABLE_D).rotateX(-Math.PI / 2)),
      this.own(new THREE.MeshBasicMaterial({ map: this.info.mapTop ? mapTex : null, color: 0x8fdcff, transparent: true, opacity: 0.62, depthWrite: false })),
    );
    holo.position.set(0, top + 0.005, TABLE_Z);
    s.add(holo);
    const gc = canvas(256, 256);
    gc.g.strokeStyle = 'rgba(140,220,255,0.55)';
    gc.g.lineWidth = 2;
    for (let k = 0; k <= 256; k += 32) {
      gc.g.beginPath();
      gc.g.moveTo(k, 0);
      gc.g.lineTo(k, 256);
      gc.g.moveTo(0, k);
      gc.g.lineTo(256, k);
      gc.g.stroke();
    }
    this.gridTex = this.own(new THREE.CanvasTexture(gc.c));
    this.gridTex.wrapS = this.gridTex.wrapT = THREE.RepeatWrapping;
    this.gridTex.repeat.set(6, 6);
    const grid = new THREE.Mesh(
      this.own(new THREE.PlaneGeometry(TABLE_W, TABLE_D).rotateX(-Math.PI / 2)),
      this.own(new THREE.MeshBasicMaterial({ map: this.gridTex, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending })),
    );
    grid.position.set(0, top + 0.01, TABLE_Z);
    s.add(grid);
    // scan line sweeping slowly across the table
    this.scan = new THREE.Mesh(this.own(new THREE.PlaneGeometry(TABLE_W, 0.5).rotateX(-Math.PI / 2)), this.own(new THREE.MeshBasicMaterial({ color: 0x9fe6ff, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending })));
    this.scan.position.set(0, top + 0.02, TABLE_Z);
    s.add(this.scan);
    for (const t of [0, 1] as const) {
      const side = t === 0 ? -1 : 1;
      const parts = [
        new THREE.BoxGeometry(0.18, 0.12, TABLE_D + 0.6).translate(side * (TABLE_W / 2 + 0.3), top, TABLE_Z),
        new THREE.BoxGeometry(TABLE_W / 2 + 0.3, 0.12, 0.18).translate(side * (TABLE_W / 4 + 0.15), top, TABLE_Z + TABLE_D / 2 + 0.3),
        new THREE.BoxGeometry(TABLE_W / 2 + 0.3, 0.12, 0.18).translate(side * (TABLE_W / 4 + 0.15), top, TABLE_Z - TABLE_D / 2 - 0.3),
      ];
      const edge = new THREE.Mesh(this.own(mergeGeometries(parts)!), this.own(new THREE.MeshBasicMaterial({ color: TEAM_COL[t] })));
      parts.forEach((g) => g.dispose());
      s.add(edge);
    }
    const seam = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.08, TABLE_D)), this.own(new THREE.MeshBasicMaterial({ color: 0xe9e4d8, transparent: true, opacity: 0.5 })));
    seam.rotation.x = -Math.PI / 2;
    seam.position.set(0, top + 0.03, TABLE_Z);
    s.add(seam);
    const floor = new THREE.Mesh(this.own(new THREE.PlaneGeometry(160, 160)), this.own(new THREE.MeshStandardMaterial({ color: 0x08090c, roughness: 0.95 })));
    floor.rotation.x = -Math.PI / 2;
    s.add(floor);
    // arena name hologram at the far end
    const { c, g } = canvas(1024, 256);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 34px "Barlow Condensed", Arial, sans-serif';
    g.fillStyle = 'rgba(159,230,255,0.85)';
    g.fillText((this.info.mode ?? 'TEAM BATTLE').toUpperCase().split('').join(' '), 512, 58);
    g.font = 'italic 900 120px "Saira Extra Condensed", Impact, sans-serif';
    g.fillStyle = 'rgba(220,245,255,0.95)';
    g.fillText((this.info.title ?? 'ARENA').toUpperCase(), 512, 150);
    if (this.info.code) {
      g.font = '700 30px "Barlow Condensed", Arial, sans-serif';
      g.fillStyle = 'rgba(159,230,255,0.7)';
      g.fillText(`ROOM ${this.info.code}`, 512, 228);
    }
    const nameTex = this.own(new THREE.CanvasTexture(c));
    nameTex.colorSpace = THREE.SRGBColorSpace;
    this.title = new THREE.Mesh(this.own(new THREE.PlaneGeometry(14, 3.5)), this.own(new THREE.MeshBasicMaterial({ map: nameTex, transparent: true, depthWrite: false, opacity: 0.9, blending: THREE.AdditiveBlending, fog: false })));
    // painted flat across the far end of the table (reads from the hero angle, never covers the HUD)
    this.title.rotation.x = -Math.PI / 2;
    this.title.scale.set(1.5, 1.5, 1);
    this.title.position.set(0, top + 0.03, TABLE_Z - TABLE_D / 2 + 3.2);
    s.add(this.title);

    // ---- truss (one merged mesh), start lamps, light cones
    const trussMat = this.own(new THREE.MeshStandardMaterial({ color: 0x2a2e36, metalness: 0.7, roughness: 0.4 }));
    const parts: THREE.BufferGeometry[] = [];
    const beam = (w: number, h: number, d: number, x: number, y: number, z: number) => parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
    // rigged high above the table, out of the hero framing: only its light cones show
    beam(30, 0.35, 0.35, 0, 16, -2);
    beam(30, 0.35, 0.35, 0, 16, -3.2);
    beam(7.4, 1.3, 0.5, 0, 15, -2.1);
    const truss = new THREE.Mesh(this.own(mergeGeometries(parts)!), trussMat);
    parts.forEach((p) => p.dispose());
    s.add(truss);
    const lampGeo = this.own(new THREE.CircleGeometry(0.42, 20));
    for (let i = 0; i < 5; i++) {
      const mat = this.own(new THREE.MeshBasicMaterial({ color: 0x1b2129 }));
      const l = new THREE.Mesh(lampGeo, mat);
      l.position.set((i - 2) * 1.35, 15, -1.82);
      s.add(l);
      this.lampMats.push(mat);
    }
    const coneGeo = this.own(new THREE.ConeGeometry(3.4, 15, 24, 1, true).translate(0, -7.5, 0));
    for (const [x, t] of [[-10, 0], [-4.5, 0], [4.5, 1], [10, 1]] as const) {
      const mat = this.own(new THREE.MeshBasicMaterial({ color: TEAM_COL[t], transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      const mesh = new THREE.Mesh(coneGeo, mat);
      const home = new THREE.Vector3(x, 16, -2.6);
      mesh.position.copy(home);
      s.add(mesh);
      this.cones.push({ mesh, mat, home, team: t, aim: null, aimT: 0 });
    }

    // ---- pads: turntable discs, rings (per-instance colour), contact shadows
    const discGeo = this.own(new THREE.CylinderGeometry(1.9, 2.05, 0.16, 36));
    this.discs = new THREE.InstancedMesh(discGeo, this.own(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.8, roughness: 0.35 })), MAX_PADS * 2);
    this.discs.count = 0;
    s.add(this.discs);
    const ringGeo = this.own(new THREE.RingGeometry(1.95, 2.18, 40).rotateX(-Math.PI / 2));
    this.rings = new THREE.InstancedMesh(ringGeo, this.own(new THREE.MeshBasicMaterial({ color: 0xffffff })), MAX_PADS * 2);
    this.rings.count = 0;
    s.add(this.rings);
    const shTex = this.own(radialTex('rgba(0,0,0,0.75)', 'rgba(0,0,0,0)'));
    this.shadows = new THREE.InstancedMesh(this.own(new THREE.PlaneGeometry(3.6, 2.6).rotateX(-Math.PI / 2)), this.own(new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })), MAX_KARTS * 2);
    this.shadows.count = 0;
    s.add(this.shadows);

    // ---- floor haze
    const hzTex = this.own(radialTex('rgba(200,210,230,0.18)', 'rgba(200,210,230,0)'));
    this.haze = new THREE.InstancedMesh(this.own(new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2)), this.own(new THREE.MeshBasicMaterial({ map: hzTex, transparent: true, depthWrite: false })), 7);
    s.add(this.haze);

    // ---- centre VS with a two-colour bolt (billboard)
    const v = canvas(512, 384);
    const vg = v.g;
    vg.font = 'italic 900 300px "Saira Extra Condensed", Impact, sans-serif';
    vg.textAlign = 'center';
    vg.textBaseline = 'middle';
    vg.save();
    vg.beginPath();
    vg.rect(0, 0, 256, 384);
    vg.clip();
    vg.fillStyle = '#ff5a14';
    vg.fillText('VS', 256, 200);
    vg.restore();
    vg.save();
    vg.beginPath();
    vg.rect(256, 0, 256, 384);
    vg.clip();
    vg.fillStyle = '#3cc4f0';
    vg.fillText('VS', 256, 200);
    vg.restore();
    vg.fillStyle = '#f2efe6';
    vg.beginPath();
    vg.moveTo(282, 20);
    vg.lineTo(226, 190);
    vg.lineTo(262, 190);
    vg.lineTo(228, 364);
    vg.lineTo(300, 160);
    vg.lineTo(262, 160);
    vg.closePath();
    vg.fill();
    const vsTex = this.own(new THREE.CanvasTexture(v.c));
    vsTex.colorSpace = THREE.SRGBColorSpace;
    this.vs = new THREE.Mesh(this.own(new THREE.PlaneGeometry(4.6, 3.45)), this.own(new THREE.MeshBasicMaterial({ map: vsTex, transparent: true, depthWrite: false })));
    this.vs.position.set(0, TABLE_H + 2.4, 1.5);
    s.add(this.vs);

    // ---- join burst ring
    const bTex = this.own(radialTex('rgba(255,255,255,0)', 'rgba(255,255,255,0)'));
    const bc = canvas(128, 128);
    bc.g.strokeStyle = 'rgba(255,255,255,0.9)';
    bc.g.lineWidth = 8;
    bc.g.beginPath();
    bc.g.arc(64, 64, 52, 0, Math.PI * 2);
    bc.g.stroke();
    bTex.image = bc.c;
    bTex.needsUpdate = true;
    this.burst = new THREE.Mesh(this.own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), this.own(new THREE.MeshBasicMaterial({ map: bTex, transparent: true, depthWrite: false, opacity: 0 })));
    s.add(this.burst);
  }

  /** Mirror the lobby lights: `n` lamps lit green (readiness) or red (start sequence). */
  setLights(n: number, mode: 'rdy' | 'on') {
    this.lampMats.forEach((m, i) => m.color.setHex(i < n ? (mode === 'on' ? 0xff2414 : 0x2fd17e) : 0x1b2129));
  }

  /** Seats -> pads + karts; `open` = empty seats (pad with OPEN). */
  setLineup(seats: GridSeat[], open: { team: 0 | 1; index: number }[] = []) {
    if (this.dead) return;
    const want = new Map<string, GridSeat | null>();
    for (const st of seats) if (st.index < MAX_PADS) want.set(`${st.team}:${st.index}`, st);
    for (const o of open) if (o.index < MAX_PADS && !want.has(`${o.team}:${o.index}`)) want.set(`${o.team}:${o.index}`, null);
    this.padSeat = want;
    // karts
    const seen = new Set<string>();
    for (const st of seats) {
      if (st.index >= MAX_KARTS) continue;
      seen.add(st.key);
      const to = padPos(st.team, st.index);
      const sig = JSON.stringify(st.look);
      let k = this.karts.get(st.key);
      if (k && k.lookSig !== sig) {
        this.drop(k);
        k = undefined;
      }
      if (!k) {
        const baked = bakeKart(st.look);
        k = { key: st.key, team: st.team, index: st.index, root: baked.root, head: baked.head, owned: baked.owned, ownedMats: baked.ownedMats, to, yaw: faceYaw(st.team), t: this.time < 0.3 ? 1 : 0, flash: 0, phase: Math.random() * 10, lookSig: sig };
        k.root.position.copy(to);
        this.scene.add(k.root);
        this.karts.set(st.key, k);
        if (k.t < 1) this.joined(to, st.team);
      } else if (!k.to.equals(to)) {
        k.to.copy(to);
        k.team = st.team;
        k.index = st.index;
        k.yaw = faceYaw(st.team);
        k.t = 0;
        this.joined(to, st.team);
      }
    }
    for (const [key, k] of this.karts) if (!seen.has(key)) this.drop(k);
    // pads: discs, rings, labels
    let n = 0;
    for (const [pk, st] of want) {
      const [t, i] = pk.split(':').map(Number) as [0 | 1, number];
      const p = padPos(t, i);
      this.discs.setMatrixAt(n, this.m4.makeTranslation(p.x, p.y + 0.08, p.z));
      this.discs.setColorAt(n, this.col.setHex(t === 0 ? 0x3a2a24 : 0x24303a));
      const rc = !st ? (t === 0 ? 0x5a2a14 : 0x1d4a5c) : st.ready || st.bot ? READY_COL : st.you ? 0xffffff : TEAM_COL[t];
      this.rings.setMatrixAt(n, this.m4.makeTranslation(p.x, p.y + 0.17, p.z));
      this.rings.setColorAt(n, this.col.setHex(rc));
      n++;
      this.label(pk, t, i, st);
    }
    this.discs.count = this.rings.count = n;
    for (const im of [this.discs, this.rings]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    for (const [pk, pad] of this.pads) if (!want.has(pk)) {
      this.scene.remove(pad.label);
      pad.tex.dispose();
      (pad.label.material as THREE.Material).dispose();
      this.pads.delete(pk);
    }
  }

  /** grid number + name painted on the floor in front of a pad */
  private label(pk: string, t: 0 | 1, i: number, st: GridSeat | null) {
    const num = st ? String(st.look.number ?? 0).padStart(2, '0') : '';
    const name = st && i < 3 ? (st.name ?? '').toUpperCase().slice(0, 12) : '';
    const sig = `${num}|${name}|${st ? (st.you ? 'y' : '') : 'open'}`;
    let pad = this.pads.get(pk);
    if (pad && pad.labelSig === sig) return;
    const { c, g } = canvas(512, 160);
    g.textBaseline = 'middle';
    if (!st) {
      g.font = '700 64px "Barlow Condensed", Arial, sans-serif';
      g.fillStyle = 'rgba(159,198,255,0.55)';
      g.textAlign = 'center';
      g.fillText('O P E N', 256, 80);
    } else {
      g.font = 'italic 900 128px "Saira Extra Condensed", Impact, sans-serif';
      g.fillStyle = st.you ? '#ffffff' : t === 0 ? '#ff7a3c' : '#62d2f6';
      g.textAlign = name ? 'left' : 'center';
      g.fillText(num, name ? 20 : 256, 86);
      if (name) {
        g.font = 'italic 900 70px "Saira Extra Condensed", Impact, sans-serif';
        g.fillStyle = 'rgba(242,239,230,0.92)';
        g.fillText(name, 170, 90);
      }
    }
    if (!pad) {
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(this.labelGeo(), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      const p = padPos(t, i);
      mesh.position.set(p.x + (t === 0 ? 0.6 : -0.6), p.y + 0.02, p.z + 2.75);
      this.scene.add(mesh);
      pad = { team: t, index: i, label: mesh, labelSig: sig, tex };
      this.pads.set(pk, pad);
    } else {
      pad.tex.image = c;
      pad.tex.needsUpdate = true;
      pad.labelSig = sig;
    }
  }
  private _labelGeo: THREE.BufferGeometry | null = null;
  private labelGeo() {
    return (this._labelGeo ??= this.own(new THREE.PlaneGeometry(3.6, 1.12).rotateX(-Math.PI / 2)));
  }

  /** join: a cone snaps to the pad and a light ring bursts */
  private joined(p: THREE.Vector3, team: 0 | 1) {
    const cone = this.cones.find((c) => c.team === team && Math.abs(c.home.x) < 6) ?? this.cones[0];
    cone.aim = p.clone();
    cone.aimT = 2.4;
    this.burst.position.set(p.x, p.y + 0.2, p.z);
    this.burstT = 0;
  }

  /** READY: ring is set by setLineup; headlights flash, the kart revs, the VS pulses. */
  flash(key: string) {
    const k = this.karts.get(key);
    if (k) k.flash = 1;
    this.vsPulse = 1;
  }

  /** START: cones swing to the centre, the camera pushes through the VS. */
  swoop(seconds = 2.8) {
    this.swoopT = 0;
    this.swoopLen = seconds;
    this.swoopFrom.copy(this.camera.position);
  }
  /** countdown aborted: back to the idle cameras */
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
    this.w = this.host.clientWidth || window.innerWidth;
    this.h = this.host.clientHeight || window.innerHeight;
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.camera.fov = this.camera.aspect < 1.4 ? 50 : 36;
    this.camera.updateProjectionMatrix();
  }

  /** camera: one short intro move from behind BLAZE, then a single hero framing with a very slow drift */
  private shot(t: number, pos: THREE.Vector3, look: THREE.Vector3) {
    const INTRO = 2.4;
    const hx = Math.sin(t * 0.05) * 0.8;
    const hero = [hx, 10.5, 19.5];
    const heroLook = [0, 1.2, -4.5];
    if (t < INTRO) {
      const e = 1 - Math.pow(1 - t / INTRO, 3);
      pos.set(THREE.MathUtils.lerp(-16, hero[0], e), THREE.MathUtils.lerp(4, hero[1], e), THREE.MathUtils.lerp(15, hero[2], e));
      look.set(THREE.MathUtils.lerp(-5, heroLook[0], e), heroLook[1], THREE.MathUtils.lerp(1, heroLook[2], e));
      return;
    }
    pos.set(hero[0], hero[1], hero[2]);
    look.set(heroLook[0], heroLook[1], heroLook[2]);
  }
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();

  private loop = (now: number) => {
    if (this.dead) return;
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.time += dt;
    const t = this.time;
    // karts: drop in with a bounce, turn slowly on the pad toward the other side, idle shake, rev on READY
    let si = 0;
    for (const k of this.karts.values()) {
      if (k.t < 1) k.t = Math.min(1, k.t + dt / DROP_S);
      const u = k.t;
      const bounce = u < 0.7 ? 4.5 * (1 - Math.pow(u / 0.7, 2)) : 0.35 * Math.sin(((u - 0.7) / 0.3) * Math.PI) * (1 - u) * 3;
      k.flash = Math.max(0, k.flash - dt * 1.3);
      const rev = 1 + k.flash * 4;
      k.root.position.set(k.to.x, k.to.y + 0.16 + Math.max(0, bounce) + 0.012 * rev * Math.sin(t * 38 + k.phase), k.to.z);
      k.root.rotation.y = k.yaw;
      k.root.rotation.z = 0.006 * rev * Math.sin(t * 31 + k.phase);
      k.root.rotation.x = -0.025 * k.flash;
      if (k.head) k.head.emissiveIntensity = 2 + k.flash * 10 * (0.6 + 0.4 * Math.sin(t * 40));
      this.shadows.setMatrixAt(si++, this.m4.makeTranslation(k.to.x, k.to.y + 0.18, k.to.z));
    }
    this.shadows.count = si;
    this.shadows.instanceMatrix.needsUpdate = true;
    // hologram: a slow scan line across the table, the grid creeping
    this.scan.position.z = TABLE_Z - TABLE_D / 2 + ((t * 2.2) % TABLE_D);
    this.gridTex.offset.y = (t * 0.02) % 1;
    // haze drifts
    for (let i = 0; i < 7; i++) {
      const a = i * 1.7 + t * 0.03;
      this.m4.makeTranslation(Math.sin(a) * 12, STAGE_H + 0.25 + 0.15 * i / 7, STAGE_Z + 6 + Math.cos(a * 0.8) * 9);
      this.haze.setMatrixAt(i, this.m4);
    }
    this.haze.instanceMatrix.needsUpdate = true;
    // cones: slow sweep, snap to a newcomer, swing to the centre on START
    for (const c of this.cones) {
      if (c.aimT > 0) c.aimT -= dt;
      const target = this.swoopT >= 0 ? _d.set(0, STAGE_H, 0) : c.aimT > 0 && c.aim ? _d.copy(c.aim) : _d.set(c.home.x * 0.75, STAGE_H, -1.5);
      _d.sub(c.home).normalize();
      _q.setFromUnitVectors(_down, _d);
      c.mesh.quaternion.slerp(_q, Math.min(1, dt * (c.aimT > 0 ? 8 : 2)));
      c.mat.opacity = 0.06 + (c.aimT > 0 ? 0.05 : 0) + (this.swoopT >= 0 ? 0.05 : 0);
    }
    // burst
    if (this.burstT < 1) {
      this.burstT = Math.min(1, this.burstT + dt / 0.7);
      const sc = 1 + this.burstT * 7;
      this.burst.scale.set(sc, 1, sc);
      (this.burst.material as THREE.MeshBasicMaterial).opacity = 1 - this.burstT;
    }
    // camera
    const cam = this.camera;
    this.shot(t, this.camPos, this.camLook);
    if (this.swoopT >= 0) {
      this.swoopT = Math.min(1, this.swoopT + dt / this.swoopLen);
      const e = this.swoopT * this.swoopT * (3 - 2 * this.swoopT);
      // START: rise over the table, then dive into the arena on its surface
      if (e < 0.5) {
        const a = e / 0.5;
        this.camPos.lerpVectors(this.swoopFrom, _d.set(0, 20, 1), a);
        this.camLook.set(0, STAGE_H, THREE.MathUtils.lerp(-4.5, TABLE_Z, a));
      } else {
        const b = (e - 0.5) / 0.5;
        this.camPos.set(0, THREE.MathUtils.lerp(20, STAGE_H + 1.2, b * b), THREE.MathUtils.lerp(1, TABLE_Z + 0.5, b));
        this.camLook.set(0, STAGE_H, TABLE_Z - 1);
      }
    }
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
    cam.updateMatrixWorld();
    // VS faces the camera and pulses on READY
    this.vsPulse = Math.max(0, this.vsPulse - dt * 2.2);
    this.vs.quaternion.copy(cam.quaternion);
    const ps = 1 + 0.18 * this.vsPulse;
    this.vs.scale.set(ps, ps, 1);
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
    for (const p of this.pads.values()) {
      p.tex.dispose();
      (p.label.material as THREE.Material).dispose();
    }
    this.pads.clear();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
