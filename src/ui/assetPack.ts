/**
 * Game asset pack: download the heavy game files (arena art, sky, textures and garage previews) once, ahead of play.
 *
 * Without it the first match fetches ~4.5 MB while it loads, and on a slow connection surfaces show up plain /
 * blurry until their textures arrive. With it every match starts sharp and loads from this device.
 *
 * - /asset-pack.json (written at build time, vite.config.ts) lists every file with its size and fingerprint.
 * - download() stores them in Cache Storage ('bk-pack'), each tagged with its fingerprint.
 * - src/assetWorker.js answers requests for those files from storage, only while the fingerprint matches the current
 *   build: after a deploy changed files are fetched fresh, and "Update" downloads only what changed.
 * Also: a device check (3D support, graphics level, frame rate) shown in the same panel.
 */
import { openPopup, type PopupHandle } from './popup';
import { notify } from './notify';
import { gfx } from '../gfx';

const PACK = 'bk-pack';
const LATER_KEY = 'bka.pack.later';
interface PackFile {
  u: string;
  n: number;
  h: string;
  offset?: number;
}
interface Pack {
  build: string;
  garage?: string;
  total: number;
  files: PackFile[];
}
export interface PackStatus {
  /** no pack on this build (dev server) or no Cache Storage (private mode / old browser) */
  available: boolean;
  total: number;
  /** bytes still to download for the current build */
  missing: number;
  state: 'none' | 'partial' | 'update' | 'ready';
}

let packP: Promise<Pack | null> | null = null;
const canCache = () => typeof caches !== 'undefined' && 'serviceWorker' in navigator && !!globalThis.crypto?.subtle;
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

function loadPack(): Promise<Pack | null> {
  packP ??= fetch('/asset-pack.json', { cache: 'no-store' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
    .then((j) => (j && Array.isArray(j.files) ? (j as Pack) : null))
    .catch(() => null);
  return packP;
}

/** The build injects its asset fingerprints into the worker. */
export function initAssetPack() {
  if (import.meta.env.DEV || !canCache()) return;
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
}

/** Which pack files this device holds right now, by their stored fingerprint. */
async function stored(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const c = await caches.open(PACK);
  // One cache read for the catalogue. Responses we store carry their own path.
  const entries = await c.matchAll();
  for (const res of entries) {
    const h = res.headers.get('x-bk-hash');
    const path = res.headers.get('x-bk-path');
    if (path && h) out.set(path, h);
  }
  return out;
}

export async function packStatus(): Promise<PackStatus> {
  const p = canCache() ? await loadPack() : null;
  if (!p) return { available: false, total: 0, missing: 0, state: 'none' };
  const have = await stored().catch(() => new Map<string, string>());
  let missing = 0;
  let old = 0;
  for (const f of p.files) {
    const h = have.get(f.u);
    if (h === f.h) continue;
    missing += f.n;
    if (h) old++;
  }
  const state = missing === 0 ? 'ready' : have.size === 0 ? 'none' : old > 0 ? 'update' : 'partial';
  return { available: true, total: p.total, missing, state };
}

let downloading: Promise<boolean> | null = null;
type Progress = (done: number, total: number) => void;
const listeners = new Set<Progress>();
// Closing and reopening the popup must not start a second download in this tab.
export function downloadPack(onProgress: Progress): Promise<boolean> {
  listeners.add(onProgress);
  downloading ??= installPack((done, total) => {
    for (const report of listeners) report(done, total);
  }).finally(() => {
    downloading = null;
    listeners.clear();
  });
  return downloading;
}

async function installPack(onProgress: Progress): Promise<boolean> {
  const p = await loadPack();
  if (!p) return false;
  const c = await caches.open(PACK);
  const have = await stored().catch(() => new Map<string, string>());
  const todo = p.files.filter((f) => have.get(f.u) !== f.h);
  const total = todo.reduce((t, f) => t + f.n, 0);
  let done = 0;
  let failed = 0;
  onProgress(0, total);
  // When installing the full catalogue, avoid a separate round trip for every cosmetic.
  // A partial update uses individual files. A failed bundle request falls back to the same path.
  const previews = p.files.filter(f => f.offset !== undefined);
  let archive: ArrayBuffer | undefined;
  if (p.garage && previews.length && previews.every(f => !have.has(f.u))) {
    try {
      const res = await fetch(p.garage, { signal: AbortSignal.timeout(30000) });
      if (res.ok) archive = await res.arrayBuffer();
    } catch { /* retry individual files */ }
  }
  const one = async (f: PackFile) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        let buf: ArrayBuffer;
        let mime: string;
        if (archive && f.offset !== undefined && attempt === 0) {
          buf = archive.slice(f.offset, f.offset + f.n);
          mime = f.u.endsWith('.json') ? 'application/json' : 'image/webp';
        } else {
          // Verify previously downloaded pack files on migration before fetching them again.
          const old = attempt === 0 ? await c.match(f.u) : undefined;
          const r = old ?? await fetch(f.u, { cache: 'reload', signal: AbortSignal.timeout(30000) });
          if (!r.ok) throw new Error(String(r.status));
          buf = await r.arrayBuffer();
          mime = r.headers.get('content-type') ?? 'application/octet-stream';
        }
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
        const hash = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
        if (buf.byteLength !== f.n || hash !== f.h) throw new Error('Asset version mismatch');
        await c.put(f.u, new Response(buf, { headers: { 'content-type': mime, 'x-bk-hash': f.h, 'x-bk-path': f.u } }));
        done += f.n;
        onProgress(done, total);
        return;
      } catch {
        await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
      }
    }
    failed++;
  };
  // a few at a time: fast on good connections, gentle on phones
  const queue = todo.slice();
  await Promise.all(Array.from({ length: 4 }, async () => { for (let f = queue.shift(); f; f = queue.shift()) await one(f); }));
  // files the current build no longer has
  const keep = new Set(p.files.map((f) => f.u));
  for (const req of await c.keys()) if (!keep.has(new URL(req.url).pathname)) await c.delete(req);
  return failed === 0;
}

// ---------------------------------------------------------------- device check
export interface DeviceReport {
  webgl2: boolean;
  tier: string;
  fps: number;
  ok: boolean;
}
/** Can this device run the game, and how well (measured on the live home screen, which renders the 3D garage). */
export async function deviceCheck(ms = 1500): Promise<DeviceReport> {
  let webgl2 = false;
  try {
    const cv = document.createElement('canvas');
    const gl = cv.getContext('webgl2');
    webgl2 = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webgl2 = false;
  }
  const fps = await new Promise<number>((res) => {
    let n = 0;
    const t0 = performance.now();
    const f = (t: number) => {
      n++;
      if (t - t0 < ms) requestAnimationFrame(f);
      else res(Math.round((n * 1000) / (t - t0)));
    };
    requestAnimationFrame(f);
  });
  const tier = gfx().tier;
  return { webgl2, tier, fps, ok: webgl2 && fps >= 20 };
}

// ---------------------------------------------------------------- UI
const ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="skewX(-12) translate(2.5 0)"><path d="M10 2h4v9.2l3.3-3.3 2.8 2.8L12 18.8 3.9 10.7l2.8-2.8L10 11.2z M3 20h18v3H3z" fill="currentColor"/></g></svg>';
const STATE_LINE: Record<PackStatus['state'], string> = {
  none: 'Not downloaded',
  partial: 'Partly downloaded',
  update: 'Update available',
  ready: 'Downloaded · ready',
};

/** The top-bar button's look (landing.ts): a dot while the pack is missing or out of date. */
export async function refreshPackButton(btn: HTMLElement | null) {
  if (!btn) return;
  const s = await packStatus();
  btn.hidden = !s.available;
  btn.classList.toggle('need', s.available && s.state !== 'ready');
  btn.title = s.available ? `Game assets: ${STATE_LINE[s.state]}` : '';
}

/** The Game assets panel: size, state, download with progress, and the device check. */
export function openAssetPanel(onChange?: () => void): PopupHandle {
  const body = document.createElement('div');
  body.className = 'apk';
  body.innerHTML = `
    <p class="apk-lead">Save arena textures, skies and map art, plus kart, helmet, outfit and upgrade previews on this device. Online matches still need a connection.</p>
    <div class="apk-row"><span class="k">Size</span><b class="apk-size">…</b></div>
    <div class="apk-row"><span class="k">Status</span><b class="apk-state">Checking…</b></div>
    <div class="apk-bar" hidden><i></i></div>
    <div class="apk-h">Device check</div>
    <div class="apk-dev"><span>Checking this device…</span></div>`;
  let busy = false;
  const p = openPopup({
    title: 'Game assets',
    kicker: 'Smooth matches',
    icon: ICON,
    body,
    size: 'sm',
    className: 'apk-pop',
    actions: [
      { label: 'Close' },
      {
        label: 'Download',
        id: 'dl',
        primary: true,
        run: (h) => {
          if (busy) return false;
          busy = true;
          const btn = h.q<HTMLButtonElement>('[data-x="dl"]');
          if (btn) btn.disabled = true;
          const bar = body.querySelector<HTMLElement>('.apk-bar')!;
          const fill = bar.querySelector('i')!;
          const st = body.querySelector('.apk-state')!;
          bar.hidden = false;
          void downloadPack((done, total) => {
            const f = total ? done / total : 1;
            fill.style.width = `${Math.round(f * 100)}%`;
            st.textContent = `Downloading… ${mb(done)} of ${mb(total)}`;
          }).catch(() => false).then(async (ok) => {
            busy = false;
            st.textContent = ok ? 'Downloaded · ready' : 'Some files failed. Try again';
            if (btn) btn.disabled = false;
            await show();
            onChange?.();
            if (!ok) st.textContent = 'Download incomplete. Check storage and connection, then retry.';
            if (ok) notify({ title: 'Game assets ready', body: 'Matches now load from this device', kind: 'success' });
          });
          return false;
        },
      },
    ],
  });
  const show = async () => {
    const s = await packStatus();
    body.querySelector('.apk-size')!.textContent = s.available ? (s.state === 'ready' ? mb(s.total) : `${mb(s.missing)} to download (${mb(s.total)} total)`) : 'Not available here';
    if (!busy) body.querySelector('.apk-state')!.textContent = s.available ? STATE_LINE[s.state] : 'Not available in this browser';
    const btn = p.q<HTMLButtonElement>('[data-x="dl"]');
    if (btn) {
      btn.disabled = !s.available || s.state === 'ready';
      const lb = btn.querySelector('span') ?? btn;
      lb.textContent = s.state === 'update' ? 'Update' : s.state === 'ready' ? 'Downloaded' : 'Download';
    }
  };
  void show();
  void deviceCheck().then((d) => {
    const dev = body.querySelector('.apk-dev')!;
    dev.innerHTML = `
      <div class="apk-row"><span class="k">3D graphics</span><b class="${d.webgl2 ? 'good' : 'bad'}">${d.webgl2 ? 'Supported' : 'Not available'}</b></div>
      <div class="apk-row"><span class="k">Graphics level</span><b>${d.tier.toUpperCase()} (set for this device)</b></div>
      <div class="apk-row"><span class="k">Home screen</span><b class="${d.fps >= 30 ? 'good' : d.fps >= 20 ? '' : 'bad'}">${d.fps} FPS</b></div>
      <p class="apk-note">${!d.webgl2 ? 'Turn on hardware acceleration in your browser settings to play.' : d.fps < 20 ? 'This device is slow on the home screen. In a match the game lowers graphics automatically to stay smooth.' : '3D is available. Match FPS depends on the arena and device load.'}</p>`;
  });
  return p;
}

/** Once per session on the home screen: a player without the pack (or with an outdated one) gets the offer. */
let alerted = false;
export async function maybeOfferPack(signal: AbortSignal, onChange?: () => void) {
  if (alerted) return;
  const s = await packStatus();
  if (signal.aborted || alerted || !s.available || s.state === 'ready') return;
  try {
    const later = Number(localStorage.getItem(LATER_KEY) ?? 0);
    if (later && Date.now() - later < 3 * 864e5) return; // "Later": ask again in 3 days
  } catch {
    /* storage blocked */
  }
  alerted = true;
  const offer = notify({
    title: s.state === 'update' ? 'Game assets update' : 'Download game assets',
    eyebrow: 'Smooth matches',
    body: `${mb(s.missing)}, once. Load maps, karts, helmets and gear previews from this device.`,
    icon: ICON,
    duration: 0,
    actions: [
      { label: 'Download', primary: true, run: () => void openAssetPanel(onChange) },
      {
        label: 'Later',
        run: () => {
          try {
            localStorage.setItem(LATER_KEY, String(Date.now()));
          } catch {
            /* storage blocked */
          }
        },
      },
    ],
  });
  // This persistent home-screen offer must never cover the controls or Back to lobby.
  signal.addEventListener('abort', () => offer.close(), { once: true });
}
