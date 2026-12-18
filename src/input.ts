export interface Controls {
  throttle: number; // -1..1
  steer: number; // -1..1 (left negative)
  drift: boolean;
  fire: boolean;
}

import { touchState, touchSteer, touchThrottle } from './ui/touch';

const down = new Set<string>();

/** typing in a field / using a slider or select: not driving, and the browser keeps its default (space, arrows) */
const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
window.addEventListener('keydown', (e) => {
  if (editable(e.target)) return;
  down.add(e.code);
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => down.delete(e.code));
window.addEventListener('blur', () => down.clear());

export function isDown(code: string) {
  return down.has(code);
}

export function drivingKeyHeld() {
  return down.has('KeyW') || down.has('KeyS') || down.has('KeyA') || down.has('KeyD') ||
    down.has('ArrowUp') || down.has('ArrowDown') || down.has('ArrowLeft') || down.has('ArrowRight') ||
    down.has('Space') || down.has('ShiftLeft') || down.has('ShiftRight');
}

export function readControls(): Controls {
  const f = isDown('KeyW') || isDown('ArrowUp') ? 1 : 0;
  const b = isDown('KeyS') || isDown('ArrowDown') ? 1 : 0;
  const l = isDown('KeyA') || isDown('ArrowLeft') ? 1 : 0;
  const r = isDown('KeyD') || isDown('ArrowRight') ? 1 : 0;
  // keyboard wins when pressed; otherwise the on-screen touch pad (phones / tablets)
  const kt = f - b, ks = r - l;
  return {
    throttle: kt !== 0 ? kt : touchThrottle(),
    steer: ks !== 0 ? ks : touchSteer(),
    drift: isDown('ShiftLeft') || isDown('ShiftRight') || touchState.drift,
    fire: isDown('Space') || touchState.fire,
  };
}
