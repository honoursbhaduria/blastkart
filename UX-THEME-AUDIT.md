# UX theme audit: step 33

Scope: every screen except the landing (`src/ui/landing.*`, owned by the landing redesign).
I audited against the user's theme rules and `.claude/skills/anti-slop-design`. Before/after shots are `step33-ux-<screen>-{before,after}.png` at 1920x1080. The HUD also has `-1280` variants.

The rules:
- Dark theme.
- Solid fills only, no gradients.
- Solid 1.5-2px borders with a brighter top edge. Selected uses `--blaze`.
- Radii between 8 and 14px.
- Minimal copy.
- Racing language: tabular numbers, segmented bars, starting lights.
- Motion instead of decoration: 80-280ms ease-out.
- Visible focus rings.
- Reduced motion respected.

Severity: **H** = breaks a user rule, **M** = inconsistency a player notices, **L** = polish.

## Cross-cutting (token layer)
| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| 1 | H | Several brand tokens were gradients, so every consumer inherited a gradient: `--grad-blaze`, `--plate`, `--plate-petrol`, `--chip` and `--carbon`. That covered every primary button, the player row, the XP bars and the results backdrop. | Tokens now resolve to solid values (`--grad-blaze: var(--blaze)`, `--carbon: none`). They stay as legacy aliases, so old selectors still resolve. |
| 2 | H | There were three competing local palettes: `--card/--bd` in collection.css, `--d-*` in landing.css and `--hud-bg` in hud.css. The same values were hard-coded with different hex codes. | brand.css now owns one surface scale (`--bg-0..3`, `--bg-well`, `--bg-blaze`) and one border scale (`--bd`, `--bd-top`, `--bd-hot`, `--bd-w`, `--bd-w-strong`). Local vars alias these. |
| 3 | H | Radii were all over the place: 2-3px (lobby, intro), 999px pills (garage, collection, notify), 16-24px (collection, popup, pause 22px). | One scale: `--r-xs 6`, `--r-sm 8`, `--r-md 10`, `--r-lg 12`, `--r-xl 14`. The only pills left are status dots. |
| 4 | M | Motion timings ranged from 120 to 640ms, with bouncy springs (`cubic-bezier(.34,1.45,..)`) on serious UI. | Motion tokens: `--t-snap 80`, `--t-fast 160`, `--t-med 220`, `--t-slow 280`, `--ease-out`. The springs are tamed. |
| 5 | M | There was no z-index scale. Values included 900, 1000, 2000, 2500, 2600 and 3000, chosen ad hoc. | Added `--z-hud`, `--z-menu`, `--z-overlay`, `--z-modal`, `--z-toast`, `--z-tooltip` and `--z-boot`. |
| 6 | M | Focus rings were inconsistent: white in some places, blaze in others, missing on chassis cards and steppers. | There is one global `:focus-visible` ring (2px blaze, 2px offset) in theme.css. |
| 7 | M | Hover was inconsistent: scale 1.03-1.1, rotate(90deg) on close buttons, glow shadows. | Shared hover language in `hover.css`: lift 2px, scale 1.015, blaze border, 3px blaze bar wipe, and siblings dim to 0.75. No glows. |
| 8 | M | Two screens used `backdrop-filter: blur` (collection scrim, popup scrim). | Removed. Scrims are now a solid `--scrim`. |
| 9 | L | Detail copy sat inline on screens: chassis blurbs, control descriptions, shop section subtitles. | Moved into `data-tip` tooltips through `hover.ts`. |

## Per screen
### Garage (menu.ts, garage.css, ui.css)
- **H**: The backdrop was a radial gradient. It is now a solid `--bg-0`.
- **H**: The Back and Race solo buttons were pills with a gradient fill and a glow. They are now a 12px-radius plate with a solid blaze primary.
- **H**: The name input and steppers were pills. They are now `--r-md` with 2px borders.
- **M**: Each chassis card carried a two-line description, so the cards were ragged heights. The copy now lives in the tooltip. Each card shows the name plus four segmented telemetry bars.
- **M**: The selected chassis used a gradient fill and a glow. It is now `--bg-blaze` with a blaze border. The cards use `.bk-hov`, and siblings dim while one is hovered.
- **L**: "Liveries, rims, lids" and "/ 72 items owned" are now "Collection" and "/ 72".

### Settings
- **H**: The segmented controls were pills. They are now a `.bk-seg` track: well, 8px segments, blaze border on the active option.
- **M**: Control descriptions were full sentences. They are now one word each. Drift detail is in a tooltip. The M (map) key was missing and has been added.
- **M**: The slider thumb (a skewed orange tab) clashed with the stepper and the seg. It is now a bone-white 12x24 thumb on a blaze-filled track.

### Collection / Paint / Shop / Daily (collection.css)
- **H**: There were about 24 gradients: box, stage, cards, legendary ribbon shimmer, thumbs, slots, bundles, crate glow, reward card. All are now solid. The paint-tab swatch is a hard-stop 2x2 chequer. The crate rays use a hard-stop conic clipped to a circle instead of a gradient mask.
- **H**: Tabs were pills with fills. They are now an underline tab strip, with a blaze bar that wipes in on the active tab.
- **H**: The wallet, prices, tags, lock badge, NEW badge and -30% badge were all pills. They now use `--r-xs` or `--r-sm`.
- **M**: Card hover was 1.03 scale plus a rarity glow. It is now the shared hover: lift, blaze border, siblings dim.
- **M**: Dashed borders on the timer tile and coin packs read as placeholders. They are now solid.
- **L**: Shop subtitles were cut. "Four picks, swapped every day at midnight" became "Daily · 4". The bundles subtitle was removed. The coin-packs sentence became "Soon" plus a tooltip.
- Exception (by design): the HSV colour picker (`.cx-sv`, `.cx-hue`) keeps its gradients, because the gradient is the data being picked.

### Popup and toasts (popup.css, notify.css)
- **H**: The popup scrim used a blur. It is now a solid scrim. The card radius went from 20 to 14, the border to 2px, and the head is separated by a 1.5px rule.
- **M**: The popup segmented control filled the active option solid blaze, which differed from settings. It now matches `.bk-seg`.
- **M**: The toast action button was a pill, and the toast radius was 16. Both are now token radii. The icon tile uses a border instead of a glow ring. An empty body line no longer reserves space.

### Pause (ui.css)
- **H**: The card was a 22px-radius gradient with a gradient top stripe, and it entered on a 520ms spring. It now enters as a solid card with a 14px radius, with a 280ms ease-out slide.

### Results (ui.css)
- **H**: Carbon plus gradient backdrop, gradient podium blocks with a colour wash, a gradient "me" row with glow, and a gradient XP bar. All are now solid. Podium blocks have a 6px driver-colour top border. The "me" row uses `--bg-blaze` with a blaze border. The XP bar is segmented.
- **M**: The table rows had 10px radii and no borders. They are now timing-screen rows with 1.5px borders and tabular numbers. The YOU and BOT tags are outlined.

### In-match HUD (hud.css, minimap.ts, weaponHud.ts)
- **H**: `--hud-bg` was a gradient. It is now solid `--hud-plate`, an 88% ink. Plates get a 1.5px inset border with a brighter top edge, and no blur.
- **H**: The HP fill used 3-stop gradients for volt, gold and danger. These are now solid fills, and the HP bar keeps its 10-segment cut.
- **H**: The speed gauge used an SVG gradient stroke. It now uses a solid bone stroke that turns blaze on boost.
- **H**: The item tile was radial-gradient. It is now a solid item-tinted fill with a border. The pickup flash is now a solid fade.
- **H**: The player standings row and the player's own kill-feed entry were gradient. They are now solid blaze and solid blaze-ink with a border.
- **H**: The minimap canvas drew a radial cone and a radial rim fade. It now draws a solid cone and a solid rim band plus a 2px ring.
- **H**: The weapon HUD roulette frame was a gradient, and the reel fades were gradients. It is now a solid plate with solid shutters. The glow drop-shadows on the reticle and threat chevrons are replaced by a 1.5px dark outline, which reads better over the 3D.
- **M**: Radii were 16-22px with 1em-radius pills on bars. They are now 12/7px plates and 1-2px bar ends.
- **M**: State outlines used rgba glows. Shield, boost, low HP and urgent timer now use 2px solid state-colour borders.

### Death cam (deathcam.css / .ts)
- **H**: Six gradients: the vignette, two slash blades, the scar, the card and the progress bar. All are now solid crimson or ink. The vignette became a flat crimson wash plus a hard crimson frame.
- **L**: "One clean hit. No warning." became "One hit. Gone." "You never touched them" became "No hits".

### Lobby / intro / boot (lobby.css, intro.css, boot.css)
- These were already solid and on-theme (gantry, timing cells; kerb crawls since removed).
- **M**: 2-5px radii are now token radii, and ink-600 borders are now `--bd` with a top edge.
- **M**: The READY button is no longer skewed. It is a 12px plate with the shared hover. Lamp glows were removed.
- Boot APIs and the self-dismiss failsafes are untouched; the change is CSS only.

## Remaining / not mine
- The landing still carries its own `.gx` dot-grid hover and `--d-*` palette. The landing agent is replacing these with `hover.css`.
- `garageScene.css` (the landing showroom vignette) still has two gradients. It belongs to the landing agent.
- `src/game/modes/modes.css` uses `--grad-blaze`. That now resolves to solid blaze, so it is visually fixed without editing.

## Follow-up
- User: kerb strips (orange/white) read as lame. Removed everywhere I own: `.bk-kerb` (theme.css), pause top strip, boot/intro/lobby crawling kerbs (markup + CSS), popup top stripe. No stripe accents remain; segmented/chequer telemetry stays.
- User: orange hover border reads badly; cards feel like web cards. Changes:
  - Tokens `--hl` (bone hover/focus), `--hl-soft` (inner top highlight), `--sel` (blaze), `--sel-bg`. Orange is now only the primary CTA and selected/equipped.
  - `.bk-hov`: border to `--hl`, 2px bone bar, inner top highlight. Global focus ring is `--hl`.
  - Selected everywhere (chassis, collection equipped, popup options, seg, lobby size, daily today): 2px `--sel` left and bottom accent on `--sel-bg`, no full orange frame.
  - `.bk-card` redesigned as a racing tile (1px hairline, brighter top, r10, 16/20 padding, label -> title -> meta, optional flush media + plate, 20px icons). Collection/shop cards follow the same spec: flush art, 2px rarity line, rarity as a caps label, no ribbon.
  - Card type scale: labels 12px 600 caps .14em, body 14-15px, titles display italic 800 at 20/24/28. Applied in ui.css (garage, pause, results), collection.css, popup.css. Skews removed.
