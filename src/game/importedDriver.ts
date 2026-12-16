// Seats an imported driver figure (importedModels.ts IMPORTED_DRIVERS) in place of the stock pilot.
// Rigged models are posed at runtime: spine reclined against the seat, thighs forward, shins down to the pedals,
// two-bone IK arms onto the stock rig's (hidden) steering-wheel grips, head yaw from the stock head animation.
// The stock helmet cosmetic stays: it rides the model's head bone (the model's own head collapses when replaceHead).
import * as THREE from 'three';
import type { DriverRig } from './driverModel';
import type { ImportedDriver } from './importedModels';
import { applyPaint, attachModel } from './modelLoader';

const RECLINE = 0.3;
const MAX_SHRINK = 0.08;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qb = new THREE.Quaternion();

/** Rotates `bone` so the direction bone -> child points along `dirWorld` (any bone axis convention). */
function aim(bone: THREE.Object3D, child: THREE.Object3D, dirWorld: THREE.Vector3) {
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_a);
  child.getWorldPosition(_b);
  const cur = _b.sub(_a);
  if (cur.lengthSq() < 1e-10) return;
  _q.setFromUnitVectors(cur.normalize(), _c.copy(dirWorld).normalize());
  bone.getWorldQuaternion(_qb);
  if (bone.parent) bone.parent.getWorldQuaternion(_qp);
  else _qp.identity();
  bone.quaternion.copy(_qp.invert().multiply(_q).multiply(_qb));
  bone.updateWorldMatrix(false, true);
}

export interface FitReport {
  scale: number;
  shoulderWidth: number;
  chestToWheel: number;
}

/**
 * Replaces the stock pilot's body with the imported figure once it has loaded. `suitColor` tints the
 * materials the importer marked paintable. Returns immediately; the swap happens when the GLB is ready.
 */
export function adoptImportedDriver(rig: DriverRig, d: ImportedDriver, suitColor: THREE.Color, onFit?: (r: FitReport) => void) {
  const g = rig.group;
  const torsoMesh = g.getObjectByName('torso')!;
  const torso = torsoMesh.parent!;
  const helmetMesh = g.getObjectByName('helmet')!;
  const head = helmetMesh.parent!;
  const hidden = ['torso', 'upperArm', 'forearm', 'glove'];
  const gloves: THREE.Object3D[] = [];
  g.traverse((o) => o.name === 'glove' && gloves.push(o));

  attachModel(d.file, g, (model) => {
    applyPaint(model, d.id, d.paintable, suitColor);
    g.traverse((o) => hidden.includes(o.name) && (o.visible = false));
    // keep stock LOD toggles from re-showing the hidden limbs
    const setDetail = rig.setDetail;
    rig.setDetail = (l) => {
      setDetail(l);
      g.traverse((o) => hidden.includes(o.name) && (o.visible = false));
    };
    if (!d.rig) {
      // pre-posed seated mesh: the importer placed its hip at the origin
      if (d.replaceHead) model.traverse((o) => d.headParts.includes(o.name) && (o.visible = false));
      else head.visible = false;
      return;
    }
    const B: Record<string, THREE.Object3D | undefined> = {};
    for (const [k, n] of Object.entries(d.rig)) B[k] = model.getObjectByName(n);
    model.updateMatrixWorld(true);
    const gq = new THREE.Quaternion();
    const dirG = (x: number, y: number, z: number) => {
      g.getWorldQuaternion(gq);
      return new THREE.Vector3(x, y, z).normalize().applyQuaternion(gq);
    };
    const pose = () => {
      if (B.spine && B.neck) aim(B.spine, B.neck, dirG(0, Math.cos(RECLINE), -Math.sin(RECLINE)));
      for (const s of ['L', 'R']) {
        const up = B['upLeg' + s];
        const leg = B['leg' + s];
        const foot = B['foot' + s];
        if (up && leg) aim(up, leg, dirG(0, 0.22, 1));
        if (leg && foot) aim(leg, foot, dirG(0, -0.55, 1));
      }
    };
    // seat: hips bone on the hip anchor (driver group origin)
    const seat = () => {
      model.updateMatrixWorld(true);
      if (B.hips) {
        const hp = g.worldToLocal(B.hips.getWorldPosition(new THREE.Vector3()));
        model.position.sub(hp);
      }
      model.updateMatrixWorld(true);
    };
    g.updateWorldMatrix(true, false);
    pose();
    seat();
    // fit: keep the shoulders inside the stock pilot's envelope and the chest clear of the steering wheel (shrink <= 8%)
    const loc = (o?: THREE.Object3D) => (o ? g.worldToLocal(o.getWorldPosition(new THREE.Vector3())) : null);
    const la = loc(B.armL);
    const ra = loc(B.armR);
    const chest = loc(B.chest ?? B.neck);
    const sw = la && ra ? la.distanceTo(ra) : 0.38;
    const wheelZ = 0.32 - 0.13; // WHEEL_OFFSET.z minus rim radius (driverModel.ts)
    const gap = chest ? wheelZ - chest.z : 0.2;
    let k = 1;
    if (sw > 0.4) k = Math.min(k, 0.4 / sw);
    if (gap < 0.05 && chest) k = Math.min(k, Math.max(0.01, (wheelZ - 0.05) / Math.max(0.01, chest.z)));
    k = Math.max(1 - MAX_SHRINK, k);
    if (k < 1) {
      model.scale.multiplyScalar(k);
      model.position.multiplyScalar(k);
      model.updateMatrixWorld(true);
    }
    onFit?.({ scale: k, shoulderWidth: sw, chestToWheel: gap });
    if (d.replaceHead && B.head) {
      B.head.scale.setScalar(0.001); // collapse the model's own head / helmet under ours
      for (const n of d.headParts) {
        const o = model.getObjectByName(n);
        if (o) o.visible = false;
      }
    } else head.visible = false;
    const headRest = B.head?.quaternion.clone();
    const L = (a?: THREE.Object3D, b?: THREE.Object3D) => (a && b ? a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3())) : 0);
    const arms = (['L', 'R'] as const).map((s) => ({
      arm: B['arm' + s],
      fore: B['fore' + s],
      hand: B['hand' + s],
      l1: L(B['arm' + s], B['fore' + s]),
      l2: L(B['fore' + s], B['hand' + s]),
      side: s === 'L' ? 1 : -1,
    }));
    const S = new THREE.Vector3();
    const T = new THREE.Vector3();
    const E = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const pole = new THREE.Vector3();
    const yawQ = new THREE.Quaternion();
    const Yax = new THREE.Vector3(0, 1, 0);
    const base = rig.update;
    rig.update = (dt, st) => {
      base(dt, st);
      g.updateWorldMatrix(true, true);
      // spine follows the stock torso's lean / flinch
      if (B.spine && B.neck) {
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(torso.quaternion);
        aim(B.spine, B.neck, up.applyQuaternion(g.getWorldQuaternion(gq)));
      }
      for (const a of arms) {
        if (!a.arm || !a.fore || !a.hand || !a.l1 || !a.l2) continue;
        const glove = gloves.find((o) => Math.sign(o.position.x) === a.side) ?? gloves[0];
        if (!glove) continue;
        a.arm.getWorldPosition(S);
        glove.getWorldPosition(T);
        const d0 = S.distanceTo(T);
        const dd = Math.min(d0, (a.l1 + a.l2) * 0.995);
        dir.copy(T).sub(S).normalize();
        const x = (a.l1 * a.l1 - a.l2 * a.l2 + dd * dd) / (2 * dd);
        const h = Math.sqrt(Math.max(0, a.l1 * a.l1 - x * x));
        pole.copy(dirG(a.side * 0.75, -0.65, -0.1));
        pole.addScaledVector(dir, -pole.dot(dir)).normalize();
        E.copy(S).addScaledVector(dir, x).addScaledVector(pole, h);
        aim(a.arm, a.fore, E.clone().sub(S));
        aim(a.fore, a.hand, T.clone().sub(E));
      }
      if (B.head && headRest) {
        // head yaw from the stock animation (looks into the turn, glances around)
        B.head.quaternion.copy(headRest);
        B.head.parent!.getWorldQuaternion(_qp);
        yawQ.setFromAxisAngle(Yax.clone().applyQuaternion(g.getWorldQuaternion(gq)), head.rotation.y);
        B.head.quaternion.premultiply(_qp.clone().invert().multiply(yawQ).multiply(_qp));
        // our helmet rides the model's head bone
        B.head.updateWorldMatrix(true, false);
        const hp = B.head.getWorldPosition(new THREE.Vector3());
        torso.updateWorldMatrix(true, false);
        head.position.copy(torso.worldToLocal(hp)).add(new THREE.Vector3(0, -0.02, 0));
      }
    };
    model.userData.importedDriver = d.id;
  });
}
