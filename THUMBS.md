# Item thumbnails

Shop, garage and inventory cards show a real 3D render of each item. Rendering those in the player's browser is slow
(one WebGL render per card, seconds each on weak or software GL), so every catalogue item is **pre-rendered at build
time** and served as a small static image.

```
npm run thumbs:build                      # render what changed since the last bake
npm run thumbs:build -- --force           # re-render everything
npm run thumbs:build -- --only=helmet:    # only ids containing "helmet:"
npm run thumbs:build -- --budget=240      # stop after ~240 s, save progress (run again to continue)
npm run thumbs:build -- --url=http://127.0.0.1:5198/   # use a dev server that is already running
npm run thumbs:measure [-- shop garage inventory] [--live]   # time-to-all-visible-thumbs, cold cache
```

Env: `THUMBS_PORT` (dev server the bake starts, default 5198), `THUMBS_CHROME` (browser binary, default Playwright's
Chromium), `THUMBS_URL` for `thumbs:measure`.

## What it makes

- `public/thumbs/<kind>/<id>.webp` - 384x264 (victory posters 384x240), webp q80 with alpha, transparent backdrop like
  the live renders. Kinds: `body` (every kart body: stock, shop, imported), `paint` (the garage palette), `livery`,
  `finish`, `rim`, `helmet`, `shell`, `visor`, `suit`, `wing`, `nose`, `exhaust`, `kart` (shop kart variants), `driver`,
  `victory`. Trails stay SVG.
- `public/thumbs/manifest.json` - `{ "<id>": { "file": "helmet/cadet.webp", "hash": "..." } }`, ids like
  `helmet:cadet@helmet`, `body:sprint@kart`, `paint:#e8471c@kart`, `victory:<id>@poster`.

Every item is shown on one **neutral reference look** (stock Sprint body, Ember paint, stock parts and pilot gear, see
`REF` in `dev/thumbs/page.ts`) so cards read the same for everyone.

## How it works

- `dev/thumbs/build.mjs` starts Vite (or uses `--url`), opens `dev/thumbs/build.html` in headless Chromium and renders
  all jobs in that one page through the game's own pipeline (`renderThumbForBuild` in `src/ui/thumbs3d.ts`,
  `victoryPoster` in `src/game/victory.ts`), then encodes them with sharp.
- **Incremental**: a job is skipped when its hash is unchanged. The hash covers the item definition, the reference
  look, the frame, `RENDER_VERSION` (in build.mjs; bump it when the studio rig in thumbs3d changes) and the render source
  files the job depends on (kartModel, driverModel, helmets, livery, meshKit, model loader, ... and the shop body's own
  file in `src/game/bodies/`). Items that left the catalogue are removed from the manifest and disk.
- **Runtime** (`src/ui/thumbStatic.ts`, `src/ui/thumbIds.ts`): the manifest is fetched once at boot. `requestThumb`
  maps its key to a manifest id and returns the static URL (`/thumbs/...webp?v=<hash>`) immediately; requests made in
  the first moments before the manifest lands are answered through `onThumbReady`. Only thumbs that depend on the
  player's own look (landing pilot portrait, lobby helmet) or items missing from the manifest are rendered live - one per
  idle slot in request (DOM) order, paused while the tab is hidden, dropped by `cancelPendingThumbs()`.
  `?thumbs=live` in the page URL ignores the manifest (debugging / before-after timing).
- **No manifest** (fresh clone, bake never run): everything falls back to live rendering, as before. `npm run build`
  does not need the bake.
- **Caching**: files are content-addressed by `?v=<hash>`; `server/server.js` and `vercel.json` serve `/thumbs/*.webp`
  with `max-age=31536000, immutable` and the manifest with `no-cache`.

Re-run `npm run thumbs:build` after adding or changing catalogue items, bodies or the kart/driver model code, and commit
`public/thumbs/`. Size budget: keep `public/thumbs` under 15 MB (the bake prints the total).
