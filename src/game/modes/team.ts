import * as THREE from 'three';
import type { Kart } from '../kart';
import type { GameMode, ModeContext } from './types';
import { KartMarker, MAX_TEAM_SIZE, TEAMS, TagTinter, assignTeams, clearTeams, findBases, formationSpots, hot, isEnemy, rankByScore, spawnNear, teamOf, widget } from './common';

/** Shared bits for 2-team modes: markers under karts, name tag tint, team-side respawns. */
export abstract class TeamModeBase implements GameMode {
  abstract id: string;
  abstract name: string;
  abstract description: string;
  teams = 2;
  versus = true;
  maxPlayers = MAX_TEAM_SIZE * 2;
  defaultBots = MAX_TEAM_SIZE * 2 - 1;
  teamScore = [0, 0];
  /**
   * Online versus: the server owns the team score (set via setNetScore); local kills / captures don't count
   * it up, and the local player's own captures go out through onNetCapture.
   */
  netScored = false;
  /** online versus: the server's verdict (0 | 1, -1 = draw); undefined = decide from teamScore */
  netWinner?: number;
  /** online: a capture by a kart this client drives (the match decides who reports it) */
  onNetCapture?: (k: Kart) => void;
  protected markers = new Map<Kart, KartMarker>();
  protected tinter = new TagTinter();
  /** where each team respawns (null = anywhere) */
  protected teamHome: (THREE.Vector3 | null)[] = [null, null];

  setup(ctx: ModeContext) {
    this.teamScore = [0, 0];
    assignTeams(ctx.karts, ctx.player, 2);
    for (const k of ctx.karts) this.markers.set(k, new KartMarker(ctx.scene, TEAMS[teamOf(k)].color, k === ctx.player));
  }

  /** authoritative team score from the server (online versus) */
  setNetScore(s: readonly number[]) {
    this.teamScore = [s[0] ?? 0, s[1] ?? 0];
  }

  /** puts every kart on its own side at match start: a loose grid next to the base (fits 8 a side) */
  protected placeTeams(ctx: ModeContext) {
    for (let t = 0; t < 2; t++) {
      const home = this.teamHome[t];
      if (!home) continue;
      // by id, never by list order: online every player's game has ITSELF first in ctx.karts, so "the i-th kart
      // gets the i-th spot" gave every real player spot 0 of their side (a whole team stacked on one point)
      const side = ctx.karts.filter((k) => teamOf(k) === t).sort((a, b) => a.id - b.id);
      const spots = formationSpots(ctx.arena, home, side.length);
      side.forEach((k, i) => {
        const p = spots[i];
        const inv = k.invulnTime;
        k.spawn(p.x, p.z, Math.atan2(-p.x, -p.z)); // face the centre
        k.invulnTime = Math.max(inv, k.invulnTime);
        k.applyVisuals();
      });
    }
  }

  update(dt: number, ctx: ModeContext) {
    // online: a kart that left the match takes its ring with it (no ghost marker where it was)
    if (this.markers.size > ctx.karts.length) {
      for (const [k, m] of this.markers) {
        if (ctx.karts.includes(k)) continue;
        m.dispose(ctx.scene);
        this.markers.delete(k);
      }
    }
    for (const k of ctx.karts) {
      let m = this.markers.get(k);
      if (!m) {
        // late joiner (online): the server's pick, else balance teams
        const preset = (k as Kart & { rosterTeam?: number }).rosterTeam;
        const n0 = ctx.karts.filter((o) => teamOf(o) === 0).length;
        const n1 = ctx.karts.filter((o) => teamOf(o) === 1).length;
        (k as Kart & { team?: number }).team = preset === 0 || preset === 1 ? preset : n0 <= n1 ? 0 : 1;
        m = new KartMarker(ctx.scene, TEAMS[teamOf(k)].color);
        this.markers.set(k, m);
      }
      m.update(dt, k);
    }
    this.tinter.update(dt, ctx.karts, (k) => this.kartColor(k));
  }

  isEnemy(a: Kart, b: Kart) {
    return isEnemy(a, b);
  }

  canDamage(attacker: Kart | null, victim: Kart) {
    return !attacker || attacker === victim || teamOf(attacker) !== teamOf(victim);
  }

  onRespawn(k: Kart, ctx: ModeContext) {
    const home = this.teamHome[teamOf(k)];
    if (home) spawnNear(k, ctx.arena, home, ctx.karts);
  }

  kartColor(k: Kart) {
    const t = teamOf(k);
    return t >= 0 ? TEAMS[t].color : null;
  }

  rank(karts: Kart[]) {
    // winning team first, then by personal score (a draw / no verdict: personal score only)
    if (this.netWinner === -1) return rankByScore(karts);
    const win = this.netWinner ?? (this.teamScore[0] > this.teamScore[1] ? 0 : this.teamScore[1] > this.teamScore[0] ? 1 : -1);
    if (win < 0) return rankByScore(karts);
    return rankByScore(karts).sort((a, b) => Number(teamOf(b) === win) - Number(teamOf(a) === win));
  }

  status() {
    return `${TEAMS[0].name} ${this.teamScore[0]} — ${this.teamScore[1]} ${TEAMS[1].name}`;
  }

  dispose(ctx: ModeContext) {
    for (const m of this.markers.values()) m.dispose(ctx.scene);
    this.markers.clear();
    this.tinter.reset();
    clearTeams(ctx.karts);
  }
}

/** Builds the top-centre team score widget (shared by Team Battle and Capture the Core). */
export function teamWidget(ctx: ModeContext, cls: string, label: string) {
  const me = teamOf(ctx.player);
  const el = widget(
    ctx,
    `md-teams ${cls}`,
    `<div class="side blaze ${me === 0 ? 'mine' : ''}"><span class="nm">${TEAMS[0].name}</span><span class="sc">0</span><span class="st"></span></div>
     <div class="mid">${label}</div>
     <div class="side ion ${me === 1 ? 'mine' : ''}"><span class="sc">0</span><span class="nm">${TEAMS[1].name}</span><span class="st"></span></div>
     <div class="bar"><i class="b"></i><i class="i"></i></div>`,
  );
  const sc = el.querySelectorAll<HTMLElement>('.sc');
  const st = el.querySelectorAll<HTMLElement>('.st');
  const bars = el.querySelectorAll<HTMLElement>('.bar i');
  const last = [-1, -1];
  return {
    el,
    set(scores: number[], target: number, states?: [string, string]) {
      for (let t = 0; t < 2; t++) {
        if (scores[t] !== last[t]) {
          sc[t].textContent = String(scores[t]);
          if (last[t] >= 0) {
            sc[t].classList.remove('bump');
            void sc[t].offsetWidth;
            sc[t].classList.add('bump');
          }
          last[t] = scores[t];
        }
        bars[t].style.width = `${Math.min(50, (scores[t] / Math.max(1, target)) * 50)}%`;
        if (states && st[t].innerHTML !== states[t]) st[t].innerHTML = states[t];
      }
    },
  };
}

const CONVOY_R = 8;
const CONVOY_HEAL = 4; // hp/s while linked

/**
 * Team Battle: Blaze vs Ion, no friendly fire, team score = team eliminations.
 * Twist, CONVOY: teammates driving within 8 m are linked by a glowing tether and both repair 4 HP/s,
 * so formation driving is rewarded and lone wolves are easy prey.
 */
export class TeamBattle extends TeamModeBase {
  id = 'team';
  name = 'Team Battle';
  description = 'Blaze vs Ion. Drive close to a teammate to link a repair tether. First team to 25 eliminations.';
  target = 25;
  stats = { convoyHeal: 0 };
  private tethers: THREE.Mesh[] = [];
  private tetherGeo = new THREE.PlaneGeometry(1, 0.16).rotateX(-Math.PI / 2);
  private tetherMats: THREE.MeshBasicMaterial[] = [];
  private hud: ReturnType<typeof teamWidget> | null = null;
  private ended = false;

  setup(ctx: ModeContext) {
    super.setup(ctx);
    this.teamHome = findBases(ctx.arena);
    this.placeTeams(ctx);
    this.ended = false;
    this.stats = { convoyHeal: 0 };
    this.hud = teamWidget(ctx, 'md-team', `FIRST TO ${this.target}`);
    this.tetherMats = TEAMS.map((t) => new THREE.MeshBasicMaterial({ color: hot(t.color, 1.4), transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
  }

  private convoy(dt: number, ctx: ModeContext) {
    let n = 0;
    const done = new Set<Kart>();
    for (const a of ctx.karts) {
      if (!a.alive || done.has(a)) continue;
      let best: Kart | null = null;
      let bd = CONVOY_R * CONVOY_R;
      for (const b of ctx.karts) {
        if (b === a || !b.alive || teamOf(b) !== teamOf(a)) continue;
        const d = b.pos.distanceToSquared(a.pos);
        if (d < bd) {
          bd = d;
          best = b;
        }
      }
      if (!best) continue;
      done.add(a).add(best);
      for (const k of [a, best]) {
        if (k.hp < 100) {
          const h = Math.min(100 - k.hp, CONVOY_HEAL * dt);
          k.hp += h;
          this.stats.convoyHeal += h;
        }
      }
      let m = this.tethers[n];
      if (!m) {
        m = new THREE.Mesh(this.tetherGeo, this.tetherMats[0]);
        m.renderOrder = 3;
        ctx.scene.add(m);
        this.tethers.push(m);
      }
      m.material = this.tetherMats[teamOf(a)];
      const dx = best.pos.x - a.pos.x, dz = best.pos.z - a.pos.z;
      m.position.set((a.pos.x + best.pos.x) / 2, 0.06, (a.pos.z + best.pos.z) / 2);
      m.rotation.y = -Math.atan2(dz, dx);
      m.scale.set(Math.hypot(dx, dz), 1, 1);
      m.visible = true;
      n++;
    }
    for (let i = n; i < this.tethers.length; i++) this.tethers[i].visible = false;
    for (const mt of this.tetherMats) mt.opacity = 0.55 + 0.25 * Math.sin(performance.now() * 0.008);
  }

  onKill(killer: Kart | null, victim: Kart, _w: unknown, ctx: ModeContext) {
    if (this.netScored) return; // server counts team eliminations
    if (killer && killer !== victim && teamOf(killer) !== teamOf(victim)) {
      this.teamScore[teamOf(killer)]++;
      if (teamOf(killer) === teamOf(ctx.player) && killer !== ctx.player) ctx.sound('kill_confirm');
    } else if (!killer) {
      // environmental / self elimination: point to the other side
      this.teamScore[1 - teamOf(victim)]++;
    }
  }

  update(dt: number, ctx: ModeContext) {
    super.update(dt, ctx);
    this.convoy(dt, ctx);
    this.hud?.set(this.teamScore, this.target);
    if (!this.ended) {
      const w = this.teamScore.findIndex((s) => s >= this.target);
      if (w >= 0) {
        this.ended = true;
        ctx.toast(`${TEAMS[w].name} WINS`, { color: TEAMS[w].color });
        ctx.end();
      }
    }
  }

  dispose(ctx: ModeContext) {
    this.hud?.el.remove();
    this.hud = null;
    for (const m of this.tethers) ctx.scene.remove(m);
    this.tethers = [];
    this.tetherMats.forEach((m) => m.dispose());
    super.dispose(ctx);
  }
}
