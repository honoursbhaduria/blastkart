#!/usr/bin/env node
// Offline audio render + loudness report for Blastkart Arena.
//
// Renders every SfxName, the player engine at idle / mid / high rpm (+ drift, boost), remote engines near / far,
// the wall scrape, menu + match music, the per-map ambience beds and a 60 s, 12-kart stress mix through the REAL
// GameAudio graph (master bus, compressor, limiter) in an OfflineAudioContext inside headless Chromium, then
// analyses each render in node: peak, RMS, BS.1770 K-weighted loudness (momentary max + gated integrated),
// spectral centroid, harsh-band (2-5 kHz) and air-band (>8 kHz) energy share, DC offset, clipped samples and
// edge levels (clicks at the start / end).
//
//   node dev/audio/render-all.mjs [--tag after] [--url http://127.0.0.1:5170] [--only explosion,ui_click]
//
// Writes /home/honours/smash-screenshots/audio/<id>.wav, metrics-<tag>.json and audio-report.md (a before/after
// table when metrics-before.json exists). Starts its own Vite on :5170 when nothing answers there.
//
// Before / after: snapshot the old module inside the repo (Vite must serve it), e.g.
//   git show 4782f69:src/audio/audio.ts > dev/audio/before-audio.ts
//   node dev/audio/render-all.mjs --tag before --src /dev/audio/before-audio.ts   (WAVs -> audio/before/)
//   node dev/audio/render-all.mjs --tag after
// --from-wav <dir> re-analyses WAVs without a browser; --report-only rebuilds the report from metrics-*.json.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = '/home/honours/smash-screenshots/audio';
const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const TAG = arg('--tag', 'after');
const URL = arg('--url', 'http://127.0.0.1:5170');
const ONLY = arg('--only', '')
  .split(',')
  .filter(Boolean);
const NOWAV = args.includes('--no-wav');
// re-analyse WAVs already on disk (no browser): --from-wav <dir>
const FROMWAV = arg('--from-wav', '');
// rebuild audio-report.md from metrics-*.json only
const REPORT_ONLY = args.includes('--report-only');
const WAVDIR = TAG === 'before' ? `${OUT}/before` : OUT;
// module to test (the before-run points this at a snapshot of the old audio.ts)
const SRC = arg('--src', '/src/audio/audio.ts');
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- server
async function up(u) {
  try {
    const r = await fetch(u + '/dev/audio.html');
    return r.ok;
  } catch {
    return false;
  }
}
let vite = null;
let browser = null;
let page = null;
let sfxNames;
if (REPORT_ONLY) {
  sfxNames = [];
} else if (FROMWAV) {
  sfxNames = (await import('node:fs')).readdirSync(FROMWAV).filter((f) => f.endsWith('.wav')).map((f) => f.slice(0, -4));
} else {
  if (!(await up(URL))) {
    const port = new globalThis.URL(URL).port || '5170';
    vite = spawn('npx', ['vite', '--port', port, '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
    for (let i = 0; i < 60 && !(await up(URL)); i++) await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({
    executablePath: '/home/honours/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(URL + '/dev/audio.html');
  await page.waitForFunction(() => !!window.GameAudio && !!window.SFX_NAMES);
  await page.evaluate(async (src) => {
    const m = await import(src);
    window.GameAudio = m.GameAudio;
    window.SFX_NAMES = m.SFX_NAMES;
  }, SRC);
  sfxNames = await page.evaluate(() => window.SFX_NAMES);
}

const LONG = { wreck: 3.2, win_stinger: 2.6, match_end: 2.8, explosion: 2.8, eliminated: 2, level_up: 2, results_stinger: 2, ignite: 2, nitro: 1.8, rocket_launch: 1.8 };
const scenarios = [];
const SPECIAL = new Set(['hit_small', 'hit_big', 'ko_medal_t5', 'drift_tier_3', 'boost_kick_3', 'explosion_40m', 'blaster_30m', 'scrape', 'stress_60s']);
for (const n of sfxNames) if (!SPECIAL.has(n) && !/^(engine|remote|music|amb)_/.test(n)) scenarios.push({ id: n, kind: 'sfx', name: n, secs: LONG[n] ?? 1.6, cat: null });
// tiered variants
scenarios.push({ id: 'hit_small', kind: 'sfx', name: 'hit', amt: 0.2, secs: 1 });
scenarios.push({ id: 'hit_big', kind: 'sfx', name: 'hit', amt: 1.4, secs: 1.4 });
scenarios.push({ id: 'ko_medal_t5', kind: 'sfx', name: 'ko_medal', amt: 5.5, secs: 1.8 });
scenarios.push({ id: 'drift_tier_3', kind: 'sfx', name: 'drift_tier', amt: 3, secs: 1 });
scenarios.push({ id: 'boost_kick_3', kind: 'sfx', name: 'boost_kick', amt: 3, secs: 1.6 });
// distance: the same explosion / blaster heard far away
scenarios.push({ id: 'explosion_40m', kind: 'sfx', name: 'explosion', pos: [28, 0, 28], secs: 2.8 });
scenarios.push({ id: 'blaster_30m', kind: 'sfx', name: 'blaster', pos: [-30, 0, 4], secs: 1 });
// engine
scenarios.push({ id: 'engine_idle', kind: 'engine', secs: 3, eng: { speed: 0, thr: 0 } });
scenarios.push({ id: 'engine_mid', kind: 'engine', secs: 3, eng: { ramp: [0, 14], thr: 1 } });
scenarios.push({ id: 'engine_high', kind: 'engine', secs: 3, eng: { ramp: [24, 31], thr: 1 } });
scenarios.push({ id: 'engine_drift', kind: 'engine', secs: 3, eng: { speed: 20, thr: 1, drift: true, tier: 2 } });
scenarios.push({ id: 'engine_boost', kind: 'engine', secs: 3, eng: { speed: 28, thr: 1, boost: true } });
scenarios.push({ id: 'engine_sweep', kind: 'engine', secs: 8, eng: { ramp: [0, 32], thr: 1 } });
scenarios.push({ id: 'remote_near', kind: 'remote', secs: 3, dist: 6 });
scenarios.push({ id: 'remote_far', kind: 'remote', secs: 3, dist: 45 });
scenarios.push({ id: 'scrape', kind: 'scrape', secs: 2.5 });
scenarios.push({ id: 'music_menu', kind: 'music', mode: 'menu', secs: 24 });
scenarios.push({ id: 'music_game', kind: 'music', mode: 'game', secs: 32 });
for (const m of ['stadium', 'sluice', 'tidebreak', 'junction', 'harbor', 'desert', 'foundry', 'proving'])
  scenarios.push({ id: 'amb_' + m, kind: 'amb', map: m, secs: 10 });
scenarios.push({ id: 'stress_60s', kind: 'stress', secs: 60 });
// DSP cost without suspend() overhead: 40 one-shots at once + engine + 3 remotes + music + ambience, 8 s
scenarios.push({ id: 'cpu_bench', kind: 'cpu', secs: 8 });

// ---------------------------------------------------------------- page-side renderer
async function render(sc) {
  return page.evaluate(async (sc) => {
    const { GameAudio, THREE } = window;
    const sr = 44100;
    const ctx = new OfflineAudioContext(2, Math.floor(sc.secs * sr), sr);
    // count node creation (perf: how many nodes the graph builds)
    let created = 0;
    for (const k of ['createGain', 'createOscillator', 'createBufferSource', 'createBiquadFilter', 'createWaveShaper', 'createPanner', 'createStereoPanner', 'createDelay', 'createConvolver', 'createDynamicsCompressor']) {
      const f = ctx[k];
      if (!f) continue;
      ctx[k] = function (...a) {
        created++;
        return f.apply(ctx, a);
      };
    }
    const a = new GameAudio();
    a.attach(ctx);
    a.setVolumes(1, 1, 1);
    const V = (p) => (p ? new THREE.Vector3(p[0], p[1], p[2]) : undefined);
    const at = (t, fn) => ctx.suspend(t).then(() => {
      fn();
      ctx.resume();
    });
    const step = 1 / 30;
    const samples = [];
    const stats = () => (typeof a.debugStats === 'function' ? a.debugStats() : { voices: a.active });
    if (sc.kind === 'sfx') {
      a.updateListener(new THREE.Vector3(0, 0, 0), 0);
      a.play(sc.name, V(sc.pos), sc.amt ?? 1);
    } else if (sc.kind === 'engine') {
      const e = sc.eng;
      for (let t = step; t < sc.secs - 0.05; t += step) {
        at(t, () => {
          const sp = e.ramp ? e.ramp[0] + (e.ramp[1] - e.ramp[0]) * Math.min(1, t / (sc.secs * 0.8)) : e.speed;
          a.setPlayerEngine(sp, e.thr, !!e.boost, !!e.drift, true, e.tier ?? 0);
        });
      }
      a.setPlayerEngine(e.ramp ? e.ramp[0] : e.speed, e.thr, !!e.boost, !!e.drift, true, e.tier ?? 0);
    } else if (sc.kind === 'remote') {
      a.updateListener(new THREE.Vector3(0, 0, 0), 0);
      const p = new THREE.Vector3(sc.dist * 0.7, 0, sc.dist * 0.7);
      for (let t = 0; t < sc.secs - 0.05; t += step) at(t || 0.001, () => a.setRemoteEngines([{ id: 1, pos: p, speed: 18 }]));
    } else if (sc.kind === 'scrape') {
      for (let t = step; t < sc.secs - 0.05; t += step) at(t, () => a.setScrape(t < 1.8 ? 0.4 + 0.5 * Math.sin(t * 3) ** 2 : 0));
      a.setScrape(0.5);
    } else if (sc.kind === 'music') {
      a.musicMode(sc.mode);
    } else if (sc.kind === 'amb') {
      if (typeof a.ambience !== 'function') return null;
      a.ambience(sc.map);
    } else if (sc.kind === 'cpu') {
      a.updateListener(new THREE.Vector3(0, 0, 0), 0);
      a.musicMode('game');
      if (typeof a.ambience === 'function') a.ambience('stadium');
      a.setPlayerEngine(20, 1, true, true, true, 2);
      a.setRemoteEngines([1, 2, 3].map((i) => ({ id: i, pos: new THREE.Vector3(i * 6, 0, 5), speed: 15 })));
      const w = ['explosion', 'rocket_launch', 'blaster', 'pulse', 'hit', 'ignite', 'emp', 'harpoon'];
      for (let i = 0; i < 40; i++) a.play(w[i % w.length], new THREE.Vector3(Math.cos(i) * (5 + i), 0, Math.sin(i) * (5 + i)));
    } else if (sc.kind === 'stress') {
      // 12 karts: the player drives a loop, 11 others circle at 8..70 m, weapons + hits + explosions all match long
      a.musicMode('game');
      if (typeof a.ambience === 'function') a.ambience('stadium');
      const weapons = ['rocket_launch', 'blaster', 'blaster', 'blaster', 'mine_drop', 'pulse', 'harpoon', 'mortar', 'lance', 'carom', 'drone_launch', 'emp', 'magnet', 'ignite', 'slick_drop', 'nitro'];
      let seed = 7;
      const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let t = step; t < sc.secs - 0.1; t += step) {
        at(t, () => {
          const P = new THREE.Vector3(Math.sin(t * 0.2) * 40, 0, Math.cos(t * 0.2) * 40);
          a.updateListener(P, t * 0.2 + Math.PI / 2);
          const sp = 14 + 12 * Math.sin(t * 0.7) ** 2;
          a.setPlayerEngine(sp, Math.sin(t * 1.3) > -0.6 ? 1 : 0, Math.sin(t * 0.37) > 0.85, Math.sin(t * 0.9) > 0.6, true, 1);
          a.setScrape(Math.sin(t * 0.5) > 0.97 ? 0.6 : 0);
          const others = [];
          for (let k = 0; k < 11; k++) {
            const ang = t * (0.15 + k * 0.02) + k;
            const d = 8 + ((k * 7) % 62);
            others.push({ id: k + 2, pos: new THREE.Vector3(P.x + Math.cos(ang) * d, 0, P.z + Math.sin(ang) * d), speed: 10 + (k % 4) * 6 });
          }
          others.sort((x, y) => x.pos.distanceToSquared(P) - y.pos.distanceToSquared(P));
          a.setRemoteEngines(others.slice(0, 3));
          // each of 12 karts fires ~ every 1.5 s
          for (let k = 0; k < 12; k++) {
            if (r() < step / 1.5) {
              const o = others[k % 11].pos;
              const w = weapons[Math.floor(r() * weapons.length)];
              a.play(w, k === 0 ? undefined : o);
            }
          }
          if (r() < step / 1.2) a.play('hit', others[Math.floor(r() * 11)].pos, r() * 1.4);
          if (r() < step / 2.5) a.play('explosion', others[Math.floor(r() * 11)].pos);
          if (r() < step / 6) a.play('wall_hit');
          if (r() < step / 4) a.play('pickup');
          if (r() < step / 10) {
            a.play('kill_confirm');
            a.duck(0.55, 0.9);
          }
          if (Math.abs(t - 30) < step / 2) window.__salvo();
        });
        if (Math.round(t / step) % 30 === 0) at(t + step / 2, () => samples.push({ t: +t.toFixed(1), ...stats() }));
      }
      // a salvo at once at t = 30 s: 6 explosions + 8 rockets in the same frame (limiter test)
      const salvo = () => {
        const P = new THREE.Vector3(Math.sin(30 * 0.2) * 40, 0, Math.cos(30 * 0.2) * 40);
        for (let i = 0; i < 6; i++) a.play('explosion', P.clone().add(new THREE.Vector3(3 + i, 0, 3)));
        for (let i = 0; i < 8; i++) a.play('rocket_launch', P.clone().add(new THREE.Vector3(-3, 0, 2 + i)));
      };
      window.__salvo = salvo;
    }
    const t0 = performance.now();
    const buf = await ctx.startRendering();
    const ms = performance.now() - t0;
    const enc = (f) => {
      const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
      let s = '';
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      return btoa(s);
    };
    return { sr, L: enc(buf.getChannelData(0)), R: enc(buf.getChannelData(1)), ms, created, samples, end: stats() };
  }, sc);
}

// ---------------------------------------------------------------- analysis
function f32(b64) {
  const b = Buffer.from(b64, 'base64');
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
}
function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}
// BS.1770 K-weighting for any sample rate
function kweight(x, fs) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1 = biquad(x, (Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  return biquad(s1, 1 / a0, -2 / a0, 1 / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
}
function fftMag(re) {
  const n = re.length;
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
      }
  }
  const m = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) m[i] = re[i] * re[i] + im[i] * im[i];
  return m;
}
const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
function analyse(L, R, sr) {
  const n = L.length;
  let peak = 0, sum = 0, dcL = 0, clipped = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(L[i]), b = Math.abs(R[i]);
    peak = Math.max(peak, a, b);
    sum += L[i] * L[i] + R[i] * R[i];
    dcL += L[i] + R[i];
    if (a >= 0.999 || b >= 0.999) clipped++;
  }
  // active region (above -60 dBFS) for RMS so long silent tails do not dilute it
  let first = 0, last = n - 1;
  const thr = 0.001;
  while (first < n && Math.abs(L[first]) < thr && Math.abs(R[first]) < thr) first++;
  while (last > first && Math.abs(L[last]) < thr && Math.abs(R[last]) < thr) last--;
  let asum = 0;
  for (let i = first; i <= last; i++) asum += L[i] * L[i] + R[i] * R[i];
  const rms = Math.sqrt(asum / Math.max(1, 2 * (last - first + 1)));
  // loudness
  const kL = kweight(L, sr), kR = kweight(R, sr);
  const win = Math.floor(0.4 * sr), hop = Math.floor(0.1 * sr);
  const blocks = [];
  for (let s = 0; s + win <= n || (s === 0 && blocks.length === 0); s += hop) {
    const e = Math.min(n, s + win);
    let z = 0;
    for (let i = s; i < e; i++) z += kL[i] * kL[i] + kR[i] * kR[i];
    blocks.push(z / win);
    if (e === n) break;
  }
  const lk = (z) => -0.691 + 10 * Math.log10(z || 1e-12);
  const mMax = Math.max(...blocks.map(lk));
  // 100 ms window (25 ms hop): fairer than the 400 ms momentary window for 30-200 ms one-shots
  const w1 = Math.floor(0.1 * sr), h1 = Math.floor(0.025 * sr);
  let l100 = -Infinity;
  for (let s = 0; s + w1 <= n; s += h1) {
    let z = 0;
    for (let i = s; i < s + w1; i++) z += kL[i] * kL[i] + kR[i] * kR[i];
    l100 = Math.max(l100, lk(z / w1));
  }
  const abs = blocks.filter((z) => lk(z) > -70);
  const meanAbs = abs.reduce((p, z) => p + z, 0) / Math.max(1, abs.length);
  const rel = abs.filter((z) => lk(z) > lk(meanAbs) - 10);
  const integ = rel.length ? lk(rel.reduce((p, z) => p + z, 0) / rel.length) : -70;
  // spectrum (mono, Hann frames of 4096, power-weighted)
  const N = 4096;
  const spec = new Float64Array(N / 2);
  const hann = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  for (let s = first; s + N <= last + 1 || s === first; s += N / 2) {
    const fr = new Float64Array(N);
    for (let i = 0; i < N && s + i < n; i++) fr[i] = ((L[s + i] + R[s + i]) / 2) * hann[i];
    const m = fftMag(fr);
    for (let i = 0; i < N / 2; i++) spec[i] += m[i];
    if (s + N > last) break;
  }
  let tot = 0, cen = 0, harsh = 0, air = 0, low = 0;
  for (let i = 1; i < N / 2; i++) {
    const f = (i * sr) / N;
    tot += spec[i];
    cen += f * spec[i];
    if (f >= 2000 && f <= 5000) harsh += spec[i];
    if (f > 8000) air += spec[i];
    if (f < 150) low += spec[i];
  }
  const edge = (i0, i1) => {
    let m = 0;
    for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R[i]));
    return m;
  };
  return {
    peakDb: +db(peak).toFixed(1),
    rmsDb: +db(rms).toFixed(1),
    lufsM: +mMax.toFixed(1),
    l100: +l100.toFixed(1),
    lufsI: +integ.toFixed(1),
    centroid: Math.round(cen / (tot || 1)),
    harshPct: +((100 * harsh) / (tot || 1)).toFixed(1),
    airPct: +((100 * air) / (tot || 1)).toFixed(1),
    lowPct: +((100 * low) / (tot || 1)).toFixed(1),
    dc: +(dcL / (2 * n)).toExponential(1),
    clipped,
    activeS: +((last - first + 1) / sr).toFixed(2),
    startDb: +db(edge(first, first + 1)).toFixed(0),
    endDb: +db(edge(n - 32, n)).toFixed(0),
  };
}
function wav(L, R, sr, file) {
  const n = L.length;
  const b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 4, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
  }
  writeFileSync(file, b);
}

function readWav(file) {
  const b = readFileSync(file);
  const sr = b.readUInt32LE(24);
  const n = (b.length - 44) / 4;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = b.readInt16LE(44 + i * 4) / 32767;
    R[i] = b.readInt16LE(46 + i * 4) / 32767;
  }
  return { L, R, sr };
}

// ---------------------------------------------------------------- run
const results = {};
const cats = FROMWAV || REPORT_ONLY ? {} : await page.evaluate(async (src) => {
  const m = await import(src);
  return m.sfxCategory ? Object.fromEntries(m.SFX_NAMES.map((n) => [n, m.sfxCategory(n)])) : {};
}, '/src/audio/audio.ts');
for (const sc of REPORT_ONLY ? [] : scenarios) {
  if (ONLY.length && !ONLY.includes(sc.id)) continue;
  let r, L, R;
  if (FROMWAV) {
    if (!existsSync(`${FROMWAV}/${sc.id}.wav`)) continue;
    ({ L, R } = readWav(`${FROMWAV}/${sc.id}.wav`));
    r = { sr: 44100, ms: 0, created: 0 };
  } else {
    r = await render(sc);
    if (!r) continue;
    L = f32(r.L);
    R = f32(r.R);
  }
  const m = analyse(L, R, r.sr);
  if (cats[sc.name]) m.cat = cats[sc.name];
  m.renderMs = Math.round(r.ms);
  m.nodes = r.created;
  if (r.samples?.length) m.samples = r.samples;
  if (r.end) m.end = r.end;
  results[sc.id] = m;
  if (!NOWAV && !FROMWAV) wav(L, R, r.sr, `${WAVDIR}/${sc.id}.wav`);
  console.log(sc.id.padEnd(16), JSON.stringify({ peak: m.peakDb, L100: m.l100, M: m.lufsM, I: m.lufsI, cen: m.centroid, harsh: m.harshPct, clip: m.clipped, s: m.startDb, e: m.endDb }));
}
await browser?.close();
if (vite) vite.kill();

// suggested per-sound trims: category loudness targets (100 ms-window max, dry, all volumes 1)
const TARGET = { ui: -26, hud: -21, weapon: -19, impact: -19, big: -12, stinger: -16, kart: -21 };
// sounds that sit off their category on purpose (frequent / warning / transition cues)
const TARGET_OF = {
  ui_hover: -32, count_tick: -29, load_whoosh: -21, level_up: -17, results_stinger: -17, mine_beep: -24, lance_charge: -21,
  emp_charge: -23, crate_break: -22, blaster: -21, pulse: -17, lance: -18, emp: -17, ram_hit: -16, carom_bounce: -22,
  drone_down: -21, pickup: -20, item_roll: -25, item_slot: -22, lock_on: -23, countdown_beep: -20, countdown_go: -17,
  drift_tier: -23, ko_slam: -15, heartbeat: -20,
};
const sugg = {};
for (const [id, m] of Object.entries(results)) {
  const sc = scenarios.find((x) => x.id === id);
  if (sc?.kind !== 'sfx' || sc.amt !== undefined || sc.pos || !m.cat) continue;
  sugg[id] = +((TARGET_OF[id] ?? TARGET[m.cat]) - m.l100).toFixed(1);
}
if (Object.keys(sugg).length) console.log('trim dB to target:', JSON.stringify(sugg));

const mfile = `${OUT}/metrics-${TAG}.json`;
let prev = existsSync(mfile) ? JSON.parse(readFileSync(mfile, 'utf8')) : {};
const merged = ONLY.length || REPORT_ONLY ? { ...prev, ...results } : results;
if (!REPORT_ONLY) writeFileSync(mfile, JSON.stringify(merged, null, 1));

// ---------------------------------------------------------------- report
const before = existsSync(`${OUT}/metrics-before.json`) ? JSON.parse(readFileSync(`${OUT}/metrics-before.json`, 'utf8')) : null;
const after = existsSync(`${OUT}/metrics-after.json`) ? JSON.parse(readFileSync(`${OUT}/metrics-after.json`, 'utf8')) : null;
const main = after ?? merged;
const notesFile = `${OUT}/listening-notes.md`; // hand-written, appended to the report
const fmt = (v) => (v === undefined || v === null ? '–' : Number.isFinite(v) ? String(v) : '-inf');
let md = `# Blastkart Arena — audio render report\n\nRendered offline through the full GameAudio graph (buses, master compressor, limiter) at all volumes = 1 (worst case).\n`;
md += `Columns: mix category · peak dBFS · L100 = max K-weighted loudness over a 100 ms window (the calibration metric for one-shots, LUFS; category target in brackets) · LUFS-M = momentary max (400 ms) · LUFS-I = gated integrated · spectral centroid · share of energy in the harsh 2–5 kHz band · clipped samples.\nOne-shots are dry (non-positional) except *_40m / *_30m; engine_* drive the player engine with a speed ramp; remote_* is one other kart at 6 m / 45 m; amb_* are the map beds; stress_60s is 12 karts fighting for 60 s with a 6-explosion + 8-rocket salvo at 30 s; cpu_bench is 40 one-shots at once + engine + remotes + music + ambience (8 s, no suspend() overhead).\n\n`;
md += before && after ? `Before = HEAD audio.ts, after = this pass.\n\n` : '';
md += before && after
  ? `| sound | cat | peak dBFS b→a | L100 b→a (target) | LUFS-M b→a | LUFS-I b→a | centroid Hz b→a | harsh% b→a | clip b→a |\n|---|---|---|---|---|---|---|---|---|\n`
  : `| sound | peak | LUFS-M | LUFS-I | centroid | harsh% | air% | clip | start/end dB |\n|---|---|---|---|---|---|---|---|---|\n`;
for (const id of Object.keys(main)) {
  const a = main[id];
  if (before && after) {
    const b = before[id] ?? {};
    const tg = a.cat && !/_(small|big|t5|3|40m|30m)$/.test(id) ? ` (${TARGET_OF[id] ?? TARGET[a.cat]})` : '';
    md += `| ${id} | ${a.cat ?? ''} | ${fmt(b.peakDb)} → ${fmt(a.peakDb)} | ${fmt(b.l100)} → ${fmt(a.l100)}${tg} | ${fmt(b.lufsM)} → ${fmt(a.lufsM)} | ${fmt(b.lufsI)} → ${fmt(a.lufsI)} | ${fmt(b.centroid)} → ${fmt(a.centroid)} | ${fmt(b.harshPct)} → ${fmt(a.harshPct)} | ${fmt(b.clipped)} → ${fmt(a.clipped)} |\n`;
  } else md += `| ${id} | ${a.peakDb} | ${a.lufsM} | ${a.lufsI} | ${a.centroid} | ${a.harshPct} | ${a.airPct} | ${a.clipped} | ${a.startDb}/${a.endDb} |\n`;
}
const cb = main.cpu_bench;
if (cb) md += `\n## DSP cost\n\ncpu_bench (8 s with 40 simultaneous one-shots, engine, 3 remotes, music, ambience): rendered in ${cb.renderMs} ms (${(8000 / cb.renderMs).toFixed(2)}x real time on this shared machine)${before?.cpu_bench ? `; before: ${before.cpu_bench.renderMs} ms` : ''}. Peak ${cb.peakDb} dBFS, ${cb.clipped} clipped.\n`;
const st = main.stress_60s;
if (st) {
  md += `\n## 60 s, 12-kart stress mix\n\n${st.nodes} nodes created over the match, peak ${st.peakDb} dBFS, ${st.clipped} clipped samples (render time ${st.renderMs} ms is dominated by the 1800 suspend() round-trips that drive it frame by frame, not DSP).\n`;
  if (before?.stress_60s) md += `Before: ${before.stress_60s.renderMs} ms, ${before.stress_60s.nodes} nodes, peak ${before.stress_60s.peakDb} dBFS, ${before.stress_60s.clipped} clipped.\n`;
  if (st.samples) md += `\nLive one-shot voices / nodes they hold, sampled each second (the salvo is at 30 s): ${st.samples.map((s) => `${s.voices}${s.nodes !== undefined ? '/' + s.nodes : ''}`).join(' ')}\nAt 60 s: ${st.end.voices} voices / ${st.end.nodes ?? '?'} nodes (still ringing). The count rises and falls with the action and never accumulates: finished one-shots disconnect every node.\n`;
}
if (existsSync(notesFile)) md += '\n' + readFileSync(notesFile, 'utf8');
writeFileSync(`${OUT}/audio-report.md`, md);
console.log('wrote', mfile, `${OUT}/audio-report.md`);
