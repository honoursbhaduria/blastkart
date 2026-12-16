---
name: game-design-ideation
description: Generate original, non-derivative game mechanics, weapons, cosmetics and modes for Blastkart Arena, then filter them for fun, readability and feasibility. Use before designing any new weapon, skin line, character, mode or feature.
---

# Original game-design ideation

The goal is ideas that feel fresh and specific to *Blastkart Arena*: realistic karts, arcade handling, top-down/chase-cam arena combat. Never copy a specific existing game's weapons, characters or modes. Genre conventions (homing missile, shield, boost) are fine as a base, but each must get a twist that makes it ours.

## 1. Generate wide (at least 12 raw ideas before judging)
Use these lenses and write 2 or more ideas per lens:
- **Physics-first:** what does arcade kart physics allow that a shooter doesn't? Drift arcs, ramming mass, slipstream, grip loss, ricochet off walls.
- **Space and map:** weapons that change the arena for a while: walls, oil slicks, gravity wells, cover you can shoot down.
- **Risk and reward:** a stronger effect if you take a risk (charge while drifting, fire backwards, self-damage, hold longer).
- **Counterplay:** every weapon needs a readable tell and at least one skill-based dodge or counter (drift, brake, shield, bait).
- **Combo:** how does it interact with 2 existing items (HOUND, RIVETERS, TRIPWIRE, SHOCKWAVE, BULWARK, NITRO)?
- **Motorsport fantasy:** real racing tech pushed to the extreme: tyre spikes, harpoon tow cable, pit-wall drone, flag marshal EMP, a DRS flap.
- **Comedy and spectacle:** a moment people clip and share, without breaking the realistic art direction.

## 2. Score every idea (1–5 each; keep total ≥ 20 / 30)
| Axis | Question |
|---|---|
| Fun | Is the moment of use exciting for the user AND the victim? |
| Readability | Can a victim understand what hit them in under 1 s (shape, colour, sound)? |
| Skill | Does aiming or timing matter, with a counterplay? |
| Uniqueness | Does it NOT duplicate an existing item or a famous game's signature item? |
| Feel | Can it get great feedback (anticipation, impact, follow-through)? |
| Feasibility | Can we build it in this codebase (flat ground, AABB arena, pooled FX)? |

## 3. Spec the winners (per idea)
- **Name:** short, punchy, one or two words. No "Aegis", "Quantum" or "Ultra" clichés.
- **Fantasy:** a one-liner.
- **Mechanic:** numbers (damage, radius, speed, duration, ammo, cooldown, drop weight).
- **Timing:** the three beats of its feel.
  - **Anticipation:** windup, a telegraph to the victim, a UI cue.
  - **Action:** projectile, trail, sound.
  - **Impact and follow-through:** VFX, knockback, camera shake, hit-stop, kill-feed icon, debris that lingers.
- **Counterplay and combos.**
- **Art:** colour from the brand palette, silhouette, icon description in the item-icon style (solid, angular, -12° slant).

## 4. Weapon feel checklist (apply to every weapon, old and new)
- Pickup: crate burst, an item "roulette" spin in the HUD (~0.6 s, can be skipped by pressing fire), and a slot sound.
- Equipped: a visible mount appears on the kart (pod, turret, drum) so others can read what you carry.
- Aim aid: lock-on reticle or ground line for targeted items; a rear indicator for dropped items.
- Fire: muzzle flash, recoil (the kart pitches), a shell or casing, a camera kick for the shooter.
- Travel: a trail with a distinct colour per weapon, and an audible whoosh.
- Hit: hit-stop of 30–60 ms for the attacker on a big hit, a damage number popup, a hit marker on the HUD, and a victim spin with sparks.
- Warning: the incoming-threat indicator on the victim's HUD edge (rockets, lock-ons), plus a beep.
- Empty: the mount retracts with a click.

## 5. Output
Write ideas, scores and the specs of the chosen ones into `/home/honours/smash/GAME-IDEAS.md` (append; keep a section per topic), then implement the chosen ones.
