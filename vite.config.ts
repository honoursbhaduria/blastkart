import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// Never ship third-party / scratch folders that happen to sit under public/.
const EXCLUDE_FROM_DIST = ['assets/crashkarts'];
const stripPrivate = (): Plugin => ({
  name: 'bk-strip-private-public',
  apply: 'build',
  closeBundle() {
    for (const rel of EXCLUDE_FROM_DIST) rmSync(resolve(__dirname, 'dist', rel), { recursive: true, force: true });
  },
});

export default defineConfig({
  plugins: [stripPrivate()],
  server: {
    port: 5173,
    // polling: many tools watch this repo at once; inotify watchers ran out and edits stopped reloading
    watch: { usePolling: true, interval: 300 },
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
  build: { chunkSizeWarningLimit: 1500 },
});
