import * as THREE from 'three';
import type { Kart } from '../kart';
import type { Arena } from '../arena';
import type { ModeContext } from './types';
import { isTouchDevice, touchForced } from '../../ui/touch';

/** DESIGN.md accent tokens. */
export const C = {
  blaze: '#ff6a1a',
  blazeHot: '#ffb21a',
  volt: '#3cff9e',
  ion: '#19d3ff',
  danger: '#ff3b5c',
  gold: '#ffc23a',
};

/** largest supported side in team (VS) modes: 8v8 = 16 karts. Sides may be uneven (1v2, 2v4, 3v5 ...). */
export const MAX_TEAM_SIZE = 8;

/** bot count for an NvN team match (the local player fills one slot on team 0); `enemies` for uneven sides */
export function botsForTeamSize(size: number, enemies = size) {
  const n = Math.max(1, Math.min(MAX_TEAM_SIZE, Math.round(size)));
  const e = Math.max(1, Math.min(MAX_TEAM_SIZE, Math.round(enemies)));
  return n - 1 + e;
}

export interface TeamDef {
  name: string;
  color: string;
  css: string;
}
export const TEAMS: TeamDef[] = [
  { name: 'BLAZE', color: C.blaze, css: 'blaze' },
  { name: 'ION', color: C.ion, css: 'ion' },
];

/** Kart with the mode-owned team field (kart.ts has no team member; modes store it here). */
export type TeamKart = Kart & { team?: number };

export function teamOf(k: Kart): number {
  return (k as TeamKart).team ?? -1;
}
export function setTeam(k: Kart, t: number | undefined) {
  (k as TeamKart).team = t;
}
/** true when a and b are on opposing sides (FFA: any two different karts). */
export function isEnemy(a: Kart, b: Kart) {
  if (a === b) return false;
  const ta = teamOf(a);
  const tb = teamOf(b);
  return ta < 0 || tb < 0 || ta !== tb;
}

/** Splits karts into `n` teams; the local player lands on team 0 unless a lobby gave it a side (`rosterTeam`). */
export function assignTeams(karts: Kart[], player: Kart, n = 2) {
  const others = karts.filter((k) => k !== player).sort(() => Math.random() - 0.5);
  // a pre-match lobby already decided the line-up: keep it
  const preset = (k: Kart) => (k as Kart & { rosterTeam?: number }).rosterTeam;
  setTeam(player, preset(player) ?? 0);
  if (others.length && others.every((k) => preset(k) !== undefined)) {
    for (const k of others) setTeam(k, preset(k));
    return;
  }
  others.forEach((k, i) => setTeam(k, (i + 1) % n));
}

export function clearTeams(karts: Kart[]) {
  for (const k of karts) setTeam(k, undefined);
}

export function pointFree(arena: Arena, x: number, z: number, pad: number) {
  if (Math.abs(x) > arena.half - pad || Math.abs(z) > arena.half - pad) return false;
  for (const b of arena.boxes) if (x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad) return false;
  return true;
}

/** Random free point on the drivable floor (falls back to a spawn). */
export function randomFreePoint(arena: Arena, pad = 2, within = 0.92, out = new THREE.Vector3()) {
  const h = arena.half * within;
  for (let i = 0; i < 40; i++) {
    const x = (Math.random() * 2 - 1) * h;
    const z = (Math.random() * 2 - 1) * h;
    if (pointFree(arena, x, z, pad)) return out.set(x, 0, z);
  }
  const s = arena.spawns[Math.floor(Math.random() * arena.spawns.length)];
  return out.set(s.x, 0, s.z);
}

/** Two far-apart, free base positions (mirrored through the centre). */
export function findBases(arena: Arena): [THREE.Vector3, THREE.Vector3] {
  // two-base maps place their own pedestals
  if (arena.bases) return [new THREE.Vector3(arena.bases[0].x, 0, arena.bases[0].z), new THREE.Vector3(arena.bases[1].x, 0, arena.bases[1].z)];
  const dirs = [
    [1, 0], [0, 1], [0.7071, 0.7071], [0.7071, -0.7071],
  ];
  for (let f = 0.78; f > 0.3; f -= 0.04) {
    for (const [dx, dz] of dirs) {
      const d = arena.half * f;
      const ax = -dx * d, az = -dz * d;
      if (pointFree(arena, ax, az, 4.5) && pointFree(arena, -ax, -az, 4.5)) {
        return [new THREE.Vector3(ax, 0, az), new THREE.Vector3(-ax, 0, -az)];
      }
    }
  }
  // fallback: the two spawns farthest apart
  const sp = arena.spawns;
  let best: [number, number] = [0, 1];
  let bd = -1;
  for (let i = 0; i < sp.length; i++)
    for (let j = i + 1; j < sp.length; j++) {
      const d = Math.hypot(sp[i].x - sp[j].x, sp[i].z - sp[j].z);
      if (d > bd) {
        bd = d;
        best = [i, j];
      }
    }
  return [new THREE.Vector3(sp[best[0]].x, 0, sp[best[0]].z), new THREE.Vector3(sp[best[1]].x, 0, sp[best[1]].z)];
}

/**
 * Up to `n` free start slots around a team base, nearest first, at least `gap` m apart (a loose grid that
 * still fits a full 8-kart side next to the pedestal). Falls back to the base itself when the floor is cramped.
 */
export function formationSpots(arena: Arena, home: THREE.Vector3, n: number, gap = 4.2): THREE.Vector3[] {
  const cand: THREE.Vector3[] = [];
  for (let ix = -5; ix <= 5; ix++)
    for (let iz = -5; iz <= 5; iz++) {
      const x = home.x + ix * gap;
      const z = home.z + iz * gap;
      if (Math.hypot(x - home.x, z - home.z) < 3.4) continue; // keep the pedestal / base pad clear
      if (pointFree(arena, x, z, 2.2)) cand.push(new THREE.Vector3(x, 0, z));
    }
  cand.sort((a, b) => a.distanceToSquared(home) - b.distanceToSquared(home));
  const out = cand.slice(0, n);
  while (out.length < n) out.push(home.clone());
  return out;
}

/** Places a kart at one of the spawns nearest to `p` (randomised among the closest few). */
export function spawnNear(k: Kart, arena: Arena, p: THREE.Vector3, karts: Kart[]) {
  const sorted = arena.spawns
    .map((s) => {
      const crowd = karts.some((o) => o !== k && o.alive && Math.hypot(o.pos.x - s.x, o.pos.z - s.z) < 3);
      return { s, d: Math.hypot(s.x - p.x, s.z - p.z) + (crowd ? 1000 : 0) };
    })
    .sort((a, b) => a.d - b.d);
  const pick = sorted[Math.floor(Math.random() * Math.min(3, sorted.length))].s;
  const yaw = Math.atan2(-pick.x, -pick.z); // face the centre
  const inv = k.invulnTime;
  k.spawn(pick.x, pick.z, yaw);
  k.invulnTime = Math.max(inv, k.invulnTime);
  k.applyVisuals();
}

/** Linear colour scaled for emissive / bloom (bloom threshold is 0.97). */
export function hot(color: string | number, k: number) {
  return new THREE.Color(color).multiplyScalar(k);
}

let discTex: THREE.Texture | null = null;
/** Soft radial white disc (for underglows / halos), shared. */
export function softDisc(): THREE.Texture {
  if (discTex) return discTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  discTex = new THREE.CanvasTexture(c);
  return discTex;
}

/** Vertical light beam shader (base glow fading upward), used for bases / objectives. */
export function beamMaterial(color: string, intensity = 1.0) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: hot(color, intensity) }, uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        float near = smoothstep(4.0, 18.0, vDepth); // no haze when the camera is in or next to the beam
        float fade = pow(1.0 - vUv.y, 2.2);
        float bands = 0.75 + 0.25 * sin(vUv.y * 40.0 - uTime * 6.0);
        float edge = 0.55 + 0.45 * pow(abs(sin(vUv.x * 3.14159 * 6.0)), 6.0);
        gl_FragColor = vec4(uColor * bands * edge, fade * 0.45 * uAlpha * near);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

/** Ground ring + soft underglow under a kart (team / role marker). Managed by the mode. */
export class KartMarker {
  readonly group = new THREE.Group();
  private ringMat: THREE.MeshBasicMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private t = Math.random() * 10;
  constructor(scene: THREE.Scene, color: string, private pulse = false) {
    this.ringMat = new THREE.MeshBasicMaterial({ color: hot(color, 1.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 });
    this.glowMat = new THREE.MeshBasicMaterial({ color: hot(color, 0.6), map: softDisc(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.72, 1.92, 48).rotateX(-Math.PI / 2), this.ringMat);
    ring.position.y = 0.045;
    ring.renderOrder = 3;
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 5.4).rotateX(-Math.PI / 2), this.glowMat);
    glow.position.y = 0.035;
    glow.renderOrder = 2;
    this.group.add(glow, ring);
    // phones: the ring is a marker, not a target, keep it tight to the kart on the small screen
    if (isTouchDevice() || touchForced()) this.group.scale.setScalar(0.8);
    scene.add(this.group);
  }
  setColor(color: string) {
    this.ringMat.color.copy(hot(color, 1.5));
    this.glowMat.color.copy(hot(color, 0.6));
  }
  update(dt: number, k: Kart) {
    this.t += dt;
    this.group.visible = k.alive;
    this.group.position.set(k.pos.x, 0, k.pos.z);
    this.group.rotation.y = k.yaw;
    const p = this.pulse ? 0.65 + 0.35 * Math.sin(this.t * 6) : 1;
    this.ringMat.opacity = 0.9 * p;
  }
  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.ringMat.dispose();
    this.glowMat.dispose();
  }
}

/** Mode HUD widget root inside ctx.hudLayer. */
export function widget(ctx: ModeContext, cls: string, html = '') {
  const e = document.createElement('div');
  e.className = `md-w ${cls}`;
  e.innerHTML = html;
  ctx.hudLayer.appendChild(e);
  return e;
}

export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Tints HUD name tags (rendered by src/ui/hud.ts as `.bk-tag[data-kid] .n`) by kart id.
 * Throttled; harmless if the HUD is absent.
 */
export class TagTinter {
  private acc = 0;
  update(dt: number, karts: Kart[], color: (k: Kart) => string | null) {
    this.acc -= dt;
    if (this.acc > 0) return;
    this.acc = 0.2;
    // by kart id (two pilots can share a name: "Pilot", a guest named like a bot...), name only as a fallback
    const byId = new Map<number, string | null>();
    const byName = new Map<string, string | null>();
    for (const k of karts) {
      const c = color(k);
      byId.set(k.id, c);
      byName.set(k.name, c);
    }
    document.querySelectorAll<HTMLElement>('.bk-tag').forEach((tag) => {
      const n = tag.querySelector<HTMLElement>('.n');
      if (!n) return;
      const id = tag.dataset.kid === undefined ? NaN : Number(tag.dataset.kid);
      const c = byId.has(id) ? byId.get(id) : byName.get(n.textContent ?? '');
      if (c !== undefined) n.style.color = c ?? '#fff';
    });
  }
  reset() {
    document.querySelectorAll<HTMLElement>('.bk-tag .n').forEach((n) => (n.style.color = '#fff'));
  }
}

export function fmtSec(s: number) {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Default ranking: score, then kills, then fewest deaths. */
export function rankByScore(karts: Kart[]) {
  return karts.slice().sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
}
