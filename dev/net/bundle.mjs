// Bundles a TS test entry (and the game modules it imports) into one Node ESM file with rolldown, then runs it.
// usage: node dev/net/bundle.mjs dev/net/<entry>.ts [args...]
import { rolldown } from 'rolldown';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve, basename } from 'node:path';
const entry = resolve(process.argv[2]);
const outDir = resolve('node_modules/.cache/bk-net-tests');
mkdirSync(outDir, { recursive: true });
const out = resolve(outDir, basename(entry).replace(/\.ts$/, '.mjs'));
const bundle = await rolldown({
  input: entry,
  platform: 'node',
  external: ['three', /^three\//, 'ws', 'pg'],
  logLevel: 'warn',
  plugins: [
    {
      name: 'stub-assets',
      resolveId(id) {
        if (/\.(css|png|jpe?g|svg|glb|gltf|ktx2|hdr|webp|mp3|ogg|wav|woff2?)(\?.*)?$/.test(id)) return '\0stub:' + id + '.js'; // .js: rolldown refuses ids that still end in .css
      },
      load(id) {
        if (id.startsWith('\0stub:')) return 'export default ""';
      },
    },
  ],
  transform: { define: { 'import.meta.env': '{"DEV":false}' } },
});
await bundle.write({ file: out, format: 'esm', sourcemap: true, codeSplitting: false }); // one file: inline dynamic imports
const r = spawnSync(process.execPath, ['--enable-source-maps', out, ...process.argv.slice(3)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
