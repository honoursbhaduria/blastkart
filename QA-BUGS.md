# QA bugs — Blastkart Arena

QA tools: `dev/qa-ui.mjs` (DOM audit + screenshots at 1920x1080 / 1366x768 / 1280x720 / 1024x640),
`dev/qa-soak.mjs` (3-min solo-match soak per map, player driven by a BotBrain), `dev/qa-probe.mjs` (ad-hoc page probes).
All expect a no-HMR Vite on 127.0.0.1:5177. Screenshots: `qa-<area>-<size>.png` in the repo root.

Status legend: OPEN / FIXED (by QA) / FIXED-BY-OWNER.

---

## FIXED by QA

### Q1. Speedometer stuck at the last speed while eliminated — FIXED
- Severity: minor (HUD value wrong) · Owner: QA (src/game/kart.ts)
- Repro: drive at speed, get killed → HUD shows e.g. `60 KM/H` for the whole respawn countdown. Screenshot `qa-dead-1366x768.png`.
- Cause: `Kart.speed` was only refreshed inside `Kart.update()`, which isn't called while dead (`weapons.kill()` zeroes `vel` but not `speed`).
- Fix: `Kart.speed` is now a getter derived from `vel` (setter kept as a no-op for compatibility); removed the redundant assignment in `src/net/client.ts`.

### Q2. Bots lock into endless orbits around each other ("stuck" for 10-16 s) — FIXED
- Severity: major (gameplay) · Owner: QA (src/game/bot.ts)
- Repro: `dev/qa-soak.mjs proving` run 1 — Vortex & Sable sat at (-56,-6) for 16 s; instrumented run 2 showed the "stuck" karts at
  v ≈ 9 m/s with full steering lock, state `hunt`: two bots hunting each other inside each other's turning circle (min radius ≈ 2.8 m)
  circle with a ~2.9 s period, net displacement ~0, the nose never comes round, so no shot ever lands.
- Fix: orbit-lock detector in `BotBrain.think()` — if the kart turns > 1.6π in a 3.5 s window while moving < 6 m, it backs straight off
  (0.9 s reverse) to open the angle, then re-engages. New debug counter `BotBrain.orbits`.
- Verified: Proving 3-min soak "stuck > 3 s" events 21 / 12 (before) → 5 isolated (after), no repeats; Harbor unchanged-or-better; tsc clean.

### QA soak summary (3-min solo, 7 bots, player driven by a BotBrain)
| map | spawns | crates | OOB | in-box | NaN | bad respawns | exceptions | results flow | max step |
|---|---|---|---|---|---|---|---|---|---|
| proving | 8 (L1) | 14 | 0 | 0 | 0 | 0 | 0 | OK | 37-54 ms |
| stadium | 16 | 16 | 0 | 0 | 0 | 0 | 0 | OK (M1 warnings) | 18 ms |
| foundry | 16 | 18 | 0 | 0 | 0 | 0 | 0 | OK (M1 warnings) | 33 ms |
| harbor  | 14 | 16 | 0 | 0 | 0 | 0 | 0 | OK | 28-40 ms |
- Every crate and spawn is reachable (grid flood-fill, kart radius). No "ghost" props (solid mesh at kart height without a collider)
  and no invisible colliders on any map (`qa-3d-<map>-*-debug.png` show colliders in red). HUD timer / points / board / km/h / respawn
  overlay always matched kart data (HP readout lags by design: 0.25 s tween).

---

## OPEN — lead (src/game/match.ts, src/game/arena.ts, src/main.ts, src/style.css)

### L1. Proving Grounds has only 8 spawns; with >7 bots karts spawn exactly on top of each other and never separate — HIGH
- Owner: lead · `src/game/arena.ts:301-306` (8 spawns) + `src/game/match.ts:182` (`sp[i % sp.length]`) + `src/game/match.ts:432`
- Repro: Settings → Bots 11 → Play on Proving (also every online match, which forces `proving`). Karts 9-12 are placed on the
  *exact* same point as karts 1-4. `collideKarts()` skips pairs with `d2 < 1e-6`, so coincident karts pass through each other
  until their inputs diverge. MapDef contract requires >= 12 spawns (soak static check: `only 8 spawns (<12)`).
- Fix (both parts):
```diff
--- a/src/game/arena.ts
-  for (let i = 0; i < 8; i++) {
-    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
-    const r = 36;
-    spawns.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) });
-  }
+  // 16 spawns: outer ring r=36 (between containers) + inner ring r=18 offset by half a step
+  for (const [r, n, off] of [[36, 8, Math.PI / 8], [18, 8, 0]] as const) {
+    for (let i = 0; i < n; i++) {
+      const a = (i / n) * Math.PI * 2 + off;
+      spawns.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) });
+    }
+  }
```
  (inner ring at r=18 is clear of the hazard blocks at ±24 and the tower at ±2.5; verify with `dev/qa-soak.mjs proving` static checks)
```diff
--- a/src/game/match.ts  (collideKarts)
-        if (d2 >= R * R || d2 < 1e-6) continue;
-        const d = Math.sqrt(d2);
-        const nx = dx / d;
-        const nz = dz / d;
+        if (d2 >= R * R) continue;
+        const d = Math.sqrt(d2);
+        // exactly coincident (shared spawn): separate along an arbitrary axis instead of skipping
+        const nx = d > 1e-3 ? dx / d : 1;
+        const nz = d > 1e-3 ? dz / d : 0;
```

  - Verified with `dev/qa-probe.mjs` (bots 11): at match start QA-Pilot/Rook, Wraith/Gauge, Ronin/Jinx and Havoc/Sable are at distance 0.000;
    Havoc/Sable were still merged 5 s later. The player spawns inside another kart's mesh for the whole countdown.

### L2. Central control tower renders as a flat black block on Proving — LOW (cosmetic)
- Owner: lead · `src/game/arena.ts:229` (`towerMat` color 0x2a2f38, metalness 0.6, no roughness/albedo texture)
- Screenshot: `qa-hud-1366x768.png`, `qa-hud-1024x640.png` — the tower base and roof read as pure black silhouettes against the
  bright asphalt; no surface detail, unlike every other prop.
- Proposed: `color: 0x59606b, metalness: 0.35, roughness: 0.55, roughnessMap: conRough` (lighter painted steel picks up the HDR).

---

## OPEN — UX (src/ui/**)

### U1. Results screen: Main Menu / Play Again pushed off-screen at <= 768 px tall — HIGH — FIXED-BY-OWNER (results rebuilt; sticky action bar + max-height:820px compaction in ui.css)
- `src/ui/ui.css:199,235` · Screens: `qa-results-1024x640.png` (buttons fully below the fold, table cut at row 7),
  `qa-results-1366x768.png` (buttons touch the bottom edge). The layer scrolls, but nothing hints at it and the primary actions are hidden.
```diff
-.bk-results .acts { display: flex; gap: 12px; margin-top: 14px; padding-bottom: 8px; }
+.bk-results .acts { display: flex; gap: 12px; margin-top: 14px; padding: 12px 0 max(12px, 2vh); position: sticky; bottom: 0; z-index: 2;
+  background: linear-gradient(transparent, rgba(6, 8, 12, 0.95) 35%); width: 100%; justify-content: center; }
+@media (max-height: 800px) { .bk-results .bk-podium { transform: scale(0.8); margin: -4vh 0 -2vh; } .bk-table .tr { padding-top: 6px; padding-bottom: 6px; } }
```

### U2. Buttons in garage/settings render in Arial (back "‹", stepper "−"/"+") — MEDIUM — FIXED-BY-OWNER (button/input inherit fonts in .bk-layer; back is now an SVG icon)
- `src/ui/ui.css:28` — `<button>` doesn't inherit font-family; DOM audit found 3 Arial text nodes in Garage, 1 in Settings at every size.
```diff
 .bk-layer { position: absolute; inset: 0; font-family: var(--bk-body); color: var(--text); user-select: none; }
+.bk-layer button, .bk-layer input, .bk-layer select { font-family: inherit; }
```

### U3. Garage / Settings scroll body is hard-clipped behind the footer (content looks cut, not scrollable) — MEDIUM — FIXED-BY-OWNER (min-height:0, bottom fade mask, compact media query)
- `src/ui/ui.css:118` `.bk-page-body`. Screens: `qa-garage-1280x720.png` (helmet swatches sliced in half under BACK/PLAY SOLO),
  `qa-settings-1024x640.png` (SKILL / DURATION rows hidden, a segment button peeks out above the footer). Audit: swatches/seg buttons overlap footer buttons' rects.
```diff
-.bk-page-body { flex: 1; overflow-y: auto; padding-right: 8px; display: flex; flex-direction: column; gap: 14px; }
+.bk-page-body { flex: 1; min-height: 0; overflow-y: auto; padding-right: 8px; padding-bottom: 24px; display: flex; flex-direction: column; gap: 14px;
+  -webkit-mask-image: linear-gradient(#000 calc(100% - 28px), transparent); mask-image: linear-gradient(#000 calc(100% - 28px), transparent); }
+@media (max-height: 760px) { .bk-section { padding-top: 12px; padding-bottom: 12px; } .bk-page-body { gap: 10px; } }
```

### U4. Minimap scale hard-coded to half = 60 — LOW — UI SIDE FIXED (Hud.arenaHalf field added); lead must set `this.hud.arenaHalf = <arena half>` in src/game/match.ts
- `src/ui/hud.ts:9,238` `const ARENA_HALF = 60`, but Stadium/Harbor use half = 62, so karts near the wall are drawn past the frame.
```diff
--- a/src/ui/hud.ts
-const ARENA_HALF = 60;
+  /** set by the match: arena half-size for the minimap scale */
+  arenaHalf = 60;   // (class field on Hud)
...
-    const sc = (S - pad * 2) / (ARENA_HALF * 2);
+    const sc = (S - pad * 2) / (this.arenaHalf * 2);
--- a/src/game/match.ts (lead)
     this.hud = new Hud(o.ui);
+    this.hud.arenaHalf = this.arena.half;
```

### U5. Results: "1 KILLS" pluralisation — LOW — FIXED-BY-OWNER (KO label, PT/PTS)
- `src/ui/results.ts:19` (`${k.kills} KILLS`) and `:25` (`${me.kills} kills`). Screen `qa-results-1366x768.png` ("1 PTS · 1 KILLS").
```diff
-<div class="sc">${k.score} PTS &middot; ${k.kills} KILLS</div>
+<div class="sc">${k.score} ${k.score === 1 ? 'PT' : 'PTS'} &middot; ${k.kills} ${k.kills === 1 ? 'KILL' : 'KILLS'}</div>
```

### U6. Italic display numerals overflow their line box (line-height 0.9) — LOW / watch — FIXED-BY-OWNER where clipped (item name, podium names now line-height 1.05)
- Audit flags vertical overflow (scrollHeight > clientHeight) on HUD timer, board numbers, speed, HP value, respawn "ELIMINATED",
  podium numbers, garage `#7`, page titles — at every size. Nothing is clipped today (no `overflow:hidden` on those boxes), but any
  future `overflow:hidden`/ellipsis on them will shave the glyph tops. If one gets clipped, use `line-height: 1` + negative margin instead of 0.9.

### U7. Landing: mode toggle "SOLO VS BOTS"/"ONLINE" hit-boxes overlap by 3 px — INFO — FIXED-BY-OWNER (tabs no longer skewed)
- `src/ui/landing.css:333-334` skewX on adjacent buttons makes their bounding boxes overlap; the visual gap is fine. Clicking the 3 px sliver can hit the wrong mode. Bump `gap` to `0.5em` if you care.

---

## OPEN — map agents (src/game/maps/**)

### M1. `loadTex()` floods the console with "Texture marked for update but no image data found" — MEDIUM
- `src/game/maps/common.ts:22`. Soak logs: 17 warnings on Stadium, 50 on Foundry (none on Proving / Harbor). The clone is flagged
  before the shared image has loaded; three warns and skips the upload. When the loader finishes it bumps the shared `Source`, so the flag isn't needed.
```diff
-  t.needsUpdate = true;
+  if (t.image) t.needsUpdate = true; // shared Source: the loader re-flags it once the image arrives
```

### M2. Foundry corner crates (±54, ±54) almost never collected — LOW (balance)
- `src/game/maps/foundry.ts:48`. 3-min soak with 8 karts: pickups #14-17 collected 0, 0, 1, 1 times vs 5-15 for every other crate.
  They are reachable (grid flood-fill OK) but tucked behind the corner blocks (42..50). Consider moving them to (±36, ±52) or treat as intentional risk/reward.

---

## OPEN — weapons (src/game/weapons.ts, src/game/fx.ts, src/game/items.ts)

### W1. Deprecated three.js property warning on every match start — LOW
- `src/game/weapons.ts:422` `iridescenceThicknessRange: [200, 700]` → console warning
  `THREE.MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by ...` (three 0.187).
```diff
-      iridescenceThicknessRange: [200, 700],
+      iridescenceThicknessMinimum: 200,
+      iridescenceThicknessMaximum: 700,
```
  (if the installed typings don't have the new names yet, set them after construction: `Object.assign(this.oilMat, { iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 700 })`)

### W2. (fixed on the Kart side) dead karts kept their last `speed` — see Q1. No weapons change needed; `kill()` already zeroes `vel`.

---

## OPEN — modes (src/game/modes/**)

### MD1. Empty FFA widget renders as a dark pill under the timer during the countdown — LOW
- `src/game/modes/ffa.ts:29` creates `widget(ctx, 'md-ffa')` with no content; `.md-ffa` (`src/game/modes/modes.css:24,34`) has
  padding + panel background, so a 24x10 empty dark capsule sits under TIME until the first update fills it. Screenshot `qa-3d-proving-top-debug.png`
  first attempt / crop `/tmp` (visible at top centre under "3:00").
```diff
--- a/src/game/modes/modes.css
+.md-w:empty { display: none; }
```

---

## F1. Russo One / Rubik leftovers (brand switch) — fall back to Impact / Arial / generic sans — MEDIUM (cross-owner)
`src/brand/fonts.ts` no longer loads Russo One, so these now render in the fallback font:
- weapons: `src/game/weaponHud.ts:41,57,74,82` (`font: ... "Russo One", sans-serif`) → use `var(--font-display)` (900 italic) for 15/20 px, `var(--font-label)` 700 for the 10 px tags.
- lead: `src/game/arena.ts:444,472` canvas signage `"Russo One", Arial` → `'italic 900 92px "Saira Extra Condensed", Impact, sans-serif'` (and await `document.fonts.load('900 italic 92px "Saira Extra Condensed"')` before drawing, or the first match draws in Impact).
- maps: `src/game/maps/helpers.ts:168,515,568`, `src/game/maps/desert.ts:404` — same replacement + `document.fonts.load` guard.
- UX: `src/ui/landing.ts` news thumbnail SVG `font-family="Russo One, sans-serif"` / `"Rubik, sans-serif"` (2× XP card) → `Saira Extra Condensed` / `Barlow Condensed`.
- Then drop `@fontsource/russo-one` and `@fontsource/rubik` from package.json.

## Not bugs / checked
- DOM text: no Russo One / Rubik in any rendered HTML text on any screen (only Saira Extra Condensed / Barlow / Barlow Condensed, plus the Arial buttons in U2).
- No 404s, no failed requests, no page errors on any screen at any of the 4 resolutions.
- Respawn overlay / countdown / pause / results flow work; pause freezes the solo sim.
