// Isolated landing-garage backdrop (src/ui/garageScene.ts via KartPreview).
// Query: ?cam=x,y,z,tx,ty,tz pins the camera; ?nodrive skips the drive-in; ?body=N&paint=%23hex picks the kart.
import '../src/brand/fonts';
import { KartPreview } from '../src/ui/preview';

const q = new URLSearchParams(location.search);
const host = document.getElementById('host')!;
const look = { body: Number(q.get('body') ?? 0), paint: q.get('paint') ?? '#1f9d6a', helmet: '#f2efe8', number: 7 };
const kp = new KartPreview(host, look, { env: 'garage' });
kp.setStage('showcase');
if (q.has('nodrive')) (kp as unknown as { drive: number }).drive = -1;
const cam = q.get('cam');
if (cam) {
  const v = cam.split(',').map(Number);
  kp.debugCamera = { pos: [v[0], v[1], v[2]], target: [v[3], v[4], v[5]] };
}
(window as unknown as { __kp: KartPreview }).__kp = kp;
const stats = document.getElementById('stats')!;
if (q.has('nostats')) stats.remove();
setInterval(() => (stats.textContent = `draw calls ${kp.drawCalls}`), 500);
