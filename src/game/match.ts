import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { DEFAULT_BLOOM, type Look } from './render';
import { gfx, slimTexturesForLow } from '../gfx';
import { ChaseCamera, cameraTuning } from './camera';
import { Flyover } from './flyover';
import { findBases, setTeam } from './modes/common';
import { Kart, type KartLook } from './kart';
import { BODIES, RIM_COLORS } from './cosmetics';
import { FX } from './fx';
import { KartFeel } from './feel';
import { WreckSystem } from './wreck';
import { WeaponSystem } from './weapons';
import { BotBrain, type BotWorld } from './bot';
import type { MapDef } from './maps';
import type { Arena } from './arena';
import { ICONS, ITEMS, sanitizeItemPool, type ItemId } from './items';
import { setTouchFireItem, touchInputHeld, uiWords } from '../ui/touch';
import type { GameAudio, SfxName } from '../audio/audio';
import { Hud } from '../ui/hud';
import { MEDALS, streakTier } from '../ui/deathcam';
import type { PauseInfo } from '../ui/pause';
import { kartColor } from '../ui/dom';
import { drivingKeyHeld, readControls, type Controls } from '../input';
import { HELMETS, PAINTS, type Settings, lookFromSettings } from '../settings';
import type { NetClient, RemoteKartSync } from '../net/client';
import { driveRemotes, remoteDown } from '../net/remoteLife';
import { netSpawnSlot } from '../net/spawn';
import type { CoreEvent, CoreState, ScoreRow } from '../net/protocol';
import { getMode, ModeRunner, teamOf } from './modes';
import { VictoryShow } from './victory';
import { ChargeMeter, DamageNumbers, HitMarker, ItemRoulette, LockReticle, ThreatIndicator } from './weaponHud';
import { FINISHES, HELMET_DESIGNS, LIVERIES, RIMS, SUITS, VISORS, activeItems } from './cosmetics';
import type { ModeContext } from './modes/types';
import { PingHud } from '../ui/pingHud';

/** how long a mid-match drop keeps trying to take its seat back: inside the server's 15 s seat hold (SEAT_GRACE_MS) */
const REJOIN_WINDOW_MS = 14000;

const BOT_NAMES = [
  'Vortex', 'Rook', 'Kestrel', 'Blitz', 'Nova', 'Havoc', 'Sable', 'Torque', 'Jinx', 'Ronin', 'Piston', 'Mako',
  'Cinder', 'Wraith', 'Gauge', 'Ember',
];

const NO_INPUT: Controls = { throttle: 0, steer: 0, drift: false, fire: false };

const hdrCache = new Map<string, Promise<THREE.Texture>>();
/**
 * Glare fix: the sky HDR carries the real sun (~60 000 in linear) and a bright halo. Seen as background
 * it blew the bloom out into a white flare; baked into the environment it put a second, razor-hot sun
 * highlight on every glossy surface (the directional light already supplies the sun). Soft-clamp texels
 * above KNEE so they roll off toward CEIL, keeping hue; the plain sky (< 2) is untouched.
 */
function tameHdr(t: THREE.DataTexture, KNEE = 1.6, CEIL = 3.2) {
  const d = t.image.data as Uint16Array | Float32Array | null;
  if (!d) return;
  const half = d instanceof Uint16Array;
  const get = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(d[i]) : d[i]);
  const set = (i: number, v: number) => (d[i] = half ? THREE.DataUtils.toHalfFloat(v) : v);
  for (let i = 0; i < d.length; i += 4) {
    const r = get(i);
    const g = get(i + 1);
    const b = get(i + 2);
    const m = Math.max(r, g, b);
    if (m <= KNEE) continue;
    // half-float sun texels can be +Infinity (or NaN): Inf/Inf = NaN rendered as a BLACK disc in the sky.
    // Non-finite texels become the clamp ceiling in white instead.
    if (!Number.isFinite(m) || !Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      set(i, CEIL);
      set(i + 1, CEIL);
      set(i + 2, CEIL);
      continue;
    }
    const x = m - KNEE;
    const k = (KNEE + x / (1 + x / (CEIL - KNEE))) / m;
    set(i, r * k);
    set(i + 1, g * k);
    set(i + 2, b * k);
  }
  t.needsUpdate = true;
}

function loadHdr(url: string) {
  let p = hdrCache.get(url);
  if (!p) {
    p = new HDRLoader().loadAsync(url).then((t) => {
      t.mapping = THREE.EquirectangularReflectionMapping;
      tameHdr(t);
      return t;
    });
    hdrCache.set(url, p);
  }
  return p;
}

const FIRE_SFX: Record<ItemId, SfxName> = {
  rocket: 'rocket_launch',
  blaster: 'blaster',
  mine: 'mine_drop',
  pulse: 'pulse',
  shield: 'shield_up',
  nitro: 'nitro',
  harpoon: 'harpoon',
  slick: 'slick_drop',
  lance: 'lance',
  mortar: 'mortar',
  ram: 'ram_on',
  carom: 'carom',
  drone: 'drone_launch',
  emp: 'emp_charge',
  magnet: 'magnet',
};

export type MatchPhase = 'countdown' | 'playing' | 'ended';

export interface MatchOptions {
  look: Look;
  audio: GameAudio;
  settings: Settings;
  map: MapDef;
  ui: HTMLElement;
  /** versus: a Team Battle / Capture the Core room (mode, teams and team score come from the server) */
  online?: { net: NetClient; sync: RemoteKartSync; versus?: boolean };
  /** bot line-up from the team lobby (names, paint, numbers, sides) */
  roster?: { team: 0 | 1; name: string; color: string; number?: number }[];
  /** arena already built by the caller (loading screen stages); built here when omitted */
  arena?: Arena;
  onEnd(match: Match): void;
}

/** One running match: world, karts, bots, weapons, HUD, camera, audio wiring. */
export class Match {
  scene = new THREE.Scene();
  chase: ChaseCamera;
  arena: Arena;
  fx: FX;
  /** skid marks, drift sparks, scorch decals, scrape sparks */
  feel: KartFeel;
  weapons: WeaponSystem;
  karts: Kart[] = [];
  player: Kart;
  brains: BotBrain[] = [];
  hud: Hud;
  runner!: ModeRunner;
  private whud!: {
    layer: HTMLElement;
    roulette: ItemRoulette;
    reticle: LockReticle;
    threat: ThreatIndicator;
    dmg: DamageNumbers;
    marker: HitMarker;
    charge: ChargeMeter;
  };
  hudLayer!: HTMLElement;
  phase: MatchPhase = 'countdown';
  timeLeft: number;
  paused = false;
  /** test hook: overrides keyboard */
  override: Controls | null = null;
  /** running victory animation (sim frozen while set; local visuals only) */
  victory: VictoryShow | null = null;
  /** resolves once the sky HDR is applied (or at once for maps without one); the loading screen waits on it */
  envReady: Promise<void> = Promise.resolve();
  /** UI hook: the player just knocked someone out (KO banner etc.); fires at the start of the KO slow-mo */
  onKO?: (victim: Kart, weapon: ItemId | 'wall', streak: number) => void;

  private sun: THREE.DirectionalLight;
  /** direction toward the sun, scaled to a fixed shadow-casting distance */
  private sunDir = new THREE.Vector3();
  private countdown = 3.999;
  private lastBeep = 4;
  /** match-start establishing shot, runs before the 3-2-1 (solo only; null once finished) */
  private flyover: Flyover | null = null;
  private overlay: HTMLElement;
  private hitStop = 0;
  /** real-time seconds of the kill-confirm slow-mo left (game runs at KO_TIME_SCALE) */
  private slowMo = 0;
  private heartT = 0;
  private fireMap = new Map<Kart, boolean>();
  private nearBuf: { id: number; pos: THREE.Vector3; speed: number; d: number }[] = [];
  private streak = 0;
  private streakTimer = 0;
  private blasterSfxCd = 0;
  private remotes = new Map<number, Kart>();
  /** online versus: every bot seat in the room by id; the room host drives them (brains), everyone else interpolates */
  private netBots = new Map<number, Kart>();
  private unsub: (() => void)[] = [];
  private time = 0;
  private botWorld: BotWorld;
  /** seconds the player has been pressing throttle without getting anywhere (wedged on geometry) */
  private stuckT = 0;
  /** who killed the player (the kill cam follows them after a beat on the wreck) */
  private deathKiller: Kart | null = null;
  /** burning husks + flying debris for every knock-out (local visuals) */
  private wreck!: WreckSystem;
  /** real seconds since the player's death (kill cam timeline); <0 while alive */
  private deathT = -1;
  /** the kill cam is showing the killer (camera orbit + slow world) */
  private killCam = false;
  /** last kart that took the player out (KO medal "Payback") */
  private nemesis: Kart | null = null;
  /** everyone who has knocked the player out this match (Revenge medal) */
  private killedBy = new Set<Kart>();
  /** knock-outs by anyone this match (First Blood) */
  private koTotal = 0;
  /** life streak the last victim had when it went down (Shutdown) */
  private victimStreak = 0;
  private deathsNoKO = 0;
  private lastKoT = -10;
  /** medals + streak callouts earned this match: id -> count (see medalList()) */
  readonly medals = new Map<string, number>();
  /** life streak per kart (kill feed tag); reset when that kart is knocked out */
  private lifeKOs = new Map<Kart, number>();
  /** online: players who left during this round (off the track, still on the scoreboard and the results) */
  departed: Kart[] = [];
  /** online: damage taken by karts this client is authoritative for, per attacker, not yet reported */
  /** `by`: sent by the attacker (hits on an away player), else by the victim */
  private dmgOut = new Map<string, { a: number; v: number; d: number; by?: number }>();
  private dmgFlushT = 0;
  /** online: a dropped socket is being rejoined (close events of failed tries are ours) */
  private rejoining = false;
  /** dispose() ran: async work must not touch this match any more */
  private gone = false;
  /** A hidden player stays hittable. The server owns HP until this tab resumes. */
  private away = false;
  /** applying a knock-out the server decided while I was away (not reported back) */
  private awayKO = false;
  /** closing / reloading the page: the last hits still go out */
  private onPageHide = () => this.flushDamage();
  private awayTimer = 0;
  private lastInput = performance.now();
  private markAway = () => {
    const net = this.o.online?.net;
    if (!net || this.over || this.away || this.phase !== 'playing') return;
    this.away = true;
    this.flushDamage();
    net.sendState(this.player, true, undefined, true);
    if (!document.hidden) this.hud.toast('AWAY · PRESS A CONTROL TO RETURN', { duration: 3000 });
  };
  private resumeInput = () => {
    if (document.hidden || this.over) return;
    this.lastInput = performance.now();
    if (!this.away) return;
    this.away = false;
    const p = this.player;
    if (p.alive) {
      p.invulnTime = Math.max(p.invulnTime, 2);
      p.vel.set(0, 0);
    }
    this.o.online?.net.sendState(p, true);
    this.hud.toast('BACK IN THE MATCH', { duration: 1100 });
  };
  private onVisibility = () => {
    clearTimeout(this.awayTimer);
    if (document.hidden) {
      this.flushDamage();
      this.awayTimer = window.setTimeout(() => { if (document.hidden) this.markAway(); }, 1500);
    } else this.resumeInput();
  };
  private get over() {
    return this.phase === 'ended' || this.gone;
  }
  /** elimination modes: kart picked with "next player" (overrides the mode's spectate target) */
  private specPick: Kart | null = null;
  private skipHeld = true;
  private modeLineT = 0;
  private modeLineTxt = '';
  private stuckFrom = new THREE.Vector3();
  /** online only: ping readout in the top-right corner */
  private pingHud: PingHud | null = null;

  constructor(readonly o: MatchOptions) {
    const { look, map, settings } = o;
    this.timeLeft = settings.duration;

    // --- environment
    const env = map.env;
    this.scene.background = new THREE.Color(env.background);
    this.scene.fog = new THREE.Fog(env.fog.color, env.fog.near, env.fog.far);
    look.renderer.toneMappingExposure = env.exposure;
    // bloom runs on linear HDR before tone mapping: sunlit surfaces reach ~2.5, so only real
    // emissives should cross the threshold (night maps: a lower one for their lamps). The player's
    // Glare / Bloom settings scale this inside render.ts.
    look.setBloom(env.bloom ?? (env.sun.intensity < 2 ? { ...DEFAULT_BLOOM, threshold: 1.6 } : DEFAULT_BLOOM));
    if (env.hdr) {
      this.envReady = loadHdr(env.hdr).then((t) => {
        this.scene.environment = t;
        this.scene.background = t;
        this.scene.environmentIntensity = env.envIntensity;
        this.scene.backgroundIntensity = 0.9;
      });
    }
    this.sunDir.set(...env.sun.dir).normalize().multiplyScalar(90);
    this.sun = new THREE.DirectionalLight(env.sun.color, env.sun.intensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -45;
    sc.right = sc.top = 45;
    sc.near = 1;
    sc.far = 200;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(env.hemi.sky, env.hemi.ground, env.hemi.intensity));

    // the loading screen may build the arena in its own task first (so the page can paint between stages)
    this.arena = o.arena ?? map.build(look.renderer);
    this.scene.add(this.arena.group);
    if (gfx().tier === 'low') slimTexturesForLow(this.arena.group);

    this.chase = new ChaseCamera(window.innerWidth / window.innerHeight);
    this.chase.prefs = cameraTuning(settings); // Settings > Camera: distance, FOV, shake
    this.chase.volumes = this.arena.camVolumes ?? [];
    look.setScene(this.scene, this.chase.camera);

    // --- systems
    this.fx = new FX(this.scene);
    this.feel = new KartFeel(this.scene, this.fx);
    this.wreck = new WreckSystem(this.scene, this.fx, this.feel);
    this.weapons = new WeaponSystem(this.scene, this.arena, this.fx, map.pickups);
    // crate pool: the room host's pick online (RoomInfo / private FFA MatchInfo), the solo setup offline
    const net = o.online?.net;
    this.weapons.itemPool = sanitizeItemPool(o.online ? (net?.room?.items ?? net?.match?.items) : settings.itemPool);

    // --- karts
    const myLook: KartLook = lookFromSettings(settings);
    this.player = this.addKart(myLook, settings.name || 'You', 0);
    if (o.online) {
      this.player.id = o.online.net.id;
      if (o.online.versus) (this.player as Kart & { rosterTeam?: number }).rosterTeam = Math.max(0, o.online.net.team);
    } else {
      const names = shuffle(BOT_NAMES.slice());
      const roster = o.roster ?? [];
      const nBots = roster.length || settings.bots;
      for (let i = 0; i < nBots; i++) {
        const r = roster[i];
        const lk: KartLook = {
          body: Math.floor(Math.random() * BODIES.length),
          paint: r?.color ?? PAINTS[(PAINTS.indexOf(settings.paint) + 1 + i) % PAINTS.length],
          helmet: HELMETS[(i * 3 + 1) % HELMETS.length],
          number: r?.number ?? 10 + Math.floor(Math.random() * 89),
          livery: pick(LIVERIES).id,
          finish: pick(FINISHES).id,
          wheel: pick(RIMS).id,
          helmetDesign: pick(activeItems(HELMET_DESIGNS)).id,
          driverSuit: pick(activeItems(SUITS)).id,
          visor: pick(VISORS).id,
          rimColor: Math.random() < 0.6 ? pick(RIM_COLORS).id : '',
        };
        const k = this.addKart(lk, r?.name ?? names[i % names.length], i + 1);
        k.isBot = true;
        if (r) (k as Kart & { rosterTeam?: number }).rosterTeam = r.team;
        this.brains.push(new BotBrain(k, settings.difficulty));
      }
    }
    this.botWorld = { karts: this.karts, pickups: this.weapons.pickups, arena: this.arena };
    this.placeAtSpawns();
    this.weapons.karts = this.karts;

    // --- UI
    this.hud = new Hud(o.ui);
    this.hud.arenaHalf = this.arena.half;
    this.overlay = document.createElement('div');
    this.overlay.className = 'bk-countdown';
    o.ui.appendChild(this.overlay);

    const wl = document.createElement('div');
    wl.className = 'bk-layer bk-weapon-layer';
    wl.style.pointerEvents = 'none';
    o.ui.appendChild(wl);
    this.whud = {
      layer: wl,
      roulette: new ItemRoulette(wl),
      reticle: new LockReticle(wl),
      threat: new ThreatIndicator(wl),
      dmg: new DamageNumbers(wl),
      marker: new HitMarker(wl),
      charge: new ChargeMeter(wl),
    };
    this.wireEvents();
    if (o.online) {
      this.wireNet();
      window.addEventListener('pagehide', this.onPageHide);
      // free-for-all: my own start spot from what every player shares (id, room, round), not a local shuffle
      // (team modes place by side in the mode's setup)
      if (!o.online.versus) {
        const sp = this.netSpawn(o.online.net.id);
        this.player.spawn(sp.x, sp.z, sp.yaw);
        this.player.applyVisuals();
      }
      document.addEventListener('visibilitychange', this.onVisibility);
      window.addEventListener('pointerdown', this.resumeInput);
      window.addEventListener('keydown', this.resumeInput);
    }

    // game mode (created after wireEvents: the runner wraps the weapon callbacks)
    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'bk-layer bk-mode-layer';
    this.hudLayer.style.pointerEvents = 'none';
    o.ui.appendChild(this.hudLayer);
    const ctx: ModeContext = {
      scene: this.scene,
      arena: this.arena,
      karts: this.karts,
      player: this.player,
      weapons: this.weapons,
      fx: this.fx,
      hudLayer: this.hudLayer,
      toast: (t, o) => this.hud.toast(t, o),
      sound: (n, p) => o.audio.play(n as SfxName, p),
      end: () => this.end(),
    };
    this.runner = new ModeRunner(getMode(o.online && !o.online.versus ? 'ffa' : settings.mode), ctx);
    if (o.online) {
      this.pingHud = new PingHud(o.ui, o.online.net);
      // crates: the server's (weapons.netCrates). My karts report what they break; everyone hides / restores on its word.
      {
        const net = o.online.net;
        this.weapons.netCrates = {
          mine: (k) => k === this.player || this.isLocalNetBot(k),
          taken: (i, k) => net.sendEvent({ type: 'pickup', crateIndex: i }, k === this.player ? undefined : k.id),
        };
        this.weapons.restoreCrates(net.welcome?.taken ?? []);
        this.unsub.push(
          net.on('crate', (m) => {
            this.weapons.netCrate(m.index, m.taken, m.denied ? undefined : m.by);
          }),
        );
      }
      const tm = this.runner.mode as { netScored?: boolean; onNetCapture?: (k: Kart) => void; setNetScore?(s: readonly number[]): void };
      if (o.online.versus && tm.setNetScore) {
        const net = o.online.net;
        tm.netScored = true;
        tm.onNetCapture = (k) => {
          if (k === this.player) net.sendEvent({ type: 'cap' });
          else if (this.isLocalNetBot(k)) net.sendEvent({ type: 'cap' }, k.id);
        };
        tm.setNetScore(net.room?.teams ?? net.welcome?.teams ?? [0, 0]);
        // Capture the Core: the server owns the cores. This game only asks for what its own karts do (the player,
        // and the bots it drives as room host) and shows the server's answer, like every other player's game.
        const fm = this.runner.mode as { netCore?: unknown; applyNetCores?(c: readonly CoreState[]): void };
        if (fm.applyNetCores) {
          // only once the server shows it owns the cores (its match start / welcome carries them): an older server
          // never sends any, and then the cores keep working the old way instead of nobody being able to grab one
          const take = () => {
            if (fm.netCore) return;
            fm.netCore = {
              mine: (k: Kart) => k === this.player || this.isLocalNetBot(k),
              send: (k: Kart, e: CoreEvent) => net.sendEvent(e, k === this.player ? undefined : k.id),
            };
          };
          if (net.cores) {
            take();
            fm.applyNetCores(net.cores);
          }
          this.unsub.push(
            net.on('core', (m) => {
              take();
              fm.applyNetCores!(m.cores);
            }),
          );
        }
      }
    }
    this.hud.setMap(this.arena, this.weapons.pickups, this.runner, o.map.id);
    if (this.runner.mode.teams > 0) this.hud.boardRank = (ks) => this.runner.rank(ks);
    this.hud.teamColorOf = this.runner.mode.teams > 0 ? (k) => this.runner.kartColor(k) : null;
    this.hud.modeLine = () => this.deathModeLine();
    o.audio.musicMode('game');
    o.audio.ambience(o.map.id);
    o.audio.updateListener(this.player.pos, this.player.yaw);
    this.chase.update(0, this.player);
    if (!o.online) {
      const md = this.runner.mode;
      this.flyover = new Flyover({
        arena: this.arena,
        renderer: o.look.renderer,
        ui: o.ui,
        mapName: o.map.name,
        modeName: md.name,
        bases: md.teams === 2 ? findBases(this.arena) : null,
        isPaused: () => this.paused,
      });
    }
  }

  private addKart(look: KartLook, name: string, id: number) {
    const k = new Kart(look);
    k.name = name;
    k.id = id;
    this.scene.add(k.mesh.root);
    this.karts.push(k);
    return k;
  }

  /** online free-for-all: the spawn point of room member `id` this round, the same on every player's game */
  private netSpawn(id: number) {
    const net = this.o.online!.net;
    const sp = this.arena.spawns;
    return sp[netSpawnSlot(id, net.roomCode, net.match?.round ?? 0, sp.length)] ?? sp[0];
  }

  private placeAtSpawns() {
    const sp = shuffle(this.arena.spawns.slice());
    this.karts.forEach((k, i) => {
      const s = sp[i % sp.length];
      k.spawn(s.x, s.z, s.yaw);
      k.applyVisuals();
    });
  }

  // ---------------------------------------------------------------- events
  private wireEvents() {
    const { audio } = this.o;
    const w = this.weapons;
    const P = this.player;

    w.onFire = (k, item, pos) => {
      if (this.o.online && (k === P || this.isLocalNetBot(k))) {
        const f = k.forward();
        this.o.online.net.sendEvent({ type: 'fire', weapon: item, origin: [pos.x, pos.y, pos.z], dir: [f.x, 0, f.y] }, k === P ? undefined : k.id);
      }
      if (item === 'blaster') {
        if (k === P) {
          if (this.blasterSfxCd > 0) return;
          this.blasterSfxCd = 0.07;
        } else if (Math.random() < 0.7) return;
      }
      audio.play(FIRE_SFX[item], k === P ? undefined : pos);
      if (k === P) {
        if (item === 'rocket' || item === 'pulse') this.chase.shake(0.18);
        if (item === 'nitro') this.o.look.fx.speed = 1;
        if (item === 'shield') this.o.look.fx.heal = 0.6;
      }
    };

    const H = this.whud;
    w.aimKart = P;
    w.onSfx = (n, p, k) => audio.play(n, k === P ? undefined : p);
    w.onJam = (k) => {
      if (k === P) this.hud.toast('JAMMED');
    };
    w.onSteal = (thief, victim, item) => {
      if (!item) return;
      if (thief === P) this.hud.toast(`STOLE ${ITEMS[item].name}`);
      else if (victim === P) this.hud.toast(`${ITEMS[item].name} STOLEN`);
    };
    w.onItemRoll = (k, it, d) => {
      if (k !== P) return;
      H.roulette.start(it, d);
      audio.play('item_roll');
    };
    w.onItemReady = (k) => {
      if (k !== P) return;
      H.roulette.skip();
      audio.play('item_slot');
      this.hud.flashItem();
    };
    w.onLockOn = (a, v) => {
      if (a === P && v) audio.play('lock_on');
    };
    w.onIncoming = (v, pos, kind) => {
      if (v !== P) return;
      H.threat.warn(this.chase.camera, pos, kind, ITEMS[kind === 'rocket' ? 'rocket' : kind].color);
      audio.play('incoming');
    };

    w.onExplode = (pos, scale) => {
      audio.play('explosion', pos);
      this.feel.scorchAt(pos, scale);
      const d = pos.distanceTo(P.pos);
      const near = Math.max(0, 1 - d / 40);
      this.chase.shake(near * 0.7 * scale);
      // blast pushes the camera away from the explosion
      if (d < 25) this.chase.kick(P.pos.x - pos.x, P.pos.z - pos.z, (1 - d / 25) * 0.6 * scale);
      if (d < 18) audio.duck(0.35 * (1 - d / 18) * Math.min(1.5, scale), 0.7);
    };

    w.onShieldBlock = (victim, pos) => {
      audio.play('shield_hit', victim === P ? undefined : pos);
      if (victim !== P && victim.pos.distanceTo(P.pos) < 60) H.marker.hit('shield');
    };

    w.onHit = (attacker, victim, dmg, weapon) => {
      this.hud.recordDamage(attacker, victim, dmg, weapon);
      // online: the victim's client reports the damage it took (batched); the server credits the attacker
      // an AWAY player's game is not running: my karts report the hits they land on it (the server keeps its HP)
      if (this.o.online && attacker && attacker !== victim && dmg > 0 && victim.netAway && this.weapons.remote.has(victim) && (attacker === P || this.isLocalNetBot(attacker))) {
        const key = `away:${victim.id}:${attacker.id}`;
        const e = this.dmgOut.get(key);
        if (e) e.d += dmg;
        else this.dmgOut.set(key, { a: attacker.id, v: victim.id, d: dmg, by: attacker.id });
      }
      if (this.o.online && attacker && attacker !== victim && dmg > 0 && (victim === P || this.isLocalNetBot(victim))) {
        const key = `${victim.id}:${attacker.id}`;
        const e = this.dmgOut.get(key);
        if (e) e.d += dmg;
        else this.dmgOut.set(key, { a: attacker.id, v: victim.id, d: dmg });
      }
      victim.mesh.driver?.flinch(Math.min(1, dmg / 50));
      // push direction: attacker -> victim (random for self / environment damage)
      let hx = 0;
      let hz = 0;
      if (attacker && attacker !== victim) {
        hx = victim.pos.x - attacker.pos.x;
        hz = victim.pos.z - attacker.pos.z;
      }
      if (Math.abs(hx) + Math.abs(hz) < 1e-3) {
        const a = Math.random() * Math.PI * 2;
        hx = Math.cos(a);
        hz = Math.sin(a);
      }
      const hl = Math.hypot(hx, hz);
      hx /= hl;
      hz /= hl;
      // visual wobble on every hit; a small extra shove sells the knockback (local karts only)
      victim.hitReact(hx, hz, Math.min(1, 0.25 + dmg / 55));
      if (!this.weapons.remote.has(victim) && victim.hp > 0) victim.impulse(hx * Math.min(2.5, dmg * 0.05) * victim.spec.mass, hz * Math.min(2.5, dmg * 0.05) * victim.spec.mass);
      if (victim === P) {
        this.o.look.fx.damage = Math.min(1, 0.4 + dmg / 60);
        this.chase.shake(Math.min(0.55, 0.15 + dmg / 120));
        this.chase.kick(hx, hz, Math.min(1, 0.2 + dmg / 70));
        // edge arc toward the attacker (screen space)
        if (attacker && attacker !== P) this.setDamageDir(attacker.pos, Math.min(1, 0.5 + dmg / 60));
        audio.play('hit', undefined, dmg / 50);
        if (dmg >= 40) audio.duck(0.4, 0.6);
        this.hitStop = Math.max(this.hitStop, hitStopFor(dmg));
      } else if (attacker === P) {
        audio.play('hit', victim.pos, dmg / 50);
        const kill = victim.hp <= 0;
        H.dmg.spawn(victim.pos, dmg, { kill, crit: dmg >= 40 });
        H.marker.hit(kill ? 'kill' : dmg >= 40 ? 'big' : 'hit');
        H.reticle.confirm(victim.pos); // flashes only if this kart is under the lock brackets
        this.hitStop = Math.max(this.hitStop, hitStopFor(dmg));
      }
    };

    w.onPickup = (k, item) => {
      if (k !== P) return;
      audio.play('crate_break');
      audio.play('pickup');
      this.hud.toast(`+ ${ITEMS[item].name}`, { size: 'minor', tone: 'neutral', icon: ICONS[item], sfx: null });
    };

    w.onKill = (killer, victim, weapon) => {
      if (killer && killer !== victim && killer.alive) killer.mesh.driver?.celebrate();
      const ks = killer && killer !== victim ? (this.lifeKOs.get(killer) ?? 0) + 1 : 0;
      if (killer && killer !== victim) this.lifeKOs.set(killer, ks);
      this.victimStreak = this.lifeKOs.get(victim) ?? 0;
      this.lifeKOs.delete(victim);
      if (killer && killer !== victim) this.koTotal++;
      this.hud.killFeed(killer?.name ?? null, victim.name, weapon, P.name, { streak: ks, ally: this.allyColor(killer) });
      this.wreckKart(victim, killer);
      // the room host reports the deaths of the bots it drives (the server scores them like players)
      if (this.o.online && this.isLocalNetBot(victim)) {
        this.flushDamage(); // the hits that led to it count before the KO
        this.o.online.net.sendEvent({ type: 'kill', killerId: killer && killer !== victim ? killer.id : -1, victimId: victim.id, weapon }, victim.id);
      }
      if (victim === P) {
        this.playerDown(killer && killer !== P ? killer : null, weapon);
        if (this.o.online && !this.awayKO) {
          this.flushDamage(); // the hits that led to it count before the KO
          this.o.online.net.sendEvent({ type: 'kill', killerId: killer && killer !== P ? killer.id : -1, victimId: P.id, weapon });
        }
      } else if (killer === P) {
        // challenge tracker (src/ui/challengeToast.ts) toasts KO challenges the moment they complete
        window.dispatchEvent(new CustomEvent('bka:player-ko', { detail: { match: this, kills: P.kills, mode: this.runner?.mode.id ?? '' } }));
        audio.play('kill_confirm');
        audio.duck(0.55, 0.9);
        // kill confirm: short hit-stop, then a brief slow-mo so the wreck reads
        this.hitStop = Math.max(this.hitStop, 0.06);
        this.slowMo = KO_SLOWMO;
        this.chase.kick(victim.pos.x - P.pos.x, victim.pos.z - P.pos.z, 0.35);
        if (!calm()) this.chase.shake(0.3);
        this.streak++;
        this.streakTimer = 4;
        this.koMedal(victim, weapon);
        this.onKO?.(victim, weapon, this.streak);
      } else {
        audio.play('explosion', victim.pos);
      }
    };

    w.onRespawn = (k) => {
      this.wreck.dropIn(k, k === P);
      if (k === P) {
        audio.play('respawn');
        audio.unmuffle(0.2);
        this.hud.hideRespawn();
        this.hud.backIn(P.invulnTime);
        this.deathKiller = null;
        this.deathT = -1;
        this.killCam = false;
        this.specPick = null;
        this.hudLayer.style.visibility = '';
        // camera swings back from wherever the kill cam left it (no hard cut)
        this.chase.orbitRate = 0;
        this.chase.glideNext(0.45);
      }
    };
  }

  private applyScores(rows: ScoreRow[]) {
    for (const row of rows) {
      let k = this.kartById(row.id);
      // Refreshing after another player left misses their leave event.
      if (!k && row.left && row.look) {
        k = new Kart(row.look);
        k.id = row.id;
        k.name = row.name;
        k.alive = false;
        k.leftMatch = true;
        setTeam(k, row.team);
        this.departed.push(k);
      }
      if (!k) continue;
      k.kills = row.kills;
      k.deaths = row.deaths;
      k.score = row.score;
      k.netDmg = row.dmg;
      k.netAliveSeconds = row.aliveSeconds;
      k.netCaptures = row.captures;
      if (k !== this.player) k.netAway = !!row.away;
    }
  }

  private wireNet() {
    const { net, sync } = this.o.online!;
    const add = (p: { id: number; name: string; look: KartLook; team?: number; bot?: boolean }) => {
      if (p.id === net.id || this.remotes.has(p.id) || this.netBots.has(p.id)) return;
      this.departed = this.departed.filter((d) => d.id !== p.id); // back in the same seat
      const k = this.addKart(p.bot ? botLook(p.look, p.id) : p.look, p.name, p.id);
      if (p.team === 0 || p.team === 1) (k as Kart & { rosterTeam?: number }).rosterTeam = p.team;
      this.remotes.set(p.id, k);
      this.weapons.remote.add(k);
      this.weapons.karts = this.karts;
      if (p.bot) {
        k.isBot = true;
        this.netBots.set(p.id, k);
        // a bot that is new to this match (not a host hand-over) starts on a spawn point
        if (net.isHost) {
          const sp = this.netSpawn(p.id);
          k.spawn(sp.x, sp.z, sp.yaw);
          k.applyVisuals();
        }
      }
    };
    const removeKart = (id: number) => {
      const k = this.remotes.get(id) ?? this.netBots.get(id);
      if (!k) return;
      this.wreck.forget(k);
      this.scene.remove(k.mesh.root);
      // a kart that leaves is out of the scene, so dispose() at match end never reaches it: free its GPU buffers now
      // (geometries only: materials / textures are shared per look and three re-uploads a cached geometry if reused).
      // Online rooms add and drop karts all match (roster changes, bots stepping aside); this leaked ~25 a round.
      k.mesh.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
      this.remotes.delete(id);
      this.netBots.delete(id);
      this.weapons.remote.delete(k);
      this.brains = this.brains.filter((b) => b.kart !== k);
      const i = this.karts.indexOf(k);
      if (i >= 0) this.karts.splice(i, 1);
      sync.remove(id);
      // a player who leaves mid-round keeps their row: their KOs and damage still count on everyone's results
      // (bots stepping aside for a joining player are not kept)
      if (!k.isBot && this.phase !== 'ended') {
        k.leftMatch = true;
        k.alive = false;
        if (!this.departed.includes(k)) this.departed.push(k);
      }
    };
    // versus: the live room roster (the welcome list is stale after a lobby: people came and went)
    const roster = net.room?.players ?? net.welcome?.players ?? [];
    roster.forEach(add);
    this.applyScores(net.welcome?.scores ?? []);
    this.unsub.push(net.on('welcome', (m) => {
      // Reconcile changes that happened while the socket was disconnected.
      for (const id of [...this.remotes.keys(), ...this.netBots.keys()]) {
        if (!m.players.some(p => p.id === id)) removeKart(id);
      }
      m.players.forEach(add);
      this.weapons.restoreCrates(m.taken);
      if (m.cores) (this.runner?.mode as { applyNetCores?(c: readonly CoreState[]): void })?.applyNetCores?.(m.cores);
    }));
    // the server may rename a guest to keep names unique ("Pilot 2"): show the name everyone else sees
    const self = roster.find((p) => p.id === net.id);
    if (self?.name) this.player.name = self.name;
    this.syncBotAuthority();
    if (net.match) this.timeLeft = net.phaseTimeLeft();
    this.unsub.push(
      net.on('join', (m) => {
        const fresh = !this.remotes.has(m.p.id) && !this.netBots.has(m.p.id);
        add(m.p);
        if (fresh && !m.p.bot && m.p.id !== net.id) this.hud.toast(`${m.p.name.toUpperCase()} JOINED`, { size: 'minor', tone: 'good' });
      }),
      // a join that landed between the lobby closing and this match wiring up; host changes move the bots
      net.on('room', (m) => {
        m.room.players.forEach(add);
        for (const id of [...this.netBots.keys()]) if (!m.room.players.some((p) => p.id === id)) removeKart(id);
        this.syncBotAuthority();
      }),
      net.on('leave', (m) => {
        const k = this.remotes.get(m.id);
        if (k && !this.netBots.has(m.id)) this.hud.toast(`${k.name.toUpperCase()} LEFT THE MATCH`, { size: 'minor', tone: 'bad' });
        removeKart(m.id);
      }),
      // quick-play room: the bot driver left, someone else (maybe this client) takes the bots over
      net.on('host', () => {
        this.syncBotAuthority();
        if (net.isHost) this.hud.toast('YOU ARE HOST', { size: 'normal', tone: 'good' });
        else this.hud.toast('HOST MIGRATED', { size: 'minor', tone: 'neutral' });
      }),
      net.on('ev', ({ from, e }) => {
        // knocked out while my game was not running (the server counted the attackers' hits): go down now, once,
        // without reporting the death again
        if (e.type === 'kill' && e.away && e.victimId === this.player.id) {
          if (this.player.alive) {
            this.awayKO = true;
            this.weapons.knockOut(this.player, this.kartById(e.killerId), e.weapon);
            this.awayKO = false;
          }
          return;
        }
        // Capture the Core: a capture the server accepted (mine included: this game never decides one itself)
        if (e.type === 'cap') {
          (this.runner?.mode as { netCaptured?(k: Kart | null, team: number): void } | undefined)?.netCaptured?.(this.kartById(from), e.team ?? -1);
          return;
        }
        const k = this.remotes.get(from);
        if (!k) return;
        // replay the remote shot locally: victim-side hit detection keeps it fair and cheap
        // (not while this tab is away: nothing is simulated, the shots would all land at once on return)
        if (e.type === 'fire' && this.away) return;
        if (e.type === 'fire') {
          k.item = e.weapon;
          k.ammo = 1;
          this.weapons.useItem(k);
        } else if (e.type === 'kill') {
          const killer = this.kartById(e.killerId);
          const ks = killer && killer !== k ? (this.lifeKOs.get(killer) ?? 0) + 1 : 0;
          if (killer && killer !== k) this.lifeKOs.set(killer, ks);
          this.victimStreak = this.lifeKOs.get(k) ?? 0;
          this.lifeKOs.delete(k);
          if (killer && killer !== k) this.koTotal++;
          this.hud.killFeed(killer?.name ?? null, k.name, e.weapon, this.player.name, { streak: ks, ally: this.allyColor(killer) });
          if (killer === this.player) {
            this.o.audio.play('kill_confirm');
            this.streak++;
            this.streakTimer = 4;
            this.koMedal(k, e.weapon);
          }
          // the delayed snapshots still say alive for ~a ping: held down now, so the wreck plays once, in full
          if (remoteDown(k, sync, this.wreck)) {
            this.fx.explosion(k.pos.clone(), 1.2);
            this.wreckKart(k, killer);
          }
        }
      }),
      net.on('health', ({ hp }) => {
        if (this.player.alive && hp > 0) this.player.hp = Math.min(this.player.hp, hp);
      }),
      net.on('score', (m) => {
        if (m.teams) (this.runner?.mode as { setNetScore?(s: readonly number[]): void } | undefined)?.setNetScore?.(m.teams);
        this.applyScores(m.scores);
      }),
      net.on('close', (m) => {
        if (this.phase === 'ended' || this.rejoining || this.gone) return;
        // the server keeps a dropped seat for 15 s (every room kind): a short network blip rejoins the same seat
        // instead of ending the match. Kicked / idle room / rate limit / seat taken by a newer tab / room gone:
        // there is no way back.
        const final = [4002, 4004, 4005, 4007, 4008, 4011, 4012].includes(m.code);
        if (m.code === 4012) {
          this.hud.toast('REMOVED: AWAY TOO LONG');
          return void this.end();
        }
        if (!final && net.roomCode) return void this.rejoin(net.roomCode, net.id);
        // server went away mid-match: say so and wrap up instead of driving alone forever
        this.hud.toast('CONNECTION LOST');
        this.end();
      }),
      net.on('match', (m) => {
        this.timeLeft = m.match.timeLeft;
        // final score rows (KO / score / damage) so every results screen agrees
        this.applyScores(m.results ?? []);
        const tm = this.runner?.mode as { setNetScore?(s: readonly number[]): void; netWinner?: number } | undefined;
        if (m.teams) tm?.setNetScore?.(m.teams);
        if (tm?.setNetScore && m.winner !== undefined) tm.netWinner = m.winner;
        if ((m.match.phase === 'results' || m.match.phase === 'ended') && this.phase === 'playing') this.end();
      }),
    );
  }

  /** mid-match drop: up to 3 tries to take the held seat back (same id, side and score); otherwise the match ends */
  private async rejoin(code: string, myId: number) {
    const net = this.o.online!.net;
    this.rejoining = true;
    this.hud.toast('RECONNECTING…', { size: 'normal', tone: 'warn' });
    // Keep trying for the whole time the server holds the seat (SEAT_GRACE_MS, 15 s), with room for a slow link:
    // three short 5 s tries used to give up early on a laggy phone and the last one landed after the seat expired.
    const deadline = performance.now() + REJOIN_WINDOW_MS;
    for (let i = 0; performance.now() < deadline - 1000; i++) {
      await new Promise((r) => setTimeout(r, i === 0 ? 500 : 1000));
      if (this.over) return;
      const left = deadline - performance.now();
      if (left < 1000) break;
      try {
        await net.connect(this.player.name || 'Pilot', this.player.look, code, { join: true, timeoutMs: Math.min(8000, left) });
        if (this.over) return;
        if (net.id !== myId || net.match?.phase !== 'playing') {
          // seat lost / the match ended meanwhile. A fresh seat would sit in the room as a kart nobody drives
          // (and a second results row with this name): give it back.
          net.disconnect();
          break;
        }
        this.rejoining = false;
        this.timeLeft = net.phaseTimeLeft();
        // quick play: someone else drives the bots since the drop (or they came back to this client)
        this.syncBotAuthority();
        this.applyScores(net.welcome?.scores ?? []);
        this.hud.toast('RECONNECTED', { size: 'normal', tone: 'good' });
        return;
      } catch (e) {
        if ((e as Error).message === 'room not found') break;
      }
    }
    this.rejoining = false;
    if (this.over) return;
    this.hud.toast('CONNECTION LOST');
    this.end();
  }

  private kartById(id: number): Kart | null {
    if (id === this.player.id) return this.player;
    return this.remotes.get(id) ?? this.netBots.get(id) ?? this.departed.find((d) => d.id === id) ?? null;
  }

  /**
   * Online: send the damage my karts took (batched by attacker, 10x a second). Also right before a death report,
   * when the match ends, when this tab goes away and when the page is closed: no hit is left unreported.
   */
  flushDamage() {
    this.dmgFlushT = 0;
    const net = this.o.online?.net;
    if (!net || !this.dmgOut.size) return;
    for (const e of this.dmgOut.values()) {
      const d = Math.round(e.d);
      const from = e.by ?? e.v;
      if (d > 0) net.sendEvent({ type: 'hit', attackerId: e.a, victimId: e.v, dmg: d }, from === this.player.id ? undefined : from);
    }
    this.dmgOut.clear();
  }

  /** online: a bot seat this client drives (it is the room host) */
  private isLocalNetBot(k: Kart) {
    return this.netBots.get(k.id) === k && !this.remotes.has(k.id);
  }

  /**
   * Online versus: the room host drives every bot with the solo bot AI; everyone else interpolates them like
   * players. A host change hands them over from their last relayed state (and back, if the old host returns).
   */
  private syncBotAuthority() {
    const online = this.o.online;
    if (!online) return;
    const mine = online.net.isHost;
    for (const k of this.netBots.values()) {
      const local = !this.remotes.has(k.id);
      if (mine && !local) {
        this.remotes.delete(k.id);
        this.weapons.remote.delete(k);
        k.mesh.root.visible = k.alive;
        if (!k.alive) k.respawnTimer = Math.min(k.respawnTimer > 0 ? k.respawnTimer : 3, 3);
        this.brains.push(new BotBrain(k, this.o.settings.difficulty));
      } else if (!mine && local) {
        this.brains = this.brains.filter((b) => b.kart !== k);
        this.remotes.set(k.id, k);
        this.weapons.remote.add(k);
      }
    }
  }

  // ---------------------------------------------------------------- loop
  update(rawDt: number) {
    if (this.paused) return;
    if (this.o.online && this.phase === 'playing') {
      if (this.override || drivingKeyHeld() || touchInputHeld()) this.lastInput = performance.now();
      if (performance.now() - this.lastInput > 30000) this.markAway();
      if (this.away) return;
    }
    if (this.victory) {
      // every other kart, projectile and particle holds still; only the winner's show moves
      const fx = this.o.look.fx;
      fx.speed = fx.lines = fx.damage = fx.dmgDirAmt = 0;
      this.victory.update(Math.min(rawDt, 1 / 20));
      return;
    }
    let dt = rawDt;
    if (this.hitStop > 0) {
      this.hitStop -= rawDt;
      dt = rawDt * HIT_STOP_SCALE;
    } else if (this.slowMo > 0) {
      this.slowMo -= rawDt;
      dt = rawDt * KO_TIME_SCALE;
    } else if (this.killCam && !this.o.online) {
      // kill cam: the world eases into slight slow motion while the camera finds the killer (solo only)
      dt = rawDt * KILLCAM_TIME_SCALE;
    }
    this.time += dt;
    this.blasterSfxCd -= dt;
    this.streakTimer -= dt;
    if (this.streakTimer <= 0) this.streak = Math.min(this.streak, 1);

    const { audio } = this.o;
    const P = this.player;

    // countdown (after the flyover: karts frozen, bots idle until then)
    if (this.phase === 'countdown' && this.flyover && !this.flyover.done) {
      this.flyover.update(dt);
    } else if (this.phase === 'countdown') {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n !== this.lastBeep) {
        this.lastBeep = n;
        if (n > 0) {
          audio.play('countdown_beep');
          this.showOverlay(String(n), false);
          // spawn stamp over the 3-2-1 (the mode's name as the tag)
          if (n === 3) this.hud.toast('GET READY', { size: 'big', tone: 'neutral', sub: this.runner?.mode.name, duration: 2600, sfx: null });
        } else {
          audio.play('countdown_go');
          this.showOverlay('GO!', true);
          this.phase = 'playing';
          this.lastInput = performance.now();
          if (this.o.online && document.hidden) this.onVisibility();
        }
      }
    } else if (this.phase === 'playing') {
      if (!this.o.online) this.timeLeft -= dt;
      else {
        // online the clock is the SERVER's, read every frame. It used to be counted down here with the game's own
        // dt, which runs slow during hit-stop / KO slow motion and under 20 fps: after a few minutes the screens
        // disagreed by 10-30 s and the match "ended early" on the ones that had fallen behind.
        const net = this.o.online.net;
        this.timeLeft = net.match?.phase === 'playing' ? net.phaseTimeLeft() : Math.max(0, this.timeLeft - dt);
      }
      if (this.timeLeft <= 0 && !this.o.online) this.end();
    }

    const live = this.phase === 'playing';
    const myControls = live && P.alive ? (this.override ?? readControls()) : NO_INPUT;
    const botControls = this.brains.map((b) => (live ? this.runner.botThink(b, dt, this.botWorld) : NO_INPUT));

    // Drift setting (live: the pause menu can change it); bots keep their own drift logic
    P.autoDrift = this.o.settings.driftMode !== 'manual';
    // physics substeps
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      if (P.alive) P.update(h, myControls, this.arena.boxes, this.arena.half);
      this.brains.forEach((b, i) => b.kart.alive && b.kart.update(h, botControls[i], this.arena.boxes, this.arena.half));
    }
    // online remotes are driven by interpolation
    if (this.o.online) {
      const now = performance.now();
      // remote respawn (snapshot alive false -> true) hands the mesh back from any wreck, then the drop-in
      driveRemotes(this.remotes.values(), this.o.online.sync, this.wreck, now);
      this.o.online.net.sendState(P, false, this.brains.length ? this.brains.map((b) => b.kart) : undefined, this.away);
      this.dmgFlushT += dt;
      if (this.dmgFlushT >= 0.1) this.flushDamage();
    }
    this.collideKarts();
    this.unstick(dt, myControls);
    for (const k of this.karts) {
      if (k.alive) k.mesh.driver?.update(dt, { steer: k.steerVis / 0.45, speed: k.speed, drifting: k.drifting });
      const cd = k.pos.distanceTo(this.chase.camera.position);
      k.mesh.setDetail?.(cd > 70 ? 2 : cd > 35 ? 1 : 0);
      const bl = k.mesh.lights?.boost as THREE.MeshStandardMaterial | undefined;
      if (bl) bl.emissiveIntensity = k.boostTime > 0 ? 1.5 : 0;
    }

    // weapons (fire inputs)
    const fire = this.fireMap;
    fire.clear();
    fire.set(P, myControls.fire);
    this.brains.forEach((b, i) => fire.set(b.kart, botControls[i].fire));
    this.weapons.update(dt, fire);
    // player-side feel audio reads the one-frame kart events before feel.update consumes them
    if (P.alive) {
      if (P.evTier > 0) audio.play('drift_tier', undefined, P.evTier);
      if (P.evBoost > 0) {
        audio.play('boost_kick', undefined, P.evBoost);
        this.chase.punch(2 + P.evBoost);
        this.chase.shake(0.06 + 0.03 * P.evBoost);
      }
      audio.setScrape(P.scrape > 4 ? Math.min(1, (P.scrape - 4) / 14) : 0);
    } else audio.setScrape(0);
    this.feel.update(dt, this.karts, this.chase.camera.position);
    this.fx.update(dt);
    this.wreck.update(dt);
    if (this.phase === 'playing') this.runner.update(dt);
    this.o.map.update?.(dt, this.time);

    // wall impacts
    for (const k of this.karts) {
      if (k.lastHit > 5) {
        audio.play('wall_hit', k === P ? undefined : k.pos);
        if (k === P) {
          this.chase.shake(Math.min(0.45, k.lastHit * 0.025));
          this.chase.kick(-k.vel.x, -k.vel.y, Math.min(0.5, k.lastHit * 0.03));
        }
        this.fx.sparks(k.pos.clone().setY(0.4), 8);
      }
      k.lastHit = 0;
    }

    // camera, light, audio, post fx
    const follow = this.deathCamera(rawDt);
    this.chase.update(dt, follow);
    this.sun.position.set(P.pos.x + this.sunDir.x, this.sunDir.y, P.pos.z + this.sunDir.z);
    this.sun.target.position.set(P.pos.x, 0, P.pos.z);
    if (this.flyover) {
      this.flyover.apply(this.chase.camera, this.sun, this.sunDir, P.pos);
      if (this.flyover.done) this.flyover = null;
    }
    const fx = this.o.look.fx;
    fx.speed = P.boostTime > 0 ? 1 : Math.max(0, (P.speed - 18) / 8) * 0.3;
    fx.lines = !P.alive ? 0 : P.boostTime > 0 ? 1 : Math.min(1, Math.max(0, (P.speed - 15.5) / 4)) * 0.45;
    audio.updateListener(P.pos, P.yaw);
    audio.setPlayerEngine(P.speed, myControls.throttle, P.boostTime > 0, P.drifting, P.alive, P.drifting ? P.driftTier : 0);
    // low-HP heartbeat (faster as HP drops)
    if (P.alive && P.hp > 0 && P.hp < 30 && this.phase === 'playing') {
      this.heartT -= rawDt;
      if (this.heartT <= 0) {
        audio.play('heartbeat');
        this.heartT = 0.55 + (P.hp / 30) * 0.4;
      }
    } else this.heartT = 0;
    const near = this.nearBuf;
    let nn = 0;
    for (const k of this.karts) {
      if (k === P || !k.alive) continue;
      const e = near[nn] ?? (near[nn] = { id: 0, pos: k.pos, speed: 0, d: 0 });
      e.id = k.id;
      e.pos = k.pos;
      e.speed = k.speed;
      e.d = k.pos.distanceToSquared(P.pos);
      nn++;
    }
    near.length = nn;
    near.sort(byD);
    audio.setRemoteEngines(nn > 3 ? near.slice(0, 3) : near);

    // weapon HUD helpers
    {
      const H = this.whud;
      const cam = this.chase.camera;
      const tgt = P.alive && P.item ? this.weapons.aimTarget(P) : null;
      H.reticle.update(cam, tgt ? tgt.pos : null, P.item ? ITEMS[P.item].color : '#ffffff', !!tgt, dt);
      H.charge.update(this.weapons.chargeOf(P), P.item === 'lance', ITEMS.lance.color);
      // touch FIRE button wears the held weapon (no-op without the touch pad)
      const ti = P.alive ? P.item : null;
      setTouchFireItem(ti, ti ? ICONS[ti] : undefined, ti ? ITEMS[ti].color : undefined, ti ? ITEMS[ti].name : undefined, ti ? P.ammo : 0);
      H.roulette.update(dt);
      H.threat.update(dt);
      H.marker.update(dt);
      H.dmg.update(dt, cam);
    }

    // HUD
    this.hud.update(P, this.karts, Math.max(0, this.timeLeft), dt);
    this.hud.setHealthTags(this.karts, this.chase.camera, this.o.look.renderer, P);
  }

  /**
   * Wedged-kart recovery: if the player has been on the throttle (either direction) for 4 s and
   * moved less than 1.5 m, drop them on the nearest spawn (no death, no penalty).
   */
  /** Last few "good" positions (moving freely) to reset a wedged kart to, instead of a far spawn. */
  private goodTrail: { x: number; z: number; yaw: number; t: number }[] = [];
  private goodTick = 0;
  /** read by the touch pad (shows its RESET button) */
  stuckHinted = false;
  private resetCd = 0;
  private resetReq = false;
  private onResetKey = (e: KeyboardEvent) => {
    if (e.code !== 'KeyR' || e.repeat) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    this.resetReq = true;
  };
  private resetKeyBound = false;

  private unstick(dt: number, c: Controls) {
    const P = this.player;
    if (!this.resetKeyBound) {
      window.addEventListener('keydown', this.onResetKey);
      this.resetKeyBound = true;
    }
    this.resetCd = Math.max(0, this.resetCd - dt);
    if (!P.alive || this.phase !== 'playing') {
      this.stuckT = 0;
      this.stuckHinted = false;
      this.resetReq = false;
      this.stuckFrom.copy(P.pos);
      return;
    }
    // remember where the kart was driving freely (sampled every 0.4 s, last ~4 s kept)
    const speed = Math.hypot(P.vel.x, P.vel.y);
    this.goodTick += dt;
    if (this.goodTick >= 0.4) {
      this.goodTick = 0;
      if (speed > 4 && P.spinTime <= 0) {
        this.goodTrail.push({ x: P.pos.x, z: P.pos.z, yaw: P.yaw, t: this.time });
        if (this.goodTrail.length > 10) this.goodTrail.shift();
      }
    }
    const manual = this.resetReq && this.resetCd <= 0;
    this.resetReq = false;
    if (!manual) {
      if (c.throttle === 0 || P.spinTime > 0 || P.pos.distanceTo(this.stuckFrom) > 1.5) {
        this.stuckT = 0;
        this.stuckFrom.copy(P.pos);
        this.stuckHinted = false;
        return;
      }
      this.stuckT += dt;
      if (this.stuckT >= 1.5 && !this.stuckHinted) {
        this.stuckHinted = true;
        this.hud.toast(uiWords().stuck);
      }
      if (this.stuckT < 3) return;
    }
    this.stuckT = 0;
    this.stuckHinted = false;
    this.resetCd = 3;
    // prefer a free-driving point from ~1.5-3 s ago; fall back to the nearest spawn
    let tx = 0, tz = 0, tyaw = 0, found = false;
    for (let i = this.goodTrail.length - 1; i >= 0; i--) {
      const g = this.goodTrail[i];
      const age = this.time - g.t;
      if (age >= 1.2 && Math.hypot(g.x - P.pos.x, g.z - P.pos.z) > 3) {
        tx = g.x; tz = g.z; tyaw = g.yaw; found = true;
        break;
      }
    }
    if (!found) {
      let best = this.arena.spawns[0];
      let bestD = Infinity;
      for (const sp of this.arena.spawns) {
        const d = Math.hypot(P.pos.x - sp.x, P.pos.z - sp.z);
        if (d < bestD) { bestD = d; best = sp; }
      }
      tx = best.x; tz = best.z; tyaw = best.yaw;
    }
    this.goodTrail.length = 0;
    const hp = P.hp;
    P.spawn(tx, tz, tyaw);
    P.hp = hp;
    P.invulnTime = 1;
    P.applyVisuals();
    this.stuckFrom.copy(P.pos);
    this.chase.snap();
    this.fx.pickupSparkle(new THREE.Vector3(tx, 0.6, tz), 0xffffff);
    this.hud.toast(manual ? 'RESET' : 'UNSTUCK');
  }

  /** Kart-vs-kart bumping (soft circles, mass-weighted). */
  private collideKarts() {
    const ks = this.karts;
    const R = 2.0;
    for (let i = 0; i < ks.length; i++) {
      const a = ks[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < ks.length; j++) {
        const b = ks[j];
        if (!b.alive) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2);
        // exactly coincident (shared spawn): separate along an arbitrary axis instead of skipping
        const nx = d > 1e-3 ? dx / d : 1;
        const nz = d > 1e-3 ? dz / d : 0;
        const pen = R - d;
        const ma = a.spec.mass;
        const mb = b.spec.mass;
        const aRemote = this.remotes.has(a.id) && a !== this.player;
        const bRemote = this.remotes.has(b.id) && b !== this.player;
        if (aRemote && bRemote) continue; // both authoritative elsewhere: never nudge interpolated karts
        const wa = aRemote ? 0 : bRemote ? 1 : mb / (ma + mb);
        const wb = 1 - wa;
        a.pos.x -= nx * pen * wa;
        a.pos.z -= nz * pen * wa;
        b.pos.x += nx * pen * wb;
        b.pos.z += nz * pen * wb;
        const rv = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * nz;
        if (rv < 0) {
          const j2 = -1.4 * rv;
          if (!aRemote) a.impulse(-nx * j2 * wa * ma, -nz * j2 * wa * ma);
          if (!bRemote) b.impulse(nx * j2 * wb * mb, nz * j2 * wb * mb);
          if (-rv > 6 && (a === this.player || b === this.player)) {
            this.o.audio.play('wall_hit');
            this.chase.shake(0.25);
          }
        }
      }
    }
  }

  /** Point the screen-edge damage arc toward a world position. */
  // ---------------------------------------------------------------- knock-outs
  /** Turn a knocked-out kart into a tumbling, burning wreck (heavy version for the player / up close). */
  private wreckKart(victim: Kart, killer: Kart | null) {
    let dx = 0;
    let dz = 0;
    if (killer && killer !== victim) {
      dx = victim.pos.x - killer.pos.x;
      dz = victim.pos.z - killer.pos.z;
    }
    if (Math.abs(dx) + Math.abs(dz) < 1e-3) {
      const a = Math.random() * Math.PI * 2;
      dx = Math.cos(a);
      dz = Math.sin(a);
    }
    const P = this.player;
    const cam = this.chase.camera.position;
    const heavy = victim === P || killer === P || Math.hypot(victim.pos.x - cam.x, victim.pos.z - cam.z) < 20;
    this.wreck.start(victim, dx, dz, heavy);
  }

  /** The player was knocked out: impact, then the kill cam / respawn overlay. */
  private playerDown(killer: Kart | null, weapon: ItemId | 'wall') {
    const { audio } = this.o;
    const P = this.player;
    const still = calm();
    audio.play('wreck');
    audio.muffle(still ? 0.8 : 1.7);
    audio.duck(0.7, 1.6);
    const canRespawn = this.runner?.canRespawn(P) ?? true;
    const mid = this.runner?.mode.id ?? '';
    const cause = killer ? 'kill' : weapon === 'wall' ? (mid === 'royale' ? 'zone' : mid === 'hotbomb' ? 'bomb' : 'wall') : weapon in ITEMS ? 'self' : 'arena';
    let place: { n: number; of: number } | undefined;
    if (!canRespawn) {
      const n = mid === 'royale' ? this.karts.filter((k) => k.alive).length + 1 : this.runner.rank(this.karts).indexOf(P) + 1;
      place = { n: Math.max(1, n), of: this.karts.length };
    }
    this.hud.showDeath({
      killerId: killer ? killer.id : null,
      item: weapon,
      respawnIn: canRespawn && Number.isFinite(P.respawnTimer) ? P.respawnTimer : 0,
      cause,
      place,
      teamColor: this.runner.mode.teams > 0 ? this.runner.kartColor(P) : null,
      side: killer ? this.screenSide(killer.pos) : 0,
      killerStreak: killer ? (this.lifeKOs.get(killer) ?? 0) : 0,
    });
    this.o.look.fx.dmgDirAmt = 0; // the takeover replaces the edge arc (no stray red sliver in a corner)
    this.deathKiller = killer;
    this.nemesis = killer;
    if (killer) this.killedBy.add(killer);
    this.deathsNoKO++;
    this.deathT = 0;
    this.killCam = false;
    this.skipHeld = true; // a held fire button must be released before it skips
    this.specPick = null;
    this.hudLayer.style.visibility = 'hidden';
    this.hitStop = Math.max(this.hitStop, still ? 0 : 0.1);
    if (!still) this.chase.shake(0.85);
    this.o.look.fx.damage = 1;
    this.streak = 0;
  }

  /** KO medal + sting for the player's knock-out of `victim`. */
  private koMedal(victim: Kart, weapon: string) {
    const P = this.player;
    const md: string[] = [];
    if (this.time - this.lastKoT < 0.35) md.push('multi_ko');
    this.lastKoT = this.time;
    if (this.koTotal === 1) md.push('first_blood');
    const payback = !!this.nemesis && victim === this.nemesis;
    if (payback) {
      this.nemesis = null;
      md.push('payback');
    } else if (this.killedBy.has(victim)) md.push('revenge');
    if (this.victimStreak >= 3) md.push('shutdown');
    if (P.alive && P.hp > 0 && P.hp < 10) md.push('close_call');
    if (Math.hypot(victim.pos.x - P.pos.x, victim.pos.z - P.pos.z) > 40) md.push('long_shot');
    if (P.hopY > 0.35) md.push('airborne');
    if (this.deathsNoKO >= 3) md.push('comeback');
    this.deathsNoKO = 0;
    const mid = this.runner?.mode.id;
    if ((mid === 'royale' && this.karts.filter((k) => k.alive).length <= 2) || (this.phase === 'playing' && this.timeLeft < 10)) md.push('last_stand');
    const tier = Math.max(1, this.streak);
    const bump = (id: string) => this.medals.set(id, (this.medals.get(id) ?? 0) + 1);
    if (tier >= 2) bump(`streak_${Math.min(9, tier)}`);
    for (const m of md) bump(m);
    this.hud.koMedal(tier, victim, weapon, md);
    // screen punch: FOV kick + shake grow with the tier
    if (!calm()) {
      this.chase.punch(3 + Math.min(5, tier) * 1.4);
      this.chase.shake(Math.min(0.7, 0.2 + tier * 0.1));
    }
    this.o.audio.play('ko_medal', undefined, tier + (md.length ? 0.5 : 0));
  }

  /** Snapshot for the pause screen (src/ui/pause.ts). */
  pauseInfo(): PauseInfo {
    const r = this.runner;
    const P = this.player;
    const rk = r ? r.rank(this.karts) : this.karts.slice();
    const look = P.mesh.look as KartLook;
    return {
      mode: r?.mode.name ?? 'Match',
      map: this.o.map.name,
      timeLeft: Math.max(0, this.timeLeft),
      online: !!this.o.online,
      status: r?.status() ?? '',
      me: {
        kills: P.kills,
        deaths: P.deaths,
        score: P.score,
        place: rk.indexOf(P) + 1,
        of: rk.length,
        body: BODIES[look.body]?.name ?? 'Kart',
        item: P.item ? ITEMS[P.item].name : null,
        number: look.number ?? 0,
      },
      board: rk.slice(0, 6).concat(rk.indexOf(P) >= 6 ? [P] : []).map((k) => ({
        name: k.netAway ? (k.alive ? 'Away' : 'Offline') + ' · ' + k.name : k.name,
        kills: k.kills,
        deaths: k.deaths,
        score: k.score,
        me: k === P,
        color: r?.kartColor(k) ?? kartColor(k),
      })),
    };
  }

  /** Medals + streak callouts the player earned this match, for the results screen (most notable first). */
  medalList(): { id: string; name: string; count: number }[] {
    const out: { id: string; name: string; count: number }[] = [];
    for (const [id, count] of this.medals) {
      const name = id.startsWith('streak_') ? streakTier(Number(id.slice(7))).name : (MEDALS[id] ?? id);
      out.push({ id, name, count });
    }
    const rank = (id: string) => (id.startsWith('streak_') ? 100 + Number(id.slice(7)) : 10);
    return out.sort((a, b) => rank(b.id) - rank(a.id) || b.count - a.count);
  }

  /** Team modes: the team colour when `killer` is on the player's side (kill feed highlight). */
  private allyColor(killer: Kart | null) {
    const P = this.player;
    if (!killer || killer === P || !this.runner || this.runner.mode.teams <= 0 || this.runner.isEnemy(P, killer)) return null;
    return this.runner.kartColor(killer);
  }

  /**
   * Camera target while the player is down. Timeline (real seconds): wreck for KILLCAM_AT, then the kill
   * cam eases to the killer and orbits them until KILLCAM_END (SPACE / fire skips), then back on the wreck
   * until the drop-in. Elimination modes follow the mode's spectate target; SPACE / fire picks the next kart.
   */
  private deathCamera(rawDt: number): Kart {
    const P = this.player;
    const ch = this.chase;
    const ease = Math.min(1, rawDt * 2.5);
    if (P.alive) {
      ch.zoom += (1 - ch.zoom) * ease;
      return P;
    }
    if (this.deathT < 0) this.deathT = 0; // died without playerDown (e.g. a mode killed us silently)
    this.deathT += rawDt;
    const still = calm();
    const canRespawn = this.runner.canRespawn(P);
    // skip / next player: edge of SPACE or the touch fire button
    const fire = readControls().fire;
    const press = fire && !this.skipHeld;
    this.skipHeld = fire;
    const k = this.deathKiller;
    if (press) {
      if (!this.hud.killCamSkipped) this.endKillCam();
      else if (!canRespawn) this.pickNextSpectate();
    }
    if (!this.hud.killCamSkipped) {
      if (!this.killCam && this.deathT >= KILLCAM_AT && this.deathT < KILLCAM_END && k?.alive) {
        this.killCam = true;
        ch.glideNext(still ? 0.05 : 0.8);
        ch.orbitRate = still ? 0 : 0.45;
      } else if (this.killCam && (this.deathT >= KILLCAM_END || !k?.alive)) this.endKillCam();
      else if (!this.killCam && this.deathT >= KILLCAM_END) this.hud.skipKillCam();
    }
    let target: Kart = P;
    if (this.killCam && k) target = k;
    else if (!canRespawn && this.deathT >= KILLCAM_AT) {
      const sp = (this.specPick?.alive ? this.specPick : null) ?? this.runner.spectateTarget;
      if (sp && sp.alive) target = sp;
      this.hud.setSpectating(target === P ? null : target.name);
    }
    if (!this.killCam) ch.orbitRate = target === P && !still ? 0.28 : 0; // wiped out: drift slowly round the wreck
    const z = this.killCam ? 1.2 : target === P ? 1.55 : 1;
    ch.zoom += (z - ch.zoom) * ease;
    return target;
  }

  private endKillCam() {
    this.hud.skipKillCam();
    if (!this.killCam) return;
    this.killCam = false;
    this.chase.orbitRate = 0;
    this.chase.glideNext(calm() ? 0.05 : 0.6);
  }

  /** Elimination modes: cycle the spectate camera to the next kart still in. */
  private pickNextSpectate() {
    const alive = this.karts.filter((k) => k.alive && k !== this.player);
    if (!alive.length) return;
    const cur = (this.specPick?.alive ? this.specPick : null) ?? this.runner.spectateTarget;
    const i = cur ? alive.indexOf(cur) : -1;
    this.specPick = alive[(i + 1) % alive.length];
    this.chase.glideNext(0.5);
  }

  /** Mode-aware line for the respawn panel; refreshed at most 4x a second. */
  private deathModeLine() {
    const now = performance.now();
    if (now - this.modeLineT < 250) return this.modeLineTxt;
    this.modeLineT = now;
    const r = this.runner;
    const P = this.player;
    let t = '';
    if (!r) return '';
    if (r.mode.id === 'flag') {
      const cores = (r.mode as { cores?: { team: number; state: string; carrier: Kart | null }[] }).cores ?? [];
      const mine = cores.find((c) => c.team === teamOf(P));
      const core = !mine ? '' : mine.state === 'home' ? 'Your core is safe' : mine.state === 'dropped' ? 'Your core is on the ground' : `${mine.carrier?.name ?? 'They'} has your core`;
      t = [r.status(), core].filter(Boolean).join(' · ');
    } else if (r.mode.teams > 0 || !r.canRespawn(P)) t = r.status();
    else {
      const rk = r.rank(this.karts);
      t = `${ordinal(rk.indexOf(P) + 1)} of ${rk.length}`;
      const st = r.status();
      if (st) t += ` · ${st}`;
    }
    this.modeLineTxt = t;
    return t;
  }

  /** -1 / 1: which half of the screen `p` is on (camera space). */
  private screenSide(p: THREE.Vector3) {
    _v.copy(p).applyMatrix4(this.chase.camera.matrixWorldInverse);
    return _v.x < 0 ? -1 : 1;
  }

  private setDamageDir(from: THREE.Vector3, amount: number) {
    const cam = this.chase.camera;
    _v.copy(from).applyMatrix4(cam.matrixWorldInverse);
    const l = Math.hypot(_v.x, _v.z) || 1;
    const fx = this.o.look.fx;
    fx.dmgDir.set(_v.x / l, -_v.z / l);
    fx.dmgDirAmt = Math.max(fx.dmgDirAmt, amount);
  }

  private showOverlay(text: string, go: boolean) {
    this.overlay.textContent = text;
    this.overlay.className = 'bk-countdown';
    void this.overlay.offsetWidth; // restart animation
    this.overlay.className = `bk-countdown show${go ? ' go' : ''}`;
  }

  end() {
    if (this.phase === 'ended') return;
    this.flushDamage(); // the last hits of the match still count (the server takes them for 2 s after the whistle)
    this.phase = 'ended';
    // projectiles still in flight keep their visuals but can no longer score after the whistle
    this.weapons.ceasefire = true;
    this.o.audio.play('match_end');
    this.o.audio.stopEngine();
    this.o.onEnd(this);
  }

  /** True if the local player won: first place, or on the winning side in team modes. */
  localWin(): boolean {
    const mode = this.runner?.mode as { teamScore?: number[]; netWinner?: number } | undefined;
    if (mode && Array.isArray(mode.teamScore)) {
      const ts = mode.teamScore;
      const w = mode.netWinner ?? (ts[0] > ts[1] ? 0 : ts[1] > ts[0] ? 1 : -1);
      return w >= 0 && teamOf(this.player) === w;
    }
    const board = this.departed.length ? [...this.karts, ...this.departed] : this.karts;
    const ranked = this.runner ? this.runner.rank(board) : board;
    return ranked[0] === this.player;
  }

  /**
   * Plays victory animation `id` on the player's kart: freezes the rest of the match, takes the camera, shows the
   * title. Resolves when it finishes or is skipped (click / Enter / Space). Local only; safe online.
   */
  playVictory(id: string, kicker?: string): Promise<void> {
    this.victory?.skip();
    const P = this.player;
    const show = new VictoryShow({
      scene: this.scene,
      camera: this.chase.camera,
      kart: { mesh: P.mesh, pos: P.pos, yaw: P.yaw },
      id,
      ui: this.o.ui,
      boxes: this.arena.boxes,
      half: this.arena.half,
      kicker,
      sfx: (n) => this.o.audio.play(n),
    });
    this.victory = show;
    this.weapons.ceasefire = true;
    return show.finished.then(() => {
      if (this.victory === show) this.victory = null;
      // after a dev-hook replay mid-match the kart mesh snaps back to its physics pose next frame
      if (this.phase !== 'ended') this.weapons.ceasefire = false;
      this.chase.snap();
    });
  }

  /** Remove in-match overlays (weapon HUD + mode widgets) so the results screen is clean. */
  clearOverlays() {
    this.pingHud?.destroy();
    this.pingHud = null;
    this.whud?.layer.remove();
    this.hudLayer?.remove();
    this.overlay.remove();
  }

  dispose() {
    this.gone = true;
    window.removeEventListener('keydown', this.onResetKey);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pointerdown', this.resumeInput);
    window.removeEventListener('keydown', this.resumeInput);
    window.removeEventListener('pagehide', this.onPageHide);
    clearTimeout(this.awayTimer);
    this.victory?.skip();
    this.victory = null;
    if (this.whud) {
      for (const h of [this.whud.roulette, this.whud.reticle, this.whud.threat, this.whud.dmg, this.whud.marker, this.whud.charge]) h.destroy();
      this.whud.layer.remove();
    }
    this.pingHud?.destroy();
    this.pingHud = null;
    this.runner?.dispose();
    this.wreck?.dispose();
    this.flyover?.dispose();
    this.hudLayer?.remove();
    this.unsub.forEach((u) => u());
    this.hud.destroy();
    this.overlay.remove();
    this.o.audio.setRemoteEngines([]);
    this.o.audio.ambience(null);
    this.o.audio.stopEngine();
    // free GPU memory: geometries, materials and their textures (three re-uploads any shared/cached
    // resource transparently if a later match uses it again)
    const mats = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mm = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mm)) mm.forEach((x) => mats.add(x));
      else if (mm) mats.add(mm);
    });
    const texs = new Set<THREE.Texture>();
    for (const mt of mats) {
      for (const v of Object.values(mt)) if (v && (v as THREE.Texture).isTexture) texs.add(v as THREE.Texture);
      const u = (mt as THREE.ShaderMaterial).uniforms;
      if (u) for (const k in u) if (u[k]?.value?.isTexture) texs.add(u[k].value);
      mt.dispose();
    }
    if (this.scene.background && (this.scene.background as THREE.Texture).isTexture) texs.add(this.scene.background as THREE.Texture);
    if (this.scene.environment) texs.add(this.scene.environment);
    texs.forEach((t) => t.dispose());
    this.sun.dispose(); // shadow-map render target
    // after the traversal: weapons.dispose() detaches its root (crates, projectiles, shields) from the scene
    this.weapons.dispose();
    this.scene.clear();
  }
}

/** Game-time scale while hit-stopped, and the kill-confirm slow-mo (real seconds / scale). */
const HIT_STOP_SCALE = 0.1;
const KO_SLOWMO = 0.15;
const KO_TIME_SCALE = 0.4;
/** death timeline (real seconds): wreck beat, then the kill cam on the killer until KILLCAM_END */
const KILLCAM_AT = 0.75;
const KILLCAM_END = 2.35;
const KILLCAM_TIME_SCALE = 0.7;
const REDUCED_MQ = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const calm = () => !!REDUCED_MQ?.matches;
const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
/** Hit-stop length grows with damage: chip hits none, rocket ~70 ms, capped at 80 ms. */
function hitStopFor(dmg: number) {
  return dmg < 12 ? 0 : Math.min(0.08, 0.012 + dmg * 0.001);
}
const byD = (a: { d: number }, b: { d: number }) => a.d - b.d;
const _v = new THREE.Vector3();

/** online bot seats: the server sends a plain look; every client dresses it the same way from the bot's id */
function botLook(l: KartLook, id: number): KartLook {
  let seed = (id * 2654435761) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pk = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  return {
    ...l,
    livery: l.livery ?? pk(LIVERIES).id,
    finish: l.finish ?? pk(FINISHES).id,
    wheel: l.wheel ?? pk(RIMS).id,
    helmetDesign: l.helmetDesign ?? pk(activeItems(HELMET_DESIGNS)).id,
    driverSuit: l.driverSuit ?? pk(activeItems(SUITS)).id,
    visor: l.visor ?? pk(VISORS).id,
    rimColor: l.rimColor ?? (rnd() < 0.6 ? pk(RIM_COLORS).id : ''),
  };
}

function pick<T>(a: readonly T[]): T {
  return a[Math.floor(Math.random() * a.length)];
}

function shuffle<T>(a: T[]) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
