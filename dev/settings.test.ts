// Unit tests for the advanced settings: defaults / sanitize / migration (src/settings.ts), the audio bus gain math
// (busGains in src/audio/audio.ts), the chase camera framing multipliers (src/game/camera.ts) and the HUD
// visibility classes (src/ui/hudPrefs.ts). Runs in Node with the DOM stub.
//   npm run test:settings   (node dev/net/bundle.mjs dev/settings.test.ts)
import './net/domstub';
const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

const { loadSettings, sanitizeSettings, saveSettings, lowerGfxForFps, applyGfxTier } = await import('../src/settings');
const { busGains } = await import('../src/audio/audio');
const { cameraTuning, chaseFraming } = await import('../src/game/camera');
const { hudPrefClasses, hudScaleOf } = await import('../src/ui/hudPrefs');

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, ev = '') => { if (cond) pass++; else fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${ev ? '  — ' + ev : ''}`); };
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) < e;
const KEY = 'bka.settings.v1';

// ---- defaults keep today's behaviour
{
  mem.clear();
  const s = loadSettings() as any;
  ok('fresh: menu + match music default to the old Music default (0.5)', s.menuMusic === 0.5 && s.matchMusic === 0.5);
  ok('fresh: ambience 100%, not muted, muted in background', s.ambVol === 1 && s.muteAll === false && s.muteHidden === true);
  ok('fresh: camera distance 1, FOV +0, shake 100%', s.camDist === 1 && s.camFov === 0 && s.shake === 1);
  ok('fresh: HUD 100%, every HUD element on', s.hudScale === 1 && s.showMinimap && s.showFeed && s.showTags && s.showSpeed && s.showDmg);
  ok('fresh: the single Music field is gone', !('music' in s));
}

// ---- migration: the old single Music value seeds both new sliders
{
  mem.clear();
  mem.set(KEY, JSON.stringify({ name: 'Old', music: 0.3, defaultsV2: true, driftV3: true }));
  const s = loadSettings() as any;
  ok('old save: music 0.3 -> menu 0.3 + match 0.3', s.menuMusic === 0.3 && s.matchMusic === 0.3, `${s.menuMusic}/${s.matchMusic}`);
  ok('old save: music key dropped after migration', !('music' in s));
  saveSettings(s);
  ok('saved copy has no music key', !('music' in JSON.parse(mem.get(KEY)!)));
  mem.set(KEY, JSON.stringify({ name: 'New', music: 0.3, menuMusic: 0, matchMusic: 0.9, defaultsV2: true, driftV3: true }));
  const n = loadSettings() as any;
  ok('new save: explicit menu / match values win over a stale music', n.menuMusic === 0 && n.matchMusic === 0.9);
  const viaSan = sanitizeSettings({ ...n, menuMusic: undefined, matchMusic: undefined, music: 0.7 } as any) as any;
  ok('sanitize alone migrates music too', viaSan.menuMusic === 0.7 && viaSan.matchMusic === 0.7 && !('music' in viaSan));
}

// ---- sanitize: clamps + wrong types
{
  mem.clear();
  const base = loadSettings() as any;
  const s = sanitizeSettings({ ...base, camDist: 5, camFov: -50, shake: 2, hudScale: 0.1, ambVol: -1, menuMusic: 3, matchMusic: NaN, muteAll: 'yes', muteHidden: 0, showMinimap: 'x', showDmg: false } as any) as any;
  ok('camera distance clamped to 1.3', s.camDist === 1.3);
  ok('FOV offset clamped to -6', s.camFov === -6);
  ok('shake clamped to 1', s.shake === 1);
  ok('HUD size clamped to 0.8', s.hudScale === 0.8);
  ok('ambience clamped to 0', s.ambVol === 0);
  ok('menu music clamped to 1, NaN match music -> default', s.menuMusic === 1 && s.matchMusic === 0.5);
  ok('wrong-typed toggles fall back to defaults', s.muteAll === false && s.muteHidden === true && s.showMinimap === true);
  ok('a real false is kept', s.showDmg === false);
}

// ---- audio gain math
{
  const v = { master: 0.8, menuMusic: 0.5, matchMusic: 0.5, sfx: 0.9, ui: 1, engine: 1, amb: 1 };
  const fx = Math.pow(0.9, 1.5);
  const g = busGains(v, 'menu', false, false);
  ok('default master = 0.8^2', near(g.master, 0.64));
  ok('default music = 0.5^2 * 0.8 in the menu', near(g.music, 0.2));
  ok('default music identical in a match', near(busGains(v, 'game', false, false).music, 0.2));
  ok('effects / engines / ambience / ui unchanged', near(g.sfx, fx) && near(g.engine, fx * 0.67) && near(g.amb, fx) && near(g.ui, 1) && near(g.post, fx));
  const split = { ...v, menuMusic: 0, matchMusic: 1 };
  ok('menu music 0 silences the lobby music only', busGains(split, 'menu', false, false).music === 0 && near(busGains(split, 'game', false, false).music, 0.8));
  ok('music off mode follows the menu slider', busGains(split, 'off', false, false).music === 0);
  ok('ambience slider scales the beds (squared)', near(busGains({ ...v, amb: 0.5 }, 'game', false, false).amb, fx * 0.25));
  ok('ambience 0 leaves effects alone', busGains({ ...v, amb: 0 }, 'game', false, false).amb === 0 && near(busGains({ ...v, amb: 0 }, 'game', false, false).sfx, fx));
  ok('mute all: master 0', busGains(v, 'game', true, false).master === 0);
  ok('hidden (mute in background on): master 0', busGains(v, 'menu', false, true).master === 0);
  ok('mute keeps the slider gains (unmute restores)', near(busGains(v, 'game', true, false).music, 0.2));
}

// ---- camera framing
{
  const d = cameraTuning({} as any);
  ok('camera tuning defaults', d.dist === 1 && d.fov === 0 && d.shake === 1);
  const t = cameraTuning({ camDist: 9, camFov: 99, shake: -1 } as any);
  ok('camera tuning clamps', t.dist === 1.3 && t.fov === 10 && t.shake === 0);
  // the old formula (desktop mob 0 and phone mob 1) must be untouched at default prefs
  for (const mb of [0, 0.5, 1]) {
    for (const [sk, boost] of [[0, false], [0.7, true], [1, false]] as [number, boolean][]) {
      const f = chaseFraming(mb, sk, boost, 1, d);
      const dist = 5.9 + mb * 1.5 + sk * (0.5 + mb * 0.3) + (boost ? 0.35 : 0);
      const height = 2.55 + mb * 1.0 + sk * 0.2;
      const fov = 62 + mb * 3 + sk * (5 - mb * 2) + (boost ? 4 - mb : 0);
      ok(`default framing unchanged mob=${mb} speed=${sk} boost=${boost}`, near(f.dist, dist) && near(f.height, height) && near(f.fov, fov));
    }
  }
  const base = chaseFraming(1, 0.5, false, 1, d);
  const far = chaseFraming(1, 0.5, false, 1, { dist: 1.3, fov: 0, shake: 1 });
  ok('distance 1.3 pulls the camera 1.3x back and up', near(far.dist, base.dist * 1.3) && near(far.height, base.height * 1.3));
  ok('distance multiplies the death-cam zoom', near(chaseFraming(1, 0.5, false, 1.5, { dist: 1.3, fov: 0, shake: 1 }).dist, base.dist * 1.95));
  ok('FOV offset adds degrees', near(chaseFraming(1, 0.5, false, 1, { dist: 1, fov: 8, shake: 1 }).fov, base.fov + 8));
}

// ---- HUD prefs
{
  mem.clear();
  const s = loadSettings() as any;
  ok('default HUD: no hide classes', hudPrefClasses(s).length === 0);
  const off = hudPrefClasses({ ...s, showMinimap: false, showFeed: false, showTags: false, showSpeed: false, showDmg: false });
  ok('all off: five hide classes', ['bk-hide-mini', 'bk-hide-feed', 'bk-hide-tags', 'bk-hide-speed', 'bk-hide-dmg'].every((c) => off.includes(c)), off.join(' '));
  ok('HUD scale clamps', hudScaleOf({ hudScale: 2 } as any) === 1.2 && hudScaleOf({ hudScale: 0 } as any) === 0.8 && hudScaleOf({} as any) === 1);
}

// ---- frame-rate floor: what gets lowered when a device cannot hold 30 fps
{
  const s = sanitizeSettings({});
  ok('floor: stock Medium steps to Low first', s.gfxTier === 'medium' && lowerGfxForFps(s) === 'tier' && s.gfxTier === 'low' && s.shadows === 'off' && s.gfxPreset === 'auto');
  const r0 = s.resScale;
  ok('floor: on Low the render resolution drops next', lowerGfxForFps(s) === 'res' && s.resScale < r0 && s.gfxTier === 'low');
  for (let i = 0; i < 10; i++) lowerGfxForFps(s);
  ok('floor: resolution never below 50 %, then nothing left to lower', s.resScale === 50 && lowerGfxForFps(s) === null);
  ok('floor: lowered settings survive a save / load round trip', sanitizeSettings(JSON.parse(JSON.stringify(s))).resScale === 50 && sanitizeSettings(JSON.parse(JSON.stringify(s))).gfxTier === 'low');
  const u = sanitizeSettings({});
  applyGfxTier(u, 'ultra');
  u.gfxPreset = 'auto';
  ok('floor: Auto on Ultra steps one tier at a time', lowerGfxForFps(u) === 'tier' && u.gfxTier === 'high' && lowerGfxForFps(u) === 'tier' && u.gfxTier === 'medium');
  for (const preset of ['high', 'ultra', 'custom'] as const) {
    const h = sanitizeSettings({});
    applyGfxTier(h, 'high');
    h.gfxPreset = preset;
    ok(`floor: a ${preset} preset the player picked is left alone`, lowerGfxForFps(h) === null && h.gfxTier === 'high');
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
