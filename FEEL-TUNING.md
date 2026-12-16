# Feel tuning (step 34)

Driving / impact / weapon / audio feel pass. Physics tunables live in `KART_TUNING` (src/game/kart.ts),
time-scale constants at the bottom of src/game/match.ts. Top speeds are unchanged (base `maxSpeed`, air drag
and boost x1.3 untouched; the launch bonus fades to zero before terminal speed).

## Driving

| Parameter | Before | After | Why |
|---|---|---|---|
| Accel curve | `accel*(1-u)` | `accel*(1-u)*(1+0.8*max(0,1-u/u_term)^2)` | Punchy launch, same terminal speed: sprint 0-10 m/s 0.82 s -> 0.58 s, 90 % of top 2.47 s -> 2.12 s, terminal 18.74 m/s both |
| Steering full-authority speed | 7 m/s | 5 m/s | Kart turns crisply from a standstill / after a hit |
| High-speed steering cut | 35 % | 40 % | Calmer, less twitchy at the top end |
| Yaw-rate response (grip) | 10 /s | 14 /s | Less mushy turn-in |
| Counter-steer assist | none | 1.6 yaw-rate per rad of slip | Nose swings back toward travel direction after drift exit / knockback |
| Drift entry | instant slide | 2.6 m/s visual hop + 0.6 rad/s yaw kick into the turn | Weight shift you can see and feel |
| Drift charge rate | `0.6+0.4*|steer|` /s | `0.7+0.5*max(0, steer*driftDir)` /s | Tight line (steer into the drift) charges faster |
| Mini-turbo | 1 level, 0.4+0.5*charge s (0.75-1.6 s) | 3 tiers at charge 0.7 / 1.45 / 2.2: blue 0.55 s +1.5 m/s, orange 1.0 s +2.5 m/s, purple 1.5 s +3.5 m/s | Readable risk/reward ladder; tier 3 = full HUD drift bar |
| Body roll | 0.006 rad per m/s², max 0.08 | 0.008, max 0.10, +0.05 drift lean | Visible weight transfer |
| Body pitch | fixed -0.025 throttle / +0.04 brake | follows real long. accel (0.0022 rad per m/s², max 0.06) | Squats on launch, dives on brakes, settles at speed |
| Drift over-rotation (visual yaw) | 0 | 0.22 rad | Kart visibly points into the turn while sliding |
| Landing / bump squash | none | spring k=260, d=16; hop landing + wall hits > 3 m/s | Squash & stretch on contact |
| Skid marks | none | pooled ribbon decals, 1600 quads, 1 draw call, 7 s life, multiply-blended | Drift lines persist on the ground |
| Drift sparks | none | grit (charging) -> blue -> orange -> purple from both rear wheels, ~60 Hz, within 70 m | Charge state readable from any camera |
| Speed lines | none | radial streaks in GradeShader: 0 below 15.5 m/s, up to 0.45 at 19.5, 1.0 on boost | Sense of speed without raising top speed |

## Impact

| Parameter | Before | After | Why |
|---|---|---|---|
| Hit-stop | 45 ms at 0.15x, only player-dealt hits >= 40 | `0.012+dmg*0.001` s (max 80 ms) at 0.1x, dmg >= 12, player dealt OR received | Weight scales with damage; chip damage never stalls |
| Camera kick | shake only | directional spring kick along push direction (7 m/s * amount, k=260, d=18) + roll; explosions push away from blast, walls push back | Hits have a direction |
| Victim reaction | weapon impulse + spin >= 40 | + body wobble (roll/pitch/yaw springs) on every hit + extra shove `min(2.5, dmg*0.05)` m/s | Every hit visibly lands |
| Damage direction | full-screen red edge | + red edge arc pointing at the attacker (screen-space, fades 1.6/s) | You know where it came from |
| Kill confirm | 50 ms hit-stop | 60 ms hit-stop -> 0.15 s slow-mo at 0.4x + `ko_slam` + music duck + camera kick; `match.onKO` hook for a KO banner | The KO beat reads |
| Wall scrape | spark burst only on hard hits | continuous grind sparks at the contact point + grind loop, intensity `(tangential-4)/14` | Scraping feels like scraping |

## Weapons

| Parameter | Before | After | Why |
|---|---|---|---|
| Explosion | flash, fireball, smoke, sparks, debris, ring, light 150 | + fast pressure ring, ground dust skirt, rising embers (bloom-safe: no new flash > existing) | Layered read: flash -> shock -> fire -> dust -> embers |
| Scorch decals | none | 28-quad pool, 3.4 m * scale, 16 s life, multiply-blended | Fights leave marks |
| Crate break | sparkle + sparks | 10 amber shell shards (pooled) + item-coloured reveal column + flash | Pickup is an event |
| Muzzle flash / casings / trails | present | unchanged (checked) | Already readable |

## Audio

| Parameter | Before | After | Why |
|---|---|---|---|
| Engine RPM / gears | gear table + shift cut | unchanged | Already tied to rescaled GEARS |
| Drift squeal | one layer | + per tier: +220 Hz band, +6 % partial pitch, +0.025 gain; `drift_tier` chime on tier-up | Hear the charge |
| Boost | continuous whoosh | + `boost_kick` one-shot scaled by tier, FOV punch 2+tier deg | Release has punch |
| Hit sound | one sound | layered by damage: tick always, body thump > 15 dmg, crunch + sub drop > 37 dmg | Impact size audible |
| Low HP | none | heartbeat below 30 HP, period 0.55-0.95 s | Tension |
| Music ducking | none | `audio.duck()` on big hits (0.4), kills (0.55), own death (0.6), nearby explosions | Big moments cut through |

## Measured (stepped sim, proving, 11 bots, 300 frames, swiftshader on a heavily loaded machine)

| Metric | Value |
|---|---|
| Launch 0-10 m/s (sprint, in game) | 0.58 s (formula before: 0.82 s); terminal speed unchanged |
| Drift tier timing (steering into drift) | blue 0.58 s, orange ~1.2 s, purple ~1.8 s of drift |
| Mini-turbo release (purple) | 18.5 -> 23.5 m/s, 1.43 s boost |
| KO slow-mo | 12 real frames (0.2 s) advance 0.055 s of game time (60 ms hit-stop at 0.1x, then 0.4x) |
| `match.update` mean / p95, feel ON | 2.51 / 5.1 ms |
| `match.update` mean / p95, feel systems OFF (skids/sparks/scorch disabled) | 1.69 / 3.6 ms |
| Render ms | not meaningful under swiftshader + load; decals add 2 draw calls total (1 skid batch, 1 scorch batch) |
| Audio peaks (offline, all volumes 1) | drift_tier 0.11, boost_kick 0.17, ko_slam 0.38, heartbeat 0.43, crate_break 0.05, hit 0.10 / 0.42 / 0.42 (dmg 7 / 45 / 80), worst stack (hit+kill+ko_slam+explosion+scrape+music) 0.84 -> all < 0.9 |

Hot-path allocations removed: `Kart.update` (5 Vector2 per kart per substep -> 0), wall-bounce closure per collide call,
camera spring axis array per call, `Match.update` fire Map + nearest-engine filter/map/sort chain (now reused buffers).
Skids/scorch/shards/sparks are all pre-allocated pools.

## Walls and handling pass (karts stuck on walls, steering too twitchy)

Root cause of the sticking: the old `bounce()` multiplied the WHOLE velocity by 0.8 on every 120 Hz substep that
touched a wall (plus 0.35 restitution), and nothing turned the nose off the wall. A 5 degree graze therefore re-hit
the wall every few frames and bled from ~18 m/s to ~1 m/s in 0.3 s, then the kart sat there pinned.

New response (`Kart.collide`, `WALL` table in src/game/kart.ts), the same for the player, bots and every map:
- Circle (R 1.05, i.e. a fully rounded hitbox: the nose can't hook) vs AABB, 3 resolve passes so concave corners
  settle instead of ping-ponging; one velocity response per distinct contact normal.
- Normal component removed; tangential speed kept x `1 - 0.15 * sin(impact angle)`; bounce 0.3 only for hits
  squarer than 30-54 deg and > 3 m/s (glancing hits never chatter).
- Seams: a box corner that a neighbouring collider continues past uses the face normal (no snag on split walls).
- Align: on hits up to 80 deg the nose is turned along the wall (4.5 rad/s, scaled by speed); yaw rate into the wall is damped.
- Pivot assist: 0.35 s after a contact the driver keeps >= 60 % steering authority, but only for turning AWAY from the wall.
- Auto-escape: throttle into a wall at < 2.5 m/s for 0.4 s -> 1.5 m/s shove off it and the nose swings toward the wall line
  at 3 rad/s (nearest way; near head-on it follows the driver's steer) until the kart can drive off.
- Scrape sparks / grind sound / camera kick / squash unchanged (`scrape`, `lastHit`).

Measured with a headless harness (real `Kart` + `BotBrain` in node; 2000-3240 wall runs per map: 9 angles 5-90 deg,
3 bodies, top/mid speed, driving straight / steering into the wall / steering away; corners; box-corner clips; 11 bots x 60 s).
All 8 maps (proving, stadium, foundry, harbor, desert, sluice, tidebreak, junction) give the same numbers within +-0.02.

| Metric | Before | After |
|---|---|---|
| Speed kept 0.3 s after a 5-15 deg graze | 5 % | 99 % |
| Speed kept, 5-25 deg | 5 % | 96 % |
| Speed kept, 35-60 deg | 3 % | 44 % |
| Wall runs pinned (< 3 m/s in contact) > 1 s, per map | ~2880 / 3240 | 0 |
| Steering away from the wall and still stuck | 720 / 720 | 0 |
| Head-on, throttle held: distance in 2 s / longest pin | 0.4 m / 1.7 s | 8.6 m / 0.4 s |
| Wall contact time, straight hits <= 45 deg | 2.0 s | 0.7-1.1 s |
| Concave corner, steer out: failures / mean escape | 4 of 8 / 6 s+ | 0 / 1.6 s |
| Clipping a box corner: speed kept | 74 % | 77-81 % |
| Bots-only 60 s per map: wall pins / 3 s resets / bot unstick events | 0 / 0 / 0-5 | 0 / 0 / 0 |

Steering (karts got 12 % slower, turn rates had not been scaled):

| Parameter | Before | After |
|---|---|---|
| `turnScale` (all bodies) | 1 | 0.9 |
| `steerHighCut` | 0.40 | 0.42 |
| `steerResponse` / new `steerRelease` (unwinding) | 14 / 14 | 13 / 20 |
| Keyboard steer smoothing | none | ramps in at 9 /s (~110 ms to full lock), back to centre / reversal at 18 /s |
| Drift yaw multiplier / steer mapping / entry kick | 1.25 / 0.85+0.55s / 0.6 | 1.12 / 0.8+0.45s / 0.45 |

| Measured (Sprint; other bodies keep the same ratios: Brute slowest, Sprint / Bounder sharpest) | Before | After |
|---|---|---|
| Yaw rate at 5 / 12 m/s / top speed (rad/s) | 2.23 / 1.86 / 1.50 | 1.99 / 1.65 / 1.31 |
| Heading change from a 100 ms key tap at top speed | 9.5 deg | 5.0 deg |
| Turn-in to 90 % yaw rate | 142 ms | 217 ms |
| Settle after letting go | 233 ms | 183 ms |
| Drift entry yaw snap | 92 rad/s^2 | 62 rad/s^2 |
| Heading turned in a 1.6 s full drift | 240 deg | 166 deg |
| Drift exit: slip / recovery | 14 deg / 225 ms | 14 deg / 175 ms |

## Auto-drift (setting "Drift: Auto / Manual", default Auto)

Shift-drifting while steering was hard on a keyboard. With Auto on, the player kart drifts by itself; Shift still
works and takes over. Bots are unaffected. The logic lives in `Kart` (`autoDriftWant`), so touch controls get it too.

| Rule | Value (`KART_TUNING`) |
|---|---|
| Starts when throttle + `abs(steer) >= autoDriftSteer` above `autoDriftSpeed` x top speed held for `autoDriftHold` | 0.85, 0.55 (about 10.4 m/s Sprint), 0.18 s |
| Not if: a wall was touched in the last 0.35 s, or the arc ahead (~0.8 s of travel) hits a collider | - |
| Ends (mini-turbo fires) after steering into the drift < `autoDriftKeep`, counter-steer or lifting for `autoDriftExit`; any wall contact ends it at once | 0.3, 0.15 s |

Harness: hard steer at top speed drifts after 183 ms; a 1.2 s hold gives a blue boost and a 2.2 s hold gives purple.
No drift from 150 ms taps, repeated 120 ms taps, 0.7 analog steer, no throttle, or with a wall 9 m ahead.
Driving full-lock circles from 8 spawns on all 8 maps: 0 pins, and fewer than 0.15 s of drift time per map touching a wall.
