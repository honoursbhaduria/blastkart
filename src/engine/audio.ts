export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private noise: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private nextNote = 0;
  private step = 0;
  private running = false;

  async start(master: number, music: number, sfx: number) {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.build();
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.setVolumes(master, music, sfx);
    this.startEngine();
    this.startMusic();
    this.running = true;
  }

  private build() {
    const ctx = this.ctx;
    if (!ctx) return;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);

    this.musicGain = ctx.createGain();
    this.musicGain.connect(this.master);
    this.sfxGain = ctx.createGain();
    this.sfxGain.connect(this.master);

    const len = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 520;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 62;
    this.engineOsc.connect(this.engineFilter);
    this.engineOsc.start();

    this.engineSub = ctx.createOscillator();
    this.engineSub.type = 'square';
    this.engineSub.frequency.value = 31;
    this.engineSub.connect(this.engineFilter);
    this.engineSub.start();
  }

  setVolumes(master: number, music: number, sfx: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master?.gain.setTargetAtTime(clamp(master), t, 0.05);
    this.musicGain?.gain.setTargetAtTime(clamp(music) * 0.5, t, 0.05);
    this.sfxGain?.gain.setTargetAtTime(clamp(sfx), t, 0.05);
  }

  setEngine(speed: number, boosting: boolean) {
    if (!this.ctx || !this.engineOsc || !this.engineGain || !this.engineFilter || !this.engineSub) return;
    const t = this.ctx.currentTime;
    const ratio = clamp(Math.abs(speed) / 30, 0, 1.3);
    const base = 58 + ratio * 92 + (boosting ? 22 : 0);
    this.engineOsc.frequency.setTargetAtTime(base, t, 0.06);
    this.engineSub.frequency.setTargetAtTime(base * 0.5, t, 0.06);
    this.engineGain.gain.setTargetAtTime(0.018 + ratio * 0.05 + (boosting ? 0.02 : 0), t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(340 + ratio * 900 + (boosting ? 500 : 0), t, 0.08);
  }

  private startEngine() {
    this.engineGain?.gain.setTargetAtTime(0.02, this.ctx?.currentTime ?? 0, 0.2);
  }

  private startMusic() {
    if (!this.ctx || this.musicTimer !== null) return;
    this.nextNote = this.ctx.currentTime + 0.1;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 90);
  }

  private scheduleMusic() {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;
    const pattern = [0, 7, 3, 7, 10, 7, 3, 5, 0, 7, 3, 7, 12, 10, 7, 5];
    const root = 55;
    while (this.nextNote < ctx.currentTime + 0.3) {
      const semis = pattern[this.step % pattern.length];
      const freq = root * Math.pow(2, semis / 12);
      this.note(freq, this.nextNote, 0.16, 0.05, 'triangle');
      if (this.step % 4 === 0) this.note(root / 2, this.nextNote, 0.4, 0.06, 'sine');
      this.step++;
      this.nextNote += 0.22;
    }
  }

  private note(freq: number, when: number, dur: number, gain: number, type: OscillatorType) {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(gain, when + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  }

  private blip(freq: number, dur: number, type: OscillatorType, gain = 0.14, slide = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private burst(dur: number, gain: number, cutoff: number) {
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(120, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    src.start(t);
    src.stop(t + dur);
  }

  shot(remote = false) {
    this.blip(remote ? 520 : 680, 0.09, 'square', remote ? 0.05 : 0.12, -240);
    this.burst(0.08, remote ? 0.03 : 0.06, 2600);
  }

  hit() {
    this.blip(180, 0.07, 'triangle', 0.1, -60);
  }

  explosion(remote = false) {
    this.burst(remote ? 0.5 : 0.7, remote ? 0.18 : 0.4, 1800);
    this.blip(70, 0.4, 'sine', remote ? 0.12 : 0.28, -40);
  }

  pickup() {
    this.blip(660, 0.1, 'triangle', 0.12, 220);
    window.setTimeout(() => this.blip(990, 0.12, 'triangle', 0.1, 160), 80);
  }

  shield() {
    this.blip(320, 0.35, 'sine', 0.12, 340);
  }

  nitro() {
    this.burst(0.5, 0.12, 900);
    this.blip(160, 0.4, 'sawtooth', 0.1, 600);
  }

  ui() {
    this.blip(420, 0.05, 'square', 0.06, 90);
  }

  countdown(final = false) {
    this.blip(final ? 880 : 440, final ? 0.35 : 0.12, 'square', 0.14);
  }

  death() {
    this.blip(240, 0.5, 'sawtooth', 0.16, -170);
  }

  stop() {
    this.running = false;
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.engineGain?.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.1);
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(1, v));
}
