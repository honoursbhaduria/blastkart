// Audio test bench: /dev/audio.html
import * as THREE from 'three';
import { GameAudio, SFX_NAMES, type MusicMode, type SfxName } from '../src/audio/audio';

const audio = new GameAudio();
(window as any).gameAudio = audio;
(window as any).GameAudio = GameAudio;
(window as any).SFX_NAMES = SFX_NAMES;
(window as any).THREE = THREE;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (s: string) => ($('log').textContent = s);
window.addEventListener('pointerdown', () => audio.unlock(), { capture: true });
window.addEventListener('keydown', () => audio.unlock(), { capture: true });

const listener = new THREE.Vector3();
let yaw = 0;

for (const name of SFX_NAMES) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => {
    audio.unlock();
    let pos: THREE.Vector3 | undefined;
    if ($<HTMLInputElement>('spatial').checked) {
      const a = Math.random() * Math.PI * 2;
      const d = 4 + Math.random() * 25;
      pos = new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d);
    }
    audio.play(name as SfxName, pos);
    log(`play('${name}'${pos ? `, (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)})` : ''})`);
  };
  b.onmouseenter = () => audio.play('ui_hover');
  $('sfx').appendChild(b);
}

const modes: MusicMode[] = ['menu', 'game', 'off'];
const mbtns: HTMLButtonElement[] = [];
for (const m of modes) {
  const b = document.createElement('button');
  b.textContent = 'music: ' + m;
  b.onclick = () => {
    audio.unlock();
    audio.musicMode(m);
    mbtns.forEach((x) => x.classList.toggle('on', x === b));
  };
  mbtns.push(b);
  $('music').appendChild(b);
}

let engineOn = false;
$('engOn').onclick = () => {
  audio.unlock();
  engineOn = !engineOn;
  $('engOn').classList.toggle('on', engineOn);
  $('engOn').textContent = engineOn ? 'Engine off' : 'Engine on';
  if (!engineOn) audio.stopEngine();
};

const vols = () => {
  const v = (id: string) => +$<HTMLInputElement>(id).value;
  audio.setVolumes(v('vm'), v('vmu'), v('vs'), v('vui'), v('veng'));
  audio.setReduceHarsh($<HTMLInputElement>('harsh').checked);
};
for (const id of ['vm', 'vmu', 'vs', 'vui', 'veng', 'harsh']) $(id).addEventListener('input', vols);
vols();

for (const m of ['stadium', 'sluice', 'tidebreak', 'junction', 'harbor', 'desert', 'foundry', 'proving', 'off']) {
  const b = document.createElement('button');
  b.textContent = 'amb: ' + m;
  b.onclick = () => {
    audio.unlock();
    audio.ambience(m === 'off' ? null : m);
    log(JSON.stringify(audio.debugStats()));
  };
  $('amb').appendChild(b);
}

let speed = 0;
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const sl = $<HTMLInputElement>('speed');
  const thr = +$<HTMLInputElement>('throttle').value;
  const boosting = $<HTMLInputElement>('boost').checked;
  if ($<HTMLInputElement>('auto').checked) {
    const max = boosting ? 37 : 27;
    speed += (thr > 0 ? 22 * thr * (1 - speed / max) : -6) * dt;
    speed = Math.max(0, speed);
    sl.value = String(speed);
  } else speed = +sl.value;
  $('speedV').textContent = speed.toFixed(1);
  audio.updateListener(listener, yaw);
  if (engineOn) audio.setPlayerEngine(speed, thr, boosting, $<HTMLInputElement>('drift').checked);
  if ($<HTMLInputElement>('remote').checked) {
    const t = now / 1000;
    audio.setRemoteEngines(
      [0, 1, 2].map((i) => ({
        id: i,
        pos: new THREE.Vector3(Math.cos(t * 0.6 + i * 2.1) * (8 + i * 6), 0, Math.sin(t * 0.6 + i * 2.1) * (8 + i * 6)),
        speed: 12 + 10 * Math.sin(t * 0.5 + i),
      })),
    );
  } else audio.setRemoteEngines([]);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// oscilloscope + peak meter
const cv = $<HTMLCanvasElement>('scope');
const g2 = cv.getContext('2d')!;
let peakHold = 0;
const buf = new Float32Array(2048);
function scope() {
  const an = audio.analyser();
  g2.clearRect(0, 0, cv.width, cv.height);
  if (an) {
    an.getFloatTimeDomainData(buf);
    let pk = 0;
    g2.strokeStyle = '#ff6a1a';
    g2.beginPath();
    for (let i = 0; i < buf.length; i++) {
      pk = Math.max(pk, Math.abs(buf[i]));
      const x = (i / buf.length) * cv.width;
      const y = cv.height / 2 - buf[i] * (cv.height / 2);
      if (i) g2.lineTo(x, y);
      else g2.moveTo(x, y);
    }
    g2.stroke();
    peakHold = Math.max(pk, peakHold * 0.995);
    g2.fillStyle = '#8a93a6';
    g2.font = '12px monospace';
    g2.fillText(`peak ${peakHold.toFixed(3)}`, 8, 16);
  }
  requestAnimationFrame(scope);
}
requestAnimationFrame(scope);
