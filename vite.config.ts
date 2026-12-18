import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// Never ship third-party / scratch folders that happen to sit under public/.
const EXCLUDE_FROM_DIST = ['assets/crashkarts'];
const stripPrivate = (): Plugin => {
  // honour --outDir / build.outDir (a hard-coded 'dist' let `vite build --outDir x` ship the private folders)
  let outDir = resolve(__dirname, 'dist');
  return {
    name: 'bk-strip-private-public',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    closeBundle() {
      for (const rel of EXCLUDE_FROM_DIST) rmSync(resolve(outDir, rel), { recursive: true, force: true });
    },
  };
};

// Build id: baked into the bundle and published as /version.json, so an open tab can tell that a newer build is
// deployed (src/buildCheck.ts) instead of playing online on old code against a new server.
const BUILD_ID = Date.now().toString(36);
const buildVersion = (): Plugin => ({
  name: 'bk-build-version',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) });
  },
});

// Asset pack (src/ui/assetPack.ts): every heavy file a match loads (textures, sky, map art, models), with its size
// and a content fingerprint, published as /asset-pack.json. The home screen downloads them into the browser's
// storage ahead of time; the service worker (public/sw.js) serves a stored copy only while its fingerprint still
// matches the current build, so a deploy never leaves anyone on an old file.
// (public/maps/ holds unused copies of the map art: the game imports the hashed versions)
const PACK_DIRS = ['assets/tex', 'assets/env', 'models'];
const PACK_EXT = /\.(webp|jpe?g|png|hdr|glb|ktx2)$/i;
const assetPack = (): Plugin => ({
  name: 'bk-asset-pack',
  apply: 'build',
  generateBundle(_o, bundle) {
    const files: { u: string; n: number; h: string }[] = [];
    const hash = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex').slice(0, 12);
    const walk = (rel: string) => {
      const abs = resolve(__dirname, 'public', rel);
      if (!existsSync(abs)) return;
      for (const f of readdirSync(abs)) {
        const r = `${rel}/${f}`;
        const full = resolve(abs, f);
        if (statSync(full).isDirectory()) walk(r);
        else if (PACK_EXT.test(f)) {
          const buf = readFileSync(full);
          files.push({ u: `/${r}`, n: buf.length, h: hash(buf) });
        }
      }
    };
    PACK_DIRS.forEach(walk);
    // images the game code imports (map cards / heroes): their names already carry a hash
    for (const [name, out] of Object.entries(bundle)) {
      if (out.type !== 'asset' || !PACK_EXT.test(name) || !name.startsWith('assets/')) continue;
      const src = out.source;
      files.push({ u: `/${name}`, n: typeof src === 'string' ? src.length : src.byteLength, h: hash(src) });
    }
    files.sort((x, y) => x.u.localeCompare(y.u));
    const total = files.reduce((t, f) => t + f.n, 0);
    this.emitFile({ type: 'asset', fileName: 'asset-pack.json', source: JSON.stringify({ build: BUILD_ID, total, files }) });
  },
});

export default defineConfig(({ command }) => ({
  plugins: [stripPrivate(), buildVersion(), assetPack()],
  define: { __BUILD_ID__: JSON.stringify(command === 'build' ? BUILD_ID : 'dev') },
  server: {
    port: 5173,
    // polling: many tools watch this repo at once; inotify watchers ran out and edits stopped reloading
    watch: { usePolling: true, interval: 300 },
    // /api = accounts / friends on the same game server (server/accounts.js)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true }, '/api': { target: 'http://localhost:8787' } },
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      // three.js in its own long-lived chunk: a game-code deploy no longer re-downloads ~700 KB of unchanged engine
      output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]/ }] } },
    },
  },
}));
