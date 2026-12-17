// Blastkart Arena - fully procedural audio (Web Audio API only, no sample files).
//
// Bus graph (every bus has its own gain; the user sliders drive them):
//
//   one-shot voice -> [air lowpass -> panner]  -> sfxBus ----\
//   player engine / squeal / boost / remotes   -> engineBus --+-> tame (de-harsh EQ, "Reduce harsh sounds") -\
//   ambience bed                               -> ambBus -----------------------------------------------------+-> mix
//   music session -> musicBus -> musicDuck (event ducking) -------------------------------------------------/   |
//   reverb send (generated IR) -------------------------------------------------------------------------------/   |
//                                                                                    muffle lowpass (death) <--/
//   uiBus -> uiTame ------------------------------------------\                                |
//   post (death ring / glass crack: clear of the muffle) ------+-> glue compressor -> limiter -> soft clip -> master -> out
//
// Mix rules: every SfxName has a category (ui / hud / weapon / impact / big / stinger / kart) with a loudness target;
// TRIM holds per-sound gains measured offline (dev/audio/render-all.mjs) so each one lands on its category target.
// Voices are capped per sound and globally, with voice stealing (oldest, lowest priority first, faded out).
import * as THREE from 'three';
import type { Quality } from '../settings';

export type SfxName =
  | 'load_whoosh' | 'results_stinger' | 'count_tick' | 'level_up'
  | 'rocket_launch' | 'blaster' | 'mine_drop' | 'mine_beep' | 'pulse' | 'shield_up' | 'shield_hit'
  | 'nitro' | 'explosion' | 'hit' | 'pickup' | 'wall_hit' | 'kill_confirm' | 'eliminated' | 'respawn'
  | 'countdown_beep' | 'countdown_go' | 'ui_click' | 'ui_hover' | 'match_end' | 'win_stinger'
  | 'harpoon' | 'reel_hit' | 'slick_drop' | 'ignite' | 'lance_charge' | 'lance' | 'mortar' | 'ram_on' | 'ram_hit' | 'lock_on' | 'incoming' | 'item_roll' | 'item_slot' | 'mount_click'
  | 'drift_tier' | 'boost_kick' | 'ko_slam' | 'heartbeat' | 'crate_break'
  | 'carom' | 'carom_bounce' | 'drone_launch' | 'drone_down' | 'emp_charge' | 'emp' | 'magnet' | 'steal'
  | 'wreck' | 'ko_medal';

export const SFX_NAMES: SfxName[] = [
  'load_whoosh', 'results_stinger', 'count_tick', 'level_up',
  'rocket_launch', 'blaster', 'mine_drop', 'mine_beep', 'pulse', 'shield_up', 'shield_hit', 'nitro',
  'explosion', 'hit', 'pickup', 'wall_hit', 'kill_confirm', 'eliminated', 'respawn', 'countdown_beep',
  'countdown_go', 'ui_click', 'ui_hover', 'match_end', 'win_stinger',
  'harpoon', 'reel_hit', 'slick_drop', 'ignite', 'lance_charge', 'lance', 'mortar', 'ram_on', 'ram_hit', 'lock_on', 'incoming', 'item_roll', 'item_slot', 'mount_click',
  'drift_tier', 'boost_kick', 'ko_slam', 'heartbeat', 'crate_break',
  'carom', 'carom_bounce', 'drone_launch', 'drone_down', 'emp_charge', 'emp', 'magnet', 'steal',
  'wreck', 'ko_medal',
];

export type MusicMode = 'menu' | 'game' | 'off';
/** Which bus a one-shot plays on: world/game effects ('sfx') or interface ('ui': UI volume, never muffled). */
export type AudioBus = 'sfx' | 'ui';

/** Subset of Settings the audio reads (see applySettings). */
export interface AudioSettings {
  master: number;
  menuMusic: number;
  matchMusic: number;
  sfx: number;
  uiVol?: number;
  engineVol?: number;
  ambVol?: number;
  muteAll?: boolean;
  /** silence while the tab / app is in the background (default on) */
  muteHidden?: boolean;
  reduceHarsh?: boolean;
}

/** Slider values 0..1 the buses are driven from. */
export interface BusVolumes {
  master: number;
  menuMusic: number;
  matchMusic: number;
  sfx: number;
  ui: number;
  engine: number;
  amb: number;
}

/**
 * Bus gains from the sliders. Squared taper everywhere (equal steps feel like equal loudness steps); effects
 * keep a 1.5 power so the default (0.9) sits where it always did. The music bus follows the menu slider outside
 * a match and the match slider in one. `muted` (Mute all) and `hidden` (tab in the background with
 * "Mute in background" on) zero only the master, so unmuting restores every bus as it was.
 */
export function busGains(v: BusVolumes, mode: MusicMode, muted: boolean, hidden: boolean) {
  const sq = (x: number) => x * x;
  const fx = Math.pow(v.sfx, 1.5);
  return {
    master: muted || hidden ? 0 : sq(v.master),
    music: sq(mode === 'game' ? v.matchMusic : v.menuMusic) * 0.8,
    sfx: fx,
    engine: fx * sq(v.engine) * 0.67, // engines sit ~4 dB under the weapons
    amb: fx * sq(v.amb),
    ui: sq(v.ui),
    post: fx,
  };
}

// ---------------- mix categories ----------------
type Cat = 'ui' | 'hud' | 'weapon' | 'impact' | 'big' | 'stinger' | 'kart';
interface CatSpec {
  bus: AudioBus;
  /** voice-steal priority (higher survives) */
  pri: number;
  /** random level variation, +-dB */
  volVar: number;
}
const CATS: Record<Cat, CatSpec> = {
  ui: { bus: 'ui', pri: 4, volVar: 0.5 },
  hud: { bus: 'ui', pri: 5, volVar: 0 },
  weapon: { bus: 'sfx', pri: 3, volVar: 1.5 },
  impact: { bus: 'sfx', pri: 3, volVar: 1.5 },
  big: { bus: 'sfx', pri: 6, volVar: 1 },
  stinger: { bus: 'sfx', pri: 6, volVar: 0 },
  kart: { bus: 'sfx', pri: 4, volVar: 0.5 },
};
const CAT_OF: Record<SfxName, Cat> = {
  ui_click: 'ui', ui_hover: 'ui', count_tick: 'ui', mount_click: 'ui', load_whoosh: 'ui', level_up: 'ui', results_stinger: 'ui',
  item_roll: 'hud', item_slot: 'hud', lock_on: 'hud', incoming: 'hud', countdown_beep: 'hud', countdown_go: 'hud',
  rocket_launch: 'weapon', blaster: 'weapon', mine_drop: 'weapon', mine_beep: 'weapon', pulse: 'weapon', shield_up: 'weapon',
  nitro: 'weapon', harpoon: 'weapon', slick_drop: 'weapon', ignite: 'weapon', lance_charge: 'weapon', lance: 'weapon',
  mortar: 'weapon', ram_on: 'weapon', carom: 'weapon', drone_launch: 'weapon', emp_charge: 'weapon', emp: 'weapon',
  magnet: 'weapon', steal: 'weapon',
  hit: 'impact', wall_hit: 'impact', shield_hit: 'impact', reel_hit: 'impact', ram_hit: 'impact', carom_bounce: 'impact',
  drone_down: 'impact', crate_break: 'impact', pickup: 'impact',
  explosion: 'big', wreck: 'big', ko_slam: 'big', eliminated: 'big',
  kill_confirm: 'stinger', ko_medal: 'stinger', win_stinger: 'stinger', match_end: 'stinger', respawn: 'stinger',
  drift_tier: 'kart', boost_kick: 'kart', heartbeat: 'kart',
};
/** Mix category of a sound (dev tools / loudness report). */
export const sfxCategory = (n: SfxName): Cat => CAT_OF[n];
/** simultaneous voices per sound (oldest is stolen past this) */
const CAP: Partial<Record<SfxName, number>> = {
  blaster: 6, explosion: 5, hit: 6, ui_hover: 2, ui_click: 3, mine_beep: 3, lock_on: 2, incoming: 2, lance_charge: 2,
  item_roll: 2, count_tick: 3, wall_hit: 3, heartbeat: 2, wreck: 1, win_stinger: 1, match_end: 1, results_stinger: 1,
  countdown_beep: 2, countdown_go: 1, load_whoosh: 1,
};
/** minimum seconds between two starts of the same sound */
const GAP: Partial<Record<SfxName, number>> = { ui_hover: 0.045, blaster: 0.03, count_tick: 0.03, hit: 0.02, wall_hit: 0.06, pickup: 0.04 };
const MAX_VOICES = 40;
/**
 * Per-sound trim (linear) so every sound lands on its category loudness target. Measured with
 * dev/audio/render-all.mjs (momentary-max LUFS of the dry sound, all volumes 1). 1 = untouched.
 */
// measured 2026-12-17 (targets: ui -26, hud -21, weapon / impact -19, big -12, stinger -16, kart -21; see TARGET_OF
// in render-all.mjs for the sounds that sit off their category on purpose)
const TRIM: Partial<Record<SfxName, number>> = {
  load_whoosh: 0.32, results_stinger: 1.23, count_tick: 7.00, level_up: 0.93, rocket_launch: 0.72, blaster: 1.12,
  mine_drop: 1.10, mine_beep: 1.04, pulse: 0.72, shield_up: 0.62, shield_hit: 0.75, nitro: 0.83, explosion: 0.65,
  hit: 0.62, pickup: 0.74, wall_hit: 1.01, kill_confirm: 0.72, eliminated: 0.69, respawn: 0.97, countdown_beep: 0.37,
  countdown_go: 0.39, ui_click: 2.57, ui_hover: 4.62, match_end: 0.65, win_stinger: 0.54, harpoon: 1.20,
  reel_hit: 1.41, slick_drop: 0.95, ignite: 0.40, lance_charge: 0.50, lance: 0.66, mortar: 0.70, ram_on: 0.50,
  ram_hit: 0.78, lock_on: 2.92, incoming: 0.80, item_roll: 3.16, item_slot: 2.37, mount_click: 2.69,
  drift_tier: 1.95, boost_kick: 1.55, ko_slam: 1.14, heartbeat: 0.75, crate_break: 4.32, carom: 0.95,
  carom_bounce: 1.82, drone_launch: 1.02, drone_down: 1.86, emp_charge: 1.86, emp: 0.50, magnet: 1.30, steal: 1.35,
  wreck: 0.73, ko_medal: 1.4,
};

/** map id -> ambience bed */
export type AmbienceKind = 'crowd' | 'water' | 'surf' | 'city' | 'wind' | 'industrial' | 'harbor';
/** per-bed level: every bed lands near -33 LUFS (integrated, all volumes 1), well under the game */
const AMB_GAIN: Record<AmbienceKind, number> = { crowd: 1.17, water: 0.87, surf: 0.75, city: 0.83, harbor: 1.12, wind: 1.38, industrial: 0.9 };
const MAP_AMBIENCE: Record<string, AmbienceKind> = {
  stadium: 'crowd', sluice: 'water', tidebreak: 'surf', junction: 'city', harbor: 'harbor', desert: 'wind', foundry: 'industrial', proving: 'wind',
};

export interface RemoteEngineInfo {
  id: string | number;
  pos: THREE.Vector3;
  speed: number;
}

interface Voice {
  t: number;
  r: number; // random pitch factor
  out: GainNode;
  panner?: PannerNode;
  end: number;
  last?: AudioScheduledSourceNode;
  extra: AudioNode[];
  /** every scheduled source (voice stealing stops them all) */
  srcs?: AudioScheduledSourceNode[];
  name?: SfxName;
  pri?: number;
  dead?: boolean;
}

interface ToneOpts {
  type?: OscillatorType | 'pulse';
  f: number;
  f2?: number;
  sweep?: number;
  at?: number;
  dur: number;
  g: number;
  a?: number;
  dest?: AudioNode;
  detune?: number;
  vib?: [number, number]; // rate Hz, depth cents
  hold?: number; // sustain before decay
}

interface NoiseOpts {
  type: BiquadFilterType;
  f: number;
  f2?: number;
  sweep?: number;
  q?: number;
  at?: number;
  dur: number;
  g: number;
  a?: number;
  hold?: number;
  dest?: AudioNode;
}

interface MusicSession {
  mode: 'menu' | 'game';
  out: GainNode;
  duck: GainNode;
  delayIn: GainNode;
  verbIn: GainNode;
  step: number;
  next: number;
  bpm: number;
}

interface RemoteSlot {
  id: string | number | null;
  o1: OscillatorNode;
  o2: OscillatorNode;
  sub: OscillatorNode;
  lp: BiquadFilterNode;
  g: GainNode;
  panner: PannerNode;
}

interface AmbBed {
  kind: AmbienceKind;
  out: GainNode;
  srcs: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  /** crowd only: swell gain for big moments */
  swell?: GainNode;
}

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

// ---------------- composition data (original) ----------------
// In-game: A minor, 128 BPM. 8-bar progression Am F C G | Am F Dm E
const GAME_CHORDS: { bass: number; pad: number[] }[] = [
  { bass: 33, pad: [57, 60, 64] }, // Am
  { bass: 29, pad: [57, 60, 65] }, // F
  { bass: 36, pad: [55, 60, 64] }, // C
  { bass: 31, pad: [55, 59, 62] }, // G
  { bass: 33, pad: [57, 60, 64] }, // Am
  { bass: 29, pad: [57, 60, 65] }, // F
  { bass: 38, pad: [57, 62, 65] }, // Dm
  { bass: 28, pad: [56, 59, 64] }, // E
];
const GAME_LEAD: number[][] = [
  [69, 0, 0, 72, 0, 0, 76, 0, 74, 0, 72, 0, 74, 0, 76, 0],
  [77, 0, 0, 76, 0, 0, 72, 0, 69, 0, 0, 0, 72, 0, 74, 0],
  [76, 0, 0, 79, 0, 0, 76, 0, 72, 0, 74, 0, 76, 0, 0, 0],
  [74, 0, 0, 71, 0, 0, 67, 0, 71, 0, 74, 0, 79, 0, 0, 0],
  [81, 0, 0, 79, 0, 0, 76, 0, 72, 0, 76, 0, 79, 0, 81, 0],
  [77, 0, 0, 76, 0, 0, 77, 0, 81, 0, 0, 0, 77, 0, 76, 0],
  [74, 0, 0, 77, 0, 0, 81, 0, 77, 0, 74, 0, 72, 0, 74, 0],
  [76, 0, 0, 80, 0, 0, 83, 0, 80, 0, 0, 76, 0, 0, 0, 0],
];
// Menu: relaxed 90 BPM, Fmaj7 Em7 Dm7 Cmaj7
const MENU_CHORDS: { bass: number; pad: number[] }[] = [
  { bass: 41, pad: [60, 64, 65, 69] },
  { bass: 40, pad: [59, 62, 64, 67] },
  { bass: 38, pad: [57, 60, 62, 65] },
  { bass: 36, pad: [55, 59, 60, 64] },
];
const MENU_ARP = [0, 2, 1, 3, 2, 1, 3, 2];

// gear top-speeds (m/s) for the fake gearbox
const GEARS = [7, 11.5, 16, 20.5, 25, 32];

export class GameAudio {
  ctx: BaseAudioContext | null = null;
  private offline = false;
  private quality: Quality = 'high';

  private mix!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private uiBus!: GainNode;
  private engineBus!: GainNode;
  private ambBus!: GainNode;
  /** de-harsh EQ on the world buses: [presence dip, high shelf, lowpass]; deepened by "Reduce harsh sounds" */
  private tame: BiquadFilterNode[] = [];
  private uiTame: BiquadFilterNode[] = [];
  private harsh = false;
  private amb: AmbBed | null = null;
  private ambWant: string | null = null;
  /** live one-shot voices (oldest first) */
  private live: Voice[] = [];
  private liveNodes = 0;
  /** the game paused the context (pause menu): tab focus / taps must not resume it */
  private userPaused = false;
  private hiddenPaused = false;
  private primed = false;
  /** category of the one-shot being built */
  private cur: CatSpec = CATS.weapon;
  private curName: SfxName | null = null;
  private forceBus: AudioBus | null = null;
  /** event ducking on the music only (big hits, kills, death) */
  private musicDuck!: GainNode;
  /** wall-scrape grind loop (player), built lazily */
  private scr: { g: GainNode; bp: BiquadFilterNode } | null = null;
  /** intensity for the one-shot being built (play(name, pos, amt)) */
  private amt = 1;
  private masterVol!: GainNode;
  /** world muffle (death): lowpass on the whole mix, wide open (20 kHz) normally */
  private muffleLp: BiquadFilterNode | null = null;
  /** after the muffle filter: sounds routed here stay clear while the world is muffled (death ring) */
  private post: AudioNode | null = null;
  private verbIn!: GainNode;
  private noiseBuf!: AudioBuffer;
  private pulseWave!: PeriodicWave;
  private shapers = new Map<number, Float32Array<ArrayBuffer>>();

  private vol: BusVolumes = { master: 0.8, menuMusic: 0.5, matchMusic: 0.5, sfx: 0.9, ui: 1, engine: 1, amb: 1 };
  private muted = false;
  /** suspend / silence while the page is hidden (Settings > Mute in background) */
  private muteHidden = true;

  private listenerPos = new THREE.Vector3();
  private active = 0;
  private lastPlay = new Map<SfxName, number>();

  // music
  private mode: MusicMode = 'off';
  private session: MusicSession | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  // player engine
  private eng: {
    oscs: OscillatorNode[];
    f0Params: { p: AudioParam; mul: number }[];
    am: OscillatorNode;
    noiseBp: BiquadFilterNode;
    lp: BiquadFilterNode;
    body: BiquadFilterNode;
    gain: GainNode;
    squeal: GainNode;
    squealOsc: OscillatorNode[];
    squealBp: BiquadFilterNode;
    whoosh: GainNode;
    whooshBp: BiquadFilterNode;
    whine: OscillatorNode;
    whineG: GainNode;
    wind: GainNode;
    rpm: number;
    gear: number;
    shiftT: number;
    lastT: number;
    prevThrottle: number;
  } | null = null;

  private remotes: RemoteSlot[] = [];

  // ================= lifecycle =================

  /** Call on the first user gesture (click/keydown). Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) {
      const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      this.attach(new AC({ latencyHint: 'interactive' }));
      this.watchPage();
    }
    this.wake();
  }

  /**
   * Resume a context the browser suspended / interrupted (autoplay policy, iOS call / lock screen), unless the
   * game paused it or the tab is hidden. iOS Safari also needs one source started inside a gesture to unlock.
   */
  private wake() {
    const c = this.ctx as AudioContext | null;
    if (!c || this.offline) return;
    if (!this.primed) {
      this.primed = true;
      try {
        const s = c.createBufferSource();
        s.buffer = c.createBuffer(1, 1, c.sampleRate);
        s.connect(c.destination);
        s.start(0);
        s.onended = () => s.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (this.userPaused || this.bgMuted()) return;
    if (c.state !== 'running') c.resume().catch(() => {});
  }

  /** Suspend while the tab is hidden; resume on return and on any later gesture (iOS "interrupted" state). */
  private watchPage() {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      const c = this.ctx as AudioContext | null;
      if (!c || this.offline) return;
      this.applyVolumes(document.hidden); // master follows "Mute in background" (cut on hide, short fade back in)
      if (document.hidden) {
        if (this.muteHidden && c.state === 'running') {
          this.hiddenPaused = true;
          c.suspend().catch(() => {});
        }
      } else if (this.hiddenPaused) {
        this.hiddenPaused = false;
        if (!this.userPaused) c.resume().catch(() => {});
      }
    });
    const kick = () => this.wake();
    for (const ev of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(ev, kick, { capture: true, passive: true });
  }

  /** Build the graph on an existing context (used by unlock() and offline tests). */
  attach(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
    const c = ctx;

    // noise buffer (3 s white)
    const len = Math.floor(c.sampleRate * 3);
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

    // pulse wave (25 % duty)
    const N = 40;
    const re = new Float32Array(N);
    const im = new Float32Array(N);
    for (let n = 1; n < N; n++) re[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * 0.25);
    this.pulseWave = c.createPeriodicWave(re, im);

    // master chain: gentle glue compression, then a fast limiter and a soft clipper whose ceiling is 0.97,
    // so a dozen stacked explosions squash instead of clipping
    this.mix = c.createGain();
    const glue = c.createDynamicsCompressor();
    glue.threshold.value = -16;
    glue.knee.value = 12;
    glue.ratio.value = 2.5;
    glue.attack.value = 0.008;
    glue.release.value = 0.22;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 1;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.1;
    const clip = c.createWaveShaper();
    clip.curve = this.softClipCurve();
    clip.oversample = '2x';
    this.masterVol = c.createGain();
    this.muffleLp = c.createBiquadFilter();
    this.muffleLp.type = 'lowpass';
    this.muffleLp.frequency.value = 20000;
    this.muffleLp.Q.value = 0.7;
    const postSfx = c.createGain(); // clear-of-muffle sfx still follow the Effects volume
    postSfx.connect(glue);
    this.post = postSfx;
    this.mix.connect(this.muffleLp).connect(glue).connect(limiter).connect(clip).connect(this.masterVol).connect(c.destination);

    // de-harsh EQ: a small presence dip always on (synth sources pile up at 2-5 kHz); deeper + lowpass when reduced
    const makeTame = () => {
      const pk = c.createBiquadFilter();
      pk.type = 'peaking';
      pk.frequency.value = 3200;
      pk.Q.value = 0.9;
      const hs = c.createBiquadFilter();
      hs.type = 'highshelf';
      hs.frequency.value = 7000;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.5;
      pk.connect(hs).connect(lp);
      return [pk, hs, lp];
    };
    this.tame = makeTame();
    this.tame[2].connect(this.mix);
    this.uiTame = makeTame();
    this.uiTame[2].connect(glue);

    this.sfxBus = c.createGain();
    this.engineBus = c.createGain();
    this.ambBus = c.createGain();
    this.uiBus = c.createGain();
    this.musicBus = c.createGain();
    this.sfxBus.connect(this.tame[0]);
    this.engineBus.connect(this.tame[0]);
    this.ambBus.connect(this.mix);
    this.uiBus.connect(this.uiTame[0]);
    this.musicDuck = c.createGain();
    this.musicBus.connect(this.musicDuck).connect(this.mix);
    this.applyTame(true);

    // reverb from generated impulse
    const conv = c.createConvolver();
    conv.buffer = this.makeImpulse(2.4, 2.8);
    this.verbIn = c.createGain();
    const verbOut = c.createGain();
    verbOut.gain.value = 0.55;
    const verbHp = c.createBiquadFilter();
    verbHp.type = 'highpass';
    verbHp.frequency.value = 180;
    this.verbIn.connect(verbHp).connect(conv).connect(verbOut).connect(this.mix);

    this.applyVolumes(true);

    if (!this.offline) {
      this.timer = setInterval(() => this.tick(), 25);
    }
    if (this.mode !== 'off') {
      const m = this.mode;
      this.mode = 'off';
      this.musicMode(m);
    }
    if (this.ambWant) this.ambience(this.ambWant);
  }

  /** Slider volumes 0..1. `ui` (interface sounds) and `engine` (karts, relative to Effects) keep their value when omitted. */
  setVolumes(master: number, music: number, sfx: number, ui?: number, engine?: number) {
    const n = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : d);
    const m = n(music, 0.5);
    this.vol = { ...this.vol, master: n(master, 0.8), menuMusic: m, matchMusic: m, sfx: n(sfx, 0.9), ui: n(ui, this.vol.ui), engine: n(engine, this.vol.engine) };
    this.applyVolumes(false);
  }

  /** Apply every audio setting at once (volumes, mute switches, Reduce harsh sounds). */
  applySettings(s: AudioSettings) {
    const n = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : d);
    this.vol = {
      master: n(s.master, 0.8),
      menuMusic: n(s.menuMusic, 0.5),
      matchMusic: n(s.matchMusic, 0.5),
      sfx: n(s.sfx, 0.9),
      ui: n(s.uiVol, this.vol.ui),
      engine: n(s.engineVol, this.vol.engine),
      amb: n(s.ambVol, this.vol.amb),
    };
    this.muted = !!s.muteAll;
    const mh = s.muteHidden !== false;
    if (mh !== this.muteHidden) {
      this.muteHidden = mh;
      // switched off while hidden (rare): wake up; switched on while hidden: the next visibilitychange handles it
      if (!mh && this.hiddenPaused) {
        this.hiddenPaused = false;
        if (!this.userPaused && this.ctx && !this.offline) (this.ctx as AudioContext).resume().catch(() => {});
      }
    }
    this.applyVolumes(false);
    this.setReduceHarsh(!!s.reduceHarsh);
  }

  /** the page is hidden and the player wants it silent then */
  private bgMuted() {
    return this.muteHidden && typeof document !== 'undefined' && document.hidden;
  }

  /** "Reduce harsh sounds": deeper presence dip, a high shelf and a lowpass on the effect + interface buses. */
  setReduceHarsh(on: boolean) {
    if (on === this.harsh) return;
    this.harsh = on;
    this.applyTame(false);
  }

  private applyTame(instant: boolean) {
    if (!this.ctx || !this.tame.length) return;
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number) => (instant ? p.setValueAtTime(v, t) : p.setTargetAtTime(v, t, 0.05));
    for (const [pk, hs, lp] of [this.tame, this.uiTame]) {
      set(pk.gain, this.harsh ? -6 : -1.5);
      set(hs.gain, this.harsh ? -7 : 0);
      set(lp.frequency, this.harsh ? 6500 : 20000);
    }
  }

  setQuality(q: Quality) {
    this.quality = q;
    for (const s of this.remotes) s.panner.panningModel = q === 'high' ? 'HRTF' : 'equalpower';
  }

  /** Tap on the final output (for meters / scopes / tests). */
  analyser(): AnalyserNode | null {
    if (!this.ctx) return null;
    if (!this.an) {
      this.an = this.ctx.createAnalyser();
      this.an.fftSize = 2048;
      this.masterVol.connect(this.an);
    }
    return this.an;
  }
  private an: AnalyserNode | null = null;

  /** Pause/resume all audio (e.g. game pause menu). */
  suspend() {
    this.userPaused = true;
    if (this.ctx && !this.offline) (this.ctx as AudioContext).suspend().catch(() => {});
  }
  resume() {
    this.userPaused = false;
    if (this.bgMuted()) {
      this.hiddenPaused = true; // resumes when the tab comes back
      return;
    }
    if (this.ctx && !this.offline) (this.ctx as AudioContext).resume().catch(() => {});
  }

  /** Debug / perf: live one-shot voices, the nodes they hold, context state. */
  debugStats() {
    return { voices: this.live.length, nodes: this.liveNodes, state: this.ctx?.state ?? 'none', amb: this.amb?.kind ?? null };
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.ctx && !this.offline) (this.ctx as AudioContext).close().catch(() => {});
    this.ctx = null;
    this.eng = null;
    this.scr = null;
    this.remotes = [];
    this.session = null;
    this.an = null;
    this.amb = null;
    this.live = [];
    this.liveNodes = 0;
  }

  private applyVolumes(instant: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number) => {
      if (instant) p.setValueAtTime(v, t);
      else p.setTargetAtTime(v, t, 0.03);
    };
    const g = busGains(this.vol, this.mode, this.muted, this.bgMuted());
    set(this.masterVol.gain, g.master);
    set(this.musicBus.gain, g.music);
    set(this.sfxBus.gain, g.sfx);
    set(this.engineBus.gain, g.engine);
    set(this.ambBus.gain, g.amb);
    set(this.uiBus.gain, g.ui);
    if (this.post) set((this.post as GainNode).gain, g.post);
  }

  private tick() {
    if (!this.ctx) return;
    if (this.session) this.pump(this.ctx.currentTime + 0.2);
  }

  // ================= listener / positional =================

  updateListener(pos: THREE.Vector3, yaw: number) {
    this.listenerPos.copy(pos);
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const t = this.ctx.currentTime;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    if (L.positionX) {
      L.positionX.setTargetAtTime(pos.x, t, 0.02);
      L.positionY.setTargetAtTime(pos.y + 1, t, 0.02);
      L.positionZ.setTargetAtTime(pos.z, t, 0.02);
      L.forwardX.setTargetAtTime(fx, t, 0.02);
      L.forwardY.setTargetAtTime(0, t, 0.02);
      L.forwardZ.setTargetAtTime(fz, t, 0.02);
      L.upX.setValueAtTime(0, t);
      L.upY.setValueAtTime(1, t);
      L.upZ.setValueAtTime(0, t);
    } else {
      (L as any).setPosition(pos.x, pos.y + 1, pos.z);
      (L as any).setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  /**
   * Positional panner. One-shots use cheap equal-power panning (dozens can overlap); the 3 looping remote
   * engines get HRTF on High quality. Inverse distance: full level inside 7 m, about -19 dB at 60 m.
   */
  private makePanner(pos: THREE.Vector3, hrtf = false): PannerNode {
    const c = this.ctx!;
    const p = c.createPanner();
    p.panningModel = hrtf && this.quality === 'high' ? 'HRTF' : 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 7;
    p.rolloffFactor = 1.1;
    p.maxDistance = 250;
    this.setPannerPos(p, pos, false);
    return p;
  }

  private setPannerPos(p: PannerNode, pos: THREE.Vector3, smooth: boolean) {
    const t = this.ctx!.currentTime;
    if (p.positionX) {
      if (smooth) {
        p.positionX.setTargetAtTime(pos.x, t, 0.04);
        p.positionY.setTargetAtTime(pos.y + 0.6, t, 0.04);
        p.positionZ.setTargetAtTime(pos.z, t, 0.04);
      } else {
        p.positionX.setValueAtTime(pos.x, t);
        p.positionY.setValueAtTime(pos.y + 0.6, t);
        p.positionZ.setValueAtTime(pos.z, t);
      }
    } else {
      (p as any).setPosition(pos.x, pos.y + 0.6, pos.z);
    }
  }

  // ================= DSP helpers =================

  private softClipCurve() {
    const n = 4096;
    const curve = new Float32Array(n);
    const knee = 0.6;
    const room = 0.37;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const ax = Math.abs(x);
      const y = ax < knee ? ax : knee + room * Math.tanh((ax - knee) / room);
      curve[i] = Math.sign(x) * y;
    }
    return curve;
  }

  private driveCurve(k: number) {
    let c = this.shapers.get(k);
    if (c) return c;
    const n = 2048;
    c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    this.shapers.set(k, c);
    return c;
  }

  private makeImpulse(seconds: number, decay: number) {
    const c = this.ctx!;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // darken over time: one-pole lowpass whose coefficient falls with t
        const a = 0.65 - 0.5 * t;
        lp = lp + a * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * Math.pow(1 - t, decay);
      }
      // a few early reflections
      for (let k = 0; k < 6; k++) {
        const idx = Math.floor(c.sampleRate * (0.008 + k * 0.011 + ch * 0.003));
        if (idx < len) d[idx] += (k % 2 ? -1 : 1) * 0.5 * (1 - k / 7);
      }
    }
    return buf;
  }

  private shaper(dest: AudioNode, k: number, v?: Voice) {
    const s = this.ctx!.createWaveShaper();
    s.curve = this.driveCurve(k);
    s.connect(dest);
    v?.extra.push(s);
    return s;
  }

  private track(v: Voice, src: AudioScheduledSourceNode, stop: number) {
    src.stop(stop);
    v.srcs?.push(src);
    if (stop >= v.end) {
      v.end = stop;
      v.last = src;
    }
  }

  /** Click-free envelope: >= 1.5 ms attack from silence, exponential release to -80 dB before the source stops. */
  private env(p: AudioParam, t: number, a: number, g: number, hold: number, dur: number) {
    a = Math.max(0.0015, a);
    p.setValueAtTime(0.0001, t);
    p.linearRampToValueAtTime(g, t + a);
    if (hold > 0) p.setValueAtTime(g, t + a + hold);
    p.exponentialRampToValueAtTime(0.0001, t + Math.max(a + hold + 0.005, dur));
  }

  private tone(v: Voice, o: ToneOpts) {
    const c = this.ctx!;
    const t = v.t + (o.at ?? 0);
    const osc = c.createOscillator();
    if (o.type === 'pulse') osc.setPeriodicWave(this.pulseWave);
    else osc.type = o.type ?? 'sine';
    const f = o.f * v.r;
    osc.frequency.setValueAtTime(f, t);
    if (o.f2 !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f2 * v.r), t + (o.sweep ?? o.dur));
    if (o.detune) osc.detune.value = o.detune;
    const g = c.createGain();
    this.env(g.gain, t, o.a ?? 0.002, o.g, o.hold ?? 0, o.dur);
    osc.connect(g).connect(o.dest ?? v.out);
    v.extra.push(g);
    if (o.vib) {
      const l = c.createOscillator();
      l.frequency.value = o.vib[0];
      const lg = c.createGain();
      lg.gain.value = o.vib[1];
      l.connect(lg).connect(osc.detune);
      l.start(t);
      l.stop(t + o.dur + 0.05);
      v.extra.push(lg);
    }
    osc.start(t);
    this.track(v, osc, t + o.dur + 0.05);
    return osc;
  }

  private noise(v: Voice, o: NoiseOpts) {
    const c = this.ctx!;
    const t = v.t + (o.at ?? 0);
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const flt = c.createBiquadFilter();
    flt.type = o.type;
    flt.Q.value = o.q ?? 1;
    flt.frequency.setValueAtTime(o.f, t);
    if (o.f2 !== undefined) flt.frequency.exponentialRampToValueAtTime(o.f2, t + (o.sweep ?? o.dur));
    const g = c.createGain();
    this.env(g.gain, t, o.a ?? 0.002, o.g, o.hold ?? 0, o.dur);
    src.connect(flt).connect(g).connect(o.dest ?? v.out);
    v.extra.push(flt, g);
    src.start(t, Math.random() * 2);
    this.track(v, src, t + o.dur + 0.05);
    return flt;
  }

  /**
   * A one-shot voice on the current category's bus. gain x TRIM x random level (+-volVar dB). Positional voices go
   * through an air-absorption lowpass (darker with distance) and a panner; the reverb send grows a little with
   * distance so far sounds read as far.
   */
  private voice(pos: THREE.Vector3 | undefined, gain: number, verb: number, pitchVar = 0.06): Voice {
    const c = this.ctx!;
    const spec = this.cur;
    const name = this.curName;
    const out = c.createGain();
    const jitter = spec.volVar > 0 ? Math.pow(10, ((Math.random() * 2 - 1) * spec.volVar) / 20) : 1;
    out.gain.value = gain * (name ? TRIM[name] ?? 1 : 1) * jitter;
    const v: Voice = { t: c.currentTime + 0.005, r: 1 + (Math.random() * 2 - 1) * pitchVar, out, end: 0, extra: [], srcs: [], pri: spec.pri };
    const bus = (this.forceBus ?? spec.bus) === 'ui' ? this.uiBus : this.sfxBus;
    let dest: AudioNode = bus;
    let wet = 1;
    if (pos) {
      const d = pos.distanceTo(this.listenerPos);
      v.panner = this.makePanner(pos);
      v.panner.connect(bus);
      dest = v.panner;
      if (d > 12) {
        const air = c.createBiquadFilter();
        air.type = 'lowpass';
        air.Q.value = 0.5;
        air.frequency.value = Math.max(1800, 20000 / (1 + Math.pow((d - 12) / 22, 1.4)));
        air.connect(v.panner);
        v.extra.push(air);
        dest = air;
      }
      wet = 1 + Math.min(1, d / 60) * 0.8;
    }
    out.connect(dest);
    if (verb > 0) {
      const s = c.createGain();
      s.gain.value = verb * wet * 0.85;
      out.connect(s).connect(this.verbIn);
      v.extra.push(s);
    }
    return v;
  }

  private finish(v: Voice, name: SfxName) {
    v.name = name;
    const n = v.extra.length + (v.srcs?.length ?? 0) + (v.panner ? 2 : 1);
    this.active++;
    this.liveNodes += n;
    this.live.push(v);
    let ended = false;
    const done = () => {
      if (ended) return;
      ended = true;
      this.active--;
      this.liveNodes -= n;
      const i = this.live.indexOf(v);
      if (i >= 0) this.live.splice(i, 1);
      try {
        v.out.disconnect();
        v.panner?.disconnect();
        for (const x of v.extra) x.disconnect();
      } catch {
        /* ignore */
      }
    };
    if (v.last) v.last.onended = done;
    else done();
  }

  /** Voice stealing: fade the voice out over ~30 ms and stop its sources (onended then frees its nodes). */
  private steal(v: Voice) {
    if (v.dead || !this.ctx) return;
    v.dead = true;
    const t = this.ctx.currentTime;
    v.out.gain.cancelScheduledValues(t);
    v.out.gain.setTargetAtTime(0, t, 0.01);
    for (const s of v.srcs ?? []) {
      try {
        s.stop(t + 0.06);
      } catch {
        /* not started yet / already stopped */
      }
    }
  }

  // ================= one-shots =================

  /**
   * Play a one-shot. With `pos`, it is spatialised relative to the listener (distance level, pan, air lowpass).
   * `bus` forces the interface bus for menu cues that reuse a game sound (see playUi).
   */
  play(name: SfxName, pos?: THREE.Vector3, amt = 1, bus?: AudioBus) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const spec = CATS[CAT_OF[name] ?? 'weapon'];
    const ui = (bus ?? spec.bus) === 'ui';
    // a suspended context (pause menu, hidden tab) would queue world sounds and fire them all at once on resume
    if (!this.offline && this.ctx.state !== 'running' && !ui) return;
    // rate limit
    const minGap = GAP[name] ?? 0.012;
    if (!this.offline && now - (this.lastPlay.get(name) ?? -1) < minGap) return;
    // culled if far away (inaudible under the mix anyway)
    if (pos && pos.distanceTo(this.listenerPos) > 160) return;
    // per-sound cap: steal the oldest copy
    const cap = CAP[name] ?? 4;
    const mine = this.live.filter((x) => x.name === name && !x.dead);
    if (mine.length >= cap) this.steal(mine[0]);
    // global cap: steal the oldest lowest-priority voice, or drop this one if everything playing matters more
    const alive = this.live.filter((x) => !x.dead);
    if (alive.length >= MAX_VOICES) {
      let victim: Voice | null = null;
      for (const x of alive) if (!victim || (x.pri ?? 0) < (victim.pri ?? 0)) victim = x;
      if (!victim || (victim.pri ?? 0) > spec.pri) return;
      this.steal(victim);
    }
    this.lastPlay.set(name, now);

    this.amt = amt;
    this.cur = spec;
    this.curName = name;
    this.forceBus = bus ?? null;
    const v = this.build(name, pos);
    this.amt = 1;
    this.cur = CATS.weapon;
    this.curName = null;
    this.forceBus = null;
    this.finish(v, name);
    // the stadium crowd reacts to big moments
    if (this.amb?.swell && (name === 'explosion' || name === 'kill_confirm' || name === 'ko_medal' || name === 'wreck')) {
      const d = pos ? pos.distanceTo(this.listenerPos) : 0;
      if (d < 60) this.crowdSwell(name === 'explosion' ? 0.5 * (1 - d / 60) : 1);
    }
  }

  /** Menu / notification cue on the interface bus (UI volume, never muffled), whatever sound it reuses. */
  playUi(name: SfxName, amt = 1) {
    this.play(name, undefined, amt, 'ui');
  }

  private build(name: SfxName, pos?: THREE.Vector3): Voice {
    switch (name) {
      case 'rocket_launch': {
        const v = this.voice(pos, 1.17, 0.25);
        const d = this.shaper(v.out, 3, v);
        this.noise(v, { type: 'highpass', f: 3000, dur: 0.05, g: 0.5 }); // ignition crack
        this.tone(v, { type: 'sawtooth', f: 140, f2: 55, dur: 0.25, g: 0.35, dest: d }); // thump
        this.tone(v, { type: 'sine', f: 90, f2: 40, dur: 0.3, g: 0.5 });
        this.noise(v, { type: 'bandpass', f: 500, f2: 2600, sweep: 0.35, q: 1.4, a: 0.02, dur: 0.6, g: 0.55 }); // whoosh
        this.noise(v, { type: 'lowpass', f: 1800, f2: 300, at: 0.08, a: 0.05, dur: 1.0, g: 0.3 }); // tail fizz
        this.tone(v, { type: 'sawtooth', f: 600, f2: 1400, sweep: 0.5, a: 0.03, dur: 0.6, g: 0.05 });
        return v;
      }
      case 'blaster': {
        const v = this.voice(pos, 1.8, 0.08, 0.08);
        const d = this.shaper(v.out, 2, v);
        this.tone(v, { type: 'square', f: 1500, f2: 240, sweep: 0.11, dur: 0.13, g: 0.22, dest: d });
        this.tone(v, { type: 'sine', f: 2600, f2: 500, sweep: 0.09, dur: 0.1, g: 0.25 });
        this.tone(v, { type: 'triangle', f: 180, f2: 90, dur: 0.07, g: 0.35 }); // body punch
        this.noise(v, { type: 'highpass', f: 5000, dur: 0.025, g: 0.25 });
        return v;
      }
      case 'mine_drop': {
        const v = this.voice(pos, 1.6, 0.12);
        this.tone(v, { type: 'sine', f: 190, f2: 85, dur: 0.22, g: 0.6 });
        this.tone(v, { type: 'triangle', f: 523, dur: 0.18, g: 0.15 });
        this.tone(v, { type: 'triangle', f: 811, dur: 0.12, g: 0.1 });
        this.tone(v, { type: 'sine', f: 1377, dur: 0.09, g: 0.08 });
        this.noise(v, { type: 'lowpass', f: 900, dur: 0.08, g: 0.45 });
        // magnetic arm "chk"
        this.noise(v, { type: 'bandpass', f: 3200, q: 3, at: 0.12, dur: 0.04, g: 0.3 });
        this.tone(v, { type: 'square', f: 1760, at: 0.2, dur: 0.06, g: 0.06 });
        return v;
      }
      case 'mine_beep': {
        // armed-mine blip: was a 2 kHz square + 4 kHz sine (the most piercing sound in the game)
        const v = this.voice(pos, 1.75, 0.1, 0.0);
        this.tone(v, { type: 'triangle', f: 1568, dur: 0.07, hold: 0.03, g: 0.16 });
        this.tone(v, { type: 'square', f: 1568, dur: 0.04, g: 0.025 });
        this.tone(v, { type: 'sine', f: 784, dur: 0.06, g: 0.06 });
        return v;
      }
      case 'pulse': {
        const v = this.voice(pos, 0.9, 0.35);
        const d = this.shaper(v.out, 2.5, v);
        this.tone(v, { type: 'sine', f: 75, f2: 28, dur: 0.9, g: 0.7, sweep: 0.6 }); // boom
        const bp = this.ctx!.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 4;
        bp.frequency.setValueAtTime(220, v.t);
        bp.frequency.exponentialRampToValueAtTime(2400, v.t + 0.12);
        bp.frequency.exponentialRampToValueAtTime(120, v.t + 0.7);
        bp.connect(d);
        v.extra.push(bp);
        this.tone(v, { type: 'sawtooth', f: 110, f2: 55, dur: 0.75, g: 0.7, dest: bp, vib: [18, 60] }); // electric wub
        this.tone(v, { type: 'sawtooth', f: 165, f2: 82, dur: 0.75, g: 0.4, dest: bp });
        this.noise(v, { type: 'highpass', f: 6000, f2: 2000, a: 0.01, dur: 0.6, g: 0.25 }); // shimmer
        this.tone(v, { type: 'sine', f: 1800, f2: 300, dur: 0.4, g: 0.1 });
        return v;
      }
      case 'shield_up': {
        const v = this.voice(pos, 0.84, 0.35, 0.02);
        const notes = [72, 76, 79, 84];
        notes.forEach((m, i) => {
          this.tone(v, { type: 'sine', f: midi(m), at: i * 0.05, a: 0.01, dur: 0.7 - i * 0.05, g: 0.14, vib: [6, 8] });
          this.tone(v, { type: 'triangle', f: midi(m + 12), at: i * 0.05, a: 0.01, dur: 0.35, g: 0.05 });
        });
        this.noise(v, { type: 'bandpass', f: 800, f2: 6000, sweep: 0.4, q: 2, a: 0.15, dur: 0.5, g: 0.2 });
        this.tone(v, { type: 'sine', f: 200, f2: 500, dur: 0.3, a: 0.05, g: 0.2 });
        return v;
      }
      case 'shield_hit': {
        const v = this.voice(pos, 1.4, 0.3);
        for (const [f, g, dur] of [[1180, 0.18, 0.6], [1873, 0.12, 0.45], [2647, 0.1, 0.35], [3911, 0.06, 0.25]]) {
          this.tone(v, { type: 'sine', f, dur, g });
        }
        this.noise(v, { type: 'highpass', f: 4000, dur: 0.05, g: 0.35 });
        this.tone(v, { type: 'triangle', f: 300, f2: 150, dur: 0.12, g: 0.3 });
        return v;
      }
      case 'nitro': {
        const v = this.voice(pos, 0.85, 0.2);
        this.tone(v, { type: 'sine', f: 120, f2: 50, dur: 0.25, g: 0.5 }); // kick in the back
        this.noise(v, { type: 'bandpass', f: 300, f2: 3800, sweep: 0.7, q: 1.2, a: 0.04, dur: 1.1, hold: 0.2, g: 0.5 });
        this.noise(v, { type: 'lowpass', f: 600, a: 0.02, dur: 0.9, hold: 0.3, g: 0.35 }); // flame roar
        this.tone(v, { type: 'sawtooth', f: 400, f2: 2200, sweep: 0.8, a: 0.05, dur: 1.0, g: 0.06 }); // turbo whine
        this.tone(v, { type: 'sine', f: 800, f2: 3200, sweep: 0.8, a: 0.05, dur: 1.0, g: 0.07 });
        return v;
      }
      case 'explosion': {
        const v = this.voice(pos, 1.0, 0.4, 0.1);
        const d = this.shaper(v.out, 4, v);
        this.tone(v, { type: 'sine', f: 110, f2: 26, sweep: 0.6, dur: 1.2, g: 0.85 }); // sub boom
        this.tone(v, { type: 'triangle', f: 70, f2: 30, dur: 0.6, g: 0.4, dest: d });
        this.noise(v, { type: 'lowpass', f: 5000, f2: 160, sweep: 1.3, q: 0.8, dur: 1.8, g: 0.7 }); // body
        this.noise(v, { type: 'bandpass', f: 1000, q: 0.8, dur: 0.2, g: 0.6, dest: d }); // crunch
        this.noise(v, { type: 'highpass', f: 3000, dur: 0.04, g: 0.5 }); // transient
        for (let i = 0; i < 10; i++) {
          this.noise(v, { type: 'bandpass', f: rnd(1500, 5000), q: 2, at: rnd(0.08, 0.9), dur: rnd(0.02, 0.06), g: rnd(0.08, 0.22) });
        }
        this.noise(v, { type: 'lowpass', f: 400, at: 0.1, a: 0.2, dur: 2.2, g: 0.25 }); // rumble tail
        return v;
      }
      case 'hit': {
        // amt = damage / 50 (0.1 chip .. 1.6 huge): layers stack in as the hit gets bigger
        const a = Math.max(0.1, Math.min(1.6, this.amt));
        const v = this.voice(pos, 1.2 + 0.3 * Math.min(1, a), 0.15 + 0.1 * Math.min(1, a), 0.08);
        const d = this.shaper(v.out, 3, v);
        this.noise(v, { type: 'bandpass', f: 3600, q: 0.8, dur: 0.03, g: 0.35 }); // tick (always)
        this.tone(v, { type: 'sine', f: 1630, dur: 0.16, g: 0.055 });
        this.tone(v, { type: 'sine', f: 2410, dur: 0.1, g: 0.03 });
        this.noise(v, { type: 'bandpass', f: 1400, q: 1, dur: 0.15, g: 0.25 + 0.25 * Math.min(1, a), dest: d });
        this.tone(v, { type: 'square', f: 420, f2: 300, dur: 0.12, g: 0.08, dest: d }); // metal clank
        if (a > 0.3) this.tone(v, { type: 'sine', f: 160, f2: 50, dur: 0.25, g: 0.35 + 0.35 * Math.min(1, a) }); // body thump
        if (a > 0.75) {
          this.noise(v, { type: 'lowpass', f: 2600, f2: 400, dur: 0.35, g: 0.4, dest: d }); // crunch
          this.tone(v, { type: 'sine', f: 70, f2: 32, dur: 0.45, g: 0.45 }); // sub drop
        }
        return v;
      }
      case 'drift_tier': {
        // rising two-note chime per tier (amt = 1..3)
        const tier = Math.max(1, Math.min(3, Math.round(this.amt)));
        const v = this.voice(pos, 0.55, 0.2, 0.0);
        const base = [79, 83, 86][tier - 1];
        this.tone(v, { type: 'triangle', f: midi(base), dur: 0.12, g: 0.2 });
        this.tone(v, { type: 'triangle', f: midi(base + 7), at: 0.05, dur: 0.18, g: 0.18 });
        this.tone(v, { type: 'sine', f: midi(base + 19), at: 0.05, dur: 0.12, g: 0.05 });
        this.noise(v, { type: 'highpass', f: 6000, dur: 0.05, g: 0.1 });
        return v;
      }
      case 'boost_kick': {
        // mini-turbo release: chest kick + whoosh, longer / brighter with tier (amt = 1..3)
        const tier = Math.max(1, Math.min(3, this.amt));
        const v = this.voice(pos, 0.75, 0.18, 0.03);
        this.tone(v, { type: 'sine', f: 130, f2: 48, dur: 0.22, g: 0.55 });
        this.noise(v, { type: 'bandpass', f: 400, f2: 2600 + 600 * tier, sweep: 0.3 + 0.1 * tier, q: 1.1, a: 0.02, dur: 0.45 + 0.2 * tier, g: 0.45 });
        this.noise(v, { type: 'lowpass', f: 700, a: 0.01, dur: 0.35 + 0.15 * tier, g: 0.3 });
        this.tone(v, { type: 'sawtooth', f: 500, f2: 1600 + 300 * tier, sweep: 0.4, a: 0.03, dur: 0.5, g: 0.04 });
        return v;
      }
      case 'ko_slam': {
        // kill-confirm slam under the bell: low punch + reverse-ish swell into a crack
        const v = this.voice(pos, 0.85, 0.35, 0.0);
        const d = this.shaper(v.out, 4, v);
        this.tone(v, { type: 'sine', f: 95, f2: 30, sweep: 0.4, dur: 0.6, g: 0.75 });
        this.tone(v, { type: 'square', f: 55, f2: 40, dur: 0.18, g: 0.18, dest: d });
        this.noise(v, { type: 'highpass', f: 2500, dur: 0.05, g: 0.45 });
        this.noise(v, { type: 'bandpass', f: 900, f2: 200, sweep: 0.5, q: 0.9, dur: 0.6, g: 0.35 });
        return v;
      }
      case 'wreck': {
        // the player's own kart going up, heard from inside it: deep thump, crunch, a short metal groan
        const v = this.voice(undefined, 0.95, 0.4, 0.0);
        const d = this.shaper(v.out, 3, v);
        this.tone(v, { type: 'sine', f: 70, f2: 24, sweep: 0.9, dur: 1.1, g: 0.9 });
        this.tone(v, { type: 'triangle', f: 140, f2: 40, sweep: 0.5, dur: 0.5, g: 0.35, dest: d });
        this.noise(v, { type: 'lowpass', f: 1800, f2: 120, sweep: 1.2, q: 0.7, dur: 1.5, g: 0.7 });
        this.noise(v, { type: 'bandpass', f: 1300, f2: 500, sweep: 0.3, q: 2.5, at: 0.05, dur: 0.35, g: 0.35 }); // crunch
        this.tone(v, { type: 'sawtooth', f: 180, f2: 120, at: 0.18, a: 0.05, dur: 0.7, g: 0.05 }); // groan
        // struck visor: a sharp glass crack + a few high tinkles, then a low drone under the death screen
        const clear = this.post ?? undefined; // the crack cuts through the muffle
        this.noise(v, { type: 'highpass', f: 2800, dur: 0.06, g: 0.4, dest: clear });
        this.noise(v, { type: 'bandpass', f: 4200, f2: 2200, sweep: 0.25, q: 4, at: 0.02, dur: 0.3, g: 0.22, dest: clear });
        for (let i = 0; i < 4; i++) this.tone(v, { type: 'sine', f: 3000 + Math.random() * 3500, at: 0.05 + i * 0.045 + Math.random() * 0.03, dur: 0.12, g: 0.025, dest: clear });
        this.tone(v, { type: 'sawtooth', f: 46, at: 0.1, a: 0.35, hold: 0.9, dur: 2.1, g: 0.07, dest: d });
        this.tone(v, { type: 'sine', f: 55, at: 0.1, a: 0.3, hold: 1, dur: 2.2, g: 0.18 });
        // ears ringing: a thin tone that skips the muffle filter
        if (this.post) {
          this.tone(v, { type: 'sine', f: 3150, at: 0.05, a: 0.08, hold: 0.5, dur: 1.6, g: 0.035, dest: this.post });
          this.tone(v, { type: 'sine', f: 3190, at: 0.05, a: 0.08, hold: 0.5, dur: 1.6, g: 0.02, dest: this.post });
        }
        return v;
      }
      case 'ko_medal': {
        // streak stamp: escalates with the tier (amt = tier, +0.5 when a bonus medal rides along):
        // a deeper punch, more rising plucks, and from tier 3 a crunchy sub slam + noise crack
        const tier = Math.max(1, Math.min(9, Math.floor(this.amt)));
        const bonus = this.amt % 1 > 0.25;
        const v = this.voice(undefined, 0.75 + Math.min(0.25, tier * 0.04), 0.25 + tier * 0.03, 0.0);
        this.tone(v, { type: 'sine', f: 150 - tier * 8, f2: 40, dur: 0.18 + tier * 0.03, g: 0.6 });
        this.noise(v, { type: 'highpass', f: 3500, dur: 0.04, g: 0.35 });
        const n = Math.min(5, tier + 1);
        const steps = [0, 4, 7, 12, 16];
        for (let i = 0; i < n; i++) {
          const m = 74 + Math.min(4, tier - 1) * 2 + steps[i];
          this.tone(v, { type: 'triangle', f: midi(m), at: 0.05 + i * 0.055, dur: 0.28, g: 0.14 });
          this.tone(v, { type: 'square', f: midi(m), at: 0.05 + i * 0.055, dur: 0.07, g: 0.035 });
        }
        if (tier >= 3) {
          const d = this.shaper(v.out, 2 + tier * 0.5, v);
          this.tone(v, { type: 'sine', f: 90, f2: 28, sweep: 0.5, dur: 0.6, g: 0.5 + Math.min(0.3, tier * 0.04) });
          this.tone(v, { type: 'square', f: 55, f2: 38, dur: 0.2, g: 0.12, dest: d });
          this.noise(v, { type: 'bandpass', f: 1400, f2: 250, sweep: 0.4, q: 1, dur: 0.45, g: 0.3 });
        }
        if (bonus) this.tone(v, { type: 'sine', f: midi(93), at: 0.05 + n * 0.055, dur: 0.45, g: 0.1 });
        return v;
      }
      case 'heartbeat': {
        // lub-dub, muffled
        const v = this.voice(pos, 0.9, 0.05, 0.0);
        this.tone(v, { type: 'sine', f: 62, f2: 40, dur: 0.16, g: 0.75 });
        this.tone(v, { type: 'sine', f: 58, f2: 38, at: 0.17, dur: 0.14, g: 0.5 });
        this.noise(v, { type: 'lowpass', f: 180, dur: 0.12, g: 0.25 });
        return v;
      }
      case 'crate_break': {
        const v = this.voice(pos, 0.8, 0.15, 0.08);
        this.noise(v, { type: 'bandpass', f: 1900, q: 1, dur: 0.07, g: 0.45 }); // shell crack
        this.tone(v, { type: 'sine', f: 170, f2: 90, dur: 0.12, g: 0.4 }); // hollow thump
        this.tone(v, { type: 'triangle', f: 520, f2: 260, dur: 0.12, g: 0.18 });
        for (let i = 0; i < 4; i++) this.noise(v, { type: 'bandpass', f: rnd(1500, 3400), q: 2.5, at: 0.05 + rnd(0, 0.25), dur: 0.03, g: rnd(0.06, 0.12) }); // bits landing
        return v;
      }
      case 'pickup': {
        const v = this.voice(pos, 0.9, 0.2, 0.0);
        [76, 80, 83, 88].forEach((m, i) => {
          this.tone(v, { type: 'square', f: midi(m), at: i * 0.045, dur: 0.1, g: 0.045 });
          this.tone(v, { type: 'triangle', f: midi(m), at: i * 0.045, dur: 0.22, g: 0.16 });
        });
        this.noise(v, { type: 'bandpass', f: 2600, q: 2, dur: 0.012, g: 0.2 }); // grab click
        this.noise(v, { type: 'highpass', f: 6500, at: 0.12, a: 0.03, dur: 0.28, g: 0.07 }); // sparkle
        return v;
      }
      case 'wall_hit': {
        const v = this.voice(pos, 2.12, 0.12, 0.1);
        this.tone(v, { type: 'sine', f: 110, f2: 45, dur: 0.22, g: 0.65 });
        this.noise(v, { type: 'lowpass', f: 1200, f2: 300, dur: 0.18, g: 0.55 });
        this.noise(v, { type: 'bandpass', f: 2400, q: 2, dur: 0.05, g: 0.25 }); // plastic knock
        this.tone(v, { type: 'triangle', f: 340, f2: 260, dur: 0.08, g: 0.15 });
        return v;
      }
      case 'kill_confirm': {
        const v = this.voice(pos, 0.91, 0.3, 0.0);
        this.tone(v, { type: 'sine', f: 90, f2: 45, dur: 0.2, g: 0.4 }); // punch
        // bell-ish: sine + inharmonic partial
        for (const [m, at] of [[81, 0], [88, 0.09]] as [number, number][]) {
          this.tone(v, { type: 'sine', f: midi(m), at, dur: 0.6, g: 0.2 });
          this.tone(v, { type: 'sine', f: midi(m) * 2.76, at, dur: 0.25, g: 0.06 });
          this.tone(v, { type: 'square', f: midi(m), at, dur: 0.12, g: 0.05 });
        }
        this.noise(v, { type: 'highpass', f: 6000, dur: 0.06, g: 0.15 });
        return v;
      }
      case 'eliminated': {
        const v = this.voice(pos, 0.8, 0.3, 0.0);
        const lp = this.ctx!.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 6;
        lp.frequency.setValueAtTime(3000, v.t);
        lp.frequency.exponentialRampToValueAtTime(150, v.t + 1.1);
        lp.connect(v.out);
        v.extra.push(lp);
        this.tone(v, { type: 'sawtooth', f: 440, f2: 70, sweep: 1.0, dur: 1.2, hold: 0.3, g: 0.3, dest: lp });
        this.tone(v, { type: 'sawtooth', f: 445, f2: 69, sweep: 1.0, dur: 1.2, hold: 0.3, g: 0.25, dest: lp, detune: 12 });
        this.tone(v, { type: 'sine', f: 120, f2: 35, dur: 0.6, g: 0.45 });
        this.noise(v, { type: 'lowpass', f: 2500, f2: 200, dur: 0.8, g: 0.25 });
        return v;
      }
      case 'respawn': {
        const v = this.voice(pos, 1.12, 0.35, 0.0);
        this.tone(v, { type: 'sine', f: 200, f2: 1400, sweep: 0.5, a: 0.05, dur: 0.6, g: 0.18 });
        this.noise(v, { type: 'bandpass', f: 400, f2: 5000, sweep: 0.5, q: 3, a: 0.2, dur: 0.6, g: 0.25 });
        [69, 76, 81].forEach((m, i) => this.tone(v, { type: 'triangle', f: midi(m), at: 0.35 + i * 0.04, a: 0.01, dur: 0.5, g: 0.12 }));
        return v;
      }
      case 'countdown_beep': {
        const v = this.voice(undefined, 0.6, 0.15, 0.0);
        this.tone(v, { type: 'square', f: 880, dur: 0.2, hold: 0.1, g: 0.07 });
        this.tone(v, { type: 'triangle', f: 880, dur: 0.25, hold: 0.1, g: 0.14 });
        this.tone(v, { type: 'sine', f: 880, dur: 0.3, hold: 0.1, g: 0.25 });
        return v;
      }
      case 'countdown_go': {
        const v = this.voice(undefined, 0.6, 0.25, 0.0);
        for (const m of [81, 88, 93]) {
          this.tone(v, { type: 'square', f: midi(m), dur: 0.7, hold: 0.25, g: 0.06 });
          this.tone(v, { type: 'sine', f: midi(m), dur: 0.8, hold: 0.25, g: 0.13 });
        }
        this.tone(v, { type: 'sine', f: 110, f2: 50, dur: 0.3, g: 0.4 });
        return v;
      }
      // ---- interface family: a soft pitched tick (triangle / sine body 1-2 kHz) + a band-limited click
      case 'ui_click': {
        const v = this.voice(undefined, 1.6, 0.04, 0.025);
        this.tone(v, { type: 'triangle', f: 1320, f2: 990, sweep: 0.04, dur: 0.06, g: 0.3 });
        this.tone(v, { type: 'sine', f: 240, f2: 150, dur: 0.05, g: 0.25 }); // soft body
        this.noise(v, { type: 'bandpass', f: 2800, q: 1.4, dur: 0.012, g: 0.22 });
        return v;
      }
      case 'ui_hover': {
        const v = this.voice(undefined, 1.2, 0.03, 0.02);
        this.tone(v, { type: 'sine', f: 1760, f2: 1700, a: 0.004, dur: 0.03, g: 0.14 });
        this.noise(v, { type: 'bandpass', f: 2600, q: 2, dur: 0.008, g: 0.06 });
        return v;
      }
      // ---- weapon set 2 + weapon UX
      case 'harpoon': {
        const v = this.voice(pos, 1.3, 0.2);
        const d = this.shaper(v.out, 3, v);
        this.noise(v, { type: 'highpass', f: 2500, dur: 0.04, g: 0.5 }); // pneumatic crack
        this.tone(v, { type: 'sine', f: 140, f2: 60, dur: 0.18, g: 0.5 });
        this.tone(v, { type: 'sawtooth', f: 700, f2: 1800, sweep: 0.35, a: 0.01, dur: 0.4, g: 0.05, dest: d }); // reel whine
        this.noise(v, { type: 'bandpass', f: 3000, q: 4, a: 0.02, dur: 0.35, g: 0.1 }); // cable hiss
        return v;
      }
      case 'reel_hit': {
        const v = this.voice(pos, 1.4, 0.2);
        const d = this.shaper(v.out, 3, v);
        this.tone(v, { type: 'square', f: 520, f2: 260, dur: 0.12, g: 0.12, dest: d }); // clank
        this.tone(v, { type: 'sine', f: 2200, f2: 900, dur: 0.25, g: 0.08 }); // cable twang
        this.tone(v, { type: 'triangle', f: 330, f2: 660, sweep: 0.5, at: 0.05, dur: 0.6, g: 0.1 }); // winch
        this.noise(v, { type: 'bandpass', f: 1600, q: 2, dur: 0.08, g: 0.4 });
        return v;
      }
      case 'slick_drop': {
        const v = this.voice(pos, 1.2, 0.15);
        this.noise(v, { type: 'lowpass', f: 700, f2: 250, a: 0.02, dur: 0.45, g: 0.6 }); // glug splash
        this.tone(v, { type: 'sine', f: 240, f2: 110, dur: 0.12, g: 0.35 });
        this.tone(v, { type: 'sine', f: 300, f2: 140, at: 0.12, dur: 0.12, g: 0.25 });
        this.tone(v, { type: 'sine', f: 260, f2: 120, at: 0.24, dur: 0.12, g: 0.18 });
        return v;
      }
      case 'ignite': {
        const v = this.voice(pos, 1.1, 0.3);
        // whoomp: the band now tops out at 1.3 kHz and falls back (it used to hold at 2.4 kHz: a 1 s hiss)
        this.noise(v, { type: 'bandpass', f: 220, f2: 1300, sweep: 0.2, q: 0.8, a: 0.03, dur: 1.1, hold: 0.2, g: 0.6 });
        this.noise(v, { type: 'lowpass', f: 500, f2: 200, a: 0.04, dur: 1.0, hold: 0.2, g: 0.4 }); // flame body
        this.tone(v, { type: 'sine', f: 90, f2: 40, dur: 0.4, g: 0.5 });
        for (let i = 0; i < 8; i++) this.noise(v, { type: 'bandpass', f: rnd(1500, 3800), q: 1.5, at: rnd(0.1, 1.0), dur: 0.025, g: rnd(0.04, 0.1) }); // crackle
        return v;
      }
      case 'lance_charge': {
        const v = this.voice(pos, 0.9, 0.15, 0.02);
        this.tone(v, { type: 'sawtooth', f: 180, f2: 1400, sweep: 0.95, a: 0.05, hold: 0.6, dur: 1.0, g: 0.06 });
        this.tone(v, { type: 'sine', f: 360, f2: 2800, sweep: 0.95, a: 0.05, hold: 0.6, dur: 1.0, g: 0.1, vib: [14, 30] });
        this.noise(v, { type: 'bandpass', f: 1000, f2: 7000, sweep: 0.95, q: 4, a: 0.1, dur: 1.0, g: 0.12 });
        return v;
      }
      case 'lance': {
        const v = this.voice(pos, 1.2, 0.35);
        const d = this.shaper(v.out, 4, v);
        this.noise(v, { type: 'highpass', f: 3500, dur: 0.05, g: 0.6 });
        this.tone(v, { type: 'sawtooth', f: 3200, f2: 120, sweep: 0.3, dur: 0.4, g: 0.18, dest: d }); // zap fall
        this.tone(v, { type: 'sine', f: 70, f2: 35, dur: 0.5, g: 0.6 });
        this.tone(v, { type: 'sine', f: 3300, f2: 1800, dur: 0.5, g: 0.04 }); // ring
        return v;
      }
      case 'mortar': {
        const v = this.voice(pos, 1.2, 0.3);
        this.tone(v, { type: 'sine', f: 95, f2: 45, dur: 0.35, g: 0.8 }); // tube thump
        this.noise(v, { type: 'lowpass', f: 900, f2: 200, dur: 0.3, g: 0.5 });
        this.tone(v, { type: 'sine', f: 2000, f2: 600, sweep: 1.05, at: 0.15, a: 0.1, dur: 1.0, g: 0.045 }); // falling whistle
        return v;
      }
      case 'ram_on': {
        const v = this.voice(pos, 1.3, 0.2);
        const d = this.shaper(v.out, 3, v);
        this.tone(v, { type: 'square', f: 140, f2: 90, dur: 0.15, g: 0.15, dest: d }); // clamp
        this.noise(v, { type: 'bandpass', f: 2600, q: 3, dur: 0.05, g: 0.45 }); // latch
        this.noise(v, { type: 'bandpass', f: 2900, q: 3, at: 0.08, dur: 0.05, g: 0.35 });
        this.tone(v, { type: 'sine', f: 70, f2: 45, at: 0.05, dur: 0.3, g: 0.6 });
        return v;
      }
      case 'ram_hit': {
        const v = this.voice(pos, 1.5, 0.2, 0.1);
        const d = this.shaper(v.out, 5, v);
        this.tone(v, { type: 'sine', f: 120, f2: 40, dur: 0.3, g: 0.9 });
        this.noise(v, { type: 'bandpass', f: 900, q: 0.8, dur: 0.25, g: 0.8, dest: d }); // crunch
        this.tone(v, { type: 'square', f: 380, f2: 210, dur: 0.2, g: 0.12, dest: d });
        for (let i = 0; i < 5; i++) this.noise(v, { type: 'bandpass', f: rnd(2000, 6000), q: 3, at: rnd(0.03, 0.3), dur: 0.03, g: 0.12 });
        return v;
      }
      case 'lock_on': {
        // two rising ticks (triangle: the square version buzzed)
        const v = this.voice(undefined, 0.6, 0.05, 0.0);
        this.tone(v, { type: 'triangle', f: 1568, dur: 0.05, g: 0.14 });
        this.tone(v, { type: 'triangle', f: 2093, at: 0.07, dur: 0.07, g: 0.13 });
        this.tone(v, { type: 'square', f: 1568, dur: 0.03, g: 0.02 });
        return v;
      }
      case 'incoming': {
        // falling two-tone warning: keeps a little square edge so it cuts through, mostly triangle
        const v = this.voice(undefined, 0.7, 0.05, 0.0);
        this.tone(v, { type: 'triangle', f: 880, dur: 0.09, hold: 0.04, g: 0.15 });
        this.tone(v, { type: 'square', f: 880, dur: 0.08, hold: 0.03, g: 0.035 });
        this.tone(v, { type: 'triangle', f: 659, at: 0.1, dur: 0.09, hold: 0.04, g: 0.15 });
        this.tone(v, { type: 'square', f: 659, at: 0.1, dur: 0.08, hold: 0.03, g: 0.035 });
        return v;
      }
      case 'item_roll': {
        const v = this.voice(undefined, 0.5, 0.05, 0.0);
        // roulette: 8 crisp ticks slowing down slightly, each a pitched blip + a short click
        let at = 0;
        for (let i = 0; i < 8; i++) {
          this.tone(v, { type: 'triangle', f: midi(84 + (i % 2) * 3), at, dur: 0.04, g: 0.09 });
          this.noise(v, { type: 'bandpass', f: 3000, q: 2, at, dur: 0.008, g: 0.07 });
          at += 0.06 + i * 0.004;
        }
        return v;
      }
      case 'item_slot': {
        const v = this.voice(undefined, 0.7, 0.15, 0.0);
        this.noise(v, { type: 'bandpass', f: 2400, q: 4, dur: 0.04, g: 0.4 }); // chunk
        this.tone(v, { type: 'sine', f: 140, f2: 80, dur: 0.12, g: 0.4 });
        this.tone(v, { type: 'triangle', f: midi(88), at: 0.03, dur: 0.25, g: 0.12 });
        return v;
      }
      case 'mount_click': {
        // two-step latch: the UI click family, lower
        const v = this.voice(pos, 0.9, 0.05, 0.05);
        this.noise(v, { type: 'bandpass', f: 2600, q: 3, dur: 0.025, g: 0.36 });
        this.tone(v, { type: 'triangle', f: 880, f2: 700, dur: 0.04, g: 0.12 });
        this.noise(v, { type: 'bandpass', f: 1900, q: 3, at: 0.06, dur: 0.025, g: 0.28 });
        this.tone(v, { type: 'triangle', f: 660, f2: 520, at: 0.06, dur: 0.04, g: 0.1 });
        return v;
      }
      // ---- weapons wave 3
      case 'carom': {
        // spring-loaded saw release: metallic twang + rising whirr
        const v = this.voice(pos, 1.3, 0.2);
        const d = this.shaper(v.out, 3, v);
        this.noise(v, { type: 'bandpass', f: 3800, q: 4, dur: 0.04, g: 0.5 });
        this.tone(v, { type: 'triangle', f: 1240, f2: 1180, dur: 0.35, g: 0.12, vib: [9, 40] }); // blade ring
        this.tone(v, { type: 'sawtooth', f: 300, f2: 900, sweep: 0.3, a: 0.02, dur: 0.55, g: 0.07, dest: d, vib: [45, 60] }); // whirr
        this.tone(v, { type: 'sine', f: 160, f2: 70, dur: 0.12, g: 0.4 });
        return v;
      }
      case 'carom_bounce': {
        const v = this.voice(pos, 1.6, 0.15, 0.1);
        const d = this.shaper(v.out, 2.5, v);
        this.noise(v, { type: 'bandpass', f: 1600, q: 1.2, dur: 0.06, g: 0.6, dest: d }); // skid on the wall
        this.tone(v, { type: 'triangle', f: 1500, f2: 1200, dur: 0.12, g: 0.1 });
        this.tone(v, { type: 'sine', f: 1860, dur: 0.3, g: 0.07, vib: [11, 30] }); // ping
        this.tone(v, { type: 'sine', f: 180, f2: 110, dur: 0.08, g: 0.3 }); // knock
        return v;
      }
      case 'drone_launch': {
        // rotors spin up: buzzing square with fast AM, plus a launch thunk
        const v = this.voice(pos, 1.1, 0.25);
        this.tone(v, { type: 'sine', f: 120, f2: 60, dur: 0.15, g: 0.5 });
        this.tone(v, { type: 'square', f: 90, f2: 210, sweep: 0.5, a: 0.05, hold: 0.3, dur: 0.9, g: 0.05, vib: [32, 18] });
        this.tone(v, { type: 'sawtooth', f: 180, f2: 420, sweep: 0.5, a: 0.05, hold: 0.3, dur: 0.9, g: 0.04, vib: [27, 30] });
        this.noise(v, { type: 'bandpass', f: 1200, q: 1.5, a: 0.05, dur: 0.7, g: 0.15 });
        return v;
      }
      case 'drone_down': {
        const v = this.voice(pos, 1.4, 0.2, 0.1);
        this.tone(v, { type: 'square', f: 420, f2: 60, sweep: 0.4, dur: 0.5, g: 0.06, vib: [30, 20] }); // rotors die
        this.noise(v, { type: 'highpass', f: 4000, dur: 0.05, g: 0.4 });
        for (let i = 0; i < 4; i++) this.noise(v, { type: 'bandpass', f: rnd(3000, 6000), q: 4, at: rnd(0.02, 0.25), dur: 0.03, g: 0.15 });
        return v;
      }
      case 'emp_charge': {
        const v = this.voice(pos, 1.0, 0.1, 0.02);
        this.tone(v, { type: 'sawtooth', f: 60, f2: 240, sweep: 0.35, a: 0.03, dur: 0.38, g: 0.12, vib: [50, 25] }); // capacitor whine + mains buzz
        for (let i = 0; i < 6; i++) this.noise(v, { type: 'bandpass', f: rnd(2400, 5000), q: 2, at: rnd(0, 0.33), dur: 0.02, g: 0.14 }); // sparks
        return v;
      }
      case 'emp': {
        // dry electrical snap, then a falling buzz: everything powers down
        const v = this.voice(pos, 0.9, 0.3);
        const d = this.shaper(v.out, 4, v);
        this.noise(v, { type: 'highpass', f: 2500, dur: 0.06, g: 0.8, dest: d });
        this.tone(v, { type: 'square', f: 220, f2: 40, sweep: 0.8, dur: 0.9, g: 0.12, dest: d, vib: [60, 30] });
        this.tone(v, { type: 'sine', f: 3300, f2: 200, sweep: 0.6, dur: 0.7, g: 0.08 });
        this.tone(v, { type: 'sine', f: 70, f2: 35, dur: 0.4, g: 0.5 });
        return v;
      }
      case 'magnet': {
        // claw launch: solenoid clack + humming magnet
        const v = this.voice(pos, 1.2, 0.2);
        this.noise(v, { type: 'bandpass', f: 1800, q: 3, dur: 0.04, g: 0.6 });
        this.tone(v, { type: 'square', f: 100, dur: 0.35, hold: 0.15, g: 0.05, vib: [50, 6] }); // 50 Hz hum
        this.tone(v, { type: 'sine', f: 600, f2: 1400, sweep: 0.15, dur: 0.2, g: 0.1 }); // cable zip
        return v;
      }
      case 'steal': {
        const v = this.voice(pos, 1.4, 0.15, 0.05);
        this.noise(v, { type: 'bandpass', f: 2600, q: 3, dur: 0.04, g: 0.5 }); // clamp
        this.tone(v, { type: 'triangle', f: midi(76), at: 0.05, dur: 0.12, g: 0.12 });
        this.tone(v, { type: 'triangle', f: midi(83), at: 0.13, dur: 0.18, g: 0.12 }); // "got it"
        this.tone(v, { type: 'sine', f: 180, f2: 90, dur: 0.15, g: 0.35 });
        return v;
      }
      case 'win_stinger': {
        // victory hit: low punch, a fast rising arpeggio, then a held bright major chord with a cymbal
        const v = this.voice(undefined, 0.75, 0.35, 0.0);
        this.tone(v, { type: 'sine', f: 110, f2: 40, dur: 0.35, g: 0.55 });
        this.noise(v, { type: 'lowpass', f: 900, dur: 0.18, g: 0.35 });
        [67, 72, 76, 79].forEach((m, i) => {
          const at = 0.06 + i * 0.07;
          this.tone(v, { type: 'square', f: midi(m), at, dur: 0.14, g: 0.05 });
          this.tone(v, { type: 'triangle', f: midi(m + 12), at, dur: 0.18, g: 0.06 });
        });
        const lp = this.ctx!.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(800, v.t + 0.36);
        lp.frequency.linearRampToValueAtTime(4200, v.t + 0.44);
        lp.frequency.exponentialRampToValueAtTime(1100, v.t + 1.9);
        lp.connect(v.out);
        v.extra.push(lp);
        for (const m of [72, 76, 79, 84]) {
          this.tone(v, { type: 'sawtooth', f: midi(m), at: 0.36, a: 0.015, hold: 0.5, dur: 1.6, g: 0.06, dest: lp, detune: 7 });
          this.tone(v, { type: 'sawtooth', f: midi(m), at: 0.36, a: 0.015, hold: 0.5, dur: 1.6, g: 0.045, dest: lp, detune: -7 });
        }
        this.tone(v, { type: 'sine', f: midi(48), at: 0.36, dur: 1.2, g: 0.32 });
        this.noise(v, { type: 'highpass', f: 5200, at: 0.36, dur: 1.5, g: 0.16 });
        return v;
      }
      // ---- match flow: loading reveal, results screen
      case 'load_whoosh': {
        // loading screen dissolving into the flyover: a filtered air rush rising, a low swell under it
        const v = this.voice(undefined, 0.8, 0.3, 0.02);
        this.noise(v, { type: 'bandpass', f: 380, f2: 3200, sweep: 0.55, q: 0.9, a: 0.28, dur: 0.75, g: 0.5 });
        this.noise(v, { type: 'highpass', f: 4200, at: 0.22, a: 0.12, dur: 0.45, g: 0.12 });
        this.tone(v, { type: 'sine', f: 70, f2: 120, sweep: 0.5, a: 0.25, dur: 0.7, g: 0.28 });
        return v;
      }
      case 'results_stinger': {
        // results screen opening. amt >= 1: bright major lift (podium / win); below: a firm minor resolve
        const win = this.amt >= 1;
        const v = this.voice(undefined, 0.6, 0.4, 0.0);
        const lp = this.ctx!.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(700, v.t);
        lp.frequency.linearRampToValueAtTime(win ? 3800 : 2200, v.t + 0.08);
        lp.frequency.exponentialRampToValueAtTime(900, v.t + 1.4);
        lp.connect(v.out);
        v.extra.push(lp);
        const chord = win ? [60, 64, 67, 72] : [57, 60, 64, 69];
        for (const m of chord) {
          this.tone(v, { type: 'sawtooth', f: midi(m), a: 0.01, hold: 0.25, dur: 1.2, g: 0.05, dest: lp, detune: 6 });
          this.tone(v, { type: 'sawtooth', f: midi(m), a: 0.01, hold: 0.25, dur: 1.2, g: 0.04, dest: lp, detune: -6 });
        }
        this.tone(v, { type: 'sine', f: midi(chord[0] - 24), dur: 0.9, g: 0.34 });
        this.noise(v, { type: 'lowpass', f: 700, dur: 0.14, g: 0.3 }); // body hit
        if (win) this.noise(v, { type: 'highpass', f: 5600, at: 0.02, dur: 1.0, g: 0.1 });
        return v;
      }
      case 'count_tick': {
        // reward count-up: the UI tick, higher and drier
        const v = this.voice(undefined, 1.1, 0.0, 0.06);
        this.tone(v, { type: 'triangle', f: 1760, f2: 1480, dur: 0.035, g: 0.18 });
        this.noise(v, { type: 'bandpass', f: 3000, q: 2, dur: 0.01, g: 0.12 });
        return v;
      }
      case 'level_up': {
        // level-up: quick rising four-note chime over a bell-like fifth
        const v = this.voice(undefined, 0.8, 0.5, 0.0);
        [72, 76, 79, 84].forEach((m, i) => {
          this.tone(v, { type: 'triangle', f: midi(m), at: i * 0.07, dur: 0.5, g: 0.09 });
          this.tone(v, { type: 'sine', f: midi(m + 12), at: i * 0.07, dur: 0.35, g: 0.05 });
        });
        this.tone(v, { type: 'sine', f: midi(84), at: 0.3, hold: 0.2, dur: 1.2, g: 0.08, vib: [5, 12] });
        this.tone(v, { type: 'sine', f: midi(91), at: 0.3, dur: 1.0, g: 0.05 });
        this.noise(v, { type: 'highpass', f: 7000, at: 0.28, dur: 0.6, g: 0.06 });
        return v;
      }
      case 'match_end': {
        const v = this.voice(undefined, 0.65, 0.35, 0.0);
        // brassy stabs: C - Bb - F/C ... landing on C major
        const stabs: [number[], number, number][] = [
          [[60, 64, 67], 0, 0.22],
          [[58, 62, 65], 0.25, 0.22],
          [[60, 65, 69], 0.5, 0.22],
          [[60, 64, 67, 72], 0.8, 1.4],
        ];
        for (const [ch, at, dur] of stabs) {
          const lp = this.ctx!.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(600, v.t + at);
          lp.frequency.linearRampToValueAtTime(3500, v.t + at + 0.06);
          lp.frequency.exponentialRampToValueAtTime(900, v.t + at + dur);
          lp.connect(v.out);
          v.extra.push(lp);
          for (const m of ch) {
            this.tone(v, { type: 'sawtooth', f: midi(m), at, a: 0.02, hold: dur * 0.4, dur, g: 0.07, dest: lp, detune: 6 });
            this.tone(v, { type: 'sawtooth', f: midi(m), at, a: 0.02, hold: dur * 0.4, dur, g: 0.05, dest: lp, detune: -6 });
          }
          this.tone(v, { type: 'sine', f: midi(ch[0] - 24), at, dur: dur * 0.8, g: 0.3 });
        }
        this.noise(v, { type: 'highpass', f: 5000, at: 0.8, dur: 1.4, g: 0.15 }); // cymbal
        return v;
      }
    }
  }

  // ================= player engine =================

  private buildEngine() {
    const c = this.ctx!;
    const t = c.currentTime;
    const bus = this.engineBus;
    const out = c.createGain();
    out.gain.value = 0;
    const sendVerb = c.createGain();
    sendVerb.gain.value = 0.05;
    out.connect(bus);
    out.connect(sendVerb).connect(this.verbIn);

    const pre = c.createGain();
    const drive = c.createWaveShaper();
    drive.curve = this.driveCurve(1.35); // soft saturation (2.2 was harsh at high rpm)
    drive.oversample = '2x';
    const body = c.createBiquadFilter(); // exhaust resonance
    body.type = 'peaking';
    body.Q.value = 1.6;
    body.gain.value = 4;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.8; // was 1.2: the resonant peak whistled on throttle
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 45;
    pre.connect(drive).connect(body).connect(lp).connect(hp).connect(out);

    const f0Params: { p: AudioParam; mul: number }[] = [];
    const oscs: OscillatorNode[] = [];
    // slow irregular wobble on every partial (two LFOs at unrelated rates): a held rpm no longer sounds like a test tone
    const wob = c.createGain();
    wob.gain.value = 1;
    for (const [f, d] of [[0.7, 5], [3.1, 3]]) {
      const l = c.createOscillator();
      l.frequency.value = f;
      const lg = c.createGain();
      lg.gain.value = d;
      l.connect(lg).connect(wob);
      l.start(t);
      oscs.push(l);
    }
    const addOsc = (type: OscillatorType | 'pulse', mul: number, gain: number, detune = 0) => {
      const o = c.createOscillator();
      if (type === 'pulse') o.setPeriodicWave(this.pulseWave);
      else o.type = type;
      o.detune.value = detune;
      wob.connect(o.detune);
      const g = c.createGain();
      g.gain.value = gain;
      o.connect(g).connect(pre);
      o.start(t);
      oscs.push(o);
      f0Params.push({ p: o.frequency, mul });
      return o;
    };
    addOsc('sawtooth', 1, 0.3);
    addOsc('pulse', 1, 0.16, 9);
    addOsc('sawtooth', 2, 0.04, -7);
    addOsc('sine', 0.5, 0.4);

    // combustion noise chopped at firing rate
    const nsrc = c.createBufferSource();
    nsrc.buffer = this.noiseBuf;
    nsrc.loop = true;
    const noiseBp = c.createBiquadFilter();
    noiseBp.type = 'bandpass';
    noiseBp.Q.value = 1.1;
    const nAmp = c.createGain();
    nAmp.gain.value = 0.14;
    const am = c.createOscillator();
    am.type = 'square';
    const amDepth = c.createGain();
    amDepth.gain.value = 0.2;
    am.connect(amDepth).connect(nAmp.gain);
    nsrc.connect(noiseBp).connect(nAmp).connect(pre);
    nsrc.start(t);
    am.start(t);
    oscs.push(am);
    f0Params.push({ p: am.frequency, mul: 1 });

    // tyre squeal: rubber, not a whistle. A broad band of noise around 1.1-1.6 kHz (Q 3.5, was 7 at 1.6-2.5 kHz),
    // a low scrub layer for body, and two soft sine partials with a slow flutter, all under a 2.8 kHz lowpass
    const squeal = c.createGain();
    squeal.gain.value = 0;
    const sqLp = c.createBiquadFilter();
    sqLp.type = 'lowpass';
    sqLp.frequency.value = 2800;
    sqLp.Q.value = 0.5;
    squeal.connect(sqLp).connect(bus);
    const squealBp = c.createBiquadFilter();
    squealBp.type = 'bandpass';
    squealBp.frequency.value = 1250;
    squealBp.Q.value = 3.5;
    const sn = c.createBufferSource();
    sn.buffer = this.noiseBuf;
    sn.loop = true;
    const snG = c.createGain();
    snG.gain.value = 0.8;
    sn.connect(squealBp).connect(snG).connect(squeal);
    const scrubLp = c.createBiquadFilter();
    scrubLp.type = 'lowpass';
    scrubLp.frequency.value = 420;
    const scrubG = c.createGain();
    scrubG.gain.value = 0.45;
    sn.connect(scrubLp).connect(scrubG).connect(squeal);
    sn.start(t, 1);
    const squealOsc: OscillatorNode[] = [];
    const flutter = c.createOscillator();
    flutter.frequency.value = 6.5;
    const flutterG = c.createGain();
    flutterG.gain.value = 22;
    flutter.connect(flutterG);
    flutter.start(t);
    oscs.push(flutter);
    for (const [f, g] of [[930, 0.05], [1395, 0.022]]) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      flutterG.connect(o.frequency);
      const og = c.createGain();
      og.gain.value = g;
      o.connect(og).connect(squeal);
      o.start(t);
      squealOsc.push(o);
    }

    // boost: an air rush, a low flame roar you feel more than hear, and a soft turbo whine
    const whoosh = c.createGain();
    whoosh.gain.value = 0;
    whoosh.connect(bus);
    const whooshBp = c.createBiquadFilter();
    whooshBp.type = 'bandpass';
    whooshBp.frequency.value = 700;
    whooshBp.Q.value = 0.7;
    const wn = c.createBufferSource();
    wn.buffer = this.noiseBuf;
    wn.loop = true;
    wn.connect(whooshBp).connect(whoosh);
    const roarLp = c.createBiquadFilter();
    roarLp.type = 'lowpass';
    roarLp.frequency.value = 240;
    roarLp.Q.value = 0.9;
    const roarG = c.createGain();
    roarG.gain.value = 1.6;
    wn.connect(roarLp).connect(roarG).connect(whoosh);
    wn.start(t, 2);
    const whine = c.createOscillator();
    whine.type = 'sine';
    whine.frequency.value = 1300;
    const whineG = c.createGain();
    whineG.gain.value = 0;
    whine.connect(whineG).connect(bus);
    whine.start(t);

    // wind / rolling noise
    const wind = c.createGain();
    wind.gain.value = 0;
    const windLp = c.createBiquadFilter();
    windLp.type = 'lowpass';
    windLp.frequency.value = 500;
    const rn = c.createBufferSource();
    rn.buffer = this.noiseBuf;
    rn.loop = true;
    rn.connect(windLp).connect(wind).connect(bus);
    rn.start(t, 0.5);

    this.eng = {
      oscs, f0Params, am, noiseBp, lp, body, gain: out, squeal, squealOsc, squealBp, whoosh, whooshBp, whine, whineG, wind,
      rpm: 0.15, gear: 0, shiftT: 0, lastT: t, prevThrottle: 0,
    };
  }

  /**
   * Call every frame for the local player's kart.
   * speed: m/s (|kart.speed|), throttle: -1..1, boosting: kart.boostTime > 0, drifting: kart.drifting.
   * Pass active=false (or call stopEngine) when dead / in menus.
   */
  setPlayerEngine(speed: number, throttle: number, boosting: boolean, drifting: boolean, active = true, driftTier = 0) {
    if (!this.ctx) return;
    if (!this.eng) {
      if (!active) return;
      this.buildEngine();
    }
    const e = this.eng!;
    const c = this.ctx;
    const t = c.currentTime;
    const dt = Math.min(0.1, Math.max(0.001, t - e.lastT || 0.016));
    e.lastT = t;
    const s = Math.abs(speed);
    const thr = clamp01(Math.abs(throttle));

    // --- fake gearbox ---
    const prevGear = e.gear;
    while (e.gear < GEARS.length - 1 && s > GEARS[e.gear] * 0.96) e.gear++;
    while (e.gear > 0 && s < GEARS[e.gear - 1] * 0.62) e.gear--;
    if (e.gear > prevGear) e.shiftT = 0.13;
    e.shiftT = Math.max(0, e.shiftT - dt);
    const lo = e.gear === 0 ? 0 : GEARS[e.gear - 1] * 0.55;
    let target = 0.18 + 0.82 * clamp01((s - lo) / (GEARS[e.gear] - lo));
    if (e.gear === 0) target = Math.max(target, 0.18 + thr * 0.45 * (1 - s / GEARS[0])); // clutch slip on launch
    if (boosting) target = Math.min(1.08, target + 0.08);
    if (!active) target = 0.18;
    const rate = target > e.rpm ? 3.2 : e.gear !== prevGear ? 18 : 3; // gentler rev-up
    e.rpm += (target - e.rpm) * Math.min(1, dt * rate);
    const rpm = e.rpm;

    const f0 = 34 + rpm * 150; // lower ceiling: no screaming top end
    for (const fp of e.f0Params) fp.p.setTargetAtTime(f0 * fp.mul, t, 0.025);
    e.noiseBp.frequency.setTargetAtTime(f0 * 6, t, 0.05);
    e.body.frequency.setTargetAtTime(220 + rpm * 480, t, 0.05);

    const cut = e.shiftT > 0 ? 0.35 : 1;
    const load = thr * cut;
    // brightness follows load, capped near 2 kHz (was 2.6 kHz with a resonant peak)
    e.lp.frequency.setTargetAtTime(320 + rpm * 800 + load * 900, t, 0.06);
    const g = active ? (0.06 + 0.035 * load + 0.025 * rpm) * (e.shiftT > 0 ? 0.75 : 1) : 0;
    e.gain.gain.setTargetAtTime(g, t, active ? 0.08 : 0.25);

    // tyre squeal, pitched up and thickened a touch per mini-turbo tier
    const sq = active && drifting && s > 5 ? 0.07 + 0.06 * clamp01(s / 23) + 0.012 * driftTier : 0;
    e.squeal.gain.setTargetAtTime(sq, t, sq > 0 ? 0.06 : 0.12);
    e.squealBp.frequency.setTargetAtTime(1100 + 350 * clamp01(s / 23) + 110 * driftTier + rnd(-60, 60), t, 0.08);
    const pitch = 1 + 0.05 * driftTier;
    e.squealOsc[0].detune.setTargetAtTime(1200 * Math.log2(pitch), t, 0.08);
    e.squealOsc[1].detune.setTargetAtTime(1200 * Math.log2(pitch * 1.02), t, 0.08);

    // boost
    const b = active && boosting ? 1 : 0;
    e.whoosh.gain.setTargetAtTime(b * 0.19, t, b ? 0.04 : 0.3);
    e.whooshBp.frequency.setTargetAtTime(500 + rpm * 1100, t, 0.1);
    e.whine.frequency.setTargetAtTime(1100 + rpm * 900, t, 0.1);
    e.whineG.gain.setTargetAtTime(b * 0.007, t, 0.12);

    e.wind.gain.setTargetAtTime(active ? 0.15 * clamp01(s / 35) ** 1.5 : 0, t, 0.2);

    // backfire pops when lifting at high rpm
    if (active && e.prevThrottle > 0.6 && thr < 0.1 && rpm > 0.7 && Math.random() < 0.4) this.pops();
    e.prevThrottle = thr;
  }

  /**
   * Muffle the whole world (death): the mix is low-passed down to ~`hz` almost instantly, held, then opens
   * back up over `seconds`. Sounds sent to the post bus (the death ring) stay clear.
   */
  muffle(seconds = 1.6, hz = 420) {
    if (!this.ctx || !this.muffleLp) return;
    const t = this.ctx.currentTime;
    const f = this.muffleLp.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(hz, Math.min(20000, f.value)), t);
    f.exponentialRampToValueAtTime(hz, t + 0.04);
    f.setValueAtTime(hz, t + seconds * 0.45);
    f.exponentialRampToValueAtTime(20000, t + seconds);
  }

  /** Open the muffle immediately (respawn / skip). */
  unmuffle(seconds = 0.25) {
    if (!this.ctx || !this.muffleLp) return;
    const t = this.ctx.currentTime;
    const f = this.muffleLp.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(40, f.value), t);
    f.exponentialRampToValueAtTime(20000, t + Math.max(0.02, seconds));
  }

  /** Duck the music for a big moment: depth 0..1 (0.5 = -6 dB), back over `seconds`. */
  duck(depth: number, seconds = 0.6) {
    if (!this.ctx || !this.musicDuck) return;
    const t = this.ctx.currentTime;
    const g = this.musicDuck.gain;
    const target = Math.max(0.15, 1 - clamp01(depth));
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.min(g.value, 1), t);
    g.linearRampToValueAtTime(target, t + 0.03);
    g.setTargetAtTime(1, t + 0.03 + seconds * 0.4, seconds * 0.35);
  }

  /**
   * Wall-scrape grind for the player kart: intensity 0..1 (0 = silent). Call every frame.
   * A mid-band grind (700-1600 Hz, Q 1.1; was a 1.8-4 kHz Q 2.5 rasp) with an irregular, noise-driven judder
   * instead of a 37 Hz sawtooth buzz, a low body rumble and only a hint of metal grit on top.
   */
  setScrape(intensity: number) {
    if (!this.ctx) return;
    const c = this.ctx;
    if (!this.scr) {
      if (intensity <= 0) return;
      const g = c.createGain();
      g.gain.value = 0;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900;
      bp.Q.value = 1.1;
      const n = c.createBufferSource();
      n.buffer = this.noiseBuf;
      n.loop = true;
      // judder: lowpassed noise (random, ~25 Hz) modulating the grind level
      const jn = c.createBufferSource();
      jn.buffer = this.noiseBuf;
      jn.loop = true;
      const jlp = c.createBiquadFilter();
      jlp.type = 'lowpass';
      jlp.frequency.value = 25;
      const jg = c.createGain();
      jg.gain.value = 9;
      const nG = c.createGain();
      nG.gain.value = 0.55;
      jn.connect(jlp).connect(jg).connect(nG.gain);
      n.connect(bp).connect(nG).connect(g);
      const rum = c.createBiquadFilter();
      rum.type = 'lowpass';
      rum.frequency.value = 180;
      const rumG = c.createGain();
      rumG.gain.value = 0.9;
      n.connect(rum).connect(rumG).connect(g);
      const grit = c.createBiquadFilter();
      grit.type = 'bandpass';
      grit.frequency.value = 3400;
      grit.Q.value = 0.8;
      const gritG = c.createGain();
      gritG.gain.value = 0.06;
      n.connect(grit).connect(gritG).connect(nG);
      g.connect(this.sfxBus);
      n.start(c.currentTime, 1.7);
      jn.start(c.currentTime, 0.3);
      this.scr = { g, bp };
    }
    const t = c.currentTime;
    const i = clamp01(intensity);
    this.scr.g.gain.setTargetAtTime(i * 0.3, t, i > 0 ? 0.03 : 0.08);
    this.scr.bp.frequency.setTargetAtTime(700 + 900 * i, t, 0.06);
  }

  stopEngine() {
    this.setScrape(0);
    if (this.eng) this.setPlayerEngine(0, 0, false, false, false);
  }

  private pops() {
    const n = 2 + Math.floor(Math.random() * 3);
    this.cur = CATS.kart;
    const v = this.voice(undefined, 0.45, 0.1, 0.15);
    this.cur = CATS.weapon;
    for (let i = 0; i < n; i++) {
      const at = 0.05 + Math.random() * 0.35;
      this.noise(v, { type: 'bandpass', f: rnd(400, 1100), q: 1.5, at, dur: 0.05, g: 0.45 });
      this.tone(v, { type: 'sine', f: 140, f2: 60, at, dur: 0.06, g: 0.3 });
    }
    v.out.disconnect();
    v.out.connect(this.engineBus);
    this.finish(v, 'wall_hit');
  }

  // ================= remote engines =================

  private buildRemote(): RemoteSlot {
    const c = this.ctx!;
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    const o2 = c.createOscillator();
    o2.setPeriodicWave(this.pulseWave);
    o2.detune.value = 12;
    const sub = c.createOscillator();
    sub.type = 'sine';
    // each slot sits a little apart in pitch so three engines never phase into one buzz
    const det = rnd(-25, 25);
    o1.detune.value = det;
    sub.detune.value = det;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    lp.Q.value = 0.7;
    const g = c.createGain();
    g.gain.value = 0;
    const panner = this.makePanner(this.listenerPos, true);
    const mixG = c.createGain();
    mixG.gain.value = 0.55;
    o1.connect(mixG);
    o2.connect(mixG);
    mixG.connect(lp);
    const subG = c.createGain();
    subG.gain.value = 0.5;
    sub.connect(subG).connect(lp);
    lp.connect(g).connect(panner).connect(this.engineBus);
    o1.start();
    o2.start();
    sub.start();
    return { id: null, o1, o2, sub, lp, g, panner };
  }

  /**
   * Engine hum for the 3 nearest other karts. Call every frame (or every few frames).
   * Quieter than the player's (about -10 dB at the same rpm), and darker with distance on top of the panner's
   * distance roll-off.
   */
  setRemoteEngines(list: RemoteEngineInfo[]) {
    if (!this.ctx) return;
    if (!list.length && !this.remotes.length) return;
    while (this.remotes.length < 3) this.remotes.push(this.buildRemote());
    const lp = this.listenerPos;
    const near = list
      .map((k) => ({ k, d: k.pos.distanceToSquared(lp) }))
      .filter((x) => x.d < 90 * 90)
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
    const ids = new Set(near.map((x) => x.k.id));
    for (const s of this.remotes) if (s.id !== null && !ids.has(s.id)) s.id = null;
    const t = this.ctx.currentTime;
    for (const { k, d: d2 } of near) {
      let slot = this.remotes.find((s) => s.id === k.id);
      let fresh = false;
      if (!slot) {
        slot = this.remotes.find((s) => s.id === null)!;
        slot.id = k.id;
        fresh = true;
      }
      this.setPannerPos(slot.panner, k.pos, !fresh);
      const s = Math.abs(k.speed);
      let gi = 0;
      while (gi < GEARS.length - 1 && s > GEARS[gi]) gi++;
      const lo = gi === 0 ? 0 : GEARS[gi - 1] * 0.55;
      const rpm = 0.18 + 0.82 * clamp01((s - lo) / (GEARS[gi] - lo));
      const f0 = 36 + rpm * 160;
      const d = Math.sqrt(d2);
      if (fresh) {
        // a slot handed to another kart: jump to its pitch, fade in (no glide from the previous kart)
        slot.o1.frequency.setValueAtTime(f0, t);
        slot.o2.frequency.setValueAtTime(f0, t);
        slot.sub.frequency.setValueAtTime(f0 * 0.5, t);
        slot.g.gain.cancelScheduledValues(t);
        slot.g.gain.setValueAtTime(0, t);
      }
      slot.o1.frequency.setTargetAtTime(f0, t, 0.05);
      slot.o2.frequency.setTargetAtTime(f0, t, 0.05);
      slot.sub.frequency.setTargetAtTime(f0 * 0.5, t, 0.05);
      slot.lp.frequency.setTargetAtTime((380 + rpm * 900) / (1 + d / 40), t, 0.08);
      slot.g.gain.setTargetAtTime(0.03 + 0.035 * rpm, t, fresh ? 0.2 : 0.1);
    }
    for (const s of this.remotes) if (s.id === null) s.g.gain.setTargetAtTime(0, t, 0.15);
  }

  // ================= ambience =================

  /**
   * Per-map ambience bed at a low level under the mix: stadium crowd, sluice water, tidebreak surf, junction city
   * hum, harbour water, desert / proving wind, foundry machinery. Pass a map id (unknown ids get wind) or null.
   */
  ambience(mapId: string | null) {
    this.ambWant = mapId;
    if (!this.ctx) return; // started by attach() once audio unlocks
    const kind: AmbienceKind | null = mapId ? MAP_AMBIENCE[mapId] ?? 'wind' : null;
    if (this.amb?.kind === kind) return;
    const c = this.ctx;
    const t = c.currentTime;
    const old = this.amb;
    if (old) {
      old.out.gain.cancelScheduledValues(t);
      old.out.gain.setTargetAtTime(0, t, 0.3);
      for (const s of old.srcs) s.stop(t + 1.6);
      const last = old.srcs[0];
      const free = () => {
        old.out.disconnect();
        for (const n of old.nodes) n.disconnect();
      };
      if (last) last.onended = free;
      else free();
    }
    this.amb = null;
    if (!kind) return;
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(AMB_GAIN[kind], t + 2.5);
    out.connect(this.ambBus);
    const bed: AmbBed = { kind, out, srcs: [], nodes: [] };
    // noise layer: filtered noise, optionally swelled by a slow LFO (two LFOs at unrelated rates = no audible loop)
    const layer = (type: BiquadFilterType, f: number, q: number, g: number, lfo?: [number, number, number?], fMod?: [number, number]) => {
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const flt = c.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = f;
      flt.Q.value = q;
      const gn = c.createGain();
      gn.gain.value = g;
      src.connect(flt).connect(gn).connect(out);
      bed.nodes.push(flt, gn);
      if (lfo) {
        for (const [rate, depth] of [[lfo[0], lfo[1]], [lfo[0] * 2.37, lfo[1] * (lfo[2] ?? 0.4)]]) {
          const l = c.createOscillator();
          l.frequency.value = rate;
          const lg = c.createGain();
          lg.gain.value = g * depth;
          l.connect(lg).connect(gn.gain);
          l.start(t);
          bed.srcs.push(l);
          bed.nodes.push(lg);
        }
      }
      if (fMod) {
        const l = c.createOscillator();
        l.frequency.value = fMod[0];
        const lg = c.createGain();
        lg.gain.value = fMod[1];
        l.connect(lg).connect(flt.frequency);
        l.start(t);
        bed.srcs.push(l);
        bed.nodes.push(lg);
      }
      src.start(t, Math.random() * 2.5);
      bed.srcs.push(src);
      return gn;
    };
    const hum = (f: number, g: number) => {
      const o = c.createOscillator();
      o.frequency.value = f;
      const gn = c.createGain();
      gn.gain.value = g;
      o.connect(gn).connect(out);
      o.start(t);
      bed.srcs.push(o);
      bed.nodes.push(gn);
    };
    switch (kind) {
      case 'crowd': {
        // murmur of a big crowd: two voice bands breathing, a low body; the swell gain lifts it on big moments
        const sw = c.createGain();
        sw.gain.value = 1;
        sw.connect(out);
        bed.nodes.push(sw);
        const g1 = layer('bandpass', 520, 0.9, 0.05, [0.11, 0.35]);
        const g2 = layer('bandpass', 1150, 1.4, 0.022, [0.07, 0.45]);
        g1.disconnect();
        g2.disconnect();
        g1.connect(sw);
        g2.connect(sw);
        layer('lowpass', 220, 0.7, 0.04, [0.05, 0.2]);
        bed.swell = sw;
        break;
      }
      case 'water':
        // dam spillway: steady low rush, a spray band that breathes, a deep rumble
        layer('lowpass', 750, 0.6, 0.07, [0.13, 0.15]);
        layer('bandpass', 2300, 0.6, 0.012, [0.09, 0.4]);
        layer('lowpass', 120, 0.7, 0.08);
        break;
      case 'surf':
        // waves rolling in every ~9 s, the hiss riding on them, wind over the walls
        layer('lowpass', 650, 0.6, 0.07, [0.11, 0.8, 0.25]);
        layer('highpass', 2600, 0.5, 0.006, [0.11, 0.85, 0.2]);
        layer('bandpass', 420, 1.3, 0.025, [0.06, 0.5], [0.08, 120]);
        break;
      case 'city':
        // distant traffic swells, the low city rumble, a faint 60 Hz mains hum
        layer('lowpass', 260, 0.7, 0.09, [0.05, 0.3]);
        layer('bandpass', 850, 1.6, 0.018, [0.035, 0.7], [0.04, 260]);
        hum(60, 0.012);
        hum(120, 0.006);
        break;
      case 'harbor':
        // water lapping the quay, gentle wind, a ship hum far off
        layer('lowpass', 480, 0.8, 0.06, [0.27, 0.6, 0.3]);
        layer('bandpass', 380, 1.2, 0.02, [0.06, 0.5], [0.07, 100]);
        hum(48, 0.01);
        break;
      case 'industrial':
        // furnace roar, machinery hum, a faint steam hiss
        layer('lowpass', 300, 0.7, 0.08, [0.08, 0.25]);
        layer('bandpass', 1900, 5, 0.006, [0.17, 0.6]);
        hum(50, 0.014);
        hum(100, 0.008);
        hum(150, 0.004);
        break;
      case 'wind':
        // gusting wind: a moving band-pass (gusts change the colour, not just the level) and a low rumble
        layer('bandpass', 480, 1.4, 0.045, [0.07, 0.6], [0.05, 160]);
        layer('lowpass', 160, 0.7, 0.05, [0.04, 0.3]);
        break;
    }
    this.amb = bed;
  }

  /** Stadium crowd swells for a big moment (0..1). */
  private crowdSwell(amt: number) {
    const sw = this.amb?.swell;
    if (!sw || !this.ctx || amt <= 0.05) return;
    const t = this.ctx.currentTime;
    const g = sw.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.max(1, g.value), t);
    g.linearRampToValueAtTime(1 + 1.6 * amt, t + 0.35);
    g.setTargetAtTime(1, t + 0.9, 0.8);
  }

  // ================= music =================

  musicMode(m: MusicMode) {
    if (m === this.mode) return;
    this.mode = m;
    if (!this.ctx) return;
    this.applyVolumes(false); // menu and match music have their own sliders
    if (m !== 'game') this.ambience(null); // beds belong to a match
    const c = this.ctx;
    const t = c.currentTime;
    const old = this.session;
    if (old) {
      old.out.gain.setTargetAtTime(0, t, 0.25);
      if (!this.offline) setTimeout(() => old.out.disconnect(), 2500);
    }
    this.session = null;
    if (m === 'off') return;

    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(1, t + (old ? 0.8 : 0.05));
    out.connect(this.musicBus);
    const duck = c.createGain();
    duck.connect(out);
    // dotted-eighth delay
    const bpm = m === 'game' ? 128 : 90;
    const delayIn = c.createGain();
    const delay = c.createDelay(2);
    delay.delayTime.value = (60 / bpm) * 0.75;
    const fb = c.createGain();
    fb.gain.value = m === 'game' ? 0.32 : 0.45;
    const dlp = c.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 2800;
    delayIn.connect(delay).connect(dlp).connect(fb).connect(delay);
    const dOut = c.createGain();
    dOut.gain.value = 0.5;
    dlp.connect(dOut).connect(out);
    const verbIn = c.createGain();
    verbIn.gain.value = m === 'game' ? 0.2 : 0.45;
    verbIn.connect(this.verbIn);
    this.session = { mode: m, out, duck, delayIn, verbIn, step: 0, next: t + 0.1, bpm };
    if (this.offline) {
      this.pump((this.ctx as OfflineAudioContext).length / c.sampleRate);
    } else this.pump(t + 0.2);
  }

  private pump(until: number) {
    const s = this.session;
    if (!s || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (!this.offline && s.next < now - 0.05) s.next = now + 0.03; // tab was throttled: skip ahead
    const stepDur = 60 / s.bpm / 4;
    while (s.next < until) {
      if (s.mode === 'game') this.gameStep(s, s.step, s.next, stepDur);
      else this.menuStep(s, s.step, s.next, stepDur);
      s.next += stepDur;
      s.step++;
    }
  }

  // --- instruments (all route into the session) ---
  private mv(s: MusicSession, t: number): Voice {
    return { t, r: 1, out: s.out, end: 0, extra: [] };
  }

  /** Disconnect per-note filters once the note's last source ends. */
  private mdone(v: Voice) {
    if (v.last && v.extra.length) {
      const ex = v.extra;
      v.last.onended = () => {
        for (const n of ex) n.disconnect();
      };
    }
  }

  private kick(s: MusicSession, t: number, g = 0.9) {
    const v = this.mv(s, t);
    this.tone(v, { type: 'sine', f: 150, f2: 45, sweep: 0.12, dur: 0.38, g });
    this.tone(v, { type: 'triangle', f: 900, f2: 200, sweep: 0.015, dur: 0.02, g: g * 0.25 });
    // sidechain duck
    s.duck.gain.setValueAtTime(0.45, t);
    s.duck.gain.setTargetAtTime(1, t + 0.02, 0.07);
    this.mdone(v);
  }

  private snare(s: MusicSession, t: number, g = 0.5) {
    const v = this.mv(s, t);
    this.noise(v, { type: 'bandpass', f: 2200, q: 0.7, dur: 0.18, g });
    this.noise(v, { type: 'highpass', f: 5000, dur: 0.1, g: g * 0.4 });
    this.tone(v, { type: 'triangle', f: 210, f2: 160, dur: 0.1, g: g * 0.7 });
    const send = this.ctx!.createGain();
    send.gain.value = 0.6;
    send.connect(s.verbIn);
    v.extra.push(send);
    this.noise(v, { type: 'bandpass', f: 1800, q: 0.7, dur: 0.12, g: g * 0.6, dest: send });
    this.mdone(v);
  }

  private hat(s: MusicSession, t: number, g: number, open = false) {
    const v = this.mv(s, t);
    this.noise(v, { type: 'highpass', f: 7500, dur: open ? 0.22 : 0.045, g });
    this.noise(v, { type: 'bandpass', f: 10000, q: 1.5, dur: open ? 0.16 : 0.03, g: g * 0.6 });
    this.mdone(v);
  }

  private crash(s: MusicSession, t: number) {
    const v = this.mv(s, t);
    this.noise(v, { type: 'highpass', f: 4500, dur: 1.6, g: 0.2 });
    this.noise(v, { type: 'bandpass', f: 6500, q: 0.6, dur: 0.9, g: 0.12 });
    this.mdone(v);
  }

  private bass(s: MusicSession, t: number, m: number, dur: number, g = 0.32, bright = 1) {
    const c = this.ctx!;
    const v: Voice = { t, r: 1, out: s.duck, end: 0, extra: [] };
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    v.extra.push(lp);
    lp.Q.value = 5;
    lp.frequency.setValueAtTime(200 + 1400 * bright, t);
    lp.frequency.exponentialRampToValueAtTime(180 + 200 * bright, t + dur);
    lp.connect(s.duck);
    this.tone(v, { type: 'sawtooth', f: midi(m), dur, hold: dur * 0.4, g, dest: lp });
    this.tone(v, { type: 'square', f: midi(m - 12), dur, hold: dur * 0.4, g: g * 0.5, dest: lp });
    this.mdone(v);
  }

  private lead(s: MusicSession, t: number, m: number, dur: number, g = 0.08) {
    const c = this.ctx!;
    const v: Voice = { t, r: 1, out: s.duck, end: 0, extra: [] };
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    v.extra.push(lp);
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(1500, t);
    lp.frequency.linearRampToValueAtTime(4200, t + 0.03);
    lp.frequency.exponentialRampToValueAtTime(1800, t + dur);
    lp.connect(s.duck);
    lp.connect(s.delayIn);
    lp.connect(s.verbIn);
    this.tone(v, { type: 'sawtooth', f: midi(m), a: 0.01, hold: dur * 0.5, dur, g, dest: lp, detune: 8, vib: [5.5, 10] });
    this.tone(v, { type: 'square', f: midi(m), a: 0.01, hold: dur * 0.5, dur, g: g * 0.7, dest: lp, detune: -8 });
    this.mdone(v);
  }

  private pad(s: MusicSession, t: number, notes: number[], dur: number, g: number, soft: boolean) {
    const c = this.ctx!;
    const v: Voice = { t, r: 1, out: s.duck, end: 0, extra: [] };
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    v.extra.push(lp);
    lp.frequency.value = soft ? 1400 : 1800;
    lp.connect(s.duck);
    lp.connect(s.verbIn);
    for (const m of notes) {
      const a = soft ? 0.8 : 0.15;
      this.tone(v, { type: soft ? 'triangle' : 'sawtooth', f: midi(m), a, hold: Math.max(0, dur - a - 0.2), dur: dur + 0.6, g, dest: lp, detune: 7 });
      this.tone(v, { type: soft ? 'sine' : 'sawtooth', f: midi(m), a, hold: Math.max(0, dur - a - 0.2), dur: dur + 0.6, g, dest: lp, detune: -7 });
    }
    this.mdone(v);
  }

  private guitar(s: MusicSession, t: number, root: number, dur: number, g: number) {
    const c = this.ctx!;
    const v: Voice = { t, r: 1, out: s.duck, end: 0, extra: [] };
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    v.extra.push(lp);
    lp.frequency.value = 2200;
    lp.connect(s.duck);
    const d = this.shaper(lp, 6, v);
    for (const [iv, det] of [[0, 4], [7, -4], [12, 2]]) {
      this.tone(v, { type: 'sawtooth', f: midi(root + iv), dur, g, dest: d, detune: det });
    }
    this.mdone(v);
  }

  private pluck(s: MusicSession, t: number, m: number, g: number) {
    const c = this.ctx!;
    const v: Voice = { t, r: 1, out: s.duck, end: 0, extra: [] };
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    v.extra.push(lp);
    lp.frequency.setValueAtTime(3500, t);
    lp.frequency.exponentialRampToValueAtTime(500, t + 0.3);
    lp.connect(s.duck);
    lp.connect(s.delayIn);
    lp.connect(s.verbIn);
    this.tone(v, { type: 'triangle', f: midi(m), dur: 0.45, g });
    this.tone(v, { type: 'square', f: midi(m), dur: 0.12, g: g * 0.3, dest: lp });
    this.mdone(v);
  }

  private gameStep(s: MusicSession, step: number, t: number, sd: number) {
    const st = step % 16;
    const bar = Math.floor(step / 16);
    const ci = bar % 8;
    const section = Math.floor(bar / 8) % 4; // 0 groove, 1 + lead, 2 breakdown, 3 full
    const ch = GAME_CHORDS[ci];
    const breakdown = section === 2;

    // drums
    if (breakdown) {
      if (st === 0 || st === 10) this.kick(s, t, 0.7);
    } else if (st % 4 === 0) this.kick(s, t);
    if (!breakdown && (st === 4 || st === 12)) this.snare(s, t);
    if (breakdown && st === 12) this.snare(s, t, 0.35);
    if (ci === 7 && !breakdown && st >= 12) this.snare(s, t, 0.18 + (st - 12) * 0.07); // fill
    if (st % 2 === 1 || breakdown) this.hat(s, t, st % 4 === 2 ? 0.09 : 0.045);
    else this.hat(s, t, st % 4 === 2 ? 0.14 : 0.06, st % 4 === 2 && section === 3);
    if (st === 0 && ci === 0) this.crash(s, t);

    // bass: driving eighths with octave pops
    if (st % 2 === 0) {
      const up = st === 6 || st === 14 ? 12 : 0;
      this.bass(s, t, ch.bass + 12 + up, sd * 1.7, breakdown ? 0.18 : 0.26, breakdown ? 0.3 : 1);
    }

    // pad on bar start
    if (st === 0) this.pad(s, t, ch.pad, sd * 16, breakdown ? 0.04 : 0.025, breakdown);

    // guitar chugs in groove + full
    if ((section === 0 || section === 3) && st % 2 === 0) {
      this.guitar(s, t, ch.bass + 24, st % 4 === 0 ? sd * 1.6 : sd * 0.8, st % 4 === 0 ? 0.05 : 0.03);
    }

    // lead
    if (section === 1 || section === 3) {
      const n = GAME_LEAD[ci][st];
      if (n) {
        let len = 1;
        while (st + len < 16 && !GAME_LEAD[ci][st + len] && len < 4) len++;
        this.lead(s, t, n + (section === 3 && bar % 2 ? 12 : 0), sd * len * 0.95);
      }
    } else if (breakdown) {
      // arp
      const notes = ch.pad;
      this.pluck(s, t, notes[st % notes.length] + 12, 0.08);
    }
  }

  private menuStep(s: MusicSession, step: number, t: number, sd: number) {
    const st = step % 16;
    const bar = Math.floor(step / 16);
    const ch = MENU_CHORDS[bar % 4];
    const section = Math.floor(bar / 4) % 2;
    if (st === 0) this.pad(s, t, ch.pad, sd * 16, 0.045, true);
    if (st === 0 || st === 10) this.kick(s, t, section ? 0.55 : 0.4);
    if (section && (st === 4 || st === 12)) {
      const v = this.mv(s, t); // rim click
      this.noise(v, { type: 'bandpass', f: 1800, q: 3, dur: 0.05, g: 0.18 });
      this.tone(v, { type: 'triangle', f: 420, dur: 0.04, g: 0.12 });
      this.mdone(v);
    }
    this.hat(s, t, st % 2 === 0 ? 0.03 : 0.015);
    if (st === 0 || st === 10) this.bass(s, t, ch.bass, sd * 6, 0.22, 0.15);
    if (st % 2 === 0) {
      const i = MENU_ARP[(st / 2) % MENU_ARP.length];
      this.pluck(s, t, ch.pad[i] + 12, 0.06 + (st === 0 ? 0.02 : 0));
    }
  }

  // ================= offline test helper =================

  /**
   * Render a sound offline (for automated tests). `what` is a one-shot name, 'engine',
   * 'music_game' or 'music_menu'. All volumes at 1 (worst case for clipping).
   */
  static async renderOffline(what: SfxName | 'engine' | 'music_game' | 'music_menu', seconds = 2.5, sampleRate = 44100) {
    const ctx = new OfflineAudioContext(2, Math.floor(seconds * sampleRate), sampleRate);
    const a = new GameAudio();
    a.attach(ctx);
    a.setVolumes(1, 1, 1);
    a.applyVolumes(true);
    if (what === 'engine') {
      a.setPlayerEngine(22, 1, true, true);
      a.setRemoteEngines([{ id: 1, pos: new THREE.Vector3(5, 0, 5), speed: 15 }]);
    } else if (what === 'music_game') a.musicMode('game');
    else if (what === 'music_menu') a.musicMode('menu');
    else a.play(what, what.startsWith('ui') || what.startsWith('count') || what === 'match_end' ? undefined : new THREE.Vector3(3, 0, 4));
    return ctx.startRendering();
  }
}
