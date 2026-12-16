# Blastkart Arena — Art & Feel Direction

**Pillars:** realistic materials, arcade feel. It should look like a premium motorsport broadcast and play like a fast party game.

## Colour
| Token | Hex | Use |
|---|---|---|
| `ink-900` | `#07090d` | deepest background |
| `ink-800` | `#0d1118` | panels (88% opacity + 14px blur) |
| `ink-600` | `#1b2230` | raised panels, inputs |
| `line` | `rgba(255,255,255,.08)` | 1px panel borders |
| `text` | `#f3f5f8` | primary text |
| `text-dim` | `#8b95a7` | secondary text |
| **`blaze`** | `#ff6a1a` | brand accent: primary buttons, player highlight, logo |
| `blaze-hot` | `#ffb21a` | gradient partner of blaze, drift charge |
| `volt` | `#3cff9e` | positive: boost ready, health high, rewards |
| `ion` | `#19d3ff` | shield, info, online |
| `danger` | `#ff3b5c` | damage, low HP, eliminations |

- Primary buttons use a 135° gradient from blaze to blaze-hot. Text is ink-900, Saira Extra Condensed 900 italic, uppercase.
- In 3D, use the accent colours only for emissive or light elements. Surfaces stay natural (PBR).
- Colour grade: slightly warm highlights, cool shadows, +8% contrast, -4% saturation in the mids, soft vignette.

## Type
- Fonts are set up in `src/brand/fonts.ts`, and the colour tokens are in `src/brand/brand.css`.
- Display, numbers and HUD: **Saira Extra Condensed** 800/900, italic (slanted), uppercase.
- Body: **Barlow** 400–700.
- Labels and tags: **Barlow Condensed** 600/700, uppercase, tracked +6–10%.
- Numbers on the HUD use tabular figures.
- Russo One, Rubik, Inter and Poppins are banned.

## Shape
- Radius: 6px for chips, 10px for panels, 14px for hero buttons.
- Panel elevation: `0 10px 30px rgba(0,0,0,.35)`.
- Angled accents (a 12° skew) on primary buttons and the logo signal speed. Use them sparingly.

## Motion (UI)
- Hover: 120 ms `cubic-bezier(.2,.8,.2,1)`, translateY(-2px), brighter.
- Press: 80 ms, scale .97.
- Screen transitions: 260 ms fade + 12px slide. Nothing on screen moves linearly.
- HUD numbers tween (score count-up, HP drains over 250 ms, with a white "damage ghost" bar that trails behind).
- Never block input with an animation.

## Game feel
- Chase camera on a critically damped spring. FOV goes 62 → 74 with speed, and +6 during boost.
- Camera shake uses trauma²: hits 0.35, explosions scale with distance, wall impacts scale with impact speed.
- Speed lines and slight chromatic aberration only while boosting.
- Hit-stop of 40 ms on eliminations you score. The kill confirm uses blaze + a sound.
- Every action gets feedback in 3 channels: visual, audio, HUD.
