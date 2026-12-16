# Code / Server QA Report — Blastkart Arena (2026-12-16)

Scope: static + server QA. No browser runs; the runtime QA agent covered those. Nothing was committed or redeployed.

## Results

| Check | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `vite build` | pass, no chunk-size warning |
| `node dev/qa/server.test.mjs` (new) | **38/38 pass** |
| scratchpad `bots/bottest.mjs` (34 checks) | ALL PASS against the patched server |
| scratchpad `rooms/roomtest.mjs` | ALL PASS |
| scratchpad `rooms/sim.mjs` | T01–T24 pass |
| Prod `/health` | `{"ok":true,…}` |
| Prod wss hello (protocol v1, 1 connection) | welcome + pong OK. Prod still runs the old server: token length 21 |

### Bundle size, before → after

| Chunk | Before | After |
|---|---|---|
| main `index-*.js` | 1,649 KB (gz 520) | 1,037 KB (gz 368) |
| `three-*.js` (new chunk, modulepreloaded) | — | 636 KB (gz 160) |
| GLTFLoader / meshopt / SkeletonUtils | lazy | lazy (unchanged) |

- **What the split changes:** the first visit downloads the same total. After a game-code deploy, returning players no longer re-download three.js. This only holds once the immutable-cache headers below are live.
- **Further splitting I left open:** lazy-loading maps, victory and collection/shop. These are synchronous APIs (`getMap`, `showResultBanner`), and other agents are actively editing them. It would save roughly 100–150 KB gz.
- **Dist contents:** 15 MB in total. No dev pages, no source maps, no crashkarts. `public/models/*` folders are empty.

## Findings

| # | Sev | File:line | Issue | Status |
|---|---|---|---|---|
| 1 | **P0** | server/server.js (static handler, `decodeURIComponent`) | One anonymous request like `GET /%E0%A4%A` threw an uncaught URIError and **killed the server and every live room**. Reproduced locally. | FIXED: 400 response. Unparsable URLs also get 400, and `clientError` destroys only that socket. |
| 2 | P1 | server/server.js (whole handler) | Any throw in a message handler crashed the process. | FIXED: `onMessage` is wrapped in try/catch, and `unhandledRejection`/`uncaughtException` are logged with the stack while the server keeps running. It still exits on EADDRINUSE/EACCES. |
| 3 | P1 | server/server.js `sanitizeState` yaw, `fire` origin/dir | Huge finite numbers (1e306) passed `isFinite`, overflowed to Infinity on rounding, and reached every client as `null` (NaN in interpolation). | FIXED: values are clamped before rounding. |
| 4 | P1 | server/server.js (connections) | No per-IP or global socket cap: one address could open unlimited public rooms and sockets (memory). | FIXED: `MAX_CONN_PER_IP=32` and `MAX_CONN=1500` (env-overridable). Over the cap the socket gets `server busy` and close 4006. |
| 5 | P1 | vite.config.ts `stripPrivate` | The crashkarts-strip plugin hard-coded `dist`, so `vite build --outDir X` shipped about 150 MB of scraped files. Normal `npm run build` was not affected. | FIXED: the plugin now uses the resolved `build.outDir`. |
| 6 | P1 | src/style.css `.bk-global-toast` | z-index 50 sat under the room lobby (2500) and match intro (2600). "Reconnecting…", "You are host", "That side is full", "Removed by host" and "Connection lost" were invisible. | FIXED: z-index 2700, `pointer-events: none`. |
| 7 | P1 | src/ui/landing.ts:195,196,505,657,992,994; src/ui/notify.ts:186 | Unguarded `localStorage` calls throw SecurityError when storage is blocked (embeds / third-party storage off / some private modes), breaking the landing screen. | FIXED: `lsGet`/`lsSet` helpers plus a guarded seeded check. |
| 8 | P2 | src/input.ts:10 | The global keydown handler called `preventDefault` on Space/Arrows even inside inputs and sliders: no spaces in text fields, no arrow keys on range sliders. It also recorded typing as driving input. | FIXED: editable targets (input, textarea, select, contenteditable) are skipped. |
| 9 | P2 | src/settings.ts `sanitizeSettings` | Wrong-typed fields from old or hand-edited saves (name: null, bots: "7", NaN volumes) were only partly coerced. A null `bodyLooks` entry threw, which silently wiped every setting. | FIXED: generic type coercion against DEFAULTS; bad `bodyLooks` entries are reseeded. |
| 10 | P2 | server/server.js `Client.token` | Seat tokens used `Math.random`. | FIXED: `crypto.randomBytes(16)`. |
| 11 | P2 | server/server.js static path check | `startsWith(root)` also matched a sibling folder such as `dist-x`. A read-stream error was unhandled. | FIXED: checks `root + sep`; stream `error` destroys the response; static files send `nosniff`. |
| 12 | P2 | server/server.js hello timer | The 5 s hello timer was never cleared on close. | FIXED |
| 13 | P2 | vercel.json | Every file, including hashed `/assets/*`, was served `max-age=0, must-revalidate`. No `nosniff` or Referrer-Policy. | FIXED: `immutable` for hashed `/assets/<name>-<8 char hash>.<ext>` only. index.html, `/assets/tex`, `/assets/env`, `/boot` and `/maps` are unchanged. Adds `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. Confirm with `curl -I` after the redeploy. |
| 14 | P2 | src/net/client.ts | Render free tier sleeps. The first connect after idle takes 30–60 s, past the 8 s connect timeout, so quick Play silently falls back to solo. | FIXED (mitigation): when `VITE_WS_URL` is set, a no-cors `fetch(/health)` at boot wakes the server while the menu is up. A real fix needs a paid instance or a keep-alive ping. |
| 15 | P2 | server/server.js `c.ip` | Behind `TRUST_PROXY` the IP is the **first** X-Forwarded-For entry, which the client controls. Per-IP room and socket caps can be bypassed by spoofing the header. | OPEN: confirm which header Render sets reliably (rightmost XFF hop or `cf-connecting-ip`) before changing it. |
| 16 | P2 | server/server.js `Room.claim` | A held versus seat (including host) can be reclaimed within 15 s by anyone who joins with the same name and paint, both visible to the room. | OPEN: design choice (reconnect without a token). Restrict to token-only if hijacking matters. |
| 17 | P2 | src/main.ts:224,237 | A superseded `start()` returns without `intro.cancel()`. The intro overlay (z 2600) and its creep interval would stay. Not reachable through the normal UI. | OPEN: another agent is editing main.ts. Fix: `intro.cancel()` before those `return null`s. |
| 18 | P2 | src/game/weapons.ts ~963 | Blaster aim-assist divides by `d` with no zero guard (target exactly on the muzzle gives a NaN direction). | OPEN: another agent is editing weapons.ts. Fix: `if (d > 1e-3)`. |
| 19 | P2 | vite.config.ts | `__dirname` warning for Vite's future native config loader. | OPEN: harmless today. Switch to `import.meta.dirname` once Node ≥ 20.11 is guaranteed on Vercel. |

### Reviewed and found OK
- **Client escaping:** every place a player name is put into innerHTML goes through `esc()` (killfeed, results, lobby rows, deathcam, modes HUD, victory). Toasts use textContent or esc. The server also strips `<>` and control characters and limits names to 16 characters.
- **Server message validation:**
  - every message type and versus lobby action is type-checked;
  - host-only checks hold for move, kick, addBot, fillBots, removeBot, start, `as` and bot state;
  - binary frames and frames over 4 KB are ignored, and over 16 KB the socket is closed (1009);
  - version mismatch closes with 4000, and the rate-limit kick (4008) works;
  - empty rooms and held seats are cleaned up (verified by churn tests).
- **three.js cleanup:** `Match.dispose` frees geometries, materials, textures, the shadow target and the scene. KartPreview releases its renderer (`dispose` + `forceContextLoss`). The victory renderer is shared and released after 4 s idle.
- **Storage parsing:** profile and settings parsing is wrapped in try/catch with numeric coercion. The net client keeps seat tokens in try-wrapped sessionStorage.
- **Kart physics:** a per-step NaN repair exists (kart.ts:300), and most weapon divisions are guarded with `d < 0.01`.
- **.gitignore / .vercelignore:** crashkarts, rea, incoming-models, .env*, .vercel and screenshots are excluded. No secrets or scraped files are tracked. The GitHub remote URL has no embedded token.

## New test: `dev/qa/server.test.mjs`
Run: `node dev/qa/server.test.mjs`. It spawns its own server on :8801 (`PORT` overrides) with short seat-grace and results timers, and covers:
- HTTP fuzz: malformed escapes, traversal, unparsable URLs;
- pre-hello garbage: binary frames, oversized frames, wrong protocol version, bad look, unknown room code;
- name sanitizing (XSS, unicode, blank);
- post-hello fuzz on every message type, with overflow, NaN and huge-damage values;
- rate-limit kick and the per-IP socket cap;
- host leaving mid-countdown;
- bots, non-host abuse, and host migration mid-match (the new host relays bot state);
- 50 clients across 10 rooms under state load, with hosts leaving;
- 300-socket connect/disconnect churn, checking for no leaked rooms, seats or bots and RSS growth < 60 MB (measured: 15 MB).

## Ops note
A GitHub personal access token was pasted into the chat earlier in this session. It is not on disk or in the git config, but it should be **revoked and regenerated** on GitHub.
