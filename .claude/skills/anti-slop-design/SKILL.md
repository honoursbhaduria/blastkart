---
name: anti-slop-design
description: Detect and remove generic "AI-generated" look from game UI, logos, typography, colour and copy, and replace it with deliberate, premium, game-specific design. Use when auditing or polishing any screen, HUD, menu, logo or marketing surface of Blastkart Arena.
---

# Anti-slop design pass

The goal is for the game to look like a senior game-UI artist at a racing studio made it, not like a template or an AI. Work from screenshots only. Never judge from code alone.

## 1. Slop detector: flag every instance

**Typography**
- Generic fonts: Inter, Roboto, Poppins, Montserrat, Russo One, Rubik, system-ui. Also any default "techy" font used without a reason.
- Every heading set in the same weight, size and case. No contrast in the type scale.
- Gradient text everywhere. Excessive letter-spacing on everything. All-caps body text.
- Body copy that is centred.

**Colour**
- Purple-to-blue or teal-to-purple "AI gradients", neon on near-black everywhere, glassmorphism on every panel.
- More than one accent fighting for attention. Accent colour used on non-interactive things.
- Pure #000 or #fff with no tint. Washed-out grey 3D surfaces.

**Layout and components**
- Identical rounded cards in a grid, each with an emoji or stock icon, a title and a one-line blurb.
- Everything centred and symmetric with no focal point. Equal spacing everywhere, so nothing groups.
- A drop shadow and border on every element. Pill buttons everywhere.
- Big decorative blobs, orbs, sparkles or "glow" with no purpose.

**Iconography**
- Mixed icon styles, emoji used as icons, generic outline icons that don't match the game's shape language.

**Copy**
- Marketing filler like "Unleash", "Elevate", "Experience the thrill", "Seamless", "Next-level", "Dive into".
- Lorem-like news items. Exclamation marks. Title Case On Every Word.
- Every label should sound like a real game: short, punchy, specific ("3 KILLS · +250 XP", not "Great job! You did amazing!").

**Logo**
- Plain text in a font with a gradient, a generic shield or lightning-bolt icon, or symmetrical "badge" clip-art.
- A real logo has a custom mark, controlled negative space, works in one colour, and reads at 24px.

**Motion**
- Everything fades in identically. Linear easing. Animations that delay input. Bouncy springs on serious UI.

## 2. What to do instead (Blastkart Arena brand)
- **Type:** read `src/brand/brand.css`.
  - `--font-display` is Saira Extra Condensed 800/900, set oblique ~10°. Use it for numbers, headings and HUD.
  - `--font-text` (Barlow) is for body text. `--font-label` (Barlow Condensed 600/700, tracked +6–10%) is for small caps labels.
  - Build a real scale: hero 96–160px, H1 48, H2 28, label 12–13 tracked, body 15. Use tabular numbers for timers and scores.
- **Colour:** a dark ink base (`--ink-*`, slightly blue-tinted) with **one** hero accent, `--blaze`. Its gradient is `--grad-blaze` and it marks primary actions, the player and the brand.
  - `--ion`, `--volt` and `--danger` carry state meaning only: shield, ready/positive, damage.
  - Use `--gold` only for rewards and 1st place.
- **Shape language:** motorsport livery. Use 10–14° slanted parallelograms (`skewX(-12deg)`) for buttons, tags and section headers. Add hard-cut corners (`clip-path` notches), thin 1px rules, number plates, and chevrons and stripe bands like kerbs. Avoid soft pills. Radius 2–6px at most.
- **Texture:** subtle carbon-weave or asphalt-noise panels, scanline-free. Panels are solid ink at 92–96% opacity with a 1px top highlight. Use blur sparingly; never stack glass on glass.
- **Hierarchy:** every screen has ONE focal point (PLAY, the kart, or the result). Group related controls tightly and separate groups generously.
- **Icons:** one custom SVG set (`src/ui/icons.ts`). 2px strokes or solid fills consistently, angular and slanted to match the type.
- **Motion:** 120ms ease-out hovers with a slight slide right or skew increase. 80ms press. Panel entrances stagger 40ms, slide 16px plus fade, `cubic-bezier(.2,.8,.2,1)`. Numbers tick up. Nothing blocks input.
- **Copy:** terse, confident and game-specific. Original news headlines ("Season 01 — IGNITION is live", "Iron Foundry joins the rotation").

## 3. Process
1. Screenshot every screen at 1920×1080 and 1280×720: landing, garage, settings, shop, join modal, HUD (alive, dead, low HP, with item), pause, results.
2. For each screenshot, list slop findings with severity (high/med/low) and a concrete fix.
3. Fix high and med findings, re-screenshot, compare before and after side by side, and iterate until there are no high findings left.
4. Last check: "Would this screen look at home in a AAA racing game's menu?" If not, keep going.
