export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Keeps key presses inside text inputs from reaching the game's global key handlers. */
export function stopKeys(root: HTMLElement) {
  const stop = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'text') e.stopPropagation();
  };
  root.addEventListener('keydown', stop);
  root.addEventListener('keyup', stop);
}

export function fmtTime(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const paintCache = new WeakMap<object, string>();
/** Best-effort livery colour of a kart (reads the clear-coated paint material of its mesh). */
export function kartColor(k: { mesh: { root: { traverse(cb: (o: any) => void): void } } }): string {
  const hit = paintCache.get(k);
  if (hit) return hit;
  let col = '#cfd3d8';
  let found = false;
  k.mesh.root.traverse((o: any) => {
    if (found || !o.isMesh) return;
    const m = o.material;
    if (m && m.isMeshPhysicalMaterial && m.clearcoat === 1 && m.metalness > 0.05 && m.metalness < 0.5) {
      col = '#' + m.color.getHexString();
      found = true;
    }
  });
  paintCache.set(k, col);
  return col;
}
