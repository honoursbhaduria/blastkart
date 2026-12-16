export interface Controls {
  throttle: number; // -1..1
  steer: number; // -1..1 (left negative)
  drift: boolean;
  fire: boolean;
}

const down = new Set<string>();

window.addEventListener('keydown', (e) => {
  down.add(e.code);
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => down.delete(e.code));
window.addEventListener('blur', () => down.clear());

export function isDown(code: string) {
  return down.has(code);
}

export function readControls(): Controls {
  const f = isDown('KeyW') || isDown('ArrowUp') ? 1 : 0;
  const b = isDown('KeyS') || isDown('ArrowDown') ? 1 : 0;
  const l = isDown('KeyA') || isDown('ArrowLeft') ? 1 : 0;
  const r = isDown('KeyD') || isDown('ArrowRight') ? 1 : 0;
  return {
    throttle: f - b,
    steer: r - l,
    drift: isDown('ShiftLeft') || isDown('ShiftRight'),
    fire: isDown('Space'),
  };
}
