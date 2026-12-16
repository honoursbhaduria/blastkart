/**
 * Pre-rendered item thumbnails (npm run thumbs:build -> public/thumbs/). The manifest maps a thumb id
 * ("helmet:cadet@helmet", "body:sprint@kart", "victory:dance@poster") to a webp file + content hash; the hash goes in
 * the URL as ?v=, so the files can be cached forever. No manifest (fresh clone, build skipped) = every lookup misses and
 * thumbs3d renders live, exactly as before.
 */
type Entry = { file: string; hash: string };

const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
let map: Record<string, Entry> | null = null;
let done = false;
const waiters: (() => void)[] = [];

/** tooling (the thumbs build page) sets this so it never reads back its own output; ?thumbs=live forces live renders */
const off =
  !!(globalThis as { __bkNoStaticThumbs?: boolean }).__bkNoStaticThumbs ||
  (typeof location !== 'undefined' && /[?&]thumbs=live\b/.test(location.search));
const disabled = () => off;

const finish = (m: Record<string, Entry> | null) => {
  map = m;
  done = true;
  for (const w of waiters.splice(0)) w();
};

if (typeof fetch === 'function' && !disabled()) {
  fetch(`${base}thumbs/manifest.json`, { cache: 'no-cache' })
    .then((r) => (r.ok && /json/.test(r.headers.get('content-type') ?? '') ? r.json() : null))
    .then((j) => finish(j && typeof j === 'object' ? (j as Record<string, Entry>) : null))
    .catch(() => finish(null));
} else finish(null);

/** True once the manifest fetch has settled (found or not). */
export const staticReady = () => done;

/** Resolves when the manifest has settled. */
export function whenStatic(): Promise<void> {
  return done ? Promise.resolve() : new Promise((r) => waiters.push(r));
}

/** URL of the pre-rendered thumb for `id`, or null (not built / manifest not loaded yet / disabled). */
export function staticThumb(id: string): string | null {
  if (!map || disabled()) return null;
  const e = map[id];
  return e ? `${base}thumbs/${e.file}?v=${e.hash}` : null;
}
