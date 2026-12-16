// Shared types + helpers for the shop kart bodies. kartModel.ts hands its own part helpers in (BodyKit),
// so body modules never import kartModel.ts (no import cycle).
import * as THREE from 'three';
import type { Parts, V3 } from '../meshKit';
import type { LiveryLayout } from '../livery';

export interface WheelDef { x: number; z: number; r: number; w: number }
export type Exhausts = { pos: V3; dir: V3 }[];
export type BodyOut = { wheels: WheelDef[]; layout: LiveryLayout; driver: { hip: V3; wheel: V3 } };

export interface BodyKit {
  /** seat, legs, steering column; sz = seat z (driver sits ~0.1 forward of it), hipY = seat height */
  addDriver(P: Parts, sz: number, hipY: number, wheelZ: number, wheelY: number): { hip: V3; wheel: V3 };
  addRollHoop(P: Parts, z: number, top: number, halfW: number, base: number): void;
  /** single-cylinder engine block; returns exhaust header start */
  addEngine(P: Parts, x: number, y: number, z: number): V3;
  addExhaust(P: Parts, pts: V3[], r: number, tipLen?: number): { pos: V3; dir: V3 };
  addRearWing(P: Parts, y: number, z: number, span: number, chord: number, plateH: number, aoa?: number): void;
  addSuspension(P: Parts, wheels: WheelDef[], innerF: number, innerR: number): void;
  addMirrors(P: Parts, x: number, y: number, z: number, base: [number, number]): void;
  strut(a: V3, b: V3, r: number, radial?: number): THREE.BufferGeometry;
  /** visual track widening applied to every wheel's x */
  TRACK_WIDEN: number;
}

export type BodyBuilder = (P: Parts, exhausts: Exhausts, K: BodyKit) => BodyOut;

/** Flat-shaded copy (per-face normals) for the low-poly bodies. */
export function flat(g: THREE.BufferGeometry) {
  const src = g.index ? g.toNonIndexed() : g;
  // plain BufferGeometry (not ExtrudeGeometry) so Parts.add keeps these per-face normals
  const n = new THREE.BufferGeometry();
  n.setAttribute('position', src.attributes.position.clone());
  if (src.attributes.uv) n.setAttribute('uv', src.attributes.uv.clone());
  n.computeVertexNormals();
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
  return n;
}

/** Wheel well / fender arc: a half-cylinder shell over a wheel (axis along X), centred on the wheel. */
export function fender(r: number, w: number, arc = Math.PI * 0.9, segs = 10) {
  const g = new THREE.CylinderGeometry(r, r, w, segs, 1, true, -arc / 2, arc);
  // cylinder axis Y -> X; thetaStart measured from +Z toward +X; centre the arc on top (+Y)
  g.rotateZ(Math.PI / 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Wheel-hub positions for addDriver's bookkeeping (pass-through, kept for readability). */
export const wheelX = (K: BodyKit, w: WheelDef, s: number) => s * (w.x + K.TRACK_WIDEN);
