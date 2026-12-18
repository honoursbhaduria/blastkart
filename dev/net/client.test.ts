// Headless client-side online tests: real Kart meshes + WreckSystem + RemoteKartSync + remoteLife (the code match.ts
// runs), fed by a simulated sender -> server -> receiver link with ping, jitter, loss and reordering.
// Run: npm run test:net   (bundled by dev/net/bundle.mjs)
import './domstub';
import * as THREE from 'three';
import { Kart } from '../../src/game/kart';
import { WreckSystem } from '../../src/game/wreck';
import { RemoteKartSync, kartToState, type NetState, F_SHIELD, F_INVULN, F_BOOST } from '../../src/net/client';
import { driveRemotes, remoteDown } from '../../src/net/remoteLife';
import { TeamBattle } from '../../src/game/modes/team';
import { TagTinter } from '../../src/game/modes/common';

let fails = 0;
let passes = 0;
const only = process.argv[2];
function ok(c: boolean, m: string) {
  if (c) passes++;
  else fails++;
  if (!c || process.env.VERBOSE) console.log(`${c ? 'PASS' : 'FAIL'} ${m}`);
}

// ---------------------------------------------------------------- fakes
const noop = new Proxy({}, { get: () => () => undefined }) as any;

class FakeNet {
  id = 1;
  ping = 0;
  clockOffset = 0;
  private hs = new Map<string, Set<(m: any) => void>>();
  /** receiver clock = server clock + offset error */
  now = 0;
  on(t: string, cb: (m: any) => void) {
    let s = this.hs.get(t);
    if (!s) this.hs.set(t, (s = new Set()));
    s.add(cb);
    return () => s!.delete(cb);
  }
  emit(t: string, m: any) {
    for (const cb of this.hs.get(t) ?? []) cb(m);
  }
  serverNow(now = this.now) {
    return now + this.clockOffset;
  }
}

interface Link {
  ping: number; // RTT ms
  jitter: number; // +- ms each way
  loss: number; // 0..1 per message
  reorder?: boolean;
}

/** The truth: a kart driven by a script on the sender's side (its own Kart, so states come from kartToState). */
interface Script {
  /** position at sender time t (ms) */
  pos(t: number): { x: number; z: number; yaw: number; vx: number; vz: number };
  /** deaths: [deathT, respawnT, respawnX, respawnZ] */
  deaths?: Array<[number, number, number, number]>;
  /** flags while alive at t */
  flags?(t: number): number;
  item?(t: number): string | null;
}

type Ev = { at: number; kind: 'snap'; m: any } | { at: number; kind: 'kill'; m: any } | { at: number; kind: 'frame' };

/**
 * Runs one remote kart (id 7) through `ms` of simulated time on a receiver at 60 fps.
 * Returns per-frame samples and the receiver-side objects for assertions.
 */
function run(opts: {
  ms: number;
  link: Link;
  script: Script;
  stamped?: boolean;
  /** extra delay on kill events (ms), or 'drop' */
  killLag?: number | 'drop';
  dupKill?: boolean;
  /** receiver frames paused in [a, b) (tab hidden) */
  hidden?: [number, number];
  onFrame?: (t: number, k: Kart, w: WreckSystem, sync: RemoteKartSync) => void;
}) {
  const { link, script } = opts;
  const net = new FakeNet();
  net.clockOffset = (Math.random() - 0.5) * 10; // receiver's clock sync error
  const sync = new RemoteKartSync(net as any);
  const scene = new THREE.Scene();
  const wreck = new WreckSystem(scene, noop, noop);
  wreck.calm = false;
  let starts = 0;
  const start0 = wreck.start.bind(wreck);
  wreck.start = (k, dx, dz, heavy) => {
    if (!wreck.isWrecked(k)) starts++;
    start0(k, dx, dz, heavy);
  };
  const remote = new Kart({ body: 0, paint: '#2f7bff' } as any);
  remote.id = 7;
  remote.name = 'Remote';
  scene.add(remote.mesh.root);
  const sender = new Kart({ body: 0, paint: '#2f7bff' } as any);
  const evs: Ev[] = [];
  const one = () => link.ping / 2 + (Math.random() * 2 - 1) * link.jitter;
  // sender: a state every 50 ms; server stamps receipt; snapshots every 50 ms (phase 23)
  const recv: Array<{ t: number; s: NetState }> = [];
  for (let t = 0; t < opts.ms; t += 50) {
    const st = senderState(sender, script, t, opts.stamped !== false);
    if (Math.random() < link.loss) continue;
    recv.push({ t: Math.round(t + Math.max(1, one())), s: st });
  }
  recv.sort((a, b) => a.t - b.t);
  let ri = 0;
  let cur: { t: number; s: NetState } | null = null;
  for (let tick = 23; tick < opts.ms + 400; tick += 50) {
    while (ri < recv.length && recv[ri].t <= tick) cur = recv[ri++];
    if (!cur || Math.random() < link.loss) continue;
    let at = tick + Math.max(1, one());
    if (link.reorder && Math.random() < 0.1) at += 60; // occasionally overtaken by the next snapshot
    evs.push({ at, kind: 'snap', m: { t: 'snap', st: tick, k: [{ id: 7, t: cur.t, s: cur.s }] } });
  }
  // kill events: sent by the victim the moment it dies, relayed at once by the server
  for (const [dt] of script.deaths ?? []) {
    if (opts.killLag === 'drop') continue;
    const at = dt + one() + one() + (opts.killLag ?? 0);
    const m = { t: 'ev', from: 7, e: { type: 'kill', killerId: 1, victimId: 7, weapon: 'rocket' } };
    evs.push({ at, kind: 'kill', m });
    if (opts.dupKill) evs.push({ at: at + 30, kind: 'kill', m });
  }
  for (let t = 0; t < opts.ms; t += 1000 / 60) {
    if (opts.hidden && t >= opts.hidden[0] && t < opts.hidden[1]) continue;
    evs.push({ at: t, kind: 'frame' });
  }
  evs.sort((a, b) => a.at - b.at);
  let lastFrame = NaN;
  for (const e of evs) {
    net.now = e.at;
    if (e.kind === 'snap') net.emit('snap', e.m);
    else if (e.kind === 'kill') {
      // what match.ts does on a relayed kill
      if (remoteDown(remote, sync, wreck, e.at)) wreck.start(remote, 1, 0, true);
    } else {
      const dt = Number.isFinite(lastFrame) ? Math.min(1 / 20, (e.at - lastFrame) / 1000) : 1 / 60;
      lastFrame = e.at;
      driveRemotes([remote], sync, wreck, e.at);
      wreck.update(dt);
      opts.onFrame?.(e.at, remote, wreck, sync);
    }
  }
  return { remote, wreck, sync, starts: () => starts, net };
}

function senderState(k: Kart, sc: Script, t: number, stamped: boolean): NetState {
  const d = (sc.deaths ?? []).find(([a, b]) => t >= a && t < b);
  const last = (sc.deaths ?? []).filter(([, b]) => t >= b).pop();
  if (d) {
    k.alive = false;
    k.hp = 0;
  } else {
    k.alive = true;
    k.hp = 100;
    const p = sc.pos(t);
    k.pos.set(p.x + (last ? last[2] : 0), 0, p.z + (last ? last[3] : 0));
    k.yaw = p.yaw;
    k.vel.set(p.vx, p.vz);
  }
  const f = !d && sc.flags ? sc.flags(t) : 0;
  k.shieldTime = f & F_SHIELD ? 1 : 0;
  k.invulnTime = f & F_INVULN ? 1 : 0;
  k.boostTime = f & F_BOOST ? 1 : 0;
  k.item = (!d && sc.item ? sc.item(t) : null) as any;
  return kartToState(k, stamped ? t : undefined);
}

const circle = (speed: number, r = 30): Script['pos'] => (t) => {
  const w = speed / r;
  const a = (t / 1000) * w;
  return { x: Math.sin(a) * r, z: Math.cos(a) * r - r, yaw: a + Math.PI / 2, vx: Math.cos(a) * speed, vz: -Math.sin(a) * speed };
};
const parked: Script['pos'] = () => ({ x: 0, z: 0, yaw: 0.3, vx: 0, vz: 0 });

/** Root tilt (rad): angle between the kart's up axis and world up. */
const tilt = (k: Kart) => new THREE.Vector3(0, 1, 0).applyQuaternion(k.mesh.root.quaternion).angleTo(new THREE.Vector3(0, 1, 0));
const wheelsOn = (k: Kart) => (k.mesh.wheels as THREE.Object3D[]).every((w) => w.visible);
function healthy(k: Kart, w: WreckSystem, tag: string) {
  ok(k.alive, `${tag}: alive`);
  ok(k.mesh.root.visible, `${tag}: mesh visible`);
  ok(tilt(k) < 0.05, `${tag}: upright (tilt ${tilt(k).toFixed(2)} rad)`);
  ok(wheelsOn(k), `${tag}: all wheels attached`);
  ok(!w.isWrecked(k), `${tag}: no wreck left`);
  ok(k.hp === 100, `${tag}: hp 100 (${k.hp})`);
}

const LINKS: Record<string, Link> = {
  lan: { ping: 20, jitter: 3, loss: 0 },
  p150: { ping: 150, jitter: 15, loss: 0.02 },
  p300: { ping: 300, jitter: 25, loss: 0.05, reorder: true },
};

// ---------------------------------------------------------------- 1. death -> respawn, every ordering
const deathCases: Record<string, Partial<Parameters<typeof run>[0]>> = {
  'kill event before snapshot': {},
  'kill event after the dead snapshot (+600 ms)': { killLag: 600 },
  'kill event lost': { killLag: 'drop' },
  'duplicate kill event': { dupKill: true },
  'receipt-time only (old server)': { stamped: false },
  'tab hidden across death + respawn': { hidden: [1500, 7500] },
};
for (const [ln, link] of Object.entries(LINKS)) {
  for (const [name, o] of Object.entries(deathCases)) {
    if (only && !`${ln} ${name}`.includes(only)) continue;
    const tag = `[${ln}] ${name}`;
    let sawWreck = false;
    let liveTilted = 0;
    let liveHiddenWheels = 0;
    const r = run({
      ms: 11000,
      link,
      script: { pos: parked, deaths: [[2000, 5000, 25, 10]], flags: (t) => (t >= 5000 && t < 7000 ? F_INVULN : 0) },
      ...o,
      onFrame: (t, k, w) => {
        if (w.isWrecked(k)) sawWreck = true;
        // a LIVE remote must never be drawn tilted or with missing wheels
        if (k.alive && !w.isWrecked(k)) {
          if (tilt(k) > 0.05) liveTilted++;
          if (!wheelsOn(k)) liveHiddenWheels++;
        }
      },
    });
    healthy(r.remote, r.wreck, tag + ' (after respawn)');
    ok(liveTilted === 0, `${tag}: live kart never drawn tilted (${liveTilted} frames)`);
    ok(liveHiddenWheels === 0, `${tag}: live kart never missing wheels (${liveHiddenWheels} frames)`);
    ok(r.remote.invulnTime <= 0.2 && r.remote.shieldTime === 0, `${tag}: spawn shield / invuln cleared (${r.remote.invulnTime})`);
    ok(Math.hypot(r.remote.pos.x - 25, r.remote.pos.z - 10) < 0.5, `${tag}: at the respawn point`);
    if (o.killLag !== 'drop' && !o.hidden && o.killLag !== 3600) ok(sawWreck && r.starts() === 1, `${tag}: wreck played once (${r.starts()})`);
    if (o.killLag === 3600) ok(r.starts() <= 1, `${tag}: at most one wreck (${r.starts()})`);
  }
}

// ---------------------------------------------------------------- 2. dies again right after respawning; double death
if (!only || 'rapid'.includes(only)) {
  for (const [ln, link] of Object.entries(LINKS)) {
    const r = run({ ms: 12000, link, script: { pos: parked, deaths: [[1500, 4500, 10, 0], [4800, 7800, -10, 5]] } });
    healthy(r.remote, r.wreck, `[${ln}] killed 0.3 s after respawn`);
    ok(Math.hypot(r.remote.pos.x + 10, r.remote.pos.z - 5) < 0.5, `[${ln}] killed 0.3 s after respawn: at second spawn`);
    ok(r.starts() === 2, `[${ln}] killed 0.3 s after respawn: two wrecks (${r.starts()})`);
  }
}

// ---------------------------------------------------------------- 3. effects / item on a remote
if (!only || 'effects'.includes(only)) {
  const seen = { shield: false, boost: false, item: false };
  const r = run({
    ms: 9000,
    link: LINKS.p150,
    script: {
      pos: circle(15),
      deaths: [[4000, 7000, 0, 0]],
      flags: (t) => (t > 1000 && t < 3900 ? F_SHIELD | F_BOOST : 0),
      item: (t) => (t > 500 && t < 3900 ? 'rocket' : null),
    },
    onFrame: (t, k) => {
      if (t > 2500 && t < 3500) {
        seen.shield ||= k.shieldTime > 0;
        seen.boost ||= k.boostTime > 0;
        seen.item ||= k.item === 'rocket';
      }
    },
  });
  ok(seen.shield && seen.boost && seen.item, `effects: shield / boost / held item mirrored while alive (${JSON.stringify(seen)})`);
  ok(r.remote.shieldTime === 0 && r.remote.boostTime === 0 && r.remote.item === null, 'effects: cleared after death + respawn');
}

// ---------------------------------------------------------------- 4. motion: true speed, no overshoot / teleport
for (const [ln, link] of Object.entries({ p50: { ping: 50, jitter: 8, loss: 0.05 }, ...LINKS })) {
  for (const stamped of [true, false]) {
    if (only && !`motion ${ln}`.includes(only)) continue;
    const SPEED = 20;
    const pos = circle(SPEED);
    const speeds: number[] = [];
    let maxErr = 0;
    let lx = NaN;
    let lz = NaN;
    let lt = 0;
    let delayEnd = 0;
    run({
      ms: 12000,
      link,
      stamped,
      script: { pos },
      onFrame: (t, k, _w, sync) => {
        if (t > 3000) {
          const dt = (t - lt) / 1000;
          if (Number.isFinite(lx) && dt > 0) speeds.push(Math.hypot(k.pos.x - lx, k.pos.z - lz) / dt);
          // distance from the true path near the time being shown (the path is a circle: nearest point within +-250 ms)
          let best = Infinity;
          const tr = t - sync.delayMs;
          for (let q = tr - 250; q <= tr + 250; q += 5) {
            const p = pos(q);
            best = Math.min(best, Math.hypot(k.pos.x - p.x, k.pos.z - p.z));
          }
          maxErr = Math.max(maxErr, best);
        }
        lx = k.pos.x;
        lz = k.pos.z;
        lt = t;
        delayEnd = sync.delayMs;
      },
    });
    speeds.sort((a, b) => a - b);
    const q = (p: number) => speeds[Math.min(speeds.length - 1, Math.floor(speeds.length * p))];
    const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    const tag = `motion [${ln}${stamped ? '' : ', receipt-time'}]`;
    if (process.env.VERBOSE) console.log(tag, { mean: mean.toFixed(2), p01: q(0.01).toFixed(1), p99: q(0.99).toFixed(1), max: q(1).toFixed(1), maxErr: maxErr.toFixed(2), delay: delayEnd.toFixed(0) });
    ok(Math.abs(mean - SPEED) < SPEED * 0.05, `${tag}: mean drawn speed ${mean.toFixed(1)} ~ ${SPEED}`);
    ok(q(0.99) < SPEED * 1.3, `${tag}: no speed-ups (p99 ${q(0.99).toFixed(1)} m/s)`);
    ok(q(1) < SPEED * 2.5, `${tag}: no teleport (max ${q(1).toFixed(1)} m/s)`);
    ok(maxErr < 1.0, `${tag}: stays on the true path (max ${maxErr.toFixed(2)} m)`);
    ok(delayEnd > link.ping / 2 && delayEnd < (stamped ? link.ping + 220 : link.ping / 2 + 220), `${tag}: delay adapts to the link (${delayEnd.toFixed(0)} ms)`);
  }
}

// ---------------------------------------------------------------- 5. tab hidden while driving: no fast-forward replay
if (!only || 'hidden'.includes(only)) {
  const SPEED = 18;
  let maxV = 0;
  let lx = NaN;
  let lz = NaN;
  let lt = 0;
  let err = 0;
  const pos = circle(SPEED);
  run({
    ms: 12000,
    link: LINKS.p150,
    script: { pos },
    hidden: [3000, 8000],
    onFrame: (t, k, _w, sync) => {
      if (t > 8000 + 20 && Number.isFinite(lx)) maxV = Math.max(maxV, Math.hypot(k.pos.x - lx, k.pos.z - lz) / ((t - lt) / 1000));
      if (t > 8200) {
        const p = pos(t - sync.delayMs);
        err = Math.max(err, Math.hypot(k.pos.x - p.x, k.pos.z - p.z));
      }
      lx = k.pos.x;
      lz = k.pos.z;
      lt = t;
    },
  });
  // the first frame back jumps (5 s of travel); after that the motion must be true-speed and on time
  ok(err < 1.5, `tab hidden 5 s: back on the live path at once (max err ${err.toFixed(2)} m)`);
}

// ---------------------------------------------------------------- 6. leave / remove: no ghost
if (!only || 'leave'.includes(only)) {
  const net = new FakeNet();
  const sync = new RemoteKartSync(net as any);
  const s = kartToState(new Kart({ body: 0 } as any), 0);
  net.emit('snap', { t: 'snap', st: 0, k: [{ id: 9, t: 0, s }] });
  ok(sync.has(9), 'leave: buffered before');
  net.emit('leave', { t: 'leave', id: 9 });
  ok(!sync.has(9), 'leave: buffer dropped on leave (no ghost)');
  // tolerant of malformed / partial snapshot entries (older servers)
  let threw = false;
  try {
    net.emit('snap', { t: 'snap', st: 0, k: [null, { id: 3 }, { id: 4, t: 5, s: { x: 1, z: 2, alive: true } }] });
    net.emit('snap', { t: 'snap', st: 0 });
  } catch (e) {
    threw = true;
    console.log(e);
  }
  ok(!threw, 'snapshots with missing fields are tolerated');
  const k = new Kart({ body: 0 } as any);
  k.id = 4;
  net.now = 500;
  sync.apply(k, 500);
  ok(Number.isFinite(k.pos.x + k.yaw + k.steerVis + k.hp) && k.pos.x === 1, `partial state applied safely (x=${k.pos.x}, yaw=${k.yaw})`);
}

// ---------------------------------------------------------------- 7. team rings / name tags follow the right kart
if (!only || 'team'.includes(only)) {
  const scene = new THREE.Scene();
  const mk = (id: number, name: string, team: number) => {
    const k = new Kart({ body: 0 } as any);
    k.id = id;
    k.name = name;
    (k as any).rosterTeam = team;
    return k;
  };
  const a = mk(1, 'Pilot', 0);
  const b = mk(2, 'Pilot', 1); // same display name, other side
  const c = mk(3, 'Vortex', 1);
  const karts = [a, b, c];
  const mode = new TeamBattle();
  const ctx: any = { karts, scene, player: a };
  const before = scene.children.length;
  mode.update(1 / 60, ctx);
  const extra = scene.children.length - before - (mode as any).markers.size; // non-ring objects the mode adds
  const rings = () => scene.children.length - before - extra;
  const n0 = rings();
  ok(n0 === 3, `team: one ring per kart (${n0})`);
  ok((a as any).team === 0 && (b as any).team === 1 && (c as any).team === 1, 'team: sides from the room roster');
  karts.splice(2, 1); // Vortex leaves the match
  mode.update(1 / 60, ctx);
  ok(rings() === 2, `team: a kart that left takes its ring with it (no ghost ring) (${rings()})`);
  // name tags: tinted by kart id, not by (shared) name
  const tag = (kid: number, name: string) => {
    const n = { textContent: name, style: { color: '' } };
    return { dataset: { kid: String(kid) }, querySelector: () => n, n };
  };
  const tags = [tag(1, 'Pilot'), tag(2, 'Pilot')];
  const d = (globalThis as any).document;
  const qsa = d.querySelectorAll;
  d.querySelectorAll = (sel: string) => (sel === '.bk-tag' ? tags : sel === '.bk-tag .n' ? tags.map((t) => t.n) : []);
  new TagTinter().update(1, [a, b], (k) => (k === a ? '#ff6a2a' : '#3cc4f0'));
  d.querySelectorAll = qsa;
  ok(tags[0].n.style.color === '#ff6a2a' && tags[1].n.style.color === '#3cc4f0', `team: same-name pilots get their own side's tag colour (${tags.map((t) => t.n.style.color)})`);
  // a kart leaving mid-wreck / mid-drop-in: nothing of it keeps animating
  const w = new WreckSystem(scene, noop, noop);
  b.alive = false;
  w.start(b, 1, 0, true);
  (w as any).forget?.(b);
  ok(!w.isWrecked(b), 'leave: a wreck in progress is dropped with the kart');
}

// ---------------------------------------------------------------- 8. remote karts shed shot recoil / hit wobble (no stuck tilt)
// Every replayed shot nudges kart.pitch (weapons.recoil); local karts ease it back in Kart.update, remote karts never
// ran that, so each shot another player fired added tilt for good: the kart ended up on its back mid-match.
if (!only || 'tilt'.includes(only)) {
  const net = new FakeNet();
  const sync = new RemoteKartSync(net as any);
  const k = new Kart({ body: 0 } as any);
  k.id = 7;
  const up = () => {
    k.mesh.root.updateMatrixWorld(true);
    const e = k.mesh.body.matrixWorld.elements;
    return e[5] / Math.hypot(e[4], e[5], e[6]);
  };
  let t = 0;
  const frames = (n: number, each?: (i: number) => void) => {
    for (let i = 0; i < n; i++) {
      t += 1000 / 60;
      net.now = t;
      if (i % 3 === 0) net.emit('snap', { t: 'snap', st: t, k: [{ id: 7, t, s: { ...kartToState(k, t), x: 5, z: 5, alive: true, hp: 100 } }] });
      each?.(i);
      sync.apply(k, t);
    }
  };
  frames(30);
  // 24 blaster rounds + a nitro kick + three hits taken, spread over 2 s
  frames(120, (i) => {
    if (i % 5 === 0) k.pitch -= 0.05;
    if (i === 60) k.pitch -= 0.06;
    if (i % 40 === 0) k.hitReact(1, 0, 1);
  });
  const during = up();
  frames(120); // 2 s of driving without firing
  ok(Math.abs(k.pitch) < 0.01, `remote: shot recoil pitch eases back to level (pitch ${k.pitch.toFixed(3)})`);
  ok(up() > 0.995, `remote: body upright again 2 s after the last shot (up ${up().toFixed(3)}, was ${during.toFixed(3)} under fire)`);
  ok(during > 0.9, `remote: sustained fire never tips the kart over (up ${during.toFixed(3)})`);
}

// ---------------------------------------------------------------- 9. real players never start on the same spot
// Every player's game places its own kart. Whatever picks the spot must depend only on things all players share
// (ids, room, round): "me first" / a local shuffle put whole teams of real players on one point (bots were fine,
// the host places them).
if (!only || 'spawn'.includes(only)) {
  const { netSpawnSlot } = await import('../../src/net/spawn');
  const arena: any = { boxes: [], half: 60, spawns: [] };
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  const teamOfId = (id: number) => (id % 2 ? 0 : 1);
  // one "game" per player: same room, its own kart first in its own list (like match.ts builds it)
  const world = (me: number) => {
    const order = [me, ...ids.filter((i) => i !== me)];
    const karts = order.map((id) => { const k = new Kart({ body: 0 } as any); k.id = id; (k as any).rosterTeam = teamOfId(id); return k; });
    const mode: any = new TeamBattle();
    const ctx: any = { karts, scene: new THREE.Scene(), player: karts[0], arena };
    mode.setup = undefined; // not the full setup (HUD): teams + placement only
    for (const k of karts) (k as any).team = teamOfId(k.id);
    mode.teamHome = [new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 50)];
    mode.placeTeams(ctx);
    return new Map(karts.map((k) => [k.id, `${k.pos.x.toFixed(1)},${k.pos.z.toFixed(1)}`]));
  };
  const views = ids.map((me) => ({ me, pos: world(me) }));
  // where each player puts ITSELF (that is what the others receive)
  const own = views.map((v) => v.pos.get(v.me)!);
  ok(new Set(own).size === ids.length, `team: 8 real players start on 8 different spots (${new Set(own).size} distinct: ${own.join(' | ')})`);
  ok(views.every((v) => ids.every((id) => v.pos.get(id) === views[0].pos.get(id))), 'team: every game agrees where each player starts');
  // free-for-all: slot from id + room + round
  const N = 16;
  const slots = ids.map((id) => netSpawnSlot(id, 'AB12C', 3, N));
  ok(new Set(slots).size === ids.length && slots.every((x) => Number.isInteger(x) && x >= 0 && x < N), `ffa: 8 players, 8 different spawn slots (${slots})`);
  ok(ids.every((id) => netSpawnSlot(id, 'AB12C', 3, N) === slots[id - 1]), 'ffa: the same on every game (no local randomness)');
  ok(slots.join() !== ids.map((id) => netSpawnSlot(id, 'AB12C', 4, N)).join(), 'ffa: a new round starts everyone somewhere else');
  ok(new Set([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((id) => netSpawnSlot(id, 'ZZZZZ', 1, N))).size === 12, 'ffa: 12 players with later ids still get 12 slots');
}

console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
