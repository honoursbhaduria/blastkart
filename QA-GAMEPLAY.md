# Blastkart Arena — gameplay QA (pause, continuation, edge cases)

Step 27. Exercised in headless Chromium (SwiftShader) against a private no-HMR Vite, driving the sim
with `window.__game.match.update(dt)` plus real `page.keyboard` input and synthetic `blur` /
`visibilitychange` events. Console errors and page errors were captured for every scenario.

Legend: **FIXED** = bug found and fixed here · OK = behaved correctly · **OWNER** = bug in a file
owned by another agent (not edited, see bottom).

## Pause / resume

| Case | Result | Fix | File |
|---|---|---|---|
| Esc during countdown | OK: countdown frozen (3.899 s before and after a 3 s pause) | — | — |
| Esc during play — match time, boost, shield, respawn timers | OK: `timeLeft`, `boostTime`, `shieldTime`, `respawnTimer` unchanged after 300 paused frames (sim returns early, mode runner / mines / slick / Haul timers all live inside it) | — | — |
| Audio while paused (engine loop + music kept playing) | **FIXED**: AudioContext is now suspended on pause and resumed on resume / quit / restart / results | `pauseGame()/resumeGame()`, `teardown()` | src/main.ts |
| Quit from pause left the AudioContext suspended → silent menu; engine loop kept its last pitch in the menu | **FIXED**: `teardown()` calls `audio.stopEngine()` + `audio.resume()`; `Match.dispose()` also stops the engine | | src/main.ts, src/game/match.ts |
| Esc held down (auto-repeat) toggled pause on/off every repeat | **FIXED**: `e.repeat` ignored | | src/main.ts |
| Esc spam ×7 | OK: ends paused, exactly one `.bk-pause` layer | — | — |
| Space while the pause card is up (Resume is focused) | OK: Space is `preventDefault`ed by input.ts, no accidental resume | — | — |
| Key released while paused (W down → pause → W up → resume) | OK: keyup still reaches `window`, kart coasts to a stop | — | — |
| Pause during death recap / respawn | OK: respawn timer frozen (1.50 → 1.50), recap stays, Esc resumes | — | — |
| Pause menu had no Restart | **FIXED**: Restart button (solo only) | `showPause(onResume, onQuit, onRestart?)` | src/ui/pause.ts, src/main.ts |
| Double-click on a pause button (Resume+Quit, Restart×2) | **FIXED**: one action per overlay (`done` guard) | | src/ui/pause.ts |
| Online match ends while the pause menu is open → pause layer stayed under the results (closeOverlay overwritten, layer leaked) | **FIXED**: `finish()` closes any open overlay before showing results | | src/main.ts |
| Esc on results / menu | OK: ignored (phase `ended` / no match) | — | — |

## Window / tab

| Case | Result | Fix | File |
|---|---|---|---|
| Window `blur` mid-match | **FIXED** (was: kept running): solo auto-pauses, online keeps running | `window.blur` listener | src/main.ts |
| Tab hidden (`visibilitychange`) | **FIXED**: solo auto-pauses; second event while already paused does not stack a 2nd card | | src/main.ts |
| Returning after a long time | OK: frame dt is clamped to 1/20 s (now also clamped at ≥ 0) | — | src/main.ts |
| One exception inside `frame()` killed the rAF loop for good (rAF was scheduled last) | **FIXED**: rAF scheduled first | | src/main.ts |
| Resize mid-match | OK: renderer + chase camera aspect follow (1.600 after 1600×900) | — | — |
| Pause card at 800×500 was 600 px tall → logo/title and controls clipped (top −28 px, bottom 572 px) | **FIXED**: compact rules ≤ 640 px tall (smaller title, shorter buttons, controls legend hidden, scrollable) | | src/ui/pause.ts |

## Start / quit / restart lifecycle

| Case | Result | Fix | File |
|---|---|---|---|
| Double-click PLAY / Race again / Restart → `start()` awaits fonts, both calls passed the await and built 2 matches; the first one leaked its HUD, countdown, weapon + mode layers (8 children in `#ui`) and kept a scene alive | **FIXED**: `startSeq` token — a `start()` that resumes after an await and is no longer the latest returns; `openMenu()` also bumps it (quit while loading) | | src/main.ts |
| Online connect resolves after the user already quit | **FIXED**: socket disconnected, no match created | | src/main.ts |
| Repeated start→quit (ran 3–6×; 10× was too slow on this loaded machine): `renderer.info.memory.textures` grew ~45 per match (118 → 162 → 208 …), geometries +2 | **FIXED**: `Match.dispose()` now disposes every material and texture (incl. shader-uniform textures, env/background HDR) and traverses before `weapons.dispose()` detaches its root; `scene.clear()` | | src/game/match.ts |
| `#ui` child count after quit | OK after fix: back to 1 (menu) every iteration | — | — |
| Countdown "GO!" element stayed in `#ui` behind the results | **FIXED**: `clearOverlays()` removes it | | src/game/match.ts |
| `finish()` called twice | **FIXED** defensively: `WeakSet` guard so XP/coins/challenges can never pay twice (`end()` was already idempotent) | | src/main.ts |

## Input

| Case | Result | Fix | File |
|---|---|---|---|
| Throttle / steer / drift / fire during countdown | OK: no movement (0 m), item not consumed | — | — |
| Arrows and WASD | OK: both drive | — | — |
| Hold fire across death/respawn | OK: item cleared on death; `prevFire` needs a fresh press | — | — |
| Pick up crate while holding an item | OK: crates skip armed karts | — | — |

## Match end

| Case | Result | Fix | File |
|---|---|---|---|
| Rocket in flight when the clock hits 0 → could still kill/score after the whistle (kills changed the board after XP/coins were paid) | **FIXED**: `WeaponSystem.ceasefire` set in `Match.end()`; `damage()` returns false and nobody respawns after the end. Verified: rocket in flight, bot at 5 HP, 120 frames later bot alive, kills unchanged | | src/game/weapons.ts, src/game/match.ts |
| Kill on the same frame as time-out | Consistent: timer is checked before weapons each frame, so a hit in that frame no longer counts | | |
| Finish while dead / 0 kills | OK: results render, no errors | — | — |
| Race again from results | OK: one HUD, clean `#ui` | — | — |
| Last Kart Standing — everyone dies at once | OK: phase → `ended`, spectate target set, no errors | — | — |

## Gameplay mishaps

| Case | Result | Fix | File |
|---|---|---|---|
| NaN velocity/position (bad dt or impulse) poisoned the kart forever | **FIXED**: NaN guard at end of `Kart.update` (reset vel / pos) | | src/game/kart.ts |
| Out of bounds (teleported to ±9999) | OK: clamped back inside `arena.half` | — | — |
| Wedged on geometry with throttle held | **FIXED/added**: after 4 s on the throttle with < 1.5 m progress (not spinning) the player is dropped on the nearest spawn, HP kept, toast "UNSTUCK" | `Match.unstick()` | src/game/match.ts |
| Self-damage | OK: own rocket/mortar splash never hurts owner; own mine has an arming grace; self-kills credit the last attacker within 5 s | — | — |
| Every mode (ffa, team 1 bot, team 11 bots, royale, flag, haul, hotbomb, coins 11 bots, spotlight, turf) — 20 s sim with player firing + 2 forced player deaths | OK: no page errors, no NaN positions | — | — |
| Dying while holding an item / towline / LANCE charge | OK: `kill()` clears item, ammo, charge, roll, ram; hooks end when owner or victim dies; auto-fire ends | — | — |

## Death recap wiring (coordinator request)

* `onHit` now carries the weapon (`weapons.ts` hook type + both call sites) and `match.ts` calls
  `hud.recordDamage(attacker, victim, dmg, weapon)` for every hit.
* Player death → `hud.showDeath({ killerId, item, respawnIn: 3 | 0 })` (0 in elimination modes).
* Death cam holds on the wreck for 0.8 s, then follows the killer while alive (elimination modes keep
  `runner.spectateTarget`). Mode chips (`hudLayer`) hidden while dead, restored on respawn.
* Tested 3× death → recap → respawn: `early: wreck`, `late: killer`, `.bk-death on` → `off`, mode
  layer hidden → shown, item cleared, respawn timer frozen while paused.

## Online without a server

| Case | Result | Fix | File |
|---|---|---|---|
| Online chosen, server down | OK: falls back to solo with toast; socket now explicitly closed; added a "Connecting…" toast (screen was blank up to 8 s) | | src/main.ts |
| Mid-match disconnect | **FIXED** (was: silently drove alone forever): `close` event → toast "CONNECTION LOST" and the match ends → results | | src/game/match.ts |

## localStorage corruption

| Case | Result | Fix | File |
|---|---|---|---|
| Settings with wrong types (`bots:"lots"`, `duration:"abc"`, `body:99`, `quality:"ultra"`, `name:12345`) → `duration` NaN meant the match never ended; numeric `name` crashed the landing on boot (`esc()` → `s.replace is not a function`) | **FIXED**: `sanitizeSettings()` applied at boot and in `start()` (clamps numbers/enums, forces string name). Verified: boot + match + results OK | | src/main.ts |
| Corrupt profile made `finish()` throw → `onEnd` never scheduled the results → match stuck on `ended` with no results screen (soft-lock) | **FIXED**: reward bookkeeping wrapped in try/catch, `xpBoost` coerced; results always show. Verified | | src/main.ts |
| Settings / profile not JSON | OK: defaults | — | — |
| Profile `challenges` not an array (e.g. `"zzz"`) → `p.challenges.filter is not a function` in `getProfile()` → **menu never renders, game unusable on boot** | **OWNER** (profile.ts) | add `if (!Array.isArray(p.challenges)) p.challenges = [];` before `fillChallenges(p)`; also coerce `xp`/`coins`/`cores` with `Number.isFinite` | src/ui/profile.ts |

## Issues for other owners

1. **src/ui/profile.ts — HIGH (boot blocker).** `getProfile()` only array-checks `unlocked`/`fresh`.
   A non-array `challenges` throws in `fillChallenges` (`p.challenges.filter is not a function`), the
   landing never renders and the game is unusable until storage is cleared. Add
   `if (!Array.isArray(p.challenges)) p.challenges = [];` and coerce numeric fields
   (`xp`, `coins`, `cores`, `level`, `xpBoost`) with `Number.isFinite(...) ? v : default` —
   today `xp:"abc"` becomes `"abc100"` after a match (string concat).
2. **src/ui/landing.ts — MED.** `fmt()` (line ~110) calls `toLocaleString` on `null` when the profile has
   `coins:null` → page error on the landing. Guard with `Number(v) || 0` (or fix in profile.ts per #1).
3. **src/settings.ts (unowned in this pass) — LOW.** `loadSettings()` spreads raw JSON without type
   checks. main.ts now sanitizes at boot/start, so it is covered; moving `sanitizeSettings` into
   settings.ts would be the cleaner home.
4. **Vite full-reloads** when files change even with `hmr:false` — harmless in dev, but automated QA
   needs `server.watch.ignored: ['**/*']` to keep a page alive.

## Remaining / decisions

* **Stuck auto-reset** (4 s, nearest spawn, HP kept): a CTF/Haul carrier could hold the throttle
  against a wall to get dropped on a nearby spawn. Using the *nearest* spawn keeps this a local
  un-wedge, not a teleport home. Tune or gate per mode if that is not wanted.
* Pressing Space while paused and still holding it on resume fires the item on the first frame (the
  press is real); left as is.
* `renderer.info.memory` after repeated start→quit is now flat: textures 20 / 20 / 20, geometries
  3 / 3 / 3 and `#ui` children 1 each time (before: textures 118 → 162 → 208, geometries +2 per match,
  #ui 5 because of the double-start leak). The last +2 textures/match was the sun shadow map, fixed
  with `this.sun.dispose()`. Pause card at 800×500 now spans y 106–438.
* Not reproduced/covered: real fullscreen toggle (headless), a real server disconnect (no server on
  this box; the `close` handler is wired to the client's existing `'close'` event).

## Screenshots

* `step27-qa-autopause-blur.png` — window blur mid-race auto-pauses (Resume / Restart / Quit).
* `step27-qa-deathcam-follow-killer.png` — death recap, camera following the killer, mode chip hidden.
* `step27-qa-results-0kills.png` — results reached with a corrupt profile + 0 kills.
* `step27-qa-pause-800x500.png` — compact pause card at 800×500.

