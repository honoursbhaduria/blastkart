// Unit tests for the touch pad logic (src/ui/touch.ts): prefs cleaning, arrow steering ramp, arrows pad
// direction voting, joystick mapping, layout editor round trip. Runs in Node with the DOM stub.
//   node dev/net/bundle.mjs dev/touch.test.ts
import './net/domstub';
// a real in-memory store (the stub's is a no-op)
const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };
(globalThis as any).setTimeout = (globalThis as any).setTimeout ?? (() => 0);

const { cleanTouchPrefs, touchPrefs, saveTouchPrefs, touchSteer, touchThrottle, touchState, __touchTest } = await import('../src/ui/touch');

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, ev = '') => { if (cond) pass++; else fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${ev ? '  — ' + ev : ''}`); };
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) < e;

// ---- prefs
{
  const d = cleanTouchPrefs({});
  ok('defaults: buttons (arrows), size 1, no custom layout', d.scheme === 'arrows' && d.size === 1 && Object.keys(d.layout).length === 0);
  const c = cleanTouchPrefs({ scheme: 'wheel', opacity: 0.01, size: 9, haptics: 0, layout: { fire: { x: 2, y: -1, s: 5 }, hack: { x: 0.5, y: 0.5, s: 1 }, drift: 'no' } });
  ok('bad scheme falls back to the default buttons', c.scheme === 'arrows' && cleanTouchPrefs({ scheme: 'joystick' }).scheme === 'joystick');
  ok('opacity clamped to 0.3', c.opacity === 0.3);
  ok('size clamped to 1.6', c.size === 1.6);
  ok('haptics: only false turns it off', c.haptics === true && cleanTouchPrefs({ haptics: false }).haptics === false);
  ok('layout clamped', c.layout.fire?.x === 1 && c.layout.fire?.y === 0 && c.layout.fire?.s === 1.8, JSON.stringify(c.layout.fire));
  ok('unknown / malformed layout entries dropped', !('hack' in c.layout) && !('drift' in c.layout));
  ok('null / garbage input does not throw', cleanTouchPrefs(null).scheme === 'arrows' && cleanTouchPrefs('x').scheme === 'arrows');
  // server returns only the fields it validated: missing ones get defaults
  ok('partial server copy filled with defaults', cleanTouchPrefs({ layout: { fire: { x: 0.5, y: 0.5 } } }).layout.fire?.s === 1);
}
{
  saveTouchPrefs({ scheme: 'arrows', layout: { fire: { x: 0.7, y: 0.6, s: 1.2 } } });
  const p = touchPrefs();
  ok('save + load round trip (local)', p.scheme === 'arrows' && p.layout.fire?.x === 0.7 && p.layout.fire?.s === 1.2);
  saveTouchPrefs({ opacity: 0.5 });
  ok('partial save keeps the layout', touchPrefs().layout.fire?.x === 0.7 && touchPrefs().opacity === 0.5);
  saveTouchPrefs({ layout: {}, scheme: 'joystick', opacity: 0.9 });
}

// ---- arrows pad voting (finger position relative to the pad centre, in pad half-widths)
{
  const v = __touchTest.vote;
  const r = (pts: [number, number][]) => { const h = v(pts.map(([x, y]) => ({ x, y }))); return `${+h.accel}${+h.brake}${+h.left}${+h.right}`; };
  ok('centre: nothing', r([[0, 0]]) === '0000');
  ok('up = gas', r([[0, -0.7]]) === '1000');
  ok('down = brake', r([[0, 0.7]]) === '0100');
  ok('left / right', r([[-0.7, 0]]) === '0010' && r([[0.7, 0]]) === '0001');
  ok('corner up-left = gas + left', r([[-0.7, -0.7]]) === '1010');
  ok('two fingers up + right', r([[0, -0.7], [0.7, 0]]) === '1001');
  ok('gas wins over brake when both held', r([[0, -0.7], [0, 0.7]]) === '1000');
  // auto accelerate layout: LEFT / RIGHT on top, BRAKE under them; there is no forward
  const a = (pts: [number, number][]) => { const h = v(pts.map(([x, y]) => ({ x, y })), true); return `${+h.accel}${+h.brake}${+h.left}${+h.right}`; };
  ok('auto pad: left / right keys', a([[-0.6, -0.2]]) === '0010' && a([[0.6, -0.2]]) === '0001');
  ok('auto pad: top of the pad is steering, never gas', a([[-0.4, -0.8]]) === '0010' && a([[0.4, -0.8]]) === '0001');
  ok('auto pad: brake key = brake only', a([[0, 0.7]]) === '0100' && a([[0.3, 0.6]]) === '0100');
  ok('auto pad: brake corner = brake + that side', a([[-0.8, 0.6]]) === '0110' && a([[0.8, 0.6]]) === '0101');
  ok('auto pad: one thumb steering + one on the brake', a([[-0.6, -0.2], [0, 0.7]]) === '0110');
}

// ---- arrow steering ramp: not a digital snap, full lock in ~0.15 s, back to 0 fast
{
  let t = 1000;
  __touchTest.now = () => t;
  // the game reads the pad every frame: a frame with nothing held, then the arrow goes down
  __touchTest.hold({});
  touchSteer();
  __touchTest.hold({ left: true });
  t += 16; const s1 = touchSteer();
  ok('first frame of a held arrow is partial lock', s1 < 0 && s1 > -0.3, s1.toFixed(3));
  for (let i = 0; i < 12; i++) { t += 16; touchSteer(); }
  ok('full lock within ~0.2 s', near(touchSteer(), -1), touchSteer().toFixed(3));
  __touchTest.hold({});
  for (let i = 0; i < 6; i++) { t += 16; touchSteer(); }
  t += 16;
  ok('released arrow back to centre within ~0.1 s', touchSteer() === 0);
  __touchTest.hold({ accel: true });
  ok('up arrow = throttle 1', touchThrottle() === 1);
  __touchTest.hold({ brake: true });
  ok('down arrow = throttle -1', touchThrottle() === -1);
  __touchTest.hold({});
  ok('nothing held = coast', touchThrottle() === 0);
  // ---- auto accelerate (phones): the pad is on screen, nothing pressed -> the kart drives by itself
  ok('auto accelerate is on by default', cleanTouchPrefs({}).autoGas === true && cleanTouchPrefs({ autoGas: false }).autoGas === false);
  __touchTest.live(true);
  ok('auto: nothing pressed = full throttle', touchThrottle() === 1);
  __touchTest.hold({ brake: true });
  ok('auto: down arrow still brakes / reverses', touchThrottle() === -1);
  __touchTest.hold({});
  touchState.throttle = -1;
  ok('auto: stick pulled back brakes / reverses', touchThrottle() === -1);
  touchState.throttle = 0;
  // a menu over the match (online matches keep running under the pause menu): no driving off by itself
  const qs = (globalThis as any).document.querySelector;
  (globalThis as any).document.querySelector = (sel: string) => (sel.includes('.bk-pause') ? {} : null);
  __touchTest.live(true);
  ok('auto: paused -> the kart does not drive itself', touchThrottle() === 0);
  (globalThis as any).document.querySelector = qs;
  saveTouchPrefs({ autoGas: false });
  __touchTest.live(true);
  ok('auto accelerate off: nothing pressed = coast (old behaviour)', touchThrottle() === 0);
  saveTouchPrefs({ autoGas: true });
  __touchTest.live(false);
  ok('pad not mounted (desktop): never auto accelerates', touchThrottle() === 0);
}

// ---- joystick mapping
{
  const m = __touchTest.stick;
  ok('stick dead centre: coast, straight', m(0, 0).throttle === 0 && m(0, 0).steer === 0);
  ok('stick up = drive', m(0, -0.8).throttle === 1);
  ok('stick pulled back = brake / reverse', m(0, 0.8).throttle === -1);
  ok('stick hard right = full lock right', near(m(1, 0).steer, 1, 0.01));
  ok('small sideways nudge = gentle steer', Math.abs(m(0.25, -0.8).steer) < 0.25, m(0.25, -0.8).steer.toFixed(3));
  ok('pull back while steering hard still drives (no accidental brake)', m(0.9, 0.6).throttle === 1);
}

// ---- layout editor: a resized / dragged control is pushed back fully on screen and below the editor bar
{
  const n = __touchTest.nudge;
  const inside = n({ left: 100, top: 100, right: 200, bottom: 200 }, 844, 390, 60);
  ok('control already inside: no nudge', inside.dx === 0 && inside.dy === 0);
  const low = n({ left: 20, top: 250, right: 260, bottom: 470 }, 844, 390, 60);
  ok('steer grown past the bottom edge is moved up', low.dy === -(470 - 390 + 6) && low.dx === 0, JSON.stringify(low));
  const left = n({ left: -30, top: 100, right: 90, bottom: 220 }, 844, 390, 60);
  ok('past the left edge is moved right', left.dx === 36, JSON.stringify(left));
  const under = n({ left: 300, top: 20, right: 360, bottom: 80 }, 844, 390, 60);
  ok('under the editor bar is moved below it', under.dy === 60 + 6 - 20, JSON.stringify(under));
  const huge = n({ left: 0, top: 0, right: 900, bottom: 500 }, 844, 390, 60);
  ok('bigger than the screen: no NaN, centred-ish', Number.isFinite(huge.dx) && Number.isFinite(huge.dy));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
