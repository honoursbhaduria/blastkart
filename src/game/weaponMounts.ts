import * as THREE from 'three';
import type { Kart } from './kart';
import { ITEMS, type ItemId } from './items';

/**
 * Visible weapon hardware bolted to kart.mesh.body so everyone can read what a kart carries.
 * Mounts deploy with an overshoot and retract (scale to 0) when the item is spent.
 * Coordinates are body-local (+Z forward), sized from the body's measured bounds.
 */

interface Dims {
  front: number; // z of nose
  rear: number; // z of tail
  half: number; // half width
  deck: number; // y of sidepod/deck top
  hoop: number; // y of roll-hoop top / behind the driver
}

interface MountState {
  item: ItemId;
  group: THREE.Group;
  t: number; // deploy timer
  parts: Record<string, THREE.Object3D>;
}

interface Dying {
  group: THREE.Group;
  t: number;
  body: THREE.Object3D;
}

const gun = new THREE.MeshStandardMaterial({ color: 0x2e3238, metalness: 0.85, roughness: 0.35 });
const carbon = new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.3, roughness: 0.45 });
const steel = new THREE.MeshStandardMaterial({ color: 0xb8bfc8, metalness: 1, roughness: 0.22 });
const brass = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 1, roughness: 0.3 });
const accentCache = new Map<ItemId, THREE.MeshStandardMaterial>();
const glowCache = new Map<ItemId, THREE.MeshBasicMaterial>();

function accent(item: ItemId) {
  let m = accentCache.get(item);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: ITEMS[item].color, metalness: 0.2, roughness: 0.4, emissive: ITEMS[item].color, emissiveIntensity: 0.25 });
    accentCache.set(item, m);
  }
  return m;
}
function glow(item: ItemId) {
  let m = glowCache.get(item);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: new THREE.Color(ITEMS[item].color).multiplyScalar(3) });
    glowCache.set(item, m);
  }
  return m;
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  return o;
};
const cylZ = (r1: number, r2: number, len: number, seg = 14) => new THREE.CylinderGeometry(r1, r2, len, seg).rotateX(Math.PI / 2);

function measure(k: Kart): Dims {
  const body = k.mesh.body;
  body.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(body.matrixWorld).invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    tmp.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    box.union(tmp);
  });
  if (box.isEmpty()) return { front: 1, rear: -1, half: 0.6, deck: 0.42, hoop: 0.85 };
  return {
    front: Math.min(1.25, box.max.z),
    rear: Math.max(-1.25, box.min.z),
    half: Math.min(0.75, box.max.x),
    deck: 0.42,
    hoop: Math.min(1.0, box.max.y * 0.72),
  };
}

function build(item: ItemId, d: Dims): { group: THREE.Group; parts: Record<string, THREE.Object3D> } {
  const g = new THREE.Group();
  const parts: Record<string, THREE.Object3D> = {};
  const A = accent(item);
  const G = glow(item);
  switch (item) {
    case 'rocket': {
      // side pod launcher on the right with the missile nose visible
      const pod = new THREE.Group();
      pod.add(mesh(new THREE.BoxGeometry(0.26, 0.24, 0.7), gun));
      pod.add(mesh(cylZ(0.085, 0.085, 0.74), carbon, 0, 0, 0.02));
      pod.add(mesh(new THREE.ConeGeometry(0.08, 0.2, 12).rotateX(Math.PI / 2), A, 0, 0, 0.47));
      pod.add(mesh(new THREE.BoxGeometry(0.27, 0.04, 0.5), A, 0, 0.12, -0.05));
      pod.position.set(d.half * 0.78, d.deck + 0.17, 0.05);
      g.add(pod);
      parts.pod = pod;
      break;
    }
    case 'blaster': {
      for (const s of [-1, 1]) {
        const housing = mesh(new THREE.BoxGeometry(0.16, 0.16, 0.36), gun, s * d.half * 0.62, d.deck + 0.12, d.front * 0.45);
        g.add(housing);
        const barrels = new THREE.Group();
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          barrels.add(mesh(cylZ(0.022, 0.022, 0.62, 8), steel, Math.cos(a) * 0.045, Math.sin(a) * 0.045, 0));
        }
        barrels.add(mesh(cylZ(0.07, 0.07, 0.05, 12), A, 0, 0, 0.26));
        barrels.position.set(s * d.half * 0.62, d.deck + 0.12, d.front * 0.45 + 0.42);
        g.add(barrels);
        parts[s < 0 ? 'barrelsL' : 'barrelsR'] = barrels;
      }
      break;
    }
    case 'mine': {
      const drum = new THREE.Group();
      drum.add(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 18).rotateZ(Math.PI / 2), gun));
      drum.add(mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.06, 18).rotateZ(Math.PI / 2), A, 0.12, 0, 0));
      drum.add(mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.06, 18).rotateZ(Math.PI / 2), A, -0.12, 0, 0));
      drum.position.set(0, d.deck + 0.2, d.rear + 0.22);
      g.add(drum);
      parts.drum = drum;
      break;
    }
    case 'pulse': {
      const coil = new THREE.Group();
      coil.add(mesh(new THREE.TorusGeometry(0.28, 0.04, 8, 28).rotateX(Math.PI / 2), steel));
      coil.add(mesh(new THREE.TorusGeometry(0.2, 0.03, 8, 24).rotateX(Math.PI / 2), G, 0, 0.07, 0));
      coil.add(mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.28, 10), gun, 0, -0.08, 0));
      coil.add(mesh(new THREE.SphereGeometry(0.07, 12, 8), G, 0, 0.12, 0));
      coil.position.set(0, d.hoop + 0.12, d.rear * 0.55);
      g.add(coil);
      parts.coil = coil;
      break;
    }
    case 'shield': {
      const em = new THREE.Group();
      em.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 8), steel, 0, 0.15, 0));
      em.add(mesh(new THREE.SphereGeometry(0.15, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2.4), gun, 0, 0.3, 0));
      em.add(mesh(new THREE.SphereGeometry(0.06, 10, 8), G, 0, 0.34, 0));
      em.position.set(0, d.hoop, d.rear * 0.5);
      g.add(em);
      parts.dish = em;
      break;
    }
    case 'nitro': {
      for (const s of [-1, 1]) {
        const can = new THREE.Group();
        can.add(mesh(cylZ(0.09, 0.09, 0.5, 14), A));
        can.add(mesh(cylZ(0.092, 0.092, 0.08, 14), steel, 0, 0, 0.12));
        can.add(mesh(cylZ(0.04, 0.05, 0.08, 10), steel, 0, 0, 0.29));
        can.position.set(s * d.half * 0.5, d.deck + 0.16, d.rear + 0.4);
        g.add(can);
      }
      break;
    }
    case 'harpoon': {
      const l = new THREE.Group();
      l.add(mesh(cylZ(0.07, 0.07, 0.6), gun));
      l.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.14, 16).rotateZ(Math.PI / 2), steel, 0, -0.04, -0.2)); // winch drum
      l.add(mesh(new THREE.ConeGeometry(0.06, 0.22, 4).rotateX(Math.PI / 2), A, 0, 0, 0.4));
      l.add(mesh(new THREE.BoxGeometry(0.2, 0.02, 0.06), A, 0, 0, 0.3));
      l.position.set(-d.half * 0.55, d.deck + 0.2, d.front * 0.2);
      g.add(l);
      parts.launcher = l;
      break;
    }
    case 'slick': {
      const b = new THREE.Group();
      b.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.36, 16), carbon));
      b.add(mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.06, 16), A, 0, 0.08, 0));
      b.add(mesh(cylZ(0.04, 0.05, 0.22, 8), steel, 0, -0.1, -0.2));
      b.position.set(0, d.deck + 0.2, d.rear + 0.25);
      g.add(b);
      break;
    }
    case 'lance': {
      const rail = new THREE.Group();
      rail.add(mesh(new THREE.BoxGeometry(0.06, 0.05, 1.3), steel, 0.05, 0, 0));
      rail.add(mesh(new THREE.BoxGeometry(0.06, 0.05, 1.3), steel, -0.05, 0, 0));
      const coils = new THREE.Group();
      for (let i = 0; i < 4; i++) coils.add(mesh(new THREE.TorusGeometry(0.1, 0.022, 6, 16), G, 0, 0, -0.4 + i * 0.22));
      rail.add(coils);
      rail.add(mesh(new THREE.BoxGeometry(0.2, 0.14, 0.3), gun, 0, -0.05, -0.55));
      rail.position.set(d.half * 0.6, d.deck + 0.2, d.front * 0.15);
      g.add(rail);
      parts.coils = coils;
      break;
    }
    case 'mortar': {
      const m = new THREE.Group();
      const tube = mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.5, 14), gun, 0, 0.2, 0);
      m.add(tube);
      m.add(mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.05, 14), A, 0, 0.43, 0));
      m.add(mesh(new THREE.BoxGeometry(0.3, 0.08, 0.3), carbon, 0, -0.02, 0));
      m.rotation.x = -0.45;
      m.position.set(-d.half * 0.45, d.deck + 0.05, d.rear + 0.45);
      g.add(m);
      break;
    }
    case 'ram': {
      const plow = new THREE.Group();
      const shape = new THREE.Shape();
      shape.moveTo(-0.85, 0);
      shape.lineTo(0, 0.42);
      shape.lineTo(0.85, 0);
      shape.lineTo(0.85, -0.08);
      shape.lineTo(0, 0.3);
      shape.lineTo(-0.85, -0.08);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
      geo.rotateX(-Math.PI / 2);
      const blade = mesh(geo, steel, 0, 0, 0);
      plow.add(blade);
      for (const x of [-0.5, 0, 0.5]) plow.add(mesh(new THREE.ConeGeometry(0.05, 0.18, 6).rotateX(Math.PI / 2), A, x, 0.18, 0.34 + (x === 0 ? 0.34 : 0.13)));
      plow.add(mesh(new THREE.BoxGeometry(0.08, 0.08, 0.45), gun, -0.35, 0.15, -0.1));
      plow.add(mesh(new THREE.BoxGeometry(0.08, 0.08, 0.45), gun, 0.35, 0.15, -0.1));
      plow.position.set(0, 0.06, d.front - 0.05);
      g.add(plow);
      parts.plow = plow;
      break;
    }
    case 'carom': {
      // spring launcher on the left pod: a saw blade sits in a slotted cradle, half exposed
      const l = new THREE.Group();
      l.add(mesh(new THREE.BoxGeometry(0.5, 0.08, 0.56), gun));
      const saw = new THREE.Group();
      saw.add(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 18), steel));
      saw.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 12), A));
      saw.position.set(0, 0.07, 0.08);
      l.add(saw);
      l.add(mesh(new THREE.BoxGeometry(0.06, 0.12, 0.4), A, -0.24, 0.05, -0.04));
      l.position.set(-d.half * 0.6, d.deck + 0.14, d.front * 0.15);
      g.add(l);
      parts.saw = saw;
      break;
    }
    case 'drone': {
      // the drone itself rides folded on the rear deck, rotors idling
      const dr = new THREE.Group();
      dr.add(mesh(new THREE.BoxGeometry(0.3, 0.1, 0.36), carbon));
      dr.add(mesh(new THREE.BoxGeometry(0.14, 0.015, 0.34), A, 0, 0.056, 0));
      dr.add(mesh(new THREE.BoxGeometry(0.66, 0.025, 0.04).rotateY(Math.PI / 4), gun));
      dr.add(mesh(new THREE.BoxGeometry(0.66, 0.025, 0.04).rotateY(-Math.PI / 4), gun));
      const rot = new THREE.Group();
      for (const [x, z] of [[0.23, 0.23], [-0.23, 0.23], [0.23, -0.23], [-0.23, -0.23]]) {
        const b = mesh(new THREE.BoxGeometry(0.26, 0.01, 0.035), A, x, 0.05, z);
        rot.add(b);
      }
      dr.add(rot);
      dr.add(mesh(new THREE.SphereGeometry(0.035, 8, 6), G, 0, -0.03, 0.19));
      dr.position.set(0, d.hoop + 0.05, d.rear * 0.6);
      g.add(dr);
      parts.rotors = rot;
      break;
    }
    case 'emp': {
      // stubby antenna mast with a coil and a ball terminal behind the driver
      const m = new THREE.Group();
      m.add(mesh(new THREE.BoxGeometry(0.22, 0.08, 0.22), gun));
      m.add(mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.5, 8), steel, 0, 0.29, 0));
      for (let i = 0; i < 3; i++) m.add(mesh(new THREE.TorusGeometry(0.07 - i * 0.012, 0.014, 6, 14).rotateX(Math.PI / 2), A, 0, 0.16 + i * 0.09, 0));
      m.add(mesh(new THREE.SphereGeometry(0.06, 12, 8), G, 0, 0.56, 0));
      m.position.set(d.half * 0.4, d.hoop - 0.05, d.rear * 0.55);
      g.add(m);
      parts.mast = m;
      break;
    }
    case 'magnet': {
      // folded claw arm on the nose, magnet pad facing forward
      const c = new THREE.Group();
      c.add(mesh(new THREE.BoxGeometry(0.16, 0.12, 0.34), gun));
      c.add(mesh(cylZ(0.12, 0.12, 0.08, 16), A, 0, 0, 0.21));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
        c.add(mesh(new THREE.BoxGeometry(0.03, 0.03, 0.2), steel, Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0.3));
      }
      c.position.set(0, d.deck + 0.12, d.front - 0.1);
      g.add(c);
      parts.claw = c;
      break;
    }
  }
  return { group: g, parts };
}

const easeBack = (t: number) => {
  const c = 2.2;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

/**
 * A mount is built fresh for every pickup (build(): ~10 geometries sized to that kart). Once it is off the kart
 * nothing else references it and the match-end sweep of the scene never sees it, so its GPU buffers must be freed
 * here. They used to pile up for the life of the tab: hundreds per match with 8 karts cycling weapons.
 * Geometries only: the materials are shared.
 */
function free(group: THREE.Object3D) {
  group.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
}

export class MountManager {
  private state = new Map<Kart, MountState>();
  private dims = new Map<Kart, Dims>();
  private dying: Dying[] = [];
  /** item currently shown per kart (null = none) */
  onRetract?: (k: Kart, item: ItemId) => void;
  onDeploy?: (k: Kart, item: ItemId) => void;

  /** spin amount for barrels etc. set by the weapon system */
  spin = new Map<Kart, number>();

  update(dt: number, karts: Kart[], shown: (k: Kart) => ItemId | null, charge: (k: Kart) => number, time: number) {
    for (const k of karts) {
      const want = k.alive ? shown(k) : null;
      let st = this.state.get(k);
      if (st && st.item !== want) {
        this.dying.push({ group: st.group, t: 0, body: k.mesh.body });
        this.state.delete(k);
        if (k.alive) this.onRetract?.(k, st.item);
        st = undefined;
      }
      if (!st && want) {
        let d = this.dims.get(k);
        if (!d) {
          d = measure(k);
          this.dims.set(k, d);
        }
        const b = build(want, d);
        b.group.scale.setScalar(0.001);
        k.mesh.body.add(b.group);
        st = { item: want, group: b.group, t: 0, parts: b.parts };
        this.state.set(k, st);
        this.onDeploy?.(k, want);
      }
      if (!st) continue;
      st.t += dt;
      const e = Math.min(1, st.t / 0.28);
      st.group.scale.setScalar(Math.max(0.001, easeBack(e)));
      // per-item idle / action animation
      const p = st.parts;
      const sp = this.spin.get(k) ?? 0;
      if (p.barrelsL) p.barrelsL.rotation.z += sp * dt;
      if (p.barrelsR) p.barrelsR.rotation.z -= sp * dt;
      if (sp > 0) this.spin.set(k, Math.max(0, sp - dt * 40));
      if (p.coil) p.coil.scale.setScalar(1 + Math.sin(time * 8) * 0.05);
      if (p.coils) {
        const c = charge(k);
        p.coils.children.forEach((o, i) => o.scale.setScalar(1 + c * 0.4 * Math.max(0, Math.sin(time * 30 - i))));
      }
      if (p.plow) {
        // slam down from raised position
        p.plow.rotation.x = -0.9 * Math.pow(1 - e, 2);
      }
      if (p.dish) p.dish.rotation.y = time * 2;
      if (p.saw) p.saw.rotation.y = time * 6;
      if (p.rotors) p.rotors.children.forEach((r) => (r.rotation.y = time * 14));
      if (p.mast) p.mast.children[p.mast.children.length - 1].scale.setScalar(1 + 0.25 * Math.max(0, Math.sin(time * 9)));
      if (p.claw) p.claw.rotation.z = Math.sin(time * 2) * 0.15;
      if (p.drum) p.drum.rotation.x = time * 0.5;
    }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      d.t += dt;
      const s = Math.max(0.001, 1 - d.t / 0.16);
      d.group.scale.setScalar(s);
      if (d.t >= 0.16) {
        d.body.remove(d.group);
        free(d.group);
        this.dying.splice(i, 1);
      }
    }
  }

  clear() {
    for (const [k, st] of this.state) {
      k.mesh.body.remove(st.group);
      free(st.group);
    }
    for (const d of this.dying) {
      d.body.remove(d.group);
      free(d.group);
    }
    this.state.clear();
    this.dying.length = 0;
  }
}
