/**
 * Stale-tab guard. A tab that was opened before a deploy keeps running the old bundle for as long as it stays open,
 * while the game server is already on the new code: online it then shows bugs that are fixed (and can break when the
 * two sides stop agreeing). The build id is baked in at build time and published as /version.json (vite.config.ts);
 * before going online the game compares them and reloads onto the new build.
 */
declare const __BUILD_ID__: string | undefined;
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
const KEY = 'bka.reloadedFor';

/** the deployed build id when it differs from this tab's, else null (also null offline / in dev / on any error) */
export async function newerBuild(): Promise<string | null> {
  if (BUILD_ID === 'dev') return null;
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
    const j = (await r.json()) as { build?: unknown };
    return typeof j.build === 'string' && j.build && j.build !== BUILD_ID ? j.build : null;
  } catch {
    return null;
  }
}

/**
 * Reload onto a newer deployed build. Returns true when a reload was started (the caller should stop what it was
 * doing). Reloads at most once per deployed build id, so a CDN that still serves the old bundle can't cause a loop.
 */
export async function reloadIfStale(): Promise<boolean> {
  const next = await newerBuild();
  if (!next) return false;
  try {
    if (sessionStorage.getItem(KEY) === next) return false;
    sessionStorage.setItem(KEY, next);
  } catch {
    return false; // no storage: can't guard against a loop, so don't reload
  }
  location.reload();
  return true;
}
