import { rmSync } from 'node:fs';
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

export default defineConfig(({ command }) => ({
  plugins: [stripPrivate(), buildVersion()],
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
