import type { Kart } from '../game/kart';
import type { Arena } from '../game/arena';
import { kartColor } from './dom';

/** Objective marker a game mode can expose for the minimap (see GameMode.minimapMarkers). */
export interface MinimapMarker {
  x: number;
  z: number;
  /** zone = ring of radius r; base / core / bay / bomb / coin / can / objective = icon; carrier = ring around a kart */
  kind: 'zone' | 'base' | 'core' | 'carrier' | 'bay' | 'bomb' | 'coin' | 'can' | 'objective' | 'wall';
  color?: string;
  /** world radius for zone / wall rings */
  r?: number;
  /** false = dimmed (inactive bay, taken item, etc.) */
  active?: boolean;
}

interface PickupLike {
  pos: { x: number; z: number };
  active: boolean;
}

/** Duck-typed view of a ModeRunner (avoids importing game-mode code into the UI layer). */
export interface RunnerLike {
  mode: { id: string; minimapMarkers?(): MinimapMarker[] };
  kartColor?(k: Kart): string | null;
}

const TEAM_OF = (k: Kart) => (k as Kart & { team?: number }).team ?? -1;
const TAU = Math.PI * 2;

/** Floor / wall palette per map (falls back to the proving-ground tone). */
const PALETTE: Record<string, { floor: string; grid: string; wall: string; edge: string }> = {
  proving: { floor: '#2a2e35', grid: 'rgba(242,239,232,0.05)', wall: '#8d8a83', edge: '#d9d6cf' },
  stadium: { floor: '#1d2633', grid: 'rgba(160,190,255,0.06)', wall: '#7f8aa0', edge: '#e2e6ef' },
  foundry: { floor: '#2d2622', grid: 'rgba(255,170,90,0.06)', wall: '#8f7a68', edge: '#e8d6c2' },
  harbor: { floor: '#1d2a2f', grid: 'rgba(120,220,230,0.06)', wall: '#6f8a8f', edge: '#d6e6e8' },
  desert: { floor: '#3a3126', grid: 'rgba(255,220,160,0.07)', wall: '#a48d6c', edge: '#f0e2c6' },
  sluice: { floor: '#2b3033', grid: 'rgba(200,225,240,0.05)', wall: '#8e959a', edge: '#dfe6ea' },
  tidebreak: { floor: '#332e28', grid: 'rgba(255,220,180,0.06)', wall: '#9a8a74', edge: '#efe2cc' },
  junction: { floor: '#1e2026', grid: 'rgba(255,190,120,0.05)', wall: '#7c7a78', edge: '#e6dccd' },
};

/**
 * Canvas-2D minimap: the arena layout (floor, walls/props, perimeter) is pre-rendered once into a cached
 * bitmap; each frame only re-blits it (rotated, player-centred) and draws the live markers.
 */
export class Minimap {
  private layout: HTMLCanvasElement | null = null;
  private ppm = 1; // layout pixels per metre
  private lc = 0; // layout centre in px
  private half = 60;
  private arena: Arena | null = null;
  private pickups: PickupLike[] = [];
  private runner: RunnerLike | null = null;
  private pal = PALETTE.proving;
  /** kart id -> performance.now() of its last landed hit (threat pulse); `me` = it hit the player */
  private shots = new Map<number, { t: number; me: boolean }>();
  /** visible radius in metres for the heading-up view */
  range = 60;

  setMap(arena: Arena, pickups: PickupLike[], runner?: RunnerLike | null, mapId?: string) {
    this.arena = arena;
    this.half = arena.half;
    this.pickups = pickups;
    this.runner = runner ?? null;
    this.pal = PALETTE[mapId ?? ''] ?? PALETTE.proving;
    this.layout = null;
  }

  setHalf(h: number) {
    if (!this.arena && h !== this.half) {
      this.half = h;
      this.layout = null;
    }
  }

  noteShot(attackerId: number, hitPlayer: boolean) {
    const prev = this.shots.get(attackerId);
    this.shots.set(attackerId, { t: performance.now(), me: hitPlayer || (!!prev && prev.me && performance.now() - prev.t < 1500) });
  }

  // ---------------------------------------------------------------- layout bitmap
  private buildLayout() {
    const S = 1024;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    const margin = 6;
    this.ppm = S / ((this.half + margin) * 2);
    this.lc = S / 2;
    const P = this.pal;
    const h = this.half * this.ppm;
    const o = this.lc;
    // floor
    g.fillStyle = P.floor;
    g.beginPath();
    g.roundRect(o - h, o - h, h * 2, h * 2, 3 * this.ppm);
    g.fill();
    // grid every 10 m
    g.save();
    g.clip();
    g.strokeStyle = P.grid;
    g.lineWidth = 2;
    for (let m = -Math.floor(this.half / 10) * 10; m <= this.half; m += 10) {
      const p = o - m * this.ppm;
      g.beginPath();
      g.moveTo(p, o - h);
      g.lineTo(p, o + h);
      g.moveTo(o - h, p);
      g.lineTo(o + h, p);
      g.stroke();
    }
    // centre ring for orientation
    g.strokeStyle = 'rgba(242,239,232,0.08)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(o, o, 14 * this.ppm, 0, TAU);
    g.stroke();
    g.restore();
    // walls / props: solid shapes with a soft dark outline (only what is inside or touching the pad)
    const lim = this.half + 2;
    const boxes = (this.arena?.boxes ?? []).filter((b) => b.maxX > -lim && b.minX < lim && b.maxZ > -lim && b.minZ < lim);
    const rect = (b: { minX: number; maxX: number; minZ: number; maxZ: number }) => {
      // world -> layout px (north-up, +x to the west so the view matches the chase camera)
      const x0 = o - b.maxX * this.ppm;
      const x1 = o - b.minX * this.ppm;
      const y0 = o - b.maxZ * this.ppm;
      const y1 = o - b.minZ * this.ppm;
      const w = Math.max(2, x1 - x0);
      const hh = Math.max(2, y1 - y0);
      g.beginPath();
      g.roundRect(x0, y0, w, hh, Math.min(4, w / 3, hh / 3));
    };
    g.fillStyle = 'rgba(0,0,0,0.45)';
    for (const b of boxes) {
      g.save();
      g.translate(3, 4);
      rect(b);
      g.fill();
      g.restore();
    }
    g.fillStyle = P.wall;
    g.strokeStyle = 'rgba(8,10,14,0.85)';
    g.lineWidth = 3;
    for (const b of boxes) {
      rect(b);
      g.fill();
      g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 1.5;
    for (const b of boxes) {
      rect(b);
      g.stroke();
    }
    // perimeter
    g.strokeStyle = P.edge;
    g.globalAlpha = 0.85;
    g.lineWidth = 0.9 * this.ppm;
    g.beginPath();
    g.roundRect(o - h, o - h, h * 2, h * 2, 3 * this.ppm);
    g.stroke();
    g.globalAlpha = 1;
    this.layout = c;
  }

  // ---------------------------------------------------------------- markers from the mode
  private markers(): MinimapMarker[] {
    const m = this.runner?.mode as (RunnerLike['mode'] & Record<string, any>) | undefined;
    if (!m) return [];
    if (typeof m.minimapMarkers === 'function') return m.minimapMarkers();
    const out: MinimapMarker[] = [];
    try {
      switch (m.id) {
        case 'spotlight':
          if (m.pos) out.push({ x: m.pos.x, z: m.pos.z, kind: 'zone', r: 7, color: '#ffc83d' });
          break;
        case 'flag':
          for (const c of (m.cores ?? []) as any[]) {
            const col = c.team === 0 ? '#ff6a1a' : '#19d3ff';
            out.push({ x: c.base.x, z: c.base.z, kind: 'base', color: col });
            if (c.state === 'carried' && c.carrier) out.push({ x: c.carrier.pos.x, z: c.carrier.pos.z, kind: 'carrier', color: col });
            else out.push({ x: c.pos.x, z: c.pos.z, kind: 'core', color: col, active: c.state === 'home' });
          }
          break;
        case 'haul':
          ((m.bays ?? []) as any[]).forEach((b, i) => out.push({ x: b.pos.x, z: b.pos.z, kind: 'bay', color: '#3cff9e', active: i === m.active }));
          for (const c of ((m.cans ?? []) as any[]).slice(0, 80)) if (!c.flying) out.push({ x: c.x, z: c.z, kind: 'can', color: '#ffb21a' });
          break;
        case 'hotbomb':
          if (m.carrier?.alive) out.push({ x: m.carrier.pos.x, z: m.carrier.pos.z, kind: 'bomb', color: '#ff3b5c' });
          break;
        case 'coins':
          for (const c of ((m.coins ?? []) as any[]).slice(0, 80)) if (!c.flying) out.push({ x: c.x, z: c.z, kind: 'coin', color: '#ffc23a' });
          break;
        case 'royale':
          if (m.center && m.radius) out.push({ x: m.center.x, z: m.center.y, kind: 'wall', r: m.radius, color: '#ff3b5c' });
          break;
      }
    } catch {
      /* a mode changed shape: the map simply shows no objectives */
    }
    return out;
  }

  // ---------------------------------------------------------------- per-frame draw
  /**
   * Draws onto `cv`. heading = true: player-centred, rotating with the kart (range = visible radius in m);
   * false: whole arena, north-up.
   */
  draw(cv: HTMLCanvasElement, player: Kart, karts: Kart[], heading: boolean) {
    if (!this.layout) this.buildLayout();
    const L = this.layout!;
    const g = cv.getContext('2d')!;
    const S = cv.width;
    const R = S / 2 - 4; // visible disc radius in px
    const cx = S / 2;
    const cy = S / 2;
    const now = performance.now();
    g.clearRect(0, 0, S, S);

    // view: px per metre, rotation, centre in world
    const span = heading ? this.range : this.half + 4;
    const k = (heading ? R : S / 2 - 6) / span;
    const rot = heading ? player.yaw : 0;
    const ox = heading ? player.pos.x : 0;
    const oz = heading ? player.pos.z : 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const toScreen = (x: number, z: number) => {
      const dx = -(x - ox) * k;
      const dy = -(z - oz) * k;
      return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos] as const;
    };
    const dirScreen = (yaw: number) => {
      const fx = -Math.sin(yaw);
      const fy = -Math.cos(yaw);
      return Math.atan2(fx * cos - fy * sin, -(fx * sin + fy * cos)); // clockwise angle from screen-up
    };

    g.save();
    // mask: circle (heading) or rounded square (overview)
    g.beginPath();
    if (heading) g.arc(cx, cy, R, 0, TAU);
    else g.roundRect(4, 4, S - 8, S - 8, S * 0.04);
    g.fillStyle = '#0b0e13';
    g.fill();
    g.clip();

    // layout
    g.save();
    g.translate(cx, cy);
    g.rotate(rot);
    const s = k / this.ppm;
    g.scale(s, s);
    g.drawImage(L, -(this.lc - ox * this.ppm), -(this.lc - oz * this.ppm));
    g.restore();

    const u = (S / 312) * (heading ? 1 : 0.5); // marker scale (designed at 312px; overview spans the whole arena)

    // pickups
    for (const p of this.pickups) {
      const [x, y] = toScreen(p.pos.x, p.pos.z);
      g.save();
      g.translate(x, y);
      g.rotate(Math.PI / 4);
      const r = 4.2 * u;
      if (p.active) {
        g.fillStyle = '#ece4d6';
        g.strokeStyle = 'rgba(8,10,14,0.8)';
        g.lineWidth = 1.5 * u;
        g.fillRect(-r, -r, r * 2, r * 2);
        g.strokeRect(-r, -r, r * 2, r * 2);
      } else {
        g.strokeStyle = 'rgba(236,228,214,0.28)';
        g.lineWidth = 1.2 * u;
        g.strokeRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6);
      }
      g.restore();
    }

    // objectives
    const pulse = 0.5 + 0.5 * Math.sin(now / 220);
    const objPips: { a: number; col: string }[] = [];
    for (const m of this.markers()) {
      const [x, y] = toScreen(m.x, m.z);
      const col = m.color ?? '#ece4d6';
      const dim = m.active === false;
      // key objectives out of range: diamond on the rim pointing the way
      if (heading && m.kind !== 'coin' && m.kind !== 'can' && m.kind !== 'wall' && !dim) {
        const dd = Math.hypot(x - cx, y - cy) - (m.kind === 'zone' ? (m.r ?? 6) * k : 0);
        if (dd > R - 10 * u) {
          objPips.push({ a: Math.atan2(y - cy, x - cx), col });
          continue;
        }
      }
      g.save();
      g.globalAlpha = dim ? 0.4 : 1;
      switch (m.kind) {
        case 'zone':
        case 'wall': {
          const rr = (m.r ?? 6) * k;
          g.beginPath();
          g.arc(x, y, rr, 0, TAU);
          if (m.kind === 'zone') {
            g.fillStyle = col + '33';
            g.fill();
          }
          g.strokeStyle = col;
          g.lineWidth = (m.kind === 'wall' ? 3 : 2.2) * u;
          if (m.kind === 'wall') g.setLineDash([7 * u, 5 * u]);
          g.stroke();
          break;
        }
        case 'base':
          g.fillStyle = col + '40';
          g.strokeStyle = col;
          g.lineWidth = 2 * u;
          g.beginPath();
          g.roundRect(x - 9 * u, y - 9 * u, 18 * u, 18 * u, 4 * u);
          g.fill();
          g.stroke();
          break;
        case 'core':
        case 'objective':
          g.fillStyle = col;
          g.strokeStyle = '#0b0e13';
          g.lineWidth = 2 * u;
          g.beginPath();
          g.arc(x, y, 5.5 * u, 0, TAU);
          g.fill();
          g.stroke();
          break;
        case 'carrier':
          g.strokeStyle = col;
          g.lineWidth = 2.5 * u;
          g.beginPath();
          g.arc(x, y, (11 + pulse * 4) * u, 0, TAU);
          g.stroke();
          break;
        case 'bay':
          g.strokeStyle = col;
          g.fillStyle = col + (dim ? '18' : '38');
          g.lineWidth = 2 * u;
          g.beginPath();
          g.arc(x, y, (dim ? 7 : 9 + pulse * 2) * u, 0, TAU);
          g.fill();
          g.stroke();
          break;
        case 'bomb':
          g.fillStyle = col;
          g.beginPath();
          g.arc(x, y, (12 + pulse * 5) * u, 0, TAU);
          g.globalAlpha = 0.25 + 0.25 * pulse;
          g.fill();
          g.globalAlpha = 1;
          g.beginPath();
          g.arc(x, y, 5 * u, 0, TAU);
          g.fill();
          break;
        case 'coin':
        case 'can':
          g.fillStyle = col;
          g.beginPath();
          g.arc(x, y, 2.6 * u, 0, TAU);
          g.fill();
          break;
      }
      g.restore();
    }

    // karts
    const myTeam = TEAM_OF(player);
    const rim = R - 9 * u;
    const pips: { a: number; col: string }[] = [];
    for (const o of karts) {
      if (o === player || !o.alive) continue;
      let [x, y] = toScreen(o.pos.x, o.pos.z);
      const team = TEAM_OF(o);
      const mate = myTeam >= 0 && team === myTeam;
      const col = this.runner?.kartColor?.(o) ?? kartColor(o);
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (heading && d > rim) {
        pips.push({ a: Math.atan2(dy, dx), col });
        continue;
      }
      const shot = this.shots.get(o.id);
      const age = shot ? (now - shot.t) / 1000 : 9;
      if (age < 1.6) {
        // threat pulse: expanding ring from a recent shooter (red if they hit you)
        const f = (age % 0.8) / 0.8;
        g.strokeStyle = shot!.me ? `rgba(255,59,92,${(1 - f) * 0.9})` : `rgba(236,228,214,${(1 - f) * 0.55})`;
        g.lineWidth = 2 * u;
        g.beginPath();
        g.arc(x, y, (7 + f * 12) * u, 0, TAU);
        g.stroke();
      }
      g.save();
      g.translate(x, y);
      g.rotate(dirScreen(o.yaw));
      g.beginPath();
      g.moveTo(0, -8.5 * u);
      g.lineTo(6.5 * u, 6 * u);
      g.lineTo(0, 3 * u);
      g.lineTo(-6.5 * u, 6 * u);
      g.closePath();
      g.lineJoin = 'round';
      if (mate) {
        g.fillStyle = col;
        g.strokeStyle = '#ece4d6';
        g.lineWidth = 2 * u;
        g.stroke();
        g.fill();
      } else {
        g.fillStyle = col;
        g.strokeStyle = 'rgba(8,10,14,0.9)';
        g.lineWidth = 2.4 * u;
        g.stroke();
        g.fill();
      }
      g.restore();
    }

    // player: fixed arrow at centre in heading view, real position in overview
    const [px, py] = heading ? [cx, cy] : toScreen(player.pos.x, player.pos.z);
    if (player.alive) {
      g.save();
      g.translate(px, py);
      g.rotate(heading ? 0 : dirScreen(player.yaw));
      g.fillStyle = 'rgba(255,90,20,0.2)'; // solid view cone (theme: no gradients)
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, 52 * u, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(0, -11 * u);
      g.lineTo(8 * u, 8 * u);
      g.lineTo(0, 4 * u);
      g.lineTo(-8 * u, 8 * u);
      g.closePath();
      g.lineJoin = 'round';
      g.fillStyle = '#ece4d6';
      g.strokeStyle = '#ff5a14';
      g.lineWidth = 3 * u;
      g.stroke();
      g.fill();
      g.restore();
    }
    g.restore();

    if (heading) {
      // solid rim band (theme: no gradients): a dark ring, then a 2px border with the brighter top edge drawn by CSS
      g.strokeStyle = 'rgba(11,14,19,0.86)';
      g.lineWidth = 12 * u;
      g.beginPath();
      g.arc(cx, cy, R - 6 * u, 0, TAU);
      g.stroke();
      g.strokeStyle = '#3d4757';
      g.lineWidth = 2 * u;
      g.beginPath();
      g.arc(cx, cy, R - 1 * u, 0, TAU);
      g.stroke();
      for (const p of objPips) {
        g.save();
        g.translate(cx + Math.cos(p.a) * (R - 8 * u), cy + Math.sin(p.a) * (R - 8 * u));
        g.rotate(Math.PI / 4);
        g.fillStyle = p.col;
        g.strokeStyle = 'rgba(8,10,14,0.9)';
        g.lineWidth = 1.5 * u;
        g.globalAlpha = 0.65 + 0.35 * pulse;
        g.fillRect(-5 * u, -5 * u, 10 * u, 10 * u);
        g.strokeRect(-5 * u, -5 * u, 10 * u, 10 * u);
        g.restore();
      }
      // off-range enemies: pips on the rim, pointing outward
      for (const p of pips) {
        g.save();
        g.translate(cx + Math.cos(p.a) * (R - 6 * u), cy + Math.sin(p.a) * (R - 6 * u));
        g.rotate(p.a + Math.PI / 2);
        g.beginPath();
        g.moveTo(0, -5 * u);
        g.lineTo(4.5 * u, 3 * u);
        g.lineTo(-4.5 * u, 3 * u);
        g.closePath();
        g.fillStyle = p.col;
        g.strokeStyle = 'rgba(8,10,14,0.9)';
        g.lineWidth = 1.5 * u;
        g.stroke();
        g.fill();
        g.restore();
      }
    }

    // north marker: on the rim (heading view) / top edge (overview)
    const na = heading ? -Math.PI / 2 + rot : -Math.PI / 2;
    const nr = heading ? R - 1 * u : S / 2 - 18 * u;
    const nx = cx + Math.cos(na) * nr;
    const ny = cy + Math.sin(na) * nr;
    g.save();
    g.beginPath();
    g.arc(nx, ny, 9 * u, 0, TAU);
    g.fillStyle = '#0b0e13';
    g.fill();
    g.strokeStyle = 'rgba(255,90,20,0.9)';
    g.lineWidth = 1.5 * u;
    g.stroke();
    g.fillStyle = '#ece4d6';
    g.font = `700 ${11 * u}px "Barlow Condensed", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', nx, ny + 0.5 * u);
    g.restore();
  }
}
