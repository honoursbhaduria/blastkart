import * as THREE from 'three';
import type { Kart } from '../kart';
import type { ItemId } from '../items';
import type { ModeContext } from './types';
import type { CoreEvent, CoreState } from '../../net/protocol';
import { TEAMS, beamMaterial, findBases, hot, pointFree, softDisc, teamOf } from './common';
import { TeamModeBase, teamWidget } from './team';

const GRAB_R = 2.4;
const CAPTURE_R = 3.6;
const RETURN_TIME = 10;

interface Core {
  team: number;
  base: THREE.Vector3;
  state: 'home' | 'carried' | 'dropped';
  carrier: Kart | null;
  pos: THREE.Vector3;
  dropT: number;
  mesh: THREE.Group;
  orb: THREE.Mesh;
  shell: THREE.Mesh;
  beam: THREE.Mesh;
  beamMat: THREE.ShaderMaterial;
  light: THREE.PointLight;
  pad: THREE.Group;
  padRing: THREE.MeshBasicMaterial;
  timerRing: THREE.Mesh;
}

/**
 * Capture the Core: steal the enemy core from its pedestal and bring it home while yours is safe.
 * Twist, HANDOFF: the carrier can bump a teammate to hand the core over (1.5 s cooldown, no instant
 * hand-back), so a convoy can relay the core through a fight like a baton.
 */
export class CaptureCore extends TeamModeBase {
  id = 'flag';
  name = 'Capture the Core';
  description = 'Steal the enemy core and bring it home while yours is safe. Bump a teammate to hand it off. First to 3.';
  target = 3;
  cores: Core[] = [];
  stats = { grabs: 0, captures: 0, drops: 0, returns: 0, handoffs: 0 };
  private handT = 0;
  private handFrom: Kart | null = null;
  /** MAGPIE: a kart that just had a core yanked off can't snatch it straight back */
  private noGrab = new Map<Kart, number>();
  private prevKnock: ModeContext['weapons']['onKnockLoose'];

  /**
   * Online: the SERVER owns the cores (who holds them, where they lie, when they go home). Every player's game used
   * to decide all of that itself from the other karts' delayed positions; with real players in every seat the
   * screens disagreed most of the match. With this set, the game only ASKS for what its own karts do (`mine`: the
   * player, and the bots this client drives) and shows whatever the server says (applyNetCores / netCaptured).
   */
  netCore: { mine(k: Kart): boolean; send(k: Kart, e: CoreEvent): void } | null = null;
  private ctxRef: ModeContext | null = null;
  private asked = new Map<string, number>();

  private hud: ReturnType<typeof teamWidget> | null = null;
  private carryEl: HTMLElement | null = null;
  private time = 0;
  private endT = -1;
  private geo: THREE.BufferGeometry[] = [];

  setup(ctx: ModeContext) {
    super.setup(ctx);
    this.ctxRef = ctx;
    this.asked.clear();
    this.stats = { grabs: 0, captures: 0, drops: 0, returns: 0, handoffs: 0 };
    this.handT = 0;
    this.endT = -1;
    this.noGrab.clear();
    // MAGPIE claw yanks a carried core loose, toward the thief (who is on the core's own team, so they can return it)
    this.prevKnock = ctx.weapons.onKnockLoose;
    ctx.weapons.onKnockLoose = (a, v) => {
      this.prevKnock?.(a, v);
      for (const c of this.cores) {
        if (c.state !== 'carried' || c.carrier !== v) continue;
        const dx = a.pos.x - v.pos.x;
        const dz = a.pos.z - v.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        const pull = Math.min(4, d * 0.5);
        const at = new THREE.Vector3(v.pos.x + (dx / d) * pull, 0, v.pos.z + (dz / d) * pull);
        if (this.netCore) {
          // online: the yanked kart's own game reports it; everyone (this game too) drops it on the server's word
          if (this.netCore.mine(v)) {
            this.netCore.send(v, { type: 'core', a: 'drop', core: c.team, x: at.x, z: at.z });
            this.noGrab.set(v, this.time + 1.5);
          }
          continue;
        }
        this.drop(c, at, ctx);
        this.noGrab.set(v, this.time + 1.5);
        ctx.sound('reel_hit', v.pos);
        if (v === ctx.player) ctx.toast('CORE YANKED LOOSE!');
        else if (a === ctx.player) ctx.toast('CORE KNOCKED LOOSE');
        else if (c.team === teamOf(ctx.player)) ctx.toast('CORE DROPPED — RETURN IT!');
      }
    };
    const bases = findBases(ctx.arena);
    this.teamHome = bases;
    this.cores = bases.map((b, t) => this.buildCore(ctx, t, b));
    this.placeTeams(ctx);
    this.hud = teamWidget(ctx, 'md-flag', `FIRST TO ${this.target}`);
    this.carryEl = document.createElement('div');
    this.carryEl.className = 'md-w md-carry';
    this.carryEl.innerHTML = `<div class="band">CORE SECURED<small>Bring it to your pedestal</small></div>`;
    ctx.hudLayer.appendChild(this.carryEl);
  }

  private buildCore(ctx: ModeContext, team: number, base: THREE.Vector3): Core {
    const col = TEAMS[team].color;
    const pad = new THREE.Group();
    pad.position.copy(base);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2a2f37, metalness: 0.85, roughness: 0.32 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x16191e, metalness: 0.6, roughness: 0.55 });
    const g1 = new THREE.CylinderGeometry(2.6, 3.0, 0.32, 6);
    const g2 = new THREE.CylinderGeometry(1.05, 1.35, 0.9, 6);
    const g3 = new THREE.CylinderGeometry(1.15, 1.15, 0.07, 6);
    const g4 = new THREE.RingGeometry(CAPTURE_R - 0.18, CAPTURE_R, 6, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 6);
    const g5 = new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2);
    this.geo.push(g1, g2, g3, g4, g5);
    const plinth = new THREE.Mesh(g1, dark);
    plinth.position.y = 0.16;
    plinth.receiveShadow = plinth.castShadow = true;
    const column = new THREE.Mesh(g2, metal);
    column.position.y = 0.75;
    column.castShadow = true;
    const padRing = new THREE.MeshBasicMaterial({ color: hot(col, 1.6), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const lip = new THREE.Mesh(g3, padRing);
    lip.position.y = 1.22;
    const zone = new THREE.Mesh(g4, padRing);
    zone.position.y = 0.05;
    const glow = new THREE.Mesh(g5, new THREE.MeshBasicMaterial({ color: hot(col, 0.45), map: softDisc(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.y = 0.04;
    pad.add(plinth, column, lip, zone, glow);
    ctx.scene.add(pad);

    const mesh = new THREE.Group();
    const orbGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const shellGeo = new THREE.IcosahedronGeometry(0.85, 0);
    this.geo.push(orbGeo, shellGeo);
    const orb = new THREE.Mesh(
      orbGeo,
      new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.2, metalness: 0.2, roughness: 0.25, flatShading: true }),
    );
    const shell = new THREE.Mesh(
      shellGeo,
      new THREE.MeshBasicMaterial({ color: hot(col, 1.2), wireframe: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    const light = new THREE.PointLight(col, 4, 6, 2);
    mesh.add(orb, shell, light);
    ctx.scene.add(mesh);

    const beamMat = beamMaterial(col, 1.0);
    const bg = new THREE.CylinderGeometry(0.7, 1.0, 26, 24, 1, true).translate(0, 13, 0);
    this.geo.push(bg);
    const beam = new THREE.Mesh(bg, beamMat);
    beam.renderOrder = 15;
    ctx.scene.add(beam);

    const tg = new THREE.RingGeometry(1.3, 1.5, 48, 1, 0, Math.PI * 2).rotateX(-Math.PI / 2);
    this.geo.push(tg);
    const timerRing = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: hot(col, 1.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    timerRing.visible = false;
    ctx.scene.add(timerRing);

    return {
      team, base: base.clone(), state: 'home', carrier: null, pos: base.clone(), dropT: 0,
      mesh, orb, shell, beam, beamMat, light, pad, padRing, timerRing,
    };
  }

  private enemyCore(team: number) {
    return this.cores[1 - team];
  }

  private goHome(c: Core, ctx: ModeContext, sound = true) {
    c.state = 'home';
    c.carrier = null;
    c.pos.copy(c.base);
    if (sound) {
      ctx.sound('respawn', c.base);
      ctx.fx.pickupSparkle(new THREE.Vector3(c.base.x, 1.8, c.base.z), TEAMS[c.team].color);
    }
  }

  private grab(c: Core, k: Kart, ctx: ModeContext) {
    this.stats.grabs++;
    c.state = 'carried';
    c.carrier = k;
    ctx.sound('shield_up', k === ctx.player ? undefined : k.pos);
    ctx.fx.pickupSparkle(new THREE.Vector3(k.pos.x, 1.6, k.pos.z), TEAMS[c.team].color);
    const mine = teamOf(ctx.player);
    if (k === ctx.player) ctx.toast('YOU HAVE THE CORE!');
    else if (c.team === mine) ctx.toast('YOUR CORE WAS TAKEN!');
    else if (teamOf(k) === mine) ctx.toast(`${k.name.toUpperCase()} HAS THE ${TEAMS[c.team].name} CORE`, { color: TEAMS[mine].color });
  }

  private drop(c: Core, at: THREE.Vector3, ctx: ModeContext) {
    this.stats.drops++;
    c.state = 'dropped';
    c.carrier = null;
    c.dropT = RETURN_TIME;
    // keep it reachable: nudge out of obstacles
    let x = at.x, z = at.z;
    for (let i = 0; i < 12 && !pointFree(ctx.arena, x, z, 1.2); i++) {
      x *= 0.92;
      z *= 0.92;
    }
    c.pos.set(x, 0, z);
    ctx.fx.ring(new THREE.Vector3(x, 0, z), 0.3, 3, 0.4, TEAMS[c.team].color, 2.5);
  }

  update(dt: number, ctx: ModeContext) {
    super.update(dt, ctx);
    this.time += dt;
    this.handT -= dt;
    const mine = teamOf(ctx.player);

    for (const c of this.cores) {
      if (this.endT >= 0) break; // match decided: freeze the cores
      const owner = c.team;
      if (c.state === 'home' || c.state === 'dropped') {
        for (const k of ctx.karts) {
          if (!k.alive || (this.noGrab.get(k) ?? -1) > this.time) continue;
          if (Math.hypot(k.pos.x - c.pos.x, k.pos.z - c.pos.z) > GRAB_R) continue;
          if (this.netCore) {
            // online: only my own karts ask; the server decides and tells every screen the same thing
            if (!this.netCore.mine(k)) continue;
            if (teamOf(k) !== owner) this.ask(k, c, 'grab');
            else if (c.state === 'dropped') this.ask(k, c, 'return');
            continue;
          }
          if (teamOf(k) !== owner) {
            this.grab(c, k, ctx);
            break;
          } else if (c.state === 'dropped') {
            this.stats.returns++;
            if (owner === mine) ctx.toast(k === ctx.player ? 'CORE RETURNED' : 'YOUR CORE IS HOME');
            this.goHome(c, ctx);
            break;
          }
        }
        if (c.state === 'dropped') {
          c.dropT -= dt;
          // (online the server times the return; this is only the countdown on screen)
          if (c.dropT <= 0 && !this.netCore) {
            this.stats.returns++;
            this.goHome(c, ctx);
          }
        }
      }
      // carrier went down without a local kill callback (online remote kart): drop it where it died
      if (c.state === 'carried' && c.carrier && !c.carrier.alive && !this.netCore) {
        this.drop(c, c.carrier.pos.clone(), ctx);
        continue;
      }
      if (c.state === 'carried' && c.carrier && this.handT <= 0 && (!this.netCore || this.netCore.mine(c.carrier))) {
        // handoff: bump a teammate to pass the core along
        const k = c.carrier;
        for (const o of ctx.karts) {
          if (o === k || !o.alive || teamOf(o) !== teamOf(k) || (o === this.handFrom && this.handT > -2)) continue;
          if (Math.hypot(o.pos.x - k.pos.x, o.pos.z - k.pos.z) < GRAB_R) {
            if (this.netCore) {
              // online: my carrier asks to pass it on; the hand-off happens when the server says so
              this.ask(k, c, 'hand', o);
              this.handT = 1.5;
              this.handFrom = k;
              break;
            }
            c.carrier = o;
            this.handT = 1.5;
            this.handFrom = k;
            this.stats.handoffs++;
            const mid = new THREE.Vector3((o.pos.x + k.pos.x) / 2, 1.2, (o.pos.z + k.pos.z) / 2);
            ctx.fx.pickupSparkle(mid, TEAMS[teamOf(o)].color);
            ctx.sound('shield_up', o === ctx.player ? undefined : mid);
            if (o === ctx.player) ctx.toast('HANDOFF — YOU HAVE THE CORE!');
            else if (k === ctx.player) ctx.toast(`HANDED TO ${o.name.toUpperCase()}`);
            break;
          }
        }
      }
      if (c.state === 'carried' && c.carrier) {
        const k = c.carrier;
        c.pos.copy(k.pos);
        const myCore = this.cores[teamOf(k)];
        if (myCore.state === 'home' && Math.hypot(k.pos.x - myCore.base.x, k.pos.z - myCore.base.z) < CAPTURE_R) {
          if (!this.netCore) this.capture(c, k, ctx);
          else if (this.netCore.mine(k) && this.time - (this.asked.get(`cap:${k.id}`) ?? -9) > 0.5) {
            // online: report it; the score, the effects and the core going home follow from the server
            this.asked.set(`cap:${k.id}`, this.time);
            this.onNetCapture?.(k);
          }
        }
      }
    }

    // visuals
    for (const c of this.cores) {
      const t = this.time;
      const carried = c.state === 'carried';
      const y = carried ? 2.45 : c.state === 'home' ? 2.0 : 0.95;
      c.mesh.position.set(c.pos.x, y + Math.sin(t * 2.2 + c.team) * 0.12, c.pos.z);
      c.orb.rotation.set(t * 0.7, t * 1.1, 0);
      c.shell.rotation.set(-t * 0.4, -t * 0.8, t * 0.3);
      c.mesh.scale.setScalar(carried ? 0.75 : 1);
      c.beam.position.set(c.pos.x, 0, c.pos.z);
      c.beam.scale.set(carried ? 0.6 : 1, carried ? 0.55 : 1, carried ? 0.6 : 1);
      c.beamMat.uniforms.uTime.value = t;
      c.beamMat.uniforms.uAlpha.value = c.state === 'dropped' ? 0.6 + 0.4 * Math.sin(t * 8) : 1;
      // pedestal dims while its core is away
      c.padRing.color.copy(hot(TEAMS[c.team].color, c.state === 'home' ? 1.6 : 0.5 + 0.4 * (0.5 + 0.5 * Math.sin(t * 5))));
      c.light.intensity = carried ? 2.5 : 4;
      c.timerRing.visible = c.state === 'dropped';
      if (c.state === 'dropped') {
        c.timerRing.position.set(c.pos.x, 0.06, c.pos.z);
        const f = Math.max(0.001, c.dropT / RETURN_TIME);
        c.timerRing.scale.setScalar(0.6 + f * 0.6);
      }
    }

    // HUD
    const state = (c: Core) =>
      c.state === 'home' ? `<em class="home">HOME</em>` : c.state === 'carried' ? `<em class="taken">TAKEN</em>` : `<em class="drop">DROPPED ${Math.ceil(c.dropT)}</em>`;
    this.hud?.set(this.teamScore, this.target, [state(this.cores[0]), state(this.cores[1])]);
    const carrying = this.cores.some((c) => c.carrier === ctx.player);
    if (this.carryEl) {
      this.carryEl.classList.toggle('on', carrying);
      this.carryEl.classList.toggle('blocked', carrying && this.cores[mine]?.state !== 'home');
      if (carrying) {
        const sm = this.carryEl.querySelector('small')!;
        const txt = this.cores[mine].state === 'home' ? 'Bring it to your pedestal' : 'Your core is gone — recover it to score';
        if (sm.textContent !== txt) sm.textContent = txt;
      }
    }

    if (this.endT >= 0) {
      this.endT -= dt;
      if (this.endT < 0) {
        this.endT = 1e9;
        ctx.end();
      }
    }
  }

  /** online: ask the server for an action of one of my karts on core `c` (a few times a second at most) */
  private ask(k: Kart, c: Core, a: 'grab' | 'return' | 'hand', to?: Kart) {
    const key = `${a}:${k.id}:${c.team}`;
    if (this.time - (this.asked.get(key) ?? -9) < 0.3) return;
    this.asked.set(key, this.time);
    this.netCore?.send(k, a === 'hand' ? { type: 'core', a, core: c.team, to: to!.id } : { type: 'core', a, core: c.team });
  }

  /** Online: the server's word on the cores. Everything that changed plays its effect here, the same on every screen. */
  applyNetCores(list: readonly CoreState[]) {
    const ctx = this.ctxRef;
    if (!ctx || !this.cores.length) return;
    const mine = teamOf(ctx.player);
    for (const s of list) {
      const c = this.cores[s.team];
      if (!c) continue;
      const was = c.state;
      if (s.state === 'carried') {
        const k = ctx.karts.find((o) => o.id === s.carrier) ?? null;
        if (!k) {
          // a kart this game has not built yet (just joined): keep the core where the server has it
          c.state = 'carried';
          c.carrier = null;
          c.pos.set(s.x, 0, s.z);
        } else if (was !== 'carried' || !c.carrier) this.grab(c, k, ctx);
        else if (c.carrier !== k) {
          const from = c.carrier;
          c.carrier = k;
          this.stats.handoffs++;
          const mid = new THREE.Vector3((k.pos.x + from.pos.x) / 2, 1.2, (k.pos.z + from.pos.z) / 2);
          ctx.fx.pickupSparkle(mid, TEAMS[teamOf(k)].color);
          ctx.sound('shield_up', k === ctx.player ? undefined : mid);
          if (k === ctx.player) ctx.toast('HANDOFF — YOU HAVE THE CORE!');
          else if (from === ctx.player) ctx.toast(`HANDED TO ${k.name.toUpperCase()}`);
        }
      } else if (s.state === 'dropped') {
        if (was !== 'dropped' || Math.hypot(c.pos.x - s.x, c.pos.z - s.z) > 3) {
          this.drop(c, new THREE.Vector3(s.x, 0, s.z), ctx);
          if (c.team === mine) ctx.toast('CORE DROPPED — RETURN IT!');
        }
        c.dropT = s.left;
      } else if (was !== 'home') {
        if (was === 'dropped') {
          this.stats.returns++;
          if (c.team === mine) ctx.toast('YOUR CORE IS HOME');
        }
        this.goHome(c, ctx, was === 'dropped');
      }
    }
  }

  /** Online: the server accepted a capture by `k` (the core itself goes home with the next applyNetCores). */
  netCaptured(k: Kart | null, team: number) {
    const ctx = this.ctxRef;
    if (!ctx || !this.cores[team]) return;
    this.stats.captures++;
    this.captureFx(team, k, ctx);
  }

  private captureFx(team: number, k: Kart | null, ctx: ModeContext) {
    const p = new THREE.Vector3(this.cores[team].base.x, 1, this.cores[team].base.z);
    ctx.fx.shockwave(p, 9, TEAMS[team].color);
    ctx.fx.pickupSparkle(p, TEAMS[team].color);
    ctx.sound(team === teamOf(ctx.player) ? 'kill_confirm' : 'explosion', p);
    ctx.toast(k === ctx.player ? 'CORE CAPTURED!' : `${TEAMS[team].name} CAPTURED${k ? ` — ${k.name.toUpperCase()}` : ''}`, { color: TEAMS[team].color });
  }

  private capture(c: Core, k: Kart, ctx: ModeContext) {
    const team = teamOf(k);
    this.stats.captures++;
    if (this.netScored) {
      // online: the carrier's own client reports it; the server's score update follows
      this.onNetCapture?.(k); // the player's own client (or the room host, for a bot) reports it
    } else {
      this.teamScore[team]++;
      k.score += 3;
    }
    this.captureFx(team, k, ctx);
    this.goHome(c, ctx, false);
    if (!this.netScored && this.teamScore[team] >= this.target && this.endT < 0) {
      ctx.toast(`${TEAMS[team].name} WINS`, { color: TEAMS[team].color });
      this.endT = 2;
    }
  }

  onKill(killer: Kart | null, victim: Kart, w: ItemId | 'wall', ctx: ModeContext) {
    void killer;
    void w;
    if (this.netCore) return; // online: the server drops a knocked-out carrier's core and tells everyone
    for (const c of this.cores) {
      if (c.carrier === victim) {
        this.drop(c, victim.pos.clone(), ctx);
        if (c.team === teamOf(ctx.player)) ctx.toast('CORE DROPPED — RETURN IT!');
      }
    }
  }

  botHint(k: Kart, _ctx: ModeContext) {
    const team = teamOf(k);
    if (team < 0) return null;
    const mineCore = this.cores[team];
    const theirs = this.enemyCore(team);
    const g = (v: THREE.Vector3) => ({ goal: v.clone() });
    // carrying: run home
    if (theirs.carrier === k) return g(mineCore.base);
    const attacker = k.id % 2 === 0;
    // our core is out there: recover / hunt the thief
    if (mineCore.state === 'dropped') {
      if (Math.hypot(k.pos.x - mineCore.pos.x, k.pos.z - mineCore.pos.z) < 40 || !attacker) return g(mineCore.pos);
    }
    if (mineCore.state === 'carried' && mineCore.carrier) {
      const thief = mineCore.carrier;
      if (k.item) return { targets: [thief] };
      if (!attacker) return { goal: thief.pos.clone(), targets: [thief] };
    }
    if (attacker && theirs.state !== 'carried') return g(theirs.pos);
    if (attacker && theirs.carrier) {
      // escort: stay near our carrier, fight whatever is around
      return Math.hypot(k.pos.x - theirs.carrier.pos.x, k.pos.z - theirs.carrier.pos.z) > 18 ? g(theirs.carrier.pos) : null;
    }
    return null; // defenders play normally (crates + hunting)
  }

  dispose(ctx: ModeContext) {
    ctx.weapons.onKnockLoose = this.prevKnock;
    this.noGrab.clear();
    for (const c of this.cores) {
      ctx.scene.remove(c.mesh, c.beam, c.pad, c.timerRing);
      c.beamMat.dispose();
    }
    for (const g of this.geo) g.dispose();
    this.geo = [];
    this.cores = [];
    this.hud?.el.remove();
    this.carryEl?.remove();
    super.dispose(ctx);
  }
}
