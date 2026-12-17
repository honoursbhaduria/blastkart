// Just enough DOM for the game modules to build kart meshes in Node (canvas textures draw into a no-op context).
const g = globalThis as any;
function ctx2d(c: { width: number; height: number }): any {
  const grad = { addColorStop() {} };
  const base: any = {
    canvas: c,
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createConicGradient: () => grad,
    createPattern: () => ({}),
    measureText: (t: string) => ({ width: t.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  return new Proxy(base, { get: (t, p) => (p in t ? t[p] : typeof p === 'string' && /^[a-z]/.test(p) ? () => undefined : undefined), set: (t, p, v) => ((t[p] = v), true) });
}
class El {
  style: any = {};
  children: El[] = [];
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  dataset: any = {};
  width = 300;
  height = 150;
  textContent = '';
  innerHTML = '';
  constructor(public tagName: string) {}
  getContext() {
    return ctx2d(this);
  }
  appendChild(c: El) {
    this.children.push(c);
    return c;
  }
  append() {}
  remove() {}
  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  toDataURL() {
    return 'data:,';
  }
}
if (!g.document) {
  g.document = { createElement: (t: string) => new El(t.toUpperCase()), createElementNS: (_n: string, t: string) => new El(t), body: new El('BODY'), head: new El('HEAD'), addEventListener() {}, querySelector: () => null, getElementById: () => null, documentElement: new El('HTML'), querySelectorAll: () => [], fonts: { load: async () => [] } };
  g.window = g;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.matchMedia = () => ({ matches: false, addEventListener() {} });
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.sessionStorage = g.localStorage;
  g.requestAnimationFrame = () => 0;
  g.location = { protocol: 'http:', host: 'localhost', search: '', href: 'http://localhost/' };
  g.OffscreenCanvas = undefined;
  g.Image = class { onload: any; src = ''; };
}
export {};
