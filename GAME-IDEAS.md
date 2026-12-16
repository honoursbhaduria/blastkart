# Blastkart Arena - game ideas

## Weapons

Existing set: HOUND (homing rocket), RIVETERS (twin autocannons), TRIPWIRE (prox mine),
SHOCKWAVE (area blast), BULWARK (shield), NITRO (boost).

### Raw ideas (scored 1-5: Fun / Readability / Skill / Uniqueness / Feel / Feasibility)

| # | Idea | Lens | Pitch | F | R | S | U | Fe | Fz | Total |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Towline** | Motorsport / physics | Harpoon on a steel cable. Hook a kart and reel it into your nose; hook a wall and slingshot yourself around it. | 5 | 5 | 5 | 4 | 5 | 4 | **28** |
| 2 | **Slick** | Space / combo | Drop an oil sheet that spins karts out. Any explosion nearby ignites it into a burning pool. | 4 | 5 | 4 | 4 | 4 | 5 | **26** |
| 3 | **Lance** | Risk-reward | Hold to charge a rail shot (you slow down, everyone sees your sight line), release to pierce every kart on the line; bounces once off walls. | 5 | 5 | 5 | 4 | 5 | 4 | **28** |
| 4 | **Dropshot** | Counterplay | Lobbed mortar that leads its target. A pulsing ring marks the landing spot for 1.1 s; drive out or get launched. | 4 | 5 | 4 | 4 | 5 | 5 | **27** |
| 5 | **Ramrod** | Physics-first | Bolt-on steel plow for 5 s: hits do damage scaled by closing speed, frontal hits are halved. | 5 | 4 | 4 | 4 | 5 | 4 | **26** |
| 6 | Pinball | Physics-first | Steel ball that ricochets 4 times off walls, can hit you too. | 4 | 4 | 3 | 3 | 4 | 4 | 22 |
| 7 | Bollards | Space | Drops three short concrete posts behind you as temporary cover. | 3 | 4 | 3 | 4 | 3 | 4 | 21 |
| 8 | Pit drone | Motorsport | Hovering drone escorts you and plinks the nearest kart for 6 s. | 3 | 3 | 1 | 3 | 3 | 4 | 17 |
| 9 | Tyre spikes | Motorsport | Fan of caltrops behind; punctures slow and chip damage. | 3 | 3 | 3 | 2 | 3 | 5 | 19 |
| 10 | Gravity well | Space | Orb pulls karts for 3 s, then pops. | 4 | 3 | 2 | 2 | 4 | 4 | 19 |
| 11 | Flag marshal EMP | Motorsport / comedy | Black flag: target's item slot is locked for 4 s. | 2 | 2 | 2 | 4 | 2 | 5 | 17 |
| 12 | Splitter | Combo | Rocket that splits into 4 bomblets on proximity. | 4 | 3 | 2 | 2 | 4 | 4 | 19 |
| 13 | DRS flap | Motorsport | Next drift boost is doubled. | 2 | 2 | 3 | 4 | 2 | 5 | 18 |
| 14 | Arc jumper | Combo | Lightning that chains between up to 3 karts close to each other. | 3 | 3 | 2 | 2 | 4 | 4 | 18 |

Ideas 1-5 clear the 20/30 bar by a wide margin and cover five different verbs (pull, area denial,
charge-shot, indirect fire, melee), so they are the ones being built.

### Specs

#### TOWLINE (`harpoon`, #3fe0c5, ammo 2, weight 11)
- **Fantasy:** a recovery-truck winch bolted to a race kart.
- **Mechanic:** the hook flies at 62 m/s with a 36 m range and a light aim assist of 8°.
  - Kart hit: 15 dmg. The victim is reeled toward you at up to 30 m/s for 0.7 s, then spins for 0.4 s.
  - Wall or box hit: the shooter is slung toward the anchor for 0.55 s, a grapple turn.
- **Anticipation:** the launcher mount on the roll hoop, a teal aim line for the holder, and a lock bracket on a target inside the cone.
- **Action:** a taut steel cable with a hook head and a reel whine (`harpoon`).
- **Impact:** a spark burst, a cable snap-back, and a hit marker.
- **Counter:** a sideways drift breaks the cone, and BULWARK blocks the hook.
- **Combos:** reel a kart into RAMROD or SHOCKWAVE range, or into your own TRIPWIRE.

#### SLICK (`slick`, #b26bff, ammo 1, weight 11)
- **Mechanic:** drops a 3.4 m oil sheet behind you that lasts 14 s. The owner is immune for 1.2 s.
  - Entering it: 0.9 s spin-out and the kart loses 40% of its speed (no damage), once per 1.5 s.
  - Any explosion within the radius + 2.5 m ignites it for 5 s: 16 dps to karts inside.
- **Anticipation:** a rear drum mount and a ground ghost marker behind the holder.
- **Action:** a glossy black sheet with an oil-film sheen (`slick`).
- **Impact:** a tyre squeal plus smoke; on ignition, a whoosh, flames and black smoke.
- **Counter:** steer around it (it is very readable). It is dangerous to its owner later too.
- **Combos:** HOUND, TRIPWIRE or DROPSHOT turn it into a fire trap.

#### LANCE (`lance`, #ff4fd8, ammo 2, weight 9)
- **Mechanic:** hold to charge (0.25-1.0 s; it fires automatically at full charge) and release to fire.
  - Damage is 22 at a tap and 70 at full charge, applied to every kart on the line.
  - The shot reflects once off a wall or box. Range is 80 m.
  - Charging bleeds speed (drag 1.1/s).
- **Anticipation:** a magenta sight line visible to every player, thickening with charge, and coils on the rail mount glowing up. Victims get `onIncoming`.
- **Action:** a white-hot beam core with a magenta sheath, plus recoil (pitch kick and 4 m/s backward).
- **Impact:** sparks on every kart pierced and a bounce flare at the wall.
- **Counter:** dodge sideways while the line is visible, or use BULWARK.

#### DROPSHOT (`mortar`, #d7ff3a, ammo 2, weight 10)
- **Mechanic:** lobbed shell, 1.1 s flight.
  - Targets the nearest kart in a 70° forward cone within 48 m and leads its velocity; with no target it lands 24 m ahead.
  - 55 dmg at the centre, falling off to 18 at the 6 m edge, with a big knock-up.
- **Anticipation:** a pulsing lime ring on the ground at the landing point for the whole flight, visible to everyone. Victims inside get `onIncoming`.
- **Action:** a high arc with a smoke trail and a short barrel mount angled up.
- **Impact:** an explosion plus a shockwave ring.
- **Counter:** leave the ring by braking or turning (the lead assumes constant velocity).

#### RAMROD (`ram`, #dfe6ee, ammo 1, weight 9)
- **Mechanic:** a 5 s steel plow on the nose.
  - Contact with a kart in front (closing speed > 4 m/s) deals clamp(18 + 2.2 × closing, 22, 65) dmg.
  - Knockback is 24 along the plow, with a 0.7 s spin and a 0.6 s per-victim cooldown.
  - Damage from the front 120° is halved while it is mounted.
  - Activation gives a 0.6 s surge.
- **Anticipation:** the plow slams down onto the nose.
- **Action:** a brief surge, plus sparks dragging on the ground.
- **Impact:** metal crunch sparks and a big knock with hit-stop.
- **Counter:** side-step it (only the front counts), or lay TRIPWIRE / SLICK in its path.

### Weapon feel pass (all items)
| Beat | Implementation |
|---|---|
| Pickup | Crate burst plus a 0.6 s item roulette (`ItemRoulette` in `weaponHud.ts`). The item is locked while rolling; pressing fire skips the roll (`onItemRoll`). |
| Equipped | Visible mounts on `kart.mesh.body` for every item (`weaponMounts.ts`). They deploy with an overshoot and retract with a click when empty (`onItemEmpty`). |
| Aim aid | Lock bracket (`LockReticle`) for HOUND, TOWLINE, DROPSHOT and RIVETERS (`aimTarget()`). Ground ghost behind the kart for TRIPWIRE and SLICK. Landing ring preview for DROPSHOT, aim line for TOWLINE and the LANCE sight line, all only for `aimKart`. |
| Fire | Muzzle flash, kart pitch recoil and a small backward shove. RIVETERS eject brass casings and spin their barrels. Shooter camera kick via `onFire`. |
| Travel | Per-weapon trail colours (HOUND orange smoke, DROPSHOT lime, TOWLINE cable, LANCE magenta). |
| Hit | Sparks on every landed hit. Spin on big hits. `DamageNumbers` and `HitMarker` helpers. The caller applies hit-stop on `onHit` with dmg >= 40. |
| Warning | `onIncoming(victim, threatPos, kind)` for homing HOUND (every 0.45 s), DROPSHOT rings and LANCE sight lines, plus `ThreatIndicator` at the HUD edge. `onLockOn` fires when the holder's lock target changes. |
| Empty | The mount retracts with `onItemEmpty`. |

## Modes

Six modes ship in `src/game/modes/` (ffa, team, royale, hotbomb, flag, coins). The rules are genre
conventions (deathmatch, team deathmatch, shrinking zone, hot potato, capture the flag, collectathon),
so each one gets one twist built from *our* physics (drift, ramming, speed, kart mass). The twist
is what makes the mode ours.

### Raw twist ideas (scored 1-5: Fun / Readability / Skill / Uniqueness / Feel / Feasibility)

| # | Mode | Idea | Lens | Pitch | F | R | S | U | Fe | Fz | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | FFA | **Bounty** | Risk-reward | The outright leader (3+ pts) wears a gold ground ring and is worth +1 bonus to whoever drops them. | 4 | 5 | 3 | 3 | 4 | 5 | **24** |
| 2 | FFA | Wreck salvage | Physics | Kills leave a wreck that you can ram for an item. | 3 | 4 | 2 | 4 | 3 | 3 | 19 |
| 3 | Team | **Convoy** | Physics / counterplay | Teammates within 8 m link with a team-colour ground tether and both repair 4 HP/s. Rewards formation driving and punishes lone wolves. | 4 | 5 | 4 | 4 | 4 | 5 | **26** |
| 4 | Team | Slipstream share | Motorsport | Driving in a teammate's wake charges your drift meter. | 3 | 2 | 4 | 4 | 3 | 3 | 19 |
| 5 | Royale | **Wall Surge** | Risk-reward / physics | Skim the inside of the energy wall (within 3 m, over 14 m/s) for 0.8 s and get a free 1.1 s boost. The deadliest place on the map is also the fastest. | 5 | 4 | 5 | 4 | 5 | 5 | **28** |
| 6 | Royale | Pit lane | Space | Short-lived repair pads spawn inside the next zone. | 3 | 4 | 2 | 2 | 3 | 4 | 18 |
| 7 | Hot Bomb | **Pressure Fuse** | Physics / counterplay | The fuse burns ×2 while the carrier is crawling (< 10 m/s). The carrier can't camp a corner, and the HUD shows the "×2" tell. | 4 | 5 | 4 | 4 | 4 | 5 | **26** |
| 8 | Hot Bomb | Drift-pass bonus | Skill | Passing the bomb mid-drift adds 3 s to the receiver's fuse... too hard to read. | 3 | 2 | 4 | 4 | 3 | 4 | 20 |
| 9 | Hot Bomb | Ram mass | Physics | Heavier karts pass on lighter bumps. | 2 | 2 | 2 | 3 | 2 | 5 | 16 |
| 10 | Flag | **Handoff** | Combo / team | The carrier bumps a teammate to relay the core like a baton (1.5 s cooldown, no instant hand-back). | 4 | 4 | 4 | 4 | 4 | 5 | **25** |
| 11 | Flag | Core bleed | Readability | The carried core leaks a glowing trail that the defenders can follow. | 3 | 4 | 2 | 3 | 3 | 4 | 19 |
| 12 | Coins | **Magnet Drift** | Physics-first | While drifting, loose coins within 6 m are pulled in, so a good drift arc through a scatter vacuums it up. | 5 | 4 | 4 | 4 | 4 | 5 | **26** |
| 13 | Coins | Golden NITRO | Combo | Spending coins (5) to refill boost. | 3 | 3 | 3 | 3 | 3 | 3 | 18 |

### Specs (all implemented)

- **Bounty (FFA, `ffa.ts`)**: the target is the outright leader with at least 3 points. Marked by a pulsing gold `KartMarker` ring, the HUD chip switches to "BOUNTY" with a gold underline, and the bounty is announced once per new target. Claiming it gives +1 bonus point (so the kill is worth 2), plus a gold sparkle burst and the toast "BOUNTY CLAIMED +2". Counterplay: the leader can see the ring under themselves and play defensively.
- **Convoy (Team, `team.ts`)**: each kart links to its nearest teammate within 8 m. The link is an additive team-colour ground strip that pulses, and both karts heal 4 HP/s. It is readable from any camera angle because it lies on the ground. Counterplay: split them with SHOCKWAVE or bait one of them away.
- **Wall Surge (Royale, `royale.ts`)**: ride the band 0–3 m inside the wall at more than 14 m/s for 0.8 s. You get a 1.1 s boost, pink sparks, a ground ring, the NITRO sound and a "WALL SURGE" toast, then a 1.5 s cooldown. It only works while the wall is inside the arena (radius 8 m to 1.3×half).
- **Pressure Fuse (Hot Bomb, `hotbomb.ts`)**: the fuse burns at ×2 while the carrier's speed is under 10 m/s. As tells, the HUD fuse bar turns red with a "×2" suffix, the carrier banner throbs, and the beep rate rises with the fuse.
- **Handoff (Capture the Core, `flag.ts`)**: the carrier bumps a teammate (within 2.4 m) to pass the core. There is a 1.5 s cooldown and the giver can't get it back within 3.5 s. Feedback is a team-colour sparkle, the `shield_up` sound and a "HANDOFF" or "HANDED TO X" toast.
- **Magnet Drift (Coin Rush, `coins.ts`)**: while drifting, settled coins within 6 m slide toward you at 8–26 m/s. Your own dropped coins are ignored for 1.2 s.

## New modes (round 2): Spotlight, Turf Burn, Fuel Haul

Goal: more objective modes in the style of Coin Rush, each with a rule that comes from kart physics.
FFA already has a Bounty, so the "tag the leader" ideas were out.

### Raw ideas (scored 1-5: Fun / Readability / Skill / Uniqueness / Feel / Feasibility)

| # | Idea | Lens | Pitch | F | R | S | U | Fe | Fz | Total |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Spotlight** | Space / physics | A roving searchlight crosses the arena. The kart closest to its centre scores, so ramming someone off the mark matters. Drifting while holding it scores double. | 5 | 5 | 4 | 4 | 4 | 5 | **27** |
| 2 | **Turf Burn** | Physics-first / spectacle | Your tyres burn your colour into the floor and you win by owning the most floor. A drift lays a stripe twice as wide, and a knockout flips the floor around the wreck to your colour. | 5 | 5 | 4 | 5 | 4 | 4 | **27** |
| 3 | **Fuel Haul** | Risk-reward / motorsport | Collect jerry cans and bank them at the open pit bay. Each carried can costs 5.5% top speed, the bay moves every 30 s, and banking 5 or more at once gives a +3 bonus. | 4 | 5 | 4 | 4 | 4 | 5 | **26** |
| 4 | Gate Rush | Motorsport | Checkpoint gates appear one at a time and the first kart through scores. Readable, but it plays as a race, not arena combat. | 3 | 5 | 3 | 3 | 3 | 5 | 22 |
| 5 | Wanted | Risk-reward | A tagged kart scores over time while everyone hunts it. Too close to FFA's Bounty and to tag modes in other games. | 4 | 4 | 3 | 2 | 3 | 5 | 21 |
| 6 | Slipstream Tag | Physics | Score by spending time in a rival's wake. Hard to read from the chase camera. | 3 | 2 | 4 | 4 | 2 | 4 | 19 |
| 7 | Demolition Derby | Physics | Ram damage only, no items. Fun, but it switches off the weapon system. | 4 | 5 | 3 | 2 | 4 | 3 | 21 |
| 8 | Tow Rescue | Combo (TOWLINE) | Drag disabled wrecks to a pad. Depends on one item and is too slow. | 3 | 3 | 3 | 4 | 3 | 2 | 18 |
| 9 | Ricochet Goal | Physics | Push a heavy ball into goals. Car football is another game's signature. | 4 | 5 | 4 | 1 | 4 | 3 | 21 |
| 10 | Oil Field | Space | Slicks spread over the floor and score while you drive on enemy oil. Muddy to read. | 3 | 2 | 3 | 4 | 3 | 3 | 18 |
| 11 | Pit Lane Repair | Motorsport | Repair pads move around and HP is the score. Too passive. | 2 | 4 | 2 | 3 | 2 | 5 | 18 |
| 12 | Last Light | Space | The arena darkens and only karts lit by roaming lights can score kills. Needs lighting work outside the modes code. | 4 | 3 | 3 | 4 | 4 | 2 | 20 |

### Specs (implemented in `src/game/modes/`)
- **Spotlight (`spotlight.ts`)**: a 7 m light glides between random free points at 3.2 m/s, rising to 6.5 m/s over the match. The kart nearest its centre scores 1 point/s, or 0.75/s while others are also inside, and double while drifting ("Slide Show"). First to 40, otherwise most points at time-out. A dominant holder reaches 40 in about 80 s. The ring is ion when open, gold when held and blaze when crowded. Bots drive onto the light, aiming slightly ahead of it, and armed bots shoot whoever else is inside.
- **Turf Burn (`turf.ts`)**: an 80x80 floor grid, painted into a DataTexture overlay. The brush is 1.5 m rolling, 3.0 m drifting ("Burnout"), and boost adds 0.7 m. A knockout flips a 5.5 m circle to the attacker. Score is your share of the floor in %, and ranking uses exact cell counts. Each kart has its own palette colour, shown on its ground ring and name tag. Bots aim for rivals' floor, then blank floor.
- **Fuel Haul (`haul.ts`)**: cans stack on the kart's roof, and each one costs 5.5% top speed (max 8). Getting knocked out spills the whole load. There are 3 pit bays: the open one moves every 30 s, and the next one blinks for 6 s beforehand. Banking 5 or more at once is a Full Tank, worth +3. Bots bank at 3-5 cans, and armed bots hunt the heaviest hauler.
- **Lighting rule for all mode objects**: additive beams fade out within about 4-18 m of the camera (`beamMaterial` in `common.ts`). Mode emissives and rings stay at or below about 1.6x, and point lights are 4-6 intensity with 6-12 m range, so nothing near a base blooms or hazes the view.

## Pilot gear and kart liveries, season two (step 67)

Problem: every first-season helmet was the same egg shell with a different paint; suits were 6 near-identical panel
swaps. Goal: each helmet is its own silhouette (readable at 64 px and from the chase cam), each suit has one
strong graphic idea, and each new livery has real design intent. Form vocabulary comes from real motorsport gear
(full-face, open-face + peak, rally chin guard, aero tail, junior kart lid); no brand, driver or game is copied.

### Raw ideas (scored: fun / read / skill* / unique / feel / feasible; *skill = "does it say something about the pilot")
| Idea | Score | Kept |
|---|---|---|
| Junior kart lid, oversized visor, big flank number | 4/5/3/3/4/5 = 24 | yes (Cadet, starter) |
| Saw-tooth mohawk crest on a split shell | 5/5/4/4/4/5 = 27 | yes (Crestline) |
| Brow ridge + crown scoops + Gurney lip | 4/4/3/3/4/5 = 23 | yes (Vortex) |
| Rally lid: long peak, jutting chin guard, goggle port | 5/5/4/5/4/4 = 27 | yes (Gravel Peak) |
| Open-face bubble, snap peak, goggles on strap | 4/5/4/4/4/4 = 25 | yes (Torque Retro) |
| Squared armour shell with side pods | 4/5/3/5/4/4 = 25 | yes (Bastion) |
| Aero tail with a dorsal shark fin | 5/5/4/4/4/4 = 26 | yes (Kestrel Aero) |
| Twin tail fins + crown camera pod | 4/4/4/5/4/4 = 25 | yes (Talon) |
| Faceted gem-cut shell with broken-glass paint | 5/5/4/5/4/4 = 27 | yes (Shard GT) |
| Low long shell, wrap gold visor, gold pinlines | 5/5/3/4/5/5 = 27 | yes (Sovereign) |
| Horned/eared shell | 3/4/2/3/3/4 = 19 | no (cartoon, breaks realism) |
| Light-up LED visor strip | 4/4/2/3/3/3 = 19 | no (glow rule) |
| Sash, chevrons, split, number panel, colour block, telemetry trace, gold piping suits | 23-26 | yes (8 suits) |
| Asymmetric split, offset bar, nested chevrons, endurance black, triangle camo, telemetry trace, fictional works sponsor, duotone pinline liveries | 22-26 | yes (8 liveries) |

### Specs
- Shells: deformed spheres in `src/game/helmets.ts` (shared helmet UV layout) with per-design scale, chin, superellipse
  squaring or faceting, plus add-ons (blades, peaks, ridges, pods, spoilers, tear-off stacks) painted from a hidden
  swatch strip, so a helmet stays one painted material + visor + trim. All under ~1.5k triangles.
- Paint: `src/game/helmetPaint.ts`, solid colours only; uses the pilot's helmet colour + kart paint/accent so the
  pilot's choices still show.
- Each signature helmet carries its own visor tint while the pilot runs the stock smoke visor.
- First-season helmet paints, helmet shells and suits are `retired`: kept for owners, out of the shop rotation and
  bot picks.

### Rims, tyres and driver (step 67, second pass)
General form ideas only (spoke counts, dish depth, disc covers, clamp rings); nothing traced or copied.
- Rims (`RIMS`, geometry in `kartModel.ts` `rimExtras`): Twin Five (split 5), Slotline (solid face, 8 slots),
  Forkline (Y-spokes), Deep Dish (deep spokes + wide lip), Bolt Ring (clamp ring + 16 bolts), Lattice (crossed
  diamond mesh), Port Disc (flat disc with 5 oval ports, real holes), Turbine (14 swept blades). RIM_COLORS still repaint.
- Tyres: sidewall lettering removed (it named a real tyre brand); moulded rib with notches + tread blocks instead.
- Driver: chest/shoulder proportions, knuckle pads + wrist strap on gloves, boot soles/heel cups, knee pads,
  breathing + idle head glance, head leads and tilts into turns.
- Kart parts: Fang (swept delta wing on a blade pylon) and Shovel (wide splitter with dive planes).

## Weapons wave 3: counterplay items (team modes + Capture the Core)

### Raw ideas (score: Fun/Read/Skill/Unique/Feel/Feasible, total out of 30)
| # | Idea | Lens | F | R | S | U | Fe | Fz | Tot |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Ricochet saw disc that gets hotter per bounce | physics | 5 | 4 | 5 | 4 | 4 | 5 | **27** |
| 2 | Bank-shot puck that slides along walls | physics | 3 | 4 | 4 | 4 | 3 | 3 | 21 |
| 3 | Slow pit-wall drone that hunts the nearest enemy, can be outrun or shot down | counterplay | 5 | 5 | 4 | 4 | 4 | 4 | **26** |
| 4 | Flag-marshal EMP: jams items, pops shields, fizzles homing projectiles | counterplay/combo | 4 | 4 | 4 | 5 | 4 | 5 | **26** |
| 5 | Magnet claw that steals the item you hold and yanks a Core loose | CTC / risk | 5 | 4 | 4 | 5 | 4 | 4 | **26** |
| 6 | Deployable barrier wall (dynamic AABB) | space | 4 | 5 | 3 | 3 | 3 | 2 | 20 |
| 7 | Tyre-spike strip dropped behind | motorsport | 3 | 4 | 3 | 2 | 3 | 5 | 20 (too close to SLICK) |
| 8 | DRS flap: slipstream booster that charges while tailing | motorsport | 3 | 3 | 4 | 4 | 3 | 4 | 21 |
| 9 | Gravity well that bends projectiles | space | 4 | 3 | 3 | 4 | 4 | 2 | 20 |
| 10 | Fire backwards for double damage | risk | 3 | 3 | 4 | 3 | 3 | 5 | 21 |
| 11 | Exploding decoy kart | comedy | 4 | 2 | 3 | 3 | 3 | 3 | 18 |
| 12 | Smoke screen that hides karts from lock-on | counterplay | 3 | 2 | 3 | 3 | 2 | 4 | 17 |

### Chosen specs (implemented in `src/game/weapons.ts`)
- **CAROM (`carom`)**, a ricochet saw disc. Ammo 2, tap per disc. It flies at 30 m/s for 2.4 s with up to 3 wall bounces. Damage is 26 +10 per bounce (26/36/46/56; 2 bounces or more spins the victim out), and the disc stops on the first kart it hits. After its first bounce it can hit its owner. Tell: a steel disc spinning at chest height with a ground shadow, a blade-colour trail and a whirr. Counterplay: brake or turn off its line, BULWARK, cover. Weight 11.
- **GADFLY (`drone`)**, a slow homing quad drone. Ammo 1. It arms after 0.5 s, then hunts the nearest enemy within 60 m at 17 m/s (below every kart's top speed) with a 2.6 rad/s turn rate. It does 42 damage plus a 3.5 m splash and lasts 8 s. Any RIVETERS round, LANCE beam, CAROM, explosion, SHOCKWAVE or STATIC destroys it. Tell: a buzzing drone with a blinking lamp and the incoming-threat indicator. Counterplay: outrun it, shoot it down, walk it into a wall, BULWARK. Weight 10.
- **STATIC (`emp`)**, a jammer burst. Ammo 1, with a 0.35 s crackle windup and a 13 m radius. It does 10 damage and jams enemy items for 3.5 s: they cannot fire, and active BULWARK, NITRO, RAMROD and LANCE charge are cancelled. Enemy HOUND, GADFLY and TOWLINE inside the radius fizzle. Tell: a windup ring and zig-zag arcs on jammed karts. Counterplay: leave the radius during the windup, and fire your item early. Weight 9.
- **MAGPIE (`magnet`)**, a magnet grab claw. Ammo 1, range 16 m, 28 deg cone. It does 12 damage, pulls the victim in, and steals their held item (ammo included). A Core carrier drops the core where they are (the Capture the Core "knock loose" rule). Tell: a claw on a cable and a magnet mount on the kart. Counterplay: keep your distance, spend your item, BULWARK. Weight 9.

## Two-base team arenas (step 72): Capture the Core maps

Brief: red (BLAZE) base vs blue (ION) base, a contested middle, 3+ routes between bases including a real roofed tunnel,
about 2x the area of the current largest arena (156 m square -> 208..232 m square), base-to-base 15..25 s.

### Raw concepts (scored: Fun / Readability / Skill / Uniqueness / Feel / Feasibility)
| # | Concept | Lens | F | R | S | U | Fe | Fs | Total |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Hydro dam**: a spillway channel splits the map; crest road over the dam, culvert tunnels through the dam toe, switchback service road | space/map | 5 | 5 | 4 | 4 | 4 | 4 | **26** |
| 2 | **Sea-fort island**: two bastions, casemate tunnels through a rock headland, tidal causeway, lighthouse middle | space/map | 5 | 4 | 4 | 4 | 5 | 4 | **26** |
| 3 | **Unfinished motorway interchange at night**: bases at toll plazas on the diagonal, underpasses beneath flyover decks, cut-and-cover tunnel | motorsport | 5 | 4 | 5 | 5 | 4 | 4 | **27** |
| 4 | Rail marshalling yard, roundhouse turntable bases, embankment underpasses | motorsport | 4 | 4 | 4 | 3 | 4 | 4 | 23 |
| 5 | Open-pit quarry terraces with mining galleries | space | 4 | 3 | 4 | 4 | 4 | 2 (needs height) | 21 |
| 6 | Airport apron, baggage tunnel under the terminal | motorsport | 4 | 4 | 3 | 3 | 3 | 4 | 21 |
| 7 | Alpine pass with avalanche galleries (roofed road with open side arches) | space | 4 | 4 | 3 | 4 | 4 | 3 | 22 |
| 8 | Drydock shipyard, two docks as bases | space | 3 | 4 | 3 | 3 | 3 | 4 | 20 |
| 9 | Salt flats, pipeline culverts | physics | 3 | 3 | 3 | 3 | 3 | 5 | 20 |
| 10 | Glacier research station, ice tunnels | comedy/spectacle | 4 | 3 | 3 | 4 | 4 | 3 | 21 |
| 11 | Vineyard terraces with cellar tunnels | space | 3 | 3 | 3 | 4 | 3 | 3 | 19 |
| 12 | Car-park tower base (multi-level) | motorsport | 4 | 2 | 4 | 3 | 3 | 1 (flat physics) | 17 |

Engine reality: karts are flat (y = 0), colliders are AABBs, so "tunnels" are corridors through solid berms with a
roof slab; "bridges" are narrow decks across a sunken channel (the channel is solid for karts). Chosen: 1, 2, 3.

### SLUICE DAM (`sluice`) - alpine hydro dam, late morning
- Bases north (BLAZE, turbine hall forecourt) and south (ION, valve-house quay), point-symmetric.
- A sunken spillway channel runs east-west across the middle; three crossings: the open **crest road** (centre, fast,
  exposed), the **culvert tunnel** (west, enclosed concrete box culvert under the dam embankment, lit by sodium strips),
  and the **service bridge** (east, narrow steel truss deck with a switchback approach).
- Cover: valve blocks, gantry legs, gravel bins; crates on each crossing.

### TIDEBREAK FORT (`tidebreak`) - sea-fort island, golden hour
- Bases west (BLAZE, red-brick bastion yard) and east (ION, blue-slate bastion yard).
- Middle: lighthouse court on a rock headland. Routes: **casemate tunnel** straight through the headland (arched brick
  vault), **north causeway** (open sea wall with tidal pools), **south harbour quay** (boathouses, slipways, net racks).
- Sea beyond the walls, rock outcrops, distant headlands.

### JUNCTION NINE (`junction`) - unfinished motorway interchange, night
- Bases on the diagonal: BLAZE toll plaza (south-west corner), ION maintenance depot (north-east corner).
- Long earth embankments carry the unfinished slip roads; routes pass **under** them: the main **cut-and-cover tunnel**
  (fully enclosed, strip lit), two **underpasses** beneath flyover decks (pillars as cover), and an outer **haul road**.
- Middle: construction compound under the big flyover with cranes, rebar stacks, jersey chicanes. Sodium lighting.

### Bot navigation
Bots steer with local feelers. For these maps each arena ships a coarse nav grid (2 m cells, A* over free cells with
clearance) and bots aim at the farthest visible path point, so they route through tunnels instead of hugging walls.
