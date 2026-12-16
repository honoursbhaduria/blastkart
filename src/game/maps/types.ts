import type * as THREE from 'three';
import type { Arena } from '../arena';

/** One playable map. build() returns the same Arena contract used by kart physics, weapons and bots:
 *  - arena.half: karts are clamped to the square [-half, half] on X and Z (keep it 50..75)
 *  - arena.boxes: axis-aligned solid obstacles on the XZ plane (everything a kart must not drive through)
 *  - arena.spawns: >= 12 spawn points {x, z, yaw} (yaw: forward = (sin yaw, cos yaw))
 *  The ground is flat at y = 0 (karts have no vertical physics).
 */
export interface MapDef {
  id: string;
  name: string;
  description: string;
  /** Sky / lighting setup applied by the game. hdr is a path under /assets/env, or null for a procedural sky. */
  env: {
    hdr: string | null;
    background: string; // css color used if hdr is null
    fog: { color: string; near: number; far: number };
    sun: { color: string; intensity: number; dir: [number, number, number] };
    hemi: { sky: string; ground: string; intensity: number };
    exposure: number;
    envIntensity: number;
    /** Optional bloom look (linear-HDR threshold, strength before the player's glare setting). Default: render.ts DEFAULT_BLOOM. */
    bloom?: { strength: number; threshold: number; radius: number };
  };
  /** Suggested pickup crate positions (>= 10), inside the arena and clear of boxes. */
  pickups: [number, number][];
  build(renderer: THREE.WebGLRenderer): Arena;
  /** Optional per-frame animation (flags, lights, water, etc.). */
  update?(dt: number, time: number): void;
}
