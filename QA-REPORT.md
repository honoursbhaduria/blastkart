# QA report: runtime (browser) pass

Date: 2026-12-16. Scope: runtime testing of every player-facing component in a real Chromium (SwiftShader WebGL), plus fixes.
Static/code/server review was done by a separate QA agent and is not repeated here.

## Suite

`dev/qa/` is a reusable Playwright suite: `node dev/qa/run.mjs <section>`, with `QA_SET=<x>` choosing a slice so each run stays under 3–5 min.

| section | what it drives | sets |
|---|---|---|
| `boot` | shutter → landing, grey-flash sampler (50 ms), 2 reloads, long tasks | – |
| `landing` | top bar, side menu, pilot sheet + rename rules, FFA/Versus, Event/Arena sheets, Teams 1–8, MIN chips, Solo/Online, drag-rotate, overlap/off-screen/scroll audit at 1920×1080 / 1366×768 / 1280×720 | a = overlays, b = bottom bar + layouts |
| `garage` | every tab/sub-tab, pager, number editor 0–99, name field, per-body looks, locked try-on, Esc/Back/Done, layouts | – |
| `meta` | inventory rail + equip, shop tabs, buy → UNLOCKED → Equip now, poor wallet, daily drop claim/reopen, challenges claim/swap, collection | a = inventory + shop, c = buy, b = daily/challenges/collection |
| `matches` | one solo match per set (mode × map): flyover skip, countdown, weapon fire, 12 s scripted drive with NaN/fall/OOB/stuck sampling, crate pickup, damage → death → respawn, Esc pause/resume, HUD overlap, draw calls, three.js texture warnings, forced win/lose → victory/banner → results → Race again / Menu | a–j; `mem` = 3 matches heap/GPU check |
| `versus` | solo team lobby 1v1 / 8v8 (+4v4 Leave), roster → match | – |
| `online` | two browser contexts on a local server: wrong/short code, create team/flag/ffa room, join by code, fill bots, switch side, ready/start, movement replication, server end → results → Race again → same room, host leaves → migration | a = team, b = flag (short room via hook), c = ffa |
| `prod` | production smoke (Vercel + Render), one run | – |
| `resilience` | corrupt `bka.*` storage, offline /ws, resize mid-match, tab hidden, WebGL context loss, reduced motion | a, b, c |

Helpers: `dev/qa/lib.mjs` (launch, error collectors for pageerror / console error / failed + HTTP ≥ 400 requests, long tasks, overlap/scroll audits, screenshots to `/home/honours/smash-screenshots/qa-<section>-*.png`) and `dev/qa/match-lib.mjs`.
Server unit/fuzz tests: `node dev/qa/server.test.mjs`.

Environment notes, so these are not misread as game bugs:
- SwiftShader on a machine at load average about 16, with 10 Vite servers and a shared browser lock. Frames take seconds; the sim is fast-forwarded with `match.update(1/30)`.
- CSS keyframe entries (inbox, Event/Arena sheet) can sit at frame 0 / opacity 0 in this environment (`animation.currentTime` stays 0 while the document timeline advances). Earlier real-GPU review screenshots show these panels working. Classified as environment.
- The server's protocol-level heartbeat dropped both test sockets after a match (missed pongs from the starved browser). This is the environment, not the game.
- The QA server runs a production build (`vite build` + `vite preview` on :5190, /ws → :8799). Dev-mode module loading took 1–2.5 min per page under this load.

## Results

(PASS / FAIL / FIXED / OPEN / ENV = environment artifact, not a product bug)

### 1. Boot
| check | result |
|---|---|
| shutter shows, then disappears to landing | PASS |
| no frame with neither shutter nor landing (grey flash) | PASS |
| landing visible (Start, canvas) | PASS |
| reload ×2 boots, no errors | PASS |

### 2. Landing
| check | result |
|---|---|
| Daily, Sign in, Settings, Help, Privacy, Terms, coins → Shop: open + Esc closes, no page scroll | PASS |
| Inbox opens (element shown) | PASS (ENV: entry animation stuck at opacity 0 under SwiftShader) |
| side menu Inventory / Shop / Challenges panels | PASS |
| pilot card → sheet; blank / whitespace / HTML / 60-char names rejected or clamped; valid saved; Esc reverts | PASS |
| FFA / Versus toggle, Teams stepper min 1 / max 8 (buttons disable, 8 dots) | PASS |
| Event + Arena sheets list all modes / arenas (incl. Random, new sluice / tidebreak / junction) | PASS (ENV opacity, as above) |
| MIN chips set duration; Solo/Online toggle | PASS |
| kart drag-rotate | PASS |
| 1920×1080 / 1366×768 / 1280×720: no overlapping or off-screen controls, no page scroll | PASS |

### 3. Garage
| check | result |
|---|---|
| all 8 tabs + 9 sub-tabs render, pagers work, no scroll | PASS |
| number 0 / 99, +/- wrap, letters and 3rd digit rejected, empty restored on blur | PASS |
| **name field saved whitespace-only / invalid names** (shown as an empty nameplate) | **FIXED** (B1) |
| per-body looks kept on body switch | retest pending (first run used a single owned finish: test limitation) |
| locked item try-on shows Locked + price + Unlock, never saved; Esc drops it | PASS |
| Esc / Back / Done leave the garage | PASS |
| 1920×1080, 1280×720 layout | PASS |

### 4. Inventory / shop / daily / challenges / collection
| check | result |
|---|---|
| inventory rail: 11 categories show cards or an empty state, no scroll | PASS |
| shop: 9 tabs render offers, no page scroll | PASS |
| buy with coins → UNLOCKED → Equip now, wallet deducted | PASS |
| buy without coins → Buy disabled, "Need N", wallet never negative | PASS |
| daily drop open / claim / reopen; challenges claim / swap; collection tabs | pending re-run (set b) |

### 5. Matches (solo)
| mode × map | play / weapons / crate / damage / respawn / pause / HUD | outcome → victory / banner → results → Race again / Menu |
|---|---|---|
| FFA × Proving | PASS (473 draw calls, 388k tris, 6 karts) | win → victory → 1st → Race again, pause → Quit: PASS |
| Last Kart Standing × Stadium | PASS (no respawn by design) | retest pending (earlier failure was the test eliminating the player first) |
| Hot Bomb × Foundry | PASS | lose → 2nd of 6: PASS; texture warning → **FIXED** (B2) |
| Coin Rush × Harbor | PASS | win → victory → 1st: PASS |
| Spotlight × Desert | PASS | lose: PASS |
| Turf × Proving | PASS | score is floor share, so it cannot be forced; the test now checks consistency only |
| Haul, Team Battle, Capture the Core, FFA × Desert / Junction / Sluice / Tidebreak | pending | pending |

No NaN positions, no karts below the floor, no out-of-bounds, no stuck player (max 3.3 s against a wall) in any run.

### 6. Versus solo lobby — pending re-run

### 7. Online (local server)
| check | result |
|---|---|
| join wrong code → "Room not found" inline; short code → "Enter all 5 characters" | PASS |
| create Team / Capture the Core room → lobby with code; guest joins by code; both in roster | PASS |
| Fill with bots, switch side, ready, match starts for host + guest on the room's map / mode | PASS |
| host movement replicated to guest (< 2 m) | PASS |
| server ends match → results → Race again → room lobby | PASS. The room code changed once, because the room had closed after both sockets were dropped (ENV heartbeat); see note in B-R. |
| **private FFA room ignored the arena + length picked in Create room** (always Proving, 3 min) | **FIXED** (B3), server-tested; browser re-check pending |
| host leaves → migration | pending |

### 8. Production smoke — pending (one run)

### 9. Resilience — pending re-run (sets a–c)

## Bugs found and fixed

**B1. Garage name field saved invalid / whitespace-only names** (P2): `src/ui/menu.ts`
- Repro: Garage → Number tab → Pilot name → type three spaces. `bka.settings.v1.name` becomes `"   "`. The kart nameplate and online name are then blank (`s.name || 'Pilot'` treats it as set). One-character names and any symbol except `<>` were also accepted. The landing pilot sheet enforces 2–14 chars of `[A-Za-z0-9_.-]` plus single spaces.
- Fix: the same `cleanName` rule as the pilot sheet. Invalid input is never saved and gets `.bad`; on blur the field shows the saved name again.

**B2. three.js "Texture marked for update but no image data found" spam while map textures load** (P2): `src/game/maps/common.ts`
- Repro: start a match on any map built from `maps/common.ts` (stadium, foundry, junction, sluice, tidebreak, twobase, proving surrounds) with a cold cache. The console gets a warning per frame per texture until the JPGs arrive (26 hits in one run).
- Cause: in three r187, `Texture.copy()` always sets `needsUpdate`, so `loadTex()`'s clone of a still-loading shared texture has `version 1` and `image === null`. The loader only re-flags the base texture.
- Fix: a clone made before its image loads is reset to `version 0`, queued, and flagged for upload from the loader's `onLoad`; an error clears the queue.

**B3. Private FFA rooms ignored the host's Arena and Length** (P1): `server/server.js`, `src/net/protocol.ts`, `src/main.ts`, `dev/qa/server.test.mjs`
- Repro: Create room → Free-for-all → Harbor → 20 min → Create. The match is on Proving Grounds and rounds last 180 s. `sanitizeCfg` returned `{ffa:true}` and the client forced `getMap('proving')`.
- Fix: `sanitizeCfg('ffa')` returns `{ffa, map, duration}`; 'random' is resolved on the server so every client agrees, and duration is clamped like versus (12–30 min). Private FFA rounds last `duration`. `MatchInfo` carries optional `map` / `duration` (additive, protocol v1), so welcome / match / results all have them. The client uses them for private FFA rooms. Quick play is unchanged (no extra fields, 180 s rounds). A rematch keeps the map because create + code rejoins the same room.
- Tests: 6 new cases in `dev/qa/server.test.mjs`; the whole suite passes.

**B-R (retracted).** I briefly changed "Race again" to rejoin by code without `create`. That was wrong: `findRoom` already rejoins an existing same-kind room on create + code, and only opens a new one when the old room has closed. Reverted.

**B4. Junction Nine picker image was black** (P2): `src/assets/maps/junction-tall.webp`
- The Arena picker sheet uses the 600×800 'tall' render. Junction's had the camera under a bridge deck, so the frame was mostly black (mean luminance about 25). Replaced it with a portrait crop of `junction-hero.webp`. The original is kept at `/tmp/claude-1000/s/336681683578/scratchpad/mapimg/junction-tall.orig.webp`. The maps agent should fix the render camera if they re-render.

## Open issues (ranked)

**P0. Live site: accounts API missing on the production server, so "Pick your pilot name" says "Something went wrong"**
- `GET https://blastkart-hkx2.onrender.com/api/name?name=demo2005` returns 404 with the static fallback page, and the CORS preflight on `/api/account` is also 404. `/health` is OK.
- The live Vercel bundle ships the accounts client and calls that host, so name pick, sign-in and friends all fail on live.
- Cause: GitHub `origin/master` is still the initial commit `1e6d38b`, so Render builds the old server. Everything from `e17b61d` (accounts, friends, matchmaking, FFA room settings, room weapon pool) is unpushed.
- The same flow passes locally: name check, create account, `name_taken` with suggestions, preflight 204.
- Fix: push and redeploy Render, then redeploy Vercel from the same commit; set `DATABASE_URL` on Render (otherwise accounts are in memory and vanish on every sleep). Reported to the coordinator; not pushed by QA.

**P2. CSS keyframe entry animations (inbox, Event/Arena sheet) stuck at opacity 0 under SwiftShader**: environment, not reproducible on GPU. Re-check on a real browser if anyone reports an "invisible panel".

**P2. Server drops sockets when a tab is starved (protocol ping, 3 missed pongs)**: seen only on the overloaded QA box, where a room then closed and "Race again" opened a new room. Normal on a healthy client.

**Not yet re-verified in the browser** (browser QA was paused to free the shared browser lock for feature agents):
- FFA-room client side (map/length).
- Texture-warning fix.
- Matches: Haul, Team Battle, Capture the Core, and the new maps (Junction, Sluice, Tidebreak).
- Versus 1v1/8v8, the memory check across 3 matches, daily/challenges/collection, resilience, the production smoke.
- Suite commands for these are in the table above.

## Screenshots
`/home/honours/smash-screenshots/qa-*.png`
