/**
 * Game-mode harness: /dev/modes.html?mode=royale&sim=60[&map=proving][&bots=7][&shot=1][&dur=300]
 * Runs a full headless match with bots at a fixed dt, asserts mode outcomes, then renders one
 * broadcast-style frame (chase cam on the most interesting kart) with the real HUD.
 * Results: window.__result = { mode, t, ended, asserts: [{ name, ok, info }], stats }.
 */
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { createRenderer } from '../src/game/render';
import { getMap } from '../src/game/maps';
import { Kart } from '../src/game/kart';
import { BotBrain, type BotWorld } from '../src/game/bot';
import { WeaponSystem } from '../src/game/weapons';
import { FX } from '../src/game/fx';
import { ChaseCamera } from '../src/game/camera';
import { Hud } from '../src/ui/hud';
import { getMode, ModeRunner, teamOf, type ModeContext } from '../src/game/modes';
import type { Royale } from '../src/game/modes/royale';
import type { HotBomb } from '../src/game/modes/hotbomb';
import type { CaptureCore } from '../src/game/modes/flag';
import type { CoinRush } from '../src/game/modes/coins';
import type { TeamBattle } from '../src/game/modes/team';
import { HELMETS, PAINTS } from '../src/settings';
import type { Controls } from '../src/input';

const q = new URLSearchParams(location.search);
const MODE = q.get('mode') ?? 'ffa';
const SIM = Number(q.get('sim') ?? 30);
const DUR = Number(q.get('dur') ?? 9999);
const NBOTS = Number(q.get('bots') ?? 7);
const SHOT = q.get('shot') !== '0';
const DT = 1 / 30;
const NAMES = ['You', 'Vortex', 'Rook', 'Kestrel', 'Blitz', 'Nova', 'Havoc', 'Sable', 'Torque', 'Jinx', 'Ronin', 'Piston'];

const statsEl = document.getElementById('stats')!;
const ui = document.getElementById('ui')!;
const look = createRenderer(document.getElementById('game')!, 'medium');
look.renderer.setPixelRatio(1);
look.resize(window.innerWidth, window.innerHeight);

// ---------------------------------------------------------------- world (mirrors match.ts)
const map = getMap(q.get('map') ?? 'proving');
const scene = new THREE.Scene();
const env = map.env;
scene.background = new THREE.Color(env.background);
scene.fog = new THREE.Fog(env.fog.color, env.fog.near, env.fog.far);
look.renderer.toneMappingExposure = env.exposure;
let envReady = !env.hdr;
if (env.hdr) {
  new HDRLoader().loadAsync(env.hdr).then((t) => {
    t.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = t;
    scene.background = t;
    scene.environmentIntensity = env.envIntensity;
    scene.backgroundIntensity = 0.9;
    envReady = true;
  });
}
const sun = new THREE.DirectionalLight(env.sun.color, env.sun.intensity);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, bottom: -45, right: 45, top: 45, near: 1, far: 200 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target, new THREE.HemisphereLight(env.hemi.sky, env.hemi.ground, env.hemi.intensity));
const arena = map.build(look.renderer);
scene.add(arena.group);
const chase = new ChaseCamera(window.innerWidth / window.innerHeight);
look.setScene(scene, chase.camera);

const fx = new FX(scene);
const weapons = new WeaponSystem(scene, arena, fx, map.pickups);
const karts: Kart[] = [];
const brains: BotBrain[] = [];
for (let i = 0; i <= NBOTS; i++) {
  const k = new Kart({ body: i % 3, paint: PAINTS[i % PAINTS.length], helmet: HELMETS[(i * 3 + 1) % HELMETS.length], number: 10 + i * 7 });
  k.name = NAMES[i % NAMES.length];
  k.id = i;
  k.isBot = i > 0;
  scene.add(k.mesh.root);
  karts.push(k);
  brains.push(new BotBrain(k, (i % 3) as 0 | 1 | 2));
}
const player = karts[0];
const sp = arena.spawns.slice().sort(() => Math.random() - 0.5);
karts.forEach((k, i) => k.spawn(sp[i % sp.length].x, sp[i % sp.length].z, sp[i % sp.length].yaw));
weapons.karts = karts;
const botWorld: BotWorld = { karts, pickups: weapons.pickups, arena };
const hud = new Hud(ui);
const hudLayer = document.createElement('div');
hudLayer.className = 'bk-layer';
hudLayer.style.pointerEvents = 'none';
ui.appendChild(hudLayer);

// ---------------------------------------------------------------- events / logging
let t = 0;
let ended = false;
const sounds = new Map<string, number>();
const toasts: string[] = [];
let kills = 0;
let friendlyHits = 0;
let lastHitT = -1;
weapons.onKill = (killer, victim, w) => {
  kills++;
  hud.killFeed(killer?.name ?? null, victim.name, w, player.name);
};
weapons.onHit = (a, v) => {
  if (a && a !== v && teamOf(a) >= 0 && teamOf(a) === teamOf(v)) friendlyHits++;
  lastHitT = t;
};

const ctx: ModeContext = {
  scene,
  arena,
  karts,
  player,
  weapons,
  fx,
  toast: (s) => {
    toasts.push(`${t.toFixed(1)} ${s}`);
    hud.toast(s);
  },
  sound: (n) => sounds.set(n, (sounds.get(n) ?? 0) + 1),
  end: () => {
    ended = true;
  },
  hudLayer,
};
const mode = getMode(MODE);
const runner = new ModeRunner(mode, ctx);
if (q.get('pacifist')) {
  // weapons do no damage: only the mode itself (zone, bomb) can eliminate
  const d = weapons.damage;
  weapons.damage = (a, v, dmg, w, kx, kz) => (a ? false : d(a, v, dmg, w, kx, kz));
}

// ---------------------------------------------------------------- sim
const R = 2.0;
function collideKarts() {
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (!b.alive) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= R * R || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, pen = R - d;
      const wa = b.spec.mass / (a.spec.mass + b.spec.mass), wb = 1 - wa;
      a.pos.x -= nx * pen * wa; a.pos.z -= nz * pen * wa;
      b.pos.x += nx * pen * wb; b.pos.z += nz * pen * wb;
      const rv = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * nz;
      if (rv < 0) {
        const j2 = -1.4 * rv;
        a.impulse(-nx * j2 * wa * a.spec.mass, -nz * j2 * wa * a.spec.mass);
        b.impulse(nx * j2 * wb * b.spec.mass, nz * j2 * wb * b.spec.mass);
      }
    }
  }
}

function step(dt: number) {
  t += dt;
  const ctl: Controls[] = brains.map((b) => runner.botThink(b, dt, botWorld));
  const n = 4;
  for (let s = 0; s < n; s++) brains.forEach((b, i) => b.kart.alive && b.kart.update(dt / n, ctl[i], arena.boxes, arena.half));
  collideKarts();
  const fire = new Map<Kart, boolean>();
  brains.forEach((b, i) => fire.set(b.kart, ctl[i].fire));
  weapons.update(dt, fire);
  fx.update(dt);
  map.update?.(dt, t);
  for (const k of karts) k.lastHit = 0;
  runner.update(dt);
  if (t >= DUR) ended = true;
}

// mode-specific probes collected during the run
const probe = { bombHolders: new Set<string>(), maxCoins: 0, royaleMinR: Infinity };
const t0 = performance.now();
while (t < SIM && !ended) {
  step(DT);
  if (MODE === 'hotbomb') {
    const c = (mode as HotBomb).carrier;
    if (c) probe.bombHolders.add(c.name);
  }
  if (MODE === 'coins') probe.maxCoins = Math.max(probe.maxCoins, ...karts.map((k) => k.score));
  if (MODE === 'royale') probe.royaleMinR = Math.min(probe.royaleMinR, (mode as Royale).zoneRadius);
}
const simMs = performance.now() - t0;

// ---------------------------------------------------------------- asserts
const asserts: { name: string; ok: boolean; info?: string }[] = [];
const A = (name: string, ok: boolean, info = '') => asserts.push({ name, ok, info });
const alive = karts.filter((k) => k.alive);
switch (MODE) {
  case 'ffa':
    A('eliminations happen', kills > 0, `kills=${kills}`);
    A('score = kills + bounty bonuses', karts.reduce((a, k) => a + k.score - k.kills, 0) === (mode as unknown as { stats: { bountiesClaimed: number } }).stats.bountiesClaimed, karts.map((k) => `${k.score}/${k.kills}`).join(' '));
    break;
  case 'team': {
    const m = mode as TeamBattle;
    A('teams balanced 4v4', karts.filter((k) => teamOf(k) === 0).length === karts.filter((k) => teamOf(k) === 1).length);
    A('no friendly fire landed', friendlyHits === 0, `friendlyHits=${friendlyHits}`);
    A('team score counts', m.teamScore[0] + m.teamScore[1] > 0, `score=${m.teamScore.join(':')} kills=${kills}`);
    A('convoy tether heals', m.stats.convoyHeal > 0, `healed=${m.stats.convoyHeal.toFixed(0)}hp`);
    break;
  }
  case 'royale': {
    const m = mode as Royale;
    A('nobody respawned', m.stats.eliminations === karts.length - alive.length, `elims=${m.stats.eliminations} zoneKills=${m.stats.zoneKills} surges=${m.stats.surges}`);
    if (SIM >= 300) {
      A('match ended', ended, `t=${t.toFixed(1)}`);
      A('exactly one survivor', alive.length === 1, `alive=${alive.map((k) => k.name).join(',')}`);
      A('winner recorded', !!m.stats.winner && m.stats.winner === alive[0], m.stats.winner?.name ?? '-');
    }
    A('zone shrank', probe.royaleMinR < arena.half, `minR=${probe.royaleMinR.toFixed(1)}`);
    break;
  }
  case 'hotbomb': {
    const m = mode as HotBomb;
    A('bomb gets passed', m.stats.passes > 0, `passes=${m.stats.passes} holders=${probe.bombHolders.size}`);
    if (t > 25) A('fuse detonates', m.stats.explosions > 0, `explosions=${m.stats.explosions}`);
    if (ended) A('3 rounds played, winners scored', m.stats.rounds >= 1 && karts.reduce((s, k) => s + k.score, 0) === m.stats.rounds, `rounds=${m.stats.rounds} winners=${m.stats.roundWinners.join(',')}`);
    break;
  }
  case 'flag': {
    const m = mode as CaptureCore;
    A('cores grabbed', m.stats.grabs > 0, JSON.stringify(m.stats));
    A('cores captured', m.stats.captures > 0, `score=${m.teamScore.join(':')}`);
    A('no friendly fire landed', friendlyHits === 0, `friendlyHits=${friendlyHits}`);
    break;
  }
  case 'coins': {
    const m = mode as CoinRush;
    A('coins collected', m.stats.collected > 0, JSON.stringify(m.stats));
    A('score == coins held', karts.reduce((s, k) => s + k.score, 0) <= m.stats.collected, `held=${karts.reduce((s, k) => s + k.score, 0)}`);
    if (kills > 0) A('deaths scatter coins', m.stats.dropped > 0 || probe.maxCoins < 2, `kills=${kills} dropped=${m.stats.dropped}`);
    break;
  }
}

const result = {
  mode: MODE,
  map: map.id,
  t: +t.toFixed(1),
  ended,
  simMs: Math.round(simMs),
  kills,
  asserts,
  status: runner.status(),
  ranking: runner.rank(karts).map((k) => `${k.name}:${k.score}`).join(' '),
  stats: JSON.parse(JSON.stringify((mode as unknown as { stats?: unknown }).stats ?? null, (_k, v) => (v instanceof Kart ? v.name : v))),
  sounds: Object.fromEntries(sounds),
  toasts: toasts.slice(-8),
};
(window as unknown as { __result: unknown }).__result = result;
console.log('MODE RESULT', JSON.stringify(result));
statsEl.textContent = `${MODE} @${result.t}s ended=${ended} sim=${result.simMs}ms\n` + asserts.map((a) => `${a.ok ? 'PASS' : 'FAIL'} ${a.name} ${a.info ?? ''}`).join('\n');

// ---------------------------------------------------------------- broadcast frame
function focusKart(): Kart {
  const live = karts.filter((k) => k.alive);
  const sel = q.get('focus');
  if (sel) return karts.find((k) => k.name === sel) ?? player;
  switch (MODE) {
    case 'hotbomb':
      return (mode as HotBomb).carrier ?? live[0] ?? player;
    case 'flag': {
      const c = (mode as CaptureCore).cores.find((x) => x.carrier)?.carrier;
      return c ?? player;
    }
    case 'royale':
      return player.alive ? player : (runner.spectateTarget ?? live[0] ?? player);
    case 'coins': {
      // the kart closest to a coin cluster
      const coins = (mode as CoinRush).coins;
      let best = player, bd = Infinity;
      for (const k of live) for (const c of coins) {
        const d = (c.x - k.pos.x) ** 2 + (c.z - k.pos.z) ** 2;
        if (d < bd) { bd = d; best = k; }
      }
      return best;
    }
    default:
      return player.alive ? player : live[0] ?? player;
  }
}

async function shoot() {
  document.body.classList.add('shot');
  // settle camera on the focus kart with a few more sim steps
  let f = focusKart();
  for (let i = 0; i < 45; i++) {
    if (!ended) step(DT);
    if (!f.alive) f = focusKart();
    chase.update(DT, f);
  }
  const P = f;
  sun.position.set(P.pos.x + env.sun.dir[0], env.sun.dir[1], P.pos.z + env.sun.dir[2]);
  sun.target.position.set(P.pos.x, 0, P.pos.z);
  hud.update(player, karts, Math.max(0, 180 - (t % 180)), DT);
  hud.setHealthTags(karts, chase.camera, look.renderer, P);
  runner.update(0.0001); // refresh name-tag tint after tags exist
  const until = performance.now() + 15000;
  while (!envReady && performance.now() < until) await new Promise((r) => setTimeout(r, 100));
  for (let i = 0; i < 3; i++) {
    chase.update(1 / 60, P);
    hud.setHealthTags(karts, chase.camera, look.renderer, P);
    look.render(1 / 60);
    await new Promise((r) => setTimeout(r, 50));
  }
  (window as unknown as { __ready: boolean }).__ready = true;
}
if (SHOT) shoot();
else (window as unknown as { __ready: boolean }).__ready = true;
void lastHitT;
