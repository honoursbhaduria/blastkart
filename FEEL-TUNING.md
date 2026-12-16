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
